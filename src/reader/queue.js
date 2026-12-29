;(function (DATA) {
  "use strict";

  const MAX_MIN = 15;
  const BUDGET_CENTS = DATA.budgetPerTimely || 1500; // 15 元 = 1500 分
  const DAYS = ["一", "二"];
  const DAY_NAMES = { "一": "第一天", "二": "第二天" };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
    ));
  }

  function yuan(cents) {
    const v = cents / 100;
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, "");
  }

  function isHard(row) {
    if (row.type === "报价") return row.form === "待补";
    return Number(row.form) > 1000;
  }

  // 与 assistantcase/__main__.py 完全同口径的排班与计分
  function scheduleDay(rows, hints) {
    const list = rows.map((r, idx) => {
      const hard = isHard(r);
      const quote = hints ? (hints[r.id] || "") : "";
      return {
        ...r,
        origIndex: idx + 1,
        hard,
        quote,
        priority: hard ? 0 : quote ? 1 : 2
      };
    });
    list.sort((a, b) => a.priority - b.priority || a.origIndex - b.origIndex);
    let clock = 0;
    let rank = 0;
    for (const item of list) {
      const reported = item.hard || Boolean(item.quote);
      item.reported = reported;
      if (reported) {
        rank += 1;
        item.queueRank = rank;
        item.start = clock;
        clock += item.dur;
        item.end = clock;
      } else {
        item.queueRank = null;
        item.start = null;
        item.end = null;
      }
    }
    return list;
  }

  function scoreDay(queue, labels, fee, wage) {
    const counts = {
      total: 0, abnormal: 0, normal: 0, hard: 0, reported: 0,
      hits: 0, timely: 0, late: 0, missed: 0, fp: 0, silentOk: 0,
      minutes: 0, apiCents: 0, laborCents: 0, totalCents: 0
    };
    const failures = [];
    for (const item of queue) {
      const label = labels[item.id];
      const bad = label !== "正常";
      const sent = item.reported;
      const isLate = sent && item.end > item.limit;
      const isExact = sent && item.end === item.limit;
      let result;
      if (sent && bad) {
        result = isLate ? "逾期命中" : "按时命中";
        counts.hits += 1;
        if (isLate) counts.late += 1;
        else counts.timely += 1;
      } else if (sent) {
        result = "误报";
        counts.fp += 1;
      } else if (bad) {
        result = "漏报";
        counts.missed += 1;
      } else {
        result = "正确静默";
        counts.silentOk += 1;
      }
      if (result === "误报" || result === "漏报" || result === "逾期命中") {
        failures.push([item.id, result]);
      }
      const mins = sent ? item.dur : 0;
      item.label = label;
      item.bad = bad;
      item.isLate = isLate;
      item.isExact = isExact;
      item.overBy = isLate ? item.end - item.limit : 0;
      item.result = result;
      item.laborCents = mins * wage;
      item.apiCents = fee;

      counts.total += 1;
      if (bad) counts.abnormal += 1; else counts.normal += 1;
      if (item.hard) counts.hard += 1;
      if (sent) counts.reported += 1;
      counts.minutes += mins;
      counts.apiCents += fee;
    }
    counts.laborCents = counts.minutes * wage;
    counts.totalCents = counts.laborCents + counts.apiCents;

    const byOrig = [...queue].sort((a, b) => a.origIndex - b.origIndex);
    const byId = Object.fromEntries(queue.map(r => [r.id, r]));
    return { counts, failures, queue, byOrig, byId };
  }

  function evaluate(records, replay, labels, fee, wage) {
    const out = { fixed: { daily: {}, total: null }, aided: { daily: {}, total: null } };
    for (const g of ["fixed", "aided"]) {
      const hints = g === "aided" ? replay : null;
      const gFee = g === "aided" ? fee : 0;
      for (const d of DAYS) {
        const dayRows = records.filter(r => r.day === d);
        const q = scheduleDay(dayRows, hints);
        out[g].daily[d] = scoreDay(q, labels, gFee, wage);
      }
      const keys = Object.keys(out[g].daily["一"].counts);
      const tot = {};
      for (const k of keys) {
        tot[k] = DAYS.reduce((acc, d) => acc + out[g].daily[d].counts[k], 0);
      }
      out[g].total = tot;
    }
    const extraCostCents = out.aided.total.totalCents - out.fixed.total.totalCents;
    const extraTimely = out.aided.total.timely - out.fixed.total.timely;
    const budgetCapCents = extraTimely * BUDGET_CENTS;
    const passes = extraTimely > 0 && extraCostCents <= budgetCapCents;
    const unitCents = extraTimely > 0 ? extraCostCents / extraTimely : null;
    out.diff = { extraCostCents, extraTimely, budgetCapCents, passes, unitCents };
    return out;
  }

  function resultClass(res) {
    if (res === "按时命中") return "is-ok";
    if (res === "误报") return "is-fp";
    if (res === "逾期命中") return "is-late";
    if (res === "漏报") return "is-miss";
    return "is-silent";
  }

  function resultTextClass(res) {
    if (res === "按时命中") return "pos";
    if (res === "误报" || res === "逾期命中" || res === "漏报") return "neg";
    return "";
  }

  function itemNote(item, groupKey) {
    if (item.id === "Q01") {
      return "表单写「待补」，按硬拦先查。第 3 分钟查完、限时第 3 分钟，刚好到点。";
    }
    if (item.id === "O01") {
      if (groupKey === "fixed") return "表单 600 元未超 1000 元硬拦线，固定组未进队列，属漏报。";
      return "助手圈词「复印件」入队，接在 Q01 后于 3→7 分钟查完（限 7 分钟，刚好到点），核出已登记复印件。";
    }
    if (item.id === "O02") {
      if (groupKey === "fixed") return "表单 600 元未超限，固定组未报，原件为独立新签，属正确静默。";
      return "助手仅因同金额圈了「600」；原件为独立新签，白占 2 分钟人工。虽于第 9 分钟查完超限 8 分钟，但正常件按口径只记误报，不重复记逾期。";
    }
    if (item.id === "Q02") {
      return "表单写「含运」且助手无圈词，两组均未进队列（完=空），单位冲突漏报，需交采购补证。";
    }
    if (item.id === "Q03") {
      return "新版已写明替代旧版且含运，两组均未进队列，属正确静默。";
    }
    if (item.id === "O03") {
      return "申请金额 1100 元超过 1000 元硬拦线；即使助手无圈词，两组都排第 1 位先查。";
    }
    if (item.id === "Q04") {
      if (groupKey === "fixed") return "表单含运且非硬拦，固定组正确静默。";
      return `助手把「上月另付」的旧条款当成缺运费线索圈出；查证占 ${item.start}→${item.end} 分（人工 ${yuan(item.laborCents)} 元），属正常件误报，并把后面排队的 Q05、O05 整体往后推了 ${item.dur} 分钟。`;
    }
    if (item.id === "Q05") {
      if (groupKey === "fixed") return "表单写「含运」，固定组未进队列（完=空），属漏报。";
      if (item.isLate) {
        return `助手圈词「按件附件按箱」入队，但被前面 Q04 占去工时，排到 ${item.start}→${item.end} 分才查完，限时 ${item.limit} 分，晚了 ${item.overBy} 分钟（记逾期命中）。`;
      }
      if (item.isExact) {
        return `助手圈词入队，于 ${item.start}→${item.end} 分查完，与限时 ${item.limit} 分刚好到点，记按时命中。`;
      }
      return `助手圈词入队，于 ${item.start}→${item.end} 分查完，早于限时 ${item.limit} 分，记按时命中。`;
    }
    if (item.id === "O04") {
      return "原装订排在 O05 前面，属独立新签且无圈词，两组均未进队列（完=空，正确静默）。查 O05 时对照它的时间已计入 O05 的 3 分钟。";
    }
    if (item.id === "O05") {
      if (groupKey === "fixed") return "表单 800 元未超限，固定组未进队列（完=空），属漏报。";
      if (item.isLate) {
        return `助手圈词「第二份扫描件」入队，排在第 ${item.queueRank} 位，于 ${item.start}→${item.end} 分查完，限时 ${item.limit} 分，晚了 ${item.overBy} 分钟（记逾期命中）。`;
      }
      if (item.isExact) {
        return `助手圈词入队，于 ${item.start}→${item.end} 分查完，与限时 ${item.limit} 分刚好到点，记按时命中。`;
      }
      return `助手圈词入队，于 ${item.start}→${item.end} 分查完，早于限时 ${item.limit} 分，记按时命中。`;
    }
    return "";
  }

  function renderRuler(maxMin) {
    const ticks = [];
    for (let m = 0; m <= maxMin; m += 3) {
      const pct = (m / maxMin) * 100;
      const cls = m === 0 ? " is-start" : m === maxMin ? " is-end" : "";
      ticks.push(`<span class="q-tick${cls}" style="left:${pct.toFixed(2)}%">${m}分</span>`);
    }
    return `<div class="q-ruler-row" aria-hidden="true">
      <span class="q-ruler-lbl">08:00 起</span>
      <div class="q-ruler">${ticks.join("")}</div>
    </div>`;
  }

  function renderGridBg(maxMin) {
    const lines = [];
    for (let m = 1; m < maxMin; m += 1) {
      const pct = (m / maxMin) * 100;
      const major = m % 3 === 0 ? " is-major" : "";
      lines.push(`<span class="q-grid-line${major}" style="left:${pct.toFixed(2)}%"></span>`);
    }
    return `<div class="q-grid-bg" aria-hidden="true">${lines.join("")}</div>`;
  }

  function renderTrackRow(label, dayObj, maxMin, selectedId, clickable) {
    const reported = dayObj.queue.filter(r => r.reported);
    const segs = reported.map(r => {
      const left = (r.start / maxMin) * 100;
      const width = (r.dur / maxMin) * 100;
      const cls = [
        "q-seg-btn",
        resultClass(r.result),
        r.hard ? "is-hard" : "",
        width < 11 ? "is-narrow" : ""
      ].filter(Boolean).join(" ");
      let overHtml = "";
      if (r.result === "逾期命中" && r.limit < r.end) {
        const overStart = Math.max(r.start, r.limit);
        const overPct = ((r.end - overStart) / r.dur) * 100;
        overHtml = `<span class="q-seg-over" style="width:${overPct.toFixed(2)}%" aria-hidden="true"></span>`;
      }
      const timeTxt = `${r.start}→${r.end}分`;
      const aria = `${label} ${r.id}，${r.start}至${r.end}分钟，限时${r.limit}分钟，${r.result}`;
      if (clickable) {
        const pressed = selectedId === r.id ? "true" : "false";
        return `<button type="button" class="${cls}" data-q-pick="${r.id}" aria-pressed="${pressed}" aria-label="${esc(aria)}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%">
          ${overHtml}<span class="q-seg-id">${r.id}</span><span class="q-seg-time">${timeTxt}</span>
        </button>`;
      }
      return `<div class="${cls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%">
        ${overHtml}<span class="q-seg-id">${r.id}</span><span class="q-seg-time">${timeTxt}</span>
      </div>`;
    }).join("");

    return `<div class="q-track-row">
      <div class="q-track-head">
        <b>${esc(label)}</b>
        <span>人工 ${dayObj.counts.minutes} 分 · 报 ${dayObj.counts.reported} 张</span>
      </div>
      <div class="q-rail">
        ${renderGridBg(maxMin)}
        ${segs}
      </div>
    </div>`;
  }

  function renderLanes(fixDay, aidDay, maxMin, openId, interactive) {
    return fixDay.byOrig.map(fr => {
      const ar = aidDay.byId[fr.id];
      const isOpen = interactive && openId === fr.id;
      const limPct = Math.min(100, (ar.limit / maxMin) * 100);
      const aidStatusTxt = ar.reported
        ? (ar.result === "逾期命中"
          ? `助手第${ar.queueRank}查 ${ar.start}→${ar.end}分 · 晚${ar.overBy}分（报出太晚）`
          : ar.result === "误报"
            ? `助手第${ar.queueRank}查 ${ar.start}→${ar.end}分 · 正常件误报`
            : ar.isExact
              ? `助手第${ar.queueRank}查 ${ar.start}→${ar.end}分 · 刚好到点`
              : `助手第${ar.queueRank}查 ${ar.start}→${ar.end}分 · 按时命中`)
        : (ar.result === "漏报"
          ? "助手未进队（完=空）· 漏报"
          : "助手未进队（完=空）· 正确静默");

      const fixCls = resultTextClass(fr.result);
      const fixTag = fr.reported
        ? `固定组：第${fr.queueRank}查 ${fr.start}→${fr.end}分 · ${fr.result}`
        : `固定组：未进队（完=空）· ${fr.result}`;

      const limCls = ar.result === "逾期命中" ? " is-late" : (ar.result === "按时命中" && ar.isExact ? " is-exact" : "");
      const limCaption = ar.reported
        ? (ar.result === "逾期命中"
          ? `限 ${ar.limit} 分 · 晚 ${ar.overBy} 分`
          : ar.result === "按时命中" && ar.isExact
            ? `限 ${ar.limit} 分 · 刚好到点`
            : `限 ${ar.limit} 分 · 完 ${ar.end} 分`)
        : `限 ${ar.limit} 分 · 完=空`;

      let miniContent;
      if (ar.reported) {
        const left = (ar.start / maxMin) * 100;
        const width = (ar.dur / maxMin) * 100;
        const segCls = ["q-mini-seg", resultClass(ar.result), ar.hard ? "is-hard" : ""].filter(Boolean).join(" ");
        const limLineCls = ar.result === "逾期命中" ? "q-mini-lim is-late" : "q-mini-lim";
        miniContent = `${renderGridBg(maxMin)}
          <span class="${segCls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></span>
          <span class="${limLineCls}" style="left:${limPct.toFixed(2)}%" title="限时第 ${ar.limit} 分钟"></span>`;
      } else {
        const missCls = ar.result === "漏报" ? " is-miss" : "";
        const txt = ar.result === "漏报"
          ? "未进队列（完=空）· 漏报（非 0 分钟）"
          : "未进队列（完=空）· 正确静默";
        miniContent = `<span class="q-mini-silent${missCls}">${txt}</span>`;
      }

      const basis = ar.hard
        ? `硬拦（表单「${ar.form}」）${ar.quote ? `；助手亦圈「${ar.quote}」，不重复进队` : "；助手无圈词"}`
        : ar.quote
          ? `助手圈词「${ar.quote}」入队`
          : "非硬拦且无圈词，不进队列";

      const drawer = isOpen ? `<div class="q-drawer">
        <p class="q-drawer-quote">原件摘录：${esc(ar.excerpt)}</p>
        <div class="q-drawer-grid">
          <div class="q-drawer-col">
            <b>进队依据与原件标注</b>
            <p>${esc(basis)}。真实标注：<strong>${esc(ar.label)}</strong>。</p>
          </div>
          <div class="q-drawer-col">
            <b>双组费用与完成时（单件）</b>
            <p>固定组：${fr.reported ? `完 ${fr.end} 分，人工 ${fr.laborCents} 分` : "未进队，人工 0 分"}，调用 0 分；加助手组：${ar.reported ? `完 ${ar.end} 分，人工 ${ar.laborCents} 分` : "未进队，人工 0 分"}，调用 ${ar.apiCents} 分。</p>
          </div>
        </div>
        <p class="q-drawer-why">${esc(itemNote(ar, "aided"))}</p>
      </div>` : "";

      const headHtml = `<div class="q-lane-top">
          <span class="q-lane-id">
            <span class="q-ord">#${ar.origIndex}</span>
            <b>${ar.id}</b>
            <span>${esc(ar.type)} · ${esc(ar.form)} · 查${ar.dur}分</span>
          </span>
          <span class="q-lane-res">
            <span class="${resultTextClass(ar.result)}">${esc(aidStatusTxt)}</span>
            ${interactive ? `<span class="q-lane-caret">${isOpen ? "收起证据 ▴" : "展开证据 ▾"}</span>` : ""}
          </span>
        </div>
        <div class="q-lane-fix"><span class="${fixCls}">${esc(fixTag)}</span></div>
        <div class="q-lane-bar-row">
          <span class="q-lane-lim-txt${limCls}">${esc(limCaption)}</span>
          <div class="q-mini-rail" aria-hidden="true">${miniContent}</div>
        </div>`;

      if (interactive) {
        return `<div class="q-lane${isOpen ? " is-open" : ""}" data-q-lane="${ar.id}">
          <button type="button" class="q-lane-btn" data-q-toggle="${ar.id}" aria-expanded="${isOpen ? "true" : "false"}">
            ${headHtml}
          </button>
          ${drawer}
        </div>`;
      }
      return `<div class="q-lane" data-q-lane="${ar.id}">
        <div class="q-lane-btn">${headHtml}</div>
      </div>`;
    }).join("");
  }

  function renderSummary(evalRes, notePrefix) {
    const f = evalRes.fixed.total;
    const a = evalRes.aided.total;
    const d = evalRes.diff;
    const extraYuan = yuan(d.extraCostCents);
    const unitStr = d.unitCents !== null ? `${yuan(Math.round(d.unitCents))} 元/张` : "无新增按时命中";
    const verdictCls = d.passes ? "pos" : "neg";
    const verdictTitle = d.passes
      ? `多花 ${extraYuan} 元，多 ${d.extraTimely} 张及时查实（均摊 ${unitStr} ≤ 15 元门槛）· 过费用门槛`
      : d.extraTimely > 0
        ? `多花 ${extraYuan} 元，只多 ${d.extraTimely} 张及时查实（均摊 ${unitStr} > 15 元门槛）· 保留固定组`
        : `多花 ${extraYuan} 元，新增及时查实 ${d.extraTimely} 张（未增加按时命中）· 保留固定组`;

    const verdictSub = d.passes
      ? "过 15 元/张门槛代表可签同意做下一轮离线对照，不能代替下单授权，也不暗示查出异常就能直接省下对应签单金额。"
      : "注意区分「漏报」（未进队、完=空）与「逾期命中」（报出太晚）：若把逾期命中混算进按时命中，会在同一预算下得出相反决定。离线合成回放，不接模型。";

    return `<div class="q-summary">
      <div class="q-summary-grid">
        <div class="q-sum-col">
          <div class="q-sum-top">
            <span class="q-sum-name">固定组 · 两天 10 份</span>
            <strong class="q-sum-cost">${yuan(f.totalCents)} 元</strong>
          </div>
          <p class="q-sum-detail">按时命中 <strong>${f.timely}</strong> · 逾期命中 ${f.late} · 漏报 <strong class="${f.missed ? "neg" : ""}">${f.missed}</strong> · 误报 ${f.fp}<br>人工 ${f.minutes} 分（${yuan(f.laborCents)} 元）+ 调用 0 元</p>
        </div>
        <div class="q-sum-col">
          <div class="q-sum-top">
            <span class="q-sum-name">加助手组 · 两天 10 份</span>
            <strong class="q-sum-cost">${yuan(a.totalCents)} 元</strong>
          </div>
          <p class="q-sum-detail">按时命中 <strong>${a.timely}</strong> · 逾期命中 <strong class="${a.late ? "neg" : ""}">${a.late}</strong> · 漏报 <strong class="${a.missed ? "neg" : ""}">${a.missed}</strong> · 误报 <strong class="${a.fp ? "neg" : ""}">${a.fp}</strong><br>人工 ${a.minutes} 分（${yuan(a.laborCents)} 元）+ 调用 ${yuan(a.apiCents)} 元（覆盖全部 10 份）</p>
        </div>
      </div>
      <div class="q-verdict" aria-live="polite">
        <p class="q-verdict-main ${verdictCls}">${notePrefix ? esc(notePrefix) + "：" : ""}${esc(verdictTitle)}</p>
        <p class="q-verdict-sub">${esc(verdictSub)}</p>
      </div>
    </div>`;
  }

  function restoreFocus(root, selector) {
    if (!selector) return;
    const el = root.querySelector(selector);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }

  function mountTimelineLab(article, qState, baseEval) {
    const anchor = Array.from(article.querySelectorAll("h2"))
      .find(h => h.textContent.includes("对一对"));
    if (!anchor) return;

    const lab = document.createElement("section");
    lab.className = "q-lab";
    lab.setAttribute("aria-label", "早班排班与实际分钟时间线");
    anchor.before(lab);

    const choices = qState.choices || (qState.choices = {});

    function expectedChoice(r) {
      if (isHard(r)) return "hard";
      if (DATA.replay[r.id]) return "hint";
      return "silent";
    }

    function explainRuleMistake(r, picked) {
      const want = expectedChoice(r);
      if (want === "hard") {
        const why = r.type === "报价" ? `表单写「${r.form}」` : `申请金额 ${r.form} 元超过 1000 元`;
        if (picked === "hint") {
          return `${r.id} ${why}，属于硬拦，固定组和助手组都先查它；即使助手也圈了词，仍归硬拦不重复进队。`;
        }
        return `${r.id} ${why}，属于硬拦，即使助手无圈词也必须排进队列最前面。`;
      }
      if (want === "hint") {
        return `${r.id} 不触发硬拦（${r.type === "报价" ? "含运" : r.form + " 元 ≤ 1000 元"}），但助手圈了「${DATA.replay[r.id]}」，因此固定组不报、加助手组按圈词进队。`;
      }
      return `${r.id} 既不触发硬拦，助手也无圈词，两组都不应进队列（完成分钟留空，不能填 0）。`;
    }

    function render(focusSel) {
      const day = qState.day === "一" ? "一" : "二";
      const dayRows = DATA.records.filter(r => r.day === day);
      const revealed = Boolean(qState.revealed);
      const fixDay = baseEval.fixed.daily[day];
      const aidDay = baseEval.aided.daily[day];

      const headHtml = `<header class="q-head">
        <h3 class="q-title">早班排班与实际分钟时间线</h3>
        <span class="q-meta">离线合成回放 · 10 份原件 · 不接模型</span>
      </header>
      <div class="q-bar">
        <div class="q-tabs" role="group" aria-label="选择早班日期">
          <button type="button" class="q-tab" data-q-day="一" aria-pressed="${day === "一"}">第一天（Q01–Q03）</button>
          <button type="button" class="q-tab" data-q-day="二" aria-pressed="${day === "二"}">第二天（O03–O05）</button>
        </div>
        <button type="button" class="q-mode-btn" data-q-reveal-toggle>${revealed ? "收起证据，重练排班" : "直接揭开原件与两天账"}</button>
      </div>`;

      if (!revealed) {
        const errs = qState.errors || {};
        const listHtml = dayRows.map((r, i) => {
          const picked = choices[r.id] || "";
          const hintTxt = DATA.replay[r.id] ? `助手圈词「<strong>${esc(DATA.replay[r.id])}</strong>」` : "助手无圈词";
          const errMsg = errs[r.id] || "";
          return `<div class="q-plan-row${errMsg ? " is-err" : ""}">
            <div class="q-plan-info">
              <div class="q-plan-top">
                <span class="q-ord">#${i + 1}</span>
                <span class="q-code">${r.id}</span>
                <span class="q-facts">${esc(r.type)} · 表单 ${esc(r.form)} · 查 ${r.dur} 分 · 限 ${r.limit} 分</span>
              </div>
              <div class="q-hint-line">${hintTxt}（原件摘录与标注已遮住）</div>
            </div>
            <div class="q-seg" role="group" aria-label="${r.id} 排班判定">
              <button type="button" data-q-cid="${r.id}" data-q-role="hard" aria-pressed="${picked === "hard"}">硬拦进队</button>
              <button type="button" data-q-cid="${r.id}" data-q-role="hint" aria-pressed="${picked === "hint"}">圈词进队</button>
              <button type="button" data-q-cid="${r.id}" data-q-role="silent" aria-pressed="${picked === "silent"}">静默不进</button>
            </div>
            ${errMsg ? `<p class="q-plan-err" role="alert">${esc(errMsg)}</p>` : ""}
          </div>`;
        }).join("");

        const statusCls = qState.statusWarn ? " is-warn" : "";
        const statusHtml = `<div class="q-status${statusCls}" role="status">${esc(qState.statusMsg || "")}</div>`;

        lab.innerHTML = `${headHtml}
        <div class="q-pre">
          <p class="q-pre-note"><strong>第一步 · 先排班再看原件：</strong>按原装订顺序为${DAY_NAMES[day]} 5 张单判别归类（硬拦 = 报价待补或申请 &gt; 1000 元，两组都先查；圈词 = 仅加助手组入队；其余静默不进队）。排完核对规则，再揭开原件证据与两天账。</p>
          <div class="q-plan-list">${listHtml}</div>
          <div class="q-pre-actions">
            <button type="button" class="q-btn-pri" data-q-check>核对${DAY_NAMES[day]}排班</button>
            <button type="button" class="q-btn-sec" data-q-reveal>揭开原件证据与两天账</button>
          </div>
          ${statusHtml}
        </div>`;
        restoreFocus(lab, focusSel);
        return;
      }

      const openId = qState.openId && aidDay.byId[qState.openId] ? qState.openId : null;

      const dayCallout = day === "二"
        ? `<div class="q-callout is-warn"><strong>第二天拖晚链条：</strong>加助手组第 2 张 <strong>Q04</strong>（圈词「另付」，实为正常件误报）占用 <code>4→7</code> 分，把后续 <strong>Q05</strong> 推到 <code>7→11</code> 分（限时 9 分，晚 2 分钟）、<strong>O05</strong> 推到 <code>11→14</code> 分（限时 12 分，晚 2 分钟）。原装订夹在中间的 <strong>O04</strong> 未进队列（完=空，正确静默）。</div>`
        : `<div class="q-callout"><strong>第一天核对要点：</strong>固定组与加助手组先查硬拦 <strong>Q01</strong>（<code>0→3</code> 分，限 3 分<strong>刚好到点</strong>）。加助手组随后查 <strong>O01</strong>（<code>3→7</code> 分，限 7 分<strong>刚好到点</strong>），再查 <strong>O02</strong>（<code>7→9</code> 分，正常件白花 2 分钟记误报）；<strong>Q02</strong> 两组均未进队列，属漏报（完=空）。</div>`;

      const legendHtml = `<div class="q-legend" aria-label="图例说明">
        <span class="q-leg-item"><i class="q-sw q-sw-hard" aria-hidden="true"></i>硬拦进队</span>
        <span class="q-leg-item"><i class="q-sw q-sw-ok" aria-hidden="true"></i>按时命中</span>
        <span class="q-leg-item"><i class="q-sw q-sw-fp" aria-hidden="true"></i>误报占队</span>
        <span class="q-leg-item"><i class="q-sw q-sw-late" aria-hidden="true"></i>报出太晚（逾期命中）</span>
        <span class="q-leg-item"><i class="q-sw q-sw-miss" aria-hidden="true"></i>漏报（未进队）</span>
        <span class="q-leg-item"><i class="q-sw q-sw-lim" aria-hidden="true"></i>单件限时线</span>
      </div>`;

      lab.innerHTML = `${headHtml}
        ${legendHtml}
        <div class="q-timeline" role="region" aria-label="${DAY_NAMES[day]}双轨实际分钟排队时间线">
          ${renderRuler(MAX_MIN)}
          ${renderTrackRow("固定组", fixDay, MAX_MIN, openId, true)}
          ${renderTrackRow("加助手组", aidDay, MAX_MIN, openId, true)}
        </div>
        ${dayCallout}
        <div class="q-lanes-head">
          <h4>${DAY_NAMES[day]}原装订顺序逐单核对（点任意行展开原件与费用证据）</h4>
          <span>单件限时线与上方 0–15 分同比例对齐</span>
        </div>
        <div class="q-lanes">${renderLanes(fixDay, aidDay, MAX_MIN, openId, true)}</div>
        ${renderSummary(baseEval, "")}`;
      restoreFocus(lab, focusSel);
    }

    lab.addEventListener("click", e => {
      const dayBtn = e.target.closest("[data-q-day]");
      if (dayBtn) {
        e.stopPropagation();
        qState.day = dayBtn.dataset.qDay;
        qState.errors = {};
        qState.statusMsg = "";
        qState.statusWarn = false;
        qState.openId = qState.day === "二" ? "Q05" : "O01";
        render(`[data-q-day="${qState.day}"]`);
        return;
      }
      if (e.target.closest("[data-q-reveal-toggle]")) {
        e.stopPropagation();
        qState.revealed = !qState.revealed;
        if (!qState.revealed) {
          // 重练从空白开始，不留上一遍的作答和批改。
          for (const id of Object.keys(choices)) delete choices[id];
          qState.errors = {};
          qState.statusMsg = "";
          qState.statusWarn = false;
        }
        if (qState.revealed && !qState.openId) {
          qState.openId = qState.day === "二" ? "Q05" : "O01";
        }
        render("[data-q-reveal-toggle]");
        return;
      }
      if (e.target.closest("[data-q-reveal]")) {
        e.stopPropagation();
        qState.revealed = true;
        if (!qState.openId) qState.openId = qState.day === "二" ? "Q05" : "O01";
        render("[data-q-reveal-toggle]");
        return;
      }
      const roleBtn = e.target.closest("[data-q-role]");
      if (roleBtn) {
        e.stopPropagation();
        const cid = roleBtn.dataset.qCid;
        const role = roleBtn.dataset.qRole;
        choices[cid] = role;
        if (qState.errors && qState.errors[cid]) delete qState.errors[cid];
        qState.statusMsg = "";
        qState.statusWarn = false;
        render(`[data-q-cid="${cid}"][data-q-role="${role}"]`);
        return;
      }
      if (e.target.closest("[data-q-check]")) {
        e.stopPropagation();
        const day = qState.day === "一" ? "一" : "二";
        const dayRows = DATA.records.filter(r => r.day === day);
        const errs = {};
        let missing = 0;
        for (const r of dayRows) {
          const picked = choices[r.id];
          if (!picked) {
            missing += 1;
            errs[r.id] = `${r.id} 尚未判定，请先选硬拦进队、圈词进队或静默不进。`;
          } else if (picked !== expectedChoice(r)) {
            errs[r.id] = explainRuleMistake(r, picked);
          }
        }
        qState.errors = errs;
        const badCount = Object.keys(errs).length;
        if (badCount === 0) {
          const fixDay = baseEval.fixed.daily[day];
          const aidDay = baseEval.aided.daily[day];
          const fixSeq = fixDay.queue.filter(r => r.reported).map(r => `${r.id}(${r.end}分)`).join(" → ");
          const aidSeq = aidDay.queue.filter(r => r.reported).map(r => `${r.id}(${r.end}分)`).join(" → ");
          qState.statusWarn = false;
          qState.statusMsg = `${DAY_NAMES[day]}排班全部符合规则：固定组查 ${fixSeq}；加助手组查 ${aidSeq}。现在点「揭开原件证据与两天账」对照原件摘录与成本。`;
        } else {
          qState.statusWarn = true;
          qState.statusMsg = missing > 0
            ? `还有 ${missing} 张未选，另有 ${badCount - missing} 处不符合排班规则，请看标红提示修改后再核对。`
            : `有 ${badCount} 处与排班规则不符，已按表单与圈词说明原因，改完可再次核对。`;
        }
        render("[data-q-check]");
        return;
      }
      const pickBtn = e.target.closest("[data-q-pick]");
      if (pickBtn) {
        e.stopPropagation();
        const cid = pickBtn.dataset.qPick;
        qState.openId = cid;
        render(`[data-q-pick="${cid}"]`);
        const lane = lab.querySelector(`[data-q-lane="${cid}"]`);
        if (lane) lane.scrollIntoView({ block: "nearest", behavior: "instant" });
        return;
      }
      const togBtn = e.target.closest("[data-q-toggle]");
      if (togBtn) {
        e.stopPropagation();
        const cid = togBtn.dataset.qToggle;
        qState.openId = qState.openId === cid ? null : cid;
        render(`[data-q-toggle="${cid}"]`);
      }
    });

    render();
  }

  function mountVariantLab(article, qState, baseEval) {
    const subH3 = Array.from(article.querySelectorAll("h3"))
      .find(h => h.textContent.includes("单因素变式"));
    const targetDetails = Array.from(article.querySelectorAll("details"))
      .find(d => d.querySelector("summary")?.textContent.includes("单因素变式"));
    const fallbackH2 = Array.from(article.querySelectorAll("h2"))
      .find(h => h.textContent.includes("只改一个条件"));
    const insertBeforeEl = targetDetails || (subH3 ? subH3.nextElementSibling : null);
    if (!insertBeforeEl && !fallbackH2) return;

    const FACTORS = {
      q04_dur: {
        id: "q04_dur",
        title: "改 Q04 查证耗时",
        sub: "第二天误报单 · 原 3 分",
        day: "二",
        recId: "Q04",
        field: "dur",
        base: 3,
        min: 1,
        max: 5,
        unit: "分钟",
        desc: "只调整第二天 Q04（圈词「另付」的正常件）查证耗时，其余 9 份记录、圈词与费率全不变。"
      },
      q05_lim: {
        id: "q05_lim",
        title: "改 Q05 截止线",
        sub: "第二天单位冲突 · 原限 9 分",
        day: "二",
        recId: "Q05",
        field: "limit",
        base: 9,
        min: 8,
        max: 13,
        unit: "分钟",
        desc: "只移动第二天 Q05 的最晚复核截止线（限时分钟），排队顺序与全部费用均不改变。"
      },
      q01_dur: {
        id: "q01_dur",
        title: "改 Q01 查证耗时",
        sub: "第一天硬拦单 · 原 3 分",
        day: "一",
        recId: "Q01",
        field: "dur",
        base: 3,
        min: 2,
        max: 4,
        unit: "分钟",
        desc: "只调整第一天硬拦单 Q01 的查证耗时（两组都会先查它），观察刚好到点（3/3、7/7）如何同时转为超时。"
      }
    };

    if (!Object.hasOwn(FACTORS, qState.varFactor)) qState.varFactor = "q04_dur";
    if (!Number.isInteger(qState.varVal)) qState.varVal = FACTORS[qState.varFactor].base;

    const box = document.createElement("section");
    box.className = "q-var";
    box.setAttribute("aria-label", "单因素受控变式试算台");
    if (insertBeforeEl) insertBeforeEl.before(box);
    else fallbackH2.after(box);

    function clampVal(f, v) {
      return Math.max(f.min, Math.min(f.max, v));
    }

    function renderVar(focusSel, dragging) {
      const f = FACTORS[qState.varFactor];
      const val = clampVal(f, qState.varVal);
      qState.varVal = val;
      const isBase = val === f.base;

      const modRecords = DATA.records.map(r => (
        r.id === f.recId ? { ...r, [f.field]: val } : { ...r }
      ));
      const curEval = evaluate(modRecords, DATA.replay, DATA.labels, DATA.fee, DATA.wage);
      const day = f.day;
      const baseAid = baseEval.aided.daily[day];
      const curAid = curEval.aided.daily[day];
      const curFix = curEval.fixed.daily[day];

      const changes = [];
      for (const curItem of curAid.byOrig) {
        const baseItem = baseAid.byId[curItem.id];
        if (!curItem.reported) continue;
        if (curItem.end !== baseItem.end || curItem.result !== baseItem.result || curItem.limit !== baseItem.limit) {
          const tag = curItem.result === "按时命中" && curItem.isExact
            ? `刚好到点（${curItem.end}/${curItem.limit}分）`
            : curItem.result === "逾期命中"
              ? `超时晚 ${curItem.overBy} 分（${curItem.end}/${curItem.limit}分）`
              : `${curItem.end}/${curItem.limit}分 · ${curItem.result}`;
          changes.push(`${curItem.id}：原 ${baseItem.end}/${baseItem.limit}分（${baseItem.result}）→ 现 ${tag}`);
        }
      }

      const deltaVal = val - f.base;
      const deltaTag = deltaVal === 0 ? "当前为原版基线值" : `较原值 ${deltaVal > 0 ? "+" : ""}${deltaVal} ${f.unit}`;

      const diffHtml = isBase
        ? `<p class="q-var-diff">当前处于<strong>原版基线</strong>：拖动滑块或点 − / + 仅改这一项，直接看后续完成分钟、刚好到点/超时状态与 15 元门槛意见怎么重排。</p>`
        : `<p class="q-var-diff ${curEval.diff.passes ? "is-pass" : "is-changed"}"><strong>单因素重排结果：</strong>${changes.length ? esc(changes.join("；")) : "各单完成分钟与结果未变"}。</p>`;

      const ticks = [];
      for (let t = f.min; t <= f.max; t += 1) {
        ticks.push(`<span>${t}${t === f.base ? "(原)" : ""}</span>`);
      }

      const factorRadios = Object.values(FACTORS).map(item => `
        <label class="q-var-opt">
          <input type="radio" name="q-var-factor" value="${item.id}"${item.id === f.id ? " checked" : ""}>
          <b>${esc(item.title)}</b>
          <span>${esc(item.sub)}</span>
        </label>`).join("");

      const maxScale = Math.max(MAX_MIN, Math.ceil(curAid.counts.minutes / 3) * 3);

      const html = `<header class="q-head">
          <h3 class="q-title">单因素受控变式试算</h3>
          <span class="q-meta">一次只改 1 项 · 其余 9 份原件与费率锁定原值</span>
        </header>
        <p class="q-lead">${esc(f.desc)}</p>
        <fieldset>
          <legend class="sr">选择要调整的单个条件</legend>
          <div class="q-var-factors">${factorRadios}</div>
        </fieldset>
        <div class="q-var-ctrl">
          <div class="q-var-ctrl-head">
            <label class="q-var-val" for="q-var-range">${esc(f.title)}：<strong>${val} ${f.unit}</strong><span>（${esc(deltaTag)}）</span></label>
            <button type="button" class="q-btn-sec" data-q-var-reset${isBase ? " disabled" : ""}>恢复原值（${f.base} 分）</button>
          </div>
          <div class="q-var-slider">
            <button type="button" class="q-step-btn" data-q-var-step="-1" aria-label="减少 1 分钟"${val <= f.min ? " disabled" : ""}>−</button>
            <input id="q-var-range" type="range" min="${f.min}" max="${f.max}" step="1" value="${val}" aria-label="${esc(f.title)}（分钟）">
            <button type="button" class="q-step-btn" data-q-var-step="1" aria-label="增加 1 分钟"${val >= f.max ? " disabled" : ""}>+</button>
          </div>
          <div class="q-var-ticks" aria-hidden="true">${ticks.join("")}</div>
          ${diffHtml}
        </div>
        <div class="q-timeline" role="region" aria-label="变式重排后的${DAY_NAMES[day]}双轨时间线">
          ${renderRuler(maxScale)}
          ${renderTrackRow("固定组", curFix, maxScale, null, false)}
          ${renderTrackRow("加助手组", curAid, maxScale, null, false)}
        </div>
        <div class="q-lanes-head">
          <h4>${DAY_NAMES[day]}重排后逐单完成时与限时对齐</h4>
          <span>原装订顺序 #1–#5 · 同比例分钟尺</span>
        </div>
        <div class="q-lanes">${renderLanes(curFix, curAid, maxScale, null, false)}</div>
        ${renderSummary(curEval, isBase ? "原版基线" : `变式（${f.title}=${val}分）`)}
        <p class="q-var-foot">离线回放计算（调用费始终覆盖全部 10 份共 2 元），未接入任何模型；仅用于手算核对与敏感度试算，不代表真实门店收益或损失节省。</p>`;

      if (dragging) {
        // 拖动时滑块留在原处，只换读数和结果。整块重画会打断这次拖动。
        const next = document.createElement("section");
        next.innerHTML = html;
        const ctrl = box.querySelector(".q-var-ctrl");
        const fresh = next.querySelector(".q-var-ctrl");
        for (const sel of [".q-var-ctrl-head", ".q-var-diff"]) {
          ctrl.querySelector(sel).replaceWith(fresh.querySelector(sel));
        }
        for (const dir of ["-1", "1"]) {
          const sel = `[data-q-var-step="${dir}"]`;
          ctrl.querySelector(sel).disabled = fresh.querySelector(sel).disabled;
        }
        while (ctrl.nextElementSibling) ctrl.nextElementSibling.remove();
        while (fresh.nextElementSibling) box.append(fresh.nextElementSibling);
        return;
      }
      box.innerHTML = html;

      restoreFocus(box, focusSel);
    }

    box.addEventListener("change", e => {
      const radio = e.target.closest('input[name="q-var-factor"]');
      if (radio && Object.hasOwn(FACTORS, radio.value)) {
        e.stopPropagation();
        qState.varFactor = radio.value;
        qState.varVal = FACTORS[radio.value].base;
        renderVar(`input[name="q-var-factor"][value="${radio.value}"]`);
        return;
      }
      if (e.target.id === "q-var-range") {
        e.stopPropagation();
        qState.varVal = Number(e.target.value);
        renderVar(null, true);
      }
    });

    box.addEventListener("input", e => {
      if (e.target.id === "q-var-range") {
        e.stopPropagation();
        qState.varVal = Number(e.target.value);
        renderVar(null, true);
      }
    });

    box.addEventListener("click", e => {
      const stepBtn = e.target.closest("[data-q-var-step]");
      if (stepBtn) {
        e.stopPropagation();
        const dir = stepBtn.dataset.qVarStep;
        const f = FACTORS[qState.varFactor];
        qState.varVal = clampVal(f, qState.varVal + Number(dir));
        const nextFocus = (dir === "-1" && qState.varVal <= f.min) || (dir === "1" && qState.varVal >= f.max)
          ? "#q-var-range"
          : `[data-q-var-step="${dir}"]`;
        renderVar(nextFocus);
        return;
      }
      if (e.target.closest("[data-q-var-reset]")) {
        e.stopPropagation();
        const f = FACTORS[qState.varFactor];
        qState.varVal = f.base;
        renderVar("#q-var-range");
      }
    });

    renderVar();
  }

  window.BookQueue = {
    mount(article, state) {
      if (!article || !state) return;
      const qState = state.queue || (state.queue = {
        day: "二",
        revealed: false,
        openId: "Q05",
        choices: {},
        errors: {},
        statusMsg: "",
        statusWarn: false,
        varFactor: "q04_dur",
        varVal: 3
      });
      const baseEval = evaluate(DATA.records, DATA.replay, DATA.labels, DATA.fee, DATA.wage);
      mountTimelineLab(article, qState, baseEval);
      mountVariantLab(article, qState, baseEval);
    }
  };
})(/*QUEUE_DATA*/);
