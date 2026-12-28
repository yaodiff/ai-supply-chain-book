// 车场签后「假如换个办法签」解释模块（稿 A：一车一行 · 价尺落点 + 40% 门槛 + 教学假设试算）。
// 只读当晨回传 b（ctx.before，含截至昨天的历史）与当天结算 r（仅对当晨有价差车辆使用 r.tests），不读未来、不改账、不修改引擎与存档。
const PricingBill = globalThis.PricingBill = (() => {
  "use strict";
  const {esc, tidy, int} = Fmt;

  let current = null; // {r, b, model}
  let sim = null;     // {carName, mode: 'hit' | 'miss' | null} | null

  const nw = s => `<span class="pb-num">${s}</span>`;
  const carId = name => nw(esc(name));
  const yuan = n => nw(`${int(n)} 元`);
  const pct1 = p => nw(`${(p * 100).toFixed(1)}%`);
  const fracPct = (num, den, p) => nw(`${num}/${den}（${(p * 100).toFixed(1)}%）`);
  const isBelow40 = (hits, n) => 5 * (hits + 1) < 2 * (n + 2);
  const isExact40 = (hits, n) => 5 * (hits + 1) === 2 * (n + 2);

  function choiceLabel(b, id) {
    return b.choices.find(c => c.id === id)?.label || '—';
  }
  function choiceNote(b, id) {
    return b.choices.find(c => c.id === id)?.note || '';
  }

  // 只从 b.history（截至昨天）提取指定车辆的历史报价，绝不读取今天 r.row 里的当日报价。
  function pastBidsOf(b, carName) {
    const bids = [];
    for (const h of (b.history || [])) {
      const cars = h?.row?.逐车;
      if (!cars) continue;
      for (const c of cars) {
        if (c.车号 === carName && c.买方上限 !== null && c.买方上限 !== undefined) {
          bids.push({day: h.day, ask: c.挂价, bid: c.买方上限, slot: c.车位});
        }
      }
    }
    return bids;
  }

  // 从 b.history 末日未退出且已完成整备的车辆，还原今晨在售车辆及其车位与同价车。
  function morningCarsOf(b) {
    const prev = b.history?.at(-1)?.row?.逐车 || [];
    const slowChoice = b.choices.find(c => c.id.endsWith('slow'));
    const slowNote = slowChoice?.note || '';
    const askBySlot = {};
    for (const m of slowNote.matchAll(/(\d+)号位挂(\d+)元/g)) {
      askBySlot[Number(m[1])] = Number(m[2]);
    }
    return prev.filter(c => !c.回款 && c.工日 === 2).map(c => ({
      name: c.车号,
      slot: c.车位,
      ask: askBySlot[c.车位] ?? c.挂价
    }));
  }

  function buildModel(r, b) {
    const hasSpeed = b.choices.some(c => c.id.endsWith('fast'));
    const hasOffer = b.choices.some(c => c.id.startsWith('buy-'));
    const listed = morningCarsOf(b);
    const slotByName = Object.fromEntries(listed.map(c => [c.name, c.slot]));
    const tests = (r.tests || []).map(t => ({
      ...t,
      slot: slotByName[t.name] ?? null,
      bids: pastBidsOf(b, t.name),
      below40: isBelow40(t.hits, t.n),
      exact40: isExact40(t.hits, t.n)
    }));
    const testedNames = new Set(tests.map(t => t.name));
    const samePriceCars = listed.filter(c => !testedNames.has(c.name));
    const realFast = tests.some(t => t.below40);
    const buyPrefix = hasOffer ? (b.advice.startsWith('buy-') ? '收车 · ' : '放弃 · ') : '';
    return {hasSpeed, hasOffer, listed, tests, samePriceCars, realFast, buyPrefix};
  }

  // 把重复出价合并为带次数的点，避免多笔同价报价叠在一起看不见。
  function groupBids(bids, slow) {
    const map = new Map();
    for (const item of bids) {
      const entry = map.get(item.bid) || {bid: item.bid, days: [], hit: item.bid >= slow};
      entry.days.push(item.day);
      map.set(item.bid, entry);
    }
    return [...map.values()].sort((a, b) => a.bid - b.bid);
  }

  function formatBidsSummary(t) {
    const bids = t.bids;
    if (!bids.length) return '';
    if (bids.length <= 3) {
      return bids.map(x => {
        const hit = x.bid >= t.slow;
        return `<span class="pb-bid-item"><i class="pb-mini-dot ${hit ? 'is-hit' : 'is-miss'}" aria-hidden="true"></i>第 ${x.day} 天 ${yuan(x.bid)}（${hit ? '达慢价' : '低于慢价'}）</span>`;
      }).join('');
    }
    const vals = bids.map(x => x.bid);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const range = lo === hi ? yuan(lo) : `${nw(`${int(lo)}–${int(hi)} 元`)}`;
    const detail = bids.map(x => `第 ${x.day} 天 ${int(x.bid)} 元（${x.bid >= t.slow ? '达慢价' : '未达'}）`).join('；');
    return `<span class="pb-bid-item">此前 ${nw(`${bids.length} 笔`)}：${range}（达慢价 ${nw(`${t.hits}/${t.n}`)}）</span>
      <details class="pb-bid-more"><summary>展开全部 ${bids.length} 笔历史报价</summary><p>${esc(detail)}。</p></details>`;
  }

  function renderRuler(t, simBid) {
    const hasBids = t.bids.length > 0 || simBid != null;
    if (!hasBids) {
      return `<div class="pb-empty-bids">
        <span class="pb-gap-strip">快档 ${yuan(t.fast)} <i aria-hidden="true">← 差 ${yuan(t.slow - t.fast)} →</i> 慢档 ${yuan(t.slow)}</span>
        <span class="pb-empty-tag">此前暂无买家报价（${nw('0 笔')}）</span>
      </div>`;
    }

    const allVals = [t.fast, t.slow, ...t.bids.map(x => x.bid)];
    if (simBid != null) allVals.push(simBid);
    const minV = Math.min(...allVals), maxV = Math.max(...allVals);
    const span = Math.max(maxV - minV, t.slow - t.fast, 1000);
    // 映射到 9%..91%，两端留出圆点与微标签空间，防止裁切。
    const pos = v => 9 + (v - minV) / span * 82;
    const xFast = pos(t.fast), xSlow = pos(t.slow);
    const grouped = groupBids(t.bids, t.slow);

    const dotsHtml = grouped.map(g => {
      const x = pos(g.bid);
      const cls = g.hit ? 'is-hit' : 'is-miss';
      const cnt = g.days.length > 1 ? `<span class="pb-dot-cnt" aria-hidden="true">×${g.days.length}</span>` : '';
      return `<span class="pb-dot ${cls}" style="left:${x.toFixed(2)}%" title="第 ${g.days.join('、')} 天：${int(g.bid)} 元（${g.hit ? '达慢价' : '低于慢价'}）">${cnt}</span>`;
    }).join('');

    const simDotHtml = simBid != null
      ? `<span class="pb-dot is-sim ${simBid >= t.slow ? 'is-sim-hit' : 'is-sim-miss'}" style="left:${pos(simBid).toFixed(2)}%" title="假设历史报价：${int(simBid)} 元（${simBid >= t.slow ? '达慢价' : '低于慢价'}）"><span class="pb-sim-tag" aria-hidden="true">假设</span></span>`
      : '';

    const ariaLabel = `${t.name} 价格落点：快档 ${int(t.fast)} 元，慢档 ${int(t.slow)} 元，` +
      (t.bids.length ? `此前 ${t.bids.length} 笔报价中 ${t.hits} 笔达到慢价` : '此前无历史报价') +
      (simBid != null ? `；另含 1 笔假设历史报价 ${int(simBid)} 元` : '');

    return `<div class="pb-ruler-wrap">
      <div class="pb-ruler-cap">
        <span>此前报价落点（不含今天）</span>
        <span class="pb-key-ticks"><span><i class="pb-key-line is-fast" aria-hidden="true"></i>快 ${nw(int(t.fast))}</span><span><i class="pb-key-line is-slow" aria-hidden="true"></i><b>慢 ${yuan(t.slow)}</b></span></span>
      </div>
      <div class="pb-ruler" role="img" aria-label="${esc(ariaLabel)}">
        <i class="pb-axis-line" aria-hidden="true"></i>
        <i class="pb-cut-band" style="left:${xFast.toFixed(2)}%;width:${Math.max(1.5, xSlow - xFast).toFixed(2)}%" aria-hidden="true"></i>
        <i class="pb-tick-fast" style="left:${xFast.toFixed(2)}%" aria-hidden="true"></i>
        <i class="pb-tick-slow" style="left:${xSlow.toFixed(2)}%" aria-hidden="true"></i>
        ${dotsHtml}
        ${simDotHtml}
      </div>
      <div class="pb-ruler-legend">
        ${formatBidsSummary(t)}
        ${simBid != null ? `<span class="pb-bid-item is-sim-txt"><i class="pb-mini-dot is-sim ${simBid >= t.slow ? 'is-sim-hit' : 'is-sim-miss'}" aria-hidden="true"></i>假设：${yuan(simBid)}（${simBid >= t.slow ? '达慢价' : '低于慢价'}，不入历史）</span>` : ''}
      </div>
    </div>`;
  }

  function renderCarRow(t, activeSim) {
    const isTarget = activeSim && activeSim.carName === t.name;
    const simBid = isTarget ? (activeSim.mode === 'hit' ? t.slow : t.fast) : null;
    const effHits = isTarget ? t.hits + (activeSim.mode === 'hit' ? 1 : 0) : t.hits;
    const effN = isTarget ? t.n + 1 : t.n;
    const effP = (effHits + 1) / (effN + 2);
    const effBelow = isBelow40(effHits, effN);
    const effExact = isExact40(effHits, effN);

    const statusText = effBelow
      ? `低于 ${nw('40%')} · 触发快降`
      : effExact
        ? `恰好 ${nw('40%')} · 本车不触发`
        : `不低于 ${nw('40%')} · 本车不触发`;

    const probHeadLeft = isTarget
      ? `假设后达标 ${nw(`${effHits}/${effN}`)} → 平滑 <b class="${effBelow ? 'neg' : 'pos'}">${fracPct(effHits + 1, effN + 2, effP)}</b>`
      : `${t.n ? `历史达标 ${nw(`${t.hits}/${t.n}`)}` : '还没有报价'} → 平滑 <b class="${effBelow ? 'neg' : 'pos'}">${fracPct(t.hits + 1, t.n + 2, t.p)}</b>`;

    let formulaNote = '';
    if (isTarget) {
      formulaNote = `假设多 1 笔${activeSim.mode === 'hit' ? '达慢价' : '低于慢价'}后：${nw(`(${effHits}+1)÷(${effN}+2) = ${effHits + 1}/${effN + 2}`)}${effBelow ? `，低于 ${nw('40%')}` : effExact ? `，恰好 ${nw('40%')}，未低于门槛` : `，已不低于 ${nw('40%')}`}。`;
    } else if (t.n === 0) {
      formulaNote = `暂无报价，先验补达标、未达各 1 次：${nw('(0+1)÷(0+2) = 1/2')}。`;
    } else if (t.exact40) {
      formulaNote = `先验各补 1 次：${nw(`(${t.hits}+1)÷(${t.n}+2) = ${t.hits + 1}/${t.n + 2}`)}，须严格低于 ${nw('40%')} 才快降。`;
    } else if (t.n === 1) {
      formulaNote = `样本少，先验补达标、未达各 1 次：${nw(`(${t.hits}+1)÷(1+2) = ${t.hits + 1}/3`)}。`;
    } else {
      formulaNote = `先验各补 1 次：${nw(`(${t.hits}+1)÷(${t.n}+2) = ${t.hits + 1}/${t.n + 2}`)}。`;
    }

    const ghostMark = isTarget
      ? `<i class="pb-bar-prev" style="left:${(t.p * 100).toFixed(2)}%" title="原真实平滑值 ${(t.p * 100).toFixed(1)}%" aria-hidden="true"></i>`
      : '';

    return `<article class="pb-car${isTarget ? ' is-simulated' : ''}">
      <div class="pb-car-top">
        <span class="pb-car-name">${carId(t.name)}${t.slot ? `<small>${t.slot} 号位</small>` : ''}</span>
        <span class="pb-car-prices">慢 <b>${nw(int(t.slow))}</b> / 快 <b>${nw(int(t.fast))}</b> 元 <small>（差 ${nw(int(t.slow - t.fast))}）</small></span>
      </div>
      ${renderRuler(t, simBid)}
      <div class="pb-prob">
        <div class="pb-prob-head">
          <span class="pb-prob-txt">${probHeadLeft}</span>
          <span class="pb-status ${effBelow ? 'neg' : 'pos'}">${statusText}</span>
        </div>
        <div class="pb-bar" aria-hidden="true">
          <i class="pb-bar-fill ${effBelow ? 'is-low' : 'is-ok'}${isTarget ? ' is-sim' : ''}" style="width:${(effP * 100).toFixed(2)}%"></i>
          ${ghostMark}
          <i class="pb-thresh"></i>
        </div>
        <div class="pb-bar-scale" aria-hidden="true">
          <span class="s0">0%</span>
          <span class="s40">40% 快降门槛</span>
          <span class="s100">100%</span>
        </div>
        <p class="pb-formula">${formulaNote}</p>
      </div>
    </article>`;
  }

  function renderWhatIf(model, activeSim) {
    const tests = model.tests;
    if (!tests.length) return '';
    // 默认聚焦第一辆低于 40% 的车（最能演示翻转门槛），否则选第一辆。
    const defaultCar = (tests.find(t => t.below40) || tests[0]).name;
    const chosenName = activeSim?.carName || defaultCar;
    const target = tests.find(t => t.name === chosenName) || tests[0];

    const carPicker = tests.length > 1
      ? `<div class="pb-car-pick" role="group" aria-label="选择要试加假想报价的车辆">
          <span class="pb-pick-lbl">试加给：</span>
          ${tests.map(t => `<button type="button" class="pb-pick-btn${t.name === target.name ? ' is-on' : ''}" data-pb-car="${esc(t.name)}" aria-pressed="${t.name === target.name}">${carId(t.name)}${t.below40 ? `（低于 ${nw('40%')}）` : ''}</button>`).join('')}
        </div>`
      : '';

    const hitOn = activeSim && activeSim.carName === target.name && activeSim.mode === 'hit';
    const missOn = activeSim && activeSim.carName === target.name && activeSim.mode === 'miss';

    let resultHtml = '';
    if (activeSim && activeSim.mode) {
      const simHit = activeSim.mode === 'hit';
      const simBid = simHit ? target.slow : target.fast;
      const simHits = target.hits + (simHit ? 1 : 0);
      const simN = target.n + 1;
      const simP = (simHits + 1) / (simN + 2);
      const simBelow = isBelow40(simHits, simN);

      const otherStillLow = tests.filter(t => t.name !== target.name && t.below40);
      const simFast = simBelow || otherStillLow.length > 0;
      const flipped = simFast !== model.realFast;

      const realAct = `${model.buyPrefix}${model.realFast ? '快降' : '慢降'}`;
      const simAct = `${model.buyPrefix}${simFast ? '快降' : '慢降'}`;

      let whySame = '';
      if (!flipped && !simBelow && otherStillLow.length) {
        whySame = `${carId(target.name)} 为 ${pct1(simP)}，另一辆 ${otherStillLow.map(x => `${carId(x.name)}（${pct1(x.p)}）`).join('、')} 仍低于 ${nw('40%')}，全场动作仍为快降。`;
      } else if (!flipped && simFast) {
        whySame = `${carId(target.name)} 仍低于 ${nw('40%')} 门槛，全场动作不变。`;
      } else if (!flipped && !simFast) {
        whySame = `有价差车辆均不低于 ${nw('40%')} 门槛，全场仍守慢降。`;
      }

      resultHtml = `<div class="pb-sim-result" aria-live="polite">
        <p class="pb-sim-head"><b>多这笔报价会怎样？</b></p>
        <p class="pb-sim-line">${carId(target.name)} 多 1 笔 ${yuan(simBid)}（${simHit ? '达到慢价' : '低于慢价'}），达标率从 <b>${fracPct(target.hits + 1, target.n + 2, target.p)}</b> 变为 <b class="${simBelow ? 'neg' : 'pos'}">${fracPct(simHits + 1, simN + 2, simP)}</b>。</p>
        <p class="pb-sim-action">全场原建议 <b>${esc(realAct)}</b> → 假设后 <b class="${simFast ? 'neg' : 'pos'}">${esc(simAct)}</b>${flipped ? '' : '（未变）'}。${whySame}</p>
        <p class="pb-sim-warn">假设只用来试算。报价记录、成交和现金都不变。</p>
        <button type="button" class="pb-reset" data-pb-reset>撤掉假设</button>
      </div>`;
    }

    return `<section class="pb-whatif${activeSim?.mode ? ' is-active' : ''}" aria-label="试加一笔假想历史报价">
      <div class="pb-whatif-head">
        <h3>试加一笔历史报价</h3>
        <span class="pb-whatif-badge">教学假设 · 不改账</span>
      </div>
      <p class="pb-whatif-prompt">给 ${carId(target.name)} 补一笔报价，模型会改主意吗？</p>
      ${carPicker}
      <div class="pb-whatif-btns" role="group" aria-label="选择假设报价方向">
        <button type="button" class="pb-btn${hitOn ? ' is-on' : ''}" data-pb-sim="hit" data-pb-target="${esc(target.name)}" aria-pressed="${!!hitOn}">+ 1 笔达到慢价（${yuan(target.slow)}）</button>
        <button type="button" class="pb-btn${missOn ? ' is-on' : ''}" data-pb-sim="miss" data-pb-target="${esc(target.name)}" aria-pressed="${!!missOn}">+ 1 笔低于慢价（${yuan(target.fast)}）</button>
      </div>
      ${resultHtml}
    </section>`;
  }

  function renderTrio(r, b, model) {
    const myNote = choiceNote(b, r.id);
    const aiNote = choiceNote(b, b.advice);
    const aiLabel = choiceLabel(b, b.advice);
    const baseLabel = choiceLabel(b, b.baseMove);
    const aiIsFast = b.advice.endsWith('fast');
    return `<ul class="pb-trio">
      <li>
        <i class="pb-mark is-me" aria-hidden="true"></i>
        <span class="pb-who">你（实签）</span>
        <b class="pb-act">${esc(r.action)}</b>
        ${myNote ? `<span class="pb-sub">${tidy(myNote)}</span>` : ''}
      </li>
      <li>
        <i class="pb-mark is-ai" aria-hidden="true"></i>
        <span class="pb-who">${tidy(b.modelName)}（模型）</span>
        <b class="pb-act${aiIsFast ? ' neg' : ''}">${esc(aiLabel)}</b>
        ${aiNote ? `<span class="pb-sub">${tidy(aiNote)}</span>` : ''}
      </li>
      <li>
        <i class="pb-mark is-base" aria-hidden="true"></i>
        <span class="pb-who">${tidy(b.baseName)}（基准）</span>
        <b class="pb-act">${esc(baseLabel)}</b>
        <span class="pb-sub">能收就收，始终 14 天一档慢降</span>
      </li>
    </ul>`;
  }

  function buildHTML(r, b, model, activeSim) {
    // 1. 当天没有快慢调价选项（例如无车挂牌，只决定收车/放弃）→ 精简呈现，不画空图。
    if (!model.hasSpeed) {
      return `<div class="pb-root" data-pb-root>
        <p class="pb-lead"><b>看你今早这本账。</b>两种办法的单没有真的发出去。</p>
        ${renderTrio(r, b, model)}
        <p class="pb-brief-note">今天场内还没有挂牌在售的车，只决定是否收车；两种办法在车位与资金足够时都按基准收车，暂不涉及快慢调价。</p>
      </div>`;
    }

    // 2. 有挂牌车但全部快慢同价（r.tests 为空）→ 明确区分「无价差」与「无样本」，省略概率条与试算。
    if (!model.tests.length) {
      const carsText = model.listed.map(c => `${c.slot} 号位 ${carId(c.name)}（慢/快同挂 ${yuan(c.ask)}）`).join('；');
      return `<div class="pb-root" data-pb-root>
        <p class="pb-lead"><b>看你今早这本账。</b>两种办法的单没有真的发出去。</p>
        ${renderTrio(r, b, model)}
        <div class="pb-same-only">
          <b>今天没有快慢价差，不进达标率测算。</b>
          <p>${carsText ? `${carsText}。` : ''}慢档与快档挂价相同，模型直接沿用慢降（这属于今日无价差，与「有价差但暂无报价」按 ${nw('50.0%')} 慢降不同）。</p>
        </div>
      </div>`;
    }

    // 3. 至少 1 辆车今晨有快慢价差（r.tests.length >= 1）
    const activeTargetSim = activeSim?.mode ? activeSim : null;
    const ruleLine = model.realFast
      ? `按原报价，${model.tests.filter(t => t.below40).map(t => carId(t.name)).join('、')} 的达标率低于 ${nw('40%')}，模型建议<b>全场快降</b>。`
      : model.tests.some(t => t.exact40)
        ? `按原报价，恰好 ${nw('40.0%')} 不触发，模型维持<b>慢降</b>。`
        : model.tests.every(t => t.n === 0)
          ? `按原报价，有价差的车还没收到过报价，按起始值 ${nw('50.0%')} 维持<b>慢降</b>。`
          : `按原报价，今日有价差车辆均不低于 ${nw('40%')}，模型维持<b>慢降</b>。`;

    const sameNote = model.samePriceCars.length
      ? `<p class="pb-same-note"><b>快慢同价，跳过。</b>${model.samePriceCars.map(c => `${c.slot} 号位 ${carId(c.name)} 慢/快同挂 ${yuan(c.ask)}`).join('；')}。</p>`
      : '';

    const offerNote = model.hasOffer
      ? '<span class="pb-offer-note">收车与否按车位与资金判定，以下核对快慢档。</span>'
      : '';

    return `<div class="pb-root" data-pb-root>
      <p class="pb-lead"><b>从你今早的车场出发。</b>另外两种定价只作比较。</p>
      ${renderTrio(r, b, model)}
      <p class="pb-verdict${model.realFast ? ' is-fast' : ' is-slow'}">${ruleLine}${offerNote}</p>
      <div class="pb-cars" role="region" aria-label="今晨有价差车辆的报价与 40% 门槛核对">
        ${model.tests.map(t => renderCarRow(t, activeTargetSim)).join('')}
      </div>
      ${sameNote}
      ${renderWhatIf(model, activeSim)}
      <p class="pb-foot">只在<b>有买家出价时</b>，估算出价达到慢价的概率。没报价的日子不计入，也不能据此推算每天的成交率。</p>
    </div>`;
  }

  function render(r, b) {
    if (!r || !b || !Array.isArray(b.choices) || b.choices.length <= 1) {
      current = null;
      sim = null;
      return '';
    }
    const model = buildModel(r, b);
    current = {r, b, model};
    // 每次翻页、撤回、切局或读档重绘回单，都自动清空假设试算，避免跨日残留。
    sim = null;
    return buildHTML(r, b, model, null);
  }

  function repaint(focusSel) {
    if (!current) return;
    const host = document.querySelector('[data-pb-root]');
    if (!host) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = buildHTML(current.r, current.b, current.model, sim);
    const nextEl = wrap.firstElementChild;
    host.replaceWith(nextEl);
    if (focusSel) nextEl.querySelector(focusSel)?.focus({preventScroll: true});
  }

  // 事件委托只响应 data-pb-* 按钮，不拦截提交、翻页、撤回或读档。
  document.addEventListener('click', e => {
    const root = e.target.closest?.('[data-pb-root]');
    if (!root || !current) return;

    const pickBtn = e.target.closest('[data-pb-car]');
    if (pickBtn) {
      const carName = pickBtn.dataset.pbCar;
      sim = sim?.mode ? {carName, mode: sim.mode} : {carName, mode: null};
      repaint(`[data-pb-car="${CSS.escape(carName)}"]`);
      return;
    }

    const simBtn = e.target.closest('[data-pb-sim]');
    if (simBtn) {
      const mode = simBtn.dataset.pbSim;
      const carName = simBtn.dataset.pbTarget;
      const same = sim && sim.carName === carName && sim.mode === mode;
      sim = same ? {carName, mode: null} : {carName, mode};
      repaint(`[data-pb-sim="${mode}"][data-pb-target="${CSS.escape(carName)}"]`);
      return;
    }

    const resetBtn = e.target.closest('[data-pb-reset]');
    if (resetBtn) {
      const targetName = sim?.carName;
      sim = null;
      repaint(targetName ? `[data-pb-sim="hit"][data-pb-target="${CSS.escape(targetName)}"]` : '[data-pb-sim="hit"]');
    }
  });

  return {render};
})();
