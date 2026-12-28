// 除读者当前选择外，全部数字来自第 1 章公开小时记录。
;((sample) => {
  "use strict"
  const rated = sample.filter(r => r.test.length)
  const state = {key:0, days:1, pool:'same', answer:''}
  const total = xs => xs.reduce((a,b) => a+b, 0)
  const byShift = rows => [0,1,2,3].map(i => total(rows.map(row => row[i])))
  // Python 格式化取最近值，二进制浮点数恰好居中时选偶数。
  // 先用 2 的幂判定是否精确居中，避免乘以 10 时又舍入一次。
  const fixed = (value,digits) => {
    const units = value*2**(digits+1)
    if (units%4===1) return (Math.floor(value*10**digits)/10**digits).toFixed(digits)
    return value.toFixed(digits)
  }
  const format = n => fixed(n/100,2)
  const mae = n => fixed(n/100,4)
  const methods = {local:'用本店', peer:'借外店', tie:'一样准'}

  function forecast(target) {
    const others = sample.filter(s => s.city === target.city && s.store !== target.store)
    const same = others.filter(s => s.product === target.product)
    const fallback = state.pool === 'same' && !same.length
    const peers = state.pool === 'same' && same.length ? same : others
    const weights = byShift(peers.flatMap(s => s.train))
    const local = byShift(target.train.slice(-state.days)).map(x=>x/state.days)
    const peer = weights.map(x=>total(local)*x/total(weights))
    return {local,peer,others:peers.length,fallback}
  }

  function score(target) {
    const plan = forecast(target)
    const err = method => total(target.test.flatMap(([,actual]) =>
      actual.map((x,i)=>Math.abs(x - plan[method][i]))))
    const count = target.test.length * 4
    const local = err('local'), peer = err('peer')
    const best = Math.abs(peer-local)<1e-7 ? 'tie' : peer<local ? 'peer' : 'local'
    return {local,peer,count,best}
  }

  function feedback(target) {
    const result = score(target)
    const all = rated.map(score)
    const wins = key => all.filter(s=>s.best===key).length
    const count = total(all.map(s=>s.count))
    const avg = rule => mae(total(all.map(s=>s[rule]))/count)
    const conclusion = result.best==='tie' ? '两种方法打平' : methods[result.best]+'更准'
    return '<p><b>'+(state.answer===result.best?'猜对了。':'再看实售。')+conclusion+'。</b> 在有记录的 '+result.count+' 个班次里，本店平均每班差 '+mae(result.local/result.count)+' 点，借外店差 '+mae(result.peer/result.count)+' 点。</p>'+
      '<p>把每班预测与实售相减，取绝对值再求平均。用未四舍五入的预测算，差得越少越准。</p>'+
      '<p><b>换到全部 '+all.length+' 组、'+count+' 班</b>　平均每班差 <strong>'+avg('local')+'</strong> 点（本店）和 <strong>'+avg('peer')+'</strong> 点（借外店）。借外店有 '+wins('peer')+' 组更准、'+wins('tie')+' 组打平、'+wins('local')+' 组更差。另有 9 组没有合适的核对记录，跳过。</p>'+
      '<p>试着只改一项。店 1 和店 59 都要借吗？手里有 4 天流水后呢？</p>'
  }

  function mount(root) {
    const options = rated.map((r,i)=>'<option value="'+i+'">店 '+r.store+' · 商品 '+r.product+'</option>').join('')
    root.innerHTML = '<h3>一天的销量，怎么分到四个班？</h3>'+
      '<p>2024 年 6 月 29 日打烊了。拿本店最近几天的日均销量，给接下来三天各排同一份预测。用本店各班均值，还是借同城其他店过去四天的销售占比？</p>'+
      '<fieldset><legend>挑一家店和一个商品</legend><select aria-label="选店和商品" data-field="key">'+options+'</select>'+
      '<label>本店记录<select data-field="days"><option value="1">最近 1 天</option><option value="4">最近 4 天</option></select></label>'+
      '<label>参考范围<select data-field="pool"><option value="same">优先同款</option><option value="all">所有商品</option></select></label></fieldset>'+
      '<section data-forecast></section><p><b>你猜哪种方法每班平均差得少？</b></p>'+
      '<div class="field-vote">'+Object.entries(methods).map(([k,v])=>'<button type="button" data-vote="'+k+'">'+v+'</button>').join('')+'</div>'+
      '<section aria-live="polite" data-feedback></section>'
    function draw() {
      const target = rated[state.key], plan = forecast(target)
      const names = ['06–10','10–14','14–18','18–22']
      const actual = state.answer ? target.test : []
      const row = (label,values) => '<tr><th scope="row">'+label+'</th>'+values.map(v=>'<td>'+v+'</td>').join('')+'</tr>'
      const cells = names.map((name,i)=>row(name,[format(plan.local[i]),format(plan.peer[i])])).join('')
      const truth = actual.map(([date,values])=>'<p>'+date+'　'+values.map(format).join(' ／ ')+'</p>').join('')
      root.querySelector('[data-forecast]').innerHTML =
        '<p>本店日均 '+format(total(plan.local))+' 点。排除这家店的全部商品，'+
        (plan.fallback?'其他门店没有同款，改用所有商品。':'')+'参考 '+plan.others+' 组店品记录。</p>'+
        '<table><thead><tr><th scope="col">班次</th><th scope="col">本店预测</th><th scope="col">借外店</th></tr></thead><tbody>'+cells+'</tbody></table>'
      for (const b of root.querySelectorAll('[data-vote]')) b.setAttribute('aria-pressed',String(b.dataset.vote===state.answer))
      root.querySelector('[data-feedback]').innerHTML = state.answer ?
        feedback(target)+'<p><b>核对四班实售</b>　按上表从早到晚，单位为点。</p>'+truth : ''
    }
    for (const input of root.querySelectorAll('select')) {
      const key = input.dataset.field
      input.value = state[key]
      input.onchange = () => {
        state[key] = key==='pool' ? input.value : Number(input.value)
        state.answer = ''
        draw()
      }
    }
    root.querySelector('.field-vote').onclick = e => {
      const choice=e.target.closest('[data-vote]')
      if (!choice) return
      state.answer = choice.dataset.vote
      draw()
    }
    draw()
  }
  window.FieldLesson = {mount}
})(/*HOURLY_SALES*/)
