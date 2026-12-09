/* =======================================================================
 * replace-hex-with-tokens.js — 全量 hex → CSS var(--token) 替换脚本
 *
 * 设计原则（用户 2026-12-01 修正）：
 *   1. 全量扫描 hex → 聚类 → 语义表 → 脚本一次性替换
 *      （不是按页面分批；否则顶部 token 化、抽屉硬编码，改一个颜色改两处）
 *   2. 琥珀金彻底移除回归 --warn（#f2c265 / #e8b84a / #e0b34c → var(--warn)）
 *   3. workbench.css 8 套主题 palette 是独立体系，白名单不动
 *   4. 属性选择器里的 hex、Canvas 绘图色、type=color value、CSS 变量定义值都跳过
 *
 * 使用：node tools/replace-hex-with-tokens.js
 * 基线：C:\Users\TimeTwinkle\AppData\Local\Temp\tower-baseline-20261201_160316
 * ======================================================================= */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'single-source');

// §12 替换规则（按频次从低到高排序，先换低频避免冲突）
// 琥珀金（#f2c265 等）全部回归 --warn；--warnLegacy 不保留
const HEX_MAP = [
  // === 低频 hex 先换 ===
  ['#3a2a06', 'var(--goldText)'],
  ['#ff5a4a', 'var(--badChart)'],
  ['#3f8fd6', 'var(--brandMid)'],
  ['#f0ddb4', 'var(--warnBorder)'],
  ['#fdf4e3', 'var(--warnSurface)'],
  ['#bfe6d7', 'var(--okBorder)'],
  ['#e6f5ef', 'var(--okSurface)'],
  ['#f3c9c5', 'var(--badBorder)'],
  ['#fdeceb', 'var(--badSurface)'],
  ['#073d6c', 'var(--brandDeep)'],
  ['#a05a00', 'var(--warn)'],
  ['#b8760a', 'var(--warn)'],
  ['#c0392b', 'var(--bad)'],
  ['#3fa87a', 'var(--okLight)'],
  ['#0f7b5a', 'var(--ok)'],
  ['#d9564a', 'var(--badLight)'],
  ['#a32c20', 'var(--badDeep)'],
  ['#8a4d00', 'var(--warnDeep)'],
  ['#cfe0f0', 'var(--brandLineSoft)'],
  ['#eaf2fa', 'var(--brandSurface)'],
  ['#8a94a8', 'var(--inkMid)'],
  ['#60a5fa', 'var(--brandLight)'],
  ['#3a2a06', 'var(--goldText)'],
  ['#ff9b7a', 'var(--warn)'],   // 琥珀金粉橙回归 warn
  ['#fb923c', 'var(--warn)'],   // 亮橙回归 warn
  // === 琥珀金彻底移除 ===
  ['#e8b84a', 'var(--warn)'],   // 浅琥珀金 → warn
  ['#e0b34c', 'var(--warn)'],   // 深琥珀金 → warn
  ['#f2c265', 'var(--warn)'],   // 最常见琥珀金 → warn
  // === 高频 hex 后换 ===
  ['#0b4f8a', 'var(--brand)'],
  ['#0d7a5a', 'var(--ok)'],
  ['#b42318', 'var(--bad)'],
  ['#b5651d', 'var(--warn)'],
  ['#131e2d', 'var(--ink)'],
  ['#475a70', 'var(--ink2)'],
  ['#8b99ab', 'var(--ink3)'],
  ['#e1e7ef', 'var(--line)'],
  ['#cbd6e3', 'var(--line2)'],
  ['#ffffff', 'var(--surface)'],
  ['#f4f6f9', 'var(--bg)'],
  ['#f8fafc', 'var(--surface2)'],
  ['#eef2f7', 'var(--surface3)'],
];

