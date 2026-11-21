import type { CategoryId, Transaction } from '../types';
import { addMonths, dayKey, monthKey, roundCents } from './format';

export interface Totals {
  income: number;
  expense: number;
  net: number;
  count: number;
}

export interface MonthPoint extends Totals {
  key: string;
}

export interface CategoryShare {
  category: CategoryId;
  total: number;
  pct: number;
  count: number;
}


/** Consolida entradas, saídas e saldo líquido de um conjunto de transações. */
export function summarize(txs: readonly Transaction[]): Totals {
  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (t.type === 'income') income += t.amount;
    else expense += t.amount;
  }
  return { income: roundCents(income), expense: roundCents(expense), net: roundCents(income - expense), count: txs.length };
}

/**
 * Série mensal para o gráfico de evolução, terminando em `endKey` (inclusive).
 * Meses sem movimentação aparecem zerados para manter o eixo contínuo.
 */
export function monthlySeries(txs: readonly Transaction[], endKey: string, months: number): MonthPoint[] {
  const buckets = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = monthKey(t.date);
    const list = buckets.get(k);
    if (list) list.push(t);
    else buckets.set(k, [t]);
  }
  const out: MonthPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const key = addMonths(endKey, -i);
    out.push({ key, ...summarize(buckets.get(key) ?? []) });
  }
  return out;
}

/** Distribuição das despesas por categoria, ordenada da maior para a menor. */
export function expensesByCategory(txs: readonly Transaction[]): CategoryShare[] {
  const map = new Map<CategoryId, { total: number; count: number }>();
  let grand = 0;
  for (const t of txs) {
    if (t.type !== 'expense') continue;
    const cur = map.get(t.category) ?? { total: 0, count: 0 };
    cur.total += t.amount;
    cur.count += 1;
    map.set(t.category, cur);
    grand += t.amount;
  }
  return [...map.entries()]
    .map(([category, v]) => ({ category, total: roundCents(v.total), count: v.count, pct: grand ? v.total / grand : 0 }))
    .sort((a, b) => b.total - a.total);
}

export function groupByDay(txs: readonly Transaction[]): Map<string, Transaction[]> {
  const map = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = dayKey(t.date);
    const list = map.get(k);
    if (list) list.push(t);
    else map.set(k, [t]);
  }
  return map;
}

export const sortByDateDesc = (txs: readonly Transaction[]): Transaction[] =>
  [...txs].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt.localeCompare(a.createdAt)));

export function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    // Fora de contexto seguro não há randomUUID; o servidor só aceita UUID como id de compra
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
}

export interface CategoryHistory {
  /** Soma do gasto na janela. */
  total: number;
  /** Em quantos meses da janela houve gasto na categoria. */
  activeMonths: number;
}

export interface CategoryAverage {
  byCategory: Map<CategoryId, CategoryHistory>;
  /** Quantos meses entraram na conta (até 12; menos se o histórico for mais curto). */
  months: number;
}

/**
 * Histórico de gasto por categoria nos 12 meses fechados antes de `refMonth`.
 * Meses anteriores ao primeiro lançamento não contam (para não diluir a média).
 */
export function monthlyAverageByCategory(txs: readonly Transaction[], refMonth: string, maxMonths = 12): CategoryAverage {
  let first: string | null = null;
  for (const t of txs) {
    const k = monthKey(t.date);
    if (!first || k < first) first = k;
  }
  const keys: string[] = [];
  for (let i = 1; i <= maxMonths; i++) {
    const k = addMonths(refMonth, -i);
    if (!first || k < first) break;
    keys.push(k);
  }
  const byCategory = new Map<CategoryId, CategoryHistory>();
  const seen = new Map<CategoryId, Set<string>>();
  const window = new Set(keys);
  for (const t of txs) {
    const k = monthKey(t.date);
    if (t.type !== 'expense' || !window.has(k)) continue;
    const h = byCategory.get(t.category) ?? { total: 0, activeMonths: 0 };
    h.total += t.amount;
    byCategory.set(t.category, h);
    const months = seen.get(t.category) ?? new Set<string>();
    months.add(k);
    seen.set(t.category, months);
  }
  for (const [id, h] of byCategory) h.activeMonths = seen.get(id)?.size ?? 0;
  return { byCategory, months: keys.length };
}

export interface VersusAverage {
  /** Valor de referência: média mensal (regular) ou o que costuma gastar quando aparece (ocasional). */
  average: number;
  /** regular: aparece em pelo menos metade dos meses; occasional: aparece de vez em quando. */
  basis: 'regular' | 'occasional';
  /** below: ainda abaixo; above: já passou; even: até 5% de diferença. */
  kind: 'below' | 'above' | 'even';
  /** Diferença em relação à referência, em fração (0,12 = 12%). */
  pct: number;
  /** Quantas vezes a referência (2,4 = 2,4×). */
  ratio: number;
}

/**
 * Compara o gasto do mês com o histórico da categoria.
 * Categoria regular: contra a média mensal. Ocasional (menos da metade dos meses):
 * contra a média dos meses em que ela apareceu, para um gasto raro não virar "+10.000%".
 */
export function compareToAverage(value: number, history: CategoryHistory | undefined, months: number): VersusAverage | null {
  if (!history || history.activeMonths === 0 || months === 0) return null;
  const basis = history.activeMonths * 2 >= months ? 'regular' : 'occasional';
  const average = history.total / (basis === 'regular' ? months : history.activeMonths);
  if (!(average > 0)) return null;
  const ratio = value / average;
  const diff = ratio - 1;
  const kind = Math.abs(diff) < 0.05 ? 'even' : diff > 0 ? 'above' : 'below';
  return { average, basis, kind, pct: Math.abs(diff), ratio };
}
