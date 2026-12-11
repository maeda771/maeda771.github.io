const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const budget = vm.createContext({ structuredClone });
vm.runInContext(readFileSync(path.join(__dirname, '..', 'budget.js'), 'utf8'), budget);

const records = [
  { date: '2026-11-20', cost: 1000 },
  { date: '2026-12-01', cost: 500 },
  { date: '2026-12-02', cost: 700, fund: 'savings' },
];

test('a December change preserves earlier savings and applies to the whole month', () => {
  const state = { budget: 300, records };
  assert.equal(budget.availableSavings(state, '2026-12'), 7300);
  budget.setMonthlyBudget(state, '2026-12', 350);
  assert.equal(budget.availableSavings(state, '2026-12'), 7300);
  assert.equal(budget.monthlyStats(state, '2026-12-11')[0].balance, 3350);
  assert.equal(budget.monthlyStats(state, '2026-12-11')[1].balance, 8000);
  assert.equal(budget.savingsSpent(state.records), 700);
});

test('same-month edits replace that rate, and rates carry across years', () => {
  const state = { budget: 300 };
  budget.setMonthlyBudget(state, '2026-12', 350);
  budget.setMonthlyBudget(state, '2026-12', 360);
  assert.equal(budget.budgetForMonth(state, '2027-01'), 360);
  budget.setMonthlyBudget(state, '2027-01', 400);
  assert.equal(budget.budgetForMonth(state, '2026-12'), 360);
  assert.equal(budget.budgetForMonth(state, '2027-02'), 400);
  assert.equal(Object.keys(state.budgetHistory.changes).length, 2);
});

test('month lengths cover December and Gregorian leap-year rules', () => {
  for (const [month, days] of [
    ['2026-12', 31], ['2027-04', 30], ['2028-02', 29], ['2100-02', 28], ['2000-02', 29],
  ]) assert.equal(budget.budgetMonthDays(month), days);
});

test('legacy migration is explicit and idempotent', () => {
  const state = { budget: 350 };
  assert.equal(budget.budgetForMonth(state, '2026-07'), 350);
  assert.equal(budget.importBudgetHistory(state, '2026-07', 300, '2026-12', '2026-12'), true);
  assert.equal(budget.importBudgetHistory(state, '2026-07', 200, '2026-12', '2026-12'), false);
  assert.equal(budget.budgetForMonth(state, '2026-07'), 300);
  assert.equal(budget.budgetForMonth(state, '2026-11'), 300);
  assert.equal(budget.budgetForMonth(state, '2026-12'), 350);
});

test('backup restoration retains stored history and protects months absent from older backups', () => {
  const state = { budget: 300 };
  budget.setMonthlyBudget(state, '2026-12', 350);
  const backup = JSON.parse(JSON.stringify(state));
  budget.setMonthlyBudget(state, '2027-01', 400);
  budget.restoreBudgetHistory(backup, state, '2027-01');
  assert.equal(budget.budgetForMonth(backup, '2026-12'), 350);
  assert.equal(backup.budget, 400);
  const legacy = { budget: 520 };
  budget.restoreBudgetHistory(legacy, state, '2027-01');
  assert.deepEqual(legacy.budgetHistory.changes, { '2026-12': 350, '2027-01': 400 });
  assert.equal(legacy.budget, 400);
});

test('sync protection rejects absent or incomplete history and permits a compatible update', () => {
  const state = { budget: 300 };
  budget.setMonthlyBudget(state, '2026-12', 350);
  budget.setMonthlyBudget(state, '2027-01', 400);
  assert.equal(budget.preservesBudgetHistory({ budget: 400 }, state), false);
  const incomplete = { budgetHistory: { base: 300, changes: { '2027-01': 400 } } };
  assert.equal(budget.preservesBudgetHistory(incomplete, state), false);
  const next = structuredClone(state);
  budget.setMonthlyBudget(next, '2027-01', 410);
  assert.equal(budget.preservesBudgetHistory(next, state), true);
});
