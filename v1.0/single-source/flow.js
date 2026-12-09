/* ===================================================================
 * flow.js — 统一流程控制器（四页共用）
 * · 顺序推进 / 允许回退 / 禁止跳过解读与中间环节
 * · 两级二选一路径状态 + 路径隔离的产物存储
 * · 判据「服务结论 ↔ 加载结论」一一对应（不写死、不混用）
 * · 服务端调用封装（同源 /api/*，真实返回驱动界面）
 * · 侧栏三态：展开 / 折叠 / 收起
 * =================================================================== */
(function(){
  'use strict';
  var KEY='tower3d_flow';
  var STAGES=[
    {n:1,name:'解读',      url:'./index.html',     desc:'来源与路径确认'},
    {n:2,name:'三维设计台',url:'./design.html',  desc:'参数化建模与验算'},
    {n:3,name:'生成器解剖',url:'./generator.html', desc:'过程回放与判据'},
    {n:4,name:'原件逐页',  url:'./reader.html',    desc:'依据与成果汇总'}
  ];
  var PATHS={
    demo:{label:'演示模式',hint:'内置竞赛案例 → 导入内置计算书，渐进体验 · 不参与正式判据',demo:true,
      inputs:[],outputs:['演示说明','示例结论浏览']},
    /* 真实使用 · 前置阶段：先上传赛题，解读完成后再二选一（zero / composite） */
    upload:{label:'真实使用 · 上传赛题',hint:'先上传你的赛题，解读完成后选 从零设计 / 复合计算',demo:false,
      inputs:['上传赛题 PDF / DOCX / TXT，或粘贴文本'],outputs:['解读结论','二选一落线']},
    zero:{label:'真实使用 · 从零设计',hint:'明确输入 → 专业中间环节 → 图件与计算书',
      inputs:['材料参数','几何参数','荷载工况','判据加载'],
      steps:[
        {id:'spec',   name:'设计说明',       desc:'由输入生成结构化设计依据说明',     api:'/api/requirement/read'},
        {id:'views',  name:'正视图 / 侧视图', desc:'按几何参数生成两向视图与网格',     api:'/api/generator/plan'},
        {id:'calc',   name:'强度计算',       desc:'服务端内核求解，输出逐判据结论',   api:'/api/solve'},
        {id:'sim',    name:'强度模拟',       desc:'多工况模拟，输出位移与内力',       api:'/api/design/simulate/all'},
        {id:'disp',   name:'强度位移分析',   desc:'位移场分级与最大挠度定位',         api:'/api/design/simulate'},
        {id:'draw',   name:'导出图件',       desc:'正/侧视图 SVG（服务端按真实几何投影）', api:'/api/figure/svg?view=front'},
        {id:'book',   name:'汇总计算书',     desc:'汇编全部过程产物为计算书',         api:'/api/kernel/calc-book.html'}
      ],
      outputs:['正视图 SVG','侧视图 SVG','强度计算结果','模拟与位移分析','计算书']},
    composite:{label:'真实使用 · 复合计算',hint:'导入计算书 / CAD → 独立验算 → 比对报告',
      inputs:['用户上传计算书（PDF/DOC/DOCX）或 CAD（DXF/文本）'],
      steps:[
        {id:'intake', name:'导入与提取',     desc:'仅提取核心结论，保留必要原文依据', api:'/api/parse/design-book'},
        {id:'evidence',name:'原文依据留存',  desc:'引用片段留证，不照搬全文',         api:'/api/parse/cad'},
        {id:'verify', name:'独立验算',       desc:'服务端内核独立复算，不沿用原结论', api:'/api/solve'},
        {id:'compare',name:'比对报告',       desc:'原结论 vs 独立验算逐项对照',       api:'/api/verify/results'},
        {id:'advice', name:'未考虑项与建议', desc:'列出原计算未覆盖项与修改建议',     api:'/api/design/review'}
      ],
      outputs:['核心结论摘录','原文依据片段','独立验算结果','比对报告','未考虑项与修改建议']}
  };

  /* ---------- 状态 ---------- */
  function read(){try{return JSON.parse(localStorage.getItem(KEY))||{};}catch(e){return {};}}
  function write(s){try{localStorage.setItem(KEY,JSON.stringify(s));}catch(e){}}
  function state(){var s=read();return {path:s.path||null,unlocked:Math.max(1,Number(s.unlocked)||1),
    artifacts:s.artifacts||{},criteria:s.criteria||null};}
  function unlock(n){var s=state();if(n>s.unlocked){s.unlocked=n;write(s);}return s;}
  function setPath(p){var s=state();s.path=p;s.unlocked=Math.max(1,s.unlocked);if(!s.artifacts[p])s.artifacts[p]={};write(s);return s;}
  function putArtifact(step,data,summary){var s=state();if(!s.path)return;if(!s.artifacts[s.path])s.artifacts[s.path]={};
    s.artifacts[s.path][step]={at:new Date().toISOString(),data:data,summary:summary||''};write(s);}
  function getArtifact(step){var s=state();return s.path&&s.artifacts[s.path]?s.artifacts[s.path][step]:null;}
  function reset(){try{localStorage.removeItem(KEY);}catch(e){}}

  /* ---------- 门控：禁止跳过（只出顶部行内提示，不再全屏遮罩） ---------- */
  function isDemo(s){return s.path==='demo';}
  function inlineHint(msg){
    var host=document.getElementById('flowHint');
    if(!host){
      host=document.createElement('div');host.id='flowHint';
      host.style.cssText='position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:10000;'+
        'max-width:80vw;background:#3a2a12;border:1px solid #8a6a2a;color:#f2d98c;border-radius:8px;'+
        'padding:6px 14px;font-size:12px;line-height:1.5;box-shadow:0 6px 20px rgba(0,0,0,.35);'+
        'transition:opacity .25s;pointer-events:none';
      document.body.appendChild(host);
    }
    host.textContent=msg;host.style.opacity='1';
    clearTimeout(host.__t);host.__t=setTimeout(function(){host.style.opacity='0';},2600);
  }
  function gate(n){
    var s=state();
    if(n<=s.unlocked||isDemo(s))return true;
    var prev=STAGES[Math.max(0,n-2)];
    inlineHint('需先完成上一步「'+prev.name+'」才能进入「'+STAGES[n-1].name+'」');
    return false;
  }

  /* ---------- 顶栏 + 步骤条 ---------- */
  function renderTopbar(n){
    var s=state(),p=PATHS[s.path]||(s.path==='demo_import'?PATHS.demo:null),demo=isDemo(s);
    var bar=document.getElementById('topbar');if(!bar)return;
    var steps=STAGES.map(function(st,i){
      var open=demo||st.n<=s.unlocked;
      var cls=st.n===n?'on':(open?'done':'lock');
      var click=(open&&st.n!==n)?'data-go="'+st.url+'"':(open?'':'data-lock="'+st.n+'"');
      var sep=i<STAGES.length-1?'<span class="stp-sep"></span>':'';
      return '<button class="stp '+cls+'" '+click+' title="'+st.desc+(open?'':'（需先完成上一步）')+'">'+
             '<span class="n">'+st.n+'</span><span>'+st.name+'</span></button>'+sep;
    }).join('');
    var pathTag=p?'<span class="tb-path '+(p.demo?'demo':(s.path==='zero'||s.path==='composite'?'real':''))+'">'+p.label+'</span>':'';
    bar.innerHTML='<div class="tb-brand"><span class="tb-mark">T</span><span class="tb-name">输电塔 AI 辅助设计与仿真建模</span>'+
      '<span class="tb-sub">单一真源 · Node 内核</span></div>'+
      '<span class="tb-conn" id="connBadge"><span class="dot"></span><span id="connText">探测内核…</span></span>'+
      pathTag+'<div class="stepper">'+steps+'</div>';
    bar.querySelectorAll('[data-go]').forEach(function(b){b.onclick=function(){location.href=b.getAttribute('data-go');};});
    bar.querySelectorAll('[data-lock]').forEach(function(b){b.onclick=function(){gate(Number(b.getAttribute('data-lock')));};});
    probeConn();
  }
  function probeConn(){
    var el=document.getElementById('connBadge'),tx=document.getElementById('connText');if(!el)return;
    fetch('/api/health',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
      var ok=d&&d.ok!==false&&/node/i.test(String(d.runtime||''));
      el.className='tb-conn '+(ok?'on':'off');
      tx.innerHTML=(ok?'Node 内核已连接':'内核异常')+' <small>'+String((d&&d.runtime)||'')+'</small>';
    }).catch(function(){el.className='tb-conn off';tx.textContent='内核未连接';});
  }

  /* ---------- 服务端调用 ---------- */
  function api(path,opts){
    var t0=performance.now();
    opts=opts||{};
    var init={method:opts.method||'GET',cache:'no-store',headers:{'Content-Type':'application/json'}};
    if(opts.body)init.body=JSON.stringify(opts.body);
    return fetch(path,init).then(function(r){
      return r.text().then(function(t){
        var ms=Math.round(performance.now()-t0);
        var d;try{d=JSON.parse(t);}catch(e){d={raw:t};}
        if(!r.ok)throw new Error((d&&d.error)||('HTTP '+r.status));
        return {data:d,ms:ms,raw:t,status:r.status};
      });
    });
  }
  function apiText(path){
    var t0=performance.now();
    return fetch(path,{cache:'no-store'}).then(function(r){
      if(!r.ok)throw new Error('HTTP '+r.status);
      return r.text().then(function(t){return {raw:t,ms:Math.round(performance.now()-t0)};});
    });
  }

  /* ---------- 判据：加载定义 ↔ 服务结论一一对应 ---------- */
  var critDefs=null;
  function loadCriteria(){
    if(critDefs)return Promise.resolve(critDefs);
    return api('/api/schema').then(function(r){
      var defs=(r.data&&(r.data.criteria_defs||r.data.criteria))||[];
      if(!defs.length){
        return api('/api/evidence/frozen').then(function(f){
          var c=f.data&&f.data.layers&&f.data.layers.param&&f.data.layers.param.criteria_frozen;
          var st=c&&(c.structure||c);
          var arr=[];
          if(st&&typeof st==='object'){
            Object.keys(st).forEach(function(k){
              if(/^C-?\d|^criter/i.test(k))arr.push({id:k,name:k,unit:'',limit:null});
            });
          }
          critDefs=arr.length?arr:[];return critDefs;
        }).catch(function(){critDefs=[];return critDefs;});
      }
      critDefs=defs;return critDefs;
    }).catch(function(){critDefs=[];return critDefs;});
  }
  function extractCriteriaResult(solveData){
    var d=solveData||{};
    if(Array.isArray(d.criteria))return d.criteria;
    if(d.result&&Array.isArray(d.result.criteria))return d.result.criteria;
    if(d.result&&d.result.checks)return d.result.checks;
    if(d.checks)return d.checks;
    return [];
  }
  function renderCriteria(host,defs,results,opts){
    if(!host)return 0;
    opts=opts||{};
    host.innerHTML='';
    if(!results||!results.length){
      host.innerHTML='<div class="hint">尚无服务结论。运行「强度计算 / 独立验算」后，逐项判据结论将按服务返回的 id 与已加载判据一一对应显示；未返回的不臆造。</div>';
      return 0;
    }
    var byId={};results.forEach(function(r){byId[String(r.id||r.code||r.name)]=r;});
    var keys=results.map(function(r){return String(r.id||r.code||r.name);});
    if(defs&&defs.length)defs.forEach(function(d){var k=String(d.id||d.code||d.name);if(keys.indexOf(k)<0)keys.push(k);});
    var shown=0;
    keys.forEach(function(k){
      var r=byId[k]||{},d=(defs||[]).filter(function(x){return String(x.id||x.code||x.name)===k;})[0]||{};
      var pass=r.pass!==undefined?r.pass:(r.ok!==undefined?r.ok:null);
      var cls=pass===true?'pass':(pass===false?'fail':'pending');
      var val=r.value!=null?r.value:(r.result!=null?r.result:(r.ratio!=null?r.ratio:'—'));
      var lim=r.limit!=null?r.limit:(d.limit!=null?d.limit:null);
      var unit=r.unit||d.unit||'';
      var row=document.createElement('div');row.className='crit-row '+cls;
      row.innerHTML='<span class="cid">'+esc(k)+'</span>'+
        '<span class="cn">'+esc(r.name||d.name||k)+(lim!=null?' <span class="muted">限值 '+esc(String(lim))+esc(unit)+'</span>':'')+'</span>'+
        '<span class="cv">'+(pass===true?'通过':pass===false?'不通过':'待判定')+' · '+esc(String(val))+esc(unit)+
        (r.source?' <span class="muted">/ '+esc(String(r.source))+'</span>':'')+'</span>';
      host.appendChild(row);shown++;
    });
    if(opts.countEl)opts.countEl.textContent='判据 '+shown+' 项（服务返回 '+results.length+' 项 / 已加载定义 '+(defs?defs.length:0)+' 项）';
    return shown;
  }

  /* ---------- 侧栏三态 ---------- */
  function bindSidebar(wsId,leftBtnId,rightBtnId){
    var ws=document.getElementById(wsId);if(!ws)return;
    var modes=['','collapsed-left','hidden-left'],rModes=['','collapsed-right','hidden-right'];
    var li=0,ri=0;
    function apply(){ws.className='workspace'+(modes[li]?' '+modes[li]:'')+(rModes[ri]?' '+rModes[ri]:'');}
    var l=document.getElementById(leftBtnId),r=document.getElementById(rightBtnId);
    if(l)l.onclick=function(){li=(li+1)%3;apply();toast('左栏：'+['展开','折叠','收起'][li]);};
    if(r)r.onclick=function(){ri=(ri+1)%3;apply();toast('右栏：'+['展开','折叠','收起'][ri]);};
    apply();
  }

  /* ---------- 通用 UI ---------- */
  function toast(msg,type){
    var host=document.getElementById('toastHost');
    if(!host){host=document.createElement('div');host.id='toastHost';document.body.appendChild(host);}
    var t=document.createElement('div');t.className='toast'+(type?' '+type:'');t.textContent=msg;
    host.appendChild(t);setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t);},3600);
  }
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function fmt(v,max){var t=typeof v==='string'?v:JSON.stringify(v,null,2);return t.length>(max||600)?t.slice(0,max)+' …':t;}
  function runState(host,status,msg,ms){
    if(!host)return;
    host.className='run-state'+(status==='ok'?' ok':(status==='err'?' err':''));
    host.innerHTML=(status==='run'?'<span class="spin"></span>':'<span>'+(status==='ok'?'OK':status==='err'?'ERR':'·')+'</span>')+
      '<span>'+esc(msg)+'</span>'+(ms!=null?'<span class="run-meta">'+ms+' ms</span>':'');
  }
  function artifactCard(title,tag,body){
    return '<div class="artifact"><div class="a-h"><span>'+esc(title)+'</span><span class="a-tag">'+esc(tag)+'</span></div>'+body+'</div>';
  }

  /* ---------- 导出 ---------- */
  window.Flow={
    KEY:KEY,STAGES:STAGES,PATHS:PATHS,
    state:state,unlock:unlock,setPath:setPath,reset:reset,
    putArtifact:putArtifact,getArtifact:getArtifact,
    gate:gate,renderTopbar:renderTopbar,probeConn:probeConn,
    api:api,apiText:apiText,
    loadCriteria:loadCriteria,extractCriteriaResult:extractCriteriaResult,renderCriteria:renderCriteria,
    bindSidebar:bindSidebar,toast:toast,esc:esc,fmt:fmt,runState:runState,artifactCard:artifactCard
  };
})();
