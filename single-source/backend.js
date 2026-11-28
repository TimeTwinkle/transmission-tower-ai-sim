/* ================= 单一真源 · 双后端切换内核 =================
 * 设计原则：页面所有 /api/* 调用契约保持 Node 版原样不动；
 *           backend=node       → 请求转发到本地 Node server（同源 /api/*，由 engine.js+shim.js 提供）
 *           backend=supabase   → 请求映射到 Supabase Edge Functions（零密钥直调）
 * 切换只改后端，不改前端任何业务代码。切到 supabase 时自动禁用不需要的轮询。
 * 环境自适应：启动时探测本机 Node 内核 / Supabase 云端是否可用；不可用的后端按钮自动置灰，
 *            Node-only 功能按钮在当前后端不支持时置灰禁按，避免点击后报错。
 */
(function(){
  'use strict';
  var KEY='tower3d_backend';
  var KEY2='tower3d_backend_manual'; // 仅记录用户手动点击选择过的后端；自动落云不写此键
  // Supabase 入口可配置：外部脚本可先设 window.__SUPABASE_URL__（形如 https://<ref>.supabase.co/functions/v1/）；
  // 内置默认保证 GitHub clone 后公网部署开箱即用，无需改代码。
  var SB=(window.__SUPABASE_URL__||'https://rivhytrowwwdmdylghvn.supabase.co/functions/v1/').replace(/\/+$/,'')+'/';
  var HEADERS={'Content-Type':'application/json'};
  var EXPECT_VERSION='data-driven-v2';

  function getBackend(){
    try{var v=localStorage.getItem(KEY);return v==='supabase'?'supabase':'node';}catch(e){return 'node';}
  }
  function getManual(){
    try{return localStorage.getItem(KEY2);}catch(e){return null;}
  }
  window.__BACKEND__=getBackend();

  /* ---- 环境探测：Node 内核 / Supabase 云端各自可用性 ----
   * 结果放 window.__ENV__，供按钮灰度与自动选后端使用。
   * 探测走原始 fetch，绕开下方 /api/* 拦截，避免自我循环。 */
  var ENV={node:false,supabase:false,checked:false,supabaseError:''};
  window.__ENV__=ENV;
  function origGet(url,ms){
    var ctl=(typeof AbortController!=='undefined')?new AbortController():null;
    var timer=ctl?setTimeout(function(){ctl.abort();},ms||2500):null;
    return origFetch(url,{cache:'no-store',signal:ctl?ctl.signal:undefined}).then(function(r){
      if(timer)clearTimeout(timer);if(!r.ok)throw new Error('HTTP '+r.status);return r.json();
    }).catch(function(e){if(timer)clearTimeout(timer);throw e;});
  }
  function probeEnv(){
    ENV.supabaseError='';
    var np=origGet('/api/health',2200).then(function(d){
      return !!(d&&d.ok!==false&&/node/i.test(String(d.runtime||d.engine||'')));
    }).catch(function(){return false;});
    var sp=origGet(SB+'tower-solve/health',3500).then(function(d){
      if(!(d&&d.ok!==false))throw new Error('health 返回 ok=false');
      return true;
    }).catch(function(e){
      ENV.supabaseError=(e&&e.name==='AbortError')?'超时 3.5s':((e&&e.message)||'网络不可达');
      return false;
    });
    return Promise.all([np,sp]).then(function(r){
      ENV.node=!!r[0];ENV.supabase=!!r[1];ENV.checked=true;
      // 自动选后端（Supabase 优先兜底）：本机无 Node → 一律落 Supabase；
      // 探测失败(supabase=false 但云端仍作为兜底)也不停留在 Node，保证资料站始终可计算。
      var pick=ENV.node?window.__BACKEND__:'supabase';
      /* 兜底纠正：localStorage 残留的 Supabase 若非用户手动选择（历史自动落云的残留），
       * 本地 Node 可用即切回 Node，避免「Node 可用却空载」；手动选过 Supabase 则绝对尊重。 */
      if(ENV.node&&window.__BACKEND__==='supabase'&&getManual()!=='supabase'){
        pick='node';
        ENV.autoFallbackToNode=true;
      }
      if(pick!==window.__BACKEND__){
        window.__BACKEND__=pick;
        try{localStorage.setItem(KEY,pick);}catch(e){}
      }
      if(window.__BACKEND_READY__){
        applyBackendUI();
        notifyProbeResult();   // 探测失败只提醒，不禁用 Supabase 按钮
      }
      return ENV;
    });
  }
  window.__PROBE_ENV__=probeEnv;

  /* ---- Supabase v2 契约适配 ---- */
  var V2_SECTIONS={
    '2x2':{b_mm:2,h_mm:2,A_mm2:4,I_min_mm4:1.333333},
    '3x3':{b_mm:3,h_mm:3,A_mm2:9,I_min_mm4:6.75},
    '6x1':{b_mm:6,h_mm:1,A_mm2:6,I_min_mm4:0.5},
    bark_single:{b_mm:20,h_mm:0.2,A_mm2:4,I_min_mm4:0.013333},
    bark_double:{b_mm:20,h_mm:0.35,A_mm2:7,I_min_mm4:0.071458}
  };
  var LOAD_KG={
    level1_4kg_sym:{kg_left:2,kg_right:2,hold_s:10},
    level2_6kg_asym:{kg_left:4,kg_right:2,hold_s:10},
    level3_12kg_sym:{kg_left:6,kg_right:6,hold_s:10}
  };
  function toV2(p){
    var q=JSON.parse(JSON.stringify(p||{}));
    q.schema_version='2.0';
    // 适配1：design_variables -> design_basis（结构内），保留原字段兼容
    var st=q.structure||{};
    if(st.design_variables&&!st.design_basis){
      var dv=JSON.parse(JSON.stringify(st.design_variables));
      // 适配2：注入本地内核标准必填臂长参数（FIXED_ENVELOPE）
      if(dv.arm_total_mm==null)dv.arm_total_mm=500;
      if(dv.arm_bottom_mm==null)dv.arm_bottom_mm=400;
      st.design_basis=dv;
    }else if(st.design_basis){
      if(st.design_basis.arm_total_mm==null)st.design_basis.arm_total_mm=500;
      if(st.design_basis.arm_bottom_mm==null)st.design_basis.arm_bottom_mm=400;
    }
    q.structure=st;
    // 适配3：criteria_config -> criteria 判据数组（线上要求外部注入，内核无默认判据）
    var cc=q.criteria_config||{};
    if(!Array.isArray(q.criteria)||!q.criteria.length){
      q.criteria=[
        {id:'C-1',name:'柱脚脱开',limit:100,unit:'N',pass:true,source:'llm'},
        {id:'C-2',name:'强度超限',limit:60,unit:'MPa',pass:true,source:'llm'},
        {id:'C-3',name:'压杆失稳',limit:150,unit:'',pass:true,source:'llm'},
        {id:'C-4',name:'整体倾覆',limit:1.5,unit:'FS',pass:true,source:'llm'},
        {id:'C-5',name:'横担挠度',limit:250,unit:'1/n',pass:true,source:'llm'},
        {id:'C-6',name:'胶接不足',limit:2,unit:'MPa',pass:true,source:'llm'}
      ];
      if(cc.gamma_m!=null)q.criteria[3].limit=cc.gamma_m;
      if(cc.euler_mu!=null)q.criteria[2].mu=cc.euler_mu;
      if(cc.screw_count!=null)q.criteria[0].screw_count=cc.screw_count;
    }
    var mat=q.material||{};
    if(!mat.poisson_ratio)mat.poisson_ratio=0.3;
    if(!mat.E_GPa)mat.E_GPa=6;
    if(!mat.density_g_cm3)mat.density_g_cm3=0.8;
    if(!mat.sections)mat.sections=V2_SECTIONS;
    q.material=mat;
    if(!q.custom_loads)q.custom_loads=LOAD_KG[q.load_case]||LOAD_KG.level2_6kg_asym;
    return q;
  }
  function sbPost(fn,body){
    return fetch(SB+fn,{method:'POST',headers:HEADERS,body:JSON.stringify(body||{})}).then(function(r){
      return r.text().then(function(t){var d;try{d=JSON.parse(t);}catch(e){throw new Error('后端响应非 JSON: '+t.slice(0,120));}
        if(!r.ok)throw new Error((d&&d.error)||('HTTP '+r.status));return d;});
    });
  }
  function sbGet(fn){
    return fetch(SB+fn,{method:'GET',headers:HEADERS}).then(function(r){
      return r.text().then(function(t){var d;try{d=JSON.parse(t);}catch(e){throw new Error('后端响应非 JSON: '+t.slice(0,120));}
        if(!r.ok)throw new Error((d&&d.error)||('HTTP '+r.status));return d;});
    });
  }
  var BUILTIN_TEXT=(window.__BUILTIN_TEXT__||'');

  // Supabase 路由：保持 Node /api/* 契约，字段原样返回
  async function supaRoute(p,method,body){
    p=String(p||'');try{p=decodeURIComponent(p);}catch(e){}p=p.trim();
    if(method==='GET'){
      if(/\/api\/health$/.test(p)){
        var d=await sbGet('tower-solve/health');
        return {ok:d.ok!==false,version:d.version,expect_version:EXPECT_VERSION,core:d.core,
                engine:d.engine||'supabase',service:'single-source',note:'单一真源 + Supabase 后端',
                stats:d.stats||{solves:0,simulations:0,last_compute_ms:0},runtime:'supabase',
                kernel:{module:'supabase/tower-solve'}};
      }
      if(/\/api\/requirement\/builtin$/.test(p))return {ok:true,text:BUILTIN_TEXT};
      if(/\/api\/template\/tower$/.test(p))return {ok:true,nodes:[],edges:[],source:'supabase-param-build',
        note:'内置写死模板已废弃；请在来源选择后按设计依据参数化建塔。'};
      if(/\/api\/verify\/results$/.test(p))return {ok:true,policy:'云端模式（仅 Node 内核提供完整 V&V）',suites:{},items:[]};
      if(/\/api\/data\/status$/.test(p))return {ok:true,calibrated:false};
      if(/\/api\/schema$/.test(p))return {ok:true,criteria_defs:[],env_defs:[],note:'完整判据库仅 Node 内核提供'};
      // 冻结证据链：安全空结构，避免只读区加载即红字
      if(/\/api\/evidence\/frozen$/.test(p))return {ok:true,frozen_group:'云端模式 · 无冻结数据',layers:{},canonical:null,
        note:'冻结证据链仅在 Node 内核提供；切到 Node 后端查看真实数值'};
      // 生成器：参数化建塔过程仅 Node 内核提供，返回空骨架避免自动加载报错
      if(/\/api\/generator\/plan$/.test(p))return {ok:true,steps:[],meta:{},note:'建塔过程回放仅 Node 内核提供'};
      if(/\/api\/generator\/iteration$/.test(p))return {ok:true,matrix:[],note:'选型迭代矩阵仅 Node 内核提供'};
      if(/\/api\/kernel\/calc-book/.test(p))return {ok:true,ok2:true,html:'<div class="empty">计算书仅 Node 内核提供</div>',
        note:'计算书仅 Node 内核提供'};
      return {ok:true,empty:true,path:p,note:'Supabase 后端无此 GET 接口（已静默降级）'};
    }
    if(method==='POST'){
      if(/\/api\/requirement\/read$/.test(p)){
        if(!body.text||!body.text.trim())return {ok:false,error:'要求文本为空'};
        return sbPost('tower-read',{text:body.text,name:body.name});
      }
      if(/\/api\/intake\/extract$/.test(p)){
        var payload;
        if(Array.isArray(body.pages)&&body.pages.length){
          payload={pages:body.pages,question:body.question||'逐页输出全部文字与数字，保留数值与单位',concurrency:body.concurrency||8};
        }else if(body.base64){
          payload={pages:[{label:body.filename||'第1页',image_base64:body.base64}],
                   question:body.question||'逐页输出全部文字与数字，保留数值与单位',concurrency:body.concurrency||8};
        }else return {ok:false,error:'缺少 pages 或文件内容'};
        return sbPost('tower-intake',payload).then(function(d){
          if(Array.isArray(d.results)&&!d.text)d.text=d.results.map(function(r){return r.text||'';}).join('\n');
          return d;
        });
      }
      if(/\/api\/parse\/cad$/.test(p))return sbPost('tower-parse-cad',{text:body.text,filename:body.filename});
      if(/\/api\/parse\/design-book$/.test(p)){
        return sbPost('tower-extract',{text:body.text,filename:body.filename}).then(function(d){
          if(d&&d.data)return {ok:true,extracted:d.data.extracted||d.data,evidence:d.data.evidence||{},
                               structure_classification:d.data.structure_classification||{},note:d.note||''};
          return d;
        });
      }
      if(/\/api\/parse\/map-to-model$/.test(p))return {ok:true,mapped:body.extracted||{}};
      if(/\/api\/intake\/ocr$/.test(p))return {ok:false,error:'扫描件 OCR 仅 Node 内核提供；该按钮已置灰，请切到 Node 后端使用'};
      if(/\/api\/design\/simulate(\/all)?$/.test(p))return sbPost('tower-solve/simulate',toV2(body));
      if(/\/api\/solve$/.test(p))return sbPost('tower-solve/solve',toV2(body));
      if(/\/api\/solve\/all$/.test(p))return sbPost('tower-solve/solve-all',toV2(body));
      if(/\/api\/design\/review$/.test(p)||/\/api\/design\/apply$/.test(p)||
         /\/api\/design\/auto$/.test(p)||/\/api\/design\/sweep$/.test(p)){
        return {ok:false,error:'审阅/应用/自动设计/扫描仅 Node 内核提供；该按钮已置灰，请切到 Node 后端'};
      }
      if(/\/api\/data\/ingest$/.test(p))return {ok:false,error:'数据标定仅 Node 内核提供；该按钮已置灰，请切到 Node 后端'};
      return {ok:false,error:'Supabase 后端无此 POST 接口（该操作需 Node 内核）',path:p};
    }
    return {ok:false,error:'不支持的方法',method:method};
  }

  function mkResp(d){
    return new Response(JSON.stringify(d),{status:200,headers:{'Content-Type':'application/json; charset=utf-8'}});
  }

  // 统一 fetch 拦截：仅 /api/* 走后端判定，其余原样放行
  var origFetch=window.fetch.bind(window);
  window.fetch=function(input,init){
    var url=(typeof input==='string')?input:(input&&input.url);
    if(url&&url.indexOf('/api/')!==-1){
      if(window.__BACKEND__==='node')return origFetch(input,init);
      try{
        var u=new URL(url,location.href);
        var method=((init&&init.method)||'GET').toUpperCase();
        var body={};if(init&&init.body){try{body=JSON.parse(init.body);}catch(e){body={};}}
        if(window.__BACKEND__==='supabase'){
          return supaRoute(u.pathname,method,body).then(mkResp).catch(function(e){
            return mkResp({ok:false,error:e.message});
          });
        }
      }catch(e){}
    }
    return origFetch(input,init);
  };

  // 后端切换 UI：动态创建（适配所有页面，不依赖具体顶栏结构）
  var SEG_CSS='.backend-seg{display:inline-flex;gap:2px;padding:2px;border-radius:999px;border:1px solid var(--line,#28313d);background:var(--surface2,#0f1319);vertical-align:middle}'+
    '.backend-seg button{border:none;background:transparent;color:var(--ink2,#a2acba);font-size:11px;font-weight:700;padding:4px 11px;border-radius:999px;cursor:pointer;white-space:nowrap}'+
    '.backend-seg button.on{background:var(--brand,#c8f751);color:var(--bg,#070809);font-weight:800}'+
    '.backend-seg button:disabled{opacity:.35;cursor:not-allowed;text-decoration:line-through}'+
    '.node-only-off{opacity:.32!important;cursor:not-allowed!important;filter:grayscale(.6);pointer-events:none}'+
    '.node-only-hint{color:var(--ink3,#687585);font-size:10px;margin-left:6px}';

  /* 仅 Node 内核提供的功能按钮：Supabase 模式下置灰禁按
   * key=按钮 id，value=悬浮提示。各页只命中自己存在的按钮。 */
  var NODE_ONLY_BTNS={
    reviewBtn:'运行审阅：仅 Node 内核提供（逐杆利用率/增删建议）',
    autoBtn:'辅助设计：仅 Node 内核提供',
    applyBtn:'应用建议：仅 Node 内核提供',
    sweepBtn:'参数扫描：仅 Node 内核提供',
    calIngestBtn:'数据标定入库：仅 Node 内核提供',
    calStatusBtn:'标定状态：仅 Node 内核提供',
    ocrBtn:'扫描件 OCR：仅 Node 内核提供（可改用逐页图片读图）'
  };
  function applyNodeOnlyGate(){
    var isNode=(window.__BACKEND__==='node');
    Object.keys(NODE_ONLY_BTNS).forEach(function(id){
      var el=document.getElementById(id);if(!el)return;
      if(isNode){el.classList.remove('node-only-off');el.removeAttribute('title');}
      else{el.classList.add('node-only-off');el.title='☁ Supabase 云端模式不支持 · '+NODE_ONLY_BTNS[id]+' · 切到 Node 内核可用';}
    });
  }
  function ensureSeg(){
    var seg=document.getElementById('backendSeg');
    if(seg)return seg;
    // 注入样式
    var st=document.createElement('style');st.textContent=SEG_CSS;document.head.appendChild(st);
    seg=document.createElement('div');seg.className='backend-seg';seg.id='backendSeg';
    seg.title='切换计算后端：Node 本地内核 / Supabase 云端函数';
    seg.innerHTML='<button data-backend="node" type="button">⬢ Node 内核</button>'+
                  '<button data-backend="supabase" type="button">☁ Supabase</button>';
    // 找插入点：优先 formnav 之后，其次 .shell-right / 顶栏 wrap
    var host=document.querySelector('.formnav')||document.querySelector('.shell-right')||
             document.querySelector('.topbar .wrap')||document.querySelector('.topbar')||document.body;
    if(host&&host.parentElement&&host.classList.contains('formnav')){
      host.parentElement.insertBefore(seg,host.nextSibling);
    }else if(host){host.appendChild(seg);}
    return seg;
  }
  /* ---- 探测失败提醒：只提醒、不禁用 ----
   * Supabase 是单一兜底后端，探测失败也必须可点；此处仅做可见提醒，
   * 避免用户把后续请求失败误判为前端 bug。点击角标可重探并查看原因。 */
  var WARN_CSS='.sb-probe-warn{display:inline-flex;align-items:center;gap:5px;margin-left:6px;padding:3px 9px;border-radius:999px;'+
    'background:#c8f751;color:#070809;font-size:10px;font-weight:800;cursor:pointer;white-space:nowrap;border:1px solid #c8f751}';
  var _warnOnce=false;
  function notifyProbeResult(){
    if(!ENV.checked)return;
    // 兜底切换提醒：Supabase 为自动落云残留且已自动切回 Node 时，显式告知，避免困惑。
    if(ENV.node&&ENV.autoFallbackToNode){
      var msgFb='☁ 后端选择为自动落云残留，已切回 ⬢ Node 本地内核'+(ENV.supabaseError?'（Supabase 探测失败：'+ENV.supabaseError+'）':'')+
                '；如需云端请手动点击 ☁ Supabase';
                '\uff1b\u5982\u9700\u4e91\u7aef\u8bf7\u624b\u52a8\u70b9\u51fb \u2601 Supabase';
      if(typeof window.toast==='function')window.toast(msgFb);
      if(typeof console!=='undefined'&&console.warn)console.warn('[backend] '+msgFb);
      return;
    }
    // 分场景提醒：本地有 Node 内核时，本就走 Node，Supabase 探测失败属正常，静默不打扰；
    // 仅公网静态部署（无本地 Node）时，Supabase 是唯一计算后端，失败才需要显眼提醒。
    if(ENV.node)return;
    var msg='☁ Supabase 探测失败'+(ENV.supabaseError?'（'+ENV.supabaseError+'）':'')+
            ' · 公网部署下这是唯一计算后端，已保持可用（兜底直连），请求仍可能失败';
    var old=document.getElementById('sbProbeWarn');
    if(ENV.supabase){
      if(old&&old.parentNode)old.parentNode.removeChild(old);
      _warnOnce=false;
      return;
    }
    if(!old){
      var st=document.getElementById('sbWarnStyle');
      if(!st){st=document.createElement('style');st.id='sbWarnStyle';st.textContent=WARN_CSS;document.head.appendChild(st);}
      var seg=document.getElementById('backendSeg');
      old=document.createElement('span');
      old.id='sbProbeWarn';old.className='sb-probe-warn';old.textContent='⚠ 云端未连通 · 点击查看';
      old.addEventListener('click',function(){
        if(typeof window.toast==='function')window.toast(msg);
        if(typeof window.__PROBE_ENV__==='function')window.__PROBE_ENV__();
      });
      if(seg&&seg.parentNode)seg.parentNode.insertBefore(old,seg.nextSibling);
      else document.body.appendChild(old);
    }
    old.title=msg;
    if(!_warnOnce){
      _warnOnce=true;
      if(typeof window.toast==='function')window.toast(msg);
      if(typeof console!=='undefined'&&console.warn)console.warn('[backend] '+msg);
    }
  }
  function backendAvail(b){
    // Supabase 是兜底后端：无论探测结果如何都始终可用，绝不置灰（资料站唯一可计算后端）
    if(b==='supabase')return true;
    if(!ENV.checked)return true;           // 探测未完成时先都放行，避免闪烁
    return ENV.node!==false;
  }
  function applyBackendUI(){
    var b=window.__BACKEND__;
    var seg=ensureSeg();
    if(seg)seg.querySelectorAll('button').forEach(function(btn){
      var k=btn.dataset.backend;
      btn.classList.toggle('on',k===b);
      var off=!backendAvail(k);
      btn.disabled=off;
      btn.title=off?'本机未检测到 Node 内核（静态部署/未启动服务） · 该后端不可用':
                    ((k==='supabase'?
                      (ENV.supabase?'☁ Supabase 云端（始终可用 · 兜底后端）':'☁ Supabase 探测失败 · 仍可点击（兜底直连）'):
                      '切换到 Node 本地内核'));
    });
    var tag=document.getElementById('kernelTag');
    if(tag)tag.textContent=(b==='node')?'NODE KERNEL':'SUPABASE CLOUD';
    applyNodeOnlyGate();
  }
  function bindBackend(){
    applyBackendUI();
    document.addEventListener('click',function(e){
      var btn=e.target.closest&&e.target.closest('#backendSeg button[data-backend]');
      if(!btn)return;
      var b=btn.dataset.backend;
      if(b===window.__BACKEND__)return;
      if(!backendAvail(b)){
        if(typeof window.toast==='function')window.toast((b==='node'?'本机 Node 内核不可用':'Supabase 云端不可达')+'，无法切换');
        return;
      }
      window.__BACKEND__=b;
      try{localStorage.setItem(KEY,b);localStorage.setItem(KEY2,b);}catch(e){}
      applyBackendUI();
      if(typeof window.ping==='function')window.ping();
      if(typeof window.toast==='function')window.toast('已切换到 '+(b==='node'?'Node 本地内核':'Supabase 云端函数'));
    });
  }
  if(document.readyState==='loading')window.addEventListener('DOMContentLoaded',bindBackend);
  else bindBackend();
  // 后台探测两个后端；完成后自动纠正不可用后端并刷新按钮灰度
  if(typeof window.__PROBE_ENV__==='function')window.__PROBE_ENV__();
  window.__BACKEND_READY__=true;
})();
