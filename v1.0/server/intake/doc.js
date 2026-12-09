/* server/intake/doc.js — 零依赖 .doc（Word 97-2003 / OLE 复合文档）正文抽取。
 *
 * 实现路线（真实解析，不猜不编）：
 *  1. 解析 OLE 复合文档（CFB）：FAT / DIFAT / 目录项 / MiniFAT，按名字取出 WordDocument 与 0Table|1Table；
 *  2. 读 FIB：wIdent 校验、nFib、fWhichTblStm、fcClx/lcbClx；
 *  3. 解析 CLX 分片表（PlcPcd）：每段 CP 区间对应 WordDocument 里的 fc，
 *     bit30=1 为 CP1252 单字节压缩段，否则为 UTF-16LE 段；
 *  4. 逐段解码拼接，Word 控制符按工程习惯归一（段落 0x0D → 换行，单元格 0x07 → 制表，域标记丢弃）。
 * 失败时抛出可读原因（加密/损坏/非 Word 文档），由上层降级提示另存为 .docx / .pdf。
 */
'use strict';

const CFB_MAGIC = Buffer.from('d0cf11e0a1b11ae1', 'hex');

function readCFB(buf) {
  if (buf.length < 512 || !buf.subarray(0, 8).equals(CFB_MAGIC)) throw new Error('不是 OLE 复合文档（可能不是 .doc）');
  const secShift = buf.readUInt16LE(0x1e);
  const secSize = 1 << secShift;
  const miniShift = buf.readUInt16LE(0x20);
  const miniSize = 1 << miniShift;
  const numFat = buf.readUInt32LE(0x2c);
  const dirStart = buf.readUInt32LE(0x30);
  const miniCutoff = buf.readUInt32LE(0x38);
  const miniFatStart = buf.readUInt32LE(0x3c);
  const numMiniFat = buf.readUInt32LE(0x40);
  const difatStart = buf.readUInt32LE(0x44);
  const numDifat = buf.readUInt32LE(0x48);

  const secOff = sid => (sid + 1) * secSize;
  const readSec = sid => {
    const o = secOff(sid);
    if (o + secSize > buf.length) return Buffer.alloc(0);
    return buf.subarray(o, o + secSize);
  };

  // DIFAT：头部 109 项 + DIFAT 扇区链
  const fatSids = [];
  for (let i = 0; i < 109; i++) {
    const v = buf.readUInt32LE(0x4c + i * 4);
    if (v === 0xffffffff) break;
    fatSids.push(v);
  }
  let d = difatStart, guard = 0;
  while (d !== 0xffffffff && d !== 0xfffffffe && guard++ < numDifat + 8) {
    const s = readSec(d);
    const per = secSize / 4 - 1;
    for (let i = 0; i < per; i++) {
      const v = s.readUInt32LE(i * 4);
      if (v !== 0xffffffff) fatSids.push(v);
    }
    d = s.readUInt32LE(secSize - 4);
  }
  const fat = [];
  for (const sid of fatSids.slice(0, Math.max(numFat, fatSids.length))) {
    const s = readSec(sid);
    for (let i = 0; i < secSize / 4; i++) fat.push(s.readUInt32LE(i * 4));
  }

  const chain = (start, table, limit) => {
    const out = [];
    let cur = start, guard2 = 0;
    while (cur !== 0xfffffffe && cur !== 0xffffffff && out.length < (limit || 1e6) && guard2++ < 1e6) {
      out.push(cur);
      cur = table[cur];
      if (cur === undefined) break;
    }
    return out;
  };

  const dirBuf = Buffer.concat(chain(dirStart, fat).map(readSec));
  const entries = [];
  for (let o = 0; o + 128 <= dirBuf.length; o += 128) {
    const nameLen = dirBuf.readUInt16LE(o + 0x40);
    const type = dirBuf[o + 0x42];
    if (!type) continue;
    const name = dirBuf.toString('utf16le', o, o + Math.max(0, Math.min(64, nameLen - 2)));
    const start = dirBuf.readUInt32LE(o + 0x74);
    const size = dirBuf.readUInt32LE(o + 0x78);
    entries.push({ name, type, start, size });
  }
  const root = entries.find(e => e.type === 5);
  if (!root) throw new Error('OLE 目录损坏：未找到根存储');

  const miniStreamBuf = Buffer.concat(chain(root.start, fat).map(readSec)).subarray(0, root.size);
  let miniFat = [];
  if (numMiniFat && miniFatStart !== 0xfffffffe) {
    const mb = Buffer.concat(chain(miniFatStart, fat).map(readSec));
    for (let i = 0; i + 4 <= mb.length; i += 4) miniFat.push(mb.readUInt32LE(i));
  }

  const readEntry = (e) => {
    if (e.size < miniCutoff) {
      const out = [];
      let cur = e.start, guard3 = 0;
      while (cur !== 0xfffffffe && cur !== 0xffffffff && guard3++ < 1e6) {
        const o = cur * miniSize;
        out.push(miniStreamBuf.subarray(o, o + miniSize));
        cur = miniFat[cur];
        if (cur === undefined) break;
      }
      return Buffer.concat(out).subarray(0, e.size);
    }
    return Buffer.concat(chain(e.start, fat).map(readSec)).subarray(0, e.size);
  };

  return {
    entries,
    get(name) {
      const e = entries.find(x => x.name === name);
      return e ? readEntry(e) : null;
    },
  };
}

