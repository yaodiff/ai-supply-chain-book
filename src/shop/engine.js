;(() => {
  "use strict";
  const days = 30, box = 6, cost = 6, price = 10, value = 2;
  const lead = 2, pay = 3, life = 5, opening = 24, cash = 1000;
  const initial = cash + opening * value, perBox = box * cost;
  const past = [8,9,7,9,11,16,15, 8,8,9,10,12,15,14,
                7,9,8,10,11,17,16, 8,10,8,9,12,16,15];
  // match/demand.json 中的合成客流。只在三方订单全部确定后逐日取数。
  const demand = {
    H02: [12,8,14,16,12,19,13,14,8,13,13,18,19,14,14,15,12,13,15,18,14,12,12,11,13,15,14,14,10,11],
    DEV: [9,8,10,7,12,17,15,8,9,9,10,13,19,15,8,10,7,11,13,18,17,8,8,9,10,12,16,15,9,8],
    H01: [8,12,11,8,9,13,20,7,8,6,12,16,19,20,9,9,10,9,17,21,15,5,9,10,12,17,18,19,13,8]
  };
  const cases = Object.keys(demand);
  const sum = xs => xs.reduce((a,b) => a+b, 0);
  const mean = xs => sum(xs) / Math.max(1, xs.length);
  const show = x => Number(x.toFixed(2));

  function tree(h, step, depthLimit = 3) {
    const lag = Math.max(7, step);
    const features = i => [i % 7, h[i-step], h[i-lag]];
    let rows = [];
    for (let i = lag; i < h.length; i++) rows.push({x: features(i), y: h[i]});
    if (rows.length < 6) return mean(h.slice(-7));
    const query = features(h.length + step - 1);
    for (let depth = 0; depth < depthLimit; depth++) {
      const n = rows.length, total = sum(rows.map(r => r.y));
      let best = 0, column, threshold;
      for (let j = 0; j < 3; j++) {
        const sorted = rows.slice().sort((a,b) => a.x[j] - b.x[j]);
        let left = 0;
        for (let k = 1; k <= n-3; k++) {
          const row = sorted[k-1];
          left += row.y;
          if (k < 3 || row.x[j] === sorted[k].x[j]) continue;
          const gain = (n*left - k*total)**2 / (k*(n-k));
          if (gain > best) {
            best = gain;
            column = j;
            threshold = row.x[j];
          }
        }
      }
      if (!best) break;
      const low = query[column] <= threshold;
      rows = rows.filter(r => (r.x[column] <= threshold) === low);
    }
    return mean(rows.map(r => r.y));
  }

  // 预测和真实销售都按批次扣货。固定交期、效期下先入即先到期。
  function sell(lots, day, need) {
    let sold = 0;
    for (const lot of lots) {
      if (lot.start > day || lot.end < day) continue;
      const take = Math.min(need, lot.qty);
      lot.qty -= take;
      need -= take;
      sold += take;
      if (!need) break;
    }
    return sold;
  }

  function plan({h, day, lots, cap}, learning, depth = 3, extra = 0) {
    const avg = mean(h.slice(-7));
    const path = [1,2,3].map(t => learning ? tree(h,t,depth) : avg);
    const copy = lots.map(lot => ({...lot}));
    for (let t = 0; t < lead; t++) sell(copy, day+t, path[t]);
    const available = sum(copy.filter(l => l.start <= day+lead && day+lead <= l.end)
                              .map(l => l.qty));
    const gap = Number(Math.max(0, path[lead]+extra-available).toFixed(9));
    return {path, available, gap, boxes: Math.min(cap, Math.ceil(gap/box))};
  }

  function shop() {
    return {
      cash, lots: [{start:1, end:life, qty:opening}], bills: [],
      h: past.slice(), sold:0, wanted:0, wasted:0
    };
  }

  function discard(s, before) {
    const lost = sum(s.lots.filter(l => l.end < before).map(l => l.qty));
    s.lots = s.lots.filter(l => l.end >= before && l.qty);
    s.wasted += lost;
    return lost;
  }

  const payable = s => sum(s.bills.map(b => b.amount));
  const transit = (s,d) => sum(s.lots.filter(l => l.start > d).map(l => l.qty));
  const stock = (s,d) => sum(s.lots.filter(l => l.start <= d).map(l => l.qty));

  function morning(s, day) {
    const paid = sum(s.bills.filter(b => b.date === day).map(b => b.amount));
    s.bills = s.bills.filter(b => b.date > day);
    s.cash -= paid;
    const arrived = sum(s.lots.filter(l => l.start === day && day > 1).map(l => l.qty));
    const expired = discard(s, day);
    const budget = s.cash - payable(s);
    return {day, paid, arrived, expired, budget, cap:Math.floor(budget/perBox),
            h:s.h, lots:s.lots};
  }

  function summary(s, day) {
    const held = day ? stock(s,day) : opening;
    const road = day ? transit(s,day) : 0;
    const debt = payable(s);
    return {
      cash:s.cash, stock:held, delta:s.cash + (held+road)*value - debt - initial,
      service:s.wanted ? s.sold/s.wanted : null,
      detail:`在途 ${road} 瓶 · 应付 ${debt} 元 · 累计报废 ${s.wasted} 瓶`
    };
  }

  function close(s, obs, boxes, wanted) {
    const {day, paid, arrived, expired, cap} = obs;
    if (!Number.isInteger(boxes) || boxes < 0 || boxes > cap)
      throw new Error(`第 ${day} 天只能订 0 至 ${cap} 箱`);
    if (boxes) {
      const start = day + lead;
      s.lots.push({start, end:start+life-1, qty:boxes*box});
      s.bills.push({date:day+pay, amount:boxes*perBox});
    }
    const sold = sell(s.lots, day, wanted);
    s.cash += sold*price;
    s.h.push(sold);
    s.sold += sold;
    s.wanted += wanted;
    const closing = day === days ? discard(s, day+1) : 0;
    const wasted = expired + closing;
    const road = transit(s,day), debt = payable(s);
    return {
      day, action:boxes ? `订 ${boxes} 箱` : "不订货",
      note:`到货 ${arrived} 瓶，付 ${paid} 元。实售 ${sold} 瓶，未满足 ${wanted-sold} 瓶，报废 ${wasted} 瓶。在途 ${road} 瓶，应付 ${debt} 元。`,
      boxes, cap, arrived, paid, sold, demand:wanted, wasted, closing,
      transit:road, payable:debt, ...summary(s,day)
    };
  }

  function choose(id, obs, ai, base) {
    if (id === "@auto") return ai.boxes;
    if (id === "@base") return base.boxes;
    if (typeof id !== "string" || !/^(0|[1-9][0-9]*)$/.test(id) || Number(id) > obs.cap)
      throw new Error(`第 ${obs.day} 天请输入 0 至 ${obs.cap} 的整箱编号，或用 @auto、@base`);
    return Number(id);
  }

  function question(s, obs, ai, base) {
    const {day, h, budget, cap, arrived, expired, paid} = obs;
    const last = h.slice(-7);
    const today = sum(s.lots.filter(l => l.end === day).map(l => l.qty));
    return {
      prompt:`第 ${day} 天，开卖前订几箱酸奶？`,
      hint:`今早到货 ${arrived} 瓶，付 ${paid} 元，下架 ${expired} 瓶。每箱 6 瓶，隔两天到，三天后付款，到货起可卖五天。`,
      facts:[
        {label:"晨间现货", value:`${stock(s,day)} 瓶`, note:`${today} 瓶今天最后可售`},
        {label:"明早到货", value:`${transit(s,day)} 瓶`, note:"来自昨天的订单"},
        {label:"近七天实售", value:`${sum(last)} 瓶`, note:last.join("、")+" 瓶"},
        {label:"可用款", value:`${budget} 元`, note:`现金 ${s.cash} 元减应付 ${payable(s)} 元`},
        {label:"最多可订", value:`${cap} 箱`, note:"每箱 36 元，每瓶卖 10 元"}
      ],
      choices:Array.from({length:cap+1}, (_,n) => ({
        id:String(n), label:n ? `订 ${n} 箱` : "不订货", note:`货款 ${n*perBox} 元`
      })),
      advice:String(ai.boxes), baseMove:String(base.boxes),
      why:`小树按周内位置、最近实售和上周同期实售分组，${h.length-7} 行样本，不足 6 行用近七日均值。今明后预计售 ${ai.path.map(show).join("、")} 瓶，后天旧货预计剩 ${show(ai.available)} 瓶，缺 ${show(ai.gap)} 瓶。七日均值每天 ${show(base.path[0])} 瓶，后天缺 ${show(base.gap)} 瓶。都向上补整箱，最多 ${cap} 箱。`
    };
  }

  function run(caseId, moves = []) {
    if (!cases.includes(caseId)) throw new Error("请选择 H02、DEV 或 H01");
    if (!Array.isArray(moves) || moves.length > days) throw new Error("请按日提交最多 30 个操作的数组");
    const stores = [shop(), shop(), shop()], history = [];
    const result = {history, modelName:"小型回归树", baseName:"七日实售均值",
                    day:Math.min(days,moves.length+1), done:moves.length === days};
    for (let i = 0; i < moves.length; i++) {
      const obs = stores.map(s => morning(s,i+1));
      const ai = plan(obs[0],true), base = plan(obs[0],false);
      const orders = [choose(moves[i],obs[0],ai,base), plan(obs[1],true).boxes, plan(obs[2],false).boxes];
      const wanted = demand[caseId][i];
      const rows = stores.map((s,j) => close(s,obs[j],orders[j],wanted));
      history.push({...rows[0], forecast:ai, baseline:base, aiDelta:rows[1].delta, baseDelta:rows[2].delta});
    }
    [result.player,result.ai,result.base] = stores.map(s => summary(s,moves.length));
    const player = stores[0];
    if (result.done) return {
      ...result, prompt:"本月打烊，钱和货对得上吗？",
      facts:[], choices:[], advice:null, baseMove:null,
      hint:"现货和在途每瓶按 2 元清算，扣掉全部未付货款，再减期初净资产 1048 元。",
      why:`共售 ${player.sold} 瓶，需求 ${player.wanted} 瓶，报废 ${player.wasted} 瓶。净增 ${player.cash} + (${result.player.stock} + ${transit(player,days)}) × 2 − ${payable(player)} − ${initial} = ${result.player.delta} 元。回看缺货日，少卖也会压低后续训练销量。`
    };
    const obs = morning(player,result.day);
    return {...result, ...question(player,obs,plan(obs,true),plan(obs,false))};
  }

  // 策略赛复用相同的早班、预测和结账规则。先签整箱量，再读当天客流。
  function challengeMonth(nextDemand, depth, extra) {
    const s = shop(), ledger = [];
    for (let day=1; day<=days; day++) {
      const obs = morning(s,day);
      const {boxes} = plan(obs,depth!==0,depth,extra);
      const demand = nextDemand();
      const row = close(s,obs,boxes,demand);
      ledger.push({day, boxes, demand, sold:row.sold, missed:demand-row.sold,
        wasted:row.wasted, stock:row.stock, transit:row.transit, net:row.delta});
    }
    return {demand:s.wanted, sold:s.sold, missed:s.wanted-s.sold, wasted:s.wasted,
      net:ledger[days-1].net, passed:100*s.sold>=95*s.wanted, days:ledger};
  }

  globalThis.SC ||= {};
  globalThis.SC.shop = {cases:cases.slice(), days, unit:"瓶", controls:"boxes", run, challengeMonth};
})();
