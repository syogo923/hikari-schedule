/* Pure, independently testable quote calculations. All costs and prices are tax-exclusive. */
(function (root) {
  'use strict';
  const LIMIT = 1e12;
  const requiredNumber = (value, label, { min = 0, max = 1e8, integer = false } = {}) => {
    const n = typeof value === 'string' && !value.trim() ? NaN : Number(value);
    if (value === null || value === undefined || !Number.isFinite(n) || n < min || n > max ||
        (integer && !Number.isInteger(n))) throw new Error(label + 'を正しく入力してください。');
    return n;
  };
  const ceilYen = value => {
    if (!Number.isFinite(value) || value < 0 || value > LIMIT) throw new Error('金額が計算可能な範囲を超えています。');
    // Avoid floating-point noise immediately above an integer.
    return value >= 1 && Math.abs(value - Math.round(value)) < 1e-8 ? Math.round(value) : Math.ceil(value);
  };
  const qty = (value, label = '数量') => requiredNumber(value, label, { min: 1, max: 1e6, integer: true });
  const positive = (value, label) => requiredNumber(value, label, { min: 0.000001, max: 1e7 });
  const price = value => requiredNumber(value, '単価');
  // Uniform rectangular grids, tested in both orientations. Not a mixed-orientation nesting solver.
  const countFit = (space, size, gap) => Math.max(0, Math.floor((space + gap) / (size + gap) + 1e-9));
  const displayNumber = (n, digits=3) => n.toLocaleString('ja-JP', {maximumFractionDigits:digits});
  function rollLayout(row, units, rollLength) {
    const width = positive(row.rollWidth, 'ロール幅');
    const h = positive(row.partH, '使用部分の縦寸法'), w = positive(row.partW, '使用部分の横寸法');
    const gap = requiredNumber(row.gap, '製品間隔', {max:1e6});
    const sides = requiredNumber(row.sideMargin, '左右の余白', {max:1e6});
    const ends = requiredNumber(row.endMargin, '前後の余白', {max:1e6});
    const loss = requiredNumber(row.loss, '材料ロス率', {max:95});
    const choices = [];
    function candidate(rotated, across, along) {
      const columns = countFit(width - 2*sides, across, gap);
      const rowsPerRoll = countFit(rollLength*1000 - 2*ends, along, gap);
      if (!columns || !rowsPerRoll) return;
      const rows = Math.ceil(units/columns);
      const rolls = Math.ceil(rows/rowsPerRoll);
      // Each roll needs its own start/end margins; gaps occur only between rows on the same roll.
      const used = (rows*along + (rows-rolls)*gap + rolls*2*ends)/1000;
      choices.push({rotated, columns, rows, rolls, used, billed:used/(1-loss/100)});
    }
    if (row.rotation !== 'rotated') candidate(false,w,h);
    if (row.rotation !== 'normal') candidate(true,h,w);
    if (!choices.length) throw new Error('余白を含めた使用部分がロール幅・全長に収まりません。');
    choices.sort((a,b)=>a.billed-b.billed || a.rolls-b.rolls || Number(a.rotated)-Number(b.rotated));
    return choices[0];
  }

  function materialCost(row, quantity) {
    const sheetPrice = price(row.price);
    if (row.mode === 'flat') return {cost:ceilYen(sheetPrice),detail:'見積内で固定（数量変更の影響なし）'};
    if (row.mode === 'rollManual' || row.mode === 'rollAuto') {
      const rollLength = positive(row.rollLength, 'ロール全長 (m)');
      const unitRate = sheetPrice / rollLength;
      if (row.mode === 'rollManual') {
        const length = positive(row.manualLength, '実使用長 (m)');
        if (!['lot','unit'].includes(row.lengthBasis)) throw new Error('使用長の適用単位を選択してください。');
        const total = row.lengthBasis === 'unit' ? length*quantity : length;
        return {cost:ceilYen(total*unitRate), detail:displayNumber(total,6)+' m × '+displayNumber(unitRate,4)+' 円/m（'+(row.lengthBasis==='unit'?'製品1個ごと':'製品明細全体で固定')+'）'};
      }
      const units = quantity * qty(row.pieces, '製品1個あたりの使用片数');
      const layout = rollLayout(row,units,rollLength);
      return {cost:ceilYen(layout.billed*unitRate),detail:
        (layout.rotated?'90°回転':'回転なし')+'・横'+layout.columns+'片 × '+layout.rows+'列'+
        (layout.rolls>1?'（'+layout.rolls+'巻に分かれる）':'')+' ｜ 実使用 '+displayNumber(layout.used,6)+' m'+
        (Number(row.loss)>0?'・ロス込 '+displayNumber(layout.billed,6)+' m':'')+' × '+displayNumber(unitRate,4)+' 円/m',layout};
    }
    const pieces = row.mode === 'fixed' ? 1 : qty(row.pieces, '製品1個あたりの使用数');
    const units = quantity * pieces;
    if (row.mode === 'piece') {
      const pack = qty(row.packQuantity, '購入単位の入数');
      return {cost:ceilYen(sheetPrice/pack*units), detail:units+' 個 × '+displayNumber(sheetPrice/pack,4)+' 円/個（'+pack+' 個入りを按分）'};
    }
    if (row.mode === 'sqm') {
      const h = positive(row.partH,'使用部分の縦寸法'), w = positive(row.partW,'使用部分の横寸法');
      const loss = requiredNumber(row.loss,'材料ロス率',{max:95});
      const area = h*w*units/1000000/(1-loss/100);
      return {cost:ceilYen(sheetPrice*area),detail:displayNumber(area,6)+' m² × '+displayNumber(sheetPrice,4)+' 円/m²（ロス込）'};
    }
    if (row.mode === 'area') {
      const sh = positive(row.stockH, '材料の縦寸法'), sw = positive(row.stockW, '材料の横寸法');
      const h = positive(row.partH, '使用部分の縦寸法'), w = positive(row.partW, '使用部分の横寸法');
      const loss = requiredNumber(row.loss, '材料ロス率', { max: 95 });
      if (!((h <= sh && w <= sw) || (h <= sw && w <= sh))) throw new Error('使用部分が材料寸法に収まりません。');
      const usedSheets = units * h * w / (sh * sw * (1 - loss / 100));
      return { cost: ceilYen(sheetPrice * usedSheets), detail: '面積比 ' + (usedSheets / units * 100).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + '%／使用片' };
    }
    if (row.mode === 'yield' || row.mode === 'sheet') {
      const count = qty(row.yield, '1枚からの取り数');
      const usedSheets = row.mode === 'sheet' ? Math.ceil(units / count) : units / count;
      return { cost: ceilYen(sheetPrice * usedSheets), detail: row.mode === 'sheet' ? usedSheets + ' 枚分を計上' : count + ' 個取り・使用分按分' };
    }
    if (row.mode === 'fixed') {
      const sheets = qty(row.sheets, '使用板枚数');
      return { cost: ceilYen(sheetPrice * sheets), detail: sheets + ' 枚（固定）' };
    }
    throw new Error('材料の計算方法を選択してください。');
  }
  function operationCost(row, quantity, designs) {
    const amount = requiredNumber(row.amount, '使用量・作業量');
    const rate = price(row.rate);
    const scale = { lot: 1, design: designs, unit: quantity }[row.basis];
    if (!scale) throw new Error('加工費の適用範囲を選択してください。');
    return { cost: ceilYen(amount * rate * scale), detail: [amount, row.unit, '×', scale, row.basis === 'unit' ? '個' : row.basis === 'design' ? '種類' : '一式'].join(' ') };
  }
  // Largest-remainder allocation guarantees displayed product totals add to the quote total.
  function allocate(total, weights) {
    const sum = weights.reduce((a,b) => a+b, 0);
    if (total === 0) return weights.map(() => 0);
    const portions = weights.map((w,i) => ({ i, exact: total * (sum ? w/sum : 1/weights.length) }));
    // exact shares are < LIMIT. Clamp any floating-point undershoot in the remainder.
    const result = portions.map(p => Math.floor(p.exact));
    const residual = total - result.reduce((a,b) => a+b, 0);
    const ranked = portions.sort((a,b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)) || a.i-b.i);
    for (let j=0; j<residual; j++) result[ranked[j % ranked.length].i]++;
    for (let j=0; j>residual; j--) {
      const i = ranked[ranked.length - 1 - ((-j) % ranked.length)].i;
      if (result[i]>0) result[i]--;
    }
    return result;
  }
  function quote(state, scenario = null) {
    const errors = [], products = [], detail = {};
    const record = (key, fn, label) => {
      try { const data = fn(); detail[key] = data; return data.cost; }
      catch (e) { detail[key] = { error: e.message }; errors.push(label + '：' + e.message); return 0; }
    };
    for (const [index, p] of state.products.entries()) {
      const label = '製品 ' + (index+1);
      const summary = { id:p.id, name:p.name.trim() || label, quantity:0, material:0, setup:0, process:0, other:0, subtotal:0 };
      products.push(summary);
      try {
        const quantity = qty(scenario?.id === p.id ? scenario.quantity : p.quantity);
        const designs = qty(p.designs, 'データ種類数');
        if (designs > quantity) throw new Error('データ種類数は製作数量以下にしてください。');
        summary.quantity = quantity;
        if (!p.materials.length && !p.operations.length) throw new Error('材料または加工明細を追加してください。');
        p.materials.forEach((r,i) => { summary.material += record(r.id, () => materialCost(r,quantity), label + ' 材料' + (i+1)); });
        p.operations.forEach((r,i) => {
          const cat = ['setup','process','other'].includes(r.category) ? r.category : 'other';
          summary[cat] += record(r.id, () => operationCost(r,quantity,designs), label + ' 加工' + (i+1));
        });
        summary.subtotal = ceilYen(summary.material+summary.setup+summary.process+summary.other);
      } catch (e) { errors.push(label + '：' + e.message); }
    }
    if (!state.products.length) errors.push('製品を追加してください。');
    const categories = Object.fromEntries(['material','setup','process','other'].map(k => [k, products.reduce((a,p) => a+p[k],0)]));
    const result = { errors, products, detail, categories, valid:false };
    try {
      const subtotal = ceilYen(products.reduce((a,p) => a+p.subtotal,0));
      const overheadRate = requiredNumber(state.overheadRate,'管理費率',{max:100});
      const margin = requiredNumber(state.margin,'目標利益率',{max:95});
      const overhead = ceilYen(subtotal*overheadRate/100);
      const cost = ceilYen(subtotal+overhead);
      const min = requiredNumber(state.minimum,'最低受注金額',{max:LIMIT,integer:true});
      const rounding = requiredNumber(state.rounding,'端数処理',{min:1,max:10000,integer:true});
      const recommended = ceilYen(Math.max(min, cost*100/(100-margin))/rounding) * rounding;
      if (recommended > LIMIT) throw new Error('販売価格が計算可能な範囲を超えています。');
      const override = !scenario && String(state.override ?? '').trim() !== '';
      const sale = override ? requiredNumber(state.override,'手動販売価格',{max:LIMIT,integer:true}) : recommended;
      if (errors.length) return result;
      const costs = allocate(cost, products.map(p => p.subtotal));
      const prices = allocate(sale, cost ? costs : products.map(p => p.quantity));
      products.forEach((p,i) => { p.totalCost = costs[i]; p.sale = prices[i]; p.profit = p.sale-p.totalCost; });
      Object.assign(result, {valid:true, subtotal, overhead, cost, recommended, sale, profit:sale-cost,
        profitRate:sale ? (sale-cost)/sale*100 : null, override, belowMin:sale<min, minimumApplied: recommended>ceilYen((cost*100/(100-margin))/rounding)*rounding });
    } catch (e) { errors.push(e.message); }
    return result;
  }
  root.HikariEstimateMath = Object.freeze({ quote, materialCost, operationCost, allocate, rollLayout });
})(typeof window !== 'undefined' ? window : globalThis);
