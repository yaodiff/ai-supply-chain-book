;(function () {
  "use strict";

  const DATA = /*BREAD_DATA*/;

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtSigned(n) {
    if (n > 0) return "+" + String(n);
    if (n < 0) return "\u2212" + String(-n);
    return "0";
  }

  function fmtVal(n) {
    if (n < 0) return "\u2212" + String(-n);
    return String(n);
  }

  function fmtExactDemand(base, tenths, price) {
    // base * (100 + tenths * (10 - price)) / 100
    const num = base * (100 + tenths * (10 - price));
    if (num % 100 === 0) return String(num / 100);
    if (num % 10 === 0) return (num / 100).toFixed(1);
    return (num / 100).toFixed(2);
  }

  function parseIntStrict(raw) {
    const cleaned = String(raw ?? "").replace(/[\s,，]/g, "");
    if (!/^-?\d+$/.test(cleaned)) return null;
    const val = Number(cleaned);
    return Number.isSafeInteger(val) ? val : null;
  }

  /**
   * 与 book/bakery/__main__.py::compare 完全同口径的纯整数计算（零浮点误差）。
   */
  function compute(cfg, stock, base, fee) {
    const net = cfg.salvage - fee; // 1 - fee
    const regular = Math.min(stock, base);
    const cost = stock * cfg.cost; // stock * 4
    const reference = regular * 10 + (stock - regular) * net - cost;
    const maxExtra = stock - regular;

    const scenarios = cfg.elasticities.map(el => {
      const rows = cfg.prices.map(price => {
        // int(base * (1 + Fraction(elasticity) * (10 - price) / 10) + Fraction(1, 2))
        const rawNum = base * (100 + el.tenths * (10 - price));
        const demand = Math.floor((rawNum + 50) / 100);
        const sold = Math.min(stock, demand);
        const left = stock - sold;
        const unmet = Math.max(0, demand - stock);
        const sales = sold * price;
        const salvagePay = left * cfg.salvage;
        const feePay = left * fee;
        const salvage = left * net;
        const profit = sales + salvage - cost;
        const extraSold = sold - regular;
        const diff = profit - reference;
        const loss = regular * (10 - price);
        const gain = price - net;
        const minimum = gain > 0 ? Math.floor((loss + gain - 1) / gain) : null;
        const strict = price === 10 ? null : (gain > 0 ? Math.floor(loss / gain) + 1 : null);
        const allowed = strict !== null && strict <= maxExtra;
        const atMinGain = minimum !== null ? minimum * gain - loss : null;
        const atStrictGain = strict !== null ? strict * gain - loss : null;
        const belowStrictGain = strict !== null ? (strict - 1) * gain - loss : null;
        const exactDemand = fmtExactDemand(base, el.tenths, price);

        return {
          price,
          demand,
          exactDemand,
          rounded: exactDemand.includes("."),
          sold,
          left,
          unmet,
          sales,
          salvagePay,
          feePay,
          salvage,
          cost,
          profit,
          extraSold,
          diff,
          loss,
          gain,
          minimum,
          strict,
          allowed,
          atMinGain,
          atStrictGain,
          belowStrictGain
        };
      });

      // 同额保留较高价：max by (profit, price)
      let best = rows[0];
      for (let i = 1; i < rows.length; i++) {
        if (rows[i].profit > best.profit || (rows[i].profit === best.profit && rows[i].price > best.price)) {
          best = rows[i];
        }
      }
      const tiedPrices = rows.filter(r => r.profit === best.profit).map(r => r.price);

      return {
        code: el.code,
        label: el.label,
        value: el.value,
        tenths: el.tenths,
        pctPerTen: el.pctPerTen,
        rows,
        bestPrice: best.price,
        bestProfit: best.profit,
        tiedPrices
      };
    });

    return {
      stock,
      base,
      fee,
      net,
      regular,
      cost,
      reference,
      maxExtra,
      scenarios
    };
  }

  function defaultState(cfg) {
    return {
      signPrice: null,
      signed: false,
      hyp: "mid",
      viewPrice: 8,
      stock: cfg.stock,
      stockRaw: String(cfg.stock),
      base: cfg.base,
      baseRaw: String(cfg.base),
      fee: cfg.fee,
      feeRaw: String(cfg.fee),
      resigns: {},
      resignDraft: null,
      err: ""
    };
  }

  const PRESETS = [
    { id: "default", label: "原题合同 · 20/10/2 元", stock: 20, base: 10, fee: 2 },
    { id: "fee0", label: "免处理费 · 处理费 0 元", stock: 20, base: 10, fee: 0 },
    { id: "fee1", label: "收一元费 · 处理费 1 元", stock: 20, base: 10, fee: 1 },
    { id: "fee3", label: "加处理费 · 处理费 3 元", stock: 20, base: 10, fee: 3 },
    { id: "stock18", label: "复点 18 个 · 验截断", stock: 18, base: 10, fee: 2 },
    { id: "stock12", label: "复点 12 个 · 验上界", stock: 12, base: 10, fee: 2 },
    { id: "base12", label: "原需 12 个 · 验让利", stock: 20, base: 12, fee: 2 }
  ];

  function mount(article, lessonState) {
    if (!article || article.dataset.page !== "ch17") return;
    if (article.querySelector("#bread-lab")) return;

    const anchor = article.querySelector('a[data-file="bakery/forms/17-blank.csv"]')?.closest("p");
    if (!anchor) return;

    const cfg = DATA;
    if (!lessonState.bread || typeof lessonState.bread !== "object") {
      lessonState.bread = defaultState(cfg);
    }
    const st = lessonState.bread;
    if (!st.resigns || typeof st.resigns !== "object") st.resigns = {};

    const section = document.createElement("section");
    section.className = "brd-lab";
    section.id = "bread-lab";
    section.setAttribute("aria-label", "临期面包柜台换价与合同条件核账");
    anchor.after(section);

    let composing = false;

    function condKey(stock, base, fee) {
      return `${stock}|${base}|${fee}`;
    }

    function isDefaultCond(stock, base, fee) {
      return stock === cfg.stock && base === cfg.base && fee === cfg.fee;
    }

    function validateInputs() {
      const stock = parseIntStrict(st.stockRaw);
      const base = parseIntStrict(st.baseRaw);
      const fee = parseIntStrict(st.feeRaw);
      const issues = [];
      if (stock === null || stock <= 0 || stock > 100) {
        issues.push({ field: "stock", msg: "七点柜台库存须填写 1 到 100 的正整数（与随书程序 --stock 口径一致）。" });
      }
      if (base === null || base < 0 || base > 100) {
        issues.push({ field: "base", msg: "原价需求估计须填写 0 到 100 的非负整数（与随书程序 --base 口径一致）。" });
      }
      if (fee === null || fee < 0 || fee > 20) {
        issues.push({ field: "fee", msg: "每个余货处理费须填写 0 到 20 的非负整数（与随书程序 --fee 口径一致）。" });
      }
      return { ok: issues.length === 0, issues, stock, base, fee };
    }

    function matchPreset(stock, base, fee) {
      const hit = PRESETS.find(p => p.stock === stock && p.base === base && p.fee === fee);
      return hit ? hit.id : "";
    }

    function renderPreSignLoaves(count) {
      let html = "";
      for (let i = 1; i <= count; i++) {
        html += `<span class="brd-loaf is-idle" aria-hidden="true">${i}</span>`;
      }
      return html;
    }

    function renderUnsigned() {
      const tagsHtml = cfg.prices.map(p => {
        const picked = st.signPrice === p;
        const pct = Math.round(((10 - p) / 10) * 100);
        const sub = p === 10 ? "维持原价 · 降 0%" : `降 ${10 - p} 元 · 降幅 ${pct}%`;
        return `
          <label class="brd-tag-radio${picked ? " is-on" : ""}">
            <input type="radio" name="brd-sign-price" value="${p}"${picked ? " checked" : ""} data-brd-sign-pick="${p}">
            <span class="brd-tag-pin" aria-hidden="true"></span>
            <b class="brd-nowrap">${p} 元签</b>
            <small>${sub}</small>
          </label>
        `;
      }).join("");

      return `
        <div class="brd-head">
          <h3>先给柜台挂上一张价签，再展开三档核账</h3>
          <span class="brd-source">合成晚间交班 · 19:00–21:00</span>
        </div>

        <div class="brd-slip" aria-label="晚七点交班盘点单">
          <div class="brd-slip-head">
            <strong>晚七点交班盘点单</strong>
            <span>全柜同价 · 九点回收车清柜 · 钱用整元</span>
          </div>
          <dl class="brd-slip-grid">
            <div class="brd-slip-cell"><dt>柜台可售库存</dt><dd class="brd-nowrap">${cfg.stock} 个</dd></div>
            <div class="brd-slip-cell"><dt>原价需求估计</dt><dd class="brd-nowrap">${cfg.base} 个（10 元）</dd></div>
            <div class="brd-slip-cell"><dt>已付沉没原料</dt><dd class="brd-nowrap">${cfg.cost} 元/个 · 共 ${cfg.stock * cfg.cost} 元</dd></div>
            <div class="brd-slip-cell"><dt>现行余货合同</dt><dd class="brd-nowrap">收 ${cfg.salvage} − 处 ${cfg.fee} ＝ ${fmtVal(cfg.salvage - cfg.fee)} 元/个</dd></div>
          </dl>
        </div>

        <div class="brd-counter">
          <div class="brd-counter-top">
            <strong>面包柜台余货（1 格 ＝ 1 个 · 共 ${cfg.stock} 个）</strong>
            <span>昨晚卖完时七点只剩 8 个；今晚柜里有 ${cfg.stock} 个</span>
          </div>
          <div class="brd-tray" role="img" aria-label="面包柜台待售余货共 ${cfg.stock} 个，签字前尚未挂牌折价">
            ${renderPreSignLoaves(cfg.stock)}
          </div>
        </div>

        <fieldset class="brd-sign-box">
          <legend>今晚七点，你准备给值班店长签哪一张价签？（签前不预选）</legend>
          <div class="brd-tags">
            ${tagsHtml}
          </div>
        </fieldset>

        ${st.err ? `<p class="brd-err" id="brd-sign-err" role="alert" tabindex="-1">${escHtml(st.err)}</p>` : ""}

        <div class="brd-actions">
          <button type="button" class="brd-primary-btn" data-brd-sign>签下价签，展开柜台核账</button>
          <span class="brd-hint">先选再签；签后按弱、中、强三种独立假设拆账，并可改处理费与库存重签。</span>
        </div>
      `;
    }

    function renderCounterTray(calc, sc, row) {
      const MAX_DRAW = 40;
      const drawStock = Math.min(calc.stock, MAX_DRAW);
      const hiddenStock = calc.stock - drawStock;

      const baseCount = Math.min(row.sold, calc.regular);
      const extraCount = Math.max(0, row.sold - calc.regular);
      const leftCount = row.left;

      let cells = "";
      for (let i = 1; i <= drawStock; i++) {
        if (i <= baseCount) {
          cells += `<span class="brd-loaf is-base" aria-hidden="true">卖掉</span>`;
        } else if (i <= baseCount + extraCount) {
          cells += `<span class="brd-loaf is-extra" aria-hidden="true">增售</span>`;
        } else {
          cells += `<span class="brd-loaf is-left" aria-hidden="true">余货</span>`;
        }
      }

      const drawUnmet = Math.min(row.unmet, 20);
      const hiddenUnmet = row.unmet - drawUnmet;
      let unmetHtml = "";
      if (row.unmet > 0) {
        let uCells = "";
        for (let i = 1; i <= drawUnmet; i++) {
          uCells += `<span class="brd-loaf is-unmet" aria-hidden="true">无货</span>`;
        }
        unmetHtml = `
          <div class="brd-unmet-bar" aria-label="库存截断未满足需求 ${row.unmet} 个">
            <div class="brd-unmet-head">
              <strong>库存截断：还想买但柜里交不出 ${row.unmet} 个</strong>
              <span>估计需求 ${row.demand} 个 ＞ 柜台库存 ${calc.stock} 个 → 售出截断为 ${row.sold} 个</span>
            </div>
            <div class="brd-unmet-row">
              ${uCells}
              ${hiddenUnmet > 0 ? `<span class="brd-more-note">另有 ${hiddenUnmet} 个未画</span>` : ""}
            </div>
          </div>
        `;
      }

      const ariaDesc = `${sc.label}档弹性 ${sc.value}，挂 ${row.price} 元签。柜台共 ${calc.stock} 个面包：原价基础卖掉 ${baseCount} 个，降价增售 ${extraCount} 个，九点余货 ${leftCount} 个${row.unmet > 0 ? `，另有 ${row.unmet} 个需求因库存不足被截断` : ""}。销售额 ${row.sales} 元，余货净得 ${fmtVal(row.salvage)} 元，贡献 ${fmtVal(row.profit)} 元。`;

      const pct = Math.round(((10 - row.price) / 10) * 100);
      const roundNote = row.rounded
        ? `${calc.base} × (1 + ${sc.value} × ${pct}%) ＝ ${row.exactDemand} → 四舍五入 ${row.demand} 个`
        : `${calc.base} × (1 + ${sc.value} × ${pct}%) ＝ ${row.demand} 个`;

      const baseNote = row.price < 10
        ? `卖掉（原价也会买）${baseCount} 个 · 让利 −${row.loss} 元`
        : `卖掉（原价成交）${baseCount} 个 · 让利 0 元`;
      const extraNote = row.price < 10
        ? `增售（降价多卖）${extraCount} 个 · 每个改善 +${row.gain} 元`
        : `增售 0 个（维持原价）`;
      const leftNote = `余货（九点退回）${leftCount} 个 · 净 ${fmtSigned(calc.net)} 元/个`;

      return `
        <div class="brd-counter">
          <div class="brd-counter-top">
            <strong>${sc.label}档（弹性 ${sc.value}）· ${row.price} 元签：卖掉 ${baseCount} ＋ 增售 ${extraCount} ＝ 售出 ${row.sold} 个，余货 ${leftCount} 个</strong>
            <span>${roundNote}${hiddenStock > 0 ? `（柜台画出前 ${drawStock} 个，另 ${hiddenStock} 个未画）` : ""}</span>
          </div>
          <div class="brd-tray" role="img" aria-label="${escHtml(ariaDesc)}">
            ${cells}
          </div>
          ${unmetHtml}
          <div class="brd-legend" aria-label="柜台分货图例">
            <span class="brd-leg-item"><i class="brd-sw is-base" aria-hidden="true"></i><span>${baseNote}</span></span>
            <span class="brd-leg-item"><i class="brd-sw is-extra" aria-hidden="true"></i><span>${extraNote}</span></span>
            <span class="brd-leg-item"><i class="brd-sw is-left" aria-hidden="true"></i><span>${leftNote}</span></span>
            ${row.unmet > 0 ? `<span class="brd-leg-item"><i class="brd-sw is-unmet" aria-hidden="true"></i><span>无货（被库存截断）${row.unmet} 个</span></span>` : ""}
          </div>
        </div>
      `;
    }

    function renderThresholdPanel(calc) {
      const r8 = calc.scenarios[0].rows[1]; // 8 元门槛只与 stock/base/fee 有关，三档相同
      const r6 = calc.scenarios[0].rows[2];
      const maxScale = Math.max(calc.maxExtra, r8.strict ?? 0, r6.strict ?? 0, 1);

      function trackHtml(row) {
        const minPct = row.minimum !== null ? Math.min(100, (row.minimum / maxScale) * 100) : 0;
        const strictPct = row.strict !== null ? Math.min(100, (row.strict / maxScale) * 100) : 0;
        const capPct = Math.min(100, (calc.maxExtra / maxScale) * 100);
        const split = row.minimum !== null && row.strict !== null && row.minimum !== row.strict;
        const statusCls = row.allowed ? "pos" : "neg";
        const statusText = row.allowed
          ? `库存允许（最多可多卖 ${calc.maxExtra} 个 ≥ 严胜线 ${row.strict} 个）`
          : `超库存上界·直接划掉（最多可多卖 ${calc.maxExtra} 个 ＜ 严胜线 ${row.strict} 个）`;
        const splitDesc = split
          ? `整除错开 1 个：多卖 ${row.minimum} 个仅打平（增益 0 元，按同额留高价仍不换签）；须多卖 ${row.strict} 个才严格多赚 ${fmtSigned(row.atStrictGain)} 元。`
          : `带余数向上取整，打平与严格多赚重合在 ${row.strict} 个（少 1 个时 ${fmtSigned(row.belowStrictGain)} 元，刚够 ${row.strict} 个时 ${fmtSigned(row.atStrictGain)} 元）。`;

        return `
          <div class="brd-th-card">
            <div class="brd-th-head">
              <strong>${row.price} 元签</strong>
              <span>原销让利 <b>${row.loss} 元</b>（${calc.regular}×${10 - row.price}）· 每增售 1 个改善 <b>${row.gain} 元</b>（${row.price}−(${fmtVal(calc.net)})）</span>
            </div>
            <div class="brd-th-nums">
              <div class="brd-th-num">
                <span>打平线</span>
                <b class="brd-nowrap">${row.minimum} 个</b>
                <small>增益 ${fmtSigned(row.atMinGain)} 元（≥0）</small>
              </div>
              <div class="brd-th-num">
                <span>严格多赚线</span>
                <b class="brd-nowrap">${row.strict} 个</b>
                <small>增益 ${fmtSigned(row.atStrictGain)} 元（＞0）</small>
              </div>
              <div class="brd-th-num">
                <span>库存上界</span>
                <b class="brd-nowrap">${calc.maxExtra} 个</b>
                <small class="${statusCls}">${row.allowed ? "库存允许" : "超出上界"}</small>
              </div>
            </div>
            <div class="brd-th-track" aria-hidden="true">
              <span class="brd-th-room" style="width:${capPct.toFixed(2)}%"></span>
              ${capPct < 100 ? `<span class="brd-th-over" style="left:${capPct.toFixed(2)}%;width:${(100 - capPct).toFixed(2)}%"></span>` : ""}
              ${split ? `<i class="brd-th-pin is-min" style="left:clamp(0px,calc(${minPct.toFixed(2)}% - 1px),calc(100% - 2px))" title="打平线 ${row.minimum} 个"></i>` : ""}
              <i class="brd-th-pin is-strict" style="left:clamp(0px,calc(${strictPct.toFixed(2)}% - 1.5px),calc(100% - 3px))" title="严格多赚线 ${row.strict} 个"></i>
              <i class="brd-th-pin is-cap" style="left:clamp(0px,calc(${capPct.toFixed(2)}% - 1.5px),calc(100% - 3px))" title="库存上界 ${calc.maxExtra} 个"></i>
            </div>
            <div class="brd-th-key" aria-hidden="true">
              ${split ? `<span><i class="brd-pin-sw is-min"></i>打平 ${row.minimum}</span>` : ""}
              <span><i class="brd-pin-sw is-strict"></i>严胜 ${row.strict}</span>
              <span><i class="brd-pin-sw is-cap"></i>库存上界 ${calc.maxExtra}</span>
            </div>
            <p class="brd-th-note">${splitDesc} <strong class="${statusCls}">${statusText}</strong></p>
          </div>
        `;
      }

      const feeTableRows = [0, 1, 2, 3].map(f => {
        const c = compute(cfg, calc.stock, calc.base, f);
        const f8 = c.scenarios[0].rows[1];
        const f6 = c.scenarios[0].rows[2];
        const fs = c.scenarios[2]; // strong
        const active = f === calc.fee;
        const tieNote = fs.tiedPrices.length > 1 ? `（同额留 ${fs.bestPrice} 元）` : "";
        return `
          <tr class="${active ? "is-cur" : ""}">
            <td><button type="button" class="brd-row-pick" data-brd-set-fee="${f}">${f} 元${f === 0 ? "（免）" : ""}</button></td>
            <td class="brd-nowrap">${fmtSigned(1 - f)} 元</td>
            <td class="brd-nowrap">${f8.minimum} / ${f8.strict} 个</td>
            <td class="brd-nowrap">${f6.minimum} / ${f6.strict} 个</td>
            <td class="brd-nowrap">${fs.bestPrice} 元${tieNote}</td>
          </tr>
        `;
      }).join("");

      return `
        <div class="brd-block">
          <div class="brd-block-head">
            <h4>打平线 vs 严格多赚线 · 库存增售上界</h4>
            <span>处理费 ${calc.fee} 元，余货净得 ${fmtSigned(calc.net)} 元/个 · 公式 x×(p−r)−b×(10−p)，同额留高价</span>
          </div>
          <div class="brd-th-grid">
            ${trackHtml(r8)}
            ${trackHtml(r6)}
          </div>
          <div class="brd-fee-compare">
            <p class="brd-sub-caption">不同处理费分开核对（当前库存 ${calc.stock} 个、原价需求 ${calc.base} 个，点处理费可切换）：</p>
            <table class="brd-mini-table">
              <thead>
                <tr>
                  <th>处理费</th>
                  <th>余货净得</th>
                  <th>8 元打平/严胜</th>
                  <th>6 元打平/严胜</th>
                  <th>强档选价</th>
                </tr>
              </thead>
              <tbody>${feeTableRows}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderNineRowTable(calc) {
      let tbody = "";
      for (const sc of calc.scenarios) {
        const tieNote = sc.tiedPrices.length > 1 ? "同额留高" : "本档选价";
        sc.rows.forEach((r, idx) => {
          const isCur = sc.code === st.hyp && r.price === st.viewPrice;
          const isBest = r.price === sc.bestPrice;
          const profitCls = r.profit > 0 ? "pos" : r.profit < 0 ? "neg" : "";
          const diffCls = r.diff > 0 ? "pos" : r.diff < 0 ? "neg" : "";
          const truncMark = r.unmet > 0 ? `（需${r.demand}）` : "";
          const selText = isBest ? `★ ${sc.bestPrice} 元` : `${sc.bestPrice} 元`;
          tbody += `
            <tr class="${isCur ? "is-cur" : ""}${idx === 0 ? " is-group-start" : ""}">
              <td>
                <button type="button" class="brd-row-pick" data-brd-row="${sc.code}:${r.price}" aria-pressed="${isCur ? "true" : "false"}">
                  <b>${sc.label} · ${r.price} 元</b>
                  ${isBest ? `<small class="pos">${tieNote}</small>` : `<small>弹性 ${sc.value}</small>`}
                </button>
              </td>
              <td class="brd-nowrap">售 ${r.sold} / 余 ${r.left}${truncMark}</td>
              <td class="brd-hide-m brd-nowrap">${r.sales} 元</td>
              <td class="brd-hide-m brd-nowrap">${fmtVal(r.salvage)} 元</td>
              <td class="brd-hide-m brd-nowrap">${r.cost} 元</td>
              <td class="brd-nowrap ${profitCls}"><b>${fmtVal(r.profit)} 元</b><small class="brd-only-m">销 ${r.sales} / 净 ${fmtVal(r.salvage)}</small></td>
              <td class="brd-nowrap ${diffCls}"><b>${fmtSigned(r.diff)} 元</b><small class="brd-only-m">${selText}</small></td>
              <td class="brd-hide-m brd-nowrap">${isBest ? `<strong class="pos">${selText}</strong>` : selText}</td>
            </tr>
          `;
        });
      }

      return `
        <div class="brd-block">
          <div class="brd-block-head">
            <h4>九行完整核对表（强、中、弱为三种独立假设，彼此不相加）</h4>
            <span>整批沉没原料费：${calc.stock} × ${cfg.cost} ＝ ${calc.cost} 元（九行同扣）· 点任一行切入上方柜台</span>
          </div>
          <table class="brd-nine-table">
            <thead>
              <tr>
                <th>假设 · 单价</th>
                <th>售出 / 余货</th>
                <th class="brd-hide-m">销售额</th>
                <th class="brd-hide-m">余货净得</th>
                <th class="brd-hide-m">原料费</th>
                <th>贡献</th>
                <th>比原价</th>
                <th class="brd-hide-m">本档选价</th>
              </tr>
            </thead>
            <tbody>${tbody}</tbody>
          </table>
        </div>
      `;
    }

    function renderResignBox(calc) {
      if (isDefaultCond(calc.stock, calc.base, calc.fee)) return "";
      const key = condKey(calc.stock, calc.base, calc.fee);
      const saved = st.resigns[key] ?? null;
      const changes = [];
      if (calc.fee !== cfg.fee) {
        changes.push(`处理费 ${cfg.fee} → ${calc.fee} 元（余货净得 ${fmtSigned(cfg.salvage - cfg.fee)} → ${fmtSigned(calc.net)} 元/个）`);
      }
      if (calc.stock !== cfg.stock) {
        changes.push(`库存 ${cfg.stock} → ${calc.stock} 个（增售上界 ${cfg.stock - cfg.base} → ${calc.maxExtra} 个）`);
      }
      if (calc.base !== cfg.base) {
        changes.push(`原价需求 ${cfg.base} → ${calc.base} 个`);
      }

      const [wSc, mSc, sSc] = calc.scenarios;
      let compareHtml = "";
      if (saved !== null) {
        const matchedHyps = calc.scenarios.filter(s => s.bestPrice === saved).map(s => `${s.label}档（贡献 ${fmtVal(s.bestProfit)} 元）`);
        let specialNote = "";
        if (calc.fee === 0 && calc.stock === 20 && calc.base === 10) {
          specialNote = "免处理费时余货净收 +1 元/个，强档 8 元留 5 个还能多收 5 元（45 vs 40 元），强档改签 8 元。";
        } else if (calc.fee === 1 && calc.stock === 20 && calc.base === 10) {
          specialNote = "处理费 1 元时余货净得为 0，强档 8 元与 6 元贡献同为 40 元，按「同额保留较高价」改签 8 元。";
        } else if (calc.stock === 18 && calc.base === 10 && calc.fee === 2) {
          specialNote = "库存降到 18 个时，强档 6 元估计需求 20 个被截断为售 18 个，销售额跌到 108 元、贡献 36 元，低于 8 元的 45 元，强档改签 8 元。";
        } else if (calc.stock === 12 && calc.base === 10 && calc.fee === 2) {
          specialNote = "库存仅 12 个时，最多只能比原价多卖 2 个，两张折价签均过不了严胜线（3 个 / 6 个），三档全签 10 元。";
        }
        compareHtml = `
          <div class="brd-resign-result" aria-live="polite">
            <p><strong>重签对照：</strong>原合同你签 <b>${st.signPrice} 元</b> → 当前条件改签 <b>${saved} 元</b>${saved === st.signPrice ? "（未换签）" : "（已换签）"}。</p>
            <p>当前三档最优依次为：弱 <b>${wSc.bestPrice} 元</b>（${fmtVal(wSc.bestProfit)} 元）、中 <b>${mSc.bestPrice} 元</b>（${fmtVal(mSc.bestProfit)} 元）、强 <b>${sSc.bestPrice} 元</b>（${fmtVal(sSc.bestProfit)} 元）${sSc.tiedPrices.length > 1 ? "（强档同额保留较高价）" : ""}。${matchedHyps.length ? `你的改签与 ${matchedHyps.join("、")} 一致。` : "你的改签在当前三档假设下都不是最高贡献，可对照下方九行表查差额。"}</p>
            ${specialNote ? `<p class="brd-resign-special">${specialNote}</p>` : ""}
          </div>
        `;
      }

      const picks = cfg.prices.map(p => {
        const picked = (st.resignDraft ?? saved) === p;
        return `<button type="button" class="brd-resign-opt${picked ? " is-on" : ""}" data-brd-resign-pick="${p}" aria-pressed="${picked ? "true" : "false"}">改签 ${p} 元</button>`;
      }).join("");

      return `
        <div class="brd-resign-box" role="region" aria-label="改条件后重新签字">
          <div class="brd-resign-head">
            <strong>条件已改：${changes.join("；")}</strong>
            <span>点选并确认新条件下的签字</span>
          </div>
          <div class="brd-resign-controls">
            <div class="brd-resign-opts" role="group" aria-label="选择新条件下的价签">${picks}</div>
            <button type="button" class="brd-primary-btn brd-resign-confirm" data-brd-resign-confirm>确认在此条件下重签</button>
          </div>
          ${st.resignErr ? `<p class="brd-err" id="brd-resign-err" role="alert" tabindex="-1">${escHtml(st.resignErr)}</p>` : ""}
          ${compareHtml}
        </div>
      `;
    }

    function renderResultsHtml(check) {
      if (!check.ok) {
        return `
          <div class="brd-stop-box" role="alert">
            <strong>输入超出有效范围，已按随书程序口径停算</strong>
            <ul>${check.issues.map(i => `<li>${escHtml(i.msg)}</li>`).join("")}</ul>
            <p class="brd-stop-hint">已保留你的原始输入，不悄悄改写；请修改上方输入框或点击「还原原题条件」。</p>
          </div>
        `;
      }

      const calc = compute(cfg, check.stock, check.base, check.fee);
      const sc = calc.scenarios.find(s => s.code === st.hyp) || calc.scenarios[1];
      const row = sc.rows.find(r => r.price === st.viewPrice) || sc.rows[1];

      // 三档独立假设切换按钮
      const hypBtns = calc.scenarios.map(s => {
        const on = s.code === sc.code;
        const tieTag = s.tiedPrices.length > 1 ? "同额留高" : "本档最优";
        return `
          <button type="button" class="brd-hyp-btn${on ? " is-on" : ""}" data-brd-hyp="${s.code}" aria-pressed="${on ? "true" : "false"}">
            <span class="brd-hyp-title">${s.label}档 · 弹性 ${s.value}</span>
            <small>降一成 +${s.pctPerTen} · ${tieTag} ${s.bestPrice} 元</small>
          </button>
        `;
      }).join("");

      // 三张可换价签（当前假设下）
      const tagBtns = sc.rows.map(r => {
        const on = r.price === row.price;
        const isBest = r.price === sc.bestPrice;
        const isTie = isBest && sc.tiedPrices.length > 1;
        const badge = isTie ? "同额留高价" : isBest ? "本档最优" : `比原价 ${fmtSigned(r.diff)} 元`;
        return `
          <button type="button" class="brd-tag-btn${on ? " is-on" : ""}" data-brd-price="${r.price}" aria-pressed="${on ? "true" : "false"}">
            <span class="brd-tag-pin" aria-hidden="true"></span>
            <b class="brd-nowrap">${r.price} 元签</b>
            <span class="brd-nowrap">售 ${r.sold} · 余 ${r.left}</span>
            <small class="brd-nowrap ${r.profit < 0 ? "neg" : isBest ? "pos" : ""}">贡献 ${fmtVal(r.profit)} 元 · ${badge}</small>
          </button>
        `;
      }).join("");

      // 特殊教学提示：同销售额不同/同贡献、卖完不等于多赚、库存截断
      const strongSc = calc.scenarios[2];
      const s8 = strongSc.rows[1];
      const s6 = strongSc.rows[2];
      let insightHtml = "";
      if (sc.code === "strong" && s8.sales === s6.sales && s8.sales > 0) {
        if (s6.profit > s8.profit) {
          insightHtml = `<p class="brd-callout"><b>销售额同为 ${s8.sales} 元，为什么 6 元多赚 ${s6.profit - s8.profit} 元？</b>收银台两边都收 ${s8.sales} 元，但当前余货每个净付 ${-calc.net} 元：8 元剩 ${s8.left} 个净付 ${-s8.salvage} 元（贡献 ${s8.profit} 元），6 元清空省下这笔处理净支出（贡献 ${s6.profit} 元）。</p>`;
        } else if (s6.profit === s8.profit) {
          insightHtml = `<p class="brd-callout"><b>处理费 ${calc.fee} 元时，强档 8 元与 6 元同额（贡献均为 ${s8.profit} 元）：</b>销售额同为 ${s8.sales} 元，余货回收 1 元恰好抵消处理费 1 元（余货净得 0 元）。按「同额保留较高价」规则，强档选 <b>8 元签</b>。</p>`;
        } else {
          insightHtml = `<p class="brd-callout"><b>销售额同为 ${s8.sales} 元，为什么免处理费时 8 元反超 6 元？</b>余货每个净收 +${calc.net} 元：8 元剩 ${s8.left} 个还能从回收车多收 +${s8.salvage} 元（贡献 ${s8.profit} 元），比 6 元清空的 ${s6.profit} 元多赚 ${s8.profit - s6.profit} 元，强档改签 <b>8 元签</b>。</p>`;
        }
      } else if (row.unmet > 0) {
        insightHtml = `<p class="brd-callout is-warn"><b>库存截断生效：</b>${sc.label}档 ${row.price} 元估计需求 ${row.demand} 个，但柜台只有 ${calc.stock} 个，最多售出 ${row.sold} 个（${row.unmet} 个交不出）。本档选价已变为 <b>${sc.bestPrice} 元</b>（贡献 ${fmtVal(sc.bestProfit)} 元）。</p>`;
      } else if (row.price === 6 && sc.code !== "strong") {
        insightHtml = `<p class="brd-callout"><b>卖得最多 ≠ 赚得最多：</b>${sc.label}档 6 元卖出 ${row.sold} 个（本档销量最高），但原有 ${calc.regular} 个让利 −${row.loss} 元，新增 ${row.extraSold} 个仅补回 +${row.extraSold * row.gain} 元，贡献 ${fmtVal(row.profit)} 元，比本档最优 ${sc.bestPrice} 元少赚 ${sc.bestProfit - row.profit} 元。</p>`;
      }

      const after7Cash = row.sales + row.salvage;
      const refAfter7 = calc.reference + calc.cost;
      const profitCls = row.profit > 0 ? "pos" : row.profit < 0 ? "neg" : "";
      const diffCls = row.diff > 0 ? "pos" : row.diff < 0 ? "neg" : "";

      return `
        ${renderResignBox(calc)}

        <div class="brd-block">
          <div class="brd-block-head">
            <h4>第 1 步 · 选一种独立假设，在柜台试换三张价签</h4>
            <span>强、中、弱是对今晚的三种假设，选定一档比三张价签，彼此不相加</span>
          </div>
          <div class="brd-hyp-grid" role="group" aria-label="切换弱中强三种独立假设">
            ${hypBtns}
          </div>
          <div class="brd-tags" role="group" aria-label="在柜台切换三张价签">
            ${tagBtns}
          </div>
          ${renderCounterTray(calc, sc, row)}
          <div class="brd-ledger" aria-label="收银台与回收车双线核账">
            <div class="brd-lrow">
              <span>收银台销售额（${row.sold} 个 × ${row.price} 元）</span>
              <b class="brd-nowrap">+${row.sales} 元</b>
            </div>
            <div class="brd-lrow">
              <span>回收车余货净得（${row.left} 个：回收 +${row.salvagePay} 元，处理费 −${row.feePay} 元）</span>
              <b class="brd-nowrap ${row.salvage < 0 ? "neg" : row.salvage > 0 ? "pos" : ""}">${fmtSigned(row.salvage)} 元</b>
            </div>
            <div class="brd-lrow">
              <span>整批沉没原料费（${calc.stock} 个 × ${cfg.cost} 元 · 比价时三签同扣抵消）</span>
              <span class="brd-nowrap">−${row.cost} 元</span>
            </div>
            <div class="brd-ltot">
              <span>本批贡献（相对原价 10 元 <b class="${diffCls}">${fmtSigned(row.diff)} 元</b>）</span>
              <strong class="brd-nowrap ${profitCls}">${fmtVal(row.profit)} 元</strong>
            </div>
            <p class="brd-formula">
              算式核验：${row.sales} ${row.salvage >= 0 ? "+" : "−"} ${Math.abs(row.salvage)} − ${row.cost} ＝ <b>${fmtVal(row.profit)} 元</b>；
              只看七点后净收现：${after7Cash} 元（原价 ${refAfter7} 元，差额同为 <b class="${diffCls}">${fmtSigned(after7Cash - refAfter7)} 元</b>）。
            </p>
          </div>
          ${insightHtml}
        </div>

        ${renderThresholdPanel(calc)}
        ${renderNineRowTable(calc)}
      `;
    }

    function renderSignedShell() {
      const baseCalc = compute(cfg, cfg.stock, cfg.base, cfg.fee);
      const [wBase, mBase, sBase] = baseCalc.scenarios;
      const picked = st.signPrice;

      let alignMsg = "";
      if (picked === 10) {
        alignMsg = `在原合同（库存 20 · 原需 10 · 处理费 2 元）下，10 元签对应「弱档（弹性 0.5）」最优（贡献 10 元），也是三档里保底最稳的一张（最低 10 元）；但若今晚是中档或强档，不换签会少赚 7 元或 30 元。`;
      } else if (picked === 8) {
        alignMsg = `在原合同下，8 元签对应「中档（弹性 1.5）」最优（卖 13 余 7，贡献 17 元，比原价多赚 7 元），且在强档也能赚 35 元；只有在弱档会比原价少赚 11 元（贡献 −1 元）。`;
      } else {
        alignMsg = `在原合同下，6 元签在三档里卖得都最多，但只在「强档（弹性 2.5）」最优（卖 20 余 0，贡献 40 元）；若落在中档贡献仅 12 元（比 8 元少赚 5 元），落在弱档更亏到 −16 元——卖完不等于多赚钱。`;
      }

      const presetsHtml = PRESETS.map(p =>
        `<button type="button" class="brd-preset-btn" data-brd-preset="${p.id}" aria-pressed="false">${escHtml(p.label)}</button>`
      ).join("");

      return `
        <div class="brd-head">
          <h3>柜台换价核账 · 卖完与多赚钱分账台</h3>
          <span class="brd-source">合成晚间盘点 · 19:00–21:00</span>
        </div>

        <div class="brd-signed-banner">
          <p class="brd-signed-you"><b>原合同你签的是：${picked} 元签</b>（原题三档最优：弱 <b>${wBase.bestPrice} 元</b> · 中 <b>${mBase.bestPrice} 元</b> · 强 <b>${sBase.bestPrice} 元</b>）</p>
          <p class="brd-signed-check">${alignMsg}</p>
        </div>

        <div class="brd-cond-shell">
          <p class="brd-step-legend">合同与盘点条件（改任一项可验证打平线、截断并重新签字；与随书程序参数一致）</p>
          <div class="brd-presets" role="group" aria-label="快捷合同与盘点条件">
            ${presetsHtml}
          </div>
          <div class="brd-controls-grid">
            <div class="brd-ctrl">
              <label for="brd-input-fee">每个余货处理费（元）</label>
              <div class="brd-stepper">
                <button type="button" class="brd-step-btn" data-brd-step="fee:-1" aria-label="处理费减 1 元">−</button>
                <input id="brd-input-fee" type="text" inputmode="numeric" value="${escHtml(st.feeRaw)}" data-brd-input="fee" aria-invalid="false">
                <button type="button" class="brd-step-btn" data-brd-step="fee:1" aria-label="处理费加 1 元">+</button>
              </div>
              <span class="brd-ctrl-unit" data-brd-unit="fee"></span>
            </div>

            <div class="brd-ctrl">
              <label for="brd-input-stock">七点柜台库存（个）</label>
              <div class="brd-stepper">
                <button type="button" class="brd-step-btn" data-brd-step="stock:-1" aria-label="库存减 1 个">−</button>
                <input id="brd-input-stock" type="text" inputmode="numeric" value="${escHtml(st.stockRaw)}" data-brd-input="stock" aria-invalid="false">
                <button type="button" class="brd-step-btn" data-brd-step="stock:1" aria-label="库存加 1 个">+</button>
              </div>
              <span class="brd-ctrl-unit" data-brd-unit="stock"></span>
            </div>

            <div class="brd-ctrl">
              <label for="brd-input-base">原价需求估计（个）</label>
              <div class="brd-stepper">
                <button type="button" class="brd-step-btn" data-brd-step="base:-1" aria-label="原价需求减 1 个">−</button>
                <input id="brd-input-base" type="text" inputmode="numeric" value="${escHtml(st.baseRaw)}" data-brd-input="base" aria-invalid="false">
                <button type="button" class="brd-step-btn" data-brd-step="base:1" aria-label="原价需求加 1 个">+</button>
              </div>
              <span class="brd-ctrl-unit" data-brd-unit="base"></span>
            </div>
          </div>
        </div>

        <div data-brd-results></div>

        <div class="brd-foot-bar">
          <p class="brd-meta-note"><b>口径核验：</b>已知：七点库存 <span data-brd-meta="stock"></span> 个、沉没原料 ${cfg.cost} 元/个、回收款 ${cfg.salvage} 元/个、处理费 <span data-brd-meta="fee"></span> 元/个；假设：原价需求 <span data-brd-meta="base"></span> 个、强/中/弱三档弹性（0.5 / 1.5 / 2.5，四舍五入取整后与库存取小）、同额留高价。全部为原创合成算例，不代表实店收益；跨章返回保留本章状态。</p>
          <div class="brd-foot-actions">
            <button type="button" class="brd-secondary-btn" data-brd-reset>还原原题条件</button>
            <button type="button" class="brd-secondary-btn" data-brd-resign-all>回到签前重练</button>
          </div>
        </div>
      `;
    }

    function updateSignedInPlace(syncValues) {
      const check = validateInputs();
      const feeNum = parseIntStrict(st.feeRaw);
      const stockNum = parseIntStrict(st.stockRaw);
      const baseNum = parseIntStrict(st.baseRaw);
      const curPreset = check.ok ? matchPreset(check.stock, check.base, check.fee) : "";

      const inpFee = section.querySelector('[data-brd-input="fee"]');
      const inpStock = section.querySelector('[data-brd-input="stock"]');
      const inpBase = section.querySelector('[data-brd-input="base"]');

      if (syncValues) {
        if (inpFee && inpFee.value !== st.feeRaw) inpFee.value = st.feeRaw;
        if (inpStock && inpStock.value !== st.stockRaw) inpStock.value = st.stockRaw;
        if (inpBase && inpBase.value !== st.baseRaw) inpBase.value = st.baseRaw;
      }
      if (inpFee) inpFee.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "fee")));
      if (inpStock) inpStock.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "stock")));
      if (inpBase) inpBase.setAttribute("aria-invalid", String(check.issues.some(i => i.field === "base")));

      const uFee = section.querySelector('[data-brd-unit="fee"]');
      if (uFee) {
        uFee.textContent = feeNum !== null && feeNum >= 0
          ? `余货净得 r ＝ 1 − ${feeNum} ＝ ${fmtSigned(1 - feeNum)} 元/个`
          : "须填 0–20 的非负整数";
      }
      const uStock = section.querySelector('[data-brd-unit="stock"]');
      if (uStock) {
        uStock.textContent = stockNum !== null && stockNum > 0
          ? `整批原料费 ${stockNum * cfg.cost} 元（图上联动 ${Math.min(stockNum, 40)} 格）`
          : "须填 1–100 的正整数";
      }
      const uBase = section.querySelector('[data-brd-unit="base"]');
      if (uBase) {
        const reg = stockNum !== null && stockNum > 0 && baseNum !== null && baseNum >= 0 ? Math.min(stockNum, baseNum) : null;
        uBase.textContent = reg !== null
          ? `原价可售 ${reg} 个 · 库存增售上界 ${stockNum - reg} 个`
          : "须填 0–100 的非负整数";
      }

      for (const btn of section.querySelectorAll("[data-brd-preset]")) {
        const on = btn.dataset.brdPreset === curPreset;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      }

      const resultsBox = section.querySelector("[data-brd-results]");
      if (resultsBox) resultsBox.innerHTML = renderResultsHtml(check);

      const mStock = section.querySelector('[data-brd-meta="stock"]');
      if (mStock) mStock.textContent = st.stockRaw;
      const mFee = section.querySelector('[data-brd-meta="fee"]');
      if (mFee) mFee.textContent = st.feeRaw;
      const mBase = section.querySelector('[data-brd-meta="base"]');
      if (mBase) mBase.textContent = st.baseRaw;
    }

    function render(focusSel) {
      if (!st.signed) {
        section.innerHTML = renderUnsigned();
      } else {
        if (!section.querySelector("[data-brd-results]")) {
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
      const key = inp.dataset.brdInput;
      const val = inp.value;
      const parsed = parseIntStrict(val);
      if (key === "fee") {
        st.feeRaw = val;
        if (parsed !== null && parsed >= 0) st.fee = parsed;
      } else if (key === "stock") {
        st.stockRaw = val;
        if (parsed !== null && parsed > 0) st.stock = parsed;
      } else if (key === "base") {
        st.baseRaw = val;
        if (parsed !== null && parsed >= 0) st.base = parsed;
      }
      st.resignDraft = null;
      st.resignErr = "";
      updateSignedInPlace(false);
    }

    section.addEventListener("keydown", e => {
      const inp = e.target.closest("[data-brd-input]");
      if (!inp) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (composing || e.isComposing || e.keyCode === 229) return;
        handleInputValue(inp);
      }
    });

    section.addEventListener("compositionstart", e => {
      if (e.target.closest("[data-brd-input]")) composing = true;
    });

    section.addEventListener("compositionend", e => {
      const inp = e.target.closest("[data-brd-input]");
      composing = false;
      if (inp) handleInputValue(inp);
    });

    section.addEventListener("change", e => {
      const pick = e.target.closest("[data-brd-sign-pick]");
      if (pick) {
        st.signPrice = Number(pick.dataset.brdSignPick);
        st.err = "";
        render(`[data-brd-sign-pick="${st.signPrice}"]`);
      }
    });

    section.addEventListener("input", e => {
      const inp = e.target.closest("[data-brd-input]");
      if (!inp) return;
      if (composing || e.isComposing) return;
      handleInputValue(inp);
    });

    section.addEventListener("click", e => {
      const signBtn = e.target.closest("[data-brd-sign]");
      if (signBtn) {
        e.stopPropagation();
        if (!st.signPrice) {
          st.err = "请先从上方三张价签中选定一张（10 元、8 元或 6 元），再签字展开核账。";
          render("#brd-sign-err");
          return;
        }
        st.err = "";
        st.signed = true;
        st.hyp = "mid";
        st.viewPrice = st.signPrice;
        render('[data-brd-hyp="mid"]');
        return;
      }

      const hypBtn = e.target.closest("[data-brd-hyp]");
      if (hypBtn) {
        e.stopPropagation();
        st.hyp = hypBtn.dataset.brdHyp;
        updateSignedInPlace(false);
        section.querySelector(`[data-brd-hyp="${st.hyp}"]`)?.focus({ preventScroll: true });
        return;
      }

      const priceBtn = e.target.closest("[data-brd-price]");
      if (priceBtn) {
        e.stopPropagation();
        st.viewPrice = Number(priceBtn.dataset.brdPrice);
        updateSignedInPlace(false);
        section.querySelector(`[data-brd-price="${st.viewPrice}"]`)?.focus({ preventScroll: true });
        return;
      }

      const rowBtn = e.target.closest("[data-brd-row]");
      if (rowBtn) {
        e.stopPropagation();
        const [hCode, pStr] = rowBtn.dataset.brdRow.split(":");
        st.hyp = hCode;
        st.viewPrice = Number(pStr);
        updateSignedInPlace(false);
        section.querySelector(`[data-brd-row="${hCode}:${pStr}"]`)?.focus({ preventScroll: true });
        return;
      }

      const setFeeBtn = e.target.closest("[data-brd-set-fee]");
      if (setFeeBtn) {
        e.stopPropagation();
        const f = Number(setFeeBtn.dataset.brdSetFee);
        st.fee = f;
        st.feeRaw = String(f);
        st.resignDraft = null;
        updateSignedInPlace(true);
        section.querySelector(`[data-brd-set-fee="${f}"]`)?.focus({ preventScroll: true });
        return;
      }

      const presetBtn = e.target.closest("[data-brd-preset]");
      if (presetBtn) {
        e.stopPropagation();
        const p = PRESETS.find(item => item.id === presetBtn.dataset.brdPreset);
        if (!p) return;
        st.stock = p.stock;
        st.stockRaw = String(p.stock);
        st.base = p.base;
        st.baseRaw = String(p.base);
        st.fee = p.fee;
        st.feeRaw = String(p.fee);
        st.resignDraft = null;
        st.resignErr = "";
        if (p.id === "fee0" || p.id === "fee1" || p.id === "stock18") {
          st.hyp = "strong";
        }
        updateSignedInPlace(true);
        return;
      }

      const stepBtn = e.target.closest("[data-brd-step]");
      if (stepBtn) {
        e.stopPropagation();
        const [key, dStr] = stepBtn.dataset.brdStep.split(":");
        const delta = Number(dStr);
        if (key === "fee") {
          const cur = parseIntStrict(st.feeRaw) ?? st.fee;
          const next = Math.max(0, Math.min(20, cur + delta));
          st.fee = next;
          st.feeRaw = String(next);
        } else if (key === "stock") {
          const cur = parseIntStrict(st.stockRaw) ?? st.stock;
          const next = Math.max(1, Math.min(100, cur + delta));
          st.stock = next;
          st.stockRaw = String(next);
        } else if (key === "base") {
          const cur = parseIntStrict(st.baseRaw) ?? st.base;
          const next = Math.max(0, Math.min(100, cur + delta));
          st.base = next;
          st.baseRaw = String(next);
        }
        st.resignDraft = null;
        updateSignedInPlace(true);
        return;
      }

      const resignPick = e.target.closest("[data-brd-resign-pick]");
      if (resignPick) {
        e.stopPropagation();
        st.resignDraft = Number(resignPick.dataset.brdResignPick);
        st.resignErr = "";
        updateSignedInPlace(false);
        section.querySelector(`[data-brd-resign-pick="${st.resignDraft}"]`)?.focus({ preventScroll: true });
        return;
      }

      const resignConfirm = e.target.closest("[data-brd-resign-confirm]");
      if (resignConfirm) {
        e.stopPropagation();
        const check = validateInputs();
        if (!check.ok) return;
        const key = condKey(check.stock, check.base, check.fee);
        const chosen = st.resignDraft ?? st.resigns[key];
        if (!chosen) {
          st.resignErr = "请先点选上方「改签 10 元 / 8 元 / 6 元」，再确认重签。";
          updateSignedInPlace(false);
          section.querySelector("#brd-resign-err")?.focus({ preventScroll: true });
          return;
        }
        st.resignErr = "";
        st.resigns[key] = chosen;
        st.resignDraft = chosen;
        st.viewPrice = chosen;
        updateSignedInPlace(false);
        section.querySelector("[data-brd-resign-confirm]")?.focus({ preventScroll: true });
        return;
      }

      const resetBtn = e.target.closest("[data-brd-reset]");
      if (resetBtn) {
        e.stopPropagation();
        st.stock = cfg.stock;
        st.stockRaw = String(cfg.stock);
        st.base = cfg.base;
        st.baseRaw = String(cfg.base);
        st.fee = cfg.fee;
        st.feeRaw = String(cfg.fee);
        st.resignDraft = null;
        st.resignErr = "";
        updateSignedInPlace(true);
        return;
      }

      const resignAllBtn = e.target.closest("[data-brd-resign-all]");
      if (resignAllBtn) {
        e.stopPropagation();
        Object.assign(st, defaultState(cfg));
        for (const det of article.querySelectorAll("details[open]")) {
          det.open = false;
        }
        render('[data-brd-sign-pick="10"]');
        return;
      }
    });

    render();
  }

  const BookBread = { mount, compute };
  window.BookBread = BookBread;
  globalThis.BookBread = BookBread;
})();
