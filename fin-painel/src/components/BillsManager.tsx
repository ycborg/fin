import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { defaultCategoryFor, getCategory } from '../data/categories';
import { billWords } from '../lib/bills';
import { amountToInput, formatBRL, parseAmountInput } from '../lib/format';
import type { Bill, BillDraft, TxType } from '../types';
import { CategoryIcon } from './CategoryIcon';
import { CategoryPicker } from './CategoryPicker';
import { IconEdit, IconPlus, IconTrash } from './Icons';
import { Modal, useDiscardGuard } from './Modal';

interface Props {
  open: boolean;
  onClose: () => void;
  suggestions: BillDraft[];
}

const EMPTY: BillDraft = { description: '', amount: 0, day: 10, category: 'assinaturas', type: 'expense', ignored: false };

/** Gaveta "Contas fixas": lista, sugestões do histórico e formulário de criar/editar. */
export function BillsManager({ open, onClose, suggestions }: Props) {
  const { bills, saveBill, removeBill } = useData();
  const notify = useToast();
  const [editing, setEditing] = useState<BillDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const active = bills.filter((b) => !b.ignored).sort((a, b) => a.day - b.day);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      notify(ok, 'positive');
    } catch {
      notify('Não consegui salvar agora. Tente de novo.', 'negative');
    } finally {
      setBusy(false);
    }
  };

  const { dirty, guard, dialog } = useDiscardGuard();
  // Com alteração não salva no formulário, fechar ou voltar pede confirmação (não durante a gravação).
  const close = () => {
    if (busy) return;
    guard(() => {
      setEditing(null);
      onClose();
    })();
  };

  return (
    <>
    <Modal
      open={open}
      onClose={close}
      variant="drawer"
      title={editing ? (editing.id ? 'Editar conta fixa' : 'Nova conta fixa') : 'Contas fixas'}
      subtitle={editing ? undefined : 'O que se repete todo mês. Aparecem em “Contas do mês”, no Início.'}
      footer={
        editing ? undefined : (
          <button type="button" className="btn btn--primary btn--block" onClick={() => setEditing({ ...EMPTY })}>
            <IconPlus size={16} /> Nova conta fixa
          </button>
        )
      }
    >
      {editing ? (
        <BillForm
          initial={editing}
          busy={busy}
          dirtyRef={dirty}
          onCancel={() => guard(() => setEditing(null))()}
          onSave={(draft) => {
            const started = editing;
            // Só fecha o formulário se ainda for o mesmo que iniciou a gravação.
            return run(async () => { await saveBill(draft); setEditing((cur) => (cur === started ? null : cur)); }, draft.id ? 'Conta fixa atualizada.' : `${draft.description} virou conta fixa.`);
          }}
        />
      ) : (
        <div className="bills-manager">
          {active.length > 0 && (
            <section>
              <h3 className="bills-manager__title">Suas contas fixas</h3>
              <ul className="bills-manager__list">
                {active.map((b) => (
                  <BillLine key={b.id} bill={b}>
                    <button type="button" className="icon-btn icon-btn--sm" aria-label={`Editar ${b.description}`} onClick={() => setEditing(b)}><IconEdit size={16} /></button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      aria-label={`Excluir ${b.description}`}
                      disabled={busy}
                      onClick={() => run(() => removeBill(b.id), `${b.description} saiu das contas fixas.`)}
                    >
                      <IconTrash size={16} />
                    </button>
                  </BillLine>
                ))}
              </ul>
            </section>
          )}

          {suggestions.length > 0 && (
            <section>
              <h3 className="bills-manager__title">Encontrei no seu histórico</h3>
              <p className="bills-manager__hint">Gastos e ganhos que aparecem quase todo mês. Adicione os que forem contas fixas.</p>
              <ul className="bills-manager__list">
                {suggestions.map((s) => (
                  <BillLine key={`${s.type}|${s.description}`} bill={s}>
                    <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => run(() => saveBill({ ...s, ignored: true }), 'Não vou sugerir de novo.')}>Ignorar</button>
                    <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => run(() => saveBill(s), `${s.description} virou conta fixa.`)}>Adicionar</button>
                  </BillLine>
                ))}
              </ul>
            </section>
          )}

          {!active.length && !suggestions.length && (
            <p className="text-secondary">Nenhuma conta fixa ainda. Cadastre assinaturas, internet, curso, salário…</p>
          )}
        </div>
      )}
    </Modal>
    {dialog}
    </>
  );
}

