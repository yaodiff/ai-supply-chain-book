// 十店签后回单：同一起点收发得失同尺对照与晚到率试算。
// 只读已签日数据（r 与 ctx.before），只重算当日列出的候选路线与不发车，不改动引擎、日账与存档，预留 data-dispatch-actual 供合稿接当晚实算。
const DispatchBill = globalThis.DispatchBill = (() => {
  "use strict";
  const {esc, int} = Fmt;
  const BOX = 8, MARGIN = 4, FREIGHT = 12, LATE_FEE = 6;
  const PRIOR_DAYS = 5, PRIOR_LATE = 1, PRIOR_TRIPS = 5;
  const EPS = 1e-12;
  const ROUTE_RE = /([甲乙丙丁戊己庚辛壬癸])\s*→\s*([甲乙丙丁戊己庚辛壬癸])/;

  let cur = null;

  function marginal(xs, plan, level) {
    const extra = d => Math.min(BOX, Math.max(0, d - level));
    let total = PRIOR_DAYS * extra(plan);
    for (let i = 0; i < xs.length; i++) total += extra(xs[i]);
    return total / (PRIOR_DAYS + xs.length);
  }

  const signOf = n => n > EPS ? 1 : n < -EPS ? -1 : 0;
  const clsOf = n => { const s = signOf(n); return s > 0 ? 'pos' : s < 0 ? 'neg' : ''; };

  function trim2(n) {
    const v = Math.abs(n) <= EPS ? 0 : Number(n.toFixed(2));
    return String(v);
  }

  function fmtSigned(n) {
    const s = signOf(n);
    if (s === 0) return '0 元';
    if (n > 0 && n < 0.005) return '+不足 0.01 元';
    if (n < 0 && n > -0.005) return '−不足 0.01 元';
    return `${s > 0 ? '+' : '−'}${trim2(Math.abs(n))} 元`;
  }

  function fmtDiffYuan(absVal) {
    if (absVal <= EPS) return '0 元';
    if (absVal < 0.005) return '不到 0.01 元';
    return `${trim2(absVal)} 元`;
  }

  function fmtMinus(n) {
    if (Math.abs(n) <= EPS) return '0 元';
    if (n > 0 && n < 0.005) return '−不足 0.01 元';
    return `−${trim2(Math.abs(n))} 元`;
  }

  function fmtPlus(n) {
    if (Math.abs(n) <= EPS) return '0 元';
    if (n > 0 && n < 0.005) return '+不足 0.01 元';
    return `+${trim2(Math.abs(n))} 元`;
  }

  function fmtQty(n) {
    return (Math.abs(n) <= EPS ? 0 : n).toFixed(1);
  }

  function fmtPct(p, exact = true) {
    const v = p * 100;
    return exact ? `${v.toFixed(1)}%` : `${Math.round(v)}%`;
  }

  function surplusText(s) {
    if (s > 0) return `超计划 ${s} 件`;
    if (s === 0) return '刚够计划';
    return `低于计划 ${-s} 件`;
  }

  function cleanScale(raw) {
    const target = Math.max(32, raw);
    const step = target <= 32 ? 8 : 10;
    return Math.ceil(target / step) * step;
  }

  function analyze(r, b) {
    const history = Array.isArray(b.history) ? b.history : [];
    const histDays = history.length;
    const trips = histDays ? history[histDays - 1].调拨箱 : 0;
    const late = histDays ? history[histDays - 1].晚到箱 : 0;
    const p0 = (late + PRIOR_LATE) / (trips + PRIOR_TRIPS);

    const storeMap = Object.create(null);
    const samples = Object.create(null);
    for (const s of (b.morningStores || [])) {
      storeMap[s.name] = {name: s.name, plan: s.plan, stock: s.stock, coming: s.coming, gap: s.plan - s.stock};
      samples[s.name] = history.map(h => h.当日各店[s.name].需求);
    }

    const routes = [];
    for (const c of (b.choices || [])) {
      if (c.id === '0') continue;
      const m = ROUTE_RE.exec(c.label);
      if (!m) continue;
      const from = m[1], to = m[2];
      const fs = storeMap[from], ts = storeMap[to];
      if (!fs || !ts) continue;
      const gain = marginal(samples[to], ts.plan, ts.stock);
      const loss = marginal(samples[from], fs.plan, fs.stock - BOX);
      const netAt0 = MARGIN * (gain - loss) - FREIGHT;
      const slope = MARGIN * gain + LATE_FEE;
      const breakEven = netAt0 / slope;
      routes.push({
        id: c.id,
        from,
        to,
        label: `${from} → ${to}`,
        book: c.id === '@book' || /书例/.test(c.label),
        fromStore: fs,
        toStore: ts,
        gapA: fs.gap,
        gapB: ts.gap,
        gain,
        loss,
        breakEven
      });
    }

    const actualMatch = ROUTE_RE.exec(r.action || '');
    const actualRoute = actualMatch ? routes.find(x => x.from === actualMatch[1] && x.to === actualMatch[2]) : null;
    const actualId = actualRoute ? actualRoute.id : '0';

    // 按晨间先验 p0 与未舍入规则排定稳定行序（拖拽晚到率时行不跳动），并将“不发车”固定放在正负分界处。
    const scored0 = routes.map(rt => ({
      rt,
      net0: MARGIN * ((1 - p0) * rt.gain - rt.loss) - FREIGHT - LATE_FEE * p0
    }));
    scored0.sort((x, y) => {
      const diff = y.net0 - x.net0;
      return diff || (y.rt.gapB - x.rt.gapB) || (x.rt.gapA - y.rt.gapA);
    });
    const orderedRoutes = scored0.map(x => x.rt);

    const posAt0 = scored0.filter(x => x.net0 > EPS).map(x => x.rt);
    const nonPosAt0 = scored0.filter(x => x.net0 <= EPS).map(x => x.rt);
    const stopItem = {id: '0', isStop: true, label: '不发车'};
    const orderedItems = [...posAt0, stopItem, ...nonPosAt0];

    // 固定当日对称元尺：覆盖 p=0 时最大收方增量，以及 p=100% 时最大发方损失+运费+晚到费（可达 −50 元）。
    let maxArm = 32;
    for (const rt of routes) {
      maxArm = Math.max(maxArm, MARGIN * rt.gain, MARGIN * rt.loss + FREIGHT + LATE_FEE);
    }
    const halfMax = cleanScale(maxArm);

    // 寻找同收方不同发方的最佳对照（按未舍入排序，同分与非同分分别解释）。
    let senderPair = null;
    for (const hi of orderedRoutes) {
      const alt = orderedRoutes.find(x => x.to === hi.to && x.from !== hi.from);
      if (alt) {
        senderPair = {hi, lo: alt};
        break;
      }
    }

    // 重点路线集合：你签的、晨间首选、同收方换发方对照、晨间估分为正的路线；其余非重点路线收紧排版但保留同尺。
    const focusIds = new Set([actualId, '0']);
    if (orderedRoutes[0]) focusIds.add(orderedRoutes[0].id);
    if (senderPair) {
      focusIds.add(senderPair.hi.id);
      focusIds.add(senderPair.lo.id);
    }
    for (const rt of posAt0) focusIds.add(rt.id);

    // 最高盈亏平衡点（用于独立刻度说明行与快捷试算按钮，不硬编码 52/53）。
    const bestAt0 = orderedRoutes[0] || null;
    const keyRoute = bestAt0 && bestAt0.breakEven > EPS && bestAt0.breakEven < 1 - EPS
      ? bestAt0
      : orderedRoutes.find(x => x.breakEven > EPS && x.breakEven < 1 - EPS) || null;

    const sig = `${r.day}|${r.action}|${r.cash}|${histDays}|${(b.choices || []).map(c => c.id).join(',')}`;
    return {
      sig, r, b, histDays, trips, late, p0, storeMap,
      routes: orderedRoutes, orderedItems, actualId, actualRoute,
      halfMax, senderPair, focusIds, keyRoute
    };
  }

  // 对给定晚到率 p，用未舍入浮点值重算当日列出的每条路线（与 chain/engine.js 完全同口径）。
  function evaluate(model, p) {
    const byId = Object.create(null);
    const scored = [];
    for (const rt of model.routes) {
      const gainYuan = MARGIN * (1 - p) * rt.gain;
      const lossYuan = MARGIN * rt.loss;
      const lateYuan = LATE_FEE * p;
      const feeYuan = FREIGHT + lateYuan;
      const net = MARGIN * ((1 - p) * rt.gain - rt.loss) - FREIGHT - LATE_FEE * p;
      const item = {...rt, gainYuan, lossYuan, freightYuan: FREIGHT, lateYuan, feeYuan, net};
      byId[rt.id] = item;
      scored.push(item);
    }
    scored.sort((x, y) => {
      const diff = y.net - x.net;
      return diff || (y.gapB - x.gapB) || (x.gapA - y.gapA);
    });
    const best = scored[0] || null;
    const adviceId = (best && best.net > 0) ? best.id : '0';
    byId['0'] = {id: '0', isStop: true, label: '不发车', gainYuan: 0, lossYuan: 0, freightYuan: 0, lateYuan: 0, feeYuan: 0, net: 0};
    return {p, byId, scored, best, adviceId};
  }

  function breakEvenHint(rt) {
    if (rt.breakEven < -EPS) return '准时也亏';
    if (rt.breakEven <= EPS) return '0% 晚到仅保本（不赚钱）';
    if (rt.breakEven >= 1 + EPS) return '100% 晚到仍为正';
    if (rt.breakEven >= 1 - EPS) return '100% 晚到仅保本';
    return `约 ${fmtPct(rt.breakEven)} 保本`;
  }

  function verdictParts(ev, model, isModified) {
    if (!model.routes.length) {
      return {stop: true, html: '今日条件不足，只能不发车'};
    }
    const lead = isModified ? '试算建议' : '模型建议';
    if (ev.adviceId === '0') {
      const s = signOf(ev.best.net);
      if (s === 0) {
        return {stop: true, html: `${lead}：<b>不发车</b>（发车最高恰好 <span class="dsp-num">0 元</span>，不赚钱）`};
      }
      return {stop: true, html: `${lead}：<b>不发车</b>（最佳路线 <span class="dsp-num">${fmtSigned(ev.best.net)}</span>）`};
    }
    const b = ev.best;
    return {stop: false, html: `${lead}：<b>${esc(b.label)}</b>（估 <span class="dsp-num">${fmtSigned(b.net)}</span>）`};
  }

  function renderActualCard(model) {
    const {r, histDays, actualId, actualRoute} = model;
    const pay = r.当日收付;
    const isLate = pay.迟到费 > 0;
    const stores = r.当日各店;
    let body = '';
    if (actualRoute) {
      const a = stores[actualRoute.from], bS = stores[actualRoute.to];
      const openA = a.晨初 + a.采购签收 + a.调拨签收 - a.调出;
      const openB = bS.晨初 + bS.采购签收 + bS.调拨签收 - bS.调出;
      const missA = a.需求 - a.销量, missB = bS.需求 - bS.销量;
      body = `<p>你实签 <b>${esc(actualRoute.label)}</b>（8 件），${isLate ? '<b class="neg">晚到了</b>（另付 6 元，明早才上架）' : '<b>准时到达</b>'}，实付运费 <b>${pay.运费} 元</b>${isLate ? `、晚到费 <b class="neg">${pay.迟到费} 元</b>` : '、晚到费 0 元'}。</p>
        <ul class="dsp-actual-ends">
          <li><span>发方 ${esc(actualRoute.from)} 店</span>：调出后开门 ${openA} 件，实卖 <b>${a.销量}/${a.需求} 件</b>${missA ? `（<span class="neg">缺 ${missA} 件</span>）` : `（剩 ${a.晚存} 件）`}</li>
          <li><span>收方 ${esc(actualRoute.to)} 店</span>：${isLate ? `晚到未入今日货架，开门 ${openB} 件` : `准时收到后开门 ${openB} 件`}，实卖 <b>${bS.销量}/${bS.需求} 件</b>${missB ? `（<span class="neg">缺 ${missB} 件</span>）` : `（剩 ${bS.晚存} 件）`}</li>
        </ul>`;
    } else {
      const all = Object.values(stores);
      const sold = all.reduce((n, s) => n + s.销量, 0);
      const need = all.reduce((n, s) => n + s.需求, 0);
      const miss = need - sold;
      body = `<p>你实签 <b>不发车</b>，实付运费 <b>0 元</b>、晚到费 <b>0 元</b>。十店按今早现货实卖 <b>${int(sold)}/${int(need)} 件</b>${miss ? `（<span class="neg">缺 ${int(miss)} 件</span>）` : '（全部满足）'}。</p>`;
    }

    return `<div class="dsp-actual" aria-label="今日实际账与晨间估分的区别">
      <div class="dsp-actual-head">
        <b>今日实际账</b>
        <span>与上方晨间估分分开</span>
      </div>
      ${body}
      <p class="dsp-actual-note">${histDays ? `用过去 ${histDays} 天的需求和 5 天计划量估销量。` : '开业首日还没有历史销量，先按 5 天计划量估算。'}${model.trips ? `此前发出 ${model.trips} 车，晚到 ${model.late} 车，再补 1 车晚到、4 车准时，早上估计晚到率为 ${fmtPct(model.p0)}。` : '没有发车记录，先按 5 车里有 1 车晚到估算。'}日账里的各套方案从第一天起分别经营。</p>
      <div class="dsp-actual-slot" data-dispatch-actual data-day="${r.day}" data-action="${esc(r.action)}" data-actual-id="${esc(actualId)}" data-advice="${esc(model.b.advice)}" data-late="${isLate ? '1' : '0'}"></div>
    </div>`;
  }

  function renderInsightInner(model, ev, activeId, exactPrior) {
    const pctText = fmtPct(ev.p, exactPrior);
    const onTimePct = exactPrior ? `${((1 - ev.p) * 100).toFixed(1)}%` : `${100 - Math.round(ev.p * 100)}%`;

    if (activeId) {
      const item = ev.byId[activeId];
      if (item) {
        let html = '';
        if (item.isStop) {
          let cmp = '今天没有可发路线。';
          if (ev.best) {
            const bs = signOf(ev.best.net);
            if (bs > 0) {
              cmp = `发车方案里，估分最高的 ${esc(ev.best.label)} 估净增 <b class="pos">${fmtSigned(ev.best.net)}</b>，不发车相对少估 ${fmtDiffYuan(ev.best.net)}。`;
            } else if (bs === 0) {
              cmp = `发车方案里，估分最高的 ${esc(ev.best.label)} 恰好保本（<b>0 元</b>，不赚钱），按正分才派车规则选择不发车。`;
            } else {
              cmp = `发车方案里，估分最高的 ${esc(ev.best.label)} 估净增 <b class="neg">${fmtSigned(ev.best.net)}</b>，发车预计亏损，不发车反而不亏运费。`;
            }
          }
          html = `<p><b>不发车（0 元基准）</b>：不调出也不调入，收方增量 0 元、发方损失 0 元、运费与晚到费 0 元，自动采购照常进行。${cmp}</p>`;
        } else {
          const rem = item.fromStore.stock - BOX;
          let be = '';
          if (item.breakEven < -EPS) {
            be = '即使晚到率降到 0%，这条路线仍为负值，无法覆盖发方损失与 12 元运费。';
          } else if (item.breakEven <= EPS) {
            be = '晚到率 0% 时恰好保本（0 元、不赚钱），只要有晚到风险就转为负值，按正分才派车规则不发车。';
          } else if (item.breakEven >= 1 + EPS) {
            be = '即使晚到率 100%，这条路线估净增仍为正。';
          } else if (item.breakEven >= 1 - EPS) {
            be = '晚到率低于 100% 时估净增为正，到 100% 时恰好保本（0 元、不赚钱）。';
          } else {
            be = `晚到率约为 <b>${fmtPct(item.breakEven)}</b> 时保本。低于保本线才值得发车，比较用未取整的金额。`;
          }
          html = `<p><b>${esc(item.label)} 逐步拆账（按晚到率 ${pctText}）</b>：收方${esc(item.to)}店今早 ${item.toStore.stock} 件（计划 ${item.toStore.plan}），准时概率 ${onTimePct} × 预计多卖 ${fmtQty(item.gain)} 件 × 毛利 4 元，得收方增量 <b class="${clsOf(item.gainYuan)}">${fmtPlus(item.gainYuan)}</b>；发方${esc(item.from)}店调出后剩 ${rem} 件（计划 ${item.fromStore.plan}），不论准时还是晚到都预计少卖 ${fmtQty(item.loss)} 件 × 4 元，得发方损失 <b class="${item.lossYuan > EPS ? 'neg' : ''}">${fmtMinus(item.lossYuan)}</b>；减固定运费 <b>−12 元</b>与预期晚到费 <b>${fmtMinus(item.lateYuan)}</b>（6 元 × ${pctText}），合计 <b class="${clsOf(item.net)}">${fmtSigned(item.net)}</b>。</p>
            <p class="dsp-ins-sub">${be}</p>`;
        }
        return `${html}<button type="button" class="dsp-back" data-dsp-pick="">回到选路对比</button>`;
      }
    }

    // 默认视角：存在同收方不同发方时，按未舍入值严格区分同分与非同分。
    if (model.senderPair) {
      const hi = ev.byId[model.senderPair.hi.id];
      const lo = ev.byId[model.senderPair.lo.id];
      const rawDiff = hi.net - lo.net;
      const hiRem = hi.fromStore.stock - BOX, loRem = lo.fromStore.stock - BOX;

      if (Math.abs(rawDiff) <= EPS) {
        const netSign = signOf(hi.net);
        const surplusHi = hi.fromStore.stock - hi.fromStore.plan;
        const surplusLo = lo.fromStore.stock - lo.fromStore.plan;
        const sameLossClause = hi.loss <= EPS
          ? `发方${esc(hi.from)}店发后剩 ${hiRem} 件（计划 ${hi.fromStore.plan}）、${esc(lo.from)}店发后剩 ${loRem} 件（计划 ${lo.fromStore.plan}），按过往 ${model.histDays} 天实需与 5 天计划先验预计都少卖 0.0 件（发方损失同为 <b>0 元</b>）`
          : `发方${esc(hi.from)}店发后剩 ${hiRem} 件（计划 ${hi.fromStore.plan}）、${esc(lo.from)}店发后剩 ${loRem} 件（计划 ${lo.fromStore.plan}），预计都少卖 ${fmtQty(hi.loss)} 件（发方损失同为 <b class="neg">${fmtMinus(hi.lossYuan)}</b>）`;

        const outcomeNote = netSign > 0
          ? `因此两路净额同为 <b class="pos">${fmtSigned(hi.net)}</b>。`
          : netSign === 0
            ? '因此两路恰好同为 <b>0 元</b>（保本、不赚钱，按正分才派车规则选不发车）。'
            : `因此两路净额同为 <b class="neg">${fmtSigned(hi.net)}</b>（发车预计亏损，此时选不发车）。`;

        let tieRule = '';
        if (surplusHi > surplusLo) {
          tieRule = `同分且收方缺口相同时，模型按发方相对日计划的富余件数排先后：${esc(hi.from)}店今早${surplusText(surplusHi)}，比${esc(lo.from)}店（${surplusText(surplusLo)}）更充裕，所以把 <b>${esc(hi.label)}</b> 排在前面。`;
        } else if (surplusHi === surplusLo) {
          tieRule = `同分且收方缺口、发方相对日计划的富余件数也相同（均为${surplusText(surplusHi)}），模型仅按默认店序把 <b>${esc(hi.label)}</b> 排在前面，估分上没有高下。`;
        } else {
          tieRule = `两路估分相同且收方缺口相同，模型仅按默认顺序把 <b>${esc(hi.label)}</b> 排在前面。`;
        }
        const beSame = (hi.breakEven > EPS && hi.breakEven < 1 - EPS)
          ? `两条路线的保本晚到率都约为 <b>${fmtPct(hi.breakEven)}</b>。`
          : '';

        return `<p class="dsp-ins-q"><b>同样给${esc(hi.to)}店调 1 箱（8 件），为什么${esc(hi.from)}、${esc(lo.from)}两路估分一样？</b></p>
          <p>两路对收方${esc(hi.to)}店的<b>收方增量</b>相同（准时多卖 ${fmtQty(hi.gain)} 件，计 <b class="${clsOf(hi.gainYuan)}">${fmtPlus(hi.gainYuan)}</b>），运费加预期晚到费同为 <b>${fmtMinus(hi.feeYuan)}</b>；${sameLossClause}，${outcomeNote}</p>
          <p class="dsp-ins-sub">${tieRule}${beSame}</p>
          <span class="dsp-ins-tip">点上方任意一条路线，可看它的逐项算式。</span>`;
      }

      const beCompare = (hi.breakEven > EPS && hi.breakEven < 1 - EPS && lo.breakEven > EPS && lo.breakEven < 1 - EPS)
        ? `因此 ${esc(hi.label)} 的保本晚到率约为 <b>${fmtPct(hi.breakEven)}</b>，${esc(lo.label)} 约为 <b>${fmtPct(lo.breakEven)}</b>。`
        : '';
      return `<p class="dsp-ins-q"><b>同样给${esc(hi.to)}店调 1 箱（8 件），为什么换发货店差了 ${fmtDiffYuan(Math.abs(rawDiff))}？</b></p>
        <p>两路对收方${esc(hi.to)}店的<b>收方增量</b>完全相同（准时多卖 ${fmtQty(hi.gain)} 件，计 <b class="${clsOf(hi.gainYuan)}">${fmtPlus(hi.gainYuan)}</b>），运费加预期晚到费同为 <b>${fmtMinus(hi.feeYuan)}</b>。差别全在<b>发方损失</b>：${esc(hi.from)}店发后剩 ${hiRem} 件（计划 ${hi.fromStore.plan}），预计少卖 ${fmtQty(hi.loss)} 件（<b>${fmtMinus(hi.lossYuan)}</b>）；${esc(lo.from)}店发后${loRem < lo.fromStore.plan ? '只剩' : '剩'} ${loRem} 件（计划 ${lo.fromStore.plan}），预计少卖 ${fmtQty(lo.loss)} 件（<b class="${lo.lossYuan > EPS ? 'neg' : ''}">${fmtMinus(lo.lossYuan)}</b>）。${beCompare}</p>
        <span class="dsp-ins-tip">点上方任意一条路线，可看它的逐项算式。</span>`;
    }

    if (ev.best) {
      const b = ev.best;
      const rem = b.fromStore.stock - BOX;
      const bs = signOf(b.net);
      let why = '';
      if (bs > 0) {
        why = `今日发车最高估分是 <b>${esc(b.label)}</b>（<b class="pos">${fmtSigned(b.net)}</b>）：收方${esc(b.to)}增量 ${fmtPlus(b.gainYuan)}（准时多卖 ${fmtQty(b.gain)} 件），扣发方${esc(b.from)}损失 ${fmtMinus(b.lossYuan)}（发后剩 ${rem}/${b.fromStore.plan}，少卖 ${fmtQty(b.loss)} 件）和运费和晚到费 ${fmtMinus(b.feeYuan)} 后仍有盈余。`;
      } else if (bs === 0) {
        why = `按当前晚到率 ${pctText}，今日列出的 ${model.routes.length} 条候选路线均未超过 0 元。发车方案里估分最高的 <b>${esc(b.label)}</b>（收方增量 ${fmtPlus(b.gainYuan)}、发方损失 ${fmtMinus(b.lossYuan)}、运费和晚到费 ${fmtMinus(b.feeYuan)}）恰好保本（<b>0 元</b>，不赚钱），按正分才派车规则选择不发车。`;
      } else {
        why = `按当前晚到率 ${pctText}，今日列出的 ${model.routes.length} 条候选路线估分都为负。即便发车方案里估分最高的 <b>${esc(b.label)}</b>（收方增量 ${fmtPlus(b.gainYuan)}、发方损失 ${fmtMinus(b.lossYuan)}、运费和晚到费 ${fmtMinus(b.feeYuan)}），净额仍为 <b class="neg">${fmtSigned(b.net)}</b>，发车预计亏损，不如不发车。`;
      }
      return `<p>${why}</p><span class="dsp-ins-tip">点上方任意一条路线，可看它的逐项算式。</span>`;
    }

    return `<p>今天现金不足 18 元或各店现货不足一箱，没有可派的路线，只能不发车。</p>`;
  }

  function renderRowsHTML(model, ev, activeId, exactPrior) {
    const isModified = !exactPrior;
    const half = model.halfMax;
    const toW = v => Math.min(50, Math.max(0, v / half * 50));
    const toX = v => Math.min(99, Math.max(1, 50 + v / half * 50));

    return model.orderedItems.map(raw => {
      const item = ev.byId[raw.id];
      const isMe = item.id === model.actualId;
      const isAdvice = item.id === ev.adviceId;
      const isSelected = activeId === item.id;
      const isTiedBest = !item.isStop && ev.best && item.id !== ev.best.id && Math.abs(item.net - ev.best.net) <= EPS;
      const isKey = model.focusIds.has(item.id) || isAdvice || isSelected || item.net > EPS;
      const roleNotes = [];
      if (isMe) roleNotes.push('<span class="dsp-role is-me"><i class="dsp-dot is-me" aria-hidden="true"></i>你签的</span>');
      if (isAdvice) roleNotes.push(`<span class="dsp-role is-ai"><i class="dsp-dot is-ai" aria-hidden="true"></i>${isModified ? '试算首选' : '模型建议'}</span>`);
      if (isTiedBest) roleNotes.push(`<span class="dsp-role">${ev.adviceId !== '0' ? '与首选同分' : '同分'}</span>`);
      if (item.book) roleNotes.push('<span class="dsp-role">书例</span>');
      if (item.isStop && !isAdvice && !isMe) roleNotes.push('<span class="dsp-role">不调拨基准</span>');

      if (item.isStop) {
        return `<button type="button" class="dsp-row dsp-row-stop${isSelected ? ' is-active' : ''}${isAdvice ? ' is-picked' : ''}" data-dsp-pick="0" aria-pressed="${isSelected}">
          <span class="dsp-rtop">
            <span class="dsp-name">不发车</span>
            <b class="dsp-net">0 元</b>
          </span>
          ${roleNotes.length ? `<span class="dsp-roles">${roleNotes.join('')}</span>` : ''}
          <span class="dsp-bar" aria-hidden="true">
            <i class="dsp-zero"></i>
            <i class="dsp-pin" style="left:50%"></i>
          </span>
          <span class="dsp-meta"><span>收方增量 0 元</span><span>发方损失 0 元</span><span>运费 0 元，采购照常</span></span>
        </button>`;
      }

      const gainW = toW(item.gainYuan);
      const feeW = toW(item.feeYuan);
      const lossW = toW(item.lossYuan);
      const pinX = toX(item.net);
      const pinTone = clsOf(item.net);
      const rem = item.fromStore.stock - BOX;

      const metaHtml = isKey
        ? `<span>收方${esc(item.to)}增量 <b class="${clsOf(item.gainYuan)}">${fmtPlus(item.gainYuan)}</b>（准时+${fmtQty(item.gain)}件）</span>
          <span>发方${esc(item.from)}损失 <b class="${item.lossYuan > EPS ? 'neg' : ''}">${fmtMinus(item.lossYuan)}</b>（剩 ${rem}/计划 ${item.fromStore.plan}${item.loss > EPS ? `，少卖 ${fmtQty(item.loss)} 件` : ''}）</span>
          <span>运费和晚到费 <b>${fmtMinus(item.feeYuan)}</b></span>
          <span class="dsp-be">${breakEvenHint(item)}</span>`
        : `<span>收方${esc(item.to)} ${fmtPlus(item.gainYuan)}</span>
          <span>发方${esc(item.from)} ${fmtMinus(item.lossYuan)}</span>
          <span>运费和晚到费 ${fmtMinus(item.feeYuan)}</span>`;

      return `<button type="button" class="dsp-row${isKey ? '' : ' is-minor'}${isSelected ? ' is-active' : ''}${isAdvice ? ' is-picked' : ''}" data-dsp-pick="${esc(item.id)}" aria-pressed="${isSelected}">
        <span class="dsp-rtop">
          <span class="dsp-name">${esc(item.from)}<i>→</i>${esc(item.to)}</span>
          <b class="dsp-net ${pinTone}">${fmtSigned(item.net)}</b>
        </span>
        ${roleNotes.length ? `<span class="dsp-roles">${roleNotes.join('')}</span>` : ''}
        <span class="dsp-bar" aria-hidden="true">
          <i class="dsp-zero"></i>
          ${gainW > 0 ? `<i class="dsp-seg-gain" style="left:50%;width:${gainW.toFixed(2)}%"></i>` : ''}
          ${feeW > 0 ? `<i class="dsp-seg-fee" style="right:50%;width:${feeW.toFixed(2)}%"></i>` : ''}
          ${lossW > 0 ? `<i class="dsp-seg-loss" style="right:${(50 + feeW).toFixed(2)}%;width:${Math.min(lossW, 50 - feeW).toFixed(2)}%"></i>` : ''}
          <i class="dsp-pin ${pinTone}" style="left:${pinX.toFixed(2)}%"></i>
        </span>
        <span class="dsp-meta">${metaHtml}</span>
      </button>`;
    }).join('');
  }

  function buildHTML(state) {
    const {model, p, exactPrior, activeId} = state;
    const ev = evaluate(model, p);
    const pctInt = Math.round(p * 100);
    const pctText = fmtPct(p, exactPrior);
    const priorText = fmtPct(model.p0, true);
    const isModified = !exactPrior;
    const half = model.halfMax;
    const vd = verdictParts(ev, model, isModified);

    const presets = [];
    presets.push(`<button type="button" class="dsp-pre${!isModified ? ' is-on' : ' is-restore'}" data-dsp-reset aria-pressed="${!isModified}">${isModified ? `还原晨估 ${priorText}` : `晨间估 ${priorText}`}</button>`);
    if (model.keyRoute) {
      const bePct = model.keyRoute.breakEven * 100;
      const firstStop = Math.min(100, Math.max(1, Math.ceil(bePct - 1e-9)));
      const lastPos = firstStop - 1;
      if (lastPos >= 0) {
        const on = isModified && pctInt === lastPos;
        presets.push(`<button type="button" class="dsp-pre${on ? ' is-on' : ''}" data-dsp-set="${lastPos}" aria-pressed="${on}">临界前 ${lastPos}%</button>`);
      }
      if (firstStop <= 100) {
        const on = isModified && pctInt === firstStop;
        presets.push(`<button type="button" class="dsp-pre${on ? ' is-on' : ''}" data-dsp-set="${firstStop}" aria-pressed="${on}">临界后 ${firstStop}%</button>`);
      }
    }
    const zeroOn = isModified && pctInt === 0;
    presets.push(`<button type="button" class="dsp-pre${zeroOn ? ' is-on' : ''}" data-dsp-set="0" aria-pressed="${zeroOn}">0% 必准时</button>`);

    const priorPipLeft = Math.min(100, Math.max(0, model.p0 * 100)).toFixed(2);
    const bePip = model.keyRoute
      ? `<i class="dsp-pip is-be" style="left:${(model.keyRoute.breakEven * 100).toFixed(2)}%" title="${esc(model.keyRoute.label)} 停发临界 ${fmtPct(model.keyRoute.breakEven)}"></i>`
      : '';
    const ariaText = `试算晚到率 ${pctText}，仅比较今日列出的路线与不发车，${ev.adviceId === '0' ? '此时建议不发车' : `此时所列首选为${ev.best.from}店调给${ev.best.to}店，估净增 ${fmtSigned(ev.best.net)}`}`;

    return `<p class="fine tight">${model.routes.length ? `<b>如果更容易晚到，你还发车吗？</b>拖动滑块，比较今天的 ${model.routes.length} 条路线和停发。只试算，不改账。` : '今早没有可用的调拨路线。'}</p>
      <div class="dsp-root" data-dsp-root data-dsp-sig="${esc(model.sig)}">
        ${model.routes.length ? `<div class="dsp-ctrl">
          <div class="dsp-ctrl-head">
            <div class="dsp-rate-wrap">
              <label class="dsp-rate-lbl" for="dsp-late-range">试算晚到率</label>
              <b class="dsp-rate-val" data-dsp-rate-val>${pctText}</b>
              <span class="dsp-modified" data-dsp-modified${isModified ? '' : ' hidden'}>已试改，原 ${priorText}</span>
            </div>
            <span class="dsp-verdict${vd.stop ? ' is-stop' : ''}" data-dsp-verdict>${vd.html}</span>
          </div>
          <div class="dsp-slider-row">
            <button type="button" class="dsp-step" data-dsp-step="-1" aria-label="晚到率减 1 个百分点"${(!isModified && model.p0 <= 0) || (isModified && pctInt <= 0) ? ' disabled' : ''}>−1%</button>
            <div class="dsp-track-col">
              <div class="dsp-range-wrap">
                <input id="dsp-late-range" class="dsp-range" data-dsp-range type="range" min="0" max="100" step="1" value="${pctInt}" aria-valuetext="${esc(ariaText)}">
                <div class="dsp-pips" aria-hidden="true">
                  <i class="dsp-pip is-prior" style="left:${priorPipLeft}%"></i>
                  ${bePip}
                </div>
              </div>
              <div class="dsp-ends" aria-hidden="true">
                <span>0%</span>
                <span>100%</span>
              </div>
            </div>
            <button type="button" class="dsp-step" data-dsp-step="1" aria-label="晚到率加 1 个百分点"${isModified && pctInt >= 100 ? ' disabled' : ''}>+1%</button>
          </div>
          <div class="dsp-markers-line">
            <span><i class="dsp-mpip is-prior" aria-hidden="true"></i>晨间估 <b>${priorText}</b></span>
            ${model.keyRoute ? `<span class="is-be"><i class="dsp-mpip is-be" aria-hidden="true"></i>${esc(model.keyRoute.label)} 保本线约 <b>${fmtPct(model.keyRoute.breakEven)}</b></span>` : ''}
          </div>
          <div class="dsp-presets" data-dsp-presets role="group" aria-label="快捷试算晚到率">${presets.join('')}</div>
        </div>` : ''}

        <div class="dsp-legend" aria-hidden="true">
          <span><i class="dsp-sw is-gain"></i>收方增量</span>
          <span><i class="dsp-sw is-loss"></i>发方损失</span>
          <span><i class="dsp-sw is-fee"></i>运费+预期晚到费</span>
          <span><i class="dsp-sw is-net"></i>预计净增</span>
        </div>
        <div class="dsp-axis" aria-hidden="true">
          <span class="is-l">−${half} 元</span>
          <span class="is-z">0 元（不发车）</span>
          <span class="is-r">+${half} 元</span>
        </div>
        <div class="dsp-list" data-dsp-list role="group" aria-label="同一起点今日所列路线与不发车的预计净增，点选查看拆账">${renderRowsHTML(model, ev, activeId, exactPrior)}</div>
        <div class="dsp-insight" data-dsp-insight aria-live="polite">${renderInsightInner(model, ev, activeId, exactPrior)}</div>
        ${renderActualCard(model)}
      </div>`;
  }

  function render(r, b) {
    if (!r || !b) {
      cur = null;
      return '';
    }
    const model = analyze(r, b);
    cur = {model, p: model.p0, exactPrior: true, activeId: ''};
    return buildHTML(cur);
  }

  // 局部就地更新：绝不替换 <input type="range">（保证连续鼠标/触摸拖动不丢指针），
  // 绝不触碰 .dsp-actual 与 [data-dispatch-actual] 及其子树与开合状态。
  function syncDOM(fromRange = false, focusSel = '', rootEl = null) {
    if (!cur) return;
    const root = rootEl || document.querySelector(`[data-dsp-root][data-dsp-sig="${CSS.escape(cur.model.sig)}"]`) || document.querySelector('[data-dsp-root]');
    if (!root || root.dataset.dspSig !== cur.model.sig) return;

    const {model, p, exactPrior, activeId} = cur;
    const ev = evaluate(model, p);
    const pctInt = Math.round(p * 100);
    const pctText = fmtPct(p, exactPrior);
    const priorText = fmtPct(model.p0, true);
    const isModified = !exactPrior;
    const vd = verdictParts(ev, model, isModified);
    const ariaText = `试算晚到率 ${pctText}，仅比较今日列出的路线与不发车，${ev.adviceId === '0' ? '此时建议不发车' : `此时所列首选为${ev.best.from}店调给${ev.best.to}店，估净增 ${fmtSigned(ev.best.net)}`}`;

    const valEl = root.querySelector('[data-dsp-rate-val]');
    if (valEl) valEl.textContent = pctText;

    const modEl = root.querySelector('[data-dsp-modified]');
    if (modEl) modEl.hidden = !isModified;

    const vdEl = root.querySelector('[data-dsp-verdict]');
    if (vdEl) {
      vdEl.classList.toggle('is-stop', vd.stop);
      vdEl.innerHTML = vd.html;
    }

    const rangeEl = root.querySelector('[data-dsp-range]');
    if (rangeEl) {
      if (!fromRange) rangeEl.value = String(pctInt);
      rangeEl.setAttribute('aria-valuetext', ariaText);
    }

    const decBtn = root.querySelector('[data-dsp-step="-1"]');
    if (decBtn) decBtn.disabled = (!isModified && model.p0 <= 0) || (isModified && pctInt <= 0);
    const incBtn = root.querySelector('[data-dsp-step="1"]');
    if (incBtn) incBtn.disabled = isModified && pctInt >= 100;

    const resetBtn = root.querySelector('[data-dsp-reset]');
    if (resetBtn) {
      resetBtn.textContent = isModified ? `还原晨估 ${priorText}` : `晨间估 ${priorText}`;
      resetBtn.classList.toggle('is-on', !isModified);
      resetBtn.classList.toggle('is-restore', isModified);
      resetBtn.setAttribute('aria-pressed', String(!isModified));
    }
    root.querySelectorAll('[data-dsp-set]').forEach(btn => {
      const on = isModified && Number(btn.dataset.dspSet) === pctInt;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    });

    const listEl = root.querySelector('[data-dsp-list]');
    if (listEl) listEl.innerHTML = renderRowsHTML(model, ev, activeId, exactPrior);

    const insEl = root.querySelector('[data-dsp-insight]');
    if (insEl) insEl.innerHTML = renderInsightInner(model, ev, activeId, exactPrior);

    if (focusSel) {
      const target = root.querySelector(focusSel);
      if (target && !target.disabled) target.focus({preventScroll: true});
    }
  }

  // 事件委托：仅处理 [data-dsp-root] 内自有 data-dsp-* 控件，绝不触碰提交、翻页或读档。
  document.addEventListener('input', e => {
    const range = e.target.closest?.('[data-dsp-range]');
    if (!range || !cur) return;
    const root = range.closest('[data-dsp-root]');
    if (!root || root.dataset.dspSig !== cur.model.sig) return;
    const pct = Math.min(100, Math.max(0, Math.round(Number(range.value))));
    if (!Number.isFinite(pct)) return;
    cur.p = pct / 100;
    cur.exactPrior = false;
    syncDOM(true, '', root);
  });

  document.addEventListener('click', e => {
    const el = e.target.closest?.('[data-dsp-step],[data-dsp-set],[data-dsp-reset],[data-dsp-pick]');
    if (!el || !cur) return;
    const root = el.closest('[data-dsp-root]');
    if (!root || root.dataset.dspSig !== cur.model.sig) return;
    if (el.disabled) return;

    if (el.hasAttribute('data-dsp-step')) {
      const delta = Number(el.dataset.dspStep);
      const curPct = cur.p * 100;
      const next = delta > 0
        ? Math.min(100, (cur.exactPrior ? Math.floor(curPct) : Math.round(curPct)) + delta)
        : Math.max(0, (cur.exactPrior ? Math.ceil(curPct) : Math.round(curPct)) + delta);
      cur.p = next / 100;
      cur.exactPrior = false;
      syncDOM(false, `[data-dsp-step="${delta}"]`, root);
      return;
    }

    if (el.hasAttribute('data-dsp-set')) {
      const pct = Math.min(100, Math.max(0, Number(el.dataset.dspSet)));
      if (!Number.isFinite(pct)) return;
      cur.p = pct / 100;
      cur.exactPrior = false;
      syncDOM(false, `[data-dsp-set="${pct}"]`, root);
      return;
    }

    if (el.hasAttribute('data-dsp-reset')) {
      cur.p = cur.model.p0;
      cur.exactPrior = true;
      syncDOM(false, '[data-dsp-reset]', root);
      return;
    }

    if (el.hasAttribute('data-dsp-pick')) {
      const id = el.dataset.dspPick;
      cur.activeId = id && id === cur.activeId ? '' : id;
      syncDOM(false, id ? `[data-dsp-pick="${CSS.escape(id)}"]` : '[data-dsp-pick]', root);
    }
  });

  return {render, evaluate};
})();
