import type { Bill, BillDraft, CategoryId, Transaction } from '../types';
import { addMonths, monthKey, normalizeText, roundCents } from './format';

/**
 * Contas fixas: o que se repete todo mês. Aqui ficam
 * - a comparação de nomes ("Conta de Internet da CLARO" = "Internet Claro"),
 * - a situação de cada conta no mês (paga, a vencer, atrasada),
 * - as sugestões tiradas do histórico,
 * - a previsão do saldo no fim do mês.
 */

const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'para', 'pra', 'com', 'no', 'na', 'meu', 'minha']);

/** Palavras significativas de uma descrição, sem acento, caixa ou preposições. */
export function billWords(description: string): string[] {
  return normalizeText(description)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !STOP.has(w));
}

/** O lançamento paga a conta? Pelo vínculo direto ou porque contém todas as palavras do nome da conta. */
export function paysBill(tx: Transaction, bill: Bill): boolean {
  if (tx.billId) return tx.billId === bill.id;
  if (tx.type !== bill.type || tx.installments >= 2) return false;
  const words = new Set(billWords(tx.description));
  const need = billWords(bill.description);
  return need.length > 0 && need.every((w) => words.has(w));
}

function sameName(a: string, b: string): boolean {
  const wa = billWords(a);
  const wb = billWords(b);
  const has = (all: string[], some: string[]) => some.length > 0 && some.every((w) => all.includes(w));
  return has(wa, wb) || has(wb, wa);
}

const daysIn = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

/** Data prevista da conta no mês (dia 31 vira o último dia em meses curtos). */
export function dueDate(bill: Bill, key: string): string {
  return `${key}-${String(Math.min(bill.day, daysIn(key))).padStart(2, '0')}`;
}

export interface BillStatus {
  bill: Bill;
  due: string;
  /** Lançamento deste mês que paga a conta. */
  paid: Transaction | null;
  /** Ainda não paga e a data prevista já passou. */
  late: boolean;
}

/** Situação de cada conta fixa ativa no mês `key`, na ordem: atrasadas, a vencer (por data), pagas. */
export function billsForMonth(bills: readonly Bill[], txs: readonly Transaction[], key: string, today: string): BillStatus[] {
  const monthTx = txs.filter((t) => monthKey(t.date) === key);
  const used = new Set<string>();
  const out = bills
    .filter((b) => !b.ignored)
    .sort((a, b) => a.day - b.day)
    .map((bill) => {
      const paid = monthTx.find((t) => !used.has(t.id) && paysBill(t, bill)) ?? null;
      if (paid) used.add(paid.id);
      const due = dueDate(bill, key);
      return { bill, due, paid, late: !paid && due < today };
    });
  const rank = (s: BillStatus) => (s.paid ? 2 : s.late ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.due.localeCompare(b.due));
}

export interface MonthForecast {
  /** Saldo previsto no último dia do mês. */
  net: number;
  /** Contas fixas de saída ainda não pagas. */
  billsToPay: number;
  /** Contas fixas de entrada ainda não recebidas (ex.: salário). */
  billsToReceive: number;
  /** Lançamentos já gravados com data futura neste mês (parcelas). */
  scheduledOut: number;
  scheduledIn: number;
}

/** Saldo até hoje + o que já está agendado no mês + contas fixas que ainda faltam. */
export function forecastMonth(netSoFar: number, statuses: readonly BillStatus[], txs: readonly Transaction[], key: string, today: string): MonthForecast {
  let billsToPay = 0;
  let billsToReceive = 0;
  for (const s of statuses) {
    if (s.paid) continue;
    if (s.bill.type === 'expense') billsToPay += s.bill.amount;
    else billsToReceive += s.bill.amount;
  }
  let scheduledOut = 0;
  let scheduledIn = 0;
  for (const t of txs) {
    if (monthKey(t.date) !== key || t.date.slice(0, 10) <= today) continue;
    if (t.type === 'expense') scheduledOut += t.amount;
    else scheduledIn += t.amount;
  }
  return {
    net: roundCents(netSoFar + scheduledIn - scheduledOut + billsToReceive - billsToPay),
    billsToPay: roundCents(billsToPay),
    billsToReceive: roundCents(billsToReceive),
    scheduledOut: roundCents(scheduledOut),
    scheduledIn: roundCents(scheduledIn),
  };
}

/** Categorias que costumam ser contas fixas. */
const FIXED_EXPENSE: ReadonlySet<CategoryId> = new Set(['contas', 'assinaturas', 'educacao', 'saude', 'servicos']);
const FIXED_INCOME: ReadonlySet<CategoryId> = new Set(['salario', 'vrva', 'vt']);
/** Nessas, duas vezes nos últimos três meses já basta para sugerir (assinatura nova). */
const QUICK: ReadonlySet<CategoryId> = new Set(['contas', 'assinaturas']);

/**
 * Sugestões tiradas do histórico: o que apareceu em pelo menos 3 dos últimos 6 meses fechados
 * (ou 2 dos últimos 3, para contas e assinaturas), no máximo uma vez por mês em média,
 * e que continua aparecendo. Ignora o que já é conta fixa ou já foi recusado.
 */
export function suggestBills(txs: readonly Transaction[], bills: readonly Bill[], currentKey: string): BillDraft[] {
  const last6 = Array.from({ length: 6 }, (_, i) => addMonths(currentKey, -1 - i));
  const last3 = new Set(last6.slice(0, 3));
  const recent = new Set([currentKey, ...last6.slice(0, 2)]);
  const window = new Set([currentKey, ...last6]);

  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    if (t.installments >= 2 || !window.has(monthKey(t.date))) continue;
    const fixed = t.type === 'expense' ? FIXED_EXPENSE : FIXED_INCOME;
    if (!fixed.has(t.category)) continue;
    const key = `${t.type}|${billWords(t.description).join(' ')}`;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }

  const out: BillDraft[] = [];
  for (const list of groups.values()) {
    const closed = list.filter((t) => monthKey(t.date) !== currentKey);
    const months = new Set(closed.map((t) => monthKey(t.date)));
    const in3 = [...months].filter((m) => last3.has(m)).length;
    const latest = [...list].sort((a, b) => b.date.localeCompare(a.date))[0];
    const enough = months.size >= 3 || (QUICK.has(latest.category) && in3 >= 2);
    const oncePerMonth = closed.length <= months.size * 1.5;
    const stillActive = list.some((t) => recent.has(monthKey(t.date)));
    if (!enough || !oncePerMonth || !stillActive) continue;
    // Já é conta fixa (ou foi recusada) se um nome contém todas as palavras do outro
    if (bills.some((b) => b.type === latest.type && sameName(b.description, latest.description))) continue;
    const days = closed.map((t) => Number(t.date.slice(8, 10))).sort((a, b) => a - b);
    out.push({
      description: latest.description,
      amount: latest.amount,
      day: days[Math.floor(days.length / 2)] ?? Number(latest.date.slice(8, 10)),
      category: latest.category,
      type: latest.type,
      ignored: false,
    });
  }
  return out.sort((a, b) => a.day - b.day);
}
