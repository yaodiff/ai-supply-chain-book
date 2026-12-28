// 酸奶店回单同一起点推演与日账三本账交互对照。
// 只读已签日的原生数据（r、ctx.before 晨报、ctx.state.history 的 delta/aiDelta/baseDelta），不预跑未来，不修改引擎与 SCExplain。
const Comparison = globalThis.Comparison = (() => {
  "use strict";
  const {esc, tidy, int, signed, r2, tone} = Fmt;
  const BOX = 6, LEAD = 2, COST = 36, INITIAL = 1048;
  const nums = s => (String(s ?? '').match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const factVal = (state, label) => {
    const f = state?.facts?.find(x => x.label === label);
    return f ? nums(f.value)[0] : null;
  };
  const boxesText = n => n ? `${n} 箱` : '不订';
  const bottlesText = n => `${n * BOX} 瓶`;
  const pathText = path => {
    const rounded = path.map(r2);
    return new Set(rounded).size === 1 ? `每天 ${rounded[0]} 瓶` : `今明后天各 ${rounded.join(' / ')} 瓶`;
  };
  const relText = (diff, label = '') => {
    if (diff === 0) return label ? `与${label}持平` : '与你持平';
    return diff > 0
      ? (label ? `比${label}多 ${int(diff)} 元` : `你领先 ${int(diff)} 元`)
      : (label ? `比${label}少 ${int(Math.abs(diff))} 元` : `你落后 ${int(Math.abs(diff))} 元`);
  };

  // 保存当前上下文以便就地局部重绘，不触发整页重载
  let receiptState = null;
  let ledgerState = null;
  const dayListeners = new Set();

  function notifyDayChange(ctx, day) {
    for (const fn of dayListeners) {
      try { fn({ctx, day, row: ctx.state.history[day - 1]}); } catch { /* 隔离外部挂接错误 */ }
    }
  }

  // ── 一、回单：同一起点库存推演（方案 A · 横向同尺） ──
  function describeOrder(r, p, arriveDay, morningStock, nextArrive, who) {
    const rawNeedBoxes = p.gap > 0 ? Math.ceil(p.gap / BOX) : 0;
    const capped = rawNeedBoxes > r.cap;
    const leftoverAfterOrder = p.boxes * BOX - p.gap;
    const estToday = r2(p.path[0]), estTomorrow = r2(p.path[1]), estArrive = r2(p.path[2]);
    const avail = r2(p.available), gap = r2(p.gap);
    const naiveAfter2 = Math.max(0, Math.max(0, (morningStock ?? 0) - p.path[0]) + (nextArrive ?? 0) - p.path[1]);
    const expireLoss = morningStock != null ? Math.max(0, naiveAfter2 - p.available) : 0;
    const expireNote = expireLoss > 0.05 ? `（另扣到货前过期约 ${r2(expireLoss)} 瓶）` : '';

    const shortRule = p.gap <= 0
      ? `余瓶够卖，缺口 0 瓶 → 不订`
      : capped
        ? `缺口 ${gap} 瓶，本需 ${rawNeedBoxes} 箱，受可用款上限订 ${p.boxes} 箱（${p.boxes * BOX} 瓶）`
        : p.boxes === 1
          ? `缺口 ${gap} 瓶，按每箱 ${BOX} 瓶向上补整 1 箱（${BOX} 瓶）`
          : `缺口 ${gap} 瓶，1 箱（${BOX} 瓶）不够，按每箱 ${BOX} 瓶向上补整 ${p.boxes} 箱（${p.boxes * BOX} 瓶）`;

    const detail = morningStock != null
      ? `<b>${who}推演（看你今早这本账）</b>：今早现货 ${morningStock} 瓶${nextArrive ? `，明早到货 ${nextArrive} 瓶` : ''}；先扣今明两天估售（${estToday}、${estTomorrow} 瓶）${expireNote}，到第 ${arriveDay} 天开门预计余 <b>${avail} 瓶</b>。当日估售 ${estArrive} 瓶，${p.gap > 0 ? `还缺 <b>${gap} 瓶</b>；${capped ? (p.boxes ? `本需 ${rawNeedBoxes} 箱，受今日可用款限额（最多 ${r.cap} 箱）仅订 <b>${p.boxes} 箱（${p.boxes * BOX} 瓶）</b>` : `本需 ${rawNeedBoxes} 箱，受今日可用款限额（最多 0 箱）只能<b>不订（0 箱）</b>`) : `供应商每箱 ${BOX} 瓶不拆箱，向上订 <b>${p.boxes} 箱（${p.boxes * BOX} 瓶）</b>${leftoverAfterOrder > 0.01 ? `，补齐后多出 ${r2(leftoverAfterOrder)} 瓶` : ''}`}。` : '余瓶够卖，无需补货，<b>不订（0 箱）</b>。'}`
      : `<b>${who}推演</b>：按${pathText(p.path)}估，第 ${arriveDay} 天开门预计余 <b>${avail} 瓶</b>，缺口 <b>${gap} 瓶</b>，${shortRule}。`;

    return {shortRule, detail, rawNeedBoxes, capped};
  }

  function orderClause(name, p, cap, bothZeroAvail) {
    const est = r2(p.path[2]), avail = r2(p.available), gap = r2(p.gap);
    const raw = p.gap > 0 ? Math.ceil(p.gap / BOX) : 0;
    const capped = raw > cap;
    if (p.gap <= 0) {
      return `${name}到货日预计卖 ${est} 瓶，剩下的 ${avail} 瓶够卖，<b>不订（0 箱）</b>`;
    }
    const calc = bothZeroAvail
      ? `预计卖 <b>${est} 瓶</b>`
      : p.available <= 0
        ? `到货日预计卖 ${est} 瓶，没有余货，缺 <b>${gap} 瓶</b>`
        : `到货日预计卖 ${est} 瓶，扣掉余货 ${avail} 瓶，还缺 <b>${gap} 瓶</b>`;
    const rounded = capped
      ? (p.boxes ? `本需 ${raw} 箱，受限额订 <b>${p.boxes} 箱（${bottlesText(p.boxes)}）</b>` : `本需 ${raw} 箱，受限额只能<b>不订（0 箱）</b>`)
      : `订 <b>${p.boxes} 箱（${bottlesText(p.boxes)}）</b>`;
    return `${name}${calc}，${rounded}`;
  }

  function diffSummary(r, b, arriveDay) {
    const base = r.baseline, ai = r.forecast, baseName = tidy(b.baseName), aiName = tidy(b.modelName);
    const bothZeroAvail = base.available <= 0 && ai.available <= 0;
    const bothZeroGap = base.gap <= 0 && ai.gap <= 0;
    const baseCapped = base.gap > 0 && Math.ceil(base.gap / BOX) > r.cap;
    const aiCapped = ai.gap > 0 && Math.ceil(ai.gap / BOX) > r.cap;
    const anyCapped = baseCapped || aiCapped;

    const ruleLead = bothZeroGap
      ? `两种算法都预计第 ${arriveDay} 天到货前的余货够卖`
      : bothZeroAvail
        ? `两种算法都预计到货前会卖完。按第 ${arriveDay} 天的预计销量补货，每箱 ${BOX} 瓶，不足一箱也要订整箱${anyCapped ? `，今天最多订 ${r.cap} 箱` : ''}`
        : `先从第 ${arriveDay} 天的预计销量里扣掉余货。每箱 ${BOX} 瓶，不足一箱也要订整箱${anyCapped ? `，今天最多订 ${r.cap} 箱` : ''}`;

    if (base.boxes === ai.boxes) {
      const sameWhat = base.boxes ? `${base.boxes} 箱（${bottlesText(base.boxes)}）` : '不订（0 箱）';
      const sameTag = base.boxes ? ` ${base.boxes} 箱` : '不订';
      if (bothZeroGap) {
        if (r.boxes === 0) return `<b>今天都不订</b>：${ruleLead}，你与两种办法均不订（0 箱）。`;
        return `<b>你与两种办法相差 ${r.boxes} 箱</b>：${ruleLead}，均建议不订（0 箱）；你实签 <b>${boxesText(r.boxes)}（${bottlesText(r.boxes)}）</b>。`;
      }
      const pair = `${orderClause(baseName, base, r.cap, bothZeroAvail)}；${orderClause(aiName, ai, r.cap, bothZeroAvail)}`;
      if (r.boxes === base.boxes) {
        return `<b>三方同为${sameTag}</b>：${ruleLead}。${pair}，与你实签一致。`;
      }
      const gapB = r.boxes - base.boxes;
      return `<b>你与两种办法相差 ${Math.abs(gapB)} 箱</b>：${ruleLead}。${pair}，都落在 <b>${sameWhat}</b>；你实签 <b>${boxesText(r.boxes)}</b>（${gapB > 0 ? `多 ${gapB * BOX}` : `少 ${Math.abs(gapB) * BOX}`} 瓶）。`;
    }

    const moreIsBase = base.boxes > ai.boxes;
    const hi = moreIsBase ? {n: baseName, p: base} : {n: aiName, p: ai};
    const lo = moreIsBase ? {n: aiName, p: ai} : {n: baseName, p: base};
    const diffBoxes = hi.p.boxes - lo.p.boxes;
    return `<b class="cmp-why-question">为什么两种办法差 ${diffBoxes} 箱？</b>${ruleLead}。
      <span class="cmp-why-line">${orderClause(hi.n, hi.p, r.cap, bothZeroAvail)}。</span>
      <span class="cmp-why-line">${orderClause(lo.n, lo.p, r.cap, bothZeroAvail)}。</span>`;
  }

  function buildReceiptHTML(r, b, activeParty) {
    const baseName = tidy(b.baseName), aiName = tidy(b.modelName);
    const arriveDay = r.day + LEAD;
    const late = arriveDay > 30;
    const morningStock = factVal(b, '晨间现货');
    const nextArrive = factVal(b, '明早到货');
    const base = r.baseline, ai = r.forecast;

    // 计算统一横向标尺上限（以 6 瓶整箱为步进，避免大额手签压扁模型刻度）
    const baseSpan = Math.max(base.available + base.boxes * BOX, base.path[2], base.available + base.gap);
    const aiSpan = Math.max(ai.available + ai.boxes * BOX, ai.path[2], ai.available + ai.gap);
    const modelMax = Math.max(12, Math.ceil(Math.max(baseSpan, aiSpan, 1) / BOX) * BOX);
    const meBottles = r.boxes * BOX;
    const meOverflow = meBottles > modelMax * 2;
    const scaleMax = meOverflow ? modelMax : Math.max(modelMax, Math.ceil(meBottles / BOX) * BOX);
    const pct = v => Math.max(0, Math.min(100, v / scaleMax * 100));

    // 稀疏刻度（最多 4 个标号，保证 320px 宽也绝不拥挤碰撞）
    const totalBoxes = Math.round(scaleMax / BOX);
    const stepBox = totalBoxes <= 3 ? 1 : totalBoxes <= 6 ? 2 : Math.ceil(totalBoxes / 3);
    const scaleTicks = [0];
    for (let bx = stepBox; bx < totalBoxes; bx += stepBox) scaleTicks.push(bx * BOX);
    if (scaleTicks.at(-1) !== scaleMax) scaleTicks.push(scaleMax);
    const gridLines = Array.from({length: Math.max(0, totalBoxes - 1)}, (_, i) =>
      `<i class="cmp-gridline" style="left:${((i + 1) / totalBoxes * 100).toFixed(2)}%" aria-hidden="true"></i>`
    ).join('');

    const modelRow = (party, name, p, markCls, crateCls) => {
      const info = describeOrder(r, p, arriveDay, morningStock, nextArrive, name);
      const availW = pct(p.available);
      const gapW = pct(p.gap);
      const demandX = pct(p.path[2]);
      const crateStart = pct(p.available);
      const crateUnitW = pct(BOX);
      const crates = p.boxes > 0
        ? Array.from({length: p.boxes}, (_, i) => {
            const left = crateStart + i * crateUnitW;
            const w = Math.min(crateUnitW, Math.max(0, 100 - left));
            return w > 0.5 ? `<i class="cmp-crate ${crateCls}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%"></i>` : '';
          }).join('')
        : '';
      const active = activeParty === party;
      return `<button type="button" class="cmp-vrow${active ? ' is-active' : ''}" data-cmp-party="${party}" aria-pressed="${active}">
        <span class="cmp-vtop">
          <span class="cmp-vwho"><i class="cmp-mark ${markCls}" aria-hidden="true"></i><span>${name}</span></span>
          <span class="cmp-vbox"><b>${boxesText(p.boxes)}</b><small>${p.boxes ? `补 ${bottlesText(p.boxes)}` : '0 瓶'}</small></span>
        </span>
        <span class="cmp-vruler" aria-hidden="true">
          ${gridLines}
          ${p.available > 0 ? `<i class="cmp-seg-avail" style="left:0;width:${availW.toFixed(2)}%"></i>` : ''}
          ${p.gap > 0 ? `<i class="cmp-seg-gap" style="left:${availW.toFixed(2)}%;width:${Math.min(gapW, 100 - availW).toFixed(2)}%"></i>` : ''}
          ${p.path[2] > 0 ? `<i class="cmp-demand-mark" style="left:${demandX.toFixed(2)}%"></i>` : ''}
        </span>
        <span class="cmp-vcrates" aria-hidden="true">
          ${crates}
        </span>
        <span class="cmp-vmeta">
          <span>预计卖出 ${pathText(p.path)}</span>
          <span>到货前余 <b>${r2(p.available)} 瓶</b></span>
          <span class="${p.gap > 0 ? 'neg' : ''}">缺口 <b>${r2(p.gap)} 瓶</b></span>
          ${info.capped ? `<span class="neg">受限额最多 <b>${r.cap} 箱</b></span>` : ''}
        </span>
      </button>`;
    };

    const meCrates = r.boxes > 0
      ? (meOverflow
          ? `<i class="cmp-seg-me is-over" style="left:0;width:100%"></i>`
          : Array.from({length: r.boxes}, (_, i) =>
              `<i class="cmp-seg-me" style="left:${(i * pct(BOX)).toFixed(2)}%;width:${pct(BOX).toFixed(2)}%"></i>`
            ).join(''))
      : '';
    const meActive = activeParty === 'me';
    const meRow = `<button type="button" class="cmp-vrow${meActive ? ' is-active' : ''}" data-cmp-party="me" aria-pressed="${meActive}">
      <span class="cmp-vtop">
        <span class="cmp-vwho"><i class="cmp-mark is-me" aria-hidden="true"></i><span>你（实签）</span></span>
        <span class="cmp-vbox"><b>${boxesText(r.boxes)}</b><small>${bottlesText(r.boxes)}</small></span>
      </span>
      <span class="cmp-vruler cmp-vruler-me" aria-hidden="true">
        ${gridLines}
        ${meCrates}
      </span>
      <span class="cmp-vmeta">
        <span>${r.boxes ? `第 ${arriveDay} 天早上到 <b>${bottlesText(r.boxes)}</b>${late ? '（本局已打烊）' : ''}` : '今天没有新货上路'}</span>
        ${meOverflow ? `<span>超出 ${scaleMax} 瓶标尺</span>` : `<span>${r.boxes ? `${r.boxes} 箱 × ${BOX} 瓶` : '0 箱'}</span>`}
      </span>
    </button>`;

    let explainHtml = '';
    if (activeParty === 'me') {
      const vsBase = r.boxes === base.boxes ? `与${baseName}同为 ${boxesText(r.boxes)}` : `比${baseName}${r.boxes > base.boxes ? '多' : '少'} ${Math.abs(r.boxes - base.boxes)} 箱（${Math.abs(r.boxes - base.boxes) * BOX} 瓶）`;
      const vsAi = r.boxes === ai.boxes ? `与${aiName}同为 ${boxesText(r.boxes)}` : `比${aiName}${r.boxes > ai.boxes ? '多' : '少'} ${Math.abs(r.boxes - ai.boxes)} 箱（${Math.abs(r.boxes - ai.boxes) * BOX} 瓶）`;
      explainHtml = `<b>你（实签）</b>：今天签了 <b>${boxesText(r.boxes)}（${bottlesText(r.boxes)}）</b>，应付货款 ${int(r.boxes * COST)} 元${r.boxes ? `，第 ${arriveDay} 天早上到货` : ''}。${vsBase}，${vsAi}。两种办法都按你今早的库存试算。`;
    } else if (activeParty === 'base') {
      explainHtml = describeOrder(r, base, arriveDay, morningStock, nextArrive, baseName).detail;
    } else if (activeParty === 'ai') {
      explainHtml = describeOrder(r, ai, arriveDay, morningStock, nextArrive, aiName).detail;
    } else {
      explainHtml = diffSummary(r, b, arriveDay);
    }

    const scaleHeader = `<div class="cmp-scale-bar" aria-hidden="true">
      <div class="cmp-scale-ticks">${scaleTicks.map((v, idx) => {
        const align = idx === 0 ? ' is-start' : idx === scaleTicks.length - 1 ? ' is-end' : '';
        const left = (v / scaleMax * 100).toFixed(2);
        const label = idx === scaleTicks.length - 1 ? `${v} 瓶` : String(v);
        return `<span class="cmp-st${align}" style="left:${left}%">${label}</span>`;
      }).join('')}</div>
    </div>`;

    return `<p class="fine tight"><b>用你今早的库存试算。</b>这里看两种办法会建议你订几箱。下方日账里，它们从第一天起各自进货。</p>
      <div class="cmp-votes" data-cmp-votes>
        <div class="cmp-brief">
          ${morningStock != null ? `<span>今早现货 <b>${morningStock} 瓶</b></span>` : ''}
          ${nextArrive != null ? `<span>明早到货 <b>${nextArrive} 瓶</b></span>` : ''}
          <span>后天（第 ${arriveDay} 天）早上到 · 每箱 <b>${BOX} 瓶</b>，不拆箱</span>
        </div>
        <div class="cmp-legend" aria-hidden="true">
          <span><i class="cmp-sw-avail"></i>到货前余瓶</span>
          <span><i class="cmp-sw-gap"></i>缺口</span>
          <span><i class="cmp-sw-crate"></i>按 6 瓶补整箱</span>
        </div>
        ${scaleHeader}
        <div class="cmp-vlist" role="group" aria-label="同一起点三方订货推演，点击任一行查看逐步算式">
          ${meRow}
          ${modelRow('base', baseName, base, 'is-base', 'is-base')}
          ${modelRow('ai', aiName, ai, 'is-ai', 'is-ai')}
        </div>
        <div class="cmp-vnote" aria-live="polite">
          <p>${explainHtml}</p>
          ${activeParty ? '<button type="button" class="cmp-reset-note" data-cmp-party="">回到三方对照</button>' : '<span class="cmp-hint">点上方任意一行，看箱数怎么算。</span>'}
        </div>
      </div>`;
  }

  function receiptVotes(r, b, session) {
    if (!r || !b) return '';
    if (session && session.cmpVoteDay !== r.day) {
      session.cmpVoteDay = r.day;
      session.cmpVoteParty = '';
    }
    const activeParty = session?.cmpVoteParty || '';
    receiptState = {r, b, session};
    return buildReceiptHTML(r, b, activeParty);
  }

  // ── 二、日账：三本账独立路径交互走势 ──
  function getSelectedDay(ctx) {
    const h = ctx?.state?.history;
    if (!h?.length) return null;
    const s = ctx.session;
    if (s.cmpLen !== h.length) {
      s.cmpLen = h.length;
      s.cmpDay = h.length;
    }
    if (!Number.isInteger(s.cmpDay) || s.cmpDay < 1 || s.cmpDay > h.length) {
      s.cmpDay = h.length;
    }
    return s.cmpDay;
  }

  function buildLedgerHTML(ctx, curDay) {
    const {state} = ctx, h = state.history, n = h.length;
    const aiName = tidy(state.modelName), baseName = tidy(state.baseName);
    const idx = curDay - 1, cur = h[idx], prev = idx > 0 ? h[idx - 1] : null;
    const dMe = cur.delta - (prev ? prev.delta : 0);
    const dAi = cur.aiDelta - (prev ? prev.aiDelta : 0);
    const dBase = cur.baseDelta - (prev ? prev.baseDelta : 0);
    const vsAi = cur.delta - cur.aiDelta;
    const vsBase = cur.delta - cur.baseDelta;

    // 首次拉开日（仅基于已签日）
    const firstLead = h.find(r => r.delta > r.aiDelta)?.day;
    const firstSplitRow = h.find(r => r.delta !== r.aiDelta || r.delta !== r.baseDelta);
    const firstSplit = firstSplitRow ? firstSplitRow.day : null;

    // 全程重合判定（所有已签日数值完全相同才算全程重合）
    const sameMeAi = h.every(r => r.delta === r.aiDelta);
    const sameMeBase = h.every(r => r.delta === r.baseDelta);
    const sameAiBase = h.every(r => r.aiDelta === r.baseDelta);
    let sameNote = '';
    if (sameMeAi && sameMeBase) {
      sameNote = `三本账在已签的 ${n} 天里，每天的累计净增都相同，曲线完全重合。`;
    } else if (sameMeAi) {
      sameNote = `你和${aiName}在已签的 ${n} 天里，每天的累计净增都相同，两条曲线重合。`;
    } else if (sameMeBase) {
      sameNote = `你和${baseName}在已签的 ${n} 天里，每天的累计净增都相同，两条曲线重合。`;
    } else if (sameAiBase) {
      sameNote = `${aiName}和${baseName}在已签的 ${n} 天里，每天的累计净增都相同，两条曲线重合。`;
    }

    // 选中日当日重合提示
    const tiesToday = [];
    if (cur.delta === cur.aiDelta && cur.delta === cur.baseDelta) {
      tiesToday.push(`第 ${curDay} 天三方累计净增相同（${signed(cur.delta)} 元）`);
    } else {
      if (cur.delta === cur.aiDelta) tiesToday.push(`你与${aiName}累计持平（${signed(cur.delta)} 元）`);
      if (cur.delta === cur.baseDelta) tiesToday.push(`你与${baseName}累计持平（${signed(cur.delta)} 元）`);
      if (cur.aiDelta === cur.baseDelta) tiesToday.push(`${aiName}与${baseName}累计持平（${signed(cur.aiDelta)} 元）`);
    }

    // 坐标系（包含 0 元基准；支持单点、全零、全正、全负、跨零）
    const allVals = [0];
    for (const r of h) allVals.push(r.delta, r.aiDelta, r.baseDelta);
    let hi = Math.max(...allVals), lo = Math.min(...allVals);
    if (hi === lo) { hi = 20; lo = -20; }
    const padSpan = (hi - lo) * 0.12;
    const topV = hi > 0 ? hi + padSpan : Math.max(0, hi + padSpan * 0.5);
    const botV = lo < 0 ? lo - padSpan : Math.min(0, lo - padSpan * 0.5);
    const vSpan = topV - botV || 1;

    const W = 600, H = 188;
    const xOf = d => d / n * W;
    const yOf = v => (topV - v) / vSpan * H;
    const f = v => v.toFixed(2);
    const yZero = yOf(0);
    const yHi = yOf(hi), yLo = yOf(lo);

    const pathOf = key => `M0 ${f(yZero)}` + h.map(r => `L${f(xOf(r.day))} ${f(yOf(r[key]))}`).join('');
    const cx = xOf(curDay);
    const cxPct = curDay / n * 100;

    // 选中日三方圆点/菱形叠层（不改变横轴日期）
    const rawPts = [
      {id: 'me', cls: 'is-me', val: cur.delta, yPct: yOf(cur.delta) / H * 100},
      {id: 'ai', cls: 'is-ai', val: cur.aiDelta, yPct: yOf(cur.aiDelta) / H * 100},
      {id: 'base', cls: 'is-base', val: cur.baseDelta, yPct: yOf(cur.baseDelta) / H * 100}
    ];
    // 重合时画成同心标记。点的横坐标必须和日期相同，尤其在窄屏上。
    const curDots = rawPts.map(pt =>
      `<span class="cmp-dot ${pt.cls}" style="left:${cxPct.toFixed(2)}%;top:${pt.yPct.toFixed(2)}%" aria-hidden="true"></span>`
    ).join('');

    // 刻度按钮（稀疏且在 320px 窄屏上任意天数都零碰撞；支持单点 n=1）
    const ticks = n === 1 ? [1]
      : n === 2 ? [1, 2]
      : n === 3 ? [1, 2, 3]
      : n <= 10 ? [1, Math.floor(n / 2), n]
      : [1, Math.round(n / 3), Math.round(n * 2 / 3), n];
    const uniqTicks = [...new Set(ticks)].sort((a, b) => a - b);

    // Y 轴参考读数（置左内侧，避开零线重叠）
    const yLabels = [];
    if (hi > 0 && Math.abs(yHi - yZero) > 22) yLabels.push({y: yHi, text: `${signed(hi)} 元`, cls: ''});
    yLabels.push({y: yZero, text: '0 元', cls: 'is-zero'});
    if (lo < 0 && Math.abs(yLo - yZero) > 22) yLabels.push({y: yLo, text: `${signed(lo)} 元`, cls: 'neg'});

    const ariaNow = `第 ${curDay} 天，你签${cur.action}，累计净增 ${signed(cur.delta)} 元（当日 ${signed(dMe)} 元）；${aiName}累计 ${signed(cur.aiDelta)} 元（当日 ${signed(dAi)} 元，${relText(vsAi)}）；${baseName}累计 ${signed(cur.baseDelta)} 元（当日 ${signed(dBase)} 元，${relText(vsBase)}）`;

    return `<figure class="cmp-trend" data-cmp-trend>
      <div class="cmp-thead">
        <div class="cmp-ttitle">
          <figcaption>三家店的累计净增</figcaption>
          <span class="cmp-scope">各按自己的库存下单</span>
        </div>
        <div class="cmp-tctrl" role="group" aria-label="按已签日切换查看">
          <button type="button" class="cmp-step" data-cmp-step="-1"${curDay <= 1 ? ' disabled' : ''}>‹ 前一天</button>
          <span class="cmp-day-pill">第 <b>${curDay}</b> / ${n} 天</span>
          <button type="button" class="cmp-step" data-cmp-step="1"${curDay >= n ? ' disabled' : ''}>后一天 ›</button>
          ${firstSplit && n > 1 ? `<span class="cmp-jumps">
            <button type="button" class="cmp-jump" data-cmp-day="${firstSplit}" aria-pressed="${curDay === firstSplit}">首次拉开 · 第 ${firstSplit} 天</button>
            ${firstLead && firstLead !== firstSplit ? `<button type="button" class="cmp-jump" data-cmp-day="${firstLead}" aria-pressed="${curDay === firstLead}">首次领先 AI · 第 ${firstLead} 天</button>` : ''}
          </span>` : ''}
        </div>
      </div>

      <div class="cmp-readout" aria-live="polite">
        <div class="cmp-rcell">
          <div class="cmp-rhead"><i class="cmp-swatch is-me" aria-hidden="true"></i><i class="cmp-mark is-me" aria-hidden="true"></i><span>你的店</span></div>
          <div class="cmp-rnums">
            <span class="cmp-rcum"><small>累计</small><b class="${tone(cur.delta)}">${signed(cur.delta)} 元</b></span>
            <span class="cmp-rday"><small>当日</small><em class="${tone(dMe)}">${signed(dMe)} 元</em></span>
          </div>
          <div class="cmp-rrel">当天${esc(cur.action)}</div>
        </div>
        <div class="cmp-rcell">
          <div class="cmp-rhead"><i class="cmp-swatch is-ai" aria-hidden="true"></i><i class="cmp-mark is-ai" aria-hidden="true"></i><span>${aiName}（AI）</span></div>
          <div class="cmp-rnums">
            <span class="cmp-rcum"><small>累计</small><b class="${tone(cur.aiDelta)}">${signed(cur.aiDelta)} 元</b></span>
            <span class="cmp-rday"><small>当日</small><em class="${tone(dAi)}">${signed(dAi)} 元</em></span>
          </div>
          <div class="cmp-rrel ${tone(vsAi)}">${relText(vsAi)}</div>
        </div>
        <div class="cmp-rcell">
          <div class="cmp-rhead"><i class="cmp-swatch is-base" aria-hidden="true"></i><i class="cmp-mark is-base" aria-hidden="true"></i><span>${baseName}</span></div>
          <div class="cmp-rnums">
            <span class="cmp-rcum"><small>累计</small><b class="${tone(cur.baseDelta)}">${signed(cur.baseDelta)} 元</b></span>
            <span class="cmp-rday"><small>当日</small><em class="${tone(dBase)}">${signed(dBase)} 元</em></span>
          </div>
          <div class="cmp-rrel ${tone(vsBase)}">${relText(vsBase)}</div>
        </div>
      </div>

      <div class="cmp-day-slot" data-cmp-day-slot data-scene="shop" data-day="${curDay}" data-total="${n}"></div>

      <div class="cmp-plot-wrap">
        <div class="cmp-ycol" aria-hidden="true">${yLabels.map(lb =>
          `<span class="cmp-ylab ${lb.cls}" style="top:${(lb.y / H * 100).toFixed(2)}%">${lb.text}</span>`
        ).join('')}</div>
        <div class="cmp-plot" data-cmp-plot="${n}" tabindex="0" role="slider"
          aria-label="已签日三本账累计净增，左右方向键或点选切换日期"
          aria-valuemin="1" aria-valuemax="${n}" aria-valuenow="${curDay}" aria-valuetext="${esc(ariaNow)}">
          <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="cmp-svg" aria-hidden="true">
            ${hi > 0 ? `<line x1="0" y1="${f(yHi)}" x2="${W}" y2="${f(yHi)}" class="cmp-grid"/>` : ''}
            ${lo < 0 ? `<line x1="0" y1="${f(yLo)}" x2="${W}" y2="${f(yLo)}" class="cmp-grid"/>` : ''}
            <line x1="0" y1="${f(yZero)}" x2="${W}" y2="${f(yZero)}" class="cmp-zero"/>
            <line x1="${f(cx)}" y1="0" x2="${f(cx)}" y2="${H}" class="cmp-cursor"/>
            <path class="cmp-line-me" d="${pathOf('delta')}"/>
            <path class="cmp-line-ai" d="${pathOf('aiDelta')}"/>
            <path class="cmp-line-base" d="${pathOf('baseDelta')}"/>
          </svg>
          <div class="cmp-overlay" aria-hidden="true">
            <span class="cmp-origin-dot" style="left:0%;top:${(yZero / H * 100).toFixed(2)}%"></span>
            ${curDots}
          </div>
        </div>
      </div>

      <div class="cmp-axis" role="group" aria-label="已签日刻度">
        <span class="cmp-tick-origin">开局 0</span>
        <div class="cmp-ticks">${uniqTicks.map((t, i) => {
          const left = (t / n * 100).toFixed(2);
          const edge = i === uniqTicks.length - 1 ? ' is-end' : (t / n < 0.14 ? ' is-start' : '');
          return `<button type="button" class="cmp-tick${edge}" data-cmp-day="${t}" aria-pressed="${t === curDay}" style="left:${left}%">第 ${t} 天</button>`;
        }).join('')}</div>
      </div>

      ${sameNote ? `<p class="cmp-tie-note">${sameNote}</p>` : tiesToday.length ? `<p class="cmp-tie-note">当日重合：${tiesToday.join('；')}。</p>` : ''}
      <button type="button" data-cmp-detail="${curDay}" class="quiet cmp-detail" aria-controls="ledger-body">查看第 ${curDay} 天的明细</button>
      <p class="cmp-foot">三家店开局都有 ${int(INITIAL)} 元净资产，之后各按自己的库存和销量下单。点图或按左右方向键查看某一天。</p>
    </figure>`;
  }

  function ledgerTrend(ctx) {
    const h = ctx?.state?.history;
    if (!h?.length) return '';
    const day = getSelectedDay(ctx);
    ledgerState = {ctx};
    const html = buildLedgerHTML(ctx, day);
    queueMicrotask(() => notifyDayChange(ctx, day));
    return html;
  }

  function rerenderReceipt(party, focusSel) {
    if (!receiptState) return;
    const {r, b, session} = receiptState;
    if (session) session.cmpVoteParty = party;
    const oldEl = document.querySelector('[data-cmp-votes]');
    if (!oldEl) return;
    const sec = oldEl.parentElement;
    // 只替换 cmp-votes 与它紧前方的口径段
    const prevP = oldEl.previousElementSibling;
    const wrap = document.createElement('div');
    wrap.innerHTML = buildReceiptHTML(r, b, party);
    if (prevP && prevP.matches('p.fine.tight')) prevP.remove();
    oldEl.replaceWith(...wrap.childNodes);
    if (focusSel) sec.querySelector(focusSel)?.focus({preventScroll: true});
  }

  function rerenderLedger(day, focusTarget) {
    if (!ledgerState) return;
    const {ctx} = ledgerState, n = ctx.state.history.length;
    const nextDay = Math.min(n, Math.max(1, day));
    ctx.session.cmpDay = nextDay;
    const oldEl = document.querySelector('[data-cmp-trend]');
    if (!oldEl) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = buildLedgerHTML(ctx, nextDay);
    const nextEl = wrap.firstElementChild;
    oldEl.replaceWith(nextEl);
    notifyDayChange(ctx, nextDay);
    if (focusTarget) {
      let el = nextEl.querySelector(focusTarget);
      if (el?.disabled) {
        el = nextEl.querySelector('[data-cmp-step]:not(:disabled)') || nextEl.querySelector('[data-cmp-plot]');
      }
      el?.focus({preventScroll: true});
    }
  }

  // ── 事件委托（仅作用于 .cmp-votes 和 .cmp-trend） ──
  document.addEventListener('click', e => {
    const partyBtn = e.target.closest('[data-cmp-party]');
    if (partyBtn && partyBtn.closest('[data-cmp-votes]')) {
      const next = partyBtn.dataset.cmpParty;
      const cur = receiptState?.session?.cmpVoteParty || '';
      const target = next && next === cur ? '' : next;
      const focusSel = target ? `[data-cmp-party="${target}"]` : '[data-cmp-party="me"]';
      rerenderReceipt(target, next ? `[data-cmp-party="${next}"]` : focusSel);
      return;
    }

    const stepBtn = e.target.closest('[data-cmp-step]');
    if (stepBtn && stepBtn.closest('[data-cmp-trend]') && !stepBtn.disabled && ledgerState) {
      const cur = getSelectedDay(ledgerState.ctx);
      const delta = Number(stepBtn.dataset.cmpStep);
      rerenderLedger(cur + delta, `[data-cmp-step="${delta}"]`);
      return;
    }

    const dayBtn = e.target.closest('[data-cmp-day]');
    if (dayBtn && dayBtn.closest('[data-cmp-trend]') && ledgerState) {
      const d = Number(dayBtn.dataset.cmpDay);
      const isJump = dayBtn.classList.contains('cmp-jump');
      rerenderLedger(d, isJump ? `.cmp-jump[data-cmp-day="${d}"]` : `.cmp-tick[data-cmp-day="${d}"]`);
      return;
    }

    const plot = e.target.closest('[data-cmp-plot]');
    if (plot && ledgerState) {
      const n = Number(plot.dataset.cmpPlot);
      const rect = plot.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 1;
      const day = n <= 1 ? 1 : Math.min(n, Math.max(1, Math.round(ratio * n)));
      rerenderLedger(day, '[data-cmp-plot]');
    }
  });

  document.addEventListener('keydown', e => {
    const plot = e.target.closest?.('[data-cmp-plot]');
    if (!plot || !ledgerState) return;
    const n = Number(plot.dataset.cmpPlot);
    const cur = getSelectedDay(ledgerState.ctx);
    let next = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = cur - 1;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = cur + 1;
    else if (e.key === 'Home') next = 1;
    else if (e.key === 'End') next = n;
    else if (e.key === 'PageDown') next = cur - 5;
    else if (e.key === 'PageUp') next = cur + 5;
    if (next == null) return;
    e.preventDefault();
    rerenderLedger(next, '[data-cmp-plot]');
  });

  return {
    receiptVotes,
    ledgerTrend,
    getSelectedDay,
    onDayChange(fn) { dayListeners.add(fn); return () => dayListeners.delete(fn); }
  };
})();
