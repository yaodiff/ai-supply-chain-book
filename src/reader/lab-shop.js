// 酸奶店局部实验：两张“首单两箱”订单与 100 个新合成月的 95% 服务合同核验。
// 严格隔离在 root (section#lab-shop) 内，不依赖 window.demoRows，不硬编码 100 局统计，跨章重入完整恢复 state。
;(function () {
  "use strict";

  const PAST_28 = [
    8, 9, 7, 9, 11, 16, 15,
    8, 8, 9, 10, 12, 15, 14,
    7, 9, 8, 10, 11, 17, 16,
    8, 10, 8, 9, 12, 16, 15
  ];
  // 随书冻结 H02 30 天合成需求（若宿主已挂载 SC.shop 则优先从引擎核对读取）
  const H02_FALLBACK = [
    12, 8, 14, 16, 12, 19, 13, 14, 8, 13,
    13, 18, 19, 14, 14, 15, 12, 13, 15, 18,
    14, 12, 12, 11, 13, 15, 14, 14, 10, 11
  ];

  const BOX = 6, COST = 6, PRICE = 10, SALVAGE = 2;
  const LEAD = 2, PAY = 3, LIFE = 5, OPEN_STOCK = 24, OPEN_CASH = 1000;
  const INITIAL_NET = OPEN_CASH + OPEN_STOCK * SALVAGE; // 1048 元
  const PER_BOX = BOX * COST; // 36 元

  const MODEL_META = {
    mean7: { key: "mean7", name: "七日均值", short: "均值" },
    tree: { key: "tree", name: "三层树", short: "三层树" }
  };

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const mean = xs => sum(xs) / Math.max(1, xs.length);

  function fmtInt(n) {
    if (!Number.isFinite(n)) return "—";
    return Math.round(n).toLocaleString("zh-CN");
  }

  function fmtMoney(n, digits = 0) {
    if (!Number.isFinite(n)) return "—";
    if (digits === 0 && Number.isInteger(n)) return n.toLocaleString("zh-CN");
    return n.toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  function fmtSignedMoney(n, digits = 0) {
    if (!Number.isFinite(n)) return "—";
    const sign = n > 0 ? "+" : n < 0 ? "−" : "";
    return sign + fmtMoney(Math.abs(n), digits);
  }

  function fmtQty(n) {
    if (!Number.isFinite(n)) return "—";
    if (Number.isInteger(n)) return String(n);
    const s2 = Number(n.toFixed(2));
    return String(s2);
  }

  function fmtPct(sold, demand) {
    if (!demand) return "—";
    return ((100 * sold) / demand).toFixed(2) + "%";
  }

  // 与 orders/policies.py 及 src/shop/engine.js 完全一致的最小二乘三层回归树（BigInt 精确比较防并列漂移）
  function predictTree(h, step) {
    const lag = Math.max(7, step);
    const features = i => [i % 7, h[i - step], h[i - lag]];
    let sample = [];
    for (let i = lag; i < h.length; i++) {
      sample.push({ x: features(i), y: h[i] });
    }
    if (sample.length < 6) return mean(h.slice(-7));
    const query = features(h.length + step - 1);
    for (let depth = 0; depth < 3; depth++) {
      const n = sample.length;
      const total = sum(sample.map(r => r.y));
      let bestNum = 0n, bestDen = 1n, col = -1, thr = 0;
      for (let j = 0; j < 3; j++) {
        const sorted = sample.slice().sort((a, b) => a.x[j] - b.x[j]);
        let left = 0;
        for (let k = 1; k <= n - 3; k++) {
          const row = sorted[k - 1];
          left += row.y;
          if (k < 3 || row.x[j] === sorted[k].x[j]) continue;
          const diff = BigInt(n * left - k * total);
          const num = diff * diff;
          const den = BigInt(k * (n - k));
          if (num > 0n && num * bestDen > bestNum * den) {
            bestNum = num;
            bestDen = den;
            col = j;
            thr = row.x[j];
          }
        }
      }
      if (col < 0) break;
      const goLeft = query[col] <= thr;
      sample = sample.filter(r => (r.x[col] <= thr) === goLeft);
    }
    return mean(sample.map(r => r.y));
  }

  // 推演 30 天逐日经营轨迹：目标余量 spare 先加入第 3 天预测量，再扣预计可售旧货与在途货，最后按 6 瓶整箱向上取整
  function simulateMonth(demandList, opts) {
    const learning = opts.model === "tree";
    const spare = Number(opts.spare) || 0;
    const forceFirst = opts.forceFirst ?? null;

    let cash = OPEN_CASH;
    let lots = [{ start: 1, end: LIFE, qty: OPEN_STOCK }];
    let bills = [];
    const h = PAST_28.slice();
    let totalSold = 0, totalDemand = 0, totalWasted = 0;

    function sellFrom(lotArr, day, need) {
      let sold = 0;
      for (const lot of lotArr) {
        if (lot.start > day || lot.end < day) continue;
        const take = Math.min(need, lot.qty);
        lot.qty -= take;
        need -= take;
        sold += take;
        if (!need) break;
      }
      return sold;
    }

    const daily = [];
    for (let day = 1; day <= demandList.length; day++) {
      const paid = sum(bills.filter(b => b.date === day).map(b => b.amount));
      bills = bills.filter(b => b.date > day);
      cash -= paid;

      const arrived = sum(lots.filter(l => l.start === day && day > 1).map(l => l.qty));
      const expMorning = sum(lots.filter(l => l.end < day).map(l => l.qty));
      lots = lots.filter(l => l.end >= day && l.qty > 0);
      totalWasted += expMorning;

      const openPayable = sum(bills.map(b => b.amount));
      const budget = cash - openPayable;
      const cap = Math.max(0, Math.floor(budget / PER_BOX));
      const openStock = sum(lots.filter(l => l.start <= day).map(l => l.qty));
      const openTransit = sum(lots.filter(l => l.start > day).map(l => l.qty));

      const avg7 = mean(h.slice(-7));
      const path = [1, 2, 3].map(t => (learning ? predictTree(h, t) : avg7));
      const simLots = lots.map(l => ({ ...l }));
      for (let t = 0; t < LEAD; t++) {
        sellFrom(simLots, day + t, path[t]);
      }
      const available = sum(
        simLots
          .filter(l => l.start <= day + LEAD && day + LEAD <= l.end)
          .map(l => l.qty)
      );
      const targetNeed = path[LEAD] + spare;
      const gap = Number(Math.max(0, targetNeed - available).toFixed(9));
      const ruleBoxes = Math.min(cap, Math.ceil(gap / BOX));
      const boxes = day === 1 && forceFirst !== null ? forceFirst : ruleBoxes;

      if (boxes > 0) {
        lots.push({ start: day + LEAD, end: day + LEAD + LIFE - 1, qty: boxes * BOX });
        bills.push({ date: day + PAY, amount: boxes * PER_BOX });
      }

      const wanted = demandList[day - 1];
      const sold = sellFrom(lots, day, wanted);
      cash += sold * PRICE;
      h.push(sold);
      totalSold += sold;
      totalDemand += wanted;

      let expClosing = 0;
      if (day === demandList.length) {
        expClosing = sum(lots.filter(l => l.end < day + 1).map(l => l.qty));
        lots = lots.filter(l => l.end >= day + 1 && l.qty > 0);
        totalWasted += expClosing;
      }

      const endStock = sum(lots.filter(l => l.start <= day).map(l => l.qty));
      const endTransit = sum(lots.filter(l => l.start > day).map(l => l.qty));
      const endPayable = sum(bills.map(b => b.amount));
      const delta = cash + (endStock + endTransit) * SALVAGE - endPayable - INITIAL_NET;

      daily.push({
        day,
        openStock,
        openTransit,
        arrived,
        paid,
        path,
        available,
        spareUsed: day === 1 && forceFirst !== null ? 0 : spare,
        targetNeed: day === 1 && forceFirst !== null ? path[LEAD] : targetNeed,
        gap: day === 1 && forceFirst !== null ? Number(Math.max(0, path[LEAD] - available).toFixed(9)) : gap,
        ruleBoxes,
        boxes,
        wanted,
        sold,
        missed: Math.max(0, wanted - sold),
        wasted: expMorning + expClosing,
        stock: endStock,
        transit: endTransit,
        left: endStock + endTransit,
        cash,
        payable: endPayable,
        delta
      });
    }

    const last = daily[daily.length - 1];
    return {
      net: last.delta,
      sold: totalSold,
      demand: totalDemand,
      wasted: totalWasted,
      boxes: sum(daily.map(d => d.boxes)),
      afterFirstBoxes: sum(daily.slice(1).map(d => d.boxes)),
      first: daily[0].boxes,
      stock: last.stock,
      transit: last.transit,
      left: last.left,
      cash: last.cash,
      payable: last.payable,
      daily
    };
  }

  function buildH02Books() {
    let h02Demand = H02_FALLBACK;
    let engineCheck = null;
    try {
      if (globalThis.SC?.shop?.run) {
        const r1 = globalThis.SC.shop.run("H02", ["1", ...Array(29).fill("@auto")]);
        const r2 = globalThis.SC.shop.run("H02", ["2", ...Array(29).fill("@auto")]);
        if (r1?.history?.length === 30 && r2?.history?.length === 30) {
          h02Demand = r1.history.map(d => d.demand);
          engineCheck = { tree0: r1.player.delta, first2: r2.player.delta };
        }
      }
    } catch {
      /* 独立挂载环境无 SC.shop 时直接使用随书冻结 H02 序列 */
    }
    const base1 = simulateMonth(h02Demand, { model: "tree", spare: 0, forceFirst: null });
    const first2 = simulateMonth(h02Demand, { model: "tree", spare: 0, forceFirst: 2 });
    const spare6 = simulateMonth(h02Demand, { model: "tree", spare: 6, forceFirst: null });
    if (engineCheck) {
      // 核查与 first-order.js 同源引擎一致（1472 与 1424）
      if (engineCheck.tree0 !== base1.net || engineCheck.first2 !== first2.net) {
        throw new Error("H02 既有账核对不一致");
      }
    }
    return { base1, first2, spare6 };
  }

  // 解析传入的 rows，严格区分 H101–H200（100 个新合成月）与 H02 / S01 / S02 单列说明局
  function parseDataset(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const holdoutMap = new Map(); // case -> { num, id, entries: Map("model_spare", row) }
    const extras = new Map();     // case -> Map("model_spare", row)

    for (const raw of rows) {
      if (!raw || typeof raw !== "object") continue;
      const caseId = String(raw.case ?? "").trim();
      const model = String(raw.model ?? raw.policy ?? "").trim();
      const spare = Number(raw.spare);
      const net = Number(raw.net);
      const sold = Number(raw.sold);
      const demand = Number(raw.demand);
      const wasted = Number(raw.wasted);
      const left = Number(raw.left);
      const first = Number(raw.first);
      if (!caseId || (model !== "mean7" && model !== "tree") || (spare !== 0 && spare !== 6)) continue;
      if (![net, sold, demand, wasted, left, first].every(Number.isFinite)) continue;

      const hasEnd = raw.end_stock !== undefined && raw.end_stock !== null && raw.end_stock !== "" && Number.isFinite(Number(raw.end_stock));
      const hasTr = raw.in_transit !== undefined && raw.in_transit !== null && raw.in_transit !== "" && Number.isFinite(Number(raw.in_transit));
      const hasSplit = hasEnd && hasTr;
      const endStock = hasSplit ? Number(raw.end_stock) : null;
      const inTransit = hasSplit ? Number(raw.in_transit) : null;

      const rec = { case: caseId, model, spare, net, sold, demand, wasted, left, first, hasSplit, endStock, inTransit };
      const key = `${model}_${spare}`;
      const match = /^H(\d+)$/.exec(caseId);
      const num = match ? Number(match[1]) : -1;

      if (num >= 101 && num <= 200) {
        if (!holdoutMap.has(caseId)) {
          holdoutMap.set(caseId, { id: caseId, num, demand, entries: new Map() });
        }
        holdoutMap.get(caseId).entries.set(key, rec);
      } else {
        if (!extras.has(caseId)) extras.set(caseId, new Map());
        extras.get(caseId).set(key, rec);
      }
    }

    const months = Array.from(holdoutMap.values()).sort((a, b) => a.num - b.num);
    if (months.length !== 100) return null;
    for (const m of months) {
      if (m.entries.size !== 4) return null;
    }
    return { months, extras };
  }

  // 按给定服务线（如 90 / 95 / 98）实时从 100 个新月（101..200）计算全部汇总与逐月指标
  function computeHoldoutStats(dataset, floor) {
    const combos = [
      { key: "mean7_0", model: "mean7", spare: 0, label: "七日均值 · 余量 0", short: "均值 + 0" },
      { key: "mean7_6", model: "mean7", spare: 6, label: "七日均值 · 余量 6 瓶", short: "均值 + 6 瓶" },
      { key: "tree_0", model: "tree", spare: 0, label: "三层树 · 余量 0", short: "三层树 + 0" },
      { key: "tree_6", model: "tree", spare: 6, label: "三层树 · 余量 6 瓶", short: "三层树 + 6 瓶" }
    ];

    const byCombo = {};
    for (const c of combos) {
      let sumSold = 0, sumDemand = 0, sumNet = 0, sumWaste = 0, passCount = 0;
      const items = [];
      for (const m of dataset.months) {
        const r = m.entries.get(c.key);
        const target = Math.ceil((r.demand * floor) / 100);
        const ok = r.demand > 0 ? r.sold * 100 >= r.demand * floor : true;
        const diffBottles = r.sold - target; // 负数表示还差几瓶
        const rate = r.demand > 0 ? (100 * r.sold) / r.demand : 0;
        if (ok) passCount++;
        sumSold += r.sold;
        sumDemand += r.demand;
        sumNet += r.net;
        sumWaste += r.wasted;
        items.push({ ...r, target, ok, diffBottles, rate });
      }
      const pooledTarget = Math.ceil((sumDemand * floor) / 100);
      const pooledOk = sumDemand > 0 && sumSold * 100 >= sumDemand * floor;
      const pooledRate = sumDemand > 0 ? (100 * sumSold) / sumDemand : 0;
      byCombo[c.key] = {
        ...c,
        count: dataset.months.length,
        sumSold,
        sumDemand,
        pooledTarget,
        pooledOk,
        pooledRate,
        passCount,
        avgNet: sumNet / dataset.months.length,
        sumWaste,
        items
      };
    }

    function pairDiff(keyB, keyA) {
      const listB = byCombo[keyB].items;
      const listA = byCombo[keyA].items;
      let wins = 0, ties = 0, losses = 0, sumDelta = 0;
      const lossCases = [];
      for (let i = 0; i < listB.length; i++) {
        const d = listB[i].net - listA[i].net;
        sumDelta += d;
        if (d > 0) wins++;
        else if (d < 0) {
          losses++;
          lossCases.push({ id: listB[i].case, delta: d });
        } else ties++;
      }
      return {
        meanDelta: sumDelta / listB.length,
        wins,
        ties,
        losses,
        lossCases
      };
    }

    return {
      floor,
      combos,
      byCombo,
      treeSpareEffect: pairDiff("tree_6", "tree_0"),
      meanSpareEffect: pairDiff("mean7_6", "mean7_0"),
      modelAtSpare6: pairDiff("tree_6", "mean7_6")
    };
  }

  // ── 独立自包含的槐荫小铺等轴微缩场景（100% 复用 --m-* / --g-* / --p-* 主题材质，无外部 defs 亦可渲染） ──
  const KX = 0.866, KY = 0.6, KZ = 0.88;
  const f1 = x => Number(x.toFixed(1));
  const isoAt = (x, y, z = 0) => [f1((x - y) * KX), f1((x + y) * KY - z * KZ)];
  const isoLine = pts => "M" + pts.map(p => isoAt(p[0], p[1], p[2] || 0).join(" ")).join("L");
  const isoPoly = (pts, fill, extra = "") => `<path d="${isoLine(pts)}Z" fill="${fill}" ${extra}/>`;
  const mat = (name, side) => `var(--m-${name}-${side})`;
  const isoBox = (x, y, z, w, d, h, k) =>
    isoPoly([[x, y + d, z + h], [x + w, y + d, z + h], [x + w, y + d, z], [x, y + d, z]], mat(k, "l")) +
    isoPoly([[x + w, y + d, z + h], [x + w, y, z + h], [x + w, y, z], [x + w, y + d, z]], mat(k, "r")) +
    isoPoly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], mat(k, "t"));

  function svgDefs() {
    const BW = 36, BD = 26, BH = 17;
    const jar = (id, lid, badge) =>
      `<g id="${id}"><ellipse cx="6" cy="1" rx="13" ry="5.2" fill="var(--g-shadow)"/>` +
      `<path d="M-11-18q-2 3-2 7v6q0 8 13 8t13-8v-6q0-4-2-7Z" fill="var(--m-cream-t)"/>` +
      `<path d="M2-18h9q2 3 2 7v6q0 7-9 8 4-9-2-21Z" fill="var(--m-cream-r)" opacity=".55"/>` +
      badge +
      `<path d="M-11.5-22.5v4.5q0 5.5 11.5 5.5t11.5-5.5v-4.5Z" fill="${lid}"/>` +
      `<ellipse cy="-22.5" rx="11.5" ry="5.4" fill="${lid}"/></g>`;
    const okBadge = `<path d="M-8-9.5q8 3.5 16 0v7q-8 3.5-16 0Z" fill="var(--m-teal-t)" opacity=".88"/>`;
    const wasteBadge = `<path d="M-10-10q10 4 20 0v8.5q-10 4-20 0Z" fill="var(--short)"/>`;
    const ghostJar = (id, stroke) =>
      `<g id="${id}" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-dasharray="3.4 2.4">` +
      `<path d="M-11-18q-2 3-2 7v6q0 8 13 8t13-8v-6q0-4-2-7"/><ellipse cy="-22.5" rx="11.5" ry="5.4"/></g>`;
    let tops = "";
    for (let i = 0; i < 6; i++) {
      const [a, b] = isoAt(6.5 + (i % 3) * 11.5, 7 + Math.floor(i / 3) * 12, BH + 2.5);
      tops += `<ellipse cx="${a}" cy="${f1(b + 2.5)}" rx="6.2" ry="3.8" fill="var(--m-cream-t)"/><ellipse cx="${a}" cy="${b}" rx="6.2" ry="3.8" fill="${mat("teal", i % 2 ? "l" : "t")}"/>`;
    }
    const crate6 =
      `<g id="ls-box6">${isoPoly([[0, 0, BH], [BW, 0, BH], [BW, BD, BH], [0, BD, BH]], "var(--g-gap)")}` +
      tops +
      isoPoly([[0, BD, BH + 1], [BW, BD, BH + 1], [BW, BD, 0], [0, BD, 0]], mat("wood", "l")) +
      isoPoly([[BW, BD, BH + 1], [BW, 0, BH + 1], [BW, 0, 0], [BW, BD, 0]], mat("wood", "r")) +
      `<path d="${isoLine([[0, BD, BH + 1], [BW, BD, BH + 1], [BW, 0, BH + 1]])}" stroke="var(--m-wood-t)" stroke-width="1.8" fill="none"/></g>`;
    return `<defs>${jar("ls-jar", "var(--m-teal-l)", okBadge)}${jar("ls-waste", "var(--short)", wasteBadge)}${ghostJar("ls-sold", "var(--p-ghost)")}${ghostJar("ls-miss", "var(--coral)")}${crate6}</defs>`;
  }

  function drawWireBox(x, y, z, fill = "var(--go-soft)", stroke = "var(--go)") {
    const BW = 36, BD = 26, BH = 17;
    return (
      isoPoly(
        [[x, y + BD, z], [x, y + BD, z + BH], [x, y, z + BH], [x + BW, y, z + BH], [x + BW, y, z], [x + BW, y + BD, z]],
        fill,
        `stroke="${stroke}" stroke-width="2" stroke-dasharray="5 3"`
      ) +
      `<path d="${isoLine([[x, y + BD, z + BH], [x + BW, y + BD, z + BH], [x + BW, y, z + BH]])}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-dasharray="5 3"/>`
    );
  }

  function drawCratePile(count, x, y, wire = false, cols = 2) {
    const BW = 36, BD = 26, BH = 17;
    const perLayer = cols * 2;
    let out = "";
    const shown = Math.min(count, 12);
    for (let i = 0; i < shown; i++) {
      const c = i % perLayer;
      const layer = Math.floor(i / perLayer);
      const px = x + (c % cols) * (BW + 4);
      const py = y + Math.floor(c / cols) * (BD + 4);
      const pz = layer * (BH + 2);
      if (wire) {
        out += drawWireBox(px, py, pz);
      } else {
        const [sx, sy] = isoAt(px, py, pz);
        out += `<use href="#ls-box6" x="${sx}" y="${sy}"/>`;
      }
    }
    return out;
  }

  function drawShelfSteps(cells, x, y) {
    // 60 格阶梯货架：5 排 × 12 列，每罐对应账上一瓶
    const cols = 12, rowsN = 5, W = 224, sp = W / cols, dep = 100 / rowsN, rise = 86 / rowsN;
    let out = "";
    for (let r = rowsN - 1; r >= 0; r--) {
      const yy = y + (rowsN - 1 - r) * dep;
      const z = 10 + r * rise;
      out += isoBox(x, yy, 0, W + 8, dep, z, "teal");
      out += isoPoly([[x + 2, yy + 2, z], [x + W + 6, yy + 2, z], [x + W + 6, yy + dep, z], [x + 2, yy + dep, z]], mat("cream", "t"));
      for (let c = 0; c < cols; c++) {
        const kind = cells[r * cols + c];
        if (!kind) continue;
        const [ax, ay] = isoAt(x + 4 + (c + 0.5) * sp, yy + dep * 0.56, z);
        out += `<use href="#ls-${kind}" transform="translate(${ax} ${ay}) scale(0.52)"/>`;
      }
    }
    return out;
  }

  const STAGE_VIEW = [-442, -194, 868, 474];

  // 三块说明牌：货架 / 门外货位 / 规则或净增。at 为图中圆标坐标（避开货架与箱子）
  const STAGE_PLATES = [
    { key: "shelfPlate", at: [292, 44] },
    { key: "padNear", at: [-164, 224] },
    { key: "padFar", at: [-206, 78] }
  ];

  function renderStagePins() {
    const [vx, vy, vw, vh] = STAGE_VIEW;
    return STAGE_PLATES.map(({ at }, i) =>
      `<span class="ls-pin" aria-hidden="true" style="left:${f1(((at[0] - vx) / vw) * 100)}%;top:${f1(((at[1] - vy) / vh) * 100)}%">${i + 1}</span>`
    ).join("");
  }

  function renderStagePlates(spec) {
    return `<ol class="ls-plates" aria-label="主图读数，编号对应图中圆标">${STAGE_PLATES.map(({ key }, i) => {
      const p = spec[key];
      return `
          <li class="ls-plate is-${p.tone || "paper"}" data-ls-plate="${key}">
            <span class="ls-plate-head"><i class="ls-pin" aria-hidden="true">${i + 1}</i><span>${wrapReadings(esc(p.head))}</span></span>
            <span class="ls-plate-body"><b>${wrapReadings(esc(p.main))}</b><small>${wrapReadings(esc(p.sub))}</small></span>
          </li>`;
    }).join("")}
        </ol>`;
  }

  // 括号整组、数字连单位不拆行；只处理标签之间的文字，不碰属性
  function wrapReadings(html) {
    return html.replace(/(^|>)([^<]+)/g, (_, lead, text) => lead + text
      .replace(/(?:店|途|余量) \d+(?: 瓶)?|(?:合同线差 |线差 |差 |超 |余 |缺 )?[−+]?\d[\d,.]*%? (?:瓶|箱|元|天|月)(?![\d])/g, m => `<span class="ls-nb">${m}</span>`)
      .replace(/([（(])((?:[^（）()<]|<\/?span[^>]*>)*)([）)])/g,
        (m, l, body, r) => `<span class="ls-par"><i>${l}</i>${body}<i>${r}</i></span>`));
  }
  const wrapTables = html => html.replace(/<table class="ls-sheet[\s\S]*?<\/table>/g, wrapReadings);

  function renderStageSvg(spec) {
    // spec: { title, aria, cells(<=60), padNear:{head,main,sub,boxes,wire,tone}, padFar:{head,main,sub,boxes,wire,tone}, shelfPlate:{head,main,sub,tone}, dusk, spareGuides }
    const V = STAGE_VIEW;
    const RX = 286, RY = 188, WH = 132;
    const onL = (x, y, z, body) => {
      const p = isoAt(x, y, z);
      return `<g transform="matrix(${KX} ${KY} 0 ${KZ} ${p[0]} ${p[1]})">${body}</g>`;
    };
    const onR = (x, y, z, body) => {
      const p = isoAt(x, y, z);
      return `<g transform="matrix(${KX} ${-KY} 0 ${KZ} ${p[0]} ${p[1]})">${body}</g>`;
    };

    const drawTree = (tx, ty, s = 1.6, tone = "leaf") => {
      const [a, b] = isoAt(tx, ty, 0);
      return (
        `<ellipse cx="${f1(a + 10 * s)}" cy="${f1(b + 2 * s)}" rx="${f1(13 * s)}" ry="${f1(5.5 * s)}" fill="var(--g-shadow)"/>` +
        `<path d="M${f1(a - 1.6 * s)} ${b}l${f1(0.5 * s)} ${f1(-16 * s)}h${f1(2.2 * s)}l${f1(0.6 * s)} ${f1(16 * s)}Z" fill="var(--m-trunk-l)"/>` +
        `<circle cx="${f1(a + 5 * s)}" cy="${f1(b - 20 * s)}" r="${f1(9 * s)}" fill="${mat(tone, "r")}"/>` +
        `<circle cx="${f1(a - 5 * s)}" cy="${f1(b - 21 * s)}" r="${f1(9.5 * s)}" fill="${mat(tone, "l")}"/>` +
        `<circle cx="${f1(a + 0.5 * s)}" cy="${f1(b - 28 * s)}" r="${f1(10.5 * s)}" fill="${mat(tone, "t")}"/>`
      );
    };

    const ground =
      `<rect x="${V[0]}" y="${V[1]}" width="${V[2]}" height="${V[3]}" fill="var(--g-walk-far)"/>` +
      isoPoly([[-740, 196], [740, 196], [740, 248], [-740, 248]], "var(--g-walk)") +
      isoPoly([[-740, 248], [740, 248], [740, 344], [-740, 344]], "var(--g-road)") +
      `<path d="${isoLine([[-740, 248], [740, 248]])}${isoLine([[-740, 344], [740, 344]])}" stroke="var(--g-curb)" stroke-width="3.5"/>` +
      `<path d="${Array.from({ length: 18 }, (_, i) => isoLine([[-640 + i * 72, 296], [-604 + i * 72, 296]])).join("")}" stroke="var(--g-zebra)" stroke-width="3.5"/>` +
      isoPoly([[-540, -56], [-22, -56], [-22, 184], [-540, 184]], "var(--g-grass)");

    const farHouses =
      isoBox(316, -24, 0, 82, 58, 68, "far") +
      isoBox(322, 74, 0, 74, 56, 46, "ochre") +
      drawTree(-46, 134, 2.05, "leaf") +
      drawTree(-202, 72, 1.55, "leafb");

    const floor =
      isoPoly([[0, 0, 4], [RX, 0, 4], [RX, RY, 4], [0, RY, 4]], "var(--m-cream-t)") +
      isoPoly([[0, RY, 4], [RX, RY, 4], [RX, RY, 0], [0, RY, 0]], mat("stone", "l")) +
      isoPoly([[RX, RY, 4], [RX, 0, 4], [RX, 0, 0], [RX, RY, 0]], mat("stone", "r"));

    const wallBack =
      isoPoly([[0, 0, WH], [RX, 0, WH], [RX, 0, 4], [0, 0, 4]], mat("sage", "t")) +
      onL(
        0, 0, WH,
        `<rect x="0" y="88" width="${RX}" height="40" fill="${mat("sage", "l")}"/>` +
        `<rect x="16" y="12" width="150" height="32" fill="var(--p-board)"/>` +
        `<rect x="19" y="15" width="144" height="26" fill="none" stroke="var(--m-ochre-l)" stroke-width="1"/>` +
        `<text x="91" y="36" text-anchor="middle" style="font:700 22px var(--serif);letter-spacing:5px" fill="var(--p-board-ink)">槐荫小铺</text>`
      ) +
      isoPoly([[-6, -6, WH], [RX, -6, WH], [RX, 0, WH], [0, 0, WH]], mat("brick", "t"));

    const wallSide =
      isoPoly([[0, RY, WH], [0, 0, WH], [0, 0, 4], [0, RY, 4]], mat("cream", "l")) +
      onR(
        0, RY, WH,
        `<rect x="0" y="88" width="${RY}" height="40" fill="${mat("ochre", "l")}"/>` +
        `<circle cx="118" cy="34" r="12" fill="var(--m-ink-l)"/><circle cx="118" cy="34" r="9.6" fill="var(--m-cream-t)"/>` +
        `<path d="M118 34v-6.5M118 34l${spec.dusk ? "-4 5" : "4.5 2"}" stroke="var(--m-ink-l)" stroke-width="1.6" stroke-linecap="round"/>`
      ) +
      isoPoly([[-6, RY, WH], [-6, -6, WH], [0, 0, WH], [0, RY, WH]], mat("brick", "t"));

    const counter =
      isoBox(14, 120, 4, 32, 54, 30, "wood") +
      isoBox(12, 118, 34, 36, 58, 4, "cream") +
      isoBox(19, 138, 38, 16, 15, 9, "ink");

    const [kx, ky] = isoAt(62, 140, 4);
    const keeper =
      `<g transform="translate(${kx} ${ky}) scale(1.35)"><ellipse cx="5" cy="0" rx="8" ry="2.8" fill="var(--g-shadow)"/>` +
      `<path d="M-5-8q-1-12 5-12t5 12q-5 2-10 0Z" fill="var(--m-teal-l)"/><circle cy="-22" r="3.6" fill="var(--skin)"/></g>`;

    // 门外货位只画箱子；文字全部放到图下的 HTML 说明牌，图里仅留同号圆标
    const drawPad = (px, py, pad) => {
      if (!pad || pad.noBox) return { ground: "", goods: "" };
      const W = 82, D = 58;
      const stroke = pad.tone === "short" ? "var(--coral)" : pad.wire ? "var(--go)" : "var(--g-paint)";
      const fill = pad.wire ? "var(--go-soft)" : "none";
      const ground = isoPoly(
        [[px - 4, py - 2], [px + W, py - 2], [px + W, py + D], [px - 4, py + D]],
        fill,
        `stroke="${stroke}" stroke-width="3" ${pad.wire ? 'stroke-dasharray="8 5"' : ""}`
      );
      const goods = pad.boxes > 0 ? drawCratePile(pad.boxes, px, py, pad.wire, 2) : "";
      return { ground, goods };
    };

    const nearPad = drawPad(118, 198, spec.padNear);
    const farPad = drawPad(-84, 198, spec.padFar);

    // 若当前策略含“+6 瓶目标余量”，在货架前缘画一道醒目的青色 6 瓶目标缓冲标尺框
    const spareGuide = spec.spareGuides
      ? drawWireBox(54, 134, 4, "var(--go-soft)", "var(--go)")
      : "";

    return (
      `<svg viewBox="${V.join(" ")}" role="img" aria-label="${esc(spec.aria)}">` +
      svgDefs() +
      ground +
      farHouses +
      floor +
      wallSide +
      wallBack +
      drawShelfSteps(spec.cells, 50, 10) +
      spareGuide +
      counter +
      keeper +
      farPad.ground +
      nearPad.ground +
      farPad.goods +
      nearPad.goods +
      (spec.dusk ? `<rect x="${V[0]}" y="${V[1]}" width="${V[2]}" height="${V[3]}" fill="var(--p-line)" opacity=".07"/>` : "") +
      `</svg>`
    );
  }


  const PLAN_DEFS = {
    base1: {
      id: "base1",
      tag: "对照基准 · 原树",
      name: "首单 1 箱 · 全程余量 0",
      firstBoxes: 1,
      firstFormula: "9 − 7.25 ＝ 缺 1.75 瓶 → 1 箱",
      followRule: "第 2–30 天：三层树预测 + 余量 0，扣旧货与在途后补整箱"
    },
    first2: {
      id: "first2",
      tag: "两箱订单甲 · 只改首单",
      name: "首单填 2 箱 · 随后恢复原树",
      firstBoxes: 2,
      firstFormula: "第 1 天人工改填 2 箱（12 瓶）",
      followRule: "第 2–30 天：恢复原树（目标余量 0），按各自在途与实售重算"
    },
    spare6: {
      id: "spare6",
      tag: "两箱订单乙 · 持续目标余量",
      name: "首单 2 箱 · 每天目标 +6 瓶",
      firstBoxes: 2,
      firstFormula: "(9 + 6) − 7.25 ＝ 缺 7.75 瓶 → 2 箱",
      followRule: "第 2–30 天：每天预测先加 6 瓶余量，再扣旧货与在途补整箱"
    }
  };

  function defaultState() {
    return {
      previewPlan: "spare6",     // 'base1' | 'first2' | 'spare6'
      guessH02: "",              // 'first2' | 'spare6' | 'same'
      guessContract: "",         // 'sign_every' | 'no_every'
      revealed: false,
      err: "",
      stageFocus: "h02",         // 'h02' | 'holdout' | 'stress'
      h02Day: 30,                // 1..30（默认看月底，可切第 1/2/4/6/13/30 天）
      model: "tree",             // 'mean7' | 'tree'
      spare: 6,                  // 0 | 6
      floor: 95,                 // 90 | 95 | 98
      filter: "all",             // 'all' | 'miss' | 'earn_less'
      selectedCase: "H124",      // H101..H200
      stressCase: "S01",         // 'S01' | 'S02'
      scheme: "a"                // 'a' (正式选定通栏稿) | 'b' (同宽双栏比选稿)
    };
  }

  function ensureState(stateObj) {
    const target = stateObj && typeof stateObj === "object" ? stateObj : {};
    const def = defaultState();
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(target, k) || target[k] === undefined || target[k] === null) {
        target[k] = v;
      }
    }
    if (!Object.hasOwn(PLAN_DEFS, target.previewPlan)) target.previewPlan = "spare6";
    if (target.model !== "mean7" && target.model !== "tree") target.model = "tree";
    if (target.spare !== 0 && target.spare !== 6) target.spare = 6;
    if (![90, 95, 98].includes(Number(target.floor))) target.floor = 95;
    else target.floor = Number(target.floor);
    const d = Number(target.h02Day);
    target.h02Day = Number.isInteger(d) && d >= 1 && d <= 30 ? d : 30;
    if (!/^H(1\d\d|200)$/.test(String(target.selectedCase))) target.selectedCase = "H124";
    if (target.stressCase !== "S01" && target.stressCase !== "S02") target.stressCase = "S01";
    return target;
  }

  // 把账面在店库存/已售/合计未满足/报废精确映射为 60 格阶梯货架；stock 为 null（缺列）时不猜在店瓶数；图形少画逐项注明
  function buildShelfCells({ stock = null, leftTotal = null, sold = 0, missed = 0, wasted = 0 }) {
    const CAP = 60;
    const gActual = stock === null ? null : Math.max(0, Math.round(stock));
    const wActual = Math.max(0, Math.round(wasted));
    const mActual = Math.max(0, Math.round(missed));
    const sActual = Math.max(0, Math.round(sold));

    let rem = CAP;
    const gShown = gActual === null ? 0 : Math.min(rem, gActual);
    rem -= gShown;
    const wShown = Math.min(rem, wActual);
    rem -= wShown;
    const mShown = Math.min(rem, mActual);
    rem -= mShown;
    const sShown = Math.min(rem, sActual);

    const cells = [
      ...Array(sShown).fill("sold"),
      ...Array(gShown).fill("jar"),
      ...Array(wShown).fill("waste"),
      ...Array(mShown).fill("miss")
    ];

    const parts = [];
    if (gActual === null) {
      parts.push(`余货合计 ${leftTotal ?? 0} 瓶（源表未拆在店与在途，货架未单画在店罐）`);
    } else if (gActual > gShown) {
      parts.push(`在店 ${gActual} 瓶（画 ${gShown} 瓶、${gActual - gShown} 瓶未画）`);
    } else {
      parts.push(`在店 ${gActual} 瓶`);
    }
    if (wActual > 0) {
      parts.push(wActual > wShown ? `报废 ${wActual} 瓶（画 ${wShown} 瓶、${wActual - wShown} 瓶未画）` : `报废 ${wActual} 瓶`);
    }
    if (mActual > 0) {
      parts.push(mActual > mShown ? `合计缺货 ${mActual} 瓶（画 ${mShown} 瓶、${mActual - mShown} 瓶未画）` : `合计缺货 ${mActual} 瓶`);
    }
    if (sActual > 0) {
      parts.push(sActual > sShown ? `已售 ${sActual} 瓶（画 ${sShown} 格、${sActual - sShown} 瓶未画）` : `已售 ${sActual} 瓶`);
    }
    return {
      cells,
      note: `货架 60 格：${parts.join("，")}`
    };
  }

  // 根据当前选择（签前预演策略 vs 签后 H02 / 百月单月 / S01 压力反例）动态生成微缩舞台规格
  function buildStageSpec(st, ctx) {
    const planMeta = PLAN_DEFS[st.previewPlan] || PLAN_DEFS.spare6;

    // 签前严格零剧透：店内只画晨间现货 24 瓶；门外近处只画拟签首单虚线预览箱，后续规则只写在说明牌里（不重复画箱）
    if (!st.revealed) {
      const preCells = [...Array(17).fill("sold"), ...Array(7).fill("jar")];
      const isSpare6 = st.previewPlan === "spare6";
      const fBoxes = planMeta.firstBoxes;
      return {
        focusLabel: `签前预演 · H02 第 1 天晨间（当前查看：${planMeta.name}）`,
        caption: "货架 17 格虚线示意头两天预计耗 16.75 瓶，7 格实罐示意第 3 天晨的预计余货；门外虚线箱仅为首单待签预览，尚未在途。",
        aria: `槐荫小铺签前预演：${planMeta.name}，晨间现货 24 瓶，在途 0 箱，首单拟订 ${fBoxes} 箱`,
        cells: preCells,
        dusk: false,
        spareGuides: isSpare6,
        shelfPlate: {
          head: "晨间在店",
          main: "24 瓶",
          sub: "在途 0 · 第3天晨预计余 7.25 瓶",
          tone: "paper"
        },
        padNear: {
          head: "拟签首单(第3天到)",
          main: `${fBoxes} 箱 · ${fBoxes * 6} 瓶`,
          sub: planMeta.firstFormula,
          boxes: fBoxes,
          wire: true,
          tone: "go"
        },
        padFar: {
          head: "第2–30天规则",
          main: isSpare6 ? "每天目标 +6 瓶" : "恢复目标余量 0",
          sub: isSpare6 ? "先加余量再扣旧货与在途" : "按原树缺口向上补整箱",
          boxes: 0,
          noBox: true,
          tone: isSpare6 ? "go" : "wait"
        }
      };
    }

    // 签后视角 A：压力反例 S01 / S02（读取 end_stock 与 in_transit；缺列时只标合计 left，绝不猜）
    if (st.stageFocus === "stress" && ctx.dataset?.extras?.has(st.stressCase)) {
      const exMap = ctx.dataset.extras.get(st.stressCase);
      const comboKey = `${st.model}_${st.spare}`;
      const cur = exMap.get(comboKey) || exMap.get("mean7_6");
      const base0 = exMap.get(`${cur.model}_0`);
      const missedTotal = Math.max(0, cur.demand - cur.sold);
      const floorTarget = Math.ceil((cur.demand * st.floor) / 100);
      const gapToFloor = Math.max(0, floorTarget - cur.sold);
      const shelf = buildShelfCells({
        stock: cur.hasSplit ? cur.endStock : null,
        leftTotal: cur.left,
        sold: cur.sold,
        missed: missedTotal,
        wasted: cur.wasted
      });
      const transitBoxes = cur.hasSplit ? Math.floor(cur.inTransit / 6) : 0;
      const transitRem = cur.hasSplit ? cur.inTransit % 6 : 0;
      const netDiff = base0 ? cur.net - base0.net : 0;
      const transitNote = cur.hasSplit
        ? `门外在途 ${transitBoxes} 整箱（${cur.inTransit} 瓶${transitRem ? `，含散数 ${transitRem} 瓶` : ""}）`
        : `在店+在途合计 ${cur.left} 瓶（源表未拆列，门外不猜箱数）`;
      return {
        focusLabel: `压力反例现场 · ${cur.case}（${MODEL_META[cur.model].name} + 余量 ${cur.spare} 瓶）`,
        caption: `${cur.case} 期末：${shelf.note}；${transitNote}；距 ${st.floor}% 合同线差 ${gapToFloor} 瓶（首单曾订 ${cur.first} 箱，已结算不重复画）。`,
        aria: `${cur.case} 压力情景打烊图：实售 ${cur.sold} 瓶，合计缺货 ${missedTotal} 瓶，距 ${st.floor}% 线差 ${gapToFloor} 瓶，报废 ${cur.wasted} 瓶，净增 ${cur.net} 元`,
        cells: shelf.cells,
        dusk: true,
        spareGuides: cur.spare === 6,
        shelfPlate: {
          head: `${cur.case} 报废`,
          main: `${cur.wasted} 瓶`,
          sub: cur.hasSplit
            ? `在店 ${cur.endStock} 瓶 · 合计缺货 ${missedTotal} 瓶`
            : `实售 ${cur.sold}/${cur.demand} · 合计缺货 ${missedTotal} 瓶`,
          tone: cur.wasted > 0 ? "short" : "paper"
        },
        padNear: cur.hasSplit
          ? {
              head: "期末在途",
              main: `${transitBoxes} 箱 (${cur.inTransit} 瓶)`,
              sub: `在店 ${cur.endStock} + 在途 ${cur.inTransit} ＝ 余 ${cur.left} 瓶`,
              boxes: transitBoxes,
              wire: false,
              tone: "paper"
            }
          : {
              head: "期末余货合计",
              main: `${cur.left} 瓶`,
              sub: "含在店与在途（未拆分明细）",
              boxes: 0,
              wire: false,
              tone: "paper"
            },
        padFar: {
          head: "月末净增",
          main: `${fmtSignedMoney(cur.net)} 元`,
          sub: base0 && cur.spare === 6 ? `较余量 0：${fmtSignedMoney(netDiff)} 元 · 差${st.floor}%线 ${gapToFloor} 瓶` : `差 ${st.floor}% 线 ${gapToFloor} 瓶`,
          boxes: 0,
          noBox: true,
          tone: netDiff < 0 ? "short" : "go"
        }
      };
    }

    // 签后视角 B：100 个新合成月中的选中月（读取 end_stock 与 in_transit；分开合计缺货与差合同线）
    if (st.stageFocus === "holdout" && ctx.stats) {
      const comboKey = `${st.model}_${st.spare}`;
      const combo = ctx.stats.byCombo[comboKey];
      const item = combo.items.find(x => x.case === st.selectedCase) || combo.items[0];
      const missedTotal = Math.max(0, item.demand - item.sold);
      const gapToFloor = Math.max(0, item.target - item.sold);
      const shelf = buildShelfCells({
        stock: item.hasSplit ? item.endStock : null,
        leftTotal: item.left,
        sold: item.sold,
        missed: missedTotal,
        wasted: item.wasted
      });
      const transitBoxes = item.hasSplit ? Math.floor(item.inTransit / 6) : 0;
      const floorNote = item.ok
        ? (item.diffBottles === 0 ? `刚好压 ${st.floor}% 合同线` : `超 ${st.floor}% 合同线 ${item.diffBottles} 瓶`)
        : `距 ${st.floor}% 合同线差 ${gapToFloor} 瓶`;
      const transitNote = item.hasSplit
        ? `门外在途 ${transitBoxes} 整箱（${item.inTransit} 瓶）`
        : `在店+在途合计 ${item.left} 瓶（源表未拆列，门外不猜箱数）`;
      return {
        focusLabel: `百月抽查现场 · ${item.case}（${combo.short} · ${st.floor}% 服务线）`,
        caption: `${item.case} 期末：${shelf.note}；${transitNote}；${floorNote}（全月合计未满足 ${missedTotal} 瓶；首单曾订 ${item.first} 箱，不重复画）。`,
        aria: `${item.case} ${combo.label}：实售 ${item.sold} 瓶，全月未满足 ${missedTotal} 瓶，${floorNote}，净增 ${item.net} 元`,
        cells: shelf.cells,
        dusk: true,
        spareGuides: st.spare === 6,
        shelfPlate: {
          head: `${item.case} 满足率`,
          main: fmtPct(item.sold, item.demand),
          sub: `${floorNote} · 合计缺货 ${missedTotal} 瓶`,
          tone: item.ok ? "go" : "short"
        },
        padNear: item.hasSplit
          ? {
              head: "期末在途",
              main: `${transitBoxes} 箱 (${item.inTransit} 瓶)`,
              sub: `在店 ${item.endStock} + 在途 ${item.inTransit} ＝ 余 ${item.left} 瓶`,
              boxes: transitBoxes,
              wire: false,
              tone: "paper"
            }
          : {
              head: "期末余货合计",
              main: `${item.left} 瓶`,
              sub: "含在店与在途（未拆分明细）",
              boxes: 0,
              wire: false,
              tone: "paper"
            },
        padFar: {
          head: "本月净增",
          main: `${fmtSignedMoney(item.net)} 元`,
          sub: `${combo.short} · 报废 ${item.wasted} 瓶`,
          boxes: 0,
          noBox: true,
          tone: item.ok ? "go" : "paper"
        }
      };
    }

    // 签后默认视角 C：H02 三本账在所选日期（第 1..30 天）的实时铺面（门外只画在途总箱数，净增只写在说明牌里）
    const book = ctx.h02[st.previewPlan] || ctx.h02.spare6;
    const dRow = book.daily[st.h02Day - 1];
    const isEnd = st.h02Day === 30;
    const totalMissed30 = Math.max(0, book.demand - book.sold);
    const shelf = buildShelfCells({
      stock: dRow.stock,
      leftTotal: dRow.left,
      sold: isEnd ? book.sold : dRow.sold,
      missed: isEnd ? totalMissed30 : dRow.missed,
      wasted: isEnd ? book.wasted : dRow.wasted
    });
    const transitBoxes = Math.floor(dRow.transit / 6);
    const h02Target95 = Math.ceil((book.demand * 95) / 100);
    const h02FloorTxt = book.sold >= h02Target95
      ? `超 95% 线 ${book.sold - h02Target95} 瓶`
      : `距 95% 线差 ${h02Target95 - book.sold} 瓶`;
    return {
      focusLabel: `H02 核单现场 · ${planMeta.name} · 第 ${st.h02Day} 天${isEnd ? "（月底清算）" : "打烊"}`,
      caption: `H02 第 ${st.h02Day} 天：${shelf.note}；门外在途共 ${transitBoxes} 箱（${dRow.transit} 瓶，已含当日新签的 ${dRow.boxes} 箱）${isEnd ? `；全月${h02FloorTxt}` : ""}。`,
      aria: `H02 ${planMeta.name} 第 ${st.h02Day} 天：在店 ${dRow.stock} 瓶，门外在途 ${transitBoxes} 箱，累计净增 ${dRow.delta} 元`,
      cells: shelf.cells,
      dusk: true,
      spareGuides: st.previewPlan === "spare6",
      shelfPlate: {
        head: isEnd ? "全月实售" : `第${st.h02Day}天实售`,
        main: isEnd ? `${book.sold} / ${book.demand} 瓶` : `${dRow.sold} / ${dRow.wanted} 瓶`,
        sub: isEnd
          ? `在店 ${dRow.stock} 瓶 · ${h02FloorTxt}（合计缺货 ${totalMissed30} 瓶）`
          : `在店 ${dRow.stock} 瓶 · 当日未满足 ${dRow.missed} 瓶`,
        tone: (isEnd ? book.sold < h02Target95 : dRow.missed > 0) ? "short" : "paper"
      },
      padNear: {
        head: isEnd ? "期末在途" : `第${st.h02Day}天在途`,
        main: `${transitBoxes} 箱 (${dRow.transit} 瓶)`,
        sub: `含当日签单 ${dRow.boxes} 箱 · 在店+在途共 ${dRow.left} 瓶`,
        boxes: transitBoxes,
        wire: false,
        tone: "paper"
      },
      padFar: {
        head: isEnd ? "月末净增" : "累计净增",
        main: `${fmtSignedMoney(dRow.delta)} 元`,
        sub: isEnd ? `全月共订 ${book.boxes} 箱` : `截至第 ${st.h02Day} 天清算口径`,
        boxes: 0,
        noBox: true,
        tone: "go"
      }
    };
  }

  function renderStageBlock(st, ctx) {
    const spec = buildStageSpec(st, ctx);
    const focusSwitch = st.revealed
      ? `<div class="ls-leg-items" role="group" aria-label="切换主图观察现场">
          <button type="button" class="ls-link-btn" data-ls-stage="h02" aria-pressed="${st.stageFocus === "h02"}">看 H02 三单</button>
          <button type="button" class="ls-link-btn" data-ls-stage="holdout" aria-pressed="${st.stageFocus === "holdout"}">看 ${esc(st.selectedCase)} 现场</button>
          <button type="button" class="ls-link-btn" data-ls-stage="stress" aria-pressed="${st.stageFocus === "stress"}">看 ${esc(st.stressCase)} 反例</button>
        </div>`
      : `<span>点下方三份策略单，预演门外待签箱数与后续规则</span>`;

    return `
      <div class="ls-stage-wrap">
        <div class="ls-stage-top">
          <span class="ls-stage-focus">${esc(spec.focusLabel)}</span>
          ${focusSwitch}
        </div>
        <div class="ls-stage-svg-box">
          ${renderStageSvg(spec)}
          ${renderStagePins()}
        </div>
        ${renderStagePlates(spec)}
        <div class="ls-stage-legend">
          <div class="ls-leg-items" aria-hidden="true">
            <span class="ls-leg"><i class="ls-sw ls-sw-jar"></i>在店可售罐</span>
            <span class="ls-leg"><i class="ls-sw ls-sw-plan"></i>待签/目标余量框</span>
            <span class="ls-leg"><i class="ls-sw ls-sw-crate"></i>在途实木箱(6瓶)</span>
            <span class="ls-leg"><i class="ls-sw ls-sw-miss"></i>未满足缺口</span>
            <span class="ls-leg"><i class="ls-sw ls-sw-waste"></i>到期报废</span>
          </div>
          <span>${esc(spec.caption)}</span>
        </div>
      </div>
    `;
  }

  function renderPlanTabs(st) {
    return `
      <div class="ls-plan-strip" role="group" aria-label="切换查看 H02 三份订单策略">
        ${Object.values(PLAN_DEFS).map(p => `
          <button type="button" class="ls-plan-tab" data-ls-plan="${p.id}" aria-pressed="${st.previewPlan === p.id}">
            <span class="ls-plan-tag">${esc(p.tag)}</span>
            <strong class="ls-plan-name">${esc(p.name)}</strong>
            <span class="ls-plan-rule"><strong>后续：</strong>${esc(p.followRule)}</span>
          </button>
        `).join("")}
      </div>
    `;
  }

  // 签前画面：严格零剧透，精简讲清目标余量补货顺序与两张两箱订单各自的后续策略，再让读者猜并签字
  function renderPreSign(st) {
    const colCls = id => (st.previewPlan === id ? ' class="is-focus-col"' : "");
    return `
      <div class="ls-formula-bar">
        <strong>补货顺序：目标余量先加入预测，再扣可售旧货与在途，最后按 6 瓶整箱向上取整。</strong>
        <span class="ls-formula-eq">缺口 ＝ max(0，到货日预测 ＋ 目标余量 − 预计到货日可售旧货与在途)　→　订箱 ＝ ⌈缺口 ÷ 6⌉</span>
        <span>余货够抵时可订 0 箱，受可用款上限约束——<strong>不能理解成每天无条件多买一箱</strong>。</span>
      </div>

      <div class="ls-table-wrap">
        <table class="ls-sheet" aria-label="H02 第 1 天开门前已知条件与三份订单策略对照（单位：瓶、箱、元）">
          <thead>
            <tr>
              <th scope="col">H02 开门前已知</th>
              <th scope="col"${colCls("base1")}>原树基准</th>
              <th scope="col"${colCls("first2")}>甲单 · 只改首单</th>
              <th scope="col"${colCls("spare6")}>乙单 · 持续余量</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">起点与首日树预测</th>
              <td${colCls("base1")}>24 瓶 · 今 7.75/明 9/后 9</td>
              <td${colCls("first2")}>24 瓶 · 今 7.75/明 9/后 9</td>
              <td${colCls("spare6")}>24 瓶 · 今 7.75/明 9/后 9</td>
            </tr>
            <tr>
              <th scope="row">第 3 天晨预计旧货</th>
              <td${colCls("base1")}>24 − 16.75 ＝ 7.25 瓶</td>
              <td${colCls("first2")}>24 − 16.75 ＝ 7.25 瓶</td>
              <td${colCls("spare6")}>24 − 16.75 ＝ 7.25 瓶</td>
            </tr>
            <tr>
              <th scope="row">首日目标与缺口</th>
              <td${colCls("base1")}>9 + 0 − 7.25 ＝ 缺 1.75</td>
              <td${colCls("first2")}>首日人工指定改填两箱</td>
              <td${colCls("spare6")}>9 + 6 − 7.25 ＝ 缺 7.75</td>
            </tr>
            <tr class="ls-strong-row">
              <th scope="row">第 1 天首单</th>
              <td${colCls("base1")}><span class="ls-big-num">1 箱</span>（36 元）</td>
              <td${colCls("first2")}><span class="ls-big-num">2 箱</span>（72 元）</td>
              <td${colCls("spare6")}><span class="ls-big-num">2 箱</span>（72 元）</td>
            </tr>
            <tr>
              <th scope="row">第 2–30 天后续策略</th>
              <td${colCls("base1")}><strong>全程余量 0</strong>（原树补箱）</td>
              <td${colCls("first2")}><strong>恢复原树（余量 0）</strong></td>
              <td${colCls("spare6")}><strong>每天持续加 6 瓶目标余量</strong></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="ls-gate">
        <fieldset class="ls-q">
          <legend><span class="ls-q-step">判断 ①</span>H02 同一批 30 天客流下，甲单和乙单首日都填 2 箱，月底清算（余货每瓶按 2 元计）哪张单净资产增得更多？</legend>
          <div class="ls-opts">
            <label class="ls-opt${st.guessH02 === "first2" ? " is-on" : ""}">
              <input type="radio" name="ls-guess-h02" value="first2" data-ls-guess="guessH02"${st.guessH02 === "first2" ? " checked" : ""}>
              <span class="ls-opt-text">
                <b>甲单更高（只改首单两箱）</b>
                <small>首单填 2 箱，第 2–30 天恢复原树（目标余量 0）</small>
              </span>
            </label>
            <label class="ls-opt${st.guessH02 === "spare6" ? " is-on" : ""}">
              <input type="radio" name="ls-guess-h02" value="spare6" data-ls-guess="guessH02"${st.guessH02 === "spare6" ? " checked" : ""}>
              <span class="ls-opt-text">
                <b>乙单更高（每天目标 +6 瓶）</b>
                <small>首单 2 箱，第 2–30 天持续把 6 瓶余量加进目标</small>
              </span>
            </label>
            <label class="ls-opt${st.guessH02 === "same" ? " is-on" : ""}">
              <input type="radio" name="ls-guess-h02" value="same" data-ls-guess="guessH02"${st.guessH02 === "same" ? " checked" : ""}>
              <span class="ls-opt-text">
                <b>两单一样高</b>
                <small>首单都已补成 2 箱，后续 29 天结果相同</small>
              </span>
            </label>
          </div>
        </fieldset>

        <fieldset class="ls-q">
          <legend><span class="ls-q-step">判断 ②</span>把「三层树 + 每天 6 瓶目标余量」放到 100 个独立合成新月（H101–H200），敢签「每个月实售都不少于当月需求 95%」的合同吗？</legend>
          <div class="ls-opts is-two">
            <label class="ls-opt${st.guessContract === "sign_every" ? " is-on" : ""}">
              <input type="radio" name="ls-guess-ct" value="sign_every" data-ls-guess="guessContract"${st.guessContract === "sign_every" ? " checked" : ""}>
              <span class="ls-opt-text">
                <b>敢签逐月 95% 合同</b>
                <small>认为三层树配 6 瓶目标余量足以让 100 个月逐月过线</small>
              </span>
            </label>
            <label class="ls-opt${st.guessContract === "no_every" ? " is-on" : ""}">
              <input type="radio" name="ls-guess-ct" value="no_every" data-ls-guess="guessContract"${st.guessContract === "no_every" ? " checked" : ""}>
              <span class="ls-opt-text">
                <b>不敢签逐月 95% 合同</b>
                <small>认为只能签百月合计，单月仍可能跌破 95% 门槛</small>
              </span>
            </label>
          </div>
        </fieldset>

        ${st.err ? `<p class="ls-err" id="ls-gate-err" role="alert" tabindex="-1">${esc(st.err)}</p>` : ""}

        <div class="ls-sign-bar">
          <button type="button" class="ls-sign-btn" data-ls-reveal>签字封存并揭晓账本</button>
          <span class="ls-sign-hint">签前不用未来客流；揭晓后可逐日对单、改判或清空重来。</span>
        </div>
      </div>
    `;
  }

  // 揭晓后第一幕：H02 原树 1472、只改首单 1424、持续余量 1552 三本账对照与后续订单逐日追因
  function renderH02Section(st, ctx) {
    const { base1, first2, spare6 } = ctx.h02;
    const colCls = id => (st.previewPlan === id ? ' class="is-focus-col"' : "");

    const d = st.h02Day;
    const r0 = base1.daily[d - 1];
    const rA = first2.daily[d - 1];
    const rB = spare6.daily[d - 1];

    // 算出甲单与乙单、原树与乙单在 30 天里的订箱关系，直观打破“每天多买一箱”的误解
    let sameBoxDays = 0, lessBoxDays = 0, moreBoxDays = 0;
    for (let i = 0; i < 30; i++) {
      const diff = spare6.daily[i].boxes - base1.daily[i].boxes;
      if (diff === 0) sameBoxDays++;
      else if (diff < 0) lessBoxDays++;
      else moreBoxDays++;
    }

    function explainH02Day(day) {
      if (day === 1) {
        return `第 1 天早上：甲单与乙单首单都签 2 箱（12 瓶在途，第 3 天早到），原树签 1 箱（6 瓶在途）。当天需求 12 瓶，三家都先卖期初旧货 12 瓶，打烊在店均剩 12 瓶；区别全在第 2 天起怎么看待门外那 12 瓶在途货。`;
      }
      if (day === 2) {
        return `第 2 天早上（第一次下单不同）：甲单和乙单都有 12 瓶在途，扣完今明预测（8.7、8.7 瓶）后，第 4 天晨预计可售余货升至 6.6 瓶。甲单恢复余量 0，缺口 9.67 − 6.6 ＝ 3.07 瓶，只需订 1 箱。乙单目标先加 6 瓶余量（9.67 + 6 − 6.6 ＝ 缺 9.07 瓶），继续签 2 箱。`;
      }
      if (day === 4) {
        return `第 4 天打烊（缩单连锁断货）：当天需求 16 瓶。甲单因第 2 天缩成 1 箱，今早只到 6 瓶，连同余货共售出 8 瓶（断货少卖 8 瓶），且“实售 8 瓶”被写进次日回归树训练样本；乙单到货 12 瓶，连同 2 瓶旧货卖出 14 瓶。`;
      }
      if (day === 6) {
        return `第 6 天早上（证明并非每天多买一箱）：乙单前几日到货充足，预计第 8 天开卖前可售余货已有 11 瓶；目标 8.75 + 6 ＝ 14.75 瓶，扣掉 11 瓶仅缺 3.75 瓶 → 只签 1 箱，与原树和甲单箱数完全一样。`;
      }
      if (day === 13) {
        return `第 13 天打烊（历史样本连锁影响）：甲单受前期缺货日实售偏低影响，第 11 天比原树少订 1 箱（2 箱对 3 箱），导致第 13 天需求 19 瓶时只卖出 12 瓶（原树与乙单均售出 18 瓶）。`;
      }
      if (day === 30) {
        return `第 30 天月底清算：甲单（只改首单两箱、第 2 天起恢复原树）全月共订 ${first2.boxes} 箱，与原树（${base1.boxes} 箱）总进货箱数相同，却少卖 6 瓶、月底多留 6 瓶 2 元清算货，净增 1,424 元（较原树 1,472 元少 48 元）。乙单（每天目标 +6 瓶）全月共订 ${spare6.boxes} 箱（30 天仅比原树多订 ${spare6.boxes - base1.boxes} 箱），实售 401 瓶过 95% 线，净增 1,552 元（较甲单多 128 元，较原树多 80 元）。`;
      }
      return `第 ${day} 天核对：原树订 ${r0.boxes} 箱（售 ${r0.sold}/${r0.wanted} 瓶，累计净增 ${fmtSignedMoney(r0.delta)} 元）；甲单订 ${rA.boxes} 箱（售 ${rA.sold}/${rA.wanted} 瓶，累计 ${fmtSignedMoney(rA.delta)} 元）；乙单预计可售 ${fmtQty(rB.available)} 瓶、加 6 瓶余量后缺 ${fmtQty(rB.gap)} 瓶 → 订 ${rB.boxes} 箱（售 ${rB.sold}/${rB.wanted} 瓶，累计 ${fmtSignedMoney(rB.delta)} 元）。`;
    }

    const keyDays = [
      [1, "第 1 天 · 同签两箱"],
      [2, "第 2 天 · 次日分叉"],
      [4, "第 4 天 · 断货入样本"],
      [6, "第 6 天 · 余货够不加箱"],
      [13, "第 13 天 · 连锁少卖"],
      [30, "第 30 天 · 月底清算"]
    ];

    return `
      <h2 class="ls-sec-title">第一幕 · H02 两张“首单两箱”订单与原树对照</h2>
      <p class="ls-sub-note">1,424 元是 H02 只把首单改填两箱、第 2 天起恢复原树的既有月账（<strong>单列对照，不计入下方 100 个新合成月</strong>）。与每天保留 6 瓶目标余量的 1,552 元并排核对，差出的 <strong>+128 元</strong>来自第 2–30 天的后续订单：</p>

      <div class="ls-table-wrap">
        <table class="ls-sheet" aria-label="H02 三十天清算三本账对照表（单位：箱、瓶、元）">
          <thead>
            <tr>
              <th scope="col">H02 整月（需求 406 瓶）</th>
              <th scope="col"${colCls("base1")}>原树基准（1 箱）</th>
              <th scope="col"${colCls("first2")}>甲单 · 只改首单</th>
              <th scope="col"${colCls("spare6")}>乙单 · 持续 +6 瓶</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">第 1 天首单</th>
              <td${colCls("base1")}>1 箱（6 瓶）</td>
              <td${colCls("first2")}><strong>2 箱（12 瓶）</strong></td>
              <td${colCls("spare6")}><strong>2 箱（12 瓶）</strong></td>
            </tr>
            <tr>
              <th scope="row">第 2–30 天后续订货</th>
              <td${colCls("base1")}>${base1.afterFirstBoxes} 箱（余量 0）</td>
              <td${colCls("first2")}>${first2.afterFirstBoxes} 箱（恢复余量 0）</td>
              <td${colCls("spare6")}><strong>${spare6.afterFirstBoxes} 箱（持续 +6 瓶）</strong></td>
            </tr>
            <tr>
              <th scope="row">全月总订箱</th>
              <td${colCls("base1")}>${base1.boxes} 箱</td>
              <td${colCls("first2")}>${first2.boxes} 箱（与原树同）</td>
              <td${colCls("spare6")}>${spare6.boxes} 箱（仅多 ${spare6.boxes - base1.boxes} 箱）</td>
            </tr>
            <tr>
              <th scope="row">全月实售（满足率）</th>
              <td${colCls("base1")}>${base1.sold} 瓶（${fmtPct(base1.sold, base1.demand)}）</td>
              <td${colCls("first2")}><span class="neg">${first2.sold} 瓶（${fmtPct(first2.sold, first2.demand)}）</span></td>
              <td${colCls("spare6")}><strong class="pos">${spare6.sold} 瓶（${fmtPct(spare6.sold, spare6.demand)}）</strong></td>
            </tr>
            <tr>
              <th scope="row">全月合计未满足（缺货）</th>
              <td${colCls("base1")}>${base1.demand - base1.sold} 瓶</td>
              <td${colCls("first2")}>${first2.demand - first2.sold} 瓶</td>
              <td${colCls("spare6")}>${spare6.demand - spare6.sold} 瓶</td>
            </tr>
            <tr>
              <th scope="row">距 95% 合同线（需 386 瓶）</th>
              <td${colCls("base1")}><span class="neg">未过（差 ${386 - base1.sold} 瓶）</span></td>
              <td${colCls("first2")}><span class="neg">未过（差 ${386 - first2.sold} 瓶）</span></td>
              <td${colCls("spare6")}><strong class="pos">达标（超 ${spare6.sold - 386} 瓶）</strong></td>
            </tr>
            <tr>
              <th scope="row">期末余货（在店+在途）</th>
              <td${colCls("base1")}>${base1.left} 瓶（店 ${base1.stock}+途 ${base1.transit}）</td>
              <td${colCls("first2")}>${first2.left} 瓶（店 ${first2.stock}+途 ${first2.transit}）</td>
              <td${colCls("spare6")}>${spare6.left} 瓶（店 ${spare6.stock}+途 ${spare6.transit}）</td>
            </tr>
            <tr class="ls-strong-row">
              <th scope="row">月末净资产增量</th>
              <td${colCls("base1")}><span class="ls-big-num">${fmtMoney(base1.net)} 元</span></td>
              <td${colCls("first2")}><span class="ls-big-num neg">${fmtMoney(first2.net)} 元</span></td>
              <td${colCls("spare6")}><span class="ls-big-num pos">${fmtMoney(spare6.net)} 元</span></td>
            </tr>
            <tr>
              <th scope="row">较原树（1,472 元）差额</th>
              <td${colCls("base1")}>基准 0 元</td>
              <td${colCls("first2")}><strong class="neg">${fmtSignedMoney(first2.net - base1.net)} 元</strong></td>
              <td${colCls("spare6")}><strong class="pos">${fmtSignedMoney(spare6.net - base1.net)} 元</strong><span class="ls-par"><i>（</i>较甲单 <strong class="pos">+128 元</strong><i>）</i></span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="ls-formula-bar">
        <strong>为什么乙单 30 天只多订了 ${spare6.boxes - base1.boxes} 箱（69 对 61 箱），而不是多买 30 箱？</strong>
        <span>因为那 6 瓶目标余量一旦买进店里或走在路上，只要没卖掉，第二天算缺口时就会作为「预计可售旧货与在途货」被扣回。H02 全月 30 天里，乙单与原树有 <b>${sameBoxDays} 天订箱相同</b>、<b>${lessBoxDays} 天反而少订 1 箱</b>，仅 <b>${moreBoxDays} 天补足了缺口箱数</b>。</span>
      </div>

      <div class="ls-day-inspector" aria-label="H02 三本账逐日订单与缺口核查">
        <div class="ls-day-bar">
          <div class="ls-day-jumps" role="group" aria-label="直达 H02 关键转折日">
            ${keyDays.map(([num, label]) => `
              <button type="button" class="ls-chip" data-ls-day="${num}" aria-pressed="${d === num}">${esc(label)}</button>
            `).join("")}
          </div>
          <div class="ls-day-step">
            <button type="button" class="ls-step-btn" data-ls-day-step="-1" aria-label="查看前一天"${d <= 1 ? " disabled" : ""}>‹</button>
            <select class="ls-day-select" data-ls-day-select aria-label="选择 H02 核账日期">
              ${Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}"${d === i + 1 ? " selected" : ""}>第 ${i + 1} 天</option>`).join("")}
            </select>
            <button type="button" class="ls-step-btn" data-ls-day-step="1" aria-label="查看后一天"${d >= 30 ? " disabled" : ""}>›</button>
          </div>
        </div>

        <p class="ls-day-explain" aria-live="polite"><strong>第 ${d} 天（当日真实需求 ${r0.wanted} 瓶）：</strong>${esc(explainH02Day(d))}</p>

        <div class="ls-table-wrap">
          <table class="ls-sheet" aria-label="H02 第 ${d} 天三本账算式与打烊对照">
            <thead>
              <tr>
                <th scope="col">第 ${d} 天单日明细</th>
                <th scope="col"${colCls("base1")}>原树基准</th>
                <th scope="col"${colCls("first2")}>甲单 · 只改首单</th>
                <th scope="col"${colCls("spare6")}>乙单 · 持续 +6 瓶</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">晨间在店 / 已在途</th>
                <td${colCls("base1")}>${r0.openStock} 瓶 / ${r0.openTransit} 瓶</td>
                <td${colCls("first2")}>${rA.openStock} 瓶 / ${rA.openTransit} 瓶</td>
                <td${colCls("spare6")}>${rB.openStock} 瓶 / ${rB.openTransit} 瓶</td>
              </tr>
              <tr>
                <th scope="row">第 ${d + 2} 天预测 ＋ 目标余量</th>
                <td${colCls("base1")}>${fmtQty(r0.path[2])} + 0 ＝ ${fmtQty(r0.path[2])} 瓶</td>
                <td${colCls("first2")}>${d === 1 ? "人工固定签 2 箱" : `${fmtQty(rA.path[2])} + 0 ＝ ${fmtQty(rA.path[2])} 瓶`}</td>
                <td${colCls("spare6")}>${fmtQty(rB.path[2])} + 6 ＝ ${fmtQty(rB.targetNeed)} 瓶</td>
              </tr>
              <tr>
                <th scope="row">扣到货晨可售 → 缺口</th>
                <td${colCls("base1")}>扣 ${fmtQty(r0.available)} → 缺 ${fmtQty(r0.gap)} 瓶</td>
                <td${colCls("first2")}>扣 ${fmtQty(rA.available)} → ${d === 1 ? "改填 2 箱" : `缺 ${fmtQty(rA.gap)} 瓶`}</td>
                <td${colCls("spare6")}>扣 ${fmtQty(rB.available)} → 缺 ${fmtQty(rB.gap)} 瓶</td>
              </tr>
              <tr class="ls-strong-row">
                <th scope="row">当日签单（整箱向上取整）</th>
                <td${colCls("base1")}>${r0.boxes} 箱（${r0.boxes * 6} 瓶）</td>
                <td${colCls("first2")}>${rA.boxes} 箱（${rA.boxes * 6} 瓶）</td>
                <td${colCls("spare6")}>${rB.boxes} 箱（${rB.boxes * 6} 瓶）</td>
              </tr>
              <tr>
                <th scope="row">当日实售 / 打烊累计净增</th>
                <td${colCls("base1")}>售 ${r0.sold} 瓶 / ${fmtSignedMoney(r0.delta)} 元</td>
                <td${colCls("first2")}>售 ${rA.sold} 瓶 / ${fmtSignedMoney(rA.delta)} 元</td>
                <td${colCls("spare6")}>售 ${rB.sold} 瓶 / ${fmtSignedMoney(rB.delta)} 元</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }


  function renderVerdictBanner(st, ctx) {
    const { base1, first2, spare6 } = ctx.h02;
    const stats95 = ctx.dataset ? computeHoldoutStats(ctx.dataset, 95) : null;
    const t6At95 = stats95?.byCombo?.tree_6;
    const missed95 = t6At95 ? t6At95.items.filter(x => !x.ok) : [];
    const missed95Summary = missed95
      .map(x => `${x.case}（售 ${x.sold}/${x.demand} 瓶，差 95% 线 ${Math.abs(x.diffBottles)} 瓶）`)
      .join("、");

    const ok1 = st.guessH02 === "spare6";
    const ok2 = st.guessContract === "no_every";

    const msg1 = ok1
      ? `判断 ① 吻合：同是首单两箱，乙单（每天目标 +6 瓶）月末净增 ${fmtMoney(spare6.net)} 元，比甲单（只改首单、第 2 天起恢复原树）的 ${fmtMoney(first2.net)} 元多赚 +${fmtMoney(spare6.net - first2.net)} 元（原树首单 1 箱为 ${fmtMoney(base1.net)} 元）。`
      : `判断 ① 核对：你选了「${st.guessH02 === "first2" ? "甲单更高" : "两单一样高"}」。实际乙单（每天目标 +6 瓶）净增 ${fmtMoney(spare6.net)} 元；甲单（只改首单两箱、第 2 天起恢复原树）第二天自动缩回 1 箱致第 4 天断货，月末仅 ${fmtMoney(first2.net)} 元（比原树 ${fmtMoney(base1.net)} 元还少 48 元）。`;

    const msg2 = t6At95
      ? (ok2
          ? `判断 ② 吻合：在 H101–H200 共 100 个新合成月里，「三层树 + 6 瓶余量」合并总满足率达 ${t6At95.pooledRate.toFixed(2)}%，但逐月过 95% 线为 ${t6At95.passCount} / ${t6At95.count} 个月——${missed95Summary}，仍不能签“每月必达 95%”的硬合同。`
          : `判断 ② 核对：你选了「敢签逐月 95% 合同」。实际「三层树 + 6 瓶余量」虽拿到 ${t6At95.pooledRate.toFixed(2)}% 的百月合计满足率，但逐月达标为 ${t6At95.passCount} / ${t6At95.count} 个月——${missed95Summary}未过线，且遇 S01 骤旺骤冷会加剧报废。`)
      : "判断 ② 核对：待载入 100 个新合成月记录。";

    return `
      <div class="ls-verdict-box${ok1 && ok2 ? "" : " is-mixed"}" role="status">
        <div class="ls-verdict-head">
          <strong>${ok1 && ok2 ? "两项签前判断全部对上账本" : "账本已揭晓 · 对照两项签前判断"}</strong>
          <div class="ls-verdict-acts">
            <button type="button" class="ls-link-btn" data-ls-rejudge>修改判断（带原选返回）</button>
            <button type="button" class="ls-link-btn" data-ls-reset>清空重来</button>
          </div>
        </div>
        <ul class="ls-verdict-list">
          <li>${esc(msg1)}</li>
          <li>${esc(msg2)}</li>
        </ul>
      </div>
    `;
  }

  // 揭晓后第二幕：100 个新合成月（H101–H200）× 两种预测 × 两档余量 × 可变服务线
  function renderHoldoutSection(st, ctx) {
    if (!ctx.stats || !ctx.dataset) {
      return `
        <h2 class="ls-sec-title">第二幕 · 100 个新合成月的服务线核验</h2>
        <p class="ls-err" role="alert">未接收到完整的 H101–H200 数据行，暂无法计算百月统计。请核对随书成绩表是否完整。</p>
      `;
    }

    const stats = ctx.stats;
    const activeKey = `${st.model}_${st.spare}`;
    const activeCombo = stats.byCombo[activeKey];
    const baseZeroCombo = stats.byCombo[`${st.model}_0`];
    const spare6Combo = stats.byCombo[`${st.model}_6`];
    const sparePair = st.model === "tree" ? stats.treeSpareEffect : stats.meanSpareEffect;

    // 计算当前组合下的筛选集合
    const zeroMap = new Map(baseZeroCombo.items.map(x => [x.case, x]));
    const sixMap = new Map(spare6Combo.items.map(x => [x.case, x]));

    const missList = activeCombo.items.filter(x => !x.ok);
    const earnLessList = spare6Combo.items.filter(x => x.net < (zeroMap.get(x.case)?.net ?? x.net));

    const matchFilter = item => {
      if (st.filter === "miss") return !item.ok;
      if (st.filter === "earn_less") {
        const n6 = sixMap.get(item.case)?.net ?? 0;
        const n0 = zeroMap.get(item.case)?.net ?? 0;
        return n6 < n0;
      }
      return true;
    };

    const selectedMonthObj =
      ctx.dataset.months.find(m => m.id === st.selectedCase) || ctx.dataset.months[23]; // H124

    // 按当前服务线 st.floor 实时计算树+6 在 H124 / H167 的距线瓶数，杜绝切换 90% 或 98% 后误导
    const chaseBtnLabel = caseCode => {
      const it = stats.byCombo.tree_6.items.find(x => x.case === caseCode);
      if (!it) return `追 ${caseCode}`;
      const status = it.ok
        ? (it.diffBottles === 0 ? `压 ${st.floor}% 线` : `超 ${st.floor}% 线 ${it.diffBottles} 瓶`)
        : `差 ${st.floor}% 线 ${Math.abs(it.diffBottles)} 瓶`;
      return `追 ${caseCode}（树+6 ${status}）`;
    };

    // 单月四组详单行（分开合计未满足与差合同线；有 end_stock/in_transit 时拆分在店与在途，缺列只标合计）
    const monthDetailRows = stats.combos.map(c => {
      const item = stats.byCombo[c.key].items.find(x => x.case === selectedMonthObj.id);
      const isCur = c.key === activeKey;
      const unmetTotal = Math.max(0, item.demand - item.sold);
      const gapTxt = item.ok
        ? (item.diffBottles === 0 ? "刚好压线" : `超线 +${item.diffBottles} 瓶`)
        : `差 ${Math.abs(item.diffBottles)} 瓶`;
      const stockDetail = item.hasSplit
        ? `余 ${item.left} 瓶（店 ${item.endStock} + 途 ${item.inTransit}）`
        : `余货合计 ${item.left} 瓶（含店与途）`;
      const checkFormula = `4×${item.sold} − 6×${item.wasted} − 4×(${item.left}−24)`;
      return `
        <tr${isCur ? ' class="is-focus-col"' : ""}>
          <th scope="row">${esc(c.short)} <small>（首单 ${item.first} 箱）</small></th>
          <td data-ls-col="实售与缺货">${item.sold} / ${item.demand} 瓶（${fmtPct(item.sold, item.demand)}）<small class="ls-cell-sub">合计未满足 ${unmetTotal} 瓶</small></td>
          <td data-ls-col="距 ${st.floor}% 线"><strong class="${item.ok ? "pos" : "neg"}">${item.ok ? "达标" : "未过"}（${gapTxt}）</strong></td>
          <td data-ls-col="余货与复核">${stockDetail} · 废 ${item.wasted} 瓶<small class="ls-cell-sub">${checkFormula}</small></td>
          <td data-ls-col="月末净增" class="ls-net-cell"><strong class="ls-big-num">${fmtMoney(item.net)} 元</strong></td>
        </tr>
      `;
    }).join("");

    const selZeroNet = zeroMap.get(selectedMonthObj.id)?.net ?? 0;
    const selSixNet = sixMap.get(selectedMonthObj.id)?.net ?? 0;
    const selNetDiff = selSixNet - selZeroNet;

    return `
      <h2 class="ls-sec-title">第二幕 · 100 个新合成月（H101–H200）服务合同核验</h2>
      <p class="ls-sub-note">在 <strong>H101–H200 共 100 个独立合成月</strong>上逐月重开 30 天（不含 H02、S01、S02）。切换预测方法、目标余量与服务线，全部汇总与逐月缺口均按数据实时重算：</p>

      <div class="ls-controls" aria-label="切换百月实验的预测方法、目标余量与服务线">
        <fieldset class="ls-ctrl-field">
          <legend>预测方法</legend>
          <div class="ls-seg" role="group" aria-label="选择预测方法">
            <button type="button" class="ls-seg-btn" data-ls-model="mean7" aria-pressed="${st.model === "mean7"}">
              <span>七日均值</span>
              <small>近 7 日平均</small>
            </button>
            <button type="button" class="ls-seg-btn" data-ls-model="tree" aria-pressed="${st.model === "tree"}">
              <span>三层树</span>
              <small>按历史分组</small>
            </button>
          </div>
        </fieldset>

        <fieldset class="ls-ctrl-field">
          <legend>到货日目标余量</legend>
          <div class="ls-seg" role="group" aria-label="选择目标余量">
            <button type="button" class="ls-seg-btn" data-ls-spare="0" aria-pressed="${st.spare === 0}">
              <span>0 瓶</span>
              <small>原书补整箱</small>
            </button>
            <button type="button" class="ls-seg-btn" data-ls-spare="6" aria-pressed="${st.spare === 6}">
              <span>6 瓶</span>
              <small>目标加一箱量</small>
            </button>
          </div>
        </fieldset>

        <fieldset class="ls-ctrl-field">
          <legend>合同服务线（改门槛重算资格）</legend>
          <div class="ls-seg" role="group" aria-label="选择合同服务线百分比">
            ${[90, 95, 98].map(f => `
              <button type="button" class="ls-seg-btn" data-ls-floor="${f}" aria-pressed="${st.floor === f}">
                <span>${f}%</span>
                <small>${f === 95 ? "题目合同线" : "对照门槛"}</small>
              </button>
            `).join("")}
          </div>
        </fieldset>
      </div>

      <div class="ls-quad-board" role="group" aria-label="100 个新合成月四组汇总对照（点行可切换当前组合）">
        <div class="ls-quad-row is-head" aria-hidden="true">
          <span>预测 × 目标余量</span>
          <span>合并 100 月总满足率（0–100%）</span>
          <span style="text-align:right">逐月达 ${st.floor}%</span>
          <span style="text-align:right">月均净增</span>
          <span style="text-align:right">累计报废</span>
        </div>
        ${stats.combos.map(c => {
          const g = stats.byCombo[c.key];
          const isCur = c.key === activeKey;
          const everyOk = g.passCount === g.count;
          return `
            <button type="button" class="ls-quad-row" data-ls-combo="${c.model}:${c.spare}" aria-pressed="${isCur}">
              <div class="ls-q-name">
                <b>${esc(c.label)}</b>
                <small>${g.pooledOk ? `合计过 ${st.floor}%` : `合计未过 ${st.floor}%`} · ${everyOk ? "逐月全过" : `差 ${g.count - g.passCount} 月`}</small>
              </div>
              <div class="ls-q-bullet">
                <div class="ls-b-track" aria-hidden="true">
                  <span class="ls-b-fill${g.pooledOk ? "" : " is-miss"}" style="width:${Math.min(100, g.pooledRate).toFixed(2)}%"></span>
                  <span class="ls-b-ref" style="left:${st.floor}%"></span>
                </div>
                <span class="ls-b-pct ${g.pooledOk ? "pos" : "neg"}">${g.pooledRate.toFixed(2)}%</span>
              </div>
              <div class="ls-q-pass"><span class="labs-compact-label">达标 </span>
                <b class="${everyOk ? "pos" : "neg"}">${g.passCount} / ${g.count}</b><small> 月</small>
              </div>
              <div class="ls-q-net"><span class="labs-compact-label">月均净增 </span>
                <b>${fmtMoney(g.avgNet, 2)}</b><small> 元</small>
              </div>
              <div class="ls-q-waste"><span class="labs-compact-label">共报废 </span>
                <span>${g.sumWaste} 瓶</span>
              </div>
            </button>
          `;
        }).join("")}
      </div>

      <p class="ls-pair-summary" role="status">
        <strong>同月配对收益与风险（${MODEL_META[st.model].name}：余量 6 瓶 减 余量 0 瓶）：</strong>
        100 个新月平均净增 <strong>${fmtSignedMoney(sparePair.meanDelta, 2)} 元/月</strong>，其中
        <b class="pos">${sparePair.wins} 个月多赚</b>、<b>${sparePair.ties} 个月打平</b>、<b class="${sparePair.losses > 0 ? "neg" : ""}">${sparePair.losses} 个月反而少赚</b>（客流偏缓时期末多留了每瓶折损 4 元的清算余货，或增加临期报废）。
      </p>

      <div class="ls-matrix-bar">
        <div class="ls-filters" role="group" aria-label="筛选或直追关键合成月">
          <button type="button" class="ls-chip" data-ls-filter="all" aria-pressed="${st.filter === "all"}">全部 100 月</button>
          <button type="button" class="ls-chip" data-ls-filter="miss" aria-pressed="${st.filter === "miss"}">未过 ${st.floor}% 线 (${missList.length})</button>
          <button type="button" class="ls-chip" data-ls-filter="earn_less" aria-pressed="${st.filter === "earn_less"}">加余量少赚 (${earnLessList.length})</button>
          <button type="button" class="ls-chip" data-ls-pick="H124" aria-pressed="${st.selectedCase === "H124"}">${esc(chaseBtnLabel("H124"))}</button>
          <button type="button" class="ls-chip" data-ls-pick="H167" aria-pressed="${st.selectedCase === "H167"}">${esc(chaseBtnLabel("H167"))}</button>
        </div>
        <div class="ls-matrix-legend" aria-hidden="true">
          <span class="ls-leg"><i class="ls-sw ls-sw-jar"></i>达 ${st.floor}% 线</span>
          <span class="ls-leg"><i class="ls-sw ls-sw-miss"></i>斜纹为未过线（显示差几瓶）</span>
        </div>
      </div>

      <div class="ls-months-grid" role="group" aria-label="H101 至 H200 逐月达标矩阵（当前查看 ${activeCombo.label}，${st.floor}% 服务线）">
        ${activeCombo.items.map((item, idx) => {
          const hit = matchFilter(item);
          const isSel = item.case === selectedMonthObj.id;
          const shortTag = item.ok ? `✓` : `−${Math.abs(item.diffBottles)}瓶`;
          const cls = `ls-mcell ${item.ok ? "is-pass" : "is-miss"}${!hit ? " is-dim" : ""}`;
          return `
            <button type="button" class="${cls}" data-ls-month="${item.case}" data-ls-idx="${idx}" aria-pressed="${isSel}"
              aria-label="${item.case}，${activeCombo.short}，实售 ${item.sold} 瓶，需求 ${item.demand} 瓶，${item.ok ? `达 ${st.floor}% 线` : `差 ${Math.abs(item.diffBottles)} 瓶`}，净增 ${item.net} 元">
              <b>${item.case}</b>
              <span>${shortTag}</span>
            </button>
          `;
        }).join("")}
      </div>

      <div class="ls-month-slip" aria-live="polite">
        <div class="ls-slip-head">
          <h3>${selectedMonthObj.id} 单月四组核账单（总需求 ${selectedMonthObj.demand} 瓶 · ${st.floor}% 线至少卖 ${Math.ceil((selectedMonthObj.demand * st.floor) / 100)} 瓶）</h3>
          <span class="ls-slip-meta">${MODEL_META[st.model].name}加 6 瓶余量较余量 0：<strong class="${selNetDiff > 0 ? "pos" : selNetDiff < 0 ? "neg" : ""}">${fmtSignedMoney(selNetDiff)} 元</strong></span>
        </div>
        <div class="ls-table-wrap">
          <table class="ls-sheet ls-sheet-stack" aria-label="${selectedMonthObj.id} 四种策略组合实售、缺口与净增明细">
            <thead>
              <tr>
                <th scope="col">策略组合</th>
                <th scope="col">实售 / 需求（合计缺货）</th>
                <th scope="col">距 ${st.floor}% 合同线</th>
                <th scope="col">期末余货 · 报废与复核式</th>
                <th scope="col">月末净增</th>
              </tr>
            </thead>
            <tbody>
              ${monthDetailRows}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // 揭晓后第三幕：压力反例专柜（S01 骤旺后骤冷报废反例 & S02 连续零需求对照，单列不入百月）
  function renderStressSection(st, ctx) {
    const extras = ctx.dataset?.extras;
    if (!extras || !extras.has("S01")) return "";

    const curCase = extras.has(st.stressCase) ? st.stressCase : "S01";
    const map = extras.get(curCase);
    const combos = [
      ["mean7", 0, "七日均值 · 余量 0"],
      ["mean7", 6, "七日均值 · 余量 6 瓶"],
      ["tree", 0, "三层树 · 余量 0"],
      ["tree", 6, "三层树 · 余量 6 瓶"]
    ];

    const m0 = map.get("mean7_0");
    const m6 = map.get("mean7_6");
    const t0 = map.get("tree_0");
    const t6 = map.get("tree_6");

    const explainText =
      curCase === "S01" && m0 && m6
        ? `S01 先连续 10 天每天需求 10 瓶，随后 8 天骤升至每天 28 瓶，最后 12 天骤冷至每天 2 瓶（总需求 ${m0.demand} 瓶）。七日均值法增加 6 瓶目标余量后，在旺季尾声追订更猛，骤冷后无法消化：虽然多卖出 ${m6.sold - m0.sold} 瓶（${m0.sold} → ${m6.sold} 瓶），但到期报废从 ${m0.wasted} 瓶暴增至 ${m6.wasted} 瓶（多报废 ${m6.wasted - m0.wasted} 瓶，每瓶亏 6 元），期末余货 ${m0.left} → ${m6.left} 瓶，月末净增反而从 ${fmtMoney(m0.net)} 元跌至 ${fmtMoney(m6.net)} 元（${fmtSignedMoney(m6.net - m0.net)} 元）。三层树加余量后报废也从 ${t0?.wasted ?? 28} 瓶升至 ${t6?.wasted ?? 36} 瓶。`
        : `S02 前 12 天每天需求 10 瓶，中间连续 7 天需求骤降为 0 瓶，后 11 天回升至每天 18 瓶（总需求 ${m0?.demand ?? 318} 瓶）。断崖停售期造成四组报废达 30–42 瓶，满足率仅 45.28%–62.26%，同样说明固定余量挡不住需求结构突变。`;

    return `
      <h2 class="ls-sec-title">第三幕 · 压力情景报废反例（单列核查，不计入 100 个月）</h2>
      <p class="ls-sub-note">加 6 瓶目标余量在平稳周内节奏里提升了满足率，但若遇到<strong>骤旺后骤冷</strong>，多备的货会在客流退潮后直接变成每瓶净亏 6 元的过期货：</p>

      <div class="ls-stress-tabs" role="group" aria-label="切换单列压力测试情景">
        <button type="button" class="ls-stress-tab" data-ls-stress="S01" aria-pressed="${curCase === "S01"}">
          <b>S01 · 骤旺后骤冷（报废反例）</b>
          <small>10 天平(10瓶) → 8 天旺(28瓶) → 12 天冷(2瓶) · 均值加余量多废 26 瓶少赚 28 元</small>
        </button>
        ${extras.has("S02") ? `
          <button type="button" class="ls-stress-tab" data-ls-stress="S02" aria-pressed="${curCase === "S02"}">
            <b>S02 · 连续七日零需求对照</b>
            <small>12 天平(10瓶) → 7 天零需求 → 11 天旺(18瓶) · 停售期集中报废 30–42 瓶</small>
          </button>
        ` : ""}
      </div>

      <p class="ls-day-explain">${esc(explainText)}</p>

      <div class="ls-table-wrap">
        <table class="ls-sheet ls-sheet-stack" aria-label="${curCase} 压力情景四组实售、报废与净增对照表">
          <thead>
            <tr>
              <th scope="col">${curCase} 策略组合</th>
              <th scope="col">实售 / 需求（合计缺货）</th>
              <th scope="col">累计报废</th>
              <th scope="col">期末余货</th>
              <th scope="col">月末净增（较余量 0）</th>
            </tr>
          </thead>
          <tbody>
            ${combos.map(([mKey, sp, label]) => {
              const r = map.get(`${mKey}_${sp}`);
              if (!r) return "";
              const r0 = map.get(`${mKey}_0`);
              const diff = sp === 6 && r0 ? r.net - r0.net : 0;
              const unmet = Math.max(0, r.demand - r.sold);
              const floorNeed = Math.ceil((r.demand * st.floor) / 100);
              const floorGap = Math.max(0, floorNeed - r.sold);
              const leftTxt = r.hasSplit
                ? `${r.left} 瓶（店 ${r.endStock} + 途 ${r.inTransit}）`
                : `合计 ${r.left} 瓶（含店与途）`;
              const isFocus = st.stageFocus === "stress" && st.model === mKey && st.spare === sp;
              return `
                <tr${isFocus ? ' class="is-focus-col"' : ""}>
                  <th scope="row">${esc(label)} <small>（首单 ${r.first} 箱）</small></th>
                  <td data-ls-col="实售与缺货">${r.sold} / ${r.demand} 瓶（${fmtPct(r.sold, r.demand)}）<small class="ls-cell-sub">合计缺货 ${unmet} 瓶 · 差${st.floor}%线 ${floorGap} 瓶</small></td>
                  <td data-ls-col="累计报废"><strong class="${r.wasted >= 36 ? "neg" : ""}">${r.wasted} 瓶</strong></td>
                  <td data-ls-col="期末余货">${leftTxt}</td>
                  <td data-ls-col="月末净增" class="ls-net-cell">
                    <strong class="ls-big-num ${diff < 0 ? "neg" : ""}">${fmtMoney(r.net)} 元</strong>
                    ${sp === 6 && r0 ? ` <small class="${diff < 0 ? "neg" : "pos"}">（${fmtSignedMoney(diff)} 元）</small>` : ""}
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderRootHtml(st, ctx) {
    const headerHtml = `
      <header class="ls-head">
        <p class="ls-kicker">
          <span><b>槐荫小铺 · 服务承诺实验</b>　同样订两箱，月底能差多少？</span>
          <span>合成数据 · 单位：瓶 / 箱(6瓶) / 元</span>
        </p>
        <h1>每个月都能满足 95% 的需求吗？</h1>
        <p class="ls-lede">在合成月 <b>H02</b> 里，三层回归树首单订 1 箱，月末净增 1,472 元。若首单改填 <b>2 箱</b>，甲单从第 2 天起恢复原树，乙单每天在到货日目标里多留 <b>6 瓶目标余量</b>——先做判断并签字，再核对账本。</p>
        <p class="ls-synth-note">注：全部客流与账目均为教学合成数据（H02、单列压力局 S01/S02 及独立合成月 H101–H200），期末余货每瓶按 2 元清算，不能推断真实门店业务。</p>
      </header>
    `;

    if (!st.revealed) {
      return `
        ${headerHtml}
        <div class="ls-top-deck">
          ${renderStageBlock(st, ctx)}
          <div>
            ${renderPlanTabs(st)}
            ${renderPreSign(st)}
          </div>
        </div>
      `;
    }

    return `
      ${headerHtml}
      ${renderVerdictBanner(st, ctx)}
      <div class="ls-top-deck">
        ${renderStageBlock(st, ctx)}
        <div>
          ${renderPlanTabs(st)}
        </div>
      </div>
      ${renderH02Section(st, ctx)}
      ${renderHoldoutSection(st, ctx)}
      ${renderStressSection(st, ctx)}
    `;
  }

  const mountedRoots = new WeakMap();

  function mount(root, state, rows) {
    if (!root) return;
    const st = ensureState(state);
    const h02 = buildH02Books();
    const dataset = parseDataset(rows);

    function getCtx() {
      return {
        h02,
        dataset,
        stats: dataset ? computeHoldoutStats(dataset, st.floor) : null
      };
    }

    function paint(focusSelector) {
      root.classList.toggle("is-scheme-b", st.scheme === "b");
      root.innerHTML = wrapTables(renderRootHtml(st, getCtx()));
      if (focusSelector) {
        const el = root.querySelector(focusSelector);
        if (el) {
          el.focus({ preventScroll: true });
          const scroller = root.closest("#read-scroll");
          if (scroller) {
            const er = el.getBoundingClientRect();
            const sr = scroller.getBoundingClientRect();
            if (er.top < sr.top + 12 || er.bottom > sr.bottom - 12) {
              el.scrollIntoView({ block: "nearest", behavior: "instant" });
            }
          }
        }
      }
    }

    // 保证同一 root 重入时只走最新的闭包引用，不叠加重复监听器
    const handlers = {
      onChange(e) {
        const guessInput = e.target.closest("[data-ls-guess]");
        if (guessInput) {
          const field = guessInput.dataset.lsGuess;
          st[field] = guessInput.value;
          if (field === "guessH02" && (guessInput.value === "first2" || guessInput.value === "spare6")) {
            st.previewPlan = guessInput.value;
          }
          if (st.err && st.guessH02 && st.guessContract) st.err = "";
          paint(`input[data-ls-guess="${field}"][value="${guessInput.value}"]`);
          return;
        }
        const daySel = e.target.closest("[data-ls-day-select]");
        if (daySel) {
          const nextDay = Number(daySel.value);
          if (Number.isInteger(nextDay) && nextDay >= 1 && nextDay <= 30) {
            st.h02Day = nextDay;
            st.stageFocus = "h02";
            paint("[data-ls-day-select]");
          }
        }
      },
      onClick(e) {
        const btn = e.target.closest("button");
        if (!btn || !root.contains(btn)) return;

        if (btn.dataset.lsPlan) {
          const p = btn.dataset.lsPlan;
          if (Object.hasOwn(PLAN_DEFS, p)) {
            st.previewPlan = p;
            if (st.revealed) st.stageFocus = "h02";
            paint(`[data-ls-plan="${p}"]`);
          }
          return;
        }

        if (btn.hasAttribute("data-ls-reveal")) {
          if (!st.guessH02 || !st.guessContract) {
            st.err = !st.guessH02 && !st.guessContract
              ? "请先完成判断 ① 和判断 ②，再签字揭晓账本。"
              : !st.guessH02
                ? "还差判断 ①：请先猜两张“首单两箱”订单在 H02 月底哪张净增更高。"
                : "还差判断 ②：请先判断敢不敢签 100 个新月的“逐月 95%”服务合同。";
            paint("#ls-gate-err");
            return;
          }
          st.err = "";
          st.revealed = true;
          st.stageFocus = "h02";
          paint("[data-ls-rejudge]");
          return;
        }

        if (btn.hasAttribute("data-ls-rejudge")) {
          st.revealed = false;
          st.err = "";
          paint('input[name="ls-guess-h02"]:checked, input[name="ls-guess-h02"]');
          return;
        }

        if (btn.hasAttribute("data-ls-reset")) {
          const keepScheme = st.scheme;
          const fresh = defaultState();
          for (const k of Object.keys(st)) delete st[k];
          Object.assign(st, fresh, { scheme: keepScheme });
          paint('[data-ls-plan="spare6"]');
          return;
        }

        if (btn.dataset.lsStage) {
          st.stageFocus = btn.dataset.lsStage;
          paint(`[data-ls-stage="${st.stageFocus}"]`);
          return;
        }

        if (btn.dataset.lsDay) {
          const d = Number(btn.dataset.lsDay);
          if (d >= 1 && d <= 30) {
            st.h02Day = d;
            st.stageFocus = "h02";
            paint(`[data-ls-day="${d}"]`);
          }
          return;
        }

        if (btn.dataset.lsDayStep) {
          const next = Math.max(1, Math.min(30, st.h02Day + Number(btn.dataset.lsDayStep)));
          st.h02Day = next;
          st.stageFocus = "h02";
          const dir = btn.dataset.lsDayStep;
          const canKeep = (dir === "-1" && next > 1) || (dir === "1" && next < 30);
          paint(canKeep ? `[data-ls-day-step="${dir}"]` : "[data-ls-day-select]");
          return;
        }

        if (btn.dataset.lsModel) {
          const m = btn.dataset.lsModel;
          if (m === "mean7" || m === "tree") {
            st.model = m;
            if (st.stageFocus !== "stress") st.stageFocus = "holdout";
            paint(`[data-ls-model="${m}"]`);
          }
          return;
        }

        if (btn.dataset.lsSpare !== undefined) {
          const sp = Number(btn.dataset.lsSpare);
          if (sp === 0 || sp === 6) {
            st.spare = sp;
            if (st.stageFocus !== "stress") st.stageFocus = "holdout";
            paint(`[data-ls-spare="${sp}"]`);
          }
          return;
        }

        if (btn.dataset.lsFloor) {
          const f = Number(btn.dataset.lsFloor);
          if ([90, 95, 98].includes(f)) {
            st.floor = f;
            st.stageFocus = "holdout";
            paint(`[data-ls-floor="${f}"]`);
          }
          return;
        }

        if (btn.dataset.lsCombo) {
          const [m, spStr] = btn.dataset.lsCombo.split(":");
          const sp = Number(spStr);
          if ((m === "mean7" || m === "tree") && (sp === 0 || sp === 6)) {
            st.model = m;
            st.spare = sp;
            st.stageFocus = "holdout";
            paint(`[data-ls-combo="${m}:${sp}"]`);
          }
          return;
        }

        if (btn.dataset.lsFilter) {
          st.filter = btn.dataset.lsFilter;
          st.stageFocus = "holdout";
          paint(`[data-ls-filter="${st.filter}"]`);
          return;
        }

        if (btn.dataset.lsPick) {
          st.selectedCase = btn.dataset.lsPick;
          st.model = "tree";
          st.spare = 6;
          st.stageFocus = "holdout";
          paint(`[data-ls-pick="${st.selectedCase}"]`);
          return;
        }

        if (btn.dataset.lsMonth) {
          st.selectedCase = btn.dataset.lsMonth;
          st.stageFocus = "holdout";
          paint(`[data-ls-month="${st.selectedCase}"]`);
          return;
        }

        if (btn.dataset.lsStress) {
          const sc = btn.dataset.lsStress;
          if (sc === "S01" || sc === "S02") {
            st.stressCase = sc;
            st.stageFocus = "stress";
            if (sc === "S01") {
              st.model = "mean7";
              st.spare = 6;
            }
            paint(`[data-ls-stress="${sc}"]`);
          }
        }
      },
      onKeyDown(e) {
        const cell = e.target.closest("[data-ls-month]");
        if (!cell || !root.contains(cell)) return;
        const idx = Number(cell.dataset.lsIdx);
        if (!Number.isInteger(idx)) return;
        let next = null;
        if (e.key === "ArrowRight") next = Math.min(99, idx + 1);
        else if (e.key === "ArrowLeft") next = Math.max(0, idx - 1);
        else if (e.key === "ArrowDown") next = Math.min(99, idx + 10);
        else if (e.key === "ArrowUp") next = Math.max(0, idx - 10);
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = 99;
        if (next === null) return;
        e.preventDefault();
        const targetCase = "H" + String(101 + next);
        st.selectedCase = targetCase;
        st.stageFocus = "holdout";
        paint(`[data-ls-month="${targetCase}"]`);
      }
    };

    const prev = mountedRoots.get(root);
    if (prev) {
      root.removeEventListener("change", prev.onChange);
      root.removeEventListener("click", prev.onClick);
      root.removeEventListener("keydown", prev.onKeyDown);
    }
    root.addEventListener("change", handlers.onChange);
    root.addEventListener("click", handlers.onClick);
    root.addEventListener("keydown", handlers.onKeyDown);
    mountedRoots.set(root, handlers);

    paint();
  }

  window.LabShop = {
    mount,
    _setScheme(root, state, rows, mode) {
      const st = ensureState(state);
      st.scheme = mode === "b" ? "b" : "a";
      mount(root, st, rows);
    }
  };
})();
