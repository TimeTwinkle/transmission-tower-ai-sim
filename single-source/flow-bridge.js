/* ===================================================================
 * flow-bridge.js — 增量注入桥（四页共用，不改原页面一行功能）
 * · 顶部四页切换 → 顺序步骤条（允许回退 / 禁止跳过）
 * · 首屏两级二选一 + 输入/过程/输出三列工作台（解读页）
 * · 右栏 12 面板分组 + 关键结论提级到首屏（设计台）
 * · 侧栏三态：展开 / 折叠 / 收起
 * · 所有运行按钮真实调用本地 Node 内核 /api/*
 * =================================================================== */
(function(){
  'use strict';
  var F=window.Flow;
  if(!F){console.warn('[flow-bridge] Flow 未加载');return;}
  var fname=(location.pathname.split('/').pop()||'index.html').toLowerCase();
  var PAGE=/design\.html/.test(fname)?2:/generator\.html/.test(fname)?3:/reader\.html/.test(fname)?4:1;
  var S=F.state();
  var demo=(S.path==='demo');

  function el(tag,cls,html){var e=document.createElement(tag);if(cls)e.className=cls;if(html!=null)e.innerHTML=html;return e;}
  function esc(s){return F.esc(s);}
  function $(id){return document.getElementById(id);}

  /* ---------- 1. 门控：禁止跳过（演示路径全解锁） ---------- */
  if(PAGE>1 && !demo && PAGE>S.unlocked){
    if(!F.gate(PAGE)){
      var box=document.querySelector('.gate-box');
      if(box){
        var bd=el('button','btn demo','先看内置示例演示 · 四页全部解锁');
        bd.onclick=function(){F.setPath('demo');F.unlock(4);location.reload();};
        box.insertBefore(bd,box.firstChild);
      }
      return;
    }
  }

  /* ---------- 2. 流程条（替代顶部四页切换） ---------- */
  function fixWorkspaceHeight(){
    var ws=document.querySelector('.workspace');if(!ws)return;
    var t=document.querySelector('.topbar'),s=document.querySelector('.subbar'),b=$('flowBar');
    var h=(t?t.offsetHeight:0)+(s?s.offsetHeight:0)+(b?b.offsetHeight:0);
    ws.style.height='calc(100vh - '+h+'px)';ws.style.minHeight='0';
  }
  function loadChips(){
    F.api('/api/schema').then(function(r){
      var d=r.data||{},defs=d.criteria_defs||d.criteria||[];
      var c=$('fwCritChip');if(c)c.innerHTML='判据 <b>'+(Array.isArray(defs)?defs.length:0)+'</b> 项';
    }).catch(function(){var c=$('fwCritChip');if(c)c.innerHTML='判据 <b>—</b>';});
    var s=F.state(),a=(s.path&&s.artifacts[s.path])?s.artifacts[s.path]:{};
    var c2=$('fwResultChip');if(c2)c2.innerHTML='产物 <b>'+Object.keys(a).length+'</b> 项';
  }
  function injectFlowBar(){
    document.querySelectorAll('.nav a[href$=".html"],.formnav a[href$=".html"],.formtab[href$=".html"]').forEach(function(a){a.style.display='none';});
    var top=document.querySelector('.topbar'),sub=document.querySelector('.subbar');
    /* reader 页只有 .tip 顶条、没有 .topbar/subbar → 用 .tip 作锚点 */
    var anchor=sub||top||document.querySelector('.tip')||null;
    if($('flowBar'))return;
    var bar=el('div','flow-bar');bar.id='flowBar';
    var steps=F.STAGES.map(function(st,i){
      var cls=st.n===PAGE?'on':((st.n<=S.unlocked||demo)?'done':'lock');
      var go=((st.n<=S.unlocked||demo)&&st.n!==PAGE)?'data-go="'+st.url+'"':'';
      var sep=i<F.STAGES.length-1?'<span class="fw-sep"></span>':'';
      return '<button class="fw-stp '+cls+'" '+go+' title="'+esc(st.desc)+(st.n>S.unlocked?'（未解锁）':'')+'">'+
             '<span class="n">'+st.n+'</span><span>'+esc(st.name)+'</span></button>'+sep;
    }).join('');
    var p=F.PATHS[S.path];
    var pathChip=p?'<span class="fw-chip path'+(demo?' demo':'')+'">'+esc(p.label)+(demo?' · 演示':'')+'</span>':'';
    var nextBtn=PAGE<4?'<button class="fw-next" id="fwNext">下一步 · '+esc(F.STAGES[PAGE].name)+' →</button>':
                        '<button class="fw-next gold" id="fwNext">↺ 重新开始</button>';
    bar.innerHTML='<div class="fw-steps">'+steps+'</div>'+
      '<div class="fw-metrics">'+
        '<span class="fw-chip" id="fwConn"><span class="dot"></span><span id="fwConnText">探测内核…</span></span>'+
        '<span class="fw-chip" id="fwCritChip">判据 <b>—</b></span>'+
        '<span class="fw-chip" id="fwResultChip">产物 <b>—</b></span>'+
        pathChip+nextBtn+'</div>';
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(bar,anchor.nextSibling);
    else document.body.insertBefore(bar,document.body.firstChild);
    bar.querySelectorAll('[data-go]').forEach(function(b){b.onclick=function(){location.href=b.getAttribute('data-go');};});
    var nx=$('fwNext');
    if(nx)nx.onclick=function(){
      if(PAGE>=4){F.reset();location.href=F.STAGES[0].url;return;}
      F.unlock(PAGE+1);location.href=F.STAGES[PAGE].url;
    };
    /* 独立探测：用 fwConn/fwConnText 专属 id，避免与原页面 connText 撞 id 导致永不刷新 */
    (function(){
      var badge=$('fwConn'),tx=$('fwConnText');if(!badge||!tx)return;
      fetch('/api/health',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
        var ok=d&&d.ok!==false&&/node/i.test(String(d.runtime||''));
        badge.className='fw-chip '+(ok?'on':'off');
        tx.textContent=ok?('Node 内核在线'+(d.runtime?' · '+d.runtime:'')):'内核异常';
      }).catch(function(){badge.className='fw-chip off';tx.textContent='内核未连接';});
    })();
    loadChips();
    if(PAGE===2)setTimeout(fixWorkspaceHeight,80);
  }

  /* ---------- 3. 解读页：两级二选一 + 三列工作台 ---------- */
  /* 每个环节绑定真实接口的方法与入参类型；不同路径 / 不同环节绝不共用同一 payload */
  var EP={
    '/api/requirement/read':      {m:'POST',pk:'text'},
    '/api/generator/plan':        {m:'GET', pk:'none'},
    '/api/solve':                 {m:'POST',pk:'model'},
    '/api/design/simulate/all':   {m:'POST',pk:'model'},
    '/api/design/simulate':       {m:'POST',pk:'model'},
    '/api/kernel/calc-book.csv':  {m:'GET', pk:'none'},
    '/api/kernel/calc-book.html': {m:'GET', pk:'none'},
    '/api/parse/design-book':     {m:'POST',pk:'text'},
    '/api/parse/cad':             {m:'POST',pk:'dxf'},
    '/api/verify/results':        {m:'GET', pk:'none'},
    '/api/design/review':         {m:'POST',pk:'review'}
  };
  var DXF_SAMPLE=['0','SECTION','2','ENTITIES','0','LINE','8','TOWER','10','0','20','0','30','0',
                  '11','100','21','0','31','0','0','LINE','8','TOWER','10','100','20','0','30','0',
                  '11','100','21','100','31','0','0','ENDSEC','0','EOF'].join('\n');
  function payload(pk){
    if(pk==='text')return {text:window.__FW_TEXT__||'输电塔模型塔高600mm，底宽200mm，顶宽50mm。',
                           name:'内置赛题',filename:'builtin.txt'};
    if(pk==='dxf')return {text:DXF_SAMPLE,filename:'sample.dxf'};
    if(pk==='review')return {structure:window.__FW_REVIEW__||{nodes:[],bars:[],fixed_nodes:[],load_nodes:[]},
      load_case:'level2_6kg_asym',
      material:{E_GPa:6,density_g_cm3:0.8,tensile_MPa:60,compressive_MPa:30,poisson_ratio:0.3},
      criteria:[{id:'C-1',name:'柱脚脱开',limit:100,unit:'N',source:'llm'}]};
    /* model：预取完成后由 __FW_BODY__ 提供（含 case_id 与内置模板节点/杆件） */
    return window.__FW_BODY__||{
      schema_version:'1.0',case_id:'level2_6kg_asym',solver:'formula',load_case:'level2_6kg_asym',
      structure:{preset:'transmission_tower',nodes:[],bars:[],
        design_variables:{tower_height_mm:600,base_mm:[200,200],top_mm:[50,50],taper_ratio:0.15,
          arm_total_mm:500,arm_bottom_mm:400,arm_overhang_mm:200,arm_height_mm:85,
          base_plate_mm:[300,300],hang_distance_mm:500,hang_tol_mm:10,screw_d_mm:4,screw_count:6,
          section_id:'3x3',layers:9}},
      material:{E_GPa:6,density_g_cm3:0.8,tensile_MPa:60,compressive_MPa:30,poisson_ratio:0.3},
      criteria:[{id:'C-1',name:'柱脚脱开',limit:100,unit:'N',source:'llm'}]
    };
  }
  function fwBody(){return payload('model');}
  function injectWorkbench(){
    var mainWrap=null;
    document.querySelectorAll('.wrap').forEach(function(w){if(w.querySelector('.card'))mainWrap=w;});
    if(!mainWrap||$('fwWorkbench'))return;
    var wb=el('div','fw-workbench');wb.id='fwWorkbench';
    wb.innerHTML='<div class="fw-wb-head"><h2>开始之前 · 请选择使用方式</h2>'+
      '<p>先确认身份，再选择设计路径。流程按顺序推进，可随时回退；未完成的环节不会被跳过。</p></div>'+
      '<div class="fw-wb-body">'+
        '<div class="fw-level">第一级 · 身份</div>'+
        '<div class="fw-choices" id="fwL1">'+
          '<button class="fw-choice" data-l1="demo"><span class="badge">推荐先看</span><span class="ic">▣</span>'+
            '<strong>评委 / 新手 · 内置示例演示</strong><span>现成力学案例，直接浏览四页成果，不参与正式判据，不写入计算书。</span></button>'+
          '<button class="fw-choice" data-l1="real"><span class="badge blue">正式流程</span><span class="ic">◈</span>'+
            '<strong>我是真实用户</strong><span>进入正式设计流程，需选择下面两条路径之一，并按顺序完成各环节。</span></button>'+
        '</div>'+
        '<div class="fw-level2" id="fwL2">'+
          '<div class="fw-level">第二级 · 真实用户路径（二选一）</div>'+
          '<div class="fw-choices" id="fwL2Choices">'+
            '<button class="fw-choice" data-path="zero"><span class="ic">◧</span><strong>从零设计</strong>'+
              '<span>明确输入 → 设计说明 / 正侧视图 / 强度计算 / 模拟 / 位移分析 → 导出图件 → 汇总计算书。</span></button>'+
            '<button class="fw-choice" data-path="composite"><span class="ic">▤</span><strong>复合计算（导入计算书 / CAD）</strong>'+
              '<span>提取核心结论 + 保留原文依据 → 独立验算 → 比对报告 + 未考虑项与修改建议。</span></button>'+
          '</div></div>'+
        '<div id="fwCols"></div>'+
        '<div class="fw-note" id="fwNote">选择后将展开「输入 / 过程产物 / 输出」三列；不同路径的产物彼此隔离，绝不混用。所有运行按钮真实调用本地 Node 内核。</div>'+
      '</div>';
    mainWrap.insertBefore(wb,mainWrap.firstChild);

    function renderCols(path){
      var P=F.PATHS[path],host=$('fwCols');if(!host)return;
      if(!P){host.innerHTML='';return;}
      var inputs=(P.inputs||[]).map(function(x,i){return '<div class="fw-item"><span class="k">'+(i+1)+'</span><div class="t"><b>'+esc(x)+'</b><small>由本页输入 / 由上一环节传入</small></div></div>';}).join('')||
        '<div class="fw-item"><div class="t"><b>无需输入</b><small>直接浏览内置示例成果</small></div></div>';
      var steps=(P.steps||[]).map(function(st,i){
        return '<div class="fw-item"><span class="k">'+(i+1)+'</span><div class="t"><b>'+esc(st.name)+'</b><small>'+esc(st.desc)+'</small>'+
          '<button class="fw-run" data-step="'+esc(st.id)+'" data-api="'+esc(st.api)+'">运行 · '+esc(st.name)+'</button>'+
          '<div class="fw-state" id="st_'+esc(st.id)+'"></div></div></div>';
      }).join('')||'<div class="fw-item"><div class="t"><b>演示浏览</b><small>点顶部步骤条切换四页</small></div></div>';
      var outs=(P.outputs||[]).map(function(x,i){return '<div class="fw-item"><span class="k">'+(i+1)+'</span><div class="t"><b>'+esc(x)+'</b><small>仅在本路径下生成与留存</small></div></div>';}).join('');
      host.innerHTML='<div class="fw-cols">'+
        '<div class="fw-col"><h4>输入 <span class="tag">INPUT</span></h4>'+inputs+'</div>'+
        '<div class="fw-col mid"><h4>过程产物 <span class="tag">PROCESS</span></h4>'+steps+'</div>'+
        '<div class="fw-col out"><h4>输出 <span class="tag">OUTPUT</span></h4>'+outs+'</div></div>';
      host.querySelectorAll('.fw-run').forEach(function(btn){btn.onclick=function(){runStep(btn,path);};});
    }
    function runStep(btn,path){
      var st=(F.PATHS[path].steps||[]).filter(function(s){return s.id===btn.getAttribute('data-step');})[0];
      if(!st)return;
      var ep=btn.getAttribute('data-api'),stateEl=$('st_'+st.id);
      btn.disabled=true;
      if(stateEl)stateEl.innerHTML='<span class="fw-spin"></span> 调用 '+esc(ep)+' …';
      var cfg=EP[ep]||{m:'GET',pk:'none'};
      var p=(cfg.m==='POST')?F.api(ep,{method:'POST',body:payload(cfg.pk)}):F.api(ep);
      p.then(function(r){
        F.putArtifact(st.id,r.data,st.name);
        if(stateEl){stateEl.className='fw-state ok';stateEl.textContent='OK · '+r.ms+' ms · 已留存为本路径产物';
          var card=el('div','fw-artifact','<div class="a-h"><span>'+esc(st.name)+'</span><span class="a-tag">'+esc(ep)+'</span></div><pre>'+esc(F.fmt(r.data,700))+'</pre>');
          stateEl.parentNode.appendChild(card);}
        F.toast(st.name+' 完成（'+r.ms+' ms）','ok');loadChips();
      }).catch(function(e){
        if(stateEl){stateEl.className='fw-state err';stateEl.textContent='失败 · '+esc(e.message);}
        F.toast(st.name+' 失败：'+e.message,'err');
      }).then(function(){btn.disabled=false;});
    }
    // 预取真实模型 + 内置赛题原文，保证「设计说明 / 强度计算 / 独立验算」等按钮真能跑通服务端口
    F.api('/api/template/tower').then(function(r){
      var t=r.data||{};
      window.__FW_BODY__={
        schema_version:'1.0',case_id:'level2_6kg_asym',solver:'formula',load_case:'level2_6kg_asym',
        structure:{preset:'transmission_tower',nodes:t.nodes,bars:t.edges||t.bars,
          design_variables:{tower_height_mm:600,base_mm:[200,200],top_mm:[50,50],taper_ratio:0.15,
            arm_total_mm:500,arm_bottom_mm:400,arm_overhang_mm:200,arm_height_mm:85,
            base_plate_mm:[300,300],hang_distance_mm:500,hang_tol_mm:10,screw_d_mm:4,screw_count:6,
            section_id:'3x3',layers:9}},
        material:{E_GPa:6,density_g_cm3:0.8,tensile_MPa:60,compressive_MPa:30,poisson_ratio:0.3},
        criteria:[{id:'C-1',name:'柱脚脱开',limit:100,unit:'N',source:'llm'},
                  {id:'C-2',name:'强度超限',limit:60,unit:'MPa',source:'llm'}]
      };
      // 审阅接口要通用模型（字符串 id / fixed_nodes / load_nodes）
      var ns=(t.nodes||[]).map(function(n){return {id:'n'+n.id,x:n.x,y:n.y,z:n.z};});
      var es=(t.edges||t.bars||[]).map(function(e){return {id:'b'+e.id,n1:'n'+e.a,n2:'n'+e.b,section:'3x3',group:e.group||'template'};});
      var fx=(t.feet||[]).map(function(id){return 'n'+id;});
      var bx=(t.nodes||[]).slice().sort(function(a,b){return Math.abs(b.x)-Math.abs(a.x);}).slice(0,2);
      window.__FW_REVIEW__={nodes:ns,bars:es,fixed_nodes:fx,load_nodes:bx.map(function(n){return {id:'n'+n.id};})};
    }).catch(function(){});
    F.api('/api/requirement/builtin').then(function(r){
      var d=r.data||{};window.__FW_TEXT__=d.text||'';
    }).catch(function(){});

    /* 模式门：选择即写入体系标记，工作台据此切换到演示 / 正式两套独立导航 */
    function setMode(m){try{localStorage.setItem('tower3d_mode_v1',m);}catch(e){}}
    wb.querySelectorAll('[data-l1]').forEach(function(b){
      b.onclick=function(){
        wb.querySelectorAll('[data-l1]').forEach(function(x){x.classList.remove('on');});
        b.classList.add('on');
        var v=b.getAttribute('data-l1'),l2=$('fwL2');
        if(v==='demo'){
          setMode('demo');F.setPath('demo');F.unlock(4);l2.classList.remove('show');renderCols('demo');
          $('fwNote').textContent='演示模式：四页已全部解锁，可直接点顶部步骤条浏览。演示不参与正式判据，也不写入计算书。';
          F.toast('已进入内置示例演示 · 独立演示体系','ok');
          setTimeout(function(){location.reload();},800);
        }else{
          setMode('real');l2.classList.add('show');
          $('fwNote').textContent='请选择「从零设计」或「复合计算」，然后逐项运行过程环节。';
          renderCols(null);
        }
      };
    });
    wb.querySelectorAll('[data-path]').forEach(function(b){
      b.onclick=function(){
        wb.querySelectorAll('[data-path]').forEach(function(x){x.classList.remove('on');});
        b.classList.add('on');
        var p=b.getAttribute('data-path');setMode('real');F.setPath(p);renderCols(p);
        $('fwNote').textContent='当前路径：'+F.PATHS[p].label+'。产物按路径隔离留存；完成后点顶部「下一步」推进。';
        F.toast('已选择：'+F.PATHS[p].label,'ok');
        setTimeout(function(){location.reload();},800);
      };
    });
    var cur=F.state().path;
    if(cur==='demo'){
      var d=wb.querySelector('[data-l1="demo"]');if(d)d.classList.add('on');renderCols('demo');
      if($('fwNote'))$('fwNote').textContent='演示模式：四页已全部解锁，可直接点顶部步骤条浏览。演示不参与正式判据，也不写入计算书。';
    }else if(cur){
      var l1=$('fwL1');if(l1)l1.classList.add('fw-l1-done');
      var r=wb.querySelector('[data-l1="real"]');if(r)r.classList.add('on');
      $('fwL2').classList.add('show');
      var c=wb.querySelector('[data-path="'+cur+'"]');if(c)c.classList.add('on');
      renderCols(cur);
      if($('fwNote'))$('fwNote').textContent='当前路径：'+F.PATHS[cur].label+'。产物按路径隔离留存；完成后点顶部「下一步」推进。';
    }
  }

  /* ---------- 4. 设计台：右栏分组 + 关键结论提级 ---------- */
  function groupRightPanels(){
    var rc=document.querySelector('.right-col');if(!rc||$('fwTabs'))return;
    var panels=[].slice.call(rc.querySelectorAll('.panel.inspect'));
    if(!panels.length)return;
    var GROUPS=[
      {id:'overview',label:'总览 · 结论',ids:['conclusionPanel','corePanel'],cls:['sim-panel','review-panel']},
      {id:'model',label:'建模与调参',ids:['comboPanel','paramPanel','seqPanel'],cls:[]},
      {id:'evidence',label:'证据与复现',ids:['aiPanel','reproPanel','limitPanel'],cls:['vv-panel']}
    ];
    function groupOf(p){
      for(var i=0;i<GROUPS.length;i++){
        var g=GROUPS[i];
        if(g.ids.indexOf(p.id)>=0)return g.id;
        for(var j=0;j<g.cls.length;j++)if(p.classList.contains(g.cls[j]))return g.id;
      }
      return 'overview';
    }
    panels.forEach(function(p){
      var g=groupOf(p);p.setAttribute('data-fwgroup',g);
      /* 不写内联 order：让 flow.css 的负 order 把「结论/核心发现/仿真/审阅」提到右栏最上方 */
      if(g==='overview'&&!p.id&&!p.classList.contains('sim-panel')&&!p.classList.contains('review-panel'))p.classList.add('fw-top');
      /* 「实时结构检查」常驻：切任何标签都保留（含固定支座/三角化不足提示、导入硬约束占位） */
      if(p.querySelector('#checkBox')||/实时结构检查/.test((p.querySelector('.panel-h')||{}).textContent||''))p.classList.add('fw-pinned');
    });
    var tabs=el('div','fw-tabs');tabs.id='fwTabs';
    tabs.innerHTML='<span class="lab">右栏</span>'+
      GROUPS.map(function(g,i){return '<button class="fw-tab'+(i===0?' on':'')+'" data-g="'+g.id+'">'+g.label+'</button>';}).join('')+
      '<button class="fw-tab all" data-g="all">全部面板（'+panels.length+'）</button>';
    rc.insertBefore(tabs,rc.firstChild);
    rc.insertBefore(el('div','fw-hintbar','关键结论已提到右栏最上方；切换标签查看其余环节，点「全部面板」恢复原始完整顺序。'),tabs.nextSibling);
    function show(g){
      rc.classList.toggle('fw-grouped',g!=='all');
      panels.forEach(function(p){p.classList.toggle('fw-show',g==='all'||p.getAttribute('data-fwgroup')===g);});
      tabs.querySelectorAll('.fw-tab').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-g')===g);});
    }
    tabs.querySelectorAll('.fw-tab').forEach(function(b){b.onclick=function(){show(b.getAttribute('data-g'));};});
    show('overview');
  }

  /* ---------- 4b. 设计台来源：统一由解读页两级二选一决定，旧全屏遮罩已移除 ----------
   * 已选路径 → 直接调用 design.html 暴露的 __towerApplySource() 进入三栏；
   * 未选路径（跳过解读）→ 回第一步由 flow.js 门控引导，不再弹任何界面。 */
  function autoEnterDesign(){
    if(PAGE!==2)return;
    if(/[?&]source=/.test(location.search))return;
    var s=F.state();
    if(!s.path){location.href=F.STAGES[0].url;return;}
    var map={demo:'builtin',zero:'blank',composite:'import'};
    var src=map[s.path];if(!src)return;
    setTimeout(function(){
      if(typeof window.__towerApplySource==='function')window.__towerApplySource(src);
    },140);
  }

  /* ---------- 4c. 左栏「工具箱」→ 状态化折叠面板（AI 应用形态） ----------
   * 只重排容器与加折叠壳，所有原 input/button 的 id 与事件监听原样保留。
   * 阶段摘要卡常驻 → 折叠卡默认收起 → 按来源/补全/求解阶段自动编排展开项。 */
  var TOOL_CARDS={mat:{id:'cfgMat',t:'① 材料',ic:'①'},sec:{id:'cfgSec',t:'② 截面',ic:'②'},
                  geo:{id:'cfgGeo',t:'③ 几何',ic:'③'},load:{id:'cfgLoad',t:'④ 荷载工况',ic:'④'}};
  var _lastStage=null;
  function tv(id){var e=$(id);return e?String(e.value||'').trim():'';}
  function collectMiss(){
    var miss={mat:[],sec:[],geo:[],load:[]};
    if(!tv('cE'))miss.mat.push('E');if(!tv('cRho'))miss.mat.push('密度');
    if(!tv('cTensile'))miss.mat.push('抗拉');if(!tv('cCompressive'))miss.mat.push('抗压');
    var shp=($('cShape')||{}).value||'';
    if(shp==='box'||shp==='rect'){if(!tv('cSecB'))miss.sec.push('边长b');if(!tv('cSecH'))miss.sec.push('高度h');}
    if(shp==='tube'&&!tv('cSecD'))miss.sec.push('外径d');
    if(shp.indexOf('bark')===0&&!tv('cSecW'))miss.sec.push('带宽w');
    if(shp!=='rect'&&!tv('cSecT'))miss.sec.push('板厚t');
    if(!tv('cH'))miss.geo.push('塔高');if(!tv('cBase'))miss.geo.push('底边');
    if(!tv('cTop'))miss.geo.push('顶面');if(!tv('cArm'))miss.geo.push('横担');if(!tv('cLayers'))miss.geo.push('层数');
    if(!tv('cTol'))miss.load.push('挂点容差');if(!tv('cScrew'))miss.load.push('螺钉上限');
    if(!document.querySelector('#caseChips .case-chip.on'))miss.load.push('未勾选工况');
    return miss;
  }
  function toolSums(miss){
    var shapeSel=$('cShape');var shapeTxt=shapeSel&&shapeSel.selectedOptions&&shapeSel.selectedOptions[0]?shapeSel.selectedOptions[0].textContent.trim():'';
    var onCase=document.querySelector('#caseChips .case-chip.on');
    return {
      mat:miss.mat.length?('缺 '+miss.mat.length+' 项'):(tv('cE')+' GPa · '+tv('cRho')+' g/cm³'),
      sec:miss.sec.length?('缺 '+miss.sec.length+' 项'):(shapeTxt+' · A/I/r 求解后实算'),
      geo:miss.geo.length?('缺 '+miss.geo.length+' 项'):('H'+tv('cH')+' · B'+tv('cBase')+' · T'+tv('cTop')),
      load:miss.load.length?('缺 '+miss.load.length+' 项'):((onCase?onCase.textContent.trim():'—')+' · 容差'+tv('cTol')+' · 螺钉'+tv('cScrew'))
    };
  }
  function buildToolPanel(){
    if(PAGE!==2)return;
    var tool=document.querySelector('.panel.tool');if(!tool||$('fwStage'))return;
    var tools=tool.querySelector('.tools');if(!tools)return;
    tools.classList.add('fw-tool-scroll');

    /* --- 阶段摘要卡（常驻，不折叠） --- */
    var stage=el('div','fw-stage');stage.id='fwStage';
    stage.innerHTML='<div class="st-top"><span class="st-step" id="fwStageStep">STEP 1</span>'+
      '<span class="st-name" id="fwStageName">确认设计来源</span>'+
      '<span class="st-pill idle" id="fwStagePill">待确认</span></div>'+
      '<div class="st-desc" id="fwStageDesc">先决定这一轮的设计依据从哪里来。</div>'+
      '<div class="st-bar"><i id="fwStageBar" style="width:0%"></i></div>'+
      '<button class="st-cta" id="fwStageCta">选择来源</button>';
    tools.insertBefore(stage,tools.firstChild);

    var anchor=stage;
    function addAcc(key,title,ic,bodyNode){
      var acc=el('div','fw-acc');acc.setAttribute('data-acc',key);
      acc.innerHTML='<div class="fw-acc-h"><span class="ah-ic">'+ic+'</span><span class="ah-t">'+title+
        '</span><span class="ah-sum"></span><span class="ah-dot"></span><span class="ah-chev">▶</span></div><div class="fw-acc-b"></div>';
      acc.querySelector('.fw-acc-b').appendChild(bodyNode);
      anchor.parentNode.insertBefore(acc,anchor.nextSibling);anchor=acc;
      acc.querySelector('.fw-acc-h').onclick=function(){acc.classList.toggle('open');};
      return acc;
    }
    /* 四个配置卡：把原 .cfg-sec 整体移入折叠体（id/监听不变） */
    Object.keys(TOOL_CARDS).forEach(function(k){
      var sec=$(TOOL_CARDS[k].id);if(sec)addAcc(k,TOOL_CARDS[k].t,TOOL_CARDS[k].ic,sec);
    });
    /* ③ 几何 内并入「生成三维格构塔」原区块（含滑杆微调） */
    var genSec=$('oldSecGen'),geoAcc=document.querySelector('.fw-acc[data-acc="geo"]');
    if(genSec&&geoAcc)geoAcc.querySelector('.fw-acc-b').appendChild(genSec);

    /* --- 求解区：▶ 求解并验算 + ⇄ 更换来源 --- */
    var solveBox=el('div','fw-acc fw-solve-box');solveBox.setAttribute('data-acc','solve');
    solveBox.innerHTML='<div class="fw-acc-h"><span class="ah-ic">▶</span><span class="ah-t">求解并验算</span>'+
      '<span class="ah-sum" id="fwSolveSum">配置齐后才能求解</span><span class="ah-dot"></span></div>'+
      '<div class="fw-acc-b" id="fwSolveBody"></div>';
    var sb=$('solveBtn'),cb=$('changeSrcBtn');
    if(sb)solveBox.querySelector('#fwSolveBody').appendChild(sb);
    if(cb)solveBox.querySelector('#fwSolveBody').appendChild(cb);
    anchor.parentNode.insertBefore(solveBox,anchor.nextSibling);anchor=solveBox;

    /* --- 更多工具：导入计算书/CAD、模板、配色、节点属性、导出、画布模式 --- */
    var more=el('div','fw-more');
    more.innerHTML='<div class="fw-more-h"><span>⋯</span><span>更多工具</span><span class="ah-chev">▶</span></div><div class="fw-more-b"></div>';
    var mb=more.querySelector('.fw-more-b');
    ['oldSecImport','oldSecTpl','oldSecNodeAttr','oldSecExport','toolModeSec'].forEach(function(id){
      var n=$(id);if(n)mb.appendChild(n);
    });
    // 无名配色 tsec 与残留分隔线
    [].slice.call(tools.querySelectorAll('.tools > .tsec, .tools > .sep')).forEach(function(n){
      if(n.id==='cfgPanel'||n.id==='oldSecGen')return;
      if(n.classList.contains('sep')||!n.id)mb.appendChild(n);
    });
    var cfgPanel=$('cfgPanel');if(cfgPanel)cfgPanel.style.display='none';
    more.querySelector('.fw-more-h').onclick=function(){more.classList.toggle('open');};
    anchor.parentNode.insertBefore(more,anchor.nextSibling);

    /* --- 数据溯源：把已有折叠卡并入统一壳，放在阶段卡之后 --- */
    var trace=$('traceCard');
    if(trace){
      var tAcc=el('div','fw-acc');tAcc.setAttribute('data-acc','trace');
      tAcc.innerHTML='<div class="fw-acc-h"><span class="ah-ic">◈</span><span class="ah-t">数据溯源</span>'+
        '<span class="ah-sum" id="fwTraceSum">— 未确认来源</span><span class="ah-dot"></span><span class="ah-chev">▶</span></div>'+
        '<div class="fw-acc-b"></div>';
      var tb=tAcc.querySelector('.fw-acc-b');
      var banner=$('srcBanner');if(banner)tb.appendChild(banner);
      tb.appendChild(trace);
      tAcc.querySelector('.fw-acc-h').onclick=function(){tAcc.classList.toggle('open');
        var c=tAcc.querySelector('.tc-hd');/* 保留内部折叠 */};
      stage.parentNode.insertBefore(tAcc,stage.nextSibling);
    }

    updateToolPanel(true);
    document.addEventListener('input',function(){updateToolPanel(false);},true);
    document.addEventListener('change',function(){updateToolPanel(false);},true);
    setInterval(function(){updateToolPanel(false);},1200);
  }

  function setAccOpen(k,open){
    var a=document.querySelector('.fw-acc[data-acc="'+k+'"]');
    if(a)a.classList.toggle('open',!!open);
  }
  function updateToolPanel(force){
    if(PAGE!==2||!$('fwStage'))return;
    var miss=collectMiss(),sums=toolSums(miss);
    var total=miss.mat.length+miss.sec.length+miss.geo.length+miss.load.length;
    var srcOn=($('solveBtn')&&getComputedStyle($('solveBtn')).display!=='none');
    var solved=document.body.dataset.flow==='on'&&srcOn;
    /* 每卡状态 */
    Object.keys(TOOL_CARDS).forEach(function(k){
      var acc=document.querySelector('.fw-acc[data-acc="'+k+'"]');if(!acc)return;
      var n=miss[k].length;
      acc.classList.toggle('miss',n>0);acc.classList.toggle('done',n===0);
      var s=acc.querySelector('.ah-sum');if(s)s.textContent=sums[k];
      var b=acc.querySelector('.fw-acc-b');if(b)b.setAttribute('title',n?('缺：'+miss[k].join('、')):'已完备');
    });
    /* 阶段判定 */
    var stageN,name,pill,pillCls,desc,cta,ctaCls,bar;
    if(!srcOn){
      stageN='1';name='确认设计来源';pill='待确认';pillCls='idle';
      desc='先决定这一轮的设计依据：导入计算书 / CAD、内置算例，或从零自己填。';cta='选择来源';ctaCls='';bar=0;
    }else if(!solved&&total>0){
      stageN='2';name='补全基础配置';pill='缺 '+total+' 项';pillCls='warn';
      var first=miss.mat.length?'材料':miss.sec.length?'截面':miss.geo.length?'几何':'荷载';
      desc='还差 '+total+' 项（材料'+miss.mat.length+'·截面'+miss.sec.length+'·几何'+miss.geo.length+'·荷载'+miss.load.length+'）。先补 '+first+'。';
      cta='补全 '+first;ctaCls='';bar=Math.round(100*(1-total/15));
    }else if(!solved){
      stageN='3';name='可求解';pill='可求解';pillCls='ok';
      desc='材料 / 截面 / 几何 / 荷载已齐，可点「▶ 求解并验算」。结果只写入右栏。';cta='▶ 求解并验算';ctaCls='gold';bar=100;
    }else{
      stageN='4';name='已求解';pill='已出结果';pillCls='ok';
      desc='求解完成。核心发现 C-3、六判据与双维度偏差已在右栏，读自冻结证据链。';cta='查看右栏结论';ctaCls='ghost';bar=100;
    }
    var st=$('fwStageStep'),nm=$('fwStageName'),pl=$('fwStagePill'),ds=$('fwStageDesc'),ct=$('fwStageCta'),br=$('fwStageBar');
    if(st)st.textContent='STEP '+stageN;if(nm)nm.textContent=name;
    if(pl){pl.textContent=pill;pl.className='st-pill '+pillCls;}
    if(ds)ds.textContent=desc;if(br)br.style.width=bar+'%';
    if(ct){ct.textContent=cta;ct.className='st-cta '+ctaCls;}
    var sv=$('fwSolveSum');if(sv)sv.textContent=solved?'已完成 · 结果在右栏':(total?('待补 '+total+' 项'):'配置齐，可求解');
    /* 自动编排：仅阶段切换时重置展开，尊重用户手动展开 */
    if(force||_lastStage!==stageN){
      _lastStage=stageN;
      ['mat','sec','geo','load'].forEach(function(k){setAccOpen(k,false);});
      if(stageN==='2'){
        var firstKey=miss.mat.length?'mat':miss.sec.length?'sec':miss.geo.length?'geo':'load';
        setAccOpen(firstKey,true);
      }
      var moreEl=document.querySelector('.fw-more');if(moreEl)moreEl.classList.toggle('open',stageN==='1');
      setAccOpen('solve',stageN==='3'||stageN==='4');
    }
    /* 求解按钮就绪脉冲 */
    var sbtn=$('solveBtn');if(sbtn)sbtn.classList.toggle('ready',stageN==='3');
    /* CTA 行为 */
    var ctaBtn=$('fwStageCta');
    if(ctaBtn)ctaBtn.onclick=function(){
      if(stageN==='1'){location.href=F.STAGES[0].url;}
      else if(stageN==='2'){var firstKey2=miss.mat.length?'mat':miss.sec.length?'sec':miss.geo.length?'geo':'load';setAccOpen(firstKey2,true);}
      else if(stageN==='3'){var sb2=$('solveBtn');if(sb2)sb2.click();}
      else {var tab=document.querySelector('.fw-tab[data-g="overview"]');if(tab)tab.click();}
    };
  }

  /* ---------- 5. 侧栏三态 ---------- */
  function bindSidebar(){
    var ws=document.querySelector('.workspace');if(!ws)return;
    var l=$('collapseLeftTop'),r=$('collapseRightTop'),lc=0,rc=0;
    function apply(){
      var lcls=['','collapsed-left','hidden-left'][lc],rcls=['','collapsed-right','hidden-right'][rc];
      ws.className='workspace'+(lcls?' '+lcls:'')+(rcls?' '+rcls:'');
      if(PAGE===2)setTimeout(fixWorkspaceHeight,30);
    }
    if(l)l.onclick=function(){lc=(lc+1)%3;apply();F.toast('左栏：'+['展开','折叠','收起'][lc]);};
    if(r)r.onclick=function(){rc=(rc+1)%3;apply();F.toast('右栏：'+['展开','折叠','收起'][rc]);};
    var bar=$('flowBar');
    if(bar&&PAGE===2){
      var box=el('span','fw-chip');box.style.padding='3px 7px';
      /* 用独立 class fw-sidebtn，避免被 .fw-tab 标签逻辑误认 */
      box.innerHTML='<button class="fw-sidebtn" id="fwL" style="padding:3px 8px">左栏</button> <button class="fw-sidebtn" id="fwR" style="padding:3px 8px">右栏</button>';
      var met=bar.querySelector('.fw-metrics');if(met)met.insertBefore(box,met.firstChild);
      if($('fwL'))$('fwL').onclick=function(){lc=(lc+1)%3;apply();};
      if($('fwR'))$('fwR').onclick=function(){rc=(rc+1)%3;apply();};
    }
    apply();
  }

  function boot(){
    injectFlowBar();
    if(PAGE===1)injectWorkbench();
    if(PAGE===2){groupRightPanels();autoEnterDesign();buildToolPanel();}
    bindSidebar();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);
  else boot();
})();
