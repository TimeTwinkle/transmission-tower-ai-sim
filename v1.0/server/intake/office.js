/* server/intake/office.js — 零依赖 DOCX 文本抽取。
 * DOCX 本质是 ZIP 包，正文在 word/document.xml（deflate 压缩）。
 * 仅用 node:zlib.inflateRawSync，不引入 npm 依赖、不发网络请求。
 * 抽取策略：段落 <w:p> 换行、制表 <w:tab/> 空格、表格单元格 <w:tc> 分隔，
 * 保留行结构供下游逐项抽取（带行号证据）。
 */
'use strict';
const zlib = require('node:zlib');

const SIG = {
  LOCAL: 0x04034b50,
  CENTRAL: 0x02014b50,
  EOCD: 0x06054b50,
};

function u16(b, o) { return b.readUInt16LE(o); }
function u32(b, o) { return b.readUInt32LE(o); }

/** 从 ZIP 中定位并解压指定条目（按 central directory 精确解析，兼容 data descriptor） */
function unzipEntry(buf, wanted) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('文件不是有效的 DOCX/ZIP');
  // 倒序找 EOCD（尾部注释最长 65535）
  let eocd = -1;
  const start = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= start; i--) {
    if (u32(buf, i) === SIG.EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('DOCX 结构损坏：未找到中央目录');

  const n = u16(buf, eocd + 10);
  let off = u32(buf, eocd + 16); // central directory offset
  for (let i = 0; i < n; i++) {
    if (u32(buf, off) !== SIG.CENTRAL) break;
    const method = u16(buf, off + 10);
    const compSize = u32(buf, off + 20);
    const fnLen = u16(buf, off + 28);
    const exLen = u16(buf, off + 30);
    const cmLen = u16(buf, off + 32);
    const localOff = u32(buf, off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + fnLen);
    if (name === wanted) {
      // 定位 local header 的数据区（local header 也可能带 extra 字段）
      if (u32(buf, localOff) !== SIG.LOCAL) throw new Error('DOCX 结构损坏：条目头不匹配');
      const lFnLen = u16(buf, localOff + 26);
      const lExLen = u16(buf, localOff + 28);
      const dataStart = localOff + 30 + lFnLen + lExLen;
      const raw = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return raw;                    // stored
      if (method === 8) return zlib.inflateRawSync(raw); // deflate
      throw new Error('DOCX 使用了不支持的压缩方式: ' + method);
    }
    off += 46 + fnLen + exLen + cmLen;
  }
  return null;
}

function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&'); // amp 最后，避免二次解码
}

/** 从 document.xml 中抽取可读文本，保留段落/表格/换行的行结构 */
function xmlToText(xml) {
  let s = xml;
  // 移除 XML 声明、注释、处理指令
  s = s.replace(/<\?[^>]*\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  // 段落结束 → 换行（在剥离标签前先打标记）
  s = s.replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\b[^>]*\/?>/g, '\t')
    .replace(/<w:br\b[^>]*\/?>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<\/w:tr>/g, '\n');
  // 剥离所有剩余标签
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  // 规整空白：保留换行，折叠行内多余空格
  return s.split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 主入口：Buffer → { text, format, notes } */
function extractDocxText(buf, filename = '') {
  const xmlBuf = unzipEntry(buf, 'word/document.xml');
  if (!xmlBuf) {
    // 兼容部分生成器把正文放在不同路径
    const alt = unzipEntry(buf, 'word/document2.xml') || unzipEntry(buf, 'word/footnotes.xml');
    if (!alt) throw new Error('DOCX 中未找到 word/document.xml（可能是空白文档或加密文档）');
    return { text: xmlToText(alt.toString('utf8')), format: 'docx', notes: '正文取自备用 XML 部件' };
  }
  const text = xmlToText(xmlBuf.toString('utf8'));
  if (!text) throw new Error('DOCX 正文为空，无可识别文本');
  return { text, format: 'docx', notes: '' };
}

module.exports = { extractDocxText, unzipEntry, xmlToText };
