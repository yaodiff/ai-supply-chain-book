// 只在已签的十店回单上，比一次「这车没开」。同一局、同一段历史，且不计算未选路线的晚到结果。
const Evening = (() => {
  "use strict";
  const {int, signed, more, tone} = Fmt;
  function checkDispatch(ctx) {
    const {scene, n, x, session, caseId} = ctx;
    if (scene !== 'chain' || !n || !x.verified || x.done || session.run) return '';
    const actual = x.player.at(-1);
    if (!actual?.doc.收付.运费) return '';
    const replay = SCExplain(scene, caseId, [...session.moves.slice(0, n-1), '0']);
    const parked = replay.player.at(-1);
    if (!replay.verified || !parked || parked.day !== actual.day) return '';
    const amount = key => actual.flow[key] - parked.flow[key];
    const pieces = key => actual.doc[key] - parked.doc[key];
    const gap = actual.net - parked.net;
    const quantity = (verb, n) => n ? (n > 0 ? '多' : '少') + verb + ' ' + int(Math.abs(n)) + ' 件' : '销量相同';
    // 独立账本从第一天就停发，还原并核对日账金额，再解释起点为何不同。
    let history = '';
    if (n > 1) {
      const stop = SCExplain(scene, caseId, Array(n).fill('0'));
      const other = stop.player.at(-1);
      if (stop.verified && other?.delta === ctx.state.history.at(-1).baseDelta) {
        const diff = actual.net - other.net;
        const before = x.player.at(-2).delta - stop.player.at(-2).delta;
        const daily = actual.change - other.change;
        const cost = actual.flow.运费 + actual.flow.迟到费;
        const sold = actual.doc.销量;
        const why = sold === other.doc.销量 && actual.doc.采购件 === other.doc.采购件 && daily === cost
          ? `今天两边都卖了 <b>${int(sold)} 件</b>，采购量也一样。你多付了 <b>${int(-cost)} 元</b>${actual.flow.迟到费 ? '运费和晚到费' : '运费'}。`
          : `今天两边的净增分别是 <b>${signed(actual.change)} 元</b> 和 <b>${signed(other.change)} 元</b>。`;
        const opening = before ? `昨天打烊时，你${before > 0 ? '领先' : '落后'} <b>${int(Math.abs(before))} 元</b>。` : '昨天打烊时，两本账持平。';
        history = `<div class="cash-path"><h4>再看这 ${n} 天的日账</h4>
          <p>和每天停发相比，你的累计净增 <b class="${tone(diff)}">${more(diff, '元')}</b>。</p>
          <dl>
            <div><dt>你这 ${n} 天的签法</dt><dd>${signed(actual.delta)} 元</dd></div>
            <div><dt>只把今天改成停发</dt><dd>${signed(parked.delta)} 元</dd></div>
            <div><dt>从第 1 天起每天停发</dt><dd>${signed(other.delta)} 元</dd></div>
          </dl>
          <p>${opening}${why}</p></div>`;
      }
    }
    const items = [
      [quantity('卖', pieces('销量')), amount('实售净增')],
      [quantity('采购', pieces('采购件')), amount('采购折价')],
      ['运费', amount('运费')], ['晚到费', amount('迟到费')]
    ];
    if (gap !== actual.change - parked.change || gap !== items.reduce((n, line) => n + line[1], 0)) return '';
    const lines = items.filter((item, i) => !i || item[1] !== 0)
      .map(([label, value]) => '<div><dt>'+label+'</dt><dd class="'+tone(value)+'">'+signed(value)+' 元</dd></div>').join('');
    return `<section id="cash-day" class="cash-check" aria-label="同一天发车和停发的差额">
      <h3>如果今天没发车呢？</h3>
      <p class="cash-result">发车后，净资产${gap ? '比停发' : '与停发'}<b class="${tone(gap)}">${more(gap,'元')}</b></p>
      <p>只改今天这一单。发车卖出 <b>${int(actual.doc.销量)} 件</b>，同样客流下停发会卖 <b>${int(parked.doc.销量)} 件</b>。</p>
      <details><summary>早上估的和晚上算的，差在哪？</summary>
        <dl>${lines}<div><dt>打烊净资产差额</dt><dd class="${tone(gap)}">${signed(gap)} 元</dd></div></dl>
        <p>早上按预计销量算毛利，每件 <b>10 − 6 = 4 元</b>。打烊看净资产，每多卖一件，收 <b>10 元</b>，少留 <b>3 元</b> 的货，净增 <b>7 元</b>。</p>
        ${pieces('采购件') ? '<p>调拨还改变了自动补货量。每多采购一件，付 6 元，货值加 3 元，净资产少 3 元。</p>' : ''}
      </details>${history}</section>`;
  }
  return {checkDispatch};
})();
