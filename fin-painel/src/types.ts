/** Tipos de domínio compartilhados por toda a aplicação. */

export type TxType = 'income' | 'expense';

export type CategoryId =
  | 'alimentacao'
  | 'compras'
  | 'transporte'
  | 'contas'
  | 'lazer'
  | 'saude'
  | 'educacao'
  | 'servicos'
  | 'assinaturas'
  | 'presentes'
  | 'investimentos'
  | 'vrva'
  | 'vt'
  | 'salario'
  | 'reembolso'
  | 'extra'
  | 'outros';

export type CategoryNature = 'expense' | 'income' | 'neutral';

export interface Category {
  id: CategoryId;
  name: string;
  nature: CategoryNature;
  color: string;
}

export interface Transaction {
  id: string;
  description: string;
  /** Valor sempre positivo; o sinal é dado por `type`. */
  amount: number;
  type: TxType;
  category: CategoryId;
  /** Data local `YYYY-MM-DD` (sem fuso, evita deslocamentos). */
  date: string;
  /** Total de parcelas da compra. 1 = à vista. A tag só é exibida para valores >= 2. */
  installments: number;
  /** Posição desta parcela (1-based). Presente apenas em compras parceladas. */
  installmentIndex?: number;
  /** Identificador comum a todas as parcelas de uma mesma compra. */
  groupId?: string;
  /** Conta fixa que este lançamento paga (quando registrado pelo botão "Registrar"). */
  billId?: string;
  createdAt: string;
}

/** Conta fixa: algo que se repete todo mês (assinatura, internet, salário), com valor e dia previstos. */
export interface Bill {
  id: string;
  description: string;
  amount: number;
  /** Dia do mês previsto (1–31; em meses mais curtos vale o último dia). */
  day: number;
  category: CategoryId;
  type: TxType;
  /** Sugestão recusada: fica guardada só para não ser sugerida de novo. */
  ignored: boolean;
}

export type BillDraft = Omit<Bill, 'id'> & { id?: string };

/**
 * Dados editáveis de uma transação (sem campos gerados pelo sistema).
 * Em compras parceladas, `amount` é o VALOR TOTAL e `date` a data da 1ª parcela.
 */
export type TxDraft = Omit<Transaction, 'id' | 'createdAt' | 'installmentIndex' | 'groupId'>;
