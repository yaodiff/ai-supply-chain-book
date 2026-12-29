;(function () {
  "use strict";

  const DATA = /*SHELF_DATA*/;
  const KEYS = ["A", "B", "C", "D", "E"];

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function gcd(a, b) {
    let x = Math.abs(a), y = Math.abs(b);
    while (y) { const t = x % y; x = y; y = t; }
    return x || 1;
  }

  function fmtFrac(num, den) {
    const g = gcd(num, den);
    const n = num / g, d = den / g;
    return d === 1 ? String(n) : `${n}/${d}`;
  }

  function fmtSigned(n, unit) {
    const u = unit ? " " + unit : "";
    if (n > 0) return "+" + n + u;
    if (n < 0) return "\u2212" + (-n) + u;
    return "0" + u;
  }

  function parseNonNegInt(raw) {
    const cleaned = String(raw ?? "").replace(/[\s,，]/g, "");
    if (!/^\d+$/.test(cleaned)) return null;
    const val = Number(cleaned);
    return Number.isSafeInteger(val) ? val : null;
  }

  function normalizeCode(items) {
    const set = new Set(Array.isArray(items) ? items : String(items || "").split(""));
    return KEYS.filter(k => set.has(k)).join("");
  }

  function getForecast(cfg) {
    const hist = cfg.history;
    return KEYS.map((_, idx) => {
      let total = 0;
      for (const row of hist) total += row[idx];
      return Math.floor(total / hist.length);
    });
  }

  function evalCombo(cfg, rawCode, demandRow, opts) {
    const o = opts || {};
    const switchMode = o.switchMode || "none";
    const bToAWilling = o.bToAWilling ?? null;
    const aToBWilling = o.aToBWilling ?? null;
    const orderedKeys = Array.isArray(rawCode)
      ? rawCode.filter(k => KEYS.includes(k))
      : String(rawCode || "").split("").filter(k => KEYS.includes(k));
    const uniqueOrder = [];
    for (const k of orderedKeys) {
      if (!uniqueOrder.includes(k)) uniqueOrder.push(k);
    }
    const code = normalizeCode(uniqueOrder);
    const set = new Set(uniqueOrder);
    const pack = cfg.packSize;
    const demand = {};
    let totalDemand = 0;
    KEYS.forEach((k, i) => {
      demand[k] = demandRow[i];
      totalDemand += demandRow[i];
    });

    let slots = 0;
    let cost = 0;
    for (const k of uniqueOrder) {
      slots += cfg.catalog[k].slots;
      cost += cfg.catalog[k].cost * pack;
    }
    const overSlots = Math.max(0, slots - cfg.slots);
    const overCost = Math.max(0, cost - cfg.budget);
    const feasible = overSlots === 0 && overCost === 0;
    let infeasibleReason = "";
    if (overSlots > 0 && overCost > 0) {
      infeasibleReason = `超 ${overSlots} 格且超 ${overCost} 元`;
    } else if (overCost > 0) {
      infeasibleReason = `合尺但超预算 ${overCost} 元`;
    } else if (overSlots > 0) {
      infeasibleReason = `超货架 ${overSlots} 格`;
    }

    const firstSales = {};
    let firstTotal = 0;
    for (const k of KEYS) {
      const sold = set.has(k) ? Math.min(pack, demand[k]) : 0;
      firstSales[k] = sold;
      firstTotal += sold;
    }

    let switchSrc = "";
    let switchDst = "";
    let willing = 0;
    let spare = 0;
    let moved = 0;
    if (switchMode === "half") {
      if (!set.has("B") && set.has("A")) {
        switchSrc = "B";
        switchDst = "A";
        willing = bToAWilling !== null ? bToAWilling : Math.floor(demand.B / 2);
        spare = pack - firstSales.A;
        moved = Math.min(willing, spare);
      } else if (!set.has("A") && set.has("B")) {
        switchSrc = "A";
        switchDst = "B";
        willing = aToBWilling !== null ? aToBWilling : Math.floor(demand.A / 2);
        spare = pack - firstSales.B;
        moved = Math.min(willing, spare);
      }
    }

    const sales = {};
    const returnsByItem = {};
    const lostByItem = {};
    let served = 0;
    let returns = 0;
    let revenue = 0;
    let refund = 0;
    let grossByUnit = 0;
    for (const k of KEYS) {
      const extra = k === switchDst ? moved : 0;
      sales[k] = firstSales[k] + extra;
      served += sales[k];
      const item = cfg.catalog[k];
      const ret = set.has(k) ? pack - sales[k] : 0;
      returnsByItem[k] = ret;
      returns += ret;
      revenue += sales[k] * item.price;
      refund += ret * item.cost;
      grossByUnit += sales[k] * (item.price - item.cost);
      if (k === switchSrc) {
        lostByItem[k] = demand[k] - moved;
      } else {
        lostByItem[k] = demand[k] - firstSales[k];
      }
    }

    const stockIn = uniqueOrder.length * pack;
    const lost = totalDemand - served;
    const grossByCash = revenue + refund - cost;
    const dstMargin = switchDst ? (cfg.catalog[switchDst].price - cfg.catalog[switchDst].cost) : 0;
    const doubleCountExtra = moved * dstMargin;
    const doubleCountGross = grossByUnit + doubleCountExtra;
    const doubleCountDstUnits = switchDst ? sales[switchDst] + moved : 0;

    return {
      code,
      displayCode: uniqueOrder.length ? uniqueOrder.join("") : "空架",
      canonicalLabel: code || "空架",
      keys: uniqueOrder,
      count: uniqueOrder.length,
      slots,
      cost,
      overSlots,
      overCost,
      feasible,
      infeasibleReason,
      demand,
      totalDemand,
      firstSales,
      firstTotal,
      switchSrc,
      switchDst,
      willing,
      spare,
      moved,
      sales,
      served,
      lost,
      lostByItem,
      stockIn,
      returns,
      returnsByItem,
      revenue,
      refund,
      gross: grossByUnit,
      grossByCash,
      dstMargin,
      doubleCountExtra,
      doubleCountGross,
      doubleCountDstUnits
    };
  }

  function greedyPlan(cfg, demandRow) {
    const pack = cfg.packSize;
    const rows = KEYS.map((k, idx) => {
      const item = cfg.catalog[k];
      const dem = demandRow[idx];
      const first = Math.min(pack, dem);
      const margin = item.price - item.cost;
      const num = first * margin;
      const den = item.slots;
      return {
        key: k,
        name: item.name,
        demand: dem,
        first,
        margin,
        gross: num,
        slots: den,
        cost: item.cost * pack,
        num,
        den,
        frac: fmtFrac(num, den)
      };
    });
    rows.sort((a, b) => {
      const diff = b.num * a.den - a.num * b.den;
      if (diff !== 0) return diff;
      return a.key.localeCompare(b.key);
    });

    const picked = [];
    let usedSlots = 0;
    let usedCost = 0;
    const steps = rows.map(r => {
      const nextSlots = usedSlots + r.slots;
      const nextCost = usedCost + r.cost;
      const ok = nextSlots <= cfg.slots && nextCost <= cfg.budget;
      let reason = "";
      if (ok) {
        picked.push(r.key);
        usedSlots = nextSlots;
        usedCost = nextCost;
        reason = `放入（累计 ${usedSlots} 格 / ${usedCost} 元）`;
      } else {
        const parts = [];
        if (nextSlots > cfg.slots) parts.push(`将达 ${nextSlots} 格`);
        if (nextCost > cfg.budget) parts.push(`将达 ${nextCost} 元`);
        reason = `跳过（${parts.join("、")}）`;
      }
      return { ...r, picked: ok, afterSlots: usedSlots, afterCost: usedCost, reason };
    });

    return {
      order: rows.map(r => r.key).join(""),
      picked,
      pickedCode: picked.join(""),
      slots: usedSlots,
      cost: usedCost,
      steps
    };
  }

  function rankCombos(cfg, demandRow, opts, minServed) {
    const threshold = minServed || 0;
    const all = [];
    for (let mask = 0; mask < 32; mask++) {
      const keys = [];
      for (let i = 0; i < 5; i++) {
        if (mask & (1 << i)) keys.push(KEYS[i]);
      }
      const ev = evalCombo(cfg, keys, demandRow, opts);
      ev.meetsMinServed = ev.feasible && ev.served >= threshold;
      all.push(ev);
    }

    const cmpCore = (a, b) => {
      if (b.gross !== a.gross) return b.gross - a.gross;
      if (a.cost !== b.cost) return a.cost - b.cost;
      return a.code.localeCompare(b.code);
    };

    const feasible = all.filter(x => x.feasible).sort(cmpCore);
    const infeasible = all.filter(x => !x.feasible).sort((a, b) => {
      if (a.overSlots !== b.overSlots) return a.overSlots - b.overSlots;
      if (a.overCost !== b.overCost) return a.overCost - b.overCost;
      return a.code.localeCompare(b.code);
    });

    // 标出可行组合里的同额并列和裁定理由
    const grossGroups = new Map();
    for (const row of feasible) {
      if (!grossGroups.has(row.gross)) grossGroups.set(row.gross, []);
      grossGroups.get(row.gross).push(row);
    }
    feasible.forEach((row, idx) => {
      row.rank = idx + 1;
      const peers = grossGroups.get(row.gross);
      if (peers.length > 1) {
        const pos = peers.indexOf(row);
        row.tieGroupSize = peers.length;
        row.tiePeers = peers.map(p => p.canonicalLabel);
        if (pos === 0) {
          const nextPeer = peers[1];
          row.tieNote = nextPeer.cost > row.cost
            ? `同为 ${row.gross} 元，占款 ${row.cost} 元少于 ${nextPeer.canonicalLabel}(${nextPeer.cost} 元) 排前`
            : `同为 ${row.gross} 元且同款，按字典序排 ${nextPeer.canonicalLabel} 前`;
        } else {
          const prevPeer = peers[pos - 1];
          row.tieNote = row.cost > prevPeer.cost
            ? `与 ${prevPeer.canonicalLabel} 同为 ${row.gross} 元，占款 ${row.cost} 元较多排后`
            : `与 ${prevPeer.canonicalLabel} 同额同款，按字典序排后`;
        }
      } else {
        row.tieGroupSize = 1;
        row.tiePeers = [];
        row.tieNote = "";
      }
    });

    const eligible = feasible.filter(x => x.meetsMinServed);
    return {
      all: [...feasible, ...infeasible],
      feasible,
      infeasible,
      eligible,
      best: eligible[0] || null,
      bestNoFloor: feasible[0] || null
    };
  }

  function defaultState() {
    return {
      scene: "none",
      draft: { none: [], half: [] },
      signed: { none: null, half: null },
      inspectCode: null,
      activeTab: "compare",
      filter32: "feasible",
      minServed: 0,
      minServedRaw: "0",
      bToA: 4,
      bToARaw: "4",
      actualE: 4,
      actualERaw: "4",
      errMsg: ""
    };
  }

  function sceneLabel(sc) {
    return sc === "half" ? "半数愿换情景" : "不转购情景";
  }

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch16") return;
    if (article.querySelector("#shelf-lab")) return;

    const anchor = [...article.querySelectorAll("h2")].find(
      h => h.textContent.trim() === "答案从那一格空隙开始"
    );
    if (!anchor) return;

    const cfg = DATA;
    const forecast = getForecast(cfg);
    const greedy = greedyPlan(cfg, forecast);
    const baseNoneRank = rankCombos(cfg, forecast, { switchMode: "none" }, 0);
    const baseHalfRank = rankCombos(cfg, forecast, { switchMode: "half" }, 0);
    const greedyNone = evalCombo(cfg, greedy.picked, forecast, { switchMode: "none" });
    const greedyHalf = evalCombo(cfg, greedy.picked, forecast, { switchMode: "half" });
    const bestNone = baseNoneRank.best;
    const bestHalf = baseHalfRank.best;

    if (!lessonState.shelf || typeof lessonState.shelf !== "object") {
      lessonState.shelf = defaultState();
    }
    const st = lessonState.shelf;
    if (!st.draft) st.draft = { none: [], half: [] };
    if (!st.signed) st.signed = { none: null, half: null };

    const section = document.createElement("section");
    section.className = "shf-lab";
    section.id = "shelf-lab";
    section.setAttribute("aria-label", "01 店第五期一米十格货架摆托与采购签单");
    anchor.before(section);

    let composing = false;

    function currentSigned() {
      return st.signed[st.scene];
    }

    function bothSigned() {
      return Boolean(st.signed.none && st.signed.half);
    }

    function renderRackHtml(ev, modeLabel, isPreview) {
      const totalSlots = cfg.slots;
      const slotsHead = Array.from({ length: totalSlots }, (_, i) =>
        `<span class="shf-slot-num">${i + 1}</span>`
      ).join("");

      const blocks = [];
      let placed = 0;
      const overflowKeys = [];
      for (const k of ev.keys) {
        const item = cfg.catalog[k];
        if (placed + item.slots <= totalSlots) {
          const isWarn = !ev.feasible;
          const narrowCls = item.slots <= 2 ? " is-narrow" : "";
          blocks.push(`
            <div class="shf-pallet${isWarn ? " is-warn" : " is-ok"}${narrowCls}" style="grid-column:span ${item.slots}" data-shf-pallet="${k}">
              <div class="shf-p-top">
                <b class="shf-p-code">${k}</b>
                <span class="shf-p-slots">${item.slots} 格</span>
              </div>
              <span class="shf-p-name">${escHtml(item.name)}</span>
              <span class="shf-p-cost">${item.cost * cfg.packSize} 元</span>
            </div>
          `);
          placed += item.slots;
        } else {
          overflowKeys.push(k);
        }
      }
      const emptyCount = Math.max(0, totalSlots - placed);
      if (emptyCount > 0 && overflowKeys.length === 0) {
        const emptyLabel = ev.count === 0
          ? "空架 · 点下方五款摆整托"
          : emptyCount === 1
            ? "空"
            : `空 ${emptyCount} 格`;
        blocks.push(`
          <div class="shf-empty-slot${emptyCount === 1 ? " is-one" : ""}" style="grid-column:span ${emptyCount}" aria-label="${ev.count === 0 ? "当前空架" : `留空 ${emptyCount} 格`}">
            <span>${emptyLabel}</span>
          </div>
        `);
      }

      const overflowHtml = overflowKeys.length
        ? `<div class="shf-overflow-bar" role="status">
            <strong>超出横杆边界 +${ev.overSlots} 格：</strong>
            <span>${overflowKeys.map(k => `${k} ${escHtml(cfg.catalog[k].name)}(${cfg.catalog[k].slots}格)`).join("、")} 放不下（单层横杆仅 10 格，整托不可拆）</span>
          </div>`
        : "";

      const statusText = !ev.feasible
        ? `不可签 · ${ev.infeasibleReason}`
        : ev.count === 0
          ? "空架 · 0 格 / 0 元"
          : `合尺合预算 · ${ev.slots}/${totalSlots} 格 · ${ev.cost}/${cfg.budget} 元`;

      const ariaText = `一米十格货架，${modeLabel}，已摆 ${ev.canonicalLabel}，占 ${ev.slots} 格，占款 ${ev.cost} 元，${ev.feasible ? "合规" : ev.infeasibleReason}。`;

      return `
        <div class="shf-rack-frame${ev.feasible ? "" : " is-over"}" role="region" aria-label="${escHtml(ariaText)}">
          <div class="shf-rack-head">
            <div class="shf-rack-title">
              <strong>一米十格货架</strong>
              <span class="shf-rack-sub">${escHtml(modeLabel)}</span>
            </div>
            <span class="shf-rack-badge${ev.feasible ? "" : " is-warn"}">${escHtml(statusText)}</span>
          </div>
          <div class="shf-ruler-row" aria-hidden="true">${slotsHead}</div>
          <div class="shf-beam">${blocks.join("")}</div>
          ${overflowHtml}
          <div class="shf-ruler-foot" aria-hidden="true">
            <span>0 cm</span>
            <span>整托 10 件 · 单层无后仓</span>
            <span>100 cm</span>
          </div>
          ${isPreview ? "" : ""}
        </div>
      `;
    }

    function renderMiniRack(ev, title, badgeText) {
      const blocks = [];
      let used = 0;
      for (const k of ev.keys) {
        const item = cfg.catalog[k];
        const narrowCls = item.slots <= 2 ? " is-narrow" : "";
        blocks.push(`
          <div class="shf-mini-pallet${narrowCls}" style="grid-column:span ${item.slots}">
            <b>${k}</b>
            <span>${escHtml(item.name)}</span>
          </div>
        `);
        used += item.slots;
      }
      if (used < cfg.slots) {
        const rem = cfg.slots - used;
        blocks.push(`<div class="shf-mini-empty" style="grid-column:span ${rem}" aria-label="留空 ${rem} 格"><span>${rem === 1 ? "空" : `空${rem}`}</span></div>`);
      }
      return `
        <div class="shf-mini-card">
          <div class="shf-mini-head">
            <strong>${escHtml(title)}</strong>
            <span class="shf-nowrap">${escHtml(badgeText)}</span>
          </div>
          <div class="shf-mini-beam">${blocks.join("")}</div>
          <div class="shf-mini-meta">
            <span>${ev.canonicalLabel} · ${ev.slots} 格 / ${ev.cost} 元</span>
            <span>服务 <b>${ev.served} 人</b>（首选 ${ev.firstTotal} ＋ 转购 ${ev.moved}）</span>
            <span>毛利 <b class="pos">${ev.gross} 元</b></span>
          </div>
        </div>
      `;
    }

    function renderSceneTabs() {
      const tabs = [
        { id: "none", title: "① 不转购情景", desc: "没摆的款顾客直接离开" },
        { id: "half", title: "② 半数愿换情景", desc: "A、B 仅上一款时，缺席款半数愿换" }
      ];
      return `
        <div class="shf-scene-tabs" role="tablist" aria-label="选择陈列情景">
          ${tabs.map(t => {
            const on = st.scene === t.id;
            const signed = st.signed[t.id];
            const stateTag = signed ? `已签 ${signed.canonicalLabel}` : "待摆托签单";
            return `
              <button type="button" role="tab" aria-selected="${on}" class="shf-scene-tab${on ? " is-on" : ""}" data-shf-scene="${t.id}">
                <span class="shf-scene-top"><b>${t.title}</b><em class="shf-scene-state${signed ? " is-done" : ""}">${escHtml(stateTag)}</em></span>
                <span class="shf-scene-desc">${t.desc}</span>
              </button>
            `;
          }).join("")}
        </div>
      `;
    }

    function renderUnsigned() {
      const draftKeys = st.draft[st.scene] || [];
      const ev = evalCombo(cfg, draftKeys, forecast, { switchMode: st.scene });
      const slotPct = Math.min(100, (ev.slots / cfg.slots) * 100);
      const costPct = Math.min(100, (ev.cost / cfg.budget) * 100);
      const overS = ev.overSlots > 0;
      const overC = ev.overCost > 0;

      const skuRows = KEYS.map((k, idx) => {
        const item = cfg.catalog[k];
        const picked = draftKeys.includes(k);
        const totalCost = item.cost * cfg.packSize;
        const unitMargin = item.price - item.cost;
        const errCls = picked && !ev.feasible ? " is-err" : picked ? " is-on" : "";
        return `
          <button type="button" class="shf-sku-row${errCls}" data-shf-toggle="${k}" aria-pressed="${picked}">
            <span class="shf-sku-chk" aria-hidden="true">${picked ? "✓" : ""}</span>
            <span class="shf-sku-info">
              <b>${k} ${escHtml(item.name)}</b>
              <small>进 ${item.cost} 售 ${item.price}（毛利 ${unitMargin} 元/件）· 预计 ${forecast[idx]} 件</small>
            </span>
            <span class="shf-sku-right">
              <b class="shf-nowrap">${totalCost} 元</b>
              <span class="shf-nowrap">${item.slots} 格</span>
            </span>
          </button>
        `;
      }).join("");

      const otherScene = st.scene === "half" ? "none" : "half";
      const otherSigned = st.signed[otherScene];
      let constraintAlert = "";
      if (!ev.feasible) {
        const detail = ev.code === "BDE"
          ? `BDE 尺子量着正好 ${ev.slots} 格，采购单却需 ${ev.cost} 元（超预算 ${ev.overCost} 元）。仓库只发整托不切分，当前不可签单，请撤下一托再签。`
          : `当前已摆 ${ev.canonicalLabel}（${ev.slots} 格 / ${ev.cost} 元）：${ev.infeasibleReason}。须同时满足不超 10 格且不超 100 元才可签单。`;
        constraintAlert = `<div class="shf-alert" role="alert">${escHtml(detail)}</div>`;
      } else if (ev.count === 0) {
        constraintAlert = `<div class="shf-note">当前为空架（0 格 / 0 元）。请点清单里的五款整托试摆，也可直接签空架体验结账。</div>`;
      } else {
        const nextHint = otherSigned
          ? `你已封存${sceneLabel(otherScene)}（${otherSigned.canonicalLabel}），签下本单后将同时揭晓两情景最优对照、排序与 32 组合全账。`
          : `签下后先核本单实际账目；待「${sceneLabel(otherScene)}」也封存后，再揭晓两情景最优对照与全部核账。`;
        constraintAlert = `<div class="shf-ok-bar">合规可签：已用 ${ev.slots} 格（余 ${cfg.slots - ev.slots} 格），占款 ${ev.cost} 元（余 ${cfg.budget - ev.cost} 元）。${escHtml(nextHint)}</div>`;
      }

      const sceneRule = st.scene === "half"
        ? "本情景规则：A、B 仅上一款时，缺席款首选人数的半数（向下取整）愿换在架款，实际成交受在架款余量限制。"
        : "本情景规则：没上架的商品顾客直接离开，不发生口味替代。";

      return `
        <div class="shf-head">
          <h3>01 店第五期一米货架摆托与采购单</h3>
          <span class="shf-source">合成样本 · assort/sample.json · 01 店</span>
        </div>
        ${renderSceneTabs()}
        <div class="shf-rack-tools">
          <span class="shf-rule-line">${escHtml(sceneRule)}</span>
          <div class="shf-quick-btns">
            <button type="button" class="shf-ghost-btn" data-shf-try-bde>试摆题面反例 BDE</button>
            <button type="button" class="shf-ghost-btn" data-shf-clear>清空货架</button>
          </div>
        </div>
        ${renderRackHtml(ev, `${sceneLabel(st.scene)} · 签前摆托`, false)}
        <div class="shf-po-grid">
          <div class="shf-po-card">
            <div class="shf-po-head">
              <h4>五款整托清单</h4>
              <span>点选上/下架 · 整托 10 件不拆</span>
            </div>
            <div class="shf-sku-list" role="group" aria-label="勾选要上架的整托商品">
              ${skuRows}
            </div>
          </div>
          <div class="shf-po-card">
            <div class="shf-po-head">
              <h4>第五期采购单</h4>
              <span>尺子与预算双约束核验</span>
            </div>
            <div class="shf-meter">
              <div class="shf-meter-head">
                <span>货架占格</span>
                <b class="${overS ? "neg" : "pos"} shf-nowrap">${ev.slots} / ${cfg.slots} 格（${overS ? `超 ${ev.overSlots} 格` : `余 ${cfg.slots - ev.slots} 格`}）</b>
              </div>
              <div class="shf-meter-track" aria-hidden="true">
                <span class="shf-meter-fill${overS ? " is-over" : ""}" style="width:${slotPct.toFixed(1)}%"></span>
              </div>
            </div>
            <div class="shf-meter">
              <div class="shf-meter-head">
                <span>采购占款</span>
                <b class="${overC ? "neg" : "pos"} shf-nowrap">${ev.cost} / ${cfg.budget} 元（${overC ? `超 ${ev.overCost} 元` : `余 ${cfg.budget - ev.cost} 元`}）</b>
              </div>
              <div class="shf-meter-track" aria-hidden="true">
                <span class="shf-meter-fill${overC ? " is-over" : ""}" style="width:${costPct.toFixed(1)}%"></span>
              </div>
            </div>
            <dl class="shf-po-summary">
              <div><dt>已选托数</dt><dd class="shf-nowrap">${ev.count} 托（共 ${ev.stockIn} 件）</dd></div>
              <div><dt>陈列方案</dt><dd class="shf-nowrap">${escHtml(ev.canonicalLabel)}</dd></div>
            </dl>
            ${constraintAlert}
            ${st.errMsg ? `<p class="shf-err-inline" role="alert">${escHtml(st.errMsg)}</p>` : ""}
            <button type="button" class="shf-primary-btn" data-shf-sign${ev.feasible ? "" : " aria-disabled=\"true\""}>
              ${ev.feasible ? (otherSigned ? `封存${sceneLabel(st.scene)}，解锁两情景核账` : `封存${sceneLabel(st.scene)}，核对本单账目`) : `当前${ev.infeasibleReason}，不可签单`}
            </button>
          </div>
        </div>
      `;
    }

    function renderCompareTab(signedEv) {
      const isHalf = st.scene === "half";
      const greedyEv = isHalf ? greedyHalf : greedyNone;
      const optEv = isHalf ? bestHalf : bestNone;
      const rows = [
        { label: `你的签单 · ${signedEv.canonicalLabel}`, ev: signedEv, tag: "你签", cls: "is-you" },
        { label: `每格排序 · ${greedy.pickedCode}`, ev: greedyEv, tag: "排序", cls: "" },
        { label: `不转购优 · ${bestNone.canonicalLabel}`, ev: evalCombo(cfg, bestNone.keys, forecast, { switchMode: "none" }), tag: "无转购", cls: !isHalf ? "is-best" : "" },
        { label: `半数愿换 · ${bestHalf.canonicalLabel}`, ev: evalCombo(cfg, bestHalf.keys, forecast, { switchMode: "half" }), tag: "半数换", cls: isHalf ? "is-best" : "" }
      ];

      const greedyStepsHtml = greedy.steps.map((s, idx) => `
        <tr class="${s.picked ? "is-picked" : ""}">
          <td><b>${idx + 1}. ${s.key} ${escHtml(s.name)}</b><small class="shf-cell-sub">首选 ${s.demand} 件 · 毛利 ${s.gross} 元</small></td>
          <td class="shf-nowrap"><b>${s.frac} 元</b><small class="shf-cell-sub">${s.slots} 格 · ${s.cost} 元</small></td>
          <td><span class="${s.picked ? "pos" : "shf-muted"}">${escHtml(s.reason)}</span></td>
        </tr>
      `).join("");

      const diffVsOpt = signedEv.gross - optEv.gross;
      const summaryLine = diffVsOpt === 0 && signedEv.code === optEv.code
        ? `你签下的 ${signedEv.canonicalLabel} 恰好是本情景的穷举最优（${optEv.gross} 元），比每格排序 ${greedy.pickedCode}（${greedyEv.gross} 元）多挣 ${optEv.gross - greedyEv.gross} 元。`
        : diffVsOpt === 0
          ? `你签下的 ${signedEv.canonicalLabel} 与穷举最优同为 ${optEv.gross} 元（${signedEv.cost} 元 vs ${optEv.cost} 元）。`
          : `你签下的 ${signedEv.canonicalLabel} 本情景毛利 ${signedEv.gross} 元，与穷举最优 ${optEv.canonicalLabel}（${optEv.gross} 元）相比少 ${-diffVsOpt} 元。可点下方按钮装入货架对比，或点击「改判重摆」重新签单。`;

      return `
        <div class="shf-panel-box">
          <p class="shf-lead-note">${escHtml(summaryLine)}</p>
          <div class="shf-table-wrap">
            <table class="shf-tbl shf-tbl-3col" aria-label="签单与排序组合四方对账">
              <thead>
                <tr>
                  <th>方案与格款</th>
                  <th>成交与退货</th>
                  <th>毛利</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(r => `
                  <tr class="${r.cls}">
                    <td>
                      <button type="button" class="shf-link-btn" data-shf-inspect="${escHtml(r.ev.code)}">${escHtml(r.label)}</button>
                      <small class="shf-cell-sub">${r.ev.slots} 格 · ${r.ev.cost} 元</small>
                    </td>
                    <td>
                      <span class="shf-nowrap">售 ${r.ev.served} 件</span>
                      <small class="shf-cell-sub">首 ${r.ev.firstTotal} ＋ 换 ${r.ev.moved} · 退 ${r.ev.returns}</small>
                    </td>
                    <td class="shf-nowrap"><b class="${r.ev.gross === optEv.gross ? "pos" : ""}">${r.ev.gross} 元</b></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
          <h4 class="shf-sub-h4">为什么每格排序停在 AEB（52 元）？</h4>
          <p class="shf-desc-p">按无转购单款每格毛利精确分数排榜（同分按字母 A 在 E 前）：A(6) → E(6) → B(16/3) → D(24/5) → C(14/3)。放完 A、E、B 用掉 9 格 100 元，剩 1 格无钱无货可放；把 2 格的 E（12 元）撤下连同空 1 格换成 3 格的 C（14 元），同占 100 元，不转购即可多挣 2 元到 ABC 54 元。</p>
          <div class="shf-table-wrap">
            <table class="shf-tbl shf-tbl-3col" aria-label="每格毛利精确排序与试摆步骤">
              <thead>
                <tr>
                  <th>排榜与首选</th>
                  <th>每格毛利</th>
                  <th>试摆结果</th>
                </tr>
              </thead>
              <tbody>${greedyStepsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderLedgerCards(inspectEv, soloMode) {
      let switchBoxHtml = "";
      if (st.scene !== "half") {
        const noneTip = soloMode
          ? "不转购情景下，没上架的商品顾客直接离开，本单转购成交为 <b>0 件</b>。"
          : "不转购情景下，没上架的商品顾客直接离开，转购成交为 <b>0 件</b>。切换到顶部「② 半数愿换情景」并查看对应单据，可核对换购链路。";
        switchBoxHtml = `
          <div class="shf-ledger-card">
            <h4>① 换购来源（不转购情景 · 转购 0 件）</h4>
            <p>${noneTip}</p>
          </div>
        `;
      } else if (inspectEv.switchSrc) {
        const srcName = cfg.catalog[inspectEv.switchSrc].name;
        const dstName = cfg.catalog[inspectEv.switchDst].name;
        const capCut = Math.max(0, inspectEv.willing - inspectEv.moved);
        const notWilling = inspectEv.demand[inspectEv.switchSrc] - inspectEv.willing;
        switchBoxHtml = `
          <div class="shf-ledger-card is-accent">
            <h4>① 换购来源：本单 ${inspectEv.willing} 人愿换、实际 ${inspectEv.moved} 人成交</h4>
            <div class="shf-flow-steps">
              <div class="shf-flow-step">
                <span>1. 缺席首选</span>
                <b>${inspectEv.switchSrc} ${escHtml(srcName)} ${inspectEv.demand[inspectEv.switchSrc]} 人</b>
                <small>未上架</small>
              </div>
              <div class="shf-flow-step">
                <span>2. 半数愿换</span>
                <b>⌊${inspectEv.demand[inspectEv.switchSrc]}÷2⌋ ＝ ${inspectEv.willing} 人</b>
                <small>另 ${notWilling} 人不换</small>
              </div>
              <div class="shf-flow-step">
                <span>3. 在架余量</span>
                <b>${cfg.packSize} − ${inspectEv.firstSales[inspectEv.switchDst]} ＝ ${inspectEv.spare} 件</b>
                <small>${inspectEv.switchDst} ${escHtml(dstName)} 余货</small>
              </div>
              <div class="shf-flow-step is-final">
                <span>4. 实际成交</span>
                <b class="pos">min(${inspectEv.willing}, ${inspectEv.spare}) ＝ ${inspectEv.moved} 件</b>
                <small>${capCut > 0 ? `另 ${capCut} 名愿换者因卖光流失` : "愿换者全部买到"}</small>
              </div>
            </div>
            <p class="shf-flow-foot">${inspectEv.switchSrc} 缺席共流失 ${notWilling}（不换）＋ ${capCut}（无余货）＝ <b>${inspectEv.lostByItem[inspectEv.switchSrc]} 人</b>；首选 ${inspectEv.switchDst} 的 ${inspectEv.firstSales[inspectEv.switchDst]} 人没有再被算一遍。</p>
          </div>
        `;
      } else {
        const reason = inspectEv.keys.includes("A") && inspectEv.keys.includes("B")
          ? "A 海盐饼与 B 葱油饼同时在架，顾客各自买首选，转购为 0 件。"
          : "A 海盐饼与 B 葱油饼均未上架，无替代承接方，转购为 0 件。";
        switchBoxHtml = `
          <div class="shf-ledger-card">
            <h4>① 换购来源（${escHtml(inspectEv.canonicalLabel)} · 转购 0 件）</h4>
            <p>${escHtml(reason)}</p>
          </div>
        `;
      }

      const lostDetail = KEYS.filter(k => inspectEv.lostByItem[k] > 0)
        .map(k => `${k} ${inspectEv.lostByItem[k]} 人`).join(" ＋ ") || "0 人";
      const saleDetail = KEYS.filter(k => inspectEv.sales[k] > 0)
        .map(k => `${k} ${inspectEv.sales[k]} 件`).join(" ＋ ") || "0 件";
      const retDetail = KEYS.filter(k => inspectEv.returnsByItem[k] > 0)
        .map(k => `${k} 退 ${inspectEv.returnsByItem[k]} 件`).join(" ＋ ") || "0 件";

      const revTerms = KEYS.filter(k => inspectEv.sales[k] > 0)
        .map(k => `${inspectEv.sales[k]}×${cfg.catalog[k].price}`).join(" ＋ ") || "0";
      const refTerms = KEYS.filter(k => inspectEv.returnsByItem[k] > 0)
        .map(k => `${inspectEv.returnsByItem[k]}×${cfg.catalog[k].cost}`).join(" ＋ ") || "0";
      const unitTerms = KEYS.filter(k => inspectEv.sales[k] > 0)
        .map(k => `${inspectEv.sales[k]}×${cfg.catalog[k].price - cfg.catalog[k].cost}`).join(" ＋ ") || "0";

      const doubleCountHtml = inspectEv.moved > 0
        ? `<div class="shf-anti-double" role="note">
            <strong>拒绝重复计入检查：</strong>
            <span>${inspectEv.moved} 件转购已并入 ${inspectEv.switchDst} 的 ${inspectEv.sales[inspectEv.switchDst]} 件销量内（毛利 <b>${inspectEv.gross} 元</b>）。若在 ${inspectEv.gross} 元上再加 ${inspectEv.moved}×${inspectEv.dstMargin} ＝ ${inspectEv.doubleCountExtra} 元得到 <del>${inspectEv.doubleCountGross} 元</del>，账面等于卖了 <b>${inspectEv.doubleCountDstUnits} 件</b> ${escHtml(cfg.catalog[inspectEv.switchDst].name)}，超过整托 ${cfg.packSize} 件上限，系统拒绝计入。</span>
          </div>`
        : `<p class="shf-flow-foot">当前组合转购为 0 件，直接单件毛利法与现金回款法完全相等（${inspectEv.gross} 元）。</p>`;

      return `
        ${switchBoxHtml}
        <div class="shf-tri-ledgers">
          <div class="shf-ledger-card">
            <h4>② 人数账（按客人侧独立对平）</h4>
            <div class="shf-eq-line"><span>首选成交 ＋ 转购成交 ＋ 流失人数</span><b class="shf-nowrap">${inspectEv.firstTotal} ＋ ${inspectEv.moved} ＋ ${inspectEv.lost} ＝ ${inspectEv.totalDemand} 人</b></div>
            <p class="shf-flow-foot">服务总人数 <b>${inspectEv.served} 人</b>；流失明细：${escHtml(lostDetail)}（共 ${inspectEv.lost} 人），与到店总首选 ${inspectEv.totalDemand} 人分毫不差。</p>
          </div>
          <div class="shf-ledger-card">
            <h4>③ 货品与退货账（按货品侧独立对平）</h4>
            <div class="shf-eq-line"><span>总成交件 ＋ 期末原价退货件</span><b class="shf-nowrap">${inspectEv.served} ＋ ${inspectEv.returns} ＝ ${inspectEv.stockIn} 件</b></div>
            <p class="shf-flow-foot">期初进 ${inspectEv.count} 托（${inspectEv.stockIn} 件）；卖走：${escHtml(saleDetail)}；退回供应商：${escHtml(retDetail)}（退货为好货，按原进价收回，不扣毛利）。</p>
          </div>
          <div class="shf-ledger-card">
            <h4>④ 现金与毛利账（两种算法独立对平）</h4>
            <div class="shf-eq-line"><span>现金法：卖货收款 ＋ 退货收回 − 期初进货</span><b class="pos shf-nowrap">${inspectEv.revenue} ＋ ${inspectEv.refund} − ${inspectEv.cost} ＝ ${inspectEv.grossByCash} 元</b></div>
            <p class="shf-flow-foot">卖货收 ${revTerms} ＝ ${inspectEv.revenue} 元；退货收回 ${refTerms} ＝ ${inspectEv.refund} 元；减进货 ${inspectEv.cost} 元 ＝ <b>${inspectEv.grossByCash} 元</b>。</p>
            <div class="shf-eq-line"><span>单件毛利法：各款实售 × 单件毛利</span><b class="pos shf-nowrap">${unitTerms} ＝ ${inspectEv.gross} 元</b></div>
            ${doubleCountHtml}
          </div>
        </div>
      `;
    }

    function renderLedgerTab(inspectEv) {
      const signedEv = currentSigned();
      const picks = [
        { code: signedEv.code, label: `你签 ${signedEv.canonicalLabel}` },
        { code: "ACE", label: "ACE（半数优）" },
        { code: "ABC", label: "ABC（无转购优）" },
        { code: "AEB", label: "AEB（排序）" },
        { code: "BCE", label: "BCE（反向换）" },
        { code: "AD", label: "AD（两托并列）" }
      ];
      const seenPick = new Set();
      const pickBtns = picks.filter(p => {
        const k = normalizeCode(p.code);
        if (seenPick.has(k)) return false;
        seenPick.add(k);
        return true;
      });

      return `
        <div class="shf-panel-box">
          <div class="shf-inspect-bar" role="group" aria-label="选择要拆解对平的组合">
            <span class="shf-inspect-lbl">核查组合：</span>
            ${pickBtns.map(p => {
              const on = normalizeCode(p.code) === inspectEv.code;
              return `<button type="button" class="shf-chip-btn${on ? " is-on" : ""}" data-shf-inspect="${escHtml(normalizeCode(p.code))}" aria-pressed="${on}">${escHtml(p.label)}</button>`;
            }).join("")}
          </div>
          ${renderLedgerCards(inspectEv, false)}
        </div>
      `;
    }

    function renderAll32Tab() {
      const ranked = st.scene === "half" ? baseHalfRank : baseNoneRank;
      const list = st.filter32 === "feasible"
        ? ranked.feasible
        : st.filter32 === "infeasible"
          ? ranked.infeasible
          : ranked.all;

      const tieHighlight = st.scene === "half"
        ? "半数愿换经典并列：AD（9 格 / 90 元）与 ABC（10 格 / 100 元）同为 54 元，按「同额先挑占款少」规则，AD 排在 ABC 之前；此外 AC(70元) 与 BD(80元) 同为 44 元，AC 排前。"
        : "不转购经典并列：A（4 格 / 40 元）与 D（5 格 / 50 元）同为 24 元，按「同额先挑占款少」规则，A 排在 D 之前；AB(70元) 与 BD(80元) 同为 40 元，AB 排前。";

      const rowsHtml = list.map(r => {
        const isBest = r.feasible && r.rank === 1;
        const isCurrentInspect = r.code === (st.inspectCode ?? currentSigned().code);
        const statusCell = r.feasible
          ? `<b class="${isBest ? "pos" : ""} shf-nowrap">${r.gross} 元</b>${r.tieNote ? `<small class="shf-cell-sub">${escHtml(r.tieNote)}</small>` : ""}`
          : `<b class="neg shf-nowrap">不可签</b><small class="shf-cell-sub neg">${escHtml(r.infeasibleReason)}</small>`;
        return `
          <tr class="${isBest ? "is-best" : ""}${!r.feasible ? " is-infeasible" : ""}${isCurrentInspect ? " is-inspect" : ""}">
            <td>
              <button type="button" class="shf-link-btn" data-shf-inspect="${escHtml(r.code)}">${r.feasible ? `#${r.rank} ` : "× "}${escHtml(r.canonicalLabel)}</button>
              <small class="shf-cell-sub">${r.slots} 格 · ${r.cost} 元</small>
            </td>
            <td>${r.feasible ? `<span class="shf-nowrap">${r.served} 人</span>${r.moved ? `<small class="shf-cell-sub">含换 ${r.moved} 件</small>` : ""}` : `<span class="neg">${escHtml(r.infeasibleReason)}</span>`}</td>
            <td>${r.feasible ? `<b class="${isBest ? "pos" : ""} shf-nowrap">${r.gross} 元</b>${r.tieNote ? `<small class="shf-cell-sub">${escHtml(r.tieNote)}</small>` : ""}` : `<b class="neg shf-nowrap">不可签</b>`}</td>
          </tr>
        `;
      }).join("");

      return `
        <div class="shf-panel-box">
          <div class="shf-filter-bar" role="group" aria-label="筛选 32 种组合">
            <button type="button" class="shf-chip-btn${st.filter32 === "feasible" ? " is-on" : ""}" data-shf-filter="feasible" aria-pressed="${st.filter32 === "feasible"}">可行 ${ranked.feasible.length} 组</button>
            <button type="button" class="shf-chip-btn${st.filter32 === "infeasible" ? " is-on" : ""}" data-shf-filter="infeasible" aria-pressed="${st.filter32 === "infeasible"}">超限不可签 ${ranked.infeasible.length} 组</button>
            <button type="button" class="shf-chip-btn${st.filter32 === "all" ? " is-on" : ""}" data-shf-filter="all" aria-pressed="${st.filter32 === "all"}">全部 32 组</button>
          </div>
          <p class="shf-desc-p"><strong>并列排序规则：</strong>先划掉超 10 格或超 100 元的 12 组（含 BDE 10 格 110 元、CDE 10 格 110 元）；剩余 20 组按 ① 毛利高 → ② 占款少 → ③ 组内字母序靠前 排序。${escHtml(tieHighlight)}点任意一行可装回上方货架核查。</p>
          <div class="shf-table-wrap">
            <table class="shf-tbl shf-tbl-3col" aria-label="32 种组合穷举核查表">
              <thead>
                <tr>
                  <th>组合与格款</th>
                  <th>服务与状态</th>
                  <th>毛利</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderChangesShell() {
      return `
        <div class="shf-panel-box" data-shf-changes-shell>
          <div class="shf-change-section">
            <div class="shf-change-head">
              <h4>变式一 · 事前改经营条件（重排 32 组合，看最优如何切换）</h4>
              <span>基于半数愿换规则 · 仅改下方条件</span>
            </div>
            <div class="shf-ctrl-grid">
              <div class="shf-ctrl">
                <label for="shf-in-minserved">最低服务人数门槛（人）</label>
                <div class="shf-stepper">
                  <button type="button" class="shf-step-btn" data-shf-step="minServed:-1" aria-label="最低服务人数减 1 人">−</button>
                  <input id="shf-in-minserved" type="text" inputmode="numeric" value="${escHtml(st.minServedRaw)}" data-shf-input="minServed" aria-invalid="false">
                  <button type="button" class="shf-step-btn" data-shf-step="minServed:1" aria-label="最低服务人数加 1 人">+</button>
                </div>
                <div class="shf-preset-row">
                  <button type="button" class="shf-mini-btn" data-shf-preset-floor="0">不限(0)</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-floor="22">至少 22 人</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-floor="23">至少 23 人</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-floor="24">24 人(无解)</button>
                </div>
              </div>
              <div class="shf-ctrl">
                <label for="shf-in-btoa">B 缺席时愿换 A 人数（原题半数为 4 人）</label>
                <div class="shf-stepper">
                  <button type="button" class="shf-step-btn" data-shf-step="bToA:-1" aria-label="B 缺席愿换 A 人数减 1 人">−</button>
                  <input id="shf-in-btoa" type="text" inputmode="numeric" value="${escHtml(st.bToARaw)}" data-shf-input="bToA" aria-invalid="false">
                  <button type="button" class="shf-step-btn" data-shf-step="bToA:1" aria-label="B 缺席愿换 A 人数加 1 人">+</button>
                </div>
                <div class="shf-preset-row">
                  <button type="button" class="shf-mini-btn" data-shf-preset-btoa="0">0 人</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-btoa="1">1 人(练习)</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-btoa="2">2 人(拐点)</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-btoa="4">4 人(半数)</button>
                </div>
              </div>
            </div>
            <div data-shf-cond-out></div>
          </div>

          <div class="shf-change-section shf-frozen-section">
            <div class="shf-change-head">
              <h4>变式二 · 原方案冻结后，第五期实际 E 变化（原预测不变）</h4>
              <span>追加实绩情景 · 不回填原成绩表</span>
            </div>
            <div class="shf-freeze-banner">
              <strong>口径隔离：</strong>前四期预测始终锁定为 <b>8、8、7、6、4</b>（预计毛利：ACE 56 元、ABC 54 元、AEB 52 元），下方只改第五期实际到店的 E 茶干首选人数，核对冻结方案的实绩波动。
            </div>
            <div class="shf-ctrl shf-ctrl-inline">
              <label for="shf-in-actuale">第五期实际 E 茶干首选人数（原题基准 4 人，敏感性练习 3 人）</label>
              <div class="shf-inline-bar">
                <div class="shf-stepper">
                  <button type="button" class="shf-step-btn" data-shf-step="actualE:-1" aria-label="第五期实际 E 人数减 1 人">−</button>
                  <input id="shf-in-actuale" type="text" inputmode="numeric" value="${escHtml(st.actualERaw)}" data-shf-input="actualE" aria-invalid="false">
                  <button type="button" class="shf-step-btn" data-shf-step="actualE:1" aria-label="第五期实际 E 人数加 1 人">+</button>
                </div>
                <div class="shf-preset-row">
                  <button type="button" class="shf-mini-btn" data-shf-preset-e="4">原题 E ＝ 4 人</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-e="3">追加变式 E ＝ 3 人</button>
                  <button type="button" class="shf-mini-btn" data-shf-preset-e="2">E ＝ 2 人</button>
                </div>
              </div>
            </div>
            <div data-shf-frozen-out></div>
          </div>
        </div>
      `;
    }

    function updateChangesInPlace(syncValues) {
      const shell = section.querySelector("[data-shf-changes-shell]");
      if (!shell) return;

      const inpFloor = shell.querySelector('[data-shf-input="minServed"]');
      const inpBtoA = shell.querySelector('[data-shf-input="bToA"]');
      const inpE = shell.querySelector('[data-shf-input="actualE"]');
      if (syncValues) {
        if (inpFloor && inpFloor.value !== st.minServedRaw) inpFloor.value = st.minServedRaw;
        if (inpBtoA && inpBtoA.value !== st.bToARaw) inpBtoA.value = st.bToARaw;
        if (inpE && inpE.value !== st.actualERaw) inpE.value = st.actualERaw;
      }

      const floorVal = parseNonNegInt(st.minServedRaw);
      const btoaVal = parseNonNegInt(st.bToARaw);
      const eVal = parseNonNegInt(st.actualERaw);
      const floorOk = floorVal !== null && floorVal >= 0 && floorVal <= 33;
      const btoaOk = btoaVal !== null && btoaVal >= 0 && btoaVal <= forecast[1];
      const eOk = eVal !== null && eVal >= 0 && eVal <= 15;

      if (inpFloor) inpFloor.setAttribute("aria-invalid", String(!floorOk));
      if (inpBtoA) inpBtoA.setAttribute("aria-invalid", String(!btoaOk));
      if (inpE) inpE.setAttribute("aria-invalid", String(!eOk));

      for (const b of shell.querySelectorAll("[data-shf-preset-floor]")) {
        const on = floorOk && Number(b.dataset.shfPresetFloor) === floorVal;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", String(on));
      }
      for (const b of shell.querySelectorAll("[data-shf-preset-btoa]")) {
        const on = btoaOk && Number(b.dataset.shfPresetBtoa) === btoaVal;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", String(on));
      }
      for (const b of shell.querySelectorAll("[data-shf-preset-e]")) {
        const on = eOk && Number(b.dataset.shfPresetE) === eVal;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", String(on));
      }

      // 更新变式一结果区
      const condOut = shell.querySelector("[data-shf-cond-out]");
      if (condOut) {
        if (!floorOk || !btoaOk) {
          const errs = [];
          if (!floorOk) errs.push("最低服务人数门槛请填 0 到 33 的整数。");
          if (!btoaOk) errs.push(`B 缺席愿换 A 人数请填 0 到 ${forecast[1]}（B 首选人数）的整数。`);
          condOut.innerHTML = `<div class="shf-alert" role="alert">${errs.map(escHtml).join(" ")} 已保留原输入，修改后即刻重算。</div>`;
        } else {
          const ranked = rankCombos(
            cfg,
            forecast,
            { switchMode: "half", bToAWilling: btoaVal, aToBWilling: Math.floor(forecast[0] / 2) },
            floorVal
          );
          const triCodes = ["ABC", "ABE", "ACE", "BCE"];
          const triRows = triCodes.map(c => ranked.feasible.find(r => r.code === c));
          const winner = ranked.best;
          let verdictHtml = "";
          if (!winner) {
            verdictHtml = `<div class="shf-alert" role="alert"><strong>无可行组合达标：</strong>20 个可行组合中最高仅服务 23 人（ABC），要求至少服务 ${floorVal} 人时无解，须放宽门槛或扩架增预算。</div>`;
          } else {
            const changed = winner.code !== bestHalf.code;
            const aceRow = triRows.find(r => r.code === "ACE");
            const extraExplain = floorVal >= 22 && winner.code === "ABC"
              ? `两托库存最多 20 件全不达标；三托中 ACE 仅服务 ${aceRow.served} 人被淘汰，仅 ABC 服务 ${winner.served} 人达标，因此从 ACE(${aceRow.gross} 元) 改签 <b>ABC(${winner.gross} 元)</b>。`
              : btoaVal === 1 && floorVal === 0
                ? `B 缺席仅 1 人愿换时，ACE 从 50 元只升到 53 元，输给 ABC 的 54 元；至少 2 人愿换才反超，超过 2 人因 A 仅余 2 件仍封顶 56 元。`
                : changed
                  ? `条件变化后最优由原题 ACE(56 元) 切换为 <b>${winner.canonicalLabel}（${winner.gross} 元，服务 ${winner.served} 人）</b>。`
                  : `当前条件下最优仍为 <b>${winner.canonicalLabel}（${winner.gross} 元，服务 ${winner.served} 人）</b>${btoaVal > 2 ? "；受 A 余货 2 件上限约束，愿换人数超过 2 人毛利不再增加。" : "。"}`;
            verdictHtml = `<div class="shf-verdict-note${changed ? " is-changed" : ""}" role="status"><strong>当前条件最优：${winner.canonicalLabel} · ${winner.gross} 元 · 服务 ${winner.served} 人</strong><p>${extraExplain}</p></div>`;
          }
          condOut.innerHTML = `
            ${verdictHtml}
            <div class="shf-table-wrap">
              <table class="shf-tbl shf-tbl-3col" aria-label="四组可行三托在新条件下的达标与毛利">
                <thead>
                  <tr>
                    <th>三托与格款</th>
                    <th>服务与判定</th>
                    <th>预计毛利</th>
                  </tr>
                </thead>
                <tbody>
                  ${triRows.map(r => `
                    <tr class="${winner && r.code === winner.code ? "is-best" : !r.meetsMinServed ? "is-infeasible" : ""}">
                      <td><b>${r.canonicalLabel}</b><small class="shf-cell-sub">${r.slots} 格 · ${r.cost} 元</small></td>
                      <td>
                        <span class="shf-nowrap">${r.served} 人（首 ${r.firstTotal}＋换 ${r.moved}）</span>
                        <small class="shf-cell-sub ${r.meetsMinServed ? "pos" : "neg"}">${r.meetsMinServed ? `达标（≥${floorVal} 人）` : `差 ${floorVal - r.served} 人`}</small>
                      </td>
                      <td class="shf-nowrap"><b>${r.gross} 元</b></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          `;
        }
      }

      // 更新变式二结果区（原预测不变，只核冻结方案实际结算）
      const frozenOut = shell.querySelector("[data-shf-frozen-out]");
      if (frozenOut) {
        if (!eOk) {
          frozenOut.innerHTML = `<div class="shf-alert" role="alert">第五期实际 E 茶干首选人数请填 0 到 15 的整数。已保留原输入。</div>`;
        } else {
          const actualDemand = [forecast[0], forecast[1], forecast[2], forecast[3], eVal];
          const frozenList = [
            { name: "ACE（半数原冻结）", keys: ["A", "C", "E"], sw: "half" },
            { name: "ABC（无转购冻结）", keys: ["A", "B", "C"], sw: "none" },
            { name: "AEB（排序冻结）", keys: ["A", "E", "B"], sw: "half" }
          ];
          const signedHalf = st.signed.half;
          if (signedHalf && !["ACE", "ABC", "ABE"].includes(signedHalf.code)) {
            frozenList.unshift({ name: `你签 ${signedHalf.canonicalLabel}（冻结）`, keys: signedHalf.keys, sw: "half" });
          }
          const rows = frozenList.map(item => {
            const pred = evalCombo(cfg, item.keys, forecast, { switchMode: item.sw });
            const act = evalCombo(cfg, item.keys, actualDemand, { switchMode: item.sw });
            return { ...item, pred, act, diff: act.gross - pred.gross };
          });
          const aceAct = rows.find(r => normalizeCode(r.keys) === "ACE").act;
          const abcAct = rows.find(r => normalizeCode(r.keys) === "ABC").act;
          const cmpLine = eVal === 3
            ? `E 实际降为 3 人（总到店 32 人）时：冻结的 ACE 实际毛利由预计 56 元降为 <b>53 元</b>（−3 元），比冻结的 ABC 实际 <b>54 元</b>少 1 元；但前四期预测（8、8、7、6、4）与原预计表（ACE 56 / ABC 54）保持不变。`
            : eVal === 4
              ? `当前为原题基准（实际首选 8、8、7、6、4，与预测恰好相等），用于隔离排架与转购；点上方「追加变式 E ＝ 3 人」即可核对 ACE 53 元对 ABC 54 元。`
              : `当第五期实际 E 为 ${eVal} 人（其余四款不变，总到店 ${actualDemand.reduce((a, b) => a + b, 0)} 人）时：冻结 ACE 实际 <b>${aceAct.gross} 元</b>，冻结 ABC 实际 <b>${abcAct.gross} 元</b>（${aceAct.gross === abcAct.gross ? "两单打平" : `ACE ${aceAct.gross > abcAct.gross ? "多" : "少"} ${Math.abs(aceAct.gross - abcAct.gross)} 元`}），原预测与原预计毛利锁定不变。`;
          frozenOut.innerHTML = `
            <div class="shf-verdict-note${eVal !== 4 ? " is-changed" : ""}" role="status">
              <strong>实际首选：${actualDemand.join("、")}（原预测仍为 ${forecast.join("、")} 不变）</strong>
              <p>${cmpLine}</p>
            </div>
            <div class="shf-table-wrap">
              <table class="shf-tbl shf-tbl-3col" aria-label="冻结方案原预测与第五期实绩对照">
                <thead>
                  <tr>
                    <th>冻结方案（原预计不变）</th>
                    <th>实际成交与退货</th>
                    <th>第五期实际</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(r => `
                    <tr class="${r.act.gross === Math.max(...rows.map(x => x.act.gross)) ? "is-best" : ""}">
                      <td>
                        <b>${escHtml(r.name)}</b>
                        <small class="shf-cell-sub">原预计 ${r.pred.gross} 元 · ${r.pred.served} 人</small>
                      </td>
                      <td>
                        <span class="shf-nowrap">售 ${r.act.served} 件 · 退 ${r.act.returns}</span>
                        <small class="shf-cell-sub">含换 ${r.act.moved} 件</small>
                      </td>
                      <td class="shf-nowrap"><b>${r.act.gross} 元</b><small class="shf-cell-sub ${r.diff < 0 ? "neg" : r.diff > 0 ? "pos" : ""}">${r.diff === 0 ? "与预计持平" : `较预计 ${fmtSigned(r.diff, "元")}`}</small></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          `;
        }
      }
    }

    function renderSoloSigned() {
      const signedEv = currentSigned();
      const otherScene = st.scene === "half" ? "none" : "half";
      return `
        <div class="shf-head">
          <h3>01 店第五期货架单据核账（已封存 1 / 2 张）</h3>
          <span class="shf-source">合成样本 · assort/sample.json · 01 店</span>
        </div>
        ${renderSceneTabs()}
        <div class="shf-signed-bar">
          <div>
            <p class="shf-signed-main"><b>你在${sceneLabel(st.scene)}封存了：${escHtml(signedEv.canonicalLabel)}</b>（${signedEv.slots} 格 / ${signedEv.cost} 元 · 服务 ${signedEv.served} 人 · 毛利 ${signedEv.gross} 元）</p>
            <p class="shf-signed-sub">「${sceneLabel(otherScene)}」尚未签单。先核对本单实际账目，再封存另一情景，届时再揭晓两情景最优对照与全部核账。</p>
          </div>
          <div class="shf-signed-actions">
            <button type="button" class="shf-cta-btn" data-shf-scene="${otherScene}">去摆并签「${sceneLabel(otherScene)}」→</button>
            <button type="button" class="shf-secondary-btn" data-shf-resign>改判重摆本单</button>
          </div>
        </div>

        ${renderRackHtml(signedEv, `${sceneLabel(st.scene)} · 你封存的 ${signedEv.canonicalLabel}`, true)}

        <div class="shf-panel-box">
          <div class="shf-solo-head">
            <h4>本单实际核账（${escHtml(sceneLabel(st.scene))} · ${escHtml(signedEv.canonicalLabel)}）</h4>
            <span>仅核你封存的本张单，不剧透最优与另一情景</span>
          </div>
          ${renderLedgerCards(signedEv, true)}
        </div>

        <div class="shf-unlock-gate" role="note" aria-label="完成两份陈列后解锁全量对照">
          <div class="shf-unlock-text">
            <strong>两份陈列全部封存后，将解锁完整对照</strong>
            <p>按题面先封存两张单，签完「${sceneLabel(otherScene)}」后将展开：两情景陈列差异对照、每格排序与 32 组合穷举榜、以及经营条件与冻结实绩沙盘。如需离线手算核对，下方原书的纸笔自查折叠仍可随时展开。</p>
          </div>
          <button type="button" class="shf-cta-btn" data-shf-scene="${otherScene}">去摆「${sceneLabel(otherScene)}」→</button>
        </div>

        <div class="shf-foot-bar">
          <p class="shf-foot-note">合成算例来源 <code>assort/sample.json</code>（01 店前四期均值 8、8、7、6、4），跨章返回会保留本单封存与另一情景草稿。</p>
          <button type="button" class="shf-ghost-btn" data-shf-reset-all>全部清空重来</button>
        </div>
      `;
    }

    function renderSigned() {
      const signedEv = currentSigned();
      const inspectKeys = st.inspectCode !== null ? st.inspectCode : signedEv.code;
      const inspectEv = evalCombo(cfg, inspectKeys, forecast, { switchMode: st.scene });
      const otherScene = st.scene === "half" ? "none" : "half";
      const otherSigned = st.signed[otherScene];

      const tabs = [
        { id: "compare", label: "排序 vs 组合" },
        { id: "ledger", label: "换购与三账对平" },
        { id: "all32", label: "32 组合与并列" },
        { id: "changes", label: "经营条件与实绩" }
      ];

      let tabBody = "";
      if (st.activeTab === "compare") tabBody = renderCompareTab(signedEv);
      else if (st.activeTab === "ledger") tabBody = renderLedgerTab(inspectEv);
      else if (st.activeTab === "all32") tabBody = renderAll32Tab();
      else tabBody = renderChangesShell();

      const rackLabel = inspectEv.code === signedEv.code
        ? `${sceneLabel(st.scene)} · 你的签单 ${signedEv.canonicalLabel}`
        : `${sceneLabel(st.scene)} · 核查预览 ${inspectEv.canonicalLabel}`;

      const diffNoneTag = st.signed.none ? `你签 ${st.signed.none.canonicalLabel}(${st.signed.none.gross}元) · 最优 ABC` : "无转购最优";
      const diffHalfTag = st.signed.half ? `你签 ${st.signed.half.canonicalLabel}(${st.signed.half.gross}元) · 最优 ACE` : "半数愿换最优";

      return `
        <div class="shf-head">
          <h3>01 店第五期货架核账与经营变式</h3>
          <span class="shf-source">合成样本 · assort/sample.json · 01 店</span>
        </div>
        ${renderSceneTabs()}
        <div class="shf-signed-bar">
          <div>
            <p class="shf-signed-main"><b>你在${sceneLabel(st.scene)}签下：${escHtml(signedEv.canonicalLabel)}</b>（${signedEv.slots} 格 / ${signedEv.cost} 元 · 服务 ${signedEv.served} 人 · 毛利 ${signedEv.gross} 元）</p>
            <p class="shf-signed-sub">${otherSigned ? `另一情景（${sceneLabel(otherScene)}）你已签 ${otherSigned.canonicalLabel}（${otherSigned.gross} 元）。` : `还可切换到顶部「${sceneLabel(otherScene)}」签另一张单，对照两次决定。`}</p>
          </div>
          <div class="shf-signed-actions">
            ${inspectEv.code !== signedEv.code ? `<button type="button" class="shf-ghost-btn" data-shf-inspect="${escHtml(signedEv.code)}">回看我签的 ${escHtml(signedEv.canonicalLabel)}</button>` : ""}
            <button type="button" class="shf-secondary-btn" data-shf-resign>改判重摆</button>
          </div>
        </div>

        ${renderRackHtml(inspectEv, rackLabel, true)}

        <div class="shf-dual-diff" aria-label="无转购与半数愿换两情景货架差异对照">
          <div class="shf-dual-head">
            <h4>两情景陈列差异对照（无转购 vs 半数愿换）</h4>
            <span>撤 B(3格) 换 E(2格)，第 10 格留空 · 少服务 2 人、多挣 2 元</span>
          </div>
          <div class="shf-dual-grid">
            ${renderMiniRack(bestNone, "情景一 · 不转购最优", diffNoneTag)}
            ${renderMiniRack(bestHalf, "情景二 · 半数愿换最优", diffHalfTag)}
          </div>
        </div>

        <div class="shf-subtabs" role="tablist" aria-label="签后核账视图">
          ${tabs.map(t => `
            <button type="button" role="tab" aria-selected="${st.activeTab === t.id}" class="shf-subtab${st.activeTab === t.id ? " is-on" : ""}" data-shf-tab="${t.id}">${t.label}</button>
          `).join("")}
        </div>
        <div class="shf-tab-panel">${tabBody}</div>
        <button type="button" class="shf-ghost-btn" data-shf-next>用最近四期试排下一单 ↓</button>

        <div class="shf-foot-bar">
          <p class="shf-foot-note">合成算例来源 <code>assort/sample.json</code>（01 店前四期均值 8、8、7、6、4），跨章返回会保留本章签单与条件试算。</p>
          <button type="button" class="shf-ghost-btn" data-shf-reset-all>全部清空重来</button>
        </div>
      `;
    }

    // 第六期是独立的练习。两张原单都交过才显示候选和核账。
    const nextTitle = [...article.querySelectorAll('h2')].find(h => h.textContent.includes('昨天的货架'))
    const nextSheet = document.createElement('section')
    nextSheet.className = 'ct-lab period-lab'
    nextSheet.id = 'period-lab'
    nextSheet.setAttribute('aria-label', '下一期怎么摆货')
    if (nextTitle) {
      let anchor = nextTitle.nextElementSibling
      while (anchor && anchor.tagName === 'P') anchor = anchor.nextElementSibling
      if (anchor?.tagName === 'DETAILS') anchor.before(nextSheet)
      else nextTitle.after(nextSheet)
    }
    const fresh = () => ({ tea:3, floor:0, answer:null })
    function jump(el) {
      el.focus({preventScroll:true})
      el.scrollIntoView({block:'start',behavior:'instant'})
    }
    function nextDecision() {
      if (!nextTitle) return
      if (!bothSigned()) {
        delete st.roll
        nextSheet.hidden = true
        nextSheet.replaceChildren()
        return
      }
      nextSheet.hidden = false
      const trial = st.roll ??= fresh()
      const observed = [...forecast.slice(0,4), trial.tea]
      const old = evalCombo(cfg, bestHalf.keys, observed, { switchMode:'half' })
      const history = [...cfg.history, observed]
      const newDemand = getForecast({history:history.slice(-4)})
      const teaTotal = history.slice(-4).reduce((n,v)=>n+v[4],0)
      const choose = (key,title,values,unit='') =>
        '<div class="ct-line">'+title+'</div><div class="ct-picks" role="group" aria-label="'+title+'">'+
        values.map(v=>'<button type="button" data-period="'+key+'" data-option="'+v+'" aria-pressed="'+
          (trial[key]===v)+'">'+(v===0?'不限':v+unit)+'</button>').join('')+'</div>'
      let result = ''
      if (trial.answer !== null) {
        const {best, feasible} = rankCombos(cfg,newDemand,{switchMode:'half'},trial.floor)
        const maxPeople = Math.max(...feasible.map(r=>r.served))
        const win = best ? best.code : '无解'
        const rows = ['AD','ABC','ACE'].map(code=>feasible.find(row=>row.code===code))
        const [ad,abc,ace] = rows
        const reason = !best ? '最多只能服务 '+maxPeople+' 人，离门槛还差 '+(trial.floor-maxPeople)+' 人。'
          : best.code==='AD' ? 'AD 和 ABC 都赚 '+ad.gross+' 元，AD 少占 '+(abc.cost-ad.cost)+' 元。'
          : best.code==='ABC' ? (ace.meetsMinServed
            ? 'AD 只服务 '+ad.served+' 人，差 '+(trial.floor-ad.served)+' 人。ABC 比 ACE 多赚 '+(abc.gross-ace.gross)+' 元。'
            : 'AD 服务 '+ad.served+' 人，ACE 服务 '+ace.served+' 人，都没达标。ABC 能服务 '+abc.served+' 人。')
          : '茶干预计卖出 '+newDemand[4]+' 件，ACE 服务 '+ace.served+' 人，比 ABC 多赚 '+(ace.gross-abc.gross)+' 元。'
        const row = (cells, selected=false, role='cell') =>
          '<div role="row" class="period-row'+(selected?' selected':'')+'">'+
          cells.map(value=>'<span role="'+role+'">'+value+'</span>').join('')+'</div>'
        const lines = rows.map(v=>row([v.code, v.cost+' 元', v.served+' 人', v.gross+' 元',
          v.code===win?'入选':v.meetsMinServed?'达标':'不足'],v.code===win)).join('')
        result='<div class="ct-after"><div class="ct-line"><span>你选了 '+trial.answer+
          '</span><b>核算结果　'+win+'</b></div><p>'+reason+'</p>'+
          '<div role="table" aria-label="三种陈列的预计结果">'+
          row(['陈列','占款','服务','毛利','判定'],false,'columnheader')+lines+'</div><p class="ct-small">核过 32 种摆法，这里只列三组。第六期的毛利是预计值。</p></div>'
      }
      nextSheet.innerHTML =
        '<div class="ct-head"><strong>试排第六期</strong><button type="button" data-period="reset">恢复原题</button></div>'+
        '<p class="ct-small">再开一张练习单。按半数愿换计算，毛利相同选占款少的。</p>'+
        choose('tea','第五期有几人首选茶干？',[3,4,5],' 人')+
        '<p>书例 <b>'+bestHalf.code+'</b> 预计 <b>'+bestHalf.gross+' 元</b>，<b>实际 '+old.gross+' 元</b>。</p>'+
        '<div class="period-roll">'+history.map((v,i)=>'<span>'+['第 1 期','第 2 期','第 3 期','第 4 期','第 5 期'][i]+'<b>'+v[4]+' 人</b></span>').join('')+'</div>'+
        '<p>移出第 1 期，余下四期共 <b>'+teaTotal+' 人</b>，平均 <b>'+teaTotal/4+' 人</b>。下期按 <b>'+newDemand[4]+' 人</b> 预测。</p>'+
        choose('floor','第六期最少服务几人？',[0,16,17,22,24],' 人')+
        choose('answer','你给仓库签哪张单？',['AD','ABC','ACE','无解'])+
        '<div role="status" aria-live="polite">'+result+'</div>'+
        '<div class="ct-line"><button type="button" data-period="back">回看第五期原单 ↑</button></div>'
    }
    nextSheet.addEventListener('click',ev=>{
      const btn=ev.target.closest('[data-period]')
      if (!btn) return
      ev.stopPropagation()
      const {period:key,option}=btn.dataset
      if (key==='back') return jump(section.querySelector('[data-shf-next]'))
      if (key==='reset') st.roll=fresh()
      else if (key==='answer') st.roll.answer=option
      else if (Number(option)!==st.roll[key]) { st.roll[key]=Number(option); st.roll.answer=null }
      nextDecision()
      const same=nextSheet.querySelector('[data-period="'+key+'"]'+(option?'[data-option="'+option+'"]':''))
      same.focus({preventScroll:true})
      same.scrollIntoView({block:'nearest',behavior:'instant'})
    })
    section.addEventListener('click',ev=>{
      if (!ev.target.closest('[data-shf-next]')) return
      ev.stopPropagation()
      jump(nextSheet)
    })
    nextSheet.tabIndex=-1

    function render(focusSel) {
      nextDecision()
      if (!currentSigned()) {
        section.innerHTML = renderUnsigned();
      } else if (!bothSigned()) {
        section.innerHTML = renderSoloSigned();
      } else {
        section.innerHTML = renderSigned();
        if (st.activeTab === "changes") {
          updateChangesInPlace(true);
        }
      }
      if (focusSel) {
        const target = section.querySelector(focusSel);
        if (target) target.focus({ preventScroll: true });
      }
    }

    function handleNumericInput(inp) {
      const key = inp.dataset.shfInput;
      const val = inp.value;
      if (key === "minServed") {
        st.minServedRaw = val;
        const n = parseNonNegInt(val);
        if (n !== null) st.minServed = n;
      } else if (key === "bToA") {
        st.bToARaw = val;
        const n = parseNonNegInt(val);
        if (n !== null) st.bToA = n;
      } else if (key === "actualE") {
        st.actualERaw = val;
        const n = parseNonNegInt(val);
        if (n !== null) st.actualE = n;
      }
      updateChangesInPlace(false);
    }

    section.addEventListener("compositionstart", e => {
      if (e.target.closest("[data-shf-input]")) composing = true;
    });
    section.addEventListener("compositionend", e => {
      const inp = e.target.closest("[data-shf-input]");
      composing = false;
      if (inp) handleNumericInput(inp);
    });
    section.addEventListener("input", e => {
      const inp = e.target.closest("[data-shf-input]");
      if (!inp) return;
      if (composing || e.isComposing) return;
      handleNumericInput(inp);
    });
    section.addEventListener("keydown", e => {
      const inp = e.target.closest("[data-shf-input]");
      if (inp && e.key === "Enter") {
        e.preventDefault();
        if (composing || e.isComposing || e.keyCode === 229) return;
        handleNumericInput(inp);
        return;
      }
      const tab = e.target.closest('[role="tab"]');
      if (tab && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const group = [...tab.parentElement.querySelectorAll('[role="tab"]')];
        const idx = group.indexOf(tab);
        if (idx < 0) return;
        e.preventDefault();
        const next = group[(idx + (e.key === "ArrowRight" ? 1 : group.length - 1)) % group.length];
        next.click();
        next.focus();
      }
    });

    section.addEventListener("click", e => {
      const sceneBtn = e.target.closest("[data-shf-scene]");
      if (sceneBtn) {
        e.stopPropagation();
        st.scene = sceneBtn.dataset.shfScene;
        st.errMsg = "";
        st.inspectCode = null;
        render(`[data-shf-scene="${st.scene}"]`);
        return;
      }

      const toggleBtn = e.target.closest("[data-shf-toggle]");
      if (toggleBtn) {
        e.stopPropagation();
        const k = toggleBtn.dataset.shfToggle;
        const list = st.draft[st.scene] || [];
        const next = list.includes(k) ? list.filter(x => x !== k) : KEYS.filter(x => list.includes(x) || x === k);
        st.draft[st.scene] = next;
        st.errMsg = "";
        render(`[data-shf-toggle="${k}"]`);
        return;
      }

      const tryBde = e.target.closest("[data-shf-try-bde]");
      if (tryBde) {
        e.stopPropagation();
        st.draft[st.scene] = ["B", "D", "E"];
        st.errMsg = "";
        render("[data-shf-try-bde]");
        return;
      }

      const clearBtn = e.target.closest("[data-shf-clear]");
      if (clearBtn) {
        e.stopPropagation();
        st.draft[st.scene] = [];
        st.errMsg = "";
        render("[data-shf-clear]");
        return;
      }

      const signBtn = e.target.closest("[data-shf-sign]");
      if (signBtn) {
        e.stopPropagation();
        const ev = evalCombo(cfg, st.draft[st.scene], forecast, { switchMode: st.scene });
        if (!ev.feasible) {
          st.errMsg = `无法签单：${ev.canonicalLabel}（${ev.slots} 格 / ${ev.cost} 元）${ev.infeasibleReason}，请先撤下一托。`;
          render("[data-shf-sign]");
          return;
        }
        st.errMsg = "";
        st.signed[st.scene] = ev;
        st.inspectCode = ev.code;
        if (bothSigned()) {
          render('[data-shf-tab="compare"]');
        } else {
          const otherScene = st.scene === "half" ? "none" : "half";
          render(`.shf-signed-actions [data-shf-scene="${otherScene}"]`);
        }
        return;
      }

      const resignBtn = e.target.closest("[data-shf-resign]");
      if (resignBtn) {
        e.stopPropagation();
        const prev = st.signed[st.scene];
        st.draft[st.scene] = prev ? [...prev.keys] : [];
        st.signed[st.scene] = null;
        st.inspectCode = null;
        st.errMsg = "";
        render('[data-shf-toggle="A"]');
        return;
      }

      const resetAll = e.target.closest("[data-shf-reset-all]");
      if (resetAll) {
        e.stopPropagation();
        Object.assign(st, defaultState());
        render('[data-shf-scene="none"]');
        return;
      }

      const tabBtn = e.target.closest("[data-shf-tab]");
      if (tabBtn) {
        e.stopPropagation();
        st.activeTab = tabBtn.dataset.shfTab;
        render(`[data-shf-tab="${st.activeTab}"]`);
        return;
      }

      const inspectBtn = e.target.closest("[data-shf-inspect]");
      if (inspectBtn) {
        e.stopPropagation();
        st.inspectCode = inspectBtn.dataset.shfInspect;
        render(`[data-shf-inspect="${st.inspectCode}"]`);
        return;
      }

      const filterBtn = e.target.closest("[data-shf-filter]");
      if (filterBtn) {
        e.stopPropagation();
        st.filter32 = filterBtn.dataset.shfFilter;
        render(`[data-shf-filter="${st.filter32}"]`);
        return;
      }

      const stepBtn = e.target.closest("[data-shf-step]");
      if (stepBtn) {
        e.stopPropagation();
        const [field, deltaStr] = stepBtn.dataset.shfStep.split(":");
        const delta = Number(deltaStr);
        if (field === "minServed") {
          const cur = parseNonNegInt(st.minServedRaw) ?? st.minServed;
          const next = Math.max(0, Math.min(33, cur + delta));
          st.minServed = next; st.minServedRaw = String(next);
        } else if (field === "bToA") {
          const cur = parseNonNegInt(st.bToARaw) ?? st.bToA;
          const next = Math.max(0, Math.min(forecast[1], cur + delta));
          st.bToA = next; st.bToARaw = String(next);
        } else if (field === "actualE") {
          const cur = parseNonNegInt(st.actualERaw) ?? st.actualE;
          const next = Math.max(0, Math.min(15, cur + delta));
          st.actualE = next; st.actualERaw = String(next);
        }
        updateChangesInPlace(true);
        return;
      }

      const pf = e.target.closest("[data-shf-preset-floor]");
      if (pf) {
        e.stopPropagation();
        const v = Number(pf.dataset.shfPresetFloor);
        st.minServed = v; st.minServedRaw = String(v);
        updateChangesInPlace(true);
        return;
      }

      const pb = e.target.closest("[data-shf-preset-btoa]");
      if (pb) {
        e.stopPropagation();
        const v = Number(pb.dataset.shfPresetBtoa);
        st.bToA = v; st.bToARaw = String(v);
        updateChangesInPlace(true);
        return;
      }

      const pe = e.target.closest("[data-shf-preset-e]");
      if (pe) {
        e.stopPropagation();
        const v = Number(pe.dataset.shfPresetE);
        st.actualE = v; st.actualERaw = String(v);
        updateChangesInPlace(true);
        return;
      }
    });

    render();
  }

  const BookShelf = {
    mount,
    DATA,
    getForecast,
    evalCombo,
    greedyPlan,
    rankCombos
  };
  window.BookShelf = BookShelf;
  globalThis.BookShelf = BookShelf;
})();
