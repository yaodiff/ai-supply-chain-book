// 每场实验有独立页内进度，不替读者向原对局下单。
;(() => {
  "use strict"
  const items = [
    ['duel','新手挑战 · 约 10 分钟','你的补货法，能赢过模型吗？','先练 12 个月，再试 100 个月。',0,'ch14'],
    ['models','进阶 · 四种模型','预测更准，就能多赚吗？','选一种预测法，查一笔月底账。',5,'ch14'],
    ['contract','进阶 · 供货合同','换模型，还是多备货？','先定赔付，再看哪一步更值。',1,'ch14'],
    ['chain','十店调拨','多卖了 124 件，车还派吗？','算车费，给最差的店定底线。',4,'ch32','FARE','12 改成 4，重新安排每天的车。'],
    ['shop','酸奶补货','同样订两箱，月底能差多少？','只改首单，还是每天留余量？',1,'ch14','EXTRA','6 改成 3，查达标的月份有几个。'],
    ['lot','车场估值','两辆车没卖，今天算赚了吗？','点清现金，再给剩车估个价。',3,'ch11','VALUE','95 改成 75，保留原交易再结一次账。']
  ]
  const order = ['labs',...items.map(([key])=>'lab-'+key)]
  const memory = new Map()
  const isLab = id => order.includes(id)
  function install(pages) {
    pages.labs = '<header class="labs-intro"><p>动手学 AI 供应链　/　经营实验室</p><h1>这次，听模型的吗？</h1><div>第一次来，先替酸奶店定个补货办法。</div></header>' +
      '<nav class="labs-list" aria-label="挑一场实验">'+
      items.map(([key,scene,question,action,art],i)=>
        '<button type="button" data-go="lab-'+key+'"><span class="labs-img" data-art="'+art+'"></span>'+
        '<span class="labs-caption"><small>0'+(i+1)+'　'+scene+'</small><strong>'+question.split(/(?<=，)/).map(q=>'<span class="clause">'+q+'</span>').join('')+'</strong><span>'+action+'</span></span>'+
        '<span class="labs-arrow" aria-hidden="true">→</span></button>'
      ).join('')+'</nav><p class="labs-note">各场合成实验都能下载笔记本。回到对局会保留这次练习，刷新或关页后清空。</p>'
    for (const [key] of items) {
      const id = 'lab-'+key
      pages[id] = '<section id="'+id+'"></section>'
      memory.set(id,{})
    }
  }
  function mount(article,id,info) {
    const [key,scene,,,,chapter,param,tip] = items[order.indexOf(id)-1]
    if(key==='contract') {
      window.LabContract.mount(article.querySelector('#lab-contract'), memory.get(id), info.contract, memory.get('lab-duel'))
      return
    }
    if(key==='models') {
      window.LabModels.mount(article.querySelector('#lab-models'), memory.get(id), info.models, memory.get('lab-duel'))
      return
    }
    const module = {chain:window.LabChain,shop:window.LabShop,lot:window.LabLot,duel:window.LabDuel}[key]
    module.mount(article.querySelector('#'+id), memory.get(id), key==='duel'? window.YogurtEngine : info[key])
    const files = document.createElement('div')
    files.className = 'labs-files'
    const save = (type,title) => '<button type="button" data-file="labs/'+key+'.'+type+'">'+title+' ↓</button>'
    const own = key==='duel'
      ? '<details><summary>自己写一个补货办法</summary>'+
        '<p>下载笔记本，在本地 Jupyter 里改写每天的订货函数。先用练习月调好，再拿没见过的批次比较。只看开店时知道的事。</p>'+
        '<div><button type="button" data-file="labs/start.md">十分钟练习 ↓</button>'+save('ipynb','挑战笔记本')+save('py','独立脚本')+save('md','操作说明')+'</div></details>'+
        '<details><summary>课后题 · 一个失约月值多少钱？</summary>'+
        '<p>完成第 1 批再看。比较两种余量，试着给每个未达标月加一笔赔付，看你愿不愿意改签。笔记本含第 1 批结果。</p>'+
        '<button type="button" data-file="labs/penalty.ipynb">下载赔付试算 ↓</button></details>'+fieldFiles()+
        '<button type="button" data-go="lab-models">进阶 · 换四种预测法，看看月底的账 →</button>'
      : '<details><summary>动手改 Python · '+scene+'</summary>'+
      '<p>把 <code>'+param+'</code> 从 '+tip+'</p><p>在本地 Jupyter 中从头运行笔记本，或用 Python 3.11 单独运行 <code>'+key+'.py</code>。程序会在本机生成合成数据。</p>'+
      '<div>'+save('ipynb','笔记本')+save('py','脚本')+save('csv','成绩表')+'</div></details>'
    files.innerHTML = own + (key==='shop'?'<button data-go="lab-duel" type="button">带着你的补货办法，挑战 100 个新月份 →</button>':'')+
      '<nav aria-label="实验与正文"><button type="button" data-go="labs">全部实验</button>'+
      (key==='duel' ? '<button type="button" data-to-top>回到选参 ↑</button>' : '<button type="button" data-go="'+chapter+'">读第 '+chapter.slice(2)+' 章</button>')+'</nav>'
    article.append(files)
    const top = files.querySelector('[data-to-top]')
    if(top) top.onclick=()=>article.querySelector('[data-ld-fast=train]').click()
  }
  function fieldFiles(inChapter=false){
    return '<details class="field-files"><summary>用公开实售练一次跨店预测</summary>'+
      '<section class="field-lesson" aria-label="比较本店和其他门店的分班预测"></section>'+
      '<p>数据来自 FreshRetailNet-50K（Wang 等，2025，CC BY 4.0）。只核对原价、无活动、没有缺货标记的班次。销量指数不能换算成瓶数或金额。</p>'+
      '<div>'+(inChapter?'':'<button type="button" data-go="ch01">读第 1 章</button>')+
      '<button type="button" data-file="demand/transfer.md">实验说明 ↓</button>'+
      '<button type="button" data-file="demand/transfer.ipynb">公开数据笔记本 ↓</button>'+
      '<button type="button" data-file="demand/transfer.py">脚本 ↓</button>'+
      '<button type="button" data-file="demand/sample.csv">小时样本 ↓</button>'+
      '<button type="button" data-file="demand/transfer.csv">核对表（含答案）↓</button></div></details>'
  }
  function link(article,id) {
    if(id === 'lab-duel') window.FieldLesson.mount(article.querySelector('.field-lesson'))
    if(id==='ch01') {
      const files=document.createElement('div')
      files.className='labs-files'
      files.innerHTML=fieldFiles(true)
      article.append(files)
      window.FieldLesson.mount(files.querySelector('.field-lesson'))
      return
    }
    const related = items.filter(row=>row[5]===id)
    if (!related.length && id!=='toc') return
    if(id==='toc') related.push(null)
    for (const item of related.reverse()){
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'labs-link'
      button.dataset.go = item ? 'lab-'+item[0] : 'labs'
      const label = item?.[0] === 'duel' ? '挑战' : '做实验'
      button.innerHTML = item ? '<b>'+label+'</b><span>'+item[2]+'</span><i>→</i>' :
        '<b>经营实验室</b><span>新手挑战 · 四种模型 · 供货合同等六场实验</span><i>→</i>'
      if(item) article.append(button)
      else article.querySelector('.practice-index').after(button)
    }
  }
  window.PracticeLabs = {install, isLab, mount, link, order}
})()
