window.LabChain = (() => {
  "use strict";

  const BASE_CASE = "C119";
  const POLICY_META = {
    base: { key: "base", name: "不调拨", short: "不调拨", desc: "各店各自补货，0 趟跨店派车" },
    book: { key: "book", name: "固定调拨规则", short: "固定规则", desc: "沿用书中单日阈值规则派车" },
    auto: { key: "auto", name: "按模型调拨", short: "按模型调拨", desc: "按历史需求与晚到记录选路线" }
  };
  const FLOOR_PRESETS = [
    { val: 0, label: "不设线", tag: "只比净增" },
    { val: 78, label: "78%", tag: "温和底线" },
    { val: 80, label: "80%", tag: "本题考核线" },
    { val: 82, label: "82%", tag: "严苛底线" },
    { val: 95, label: "95%", tag: "原书目标" }
  ];

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
  const fmtInt = n => Math.round(n).toLocaleString("en-US");
  const fmtSigned = (n, digits = 0) => {
    const abs = digits > 0 ? Math.abs(n).toFixed(digits) : fmtInt(Math.abs(n));
    if (n > 0) return "+" + abs;
    if (n < 0) return "\u2212" + abs;
    return digits > 0 ? (0).toFixed(digits) : "0";
  };
  const fmtPct = r => (100 * r).toFixed(2) + "%";
  const fmtPp = d => (d > 0 ? "+" : d < 0 ? "\u2212" : "") + Math.abs(100 * d).toFixed(2) + " 个百分点";

  // 严格从传入的 rows 动态读取编号 101..200 的合成局，不依赖全局 demoRows，不硬编码统计
  function parseDataset(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    const map = new Map();
    for (const raw of rows) {
      if (!raw || typeof raw !== "object") continue;
      const cid = String(raw.case ?? "").trim();
      const m = /^C(\d+)$/.exec(cid);
      if (!m) continue;
      const num = Number(m[1]);
      if (!Number.isInteger(num) || num < 101 || num > 200) continue;
      const pol = String(raw.policy ?? raw.model ?? "").trim();
      if (pol !== "base" && pol !== "book" && pol !== "auto") continue;
      const entry = {
        case: cid,
        num,
        policy: pol,
        net: Number(raw.net),
        sold: Number(raw.sold),
        demand: Number(raw.demand),
        trips: Number(raw.trips),
        late: Number(raw.late),
        worst: Number(raw.worst),
        remaining: Number(raw.remaining)
      };
      if ([entry.net, entry.sold, entry.demand, entry.trips, entry.late, entry.worst, entry.remaining].some(v => !Number.isFinite(v))) {
        continue;
      }
      if (!map.has(cid)) map.set(cid, { id: cid, num });
      map.get(cid)[pol] = entry;
    }
    const list = [...map.values()]
      .filter(g => g.base && g.book && g.auto)
      .sort((a, b) => a.num - b.num);
    if (!list.length) return null;
    const byId = new Map(list.map(g => [g.id, g]));
    if (!byId.has(BASE_CASE)) return null;
    return { list, byId };
  }

  // 计算两组方案的四项损益分解：dNet = 4*dSold - 12*dTrips - 6*dLate - 3*dRemaining
  function decompose(lhs, rhs) {
    const dSold = lhs.sold - rhs.sold;
    const dTrips = lhs.trips - rhs.trips;
    const dLate = lhs.late - rhs.late;
    const dRem = lhs.remaining - rhs.remaining;
    const marginVal = 4 * dSold;
    const tripVal = -12 * dTrips;
    const lateVal = -6 * dLate;
    const salvageVal = -3 * dRem;
    const dNet = lhs.net - rhs.net;
    const term = (coef, unitPrice, invert = false) => {
      const q = invert ? -coef : coef;
      const sign = q >= 0 ? "+" : "\u2212";
      return `${sign} ${fmtInt(Math.abs(q))}\u00d7${unitPrice}`;
    };
    const firstTerm = `${dSold < 0 ? "\u2212" : ""}${fmtInt(Math.abs(dSold))}\u00d74`;
    const tripTerm = dTrips >= 0
      ? `\u2212 ${fmtInt(dTrips)}\u00d712`
      : `+ ${fmtInt(-dTrips)}\u00d712`;
    const lateTerm = dLate >= 0
      ? `\u2212 ${fmtInt(dLate)}\u00d76`
      : `+ ${fmtInt(-dLate)}\u00d76`;
    const remTerm = term(dRem, 3, true);
    const expr = `${firstTerm} ${tripTerm} ${lateTerm} ${remTerm} = ${fmtSigned(dNet)} 元`;
    return {
      dSold, dTrips, dLate, dRem,
      marginVal, tripVal, lateVal, salvageVal, dNet, expr
    };
  }

  // 给定最差店服务线（整数百分比 0..100），裁定单局三张单的达标情况与应签方案
  function evaluateFloor(group, floorPct) {
    const threshold = floorPct / 100;
    const order = ["base", "book", "auto"];
    const items = order.map(key => {
      const d = group[key];
      const pass = floorPct <= 0 || (d.worst + 1e-12 >= threshold);
      const gapPp = 100 * (d.worst - threshold);
      return { key, meta: POLICY_META[key], data: d, pass, gapPp };
    });
    const passed = items.filter(it => it.pass);
    let bestKey = "none";
    let bestNet = null;
    let runnerUp = null;
    if (passed.length > 0) {
      const sorted = passed.slice().sort((a, b) => b.data.net - a.data.net);
      bestKey = sorted[0].key;
      bestNet = sorted[0].data.net;
      if (sorted.length > 1) runnerUp = sorted[1];
    }
    return { floorPct, threshold, items, passed, bestKey, bestNet, runnerUp };
  }

  // 实时汇总 100 局（101..200）统计与反例分组
  function summarizeHundred(list, floorPct) {
    const n = list.length;
    const mean = fn => list.reduce((acc, g) => acc + fn(g), 0) / n;
    const count = fn => list.reduce((acc, g) => acc + (fn(g) ? 1 : 0), 0);

    const autoVsBase = {
      moreSold: count(g => g.auto.sold > g.base.sold),
      worstUp: count(g => g.auto.worst > g.base.worst + 1e-12),
      worstSame: count(g => Math.abs(g.auto.worst - g.base.worst) <= 1e-12),
      worstDown: count(g => g.auto.worst < g.base.worst - 1e-12),
      wins: count(g => g.auto.net > g.base.net),
      ties: count(g => g.auto.net === g.base.net),
      losses: count(g => g.auto.net < g.base.net),
      avgSoldDiff: mean(g => g.auto.sold - g.base.sold),
      avgMargin: mean(g => 4 * (g.auto.sold - g.base.sold)),
      avgTrips: mean(g => g.auto.trips - g.base.trips),
      avgTripCost: mean(g => -12 * (g.auto.trips - g.base.trips)),
      avgLate: mean(g => g.auto.late - g.base.late),
      avgLateCost: mean(g => -6 * (g.auto.late - g.base.late)),
      avgRemDiff: mean(g => g.auto.remaining - g.base.remaining),
      avgSalvage: mean(g => -3 * (g.auto.remaining - g.base.remaining)),
      avgNetDiff: mean(g => g.auto.net - g.base.net)
    };

    const autoVsBook = {
      wins: count(g => g.auto.net > g.book.net),
      ties: count(g => g.auto.net === g.book.net),
      losses: count(g => g.auto.net < g.book.net),
      worstUp: count(g => g.auto.worst > g.book.worst + 1e-12),
      avgSoldDiff: mean(g => g.auto.sold - g.book.sold),
      avgTripsDiff: mean(g => g.auto.trips - g.book.trips),
      avgLateDiff: mean(g => g.auto.late - g.book.late),
      avgRemDiff: mean(g => g.auto.remaining - g.book.remaining),
      avgNetDiff: mean(g => g.auto.net - g.book.net)
    };

    const passCount = { base: 0, book: 0, auto: 0 };
    const winCount = { base: 0, book: 0, auto: 0, none: 0 };
    for (const g of list) {
      const ev = evaluateFloor(g, floorPct);
      for (const it of ev.items) if (it.pass) passCount[it.key]++;
      winCount[ev.bestKey]++;
    }

    const filters = [
      {
        id: "c119",
        label: `原题 ${BASE_CASE}`,
        cases: [BASE_CASE],
        note: "原题样本：可结合上方四项损益账与各档服务线复签，核对单局销量、车费与最差店门槛的关系。"
      },
      {
        id: "auto_win_0",
        label: "模型净增高于不调拨",
        cases: list.filter(g => g.auto.net > g.base.net).map(g => g.id),
        note: "反例组：查一下多卖的毛利和余货折损的变化，合起来能否抵过运费和晚到费。"
      },
      {
        id: "book_beats_80",
        label: "80% 线下固定规则胜出",
        cases: list.filter(g => {
          const ev = evaluateFloor(g, 80);
          return g.book.worst + 1e-12 >= 0.80 && (g.auto.worst + 1e-12 < 0.80 || g.book.net > g.auto.net) && ev.bestKey === "book";
        }).map(g => g.id),
        note: "反例组：切换局号后可在上方服务线下独立复签，核对固定调拨规则与模型在最差店满足率及期末净增上的差异。"
      },
      {
        id: "worst_drop",
        label: "模型最差店低于不调拨",
        cases: list.filter(g => g.auto.worst < g.base.worst - 1e-12).map(g => g.id),
        note: "反例组：模型按全网当日预计净增选线，未直接锁定单店下限；调出后遇需求波动或晚到时，最差店满足率反低于不调拨。"
      },
      {
        id: "base_win_80",
        label: "80% 线下不调拨胜出",
        cases: list.filter(g => evaluateFloor(g, 80).bestKey === "base").map(g => g.id),
        note: "反例组：核对不派车时的最差门店满足率与省下的车费。"
      },
      {
        id: "none_pass_80",
        label: "三种方法都未过 80%",
        cases: list.filter(g => evaluateFloor(g, 80).bestKey === "none").map(g => g.id),
        note: "反例组：试着找出三种办法中最差门店满足率的最高值，再看它离 80% 还差多少。"
      }
    ];

    return { n, autoVsBase, autoVsBook, passCount, winCount, filters };
  }

  function initState(state) {
    if (typeof state.firstDraft !== "string") state.firstDraft = "";
    if (typeof state.firstSigned !== "boolean") state.firstSigned = false;
    if (typeof state.firstSaved !== "string") state.firstSaved = "";
    if (typeof state.firstError !== "string") state.firstError = "";
    if (typeof state.diffPair !== "string" || !["auto-base", "auto-book", "book-base"].includes(state.diffPair)) {
      state.diffPair = "auto-base";
    }
    if (typeof state.floor !== "number" || !Number.isInteger(state.floor) || state.floor < 0 || state.floor > 99) {
      state.floor = 80;
    }
    if (!state.secondSigns || typeof state.secondSigns !== "object") {
      state.secondSigns = {};
    }
    if (!state.secondDrafts || typeof state.secondDrafts !== "object") {
      state.secondDrafts = {};
    }
    if (typeof state.secondError !== "string") state.secondError = "";
    if (typeof state.caseId !== "string" || !state.caseId) state.caseId = BASE_CASE;
    if (typeof state.filterId !== "string" || !state.filterId) state.filterId = "c119";
  }

  // 绘制等轴微缩十店调拨沙盘（宽屏与窄屏两套视口，确保 320px/390px 下立牌读数仍 ≥13px 且不裁屋顶）
  function renderMiniatureScene(group, state, floorEv) {
    if (typeof Iso === "undefined" || typeof Town === "undefined" || typeof Goods === "undefined") {
      return "";
    }
    const { poly, line, tree, bush, lamp, person, plate } = Iso;
    const revealed = state.firstSigned;
    const slotKey = `${group.id}:${state.floor}`;
    const signedSecond = state.secondSigns[slotKey] || "";
    const draftSecond = state.secondDrafts[slotKey] || "";
    const isSecondSigned = Boolean(signedSecond);
    const activePick = !revealed
      ? state.firstDraft
      : (signedSecond || draftSecond || "auto");

    const baseD = group.base;
    const autoD = group.auto;
    const bookD = group.book;
    const moreSold = autoD.sold - baseD.sold;
    const dWorst = autoD.worst - baseD.worst;

    // 决定道路与车辆状态：签前仅在选按模型时展示预览车；签后展示当前检视方案的真实派车与晚到虚线
    const focusKey = !revealed
      ? (activePick === "base" ? "base" : activePick === "auto" ? "auto" : "")
      : (activePick === "base" || activePick === "book" || activePick === "auto" ? activePick : "auto");
    const focusData = focusKey ? group[focusKey] : autoD;
    const showRoad = !revealed ? activePick === "auto" : focusKey !== "base";
    const hasLate = revealed && showRoad && focusData.late > 0;

    // 宽幅等轴沙盘（700x286）：左街区 (-118,118) 与右街区 (94,-94) 满足 x+y≈0，屏幕水平并排不裁屋顶
    function buildWide() {
      const lx = -124, ly = 124;
      const rx = 86, ry = -86;
      let s = `<rect x="-350" y="-154" width="700" height="292" fill="var(--g-road)"/>`;
      // 远景浅色街坊与行道树，压低对比衬托两座主店
      s += poly([[-28, -148], [62, -148], [62, -62], [-28, -62]], "var(--g-grass)");
      s += tree(-2, -112, 0.78, "leafb") + tree(34, -96, 0.85, "leaf") + bush(14, -76, 0.9);
      // 左右街区人行道地坪与斑马线
      s += poly([[lx - 14, ly - 10], [lx + 132, ly - 10], [lx + 132, ly + 118], [lx - 14, ly + 118]],
        (!revealed && activePick === "base") ? "var(--go-soft)" : "var(--g-walk)",
        `stroke="${!revealed && activePick === "base" ? "var(--go)" : "var(--g-curb)"}" stroke-width="2.5"`);
      s += poly([[rx - 14, ry - 10], [rx + 124, ry - 10], [rx + 124, ry + 118], [rx - 14, ry + 118]],
        (!revealed && activePick === "auto") ? "var(--go-soft)" : "var(--g-walk)",
        `stroke="${!revealed && activePick === "auto" ? "var(--go)" : "var(--g-curb)"}" stroke-width="2.5"`);
      for (let k = 0; k < 5; k++) {
        const u = -12 + k * 14;
        s += poly([[u, -u + 24], [u + 8, -u + 16], [u + 22, -u + 30], [u + 14, -u + 38]], "var(--g-zebra)");
      }
      // 跨店调拨车线
      if (showRoad) {
        const roadPath = line([[lx + 118, ly + 72, 0], [8, 42, 0], [rx - 8, ry + 78, 0]]);
        s += `<path d="${roadPath}" stroke="var(--surface)" stroke-width="13" fill="none" stroke-linejoin="round"/>`;
        s += `<path d="${roadPath}" stroke="var(--go)" stroke-width="7" fill="none" stroke-linejoin="round" ${hasLate ? 'stroke-dasharray="11 8"' : ""}/>`;
      }
      // 左店（乙店平顶房）与门前木箱
      s += `<g data-lc-spot="base">${Town.house("乙", lx, ly - 16, revealed)}`;
      s += Goods.put("i-crate", lx + 16, ly + 66) + Goods.put("i-crate", lx + 48, ly + 66) + Goods.put("i-crate", lx + 16, ly + 66, 21);
      if (showRoad && !revealed) s += Goods.wire(lx + 48, ly + 66, 21, "gone", 28, 28, 21, "none");
      s += `</g>`;
      // 干道上的调拨货车
      if (showRoad) {
        s += Goods.truck(-22, 18, "+x", 1);
      } else {
        s += person(-8, 30, "var(--m-teal-l)");
      }
      // 右店（甲店坡顶铺）与门前补给箱
      s += `<g data-lc-spot="auto">${Town.house("甲", rx, ry - 16, revealed)}`;
      s += Goods.put("i-crate", rx + 16, ry + 66);
      if (showRoad) {
        s += revealed ? Goods.put("i-crate", rx + 48, ry + 66) : Goods.wire(rx + 48, ry + 66, 0, "come");
      }
      s += `</g>`;
      s += tree(lx - 20, ly + 68, 0.86) + tree(rx + 124, ry + 58, 0.86);
      if (revealed) s += lamp(lx + 122, ly + 98) + lamp(rx - 10, ry + 102);

      // 顶部柔雾衬底 + 正对读者的立牌（最上层，绝不遮挡门脸）
      s += `<rect x="-350" y="-154" width="700" height="72" fill="url(#mist)"/>`;
      if (!revealed) {
        s += `<g data-lc-spot="base">${plate(-192, -62, {
          head: "不调",
          main: `售 ${fmtInt(baseD.sold)} 件`,
          sub: `最差店 ${fmtPct(baseD.worst)}`,
          tone: activePick === "base" ? "go" : "paper",
          k: 0.96,
          edge: [-346, 0]
        })}</g>`;
        s += `<g data-lc-spot="auto">${plate(186, -62, {
          head: "模型",
          main: `售 ${fmtInt(autoD.sold)} 件`,
          sub: `最差店 ${fmtPct(autoD.worst)}（+${fmtInt(moreSold)} 件）`,
          tone: activePick === "auto" ? "go" : "paper",
          k: 0.96,
          edge: [0, 346]
        })}</g>`;
        const midSay = activePick === "base"
          ? "拟签：不调拨"
          : activePick === "auto"
            ? "拟签：按模型派车"
            : "点选方案 · 等你签";
        s += plate(0, 122, { main: midSay, tone: activePick ? "go" : "wait", k: 0.84, post: 0 });
      } else {
        const fPct = state.floor;
        const leftPass = fPct <= 0 || focusData.worst + 1e-12 >= fPct / 100;
        const diffBase = focusData.net - baseD.net;
        const polTitle = POLICY_META[focusKey || "auto"].short;
        s += plate(-192, -62, {
          head: focusKey === "base" ? "零车" : "派车",
          main: focusKey === "base" ? "0 趟 · 车费 0 元" : `${focusData.trips} 趟 · 晚 ${focusData.late} 趟`,
          sub: focusKey === "base"
            ? `期末余货 ${fmtInt(baseD.remaining)} 件`
            : `车费+晚到 \u2212${fmtInt(12 * focusData.trips + 6 * focusData.late)} 元 · 余 ${fmtInt(focusData.remaining)} 件`,
          tone: isSecondSigned ? (focusKey === "base" ? "paper" : "short") : "paper",
          k: 0.96,
          edge: [-346, -4]
        });
        if (!isSecondSigned) {
          s += plate(188, -62, {
            head: "期末",
            main: `${polTitle} ${fmtInt(focusData.net)} 元`,
            sub: `最差店 ${fmtPct(focusData.worst)} · 对不调 ${fmtSigned(diffBase)} 元`,
            tone: draftSecond === focusKey ? "go" : "paper",
            k: 0.96,
            edge: [4, 346]
          });
          const draftName = draftSecond === "none" ? "三张单都不签" : (POLICY_META[draftSecond]?.name || "");
          const pendingMsg = draftName
            ? `${group.id} · 拟复签：${draftName}（点下方按钮确认）`
            : `${group.id} · ${fPct > 0 ? `${fPct}% 服务线待复签` : "不设服务线 · 待复签"}`;
          s += plate(0, 126, { main: pendingMsg, tone: draftName ? "go" : "wait", k: 0.82, post: 0 });
        } else {
          s += plate(188, -62, {
            head: fPct > 0 ? `${fPct}%线` : "期末",
            main: `${polTitle} ${fmtInt(focusData.net)} 元`,
            sub: `最差店 ${fmtPct(focusData.worst)}（${fPct > 0 ? (leftPass ? "已达标" : "未过线") : `对不调 ${fmtSigned(diffBase)} 元`}）`,
            tone: leftPass ? "go" : "short",
            k: 0.96,
            edge: [4, 346]
          });
          const bottomMsg = floorEv.bestKey === "none"
            ? `${group.id} · ${fPct}% 线下三单均未达标（最高 ${fmtPct(Math.max(baseD.worst, bookD.worst, autoD.worst))}）`
            : `${group.id} · ${fPct > 0 ? `${fPct}% 线可签：` : "不设线最高："}${POLICY_META[floorEv.bestKey].name}（${fmtInt(floorEv.bestNet)} 元）`;
          s += plate(0, 126, { main: bottomMsg, tone: floorEv.bestKey === "none" ? "short" : "paper", k: 0.82, post: 0 });
        }
      }
      const aria = !revealed
        ? `${group.id} 签前微缩街景：十店 90 天总需求 ${fmtInt(baseD.demand)} 件；不调拨售出 ${fmtInt(baseD.sold)} 件，最差店满足率 ${fmtPct(baseD.worst)}；按模型调拨售出 ${fmtInt(autoD.sold)} 件，最差店满足率 ${fmtPct(autoD.worst)}。`
        : `${group.id} 期末微缩街景：当前展示${POLICY_META[focusKey || "auto"].name}账面读数，派车 ${focusData.trips} 趟，晚到 ${focusData.late} 趟，最差店满足率 ${fmtPct(focusData.worst)}，期末净增 ${fmtInt(focusData.net)} 元。`;
      return `<svg class="lc-svg-wide" viewBox="-350 -154 700 292" role="img" aria-label="${esc(aria)}">${s}</svg>`;
    }

    // 窄幅等轴沙盘（350x298）：在 320px/390px 手机上约 1:1 渲染，立牌文字实际像素 ≥13.5px 且与屋顶留足天空距离
    function buildNarrow() {
      let s = `<rect x="-175" y="-162" width="350" height="298" fill="var(--g-road)"/>`;
      s += poly([[-128, -8], [-12, -8], [-12, 98], [-128, 98]], "var(--g-walk)");
      s += poly([[12, -8], [128, -8], [128, 98], [12, 98]], "var(--g-walk)");
      if (showRoad) {
        const p = line([[-24, 54, 0], [24, 54, 0]]);
        s += `<path d="${p}" stroke="var(--go)" stroke-width="7" ${hasLate ? 'stroke-dasharray="9 6"' : ""} fill="none"/>`;
        s += Goods.truck(-18, 26, "+x", 1);
      }
      s += `<g data-lc-spot="base" transform="translate(-82 28) scale(0.72)">${Town.house("乙", -40, -30, revealed)}${Goods.put("i-crate", -22, 46)}</g>`;
      s += `<g data-lc-spot="auto" transform="translate(76 28) scale(0.72)">${Town.house("甲", -40, -30, revealed)}${Goods.put("i-crate", -22, 46)}${showRoad ? Goods.wire(10, 46, 0, "come") : ""}</g>`;
      if (!revealed) {
        s += `<g data-lc-spot="base">${plate(0, -96, {
          head: "不调",
          main: `售 ${fmtInt(baseD.sold)} · 最差 ${fmtPct(baseD.worst)}`,
          tone: activePick === "base" ? "go" : "paper",
          k: 0.81,
          post: 0,
          edge: [-172, 172]
        })}</g>`;
        s += `<g data-lc-spot="auto">${plate(0, -54, {
          head: "模型",
          main: `售 ${fmtInt(autoD.sold)} · 最差 ${fmtPct(autoD.worst)}`,
          tone: activePick === "auto" ? "go" : "paper",
          k: 0.81,
          post: 0,
          edge: [-172, 172]
        })}</g>`;
        const say = activePick === "base" ? "拟签：不调拨" : activePick === "auto" ? `拟签：按模型（+${fmtInt(moreSold)}件）` : `多卖 ${fmtInt(moreSold)} 件 · 等你表态`;
        s += plate(0, 126, { main: say, tone: activePick ? "go" : "wait", k: 0.8, post: 0 });
      } else {
        const fPct = state.floor;
        const pass = fPct <= 0 || focusData.worst + 1e-12 >= fPct / 100;
        const narrowHead = focusKey === "base" ? "不调" : focusKey === "book" ? "固定" : "模型";
        s += plate(0, -96, {
          head: narrowHead,
          main: `${fmtInt(focusData.net)} 元（最差 ${fmtPct(focusData.worst)}）`,
          tone: isSecondSigned ? (pass ? "go" : "short") : (draftSecond === focusKey ? "go" : "paper"),
          k: 0.81,
          post: 0,
          edge: [-172, 172]
        });
        s += plate(0, -54, {
          head: "车账",
          main: focusKey === "base" ? `0 趟车 · 余货 ${fmtInt(baseD.remaining)} 件` : `${focusData.trips}趟，晚${focusData.late}趟 · \u2212${fmtInt(12 * focusData.trips + 6 * focusData.late)} 元`,
          tone: isSecondSigned ? (focusKey === "base" ? "paper" : "short") : "paper",
          k: 0.81,
          post: 0,
          edge: [-172, 172]
        });
        const draftShort = draftSecond === "none" ? "全不签" : (POLICY_META[draftSecond]?.short || "");
        const msg = !isSecondSigned
          ? (draftShort ? `拟复签：${draftShort}` : `${fPct > 0 ? `${fPct}% 线` : "不设线"} · 等你复签`)
          : (floorEv.bestKey === "none"
              ? `${fPct}% 线：三单均未过线`
              : `${fPct > 0 ? `${fPct}% 线可签：` : "不设线选："}${POLICY_META[floorEv.bestKey].short}`);
        const msgTone = !isSecondSigned
          ? (draftShort ? "go" : "wait")
          : (floorEv.bestKey === "none" ? "short" : "paper");
        s += plate(0, 126, { main: msg, tone: msgTone, k: 0.8, post: 0 });
      }
      return `<svg class="lc-svg-narrow" viewBox="-175 -162 350 298" aria-hidden="true" focusable="false">${s}</svg>`;
    }

    const stageTitle = !revealed
      ? `${group.id} 微缩街景 · 签前仅知 90 天销量与最差店满足率`
      : `${group.id} 微缩街景 · 第 90 晚期末车账与服务线核验`;
    const stageFootLeft = !revealed
      ? `点选方案可预览街区派车状态：模型比不调拨多卖 ${fmtInt(moreSold)} 件，最差店提升 ${fmtPp(dWorst)}。`
      : `单件毛利 4 元（售 10 进 6）· 整车运费 12 元/趟 · 晚到加付 6 元/趟 · 期末余货按 3 元退出（每件折损 3 元）。`;

    return `
      <div class="lc-stage">
        <div class="lc-stage-bar">
          <span class="lc-stage-title">${esc(stageTitle)}</span>
          <span class="lc-stage-tag">合成实验数据 · 1 箱 = 8 件</span>
        </div>
        <div class="lc-stage-canvas">
          ${buildWide()}
          ${buildNarrow()}
        </div>
        <div class="lc-stage-foot">
          <span>${esc(stageFootLeft)}</span>
        </div>
      </div>`;
  }

  // 绘制四项损益零轴水平条与算式核对
  function renderDecomposeBox(group, pairCode) {
    const pairs = {
      "auto-base": { lhs: "auto", rhs: "base", label: "按模型 减 不调拨" },
      "auto-book": { lhs: "auto", rhs: "book", label: "按模型 减 固定规则" },
      "book-base": { lhs: "book", rhs: "base", label: "固定规则 减 不调拨" }
    };
    const meta = pairs[pairCode] || pairs["auto-base"];
    const L = group[meta.lhs], R = group[meta.rhs];
    const dec = decompose(L, R);
    const maxAbs = Math.max(
      200,
      Math.abs(dec.marginVal),
      Math.abs(dec.tripVal),
      Math.abs(dec.lateVal),
      Math.abs(dec.salvageVal),
      Math.abs(dec.dNet)
    );
    const barPos = val => {
      const w = Math.min(50, (Math.abs(val) / maxAbs) * 50);
      return val >= 0
        ? `left:50%;width:${w.toFixed(2)}%`
        : `left:${(50 - w).toFixed(2)}%;width:${w.toFixed(2)}%`;
    };
    const rows = [
      {
        title: "新增销售毛利",
        sub: `${dec.dSold >= 0 ? "多卖" : "少卖"} ${fmtInt(Math.abs(dec.dSold))} 件 \u00d7 4 元/件（${fmtInt(L.sold)} vs ${fmtInt(R.sold)}）`,
        val: dec.marginVal
      },
      {
        title: "调拨整车运费",
        sub: `${dec.dTrips >= 0 ? "多派" : "少派"} ${fmtInt(Math.abs(dec.dTrips))} 趟 \u00d7 12 元/趟（${fmtInt(L.trips)} vs ${fmtInt(R.trips)} 趟）`,
        val: dec.tripVal
      },
      {
        title: "晚到加付费用",
        sub: `${dec.dLate >= 0 ? "多晚到" : "少晚到"} ${fmtInt(Math.abs(dec.dLate))} 趟 \u00d7 6 元/趟（${fmtInt(L.late)} vs ${fmtInt(R.late)} 趟）`,
        val: dec.lateVal
      },
      {
        title: "余货退出折损差",
        sub: `期末余货${dec.dRem <= 0 ? "少" : "多"} ${fmtInt(Math.abs(dec.dRem))} 件 \u00d7 3 元/件（${fmtInt(L.remaining)} vs ${fmtInt(R.remaining)} 件）`,
        val: dec.salvageVal
      },
      {
        title: "期末净资产增量差",
        sub: `${POLICY_META[meta.lhs].short} ${fmtInt(L.net)} 元 \u2212 ${POLICY_META[meta.rhs].short} ${fmtInt(R.net)} 元`,
        val: dec.dNet,
        isTotal: true
      }
    ];

    const switchBtns = Object.entries(pairs).map(([code, m]) => (
      `<button type="button" class="lc-pair-btn" data-lc-pair="${code}" aria-pressed="${code === pairCode}">${esc(m.label)}</button>`
    )).join("");

    const barHtml = rows.map(r => {
      const cls = r.val > 0 ? "pos" : r.val < 0 ? "neg" : "";
      const fillCls = r.val >= 0 ? "is-pos" : "is-neg";
      return `
        <div class="lc-bar-row${r.isTotal ? " is-total" : ""}">
          <div class="lc-bar-label">
            <b>${esc(r.title)}</b>
            <small>${esc(r.sub)}</small>
          </div>
          <div class="lc-bar-track" aria-hidden="true">
            <span class="lc-bar-zero"></span>
            <span class="lc-bar-fill ${fillCls}" style="${barPos(r.val)}"></span>
          </div>
          <div class="lc-bar-val ${cls}">${fmtSigned(r.val)} 元</div>
        </div>`;
    }).join("");

    return `
      <div class="lc-ledger-box" role="region" aria-label="${esc(group.id)} 四项损益逐项核算">
        <div class="lc-ledger-top">
          <h3>${esc(group.id)} · 四笔账（元）</h3>
          <div class="lc-pair-switch" role="group" aria-label="选择拆解对照基准">${switchBtns}</div>
        </div>
        <div class="lc-axis-note" aria-hidden="true">
          <span>← 净增减少（元）</span>
          <span>0</span>
          <span>净增增加（元） →</span>
        </div>
        <div class="lc-bars">${barHtml}</div>
        <p class="lc-formula">逐项算式（${esc(meta.label)}）：<code>${esc(dec.expr)}</code></p>
      </div>`;
  }

  function mount(root, state, rows) {
    if (!root) return;
    const dataset = parseDataset(rows);
    if (!dataset) {
      root.innerHTML = `<p class="lc-error">十店合成实验数据缺失或格式不完整（需包含 C101–C200 的 base / book / auto 记录）。</p>`;
      return;
    }
    initState(state);
    if (!dataset.byId.has(state.caseId)) state.caseId = BASE_CASE;

    // 每次 mount 重建内部包装容器并在其上绑定事件，彻底避免重入时在外部 root 叠加重复监听
    root.replaceChildren();
    const wrap = document.createElement("div");
    wrap.className = "lc-wrap";
    root.append(wrap);

    function hasCompletedOriginal() {
      return state.firstSigned && Object.keys(state.secondSigns).some(k => k.startsWith(BASE_CASE + ":"));
    }

    function activeCaseGroup() {
      const unlocked = hasCompletedOriginal();
      const cid = unlocked && dataset.byId.has(state.caseId) ? state.caseId : BASE_CASE;
      return dataset.byId.get(cid) || dataset.byId.get(BASE_CASE);
    }

    function render() {
      const baseGroup = dataset.byId.get(BASE_CASE);
      const unlocked = hasCompletedOriginal();
      if (!unlocked) state.caseId = BASE_CASE;
      const currGroup = activeCaseGroup();
      const floorEv = evaluateFloor(currGroup, state.floor);
      const miniHtml = typeof Miniatures !== "undefined" ? Miniatures.part(4) : "";

      const c119Base = baseGroup.base;
      const c119Auto = baseGroup.auto;
      const c119MoreSold = c119Auto.sold - c119Base.sold;
      const c119RateBase = (100 * c119Base.sold / c119Base.demand).toFixed(2) + "%";
      const c119RateAuto = (100 * c119Auto.sold / c119Auto.demand).toFixed(2) + "%";

      // 第一部分：签前严格只给 90 天销量与最差店满足率，零费用/零答案泄露
      let firstBodyHtml = "";
      if (!state.firstSigned) {
        firstBodyHtml = `
          <fieldset class="lc-fieldset">
            <legend class="lc-legend">只看上方 90 天销量与最差店满足率，你愿意签哪张单？</legend>
            <div class="lc-choices">
              <label class="lc-choice">
                <input type="radio" name="lc-first-pick" value="base" ${state.firstDraft === "base" ? "checked" : ""}>
                <span class="lc-choice-title">签「不调拨」（停派跨店车）</span>
                <span class="lc-choice-sub">90 天售出 ${fmtInt(c119Base.sold)} 件 · 最差门店满足率 ${fmtPct(c119Base.worst)}</span>
              </label>
              <label class="lc-choice">
                <input type="radio" name="lc-first-pick" value="auto" ${state.firstDraft === "auto" ? "checked" : ""}>
                <span class="lc-choice-title">签「按模型调拨」（继续派车）</span>
                <span class="lc-choice-sub">90 天售出 ${fmtInt(c119Auto.sold)} 件（+${fmtInt(c119MoreSold)} 件）· 最差门店 ${fmtPct(c119Auto.worst)}</span>
              </label>
            </div>
          </fieldset>
          <div class="lc-actions">
            <button type="button" class="lc-btn-primary" data-lc-act="sign-first">签下第一张单</button>
            <span class="lc-action-hint">无默认选项；先表态签字，再揭晓毛利、车费、晚到与余货账。</span>
          </div>
          ${state.firstError ? `<p class="lc-error" role="alert">${esc(state.firstError)}</p>` : ""}
          <div class="lc-gate-box">
            <strong>签后依次开放：</strong>① 期末四项损益逐项核算；② 调整最差门店服务线（真实比较三种方法并签第二次）；③ C101–C200 共 100 局合成样本与反例抽查。
          </div>`;
      } else {
        const savedMeta = POLICY_META[state.firstSaved] || POLICY_META.auto;
        const c119Dec = decompose(c119Auto, c119Base);
        const pickedAuto = state.firstSaved === "auto";
        const verdictHead = pickedAuto
          ? `首签揭晓：多卖了 ${fmtInt(c119MoreSold)} 件，期末净资产反而少增 440 元`
          : `首签揭晓：不设门店服务底线时，停派车确实多留了 440 元`;
        const verdictText = `在 ${BASE_CASE} 局，按模型派了 ${c119Auto.trips} 趟车（其中 ${c119Auto.late} 趟晚到）：多卖 ${c119MoreSold} 件带来 +${fmtInt(c119Dec.marginVal)} 元毛利，期末少剩 ${Math.abs(c119Dec.dRem)} 件余货少折损 +${fmtInt(c119Dec.salvageVal)} 元，但整车运费 ${fmtSigned(c119Dec.tripVal)} 元与晚到加付 ${fmtSigned(c119Dec.lateVal)} 元合计花掉 972 元，期末净增 ${fmtInt(c119Auto.net)} 元低于不调拨的 ${fmtInt(c119Base.net)} 元（差 ${fmtSigned(c119Dec.dNet)} 元）。`;

        firstBodyHtml = `
          <div class="lc-receipt-bar" role="status">
            <div class="lc-receipt-text">
              <span class="lc-receipt-badge">首签存根 · 已保留</span>
              <strong>${BASE_CASE} 仅看销量与最差店满足率时，你签了「${esc(savedMeta.name)}」。</strong>
            </div>
            <button type="button" class="lc-btn-secondary" data-lc-act="reset-all">重来本题</button>
          </div>
          <div class="lc-verdict ${pickedAuto ? "is-warn" : ""}">
            <p class="lc-verdict-title">${esc(verdictHead)}</p>
            <p class="lc-verdict-body">${esc(verdictText)}</p>
          </div>
          ${currGroup.id !== BASE_CASE ? `
            <div class="lc-receipt-bar">
              <div class="lc-receipt-text">现在看 <strong>${esc(currGroup.id)}</strong> 的四项损益账（原题 ${BASE_CASE} 为 <code>124\u00d74 \u2212 70\u00d712 \u2212 22\u00d76 + 12\u00d73 = \u2212440 元</code>）。</div>
              <button type="button" class="lc-btn-secondary" data-lc-act="back-c119">切回原题 ${BASE_CASE}</button>
            </div>
          ` : ""}
          ${renderDecomposeBox(currGroup, state.diffPair)}`;
      }

      // 第二部分：调整最差门店服务线，同台比较三种方法并签第二次（仅在首签后渲染）
      let secondSectionHtml = "";
      if (state.firstSigned) {
        const floorKey = `${currGroup.id}:${state.floor}`;
        const signedSecondPick = state.secondSigns[floorKey] || "";
        const draftSecondPick = state.secondDrafts[floorKey] || "";
        const isFloorSigned = Boolean(signedSecondPick);
        const floorLabel = state.floor === 0 ? "不设最差店服务线（0%）" : `最差门店满足率 ≥ ${state.floor}%`;

        const presetBtns = FLOOR_PRESETS.map(p => {
          const mark = state.secondSigns[`${currGroup.id}:${p.val}`] ? " · 已签" : "";
          return `
            <button type="button" class="lc-floor-btn" data-lc-floor="${p.val}" aria-pressed="${state.floor === p.val}">
              <b>${esc(p.label)}</b>
              <small>${esc(p.tag + mark)}</small>
            </button>`;
        }).join("");

        const candidatesHtml = floorEv.items.map(it => {
          const d = it.data;
          const pctNum = Math.max(0, Math.min(100, 100 * d.worst));
          const isWin = isFloorSigned && floorEv.bestKey === it.key;
          const stateCls = !isFloorSigned ? "" : (isWin ? "is-winner" : it.pass ? "is-pass" : "is-fail");
          const statusTxt = !isFloorSigned
            ? it.meta.desc
            : state.floor === 0
              ? "无门槛限制"
              : it.pass
                ? `达标（超线 +${it.gapPp.toFixed(2)} 个百分点）`
                : `不合格（差 ${Math.abs(it.gapPp).toFixed(2)} 个百分点）`;
          const statusColor = !isFloorSigned ? "" : (it.pass ? "pos" : "neg");
          const fillCls = !isFloorSigned ? "is-neutral" : (it.pass ? "is-pass" : "is-fail");
          return `
            <div class="lc-cand ${stateCls}">
              <div class="lc-cand-head">
                <div class="lc-cand-name">
                  <b>${esc(it.meta.name)}</b>
                  <span class="lc-cand-status ${statusColor}">${esc(statusTxt)}${isWin ? " · 本线可签最优" : ""}</span>
                </div>
                <span class="lc-cand-net">净增 ${fmtInt(d.net)} 元</span>
              </div>
              <div class="lc-cand-ruler" aria-hidden="true">
                <span>最差店 ${fmtPct(d.worst)}</span>
                <div class="lc-ruler-track">
                  <span class="lc-ruler-fill ${fillCls}" style="width:${pctNum.toFixed(2)}%"></span>
                  ${state.floor > 0 ? `<span class="lc-ruler-line" style="left:${state.floor}%"></span>` : ""}
                </div>
                <span style="text-align:right">${state.floor > 0 ? `线 ${state.floor}%` : "不设线"}</span>
              </div>
              <div class="lc-cand-facts">
                <span>实售 ${fmtInt(d.sold)} / ${fmtInt(d.demand)} 件（全网 ${(100 * d.sold / d.demand).toFixed(2)}%）</span>
                <span>派车 ${fmtInt(d.trips)} 趟（晚到 ${fmtInt(d.late)} 趟，车账 ${d.trips ? "\u2212" + fmtInt(12 * d.trips + 6 * d.late) : "0"} 元）</span>
                <span>期末余货 ${fmtInt(d.remaining)} 件</span>
              </div>
            </div>`;
        }).join("");

        const secondOptions = [
          { val: "base", title: "签「不调拨」", sub: `最差店 ${fmtPct(currGroup.base.worst)} · 净增 ${fmtInt(currGroup.base.net)} 元` },
          { val: "book", title: "签「固定调拨规则」", sub: `最差店 ${fmtPct(currGroup.book.worst)} · 净增 ${fmtInt(currGroup.book.net)} 元` },
          { val: "auto", title: "签「按模型调拨」", sub: `最差店 ${fmtPct(currGroup.auto.worst)} · 净增 ${fmtInt(currGroup.auto.net)} 元` },
          { val: "none", title: "三张单都不签", sub: "若判断三张单均未达到当前服务线，选此项退回重谈" }
        ];

        let secondDecisionBlock = "";
        if (!isFloorSigned) {
          secondDecisionBlock = `
            <fieldset class="lc-fieldset">
              <legend class="lc-legend">按当前约束（${esc(floorLabel)}），在 ${esc(currGroup.id)} 局你签哪张单？</legend>
              <div class="lc-choices is-four">
                ${secondOptions.map(opt => `
                  <label class="lc-choice">
                    <input type="radio" name="lc-second-pick" value="${opt.val}" ${draftSecondPick === opt.val ? "checked" : ""}>
                    <span class="lc-choice-title">${esc(opt.title)}</span>
                    <span class="lc-choice-sub">${esc(opt.sub)}</span>
                  </label>
                `).join("")}
              </div>
            </fieldset>
            <div class="lc-actions">
              <button type="button" class="lc-btn-primary" data-lc-act="sign-second">按 ${state.floor === 0 ? "不设线" : state.floor + "% 服务线"} 签第二次</button>
              <span class="lc-action-hint">先过最差门店服务线，再在合格方案里选期末净增最高的一张；无合格方案则全不签。</span>
            </div>
            ${state.secondError ? `<p class="lc-error" role="alert">${esc(state.secondError)}</p>` : ""}`;
        } else {
          const matched = signedSecondPick === floorEv.bestKey;
          const pickedLabel = secondOptions.find(o => o.val === signedSecondPick)?.title || signedSecondPick;
          const bestLabel = floorEv.bestKey === "none" ? "三张单都不签" : `签「${POLICY_META[floorEv.bestKey].name}」`;
          let whyChanged = "";
          if (floorEv.bestKey === "none") {
            const topWorst = Math.max(currGroup.base.worst, currGroup.book.worst, currGroup.auto.worst);
            const topTotalSold = Math.max(currGroup.base.sold, currGroup.book.sold, currGroup.auto.sold);
            const demand = currGroup.base.demand;
            const topTotalRate = demand > 0 ? topTotalSold / demand : 0;
            const totalPctStr = (100 * topTotalRate).toFixed(2) + "%";
            if (topTotalRate + 1e-12 >= floorEv.threshold) {
              whyChanged = `十店合并的全网总满足率最高已达 ${totalPctStr}（${fmtInt(topTotalSold)} / ${fmtInt(demand)} 件），高于 ${state.floor}%；但硬约束考核的是最差单店，三种方法的最差门店满足率最高仅 ${fmtPct(topWorst)}（差 ${(state.floor - 100 * topWorst).toFixed(2)} 个百分点），局部短板门店未过 ${state.floor}% 线，故三张单都不能签。`;
            } else {
              whyChanged = `三种方法的最差门店满足率最高仅 ${fmtPct(topWorst)}，连十店合并的全网总满足率最高也只有 ${totalPctStr}（${fmtInt(topTotalSold)} / ${fmtInt(demand)} 件），同样低于 ${state.floor}%。总货源本身不足，仅靠跨店调拨无法达标，故三张单都不能签。`;
            }
          } else if (state.floor === 0) {
            const lead = floorEv.runnerUp ? `，比次优「${floorEv.runnerUp.meta.name}」多 ${fmtInt(floorEv.bestNet - floorEv.runnerUp.data.net)} 元` : "";
            whyChanged = `不设门店服务底线时，三张单均可参评，只比期末净资产增量：「${POLICY_META[floorEv.bestKey].name}」以 ${fmtInt(floorEv.bestNet)} 元居首${lead}。`;
          } else {
            const failedNames = floorEv.items.filter(i => !i.pass).map(i => `${i.meta.name}（${fmtPct(i.data.worst)}）`);
            const elimText = failedNames.length ? `${failedNames.join("、")}因未达 ${state.floor}% 服务线先出局；` : "三张单均过线；";
            const runnerText = floorEv.runnerUp
              ? `在合格方案里，「${POLICY_META[floorEv.bestKey].name}」（${fmtInt(floorEv.bestNet)} 元）领先「${floorEv.runnerUp.meta.name}」（${fmtInt(floorEv.runnerUp.data.net)} 元）+${fmtInt(floorEv.bestNet - floorEv.runnerUp.data.net)} 元。`
              : `「${POLICY_META[floorEv.bestKey].name}」是唯一过线方案（${fmtInt(floorEv.bestNet)} 元）。`;
            whyChanged = elimText + runnerText;
          }

          // C119 三条代表考核线的转折对照表：仅已复签的档位展示答案，未复签档位严格隐去结论防泄题
          const c0 = evaluateFloor(baseGroup, 0);
          const c80 = evaluateFloor(baseGroup, 80);
          const c95 = evaluateFloor(baseGroup, 95);
          const autoMinusBook119 = baseGroup.auto.net - baseGroup.book.net;
          const signed119_0 = Boolean(state.secondSigns[`${BASE_CASE}:0`]);
          const signed119_80 = Boolean(state.secondSigns[`${BASE_CASE}:80`]);
          const signed119_95 = Boolean(state.secondSigns[`${BASE_CASE}:95`]);

          secondDecisionBlock = `
            <div class="lc-receipt-bar" role="status">
              <div class="lc-receipt-text">
                <span class="lc-receipt-badge">复签记录 · ${state.floor === 0 ? "不设线" : state.floor + "% 线"}</span>
                你选了<strong>${esc(pickedLabel)}</strong>；${matched ? "与约束裁定一致" : `按硬约束应为「${esc(bestLabel)}」`}。
              </div>
              <button type="button" class="lc-btn-secondary" data-lc-act="resign-second">改判此线</button>
            </div>
            <div class="lc-verdict ${matched ? "" : "is-warn"}">
              <p class="lc-verdict-title">${esc(currGroup.id)} · ${esc(floorLabel)} → 应${esc(bestLabel)}</p>
              <p class="lc-verdict-body">${esc(whyChanged)}</p>
            </div>
            <div class="lc-shift-box">
              <h3>同一局 ${BASE_CASE}，考核线一换，可签的单如何变化？</h3>
              <div class="lc-table-wrap">
                <table class="lc-table lc-shift-table">
                  <thead>
                    <tr><th>最差店服务线</th><th>过线情况</th><th>复签核对结论</th></tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>不设线（0%）</strong></td>
                      <td>${signed119_0 ? "三案均参评" : "待复签"}</td>
                      <td>${signed119_0
                        ? `<strong>签${esc(POLICY_META[c0.bestKey].name)}</strong>（<span class="lc-num">${fmtInt(c0.bestNet)} 元</span>，省下 972 元车费与晚到费）`
                        : `<span class="lc-sec-note">切至「不设线」复签后揭晓</span>`}</td>
                    </tr>
                    <tr>
                      <td><strong>至少 80%</strong></td>
                      <td>${signed119_80 ? "固定规则、按模型" : "待复签"}</td>
                      <td>${signed119_80
                        ? `<strong>签${esc(POLICY_META[c80.bestKey].name)}</strong>（不调拨 77.76% 出局；模型比固定规则多 <span class="lc-num pos">+${fmtInt(autoMinusBook119)} 元</span>：多卖 17 件 +68、少跑 7 趟 +84、少晚 1 趟 +6、少余货 17 件 +51）`
                        : `<span class="lc-sec-note">切至「80%」复签后揭晓</span>`}</td>
                    </tr>
                    <tr>
                      <td><strong>至少 95%</strong></td>
                      <td>${signed119_95 ? (c95.passed.length ? c95.passed.length + " 案" : "0 案过线") : "待复签"}</td>
                      <td>${signed119_95
                        ? `<strong>三张全不签</strong>（最差店最高 81.52%、全网最高 84.58%，均低于 95%）`
                        : `<span class="lc-sec-note">切至「95%」复签后揭晓</span>`}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>`;
        }

        const minusBtnText = state.floor === 75 ? "撤线 → 0%" : "−1%";
        const minusBtnAria = state.floor === 75 ? "从 75% 撤回不设服务线（0%）" : "服务线调低 1 个百分点";
        const plusBtnText = state.floor === 0 ? "设线 → 75%" : "+1%";
        const plusBtnAria = state.floor === 0 ? "从不设线跳至 75% 服务线" : "服务线调高 1 个百分点";

        secondSectionHtml = `
          <section class="lc-section" aria-labelledby="lc-sec2-title">
            <div class="lc-sec-head">
              <h2 id="lc-sec2-title">第二张单 · 每家店都要达标</h2>
              <span class="lc-sec-note">可切换不同服务线反复签字比较</span>
            </div>
            <p class="lc-desc">先定每家店至少要满足多少需求，再从达标的办法里选净增最高的。三种办法都达不到，便一张也不签。</p>
            <div class="lc-floor-panel">
              <div class="lc-floor-top">
                <span class="lc-floor-label">选择每家店最低需求满足率：</span>
                <div class="lc-floor-stepper" role="group" aria-label="调整最差店服务线百分比">
                  <button type="button" class="lc-step-btn" data-lc-floor-step="-1" ${state.floor <= 0 ? "disabled" : ""} aria-label="${minusBtnAria}">${minusBtnText}</button>
                  <span class="lc-floor-curr">${state.floor === 0 ? "不设线" : state.floor + "%"}</span>
                  <button type="button" class="lc-step-btn" data-lc-floor-step="1" ${state.floor >= 95 ? "disabled" : ""} aria-label="${plusBtnAria}">${plusBtnText}</button>
                </div>
              </div>
              <div class="lc-floor-tabs" role="group" aria-label="常用最差门店服务线档位">${presetBtns}</div>
            </div>
            <div class="lc-candidates">${candidatesHtml}</div>
            ${secondDecisionBlock}
          </section>`;
      }

      // 第三部分：完成原题两次签字后，开放 C101–C200 全部 100 局动态统计与反例换局
      let thirdSectionHtml = "";
      if (state.firstSigned && !unlocked) {
        thirdSectionHtml = `
          <div class="lc-gate-box">
            <strong>先做完原题 ${BASE_CASE} 的第二次签字：</strong>在上方任一服务线下完成复签后，立即开放 C101–C200 共 ${dataset.list.length} 局合成样本统计与反例抽查。
          </div>`;
      } else if (unlocked) {
        const sum = summarizeHundred(dataset.list, state.floor);
        const ab = sum.autoVsBase;
        const ak = sum.autoVsBook;
        const activeFilter = sum.filters.find(f => f.id === state.filterId) || sum.filters[0];
        const chipCases = activeFilter.cases.slice(0, 12);

        const distSeg = (key, cls) => {
          const cnt = sum.winCount[key];
          if (!cnt) return "";
          const pct = (100 * cnt / sum.n).toFixed(2);
          return `<span class="lc-dist-seg ${cls}" style="width:${pct}%"></span>`;
        };

        const currSlotSigned = Boolean(state.secondSigns[`${currGroup.id}:${state.floor}`]);
        const dNetBase = currGroup.auto.net - currGroup.base.net;
        const dNetBook = currGroup.auto.net - currGroup.book.net;
        const dWorstBase = currGroup.auto.worst - currGroup.base.worst;
        let caseDiag = "";
        if (!currSlotSigned) {
          caseDiag = `${currGroup.id} 题面数据：模型相对不调拨多卖 ${fmtInt(currGroup.auto.sold - currGroup.base.sold)} 件，派 ${currGroup.auto.trips} 趟（晚 ${currGroup.auto.late} 趟），净增差 ${fmtSigned(dNetBase)} 元；最差店满足率由 ${fmtPct(currGroup.base.worst)} 变为 ${fmtPct(currGroup.auto.worst)}（${fmtPp(dWorstBase)}）；相对固定规则净增差 ${fmtSigned(dNetBook)} 元。在上方完成 ${currGroup.id} 当前服务线复签后揭晓本线应签结论。`;
        } else {
          const curBest = floorEv.bestKey === "none" ? "三张单都不签" : `签「${POLICY_META[floorEv.bestKey].name}」`;
          const fTxt = state.floor === 0 ? "不设线" : `${state.floor}% 服务线`;
          caseDiag = `${currGroup.id} 复签核对：模型相对不调拨多卖 ${fmtInt(currGroup.auto.sold - currGroup.base.sold)} 件，派 ${currGroup.auto.trips} 趟（晚 ${currGroup.auto.late} 趟），净增差 ${fmtSigned(dNetBase)} 元；最差店满足率 ${fmtPct(currGroup.base.worst)} → ${fmtPct(currGroup.auto.worst)}（${dWorstBase >= 0 ? "改善" : "反降"} ${fmtPp(dWorstBase)}）；相对固定规则净增差 ${fmtSigned(dNetBook)} 元；按当前 ${fTxt} 应${curBest}。`;
        }

        const idxInAll = dataset.list.findIndex(g => g.id === currGroup.id);
        const prevId = idxInAll > 0 ? dataset.list[idxInAll - 1].id : "";
        const nextId = idxInAll >= 0 && idxInAll < dataset.list.length - 1 ? dataset.list[idxInAll + 1].id : "";

        thirdSectionHtml = `
          <section class="lc-section" aria-labelledby="lc-sec3-title">
            <div class="lc-sec-head">
              <h2 id="lc-sec3-title">再试 ${sum.n} 局，派车的账还一样吗？</h2>
              <span class="lc-sec-note">C101–C200 · 同一局的三种办法共用一份需求记录</span>
            </div>
            <p class="lc-desc">把两条对照都留给判断：不设服务线看车费吃掉了多少新增毛利；设了服务线再抽查模型赢、固定规则反超或模型反而拉低最差店的反例。</p>

            <div class="lc-hundred-grid">
              <div class="lc-hcol">
                <h3>模型与不调拨（${sum.n} 局）</h3>
                <p class="lc-hbig ${ab.avgNetDiff >= 0 ? "pos" : "neg"}">局均净增差 ${fmtSigned(ab.avgNetDiff, 2)} 元</p>
                <ul class="lc-hlist">
                  <li><span>净增更高 / 更低</span><strong>赢 ${ab.wins} 局 · 输 ${ab.losses} 局${ab.ties ? ` · 平 ${ab.ties} 局` : ""}</strong></li>
                  <li><span>销量增加局数</span><strong>${ab.moreSold} / ${sum.n} 局（均 ${fmtSigned(ab.avgSoldDiff, 2)} 件）</strong></li>
                  <li><span>最差店满足率变化</span><strong>升 ${ab.worstUp} · 平 ${ab.worstSame} · 降 ${ab.worstDown} 局</strong></li>
                  <li><span>局均新增毛利</span><strong class="pos">${fmtSigned(ab.avgMargin, 2)} 元</strong></li>
                  <li><span>局均运费 + 晚到费</span><strong class="neg">${fmtSigned(ab.avgTripCost, 2)} / ${fmtSigned(ab.avgLateCost, 2)} 元</strong></li>
                  <li><span>局均余货退出折损差</span><strong class="${ab.avgSalvage >= 0 ? "pos" : "neg"}">${fmtSigned(ab.avgSalvage, 2)} 元</strong></li>
                </ul>
              </div>
              <div class="lc-hcol">
                <h3>模型与固定规则（${sum.n} 局）</h3>
                <p class="lc-hbig ${ak.avgNetDiff >= 0 ? "pos" : "neg"}">局均净增差 ${fmtSigned(ak.avgNetDiff, 2)} 元</p>
                <ul class="lc-hlist">
                  <li><span>净增更高 / 更低</span><strong>赢 ${ak.wins} 局 · 输 ${ak.losses} 局${ak.ties ? ` · 平 ${ak.ties} 局` : ""}</strong></li>
                  <li><span>最差店满足率高于固定规则</span><strong>${ak.worstUp} / ${sum.n} 局</strong></li>
                  <li><span>局均销量差</span><strong>${fmtSigned(ak.avgSoldDiff, 2)} 件</strong></li>
                  <li><span>局均派车趟数差</span><strong>${fmtSigned(ak.avgTripsDiff, 2)} 趟</strong></li>
                  <li><span>局均晚到趟数差</span><strong>${fmtSigned(ak.avgLateDiff, 2)} 趟</strong></li>
                  <li><span>局均期末余货差</span><strong>${fmtSigned(ak.avgRemDiff, 2)} 件</strong></li>
                </ul>
              </div>
            </div>

            ${currSlotSigned ? `
            <div class="lc-floor-dist">
              <div><strong>当前服务线（${state.floor === 0 ? "不设线" : state.floor + "%"}）下的 ${sum.n} 局应签分布：</strong>达标局数为 不调拨 ${sum.passCount.base} 局、固定规则 ${sum.passCount.book} 局、按模型 ${sum.passCount.auto} 局。</div>
              <div class="lc-dist-bar" aria-hidden="true">
                ${distSeg("base", "is-base")}${distSeg("book", "is-book")}${distSeg("auto", "is-auto")}${distSeg("none", "is-none")}
              </div>
              <div class="lc-dist-legend">
                <span>签不调拨：<strong>${sum.winCount.base} 局</strong></span>
                <span>签固定规则：<strong>${sum.winCount.book} 局</strong></span>
                <span>签按模型：<strong>${sum.winCount.auto} 局</strong></span>
                <span>全不签：<strong>${sum.winCount.none} 局</strong></span>
              </div>
            </div>` : ""}

            <div class="lc-explorer">
              <div class="lc-filter-row" role="group" aria-label="按反例类型筛选合成局">
                ${sum.filters.map(f => `
                  <button type="button" class="lc-filter-btn" data-lc-filter="${f.id}" aria-pressed="${f.id === activeFilter.id}">
                    ${esc(f.label)}（${f.cases.length} 局）
                  </button>
                `).join("")}
              </div>
              <p class="lc-action-hint" style="margin:0 0 8px">${esc(activeFilter.note)}</p>
              <div class="lc-picker-row">
                <label for="lc-case-picker">换局 · 看模型比不调拨多赚多少</label>
                <select id="lc-case-picker" class="lc-case-select">
                  ${dataset.list.map(g => {
                    const d0 = g.auto.net - g.base.net;
                    return `<option value="${g.id}" ${g.id === currGroup.id ? "selected" : ""}>${g.id} · ${fmtSigned(d0)} 元</option>`;
                  }).join("")}
                </select>
                <button type="button" class="lc-btn-secondary" data-lc-goto="${prevId}" ${!prevId ? "disabled" : ""}>← 上一局</button>
                <button type="button" class="lc-btn-secondary" data-lc-goto="${nextId}" ${!nextId ? "disabled" : ""}>下一局 →</button>
                ${currGroup.id !== BASE_CASE ? `<button type="button" class="lc-btn-secondary" data-lc-act="back-c119">回到原题 ${BASE_CASE}</button>` : ""}
              </div>
              ${chipCases.length > 1 ? `
                <div class="lc-chips" role="group" aria-label="${esc(activeFilter.label)}代表局号">
                  ${chipCases.map(cid => `
                    <button type="button" class="lc-case-chip" data-lc-goto="${cid}" aria-pressed="${cid === currGroup.id}">${cid}</button>
                  `).join("")}
                </div>
              ` : ""}
            </div>

            <div class="lc-verdict">
              <p class="lc-verdict-title">${esc(currGroup.id)} · 查这笔账</p>
              <p class="lc-verdict-body">${esc(caseDiag)}</p>
            </div>
          </section>`;
      }

      wrap.innerHTML = `
        <header class="lc-head">
          <div>
            <p class="lc-kicker">十店调拨 · 90 天合成账 · ${BASE_CASE}</p>
            <h1><span class="clause">十店多卖 124 件，</span><span class="clause">还该派车吗？</span></h1>
          </div>
          <div class="lc-mini" aria-hidden="true">${miniHtml}</div>
        </header>
        <p class="lc-lede">十家店一共要卖 ${fmtInt(c119Base.demand)} 件才能满足全部需求。先看销量和最差一家店的满足率，选派车还是不派。等车费账单到了，再签一次。</p>

        ${renderMiniatureScene(currGroup, state, floorEv)}

        <section class="lc-section" aria-labelledby="lc-sec1-title">
          <div class="lc-sec-head">
            <h2 id="lc-sec1-title">第一张单 · 看销量和最差的一家店</h2>
            <span class="lc-sec-note">原题 ${BASE_CASE} · 签前隐去毛利、运费、晚到与余货</span>
          </div>
          <div class="lc-table-wrap">
            <table class="lc-table">
              <thead>
                <tr>
                  <th>${BASE_CASE}（90 天）</th>
                  <th>不调拨</th>
                  <th>按模型调拨</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>十店合计总需求</td>
                  <td><span class="lc-num">${fmtInt(c119Base.demand)} 件</span></td>
                  <td><span class="lc-num">${fmtInt(c119Auto.demand)} 件</span></td>
                </tr>
                <tr>
                  <td>90 天合计实售</td>
                  <td><span class="lc-num">${fmtInt(c119Base.sold)} 件</span> <span class="lc-delta-note">（${c119RateBase}）</span></td>
                  <td><span class="lc-num">${fmtInt(c119Auto.sold)} 件</span> <span class="lc-delta-note">（+${fmtInt(c119MoreSold)} 件 · ${c119RateAuto}）</span></td>
                </tr>
                <tr>
                  <td>最差门店需求满足率</td>
                  <td><span class="lc-num">${fmtPct(c119Base.worst)}</span></td>
                  <td><span class="lc-num">${fmtPct(c119Auto.worst)}</span> <span class="lc-delta-note">（${fmtPp(c119Auto.worst - c119Base.worst)}）</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          ${firstBodyHtml}
        </section>

        ${secondSectionHtml}
        ${thirdSectionHtml}

        <p class="lc-footnote">注：本练习使用 C101–C200 共 ${dataset.list.length} 局独立 90 天合成路径，同局内各策略面对相同外生需求与配送事件；模型假设历史未满足需求可观测，而真实门店收银通常只记录实售，不能据此推断真实门店收益。</p>
      `;
    }

    function evaluateFloorCount(list, fPct) {
      let b = 0, k = 0, a = 0;
      const th = fPct / 100;
      for (const g of list) {
        if (g.base.worst + 1e-12 >= th) b++;
        if (g.book.worst + 1e-12 >= th) k++;
        if (g.auto.worst + 1e-12 >= th) a++;
      }
      return `${b} / ${k} / ${a} 局`;
    }

    wrap.addEventListener("change", event => {
      const t = event.target;
      if (t.name === "lc-first-pick") {
        state.firstDraft = t.value;
        state.firstError = "";
        render();
        const input = wrap.querySelector(`input[name="lc-first-pick"][value="${CSS.escape(t.value)}"]`);
        if (input) input.focus({ preventScroll: true });
      } else if (t.name === "lc-second-pick") {
        const currId = activeCaseGroup().id;
        state.secondDrafts[`${currId}:${state.floor}`] = t.value;
        state.secondError = "";
        render();
        const input = wrap.querySelector(`input[name="lc-second-pick"][value="${CSS.escape(t.value)}"]`);
        if (input) input.focus({ preventScroll: true });
      } else if (t.id === "lc-case-picker") {
        if (dataset.byId.has(t.value)) {
          state.caseId = t.value;
          state.secondError = "";
          render();
          const sel = wrap.querySelector("#lc-case-picker");
          if (sel) sel.focus({ preventScroll: true });
        }
      }
    });

    wrap.addEventListener("click", event => {
      const spot = event.target.closest("[data-lc-spot]");
      if (spot && !state.firstSigned) {
        const val = spot.getAttribute("data-lc-spot");
        if (val === "base" || val === "auto") {
          state.firstDraft = val;
          state.firstError = "";
          render();
        }
        return;
      }

      const btn = event.target.closest("button");
      if (!btn || btn.disabled) return;
      const d = btn.dataset;

      if (d.lcAct === "sign-first") {
        if (state.firstDraft !== "base" && state.firstDraft !== "auto") {
          state.firstError = "请先在「不调拨」与「按模型调拨」中选定一项，再签第一张单。";
          render();
          const firstRadio = wrap.querySelector('input[name="lc-first-pick"]');
          if (firstRadio) firstRadio.focus();
          return;
        }
        state.firstSigned = true;
        state.firstSaved = state.firstDraft;
        state.firstError = "";
        render();
        return;
      }

      if (d.lcAct === "reset-all") {
        state.firstDraft = "";
        state.firstSigned = false;
        state.firstSaved = "";
        state.firstError = "";
        state.diffPair = "auto-base";
        state.floor = 80;
        state.secondSigns = {};
        state.secondDrafts = {};
        state.secondError = "";
        state.caseId = BASE_CASE;
        state.filterId = "c119";
        render();
        const firstRadio = wrap.querySelector('input[name="lc-first-pick"]');
        if (firstRadio) firstRadio.focus();
        return;
      }

      if (d.lcPair) {
        state.diffPair = d.lcPair;
        render();
        const focusBtn = wrap.querySelector(`[data-lc-pair="${CSS.escape(d.lcPair)}"]`);
        if (focusBtn) focusBtn.focus({ preventScroll: true });
        return;
      }

      if (d.lcFloor !== undefined) {
        const nextFloor = Number(d.lcFloor);
        if (Number.isInteger(nextFloor) && nextFloor >= 0 && nextFloor <= 99) {
          state.floor = nextFloor;
          state.secondError = "";
          render();
          const focusBtn = wrap.querySelector(`[data-lc-floor="${nextFloor}"]`);
          if (focusBtn) focusBtn.focus({ preventScroll: true });
        }
        return;
      }

      if (d.lcFloorStep !== undefined) {
        const step = Number(d.lcFloorStep);
        let next = state.floor;
        if (state.floor === 0 && step > 0) next = 75;
        else if (state.floor <= 75 && step < 0) next = 0;
        else next = Math.max(0, Math.min(95, state.floor + step));
        state.floor = next;
        state.secondError = "";
        render();
        const stepSelector = `[data-lc-floor-step="${CSS.escape(d.lcFloorStep)}"]`;
        const focusBtn = wrap.querySelector(stepSelector);
        if (focusBtn && !focusBtn.disabled) focusBtn.focus({ preventScroll: true });
        return;
      }

      if (d.lcAct === "sign-second") {
        const currId = activeCaseGroup().id;
        const slotKey = `${currId}:${state.floor}`;
        const draft = state.secondDrafts[slotKey] || "";
        if (!["base", "book", "auto", "none"].includes(draft)) {
          state.secondError = "请先在四种复签决定中选择一项，再按当前服务线签字。";
          render();
          const firstRadio = wrap.querySelector('input[name="lc-second-pick"]');
          if (firstRadio) firstRadio.focus();
          return;
        }
        state.secondSigns[slotKey] = draft;
        delete state.secondDrafts[slotKey];
        state.secondError = "";
        render();
        return;
      }

      if (d.lcAct === "resign-second") {
        const currId = activeCaseGroup().id;
        const key = `${currId}:${state.floor}`;
        const prev = state.secondSigns[key] || "";
        delete state.secondSigns[key];
        state.secondDrafts[key] = prev;
        state.secondError = "";
        render();
        const radio = prev
          ? wrap.querySelector(`input[name="lc-second-pick"][value="${CSS.escape(prev)}"]`)
          : wrap.querySelector('input[name="lc-second-pick"]');
        if (radio) radio.focus({ preventScroll: true });
        return;
      }

      if (d.lcFilter) {
        state.filterId = d.lcFilter;
        state.secondError = "";
        const sum = summarizeHundred(dataset.list, state.floor);
        const hit = sum.filters.find(f => f.id === d.lcFilter);
        if (hit && hit.cases.length && !hit.cases.includes(state.caseId)) {
          state.caseId = hit.cases[0];
        }
        render();
        const focusBtn = wrap.querySelector(`[data-lc-filter="${CSS.escape(d.lcFilter)}"]`);
        if (focusBtn) focusBtn.focus({ preventScroll: true });
        return;
      }

      if (d.lcGoto) {
        if (dataset.byId.has(d.lcGoto)) {
          state.caseId = d.lcGoto;
          state.secondError = "";
          render();
        }
        return;
      }

      if (d.lcAct === "back-c119") {
        state.caseId = BASE_CASE;
        state.filterId = "c119";
        state.secondError = "";
        render();
      }
    });

    render();
  }

  return { mount };
})();
