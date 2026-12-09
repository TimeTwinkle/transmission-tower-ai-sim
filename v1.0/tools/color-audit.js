/* 配色评审数值实测：WCAG 对比度 / CIELAB L* / ΔE76 / 色弱模拟 */
function hexRgb(h){h=h.replace('#','');return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));}
function lin(c){c/=255;return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4);}
function relL(hex){const[r,g,b]=hexRgb(hex).map(lin);return 0.2126*r+0.7152*g+0.0722*b;}
function contrast(a,b){const L1=relL(a),L2=relL(b);const hi=Math.max(L1,L2),lo=Math.min(L1,L2);return (hi+0.05)/(lo+0.05);}
function srgb2xyz(hex){let[r,g,b]=hexRgb(hex).map(lin);
  const x=r*0.4124564+g*0.3575761+b*0.1804375,y=r*0.2126729+g*0.7151522+b*0.0721750,z=r*0.0193339+g*0.1191920+b*0.9503041;
  return [x,y,z];}
function xyz2lab(hex){let[X,Y,Z]=srgb2xyz(hex);
  X/0.95047;Y/=1.0;Z/=1.08883;
  const f=t=>t>0.008856?Math.cbrt(t):7.787*t+16/116;
  X=f(X);Y=f(Y);Z=f(Z);
  return [116*Y-16, 500*(X-Y), 200*(Y-Z)];}
function lstar(hex){return xyz2lab(hex)[0];}
function dE(hex1,hex2){const l1=xyz2lab(hex1),l2=xyz2lab(hex2);
  return Math.sqrt((l1[0]-l2[0])**2+(l1[1]-l2[1])**2+(l1[2]-l2[2])**2);}
// 色弱模拟（Machulla 矩阵，输入 0-255 sRGB）
const PROTO=[[0.566666,1.399662,-0.476327],[0.165559,0.745609,0.088833],[-0.009856,0.284649,0.723815]];
const DEUT=[[0.494207,1.2492,-0.743417],[0.176094,0.791331,0.032575],[-0.003808,0.032741,0.967524]];
function sim(hex,m){const[r,g,b]=hexRgb(hex);const out=[0,1,2].map(i=>Math.max(0,Math.min(255,Math.round(m[i][0]*r+m[i][1]*g+m[i][2]*b))));
  return '#'+out.map(v=>v.toString(16).padStart(2,'0')).join('');}

