// 十店街区。每家店一栋不同的房子，门前地上画着一天的计划，箱子摞起来就是现货。
const Town = (() => {
  "use strict";
  const {times, rnd, reset, f} = Art, {at, poly, box, m, onL, onR, onT, rect, shade, pane, shutter, door, awning, tree, bush, lamp, person, cat, bike, flat, gable, can, line} = Iso;
  const S = 200, L = 136, Y0 = 24, D = 42, FY = Y0 + D;
  // 店在路网里的格子。横幅三四三排，竖幅两列五排，都按甲到癸从上往下读
  const GRID = {
    wide: {cells: [[-1, 1], [0, 0], [1, -1], [-1, 2], [0, 1], [1, 0], [2, -1], [0, 2], [1, 1], [2, 0]], box: [-662, -206, 1300, 616]},
    tall: {cells: [[-1, 1], [0, 0], [0, 1], [1, 0], [0, 2], [1, 1], [1, 2], [2, 1], [1, 3], [2, 2]], box: [-500, -84, 800, 760]},
    pair: {cells: [[0, 0], [1, -1]], box: [-150, -146, 646, 344]}
  };
  const roofBits = {
    tank: (x, y, z) => box(x, y, z, 3, 3, 8, 'ink') + box(x + 14, y + 12, z, 3, 3, 8, 'ink') + can(x + 9, y + 8, z + 8, 10, 18, 'slate') + can(x + 9, y + 8, z + 26, 6, 3, 'tile'),
    ac: (x, y, z) => box(x, y, z, 16, 12, 11, 'stone') + onL(x, y + 12, z + 11, `<circle cx="8" cy="5.500" r="4" fill="var(--m-ink-l)"/><path d="M8 1.500v8M4 5.500h8" stroke="var(--m-stone-t)" stroke-width=".8"/>`),
    garden: (x, y, z) => box(x, y, z, 34, 12, 5, 'trunk') + bush(x + 7, y + 7, .8) + '' + bush(x + 18, y + 7, .95, 'leaf') + bush(x + 28, y + 7, .8),
    skylight: (x, y, z) => box(x, y, z, 26, 14, 5, 'slate') + poly([[x + 2, y + 2, z + 5], [x + 24, y + 2, z + 5], [x + 24, y + 12, z + 5], [x + 2, y + 12, z + 5]], 'var(--w-lit)') + `<path d="${line([[x + 13, y + 2, z + 5], [x + 13, y + 12, z + 5]])}" stroke="var(--m-ink-l)"/>`,
    laundry: (x, y, z) => { const p = at(x, y, z), q = at(x + 44, y, z); return `<path d="M${p[0]} ${p[1]}v-18M${q[0]} ${q[1]}v-18M${p[0]} ${p[1] - 17}Q${(p[0] + q[0]) / 2} ${(p[1] + q[1]) / 2 - 12} ${q[0]} ${q[1] - 17}" stroke="var(--m-ink-l)" stroke-width="1.1" fill="none"/>` + onL(x + 7, y, z + 15, rect(0, 0, 8, 11, 'var(--m-rose-t)') + rect(11, 1, 7, 9, 'var(--m-cream-t)') + rect(21, 1, 9, 12, 'var(--m-slate-t)')); },
    chimney: (x, y, z) => box(x, y, z, 9, 9, 20, 'brick') + box(x - 1, y - 1, z + 20, 11, 11, 3, 'cream')
  };
  // 房子的差别：面宽、层高、墙、顶、雨棚。大店楼高，小店平房
  const HOUSE = {
    甲: {w: 104, h: 48, wall: 'cream', roof: ['gable', 'tile', 26], shade: 'slate', extra: 'tree', bits: [['chimney', 78, 20, 6]]},
    乙: {w: 112, h: 54, wall: 'sage', roof: ['flat', 'stone'], shade: 'teal', extra: 'bush', bits: [['tank', 78, 10, 6]]},
    丙: {w: 118, h: 50, wall: 'brick', roof: ['gable', 'plum', 22], shade: 'ochre', extra: 'bike'},
    丁: {w: 136, h: 80, wall: 'slate', roof: ['flat', 'cream'], shade: 'teal', floors: 2, bits: [['ac', 100, 8, 6], ['ac', 78, 8, 6], ['skylight', 34, 12, 6]]},
    戊: {w: 136, h: 72, wall: 'rose', roof: ['flat', 'stone'], shade: 'brick', floors: 2, bits: [['laundry', 14, 14, 6], ['tank', 104, 8, 6]]},
    己: {w: 128, h: 66, wall: 'ochre', roof: ['flat', 'cream'], shade: 'slate', floors: 2, bits: [['garden', 70, 12, 6], ['ac', 16, 12, 6]]},
    庚: {w: 122, h: 52, wall: 'plum', roof: ['gable', 'tile', 24], shade: 'rose', extra: 'bush'},
    辛: {w: 106, h: 50, wall: 'cream', roof: ['flat', 'sage'], shade: 'teal', extra: 'tree', bits: [['garden', 60, 12, 6]]},
    壬: {w: 100, h: 68, wall: 'slate', roof: ['flat', 'stone'], shade: 'ochre', extra: 'bike', floors: 2, bits: [['ac', 72, 12, 6]]},
    癸: {w: 112, h: 48, wall: 'sage', roof: ['gable', 'brick', 24], shade: 'cream', extra: 'tree', bits: [['chimney', 20, 20, 6]]}
  };
  function house(name, x, y, shut, alt) {
    const c = HOUSE[name], {w, h, wall} = c, [kind, k, rise] = c.roof, z = 3, top = z + h, ground = c.floors ? 44 : h - 2;
    let face = rect(0, h - 5, w, 5, 'var(--m-stone-r)', 'opacity=".55"');
    if (c.floors) face += times(Math.floor((w - 12) / 27), i => pane(10 + i * 27, 7, 15, h - ground - 13, (i * 7 + name.charCodeAt(0)) % 3, 2)) + rect(0, h - ground - 1, w, 2.5, m(wall, 't'));
    // 门脸：一扇门，一面橱窗。打烊拉下卷帘
    face += shut ? shutter(9, h - 28, w - 40, 23) + shutter(w - 25, h - 29, 16, 29) : pane(9, h - 27, w - 40, 21, 1, Math.round((w - 40) / 18)) + door(w - 25, h - 29, 16, 29, c.shade === 'teal' ? 'brick' : 'teal');
    const side = pane(9, 9, 12, 14, name.charCodeAt(0) % 2, 2) + (c.floors ? pane(9, h - 28, 12, 14, 0, 2) : '') + `<path d="M37 0v${h - 3}" stroke="${m('stone', 'l')}" stroke-width="2.4"/>` + rect(24, h - 22, 12, 9, m('stone', 't')) + `<circle cx="30" cy="${h - 17.5}" r="3" fill="var(--m-ink-l)"/>`;
    const roof = kind === 'flat' ? flat(x, y + Y0, top, w, D, k) : gable(x, y + Y0, top, w, D, rise, k, wall);
    const bits = (c.bits || []).map(([b, dx, dy, dz]) => roofBits[b](x + dx, y + Y0 + dy, top + dz)).join('');
    return shade(x, y + Y0, w, D, h) + box(x, y + Y0, z, w, D, h, wall) + onL(x, y + FY, top, face) + onR(x + w, y + FY, top, side) + roof + bits + awning(x + 4, y + FY, z + ground - 5, w - 8, c.shade, 11);
  }
  // 店招正对读者立在屋顶。深格是店名，浅格是现货和一天的计划；缺货时浅格变红。打烊后浅格改写还剩几件或缺几件
  function board(x, y, s, {big, w, h, lit, tag, frame, brief, edge, mini}) {
    const k = mini ? 2.2 : brief ? 1.12 : big ? 1.42 : 1, q = big ? 19.5 : 18, main = s.miss ? `缺${s.miss}` : String(s.stock), sub = s.dusk ? (s.miss ? '' : '剩') : brief ? '' : '/' + s.plan, short = s.dusk ? s.miss > 0 : s.stock < s.plan;
    const mw = [...main].reduce((n, c) => n + (/\d/.test(c) ? 16.4 : 27), 0), sw = [...sub].reduce((n, c) => n + (/[\d/]/.test(c) ? q * .58 : q * 1.02), 0), core = (38 + 9 + mw + sw + 10) * k, bw = core + (tag ? 42 * k : 0), bh = 38 * k;
    const [cx, cy] = at(x + w * (w > 120 ? .33 : .46), y + Y0 + D * .62, 3 + h), X = Math.max(edge[0] + 10, Math.min(edge[1] - bw - 14, cx - core / 2)), Y = cy - bh - 9 * k, ink = short ? '#fff' : 'var(--board-ink)';
    if (frame) return [X - 4, Y - 6, X + bw + 8, Y + bh + 4];
    const t = (tx, str, size, fill, fam, o = '') => `<text x="${f(X + tx * k)}" y="${f(Y + 28.5 * k)}" style="font:700 ${f(size * k)}px var(--${fam})" fill="${fill}" ${o}>${str}</text>`;
    return `<path d="M${f(X + 16 * k)} ${f(Y + bh)}v${f(9 * k + 5)}M${f(X + bw - 16 * k)} ${f(Y + bh)}v${f(9 * k - 1)}" stroke="var(--m-ink-r)" stroke-width="3.4"/><path d="M${f(X + bw)} ${f(Y)}l5-3v${f(bh)}l-5 3ZM${f(X)} ${f(Y)}l5-3h${f(bw)}l-5 3Z" fill="var(--m-ink-t)"/>` +
      rect(X, Y, bw, bh, 'var(--p-board)') + rect(X + 38 * k, Y + 2.5, core - 38 * k - 2.5, bh - 5, short ? 'var(--short)' : 'var(--board-paper)') + (lit ? `<rect x="${f(X - 3)}" y="${f(Y - 3)}" width="${f(bw + 6)}" height="${f(bh + 6)}" fill="none" stroke="var(--go)" stroke-width="${big ? 7 : 4.5}"/>` : '') +
      (tag ? rect(X + core, Y, 42 * k, bh, 'var(--go-deep)') + t(core / k + 5, tag, 24, '#fff', 'font-sans') : '') + t(5, s.name, 28, '#FFFDF9', 'serif') + (s.dusk && !s.miss ? t(45, sub, q, 'var(--board-ink)', 'font-sans') + t(45 + sw + 3, main, 27, ink, 'font-sans') : t(45, main, s.miss ? 25 : 27, ink, 'font-sans') + (sub ? t(45 + mw + 1, sub, q, ink, 'font-sans') : ''));
  }
  // 街坊填在没有店的格子里，颜色压低，只给街区一个来处
  function filler(i, j, x, y) {
    reset(Math.abs(i * 73 + j * 191) * 37 + 911); const kind = Math.abs(i * 3 + j * 5) % 4;
    if (kind === 1) return poly([[x + 6, y + 6], [x + L - 6, y + 6], [x + L - 6, y + L - 6], [x + 6, y + L - 6]], 'var(--g-grass)') + (Math.abs(i) % 2 ? poly([[x + 30, y + 58], [x + 90, y + 50], [x + 104, y + 96], [x + 42, y + 108]], 'var(--g-water)') : '') + [[24, 24], [70, 22], [112, 40], [28, 78], [110, 112], [66, 118]].map(([a, b], n) => tree(x + a + rnd(-5, 5), y + b, .8 + rnd(.35), n % 2 ? 'leaf' : 'leafb')).join('');
    const h = 26 + Math.floor(rnd(3)) * 12, w = 60 + rnd(24), two = L - w - 14, wins = (n, hh) => times(n, q => rect(7 + q * 15, 8, 7, 9, 'var(--w-far)') + (hh > 34 ? rect(7 + q * 15, 24, 7, 9, 'var(--w-far)') : ''));
    const block = (bx, by, bw, bd, bh, g) => shade(bx, by, bw, bd, bh) + box(bx, by, 3, bw, bd, bh, 'far') + onL(bx, by + bd, 3 + bh, wins(Math.floor((bw - 6) / 15), bh)) + (g ? gable(bx, by, 3 + bh, bw, bd, 16, 'stone', 'far') : flat(bx, by, 3 + bh, bw, bd, 'far'));
    return block(x + 4, y + 8, w, 48, h, kind === 2) + block(x + w + 12, y + 10, two - 4, 44, h * .7, kind !== 2) + tree(x + 20, y + 84, .8, 'leafb') + tree(x + 96, y + 94, .95, 'leafb') + block(x + 34, y + 80, 48, 36, 22, 1);
  }
  const DECO = {甲: (x, y) => person(x + 46, y + 88, 'var(--m-plum-l)', {reach: 1}), 丙: (x, y) => cat(x + 104, y + 82), 丁: (x, y) => person(x + 6, y + 134, 'var(--m-brick-l)', {flip: 1}), 己: (x, y) => person(x + 112, y + 92, 'var(--m-teal-l)'), 辛: (x, y) => person(x + 70, y + 98, 'var(--m-ochre-l)', {flip: 1}) + person(x + 84, y + 100, 'var(--m-slate-l)', {s: .8})};
  return {S, L, Y0, D, FY, GRID, HOUSE, house, board, filler, DECO};
})();
