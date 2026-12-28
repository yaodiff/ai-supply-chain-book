// 画图用的小工具，和七天实售里的罐盖。一个罐盖是一瓶。
const Art = (() => {
  "use strict";
  let seed = 7;
  const f = x => +x.toFixed(1);
  const reset = s => { seed = s; };
  const rnd = (a = 1, b) => { seed = (seed * 16807) % 2147483647; const r = seed / 2147483647; return b === undefined ? r * a : a + r * (b - a); };
  const times = (n, fn) => Array.from({length: n}, (_, i) => fn(i)).join('');
  const ring = (n, r1, r2, off = 0) => times(n, i => { const a = i / n * 2 * Math.PI + off; return `<path d="M${f(24 + r1 * Math.cos(a))} ${f(24 + r1 * Math.sin(a))}L${f(24 + r2 * Math.cos(a))} ${f(24 + r2 * Math.sin(a))}"/>`; });
  const ruffle = times(28, i => { const r = i % 2 ? 19.6 : 22, a = i / 14 * Math.PI; return (i ? 'L' : 'M') + f(24 + r * Math.cos(a)) + ' ' + f(24 + r * Math.sin(a)); }) + 'Z';
  const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
  <symbol id="lid" viewBox="0 0 48 48"><path d="${ruffle}" fill="var(--p-cap)"/><circle cx="24" cy="24" r="13.5" fill="var(--p-cap-l)" fill-opacity=".5" stroke="var(--p-jar)" stroke-width="1.5"/><g stroke="var(--p-cap-d)" stroke-width="1.1" stroke-linecap="round">${ring(14, 15, 20, .11)}</g></symbol>
  <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(38)"><path d="M0 0v6" stroke="var(--p-line)" stroke-width="1" opacity=".22"/></pattern>
  </defs></svg>`;
  return {defs, times, rnd, reset, f};
})();
