// 经营挑战。每天先签单，再看回单，翻页后进入下一天。所有金额来自引擎，回单来自 SCExplain。
;(() => {
  "use strict";
  const {esc, tidy, int, r2, rows} = Fmt;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const nums = s => (String(s).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const SCENES = {
    shop: {tab: '酸奶店', chapters: [3, 4, 14], token: '@base', rule: '按七日均值走到期末'},
    chain: {tab: '十店', chapters: [7, 8, 9], token: '@book', rule: '按书里的调拨规则走到期末'},
    lot: {tab: '车场', chapters: [10, 11, 27], token: '@book', rule: '按书里的快降走到期末'}
  };
  const app = {scene: 'shop', cases: {}, sessions: {}};
  const fresh = () => ({moves: [], parts: [], undo: [], reasons: {}, view: 'ask', raw: '', reason: '', error: '', run: null, end: {}, open: new Set(), desc: true});
  let ctx = null;

  function load() {
    const engine = SC[app.scene], caseId = app.cases[app.scene] ||= engine.cases[0];
    const session = app.sessions[app.scene + caseId] ||= fresh();
    const state = engine.run(caseId, session.moves.slice()), n = session.moves.length;
    // 只把已签的日子交给复盘函数。未到期末时它不返回对手和未来
    const x = SCExplain(app.scene, caseId, session.moves.slice(), state.done ? session.prior : null);
    const before = n && !state.done ? engine.run(caseId, session.moves.slice(0, -1)) : null;
    // 只给已结账且核实过的重签文件加标记，不写入操作和账本内容。
    const fileTag = x.vsPrior ? `-从第${x.vsPrior.editDay}天重签` : '';
    return {scene: app.scene, def: SCENES[app.scene], engine, caseId, session, state, x, before, n, fileTag};
  }
  const fact = (state, label) => state.facts.find(f => f.label === label) || {value: '', note: ''};

  // ── 签单、撤回、快进 ──
  const remember = label => {
    const s = ctx.session;
    s.undo.push({label, moves: s.moves, parts: s.parts, reasons: {...s.reasons},
      view: s.view, run: s.run, end: {...s.end}, prior: s.prior,
      ledgerDay: s.ledgerDay, open: new Set(s.open), desc: s.desc});
  };
  // parts 记每一步是亲签的一天还是一次快进，只供保存进度和重建撤回
  const whoOf = (token, scene, model) => token === '@auto' ? model : token === 'next' ? '没有要选的，直接翻过' : SCENES[scene].rule.replace(/^按|走到期末$/g, '');
  function advance(tokens, who) {
    const s = ctx.session, from = s.moves.length + 1, next = s.moves.concat(tokens);
    try { ctx.engine.run(ctx.caseId, next); } catch (e) { return fail(e.message); }
    remember(tokens.length > 1 || who ? '撤回这次快进' : `撤回第 ${from} 天的单`);
    if (!who && s.reason.trim()) s.reasons[from] = s.reason.trim();
    Object.assign(s, {moves: next, parts: s.parts.concat({token: tokens[0], days: tokens.length, fast: !!who}), raw: '', reason: '', error: '', end: {}, ledgerDay: null, view: 'receipt', run: who ? {from, to: next.length, who} : null});
    show(true);
  }
  function undo() {
    const s = ctx.session, last = s.undo.pop();
    if (!last) return;
    const day = last.moves.length + 1, note = s.reasons[day] || '';
    Object.assign(s, {moves: last.moves, parts: last.parts, reasons: last.reasons, view: last.view, run: last.run, raw: '', reason: last.view === 'ask' ? note : '', error: '', end: last.end || {}, prior: last.prior});
    Object.assign(s, {ledgerDay: last.ledgerDay, open: last.open || new Set(), desc: last.desc ?? true});
    show(true);
  }
  function redo(day) {
    if (!ctx.state.done || !Number.isInteger(day) || day < 1 || day > ctx.n) return;
    const s = ctx.session;
    remember('回到刚才的结账页');
    // 只在当前局内保留上次操作。保存文件、未结账回单和撤回后的日账都只读当前路径。
    s.prior = {scene: ctx.scene, caseId: ctx.caseId, from: day, moves: s.moves.slice()};
    let left = day - 1; const parts = [];
    for (const p of s.parts) if (left > 0) { parts.push({...p, days: Math.min(p.days, left)}); left -= p.days; }
    s.reasons = Object.fromEntries(Object.entries(s.reasons).filter(([d]) => +d < day));
    Object.assign(s, {moves: s.moves.slice(0, day - 1), parts, view: 'ask', raw: '', reason: '', error: '', run: null, end: {}});
    s.ledgerDay = null; s.open.clear(); show(true);
  }
  function restart() {
    remember('回到重开以前'); const s = ctx.session;
    Object.assign(s, {moves: [], parts: [], reasons: {}, view: 'ask', raw: '', reason: '', error: '', run: null, end: {}, prior: null, ledgerDay: null}); s.open.clear(); show(true);
  }

  // ── 填单 ──
  const cap = () => ctx.state.choices.length - 1;
  const only = () => ctx.state.choices.length === 1;
  function check() {
    const s = ctx.session, t = s.raw.trim();
    if (ctx.scene !== 'shop') return only() ? {id: ctx.state.choices[0].id} : ctx.state.choices.some(c => c.id === t) ? {id: t} : {error: '先选一项再签。'};
    if (!t) return {error: '先写下箱数再签。今天不要货，就填 0。'};
    if (!/^\d+$/.test(t)) return {error: `箱数只能写 0 到 ${cap()} 的整数，供应商不拆箱。`};
    if (+t > cap()) return {error: `可用款 ${int(nums(fact(ctx.state, '可用款').value)[0])} 元，今天最多签 ${cap()} 箱。`};
    return {id: String(+t)};
  }
  function fail(text) {
    ctx.session.error = text; paintPick();
    const el = $('[data-qty]') || $('input[name=move]'); if (el) { el.focus(); if (el.type === 'radio') el.closest('fieldset').classList.add('is-wrong'); }
  }
  // 以框里看得到的内容为准，先读一遍再签，不让旧值替读者签单
  function submit() {
    const q = $('[data-qty]'); if (q) ctx.session.raw = half(q.value);
    const c = check(); c.error ? fail(c.error) : advance([c.id]);
  }
  // 框里是空的就从 0 起加减。写错了就保留原样并提示，不替读者改数
  function step(by) {
    const t = ctx.session.raw.trim(), c = check();
    if (t && c.error) return fail(c.error);
    type(Math.min(cap(), Math.max(0, (t ? +c.id : 0) + by)));
  }
  // 点街区里的店也能排路线：先点发货店，再点收货店。只认今天列出的路线
  function tapStore(name) {
    const ways = ctx.state.choices.map(c => ({id: c.id, r: route(c.label)})).filter(c => c.r), from = ctx.m.hint?.from;
    const hit = from && from !== name && ways.find(w => w.r[0] === from && w.r[1] === name), out = ways.filter(w => w.r[0] === name), into = ways.filter(w => w.r[1] === name);
    const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join('、') + '或' + a.at(-1);
    ctx.m.hint = null;
    const only1 = hit || (out.length === 1 ? out[0] : !out.length && into.length === 1 ? into[0] : null);
    if (only1) return pick(only1.id);
    if (out.length) ctx.m.hint = {from: name, to: out.map(w => w.r[1])};
    ctx.m.say = out.length ? `从${name}店发车，再点${list(out.map(w => w.r[1]))}店` : into.length ? `送往${name}店，先点${list(into.map(w => w.r[0]))}店` : `${name}店今天没有列出的路线`;
    pick('');
  }
  function pick(raw) { ctx.session.raw = raw; const c = check(); ctx.session.error = ctx.scene === 'shop' && raw.trim() && c.error ? c.error : ''; paintPick(); }

  // ── 酸奶店 ──
  // 交期、效期取自 src/shop/engine.js 的规则。批次由已结账的实售按先到期先卖还原，与引擎晨报对不上就不标临期
  const LEAD = 2, LIFE = 5;
  function batches(history, day, opening) {
    const lots = [{start: 1, end: LIFE, qty: opening}];
    for (const h of history) {
      lots.push({start: h.day + LEAD, end: h.day + LEAD + LIFE - 1, qty: h.boxes * 6});
      let need = h.sold;
      for (const l of lots) if (l.start <= h.day && l.end >= h.day) { const q = Math.min(need, l.qty); l.qty -= q; need -= q; }
    }
    return {here: lots.filter(l => l.start <= day && l.end >= day && l.qty), next: lots.filter(l => l.start === day + 1).reduce((n, l) => n + l.qty, 0)};
  }
  function shopMorning(state, history) {
    const stock = nums(fact(state, '晨间现货').value)[0], lastDay = nums(fact(state, '晨间现货').note)[0], opening = SC.shop.run(ctx.caseId, []).player.stock;
    const {here, next} = batches(history, state.day, opening), sum = here.reduce((n, l) => n + l.qty, 0);
    const good = sum === stock && here.filter(l => l.end === state.day).reduce((n, l) => n + l.qty, 0) === lastDay;
    const [cost, price] = nums(fact(state, '最多可订').note), [box] = nums(state.hint.split('每箱')[1]), [arrived, paid, expired] = nums(state.hint);
    return {stock, lastDay, lots: good ? here : [{end: 0, qty: stock}], good, next, cost, price, box, arrived, paid, expired,
      past: nums(fact(state, '近七天实售').note), budget: nums(fact(state, '可用款').value)[0]};
  }
  const lids = n => Array.from({length: n}, () => '<svg aria-hidden="true"><use href="#lid" width="100%" height="100%"/></svg>').join('');
  const week = (past, today) => `<figure class="week"><div class="days" role="img" aria-label="最近七天从早到晚卖掉 ${past.join('、')} 瓶${today ? `，今天卖掉 ${today.sold} 瓶` : ''}">${past.map(n => `<div class="day"><b>${n}</b><div class="stack">${lids(n)}</div></div>`).join('')}<i class="now"></i>${today ? `<div class="day came"><b>${today.sold}</b><div class="stack">${lids(today.sold)}</div></div>` : '<div class="day wait"></div>'}<div class="day wait"></div><div class="day wait"></div></div>
    <div class="axis" aria-hidden="true"><i>七天前</i><i></i><i></i><i></i><i></i><i></i><i>昨天</i><i></i><i>今天</i><i>明天</i><i>后天</i></div><figcaption>最近七天每天卖掉的瓶数，一个罐盖是一瓶。</figcaption></figure>`;
  const both = fn => `<div class="wide">${fn(false)}</div><div class="narrow">${fn(true)}</div>`;

  const openingWeek = m => `<figure class="week op-week"><div class="op-week-head"><strong>近七天实售（瓶）</strong><span>只数卖掉的，非需求</span></div><div class="days" role="img" aria-label="最近七天从早到晚实际卖掉 ${m.past.join('、')} 瓶；今天和明天 0 瓶到货，靠现有 ${m.stock} 瓶开卖；后天早上到本次所订新货">${m.past.map(n => `<div class="day"><b>${n}</b><div class="stack">${lids(n)}</div></div>`).join('')}<i class="now"></i><div class="day wait op-tick" data-op-day="0"><small>0</small></div><div class="day wait op-tick" data-op-day="1"><small>0</small></div><div class="day wait op-tick op-tick-arrive" data-op-day="2"><small data-op-arrive-tick>—</small></div></div>
    <div class="axis" aria-hidden="true"><i>七天前</i><i></i><i></i><i></i><i></i><i></i><i>昨天</i><i></i><i>今天</i><i>明天</i><i>后天</i></div><figcaption>左起七列是每天实际卖掉的瓶数；虚线右接今、明、后三天到货瓶数。</figcaption></figure>`;

  const ask = {
    shop() {
      const {state} = ctx, d = state.day, m = shopMorning(state, state.history), late = d + LEAD > ctx.engine.days, first = d === 1;
      const story = first ? `槐荫小铺现有 <b>${m.stock} 瓶</b>，路上没货。今天订，<b>后天早上</b>到，第 ${d + 3} 天付款。`
        : `${m.arrived ? `今早到了 ${m.arrived} 瓶` : '今早没有到货'}${m.paid ? `，付掉 ${int(m.paid)} 元货款` : ''}${m.expired ? `，下架过期的 ${m.expired} 瓶` : ''}。柜里现在有 <b>${m.stock} 瓶</b>${m.lastDay ? `，其中 ${m.lastDay} 瓶今天最后一天卖` : ''}，明早${m.next ? `还会到 ${m.next} 瓶` : '没有货到'}。${late ? `今天订的第 ${d + LEAD} 天才到，这一局卖不上了。` : `今天订的<b>后天早上</b>到，第 ${d + 3} 天付款。`}`;
      ctx.m = m;
      const pick = `<span class="sr" id="qty-name">订货箱数</span><div class="qty"><span aria-hidden="true">我订</span><button type="button" data-act="dec" aria-label="减一箱">−</button><input data-qty id="qty" inputmode="numeric" autocomplete="off" aria-labelledby="qty-name" aria-describedby="pick-error"><button type="button" data-act="inc" aria-label="加一箱">+</button><span aria-hidden="true">箱</span></div>`;
      if (first) {
        return {title: '今天订几箱酸奶？', story, main: openingWeek(m),
          facts: `<ul class="terms op-terms"><li>每箱 <b>${m.box} 瓶 ${m.cost} 元</b></li><li>每瓶卖 <b>${m.price} 元</b></li><li>最多 <b>${cap()} 箱</b></li></ul>
            <dl class="op-sheet" data-op-sheet aria-live="polite">
              <div class="op-row" data-op-row="stock"><dt>今、明两天</dt><dd>0 瓶到货，靠现货 <b>${m.stock} 瓶</b>开卖<span class="op-sub">（今起可卖 ${LIFE} 天）</span></dd></div>
              <div class="op-row op-row-order" data-op-row="order"><dt><label for="qty">后天早到</label></dt><dd data-op-dd="arrive">等你填箱数<span class="op-sub">（第 3 天早上架，每箱 ${m.box} 瓶）</span></dd></div>
              <div class="op-row" data-op-row="money"><dt>额度与付款</dt><dd data-op-dd="money">可用 <b>${int(m.budget)} 元</b><span class="op-sub">（签单占额度，第 ${d + 3} 天早付款）</span></dd></div>
            </dl>`,
          pick,
          why: '我估计后天早上柜里还剩……', caption: '', narrowOnly: true, notes: [['实售', '只数卖掉的。卖光那天，想买没买到的人不在里面。'], [`最多 ${cap()} 箱`, '供应商不拆箱。不想订就填 0，也能签。'], ['保质', `现货从今天起能卖 ${LIFE} 天，新货从到店那天起能卖 ${LIFE} 天。`]]};
      }
      return {title: '今天订几箱酸奶？', story, main: week(m.past),
        facts: `<ul class="terms"><li>每箱 <b>${m.box} 瓶 ${m.cost} 元</b></li><li>每瓶卖 <b>${m.price} 元</b></li><li>可用 <b>${int(m.budget)} 元</b></li></ul>`,
        pick,
        why: '我估计后天早上柜里还剩……', caption: first ? '' : stockLine(flat(m.lots, d), m.lots, d, '今天最后一天'), narrowOnly: true, notes: [['实售', '只数卖掉的。卖光那天，想买没买到的人不在里面。'], [`最多 ${cap()} 箱`, '供应商不拆箱。不想订就填 0，也能签。'], ['保质', `现货${first ? `从今天起能卖 ${LIFE} 天` : '先卖先到期的'}，新货从到店那天起能卖 ${LIFE} 天。`]]};
    },
    chain() {
      const {state} = ctx, list = shops(), gap = Math.max(...list.map(s => s.plan - s.stock)), low = list.filter(s => s.plan - s.stock === gap);
      ctx.m = {list};
      const need = gap <= 0 ? '十家店的现货都够一天的计划。计划不是客流，今天有多少人来买，打烊才知道。'
        : low.length === 1 ? `离计划差得最多的是<b>${low[0].name}店</b>，差 ${gap} 件。` : `离计划差得最多的是${low.map(s => s.name).join('、')}店，各差 ${gap} 件。`;
      const [fare, fine] = nums(state.hint), box = 8;
      const order = Object.fromEntries(list.map((s, i) => [s.name, i])), at = n => list[order[n]];
      // 原选项按模型估分排序，还带估分和书例标记。签单前改按店名排列，只留货量
      const options = state.choices.map(c => ({id: c.id, route: route(c.label)})).sort((a, b) => !a.route ? -1 : !b.route ? 1 : order[a.route[0]] - order[b.route[0]] || order[a.route[1]] - order[b.route[1]]);
      return {title: state.prompt, story: `${state.day === 1 ? '十家店刚盘完点' : `今早${fact(state, '晨间在店').note}`}，一共有 <b>${fact(state, '晨间在店').value}</b>。${need}`, main: '',
        facts: `<ul class="terms"><li>一车 <b>${box} 件</b></li><li>运费 <b>${fare} 元</b></li><li>晚到再付 <b>${fine} 元</b></li><li>现金 <b>${int(nums(fact(state, '发车前现金').value)[0])} 元</b></li>${state.day > 1 ? `<li>采购在途 <b>${fact(state, '待收采购').value}</b></li><li>${fact(state, '估计晚到率').note}</li>` : ''}</ul>`,
        pick: routes(options.map(o => { const [a, b] = o.route || [], x = a && at(a).stock, y = b && at(b).stock; return o.route ? {id: o.id, name: `${a}店调给${b}店`, head: `${a}<i>→</i>${b}`, brief: `<span>${x}→${x - box}</span><span>${y}→${y + box}</span>`, note: `${a}店 ${x} 件，发后剩 <b>${x - box}</b><br>${b}店 ${y} 件，准时到有 <b>${y + box}</b>`} : {id: o.id, name: '今天不发车', head: '不发车', brief: '<span>运费 0 元</span>', note: '省下运费，<br>采购照常'}; }), '选一条路，或者停发'),
        why: '我觉得这一车……', notes: [['怎么看这张图', `店牌写的是现货和一天的计划。一只木箱 ${box} 件，地上的白框是一天的计划，框满一层够卖一天，多出来的往上摞。直接点图上的发货店，再点收货店，也能选路线。${gap > 0 ? '红框是离计划还差的部分。' : ''}`], ['规矩', state.hint]]};
    },
    lot() {
      const {state} = ctx, cars = bays(), src = fact(state, '今日车源'), o = nums(src.value), offer = o.length > 1 ? {name: `${ctx.caseId}-${String(state.day).padStart(3, '0')}`, price: o[0], repair: o[1]} : null;
      ctx.m = {cars, offer};
      if (globalThis.Bays) return Bays.ask(ctx, {cars, offer, fact, nums, only, routes});
      const tied = ctx.x.player.at(-1)?.doc?.日末占用买款 || 0;
      return {title: state.prompt, story: `${offer ? `今天有人开来一辆车，要价 <b>${int(offer.price)} 元</b>，修好还要 ${int(offer.repair)} 元。` : '今天门口没有来车。'}${tied ? `店里的车一共压着 ${int(tied)} 元买款。` : '两个车位都空着。'}`, main: quotes(),
        facts: `<ul class="terms"><li>可用 <b>${int(nums(fact(state, '可用现金').value)[0])} 元</b></li><li>空位 <b>${fact(state, '晨间空位').value.replace('个', ' 个')}</b></li><li>${offer ? `收这辆要备 <b>${int(nums(src.note.split('需')[1])[0])} 元</b>` : tidy(fact(state, '晨间空位').note)}</li></ul>`,
        pick: only() ? `<p class="single">${esc(state.choices[0].note)}，今天没有要选的。</p>` : routes(state.choices.map(c => ({id: c.id, name: '', head: esc(c.label), brief: '', note: tidy(c.note).replace(/，(?=\d+ ?号位)/g, '<br>')})), '选一种做法', 'plain-routes'),
        why: '我这样定，是因为……', button: only() ? '记下这一天' : '', notes: [['退出', '收进来满 60 天还没卖掉，当天按买款的八折退出。价牌上的横条走满就是 60 天。'], ['规矩', state.hint], ...(tied ? [['可用现金', `${fact(state, '可用现金').note}，这部分不能拿去买车。`]] : [])]};
    }
  };
  // 一条路一栏。手机上只写发收两店的前后件数，读屏仍念完整的话
  const routes = (list, legend, cls = '') => `<fieldset class="routes ${cls}" style="--n:${list.length}"><legend class="sr">${legend}</legend>${list.map(c => `<label><input type="radio" name="move" value="${esc(c.id)}" aria-describedby="pick-error">${c.name ? `<span class="sr">${esc(c.name)}</span>` : ''}<b class="way"${c.name ? ' aria-hidden="true"' : ''}>${c.head}</b>${c.brief ? `<span class="brief" aria-hidden="true">${c.brief}</span>` : ''}<span class="note-line">${c.note}</span></label>`).join('')}</fieldset>`;
  // 标题只在句读处换行，不把词拆开
  const clauses = t => esc(t).split(/(?<=[，；])/).map(x => `<span class="clause">${x}</span>`).join('');
  const route = label => { const r = /([甲乙丙丁戊己庚辛壬癸]) → ([甲乙丙丁戊己庚辛壬癸])/.exec(label || ''); return r && [r[1], r[2]]; };
  // 直接取发车前的晨报。画货架时还不能结算当天。
  function shops() {
    const list = ctx.state.morningStores;
    if (list.reduce((n, s) => n + s.stock, 0) !== nums(fact(ctx.state, '晨间在店').value)[0]) throw Error('各店晨间货量与合计不符');
    return list;
  }
  const lastBid = name => ctx.state.history.flatMap(h => h.row.逐车).filter(c => c.车号 === name && c.买方上限).at(-1)?.买方上限;
  const bays = () => [1, 2].map(slot => { const c = ctx.state.history.at(-1)?.row.逐车.find(c => c.车位 === slot && !c.回款); return c ? {name: c.车号, age: c.在库日 + 1, work: c.工日, ask: c.挂价, bid: lastBid(c.车号)} : null; });
  // 挂价和买家出价的过往记录，没有报价就不画
  function quotes() {
    const cards = ctx.m.cars.filter(Boolean).map(car => {
      const past = ctx.state.history.flatMap(h => h.row.逐车).filter(c => c.车号 === car.name && c.挂价), bids = past.filter(c => c.买方上限);
      if (!bids.length) return '';
      const cap = `<figcaption><b>${car.name}</b> 昨天挂 ${int(car.ask)}，最近有人出 ${int(car.bid)}</figcaption>`;
      if (past.length < 4) return `<figure>${cap}</figure>`;
      const W = 250, H = 76, all = past.map(c => c.挂价).concat(bids.map(c => c.买方上限)), hi = Math.max(...all), lo = Math.min(...all), span = hi - lo || 1, x = i => 4 + i / Math.max(1, past.length - 1) * (W - 8), y = v => 6 + (hi - v) / span * 64;
      return `<figure>${cap}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${car.name} 挂牌 ${past.length} 天，挂价从 ${past[0].挂价} 到 ${car.ask}，报价 ${bids.length} 次，最近 ${car.bid}"><path class="ask" d="${past.map((c, i) => (i ? `H${x(i).toFixed(1)}V` : `M${x(i)} `) + y(c.挂价).toFixed(1)).join('')}"/>${past.map((c, i) => c.买方上限 ? `<circle cx="${x(i).toFixed(1)}" cy="${y(c.买方上限).toFixed(1)}" r="3.4"/>` : '').join('')}</svg><p class="ends"><span>挂牌第 1 天</span><span>第 ${past.length} 天</span></p></figure>`;
    }).join('');
    return cards && `<div class="quotes">${cards}${cards.includes('<svg') ? '<p>线是每天的挂价，点是当天买家最多肯出的价。</p>' : ''}</div>`;
  }

  // ── 场景画 ──
  const flat = (lots, day) => lots.flatMap(l => Array(l.qty).fill(l.end === day ? 'last' : 'jar'));
  const shopPlate = (cells, slots, phase, stock) => both(narrow => Plates.shelf({cells, slots, narrow, phase, stock}));
  // 窄屏的货架放不下批次牌，用这句写清现货、期限和没画出来的瓶数
  function stockLine(cells, lots, day, last) {
    const real = lots.filter(l => l.qty), {goods, shown, rest} = Plates.fridge(cells), when = l => l.end === day ? last : `卖到第 ${l.end} 天`;
    const batch = !goods ? '柜里没有现货了。' : !real.every(l => l.end) ? `柜里现有 ${goods} 瓶。` : real.length === 1 ? `柜里现有 ${goods} 瓶，${when(real[0])}。` : `柜里现有 ${goods} 瓶：${real.map(l => `${l.qty} 瓶${when(l)}`).join('，')}。`;
    return batch + (rest ? `图上画了其中 ${shown} 瓶，另有 ${rest} 瓶没画。` : '');
  }
  function evening(r) {
    const {here, next} = batches(ctx.state.history, r.day, SC.shop.run(ctx.caseId, []).player.stock), lots = here.reduce((n, l) => n + l.qty, 0) === r.stock ? here : [{end: 0, qty: r.stock}];
    return {lots, next, cells: Array(r.sold).fill('sold').concat(flat(lots, r.day), Array(r.demand - r.sold).fill('miss'))};
  }
  const plate = {
    ask: {
      shop(id) {
        const m = ctx.m, d = ctx.state.day, n = id ? +id : 0;
        return shopPlate(flat(m.lots, d === 1 ? 0 : d), [{name: '今早', n: m.arrived / m.box, here: true, none: '没有到货'}, {name: '明天', n: m.next / m.box, none: '没有货到'}, {name: '后天', n, now: true, none: id ? '不订' : '等你签'}], 'morning', m.stock);
      },
      chain: id => both(narrow => Plates.town({hint: id ? null : ctx.m.hint, stores: ctx.m.list, route: route(ctx.state.choices.find(c => c.id === id)?.label), narrow})),
      lot: () => both(narrow => Plates.yard({bays: ctx.m.cars, offer: ctx.m.offer, narrow}))
    },
    receipt: {
      shop(r) {
        const {next, cells} = evening(r);
        return shopPlate(cells, [{name: '今早', n: r.arrived / 6, here: true, none: '没有到货'}, {name: '明天', n: next / 6, none: '没有货到'}, {name: '后天', n: r.boxes, none: '没有订'}], 'dusk', r.stock);
      },
      chain: r => both(narrow => Review.town(r.当日各店, r.action, narrow, r.当日收付.迟到费 > 0)),
      lot: r => both(narrow => Review.yard(r.row, narrow))
    }
  };

  // ── 回单 ──
  const label = (state, id) => { const c = state.choices.find(c => c.id === id), r = route(c?.label); return r ? `${r[0]}店调给${r[1]}店` : c?.label || '—'; };
  const vote = (who, what, why) => `<li><span>${who}</span><b>${what}</b><p>${why}</p></li>`;
  const receipt = {
    shop(r, b) {
      const e = evening(r), miss = r.demand - r.sold, how = p => `按${[...new Set(p.path.map(r2))].length === 1 ? `每天 ${r2(p.path[0])}` : `三天 ${p.path.map(r2).join('、')}`} 瓶估，到货那天开门剩 ${r2(p.available)} 瓶，还缺 ${r2(p.gap)} 瓶。`;
      return {title: miss ? `今天卖出 ${r.sold} 瓶，还有 ${miss} 瓶没买到` : `今天卖出 ${r.sold} 瓶，柜里还剩 ${r.stock} 瓶`,
        main: b ? week(nums(fact(b, '近七天实售').note), r) : '', caption: `${r.sold ? `${miss ? '灰色' : ''}虚线是今天卖掉的 ${r.sold} 瓶。` : '今天没有卖出。'}${miss ? `橘色虚线是没买到的 ${miss} 瓶。` : ''}<span class="${r.day === 1 ? '' : 'only-narrow'}">${stockLine(e.cells, e.lots, r.day, '明早下架')}</span>`,
        votes: b && (globalThis.Comparison ? Comparison.receiptVotes(r, b, ctx.session) : vote('你', r.boxes ? `${r.boxes} 箱` : '不订', r.boxes ? `第 ${r.day + LEAD} 天早上到 ${r.boxes * 6} 瓶。` : '没有新货上路。') + vote(tidy(b.baseName), `${r.baseline.boxes} 箱`, how(r.baseline)) + vote(tidy(b.modelName), `${r.forecast.boxes} 箱`, how(r.forecast))),
        tail: '只看今天，还说不准谁订得对。这批货要等到店那天才见分晓。'};
    },
    chain(r, b) {
      const all = Object.values(r.当日各店), need = all.reduce((n, s) => n + s.需求, 0), sold = all.reduce((n, s) => n + s.销量, 0), go = route(r.action.replace('→', ' → '));
      return {title: need > sold ? `十店卖出 ${sold} 件，还有 ${need - sold} 件没买到` : `十店卖出 ${sold} 件，没有人空手走`, main: `<section class="by-day"><h2>今天谁卖光了</h2>${Review.bars(r.当日各店)}<details class="check"><summary>逐店看开门、想买、卖出和在途</summary>${Review.stores(r.当日各店)}</details></section>`,
        caption: go ? `${go[0]}店发往${go[1]}店的一箱${r.当日收付.迟到费 ? '晚到了，另付 6 元，明早才能上架。' : '当天就到了。'}` : '今天没有发车。门前是打烊后还剩的货。',
        votes: b && (globalThis.DispatchBill ? DispatchBill.render(r, b) : vote('你', go ? `${go[0]}店调给${go[1]}店` : '不发车', r.当日收付.运费 ? `付了 ${r.当日收付.运费} 元运费${r.当日收付.迟到费 ? `和 ${r.当日收付.迟到费} 元晚到费` : ''}。` : '没有运费。') + vote(tidy(b.modelName), label(b, b.advice), tidy(b.why)) + vote(tidy(b.baseName), '不发车', '每天都不调，只靠采购补货。')),
        tail: '一天的客流有高有低，发车值不值要看到期末。'};
    },
    lot(r, b) {
      const out = r.row.逐车.filter(c => c.回款), sum = out.map(c => `${c.车号} ${c.状态 === '零售' ? '卖掉了' : '到期退出'}，收回 ${int(c.回款)} 元`).join('；');
      return {title: sum || (r.row.买款 ? `收下 ${r.row.来车}，付了 ${int(r.row.买款 + r.row.整备款)} 元` : r.row.逐车.length ? '今天没有车卖掉' : '今天两个车位都空着'), main: '',
        caption: r.row.逐车.length ? `${r.row.逐车.length} 辆车今天共付持有费 ${45 * r.row.逐车.length} 元。` : '没有车在场，今天不付持有费。',
        votes: b && b.choices.length > 1 && (globalThis.PricingBill ? PricingBill.render(r, b) : vote('你', esc(r.action), '') + vote(tidy(b.modelName), label(b, b.advice), tidy(b.why)) + vote(tidy(b.baseName), label(b, b.baseMove), '能收就收，一直用慢降。')),
        tail: ''};
    }
  };

  // ── 页面 ──
  // 签后在原来的「接着读」位置给出与这一单相配的小节，签前仍从章首读起。
  const receiptSections = {
    'C01/1/7': '失败边界与加练',
    'C07/4/7': '只改到货时间　发车之前与之后',
    'H02/1/3': '对单　用七日均值复算首单',
    'H02/1/14': '亲手训练一棵树',
    'L05/14/11': '手算第一步，找回本门槛'
  };
  const chapters = () => {
    const links = ctx.def.chapters.map(n => {
      const section = ctx.session.view === 'receipt' && !ctx.session.run && receiptSections[ctx.caseId+'/'+ctx.n+'/'+n];
      const from = section ? ` data-study-heading="${esc(section)}"` : '';
      return `<button type="button" data-chapter="${n}"${from}>第 ${String(n).padStart(2, '0')} 章　${esc(section || window.chapterTitle(n))}</button>`;
    });
    if (ctx.caseId === 'C07' && ctx.n === 4 && ctx.session.view === 'receipt' && !ctx.session.run) {
      const title = '一趟车，算到第几天？';
      links.push(`<button type="button" class="c07-trail" data-chapter="4" data-study-heading="${title}">第 04 章　${title}</button>`);
    }
    return `<nav class="chapters" aria-label="接着读"><span>接着读</span>${links.join('')}</nav>`;
  };
  const back = () => { const u = ctx.session.undo.at(-1); return u ? `<button type="button" class="quiet" data-act="undo">${u.label}</button>` : ''; };
  const skip = () => { const left = ctx.engine.days - ctx.n; return left < 1 ? '' : `<details class="skip"><summary>不逐天签，往后快进</summary><p>中间的单会按你选的办法签掉，可以整段撤回。</p>${left > 7 ? `<button type="button" data-ff="@auto" data-days="7">跟${tidy(ctx.state.modelName)}走 7 天</button>` : ''}<button type="button" data-ff="@auto" data-days="${left}">跟${tidy(ctx.state.modelName)}走到期末</button><button type="button" data-ff="${ctx.def.token}" data-days="${left}">${ctx.def.rule}</button></details>`; };
  const save = () => ctx.n ? '<button type="button" class="quiet" data-act="progress">保存进度</button>' : '';
  const tools = () => `${origin()}<div class="tools">${back()}${swaps()}${ctx.n ? `<button type="button" class="quiet" data-act="restart">重开本局</button>${save()}<a class="quiet" href="#ledger">看日账</a>` : ''}</div>`;
  const head = (left, day) => `<p class="head"><span>${left}</span><span id="day-badge">${ctx.caseId} 局，第 ${day} / ${ctx.engine.days} 天</span></p>`;
  const notes = list => `<div class="notes">${list.map(([a, b]) => `<p class="note"><b>${esc(a)}</b>${tidy(b)}</p>`).join('')}</div>`;

  function askPage() {
    const p = ask[ctx.scene](), d = ctx.state.day, id = check().id;
    ctx.plate = plate.ask[ctx.scene];
    return `<article id="leaf" class="sheet ask">${stage(ctx.plate(id), `${head(`第 ${d} 天，开卖前`, d)}<h1 tabindex="-1" data-focus>${clauses(p.title)}</h1><p class="lede">${p.story}</p>`)}
      <form novalidate class="desk">${p.main ? `<div class="main">${p.main}</div>` : ''}<div class="decide">${p.facts}${ctx.scene === 'shop' ? '' : p.pick}
      <p class="sum" data-sum></p><div class="deck"><p class="err" id="pick-error" data-err role="alert"></p>${ctx.scene === 'shop' ? p.pick : '<p class="chosen" data-chosen></p>'}<button class="sign" type="submit" data-act="submit">${p.button || '签单'}</button>${p.extra || ''}</div>
      ${only() ? '' : `<label class="why">写一句理由，也可以空着<input data-why maxlength="60" autocomplete="off" placeholder="${p.why}"></label>`}${p.tail || ''}</div></form>
      <div class="below">${p.caption ? `<p class="key">${p.caption}</p>` : ''}${notes(p.notes)}${skip()}${tools()}${chapters()}</div></article>`;
  }
  // 一张通栏的画，标题压在天色里。手机上标题在上、画在下
  const stage = (art, words) => `<section class="stage"><header class="over">${words}</header><figure class="plate"><div id="plate">${art}</div></figure></section>`;
  function receiptPage() {
    const r = ctx.state.history.at(-1), run = ctx.session.run, p = receipt[ctx.scene](r, run ? null : ctx.before), day = ctx.x.player.at(-1), mine = ctx.session.reasons[r.day];
    // 跟在三方试算后，切换试算对象时保留同一处入口和返回焦点。
    const lesson = !run && receiptSections[ctx.caseId+'/'+r.day+'/14'];
    if (lesson && p.votes && globalThis.Comparison) {
      p.votes += `<button type="button" class="quiet train-now" data-study-page="ch14" data-study-heading="${esc(lesson)}">模型为何只订一箱？${esc(lesson)} →</button>`;
    }
    const impact = Evening.checkDispatch(ctx);
    const fareLesson = FareLesson.render(ctx);
    const jump = ctx.scene === 'lot' && only();
    const stamp = `<p class="stamp"><strong>${run ? `已签到第 ${run.to} 天` : '已签'}</strong></p>`, signed = `<p class="lede signed">${run ? `第 ${run.from} 至 ${run.to} 天按“${esc(run.who)}”签` : `你签的是${esc(ctx.scene === 'shop' ? r.action : label(ctx.before, ctx.session.moves.at(-1)))}。`}</p>`;
    return `<article id="leaf" class="sheet receipt">${stage(plate.receipt[ctx.scene](r), `${head(`第 ${r.day} 天，打烊后`, r.day)}<h1 class="second" tabindex="-1" data-focus>${clauses(p.title)}</h1>${signed}`)}
      <div class="below"><p class="key"><span>${p.caption}</span><button type="button" class="turn-early" data-act="turn-early" aria-label="翻到第 ${r.day + 1} 天">第 ${r.day + 1} 天 <span aria-hidden="true">→</span></button></p>${mine ? `<p class="mine">${esc(mine)}</p>` : ''}${ctx.scene === 'shop' ? '' : p.main}
      <div class="cols even">${impact ? `<div class="paid-order">` : ''}<section class="bill"><h2>第 ${r.day} 天的回单</h2>${stamp}${ctx.x.verified ? Review.doc[ctx.scene](day) : `<p class="err">${esc(ctx.x.error)}</p>`}</section>${impact ? `${impact}</div>` : ''}
      ${p.votes ? `<section>${ctx.scene === 'shop' ? p.main : ''}<h2>假如换个办法签</h2>${({shop:globalThis.Comparison, chain:globalThis.DispatchBill, lot:globalThis.PricingBill})[ctx.scene] ? p.votes : `<p class="fine tight">两种办法看的也是你今早这本账，它们的单没有真的发出去。</p><ul class="votes">${p.votes}</ul>`}</section>` : ''}</div>${p.tail ? `<p class="aside">${p.tail}</p>` : ''}
      <div class="deck next"><button class="sign" type="button" data-act="next">翻到第 ${r.day + 1} 天</button>${jump ? '<button type="button" class="quiet" data-act="jump">翻到下一个要拿主意的日子</button>' : ''}</div>
      ${fareLesson}${skip()}${tools()}${chapters()}</div></article>`;
  }
  function endPage() {
    const others = ctx.engine.cases.filter(c => c !== ctx.caseId);
    ctx.after = `${origin()}<div class="tools">${back()}${swaps()}<button type="button" class="quiet" data-act="restart">重开本局</button>${save()}${others.map(c => `<button type="button" class="quiet" data-case="${c}">换 ${c} 局</button>`).join('')}<a class="quiet" href="#ledger">看日账</a></div>${chapters()}`;
    ctx.stage = words => stage(plate.receipt[ctx.scene](ctx.state.history.at(-1)), words);
    if (ctx.x.verified) return Review.end(ctx);
    return `<article class="leaf left" id="leaf">${head('结账', ctx.engine.days)}<h1 tabindex="-1" data-focus>${esc(ctx.state.prompt)}</h1><p class="err">${esc(ctx.x.error)}</p>${ctx.after}</article>`;
  }

  function paintPick() {
    const s = ctx.session, c = check(), id = c.id, box = $('#plate');
    if (!$('form')) return;
    if (box && ctx.plate) box.innerHTML = ctx.plate(only() ? null : id);
    const err = $('[data-err]'); err.textContent = s.error;
    $$('[data-qty],input[name=move]').forEach(e => { e.setAttribute('aria-invalid', String(!!s.error)); if (e.type === 'radio') e.checked = e.value === s.raw; });
    if (!s.error) $('.routes')?.classList.remove('is-wrong');
    const sum = $('[data-sum]');
    if (ctx.scene === 'shop') {
      const m = ctx.m, n = +id, q = $('[data-qty]');
      q.classList.toggle('is-long', q.value.length > 3);
      const norm = id && s.raw.trim() !== id ? `按 ${id} 箱算，` : '';
      sum.innerHTML = id ? norm + (n ? `共 <b>${n * m.box}</b> 瓶，货款 <b>${int(n * m.cost)}</b> 元，签后可用 <b>${int(m.budget - n * m.cost)}</b> 元。` : '今天不订，货款 0 元。') : '写下箱数，这里会算出瓶数和货款。';
      const sheet = $('[data-op-sheet]');
      if (sheet) {
        sum.hidden = true;
        const tick = $('[data-op-arrive-tick]'), tickCell = tick?.closest('.op-tick-arrive');
        const arrive = $('[data-op-dd="arrive"]', sheet), money = $('[data-op-dd="money"]', sheet);
        const t = s.raw.trim(), over = !id && /^\d+$/.test(t) && +t > cap();
        sheet.classList.toggle('is-filled', Boolean(id));
        if (id) {
          const bottles = n * m.box, fee = n * m.cost, left = m.budget - fee;
          if (tick) tick.textContent = n ? `+${bottles}` : '0';
          tickCell?.classList.toggle('is-set', true);
          arrive.innerHTML = n ? `${norm}<b>到 ${bottles} 瓶</b>（${n} 箱）<span class="op-sub">，第 3 天早上架</span>` : `${norm}<b>0 瓶（不订）</b><span class="op-sub">，后天靠余货</span>`;
          money.innerHTML = n ? `占 <b>${int(fee)} 元</b> · 剩 <b>${int(left)} 元</b> · <b>第 4 天早付</b>` : `占 <b>0 元</b> · 仍 <b>${int(m.budget)} 元</b> · <b>不付款</b>`;
        } else if (s.error) {
          if (tick) tick.textContent = '!';
          tickCell?.classList.toggle('is-set', false);
          arrive.innerHTML = `<span class="neg">未成单，限填 0–${cap()} 的整箱数</span>`;
          money.innerHTML = over ? `<span class="neg">${+t <= 9999 ? `需 ${int(+t * m.cost)} 元，` : ''}超可用额度 ${int(m.budget)} 元</span>` : `可用 <b>${int(m.budget)} 元</b><span class="op-sub">（改好箱数后重算）</span>`;
        } else {
          if (tick) tick.textContent = '—';
          tickCell?.classList.toggle('is-set', false);
          arrive.innerHTML = `等你填箱数<span class="op-sub">（第 3 天早上架，每箱 ${m.box} 瓶）</span>`;
          money.innerHTML = `可用 <b>${int(m.budget)} 元</b><span class="op-sub">（签单占额度，第 4 天早付款）</span>`;
        }
      } else {
        sum.hidden = false;
      }
    }
    else {
      const o = ctx.state.choices.find(c => c.id === id), r = route(o?.label), chosen = $('[data-chosen]');
      sum.hidden = true;
      const [fare, fine] = nums(ctx.state.hint);
      chosen.innerHTML = ctx.scene === 'lot' && globalThis.Bays ? Bays.chosen(ctx, o, only()) : only() ? '没有要选的' : !o ? esc(ctx.m.say || '还没有选') : r ? `<b>${r[0]}店发往${r[1]}店，8 件</b><small>运费 ${fare} 元，晚到再付 ${fine} 元</small>` : ctx.scene === 'chain' ? '<b>今天不发车</b><small>运费 0 元</small>' : `<b>${esc(o.label)}</b>`;
    }
  }
  const view = () => ctx.state.done ? 'end' : ctx.session.view === 'receipt' && ctx.n ? 'receipt' : 'ask';
  function show(turn) {
    ctx = load();
    const v = view(), book = $('#book');
    book.className = `spread ${v} ${ctx.scene}`; book.dataset.view = v;
    book.innerHTML = {ask: askPage, receipt: receiptPage, end: endPage}[v]();
    if (v === 'receipt' && ctx.scene === 'chain' && $('.cash-check')) {
      const anchor = $('[data-dispatch-actual]');
      if (anchor) anchor.innerHTML = '<a class="quiet" href="#cash-day">回看这趟车和停发的差额 ↑</a>';
    }
    if (v === 'ask') { const q = $('[data-qty]'), w = $('[data-why]'); if (q) q.value = ctx.session.raw; if (w) w.value = ctx.session.reason; paintPick(); }
    $$('[data-scene]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scene === ctx.scene)));
    const pickCase = $('#case-select'); pickCase.innerHTML = ctx.engine.cases.map(c => `<option${c === ctx.caseId ? ' selected' : ''}>${c}</option>`).join('');
    ledger();
    if (turn) { window.scrollTo(0, 0); $('[data-focus]')?.focus({preventScroll: true}); }
  }
  // 日账有独立的滚动区。重排行时按日子找回位置，不复用另一种行高下的像素值。
  function ledger(keepTop = null) {
    const el = $('#ledger');
    el.hidden = !ctx.n;
    el.innerHTML = ctx.n ? Review.ledger(ctx) : '';
    alignLedger(keepTop);
  }
  function alignLedger(keepTop = null) {
    const day = ctx.session.ledgerDay;
    if (!day || day > ctx.n) return;
    const body = $('#ledger-body'), row = $(`[data-row="${day}"]`), tail = $('#note-' + day) || row;
    if (keepTop != null) body.scrollTop = keepTop;
    const box = body.getBoundingClientRect();
    const top = row.getBoundingClientRect().top - box.top - body.querySelector('thead').offsetHeight;
    const bottom = tail.getBoundingClientRect().bottom - box.bottom;
    if (keepTop == null || top < 0 || bottom > top) body.scrollTop += top;
    else if (bottom > 0) body.scrollTop += bottom;
  }
  // 读者可能已经手动滚到另一段。优先保留仍在眼前的选中日，否则取眼前第一行。
  function visibleDay() {
    const body = $('#ledger-body'), box = body.getBoundingClientRect();
    const top = box.top + body.querySelector('thead').offsetHeight, bottom = box.bottom;
    const selected = $('tr[aria-current]', body);
    if (selected && selected.getBoundingClientRect().top < bottom &&
        ($('#note-' + selected.dataset.row) || selected).getBoundingClientRect().bottom > top)
      return +selected.dataset.row;
    const rows = $$('[data-row]', body);
    const first = rows.find(row => row.getBoundingClientRect().top >= top - 1) || rows.at(-1);
    return +first.dataset.row;
  }
  function placeLedger(day, focus, local = false) {
    ctx.session.ledgerDay = day;
    if (ctx.scene === 'shop') ctx.session.cmpDay = day;
    ledger(local ? $('#ledger-body').scrollTop : null);
    const anchor = $(focus), row = $(`[data-row="${day}"]`), tail = $('#note-' + day) || row;
    anchor.focus({preventScroll: true});
    const bar = Math.max(0, $('.bar').getBoundingClientRect().bottom);
    const floor = $('.deck')?.getBoundingClientRect().top;
    if (!local || row.getBoundingClientRect().top < bar || tail.getBoundingClientRect().bottom > (floor > 0 ? floor : innerHeight))
      $('.ledger-nav').scrollIntoView({block: 'start'});
    anchor.scrollIntoView({block: 'nearest'});
  }
  function findDay() {
    const input = $('#ledger-day'), raw = half(input.value.trim());
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > ctx.n) {
      $('#ledger-error').textContent = ctx.n === 1 ? '只签了第 1 天，请填 1。' : `只能查已签的日子，请填 1 到 ${ctx.n} 之间的整数。`;
      input.setAttribute('aria-invalid', 'true'); input.focus(); return;
    }
    ctx.session.open.add(n);
    placeLedger(n, `[data-toggle="${n}"]`);
  }
  function openDay(day) { Object.assign(ctx.session.end, {day}); const y = scrollY; $('#book').innerHTML = endPage(); window.scrollTo(0, y); }

  // ── 进度文件 ──
  // 读入的一局放进新的记录里，原来那局连同没签的数整份留着，两边可以来回换
  let pending = null, ticket = 0;
  const origin = () => ctx.session.exercise ? '<p class="fine">这是练习局。点「进度」可以退出练习，回到原局。</p>' : ctx.session.fileMoves === ctx.session.moves ? `<p class="fine">从进度文件接上，已签 ${ctx.n} 天。理由不在文件里。</p>` : '';
  // 跨局放回后，暂存进度在目标局。只列从眼前这局换下来的记录，不重放其他局。
  function otherReads() {
    const links = [];
    for (const scene of Object.keys(SCENES)) {
      for (const caseId of SC[scene].cases) {
        const session = app.sessions[scene + caseId];
        const from = session?.next?.prev;
        if (session !== ctx.session && from?.scene === ctx.scene && from.caseId === ctx.caseId)
          links.push({scene, caseId, session});
      }
    }
    return links;
  }
  function swaps() {
    const buttons = [];
    const prev = ctx.session.prev;
    if (prev) buttons.push(`<button type="button" class="quiet" data-act="before">${ctx.session.exercise ? '退出练习，回到原局' : '放回读入前的进度'}（${SCENES[prev.scene].tab} ${prev.caseId}）</button>`);
    const routes = otherReads();
    if (ctx.session.next) routes.unshift(ctx);
    for (const {scene, caseId, session} of routes) {
      const days = session.next.moves.length;
      const target = session === ctx.session ? '' : ` data-parked="${scene + caseId}"`;
      buttons.push(`<button type="button" class="quiet" data-act="after"${target}>换回${SCENES[scene].tab} ${caseId}（${days ? `已签 ${days} 天` : '未签单'}）</button>`);
    }
    return buttons.join('');
  }
  const place = (scene, caseId) => [['场景', SCENES[scene].tab], ['局号', caseId]];
  function sheet(html, focus) { $('#progress-sheet').innerHTML = html; (focus && $(focus) || $('#progress-title')).focus(); }
  // 练习只带开门前的动作。这一单由读者签，预览不算当天行情。
  const exercises = [
    {scene: 'chain', caseId: 'C01', days: 0, name: '甲店缺一箱，谁来调？'},
    {scene: 'lot', caseId: 'L05', days: 13, token:'@auto', name: '两辆车在售，降价吗？'},
    {scene: 'chain', caseId: 'C07', days: 3, token:'@book', name: '这趟车，算哪几天？'}
  ];
  function exercisesMenu() {
    if (ctx.session.exercise) return '';
    const pendingLesson = exercises.find(e => app.sessions[e.scene + e.caseId]?.exercise);
    if (pendingLesson) return `<section class="exercises"><h3>还有一场练习</h3><button type="button" data-act="return-lesson" data-resume="${pendingLesson.caseId}"><b>回到${SCENES[pendingLesson.scene].tab} ${pendingLesson.caseId} 的试签</b><span>继续 →</span></button><p class="fine">退出这次练习后，可以再挑一天。</p></section>`;
    return `<section class="exercises"><h3>挑一天试签</h3>${exercises.map(e =>
      `<button type="button" data-act="exercise" data-lesson="${e.caseId}"><span><b>${e.name}</b><small>${SCENES[e.scene].tab} · ${e.caseId}</small></span><span>第 ${e.days + 1} 天 →</span></button>`).join('')}</section>`;
  }
  function exercisePreview(button) {
    const e = exercises.find(e => e.caseId === button.dataset.lesson);
    if (!e) return;
    // 取消仍在读的文件预览，防止迟到的异步回调替换这次选择。
    ticket++;
    const parts = e.days ? [{token:e.token, days:e.days, fast:true}] : [];
    pending = {exercise:true, fromCase:app.cases[e.scene], scene:e.scene, caseId:e.caseId, moves:Array(e.days).fill(e.token), parts};
    const source = e.token === '@book' ? '前三天按书中规则调货。轮到你了，想想今天要不要发车。' : e.days ? `前 ${e.days} 天由模型代签。先看旧报价，今天的价由你来定。` : '从开门时开始。选条路线，或者让车留在原地。';
    sheet(`<h2 id="progress-title" tabindex="-1">${SCENES[e.scene].tab} · 第 ${e.days + 1} 天</h2>
      <h3>${e.name}</h3><p>${e.caseId} 局。${source}</p>
      <p class="fine">原局和草稿会收好。练习结束，在「进度」里退出就能回来。想留下练习记录，退出前先保存。</p>
      <div class="choose"><button type="button" class="sign" data-act="progress-go">开始试签</button><button type="button" class="plain" data-act="exercise-back">返回</button></div>`);
  }
  function progressHome({error = '', done = ''} = {}) {
    pending = null;
    const routes = swaps();
    sheet(`<h2 id="progress-title" tabindex="-1">进度与试签</h2><p>刷新或关页会清空对局。想下次继续，请先保存。</p>
      ${routes ? `<section><h3>这一页暂存的对局</h3><div class="tools">${routes}</div></section>` : ''}
      ${!ctx.n && !error ? exercisesMenu() : ''}
      <section><h3>保存这一局</h3>${ctx.n ? `${rows([...place(ctx.scene, ctx.caseId), ['已签', `${ctx.n} 天，共 ${ctx.engine.days} 天`]])}<button type="button" class="sign" data-act="progress-save">保存进度文件</button>` : `<p>${SCENES[ctx.scene].tab} ${ctx.caseId} 局还没签单。</p>`}
      <p class="saved" role="status">${esc(done)}</p>${ctx.n ? '<p class="fine">只保存版本、局号和已签操作。草稿、理由和结果不写入文件。</p>' : ''}</section>
      <section><h3>接着上次的签</h3><p>先预览，确认后再换。</p><p class="err" role="alert">${error ? `${esc(error)}你现在的对局没有变。` : ''}</p><button type="button" class="plain" data-act="progress-pick">选进度文件</button></section>
      ${ctx.n || error ? exercisesMenu() : ''}
      <button type="button" class="quiet" data-act="progress-close">关上</button>`, error ? '[data-act=progress-pick]' : '');
  }
  function progressPreview(p) {
    pending = p;
    const total = SC[p.scene].days, n = p.moves.length, hand = p.parts.filter(x => !x.fast).length, old = app.sessions[p.scene + p.caseId], end = n === total;
    const stays = p.scene === app.scene && p.caseId === ctx.caseId ? '' : `你正在看的${SCENES[app.scene].tab} ${ctx.caseId} 局不受影响。`;
    const aside = old?.moves.length ? `这一页里的 ${p.caseId} 局已签到第 ${old.moves.length} 天，会先收起来，读入后还能放回。` : old && (old.raw || old.reason) ? `这一页里 ${p.caseId} 局还没签的那笔会先收起来，读入后还能放回。` : '';
    sheet(`<h2 id="progress-title" tabindex="-1">${end ? '打开这一局的结账页吗？' : '接着签这一局吗？'}</h2>
      ${rows([...place(p.scene, p.caseId), ['已签', `${n} 天，共 ${total} 天`], ['签法', [hand ? `亲签 ${hand} 天` : '', n - hand ? `快进 ${n - hand} 天` : ''].filter(Boolean).join('，')]])}
      <p>${end ? '这一局已经签完，打开就是结账页。' : `会翻到第 ${n} 天的回单，第 ${n + 1} 天还是空白，等你来签。`}${aside}${stays}${old?.next ? '上回换下来的那份读入进度不再保留。' : ''}</p>
      <div class="choose"><button type="button" class="sign" data-act="progress-go">${end ? '打开结账页' : '继续这一局'}</button><button type="button" class="plain" data-act="progress-close">先不换</button></div>`);
  }
  async function take(file) {
    const mine = ++ticket; let buffer;
    try { buffer = file.size > Progress.LIMIT ? {byteLength: file.size} : await file.arrayBuffer(); } catch { buffer = null; }
    if (mine !== ticket || !$('#progress').open) return;
    if (!buffer) return progressHome({error: '没能读取这个文件，请再选一次。'});
    try { progressPreview(Progress.decode(buffer)); } catch (e) { progressHome({error: e.message}); }
  }
  // 撤回记录按文件里的分段重建，亲签一天撤一天，快进整段撤
  function steppedBack({parts, moves, scene}, model) {
    let day = 0;
    const runs = parts.map(p => { const from = day + 1; day += p.days; return p.fast ? {from, to: day, who: whoOf(p.token, scene, model)} : null; });
    day = 0;
    const undo = parts.map((p, i) => { const at = day; day += p.days; return {label: p.fast ? '撤回这次快进' : `撤回第 ${at + 1} 天的单`, moves: moves.slice(0, at), parts: parts.slice(0, i), reasons: {}, view: p.fast && at ? 'receipt' : 'ask', run: p.fast && at ? runs[i - 1] : null}; });
    return {undo, run: runs.at(-1)};
  }
  function resume() {
    const p = pending; if (!p) return;
    pending = null;
    if (!Progress.sound(p)) return progressHome({error: Progress.MISMATCH});
    const key = p.scene + p.caseId, old = app.sessions[key] || fresh(), model = SC[p.scene].run(p.caseId, []).modelName;
    if (!p.exercise) old.next = null;
    const start = {...fresh(), moves:p.moves, parts:p.parts, prev:{session:old, scene:ctx.scene, caseId:ctx.caseId}, ...steppedBack(p, model)};
    app.sessions[key] = p.exercise ? {...start, exercise:true, fromCase:p.fromCase, view:'ask', run:null} : {...start, view:'receipt', fileMoves:p.moves};
    app.scene = p.scene; app.cases[p.scene] = p.caseId;
    $('#progress').close(); show(true);
  }
  function before() {
    const s = ctx.session, {session, scene, caseId} = s.prev;
    $('#progress').close();
    // 试签只临时借用这一个局号，不覆盖读者原来放回的文件和草稿。
    if (!s.exercise) session.next = s;
    else app.cases[ctx.scene] = s.fromCase;
    app.sessions[ctx.scene + ctx.caseId] = session; app.scene = scene; app.cases[scene] = caseId; show(true);
  }
  function after(button) {
    const key = button.dataset.parked;
    const target = key ? otherReads().find(r => r.scene + r.caseId === key) : ctx;
    if (!target?.session.next) return;
    const {scene, caseId, session} = target, loaded = session.next;
    $('#progress').close();
    // 保留目标局当前的订单和草稿。下次放回时仍回到点下按钮的那一局。
    session.next = null;
    loaded.prev = {session, scene: ctx.scene, caseId: ctx.caseId};
    app.sessions[scene + caseId] = loaded;
    app.scene = scene;
    app.cases[scene] = caseId;
    show(true);
  }

  // ── 事件 ──
  const steps = {
    dec: () => step(-1), inc: () => step(1),
    undo, restart, before, after,
    'return-lesson'(button) {
      const e = exercises.find(item => item.caseId === button.dataset.resume);
      if (!e || !app.sessions[e.scene + e.caseId]?.exercise) return;
      app.scene = e.scene; app.cases[e.scene] = e.caseId;
      $('#progress').close(); show(true);
    },
    exercise: exercisePreview, 'exercise-back': () => progressHome(),
    progress() { ticket++; progressHome(); $('#progress').showModal(); $('#progress-title').focus(); },
    'progress-save': () => progressHome({done: `已生成 ${Progress.save(ctx.scene, ctx.caseId, ctx.session.parts, ctx.fileTag)}，请到浏览器的下载位置看一眼。`}),
    'progress-pick': () => $('#progress-file').click(), 'progress-go': resume, 'progress-close': () => $('#progress').close(),
    'turn-early': () => steps.next(),
    next: () => { ctx.session.view = 'ask'; ctx.session.run = null; show(true); },
    redo: b => redo(+b.dataset.from),
    jump() { const m = ctx.session.moves.slice(); let s = ctx.state, k = 0; while (!s.done && s.choices.length === 1) { m.push(s.choices[0].id); k++; s = ctx.engine.run(ctx.caseId, m); } if (k) { advance(m.slice(ctx.n), whoOf('next')); if (!ctx.state.done) steps.next(); } }
  };
  const type = n => { $('[data-qty]').value = n; pick(String(n)); };
  document.addEventListener('click', e => {
    const store = ctx.scene === 'chain' && e.target.closest('.ask #plate [data-store]');
    if (store) return tapStore(store.dataset.store);
    const b = e.target.closest('button,[data-gapchart]'); if (!b || b.closest('#textbook') || b.disabled) return;
    const d = b.dataset;
    if (d.gapStep) {
      const next = ctx.session.end.day + Number(d.gapStep);
      if (next < 1 || next > ctx.n) return;
      const y = b.getBoundingClientRect().top;
      openDay(next);
      const step = $('.gap-nudge button[data-gap-step="' + d.gapStep + '"]');
      const target = step.disabled ? $('.gap-nudge [data-day]') : step;
      target.focus({preventScroll: true});
      window.scrollBy({top: target.getBoundingClientRect().top - y, behavior: 'instant'});
      return;
    }
    if (d.gapchart) { const r = b.getBoundingClientRect(); return openDay(Math.min(+d.gapchart, Math.max(1, Math.ceil((e.clientX - r.left) / r.width * +d.gapchart)))); }
    if (d.scene) { if (d.scene !== app.scene) { app.scene = d.scene; show(true); } }
    else if (d.case) { app.cases[app.scene] = d.case; show(true); }
    else if (d.studyPage) window.openChapter(d.studyPage.slice(2), b);
    else if (d.chapter) window.openChapter(d.chapter, b);
    else if (d.ff) advance(Array(+d.days).fill(d.ff), whoOf(d.ff, app.scene, ctx.state.modelName));
    else if (d.storeDay) {
      const next = +d.storeDay, forward = next > ctx.session.end.day;
      if (next < 1 || next > ctx.n) return;
      ctx.session.end.storeOpen = true;
      openDay(next);
      const bar = $('.store-turn'), step = bar.querySelector(forward ? 'button:last-child' : 'button:first-child');
      (step.disabled ? bar.querySelector('strong') : step).focus({preventScroll: true});
      bar.scrollIntoView({block: 'start'});
    }
    else if (d.day) {
      const from = b.closest('.turn') ? b.textContent : '', inLedger = b.closest('#ledger');
      if (inLedger) ctx.session.end.originDay = +d.day;
      openDay(+d.day);
      const t = from && $$('.turn button').find(x => x.textContent === from && !x.disabled) || $('#day-title');
      t.focus({preventScroll: true});
      if (inLedger) $('.right .head').scrollIntoView({block: 'start'});
      else if (!from) t.scrollIntoView({block: 'nearest'});
    }
    else if (d.returnLedger) {
      const day = +d.returnLedger;
      ctx.session.open.add(day);
      placeLedger(day, `#ledger [data-day="${day}"]`);
    }
    else if (d.cmpDetail && ctx.scene === 'shop') {
      const day = +d.cmpDetail;
      if (!Number.isInteger(day) || day < 1 || day > ctx.n) return;
      ctx.session.open.add(day);
      placeLedger(day, '[data-toggle="' + day + '"]');
    }
    else if (d.toggle) {
      const o = ctx.session.open, n = +d.toggle;
      o.has(n) ? o.delete(n) : o.add(n);
      placeLedger(n, `[data-toggle="${n}"]`, true);
    }
    else if (b.id === 'ledger-order') {
      ctx.session.desc = !ctx.session.desc;
      placeLedger(ctx.session.desc ? ctx.n : 1, '#ledger-order');
    }
    else if (b.id === 'ledger-expand-all') {
      const day = visibleDay(), o = ctx.session.open, h = ctx.state.history, all = h.every(r => o.has(r.day));
      o.clear(); if (!all) h.forEach(r => o.add(r.day));
      placeLedger(day, '#ledger-expand-all');
    }
    else if (b.id === 'export-ledger') window.exportLedger(ctx);
    else if (b.id === 'theme-toggle') theme(document.documentElement.dataset.theme !== 'dark');
    else if (d.act && steps[d.act]) steps[d.act](b);
  });
  document.addEventListener('toggle', e => {
    if (e.target.matches('#book .period') && e.target.isConnected) ctx.session.end.period = e.target.open;
    if (e.target.matches('#book .by-store') && e.target.isConnected) ctx.session.end.storeOpen = e.target.open;
  }, true);
  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'ledger-find') findDay();
    else if (e.target.matches('#book form')) submit();
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'ledger-day') return;
    e.target.removeAttribute('aria-invalid');
    $('#ledger-error').textContent = '';
  });
  document.addEventListener('input', e => { const t = e.target; if (t.matches('[data-why]')) ctx.session.reason = t.value; if (t.matches('[data-qty]') && !e.isComposing) pick(half(t.value)); });
  document.addEventListener('compositionend', e => { if (e.target.matches('[data-qty]')) pick(half(e.target.value)); });
  const half = s => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248));
  document.addEventListener('change', e => {
    if (e.target.name === 'move') { if (ctx.m.hint) ctx.m.hint = null; ctx.m.say = ''; pick(e.target.value); }
    if (e.target.name === 'vs') { ctx.session.end.vs = e.target.value; const y = scrollY; $('#book').innerHTML = endPage(); window.scrollTo(0, y); $('input[name=vs]:checked').focus({preventScroll: true}); }
    if (e.target.id === 'progress-file') { const file = e.target.files[0]; e.target.value = ''; if (file) take(file); }
    if (e.target.id === 'store-choice') {
      Object.assign(ctx.session.end, {store: e.target.value, storeOpen: true});
      openDay(ctx.session.end.day);
      $('#store-choice').focus({preventScroll: true});
      $('.store-choice').scrollIntoView({block: 'start'});
    }
    if (e.target.id === 'case-select') { app.cases[app.scene] = e.target.value; show(); }
  });
  // 理由框里的回车只跳到箱数。组词中的回车、长按连发都不签单
  document.addEventListener('keydown', e => {
    if ($('dialog[open]')) return;
    if (e.key === 'Enter' && e.repeat && e.target.closest('#ledger')) { e.preventDefault(); return; }
    if (e.key === 'Enter' && e.target.matches('input')) {
      const composing = e.isComposing || e.keyCode === 229;
      if (composing || e.repeat || e.target.matches('[data-why]')) e.preventDefault();
      if (!composing && e.target.matches('[data-why]')) ($('[data-qty]') || $('input[name=move]')).focus();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.target.matches('input,select')) { e.preventDefault(); undo(); }
  });
  function theme(dark) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'; $('#theme-toggle').textContent = dark ? '浅色' : '深色';
    try { localStorage.setItem('ai-sc-theme', dark ? 'dark' : 'light'); } catch { /* 隐私模式下不记住配色 */ }
  }
  $('#progress').addEventListener('close', () => {
    if ($('#progress').open) return;
    pending = null; ticket++;
    $('#progress-sheet').replaceChildren();
  });
  // 窄屏与宽屏的行高不同。转屏时只定位表内的选中日，不重建输入框。
  matchMedia('(max-width: 899px)').addEventListener('change', () => alignLedger());
  let saved; try { saved = localStorage.getItem('ai-sc-theme'); } catch { /* 同上 */ }
  document.body.insertAdjacentHTML('afterbegin', Art.defs + Goods.defs + Dairy.defs);
  theme(saved === 'dark'); show();
})();
