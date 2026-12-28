;(() => {
  "use strict";
  const {run,cases}=globalThis.SC.chain, tape=globalThis.TAPES.chain;
  function check(ok,label) { if (!ok) throw Error(label); }
  const same=(x,y) => JSON.stringify(x)===JSON.stringify(y);
  const play=(c,id) => run(c,Array(90).fill(id));
  // 从签收单、昨日结余和已结账的需求独立复算，不取今日销量或需求。
  function verifyMorning(t,receipts) {
    const {plan,names}=tape;
    const last=t.history.at(-1);
    const stock=plan.map((_,i)=>{
      const prev=last?.当日各店[names[i]];
      return (prev?.晚存 ?? tape.opening[i]) + (prev?.调拨在途 ?? 0) +
        receipts[names[i]].采购签收;
    });
    check(stock.reduce((x,y)=>x+y)===parseInt(t.facts[0].value),"晨间签收");
    const paid=t.history.filter(h=>h.当日收付.运费);
    const risk=(1+paid.filter(h=>h.当日收付.迟到费).length)/(5+paid.length);
    const meanSales=plan.map((p,i)=>{
      const ds=Array(5).fill(p).concat(t.history.map(h=>h.当日各店[names[i]].需求));
      return x=>ds.reduce((n,d)=>n+Math.min(d,x),0)/ds.length;
    });
    const scores=new Map([["0",0]]), gaps=new Set();
    if (t.player.cash>=18) stock.forEach((x,a)=>{
      if (x<8) return;
      const loss=meanSales[a](x)-meanSales[a](x-8);
      stock.forEach((y,b)=>{
        if (a===b) return;
        const gain=meanSales[b](y+8)-meanSales[b](y);
        scores.set(names[a]+names[b],4*((1-risk)*gain-loss)-12-6*risk);
        if (y<plan[b]) gaps.add(names[b]);
      });
    });
    const routes=t.choices.slice(1).map(x=>x.label[0]+x.label[4]);
    check(routes.every(r=>scores.has(r)) && routes.length===new Set(routes).size,"不可发或重复路线");
    if (scores.size>1) check(new Set(routes.map(r=>r[1])).size>=2,"缺少不同收方");
    const targets=new Set(routes.map(r=>r[1]).filter(n=>gaps.has(n)));
    check(targets.size>=Math.min(2,gaps.size),"未覆盖两个可达缺口");
    const index=t.choices.findIndex(x=>x.id===t.advice);
    const value=scores.get(index===0 ? "0" : routes[index-1]);
    check(Math.abs(value-Math.max(...scores.values()))<1e-9,"建议未取最高预计净增");
    check(t.facts[4].value===(risk*100).toFixed(1)+"%","晚到率偏离签收记录");
  }
  for (const c of cases) {
    const book=play(c,"@book"), auto=play(c,"@auto"), base=play(c,"@base");
    check(same(book.ai,auto.player) && same(book.base,base.player),"对手独立");
    check(book.done && !book.choices.length && book.advice===null && book.baseMove===null,"终局");
    const moves=[];
    for (let i=0;i<90;i++) {
      const original=tape.paths[c];
      let t;
      try {
        tape.paths[c]=new Proxy(original,{get(arr,k){
          if (Number(k)>=i) throw Error("读取尚未结账的事件");
          return arr[k];
        }});
        t=run(c,moves);
      } finally { tape.paths[c]=original; }
      const ids=t.choices.map(x=>x.id);
      check(t.day===i+1 && t.history.length===i && ids.includes(t.advice) &&
        ids.includes(t.baseMove) && new Set(ids).size===ids.length && ids.length<=5,"日序和选项");
      verifyMorning(t,auto.history[i].当日各店);
      moves.push(t.advice);
      const h=auto.history[i];
      check(h.delta===book.history[i].aiDelta && h.需求===base.history[i].需求 &&
        h.service===h.销量/h.需求,"累计分母或增量");
      for (const [j,n] of [...tape.names].entries()) {
        const r=h.当日各店[n], prev=auto.history[i-1]?.当日各店[n];
        check(r.需求===tape.paths[c][i][j][0] &&
          r.晨初===(prev?.晚存 ?? tape.opening[j]) &&
          r.采购在途===(prev?.采购在途 ?? 0)+r.采购下单-r.采购签收 &&
          r.调拨在途===(prev?.调拨在途 ?? 0)+r.新调入发运-r.调拨签收,"跨日衔接");
      }
    }
    check(same(run(c,moves),auto),"逐日建议与自动不一致");
    for (const x of run(c).choices) {
      const h=run(c,[x.id]).history[0];
      check(x.id==="0" ? h.action==="不发车" : h.当日收付.运费===12 &&
        h.当日各店[x.label[0]].调出===8 && h.当日各店[x.label[4]].新调入发运===8,"首日路线");
    }
    const mixed=["乙甲","@base","@book","0"];
    const next=run(c,mixed);
    for (const [macro,id] of [["@auto",next.advice],["@base","0"],
      ["@book",next.choices.some(x=>x.id==="@book") ? "@book" : "0"]])
      check(same(run(c,mixed.concat(macro)),run(c,mixed.concat(id))),"改道后重算");
    check(same(next.ai,run(c,Array(4).fill("0")).ai),"改道影响对手");
    verifyMorning(next,run(c,mixed.concat("0")).history[4].当日各店);
    if (c==="C07") {
      const d=book.history[74].当日各店.丁, e=book.history[75].当日各店.丁;
      check(d.调拨在途===8 && d.需求===69 && d.销量===56 && e.调拨签收===8 && e.晚存===50,"丁跨日");
    }
    if (c==="C01") check(book.player.cash===61206 && book.player.调拨在途===8,"晚车退出");
    if (c==="C14") check(book.player.delta-base.player.delta===-610,"原策略差额");
    console.log(c,"不调、原策略、学习增量",base.player.delta,book.player.delta,auto.player.delta);
  }
  for (const args of [["C00"],["C07",["无效"]],["C01",Array(91).fill("0")]]) {
    let thrown=false;
    try { run(...args); } catch { thrown=true; }
    check(thrown,"非法输入未拒绝");
  }
  console.log("指定三局通过");
})();
