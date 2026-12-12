const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

let sequence = 0;
const context = vm.createContext({
  structuredClone, uid: () => 'id-' + ++sequence,
  dateNow: () => '2026-12-12',
  foodKey: ({ name, unit }) => name + '|' + unit,
});
for (const file of ['planner.js', 'pantry.js', 'shopping.js']) {
  vm.runInContext(readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
}

const egg = qty => ({ name: '卵', unit: '個', qty });
const plan = (date, qty) => ({ date, status: 'pending', ingredients: [egg(qty)] });
const buy = (id, purchaseDate, useUntil, qty = 10, packageQty = 10) => ({
  ...egg(qty), id, purchaseDate, useFrom: purchaseDate, useUntil, packageQty, version: id, purchased: false,
});
const base = () => ({ records: [], stocks: [], fixedItems: [], plans: [], shoppingPlans: [] });
const forecast = state => context.shoppingForecast(state, '2026-12-12');

test('pre-purchase use, pack rounding and surplus are allocated only once', () => {
  const state = {
    ...base(),
    stocks: [{ ...egg(3), remaining: 3, date: '2026-12-11' }],
    shoppingPlans: [buy('one', '2026-12-13', '2026-12-15'), buy('two', '2026-12-16', '2026-12-18')],
    plans: [plan('2026-12-12', 1), plan('2026-12-14', 6), plan('2026-12-17', 8)],
  };
  for (const item of [...state.stocks, ...state.shoppingPlans, ...state.plans.flatMap(p => p.ingredients)]) {item.name = '乾麺'; item.storageMethod = '常温';}
  const result = forecast(state);
  assert.equal(result.get('one').needed, 6);
  assert.equal(result.get('one').stock, 2);
  assert.equal(result.get('one').shortage, 4);
  assert.equal(result.get('one').suggested, 10);
  assert.equal(result.get('two').stock, 0);
  assert.equal(result.get('two').projected, 6);
  assert.equal(result.get('two').shortage, 2);
});

test('overlapping windows, skipped plans, unknown packaging and purchase check retain independent meaning', () => {
  const state = {
    ...base(),
    stocks: [{ ...egg(1), remaining: 1, date: '2026-12-12', storageMethod:'冷蔵' }],
    shoppingPlans: [buy('one','2026-12-12','2026-12-15',5,null), buy('two','2026-12-13','2026-12-16',5,null)],
    plans: [plan('2026-12-14',3), {...plan('2026-12-15',40),status:'skipped'}, plan('2026-12-16',2)],
  };
  const result = forecast(state);
  assert.equal(result.get('one').shortage, 2);
  assert.equal(result.get('one').suggested, null);
  assert.equal(result.get('two').needed, 2);
  assert.equal(result.get('two').stock, 0);
  state.shoppingPlans[0].purchased = true;
  assert.equal(forecast(state).has('one'), false);
  assert.equal(forecast(state).get('two').shortage, 4);
  assert.equal(state.stocks[0].remaining, 1);
});

test('command revision, duplication, purchased state and item version are guarded', () => {
  const state = base();
  const item = buy('one','2026-12-12','2026-12-15');
  const { id, version, purchased, ...draft } = item;
  assert.throws(() => context.applyShoppingCommand(state, { baseRevision: 'old', items: [draft] }, 'new'));
  const payload = { baseRevision: 'new', items: [draft] };
  context.applyShoppingCommand(state, payload, 'new');
  assert.throws(() => context.applyShoppingCommand(state, payload, 'new'));
  const saved = state.shoppingPlans[0];
  const update = { ...draft, id: saved.id, expectedVersion: saved.version, qty: 20 };
  context.applyShoppingCommand(state, { ...payload, items: [update] }, 'new');
  assert.equal(state.shoppingPlans[0].qty, 20);
  assert.throws(() => context.applyShoppingCommand(state, { ...payload, items: [update] }, 'new'));
  state.shoppingPlans[0].purchased = true;
  update.expectedVersion = state.shoppingPlans[0].version;
  assert.throws(() => context.applyShoppingCommand(state, { ...payload, items: [update] }, 'new'));
});

test('subdividing a lot preserves stock, unit prices, confirmed opening and old lot references', () => {
  const lot = { id: 'milk', name: '牛乳', unit: 'ml', date: '2026-12-09', qty: 1000, remaining: 800,
    price: 300, storageMethod: '冷蔵', opened: { date: '2026-12-10', kind: 'confirmed' } };
  const state = { ...base(), stocks: [lot] };
  context.moveStockStorage(state, 'milk', '冷凍', '2026-12-12', 300);
  const [parent, child] = state.stocks;
  assert.equal(parent.id, 'milk');
  assert.equal(parent.remaining, 500);
  assert.equal(child.remaining, 300);
  assert.equal(child.storageMethod,'冷凍');
  assert.deepEqual({...child.opened},lot.opened);
  assert.equal(parent.price / parent.qty, child.price / child.qty);
  vm.runInContext('globalThis.db={records:[],stocks:[]}', context);
  assert.equal(context.stockReminder(child,'2026-12-12'), null);
  context.moveStockStorage(state,child.id,'冷蔵','2026-12-12',300);
  assert.equal(context.stockReminder(child,'2026-12-12').kind,'check');
});

test('legacy opening remains a labelled estimate and survives undo', () => {
  const lot = { id:'m', name:'牛乳', date:'2026-12-09', qty:1000, remaining:800 };
  const state = { ...base(), stocks:[lot], records:[{ date:'2026-12-10', used:[{ stockId:'m',qty:200 }] }] };
  assert.equal(context.stockOpening(lot,state).kind,'estimated');
  const next = { ...state, records:[], stocks:[{ ...lot, remaining:1000 }] };
  context.retainStockOpenings(state,next);
  assert.equal(next.stocks[0].opened.date,'2026-12-10');
  assert.equal(lot.opened,undefined);
});

test('discard keeps lots and history and never restores discarded quantities', () => {
  const lot = { id:'m', qty:1000, remaining:800, price:300 };
  context.discardRemaining(lot,300);
  assert.equal(lot.remaining,500);
  assert.throws(() => context.discardRemaining(lot,501));
  assert.throws(() => context.discardRemaining(lot,-1));
  context.discardRemaining(lot,500);
  context.restoreStockUse(lot,200);
  assert.equal(lot.remaining,200);
  assert.equal(lot.price,300);
  assert.deepEqual(Object.keys(lot).sort(), ['discardedQty','id','price','qty','remaining']);
  assert.equal(context.preservesPantryState({ ...base(), stocks:[] },{...base(),stocks:[lot]}),false);
});

test('meal prep stock covers planned servings once and shortages use known ingredients', () => {
  const state = {
    ...base(),
    shoppingPlans: [buy('one','2026-12-12','2026-12-16')],
    batches: [{id:'batch',date:'2026-12-11',remaining:1,ingredients:[egg(2)]}],
    plans: [
      {date:'2026-12-13',batchId:'batch',servings:1},
      {date:'2026-12-14',batchId:'batch',servings:2},
    ],
  };
  assert.equal(forecast(state).get('one').needed,4);
  state.batches[0].remaining=0;
  assert.equal(forecast(state).get('one').needed,6);
});

test('switching an uncertain lot into cold storage does not establish past safety', () => {
  const lot = { id:'raw', name:'鶏胸肉', date:'2026-12-11', qty:200, remaining:200, price:180 };
  const state = { ...base(), stocks:[lot] };
  context.moveStockStorage(state, 'raw', '冷蔵', '2026-12-12', 200);
  assert.equal(context.stockReminder(lot,'2026-12-12',state).kind,'check');
  context.moveStockStorage(state, 'raw', '冷凍', '2026-12-12', 200);
  assert.match(context.stockReminder(lot,'2026-12-12',state).message,/冷凍前/);
});

test('refrigerated guidance begins at the requested date and is read-only', () => {
  const state = base();
  const lot = { date:'2026-12-08',remaining:1,storageMethod:'冷蔵',opened:{date:'2026-12-09',kind:'confirmed'} };
  for(const [name, fields, before, due] of [
    ['鶏胸肉',{opened:null},'2026-12-08','2026-12-09'],
    ['牛乳',{},'2026-12-11','2026-12-12'],
    ['明治ブルガリアヨーグルト',{},'2026-12-10','2026-12-11'],
    ['別のヨーグルト',{yogurtGuideDays:4},'2026-12-12','2026-12-13'],
    ['豆腐',{},'2026-12-09','2026-12-10'],
    ['缶詰',{openedStorageConfirmed:true},'2026-12-09','2026-12-10'],
    ['千切りキャベツ',{openedStorageConfirmed:true},'2026-12-09','2026-12-10'],
  ]){
    const input={...lot,name,...fields};
    const snapshot=JSON.stringify(input);
    assert.equal(context.stockReminder(input,before,state),null,name);
    assert.equal(context.stockReminder(input,due,state).reason,'use-guide',name);
    assert.equal(JSON.stringify(input),snapshot);
  }
  assert.equal(context.stockReminder({...lot,name:'缶詰'},'2026-12-10',state).kind,'check');
});

test('product dates take priority and differ from exceeded use guidance', () => {
  const state = base();
  const lot={name:'鶏胸肉',date:'2026-12-08',remaining:1,storageMethod:'冷蔵'};
  const packaged={...lot,productDate:'2026-12-13',productDateKind:'消費期限'};
  assert.equal(context.stockReminder(packaged,'2026-12-11',state),null);
  const expired=context.stockReminder(packaged,'2026-12-14',state);
  assert.equal(expired.reason,'product-date');
  assert.match(expired.message,/消費期限.*過ぎ/);
  const guide=context.stockReminder(lot,'2026-12-11',state);
  assert.equal(guide.reason,'use-guide');
  assert.match(guide.message,/使い切り目安.*過ぎ/);
});

test('partial freezing past the use guide and refreezing preserve the need to review', () => {
  const lot={id:'chicken',name:'鶏胸肉',date:'2026-12-08',qty:400,remaining:400,price:320,storageMethod:'冷蔵'};
  const state={...base(),stocks:[lot]};
  assert.equal(context.stockReminder(lot,'2026-12-12',state).kind,'guide');
  context.moveStockStorage(state,'chicken','冷凍','2026-12-12',150);
  const child=state.stocks[1];
  assert.equal(lot.remaining,250);
  assert.equal(child.remaining,150);
  assert.equal(child.storageHistory[0].reviewBeforeFreeze,true);
  assert.equal(context.stockReminder(child,'2026-12-12',state).kind,'check');
  context.moveStockStorage(state,child.id,'冷蔵','2026-12-12',150);
  context.moveStockStorage(state,child.id,'冷凍','2026-12-12',150);
  assert.equal(child.storageHistory.at(-1).reviewBeforeFreeze,true);
});

test('common canned food names use the container and refrigeration condition', () => {
  for(const name of ['サバ缶','ツナ缶','鯖缶','コーン缶']){
    const lot={name,date:'2026-12-10',remaining:1,storageMethod:'冷蔵',opened:{date:'2026-12-10',kind:'confirmed'}};
    assert.match(context.stockReminder(lot,'2026-12-11',base()).message,/清潔な別容器/);
    lot.openedStorageConfirmed=true;
    assert.equal(context.stockReminder(lot,'2026-12-11',base()).reason,'use-guide');
  }
});

test('forecast excludes uncertain and expired stock on the use date without editing stock', () => {
  const usable = {...egg(2), remaining:2,date:'2026-12-12',storageMethod:'冷蔵',productDate:'2026-12-20'};
  const expired = {...usable,remaining:5,productDate:'2026-12-13'};
  const unknown = {...usable,remaining:6,storageMethod:'不明'};
  const state={...base(),stocks:[usable,expired,unknown],shoppingPlans:[buy('one','2026-12-12','2026-12-15')],plans:[plan('2026-12-14',8)]};
  const before=JSON.stringify(state);
  const row=forecast(state).get('one');
  assert.equal(row.stock,2);
  assert.equal(row.shortage,6);
  assert.equal(row.storageReview,true);
  assert.equal(row.review,true);
  assert.equal(JSON.stringify(state),before);
});

test('refrigerated package surplus is not counted in a future window', () => {
  const state={...base(),shoppingPlans:[buy('one','2026-12-12','2026-12-14'),buy('two','2026-12-15','2026-12-17')],plans:[plan('2026-12-13',3),plan('2026-12-16',4)]};
  for(const name of ['ヨーグルト','ツナ缶']){
    for(const item of [...state.shoppingPlans,...state.plans.flatMap(p=>p.ingredients)])item.name=name;
    const row=forecast(state).get('two');
    assert.equal(row.projected,0);
    assert.equal(row.shortage,4);
    assert.equal(row.storageReview,true);
  }
});