const P={
 bg:'#e9e3d2',surface:'#f4efe3',ink:'#23271e',ink2:'#3e4233',ink3:'#5a5e4e',
 brand:'#2e4133',accent:'#a6422a',brandSoft:'#cbd7b2',
 line:'#cdc5ad',line2:'#b6ac8e',ok:'#2c6b52',warn:'#855a11',bad:'#b2352c'
};
const D={
 bg:'#1a1712',surface:'#211d16',ink:'#efe8d7',ink2:'#bdb39c',ink3:'#a0967f',
 brand:'#c7dab4',accent:'#e29a6e',ok:'#7fbf8f',warn:'#c99a44',bad:'#e0806b'
};
console.log('=== 浅色：文字对比度 (WCAG) ===');
console.log('ink  /bg   ',contrast(P.ink,P.bg).toFixed(2));
console.log('ink  /surf ',contrast(P.ink,P.surface).toFixed(2));
console.log('ink2 /bg   ',contrast(P.ink2,P.bg).toFixed(2));
console.log('ink2 /surf ',contrast(P.ink2,P.surface).toFixed(2));
console.log('ink3 /bg   ',contrast(P.ink3,P.bg).toFixed(2));
console.log('ink3 /surf ',contrast(P.ink3,P.surface).toFixed(2));
console.log('--- ΔE76 层级差（文字级） ---');
console.log('ink vs ink2 ΔE',dE(P.ink,P.ink2).toFixed(1),' L*差',(lstar(P.ink)-lstar(P.ink2)).toFixed(1));
console.log('ink2 vs ink3 ΔE',dE(P.ink2,P.ink3).toFixed(1),' L*差',(lstar(P.ink2)-lstar(P.ink3)).toFixed(1));
console.log('--- 非文本 (边框/按钮/焦点 vs bg) ---');
console.log('line /bg   ',contrast(P.line,P.bg).toFixed(2));
console.log('line2/bg   ',contrast(P.line2,P.bg).toFixed(2));
console.log('brand/bg   ',contrast(P.brand,P.bg).toFixed(2));
console.log('btn文字 surface/on brand ',contrast(P.surface,P.brand).toFixed(2));
console.log('--- 选中态背景 vs 页面背景 ΔE ---');
console.log('brandSoft vs bg ΔE',dE(P.brandSoft,P.bg).toFixed(1),' L*差',(lstar(P.brandSoft)-lstar(P.bg)).toFixed(1));
console.log('--- 主色 vs 警示色 L* 差（需≥15） ---');
console.log('brand vs warn L*差',(Math.abs(lstar(P.brand)-lstar(P.warn))).toFixed(1),' ΔE',dE(P.brand,P.warn).toFixed(1));
console.log('ok vs warn L*差',(Math.abs(lstar(P.ok)-lstar(P.warn))).toFixed(1));
console.log('=== 色弱模拟（浅） ===');
console.log('brand #2e4133 -> 原型',sim(P.brand,PROTO),' 二型',sim(P.brand,DEUT));
console.log('warn  #855a11 -> 原型',sim(P.warn,PROTO),' 二型',sim(P.warn,DEUT));
console.log('ok    #2c6b52 -> 原型',sim(P.ok,PROTO),' 二型',sim(P.ok,DEUT));
console.log('bad   #b2352c -> 原型',sim(P.bad,PROTO),' 二型',sim(P.bad,DEUT));

console.log('\n=== 深色：文字对比度 ===');
console.log('ink /bg   ',contrast(D.ink,D.bg).toFixed(2));
console.log('ink2 /bg  ',contrast(D.ink2,D.bg).toFixed(2));
console.log('ink3 /bg  ',contrast(D.ink3,D.bg).toFixed(2));
console.log('ink /surf ',contrast(D.ink,D.surface).toFixed(2));
console.log('ink2/surf ',contrast(D.ink2,D.surface).toFixed(2));
console.log('brand/bg  ',contrast(D.brand,D.bg).toFixed(2));
console.log('btn文字 darkbg/on brand ',contrast(D.bg,D.brand).toFixed(2));
console.log('ok /bg    ',contrast(D.ok,D.bg).toFixed(2));
console.log('warn /bg  ',contrast(D.warn,D.bg).toFixed(2));
console.log('bad  /bg  ',contrast(D.bad,D.bg).toFixed(2));
console.log('accent/bg ',contrast(D.accent,D.bg).toFixed(2));
console.log('--- 深色 ΔE 层级差 ---');
console.log('ink vs ink2 ΔE',dE(D.ink,D.ink2).toFixed(1),' L*差',(lstar(D.ink)-lstar(D.ink2)).toFixed(1));
console.log('ink2 vs ink3 ΔE',dE(D.ink2,D.ink3).toFixed(1),' L*差',(lstar(D.ink2)-lstar(D.ink3)).toFixed(1));
console.log('--- 深色 选中 vs 页底 ΔE ---');
console.log('wb-soft #2c3423 vs bg ΔE',dE('#2c3423',D.bg).toFixed(1));
console.log('--- 深色 主色 vs 警示 L* 差 ---');
console.log('brand vs warn L*差',(Math.abs(lstar(D.brand)-lstar(D.warn))).toFixed(1));
console.log('=== 色弱模拟（深） ===');
console.log('brand',sim(D.brand,DEUT),' warn',sim(D.warn,DEUT),' ok',sim(D.ok,DEUT),' bad',sim(D.bad,DEUT));
