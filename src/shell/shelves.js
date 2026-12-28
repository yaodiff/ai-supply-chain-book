// 看完一整月后，才有三本已经核过的逐日单据。沿用日账当前选中的日期。
const ShelfLedger = (() => {
  "use strict";

  const rack = (a, rows, name) => {
    const {doc, stock} = a;
    const sold = doc.实售, lost = doc.需求 - sold, total = doc.需求 + stock;
    const label = lost ? `缺 ${lost} 瓶` : stock ? `剩 ${stock} 瓶` : '刚好卖完';
    // 每层装六瓶。大量备货时只画前五层，实物之外的余量另列。
    const count = Math.min(total, 30), h = rows * 42, foot = h + 12;
    let rails = '', jars = '';
    for (let i = 0; i < rows; i++) {
      const y = 9 + 42 * (i + 1);
      rails += `<path d="M8 ${y}l4 -5h204l4 5Z" fill="var(--p-wood-l)"/><path d="M8 ${y}h212v4H8Z" fill="var(--p-wood)"/>`;
    }
    for (let i = 0; i < count; i++) {
      const kind = i < sold ? 'sold' : i < doc.需求 ? 'miss' : 'jar';
      const x = 29 + (i % 6) * 34, y = 45 + Math.floor(i / 6) * 42;
      if (kind === 'miss') jars += `<rect x="${x - 14}" y="${y - 31}" width="28" height="36" rx="9" fill="var(--coral)" opacity=".14"/><path d="M${x - 6} ${y - 1}l12 -14" stroke="var(--coral-ink)" stroke-width="3"/>`;
      jars += `<use href="#j-${kind}" x="${x}" y="${y}"/>`;
    }
    return `<li><h4>${Fmt.esc(name)}</h4>
      <svg viewBox="0 0 228 ${foot + 6}" aria-hidden="true" focusable="false">
      <rect x="8" y="6" width="212" height="${h}" fill="var(--surface-inset)"/>
      <path d="M7 ${foot}V5H221V${foot}" fill="none" stroke="var(--p-wood-d)" stroke-width="7"/>
      <path d="M3 2H225V9H3Z" fill="var(--p-wood)"/>${rails}${jars}</svg>
      <p>卖 ${sold} 瓶</p><strong class="${lost ? 'neg' : ''}">${label}</strong>
      <small>到货 ${doc.到货} 瓶</small><small>订货 ${doc.订箱} 箱</small>${doc.报废 ? `<small>报废 ${doc.报废} 瓶</small>` : ''}
      ${total > count ? `<small>图外另有 ${total - count} 瓶</small>` : ''}</li>`;
  };

  function explainDay(x, day, samples) {
    const row = x.vsModel?.days?.[day - 1];
    if (!row || row.day !== day) return '';
    const [mine, tree] = samples.map(a => a.doc);
    const more = n => n > 0 ? '多' : '少';
    const diff = (n,verb,unit) => more(n) + verb + ' ' + Math.abs(n) + ' ' + unit;
    const actions = [];
    if (mine.实售 !== tree.实售) actions.push(diff(mine.实售 - tree.实售,'卖','瓶'));
    if (mine.订箱 !== tree.订箱) actions.push(diff(mine.订箱 - tree.订箱,'订','箱'));
    if (mine.报废 !== tree.报废) actions.push(diff(mine.报废 - tree.报废,'报废','瓶'));
    const state = v => v === 0 ? '持平' : (v > 0 ? '领先 ' : '落后 ') + Fmt.int(Math.abs(v)) + ' 元';
    const end = row.change === 0 ? '累计仍' + state(row.gap) : '累计从' + state(row.previous) + '变为' + state(row.gap);
    const today = row.change === 0 ? '今天净增相同' : '今天的净增额' + more(row.change) + ' ' + Fmt.int(Math.abs(row.change)) + ' 元';
    return `<p class="shelf-result">和回归树比，${actions.length ? '你' + actions.join('、') + '，' : ''}${today}。<b>${end}。</b></p>`;
  }

  function draw(ctx, day) {
    const {scene, x, state} = ctx;
    if (scene !== 'shop' || !state.done || !x.done || !x.verified || !Number.isInteger(day) || day < 1 || day > x.through) return '';
    const paths = [x.player, x.model, x.base];
    const labels = ['你', state.modelName, state.baseName];
    const samples = paths.map(all => all?.[day - 1]);
    if (!samples.every(a => a?.doc && a.day === day && a.doc.需求 === samples[0].doc.需求)) return '';
    const qty = samples[0].doc.需求;
    const rows = Math.min(5, Math.max(1, Math.ceil(Math.max(...samples.map(a => a.stock + qty)) / 6)));
    const n = samples.map(a => a.doc.到货);
    let timeline = '';
    if (day > 2 && Math.max(...n) !== Math.min(...n)) {
      const orders = paths.map(all => all[day - 3].doc.订箱);
      if (orders.every((q,i) => q * 6 === n[i])) timeline = `<p class="shelf-note">今天到的是第 ${day - 2} 天的订单。你订了 ${orders[0]} 箱，回归树订了 ${orders[1]} 箱，均值法订了 ${orders[2]} 箱。</p>`;
    }
    return `<figure class="shelf-ledger"><figcaption>第 ${day} 天，顾客想买 ${qty} 瓶</figcaption>
      <ol>${samples.map((e, i) => rack(e, rows, labels[i])).join('')}</ol>
      <div class="shelf-key">${[['sold','已售'],['jar','剩货'],['miss','缺货']].map(([k,v])=>`<span><svg viewBox="-18 -33 36 41" aria-hidden="true"><use href="#j-${k}"/></svg>${v}</span>`).join('')}</div>
      ${timeline}${explainDay(x,day,samples)}</figure>`;
  }
  return {draw};
})();

// 与三方金额共用日账日期。切日和重签后都重读这次已经核实的账。
Comparison.onDayChange(({ctx,day}) => {
  const dst = document.querySelector('#ledger [data-cmp-day-slot]');
  if (!dst || Number(dst.dataset.day) !== day) return;
  const content = ShelfLedger.draw(ctx, day);
  if (!content) return;
  const inner = dst.closest('[data-cmp-trend]');
  inner.querySelector('.cmp-axis')?.after(dst);
  dst.innerHTML = content;
  inner.classList.add('has-shelves');
});