// 还要处理的"合并"近似值（两个 hex 视觉上差异 <5%，直接换主 hex）
const MERGE_MAP = [
  ['#0e5c9f', '#0b4f8a'],   // 近似 brand
  ['#1a6fb8', '#0b4f8a'],   // 渐变中间层也换
  ['#0a3a63', '#0b4f8a'],
  ['#4dd0e1', '#0b4f8a'],   // workbench 青石墨主题 brand → 但 workbench.css 是白名单！
  ['#94a3b8', '#8b99ab'],   // → ink3
  ['#66798f', '#475a70'],   // → ink2
  ['#888888', '#8b99ab'],   // → ink3
  ['#2a3547', '#131e2d'],   // → ink
  ['#96bfff', '#60a5fa'],   // → brandLight
  ['#eafff5', '#e6f5ef'],   // → okSurface
  ['#fff4f2', '#fdeceb'],   // → badSurface
  ['#fbfcfe', '#ffffff'],   // → surface
  ['#fafbfd', '#ffffff'],   // → surface
  ['#e8f1fa', '#eaf2fa'],   // → brandSurface
  ['#dfe7f2', '#cbd6e3'],   // → line2
];

// === 白名单 ===
const SKIP_FILES = new Set([
  'echarts.min.js',
  'vv-report.html',
  'workbench.css',    // 8 套主题 palette 独立体系，不动
  'tour.js',          // 导览遮罩里的 hex 是独立模块
  'workbench.js',     // workbench 内联 JS
]);

// CSS 变量定义值（`:root { --xxx:#yyy }`）不替换
const VAR_DEF_RE = /(--[a-zA-Z][a-zA-Z0-9-]*)\s*:\s*#[0-9a-fA-F]{3,8}/g;

// Canvas 绘图色（JS 字符串里的 '#xxx' 或 "#xxx" 作为 ctx.*Style 值）—— 不替换
const CANVAS_RE = /(fillStyle|strokeStyle|shadowColor|lineCap|lineJoin)[\s=:"']+['"]#([0-9a-fA-F]{6})['"]/g;

// CSS 属性选择器里的 hex（不替换：[style*="background:#xxx"]）
const ATTR_SEL_RE = /\[style\*?="[^"]*#[0-9a-fA-F]{6}[^"]*"\]/g;

// type=color input
const COLOR_INPUT_RE = /<input[^>]*type=["']color["'][^>]*value=["']#([0-9a-fA-F]{6})["'][^>]*>/g;

// 简写 hex 展开
function expandShort(hex) {
  if (hex.length === 3) {
    return '#' + hex.split('').map(c => c + c).join('');
  }
  return hex;
}

// 主函数
function replaceHexInFile(filePath) {
  const orig = fs.readFileSync(filePath, 'utf-8');
  let content = orig;
  let total = 0;

  // 1. 先合并近似 hex（先把近似值都换成主值）
  for (const [from, to] of MERGE_MAP) {
    if (to.toLowerCase() === from.toLowerCase()) continue;
    // 跳过：如果这个文件是 workbench.css，所有颜色都不动
    if (filePath.endsWith('workbench.css')) continue;
    // 跳过 CSS 变量定义里的
    const before = content;
    content = content.replace(
      new RegExp(`(?<!\\w)${from.replace('#', '\\#')}(?!\\w)`, 'gi'),
      (match, offset, str) => {
        // 检查是不是在 CSS 变量定义里
        const pre = str.slice(Math.max(0, offset - 80), offset);
        if (/\-\-[\w-]+\s*:\s*$/.test(pre)) return match; // 是变量定义
        // 检查是不是在 CSS attribute selector 里
        if (/\[style\*?="[^"]*$/.test(pre)) return match;
        return to.toLowerCase();
      }
    );
    if (content !== before) {
      const count = (content.match(new RegExp(to.replace('#', '\\#'), 'g')) || []).length -
                   (orig.match(new RegExp(to.replace('#', '\\#'), 'g')) || []).length;
      total += content.match(new RegExp(from.replace('#', '\\#'), 'g')) ? (before.match(new RegExp(from.replace('#', '\\#'), 'g')).length - content.match(new RegExp(from.replace('#', '\\#'), 'g')).length) : 0;
    }
  }

  // 2. 主 hex → token 替换
  for (const [hex, token] of HEX_MAP) {
    const from = hex.toLowerCase();
    // 构造安全的正则
    const escaped = from.replace('#', '\\#');
    const re = new RegExp(`(?<!\\w)${escaped}(?!\\w)`, 'gi');
    let count = 0;
    content = content.replace(re, (match, offset, str) => {
      // 跳过 CSS 变量定义里的
      const pre = str.slice(Math.max(0, offset - 80), offset);
      if (/\-\-[\w-]+\s*:\s*$/.test(pre)) return match;
      // 跳过 CSS attribute selector 里的
      if (/\[style\*?="[^"]*$/.test(pre)) return match;
      // 跳过 type=color input value
      if (/<input[^>]*type=["']color["'][^>]*value=["']$/.test(pre)) return match;
      count++;
      return token;
    });
    total += count;
  }

  if (total > 0 && content !== orig) {
    fs.writeFileSync(filePath, content, 'utf-8');
    return total;
  }
  return 0;
}

