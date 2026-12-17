/* 前端构建（绕开 esbuild 常驻服务，走 esbuild 命令行）
 *
 * 背景：本机 Windows 上 vite build / vite dev 都会在 ~160 个模块处收到
 * `The service is no longer running: write EOF`——esbuild 作为库启动的常驻子进程被外部掐断，
 * 之后所有 transform 永久 pending，表现为「transforming… 不动」。同一份 esbuild 命令行正常，
 * 因此这里改成「预处理源码 + 命令行打包」：
 *   1) 预处理：拷 src → 工作区临时目录，替换 vite 专有语法（?url / import.meta.glob），摘掉 CSS import
 *   2) CSS：index.css + shell.css 进 postcss（tailwind + autoprefixer）出 assets/main.css
 *   3) JS：esbuild 命令行 bundle → assets/main.js
 *   4) index.html 手写（资源路径固定）
 *
 * 用法：node scripts/build.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const work = path.join(root, '.tmp', 'build', 'src');
const t0 = Date.now();

/* ---------- 1. 清空 ---------- */
fs.rmSync(dist, { recursive: true, force: true });
fs.rmSync(path.join(root, '.tmp', 'build'), { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });

/* ---------- 2. 预处理源码 ---------- */
const srcRoot = path.join(root, 'src');
let rewritten = 0;

const copyTree = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name);
    const d = path.join(to, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (/\.(tsx?|ts)$/.test(e.name)) {
      let t = fs.readFileSync(s, 'utf8');
      const before = t;
      /* pdf 工作线程：?url → 构建期已拷贝的静态路径 */
      t = t.replace(
        /import\s+workerSrc\s+from\s+'pdfjs-dist\/build\/pdf\.worker\.min\.mjs\?url';/,
        "const workerSrc = '/assets/pdf.worker.min.mjs';",
      );
      /* CSS 统一由 tailwind CLI 出，JS 里任何 css import 都摘掉（否则 esbuild 会再产出一份同名 main.css 覆盖掉） */
      t = t.replace(/^\s*import\s+'[^']+\.css';\s*$/gm, '');
      /* ReaderPage 的 import.meta.glob → 静态 import */
      const re = /const modules = import\.meta\.glob\([\s\S]*?\) as Record<string, string>;/;
      if (re.test(t)) {
        const dir = path.join(srcRoot, 'assets', 'reader');
        const files = fs.readdirSync(dir)
          .filter((f) => /^page-\d+\.png$/i.test(f))
          .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
        const imports = files.map((f, i) => `import __p${i} from '../assets/reader/${f}';`).join('\n');
        const entries = files.map((f, i) => `  '../assets/reader/${f}': __p${i},`).join('\n');
        t = imports + '\nconst modules = {\n' + entries + '\n} as Record<string, string>;' + t.replace(re, '');
      }
      if (t !== before) rewritten += 1;
      fs.writeFileSync(d, t);
    } else {
      fs.copyFileSync(s, d);
    }
  }
};
copyTree(srcRoot, work);

/* ---------- 3. CSS ---------- */
/* 注意：tailwind 的 postcss 插件在本机进程内调用会静默产出空 utilities；
 * 命令行正常，但入口文件必须落在项目内（放 .tmp 下 content 会全部落空），
 * 因此先对 src/index.css 出 utilities，再把 shell.css 原样追加。 */
const twOut = path.join(root, '.tmp', 'build', 'tw.css');
const tw = spawnSync(
  process.execPath,
  [path.join(root, 'node_modules', 'tailwindcss', 'lib', 'cli.js'), '-i', 'src/index.css', '-o', twOut, '--config', 'tailwind.config.js'],
  { cwd: root, stdio: 'inherit' },
);
if (tw.status !== 0) {
  console.error('✗ tailwind 失败，退出码 ' + tw.status);
  process.exit(tw.status ?? 1);
}
fs.writeFileSync(
  path.join(dist, 'assets', 'main.css'),
  fs.readFileSync(twOut, 'utf8') + '\n' + fs.readFileSync(path.join(srcRoot, 'phase0', 'shell.css'), 'utf8'),
);

/* ---------- 4. pdf 工作线程 ---------- */
fs.copyFileSync(
  path.join(root, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
  path.join(dist, 'assets', 'pdf.worker.min.mjs'),
);

/* ---------- 5. JS ---------- */
/* 跨平台：node 执行 esbuild 官方 bin 脚本（自动定位当前平台二进制，不依赖 .cmd） */
const bin = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');
const r = spawnSync(
  process.execPath,
  [bin,
    path.join(work, 'main.tsx'),
    '--bundle',
    '--outdir=' + dist,
    '--outbase=' + path.join(root, '.tmp', 'build'),
    '--entry-names=assets/main',
    '--asset-names=assets/[name]-[hash]',
    '--format=esm',
    '--jsx=automatic',
    '--target=esnext',
    '--minify',
    '--legal-comments=none',
    '--loader:.png=file',
    '--loader:.jpg=file',
    '--loader:.svg=file',
    '--define:process.env.NODE_ENV="production"',
    '--log-level=warning',
  ],
  { cwd: root, stdio: 'inherit' },
);
if (r.status !== 0) {
  console.error('✗ esbuild 失败，退出码 ' + r.status);
  process.exit(r.status ?? 1);
}

/* ---------- 6. index.html ---------- */
fs.writeFileSync(
  path.join(dist, 'index.html'),
  `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="/assets/main.css" />
    <title>输电塔 · 结构设计与仿真</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/main.js"></script>
  </body>
</html>
`,
);

/* ---------- 6.5 修正资源 URL 基准 ----------
   esbuild 以 `name-HASH.png`（不带目录）的形式把图片内联成字符串，
   浏览器按站点根解析成 /name-HASH.png 而 404。这里把 assets 下的 png 再复制一份到
   dist 根，两种 URL 同时可用（约 1.7MB，可接受；比改 import 语义更稳）。 */
for (const f of fs.readdirSync(path.join(dist, 'assets'))) {
  if (/\.png$/i.test(f)) {
    fs.copyFileSync(path.join(dist, 'assets', f), path.join(dist, f));
  }
}

/* ---------- 7. 汇总 ---------- */
const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dist);
const total = files.reduce((s, f) => s + fs.statSync(f).size, 0);
for (const f of files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size).slice(0, 8)) {
  console.log('  ' + path.relative(root, f).padEnd(44) + (fs.statSync(f).size / 1024).toFixed(1) + ' kB');
}
console.log(
  '✓ 构建完成 ' + files.length + ' 个文件 ' + (total / 1024 / 1024).toFixed(2) + ' MB，预处理改写 ' + rewritten + ' 个源文件，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's',
);
/* 清理构建临时目录（产物只在 dist/） */
fs.rmSync(path.join(root, '.tmp', 'build'), { recursive: true, force: true });