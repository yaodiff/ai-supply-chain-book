;(() => {
  "use strict";
  const {run, cases} = globalThis.SC.shop;
  function check(ok, label) {
    if (!ok) throw new Error(label);
  }
  function rejects(moves, reason, id = "H02") {
    try { run(id, moves); }
    catch (err) { check(err.message.includes(reason),err.message); return; }
    throw new Error("误收非法操作 " + JSON.stringify(moves));
  }
  const auto = Array(30).fill("@auto");
  const base = Array(30).fill("@base");
  const edit = ["2", ...auto.slice(1)];
  const lots = ["27","3",...Array(21).fill("0"),"20",...Array(6).fill("0")];
  const first = run("H02");
  check(cases.join() === "H02,DEV,H01" && first.advice === "1" && first.baseMove === "2","开局");
  for (const [id,a,b] of [["H02",1512,1472],["DEV",1192,1344],["H01",1200,1288]]) {
    check(JSON.stringify(first) === JSON.stringify(run(id)), "开局泄露场景");
    const moves = [];
    for (let d = 1; d <= 30; d++) {
      const r = run(id,moves);
      const ids = r.choices.map(c => c.id);
      check(!r.done && r.day === d && r.history.length === d-1 &&
        ids.every((x,i) => x === String(i)) && ids.includes(r.advice) && ids.includes(r.baseMove),
        id+" 第 "+d+" 天操作");
      const previous = r.history.at(-1);
      const budget = r.player.cash - (previous?.payable ?? 0);
      check(r.prompt.length <= 25 && r.hint.length >= 30 && r.hint.length <= 55 &&
        r.facts.length === 5 && r.facts[3].value === budget+" 元" &&
        ids.length === Math.floor(budget/36)+1, id+" 晨间依据与上限");
      if (previous) check(r.player.cash === previous.cash && r.player.stock === previous.stock &&
        r.player.delta === previous.delta, id+" 昨日结账");
      rejects([...moves,String(ids.length)],"第 "+d+" 天",id);
      moves.push(r.advice);
    }
    const r = run(id,moves);
    check(r.done && r.day === 30 && !r.choices.length && r.advice === null &&
      r.baseMove === null && r.history.length === 30, "终局");
    check(JSON.stringify(r) === JSON.stringify(run(id,auto)), "逐日手选和自动不一致");
    const m = run(id,base);
    check(m.player.delta === a && r.player.delta === b && r.history.every((x,i) =>
      x.delta === x.aiDelta && x.baseDelta === m.history[i].delta &&
      x.delta === m.history[i].aiDelta && x.boxes === x.forecast.boxes &&
      m.history[i].boxes === m.history[i].baseline.boxes), id+" 独立对照");
    console.log(id,"均值、小树净增",m.player.delta,r.player.delta);
  }
  const r = run("H02",edit);
  check(r.history[0].forecast.path.join() === "7.75,9,9" && r.history[1].boxes === 1 &&
    run("H02",["1"]).advice === "2" && r.history[2].sold === 14 && r.history[3].sold === 8 &&
    r.player.delta === 1424 && r.ai.delta === 1472 && r.base.delta === 1512, "首单干预");
  check(run("H02",["27"]).choices.length === 5, "应付预留");
  rejects(["27","5"],"0 至 4");
  for (const bad of [1,"01","1.5","-1"," 1","@AI",null]) rejects(["1",bad],"第 2 天");
  rejects([...auto,"0"],"30");
  const h = run("H02",lots).history;
  check(h[2].arrived === 162 && h[3].paid === 972 && h[7].wasted === 92 &&
    h[8].wasted === 4 && h[29].closing === 56, "按批报废");
  check(r.base.service === 381/406 && r.ai.service === 367/406 &&
    r.player.service === 361/406, "满足率");
  console.log("首单改两箱净增",r.player.delta,"三场逐日可选，逐日超限均拒绝，批次与末日报废通过");
})();
