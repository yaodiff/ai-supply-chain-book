;(function (DATA) {
  "use strict";

  const MARGIN_CENTS = BigInt(DATA.marginCents);   // 3200 分 = 8 件 × 4 元
  const LATE_CENTS = BigInt(DATA.lateCents);       // 600 分 = 6 元
  const BASE_FARE_CENTS = BigInt(DATA.baseFareCents); // 2400 分 = 24.00 元
  const SPREAD_CENTS = MARGIN_CENTS + LATE_CENTS;  // 3800 分 = 38 元
  const INIT_W = BigInt(DATA.initWhite);           // 4 白
  const INIT_B = BigInt(DATA.initBlack);           // 1 黑
  const INIT_TOTAL = INIT_W + INIT_B;              // 5 枚起始筹码
  const FIXED_NUM = BigInt(DATA.fixedNum);         // 4
  const FIXED_DEN = BigInt(DATA.fixedDen);         // 5
  const RECEIPTS = DATA.receipts;                  // [{ day: 1..10, onTime: boolean }]
  const MAX_FARE_CENTS = 4000;                     // 40.00 元交互上限

  const PRESETS = [
    { cents: 2400, label: "24.00 元" },
    { cents: 2380, label: "23.80 元" },
    { cents: 2385, label: "23.85 元" },
    { cents: 2386, label: "23.86 元" },
    { cents: 2440, label: "24.40 元" }
  ];

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  function absBig(x) {
    return x < 0n ? -x : x;
  }

  function gcdBig(a, b) {
    let x = absBig(a), y = absBig(b);
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x === 0n ? 1n : x;
  }

  function frac(num, den) {
    if (den < 0n) { num = -num; den = -den; }
    const g = gcdBig(num, den);
    return { n: num / g, d: den / g };
  }

  function addFrac(a, b) {
    return frac(a.n * b.d + b.n * a.d, a.d * b.d);
  }

  // BigInt 定点四舍五入格式化，仅在展示时做除法
  function fmtRational(n, d, decimals, signed) {
    const neg = n < 0n;
    const absN = neg ? -n : n;
    const scale = 10n ** BigInt(decimals);
    const scaled = (absN * scale * 2n + d) / (2n * d);
    const intPart = scaled / scale;
    const fracPart = scaled % scale;
    const signStr = neg ? "\u2212" : (signed && n > 0n ? "+" : "");
    if (decimals === 0) return signStr + intPart.toString();
    return signStr + intPart.toString() + "." + fracPart.toString().padStart(decimals, "0");
  }

  function fmtCents(cents, signed, trimZero) {
    const bi = typeof cents === "bigint" ? cents : BigInt(Math.round(cents));
    const neg = bi < 0n;
    const absV = neg ? -bi : bi;
    const yuan = absV / 100n;
    const rem = absV % 100n;
    const sign = neg ? "\u2212" : (signed && bi > 0n ? "+" : "");
    if (trimZero && rem === 0n) return sign + yuan.toString();
    return sign + yuan.toString() + "." + rem.toString().padStart(2, "0");
  }

  function fmtFracYuan(evCentsFrac, signed) {
    // evCentsFrac 表示分的有理数，转成元的有理数即分母乘 100
    const y = frac(evCentsFrac.n, evCentsFrac.d * 100n);
    const sign = y.n < 0n ? "\u2212" : (signed && y.n > 0n ? "+" : "");
    const an = absBig(y.n);
    if (y.d === 1n) return sign + an.toString() + " 元";
    return `${sign}${an}/${y.d} 元`;
  }

  function fmtPct(pNum, pDen) {
    return fmtRational(pNum * 100n, pDen, 2, false) + "%";
  }

  // 计算一条规则在给定末日车费（分）下的完整十天回放，全程精确分与 BigInt 有理数
  function computeReplay(lastFareCentsNum) {
    const lastFare = BigInt(lastFareCentsNum);
    const rules = {};

    for (const key of ["fixed", "update"]) {
      const daily = [];
      let priorHits = 0n;
      let brierSum = { n: 0n, d: 1n };
      let totalCents = 0n;
      let first8Cents = 0n;
      let sentCount = 0;

      for (let i = 0; i < RECEIPTS.length; i++) {
        const rec = RECEIPTS[i];
        const day = rec.day;
        const fare = i === RECEIPTS.length - 1 ? lastFare : BASE_FARE_CENTS;
        const rawNum = key === "fixed" ? FIXED_NUM : INIT_W + priorHits;
        const rawDen = key === "fixed" ? FIXED_DEN : INIT_TOTAL + BigInt(i);
        const p = frac(rawNum, rawDen);

        // 签前预期净增（分）= (3800 * p.n - (600 + fare) * p.d) / p.d
        const evCents = frac(SPREAD_CENTS * p.n - (LATE_CENTS + fare) * p.d, p.d);
        const isTie = evCents.n === 0n;
        const send = evCents.n > 0n;

        // 打平车费（分）= 3800 * p.n / p.d - 600
        const beCents = frac(SPREAD_CENTS * p.n - LATE_CENTS * p.d, p.d);
        // 按分报价严格盈利的最高车费（分）
        let maxFareCents;
        if (beCents.n <= 0n) {
          maxFareCents = 0n;
        } else if (beCents.n % beCents.d === 0n) {
          maxFareCents = beCents.n / beCents.d - 1n;
        } else {
          maxFareCents = beCents.n / beCents.d;
        }

        // 独立试运线当日结果（不依赖本规则是否发车）
        const y = rec.onTime ? 1n : 0n;
        const trialGainCents = rec.onTime ? (MARGIN_CENTS - fare) : -(fare + LATE_CENTS);
        const gainCents = send ? trialGainCents : 0n;

        // 当日平方误差 (p - y)^2
        const errDiff = p.n - y * p.d;
        const sqErr = frac(errDiff * errDiff, p.d * p.d);
        brierSum = addFrac(brierSum, sqErr);

        if (send) sentCount += 1;
        totalCents += gainCents;
        if (day <= 8) first8Cents += gainCents;

        daily.push({
          day,
          priorDays: i,
          priorHits: Number(priorHits),
          priorLates: i - Number(priorHits),
          rawNum: Number(rawNum),
          rawDen: Number(rawDen),
          p,
          pStr: `${p.n}/${p.d}`,
          pPct: fmtPct(p.n, p.d),
          fareCents: fare,
          evCents,
          isTie,
          send,
          beCents,
          maxFareCents,
          onTime: rec.onTime,
          trialGainCents,
          gainCents,
          sqErr
        });

        priorHits += y;
      }

      const brierAvg = frac(brierSum.n, brierSum.d * BigInt(RECEIPTS.length));
      rules[key] = {
        sentCount,
        first8Cents,
        totalCents,
        brierAvg,
        brierText: fmtRational(brierAvg.n, brierAvg.d, 6, false),
        daily
      };
    }

    // 独立试运线全程（每天照常发车 10 趟）
    const trialTotalCents = rules.fixed.daily.reduce((acc, d) => acc + d.trialGainCents, 0n);

    return { lastFareCents: lastFareCentsNum, fixed: rules.fixed, update: rules.update, trialTotalCents };
  }

  // 解析用户输入的元金额（宽容空格/元/￥，按分精确转换，不允许超过两位小数或负数）
  function parseFareInput(raw) {
    const cleaned = String(raw || "").trim()
      .replace(/[\s,，￥¥元]/g, "")
      .replace(/．/g, ".")
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    if (!cleaned) return { ok: false, error: "请输入第 10 天车费（按分填写，如 24.00）。" };
    if (/^-/.test(cleaned)) return { ok: false, error: "车费不能为负数，请输入 0.00 至 40.00 元。" };
    const m = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
    if (!m) return { ok: false, error: "请填非负数字（最小单位为分，例如 24.00）。" };
    const whole = m[1];
    const fracStr = m[2] || "";
    if (fracStr.length > 2) return { ok: false, error: "司机按分报价，最多输入两位小数（例如 24.00）。" };
    const cents = Number(whole) * 100 + Number(fracStr.padEnd(2, "0"));
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_FARE_CENTS) {
      return { ok: false, error: "超出本题试算范围，请输入 0.00 至 40.00 元。" };
    }
    return { ok: true, cents };
  }

  function parseOptionalMaxFare(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return { empty: true };
    const parsed = parseFareInput(trimmed);
    if (!parsed.ok) return { empty: false, ok: false, error: parsed.error };
    return { empty: false, ok: true, cents: parsed.cents };
  }

  function restoreFocus(container, selector) {
    if (!selector) return;
    const el = container.querySelector(selector);
    if (el && typeof el.focus === "function") {
      el.focus({ preventScroll: true });
    }
  }

  function renderChipsHtml(visibleDays) {
    const initHtml =
      '<i class="fc-chip is-w" aria-hidden="true"></i>'.repeat(4) +
      '<i class="fc-chip is-b" aria-hidden="true"></i>';
    const histHtml = RECEIPTS.slice(0, visibleDays).map(r =>
      `<i class="fc-chip ${r.onTime ? "is-on" : "is-lt"}" aria-hidden="true"></i>`
    ).join("");
    return `<div class="fc-chips-wrap" aria-hidden="true"><div class="fc-chips">${initHtml}<span class="fc-chip-sep"></span>${histHtml}</div><span class="fc-chips-key">浅=初始白 · 深=初始黑 ｜ 青=准时 · 橘=晚到</span></div>`;
  }

  function renderSlipsHtml(state) {
    // 严格防剧透：stage 0 只放前 8 天签收，stage 1 放前 9 天，stage 2 放全 10 天
    const visibleCount = state.d10Revealed ? 10 : state.d9Revealed ? 9 : 8;
    let onCount = 0;
    let lateCount = 0;
    for (let i = 0; i < visibleCount; i++) {
      if (RECEIPTS[i].onTime) onCount += 1;
      else lateCount += 1;
    }

    const slips = [];
    for (let i = 0; i < 10; i++) {
      const day = i + 1;
      if (i < visibleCount) {
        const on = RECEIPTS[i].onTime;
        const isJustOpened = (day === 9 && state.d9Revealed && !state.d10Revealed) || (day === 10 && state.d10Revealed);
        slips.push(
          `<div class="fc-slip ${on ? "is-on" : "is-late"}${isJustOpened ? " is-fresh" : ""}">` +
          `<span class="fc-slip-day">第${day}天</span>` +
          `<strong class="fc-slip-val">${on ? "✓ 准" : "× 晚"}</strong>` +
          `</div>`
        );
      } else if ((day === 9 && !state.d9Revealed) || (day === 10 && state.d9Revealed && !state.d10Revealed)) {
        slips.push(
          `<div class="fc-slip is-cur">` +
          `<span class="fc-slip-day">第${day}天</span>` +
          `<strong class="fc-slip-val">待签</strong>` +
          `</div>`
        );
      } else {
        slips.push(
          `<div class="fc-slip is-seal">` +
          `<span class="fc-slip-day">第${day}天</span>` +
          `<strong class="fc-slip-val">未开</strong>` +
          `</div>`
        );
      }
    }

    const statusLine = state.d10Revealed
      ? `全部 10 天已开封：<strong>${onCount} 准 · ${lateCount} 晚</strong>（独立试运线全程照常发车）`
      : state.d9Revealed
        ? `前 9 天已开封：<strong>${onCount} 准 · ${lateCount} 晚</strong>（第 10 天尚未拆封）`
        : `第 9 天开门前仅可见前 8 张：<strong>${onCount} 准 · ${lateCount} 晚</strong>（第 9、10 天均未拆封）`;

    return `
      <div class="fc-strip-box">
        <div class="fc-strip-head">
          <span><strong>独立试运线签收条</strong>（每早照常发车，与下方规则建议分开记账）</span>
          <span>${statusLine}</span>
        </div>
        <div class="fc-slips" role="list" aria-label="独立试运线逐日签收记录">${slips.join("")}</div>
      </div>`;
  }

  function renderDay9Section(state, baseReplay) {
    const f9 = baseReplay.fixed.daily[8];
    const u9 = baseReplay.update.daily[8];
    const revealed = state.d9Revealed;
    const editing = !revealed || state.d9Editing;

    // 签前绝不渲染预期净增、建议发/停、最高愿付车费和第 9 天实收
    const fixedExtra = revealed
      ? `<dl class="fc-reveal-dl">
           <div><dt>签前预期净增</dt><dd class="pos">38 × 4/5 − 30 ＝ <strong>${fmtFracYuan(f9.evCents, true)}（${fmtRational(f9.evCents.n, f9.evCents.d * 100n, 2, true)} 元）</strong></dd></div>
           <div><dt>第 9 天建议</dt><dd class="pos"><strong>发车</strong>（预期严格 &gt; 0）</dd></div>
           <div><dt>最高愿付车费</dt><dd>24.40 元打平停发；按分最多 <strong>24.39 元</strong></dd></div>
           <div><dt>当日回放净增</dt><dd class="pos"><strong>+8.00 元</strong>（平方误差 1/25 ＝ 0.040000）</dd></div>
         </dl>`
      : `<p class="fc-pre-note">签前只给概率与报价条件，预期净增与发/停建议将在签后核对。</p>`;

    const updateExtra = revealed
      ? `<dl class="fc-reveal-dl">
           <div><dt>签前预期净增</dt><dd class="neg">38 × 10/13 − 30 ＝ <strong>${fmtFracYuan(u9.evCents, true)}（约 ${fmtRational(u9.evCents.n, u9.evCents.d * 100n, 2, true)} 元）</strong></dd></div>
           <div><dt>第 9 天建议</dt><dd class="neg"><strong>停发</strong>（不可把 10/13 先舍入成八成）</dd></div>
           <div><dt>最高愿付车费</dt><dd>302/13 ≈ 23.2308 元打平；按分最多 <strong>23.23 元</strong></dd></div>
           <div><dt>当日回放净增</dt><dd><strong>0.00 元</strong>（停发记 0；平方误差 9/169 ≈ 0.053254）</dd></div>
         </dl>`
      : `<p class="fc-pre-note">起初 4 白 1 黑只表事前判断，不计入十天实绩；签后核对精确分数预期。</p>`;

    let userSummaryHtml = "";
    if (revealed) {
      const userSent = state.d9Pick === "send";
      const userGain = userSent ? "+8.00 元" : "0.00 元";
      const userGainCls = userSent ? "pos" : "";
      let maxNote = "";
      const mf = parseOptionalMaxFare(state.d9MaxFare);
      if (!mf.empty && mf.ok) {
        const val = mf.cents;
        const cmp = val <= 2323
          ? "没有超过每天更新上限（23.23 元），两列在该价下都愿发。"
          : val <= 2439
            ? "落在两列之间：固定八成愿发（上限 24.39 元），每天更新停发（上限 23.23 元）。"
            : val === 2440
              ? "恰好是固定八成打平点（24.40 元），按规则两列都停发。"
              : "高于两列打平点，按任一规则都应停发。";
        maxNote = `<p class="fc-user-note">你留给司机的最高愿付车费为 <strong>${fmtCents(val, false, false)} 元</strong>：${cmp}</p>`;
      }
      userSummaryHtml = `
        <div class="fc-receipt-banner is-on" role="status">
          <div class="fc-receipt-main">
            <strong>独立试运线第 9 天签收：准时</strong>
            <span>试运车照常发车并按时到达，两条规则收盘后都收到这张签收单。</span>
          </div>
          <div class="fc-receipt-you">
            <span>你的第 9 天选择：<strong>${userSent ? "发车" : "停发"}</strong>（按独立试运线回放：<strong class="${userGainCls}">${userGain}</strong>）</span>
            <button type="button" class="fc-link-btn" data-fc-act="edit-d9">${state.d9Editing ? "收起改判" : "改判第 9 天"}</button>
          </div>
          ${maxNote}
        </div>`;
    }

    const formHtml = editing ? `
      <div class="fc-sign-box">
        <fieldset class="fc-pick-field">
          <legend>第 9 天车费 24.00 元，你会让司机装车吗？${revealed ? "（改判只更新你的决定）" : "（请先二选一，无默认选中）"}</legend>
          <div class="fc-opts">
            <label class="fc-opt${state.d9Pick === "send" ? " is-checked" : ""}">
              <input type="radio" name="fc-d9-pick" value="send" data-fc-pick="d9"${state.d9Pick === "send" ? " checked" : ""}>
              <b>让司机装车（发）</b>
              <span>准时 +8.00 元 · 晚到 −30.00 元</span>
            </label>
            <label class="fc-opt${state.d9Pick === "hold" ? " is-checked" : ""}">
              <input type="radio" name="fc-d9-pick" value="hold" data-fc-pick="d9"${state.d9Pick === "hold" ? " checked" : ""}>
              <b>今天停发（停）</b>
              <span>不付运费与晚到费 · 净增 0.00 元</span>
            </label>
          </div>
        </fieldset>
        <div class="fc-max-row">
          <label for="fc-d9-max">选填 · 给司机留一句最多肯付多少车费（元，按分）：</label>
          <input id="fc-d9-max" type="text" inputmode="decimal" autocomplete="off" placeholder="按分填写，如 24.00（可留空）" value="${esc(state.d9MaxFare)}" data-fc-max="d9">
        </div>
        ${state.d9Error ? `<p class="fc-error" role="alert" id="fc-d9-err">${esc(state.d9Error)}</p>` : ""}
        <div class="fc-actions">
          <button type="button" class="fc-primary-btn" data-fc-act="submit-d9">${revealed ? "保存第 9 天改判" : "签下第 9 天，拆封当日签收"}</button>
          ${!revealed ? `<span class="fc-hint">先签下你的决定，再打开第 9 天独立试运签收与两列算式。</span>` : ""}
        </div>
      </div>` : "";

    return `
      <div class="fc-stage-card" data-fc-stage="d9">
        <div class="fc-stage-head">
          <h4>第一步 · 第 9 天早报（车费 24.00 元）</h4>
          <span class="fc-stage-tag">${revealed ? "已拆封第 9 天签收" : "签前 · 仅见前 8 张签收"}</span>
        </div>
        <div class="fc-cols">
          <div class="fc-col">
            <div class="fc-col-top">
              <span class="fc-col-name">固定八成</span>
              <span class="fc-col-badge">不随签收变动</span>
            </div>
            <div class="fc-prob">${f9.pStr} <small>（${f9.pPct}）</small></div>
            <p class="fc-trace">日初概率固定为 4/5，与前 8 天签收次数无关。</p>
            ${fixedExtra}
          </div>
          <div class="fc-col is-upd">
            <div class="fc-col-top">
              <span class="fc-col-name">每天更新（平滑）</span>
              <span class="fc-col-badge">4 白 1 黑 ＋ 前 8 天</span>
            </div>
            <div class="fc-prob">${u9.pStr} <small>（约 ${u9.pPct}）</small></div>
            <p class="fc-trace">起始 4 白 1 黑 ＋ 此前 6 准 2 晚 ＝ (${INIT_W}＋${u9.priorHits}) ÷ (${INIT_TOTAL}＋${u9.priorDays}) ＝ <strong>${u9.rawNum}/${u9.rawDen}</strong></p>
            ${renderChipsHtml(8)}
            ${updateExtra}
          </div>
        </div>
        ${userSummaryHtml}
        ${formHtml}
      </div>`;
  }

  function renderDay10Section(state, baseReplay, cutReplay) {
    if (!state.d9Revealed) return "";

    const f10Base = baseReplay.fixed.daily[9];
    const u10Base = baseReplay.update.daily[9];
    const f10Cut = cutReplay.fixed.daily[9];
    const u10Cut = cutReplay.update.daily[9];
    const revealed = state.d10Revealed;
    const editing = !revealed || state.d10Editing;

    // 签前只展示日初概率 4/5 与 11/14 及其筹码来源，绝不展示第 10 天晚到或两列建议
    const fixedExtra = revealed
      ? `<dl class="fc-reveal-dl">
           <div><dt>原价 24.00 元</dt><dd class="pos">预期 <strong>${fmtFracYuan(f10Base.evCents, true)}（+0.40 元）→ 发车</strong></dd></div>
           <div><dt>降两角 23.80 元</dt><dd class="pos">预期 <strong>${fmtFracYuan(f10Cut.evCents, true)}（+0.60 元）→ 发车</strong></dd></div>
           <div><dt>当日平方误差</dt><dd>(4/5 − 0)² ＝ 16/25 ＝ <strong>0.640000</strong></dd></div>
         </dl>`
      : `<p class="fc-pre-note">固定八成仍报 4/5。第 10 天试运签收尚未揭晓，请先在下方做出判断。</p>`;

    const updateExtra = revealed
      ? `<dl class="fc-reveal-dl">
           <div><dt>原价 24.00 元</dt><dd class="neg">预期 <strong>${fmtFracYuan(u10Base.evCents, true)}（约 −0.14 元）→ 停发</strong></dd></div>
           <div><dt>降两角 23.80 元</dt><dd class="pos">预期 <strong>${fmtFracYuan(u10Cut.evCents, true)}（约 +0.057 元）→ 改发</strong></dd></div>
           <div><dt>当日平方误差</dt><dd>(11/14 − 0)² ＝ 121/196 ≈ <strong>0.617347</strong></dd></div>
         </dl>`
      : `<p class="fc-pre-note">收到独立试运线第 9 天准时单后，白筹码增至 11 枚（共 14 枚）。第 10 天签收未开封。</p>`;

    let userSummaryHtml = "";
    if (revealed) {
      const baseSent = state.d10PickBase === "send";
      const cutSent = state.d10PickCut === "send";
      const cutChosen = state.d10PickCut === "send" || state.d10PickCut === "hold";
      const baseGain = baseSent ? "\u221230.00 元" : "0.00 元";
      const cutGain = cutSent ? "\u221229.80 元" : "0.00 元";
      userSummaryHtml = `
        <div class="fc-receipt-banner is-late" role="status">
          <div class="fc-receipt-main">
            <strong>独立试运线第 10 天签收：晚到</strong>
            <span>原价 24.00 元发车亏 30.00 元；降两角至 23.80 元后，更新法签前期望转正（+2/35 元）改发，但当日晚到仍亏 29.80 元。</span>
          </div>
          <div class="fc-receipt-you">
            <span>你的第 10 天选择：原价 <strong>${baseSent ? "发车" : "停发"}</strong>（<strong class="${baseSent ? "neg" : ""}">${baseGain}</strong>）${cutChosen ? ` · 降两角 <strong>${cutSent ? "发车" : "停发"}</strong>（<strong class="${cutSent ? "neg" : ""}">${cutGain}</strong>）` : ""}</span>
            <button type="button" class="fc-link-btn" data-fc-act="edit-d10">${state.d10Editing ? "收起改判" : "改判第 10 天"}</button>
          </div>
        </div>`;
    }

    const formHtml = editing ? `
      <div class="fc-sign-box">
        <fieldset class="fc-pick-field">
          <legend>① 按原价 24.00 元，第 10 天发不发？${revealed ? "" : "（请先选择，无默认选中）"}</legend>
          <div class="fc-opts">
            <label class="fc-opt${state.d10PickBase === "send" ? " is-checked" : ""}">
              <input type="radio" name="fc-d10-base" value="send" data-fc-pick="d10Base"${state.d10PickBase === "send" ? " checked" : ""}>
              <b>原价发车（24.00 元）</b>
              <span>准时 +8.00 元 · 晚到 −30.00 元</span>
            </label>
            <label class="fc-opt${state.d10PickBase === "hold" ? " is-checked" : ""}">
              <input type="radio" name="fc-d10-base" value="hold" data-fc-pick="d10Base"${state.d10PickBase === "hold" ? " checked" : ""}>
              <b>原价停发</b>
              <span>净增 0.00 元</span>
            </label>
          </div>
        </fieldset>
        <fieldset class="fc-pick-field">
          <legend>② 若司机只把今天车费降两角到 23.80 元（晚到费 6.00 元不动），你改不改？（选填，无默认选中）</legend>
          <div class="fc-opts">
            <label class="fc-opt${state.d10PickCut === "send" ? " is-checked" : ""}">
              <input type="radio" name="fc-d10-cut" value="send" data-fc-pick="d10Cut"${state.d10PickCut === "send" ? " checked" : ""}>
              <b>降两角发车（23.80 元）</b>
              <span>准时 +8.20 元 · 晚到 −29.80 元</span>
            </label>
            <label class="fc-opt${state.d10PickCut === "hold" ? " is-checked" : ""}">
              <input type="radio" name="fc-d10-cut" value="hold" data-fc-pick="d10Cut"${state.d10PickCut === "hold" ? " checked" : ""}>
              <b>降两角仍停发</b>
              <span>净增 0.00 元</span>
            </label>
          </div>
        </fieldset>
        ${state.d10Error ? `<p class="fc-error" role="alert" id="fc-d10-err">${esc(state.d10Error)}</p>` : ""}
        <div class="fc-actions">
          <button type="button" class="fc-primary-btn" data-fc-act="submit-d10">${revealed ? "保存第 10 天改判" : "签下第 10 天，揭晓签收与十天总账"}</button>
          ${!revealed ? `<span class="fc-hint">揭晓前看不到第 10 天是否晚到；签后可任意按分调整第 10 天车费。</span>` : ""}
        </div>
      </div>` : "";

    return `
      <div class="fc-stage-card" data-fc-stage="d10">
        <div class="fc-stage-head">
          <h4>第二步 · 第 10 天早报（先原价 24.00 元，再看只降两角到 23.80 元）</h4>
          <span class="fc-stage-tag">${revealed ? "已拆封第 10 天签收" : "签前 · 仅见前 9 张签收"}</span>
        </div>
        <p class="fc-trial-sep-note"><strong>为什么第 9 天建议停发的规则，第 10 天还能更新筹码？</strong>因为本例有「独立试运线」每天照常发车并递交签收单；若现实中真由更新法停发，这张第 9 天准时单其实拿不到（见第 34 章）。</p>
        <div class="fc-cols">
          <div class="fc-col">
            <div class="fc-col-top">
              <span class="fc-col-name">固定八成</span>
              <span class="fc-col-badge">维持八成</span>
            </div>
            <div class="fc-prob">${f10Base.pStr} <small>（${f10Base.pPct}）</small></div>
            <p class="fc-trace">日初概率仍为 4/5，不吸收第 9 天准时单。</p>
            ${fixedExtra}
          </div>
          <div class="fc-col is-upd">
            <div class="fc-col-top">
              <span class="fc-col-name">每天更新（平滑）</span>
              <span class="fc-col-badge">4 白 1 黑 ＋ 前 9 天</span>
            </div>
            <div class="fc-prob">${u10Base.pStr} <small>（约 ${u10Base.pPct}）</small></div>
            <p class="fc-trace">起始 4 白 1 黑 ＋ 此前 7 准 2 晚 ＝ (${INIT_W}＋${u10Base.priorHits}) ÷ (${INIT_TOTAL}＋${u10Base.priorDays}) ＝ <strong>${u10Base.rawNum}/${u10Base.rawDen}</strong></p>
            ${renderChipsHtml(9)}
            ${updateExtra}
          </div>
        </div>
        ${userSummaryHtml}
        ${formHtml}
      </div>`;
  }

  // 在窄屏先并排看每日两笔净增。展开某日，核对同一份试运签收下的两条规则。
  function renderPocketBook(state, fixed, update) {
    const amount = cents => fmtCents(cents, true, false);
    const difference = cents => `<td class="${cents > 0n ? "pos" : cents < 0n ? "neg" : ""}">${amount(cents)}</td>`;
    const evidence = (name, d) => `<tr>
      <th scope="row">${name}</th><td>${d.pStr}</td>
      <td>${d.send ? "发" : d.isTie ? "平停" : "停"}</td>
      <td>${fmtRational(d.sqErr.n, d.sqErr.d, 4, false)}</td><td>${amount(d.gainCents)}</td>
    </tr>`;
    const rows = fixed.daily.map((fd, i) => {
      const ud = update.daily[i];
      const open = state.openDays.includes(fd.day);
      const differs = fd.send !== ud.send;
      return `<tr class="fc-day-row${differs ? " is-diff" : ""}">
        <th scope="row"><button type="button" data-fc-day="${fd.day}" aria-expanded="${open}" aria-controls="fc-proof-${fd.day}" aria-label="第 ${fd.day} 天的两份早报${differs ? "，派车决定不同" : ""}">第${fd.day}天<span aria-hidden="true">${open ? "▾" : "▸"}</span></button></th>
        <td>${fd.onTime ? "准" : "晚"}</td>
        <td>${amount(fd.gainCents)}</td><td>${amount(ud.gainCents)}</td>
        ${difference(ud.gainCents - fd.gainCents)}
      </tr>
      <tr class="fc-day-proof" id="fc-proof-${fd.day}"${open ? "" : " hidden"}><td colspan="5">
        <div>第 ${fd.day} 天 · 车费 ${fmtCents(fd.fareCents, false, false)} 元 · ${fd.onTime ? "准时" : "晚到"}</div>
        <table aria-label="第 ${fd.day} 天早报与回放净增（元）">
          <thead><tr><th scope="col">规则</th><th scope="col">概率</th><th scope="col">建议</th><th scope="col">误差²</th><th scope="col">净增</th></tr></thead>
          <tbody>${evidence("固定", fd)}${evidence("更新", ud)}</tbody>
        </table>
        ${fd.isTie || ud.isTie ? "<div>平停表示预期正好打平，按约定停发。</div>" : ""}
      </td></tr>`;
    }).join("");
    return `<div class="fc-pocket">
      <p class="fc-tbl-hint">差额 ＝ 每天更新的净增 − 固定八成的净增（元）。点日期看早报，底色标出决定不同的日子。</p>
      <table aria-label="十天逐日净增与差额（元）">
        <thead><tr><th scope="col">日期</th><th scope="col">签收</th><th scope="col">固定</th><th scope="col">更新</th><th scope="col">差额</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th scope="row" colspan="2">十天合计</th>
          <td>${amount(fixed.totalCents)}</td><td>${amount(update.totalCents)}</td>
          ${difference(update.totalCents - fixed.totalCents)}
        </tr></tfoot>
      </table>
    </div>`;
  }

  function renderLedgerSection(state, curReplay, baseReplay) {
    if (!state.d10Revealed) return "";

    const fareCents = state.lastFareCents;
    const fareStr = fmtCents(fareCents, false, false);
    const f = curReplay.fixed;
    const u = curReplay.update;
    const f10 = f.daily[9];
    const u10 = u.daily[9];

    const diffCents = u.totalCents - f.totalCents; // 更新 − 固定
    const rankText = diffCents === 0n
      ? `两条规则打平，十天各自净增 ${fmtCents(f.totalCents, true, false)} 元。`
      : `更新减固定，十天相差 <strong class="${diffCents > 0n ? "pos" : "neg"}">${fmtCents(diffCents, true, false)} 元</strong>。` +
        (diffCents > 0n ? "固定法预报更准，更新法亏得少。" : "预报分数没变，这次固定法亏得少。");

    const diffDays = [];
    for (let i = 0; i < 10; i++) {
      if (f.daily[i].send !== u.daily[i].send) diffDays.push(i + 1);
    }
    const diffDaysText = diffDays.length
      ? `前 8 天两边都发。只有 <strong>第 ${diffDays.join("、")} 天</strong> 的决定不同，核对这几笔就能算出差额。`
      : "十天里两条规则的决定都相同。";

    // 精确算式说明（展示精确分/分数，突出 23.85 vs 23.86 与 24.40 打平停发）
    const f10Action = f10.send ? "发车" : (f10.isTie ? "打平停发" : "停发");
    const u10Action = u10.send ? "发车" : (u10.isTie ? "打平停发" : "停发");
    const f10EvApprox = fmtRational(f10.evCents.n, f10.evCents.d * 100n, 4, true);
    const u10EvApprox = fmtRational(u10.evCents.n, u10.evCents.d * 100n, 4, true);

    const f10Explain = f10.isTie
      ? `38 × 4/5 − 6 − ${fareStr} ＝ <strong>0 元（打平）</strong> → 严格 &gt; 0 才发，故<strong>打平停发</strong>`
      : `38 × 4/5 − 6 − ${fareStr} ＝ <strong>${fmtFracYuan(f10.evCents, true)}</strong>（${f10EvApprox} 元） → <strong>${f10Action}</strong>`;
    const u10Explain = u10.isTie
      ? `38 × 11/14 − 6 − ${fareStr} ＝ <strong>0 元（打平）</strong> → <strong>打平停发</strong>`
      : `38 × 11/14 − 6 − ${fareStr} ＝ <strong>${fmtFracYuan(u10.evCents, true)}</strong>（约 ${u10EvApprox} 元） → <strong>${u10Action}</strong>`;

    // 读者自己的两日与十日对照（假定前 8 天同发 −12.00 元）
    const readerD9 = state.d9Pick === "send" ? f.daily[8].trialGainCents : 0n;
    const useCut = fareCents === 2380 && !!state.d10PickCut;
    const readerD10Pick = useCut ? state.d10PickCut : state.d10PickBase;
    const readerD10 = readerD10Pick === "send" ? f10.trialGainCents : 0n;
    const day10Choice = readerD10Pick === "send" ? "发车" : "停发";
    const day10Label = useCut || fareCents === baseReplay.lastFareCents
      ? `第 10 天按 ${fareStr} 元签了「${day10Choice}」`
      : `第 10 天换成 ${fareStr} 元，假设沿用原价时的「${day10Choice}」`;
    const trialWhatIf = fareCents === baseReplay.lastFareCents ? ""
      : `假如试运车也改用 ${fareStr} 元的第 10 天报价，十天净增会变成 <strong>${fmtCents(curReplay.trialTotalCents, true, false)} 元</strong>。`;
    const readerLast2 = readerD9 + readerD10;
    const readerTotal10 = f.first8Cents + readerLast2;

    const presetsHtml = PRESETS.map(p =>
      `<button type="button" class="fc-preset${p.cents === fareCents ? " is-active" : ""}" data-fc-preset="${p.cents}" aria-pressed="${p.cents === fareCents ? "true" : "false"}">${p.label}</button>`
    ).join("");

    const rowsHtml = [];
    for (let i = 0; i < 10; i++) {
      const fd = f.daily[i];
      const ud = u.daily[i];
      const differs = fd.send !== ud.send;
      const isLast = i === 9;
      rowsHtml.push(
        `<tr class="${differs ? "is-diff" : ""}${isLast ? " is-day10" : ""}">` +
        `<th scope="row">第 ${fd.day} 天${isLast ? " *" : ""}</th>` +
        `<td class="${fd.onTime ? "pos" : "neg"}">${fd.onTime ? "✓ 准" : "× 晚"}</td>` +
        `<td>${fmtCents(fd.fareCents, false, false)}</td>` +
        `<td>${fd.pStr}</td>` +
        `<td>${fd.send ? "发" : (fd.isTie ? "停(平)" : "停")}</td>` +
        `<td>${fmtRational(fd.sqErr.n, fd.sqErr.d, 4, false)}</td>` +
        `<td class="${fd.gainCents > 0n ? "pos" : fd.gainCents < 0n ? "neg" : ""}">${fmtCents(fd.gainCents, true, false)}</td>` +
        `<td>${ud.pStr}</td>` +
        `<td>${ud.send ? "发" : (ud.isTie ? "停(平)" : "停")}</td>` +
        `<td>${fmtRational(ud.sqErr.n, ud.sqErr.d, 4, false)}</td>` +
        `<td class="${ud.gainCents > 0n ? "pos" : ud.gainCents < 0n ? "neg" : ""}">${fmtCents(ud.gainCents, true, false)}</td>` +
        `</tr>`
      );
    }

    return `
      <div class="fc-ledger" data-fc-stage="ledger">
        <div class="fc-stage-head">
          <h4>第三步 · 报得更准，派车就更赚钱吗？</h4>
          <span class="fc-stage-tag">按分精确核算 · 除法仅展示时舍入</span>
        </div>

        <div class="fc-fare-panel">
          <div class="fc-fare-top">
            <label for="fc-fare-input"><strong>只改第 10 天车费</strong>（前 9 天固定 24.00 元，晚到费固定 6.00 元）</label>
            <div class="fc-fare-controls">
              <button type="button" class="fc-step-btn" data-fc-step="-1" aria-label="第 10 天车费减少 0.01 元"${fareCents <= 0 ? " disabled" : ""}>−0.01</button>
              <input id="fc-fare-input" class="fc-fare-input" type="text" inputmode="decimal" autocomplete="off" value="${esc(state.fareInput)}" aria-describedby="fc-fare-help${state.fareError ? " fc-fare-err" : ""}"${state.fareError ? ' aria-invalid="true"' : ""}>
              <button type="button" class="fc-step-btn" data-fc-step="1" aria-label="第 10 天车费增加 0.01 元"${fareCents >= MAX_FARE_CENTS ? " disabled" : ""}>+0.01</button>
              <button type="button" class="fc-apply-btn" data-fc-act="apply-fare">按分重算</button>
            </div>
          </div>
          <div class="fc-presets-row">
            <div class="fc-presets" role="group" aria-label="快捷切换第 10 天车费">${presetsHtml}</div>
            <button type="button" class="fc-reset-btn" data-fc-act="reset-fare"${fareCents === 2400 && !state.fareError ? " disabled" : ""}>恢复 24.00 元</button>
          </div>
          <p id="fc-fare-help" class="fc-fare-help">点选报价即可重算。手填 0.00 至 40.00 元后，按回车或点「按分重算」。</p>
          ${state.fareError ? `<p id="fc-fare-err" class="fc-error" role="alert">${esc(state.fareError)}</p>` : ""}
          <div class="fc-eq-box" role="status" aria-live="polite">
            <div class="fc-eq-row"><span>固定八成（4/5）第 10 天：</span><span>${f10Explain}</span></div>
            <div class="fc-eq-row"><span>每天更新（11/14）第 10 天：</span><span>${u10Explain}</span></div>
          </div>
        </div>

        <div class="fc-score-grid">
          <div class="fc-score-box">
            <h5>① 预报分数 · Brier 误差（越低越好）</h5>
            <p class="fc-box-sub">两列均评满十天，不挑发车日，也不随第 10 天车费变化。</p>
            <div class="fc-metric-row">
              <span>固定八成</span>
              <strong class="fc-big-num">${f.brierText}</strong>
            </div>
            <div class="fc-metric-row">
              <span>每天更新</span>
              <strong class="fc-big-num">${u.brierText}</strong>
            </div>
            <p class="fc-box-note">固定法七准三晚，7 × 0.04 ＋ 3 × 0.64 ＝ 2.20。除以十天，平均平方误差为 0.220000。更新法第 5 天报 8/9 却晚到，单日就记了 64/81 ≈ 0.790123。</p>
          </div>

          <div class="fc-score-box is-money">
            <h5>② 报价单回放净增（第 10 天车费 ${fareStr} 元）</h5>
            <p class="fc-box-sub">停发当天记 0 元。独立试运车另记一笔。</p>
            <div class="fc-metric-row">
              <span>固定八成（建议发 ${f.sentCount} 趟）</span>
              <strong class="fc-big-num ${f.totalCents > 0n ? "pos" : f.totalCents < 0n ? "neg" : ""}">${fmtCents(f.totalCents, true, false)} 元</strong>
            </div>
            <div class="fc-metric-row">
              <span>每天更新（建议发 ${u.sentCount} 趟）</span>
              <strong class="fc-big-num ${u.totalCents > 0n ? "pos" : u.totalCents < 0n ? "neg" : ""}">${fmtCents(u.totalCents, true, false)} 元</strong>
            </div>
            <p class="fc-box-note">${rankText}</p>
          </div>
        </div>

        <div class="fc-summary-strip">
          <p>${diffDaysText}</p>
          <p class="fc-reader-total"><strong>你的回放</strong>　前 8 天都发，净增 <strong>${fmtCents(f.first8Cents, true, false)} 元</strong>。第 9 天你选了「${state.d9Pick === "send" ? "发车" : "停发"}」。${day10Label}。后两天合计 <strong class="${readerLast2 > 0n ? "pos" : readerLast2 < 0n ? "neg" : ""}">${fmtCents(readerLast2, true, false)} 元</strong>，十天合计 <strong class="${readerTotal10 > 0n ? "pos" : readerTotal10 < 0n ? "neg" : ""}">${fmtCents(readerTotal10, true, false)} 元</strong>。</p>
          <p class="fc-trial-total"><strong>试运原账</strong>　独立试运车每天照发，所以两条规则都看得到全部签收。每趟车费 24.00 元，十天净增 <strong>${fmtCents(baseReplay.trialTotalCents, true, false)} 元</strong>。${trialWhatIf}</p>
          <p class="fc-caution">原价下两条规则都比天天停发的 0 元少。这里只用了十天合成数据。挑好规则后，另留一段日期检验它。</p>
        </div>

        <div class="fc-detail-bar">
          <button type="button" class="fc-toggle-btn" data-fc-act="toggle-table" aria-expanded="${state.tableOpen ? "true" : "false"}" aria-controls="fc-daily-wrap">${state.tableOpen ? "收起逐日账 ▴" : "展开逐日账 ▾"}</button>
          <button type="button" class="fc-reset-btn" data-fc-act="reset-all">清空重练（回到第 9 天早报）</button>
        </div>

        <div id="fc-daily-wrap" class="fc-daily-wrap"${state.tableOpen ? "" : " hidden"}>
          ${renderPocketBook(state, f, u)}
          <p class="fc-tbl-hint fc-wide-hint">车费与净增按元计。底色标出决定不同的日子，星号标出可以改价的第 10 天。</p>
          <div class="fc-tbl-scroll" tabindex="0">
            <table class="fc-tbl" aria-label="十天独立试运逐日核算表（金额单位：元）">
              <thead>
                <tr>
                  <th scope="col" rowspan="2">日</th>
                  <th scope="col" rowspan="2">试运</th>
                  <th scope="col" rowspan="2">车费</th>
                  <th scope="colgroup" colspan="4">固定八成</th>
                  <th scope="colgroup" colspan="4">每天更新</th>
                </tr>
                <tr>
                  <th scope="col">概率</th><th scope="col">建议</th><th scope="col">误差²</th><th scope="col">净增</th>
                  <th scope="col">概率</th><th scope="col">建议</th><th scope="col">误差²</th><th scope="col">净增</th>
                </tr>
              </thead>
              <tbody>${rowsHtml.join("")}</tbody>
              <tfoot>
                <tr>
                  <th scope="row" colspan="3">十天汇总</th>
                  <td>4/5</td><td>${f.sentCount} 趟</td><td>${f.brierText}</td><td class="${f.totalCents < 0n ? "neg" : "pos"}"><strong>${fmtCents(f.totalCents, true, false)}</strong></td>
                  <td>平滑</td><td>${u.sentCount} 趟</td><td>${u.brierText}</td><td class="${u.totalCents < 0n ? "neg" : "pos"}"><strong>${fmtCents(u.totalCents, true, false)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>`;
  }

  function makeDefaultState() {
    return {
      d9Pick: "",
      d9MaxFare: "",
      d9Revealed: false,
      d9Editing: false,
      d9Error: "",
      d10PickBase: "",
      d10PickCut: "",
      d10Revealed: false,
      d10Editing: false,
      d10Error: "",
      lastFareCents: 2400,
      fareInput: "24.00",
      fareError: "",
      tableOpen: true,
      openDays: []
    };
  }

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch33") return;
    if (article.querySelector(".fc-lab")) return;

    // 挂载在第一个答案折叠（核对第九天的两份派车决定）之前，靠上文即可动手，不影响下文纸笔与答案折叠
    const firstFold = article.querySelector("details");
    if (!firstFold) return;

    if (!lessonState.forecast || typeof lessonState.forecast !== "object") {
      lessonState.forecast = makeDefaultState();
    }
    const state = lessonState.forecast;

    const lab = document.createElement("section");
    lab.className = "fc-lab";
    lab.id = "fc-trial-lab";
    lab.setAttribute("aria-label", "第 33 章十天独立试运逐日判断与末日车费试算");
    firstFold.before(lab);

    const baseReplay = computeReplay(2400);
    const cutReplay = computeReplay(2380);

    function render(focusSel) {
      const curReplay = state.lastFareCents === 2400
        ? baseReplay
        : state.lastFareCents === 2380
          ? cutReplay
          : computeReplay(state.lastFareCents);

      lab.innerHTML = `
        <header class="fc-head">
          <h3>十天独立试运早报 · 先判再拆封</h3>
          <span class="fc-source">数据来源 arrival/receipts.csv · 合成试运数据，不代表真实实盘收益</span>
        </header>
        ${renderSlipsHtml(state)}
        <div class="fc-terms">
          <span><strong>报价条件</strong>：丙 → 甲整箱 8 件 × 毛利 4 元 ＝ 32 元</span>
          <span>原价车费 <strong>24.00 元</strong></span>
          <span>晚到另付 <strong>6.00 元</strong></span>
          <span>规则：预期净增 <strong>严格 &gt; 0</strong> 发车，打平停发（0 元）</span>
        </div>
        ${renderDay9Section(state, baseReplay)}
        ${renderDay10Section(state, baseReplay, cutReplay)}
        ${renderLedgerSection(state, curReplay, baseReplay)}
        ${state.d9Revealed && !state.d10Revealed ? `
          <div class="fc-foot-tools">
            <button type="button" class="fc-reset-btn" data-fc-act="reset-all">清空重练（回到第 9 天早报）</button>
          </div>` : ""}
      `;

      restoreFocus(lab, focusSel);
    }

    function applyFareFromInput(focusSel) {
      const parsed = parseFareInput(state.fareInput);
      if (!parsed.ok) {
        state.fareError = parsed.error;
        render("#fc-fare-input");
        return;
      }
      state.fareError = "";
      state.lastFareCents = parsed.cents;
      state.fareInput = fmtCents(parsed.cents, false, false);
      render(focusSel || "#fc-fare-input");
    }

    lab.addEventListener("change", e => {
      const pick = e.target.closest("[data-fc-pick]");
      if (!pick) return;
      e.stopPropagation();
      const which = pick.dataset.fcPick;
      const val = pick.value;
      if (which === "d9") {
        state.d9Pick = val;
        state.d9Error = "";
        render(`input[name="fc-d9-pick"][value="${val}"]`);
      } else if (which === "d10Base") {
        state.d10PickBase = val;
        state.d10Error = "";
        render(`input[name="fc-d10-base"][value="${val}"]`);
      } else if (which === "d10Cut") {
        state.d10PickCut = val;
        render(`input[name="fc-d10-cut"][value="${val}"]`);
      }
    });

    lab.addEventListener("input", e => {
      if (e.target.matches('[data-fc-max="d9"]')) {
        e.stopPropagation();
        state.d9MaxFare = e.target.value;
        if (state.d9Error) {
          state.d9Error = "";
          const err = lab.querySelector("#fc-d9-err");
          if (err) err.remove();
        }
        return;
      }
      if (e.target.id === "fc-fare-input") {
        e.stopPropagation();
        state.fareInput = e.target.value;
        if (state.fareError) {
          const check = parseFareInput(state.fareInput);
          if (check.ok) {
            state.fareError = "";
            e.target.removeAttribute("aria-invalid");
            const err = lab.querySelector("#fc-fare-err");
            if (err) err.remove();
          }
        }
      }
    });

    lab.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      if (e.target.id === "fc-fare-input") {
        e.preventDefault();
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229 || e.repeat) return;
        applyFareFromInput("#fc-fare-input");
        return;
      }
      if (e.target.matches('[data-fc-max="d9"]')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229 || e.repeat) return;
        const submitBtn = lab.querySelector('[data-fc-act="submit-d9"]');
        if (submitBtn) submitBtn.click();
      }
    });

    lab.addEventListener("click", e => {
      // 允许正文跨章/下载链接（如有）正常冒泡给 reader.js
      if (e.target.closest("[data-go],[data-file],[data-dismiss]")) return;

      const dayButton = e.target.closest("[data-fc-day]");
      if (dayButton) {
        e.stopPropagation();
        const day = Number(dayButton.dataset.fcDay);
        const row = lab.querySelector("#fc-proof-" + day);
        const open = row.hidden;
        state.openDays = open ? [...state.openDays, day] : state.openDays.filter(d => d !== day);
        row.hidden = !open;
        dayButton.setAttribute("aria-expanded", String(open));
        dayButton.querySelector("span").textContent = open ? "▾" : "▸";
        return;
      }

      const preset = e.target.closest("[data-fc-preset]");
      if (preset) {
        e.stopPropagation();
        const c = Number(preset.dataset.fcPreset);
        if (Number.isSafeInteger(c) && c >= 0 && c <= MAX_FARE_CENTS) {
          state.lastFareCents = c;
          state.fareInput = fmtCents(c, false, false);
          state.fareError = "";
          render(`[data-fc-preset="${c}"]`);
        }
        return;
      }

      const step = e.target.closest("[data-fc-step]");
      if (step) {
        e.stopPropagation();
        const delta = Number(step.dataset.fcStep);
        // 手填后没点重算就按加减，从读者填的数接着算。
        const typed = parseFareInput(state.fareInput);
        const next = Math.max(0, Math.min(MAX_FARE_CENTS, (typed.ok ? typed.cents : state.lastFareCents) + delta));
        state.lastFareCents = next;
        state.fareInput = fmtCents(next, false, false);
        state.fareError = "";
        const sel = (delta < 0 && next <= 0) || (delta > 0 && next >= MAX_FARE_CENTS)
          ? "#fc-fare-input"
          : `[data-fc-step="${delta}"]`;
        render(sel);
        return;
      }

      const actEl = e.target.closest("[data-fc-act]");
      if (!actEl) return;
      e.stopPropagation();
      const act = actEl.dataset.fcAct;

      if (act === "submit-d9") {
        if (state.d9Pick !== "send" && state.d9Pick !== "hold") {
          state.d9Error = "请先在第 9 天选择「发车」或「停发」，再拆封当日签收单。";
          render('input[name="fc-d9-pick"][value="send"]');
          return;
        }
        const mf = parseOptionalMaxFare(state.d9MaxFare);
        if (!mf.empty && !mf.ok) {
          state.d9Error = "最高愿付车费格式有误：" + mf.error;
          render("#fc-d9-max");
          return;
        }
        state.d9Error = "";
        state.d9Revealed = true;
        state.d9Editing = false;
        render(state.d10Revealed ? '[data-fc-act="edit-d9"]' : 'input[name="fc-d10-base"][value="send"]');
        return;
      }

      if (act === "edit-d9") {
        state.d9Editing = !state.d9Editing;
        state.d9Error = "";
        render(state.d9Editing ? 'input[name="fc-d9-pick"]:checked' : '[data-fc-act="edit-d9"]');
        return;
      }

      if (act === "submit-d10") {
        if (state.d10PickBase !== "send" && state.d10PickBase !== "hold") {
          state.d10Error = "请先为第 10 天原价 24.00 元选择「发车」或「停发」，再揭晓签收与十天总账。";
          render('input[name="fc-d10-base"][value="send"]');
          return;
        }
        state.d10Error = "";
        state.d10Revealed = true;
        state.d10Editing = false;
        render('[data-fc-preset="2400"]');
        return;
      }

      if (act === "edit-d10") {
        state.d10Editing = !state.d10Editing;
        state.d10Error = "";
        render(state.d10Editing ? 'input[name="fc-d10-base"]:checked' : '[data-fc-act="edit-d10"]');
        return;
      }

      if (act === "apply-fare") {
        applyFareFromInput("#fc-fare-input");
        return;
      }

      if (act === "reset-fare") {
        state.lastFareCents = 2400;
        state.fareInput = "24.00";
        state.fareError = "";
        render('[data-fc-preset="2400"]');
        return;
      }

      if (act === "toggle-table") {
        state.tableOpen = !state.tableOpen;
        render('[data-fc-act="toggle-table"]');
        return;
      }

      if (act === "reset-all") {
        Object.assign(state, makeDefaultState());
        render('input[name="fc-d9-pick"][value="send"]');
      }
    });

    render();
  }

  const BookForecast = { mount, computeReplay, parseFareInput };
  window.BookForecast = BookForecast;
  globalThis.BookForecast = BookForecast;
})(/*FORECAST_DATA*/);
