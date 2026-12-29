;(function (data) {
  "use strict";
  const {pages, attachments, remote} = data
  const get = id => document.getElementById(id)
  const panel = get("textbook"), scroll = get("read-scroll"), article = get("article")
  const order = Object.keys(pages).filter(k => k !== 'toc')
  const labs = window.PracticeLabs
  labs.install(pages)
  const sequence = id => labs.isLab(id) ? labs.order : order
  const chapterCount = order.filter(key => /^ch\d{2}$/.test(key)).length
  const trail = []
  let current = null
  function download(name, buffer, type) {
    const url = URL.createObjectURL(new Blob([buffer], {type}))
    const link = document.createElement('a')
    link.download = name.split('/').pop()
    link.href = url
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  // 在线版不内嵌附件，点了才取。解压后双击打开时没有网络请求权限，改为直接打开旁边的文件。
  async function fetchFile(link, name) {
    const url = (name.endsWith('.zip') ? 'downloads/' : 'book/')+name.split('/').map(encodeURIComponent).join('/')
    if (location.protocol === 'file:') return window.open(url, '_blank', 'noopener')
    if (link.dataset.load === 'wait') return
    link.dataset.load = 'wait'
    try {
      const reply = await fetch(url)
      if (!reply.ok) throw Error(reply.status)
      download(name, await reply.arrayBuffer(), 'application/octet-stream')
      delete link.dataset.load
    } catch {
      link.dataset.load = 'fail'
    }
  }
  // 第 14 章只查随书结账记录。选合同不会触碰经营挑战的引擎和未签草稿。
  function serviceLesson(state) {
    const name = 'match/expected/14.json'
    const intro = article.querySelector('details a[data-file="'+name+'"]')?.closest('p')
    if (!intro) return
    const answer = intro.closest('details')
    const lab = document.createElement('section')
    lab.className = 'service-lab service-v2'
    lab.setAttribute('aria-label','逐月核对服务线')
    intro.after(lab)

    const GROUPS = {
      A: { name: '七日均值 · 补整箱', short: '均值补箱' },
      B: { name: '回归树 · 补整箱', short: '树补箱' },
      C: { name: '七日均值 · 逐箱算收益', short: '均值收益' },
      D: { name: '回归树 · 逐箱算收益', short: '树收益' }
    }
    const PAIRS = {
      AB: { kind: '换预测', kindFull: '本次只换预测', detail: '订法同为补整箱，七日均值（A）→ 回归树（B）', sub: '补整箱：均值 → 树' },
      CD: { kind: '换预测', kindFull: '本次只换预测', detail: '订法同为逐箱算收益，七日均值（C）→ 回归树（D）', sub: '算收益：均值 → 树' },
      AC: { kind: '换订法', kindFull: '本次只换订法', detail: '预测同为七日均值，补整箱（A）→ 逐箱算收益（C）', sub: '用均值：补箱 → 收益' },
      BD: { kind: '换订法', kindFull: '本次只换订法', detail: '预测同为回归树，补整箱（B）→ 逐箱算收益（D）', sub: '用树：补箱 → 收益' }
    }

    function open() {
      if (!answer.open || !answer.isConnected) return
      answer.removeEventListener('toggle',open)
      let records
      try {
        const raw = Uint8Array.from(atob(attachments[name]), c => c.charCodeAt(0))
        const runs = JSON.parse(new TextDecoder().decode(raw)).tests['30_liquidation'].runs
        records = Array.from({length:20}, (_,i) => {
          const id = 'H'+String(i+1).padStart(2,'0')
          const row = runs[id], demand = row.A.demand
          if (!Number.isSafeInteger(demand) || demand < 0) throw Error(id)
          for (const key of 'ABCD') {
            const r = row[key]
            if (r.demand !== demand || !Number.isSafeInteger(r.sold) || r.sold < 0 ||
                r.sold > demand || !Number.isSafeInteger(r.delta_cents) ||
                !Array.isArray(r.violations)) throw Error(id)
          }
          return {id, demand, row}
        })
      } catch {
        lab.textContent = '原账缺失或数值不一致，先暂停比较。请重新下载完整随书资料，按下文手算。'
        return
      }
      const pairOption = (code) => {
        const [a, b] = code, meta = PAIRS[code]
        return `<label class="service-pair-opt"><input type="radio" name="service-pair" value="${code}"><b>${a} → ${b}</b><span>${meta.sub}</span></label>`
      }
      lab.innerHTML = `
        <header class="service-header">
          <div class="service-title-row">
            <h3 class="service-title">合同服务线核对</h3>
            <span class="service-source">随书合成月 H01–H20 · 30 日清算</span>
          </div>
          <p class="service-change-note" aria-live="polite"></p>
        </header>
        <div class="service-controls">
          <fieldset class="service-pair-field">
            <legend>第一步 · 选一组对照（固定另一项，只改一项）</legend>
            <div class="service-pair-groups">
              <div class="service-pair-group">
                <span class="service-group-tag">换预测 · 订法不变</span>
                <div class="service-pair-row">${pairOption('AB')}${pairOption('CD')}</div>
              </div>
              <div class="service-pair-group">
                <span class="service-group-tag">换订法 · 预测不变</span>
                <div class="service-pair-row">${pairOption('AC')}${pairOption('BD')}</div>
              </div>
            </div>
          </fieldset>
          <fieldset class="service-floor-field">
            <legend>第二步 · 选两份合同共同要求的服务线<span class="service-legend-note">只改签约门槛，不改原订单</span></legend>
            <div class="service-floors">${[90,95,98].map(f => `<label><input type="radio" name="service-floor" value="${f}"><span>${f}%</span></label>`).join('')}</div>
          </fieldset>
        </div>
        <p class="service-gate-note">先选一条服务线（90%、95% 或 98%），再展开 20 个独立合成月的两份合同核对结果。</p>
        <div class="service-report" hidden>
          <div role="status" class="service-verdict"></div>
          <div class="service-chart-head">
            <h4 class="service-chart-title"></h4>
            <div class="service-legend" aria-hidden="true"></div>
          </div>
          <div class="service-months" role="group" aria-label="查一个月的两份账"></div>
          <p class="service-chart-foot">20 格为各自重开 30 天的独立合成月，无先后因果；柱高按 0%–100% 实售占比绘制，来源 match/expected/14.json，不代表真实门店收益。</p>
          <div role="status" class="service-slip"></div>
          <div class="service-actions">
            <button type="button" class="service-save">下载两组的逐月对照表（CSV）</button>
          </div>
        </div>`
      const find = s => lab.querySelector(s)
      const grid = find('.service-months')
      const pairCode = Object.hasOwn(PAIRS, state.pair) ? state.pair : 'AB'
      state.pair = pairCode
      find('input[name="service-pair"][value="'+pairCode+'"]').checked = true

      const months = records.map(({id}, index) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'service-slot'
        button.dataset.month = id
        button.dataset.idx = String(index)
        button.innerHTML = `<span class="service-plot" aria-hidden="true"><span class="service-fline"></span><span class="service-col service-col-a"><span class="service-gap"></span><span class="service-bar"></span></span><span class="service-col service-col-b"><span class="service-gap"></span><span class="service-bar"></span></span></span><b class="service-mid">${id}</b><span class="service-tag"></span>`
        button.addEventListener('click', () => {
          state.month = id
          showMonth()
          // 只在读者主动选月时移动，留住原按钮和键盘焦点。
          const viewport = scroll.getBoundingClientRect()
          const hidden = find('.service-slip').getBoundingClientRect().bottom - viewport.bottom + 12
          const room = button.getBoundingClientRect().top - viewport.top - 12
          if (hidden > 0 && room > 0) scroll.scrollTop += Math.ceil(Math.min(hidden, room))
        })
        grid.append(button)
        return button
      })

      const money = cents => Number.isInteger(cents/100) ? String(cents/100) : (cents/100).toFixed(2)
      const difference = cents => (cents > 0 ? '+' : '') + money(cents)
      const sum = (rows, fn) => rows.reduce((n,x) => n + fn(x),0)
      let compared = []

      function updateChangeNote() {
        const meta = PAIRS[state.pair]
        find('.service-change-note').innerHTML = `<strong>${meta.kindFull}：</strong>${meta.detail}`
      }

      function syncStripSelection() {
        lab.querySelectorAll('.service-strip-cell').forEach(el => {
          el.classList.toggle('is-current', el.dataset.month === state.month)
        })
      }

      function showMonth() {
        const entry = compared.find(d => d.id === state.month)
        months.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.month === state.month)))
        syncStripSelection()
        const slip = find('.service-slip')
        if (!entry) {
          slip.classList.add('is-empty')
          slip.innerHTML = `<p class="service-slip-empty">点上方任一月份（如 <strong>H02</strong> 或 <strong>H18</strong>），顺着图核对实售瓶数、距门槛缺口与净增。</p>`
          return
        }
        slip.classList.remove('is-empty')
        const {id, demand, target, rows, delta, common} = entry
        const f = state.floor
        const need = demand ? `需求 ${demand} 瓶 · 门槛 ${target} 瓶` : '无需求，不评服务'
        const scopeTag = common ? '计入共同达标月' : '仅计入全体平均'
        const detailRows = rows.map(r => {
          const pct = demand ? (100 * r.sold / demand) : 0
          const rateTxt = demand ? pct.toFixed(1) + '%' : '—'
          const statusCls = r.invalid ? 'neg' : !demand ? '' : r.ok ? 'pos' : 'neg'
          const surplus = demand && !r.invalid && r.ok && r.sold > target ? `（富余 ${r.sold - target} 瓶）` : ''
          return `<div class="service-srow">
            <div class="service-sgroup"><b>${r.key}</b><span>${GROUPS[r.key].short}</span></div>
            <div class="service-sscale" aria-hidden="true">
              <div class="service-strack">
                <span class="service-sfill ${r.ok ? 'is-pass' : 'is-miss'}" style="width:${pct.toFixed(2)}%"></span>
                ${demand ? `<span class="service-sref" style="left:${f}%"></span>` : ''}
              </div>
              <span class="service-srate">${rateTxt}</span>
            </div>
            <div class="service-sstat"><span>${r.sold} 瓶 · <strong class="${statusCls}">${r.note}${surplus}</strong></span><span class="service-srate-m">${rateTxt}</span></div>
            <div class="service-smoney">${money(r.delta_cents)} 元</div>
          </div>`
        }).join('')
        const deltaCls = delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''
        slip.innerHTML = `
          <div class="service-slip-head">
            <h4 class="service-slip-title">${id} · ${f}% 服务线单月核账</h4>
            <span class="service-slip-meta">${need} · <strong class="${common ? 'pos' : ''}">${scopeTag}</strong></span>
          </div>
          <div class="service-slip-rows" role="group" aria-label="${id} 两组的实售和净增">${detailRows}</div>
          <p class="service-slip-foot">本月净增 <strong>${rows[1].key} 减 ${rows[0].key}</strong> 为 <strong class="${deltaCls}">${difference(delta)} 元</strong>。${common ? '两组同过门槛，计入共同达标月。' : '未双双过线，仅计入全 20 月平均。'}</p>`
      }

      function update() {
        const checkedPair = find('input[name="service-pair"]:checked')
        if (checkedPair) state.pair = checkedPair.value
        updateChangeNote()
        state.floor = Number(find('input[name="service-floor"]:checked')?.value)
        if (!state.floor) return
        find('.service-gate-note').hidden = true

        const [a, b] = state.pair, f = state.floor
        compared = records.map(({id, demand, row}, i) => {
          const target = Math.ceil(demand * f / 100)
          const rows = [a, b].map(key => {
            const {sold, delta_cents, violations} = row[key]
            const invalid = violations.length > 0
            const ok = demand > 0 && !invalid && sold * 100 >= demand * f
            const rate = demand ? (100 * sold / demand) : 0
            const note = invalid ? '违规' : !demand ? '不评' : !ok ?
              '差 '+(target-sold)+' 瓶' : sold === target ? '刚好达标' : '达标'
            return {key, sold, delta_cents, ok, rate, note, invalid}
          })
          const pass = rows.filter(r => r.ok)
          const common = pass.length === 2
          const label = !demand ? '不评' : common ? '双过' : pass.length ? '仅 '+pass[0].key : '未过'
          const btn = months[i]
          btn.dataset.passed = String(pass.length)
          btn.dataset.common = common ? '1' : '0'
          btn.dataset.zero = demand ? '0' : '1'
          btn.setAttribute('aria-label', `${id}，${label}，${a} 售 ${rows[0].sold} 瓶，${b} 售 ${rows[1].sold} 瓶，查本月单据`)

          // 0%–100% 真实起点，不截断坐标轴
          const fline = btn.querySelector('.service-fline')
          fline.style.bottom = f + '%'
          const cols = [btn.querySelector('.service-col-a'), btn.querySelector('.service-col-b')]
          rows.forEach((r, idx) => {
            const bar = cols[idx].querySelector('.service-bar')
            const gap = cols[idx].querySelector('.service-gap')
            const h = Math.max(0, Math.min(100, r.rate))
            bar.style.height = h.toFixed(2) + '%'
            bar.className = 'service-bar ' + (r.ok ? 'is-pass' : 'is-miss')
            if (demand && !r.ok && h < f) {
              const gh = Math.max(2, f - h) // 极小缺口保持至少 2% 视觉可见缺口标
              gap.style.bottom = h.toFixed(2) + '%'
              gap.style.height = Math.min(100 - h, gh).toFixed(2) + '%'
              gap.hidden = false
            } else {
              gap.hidden = true
            }
          })
          const tag = btn.querySelector('.service-tag')
          tag.textContent = common ? '◆ 双过' : label
          return {id, demand, target, rows, common, delta: rows[1].delta_cents - rows[0].delta_cents}
        })

        const both = compared.filter(d => d.common)
        const total = sum(compared, d => d.demand)
        const totalTarget = Math.ceil(total * f / 100)
        const count = compared.filter(d => d.demand).length
        const meta = PAIRS[state.pair]

        const aggRows = [a, b].map((key, i) => {
          const sold = sum(compared, d => d.rows[i].sold)
          const invalid = compared.some(d => d.rows[i].invalid)
          const passAgg = !invalid && total > 0 && sold * 100 >= total * f
          const rateNum = total ? (100 * sold / total) : 0
          const rateStr = total ? rateNum.toFixed(2) + '%' : '—'
          const aggVerdict = invalid ? '有违规' : !total ? '不评' : passAgg ? '通过' : '未过'
          const bottleNote = !total || invalid ? '' : passAgg
            ? (sold === totalTarget ? '刚好达线' : `超 ${sold - totalTarget} 瓶`)
            : `差 ${totalTarget - sold} 瓶`
          return `<div class="service-bullet-row">
            <span class="service-gkey">${key}</span>
            <div class="service-btrack" aria-hidden="true">
              <span class="service-bfill ${passAgg ? 'is-pass' : 'is-miss'}" style="width:${rateNum.toFixed(2)}%"></span>
              <span class="service-bref" style="left:${f}%"></span>
            </div>
            <div class="service-bval">
              <b>${rateStr}</b>
              <span class="service-status ${passAgg ? 'pos' : 'neg'}">${aggVerdict}</span>
              ${bottleNote ? `<small class="service-bsub">${bottleNote}</small>` : ''}
            </div>
          </div>`
        }).join('')

        const monthRows = [a, b].map((key, i) => {
          const invalid = compared.some(d => d.rows[i].invalid)
          const n = compared.filter(d => d.rows[i].ok).length
          const passEvery = !invalid && count > 0 && n === count
          const everyVerdict = invalid ? '有违规' : !count ? '不评' : passEvery ? '通过' : '未过'
          const strip = compared.map(d => {
            const ok = d.rows[i].ok
            const zero = !d.demand
            return `<i class="service-strip-cell ${zero ? 'is-zero' : ok ? 'is-pass' : 'is-miss'}" data-month="${d.id}"></i>`
          }).join('')
          return `<div class="service-every-row">
            <span class="service-gkey">${key}</span>
            <div class="service-strip" aria-hidden="true">${strip}</div>
            <div class="service-bval">
              <b>${count ? n + '／' + count : '—'}<span class="service-unit"> 月</span></b>
              <span class="service-status ${passEvery ? 'pos' : 'neg'}">${everyVerdict}</span>
            </div>
          </div>`
        }).join('')

        const avg = rows => sum(rows, d => d.delta) / rows.length
        const allAvg = avg(compared)
        const allCls = allAvg > 0 ? 'pos' : allAvg < 0 ? 'neg' : ''
        const bothAvg = both.length ? avg(both) : null
        const bothCls = bothAvg === null ? '' : bothAvg > 0 ? 'pos' : bothAvg < 0 ? 'neg' : ''
        const bothIds = both.length <= 4 ? both.map(d => d.id).join('、') : `${both.length} 个月`
        const jointHtml = both.length
          ? `<b class="${bothCls}">${difference(bothAvg)} 元</b><small>仅 ${bothIds} 两组同过 ${f}% 线</small>`
          : `<b>无法计算</b><small>没有两组同时过 ${f}% 线的月份</small>`

        find('.service-verdict').innerHTML = `
          <div class="service-contracts" aria-label="按 ${f}% 核对甲乙两份合同">
            <div class="service-contract">
              <div class="service-ct-head"><h4>甲 · 合计达线</h4><span>总计 ≥ ${totalTarget.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} 瓶（0–100%）</span></div>
              ${aggRows}
            </div>
            <div class="service-contract">
              <div class="service-ct-head"><h4>乙 · 逐月达标</h4><span>须 ${count}／${count} 月全部过线</span></div>
              ${monthRows}
            </div>
          </div>
          <div class="service-money-bar">
            <div class="service-money-cell">
              <span class="service-money-label">全 ${compared.length} 月净增均值（${b} − ${a}）</span>
              <b class="${allCls}">${difference(allAvg)} 元</b>
              <small>${meta.kind}后不筛门槛的全体平均</small>
            </div>
            <div class="service-money-cell">
              <span class="service-money-label">共同达标月均值（${both.length} 个月）</span>
              ${jointHtml}
            </div>
          </div>`

        find('.service-chart-title').textContent = `20 个独立合成月 · 各月满足率对照 ${f}% 线（0–100%，点月查缺口）`
        find('.service-legend').innerHTML = `
          <span><i class="service-sw service-sw-a"></i>左框柱 ${a}（${GROUPS[a].short}）</span>
          <span><i class="service-sw service-sw-b"></i>右实柱 ${b}（${GROUPS[b].short}）</span>
          <span><i class="service-sw service-sw-pass"></i>青色过线</span>
          <span><i class="service-sw service-sw-gap"></i>斜纹为距 ${f}% 线缺口</span>`

        find('.service-report').hidden = false
        showMonth()
      }

      find('.service-save').addEventListener('click', () => {
        const [a,b] = state.pair
        const header = ['合成月','服务线','需求瓶','至少卖出瓶',...[a,b].flatMap(k => [k+'实售瓶',k+'判定',k+'净增元']),b+'减'+a+'元','共同达标']
        const rows = compared.map(d => [d.id,state.floor+'%',d.demand,d.demand?d.target:'',
          ...d.rows.flatMap(r => [r.sold,r.note,money(r.delta_cents)]),money(d.delta),d.common?'是':'否'])
        download('14-'+a+b+'-'+state.floor+'-逐月对照.csv','\uFEFF'+[header,...rows].map(row=>row.join(',')).join('\r\n')+'\r\n','text/csv;charset=utf-8')
      })
      if (state.floor) {
        const floorInput = find('input[name="service-floor"][value="'+state.floor+'"]')
        if (floorInput) floorInput.checked = true
      }
      lab.addEventListener('change',update)
      update()
    }
    if (answer.open) open()
    else answer.addEventListener('toggle',open)
  }

  // 交班与采购是两项判断。保留纸笔入口，用原生折叠区控制揭晓时点。
  function shiftLesson(state) {
    const answer = article.querySelector('a[data-file="demand/forms/01-example.csv"]')?.closest('details')
    if (!answer) return

    const csvName = 'demand/forms/01-shift.csv'
    const shiftLink = article.querySelector('a[data-file="' + csvName + '"]')
    const linksPara = shiftLink?.closest('p')
    let summaryWrap = null
    for (const el of article.querySelectorAll('.tab-wrap')) {
      if (el.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING) {
        summaryWrap = el
        break
      }
    }
    const notePara = summaryWrap?.nextElementSibling && summaryWrap.nextElementSibling !== linksPara &&
      summaryWrap.nextElementSibling.tagName === 'P' ? summaryWrap.nextElementSibling : null

    // 只解码当班 16 格流水，严禁读取次日或答案附件。
    function parseShiftCsv() {
      const encoded = attachments[csvName]
      if (!encoded) return null
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
      const [header, ...rows] = new TextDecoder().decode(bytes).trimEnd().split(/\r?\n/)
      if (header !== '日期,城市编号,门店编号,商品编号,起始小时,销量指数,缺货标记' || rows.length !== 32) return null
      const stores = {'128': new Map(), '162': new Map()}
      for (const row of rows) {
        const [date, city, store, item, hourStr, valStr, flagStr] = row.split(',')
        if (date !== '2024-06-26' || city !== '0' || item !== '19' || !Object.hasOwn(stores, store)) return null
        if (!/^\d+$/.test(hourStr) || !/^\d+\.\d$/.test(valStr) || (flagStr !== '0' && flagStr !== '1')) return null
        const hour = Number(hourStr)
        if (!Number.isSafeInteger(hour) || hour < 6 || hour > 21 || stores[store].has(hour)) return null
        const tenths = Number(valStr.replace('.', ''))
        const flag = Number(flagStr)
        if (!Number.isSafeInteger(tenths) || tenths < 0) return null
        stores[store].set(hour, {hour, tenths, flag})
      }
      const hours = Array.from({length: 16}, (_, i) => i + 6)
      for (const id of ['128', '162']) {
        if (stores[id].size !== 16) return null
      }
      const buildStore = (id, name) => {
        const list = hours.map(h => stores[id].get(h))
        const totalTenths = list.reduce((s, d) => s + d.tenths, 0)
        const amTenths = list.slice(0, 4).reduce((s, d) => s + d.tenths, 0)
        const pmTenths = list.slice(4).reduce((s, d) => s + d.tenths, 0)
        const oosHours = list.filter(d => d.flag === 1).map(d => d.hour)
        const zeroNoOos = list.filter(d => d.tenths === 0 && d.flag === 0).map(d => d.hour)
        return {id, name, list, totalTenths, amTenths, pmTenths, oosHours, zeroNoOos}
      }
      const s128 = buildStore('128', '甲店 128')
      const s162 = buildStore('162', '乙店 162')
      const maxTenths = Math.max(1, ...s128.list.map(d => d.tenths), ...s162.list.map(d => d.tenths))
      return {hours, s128, s162, maxTenths}
    }

    let shiftData = null
    try { shiftData = parseShiftCsv() } catch { shiftData = null }

    const fmtT = t => (t / 10).toFixed(1)
    const fmtH = h => String(h).padStart(2, '0')

    if (shiftData && summaryWrap) {
      const {hours, s128, s162, maxTenths} = shiftData
      // 默认落在 11 时：两店同为 0.0 点，但甲店无缺货标记（卖零）、乙店带缺货标记（潜在需求未知）。
      if (!Number.isInteger(state['shift-hour']) || state['shift-hour'] < 0 || state['shift-hour'] > 15) {
        state['shift-hour'] = 5
      }
      const stage = document.createElement('section')
      stage.className = 'shift-stage'
      stage.setAttribute('aria-label', '两店 16 小时销量与缺货标记对照')
      summaryWrap.before(stage)

      const landmarks = new Set([6, 8, 10, 12, 14, 16, 18, 20])
      const jumps = [
        {idx: 2, label: '08 时峰值'},
        {idx: 4, label: '10 时缺货起'},
        {idx: 5, label: '11 时同卖零'},
        {idx: 15, label: '21 时尾格'}
      ]

      function storeSummaryLine(st) {
        const oosText = st.oosHours.length
          ? `${fmtH(st.oosHours[0])} 时起连续 ${st.oosHours.length} 小时缺货标记`
          : `无缺货标记 · 0 小时`
        return `
          <div class="shift-store-head${st.oosHours.length ? ' shift-store-head-oos' : ''}">
            <div class="shift-store-id">
              <span class="shift-store-main"><span class="shift-plaque">${st.name}</span><strong class="shift-total">${fmtT(st.totalTenths)} 点</strong></span>
              <span class="shift-split">06–10 时 ${fmtT(st.amTenths)} · 10–22 时 ${fmtT(st.pmTenths)}</span>
            </div>
            <span class="shift-status${st.oosHours.length ? ' shift-status-oos' : ''}">${oosText}</span>
          </div>`
      }

      function renderWindowSvg(st, activeIdx) {
        const W = 640, H = 114, colW = W / 16 // 40px per hour bay
        const awningH = 9, sillY = 102, sillH = 11
        const innerTop = awningH, innerH = sillY - awningH
        const uH = 8, uGap = 2
        const hatchId = 'shift-hatch-' + st.id
        let body = ''
        // 橱窗玻璃底与外框
        body += `<rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" fill="var(--p-glass)" fill-opacity=".26" stroke="var(--p-line)" stroke-width="1.3"/>`
        // 货架背板浅横线（出版物橱窗层次）
        body += `<line x1="1" y1="${innerTop + 34}" x2="${W - 1}" y2="${innerTop + 34}" stroke="var(--p-line)" stroke-width=".6" opacity=".12"/>`
        body += `<line x1="1" y1="${innerTop + 64}" x2="${W - 1}" y2="${innerTop + 64}" stroke="var(--p-line)" stroke-width=".6" opacity=".12"/>`
        // 沿街雨棚条纹檐口
        const awningFill = st.id === '162' ? 'var(--p-wood)' : 'var(--p-tile)'
        body += `<rect x="1" y="1" width="${W - 2}" height="${awningH}" fill="${awningFill}" opacity=".88"/>`
        for (let s = 0; s < 16; s += 2) {
          body += `<rect x="${1 + s * colW}" y="1" width="${colW}" height="${awningH}" fill="var(--p-jar)" opacity=".18"/>`
        }
        body += `<line x1="1" y1="${awningH + 1}" x2="${W - 1}" y2="${awningH + 1}" stroke="var(--p-line)" stroke-width=".9" opacity=".6"/>`
        // 底部木质货架台面
        body += `<rect x="1" y="${sillY}" width="${W - 2}" height="${sillH}" fill="var(--p-wood-l)" stroke="var(--p-line)" stroke-width="1"/>`
        body += `<line x1="2" y1="${sillY + 5.5}" x2="${W - 2}" y2="${sillY + 5.5}" stroke="var(--p-wood-d)" stroke-width=".8" opacity=".55"/>`

        // 若有连续缺货带，画斜纹与起点虚线（图内仅留大号单行提示，详数在真实 HTML 表头）
        if (st.oosHours.length) {
          const firstIdx = hours.indexOf(st.oosHours[0])
          const oosX = firstIdx * colW
          const oosW = st.oosHours.length * colW
          body += `<rect x="${oosX}" y="${innerTop + 1}" width="${oosW}" height="${innerH - 1}" fill="url(#${hatchId})"/>`
          body += `<line x1="${oosX}" y1="${innerTop + 1}" x2="${oosX}" y2="${sillY}" stroke="var(--coral)" stroke-width="2.2" stroke-dasharray="5 3"/>`
          body += `<text x="${oosX + oosW / 2}" y="${innerTop + 38}" text-anchor="middle" fill="var(--coral-ink)" style="font:700 20px var(--font-sans)">缺货标记 · 潜在需求未知</text>`
        }

        // 16 格橱窗立柱与每小时实售块（1 块 = 0.1 点）
        st.list.forEach((d, i) => {
          const x = i * colW
          const isAct = i === activeIdx
          if (i > 0) {
            body += `<line x1="${x}" y1="${innerTop + 1}" x2="${x}" y2="${sillY}" stroke="var(--p-line)" stroke-width=".7" opacity=".18"/>`
          }
          if (isAct) {
            const actFill = d.flag === 1 ? 'var(--coral-soft)' : 'var(--teal-soft)'
            const actStroke = d.flag === 1 ? 'var(--coral)' : 'var(--teal)'
            body += `<rect x="${x + 1}" y="${innerTop + 1.5}" width="${colW - 2}" height="${innerH - 2}" fill="${actFill}" stroke="${actStroke}" stroke-width="2.2"/>`
          }
          if (d.tenths > 0) {
            const bw = 24, bx = x + (colW - bw) / 2
            for (let u = 0; u < d.tenths; u++) {
              const uy = sillY - (u + 1) * (uH + uGap) + 1
              body += `<rect x="${bx}" y="${uy}" width="${bw}" height="${uH}" rx="1.2" fill="var(--p-cap)" stroke="var(--p-line)" stroke-width="1"/>`
              body += `<line x1="${bx + 2.5}" y1="${uy + 2.2}" x2="${bx + bw - 2.5}" y2="${uy + 2.2}" stroke="var(--p-jar)" stroke-width="1.1" opacity=".65"/>`
            }
            const showVal = isAct || d.tenths === maxTenths || (st.id === '128' && (i === 3 || i === 15))
            if (showVal) {
              const ly = Math.max(innerTop + 17, sillY - d.tenths * (uH + uGap) - 4)
              body += `<text x="${x + colW / 2}" y="${ly}" text-anchor="middle" fill="var(--ink)" style="font:700 15px var(--font-sans)">${fmtT(d.tenths)}</text>`
            }
          } else if (d.flag === 0) {
            // 无缺货标记的卖零：货架完整，静置空圆标 0
            body += `<circle cx="${x + colW / 2}" cy="${sillY - 15}" r="6.5" fill="var(--surface)" stroke="${isAct ? 'var(--teal-ink)' : 'var(--ink-3)'}" stroke-width="${isAct ? '2' : '1.5'}"/>`
            if (isAct) {
              body += `<text x="${x + colW / 2}" y="${sillY - 28}" text-anchor="middle" fill="var(--teal-ink)" style="font:700 15px var(--font-sans)">0</text>`
            }
          } else {
            // 缺货标记：空架虚线框 + 问号
            body += `<rect x="${x + 10}" y="${sillY - 23}" width="${colW - 20}" height="18" fill="none" stroke="var(--coral)" stroke-width="1.2" stroke-dasharray="3 2.5" opacity=".85"/>`
            body += `<text x="${x + colW / 2}" y="${sillY - 9}" text-anchor="middle" fill="var(--coral-ink)" style="font:700 15px var(--font-sans)">?</text>`
          }
          // 透明整列点击区
          body += `<rect data-shift-col="${i}" x="${x}" y="0" width="${colW}" height="${H}" fill="transparent" style="cursor:pointer"/>`
        })

        return `<svg class="shift-win-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${st.name} 06 至 21 时橱窗图，当班合计 ${fmtT(st.totalTenths)} 点">
          <defs>
            <pattern id="${hatchId}" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
              <rect width="9" height="9" fill="var(--coral-soft)"/>
              <line x1="0" y1="0" x2="0" y2="9" stroke="var(--coral)" stroke-width="1.4" opacity=".45"/>
            </pattern>
          </defs>
          ${body}
        </svg>`
      }

      function describeHour(a, b) {
        if (a.tenths === 0 && a.flag === 0 && b.flag === 1) {
          return '同卖 0.0 点，含义不同：甲店无缺货标记（卖零），乙店带缺货标记（潜在需求未知）'
        }
        if (b.flag === 1 && a.tenths > 0) {
          if (a.hour === 10) return '乙店自本小时起标记缺货，甲店同小时正常成交 ' + fmtT(a.tenths) + ' 点'
          if (a.hour === 21) return '当班收尾一格：甲店仍成交 ' + fmtT(a.tenths) + ' 点且无缺货标记，乙店持续缺货标记'
          return '甲店正常成交 ' + fmtT(a.tenths) + ' 点；乙店带缺货标记，实售记 0，潜在需求未知'
        }
        if (b.tenths === maxTenths) {
          return '乙店 ' + fmtT(b.tenths) + ' 点为全班单小时最高，两店此时均无缺货标记'
        }
        if (a.tenths > b.tenths) {
          return '两店均无缺货标记：甲店本小时多卖 ' + fmtT(a.tenths - b.tenths) + ' 点'
        }
        if (b.tenths > a.tenths) {
          return '两店均无缺货标记：乙店本小时多卖 ' + fmtT(b.tenths - a.tenths) + ' 点'
        }
        return '两店本小时均无缺货标记，实售相同'
      }

      function cellCaption(d) {
        if (d.flag === 1) return {val: fmtT(d.tenths) + ' 点', tag: '缺货标记 1', note: '实售记 0，潜在需求未知', oos: true}
        if (d.tenths === 0) return {val: fmtT(d.tenths) + ' 点', tag: '缺货标记 0', note: '无缺货标记，该小时卖零', oos: false}
        return {val: fmtT(d.tenths) + ' 点', tag: '缺货标记 0', note: '无缺货标记，正常成交', oos: false}
      }

      stage.innerHTML = `
        <div class="shift-legend-bar">
          <span class="shift-caption">2024-06-26 · 06–22 时（16 格 · 每块 0.1 点）</span>
          <span class="shift-legend">
            <span class="shift-leg-item"><i class="shift-sw shift-sw-sold" aria-hidden="true"></i>有成交</span>
            <span class="shift-leg-item"><i class="shift-sw shift-sw-zero" aria-hidden="true"></i>无标记卖零</span>
            <span class="shift-leg-item"><i class="shift-sw shift-sw-oos" aria-hidden="true"></i>缺货标记（潜在需求未知）</span>
          </span>
        </div>
        <div class="shift-facade">
          <div class="shift-store-band" data-store="128">
            ${storeSummaryLine(s128)}
            <div class="shift-win" data-win="128"></div>
          </div>
          <div class="shift-rail" role="group" aria-label="点选同一小时对照两店（06 时至 21 时）"></div>
          <div class="shift-store-band" data-store="162">
            ${storeSummaryLine(s162)}
            <div class="shift-win" data-win="162"></div>
          </div>
        </div>
        <div class="shift-focus" aria-live="polite" aria-atomic="true">
          <div class="shift-focus-bar">
            <div class="shift-focus-head">
              <strong class="shift-focus-hour"></strong>
              <span class="shift-focus-span"></span>
            </div>
            <div class="shift-jumps" role="group" aria-label="直达关键小时">
              ${jumps.map(j => `<button type="button" class="shift-jump" data-jump="${j.idx}">${j.label}</button>`).join('')}
            </div>
            <div class="shift-steppers">
              <button type="button" class="shift-step" data-dir="-1" aria-label="查看上一小时">‹</button>
              <button type="button" class="shift-step" data-dir="1" aria-label="查看下一小时">›</button>
            </div>
          </div>
          <p class="shift-focus-point"></p>
          <div class="shift-focus-grid">
            <div class="shift-cell" data-card="128"></div>
            <div class="shift-cell" data-card="162"></div>
          </div>
        </div>
        <div class="shift-foot">
          <div class="shift-foot-links"></div>
          <button type="button" class="shift-tbl-toggle" aria-expanded="false" aria-controls="shift-raw-table">查看原当班记录表 ▾</button>
        </div>
        <div id="shift-raw-table" class="shift-raw-table" hidden></div>`

      // 保留原有下载段落与原汇总表，不新增 <details> 以免改变 reader 的折叠索引。
      const footLinks = stage.querySelector('.shift-foot-links')
      if (linksPara) footLinks.append(linksPara)
      const rawBox = stage.querySelector('#shift-raw-table')
      rawBox.append(summaryWrap)
      if (notePara) rawBox.append(notePara)

      const tblToggle = stage.querySelector('.shift-tbl-toggle')
      function syncTable() {
        const open = Boolean(state['shift-table'])
        rawBox.hidden = !open
        tblToggle.setAttribute('aria-expanded', String(open))
        tblToggle.textContent = open ? '收起原当班记录表 ▴' : '查看原当班记录表 ▾'
      }
      tblToggle.addEventListener('click', () => {
        state['shift-table'] = !state['shift-table']
        syncTable()
      })
      syncTable()

      const win128 = stage.querySelector('[data-win="128"]')
      const win162 = stage.querySelector('[data-win="162"]')
      const rail = stage.querySelector('.shift-rail')
      const hrButtons = hours.map((hr, i) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'shift-hr' + (landmarks.has(hr) ? ' shift-hr-mark' : '') + (s162.list[i].flag ? ' shift-hr-oos' : '')
        btn.dataset.idx = String(i)
        btn.innerHTML = `<span class="shift-hr-num">${fmtH(hr)}</span>`
        btn.addEventListener('click', () => selectHour(i))
        btn.addEventListener('keydown', e => {
          let next = null
          if (e.key === 'ArrowLeft') next = Math.max(0, i - 1)
          else if (e.key === 'ArrowRight') next = Math.min(15, i + 1)
          else if (e.key === 'Home') next = 0
          else if (e.key === 'End') next = 15
          if (next === null) return
          e.preventDefault()
          selectHour(next)
          hrButtons[next].focus()
        })
        rail.append(btn)
        return btn
      })

      const [prevBtn, nextBtn] = stage.querySelectorAll('.shift-step')
      const jumpBtns = Array.from(stage.querySelectorAll('.shift-jump'))
      const hourEl = stage.querySelector('.shift-focus-hour')
      const spanEl = stage.querySelector('.shift-focus-span')
      const pointEl = stage.querySelector('.shift-focus-point')
      const card128 = stage.querySelector('[data-card="128"]')
      const card162 = stage.querySelector('[data-card="162"]')

      function renderCard(el, st, d) {
        const c = cellCaption(d)
        el.className = 'shift-cell' + (c.oos ? ' shift-cell-oos' : '')
        el.innerHTML = `
          <div class="shift-cell-top">
            <span class="shift-plaque">${st.name}</span>
            <strong class="shift-cell-val">${c.val}</strong>
          </div>
          <div class="shift-cell-meta"><span>${c.tag}</span> · ${c.note}</div>`
      }

      function selectHour(idx) {
        state['shift-hour'] = idx
        const hr = hours[idx]
        const dA = s128.list[idx], dB = s162.list[idx]
        win128.innerHTML = renderWindowSvg(s128, idx)
        win162.innerHTML = renderWindowSvg(s162, idx)
        hrButtons.forEach((btn, i) => {
          const on = i === idx
          btn.setAttribute('aria-pressed', String(on))
          const a = s128.list[i], b = s162.list[i]
          btn.setAttribute('aria-label',
            `${fmtH(hours[i])} 时，甲店 ${fmtT(a.tenths)} 点${a.flag ? '缺货标记' : '无缺货标记'}，乙店 ${fmtT(b.tenths)} 点${b.flag ? '缺货标记' : '无缺货标记'}`)
        })
        jumpBtns.forEach(btn => btn.setAttribute('aria-pressed', String(Number(btn.dataset.jump) === idx)))
        prevBtn.disabled = idx === 0
        nextBtn.disabled = idx === 15
        hourEl.textContent = `${fmtH(hr)} 时`
        spanEl.textContent = `${fmtH(hr)}:00–${fmtH(hr + 1)}:00`
        pointEl.textContent = describeHour(dA, dB)
        renderCard(card128, s128, dA)
        renderCard(card162, s162, dB)
      }

      const onWinClick = e => {
        const col = e.target.closest('[data-shift-col]')
        if (col) selectHour(Number(col.dataset.shiftCol))
      }
      win128.addEventListener('click', onWinClick)
      win162.addEventListener('click', onWinClick)
      prevBtn.addEventListener('click', () => selectHour(Math.max(0, state['shift-hour'] - 1)))
      nextBtn.addEventListener('click', () => selectHour(Math.min(15, state['shift-hour'] + 1)))
      jumpBtns.forEach(btn => btn.addEventListener('click', () => selectHour(Number(btn.dataset.jump))))
      selectHour(state['shift-hour'])
    }

    const sheet = document.createElement('section')
    sheet.className = 'shift-choice'
    sheet.setAttribute('aria-label', '两店交接练习')
    sheet.innerHTML = `
      <fieldset><legend><span class="shift-step-tag">① 交班</span>明早先查哪里？</legend>
        <div><label><input type="radio" name="shift-store" value="128">甲店 128</label>
        <label><input type="radio" name="shift-store" value="162">乙店 162</label></div>
      </fieldset>
      <fieldset><legend><span class="shift-step-tag">② 采购</span>今晚给这家店多订一箱吗？</legend>
        <div><label><input type="radio" name="shift-order" value="buy">多订一箱</label>
        <label><input type="radio" name="shift-order" value="wait">暂不加订</label></div>
      </fieldset>`
    answer.before(sheet)
    const feedback = document.createElement('blockquote')
    feedback.setAttribute('aria-live', 'polite')
    answer.querySelector('summary').after(feedback)
    function compare() {
      feedback.replaceChildren()
      if (!answer.open) return
      const first = state['shift-store']
      const order = state['shift-order']
      const lines = []
      if (first === '128') lines.push('你选了甲店。甲店最后一格还卖了 0.1 点。若先查它，乙店连续 12 小时的缺货标记得等到第二趟才能核实。')
      if (first === '162') lines.push('你选了乙店。要查清这 12 小时里，货在后仓没上架，还是店里已经没货。')
      if (order === 'buy') lines.push('你决定多订一箱。先想想，如果后仓已经有一箱能上架，新订的这箱什么时候卖得掉？')
      if (order === 'wait') lines.push('你决定暂不加订。给采购留个复核条件，查清店内可售量和下一批到货时间后再定。')
      feedback.hidden = !lines.length
      for (const line of lines) {
        const p = document.createElement('p')
        p.textContent = line
        feedback.append(p)
      }
    }
    for (const radio of sheet.querySelectorAll('input')) {
      radio.checked = state[radio.name] === radio.value
      radio.addEventListener('change', () => {
        state[radio.name] = radio.value
        compare()
      })
    }
    answer.addEventListener('toggle', compare)
    compare()
  }

  // 近邻图只解码题单。七格和八格都以 14 时为预测起点。
  function neighborLesson(state) {
    const name = 'demand/forms/01-near.csv'
    const prompt = article.querySelector('a[data-file="'+name+'"]')?.closest('p')
    let fold = prompt?.nextElementSibling
    while (fold?.matches('p')) fold = fold.nextElementSibling
    if (!fold?.matches('details')) return
    const lab = document.createElement('section')
    lab.className = 'near-lab'
    lab.setAttribute('aria-label','逐格查看与历史日的距离')
    fold.before(lab)
    const days = ['26','27','28','29']
    const dates = [...days.map(d=>'2024-06-'+d),'2024-07-01']
    const records = new Map()
    try {
      const bytes = Uint8Array.from(atob(attachments[name]), c=>c.charCodeAt(0))
      const [header,...rows] = new TextDecoder().decode(bytes).trimEnd().split(/\r?\n/)
      if (header!=='城市,店,商品,日期,6,7,8,9,10,11,12,13,14,15,16'||rows.length!==5) throw Error(name)
      for (const row of rows) {
        const [city,store,item,date,...values] = row.split(',')
        if (city!=='0'||store!=='19'||item!=='117'||!dates.includes(date)||records.has(date)||values.length!==11) throw Error(name)
        const today = date===dates[4]
        if (today && values.slice(8).some(Boolean)) throw Error(name)
        const scores = values.slice(0,today?8:11).map(value=>{
          if (!/^\d+\.\d{2}$/.test(value)) throw Error(name)
          const points = Number(value.replace('.',''))
          if (!Number.isSafeInteger(points)) throw Error(name)
          return points
        })
        records.set(date,scores)
      }
    } catch {
      lab.textContent='题单不完整或含有待估值，暂停画图。请重新打开完整单页。'
      return
    }
    const today = records.get(dates[4])
    const history = dates.slice(0,4).map(d=>records.get(d))
    const fmt = n => (n/100).toFixed(2)
    lab.innerHTML = `
      <fieldset><legend>从 06 时起，有几格可用？</legend>
        <div class="near-range">
          <label><input type="radio" name="near-seen" value="8">八格，含 13 时</label>
          <label><input type="radio" name="near-seen" value="7">七格，缺 13 时</label>
        </div>
      </fieldset>
      <div class="near-hint">点日期查总差，再抄下那天的下午销量。</div>
      <div class="near-days" role="group" aria-label="6 月各日的总差">` +
         days.map(d=>'<button type="button">'+d+' 日<strong></strong></button>').join('') +
      `</div>
      <table class="near-grid" aria-label="逐小时对照，单位为指数点">
        <thead><tr><th scope="col">起点</th><th scope="col">7 月 1 日</th><th scope="col"></th><th scope="col">相差</th></tr></thead>
        <tbody></tbody>
      </table>
      <div class="near-total" role="status"></div>
      <table class="near-history" aria-label="所选历史日的下午销量，单位为指数点">
        <thead><tr><th scope="col">历史实售</th><th scope="col">14 时</th><th scope="col">15 时</th><th scope="col">16 时</th></tr></thead>
        <tbody><tr><th scope="row"></th><td></td><td></td><td></td></tr></tbody>
      </table>`
    const buttons = lab.querySelectorAll('button')
    const choices = lab.querySelectorAll('input')
    const rows = lab.querySelector('.near-grid tbody')
    const status = lab.querySelector('.near-total')
    function compare(count) {
      const gaps = history.map(day=>today.slice(0,count).map((v,h)=>Math.abs(day[h]-v)))
      return {gaps, totals:gaps.map(row=>row.reduce((a,b)=>a+b,0))}
    }
    function draw() {
      const count = state.hours || 8
      const selected = state.nearDay ?? 0
      const {gaps,totals} = compare(count)
      buttons.forEach((button,i)=>{
        button.querySelector('strong').textContent = fmt(totals[i])
        button.setAttribute('aria-pressed',String(i===selected))
        button.setAttribute('aria-label','6 月 '+days[i]+' 日，总差 '+fmt(totals[i])+' 点')
      })
      lab.querySelector('thead th:nth-child(3)').textContent = '6 月 '+days[selected]+' 日'
      rows.replaceChildren()
      for (let h=0;h<8;h++) {
        const tr = rows.insertRow()
        const hour = document.createElement('th')
        hour.scope = 'row'
        hour.textContent = String(h+6).padStart(2,'0')+' 时'
        tr.append(hour)
        if (h>=count) {
          const skip = tr.insertCell()
          skip.colSpan = 3
          skip.textContent = '这格晚到，不计入距离'
          tr.className = 'near-skip'
          continue
        }
        tr.insertCell().textContent = fmt(today[h])
        tr.insertCell().textContent = fmt(history[selected][h])
        const cell = tr.insertCell()
        cell.textContent = fmt(gaps[selected][h])
        // 题单里每格差值都不超过 1 点，换日期仍用同一标尺。
        cell.style.setProperty('--part',Math.min(100,gaps[selected][h])+'%')
      }
      const afternoon = lab.querySelector('.near-history tbody tr')
      afternoon.cells[0].textContent = '6 月 '+days[selected]+' 日'
      history[selected].slice(8).forEach((value,i)=>{ afternoon.cells[i+1].textContent = fmt(value) })
      status.textContent = '6 月 '+days[selected]+' 日 · '+count+' 格相差 '+fmt(totals[selected])+' 点'
    }
    choices.forEach(input=>{
      input.checked = Number(input.value)===(state.hours||8)
      input.addEventListener('change',()=>{ state.hours = Number(input.value); draw() })
    })
    buttons.forEach((button,i)=>button.addEventListener('click',()=>{ state.nearDay = i; draw() }))
    draw()
    const answer = fold.nextElementSibling
    if (!answer?.matches('details')) return
    const mount = ()=>{
      if (answer.open && !answer.querySelector('.error-lab')) {
        errorLesson(answer, state, history, compare(8).totals, fmt)
      }
    }
    answer.addEventListener('toggle',mount)
    mount()
  }

  // 仅在揭晓后使用。两种方法共用一份前八格和两格已揭晓销量。
  function errorLesson(fold, state, history, distances, fmt) {
    const command = Array.from(fold.querySelectorAll('pre')).find(pre=>pre.textContent.includes('--assume'))
    if (!command) return
    const values = command.querySelector('code').lastChild
    const prefix = values.textContent.replace(/\S+\s*$/, '')
    const order = distances.map((_,i)=>i).sort((a,b)=>distances[a]-distances[b] || a-b)
    const avg = (a,b)=>(a+b)/2
    const nearest = [8,9,10].map(h=>avg(history[order[0]][h],history[order[1]][h]))
    const baseline = [8,9,10].map(h=>{
      const hours = history.map(day=>day[h]).sort((a,b)=>a-b)
      return avg(hours[1],hours[2])
    })
    const methods = [nearest,baseline]
    const labels = ['八格近邻','四日中位数']
    const fixed = methods.map(row=>Math.abs(row[0]-20)+Math.abs(row[1]))
    const panel = document.createElement('section')
    panel.className = 'error-lab'
    panel.setAttribute('aria-label','假设试算，固定前两小时，只改 16 时销量')
    panel.innerHTML = `
      <label for="error-qty">假设 16 时卖出 <strong></strong> 点</label>
      <div class="error-change">
        <button type="button" aria-label="假设销量减少 0.01 点">−</button>
        <input type="range" min="10" max="35" step="1" id="error-qty">
        <button type="button" aria-label="假设销量增加 0.01 点">+</button>
      </div>
      <div class="error-key">总误差（点）＝ <i></i>前两小时 ＋ <i></i>16 时</div>
      ` + labels.map(name=>`
        <div class="error-line"><b>${name}</b> <span></span></div>
        <div class="error-bars" aria-hidden="true"><i></i><i></i></div>`).join('') +
      `<div class="error-result" role="status" aria-atomic="true"></div>
       <div class="near-hint">用下方命令复算当前假设。</div>`
    command.before(panel)
    const slider = panel.querySelector('input')
    const [less,more] = panel.querySelectorAll('button')
    const lines = panel.querySelectorAll('.error-line span')
    const bars = panel.querySelectorAll('.error-bars')
    const status = panel.querySelector('.error-result')
    function update() {
      const qty = slider.valueAsNumber
      state.assumed = qty
      values.textContent = prefix + fmt(qty) + '\n'
      less.disabled = qty===Number(slider.min)
      more.disabled = qty===Number(slider.max)
      slider.setAttribute('aria-valuetext',fmt(qty)+' 点')
      panel.querySelector('strong').textContent = fmt(qty)
      const totals = methods.map((est,i)=>{
        const change = Math.abs(est[2]-qty)
        const sum = fixed[i]+change
        lines[i].textContent = fmt(fixed[i])+' + '+fmt(change)+' = '+fmt(sum)
        // 标尺固定为 0.35 点。相等时两行应当等长。
        bars[i].firstElementChild.style.width = fixed[i]*100/35+'%'
        bars[i].lastElementChild.style.width = change*100/35+'%'
        return sum
      })
      const diff = totals[0]-totals[1]
      status.textContent = diff===0 ? '打平，两种方法都差 '+fmt(totals[0])+' 点'
        : labels[diff<0?0:1]+'更准，总误差少 '+fmt(Math.abs(diff))+' 点'
    }
    slider.value = state.assumed ?? 35
    slider.addEventListener('input',update)
    less.addEventListener('click',()=>{ slider.stepDown(); update() })
    more.addEventListener('click',()=>{ slider.stepUp(); update() })
    update()
  }

  // 第 03 章只展示已结账的合成例题，不读取当前对局的草稿、进度或未来需求。
  function resignLesson(state) {
    const files = [1,2].map(n=>'orders/forms/03-resign-'+n+'.csv')
    const anchor = article.querySelector('a[data-file="'+files[0]+'"]')?.closest('p')
    const fold = anchor?.closest('details')
    if (!fold) return
    const mount = ()=>{
      if (!fold.open || fold.querySelector('.resign-lab')) return
      const panel = document.createElement('section')
      panel.className = 'resign-lab'
      panel.setAttribute('aria-label','H02 两种首单下，第 4 天少订一箱的影响')
      anchor.after(panel)
      // 表内的金额以元表示，这个合成案例各项都是整元。
      function load(name,index) {
        const bytes = Uint8Array.from(atob(attachments[name]), c=>c.charCodeAt(0))
        const [header,...lines] = new TextDecoder().decode(bytes).trimEnd().split(/\r?\n/)
        if (lines.length!==30 || header!=='局号,估值,重签日,日,原订箱,新订箱,原到瓶,新到瓶,原售瓶,新售瓶,原报废瓶,新报废瓶,原累计净增元,新累计净增元,实售影响元,订货折价影响元,报废影响元,当天差元,累计差元') throw Error(name)
        let last = 0
        return lines.map((line,i)=>{
          const [id,unit,...raw] = line.split(',')
          if (id!=='H02'||unit!=='清算价'||raw.length!==17||
              raw.some(v=>!/^[-]?\d+(?:\.00)?$/.test(v)||!Number.isSafeInteger(Number(v)))) throw Error(name)
          const [from,day,oldBox,newBox,oldIn,newIn,oldSold,newSold,oldWaste,newWaste,
                 oldNet,newNet,sales,order,waste,change,gap] = raw.map(Number)
          if (from!==4 || day!==i+1 || (day===1 && oldBox!==index+1) ||
              (day<4 && (newBox!==oldBox || oldNet!==newNet || newIn!==oldIn || newSold!==oldSold)) ||
              (day===4 && (oldBox!==3 || newBox!==2)) || sales!==(newSold-oldSold)*8 ||
              order!==(oldBox-newBox)*24 || waste!==(oldWaste-newWaste)*2 ||
              change!==sales+order+waste || gap!==last+change || gap!==newNet-oldNet) throw Error(name)
          const row = {last,change,gap,oldBox,newBox,oldIn,newIn,oldSold,newSold,oldWaste,newWaste}
          last = gap
          return row
        })
      }
      let runs
      try {
        runs = files.map(load)
      } catch {
        panel.textContent = '逐日表不完整或金额对不上，已暂停画图。请重新打开完整的离线单页。'
        return
      }
      const x = i=>36+i*8.8
      const y = amt=>36-amt
      const signed = v=>v>0?'+'+v:v<0?'−'+(-v):'0'
      const dates = runs[0].map((_,i)=>i+1)
      const lines = runs.map((run,k)=>'<path class="resign-path path-'+k+'" d="'+
          run.map((r,i)=>(i?'H'+x(i)+'V':'M'+x(0)+' ')+y(r.gap)).join('')+'"/>').join('')
      panel.innerHTML = `
        <div class="resign-label">累计净增差（元）<span>重签后减重签前</span></div>
        <div class="resign-key"><span>首单 1 箱</span><span>首单 2 箱</span></div>
        <svg viewBox="0 0 304 128" role="img" aria-label="第 1 到 30 天的累计净增差。两线重叠时，虚线覆盖在实线上。可在下方逐日核账。">
          ${[24,0,-24,-64].map(v=>'<text x="29" y="'+(y(v)+4)+'" text-anchor="end">'+signed(v)+'</text><path class="resign-rule" d="M36 '+y(v)+'H293"/>').join('')}
          ${[1,6,12,18,24,30].map(d=>'<text x="'+x(d-1)+'" y="122" text-anchor="middle">'+d+'</text>').join('')}
          ${lines}
          <g class="resign-mark"><path d="M0 5 V105"/><rect x="-4.5" width="9" height="9"/><circle cx="0" r="3.2"/></g>
        </svg>
        <div class="resign-date">
          <button type="button">前一天</button>
          <select aria-label="选择核账日">${dates.map(day=>'<option value="'+day+'">第 '+day+' 天</option>').join('')}</select>
          <button type="button">后一天</button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <table aria-label="累计净增差，单位为元">
            <thead><tr><th>首单</th><th>前日累计</th><th>当天变化</th><th>当日累计</th></tr></thead>
            <tbody></tbody>
          </table>
          <div class="resign-why"></div>
        </div>`
      const select = panel.querySelector('select')
      const [prev,next] = panel.querySelectorAll('button')
      const svg = panel.querySelector('svg')
      const marker = panel.querySelector('.resign-mark')
      const movement = (a,b,verb,unit)=>(b>a?'多':'少')+verb+' '+Math.abs(b-a)+' '+unit
      function draw(day) {
        if (!Number.isInteger(day)||day<1||day>dates.length) return
        state.resignDay = day
        select.value = day
        prev.disabled = day===1
        next.disabled = day===dates.length
        const rows = runs.map(run=>run[day-1])
        marker.setAttribute('transform','translate('+x(day-1)+' 0)')
        marker.querySelector('rect').setAttribute('y',y(rows[0].gap)-4.5)
        marker.querySelector('circle').setAttribute('cy',y(rows[1].gap))
        panel.querySelector('tbody').innerHTML = rows.map((r,i)=>
          '<tr><th scope="row">'+(i+1)+' 箱</th><td>'+signed(r.last)+'</td><td>'+signed(r.change)+'</td><td><b>'+signed(r.gap)+'</b></td></tr>').join('')
        panel.querySelector('.resign-why').innerHTML = rows.map((r,i)=>{
          const order = r.oldBox===r.newBox?'订量不变':movement(r.oldBox,r.newBox,'订','箱')
          const arrival = r.oldIn===r.newIn?'':movement(r.oldIn,r.newIn,'到','瓶')+'，'
          const sale = r.oldSold===r.newSold?'实售不变':movement(r.oldSold,r.newSold,'卖','瓶')
          const loss = r.oldWaste===r.newWaste?'':'，'+movement(r.oldWaste,r.newWaste,'报废','瓶')
          return '<div>首单 '+(i+1)+' 箱　'+order+'，'+arrival+sale+loss+'。</div>'
        }).join('')
      }
      select.addEventListener('change',()=>draw(Number(select.value)))
      prev.addEventListener('click',()=>draw(state.resignDay-1))
      next.addEventListener('click',()=>draw(state.resignDay+1))
      svg.addEventListener('click',event=>{
        const pt = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse())
        draw(Math.min(30,Math.max(1,1+Math.round((pt.x-x(0))/8.8))))
      })
      draw(state.resignDay ?? 4)
    }
    fold.addEventListener('toggle',mount)
    mount()
  }

  // 第 03 章只用开门前的题面。练习留在本页内存，与对局、附表和参考答案相互独立。
  const firstDraft = new Map()
  function firstLesson() {
    const link = article.querySelector('a[data-file="orders/forms/03-first-blank.csv"]')
    const wrap = link?.closest('p')?.nextElementSibling
    const table = wrap?.querySelector('table')
    if (!table || table.rows.length !== 7 || table.rows[0].cells.length !== 3) return
    const labels = Array.from(table.rows, row=>row.cells[0].textContent.trim())
    const heads = Array.from(table.rows[0].cells, th=>th.textContent.trim())
    const area = document.createElement('section')
    area.className = 'first-sheet'
    area.setAttribute('aria-label','比较两种交期的首单')
    wrap.replaceWith(area)
    area.innerHTML = `
      <p class="first-tip">日均用 78/7 往下算，最后再留两位小数，也可以直接填分数。钱和箱数填准确值，不带单位。练习不签单，刷新后清空。</p>
      <div class="first-reasons"></div>
      <div class="first-actions"><button type="button">查第一处问题</button><button type="button" hidden>保存我的表 ↓</button></div>
      <div class="first-note" role="status"></div>`
    const reasons = area.querySelector('.first-reasons')
    const [check,save] = area.querySelectorAll('button')
    const note = area.querySelector('.first-note')
    reasons.before(table)
    table.setAttribute('aria-label','按七日均值计算')
    table.deleteRow(6)
    const fields = [[],[],[]]
    for (let row=1;row<=5;row++) {
      const header = document.createElement('th')
      header.scope = 'row'
      header.textContent = labels[row]
      table.rows[row].cells[0].replaceWith(header)
    }
    for (const col of [1,2]) {
      for (let row=1;row<=6;row++) {
        const key = col+'-'+row
        const field = document.createElement(row===6?'textarea':'input')
        fields[col][row] = field
        field.value = firstDraft.get(key) || ''
        field.autocomplete = 'off'
        field.setAttribute('aria-label',heads[col]+'，'+labels[row])
        if (row===6) {
          field.rows = 2
          const label = document.createElement('label')
          label.append(heads[col]+'的理由',field)
          reasons.append(label)
        } else {
          field.inputMode = row<3?'decimal':'numeric'
          field.enterKeyHint = 'next'
          table.rows[row].cells[col].replaceChildren(field)
          field.addEventListener('keydown',e=>{
            if (e.key!=='Enter' || e.isComposing) return
            e.preventDefault()
            fields[col][row+1].focus()
          })
        }
        field.addEventListener('input',()=>{
          firstDraft.set(key,field.value)
          reset()
        })
      }
    }
    const hints = [
      '先数新货到店前要靠现货卖几天，再从现货扣掉这几天的预计销量。',
      '用到货当天预计销量减余量。余量够卖，缺口就填零。',
      '缺口除以每箱瓶数，向上凑整箱，再看预算够不够。',
      '看清每箱进价。用签的箱数乘一箱的货款。',
      '签单就占额度。用开门前的可用款减去这一笔货款。'
    ]
    // 以七分之一瓶计算，不用读者已取整的中间数推下一格。
    function expected(lead) {
      const week = 8+10+8+9+12+16+15
      const old = Math.max(0,24*7-week*lead)
      const short = Math.max(0,week-old)
      const boxes = Math.min(Math.ceil(short/(7*6)),Math.floor(1000/36))
      return [old,short,boxes*7,boxes*36*7,(1000-boxes*36)*7]
    }
    function issue(raw,want,row) {
      if (!raw) return '还没填。'
      if (row===6) return ''
      const parts = /^([0-9]{1,12})(?:([./])([0-9]{1,12}))?$/.exec(raw)
      if (!parts) return '填非负数或分数，不带公式、单位和千分位。'
      const [,whole,sep,rest] = parts
      const n = BigInt(sep==='.' ? whole+rest : whole)
      const d = sep==='.' ? 10n**BigInt(rest.length) : BigInt(rest || 1)
      if (!d) return '分母不能是零。'
      // 与 orders.first 一致，仅非零的预计瓶数可相差至多 0.005 瓶。
      const diff = 7n*n-BigInt(want)*d
      const tolerance = row<=2 && want ? 7n*d : 0n
      const off = diff<0n?-diff:diff
      if (off*200n<=tolerance) return ''
      // 差不到 0.06 瓶，多半是日均先取了整，不是天数算错。
      if (row<=2 && want && off*100n<=42n*d) return '很接近了，只差在取整。日均别先写成 11.14，用 78/7 一路算完，最后再留两位小数。'
      return hints[row-1]
    }
    const warning = document.createElement('div')
    warning.id = 'first-warning'
    warning.setAttribute('role','alert')
    let invalid
    function reset() {
      save.hidden = true
      note.textContent = ''
      if (!invalid) return
      invalid.removeAttribute('aria-invalid')
      invalid.removeAttribute('aria-describedby')
      invalid = null
      warning.remove()
      table.querySelector('.first-problem')?.remove()
    }
    function verify() {
      reset()
      for (const col of [1,2]) {
        const want = expected(3-col)
        for (let row=1;row<=6;row++) {
          const el = fields[col][row]
          const problem = issue(el.value.trim(),want[row-1],row)
          if (!problem) continue
          invalid = el
          if (row===6) el.after(warning)
          else {
            const line = table.insertRow(row+1)
            line.className = 'first-problem'
            const cell = line.insertCell()
            cell.colSpan = 3
            cell.append(warning)
          }
          warning.textContent = heads[col]+' · '+labels[row]+'　'+problem
          el.setAttribute('aria-invalid','true')
          el.setAttribute('aria-describedby',warning.id)
          el.focus({preventScroll:true})
          el.scrollIntoView({block:'center',behavior:'instant'})
          return false
        }
      }
      note.textContent = '两列数字都对上了。理由只查有无填写。再读一遍，哪一列的现货能撑到到货日收摊？'
      save.hidden = false
      return true
    }
    check.addEventListener('click',verify)
    save.addEventListener('click',()=>{
      if (!verify()) return
      const rows = [heads]
      for (let row=1;row<=6;row++) {
        rows.push([labels[row],...[1,2].map(col=>{
          const raw = fields[col][row].value.trim()
          // 保留填入的分数。理由按文字导出，避免表格软件将开头的符号当公式。
          return row===6 && /^[=+@\-＝＋＠－]/.test(raw) ? "'"+raw : raw
        })])
      }
      const quote = s=>'"'+s.replaceAll('"','""')+'"'
      download('我的首单.csv','\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n','text/csv;charset=utf-8')
    })
  }

  // 章首把章号和书名分开排，再配一座本部的小模型。只动版式，不改正文
  const PARTS = [[8, '从一瓶酸奶到十店分货'], [16, '从总部对账到一米货架'], [24, '从临期折价到主仓停摆'], [32, '从资金占用到新城派车'], [chapterCount, '从签收单到派车规则'], [Infinity, '附录与复现资料']]
  function dress(id, idx) {
    if (id !== 'toc' && !labs.isLab(id)) {
      const h1 = article.querySelector('h1'), part = PARTS.findIndex(p => idx < p[0]), number = h1.textContent.match(/^(\d\d)\s+/)
      const head = document.createElement('header')
      head.className = 'chapter-head'
      head.innerHTML = '<div class="part-art" data-art="'+part+'"></div><p class="running">'+(number ? '<b>'+number[1]+'</b>' : '')+'<span>'+PARTS[part][1]+'</span></p>'
      h1.before(head)
      if (number) h1.firstChild.nodeValue = h1.firstChild.nodeValue.replace(/^\d\d\s+/, '')
      if (h1.childNodes.length === 1) h1.innerHTML = h1.innerHTML.split(/(?<=[，；])/).map(s => '<span class="clause">'+s+'</span>').join('')
      head.append(h1)
    }
    for (const el of article.querySelectorAll('[data-art]')) el.innerHTML = el.dataset.art === 'cover' ? Miniatures.cover() : Miniatures.part(+el.dataset.art)
  }

  let lessonState = {}
  function focusSection(target) {
    target.tabIndex = -1
    target.focus({preventScroll:true})
    scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16
  }

  // 从回单定位到手算小节，试算区的高度会变，返回时重新找标题。
  function connectCarton() {
    const title = [...article.querySelectorAll('h2')].find(h=>h.textContent.includes('用七日均值复算首单'))
    const last = [...article.querySelectorAll('h2')].find(h=>h.textContent.includes('最后一箱'))
    const form = article.querySelector('.first-sheet')
    if (!title || !form || !last) return
    const shortcuts = document.createElement('div')
    shortcuts.className = 'ct-jump'
    shortcuts.innerHTML = '<button type="button">填首单表 ↑</button><button type="button">试算最后一箱 ↓</button>'
    title.after(shortcuts)
    const [up, down] = shortcuts.querySelectorAll('button')
    for (const [link, target] of [[up, form], [down, last]]) {
      link.addEventListener('click', event => {
        event.stopPropagation()
        if (trail.at(-1)?.[4] !== 'carton' || trail.at(-1)[0] !== current) {
          trail.push([current, null, null, null, 'carton'])
        }
        get('read-back').disabled = false
        focusSection(target)
      })
    }
  }
  function connectTreeLab() {
    const lab = article.querySelector('#tree-lab-heading')
    const title = [...article.querySelectorAll('h2')].find(h => h.textContent.trim() === '三个预测数从哪来？')
    if (!title || !lab) return
    const row = document.createElement('div')
    row.className = 'vacancy-jump tree-jump aux-text'
    row.innerHTML = '<span>28 天实售转 21 行样本，可调分组次数 1–3</span><button type="button" aria-controls="tree-lab">亲手训练一棵树 ↑</button>'
    title.after(row)
    row.querySelector('button').addEventListener('click', event => {
      event.stopPropagation()
      if (trail.at(-1)?.[4] !== 'tree-lab' || trail.at(-1)[0] !== current) {
        trail.push([current, null, null, null, 'tree-lab'])
      }
      get('read-back').disabled = false
      focusSection(lab)
    })
  }
  function connectVacancy() {
    const lab = article.querySelector('#vacancy-lab')
    const title = [...article.querySelectorAll('h2')].find(h => h.textContent.trim() === '手算第一步，找回本门槛')
    if (!title || !lab) return
    const row = document.createElement('div')
    row.className = 'vacancy-jump aux-text'
    row.innerHTML = '<span>T 车降 5,000 元，日省 60 元</span><button type="button" aria-controls="vacancy-lab">试算空等天数 ↓</button>'
    title.after(row)
    row.querySelector('button').addEventListener('click', event => {
      event.stopPropagation()
      if (trail.at(-1)?.[4] !== 'vacancy' || trail.at(-1)[0] !== current) {
        trail.push([current, null, null, null, 'vacancy'])
      }
      get('read-back').disabled = false
      focusSection(lab)
    })
  }
  // 直接找题时要保留现场。入口只负责定位，不替读者展开自查或重做一章。
  const exercises = {
    ch01: ['看两店缺货', '.shift-stage'],
    ch03: ['订最后一箱', '最后一箱值不值得买'],
    ch11: ['算车位空档', '#vacancy-lab'],
    ch14: ['选服务合同', '同样的客流，先过服务线'],
    ch16: ['摆一米货架', '#shelf-lab'],
    ch17: ['面包换价签', '#bread-lab'],
    ch26: ['选估价样车', '.nb-lab-ruler'],
    ch27: ['查未售车', '#turnover-lab'],
    ch30: ['排早班', '.q-lab'],
    ch32: ['调一箱货', '#city-dispatch-lab'],
    ch33: ['签派车单', '#fc-trial-lab'],
    ch34: ['查停发记录', '.ms-batch-a']
  }

  function exerciseIndex() {
    const index = document.createElement('nav')
    index.className = 'practice-index'
    index.setAttribute('aria-label', '章内练习与实验包')
    const keys = Object.keys(exercises).filter(key => Object.hasOwn(pages, key))
    index.innerHTML = '<div class="practice-line"><button type="button" aria-controls="practice-list">直达 ' +
      keys.length + ' 道练习</button></div><div id="practice-list">' +
      keys.map(key => '<button type="button" data-exercise="' + key + '" aria-label="第 ' + key.slice(2) +
        ' 章，' + exercises[key][0] + '"><b>' + key.slice(2) + '</b>' + exercises[key][0] + '</button>').join('') +
      '</div>'
    const toggle = index.querySelector('button')
    const list = index.querySelector('#practice-list')
    const kit = article.querySelector('.toc-foot a[data-file]')
    if (kit) toggle.after(kit.cloneNode(true))
    const sync = () => {
      list.hidden = !lessonState.practiceOpen
      toggle.setAttribute('aria-expanded', String(!list.hidden))
    }
    sync()
    toggle.onclick = () => {
      lessonState.practiceOpen = !lessonState.practiceOpen
      sync()
      if (!list.hidden) {
        const box = scroll.getBoundingClientRect()
        const menu = index.getBoundingClientRect()
        // 短屏上将目录靠顶，留出空间看完末行，避免截断书名。
        if (menu.bottom > box.bottom || menu.top < box.top) {
          scroll.scrollTop += menu.top - box.top
        }
      }
    }
    list.onclick = event => {
      const key = event.target.closest('[data-exercise]')?.dataset.exercise
      if (!key) return
      lessonState.returnExercise = key
      read(key, 0, false, [], { fromExerciseIndex: true })
    }
    article.querySelector('.toc-head').after(index)
  }

  function exerciseEntry(id) {
    const [label, anchor] = exercises[id]
    const target = /^[.#]/.test(anchor) ? article.querySelector(anchor) :
      [...article.querySelectorAll('h2')].find(n => n.textContent.includes(anchor))
    if (!target || target.closest('details:not([open])')) return
    const heading = article.querySelector('.chapter-head')
    const mark = document.createElement('div')
    mark.className = 'practice-mark'
    mark.setAttribute('role', 'group')
    mark.setAttribute('aria-label', '第 ' + id.slice(2) + ' 章，' + label)
    mark.innerHTML = '<strong>第 ' + id.slice(2) + ' 章 · ' + label + '</strong><button type="button">从章首读 ↑</button>'
    target.before(mark)
    const again = document.createElement('button')
    again.type = 'button'
    again.className = 'practice-again'
    again.textContent = '回到练习 · ' + label + ' ↓'
    const lead = heading.nextElementSibling
    if (lead?.matches('p')) lead.after(again)
    else heading.after(again)
    mark.querySelector('button').onclick = () => focusSection(heading)
    again.onclick = () => focusSection(mark)
    return mark
  }

  // 整张表都放得下时，不提示左右滑动。折叠块展开后会重新量。
  const tableSize = new ResizeObserver(items => {
    for (const {target} of items) target.classList.toggle('fits', target.clientWidth > 0 && target.scrollWidth <= target.clientWidth + 1)
  })
  function read(id, offset = 0, goingBack = false, opened = [], restored = {}) {
    if (!Object.hasOwn(pages, id)) return
    if (!panel.open) {
      trail.length = 0
      current = null
      panel.showModal()
      // 浏览器的后退键先在书里退，退完才合上书，不会直接离开。
      if (!history.state?.reading) history.pushState({reading:true}, '')
    }
    if (!goingBack && current && id !== current) {
      const folds = Array.from(article.querySelectorAll('details'), el => el.open)
      trail.push([current,scroll.scrollTop,folds,lessonState])
    }
    current = id
    const list = sequence(id)
    const idx = list.indexOf(id)
    article.innerHTML = pages[id]
    article.dataset.page = id
    dress(id, idx)
    if (labs.isLab(id) && id !== 'labs') labs.mount(article,id,data.labs)
    article.querySelectorAll('details').forEach((el, i) => {
      if (!labs.isLab(id) || i < opened.length) el.open = Boolean(opened[i])
    })
    lessonState = restored
    if (id === 'ch01') {
      shiftLesson(lessonState)
      neighborLesson(lessonState)
    }
    if (id === 'ch03') {
      firstLesson()
      window.BookCarton.mount(article, lessonState)
      connectCarton()
      resignLesson(lessonState)
    }
    if (id === 'ch11') {
      window.BookVacancy.mount(article, lessonState)
      connectVacancy()
    }
    if (id === 'ch04') window.BookTrail.mount(article, lessonState)
    if (id === 'ch14') {
      window.BookTreeLab.mount(article, lessonState)
      connectTreeLab()
      serviceLesson(lessonState)
      window.BookFirstOrder.mount(article, lessonState, heading => {
        trail.push([current, scroll.scrollTop, null, null, 'first-order'])
        get('read-back').disabled = false
        focusSection(heading)
      })
    }
    if (id === 'ch16') window.BookShelf.mount(article, lessonState)
    if (id === 'ch17') window.BookBread.mount(article, lessonState)
    if (id === 'ch26') window.BookNeighbors.mount(article, lessonState)
    if (id === 'ch27') window.BookTurnover.mount(article, lessonState)
    if (id === 'ch30') window.BookQueue.mount(article, lessonState)
    if (id === 'ch32') window.BookCity.mount(article, lessonState)
    if (id === 'ch33') window.BookForecast.mount(article, lessonState)
    if (id === 'ch34') window.BookMissing.mount(article, lessonState)
    if (id === 'toc') exerciseIndex()
    tableSize.disconnect()
    article.querySelectorAll('.tab-wrap').forEach(el => tableSize.observe(el))
    labs.link(article,id)
    const practice = lessonState.fromExerciseIndex && exerciseEntry(id)
    get("read-prev").disabled = idx < 1
    get("read-next").disabled = idx === list.length - 1
    get("read-index").disabled = id === 'toc'
    get("read-back").disabled = !trail.length
    get("read-position").textContent = /^ch\d{2}$/.test(id) ? id.slice(2)+" / "+chapterCount : id === "toc" ? "全书" : "附录"
    const foot = document.createElement('div')
    foot.className = 'after-chapter'
    const more = idx === list.length-1 ? (labs.isLab(id) ? 'labs' : 'toc') : list[idx+1]
    foot.innerHTML = '<button type="button" data-go="'+more+'">'+(more==='toc'?'回到目录':(idx<0?'从第一章开始':'继续阅读 →'))+'</button><button type="button" data-dismiss>回到对局</button>'
    if (labs.isLab(id)) {
      get("read-position").textContent = idx ? idx+' / '+(list.length-1) : '实验室'
      foot.firstElementChild.textContent = idx === 0 ? '从新手挑战开始 →' : more === 'labs' ? '回到实验室' : '下一场实验 →'
      if (more === 'labs') foot.firstElementChild.remove()
    }
    if (id !== 'labs') article.append(foot)
    scroll.focus({preventScroll:true})
    scroll.scrollTop = offset
    if (practice && !goingBack) focusSection(practice)
    if (goingBack && id === 'toc') {
      const last = lessonState.returnExercise
        ? article.querySelector('[data-exercise="' + lessonState.returnExercise + '"]')
          : article.querySelector('button[data-go="' + lessonState.returnChapter + '"]')
      if (last) {
        last.focus({preventScroll:true})
        last.scrollIntoView({block:'nearest',behavior:'instant'})
      }
    }
  }
  const heading = id => pages[id]?.match(/<h1>\d*\s*([^<]*)<\/h1>/)?.[1] || ''
  window.chapterTitle = number => heading('ch'+String(number).padStart(2,'0'))
  let returnPoint = null
  // 打开教材只借用阅读器。不要重新渲染对局，保留草稿、日账和试算的 DOM。
  window.openChapter = (number, trigger) => {
    const page = 'ch'+String(number).padStart(2,'0')
    if (!Object.hasOwn(pages, page)) return
    const isEl = trigger && typeof trigger === 'object' && 'nodeType' in trigger
    if (!panel.open) returnPoint = isEl ? {trigger, x: window.scrollX, y: window.scrollY} : null
    read(page)
    const section = isEl ? trigger.dataset?.studyHeading : (typeof trigger === 'string' ? trigger : '')
    if (!section) return
    if (section.startsWith('#')) {
      const byId = article.querySelector(section)
      if (byId) focusSection(byId)
      return
    }
    const norm = s => s.trim().replace(/\s+/g, ' ')
    const target = [...article.querySelectorAll('h2, h3')].find(h => norm(h.textContent) === norm(section))
    if (target) focusSection(target)
  }
  function checkDeepHash() {
    let raw = ''
    try { raw = decodeURIComponent(location.hash || '').replace(/^#/, '').trim() } catch { return }
    if (!raw && ['lab-duel','lab-models','lab-contract'].includes(document.body.dataset.start)) raw=document.body.dataset.start
    const chapter = /^ch(\d{2})$/.exec(raw)
    if (labs.isLab(raw)) {
      read(raw)
    } else if (chapter && +chapter[1] >= 1 && +chapter[1] <= 34) {
      window.openChapter(+chapter[1])
    } else if (raw === 'toc') {
      read('toc')
    } else if (raw === 'tree-lab' || raw === 'ch14-tree-lab' || raw === 'tree-lab-heading' || raw === '亲手训练一棵树') {
      window.openChapter(14, '亲手训练一棵树')
    }
  }
  window.addEventListener('hashchange', checkDeepHash)
  if (document.readyState === 'complete') checkDeepHash()
  else window.addEventListener('load', checkDeepHash, {once: true})
  window.addEventListener('popstate', () => {
    if (!panel.open) return
    if (!trail.length) return panel.close()
    history.pushState({reading:true}, '')
    get('read-back').click()
  })
  panel.addEventListener('close', () => {
    if (!panel.open && history.state?.reading) history.back()
    if (panel.open || !returnPoint) return
    const {trigger, x, y} = returnPoint
    returnPoint = null
    if (!trigger.isConnected) return
    trigger.focus({preventScroll:true})
    window.scrollTo({left:x, top:y, behavior:'instant'})
  })
  get('show-book').onclick = event => {
    returnPoint = {trigger:event.currentTarget, x:window.scrollX, y:window.scrollY}
    read('toc')
  }
  get('show-labs').onclick = event => {
    returnPoint = {trigger:event.currentTarget, x:window.scrollX, y:window.scrollY}
    read('labs')
  }
  get('read-prev').onclick = () => read(sequence(current)[sequence(current).indexOf(current)-1])
  get('read-next').onclick = () => read(sequence(current)[sequence(current).indexOf(current)+1])
  get('read-back').onclick = () => {
    if (!trail.length) return
    const [id, position, folds, saved, anchor] = trail.pop()
    if (anchor === 'first-order') {
      get('read-back').disabled = !trail.length
      scroll.scrollTop = position
      const target = article.querySelector('.fo-next')
      if (target?.offsetHeight) target.focus({preventScroll:true})
      else focusSection(article.querySelector('#tree-lab-heading'))
      return
    }
    if (anchor === 'vacancy' || anchor === 'carton' || anchor === 'tree-lab') {
      get('read-back').disabled = !trail.length
      const sel = anchor === 'carton' ? '.ct-jump' : anchor === 'tree-lab' ? '.tree-jump' : '.vacancy-jump'
      const title = article.querySelector(sel)?.previousElementSibling
      if (title) focusSection(title)
      return
    }
    read(id, position, true, folds, saved)
  }
  get('read-close').onclick = () => panel.close()
  panel.addEventListener("keydown", event => event.stopPropagation())
  panel.addEventListener('click', event => {
    const link = event.target.closest('[data-go],[data-file],[data-dismiss]')
    if (!link) return
    event.preventDefault()
    if (link.hasAttribute('data-dismiss')) return panel.close()
    if (link.dataset.go) {
      if (current === 'toc') {
        delete lessonState.returnExercise
        lessonState.returnChapter = link.dataset.go
      }
      return read(link.dataset.go)
    }
    const name = link.dataset.file
    if (remote) return fetchFile(link, name)
    const bytes = Uint8Array.from(atob(attachments[name]), c => c.charCodeAt(0))
    download(name, bytes, 'application/octet-stream')
  })
  window.exportLedger = function(ctx) {
    if (!ctx?.state?.history?.length) return
    const r = ctx.state
    const quote = x => '"' + String(x ?? '').replaceAll('"','""') + '"'
    const rows = [['日','决定','结账明细','现金（元）','在库（'+ctx.engine.unit+'）','我的累计净增（元）',r.modelName+'累计净增（元）',r.baseName+'累计净增（元）']]
    for (const h of r.history) rows.push([h.day,h.action,h.note,h.cash,h.stock,h.delta,h.aiDelta,h.baseDelta])
    const tag = r.done ? (ctx.fileTag || '') : `-已签${r.history.length}天`
    download(ctx.caseId+tag+'-经营日账.csv', '\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n', 'text/csv;charset=utf-8')
  }
})(/*BOOK_DATA*/);
