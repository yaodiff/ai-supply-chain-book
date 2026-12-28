;(() => {
  'use strict'
  const methods = {mean:'七天均值',tree:'三层树',lightgbm:'LightGBM',mlp:'小神经网络'}
  const plans = p => [
    ['原方案','tree',6],
    [p.model==='tree'?'模型不变':'只换模型',p.model,6],
    [p.extra===6?'余量不变':'只改余量','tree',p.extra],
    ['你的方案',p.model,p.extra]
  ]
  const money = n => n.toFixed(2)
  const signed = n => n>0 ? '+'+n : String(n)
  const compare = (n,count=1) => n===0?'打平':(n>0?'多':'少')+money(Math.abs(n)/count)+' 元'
  const sum = (rows,key) => rows.reduce((a,r)=>a+Number(r[key]),0)
  const desc = p => `${methods[p.model]} + ${p.extra} 瓶，每个未达标月赔 ${p.fee} 元`
  const months = n => Array.from({length:n},(_,i)=>n===12?'P'+String(i+1).padStart(2,'0'):'B'+String(i+1).padStart(3,'0'))
  const cost = (r,fee) => r.passed?0:fee
  const left = r => r.stock+r.transit
  function stats(data,p,n) {
    return plans(p).map(([label,model,extra])=>{
      const key=model+'/'+extra
      const rows=months(n).map(m=>data[m][key])
      const net=sum(rows,'net'), pass=sum(rows,'passed'), fine=p.fee*(n-pass)
      return {label,key,model,extra,net,pass,fine,paid:net-fine,miss:sum(rows,'missed'),waste:sum(rows,'wasted')}
    })
  }
  function summary(all,n) {
    const [a,,,d]=all
    return `<p class="ct-lead">扣赔后，你和原方案比，月均净增<b>${compare(d.paid-a.paid,n)}</b>。${d.pass===a.pass?'两家店达标月数相同。':`你${d.pass>a.pass?'多':'少'}达标 ${Math.abs(d.pass-a.pass)} 个月。`}</p>
      <table class="ct-score"><caption>${n} 个月 · 扣赔后的月均净增</caption>
      <thead><tr><th>方案</th><th>达标月</th><th>元 / 月</th></tr></thead>
      <tbody>${all.map(r=>`<tr><th scope="row">${r.label}<small>${methods[r.model]} + ${r.extra}</small></th><td>${r.pass}</td><td>${money(r.paid/n)}</td></tr>`).join('')}</tbody></table>
      <p class="ct-note">每月单独开店。用合计金额算差额，再四舍五入到分。</p>`
  }
  function details(all,n) {
    return `<details><summary>核对 ${n} 个月合计 · 净增、赔付与损耗</summary>
      <table class="ct-totals"><caption>净增、赔付按元，缺货、报废按瓶。</caption>
        <thead><tr><th>方案</th><th>赔前</th><th>赔付</th><th>缺货</th><th>报废</th></tr></thead>
        <tbody>${all.map(r=>`<tr><th scope="row">${r.label}</th><td>${r.net}</td><td>${r.fine}</td><td>${r.miss}</td><td>${r.waste}</td></tr>`).join('')}</tbody>
      </table></details>`
  }
  function lesson([a,b,c,d]) {
    if (a.key===d.key) return '你完全沿用了原方案。同一批客流、同一套规则，每月结果都相同。复盘时可以只改余量，看看缺货和报废怎样变。'
    if (a.key===b.key || a.key===c.key) return `你只改了${a.key===b.key?'余量':'模型'}，因此有两组重复的账。换另一项时，还要检查原先的改动是否依然划算。`
    const ab=b.paid-a.paid, cd=d.paid-c.paid
    return `原来留 6 瓶时，换成${methods[b.model]}，100 个月合计${compare(ab)}。改成留 ${c.extra} 瓶再换同一个模型，合计${compare(cd)}。`+
      (ab===cd?'这批账里，两种余量下换模型的收益相同。':
        `两项一起改，比把两项单独改的收益相加${compare(cd-ab)}。余量会改变缺货和实售，店长又会根据实售订货。跨过达标线还会省下一整笔赔付。`)
  }
  function best(all,fee) {
    const options=[...new Map(all.map(r=>[r.key,r])).values()]
    if(options.length===1) return '四行都是同一套方案。'
    const value=r=>r.net+r.pass*fee
    const top=Math.max(...options.map(value))
    const winners=options.filter(r=>value(r)===top)
    return winners.map(r=>methods[r.model]+' + '+r.extra+' 瓶').join('、')+
      (winners.length===options.length?'打平':winners.length>1?'并列领先':'领先')+'。'
  }
  function threshold(a,d) {
    const net=d.net-a.net, pass=d.pass-a.pass
    if (!pass) return `达标月数一样。赔付从 0 调到 300 元，两边扣得一样多，合计始终${compare(net)}。`
    const rate=-net/pass
    const rule=`每提高 1 元赔付，你相对原方案的百月差额就${pass>0?'增加':'减少'} ${Math.abs(pass)} 元。`
    if (rate<0 || rate>300) return rule+`在 0 到 300 元内，你的方案始终${net>0?'领先':'落后'}。`
    const lower=Math.ceil(rate)-1, higher=Math.floor(rate)+1
    return rule+(net%pass===0?`赔 ${rate} 元时恰好打平。`:`两边打平的赔付约为 ${money(rate)} 元。`)+
      (lower>=0?`赔 ${lower} 元，你${compare(net+pass*lower)}。`:'')+
      (higher<=300?`赔 ${higher} 元，你${compare(net+pass*higher)}。`:'')
  }
  function bill(a,d,fee) {
    const revenue=4*(d.sold-a.sold), waste=-6*(d.wasted-a.wasted)
    const end=-4*(left(d)-left(a)), penalty=cost(a,fee)-cost(d,fee)
    const fields=[['实售（瓶）',r=>r.sold],['缺货（瓶）',r=>r.missed],['报废（瓶）',r=>r.wasted],
      ['余货（瓶）',left],['赔前净增',r=>r.net],['赔付',r=>cost(r,fee)],['赔后净增',r=>r.net-cost(r,fee)]]
    return `<p>当月需求 ${a.demand} 瓶，至少卖出 <b>${Math.ceil(a.demand*95/100)} 瓶</b>才达标。原店${a.passed?'达标':'未达标'}，你的店${d.passed?'达标':'未达标'}。</p>
      <table><caption>同月两笔账 · 金额按元</caption><thead><tr><th>项目</th><th>原方案</th><th>你的方案</th></tr></thead>
      <tbody>${fields.map(([label,val])=>`<tr><th scope="row">${label}</th><td>${val(a)}</td><td>${val(d)}</td></tr>`).join('')}</tbody></table>
      <p class="ct-note">每多卖一瓶，毛利多 4 元。每多报废一瓶，损失 6 元。月底在店和在途的余货每瓶按 2 元处理，比进价少 4 元。</p>
      <dl>${[['实售毛利差',revenue],['报废损失的影响',waste],['余货折价的影响',end],['赔付差的影响',penalty],['赔后净增差',revenue+waste+end+penalty]]
        .map(([k,v])=>`<div><dt>${k}</dt><dd>${signed(v)} 元</dd></div>`).join('')}</dl>`
  }

  function mount(root,st,data,duel) {
    if (!st.model) Object.assign(st,{model:'lightgbm',extra:9,raw:'150',practice:null,signed:null,first:null})
    const seen=()=>duel.seenBatches?.includes(4)
    const $=s=>root.querySelector(s)
    function jump(s) {
      const el=$(s), view=root.closest('#read-scroll')
      el.focus({preventScroll:true})
      view.scrollTop+=el.getBoundingClientRect().top-view.getBoundingClientRect().top-14
    }
    function radios(field,values,title) {
      return `<fieldset><legend>${title}</legend><div class="ct-${field}">${values.map(([val,label])=>
        `<label><input name="ct-${field}" type="radio" value="${val}" ${val===st[field]?'checked':''}>${label}</label>`
      ).join('')}</div></fieldset>`
    }
    function read() {
      const raw=st.raw.trim().replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296))
      if (!/^[0-9]{1,3}$/.test(raw)||Number(raw)>300) return null
      return {model:st.model,extra:st.extra,fee:Number(raw)}
    }
    function render() {
      root.innerHTML=`<header><div><p class="ct-kicker">经营实验室　/　供货合同</p>
        <h1><span>换模型，</span><span>还是多备货？</span></h1></div>
        <div class="labs-img" aria-hidden="true">${Miniatures.part(1)}</div></header>
        <p>酸奶店用三层树预测，到货时想多留&nbsp;6&nbsp;瓶。每月实售不到需求的 <b>95%</b>，就赔一次钱。</p>
        <div class="ct-controls">
          <label for="ct-fee">未达标赔付（元）</label>
          <input id="ct-fee" type="text" inputmode="numeric" autocomplete="off" aria-describedby="ct-range ct-error">
          <span id="ct-range">0 到 300 的整数</span>
        </div>
        <div id="ct-error" role="alert"></div>
        ${radios('model',Object.entries(methods),'你打算用哪种预测方法？')}
        ${radios('extra',[3,6,9].map(i=>[i,i+' 瓶']),'到货时希望多留几瓶？')}
        <p class="ct-note">每箱 6 瓶，整箱订货。月底扣赔，不占进货预算。预选搭配供练习用。</p>
        <button class="ct-primary" id="ct-train">先练 12 个月</button>
        <p class="ct-note" id="ct-status" role="status"></p>
        <section id="ct-paper"></section>
        <details><summary>这批客流和预测从哪来？</summary>
          <p>这是合成练习。七天均值参考近一周实售，三层树按星期和销量分组。LightGBM 用多棵树纠正偏差，小神经网络从实售中学习规律。各店根据自己卖出的数量订货，两天后到货，缺货会影响后来的实售。</p>
          <p>Python 事先跑好 12 种方案。练习月可以反复试，另 100 个月来自独立的第 4 批。离线文件含完整数据，本页只记录这次打开期间看过的批次。看过答案再试都算复盘。</p>
        </details>
        <nav aria-label="相关实验"><button data-go="lab-models">看四种模型</button><button data-go="ch14">读第 14 章</button>
          <button data-go="lab-duel">回新手挑战</button><button data-go="labs">全部实验</button></nav>`
      $('#ct-fee').value=st.raw
      $('#ct-fee').oninput=e=>{st.raw=e.target.value; invalidate()}
      for(const key of ['model','extra']) {
        root.querySelectorAll(`[name="ct-${key}"]`).forEach(input=>input.onchange=()=>{
          st[key]=key==='extra'?Number(input.value):input.value
          invalidate()
        })
      }
      $('#ct-train').onclick=()=>{
        const p=read()
        if(!p) {showError();jump('#ct-fee');return}
        st.practice=Object.freeze(p)
        st.signed=null
        present()
        jump('#ct-practice')
      }
      present()
    }
    function showError() {
      const bad=!read()
      $('#ct-error').textContent=bad?'请填 0 到 300 之间的整数，例如 150。':''
      $('#ct-fee').setAttribute('aria-invalid',String(bad))
    }
    function invalidate() {
      if(st.practice) st.dirty=true
      st.practice=null
      st.signed=null
      present()
    }
    function present() {
      showError()
      const p=st.practice, panel=$('#ct-paper')
      $('#ct-status').textContent=(seen()?'第 4 批已看过，再签算复盘。':'')+
        (p?'':st.dirty?'方案已改，需重新练习。':'练习后再签，看第 4 批的 100 个月。')
      $('#ct-train').textContent=st.signed?'用原选择重练':p?'重新练 12 个月':'先练 12 个月'
      if (!p) {panel.replaceChildren();return}
      if (!st.signed) {
        const all=stats(data,p,12)
        panel.innerHTML=`<h2 id="ct-practice" tabindex="-1">练习回单 · 12 个月</h2>
          <p>${desc(p)}。</p>${summary(all,12)}${details(all,12)}
          <p>练习月可以重来。签下这套方案，才会揭晓第 4 批的 100 个月。</p>
          <div class="ct-actions"><button id="ct-sign" class="ct-primary">${seen()?'重新签定，复盘第 4 批':'签下方案，看 100 个月'}</button>
          <button data-edit>返回改选</button></div>`
        $('#ct-sign').onclick=()=>{
          const next=read()
          if(st.practice!==p || !next || next.model!==p.model || next.extra!==p.extra || next.fee!==p.fee) {invalidate();return}
          st.signed=Object.freeze({...p,review:Boolean(seen())})
          st.first??=st.signed
          if (!seen()) duel.seenBatches=[...(duel.seenBatches||[]),4].sort((a,b)=>a-b)
          st.month=null
          st.trial=p.fee
          present()
          jump('#ct-result')
        }
      } else {
        reveal(panel,st.signed)
      }
      $('[data-edit]').onclick=()=>jump('#ct-fee')
    }
    function reveal(panel,p) {
      const all=stats(data,p,100), [a,b,c,d]=all
      const pairs=months(100).map(id=>{
        const base=data[id][a.key], own=data[id][d.key]
        return {id,base,own,gap:own.net-base.net+cost(base,p.fee)-cost(own,p.fee)}
      })
      const different=pairs.find(m=>m.base.passed!==m.own.passed)
      const loss=pairs.find(m=>m.gap<0), win=pairs.find(m=>m.gap>0)
      st.month??=(different||loss||win||pairs[0]).id
      const go=(r,text)=>r?`<button data-month="${r.id}">${text} · ${r.id}</button>`:''
      panel.innerHTML=`<h2 id="ct-result" tabindex="-1">${p.review?'旧批次复盘':'签单结果'} · 第 4 批</h2>
        <p>${desc(p)}。</p>${summary(all,100)}
        <p>逐月和原方案比，你赢了 ${pairs.filter(m=>m.gap>0).length} 个月，输了 ${pairs.filter(m=>m.gap<0).length} 个月，打平 ${pairs.filter(m=>!m.gap).length} 个月。</p>
        ${p.review?`<p class="ct-note">本页第一次签的是${desc(st.first)}${st.first.review?'（复盘）':''}。本次重看同一批客流。</p>`:''}
        ${details(all,100)}
        <h2>哪一步最值？</h2>
        <p>在你对照的方案里，练习时${best(stats(data,p,12),p.fee)}换到这 100 个月，${best(all,p.fee)}</p>
        <p>${lesson(all)}</p>
        <h2>赔多少会改变选择？</h2>
        <p>不扣赔付时，你和原方案比，100 个月合计${compare(d.net-a.net)}。${threshold(a,d)}</p>
        <label for="ct-slider">只做试算，保留签单金额</label>
        <input id="ct-slider" type="range" min="0" max="300" step="1" value="${st.trial}">
        <output for="ct-slider" id="ct-trial"></output>
        <h2>翻开一个月的账</h2>
        <div class="ct-actions">${go(different,'查达标差异')}${go(loss,'看少赚的月份')}${go(win,'看多赚的月份')}</div>
        <label class="ct-month">查月份<select id="ct-month">${pairs.map(r=>`<option value="${r.id}">${r.id}　${r.gap===0?'平':r.gap>0?'赢':'输'} ${Math.abs(r.gap)} 元</option>`).join('')}</select></label>
        <section id="ct-bill" aria-live="polite"></section>
        <button class="ct-primary" data-edit>改方案，复盘这一批</button>
        <h2>自己算一遍</h2>
        <p>下载实验包，解压后按「运行笔记本.md」操作，运行 <code>python3 start_lab.py contract</code>。换过参数再看同一批，只能检验想法，不能据此断定哪种方法普遍最好。</p>
        <div class="ct-actions"><button data-file="四模型实验包.zip">完整实验包 ↓</button>
          <button data-file="labs/contract.md">核账说明 ↓</button>
          <button data-file="labs/contract.csv">逐月成绩表 ↓</button></div>`
      function trial() {
        st.trial=Number($('#ct-slider').value)
        const delta=d.net-a.net+(d.pass-a.pass)*st.trial
        $('#ct-trial').textContent=`每次赔 ${st.trial} 元，百月合计比原方案${compare(delta)}。在这组对照中，${best(all,st.trial)}`
      }
      $('#ct-slider').oninput=trial
      trial()
      function show(id) {
        const m=pairs.find(r=>r.id===id)
        st.month=id
        $('#ct-month').value=id
        $('#ct-bill').innerHTML=bill(m.base,m.own,p.fee)
      }
      $('#ct-month').onchange=e=>show(e.target.value)
      panel.querySelectorAll('[data-month]').forEach(b=>b.onclick=()=>{ show(b.dataset.month);jump('#ct-month') })
      show(st.month)
    }
    render()
  }
  window.LabContract={mount}
})()
