// 微缩街区的画法。所有东西都按同一套等轴投影和同一束晨光来画，左面受光、右面背光、影子落向右边。
// 坐标 x 往右下，y 往左下，z 往上。尺寸单位三场通用，一只 8 件箱长宽都是 28。
const Iso = (() => {
  "use strict";
  const {times, f} = Art;
  const KX = .866, KY = .6, KZ = .88;
  const at = (x, y, z = 0) => [f((x - y) * KX), f((x + y) * KY - z * KZ)];
  const line = pts => 'M' + pts.map(p => at(...p).join(' ')).join('L');
  const poly = (pts, fill, extra = '') => `<path d="${line(pts)}Z" fill="${fill}" ${extra}/>`;
  const m = (name, side) => `var(--m-${name}-${side})`;
  const box = (x, y, z, w, d, h, k) =>
    poly([[x, y + d, z + h], [x + w, y + d, z + h], [x + w, y + d, z], [x, y + d, z]], m(k, 'l')) +
    poly([[x + w, y + d, z + h], [x + w, y, z + h], [x + w, y, z], [x + w, y + d, z]], m(k, 'r')) +
    poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], m(k, 't'));
  // 在三个面上写字、开窗。左面和右面用（向右，向下），地面用（x，y）
  const on = (a, b, c, d, p, body) => `<g transform="matrix(${a} ${b} ${c} ${d} ${p[0]} ${p[1]})">${body}</g>`;
  const onL = (x, y, z, body) => on(KX, KY, 0, KZ, at(x, y, z), body);
  const onR = (x, y, z, body) => on(KX, -KY, 0, KZ, at(x, y, z), body);
  const onT = (x, y, z, body) => on(KX, KY, -KX, KY, at(x, y, z), body);
  const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}" ${extra}/>`;
  // 影子是底面和它沿光线平移后的外包形
  function shade(x, y, w, d, h, z = 0) {
    const s = [h * .85, -h * .3], base = [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
    const p = base.concat(base.map(([a, b]) => [a + s[0], b + s[1]])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = list => { const h2 = []; for (const q of list) { while (h2.length > 1 && cross(h2.at(-2), h2.at(-1), q) <= 0) h2.pop(); h2.push(q); } h2.pop(); return h2; };
    return poly([...half(p), ...half(p.slice().reverse())].map(q => [...q, z]), 'var(--g-shadow)');
  }

  // ── 窗、门、雨棚 ──
  const pane = (x, y, w, h, lit = 1, bars = 2) => rect(x - 1.5, y - 1.5, w + 3, h + 3, 'var(--m-ink-l)') + rect(x, y, w, h, `var(--w-${lit ? 'lit' : 'dim'})`) +
    `<path d="M${f(x)} ${f(y + h)}L${f(x + w * .5)} ${f(y)}h${f(w * .22)}L${f(x + w * .22)} ${f(y + h)}Z" fill="var(--w-shine)"/>` +
    `<path d="${times(bars - 1, i => `M${f(x + w / bars * (i + 1))} ${f(y)}v${f(h)}`)}" stroke="var(--m-ink-l)" stroke-width="1.2"/>` + rect(x - 3, y + h + 1.5, w + 6, 2.4, 'var(--m-cream-t)');
  const shutter = (x, y, w, h) => rect(x - 1.5, y - 1.5, w + 3, h + 1.5, 'var(--m-ink-l)') + rect(x, y, w, h, 'var(--m-stone-l)') + `<path d="${times(Math.floor(h / 4), i => `M${f(x)} ${f(y + i * 4 + 3)}h${f(w)}`)}" stroke="var(--m-stone-r)" stroke-width="1.3"/>`;
  const door = (x, y, w, h, k = 'teal') => rect(x - 1.5, y - 1.5, w + 3, h + 1.5, 'var(--m-ink-l)') + rect(x, y, w, h, m(k, 'l')) + rect(x + 2.5, y + 3, w - 5, h * .45, 'var(--w-lit)') + `<circle cx="${f(x + w - 3.5)}" cy="${f(y + h * .62)}" r="1.1" fill="var(--m-ochre-t)"/>`;
  // 雨棚从左墙挑出来，条纹一深一浅，前沿有垂边
  function awning(x, y, z, w, k, out = 15, n = Math.max(4, Math.round(w / 11))) {
    const s = w / n, tone = i => i % 2 ? ['cream', 't', 'l'] : [k, 't', 'l'];
    return shadeL(x, y, z, w) + times(n, i => { const [c, a, b] = tone(i), u = x + i * s; return poly([[u, y, z], [u + s, y, z], [u + s, y + out, z - 7], [u, y + out, z - 7]], m(c, a)) + poly([[u, y + out, z - 7], [u + s, y + out, z - 7], [u + s, y + out, z - 10], [u + s / 2, y + out, z - 12.5], [u, y + out, z - 10]], m(c, b)); });
  }
  const shadeL = (x, y, z, w) => poly([[x, y, z], [x + w, y, z], [x + w + 6, y, z - 20], [x + 3, y, z - 20]], 'var(--g-shadow)');

  // ── 街上的小东西 ──
  const tree = (x, y, s = 1, k = 'leaf') => { const [a, b] = at(x, y), blob = (dx, dy, r, c) => `<circle cx="${f(a + dx * s)}" cy="${f(b + dy * s)}" r="${f(r * s)}" fill="${m(k, c)}"/>`;
    return shade(x - 3, y - 3, 7, 7, 34 * s) + `<ellipse cx="${f(a + 15 * s)}" cy="${f(b + 3 * s)}" rx="${f(17 * s)}" ry="${f(8 * s)}" fill="var(--g-shadow)"/><path d="M${f(a - 1.8 * s)} ${b}l${f(.6 * s)} ${f(-20 * s)}h${f(2.6 * s)}l${f(.8 * s)} ${f(20 * s)}Z" fill="var(--m-trunk-l)"/>` +
      blob(7, -24, 11, 'r') + blob(-7, -25, 11.5, 'l') + blob(1, -34, 13, 'l') + blob(6, -33, 8, 'r') + blob(-3, -37, 9, 't') + blob(-10, -27, 5, 't') +
      `<path d="M${f(a - 6 * s)} ${f(b - 42 * s)}q${f(4 * s)} ${f(-4 * s)} ${f(9 * s)} ${f(-1 * s)}M${f(a + 4 * s)} ${f(b - 26 * s)}q${f(4 * s)} ${f(2 * s)} ${f(8 * s)} ${f(-1 * s)}M${f(a - 13 * s)} ${f(b - 22 * s)}q${f(4 * s)} ${f(3 * s)} ${f(8 * s)} 0" stroke="${m(k, 'r')}" stroke-width="${f(1.1 * s)}" fill="none" stroke-linecap="round"/>`; };
  const bush = (x, y, s = 1, k = 'leafb') => { const [a, b] = at(x, y); return `<ellipse cx="${f(a + 4 * s)}" cy="${b}" rx="${f(10 * s)}" ry="${f(4 * s)}" fill="var(--g-shadow)"/><circle cx="${f(a + 3 * s)}" cy="${f(b - 4 * s)}" r="${f(6 * s)}" fill="${m(k, 'r')}"/><circle cx="${f(a - 3 * s)}" cy="${f(b - 5 * s)}" r="${f(6 * s)}" fill="${m(k, 'l')}"/><circle cx="${f(a - 3.5 * s)}" cy="${f(b - 7.5 * s)}" r="${f(3 * s)}" fill="${m(k, 't')}"/>`; };
  const lamp = (x, y) => { const [a, b] = at(x, y); return `<path d="M${a} ${b}v-46q0-7 7-7h4" stroke="var(--m-ink-l)" stroke-width="2" fill="none"/><path d="M${f(a - 3)} ${b}h6" stroke="var(--m-ink-l)" stroke-width="3" stroke-linecap="round"/><path d="M${f(a + 8)} ${f(b - 54)}h8l3 6h-14Z" fill="var(--m-ink-l)"/><ellipse cx="${f(a + 12)}" cy="${f(b - 47)}" rx="5" ry="2.4" fill="var(--w-lamp)"/><circle class="glow" cx="${f(a + 12)}" cy="${f(b - 45)}" r="26" fill="url(#lampglow)"/>`; };
  // 街坊。大衣颜色由调用方给
  const person = (x, y, coat, o = {}) => { const [a, b] = at(x, y, o.z || 0), s = o.s || 1; return `<g transform="translate(${a} ${b}) scale(${o.flip ? -s : s} ${s})"><ellipse cx="6" cy="0" rx="9" ry="3" fill="var(--g-shadow)"/><path d="M-3-1v-9h2.6v9ZM.8-1v-9h2.600v9Z" fill="var(--m-ink-l)"/><path d="M-5-8q-1-13 5-13t5 13q-5 2-10 0Z" fill="${coat}"/><path d="M4-18l${o.reach ? '7-2' : '3 7'}" stroke="${coat}" stroke-width="2.6" stroke-linecap="round"/><circle cy="-24" r="3.800" fill="var(--skin)"/><path d="M-4-24q0-5 4-5t4 4q-3-1-5-1t-3 2Z" fill="var(--m-ink-r)"/></g>`; };
  const cat = (x, y, z = 0, s = .36) => { const [a, b] = at(x, y, z); return `<g transform="translate(${f(a - 14 * s)} ${f(b - 34 * s)}) scale(${s})"><path d="M4 34C-2 22 4 10 14 8L15-3l6 5h6l6-5 1 12c4 6 3 10 0 13 3 5 3 9 2 12Z" fill="var(--m-ink-r)"/><path d="M4 33c-10 2-14-4-10-9" stroke="var(--m-ink-r)" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M21 8.500h2M28 8.500h2" stroke="var(--w-lit)" stroke-width="2.4" stroke-linecap="round"/></g>`; };
  const bike = (x, y) => { const [a, b] = at(x, y); return `<g transform="translate(${a} ${b})" fill="none" stroke="var(--m-ink-l)" stroke-width="1.5"><ellipse cx="-8" cy="-6" rx="5" ry="6.500"/><ellipse cx="9" cy="3" rx="5" ry="6.500"/><path d="M-8-6 0-3l5-10M0-3l9 6-4-16M-6-13l2 5M3-14l5 1" stroke="var(--m-teal-l)" stroke-width="2" stroke-linecap="round"/></g>`; };
  // 屋顶
  const flat = (x, y, z, w, d, k) => box(x, y, z, w, d, 6, k) + poly([[x + 4, y + 4, z + 6], [x + w - 4, y + 4, z + 6], [x + w - 4, y + d - 4, z + 6], [x + 4, y + d - 4, z + 6]], m(k, 'l')) + poly([[x + 4, y + 4, z + 6], [x + w - 4, y + 4, z + 6], [x + w - 4, y + 9, z + 6], [x + 9, y + 9, z + 6], [x + 9, y + d - 4, z + 6], [x + 4, y + d - 4, z + 6]], m(k, 'r'));
  function gable(x, y, z, w, d, h, k, wall) {
    const c = y + d / 2, e = 4, n = Math.round(w / 9), tiles = (y0, z0, y1, z1, tone) => times(n, i => `<path d="${line([[x - e + (w + 2 * e) / n * (i + .5), y0, z0], [x - e + (w + 2 * e) / n * (i + .5), y1, z1]])}" stroke="${tone}" stroke-width="1.1" opacity=".55"/>`);
    return poly([[x - e, y - e, z - 2], [x + w + e, y - e, z - 2], [x + w + e, c, z + h], [x - e, c, z + h]], m(k, 'r')) + poly([[x + w, y, z], [x + w, y + d, z], [x + w, c, z + h - 2]], m(wall, 'r')) +
      poly([[x - e, y + d + e, z - 2], [x + w + e, y + d + e, z - 2], [x + w + e, c, z + h], [x - e, c, z + h]], m(k, 'l')) + tiles(y + d + e, z - 2, c, z + h, m(k, 'r')) +
      poly([[x - e, c - 2, z + h], [x + w + e, c - 2, z + h], [x + w + e, c + 2, z + h], [x - e, c + 2, z + h]], m(k, 't')) + `<path d="${line([[x - e, y + d + e, z - 2], [x + w + e, y + d + e, z - 2]])}" stroke="${m(k, 't')}" stroke-width="2"/>`;
  }
  const can = (x, y, z, r, h, k) => { const [a, b] = at(x, y, z), rx = r * 1.22, ry = r * .85, H = h * KZ; return `<path d="M${f(a - rx)} ${f(b - H)}v${f(H)}a${f(rx)} ${f(ry)} 0 0 0 ${f(rx * 2)} 0v${f(-H)}Z" fill="${m(k, 'l')}"/><path d="M${f(a + rx * .1)} ${f(b - H)}v${f(H + ry)}a${f(rx)} ${f(ry)} 0 0 0 ${f(rx * .9)} ${f(-ry)}v${f(-H)}Z" fill="${m(k, 'r')}"/><ellipse cx="${a}" cy="${f(b - H)}" rx="${f(rx)}" ry="${f(ry)}" fill="${m(k, 't')}"/>`; };
  // 正对读者的立牌。底边中点放在屏幕坐标 X、Y，深格写名目，浅格写读数，第二行写补充，横条表示已走的比例
  const span = (str, size) => [...String(str)].reduce((n, c) => n + (/[\x00-\x7f]/.test(c) ? .59 : 1.02), 0) * size;
  function plate(X, Y, {head = '', main, sub = '', tone = 'paper', k = 1, bar = null, post = 14, serif, edge}) {
    const hw = head ? span(head, 20) + 16 : 0, mw = Math.max(span(main, 21), span(sub, 14)) + 20, w = (hw + mw) * k, h = (sub ? 54 : 34) * k + (bar == null ? 0 : 9 * k), x = edge ? Math.max(edge[0] + 12, Math.min(edge[1] - w - 16, X - w / 2)) : X - w / 2, y = Y - h - post * k;
    const bg = {paper: 'var(--board-paper)', go: 'var(--go-deep)', short: 'var(--short)', wait: 'var(--g-walk)'}[tone], fg = tone === 'go' || tone === 'short' ? '#fff' : tone === 'wait' ? 'var(--teal-ink)' : 'var(--board-ink)';
    const t = (tx, ty, str, size, fill, fam = 'font-sans', wt = 700) => `<text x="${f(x + tx * k)}" y="${f(y + ty * k)}" style="font:${wt} ${f(size * k)}px var(--${fam})" fill="${fill}">${str}</text>`;
    return (post ? `<path d="M${f(x + 13 * k)} ${f(y + h)}v${f(post * k)}M${f(x + w - 13 * k)} ${f(y + h)}v${f(post * k)}" stroke="var(--m-ink-r)" stroke-width="${f(3 * k)}"/>` : '') + `<path d="M${f(x)} ${f(y)}l4-3h${f(w)}l-4 3ZM${f(x + w)} ${f(y)}l4-3v${f(h)}l-4 3Z" fill="var(--m-ink-t)"/>` + rect(x, y, w, h, 'var(--p-board)') + rect(x + hw * k + 2, y + 2, w - hw * k - 4, h - 4, bg) +
      (head ? t(8, sub ? 34 : 24, head, 20, '#FFFDF9', 'serif') : '') + t(hw + 10, 24.5, main, 21, fg, serif ? 'serif' : 'font-sans') + (sub ? t(hw + 10, 44, sub, 14, fg, 'font-sans', 500) : '') +
      (bar == null ? '' : rect(x + (hw + 10) * k, y + h - 11 * k, (mw - 20) * k, 4.5 * k, 'var(--g-curb)') + rect(x + (hw + 10) * k, y + h - 11 * k, (mw - 20) * k * Math.min(1, bar), 4.5 * k, bar > .75 ? 'var(--short)' : 'var(--go-deep)'));
  }
  return {plate, span, KX, KY, KZ, at, line, poly, box, m, onL, onR, onT, rect, shade, pane, shutter, door, awning, tree, bush, lamp, person, cat, bike, flat, gable, can};
})();
