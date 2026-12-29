;(function () {
  "use strict";

  const RAW = /*NEIGHBORS_DATA*/;
  const START = RAW.start; // "2026-05-01"
  const END = RAW.end;     // "2026-05-31"
  const KM_MIN = 39000;
  const KM_MAX = 77000;

  const fmtInt = n => Math.round(n).toLocaleString("en-US");
  const fmtMoney = n => {
    if (n === null || n === undefined) return "—";
    return Number.isInteger(n) ? fmtInt(n) : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  const fmtPct = ratio => (ratio * 100).toFixed(2) + "%";
  const fmtDate = iso => {
    const [, m, d] = iso.split("-").map(Number);
    return `${m}月${d}日`;
  };
  const kmPct = km => Math.max(0, Math.min(100, ((km - KM_MIN) / (KM_MAX - KM_MIN)) * 100));

  function median(nums) {
    const s = nums.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function mean(nums) {
    return nums.reduce((a, b) => a + b, 0) / nums.length;
  }

  // 与 appraisal/__main__.py 完全同口径：按记录日从早到晚建档、同车去重、4月底封库
  function prepareDataset(opts) {
    const o = Object.assign({
      radius: 10000,
      k: 2,
      dropId: "",
      t1Grade: "甲",
      t3Sale: null
    }, opts);

    const sortedCars = RAW.cars.slice().sort((a, b) => a.date.localeCompare(b.date));
    const cars = {};
    const copies = [];
    const preMayEntries = []; // 保留封库前全部原始行供证据明细核对

    for (const row of sortedCars) {
      if (row.date > END) continue;
      const key = row.id;
      if (cars[key]) {
        copies.push({ id: key, date: row.date, list: row.list });
        if (row.date < START) {
          preMayEntries.push({
            uid: `${key}@${row.date}`,
            id: key,
            date: row.date,
            model: row.model,
            grade: row.grade,
            km: row.km,
            list: row.list,
            cost: row.cost,
            isDuplicate: true
          });
        }
        continue;
      }
      cars[key] = Object.assign({}, row);
      if (row.date < START) {
        preMayEntries.push({
          uid: `${key}@${row.date}`,
          id: key,
          date: row.date,
          model: row.model,
          grade: row.grade,
          km: row.km,
          list: row.list,
          cost: row.cost,
          isDuplicate: false
        });
      }
    }

    if (o.t1Grade && cars.T1) {
      cars.T1 = Object.assign({}, cars.T1, { grade: o.t1Grade });
    }

    const sales = {};
    for (const row of RAW.sales) {
      if (row.date > END) continue;
      sales[row.id] = { date: row.date, price: row.price };
    }
    if (o.t3Sale !== null && sales.T3) {
      sales.T3 = { date: sales.T3.date, price: o.t3Sale };
    }

    // 4月30日封库时已确认成交且未被剔除的训练车
    const train = {};
    for (const [id, sale] of Object.entries(sales)) {
      if (sale.date < START && id !== o.dropId && cars[id]) {
        train[id] = cars[id];
      }
    }

    // 为封库前 8 条记录补齐封库视角下的客观状态（早会不出现五月成交价）
    for (const entry of preMayEntries) {
      const s = sales[entry.id];
      entry.soldBeforeCutoff = Boolean(s && s.date < START);
      entry.saleDateBeforeCutoff = entry.soldBeforeCutoff ? s.date : null;
      entry.salePriceBeforeCutoff = entry.soldBeforeCutoff ? s.price : null;
      entry.soldInMay = Boolean(s && s.date >= START);
      entry.maySaleDate = entry.soldInMay ? s.date : null;
      entry.maySalePrice = entry.soldInMay ? s.price : null;
      entry.dropped = !entry.isDuplicate && entry.soldBeforeCutoff && entry.id === o.dropId;
    }

    const cohort = Object.values(cars)
      .filter(c => c.date >= START)
      .sort((a, b) => a.id.localeCompare(b.id));

    const detail = {};
    for (const car of cohort) {
      const valid = (car.grade === "甲" || car.grade === "乙") && Boolean(car.model);
      const peers = Object.keys(train)
        .filter(id => train[id].model === car.model && train[id].grade === car.grade)
        .sort();
      const ranking = peers
        .map(id => ({ id, dist: Math.abs(train[id].km - car.km), km: train[id].km, price: sales[id].price }))
        .sort((a, b) => (a.dist - b.dist) || a.id.localeCompare(b.id));
      const inWindow = ranking.filter(r => r.dist <= o.radius);
      const close = valid ? inWindow.slice(0, o.k) : [];
      const base = valid && peers.length >= 2 ? median(peers.map(id => sales[id].price)) : null;
      const near = valid && close.length === o.k ? mean(close.map(r => r.price)) : null;

      let reason;
      let reasonCode;
      if (!valid) {
        reason = "需专检或资料不全";
        reasonCode = "special";
      } else if (base === null) {
        reason = "同款同级不足两车";
        reasonCode = "peers";
      } else if (near === null) {
        reason = o.k === 2 ? "里程窗内不足两车" : `里程窗内不足 ${o.k} 车`;
        reasonCode = "window";
      } else {
        reason = o.k === 2 ? "同款同级且窗内最近两车" : "同款同级且窗内最近 1 车";
        reasonCode = "ok";
      }

      const sale = sales[car.id] || null;
      const baseErr = base !== null && sale ? Math.abs(base - sale.price) : null;
      const nearErr = near !== null && sale ? Math.abs(near - sale.price) : null;

      detail[car.id] = {
        car,
        valid,
        peers,
        ranking,
        inWindow,
        close,
        base,
        near,
        reason,
        reasonCode,
        sale,
        baseErr,
        nearErr
      };
    }

    const total = cohort.length;
    const unsold = cohort.filter(c => !sales[c.id]).map(c => c.id);
    const sold = cohort.filter(c => Boolean(sales[c.id])).map(c => c.id);

    function calcStats(methodKey) {
      const covered = cohort.filter(c => detail[c.id][methodKey] !== null).map(c => c.id);
      const scored = covered.filter(id => Boolean(sales[id]));
      const common = scored.filter(id => detail[id].base !== null && detail[id].near !== null);
      const mae = ids => ids.length ? mean(ids.map(id => Math.abs(detail[id][methodKey] - sales[id].price))) : null;
      const errSum = ids => ids.length ? ids.reduce((acc, id) => acc + Math.abs(detail[id][methodKey] - sales[id].price), 0) : null;
      return {
        covered,
        covRate: covered.length / total,
        scored,
        errSum: errSum(scored),
        mae: mae(scored),
        common,
        commonErrSum: errSum(common),
        commonMae: mae(common)
      };
    }

    return {
      opts: o,
      cars,
      sales,
      copies,
      preMayEntries,
      train,
      cohort,
      detail,
      total,
      sold,
      unsold,
      stats: {
        base: calcStats("base"),
        near: calcStats("near")
      }
    };
  }

  function classifyEntryForTarget(entry, targetDetail) {
    const car = targetDetail.car;
    if (entry.isDuplicate) {
      return { ok: false, tag: "同车重登去重", why: `${entry.id} 在 ${fmtDate(entry.date)} 重登挂牌 ${fmtInt(entry.list)} 元，按首次登记建档去重，不能重复计票。` };
    }
    if (!entry.soldBeforeCutoff) {
      return { ok: false, tag: "封库未成交", why: `${entry.id} 在四月三十日封库时仅有挂牌价 ${fmtInt(entry.list)} 元、尚未成交确认，不能拿挂牌当成交，也不能跨月补库。` };
    }
    if (!targetDetail.valid) {
      return { ok: false, tag: "目标车需专检", why: `${car.id} 检测为${car.grade}级（结构疑点须专检），两法均拒估，不能拿甲/乙级车充数。` };
    }
    if (entry.grade !== car.grade) {
      return { ok: false, tag: `${entry.grade}级异组`, why: `${entry.id} 检测为${entry.grade}级，与 ${car.id}（${car.grade}级）不属同组，不能跨级比较。` };
    }
    const dist = Math.abs(entry.km - car.km);
    if (dist > 10000) {
      return { ok: false, tag: `窗外（差${fmtInt(dist)}）`, why: `${entry.id} 虽同为${entry.grade}级成交，但距 ${car.id} 达 ${fmtInt(dist)} 公里，超出正负 10,000 公里窗（可进基准中位数，不进近邻）。` };
    }
    const hitIdx = targetDetail.close.findIndex(r => r.id === entry.id);
    if (hitIdx >= 0) {
      return { ok: true, rank: hitIdx + 1, tag: `入选第 ${hitIdx + 1} 辆`, why: `${entry.id} 为封库前同级成交，距 ${car.id} 仅 ${fmtInt(dist)} 公里，进入窗内前两辆。` };
    }
    return { ok: false, tag: "窗内顺位靠后", why: `${entry.id} 在窗内但里程差大于前两辆。` };
  }

  function captureFocus(root) {
    const el = document.activeElement;
    if (!el || !root.contains(el)) return null;
    for (const attr of ["data-car", "data-t1grade", "data-pin", "data-pick", "data-mode", "data-act"]) {
      const val = el.getAttribute(attr);
      if (val !== null) return `[${attr}="${CSS.escape(val)}"]`;
    }
    const g = el.getAttribute("data-group");
    const v = el.getAttribute("data-val");
    if (g !== null && v !== null) {
      return `[data-group="${CSS.escape(g)}"][data-val="${CSS.escape(v)}"]`;
    }
    return null;
  }

  function restoreFocus(root, sel) {
    if (!sel) return;
    const next = root.querySelector(sel);
    if (next && !next.disabled) next.focus({ preventScroll: true });
  }

  // ===== 区块一：早会可比车里程尺（先判再核，严格不露五月成交） =====
  function buildRulerLab(anchor, store) {
    const lab = document.createElement("section");
    lab.className = "nb-lab nb-lab-ruler";
    lab.setAttribute("aria-label", "第26章早会可比车里程尺与先判再核");
    anchor.after(lab);

    let focusedUid = null;

    function getJudgment(key) {
      if (!store.judgments[key]) {
        store.judgments[key] = { mode: "pick", picked: [], checked: false, notice: "" };
      }
      return store.judgments[key];
    }

    function render() {
      const focusSel = captureFocus(lab);
      const ds = prepareDataset({ radius: 10000, k: 2, t1Grade: store.t1Grade });
      const carId = ds.detail[store.carId] ? store.carId : "T1";
      store.carId = carId;
      const d = ds.detail[carId];
      const car = d.car;
      const jKey = carId === "T1" ? `T1-${store.t1Grade}` : carId;
      const j = getJudgment(jKey);

      const winLow = car.km - 10000;
      const winHigh = car.km + 10000;
      const bandL = kmPct(winLow);
      const bandR = kmPct(winHigh);

      // 选车钮：不剧透拒估，只列客观首检字段
      const carBtns = ds.cohort.map(c => {
        const key = c.id === "T1" ? `T1-${store.t1Grade}` : c.id;
        const checked = Boolean(store.judgments[key]?.checked);
        const kmStr = (c.km / 10000).toFixed(1) + "万";
        return `<button type="button" class="nb-car${checked ? " is-checked" : ""}" data-car="${c.id}" aria-pressed="${c.id === carId}"><b>${c.id}</b><span>${c.grade}·${kmStr}</span></button>`;
      }).join("");

      const t1Switch = carId === "T1"
        ? `<div class="nb-seg" role="group" aria-label="试改 T1 首检等级">
             <button type="button" data-t1grade="甲" aria-pressed="${store.t1Grade === "甲"}">按原甲级</button>
             <button type="button" data-t1grade="乙" aria-pressed="${store.t1Grade === "乙"}">试改乙级</button>
           </div>`
        : "";

      const extraNote = carId === "T2"
        ? "附：登记簿 5月27日另有 T2 重挂 86,000 元，按首日去重，不影响今日首检卡。"
        : carId === "T1" && store.t1Grade === "乙"
        ? "当前为假设试切：仅把 T1 首检由甲改为乙，其余资料一字不动。"
        : "早会视角：只看 4月30日封库前的登记与已确认收款，不含 5月成交。";

      // 尺上只留简洁编号（H1–H6 按甲/乙分上中双轨防碰撞，H7 放轴下虚线框）
      const winnerIds = new Set(d.close.map(r => r.id));
      const pickedUids = new Set(j.picked);

      const pinsHtml = ds.preMayEntries
        .filter(e => !e.isDuplicate) // 重登记录与首登同公里，避免尺上叠字，在下方明细专行展示
        .map(e => {
          const left = kmPct(e.km).toFixed(2);
          let laneCls = "nb-pin-bot";
          let shapeCls = "";
          if (e.soldBeforeCutoff) {
            laneCls = e.grade === "甲" ? "nb-pin-top" : "nb-pin-mid";
            shapeCls = e.grade === "甲" ? "nb-pin-grade-a" : "nb-pin-grade-b";
          }
          const isPicked = pickedUids.has(e.uid);
          const isWinner = j.checked && winnerIds.has(e.uid.split("@")[0]);
          const isMuted = j.checked && !isWinner;
          const isFocus = focusedUid === e.uid;
          const cls = [
            "nb-pin", laneCls, shapeCls,
            !j.checked && isPicked ? "is-picked" : "",
            isWinner ? "is-winner" : "",
            isMuted ? "is-muted" : "",
            isFocus ? "is-focus" : ""
          ].filter(Boolean).join(" ");
          return `<button type="button" class="${cls}" style="left:${left}%" data-pin="${e.uid}" aria-label="${e.id}，${e.grade}级，${fmtInt(e.km)}公里，${e.soldBeforeCutoff ? "封库前已成交" : "封库前未成交"}">${e.id}</button>`;
        }).join("");

      const ticksHtml = [40000, 50000, 60000, 70000].map(v =>
        `<span class="nb-tick" style="left:${kmPct(v).toFixed(2)}%"><i></i><span>${v / 10000}万</span></span>`
      ).join("");

      // 结合方案 B 的逐行证据明细（核对前仅给客观字段；核对后标有效与排除原因）
      const dupH1 = ds.copies.find(c => c.id === "H1");
      const evRowsHtml = ds.preMayEntries.map(e => {
        const dist = Math.abs(e.km - car.km);
        const isPicked = pickedUids.has(e.uid);
        const verdict = classifyEntryForTarget(e, d);
        const isWinner = j.checked && verdict.ok;
        const isWrongPick = j.checked && j.mode === "pick" && isPicked && !verdict.ok;
        const rowCls = [
          "nb-ev-row",
          !j.checked && isPicked ? "is-picked" : "",
          isWinner ? "is-winner" : "",
          isWrongPick ? "is-wrong" : ""
        ].filter(Boolean).join(" ");

        const dateTxt = e.isDuplicate
          ? `${fmtDate(e.date)}重登（与首登同车号）`
          : e.soldBeforeCutoff
          ? `首登 ${fmtDate(e.date)} · 成交 ${fmtDate(e.saleDateBeforeCutoff)}`
          : `首登 ${fmtDate(e.date)} · 封库时无成交`;

        const priceHtml = e.isDuplicate
          ? `<span class="nb-ev-price is-list">重挂 ${fmtInt(e.list)} 元</span>`
          : e.soldBeforeCutoff
          ? `<span class="nb-ev-price">实收 ${fmtInt(e.salePriceBeforeCutoff)} 元</span>`
          : `<span class="nb-ev-price is-list">仅挂 ${fmtInt(e.list)} 元</span>`;

        const subPrice = e.soldBeforeCutoff && !e.isDuplicate
          ? `初挂 ${fmtInt(e.list)} 元`
          : e.isDuplicate
          ? "未另收款"
          : "未见成交凭证";

        const tagHtml = j.checked
          ? `<span class="nb-ev-tag ${verdict.ok ? "pos" : "neg"}">${verdict.tag}</span>`
          : `<span class="nb-ev-tag">${subPrice}</span>`;

        const btnLabel = e.isDuplicate ? `${e.id}重` : e.id;
        return `<div class="${rowCls}" data-evrow="${e.uid}">
          <button type="button" class="nb-ev-pick" data-pick="${e.uid}" aria-pressed="${isPicked}">${isPicked ? "已选 " : ""}${btnLabel}</button>
          <div class="nb-ev-body">
            <div class="nb-ev-line1"><strong>${e.id}${e.isDuplicate ? "（重登）" : ""}</strong><span>${e.grade}级</span><span>${fmtInt(e.km)} 公里（差 ${fmtInt(dist)}）</span></div>
            <div class="nb-ev-line2">${dateTxt}</div>
          </div>
          <div class="nb-ev-right">${priceHtml}${tagHtml}</div>
        </div>`;
      }).join("");

      // 读者当前已选摘要
      let pickSummary;
      if (j.mode === "pick") {
        if (!j.picked.length) {
          pickSummary = "尚未取样：请在上方证据明细中点选 <strong>2 条</strong>封库前有效成交，或改选上面的拒估项。";
        } else {
          const names = j.picked.map(u => {
            const ent = ds.preMayEntries.find(x => x.uid === u);
            return ent ? (ent.isDuplicate ? `${ent.id}重登` : ent.id) : u;
          });
          pickSummary = `当前已挑 <strong>${names.join("、")}</strong>（${j.picked.length}／2 条），点「核对本车证据」查看结果。`;
        }
      } else if (j.mode === "refuse-window") {
        pickSummary = "当前判断：<strong>拒估（里程窗内不足两车）</strong>，点「核对本车证据」查看结果。";
      } else {
        pickSummary = "当前判断：<strong>拒估（需专检或资料不全）</strong>，点「核对本车证据」查看结果。";
      }

      // 核对反馈
      let feedbackHtml = "";
      if (j.notice) {
        feedbackHtml = `<div class="nb-feedback is-warn" role="status"><p>${j.notice}</p></div>`;
      } else if (j.checked) {
        const lines = evaluateJudgment(j, d, ds.preMayEntries);
        feedbackHtml = `<div class="nb-feedback${lines.ok ? "" : " is-warn"}" role="status">${lines.msgs.map(m => `<p>${m}</p>`).join("")}</div>`;
      }

      // 核对后展开两张成交单或拒估单 + 两支笔手算式
      let resultHtml = "";
      if (j.checked) {
        let slipsOrRefuse = "";
        if (d.near !== null) {
          const slips = d.close.map((r, idx) => {
            const c = ds.cars[r.id];
            const s = ds.sales[r.id];
            const dupNote = r.id === "H1" && dupH1
              ? `已忽略 ${fmtDate(dupH1.date)} 重挂 <span class="nb-nowrap">${fmtInt(dupH1.list)} 元</span>`
              : "单条建档，无重登";
            return `<div class="nb-slip">
              <div class="nb-slip-head"><b>成交单 ${idx === 0 ? "①" : "②"} · ${r.id}</b><span>里程差 ${fmtInt(r.dist)} 公里</span></div>
              <div class="nb-slip-row"><span>首次登记／成交</span><strong><span class="nb-nowrap">${fmtDate(c.date)}／${fmtDate(s.date)}</span>（封库前）</strong></div>
              <div class="nb-slip-row"><span>检测等级／里程</span><strong>${c.grade}级 · <span class="nb-nowrap">${fmtInt(c.km)} 公里</span></strong></div>
              <div class="nb-slip-row"><span>去重核查</span><strong>${dupNote}</strong></div>
              <div class="nb-slip-foot"><small>初挂 <span class="nb-nowrap">${fmtInt(c.list)} 元</span> → 实收</small><b>${fmtInt(s.price)} 元</b></div>
            </div>`;
          }).join("");
          slipsOrRefuse = `<div class="nb-slips">${slips}</div>`;
        } else if (d.reasonCode === "window") {
          const nearest = d.ranking[0];
          slipsOrRefuse = `<div class="nb-refuse-box">
            <h4>近邻拒估 · 里程窗内不足两车</h4>
            <p>${car.id} 为${car.grade}级、${fmtInt(car.km)} 公里，同组最近的封库成交车 ${nearest.id}（${fmtInt(nearest.km)} 公里）也相差 ${fmtInt(nearest.dist)} 公里，超出正负 10,000 公里窗。窗内仅 ${d.inWindow.length} 辆，不能勉强出数。</p>
            <p>店长处置：暂缓依据近邻调价，应先补充同档高里程成交样本，与丙级专检分开排期。</p>
          </div>`;
        } else {
          slipsOrRefuse = `<div class="nb-refuse-box">
            <h4>两法均拒估 · 需专检或资料不全</h4>
            <p>${car.id} 检测为${car.grade}级（存在结构疑点），虽然 ${fmtInt(car.km)} 公里在常见区间内，但不能与甲级或乙级车混在同一组估价。</p>
            <p>店长处置：优先安排结构专检并补齐对应车况可比证据，不可拿甲、乙级成交单硬凑。</p>
          </div>`;
        }

        const peerPrices = d.peers.map(id => ds.sales[id].price).sort((a, b) => a - b);
        const baseFormula = d.base !== null
          ? `${peerPrices.map(fmtInt).join("、")} → ${peerPrices.length % 2 === 0
              ? `(${fmtInt(peerPrices[peerPrices.length / 2 - 1])} + ${fmtInt(peerPrices[peerPrices.length / 2])}) ÷ 2`
              : "居中项"}`
          : "丙级或同款同级不足两车，不出数";
        const nearFormula = d.near !== null
          ? `(${d.close.map(r => fmtInt(r.price)).join(" + ")}) ÷ 2 · ${d.close.map(r => `${r.id}差${fmtInt(r.dist)}`).join("、")}`
          : d.reason;

        const gradeSwitchNote = carId === "T1" && store.t1Grade === "乙"
          ? `<p class="nb-grade-note"><strong>改级对照：</strong>仅将 T1 首检由甲改为乙，同组换为 H5（差 1,000 公里，84,000 元）与 H6（差 7,000 公里，80,000 元），近邻参考值由 99,000 元变为 <strong>82,000 元</strong>（基准亦为 82,000 元）。这一万七千元差额混合了不同样本的里程、交易条件与车况，不能当作局部补漆必损一万七的证据；若首检有争议，应先复检而非取两档平均。</p>`
          : "";

        resultHtml = `<div class="nb-result">
          ${slipsOrRefuse}
          <div class="nb-calc">
            <div class="nb-calc-col${d.base === null ? " is-refuse" : ""}">
              <span class="nb-calc-k">第一支笔 · ${d.valid ? `${car.grade}级` : ""}基准中位数（${d.peers.length} 车）</span>
              <b>${d.base !== null ? `${fmtInt(d.base)} 元` : "拒估"}</b>
              <small>${baseFormula}</small>
            </div>
            <div class="nb-calc-col ${d.near !== null ? "is-near" : "is-refuse"}">
              <span class="nb-calc-k">第二支笔 · 窗内前两辆近邻均值</span>
              <b>${d.near !== null ? `${fmtInt(d.near)} 元` : "拒估"}</b>
              <small>${nearFormula}</small>
            </div>
          </div>
          ${gradeSwitchNote}
        </div>`;
      }

      lab.innerHTML = `
        <header class="nb-head">
          <h3 class="nb-title">早会可比车里程尺 · 先判再核</h3>
          <span class="nb-source">四月三十日封库 · 原始表 appraisal/cars.csv、sales.csv（合成数据）</span>
        </header>
        <p class="nb-lead">选一辆五月入库首检卡，先顺着里程尺和原始登记明细挑出 2 张可比成交单（或判断拒估原因），再点「核对本车证据」。未核对前不显示前两辆与估值。</p>
        <div class="nb-cars" role="group" aria-label="选择五月首检卡">${carBtns}</div>
        <div class="nb-target">
          <div class="nb-target-info">
            <div class="nb-target-main"><b>${car.id}</b><span class="nb-nowrap">${fmtDate(car.date)}入库</span> · ${car.grade}级 · <span class="nb-nowrap">${fmtInt(car.km)} 公里</span> · <span class="nb-nowrap">初挂 ${fmtInt(car.list)} 元</span></div>
            <p class="nb-target-sub">${extraNote}</p>
          </div>
          ${t1Switch}
        </div>
        <div class="nb-ruler-wrap">
          <div class="nb-ruler-cap">
            <span><strong>里程尺（3.9万–7.7万公里）</strong>：青绿带为 ${car.id} 正负 10,000 公里窗（${fmtInt(Math.max(0, winLow))}–${fmtInt(winHigh)} 公里）</span>
            <span>尺上仅留编号，具体数值与日期见下方逐行明细</span>
          </div>
          <div class="nb-ruler" role="img" aria-label="${car.id} 在 ${fmtInt(car.km)} 公里处的正负 10,000 公里里程尺与 H1 至 H7 位置">
            <div class="nb-band${winLow < KM_MIN ? " is-clip-l" : ""}${winHigh > KM_MAX ? " is-clip-r" : ""}" style="left:${bandL.toFixed(2)}%;width:${Math.max(0, bandR - bandL).toFixed(2)}%"></div>
            <div class="nb-axis"></div>
            ${ticksHtml}
            <div class="nb-target-pin" style="left:${kmPct(car.km).toFixed(2)}%"><span class="nb-target-tag">${car.id}</span></div>
            ${pinsHtml}
          </div>
          <div class="nb-legend">
            <span class="nb-leg-item"><i class="nb-sw nb-sw-a"></i>上轨圆标：甲级已成交</span>
            <span class="nb-leg-item"><i class="nb-sw nb-sw-b"></i>中轨方标：乙级已成交</span>
            <span class="nb-leg-item"><i class="nb-sw nb-sw-un"></i>轴下虚框：封库时仅挂牌未成交</span>
            <span class="nb-leg-item"><i class="nb-sw nb-sw-pick"></i>${j.checked ? "青绿实标：核对入选前两辆" : "青绿实标：你已点选的候选"}</span>
          </div>
        </div>
        <div class="nb-ev-head">
          <h4>四月三十日封库前原始登记明细（点左侧按钮取样）</h4>
          <span>共 8 条历史登记（含 1 条同车重登、1 辆未成交）</span>
        </div>
        <div class="nb-ev-list" role="group" aria-label="封库前原始登记记录">${evRowsHtml}</div>
        <div class="nb-judge">
          <p class="nb-judge-title">你的判断（可随时改判，按证据核对）：</p>
          <div class="nb-mode-row" role="group" aria-label="选择本车判断类型">
            <button type="button" class="nb-mode-btn" data-mode="pick" aria-pressed="${j.mode === "pick"}">可出数：从上方挑 2 张成交单</button>
            <button type="button" class="nb-mode-btn" data-mode="refuse-window" aria-pressed="${j.mode === "refuse-window"}">拒估：里程窗内不足两车</button>
            <button type="button" class="nb-mode-btn" data-mode="refuse-special" aria-pressed="${j.mode === "refuse-special"}">拒估：需专检或资料不全</button>
          </div>
          <div class="nb-action-row">
            <div class="nb-summary-txt">${pickSummary}</div>
            <button type="button" class="nb-btn-ghost" data-act="clear">清空重判</button>
            <button type="button" class="nb-btn-primary" data-act="verify">核对本车证据</button>
          </div>
          ${feedbackHtml}
        </div>
        ${resultHtml}
      `;
      restoreFocus(lab, focusSel);
    }

    function evaluateJudgment(j, d, entries) {
      const wantIds = d.close.map(r => r.id).sort();
      if (d.reasonCode === "ok") {
        if (j.mode !== "pick") {
          return {
            ok: false,
            msgs: [
              `你选择了拒估，但 ${d.car.id}（${d.car.grade}级、${fmtInt(d.car.km)} 公里）在封库前同组窗内能凑齐 2 张有效成交单：${d.close.map(r => `${r.id}（差 ${fmtInt(r.dist)} 公里）`).join("、")}。`,
              "可以切回「可出数」重新勾选并核对，下方已按原始凭证展开两张成交单供对照。"
            ]
          };
        }
        const pickedEntries = j.picked.map(u => entries.find(e => e.uid === u)).filter(Boolean);
        const pickedUniqueIds = pickedEntries.filter(e => !e.isDuplicate).map(e => e.id).sort();
        const exact = pickedEntries.length === 2 && pickedUniqueIds.length === 2 &&
          pickedUniqueIds[0] === wantIds[0] && pickedUniqueIds[1] === wantIds[1];
        if (exact) {
          return {
            ok: true,
            msgs: [`核对一致：${d.close.map(r => `${r.id}（差 ${fmtInt(r.dist)} 公里，实收 ${fmtInt(r.price)} 元）`).join("、")} 均为四月底封库前的同级有效成交。下方展开两张成交单与基准/近邻算式。`]
          };
        }
        const reasons = pickedEntries.map(e => {
          const v = classifyEntryForTarget(e, d);
          return v.ok ? `${e.id} 入选正确（${v.tag}）。` : `${e.id}${e.isDuplicate ? "（重登）" : ""} 不合条件：${v.why}`;
        });
        reasons.push(`按规则应入选：${d.close.map(r => `${r.id}（差 ${fmtInt(r.dist)} 公里）`).join("、")}。你可以改选上方记录再核对。`);
        return { ok: false, msgs: reasons };
      }

      // 应拒估的车辆（T5 或 T7）
      const wantMode = d.reasonCode === "window" ? "refuse-window" : "refuse-special";
      if (j.mode === wantMode) {
        return {
          ok: true,
          msgs: [d.reasonCode === "window"
            ? `核对一致：${d.car.id} 属「里程窗内不足两车」。基准仍给出甲级中位数 ${fmtInt(d.base)} 元，近邻拒估。`
            : `核对一致：${d.car.id} 属「需专检或资料不全」（丙级结构疑点）。基准与近邻均拒估。`]
        };
      }
      if (j.mode === "pick") {
        const pickedEntries = j.picked.map(u => entries.find(e => e.uid === u)).filter(Boolean);
        const reasons = pickedEntries.map(e => `${e.id}${e.isDuplicate ? "（重登）" : ""}：${classifyEntryForTarget(e, d).why}`);
        reasons.push(d.reasonCode === "window"
          ? `结论：${d.car.id} 窗内不足两车，应选「拒估：里程窗内不足两车」。可改判再核。`
          : `结论：${d.car.id} 为丙级结构疑点车，应选「拒估：需专检或资料不全」。可改判再核。`);
        return { ok: false, msgs: reasons };
      }
      return {
        ok: false,
        msgs: [
          `你判断了拒估，但拒估原因不同：${d.car.id} 是「${d.reason}」。`,
          d.reasonCode === "window"
            ? "T5 检测为甲级，并非结构专检问题，而是 75,000 公里距最近甲车 H4 也差 15,000 公里（超窗），故基准仍出数、近邻拒估。可改判再核。"
            : "T7 里程 42,000 公里并不稀缺，真正原因是丙级结构疑点，两法均须拒估并转专检。可改判再核。"
        ]
      };
    }

    lab.addEventListener("click", ev => {
      const btn = ev.target.closest("button");
      if (!btn) return;

      if (btn.dataset.car) {
        store.carId = btn.dataset.car;
        focusedUid = null;
        render();
        return;
      }
      if (btn.dataset.t1grade) {
        store.t1Grade = btn.dataset.t1grade;
        focusedUid = null;
        render();
        return;
      }
      const carId = store.carId || "T1";
      const jKey = carId === "T1" ? `T1-${store.t1Grade}` : carId;
      const j = getJudgment(jKey);

      if (btn.dataset.pin) {
        focusedUid = btn.dataset.pin;
        // 点尺上编号也同步切换勾选，方便手指直接取样
        j.mode = "pick";
        j.notice = "";
        const idx = j.picked.indexOf(btn.dataset.pin);
        if (idx >= 0) j.picked.splice(idx, 1);
        else {
          if (j.picked.length >= 2) j.picked.shift();
          j.picked.push(btn.dataset.pin);
        }
        render();
        return;
      }
      if (btn.dataset.pick) {
        focusedUid = btn.dataset.pick;
        j.mode = "pick";
        j.notice = "";
        const idx = j.picked.indexOf(btn.dataset.pick);
        if (idx >= 0) j.picked.splice(idx, 1);
        else {
          if (j.picked.length >= 2) j.picked.shift();
          j.picked.push(btn.dataset.pick);
        }
        render();
        return;
      }
      if (btn.dataset.mode) {
        j.mode = btn.dataset.mode;
        j.notice = "";
        render();
        return;
      }
      if (btn.dataset.act === "clear") {
        j.mode = "pick";
        j.picked = [];
        j.checked = false;
        j.notice = "";
        focusedUid = null;
        render();
        return;
      }
      if (btn.dataset.act === "verify") {
        if (j.mode === "pick" && j.picked.length !== 2) {
          j.notice = `请先在上方明细中勾选恰好 2 条记录（当前已选 ${j.picked.length} 条），或改选对应的拒估原因后再核对。`;
          render();
          return;
        }
        j.notice = "";
        j.checked = true;
        render();
      }
    });

    render();
  }

  // ===== 区块二：月底口径对照与变式重算实验 =====
  function buildVariantLab(anchor, store) {
    const lab = document.createElement("section");
    lab.className = "nb-lab nb-lab-variant";
    lab.setAttribute("aria-label", "第26章月底口径对照与变式重算实验");
    anchor.after(lab);

    const DEFAULTS = { radius: 10000, k: 2, dropId: "", varT1Eth: false, varT3Low: false };
    store.exp = Object.assign({}, DEFAULTS, store.exp || {});

    function isDefault() {
      const e = store.exp;
      return e.radius === 10000 && e.k === 2 && !e.dropId && !e.varT1Eth && !e.varT3Low;
    }

    function render() {
      const focusSel = captureFocus(lab);
      const e = store.exp;
      const ds = prepareDataset({
        radius: e.radius,
        k: e.k,
        dropId: e.dropId,
        t1Grade: e.varT1Eth ? "乙" : "甲",
        t3Sale: e.varT3Low ? 89000 : null
      });
      const sb = ds.stats.base;
      const sn = ds.stats.near;
      const mod = !isDefault();

      const changes = [];
      if (e.radius !== 10000) changes.push(`里程窗 ±${fmtInt(e.radius)} 公里`);
      if (e.k !== 2) changes.push(`只留最近 ${e.k} 辆`);
      if (e.dropId) changes.push(`剔除 ${e.dropId}`);
      if (e.varT1Eth) changes.push("T1 首检改乙");
      if (e.varT3Low) changes.push("T3 实售假设改为 89,000 元");

      const statusText = mod
        ? `当前为变式重算：${changes.join(" · ")}（未改动原始文件，可随时还原）`
        : "当前为原书默认规则：正负 10,000 公里 · 窗内 2 辆 · 保留封库全部 6 辆成交";

      // 比例尺最大值统一取两种口径的最大误差，0 起点不截断
      const maxErr = Math.max(4500, sb.mae || 0, sn.mae || 0, sb.commonMae || 0, sn.commonMae || 0);
      const w = v => v === null ? 0 : Math.max(2, (v / maxErr) * 100);

      const covPass = sn.covered.length * 4 >= ds.total * 3; // >= 3/4 (6/8)
      const errPass = sn.commonMae !== null && sb.commonMae !== null && sn.commonMae < sb.commonMae;
      const diffCommon = (sn.commonMae !== null && sb.commonMae !== null) ? (sn.commonMae - sb.commonMae) : null;

      let decisionTitle, decisionSub, decisionFail = false;
      if (!covPass) {
        decisionTitle = "未过试用线 · 保留基准";
        decisionSub = `近邻覆盖 ${sn.covered.length}/${ds.total}（${fmtPct(sn.covRate)}），低于四分之三（6/8）门槛。`;
        decisionFail = true;
      } else if (sn.common.length === 0) {
        decisionTitle = "无共同可评车 · 暂不切换";
        decisionSub = "两法没有同时出数且已售的车，无法比较误差。";
        decisionFail = true;
      } else if (errPass) {
        decisionTitle = "账面满足试用条件（仍须核对边界）";
        decisionSub = `覆盖 ${sn.covered.length}/${ds.total} 达线，共同 ${sn.common.length} 车近邻比基准少错 ${fmtMoney(sb.commonMae - sn.commonMae)} 元。`;
      } else {
        decisionTitle = "保留基准 · 近邻只附可比车清单";
        decisionSub = diffCommon === 0
          ? `覆盖 ${sn.covered.length}/${ds.total} 达线，但共同 ${sn.common.length} 车误差与基准打平（未严格更小）。`
          : `覆盖 ${sn.covered.length}/${ds.total} 达线，但共同 ${sn.common.length} 车近邻反而多错 ${fmtMoney(diffCommon)} 元。`;
        decisionFail = true;
      }

      // 各自可评 vs 共同可评的说明
      const sameSet = sb.scored.join(",") === sn.scored.join(",");
      const scopeANote = sameSet
        ? `当前两法已售可评车集相同（${sb.scored.join("、")}），未售 ${ds.unsold.length} 车（${ds.unsold.join("、")}）误差留空不填 0。`
        : `注意口径错位：基准评了 ${sb.scored.length} 车（含被近邻拒估的 ${sb.scored.filter(x => !sn.scored.includes(x)).join("、")}），近邻只评 ${sn.scored.length} 车。不能直接拿这一栏拍板！`;

      // 适用边界提示
      const boundaryNotes = [];
      if (ds.detail.T5.near !== null) {
        const t5Close = ds.detail.T5.close.map(r => `${r.id}（${fmtInt(ds.cars[r.id].km)}公里，差${fmtInt(r.dist)}）`).join("与");
        boundaryNotes.push(`<strong>适用边界示例 · 单边外推：</strong>放宽条件后，T5（75,000 公里）拉入了 ${t5Close}。参考车全部落在 T5 左侧，库里没有七万公里以上的实收样本；即便共同误差账面下降，也只是单辆车碰巧接近，不能把远距外推当成高里程估价可靠的证据。`);
      }
      // 几项可以叠着改。下面的话都拿「其余条件不变、只还原这一项」的结果作对照。
      const without = patch => prepareDataset(Object.assign({}, ds.opts, patch));
      if (e.k === 1) {
        const near2 = without({ k: 2 }).stats.near;
        const from = near2.commonMae, to = sn.commonMae;
        const errText = from === null || to === null ? ""
          : from === to ? `共同误差仍是 ${fmtMoney(to)} 元；`
          : near2.common.join() !== sn.common.join() ? `共同误差由 ${fmtMoney(from)} 元（${near2.common.length} 车）变为 ${fmtMoney(to)} 元（${sn.common.length} 车），两次比的车不同；`
          : `共同误差由 ${fmtMoney(from)} 元${to > from ? "恶化" : "降"}为 ${fmtMoney(to)} 元；`;
        const ties = ds.cohort.map(c => ds.detail[c.id])
          .filter(d => d.near !== null && d.inWindow.length > 1 && d.inWindow[0].dist === d.inWindow[1].dist);
        const tieText = ties.length
          ? `${ties.map(d => `${d.car.id}（距 ${d.inWindow[0].id}、${d.inWindow[1].id} 同差 ${fmtInt(d.inWindow[0].dist)}）`).join("与 ")}只能按车号先后二选一，换成另一辆，估值会差 ${ties.map(d => fmtInt(Math.abs(d.inWindow[0].price - d.inWindow[1].price))).join("、")} 元。`
          : "一辆车的成交价，碰巧的成分太大。";
        boundaryNotes.push(`<strong>只留 1 辆的脆弱性：</strong>${errText}${tieText}`);
      }
      if (e.dropId) {
        const full = without({ dropId: "" });
        const refused = ds.cohort.map(c => c.id).filter(id => full.detail[id].near !== null && ds.detail[id].near === null);
        const was = full.stats.near.covered.length, now = sn.covered.length;
        const line = now >= 6 ? "仍达到" : was >= 6 ? "跌破" : "仍低于";
        boundaryNotes.push(`<strong>剔除 ${e.dropId} 后的连锁反应：</strong>甲级中位数变为 ${fmtMoney(ds.detail.T3.base)} 元${refused.length ? `，且 ${refused.join("、")} 因窗内不足 ${e.k} 辆转为拒估` : ""}，近邻覆盖${was === now ? "仍为" : `由 ${was}/8 降至`} ${now}/8，${line} 6/8 试用线。`);
      }
      if (e.varT3Low) {
        const passes = set => {
          const n = set.stats.near, b = set.stats.base;
          return n.covered.length * 4 >= set.total * 3 && n.commonMae !== null && n.commonMae < b.commonMae;
        };
        const flipped = passes(ds) !== passes(without({ t3Sale: null }));
        boundaryNotes.push(`<strong>小样本脆弱性：</strong>把 T3 一张凭证从 94,000 改作 89,000 元，${flipped ? `${sn.common.length} 车的结论就从保留基准翻成试用近邻；说明 ${sn.common.length} 辆已售样本不足以单独支撑长期规则切换，且` : "在当前这组条件下结论没有翻转。"}假设改数不得写回历史账。`);
      }
      if (!boundaryNotes.length) {
        boundaryNotes.push(`<strong>提示：</strong>试着点上方「±21,000 公里」「只留 1 辆」或「剔除 H1」，即可现场看到覆盖率、共同误差与单边外推边界如何联动变化。`);
      }

      // 8 车逐车表
      const rowsHtml = ds.cohort.map(c => {
        const d = ds.detail[c.id];
        const isCommon = sb.common.includes(c.id);
        const isUnsold = !d.sale;
        const closeTxt = d.near !== null
          ? d.close.map(r => `${r.id}（差${fmtInt(r.dist)}）`).join("、")
          : `<span class="nb-ref-txt">${d.reason}</span>`;
        const saleTxt = d.sale ? `${fmtInt(d.sale.price)} 元` : "未售（留空）";
        const bErrTxt = d.baseErr !== null ? `${fmtMoney(d.baseErr)}` : "—";
        const nErrTxt = d.nearErr !== null ? `${fmtMoney(d.nearErr)}` : "—";
        return `<tr class="${isCommon ? "is-common" : isUnsold ? "is-unsold" : ""}">
          <td><strong>${c.id}</strong></td>
          <td>${c.grade} · ${fmtInt(c.km)}</td>
          <td>${d.base !== null ? fmtInt(d.base) : "拒估"}</td>
          <td>${d.near !== null ? `<strong>${fmtInt(d.near)}</strong> · ` : ""}${closeTxt}</td>
          <td>${saleTxt}</td>
          <td>${bErrTxt}</td>
          <td>${nErrTxt}</td>
        </tr>`;
      }).join("");

      const optBtn = (group, val, label, active) =>
        `<button type="button" class="nb-opt" data-group="${group}" data-val="${val}" aria-pressed="${active}">${label}</button>`;

      lab.innerHTML = `
        <header class="nb-head">
          <h3 class="nb-title">月底口径对照与变式重算台</h3>
          <span class="nb-source">四笔五月实收 · 四车未售留空不填零 · 原始 CSV 实时复算</span>
        </header>
        <div class="nb-ctrl-grid">
          <div class="nb-ctrl-group">
            <div class="nb-ctrl-label">1 · 改变里程窗半径<span>原规则 ±10,000 公里</span></div>
            <div class="nb-opts" role="group" aria-label="选择里程窗半径">
              ${optBtn("radius", "4000", "±4,000（收紧）", e.radius === 4000)}
              ${optBtn("radius", "10000", "±10,000（默认）", e.radius === 10000)}
              ${optBtn("radius", "15000", "±15,000", e.radius === 15000)}
              ${optBtn("radius", "21000", "±21,000（拉入T5·外推边界）", e.radius === 21000)}
            </div>
          </div>
          <div class="nb-ctrl-group">
            <div class="nb-ctrl-label">2 · 改变窗内近邻辆数<span>原规则至少 2 辆</span></div>
            <div class="nb-opts" role="group" aria-label="选择近邻辆数">
              ${optBtn("k", "2", "留前 2 辆（默认）", e.k === 2)}
              ${optBtn("k", "1", "只留最近 1 辆", e.k === 1)}
            </div>
          </div>
          <div class="nb-ctrl-group">
            <div class="nb-ctrl-label">3 · 剔除一辆历史成交<span>模拟凭证延迟入账或缺档</span></div>
            <div class="nb-opts" role="group" aria-label="选择剔除的历史成交">
              ${optBtn("dropId", "", "不剔除（全 6 车）", e.dropId === "")}
              ${optBtn("dropId", "H1", "剔除 H1（晚入账）", e.dropId === "H1")}
              ${optBtn("dropId", "H2", "剔除 H2", e.dropId === "H2")}
              ${optBtn("dropId", "H3", "剔除 H3", e.dropId === "H3")}
              ${optBtn("dropId", "H4", "剔除 H4", e.dropId === "H4")}
            </div>
          </div>
          <div class="nb-ctrl-group">
            <div class="nb-ctrl-label">4 · 单车假设联动<span>对照正文改级与改凭证假设</span></div>
            <div class="nb-opts" role="group" aria-label="单车假设开关">
              ${optBtn("varT1Eth", "toggle", "T1 首检改乙", e.varT1Eth)}
              ${optBtn("varT3Low", "toggle", "假设 T3 实售改为 89,000 元", e.varT3Low)}
            </div>
          </div>
        </div>
        <div class="nb-ctrl-bar${mod ? " is-modified" : ""}">
          <div class="nb-ctrl-status" role="status">${statusText}</div>
          <button type="button" class="nb-btn-ghost" data-act="reset-exp"${mod ? "" : " disabled"}>还原默认规则</button>
        </div>

        <div class="nb-compare" aria-label="各自已售可评与共同可评误差对照">
          <div class="nb-scope">
            <div class="nb-scope-head"><h4>口径一 · 各自已售可评</h4><span>含各法所有出数且已售车</span></div>
            <div class="nb-bar-row">
              <div class="nb-bar-top"><span>基准（${sb.scored.length} 车：${sb.scored.join("、") || "无"}）</span><b>${sb.mae !== null ? fmtMoney(sb.mae) + " 元" : "—"}</b></div>
              <div class="nb-bar-track"><div class="nb-bar-fill" style="width:${w(sb.mae).toFixed(1)}%"></div></div>
              <div class="nb-bar-sub">${sb.errSum !== null ? `误差和 ${fmtMoney(sb.errSum)} ÷ ${sb.scored.length}` : "无已售可评车"}</div>
            </div>
            <div class="nb-bar-row">
              <div class="nb-bar-top"><span>近邻（${sn.scored.length} 车：${sn.scored.join("、") || "无"}）</span><b>${sn.mae !== null ? fmtMoney(sn.mae) + " 元" : "—"}</b></div>
              <div class="nb-bar-track"><div class="nb-bar-fill is-near" style="width:${w(sn.mae).toFixed(1)}%"></div></div>
              <div class="nb-bar-sub">${sn.errSum !== null ? `误差和 ${fmtMoney(sn.errSum)} ÷ ${sn.scored.length}` : "无已售可评车"}</div>
            </div>
            <p class="nb-scope-note">${scopeANote}</p>
          </div>
          <div class="nb-scope">
            <div class="nb-scope-head"><h4>口径二 · 共同可评（拍板口径）</h4><span>只取两法均出数且已售</span></div>
            <div class="nb-bar-row">
              <div class="nb-bar-top"><span>基准（${sb.common.length} 车：${sb.common.join("、") || "无"}）</span><b>${sb.commonMae !== null ? fmtMoney(sb.commonMae) + " 元" : "—"}</b></div>
              <div class="nb-bar-track"><div class="nb-bar-fill" style="width:${w(sb.commonMae).toFixed(1)}%"></div></div>
              <div class="nb-bar-sub">${sb.commonErrSum !== null ? `误差和 ${fmtMoney(sb.commonErrSum)} ÷ ${sb.common.length}` : "无共同可评车"}</div>
            </div>
            <div class="nb-bar-row">
              <div class="nb-bar-top"><span>近邻（${sn.common.length} 车：${sn.common.join("、") || "无"}）</span><b>${sn.commonMae !== null ? fmtMoney(sn.commonMae) + " 元" : "—"}</b></div>
              <div class="nb-bar-track"><div class="nb-bar-fill ${errPass ? "is-near" : "is-worse"}" style="width:${w(sn.commonMae).toFixed(1)}%"></div></div>
              <div class="nb-bar-sub">${sn.commonErrSum !== null ? `误差和 ${fmtMoney(sn.commonErrSum)} ÷ ${sn.common.length}` : "无共同可评车"}</div>
            </div>
            <p class="nb-scope-note">未售 ${ds.unsold.length} 车（${ds.unsold.join("、")}）仍在库，误差栏统一留空、绝不填零。</p>
          </div>
        </div>

        <div class="nb-verdict-row">
          <div class="nb-cov-box${covPass ? "" : " is-fail"}">
            <span>覆盖率对照（试用门槛 ≥ 6/8 = 75.00%）</span>
            <b><span class="nb-nowrap">近邻 ${sn.covered.length}/${ds.total}（${fmtPct(sn.covRate)}）</span><span class="nb-nowrap">基准 ${sb.covered.length}/${ds.total}（${fmtPct(sb.covRate)}）</span></b>
            <small>${covPass ? "近邻覆盖达到四分之三线。" : "近邻覆盖跌破四分之三线，直接不通过试用条件。"}</small>
          </div>
          <div class="nb-cov-box${decisionFail ? " is-fail" : ""}">
            <span>月底签注结论（未取整精确值比较）</span>
            <b>${decisionTitle}</b>
            <small>${decisionSub}</small>
          </div>
        </div>

        <div class="nb-boundary">${boundaryNotes.map(n => `<p>${n}</p>`).join("")}</div>

        <div class="nb-tbl-wrap" tabindex="0">
          <p class="nb-tbl-hint">宽表可左右滑动核对 8 辆五月车 →</p>
          <table class="nb-tbl">
            <thead>
              <tr><th>车号</th><th>检测·公里</th><th>基准元</th><th>近邻元与入选／拒估原因</th><th>五月实收</th><th>基准误差</th><th>近邻误差</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <p class="nb-lab-foot">跨月与去重备忘：H7（4月20日首登，5月1日实收 110,000 元）归四月入库批次，既不补进四月封库也不占五月名额；重登记录 H1（4月1日挂 103,000 元）与 T2（5月27日挂 86,000 元）均按首日建档去重。青绿底色行表示计入当前共同可评的车辆。</p>
      `;
      restoreFocus(lab, focusSel);
    }

    lab.addEventListener("click", ev => {
      const btn = ev.target.closest("button");
      if (!btn) return;
      if (btn.dataset.act === "reset-exp") {
        store.exp = Object.assign({}, DEFAULTS);
        render();
        return;
      }
      const g = btn.dataset.group;
      const v = btn.dataset.val;
      if (!g) return;
      if (g === "radius" || g === "k") {
        store.exp[g] = Number(v);
      } else if (g === "dropId") {
        store.exp.dropId = v;
      } else if (g === "varT1Eth" || g === "varT3Low") {
        store.exp[g] = !store.exp[g];
      }
      render();
    });

    render();
  }

  window.BookNeighbors = {
    mount(article, state) {
      if (!article || article.dataset.page !== "ch26") return;
      if (!state.neighbors || typeof state.neighbors !== "object") {
        state.neighbors = { carId: "T1", t1Grade: "甲", judgments: {}, exp: null };
      }
      const store = state.neighbors;
      if (!store.judgments || typeof store.judgments !== "object") store.judgments = {};

      // 挂载点 1：插在「## 两支笔怎么填」末尾（紧贴「## 月底再开这张收款单」之前），确保先判再核不提前露五月收款
      const headings = Array.from(article.querySelectorAll("h2"));
      const mayReceiptHeading = headings.find(h => h.textContent.includes("月底再开这张收款单"));
      if (mayReceiptHeading && mayReceiptHeading.previousElementSibling) {
        buildRulerLab(mayReceiptHeading.previousElementSibling, store);
      }

      // 挂载点 2：插在新增章节「## 改尺子、只留一辆或少一辆近邻会怎样」的折叠答案之后（紧贴「## 再签一次」之前）
      const variantHeading = headings.find(h => h.textContent.includes("改尺子"));
      const resignHeading = headings.find(h => h.textContent.includes("再签一次"));
      if (variantHeading && resignHeading && resignHeading.previousElementSibling) {
        buildVariantLab(resignHeading.previousElementSibling, store);
      }
    }
  };
})();
