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
  var demo=(S.path==='demo'||S.path==='demo_import');   /* upload 已归真实使用：按步骤解锁，不再全开 */

  function el(tag,cls,html){var e=document.createElement(tag);if(cls)e.className=cls;if(html!=null)e.innerHTML=html;return e;}
  function esc(s){return F.esc(s);}
  function $(id){return document.getElementById(id);}

  /* ---------- 1. 门控：不再全屏遮罩，只在流程条内提示 ---------- */
  /* 入口判断已收敛到全屏门（workbench.showModeGate）；这里只负责在锁定步骤上出提示 */
  if(!S.path && PAGE>1 && !/[?&]path=/.test(location.search)){ location.replace('./index.html'); return; }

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
      var open=st.n<=S.unlocked||demo;
      var cls=st.n===PAGE?'on':(open?'done':'lock');
      var go=(open&&st.n!==PAGE)?'data-go="'+st.url+'"':(open?'':'data-lock="'+st.n+'"');
      var sep=i<F.STAGES.length-1?'<span class="fw-sep"></span>':'';
      return '<button class="fw-stp '+cls+'" '+go+' title="'+esc(st.desc)+(open?'':'（需先完成上一步）')+'">'+
             '<span class="n">'+st.n+'</span><span>'+esc(st.name)+'</span></button>'+sep;
    }).join('');
    var p=F.PATHS[S.path]||(S.path==='demo_import'?F.PATHS.demo:null);
    var pathChip=p?'<span class="fw-chip path'+(p.demo?' demo':'')+'">'+esc(p.label)+'</span>':'';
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
    bar.querySelectorAll('[data-lock]').forEach(function(b){b.onclick=function(){F.gate(Number(b.getAttribute('data-lock')));};});
    var nx=$('fwNext');
    if(nx)nx.onclick=function(){
      if(PAGE>=4){F.reset();location.href=F.STAGES[0].url;return;}
      /* 完成当前环节 → 解锁"下一个环节"，并允许进入它（否则真实体系会被门控卡住） */
      F.unlock(PAGE+1);
      location.href=F.STAGES[PAGE+1].url;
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

  /* ---------- 3. 解读页入口已收敛到全屏门（workbench.showModeGate） ---------- */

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

  /* ---------- 4b. 设计台来源：统一由解读页入口决定，旧全屏遮罩已移除 ----------
   * 已选路径 → 直接调用 design.html 暴露的入口进入三栏；
   * demo 且已选过内置计算书（⚑3 状态留存）→ 恢复该 case；否则走内置竞赛案例；
   * 未选路径（跳过解读）→ 回第一步由 flow.js 门控引导，不再弹任何界面。 */
  function autoEnterDesign(){
    if(PAGE!==2)return;
    if(/[?&]source=/.test(location.search))return;
    var s=F.state();
    if(!s.path){location.href=F.STAGES[0].url;return;}
    /* upload 是真实使用的前置阶段：设计台只会在用户二选一（zero/composite）后到达，
     * 此处给个安全兜底（blank）；demo_import 旧值仍兼容为选内置计算书。 */
    var map={demo:'builtin',upload:'blank',zero:'blank',composite:'import',demo_import:'pick_builtin'};
    var src=map[s.path];if(!src)return;
    setTimeout(function(){
      if(src==='pick_builtin'){
        if(typeof window.__towerPickBuiltinCase==='function')window.__towerPickBuiltinCase();
      }else if(s.path==='demo'&&src==='builtin'){
        var bc=(F.getArtifact&&F.getArtifact('builtinCase'))||null;
        if(bc&&bc.data&&bc.data.id&&typeof window.__towerApplyBuiltinCase==='function'){
          window.__towerApplyBuiltinCase(bc.data.id);
        }else if(typeof window.__towerApplySource==='function'){
          window.__towerApplySource('builtin');
        }
      }else if(typeof window.__towerApplySource==='function'){
        window.__towerApplySource(src);
      }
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
    if(PAGE===2){groupRightPanels();autoEnterDesign();buildToolPanel();}
    bindSidebar();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);
  else boot();
})();
