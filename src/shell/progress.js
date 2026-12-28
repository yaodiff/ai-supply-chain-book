// 进度文件。只记格式、版本、局号和每天签了什么，不记理由、草稿、金额和任何结果。
// 读入时当作普通数据核对。预览只把最后一天以前的单交给原引擎，再看最后一单在不在当天的选项里。
// 点了继续才连最后一天一起重算，对不上就不换。
const Progress = (() => {
  "use strict";
  const FORMAT = '动手学AI供应链-进度', LIMIT = 16 * 1024;
  // 快进只有这几种办法。next 是车场没有可选项的日子连着翻过
  const FAST = {shop: ['@auto', '@base'], chain: ['@auto', '@book'], lot: ['@auto', '@book', 'next']};
  const HAND = {shop: /^(0|[1-9]\d?)$/, chain: /^(0|@book|[甲乙丙丁戊己庚辛壬癸]{2})$/, lot: /^(next|slow|fast|(buy|pass)-(next|slow|fast))$/};
  // 每场的版本由 build.py 按该场引擎和数据的原文算好填进来。保存和读入只比对这几个字，不为它推进任何一局
  const VERSIONS = Object.freeze(/*VERSIONS*/);
  // parts 一项是亲签的一天，或一次快进：{token, days, fast}
  function encode(scene, caseId, parts) {
    const list = [];
    for (const p of parts) {
      const last = list.at(-1);
      if (p.fast) list.push({签法: '快进', 操作: p.token, 天数: p.days});
      else if (last?.签法 === '亲签') last.操作.push(p.token);
      else list.push({签法: '亲签', 操作: [p.token]});
    }
    return {格式: FORMAT, 版本: VERSIONS[scene], 局号: caseId, 分段: list};
  }
  const text = data => JSON.stringify(data, null, 1) + '\n';
  const no = message => { throw new Error(message); };
  const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);

  function decode(buffer) {
    if (!buffer.byteLength) no('文件是空的。');
    if (buffer.byteLength > LIMIT) no('文件超过 16 KB，不是这本书保存的进度。');
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(buffer)); } catch { no('读不懂这个文件，它不是进度文件，或者已经损坏。'); }
    if (!plain(data) || data.格式 !== FORMAT) no('这不是这本书保存的进度文件。');
    const scene = typeof data.局号 === 'string' && Object.keys(FAST).find(k => SC[k].cases.includes(data.局号));
    if (!scene) no('文件里的局号这一版没有。');
    if (data.版本 !== VERSIONS[scene]) no('这份进度是另一版保存的，行情或规则对不上，这一版不能接着签。');
    const engine = SC[scene], caseId = data.局号, parts = [];
    if (!Array.isArray(data.分段) || !data.分段.length || data.分段.length > engine.days) no('进度内容不完整，或者被改过。');
    let total = 0;
    for (const s of data.分段) {
      if (plain(s) && s.签法 === '亲签' && Array.isArray(s.操作) && s.操作.length) {
        total += s.操作.length;
        if (total > engine.days) no(`这一局只有 ${engine.days} 天，文件里超过了。`);
        for (const token of s.操作) { if (typeof token !== 'string' || !HAND[scene].test(token)) no('文件里有这一局没有的签法。'); parts.push({token, days: 1, fast: false}); }
      } else if (plain(s) && s.签法 === '快进' && FAST[scene].includes(s.操作) && Number.isInteger(s.天数) && s.天数 > 0) {
        total += s.天数;
        if (total > engine.days) no(`这一局只有 ${engine.days} 天，文件里超过了。`);
        parts.push({token: s.操作, days: s.天数, fast: true});
      } else no('进度内容不完整，或者被改过。');
    }
    // 按本版写法重新写一遍，多字段、少字段、换写法都对不上
    if (JSON.stringify(encode(scene, caseId, parts)) !== JSON.stringify(data)) no('进度内容不完整，或者被改过。');
    const moves = [];
    for (const p of parts) for (let i = 0; i < p.days; i++) {
      // 亲签和空日都要在当天的选项里，规则代签的由引擎自己选
      if (!p.fast || p.token === 'next') {
        const {choices} = engine.run(caseId, moves);
        if (!choices.some(c => c.id === p.token) || (p.fast && choices.length !== 1)) no(`第 ${moves.length + 1} 天的单在这一局里签不出来，文件可能被改过。`);
      }
      moves.push(p.token);
    }
    // 引擎算完 n 天会顺手备好第 n+1 天的晨报，所以预览只算到 n-1 天，不碰文件以后的日子
    if (!sound({scene, caseId, moves: moves.slice(0, -1)})) no(MISMATCH);
    return {scene, caseId, parts, moves};
  }
  const MISMATCH = '按原来的规则重算没有对上，不能接着签。';
  function sound({scene, caseId, moves}) {
    try { return SCExplain(scene, caseId, moves).verified; } catch { return false; }
  }
  function save(scene, caseId, parts, tag = '') {
    const days = parts.reduce((n, p) => n + p.days, 0), name = `${caseId}-第${days}天${tag}-进度.json`;
    const url = URL.createObjectURL(new Blob([text(encode(scene, caseId, parts))], {type: 'application/json'})), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    return name;
  }
  return {encode, decode, sound, save, text, LIMIT, MISMATCH};
})();
