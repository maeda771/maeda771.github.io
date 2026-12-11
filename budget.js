'use strict';

function isBudgetMonth(month) {
  return typeof month==='string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

function isBudgetAmount(amount) {
  return Number.isFinite(amount) && amount>0;
}

function isBudgetHistory(history) {
  return !!history && isBudgetAmount(history.base)
    && !!history.changes && typeof history.changes==='object' && !Array.isArray(history.changes)
    && Object.entries(history.changes).every(([month,amount])=>isBudgetMonth(month)&&isBudgetAmount(amount));
}

function budgetForMonth(state,month) {
  const history=state.budgetHistory;
  if(!isBudgetHistory(history))return Number(state.budget);
  const change=Object.keys(history.changes).filter(start=>start<=month).sort().at(-1);
  return change?history.changes[change]:history.base;
}

function budgetMonthDays(month) {
  const end=new Date(month+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1,0);
  return end.getUTCDate();
}

function setMonthlyBudget(state,month,amount) {
  const history=state.budgetHistory??{base:Number(state.budget),changes:{}};
  state.budgetHistory={base:history.base,changes:{...history.changes,[month]:amount}};
  state.budget=budgetForMonth(state,month);
}

function importBudgetHistory(state,previousFrom,previousAmount,currentFrom,currentMonth) {
  if(state.budgetHistory || !isBudgetMonth(previousFrom) || !isBudgetMonth(currentFrom)
    || previousFrom>=currentFrom || currentFrom>currentMonth
    || !Number.isSafeInteger(previousAmount) || previousAmount<=0)return false;
  const currentAmount=Number(state.budget);
  state.budgetHistory={base:currentAmount,changes:{[previousFrom]:previousAmount,[currentFrom]:currentAmount}};
  return true;
}

function preservesBudgetHistory(candidate,source) {
  if(candidate?.budgetHistory!=null&&!isBudgetHistory(candidate.budgetHistory))return false;
  if(source?.budgetHistory==null)return true;
  if(!candidate?.budgetHistory||!isBudgetHistory(source.budgetHistory))return false;
  return Object.keys(source.budgetHistory.changes).every(month=>Object.hasOwn(candidate.budgetHistory.changes,month));
}

function restoreBudgetHistory(candidate,current,month) {
  const incoming=candidate.budgetHistory;
  const previous=current.budgetHistory;
  if(incoming!=null&&!isBudgetHistory(incoming))throw Error('予算変更履歴の形式が違います');
  if(previous && incoming){
    candidate.budgetHistory={base:incoming.base,changes:{...previous.changes,...incoming.changes}};
  }else if(previous){
    candidate.budgetHistory=structuredClone(previous);
  }
  if(candidate.budgetHistory)candidate.budget=budgetForMonth(candidate,month);
}

function monthlySpending(records,before,through){
  const totals=new Map();
  for(const record of records){
    if(record.fund==='savings'||(through&&record.date>through))continue;
    const month=record.date.slice(0,7);
    if(before&&month>=before)continue;
    totals.set(month,(totals.get(month)||0)+Number(record.cost));
  }
  return totals;
}
function pastSavings(state,month){
  const totals=monthlySpending(state.records,month);
  let total=0;
  for(const [month,cost] of totals)total+=budgetForMonth(state,month)*budgetMonthDays(month)-cost;
  return {count:totals.size,total};
}
function monthlyStats(state,today){
  const current=today.slice(0,7);
  const totals=monthlySpending(state.records,null,today);
  if(!totals.has(current))totals.set(current,0);
  return [...totals].sort(([a],[b])=>b.localeCompare(a)).map(([month,cost])=>{
    const days=month===current?Number(today.slice(8)):budgetMonthDays(month);
    return {month,cost,days,balance:budgetForMonth(state,month)*days-cost,average:cost/days,current:month===current};
  });
}
function savingsSpent(records){return records.filter(r=>r.fund==='savings').reduce((n,r)=>n+Number(r.cost),0)}
function availableSavings(state,month){return pastSavings(state,month).total-savingsSpent(state.records)}
