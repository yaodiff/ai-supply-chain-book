;(function (data) {
  "use strict"
  const { box, cost, price, salvage, gap } = data
  const paid = box * cost
  const money = n => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n) + ' 元'
  const mark = n => `<b class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${money(n)}</b>`
  const pick = n => n ? '订一箱' : '不订'
  // 只允许 1/4 的整倍数和整数元，计算中间量都能精确表示。
  function ledger(need, value) {
    const sold = Math.min(need, box), left = box - sold
    return { sold, left, gain: sold * price + left * value - paid }
  }
  function compare(choose, amount) {
    return `你选了「${pick(choose)}」。${amount === 0 ? '两种选择打平，按约定不订。' :
      '按到货日算，' + pick(amount > 0) + '更合算。'}`
  }
  function strip(sold) {
    return `<div class="ct-box" aria-hidden="true">${Array.from({length:box}, (_,i) =>
      `<i style="--sold:${100*Math.min(1,Math.max(0,sold-i))}%"></i>`).join('')}</div>`
  }
  function button(key, value, label, selected) {
    return `<button type="button" data-ct-${key}="${value}" aria-pressed="${selected === value}">${label}</button>`
  }
  function options(key, label, choices, selected) {
    return `<div class="ct-picks" role="group" aria-label="${label}">${choices.map(([v, name]) =>
      button(key,v,name,selected)).join('')}</div>`
  }
  const pair = [[0, '不订'], [1, '订一箱']]
  function mount(article, state) {
    if (article.dataset.page !== 'ch03') return
    const title = [...article.querySelectorAll('h2')].find(h=>h.textContent.includes('最后一箱'))
    const next = [...article.querySelectorAll('h3')].find(h=>h.textContent.includes('平均都缺四瓶'))
    if (!title || !next) return
    function answerAfter(start) {
      for (let el = start.nextElementSibling; el; el = el.nextElementSibling) {
        if (el.matches('details')) return el
        if (el.matches('h2, h3')) break
      }
      throw new Error('第 03 章缺少手算答案')
    }
    const base = () => ({need:gap, value:salvage, choose:null, low:0, storeA:null, storeB:null})
    const s = state.carton ??= base()
    function lesson(anchor, id, label, render) {
      const area = document.createElement('section')
      area.id = id
      area.className = 'ct-lab'
      area.setAttribute('aria-label', label)
      anchor.before(area)
      function refresh() { area.innerHTML = render() }
      refresh()
      area.addEventListener('click', e => {
        const target = e.target.closest('button')
        if (!target) return
        e.stopPropagation()
        const attr = target.getAttributeNames().find(a => a.startsWith('data-ct-'))
        if (!attr) return
        const key = attr.slice(8), raw = target.getAttribute(attr)
        const field = {a:'storeA', b:'storeB', need:'need', value:'value', low:'low', choose:'choose'}[key]
        if (key === 'reset') {
          if (id === 'ct-one') Object.assign(s, {need:gap,value:salvage,choose:null})
          else Object.assign(s, {low:0,storeA:null,storeB:null})
        } else if (field) {
          const n = Number(raw)
          if (n === s[field]) return
          s[field] = n
          if (key === 'low') s.storeB = null
          if (key === 'need' || key === 'value') s.choose = null
        } else return
        refresh()
        const active = area.querySelector(`[${attr}="${raw}"]`)
        active.focus({preventScroll:true})
        // 当内容折叠或变长时，保持正在操作的控件可见。
        const r = active.getBoundingClientRect()
        const viewport = area.closest('#read-scroll').getBoundingClientRect()
        if (r.top < viewport.top || r.bottom > viewport.bottom) active.scrollIntoView({block:'center',behavior:'instant'})
      })
    }
    lesson(answerAfter(title), 'ct-one', '按到货当天的价值选一箱或零箱', () => {
      const {sold,left,gain} = ledger(s.need,s.value)
      const voted = s.choose !== null
      return `<div class="ct-head"><strong>只多订一箱</strong><button type="button" data-ct-reset="one">恢复原题</button></div>
        <p class="ct-small">一箱 ${box} 瓶，货款 ${paid} 元，每瓶卖 ${price} 元。不订的差额是 0 元，打平就不订。这里只试算，不改原单。</p>
        <div class="ct-line"><b>到货日缺口</b><span>${s.need === gap ? '小树预计' : '另设情形'} ${s.need} 瓶</span></div>
        ${options('need','指定到货日缺口（瓶）', [1,gap,3,4,6].map(n=>[n,n+' 瓶']),s.need)}
        <div class="ct-line"><b>剩下一瓶值多少？</b></div>
        ${options('value','余货每瓶估值',[[salvage,'原估值 '+salvage+' 元'],[cost,'按进价退 '+cost+' 元']],s.value)}
        <p class="ct-question">这箱货，你订吗？</p>
        ${options('choose','要不要多订一箱',pair,s.choose)}
        <div role="status" aria-live="polite">${voted ? `<div class="ct-after">
        <div class="ct-line"><b>一箱比零箱的差额</b>${mark(gain)}</div>
        ${strip(sold)}
        <div class="ct-line ct-small"><span>青色 · 预计卖 ${sold} 瓶</span><span>余 ${left} 瓶</span></div>
        <p>${sold} × ${price} ＋ ${left} × ${s.value} − ${paid} ＝ ${mark(gain)}</p>
        <p>${compare(s.choose,gain)}</p>
        <p class="ct-small">${s.need === gap ? '每格一瓶。1.75 是预测量，实际按整瓶卖。' : '试着只改余货估值，看看决定会不会变。'}${s.value===cost?' 按进价退货是另设的合同。':''}</p></div>` : ''}</div>`
    })
    lesson(answerAfter(next),
      'ct-two', '比较相同平均缺口的两间店', () => {
      const high = 8 - s.low
      const a = ledger(4, salvage), slow = ledger(s.low, salvage), busy = ledger(high, salvage)
      const avg = (slow.gain + busy.gain)/2, sold = (slow.sold + busy.sold)/2
      const complete = s.storeA !== null && s.storeB !== null
      function line(caption, demand, acc) {
        return `<div class="ct-case"><div class="ct-line"><span>${caption} · 缺 ${demand} 瓶</span>${mark(acc.gain)}</div>
          ${strip(acc.sold)}<div class="ct-small">卖 ${acc.sold} 瓶，余 ${acc.left} 瓶${demand>box ? '，还有 '+(demand-box)+' 人没买到' : ''}</div></div>`
      }
      return `<div class="ct-head"><strong>两家店，各签一次</strong><button type="button" data-ct-reset="two">恢复原题</button></div>
        <p class="ct-small">余货每瓶估 ${salvage} 元。乙店两种缺口各占一半。</p>
        <p class="ct-question">甲店每次缺 4 瓶</p>${options('a','甲店的决定',pair,s.storeA)}
        <p class="ct-question">乙店缺 ${s.low} 瓶或 ${high} 瓶</p>${options('b','乙店的决定',pair,s.storeB)}
        <div role="status" aria-live="polite">${complete ? `<div class="ct-after">
          <b>多订一箱，差额是多少？</b>
          ${line('甲店',4,a)}${line('乙店第一种',s.low,slow)}${line('乙店第二种',high,busy)}
          <p>甲店，${compare(s.storeA,a.gain)}</p>
          <p>乙店平均卖出 (${slow.sold} ＋ ${busy.sold}) ÷ 2 ＝ ${sold} 瓶。两笔差额取平均是 ${mark(avg)}。${compare(s.storeB,avg)}</p>
          <p class="ct-small">${avg === a.gain ? '两种缺口都不超过六瓶。这时用平均数也能算对。' : '直接用平均缺口算，会把这一箱的价值高估 '+(a.gain-avg)+' 元。忙时多出来的需求，一箱装不下。'}</p>
        </div>` : `<p class="ct-small">${s.storeA===null&&s.storeB===null?'两张都选好，再一起对账。':s.storeA===null?'再给甲店签一张。':'再给乙店签一张。'}</p>`}</div>
        <p class="ct-question">换一对缺口，再签乙店</p>
        ${options('low','乙店两种缺口（瓶）',[0,1,2,3,4].map(n=>[n,n+' / '+(8-n)]),s.low)}`
    })
  }
  window.BookCarton = {mount}
})(/*CARTON_DATA*/);
