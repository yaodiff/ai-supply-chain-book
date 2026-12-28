;(() => {
  "use strict";
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const total = obj => sum(Object.values(obj));
  const combine = (a, b, sign) => Object.fromEntries(
    Object.keys(a).map(k => [k, a[k] + sign * (b[k] ?? 0)]));
  const diff = (a, b) => combine(a, b, -1);
  const signed = n => n > 0 ? "+" + n : String(n);
  const formula = obj => Object.entries(obj).filter(([, v]) => v)
    .map(([k, v]) => k + signed(v)).join("，") || "各项差额均为零";
  function check(ok) {
    if (!ok) throw new Error("账项未对平");
  }

  function shop(r, p, {history}) {
    const order = days => history[r.day - days - 1]?.boxes ?? 0;
    const bought = r.boxes * 6;
    check(r.arrived === order(2) * 6 && r.paid === order(3) * 36 &&
      r.transit === p.transit + bought - r.arrived &&
      r.stock === p.stock + r.arrived - r.sold - r.wasted &&
      r.payable === p.payable + bought * 6 - r.paid &&
      r.cash === p.cash + r.sold * 10 - r.paid);
    return {
      balance: {现金:r.cash, 现货:r.stock * 2, 在途:r.transit * 2, 应付:-r.payable},
      flow: {实售净增:r.sold * 8, 订货折价:-4 * bought, 报废:-2 * r.wasted},
      doc: {订箱:r.boxes, 到货:r.arrived, 到货订单日:r.arrived ? r.day-2 : null,
        付款:r.paid, 付款订单日:r.paid ? r.day-3 : null, 需求:r.demand, 实售:r.sold,
        报废:r.wasted, 其中收盘报废:r.closing, 在途:r.transit, 应付:r.payable}
    };
  }

  function chain(r, p) {
    const f = r.当日收付, stores = Object.values(r.当日各店);
    const count = k => sum(stores.map(x => x[k]));
    const sold = count("销量"), buy = count("采购下单");
    for (const [name, x] of Object.entries(r.当日各店)) {
      const last = p.当日各店?.[name];
      check(x.晨初 === (last?.晚存 ?? x.晨初) &&
        x.晨初 + x.采购签收 + x.调拨签收 - x.调出 - x.销量 === x.晚存 &&
        (last?.采购在途 ?? 0) + x.采购下单 - x.采购签收 === x.采购在途 &&
        (last?.调拨在途 ?? 0) + x.新调入发运 - x.调拨签收 === x.调拨在途);
    }
    check(count("晨初") === p.stock && count("晚存") === r.stock &&
      count("内部净收") === 0 && count("调出") === count("新调入发运") &&
      count("采购在途") === r.采购在途 && count("调拨在途") === r.调拨在途 &&
      f.运费 === count("调出") / 8 * 12 && f.迟到费 === r.调拨在途 / 8 * 6 &&
      f.采购款 === buy * 6 && f.销售收款 === sold * 10 && f.期初 === p.cash &&
      f.期末 === r.cash && r.cash === p.cash + sold * 10 - buy * 6 - f.运费 - f.迟到费);
    return {
      balance:{现金:r.cash, 在店:3*r.stock, 采购在途:3*r.采购在途, 调拨在途:3*r.调拨在途},
      flow:{实售净增:7*sold, 采购折价:-3*buy, 运费:-f.运费, 迟到费:-f.迟到费,
        期初折价:r.day === 1 ? -3*p.stock : 0},
      doc:{销量:sold, 采购件:buy, 采购在途:r.采购在途, 调拨在途:r.调拨在途,
        收付:f, 各店:r.当日各店}
    };
  }

  function lot(r, p, {cars}) {
    const x = r.row;
    const openingCost = sum([...cars.values()].map(c => c.cost));
    check(x.期初 === p.cash && x.期末 === r.cash &&
      x.留存 === sum([...cars.values()].map(c => (60-r.day+c.day)*45)));
    if (x.决定 === "买入") cars.set(x.来车, {cost:x.买款, day:r.day});
    check(cars.size === x.逐车.length);
    let retail = 0, forced = 0;
    for (const c of x.逐车) {
      const car = cars.get(c.车号);
      check(car && c.在库日 === r.day-car.day+1 && c.持有 === 45);
      if (c.状态 === "零售") {
        check(c.回款 === c.挂价 && c.买方上限 >= c.挂价);
        retail += c.回款;
      } else if (c.状态 === "到期退出") {
        check(c.在库日 === 60 && c.回款 === Math.floor(car.cost*80/100));
        forced += c.回款;
      } else check(c.回款 === 0);
      if (c.回款) cars.delete(c.车号);
    }
    const hold = 45*x.逐车.length, costs = [...cars.values()].map(c => c.cost);
    check(r.stock === cars.size && r.mark === sum(costs.map(n => Math.floor(n*95/100))) &&
      r.cash === p.cash + retail + forced - x.买款 - x.整备款 - hold);
    for (const [k, n] of Object.entries({retail, forced, buy:x.买款, repair:x.整备款, hold}))
      check(r[k] === (p[k] ?? 0) + n);
    return {
      balance:{现金:r.cash, 未售估值:r.mark},
      flow:{零售:retail, 到期回款:forced, 买款:-x.买款, 整备:-x.整备款,
        持有:-hold, 未售估值变动:r.mark-p.mark},
      doc:{...x, 日末占用买款:sum(costs), 占用买款变动:sum(costs)-openingCost, 未售估值:r.mark}
    };
  }

  const rules = {
    shop:[shop, {cash:1000, stock:24, transit:0, payable:0}, 1048],
    chain:[chain, {cash:3600, stock:205}, 4830],
    lot:[lot, {cash:155000, stock:0, mark:0}, 155000]
  };
  function ledger(scene, result, n) {
    const [audit, opening, initial] = rules[scene];
    const cars = new Map(), history = result.history;
    let cumulative = {}, previous = opening;
    check(history.length === n);
    return history.map((r, i) => {
      check(r.day === i+1);
      const {balance, flow, doc} = audit(r, previous, {history, cars});
      // 费用为零时也保持 JSON 往返一致。
      for (const group of [balance, flow]) {
        for (const key of Object.keys(group)) if (group[key] === 0) group[key] = 0;
      }
      const net = total(balance);
      cumulative = combine(flow, cumulative, 1);
      check(net === initial + r.delta && total(cumulative) === r.delta &&
        total(flow) === r.delta - (previous.delta ?? 0));
      if (i === n-1) check(["cash","stock","delta"].every(k => r[k] === result.player[k]));
      previous = r;
      return {day:r.day, action:r.action, stock:r.stock, net, delta:r.delta,
        change:total(flow), balance, flow, cumulative, doc};
    });
  }

  function compare(player, other, name, mode) {
    let last = 0, sign = 0, peak = 0;
    const keys = {firstAction:null, firstGap:null, overtake:null, behind:null,
      largestChange:null, end:player.length};
    const days = player.map((a, i) => {
      const b = other[i], gap = a.delta-b.delta, change = gap-last;
      const balance = diff(a.balance,b.balance), flow = diff(a.flow,b.flow);
      const cumulative = diff(a.cumulative,b.cumulative);
      check(total(balance) === gap && total(cumulative) === gap && total(flow) === change);
      if (a.action !== b.action) keys.firstAction ??= a.day;
      if (gap) keys.firstGap ??= a.day;
      if (gap > 0 && sign < 0) keys.overtake ??= a.day;
      if (gap < 0 && sign > 0) keys.behind ??= a.day;
      if (Math.abs(change) > peak) {
        peak = Math.abs(change);
        keys.largestChange = a.day;
      }
      if (gap) sign = Math.sign(gap);
      const previous = last;
      last = gap;
      return {day:a.day, gap, previous, change, balance, flow, cumulative,
        title:'第'+a.day+'天 · '+(gap ? (gap>0?'多':'少')+Math.abs(gap)+'元' : '持平'),
        detail:'上日差额'+signed(previous)+'元。当天'+formula(flow)+'，合计'+signed(change)+
          '元。日末按余额核对，'+formula(balance)+'，差额'+signed(gap)+'元。'};
    });
    const end = days.at(-1);
    return {name, mode, keys, days, gap:end.gap, title:(end.gap ? '比' : '与')+name+
      (end.gap ? (end.gap>0?'多':'少')+Math.abs(end.gap)+'元' : '持平'),
      detail:'累计按元核对，'+formula(end.cumulative)+'。'+end.detail};
  }

  // 只接受同一局上一次结账的动作。旧账与新账共用同一个按日核对方法。
  function comparePrior(api, scene, caseId, moves, player, prior) {
    const {from, moves: old} = prior;
    check(prior.scene === scene && prior.caseId === caseId &&
      Number.isInteger(from) && from >= 1 && from <= moves.length &&
      Array.isArray(old) && old.length === moves.length &&
      moves.slice(0, from - 1).every((token,i) => old[i] === token));
    const result = api.run(caseId, old.slice());
    check(result.done);
    const previous = ledger(scene, result, old.length);
    const vsPrior = compare(player, previous, "重签前的你", "重签对照");
    vsPrior.editDay = from;
    // “按同一办法往后走”只用于两边都明确交给同一规则的情形。
    const policy = moves[from];
    vsPrior.follow = ["@auto", "@book", "@base"].includes(policy) &&
      moves.slice(from).every((m,i) => m === policy && old[from+i] === policy) ? policy : null;
    return {previous, vsPrior};
  }

  globalThis.SCExplain = function SCExplain(scene, caseId, moves = [], prior = null) {
    const api = globalThis.SC?.[scene];
    if (!Object.hasOwn(rules,scene) || !api?.run) throw new Error("请先加载对应场景引擎");
    const result = api.run(caseId, moves);
    const n = moves.length;
    const meta = {scene, caseId, done:result.done, through:n, unit:api.unit,
      initial:rules[scene][2], notice:"合成教学局，差额仅限本局。"};
    try {
      const player = ledger(scene,result,n);
      if (!result.done) return { ...meta, verified:true, player };
      const rerun = token => ledger(scene,api.run(caseId,Array(n).fill(token)),n);
      const model = rerun("@auto"), base = rerun("@base");
      result.history.forEach((r,i) => check(r.aiDelta === model[i].delta && r.baseDelta === base[i].delta));
      check(result.ai.delta === model.at(-1).delta && result.base.delta === base.at(-1).delta);
      // 只凭显式操作序列认定换一笔，手填路径即使碰巧一致也不推断意图。
      const changes = moves.map((m,i) => m !== "@auto" ? i+1 : null).filter(Boolean);
      const single = changes.length === 1 &&
        player[changes[0]-1].action !== model[changes[0]-1].action;
      const vsModel = compare(player,model,result.modelName,single ? "单笔重算" : "路径比较");
      if (single) vsModel.editDay = changes[0];
      const extra = prior ? comparePrior(api,scene,caseId,moves,player,prior) : {};
      return {...meta, verified:true, player, model, base, vsModel, ...extra,
        vsBase:compare(player,base,result.baseName,"路径比较")};
    } catch {
      return {...meta, verified:false, player:[], error:"账项未能核实，暂不展示差额。"};
    }
  };
})();
