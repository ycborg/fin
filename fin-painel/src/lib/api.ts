import { CATEGORIES, getCategory } from '../data/categories';
import type { Bill, BillDraft, CategoryId, Transaction, TxType } from '../types';
import { monthKey } from './format';
import { shiftMonths } from './installments';

/**
 * Cliente da API do painel (fluxo "FIN Painel - API" no n8n), que lê e grava no Postgres da VM.
 * O login é o basic auth do Caddy: o navegador envia as credenciais sozinho, por ser a mesma origem.
 */

const BASE = '/webhook/fin-api';

/** Formato de um lançamento como a API devolve. */
interface ApiTx {
  id: string;
  description: string;
  amount: number;
  date: string | null;
  /** Nome da categoria como o banco guarda, ex.: "Alimentação". */
  category: string;
  type: Transaction['type'];
  billId?: string | null;
  /** Id da compra parcelada (coluna compra_id). Ausente na versão antiga da API. */
  purchaseId?: string | null;
  /** Posição e total de parcelas (colunas parcela/parcelas); null à vista. Ausentes na versão antiga da API. */
  installmentIndex?: number | null;
  installments?: number | null;
  createdAt: string;
}

type ApiDraft = Omit<ApiTx, 'createdAt' | 'date'> & { date: string };

/** Máximo de lançamentos por chamada (create, update e delete): o limite de parcelas do servidor. */
export const MAX_ITEMS = 48;

/** Antes das colunas parcela/parcelas, o número ficava no texto: "Monitor gamer - parcela 3/10". */
const PARCELA = /^(.*) - parcela (\d+)\/(\d+)$/;

const BY_NAME = new Map<string, CategoryId>(CATEGORIES.map((c) => [c.name.toLowerCase(), c.id]));

/** Converte o lançamento da API; páginas sem data (linhas vazias) são ignoradas. */
function fromApi(t: ApiTx): Transaction | null {
  if (!t.date) return null;
  const date = t.date.slice(0, 10);
  const common = {
    id: t.id,
    amount: t.amount,
    type: t.type,
    category: BY_NAME.get(t.category.toLowerCase()) ?? 'outros',
    date,
    createdAt: t.createdAt,
    ...(t.billId ? { billId: t.billId } : {}),
  };
  let description = t.description;
  let n = t.installments ?? 0;
  let i = t.installmentIndex ?? 0;
  // Campo ausente = API antiga (antes da migração fin-parcelas.sql): a parcela ainda está no texto.
  // Com a API nova, null é à vista mesmo que o texto termine em "parcela 1/2".
  const m = t.installments === undefined ? PARCELA.exec(t.description) : null;
  if (m) [description, i, n] = [m[1], Number(m[2]), Number(m[3])];
  if (n < 2 || !i) return { ...common, description, installments: 1 };

  // A compra vem do banco (compra_id). Sem ela (API antiga ou linha ainda não preenchida),
  // as parcelas se reconhecem pela descrição, pelo total de parcelas e pelo mês da 1ª parcela.
  const groupId = t.purchaseId || `${description}|${n}|${monthKey(shiftMonths(date, 1 - i))}`;
  return { ...common, description, installments: n, installmentIndex: i, groupId };
}

function toApi(t: Transaction): ApiDraft {
  const parcelado = t.installments >= 2 && !!t.installmentIndex;
  return {
    // O servidor grava com este id: repetir a mesma gravação não cria cópias
    id: t.id,
    description: t.description,
    amount: t.amount,
    date: t.date.slice(0, 10),
    category: getCategory(t.category).name,
    type: t.type,
    billId: t.billId ?? null,
    // O servidor só aceita UUID; o groupId deduzido de lançamentos antigos vira null
    purchaseId: parcelado ? (t.groupId ?? null) : null,
    // null (e não ausente) no à vista: o servidor só procura " - parcela i/n" no texto quando o campo falta
    installmentIndex: parcelado ? t.installmentIndex : null,
    installments: parcelado ? t.installments : null,
  };
}

/** Recusa no app o que o servidor recusaria, com a mesma mensagem. */
function checkLimit(list: readonly unknown[]) {
  if (list.length > MAX_ITEMS) throw new Error(`No máximo ${MAX_ITEMS} lançamentos por vez.`);
}

/** Conta fixa como a API devolve (categoria pelo nome). */
type ApiBill = Omit<Bill, 'category'> & { category: string };

const billFromApi = (b: ApiBill): Bill => ({ ...b, category: BY_NAME.get(b.category.toLowerCase()) ?? 'outros' });
const billToApi = (b: BillDraft) => ({ ...b, category: getCategory(b.category).name });

const TIMEOUT_MS = 20_000;
/** O chat manda áudio e espera a IA: demora mais que as chamadas comuns. */
const CHAT_TIMEOUT_MS = 60_000;

