// 数字写法、期末对单与逐日账。只读引擎和 SCExplain 的返回值，不自己算损益。
const Fmt = (() => {
  "use strict";
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const int = n => n == null ? '—' : (n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('zh-CN');
  // 引擎文案里的数字和单位连写，显示时补千分位和空隙
  const tidy = s => esc(String(s ?? '').replace(/\d{4,}/g, n => int(+n)).replace(/([\u4e00-\u9fff])(\d)/g, '$1 $2').replace(/(\d)([\u4e00-\u9fff])/g, '$1 $2').replace(/(^|[\s，、])-(?=\d)/g, '$1−'));
  const signed = n => (n > 0 ? '+' : '') + int(n);
  const r2 = x => String(Number(Number(x).toFixed(2)));
  const tone = n => n > 0 ? 'pos' : n < 0 ? 'neg' : '';
  const more = (n, unit = '元') => n ? `${n > 0 ? '多' : '少'} ${int(Math.abs(n))} ${unit}` : '持平';
  // 场景画里的橘红表示没买到或缺口，表格里用同一个词，不单靠颜色
  const rows = list => `<dl class="slip">${list.filter(Boolean).map(([k, v, c]) => `<div><dt>${k}</dt><dd class="${c || ''}">${v}</dd></div>`).join('')}</dl>`;
  return {esc, tidy, int, signed, r2, tone, more, rows};
})();

const Review = (() => {
  "use strict";
  const {esc, tidy, int, signed, tone, more, rows} = Fmt;
  const KEYS = {firstAction: '第一次选得不一样', firstGap: '第一次拉开差额', overtake: '第一次由少转多', behind: '第一次由多转少', largestChange: '一天里变动最大', end: '期末'};
  // 每一项当天变动除以单价就是实物差，方便回到单子上核
  const UNIT = {
    shop: {实售净增: [8, '瓶', '卖'], 订货折价: [-24, '箱', '订'], 报废: [-2, '瓶', '报废']},
    chain: {实售净增: [7, '件', '卖'], 采购折价: [-3, '件', '采购'], 运费: [-12, '趟车', '发'], 迟到费: [-6, '趟', '晚到']},
    lot: {零售: [1, '元', '零售收款'], 到期回款: [1, '元', '到期回款'], 买款: [-1, '元', '购车款'], 整备: [-1, '元', '整备费'], 持有: [-45, '辆', '持有费'], 未售估值变动: [1, '元', '未售估值变化']}
  };
  // 右侧是对净资产的影响。费用少付为正，金额只写一次。
  function flowLabel(scene, k, v, whole = false) {
    const [per, unit, verb] = UNIT[scene][k] || [1, '元', k];
    const direction = v / per > 0 ? '多' : '少', n = int(Math.abs(v / per));
    if (unit === '元') return per < 0 ? direction + '付' + verb : verb;
    if (k === '持有') return whole ? `持有费（${direction} ${n} 车日）` : `${direction}付 ${n} 辆车的持有费`;
    const label = k === '迟到费' ? `晚到${direction} ${n} 趟` : `${direction}${verb} ${n} ${unit}`;
    return whole ? `${label} × ${Math.abs(per)} 元` : label;
  }
  const drivers = (scene, flow) => Object.entries(flow).filter(([, v]) => v).map(([k, v]) => {
    return `<li><span>${flowLabel(scene, k, v)}</span><b class="${tone(v)}">${signed(v)} 元</b></li>`;
  }).join('');

  // 总账只汇总期间的收支和估值变化。余额表是另一种验算，不能再加一遍。
  function period(ctx, cmp) {
    const {scene, x, session} = ctx;
    const entries = Object.entries(cmp.days.at(-1).cumulative).filter(([, v]) => v);
    if (!entries.length) return '';
    const lines = entries.map(([k, v]) => [flowLabel(scene, k, v, true), signed(v) + ' 元', tone(v)]);
    lines.push(['期末净资产差额', signed(cmp.gap) + ' 元', tone(cmp.gap)]);
    const rule = {
      shop: '每卖一瓶，收 10 元、库存估值减 2 元。每订一箱，货值加 12 元、应付加 36 元。报废一瓶再减 2 元。',
      chain: '每卖一件，收 10 元、货值减 3 元。每买一件，付 6 元、货值加 3 元。每趟运费 12 元，晚到再付 6 元。',
      lot: '一辆车在库一天算一个车日，持有费 45 元。购车、整备和持有费按支出算，未售车按期末估值算。'
    }[scene];
    return `<details class="period"${session.end.period ? ' open' : ''}><summary>这 ${x.through} 天的差额怎么算？</summary><p class="fine">本次和${tidy(cmp.name)}比，只列有差额的项。正数让你的净资产更多，负数让它更少。</p>${rows(lines)}<p class="fine">${rule}</p></details>`;
  }

  const doc = {
    shop: d => rows([['签单', `订 ${d.doc.订箱} 箱`], ['早上到货', d.doc.到货 ? `${d.doc.到货} 瓶，第 ${d.doc.到货订单日} 天订的` : '没有'],
      ['卖出 / 想买', `${d.doc.实售} / ${d.doc.需求} 瓶`, d.doc.实售 < d.doc.需求 ? 'neg' : ''], d.doc.报废 ? ['报废', `${d.doc.报废} 瓶`, 'neg'] : null,
      ['付款', d.doc.付款 ? `${int(d.doc.付款)} 元，第 ${d.doc.付款订单日} 天那单` : '没有'], ['日末现货', `${d.stock} 瓶`], ['日末在途', `${d.doc.在途} 瓶`], ['日末应付', `${int(d.doc.应付)} 元`], ['日末现金', `${int(d.balance.现金)} 元`]]),
    chain: d => rows([['发车', esc(d.action)], ['卖出', `${int(d.doc.销量)} 件`], ['采购', `${int(d.doc.采购件)} 件，付 ${int(d.doc.收付.采购款)} 元`], ['运费', `${d.doc.收付.运费} 元`],
      ['晚到费', d.doc.收付.迟到费 ? `${d.doc.收付.迟到费} 元` : '没有', d.doc.收付.迟到费 ? 'neg' : ''], ['日末在店', `${int(d.stock)} 件`], ['两类在途', `${int(d.doc.采购在途)} + ${int(d.doc.调拨在途)} 件`], ['日末现金', `${int(d.balance.现金)} 元`]]),
    lot: d => rows([['决定', esc(d.action)], ...(d.doc.逐车.length ? d.doc.逐车.map(c => [`${c.车位} 号位`, `${c.车号}，${c.状态}${c.挂价 ? `，挂 ${int(c.挂价)}` : ` ${c.工日}/2 工日`}${c.买方上限 ? `，买家出 ${int(c.买方上限)}` : ''}${c.回款 ? `，收回 ${int(c.回款)}` : ''}`]) : [['车位', '两个都空着']]),
      d.doc.买款 ? ['购车款', `${int(d.doc.买款)} 元`] : null,
      d.doc.买款 ? ['整备费', `${int(d.doc.整备款)} 元`] : null,
      ['持有费', `${int(-d.flow.持有)} 元`], ['未售估值', `${int(d.doc.未售估值)} 元`], ['日末现金', `${int(d.balance.现金)} 元`]])
  };
  const forSale = s => s.晨初 + s.采购签收 + s.调拨签收 - s.调出;
  const stores = (all, selected) => `<div class="scroll" tabindex="0" role="region" aria-label="各店当天收发"><table class="grid store-grid"><thead><tr><th>店</th><th>开门有</th><th>想买</th><th>卖出</th><th>没买到</th><th>打烊剩</th><th>在途</th></tr></thead><tbody>${Object.entries(all).map(([n, s]) => {
    const miss = s.需求 - s.销量;
    return `<tr${selected === n ? ' class="selected-store"' : ''}><th scope="row">${n}</th><td>${forSale(s)}</td><td>${s.需求}</td><td>${s.销量}</td><td class="${miss ? 'neg' : ''}">${miss || ''}</td><td>${s.晚存}</td><td>${s.采购在途 + s.调拨在途 || ''}</td></tr>`;
  }).join('')}</tbody></table></div>`;

  // 只用结账后已经核过的两本日账。把同一笔签收分别记入在店、扣出在途。
  function storeCheck(ctx, other, day, name) {
    const {x, session: {end}} = ctx, key = end.store;
    const a = x.player[day - 1].doc.各店, b = other[day - 1].doc.各店;
    const options = Object.keys(a).map(n => `<option value="${esc(n)}"${n === key ? ' selected' : ''}>${esc(n)}店</option>`).join('');
    const panel = () => {
      const left = a[key], right = b[key];
      const prevA = x.player[day - 2]?.doc.各店[key], prevB = other[day - 2]?.doc.各店[key];
      const row = (label, value, sign = 0, total = false) => {
        const cell = (s, p) => {
          const n = typeof value === 'function' ? value(s, p) : s[value];
          return sign ? signed(n * sign) : int(n);
        };
        return `<tr${total ? ' class="total"' : ''}><th scope="row">${label}</th><td>${cell(left, prevA)}</td><td>${cell(right, prevB)}</td></tr>`;
      };
      const transit = (kind, incoming, label) => `
        <tbody><tr class="account"><th scope="rowgroup" colspan="3">${kind}在途</th></tr>
        ${row('昨晚在途', (_, p) => p?.[kind + '在途'] ?? 0)}
        ${row(label, incoming, 1)}${row('今天签收', kind + '签收', -1)}
        ${row('今晚在途', kind + '在途', 0, true)}</tbody>`;
      return `<div class="store-turn">
        <button type="button" data-store-day="${day - 1}"${day === 1 ? ' disabled' : ''}>前一天</button>
        <strong tabindex="-1">${esc(key)}店，第 ${day} 天</strong>
        <button type="button" data-store-day="${day + 1}"${day === x.through ? ' disabled' : ''}>后一天</button></div>
        <p class="fine tight">单位为件。签收时，店里加一笔，在途减一笔。货还在路上时不能卖。</p>
        <table class="grid store-audit" aria-label="${esc(key)}店第 ${day} 天的收发，单位为件">
          <thead><tr><th>店里</th><th>你</th><th>${tidy(name)}</th></tr></thead>
          <tbody>${row('晨初', '晨初')}${row('采购签收', '采购签收', 1)}${row('调拨签收', '调拨签收', 1)}${row('调出', '调出', -1)}
          ${row('开门可卖', forSale, 0, true)}${row('卖出', '销量', -1)}${row('打烊剩', '晚存', 0, true)}</tbody>
          ${transit('采购','采购下单','今天下单')}${transit('调拨','新调入发运','今天发往本店')}
          <tfoot>${row('两类在途合计', s => s.采购在途 + s.调拨在途, 0, true)}</tfoot>
        </table>`;
    };
    return `<details class="check by-store"${end.storeOpen ? ' open' : ''}><summary>两边各店当天的收发</summary>
      <label class="store-choice">逐店核账<select id="store-choice"><option value="">选择门店</option>${options}</select></label>
      ${key && a[key] && b[key] ? panel() : ''}
      <h4>你</h4>${stores(a,key)}<h4>${tidy(name)}</h4>${stores(b,key)}</details>`;
  }

  // 付款只是同时减少现金和应付，单列一句，免得被当成亏损
  const payNote = (scene, a, b, who) => {
    if (scene !== 'shop' || !(a.doc.付款 || b.doc.付款)) return '';
    const one = (n, d) => d.doc.付款 ? `${n}付了 ${int(d.doc.付款)} 元` : `${n}今天没有付款`;
    return `<p class="aside">${one('你', a)}，${one(who, b)}。付款让现金和应付同时减少同样多，不改变净资产。</p>`;
  };
  const balance = (a, b, diff, who) => `<details class="check"><summary>按日末余额再核一次</summary><div class="scroll" tabindex="0" role="region" aria-label="余额核对"><table class="grid"><thead><tr><th>元</th><th>你</th><th>${tidy(who)}</th><th>相差</th></tr></thead><tbody>${Object.keys(a.balance).map(k => `<tr><th scope="row">${k}</th><td>${int(a.balance[k])}</td><td>${int(b.balance[k])}</td><td class="${tone(diff.balance[k])}">${signed(diff.balance[k])}</td></tr>`).join('')}<tr class="total"><th scope="row">净资产</th><td>${int(a.net)}</td><td>${int(b.net)}</td><td class="${tone(diff.gap)}">${signed(diff.gap)}</td></tr></tbody></table></div></details>`;

  const keyDays = cmp => {
    const map = new Map();
    if (cmp.mode === '重签对照' && cmp.keys.firstAction !== cmp.editDay) map.set(cmp.editDay, ['从这天重签']);
    for (const [k, d] of Object.entries(cmp.keys)) if (d != null) map.set(d, [...(map.get(d) || []), KEYS[k]]);
    return [...map].sort((a, b) => a[0] - b[0]);
  };
  // === 增量：终局差额图（仅限 gapChart 内部） ===
  // 上下双轨同一时间轴：上轨为每日收盘累计差额（真零线比例），下轨为当日差额变动；全程持平不画图。
  function gapChart(cmp, day) {
    const days = cmp.days, n = days.length;
    if (!n) return '';
    const gaps = days.map(d => d.gap), chgs = days.map(d => d.change);
    const hi = Math.max(0, ...gaps), lo = Math.min(0, ...gaps);
    if (hi === lo) return '';
    const curDay = Math.min(n, Math.max(1, day));
    const cur = days[curDay - 1], end = days[n - 1];
    const maxC = Math.max(0, ...chgs), minC = Math.min(0, ...chgs);
    const hiDay = hi > 0 ? gaps.indexOf(hi) + 1 : null;
    const loDay = lo < 0 ? gaps.indexOf(lo) + 1 : null;

    // 差额回到 0 的日子（前一日非零、当日归零）；180 天长账时按最小水平间距防重叠
    const rawTies = [];
    for (let i = 0; i < n; i++) if (gaps[i] === 0 && days[i].previous !== 0) rawTies.push(i + 1);
    const ties = [];
    const minTieGap = Math.max(1, Math.ceil(n * 0.025));
    for (const t of rawTies) if (!ties.length || t - ties[ties.length - 1] >= minTieGap) ties.push(t);

    // 上轨：累计差额阶梯面积 + 彩色折线（viewBox 仅覆盖绘图区，保持 data-gapchart 线性点击映射精确）
    const W = 500, H1 = 112, padY = 10, span = hi - lo;
    const y1 = v => padY + (hi - v) / span * (H1 - padY * 2);
    const y0 = y1(0), s = W / n, f = v => v.toFixed(2);
    let posD = `M0 ${f(y0)}`, negD = `M0 ${f(y0)}`;
    const segs = [];
    for (let i = 0; i < n; i++) {
      const x1 = i * s, x2 = (i + 1) * s, g = gaps[i], yg = y1(g);
      posD += `L${f(x1)} ${f(g > 0 ? yg : y0)}H${f(x2)}`;
      negD += `L${f(x1)} ${f(g < 0 ? yg : y0)}H${f(x2)}`;
      // 差额为 0 时直接由零基准线表达，避免与零线叠画发虚
      if (g !== 0) segs.push(`<line x1="${f(x1)}" y1="${f(yg)}" x2="${f(x2)}" y2="${f(yg)}" class="${g > 0 ? 'gap-ln-pos' : 'gap-ln-neg'}"/>`);
      if (i > 0 && gaps[i - 1] !== g) {
        const prev = gaps[i - 1], yp = y1(prev);
        if ((prev > 0 && g < 0) || (prev < 0 && g > 0)) {
          segs.push(`<line x1="${f(x1)}" y1="${f(yp)}" x2="${f(x1)}" y2="${f(y0)}" class="${prev > 0 ? 'gap-ln-pos' : 'gap-ln-neg'}"/>`);
          segs.push(`<line x1="${f(x1)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(yg)}" class="${g > 0 ? 'gap-ln-pos' : 'gap-ln-neg'}"/>`);
        } else {
          segs.push(`<line x1="${f(x1)}" y1="${f(yp)}" x2="${f(x1)}" y2="${f(yg)}" class="${(g > 0 || prev > 0) ? 'gap-ln-pos' : 'gap-ln-neg'}"/>`);
        }
      }
    }
    posD += `L${f(W)} ${f(y0)}Z`;
    negD += `L${f(W)} ${f(y0)}Z`;

    // 下轨：当日差额变动（严格按真实比例以零线为基准；极细非零变动不虚增柱长，用零线同侧细点标示）
    const H2 = 46, padC = 6, cSpan = (maxC - minC) || 1;
    const y2 = v => padC + (maxC - v) / cSpan * (H2 - padC * 2);
    const y2Zero = y2(0), barW = Math.max(1.8, Math.min(s * 0.62, 10));
    const MICRO_MIN = 1;
    let hasMicro = false;
    const bars = chgs.map((c, i) => {
      if (!c) return '';
      const rawH = Math.abs(y2(c) - y2Zero);
      const bx = (i + 0.5) * s - barW / 2;
      const active = i + 1 === curDay ? ' is-cur' : '';
      if (rawH < MICRO_MIN) {
        hasMicro = true;
        // 极细变动：严格落在零线正确一侧且与零线留出间隙，不画虚增柱体
        const my = c > 0 ? y2Zero - 2.4 : y2Zero + 1.2;
        return `<rect x="${f(bx)}" y="${f(my)}" width="${f(barW)}" height="1.20" class="${c > 0 ? 'gap-micro-pos' : 'gap-micro-neg'}${active}"/>`;
      }
      const top = c > 0 ? y2(c) : y2Zero;
      return `<rect x="${f(bx)}" y="${f(top)}" width="${f(barW)}" height="${f(rawH)}" class="${c > 0 ? 'gap-bar-pos' : 'gap-bar-neg'}${active}"/>`;
    }).join('');

    const cx = (curDay - 0.5) * s, cy = y1(cur.gap);
    const curRawH = Math.abs(y2(cur.change) - y2Zero);
    const cyChg = curRawH < MICRO_MIN ? (cur.change > 0 ? y2Zero - 3 : y2Zero + 3) : y2(cur.change);
    const pct = d => (d - 0.5) / n * 100;
    const clampX = d => {
      const p = pct(d);
      if (p < 28) return 'left:0';
      if (p > 72) return 'right:0';
      return `left:${p.toFixed(1)}%;transform:translateX(-50%)`;
    };
    const ticks = n <= 1 ? [1] : n <= 10 ? [1, n] : n <= 35 ? [1, 10, 20, n] : n <= 100 ? [1, 30, 60, n] : [1, 60, 120, n];
    const who = tidy(cmp.name);
    const dayDiffSay = c => c > 0 ? `比对方多赚 ${int(c)} 元` : c < 0 ? `比对方少赚 ${int(Math.abs(c))} 元` : '与对方同增减（0 元）';
    const dayDiffWho = c => c > 0 ? `比${who}多赚 ${int(c)} 元` : c < 0 ? `比${who}少赚 ${int(Math.abs(c))} 元` : `与${who}增减相同（0 元）`;
    const chgRange = [maxC > 0 ? `最多多赚 ${int(maxC)} 元` : '', minC < 0 ? `最多少赚 ${int(Math.abs(minC))} 元` : ''].filter(Boolean).join('，');

    // 1:1 正圆叠加层（避免 preserveAspectRatio="none" 把圆点压成竖椭圆“0”）
    const tieDots = ties.filter(t => t !== curDay).map(t =>
      `<span class="gap-tie-dot" style="left:${pct(t).toFixed(2)}%;top:${(y0 / H1 * 100).toFixed(2)}%" aria-hidden="true"></span>`
    ).join('');
    const curDot = `<span class="gap-cur-dot ${tone(cur.gap)}" style="left:${pct(curDay).toFixed(2)}%;top:${(cy / H1 * 100).toFixed(2)}%" aria-hidden="true"></span>`;
    const chgDot = cur.change ? `<span class="gap-chg-dot ${tone(cur.change)}" style="left:${pct(curDay).toFixed(2)}%;top:${(cyChg / H2 * 100).toFixed(2)}%" aria-hidden="true"></span>` : '';

    const extBtn = (d, kind, val) => {
      const row = days[d - 1], cls = kind === 'hi' ? 'pos' : 'neg', tag = kind === 'hi' ? '最高' : '最低';
      const aria = `${tag}累计差额：第 ${d} 天，相对${who}${more(val)}，当天${dayDiffWho(row.change)}`;
      return `<button type="button" class="gap-ext-btn ${cls}" data-day="${d}" aria-pressed="${d === curDay}" aria-label="${aria}" style="${clampX(d)}">${tag} ${signed(val)} 元（第 ${d} 天）</button>`;
    };

    const cumText = cur.gap ? `累计${cur.gap > 0 ? '多' : '少'} ${int(Math.abs(cur.gap))} 元` : '累计持平';
    const chgText = cur.change ? `${signed(cur.change)} 元` : '0 元';
    const endText = end.gap ? `${signed(end.gap)} 元` : '0 元（持平）';

    return `<figure class="gap-chart">
      <div class="gap-head">
        <div class="gap-now">
          <span class="gap-kicker">第 ${curDay} 天 · 相对${who}</span>
          <div class="gap-figures">
            <strong class="gap-cum ${tone(cur.gap)}">${cumText}</strong>
            <span class="gap-chg">当日差额 <b class="${tone(cur.change)}">${chgText}</b></span>
          </div>
        </div>
        <div class="gap-close">
          <span class="gap-kicker">第 ${n} 天相对差额</span>
          <b class="${tone(end.gap)}">${endText}</b>
        </div>
      </div>
      <div class="gap-trackbar">
        <span>累计差额（元）</span>
        <span class="gap-legend"><span>零线为持平</span>${rawTies.length ? '<span class="gap-legend-tie"><i class="gap-tie-sample" aria-hidden="true"></i>差额回到 0</span>' : ''}</span>
      </div>
      ${hi > 0 ? `<div class="gap-ext gap-ext-hi">${extBtn(hiDay, 'hi', hi)}</div>` : ''}
      <div class="gap-plot gap-plot-cum" data-gapchart="${n}">
        <svg viewBox="0 0 ${W} ${H1}" preserveAspectRatio="none" class="gap-svg-cum" role="img" aria-label="第 1 至第 ${n} 天相对${who}的每日收盘累计差额，最高 ${signed(hi)} 元，最低 ${signed(lo)} 元；当前第 ${curDay} 天${cumText}，当天${dayDiffWho(cur.change)}">
          ${hi > 0 ? `<line x1="0" y1="${f(y1(hi))}" x2="${W}" y2="${f(y1(hi))}" class="gap-grid"/>` : ''}
          ${lo < 0 ? `<line x1="0" y1="${f(y1(lo))}" x2="${W}" y2="${f(y1(lo))}" class="gap-grid"/>` : ''}
          <path d="${posD}" class="gap-fill-pos"/>
          <path d="${negD}" class="gap-fill-neg"/>
          <line x1="${f(cx)}" y1="0" x2="${f(cx)}" y2="${H1}" class="gap-cursor"/>
          <line x1="0" y1="${f(y0)}" x2="${W}" y2="${f(y0)}" class="gap-zero"/>
          ${segs.join('')}
        </svg>
        <div class="gap-overlay" aria-hidden="true">${tieDots}${curDot}</div>
      </div>
      ${lo < 0 ? `<div class="gap-ext gap-ext-lo">${extBtn(loDay, 'lo', lo)}</div>` : ''}
      <div class="gap-subbar">
        <span>当日差额变动（元）</span>
        <span class="gap-subval ${tone(cur.change)}">第 ${curDay} 天${dayDiffSay(cur.change)}</span>
      </div>
      <div class="gap-plot gap-plot-chg" data-gapchart="${n}">
        <svg viewBox="0 0 ${W} ${H2}" preserveAspectRatio="none" class="gap-svg-chg" role="img" aria-label="第 1 至第 ${n} 天每天相对${who}的当日差额变动${chgRange ? '，' + chgRange : ''}；当前第 ${curDay} 天${dayDiffWho(cur.change)}">
          <line x1="${f(cx)}" y1="0" x2="${f(cx)}" y2="${H2}" class="gap-cursor"/>
          <line x1="0" y1="${f(y2Zero)}" x2="${W}" y2="${f(y2Zero)}" class="gap-zero-sub"/>
          ${bars}
        </svg>
        <div class="gap-overlay" aria-hidden="true">${chgDot}</div>
      </div>
      <div class="gap-axis" role="group" aria-label="差额图时间刻度">${ticks.map((t, idx) => {
        const align = idx === 0 ? ' is-start' : idx === ticks.length - 1 ? ' is-end' : '';
        const pos = idx === 0 ? 'left:0' : idx === ticks.length - 1 ? 'right:0' : `left:${pct(t).toFixed(1)}%;transform:translateX(-50%)`;
        const row = days[t - 1];
        return `<button type="button" class="gap-tick${align}" data-day="${t}" aria-pressed="${t === curDay}" aria-label="跳到第 ${t} 天，相对${who}累计${more(row.gap)}，当天${dayDiffWho(row.change)}" style="${pos}">第 ${t} 天</button>`;
      }).join('')}</div>
      ${n >= 90 ? `<div class="gap-nudge" role="group" aria-label="逐天微调并查看单据">
        <button type="button" data-gap-step="-1" ${curDay === 1 ? 'disabled' : ''}>‹ 前一天</button>
        <button type="button" data-day="${curDay}">看第 ${curDay} 天的单据</button>
        <button type="button" data-gap-step="1" ${curDay === n ? 'disabled' : ''}>后一天 ›</button>
      </div>` : ''}
      <figcaption class="gap-cap">上图是每日收盘累计差额${rawTies.length ? '（空心圆表示差额回到 0）' : ''}。下图按比例画出当天比${who}多赚或少赚多少元${hasMicro ? '（极细变动以零线同侧细点标示）' : ''}。竖虚线标出第 ${curDay} 天。${n >= 90 ? '点图选日，再用前后两键微调。' : '点图或刻度看当天单据。'}</figcaption>
    </figure>`;
  }
  // === 增量结束：终局差额图 ===

  const jars = (id, cls, n) => Array.from({length: n}, () => `<svg class="${cls}" viewBox="-16 -33 32 46" aria-hidden="true"><use href="#${id}"/></svg>`).join('');
  const picture = {
    shop: d => { const miss = d.doc.需求 - d.doc.实售, keep = Math.min(d.stock, Math.max(0, 36 - d.doc.实售)); return `<div class="jars" role="img" aria-label="卖掉 ${d.doc.实售} 瓶，剩 ${d.stock} 瓶，没买到 ${miss} 瓶">${jars('j-sold', '', d.doc.实售)}${jars('j-jar', '', keep)}${jars('j-miss', '', miss)}${d.stock > keep ? `<em>另有 ${d.stock - keep} 瓶没画</em>` : ''}</div>`; },
    chain: d => `<div class="mini">${Plates.trip(evening(d.doc.各店), /^(.)→(.)/.exec(d.action)?.slice(1), d.doc.收付.迟到费 > 0)}</div>`,
    lot: d => `<div class="mini">${Plates.pair(spots(d.doc))}</div>`
  };
  const scaleName = {shop: '酸奶店', chain: '十店', lot: '车场'};
  function priorNote(ctx) {
    const {x, state} = ctx, cmp = x.vsPrior, day = cmp.editDay;
    const now = x.player[day - 1], old = x.previous[day - 1];
    const net = n => n ? `净${n < 0 ? '减' : '增'} ${int(Math.abs(n))} 元` : '与期初持平';
    const start = `上次${net(x.previous.at(-1).delta)}，这次${net(x.player.at(-1).delta)}。`;
    const change = old.action === now.action
      ? `第 ${day} 天两次都选了“${esc(now.action)}”。`
      : `第 ${day} 天从“${esc(old.action)}”改成“${esc(now.action)}”。`;
    if (!cmp.keys.firstAction) return start + change + '两次实际签出的单每天都相同。';
    if (day === x.through) return start + change + '这是最后一天，前面的单都没变。';
    if (cmp.keys.firstAction > day) return start + change + `两次的决定到第 ${cmp.keys.firstAction} 天才不同。`;
    const rule = {'@auto': state.modelName, '@base': state.baseName, '@book': ctx.scene === 'lot' ? '书里的快降规则' : '书里的调拨规则'}[cmp.follow];
    return start + change + (rule
      ? `随后两次都按${tidy(rule)}走，每天根据各自的账重算。`
      : '后续也重新做了决定。期末差额要连同后面的单一起看。');
  }
  function end(ctx) {
    const {scene, caseId, state, x, session} = ctx, mine = x.player.at(-1);
    const both = {...(x.vsPrior ? {vsPrior: x.vsPrior} : {}), vsModel: x.vsModel, vsBase: x.vsBase};
    const dull = c => c.days.every(d => !d.gap);
    const vs = session.end.vs || (x.vsPrior ? 'vsPrior' : dull(x.vsModel) && !dull(x.vsBase) ? 'vsBase' : 'vsModel'), cmp = both[vs];
    const keys = keyDays(cmp), day = Math.min(session.end.day || x.vsPrior?.editDay || (cmp.mode === '单笔重算' && cmp.keys.overtake) || cmp.keys.firstGap || cmp.keys.end, x.through);
    // 默认挑出的日期也是读者正在看的那一天。换比较对象时保持日期不变。
    Object.assign(session.end, {vs, day});
    const i = day - 1, a = x.player[i], other = {vsModel:x.model, vsBase:x.base, vsPrior:x.previous}[vs], b = other[i], d = cmp.days[i];
    const how = vs === 'vsPrior' ? priorNote(ctx)
      : cmp.mode === '单笔重算' ? `第 ${cmp.editDay} 天换了一种签法，其余日子都跟${tidy(cmp.name)}走。两边后来的账各自往下算，所以差额也包含后续的影响。`
      : `两边从同一天、同一笔本钱出发，遇到同样的客流和行情，各按自己的账往下走。`;
    const reason = session.reasons[day], changes = drivers(scene, d.flow);
    return `${ctx.stage(`<p class="head"><span>第 ${x.through} 天，结账</span><span id="day-badge">${caseId} 局，已结账 ${x.through} / ${ctx.engine.days} 天</span></p>
      <h1 tabindex="-1" data-focus>${esc(state.prompt)}</h1>
      <p class="total"><span>你的净资产${mine.delta < 0 ? '少了' : '多了'}</span><b class="${tone(mine.delta)}">${int(Math.abs(mine.delta))}</b><span>元</span><span class="from">期初是 ${int(x.initial)} 元</span></p>`)}<article class="leaf left" id="leaf">
      <p class="lede small">${tidy(state.why)}</p>
      <fieldset class="versus"><legend>和谁比</legend>${Object.entries(both).map(([k, c]) => `<label><input type="radio" name="vs" value="${k}"${k === vs ? ' checked' : ''}><span>${tidy(c.name)}</span><b class="${tone(c.gap)}">${more(c.gap)}</b></label>`).join('')}</fieldset>
      <p class="aside">${how}</p>
      ${period(ctx, cmp)}
      ${gapChart(cmp, day)}
      ${dull(cmp) ? `<p class="aside">从第 1 天到第 ${x.through} 天，两边每天的净资产都一样。${cmp.keys.firstAction ? `第 ${cmp.keys.firstAction} 天的决定虽然不同，也没有带来金额差别。` : ''}</p>` : ''}
      <ol class="keys">${keys.map(([n, why]) => `<li><button type="button" data-day="${n}" aria-pressed="${n === day}"><b>第 ${n} 天</b><span>${why.join('，')}</span><i class="${tone(cmp.days[n - 1].gap)}">${more(cmp.days[n - 1].gap)}</i></button></li>`).join('')}</ol>
      <p class="fine">${esc(x.notice)}${tidy(state.hint)}</p></article>
      <article class="leaf right" aria-live="polite"><p class="head">${session.end.originDay ? `<button type="button" class="quiet" data-return-ledger="${session.end.originDay}">回到第 ${session.end.originDay} 天明细</button>` : '<span>回看单据</span>'}<span>${scaleName[scene]}，第 ${day} / ${x.through} 天</span></p>
      <div class="turn"><button type="button" data-day="${day - 1}" ${day === 1 ? 'disabled' : ''}>前一天</button><h2 tabindex="-1" id="day-title">第 ${day} 天，${more(d.gap)}</h2><button type="button" data-day="${day + 1}" ${day === x.through ? 'disabled' : ''}>后一天</button></div>
      <p>${day === 1 ? '开局两边一样。' : `前一天收盘${d.previous ? `你${more(d.previous)}` : '两边持平'}。`}这一天${d.change ? `的差额变动是 <b class="${tone(d.change)}">${signed(d.change)} 元</b>` : '差额没有变'}，收盘${d.gap ? `你${more(d.gap)}` : '持平'}。</p>
      ${changes ? `<ul class="why-list">${changes}</ul>` : ''}${payNote(scene, a, b, tidy(cmp.name))}
      <div class="pair"><section><h3>你</h3>${picture[scene](a)}${doc[scene](a)}${reason ? `<p class="mine">${esc(reason)}</p>` : ''}</section><section><h3>${tidy(cmp.name)}</h3>${picture[scene](b)}${doc[scene](b)}</section></div>
      ${scene === 'shop' ? '<p class="fine">实心罐是打烊时还在柜里的，灰色虚线是卖掉的，橘色虚线是没买到的。</p>' : ''}${scene === 'chain' ? storeCheck(ctx, other, day, cmp.name) : ''}
      ${balance(a, b, d, cmp.name)}
      <div class="redo"><button type="button" class="quiet" data-act="redo" data-from="${day}">从第 ${day} 天重新签</button><span>保留之前的单。签完再和这次结账比，可以撤回。原账只留在本页。</span></div>
      ${ctx.after}</article>`;
  }

  // 累计净增走势，只画已经结账的日子
  function trend(ctx) {
    const h = ctx.state.history; if (h.length < 2) return '';
    const names = ['你', ctx.state.modelName, ctx.state.baseName], ks = ['delta', 'aiDelta', 'baseDelta'], all = h.flatMap(r => ks.map(k => r[k])).concat(0);
    const hi = Math.max(...all), lo = Math.min(...all); if (hi === lo) return '';
    const x = d => d / h.length * 100, y = v => (hi - v) / (hi - lo) * 100, last = h.at(-1);
    const line = (k, i) => `<path class="t${i}" d="M0 ${y(0).toFixed(2)}${h.map(r => `L${x(r.day).toFixed(2)} ${y(r[k]).toFixed(2)}`).join('')}"/>`;
    // 两条线只有每个已签日都相等才算重合，期末同分不足以判定。
    const same = (i, j) => h.every(r => r[ks[i]] === r[ks[j]]);
    const group = same(0, 1) ? (same(0, 2) ? [0, 1, 2] : [0, 1]) : same(0, 2) ? [0, 2] : same(1, 2) ? [1, 2] : [];
    const caption = group.length ? `<p class="same-lines">${group.length === 3 ? '三本账' : group.map(i => tidy(names[i])).join('和')}在已签的 ${h.length} 天里，每天的累计净增都相同，曲线重合。</p>` : '';
    return `<figure class="trend"><figcaption>到第 ${last.day} 天，三本账各自的累计净增</figcaption><ul>${names.map((n, i) => `<li class="k${i}">${tidy(n)} <b>${signed(last[ks[i]])} 元</b></li>`).join('')}</ul><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${names.map((n, i) => `${tidy(n)} ${signed(last[ks[i]])} 元`).join('，')}"><path class="zero" d="M0 ${y(0).toFixed(2)}h100"/>${[2, 1, 0].map(i => line(ks[i], i)).join('')}</svg><p class="ends"><span>开局</span><span>第 ${last.day} 天</span></p>${caption}</figure>`;
  }
  // 只解释已经过账的余额。与账本同取日末估值，累计数和对手成绩沿用引擎。
  function closingSlip(scene, row, previous) {
    const parts = [['日末现金', int(row.cash)]];
    if (scene === 'shop') {
      const units = row.stock + row.transit;
      parts.push([`现货和在途 · ${int(units)} 瓶 × 2 元`, signed(units * 2)],
        ['应付货款', signed(-row.payable)], ['开局净资产', signed(-(1000 + 24 * 2))]);
    } else if (scene === 'chain') {
      const units = row.stock + row.采购在途 + row.调拨在途;
      const {cash, opening} = globalThis.TAPES.chain;
      parts.push([`在店和在途 · ${int(units)} 件 × 3 元`, signed(units * 3)],
        ['开局投入', signed(-(cash + 6 * opening.reduce((a, b) => a + b, 0)))]);
    } else {
      parts.push([`未售 ${row.stock} 辆 · 买款的 95%`, signed(row.mark)], ['开局现金', signed(-155000)]);
    }
    parts.push([`截至第 ${row.day} 天的累计净增`, signed(row.delta), tone(row.delta)]);
    const change = row.delta - (previous?.delta ?? 0);
    return `<div class="closing-slip">
      <dl>${parts.map(([label, value, cls]) => `<div><dt>${label}</dt><dd class="${cls || ''}">${value} 元</dd></div>`).join('')}</dl>
      ${previous ? `<p><span>昨日累计 ${signed(previous.delta)} 元</span><span>当日变动 ${signed(change)} 元</span></p>` : ''}
      <button type="button" class="quiet" data-chapter="4" data-study-heading="用日账复算净增" aria-label="第 ${row.day} 天的核账方法，读第 04 章用日账复算净增">第 04 章 · 用日账复算</button>
    </div>`;
  }
  function ledger(ctx) {
    const {state, session, engine, x} = ctx, h = state.history, list = session.desc ? h.slice().reverse() : h;
    const allOpen = h.every(r => session.open.has(r.day)), stock = engine.unit === '辆' ? '日末在库' : '日末在店';
    const range = h.length === 1 ? '1' : '1–' + h.length;
    return `<div class="ledger-head"><h2 id="ledger-title">日账</h2><span id="ledger-count">已结账 ${h.length} / ${engine.days} 天</span>
      <button type="button" id="export-ledger" class="quiet">导出日账</button></div>
      ${ctx.scene === 'shop' && globalThis.Comparison ? Comparison.ledgerTrend(ctx) : trend(ctx)}
      <p class="fine">金额单位为元。“比”字开头的两栏，用你的累计净增减去对方的累计净增。各家按自己的账往下走。</p>
      <div class="ledger-nav">
        <form id="ledger-find" novalidate>
          <label>查第 <input id="ledger-day" type="text" inputmode="numeric" enterkeyhint="go" autocomplete="off" placeholder="${range}" aria-label="查日账，填第几天，限 ${range}" aria-describedby="ledger-error"> 天</label>
          <button type="submit" aria-controls="ledger-body">看明细</button>
          <p class="err" id="ledger-error" role="alert"></p>
        </form>
        <div class="ledger-controls"><button type="button" id="ledger-order">${session.desc ? '改成从第 1 天看' : '改成最近的在前'}</button>
          <button type="button" id="ledger-expand-all" aria-expanded="${allOpen}" aria-controls="ledger-body">${allOpen ? '收起明细' : '展开全部明细'}</button></div>
      </div>
      <div id="ledger-body" tabindex="0" role="region" aria-labelledby="ledger-title"><table class="book">
      <thead><tr><th>日子</th><th>你签的</th><th>累计净增</th><th>比${tidy(state.modelName)}</th><th>比${tidy(state.baseName)}</th><th>日末现金</th><th>${stock}</th><th></th></tr></thead>
      <tbody>${list.map(r => {
        const m = r.delta - r.aiDelta, b = r.delta - r.baseDelta, open = session.open.has(r.day);
        const label = open ? '收起' : '明细', day = '第 ' + r.day + ' 天';
        const link = state.done && x.verified ? ` <button type="button" class="quiet" data-day="${r.day}">看${day}的单据</button>` : '';
        return `<tr data-row="${r.day}"${session.ledgerDay === r.day ? ' aria-current="true"' : ''}><th scope="row">${day}</th>
          <td data-l="你签的">${esc(r.action)}</td><td data-l="累计净增" class="${tone(r.delta)}">${signed(r.delta)}</td>
          <td data-l="比${tidy(state.modelName)}" class="${tone(m)}">${signed(m)}</td>
          <td data-l="比${tidy(state.baseName)}" class="${tone(b)}">${signed(b)}</td>
          <td data-l="日末现金">${int(r.cash)}</td><td data-l="${stock}">${int(r.stock)} ${engine.unit}</td>
          <td><button type="button" data-toggle="${r.day}" aria-expanded="${open}" aria-label="${label}，${day}"${open ? ' aria-controls="note-' + r.day + '"' : ''}>${label}</button></td></tr>${open ? `<tr class="note" id="note-${r.day}"><td colspan="8">${tidy(r.note)}${session.reasons[r.day] ? `<br>你当时写：${esc(session.reasons[r.day])}` : ''}${link}${closingSlip(ctx.scene, r, h[r.day - 2])}</td></tr>` : ''}`;
      }).join('')}</tbody></table></div>`;
  }
  // 打烊后的十店和车场，回单页与期末对单共用。打烊图只写剩几件、缺几件，不再拿计划比
  const evening = all => Object.entries(all).map(([name, s], i) => ({name, stock: s.晚存, plan: TAPES.chain.plan[i], coming: s.采购在途 + s.调拨在途, miss: s.需求 - s.销量}));
  const town = (all, action, narrow, late) => Plates.town({narrow, late, phase: 'dusk', route: /^(.)→(.)/.exec(action)?.slice(1), stores: evening(all)});
  // 逐店一根条：实色是卖出，斜纹是没买到，每 8 件一道刻线
  const bars = all => { const list = Object.entries(all), top = Math.max(...list.map(([, s]) => s.需求), 8); return `<ol class="tally" style="--top:${top}">${list.map(([n, s]) => { const miss = s.需求 - s.销量; return `<li><b>${n}</b><span class="track" aria-hidden="true"><i style="--n:${s.销量}"></i>${miss ? `<i class="miss" style="--n:${miss}"></i>` : ''}</span><span class="say">卖 ${s.销量}${miss ? `<em>缺 ${miss}</em>` : s.晚存 ? `<small>剩 ${s.晚存}</small>` : '<small>卖光</small>'}</span></li>`; }).join('')}</ol>`; };
  const spots = row => [1, 2].map(n => { const c = row.逐车.find(c => c.车位 === n); return c ? {name: c.车号, age: c.在库日, work: c.工日, ask: c.挂价, bid: c.买方上限, sold: c.回款, state: c.状态 === '零售' ? '卖出' : '退出'} : null; });
  const yard = (row, narrow) => Plates.yard({narrow, phase: 'dusk', offer: null, gate: row.来车 ? `${row.决定 === '买入' ? '收下了' : '没有收'} ${row.来车}` : undefined,
    bays: spots(row)});
  return {end, ledger, stores, bars, doc, town, yard};
})();
