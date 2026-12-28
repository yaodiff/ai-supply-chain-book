// 读同一份 Python 实跑月账。揭晓前只构造练习表；入口共享当前会话的已看批次。
;(() => {
  'use strict'
  const names = {mean:'七天均值',tree:'三层树',lightgbm:'LightGBM',mlp:'小神经网络'}
  const keys = Object.keys(names)
  const sign = n => n > 0 ? '+'+n : String(n)
  const tail = r => r.stock+r.transit
  const total = (rows,k) => rows.reduce((v,row) => v+Number(row[k]),0)
  const choices = (keys,txt,v) => keys.map(k => `<option value="${k}" ${v===k?'selected':''}>${txt(k)}</option>`).join('')
  function averages(data,months) {
    return Object.fromEntries(keys.map(k => {
      const rows = months.map(m => data[m][k])
      const n = rows.length
      return [k,{mae:total(rows,'mae')/n,net:total(rows,'net')/n,pass:total(rows,'passed'),
        missed:total(rows,'missed')/n,wasted:total(rows,'wasted')/n}]
    }))
  }
  function scores(stats,n,picked) {
    return `<table class="fm-scores">
      <caption>${n} 个月的成绩 · 每月独立开店</caption>
      <thead><tr><th scope="col">方法</th><th scope="col">误差<small>瓶 / 天</small></th>
        <th scope="col">月均净增<small>元</small></th><th scope="col">达标<small>月</small></th></tr></thead>
      <tbody>${keys.map(k=>{
        const r=stats[k]
        return `<tr data-method="${k}" class="${picked===k?'fm-picked':''}"><th scope="row">${names[k]}${picked===k?'<small>你的选择</small>':''}</th>
          <td>${r.mae.toFixed(3)}</td><td>${r.net.toFixed(2)}</td><td>${r.pass}</td></tr>`
      }).join('')}</tbody></table>`
  }
  function mount(root,st,rows,duel) {
    const practice=Object.keys(rows).filter(k=>k.startsWith('P'))
    const blind=Object.keys(rows).filter(k=>k.startsWith('B'))
    const seen=()=>duel.seenBatches?.includes(3)
    const $=s=>root.querySelector(s)
    const jump=el=>{
      el.focus({preventScroll:true})
      const viewport=root.closest('#read-scroll')
      viewport.scrollTop+=el.getBoundingClientRect().top-viewport.getBoundingClientRect().top-14
    }
    function render() {
      root.innerHTML=`<header class="fm-head"><div><p class="fm-label">经营实验室　/　四种模型</p>
        <h1>预测更准，<wbr>就能多赚吗？</h1></div>
        <div class="labs-img" aria-hidden="true" data-art="5"></div></header>
        <p>同一家酸奶店，后天到货，每箱 6 瓶。四个店长都想在到货日多留 6 瓶。只换预测方法，谁能把账算得更好？</p>
        <h2 tabindex="-1" id="fm-practice">先看 12 个练习月</h2>
        ${scores(averages(rows,practice),12,st.pick)}
        <p class="fm-hint">误差越小，猜得越准。净增是月底结清货款、折价处理余货后，比开店时多的钱。卖出量达到需求的 95% 就算当月达标。</p>
        <details><summary>四种方法怎么猜？怎么算误差？</summary>
          <p>均值照着最近七天卖出的瓶数取平均。三层树按星期和过去的销量分组。LightGBM 用多棵小树逐步修正前面的偏差。小神经网络通过反复调权重学习销量规律。</p>
          <p>比预测时，四种方法都只看三层树店截至昨天的实售。每天早上猜后天，等客人来了再算相差几瓶，不分高低。每月只算前 28 天做出的预测，对应第 3 至 30 天的合成需求。表中误差取平均，按逐月记录近似显示。</p>
          <p>比经营时，各店按自己卖出的历史订货。缺货时，实售可能低于需求。两项分数衡量的事情不同。</p>
        </details>
        <section id="fm-decision"></section>
        <div class="labs-files"><nav aria-label="相关实验"><button type="button" data-go="lab-duel">回新手挑战</button>
          <button type="button" data-go="ch14">读第 14 章</button><button type="button" data-go="labs">全部实验</button></nav></div>`
      const art=$('.labs-img')
      art.innerHTML=Miniatures.part(5)
      const panel=$('#fm-decision')
      if(st.pick) {
        const stats=averages(rows,blind)
        const a=stats[st.pick]
        const ref=st.pick==='tree'?'lightgbm':'tree'
        const diff=Math.round((a.net-stats[ref].net)*100)
        const gaps=blind.map(id=>rows[id][st.pick].net-rows[id][ref].net)
        const wins=gaps.filter(v=>v>0).length, ties=gaps.filter(v=>v===0).length
        panel.innerHTML=`<h2 id="fm-result" tabindex="-1">${st.review?'旧批次复盘':'揭晓成绩'} · 第 3 批</h2>
          <p class="fm-call">你选的${names[st.pick]}有 <b>${a.pass} 个月达标</b>。和${names[ref]}比，月均净增${diff===0?'刚好打平':(diff>0?'多':'少')+' <b>'+(Math.abs(diff)/100).toFixed(2)+' 元</b>'}。</p>
          ${scores(stats,100,st.pick)}
          <p>逐月和${names[ref]}比净增，你赢了 <b>${wins}</b> 个月，打平 ${ties} 个月，输了 ${gaps.length-wins-ties} 个月。</p>
          <p class="fm-hint">你的店月均缺货 ${a.missed.toFixed(2)} 瓶，报废 ${a.wasted.toFixed(2)} 瓶。这里的 100 个月是同批合成客流，金额只用于练习。</p>
          <h2 id="fm-check" tabindex="-1">翻开一个月的账</h2>
          <p>用同月的两家店对账。点下面的例子，找找哪一家猜得更准，月底却少赚了钱。</p>
          <button type="button" data-example>查反例 · 最后多订的一箱</button>
          <div class="fm-selects">
            <label>看哪月<select id="fm-month">${choices(blind,x=>x,st.month)}</select></label>
            <label>甲店<select id="fm-left">${choices(keys,k=>names[k],st.left)}</select></label>
            <label>乙店<select id="fm-right"></select></label>
          </div>
          <div id="fm-sum" aria-live="polite" aria-atomic="true"></div>
          <button type="button" data-reset>重选方法，复盘第 3 批</button>
          <p><button type="button" data-go="lab-contract">下一题 · 换模型，还是多备货？ →</button></p>
          <h2>自己训练一次</h2>
          <p>网页回放的是 Python 实跑的账。想改模型，下载实验包，解压后按「运行笔记本.md」装好依赖，在解压目录执行 <code>python3 start_lab.py</code>。</p>
          <p>先把余量从 6 改成 3，重跑练习月。第 3 批已看过，想再盲测请在笔记本里选一个从没看过的批次。</p>
          <div class="fm-downloads"><button type="button" class="fm-primary" data-file="四模型实验包.zip">四模型实验包 ↓</button>
            <button type="button" data-file="labs/advanced.md">核算说明 ↓</button>
            <button type="button" data-file="labs/advanced.csv">逐月成绩表 ↓</button></div>`
        function options() {
          $('#fm-right').innerHTML=choices(keys.filter(k=>k!==st.left),k=>names[k],st.right)
        }
        options()
        bill()
        $('#fm-month').onchange=e=>{ st.month=e.target.value;bill() }
        $('#fm-left').onchange=e=>{
          if(e.target.value===st.right) st.right=st.left
          st.left=e.target.value
          options()
          bill()
        }
        $('#fm-right').onchange=e=>{ st.right=e.target.value;bill() }
        $('[data-example]').onclick=()=>{
          st.month='B012'
          st.left='lightgbm'
          st.right='tree'
          $('#fm-month').value=st.month
          $('#fm-left').value=st.left
          options()
          bill()
          jump($('#fm-month'))
        }
        $('[data-reset]').onclick=()=>{ st.pick=null; render();jump($('#fm-practice')) }
      } else {
        panel.innerHTML=`<form>
          <fieldset><legend>你会选谁去开店？</legend>
            <div class="fm-options">${keys.map(k=>`<label><input type="radio" name="method" value="${k}" required>${names[k]}</label>`).join('')}</div>
          </fieldset>
          <p class="fm-hint">${seen()?'第 3 批已看过，重选只算复盘。':'签定后才揭晓第 3 批的 100 个月。若你在别处或刷新前看过，也请当作复盘。'}网页离线回放固定的 Python 实跑记录，使用合成客流。</p>
          <button class="fm-primary" type="submit">${seen()?'重选并复盘':'签定，揭晓 100 个月'}</button>
        </form>`
        $('form').onsubmit=e=>{
          e.preventDefault()
          const pick=new FormData(e.target).get('method')
          if(!keys.includes(pick)) return
          Object.assign(st,{pick,review:Boolean(seen()),month:'B001',left:pick,right:pick==='tree'?'lightgbm':'tree'})
          if(!st.review) duel.seenBatches=[...(duel.seenBatches||[]),3].sort((a,b)=>a-b)
          render()
          jump($('#fm-result'))
        }
      }
    }
    function bill(){
      const {month,left,right}=st
      const a=rows[month][left], b=rows[month][right]
      const d=a.net-b.net
      const sales=4*(a.sold-b.sold), loss=-6*(a.wasted-b.wasted), end=-4*(tail(a)-tail(b))
      const closer=a.mae===b.mae?'误差相同':(a.mae<b.mae?'甲店':'乙店')+'预测更准'
      const pair=(title,fn)=>`<tr><th scope="row">${title}</th><td>${fn(a)}</td><td>${fn(b)}</td></tr>`
      $('#fm-sum').innerHTML=`<p class="fm-call" tabindex="-1">${month} 需求 ${a.demand} 瓶。${closer}，${d===0?'两店净增打平':(d>0?'甲店':'乙店')+'多赚 '+Math.abs(d)+' 元'}。</p>
        <table><caption>${month} 当月明细 · 数量按瓶</caption>
        <thead><tr><th scope="col">项目</th><th scope="col">甲店</th><th scope="col">乙店</th></tr></thead><tbody>
          ${pair('后天误差',r=>r.mae.toFixed(4))}
          ${pair('实售',r=>r.sold)}${pair('缺货',r=>r.missed)}
          ${pair('报废',r=>r.wasted)}${pair('月底在店',r=>r.stock)}${pair('月底在途',r=>r.transit)}
          ${pair('满足率',r=>(100*r.sold/r.demand).toFixed(2)+'%')}
          ${pair('是否达标',r=>r.passed?'达标':'未达标')}
          ${pair('净增（元）',r=>r.net)}
        </tbody></table>
        <p><b>甲店比乙店${d===0?'多赚 0 元，打平':(d>0?'多赚':'少赚')+' '+Math.abs(d)+' 元'}</b>。每多卖 1 瓶赚 4 元，每多报废 1 瓶损失 6 元，月底每多剩 1 瓶（含在途）折损 4 元。</p>
        <dl>${[['实售',a.sold-b.sold,'4',sales],['报废',a.wasted-b.wasted,'−6',loss],['余货',tail(a)-tail(b),'−4',end]].map(([what,count,rate,value])=>`<div><dt>${what}差 ${count} × (${rate})</dt><dd>${sign(value)} 元</dd></div>`).join('')}<div><dt>净增差</dt><dd>${sign(d)} 元</dd></div></dl>
        ${month==='B012' && [left,right].includes('lightgbm') && [left,right].includes('tree')?
          '<p class="fm-call">找到了。两店都卖完了客人要的 303 瓶。第 29 天早上，LightGBM 订了两箱，三层树只订一箱。那多出的一箱第 31 天才到，月底还在路上。6 瓶各折损 4 元，正好差 24 元。第 31 天在评分月之外，误差表里看不到这一单。</p>':''}`
    }
    render()
  }
  window.LabModels={mount}
})()