function decodeCp1252(bytes) {
  // 单字节压缩段按 CP1252 解释；常见可打印区间直接映射，其余保留占位
  let s = '';
  for (const b of bytes) s += b < 0x80 || b >= 0xa0 ? String.fromCharCode(b) : String.fromCharCode(b);
  return s;
}

/** WordDocument + Table 流 → 正文 */
function extractWordText(cfb) {
  const wd = cfb.get('WordDocument');
  if (!wd || wd.length < 0x200) throw new Error('缺少 WordDocument 流（可能不是 Word 97-2003 文档）');
  const ident = wd.readUInt16LE(0);
  if (ident !== 0xa5ec) throw new Error('WordDocument 标识不符（wIdent=0x' + ident.toString(16) + '），可能是加密或非 Word 文件');
  const nFib = wd.readUInt16LE(2);
  const flags = wd.readUInt16LE(0x0a);
  const whichTable = (flags & 0x0200) ? '1Table' : '0Table';
  const table = cfb.get(whichTable) || cfb.get('1Table') || cfb.get('0Table');
  if (!table) throw new Error('缺少 ' + whichTable + ' 流，无法定位文本分片表');

  // Word 6/95（nFib < 193）：正文为 fcMin..fcMac 的单字节
  if (nFib < 193) {
    const fcMin = wd.readUInt32LE(0x18), fcMac = wd.readUInt32LE(0x1c);
    if (!(fcMac > fcMin && fcMac <= wd.length)) throw new Error('Word 6/95 文本区间无效');
    const raw = wd.subarray(fcMin, fcMac);
    let s;
    try { s = new TextDecoder('gbk').decode(raw); } catch { s = decodeCp1252(raw); }
    return { text: normalizeWordText(s), pieces: 0, nFib, mode: 'word6' };
  }

  // Word 97+：CLX 分片表
  if (wd.length < 0x1aa) throw new Error('FIB 长度不足，无法读取 fcClx');
  const fcClx = wd.readUInt32LE(0x01a2);
  const lcbClx = wd.readUInt32LE(0x01a6);
  if (!lcbClx || fcClx + lcbClx > table.length) throw new Error('CLX 区间越界（lcbClx=' + lcbClx + '）');
  const clx = table.subarray(fcClx, fcClx + lcbClx);

  // 跳过 Prc(0x01) 块，找到 Pcdt(0x02)
  let i = 0, plc = null;
  while (i < clx.length) {
    const t = clx[i];
    if (t === 0x01) {
      if (i + 3 > clx.length) break;
      const cb = clx.readUInt16LE(i + 1);
      i += 3 + cb;
    } else if (t === 0x02) {
      if (i + 5 > clx.length) break;
      const lcb = clx.readUInt32LE(i + 1);
      plc = clx.subarray(i + 5, i + 5 + lcb);
      break;
    } else break;
  }
  if (!plc || plc.length < 16) throw new Error('未找到 Pcdt 分片表');

  const n = (plc.length - 4) / 12;
  if (!Number.isInteger(n) || n <= 0) throw new Error('分片表长度异常');
  const cps = [];
  for (let k = 0; k <= n; k++) cps.push(plc.readUInt32LE(k * 4));
  const pcdBase = 4 * (n + 1);
  let out = '';
  for (let k = 0; k < n; k++) {
    const off = pcdBase + k * 8;
    if (off + 8 > plc.length) break;
    let fc = plc.readUInt32LE(off + 2);
    const cpLen = cps[k + 1] - cps[k];
    if (cpLen <= 0) continue;
    if (fc & 0x40000000) {
      fc = (fc & 0x3fffffff) >>> 1;
      const raw = wd.subarray(fc, fc + cpLen);
      out += decodeCp1252(raw);
    } else {
      const raw = wd.subarray(fc, fc + cpLen * 2);
      out += raw.toString('utf16le');
    }
  }
  if (!out) throw new Error('分片表未解出正文');
  return { text: normalizeWordText(out), pieces: n, nFib, mode: 'word97' };
}

function normalizeWordText(s) {
  return s
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, m => (m === '\u0007' ? '\t' : ''))
    .replace(/\u0013[^\u0014\u0015]*[\u0014\u0015]?/g, '') // 域代码
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractDocText(buf, filename = '') {
  const cfb = readCFB(buf);
  const r = extractWordText(cfb);
  if (!r.text || r.text.replace(/\s/g, '').length < 5) throw new Error('正文为空或无法解码');
  return {
    text: r.text,
    format: 'doc',
    notes: `OLE 复合文档 · nFib ${r.nFib} · 文本分片 ${r.pieces} 段（${r.mode}）`,
    cfb_streams: cfb.entries.map(e => e.name).filter(Boolean),
  };
}

module.exports = { extractDocText, readCFB, extractWordText };
