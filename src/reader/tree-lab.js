// 第 14 章开篇局部练习：亲手训练一棵树。
// 直接使用随书 common.HISTORY 28 天本地实售，按 orders/policies.py 同口径在浏览器实时运算分组、预测与整箱补货，独立于对局。
;(function (RAW) {
  "use strict";

  const HISTORY = Array.isArray(RAW?.history) ? RAW.history.slice() : [];
  const CFG = {
    stock: RAW?.stock ?? 24,
    box: RAW?.box ?? 6,
    cost: (RAW?.costCents ?? 600) / 100,
    price: (RAW?.priceCents ?? 1000) / 100,
    salvage: (RAW?.salvageCents ?? 200) / 100,
    cash: (RAW?.cashCents ?? 100000) / 100,
    leadDays: RAW?.leadDays ?? 2,
    payDays: RAW?.payDays ?? 3,
    lifeDays: RAW?.lifeDays ?? 5,
    maxBoxes: RAW?.maxBoxes ?? 27
  };

  const FEAT_META = [
    { idx: 0, name: "周内位置", short: "周内位置", unit: "", desc: "目标格落在每周第几格（0 至 6）" },
    { idx: 1, name: "签单前最近实售", short: "最近实售", unit: " 瓶", desc: "站在模拟签单日早上最后可见的那天实售（往前 h 格）" },
    { idx: 2, name: "上周同期实售", short: "上周同期", unit: " 瓶", desc: "目标格往前 7 格的同位置实售" }
  ];

  const HORIZON_META = {
    1: { h: 1, shortDay: "今天", label: "猜今天", dayLabel: "第 1 天（今天）", gridNo: 29, role: "开卖首日消耗旧货" },
    2: { h: 2, shortDay: "明天", label: "猜明天", dayLabel: "第 2 天（明天）", gridNo: 30, role: "次日继续消耗旧货" },
    3: { h: 3, shortDay: "后天", label: "猜后天", dayLabel: "第 3 天（后天到货日）", gridNo: 31, role: "新货今早到店，按本日缺口补整箱" }
  };

  function esc(s) {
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

  function fmtNum(n, digits = 2) {
    if (!Number.isFinite(n)) return "—";
    if (Number.isInteger(n)) return String(n);
    const fixed = Number(n.toFixed(digits));
    return String(fixed);
  }

  function fmtExactOrDec(sum, count) {
    if (!count) return "—";
    const val = sum / count;
    if (Number.isInteger(val)) return `${val}`;
    // 4 或 2 或 5 整除的有限小数精确写出（如 7.75、3.8、9.125）
    const g = gcd(sum, count);
    const d = count / g;
    if (d === 2 || d === 4 || d === 5 || d === 8 || d === 10 || d === 20) {
      return String(val);
    }
    return val.toFixed(2);
  }

  function fmtFracHint(sum, count) {
    if (!count) return "";
    const g = gcd(sum, count);
    const n = sum / g, d = count / g;
    return d === 1 ? `${sum} ÷ ${count}` : `${sum} ÷ ${count}（即 ${n}/${d}）`;
  }

  function featuresAt(history, i, horizon) {
    const lag = Math.max(7, horizon);
    return [i % 7, history[i - horizon], history[i - lag]];
  }

  // 构建 21 行训练样本与当日查询点（与 orders/policies.py::_features & _tree 完全一致）
  function buildDataset(history, horizon) {
    const n = history.length;
    const lag = Math.max(7, horizon);
    const rows = [];
    for (let i = lag; i < n; i++) {
      rows.push({
        i,
        dayNo: i + 1,           // 1..28 编号（第 8..28 格）
        weekNo: Math.floor(i / 7) + 1,
        pos: i % 7,
        recentDayNo: i - horizon + 1,
        lag7DayNo: i - lag + 1,
        x: featuresAt(history, i, horizon),
        y: history[i]
      });
    }
    const targetIdx = n + horizon - 1;
    const query = [
      targetIdx % 7,
      history[targetIdx - horizon],
      history[targetIdx - lag]
    ];
    return {
      horizon,
      lag,
      rows,
      query,
      queryMeta: {
        targetDayNo: targetIdx + 1,
        pos: targetIdx % 7,
        recentDayNo: targetIdx - horizon + 1,
        recentVal: history[targetIdx - horizon],
        lag7DayNo: targetIdx - lag + 1,
        lag7Val: history[targetIdx - lag]
      }
    };
  }

  function calcSSE(rows) {
    if (!rows.length) return 0;
    const mean = rows.reduce((s, r) => s + r.y, 0) / rows.length;
    return rows.reduce((s, r) => s + (r.y - mean) ** 2, 0);
  }

  // 用 BigInt 精确交叉相乘比较 (size * left - k * total)^2 / (k * (size - k))，杜绝浮点并列误差
  function findBestSplitForNode(curRows) {
    const size = curRows.length;
    const total = curRows.reduce((s, r) => s + r.y, 0);
    const sseBefore = calcSSE(curRows);

    let bestNum = 0n;
    let bestDen = 1n;
    let winner = null;
    const perFeature = [];

    for (let j = 0; j < 3; j++) {
      const ordered = curRows.slice().sort((a, b) => a.x[j] - b.x[j]);
      let leftSum = 0;
      let fNum = 0n;
      let fDen = 1n;
      let fBest = null;

      for (let k = 1; k <= size; k++) {
        const v = ordered[k - 1].x[j];
        leftSum += ordered[k - 1].y;
        if (k < 3 || size - k < 3 || ordered[k].x[j] === v) continue;
        const diff = BigInt(size * leftSum - k * total);
        const num = diff * diff;
        const den = BigInt(k * (size - k));

        if (num > 0n && num * fDen > fNum * den) {
          fNum = num;
          fDen = den;
          const sseDrop = Number(num) / (Number(den) * size);
          fBest = {
            j,
            threshold: v,
            leftCount: k,
            leftSum,
            rightCount: size - k,
            rightSum: total - leftSum,
            gainNum: num,
            gainDen: den,
            sseDrop,
            sseAfter: Math.max(0, sseBefore - sseDrop)
          };
        }

        if (num > 0n && num * bestDen > bestNum * den) {
          bestNum = num;
          bestDen = den;
          winner = fBest;
        }
      }
      perFeature.push({ j, candidate: fBest });
    }

    if (!winner) return null;

    // 标注与胜出切分精确并列的候选特征（按列序与分界值从小到大先遇者胜）
    for (const item of perFeature) {
      const c = item.candidate;
      if (!c) continue;
      c.isWinner = c.j === winner.j && c.threshold === winner.threshold;
      c.isTiedWithWinner = !c.isWinner && (c.gainNum * winner.gainDen === winner.gainNum * c.gainDen);
    }

    const leftRows = curRows.filter(r => r.x[winner.j] <= winner.threshold);
    const rightRows = curRows.filter(r => r.x[winner.j] > winner.threshold);

    return {
      ...winner,
      size,
      total,
      sseBefore,
      leftRows,
      rightRows,
      perFeature
    };
  }

  // 沿查询点所在分支拟合深度至多 maxDepth（1/2/3）的最小二乘回归树，并保留完整可追溯节点树
  function fitQueryTree(history, horizon, maxDepth) {
    const ds = buildDataset(history, horizon);
    const rootSum = ds.rows.reduce((s, r) => s + r.y, 0);
    const rootCount = ds.rows.length;

    if (rootCount < 6) {
      const last7 = history.slice(-7);
      const s7 = last7.reduce((a, b) => a + b, 0);
      return {
        ...ds,
        maxDepth,
        fallbackMean7: true,
        rootCount,
        rootSum,
        rootSSE: calcSSE(ds.rows),
        steps: [],
        leafRows: ds.rows,
        leafSum: s7,
        leafCount: Math.max(1, last7.length),
        prediction: s7 / Math.max(1, last7.length)
      };
    }

    let curRows = ds.rows.slice();
    const steps = [];

    for (let d = 1; d <= maxDepth; d++) {
      const split = findBestSplitForNode(curRows);
      if (!split) break;
      const qVal = ds.query[split.j];
      const goLeft = qVal <= split.threshold;
      const chosenRows = goLeft ? split.leftRows : split.rightRows;
      const otherRows = goLeft ? split.rightRows : split.leftRows;

      steps.push({
        depth: d,
        j: split.j,
        featName: FEAT_META[split.j].name,
        featShort: FEAT_META[split.j].short,
        featUnit: FEAT_META[split.j].unit,
        threshold: split.threshold,
        queryVal: qVal,
        goLeft,
        parentCount: split.size,
        parentSum: split.total,
        sseBefore: split.sseBefore,
        sseAfter: split.sseAfter,
        sseDrop: split.sseDrop,
        leftRows: split.leftRows,
        leftCount: split.leftCount,
        leftSum: split.leftSum,
        leftMean: split.leftSum / split.leftCount,
        rightRows: split.rightRows,
        rightCount: split.rightCount,
        rightSum: split.rightSum,
        rightMean: split.rightSum / split.rightCount,
        chosenRows,
        otherRows,
        perFeature: split.perFeature
      });

      curRows = chosenRows;
    }

    const leafSum = curRows.reduce((s, r) => s + r.y, 0);
    const leafCount = curRows.length;
    return {
      ...ds,
      maxDepth,
      fallbackMean7: false,
      rootCount,
      rootSum,
      rootMean: rootSum / rootCount,
      rootSSE: calcSSE(ds.rows),
      steps,
      leafRows: curRows,
      leafSum,
      leafCount,
      prediction: leafSum / leafCount
    };
  }

  // 与 orders/policies.py::_available & explain(..., decision="rule") 完全一致的先过期先售与按缺口补整箱推演
  function evaluateOrderPlan(forecasts, stockLifeDays = CFG.lifeDays) {
    const batches = [[stockLifeDays, CFG.stock]];
    const pipeline = [];
    const lots = batches.map(([life, qty]) => ({ eta: 0, expiry: life, qty }));
    for (const [eta, qty] of pipeline) {
      lots.push({ eta, expiry: eta + CFG.lifeDays, qty });
    }
    lots.sort((a, b) => a.expiry - b.expiry);

    let day1Used = 0;
    let day2Used = 0;
    for (let day = 0; day < CFG.leadDays; day++) {
      let need = forecasts[day];
      for (const lot of lots) {
        if (lot.eta <= day && day < lot.expiry && lot.qty > 0) {
          const used = Math.min(lot.qty, need);
          lot.qty -= used;
          need -= used;
          if (day === 0) day1Used += used;
          if (day === 1) day2Used += used;
        }
      }
    }

    const available = lots
      .filter(lot => lot.eta <= CFG.leadDays && CFG.leadDays < lot.expiry)
      .reduce((s, lot) => s + lot.qty, 0);
    const expiredBeforeArrival = lots
      .filter(lot => lot.eta <= CFG.leadDays && lot.expiry <= CFG.leadDays && lot.qty > 0)
      .reduce((s, lot) => s + lot.qty, 0);

    const arrivalNeed = forecasts[CFG.leadDays];
    const gap = Number(Math.max(0, arrivalNeed - available).toFixed(9));
    const cap = Math.max(0, Math.min(CFG.maxBoxes, Math.floor(CFG.cash / (CFG.box * CFG.cost))));
    const boxes = Math.min(cap, Math.ceil(gap / CFG.box));
    const orderBottles = boxes * CFG.box;
    const orderYuan = boxes * CFG.box * CFG.cost;

    return {
      stockLifeDays,
      forecasts,
      day1Used,
      day2Used,
      expiredBeforeArrival,
      available,
      arrivalNeed,
      gap,
      cap,
      boxes,
      orderBottles,
      orderYuan
    };
  }

  function computeSuite(maxDepth, stockLifeDays) {
    const trees = {
      1: fitQueryTree(HISTORY, 1, maxDepth),
      2: fitQueryTree(HISTORY, 2, maxDepth),
      3: fitQueryTree(HISTORY, 3, maxDepth)
    };
    const treePath = [trees[1].prediction, trees[2].prediction, trees[3].prediction];
    const treeOrder = evaluateOrderPlan(treePath, stockLifeDays);

    const last7 = HISTORY.slice(-7);
    const sum7 = last7.reduce((a, b) => a + b, 0);
    const mean7 = sum7 / 7;
    const mean7Order = evaluateOrderPlan([mean7, mean7, mean7], stockLifeDays);

    const root21Rows = HISTORY.slice(7);
    const sum21 = root21Rows.reduce((a, b) => a + b, 0);
    const mean21 = sum21 / 21;
    const unsplitOrder = evaluateOrderPlan([mean21, mean21, mean21], stockLifeDays);

    return { trees, treeOrder, mean7, sum7, mean7Order, mean21, sum21, unsplitOrder };
  }

  function defaultState() {
    return {
      guessFeat: "",
      guessBoxes: "",
      revealed: false,
      err: "",
      showSampleHow: false,
      maxDepth: 3,
      horizon: 1,
      selectedDepth: 3,
      selectedSide: "active", // 'active' | 'left' | 'right'
      stockLife: 5,
      scheme: "a"             // 'a' (逐层分流横条台, 正式选定稿) | 'b' (左树右账双栏方案对照稿)
    };
  }

  let memoryState = null;

  function ensureState(lessonState) {
    if (lessonState && lessonState.treeLab && typeof lessonState.treeLab === "object") {
      memoryState = lessonState.treeLab;
    } else if (!memoryState) {
      memoryState = defaultState();
    }
    const def = defaultState();
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(memoryState, k)) memoryState[k] = v;
    }
    if (lessonState) lessonState.treeLab = memoryState;
    return memoryState;
  }

  // 渲染 28 天（4 周 × 7 格）历史实售日历表；签前仅标客观参照/训练区，揭示后高亮当前选中切分的左右样本与查询参照格
  function renderHistoryGrid(st, activeTree, activeStep) {
    const leftSet = new Set();
    const rightSet = new Set();
    let recentRefDay = 0;
    let lag7RefDay = 0;

    if (st.revealed && activeStep) {
      for (const r of activeStep.leftRows) leftSet.add(r.dayNo);
      for (const r of activeStep.rightRows) rightSet.add(r.dayNo);
    }
    if (st.revealed && activeTree) {
      recentRefDay = activeTree.queryMeta.recentDayNo;
      lag7RefDay = activeTree.queryMeta.lag7DayNo;
    }

    const dayWord = activeTree ? HORIZON_META[activeTree.horizon].shortDay : "今天";
    const weekNames = ["第一周", "第二周", "第三周", "第四周"];
    const rowsHtml = [0, 1, 2, 3].map(w => {
      const isRefWeek = w === 0;
      const cells = [0, 1, 2, 3, 4, 5, 6].map(p => {
        const idx = w * 7 + p;
        const dayNo = idx + 1;
        const qty = HISTORY[idx];
        const inLeft = leftSet.has(dayNo);
        const inRight = rightSet.has(dayNo);
        const chosenSide = activeStep?.goLeft ? inLeft : inRight;
        const siblingSide = activeStep ? (activeStep.goLeft ? inRight : inLeft) : false;
        const isQueryRef = st.revealed && (dayNo === recentRefDay || dayNo === lag7RefDay);

        let cls = "tl-hcell";
        if (isRefWeek) cls += " is-refweek";
        if (st.revealed && activeStep) {
          if (chosenSide) cls += " is-chosen";
          else if (siblingSide) cls += " is-sibling";
          else if (!isRefWeek) cls += " is-out";
        }
        if (isQueryRef) cls += " is-qref";

        const refBadge = st.revealed
          ? (dayNo === recentRefDay && dayNo === lag7RefDay
              ? "近/同"
              : dayNo === recentRefDay
                ? "近"
                : dayNo === lag7RefDay
                  ? "同"
                  : "")
          : "";
        const refTitle = !isQueryRef
          ? ""
          : dayNo === recentRefDay && dayNo === lag7RefDay
            ? `（猜${dayWord}的最近实售与上周同期参照格）`
            : dayNo === recentRefDay
              ? `（猜${dayWord}的签单前最近实售参照格）`
              : `（猜${dayWord}的上周同期参照格）`;

        return `<td class="${cls}" title="第 ${dayNo} 格（周内位置 ${p}）：实售 ${qty} 瓶${refTitle}">
          <span class="tl-hday">#${dayNo}${refBadge ? `<i>${refBadge}</i>` : ""}</span>
          <b class="tl-hqty">${qty}</b>
        </td>`;
      }).join("");

      return `<tr>
        <th scope="row" class="tl-hweek">
          <span>${weekNames[w]}</span>
          <small>${isRefWeek ? "仅作参照" : "训练 7 行"}</small>
        </th>
        ${cells}
      </tr>`;
    }).join("");

    const legendHtml = st.revealed && activeStep
      ? `<div class="tl-hlegend" aria-hidden="true">
          <span><i class="tl-sw is-chosen"></i>猜${dayWord}走入组（${activeStep.goLeft ? `≤ ${activeStep.threshold}` : `> ${activeStep.threshold}`}，${activeStep.chosenRows.length} 行）</span>
          <span><i class="tl-sw is-sibling"></i>本刀另一组（${activeStep.goLeft ? `> ${activeStep.threshold}` : `≤ ${activeStep.threshold}`}，${activeStep.otherRows.length} 行）</span>
          <span><i class="tl-sw is-ref"></i>#1–7 仅参照 ·「近/同」为猜${dayWord}取值格</span>
        </div>`
      : `<div class="tl-hlegend" aria-hidden="true">
          <span><i class="tl-sw is-ref"></i>#1–7 格：仅作「上周同期」参照</span>
          <span><i class="tl-sw is-train"></i>#8–28 格：<b>21 行训练样本</b></span>
        </div>`;

    return `
      <div class="tl-history-box">
        <div class="tl-box-head">
          <h3>开局前 28 天本地实售账本（单位：瓶）</h3>
          <button type="button" class="tl-text-btn" data-tl-toggle-how aria-expanded="${st.showSampleHow}">
            ${st.showSampleHow ? "收起 21 行样本造法 ▴" : "28 天怎样转成 21 行样本？ ▾"}
          </button>
        </div>
        ${legendHtml}
        <div class="tl-hgrid-wrap">
          <table class="tl-hgrid" aria-label="开局前四周 28 天实售记录，每周按位置 0 到 6 排列">
            <thead>
              <tr>
                <th scope="col"><span class="tl-pos-full">周次 ＼ 位置</span><span class="tl-pos-short" aria-hidden="true">周＼位</span></th>
                ${[0, 1, 2, 3, 4, 5, 6].map(p => `<th scope="col"><span class="tl-pos-full">位置 ${p}</span><span class="tl-pos-short" aria-hidden="true">${p}</span></th>`).join("")}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${st.showSampleHow ? renderSampleConversionExplain() : ""}
      </div>
    `;
  }

  function renderSampleConversionExplain() {
    return `
      <div class="tl-sample-how">
        <p><strong>为什么 28 天只能造出 21 行样本？</strong>每行样本都要拿「那一天的周内位置、模拟签单前最近可见实售（往前 h 格）、上周同期实售（往前 7 格）」三个已知数，去对齐那一天的真实销量。第 1 至 7 格往前数不到第 7 格，所以只能当参照；<strong>第 8 至 28 格共 21 天</strong>每格都能凑齐三项输入与当天答案。</p>
        <div class="tl-sample-examples">
          <div><span>例 · 猜今天的树（h=1）第 1 行样本</span><b>拿第 8 格作答案（8 瓶）：位置 0、前 1 格（#7=15 瓶）、前 7 格（#1=8 瓶）</b></div>
          <div><span>例 · 猜明天的树（h=2）第 3 行样本</span><b>拿第 10 格作答案（9 瓶）：位置 2、前 2 格（#8=8 瓶）、前 7 格（#3=7 瓶）</b></div>
          <div><span>例 · 猜后天的树（h=3）末行样本</span><b>拿第 28 格作答案（15 瓶）：位置 6、前 3 格（#25=9 瓶）、前 7 格（#21=16 瓶）</b></div>
        </div>
      </div>
    `;
  }

  // 首训前：先选两项判断再揭示（严格零剧透：不含 7.75、9、1.75、1 箱或任何切分门槛）
  function renderPreTrain(st) {
    const last7 = HISTORY.slice(-7);
    const sum7 = last7.reduce((a, b) => a + b, 0);

    const featChoices = [
      ["0", "按「周内位置」切分", "按目标格落在每周的位置（0 至 6）分组"],
      ["1", "按「签单前最近实售」切分", "按模拟签单前最后可见那格的实售分组"],
      ["2", "按「上周同期实售」切分", "按目标格往前 7 格的同位置实售分组"]
    ];

    const boxChoices = [
      ["1", "少订，签 1 箱", "6 瓶 · 货款 36 元"],
      ["2", "不变，仍签 2 箱", "12 瓶 · 货款 72 元"],
      ["3", "多订，签 3 箱", "18 瓶 · 货款 108 元"],
      ["0", "不订，签 0 箱", "0 瓶 · 货款 0 元"]
    ];

    return `
      <p class="tl-lead">柜里有 <b>24 瓶</b>，新货<b>后天早上</b>到，一箱 6 瓶，货款 36 元。近七天卖了 ${sum7} 瓶，照平均数要订 <b>2 箱</b>。可每周有几天总卖得更多，今天也像那几天吗？</p>
      <p>回归树会把卖得相近的日子分到一起，用组内平均数做预测。<strong>看完这四周的实售，先猜它会怎么分，再猜订几箱。</strong></p>

      ${renderHistoryGrid(st, null, null)}

      <div class="tl-query-preview" aria-label="今早签单前已知的三组查询输入">
        <div class="tl-qp-title">昨天是第 28 格。今天还没开卖，三次预测分别能用哪些数？</div>
        <div class="tl-qp-cards">
          <div class="tl-qp-item"><b>今天（第 1 天）</b><span>周内位置 0 · 最近实售(#28) 15 瓶 · 上周同期(#22) 8 瓶</span></div>
          <div class="tl-qp-item"><b>明天（第 2 天）</b><span>周内位置 1 · 最近实售(#28) 15 瓶 · 上周同期(#23) 10 瓶</span></div>
          <div class="tl-qp-item"><b>后天（第 3 天 · 到货日）</b><span>周内位置 2 · 最近实售(#28) 15 瓶 · 上周同期(#24) 8 瓶</span></div>
        </div>
      </div>

      <div class="tl-gate-panel">
        <fieldset class="tl-q" data-tl-qbox="feat">
          <legend>① 预测今天，先按哪一列分组？每组至少 3 天，选分组后平方误差总和最小的切法。平手时选排在前面的列。</legend>
          <div class="tl-q-grid is-three">
            ${featChoices.map(([val, title, sub]) => `
              <label class="tl-opt${st.guessFeat === val ? " is-on" : ""}">
                <input type="radio" name="tl-guess-feat" value="${val}" data-tl-guess="guessFeat"${st.guessFeat === val ? " checked" : ""}>
                <span><b>${esc(title)}</b><small>${esc(sub)}</small></span>
              </label>
            `).join("")}
          </div>
        </fieldset>

        <fieldset class="tl-q" data-tl-qbox="boxes">
          <legend>② 最多分 3 次。先卖旧货，后天的缺口按整箱补。你猜树会建议订几箱？</legend>
          <div class="tl-q-grid is-four">
            ${boxChoices.map(([val, title, sub]) => `
              <label class="tl-opt${st.guessBoxes === val ? " is-on" : ""}">
                <input type="radio" name="tl-guess-boxes" value="${val}" data-tl-guess="guessBoxes"${st.guessBoxes === val ? " checked" : ""}>
                <span><b>${esc(title)}</b><small>${esc(sub)}</small></span>
              </label>
            `).join("")}
          </div>
        </fieldset>

        ${st.err ? `<p class="tl-alert" id="tl-gate-err" role="alert" tabindex="-1">${esc(st.err)}</p>` : ""}

        <div class="tl-gate-actions">
          <button type="button" class="tl-primary-btn" data-tl-reveal>开始训练并核对判断</button>
          <span class="tl-gate-hint">只用这 28 天实售训练。你签过的单会原样保留。</span>
        </div>
      </div>
    `;
  }

  // 生成每层「切分为何更好」的白话说明（严格基于样本证据与平方误差，不臆测顾客行为，并明确样本局限）
  function explainWhySplitBetter(step, horizon) {
    const dayWord = HORIZON_META[horizon].shortDay;
    const dropPct = step.sseBefore > 0 ? ((step.sseDrop / step.sseBefore) * 100).toFixed(1) : "0.0";
    const tied = step.perFeature.find(p => p.candidate?.isTiedWithWinner);
    const recentCand = step.perFeature[1]?.candidate;

    if (step.depth === 1) {
      const recentNote = recentCand ? `（本层「签单前最近实售 ≤ ${recentCand.threshold} 瓶」最多仅降 ${recentCand.sseDrop.toFixed(2)}）` : "";
      return `未切分前 21 行把位置 0–4（7–12 瓶）和位置 5–6（14–17 瓶）混算为均值 11.05 瓶，组内平方误差和达 ${step.sseBefore.toFixed(2)}。按「周内位置 ≤ 4」切出右支 6 行（均值 15.5 瓶）与左支 15 行（均值 9.27 瓶），平方误差降 ${step.sseDrop.toFixed(2)}（降幅 ${dropPct}%）至 ${step.sseAfter.toFixed(2)}${recentNote}。${tied ? "「上周同期实售 ≤ 12 瓶」切出的也是同 15 行与 6 行，并列时按表列顺序先取「周内位置 ≤ 4」。" : ""}预测${dayWord}的周内位置是 ${step.queryVal}（≤ 4），走左支进入 15 行组。`;
    }
    if (step.depth === 2) {
      return `在第一刀留下的 15 行（位置 0–4，均值 9.27 瓶，SSE ${step.sseBefore.toFixed(2)}）里，位置 4 的 3 行（#12、#19、#26，实售 12、11、12 瓶，均值 11.67 瓶）高于位置 0–3。第二刀按「周内位置 ≤ 3」把这 3 行分到右支，余下 12 行均值变为 8.67 瓶，组内平方误差再降 ${step.sseDrop.toFixed(2)} 至 ${step.sseAfter.toFixed(2)}。预测${dayWord}的周内位置是 ${step.queryVal}（≤ 3），继续走左支。`;
    }
    if (horizon === 1) {
      return `第三刀在位置 0–3 的 12 行（SSE ${step.sseBefore.toFixed(2)}）里比选：按「周内位置 ≤ 0」只分出 3 个位置 0，误差降 4.00；按「签单前最近实售 ≤ 9 瓶」则把前 1 格实售 > 9 瓶的 4 行（#8、#15、#22 三个位置 0 外加 #24 位置 2，实售 8、7、8、8 瓶，均值 7.75 瓶）分到右支，误差降 ${step.sseDrop.toFixed(2)} 居首。猜今天时最近可见实售为 #28 的 15 瓶（> 9），走右支得 7.75 瓶。局限：这只是这 21 行样本内的历史相关性（末端仅 4 行样本），28 天实售账没有顾客个体或未满足需求记录，推不出少买的原因，换月或换店未必成立。`;
    }
    const rDropTxt = recentCand ? `最多降 ${recentCand.sseDrop.toFixed(2)}` : "无法有效切分";
    return `预测${dayWord}（h=${horizon}）时，站在今早还看不见今明实售，训练样本的「签单前最近实售」只能取目标格往前 ${horizon} 格（本层该列${rDropTxt}）；而「周内位置 ≤ 0」降误差 ${step.sseDrop.toFixed(2)}${tied ? `（与「${FEAT_META[tied.j].name} ≤ ${tied.candidate.threshold}${FEAT_META[tied.j].unit}」并列 ${step.sseDrop.toFixed(2)}，按表列顺序先取周内位置）` : ""}，把位置 0 的 3 行（均值 7.67 瓶）分左支、位置 1–3 的 9 行（合计 81 瓶，均值 9 瓶）分右支。${dayWord}的周内位置是 ${step.queryVal}（> 0），走右支得 9 瓶（同样仅代表这三周同位置样本均值）。`;
  }

  // 渲染逐层可点树枝与样本占比分流条
  function renderTreeDiagram(st, tree) {
    const steps = tree.steps;
    const dayWord = HORIZON_META[tree.horizon].shortDay;
    const selDepth = Math.min(st.selectedDepth, steps.length || 1);

    const rootHtml = `
      <div class="tl-root-bar">
        <div class="tl-root-main">
          <span class="tl-node-tag">起点 · 未切分根组</span>
          <strong>21 行历史样本（第 8–28 格）</strong>
        </div>
        <div class="tl-root-stat">
          <span>合计 ${tree.rootSum} 瓶 · 根均值 <b>${fmtExactOrDec(tree.rootSum, tree.rootCount)} 瓶</b></span>
          <small>组内平方误差 SSE ${tree.rootSSE.toFixed(2)}</small>
        </div>
      </div>
    `;

    const layersHtml = steps.map((step, idx) => {
      const isLast = idx === steps.length - 1;
      const isSelectedLayer = step.depth === selDepth;
      const leftPct = ((step.leftCount / 21) * 100).toFixed(1);
      const rightPct = ((step.rightCount / 21) * 100).toFixed(1);

      const leftActivePath = step.goLeft;
      const rightActivePath = !step.goLeft;
      const leftIsFinalLeaf = isLast && leftActivePath;
      const rightIsFinalLeaf = isLast && rightActivePath;

      const leftInspected = isSelectedLayer && (st.selectedSide === "left" || (st.selectedSide === "active" && leftActivePath));
      const rightInspected = isSelectedLayer && (st.selectedSide === "right" || (st.selectedSide === "active" && rightActivePath));

      const prevStep = idx > 0 ? steps[idx - 1] : null;
      const fromX = !prevStep ? 50 : (prevStep.goLeft ? 25 : 75);
      const stemPath = fromX === 50
        ? "M 50 0 V 16"
        : `M ${fromX} 0 V 8 H 50 V 16`;

      return `
        <div class="tl-layer${isSelectedLayer ? " is-layer-sel" : ""}" data-layer="${step.depth}">
          <svg class="tl-step-link" viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
            <path d="${stemPath}" fill="none" stroke="var(--teal)" stroke-width="2" vector-effect="non-scaling-stroke"/>
          </svg>
          <button type="button" class="tl-split-pill${isSelectedLayer ? " is-on" : ""}" data-tl-step="${step.depth}" data-tl-side="active" aria-pressed="${isSelectedLayer}">
            <span class="tl-split-no">第 ${step.depth} 次切分</span>
            <strong class="tl-split-cond">按「${esc(step.featName)}」在 ${step.threshold}${esc(step.featUnit)}处切开</strong>
            <span class="tl-split-query">猜${dayWord}：${esc(step.featShort)} ＝ <b>${step.queryVal}${esc(step.featUnit)}</b> → ${step.goLeft ? "左支 (≤)" : "右支 (>)"}</span>
            <span class="tl-split-sse">误差 −${step.sseDrop.toFixed(2)}</span>
          </button>

          <div class="tl-fork-arms" aria-hidden="true">
            <span class="tl-arm tl-arm-l${leftActivePath ? " is-go" : ""}"></span>
            <span class="tl-arm tl-arm-r${rightActivePath ? " is-go" : ""}"></span>
          </div>

          <div class="tl-branches" role="group" aria-label="第 ${step.depth} 次切分的左右两组分支">
            <button type="button"
              class="tl-branch${leftActivePath ? " is-path" : " is-stop"}${leftIsFinalLeaf ? " is-leaf" : ""}${leftInspected ? " is-inspected" : ""}"
              data-tl-step="${step.depth}" data-tl-side="left"
              aria-pressed="${leftInspected}">
              <div class="tl-br-top">
                <span class="tl-br-rule">左支 · ${esc(step.featShort)} ≤ ${step.threshold}${esc(step.featUnit)}</span>
                <span class="tl-br-badge ${leftActivePath ? "is-go" : "is-idle"}">${leftIsFinalLeaf ? `★ 猜${dayWord}落入此叶` : leftActivePath ? `↓ 猜${dayWord}走这边` : "停在此叶"}</span>
              </div>
              <div class="tl-br-main">
                <strong class="tl-br-mean">${fmtExactOrDec(step.leftSum, step.leftCount)}<small> 瓶</small></strong>
                <span class="tl-br-count">${step.leftCount} 行样本（${step.leftSum} ÷ ${step.leftCount}）</span>
              </div>
              <div class="tl-br-meter" aria-hidden="true"><i style="width:${leftPct}%"></i></div>
              <div class="tl-br-days">历史格：${step.leftRows.map(r => "#" + r.dayNo).join("、")}</div>
            </button>

            <button type="button"
              class="tl-branch${rightActivePath ? " is-path" : " is-stop"}${rightIsFinalLeaf ? " is-leaf" : ""}${rightInspected ? " is-inspected" : ""}"
              data-tl-step="${step.depth}" data-tl-side="right"
              aria-pressed="${rightInspected}">
              <div class="tl-br-top">
                <span class="tl-br-rule">右支 · ${esc(step.featShort)} &gt; ${step.threshold}${esc(step.featUnit)}</span>
                <span class="tl-br-badge ${rightActivePath ? "is-go" : "is-idle"}">${rightIsFinalLeaf ? `★ 猜${dayWord}落入此叶` : rightActivePath ? `↓ 猜${dayWord}走这边` : "停在此叶"}</span>
              </div>
              <div class="tl-br-main">
                <strong class="tl-br-mean">${fmtExactOrDec(step.rightSum, step.rightCount)}<small> 瓶</small></strong>
                <span class="tl-br-count">${step.rightCount} 行样本（${step.rightSum} ÷ ${step.rightCount}）</span>
              </div>
              <div class="tl-br-meter" aria-hidden="true"><i style="width:${rightPct}%"></i></div>
              <div class="tl-br-days">历史格：${step.rightRows.map(r => "#" + r.dayNo).join("、")}</div>
            </button>
          </div>
        </div>
      `;
    }).join("");

    const hMeta = HORIZON_META[tree.horizon];
    const lastStep = steps[steps.length - 1];
    const leafFromX = !lastStep ? 50 : (lastStep.goLeft ? 25 : 75);
    const leafLinkSvg = `<svg class="tl-step-link" viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true">
      <path d="M ${leafFromX} 0 V 14" fill="none" stroke="var(--teal-ink)" stroke-width="2" vector-effect="non-scaling-stroke"/>
    </svg>`;
    const leafBanner = `
      ${leafLinkSvg}
      <div class="tl-leaf-verdict" role="status" aria-live="polite">
        <div class="tl-lv-left">
          <span class="tl-lv-k">${esc(hMeta.dayLabel)} · 最多切 ${tree.maxDepth} 次后的叶节点预测</span>
          <strong class="tl-lv-val">${fmtExactOrDec(tree.leafSum, tree.leafCount)} 瓶</strong>
        </div>
        <div class="tl-lv-right">
          <span>末端样本：<b>${tree.leafRows.map(r => `#${r.dayNo}(${r.y}瓶)`).join("、")}</b></span>
          <small>叶均值算式：${fmtFracHint(tree.leafSum, tree.leafCount)} ＝ ${fmtExactOrDec(tree.leafSum, tree.leafCount)} 瓶</small>
        </div>
      </div>
    `;

    return `<div class="tl-tree-stage">${rootHtml}${layersHtml}${leafBanner}</div>`;
  }

  // 渲染当前选中切分层的透视面板：三特征候选对比 + 左右样本明细溯源
  function renderSplitInspector(st, tree, step) {
    if (!step) return "";
    const dayWord = HORIZON_META[tree.horizon].shortDay;
    const whyText = explainWhySplitBetter(step, tree.horizon);
    const maxDrop = Math.max(1, step.sseBefore);

    const featCompareRows = step.perFeature.map(({ j, candidate }) => {
      const meta = FEAT_META[j];
      if (!candidate) {
        return `<div class="tl-fc-row is-none">
          <div class="tl-fc-name"><b>${esc(meta.name)}</b><span>无法切出每边 ≥ 3 行</span></div>
          <div class="tl-fc-bar-wrap"><div class="tl-fc-track"></div></div>
          <div class="tl-fc-val">不切</div>
        </div>`;
      }
      const pct = Math.min(100, (candidate.sseDrop / maxDrop) * 100).toFixed(1);
      const statusTxt = candidate.isWinner
        ? "★ 本刀选用"
        : candidate.isTiedWithWinner
          ? "并列（按列序排后）"
          : "降幅较小";
      return `<div class="tl-fc-row${candidate.isWinner ? " is-win" : ""}">
        <div class="tl-fc-name">
          <b>${esc(meta.name)} ≤ ${candidate.threshold}${esc(meta.unit)}</b>
          <span>左 ${candidate.leftCount} 行(${fmtExactOrDec(candidate.leftSum, candidate.leftCount)}) / 右 ${candidate.rightCount} 行(${fmtExactOrDec(candidate.rightSum, candidate.rightCount)})</span>
        </div>
        <div class="tl-fc-bar-wrap" aria-hidden="true">
          <div class="tl-fc-track"><i style="width:${pct}%"></i></div>
        </div>
        <div class="tl-fc-val">
          <b>−${candidate.sseDrop.toFixed(2)}</b>
          <small>${statusTxt}</small>
        </div>
      </div>`;
    }).join("");

    const focusLeft = st.selectedSide === "left" || (st.selectedSide === "active" && step.goLeft);

    const renderGroupDetail = (isLeft, rows, sum, count) => {
      const isChosen = step.goLeft === isLeft;
      const isFocused = focusLeft === isLeft;
      const cond = isLeft
        ? `${step.featName} ≤ ${step.threshold}${step.featUnit}`
        : `${step.featName} > ${step.threshold}${step.featUnit}`;
      const chips = rows.map(r =>
        `<span class="tl-row-item" title="第 ${r.dayNo} 格：位置 ${r.x[0]}，前 ${tree.horizon} 格=${r.x[1]} 瓶，前 7 格=${r.x[2]} 瓶 → 实售 ${r.y} 瓶">` +
        `<b>#${r.dayNo}</b>(${ step.j === 0 ? "位" + r.x[0] : step.j === 1 ? "近" + r.x[1] : "同" + r.x[2] }→<b>${r.y}瓶</b>)</span>`
      ).join("");
      return `
        <div class="tl-sample-col${isChosen ? " is-chosen" : ""}${isFocused ? " is-focused" : ""}">
          <div class="tl-sc-head">
            <strong>${isLeft ? "左组" : "右组"} · ${esc(cond)}</strong>
            <span class="${isChosen ? "pos" : ""}">${isChosen ? `猜${dayWord}查询(${step.queryVal})走入` : `猜${dayWord}未走`}</span>
          </div>
          <div class="tl-sc-math">${count} 行实售合计 <b>${sum} 瓶</b> ÷ ${count} ＝ <strong>${fmtExactOrDec(sum, count)} 瓶</strong></div>
          <div class="tl-sc-list">${chips}</div>
        </div>
      `;
    };

    return `
      <div class="tl-inspector" aria-live="polite">
        <div class="tl-ins-head">
          <h4>第 ${step.depth} 次切分核查 · 为什么选「${esc(step.featName)} ≤ ${step.threshold}${esc(step.featUnit)}」？</h4>
          <span>切前 ${step.parentCount} 行 SSE ${step.sseBefore.toFixed(2)} → 切后 ${step.sseAfter.toFixed(2)}</span>
        </div>
        <p class="tl-ins-why">${esc(whyText)}</p>

        <div class="tl-fc-box" aria-label="本层三个候选字段的最佳切法误差降幅比较">
          <div class="tl-fc-caption">本层三列最佳切点的平方误差下降量对比（条越长，分组后组内越整齐）：</div>
          ${featCompareRows}
        </div>

        <div class="tl-sample-split">
          ${renderGroupDetail(true, step.leftRows, step.leftSum, step.leftCount)}
          ${renderGroupDetail(false, step.rightRows, step.rightSum, step.rightCount)}
        </div>
      </div>
    `;
  }

  // 渲染本章「先过期先售 + 按缺口补整箱法」订货变化对照台
  function renderOrderBridge(st, suite) {
    const { treeOrder, mean7, mean7Order, unsplitOrder } = suite;
    const [f1, f2, f3] = treeOrder.forecasts;
    const scaleMax = 18; // 3 整箱（18 瓶）同轴标尺
    const pct = v => Math.max(0, Math.min(100, (v / scaleMax) * 100)).toFixed(2);

    const renderScaleRow = (title, tag, plan, isTree) => {
      const availW = pct(plan.available);
      const gapW = pct(plan.gap);
      const crates = Array.from({ length: plan.boxes }, (_, idx) => {
        const left = Math.min(100, ((plan.available + idx * CFG.box) / scaleMax) * 100);
        const w = Math.max(0, Math.min((CFG.box / scaleMax) * 100, 100 - left));
        return `<i class="tl-crate${isTree ? " is-tree" : " is-base"}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%"></i>`;
      }).join("");

      return `
        <div class="tl-ord-row${isTree ? " is-tree" : ""}">
          <div class="tl-ord-meta">
            <div>
              <strong>${esc(title)}</strong>
              <span class="tl-ord-sub">${esc(tag)}</span>
            </div>
            <div class="tl-ord-result">
              <b>签 ${plan.boxes} 箱</b>
              <span>${plan.orderBottles} 瓶 · ${plan.orderYuan} 元</span>
            </div>
          </div>
          <div class="tl-ord-track" aria-hidden="true">
            <i class="tl-tick" style="left:33.33%"></i>
            <i class="tl-tick" style="left:66.67%"></i>
            <span class="tl-bar-avail" style="width:${availW}%"></span>
            <span class="tl-bar-gap" style="left:${availW}%;width:${gapW}%"></span>
            ${crates}
            <i class="tl-need-line" style="left:${pct(plan.arrivalNeed)}%"></i>
          </div>
          <div class="tl-ord-nums">
            <span>今明耗 ${fmtNum(plan.day1Used + plan.day2Used)} 瓶${plan.expiredBeforeArrival > 0 ? ` · <em class="neg">到期下架 ${fmtNum(plan.expiredBeforeArrival)} 瓶</em>` : ""}</span>
            <span>到货晨余 <b>${fmtNum(plan.available)}</b> 瓶</span>
            <span>后天估 <b>${fmtNum(plan.arrivalNeed)}</b> → 缺口 <b class="${plan.gap > 0 ? "neg" : ""}">${fmtNum(plan.gap)} 瓶</b></span>
          </div>
        </div>
      `;
    };

    const diffBoxes = treeOrder.boxes - mean7Order.boxes;
    const diffSummary = diffBoxes < 0
      ? `分组剥离周末高峰后，今、明、后预测从每天 ${fmtNum(mean7)} 瓶变为 ${fmtNum(f1)}、${fmtNum(f2)}、${fmtNum(f3)} 瓶：第 3 天开卖前旧货余量从 ${fmtNum(mean7Order.available)} 瓶升至 ${fmtNum(treeOrder.available)} 瓶，到货日缺口从 ${fmtNum(mean7Order.gap)} 瓶缩至 ${fmtNum(treeOrder.gap)} 瓶（≤ 1 箱 6 瓶），按缺口向上补整箱少订 ${Math.abs(diffBoxes)} 箱（省下当前应付 ${Math.abs(diffBoxes) * 36} 元）。`
      : `期初 24 瓶旧货只够卖头两天，第 2 天打烊后剩余 ${fmtNum(treeOrder.expiredBeforeArrival)} 瓶到期下架，第 3 天开卖前可用旧货归零；回归树预测后天需 ${fmtNum(f3)} 瓶（缺口 ${fmtNum(treeOrder.gap)} 瓶 > 6 瓶），按整箱补货也须改签 2 箱（与章末效期变式一致）。`;

    return `
      <div class="tl-order-box" aria-label="按本章先过期先售与缺口补整箱法核算首单变化">
        <div class="tl-ord-head">
          <div>
            <h3>换成这棵树，首单订几箱？</h3>
            <span class="tl-ord-caption">现货 24 瓶 · 交期 2 天（第 3 天早到） · 每箱 6 瓶（36 元） · 先到期先卖，缺口 ÷ 6 向上取整</span>
          </div>
          <div class="tl-life-switch" role="group" aria-label="期初旧货剩余可售天数（先过期先售检验）">
            <button type="button" class="tl-chip${st.stockLife === 5 ? " is-on" : ""}" data-tl-life="5" aria-pressed="${st.stockLife === 5}">原题旧货可售 5 天</button>
            <button type="button" class="tl-chip${st.stockLife === 2 ? " is-on" : ""}" data-tl-life="2" aria-pressed="${st.stockLife === 2}">章末变式：旧货仅剩 2 天</button>
          </div>
        </div>

        <div class="tl-ord-legend" aria-hidden="true">
          <span><i class="tl-sw is-avail"></i>第 3 天开卖前可用旧货</span>
          <span><i class="tl-sw is-gap"></i>到货日预计缺口</span>
          <span><i class="tl-sw is-crate"></i>向上补足的整箱（每格 6 瓶，标尺 0–18 瓶）</span>
        </div>

        ${renderScaleRow(
          `七日实售均值（A 组基准）`,
          `今 / 明 / 后均估 ${fmtNum(mean7)} 瓶（78÷7） · 不切分 21 行根均值(${fmtNum(suite.mean21)}瓶)同样签 ${unsplitOrder.boxes} 箱`,
          mean7Order,
          false
        )}
        ${renderScaleRow(
          `当前回归树（最多切 ${st.maxDepth} 次 · B 组规则）`,
          `今 ${fmtExactOrDec(suite.trees[1].leafSum, suite.trees[1].leafCount)} / 明 ${fmtExactOrDec(suite.trees[2].leafSum, suite.trees[2].leafCount)} / 后 ${fmtExactOrDec(suite.trees[3].leafSum, suite.trees[3].leafCount)} 瓶`,
          treeOrder,
          true
        )}

        <p class="tl-ord-verdict" role="status">${esc(diffSummary)}</p>
      </div>
    `;
  }

  // 揭示后总视图
  function renderRevealed(st) {
    const suite = computeSuite(st.maxDepth, st.stockLife);
    const defaultSuite = computeSuite(3, 5); // 初判针对原书默认 3 层、5 天效期核对
    const activeTree = suite.trees[st.horizon];
    const dayWord = HORIZON_META[st.horizon].shortDay;
    const selDepth = Math.min(st.selectedDepth, activeTree.steps.length || 1);
    const activeStep = activeTree.steps.find(s => s.depth === selDepth) || activeTree.steps[activeTree.steps.length - 1] || null;

    const okFeat = st.guessFeat === "0";
    const tiedFeat = st.guessFeat === "2";
    const okBoxes = st.guessBoxes === String(defaultSuite.treeOrder.boxes);

    const curD1Recent = activeTree.steps[0]?.perFeature?.[1]?.candidate;
    const d1RecentDrops = [1, 2, 3].map(h => {
      const c = suite.trees[h].steps[0]?.perFeature?.[1]?.candidate;
      return c ? c.sseDrop.toFixed(2) : "—";
    });
    const curRecentTxt = curD1Recent
      ? `「签单前最近实售 ≤ ${curD1Recent.threshold} 瓶」平方误差最多降 ${curD1Recent.sseDrop.toFixed(2)}`
      : "「签单前最近实售」未能切分";

    const featFeedback = okFeat
      ? `① 第一刀字段判断吻合（初判猜今天，当前查看猜${dayWord}）：三棵树首层均为「周内位置 ≤ 4」胜出，把位置 5–6 的 6 行（均值 15.5 瓶）与位置 0–4 的 15 行（均值 9.27 瓶）分开，平方误差直降 166.52。`
      : tiedFeat
        ? `① 你初判选了「上周同期实售」（当前查看猜${dayWord}）：三棵树首层里「上周同期 ≤ 12 瓶」与「周内位置 ≤ 4」切出了完全相同的 15 行与 6 行（误差同降 166.52）；程序按表列顺序（周内位置 → 最近实售 → 上周同期）取先遇到的「周内位置 ≤ 4」。`
        : `① 第一刀核对（初判针对猜今天；当前查看「猜${dayWord}」首层）：在猜${dayWord}树首层，按${curRecentTxt}（今、明、后三棵树该列首层最大降幅分别为 ${d1RecentDrops.join("、")}）；而按「周内位置 ≤ 4」误差直降 166.52，因此第一刀选「周内位置 ≤ 4」。`;

    const boxFeedback = okBoxes
      ? "② 首单箱数判断吻合：默认 3 次切分估出今、明、后 7.75、9、9 瓶，第 3 天旧货余 7.25 瓶、仅缺 1.75 瓶，按缺口补整箱从七日均值的 2 箱降为 1 箱（36 元）。"
      : `② 首单箱数核对：你初判选了 ${st.guessBoxes} 箱。默认 3 次切分估出今、明、后 7.75、9、9 瓶，前两天共耗 16.75 瓶，第 3 天还余 7.25 瓶旧货，缺口仅 1.75 瓶（除以 6 向上取整），实际签 1 箱（36 元）。`;

    const isDefaultConfig = st.maxDepth === 3 && st.horizon === 1 && st.stockLife === 5 && selDepth === activeTree.steps.length;

    return `
      <div class="tl-feedback${okFeat && okBoxes ? " is-ok" : " is-note"}" role="status">
        <div class="tl-fb-top">
          <strong>${okFeat && okBoxes ? "两项初判全部吻合" : "已按本地 28 天实售完成建树与初判核对"}</strong>
          <div class="tl-fb-actions">
            <button type="button" class="tl-text-btn" data-tl-rejudge>修改初判</button>
            ${!isDefaultConfig ? `<button type="button" class="tl-text-btn" data-tl-reset>还原默认（3 次 · 猜今天）</button>` : ""}
          </div>
        </div>
        <ul>
          <li>${esc(featFeedback)}</li>
          <li>${esc(boxFeedback)}</li>
        </ul>
      </div>

      <div class="tl-toolbar" aria-label="调整最大分组次数与预测目标日">
        <div class="tl-ctrl-group">
          <span class="tl-ctrl-label">最大分组次数（树深度）</span>
          <div class="tl-seg" role="group" aria-label="最大分组次数">
            ${[1, 2, 3].map(d => `
              <button type="button" class="tl-seg-btn${st.maxDepth === d ? " is-on" : ""}" data-tl-depth="${d}" aria-pressed="${st.maxDepth === d}">
                <b>最多 ${d} 次</b>
                <small>${d === 3 ? "原书默认" : `${d} 层分组`}</small>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="tl-ctrl-group">
          <span class="tl-ctrl-label">查看哪一天的预测树（点选切换）</span>
          <div class="tl-seg" role="group" aria-label="选择预测今、明或后天">
            ${[1, 2, 3].map(h => {
              const t = suite.trees[h];
              const meta = HORIZON_META[h];
              const valStr = fmtExactOrDec(t.leafSum, t.leafCount);
              return `
                <button type="button" class="tl-seg-btn${st.horizon === h ? " is-on" : ""}" data-tl-horizon="${h}" aria-pressed="${st.horizon === h}">
                  <b>${esc(meta.label)}</b>
                  <small>预测 ${valStr} 瓶</small>
                </button>
              `;
            }).join("")}
          </div>
        </div>
      </div>

      <div class="tl-query-bar">
        <span>当前查询（<strong>猜${dayWord} · ${esc(HORIZON_META[st.horizon].dayLabel)}</strong>，顺延 #${activeTree.queryMeta.targetDayNo} 格）：</span>
        <span>${dayWord}周内位置 <b>${activeTree.query[0]}</b></span>
        <span>· 签单前最近实售(#${activeTree.queryMeta.recentDayNo}) <b>${activeTree.query[1]} 瓶</b></span>
        <span>· ${dayWord}对应上周同期(#${activeTree.queryMeta.lag7DayNo}) <b>${activeTree.query[2]} 瓶</b></span>
      </div>

      <div class="tl-workbench${st.scheme === "b" ? " is-scheme-b" : ""}">
        <div class="tl-wb-tree">
          ${renderTreeDiagram(st, activeTree)}
        </div>
        <div class="tl-wb-detail">
          ${renderSplitInspector(st, activeTree, activeStep)}
        </div>
      </div>

      ${renderHistoryGrid(st, activeTree, activeStep)}
      ${renderOrderBridge(st, suite)}
    `;
  }

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch14") return;
    if (article.querySelector("#tree-lab") || !HISTORY.length) return;

    const head = article.querySelector(".chapter-head");
    const firstPara = head?.nextElementSibling;
    if (!head || !firstPara) return;

    const st = ensureState(lessonState || {});

    const h2 = document.createElement("h2");
    h2.id = "tree-lab-heading";
    h2.textContent = "亲手训练一棵树";

    const section = document.createElement("section");
    section.id = "tree-lab";
    section.className = "tl-lab";
    section.setAttribute("aria-labelledby", "tree-lab-heading");

    firstPara.before(h2, section);

    function paint(focusSelector) {
      section.innerHTML = st.revealed ? renderRevealed(st) : renderPreTrain(st);
      if (focusSelector) {
        const target = section.querySelector(focusSelector);
        if (target) {
          target.focus({ preventScroll: true });
          const scrollBox = article.closest("#read-scroll");
          if (scrollBox) {
            const tr = target.getBoundingClientRect();
            const sr = scrollBox.getBoundingClientRect();
            if (tr.top < sr.top + 12 || tr.bottom > sr.bottom - 12) {
              target.scrollIntoView({ block: "nearest", behavior: "instant" });
            }
          }
        }
      }
    }

    section.addEventListener("change", e => {
      const input = e.target.closest("[data-tl-guess]");
      if (!input) return;
      const field = input.dataset.tlGuess;
      st[field] = input.value;
      if (st.err && st.guessFeat && st.guessBoxes) {
        st.err = "";
      }
      paint(`input[data-tl-guess="${field}"][value="${input.value}"]`);
    });

    section.addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.hasAttribute("data-tl-toggle-how")) {
        st.showSampleHow = !st.showSampleHow;
        paint("[data-tl-toggle-how]");
        return;
      }

      if (btn.hasAttribute("data-tl-reveal")) {
        if (!st.guessFeat || !st.guessBoxes) {
          const missing = !st.guessFeat && !st.guessBoxes
            ? "请先完成判断 ① 和判断 ②，再开始训练并核对。"
            : !st.guessFeat
              ? "还差判断 ①：请先猜第一刀会按哪一列切分。"
              : "还差判断 ②：请先猜回归树按缺口补整箱会签几箱。";
          st.err = missing;
          paint("#tl-gate-err");
          return;
        }
        st.err = "";
        st.revealed = true;
        st.selectedDepth = st.maxDepth;
        st.selectedSide = "active";
        paint(".tl-feedback [data-tl-rejudge]");
        return;
      }

      if (btn.hasAttribute("data-tl-rejudge")) {
        st.revealed = false;
        st.err = "";
        paint('input[name="tl-guess-feat"]:checked, input[name="tl-guess-feat"]');
        return;
      }

      if (btn.hasAttribute("data-tl-reset")) {
        st.maxDepth = 3;
        st.horizon = 1;
        st.selectedDepth = 3;
        st.selectedSide = "active";
        st.stockLife = 5;
        paint('[data-tl-depth="3"]');
        return;
      }

      if (btn.dataset.tlDepth) {
        const d = Number(btn.dataset.tlDepth);
        if (![1, 2, 3].includes(d)) return;
        st.maxDepth = d;
        st.selectedDepth = d;
        st.selectedSide = "active";
        paint(`[data-tl-depth="${d}"]`);
        return;
      }

      if (btn.dataset.tlHorizon) {
        const h = Number(btn.dataset.tlHorizon);
        if (![1, 2, 3].includes(h)) return;
        st.horizon = h;
        st.selectedDepth = st.maxDepth;
        st.selectedSide = "active";
        paint(`[data-tl-horizon="${h}"]`);
        return;
      }

      if (btn.dataset.tlStep) {
        const d = Number(btn.dataset.tlStep);
        const side = btn.dataset.tlSide || "active";
        st.selectedDepth = d;
        st.selectedSide = side;
        paint(`[data-tl-step="${d}"][data-tl-side="${side}"]`);
        return;
      }

      if (btn.dataset.tlLife) {
        const life = Number(btn.dataset.tlLife);
        if (![2, 5].includes(life)) return;
        st.stockLife = life;
        paint(`[data-tl-life="${life}"]`);
      }
    });

    paint();
  }

  window.BookTreeLab = {
    mount,
    _computeSuite: computeSuite,
    _setScheme(article, mode) {
      if (!memoryState) return;
      memoryState.scheme = mode === "b" ? "b" : "a";
      const sec = article?.querySelector("#tree-lab");
      if (sec) sec.innerHTML = memoryState.revealed ? renderRevealed(memoryState) : renderPreTrain(memoryState);
    }
  };
})(/*TREE_LAB_DATA*/);
