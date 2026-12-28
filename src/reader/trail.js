// 第 04 章。比较独立的 C07 合成回放，绝不读取或替换读者的对局。
window.BookTrail = (() => {
  'use strict'
  const records = /*TRAIL_DATA*/
  const keys = [4, 5, 6, 12, 90]
  const max = Math.max(...Object.values(records).flatMap(rows => keys.map(d => Math.abs(rows[d-1].gap))))
  const ways = {rule: '书中调拨规则', model: '需求与晚到估计'}
  const answers = {send:'发车多', tie:'一样多', hold:'停发多'}
  const number = x => x.toLocaleString('zh-CN')
  const signed = x => (x < 0 ? '−' : x > 0 ? '+' : '') + number(Math.abs(x))
  const tone = x => x > 0 ? 'gain' : x < 0 ? 'loss' : ''
  const btn = (attr, text) => '<button type="button" '+attr+'>'+text+'</button>'

  function mount(article, state) {
    const title = [...article.querySelectorAll('h2')].find(h => h.textContent === '一趟车，算到第几天？')
    if (!title) return
    const lead = title.nextElementSibling
    const paper = lead.nextElementSibling
    const rule = paper.nextElementSibling, model = rule.nextElementSibling
    const kit = model.nextElementSibling
    paper.hidden = true
    const box = document.createElement('section')
    box.className = 'trail'
    box.setAttribute('aria-label','十店第 4 天发车和停发的两份账')
    paper.before(box)
    const st = state.trail ??= {way:'rule', day:6, picks:{}}
    const paths = {rule,model}
    for (const el of [rule,model,kit]) el.classList.add('trail-reading')
    function paint(focus) {
      const rows = records[st.way], end = rows.at(-1)
      const pick = st.picks[st.way]
      for (const [id, el] of Object.entries(paths)) {
        el.hidden = id !== st.way || !pick
        if (el.hidden) el.open = false
      }
      if (!pick) kit.open = false
      kit.hidden = !pick
      box.innerHTML = '<div class="tr-caption">第 5 天起，两边都用</div>' +
        '<div class="tr-policies" role="group" aria-label="第 5 天起的办法">' +
        Object.entries(ways).map(([id,name]) =>
          btn('data-way="'+id+'" aria-pressed="'+(id===st.way)+'"',name)).join('') + '</div>' +
        (!pick ? '<div class="tr-question">'+ (st.way === 'rule' ?
          '按计划缺口和余货调货。' : '估算收货店能多卖几件、发货店会少卖几件，再扣去车费和晚到风险。') +
          '先选再看账，原局不变。</div>' +
          '<div role="group" aria-label="第 90 天谁的累计净增多" class="tr-picks">' +
          Object.entries(answers).map(([k,name])=>btn('data-pick="'+k+'"',name)).join('')+'</div>' :
          '<div class="tr-verdict" tabindex="-1"><span>你选了「'+answers[pick]+'」</span>'+
          btn('data-repick','重新判断')+'</div>'+
          '<div class="tr-result">第 90 天，<b>'+ (end.gap ? (end.gap>0?'发车':'停发')+'多 '+number(Math.abs(end.gap))+' 元':'两边持平')+
          '</b>。点日期查账。</div>'+
          '<div class="tr-caption">累计净增差额 · 第 4 天发车减停发（元）</div>' +
          '<div class="tr-chart">' + keys.map(d=>{
            const g = rows[d-1].gap
            const bar = '<i aria-hidden="true"><span style="width:'+(50*Math.abs(g)/max)+'%"></span></i>'
            return btn('data-check-day="'+d+'" class="'+tone(g)+'" aria-label="第 '+d+' 天，发车减停发 '+signed(g)+' 元"',
              '<span>第 '+d+' 天</span>'+bar+'<b>'+signed(g)+'</b>')
          }).join('')+'</div>'+
          '<div class="tr-dates"><label for="tr-day">逐日查账</label><input type="range" min="4" max="90" step="1" id="tr-day" value="'+st.day+'"><output for="tr-day"></output></div>'+
          '<div class="tr-note" aria-live="polite" aria-atomic="true"></div>')
      if (pick) {
        showDay()
        box.querySelector('input').oninput = event => { st.day = Number(event.target.value); showDay() }
      }
      if (focus) {
        const target = box.querySelector(focus)
        target.focus({preventScroll:true})
        target.scrollIntoView({block:'nearest',behavior:'instant'})
      }
    }
    function showDay() {
      const rows = records[st.way], d = st.day, row = rows[d-1], previous = rows[d-2]
      const {hold, send, gap, sold, boxes, trips, late} = row
      const slider = box.querySelector('input')
      slider.value = String(d)
      slider.setAttribute('aria-valuetext','第 '+d+' 天')
      box.querySelector('output').textContent = '第 '+d+' 天'
      for (const b of box.querySelectorAll('[data-check-day]')) {
        b.setAttribute('aria-pressed', String(Number(b.dataset.checkDay) === d))
      }
      const terms = [['卖',sold,'件',7],['买',boxes,'箱',-24],['发',trips,'趟车',-12],['晚到',late,'次',-6]]
        .filter(([,v])=>v).map(([verb,v,unit,amount]) =>
          (v>0?'多':'少')+verb+' '+Math.abs(v)+' '+unit+'（'+signed(v*amount)+' 元）')
      const note = terms.length ? '这天，第 4 天发过车的一方'+terms.join('，')+'。' : '当天销量、采购箱数、发车和晚到次数都一样，差额没变。'
      const formula = number(send)+' − '+number(hold)+' ＝ <b class="'+tone(gap)+'">'+signed(gap)+' 元</b>'
      box.querySelector('.tr-note').innerHTML = '<div>第 '+d+' 天　'+formula+'</div>'+note+
        (terms.length ? '昨天差额 '+signed(previous.gap)+' 元，今天变化 '+signed(gap-previous.gap)+' 元。' : '')
    }
    box.onclick = event => {
      const b = event.target.closest('button')
      if (!b) return
      if (b.dataset.way) {
        if (b.dataset.way === st.way) return
        st.way = b.dataset.way
        paint('[data-way="'+st.way+'"]')
      } else if (b.dataset.pick) {
        st.picks[st.way] = b.dataset.pick
        paint('.tr-verdict')
      } else if (b.hasAttribute('data-repick')) {
        const prior = st.picks[st.way]
        delete st.picks[st.way]
        paint('[data-pick="'+prior+'"]')
      } else if (b.dataset.checkDay) {
        st.day = Number(b.dataset.checkDay)
        showDay()
        box.querySelector('.tr-note').scrollIntoView({block:'nearest',behavior:'instant'})
      }
    }
    paint()
  }
  return {mount}
})()
