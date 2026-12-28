;(function () {
  "use strict";
  const cases = ["L05", "L18", "L21"], days = 180, start = 155000;
  const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
  function open() {
    return {cash:start, cars:[], free:[[1,null,null],[2,null,null]], lowest:start,
      empty:0, hold:0, buy:0, repair:0, retail:0, forced:0, mark:0};
  }
  function balance(s) {
    return {cash:s.cash, stock:s.cars.length, delta:s.cash+s.mark-start, service:null,
      detail:`未售估值 ${s.mark} 元 · 空位 ${s.free.length} 个`,
      mark:s.mark, lowest:s.lowest, vacantDays:s.empty, buy:s.buy, repair:s.repair,
      hold:s.hold, retail:s.retail, forced:s.forced};
  }
  function ask(c, period) {
    return Math.min(c.ask || Infinity, c.cost+c.repair+Math.max(1000,9000-2000*Math.floor(c.listed/period)));
  }
  // 每次重算同车过去的报价在今天慢价下是否达标。报价在结账时才入样。
  function learn(listed) {
    const tests = [];
    for (const c of listed) {
      const slow = ask(c,14), fast = ask(c,7);
      if (slow === fast) continue;
      const n = c.bids.length, hits = sum(c.bids, b => Number(b >= slow));
      tests.push({name:c.name, slow, fast, hits, n, p:(hits+1)/(n+2)});
    }
    const fast = tests.some(t => t.p < 0.4);
    const why = tests.map(t => `${t.name} 慢价${t.slow}元，历史报价达标${t.hits}/${t.n}，平滑后${(100*t.p).toFixed(1)}%`).join("；");
    return {fast, tests, why:why ? why+"。先验达标、未达各1次，无样本慢降，任一低于40%则全场快降。"
      : "今天快慢同价或无车挂牌，沿用慢档。仅用本车过往报价估算慢价达标率，无样本按50%慢降。"};
  }
  function morning(s, offer, day) {
    const reserve = sum(s.cars, c => (60-day+c.bought)*45);
    const available = s.cash-reserve;
    const need = offer ? offer[0]+offer[1]+2700 : 0;
    const reason = !offer ? "无车源" : !s.free.length ? "缺车位" : available<need ? "缺资金" : "";
    const listed = s.cars.filter(c => c.work===2);
    const model = learn(listed);
    const choices = [];
    for (const buy of reason ? [false] : [true,false]) {
      const action = reason || (buy ? "收车" : "放弃");
      for (const speed of listed.length ? ["slow","fast"] : ["next"]) {
        const id = (reason ? "" : buy ? "buy-" : "pass-")+speed;
        const label = speed==="next" ? (reason ? "继续" : action) :
          (reason ? "" : action+" · ")+(speed==="slow" ? "慢降" : "快降");
        const note = listed.map(c => `${c.slot}号位挂${ask(c,speed==="fast"?7:14)}元`).join("，")
          || (buy ? `付${need-2700}元，另留2700元` : reason || "今天不收车");
        choices.push({id,label,note});
      }
    }
    return {reserve,available,need,reason,choices,model,baseMove:choices[0].id,
      advice:choices[model.fast ? 1 : 0].id};
  }

  function settle(s, tape, key, day, offer, m, move) {
    const id = move==="@base" ? m.baseMove : move==="@auto" ? m.advice :
      move==="@book" ? (m.choices.find(x=>x.id.endsWith("fast")) || m.choices[0]).id : move;
    const choice = m.choices.find(x=>x.id===id);
    if (!choice) throw Error(`第${day}天操作无效，${m.reason || "请按当天选项操作"}`);
    const buy = id.startsWith("buy-"), fast = id.endsWith("fast");
    const name = offer ? key+"-"+String(day).padStart(3,"0") : null;
    const row = {日:day,期初:s.cash,空位:s.free.length,留存:m.reserve,来车:name,
      决定:m.reason || (buy ? "买入" : "放弃"),要价:offer?.[0]||0,预计整备:offer?.[1]||0,
      买款:buy?offer[0]:0,整备款:buy?offer[1]:0,前车:null,距前车退出天数:null};
    if (buy) {
      const [slot,prev,since] = s.free.shift();
      row.前车 = prev;
      if (since) row.距前车退出天数 = day-since;
      s.cars.push({slot,name,cost:offer[0],repair:offer[1],bought:day,work:0,listed:0,ask:0,bids:[]});
      s.buy += row.买款;
      s.repair += row.整备款;
      s.cash -= row.买款+row.整备款;
    }
    const worker = s.cars.find(c=>c.work<2);
    const fee = 45*s.cars.length;
    s.cash -= fee;
    s.hold += fee;
    s.empty += s.free.length;
    s.lowest = Math.min(s.cash,s.lowest);
    const left = [];
    row.逐车 = s.cars.map(c => {
      const age = day-c.bought+1;
      let state="排队", bid=null, cut=0, receipt=0;
      if (c===worker) {
        c.work++;
        state="整备";
      } else if (c.work===2) {
        const price = ask(c, fast?7:14);
        cut = c.ask ? c.ask-price : 0;
        c.ask = price;
        c.listed++;
        state="在售";
        bid = tape[c.bought-1][2][day] ?? null;
        if (bid!==null) c.bids.push(bid);
        if (bid!==null && bid>=price) {
          state="零售";
          receipt=price;
          s.retail+=receipt;
        }
      }
      if (!receipt && age===60) {
        state="到期退出";
        receipt=Math.floor(c.cost*80/100);
        s.forced+=receipt;
      }
      if (receipt) {
        s.cash+=receipt;
        s.free.push([c.slot,c.name,day]);
      } else left.push(c);
      return {车号:c.name,车位:c.slot,在库日:age,工日:c.work,挂牌日:c.listed,挂价:c.ask||null,
        降幅:cut,买方上限:bid,状态:state,持有:45,回款:receipt};
    });
    s.cars=left;
    s.mark=sum(left,c=>Math.floor(c.cost*95/100));
    row.日末空位=s.free.slice();
    row.期末=s.cash;
    row.最低现金=s.lowest;
    const lines = row.逐车.map(c=>`${c.车号} ${c.状态}`+
      (c.挂价 ? ` 挂${c.挂价}，${c.买方上限===null?"无报价":"报"+c.买方上限}` : ` ${c.工日}/2工日`)+
      (c.回款 ? `，回款${c.回款}元` : ""));
    const note = [buy ? `买款${row.买款}、整备${row.整备款}元` :
      row.决定+(m.reason==="缺资金"?`（可用${m.available}，需${m.need}元）`:""),
      ...lines,`持有费${fee}元，晚空${s.free.length}位，估值${s.mark}元`].join("；");
    return {day,id,action:choice.label,note,row,tests:m.model.tests,...balance(s)};
  }

  function run(key,moves=[]) {
    if (!cases.includes(key)) throw Error("请选择 L05、L18 或 L21");
    if (!Array.isArray(moves) || moves.length>days) throw Error("操作应为最多180天的数组");
    const tape=globalThis.TAPES?.lot?.[key];
    if (!tape) throw Error("请先加载车场 data.js");
    const p=open(), a=open(), b=open(), history=[];
    for (let i=0;i<moves.length;i++) {
      const day=i+1, offer=tape[i]?.slice(0,2);
      const play=(s,move)=>settle(s,tape,key,day,offer,morning(s,offer,day),move);
      const h=play(p,moves[i]), ai=play(a,"@auto"), base=play(b,"@base");
      history.push({...h,aiDelta:ai.delta,baseDelta:base.delta,ai,base});
    }
    const done=moves.length===days, day=done?days:moves.length+1;
    const result={day,done,history,player:balance(p),ai:balance(a),base:balance(b),
      modelName:"历史报价达标率",baseName:"慢降14天"};
    if (done) return {...result,prompt:"车场已结账",choices:[],facts:[],advice:null,baseMove:null,
      hint:"未售车按原买款的95%估值，未计入现金。比较三方净额，再回看腾位后的收车和退出。",
      why:`现金${p.cash}元加未售估值${p.mark}元，减期初155000元。累计持有费${p.hold}元，空位日${p.empty}，到期回款${p.forced}元。`};
    const offer=tape[day-1], m=morning(p,offer,day);
    const facts=[
      {label:"今日车源",value:offer?`买${offer[0]}元 · 修${offer[1]}元`:"无来车",
        note:offer?`含60天持有需${m.need}元`:"空场也能继续"},
      {label:"可用现金",value:m.available+"元",note:`已预留在库持有费${m.reserve}元`},
      {label:"晨间空位",value:p.free.length+"个",note:`待整备${sum(p.cars,c=>2-c.work)}工日 · 每天做1工日`},
      ...p.cars.map(c=>({label:c.name,value:c.work<2?`整备${c.work}/2工日`:`挂牌第${c.listed+1}天`,
        note:(c.ask?`昨挂${c.ask}元`:"完工次日挂牌")+(c.bids.length?` · 最近报价${c.bids[c.bids.length-1]}元`:" · 暂无报价")}))
    ];
    return {...result,facts,choices:m.choices,advice:m.advice,baseMove:m.baseMove,
      prompt:m.choices.some(x=>x.id.endsWith("fast")) ? (m.reason || "是否收车")+"，全场怎么调价？" : m.reason ? m.reason+"，继续吗？" : "今天收下这辆车吗？",
      hint:"先收后卖，每辆每天付45元。快降每7天、慢降每14天减2000元，切档不涨价。",
      why:(m.reason || "车位和资金足够，按基准收车")+"。"+m.model.why};
  }
  globalThis.SC ||= {};
  globalThis.SC.lot={cases,days,unit:"辆",controls:"choices",run};
})();
