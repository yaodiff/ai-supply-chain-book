// 十店 C01 第 1 天回单可选加练：司机加一元，还发吗？
// 仅在 C01 第 1 天已签回单出现，与原签实账严格分开；整数分精确算术，不改引擎、日账与进度文件。
const FareLesson = globalThis.FareLesson = (() => {
  "use strict";
  const {esc} = Fmt;

  const BOX = 8;
  const MARGIN_CENTS = 400;           // 4.00 元/件
  const FULL_GAIN_CENTS = 3200;       // 8 × 4 = 32.00 元满箱准时毛利
  const DEFAULT_ON_TIME = 80;         // 开局 4 准 1 晚先验 = 80%
  const LATE_FEE_CENTS = 600;         // 晚到另付 6.00 元
  const Q1_CENTS = 2400;              // 报价一 24.00 元
  const Q2_CENTS = 2500;              // 报价二 25.00 元
  const SCALE_MAX_CENTS = FULL_GAIN_CENTS; // 数轴 0 – 32 元真实比例

  const TRIAL_CLAUSE = {fareCents: 1200, lateFeeCents: 600};
  const CH07_CLAUSE = {fareCents: 2600, lateFeeCents: 0};

  const store = new WeakMap();
  let active = null; // {ctx, session, state, sig, originText}

  // ── 整数分精确算术 ──
  // 准时率 onTimePct 取 0..100 整数；lateFeeCents 为 0 或 600（百的倍数），每一步皆为精确整数分。
  function calc({onTimePct = DEFAULT_ON_TIME, fareCents = Q1_CENTS, lateFeeCents = LATE_FEE_CENTS}) {
    const p = Math.min(100, Math.max(0, Math.round(Number(onTimePct))));
    const latePct = 100 - p;
    const fee = Math.round(Number(lateFeeCents));
    const fare = Math.round(Number(fareCents));

    const expectedGainCents = 32 * p;                       // 3200 * p / 100
    const expectedLateCents = Math.trunc(fee / 100) * latePct; // fee * (100 - p) / 100
    const breakEvenCents = expectedGainCents - expectedLateCents;
    const netCents = breakEvenCents - fare;
    const verdict = netCents > 0 ? 'go' : netCents === 0 ? 'tie' : 'stop';

    // 给定当前运费与晚到费，反求保本准时率 p* = (fare + fee) / (3200 + fee)
    const beRateNum = fare + fee;
    const beRateDen = FULL_GAIN_CENTS + fee;
    let beRateText = '';
    if (beRateNum <= 0) {
      beRateText = '0%（只要大于 0% 即盈利）';
    } else if (beRateNum > beRateDen) {
      beRateText = '超过 100%（哪怕必准时也亏）';
    } else if (beRateNum === beRateDen) {
      beRateText = '100%（必准时才刚好打平）';
    } else {
      const exact3 = (beRateNum * 100000) % beRateDen === 0;
      const pctVal = (beRateNum * 100) / beRateDen;
      const str = exact3 ? trimPct3((beRateNum * 100000) / beRateDen) : pctVal.toFixed(2) + '%';
      beRateText = exact3 ? `${str}（严格超过即赚钱）` : `约 ${str}（严格超过即赚钱）`;
    }

    return {
      onTimePct: p,
      latePct,
      fareCents: fare,
      lateFeeCents: fee,
      expectedGainCents,
      expectedLateCents,
      breakEvenCents,
      netCents,
      verdict,
      beRateNum,
      beRateDen,
      beRateText
    };
  }

  function trimPct3(milliPct) {
    // milliPct 为百分率的 1000 倍整数，例如 81250 => "81.25%"，78125 => "78.125%"
    const whole = Math.trunc(milliPct / 1000);
    const frac = Math.abs(milliPct % 1000);
    if (frac === 0) return `${whole}%`;
    const s = String(frac).padStart(3, '0').replace(/0+$/, '');
    return `${whole}.${s}%`;
  }

  function fmtCents(cents) {
    const neg = cents < 0;
    const abs = Math.abs(cents);
    const yuan = Math.trunc(abs / 100);
    const fen = String(abs % 100).padStart(2, '0');
    return `${neg ? '−' : ''}${yuan}.${fen} 元`;
  }

  function fmtSignedCents(cents) {
    if (cents === 0) return '0.00 元';
    const sign = cents > 0 ? '+' : '−';
    const abs = Math.abs(cents);
    const yuan = Math.trunc(abs / 100);
    const fen = String(abs % 100).padStart(2, '0');
    return `${sign}${yuan}.${fen} 元`;
  }

  function fmtShortYuan(cents) {
    if (cents % 100 === 0) return `${cents / 100} 元`;
    return fmtCents(cents);
  }

  function normalizeInput(raw) {
    return String(raw ?? '')
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248))
      .replace(/[．。]/g, '.')
      .replace(/[－—–]/g, '-')
      .replace(/[\s¥￥元,，]/g, '');
  }

  function parseYuanToCents(raw) {
    const clean = normalizeInput(raw);
    if (!clean) return {error: '请填写运费金额（例如 24.40）。'};
    if (clean.startsWith('-')) return {error: '运费不能为负数，请输入 0 到 100 之间的数。'};
    if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) {
      return {error: '请输入 0 到 100 之间的数字，最多两位小数（例如 24.40）。'};
    }
    const [wholeStr, fracStr = ''] = clean.split('.');
    const whole = Number(wholeStr);
    const frac = Number(fracStr.padEnd(2, '0'));
    const cents = whole * 100 + frac;
    if (!Number.isSafeInteger(cents) || cents > 10000) {
      return {error: '练习运费范围为 0 到 100 元，请调小后再试。'};
    }
    return {cents};
  }

  // ── 适用范围判定：仅限 C01 第 1 天已签回单（签前与非适用日返回 false） ──
  function isEligible(ctx) {
    if (!ctx || ctx.scene !== 'chain' || ctx.caseId !== 'C01') return false;
    if (ctx.n !== 1 || ctx.state?.done || ctx.session?.run) return false;
    if (ctx.session?.view !== 'receipt') return false;
    const r = ctx.state?.history?.at(-1);
    return Boolean(r && r.day === 1 && ctx.before);
  }

  function getState(session) {
    let st = store.get(session);
    if (!st) {
      st = {
        pick24: '',
        pick25: '',
        checked1: false,
        revised1: false,
        attempts1: 0,
        error1: '',
        hint1Open: false,
        usedHint1: false,

        pickNoLate: '',
        checked2: false,
        revised2: false,
        attempts2: 0,
        error2: '',
        hint2Open: false,
        usedHint2: false,

        onTimePct: DEFAULT_ON_TIME,
        lateFeeOn: true,
        customFareRaw: '24.40',
        customFareCents: 2440,
        customFareErr: ''
      };
      store.set(session, st);
    }
    return st;
  }

  function resetState(session) {
    store.delete(session);
    return getState(session);
  }

  function describeOrigin(r) {
    const pay = r.当日收付 || {运费: 0, 迟到费: 0};
    const act = r.action || '不发车';
    if (act === '不发车') {
      return `你今天原签的是 <b>不发车</b>（实付运费 0 元、晚到费 0 元）。下方加练另取「<b>丙 → 甲</b>」1 箱做换价假设，与你实签的原单和日账完全分开。`;
    }
    const feeTxt = pay.迟到费 > 0
      ? `实付运费 ${pay.运费} 元、晚到费 ${pay.迟到费} 元`
      : `实付运费 ${pay.运费} 元、准时到达（晚到费 0 元）`;
    if (/^丙\s*→\s*甲/.test(act)) {
      return `你今天原签的是 <b>丙 → 甲</b>（8 件，${feeTxt}）。下方仅把这趟车的运费换成司机新报价做假设试算，不改动原单、日账与进度。`;
    }
    return `你今天原签的是 <b>${esc(act)}</b>（${feeTxt}）。下方另取「<b>丙 → 甲</b>」1 箱做换价假设，不论原单怎么签都不会冒充实账。`;
  }

  const pctPos = cents => Math.min(100, Math.max(0, (cents / SCALE_MAX_CENTS) * 100));

  // ── 共享运费标尺（0 – 32 元真实比例；24 居上轨，25 居下轨，32 元严格贴右端） ──
  function renderRuler({onTimePct, lateFeeCents, revealed, customFareCents = null, title = ''}) {
    const r24 = calc({onTimePct, fareCents: Q1_CENTS, lateFeeCents});
    const r25 = calc({onTimePct, fareCents: Q2_CENTS, lateFeeCents});
    const beCents = r24.breakEvenCents;
    const bePct = pctPos(beCents);
    const x24 = pctPos(Q1_CENTS); // 75.00%
    const x25 = pctPos(Q2_CENTS); // 78.125%

    const cls24 = !revealed ? '' : (r24.netCents > 0 ? 'is-go' : 'is-stop');
    const cls25 = !revealed ? '' : (r25.netCents > 0 ? 'is-go' : 'is-stop');

    const hasCustom = revealed && customFareCents !== null && customFareCents !== Q1_CENTS && customFareCents !== Q2_CENTS;
    let customDotHtml = '';
    let customLblHtml = '';
    if (hasCustom) {
      const rC = calc({onTimePct, fareCents: customFareCents, lateFeeCents});
      const xC = pctPos(customFareCents);
      const clsC = rC.netCents > 0 ? 'is-go' : 'is-stop';
      const overText = customFareCents > SCALE_MAX_CENTS ? `${fmtShortYuan(customFareCents)} →` : `自填 ${fmtShortYuan(customFareCents)}`;
      const posCls = xC < 26 ? 'is-left' : xC > 55 ? 'is-left' : 'is-mid';
      const posStyle = posCls === 'is-mid' ? ` style="left:${xC.toFixed(2)}%"` : '';
      customDotHtml = `<i class="fl-dot fl-dot-custom ${clsC}" style="left:${xC.toFixed(2)}%"></i>`;
      customLblHtml = `<span class="fl-lbl-custom ${posCls}"${posStyle}>${esc(overText)}</span>`;
    }

    const zonesHtml = revealed ? (
      beCents <= 0
        ? `<i class="fl-zone-stop" style="left:0"></i><i class="fl-be-pin" style="left:0%"></i>`
        : beCents >= SCALE_MAX_CENTS
          ? `<i class="fl-zone-go" style="width:100%"></i><i class="fl-be-pin" style="left:100%"></i>`
          : `<i class="fl-zone-go" style="width:${bePct.toFixed(2)}%"></i><i class="fl-zone-stop" style="left:${bePct.toFixed(2)}%"></i><i class="fl-be-pin" style="left:${bePct.toFixed(2)}%"></i>`
    ) : '';

    const footHtml = revealed
      ? `<div class="fl-ruler-foot">
          <span>${beCents < 0
            ? `保本运费 <b class="neg fl-num">${fmtCents(beCents)}</b>（运费 0 元也亏 ${fmtCents(-beCents)}）`
            : `保本运费 <b class="fl-num">${fmtCents(beCents)}</b>（预期毛利 ${fmtCents(r24.expectedGainCents)} − 预期晚到费 ${fmtCents(r24.expectedLateCents)}）`
          }</span>
          <span><b class="${r24.netCents > 0 ? 'pos' : 'neg'} fl-num">24 元 ${fmtSignedCents(r24.netCents)}</b> · <b class="${r25.netCents > 0 ? 'pos' : 'neg'} fl-num">25 元 ${fmtSignedCents(r25.netCents)}</b></span>
        </div>`
      : `<div class="fl-ruler-foot">
          <span>保本线位置：<b>先在下方选定两张单，点核算后落标尺</b></span>
          <span>数轴按 0 – 32 元（满箱毛利）真实比例绘制</span>
        </div>`;

    const feeLabel = lateFeeCents > 0 ? `含 ${fmtShortYuan(lateFeeCents)}晚到费` : '取消晚到费（0 元）';
    return `<div class="fl-ruler-card">
      <div class="fl-ruler-head">
        <span><b>${esc(title || '同一把运费尺（0 – 32 元，满箱毛利 32 元）')}</b>${revealed ? '：线左发车为正，线右停发更省' : '：先看两张报价的相对位置'}</span>
        <span class="fl-num">${onTimePct}% 准时 · ${feeLabel}</span>
      </div>
      <div class="fl-ruler-stage" role="img" aria-label="${esc(revealed
        ? `0 至 32 元运费尺：${onTimePct}% 准时、${feeLabel}下保本运费 ${fmtCents(beCents)}；24 元净期望 ${fmtSignedCents(r24.netCents)}，25 元净期望 ${fmtSignedCents(r25.netCents)}`
        : `0 至 32 元运费尺：标出报价一 24 元与报价二 25 元，保本价待先判后核算`)}">
        <div class="fl-lane-top" aria-hidden="true">
          ${customLblHtml}
          <span class="fl-lbl-top ${cls24}" style="left:${x24.toFixed(2)}%">报价一 24 元</span>
        </div>
        <div class="fl-track" aria-hidden="true">
          <i class="fl-tick" style="left:25%"></i>
          <i class="fl-tick" style="left:50%"></i>
          <i class="fl-tick" style="left:75%"></i>
          ${zonesHtml}
          <i class="fl-stem-up ${cls24}" style="left:${x24.toFixed(2)}%"></i>
          <i class="fl-dot fl-dot-q1 ${cls24}" style="left:${x24.toFixed(2)}%"></i>
          <i class="fl-stem-down ${cls25}" style="left:${x25.toFixed(2)}%"></i>
          <i class="fl-dot fl-dot-q2 ${cls25}" style="left:${x25.toFixed(2)}%"></i>
          ${customDotHtml}
        </div>
        <div class="fl-lane-bottom" aria-hidden="true">
          <span class="fl-lbl-bottom ${cls25}">报价二 25 元</span>
        </div>
        <div class="fl-axis" aria-hidden="true">
          <span class="fl-axis-l">0 元</span>
          <span class="fl-axis-m">16 元</span>
          <span class="fl-axis-r">32 元</span>
        </div>
      </div>
      ${footHtml}
    </div>`;
  }

  function renderSlip({code, priceYuan, shapeCls, picked, revealed, res}) {
    const toneCls = !revealed ? '' : (res.netCents > 0 ? 'is-go' : 'is-stop');
    const correctChoice = res.netCents > 0 ? 'go' : 'stop';
    const matched = picked === correctChoice;

    let deltaHtml = '<span class="fl-slip-delta is-pending">待你先判</span>';
    let subHtml = '先选发车或停发，点下方「核算这两张单」核对。';
    if (revealed) {
      const signCls = res.netCents > 0 ? 'pos' : 'neg';
      const distCents = Math.abs(res.netCents);
      const sideTxt = res.netCents > 0
        ? `低于保本价 ${fmtCents(distCents)} · 核算建议：<b class="pos">发车</b>`
        : res.netCents === 0
          ? `恰好打平 · 按只签赚钱单规则：<b>停发</b>`
          : `高于保本价 ${fmtCents(distCents)} · 核算建议：<b class="neg">停发</b>`;
      const matchTxt = matched ? '（与你的判断一致）' : '（与你的判断相反，可直接改判）';
      deltaHtml = `<span class="fl-slip-delta ${signCls}">${fmtSignedCents(res.netCents)}</span>`;
      subHtml = `${sideTxt}${matchTxt}`;
    }

    return `<div class="fl-slip ${toneCls}">
      <div class="fl-slip-top">
        <span class="fl-slip-price"><i class="fl-slip-shape ${shapeCls} ${toneCls}" aria-hidden="true"></i>报价${code === '24' ? '一' : '二'} · ${priceYuan} 元</span>
        ${deltaHtml}
      </div>
      <p class="fl-slip-sub">${subHtml}</p>
      <div class="fl-choice-row" role="group" aria-label="报价 ${priceYuan} 元的决定">
        <button type="button" class="fl-choice is-go-btn" data-fl-pick="${code}:go" aria-pressed="${picked === 'go'}">发车</button>
        <button type="button" class="fl-choice is-stop-btn" data-fl-pick="${code}:stop" aria-pressed="${picked === 'stop'}">停发</button>
      </div>
    </div>`;
  }

  function renderStage1Feedback(st, r24, r25) {
    const ok24 = st.pick24 === 'go';
    const ok25 = st.pick25 === 'stop';
    const bothOk = ok24 && ok25;
    const hintNote = st.usedHint1 ? '（已查看思路提示）' : '（未看提示独立判断）';
    const revNote = st.revised1 ? '你已改判，' : '';

    let lead = '';
    if (bothOk) {
      lead = `<p><b class="pos">${revNote}两张单的判断都与预期增量一致</b>${hintNote}。加 1 元正好从保本价 <b>24.40 元</b> 的左侧跨到右侧，所以 24 元发车、25 元停发。</p>`;
    } else if (!ok24 && !ok25) {
      lead = `<p><b class="neg">${revNote}两张单都与预期增量相反</b>${hintNote}：24 元低于保本价 24.40 元（预期 <b class="pos">+0.40 元</b>，应发车），25 元高于保本价（预期 <b class="neg">−0.60 元</b>，应停发）。你可以直接在上方两张单上点选改判。</p>`;
    } else if (!ok24) {
      lead = `<p><b class="neg">${revNote}25 元判对了，24 元可以再看一眼</b>${hintNote}：24 元比保本价 24.40 元低 0.40 元，预期净增 <b class="pos">+0.40 元</b>，值得发车。你可以直接在上方改判。</p>`;
    } else {
      lead = `<p><b class="neg">${revNote}24 元判对了，25 元可以再看一眼</b>${hintNote}：加这 1 元后超过保本价 24.40 元，预期净增变为 <b class="neg">−0.60 元</b>，不如停发。你可以直接在上方改判。</p>`;
    }

    return `<div class="fl-feedback${bothOk ? '' : ' is-mismatch'}" tabindex="-1" role="status" aria-live="polite">
      ${lead}
      <dl class="fl-formula">
        <div><dt>准时预期毛利（8×4×80%）</dt><dd class="pos">${fmtSignedCents(r24.expectedGainCents)}</dd></div>
        <div><dt>预期晚到费（6×20%）</dt><dd class="neg">−${fmtCents(r24.expectedLateCents)}</dd></div>
        <div><dt>保本运费（打平即停发）</dt><dd>${fmtCents(r24.breakEvenCents)}</dd></div>
      </dl>
    </div>`;
  }

  function renderStage2(st) {
    const r25NoLate = calc({onTimePct: DEFAULT_ON_TIME, fareCents: Q2_CENTS, lateFeeCents: 0});
    const matched = st.pickNoLate === 'go';
    const hintNote = st.usedHint2 ? '（已查看思路提示）' : '（未看提示独立判断）';
    const revNote = st.revised2 ? '你已改判，' : '';

    let resultHtml = '';
    if (st.checked2) {
      resultHtml = `<div class="fl-feedback${matched ? '' : ' is-mismatch'}" tabindex="-1" role="status" aria-live="polite">
        <p><b class="${matched ? 'pos' : 'neg'}">${matched ? `${revNote}判断与新条款一致：改签发车` : `${revNote}取消晚到费后，25 元已转为赚钱，建议改签发车`}</b>${hintNote}。</p>
        <p>省去 6 元晚到费后，不用再扣 <b>1.20 元</b> 预期晚到费，保本运费从 <b>24.40 元</b> 上移到 <b>25.60 元</b>；同一张 25 元报价单的净期望由 <b class="neg">−0.60 元</b> 变为 <b class="pos">${fmtSignedCents(r25NoLate.netCents)}</b>（25.60 − 25.00）。你可以继续点上方按钮改判，或在下方自由调参验证。</p>
      </div>`;
    }

    return `<section class="fl-stage2" aria-label="第二步：取消晚到费再试">
      <h3>第二步：取消 6 元晚到费，仍报 25 元还停发吗？</h3>
      <p class="fl-stage2-lead">仍按 <b>80% 准时</b>、满箱毛利 32 元，司机报价不变仍是 <b>25 元</b>，但合同改为<b>晚到不另收 6 元</b>（晚到仍错过今天客流）。先自己算一遍再做决定：</p>
      <div class="fl-stage2-choices" role="group" aria-label="取消晚到费后 25 元的决定">
        <button type="button" class="fl-choice is-go-btn" data-fl-nolate="go" aria-pressed="${st.pickNoLate === 'go'}">改签发车</button>
        <button type="button" class="fl-choice is-stop-btn" data-fl-nolate="stop" aria-pressed="${st.pickNoLate === 'stop'}">仍然停发</button>
      </div>
      <div class="fl-actions">
        ${st.checked2 ? '' : '<button type="button" class="fl-primary" data-fl-check2>核对改签结果</button>'}
        <button type="button" class="fl-link-btn" data-fl-hint2 aria-expanded="${st.hint2Open}">${st.hint2Open ? '收起思路提示' : '看一步提示（不给答案）'}</button>
      </div>
      <p class="fl-err" role="alert">${esc(st.error2)}</p>
      ${st.hint2Open ? '<p class="fl-hint-box"><b>思路提示：</b>晚到费从 6 元降到 0 元，预期晚到费这一项归零；用准时预期毛利直接和 25 元比大小即可。</p>' : ''}
      ${resultHtml}
    </section>`;
  }

  function renderExplorer(st) {
    const activeFee = st.checked2 ? (st.lateFeeOn ? LATE_FEE_CENTS : 0) : LATE_FEE_CENTS;
    const res = calc({onTimePct: st.onTimePct, fareCents: st.customFareCents, lateFeeCents: activeFee});
    const verdictCls = res.netCents > 0 ? 'pos' : 'neg';
    const verdictTxt = res.verdict === 'go'
      ? `发车（${fmtSignedCents(res.netCents)}）`
      : res.verdict === 'tie'
        ? '刚好打平（0.00 元，按只签赚钱单停发）'
        : `停发（${fmtSignedCents(res.netCents)}）`;

    const rulerTitle = st.checked2 && activeFee === 0
      ? '自由试算运费尺（取消晚到费后）'
      : '自由试算运费尺（实时跟随输入重算）';

    return `<section class="fl-explorer" aria-label="改准时率或运费查看保本点">
      <div class="fl-explorer-head">
        <h3>改准时率或运费，看保本点怎么移</h3>
        <button type="button" class="fl-link-btn" data-fl-exp-reset>还原默认（80% · 晚到费 6 元）</button>
      </div>

      ${renderRuler({
        onTimePct: st.onTimePct,
        lateFeeCents: activeFee,
        revealed: true,
        customFareCents: st.customFareCents,
        title: rulerTitle
      })}

      <div class="fl-exp-grid">
        <div class="fl-ctrl-group">
          <div class="fl-ctrl-label">
            <label for="fl-ontime-range">假设准时率（晚到率 ${100 - st.onTimePct}%）</label>
            <b data-fl-ontime-val>${st.onTimePct}%</b>
          </div>
          <div class="fl-slider-row">
            <button type="button" class="fl-step-btn" data-fl-step="-1" aria-label="准时率减 1 个百分点"${st.onTimePct <= 0 ? ' disabled' : ''}>−1%</button>
            <input id="fl-ontime-range" class="fl-range" data-fl-range type="range" min="0" max="100" step="1" value="${st.onTimePct}" aria-valuetext="准时率 ${st.onTimePct}%，保本运费 ${fmtCents(res.breakEvenCents)}">
            <button type="button" class="fl-step-btn" data-fl-step="1" aria-label="准时率加 1 个百分点"${st.onTimePct >= 100 ? ' disabled' : ''}>+1%</button>
          </div>
          <div class="fl-presets" role="group" aria-label="常用准时率">
            <button type="button" class="fl-pre" data-fl-pct="80" aria-pressed="${st.onTimePct === 80}">80% 先验</button>
            <button type="button" class="fl-pre" data-fl-pct="0" aria-pressed="${st.onTimePct === 0}">0% 全晚到</button>
            <button type="button" class="fl-pre" data-fl-pct="100" aria-pressed="${st.onTimePct === 100}">100% 必准时</button>
          </div>
        </div>

        <div class="fl-ctrl-group">
          <div class="fl-ctrl-label">
            <label for="fl-fare-input">自填运费试算（0 – 100 元）</label>
            <b class="fl-num">${fmtCents(st.customFareCents)}</b>
          </div>
          <div class="fl-fare-input-row">
            <input id="fl-fare-input" class="fl-fare-input" data-fl-fare type="text" inputmode="decimal" autocomplete="off" value="${esc(st.customFareRaw)}" aria-invalid="${Boolean(st.customFareErr)}" aria-describedby="fl-fare-err">
            <span class="fl-fare-unit">元</span>
          </div>
          <p id="fl-fare-err" class="fl-err" role="alert">${esc(st.customFareErr)}</p>
          <div class="fl-presets" role="group" aria-label="快捷填入运费">
            <button type="button" class="fl-pre" data-fl-setfare="24.00" aria-pressed="${st.customFareCents === 2400}">24 元</button>
            <button type="button" class="fl-pre" data-fl-setfare="${res.breakEvenCents >= 0 ? (res.breakEvenCents / 100).toFixed(2) : '0.00'}" data-fl-be-preset${res.breakEvenCents >= 0 ? '' : ' hidden'} aria-pressed="${res.breakEvenCents >= 0 && st.customFareCents === res.breakEvenCents}">${res.breakEvenCents >= 0 ? `${(res.breakEvenCents / 100).toFixed(2)} 保本` : '保本'}</button>
            <button type="button" class="fl-pre" data-fl-setfare="25.00" aria-pressed="${st.customFareCents === 2500}">25 元</button>
            <button type="button" class="fl-pre" data-fl-setfare="26.00" aria-pressed="${st.customFareCents === 2600}">26 元（第7章）</button>
          </div>
        </div>
      </div>

      <div class="fl-fee-toggle" role="group" aria-label="晚到费条款切换">
        <button type="button" class="fl-pre" data-fl-fee="600" aria-pressed="${activeFee === LATE_FEE_CENTS}">含 6 元晚到费</button>
        <button type="button" class="fl-pre" data-fl-fee="0" aria-pressed="${activeFee === 0}"${st.checked2 ? '' : ' disabled'}>取消晚到费（0 元）</button>
      </div>
      ${st.checked2 ? '' : '<p class="fl-fee-note">完成上方「第二步：取消 6 元晚到费再试」后，即可在此自由切换 6 元 / 0 元晚到费。</p>'}

      <dl class="fl-exp-summary" aria-live="polite">
        <div>
          <dt>当前保本运费</dt>
          <dd class="${res.breakEvenCents < 0 ? 'neg' : ''}">${fmtCents(res.breakEvenCents)}</dd>
        </div>
        <div>
          <dt>自填 ${fmtShortYuan(st.customFareCents)} 净期望</dt>
          <dd class="${verdictCls}">${verdictTxt}</dd>
        </div>
        <div>
          <dt>该运费所需保本准时率</dt>
          <dd>${esc(res.beRateText)}</dd>
        </div>
      </dl>
      <p class="fl-exp-detail">精确算式（整数分核算）：准时预期毛利 <b>8 × 4 × ${st.onTimePct}% = ${fmtCents(res.expectedGainCents)}</b> − 预期晚到费 <b>${activeFee / 100} × ${100 - st.onTimePct}% = ${fmtCents(res.expectedLateCents)}</b> − 运费 <b>${fmtCents(res.fareCents)}</b> = <b class="${verdictCls}">${fmtSignedCents(res.netCents)}</b>。</p>
    </section>`;
  }

  function renderBookClauses() {
    const trial = calc({onTimePct: DEFAULT_ON_TIME, ...TRIAL_CLAUSE});
    const ch07 = calc({onTimePct: DEFAULT_ON_TIME, ...CH07_CLAUSE});
    const diffCents = ch07.netCents - trial.netCents; // -40 - 1240 = -1280 (-12.80 元)

    return `<section class="fl-clauses" aria-label="书里两份收费条款对照与先验来源">
      <h3>为什么书里同样是丙到甲、80% 准时，建议却相反？</h3>
      <p class="fl-clauses-lead">把试签和第 7 章的两份收费约定摆在同一张表里（下表净增量<strong>均为 80% 准时假设下的预期值</strong>，不是某日打烊后的实收账）：</p>
      <div class="fl-table-wrap" tabindex="0">
        <table class="fl-table">
          <thead>
            <tr>
              <th scope="col">来源与路线</th>
              <th scope="col">发车运费</th>
              <th scope="col">晚到另付</th>
              <th scope="col">80% 准时预期增量</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">十店试签 C01 第 1 天（丙 → 甲）</th>
              <td data-col="发车运费">${fmtCents(trial.fareCents)}</td>
              <td data-col="晚到另付">${fmtCents(trial.lateFeeCents)}</td>
              <td data-col="80% 准时预期增量" class="pos">${fmtSignedCents(trial.netCents)}（预期，发车）</td>
            </tr>
            <tr>
              <th scope="row">第 7 章「失败边界与加练」（丙 → 甲）</th>
              <td data-col="发车运费">${fmtCents(ch07.fareCents)}</td>
              <td data-col="晚到另付">${fmtCents(ch07.lateFeeCents)}</td>
              <td data-col="80% 准时预期增量" class="neg">${fmtSignedCents(ch07.netCents)}（预期，停发）</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="fl-clauses-lead">第 7 章省去预期晚到费 <b>1.20 元</b>，却多付 <b>14.00 元</b> 发车运费，预期净额少了 <b>${fmtCents(-diffCents)}</b>。按固定 26 元条款，准时率须严格超过 <b>81.25%</b> 才赚钱。</p>

      <p class="fl-prior-note"><b>80% 准时从哪儿来？</b>十店试签开局还没有签收记录，模型先按 <b>4 次准时、1 次晚到</b> 的先验起算（4/5 = 80%）；第 7 章则以 80% 作为教学假设。两处皆为合成情景与先验估计，拿到真实门店决策前，须先查同路线、同时段的签收记录并核对承运合同。</p>

      <div class="fl-study-row">
        <button type="button" class="fl-study-btn" data-study-page="ch07" data-study-heading="失败边界与加练" data-fl-study>去第 07 章核对「失败边界与加练」 →</button>
        <span class="fl-study-hint">看完关掉阅读器会回到本页，已填答案与试算会保留。</span>
      </div>
    </section>`;
  }

  function buildHTML(st, originText, sig) {
    const r24 = calc({onTimePct: DEFAULT_ON_TIME, fareCents: Q1_CENTS, lateFeeCents: LATE_FEE_CENTS});
    const r25 = calc({onTimePct: DEFAULT_ON_TIME, fareCents: Q2_CENTS, lateFeeCents: LATE_FEE_CENTS});

    return `<section class="fl-section" data-fl-root data-fl-sig="${esc(sig)}" aria-labelledby="fl-heading">
      <div class="fl-header">
        <div class="fl-header-main">
          <span class="fl-kicker">可选加练 · 丙到甲换价假设（不挡翻页，不改原单与日账）</span>
          <h2 id="fl-heading" class="fl-title">司机加一元，还发吗？</h2>
        </div>
        ${st.checked1 || st.pick24 || st.pick25 ? '<button type="button" class="fl-reset-all" data-fl-reset-all>清空重练</button>' : ''}
      </div>

      <p class="fl-origin">${originText}</p>

      <div class="fl-facts">
        <span>甲店缺 <b>1 箱（${BOX} 件）</b>，每件毛利 <b>4 元</b></span>
        <span>丙店发后剩 8 件够计划，发方少卖 <b>0 件</b></span>
        <span>发车即付运费，晚到另付 <b>6 元</b></span>
        <span>估计 <b>80% 准时</b>（开局 4 准 1 晚先验）</span>
        <span>只签预期能多赚钱的单（停发按 0 元）</span>
      </div>

      ${renderRuler({
        onTimePct: DEFAULT_ON_TIME,
        lateFeeCents: LATE_FEE_CENTS,
        revealed: st.checked1,
        title: '同一把运费尺（0 – 32 元，满箱毛利 32 元）'
      })}

      <div class="fl-step-head">
        <h3>第一步：司机先报 24 元，又加到 25 元，分别签不签？</h3>
        <span class="fl-step-note">${st.checked1 ? '可随时点选改判' : '先各选一项，再点核算'}</span>
      </div>

      <div class="fl-slips">
        ${renderSlip({code: '24', priceYuan: 24, shapeCls: 'is-circle', picked: st.pick24, revealed: st.checked1, res: r24})}
        ${renderSlip({code: '25', priceYuan: 25, shapeCls: 'is-diamond', picked: st.pick25, revealed: st.checked1, res: r25})}
      </div>

      <div class="fl-actions">
        ${st.checked1 ? '' : '<button type="button" class="fl-primary" data-fl-check1>核算这两张单</button>'}
        <button type="button" class="fl-link-btn" data-fl-hint1 aria-expanded="${st.hint1Open}">${st.hint1Open ? '收起思路提示' : '看一步提示（不给答案）'}</button>
      </div>
      <p class="fl-err" role="alert">${esc(st.error1)}</p>
      ${st.hint1Open ? '<p class="fl-hint-box"><b>思路提示：</b>先算准时到能多赚多少预期毛利（8 件 × 4 元 × 准时率），再减去预期晚到费（6 元 × 晚到率），剩下的就是这趟车最多愿意付的保本运费。</p>' : ''}

      ${st.checked1 ? renderStage1Feedback(st, r24, r25) : ''}
      ${st.checked1 ? renderStage2(st) : ''}
      ${st.checked1 ? renderExplorer(st) : ''}
      ${st.checked1 ? renderBookClauses() : ''}
    </section>`;
  }

  function render(ctx) {
    if (!isEligible(ctx)) {
      active = null;
      return '';
    }
    const r = ctx.state.history.at(-1);
    const st = getState(ctx.session);
    const originText = describeOrigin(r);
    const sig = `C01|1|${r.action}|${r.cash}`;
    active = {ctx, session: ctx.session, state: st, sig, originText};
    return buildHTML(st, originText, sig);
  }

  function rerender(focusSel = '', preserveRange = false) {
    if (!active) return;
    const oldRoot = document.querySelector(`[data-fl-root][data-fl-sig="${CSS.escape(active.sig)}"]`);
    if (!oldRoot) return;

    // 拖动滑块或连续输入运费框时，尽量避免丢焦或打断指针
    if (preserveRange) {
      const range = oldRoot.querySelector('[data-fl-range]');
      const input = oldRoot.querySelector('[data-fl-fare]');
      const activeEl = document.activeElement;
      const wasRange = activeEl === range;
      const wasInput = activeEl === input;
      const selStart = wasInput ? input.selectionStart : null;
      const selEnd = wasInput ? input.selectionEnd : null;

      // 仅就地更新自由试算区块内的展示，保留 input / range 元素本身！
      const exp = oldRoot.querySelector('.fl-explorer');
      if (exp) {
        const st = active.state;
        const activeFee = st.checked2 ? (st.lateFeeOn ? LATE_FEE_CENTS : 0) : LATE_FEE_CENTS;
        const res = calc({onTimePct: st.onTimePct, fareCents: st.customFareCents, lateFeeCents: activeFee});
        const rulerWrap = exp.querySelector('.fl-ruler-card');
        if (rulerWrap) {
          const tmp = document.createElement('div');
          tmp.innerHTML = renderRuler({
            onTimePct: st.onTimePct,
            lateFeeCents: activeFee,
            revealed: true,
            customFareCents: st.customFareCents,
            title: st.checked2 && activeFee === 0 ? '自由试算运费尺（取消晚到费后）' : '自由试算运费尺（实时跟随输入重算）'
          });
          rulerWrap.replaceWith(tmp.firstElementChild);
        }
        const valEl = exp.querySelector('[data-fl-ontime-val]');
        if (valEl) valEl.textContent = `${st.onTimePct}%`;
        const lbl = exp.querySelector('label[for="fl-ontime-range"]');
        if (lbl) lbl.textContent = `假设准时率（晚到率 ${100 - st.onTimePct}%）`;
        const fareLblB = exp.querySelector('label[for="fl-fare-input"]')?.nextElementSibling;
        if (fareLblB) fareLblB.textContent = fmtCents(st.customFareCents);
        const decBtn = exp.querySelector('[data-fl-step="-1"]');
        if (decBtn) decBtn.disabled = st.onTimePct <= 0;
        const incBtn = exp.querySelector('[data-fl-step="1"]');
        if (incBtn) incBtn.disabled = st.onTimePct >= 100;
        if (range) {
          if (!wasRange) range.value = String(st.onTimePct);
          range.setAttribute('aria-valuetext', `准时率 ${st.onTimePct}%，保本运费 ${fmtCents(res.breakEvenCents)}`);
        }
        if (input) {
          if (!wasInput) input.value = st.customFareRaw;
          input.setAttribute('aria-invalid', String(Boolean(st.customFareErr)));
        }
        const errEl = exp.querySelector('#fl-fare-err');
        if (errEl) errEl.textContent = st.customFareErr;
        exp.querySelectorAll('[data-fl-pct]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.flPct) === st.onTimePct)));
        const bePreset = exp.querySelector('[data-fl-be-preset]');
        if (bePreset) {
          if (res.breakEvenCents >= 0) {
            const beStr = (res.breakEvenCents / 100).toFixed(2);
            bePreset.hidden = false;
            bePreset.dataset.flSetfare = beStr;
            bePreset.textContent = `${beStr} 保本`;
          } else {
            bePreset.hidden = true;
          }
        }
        exp.querySelectorAll('[data-fl-setfare]').forEach(b => {
          const c = Math.round(Number(b.dataset.flSetfare) * 100);
          b.setAttribute('aria-pressed', String(!b.hidden && c === st.customFareCents));
        });
        const verdictCls = res.netCents > 0 ? 'pos' : 'neg';
        const verdictTxt = res.verdict === 'go'
          ? `发车（${fmtSignedCents(res.netCents)}）`
          : res.verdict === 'tie'
            ? '刚好打平（0.00 元，按只签赚钱单停发）'
            : `停发（${fmtSignedCents(res.netCents)}）`;
        const sumEl = exp.querySelector('.fl-exp-summary');
        if (sumEl) {
          sumEl.innerHTML = `<div><dt>当前保本运费</dt><dd class="${res.breakEvenCents < 0 ? 'neg' : ''}">${fmtCents(res.breakEvenCents)}</dd></div>
            <div><dt>自填 ${fmtShortYuan(st.customFareCents)} 净期望</dt><dd class="${verdictCls}">${verdictTxt}</dd></div>
            <div><dt>该运费所需保本准时率</dt><dd>${esc(res.beRateText)}</dd></div>`;
        }
        const detEl = exp.querySelector('.fl-exp-detail');
        if (detEl) {
          detEl.innerHTML = `精确算式（整数分核算）：准时预期毛利 <b>8 × 4 × ${st.onTimePct}% = ${fmtCents(res.expectedGainCents)}</b> − 预期晚到费 <b>${activeFee / 100} × ${100 - st.onTimePct}% = ${fmtCents(res.expectedLateCents)}</b> − 运费 <b>${fmtCents(res.fareCents)}</b> = <b class="${verdictCls}">${fmtSignedCents(res.netCents)}</b>。`;
        }
        if (wasInput && selStart !== null) {
          try { input.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
        }
        return;
      }
    }

    const wrap = document.createElement('div');
    wrap.innerHTML = buildHTML(active.state, active.originText, active.sig);
    const nextRoot = wrap.firstElementChild;
    oldRoot.replaceWith(nextRoot);
    if (focusSel) {
      const target = nextRoot.querySelector(focusSel);
      if (target && !target.disabled) target.focus({preventScroll: true});
    }
  }

  function applyCustomFare(raw) {
    if (!active) return;
    const st = active.state;
    st.customFareRaw = raw;
    const parsed = parseYuanToCents(raw);
    if (parsed.error) {
      st.customFareErr = parsed.error;
    } else {
      st.customFareCents = parsed.cents;
      st.customFareErr = '';
    }
    rerender('', true);
  }

  // ── 独立事件委托（仅处理 [data-fl-root] 内自有控件） ──
  document.addEventListener('input', e => {
    if (!active) return;
    const root = e.target.closest?.('[data-fl-root]');
    if (!root || root.dataset.flSig !== active.sig) return;

    if (e.target.matches('[data-fl-range]')) {
      const pct = Math.min(100, Math.max(0, Math.round(Number(e.target.value))));
      if (!Number.isFinite(pct)) return;
      active.state.onTimePct = pct;
      rerender('', true);
      return;
    }
    if (e.target.matches('[data-fl-fare]') && !e.isComposing) {
      applyCustomFare(e.target.value);
    }
  });

  document.addEventListener('compositionend', e => {
    if (!active || !e.target.matches?.('[data-fl-fare]')) return;
    const root = e.target.closest?.('[data-fl-root]');
    if (!root || root.dataset.flSig !== active.sig) return;
    applyCustomFare(e.target.value);
  });

  document.addEventListener('keydown', e => {
    if (!active || !e.target.matches?.('[data-fl-fare]')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229 || e.repeat) return;
      applyCustomFare(e.target.value);
    }
  });

  document.addEventListener('click', e => {
    if (!active) return;
    const el = e.target.closest?.('[data-fl-pick],[data-fl-check1],[data-fl-hint1],[data-fl-nolate],[data-fl-check2],[data-fl-hint2],[data-fl-step],[data-fl-pct],[data-fl-setfare],[data-fl-fee],[data-fl-exp-reset],[data-fl-reset-all],[data-fl-study]');
    if (!el || el.disabled) return;
    const root = el.closest('[data-fl-root]');
    if (!root || root.dataset.flSig !== active.sig) return;
    const st = active.state;

    if (el.hasAttribute('data-fl-pick')) {
      const [code, val] = el.dataset.flPick.split(':');
      const prev = code === '24' ? st.pick24 : st.pick25;
      if (code === '24') st.pick24 = val;
      else st.pick25 = val;
      st.error1 = '';
      if (st.checked1 && prev !== val) {
        st.revised1 = true;
        st.attempts1++;
      }
      rerender(`[data-fl-pick="${code}:${val}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-check1')) {
      if (!st.pick24 || !st.pick25) {
        const missing = !st.pick24 && !st.pick25
          ? '请先给 24 元和 25 元两张报价单各选「发车」或「停发」，再核算。'
          : !st.pick24
            ? '还差「报价一 · 24 元」未选，请先决定发车或停发。'
            : '还差「报价二 · 25 元」未选，请先决定发车或停发。';
        st.error1 = missing;
        rerender(!st.pick24 ? '[data-fl-pick="24:go"]' : '[data-fl-pick="25:go"]');
        return;
      }
      st.error1 = '';
      st.checked1 = true;
      st.attempts1++;
      rerender('.fl-feedback');
      return;
    }

    if (el.hasAttribute('data-fl-hint1')) {
      st.hint1Open = !st.hint1Open;
      if (st.hint1Open) st.usedHint1 = true;
      rerender('[data-fl-hint1]');
      return;
    }

    if (el.hasAttribute('data-fl-nolate')) {
      const val = el.dataset.flNolate;
      const prev = st.pickNoLate;
      st.pickNoLate = val;
      st.error2 = '';
      if (st.checked2 && prev !== val) {
        st.revised2 = true;
        st.attempts2++;
      }
      rerender(`[data-fl-nolate="${val}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-check2')) {
      if (!st.pickNoLate) {
        st.error2 = '请先决定取消 6 元晚到费后 25 元改签发车还是仍然停发，再核对。';
        rerender('[data-fl-nolate="go"]');
        return;
      }
      st.error2 = '';
      const firstTime = !st.checked2;
      st.checked2 = true;
      st.attempts2++;
      if (firstTime) {
        st.lateFeeOn = false;
        st.onTimePct = DEFAULT_ON_TIME;
        st.customFareRaw = '25.00';
        st.customFareCents = Q2_CENTS;
        st.customFareErr = '';
      }
      rerender('.fl-stage2 .fl-feedback');
      return;
    }

    if (el.hasAttribute('data-fl-hint2')) {
      st.hint2Open = !st.hint2Open;
      if (st.hint2Open) st.usedHint2 = true;
      rerender('[data-fl-hint2]');
      return;
    }

    if (el.hasAttribute('data-fl-step')) {
      const d = Number(el.dataset.flStep);
      st.onTimePct = Math.min(100, Math.max(0, st.onTimePct + d));
      rerender(`[data-fl-step="${d}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-pct')) {
      const p = Math.min(100, Math.max(0, Number(el.dataset.flPct)));
      st.onTimePct = p;
      rerender(`[data-fl-pct="${p}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-setfare')) {
      const raw = el.dataset.flSetfare;
      const parsed = parseYuanToCents(raw);
      if (!parsed.error) {
        st.customFareRaw = raw;
        st.customFareCents = parsed.cents;
        st.customFareErr = '';
      }
      rerender(`[data-fl-setfare="${raw}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-fee')) {
      if (!st.checked2) return;
      st.lateFeeOn = Number(el.dataset.flFee) > 0;
      rerender(`[data-fl-fee="${el.dataset.flFee}"]`);
      return;
    }

    if (el.hasAttribute('data-fl-exp-reset')) {
      st.onTimePct = DEFAULT_ON_TIME;
      st.lateFeeOn = true;
      st.customFareRaw = '24.40';
      st.customFareCents = 2440;
      st.customFareErr = '';
      rerender('[data-fl-exp-reset]');
      return;
    }

    if (el.hasAttribute('data-fl-reset-all')) {
      active.state = resetState(active.session);
      rerender('[data-fl-pick="24:go"]');
      return;
    }

    if (el.hasAttribute('data-fl-study')) {
      // 主编合稿时可通过 data-study-page / data-study-heading 统一接管精确小节往返；
      // 独立运行时若阅读器未在同步事件链中打开，则后备打开第 7 章并定位到目标小节。
      const heading = el.dataset.studyHeading || '';
      Promise.resolve().then(() => {
        const panel = document.getElementById('textbook');
        if (panel && !panel.open && typeof window.openChapter === 'function') {
          window.openChapter(7);
          if (heading) {
            const target = [...document.querySelectorAll('#article h2, #article h3')]
              .find(h => h.textContent.trim() === heading);
            if (target) target.scrollIntoView({block: 'start'});
          }
        }
      });
    }
  });

  return {render, calc, parseYuanToCents, isEligible};
})();
