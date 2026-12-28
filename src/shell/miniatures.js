// 目录和章首用的小模型。一部一座，都从街区里拆下来的零件搭成，不带读数。
const Miniatures = (() => {
  "use strict";
  const {times} = Art, {at, poly, box, m, onL, onR, rect, line, shade, tree, bush, lamp, person, cat, gable, flat, pane, shutter} = Iso;
  const base = (w, d, k = 'var(--g-walk)') => shade(0, 0, w, d, 12, -9) + box(0, 0, -9, w, d, 9, 'stone') + poly([[0, 0], [w, 0], [w, d], [0, d]], k);
  const wrap = (box4, body) => `<svg viewBox="${box4}" aria-hidden="true" focusable="false">${body}</svg>`;
  const jarAt = (x, y, z = 0, s = .8, k = 'jar') => { const [a, b] = at(x, y, z); return `<use href="#j-${k}" transform="translate(${a} ${b}) scale(${s})"/>`; };
  const book = (x, y, z, w, d, h, k) => box(x, y, z, w, d, h, k) + onL(x, y + d, z + h, rect(3, 2.5, w - 3, h - 5, 'var(--m-cream-t)') + `<path d="M4 ${h / 2}h${w - 5}" stroke="var(--m-cream-l)"/>`) + onR(x + w, y + d, z + h, rect(6, h / 2 - 1.5, d * .4, 3, 'var(--m-ochre-t)'));
  const parts = [
    () => wrap('-150 -92 316 254', base(150, 150) + Town.house('甲', 14, -8, false) + tree(136, 58, .9) + Goods.put('i-crate', 22, 98) + Goods.put('i-crate', 54, 98) + Goods.put('i-crate', 22, 98, 21) + jarAt(104, 112, 0, .72) + jarAt(122, 116, 0, .72) + person(92, 84, 'var(--m-plum-l)')),
    () => wrap('-156 -74 366 268', base(246, 132, 'var(--m-cream-t)') + Dairy.steps(Array(18).fill('jar').concat(Array(6).fill('sold')), 4, 6) + person(200, 126, 'var(--m-teal-l)', {s: 1.4, reach: 1})),
    () => wrap('-172 -100 372 282', base(196, 176) + shade(12, 8, 172, 84, 62) + box(12, 8, 0, 172, 84, 58, 'slate') + onL(12, 92, 58, rect(0, 0, 172, 6, m('cream', 't')) + shutter(12, 18, 40, 38) + shutter(66, 18, 40, 38) + shutter(120, 18, 40, 38)) + onR(184, 92, 58, pane(18, 14, 46, 16, 0, 3)) + gable(12, 8, 58, 172, 84, 30, 'tile', 'slate') + times(6, i => Goods.put('i-crate', 20 + i % 3 * 31, 104 + Math.floor(i / 3) * 31)) + times(3, i => Goods.put('i-crate', 20 + i * 31, 104, 21)) + jarAt(140, 122, 0, .8, 'last') + jarAt(160, 126, 0, .8, 'last') + lamp(188, 60)),
    () => wrap('-196 -66 392 262', base(212, 196, 'var(--g-road)') + `<path d="${times(4, i => line([[14 + i * 52, 98], [42 + i * 52, 98]]))}" stroke="var(--g-zebra)" stroke-width="4"/>` + Yard.car(52, 18, 'L-006') + Goods.truck(70, 132, '-x', 1)),
    () => wrap('-185 -70 380 270', base(210, 188) + poly([[0, 0], [210, 0], [210, 88], [0, 88]], 'var(--g-road)') + Goods.truck(64, 42, '-x', 1) + Goods.put('i-crate', 24, 110) + Goods.put('i-crate', 56, 110) + Goods.put('i-crate', 24, 110, 21) + person(99, 128, 'var(--m-teal-l)') + tree(176, 120, .85)),
    () => wrap('-140 -92 300 222', base(150, 128) + book(24, 22, 0, 96, 76, 18, 'teal') + book(30, 26, 18, 88, 70, 14, 'brick') + book(26, 24, 32, 90, 72, 20, 'slate') + book(34, 30, 52, 76, 62, 12, 'ochre') + cat(76, 64, 64, .72) + bush(138, 100, 1.1))
  ];
  const cover = () => Dairy.scene({cells: Array(24).fill('jar'), slots: [], cover: true});
  return {part: n => parts[n] ? parts[n]() : '', cover};
})();
