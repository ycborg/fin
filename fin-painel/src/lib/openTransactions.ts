import { navigate, ROUTES } from '../hooks/useHashRoute';
import type { CategoryId } from '../types';

/** Filtro com que Lançamentos deve abrir quando outra tela manda para lá (ex.: tocar numa categoria). */
export interface TransactionsPreset {
  category: CategoryId;
  type: 'expense';
  granularity: 'month' | 'year';
  month: string;
  year: string;
}

// Passado em memória, não na URL: as rotas são exatas (#/transacoes) e o filtro só vale para esta abertura.
// Recarregar a página ou entrar pelo menu abre Lançamentos com o filtro padrão, como sempre.
let pending: TransactionsPreset | null = null;

/** Abre Lançamentos já filtrado. O voltar do navegador leva de volta à tela de origem. */
export function openTransactions(preset: TransactionsPreset): void {
  pending = preset;
  navigate(ROUTES.transactions);
}

/** Lê o filtro pendente sem consumir (para o estado inicial de Lançamentos). */
export function peekTransactionsPreset(): TransactionsPreset | null {
  return pending;
}

/** Consome o filtro pendente: só a abertura logo depois do clique o usa. */
export function takeTransactionsPreset(): TransactionsPreset | null {
  const p = pending;
  pending = null;
  return p;
}
