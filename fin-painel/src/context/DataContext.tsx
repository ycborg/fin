import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { sortByDateDesc, uid } from '../lib/finance';
import { applyGroupFields, expandDraft, isIncompleteGroup } from '../lib/installments';
import type { Bill, BillDraft, Transaction, TxDraft } from '../types';

export type RemoveScope = 'single' | 'group';

/**
 * Gravação pronta para enviar: o que sai (`replaceIds`, vazio ao criar) e o que entra (`txs`, com ids novos).
 * Os ids são gerados uma vez por tentativa: repetir o MESMO plano depois de um erro de rede não duplica
 * (o servidor reconhece os ids e devolve o que já gravou). Rascunho diferente pede plano novo.
 */
export interface SavePlan {
  replaceIds: string[];
  txs: Transaction[];
}

type Status = 'loading' | 'ready' | 'error';

interface DataValue {
  /** Transações salvas, sempre ordenadas da mais recente para a mais antiga. */
  transactions: Transaction[];
  /**
   * Monta a gravação de um rascunho: novo (sem `editingId`) ou edição. Nula se o lançamento editado não existe mais.
   * Guarde o plano e passe o mesmo a `addTransaction`/`updateTransaction` para repetir a gravação sem duplicar.
   */
  planSave: (draft: TxDraft, editingId?: string) => SavePlan | null;
  /** Registra o rascunho; compras parceladas geram uma transação por parcela. */
  addTransaction: (draft: TxDraft, plan?: SavePlan) => Promise<Transaction[]>;
  /**
   * Atualiza uma transação. Se ela for parcela, a compra inteira é regerada a partir do rascunho;
   * se a compra estiver incompleta (parcelas excluídas), só descrição, categoria e tipo mudam,
   * em cada parcela que resta, sem tocar em valor, data e numeração.
   */
  updateTransaction: (id: string, draft: TxDraft, plan?: SavePlan) => Promise<void>;
  /** Remove uma transação; com `group`, remove todas as parcelas da mesma compra. */
  removeTransaction: (id: string, scope?: RemoveScope) => Promise<void>;
  /** Todas as parcelas de uma compra, em ordem. */
  getGroup: (groupId: string) => Transaction[];
  /** Contas fixas (inclui as sugestões recusadas, com `ignored`). */
  bills: Bill[];
  saveBill: (draft: BillDraft) => Promise<Bill>;
  removeBill: (id: string) => Promise<void>;
}

const DataContext = createContext<DataValue | null>(null);

/** Lançamentos e contas fixas, gravados no Postgres pela API do n8n. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [status, setStatus] = useState<Status>('loading');

  const load = useCallback(() => {
    setStatus('loading');
    Promise.all([api.list(), api.bills()])
      .then(([list, billList]) => {
        setTransactions(sortByDateDesc(list));
        setBills(billList);
        setStatus('ready');
      })
      .catch(() => setStatus('error'));
  }, []);

  useEffect(load, [load]);

  const planSave = useCallback(
    (draft: TxDraft, editingId?: string): SavePlan | null => {
      if (!editingId) return { replaceIds: [], txs: expandDraft(draft) };
      const target = transactions.find((t) => t.id === editingId);
      if (!target) return null;
      const group = target.groupId ? transactions.filter((t) => t.groupId === target.groupId) : [];
      if (group.length && isIncompleteGroup(group)) {
        // Regerar daria outro valor e outras datas: só os campos permitidos são aplicados.
        // Cada parcela ganha um id novo (o servidor recusa trocar uma linha por ela mesma).
        return { replaceIds: group.map((t) => t.id), txs: applyGroupFields(group, draft).map((t) => ({ ...t, id: uid() })) };
      }
      // Parcelas (ou uma transação que passou a ser parcelada) são regeradas por completo.
      const replaceIds = group.length ? group.map((t) => t.id) : [editingId];
      // O formulário não conhece a conta fixa: mantém o vínculo de quem já tinha
      const withBill = target.billId && !draft.billId ? { ...draft, billId: target.billId } : draft;
      return { replaceIds, txs: expandDraft(withBill, target.createdAt) };
    },
    [transactions],
  );

  // Criar e editar terminam aqui. A API troca a versão antiga pela nova de uma vez: se falhar, nada muda no banco.
  const save = useCallback(async ({ replaceIds, txs }: SavePlan) => {
    const saved = replaceIds.length ? await api.update(replaceIds, txs) : await api.create(txs);
    // Some a versão antiga e também qualquer cópia dos ids gravados (repetição de uma gravação que já tinha entrado)
    const gone = new Set([...replaceIds, ...saved.map((t) => t.id)]);
    setTransactions((prev) => sortByDateDesc([...prev.filter((t) => !gone.has(t.id)), ...saved]));
    return saved;
  }, []);

  const addTransaction = useCallback(
    (draft: TxDraft, plan?: SavePlan) => save(plan ?? { replaceIds: [], txs: expandDraft(draft) }),
    [save],
  );

  const updateTransaction = useCallback(
    async (id: string, draft: TxDraft, plan?: SavePlan) => {
      const next = plan ?? planSave(draft, id);
      if (next) await save(next);
    },
    [save, planSave],
  );

  const removeTransaction = useCallback(
    async (id: string, scope: RemoveScope = 'single') => {
      const target = transactions.find((t) => t.id === id);
      const ids =
        scope === 'group' && target?.groupId
          ? transactions.filter((t) => t.groupId === target.groupId).map((t) => t.id)
          : [id];
      await api.remove(ids);
      const gone = new Set(ids);
      setTransactions((prev) => prev.filter((t) => !gone.has(t.id)));
    },
    [transactions],
  );

  const getGroup = useCallback(
    (groupId: string) =>
      transactions.filter((t) => t.groupId === groupId).sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0)),
    [transactions],
  );

  const saveBill = useCallback(async (draft: BillDraft) => {
    const saved = await api.saveBill(draft);
    setBills((prev) => [...prev.filter((b) => b.id !== saved.id), saved]);
    return saved;
  }, []);

  const removeBill = useCallback(async (id: string) => {
    await api.removeBill(id);
    setBills((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const value = useMemo(
    () => ({ transactions, planSave, addTransaction, updateTransaction, removeTransaction, getGroup, bills, saveBill, removeBill }),
    [transactions, planSave, addTransaction, updateTransaction, removeTransaction, getGroup, bills, saveBill, removeBill],
  );

  if (status !== 'ready') {
    return (
      <div className="load-state" role="status">
        {status === 'loading' ? (
          <p className="text-secondary">Carregando seus lançamentos…</p>
        ) : (
          <>
            <p className="text-secondary">Não foi possível carregar os lançamentos.</p>
            <button type="button" className="btn btn--primary" onClick={load}>Tentar de novo</button>
          </>
        )}
      </div>
    );
  }

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData deve ser usado dentro de <DataProvider>.');
  return ctx;
}
