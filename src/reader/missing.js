;(function (DATA) {
  "use strict";

  const MARGIN_CENTS = 3200; // 准时多卖 8 件 × 4 元 = 32 元
  const LATE_FEE_CENTS = 600; // 晚到另付 6 元
  const DEFAULT_FARE_CENTS = 2400; // 原运费 24 元

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  function gcd(a, b) {
    let x = Math.abs(a), y = Math.abs(b);
    while (y) { const t = x % y; x = y; y = t; }
    return x || 1;
  }

  function fmtYuanRaw(cents, fixed2) {
    const abs = Math.abs(cents);
    // 摊到八次时会出现半分钱，多留一位，免得 0.005 显示成 0.01。
    if (!Number.isInteger(cents)) return (abs / 100).toFixed(3);
    if (!fixed2 && abs % 100 === 0) return String(abs / 100);
    return (abs / 100).toFixed(2);
  }

  function fmtSigned(cents, fixed2) {
    if (cents > 0) return "+" + fmtYuanRaw(cents, fixed2);
    if (cents < 0) return "\u2212" + fmtYuanRaw(cents, fixed2);
    return fixed2 ? "0.00" : "0";
  }

  function fmtSignedYuan(cents, fixed2) {
    return fmtSigned(cents, fixed2) + " 元";
  }

  function fmtFare(cents) {
    return fmtYuanRaw(cents, cents % 100 !== 0) + " 元";
  }

  function signClass(cents) {
    if (cents > 0) return "pos";
    if (cents < 0) return "neg";
    return "";
  }

  function netCents(onTime, fareCents) {
    return onTime ? (MARGIN_CENTS - fareCents) : (-fareCents - LATE_FEE_CENTS);
  }

  function parseFareInput(raw) {
    const cleaned = String(raw || "").trim()
      .replace(/[¥￥元,\s]/g, "")
      .replace(/[。．]/g, ".");
    if (!cleaned) return { ok: false, error: "请输入 B 批运费（单位：元，例如 22 或 22.50）。" };
    if (/^-/.test(cleaned)) return { ok: false, error: "运费不能为负，请输入不小于 0 元的金额。" };
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      return { ok: false, error: "请输入非负数字，最小单位为分（最多两位小数）。" };
    }
    const parts = cleaned.split(".");
    const yuan = Number(parts[0]);
    const frac = (parts[1] || "").padEnd(2, "0");
    const cents = yuan * 100 + Number(frac);
    if (!Number.isSafeInteger(cents) || cents > 100000) {
      return { ok: false, error: "运费超出试算范围（0 至 1000 元），请核对后再试。" };
    }
    return { ok: true, cents };
  }

  function buildData() {
    const rows = Array.isArray(DATA?.rows) ? DATA.rows : [];
    const batchA = [];
    const batchB = [];
    const seen = new Set();
    for (const r of rows) {
      if (!r || seen.has(r.id)) return null;
      seen.add(r.id);
      const valid = (r.sent && (r.receipt === "准时" || r.receipt === "晚到")) ||
        (!r.sent && r.receipt === "");
      if (!valid) return null;
      const item = {
        batch: r.batch,
        id: r.id,
        sent: Boolean(r.sent),
        receipt: r.receipt
      };
      if (r.batch === "旧单") batchA.push(item);
      else if (r.batch === "抽签") batchB.push(item);
      else return null;
    }
    if (batchA.length !== 10 || batchB.length !== 8) return null;
    const aSent = batchA.filter(r => r.sent);
    const aBlank = batchA.filter(r => !r.sent);
    const bSent = batchB.filter(r => r.sent);
    const bBlank = batchB.filter(r => !r.sent);
    if (aBlank.length !== 4 || bSent.length !== 4 || bBlank.length !== 4) return null;
    return { batchA, batchB, aSent, aBlank, bSent, bBlank };
  }

  function computeA(parsed) {
    const fare = DEFAULT_FARE_CENTS;
    const onNet = netCents(true, fare);    // +800
    const lateNet = netCents(false, fare); // -3000
    const commonOn = parsed.aSent.filter(r => r.receipt === "准时").length;
    const commonLate = parsed.aSent.length - commonOn;
    const commonNet = commonOn * onNet + commonLate * lateNet; // +1000
    const blankCount = parsed.aBlank.length; // 4
    const rows = [];
    for (let k = 0; k <= blankCount; k++) {
      const extra = k * onNet + (blankCount - k) * lateNet;
      const total = commonNet + extra;
      rows.push({
        k,
        late: blankCount - k,
        extra,
        extraAvg: extra / blankCount,
        total,
        totalOn: commonOn + k,
        totalLate: commonLate + (blankCount - k)
      });
    }
    return {
      fare,
      onNet,
      lateNet,
      commonCount: parsed.aSent.length,
      commonOn,
      commonLate,
      commonNet,
      blankCount,
      rows,
      extraMin: rows[0].extra,
      extraMax: rows[rows.length - 1].extra,
      totalMin: rows[0].total,
      totalMax: rows[rows.length - 1].total
    };
  }

  function computeB(parsed, fareCents) {
    const onNet = netCents(true, fareCents);
    const lateNet = netCents(false, fareCents);
    const totalOps = parsed.batchB.length;   // 8
    const drawnCount = parsed.bSent.length;  // 4
    const undrawnCount = parsed.bBlank.length; // 4
    const onCount = parsed.bSent.filter(r => r.receipt === "准时").length; // 3
    const lateCount = drawnCount - onCount;  // 1
    const sampleNet = onCount * onNet + lateCount * lateNet;
    const perDrawnEst = sampleNet / drawnCount;  // 分母 4：每次合格机会估计（分）
    const totalEst = perDrawnEst * totalOps;     // 八次全发总增量估计（分）
    const divTotalActual = sampleNet / totalOps; // 直接除 8：本次只发 4 趟摊到 8 次的实际发生额（分）
    const boundLow = sampleNet + undrawnCount * lateNet;
    const boundHigh = sampleNet + undrawnCount * onNet;
    const g = gcd(drawnCount, totalOps);
    return {
      fareCents,
      onNet,
      lateNet,
      totalOps,
      drawnCount,
      undrawnCount,
      onCount,
      lateCount,
      sampleNet,
      perDrawnEst,
      totalEst,
      divTotalActual,
      boundLow,
      boundHigh,
      probText: `${drawnCount}/${totalOps}`,
      probSimple: `${drawnCount / g}/${totalOps / g}`
    };
  }

  // 真实比例尺：必含 0 元与区间上下界，左右各留 10% 留白以防端点圆点与 0 元标签碰边裁切
  function calcScale(low, high, pin) {
    const vals = [low, high, 0];
    if (pin !== null && pin !== undefined) vals.push(pin);
    const dataMin = Math.min(...vals);
    const dataMax = Math.max(...vals);
    const span = Math.max(100, dataMax - dataMin);
    const pad = span * 0.1;
    const minV = dataMin - pad;
    const maxV = dataMax + pad;
    const pos = v => Math.max(0, Math.min(100, ((v - minV) / (maxV - minV)) * 100));
    const left = pos(low);
    const right = pos(high);
    const zero = pos(0);
    const pinPos = pin === null || pin === undefined ? null : pos(pin);
    return { left, right, width: Math.max(0, right - left), zero, pinPos };
  }

  function defaultState() {
    return {
      aQ1: "",
      aQ2: "",
      aError: "",
      aUnlocked: false,
      aSelected: "",
      aK: null,
      bDivPick: "",
      bError: "",
      bOpened: false,
      bSelected: "",
      bFareCents: DEFAULT_FARE_CENTS,
      bFareText: "24",
      bFareError: ""
    };
  }

  function initState(state) {
    const def = defaultState();
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(state, k)) state[k] = v;
    }
    if (!Number.isSafeInteger(state.bFareCents) || state.bFareCents < 0) {
      state.bFareCents = DEFAULT_FARE_CENTS;
      state.bFareText = "24";
    }
    if (state.aK !== null && (!Number.isInteger(state.aK) || state.aK < 0 || state.aK > 4)) {
      state.aK = null;
    }
    return state;
  }

  function mount(article, lessonState) {
    if (!article) return;
    const parsed = buildData();
    const details = Array.from(article.querySelectorAll("details"));
    if (!parsed || details.length < 2) return;

    const state = initState(lessonState || {});
    const calcA = computeA(parsed);

    const boxA = document.createElement("section");
    boxA.className = "ms-lab ms-batch-a";
    boxA.id = "ms-batch-a";
    boxA.setAttribute("aria-label", "A 批旧单逐张翻看与假设试算");
    details[0].before(boxA);

    const boxB = document.createElement("section");
    boxB.className = "ms-lab ms-batch-b";
    boxB.id = "ms-batch-b";
    boxB.setAttribute("aria-label", "B 批抽签封袋与报价重算");
    details[1].before(boxB);

    function restoreFocus(container, focusKey) {
      if (!focusKey) return;
      const target = container.querySelector(`[data-ms-focus="${focusKey}"]`);
      if (target) target.focus({ preventScroll: true });
    }

    function renderA(focusKey) {
      const selItem = parsed.batchA.find(r => r.id === state.aSelected) || null;
      const curRow = state.aK === null ? null : calcA.rows[state.aK];

      const slipsHtml = parsed.batchA.map(r => {
        const isSel = selItem && r.id === selItem.id;
        const isBlank = !r.sent;
        const net = isBlank ? 0 : netCents(r.receipt === "准时", calcA.fare);
        const statusLine = isBlank ? "停发 · 签收留空" : ("已发 · " + r.receipt);
        const moneyLine = isBlank
          ? `<span class="ms-slip-unk">0 元 / 签收未知</span>`
          : `<span class="ms-slip-net ${signClass(net)}">${fmtSignedYuan(net)}</span>`;
        const roleTag = state.aUnlocked
          ? (isBlank ? `<span class="ms-slip-role is-new">待假设</span>` : `<span class="ms-slip-role is-cancel">共同对消</span>`)
          : "";
        const ariaDesc = isBlank
          ? `${r.id}，旧规则停发，当时净增 0 元，签收留空未知`
          : `${r.id}，旧规则已发，签收${r.receipt}，原账净增 ${fmtSignedYuan(net)}`;
        return `<button type="button" class="ms-slip${isBlank ? " is-blank" : ""}${isSel ? " is-active" : ""}${state.aUnlocked && !isBlank ? " is-crossed" : ""}" data-ms-action="a-select" data-ms-id="${r.id}" data-ms-focus="a-slip-${r.id}" aria-pressed="${Boolean(isSel)}" aria-label="${ariaDesc}">
          <span class="ms-slip-top"><b>${r.id}</b>${roleTag}</span>
          <span class="ms-slip-state">${statusLine}</span>
          ${moneyLine}
        </button>`;
      }).join("");

      let inspectorHtml = "";
      if (!selItem) {
        inspectorHtml = `<div class="ms-inspector is-empty" aria-live="polite">
          <p class="ms-inspector-empty">点上方任意一张单据（如 A01、A02、A04），逐张查看旧规则是否发车、签收栏和原账净增。</p>
        </div>`;
      } else {
        const selIsBlank = !selItem.sent;
        const selNet = selIsBlank ? 0 : netCents(selItem.receipt === "准时", calcA.fare);
        const selFormula = selIsBlank
          ? "旧规则未发车，当时账面净增确为 0 元；若发车会不会准时没有记录，签收栏保持留空（未知）。"
          : selItem.receipt === "准时"
            ? "32 元毛利 − 24 元运费 = +8 元。新旧两条规则都会发这一趟。"
            : "−24 元运费 − 6 元晚到费 = −30 元。新旧两条规则都会发这一趟。";
        inspectorHtml = `<div class="ms-inspector" aria-live="polite">
          <div class="ms-inspector-head">
            <strong>单据 ${selItem.id}</strong>
            <span class="ms-inspector-tag ${selIsBlank ? "is-blank" : ""}">${selIsBlank ? "停发 · 签收栏留空（未知）" : "已发 · 原账可确认"}</span>
          </div>
          <div class="ms-kv">
            <div><span>旧规则</span><b>${selIsBlank ? "停发（未出门）" : "发车"}</b></div>
            <div><span>签收栏</span><b>${selIsBlank ? "留空（未知）" : selItem.receipt}</b></div>
            <div><span>原账净增</span><b class="${selIsBlank ? "" : signClass(selNet)}">${selIsBlank ? "0 元（当时未发）" : fmtSignedYuan(selNet)}</b></div>
          </div>
          <p class="ms-inspector-explain">${selFormula}</p>
        </div>`;
      }

      const q1Correct = state.aQ1 === "cancel6";
      const q2Correct = state.aQ2 === "blank_unknown";

      let checkSummaryHtml = "";
      if (state.aUnlocked) {
        const q1Msg = q1Correct
          ? "第一问吻合：旧规则已发的 6 笔（5 准 1 晚，共 +10 元）新规则也会发，算「新减旧」时整组对消。"
          : "第一问核对：旧规则已发的 6 笔（A01、A03、A04、A06、A09、A10，共 +10 元）在新旧规则下都会发，算「新减旧」时整组对消。";
        const q2Msg = q2Correct
          ? "第二问吻合：A02、A05、A07、A08 停发记 0 元是当时账面结果，但「发了会不会准时」未知，不能填成晚到或 0。"
          : "第二问核对：停发时账面确有 0 元，但「发了会不会准时」没有签收记录。填成晚到等于强选最坏情形，填成 0 会把未知混成不赔不赚。";
        checkSummaryHtml = `<div class="ms-feedback${q1Correct && q2Correct ? " is-ok" : " is-note"}" role="status">
          <p><strong>原账已分清：</strong>共同 6 笔（+10 元）已对消；停发的 4 笔（A02、A05、A07、A08）签收仍为空白，只能在下方铅笔区做假设测算。</p>
          <ul><li>${q1Msg}</li><li>${q2Msg}</li></ul>
        </div>`;
      }

      let pencilHtml = "";
      if (state.aUnlocked) {
        const scA = calcScale(calcA.extraMin, calcA.extraMax, curRow ? curRow.extra : null);

        const kButtons = calcA.rows.map(r => {
          const on = state.aK === r.k;
          return `<button type="button" class="ms-kbtn${on ? " is-on" : ""}" data-ms-action="a-k" data-ms-k="${r.k}" data-ms-focus="a-k-${r.k}" aria-pressed="${on}">
            <b>k = ${r.k}</b>
            <span>${r.k} 准 ${r.late} 晚</span>
          </button>`;
        }).join("");

        const tableRows = calcA.rows.map(r => {
          const on = state.aK === r.k;
          const extraText = r.extra > 0 ? `${fmtSignedYuan(r.extra)}（划算）` : fmtSignedYuan(r.extra);
          return `<tr class="${on ? "is-current" : ""}">
            <td><strong>${r.k} 准 ${r.late} 晚</strong></td>
            <td class="num ${signClass(r.extra)}">${extraText}</td>
            <td class="num ${signClass(r.total)}">${fmtSignedYuan(r.total)}</td>
          </tr>`;
        }).join("");

        const formulaHtml = curRow
          ? `<div class="ms-formula-line">
              <span>当前假设 <strong>k = ${curRow.k}（${curRow.k} 准 ${curRow.late} 晚）</strong>：</span>
              <code>${curRow.k} × (+8) + ${curRow.late} × (−30) = 38 × ${curRow.k} − 120 = ${fmtSignedYuan(curRow.extra)}</code>
            </div>`
          : `<div class="ms-formula-line">
              <span>点上方 <strong>k = 0 至 4</strong> 任一假设，查看该情形下的算式与两栏并读；上方 4 张停发单的签收栏始终保持空白。</span>
            </div>`;

        pencilHtml = `<div class="ms-pencil" aria-label="A 批铅笔假设测算区">
          <div class="ms-pencil-head">
            <h4>铅笔假设区 · 试算原停发的 4 趟（不改动上方原账）</h4>
            <span class="ms-pencil-badge">A 批运费固定 24 元 · 准时 +8 元 / 晚到 −30 元</span>
          </div>
          <div class="ms-kgrid" role="group" aria-label="选择原停发 4 趟假设准时趟数 k">${kButtons}</div>
          ${formulaHtml}
          <div class="ms-dual-read" aria-label="新增增量与十趟全单总账并读">
            <div class="ms-dual-col is-primary">
              <span class="ms-dual-label">换规则额外增量（新减旧 · 新增 4 趟）</span>
              <strong class="ms-dual-val ${curRow ? signClass(curRow.extra) : ""}">${curRow ? fmtSignedYuan(curRow.extra) : "−120 到 +32 元"}</strong>
              <span class="ms-dual-sub">${curRow ? `当前 ${curRow.k} 准 ${curRow.late} 晚；可能范围：−120 到 +32 元` : "共同 6 笔（+10 元）已对消；点上方 k 查看单档"}</span>
            </div>
            <div class="ms-dual-col is-total">
              <span class="ms-dual-label">新规则十趟全单总账（共同 6 趟 + 新增 4 趟）</span>
              <strong class="ms-dual-val ${curRow ? signClass(curRow.total) : ""}">${curRow ? fmtSignedYuan(curRow.total) : "−110 到 +42 元"}</strong>
              <span class="ms-dual-sub">${curRow ? `共同 6 笔 +10 元 + 新增 ${fmtSignedYuan(curRow.extra)}；全单范围：−110 到 +42 元` : "含共同 6 笔已确认的 +10 元，与额外增量分开看"}</span>
            </div>
          </div>
          <div class="ms-scale-block" data-ms-scale="a">
            <div class="ms-scale-head">
              <span>换规则额外增量标尺（比例含 0 元）</span>
              <span class="ms-scale-cur">${curRow ? `<i class="ms-dot-sw ${curRow.extra === 0 ? "is-zero" : signClass(curRow.extra)}" aria-hidden="true"></i>当前 k = ${curRow.k}：<strong>${fmtSignedYuan(curRow.extra)}</strong>` : "点上方 k 在尺上标出对应位置"}</span>
            </div>
            <div class="ms-scale-bounds">
              <span><i class="ms-edge-sw is-low" aria-hidden="true"></i>下界（k=0）：<strong>−120 元</strong></span>
              <span>上界（k=4）：<strong>+32 元</strong><i class="ms-edge-sw is-high" aria-hidden="true"></i></span>
            </div>
            <div class="ms-scale-track" aria-hidden="true">
              <span class="ms-scale-span" style="left:${scA.left.toFixed(3)}%;width:${scA.width.toFixed(3)}%"></span>
              <span class="ms-scale-zero" style="left:${scA.zero.toFixed(3)}%"></span>
              ${curRow ? `<span class="ms-scale-pin ${curRow.extra === 0 ? "is-zero" : signClass(curRow.extra)}" style="left:${scA.pinPos.toFixed(3)}%"></span>` : ""}
            </div>
            <div class="ms-scale-zero-axis">
              <span class="ms-zero-label" style="left:${scA.zero.toFixed(3)}%">0 元</span>
            </div>
          </div>
          <div class="ms-mini-table-wrap">
            <table class="ms-mini-table">
              <thead><tr><th>新增 4 趟</th><th class="num">额外增量</th><th class="num">十趟总账</th></tr></thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>
          <p class="ms-guard-note">−120 到 +32 元是与旧账相容的<strong>可能范围（上下界）</strong>，不是置信区间，也没有给任何 k 分配概率。只有四趟全准（k = 4）才比旧规则多赚；三准一晚（k = 3）时额外增量仍为 <strong>−6 元</strong>（十趟全单 +4 元，比旧规则的 +10 元少赚 6 元）。</p>
        </div>`;
      }

      boxA.innerHTML = `
        <header class="ms-head">
          <div>
            <h3>A 批 · 旧单登记台（10 张单据）</h3>
            <p class="ms-sub">运费 24 元（准时 +8 元，晚到 −30 元，停发 0 元）· 逐张翻看后先辨别已知与空白</p>
          </div>
          <button type="button" class="ms-reset-btn" data-ms-action="reset-all" data-ms-focus="reset-a">重置本题</button>
        </header>
        <div class="ms-legend" aria-hidden="true">
          <span><i class="ms-sw is-sent"></i>实线框：旧规则已发（有签收）</span>
          <span><i class="ms-sw is-blank"></i>虚线框：旧规则停发（当时 0 元，签收留空）</span>
        </div>
        <div class="ms-slips" role="group" aria-label="逐张翻看 A 批 10 张旧单">${slipsHtml}</div>
        ${inspectorHtml}
        <div class="ms-gate">
          <h4>先辨别原账里的空白、零和共同项</h4>
          <fieldset class="ms-q">
            <legend>1. 算「新规则（全发）减 旧规则」时，哪几张共同项会对消？</legend>
            <div class="ms-opts">
              <label class="ms-opt"><input type="radio" name="ms-a-q1" value="cancel6" data-ms-focus="a-q1-cancel6"${state.aQ1 === "cancel6" ? " checked" : ""}><span>旧规则已发的 6 笔，新旧都要发，算差时整组对消</span></label>
              <label class="ms-opt"><input type="radio" name="ms-a-q1" value="only5" data-ms-focus="a-q1-only5"${state.aQ1 === "only5" ? " checked" : ""}><span>只对消 5 笔准时单，晚到那 1 笔留进差额</span></label>
              <label class="ms-opt"><input type="radio" name="ms-a-q1" value="none" data-ms-focus="a-q1-none"${state.aQ1 === "none" ? " checked" : ""}><span>10 笔都不能对消，全单混在一起算差额</span></label>
            </div>
          </fieldset>
          <fieldset class="ms-q">
            <legend>2. 停发的 4 笔账面记 0 元、签收栏留空，怎么区分「零」和「空白」？</legend>
            <div class="ms-opts">
              <label class="ms-opt"><input type="radio" name="ms-a-q2" value="blank_unknown" data-ms-focus="a-q2-blank_unknown"${state.aQ2 === "blank_unknown" ? " checked" : ""}><span>当时未发净增确为 0 元，但「若发车会不会准时」是空白未知，不能补填</span></label>
              <label class="ms-opt"><input type="radio" name="ms-a-q2" value="as_late" data-ms-focus="a-q2-as_late"${state.aQ2 === "as_late" ? " checked" : ""}><span>没签收就按晚到（−30 元）直接写进原账</span></label>
              <label class="ms-opt"><input type="radio" name="ms-a-q2" value="as_zero" data-ms-focus="a-q2-as_zero"${state.aQ2 === "as_zero" ? " checked" : ""}><span>空白就是 0，发了车净增也是 0 元</span></label>
            </div>
          </fieldset>
          <div class="ms-actions">
            <button type="button" class="ms-primary-btn" data-ms-action="a-unlock" data-ms-focus="a-unlock">${state.aUnlocked ? "重新核对两项判断" : "核对判断，打开铅笔假设区"}</button>
            <span class="ms-hint">${state.aUnlocked ? "在下方试算 k = 0 至 4，上方 10 张原账单据保持不动。" : "先完成两项辨别，再变动未观测假设。"}</span>
          </div>
          ${state.aError ? `<p class="ms-alert" role="alert">${esc(state.aError)}</p>` : ""}
          ${checkSummaryHtml}
        </div>
        ${pencilHtml}`;

      restoreFocus(boxA, focusKey);
    }

    function renderB(focusKey) {
      const calcB = computeB(parsed, state.bFareCents);
      const selItem = parsed.batchB.find(r => r.id === state.bSelected) || null;

      // 封袋未揭开前，不向 DOM、类名、ARIA 或文本泄露哪 4 张被抽中或签收结果
      const bagHtml = parsed.batchB.map(r => {
        const isSel = selItem && r.id === selItem.id;
        if (!state.bOpened) {
          return `<button type="button" class="ms-slip is-sealed${isSel ? " is-active" : ""}" data-ms-action="b-select" data-ms-id="${r.id}" data-ms-focus="b-slip-${r.id}" aria-pressed="${Boolean(isSel)}" aria-label="${r.id}，合格机会，抽中概率 ${calcB.probText}，尚未揭封">
            <span class="ms-slip-top"><b>${r.id}</b><span class="ms-slip-role">折起封存</span></span>
            <span class="ms-slip-state">合格机会 · 概率 ${calcB.probText}</span>
            <span class="ms-slip-unk">停发基准 0 元</span>
          </button>`;
        }
        const isDrawn = r.sent;
        const net = isDrawn ? netCents(r.receipt === "准时", calcB.fareCents) : 0;
        const ariaDesc = isDrawn
          ? `${r.id}，已抽中发车，签收${r.receipt}，按 ${fmtFare(calcB.fareCents)} 核算净增 ${fmtSignedYuan(net)}`
          : `${r.id}，未抽中停发，净增 0 元，签收留空未知`;
        return `<button type="button" class="ms-slip${isDrawn ? " is-drawn" : " is-blank"}${isSel ? " is-active" : ""}" data-ms-action="b-select" data-ms-id="${r.id}" data-ms-focus="b-slip-${r.id}" aria-pressed="${Boolean(isSel)}" aria-label="${ariaDesc}">
          <span class="ms-slip-top"><b>${r.id}</b><span class="ms-slip-role ${isDrawn ? "is-new" : ""}">${isDrawn ? "已抽中" : "未抽中"}</span></span>
          <span class="ms-slip-state">${isDrawn ? ("发车 · " + r.receipt) : "停发 · 签收留空"}</span>
          ${isDrawn ? `<span class="ms-slip-net ${signClass(net)}">${fmtSignedYuan(net)}</span>` : `<span class="ms-slip-unk">0 元 / 签收未知</span>`}
        </button>`;
      }).join("");

      let inspectorHtml = "";
      if (!selItem) {
        inspectorHtml = `<div class="ms-inspector is-empty" aria-live="polite">
          <p class="ms-inspector-empty">${state.bOpened ? "点上方任意一张单据（抽中或未抽中），查看本趟算式与留空状态。" : "八张折起纸条均符合安全和调货条件，抽中概率都是 4/8。点任一张查看签前记录。"}</p>
        </div>`;
      } else if (!state.bOpened) {
        inspectorHtml = `<div class="ms-inspector" aria-live="polite">
          <div class="ms-inspector-head">
            <strong>折起纸条 ${selItem.id}</strong>
            <span class="ms-inspector-tag">抽中概率 ${calcB.probText}（${calcB.probSimple}）</span>
          </div>
          <div class="ms-kv">
            <div><span>安全与调货资格</span><b>合格（8 个机会之一）</b></div>
            <div><span>旧规则基准</span><b>停发 · 0 元</b></div>
            <div><span>抽中与签收</span><b>封袋未揭</b></div>
          </div>
          <p class="ms-inspector-explain">八张相同纸条洗匀后不放回一次抽四张，上路前锁定名单，不挑天气、不事后换号。</p>
        </div>`;
      } else {
        const isDrawn = selItem.sent;
        const net = isDrawn ? netCents(selItem.receipt === "准时", calcB.fareCents) : 0;
        const detailFormula = isDrawn
          ? (selItem.receipt === "准时"
            ? `32 元毛利 − ${fmtFare(calcB.fareCents)}运费 = ${fmtSignedYuan(net)}。该单抽中概率 4/8，推算 8 次全发时代表 2 次合格机会。`
            : `−${fmtFare(calcB.fareCents)}运费 − 6 元晚到费 = ${fmtSignedYuan(net)}。该单抽中概率 4/8，推算 8 次全发时代表 2 次合格机会。`)
          : `未被抽中，本次按基准停发（0 元），签收栏永远留空（未知），不虚构结果。算八次全发上下界时，本机会最坏 ${fmtSignedYuan(calcB.lateNet)}、最好 ${fmtSignedYuan(calcB.onNet)}。`;
        inspectorHtml = `<div class="ms-inspector" aria-live="polite">
          <div class="ms-inspector-head">
            <strong>单据 ${selItem.id}</strong>
            <span class="ms-inspector-tag ${isDrawn ? "" : "is-blank"}">${isDrawn ? ("锁定抽中 · " + selItem.receipt) : "未抽中 · 签收留空（未知）"}</span>
          </div>
          <div class="ms-kv">
            <div><span>抽中与发车</span><b>4/8 · ${isDrawn ? "已抽中发车" : "未抽中停发"}</b></div>
            <div><span>签收栏</span><b>${isDrawn ? selItem.receipt : "留空（未知）"}</b></div>
            <div><span>按 ${fmtFare(calcB.fareCents)} 核算</span><b class="${isDrawn ? signClass(net) : ""}">${isDrawn ? fmtSignedYuan(net) : "0 元（未抽中）"}</b></div>
          </div>
          <p class="ms-inspector-explain">${detailFormula}</p>
        </div>`;
      }

      let afterOpenHtml = "";
      if (state.bOpened) {
        const divCorrect = state.bDivPick === "4";
        const divFeedback = divCorrect
          ? "分母判断吻合：估计「八次全发时平均每次的净增」用抽中张数 4 作分母；每张抽中单代表 2 次机会，8 次总估计等于 2 × 样本合计。"
          : "分母核对：把 4 张样本合计直接除以 8，算出的是「本次只发 4 趟、另 4 趟停发时摊到 8 个机会的实际净增」（默认 24 元下为 −0.75 元/次），会把 4 个未抽中机会错当成发车净增 0 元。估计 8 次全发均值应除以抽中张数 4。";

        const scB = calcScale(calcB.boundLow, calcB.boundHigh, calcB.totalEst);
        const isChangedFare = calcB.fareCents !== DEFAULT_FARE_CENTS;

        // 报价按键只写价，不提前剧透哪个是打平线
        const presets = [
          { cents: 2400, label: "24 元" },
          { cents: 2250, label: "22.50 元" },
          { cents: 2249, label: "22.49 元" },
          { cents: 2200, label: "22 元" }
        ];
        const presetHtml = presets.map(p => {
          const on = calcB.fareCents === p.cents;
          return `<button type="button" class="ms-preset${on ? " is-on" : ""}" data-ms-action="b-fare-preset" data-ms-cents="${p.cents}" data-ms-focus="b-fare-${p.cents}" aria-pressed="${on}">${p.label}</button>`;
        }).join("");

        const statusVerdict = calcB.sampleNet > 0
          ? `样本 ${fmtSignedYuan(calcB.sampleNet)}`
          : calcB.sampleNet === 0
            ? "样本 0 元（打平）"
            : `样本 ${fmtSignedYuan(calcB.sampleNet)}`;

        afterOpenHtml = `
          <div class="ms-feedback${divCorrect ? " is-ok" : " is-note"}" role="status">
            <p><strong>封袋已揭：</strong>抽中 B02（准时）、B03（准时）、B06（晚到）、B08（准时），共 <strong>${calcB.onCount} 准 ${calcB.lateCount} 晚</strong>；B01、B04、B05、B07 未抽中，签收保持留空。</p>
            <p>${divFeedback}</p>
          </div>
          <div class="ms-b-results" aria-label="B 批样本、估计与全发上下界对照">
            <div class="ms-b-head">
              <h4>抽中 4 趟实发、估计与全发可能范围</h4>
              <span class="ms-b-fare-tag">当前 B 批运费：<strong>${fmtFare(calcB.fareCents)}</strong>（${statusVerdict}）</span>
            </div>
            <div class="ms-formula-line">
              <span>已抽中 4 趟（3 准 1 晚）：</span>
              <code>3 × (${fmtSignedYuan(calcB.onNet)}) + 1 × (${fmtSignedYuan(calcB.lateNet)}) = ${fmtSignedYuan(calcB.sampleNet)}</code>
            </div>
            <div class="ms-dual-read" aria-label="全发点估计与相容上下界并读">
              <div class="ms-dual-col is-primary">
                <span class="ms-dual-label">八次全发点估计（分母 4 → 推算 8 次）</span>
                <strong class="ms-dual-val ${signClass(calcB.totalEst)}">${fmtSignedYuan(calcB.totalEst)}</strong>
                <span class="ms-dual-sub">每次估计：${fmtSignedYuan(calcB.sampleNet)} ÷ 4 = <b>${fmtSignedYuan(calcB.perDrawnEst, true)}/次</b>（每张抽中单代表 2 次机会）</span>
              </div>
              <div class="ms-dual-col is-bound">
                <span class="ms-dual-label">八次全发可能范围（上下界，非置信区间）</span>
                <strong class="ms-dual-val">${fmtSignedYuan(calcB.boundLow)} 至 ${fmtSignedYuan(calcB.boundHigh)}</strong>
                <span class="ms-dual-sub">另 4 张全晚 ${fmtSignedYuan(calcB.boundLow)}，全准 ${fmtSignedYuan(calcB.boundHigh)}，未分配概率</span>
              </div>
            </div>
            <div class="ms-split-ledger">
              <div class="ms-ledger-row">
                <div class="ms-ledger-meta">
                  <strong>直接除以 8 的含义（不是全发估计）</strong>
                  <span>${fmtSignedYuan(calcB.sampleNet)} ÷ 8 = <b>${fmtSignedYuan(calcB.divTotalActual, true)}/次</b> —— 这是本次只发 4 趟、另 4 趟停发记 0 元时，摊到 8 个机会的实际已发生净增。</span>
                </div>
                <div class="ms-ledger-val ${signClass(calcB.divTotalActual)}">${fmtSignedYuan(calcB.divTotalActual, true)}<small>/次</small></div>
              </div>
            </div>
            <div class="ms-scale-block" data-ms-scale="b">
              <div class="ms-scale-head">
                <span>八次全发标尺：点估计（圆点）与上下界（区间带）</span>
                <span class="ms-scale-cur"><i class="ms-dot-sw ${calcB.totalEst === 0 ? "is-zero" : signClass(calcB.totalEst)}" aria-hidden="true"></i>点估计：<strong>${calcB.totalEst === 0 ? "0 元（打平线）" : fmtSignedYuan(calcB.totalEst)}</strong></span>
              </div>
              <div class="ms-scale-bounds">
                <span><i class="ms-edge-sw is-low" aria-hidden="true"></i>下界（未抽全晚）：<strong>${fmtSignedYuan(calcB.boundLow)}</strong></span>
                <span>上界（未抽全准）：<strong>${fmtSignedYuan(calcB.boundHigh)}</strong><i class="ms-edge-sw is-high" aria-hidden="true"></i></span>
              </div>
              <div class="ms-scale-track" aria-hidden="true">
                <span class="ms-scale-span" style="left:${scB.left.toFixed(3)}%;width:${scB.width.toFixed(3)}%"></span>
                <span class="ms-scale-zero" style="left:${scB.zero.toFixed(3)}%"></span>
                <span class="ms-scale-pin ${calcB.totalEst === 0 ? "is-zero" : signClass(calcB.totalEst)}" style="left:${scB.pinPos.toFixed(3)}%"></span>
              </div>
              <div class="ms-scale-zero-axis">
                <span class="ms-zero-label" style="left:${scB.zero.toFixed(3)}%">0 元</span>
              </div>
            </div>
            <p class="ms-guard-note">点估计 <strong>${fmtSignedYuan(calcB.totalEst)}</strong>（每次 ${fmtSignedYuan(calcB.perDrawnEst, true)}）来自 4/8 等概率锁定抽样；<strong>${fmtSignedYuan(calcB.boundLow)} 至 ${fmtSignedYuan(calcB.boundHigh)}</strong> 是与已知 4 张签收相容的上下界，不是置信区间，也不能用来还原 A 批的四个空白。</p>
          </div>

          <div class="ms-fare-box" aria-label="只改 B 批运费报价重算">
            <div class="ms-fare-head">
              <h4>只改 B 批运费重算（A 批仍按 24 元不变）</h4>
              <span class="ms-fare-be">晚到费仍为 6 元 · 选一档报价或自填元数试算</span>
            </div>
            <div class="ms-presets" role="group" aria-label="切换 B 批运费">${presetHtml}</div>
            <div class="ms-fare-ctrl">
              <div class="ms-stepper">
                <button type="button" class="ms-step-btn" data-ms-action="b-fare-step" data-ms-delta="-50" data-ms-focus="b-fare-minus" aria-label="B 批运费减 0.50 元"${calcB.fareCents < 50 ? " disabled" : ""}>−0.50</button>
                <div class="ms-fare-input-wrap">
                  <label for="ms-b-fare-input">B 批运费（元）</label>
                  <input id="ms-b-fare-input" type="text" inputmode="decimal" value="${esc(state.bFareText)}" data-ms-role="fare-input" data-ms-focus="b-fare-input" aria-invalid="${state.bFareError ? "true" : "false"}"${state.bFareError ? ' aria-describedby="ms-b-fare-err"' : ""}>
                </div>
                <button type="button" class="ms-step-btn" data-ms-action="b-fare-step" data-ms-delta="50" data-ms-focus="b-fare-plus" aria-label="B 批运费加 0.50 元"${calcB.fareCents > 99950 ? " disabled" : ""}>+0.50</button>
              </div>
              <div class="ms-fare-btns">
                <button type="button" class="ms-primary-btn" data-ms-action="b-fare-apply" data-ms-focus="b-fare-apply">重算 B 批</button>
                <button type="button" class="ms-secondary-btn" data-ms-action="b-fare-reset" data-ms-focus="b-fare-reset"${!isChangedFare && !state.bFareError ? " disabled" : ""}>恢复 24 元</button>
              </div>
            </div>
            ${state.bFareError ? `<p id="ms-b-fare-err" class="ms-alert" role="alert">${esc(state.bFareError)}</p>` : ""}
            <p class="ms-fare-scope">本次仅重算 B 批四张已抽中单，A 批旧单仍按 24 元核算、无任何变化。重算假定原车原路且签收时间不变；若降价来自改走慢路，不能直接复用这四张签收单。</p>
          </div>`;
      }

      boxB.innerHTML = `
        <header class="ms-head">
          <div>
            <h3>B 批 · 抽签封袋（8 个合格机会，锁抽 4 张）</h3>
            <p class="ms-sub">每张纸条抽中概率 4/8（不放回），旧规则停发基准为 0 元</p>
          </div>
          <button type="button" class="ms-reset-btn" data-ms-action="reset-all" data-ms-focus="reset-b">重置本题</button>
        </header>
        <div class="ms-bag" role="group" aria-label="逐张查看 B 批 8 张抽签纸条">${bagHtml}</div>
        ${inspectorHtml}
        <div class="ms-gate">
          <h4>揭封前先选分母</h4>
          <fieldset class="ms-q">
            <legend>只拿到 4 张抽中单的签收结果时，估计「8 次都发车时平均每次的净增」该用哪个数作分母？</legend>
            <div class="ms-opts ms-opts-2">
              <label class="ms-opt"><input type="radio" name="ms-b-div" value="4" data-ms-focus="b-div-4"${state.bDivPick === "4" ? " checked" : ""}><span>除以抽中张数 4</span></label>
              <label class="ms-opt"><input type="radio" name="ms-b-div" value="8" data-ms-focus="b-div-8"${state.bDivPick === "8" ? " checked" : ""}><span>除以总机会数 8</span></label>
            </div>
          </fieldset>
          <div class="ms-actions">
            <button type="button" class="ms-primary-btn" data-ms-action="b-open" data-ms-focus="b-open">${state.bOpened ? "已揭开抽签封袋（4 抽中 / 4 留空）" : "揭开锁定抽签封袋"}</button>
            <span class="ms-hint">${state.bOpened ? "点上方任意单据翻看，或在下方改动 B 批运费。" : "选好分母后揭封，查看锁定的 4 张签收单。"}</span>
          </div>
          ${state.bError ? `<p class="ms-alert" role="alert">${esc(state.bError)}</p>` : ""}
        </div>
        ${afterOpenHtml}`;

      restoreFocus(boxB, focusKey);
    }

    function applyFareFromInput(focusKey) {
      const input = boxB.querySelector('[data-ms-role="fare-input"]');
      const raw = input ? input.value : state.bFareText;
      state.bFareText = raw;
      const res = parseFareInput(raw);
      if (!res.ok) {
        state.bFareError = res.error;
        renderB("b-fare-input");
        return;
      }
      state.bFareError = "";
      state.bFareCents = res.cents;
      state.bFareText = fmtYuanRaw(res.cents, res.cents % 100 !== 0);
      renderB(focusKey || "b-fare-apply");
    }

    function resetBatch(focusKey) {
      // 两批各自重来，另一批的作答留着。
      const batch = focusKey === "reset-a" ? "a" : "b";
      for (const [k, v] of Object.entries(defaultState())) if (k[0] === batch) state[k] = v;
      if (batch === "a") renderA(focusKey); else renderB(focusKey);
    }

    function clearAlert(box, key) {
      state[key] = "";
      box.querySelector(".ms-gate .ms-alert")?.remove();
    }

    boxA.addEventListener("change", e => {
      const el = e.target;
      if (el.name === "ms-a-q1") {
        state.aQ1 = el.value;
        clearAlert(boxA, "aError");
        if (state.aUnlocked) renderA(el.dataset.msFocus);
      } else if (el.name === "ms-a-q2") {
        state.aQ2 = el.value;
        clearAlert(boxA, "aError");
        if (state.aUnlocked) renderA(el.dataset.msFocus);
      }
    });

    boxA.addEventListener("click", e => {
      const btn = e.target.closest("[data-ms-action]");
      if (!btn || !boxA.contains(btn)) return;
      e.stopPropagation();
      const act = btn.dataset.msAction;
      if (act === "a-select") {
        state.aSelected = btn.dataset.msId;
        renderA(btn.dataset.msFocus);
      } else if (act === "a-unlock") {
        if (!state.aQ1 || !state.aQ2) {
          state.aError = "请先完成上方两项辨别，再打开铅笔假设区。";
          renderA("a-unlock");
          return;
        }
        state.aError = "";
        state.aUnlocked = true;
        renderA("a-unlock");
      } else if (act === "a-k") {
        state.aK = Number(btn.dataset.msK);
        renderA(btn.dataset.msFocus);
      } else if (act === "reset-all") {
        resetBatch("reset-a");
      }
    });

    boxB.addEventListener("change", e => {
      const el = e.target;
      if (el.name === "ms-b-div") {
        state.bDivPick = el.value;
        clearAlert(boxB, "bError");
        if (state.bOpened) renderB(el.dataset.msFocus);
      }
    });

    boxB.addEventListener("input", e => {
      const el = e.target;
      if (el.dataset.msRole === "fare-input") {
        state.bFareText = el.value;
        if (state.bFareError) {
          const check = parseFareInput(el.value);
          if (check.ok) {
            state.bFareError = "";
            el.setAttribute("aria-invalid", "false");
            const errEl = boxB.querySelector("#ms-b-fare-err");
            if (errEl) errEl.remove();
          }
        }
      }
    });

    // 中文 IME 组词回车防误发
    boxB.addEventListener("keydown", e => {
      if (e.target.dataset.msRole !== "fare-input") return;
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229 || e.repeat) return;
      applyFareFromInput("b-fare-input");
    });

    boxB.addEventListener("click", e => {
      const btn = e.target.closest("[data-ms-action]");
      if (!btn || !boxB.contains(btn)) return;
      e.stopPropagation();
      const act = btn.dataset.msAction;
      if (act === "b-select") {
        state.bSelected = btn.dataset.msId;
        renderB(btn.dataset.msFocus);
      } else if (act === "b-open") {
        if (!state.bDivPick) {
          state.bError = "请先在上方选一个分母，再揭开锁定抽签封袋。";
          renderB("b-open");
          return;
        }
        state.bError = "";
        state.bOpened = true;
        renderB("b-open");
      } else if (act === "b-fare-preset") {
        const cents = Number(btn.dataset.msCents);
        state.bFareCents = cents;
        state.bFareText = fmtYuanRaw(cents, cents % 100 !== 0);
        state.bFareError = "";
        renderB(btn.dataset.msFocus);
      } else if (act === "b-fare-step") {
        const next = Math.max(0, Math.min(100000, state.bFareCents + Number(btn.dataset.msDelta)));
        state.bFareCents = next;
        state.bFareText = fmtYuanRaw(next, next % 100 !== 0);
        state.bFareError = "";
        renderB(btn.dataset.msFocus);
      } else if (act === "b-fare-apply") {
        applyFareFromInput("b-fare-apply");
      } else if (act === "b-fare-reset") {
        state.bFareCents = DEFAULT_FARE_CENTS;
        state.bFareText = "24";
        state.bFareError = "";
        renderB("b-fare-reset");
      } else if (act === "reset-all") {
        resetBatch("reset-b");
      }
    });

    renderA();
    renderB();
  }

  window.BookMissing = { mount };
})(/*MISSING_DATA*/);
