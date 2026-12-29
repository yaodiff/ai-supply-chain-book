;(function () {
  "use strict";

  const BOX = 8;
  const TRIPS = 4;

  function gcd(a, b) {
    let x = Math.abs(a), y = Math.abs(b);
    while (y) { const t = x % y; x = y; y = t; }
    return x || 1;
  }

  function nums(text) {
    return (text || "").match(/\d+/g)?.map(Number) || [];
  }

  // 直接从第 32 章题面表解析老城与新城九点已核信息，避免硬编码答案。
  function parseChapterTable(article) {
    const table = article.querySelector("table");
    if (!table) return null;
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    if (rows.length < 7) return null;
    const readCol = (colIdx) => {
      const aNeed = nums(rows[0].cells[colIdx]?.textContent)[0];
      const [bStock, bNeed] = nums(rows[1].cells[colIdx]?.textContent);
      const [cStock, cNeed] = nums(rows[2].cells[colIdx]?.textContent);
      const [price, cost] = nums(rows[3].cells[colIdx]?.textContent);
      const [bFee, cFee] = nums(rows[4].cells[colIdx]?.textContent);
      const bOn = nums(rows[5].cells[colIdx]?.textContent)[0];
      const cOn = nums(rows[6].cells[colIdx]?.textContent)[0];
      const vals = [aNeed, bStock, bNeed, cStock, cNeed, price, cost, bFee, cFee, bOn, cOn];
      if (vals.some(v => !Number.isSafeInteger(v) || v < 0)) return null;
      if (bStock < BOX || cStock < BOX || bOn > TRIPS || cOn > TRIPS) return null;
      return { aNeed, bStock, bNeed, cStock, cNeed, price, cost, bFee, cFee, bOn, cOn };
    };
    const oldCity = readCol(1);
    const newCity = readCol(2);
    if (!oldCity || !newCity) return null;
    return { oldCity, newCity };
  }

  function fmtInt(v) {
    if (v > 0) return "+" + v;
    if (v < 0) return "\u2212" + (-v);
    return "0";
  }

  function fmtQuarter(q) {
    const sign = q > 0 ? "+" : q < 0 ? "\u2212" : "";
    const abs = Math.abs(q) / TRIPS;
    return sign + abs.toFixed(2);
  }

  function breakEven(L, M, N, fee) {
    const num = fee + M * N;
    const den = L * N;
    if (den <= 0 || num > den) {
      return { reachable: false, text: "准时亦亏（无解）" };
    }
    if (num === den) {
      return { reachable: false, text: "100% 准时仅打平（不发）" };
    }
    const g = gcd(num, den);
    const pct = (100 * num / den).toFixed(1);
    return { reachable: true, num: num / g, den: den / g, pct, text: `需 > ${num / g}/${den / g}（${pct}%）` };
  }

  function evaluateRoute(p, key) {
    const N = p.price - p.cost;
    const L = Math.min(p.aNeed, BOX);
    const isB = key === "B";
    const stock = isB ? p.bStock : p.cStock;
    const need = isB ? p.bNeed : p.cNeed;
    const fee = isB ? p.bFee : p.cFee;
    const onTrips = isB ? p.bOn : p.cOn;
    const remain = stock - BOX;
    const M = Math.min(stock, need) - Math.min(remain, need);
    const onTime = (L - M) * N - fee;
    const late = (-M) * N - fee;
    const weightedQ = (onTrips * L - TRIPS * M) * N - TRIPS * fee;
    const be = breakEven(L, M, N, fee);
    const status = weightedQ > 0 ? "可选" : weightedQ === 0 ? "打平不发" : "不发";
    return {
      key,
      name: isB ? "派乙店一箱" : "派丙店一箱",
      store: isB ? "乙" : "丙",
      stock,
      need,
      remain,
      fee,
      onTrips,
      L,
      M,
      N,
      onTime,
      late,
      weightedQ,
      be,
      status
    };
  }

  function evaluateAll(p) {
    const B = evaluateRoute(p, "B");
    const C = evaluateRoute(p, "C");
    const none = {
      key: "none",
      name: "今日不派车",
      store: "无",
      L: 0,
      M: 0,
      N: p.price - p.cost,
      fee: 0,
      onTime: 0,
      late: 0,
      weightedQ: 0,
      status: "基准"
    };
    const candidates = [B, C].filter(r => r.weightedQ > 0);
    let best = none;
    let tieNote = "";
    if (candidates.length === 1) {
      best = candidates[0];
    } else if (candidates.length === 2) {
      if (B.weightedQ > C.weightedQ) best = B;
      else if (C.weightedQ > B.weightedQ) best = C;
      else {
        // 两正收益同分：选调出后余货更多门店
        best = C.remain > B.remain ? C : B;
        tieNote = `乙、丙同为 ${fmtQuarter(best.weightedQ)} 元，按规则选发后余货更多的${best.store}店（剩 ${best.remain} 件）。`;
      }
    } else if (B.weightedQ === 0 || C.weightedQ === 0) {
      const zeroStores = [B, C].filter(r => r.weightedQ === 0).map(r => r.store + "线").join("、");
      tieNote = `${zeroStores}与不派车打平（0.00 元），按规则优先不派车。`;
    }
    return { B, C, none, best, tieNote };
  }

  function describeDiff(base, curr) {
    const items = [];
    if (curr.aNeed !== base.aNeed) items.push(`甲需求 ${base.aNeed} → ${curr.aNeed} 件`);
    if (curr.bNeed !== base.bNeed) items.push(`乙需求 ${base.bNeed} → ${curr.bNeed} 件`);
    if (curr.bOn !== base.bOn) items.push(`乙准时 ${base.bOn}/4 → ${curr.bOn}/4`);
    if (curr.bFee !== base.bFee) items.push(`乙车费 ${base.bFee} → ${curr.bFee} 元`);
    if (curr.cFee !== base.cFee) items.push(`丙车费 ${base.cFee} → ${curr.cFee} 元`);
    if (curr.cOn !== base.cOn) items.push(`丙准时 ${base.cOn}/4 → ${curr.cOn}/4`);
    return items;
  }

  function barStyle(val, maxAbs) {
    const pct = Math.min(50, Math.abs(val) / maxAbs * 50);
    if (val >= 0) return `left:50%;width:${pct.toFixed(2)}%`;
    return `left:${(50 - pct).toFixed(2)}%;width:${pct.toFixed(2)}%`;
  }

  function mountDispatchLab(article, state, parsed) {
    const blankLink = article.querySelector('a[data-file="migration/forms/32-blank.csv"]')?.closest("p");
    if (!blankLink) return null;

    const { oldCity, newCity } = parsed;
    const oldEval = evaluateAll(oldCity);

    if (!state.cityParams || typeof state.cityParams !== "object") {
      state.cityParams = { ...newCity };
    }
    if (typeof state.cityPick !== "string") state.cityPick = "";
    if (typeof state.citySigned !== "boolean") state.citySigned = false;
    if (typeof state.cityContractOpen !== "boolean") state.cityContractOpen = false;

    const lab = document.createElement("section");
    lab.className = "city-lab";
    lab.id = "city-dispatch-lab";
    lab.setAttribute("aria-label", "两城调拨单与新城签字练习");
    blankLink.after(lab);

    let alertMsg = "";

    const PRESETS = [
      { id: "base", label: "还原新城初始", patch: { ...newCity } },
      { id: "b8", label: "乙预订增至 8 件（反转）", patch: { ...newCity, bNeed: 8 } },
      { id: "b2", label: "乙准时降至 2/4（反转）", patch: { ...newCity, bOn: 2 } },
      { id: "q1", label: "乙 7 件 + 3/4 准（第 1 题）", patch: { ...newCity, bNeed: 7, bOn: 3 } },
      { id: "q2", label: "丙车费降至 7 元（第 2 题）", patch: { ...newCity, cFee: 7 } },
      { id: "tie", label: "乙车费 18 元（打平不发）", patch: { ...newCity, bFee: 18 } }
    ];

    const STEPPERS = [
      { key: "aNeed", label: "甲高峰需求", min: 1, max: 8, unit: " 件" },
      { key: "bNeed", label: "乙高峰需求", min: 5, max: 10, unit: " 件" },
      { key: "bOn", label: "乙近期准时", min: 0, max: 4, unit: "/4 趟" },
      { key: "bFee", label: "乙线车费", min: 0, max: 30, unit: " 元" },
      { key: "cFee", label: "丙线车费", min: 0, max: 30, unit: " 元" },
      { key: "cOn", label: "丙近期准时", min: 0, max: 4, unit: "/4 趟" }
    ];

    function matchPreset(p) {
      const hit = PRESETS.find(pr =>
        pr.patch.aNeed === p.aNeed &&
        pr.patch.bNeed === p.bNeed &&
        pr.patch.bOn === p.bOn &&
        pr.patch.bFee === p.bFee &&
        pr.patch.cFee === p.cFee &&
        pr.patch.cOn === p.cOn
      );
      return hit ? hit.id : "";
    }

    function renderStage(p, ev) {
      const pick = state.cityPick;
      const signed = state.citySigned;
      const bRemain = p.bStock - BOX;
      const cRemain = p.cStock - BOX;

      // 签前只显示物理发后留存与近期记录，严禁泄露损益或推荐结论。
      const bLineSub = signed
        ? `<span class="city-nowrap">发后剩 ${bRemain} 件</span><span class="city-nowrap">少卖 ${ev.B.M} 件</span><span class="city-nowrap">费 ${p.bFee} 元</span><span class="city-nowrap">近 ${TRIPS} 趟 ${p.bOn} 准</span>`
        : `<span class="city-nowrap">现货 ${p.bStock} 件</span><span class="city-nowrap">预计需 ${p.bNeed} 件</span><span class="city-nowrap">发 1 箱剩 ${bRemain} 件</span>`;
      const cLineSub = signed
        ? `<span class="city-nowrap">发后剩 ${cRemain} 件</span><span class="city-nowrap">少卖 ${ev.C.M} 件</span><span class="city-nowrap">费 ${p.cFee} 元</span><span class="city-nowrap">近 ${TRIPS} 趟 ${p.cOn} 准</span>`
        : `<span class="city-nowrap">现货 ${p.cStock} 件</span><span class="city-nowrap">预计需 ${p.cNeed} 件</span><span class="city-nowrap">发 1 箱剩 ${cRemain} 件</span>`;

      const transitTitle = pick === "B"
        ? `乙 → 甲 · 车费 ${p.bFee} 元`
        : pick === "C"
          ? `丙 → 甲 · 车费 ${p.cFee} 元`
          : pick === "none"
            ? "今日不派车 · 车费 0 元"
            : "单趟整箱 · 晚到不退";

      const transitLineStroke = pick === "none" ? "var(--ink-3)" : "var(--teal)";
      const transitDash = pick === "none" ? ' stroke-dasharray="4 4"' : "";

      const aSub = pick === "none"
        ? `不调货：甲维持现货 0 件，高峰缺 ${p.aNeed} 件`
        : signed
          ? `准时到 8 件最多增售 ${ev.B.L} 件（余 ${BOX - ev.B.L} 件按进价 ${p.cost} 元计值）；晚到增售 0 件`
          : `高峰前无在途；若准时收到 1 箱（8 件），多余件数闭店按进价 ${p.cost} 元计值`;

      return `
        <div class="city-stage">
          <div class="city-stage-head">
            <span class="city-stage-title">新城九点收发路线（只跑一趟 · 整箱 ${BOX} 件）</span>
            <span class="city-stage-note">售价 ${p.price} 元 · 进价 ${p.cost} 元 · 单件贡献 ${p.price - p.cost} 元</span>
          </div>
          <div class="city-route-grid">
            <div class="city-end is-send">
              <div class="city-end-kicker">发货候选（仅选其一或不派）</div>
              <div class="city-store-lines">
                <div class="city-store-line${pick === "B" ? " is-active" : ""}">
                  <div class="city-store-top"><b>乙店</b><span>费 ${p.bFee} 元 · 近 ${TRIPS} 趟 ${p.bOn} 准</span></div>
                  <div class="city-store-sub">${bLineSub}</div>
                  <div class="city-crates" aria-hidden="true">
                    <span class="city-crate${pick === "B" ? " is-ship" : ""}">发 1 箱（${BOX}）</span>
                    <span class="city-crate">留 ${bRemain} 件</span>
                  </div>
                </div>
                <div class="city-store-line${pick === "C" ? " is-active" : ""}">
                  <div class="city-store-top"><b>丙店</b><span>费 ${p.cFee} 元 · 近 ${TRIPS} 趟 ${p.cOn} 准</span></div>
                  <div class="city-store-sub">${cLineSub}</div>
                  <div class="city-crates" aria-hidden="true">
                    <span class="city-crate${pick === "C" ? " is-ship" : ""}">发 1 箱（${BOX}）</span>
                    <span class="city-crate">留 ${cRemain} 件</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="city-transit">
              <strong>${transitTitle}</strong>
              <svg class="city-transit-svg" viewBox="0 0 136 32" aria-hidden="true">
                <line x1="8" y1="16" x2="118" y2="16" stroke="${transitLineStroke}" stroke-width="2.5"${transitDash}/>
                <polygon points="116,10 128,16 116,22" fill="${transitLineStroke}"/>
              </svg>
              <div class="city-transit-meta">
                <span>1 箱 = ${BOX} 件不可拆</span>
                <span>无二次派车 · 无晚到罚</span>
              </div>
            </div>
            <div class="city-end is-recv">
              <div class="city-end-kicker">收货店（高峰前空架）</div>
              <div class="city-store-lines">
                <div class="city-store-line is-recv-box">
                  <div class="city-store-top"><b>甲店</b><span>现货 0 / 预计需 ${p.aNeed} 件</span></div>
                  <div class="city-store-sub">${aSub}</div>
                  <div class="city-crates" aria-hidden="true">
                    <span class="city-crate is-short">缺 ${p.aNeed} 件</span>
                    ${pick === "B" || pick === "C" ? `<span class="city-crate is-arrive">拟到 ${BOX} 件</span>` : ""}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>`;
    }

    function renderReveal(p, ev) {
      const pick = state.cityPick;
      const baseEv = evaluateAll(newCity);
      const diffs = describeDiff(newCity, p);
      const pickedObj = pick === "B" ? ev.B : pick === "C" ? ev.C : ev.none;
      const matched = pickedObj.key === ev.best.key;

      let verdictMain = "";
      let verdictSub = "";
      if (pick === "B") {
        verdictMain = `你签了派乙店一箱：按近 ${TRIPS} 趟 ${p.bOn} 准测算为 ${fmtQuarter(ev.B.weightedQ)} 元（准时 ${fmtInt(ev.B.onTime)} 元 / 晚到 ${fmtInt(ev.B.late)} 元）。`;
      } else if (pick === "C") {
        verdictMain = `你签了派丙店一箱：准时 ${fmtInt(ev.C.onTime)} 元、晚到 ${fmtInt(ev.C.late)} 元，按近 ${TRIPS} 趟 ${p.cOn} 准测算为 ${fmtQuarter(ev.C.weightedQ)} 元。`;
      } else {
        verdictMain = `你签了今日不派车：基准 0.00 元，保住车费，甲缺 ${p.aNeed} 件未补。`;
      }

      if (ev.best.key === "none") {
        verdictSub = `当前条件下，乙线测算 ${fmtQuarter(ev.B.weightedQ)} 元、丙线测算 ${fmtQuarter(ev.C.weightedQ)} 元，全网最优为不派车（0.00 元）。${ev.tieNote}`;
      } else {
        const other = ev.best.key === "B" ? ev.C : ev.B;
        const policyDiff = ev.best.weightedQ - other.weightedQ;
        verdictSub = `当前条件下，全网最高为${ev.best.name}（${fmtQuarter(ev.best.weightedQ)} 元），相比${other.name}（${fmtQuarter(other.weightedQ)} 元）多 ${(policyDiff / TRIPS).toFixed(2)} 元。${ev.tieNote}`;
      }

      let flipBanner = "";
      if (diffs.length) {
        const flipped = ev.best.key !== baseEv.best.key;
        const flipWord = flipped
          ? `结论已反转：由新城初始的「${baseEv.best.name}」改为「${ev.best.name}」`
          : `结论未反转（仍以「${ev.best.name}」最高），各线数字见下方`;
        flipBanner = `<div class="city-flip-banner">相对新城初始已改动：${diffs.join("、")} · ${flipWord}</div>`;
      }

      // 同尺正负条数据（稿 B 表达）
      const barItems = [
        { label: `派乙（准时）`, val: ev.B.onTime, text: `${fmtInt(ev.B.onTime)} 元`, primary: false },
        { label: `派乙（${p.bOn}/${TRIPS} 测算）`, val: ev.B.weightedQ / TRIPS, text: `${fmtQuarter(ev.B.weightedQ)} 元`, primary: true },
        { label: `派乙（晚到）`, val: ev.B.late, text: `${fmtInt(ev.B.late)} 元`, primary: false },
        { label: `派丙（准时）`, val: ev.C.onTime, text: `${fmtInt(ev.C.onTime)} 元`, primary: false },
        { label: `派丙（${p.cOn}/${TRIPS} 测算）`, val: ev.C.weightedQ / TRIPS, text: `${fmtQuarter(ev.C.weightedQ)} 元`, primary: true },
        { label: `派丙（晚到）`, val: ev.C.late, text: `${fmtInt(ev.C.late)} 元`, primary: false }
      ];
      const maxAbs = Math.max(25, ...barItems.map(b => Math.ceil(Math.abs(b.val) / 5) * 5));

      const barsHtml = barItems.map(item => {
        const cls = item.val > 0 ? "is-pos" : item.val < 0 ? "is-neg" : "";
        const valCls = item.val > 0 ? "pos" : item.val < 0 ? "neg" : "";
        return `
          <div class="city-bar-row${item.primary ? " is-primary" : ""}">
            <span class="city-bar-label">${item.label}</span>
            <div class="city-bar-track" aria-hidden="true">
              <span class="city-bar-zero"></span>
              ${item.val !== 0 ? `<span class="city-bar-fill ${cls}${item.primary ? "" : " is-muted"}" style="${barStyle(item.val, maxAbs)}"></span>` : ""}
            </div>
            <span class="city-bar-val ${valCls}">${item.text}</span>
          </div>`;
      }).join("");

      const routeCards = [ev.B, ev.C, ev.none].map(r => {
        const isBest = r.key === ev.best.key;
        const isPicked = r.key === pick;
        const totalCls = r.weightedQ > 0 ? "pos" : r.weightedQ < 0 ? "neg" : "";
        const tagCls = isBest ? "is-win" : r.key !== "none" && r.weightedQ <= 0 ? "is-no" : "";
        const tags = [
          isPicked ? "你签的" : "",
          isBest ? (r.key === "none" ? "当前应停发" : "当前最优 · 可选") : r.status
        ].filter(Boolean).join(" · ");

        if (r.key === "none") {
          return `
            <div class="city-route-item${isBest ? " is-best" : ""}${isPicked ? " is-picked" : ""}" data-route="none">
              <div class="city-route-top">
                <div class="city-route-name"><b>${r.name}</b><span class="city-route-tag ${tagCls}">${tags}</span></div>
                <strong class="city-route-total">0.00 元</strong>
              </div>
              <div class="city-route-kv">
                <div class="city-kv-cell"><span>收货甲增售</span><strong>0 件（缺 ${p.aNeed} 件）</strong></div>
                <div class="city-kv-cell"><span>发货少卖 / 车费</span><strong>0 件 / 0 元</strong></div>
                <div class="city-kv-cell"><span>打平比较规则</span><strong>严格大于 0 元才发车</strong></div>
              </div>
            </div>`;
        }
        return `
          <div class="city-route-item${isBest ? " is-best" : ""}${isPicked ? " is-picked" : ""}" data-route="${r.key}">
            <div class="city-route-top">
              <div class="city-route-name"><b>${r.name}</b><span class="city-route-tag ${tagCls}">${tags}</span></div>
              <strong class="city-route-total ${totalCls}">${fmtQuarter(r.weightedQ)} 元</strong>
            </div>
            <div class="city-route-kv">
              <div class="city-kv-cell"><span>收货甲准时增售</span><strong class="pos">+${r.L} 件（+${r.L * r.N} 元）</strong></div>
              <div class="city-kv-cell"><span>发货少卖（晚到不退）</span><strong class="${r.M > 0 ? "neg" : ""}">${r.M > 0 ? "\u2212" + r.M + " 件（\u2212" + (r.M * r.N) + " 元）" : "0 件（0 元）"}</strong></div>
              <div class="city-kv-cell"><span>整车运费（发车即付）</span><strong class="neg">\u2212${r.fee} 元</strong></div>
              <div class="city-kv-cell"><span>准时净增</span><strong class="${r.onTime > 0 ? "pos" : r.onTime < 0 ? "neg" : ""}">${fmtInt(r.onTime)} 元</strong></div>
              <div class="city-kv-cell"><span>晚到净增</span><strong class="${r.late > 0 ? "pos" : r.late < 0 ? "neg" : ""}">${fmtInt(r.late)} 元</strong></div>
              <div class="city-kv-cell"><span>打平准时门槛</span><strong>${r.be.text}</strong></div>
            </div>
          </div>`;
      }).join("");

      const activePreset = matchPreset(p);
      const presetsHtml = PRESETS.map(pr =>
        `<button type="button" class="city-preset" data-preset="${pr.id}" aria-pressed="${String(activePreset === pr.id)}">${pr.label}</button>`
      ).join("");

      const steppersHtml = STEPPERS.map(st => {
        const val = p[st.key];
        return `
          <div class="city-step-item">
            <span class="city-step-label">${st.label}</span>
            <div class="city-step-ctrl">
              <button type="button" class="city-step-btn" data-step="${st.key}" data-dir="-1" aria-label="${st.label}减 1"${val <= st.min ? " disabled" : ""}>\u2212</button>
              <span class="city-step-val">${val}${st.unit}</span>
              <button type="button" class="city-step-btn" data-step="${st.key}" data-dir="1" aria-label="${st.label}加 1"${val >= st.max ? " disabled" : ""}>+</button>
            </div>
          </div>`;
      }).join("");

      return `
        <div class="city-reveal">
          <div class="city-verdict${matched ? "" : " is-warn"}" role="status" aria-live="polite">
            <p class="city-verdict-main">${verdictMain}</p>
            <p class="city-verdict-sub">${verdictSub}</p>
            ${flipBanner}
          </div>

          <div class="city-bars-box">
            <div class="city-subhead">
              <h4>同尺损益对照（相对不派车 0 元）</h4>
              <span>青绿为正净增，橘红为负净增；竖线为 0 元基准</span>
            </div>
            <div class="city-bars-axis" aria-hidden="true">
              <span>方案与情形</span>
              <div class="city-axis-scale"><span>\u2212${maxAbs} 元</span><span>0 元</span><span>+${maxAbs} 元</span></div>
              <span style="text-align:right">净增</span>
            </div>
            <div class="city-bars-list">${barsHtml}</div>
          </div>

          <div class="city-subhead">
            <h4>逐路线收发账目（单件贡献 ${p.price - p.cost} 元）</h4>
            <span>算式：(准时率 × 甲增售 − 发货少卖) × ${p.price - p.cost} − 车费</span>
          </div>
          <div class="city-routes-ledger">${routeCards}</div>

          <div class="city-bounds">
            <div>
              <strong>本算例假设（须核实）</strong>
              需求按当前所填件数兑现；闭店余货与晚到货均按进价 ${p.cost} 元/件计值；整箱 ${BOX} 件不可拆；发车即付整车费且无晚到罚款；无二次派车。
            </div>
            <div>
              <strong>能确认的范围与未知边界</strong>
              可核实的是九点现货、进售价、司机报价与过去 ${TRIPS} 趟记录；最近 ${TRIPS} 趟准时次数只是历史频率压力测算，<em>不能当作未来真实准时概率</em>。
            </div>
          </div>

          <div class="city-whatif">
            <div class="city-subhead">
              <h4>只改一项再签（测试打平与反转）</h4>
              <span>改完可直接在上方改选方案再签，或一键还原</span>
            </div>
            <div class="city-presets" role="group" aria-label="快捷改动情景">${presetsHtml}</div>
            <div class="city-steppers">${steppersHtml}</div>
            <div class="city-diff-bar">
              <span>${diffs.length ? `<strong>当前已改：</strong>${diffs.join("、")}` : "<strong>当前为新城初始题面</strong>（可改任一项核验反转或打平）"}</span>
              ${diffs.length ? `<button type="button" class="city-secondary-btn" data-reset-city>还原新城初始</button>` : ""}
            </div>
          </div>

          <div class="city-contract-bar">
            <button type="button" class="city-toggle-btn" data-toggle-contract aria-expanded="${String(state.cityContractOpen)}" aria-controls="city-contracts-panel">
              ${state.cityContractOpen ? "收起三份合同对照（第 32 章 · 第 07 章 · C01 首日）▴" : "展开三份合同对照（第 32 章 · 第 07 章 · C01 首日）▾"}
            </button>
            <button type="button" class="city-link-btn" data-go="ch07">去第 07 章核对老城原单</button>
          </div>
          <div id="city-contracts-panel" class="city-contracts-panel"${state.cityContractOpen ? "" : " hidden"}>
            <div class="city-contract-card is-current">
              <h5>本章 · 新城合同</h5>
              <p>售 10 / 进 7 元，贡献 <strong>3 元/件</strong>。</p>
              <p>车费：乙 10 元、丙 17 元；<strong>无晚到罚款</strong>。</p>
              <p>余货按进价 7 元计值；近 4 趟频率仅作压力测算。</p>
            </div>
            <div class="city-contract-card">
              <h5>第 07 章 · 老城合同</h5>
              <p>售 10 / 进 6 元，贡献 <strong>4 元/件</strong>。</p>
              <p>车费：乙 22 元、丙 26 元；<strong>无晚到罚款</strong>。</p>
              <p>余货按进价 6 元计值；加练设准时率 p（丙打平 81.25%）。</p>
            </div>
            <div class="city-contract-card">
              <h5>十店试签 C01 第 1 天</h5>
              <p>晨间估分按毛利 <strong>4 元/件</strong>；清算余货 3 元/件。</p>
              <p>发车费固定 12 元，<strong>晚到另收 6 元</strong>。</p>
              <p>首日无记录，先验按 4 准 1 晚（80%）起算，勿与历史频率混淆。</p>
            </div>
          </div>
        </div>`;
    }

    function render() {
      const p = state.cityParams;
      const ev = evaluateAll(p);
      const pick = state.cityPick;
      const signed = state.citySigned;
      const signBtnLabel = signed ? "按当前选择重新签单" : "签下新城这一单";

      lab.innerHTML = `
        <div class="city-head">
          <h3>两城调拨单 · 新城先签再查</h3>
          <span class="city-source">合成练习 · 1 箱 = ${BOX} 件 · 勿把历史频率当真实概率</span>
        </div>
        <div class="city-old-clue">
          <p><strong>保留老城线索（售 ${oldCity.price} / 进 ${oldCity.cost}，贡献 ${oldCity.price - oldCity.cost} 元/件）：</strong>乙线费 ${oldCity.bFee} 元（${oldCity.bOn}/${TRIPS} 准${signed ? `，少卖 ${oldEval.B.M} 件）净增 <strong class="neg">${fmtInt(oldEval.B.onTime)} 元</strong>` : "）"}；丙线费 ${oldCity.cFee} 元（${oldCity.cOn}/${TRIPS} 准${signed ? `，少卖 ${oldEval.C.M} 件）净增 <strong class="pos">${fmtInt(oldEval.C.onTime)} 元</strong>` : "）"}。${signed ? "" : "两条线的净增先自己算，签单后再核对。"}</p>
          <button type="button" class="city-link-btn" data-go="ch07">回看第 07 章</button>
        </div>
        ${renderStage(p, ev)}
        <fieldset class="city-pick-field">
          <legend>${signed ? "已签可改选 · 换个条件或换条路线再签" : "第一步 · 先做决定（选乙、丙或不派，签后再揭晓损益）"}</legend>
          <div class="city-choices">
            <label class="city-opt">
              <input type="radio" name="city-route-pick" value="B"${pick === "B" ? " checked" : ""}>
              <b>派乙店一箱</b>
              <span><i class="city-nowrap" style="font-style:normal">车费 ${p.bFee} 元</i><i class="city-nowrap" style="font-style:normal">发后剩 ${p.bStock - BOX} 件</i><i class="city-nowrap" style="font-style:normal">近 ${TRIPS} 趟 ${p.bOn} 准</i></span>
            </label>
            <label class="city-opt">
              <input type="radio" name="city-route-pick" value="C"${pick === "C" ? " checked" : ""}>
              <b>派丙店一箱</b>
              <span><i class="city-nowrap" style="font-style:normal">车费 ${p.cFee} 元</i><i class="city-nowrap" style="font-style:normal">发后剩 ${p.cStock - BOX} 件</i><i class="city-nowrap" style="font-style:normal">近 ${TRIPS} 趟 ${p.cOn} 准</i></span>
            </label>
            <label class="city-opt">
              <input type="radio" name="city-route-pick" value="none"${pick === "none" ? " checked" : ""}>
              <b>今日不派车</b>
              <span><i class="city-nowrap" style="font-style:normal">车费 0 元</i><i class="city-nowrap" style="font-style:normal">保留两店现货</i><i class="city-nowrap" style="font-style:normal">基准 0 元</i></span>
            </label>
          </div>
        </fieldset>
        <div class="city-actions">
          <button type="button" class="city-sign-btn" data-sign-city>${signBtnLabel}</button>
          ${signed ? `<button type="button" class="city-secondary-btn" data-clear-sign>收起揭晓并重签</button>` : `<span class="city-hint">未签前只显示九点现货、车费与历史记录，不提前揭晓盈亏与结论。</span>`}
        </div>
        ${alertMsg ? `<div class="city-alert" role="alert">${alertMsg}</div>` : ""}
        ${signed ? renderReveal(p, ev) : ""}
      `;
    }

    lab.addEventListener("change", (e) => {
      if (e.target.name === "city-route-pick") {
        state.cityPick = e.target.value;
        alertMsg = "";
        render();
        lab.querySelector(`input[name="city-route-pick"][value="${state.cityPick}"]`)?.focus();
      }
    });

    lab.addEventListener("click", (e) => {
      const signBtn = e.target.closest("[data-sign-city]");
      if (signBtn) {
        if (!state.cityPick) {
          alertMsg = "请先在上方三项中选定派乙、派丙或不派车，再签下这一单。";
          render();
          lab.querySelector('input[name="city-route-pick"]')?.focus();
          return;
        }
        alertMsg = "";
        state.citySigned = true;
        render();
        lab.querySelector(".city-verdict")?.scrollIntoView({ block: "nearest" });
        return;
      }

      const clearBtn = e.target.closest("[data-clear-sign]");
      if (clearBtn) {
        state.citySigned = false;
        state.cityPick = "";
        state.cityParams = { ...newCity };
        alertMsg = "";
        render();
        return;
      }

      const resetBtn = e.target.closest("[data-reset-city]");
      if (resetBtn) {
        state.cityParams = { ...newCity };
        render();
        return;
      }

      const presetBtn = e.target.closest("[data-preset]");
      if (presetBtn) {
        const hit = PRESETS.find(pr => pr.id === presetBtn.dataset.preset);
        if (hit) {
          state.cityParams = { ...hit.patch };
          render();
          lab.querySelector(`[data-preset="${hit.id}"]`)?.focus();
        }
        return;
      }

      const stepBtn = e.target.closest("[data-step]");
      if (stepBtn) {
        const key = stepBtn.dataset.step;
        const dir = Number(stepBtn.dataset.dir);
        const def = STEPPERS.find(s => s.key === key);
        if (def) {
          const next = Math.max(def.min, Math.min(def.max, state.cityParams[key] + dir));
          state.cityParams = { ...state.cityParams, [key]: next };
          render();
          lab.querySelector(`[data-step="${key}"][data-dir="${dir}"]`)?.focus();
        }
        return;
      }

      const toggleContract = e.target.closest("[data-toggle-contract]");
      if (toggleContract) {
        state.cityContractOpen = !state.cityContractOpen;
        render();
        lab.querySelector("[data-toggle-contract]")?.focus();
      }
    });

    render();

    return {
      applyFromRange(aNeed, bNeed, bOn) {
        state.cityParams = { ...newCity, aNeed, bNeed, bOn };
        if (!state.cityPick) state.cityPick = "B";
        state.citySigned = true;
        alertMsg = "";
        render();
        lab.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  }

  function mountRangeLab(article, state, parsed, dispatchApi) {
    const rangeLink = article.querySelector('a[data-file="migration/forms/32-range-blank.csv"]')?.closest("p");
    if (!rangeLink) return;
    const { newCity } = parsed;
    const N = newCity.price - newCity.cost;
    const fee = newCity.bFee;

    if (!state.cityRange || typeof state.cityRange !== "object") {
      state.cityRange = { aMin: 4, aMax: 7, bMin: 5, bMax: 7, onTrips: 3, opened: false };
    }

    const panel = document.createElement("section");
    panel.className = "city-range-lab";
    panel.setAttribute("aria-label", "新城乙线需求区间与派车门槛验算");
    rangeLink.after(panel);

    function opts(lo, hi, cur) {
      let out = "";
      for (let v = lo; v <= hi; v++) {
        out += `<option value="${v}"${v === cur ? " selected" : ""}>${v} 件</option>`;
      }
      return out;
    }

    function render() {
      const r = state.cityRange;
      if (r.aMin > r.aMax) r.aMax = r.aMin;
      if (r.bMin > r.bMax) r.bMax = r.bMin;

      const aVals = [];
      for (let a = r.aMin; a <= r.aMax; a++) aVals.push(a);
      const bVals = [];
      for (let b = r.bMin; b <= r.bMax; b++) bVals.push(b);

      let matrixHtml = "";
      if (r.opened) {
        const cols = `grid-template-columns:84px repeat(${aVals.length},minmax(0,1fr))`;
        let rowsHtml = `<div class="city-matrix-row city-matrix-row-head" style="${cols}">
          <div class="city-matrix-head">乙 \\ 甲</div>
          ${aVals.map(a => `<div class="city-matrix-head">甲 ${a} 件</div>`).join("")}
        </div>`;

        let passCount = 0;
        let totalCount = 0;
        let onTimeFailCount = 0;

        for (const b of bVals) {
          const M = Math.min(newCity.bStock, b) - Math.min(newCity.bStock - BOX, b);
          rowsHtml += `<div class="city-matrix-row city-matrix-row-body" style="${cols}">`;
          rowsHtml += `<div class="city-matrix-head">乙 ${b} 件（少卖 ${M} 件）</div>`;
          for (const a of aVals) {
            totalCount++;
            const L = Math.min(a, BOX);
            const onTime = (L - M) * N - fee;
            const wQ = (r.onTrips * L - TRIPS * M) * N - TRIPS * fee;
            const be = breakEven(L, M, N, fee);
            let cls = "is-fail";
            let verdict = "× 准时亦亏";
            if (wQ > 0) {
              cls = "is-pass";
              verdict = "✓ 过线";
              passCount++;
            } else if (onTime > 0) {
              cls = "is-edge";
              verdict = `△ 需>${be.pct}%`;
            } else {
              onTimeFailCount++;
            }
            rowsHtml += `<div class="city-matrix-cell ${cls}">
              <span class="city-matrix-coltag">甲 ${a} 件</span>
              <b>${fmtQuarter(wQ)} 元</b>
              <small><span class="city-nowrap">准时 ${fmtInt(onTime)} 元</span><span class="city-nowrap">${verdict}</span></small>
            </div>`;
          }
          rowsHtml += `</div>`;
        }

        // 中点与最坏角对比
        const midA = (r.aMin + r.aMax) / 2;
        const midB = (r.bMin + r.bMax) / 2;
        const midM = Math.max(0, midB - (newCity.bStock - BOX));
        const midW = ((r.onTrips / TRIPS) * Math.min(midA, BOX) - midM) * N - fee;

        const worstM = Math.max(0, r.bMax - (newCity.bStock - BOX));
        const worstL = Math.min(r.aMin, BOX);
        const worstOn = (worstL - worstM) * N - fee;
        const worstW = (r.onTrips * worstL - TRIPS * worstM) * N - TRIPS * fee;
        const worstBe = breakEven(worstL, worstM, N, fee);

        const bestM = Math.max(0, r.bMin - (newCity.bStock - BOX));
        const bestL = Math.min(r.aMax, BOX);
        const bestW = (r.onTrips * bestL - TRIPS * bestM) * N - TRIPS * fee;

        const trapNote = midW > 0 && worstW <= 0
          ? `若把区间中点（甲 ${midA}、乙 ${midB}）直接代入，按 ${r.onTrips}/${TRIPS} 测算看似为 ${midW > 0 ? "+" : "\u2212"}${Math.abs(midW).toFixed(2)} 元；但最坏角（甲 ${r.aMin}、乙 ${r.bMax}）按同样频率为 ${fmtQuarter(worstW)} 元（准时 ${fmtInt(worstOn)} 元），会误把风险区当成稳赚。`
          : `区间内 ${passCount}/${totalCount} 个组合在 ${r.onTrips}/${TRIPS} 压力下过线；最坏角（甲 ${r.aMin}、乙 ${r.bMax}）准时 ${fmtInt(worstOn)} 元、测算 ${fmtQuarter(worstW)} 元，最好角（甲 ${r.aMax}、乙 ${r.bMin}）测算 ${fmtQuarter(bestW)} 元。`;

        matrixHtml = `
          <div class="city-range-matrix" role="region" aria-label="区间组合逐格核算结果">${rowsHtml}</div>
          <div class="city-range-summary" role="status" aria-live="polite">
            <p><strong>过线情况：</strong>共 ${totalCount} 格中，${passCount} 格在 ${r.onTrips}/${TRIPS} 压力下严格大于 0；${onTimeFailCount} 格即使 100% 准时仍亏（需满足净增售 L − M ≥ 4 件）。最坏角打平门槛：${worstBe.text}。</p>
            <p>${trapNote}</p>
          </div>
          <div class="city-actions" style="margin-top:10px">
            <button type="button" class="city-secondary-btn" data-send-worst>把最坏角（甲 ${r.aMin}、乙 ${r.bMax}、${r.onTrips}/4 准）带回上方调拨单</button>
            <button type="button" class="city-toggle-btn" data-range-hide>先收起验算矩阵</button>
          </div>`;
      }

      panel.innerHTML = `
        <div class="city-head">
          <h3>动手验算 · 需求区间怎样抬高派车门槛</h3>
          <span class="city-source">新城乙线 · 车费 ${fee} 元 · 贡献 ${N} 元/件 · 先手算再展开核对</span>
        </div>
        <div class="city-range-controls">
          <fieldset class="city-range-group">
            <legend>甲高峰需求区间</legend>
            <div class="city-range-pair">
              <select aria-label="甲需求下界" data-rkey="aMin">${opts(3, 6, r.aMin)}</select>
              <span>至</span>
              <select aria-label="甲需求上界" data-rkey="aMax">${opts(4, 8, r.aMax)}</select>
            </div>
          </fieldset>
          <fieldset class="city-range-group">
            <legend>乙高峰需求区间</legend>
            <div class="city-range-pair">
              <select aria-label="乙需求下界" data-rkey="bMin">${opts(5, 7, r.bMin)}</select>
              <span>至</span>
              <select aria-label="乙需求上界" data-rkey="bMax">${opts(5, 8, r.bMax)}</select>
            </div>
          </fieldset>
          <div class="city-range-group">
            <label for="city-range-ontime">压力测算准时频率（非真实概率）</label>
            <select id="city-range-ontime" data-rkey="onTrips">
              <option value="4"${r.onTrips === 4 ? " selected" : ""}>4/4 准（100% 准时）</option>
              <option value="3"${r.onTrips === 3 ? " selected" : ""}>3/4 准（75% 压力测算）</option>
              <option value="2"${r.onTrips === 2 ? " selected" : ""}>2/4 准（50% 压力测算）</option>
            </select>
          </div>
        </div>
        ${r.opened ? matrixHtml : `
          <div class="city-actions">
            <button type="button" class="city-sign-btn" data-range-open>按此区间核算门槛矩阵</button>
            <span class="city-hint">默认折叠结果，先在纸上算完再点开逐格核对。</span>
          </div>`}
      `;
    }

    panel.addEventListener("change", (e) => {
      const key = e.target.dataset.rkey;
      if (!key) return;
      const val = Number(e.target.value);
      state.cityRange[key] = val;
      if (key === "aMin" && state.cityRange.aMin > state.cityRange.aMax) state.cityRange.aMax = val;
      if (key === "aMax" && state.cityRange.aMax < state.cityRange.aMin) state.cityRange.aMin = val;
      if (key === "bMin" && state.cityRange.bMin > state.cityRange.bMax) state.cityRange.bMax = val;
      if (key === "bMax" && state.cityRange.bMax < state.cityRange.bMin) state.cityRange.bMin = val;
      render();
      panel.querySelector(`[data-rkey="${key}"]`)?.focus();
    });

    panel.addEventListener("click", (e) => {
      if (e.target.closest("[data-range-open]")) {
        state.cityRange.opened = true;
        render();
        return;
      }
      if (e.target.closest("[data-range-hide]")) {
        state.cityRange.opened = false;
        render();
        return;
      }
      if (e.target.closest("[data-send-worst]") && dispatchApi) {
        const r = state.cityRange;
        dispatchApi.applyFromRange(r.aMin, r.bMax, r.onTrips);
      }
    });

    render();
  }

  const BookCity = {
    mount(article, state) {
      if (!article || article.dataset.page !== "ch32") return;
      if (article.querySelector(".city-lab")) return;
      const parsed = parseChapterTable(article);
      if (!parsed) {
        const note = document.createElement("p");
        note.className = "aux-text";
        note.textContent = "未能从本章题面表读取完整九点输入，已暂停互动调拨单，请按正文表格手算。";
        article.querySelector("table")?.closest(".tab-wrap")?.after(note);
        return;
      }
      const api = mountDispatchLab(article, state, parsed);
      mountRangeLab(article, state, parsed, api);
    }
  };

  window.BookCity = BookCity;
  globalThis.BookCity = BookCity;
})();
