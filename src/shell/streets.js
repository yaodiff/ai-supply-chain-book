// 把十家店铺进路网，再画上这一车的来去。晨间、预览和打烊共用同一张底图。
const Streets = (() => {
  "use strict";
  const {times, f} = Art, {at, poly, line, onT, tree, bush, lamp, person, bike, cat, rect} = Iso, {S, L, FY, GRID, HOUSE, house, board, filler, DECO} = Town;
  const lotGround = (x, y, own) => poly([[x, y], [x + L, y], [x + L, y + L], [x, y + L]], own ? 'var(--g-walk)' : 'var(--g-walk-far)') + `<path d="${line([[x, y + L], [x + L, y + L], [x + L, y]])}" stroke="var(--g-curb)" stroke-width="3" fill="none"/>`;
  // 每格的地砖缝、斑马线、井盖，只在凑近时看得清
  const paving = (x, y) => `<path d="${times(5, i => line([[x + 2, y + 70 + i * 13, 0], [x + L - 2, y + 70 + i * 13, 0]]))}${times(8, i => line([[x + 8 + i * 17, y + 66], [x + 8 + i * 17, y + L - 2]]))}" stroke="var(--g-curb)" stroke-width=".8" opacity=".6"/>`;
  const roads = (x, y, n) => { const p = [];
    for (let k = 0; k < 6; k++) { p.push(poly([[x + L - 24, y + L + 7 + k * 9], [x + L - 6, y + L + 7 + k * 9], [x + L - 6, y + L + 12 + k * 9], [x + L - 24, y + L + 12 + k * 9]], 'var(--g-zebra)'), poly([[x + L + 7 + k * 9, y + L - 24], [x + L + 12 + k * 9, y + L - 24], [x + L + 12 + k * 9, y + L - 6], [x + L + 7 + k * 9, y + L - 6]], 'var(--g-zebra)')); }
    for (let k = 0; k < 4; k++) p.push(`<path d="${line([[x + 6 + k * 26, y + L + 32], [x + 20 + k * 26, y + L + 32]])}${line([[x + L + 32, y + 6 + k * 26], [x + L + 32, y + 20 + k * 26]])}" stroke="var(--g-zebra)" stroke-width="2.2"/>`);
    if (n % 3 === 0) p.push(onT(x + 60, y + L + 46, 0, '<circle r="6" fill="var(--g-curb)" stroke="var(--g-shadow)" stroke-width="1.5"/><path d="M-4 0h8M0-4v8" stroke="var(--g-shadow)"/>'));
    return p.join(''); };
  // 箱堆的位置：大店两排，小店一排
  const spot = (s, x, y) => { const n = s.plan / 8, two = n > 2; return [x + (n > 4 ? 8 : 12), y + (two ? 75 : 88)]; };
  const LANE = 24;
  // 车只走路面。先到店门前的横路，再借一条竖路换排，最后开到收货店门口
  function way(a, b, ax, bx, [x0, , w]) {
    const ya = a[1] * S + L + LANE, yb = b[1] * S + L + LANE, from = [ax, a[1] * S + L - 6], to = [bx, b[1] * S + L + 4];
    if (a[1] === b[1]) return {pts: [from, [ax, ya], [bx, ya], to], turn: null, ya, yb};
    const cols = [-3, -2, -1, 0, 1, 2, 3].map(i => i * S + L + LANE), off = r => [ya, yb].some(y => { const X = at(r, y)[0]; return X < x0 + 40 || X > x0 + w - 40; }) ? 9999 : 0, cost = r => Math.abs(ax - r) + Math.abs(bx - r) + off(r), xr = cols.reduce((p, r) => cost(r) < cost(p) ? r : p);
    return {pts: [from, [ax, ya], [xr, ya], [xr, yb], [bx, yb], to], turn: xr, ya, yb};
  }
  // 沿路线挑停车点：先躲开店牌和前面的房子，再靠近路程中段
  const hull = pts => { const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), x = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = l => { const h = []; for (const q of l) { while (h.length > 1 && x(h.at(-2), h.at(-1), q) <= 0) h.pop(); h.push(q); } h.pop(); return h; }; return [...half(p), ...half(p.slice().reverse())]; };
  const inside = (h, [x, y]) => h.every((a, i) => { const b = h[(i + 1) % h.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0; });
  const solid = (x, y, w, h) => hull([0, h].flatMap(z => [[x, y + Town.Y0], [x + w, y + Town.Y0], [x, y + FY + 11], [x + w, y + FY + 11]].map(([a, b]) => at(a, b, z))));
  function parked(w, frames, walls, [bx, by, bw]) {
    const legs = w.pts.slice(1, -1), spots = []; let run = 0;
    for (let i = 1; i < legs.length; i++) { const [a, b] = [legs[i - 1], legs[i]], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.abs(dx) + Math.abs(dy); for (let t = 38; t <= len - (i === legs.length - 1 ? 66 : 38); t += 12) spots.push({at: run + t, x: a[0] + dx / len * t, y: a[1] + dy / len * t, dir: (dx + dy > 0 ? '+' : '-') + (dx ? 'x' : 'y')}); run += len; }
    if (!spots.length) { const [a, b] = [legs[0], legs.at(-1)]; spots.push({at: 0, x: (a[0] + b[0]) / 2, y: a[1], dir: (b[0] > a[0] ? '+' : '-') + 'x'}); }
    const best = spots.map(s => { const lx = s.dir[1] === 'x' ? 33 : 15, ly = s.dir[1] === 'x' ? 15 : 33, row = Math.floor(s.x / S) + Math.floor(s.y / S); let hit = 0;
      for (const [u, v, z] of [[-1, -1, 30], [1, -1, 30], [-1, 1, 30], [1, 1, 30], [0, 0, 18], [-1, 1, 2], [1, 1, 2], [0, 1, 4]]) { const p = at(s.x + u * lx, s.y + v * ly, z); if (frames.some(f => p[0] > f[0] && p[0] < f[2] && p[1] > f[1] && p[1] < f[3])) hit += 2; else if (walls.some(q => q.row > row && inside(q.hull, p))) hit++; if (p[0] < bx + 8 || p[0] > bx + bw - 8) hit += 3; }
      return {...s, lx, ly, cost: hit * 1000 + Math.abs(s.at - run / 2)}; }).reduce((p, s) => s.cost < p.cost ? s : p);
    return [best.x - best.lx, best.y - best.ly, best.dir];
  }
  function town({stores, route, narrow, phase = 'morning', late, grid, hint}) {
    const g = GRID[grid || (narrow ? 'tall' : 'wide')], [bx, by, bw, bh] = g.box, dusk = phase === 'dusk', own = new Map(g.cells.slice(0, stores.length).map((c, i) => [c.join(), i])), idx = n => stores.findIndex(s => s.name === n);
    const cells = [];
    for (let i = -6; i <= 7; i++) for (let j = -6; j <= 7; j++) { const [cx, cy] = at(i * S + L / 2, j * S + L / 2); if (cx > bx - 150 && cx < bx + bw + 150 && cy > by - 90 && cy < by + bh + 130) cells.push([i, j]); }
    cells.sort((a, b) => a[0] + a[1] - b[0] - b[1] || a[0] - b[0]);
    const from = route && idx(route[0]), to = route && idx(route[1]), piles = stores.map((s, i) => { const [ci, cj] = g.cells[i], [px, py] = spot(s, ci * S, cj * S); return {...Goods.pile(px, py, s.stock, s.plan, {minus: !dusk && i === from, plus: !dusk && i === to, calm: dusk}), px, py}; });
    // 手机上选定路线后，无关的店只留店名和现货，让出路面
    const dim = k => narrow && !dusk && !grid && route && k !== from && k !== to;
    // 预览时发货店先少一箱，少掉的那只画成虚线
    if (route && !dusk) { const s = stores[from], p = piles[from]; Object.assign(p, Goods.pile(p.px, p.py, s.stock - 8, s.plan, {minus: 1})); }
    let ground = '', trip = '', xray = '', van = null;
    for (const [i, j] of cells) ground += lotGround(i * S, j * S, own.has(i + ',' + j)) + roads(i * S, j * S, i * 5 + j * 3 + 60);
    if (hint) trip = stores.map((s, k) => { if (s.name !== hint.from && !hint.to.includes(s.name)) return ''; const [ci, cj] = g.cells[k], x = ci * S, y = cj * S; return poly([[x, y], [x + L, y], [x + L, y + L], [x, y + L]], 'var(--go-soft)', `stroke="var(--go)" stroke-width="3" ${s.name === hint.from ? '' : 'stroke-dasharray="9 6"'}`); }).join('');
    if (route) {
      const w = way(g.cells[from], g.cells[to], piles[from].px + 14, piles[to].px + 14, g.box), d = line(w.pts.map(p => [...p, 0]));
      trip = [from, to].map(n => { const [ci, cj] = g.cells[n], x = ci * S, y = cj * S; return poly([[x, y], [x + L, y], [x + L, y + L], [x, y + L]], 'var(--go-soft)', 'stroke="var(--go)" stroke-width="3"'); }).join('') + `<path d="${d}" stroke="var(--surface)" stroke-width="${narrow ? 21 : 15}" fill="none" stroke-linejoin="round"/><path class="lane" d="${d}" stroke="var(--go)" stroke-width="${narrow ? 12 : 8}" fill="none" stroke-linejoin="round" ${late ? 'stroke-dasharray="12 9"' : ''}/>`;
      const e = w.pts.at(-1); trip += poly([[e[0] - 17, e[1] + 6], [e[0] + 17, e[1] + 6], [e[0], e[1] - 15]], 'var(--go)');
      xray = `<path d="${d}" stroke="var(--go)" stroke-width="${narrow ? 7 : 5}" stroke-dasharray="${narrow ? '9 8' : '8 7'}" fill="none" opacity=".9"/>`; van = dusk && !late ? null : parked(w, stores.map((s, k) => board(g.cells[k][0] * S, g.cells[k][1] * S, {...s, dusk}, {big: narrow, mini: !!grid, brief: dim(k), edge: [bx, bx + bw], w: HOUSE[s.name].w, h: HOUSE[s.name].h, frame: 1, tag: k === from || k === to ? '+8' : ''})), cells.map(([i, j]) => { const k = own.get(i + ',' + j), c = k == null ? {w: L, h: 46} : HOUSE[stores[k].name]; return {row: i + j, hull: solid(i * S, j * S, c.w, c.h + 3)}; }), g.box);
    }
    const vanRow = van && Math.floor(van[0] / S) + Math.floor(van[1] / S); let body = '', lights = '', signs = '', lastRow = -99;
    const drop = r => { if (van && lastRow <= vanRow && r > vanRow) body += Goods.truck(...van, 1); lastRow = r; };
    for (const [i, j] of cells) {
      const x = i * S, y = j * S, k = own.get(i + ',' + j); drop(i + j);
      if (k == null) { body += filler(i, j, x, y); continue; }
      const s = stores[k], p = piles[k], hs = HOUSE[s.name], tight = s.plan > 32;
      signs += `<g data-store="${s.name}">` + board(x, y, {...s, dusk}, {big: narrow, mini: !!grid, brief: dim(k), edge: [bx, bx + bw], w: hs.w, h: hs.h, lit: k === from || k === to || hint?.from === s.name || hint?.to.includes(s.name), tag: dusk ? '' : k === from ? '−8' : k === to ? '+8' : hint?.from === s.name ? '发' : hint?.to.includes(s.name) ? '收' : ''}) + '</g>';
      body += `<g data-store="${s.name}">${paving(x, y)}${house(s.name, x, y, dusk)}${hs.extra === 'tree' ? tree(x + 122, y + 58, .95) : hs.extra === 'bush' ? bush(x + 124, y + 56, 1.1) + bush(x + 128, y + 40, .9) : hs.extra === 'bike' ? bike(x + 122, y + 74) : ''}${p.ground}${!dusk && DECO[s.name] && !tight ? DECO[s.name](x, y) : ''}${p.goods}</g>` + (s.plan < 24 ? lamp(x + L - 4, y + L - 5) : '');
      if (dusk && s.plan < 24) { const [a, b] = at(x + L - 4, y + L - 5); lights += `<circle cx="${a + 12}" cy="${b - 45}" r="58" fill="url(#lampglow)"/><ellipse cx="${a + 12}" cy="${b + 2}" rx="52" ry="24" fill="url(#lampglow)" opacity=".7"/>`; }
    }
    drop(99);
    const said = (grid ? (route ? '' : '今天没有发车。') : '') + `${grid ? '' : dusk ? '打烊后的十家店街区。' : '开门前的十家店街区。'}${stores.map(s => `${s.name}店现货 ${s.stock} 件，一天计划 ${s.plan} 件${s.coming ? `，在途 ${s.coming} 件` : ''}`).join('；')}。${route ? `一车 8 件从${route[0]}店开往${route[1]}店${late ? '，晚到' : dusk ? '' : '，还没签'}。` : ''}`;
    return `<svg class="town ${phase}" viewBox="${g.box.join(' ')}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${said}"><rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="var(--g-road)"/>${ground}${trip}${body}${xray}${dusk ? `<rect class="veil" x="${bx}" y="${by}" width="${bw}" height="${bh}"/>${lights}` : ''}<rect x="${bx}" y="${by}" width="${bw}" height="${grid ? 0 : narrow ? 60 : 190}" fill="url(#mist)"/>${signs}${grid && !route ? Iso.plate(bx + bw / 2, by + bh / 2 + 30, {main: '没有发车', tone: 'wait', k: 2.6, post: 0}) : ''}</svg>`;
  }
  return {town};
})();