function BillLine({ bill, children }: { bill: BillDraft | Bill; children: React.ReactNode }) {
  const c = getCategory(bill.category);
  return (
    <li className="bills-manager__item">
      <span className="bill__glyph" style={{ color: c.color }} aria-hidden="true"><CategoryIcon id={c.id} /></span>
      <span className="bill__main">
        <span className="bill__name">{bill.description}</span>
        <span className="bill__meta">
          {bill.type === 'income' ? 'entra' : 'sai'} dia {bill.day} · {formatBRL(bill.amount)}
        </span>
      </span>
      <span className="bills-manager__actions">{children}</span>
    </li>
  );
}

function BillForm({ initial, busy, dirtyRef, onCancel, onSave }: { initial: BillDraft; busy: boolean; dirtyRef: MutableRefObject<boolean>; onCancel: () => void; onSave: (d: BillDraft) => void }) {
  const fid = useId();
  const [type, setType] = useState<TxType>(initial.type);
  const [description, setDescription] = useState(initial.description);
  const [amount, setAmount] = useState(initial.amount ? amountToInput(initial.amount) : '');
  const [day, setDay] = useState(String(initial.day));
  const [category, setCategory] = useState(initial.category);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const snapshot = JSON.stringify([type, description, amount, day, category]);
  const startSnapshot = useRef(snapshot);
  useEffect(() => {
    dirtyRef.current = snapshot !== startSnapshot.current;
  }, [snapshot, dirtyRef]);
  useEffect(() => () => { dirtyRef.current = false; }, [dirtyRef]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseAmountInput(amount);
    const d = Number(day);
    const next: Record<string, string> = {};
    if (!description.trim()) next.description = 'Dê um nome à conta.';
    // É pelas palavras do nome que o pagamento é reconhecido; só emoji ou "da/de" nunca casaria.
    else if (!billWords(description).length) next.description = 'Use pelo menos uma palavra no nome (ex.: Spotify), é por ela que o pagamento é reconhecido.';
    if (value == null || value <= 0) next.amount = 'Informe um valor maior que zero.';
    if (!Number.isInteger(d) || d < 1 || d > 31) next.day = 'Um dia entre 1 e 31.';
    setErrors(next);
    if (Object.keys(next).length) return;
    onSave({ ...initial, description: description.trim(), amount: value!, day: d, category, type, ignored: false });
  };

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="segmented segmented--full" role="radiogroup" aria-label="Tipo">
        {(['expense', 'income'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            className={`segmented__item${type === t ? ' is-active' : ''} segmented__item--${t}`}
            onClick={() => {
              setType(t);
              if (getCategory(category).nature !== (t === 'income' ? 'income' : 'expense')) setCategory(t === 'income' ? defaultCategoryFor(t) : 'assinaturas');
            }}
          >
            {t === 'expense' ? 'Conta a pagar' : 'Valor a receber'}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor={`${fid}-desc`}>Nome</label>
        <input id={`${fid}-desc`} className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Spotify, Internet Claro" data-autofocus />
        {errors.description && <p className="field__error">{errors.description}</p>}
      </div>
      <div className="form__row">
        <div className="field">
          <label htmlFor={`${fid}-amount`}>Valor previsto (R$)</label>
          <input id={`${fid}-amount`} className="input input--num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          {errors.amount && <p className="field__error">{errors.amount}</p>}
        </div>
        <div className="field">
          <label htmlFor={`${fid}-day`}>Dia do mês</label>
          <input id={`${fid}-day`} className="input input--num" inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          {errors.day && <p className="field__error">{errors.day}</p>}
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${fid}-cat`}>Categoria</label>
        <CategoryPicker id={`${fid}-cat`} label="Categoria" value={category} onChange={(v) => v !== 'all' && setCategory(v)} />
      </div>
      <p className="field__hint">O nome serve para reconhecer o pagamento: um lançamento com todas essas palavras conta como pago.</p>
      <div className="form__actions">
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>Voltar</button>
        <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
      </div>
    </form>
  );
}
