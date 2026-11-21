import type { Transaction, TxDraft } from '../types';
import { formatBRL, pad, parseLocal, roundCents } from './format';
import { uid } from './finance';

/**
 * Regras de parcelamento.
 *
 * Uma compra de R$ 1.500 em 5x vira 5 transações de R$ 300, uma em cada mês a
 * partir do mês da compra (1/5 no mês da compra, 2/5 no mês seguinte, ...).
 * Todas compartilham o mesmo `groupId`, o que permite editar/excluir a compra inteira.
 */

/**
 * Divide um valor em `n` parcelas em centavos exatos. A diferença de
 * arredondamento vai para a 1ª parcela, para que a soma seja sempre o total.
 */
export function splitAmount(total: number, n: number): number[] {
  n = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1; // 0/NaN/negativo = 1 parcela
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const parts = Array<number>(n).fill(base);
  parts[0] += cents - base * n;
  return parts.map((c) => c / 100);
}

/** Mesma data `offset` meses depois; dias inexistentes (31/02) caem no último dia do mês. */
export function shiftMonths(iso: string, offset: number): string {
  const d = parseLocal(iso);
  const target = new Date(d.getFullYear(), d.getMonth() + offset, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = Math.min(d.getDate(), lastDay);
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(day)}`;
}

/** Converte um rascunho em uma ou mais transações (uma por parcela). */
export function expandDraft(draft: TxDraft, createdAt = new Date().toISOString()): Transaction[] {
  const n = Number.isFinite(draft.installments) ? Math.max(1, Math.floor(draft.installments)) : 1;
  if (n < 2) return [{ ...draft, installments: 1, id: uid(), createdAt }];
  const groupId = uid();
  return splitAmount(draft.amount, n).map((amount, i) => ({
    ...draft,
    amount,
    date: shiftMonths(draft.date, i),
    installments: n,
    installmentIndex: i + 1,
    groupId,
    id: uid(),
    createdAt,
  }));
}

/** Nº de parcelas da compra: o maior `installments` do grupo (critério único para "faltam parcelas"). */
export function groupInstallments(parts: readonly Transaction[]): number {
  return parts.length ? Math.max(...parts.map((p) => p.installments)) : 0;
}

/** Compra parcelada a que faltam parcelas (o usuário excluiu "só esta parcela"): valor e data não podem ser refeitos. */
export function isIncompleteGroup(parts: readonly Transaction[]): boolean {
  return parts.length > 0 && parts.length < groupInstallments(parts);
}

/** Quantas parcelas foram excluídas (0 se a compra está completa). */
export function missingInstallments(parts: readonly Transaction[]): number {
  return isIncompleteGroup(parts) ? groupInstallments(parts) - parts.length : 0;
}

/** "1 parcela excluída" / "2 parcelas excluídas". */
export function missingLabel(missing: number): string {
  return `${missing} ${missing === 1 ? 'parcela excluída' : 'parcelas excluídas'}`;
}

/**
 * Estima o total original de uma compra a que faltam parcelas: a API não devolve as excluídas,
 * então soma as que restam + (as que faltam × o valor mais comum entre as restantes; em empate,
 * o da parcela de maior índice, que não leva a sobra de centavos da 1ª). Compra completa: soma exata.
 */
export function estimateGroupTotal(parts: readonly Transaction[]): number {
  const sum = roundCents(parts.reduce((acc, p) => acc + p.amount, 0));
  const missing = missingInstallments(parts);
  if (!missing) return sum;
  const sorted = [...parts].sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0));
  const count = new Map<number, number>();
  for (const p of sorted) count.set(roundCents(p.amount), (count.get(roundCents(p.amount)) ?? 0) + 1);
  let typical = sorted[sorted.length - 1].amount;
  let best = 0;
  for (const p of sorted) {
    const n = count.get(roundCents(p.amount)) ?? 0;
    if (n >= best) {
      best = n;
      typical = p.amount;
    }
  }
  return roundCents(sum + missing * typical);
}

/** Aplica só descrição, categoria e tipo a cada parcela, mantendo valor, data, índice, groupId e billId. */
export function applyGroupFields(
  parts: readonly Transaction[],
  fields: Pick<TxDraft, 'description' | 'category' | 'type'>,
): Transaction[] {
  return parts.map((p) => ({ ...p, description: fields.description, category: fields.category, type: fields.type }));
}

/**
 * Reconstrói o rascunho da compra inteira a partir das parcelas (valor total, data da 1ª).
 * Se faltam parcelas, é só um retrato: o valor é a soma das que restam e não deve ser regravado.
 */
export function groupToDraft(parts: readonly Transaction[]): TxDraft {
  const sorted = [...parts].sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0));
  const first = sorted[0];
  const total = roundCents(sorted.reduce((acc, t) => acc + t.amount, 0));
  const { id: _id, createdAt: _c, installmentIndex: _i, groupId: _g, ...rest } = first;
  return { ...rest, amount: total, installments: first.installments };
}

/** Texto da tag: "2/5" para parcelas registradas, "5x" para rascunhos ainda não divididos. */
export function installmentLabel(tx: Pick<Transaction, 'installments' | 'installmentIndex'>): string | null {
  if (tx.installments < 2) return null;
  return tx.installmentIndex ? `${tx.installmentIndex}/${tx.installments}` : `${tx.installments}x`;
}

/** "5x de R$ 300,00" — usado nas dicas do formulário. */
export function installmentSummary(total: number, n: number): string {
  const parts = splitAmount(total, n);
  const same = parts.every((p) => p === parts[parts.length - 1]);
  return same
    ? `${n}x de ${formatBRL(parts[0])}`
    : `1x de ${formatBRL(parts[0])} + ${n - 1}x de ${formatBRL(parts[n - 1])}`;
}

/** Compra parcelada que ainda tem parcelas por vir. */
export interface OpenPurchase {
  groupId: string;
  description: string;
  /** Valor de uma parcela. */
  monthly: number;
  /** Parcelas com data até hoje. */
  paid: number;
  installments: number;
  /** Mês (`YYYY-MM`) da última parcela. */
  endKey: string;
  /** Soma das parcelas que ainda vão vencer. */
  remaining: number;
}

/** Compras parceladas em aberto (alguma parcela depois de `todayIso`), das que terminam antes para as que terminam depois. */
export function openPurchases(txs: readonly Transaction[], todayIso: string): OpenPurchase[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    if (!t.groupId) continue;
    const list = groups.get(t.groupId);
    if (list) list.push(t);
    else groups.set(t.groupId, [t]);
  }
  const out: OpenPurchase[] = [];
  for (const [groupId, parts] of groups) {
    const future = parts.filter((p) => p.date.slice(0, 10) > todayIso);
    if (!future.length) continue;
    const last = parts.reduce((a, b) => (a.date > b.date ? a : b));
    out.push({
      groupId,
      description: parts[0].description,
      monthly: last.amount,
      paid: parts.length - future.length,
      installments: parts[0].installments,
      endKey: last.date.slice(0, 7),
      remaining: roundCents(future.reduce((acc, p) => acc + p.amount, 0)),
    });
  }
  return out.sort((a, b) => a.endKey.localeCompare(b.endKey));
}
