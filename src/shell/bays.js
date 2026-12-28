// 车场签单区（bays 分区）。仅作用于车场签前页（ask.lot），只读已揭晓历史与当晨事实，不读建议或未来。
const Bays = globalThis.Bays = (() => {
  "use strict";
  const {esc, tidy, int} = Fmt;
  const amt = n => `<span class="bays-amt">${int(n)} 元</span>`;
  const unit = (n, u) => `<span class="bays-amt">${n} ${u}</span>`;

  // 解析某车过往挂牌与报价记录（仅来自 state.history 已结账日子）
  function carHistory(history, name) {
    const past = history.flatMap(h => h.row.逐车).filter(c => c.车号 === name && c.挂价);
    const bids = past.filter(c => c.买方上限 != null);
    return {past, bids};
  }

  // 沿用原有折线+散点样式绘制过往挂价与报价；挂牌不足 4 天或无报价时不画空图
  function sparkline(car, past, bids) {
    if (!bids.length || past.length < 4) return '';
    const W = 260, H = 72;
    const all = past.map(c => c.挂价).concat(bids.map(c => c.买方上限));
    const hi = Math.max(...all), lo = Math.min(...all), span = hi - lo;
    const x = i => 6 + i / Math.max(1, past.length - 1) * (W - 12);
    const y = v => span ? 8 + (hi - v) / span * 56 : H / 2;
    const path = past.map((c, i) => (i ? `H${x(i).toFixed(1)}V` : `M${x(i).toFixed(1)} `) + y(c.挂价).toFixed(1)).join('');
    const dots = past.map((c, i) => c.买方上限 != null
      ? `<circle cx="${x(i).toFixed(1)}" cy="${y(c.买方上限).toFixed(1)}" r="3.4"/>` : '').join('');
    return `<div class="bays-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(car.name)} 挂牌 ${past.length} 天，挂价从 ${int(past[0].挂价)} 元到 ${int(car.ask)} 元，历史报价 ${bids.length} 次，最近 ${int(car.bid)} 元"><path class="ask" d="${path}"/>${dots}</svg><p class="ends"><span>挂牌第 1 天</span><span>第 ${past.length} 天</span></p></div>`;
  }

  function bayCard(slot, car, history) {
    if (!car) {
      return `<article class="bays-slot is-empty" data-bay="${slot}"><div class="bays-slot-head"><span class="bays-slot-id"><i class="bays-no" aria-hidden="true">${slot}</i><b>${slot} 号位</b></span><span class="bays-tag">空位</span></div><p class="bays-meta">暂无在库车辆，按先空先用接车。</p></article>`;
    }
    const holdReserve = Math.max(0, 61 - car.age) * 45;
    const pct = Math.min(100, car.age / 60 * 100).toFixed(1);
    const warn = car.age > 45;
    let statusLine = '', chartHtml = '';
    if (car.work < 2) {
      statusLine = `整备 <b>${unit(car.work + '/2', '工日')}</b> · 完工次日挂牌`;
    } else {
      const {past, bids} = carHistory(history, car.name);
      const lastAsk = car.ask ? `昨挂 <b>${amt(car.ask)}</b>` : '完工今日首次挂牌';
      const bidText = bids.length
        ? `历史报价 <b>${unit(bids.length, '次')}</b>，<span class="bays-amt">最近 <b>${int(car.bid)} 元</b></span>`
        : '暂无报价';
      statusLine = `${lastAsk} · ${bidText}`;
      chartHtml = sparkline(car, past, bids);
    }
    return `<article class="bays-slot" data-bay="${slot}">
      <div class="bays-slot-head"><span class="bays-slot-id"><i class="bays-no" aria-hidden="true">${slot}</i><b>${esc(car.name)}</b></span><span class="bays-tag">在库 ${unit(car.age, '天')} · 旧车预留 ${amt(holdReserve)}</span></div>
      <div class="bays-prog" aria-hidden="true"><i class="${warn ? 'is-warn' : ''}" style="width:${pct}%"></i></div>
      <p class="bays-meta">${statusLine}</p>${chartHtml}</article>`;
  }

  function formatNote(c, meta) {
    const id = c.id;
    if (id === 'buy-next' || id === 'pass-next') {
      const left = id === 'buy-next' ? meta.afterBuy : meta.available;
      return `<span class="bays-opt-line">可用 <b>${amt(left)}</b></span>`;
    }
    const lines = String(c.note || '').split('，').filter(Boolean).map(seg => {
      const m = /^(\d)号位挂(\d+)元$/.exec(seg);
      return `<span class="bays-opt-line">${m ? `${m[1]} 号位挂 <b>${amt(Number(m[2]))}</b>` : esc(tidy(seg))}</span>`;
    });
    if (id.startsWith('buy-')) {
      lines.push(`<span class="bays-opt-line"><span class="bays-amt">付 ${int(meta.payNow)} 元</span> + <span class="bays-amt">留 ${int(meta.newReserve)} 元</span></span>`);
    } else if (id.startsWith('pass-')) {
      lines.push('<span class="bays-opt-line">今日不收车</span>');
    }
    return lines.join('');
  }

  function analyze(ctx, {cars, offer, fact, nums}) {
    const {state} = ctx;
    const cash = state.player.cash;
    const cashFact = fact(state, '可用现金');
    const available = nums(cashFact.value)[0] ?? cash;
    const oldReserve = nums(cashFact.note)[0] ?? Math.max(0, cash - available);
    const bayFact = fact(state, '晨间空位');
    const freeCount = nums(bayFact.value)[0] ?? cars.filter(c => !c).length;
    const waitWork = nums(bayFact.note)[0] ?? cars.filter(Boolean).reduce((n, c) => n + Math.max(0, 2 - c.work), 0);
    const src = fact(state, '今日车源');
    const need = offer ? (nums(src.note.split('需')[1])[0] ?? offer.price + offer.repair + 2700) : 0;
    const payNow = offer ? offer.price + offer.repair : 0;
    const newReserve = offer ? Math.max(0, need - payNow) : 0;
    const canBuy = state.choices.some(c => c.id.startsWith('buy-'));
    const blocked = offer && !canBuy
      ? (freeCount === 0 ? '缺车位' : available < need ? '缺资金' : '今日不能收')
      : '';
    const afterBuy = offer ? available - need : available;
    const inYard = cars.filter(Boolean).length;
    return {cash, available, oldReserve, freeCount, waitWork, offer, need, payNow, newReserve, canBuy, blocked, afterBuy, inYard};
  }

  function ask(ctx, helpers) {
    const {state} = ctx;
    const {cars, offer, only, routes} = helpers;
    const meta = analyze(ctx, helpers);
    ctx.m.baysMeta = meta;
    const tied = ctx.x.player.at(-1)?.doc?.日末占用买款 || 0;

    // 简短账行：可用款（账面减旧车预留）、车位与工日、来车买修实付与预留拆清
    const cashBlock = `<div class="bays-cell bays-cell-cash">
      <span class="bays-k">可用款</span>
      <b class="bays-v">${amt(meta.available)}</b>
      <span class="bays-sub"><span class="bays-seg">账面 ${amt(meta.cash)}</span><span class="bays-seg">旧车预留 <b>${amt(meta.oldReserve)}</b>${meta.inYard ? `（${meta.inYard} 辆）` : ''}</span></span>
    </div>`;

    const capBlock = `<div class="bays-cell bays-cell-cap">
      <span class="bays-k">车位与工日</span>
      <b class="bays-v">空位 ${unit(meta.freeCount, '/ 2 个')}</b>
      <span class="bays-sub"><span class="bays-seg">待整备 <b>${unit(meta.waitWork, '工日')}</b></span><span class="bays-seg">每日做 ${unit(1, '工日')}</span></span>
    </div>`;

    let offerBlock = '';
    if (offer) {
      let verdict = '';
      if (meta.canBuy) {
        verdict = `收车后还可用 <b>${amt(meta.afterBuy)}</b>`;
      } else if (meta.blocked === '缺资金') {
        verdict = `<span class="bays-risk">缺资金，差 ${amt(meta.need - meta.available)}（不可收）</span>`;
      } else {
        verdict = `<span class="bays-risk">${esc(meta.blocked)}（不可收）</span>`;
      }
      offerBlock = `<div class="bays-cell bays-cell-offer${meta.blocked ? ' is-blocked' : ''}">
        <span class="bays-k">收下这辆车</span>
        <b class="bays-v${meta.blocked ? ' is-risk' : ''}">共需 ${amt(meta.need)}</b>
        <span class="bays-sub bays-offer-lines">
          <span class="bays-offer-line">当场付 <b>${amt(meta.payNow)}</b><span class="bays-amt">（买 ${int(offer.price)} + 修 ${int(offer.repair)}）</span></span>
          <span class="bays-offer-line">另预留 <b>${amt(meta.newReserve)}</b>（60 天持有，<span class="bays-amt">不重复扣</span>）</span>
          <span class="bays-offer-line">${verdict}</span>
        </span>
      </div>`;
    }

    const facts = `<section class="bays-bar${offer ? ' has-offer' : ' no-offer'}" aria-label="今晨资金与车位核对">${cashBlock}${capBlock}${offerBlock}</section>`;

    // 双车位详情：双空位时不渲染空卡，避免重复占屏；至少有 1 辆车时按 1/2 号位对位展示
    let tail = '';
    if (meta.inYard > 0) {
      const slotHtml = [1, 2].map((s, i) => bayCard(s, cars[i], state.history)).join('');
      const hasChart = slotHtml.includes('<svg');
      tail = `<section class="bays-slots${meta.inYard === 1 ? ' is-single' : ''}" aria-label="在库车位与历史报价">
        <div class="bays-slots-grid">${slotHtml}</div>
        ${hasChart ? '<p class="bays-legend">青绿折线为历日挂价，橘红圆点为买方出价上限。</p>' : ''}
      </section>`;
    }

    const pick = only()
      ? `<p class="single">${esc(state.choices[0].note)}，今天没有要选的。</p>`
      : routes(state.choices.map(c => ({
          id: c.id,
          name: '',
          head: esc(c.label),
          brief: '',
          note: formatNote(c, meta)
        })), '选一种做法', `plain-routes bays-choices${state.choices.length === 4 ? ' is-four' : ''}`);

    const extra = only()
      ? `<button type="button" class="bays-jump" data-act="jump">跳过无选项的日子</button><p class="bays-jump-note">遇到要你决定的那天就停下。跳过的日子可以一起撤回。</p>`
      : '';

    const story = `${offer
      ? `今天有人开来一辆车，要价 <b>${amt(offer.price)}</b>，修好还要 ${amt(offer.repair)}。`
      : '今天门口没有来车。'}${tied ? `店里的车一共压着 ${amt(tied)} 买款。` : '两个车位都空着。'}`;

    const notes = [
      ['预留不重复扣', '买车前，先给每辆在库车留够到第 60 天的持有费。新收的车留 2,700 元。只在每天打烊时，每辆车扣 45 元。'],
      ['退出与车位', '收进来满 60 天还没卖掉，当天按买款的八折退出。价牌上的横条走满就是 60 天。腾空次晨按先空先用接车。'],
      ['规矩', state.hint]
    ];

    return {
      title: state.prompt,
      story,
      main: '',
      facts,
      pick,
      extra,
      tail,
      why: '我这样定，是因为……',
      button: only() ? '记下这一天' : '',
      notes
    };
  }

  function chosen(ctx, o, isOnly) {
    if (isOnly) return '逐日记账，或一键跳过';
    if (!o) return esc(ctx.m.say || '还没有选');
    const meta = ctx.m.baysMeta;
    const id = o.id;
    if (!meta) return `<b>${esc(o.label)}</b>`;
    if (id === 'buy-next' || id === 'pass-next') {
      return `<b>${esc(o.label)}</b><small>${id === 'buy-next' ? '当场付 ' + amt(meta.payNow) : '今天不付车款'}</small>`;
    }
    const priceText = String(o.note || '').replace(/(\d)号位挂(\d+)元/g, (_, s, p) => `${s} 号位挂 ${amt(Number(p))}`);
    if (id.startsWith('buy-')) {
      return `<b>${esc(o.label)}</b><small>付 ${amt(meta.payNow)} + 留 ${amt(meta.newReserve)}；${priceText}</small>`;
    }
    if (id.startsWith('pass-')) {
      return `<b>${esc(o.label)}</b><small>不收车；${priceText}</small>`;
    }
    return `<b>${esc(o.label)}</b><small>${priceText}</small>`;
  }

  return {ask, chosen};
})();
