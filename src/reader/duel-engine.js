;(() => {
  "use strict";
  // 同一个月固定外部客流。两家店只通过过去的实售分别更新自己的预测。
  const week = [8,9,8,10,12,16,15];
  function visitors(seed) {
    let state = seed, day = 0;
    function next(n) {
      state = (state * 48271) % 2147483647;
      return state % n;
    }
    const shift = next(5) - 2, onset = 8 + next(8), event = next(5);
    return () => {
      const d = day++, t = d - onset;
      const shock = event !== 0 || t < 0 || t >= 8 ? 0 : t < 4 ? 7 : -5;
      return Math.max(1,week[d % 7] + shift + next(9) - 4 + shock);
    };
  }

  function run({depth, extra, batch=1}, phase) {
    if (![0,1,3].includes(depth)) throw new RangeError("请选择七日均值、一层树或三层树。");
    if (!Number.isInteger(extra) || extra<0 || extra>12) throw new RangeError("余量需为 0 到 12 的整瓶数。");
    if (!Number.isInteger(batch) || batch<1 || batch>999) throw new RangeError("批次请填 1 到 999 的整数。");
    if (phase !== 'practice' && phase !== 'blind') throw new RangeError("请选择练习或盲测。");
    const practice = phase === 'practice';
    const base = practice ? 710000 : 830000+batch*1000;
    const trials = [];
    for (let index=1; index <= (practice ? 12 : 100); index++) {
      const id = (practice?'P':'B') + String(index).padStart(practice?2:3,'0');
      const rows = globalThis.SC.shop.challengeMonth(visitors(base+index),depth,extra);
      trials.push({id,...rows});
    }
    return trials;
  }
  globalThis.YogurtEngine = Object.freeze({run});
})();