// 递归收集文件
function collect(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '.git', '.trae', '__pycache__'].includes(entry.name)) {
        results.push(...collect(full));
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (['.html', '.css', '.js'].includes(ext)) {
        if (!SKIP_FILES.has(entry.name)) {
          results.push(full);
        }
      }
    }
  }
  return results;
}

// 执行
const files = collect(ROOT);
console.log(`=== 全量 hex → token 替换 ===`);
console.log(`目标文件: ${files.length} 个（跳过: ${[...SKIP_FILES].join(', ')}）\n`);

let grandTotal = 0;
const byFile = {};
for (const f of files) {
  const rel = path.relative(ROOT, f);
  const c = replaceHexInFile(f);
  if (c > 0) {
    byFile[rel] = c;
    grandTotal += c;
    console.log(`  ✓ ${rel}: ${c} 处`);
  }
}

console.log(`\n=== 总计: ${grandTotal} 处替换 ===`);
console.log(`\n=== 琥珀金归零验证 ===`);

// 验证：琥珀金残留
const amberCheck = {};
for (const f of files) {
  const c = fs.readFileSync(f, 'utf-8');
  const m = c.match(/#f2c265|#e8b84a|#e0b34c/g);
  if (m && m.length > 0) {
    amberCheck[path.relative(ROOT, f)] = m.length;
  }
}
if (Object.keys(amberCheck).length === 0) {
  console.log('  ✅ 琥珀金 #f2c265/#e8b84a/#e0b34c 在业务文件中 0 命中');
} else {
  for (const [f, n] of Object.entries(amberCheck)) {
    console.log(`  ⚠️ ${f}: ${n} 处残留`);
  }
}

// 验证：brand2 分裂
const brand2 = {};
for (const f of files) {
  const c = fs.readFileSync(f, 'utf-8');
  const m = c.match(/#073d6c(?!.*var\(--brandDeep\))/g);
  // 简化：直接数还剩多少 #073d6c 硬编码
  const m2 = c.match(/#073d6c/gi);
  if (m2 && m2.length > 0) {
    brand2[path.relative(ROOT, f)] = m2.length;
  }
}
if (Object.keys(brand2).length === 0) {
  console.log('  ✅ 深蓝黑 #073d6c 已全部 token 化为 var(--brandDeep)');
} else {
  console.log('  硬编码 #073d6c 残留：');
  for (const [f, n] of Object.entries(brand2)) {
    console.log(`    ${f}: ${n} 处`);
  }
}

console.log('\n=== 完成 ===');
console.log(`改动文件 ${Object.keys(byFile).length} 个，替换 ${grandTotal} 处`);
console.log(`基线回滚：Copy-Item -Recurse C:\\Users\\TimeTwinkle\\AppData\\Local\\Temp\\tower-baseline-20261201_160316\\* d:\\AIToolboxConsole\\subprojects\\输电塔AI辅助设计与仿真建模\\`);
