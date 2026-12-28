// 场景画的入口。数据全部由调用方传入，画里能数出来的东西都对应账上的数。
const Plates = (() => {
  "use strict";
  // 货架一共画 60 格。已售和没买到的先占格，剩下的格子画现货，画不下的只计现货
  function fridge(cells) {
    const of = (...k) => cells.filter(c => k.includes(c)), sold = of('sold'), miss = of('miss'), goods = of('jar', 'last');
    const shown = goods.slice(0, Math.max(0, 60 - sold.length - miss.length));
    return {list: [...sold, ...shown, ...miss], goods: goods.length, shown: shown.length, sold: sold.length, rest: goods.length - shown.length};
  }
  // 期末对单用的小图：发货店、收货店和路上那辆车
  const trip = (stores, route, late) => Streets.town({stores: route ? stores.filter(s => route.includes(s.name)).sort((a, b) => route.indexOf(a.name) - route.indexOf(b.name)) : [], route, late, grid: 'pair', narrow: true, phase: 'dusk'});
  return {fridge, trip, shelf: Dairy.scene, town: Streets.town, yard: Yard.scene, pair: Yard.mini};
})();
