'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'single-source', 'design.html');
let html = fs.readFileSync(FILE, 'utf8');

// 找 panel.tool 的开始
const OPEN_MARKER = '<div class="panel tool"';
const openIdx = html.indexOf(OPEN_MARKER);
if (openIdx < 0) { console.error('panel.tool 开始未找到'); process.exit(1); }

// 深度匹配找到 panel.tool 的闭合 </div>
let depth = 0;
let end = -1;
for (let i = openIdx; i < html.length; i++) {
  if (html.startsWith('<div', i) || html.startsWith('<DIV', i)) depth++;
  if (html.startsWith('</div>', i) || html.startsWith('</DIV>', i)) {
    depth--;
    if (depth === 0) { end = i + '</div>'.length; break; }
  }
}
if (end < 0) { console.error('panel.tool 闭合未找到'); process.exit(1); }

console.log('panel.tool 范围:', openIdx, '-', end, '长度:', end - openIdx);

const before = html.slice(0, openIdx);
const after = html.slice(end);

const NEW_TOOL = `  <div class="panel tool" data-page-node-id="5KBCjM657K9QC9er6faRHy">
    <button class="float-pin" id="floatPin" type="button" title="收拢参数浮层">⇥ 收拢</button>
    <div class="panel-h"><span class="ph-t">工具箱</span></div>
    <div class="tools">

      <div class="grp" id="grpA">
        <div class="grp-h" data-grp="A"><span class="arrow"></span><b>A.</b> 起点 · 导入 / 模板</div>
        <div class="grp-b">
          <div class="src-banner" id="srcBanner" style="margin-bottom:6px">
            <span class="tag2" id="srcBannerTag">来源</span>
            <span class="desc" id="srcBannerDesc"></span>
            <span class="reset" id="srcBannerReset">更换</span>
          </div>
          <button class="tbtn" id="impCalcBtn"><span class="ic">📄</span>导入计算书</button>
          <button class="tbtn" id="impCadBtn"><span class="ic">📐</span>导入 CAD（DXF）</button>
          <input accept=".pdf,.doc,.docx,.txt,.md,.dxf" id="impFile" type="file" style="display:none">
          <div style="height:1px;background:var(--line);margin:7px 0"></div>
          <button class="tbtn" id="tplBtn"><span class="ic">🏗</span>加载内置模板</button>
          <button class="tbtn" id="saveTplBtn"><span class="ic">💾</span>保存为模板</button>
          <div class="tpl-list" id="tplList"><div class="empty" style="padding:4px 0">尚无自定义模板</div></div>
        </div>
      </div>

      <div class="grp" id="grpB">
        <div class="grp-h" data-grp="B"><span class="arrow"></span><b>B.</b> 参数配置</div>
        <div class="grp-b" id="cfgPanel">
          <div class="cfg-sec" id="cfgMat">
            <div class="hd"><span class="t">① 材料</span><span class="src" id="cfgMatSrc">—</span></div>
            <div class="cfg-row"><label>体系</label><select id="cMaterial">
              <option value="bamboo">竹材（E≈6 GPa）</option>
              <option value="steel">钢管（E≈206 GPa）</option>
              <option value="custom">自定义</option>
            </select></div>
            <div class="cfg-row"><label>E (GPa)</label><input id="cE" type="number" step="0.5" min="0"></div>
            <div class="cfg-row"><label>ρ (g/cm³)</label><input id="cRho" type="number" step="0.05" min="0"></div>
            <div class="cfg-row"><label>抗拉 (MPa)</label><input id="cTensile" type="number" step="1" min="0"></div>
            <div class="cfg-row"><label>抗压 (MPa)</label><input id="cCompressive" type="number" step="1" min="0"></div>
            <div class="cfg-row"><label>γₘ / μ</label><span style="display:flex;gap:5px"><input id="cGamma" type="number" step="0.1" min="1" max="2.5" style="width:48%"><input id="cMu" type="number" step="0.1" min="0.5" max="2" style="width:48%"></span></div>
            <div class="cfg-row"><label>γ<sub>R</sub></label><input id="cGammaR" type="number" step="0.1" min="1" max="2.5" value="1.5"></div>
            <div class="cfg-row"><label>稳定体系</label><select id="cStabSystem">
              <option value="bamboo_custom" selected>竹材 · λc 法</option>
              <option value="timber_gb50005">木构 · λc 法</option>
              <option value="steel_gb50017">钢构 · α 曲线</option>
              <option value="custom">自定义</option>
            </select></div>
            <div class="cfg-row" id="cStabCurveRow" style="display:none"><label>稳定曲线</label><select id="cStabCurve"><option value="a">a</option><option value="b" selected>b</option><option value="c">c</option><option value="d">d</option></select></div>
            <div class="cfg-note" id="cfgMatL3Note" style="color:var(--ink3);font-size:10px">E/ρ/强度预填 <b>L3 示例</b>（可编辑·非判据）</div>
            <div class="cfg-note" id="cfgMatNote"></div>
            <div class="mat-card" id="matCard">
              <div class="mc" data-mat="bamboo" data-e="6" data-rho="0.8" data-t="60" data-c="30"><b>竹材</b><small>E=6 · ρ=0.8</small></div>
              <div class="mc" data-mat="steel" data-e="206" data-rho="7.85" data-t="370" data-c="370"><b>钢管</b><small>E=206 · ρ=7.85</small></div>
              <div class="mc" data-mat="custom"><b>自定义</b><small>手填</small></div>
              <div class="mc" data-mat="ref" data-e="6" data-rho="0.8" data-t="60" data-c="30"><b>参考值</b><small>赛题示例</small></div>
            </div>
          </div>
          <div class="cfg-sec" id="cfgSec">
            <div class="hd"><span class="t">② 截面</span><span class="src" id="cfgSecSrc">手动</span></div>
            <div class="cfg-row"><label>形状</label><select id="cShape">
              <option value="box">箱形</option><option value="tube">圆管</option><option value="rect">实心矩形</option>
              <option value="bark_single">竹皮单层</option><option value="bark_double">竹皮双层</option>
            </select></div>
            <div class="cfg-row" data-sec="bh"><label>b (mm)</label><input id="cSecB" type="number" step="0.5" min="0"></div>
            <div class="cfg-row" data-sec="bh"><label>h (mm)</label><input id="cSecH" type="number" step="0.5" min="0"></div>
            <div class="cfg-row" data-sec="tube" style="display:none"><label>d (mm)</label><input id="cSecD" type="number" step="0.5" min="0"></div>
            <div class="cfg-row" data-sec="bark" style="display:none"><label>w (mm)</label><input id="cSecW" type="number" step="1" min="0"></div>
            <div class="cfg-row" data-sec="t"><label>t (mm)</label><input id="cSecT" type="number" step="0.1" min="0"></div>
            <div class="cfg-note" id="cfgSecNote">箱形 A=b·h−(b−2t)(h−2t)，I_min 由服务端实算</div>
          </div>
          <div class="cfg-sec" id="cfgGeo">
            <div class="hd"><span class="t">③ 几何</span><span class="src" id="cfgGeoSrc">—</span></div>
            <div class="cfg-row"><label>塔高</label><input id="cH" type="number" step="50"></div>
            <div class="cfg-row"><label>底边</label><input id="cBase" type="number" step="50"></div>
            <div class="cfg-row"><label>顶面</label><input id="cTop" type="number" step="50"></div>
            <div class="cfg-row"><label>横担</label><input id="cArm" type="number" step="50"></div>
            <div class="cfg-row"><label>层数</label><input id="cLayers" type="number" min="3" max="18"></div>
            <div class="cfg-note" id="cfgGeoNote"></div>
          </div>
          <div class="cfg-sec" id="cfgLoad">
            <div class="hd"><span class="t">④ 荷载</span><span class="src" id="cfgLoadSrc">—</span></div>
            <div style="display:flex;gap:4px;flex-wrap:wrap" id="caseChips">
              <span class="case-chip" data-case="level1_4kg_sym">L1 · 4kg 对称</span>
              <span class="case-chip on" data-case="level2_6kg_asym">L2 · 6kg 不对称</span>
              <span class="case-chip" data-case="level3_12kg_sym">L3 · 12kg 对称</span>
            </div>
            <div class="cfg-row"><label>容差 (mm)</label><input id="cTol" type="number" step="1"></div>
            <div class="cfg-row"><label>螺钉</label><input id="cScrew" type="number" step="1" min="1"></div>
            <div class="cfg-note" id="cfgLoadNote"></div>
          </div>
          <div class="cfg-sec" id="cfgColor" style="border-top:1px dashed var(--line);margin-top:6px;padding-top:4px">
            <div class="hd"><span class="t">配色</span><span class="src">· 5 项</span></div>
            <div class="cfg-row"><label>杆件</label><input id="cEdge" type="color" value="#8296ad"></div>
            <div class="cfg-row"><label>长杆预警</label><input id="cLong" type="color" value="#b5651d"></div>
            <div class="cfg-row"><label>自由节点</label><input id="cNode" type="color" value="var(--brand)"></div>
            <div class="cfg-row"><label>固定支座</label><input id="cFix" type="color" value="var(--ok)"></div>
            <div class="cfg-row"><label>选中/拉伸</label><input id="cSel" type="color" value="var(--bad)"></div>
            <button class="tbtn" id="resetColorBtn" style="margin-top:2px"><span class="ic">↺</span>恢复默认配色</button>
          </div>
        </div>
      </div>

      <div class="grp" id="grpC">
        <div class="grp-h" data-grp="C"><span class="arrow"></span><b>C.</b> 画布操作</div>
        <div class="grp-b">
          <div id="toolModeSec">
            <button class="tbtn on" data-mode="select"><span class="ic">✥</span>选择<kbd>V</kbd></button>
            <button class="tbtn" data-mode="node"><span class="ic">＋</span>画节点<kbd>N</kbd></button>
            <button class="tbtn" data-mode="link"><span class="ic">╱</span>连杆<kbd>L</kbd></button>
            <button class="tbtn" data-mode="del"><span class="ic">✕</span>删除<kbd>D</kbd></button>
            <button class="tbtn" id="fixBtn" type="button"><span class="ic">⚓</span>柱脚<kbd>F</kbd></button>
            <div style="height:1px;background:var(--line);margin:5px 0"></div>
            <button class="tbtn" id="undoBtn"><span class="ic">↶</span>撤销<kbd>⌘Z</kbd></button>
            <button class="tbtn" id="genBtn"><span class="ic">🏗</span>按几何生成</button>
            <button class="tbtn" id="exportBtn"><span class="ic">⇩</span>导出 JSON</button>
          </div>
        </div>
      </div>

      <div class="grp" id="grpD">
        <div class="grp-h" data-grp="D"><span class="arrow"></span><b>D.</b> 检查 · 导出 · 求解</div>
        <div class="grp-b">
          <div class="trace-card" id="traceCard" style="margin-bottom:6px">
            <div class="tc-hd" id="traceToggle">◈ 溯源明细 <span style="margin-left:auto;font-weight:400;font-size:9px">展开</span></div>
            <div class="tc-body">
              <div class="tc-row"><span class="k">材料</span><span class="v" id="traceMat">—</span></div>
              <div class="tc-row"><span class="k">截面</span><span class="v" id="traceSec">—</span></div>
              <div class="tc-row"><span class="k">A/I/r</span><span class="v" id="traceSecCalc">—</span></div>
              <div class="tc-row"><span class="k">几何</span><span class="v" id="traceGeo">—</span></div>
              <div class="tc-row"><span class="k">荷载</span><span class="v" id="traceLoad">—</span></div>
              <div class="tc-row"><span class="k">冻结阈值</span><span class="v" id="traceFrozen">—</span></div>
            </div>
          </div>
          <div class="stree-card" id="streeCard" style="margin-bottom:6px">
            <div class="shd">▤ 结构树 <span class="ssum" id="streeSum">—</span></div>
            <div class="sbody" id="streeBody"><div class="st-empty">画布为空 · 导入或手动建</div></div>
          </div>
          <div class="stree-card fig-card" id="figCard">
            <div class="shd">▧ 图件导出 <span class="ssum">SVG · 服务端投影</span></div>
            <div class="sbody">
              <button class="tbtn" id="figFront" type="button">正视图 SVG</button>
              <button class="tbtn" id="figSide" type="button">侧视图 SVG</button>
              <button class="tbtn" id="calcBookBtn" type="button">计算书 HTML</button>
            </div>
          </div>
          <button class="solve-btn" id="solveBtn" disabled style="margin-top:10px;width:100%">▶ 求解并验算<span class="sub">画布将按当前几何生成 · 结果写入右栏</span></button>
        </div>
      </div>

    </div>
  </div>`;

const result = before + NEW_TOOL + after;
fs.writeFileSync(FILE, result, 'utf8');
console.log('OK');
