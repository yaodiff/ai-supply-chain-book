;(() => {
  "use strict";
  const {names, opening, plan, cash, paths} = globalThis.TAPES.chain;
  const cases = ["C07", "C01", "C14"];
  const zero = () => Array(10).fill(0);
  const sum = xs => xs.reduce((a,b) => a+b, 0);
  const firstMax = xs => xs.indexOf(Math.max(...xs));
  const assets = cash + 6*sum(opening);

  function start() {
    return {cash, low:cash, stock:opening.slice(), orders:[], moving:zero(),
      need:zero(), sales:zero(), internal:zero(), bought:0, blocked:0,
      trips:0, late:0, samples:plan.map(() => [])};
  }

  // 实际到期日仅在环境内使用。学习器只接收签收后的货架和历史。
  function morning(s, day) {
    const received = zero(), pending = zero(), arrived = s.moving;
    const beginning = s.stock.slice();
    s.orders = s.orders.filter(({due,i,q}) => {
      (due === day ? received : pending)[i] += q;
      return due !== day;
    });
    s.stock = beginning.map((x,i) => x + received[i] + arrived[i]);
    s.moving = zero();
    return {beginning, received, pending, arrived};
  }

  // 估计多放一箱可多卖几件。先验为五个计划日。
  function marginal(xs, p, level) {
    const extra = d => Math.min(8, Math.max(0, d-level));
    return (5*extra(p) + xs.reduce((n,d) => n+extra(d), 0))/(5+xs.length);
  }

  function decide(stock, budget, samples, late, trips) {
    const gap = plan.map((p,i) => p-stock[i]);
    const b0 = firstMax(gap), a0 = firstMax(gap.map(x => -x));
    const risk = (late+1)/(trips+5);
    const gain = plan.map((p,i) => marginal(samples[i],p,stock[i]));
    const loss = plan.map((p,i) => marginal(samples[i],p,stock[i]-8));
    const routes = [];
    if (budget >= 18) {
      for (let a=0; a<10; a++) {
        if (stock[a]<8) continue;
        for (let b=0; b<10; b++) {
          if (a===b) continue;
          const book = a===a0 && b===b0 && gap[a]<=-8 && gap[b]*4>12;
          const net = 4*((1-risk)*gain[b]-loss[a])-12-6*risk;
          routes.push({a,b,net,book,id:book ? "@book" : names[a]+names[b]});
        }
      }
    }
    // 同分时先补大缺口、再留足发方。保留全局最高分和原书路线。
    routes.sort((x,y) => y.net-x.net || gap[y.b]-gap[x.b] || gap[x.a]-gap[y.a]);
    const best = routes[0], book = routes.find(r => r.book);
    const selected = [];
    function add(r) {
      if (r && selected.length<4 && !selected.includes(r)) selected.push(r);
    }
    add(best);
    add(book);
    const byGap = routes.slice().sort((x,y) => gap[y.b]-gap[x.b]);
    // 仅有一个明显缺口时，也可比较不同发方的缺货风险。
    if (gap.filter(x => x>0).length===1 && best)
      add(routes.find(r => r.b===b0 && r.a!==best.a));
    for (const r of byGap) {
      if (!selected.some(t => t.b===r.b)) add(r);
      if (selected.length===4) break;
    }
    for (const r of routes) add(r);
    return {selected, best, book, risk, gain, loss, gap, advice:best?.net>0 ? best.id : "0"};
  }

  function purchase(stock, pending, moving, budget) {
    const gaps = plan.map((p,i) => 3*p-stock[i]-pending[i]-moving[i]);
    const orders = zero();
    while (budget >= 48) {
      const i = firstMax(gaps);
      if (gaps[i]<=0) break;
      orders[i] += 8;
      gaps[i] -= 8;
      budget -= 48;
    }
    return {orders, short:sum(gaps.map(x => Math.ceil(Math.max(0,x)/8)))};
  }

  function summary(s) {
    const stock = sum(s.stock), external = sum(s.orders.map(x => x.q));
    const moving = sum(s.moving), goods = stock+external+moving;
    const sold = sum(s.sales), need = sum(s.need);
    if (goods+sold!==sum(opening)+s.bought || sum(s.internal)!==0 || s.low<0 ||
        s.cash!==cash+10*sold-6*s.bought-12*s.trips-6*s.late)
      throw Error("全网货款或内部往来不平");
    const worst = plan.reduce((j,_,i) => s.sales[i]*s.need[j]<s.sales[j]*s.need[i] ? i : j,0);
    const stores = [...names].filter((_,i) => s.sales[i]*s.need[worst]===s.sales[worst]*s.need[i]).join("");
    return {cash:s.cash, stock, delta:need ? s.cash+3*goods-assets : 0,
      service:need ? sold/need : null,
      detail:`采购在途 ${external} 件 · 调拨在途 ${moving} 件`,
      采购在途:external, 调拨在途:moving, 采购件:s.bought, 需求:need, 销量:sold,
      调拨箱:s.trips, 晚到箱:s.late, 最低现金:s.low, 资金未下箱次:s.blocked,
      最差店:need ? stores : "", 最差服务率:need ? s.sales[worst]/s.need[worst] : null,
      退出折损:need ? 3*goods : 0, 应付:0};
  }

  function settle(s, m, route, day, path, record) {
    const startCash = s.cash, out = zero(), incoming = zero(), entries = zero();
    const fee = route ? 12 : 0, reserve = route ? 6 : 0;
    if (route) {
      const {a,b} = route;
      s.trips++;
      s.stock[a] -= 8;
      out[a] = incoming[b] = 8;
      s.internal[a] += (entries[a]=48);
      s.internal[b] += (entries[b]=-48);
      s.cash -= fee;
    }
    const {orders,short} = purchase(s.stock,m.pending,incoming,s.cash-reserve);
    s.blocked += short;
    s.bought += sum(orders);
    const paid = sum(orders)*6;
    s.cash -= paid;
    const available = s.cash-reserve;
    if (available<0) throw Error("预留不足");
    // 两张单锁定后，才读取当天外生事件。
    const events = path[day-1];
    orders.forEach((q,i) => {
      if (q) s.orders.push({i,q,due:day+2+Number(events[i][1]<25)});
    });
    const penalty = route && events[route.b][2]<20 ? 6 : 0;
    if (penalty) {
      s.late++;
      s.moving[route.b] = 8;
      s.cash -= penalty;
    } else if (route) {
      s.stock[route.b] += 8;
      m.arrived[route.b] += 8;
    }
    s.low = Math.min(s.low,s.cash);
    const shops = {};
    let demand=0, sales=0;
    events.forEach(([d],i) => {
      const q = Math.min(d,s.stock[i]);
      s.samples[i].push(d);
      demand += d;
      sales += q;
      s.need[i] += d;
      s.sales[i] += q;
      s.stock[i] -= q;
      if (q<0 || m.beginning[i]+m.received[i]+m.arrived[i]-out[i]!==s.stock[i]+q)
        throw Error(`第${day}日${names[i]}店存货不平`);
      if (record) shops[names[i]] = {
        晨初:m.beginning[i],采购签收:m.received[i],调拨签收:m.arrived[i],调出:out[i],
        新调入发运:incoming[i],采购下单:orders[i],需求:d,销量:q,晚存:s.stock[i],
        采购在途:m.pending[i]+orders[i],调拨在途:s.moving[i],内部净收:entries[i],
        累计内部净收:s.internal[i],累计需求:s.need[i],累计销量:s.sales[i]};
    });
    s.cash += sales*10;
    const totals = summary(s);
    if (!record) return totals;
    const action = route ? `${names[route.a]}→${names[route.b]} 8 件` : "不发车";
    const status = !route ? "" : penalty ? "晚到，付 6 元，明早收 8 件。":"准时签收。";
    return {...totals,day,action,note:`${status}采购 ${paid/48} 箱，售 ${sales}/${demand} 件，缺 ${demand-sales} 件。${totals.detail}`,
      当日各店:shops,当日收付:{期初:startCash,运费:fee,采购款:paid,预留:reserve,
        下单后可用:available,迟到费:penalty,销售收款:sales*10,期末:s.cash,未下箱:short}};
  }

  const choose = s => decide(s.stock,s.cash,s.samples,s.late,s.trips);
  function money(n) {
    return n>0 && n<0.05 ? "不足 0.05" : n.toFixed(1);
  }

  function view(s,m,d) {
    const {best,advice,risk,gap,gain,loss} = d;
    const i = firstMax(gap);
    const choices = [{id:"0",label:"不发车",note:"省下运费，照常自动补货"}];
    for (const r of d.selected) {
      const {a,b,id,net} = r;
      const target = gap[b]>0 ? `缺 ${gap[b]} 件` : gap[b]===0 ? "刚够计划" : `余 ${-gap[b]} 件`;
      choices.push({id,label:`${names[a]} → ${names[b]} · 8 件${r.book?"（书例）":""}`,
        note:`发后剩 ${s.stock[a]-8}/计划 ${plan[a]}，收方${target}，估净增 ${money(net)} 元`});
    }
    let why = "发车需一箱现货及 18 元，今日条件不足。";
    if (best) {
      const {a,b,net} = best;
      why = `各店过往 ${s.samples[0].length} 天需求加 5 天计划，晚到按实收加 1 晚 4 准。${names[b]}准时多卖约 ${gain[b].toFixed(1)} 件，${names[a]}少卖约 ${loss[a].toFixed(1)} 件。计入晚到、运费后，当日最高估增 ${money(net)} 元，${advice==="0"?"不派车":"建议发车"}。`;
    }
    // 昨日迟到的车和今天收到的采购已经入库。只给签单页晨间可知的量。
    const morningStores = [...names].map((name,j) => ({
      name, plan:plan[j], stock:s.stock[j], coming:m.pending[j]
    }));
    return {prompt:"今天从哪家调一箱，还是停发？",morningStores,
      hint:"每天至多一车，运费 12 元，另留 6 元防晚到。发后不足日计划也能选，采购自动补至三天计划。",
      choices,advice,baseMove:"0",why,
      facts:[
        {label:"晨间在店",value:`${sum(s.stock)} 件`,note:`刚收采购 ${sum(m.received)} 件、昨车 ${sum(m.arrived)} 件`},
        {label:"最大计划缺口",value:`${names[i]}店 ${Math.max(0,gap[i])} 件`,note:`在店 ${s.stock[i]} 件，计划 ${plan[i]} 件`},
        {label:"待收采购",value:`${sum(m.pending)} 件`,note:"计入补货，签收后才能卖"},
        {label:"发车前现金",value:`${s.cash} 元`,note:"每箱采购付 48 元"},
        {label:"估计晚到率",value:`${(100*risk).toFixed(1)}%`,note:`已签收 ${s.trips} 车，晚到 ${s.late} 车`}
      ]};
  }

  function run(caseId,moves=[]) {
    if (!cases.includes(caseId)) throw Error("请选择 C07、C01 或 C14");
    if (!Array.isArray(moves) || moves.length>90) throw Error("请按日提交操作数组，最多 90 天");
    const path = paths[caseId], p=start(), a=start(), b=start();
    const history = [];
    let player=summary(p), ai=summary(a), base=summary(b);
    for (let day=1; day<=moves.length; day++) {
      const pm=morning(p,day), am=morning(a,day), bm=morning(b,day);
      const d=choose(p), opponent=choose(a);
      const move=moves[day-1];
      const id=move==="@auto" ? d.advice : move==="@base" ? "0" :
        move==="@book" && !d.book ? "0" : move;
      const route=d.selected.find(r => r.id===id);
      if (id!=="0" && !route) throw Error(`第 ${day} 日操作无效，请选当天列出的路线或不发车`);
      ai=settle(a,am,opponent.advice==="0" ? null : opponent.best,day,path,false);
      base=settle(b,bm,null,day,path,false);
      const entry=settle(p,pm,route,day,path,true);
      player=summary(p);
      history.push({...entry,aiDelta:ai.delta,baseDelta:base.delta});
    }
    const done=moves.length===90, day=done ? 90 : moves.length+1;
    const screen=done ? {
      prompt:"十店已结账，发车划算吗？",
      hint:"现金加在店和两类在途每件 3 元，减期初资产 4830 元。内部往来抵消，晚车只计一次费用。",
      facts:[],choices:[],advice:null,baseMove:null,
      why:`售出 ${player.销量}/${player.需求} 件，最差为${player.最差店}店（${(100*player.最差服务率).toFixed(2)}%）。派 ${p.trips} 车，晚 ${p.late} 车，共付 ${12*p.trips+6*p.late} 元。相对不调的增量差为 ${player.delta-base.delta} 元。`
    } : view(p,morning(p,day),choose(p));
    return {day,done,...screen,modelName:"需求与晚到估计",baseName:"不调拨",player,ai,base,history};
  }

  globalThis.SC ||= {};
  globalThis.SC.chain = {cases:cases.slice(),days:90,unit:"件",controls:"choices",run};
})();
