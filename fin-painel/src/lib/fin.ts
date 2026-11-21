import { CATEGORIES, getCategory } from '../data/categories';
import type { CategoryId, Transaction, TxDraft } from '../types';
import type { FinIntent } from './api';
import { isValidISODate, monthKey, normalizeText, roundCents, toLocalISO } from './format';
import { groupToDraft, isIncompleteGroup } from './installments';

/**
 * Regras do Fin no app: a IA (n8n) só interpreta a mensagem; aqui a intenção vira
 * lançamento, consulta ou correção, sempre com os dados que o app já tem carregados.
 */

const BY_NAME = new Map<string, CategoryId>(CATEGORIES.map((c) => [c.name.toLowerCase(), c.id]));
const categoryId = (name?: string | null): CategoryId => BY_NAME.get(String(name ?? '').toLowerCase()) ?? 'outros';
const today = () => toLocalISO(new Date()).slice(0, 10);

export function intentToDraft(insert: NonNullable<FinIntent['insert']>): TxDraft {
  return {
    description: insert.description,
    amount: insert.amount,
    type: insert.type,
    category: categoryId(insert.category),
    date: isValidISODate(insert.date) ? insert.date : today(),
    installments: Math.max(1, insert.installments || 1),
  };
}

/** Último lançamento registrado (pelo momento de criação, não pela data do gasto). */
export function lastRegistered(txs: readonly Transaction[]): Transaction | null {
  let last: Transaction | null = null;
  for (const t of txs) if (!last || t.createdAt > last.createdAt) last = t;
  // Numa compra parcelada todas as parcelas nascem juntas: devolve a 1ª
  if (last?.groupId) {
    const first = txs.filter((t) => t.groupId === last!.groupId).sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0))[0];
    return first ?? last;
  }
  return last;
}

/** Campos pedidos que não dá para mudar: valor/data de uma compra parcelada com parcelas excluídas. */
export function blockedEdits(group: readonly Transaction[], edit: NonNullable<FinIntent['edit']>): string[] {
  if (!isIncompleteGroup(group)) return [];
  const out: string[] = [];
  if (edit.amount != null) out.push('valor');
  if (edit.date != null) out.push('data');
  return out;
}

/** Rascunho do último lançamento com as correções pedidas. Em compra parcelada, vale para a compra inteira. */
export function applyEdit(tx: Transaction, group: readonly Transaction[], edit: NonNullable<FinIntent['edit']>): TxDraft {
  const base: TxDraft = group.length > 1 || isIncompleteGroup(group) ? groupToDraft(group) : { ...tx };
  const locked = isIncompleteGroup(group); // parcelas excluídas: valor e data ficam como estão
  return {
    ...base,
    description: edit.description ?? base.description,
    amount: locked ? base.amount : edit.amount ?? base.amount,
    date: locked ? base.date : isValidISODate(edit.date) ? edit.date : base.date,
    category: edit.category ? categoryId(edit.category) : base.category,
    type: edit.type ?? base.type,
  };
}

export interface QueryGroup { label: string; value: number; count: number; color?: string }

export interface QueryResult {
  from: string;
  to: string;
  type: 'income' | 'expense' | 'all';
  count: number;
  income: number;
  expense: number;
  /** Total que responde a pergunta: saídas, entradas ou saldo. */
  total: number;
  groups: QueryGroup[];
  /** Maior lançamento do recorte (ex.: "a corrida mais cara"). */
  biggest: Transaction | null;
  /** Só em group_by "list": os lançamentos do recorte, do mais recente ao mais antigo (até LIST_MAX). */
  items?: Transaction[];
}

/** O card fica guardado no aparelho com a conversa: lista longa não vai inteira (o resto está em Lançamentos). */
const LIST_MAX = 30;


export function runQuery(txs: readonly Transaction[], q: NonNullable<FinIntent['query']>): QueryResult {
  // Defensivo: período inválido cai no mês atual (dia 1 até hoje)
  const hoje = today();
  let from = isValidISODate(q.from) ? q.from : hoje.slice(0, 8) + '01';
  let to = isValidISODate(q.to) ? q.to : hoje;
  if (from > to) [from, to] = [to, from];
  const cats = new Set((q.categories ?? []).map(categoryId));
  const text = q.text ? normalizeText(q.text) : '';
  const inRange = txs.filter((t) => {
    const d = t.date.slice(0, 10);
    return d >= from && d <= to && (q.type === 'all' || t.type === q.type);
  });
  const byCategory = (t: Transaction) => !cats.size || cats.has(t.category);
  const byText = (t: Transaction) => !text || normalizeText(t.description).includes(text);
  // A palavra-chave manda: se "uber" e Transporte não casarem juntos, vale só a palavra
  let list = inRange.filter((t) => byCategory(t) && byText(t));
  if (!list.length && text) list = inRange.filter(byText);

  let income = 0;
  let expense = 0;
  for (const t of list) t.type === 'income' ? (income += t.amount) : (expense += t.amount);
  const total = q.type === 'income' ? income : q.type === 'expense' ? expense : income - expense;

  const map = new Map<string, QueryGroup>();
  if (q.group_by === 'category' || q.group_by === 'month') {
    for (const t of list) {
      if (q.type === 'all' && q.group_by === 'category' && t.type === 'income') continue; // "onde gastei": só saídas
      const key = q.group_by === 'category' ? t.category : monthKey(t.date);
      const g = map.get(key) ?? {
        label: q.group_by === 'category' ? getCategory(t.category).name : key,
        value: 0,
        count: 0,
        color: q.group_by === 'category' ? getCategory(t.category).color : undefined,
      };
      g.value += t.amount;
      g.count += 1;
      map.set(key, g);
    }
  }
  const groups = [...map.values()].map((g) => ({ ...g, value: roundCents(g.value) }));
  groups.sort((a, b) => (q.group_by === 'month' ? a.label.localeCompare(b.label) : b.value - a.value));

  const biggest = list.reduce<Transaction | null>((a, t) => (!a || t.amount > a.amount ? t : a), null);
  const items = q.group_by === 'list'
    ? [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, LIST_MAX)
    : undefined;
  return { from, to, type: q.type, count: list.length, income: roundCents(income), expense: roundCents(expense), total: roundCents(total), groups, biggest, items };
}