async function call<T>(path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
  // Sem tempo-limite, com a internet travada o app ficaria "Salvando…" até o navegador desistir.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`${BASE}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`A API respondeu ${res.status}.`);
    return (await res.json()) as T;
  } catch (e) {
    if (timedOut) throw new Error('A conexão demorou demais. Tente de novo.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const valid = (t: Transaction | null): t is Transaction => t !== null;

/** Intenção devolvida pelo Fin (fluxo "FIN Painel - Chat"). Ele só interpreta; quem grava é o app, após confirmação. */
export interface FinIntent {
  action: 'insert' | 'query' | 'delete_last' | 'edit_last' | 'chat';
  reply: string;
  /** O que o Fin entendeu do áudio. */
  transcript?: string | null;
  insert?: { description: string; amount: number; installments: number; date: string | null; category: string; type: TxType };
  query?: { from: string; to: string; type: TxType | 'all'; categories: string[]; text: string | null; group_by: 'none' | 'category' | 'month' | 'list' };
  edit?: Partial<{ description: string; amount: number; date: string; category: string; type: TxType }>;
  error?: boolean;
}

export interface ChatRequest {
  message?: string;
  audio?: { data: string; mime: string };
  history?: { role: 'user' | 'fin'; text: string }[];
  /** Último lançamento registrado, para "apaga/corrige o último". */
  last?: { description: string; amount: number; date: string; category: string };
}

/**
 * Modo demonstração (só no dev server, com VITE_FIN_MOCK=1): dados de exemplo em memória,
 * para testar a interface sem acessar o servidor. O build de produção remove este trecho.
 */
const mock = import.meta.env.DEV && import.meta.env.VITE_FIN_MOCK === '1';
let mockStore: Transaction[] | null = null;
let mockBills: Bill[] = [];
async function mockData(): Promise<Transaction[]> {
  if (!mockStore) mockStore = (await import('../dev/seed')).generateSampleTransactions();
  return mockStore;
}

const mockApi = {
  async list() {
    return [...(await mockData())];
  },
  async create(txs: readonly Transaction[]) {
    checkLimit(txs);
    const store = await mockData();
    // Como o servidor: id que já existe não é gravado de novo, e volta a versão gravada
    const byId = new Map(store.map((t) => [t.id, t]));
    const fresh = txs.filter((t) => !byId.has(t.id));
    store.push(...fresh);
    return txs.map((t) => byId.get(t.id) ?? t);
  },
  async update(ids: readonly string[], txs: readonly Transaction[]) {
    checkLimit(ids);
    checkLimit(txs);
    const store = await mockData();
    // Repetição de uma edição já aplicada: os novos já estão gravados e voltam como sucesso
    const again = store.filter((t) => txs.some((n) => n.id === t.id));
    if (txs.length && again.length === txs.length) return again;
    const old = store.filter((t) => ids.includes(t.id));
    // Mesma regra do servidor: se algum antigo sumiu (ou algum novo já existe), nada muda
    if (!ids.length || !txs.length || again.length || old.length !== new Set(ids).size) throw new Error('Lançamento não encontrado ou já alterado');
    const createdAt = old.reduce((a, t) => (t.createdAt < a ? t.createdAt : a), old[0].createdAt);
    const billId = old.find((t) => t.billId)?.billId;
    const saved = txs.map((t) => ({ ...t, createdAt, ...(t.billId || !billId ? {} : { billId }) }));
    mockStore = [...store.filter((t) => !ids.includes(t.id)), ...saved];
    return saved;
  },
  async remove(ids: readonly string[]) {
    checkLimit(ids);
    const gone = new Set(ids);
    mockStore = (await mockData()).filter((t) => !gone.has(t.id));
  },
  async bills() {
    return [...mockBills];
  },
  async saveBill(draft: BillDraft) {
    const bill: Bill = { ...draft, id: draft.id ?? crypto.randomUUID() };
    mockBills = [...mockBills.filter((b) => b.id !== bill.id), bill];
    return bill;
  },
  async removeBill(id: string) {
    mockBills = mockBills.filter((b) => b.id !== id);
  },
  /** Interpretação simplificada só para testar a tela do chat sem o n8n. */
  async chat(req: ChatRequest): Promise<FinIntent> {
    await new Promise((r) => setTimeout(r, 700));
    const msg = (req.message ?? '').toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    if (req.audio) return { action: 'insert', reply: 'Confere aí:', transcript: 'gastei 32 na farmácia hoje', insert: { description: 'Farmácia', amount: 32, installments: 1, date: today, category: 'Saúde', type: 'expense' } };
    if (/apag|exclu/.test(msg)) return { action: 'delete_last', reply: 'Apago este lançamento?' };
    if (/foi \d/.test(msg)) return { action: 'edit_last', reply: 'Corrijo o valor?', edit: { amount: Number(msg.match(/foi (\d+)/)?.[1]) } };
    const value = msg.match(/(\d+(?:[.,]\d+)?)/);
    if (value && /gast|pagu|compr|receb/.test(msg)) {
      const income = /receb/.test(msg);
      return { action: 'insert', reply: 'Confere aí:', insert: { description: income ? 'Freela' : 'iFood', amount: Number(value[1].replace(',', '.')), installments: Number(msg.match(/(\d+)x/)?.[1] ?? 1), date: today, category: income ? 'Salário' : 'Alimentação', type: income ? 'income' : 'expense' } };
    }
    if (/quais|registros|lançamentos|lancamentos/.test(msg)) return { action: 'query', reply: 'Seus lançamentos deste mês:', query: { from: today.slice(0, 8) + '01', to: today, type: 'all', categories: [], text: null, group_by: 'list' } };
    if (/quanto|como estou|resumo/.test(msg)) return { action: 'query', reply: 'Seu mês até agora:', query: { from: today.slice(0, 8) + '01', to: today, type: 'all', categories: [], text: null, group_by: 'category' } };
    return { action: 'chat', reply: 'Eu registro gastos e ganhos, respondo sobre seus números e corrijo lançamentos.' };
  },
  // Sem servidor: ativar e desativar só guardam no aparelho; o teste mostra a notificação localmente
  async pushSubscribe(_subscription: PushSubscriptionJSON, _showValues: boolean) {},
  async pushUnsubscribe(_endpoint: string) {},
  async pushTest(_endpoint: string) {
    const reg = await navigator.serviceWorker.getRegistration(`${import.meta.env.BASE_URL}sw.js`);
    await reg?.showNotification('Notificações do Fin ativadas', { body: 'Modo exemplo: esta é uma notificação de teste.', badge: `${import.meta.env.BASE_URL}badge-96.png` });
  },
};

export const api = mock ? mockApi : {
  async list(): Promise<Transaction[]> {
    const { transactions } = await call<{ transactions: ApiTx[] }>('transactions');
    return transactions.map(fromApi).filter(valid);
  },

  /**
   * Grava as transações (já divididas em parcelas) com os ids que o app gerou e devolve as versões salvas.
   * Repetir com os mesmos ids (depois de um erro de rede) não duplica: volta o que já estava gravado.
   */
  async create(txs: readonly Transaction[]): Promise<Transaction[]> {
    if (!txs.length) return [];
    checkLimit(txs);
    const { transactions } = await call<{ transactions: ApiTx[] }>('create', { items: txs.map(toApi) });
    return transactions.map(fromApi).filter(valid);
  },

  /**
   * Troca os lançamentos `ids` pelas versões novas numa única operação no banco: ou tudo muda,
   * ou nada muda. Os novos mantêm a data de registro (createdAt) e a conta fixa dos antigos.
   * Os novos precisam de ids novos; repetir a mesma troca (mesmos ids) devolve o que já foi gravado.
   */
  async update(ids: readonly string[], txs: readonly Transaction[]): Promise<Transaction[]> {
    checkLimit(ids);
    checkLimit(txs);
    const { transactions } = await call<{ transactions: ApiTx[] }>('update', { ids, items: txs.map(toApi) });
    return transactions.map(fromApi).filter(valid);
  },

  /** Exclusão lógica: o lançamento fica no banco marcado como excluído. */
  async remove(ids: readonly string[]): Promise<void> {
    // Compras antigas podem ter mais parcelas que o limite por chamada: vai em lotes
    for (let i = 0; i < ids.length; i += MAX_ITEMS) await call('delete', { ids: ids.slice(i, i + MAX_ITEMS) });
  },

  /** Contas fixas, inclusive as sugestões recusadas (ignored). */
  async bills(): Promise<Bill[]> {
    const { bills } = await call<{ bills: ApiBill[] }>('bills');
    return bills.map(billFromApi);
  },

  /** Cria (sem id) ou atualiza (com id) uma conta fixa. */
  async saveBill(draft: BillDraft): Promise<Bill> {
    const { bill } = await call<{ bill: ApiBill }>('bills/save', { bill: billToApi(draft) });
    return billFromApi(bill);
  },

  async removeBill(id: string): Promise<void> {
    await call('bills/delete', { id });
  },

  /** Manda texto ou áudio ao Fin e devolve a intenção interpretada. */
  async chat(req: ChatRequest): Promise<FinIntent> {
    return call<FinIntent>('chat', req, CHAT_TIMEOUT_MS);
  },

  /** Notificações (fluxo "FIN Notificações"): ativa/atualiza este aparelho, desativa e manda um teste. */
  async pushSubscribe(subscription: PushSubscriptionJSON, showValues: boolean): Promise<void> {
    await call('push/subscribe', { subscription, showValues });
  },
  async pushUnsubscribe(endpoint: string): Promise<void> {
    await call('push/unsubscribe', { endpoint });
  },
  async pushTest(endpoint: string): Promise<void> {
    await call('push/test', { endpoint });
  },
};
