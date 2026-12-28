// 第 14 章。只改变首单。调用原对局引擎重开两本合成账，不读写读者的对局。
window.BookFirstOrder = (() => {
  'use strict'
  const labels = {one:'首单一箱', same:'一样多', two:'首单两箱'}
  const rules = {base:'七日均值', auto:'三层树'}
  const money = x => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toLocaleString('zh-CN')
  const lead = x => x === 0 ? 'same' : x > 0 ? 'one' : 'two'

  function replay(code, rule) {
    const moves = Array(SC.shop.days-1).fill('@'+rule)
    return ['1','2'].map(first => SC.shop.run(code, [first,...moves]).history)
  }

  function mount(article, state, jump) {
    const heading = [...article.querySelectorAll('h2')].find(h => h.textContent === '少订一箱，月底多赚还是少赚？')
    if (!heading) return
    const prompt = heading.nextElementSibling
    const tree = article.querySelector('#tree-lab')
    if (tree) {
      const next = document.createElement('button')
      next.type = 'button'
      next.className = 'fo-next'
      next.textContent = '从首单算到月底，换个规则再试 ↓'
      next.onclick = () => jump(heading)
      tree.after(next)
    }
    const section = document.createElement('section')
    section.className = 'first-order'
    section.setAttribute('aria-label','首单一箱和两箱的两本账')
    const s = state.firstOrder ??= {code:'H02', rule:'base', picks:{}, day:30}
    const buttons = (key, values) => Object.entries(values).map(([value,text]) =>
      '<button type="button" data-fo-'+key+'="'+value+'">'+text+'</button>').join('')
    section.innerHTML =
      '<div class="fo-row"><span>合成客流</span><div role="group" aria-label="合成客流">'+buttons('code',{H02:'H02',H01:'H01'})+'</div></div>'+
      '<div class="fo-row"><span>第 2 天起都用</span><div role="group" aria-label="后续补货规则">'+buttons('rule',rules)+'</div></div>'+
      '<p>月底哪家净资产增得多？选完再看两本账。</p>'+
      '<div class="fo-answers" role="group" aria-label="预测月底净增">'+buttons('guess',labels)+'</div>'+
      '<div class="fo-bill" hidden><div class="fo-verdict" role="status"></div>'+
      '<div class="fo-days" role="group" aria-label="比较哪天打烊时的账">'+buttons('day',{1:'第 1 天',3:'第 3 天',4:'第 4 天',30:'月底'})+'</div>'+
      '<div class="fo-record" aria-live="polite"></div></div>'+
      '<div class="fo-tail"><span>单独试算，保留原局。</span><button type="button" data-fo-reset>重猜本题</button></div>'
    prompt.after(section)
    const box = name => section.querySelector(name)
    const key = () => s.code + '/' + s.rule
    const selected = (type,value) => {
      for (const b of section.querySelectorAll('[data-fo-'+type+']'))
        b.setAttribute('aria-pressed',String(b.getAttribute('data-fo-'+type) === String(value)))
    }
    let books
    function render() {
      const guess = s.picks[key()]
      selected('code',s.code)
      selected('rule',s.rule)
      selected('guess',guess)
      box('.fo-bill').hidden = !guess
      box('[data-fo-reset]').disabled = !guess
      if (!guess) {
        box('.fo-record').textContent = box('.fo-verdict').textContent = ''
        return
      }
      books ??= replay(s.code,s.rule)
      const diff = books[0].at(-1).delta - books[1].at(-1).delta
      box('.fo-verdict').textContent = (guess === lead(diff) ? '猜对了。' : '再看一遍账。') +
        (diff ? labels[lead(diff)]+'的店月底多 '+Math.abs(diff)+' 元。' : '两家店月底净增一样多。')
      selected('day',s.day)
      const [a,b] = books.map(rows => rows[s.day-1])
      const gap = a.delta - b.delta
      const total = (rows,k) => rows.slice(0,s.day).reduce((n,row) => n+row[k],0)
      const change = k => total(books[0],k)-total(books[1],k)
      const sold = change('sold'), bought = change('boxes'), rest = a.stock+a.transit-b.stock-b.transit
      const row = (name,x,y,unit) => '<div><span>'+name+'</span><span>'+x+unit+'</span><span>'+y+unit+'</span></div>'
      box('.fo-record').innerHTML =
        '<div class="fo-ledger">'+row('截至第 '+s.day+' 天','首单一箱','首单两箱','')+
        row('累计售出',total(books[0],'sold'),total(books[1],'sold'),' 瓶')+
        row('累计订货',total(books[0],'boxes'),total(books[1],'boxes'),' 箱')+
        row('余货含在途',a.stock+a.transit,b.stock+b.transit,' 瓶')+
        row('净资产增量',money(a.delta),money(b.delta),' 元')+'</div>'+
        '<p>首单一箱减首单两箱，净增差 <b class="'+(gap<0?'fo-loss':'')+'">'+money(gap)+' 元</b>。</p>'+
        '<p>销售收入 '+money(10*sold)+' 元，进货款对净增的影响 '+money(-36*bought)+' 元，余货和在途按每瓶 2 元折算，货值差 '+money(2*rest)+' 元。</p>'
    }
    section.addEventListener('click', event => {
      const b = event.target.closest('button')
      if (!b || b.disabled) return
      const d = b.dataset
      if (d.foCode || d.foRule) {
        s.code = d.foCode || s.code
        s.rule = d.foRule || s.rule
        books = null
        s.day = 30
      } else if (d.foGuess) {
        s.picks[key()] = d.foGuess
        s.day = 30
      } else if (d.foDay) s.day = Number(d.foDay)
      else if ('foReset' in d) {
        delete s.picks[key()]
        s.day = 30
        box('[data-fo-guess]').focus()
      } else return
      render()
    })
    render()
  }
  return {mount}
})()
