;(function () {
  "use strict";
  const {cases,run}=SC.lot;
  function check(ok,msg) { if (!ok) throw Error(msg); }
  const repeat=(move,n=180)=>Array(n).fill(move);
  function audit(list,ref) {
    const costs=new Map(), asks=new Map(), seen=new Map();
    let cash=155000, empty=0;
    for (const h of list) {
      const r=h.row, key=r.日+"日";
      if (ref) for (const [k,v] of Object.entries(ref[r.日-1]))
        check(JSON.stringify(r[k])===JSON.stringify(v),key+k);
      for (const t of h.tests) {
        const past=seen.get(t.name)||[];
        const hits=past.filter(x=>x>=t.slow).length;
        check(t.n===past.length && t.hits===hits && t.p===(hits+1)/(past.length+2),key+"训练");
      }
      check(r.期初===cash && r.空位===2-costs.size,key+"期初");
      if (r.买款) costs.set(r.来车,r.买款);
      cash-=r.买款+r.整备款+45*costs.size;
      empty+=2-costs.size;
      check(cash>=0 && costs.size===r.逐车.length && r.逐车.filter(c=>c.状态==="整备").length<=1,key+"工位");
      for (const c of r.逐车) {
        if (c.挂价) {
          check(c.挂价<=(asks.get(c.车号)||Infinity) && c.工日===2,key+"挂价");
          asks.set(c.车号,c.挂价);
        }
        if (c.买方上限!==null) {
          if (!seen.has(c.车号)) seen.set(c.车号,[]);
          seen.get(c.车号).push(c.买方上限);
        }
        cash+=c.回款;
        if (c.回款) check(costs.delete(c.车号),key+"退出");
      }
      const mark=[...costs.values()].reduce((a,v)=>a+Math.floor(v*95/100),0);
      check(h.cash===cash && h.stock===costs.size && h.mark===mark && h.delta===cash+mark-155000 &&
        h.vacantDays===empty && h.hold===(2*r.日-empty)*45 && r.日末空位.length===2-h.stock,key+"对平");
    }
  }
  // 逐日只开放已结账的报价和截至今天的车源。晨间回放不能读今天的报价。
  function replay(k,ai,slow) {
    const path=TAPES.lot[k], moves=[];
    let today=1;
    const guarded=path.map(x=>x && [x[0],x[1],new Proxy(x[2],{
      get(bids,d) {
        check(Number(d)<today,k+"越界读取报价 "+String(d));
        return bids[d];
      }
    })]);
    try {
      TAPES.lot[k]=new Proxy(guarded,{
        get(rows,i) {
          check(Number(i)<Math.min(today,180),k+"越界读取车源 "+String(i));
          return rows[i];
        }
      });
      for (;today<=180;today++) {
        const s=run(k,moves), key=k+" 第"+today+"天";
        check(!s.done && s.day===today && s.history.length===today-1,key+"日期");
        check(s.facts.length>=3 && s.facts.length<=5 && s.why && s.prompt.length<=25 &&
          s.hint.length>=30 && s.hint.length<=55,key+"晨间依据");
        check(s.choices.some(x=>x.id===s.advice) && s.choices.some(x=>x.id===s.baseMove),key+"建议非法");
        const h=ai.history[today-1];
        check(s.advice===h.id && h.id.endsWith("fast")===h.tests.some(t=>t.p<0.4),key+"调价");
        moves.push(s.advice);
      }
      const final=run(k,moves);
      check(JSON.stringify(final)===JSON.stringify(ai),k+"逐日建议与自动重放不一致");
      check(JSON.stringify(final.base)===JSON.stringify(slow.player) &&
        JSON.stringify(final.ai)===JSON.stringify(ai.player),k+"终局对手");
    } finally { TAPES.lot[k]=path; }
  }
  for (const k of cases) {
    const [slow,fast,ai]=["@base","@book","@auto"].map(x=>run(k,repeat(x)));
    audit(slow.history,globalThis.reference?.[k][0]);
    audit(fast.history,globalThis.reference?.[k][1]);
    audit(ai.history);
    replay(k,ai,slow);
    const same=(x,y)=>Object.keys(x).every(field=>JSON.stringify(x[field])===JSON.stringify(y[field]));
    for (const [i,h] of fast.history.entries()) {
      check(same(h.ai,ai.history[i]) && same(h.base,slow.history[i]),k+"对手账本 "+(i+1));
    }
    check(ai.done && !ai.choices.length && ai.advice===null && ai.history.length===180,k);
    check(fast.history.every((h,i)=>h.aiDelta===ai.history[i].delta && h.baseDelta===slow.history[i].delta),k+"独立账");
    if (k==="L05") check(fast.player.delta-slow.player.delta===-22135,"快减慢");
    console.log(k,"慢、快、学习",slow.player.delta,fast.player.delta,ai.player.delta);
  }
  const moves=[];
  for (let d=1;d<111;d++) {
    const s=run("L18",moves);
    moves.push(d===109?s.baseMove:s.choices.at(-1).id);
  }
  const reject=run("L18",[...moves,"@base"]).history.at(-1).row;
  check(reject.空位===1 && reject.期初===81310 && reject.留存===2610 &&
    reject.要价+reject.预计整备===78600 && reject.决定==="缺资金" && !reject.买款,"留存拒收");
  console.log("第111天",reject.决定,reject.期初-reject.留存,"需",78600+2700);
  const switched=run("L05",[...repeat("@book",14),"slow"]);
  audit(switched.history);
  check(switched.history[14].row.逐车[0].挂价===82600,"切回慢档反涨");
  const gap=run("L05",repeat("@book",147));
  check(!gap.done && !gap.player.stock && gap.choices.length && run("L05",[...repeat("@book",147),gap.advice]).history.length===148,"空场继续");
  const path=TAPES.lot.L05;
  const before=run("L05",repeat("@base",13));
  const old=path[4][2];
  try {
    path[4][2]={...old,14:999999,15:999999};
    check(JSON.stringify(before)===JSON.stringify(run("L05",repeat("@base",13))),"提前读取报价");
    path[4][2]={};
    const hidden=run("L05",repeat("@base",13));
    check(before.advice==="fast" && hidden.advice==="slow" && before.player.cash===hidden.player.cash,"报价消融");
    console.log("第14天",before.why,"遮掉该车历史后",hidden.advice);
  } finally { path[4][2]=old; }
  for (const input of [["L05",["buy-next"]],["L05",repeat("@auto",181)],["L00",[]],["L18",[...moves,"buy-fast"]]]) {
    let failed=false;
    try { run(...input); } catch(e) { failed=true; }
    check(failed,"应拒绝非法操作");
  }
  console.log(globalThis.reference?"书内1080日逐字段一致":"未注入书内原账，仅核对日账恒等式","定向检查通过");
})();
