;(function () {
  "use strict";

  const DATA = /*VACANCY_DATA*/;

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtInt(n) {
    return Math.round(n).toLocaleString("en-US");
  }

  function fmtSigned(n) {
    if (n > 0) return "+" + fmtInt(n);
    if (n < 0) return "\u2212" + fmtInt(-n);
    return "0";
  }

  function ceilDiv(num, den) {
    if (den <= 0) return null;
    if (num <= 0) return 0;
    return Math.ceil(num / den);
  }

  function parseNonNegInt(raw) {
    const cleaned = String(raw ?? "").replace(/[\s,，]/g, "");
    if (!/^\d+$/.test(cleaned)) return null;
    const val = Number(cleaned);
    return Number.isSafeInteger(val) ? val : null;
  }

  function compute(cfg, mode, d, w, R) {
    const extraActive = mode === "confirmed";
    const effExtra = extraActive ? cfg.extra : 0;
    const effW = extraActive ? w : 0;
    const holdDays = d;
    const succDays = extraActive ? Math.max(d - w, 0) : 0;
    const vacantDays = d - succDays;
    const sharedDays = R - d;

    const holdSave = holdDays * cfg.saving;
    const succGain = succDays * cfg.extra;
    const totalOffset = holdSave + succGain;
    const net = totalOffset - cfg.discount;

    // 精确回本门槛：若单靠持有节省在空等结束前即可回本，按 ceil(让利/日省) 算；否则解 60d + 250(d-w) >= 5000
    let threshold = null;
    if (!extraActive) {
      threshold = ceilDiv(cfg.discount, cfg.saving);
    } else if (w * cfg.saving >= cfg.discount) {
      threshold = ceilDiv(cfg.discount, cfg.saving);
    } else {
      threshold = ceilDiv(cfg.discount + w * cfg.extra, cfg.saving + cfg.extra);
    }
    const reachable = threshold !== null && threshold <= R;

    let gapNote = "";
    if (!extraActive) {
      gapNote = mode === "unconfirmed"
        ? "后继车尚未确认，按 0 元/天计，空等天数不计入。"
        : "场内有空位或资金独立，后继车原本就能进场，不计 250 元/天。";
    } else if (d === 0) {
      gapNote = "提前 0 天时原价与降价同日成交，没有腾出接车窗口。";
    } else if (holdSave >= cfg.discount) {
      gapNote = `单靠少养旧车已省 ${fmtInt(holdSave)} 元，无需后继车即可回本。`;
    } else {
      const remainGap = cfg.discount - holdSave;
      const needSucc = ceilDiv(remainGap, cfg.extra);
      if (needSucc <= d) {
        const maxGap = d - needSucc;
        gapNote = `固定提前 ${d} 天，扣去少养旧车 ${fmtInt(holdSave)} 元后还缺 ${fmtInt(remainGap)} 元，至少需后车实营 ${needSucc} 天，最多容许空等 ${maxGap} 天。`;
      } else {
        const shortEvenZero = cfg.discount - (cfg.saving + cfg.extra) * d;
        gapNote = `固定提前 ${d} 天，即使立即接车（空等 0 天）也只能抵回 ${fmtInt((cfg.saving + cfg.extra) * d)} 元，仍差 ${fmtInt(shortEvenZero)} 元才回本。`;
      }
    }

    const verdict = net > 0 ? "降价占优" : net === 0 ? "持平" : "等待占优";
    return {
      extraActive,
      effExtra,
      effW,
      holdDays,
      succDays,
      vacantDays,
      sharedDays,
      holdSave,
      succGain,
      totalOffset,
      net,
      threshold,
      reachable,
      gapNote,
      verdict
    };
  }

  function defaultState(cfg) {
    return {
      decision: "",
      signed: false,
      mode: "unconfirmed",
      d: 14,
      dRaw: "14",
      w: 0,
      wRaw: "0",
      R: cfg.remaining,
      RRaw: String(cfg.remaining),
      err: ""
    };
  }

  const PRESET_LIST = [
    ["zero", "纸条甲 · 提前 0 天"],
    ["immed14", "确认立即 · 提前 14 天"],
    ["gap6", "确认后车 · 21 天空等 6 天"],
    ["gap7", "确认后车 · 21 天空等 7 天"],
    ["be17", "立即接车门槛 · 17 天"],
    ["be84", "无接车门槛 · 84 天"],
    ["over16", "失效 · 原余 16 天试 21 天"],
    ["space21", "失效 · 有空位提前 21 天"]
  ];

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch11") return;
    if (article.querySelector("#vacancy-lab")) return;

    const anchor = article.querySelector('a[data-file="cars/forms/11-blank.csv"]')?.closest("p");
    if (!anchor) return;

    const cfg = DATA;
    if (!lessonState.vac || typeof lessonState.vac !== "object") {
      lessonState.vac = defaultState(cfg);
    }
    const st = lessonState.vac;

    const section = document.createElement("section");
    section.className = "vac-lab";
    section.id = "vacancy-lab";
    section.setAttribute("aria-label", "T 车降价签核与同一终点双日历带试算");
    anchor.after(section);

    let composing = false;

    function validateInputs() {
      const R = parseNonNegInt(st.RRaw);
      const d = parseNonNegInt(st.dRaw);
      const w = parseNonNegInt(st.wRaw);
      const issues = [];
      if (R === null || R < 0 || R > 180) {
        issues.push({ field: "R", msg: "原剩余等待天数须填写 0 到 180 的整数。" });
      }
      if (d === null || d < 0) {
        issues.push({ field: "d", msg: "提前天数须填写不小于 0 的整数。" });
      } else if (R !== null && d > R) {
        const capCalc = compute(cfg, st.mode, R, w ?? 0, R);
        issues.push({
          field: "d",
          msg: `提前天数（${d} 天）超过原剩余等待天数（${R} 天）：按本章规则停算，不悄悄截短。即便今天立刻售出，最多也只能提前 ${R} 天（净变化 ${fmtSigned(capCalc.net)} 元）。`
        });
      }
      if (st.mode === "confirmed" && (w === null || w < 0 || w > 180)) {
        issues.push({ field: "w", msg: "空等天数须填写 0 到 180 的整数。" });
      }
      return { ok: issues.length === 0, issues, R, d, w: st.mode === "confirmed" ? w : 0 };
    }

    function matchPreset(dNum, wNum, RNum) {
      if (dNum === 0 && RNum === cfg.remaining && st.wRaw.trim() === "0") return "zero";
      if (st.mode === "confirmed" && RNum === cfg.remaining && dNum === 14 && wNum === 0) return "immed14";
      if (st.mode === "confirmed" && RNum === cfg.remaining && dNum === 21 && wNum === 6) return "gap6";
      if (st.mode === "confirmed" && RNum === cfg.remaining && dNum === 21 && wNum === 7) return "gap7";
      if (st.mode === "confirmed" && RNum === cfg.remaining && dNum === 17 && wNum === 0) return "be17";
      if (st.mode === "unconfirmed" && RNum === cfg.remaining && dNum === 84) return "be84";
      if (st.mode === "confirmed" && RNum === 16 && dNum === 21 && wNum === 0) return "over16";
      if (st.mode === "has_space" && RNum === cfg.remaining && dNum === 21) return "space21";
      return "";
    }

    function renderUnsigned() {
      const pickHold = st.decision === "hold";
      const pickCut = st.decision === "cut";
      return `
        <div class="vac-head">
          <h3>先签 T 车纸条，再展开同一终点双日历带核账</h3>
          <span class="vac-source">合成库存 · ${escHtml(cfg.cutoff)} 零时盘点</span>
        </div>
        <div class="vac-scope-note">
          <strong>口径分清：</strong>本章 T 车按一次让利 <b>${fmtInt(cfg.discount)} 元</b>、日省 <b>${cfg.saving} 元</b> 核算（仅满位且确认后继车时另计 <b>${cfg.extra} 元/天</b>），与车场试签 <b>L05</b> 每 7/14 天快慢降 2,000 元、日持有 45 元不是同一笔报价，两组数字不混用。
        </div>
        <div class="vac-facts" aria-label="今日桌面已知与待核条件">
          <div class="vac-fact"><span>已知盘点</span><b>T 车在库 ${cfg.observed} 天（已付 ${fmtInt(cfg.principal)} 元）· 满位</b></div>
          <div class="vac-fact"><span>待核条件</span><b>采购昨日只说有车在谈，后继车尚未书面确认</b></div>
          <div class="vac-fact"><span>题面假设</span><b>原价还需 ${cfg.remaining} 天；纸条甲 0 天 / 乙 14 天 / 丙 21 天</b></div>
        </div>
        <div class="vac-diagram-preview" aria-label="同一终点双日历带结构示意">
          <div class="vac-cal-top">
            <span>起点：今天（第 0 天）</span>
            <strong>同一终点：原计划售出日（第 ${cfg.remaining} 天 · 之后抵消）</strong>
          </div>
          <div class="vac-strip-row">
            <div class="vac-strip-meta"><span>上带 · 维持原价</span><span>全程继续持有 T 至同一终点</span></div>
            <div class="vac-bar" aria-hidden="true">
              <span class="vac-seg is-shared" style="flex:70 0 0"></span>
              <span class="vac-seg is-wait" style="flex:30 0 0"></span>
            </div>
          </div>
          <div class="vac-strip-row">
            <div class="vac-strip-meta"><span>下带 · 降价 ${fmtInt(cfg.discount)} 元</span><span>早卖 d 天（少养旧车按 d 天；后车只按接上后的天数）</span></div>
            <div class="vac-bar" aria-hidden="true">
              <span class="vac-seg is-shared" style="flex:70 0 0"></span>
              <span class="vac-seg is-gap" style="flex:12 0 0"></span>
              <span class="vac-seg is-succ" style="flex:18 0 0"></span>
            </div>
          </div>
          <p class="vac-preview-note">签下今天的答复后，双日历带将按你的条件展开逐天读数与回本门槛。</p>
        </div>
        <fieldset class="vac-sign-box">
          <legend>今天开门前，你会给销售签哪一个答复？（签前不预选）</legend>
          <div class="vac-sign-opts">
            <label class="vac-radio-card${pickHold ? " is-on" : ""}">
              <input type="radio" name="vac-decision" value="hold"${pickHold ? " checked" : ""} data-vac-decision="hold">
              <span><b>维持现价</b><small>今天不降价，约两周后（4 月 15 日）复查</small></span>
            </label>
            <label class="vac-radio-card${pickCut ? " is-on" : ""}">
              <input type="radio" name="vac-decision" value="cut"${pickCut ? " checked" : ""} data-vac-decision="cut">
              <span><b>今天降价 ${fmtInt(cfg.discount)} 元</b><small>立刻让利出清，按销售建议争取早卖两周</small></span>
            </label>
          </div>
        </fieldset>
        ${st.err ? `<p class="vac-err" id="vac-sign-err" role="alert" tabindex="-1">${escHtml(st.err)}</p>` : ""}
        <div class="vac-actions">
          <button type="button" class="vac-primary-btn" data-vac-sign>签下决定，展开双日历带核账</button>
          <span class="vac-hint">先选再签；签后可逐项改后继车条件、提前日与空等日。</span>
        </div>
      `;
    }

    function renderDualStrips(R, d, res) {
      const sellDay = res.sharedDays;
      const threshPos = res.reachable && R > 0 ? ((R - res.threshold) / R) * 100 : null;
      const threshPinStyle = threshPos === null
        ? ""
        : threshPos <= 0
          ? "left:0"
          : threshPos >= 100
            ? "left:calc(100% - 2px)"
            : `left:calc(${threshPos.toFixed(4)}% - 1px)`;
      const threshLabel = res.reachable
        ? `回本线：至少提前 ${res.threshold} 天（最晚第 ${R - res.threshold} 天售出）`
        : res.threshold === null
          ? "当前日抵回额不大于 0，不可回本"
          : `期内不可回本：最快需提前 ${res.threshold} 天（已超原余 ${R} 天）`;

      const ariaDesc = `同一终点第 ${R} 天。维持原价全程持有 T ${R} 天；降价方案持 T ${sellDay} 天，少养旧车 ${d} 天，其中空等或无后车 ${res.vacantDays} 天，后继车实际经营 ${res.succDays} 天。相对等待净变化 ${fmtSigned(res.net)} 元，${res.verdict}。`;

      const succCaption = R === 0
        ? "今日即达终点（可提前 0 天）"
        : res.extraActive
          ? `第 ${sellDay} 天售出 · 少养 ${d} 天（空等 ${res.vacantDays} ＋ 后车 ${res.succDays}）`
          : `第 ${sellDay} 天售出 · 少养 ${d} 天（后车未计入）`;

      const upperBar = R === 0
        ? `<div class="vac-bar is-zero"><span class="vac-zero-note">原剩余 0 天 · 今天即售出，无等待区间</span></div>`
        : `<div class="vac-bar">
            ${res.sharedDays > 0 ? `<span class="vac-seg is-shared" style="flex:${res.sharedDays} 0 0"></span>` : ""}
            ${d > 0 ? `<span class="vac-seg is-wait" style="flex:${d} 0 0"></span>` : ""}
            ${threshPos !== null ? `<i class="vac-thresh-pin" style="${threshPinStyle}"></i>` : ""}
          </div>`;

      const lowerBar = R === 0
        ? `<div class="vac-bar is-zero"><span class="vac-zero-note">降价同日售出 · 少收 ${fmtInt(cfg.discount)} 元</span></div>`
        : `<div class="vac-bar">
            ${res.sharedDays > 0 ? `<span class="vac-seg is-shared" style="flex:${res.sharedDays} 0 0"></span>` : ""}
            ${res.vacantDays > 0 ? `<span class="vac-seg is-gap" style="flex:${res.vacantDays} 0 0"></span>` : ""}
            ${res.succDays > 0 ? `<span class="vac-seg is-succ" style="flex:${res.succDays} 0 0"></span>` : ""}
            ${threshPos !== null ? `<i class="vac-thresh-pin" style="${threshPinStyle}"></i>` : ""}
          </div>`;

      return `
        <div class="vac-cal-box" role="region" aria-label="同一终点双日历带对照">
          <div class="vac-cal-top">
            <span>今天（第 0 天）</span>
            <strong>同一终点：第 ${R} 天（之后抵消）</strong>
          </div>
          <div class="vac-cal-tracks" role="img" aria-label="${escHtml(ariaDesc)}">
            <div class="vac-strip-row">
              <div class="vac-strip-meta">
                <span>上带 · 维持原价</span>
                <span>共同持 T ${sellDay} 天 ＋ 仍养旧车 ${d} 天</span>
              </div>
              ${upperBar}
            </div>
            <div class="vac-strip-row">
              <div class="vac-strip-meta">
                <span>下带 · 降价 ${fmtInt(cfg.discount)} 元</span>
                <span>${succCaption}</span>
              </div>
              ${lowerBar}
            </div>
          </div>
          <div class="vac-axis">
            <span>今天 · 第 0 天</span>
            <span>终点 · 第 ${R} 天</span>
          </div>
          <div class="vac-legend" aria-label="双日历带各段天数图例">
            <div class="vac-leg-item">
              <span class="vac-leg-head"><i class="vac-swatch is-shared" aria-hidden="true"></i><span>共同持 T</span></span>
              <b>${sellDay} 天</b>
              <small>两边抵消</small>
            </div>
            <div class="vac-leg-item">
              <span class="vac-leg-head"><i class="vac-swatch is-gap" aria-hidden="true"></i><span>${res.extraActive ? "空位等待" : "仅省持有"}</span></span>
              <b>${res.vacantDays} 天</b>
              <small>省 ${cfg.saving}/天 · 无 ${cfg.extra}</small>
            </div>
            <div class="vac-leg-item">
              <span class="vac-leg-head"><i class="vac-swatch is-succ" aria-hidden="true"></i><span>后车实营</span></span>
              <b>${res.succDays} 天</b>
              <small>${res.extraActive ? `另计 ${cfg.extra}/天` : "未启用 250/天"}</small>
            </div>
          </div>
          <div class="vac-thresh-row${res.reachable ? "" : " is-warn"}">
            <i class="vac-thresh-swatch" aria-hidden="true"></i>
            <span>${threshLabel}</span>
          </div>
        </div>
      `;
    }

    function renderSlipsTable(R, w) {
      const rows = cfg.slips.map(slip => {
        const active = String(slip.d) === st.dRaw.trim();
        if (slip.d > R) {
          return `<tr class="${active ? "is-cur" : ""}">
            <td><button type="button" class="vac-slip-pick" data-vac-slip="${slip.d}"><span>纸条${escHtml(slip.code)}</span><small>提前 ${slip.d} 天</small></button></td>
            <td>超原余 ${R} 天</td>
            <td class="neg"><b class="vac-nowrap">停算</b><small class="vac-slip-verdict">超期无效</small></td>
          </tr>`;
        }
        const r = compute(cfg, st.mode, slip.d, w, R);
        const cls = r.net > 0 ? "pos" : r.net < 0 ? "neg" : "";
        return `<tr class="${active ? "is-cur" : ""}">
          <td><button type="button" class="vac-slip-pick" data-vac-slip="${slip.d}"><span>纸条${escHtml(slip.code)}</span><small>提前 ${slip.d} 天</small></button></td>
          <td>省 ${r.holdDays} 天 / 接 ${r.succDays} 天</td>
          <td class="${cls}"><b class="vac-nowrap">${fmtSigned(r.net)} 元</b><small class="vac-slip-verdict">${r.verdict}</small></td>
        </tr>`;
      }).join("");
      return `
        <div class="vac-slips-wrap">
          <p class="vac-sub-label">当前条件下三张纸条逐项对照（点行可切入上方日历带）</p>
          <table class="vac-slips-table">
            <thead><tr><th>纸条假设</th><th>少养旧车 / 后车实营</th><th>相对等待净变化</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    function renderResultsHtml(check) {
      if (!check.ok) {
        return `
          <div class="vac-stop-box" role="alert">
            <strong>输入超出边界，已按规则停算</strong>
            <ul>${check.issues.map(i => `<li>${escHtml(i.msg)}</li>`).join("")}</ul>
            <p class="vac-stop-hint">已保留你的原始输入，不悄悄截短；请直接修改上方输入框或点击下方「还原今日盘点」。</p>
          </div>
        `;
      }

      const res = compute(cfg, st.mode, check.d, check.w, check.R);
      const netCls = res.net > 0 ? "pos" : res.net < 0 ? "neg" : "";
      const succRowLabel = res.extraActive
        ? `后继车实营贡献（max(${check.d} − ${check.w}, 0) ＝ ${res.succDays} 天 × ${cfg.extra} 元）`
        : `后继车实营贡献（${st.mode === "unconfirmed" ? "后车未确认" : "有空位"} · 不计 250 元/天）`;

      let boundaryBadge = "";
      if (check.R === 0) {
        boundaryBadge = "边界提示：原剩余 0 天（今天按原价即售出），无法靠降价腾出天数，降价固定少收 5,000 元。";
      } else if (check.d === 0) {
        boundaryBadge = "零提前查错：原价与降价同日成交，少养 0 天、后车 0 天，净变化恰好为 −5,000 元。";
      } else if (res.extraActive && check.w >= check.d) {
        boundaryBadge = `空等边界：空等 ${check.w} 天不少于提前 ${check.d} 天，直到原终点后车仍未多经营一天（接车 0 天），仅省旧车持有费。`;
      } else if (!res.reachable) {
        boundaryBadge = `失效边界：当前条件下回本需提前 ${res.threshold} 天，已超过原剩余 ${check.R} 天，期内不可能靠这笔节省回本。`;
      } else if (st.mode === "has_space") {
        boundaryBadge = "失效边界：店里有空位或独立资金时，后继车原本就能入场，给 T 降价带来的额外后车贡献为 0 元/天。";
      }

      return `
        ${renderDualStrips(check.R, check.d, res)}
        <div class="vac-verdict-box" aria-live="polite">
          <div class="vac-ledger" aria-label="逐行差额账">
            <div class="vac-ledger-row">
              <span>少养旧车节省（${res.holdDays} 天 × ${cfg.saving} 元）</span>
              <b class="${res.holdSave > 0 ? "pos" : ""}">${fmtSigned(res.holdSave)} 元</b>
            </div>
            <div class="vac-ledger-row">
              <span>${succRowLabel}</span>
              <b class="${res.succGain > 0 ? "pos" : ""}">${fmtSigned(res.succGain)} 元</b>
            </div>
            <div class="vac-ledger-row">
              <span>一次性降价让利</span>
              <b class="neg">−${fmtInt(cfg.discount)} 元</b>
            </div>
            <div class="vac-ledger-total">
              <span>相对维持原价净变化</span>
              <strong class="${netCls}">${fmtSigned(res.net)} 元（${res.verdict}）</strong>
            </div>
          </div>
          <p class="vac-formula-line">核对算式：${res.holdDays} × ${cfg.saving} ＋ ${res.succDays} × ${res.effExtra} − ${fmtInt(cfg.discount)} ＝ <b class="${netCls}">${fmtSigned(res.net)} 元</b></p>
          <p class="vac-gap-note">${res.gapNote}</p>
          ${boundaryBadge ? `<p class="vac-boundary-note">${boundaryBadge}</p>` : ""}
        </div>
        ${renderSlipsTable(check.R, check.w)}
      `;
    }

    function renderSignedShell() {
      const baseToday14 = compute(cfg, "unconfirmed", 14, 0, cfg.remaining);
      const baseImmed14 = compute(cfg, "confirmed", 14, 0, cfg.remaining);
      const baseUnconfThresh = baseToday14.threshold;
      const baseImmedThresh = baseImmed14.threshold;

      const userChoiceText = st.decision === "hold"
        ? "你签的是：维持现价（今天不降价，4 月 15 日复查）"
        : `你签的是：今天降价 ${fmtInt(cfg.discount)} 元`;
      const alignText = st.decision === "hold"
        ? `与今日可核条件一致。今天虽满位，但采购尚未书面确认后继车，不能把 ${cfg.extra} 元/天记入今日收益，无接车需提前 ${baseUnconfThresh} 天才回本；按销售说的提前 14 天算，今日净变化 ${fmtSigned(baseToday14.net)} 元（即便立即接车也需 ${baseImmedThresh} 天，14 天仍为 ${fmtSigned(baseImmed14.net)} 元）。`
        : `按今日可核条件，这笔降价还站不住脚。采购尚未书面确认后继车，不计 ${cfg.extra} 元/天时需提前 ${baseUnconfThresh} 天才回本，提前 14 天净变化 ${fmtSigned(baseToday14.net)} 元；即便当场确认且立即可接，回本也要 ${baseImmedThresh} 天，提前 14 天仍为 ${fmtSigned(baseImmed14.net)} 元。建议先维持现价，4 月 15 日复查。`;

      const presetsHtml = PRESET_LIST.map(([id, lbl]) =>
        `<button type="button" class="vac-preset-btn" data-vac-preset="${id}" aria-pressed="false">${escHtml(lbl)}</button>`
      ).join("");

      return `
        <div class="vac-head">
          <h3>T 车降价核账 · 同一终点双日历带</h3>
          <span class="vac-source">合成库存 · ${escHtml(cfg.cutoff)} 零时盘点</span>
        </div>
        <div class="vac-scope-note">
          <strong>口径分清：</strong>本章 T 车按一次让利 <b>${fmtInt(cfg.discount)} 元</b>、日省 <b>${cfg.saving} 元</b> 核算（满位且确认后车才计 <b>${cfg.extra} 元/天</b>），与车场试签 <b>L05</b> 每 7/14 天快慢降 2,000 元、日持有 45 元不是同一笔报价。
        </div>
        <div class="vac-signed-banner">
          <p class="vac-signed-you"><b>${escHtml(userChoiceText)}</b></p>
          <p class="vac-signed-check">${escHtml(alignText)}</p>
        </div>

        <fieldset class="vac-step-block">
          <legend>第 1 步 · 先确认满位与后继车能否接上（决定是否计 ${cfg.extra} 元/天）</legend>
          <div class="vac-mode-grid">
            <button type="button" class="vac-mode-btn" data-vac-mode="unconfirmed" aria-pressed="false">
              <b>满位 · 后车未确认</b>
              <span>今日盘点 · 不计 250 元/天</span>
            </button>
            <button type="button" class="vac-mode-btn" data-vac-mode="confirmed" aria-pressed="false">
              <b>满位 · 后车已确认</b>
              <span>书面车源 · 实营计 250 元/天</span>
            </button>
            <button type="button" class="vac-mode-btn" data-vac-mode="has_space" aria-pressed="false">
              <b>有空位 / 独立资金</b>
              <span>后车本能进 · 不计 250 元/天</span>
            </button>
          </div>
        </fieldset>

        <div class="vac-step-block">
          <p class="vac-step-legend">第 2 步 · 再改提前天数 d、空等天数 w 与原剩余天数 R</p>
          <div class="vac-controls-grid">
            <div class="vac-ctrl" data-vac-ctrl="d">
              <label for="vac-input-d">提前售出天数 d</label>
              <div class="vac-stepper">
                <button type="button" class="vac-step-btn" data-vac-step="d:-1" aria-label="提前天数减 1 天">−</button>
                <input id="vac-input-d" type="text" inputmode="numeric" value="${escHtml(st.dRaw)}" data-vac-input="d" aria-invalid="false">
                <button type="button" class="vac-step-btn" data-vac-step="d:1" aria-label="提前天数加 1 天">+</button>
              </div>
              <span class="vac-ctrl-unit" data-vac-unit="d"></span>
            </div>

            <div class="vac-ctrl" data-vac-ctrl="w">
              <label for="vac-input-w">空等接车天数 w</label>
              <div class="vac-stepper">
                <button type="button" class="vac-step-btn" data-vac-step="w:-1" aria-label="空等天数减 1 天">−</button>
                <input id="vac-input-w" type="text" inputmode="numeric" value="${escHtml(st.mode === "confirmed" ? st.wRaw : "0")}" data-vac-input="w" aria-invalid="false">
                <button type="button" class="vac-step-btn" data-vac-step="w:1" aria-label="空等天数加 1 天">+</button>
              </div>
              <span class="vac-ctrl-unit" data-vac-unit="w"></span>
            </div>

            <div class="vac-ctrl" data-vac-ctrl="R">
              <label for="vac-input-R">原剩余等待天数 R</label>
              <div class="vac-stepper">
                <button type="button" class="vac-step-btn" data-vac-step="R:-1" aria-label="原剩余天数减 1 天">−</button>
                <input id="vac-input-R" type="text" inputmode="numeric" value="${escHtml(st.RRaw)}" data-vac-input="R" aria-invalid="false">
                <button type="button" class="vac-step-btn" data-vac-step="R:1" aria-label="原剩余天数加 1 天">+</button>
              </div>
              <span class="vac-ctrl-unit" data-vac-unit="R">默认 ${cfg.remaining} 天（检验期内能否回本）</span>
            </div>
          </div>

          <div class="vac-presets" role="group" aria-label="常用纸条与边界情景">
            ${presetsHtml}
          </div>
        </div>

        <div data-vac-results></div>

        <div class="vac-foot-bar">
          <p class="vac-meta-note"><b>口径说明：</b>已知：T 在库 ${cfg.observed} 天、已付 ${fmtInt(cfg.principal)} 元（沉没本金不重复扣）、满位；估计：日省 ${cfg.saving} 元、后车在场 ${cfg.extra} 元/天；假设：原余 <span data-vac-meta-r></span> 天、让利 ${fmtInt(cfg.discount)} 元、纸条提前量。跨章返回会保留本章试算。</p>
          <div class="vac-foot-actions">
            <button type="button" class="vac-secondary-btn" data-vac-reset>还原今日盘点</button>
            <button type="button" class="vac-secondary-btn" data-vac-resign>重新签字</button>
          </div>
        </div>
      `;
    }

    function updateSignedInPlace(syncValues) {
      const check = validateInputs();
      const wDisabled = st.mode !== "confirmed";
      const dNum = parseNonNegInt(st.dRaw);
      const wNum = parseNonNegInt(st.wRaw);
      const RNum = parseNonNegInt(st.RRaw);
      const curPreset = matchPreset(dNum, wNum, RNum);

      // 模式按钮状态就地更新
      for (const btn of section.querySelectorAll("[data-vac-mode]")) {
        const on = btn.dataset.vacMode === st.mode;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }

      // 输入框状态就地更新，绝不拆掉活的 <input> DOM 节点
      const inpD = section.querySelector('[data-vac-input="d"]');
      const inpW = section.querySelector('[data-vac-input="w"]');
      const inpR = section.querySelector('[data-vac-input="R"]');
      if (syncValues) {
        if (inpD && inpD.value !== st.dRaw) inpD.value = st.dRaw;
        const wText = wDisabled ? "0" : st.wRaw;
        if (inpW && inpW.value !== wText) inpW.value = wText;
        if (inpR && inpR.value !== st.RRaw) inpR.value = st.RRaw;
      }
      if (inpD) inpD.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "d")));
      if (inpW) {
        inpW.disabled = wDisabled;
        inpW.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "w")));
      }
      if (inpR) inpR.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "R")));

      const ctrlW = section.querySelector('[data-vac-ctrl="w"]');
      if (ctrlW) ctrlW.classList.toggle("is-disabled", wDisabled);
      for (const btn of section.querySelectorAll('[data-vac-step^="w:"]')) {
        btn.disabled = wDisabled;
      }

      const unitD = section.querySelector('[data-vac-unit="d"]');
      if (unitD) unitD.textContent = `范围 0–${RNum !== null ? RNum : cfg.remaining} 天（少养旧车按 d 天）`;
      const unitW = section.querySelector('[data-vac-unit="w"]');
      if (unitW) unitW.textContent = wDisabled ? "需先确认满位且有后车才生效" : "后车实营 ＝ max(d − w, 0) 天";

      // 快捷情景激活态就地更新
      for (const btn of section.querySelectorAll("[data-vac-preset]")) {
        const on = btn.dataset.vacPreset === curPreset;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }

      // 结果区与底部原余天数安全呈现（原余天数纯 textContent，杜绝 HTML 注入与引号破坏）
      const resultsBox = section.querySelector("[data-vac-results]");
      if (resultsBox) resultsBox.innerHTML = renderResultsHtml(check);
      const metaR = section.querySelector("[data-vac-meta-r]");
      if (metaR) metaR.textContent = st.RRaw;
    }

    function render(focusSel) {
      if (!st.signed) {
        section.innerHTML = renderUnsigned();
      } else {
        if (!section.querySelector("[data-vac-results]")) {
          section.innerHTML = renderSignedShell();
        }
        updateSignedInPlace(true);
      }
      if (focusSel) {
        const target = section.querySelector(focusSel);
        if (target) target.focus({ preventScroll: true });
      }
    }

    function handleInputValue(inp) {
      const key = inp.dataset.vacInput;
      const val = inp.value;
      if (key === "d") {
        st.dRaw = val;
        const parsed = parseNonNegInt(val);
        if (parsed !== null) st.d = parsed;
      } else if (key === "w") {
        st.wRaw = val;
        const parsed = parseNonNegInt(val);
        if (parsed !== null) st.w = parsed;
      } else if (key === "R") {
        st.RRaw = val;
        const parsed = parseNonNegInt(val);
        if (parsed !== null) st.R = parsed;
      }
      // 保留当前输入框原值、DOM 节点与焦点，仅就地刷新结果区、错误态与底部纯文本
      updateSignedInPlace(false);
    }

    function applyPreset(name) {
      if (name === "zero") {
        st.d = 0; st.dRaw = "0"; st.w = 0; st.wRaw = "0";
        st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
      } else if (name === "immed14") {
        st.mode = "confirmed"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 14; st.dRaw = "14"; st.w = 0; st.wRaw = "0";
      } else if (name === "gap6") {
        st.mode = "confirmed"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 21; st.dRaw = "21"; st.w = 6; st.wRaw = "6";
      } else if (name === "gap7") {
        st.mode = "confirmed"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 21; st.dRaw = "21"; st.w = 7; st.wRaw = "7";
      } else if (name === "be17") {
        st.mode = "confirmed"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 17; st.dRaw = "17"; st.w = 0; st.wRaw = "0";
      } else if (name === "be84") {
        st.mode = "unconfirmed"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 84; st.dRaw = "84"; st.w = 0; st.wRaw = "0";
      } else if (name === "over16") {
        st.mode = "confirmed"; st.R = 16; st.RRaw = "16";
        st.d = 21; st.dRaw = "21"; st.w = 0; st.wRaw = "0";
      } else if (name === "space21") {
        st.mode = "has_space"; st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        st.d = 21; st.dRaw = "21"; st.w = 0; st.wRaw = "0";
      }
    }

    section.addEventListener("compositionstart", (e) => {
      if (e.target.closest("[data-vac-input]")) composing = true;
    });

    section.addEventListener("compositionend", (e) => {
      const inp = e.target.closest("[data-vac-input]");
      composing = false;
      if (inp) handleInputValue(inp);
    });

    section.addEventListener("change", (e) => {
      const dec = e.target.closest("[data-vac-decision]");
      if (dec) {
        st.decision = dec.dataset.vacDecision;
        st.err = "";
        render(`[data-vac-decision="${st.decision}"]`);
        return;
      }
    });

    section.addEventListener("input", (e) => {
      const inp = e.target.closest("[data-vac-input]");
      if (!inp) return;
      if (composing || e.isComposing) return;
      handleInputValue(inp);
    });

    section.addEventListener("click", (e) => {
      const signBtn = e.target.closest("[data-vac-sign]");
      if (signBtn) {
        e.stopPropagation();
        if (!st.decision) {
          st.err = `请先选定「维持现价」或「今天降价 ${fmtInt(cfg.discount)} 元」，再签字核账。`;
          render("#vac-sign-err");
          return;
        }
        st.err = "";
        st.signed = true;
        render('[data-vac-mode="unconfirmed"]');
        return;
      }

      const modeBtn = e.target.closest("[data-vac-mode]");
      if (modeBtn) {
        e.stopPropagation();
        st.mode = modeBtn.dataset.vacMode;
        if (st.mode !== "confirmed") {
          st.w = 0;
          st.wRaw = "0";
        }
        updateSignedInPlace(true);
        return;
      }

      const stepBtn = e.target.closest("[data-vac-step]");
      if (stepBtn) {
        e.stopPropagation();
        const [key, deltaStr] = stepBtn.dataset.vacStep.split(":");
        const delta = Number(deltaStr);
        if (key === "d") {
          const cur = parseNonNegInt(st.dRaw) ?? st.d;
          const RNow = parseNonNegInt(st.RRaw) ?? cfg.remaining;
          const next = Math.max(0, Math.min(RNow, cur + delta));
          st.d = next; st.dRaw = String(next);
        } else if (key === "w" && st.mode === "confirmed") {
          const cur = parseNonNegInt(st.wRaw) ?? st.w;
          const next = Math.max(0, Math.min(180, cur + delta));
          st.w = next; st.wRaw = String(next);
        } else if (key === "R") {
          const cur = parseNonNegInt(st.RRaw) ?? st.R;
          const next = Math.max(0, Math.min(180, cur + delta));
          st.R = next; st.RRaw = String(next);
        }
        updateSignedInPlace(true);
        return;
      }

      const presetBtn = e.target.closest("[data-vac-preset]");
      if (presetBtn) {
        e.stopPropagation();
        applyPreset(presetBtn.dataset.vacPreset);
        updateSignedInPlace(true);
        return;
      }

      const slipBtn = e.target.closest("[data-vac-slip]");
      if (slipBtn) {
        e.stopPropagation();
        const days = Number(slipBtn.dataset.vacSlip);
        st.d = days;
        st.dRaw = String(days);
        updateSignedInPlace(true);
        section.querySelector(`[data-vac-slip="${days}"]`)?.focus({ preventScroll: true });
        return;
      }

      const resetBtn = e.target.closest("[data-vac-reset]");
      if (resetBtn) {
        e.stopPropagation();
        st.mode = "unconfirmed";
        st.d = 14; st.dRaw = "14";
        st.w = 0; st.wRaw = "0";
        st.R = cfg.remaining; st.RRaw = String(cfg.remaining);
        updateSignedInPlace(true);
        return;
      }

      const resignBtn = e.target.closest("[data-vac-resign]");
      if (resignBtn) {
        e.stopPropagation();
        Object.assign(st, defaultState(cfg));
        render('[data-vac-decision="hold"]');
        return;
      }
    });

    render();
  }

  const BookVacancy = { mount, compute };
  window.BookVacancy = BookVacancy;
  globalThis.BookVacancy = BookVacancy;
})();
