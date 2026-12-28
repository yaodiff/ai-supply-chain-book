// 货和车。一只木箱就是 8 件，和车上拉的是同一只；没装满的箱子敞着口，几件就摆几件。
const Goods = (() => {
  "use strict";
  const {times, f} = Art, {at, poly, box, m, onL, onR, onT, rect, line} = Iso;
  const Q = 28, H = 21;
  const slats = (dark) => times(3, i => rect(0, 1 + i * 7, Q, 5.4, dark ? 'var(--m-wood-r)' : 'var(--m-wood-l)')) + rect(0, 0, 3.4, H, dark ? 'var(--m-wood-r)' : 'var(--m-wood-t)') + rect(Q - 3.4, 0, 3.4, H, dark ? 'var(--m-wood-r)' : 'var(--m-wood-l)') + `<path d="M3.400 0v${H}M${Q - 3.4} 0v${H}" stroke="var(--g-gap)" stroke-width=".8"/>`;
  const crate = poly([[0, Q, H], [Q, Q, H], [Q, Q, 0], [0, Q, 0]], 'var(--g-gap)') + poly([[Q, Q, H], [Q, 0, H], [Q, 0, 0], [Q, Q, 0]], 'var(--g-gap)') + onL(0, Q, H, slats(0) + `<text x="14" y="15" text-anchor="middle" style="font:700 11px var(--font-sans)" fill="var(--g-gap)">8</text>`) + onR(Q, Q, H, slats(1)) +
    poly([[0, 0, H], [Q, 0, H], [Q, Q, H], [0, Q, H]], 'var(--m-wood-t)') + `<path d="${times(3, i => line([[7 * (i + 1), 0, H], [7 * (i + 1), Q, H]]))}" stroke="var(--m-wood-r)" stroke-width="1"/><path d="${line([[0, Q, H], [Q, Q, H], [Q, 0, H]])}" stroke="var(--g-shine)" stroke-width="1" fill="none"/>`;
  const wire = (x, y, z, k, w = Q, d = Q, h = H, fill = 'var(--go-soft)') => `<g class="ghost ${k}" stroke-linejoin="round">${poly([[x, y + d, z], [x, y + d, z + h], [x, y, z + h], [x + w, y, z + h], [x + w, y, z], [x + w, y + d, z]], fill, 'stroke="var(--go)" stroke-width="2" stroke-dasharray="5 3.500"')}<path d="${line([[x, y + d, z + h], [x + w, y + d, z + h], [x + w, y, z + h]])}${line([[x + w, y + d, z + h], [x + w, y + d, z]])}" fill="none" stroke="var(--go)" stroke-width="2" stroke-dasharray="5 3.500"/></g>`;
  // 敞口箱，n 件
  const open = n => { const t = 2.4, h = 13;
    const item = i => { const x = 3.6 + (i % 4) * 5.4, y = 4 + Math.floor(i / 4) * 11; return box(x, y, 3, 4.4, 8.6, 13, 'cream'); };
    return poly([[0, 0, h], [Q, 0, h], [Q, 0, 0], [0, 0, 0]], 'var(--m-wood-r)') + poly([[0, 0, h], [0, Q, h], [0, Q, 0], [0, 0, 0]], 'var(--m-wood-r)') + poly([[0, 0, 2], [Q, 0, 2], [Q, Q, 2], [0, Q, 2]], 'var(--g-gap)') + times(n, item) +
      poly([[0, Q, h], [Q, Q, h], [Q, Q, 0], [0, Q, 0]], 'var(--m-wood-l)') + poly([[Q, Q, h], [Q, 0, h], [Q, 0, 0], [Q, Q, 0]], 'var(--m-wood-r)') + `<path d="${line([[0, Q, h / 2], [Q, Q, h / 2], [Q, 0, h / 2]])}" stroke="var(--g-gap)" stroke-width=".9" fill="none"/>` +
      poly([[0, Q - t, h], [Q, Q - t, h], [Q, Q, h], [0, Q, h]], 'var(--m-wood-t)') + poly([[Q - t, 0, h], [Q, 0, h], [Q, Q, h], [Q - t, Q, h]], 'var(--m-wood-t)'); };
  const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs><g id="i-crate">${crate}</g>${times(7, i => `<g id="i-open${i + 1}">${open(i + 1)}</g>`)}
    <radialGradient id="lampglow"><stop offset="0" stop-color="var(--w-lamp)" stop-opacity=".75"/><stop offset="1" stop-color="var(--w-lamp)" stop-opacity="0"/></radialGradient>
    <linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--surface)"/><stop offset=".5" stop-color="var(--surface)" stop-opacity=".8"/><stop offset=".75" stop-color="var(--surface)" stop-opacity=".36"/><stop offset="1" stop-color="var(--surface)" stop-opacity="0"/></linearGradient>
    <pattern id="wantfill" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0v5" stroke="var(--coral)" stroke-width="1.7" opacity=".62"/></pattern></defs></svg>`;
  const put = (id, x, y, z = 0) => { const [a, b] = at(x, y, z); return `<use href="#${id}" x="${a}" y="${b}"/>`; };
  // 一店门前的货。白框是一天的计划，框满一层够卖一天，再多就往上摞
  function pile(x, y, stock, plan, o = {}) {
    const n = plan / 8, cols = Math.min(4, Math.max(2, Math.ceil(n / 2))), per = n <= 2 ? n : cols, G = 31.5, spot = k => [x + (k % per) * G, y + Math.floor(k / per) * G];
    const full = Math.floor(stock / 8), rest = stock % 8, layers = Math.ceil((full + (rest ? 1 : 0)) / n);
    let ground = '', goods = '';
    for (let k = 0; k < n; k++) {
      const [a, b] = spot(k), have = k < full || (k === full && rest);
      ground += poly([[a - 1, b - 1], [a + Q + 1, b - 1], [a + Q + 1, b + Q + 1], [a - 1, b + Q + 1]], have || o.calm ? 'none' : 'url(#wantfill)', have || o.calm ? 'stroke="var(--g-paint)" stroke-width="2"' : 'stroke="var(--coral)" stroke-width="2" stroke-dasharray="5 3"');
    }
    for (let l = 0; l < layers; l++) for (let k = 0; k < n; k++) {
      const i = l * n + k, [a, b] = spot(k);
      if (i < full) goods += put('i-crate', a, b, l * H); else if (i === full && rest) goods += put('i-open' + rest, a, b, l * H);
    }
    const top = i => { const [a, b] = spot(i % n); return [a, b, Math.floor(i / n) * H]; };
    // 预览只画虚线箱。取走的在原来最上面一箱，送来的放在第一个空位
    if (o.minus) goods += wire(...top(Math.max(0, full + (rest ? 1 : 0))), 'gone', Q, Q, H, 'none');
    if (o.plus) goods += wire(...top(full + (rest ? 1 : 0)), 'come');
    return {ground: (stock ? Iso.shade(x, y, Math.min(n, per) * G - 3, Math.ceil(n / per) * G - 3, Math.min(layers, 3) * H) : '') + ground, goods, width: per * G - 3};
  }
  // 平板车，车头朝 dir。车斗里那只箱子就是要调的一箱
  function truck(x, y, dir, load = 1, k = 'teal') {
    const along = dir[1] === 'x', fwd = dir[0] === '+', L = 66, W = 30, z = 8;
    const B = (u, w, zz, h, c) => along ? box(x + (fwd ? u : L - u - w), y, zz, w, W, h, c) : box(x, y + (fwd ? u : L - u - w), zz, W, w, h, c);
    const wheel = u => { const p = along ? at(x + (fwd ? u : L - u), y + W, 6) : at(x + W, y + (fwd ? u : L - u), 6); return `<ellipse cx="${p[0]}" cy="${p[1]}" rx="6" ry="7.500" fill="var(--m-ink-r)"/><ellipse cx="${p[0]}" cy="${p[1]}" rx="2.4" ry="3" fill="var(--m-stone-l)"/>`; };
    const bed = B(0, 44, z, 4, 'tile'), cab = B(45, 21, z, 25, k), goods = load ? (along ? put('i-crate', x + (fwd ? 9 : L - 9 - Q), y + 1, z + 4) : put('i-crate', x + 1, y + (fwd ? 9 : L - 9 - Q), z + 4)) : '';
    const glass = along ? onL(x + (fwd ? 45 : 0), y + W, z + 25, rect(4, 3, 12, 9, 'var(--w-dim)') + rect(2, 16, 17, 2, 'var(--m-cream-t)')) + (fwd ? onR(x + L, y + W, z + 25, rect(3, 3, 24, 10, 'var(--w-dim)') + rect(3, 17, 5, 3, 'var(--w-lamp)') + rect(22, 17, 5, 3, 'var(--w-lamp)')) : '')
      : onR(x + W, y + (fwd ? L : 21), z + 25, rect(4, 3, 12, 9, 'var(--w-dim)') + rect(2, 16, 17, 2, 'var(--m-cream-t)')) + (fwd ? onL(x, y + L, z + 25, rect(3, 3, 24, 10, 'var(--w-dim)') + rect(3, 17, 5, 3, 'var(--w-lamp)') + rect(22, 17, 5, 3, 'var(--w-lamp)')) : '');
    return `<g class="truck">${Iso.shade(x, y, along ? L : W, along ? W : L, 26)}${wheel(12)}${wheel(54)}${fwd ? bed + goods + cab : cab + bed + goods}${glass}${wheel(12)}${wheel(54)}</g>`;
  }
  return {defs, Q, H, put, wire, pile, truck};
})();
