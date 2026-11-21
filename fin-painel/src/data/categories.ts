import type { Category, CategoryId, CategoryNature, TxType } from '../types';
import dados from './categorias.json';

/**
 * Fonte única das categorias: categorias.json (também lido pela API e pelo chat do n8n).
 * Cores terrosas por categoria (donut e pontos). A ordem do arquivo define a exibição nos seletores.
 * O JSON não tem tipo literal, então `npm run typecheck` roda scripts/checar-categorias.mjs,
 * que compara os ids do JSON com a união CategoryId e falha se divergirem.
 */
export const CATEGORIES: readonly Category[] = dados.map((c) => ({
  id: c.id as CategoryId,
  name: c.nome,
  nature: c.natureza as CategoryNature,
  color: c.cor,
}));

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id: CategoryId): Category {
  return BY_ID.get(id) ?? BY_ID.get('outros')!;
}

/** Categoria sugerida ao alternar o tipo da transação. */
export function defaultCategoryFor(type: TxType): CategoryId {
  return type === 'income' ? 'salario' : 'alimentacao';
}
