// 槐荫小铺 · 新手首战与百月盲测对决（严格隔离于 root，仅暴露 window.LabDuel.mount(root, state, engine)）
// 短路径：先选想保的目标 → 选预测与余量 → 练 12 个月 → 明确签定 → 看 100 个独立月 → 选一次看似矛盾的结果自查并说清差额。
// 改参数须重练，签定后改目标须回练习重签；盲测前零结果零暗示；已揭晓批次记入 seenBatches 标为旧批次复盘；保留首签、换批、30 天追账与跳章返回。
;(function () {
  "use strict";

  const OPEN_HISTORY = [
    8, 9, 7, 9, 11, 16, 15,
    8, 8, 9, 10, 12, 15, 14,
    7, 9, 8, 10, 11, 17, 16,
    8, 10, 8, 9, 12, 16, 15
  ];
  const BOX = 6, PER_BOX = 36, OPEN_STOCK = 24, OPEN_CASH = 1000, LEAD = 2, LIFE = 5;
  const OPPONENT = Object.freeze({ depth: 3, extra: 6, label: "三层树 + 6 瓶", short: "对手(三层+6)" });

  const GOAL_META = {
    pass: {
      key: "pass",
      name: "保 95% 达标月",
      short: "保达标",
      desc: "少断货，争取更多月份卖出 ≥95% 需求",
      tip: "多备货能少断货，但 5 天卖不完每瓶亏 6 元进价。"
    },
    net: {
      key: "net",
      name: "保月均净增",
      short: "保净增",
      desc: "控报废与月底余货折价，争取每月多赚",
      tip: "少备货能省报废和折价，但断货少赚 4 元且易掉出 95% 线。"
    }
  };

  const DEPTH_META = {
    0: {
      depth: 0,
      name: "近七天均值",
      short: "均值",
      rule: "取近 7 天实售平均，不分平日和周末"
    },
    1: {
      depth: 1,
      name: "一层回归树",
      short: "一层树",
      rule: "按历史实售找最明显的一处高低，分两组估"
    },
    3: {
      depth: 3,
      name: "三层回归树",
      short: "三层树",
      rule: "按周几、近期和上周同期细分成小格估"
    }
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
    const r = Math.round(n);
    return (Object.is(r, -0) ? 0 : r).toLocaleString("zh-CN");
  }

  function fmtSignedInt(n) {
    if (!Number.isFinite(n)) return "—";
    const r = Math.round(n);
    if (r > 0) return "+" + r.toLocaleString("zh-CN");
    if (r < 0) return "−" + Math.abs(r).toLocaleString("zh-CN");
    return "0";
  }

  function fmtDec(n, digits = 2) {
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString("zh-CN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  function fmtSignedDec(n, digits = 2) {
    if (!Number.isFinite(n)) return "—";
    if (n === 0) return (0).toFixed(digits);
    const sign = n > 0 ? "+" : "−";
    return sign + fmtDec(Math.abs(n), digits);
  }

  function fmtQty(n) {
    if (!Number.isFinite(n)) return "—";
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toFixed(2)));
  }

  function fmtPct(sold, demand) {
    if (!demand) return "—";
    return ((100 * sold) / demand).toFixed(2) + "%";
  }

  function planLabel(depth, extra) {
    const m = DEPTH_META[depth];
    if (!m) return "未选方案";
    return `${m.name} + ${extra} 瓶`;
  }

  function planShort(depth, extra) {
    const m = DEPTH_META[depth];
    if (!m) return "未选";
    return `${m.short}+${extra}`;
  }

  function goalLabel(goal) {
    return GOAL_META[goal]?.name || "未选目标";
  }

  // 仅用开局前已知 28 天实售与 24 瓶现货，实时推演第 1 天晨间的预测与拟签箱数（零未来数据）
  function previewOpeningOrder(depth, extra) {
    function treeAtOpening(h, step, limit) {
      if (limit <= 0) return mean(h.slice(-7));
      const lag = Math.max(7, step);
      const feat = i => [i % 7, h[i - step], h[i - lag]];
      let rows = [];
      for (let i = lag; i < h.length; i++) rows.push({ x: feat(i), y: h[i] });
      if (rows.length < 6) return mean(h.slice(-7));
      const q = feat(h.length + step - 1);
      const splits = [];
      for (let d = 0; d < limit; d++) {
        const n = rows.length, total = sum(rows.map(r => r.y));
        let best = 0, col = -1, thr = 0;
        for (let j = 0; j < 3; j++) {
          const sorted = rows.slice().sort((a, b) => a.x[j] - b.x[j]);
          let left = 0;
          for (let k = 1; k <= n - 3; k++) {
            const row = sorted[k - 1];
            left += row.y;
            if (k < 3 || row.x[j] === sorted[k].x[j]) continue;
            const gain = (n * left - k * total) ** 2 / (k * (n - k));
            if (gain > best) {
              best = gain;
              col = j;
              thr = row.x[j];
            }
          }
        }
        if (!best || col < 0) break;
        const low = q[col] <= thr;
        rows = rows.filter(r => (r.x[col] <= thr) === low);
        splits.push({ col, thr, low, count: rows.length });
      }
      return { val: mean(rows.map(r => r.y)), leafCount: rows.length, splits };
    }

    const r1 = depth === 0 ? { val: mean(OPEN_HISTORY.slice(-7)), leafCount: 7, splits: [] } : treeAtOpening(OPEN_HISTORY, 1, depth);
    const r2 = depth === 0 ? { val: mean(OPEN_HISTORY.slice(-7)), leafCount: 7, splits: [] } : treeAtOpening(OPEN_HISTORY, 2, depth);
    const r3 = depth === 0 ? { val: mean(OPEN_HISTORY.slice(-7)), leafCount: 7, splits: [] } : treeAtOpening(OPEN_HISTORY, 3, depth);
    const path = [r1.val, r2.val, r3.val];
    let rem = OPEN_STOCK;
    for (let t = 0; t < LEAD; t++) {
      rem = Math.max(0, rem - path[t]);
    }
    const available = rem;
    const target = path[2] + extra;
    const gap = Number(Math.max(0, target - available).toFixed(9));
    const cap = Math.floor(OPEN_CASH / PER_BOX);
    const boxes = Math.min(cap, Math.ceil(gap / BOX));
    return {
      path,
      available,
      target,
      gap,
      boxes,
      leafCount3: r3.leafCount,
      splitsCount3: r3.splits.length
    };
  }

  // 对一组月份（12月练习 或 100月盲测）汇总玩家与对手的全部核账指标
  function summarizeDuel(playerMonths, oppMonths) {
    const n = playerMonths.length;
    const sumField = (arr, k) => arr.reduce((acc, m) => acc + Number(m[k] || 0), 0);
    const countPass = arr => arr.reduce((acc, m) => acc + (m.passed ? 1 : 0), 0);

    const pPass = countPass(playerMonths);
    const oPass = countPass(oppMonths);
    const pTotalNet = sumField(playerMonths, "net");
    const oTotalNet = sumField(oppMonths, "net");
    const pAvgNet = pTotalNet / Math.max(1, n);
    const oAvgNet = oTotalNet / Math.max(1, n);
    const totalNetDiff = pTotalNet - oTotalNet;
    const avgNetDiff = totalNetDiff / Math.max(1, n);

    const pDemand = sumField(playerMonths, "demand");
    const pSold = sumField(playerMonths, "sold");
    const oSold = sumField(oppMonths, "sold");
    const pMissed = sumField(playerMonths, "missed");
    const oMissed = sumField(oppMonths, "missed");
    const pWasted = sumField(playerMonths, "wasted");
    const oWasted = sumField(oppMonths, "wasted");

    let wins = 0, ties = 0, losses = 0;
    let bestWin = null, worstLoss = null;
    const pairs = playerMonths.map((pm, idx) => {
      const om = oppMonths[idx];
      const netDiff = pm.net - om.net;
      if (netDiff > 0) {
        wins++;
        if (!bestWin || netDiff > bestWin.netDiff) bestWin = { id: pm.id, netDiff };
      } else if (netDiff < 0) {
        losses++;
        if (!worstLoss || netDiff < worstLoss.netDiff) worstLoss = { id: pm.id, netDiff };
      } else {
        ties++;
      }
      const pEnd = pm.days[pm.days.length - 1];
      const oEnd = om.days[om.days.length - 1];
      const pLeft = pEnd.stock + pEnd.transit;
      const oLeft = oEnd.stock + oEnd.transit;
      return {
        id: pm.id,
        idx,
        demand: pm.demand,
        target95: Math.ceil((pm.demand * 95) / 100),
        p: pm,
        o: om,
        pLeft,
        oLeft,
        leftDiff: pLeft - oLeft,
        netDiff,
        soldDiff: pm.sold - om.sold,
        missedDiff: pm.missed - om.missed,
        wastedDiff: pm.wasted - om.wasted
      };
    });

    const isExactMirror =
      wins === 0 &&
      losses === 0 &&
      pPass === oPass &&
      totalNetDiff === 0 &&
      pSold === oSold &&
      pWasted === oWasted;

    return {
      count: n,
      demand: pDemand,
      p: { pass: pPass, totalNet: pTotalNet, avgNet: pAvgNet, sold: pSold, missed: pMissed, wasted: pWasted },
      o: { pass: oPass, totalNet: oTotalNet, avgNet: oAvgNet, sold: oSold, missed: oMissed, wasted: oWasted },
      diff: {
        pass: pPass - oPass,
        totalNet: totalNetDiff,
        avgNet: avgNetDiff,
        sold: pSold - oSold,
        missed: pMissed - oMissed,
        wasted: pWasted - oWasted
      },
      wins,
      ties,
      losses,
      isExactMirror,
      bestWin,
      worstLoss,
      pairs
    };
  }

  // 按读者所选经营目标，直接引用当次账本真实数字给出结果解释（兼容同参全平与单项打平）
  function buildGoalReadout(goal, summary, pracSummaryForBlind = null) {
    if (!GOAL_META[goal]) {
      return {
        tone: "wait",
        head: "尚未选定想保的目标",
        body: "在第一步选「保 95% 达标月」或「保月均净增」后，这里按你的目标核对本账得失。"
      };
    }
    const { count, p, o, diff, wins, ties, losses, isExactMirror } = summary;
    const isBlind = count === 100;
    const scope = isBlind ? "100 个独立月" : "12 个练习月";

    if (isExactMirror) {
      return {
        tone: "tie",
        head: `目标「${GOAL_META[goal].name}」 · 与对手完全打平`,
        body: `${scope}两家每日订单完全一致：达标同为 ${p.pass}/${count} 月（累计缺货同为 ${fmtInt(p.missed)} 瓶），月均净增同为 ${fmtDec(p.avgNet, 2)} 元（0 胜 ${ties} 平 0 负，总差 0 元）。`
      };
    }

    if (goal === "pass") {
      let head = "";
      let main = "";
      let tone = "tie";
      if (diff.pass > 0) {
        tone = "win";
        head = `目标「保 95% 达标月」 · 多保住 +${diff.pass} 月`;
        main = `${scope}你达标 ${p.pass}/${count} 月，高于对手 ${o.pass}/${count} 月（少缺货 ${fmtInt(Math.abs(diff.missed))} 瓶）。`;
      } else if (diff.pass === 0) {
        tone = "tie";
        head = `目标「保 95% 达标月」 · 达标月数打平（${p.pass}/${count} 月）`;
        main = `${scope}两家同为 ${p.pass}/${count} 月过线（累计缺货你 ${fmtInt(p.missed)} 瓶 vs 对手 ${fmtInt(o.missed)} 瓶）。`;
      } else {
        tone = "loss";
        head = `目标「保 95% 达标月」 · 少达标 ${Math.abs(diff.pass)} 月`;
        main = `${scope}你达标 ${p.pass}/${count} 月，低于对手 ${o.pass}/${count} 月（多缺货 ${fmtInt(diff.missed)} 瓶）。`;
      }

      let side = "";
      if (diff.totalNet === 0) {
        side = `月均净增也严格打平（同为 ${fmtDec(p.avgNet, 2)} 元，总差 0 元）。`;
      } else if (diff.totalNet > 0) {
        side = `同时月均净增还高 ${fmtSignedDec(diff.avgNet, 2)} 元/月（总差 ${fmtSignedInt(diff.totalNet)} 元）。`;
      } else {
        const reason = diff.wasted > 0 ? `多报废 ${fmtInt(diff.wasted)} 瓶及月底余货折价，` : "";
        side = `代价是${reason}月均净增少 ${fmtDec(Math.abs(diff.avgNet), 2)} 元/月（总差 ${fmtSignedInt(diff.totalNet)} 元）。`;
      }

      let flip = "";
      if (isBlind && pracSummaryForBlind) {
        if (pracSummaryForBlind.diff.totalNet > 0 && diff.totalNet < 0) {
          flip = `（练习 12 月里净增曾高 ${fmtSignedDec(pracSummaryForBlind.diff.avgNet, 2)} 元/月，到 100 个新月里多备货的损耗显露出来。）`;
        } else if (pracSummaryForBlind.diff.pass > 0 && diff.pass <= 0) {
          flip = `（练习 12 月里达标曾多 ${pracSummaryForBlind.diff.pass} 月，到 100 个新月未能维持领先。）`;
        }
      }
      return { tone, head, body: main + side + flip };
    }

    // goal === "net"
    let head = "";
    let main = "";
    let tone = "tie";
    if (diff.totalNet > 0) {
      tone = "win";
      head = `目标「保月均净增」 · 月均高 ${fmtSignedDec(diff.avgNet, 2)} 元`;
      main = `${scope}你月均净增 ${fmtDec(p.avgNet, 2)} 元，高于对手 ${fmtDec(o.avgNet, 2)} 元（总差 ${fmtSignedInt(diff.totalNet)} 元，${wins} 胜 ${ties} 平 ${losses} 负）。`;
    } else if (diff.totalNet === 0) {
      tone = "tie";
      head = `目标「保月均净增」 · 总净增严格打平（0.00 元/月）`;
      main = `${scope}两家总净增同为 ${fmtInt(p.totalNet)} 元（月均 ${fmtDec(p.avgNet, 2)} 元；逐月 ${wins} 胜 ${ties} 平 ${losses} 负恰好抵消）。`;
    } else {
      tone = "loss";
      head = `目标「保月均净增」 · 月均少 ${fmtDec(Math.abs(diff.avgNet), 2)} 元`;
      const drag = diff.wasted > 0
        ? `累计多报废 ${fmtInt(diff.wasted)} 瓶`
        : `累计少卖 ${fmtInt(Math.max(0, o.sold - p.sold))} 瓶`;
      main = `${scope}你月均净增 ${fmtDec(p.avgNet, 2)} 元，低于对手 ${fmtDec(o.avgNet, 2)} 元（总差 ${fmtSignedInt(diff.totalNet)} 元，${drag}）。`;
    }

    let side = "";
    if (diff.pass === 0) {
      side = `达标月数与对手持平（${p.pass}/${count} 月）。`;
    } else if (diff.pass > 0) {
      side = diff.totalNet < 0
        ? `虽然达标多了 ${diff.pass} 月（${p.pass} vs ${o.pass} 月），但多备货损耗超过了增收毛利。`
        : `同时达标还多了 ${diff.pass} 月（${p.pass} vs ${o.pass} 月）。`;
    } else {
      side = `同时达标比对手少 ${Math.abs(diff.pass)} 月（${p.pass} vs ${o.pass} 月）。`;
    }

    let flip = "";
    if (isBlind && pracSummaryForBlind && pracSummaryForBlind.diff.totalNet > 0 && diff.totalNet < 0) {
      flip = `（练习 12 月里净增曾高 ${fmtSignedDec(pracSummaryForBlind.diff.avgNet, 2)} 元/月，放到 100 个独立月后发生反转。）`;
    }
    return { tone, head, body: main + side + flip };
  }

  // 从百月账本自动提取至多 3 个“看似矛盾的结果”，完全兼容全平与无反例批次
  function extractParadoxCases(blind, goal) {
    if (blind.isExactMirror || (blind.wins === 0 && blind.losses === 0)) {
      return {
        status: "all_tie",
        items: [],
        note: "本批 100 个月与对手逐日完全打平（总差 0 元），没有矛盾或反例月份；可在下方任选一月核对零差额账本。"
      };
    }

    const pickMax = (arr, scoreFn) => {
      if (!arr.length) return null;
      return arr.slice().sort((a, b) => scoreFn(b) - scoreFn(a) || a.idx - b.idx)[0];
    };

    const defs = [
      {
        kind: "pass_lose",
        prio: goal === "pass" ? 1 : 3,
        hit: pickMax(blind.pairs.filter(x => x.p.passed && !x.o.passed && x.netDiff < 0), x => Math.abs(x.netDiff)),
        chip: x => `${x.id} · 你达标对手未达，净增反少 ${Math.abs(x.netDiff)} 元`,
        why: x => `你在 ${x.id} 守住了 95% 线而对手未达标，月末净增却比对手少 ${Math.abs(x.netDiff)} 元。`
      },
      {
        kind: "fail_win",
        prio: goal === "net" ? 1 : 3,
        hit: pickMax(blind.pairs.filter(x => !x.p.passed && x.o.passed && x.netDiff > 0), x => x.netDiff),
        chip: x => `${x.id} · 你未达 95% 线，净增反多 +${x.netDiff} 元`,
        why: x => `你在 ${x.id} 差 ${x.target95 - x.p.sold} 瓶未过 95% 线（对手达标），月末净增反而高 +${x.netDiff} 元。`
      },
      {
        kind: "more_sold_lose",
        prio: 2,
        hit: pickMax(blind.pairs.filter(x => x.soldDiff > 0 && x.netDiff < 0), x => Math.abs(x.netDiff) + x.soldDiff * 2),
        chip: x => `${x.id} · 多卖 ${x.soldDiff} 瓶，净增反少 ${Math.abs(x.netDiff)} 元`,
        why: x => `你在 ${x.id} 比对手多卖出 ${x.soldDiff} 瓶，月末净增反而少 ${Math.abs(x.netDiff)} 元。`
      },
      {
        kind: "less_sold_win",
        prio: 2,
        hit: pickMax(blind.pairs.filter(x => x.soldDiff < 0 && x.netDiff > 0), x => x.netDiff + Math.abs(x.soldDiff) * 2),
        chip: x => `${x.id} · 少卖 ${Math.abs(x.soldDiff)} 瓶，净增反多 +${x.netDiff} 元`,
        why: x => `你在 ${x.id} 比对手少卖 ${Math.abs(x.soldDiff)} 瓶，月末净增反而高 +${x.netDiff} 元。`
      },
      {
        kind: "same_sold_gap",
        prio: 4,
        hit: pickMax(blind.pairs.filter(x => x.soldDiff === 0 && x.netDiff !== 0), x => Math.abs(x.netDiff)),
        chip: x => `${x.id} · 同卖 ${x.p.sold} 瓶，净增却差 ${fmtSignedInt(x.netDiff)} 元`,
        why: x => `两家在 ${x.id} 同样卖出 ${x.p.sold} 瓶，月末净增却相差 ${fmtSignedInt(x.netDiff)} 元。`
      },
      {
        kind: "against_total",
        prio: 5,
        hit: blind.diff.totalNet < 0
          ? pickMax(blind.pairs.filter(x => x.netDiff > 0), x => x.netDiff)
          : blind.diff.totalNet > 0
            ? pickMax(blind.pairs.filter(x => x.netDiff < 0), x => Math.abs(x.netDiff))
            : null,
        chip: x => blind.diff.totalNet < 0
          ? `${x.id} · 总账落后，本月反赢 +${x.netDiff} 元`
          : `${x.id} · 总账领先，本月反输 ${fmtSignedInt(x.netDiff)} 元`,
        why: x => blind.diff.totalNet < 0
          ? `百月总净增你落后对手，但在 ${x.id} 单月反而赢了 +${x.netDiff} 元。`
          : `百月总净增你领先对手，但在 ${x.id} 单月反而输了 ${Math.abs(x.netDiff)} 元。`
      },
      {
        kind: "less_waste_lose",
        prio: 6,
        hit: pickMax(blind.pairs.filter(x => x.wastedDiff < 0 && x.netDiff < 0), x => Math.abs(x.netDiff)),
        chip: x => `${x.id} · 少废 ${Math.abs(x.wastedDiff)} 瓶，净增仍少 ${Math.abs(x.netDiff)} 元`,
        why: x => `你在 ${x.id} 比对手少报废 ${Math.abs(x.wastedDiff)} 瓶，但因少卖缺货，净增仍少 ${Math.abs(x.netDiff)} 元。`
      }
    ];

    defs.sort((a, b) => a.prio - b.prio);
    const items = [];
    const seenIds = new Set();
    for (const d of defs) {
      if (!d.hit || seenIds.has(d.hit.id)) continue;
      seenIds.add(d.hit.id);
      items.push({
        id: d.hit.id,
        kind: d.kind,
        chipText: d.chip(d.hit),
        whyText: d.why(d.hit)
      });
      if (items.length >= 3) break;
    }

    if (!items.length) {
      const rep = blind.worstLoss || blind.bestWin || blind.pairs.find(x => x.netDiff !== 0);
      return {
        status: "no_paradox",
        items: rep
          ? [{
              id: rep.id,
              kind: "max_gap",
              chipText: `${rep.id} · 最大差额月（${fmtSignedInt(rep.netDiff)} 元）`,
              whyText: `本批 100 个月销量与净增方向一致，没有反转反例；可在 ${rep.id} 自查三项差额构成。`
            }]
          : [],
        note: "本批 100 个月胜负方向一致，没有“多卖反亏”或“少卖反赚”的反例；已挑出最大差额月供自查："
      };
    }

    return {
      status: "has_paradox",
      items,
      note: "选一次看似矛盾的结果，在下方自查它为什么差这么多："
    };
  }

  // 提取某个月 30 天里的关键分叉日，方便读者一键追因
  function extractKeyDays(pair) {
    const pDays = pair.p.days || [];
    const oDays = pair.o.days || [];
    const tags = [];
    const used = new Set();
    const pushDay = (d, label) => {
      if (d >= 1 && d <= pDays.length && !used.has(d)) {
        used.add(d);
        tags.push({ day: d, label });
      }
    };

    const firstBoxDiff = pDays.find((pd, i) => pd.boxes !== oDays[i]?.boxes);
    if (firstBoxDiff) pushDay(firstBoxDiff.day, `第 ${firstBoxDiff.day} 天 · 首次订箱不同`);
    else pushDay(1, "第 1 天 · 首日签单");

    const firstNetGap = pDays.find((pd, i) => pd.net !== oDays[i]?.net);
    if (firstNetGap) pushDay(firstNetGap.day, `第 ${firstNetGap.day} 天 · 首次净增分叉`);

    const firstMissDiff = pDays.find((pd, i) => pd.missed !== oDays[i]?.missed);
    if (firstMissDiff) pushDay(firstMissDiff.day, `第 ${firstMissDiff.day} 天 · 缺货出现差异`);

    const firstWaste = pDays.find((pd, i) => (pd.wasted || 0) > 0 || (oDays[i]?.wasted || 0) > 0);
    if (firstWaste) pushDay(firstWaste.day, `第 ${firstWaste.day} 天 · 出现报废`);

    let maxSwingDay = null, maxSwingAbs = 0;
    for (let i = 0; i < pDays.length; i++) {
      const prevDiff = i === 0 ? 0 : (pDays[i - 1].net - oDays[i - 1].net);
      const curDiff = pDays[i].net - oDays[i].net;
      const swing = Math.abs(curDiff - prevDiff);
      if (swing > maxSwingAbs) {
        maxSwingAbs = swing;
        maxSwingDay = pDays[i].day;
      }
    }
    if (maxSwingDay) pushDay(maxSwingDay, `第 ${maxSwingDay} 天 · 单日最大波动`);

    pushDay(30, "第 30 天 · 月底清算");
    return tags;
  }

  // ── 等轴微缩槐荫小铺舞台（复用 --m-* / --g-* / --p-* 变量，60格阶梯货架 + 门外整箱到货与签单） ──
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

  const STAGE_VIEW = [-442, -194, 868, 474];
  const STAGE_PINS = [
    { key: "shelfPlate", at: [292, 44] },
    { key: "padNear", at: [-82, 226] },
    { key: "padFar", at: [-252, 118] }
  ];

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
      `<g id="ld-box6">${isoPoly([[0, 0, BH], [BW, 0, BH], [BW, BD, BH], [0, BD, BH]], "var(--g-gap)")}` +
      tops +
      isoPoly([[0, BD, BH + 1], [BW, BD, BH + 1], [BW, BD, 0], [0, BD, 0]], mat("wood", "l")) +
      isoPoly([[BW, BD, BH + 1], [BW, 0, BH + 1], [BW, 0, 0], [BW, BD, 0]], mat("wood", "r")) +
      `<path d="${isoLine([[0, BD, BH + 1], [BW, BD, BH + 1], [BW, 0, BH + 1]])}" stroke="var(--m-wood-t)" stroke-width="1.8" fill="none"/></g>`;
    return `<defs>${jar("ld-jar", "var(--m-teal-l)", okBadge)}${jar("ld-waste", "var(--short)", wasteBadge)}${ghostJar("ld-sold", "var(--p-ghost)")}${ghostJar("ld-miss", "var(--coral)")}${crate6}</defs>`;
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
    const shown = Math.min(Math.max(0, count), 12);
    for (let i = 0; i < shown; i++) {
      const c = i % perLayer;
      const layer = Math.floor(i / perLayer);
      const px = x + (c % cols) * (BW + 4);
      const py = y + Math.floor(c / cols) * (BD + 4);
      const pz = layer * (BH + 2);
      if (wire) out += drawWireBox(px, py, pz);
      else {
        const [sx, sy] = isoAt(px, py, pz);
        out += `<use href="#ld-box6" x="${sx}" y="${sy}"/>`;
      }
    }
    return out;
  }

  function drawShelfSteps(cells, x, y) {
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
        out += `<use href="#ld-${kind}" transform="translate(${ax} ${ay}) scale(0.52)"/>`;
      }
    }
    return out;
  }

  function buildShelfCells({ stock = 0, sold = 0, missed = 0, wasted = 0 }) {
    const CAP = 60;
    const gAct = Math.max(0, Math.round(stock));
    const wAct = Math.max(0, Math.round(wasted));
    const mAct = Math.max(0, Math.round(missed));
    const sAct = Math.max(0, Math.round(sold));

    let rem = CAP;
    const gShown = Math.min(rem, gAct); rem -= gShown;
    const wShown = Math.min(rem, wAct); rem -= wShown;
    const mShown = Math.min(rem, mAct); rem -= mShown;
    const sShown = Math.min(rem, sAct);

    const cells = [
      ...Array(sShown).fill("sold"),
      ...Array(gShown).fill("jar"),
      ...Array(wShown).fill("waste"),
      ...Array(mShown).fill("miss")
    ];

    const parts = [
      gAct > gShown ? `在店 ${gAct} 瓶(画 ${gShown}、未画 ${gAct - gShown})` : `在店 ${gAct} 瓶`
    ];
    if (sAct > 0) parts.push(sAct > sShown ? `实售 ${sAct} 瓶(画 ${sShown}、未画 ${sAct - sShown})` : `实售 ${sAct} 瓶`);
    if (mAct > 0) parts.push(mAct > mShown ? `缺货 ${mAct} 瓶(画 ${mShown}、未画 ${mAct - mShown})` : `缺货 ${mAct} 瓶`);
    if (wAct > 0) parts.push(wAct > wShown ? `报废 ${wAct} 瓶(画 ${wShown}、未画 ${wAct - wShown})` : `报废 ${wAct} 瓶`);

    return { cells, note: `货架 60 格：${parts.join("，")}` };
  }

  function renderStageSvg(spec) {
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
      drawTree(-212, 64, 1.5, "leafb");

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

    const nearPad = drawPad(114, 198, spec.padNear);
    const farPad = drawPad(-94, 198, spec.padFar);

    let spareGuides = "";
    const guideBoxes = Math.min(2, Math.ceil((spec.extraBottles || 0) / 6));
    for (let i = 0; i < guideBoxes; i++) {
      spareGuides += drawWireBox(54 + i * 40, 134, 4, "var(--go-soft)", "var(--go)");
    }

    return (
      `<svg viewBox="${V.join(" ")}" role="img" aria-label="${esc(spec.aria)}">` +
      svgDefs() +
      ground +
      farHouses +
      floor +
      wallSide +
      wallBack +
      drawShelfSteps(spec.cells, 50, 10) +
      spareGuides +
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

  function renderStagePins() {
    const [vx, vy, vw, vh] = STAGE_VIEW;
    return STAGE_PINS.map(({ at }, i) =>
      `<span class="ld-pin" aria-hidden="true" style="left:${f1(((at[0] - vx) / vw) * 100)}%;top:${f1(((at[1] - vy) / vh) * 100)}%">${i + 1}</span>`
    ).join("");
  }

  function renderStagePlates(spec) {
    return `<ol class="ld-plates" aria-label="主图三块立牌读数，编号对应图中圆标">${STAGE_PINS.map(({ key }, i) => {
      const p = spec[key];
      return `
        <li class="ld-plate is-${p.tone || "paper"}" data-ld-plate="${key}">
          <span class="ld-plate-head"><i class="ld-pin" aria-hidden="true">${i + 1}</i><span>${esc(p.head)}</span></span>
          <span class="ld-plate-body"><b>${esc(p.main)}</b><small>${esc(p.sub)}</small></span>
        </li>`;
    }).join("")}</ol>`;
  }

  // ── 状态初始化与原地持久化 ──
  function defaultState() {
    return {
      goal: null,            // null(零预选) | 'pass'(保95%达标月) | 'net'(保月均净增)
      depth: null,           // null(零预选) | 0 | 1 | 3
      extra: 0,              // 0..12 整瓶
      batch: 1,              // 1..999 批次号
      batchInput: "1",       // 输入框文本（保留失败输入）
      batchErr: "",          // 批次校验错误（持续可见）
      formErr: "",           // 目标/训练/锁定门禁提示
      dirtyNotice: "",       // 改参数、改目标或换批次后收回旧结果的说明
      trained: null,         // { depth, extra } — 必须与当前 depth/extra 一致才算已练
      locked: null,          // { goal, depth, extra, batch, isFirstForBatch } — 盲测锁定快照
      seenBatches: [],       // 本会话已揭晓过盲测的批次列表 [1, 2, ...]
      firstSign: null,       // 首次盲测永久留档
      selfChecks: {},        // { "blind:B031": "waste" | "margin" | "ending" | "reveal" }
      stageSource: "auto",   // 'auto' | 'opening' | 'practice' | 'blind'
      stageActor: "player",  // 'player' | 'opponent'
      practiceMonth: "P01",  // P01..P12
      practiceDay: 30,       // 1..30
      practiceLedgerOpen: false,
      blindFilter: "all",    // 'all' | 'loss' | 'win' | 'p_fail' | 'o_fail'
      blindMonth: "B001",    // B001..B100
      blindDay: 30,          // 1..30
      scheme: "a"            // 'a'(选定通栏操作稿) | 'b'(同宽双栏局部比选稿)
    };
  }

  function ensureState(stateObj) {
    const st = stateObj && typeof stateObj === "object" ? stateObj : {};
    const def = defaultState();
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(st, k) || st[k] === undefined) {
        st[k] = Array.isArray(v) ? v.slice() : (v && typeof v === "object" ? { ...v } : v);
      }
    }
    if (st.goal !== null && !Object.hasOwn(GOAL_META, st.goal)) st.goal = null;
    if (st.depth !== null && ![0, 1, 3].includes(st.depth)) st.depth = null;
    if (!Number.isInteger(st.extra) || st.extra < 0 || st.extra > 12) st.extra = 0;
    if (!Number.isInteger(st.batch) || st.batch < 1 || st.batch > 999) st.batch = 1;
    if (!Array.isArray(st.seenBatches)) st.seenBatches = [];
    st.seenBatches = Array.from(new Set(st.seenBatches.filter(n => Number.isInteger(n) && n >= 1 && n <= 999))).sort((a, b) => a - b);
    if (!st.selfChecks || typeof st.selfChecks !== "object") st.selfChecks = {};
    if (!Number.isInteger(st.practiceDay) || st.practiceDay < 1 || st.practiceDay > 30) st.practiceDay = 30;
    if (!Number.isInteger(st.blindDay) || st.blindDay < 1 || st.blindDay > 30) st.blindDay = 30;
    if (st.stageActor !== "player" && st.stageActor !== "opponent") st.stageActor = "player";

    if (st.trained && (st.trained.depth !== st.depth || st.trained.extra !== st.extra)) {
      st.trained = null;
      st.locked = null;
    }
    if (
      st.locked &&
      (!st.trained ||
        st.locked.depth !== st.depth ||
        st.locked.extra !== st.extra ||
        st.locked.batch !== st.batch ||
        (st.locked.goal && st.goal && st.locked.goal !== st.goal))
    ) {
      st.locked = null;
    }
    return st;
  }

  function nextUnseenBatch(seenList, currentBatch) {
    const seen = new Set(seenList);
    for (let b = 1; b <= 999; b++) {
      if (!seen.has(b) && b !== currentBatch) return b;
    }
    for (let b = 1; b <= 999; b++) {
      if (!seen.has(b)) return b;
    }
    return Math.min(999, currentBatch + 1);
  }

  function parseBatchText(raw) {
    const norm = String(raw ?? "")
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248))
      .trim();
    if (!norm) return { ok: false, err: "请输入 1 到 999 的批次整数。" };
    // 只允许在数字外加批次标记，避免把“1 2”直接签成第 12 批。
    const match = /^(?:[#＃第]\s*)?(\d{1,4})(?:\s*批)?$/.exec(norm);
    if (!match) return { ok: false, err: "请填一个 1 到 999 的整数，如 12 或第 12 批。数字中间不能有空格或符号。" };
    const n = Number(match[1]);
    if (!Number.isInteger(n) || n < 1 || n > 999) {
      return { ok: false, err: "批次范围为 1 到 999，请调整后再切换。" };
    }
    return { ok: true, value: n };
  }

  // 构建主图规格：开局晨间首单预演 vs 练习月/盲测月某天打烊铺面
  function buildStageSpec(st, ctx) {
    const effMode = (() => {
      if (st.stageSource === "opening") return "opening";
      if (st.stageSource === "practice" && ctx.practice) return "practice";
      if (st.stageSource === "blind" && ctx.blind) return "blind";
      if (ctx.blind) return "blind";
      if (ctx.practice) return "practice";
      return "opening";
    })();

    if (effMode === "opening") {
      const hasDepth = st.depth !== null;
      const openPlan = hasDepth ? previewOpeningOrder(st.depth, st.extra) : null;
      const cells = Array(OPEN_STOCK).fill("jar");
      const goalTag = st.goal ? ` · 目标：${GOAL_META[st.goal].short}` : "";
      return {
        mode: "opening",
        focusLabel: hasDepth
          ? `第 1 天晨间预演 · ${planLabel(st.depth, st.extra)}${goalTag}`
          : `第 1 天早晨 · 现货 24 瓶${goalTag}`,
        caption: hasDepth
          ? `货架 24 瓶现货（可售 5 天），路上 0 箱；按「${planLabel(st.depth, st.extra)}」首日后天预测 ${fmtQty(openPlan.path[2])} 瓶 + 余量 ${st.extra} 瓶 − 预计旧货 ${fmtQty(openPlan.available)} 瓶 ＝ 缺 ${fmtQty(openPlan.gap)} 瓶 → 首单拟订 ${openPlan.boxes} 箱。`
          : "货架摆着开局 24 瓶酸奶，门外在途 0 箱；先在下方定好想保的目标，再选预测方法与余量。",
        aria: hasDepth
          ? `槐荫小铺开局晨间：现货 24 瓶，${planLabel(st.depth, st.extra)} 首单拟订 ${openPlan.boxes} 箱`
          : "槐荫小铺开局晨间：现货 24 瓶，在途 0 箱，等待选择目标与预测方法",
        cells,
        dusk: false,
        extraBottles: hasDepth ? st.extra : 0,
        shelfPlate: {
          head: "晨间现货",
          main: "24 瓶 (4 箱量)",
          sub: hasDepth ? `第3天晨预计剩旧货 ${fmtQty(openPlan.available)} 瓶` : "近7天共售 78 瓶 (日均 11.14)",
          tone: "paper"
        },
        padNear: {
          head: hasDepth ? "首单预览" : "首单待签",
          main: hasDepth ? (openPlan.boxes > 0 ? `${openPlan.boxes} 箱 (${openPlan.boxes * 6} 瓶)` : "不订 (0 箱)") : "等你定方案",
          sub: hasDepth
            ? `第3天早到 · 缺 ${fmtQty(openPlan.gap)} 瓶 · ${openPlan.boxes * 36} 元`
            : "选目标、预测与余量后预览整箱",
          boxes: hasDepth ? openPlan.boxes : 0,
          wire: true,
          tone: hasDepth && openPlan.boxes > 0 ? "go" : "wait"
        },
        padFar: {
          head: "挑战对手",
          main: "三层树 + 6 瓶",
          sub: "首日缺 7.75 瓶 → 首单订 2 箱",
          boxes: 0,
          noBox: true,
          tone: "paper"
        }
      };
    }

    const isBlind = effMode === "blind";
    const summary = isBlind ? ctx.blind : ctx.practice;
    const monthId = isBlind ? st.blindMonth : st.practiceMonth;
    const dayNum = isBlind ? st.blindDay : st.practiceDay;
    const pair = summary.pairs.find(x => x.id === monthId) || summary.pairs[0];
    const showOpp = st.stageActor === "opponent";
    const mRec = showOpp ? pair.o : pair.p;
    const otherRec = showOpp ? pair.p : pair.o;
    const actorName = showOpp ? OPPONENT.label : planLabel(st.depth, st.extra);
    const dRow = mRec.days[dayNum - 1] || mRec.days[mRec.days.length - 1];
    const otherDay = otherRec.days[dayNum - 1] || otherRec.days[otherRec.days.length - 1];
    const arrivedBoxes = dayNum > 2 ? (mRec.days[dayNum - 3]?.boxes || 0) : 0;
    const transitBoxes = Math.floor(dRow.transit / 6);
    const isMonthEnd = dayNum === 30;

    const shelf = buildShelfCells({
      stock: dRow.stock,
      sold: isMonthEnd ? mRec.sold : dRow.sold,
      missed: isMonthEnd ? mRec.missed : dRow.missed,
      wasted: isMonthEnd ? mRec.wasted : dRow.wasted
    });

    const netGap = dRow.net - otherDay.net;
    const actorShort = showOpp ? "对手" : "你";
    const otherShort = showOpp ? "你" : "对手";

    return {
      mode: effMode,
      focusLabel: `${isBlind ? `盲测第 ${st.batch} 批` : "12 个月练习"} · ${pair.id} 第 ${dayNum} 天${isMonthEnd ? "（月底清算）" : "打烊"} · 当前看：${actorShort}（${actorName}）`,
      caption: `${pair.id} 第 ${dayNum} 天（${actorShort}）：${shelf.note}；今早到货 ${arrivedBoxes} 箱（${arrivedBoxes * 6} 瓶），当日签单 ${dRow.boxes} 箱，日末门外在途 ${transitBoxes} 箱（${dRow.transit} 瓶）。`,
      aria: `${pair.id} 第 ${dayNum} 天 ${actorName}：在店 ${dRow.stock} 瓶，在途 ${transitBoxes} 箱，累计净增 ${dRow.net} 元`,
      cells: shelf.cells,
      dusk: true,
      extraBottles: showOpp ? OPPONENT.extra : st.extra,
      shelfPlate: {
        head: isMonthEnd ? "全月实售" : "当日实售",
        main: isMonthEnd ? `${mRec.sold} / ${mRec.demand} 瓶` : `${dRow.sold} / ${dRow.demand} 瓶`,
        sub: isMonthEnd
          ? `${pair.id} · ${mRec.passed ? "达 95% 线" : "未过 95% 线"} · 缺 ${mRec.missed} · 废 ${mRec.wasted}`
          : `第 ${dayNum} 天在店 ${dRow.stock} 瓶 · 缺 ${dRow.missed} · 废 ${dRow.wasted}`,
        tone: (isMonthEnd ? !mRec.passed : dRow.missed > 0 || dRow.wasted > 0) ? "short" : "paper"
      },
      padNear: {
        head: "门外在途",
        main: `${transitBoxes} 箱 (${dRow.transit} 瓶)`,
        sub: `${actorShort}今早到 ${arrivedBoxes} 箱 · 今签 ${dRow.boxes} 箱 (${otherShort} ${otherDay.boxes} 箱)`,
        boxes: transitBoxes,
        wire: false,
        tone: "paper"
      },
      padFar: {
        head: isMonthEnd ? "月末净增" : "累计净增",
        main: `${fmtSignedInt(dRow.net)} 元`,
        sub: netGap === 0
          ? `与${otherShort}同日持平 (0 元)`
          : `较${otherShort} ${fmtSignedInt(netGap)} 元 (${otherShort} ${fmtSignedInt(otherDay.net)} 元)`,
        boxes: dRow.boxes,
        wire: true,
        tone: netGap < 0 ? "short" : "go"
      }
    };
  }

  function renderStageBlock(st, ctx) {
    const spec = buildStageSpec(st, ctx);
    const hasPractice = Boolean(ctx.practice);
    const hasBlind = Boolean(ctx.blind);

    const switches = [];
    if (hasPractice || hasBlind) {
      switches.push(`<button type="button" class="ld-mini-link" data-ld-stage-src="opening" aria-pressed="${spec.mode === "opening"}">开局首单</button>`);
      if (hasPractice) {
        switches.push(`<button type="button" class="ld-mini-link" data-ld-stage-src="practice" aria-pressed="${spec.mode === "practice"}">练习 ${esc(st.practiceMonth)}·第${st.practiceDay}天</button>`);
      }
      if (hasBlind) {
        switches.push(`<button type="button" class="ld-mini-link" data-ld-stage-src="blind" aria-pressed="${spec.mode === "blind"}">盲测 ${esc(st.blindMonth)}·第${st.blindDay}天</button>`);
      }
      if (spec.mode !== "opening") {
        switches.push(
          `<button type="button" class="ld-mini-link" data-ld-actor="${st.stageActor === "player" ? "opponent" : "player"}">` +
          `切看${st.stageActor === "player" ? "对手货架" : "你的货架"}</button>`
        );
      }
    }

    return `
      <div class="ld-stage-wrap">
        <div class="ld-stage-top">
          <span class="ld-stage-focus">${esc(spec.focusLabel)}</span>
          ${switches.length ? `<div class="ld-stage-switches" role="group" aria-label="切换货架观察视角">${switches.join("")}</div>` : `<span>选好目标与方案，看门外会多几箱。</span>`}
        </div>
        <div class="ld-stage-svg-box">
          ${renderStageSvg(spec)}
          ${renderStagePins()}
        </div>
        ${renderStagePlates(spec)}
        <div class="ld-stage-legend">
          <div class="ld-leg-items" aria-hidden="true">
            <span class="ld-leg"><i class="ld-sw ld-sw-jar"></i>在店可售罐</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-plan"></i>签单/余量虚线框</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-crate"></i>在途实木箱(6瓶)</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-miss"></i>缺货虚线罐</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-waste"></i>报废橘盖罐</span>
          </div>
          <span class="ld-stage-cap">${esc(spec.caption)}</span>
        </div>
      </div>
    `;
  }

  function renderOrderPreviewInner(st) {
    const goalPart = st.goal ? `目标「${esc(GOAL_META[st.goal].name)}」 · ` : "";
    if (st.depth === null) {
      return `
        <div class="ld-formula-line is-wait">
          <strong>${st.goal ? `${goalPart}等你选预测方法：` : "先定目标与预测："}</strong>
          <span>${st.goal ? esc(GOAL_META[st.goal].tip) + " 请在上方选一种预测方法，再试跑 12 个月。" : "请先选想保的目标（保 95% 达标月，或保月均净增），再选预测方法与余量。"}</span>
        </div>
      `;
    }
    const curOpen = previewOpeningOrder(st.depth, st.extra);
    return `
      <div class="ld-formula-line">
        <strong>${goalPart}开局首单核验（${esc(planLabel(st.depth, st.extra))}）：</strong>
        <span>今/明/后预测 ${curOpen.path.map(fmtQty).join(" / ")} 瓶；24 瓶现货扣今明预计消耗剩 <b>${fmtQty(curOpen.available)} 瓶</b>；后天目标 ${fmtQty(curOpen.path[2])} + ${st.extra} ＝ <b>${fmtQty(curOpen.target)} 瓶</b>，缺 <b>${fmtQty(curOpen.gap)} 瓶</b> → 首单签 <b>${curOpen.boxes} 箱（${curOpen.boxes * 6} 瓶，${curOpen.boxes * 36} 元）</b>。</span>
      </div>
    `;
  }

  // 步骤一：先选想保的目标 → 选预测与 0..12 瓶余量 → 试跑 12 个月练习
  function renderTrainWorkbench(st, ctx) {
    const openPreviews = {
      0: previewOpeningOrder(0, st.extra),
      1: previewOpeningOrder(1, st.extra),
      3: previewOpeningOrder(3, st.extra)
    };
    const isTrainedNow = Boolean(ctx.practice);
    const quickExtras = [0, 3, 6, 9, 12];

    return `
      <section class="ld-desk-box ld-train-section" aria-labelledby="ld-step1-title">
        <div class="ld-step-head">
          <h2 id="ld-step1-title" class="ld-sec-title" tabindex="-1">第一步 · 定目标，选预测与余量</h2>
          <span class="ld-step-badge" data-ld-step1-badge>${isTrainedNow ? `已练 12 个月（${esc(planLabel(st.depth, st.extra))}）` : "待跑 12 个月练习"}</span>
        </div>

        <fieldset class="ld-field">
          <legend>1. 先选你想保的目标</legend>
          <div class="ld-goal-grid" role="radiogroup" aria-label="先选你想保的经营目标">
            ${["pass", "net"].map(key => {
              const g = GOAL_META[key];
              const checked = st.goal === key;
              return `
                <label class="ld-model-opt ld-goal-opt${checked ? " is-on" : ""}">
                  <input type="radio" name="ld-goal" value="${key}" data-ld-goal="${key}"${checked ? " checked" : ""}>
                  <span class="ld-model-body">
                    <span class="ld-model-top"><b>${esc(g.name)}</b></span>
                    <span class="ld-model-desc">${esc(g.desc)}</span>
                  </span>
                </label>
              `;
            }).join("")}
          </div>
        </fieldset>

        <fieldset class="ld-field">
          <legend>2. 选预测方法</legend>
          <p class="ld-rule">每天开门只看昨天以前卖出的瓶数。卖光后没买到的人，历史记录里看不到。</p>
          <div class="ld-model-grid" role="radiogroup" aria-label="选择预测方法">
            ${[0, 1, 3].map(d => {
              const meta = DEPTH_META[d];
              const pv = openPreviews[d];
              const checked = st.depth === d;
              return `
                <label class="ld-model-opt${checked ? " is-on" : ""}">
                  <input type="radio" name="ld-depth" value="${d}" data-ld-depth="${d}"${checked ? " checked" : ""}>
                  <span class="ld-model-body">
                    <span class="ld-model-top">
                      <b>${esc(meta.name)}</b>
                      <small>首日估后天 ${fmtQty(pv.path[2])} 瓶</small>
                    </span>
                    <span class="ld-model-desc">${esc(meta.rule)}</span>
                    <span class="ld-model-open" data-ld-model-open="${d}">配 ${st.extra} 瓶余量 → 首单拟签 <strong>${pv.boxes} 箱</strong></span>
                  </span>
                </label>
              `;
            }).join("")}
          </div>
        </fieldset>

        <fieldset class="ld-field">
          <legend>3. 后天想多备几瓶？</legend>
          <p class="ld-rule">余量加在后天预测上，扣掉预计剩下的旧货，再按 6 瓶一箱补齐。留 6 瓶不等于每天多订一箱。</p>
          <div class="ld-extra-row">
            <div class="ld-stepper">
              <button type="button" class="ld-step-btn" data-ld-extra-step="-1" aria-label="目标余量减少 1 瓶"${st.extra <= 0 ? " disabled" : ""}>−</button>
              <strong class="ld-extra-readout" aria-live="polite"><b data-ld-extra-num>${st.extra}</b> <span>瓶</span></strong>
              <button type="button" class="ld-step-btn" data-ld-extra-step="1" aria-label="目标余量增加 1 瓶"${st.extra >= 12 ? " disabled" : ""}>+</button>
            </div>
            <div class="ld-slider-box">
              <input type="range" min="0" max="12" step="1" value="${st.extra}" data-ld-extra-range aria-label="到货日目标余量滑尺，0 至 12 瓶" aria-valuetext="${st.extra} 瓶">
            </div>
          </div>
          <div class="ld-quick-row" role="group" aria-label="常用目标余量档位快捷选择">
            ${quickExtras.map(v => `
              <button type="button" class="ld-chip" data-ld-extra-pick="${v}" aria-pressed="${st.extra === v}">
                ${v} 瓶${v === 0 ? " (不留)" : v === 6 ? " (1箱·对手)" : v === 12 ? " (2箱)" : ""}
              </button>
            `).join("")}
          </div>
        </fieldset>

        <div class="ld-order-preview" data-ld-order-preview>
          ${renderOrderPreviewInner(st)}
        </div>

        <p class="ld-notice" data-ld-dirty-notice role="status"${st.dirtyNotice ? "" : " hidden"}>${esc(st.dirtyNotice)}</p>
        ${st.formErr ? `<p class="ld-err" id="ld-form-err" role="alert" tabindex="-1">${esc(st.formErr)}</p>` : ""}

        <div class="ld-train-bar">
          <button type="button" class="ld-primary-btn" data-ld-train>
            ${isTrainedNow ? `已练完 P01–P12 · 重新核对 12 个月练习` : `练 12 个月（P01–P12）`}
          </button>
          <span class="ld-bar-hint">每月独立经营 30 天。进价 6 元、售价 10 元、可卖 5 天、期末余货按 2 元清算。改参须重练。</span>
        </div>
      </section>
    `;
  }

  function renderGoalCallout(readout) {
    return `
      <div class="ld-goal-verdict is-${readout.tone}" data-ld-goal-verdict>
        <strong>${esc(readout.head)}</strong>
        <span>${esc(readout.body)}</span>
      </div>
    `;
  }

  // 通用四维总账核对表（练习12月 与 盲测100月 共用同一套对账口径，防整元掩盖未打平）
  function renderFourMetricsTable(summary, playerTitle, scopeLabel, activeGoal = null) {
    const { count, demand, p, o, diff, wins, ties, losses } = summary;
    const exactTie = diff.totalNet === 0;
    const subYuanDiff = !exactTie && Math.abs(diff.avgNet) < 1;

    const avgDiffText = exactTie
      ? "严格打平 (0.00 元/月)"
      : `${fmtSignedDec(diff.avgNet, 2)} 元/月${subYuanDiff ? "（差不足 1 元，未打平）" : ""}`;

    const totalDiffText = exactTie
      ? "总差 0 元"
      : `总差 ${fmtSignedInt(diff.totalNet)} 元`;

    const netDiffCls = diff.totalNet > 0 ? "pos" : diff.totalNet < 0 ? "neg" : "";
    const passDiffCls = diff.pass > 0 ? "pos" : diff.pass < 0 ? "neg" : "";
    const missDiffCls = diff.missed < 0 ? "pos" : diff.missed > 0 ? "neg" : "";
    const wasteDiffCls = diff.wasted < 0 ? "pos" : diff.wasted > 0 ? "neg" : "";

    const passRowCls = activeGoal === "pass" ? ' class="ld-strong-row"' : "";
    const netRowCls = activeGoal === "pass" ? "" : ' class="ld-strong-row"';

    return `
      <div class="ld-table-wrap">
        <table class="ld-sheet ld-summary-sheet" aria-label="${esc(scopeLabel)}四项指标与原数对照表">
          <thead>
            <tr>
              <th scope="col">${esc(scopeLabel)}</th>
              <th scope="col" class="is-focus-col">你的方案 · ${esc(playerTitle)}</th>
              <th scope="col">挑战对手 · 三层树 + 6 瓶</th>
              <th scope="col">差额（你 − 对手）</th>
            </tr>
          </thead>
          <tbody>
            <tr${passRowCls}>
              <th scope="row">达标月数（单月实售/需求 ≥ 95%）${activeGoal === "pass" ? ' <em class="ld-goal-mark">所选目标</em>' : ""}</th>
              <td class="is-focus-col"><span class="${activeGoal === "pass" ? "ld-big-num" : ""}"><strong>${p.pass} / ${count} 月</strong></span><small class="ld-sub">合计实售 ${fmtInt(p.sold)}/${fmtInt(demand)} 瓶 (${fmtPct(p.sold, demand)})</small></td>
              <td><span class="${activeGoal === "pass" ? "ld-big-num" : ""}"><strong>${o.pass} / ${count} 月</strong></span><small class="ld-sub">合计实售 ${fmtInt(o.sold)}/${fmtInt(demand)} 瓶 (${fmtPct(o.sold, demand)})</small></td>
              <td><strong class="${passDiffCls}">${diff.pass === 0 ? "持平 (0 月)" : `${fmtSignedInt(diff.pass)} 月`}</strong></td>
            </tr>
            <tr${netRowCls}>
              <th scope="row">月均净增（期末余货按 2 元/瓶）${activeGoal === "net" ? ' <em class="ld-goal-mark">所选目标</em>' : ""}</th>
              <td class="is-focus-col"><span class="ld-big-num">${fmtDec(p.avgNet, 2)} 元</span><small class="ld-sub">${count} 月总净增 ${fmtInt(p.totalNet)} 元</small></td>
              <td><span class="ld-big-num">${fmtDec(o.avgNet, 2)} 元</span><small class="ld-sub">${count} 月总净增 ${fmtInt(o.totalNet)} 元</small></td>
              <td><strong class="${netDiffCls}">${esc(avgDiffText)}</strong><small class="ld-sub">${esc(totalDiffText)}</small></td>
            </tr>
            <tr>
              <th scope="row">累计缺货（需求 − 实售）</th>
              <td class="is-focus-col"><strong>${fmtInt(p.missed)} 瓶</strong><small class="ld-sub">月均缺 ${fmtDec(p.missed / count, 2)} 瓶</small></td>
              <td><strong>${fmtInt(o.missed)} 瓶</strong><small class="ld-sub">月均缺 ${fmtDec(o.missed / count, 2)} 瓶</small></td>
              <td><strong class="${missDiffCls}">${diff.missed === 0 ? "持平 (0 瓶)" : `${fmtSignedInt(diff.missed)} 瓶`}</strong></td>
            </tr>
            <tr>
              <th scope="row">累计报废（过期下架）</th>
              <td class="is-focus-col"><strong>${fmtInt(p.wasted)} 瓶</strong><small class="ld-sub">月均废 ${fmtDec(p.wasted / count, 2)} 瓶</small></td>
              <td><strong>${fmtInt(o.wasted)} 瓶</strong><small class="ld-sub">月均废 ${fmtDec(o.wasted / count, 2)} 瓶</small></td>
              <td><strong class="${wasteDiffCls}">${diff.wasted === 0 ? "持平 (0 瓶)" : `${fmtSignedInt(diff.wasted)} 瓶`}</strong></td>
            </tr>
            <tr>
              <th scope="row">逐月净增战绩（同月同需求独立结算）</th>
              <td colspan="3" class="ld-record-cell">
                <span>你领先 <b class="pos">${wins} 月</b> · 严格打平 <b>${ties} 月</b> · 落后对手 <b class="${losses > 0 ? "neg" : ""}">${losses} 月</b></span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  // 单月差额读者自查与三项拆解（用当月真实账本瓶数与元数核对，兼容全零打平与正负抵消打平）
  function renderSelfCheckAndEquation(pair, phaseKey, st, firstBoxDiff) {
    const pDays = pair.p.days;
    const oDays = pair.o.days;
    const pEnd = pDays[29];
    const oEnd = oDays[29];
    const pLeft = pEnd.stock + pEnd.transit;
    const oLeft = oEnd.stock + oEnd.transit;

    const soldDiff = pair.p.sold - pair.o.sold;
    const wasteDiff = pair.p.wasted - pair.o.wasted;
    const leftDiff = pLeft - oLeft;

    const margin = 4 * soldDiff;
    const loss = -6 * wasteDiff;
    const ending = -4 * leftDiff;

    const items = {
      margin: { key: "margin", label: "销量毛利", val: margin, detail: `实售差 ${fmtSignedInt(soldDiff)} 瓶 × 4 元 ＝ ${fmtSignedInt(margin)} 元` },
      waste: { key: "waste", label: "过期报废", val: loss, detail: `报废差 ${fmtSignedInt(wasteDiff)} 瓶 × (−6 元) ＝ ${fmtSignedInt(loss)} 元` },
      ending: { key: "ending", label: "月底余货折价", val: ending, detail: `月底店+途余货差 ${fmtSignedInt(leftDiff)} 瓶 × (−4 元) ＝ ${fmtSignedInt(ending)} 元` }
    };

    const forkNote = (() => {
      if (!firstBoxDiff) return "两家 30 天每日订箱完全相同。";
      const arrDay = firstBoxDiff.day + LEAD;
      const arrText = arrDay <= 30 ? `第 ${arrDay} 天早到货` : `第 ${arrDay} 天到货，月底仍在途`;
      return `两家首次订箱不同在第 ${firstBoxDiff.day} 天（你订 ${firstBoxDiff.boxes} 箱 vs 对手 ${oDays[firstBoxDiff.day - 1].boxes} 箱，${arrText}）。`;
    })();

    // 三项全零：直接说清严格打平，无需猜题
    if (margin === 0 && loss === 0 && ending === 0) {
      return `
        <p class="ld-equation" data-ld-equation>
          <b>净增差额核对（严格打平）：</b>
          <span>销量毛利 0 元</span>
          <span>报废影响 0 元</span>
          <span>余货影响 0 元</span>
          <b>合计 0 元</b>
          <small>${esc(forkNote)} 本月实售、报废与月底余货瓶数均一致。</small>
        </p>
      `;
    }

    // 找出拉向实际差额方向的主因（支持并列主因；总差为 0 但内部抵消时取绝对值最大项）
    let targetVal = 0;
    let bestKeys = [];
    if (pair.netDiff < 0) {
      targetVal = Math.min(margin, loss, ending);
      bestKeys = Object.keys(items).filter(k => items[k].val === targetVal);
    } else if (pair.netDiff > 0) {
      targetVal = Math.max(margin, loss, ending);
      bestKeys = Object.keys(items).filter(k => items[k].val === targetVal);
    } else {
      targetVal = Math.max(Math.abs(margin), Math.abs(loss), Math.abs(ending));
      bestKeys = Object.keys(items).filter(k => Math.abs(items[k].val) === targetVal);
    }

    const checkKey = `${phaseKey}:${pair.id}`;
    const picked = st.selfChecks?.[checkKey] || null;

    const promptText = pair.netDiff === 0
      ? `先自查差额：${pair.id} 总净增打平（0 元），但分项有增减抵消；单笔影响绝对值最大的是哪项？`
      : `先自查差额：看上面瓶数，${pair.id} 相差 ${fmtSignedInt(pair.netDiff)} 元，把结果拉向${pair.netDiff > 0 ? "领先" : "落后"}的最大一项是？`;

    const buttonsHtml = [
      ["margin", "销量毛利（每瓶 +4）"],
      ["waste", "过期报废（每瓶 −6）"],
      ["ending", "月底余货折价（每瓶 −4）"],
      ["reveal", "直接看三项算式"]
    ].map(([code, txt]) => `
      <button type="button" class="ld-chip" data-ld-self-check="${phaseKey}:${pair.id}:${code}" aria-pressed="${picked === code}">${esc(txt)}</button>
    `).join("");

    let resultHtml = "";
    if (picked) {
      const bestNames = bestKeys.map(k => `${items[k].label}（${items[k].detail}）`).join(" 与 ");
      let verdictLead = "";
      if (picked === "reveal") {
        verdictLead = `账本拆解：主因在${bestNames}。`;
      } else if (bestKeys.includes(picked)) {
        verdictLead = `自查核对一致！主因正是${bestNames}。`;
      } else {
        verdictLead = `再核一下：你选的${items[picked].label}本月为 ${fmtSignedInt(items[picked].val)} 元（${items[picked].detail}），真正拉开差距的最大项是${bestNames}。`;
      }

      resultHtml = `
        <p class="ld-selfcheck-feedback" role="status">${esc(verdictLead)} ${esc(forkNote)}</p>
        <p class="ld-equation" data-ld-equation>
          <b>${esc(pair.id)} 净增差额三项算式：</b>
          <span>销量毛利 ${fmtSignedInt(margin)} 元（售差 ${fmtSignedInt(soldDiff)} 瓶）</span>
          <span>报废影响 ${fmtSignedInt(loss)} 元（废差 ${fmtSignedInt(wasteDiff)} 瓶）</span>
          <span>余货影响 ${fmtSignedInt(ending)} 元（店+途余货差 ${fmtSignedInt(leftDiff)} 瓶）</span>
          <b>合计 ${fmtSignedInt(margin + loss + ending)} 元</b>
          <small>多卖 1 瓶赚 4 元；多报废 1 瓶亏 6 元进价；月底在店与在途每多剩 1 瓶，6 元进价只按 2 元清算，少 4 元。</small>
        </p>
      `;
    }

    return `
      <div class="ld-selfcheck-box" data-ld-selfcheck-box="${esc(checkKey)}">
        <p class="ld-selfcheck-q"><strong>${esc(promptText)}</strong></p>
        <div class="ld-selfcheck-opts" role="group" aria-label="${esc(pair.id)} 差额主因自查">${buttonsHtml}</div>
        ${resultHtml}
      </div>
    `;
  }

  // 单月 30 天累计净增差走势微图 + 自查差额 + 关键日直达 + 当日双单核对 + 完整 30 天逐日表
  function renderDailyDrilldown(pair, dayNum, phaseKey, playerShortLabel, st, paradoxWhy = "") {
    const pDays = pair.p.days;
    const oDays = pair.o.days;
    const pEnd = pDays[29];
    const oEnd = oDays[29];
    const pLeft = pEnd.stock + pEnd.transit;
    const oLeft = oEnd.stock + oEnd.transit;
    const firstBoxDiff = pDays.find((pd, i) => pd.boxes !== oDays[i]?.boxes) || null;

    const diffs = pDays.map((pd, i) => pd.net - oDays[i].net);
    const maxAbs = Math.max(16, ...diffs.map(v => Math.abs(v)));
    const W = 620, H = 110, padL = 6, padR = 6, padT = 10, padB = 10;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xAt = idx => f1(padL + (idx / 29) * plotW);
    const yAt = val => f1(padT + ((maxAbs - val) / (2 * maxAbs)) * plotH);
    const yZero = yAt(0);

    let stepPath = "";
    diffs.forEach((v, i) => {
      const x = xAt(i), y = yAt(v);
      stepPath += i === 0 ? `M${x} ${y}` : `H${x}V${y}`;
    });
    const allZero = diffs.every(v => v === 0);
    const curX = xAt(dayNum - 1), curY = yAt(diffs[dayNum - 1]);
    const keyDays = extractKeyDays(pair);

    const pCur = pDays[dayNum - 1];
    const oCur = oDays[dayNum - 1];
    const pArr = dayNum > 2 ? pDays[dayNum - 3].boxes * 6 : 0;
    const oArr = dayNum > 2 ? oDays[dayNum - 3].boxes * 6 : 0;
    const prevGap = dayNum > 1 ? diffs[dayNum - 2] : 0;
    const curGap = diffs[dayNum - 1];
    const daySwing = curGap - prevGap;

    return `
      <div class="ld-drill-box">
        <div class="ld-drill-head">
          <div>
            <h3 tabindex="-1" id="ld-${phaseKey}-title">${esc(pair.id)} · 这 30 天差在哪？</h3>
            ${paradoxWhy ? `<p class="ld-paradox-callout">${esc(paradoxWhy)}</p>` : ""}
            <p class="ld-drill-sub">需求 <b>${pair.demand}</b> 瓶，卖到 <b>${pair.target95}</b> 瓶过 95% 线。</p>
            <p class="ld-drill-sub">
              你（${esc(playerShortLabel)}）：售 <b>${pair.p.sold}</b> 瓶（${pair.p.passed ? "达标" : `差 ${pair.target95 - pair.p.sold} 瓶`}）、缺 <b>${pair.p.missed}</b>、废 <b>${pair.p.wasted}</b>、月底余货 <b>${pLeft}</b> 瓶（店${pEnd.stock}+途${pEnd.transit}）、净增 <b>${fmtInt(pair.p.net)} 元</b><br>
              对手（三层+6）：售 <b>${pair.o.sold}</b> 瓶（${pair.o.passed ? "达标" : `差 ${pair.target95 - pair.o.sold} 瓶`}）、缺 <b>${pair.o.missed}</b>、废 <b>${pair.o.wasted}</b>、月底余货 <b>${oLeft}</b> 瓶（店${oEnd.stock}+途${oEnd.transit}）、净增 <b>${fmtInt(pair.o.net)} 元</b>　｜　
              全月差额：<strong class="${pair.netDiff > 0 ? "pos" : pair.netDiff < 0 ? "neg" : ""}">${pair.netDiff === 0 ? "严格打平 (0 元)" : `${fmtSignedInt(pair.netDiff)} 元`}</strong>
            </p>
          </div>
        </div>

        ${renderSelfCheckAndEquation(pair, phaseKey, st, firstBoxDiff)}

        <div class="ld-chart-box">
          <div class="ld-chart-caption">
            <span>累计净增差（你 − 对手，元）${allZero ? " · 全月 30 天逐日严格重合 (0 元)" : ""}</span>
            <span>第 ${dayNum} 天累计差 <b class="${curGap > 0 ? "pos" : curGap < 0 ? "neg" : ""}">${fmtSignedInt(curGap)} 元</b>，当天变动 ${fmtSignedInt(daySwing)} 元</span>
          </div>
          <div class="ld-trend">
            <span class="ld-values" aria-hidden="true"><span>+${maxAbs}</span><span>0</span><span>−${maxAbs}</span></span>
            <svg class="ld-gap-svg" preserveAspectRatio="none" viewBox="0 0 ${W} ${H}" data-ld-chart="${phaseKey}" role="img" aria-label="${pair.id} 第 1 至 30 天累计净增差折线图，当前选中第 ${dayNum} 天">
            <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="var(--line)" stroke-width="1"/>
            <line x1="${padL}" y1="${yZero}" x2="${W - padR}" y2="${yZero}" stroke="var(--ink)" stroke-width="1.2" stroke-dasharray="3 2"/>
            <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="var(--line)" stroke-width="1"/>
            <path d="${stepPath}" fill="none" stroke="var(--teal)" stroke-width="2" vector-effect="non-scaling-stroke"/>
            <line x1="${curX}" y1="${padT}" x2="${curX}" y2="${padT + plotH}" stroke="var(--coral)" stroke-width="1.4" stroke-dasharray="2 2"/>
            <circle cx="${curX}" cy="${curY}" r="4.2" fill="${curGap < 0 ? "var(--coral)" : "var(--teal)"}" stroke="var(--surface)" stroke-width="1.5"/>
            </svg>
            <span class="ld-dates" aria-hidden="true"><span>1 日</span><span>10 日</span><span>20 日</span><span>30 日</span></span>
          </div>
        </div>

        <div class="ld-day-bar">
          <div class="ld-day-jumps" role="group" aria-label="${pair.id} 关键分叉日直达">
            ${keyDays.map(k => `
              <button type="button" class="ld-chip" data-ld-day-pick="${phaseKey}:${k.day}" aria-pressed="${dayNum === k.day}">${esc(k.label)}</button>
            `).join("")}
          </div>
          <div class="ld-day-nav">
            <button type="button" class="ld-step-btn" data-ld-day-step="${phaseKey}:-1" aria-label="查看前一天"${dayNum <= 1 ? " disabled" : ""}>‹</button>
            <select class="ld-day-select" data-ld-day-select="${phaseKey}" aria-label="选择 ${pair.id} 核账日">
              ${pDays.map(d => `<option value="${d.day}"${d.day === dayNum ? " selected" : ""}>第 ${d.day} 天 (差 ${fmtSignedInt(d.net - oDays[d.day - 1].net)} 元)</option>`).join("")}
            </select>
            <button type="button" class="ld-step-btn" data-ld-day-step="${phaseKey}:1" aria-label="查看后一天"${dayNum >= 30 ? " disabled" : ""}>›</button>
          </div>
        </div>

        <div class="ld-day-focus-card" aria-live="polite">
          <div class="ld-day-focus-top">
            <strong>${esc(pair.id)} · 第 ${dayNum} 天双账并排（当日需求 ${pCur.demand} 瓶）</strong>
            <span>当日差额变化：<b class="${daySwing > 0 ? "pos" : daySwing < 0 ? "neg" : ""}">${fmtSignedInt(daySwing)} 元</b>　累计差额：<b class="${curGap > 0 ? "pos" : curGap < 0 ? "neg" : ""}">${fmtSignedInt(curGap)} 元</b></span>
          </div>
          <div class="ld-focus-duo">
            <div class="ld-duo-col is-player">
              <b>你的方案（${esc(playerShortLabel)}）</b>
              <span>今早到货 ${pArr} 瓶 (${pArr / 6} 箱) · <strong>今日签 ${pCur.boxes} 箱 (${pCur.boxes * 6} 瓶)</strong></span>
              <span>实售 ${pCur.sold} 瓶 · 缺货 ${pCur.missed} 瓶 · 报废 ${pCur.wasted} 瓶</span>
              <span>打烊在店 ${pCur.stock} 瓶 + 在途 ${pCur.transit} 瓶 (${pCur.transit / 6} 箱) · 累计净增 <strong>${fmtSignedInt(pCur.net)} 元</strong></span>
            </div>
            <div class="ld-duo-col">
              <b>挑战对手（三层树+6）</b>
              <span>今早到货 ${oArr} 瓶 (${oArr / 6} 箱) · <strong>今日签 ${oCur.boxes} 箱 (${oCur.boxes * 6} 瓶)</strong></span>
              <span>实售 ${oCur.sold} 瓶 · 缺货 ${oCur.missed} 瓶 · 报废 ${oCur.wasted} 瓶</span>
              <span>打烊在店 ${oCur.stock} 瓶 + 在途 ${oCur.transit} 瓶 (${oCur.transit / 6} 箱) · 累计净增 <strong>${fmtSignedInt(oCur.net)} 元</strong></span>
            </div>
          </div>
        </div>

        <div class="ld-table-wrap ld-daily-scroll">
          <table class="ld-sheet ld-daily-sheet" aria-label="${pair.id} 第 1 至 30 天完整逐日账本（单位：箱、瓶、元）">
            <thead>
              <tr>
                <th scope="col">日</th>
                <th scope="col">需求</th>
                <th scope="col">订箱(你/对)</th>
                <th scope="col">到货(你/对)</th>
                <th scope="col">实售(你/对)</th>
                <th scope="col">缺·废(你/对)</th>
                <th scope="col">在店+在途(你/对)</th>
                <th scope="col">累计净增(你/对/差)</th>
              </tr>
            </thead>
            <tbody>
              ${pDays.map((pd, i) => {
                const od = oDays[i];
                const arrP = i >= 2 ? pDays[i - 2].boxes * 6 : 0;
                const arrO = i >= 2 ? oDays[i - 2].boxes * 6 : 0;
                const gap = pd.net - od.net;
                const isCur = pd.day === dayNum;
                const cls = gap > 0 ? "pos" : gap < 0 ? "neg" : "";
                return `
                  <tr class="${isCur ? "is-cur-day" : ""}" data-ld-row-day="${phaseKey}:${pd.day}">
                    <th scope="row"><button type="button" class="ld-day-row-btn" data-ld-day-pick="${phaseKey}:${pd.day}" aria-pressed="${isCur}">第 ${pd.day} 天</button></th>
                    <td data-ld-col="需求"><span class="ld-nb">${pd.demand} 瓶</span></td>
                    <td data-ld-col="订箱(你/对)"><span class="ld-nb">${pd.boxes} / ${od.boxes} 箱</span></td>
                    <td data-ld-col="到货(你/对)"><span class="ld-nb">${arrP} / ${arrO} 瓶</span></td>
                    <td data-ld-col="实售(你/对)"><span class="ld-nb">${pd.sold} / ${od.sold} 瓶</span></td>
                    <td data-ld-col="缺·废(你/对)"><span class="ld-nb">缺${pd.missed}废${pd.wasted}</span> / <span class="ld-nb">缺${od.missed}废${od.wasted}</span></td>
                    <td data-ld-col="店+途(你/对)"><span class="ld-nb">${pd.stock}+${pd.transit}</span> / <span class="ld-nb">${od.stock}+${od.transit}</span></td>
                    <td data-ld-col="累计净增" class="ld-net-td"><span class="ld-nb">${fmtInt(pd.net)} / ${fmtInt(od.net)}</span> <strong class="ld-nb ${cls}">(${fmtSignedInt(gap)})</strong></td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // 步骤二：12 个月练习反馈（含所选目标解读）与明确签定门禁（盲测锁定前绝不加载盲测数据）
  function renderPracticeSection(st, ctx) {
    if (!ctx.practice) return "";
    const prac = ctx.practice;
    const pTitle = planLabel(st.depth, st.extra);
    const pShort = planShort(st.depth, st.extra);
    const curPair = prac.pairs.find(x => x.id === st.practiceMonth) || prac.pairs[0];
    const batchSeen = st.seenBatches.includes(st.batch);
    const unseenNext = nextUnseenBatch(st.seenBatches, st.batch);
    const isLockedNow = Boolean(ctx.blind);
    const pracGoalReadout = buildGoalReadout(st.goal, prac);

    return `
      <section class="ld-desk-box ld-practice-section" aria-labelledby="ld-step2-title">
        <div class="ld-step-head">
          <h2 id="ld-step2-title" class="ld-sec-title" tabindex="-1">第二步 · 12 个月练习账与明确签定</h2>
          <span class="ld-step-badge">P01–P12 · 练习月不随批次变化</span>
        </div>

        ${renderGoalCallout(pracGoalReadout)}
        ${renderFourMetricsTable(prac, pTitle, "练习期 P01–P12", st.goal)}

        <div class="ld-sub-head">
          <strong>点月份看差额与 30 天逐日账（当前：${esc(curPair.id)}）</strong>
          <button type="button" class="ld-mini-link" data-ld-toggle-prac-days aria-expanded="${st.practiceLedgerOpen}">
            ${st.practiceLedgerOpen ? `收起 ${esc(curPair.id)} 30 天日账 ▴` : `展开 ${esc(curPair.id)} 30 天日账 ▾`}
          </button>
        </div>

        <div class="ld-prac-grid" role="group" aria-label="P01 至 P12 练习月净增差与达标状态">
          ${prac.pairs.map(item => {
            const isSel = item.id === curPair.id;
            const gapTxt = item.netDiff === 0 ? "平 0元" : `${fmtSignedInt(item.netDiff)}元`;
            const toneCls = item.netDiff > 0 ? "is-win" : item.netDiff < 0 ? "is-loss" : "is-tie";
            const failCls = !item.p.passed ? " is-unmet" : "";
            return `
              <button type="button" class="ld-mcell ${toneCls}${failCls}" data-ld-prac-month="${item.id}" aria-pressed="${isSel}"
                aria-label="${item.id}，你净增 ${item.p.net} 元，${item.p.passed ? "达 95% 线" : "未达 95% 线"}，较对手 ${gapTxt}">
                <b>${item.id}</b>
                <span>${gapTxt}</span>
                <small>${item.p.passed ? "≥95%达标" : `差${item.target95 - item.p.sold}瓶`}</small>
              </button>
            `;
          }).join("")}
        </div>

        ${st.practiceLedgerOpen
          ? renderDailyDrilldown(curPair, st.practiceDay, "practice", pShort, st)
          : `<p class="ld-prac-brief">
              <strong>${esc(curPair.id)} 单月账：</strong>需求 ${curPair.demand} 瓶（95% 线 ${curPair.target95} 瓶）。
              你售 ${curPair.p.sold} 瓶（缺 ${curPair.p.missed}、废 ${curPair.p.wasted}、月底余货 ${curPair.pLeft} 瓶、净增 ${fmtInt(curPair.p.net)} 元）；
              对手售 ${curPair.o.sold} 瓶（缺 ${curPair.o.missed}、废 ${curPair.o.wasted}、月底余货 ${curPair.oLeft} 瓶、净增 ${fmtInt(curPair.o.net)} 元）；
              差额 <strong class="${curPair.netDiff > 0 ? "pos" : curPair.netDiff < 0 ? "neg" : ""}">${curPair.netDiff === 0 ? "0 元（打平）" : `${fmtSignedInt(curPair.netDiff)} 元`}</strong>。
              <button type="button" class="ld-inline-btn" data-ld-toggle-prac-days>查本月差额与 30 天日账 →</button>
            </p>`
        }

        ${!isLockedNow ? `
          <div class="ld-lock-gate">
            <div class="ld-lock-head">
              <strong>明确签定 · ${st.goal ? `目标「${esc(goalLabel(st.goal))}」＋` : ""}方案「${esc(pTitle)}」</strong>
              <span class="ld-batch-seen-tag">
                ${st.seenBatches.length ? `已看过的旧批次：${st.seenBatches.map(b => `第 ${b} 批`).join("、")}` : "尚未揭晓过任何盲测批次"}
              </span>
            </div>

            <p class="ld-rule">觉得不稳可回第一步改参数重练；确认后签字锁定，看 100 个独立新月。刷新或换到 Python 后，看过的批次仍算复盘。</p>
            <div class="ld-batch-row">
              <label class="ld-batch-label" for="ld-batch-input">盲测批次（1–999）：</label>
              <div class="ld-batch-ctrl">
                <button type="button" class="ld-step-btn" data-ld-batch-step="-1" aria-label="切换到上一批次"${st.batch <= 1 ? " disabled" : ""}>‹</button>
                <input id="ld-batch-input" class="ld-batch-input" type="text" inputmode="numeric" value="${esc(st.batchInput)}" data-ld-batch-input aria-invalid="${Boolean(st.batchErr)}" aria-label="盲测批次号，1 至 999">
                <button type="button" class="ld-step-btn" data-ld-batch-step="1" aria-label="切换到下一批次"${st.batch >= 999 ? " disabled" : ""}>›</button>
                <button type="button" class="ld-chip" data-ld-batch-apply>切到此批</button>
                ${batchSeen ? `<button type="button" class="ld-chip is-accent" data-ld-batch-fresh="${unseenNext}">换未看过的第 ${unseenNext} 批</button>` : ""}
              </div>
            </div>

            ${st.batchErr ? `<p class="ld-err" role="alert">${esc(st.batchErr)}</p>` : ""}

            ${batchSeen ? `
              <p class="ld-old-batch-warn" role="status">
                <strong>旧批次提示：</strong>第 ${st.batch} 批（B001–B100）此前已揭晓过！在同一批样本上改参数重测属于<strong>「旧批次复盘对照」</strong>，不能算首次盲测。若需新盲测，请点「换未看过的第 ${unseenNext} 批」。
              </p>
            ` : `
              <p class="ld-fresh-batch-note">
                第 ${st.batch} 批尚未揭晓，签字后记为本批<strong>首次盲测</strong>。签字前不加载任何 B001–B100 数据。
              </p>
            `}

            <div class="ld-lock-actions">
              <button type="button" class="ld-sign-btn" data-ld-lock>
                ${batchSeen
                  ? `锁定「${esc(pTitle)}」· 在第 ${st.batch} 批旧样本复盘`
                  : `签字锁定「${esc(pTitle)}」· 看第 ${st.batch} 批 100 个独立月`}
              </button>
              <button type="button" class="ld-ghost-btn" data-ld-reset>清空重来</button>
            </div>
          </div>
        ` : ""}
      </section>
    `;
  }

  // 步骤三：100 个独立月揭晓（含所选目标裁定）、挑一次看似矛盾的结果、差额自查与 30 天逐日追账
  function renderBlindSection(st, ctx) {
    if (!ctx.blind || !st.locked) return "";
    const blind = ctx.blind;
    const lockedGoal = st.locked.goal || st.goal;
    const pTitle = planLabel(st.locked.depth, st.locked.extra);
    const pShort = planShort(st.locked.depth, st.locked.extra);
    const isFirstBatch = Boolean(st.locked.isFirstForBatch);
    const unseenNext = nextUnseenBatch(st.seenBatches, st.batch);

    const blindGoalReadout = buildGoalReadout(lockedGoal, blind, ctx.practice);
    const paradox = extractParadoxCases(blind, lockedGoal);

    const lossList = blind.pairs.filter(x => x.netDiff < 0);
    const winList = blind.pairs.filter(x => x.netDiff > 0);
    const pFailList = blind.pairs.filter(x => !x.p.passed);
    const oFailList = blind.pairs.filter(x => !x.o.passed);

    const matchBlindFilter = item => {
      if (st.blindFilter === "loss") return item.netDiff < 0;
      if (st.blindFilter === "win") return item.netDiff > 0;
      if (st.blindFilter === "p_fail") return !item.p.passed;
      if (st.blindFilter === "o_fail") return !item.o.passed;
      return true;
    };

    const curPair = blind.pairs.find(x => x.id === st.blindMonth) || blind.pairs[0];
    const activeParadox = paradox.items.find(x => x.id === curPair.id);
    const paradoxIds = new Set(paradox.items.map(x => x.id));

    const fs = st.firstSign;
    const isSameAsFirstSign = fs &&
      fs.batch === st.locked.batch &&
      fs.depth === st.locked.depth &&
      fs.extra === st.locked.extra &&
      isFirstBatch;

    const extraShortcuts = [];
    if (blind.worstLoss && !paradoxIds.has(blind.worstLoss.id)) {
      extraShortcuts.push(`<button type="button" class="ld-chip" data-ld-blind-month="${blind.worstLoss.id}" aria-pressed="${curPair.id === blind.worstLoss.id}">最大落后月 ${blind.worstLoss.id} (${fmtSignedInt(blind.worstLoss.netDiff)} 元)</button>`);
    }
    if (blind.bestWin && !paradoxIds.has(blind.bestWin.id)) {
      extraShortcuts.push(`<button type="button" class="ld-chip" data-ld-blind-month="${blind.bestWin.id}" aria-pressed="${curPair.id === blind.bestWin.id}">最大领先月 ${blind.bestWin.id} (${fmtSignedInt(blind.bestWin.netDiff)} 元)</button>`);
    }
    if (pFailList[0] && !paradoxIds.has(pFailList[0].id)) {
      extraShortcuts.push(`<button type="button" class="ld-chip" data-ld-blind-month="${pFailList[0].id}" aria-pressed="${curPair.id === pFailList[0].id}">未过 95% 首例 ${pFailList[0].id} (差 ${pFailList[0].target95 - pFailList[0].p.sold} 瓶)</button>`);
    }

    return `
      <section class="ld-desk-box ld-blind-section" aria-labelledby="ld-step3-title">
        <div class="ld-verdict-banner${isFirstBatch ? "" : " is-retest"}" role="status">
          <div class="ld-verdict-top">
            <div>
              <span class="ld-verdict-kicker">
                ${isFirstBatch ? `第三步 · 第 ${st.locked.batch} 批 100 个独立月 · 本页首次揭晓` : `第三步 · 第 ${st.locked.batch} 批 100 个独立月 · 旧批次复盘`}
              </span>
              <h2 id="ld-step3-title" class="ld-verdict-title" tabindex="-1">
                <span>你用${esc(pTitle)}${lockedGoal ? `（${esc(goalLabel(lockedGoal))}）` : ""}</span><span>对手用三层树 + 6 瓶</span>
              </h2>
            </div>
            <div class="ld-verdict-btns">
              <button type="button" class="ld-chip is-accent" data-ld-batch-fresh="${unseenNext}">换新批次盲测（第 ${unseenNext} 批）</button>
              <button type="button" class="ld-chip" data-ld-unlock-edit>改参数重练</button>
              <button type="button" class="ld-chip" data-ld-reset>清空重来</button>
            </div>
          </div>

          ${fs ? `
            <div class="ld-first-sign-bar">
              <strong>首签留档（第 ${fs.batch} 批首次盲测 · ${fs.goal ? `${esc(goalLabel(fs.goal))} · ` : ""}${esc(planLabel(fs.depth, fs.extra))}）：</strong>
              <span>达标 <b>${fs.pPass}/100 月</b>（对手 ${fs.oPass}/100） · 月均净增 <b>${fmtDec(fs.pAvgNet, 2)} 元</b>（较对手 ${fs.totalNetDiff === 0 ? "严格打平 0.00 元" : `${fmtSignedDec(fs.avgNetDiff, 2)} 元/月，总差 ${fmtSignedInt(fs.totalNetDiff)} 元`}） · 缺货 <b>${fmtInt(fs.pMissed)} 瓶</b> · 报废 <b>${fmtInt(fs.pWasted)} 瓶</b>${isSameAsFirstSign ? "（即当前记录）" : "（保留供当前复盘/新批对照）"}</span>
            </div>
          ` : ""}
        </div>

        ${renderGoalCallout(blindGoalReadout)}
        ${renderFourMetricsTable(blind, pTitle, `第 ${st.locked.batch} 批 100 个月（B001–B100）`, lockedGoal)}

        <div class="ld-paradox-box" data-ld-paradox-box="${paradox.status}">
          <p class="ld-paradox-head"><strong>${esc(paradox.note)}</strong></p>
          ${(paradox.items.length || extraShortcuts.length) ? `
            <div class="ld-chase-Shortcuts" role="group" aria-label="选一次看似矛盾的结果或极值月份核对差额">
              ${paradox.items.map(item => `
                <button type="button" class="ld-chip is-paradox" data-ld-paradox-month="${item.id}" data-ld-blind-month="${item.id}" aria-pressed="${curPair.id === item.id}">${esc(item.chipText)}</button>
              `).join("")}
              ${extraShortcuts.join("")}
            </div>
          ` : ""}
        </div>

        <div class="ld-matrix-bar">
          <div class="ld-filters" role="group" aria-label="按胜负或达标状态筛选 100 个盲测月">
            <button type="button" class="ld-chip" data-ld-bfilter="all" aria-pressed="${st.blindFilter === "all"}">全部 (100)</button>
            <button type="button" class="ld-chip" data-ld-bfilter="loss" aria-pressed="${st.blindFilter === "loss"}">落后对手 (${lossList.length})</button>
            <button type="button" class="ld-chip" data-ld-bfilter="win" aria-pressed="${st.blindFilter === "win"}">领先对手 (${winList.length})</button>
            <button type="button" class="ld-chip" data-ld-bfilter="p_fail" aria-pressed="${st.blindFilter === "p_fail"}">你未达 95% (${pFailList.length})</button>
            <button type="button" class="ld-chip" data-ld-bfilter="o_fail" aria-pressed="${st.blindFilter === "o_fail"}">对手未达 95% (${oFailList.length})</button>
          </div>
          <div class="ld-matrix-legend" aria-hidden="true">
            <span class="ld-leg"><i class="ld-sw ld-sw-jar"></i>领先对手</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-tie"></i>打平(0元)</span>
            <span class="ld-leg"><i class="ld-sw ld-sw-miss"></i>落后或未过95%(斜纹)</span>
          </div>
        </div>

        <div class="ld-blind-grid" role="group" aria-label="B001 至 B100 共 100 个月差额矩阵（支持方向键选月）">
          ${blind.pairs.map((item, idx) => {
            const hit = matchBlindFilter(item);
            const isSel = item.id === curPair.id;
            const gapTxt = item.netDiff === 0 ? "平" : fmtSignedInt(item.netDiff);
            const toneCls = item.netDiff > 0 ? "is-win" : item.netDiff < 0 ? "is-loss" : "is-tie";
            const unmetCls = !item.p.passed ? " is-unmet" : "";
            return `
              <button type="button" class="ld-mcell ${toneCls}${unmetCls}${!hit ? " is-dim" : ""}"
                data-ld-blind-month="${item.id}" data-ld-bidx="${idx}" aria-pressed="${isSel}" tabindex="${isSel ? 0 : -1}"
                aria-label="${item.id}，你净增 ${item.p.net} 元，${item.p.passed ? "达标" : "未达 95%"}，较对手 ${gapTxt === "平" ? "0 元" : gapTxt + " 元"}">
                <b>${item.id}</b>
                <span>${gapTxt}</span>
                <small>${item.p.passed ? "达标" : `−${item.target95 - item.p.sold}瓶`}</small>
              </button>
            `;
          }).join("")}
        </div>

        ${renderDailyDrilldown(curPair, st.blindDay, "blind", pShort, st, activeParadox ? activeParadox.whyText : "")}
      </section>
    `;
  }

  function renderFooterLinks(st) {
    const seenNote = st.seenBatches.length
      ? `本会话已揭晓盲测批次：${st.seenBatches.map(b => `第 ${b} 批`).join("、")}（重跑已揭晓批次均标为旧批次复盘）。`
      : "所有计算均在本机离线运行，合成样本不代表真实门店收益。";
    return `
      <footer class="ld-foot">
        <p class="ld-foot-note">${esc(seenNote)}</p>
        <div class="ld-foot-links">
          <button type="button" class="ld-link-btn" data-go="ch14">读第 14 章 · 回归树分组与服务线 →</button>
          <button type="button" class="ld-link-btn" data-go="ch03">读第 03 章 · 首单与整箱补货 →</button>
        </div>
      </footer>
    `;
  }

  function renderAll(st, ctx) {
    const headHtml = `
      <header class="ld-head">
        <p class="ld-kicker">
          <span><b>槐荫小铺 · 补货对决</b>　对手：三层树 + 6 瓶</span>
          <span>合成账 · 整箱 6 瓶 · 余货 2 元/瓶</span>
        </p>
        <h1><span class="ld-clause">先练 12 个月，</span><span class="ld-clause">再签 100 个月</span></h1>
        <p class="ld-lede">柜里有 <b>24 瓶</b>酸奶，今订后天到。先定你想保达标还是保净增，练过 12 个月再签定百月盲测，最后挑一次反直觉月份把差额算清。</p>
        <nav class="ld-shortcuts" aria-label="跳到练习"><button type="button" data-ld-fast="train">选目标与补货法 ↓</button><button type="button" data-ld-fast="code">写策略 ↓</button><button type="button" data-ld-fast="field">公开实售 ↓</button></nav>
      </header>
    `;

    return `
      ${headHtml}
      <div class="ld-top-deck">
        ${renderStageBlock(st, ctx)}
        ${renderTrainWorkbench(st, ctx)}
      </div>
      ${renderPracticeSection(st, ctx)}
      ${renderBlindSection(st, ctx)}
      ${renderFooterLinks(st)}
    `;
  }

  const mountedRoots = new WeakMap();

  function mount(root, state, engine) {
    if (!root) return;
    const eng = engine && typeof engine.run === "function" ? engine : globalThis.YogurtEngine;
    const st = ensureState(state);
    root.classList.add("ld-root");

    const cache = new Map();
    function runCached(depth, extra, batch, phase) {
      if (!eng || typeof eng.run !== "function") {
        throw new Error("未检测到 YogurtEngine，请确认引擎已加载。");
      }
      const key = `${phase}:${depth}:${extra}:${phase === "practice" ? 1 : batch}`;
      if (!cache.has(key)) {
        cache.set(key, eng.run({ depth, extra, batch }, phase));
      }
      return cache.get(key);
    }

    function buildContext() {
      let practice = null;
      let blind = null;
      if (st.trained && st.depth !== null && st.trained.depth === st.depth && st.trained.extra === st.extra) {
        const pRows = runCached(st.depth, st.extra, 1, "practice");
        const oRows = runCached(OPPONENT.depth, OPPONENT.extra, 1, "practice");
        practice = summarizeDuel(pRows, oRows);
      }
      // 铁律：仅在当前参数与批次明确锁定后才调用 'blind'，盲测前零调用、零残留
      if (
        practice &&
        st.locked &&
        st.locked.depth === st.depth &&
        st.locked.extra === st.extra &&
        st.locked.batch === st.batch
      ) {
        const pBlind = runCached(st.locked.depth, st.locked.extra, st.locked.batch, "blind");
        const oBlind = runCached(OPPONENT.depth, OPPONENT.extra, st.locked.batch, "blind");
        blind = summarizeDuel(pBlind, oBlind);
      }
      return { practice, blind };
    }

    function invalidateForParamChange(newLabel) {
      const hadResult = Boolean(st.trained || st.locked);
      st.trained = null;
      st.locked = null;
      st.selfChecks = {};
      st.formErr = "";
      if (hadResult) {
        st.stageSource = "opening";
        st.dirtyNotice = `参数已改为「${newLabel}」，旧结果已收起。请重新练 12 个月后再签定盲测。`;
      }
    }

    // 滑尺连续拖动时原地局部同步读数、货架和收起旧结果，绝不替换 range input DOM 节点以免丢拖拽
    function syncRangeInPlace() {
      const stageEl = root.querySelector(".ld-stage-wrap");
      if (stageEl) {
        stageEl.outerHTML = renderStageBlock(st, { practice: null, blind: null });
      }
      const numEl = root.querySelector("[data-ld-extra-num]");
      if (numEl) numEl.textContent = String(st.extra);
      const decBtn = root.querySelector('[data-ld-extra-step="-1"]');
      if (decBtn) decBtn.disabled = st.extra <= 0;
      const incBtn = root.querySelector('[data-ld-extra-step="1"]');
      if (incBtn) incBtn.disabled = st.extra >= 12;
      const rangeEl = root.querySelector("[data-ld-extra-range]");
      if (rangeEl) rangeEl.setAttribute("aria-valuetext", `${st.extra} 瓶`);
      for (const chip of root.querySelectorAll("[data-ld-extra-pick]")) {
        chip.setAttribute("aria-pressed", String(Number(chip.dataset.ldExtraPick) === st.extra));
      }
      for (const d of [0, 1, 3]) {
        const pv = previewOpeningOrder(d, st.extra);
        const openEl = root.querySelector(`[data-ld-model-open="${d}"]`);
        if (openEl) openEl.innerHTML = `配 ${st.extra} 瓶余量 → 首单拟签 <strong>${pv.boxes} 箱</strong>`;
      }
      const prevBox = root.querySelector("[data-ld-order-preview]");
      if (prevBox) prevBox.innerHTML = renderOrderPreviewInner(st);
      const badgeEl = root.querySelector("[data-ld-step1-badge]");
      if (badgeEl) badgeEl.textContent = "待跑 12 个月练习";
      const trainBtn = root.querySelector("[data-ld-train]");
      if (trainBtn) trainBtn.textContent = "练 12 个月（P01–P12）";
      const noticeEl = root.querySelector("[data-ld-dirty-notice]");
      if (noticeEl) {
        noticeEl.textContent = st.dirtyNotice || "";
        noticeEl.hidden = !st.dirtyNotice;
      }
      root.querySelector(".ld-practice-section")?.remove();
      root.querySelector(".ld-blind-section")?.remove();
    }

    function applyBatchSwitch(nextBatch) {
      if (nextBatch === st.batch) {
        st.batchInput = String(nextBatch);
        st.batchErr = "";
        return;
      }
      const wasLocked = Boolean(st.locked);
      st.batch = nextBatch;
      st.batchInput = String(nextBatch);
      st.batchErr = "";
      st.locked = null;
      st.selfChecks = {};
      if (wasLocked) {
        st.stageSource = st.trained ? "practice" : "opening";
        const seen = st.seenBatches.includes(nextBatch);
        st.dirtyNotice = seen
          ? `已切到第 ${nextBatch} 批（该批此前已揭晓过，锁定后按旧批次复盘展示）。`
          : `已切到未揭晓的第 ${nextBatch} 批，确认下方签定按钮后揭晓本批首次盲测。`;
      }
    }

    function paint(focusSel, alignTop = false) {
      root.classList.toggle("is-scheme-b", st.scheme === "b");
      let ctx = { practice: null, blind: null };
      try {
        ctx = buildContext();
      } catch (err) {
        st.formErr = err?.message || "引擎运行异常，请检查输入参数。";
      }
      root.innerHTML = renderAll(st, ctx);
      if (focusSel) {
        const target = root.querySelector(focusSel);
        if (target) {
          target.focus({ preventScroll: true });
          const scroller = root.closest("#read-scroll");
          if (scroller) {
            const er = (target.closest(".ld-verdict-banner") || target).getBoundingClientRect();
            const sr = scroller.getBoundingClientRect();
            if (alignTop) {
              scroller.scrollTop += Math.round(er.top - sr.top - 14);
            } else if (er.top < sr.top + 12 || er.bottom > sr.bottom - 12) {
              target.scrollIntoView({ block: "nearest", behavior: "instant" });
            }
          } else if (alignTop) {
            target.scrollIntoView({ block: "start", behavior: "instant" });
          }
        }
      }
    }

    const handlers = {
      onInput(e) {
        const range = e.target.closest("[data-ld-extra-range]");
        if (range) {
          const val = Number(range.value);
          if (Number.isInteger(val) && val >= 0 && val <= 12 && val !== st.extra) {
            st.extra = val;
            invalidateForParamChange(st.depth === null ? `余量 ${st.extra} 瓶（待选预测）` : planLabel(st.depth, st.extra));
            syncRangeInPlace();
          }
          return;
        }
        const bIn = e.target.closest("[data-ld-batch-input]");
        if (bIn) {
          st.batchInput = bIn.value;
          if (st.batchErr) {
            const chk = parseBatchText(bIn.value);
            if (chk.ok) {
              st.batchErr = "";
              bIn.setAttribute("aria-invalid", "false");
              const errEl = root.querySelector(".ld-lock-gate .ld-err");
              if (errEl) errEl.remove();
            }
          }
        }
      },

      onChange(e) {
        const gRadio = e.target.closest("[data-ld-goal]");
        if (gRadio) {
          const g = gRadio.value;
          if (Object.hasOwn(GOAL_META, g) && g !== st.goal) {
            const wasLocked = Boolean(st.locked);
            st.goal = g;
            st.formErr = "";
            if (wasLocked) {
              st.locked = null;
              st.stageSource = st.trained ? "practice" : "opening";
              st.dirtyNotice = `经营目标已改为「${goalLabel(g)}」，盲测结果已收起。请先看 12 个月练习账确认后再签定（已看过的批次记为旧批次复盘）。`;
            }
            paint(`input[data-ld-goal="${g}"]`);
          }
          return;
        }

        const dRadio = e.target.closest("[data-ld-depth]");
        if (dRadio) {
          const d = Number(dRadio.value);
          if ([0, 1, 3].includes(d) && d !== st.depth) {
            st.depth = d;
            invalidateForParamChange(planLabel(st.depth, st.extra));
            paint(`input[data-ld-depth="${d}"]`);
          }
          return;
        }

        const daySel = e.target.closest("[data-ld-day-select]");
        if (daySel) {
          const ph = daySel.dataset.ldDaySelect;
          const d = Number(daySel.value);
          if (Number.isInteger(d) && d >= 1 && d <= 30) {
            if (ph === "blind") {
              st.blindDay = d;
              st.stageSource = "blind";
            } else {
              st.practiceDay = d;
              st.stageSource = "practice";
            }
            paint(`[data-ld-day-select="${ph}"]`);
          }
        }
      },

      onKeyDown(e) {
        // 中文 IME 组词期间回车选词绝不误提交批次切换
        const bIn = e.target.closest("[data-ld-batch-input]");
        if (bIn && e.key === "Enter") {
          e.preventDefault();
          if (e.isComposing || e.keyCode === 229 || e.repeat) return;
          const parsed = parseBatchText(st.batchInput);
          if (!parsed.ok) {
            st.batchErr = parsed.err;
            paint("#ld-batch-input");
            return;
          }
          applyBatchSwitch(parsed.value);
          paint("#ld-batch-input");
          return;
        }

        // 百月矩阵方向键无障碍导航
        const bCell = e.target.closest("[data-ld-blind-month][data-ld-bidx]");
        if (bCell && root.contains(bCell)) {
          const idx = Number(bCell.dataset.ldBidx);
          if (!Number.isInteger(idx)) return;
          const columns = getComputedStyle(bCell.parentElement).gridTemplateColumns.split(/\s+/).length;
          let next = null;
          if (e.key === "ArrowRight") next = Math.min(99, idx + 1);
          else if (e.key === "ArrowLeft") next = Math.max(0, idx - 1);
          else if (e.key === "ArrowDown") next = Math.min(99, idx + columns);
          else if (e.key === "ArrowUp") next = Math.max(0, idx - columns);
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = 99;
          if (next === null) return;
          e.preventDefault();
          const code = "B" + String(next + 1).padStart(3, "0");
          st.blindMonth = code;
          st.stageSource = "blind";
          paint(`[data-ld-blind-month="${code}"][data-ld-bidx]`);
        }
      },

      onClick(e) {
        const fast = e.target.closest("[data-ld-fast]")?.dataset.ldFast;
        if (fast) {
          const target = fast === "train" ? root.querySelector("#ld-step1-title") :
            root.closest("#article")?.querySelector(fast === "code" ? ".labs-files details summary" : ".field-files summary");
          if (target) {
            if (target.tagName === "SUMMARY") target.parentElement.open = true;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: "start", behavior: "instant" });
          }
          return;
        }

        // 点击 SVG 差额图按横坐标直接定位第 1..30 天
        const chartSvg = e.target.closest("[data-ld-chart]");
        if (chartSvg && root.contains(chartSvg)) {
          const rect = chartSvg.getBoundingClientRect();
          if (rect.width > 0) {
            const relX = ((e.clientX - rect.left) / rect.width) * 620;
            const day = Math.max(1, Math.min(30, 1 + Math.round(((relX - 6) / (620 - 12)) * 29)));
            const ph = chartSvg.dataset.ldChart;
            if (ph === "blind") {
              st.blindDay = day;
              st.stageSource = "blind";
            } else {
              st.practiceDay = day;
              st.stageSource = "practice";
            }
            paint(`[data-ld-day-select="${ph}"]`);
          }
          return;
        }

        // 放行阅读器内置章节跳转按钮（data-go / data-file / data-dismiss），让 #textbook 统一接管并压入返回栈
        if (e.target.closest("[data-go],[data-file],[data-dismiss]")) return;

        const btn = e.target.closest("button");
        if (!btn || !root.contains(btn)) return;

        if (btn.dataset.ldSelfCheck) {
          const [ph, mId, choice] = btn.dataset.ldSelfCheck.split(":");
          if (ph && mId && choice) {
            st.selfChecks[`${ph}:${mId}`] = choice;
            paint(`[data-ld-self-check="${ph}:${mId}:${choice}"]`);
          }
          return;
        }

        if (btn.dataset.ldExtraStep) {
          const next = Math.max(0, Math.min(12, st.extra + Number(btn.dataset.ldExtraStep)));
          if (next !== st.extra) {
            st.extra = next;
            invalidateForParamChange(st.depth === null ? `余量 ${st.extra} 瓶（待选预测）` : planLabel(st.depth, st.extra));
            const dir = btn.dataset.ldExtraStep;
            const keep = (dir === "-1" && next > 0) || (dir === "1" && next < 12);
            paint(keep ? `[data-ld-extra-step="${dir}"]` : "[data-ld-extra-range]");
          }
          return;
        }

        if (btn.dataset.ldExtraPick !== undefined) {
          const val = Number(btn.dataset.ldExtraPick);
          if (Number.isInteger(val) && val >= 0 && val <= 12) {
            if (val !== st.extra) {
              st.extra = val;
              invalidateForParamChange(st.depth === null ? `余量 ${st.extra} 瓶（待选预测）` : planLabel(st.depth, st.extra));
            }
            paint(`[data-ld-extra-pick="${val}"]`);
          }
          return;
        }

        if (btn.hasAttribute("data-ld-train")) {
          if (st.goal === null && st.depth === null) {
            st.formErr = "请先在第一步选你想保的目标（保 95% 达标月或保月均净增）和一种预测方法，再练 12 个月。";
            paint("#ld-form-err");
            return;
          }
          if (st.goal === null) {
            st.formErr = "请先在第一步第 1 项选你想保的目标（保 95% 达标月，或保月均净增）。";
            paint("#ld-form-err");
            return;
          }
          if (st.depth === null) {
            st.formErr = "请先在第一步第 2 项选一种预测方法（近七天均值、一层回归树或三层回归树），再练 12 个月。";
            paint("#ld-form-err");
            return;
          }
          st.formErr = "";
          st.dirtyNotice = "";
          st.trained = { depth: st.depth, extra: st.extra };
          st.locked = null;
          st.stageSource = "practice";
          st.stageActor = "player";
          try {
            const pRows = runCached(st.depth, st.extra, 1, "practice");
            const oRows = runCached(OPPONENT.depth, OPPONENT.extra, 1, "practice");
            const prac = summarizeDuel(pRows, oRows);
            const focusPair = prac.worstLoss || prac.bestWin || prac.pairs[0];
            st.practiceMonth = focusPair.id;
            st.practiceDay = 30;
          } catch {
            st.practiceMonth = "P01";
          }
          // 焦点放到第二步标题并对齐顶部：首屏直接看 12 个月练习成绩，连按回车绝不误触盲测签字
          paint("#ld-step2-title", true);
          return;
        }

        if (btn.dataset.ldBatchStep) {
          const next = Math.max(1, Math.min(999, st.batch + Number(btn.dataset.ldBatchStep)));
          applyBatchSwitch(next);
          paint("#ld-batch-input");
          return;
        }

        if (btn.hasAttribute("data-ld-batch-apply")) {
          const parsed = parseBatchText(st.batchInput);
          if (!parsed.ok) {
            st.batchErr = parsed.err;
            paint("#ld-batch-input");
            return;
          }
          applyBatchSwitch(parsed.value);
          paint("[data-ld-batch-apply]");
          return;
        }

        if (btn.dataset.ldBatchFresh) {
          const freshB = Number(btn.dataset.ldBatchFresh);
          if (Number.isInteger(freshB) && freshB >= 1 && freshB <= 999) {
            applyBatchSwitch(freshB);
            paint("[data-ld-lock]");
          }
          return;
        }

        if (btn.hasAttribute("data-ld-lock")) {
          if (st.goal === null) {
            st.formErr = "签定前请先在第一步第 1 项选好你想保的目标（保 95% 达标月，或保月均净增）。";
            paint("#ld-form-err", true);
            return;
          }
          if (st.depth === null || !st.trained || st.trained.depth !== st.depth || st.trained.extra !== st.extra) {
            st.formErr = "当前参数尚未完成 12 个月练习，请先点「练 12 个月」查看成绩后再签定。";
            paint("#ld-form-err", true);
            return;
          }
          const parsed = parseBatchText(st.batchInput);
          if (!parsed.ok) {
            st.batchErr = parsed.err;
            paint("#ld-batch-input");
            return;
          }
          st.batch = parsed.value;
          st.batchInput = String(parsed.value);
          st.batchErr = "";
          st.formErr = "";
          st.dirtyNotice = "";
          st.selfChecks = {};

          const wasSeen = st.seenBatches.includes(st.batch);
          const isFirstForBatch = !wasSeen;
          if (!wasSeen) {
            st.seenBatches = [...st.seenBatches, st.batch].sort((a, b) => a - b);
          }
          st.locked = {
            goal: st.goal,
            depth: st.depth,
            extra: st.extra,
            batch: st.batch,
            isFirstForBatch
          };

          const pBlind = runCached(st.depth, st.extra, st.batch, "blind");
          const oBlind = runCached(OPPONENT.depth, OPPONENT.extra, st.batch, "blind");
          const blindSummary = summarizeDuel(pBlind, oBlind);

          if (!st.firstSign && isFirstForBatch) {
            st.firstSign = {
              goal: st.goal,
              depth: st.depth,
              extra: st.extra,
              batch: st.batch,
              pPass: blindSummary.p.pass,
              oPass: blindSummary.o.pass,
              pAvgNet: blindSummary.p.avgNet,
              oAvgNet: blindSummary.o.avgNet,
              pTotalNet: blindSummary.p.totalNet,
              totalNetDiff: blindSummary.diff.totalNet,
              avgNetDiff: blindSummary.diff.avgNet,
              pMissed: blindSummary.p.missed,
              pWasted: blindSummary.p.wasted,
              wins: blindSummary.wins,
              ties: blindSummary.ties,
              losses: blindSummary.losses
            };
          }

          // 默认选中首个“看似矛盾的结果”（无矛盾月时退回极值差额月或 B001），引导读者顺流自查
          const paradox = extractParadoxCases(blindSummary, st.goal);
          const firstParadoxId = paradox.items[0]?.id;
          const fallbackPick = blindSummary.worstLoss || blindSummary.bestWin || blindSummary.pairs[0];
          st.blindMonth = firstParadoxId || fallbackPick.id;
          st.blindDay = 30;
          st.blindFilter = "all";
          st.stageSource = "blind";
          st.stageActor = "player";
          // 焦点放到第三步标题并对齐顶部，首屏直接看到本次 100 个独立月成绩与目标解读
          paint("#ld-step3-title", true);
          return;
        }

        if (btn.hasAttribute("data-ld-unlock-edit")) {
          const oldB = st.batch;
          st.locked = null;
          st.stageSource = "practice";
          st.dirtyNotice = `已解除盲测锁定。改预测或余量后须重练 12 个月；第 ${oldB} 批已揭晓过，重测该批记为旧批次复盘。`;
          paint("#ld-step1-title", true);
          return;
        }

        if (btn.hasAttribute("data-ld-reset")) {
          const keepSeen = st.seenBatches.slice();
          const keepFirst = st.firstSign ? { ...st.firstSign } : null;
          const keepScheme = st.scheme;
          const fresh = defaultState();
          for (const k of Object.keys(st)) delete st[k];
          Object.assign(st, fresh, {
            seenBatches: keepSeen,
            firstSign: keepFirst,
            scheme: keepScheme,
            dirtyNotice: keepSeen.length
              ? `已重置目标、选参与练习状态。本会话此前已揭晓过${keepSeen.map(b => `第 ${b} 批`).join("、")}，重选已看过的批次将标为旧批次复盘，也可换未见批次作新盲测。`
              : ""
          });
          paint('input[name="ld-goal"]');
          return;
        }

        if (btn.dataset.ldStageSrc) {
          st.stageSource = btn.dataset.ldStageSrc;
          paint(`[data-ld-stage-src="${st.stageSource}"]`);
          return;
        }

        if (btn.dataset.ldActor) {
          st.stageActor = btn.dataset.ldActor;
          paint("[data-ld-actor]");
          return;
        }

        if (btn.hasAttribute("data-ld-toggle-prac-days")) {
          st.practiceLedgerOpen = !st.practiceLedgerOpen;
          st.stageSource = "practice";
          paint("[data-ld-toggle-prac-days]");
          return;
        }

        if (btn.dataset.ldPracMonth) {
          st.practiceMonth = btn.dataset.ldPracMonth;
          st.practiceDay = 30;
          st.practiceLedgerOpen = true;
          st.stageSource = "practice";
          paint(`[data-ld-prac-month="${st.practiceMonth}"]`);
          return;
        }

        if (btn.dataset.ldBfilter) {
          st.blindFilter = btn.dataset.ldBfilter;
          paint(`[data-ld-bfilter="${st.blindFilter}"]`);
          return;
        }

        if (btn.dataset.ldBlindMonth) {
          st.blindMonth = btn.dataset.ldBlindMonth;
          st.blindDay = 30;
          st.stageSource = "blind";
          paint("#ld-blind-title", true);
          return;
        }

        if (btn.dataset.ldDayPick) {
          const [ph, dStr] = btn.dataset.ldDayPick.split(":");
          const d = Number(dStr);
          if (Number.isInteger(d) && d >= 1 && d <= 30) {
            if (ph === "blind") {
              st.blindDay = d;
              st.stageSource = "blind";
            } else {
              st.practiceDay = d;
              st.stageSource = "practice";
            }
            paint(`[data-ld-day-pick="${ph}:${d}"]`);
          }
          return;
        }

        if (btn.dataset.ldDayStep) {
          const [ph, dirStr] = btn.dataset.ldDayStep.split(":");
          const cur = ph === "blind" ? st.blindDay : st.practiceDay;
          const next = Math.max(1, Math.min(30, cur + Number(dirStr)));
          if (ph === "blind") {
            st.blindDay = next;
            st.stageSource = "blind";
          } else {
            st.practiceDay = next;
            st.stageSource = "practice";
          }
          const canKeep = (dirStr === "-1" && next > 1) || (dirStr === "1" && next < 30);
          paint(canKeep ? `[data-ld-day-step="${ph}:${dirStr}"]` : `[data-ld-day-select="${ph}"]`);
        }
      }
    };

    const prev = mountedRoots.get(root);
    if (prev) {
      root.removeEventListener("input", prev.onInput);
      root.removeEventListener("change", prev.onChange);
      root.removeEventListener("keydown", prev.onKeyDown);
      root.removeEventListener("click", prev.onClick);
    }
    root.addEventListener("input", handlers.onInput);
    root.addEventListener("change", handlers.onChange);
    root.addEventListener("keydown", handlers.onKeyDown);
    root.addEventListener("click", handlers.onClick);
    mountedRoots.set(root, handlers);

    paint();
  }

  window.LabDuel = {
    mount,
    _setScheme(root, state, engine, mode) {
      const st = ensureState(state);
      st.scheme = mode === "b" ? "b" : "a";
      mount(root, st, engine);
    }
  };
})();
