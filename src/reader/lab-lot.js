;(function () {
  "use strict";

  const START_CASH = 155000;
  const DAYS = 180;
  const DAILY_HOLD = 45;

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function gcdBig(a, b) {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1n;
  }

  function reduceFrac(num, den) {
    if (den < 0n) { num = -num; den = -den; }
    const g = gcdBig(num, den);
    return { num: num / g, den: den / g };
  }

  function fmtInt(n) {
    const r = Math.round(n);
    return (Object.is(r, -0) ? 0 : r).toLocaleString("en-US");
  }

  function fmtSignedWhole(n) {
    const r = Math.round(n);
    if (r > 0) return "+" + r.toLocaleString("en-US");
    if (r < 0) return "\u2212" + (-r).toLocaleString("en-US");
    return "0";
  }

  function fmtSignedGap(n) {
    if (n && Math.abs(n) < 0.01) return n > 0 ? "大于 0 且不足 0.01" : "小于 0 且高于 −0.01";
    return (n > 0 ? "+" : "−") + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  }

  function fmtSignedExact2(n) {
    const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n > 0) return "+" + abs;
    if (n < 0) return "\u2212" + abs;
    return "0.00";
  }

  // 解析精确百分比输入：支持 0–100 的整数、最多 4 位小数（如 75.37、75.3684）及精确分数百分数（如 1432/19）
  function parseRateInput(raw) {
    const norm = String(raw ?? "")
      .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248))
      .replace(/[。．]/g, ".")
      .replace(/[／]/g, "/")
      .replace(/[\s,，%％]/g, "");
    if (!norm) {
      return { ok: false, err: "请输入 0 到 100 之间的退出估值百分数（如 95、75 或 75.37）。" };
    }
    if (/^[-−]/.test(norm)) {
      return { ok: false, err: "退出估值百分数不能为负，请填写 0 到 100 之间的数值。" };
    }
    const fracMatch = /^(\d{1,7})\/(\d{1,7})$/.exec(norm);
    if (fracMatch) {
      const p = BigInt(fracMatch[1]);
      const q = BigInt(fracMatch[2]);
      if (q === 0n) return { ok: false, err: "分数分母不能为 0。" };
      if (p > 100n * q) return { ok: false, err: "退出估值不超过原买价的 100%，请填写 0 到 100 之间的值。" };
      const r = reduceFrac(p, q * 100n);
      const pctFloat = Number(p) / Number(q);
      return {
        ok: true,
        num: r.num,
        den: r.den,
        pctFloat,
        pctLabel: `${fracMatch[1]}/${fracMatch[2]}%（约 ${pctFloat.toFixed(2)}%）`,
        shortLabel: `${fracMatch[1]}/${fracMatch[2]}%`
      };
    }
    const decMatch = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(norm);
    if (!decMatch) {
      return { ok: false, err: "请填写 0 到 100 的数字（最多 4 位小数，如 75.37）或分数（如 1432/19）。" };
    }
    const whole = decMatch[1];
    const dec = decMatch[2] || "";
    const scale = 10n ** BigInt(dec.length);
    const pctScaled = BigInt(whole + dec);
    if (pctScaled > 100n * scale) {
      return { ok: false, err: "退出估值不超过原买价的 100%，请填写 0 到 100 之间的数值。" };
    }
    const r = reduceFrac(pctScaled, scale * 100n);
    const pctFloat = Number(pctScaled) / Number(scale);
    const cleanStr = dec ? `${Number(whole)}.${dec}` : String(Number(whole));
    return {
      ok: true,
      num: r.num,
      den: r.den,
      pctFloat,
      pctLabel: `${cleanStr}%`,
      shortLabel: `${cleanStr}%`
    };
  }

  // 从传入 rows 动态解析 L101–L200，原买价由 mark * 100 / 95 精确还原并核对 urgent，不依赖任何全局数据
  function parseDataset(rows) {
    if (!Array.isArray(rows) || !rows.length) return [];
    const byId = new Map();
    for (const r of rows) {
      if (!r || typeof r !== "object") continue;
      const id = String(r.case ?? "").trim();
      const m = /^L(\d{3})$/.exec(id);
      if (!m) continue;
      const num = Number(m[1]);
      if (num < 101 || num > 200) continue;
      const policy = String(r.policy ?? r.model ?? "").trim();
      if (policy !== "base" && policy !== "book" && policy !== "auto") continue;

      const cash = Number(r.cash);
      const mark = Number(r.mark);
      const net = Number(r.net);
      const urgent = Number(r.urgent);
      const forced = Number(r.forced ?? 0);
      const vacant = Number(r.vacant ?? 0);
      const hold = Number(r.hold ?? 0);
      if (![cash, mark, net, urgent, forced, vacant, hold].every(Number.isFinite)) continue;
      if ((mark * 100) % 95 !== 0) continue;

      const cost = (mark * 100) / 95;
      const expectedNet = cash + mark - START_CASH;
      const expectedUrgent = cash + Math.floor((cost * 75) / 100) - START_CASH;
      const urgentVerified = (net === expectedNet && urgent === expectedUrgent);
      const cars = cost === 0 ? 0 : cost <= 85000 ? 1 : 2;
      const carDays = Math.round(hold / DAILY_HOLD);

      if (!byId.has(id)) byId.set(id, { id, num });
      byId.get(id)[policy] = {
        case: id,
        policy,
        cash,
        mark,
        cost,
        net,
        urgent,
        forced,
        vacant,
        hold,
        cars,
        carDays,
        urgentVerified
      };
    }
    return [...byId.values()]
      .filter(c => c.base && c.book && c.auto)
      .sort((a, b) => a.num - b.num);
  }

  // 计算单局 auto 与 opp 在精确退出估值比 num/den 下的分项与严格胜平负（绝不用四舍五入后的整元判平）
  function evaluateCase(c, oppKey, rate) {
    const a = c.auto;
    const b = c[oppKey];
    const num = rate.num;
    const den = rate.den;
    const denNum = Number(den);

    const valANum = BigInt(a.cost) * num;
    const valBNum = BigInt(b.cost) * num;
    const netANum = BigInt(a.cash - START_CASH) * den + valANum;
    const netBNum = BigInt(b.cash - START_CASH) * den + valBNum;
    const diffNum = netANum - netBNum;

    const valA = Number(valANum) / denNum;
    const valB = Number(valBNum) / denNum;
    const lossA = a.cost - valA;
    const lossB = b.cost - valB;
    const netA = Number(netANum) / denNum;
    const netB = Number(netBNum) / denNum;
    const diff = Number(diffNum) / denNum;
    const cmp = diffNum > 0n ? 1 : diffNum < 0n ? -1 : 0;
    const hasSubYuan = (diffNum % den) !== 0n;
    const nearZeroNonTie = cmp !== 0 && Math.round(diff) === 0;

    // 计算打平点：(cashB - cashA) / (costA - costB) * 100%
    const dCost = a.cost - b.cost;
    const dCashOpp = b.cash - a.cash;
    let breakEven = null;
    if (dCost !== 0) {
      const pctF = reduceFrac(BigInt(dCashOpp) * 100n, BigInt(dCost));
      const pctVal = (dCashOpp * 100) / dCost;
      const inRange = pctF.num >= 0n && pctF.num <= 100n * pctF.den;
      // 检查是否能写成不超过 2 位小数的精确有限小数
      const scaled100 = (BigInt(dCashOpp) * 10000n) % BigInt(dCost) === 0n;
      const exactDec2 = scaled100
        ? (Number((BigInt(dCashOpp) * 10000n) / BigInt(dCost)) / 100).toString()
        : null;
      breakEven = {
        exists: true,
        inRange,
        pctVal,
        approx2: pctVal.toFixed(2),
        fracStr: pctF.den === 1n ? `${pctF.num}` : `${pctF.num}/${pctF.den}`,
        exactDec2,
        perPct: Math.abs(dCost) / 100,
        moreUnsold: dCost > 0 ? "auto" : "opp"
      };
    } else {
      breakEven = {
        exists: false,
        inRange: false,
        sameCashTie: a.cash === b.cash,
        fixedGap: a.cash - b.cash
      };
    }

    const diff95 = a.net - b.net;
    const diff75 = a.urgent - b.urgent;
    const flipped95to75 = (diff95 > 0 && diff75 < 0) || (diff95 < 0 && diff75 > 0);

    return {
      a,
      b,
      valA,
      valB,
      lossA,
      lossB,
      netA,
      netB,
      diff,
      cmp,
      hasSubYuan,
      nearZeroNonTie,
      breakEven,
      diff95,
      diff75,
      swing95to75: (a.net - a.urgent) - (b.net - b.urgent),
      flipped95to75
    };
  }

  function formatDiffDisplay(ev, oppShort) {
    if (ev.cmp === 0) {
      return { main: "0 元（严格打平）", short: "0", cls: "" };
    }
    if (ev.nearZeroNonTie) {
      const who = ev.cmp > 0 ? "模型略多" : `${oppShort}略多`;
      return {
        main: `差不足 1 元（${who}，差额 ${fmtSignedGap(ev.diff)} 元，未打平）`,
        short: `差额 ${fmtSignedGap(ev.diff)}`,
        cls: ev.cmp > 0 ? "pos" : "neg"
      };
    }
    return {
      main: `${fmtSignedWhole(ev.diff)} 元`,
      short: fmtSignedWhole(ev.diff),
      cls: ev.cmp > 0 ? "pos" : "neg"
    };
  }

  // 绘制等轴微缩展场：双实体车位 + 展厅 + 现金摞块立柱 + 底部无截断正对立牌
  function renderYardSvg(opts) {
    const { label, side, caseNum, isAuto, signed, val, loss, net, highlight, badgeTone } = opts;
    if (typeof Iso === "undefined" || typeof Yard === "undefined") {
      return "";
    }
    const { at, poly, box, m, onL, onT, rect, shade, pane, door, awning, tree, person, flat } = Iso;
    const roofTone = highlight ? "teal" : (isAuto ? "ochre" : "slate");
    let g = "";

    // 远景地面、路面与斑马线、石台展场
    g += rect(-180, -86, 360, 260, "var(--g-walk-far)");
    g += poly([[-280, -140], [280, -140], [280, -44], [-280, -44]], "var(--g-grass)");
    g += box(-34, -34, 0, 232, 146, 3, "stone");
    g += poly([[-34, -34, 3], [198, -34, 3], [198, 112, 3], [-34, 112, 3]], "var(--g-walk)");

    // 后排二手车展厅与条纹雨棚
    g += shade(-22, -28, 126, 36, 46) + box(-22, -28, 3, 126, 36, 44, "cream");
    g += onL(-22, 8, 47,
      rect(0, 22, 126, 22, m(roofTone, "l")) +
      pane(8, 9, 34, 22, 1, 2) +
      pane(50, 9, 34, 22, 1, 2) +
      door(94, 8, 20, 36, "brick") +
      rect(0, 0, 126, 4, m(roofTone, "t"))
    );
    g += flat(-22, -28, 47, 126, 36, "stone");
    g += onL(-2, 6, 70,
      rect(0, 0, 88, 19, "var(--p-board)") +
      `<text x="44" y="14" text-anchor="middle" fill="var(--p-board-ink)" style="font:700 12px var(--serif);letter-spacing:2px">${isAuto ? "报价模型" : "对照展场"}</text>`
    );
    g += awning(88, 8, 42, 32, roofTone, 9);
    g += tree(-62, 14, 1.25, isAuto ? "leaf" : "leafb");
    g += person(98, 22, highlight ? "var(--m-teal-l)" : "var(--m-plum-l)", { z: 3, s: 1.1 });

    // 右后方立体现金账台（每层代表约 30,000 元现金，直观对比多现金 vs 少现金）
    const cashLayers = side.cash <= 0 ? 0 : Math.max(1, Math.min(7, Math.round(side.cash / 28000)));
    g += shade(120, -24, 52, 36, 6 + cashLayers * 6.5);
    g += box(120, -24, 3, 52, 36, 4, "stone");
    for (let i = 0; i < cashLayers; i++) {
      g += box(126, -19, 7 + i * 6.5, 40, 26, 5, "ochre");
    }

    // 地上两个实体车位（1 号位、2 号位）：车辆数严格等于未售车数（0、1 或 2 辆）
    const BX = [-20, 82];
    const BY = 26;
    for (let i = 0; i < 2; i++) {
      const bx = BX[i];
      const hasCar = i < side.cars;
      g += poly(
        [[bx, BY, 3], [bx + 88, BY, 3], [bx + 88, BY + 54, 3], [bx, BY + 54, 3]],
        hasCar ? "none" : "url(#hatch)",
        'stroke="var(--g-paint)" stroke-width="3"'
      );
      g += onT(bx + 8, BY + 44, 3, `<text style="font:700 19px var(--font-sans)" fill="var(--g-paint)">${i + 1}</text>`);
      if (hasCar) {
        const carSeed = "L-" + String(caseNum * 2 + i + (isAuto ? 1 : 0)).padStart(3, "0");
        const [cx, cy] = at(bx + 11, BY + 9, 3);
        const [ox, oy] = at(0, 0, 0);
        g += `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(0.54)"><g transform="translate(${(-ox).toFixed(1)} ${(-oy).toFixed(1)})">${Yard.car(0, 0, carSeed, { z: 0 })}</g></g>`;
      }
    }

    // 前景正对读者的立牌：放在车位下方独立前景带（y=114..160），动态居中在 [-168, +168]，绝不压车、绝不截断
    let mainLine = "";
    let subLine = "";
    if (!signed) {
      mainLine = `现金 ${fmtInt(side.cash)} 元`;
      subLine = side.cars === 0
        ? "空 2 位 · 未售原买价 0 元"
        : `在库 ${side.cars} 辆 · 原买价 ${fmtInt(side.cost)} 元`;
    } else {
      mainLine = `期末净增 ${fmtSignedWhole(net)} 元`;
      subLine = side.cost === 0
        ? `现金 ${fmtInt(side.cash)} 元 · 无未售车`
        : `现金 ${fmtInt(side.cash)} + 车值 ${fmtInt(val)}`;
    }

    const plateBg = badgeTone === "go"
      ? "var(--go-deep)"
      : badgeTone === "wait"
        ? "var(--surface-inset)"
        : "var(--board-paper)";
    const plateFg = badgeTone === "go" ? "var(--p-board-ink)" : "var(--board-ink)";
    const estW = Math.max(
      Iso.span(mainLine, 18) + 28,
      Iso.span(subLine, 17) + 28,
      224
    );
    const pw = Math.min(336, Math.ceil(estW));
    const px = -Math.round(pw / 2);
    const py = 114;
    const ph = 50;

    g += `<g class="ll-standee">
      <path d="M${px + 20} ${py + ph}v8M${px + pw - 20} ${py + ph}v8" stroke="var(--m-ink-r)" stroke-width="3"/>
      <rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="var(--p-board)"/>
      <rect x="${px + 2}" y="${py + 2}" width="${pw - 4}" height="${ph - 4}" fill="${plateBg}"/>
      <text x="0" y="${py + 19}" text-anchor="middle" fill="${plateFg}" style="font:700 18px var(--font-sans)">${esc(mainLine)}</text>
      <text x="0" y="${py + 40}" text-anchor="middle" fill="${plateFg}" opacity="0.92" style="font:500 17px var(--font-sans)">${esc(subLine)}</text>
    </g>`;

    const aria = `${label}：${mainLine}，${subLine}`;
    return `<svg class="ll-yard-svg" viewBox="-180 -86 360 260" role="img" aria-label="${esc(aria)}">${g}</svg>`;
  }

  function summarizeHundred(cases, oppKey, rate) {
    let w95 = 0, t95 = 0, l95 = 0, sum95 = 0;
    let w75 = 0, t75 = 0, l75 = 0, sum75 = 0;
    let wCur = 0, tCur = 0, lCur = 0, sumCur = 0;
    const flips = [];
    const items = [];

    for (const c of cases) {
      const ev = evaluateCase(c, oppKey, rate);
      sum95 += ev.diff95;
      if (ev.diff95 > 0) w95++;
      else if (ev.diff95 < 0) l95++;
      else t95++;

      sum75 += ev.diff75;
      if (ev.diff75 > 0) w75++;
      else if (ev.diff75 < 0) l75++;
      else t75++;

      sumCur += ev.diff;
      if (ev.cmp > 0) wCur++;
      else if (ev.cmp < 0) lCur++;
      else tCur++;

      if (ev.flipped95to75) flips.push({ c, ev });
      items.push({ c, ev });
    }

    const n = cases.length || 1;
    return {
      total: cases.length,
      s95: { w: w95, t: t95, l: l95, mean: sum95 / n },
      s75: { w: w75, t: t75, l: l75, mean: sum75 / n },
      sCur: { w: wCur, t: tCur, l: lCur, mean: sumCur / n },
      flips,
      items
    };
  }

  function ensureState(state, anchorId) {
    const def = {
      signed: false,
      pick: "",
      signErr: "",
      caseId: anchorId,
      vs: "base",
      pctRaw: "95",
      lastValidPctRaw: "95",
      filter: "all"
    };
    for (const [k, v] of Object.entries(def)) {
      if (!Object.hasOwn(state, k)) state[k] = v;
    }
    if (state.vs !== "base" && state.vs !== "book") state.vs = "base";
    if (state.pick !== "auto" && state.pick !== "opp") state.pick = "";
    if (!["all", "flip", "win", "tie", "loss"].includes(state.filter)) state.filter = "all";
    const check = parseRateInput(state.pctRaw);
    if (check.ok) {
      state.lastValidPctRaw = state.pctRaw;
    } else if (!parseRateInput(state.lastValidPctRaw).ok) {
      state.lastValidPctRaw = "95";
    }
    return state;
  }

  function renderHeaderHtml() {
    const mini = typeof Miniatures !== "undefined" && Miniatures.part ? Miniatures.part(3) : "";
    return `
      <header class="ll-chapter-head">
        <p class="ll-kicker">
          <span class="ll-kicker-tag">车场 180 天合成实验</span>
          <span class="ll-kicker-syn">L101–L200 · 期初 155,000 元 · <span class="ll-nowrap">双车位</span></span>
        </p>
        ${mini ? `<div class="ll-part-mini" aria-hidden="true">${mini}</div>` : ""}
        <h1><span class="ll-clause">同一批二手车，</span><span class="ll-clause">换个退出价还赢吗？</span></h1>
      </header>
    `;
  }

  function mount(root, state, rows) {
    if (!root) return;
    const stObj = (state && typeof state === "object") ? state : {};
    const cases = parseDataset(rows);

    const wrap = document.createElement("div");
    wrap.className = "ll-wrap";
    root.replaceChildren(wrap);

    if (!cases.length) {
      wrap.innerHTML = `${renderHeaderHtml()}<p class="ll-alert" role="alert">未读到有效的车场实验记录（需传入 L101–L200 的 base / book / auto 行），已暂停试算。</p>`;
      return;
    }

    const anchorCase = cases.find(c => c.id === "L109") || cases[0];
    const st = ensureState(stObj, anchorCase.id);
    if (!cases.some(c => c.id === st.caseId)) st.caseId = anchorCase.id;

    let composing = false;
    let lastBe = null;
    let rulerRo = null;

    function syncRulerLayout(be) {
      if (be !== undefined) lastBe = be;
      const curBe = lastBe;
      const beBand = wrap.querySelector("[data-ll-be-band]");
      const ticksEl = wrap.querySelector("[data-ll-ticks]");
      if (!ticksEl) return;

      if (beBand) {
        if (curBe && curBe.inRange) {
          beBand.hidden = false;
          const pct = Math.max(0, Math.min(100, curBe.pctVal));
          beBand.innerHTML = `<span class="ll-be-label" style="left:${pct.toFixed(2)}%">打平 ${esc(curBe.approx2)}%</span><i class="ll-be-tick" style="left:${pct.toFixed(2)}%"></i>`;
          const bandW = beBand.clientWidth;
          const lbl = beBand.querySelector(".ll-be-label");
          const lblW = lbl ? lbl.offsetWidth : 0;
          if (bandW > 0 && lblW > 0) {
            const centerX = (pct / 100) * bandW;
            if (centerX - lblW / 2 < 0) lbl.classList.add("is-left");
            else if (centerX + lblW / 2 > bandW) lbl.classList.add("is-right");
          }
        } else {
          beBand.hidden = true;
          beBand.innerHTML = "";
        }
      }

      const trackW = ticksEl.clientWidth || 0;
      const wide = trackW >= 290;
      const markPositions = [
        { p: 0, cls: "" },
        { p: 50, cls: "" },
        { p: 75, cls: "is-key" },
        { p: 95, cls: "is-key" },
        { p: 100, cls: "" }
      ];
      let html = markPositions
        .map(m => `<i class="ll-tick-mark${m.cls ? " " + m.cls : ""}" style="${m.p === 100 ? "right:0" : `left:${m.p}%`}"></i>`)
        .join("");
      if (curBe && curBe.inRange) {
        const bp = Math.max(0, Math.min(100, curBe.pctVal));
        html += `<i class="ll-tick-mark is-be" style="left:${bp.toFixed(2)}%"></i>`;
      }
      const labelDefs = wide
        ? [
            { p: 0, text: "0%（仅现金）", cls: "is-start", core: true },
            { p: 50, text: "50%", cls: "", core: true },
            { p: 75, text: "75%", cls: "", core: false },
            { p: 100, text: "100%", cls: "is-end", core: true }
          ]
        : [
            { p: 0, text: "0%", cls: "is-start", core: true },
            { p: 50, text: "50%", cls: "", core: true },
            { p: 100, text: "100%", cls: "is-end", core: true }
          ];
      html += labelDefs
        .map(l => `<span class="ll-tick-lbl${l.cls ? " " + l.cls : ""}" data-core="${l.core ? "1" : "0"}" style="${l.cls === "is-end" ? "" : `left:${l.p}%`}">${esc(l.text)}</span>`)
        .join("");
      ticksEl.innerHTML = html;

      const lblEls = [...ticksEl.querySelectorAll(".ll-tick-lbl")];
      let crowded = false;
      for (let i = 1; i < lblEls.length; i++) {
        const prevR = lblEls[i - 1].getBoundingClientRect();
        const curR = lblEls[i].getBoundingClientRect();
        if (prevR.width > 0 && curR.width > 0 && curR.left - prevR.right < 8) {
          crowded = true;
          break;
        }
      }
      if (crowded) {
        ticksEl.querySelectorAll('.ll-tick-lbl[data-core="0"]').forEach(el => el.remove());
        const first = ticksEl.querySelector(".ll-tick-lbl.is-start");
        if (first && first.textContent !== "0%") first.textContent = "0%";
      }
    }

    function activeRate() {
      const parsed = parseRateInput(st.pctRaw);
      if (parsed.ok) {
        st.lastValidPctRaw = st.pctRaw;
        return { valid: true, err: "", rate: parsed };
      }
      const fallback = parseRateInput(st.lastValidPctRaw);
      return {
        valid: false,
        err: parsed.err,
        rate: fallback.ok ? fallback : parseRateInput("95")
      };
    }

    function renderYardCardHtml(opts) {
      const { key, title, side, caseNum, isAuto, signed, val, loss, net, maxScale, picked, isWin, isTie, rateLabel } = opts;
      let tagText = "";
      let tagCls = "ll-yard-tag";
      let badgeTone = "paper";
      if (!signed) {
        if (picked) {
          tagText = "已选这方赢 · 待签字";
          tagCls += " is-win";
          badgeTone = "go";
        } else {
          tagText = side.cars === 0 ? "2 位均空" : `在位 ${side.cars} / 2 辆`;
        }
      } else if (isWin) {
        tagText = `${rateLabel} 下净增更高`;
        tagCls += " is-win";
        badgeTone = "go";
      } else if (isTie) {
        tagText = "当前估值严格打平";
        tagCls += " is-tie";
        badgeTone = "wait";
      } else {
        tagText = side.cars === 0 ? "无未售车（估值不变）" : `在位 ${side.cars} 辆`;
      }

      const svgHtml = renderYardSvg({
        label: title,
        side,
        caseNum,
        isAuto,
        signed,
        val,
        loss,
        net,
        highlight: picked || isWin,
        badgeTone
      });

      const bayDesc = side.cars === 0
        ? "1、2 号车位均空"
        : side.cars === 1
          ? "1 辆在库 · 1 个空位"
          : "1、2 号车位满位";

      let splitHtml = "";
      if (signed) {
        const cashPct = Math.max(0, (side.cash / maxScale) * 100);
        const valPct = Math.max(0, (val / maxScale) * 100);
        const lossPct = Math.max(0, (loss / maxScale) * 100);
        const netCls = net > 0 ? "pos" : net < 0 ? "neg" : "";
        splitHtml = `
          <div class="ll-yard-split">
            <div class="ll-split-bar" aria-hidden="true">
              ${cashPct > 0 ? `<span class="ll-seg is-cash" style="width:${cashPct.toFixed(3)}%"></span>` : ""}
              ${valPct > 0 ? `<span class="ll-seg is-val" style="width:${valPct.toFixed(3)}%"></span>` : ""}
              ${lossPct > 0 ? `<span class="ll-seg is-loss" style="width:${lossPct.toFixed(3)}%"></span>` : ""}
            </div>
            <div class="ll-split-lines">
              <span>车位折算估值：<b>${fmtInt(val)} 元</b></span>
              <span>退出折损：<b class="${loss > 0 ? "neg" : ""}">${fmtInt(loss)} 元</b></span>
            </div>
            <div class="ll-split-net">
              <span>期末总值 ${fmtInt(side.cash + val)} − 期初 ${fmtInt(START_CASH)}</span>
              <strong class="${netCls}">${fmtSignedWhole(net)} 元</strong>
            </div>
          </div>
        `;
      }

      const cardCls = [
        "ll-yard",
        !signed ? "is-selectable" : "",
        picked ? "is-picked" : "",
        isWin ? "is-win" : ""
      ].filter(Boolean).join(" ");

      const interactiveAttrs = !signed
        ? ` data-ll-pick-yard="${key}" role="button" tabindex="0" aria-pressed="${picked}" aria-label="点选展场：押${esc(title)}期末净增更高"`
        : "";

      return `
        <article class="${cardCls}"${interactiveAttrs}>
          <div class="ll-yard-head">
            <strong>${esc(title)}</strong>
            <span class="${tagCls}">${esc(tagText)}</span>
          </div>
          ${svgHtml}
          <div class="ll-yard-facts">
            <div class="ll-yf-item">
              <span>期末账上现金（固定）</span>
              <b>${fmtInt(side.cash)} 元</b>
              <small>${signed ? `已扣买修与 ${fmtInt(side.hold)} 元持有费` : "180 天买修与持有已结清"}</small>
            </div>
            <div class="ll-yf-item">
              <span>未售车原买价（${side.cars} 辆）</span>
              <b>${fmtInt(side.cost)} 元</b>
              <small>${bayDesc}</small>
            </div>
          </div>
          ${splitHtml}
        </article>
      `;
    }

    // 签前界面：严格只给 L109 客观现金与未售车原买价，零估值剧透
    function renderUnsigned() {
      const b = anchorCase.base;
      const a = anchorCase.auto;
      const pickAuto = st.pick === "auto";
      const pickOpp = st.pick === "opp";

      return `
        ${renderHeaderHtml()}
        <p class="ll-lead">
          第 <b>${esc(anchorCase.id)}</b> 局共经营 <b>${DAYS} 天</b>，两边期初都是 <b>${fmtInt(START_CASH)} 元</b>，面对同一批合成来车与买方报价。模型分别看每辆车的历史报价，给全场统一选降价档；收盘时固定慢降卖空了车留住现金，模型留着两台未售车。
          <span class="ll-lead-sub">先不预设未售车按原买价打几折退出——只看下面两座展场的期末现金与未售原买价，你判断谁赢？</span>
        </p>

        <div class="ll-yards" aria-label="${esc(anchorCase.id)} 两座展场第 180 天收盘盘点">
          ${renderYardCardHtml({
            key: "opp",
            title: "固定慢降（每 14 天降 2,000 元）",
            side: b,
            caseNum: anchorCase.num,
            isAuto: false,
            signed: false,
            picked: pickOpp
          })}
          ${renderYardCardHtml({
            key: "auto",
            title: "历史报价模型（逐车看历史报价，全场统一选档）",
            side: a,
            caseNum: anchorCase.num,
            isAuto: true,
            signed: false,
            picked: pickAuto
          })}
        </div>

        <div class="ll-sign-panel">
          <fieldset>
            <legend>签前判断（${esc(anchorCase.id)} · 签前不预选）：面对这两份现金与未售原买价，你认为哪一方赢？</legend>
            <div class="ll-sign-opts">
              <label class="ll-radio-card${pickAuto ? " is-on" : ""}">
                <input type="radio" name="ll-pre-pick" value="auto" data-ll-radio="auto"${pickAuto ? " checked" : ""}>
                <span>
                  <b>历史报价模型赢</b>
                  <small>期末现金 ${fmtInt(a.cash)} 元，另留 ${a.cars} 辆未售车（原买价合计 ${fmtInt(a.cost)} 元）</small>
                </span>
              </label>
              <label class="ll-radio-card${pickOpp ? " is-on" : ""}">
                <input type="radio" name="ll-pre-pick" value="opp" data-ll-radio="opp"${pickOpp ? " checked" : ""}>
                <span>
                  <b>固定慢降赢</b>
                  <small>期末现金 ${fmtInt(b.cash)} 元，场内无未售车（原买价 0 元）</small>
                </span>
              </label>
            </div>
          </fieldset>
          ${st.signErr ? `<p class="ll-alert" id="ll-sign-err" role="alert" tabindex="-1">${esc(st.signErr)}</p>` : ""}
          <div class="ll-sign-actions">
            <button type="button" class="ll-primary-btn" data-ll-sign>签下判断，揭晓退出估值变化</button>
            <span class="ll-hint">点上方任一座展场或单选卡均可选择；签后可拖动退出估值、核验打平点并查 100 局。</span>
          </div>
        </div>
      `;
    }

    // 签后稳定外壳：保持滑块与精确百分比输入框 DOM 恒定，输入与拖动绝不丢焦点
    function renderSignedShell() {
      return `
        ${renderHeaderHtml()}
        <div data-ll-signed-shell>
          <div data-ll-receipt></div>
          <div data-ll-case-banner></div>
          <div data-ll-yards-area></div>

          <section class="ll-controls" aria-label="未售车退出估值与对照策略控制台">
            <div class="ll-ctrl-top">
              <div class="ll-rate-readout" data-ll-rate-readout></div>
              <div class="ll-vs-group" role="group" aria-label="切换对照策略">
                <button type="button" class="ll-vs-btn" data-ll-vs="base" aria-pressed="false">对照固定慢降（14天）</button>
                <button type="button" class="ll-vs-btn" data-ll-vs="book" aria-pressed="false">对照固定快降（7天）</button>
              </div>
            </div>

            <div class="ll-ruler-grid">
              <div class="ll-slider-col" data-ll-slider-col>
                <div class="ll-be-band" data-ll-be-band aria-hidden="true" hidden></div>
                <div class="ll-range-wrap">
                  <button type="button" class="ll-step-btn" data-ll-step="-1" aria-label="退出估值减 1 个百分点">−1</button>
                  <input type="range" min="0" max="100" step="1" class="ll-range" data-ll-range aria-label="拖动或用方向键调整未售车退出估值百分数">
                  <button type="button" class="ll-step-btn" data-ll-step="1" aria-label="退出估值加 1 个百分点">+1</button>
                </div>
                <div class="ll-ticks-track" data-ll-ticks aria-hidden="true"></div>
              </div>

              <div class="ll-exact-col">
                <label for="ll-exact-rate">精确输入查打平点</label>
                <div class="ll-exact-box">
                  <input id="ll-exact-rate" type="text" inputmode="decimal" autocomplete="off" class="ll-exact-input" data-ll-exact aria-invalid="false">
                  <span class="ll-exact-unit">%</span>
                </div>
              </div>
            </div>

            <div class="ll-alert" data-ll-rate-err role="alert" hidden style="margin-top:10px;margin-bottom:0"></div>
            <div class="ll-presets" data-ll-presets role="group" aria-label="常用估值档位与本局打平点"></div>
            <p class="ll-be-note" data-ll-be-note></p>
          </section>

          <div data-ll-detail-area></div>
          <div data-ll-hundred-area></div>
        </div>
      `;
    }

    function updateSignedInPlace(syncInputs) {
      const cur = cases.find(c => c.id === st.caseId) || anchorCase;
      const curIdx = cases.indexOf(cur);
      const { valid, err, rate } = activeRate();
      const oppKey = st.vs;
      const oppFull = oppKey === "base" ? "固定慢降（14 天档）" : "固定快降（7 天档）";
      const oppShort = oppKey === "base" ? "固定慢降" : "固定快降";
      const ev = evaluateCase(cur, oppKey, rate);
      const anchorEvBase95 = evaluateCase(anchorCase, "base", parseRateInput("95"));
      const anchorEvBase75 = evaluateCase(anchorCase, "base", parseRateInput("75"));

      // 1. 签后回执与改判 / 重来
      const receiptEl = wrap.querySelector("[data-ll-receipt]");
      if (receiptEl) {
        const pickedLabel = st.pick === "auto" ? "历史报价模型赢" : "固定慢降赢";
        const otherLabel = st.pick === "auto" ? "固定慢降赢" : "历史报价模型赢";
        const anchorBe = anchorEvBase95.breakEven;
        const judgeLine = st.pick === "auto"
          ? `在 ${anchorCase.id} 对固定慢降时，按书中普通估值 95% 模型确实赢（多 ${fmtInt(anchorEvBase95.diff)} 元）；但同一批交易与现金不变，改按急售 75% 估值后模型变成少 ${fmtInt(Math.abs(anchorEvBase75.diff))} 元（${fmtSignedWhole(anchorEvBase75.diff)} 元），两者在买价的 ${anchorBe.fracStr}%（约 ${anchorBe.approx2}%）打平。`
          : `在 ${anchorCase.id} 对固定慢降时，若按急售 75% 估值确实是固定慢降赢（模型相对慢降 ${fmtSignedWhole(anchorEvBase75.diff)} 元）；但按书中普通估值 95% 模型反而多 ${fmtInt(anchorEvBase95.diff)} 元，两者分界线就在买价的 ${anchorBe.fracStr}%（约 ${anchorBe.approx2}%）。`;
        receiptEl.innerHTML = `
          <div class="ll-signed-receipt" role="status">
            <div class="ll-receipt-copy">
              <strong>你签的初判（${esc(anchorCase.id)}）：${esc(pickedLabel)}</strong>
              <p>${esc(judgeLine)}</p>
            </div>
            <div class="ll-receipt-actions">
              <button type="button" class="ll-secondary-btn" data-ll-flip-pick>改判「${esc(otherLabel)}」</button>
              <button type="button" class="ll-secondary-btn" data-ll-resign>重来（回签前）</button>
            </div>
          </div>
        `;
      }

      // 2. 当前局导航条
      const bannerEl = wrap.querySelector("[data-ll-case-banner]");
      if (bannerEl) {
        const isAnchor = cur.id === anchorCase.id;
        bannerEl.innerHTML = `
          <div class="ll-case-banner">
            <div class="ll-case-title">
              <span>当前拆账局</span>
              <strong>${esc(cur.id)}</strong>
              <span>固定同一批交易与期末现金 · 仅改未售车退出估值（期初 ${fmtInt(START_CASH)} 元）</span>
            </div>
            <div class="ll-case-nav">
              <button type="button" class="ll-secondary-btn" data-ll-nav="-1"${curIdx <= 0 ? " disabled" : ""} aria-label="上一局">‹ 上一局</button>
              <button type="button" class="ll-secondary-btn" data-ll-nav="1"${curIdx >= cases.length - 1 ? " disabled" : ""} aria-label="下一局">下一局 ›</button>
              ${!isAnchor ? `<button type="button" class="ll-secondary-btn" data-ll-goto="${esc(anchorCase.id)}">回到 ${esc(anchorCase.id)}</button>` : ""}
            </div>
          </div>
        `;
      }

      // 3. 双展场微缩图与实体车位/现金拆解
      const yardsEl = wrap.querySelector("[data-ll-yards-area]");
      if (yardsEl) {
        const maxScale = Math.max(START_CASH, ev.b.cash + ev.b.cost, ev.a.cash + ev.a.cost, 1);
        yardsEl.innerHTML = `
          <div class="ll-yards" aria-label="${esc(cur.id)} 在 ${esc(rate.shortLabel)} 退出估值下的双展场拆解">
            ${renderYardCardHtml({
              key: "opp",
              title: oppFull,
              side: ev.b,
              caseNum: cur.num,
              isAuto: false,
              signed: true,
              val: ev.valB,
              loss: ev.lossB,
              net: ev.netB,
              maxScale,
              picked: false,
              isWin: ev.cmp < 0,
              isTie: ev.cmp === 0,
              rateLabel: rate.shortLabel
            })}
            ${renderYardCardHtml({
              key: "auto",
              title: "历史报价模型",
              side: ev.a,
              caseNum: cur.num,
              isAuto: true,
              signed: true,
              val: ev.valA,
              loss: ev.lossA,
              net: ev.netA,
              maxScale,
              picked: false,
              isWin: ev.cmp > 0,
              isTie: ev.cmp === 0,
              rateLabel: rate.shortLabel
            })}
          </div>
          <div class="ll-split-legend" aria-hidden="true">
            <span class="ll-leg"><i class="ll-sw is-cash"></i>深灰段：期末现金（不随估值变）</span>
            <span class="ll-leg"><i class="ll-sw is-val"></i>青绿段：未售车按 ${esc(rate.shortLabel)} 折算估值</span>
            <span class="ll-leg"><i class="ll-sw is-loss"></i>橘红斜纹：未售车退出折损（原买价 − 车估）</span>
          </div>
        `;
      }

      // 4. 控制台状态就地同步（不重建输入框）
      const readoutEl = wrap.querySelector("[data-ll-rate-readout]");
      if (readoutEl) {
        readoutEl.innerHTML = `未售车退出估值：原买价的 <strong>${esc(rate.pctLabel)}</strong>`;
      }
      for (const btn of wrap.querySelectorAll("[data-ll-vs]")) {
        const on = btn.dataset.llVs === st.vs;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }

      syncRulerLayout(ev.breakEven);

      const rng = wrap.querySelector("[data-ll-range]");
      const stepMinus = wrap.querySelector('[data-ll-step="-1"]');
      const stepPlus = wrap.querySelector('[data-ll-step="1"]');
      const sliderVal = Math.max(0, Math.min(100, Math.round(rate.pctFloat)));
      if (rng && rng.value !== String(sliderVal)) {
        rng.value = String(sliderVal);
      }
      if (rng) rng.setAttribute("aria-valuetext", `原买价的 ${rate.pctLabel}`);
      if (stepMinus) stepMinus.disabled = rate.pctFloat <= 0;
      if (stepPlus) stepPlus.disabled = rate.pctFloat >= 100;

      const exactInp = wrap.querySelector("[data-ll-exact]");
      if (exactInp) {
        if (syncInputs && exactInp.value !== st.pctRaw) {
          exactInp.value = st.pctRaw;
        }
        exactInp.setAttribute("aria-invalid", String(!valid));
      }

      const errEl = wrap.querySelector("[data-ll-rate-err]");
      if (errEl) {
        if (!valid) {
          errEl.hidden = false;
          errEl.textContent = `${err} 当前画面暂保持上一次有效估值（${rate.pctLabel}），已保留你的输入供直接修改。`;
        } else {
          errEl.hidden = true;
          errEl.textContent = "";
        }
      }

      // 动态快捷估值按钮（含 95%、75% 与本局打平点核验）
      const presetsEl = wrap.querySelector("[data-ll-presets]");
      if (presetsEl) {
        const be = ev.breakEven;
        const presetItems = [
          { val: "95", label: "普通估值 95%" },
          { val: "75", label: "急售估值 75%" }
        ];
        if (be && be.inRange) {
          if (be.exactDec2 !== null) {
            presetItems.push({ val: be.exactDec2, label: `打平点 ${be.exactDec2}%（严格 0 元）` });
          } else {
            presetItems.push({ val: be.approx2, label: `检查约 ${be.approx2}%` });
            presetItems.push({ val: be.fracStr, label: `精确打平 ${be.fracStr}%` });
          }
        }
        presetItems.push({ val: "80", label: "到期线 80%" });
        presetItems.push({ val: "100", label: "原买价 100%" });
        presetsEl.innerHTML = presetItems.map(p => {
          const on = valid && st.pctRaw.trim() === p.val;
          return `<button type="button" class="ll-preset-btn${on ? " is-on" : ""}" data-ll-preset="${esc(p.val)}" aria-pressed="${on}">${esc(p.label)}</button>`;
        }).join("");
      }

      const beNote = wrap.querySelector("[data-ll-be-note]");
      if (beNote) {
        const be = ev.breakEven;
        if (!be.exists) {
          beNote.innerHTML = be.sameCashTie
            ? `<b>打平检查：</b>本局两方未售原买价同为 <b>${fmtInt(ev.a.cost)} 元</b>，期末现金也同为 <b>${fmtInt(ev.a.cash)} 元</b>，在任意退出估值（0%–100%）下恒为 <b>0 元严格打平</b>。`
            : `<b>打平检查：</b>本局两方未售原买价同为 <b>${fmtInt(ev.a.cost)} 元</b>，换任何退出估值都会两边同减同增，相对差额恒为 <b>${fmtSignedWhole(be.fixedGap)} 元</b>，无打平交点。`;
        } else if (be.inRange) {
          const whoMore = be.moreUnsold === "auto" ? "模型未售原买价更高" : `${oppShort}未售原买价更高`;
          const exactPart = be.exactDec2 !== null
            ? `精确打平点为 <b>${be.exactDec2}%</b>`
            : `精确打平点为 <b>${be.fracStr}%</b>（约 <b>${be.approx2}%</b>；填 ${be.approx2}% 时，模型和对照仍相差 ${Math.abs(evaluateCase(cur, oppKey, parseRateInput(be.approx2)).diff).toFixed(2)} 元）`;
          beNote.innerHTML = `<b>打平检查：</b>${whoMore}（差 ${fmtInt(Math.abs(ev.a.cost - ev.b.cost))} 元），退出估值每少 1 个百分点，模型相对${oppShort}就${be.moreUnsold === "auto" ? "少" : "多"} <b>${fmtInt(be.perPct)} 元</b>；${exactPart}。`;
        } else {
          beNote.innerHTML = `<b>打平检查：</b>代数交点为 <b>${be.approx2}%</b>，超出 0%–100% 合理退出估值范围，因此在 0%–100% 全区间内胜负不发生翻转。`;
        }
      }

      // 5. 核心结论条、三列整元拆账表与单局经营原因
      const detailEl = wrap.querySelector("[data-ll-detail-area]");
      if (detailEl) {
        const disp = formatDiffDisplay(ev, oppShort);
        const stripCls = ev.cmp > 0 ? "ll-verdict-strip" : ev.cmp < 0 ? "ll-verdict-strip is-loss" : "ll-verdict-strip is-tie";
        const winnerTitle = ev.cmp > 0
          ? `${cur.id} · 按 ${rate.shortLabel} 估值：历史报价模型占优`
          : ev.cmp < 0
            ? `${cur.id} · 按 ${rate.shortLabel} 估值：${oppShort}占优`
            : `${cur.id} · 按 ${rate.shortLabel} 估值：两方严格打平`;

        const subFormula = ev.hasSubYuan && !ev.nearZeroNonTie
          ? `（整元显示 ${fmtSignedWhole(ev.diff)} 元，差额 ${fmtSignedGap(ev.diff)} 元，胜负按取整前的差额判定）`
          : "（金额按整元显示，胜负按取整前的差额判定）";

        const lossSwingA = ev.a.net - ev.a.urgent;
        const lossSwingB = ev.b.net - ev.b.urgent;
        const urgentCheckTxt = (ev.a.urgentVerified && ev.b.urgentVerified)
          ? `按 75% 估算，${oppShort}净增 ${fmtSignedWhole(ev.b.urgent)} 元，模型净增 ${fmtSignedWhole(ev.a.urgent)} 元`
          : "已按原买价 × 75% 复算";

        // 单局具体经营原因（严格基于当期已发生的现金、未售买款、持有车日、空位日、到期强制退出，不用未来数据做事前承诺）
        let whyLines = [];
        const cashDiff = ev.a.cash - ev.b.cash;
        const costDiff = ev.a.cost - ev.b.cost;
        if (costDiff === 0 && cashDiff === 0) {
          whyLines.push(`两方期末留存未售原买价相同（${fmtInt(ev.a.cost)} 元），账上现金也相同（${fmtInt(ev.a.cash)} 元），说明 180 天内调档没有拉开净现金与库存差。`);
        } else {
          if (cashDiff > 0) {
            whyLines.push(`现金端：模型期末现金多 ${fmtInt(cashDiff)} 元（${fmtInt(ev.a.cash)} 对 ${fmtInt(ev.b.cash)} 元）。`);
          } else if (cashDiff < 0) {
            whyLines.push(`现金端：模型期末现金少 ${fmtInt(-cashDiff)} 元（${fmtInt(ev.a.cash)} 对 ${fmtInt(ev.b.cash)} 元）。`);
          }
          if (costDiff > 0) {
            whyLines.push(`库存端：模型期末多留 ${fmtInt(costDiff)} 元原买价的未售车（模型 ${ev.a.cars} 辆 ${fmtInt(ev.a.cost)} 元，${oppShort} ${ev.b.cars} 辆 ${fmtInt(ev.b.cost)} 元），从 95% 改按 75% 估值时模型要多承担 ${fmtInt(lossSwingA - lossSwingB)} 元折损。`);
          } else if (costDiff < 0) {
            whyLines.push(`库存端：${oppShort}期末反而多压了 ${fmtInt(-costDiff)} 元原买价的未售车（${oppShort} ${ev.b.cars} 辆 ${fmtInt(ev.b.cost)} 元，模型 ${ev.a.cars} 辆 ${fmtInt(ev.a.cost)} 元），改按 75% 急售估值时${oppShort}折损更大。`);
          }
        }
        whyLines.push(
          `过程记录：180 天内${oppShort}累计在库 ${ev.b.carDays} 车日（持有费 ${fmtInt(ev.b.hold)} 元）、空位 ${ev.b.vacant} 车位日、满 60 天八折到期退出 ${ev.b.forced} 辆；模型累计在库 ${ev.a.carDays} 车日（持有费 ${fmtInt(ev.a.hold)} 元）、空位 ${ev.a.vacant} 车位日、满 60 天到期退出 ${ev.a.forced} 辆。`
        );

        detailEl.innerHTML = `
          <div class="${stripCls}" aria-live="polite">
            <span class="ll-verdict-main">${esc(winnerTitle)}</span>
            <strong class="ll-verdict-num ${disp.cls}">模型相对${esc(oppShort)}：${esc(disp.main)}</strong>
            <p class="ll-verdict-sub">
              固定期末现金与 180 天成交记录不变：95% 普通估值相对${esc(oppShort)} <b class="${ev.diff95 > 0 ? "pos" : ev.diff95 < 0 ? "neg" : ""}">${fmtSignedWhole(ev.diff95)} 元</b>，75% 急售估值 <b class="${ev.diff75 > 0 ? "pos" : ev.diff75 < 0 ? "neg" : ""}">${fmtSignedWhole(ev.diff75)} 元</b>（模型自身 95% 与 75% 相差 <b>${fmtInt(lossSwingA)} 元</b>）。${esc(subFormula)}
            </p>
          </div>

          <div class="ll-sheet-wrap">
            <table class="ll-sheet" aria-label="${esc(cur.id)} 三列整元拆账表，单位为元">
              <thead>
                <tr>
                  <th scope="col">${esc(cur.id)} 核算项（单位：元）</th>
                  <th scope="col">${esc(oppShort)} ／ <span class="ll-nowrap">模型</span></th>
                  <th scope="col">模型相对${esc(oppShort)}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">期末现金（固定）</th>
                  <td>${fmtInt(ev.b.cash)} ／ <b>${fmtInt(ev.a.cash)}</b></td>
                  <td class="${cashDiff > 0 ? "pos" : cashDiff < 0 ? "neg" : ""}">${fmtSignedWhole(cashDiff)}</td>
                </tr>
                <tr>
                  <th scope="row">未售车原买价</th>
                  <td>${fmtInt(ev.b.cost)}（${ev.b.cars}辆） ／ <b>${fmtInt(ev.a.cost)}</b>（${ev.a.cars}辆）</td>
                  <td>${fmtSignedWhole(costDiff)}</td>
                </tr>
                <tr>
                  <th scope="row">按 ${esc(rate.shortLabel)} 退出估值</th>
                  <td>${fmtInt(ev.valB)} ／ <b>${fmtInt(ev.valA)}</b></td>
                  <td class="${ev.valA - ev.valB > 0 ? "pos" : ev.valA - ev.valB < 0 ? "neg" : ""}">${fmtSignedWhole(ev.valA - ev.valB)}</td>
                </tr>
                <tr class="is-emph">
                  <th scope="row">当前估值期末净增（减 155,000）</th>
                  <td>${fmtSignedWhole(ev.netB)} ／ <b>${fmtSignedWhole(ev.netA)}</b></td>
                  <td class="${disp.cls}">${esc(disp.short)}</td>
                </tr>
                <tr class="is-sub">
                  <th scope="row">按 95% 估值的净增</th>
                  <td>${fmtSignedWhole(ev.b.net)} ／ ${fmtSignedWhole(ev.a.net)}</td>
                  <td class="${ev.diff95 > 0 ? "pos" : ev.diff95 < 0 ? "neg" : ""}">${fmtSignedWhole(ev.diff95)}</td>
                </tr>
                <tr class="is-sub">
                  <th scope="row">按 75% 估值的净增</th>
                  <td>${fmtSignedWhole(ev.b.urgent)} ／ ${fmtSignedWhole(ev.a.urgent)}</td>
                  <td class="${ev.diff75 > 0 ? "pos" : ev.diff75 < 0 ? "neg" : ""}">${fmtSignedWhole(ev.diff75)}</td>
                </tr>
                <tr class="is-sub">
                  <th scope="row">95% 与 75% 估值相差（20 个百分点）</th>
                  <td>${fmtInt(lossSwingB)} ／ <b>${fmtInt(lossSwingA)}</b></td>
                  <td>差额移动 ${fmtSignedWhole(ev.swing95to75)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="ll-why-box">
            <strong>${esc(cur.id)} 这笔差额从哪来（${esc(urgentCheckTxt)}）：</strong>
            ${whyLines.map(esc).join(" ")}
          </div>
        `;
      }

      // 6. 100 局（L101–L200）相对胜平负、反转案例与单局查账
      const hundredEl = wrap.querySelector("[data-ll-hundred-area]");
      if (hundredEl) {
        const sum = summarizeHundred(cases, oppKey, rate);
        const total = sum.total;
        const wtlRowHtml = (title, sub, s) => `
          <div class="ll-wtl-row">
            <div class="ll-wtl-label">${esc(title)}<small>${esc(sub)}</small></div>
            <div class="ll-wtl-bar" role="img" aria-label="${esc(title)}：模型赢 ${s.w} 局，平 ${s.t} 局，输 ${s.l} 局">
              ${s.w ? `<span class="ll-w-seg" style="width:${((s.w / total) * 100).toFixed(2)}%"></span>` : ""}
              ${s.t ? `<span class="ll-t-seg" style="width:${((s.t / total) * 100).toFixed(2)}%"></span>` : ""}
              ${s.l ? `<span class="ll-l-seg" style="width:${((s.l / total) * 100).toFixed(2)}%"></span>` : ""}
            </div>
            <div class="ll-wtl-nums">
              <b><span class="pos">${s.w} 胜</span> / ${s.t} 平 / <span class="neg">${s.l} 负</span></b>
              <small>局均 ${fmtSignedExact2(s.mean)} 元</small>
            </div>
          </div>
        `;

        const winToLoss = sum.flips.filter(f => f.ev.diff95 > 0 && f.ev.diff75 < 0).length;
        const lossToWin = sum.flips.filter(f => f.ev.diff95 < 0 && f.ev.diff75 > 0).length;
        const flipNote = sum.flips.length
          ? `${winToLoss} 局由赢转输，${lossToWin} 局由输转赢。点局号查账。`
          : "当前对照下无 95%→75% 胜负翻转局";

        const flipCards = sum.flips.map(({ c, ev: fev }) => {
          const isCur = c.id === cur.id;
          const dirTxt = fev.diff95 > 0 ? "95% 模型赢 → 75% 翻输" : "95% 模型输 → 75% 翻赢";
          const beTxt = fev.breakEven && fev.breakEven.exists ? `打平约 ${fev.breakEven.approx2}%` : "";
          return `
            <button type="button" class="ll-flip-btn${isCur ? " is-cur" : ""}" data-ll-goto="${esc(c.id)}" aria-pressed="${isCur}">
              <span>
                <b class="ll-flip-id">${esc(c.id)}</b>
                <span class="ll-flip-dir"><span class="ll-nowrap">${esc(dirTxt)}</span>${beTxt ? ` · <span class="ll-nowrap">${esc(beTxt)}</span>` : ""}</span>
              </span>
              <span class="ll-flip-deltas">
                <b class="${fev.diff95 > 0 ? "pos" : "neg"}">${fmtSignedWhole(fev.diff95)}</b> →
                <b class="${fev.diff75 > 0 ? "pos" : "neg"}">${fmtSignedWhole(fev.diff75)} 元</b>
              </span>
            </button>
          `;
        }).join("");

        const filterCounts = {
          all: sum.items.length,
          flip: sum.flips.length,
          win: sum.sCur.w,
          tie: sum.sCur.t,
          loss: sum.sCur.l
        };
        const matchesFilter = (item) => {
          if (st.filter === "flip") return item.ev.flipped95to75;
          if (st.filter === "win") return item.ev.cmp > 0;
          if (st.filter === "tie") return item.ev.cmp === 0;
          if (st.filter === "loss") return item.ev.cmp < 0;
          return true;
        };
        const matchedCount = sum.items.filter(matchesFilter).length;

        const cellsHtml = sum.items.map((item) => {
          const { c, ev: cev } = item;
          const isCur = c.id === cur.id;
          const hit = matchesFilter(item);
          const stateCls = cev.cmp > 0 ? "is-win" : cev.cmp < 0 ? "is-loss" : "is-tie";
          const tag = cev.cmp > 0 ? "赢" : cev.cmp < 0 ? "输" : "平";
          const aria = `${c.id}，按 ${rate.shortLabel} 模型相对${oppShort}${tag}（${fmtSignedWhole(cev.diff)} 元）${cev.flipped95to75 ? "，95% 与 75% 胜负翻转局" : ""}`;
          return `<button type="button" class="ll-cell ${stateCls}${cev.flipped95to75 ? " is-flip" : ""}${!hit ? " is-dim" : ""}${isCur ? " is-cur" : ""}" data-ll-cell="${esc(c.id)}" aria-pressed="${isCur}" aria-label="${esc(aria)}">
            <span>${c.num}</span>
            <small>${cev.flipped95to75 ? "翻" : tag}</small>
          </button>`;
        }).join("");

        hundredEl.innerHTML = `
          <section class="ll-hundred" aria-label="100 局相对胜平负与反转案例核查">
            <div class="ll-hundred-head">
              <h2>并列 ${total} 局：相对${esc(oppShort)}的胜平负与反转案例</h2>
              <span class="ll-hundred-meta">L101–L200 · 每一局都按相同交易记录重新估价</span>
            </div>

            <div class="ll-wtl-rows">
              ${wtlRowHtml("普通估值（95%）", "原买价 × 95%", sum.s95)}
              ${wtlRowHtml(`当前估值（${rate.shortLabel}）`, "随上方滑尺与输入实时重算", sum.sCur)}
              ${wtlRowHtml("急售估值（75%）", "按原买价的四分之三估算", sum.s75)}
            </div>

            <div class="ll-flips-box">
              <div class="ll-flips-head">
                <strong>95% 改 75% 胜负翻转案例（对${esc(oppShort)}：${sum.flips.length} 局）</strong>
                <span>${esc(flipNote)}</span>
              </div>
              ${flipCards ? `<div class="ll-flip-list">${flipCards}</div>` : ""}
            </div>

            <div class="ll-finder-bar">
              <div class="ll-filters" role="group" aria-label="按结果高亮 100 局图谱">
                ${[
                  ["all", `全部（${filterCounts.all}）`],
                  ["flip", `95%↔75% 翻转（${filterCounts.flip}）`],
                  ["win", `当前赢（${filterCounts.win}）`],
                  ["tie", `当前平（${filterCounts.tie}）`],
                  ["loss", `当前输（${filterCounts.loss}）`]
                ].map(([k, lbl]) => `<button type="button" class="ll-filter-btn${st.filter === k ? " is-on" : ""}" data-ll-filter="${k}" aria-pressed="${st.filter === k}">${esc(lbl)}</button>`).join("")}
              </div>
              <label class="ll-select-wrap">
                <span>查一局</span>
                <select class="ll-case-select" data-ll-select aria-label="选择 L101 至 L200 任一局查账">
                  ${cases.map(c => `<option value="${esc(c.id)}"${c.id === cur.id ? " selected" : ""}>${esc(c.id)}${(c.auto.net - c[oppKey].net) * (c.auto.urgent - c[oppKey].urgent) < 0 ? "（翻转）" : ""}</option>`).join("")}
                </select>
              </label>
            </div>

            ${matchedCount === 0 ? `<p class="ll-matrix-empty">当前筛选条件下为 0 局（例如对固定慢降无严格平局）；切换到「固定快降」或改到某局打平点即可核对平局。</p>` : ""}

            <div class="ll-matrix" role="group" aria-label="点选 L101 至 L200 任一局查看展场与账单（细红内框表示 95% 与 75% 翻转局）">
              ${cellsHtml}
            </div>

            <p class="ll-footnote">
              注：L101–L200 为与原书同机制生成的 100 条独立 180 天合成路径（来车到达率 15%，期初均为 155,000 元，每车每日持有费 45 元，未计模型维护费）。历史报价模型每天分别看每辆在售车的历史报价达标率，给全场统一选快降或慢降档；同一局内三种策略面对相同外生来车与买方上限序列，改变退出估值仅重估第 180 天日末在库车，不改动既成交易与现金，亦不能据此外推真实二手车门店收益。
            </p>
          </section>
        `;
      }
    }

    function render(focusSelector) {
      if (!st.signed) {
        if (rulerRo) {
          rulerRo.disconnect();
          rulerRo = null;
        }
        wrap.innerHTML = renderUnsigned();
      } else {
        if (!wrap.querySelector("[data-ll-signed-shell]")) {
          wrap.innerHTML = renderSignedShell();
          if (typeof ResizeObserver !== "undefined") {
            if (rulerRo) rulerRo.disconnect();
            const scol = wrap.querySelector("[data-ll-slider-col]");
            if (scol) {
              rulerRo = new ResizeObserver(() => {
                if (!wrap.isConnected) {
                  rulerRo.disconnect();
                  rulerRo = null;
                  return;
                }
                syncRulerLayout();
              });
              rulerRo.observe(scol);
            }
          }
        }
        updateSignedInPlace(true);
      }
      if (focusSelector) {
        const el = wrap.querySelector(focusSelector);
        if (el) el.focus({ preventScroll: true });
      }
    }

    function selectCase(nextId, focusSelector) {
      if (!cases.some(c => c.id === nextId)) return;
      st.caseId = nextId;
      updateSignedInPlace(true);
      if (focusSelector) {
        wrap.querySelector(focusSelector)?.focus({ preventScroll: true });
      }
    }

    // 事件委托严格挂在组件内部容器 wrap 上，不污染 document/window 或阅读器全局
    wrap.addEventListener("compositionstart", (e) => {
      if (e.target.closest("[data-ll-exact]")) composing = true;
    });

    wrap.addEventListener("compositionend", (e) => {
      const inp = e.target.closest("[data-ll-exact]");
      composing = false;
      if (inp) {
        st.pctRaw = inp.value;
        updateSignedInPlace(false);
      }
    });

    wrap.addEventListener("input", (e) => {
      const rng = e.target.closest("[data-ll-range]");
      if (rng) {
        st.pctRaw = rng.value;
        updateSignedInPlace(true);
        return;
      }
      const inp = e.target.closest("[data-ll-exact]");
      if (inp) {
        if (composing || e.isComposing) return;
        st.pctRaw = inp.value;
        updateSignedInPlace(false);
      }
    });

    wrap.addEventListener("change", (e) => {
      const radio = e.target.closest("[data-ll-radio]");
      if (radio) {
        st.pick = radio.dataset.llRadio;
        st.signErr = "";
        render(`[data-ll-radio="${st.pick}"]`);
        return;
      }
      const sel = e.target.closest("[data-ll-select]");
      if (sel) {
        selectCase(sel.value, "[data-ll-select]");
      }
    });

    wrap.addEventListener("keydown", (e) => {
      // 中文输入法组词回车绝不误触发提交或切焦
      if (e.target.closest("[data-ll-exact]")) {
        if (e.key === "Enter") {
          e.preventDefault();
          if (composing || e.isComposing || e.keyCode === 229 || e.repeat) return;
          st.pctRaw = e.target.value;
          updateSignedInPlace(false);
        }
        return;
      }
      const yardPick = e.target.closest("[data-ll-pick-yard]");
      if (yardPick && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        st.pick = yardPick.dataset.llPickYard;
        st.signErr = "";
        render(`[data-ll-pick-yard="${st.pick}"]`);
        return;
      }
      const cell = e.target.closest("[data-ll-cell]");
      if (cell && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
        const idx = cases.findIndex(c => c.id === cell.dataset.llCell);
        if (idx < 0) return;
        let next = idx;
        if (e.key === "ArrowLeft") next = Math.max(0, idx - 1);
        else if (e.key === "ArrowRight") next = Math.min(cases.length - 1, idx + 1);
        else if (e.key === "ArrowUp") next = Math.max(0, idx - 10);
        else if (e.key === "ArrowDown") next = Math.min(cases.length - 1, idx + 10);
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = cases.length - 1;
        if (next !== idx) {
          e.preventDefault();
          const nextId = cases[next].id;
          selectCase(nextId, `[data-ll-cell="${nextId}"]`);
        }
      }
    });

    wrap.addEventListener("click", (e) => {
      const yardPick = e.target.closest("[data-ll-pick-yard]");
      if (yardPick && !st.signed) {
        e.stopPropagation();
        st.pick = yardPick.dataset.llPickYard;
        st.signErr = "";
        render(`[data-ll-pick-yard="${st.pick}"]`);
        return;
      }

      const signBtn = e.target.closest("[data-ll-sign]");
      if (signBtn) {
        e.stopPropagation();
        if (!st.pick) {
          st.signErr = "请先点选上方一座展场或下方一项（押「历史报价模型赢」或「固定慢降赢」），再签字揭晓。";
          render("#ll-sign-err");
          return;
        }
        st.signErr = "";
        st.signed = true;
        render('[data-ll-vs="base"]');
        return;
      }

      const flipPickBtn = e.target.closest("[data-ll-flip-pick]");
      if (flipPickBtn) {
        e.stopPropagation();
        st.pick = st.pick === "auto" ? "opp" : "auto";
        updateSignedInPlace(false);
        wrap.querySelector("[data-ll-flip-pick]")?.focus({ preventScroll: true });
        return;
      }

      const resignBtn = e.target.closest("[data-ll-resign]");
      if (resignBtn) {
        e.stopPropagation();
        st.signed = false;
        st.pick = "";
        st.signErr = "";
        st.caseId = anchorCase.id;
        st.vs = "base";
        st.pctRaw = "95";
        st.lastValidPctRaw = "95";
        st.filter = "all";
        render('[data-ll-radio="auto"]');
        return;
      }

      const vsBtn = e.target.closest("[data-ll-vs]");
      if (vsBtn) {
        e.stopPropagation();
        st.vs = vsBtn.dataset.llVs;
        updateSignedInPlace(true);
        return;
      }

      const stepBtn = e.target.closest("[data-ll-step]");
      if (stepBtn) {
        e.stopPropagation();
        const delta = Number(stepBtn.dataset.llStep);
        const curRate = activeRate().rate.pctFloat;
        const nextVal = Math.max(0, Math.min(100, Math.round(curRate + delta)));
        st.pctRaw = String(nextVal);
        updateSignedInPlace(true);
        return;
      }

      const presetBtn = e.target.closest("[data-ll-preset]");
      if (presetBtn) {
        e.stopPropagation();
        st.pctRaw = presetBtn.dataset.llPreset;
        updateSignedInPlace(true);
        return;
      }

      const navBtn = e.target.closest("[data-ll-nav]");
      if (navBtn) {
        e.stopPropagation();
        const dir = Number(navBtn.dataset.llNav);
        const curIdx = cases.findIndex(c => c.id === st.caseId);
        const nextIdx = Math.max(0, Math.min(cases.length - 1, curIdx + dir));
        if (cases[nextIdx]) selectCase(cases[nextIdx].id);
        return;
      }

      const gotoBtn = e.target.closest("[data-ll-goto]");
      if (gotoBtn) {
        e.stopPropagation();
        const targetId = gotoBtn.dataset.llGoto;
        selectCase(targetId);
        wrap.querySelector("[data-ll-case-banner]")?.scrollIntoView({ block: "nearest", behavior: "instant" });
        return;
      }

      const filterBtn = e.target.closest("[data-ll-filter]");
      if (filterBtn) {
        e.stopPropagation();
        st.filter = filterBtn.dataset.llFilter;
        updateSignedInPlace(false);
        wrap.querySelector(`[data-ll-filter="${st.filter}"]`)?.focus({ preventScroll: true });
        return;
      }

      const cellBtn = e.target.closest("[data-ll-cell]");
      if (cellBtn) {
        e.stopPropagation();
        const targetId = cellBtn.dataset.llCell;
        selectCase(targetId, `[data-ll-cell="${targetId}"]`);
      }
    });

    render();
  }

  const LabLot = { mount, parseDataset, parseRateInput, evaluateCase, summarizeHundred };
  window.LabLot = LabLot;
  globalThis.LabLot = LabLot;
})();
