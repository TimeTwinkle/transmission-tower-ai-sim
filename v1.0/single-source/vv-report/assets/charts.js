(function () {
  var style = getComputedStyle(document.documentElement);
  var accent = style.getPropertyValue('--accent').trim();
  var accent2 = style.getPropertyValue('--accent2').trim();
  var accent3 = style.getPropertyValue('--accent3').trim();
  var warn = style.getPropertyValue('--warn').trim();
  var ink = style.getPropertyValue('--ink').trim();
  var muted = style.getPropertyValue('--muted').trim();
  var rule = style.getPropertyValue('--rule').trim();
  var bg2 = style.getPropertyValue('--bg2').trim();

  var D1 = {"zc":[100,93,86,79,72,65,58,51,44,37,30],"gnia":[0,1305.295,2384.51,3236.735,3863.463,4268.919,4460.354,4448.284,4246.638,3872.809,3347.574],"cf":[0,1305.295,2384.51,3236.735,3863.463,4268.919,4460.354,4448.284,4246.638,3872.809,3347.574]};
  var D2 = {"cats":["LBA 全局分岔 λ_sys","GNIA 完美","GNIA H/500","GNIA H/200"],"vals":[155.591,106.75,104.369,101.389]};
  var D3 = {"names":["强度","使用","稳定筛查","演示限值"],"rows":[{"hat":3.480756400433508,"lo":2.8914984685777787,"hi":null,"loRaw":2.8914984685777787,"hiRaw":null,"one":true,"label":"3.48 [2.89, —]"},{"hat":3.480756400433508,"lo":2.8914984685777787,"hi":null,"loRaw":2.8914984685777787,"hiRaw":null,"one":true,"label":"3.48 [2.89, —]"},{"hat":-3.480756400433539,"lo":null,"hi":-2.8914984685777743,"loRaw":null,"hiRaw":-2.8914984685777743,"one":true,"label":"-3.48 [—, -2.89]"},{"hat":0.7322762042080285,"lo":0.6713381441141082,"hi":0.7925330393469208,"loRaw":0.6713381441141082,"hiRaw":0.7925330393469208,"one":false,"label":"0.73 [0.67, 0.79]"}]};

  var tooltip = { trigger: 'axis', appendToBody: true, backgroundColor: bg2, borderColor: rule, textStyle: { color: ink } };

  // 图1 三脚架全曲线
  var ch1 = echarts.init(document.getElementById('chart-curve'), null, { renderer: 'svg' });
  ch1.setOption({
    animation: false, tooltip: Object.assign({}, tooltip, { trigger: 'axis' }),
    legend: { data: ['GNIA 数值解', '一维封闭解'], textStyle: { color: muted }, top: 8 },
    grid: { left: 64, right: 24, top: 44, bottom: 48 },
    xAxis: { type: 'category', name: '顶点高度 z_c (mm)', nameTextStyle: { color: muted }, data: D1.zc, axisLabel: { color: muted }, axisLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'value', name: 'P_down (N)', nameTextStyle: { color: muted }, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    series: [
      { name: 'GNIA 数值解', type: 'line', data: D1.gnia, showSymbol: false, lineStyle: { color: accent, width: 3 } },
      { name: '一维封闭解', type: 'line', data: D1.cf, showSymbol: false, lineStyle: { color: accent2, width: 2, type: 'dashed' } }
    ]
  });
  window.addEventListener('resize', function () { ch1.resize(); });

  // 图2 整塔 λ 对照
  var ch2 = echarts.init(document.getElementById('chart-lambda'), null, { renderer: 'svg' });
  ch2.setOption({
    animation: false, tooltip: Object.assign({}, tooltip, { trigger: 'item' }),
    grid: { left: 64, right: 24, top: 44, bottom: 64 },
    xAxis: { type: 'category', data: D2.cats, axisLabel: { color: muted, interval: 0, rotate: 12 }, axisLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'value', name: '极限荷载因子 λ', nameTextStyle: { color: muted }, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    series: [{
      type: 'bar', data: D2.vals.map(function (v, i) {
        return { value: v, itemStyle: { color: i === 0 ? accent2 : accent } };
      }),
      barMaxWidth: 56,
      label: { show: true, position: 'top', color: ink, fontFamily: 'JetBrainsMono', formatter: function (p) { return Number(p.value).toFixed(2); } }
    }]
  });
  window.addEventListener('resize', function () { ch2.resize(); });

  // 图3 β 分带（浮动条：透明底 + 区间段）
  var ch3 = echarts.init(document.getElementById('chart-beta'), null, { renderer: 'svg' });
  var base = D3.rows.map(function (r) { return Math.max(-4.6, Math.min(r.lo, r.hi)); });
  var band = D3.rows.map(function (r, i) {
    var lo = Math.max(-4.6, Math.min(r.loRaw === -Infinity ? -4.6 : r.loRaw, r.hiRaw === Infinity ? 4.6 : r.hiRaw));
    var hi = Math.min(4.6, r.hiRaw === Infinity ? 4.6 : (r.hiRaw === -Infinity ? -4.6 : r.hiRaw));
    return Number(Math.max(0, hi - lo).toFixed(3));
  });
  ch3.setOption({
    animation: false,
    tooltip: Object.assign({}, tooltip, {
      trigger: 'item',
      formatter: function (p) {
        if (p.seriesIndex === 0) return '';
        var r = D3.rows[p.dataIndex];
        return esc3(D3.names[p.dataIndex]) + '<br>β = ' + r.label + (r.one ? '（单侧）' : '');
      }
    }),
    grid: { left: 220, right: 60, top: 30, bottom: 48 },
    xAxis: { type: 'value', name: 'β = -Φ⁻¹(P_f)', nameTextStyle: { color: muted }, min: -4.6, max: 4.6, axisLabel: { color: muted }, splitLine: { lineStyle: { color: rule } } },
    yAxis: { type: 'category', data: D3.names.map(function (n) { return n.length > 26 ? n.slice(0, 25) + '…' : n; }), axisLabel: { color: muted, fontSize: 10 }, axisLine: { lineStyle: { color: rule } } },
    series: [
      { name: 'base', type: 'bar', stack: 'b', itemStyle: { color: 'transparent' }, data: base, silent: true },
      { name: '95% 区间', type: 'bar', stack: 'b', barMaxWidth: 22, data: band.map(function (v, i) {
          return { value: v, itemStyle: { color: i === 3 ? accent3 : (i === 2 ? warn : accent) } };
        }),
        label: { show: true, position: 'right', color: ink, fontSize: 10, fontFamily: 'JetBrainsMono', formatter: function (p) { return D3.rows[p.dataIndex].label; } }
      }
    ]
  });
  function esc3(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  window.addEventListener('resize', function () { ch3.resize(); });
})();