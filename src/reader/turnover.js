;(function () {
  "use strict";

  const RAW = /*TURNOVER_DATA*/;

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  }

  function frac(n, d = 1) {
    if (d === 0) throw new Error("Division by zero");
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d);
    return { n: n / g, d: d / g };
  }

  function fracAdd(a, b) {
    return frac(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  function fracMul(a, b) {
    return frac(a.n * b.n, a.d * b.d);
  }

  function fracStr(f) {
    return f.d === 1 ? String(f.n) : `${f.n}/${f.d}`;
  }

  function fracVal(f) {
    return f.n / f.d;
  }

  function fmtInt(n) {
    return Math.round(n).toLocaleString("en-US");
  }

  function fmtDec(n, maxDigits = 4) {
    if (n === null || n === undefined || Number.isNaN(n)) return "—";
    if (Number.isInteger(n)) return String(n);
    const s = n.toFixed(maxDigits).replace(/\.?0+$/, "");
    return s === "-0" ? "0" : s;
  }

  function fmtDays4(n) {
    if (n === null || n === undefined) return "不可识别";
    return Number.isInteger(n) ? String(n) : n.toFixed(4);
  }

  function fmtPct(f) {
    return (fracVal(f) * 100).toFixed(2) + "%";
  }

  function dayDiff(aIso, bIso) {
    const [ay, am, ad] = aIso.split("-").map(Number);
    const [by, bm, bd] = bIso.split("-").map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
  }

  function fmtShortDate(iso) {
    const [, m, d] = iso.split("-").map(Number);
    return `${m}月${d}日`;
  }

  function parseDecimal(raw, min, max) {
    const cleaned = String(raw ?? "").trim()
      .replace(/[\s,，天日]/g, "")
      .replace(/[。．]/g, ".");
    if (!cleaned) return { ok: false, err: "请输入数值，不能为空。" };
    if (/^-/.test(cleaned)) return { ok: false, err: `不能为负数，请填写 ${min} 至 ${max} 之间的数。` };
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      return { ok: false, err: "请填写非负数字（最多两位小数），不带公式或多余符号。" };
    }
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val < min || val > max) {
      return { ok: false, err: `超出可核算范围（${min} 至 ${max} 天），请重新输入。` };
    }
    return { ok: true, val };
  }

  function parseIntRange(raw, min, max) {
    const cleaned = String(raw ?? "").trim().replace(/[\s,，天日]/g, "");
    if (!cleaned) return { ok: false, err: "请输入观察上限天数（整数）。" };
    if (/^-/.test(cleaned)) return { ok: false, err: `不能为负数，请填写 ${min} 至 ${max} 的整数。` };
    if (!/^\d+$/.test(cleaned)) {
      return { ok: false, err: "观察上限须填写整数天数（如 15、20、25、30 或 35）。" };
    }
    const val = Number(cleaned);
    if (!Number.isSafeInteger(val) || val < min || val > max) {
      return { ok: false, err: `观察上限超出范围（${min} 至 ${max} 天），请重新输入。` };
    }
    return { ok: true, val };
  }

  // 与 book/appraisal/__main__.py 同口径：按记录日排序、同车首登去重、取五月新入库批次、截至 5 月 31 日成交
  function buildCohort() {
    const start = RAW.start; // 2026-05-01
    const end = RAW.end;     // 2026-05-31
    const sorted = RAW.cars.slice().sort((a, b) => a.date.localeCompare(b.date));
    const cars = {};
    const copies = [];
    for (const row of sorted) {
      if (row.date > end) continue;
      if (cars[row.id]) {
        copies.push({ id: row.id, date: row.date, list: row.list });
        continue;
      }
      cars[row.id] = Object.assign({}, row);
    }
    const sales = {};
    for (const row of RAW.sales) {
      if (row.date > end) continue;
      sales[row.id] = { date: row.date, price: row.price };
    }

    const excludedApril = Object.values(cars)
      .filter(c => c.date < start && sales[c.id] && sales[c.id].date >= start)
      .map(c => c.id);

    const list = Object.values(cars)
      .filter(c => c.date >= start)
      .map(c => {
        const s = sales[c.id] || null;
        const stopDate = s ? s.date : end;
        const days = dayDiff(c.date, stopDate);
        const dup = copies.find(x => x.id === c.id) || null;
        return {
          id: c.id,
          inDate: c.date,
          grade: c.grade,
          km: c.km,
          list: c.list,
          cost: c.cost,
          sold: Boolean(s),
          saleDate: s ? s.date : null,
          salePrice: s ? s.price : null,
          days,
          unsoldPrincipal: s ? 0 : c.cost,
          duplicate: dup
        };
      });

    // 按观察天数升序、同天已售在前未售在后排列，纵切即见各日风险集阶梯
    const ordered = list.slice().sort((a, b) =>
      (a.days - b.days) || (Number(b.sold) - Number(a.sold)) || a.id.localeCompare(b.id)
    );
    const byId = {};
    for (const item of list) byId[item.id] = item;

    const soldList = list.filter(x => x.sold);
    const unsoldList = list.filter(x => !x.sold);
    const totalPaid = list.reduce((s, x) => s + x.cost, 0);
    const soldPaid = soldList.reduce((s, x) => s + x.cost, 0);
    const unsoldPrincipal = unsoldList.reduce((s, x) => s + x.cost, 0);
    const totalReceived = soldList.reduce((s, x) => s + x.salePrice, 0);
    const netCashOutflow = totalPaid - totalReceived;
    const soldMargin = totalReceived - soldPaid;
    const soldDaysSum = soldList.reduce((s, x) => s + x.days, 0);
    const unsoldDaysSum = unsoldList.reduce((s, x) => s + x.days, 0);
    const soldMean = soldList.length ? frac(soldDaysSum, soldList.length) : null;
    const allObsMean = list.length ? frac(soldDaysSum + unsoldDaysSum, list.length) : null;
    const maxObserved = Math.max(...list.map(x => x.days));

    return {
      start,
      end,
      list,
      ordered,
      byId,
      soldList,
      unsoldList,
      excludedApril,
      totalPaid,
      soldPaid,
      unsoldPrincipal,
      totalReceived,
      netCashOutflow,
      soldMargin,
      soldDaysSum,
      unsoldDaysSum,
      soldMean,
      allObsMean,
      maxObserved
    };
  }

  function computeCurve(cohort, horizon, dropT8Early) {
    const times = Array.from(new Set(cohort.list.map(x => x.days))).sort((a, b) => a - b);
    let riskCars = cohort.ordered.map(x => x.id);
    let prob = frac(1, 1);
    let prev = 0;
    let area = frac(0, 1);
    const steps = [];
    const segments = [];

    for (const t of times) {
      const group = cohort.list.filter(x => x.days === t);
      const soldIds = group.filter(x => x.sold).map(x => x.id).sort();
      const cenIds = group.filter(x => !x.sold).map(x => x.id).sort();

      // 反例模式：在第 5 天先将 T8 提前移出分母，随后天仍按真实剩余风险集计算（与教材反例一致）
      const denomIds = (dropT8Early && t === 5)
        ? riskCars.filter(id => id !== "T8")
        : riskCars.slice();
      const denom = denomIds.length;
      const events = soldIds.length;
      const censored = cenIds.length;

      const segStart = Math.min(prev, horizon);
      const segEnd = Math.min(t, horizon);
      if (segEnd > segStart) {
        const width = segEnd - segStart;
        const segArea = fracMul(frac(width, 1), prob);
        area = fracAdd(area, segArea);
        segments.push({
          from: segStart,
          to: segEnd,
          width,
          height: prob,
          area: segArea,
          sourceDay: prev
        });
      }

      const prevProb = prob;
      const factor = frac(denom - events, denom);
      prob = fracMul(prob, factor);

      steps.push({
        day: t,
        risk: denom,
        actualRisk: riskCars.length,
        riskIds: denomIds,
        soldIds,
        cenIds,
        soldCount: events,
        cenCount: censored,
        prevProb,
        factor,
        prob,
        nextRisk: riskCars.length - events - censored
      });

      const leaving = new Set([...soldIds, ...cenIds]);
      riskCars = riskCars.filter(id => !leaving.has(id));
      prev = t;
    }

    const supported = prev >= horizon || prob.n === 0;
    const rmst = supported ? area : null;

    // 实际可能范围（上下界，不依赖独立删失假设，不含概率）
    // 下界：所有未售车在 6 月 1 日（已观察天数 + 1）全部成交，按 horizon 截短
    // 上界：所有未售车至少拖过 horizon 天，按 horizon 截短
    const soldCapSum = cohort.soldList.reduce((s, x) => s + Math.min(x.days, horizon), 0);
    const lowUnsoldSum = cohort.unsoldList.reduce((s, x) => s + Math.min(x.days + 1, horizon), 0);
    const highUnsoldSum = cohort.unsoldList.reduce((s, x) => s + Math.min(Math.max(x.days, horizon), horizon), 0);
    const lowerBound = frac(soldCapSum + lowUnsoldSum, cohort.list.length);
    const upperBound = frac(soldCapSum + highUnsoldSum, cohort.list.length);
    const soldCapMean = cohort.soldList.length ? frac(soldCapSum, cohort.soldList.length) : null;

    return {
      horizon,
      dropT8Early,
      steps,
      segments,
      supported,
      rmst,
      lowerBound,
      upperBound,
      soldCapMean
    };
  }

  // 复核线最多两位小数，换成整数分数再比，避免贴线时受浮点误差影响
  function thresholdFrac(threshold) {
    return frac(Math.round(threshold * 100), 100);
  }

  function fracCmp(a, b) {
    return Math.sign(a.n * b.d - b.n * a.d);
  }

  function isOver(f, threshold) {
    return fracCmp(f, thresholdFrac(threshold)) > 0;
  }

  // 只凭上下界判断，不用受限估计。规则同复核线说明：严格超过才复核，等于沿用。
  // verdict 为空表示两种结局会签出不同意见，凭证定不下来。
  function judgeRange(lower, upper, threshold) {
    const line = thresholdFrac(threshold);
    const lo = fracCmp(lower, line);
    const hi = fracCmp(upper, line);
    if (fracCmp(lower, upper) === 0) {
      return { code: lo > 0 ? "single-over" : lo === 0 ? "single-equal" : "single-under", verdict: lo > 0 ? "复核" : "沿用" };
    }
    if (lo > 0) return { code: "all-over", verdict: "复核" };
    if (hi < 0) return { code: "all-under", verdict: "沿用" };
    if (hi === 0) return { code: "upper-equal", verdict: "沿用" };
    if (lo === 0) return { code: "lower-equal", verdict: "" };
    return { code: "straddle", verdict: "" };
  }

  function computeTurnover(horizon = 20, threshold = 15) {
    const cohort = buildCohort();
    const correct = computeCurve(cohort, horizon, false);
    const wrong = computeCurve(cohort, horizon, true);
    const range = judgeRange(correct.lowerBound, correct.upperBound, threshold);
    return { cohort, correct, wrong, range, horizon, threshold };
  }

  function defaultState() {
    return {
      qPrincipal: "",
      qDay5: "",
      qReview: "",
      signed: false,
      signErr: "",
      selectedCar: "",
      selectedDay: 5,
      showCounter: false,
      threshold: RAW.threshold ?? 15,
      thresholdRaw: String(RAW.threshold ?? 15),
      horizon: RAW.horizon ?? 20,
      horizonRaw: String(RAW.horizon ?? 20)
    };
  }

  function initState(lessonState) {
    if (!lessonState.tu || typeof lessonState.tu !== "object") {
      lessonState.tu = defaultState();
    }
    const def = defaultState();
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(lessonState.tu, k)) lessonState.tu[k] = v;
    }
    return lessonState.tu;
  }

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch27") return;
    if (article.querySelector("#turnover-lab")) return;

    // 挂载在「给没等到的结局留个位置」之前，确保签前不剧透正文答案
    const revealHeading = Array.from(article.querySelectorAll("h2"))
      .find(h => h.textContent.trim() === "给没等到的结局留个位置");
    if (!revealHeading) return;

    const cohort = buildCohort();
    const st = initState(lessonState || {});

    const section = document.createElement("section");
    section.className = "tu-lab";
    section.id = "turnover-lab";
    section.setAttribute("aria-label", "第 27 章入库凭证、在库阶梯与复核试算台");
    revealHeading.before(section);

    let composing = false;

    function validateControls() {
      const th = parseDecimal(st.thresholdRaw, 1, 30);
      const hz = parseIntRange(st.horizonRaw, 1, 60);
      const issues = [];
      if (!th.ok) issues.push({ field: "threshold", msg: "复核线：" + th.err });
      if (!hz.ok) issues.push({ field: "horizon", msg: "观察上限：" + hz.err });
      return { ok: issues.length === 0, issues, threshold: th.ok ? th.val : null, horizon: hz.ok ? hz.val : null };
    }

    // 签前八车客观占位条（严格不含阶梯、风险集、面积或结论）
    function renderPreBars() {
      const maxX = cohort.maxObserved; // 30
      const rows = cohort.ordered.map(c => {
        const pct = (c.days / maxX) * 100;
        const isSel = st.selectedCar === c.id;
        const statusShort = c.sold ? `${c.days}天售` : `${c.days}天未`;
        const aria = `${c.id}，${fmtShortDate(c.inDate)}入库，${c.sold ? fmtShortDate(c.saleDate) + "交车，观察" + c.days + "天，实收" + fmtInt(c.salePrice) + "元" : "截至5月31日仍未售，已观察" + c.days + "天"}，已付本金${fmtInt(c.cost)}元`;
        return `<button type="button" class="tu-bar-btn${isSel ? " is-sel" : ""}" data-tu-car="${c.id}" aria-pressed="${isSel}" aria-label="${esc(aria)}">
          <span class="tu-car-col"><b>${c.id}</b><small class="${c.sold ? "" : "is-cen"}">${statusShort}</small></span>
          <span class="tu-track-wrap" aria-hidden="true">
            <span class="tu-track">
              <i class="tu-h20-mark" style="left:${((20 / maxX) * 100).toFixed(4)}%"></i>
              <span class="tu-fill ${c.sold ? "is-sold" : "is-cen"}" style="width:${pct.toFixed(4)}%"></span>
              <i class="tu-dot ${c.sold ? "is-sold" : "is-cen"}" style="left:${pct.toFixed(4)}%"></i>
              ${!c.sold && c.days < maxX ? `<i class="tu-tail" style="left:${pct.toFixed(4)}%;width:${Math.min(18, 100 - pct).toFixed(4)}%"></i>` : ""}
            </span>
          </span>
        </button>`;
      }).join("");

      const selCar = st.selectedCar ? cohort.byId[st.selectedCar] : null;
      const voucherHtml = selCar
        ? `<div class="tu-voucher" aria-live="polite">
            <div class="tu-voucher-head">
              <strong>凭证 ${selCar.id} · ${selCar.grade}级</strong>
              <span class="${selCar.sold ? "pos" : "neg"}">${selCar.sold ? "已交车结清" : "截至 5 月 31 日仍未售"}</span>
            </div>
            <div class="tu-voucher-kv">
              <div><span>入库日</span><b>${fmtShortDate(selCar.inDate)}</b></div>
              <div><span>${selCar.sold ? "交车日" : "盘点状态"}</span><b>${selCar.sold ? fmtShortDate(selCar.saleDate) : "钥匙在墙"}</b></div>
              <div><span>经过天数</span><b>${selCar.days} 天</b></div>
              <div><span>已付本金</span><b>${fmtInt(selCar.cost)} 元</b></div>
              <div><span>收到车款</span><b>${selCar.sold ? fmtInt(selCar.salePrice) + " 元" : "未收款"}</b></div>
            </div>
            ${selCar.duplicate ? `<p class="tu-voucher-note">注：登记簿 ${fmtShortDate(selCar.duplicate.date)} 有同车改挂 ${fmtInt(selCar.duplicate.list)} 元记录，按首次入库日 ${fmtShortDate(selCar.inDate)} 建档去重。</p>` : ""}
          </div>`
        : `<p class="tu-voucher-empty">点上方任一辆车条，逐张查看其原始入库凭证与本金收款记录（四月入库的 H7 不在本批次）。</p>`;

      return `
        <div class="tu-viz-card">
          <div class="tu-viz-head">
            <h4>八张五月入库凭证 · 入库对齐横条（0–30 天）</h4>
            <span>按观察天数排布 · 虚线为 20 天初筛边界</span>
          </div>
          <div class="tu-legend" aria-hidden="true">
            <span class="tu-leg"><i class="tu-sw is-sold"></i>实条 ● 已售出交车</span>
            <span class="tu-leg"><i class="tu-sw is-cen"></i>斜纹 ○→ 截至 5 月 31 日仍未售</span>
          </div>
          <div class="tu-bars-list" role="group" aria-label="逐车查看八张五月入库凭证">${rows}</div>
          <div class="tu-axis-row" aria-hidden="true">
            <span class="tu-axis-spacer">车龄</span>
            <div class="tu-axis-track">
              <span style="left:0%">0</span>
              <span style="left:16.6667%">5</span>
              <span style="left:33.3333%">10</span>
              <span style="left:50%">15</span>
              <span class="is-h" style="left:66.6667%">20</span>
              <span class="is-end" style="left:100%">30天</span>
            </div>
          </div>
          ${voucherHtml}
        </div>
      `;
    }

    function renderUnsigned() {
      return `
        <div class="tu-head">
          <h3>先核八张入库凭证并签批，再重建在库阶梯</h3>
          <span class="tu-source">原创合成数据 · appraisal/cars.csv、sales.csv · 截至 2026-05-31</span>
        </div>
        <p class="tu-lead">五月首次入库 8 辆（总付 <b>${fmtInt(cohort.totalPaid)} 元</b>），截至月末 4 辆交车（收款 <b>${fmtInt(cohort.totalReceived)} 元</b>）、4 串钥匙仍在墙上。先按原始凭证完成三项初判，签后再展开阶梯与面积核对。</p>
        ${renderPreBars()}
        <div class="tu-sign-panel">
          <fieldset class="tu-q">
            <legend>1. 财务先核钥匙：四串未售钥匙对应的收车本金合计，应写哪个数？</legend>
            <div class="tu-q-opts">
              <label class="tu-opt${st.qPrincipal === "282000" ? " is-on" : ""}">
                <input type="radio" name="tu-q-principal" value="282000" data-tu-q="qPrincipal"${st.qPrincipal === "282000" ? " checked" : ""}>
                <span><b>282,000 元</b></span>
              </label>
              <label class="tu-opt${st.qPrincipal === "229000" ? " is-on" : ""}">
                <input type="radio" name="tu-q-principal" value="229000" data-tu-q="qPrincipal"${st.qPrincipal === "229000" ? " checked" : ""}>
                <span><b>229,000 元</b></span>
              </label>
            </div>
          </fieldset>

          <fieldset class="tu-q">
            <legend>2. 第 5 天口径：T8（5 月 26 日入库，5 月 31 日仍未售）在算第 5 天在库比例时如何处理？</legend>
            <div class="tu-q-opts">
              <label class="tu-opt${st.qDay5 === "keep8" ? " is-on" : ""}">
                <input type="radio" name="tu-q-day5" value="keep8" data-tu-q="qDay5"${st.qDay5 === "keep8" ? " checked" : ""}>
                <span>计入第 5 天分母（按 8 辆算），第 6 天起移出</span>
              </label>
              <label class="tu-opt${st.qDay5 === "drop7" ? " is-on" : ""}">
                <input type="radio" name="tu-q-day5" value="drop7" data-tu-q="qDay5"${st.qDay5 === "drop7" ? " checked" : ""}>
                <span>移出第 5 天分母（按 7 辆算）</span>
              </label>
            </div>
          </fieldset>

          <fieldset class="tu-q">
            <legend>3. 六月排期初签：按头 20 天初筛、15 天复核线，你会签哪一个意见？</legend>
            <div class="tu-q-opts">
              <label class="tu-opt${st.qReview === "keep" ? " is-on" : ""}">
                <input type="radio" name="tu-q-review" value="keep" data-tu-q="qReview"${st.qReview === "keep" ? " checked" : ""}>
                <span><b>沿用原排期</b><small>认为 20 日均占不超过 15 天</small></span>
              </label>
              <label class="tu-opt${st.qReview === "review" ? " is-on" : ""}">
                <input type="radio" name="tu-q-review" value="review" data-tu-q="qReview"${st.qReview === "review" ? " checked" : ""}>
                <span><b>交回店长复核</b><small>认为 20 日均占超过 15 天</small></span>
              </label>
            </div>
          </fieldset>

          ${st.signErr ? `<p class="tu-alert" id="tu-sign-err" role="alert" tabindex="-1">${esc(st.signErr)}</p>` : ""}

          <div class="tu-sign-actions">
            <button type="button" class="tu-primary-btn" data-tu-sign>签下复核意见，展开在库阶梯</button>
            <span class="tu-hint">三项均不预选；签后展开在库阶梯、逐日风险集核对及条件试算。</span>
          </div>
        </div>
      `;
    }

    // 签后：稳定外壳（含固定输入框，输入时绝不重建 DOM 节点）
    function renderSignedShell() {
      const okP = st.qPrincipal === "282000";
      const okD5 = st.qDay5 === "keep8";
      const okRev = st.qReview === "review";
      const allOk = okP && okD5 && okRev;

      const items = [
        okP
          ? "① 钥匙本金吻合：未售四车本金为 282,000 元，与现金净流出 229,000 元分开核对。"
          : "① 钥匙本金核对：229,000 元是总付减已收的现金净流出（已售四车毛利 53,000 元冲减了现金缺口），四串未售钥匙对应的收车本金实为 282,000 元。",
        okD5
          ? "② 第 5 天口径吻合：T8 完整经历了第 5 天销售机会，先计入 8 辆风险集（第一跳 7/8），第 6 天起才移除。"
          : "② 第 5 天口径核对：若先把 T8 删出分母，第一跳会错成 6/7（反例 20 日面积 435/28 ≈ 15.5357 天）；打开下方反例开关可见在 15.6 天线处签批恰好翻盘。",
        okRev
          ? "③ 排期意见吻合：20 日受限平均 3025/192 ≈ 15.7552 天超过 15 天复核线，应签「交回店长复核」。"
          : "③ 排期意见核对：12.5 天只是已售四车的均值，把未售四辆计入在库阶梯后，20 日受限平均为 3025/192 ≈ 15.7552 天（> 15 天），应签「交回店长复核」。"
      ];

      return `
        <div class="tu-head">
          <h3>在库阶梯重建与复核变式台</h3>
          <span class="tu-source">实时算自 appraisal/cars.csv、sales.csv（原创合成数据）</span>
        </div>

        <div class="tu-feedback${allOk ? " is-ok" : " is-note"}" role="status">
          <div class="tu-feedback-top">
            <strong>${allOk ? "三项初签全部吻合" : "已按原凭证核对你的三项初签"}</strong>
            <button type="button" class="tu-link-btn" data-tu-resign>修改重签</button>
          </div>
          <ul>${items.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
        </div>

        <div class="tu-money-bar" aria-label="未售本金与现金净流出分列核对">
          <div class="tu-money-col is-keys">
            <span class="tu-money-k">四串未售钥匙本金（财务核实物）</span>
            <b>${fmtInt(cohort.unsoldPrincipal)} 元</b>
            <small>T2 70,000 ＋ T6 82,000 ＋ T7 55,000 ＋ T8 75,000（总付 ${fmtInt(cohort.totalPaid)} − 已售本金 ${fmtInt(cohort.soldPaid)}）</small>
          </div>
          <div class="tu-money-col is-cash">
            <span class="tu-money-k">全批现金净流出（非钥匙本金）</span>
            <b>${fmtInt(cohort.netCashOutflow)} 元</b>
            <small>总付 ${fmtInt(cohort.totalPaid)} − 已收 ${fmtInt(cohort.totalReceived)}（差额 ${fmtInt(cohort.soldMargin)} 元为已售四车毛利，不冲抵未售本金）</small>
          </div>
        </div>

        <div data-tu-chart-area></div>

        <div class="tu-controls-box" aria-label="可变复核线与观察上限变式台">
          <div class="tu-controls-head">
            <h4>变式重算：改复核线或观察上限（实时分数复算）</h4>
            <button type="button" class="tu-ghost-btn" data-tu-reset>还原原题（20 天 · 15 天）</button>
          </div>

          <div class="tu-ctrl-grid">
            <div class="tu-ctrl" data-tu-ctrl="threshold">
              <label for="tu-input-threshold">复核线（天）<small>超过此线签复核，含等于沿用</small></label>
              <div class="tu-presets" role="group" aria-label="常用复核线">
                <button type="button" class="tu-preset" data-tu-th="15" aria-pressed="false">15 天（原题）</button>
                <button type="button" class="tu-preset" data-tu-th="15.6" aria-pressed="false">15.6 天（反例线）</button>
                <button type="button" class="tu-preset" data-tu-th="16" aria-pressed="false">16 天（练习一）</button>
              </div>
              <div class="tu-stepper">
                <button type="button" class="tu-step-btn" data-tu-step="threshold:-0.1" aria-label="复核线减 0.1 天">−0.1</button>
                <input id="tu-input-threshold" type="text" inputmode="decimal" value="${esc(st.thresholdRaw)}" data-tu-input="threshold" aria-invalid="false">
                <button type="button" class="tu-step-btn" data-tu-step="threshold:0.1" aria-label="复核线加 0.1 天">+0.1</button>
              </div>
            </div>

            <div class="tu-ctrl" data-tu-ctrl="horizon">
              <label for="tu-input-horizon">观察上限 H（天）<small>截短车位天数的封顶长度</small></label>
              <div class="tu-presets" role="group" aria-label="常用观察上限">
                <button type="button" class="tu-preset" data-tu-hz="15" aria-pressed="false">15 天</button>
                <button type="button" class="tu-preset" data-tu-hz="20" aria-pressed="false">20 天（原题）</button>
                <button type="button" class="tu-preset" data-tu-hz="25" aria-pressed="false">25 天</button>
                <button type="button" class="tu-preset" data-tu-hz="30" aria-pressed="false">30 天</button>
                <button type="button" class="tu-preset" data-tu-hz="35" aria-pressed="false">35 天（超尾）</button>
              </div>
              <div class="tu-stepper">
                <button type="button" class="tu-step-btn" data-tu-step="horizon:-1" aria-label="观察上限减 1 天">−1</button>
                <input id="tu-input-horizon" type="text" inputmode="numeric" value="${esc(st.horizonRaw)}" data-tu-input="horizon" aria-invalid="false">
                <button type="button" class="tu-step-btn" data-tu-step="horizon:1" aria-label="观察上限加 1 天">+1</button>
              </div>
            </div>
          </div>

          <div class="tu-ctrl-err" data-tu-ctrl-err role="alert" hidden></div>
        </div>

        <div data-tu-range-area></div>
      `;
    }

    function renderStepSvg(correct, wrong, selectedDay, horizon, showCounter) {
      const maxX = cohort.maxObserved; // 30
      const W = 300;
      const H = 110;
      const topY = 8;
      const botY = 104;
      const spanY = botY - topY; // 96
      const xOf = d => (Math.min(d, maxX) / maxX) * W;
      const yOf = f => botY - fracVal(f) * spanY;

      // 0–H 面积块（仅在支持识别时填浅青，超尾时用虚线提示证据到 30 天止）
      let areaRects = "";
      if (correct.supported) {
        areaRects = correct.segments.map(seg => {
          const x1 = xOf(seg.from);
          const x2 = xOf(seg.to);
          const y = yOf(seg.height);
          const isHl = selectedDay === seg.sourceDay || (selectedDay === seg.to && seg.from < selectedDay);
          return `<rect x="${x1.toFixed(2)}" y="${y.toFixed(2)}" width="${(x2 - x1).toFixed(2)}" height="${(botY - y).toFixed(2)}" fill="${isHl ? "var(--teal-soft-strong)" : "var(--teal-soft)"}"/>`;
        }).join("");
      }

      // 构建阶梯路径：0 → 5 → 10 → 15 → 20 → 30
      function buildPath(curve) {
        let d = `M0 ${yOf(frac(1, 1)).toFixed(2)}`;
        for (const s of curve.steps) {
          d += ` H${xOf(s.day).toFixed(2)} V${yOf(s.prob).toFixed(2)}`;
        }
        return d;
      }

      const correctPath = buildPath(correct);
      const wrongPath = showCounter ? buildPath(wrong) : "";
      const selX = xOf(selectedDay);
      const hX = horizon <= maxX ? xOf(horizon) : null;

      // 网格横线：1.0、0.5、0
      return `<svg class="tu-step-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="0 至 30 天在库比例阶梯曲线，当前观察上限 ${horizon} 天，选中第 ${selectedDay} 天">
        ${areaRects}
        <line x1="0" y1="${topY}" x2="${W}" y2="${topY}" stroke="var(--line)" stroke-width="0.9"/>
        <line x1="0" y1="${(topY + spanY / 2).toFixed(2)}" x2="${W}" y2="${(topY + spanY / 2).toFixed(2)}" stroke="var(--line)" stroke-width="0.9"/>
        <line x1="0" y1="${botY}" x2="${W}" y2="${botY}" stroke="var(--ink)" stroke-width="1.4"/>
        ${hX !== null ? `<line x1="${hX.toFixed(2)}" y1="2" x2="${hX.toFixed(2)}" y2="${botY}" stroke="var(--teal-ink)" stroke-width="1.5" stroke-dasharray="4 3"/>` : ""}
        <line x1="${selX.toFixed(2)}" y1="0" x2="${selX.toFixed(2)}" y2="${botY}" stroke="var(--ink)" stroke-width="1.8"/>
        ${showCounter ? `<path d="${wrongPath}" fill="none" stroke="var(--coral)" stroke-width="2.2" stroke-dasharray="6 3"/>` : ""}
        <path d="${correctPath}" fill="none" stroke="var(--teal-ink)" stroke-width="2.8"/>
      </svg>`;
    }

    function renderDayInspector(correct, wrong, day, horizon, showCounter) {
      const s = correct.steps.find(x => x.day === day) || correct.steps[0];
      const sw = wrong.steps.find(x => x.day === day);
      const soldTxt = s.soldIds.length ? `${s.soldIds.join("、")}（${s.soldCount} 辆）` : "无（0 辆）";
      const cenTxt = s.cenIds.length ? `${s.cenIds.join("、")}（${s.cenCount} 辆）` : "无（0 辆）";

      let note = "";
      if (s.day === 5) {
        note = "T8 在 5 月 26 日入库、5 月 31 日仍未售，完整经历了第 5 天销售机会，因此先计入第 5 天 8 辆风险集，算出 7/8 后，第 6 天起才把 T1 与 T8 一并移出后续分母（余 6 辆）。";
      } else if (s.day === 10) {
        note = "第 5 天后余 6 辆（T2–T7），当天售出 T3、删失 T7；先按 6 辆算 7/8 × 5/6 = 35/48，再把 T3、T7 移出下一段（余 4 辆）。";
      } else if (s.day === 15) {
        note = "第 10 天后余 4 辆（T2、T4、T5、T6），当天售出 T4、删失 T6；先按 4 辆算 35/48 × 3/4 = 35/64，再留 2 辆进第 20 天。";
      } else if (s.day === 20) {
        note = horizon <= 20
          ? "关键边界：T5 在第 20 天售出，曲线在第 20 天右边界从 35/64 落到 35/128，但第 15–20 天这一段高度取左端 35/64，所以第 20 天售出不会改变前面 0–20 天的受限面积。"
          : `当前观察上限拉长到 ${horizon} 天：T5 在第 20 天售出使曲线落到 35/128，这一跳会影响第 20 天之后的 [20, ${Math.min(horizon, 30)}) 面积段！`;
      } else {
        note = "第 30 天只剩 T2 一辆且截至月末仍未售（删失），无人成交，曲线保持 35/128 不降；30 天以后再无一辆车可继续跟踪。";
      }

      const counterLine = showCounter && sw
        ? `<p class="tu-ins-bad"><strong>【反例 · 第 5 天先删 T8】</strong>该日分母按 ${sw.risk} 辆（${s.day === 5 ? "漏掉 T8" : "承接第 5 天错高度"}），事后比例错为 <b>${fracStr(sw.prob)}</b>（${fmtPct(sw.prob)}），比正确比例 ${fracStr(s.prob)} 偏低。</p>`
        : "";

      return `
        <div class="tu-inspector" aria-live="polite">
          <div class="tu-ins-head">
            <strong>第 ${s.day} 天切面核对</strong>
            <span>事前风险集 <b>${s.risk} 辆</b> → 事后仍在库 <b>${fracStr(s.prob)}</b>（${fmtPct(s.prob)}）</span>
          </div>
          <div class="tu-ins-grid">
            <div><span>风险集车辆</span><b>${s.riskIds.join("、")}</b></div>
            <div><span>当天售出</span><b>${soldTxt}</b></div>
            <div><span>当天删失（未售）</span><b>${cenTxt}</b></div>
            <div><span>阶梯乘法</span><b>${fracStr(s.prevProb)} × ${s.risk - s.soldCount}/${s.risk} ＝ ${fracStr(s.prob)}</b></div>
          </div>
          <p class="tu-ins-note">${note}</p>
          ${counterLine}
        </div>
      `;
    }

    // 方案 B 叠加：逐段面积逐行核对表
    function renderSegmentTable(correct, wrong, horizon, showCounter) {
      if (!correct.supported) {
        return `
          <div class="tu-seg-stop" role="status">
            <strong>观察上限 ${horizon} 天超过最长可跟踪天数（30 天），受限平均不可识别</strong>
            <p>第 30 天删失 T2 后曲线仍停在 35/128（约 27.34%），30 天以后没有任何在跟车辆。不靠额外外推假设（强行水平延长或归零）无法计算 ${horizon} 日受限面积，对应随书脚本返回 <code>null</code>。</p>
          </div>
        `;
      }

      const rows = correct.segments.map((seg, i) => {
        const wSeg = wrong.segments[i];
        const isCur = seg.sourceDay === st.selectedDay || seg.to === st.selectedDay;
        const badInline = showCounter && wSeg
          ? `<span class="tu-seg-bad-m">反例 ${fracStr(wSeg.area)}</span>`
          : "";
        return `<tr class="${isCur ? "is-cur" : ""}" data-tu-seg-day="${seg.to}">
          <td>${seg.from}–${seg.to}天</td>
          <td>${seg.width} × ${fracStr(seg.height)}</td>
          <td class="num"><b>${fracStr(seg.area)}</b> <small>(${fmtDec(fracVal(seg.area), 4)})</small>${badInline}</td>
          ${showCounter && wSeg ? `<td class="num is-bad tu-col-bad">${fracStr(wSeg.height)} · <b>${fracStr(wSeg.area)}</b></td>` : ""}
        </tr>`;
      }).join("");

      const totalBadInline = showCounter && wrong.rmst
        ? `<span class="tu-seg-bad-m">反例 ${fracStr(wrong.rmst)} ≈ ${fmtDays4(fracVal(wrong.rmst))}</span>`
        : "";

      const boundaryRow = horizon === 20
        ? `<tr class="is-boundary"><td colspan="${showCounter ? 4 : 3}">边界说明：第 20 天售出 T5 使阶梯在右端跳到 35/128（约 27.34%），不影响上表 0–20 天四段面积。</td></tr>`
        : "";

      return `
        <div class="tu-seg-wrap">
          <div class="tu-seg-head">
            <h4>逐段面积核对表（0–${horizon} 天）</h4>
            <span>每段面积 ＝ 段宽 × 左端事后在库比例</span>
          </div>
          <div class="tu-tbl-scroll">
            <table class="tu-seg-tbl">
              <thead>
                <tr>
                  <th>区间</th>
                  <th>段宽 × 高度</th>
                  <th class="num">贡献天数</th>
                  ${showCounter ? `<th class="num is-bad tu-col-bad">【反例】先删 T8</th>` : ""}
                </tr>
              </thead>
              <tbody>
                ${rows}
                <tr class="is-total">
                  <td><strong>0–${horizon} 合计</strong></td>
                  <td>${correct.segments.length} 段</td>
                  <td class="num"><strong><span class="tu-nowrap">${fracStr(correct.rmst)}</span> <span class="tu-nowrap">≈ ${fmtDays4(fracVal(correct.rmst))} 天</span></strong>${totalBadInline}</td>
                  ${showCounter && wrong.rmst ? `<td class="num is-bad tu-col-bad"><strong>${fracStr(wrong.rmst)} ≈ ${fmtDays4(fracVal(wrong.rmst))} 天</strong></td>` : ""}
                </tr>
                ${boundaryRow}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderChartArea(check) {
      const horizon = check.ok ? check.horizon : st.horizon;
      const threshold = check.ok ? check.threshold : st.threshold;
      const correct = computeCurve(cohort, horizon, false);
      const wrong = computeCurve(cohort, horizon, true);
      const maxX = cohort.maxObserved; // 30
      const selPct = (st.selectedDay / maxX) * 100;
      const hPct = horizon <= maxX ? (horizon / maxX) * 100 : null;

      // 八条横条与阶梯共用同一套左列（82px）+ 右列（100% 宽度留给 0–30 坐标）
      const barsHtml = cohort.ordered.map(c => {
        const pct = (c.days / maxX) * 100;
        const inRisk = c.days >= st.selectedDay;
        const leavingNow = c.days === st.selectedDay;
        const statusShort = c.sold ? `${c.days}天售` : `${c.days}天未`;
        const aria = `${c.id}，${c.sold ? "已售" : "截至月末未售"}，${c.days}天，第${st.selectedDay}天${inRisk ? "在风险集内" : "已离开风险集"}`;
        return `<button type="button" class="tu-bar-btn${inRisk ? " is-in-risk" : " is-out-risk"}${leavingNow ? " is-leaving" : ""}" data-tu-bar-day="${c.days}" aria-label="${esc(aria)}">
          <span class="tu-car-col"><b>${c.id}</b><small class="${c.sold ? "" : "is-cen"}">${statusShort}</small></span>
          <span class="tu-track-wrap" aria-hidden="true">
            <span class="tu-track">
              ${hPct !== null ? `<i class="tu-h-band" style="width:${hPct.toFixed(4)}%"></i><i class="tu-h20-mark" style="left:${hPct.toFixed(4)}%"></i>` : `<i class="tu-h-band" style="width:100%"></i>`}
              <i class="tu-vslice" style="left:${selPct.toFixed(4)}%"></i>
              <span class="tu-fill ${c.sold ? "is-sold" : "is-cen"}" style="width:${pct.toFixed(4)}%"></span>
              <i class="tu-dot ${c.sold ? "is-sold" : "is-cen"}" style="left:${pct.toFixed(4)}%"></i>
              ${!c.sold && c.days < maxX ? `<i class="tu-tail" style="left:${pct.toFixed(4)}%;width:${Math.min(18, 100 - pct).toFixed(4)}%"></i>` : ""}
            </span>
          </span>
        </button>`;
      }).join("");

      const curStep = correct.steps.find(x => x.day === st.selectedDay) || correct.steps[0];
      const dayButtons = correct.steps.map(s => {
        const on = s.day === st.selectedDay;
        return `<button type="button" class="tu-day-btn${on ? " is-on" : ""}" data-tu-day="${s.day}" aria-pressed="${on}">
          <b>第 ${s.day} 天</b>
          <span>风险 ${s.risk} · ${fracStr(s.prob)}</span>
        </button>`;
      }).join("");

      // 数值移到图下独立列（绝不压窄坐标、绝不断成两行）
      const verdictCorrect = !correct.supported
        ? "估计无依据，改看下方可能范围"
        : isOver(correct.rmst, threshold)
          ? `复核（>${fmtDec(threshold, 2)} 天）`
          : `沿用（≤${fmtDec(threshold, 2)} 天）`;
      const verdictWrong = !wrong.supported
        ? "不可识别"
        : isOver(wrong.rmst, threshold)
          ? `复核（>${fmtDec(threshold, 2)} 天）`
          : `沿用（≤${fmtDec(threshold, 2)} 天）`;
      const flipped = correct.supported && wrong.supported &&
        (isOver(correct.rmst, threshold) !== isOver(wrong.rmst, threshold));

      const readoutHtml = `
        <div class="tu-area-strip${st.showCounter ? " has-counter" : ""}">
          <div class="tu-area-cell is-main">
            <span>${horizon} 日受限平均（正确口径）</span>
            <b>${correct.supported ? `${fracStr(correct.rmst)} ≈ ${fmtDays4(fracVal(correct.rmst))} 天` : "不可识别（超 30 天）"}</b>
            <small class="${!correct.supported ? "" : isOver(correct.rmst, threshold) ? "neg" : "pos"}">按 ${fmtDec(threshold, 2)} 天线：${verdictCorrect}</small>
          </div>
          ${st.showCounter ? `<div class="tu-area-cell is-bad">
            <span>【反例 · 错口径】第 5 天先删 T8</span>
            <b>${wrong.supported ? `${fracStr(wrong.rmst)} ≈ ${fmtDays4(fracVal(wrong.rmst))} 天` : "不可识别"}</b>
            <small class="neg">${flipped ? "与正确签批恰好相反：" : "错口径签批："}${verdictWrong}</small>
          </div>` : ""}
        </div>
      `;

      const counterBanner = st.showCounter
        ? `<div class="tu-counter-banner" role="note">
            <strong>【反例 · 错误示范】第 5 天先删 T8 再算比例：</strong>
            <span>把 T8 提前移出第 5 天分母，第一跳错成 6/7（后续错成 5/7、15/28、15/56），${horizon <= 30 && wrong.rmst ? `${horizon} 日错面积为 <b>${fracStr(wrong.rmst)} ≈ ${fmtDays4(fracVal(wrong.rmst))} 天</b>` : "超 30 天亦不可识别"}。${flipped ? `在当前 <b>${fmtDec(threshold, 2)} 天</b>复核线下，正确口径签「复核」、错误口径翻成「沿用」，结论完全相反！` : "试把下方复核线切到 15.6 天（上限 20 天），即可看到正反口径签出相反意见。"}</span>
          </div>`
        : "";

      return `
        <div class="tu-viz-card">
          <div class="tu-viz-head">
            <h4>八辆横向占位条与同轴在库阶梯（0–30 天）</h4>
            <span>切面：第 ${curStep.day} 天 · 风险集 <b>${curStep.risk} 辆</b> · 虚线为 ${horizon} 天上限</span>
          </div>
          <div class="tu-legend-bar">
            <div class="tu-legend" aria-hidden="true">
              <span class="tu-leg"><i class="tu-sw is-sold"></i>实条 ● 已售出</span>
              <span class="tu-leg"><i class="tu-sw is-cen"></i>斜纹 ○→ 未售（右删失）</span>
              <span class="tu-leg"><i class="tu-sw is-win"></i>0–${Math.min(horizon, 30)} 天面积</span>
              ${st.showCounter ? `<span class="tu-leg"><i class="tu-sw is-bad"></i>【反例】先删 T8</span>` : ""}
            </div>
            <button type="button" class="tu-counter-toggle${st.showCounter ? " is-on" : ""}" data-tu-counter aria-pressed="${st.showCounter}">
              ${st.showCounter ? "隐藏反例（先删 T8）" : "对照反例：若第 5 天先删 T8"}
            </button>
          </div>

          <div class="tu-bars-list" role="group" aria-label="八辆车横向占位条，点按可切换对应天数切面">${barsHtml}</div>

          <div class="tu-step-row">
            <div class="tu-step-y" aria-hidden="true"><span>1.00</span><span>0.50</span><span>0</span></div>
            <div class="tu-track-wrap">
              ${renderStepSvg(correct, wrong, st.selectedDay, horizon, st.showCounter)}
            </div>
          </div>

          <div class="tu-axis-row" aria-hidden="true">
            <span class="tu-axis-spacer">经过天</span>
            <div class="tu-axis-track">
              <span style="left:0%">0</span>
              <span class="${st.selectedDay === 5 ? "is-sel" : ""}" style="left:16.6667%">5</span>
              <span class="${st.selectedDay === 10 ? "is-sel" : ""}" style="left:33.3333%">10</span>
              <span class="${st.selectedDay === 15 ? "is-sel" : ""}" style="left:50%">15</span>
              <span class="${st.selectedDay === 20 ? "is-sel" : ""}${horizon === 20 ? " is-h" : ""}" style="left:66.6667%">20</span>
              ${horizon === 25 ? `<span class="is-h" style="left:83.3333%">25</span>` : ""}
              <span class="is-end${st.selectedDay === 30 ? " is-sel" : ""}" style="left:100%">30天</span>
            </div>
          </div>

          ${readoutHtml}
          ${counterBanner}

          <div class="tu-days" role="group" aria-label="按经过天数切换切面查看风险集">${dayButtons}</div>
          ${renderDayInspector(correct, wrong, st.selectedDay, horizon, st.showCounter)}
          ${renderSegmentTable(correct, wrong, horizon, st.showCounter)}
        </div>
      `;
    }

    function renderRangeArea(check) {
      if (!check.ok) {
        return `<div class="tu-range-stop" role="status">请先修正上方输入错误，再更新口径与可能范围标尺（你的原始输入已保留）。</div>`;
      }
      const horizon = check.horizon;
      const threshold = check.threshold;
      const correct = computeCurve(cohort, horizon, false);
      const wrong = computeCurve(cohort, horizon, true);

      const lowV = fracVal(correct.lowerBound);
      const highV = fracVal(correct.upperBound);
      const soldV = fracVal(correct.soldCapMean);
      const rmstV = correct.supported ? fracVal(correct.rmst) : null;
      const wrongV = st.showCounter && wrong.supported ? fracVal(wrong.rmst) : null;

      // 比例尺：0 到 scaleMax（含 0 起点、不截断）
      const scaleMax = Math.max(20, horizon, Math.ceil(Math.max(highV, threshold) / 5) * 5);
      const pos = v => Math.max(0, Math.min(100, (v / scaleMax) * 100));

      const range = judgeRange(correct.lowerBound, correct.upperBound, threshold);
      const estOver = correct.supported && isOver(correct.rmst, threshold);
      const estEqual = correct.supported && fracCmp(correct.rmst, thresholdFrac(threshold)) === 0;
      const th = fmtDec(threshold, 2);
      const lowTxt = fmtDec(lowV, 3);
      const highTxt = fmtDec(highV, 3);
      const single = range.code.startsWith("single");

      let thStatus;
      let statusTone;
      if (!correct.supported) {
        thStatus = range.verdict
          ? `估计无依据；凭上下界可定「${range.verdict}」`
          : "估计无依据，上下界也定不了 → 先保留复核";
        statusTone = range.verdict === "沿用" ? "pos" : "neg";
      } else if (estOver) {
        thStatus = `估计 ${fmtDays4(rmstV)} > ${th} 天 → 交回店长复核`;
        statusTone = "neg";
      } else {
        thStatus = `估计 ${fmtDays4(rmstV)} ${estEqual ? "=" : "≤"} ${th} 天${estEqual ? "，没有超线" : ""} → 按估计可沿用原排期`;
        statusTone = "pos";
      }

      // 先说凭证能不能定，再说为什么；估计有没有依据另起一句
      const noteHead = range.verdict
        ? `只凭凭证就能定：${range.verdict}。`
        : "只凭凭证还定不了。";
      const noteBody = {
        "single-over": `四辆未售车哪怕 6 月 1 日就卖，也都记满 ${horizon} 天，八车均占只有 ${lowTxt} 天这一个值，已超过 ${th} 天复核线。`,
        "single-equal": `四辆未售车哪怕 6 月 1 日就卖，也都记满 ${horizon} 天，八车均占只有 ${lowTxt} 天这一个值，恰好等于复核线。等于不算超过。`,
        "single-under": `四辆未售车哪怕 6 月 1 日就卖，也都记满 ${horizon} 天，八车均占只有 ${lowTxt} 天这一个值，低于 ${th} 天复核线。`,
        "all-over": `最短的结局是四辆未售车 6 月 1 日全卖，均占也有 ${lowTxt} 天，已超过 ${th} 天复核线。`,
        "all-under": `最长的结局是四辆未售车都占满 ${horizon} 天，均占也只有 ${highTxt} 天，低于 ${th} 天复核线。`,
        "upper-equal": `最长的结局是四辆未售车都占满 ${horizon} 天，均占 ${highTxt} 天，恰好等于复核线。等于不算超过，其他结局都更短。`,
        "lower-equal": `四辆未售车 6 月 1 日全卖，均占 ${lowTxt} 天，恰好等于复核线，可沿用；只要有一辆没占满 ${horizon} 天的车再晚一天卖，均占就会超线，最长到 ${highTxt} 天。`,
        "straddle": `四辆未售车 6 月 1 日全卖，均占 ${lowTxt} 天，没有超过 ${th} 天复核线；都占满 ${horizon} 天则是 ${highTxt} 天，会超线。两种结局都与现有凭证相容。`
      }[range.code];
      let noteEst;
      if (!correct.supported) {
        noteEst = range.verdict
          ? `30 天后无车可跟，${horizon} 日受限平均没有依据，但这个判断用不到它。`
          : `30 天后无车可跟，${horizon} 日受限平均没有依据，不能拿它选边。先保留复核，继续记录余车。`;
      } else if (range.verdict) {
        noteEst = "这个判断不需要同龄可比假设。";
      } else {
        noteEst = estOver
          ? "估计值超线，签复核依赖同龄可比假设，不能当成已经发生的超线。"
          : "估计值没有超线，签沿用依赖同龄可比假设，不能当成已锁定的事实。";
      }

      return `
        <div class="tu-range-card">
          <div class="tu-range-head">
            <h4>实际可能范围 vs 依赖假设的估计（上限 ${horizon} 天 · 复核线 ${fmtDec(threshold, 2)} 天）</h4>
            <span class="${statusTone}">${thStatus}</span>
          </div>

          <div class="tu-scale-wrap">
            <div class="tu-scale-track" aria-hidden="true">
              <div class="tu-scale-axis"></div>
              <div class="tu-scale-band${single ? " is-single" : ""}" style="left:${pos(lowV).toFixed(3)}%;width:${single ? "0" : `${Math.max(1, pos(highV) - pos(lowV)).toFixed(3)}%`}"></div>
              <span class="tu-mark is-sold" style="left:${pos(soldV).toFixed(3)}%"></span>
              ${wrongV !== null ? `<span class="tu-mark is-bad" style="left:${pos(wrongV).toFixed(3)}%"></span>` : ""}
              ${rmstV !== null ? `<span class="tu-mark is-rmst" style="left:${pos(rmstV).toFixed(3)}%"></span>` : ""}
              <span class="tu-th-line" style="left:${pos(threshold).toFixed(3)}%"></span>
            </div>
            <div class="tu-scale-ticks" aria-hidden="true">
              <span>0 天</span>
              <span>${fmtDec(scaleMax / 2, 1)} 天</span>
              <span>${scaleMax} 天</span>
            </div>
            <div class="tu-scale-legend">
              <span><i class="tu-dot-sw is-sold"></i>已售均值 ${fmtDec(soldV, 3)}</span>
              <span><i class="tu-band-sw"></i>${single ? `可能范围只有 ${lowTxt}` : `可能范围 ${lowTxt}–${highTxt}`}</span>
              ${rmstV !== null ? `<span><i class="tu-dot-sw is-rmst"></i>受限估计 ${fmtDays4(rmstV)}</span>` : ""}
              ${wrongV !== null ? `<span class="neg"><i class="tu-dot-sw is-bad"></i>【反例】${fmtDays4(wrongV)}</span>` : ""}
              <span class="neg"><i class="tu-th-sw"></i>复核线 ${fmtDec(threshold, 2)}</span>
            </div>
          </div>

          <div class="tu-compare-grid">
            <div class="tu-cmp-item">
              <span class="tu-cmp-k">已售 4 车均值（只看收款单）</span>
              <b>${fmtDec(soldV, 4)} 天</b>
              <small>未截短 12.5 天；漏掉 4 辆未售车</small>
            </div>
            <div class="tu-cmp-item">
              <span class="tu-cmp-k">全 8 车截至月末已观察均值</span>
              <b>${fmtDec(fracVal(cohort.allObsMean), 4)} 天</b>
              <small>(50 + 60) ÷ 8；等于假装未售车今天全卖</small>
            </div>
            <div class="tu-cmp-item is-bound">
              <span class="tu-cmp-k">实际可能范围（无假设上下界）</span>
              <b>${single ? `只有 ${lowTxt} 天` : `${lowTxt} 至 ${highTxt} 天`}</b>
              <small>${single
                ? `6/1 全卖与全占满 ${horizon} 天结果相同，都是 ${fracStr(correct.lowerBound)}`
                : `${fracStr(correct.lowerBound)}（6/1 全卖）至 ${fracStr(correct.upperBound)}（全占满上限），不含概率`}</small>
            </div>
            <div class="tu-cmp-item is-est">
              <span class="tu-cmp-k">${horizon} 日受限平均（依赖同龄可比假设）</span>
              <b>${!correct.supported ? "不可识别（null）" : correct.rmst.d === 1 ? `${fracStr(correct.rmst)} 天` : `${fracStr(correct.rmst)} ≈ ${fmtDays4(rmstV)} 天`}</b>
              <small>${correct.supported ? "假定删失与售出独立；T7 丙级十天后无参照" : "最长观察止于第 30 天且在库比例 > 0"}</small>
            </div>
          </div>

          <p class="tu-range-note" data-tu-range-code="${range.code}"><strong>${noteHead}</strong>${noteBody}${noteEst}</p>
        </div>
      `;
    }

    function updateSignedInPlace(syncInputs) {
      const check = validateControls();
      if (check.ok) {
        st.threshold = check.threshold;
        st.horizon = check.horizon;
      }

      const inpTh = section.querySelector('[data-tu-input="threshold"]');
      const inpHz = section.querySelector('[data-tu-input="horizon"]');
      if (syncInputs) {
        if (inpTh && inpTh.value !== st.thresholdRaw) inpTh.value = st.thresholdRaw;
        if (inpHz && inpHz.value !== st.horizonRaw) inpHz.value = st.horizonRaw;
      }
      if (inpTh) inpTh.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "threshold")));
      if (inpHz) inpHz.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "horizon")));

      const errBox = section.querySelector("[data-tu-ctrl-err]");
      if (errBox) {
        if (check.ok) {
          errBox.hidden = true;
          errBox.textContent = "";
        } else {
          errBox.hidden = false;
          errBox.textContent = check.issues.map(i => i.msg).join(" ");
        }
      }

      for (const btn of section.querySelectorAll("[data-tu-th]")) {
        const v = Number(btn.dataset.tuTh);
        const on = check.ok && Math.abs(check.threshold - v) < 1e-9;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }
      for (const btn of section.querySelectorAll("[data-tu-hz]")) {
        const v = Number(btn.dataset.tuHz);
        const on = check.ok && check.horizon === v;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }

      const chartBox = section.querySelector("[data-tu-chart-area]");
      if (chartBox) chartBox.innerHTML = renderChartArea(check);
      const rangeBox = section.querySelector("[data-tu-range-area]");
      if (rangeBox) rangeBox.innerHTML = renderRangeArea(check);
    }

    function render(focusSel) {
      if (!st.signed) {
        section.innerHTML = renderUnsigned();
      } else {
        if (!section.querySelector("[data-tu-chart-area]")) {
          section.innerHTML = renderSignedShell();
        }
        updateSignedInPlace(true);
      }
      if (focusSel) {
        const target = section.querySelector(focusSel);
        if (target) target.focus({ preventScroll: true });
      }
    }

    function handleTextInput(inp) {
      const key = inp.dataset.tuInput;
      if (key === "threshold") st.thresholdRaw = inp.value;
      else if (key === "horizon") st.horizonRaw = inp.value;
      updateSignedInPlace(false);
    }

    section.addEventListener("compositionstart", e => {
      if (e.target.closest("[data-tu-input]")) composing = true;
    });

    section.addEventListener("compositionend", e => {
      const inp = e.target.closest("[data-tu-input]");
      composing = false;
      if (inp) handleTextInput(inp);
    });

    section.addEventListener("input", e => {
      const inp = e.target.closest("[data-tu-input]");
      if (!inp) return;
      if (composing || e.isComposing) return;
      handleTextInput(inp);
    });

    section.addEventListener("keydown", e => {
      const inp = e.target.closest("[data-tu-input]");
      if (!inp || e.key !== "Enter") return;
      e.preventDefault();
      if (composing || e.isComposing || e.keyCode === 229 || e.repeat) return;
      handleTextInput(inp);
    });

    section.addEventListener("change", e => {
      const q = e.target.closest("[data-tu-q]");
      if (!q) return;
      st[q.dataset.tuQ] = q.value;
      st.signErr = "";
      render(`input[name="${q.name}"][value="${q.value}"]`);
    });

    section.addEventListener("click", e => {
      const carBtn = e.target.closest("[data-tu-car]");
      if (carBtn) {
        e.stopPropagation();
        const id = carBtn.dataset.tuCar;
        st.selectedCar = st.selectedCar === id ? "" : id;
        render(`[data-tu-car="${id}"]`);
        return;
      }

      const signBtn = e.target.closest("[data-tu-sign]");
      if (signBtn) {
        e.stopPropagation();
        const missing = [];
        if (!st.qPrincipal) missing.push("第 1 题（钥匙本金）");
        if (!st.qDay5) missing.push("第 2 题（第 5 天 T8 口径）");
        if (!st.qReview) missing.push("第 3 题（六月排期意见）");
        if (missing.length) {
          st.signErr = `请先完成 ${missing.join("、")}，再签字展开在库阶梯。`;
          render("#tu-sign-err");
          return;
        }
        st.signErr = "";
        st.signed = true;
        // 签后自动展开本节对应的三段核心核对折叠（保留反例、变式与换题折叠按需自查，且纸笔读者签前也可随时手动展开）
        const folds = Array.from(article.querySelectorAll("details"));
        for (let i = 0; i < Math.min(3, folds.length); i++) folds[i].open = true;
        render('[data-tu-day="5"]');
        return;
      }

      const resignBtn = e.target.closest("[data-tu-resign]");
      if (resignBtn) {
        e.stopPropagation();
        Object.assign(st, defaultState());
        // 重练时一并收起正文纸笔自查折叠，确保重签前整章不露结论
        for (const el of article.querySelectorAll("details")) el.open = false;
        render('input[name="tu-q-principal"][value="282000"]');
        return;
      }

      const barDay = e.target.closest("[data-tu-bar-day]");
      if (barDay) {
        e.stopPropagation();
        st.selectedDay = Number(barDay.dataset.tuBarDay);
        updateSignedInPlace(false);
        section.querySelector(`[data-tu-day="${st.selectedDay}"]`)?.focus({ preventScroll: true });
        return;
      }

      const dayBtn = e.target.closest("[data-tu-day]");
      if (dayBtn) {
        e.stopPropagation();
        st.selectedDay = Number(dayBtn.dataset.tuDay);
        updateSignedInPlace(false);
        section.querySelector(`[data-tu-day="${st.selectedDay}"]`)?.focus({ preventScroll: true });
        return;
      }

      const counterBtn = e.target.closest("[data-tu-counter]");
      if (counterBtn) {
        e.stopPropagation();
        st.showCounter = !st.showCounter;
        updateSignedInPlace(false);
        section.querySelector("[data-tu-counter]")?.focus({ preventScroll: true });
        return;
      }

      const thBtn = e.target.closest("[data-tu-th]");
      if (thBtn) {
        e.stopPropagation();
        st.threshold = Number(thBtn.dataset.tuTh);
        st.thresholdRaw = thBtn.dataset.tuTh;
        updateSignedInPlace(true);
        section.querySelector(`[data-tu-th="${thBtn.dataset.tuTh}"]`)?.focus({ preventScroll: true });
        return;
      }

      const hzBtn = e.target.closest("[data-tu-hz]");
      if (hzBtn) {
        e.stopPropagation();
        st.horizon = Number(hzBtn.dataset.tuHz);
        st.horizonRaw = hzBtn.dataset.tuHz;
        updateSignedInPlace(true);
        section.querySelector(`[data-tu-hz="${hzBtn.dataset.tuHz}"]`)?.focus({ preventScroll: true });
        return;
      }

      const stepBtn = e.target.closest("[data-tu-step]");
      if (stepBtn) {
        e.stopPropagation();
        const [field, deltaStr] = stepBtn.dataset.tuStep.split(":");
        const delta = Number(deltaStr);
        if (field === "threshold") {
          const parsed = parseDecimal(st.thresholdRaw, 1, 30);
          const cur = parsed.ok ? parsed.val : st.threshold;
          const next = Math.max(1, Math.min(30, Math.round((cur + delta) * 100) / 100));
          st.threshold = next;
          st.thresholdRaw = fmtDec(next, 2);
        } else if (field === "horizon") {
          const parsed = parseIntRange(st.horizonRaw, 1, 60);
          const cur = parsed.ok ? parsed.val : st.horizon;
          const next = Math.max(1, Math.min(60, cur + delta));
          st.horizon = next;
          st.horizonRaw = String(next);
        }
        updateSignedInPlace(true);
        return;
      }

      const resetBtn = e.target.closest("[data-tu-reset]");
      if (resetBtn) {
        e.stopPropagation();
        st.threshold = RAW.threshold ?? 15;
        st.thresholdRaw = String(st.threshold);
        st.horizon = RAW.horizon ?? 20;
        st.horizonRaw = String(st.horizon);
        st.selectedDay = 5;
        st.showCounter = false;
        updateSignedInPlace(true);
        return;
      }
    });

    render();
  }

  const BookTurnover = { mount, computeTurnover, judgeRange };
  window.BookTurnover = BookTurnover;
  globalThis.BookTurnover = BookTurnover;
})();
