// 酸奶店第 1 天开卖前：画中货架、门外今明后天落货位与下方柜台开单表双向联动。
// 仅作用于第 1 天开卖前（#book.op-cover），不动第 2–30 天、回单、阅读器、引擎与存档协议。
;(() => {
  "use strict";
  const book = document.getElementById('book');
  if (!book) return;

  const $ = (s, r = document) => r.querySelector(s);
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mqNarrow = matchMedia('(max-width: 899px)');
  const mqTablet = matchMedia('(min-width: 680px) and (max-width: 899px)');
  const useWideSvg = () => !mqNarrow.matches || mqTablet.matches;

  let syncing = false;
  let activeKey = null; // 'sign' | 'stock' | 'day0' | 'day1' | 'order' | null
  let pulseTimer = 0;

  function isOpening() {
    if (!book.classList.contains('shop') || book.dataset.view !== 'ask') return false;
    const badge = document.getElementById('day-badge');
    return Boolean(badge && /第\s*1\s*\/\s*\d+\s*天/.test(badge.textContent));
  }

  function activeSvg() {
    const plate = document.getElementById('plate');
    if (!plate) return null;
    const branch = useWideSvg() ? '.wide svg' : '.narrow svg';
    return plate.querySelector(branch) || plate.querySelector('svg');
  }

  function findPlaqueBox(svg, label) {
    const texts = [...svg.querySelectorAll('text')];
    const index = texts.findIndex(el => el.textContent.trim() === label);
    if (index < 0) return null;
    let board = texts[index]?.previousElementSibling;
    while (board && !board.matches('rect[fill="var(--p-board)"]')) board = board.previousElementSibling;
    if (!board) return null;
    if (label === '槐荫小铺') board.setAttribute('data-op-sign', '1');
    return {board, mainText: texts[index + 1]?.textContent.trim() || ''};
  }

  function tagSceneNodes(svg) {
    const orderPad = svg.querySelector('path[stroke="var(--go)"][stroke-dasharray="10 6"]');
    if (orderPad) orderPad.setAttribute('data-op-pad', 'order');
    const waitPads = [...svg.querySelectorAll('path[stroke="var(--g-paint)"][stroke-width="3"]')];
    if (waitPads[0]) waitPads[0].setAttribute('data-op-pad', 'day0');
    if (waitPads[1]) waitPads[1].setAttribute('data-op-pad', 'day1');
  }

  function enhanceHeader() {
    const head = book.querySelector('.over .head');
    if (!head || head.classList.contains('op-masthead')) return;
    const badge = head.querySelector('#day-badge');
    const badgeText = badge ? badge.textContent.trim() : '第 1 / 30 天';
    head.classList.add('op-masthead');
    head.innerHTML =
      `<strong class="op-book-title">动手学 AI 供应链</strong>` +
      `<span class="op-head-meta"><span class="op-day-tag">第 1 天 · 开卖前</span><span id="day-badge">${badgeText}</span></span>`;
  }

  function focusQty(scrollIfNeeded = true) {
    const q = $('[data-qty]', book);
    if (!q) return;
    if (scrollIfNeeded) {
      const rect = q.getBoundingClientRect();
      const outOfView = rect.top < 64 || rect.bottom > innerHeight - 16;
      if (outOfView) {
        q.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
    }
    q.focus({ preventScroll: true });
    const wrap = q.closest('.qty');
    if (wrap && !reducedMotion()) {
      clearTimeout(pulseTimer);
      wrap.classList.add('op-qty-focus');
      pulseTimer = setTimeout(() => wrap.classList.remove('op-qty-focus'), 900);
    }
  }

  function updateHighlights(plate) {
    const isStockGroup = activeKey === 'sign' || activeKey === 'stock' || activeKey === 'day0' || activeKey === 'day1';
    const isOrderGroup = activeKey === 'order';
    plate.classList.toggle('op-hl-stock', isStockGroup);
    plate.classList.toggle('op-hl-sign', activeKey === 'sign');
    plate.classList.toggle('op-hl-day0', activeKey === 'day0' || activeKey === 'stock' || activeKey === 'sign');
    plate.classList.toggle('op-hl-day1', activeKey === 'day1' || activeKey === 'stock' || activeKey === 'sign');
    plate.classList.toggle('op-hl-order', isOrderGroup);

    book.querySelector('[data-op-row="stock"]')?.classList.toggle('is-linked', isStockGroup);
    book.querySelector('[data-op-row="order"]')?.classList.toggle('is-linked', isOrderGroup);
    book.querySelector('[data-op-row="money"]')?.classList.toggle('is-linked', isOrderGroup);
    book.querySelector('[data-op-day="0"]')?.classList.toggle('is-linked', activeKey === 'day0' || activeKey === 'stock' || activeKey === 'sign');
    book.querySelector('[data-op-day="1"]')?.classList.toggle('is-linked', activeKey === 'day1' || activeKey === 'stock' || activeKey === 'sign');
    book.querySelector('[data-op-day="2"]')?.classList.toggle('is-linked', isOrderGroup);
  }

  function projectBox(plate, box) {
    const r = box.board.getBoundingClientRect(), p = plate.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return {left: r.left - p.left, center: r.top - p.top + r.height / 2, width: r.width, height: r.height};
  }

  function buildHotspots(plate) {
    const svg = activeSvg();
    if (!svg) return;
    // 桌面宽图保持原版 x=-640..+600 与顶部晨雾，仅裁去画底多余空路，完整保留全部立牌与脚柱
    if (useWideSvg() && !mqTablet.matches) {
      svg.setAttribute('viewBox', '-640 -200 1240 546');
      svg.setAttribute('preserveAspectRatio', 'xMidYMin slice');
    }
    tagSceneNodes(svg);

    let layer = plate.querySelector('.op-layer');
    if (layer) layer.remove();
    layer = document.createElement('div');
    layer.className = 'op-layer';
    layer.setAttribute('role', 'group');
    layer.setAttribute('aria-label', '画中店牌与到货日牌联动入口');

    const q = $('[data-qty]', book);
    const raw = q ? q.value.trim().replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)) : '';
    const valid = raw !== '' && /^\d+$/.test(raw) && q?.getAttribute('aria-invalid') !== 'true';
    const orderAria = valid
      ? (+raw > 0 ? `后天预计到 ${+raw} 箱（${+raw * 6} 瓶），点击聚焦箱数框修改` : '后天暂定不订（0 瓶），点击聚焦箱数框修改')
      : '后天等你签，点击聚焦订货箱数输入框';

    const items = [];
    const signBox = findPlaqueBox(svg, '槐荫小铺');
    if (signBox) items.push({ key: 'sign', cls: 'op-spot-sign', box: signBox, aria: '店牌：对照开单表今明现货 24 瓶' });
    const stockBox = findPlaqueBox(svg, '现货');
    if (stockBox) items.push({ key: 'stock', cls: 'op-spot-stock', box: stockBox, aria: `现货 ${stockBox.mainText || '24 瓶'}：对照开单表今明两天靠现货开卖` });
    const day0Box = findPlaqueBox(svg, '今早');
    if (day0Box) items.push({ key: 'day0', cls: 'op-spot-day', box: day0Box, aria: `今早 ${day0Box.mainText || '没有到货'}：对照开单表今天 0 瓶到货` });
    const day1Box = findPlaqueBox(svg, '明天');
    if (day1Box) items.push({ key: 'day1', cls: 'op-spot-day', box: day1Box, aria: `明天 ${day1Box.mainText || '没有货到'}：对照开单表明天 0 瓶到货` });
    const orderBox = findPlaqueBox(svg, '后天');
    if (orderBox) items.push({ key: 'order', cls: 'op-spot-order', box: orderBox, aria: orderAria });

    const minH = innerWidth < 360 ? 36 : 44;
    for (const item of items) {
      const proj = projectBox(plate, item.box);
      if (!proj) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'op-spot ' + item.cls;
      btn.dataset.opSpot = item.key;
      btn.setAttribute('aria-label', item.aria);
      if (item.key !== 'order') {
        btn.setAttribute('aria-pressed', String(activeKey === item.key));
      } else {
        btn.setAttribute('aria-controls', 'qty');
      }
      const hitH = Math.max(minH, proj.height);
      if (item.key === 'sign') {
        const padPx = 3;
        const left = proj.left - padPx, top = proj.center - proj.height / 2 - padPx;
        const w = proj.width + padPx * 2, h = proj.height + padPx * 2;
        btn.style.left = left.toFixed(2) + 'px';
        btn.style.top = (top + h / 2).toFixed(2) + 'px';
        btn.style.width = w.toFixed(2) + 'px';
        btn.style.height = h.toFixed(2) + 'px';
        const ctm = item.box.board.getScreenCTM();
        const pRect = plate.getBoundingClientRect();
        if (ctm) {
          const bx = +item.box.board.getAttribute('x'), by = +item.box.board.getAttribute('y');
          const bw = +item.box.board.getAttribute('width'), bh = +item.box.board.getAttribute('height');
          const padSvg = 3;
          const pts = [
            [bx - padSvg, by - padSvg],
            [bx + bw + padSvg, by - padSvg],
            [bx + bw + padSvg, by + bh + padSvg],
            [bx - padSvg, by + bh + padSvg],
          ].map(([x, y]) => {
            const sx = ctm.a * x + ctm.c * y + ctm.e - pRect.left - left;
            const sy = ctm.b * x + ctm.d * y + ctm.f - pRect.top - top;
            return `${sx.toFixed(1)}px ${sy.toFixed(1)}px`;
          });
          btn.style.clipPath = `polygon(${pts.join(',')})`;
        }
      } else {
        btn.style.left = proj.left.toFixed(2) + 'px';
        btn.style.top = proj.center.toFixed(2) + 'px';
        btn.style.width = Math.max(44, proj.width).toFixed(2) + 'px';
        btn.style.height = hitH.toFixed(2) + 'px';
      }
      btn.style.setProperty('--op-vis-h', proj.height.toFixed(1) + 'px');
      btn.style.transform = 'translateY(-50%)';
      layer.appendChild(btn);
    }
    plate.appendChild(layer);
  }

  const BOOK_OBS_OPT = { childList: true, attributes: true, attributeFilter: ['class', 'data-view'] };
  const PLATE_OBS_OPT = { childList: true };
  const obs = new MutationObserver(() => { if (!syncing) sync(); });

  function reconnect() {
    obs.takeRecords();
    obs.observe(book, BOOK_OBS_OPT);
    const plate = document.getElementById('plate');
    if (plate) obs.observe(plate, PLATE_OBS_OPT);
  }

  function sync() {
    if (syncing) return;
    syncing = true;
    obs.disconnect();
    try {
      const on = isOpening();
      book.classList.toggle('op-cover', on);
      if (!on) { activeKey = null; return; }
      enhanceHeader();
      const plate = document.getElementById('plate');
      if (plate) {
        plate.classList.add('op-plate');
        buildHotspots(plate);
        updateHighlights(plate);
      }
    } finally {
      reconnect();
      syncing = false;
    }
  }

  function activateSpot(key, shouldFocusQty = true) {
    const plate = document.getElementById('plate');
    if (!plate || !isOpening()) return;
    if (key === 'order') {
      activeKey = 'order';
      plate.querySelectorAll('[data-op-spot][aria-pressed]').forEach(b => b.setAttribute('aria-pressed', 'false'));
      updateHighlights(plate);
      if (shouldFocusQty) focusQty(true);
      return;
    }
    activeKey = activeKey === key ? null : key;
    plate.querySelectorAll('[data-op-spot]').forEach(btn => {
      if (btn.dataset.opSpot !== 'order') btn.setAttribute('aria-pressed', String(btn.dataset.opSpot === activeKey));
    });
    updateHighlights(plate);
    const row = book.querySelector('[data-op-row="stock"]');
    if (activeKey && row) {
      const r = row.getBoundingClientRect();
      if (r.bottom > innerHeight || r.top < 56) row.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }

  book.addEventListener('click', e => {
    if (!isOpening()) return;
    const spot = e.target.closest('[data-op-spot]');
    if (spot) { e.stopPropagation(); activateSpot(spot.dataset.opSpot, true); return; }
    const row = e.target.closest('[data-op-row]');
    if (row) {
      const kind = row.dataset.opRow;
      if (kind === 'order' || kind === 'money') activateSpot('order', true);
      else activateSpot('stock', false);
      return;
    }
    const tick = e.target.closest('[data-op-day]');
    if (tick) {
      const d = tick.dataset.opDay;
      if (d === '2') activateSpot('order', true);
      else activateSpot(d === '0' ? 'day0' : 'day1', false);
    }
  });

  book.addEventListener('pointerover', e => {
    if (!isOpening()) return;
    const plate = document.getElementById('plate');
    if (!plate) return;
    if (e.target.closest('[data-op-spot="sign"]')) plate.classList.add('op-hl-sign');
    if (e.target.closest('[data-op-row="stock"]')) plate.classList.add('op-hl-stock');
    if (e.target.closest('[data-op-row="order"],[data-op-row="money"]')) plate.classList.add('op-hl-order');
  });

  book.addEventListener('pointerout', e => {
    if (!isOpening()) return;
    const plate = document.getElementById('plate');
    if (!plate) return;
    if (e.target.closest('[data-op-spot="sign"]') && activeKey !== 'sign') plate.classList.remove('op-hl-sign');
    if (e.target.closest('[data-op-row="stock"]') && !['sign', 'stock', 'day0', 'day1'].includes(activeKey)) plate.classList.remove('op-hl-stock');
    if (e.target.closest('[data-op-row="order"],[data-op-row="money"]') && activeKey !== 'order') plate.classList.remove('op-hl-order');
  });

  book.addEventListener('focusin', e => {
    if (!isOpening()) return;
    if (e.target.matches('[data-qty]')) {
      activeKey = 'order';
      const plate = document.getElementById('plate');
      if (plate) updateHighlights(plate);
    }
  });

  book.addEventListener('input', e => {
    if (e.target.matches('[data-qty]')) {
      clearTimeout(pulseTimer);
      e.target.closest('.qty')?.classList.remove('op-qty-focus');
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && activeKey && !document.querySelector('dialog[open]') && isOpening()) {
      activeKey = null;
      sync();
    }
  });

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => { if (isOpening()) sync(); });
  });
  mqNarrow.addEventListener('change', () => sync());
  mqTablet.addEventListener('change', () => sync());

  sync();
})();
