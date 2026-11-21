import { useEffect, useId, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { defaultCategoryFor, getCategory } from '../data/categories';
import { amountToInput, dayKeyOf, parseAmountInput } from '../lib/format';
import { MAX_ITEMS as MAX_INSTALLMENTS } from '../lib/api';
import { installmentSummary } from '../lib/installments';
import type { CategoryId, TxDraft, TxType } from '../types';
import { CategoryPicker } from './CategoryPicker';
import { Modal, useDiscardGuard } from './Modal';

interface FormProps {
  initial?: Partial<TxDraft>;
  formId: string;
  /** Compra com parcelas excluídas: valor, data e parcelas ficam travados. */
  locked?: boolean;
  onSubmit: (draft: TxDraft) => void;
  /** Recebe true enquanto houver alteração não salva. */
  dirtyRef?: MutableRefObject<boolean>;
  /** Gravando: trava todos os campos. */
  saving?: boolean;
}

type Errors = Partial<Record<'description' | 'amount' | 'date' | 'installments', string>>;

/**
 * Formulário de criação/edição com validação de interface.
 * A quantidade de parcelas só aparece com "Compra parcelada" marcada.
 */
export function TransactionForm({ initial, formId, locked, onSubmit, dirtyRef, saving }: FormProps) {
  const uidPrefix = useId();
  const [type, setType] = useState<TxType>(initial?.type ?? 'expense');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [amount, setAmount] = useState(initial?.amount != null ? amountToInput(initial.amount) : '');
  const [category, setCategory] = useState<CategoryId>(initial?.category ?? defaultCategoryFor(initial?.type ?? 'expense'));
  const [date, setDate] = useState(initial?.date?.slice(0, 10) ?? dayKeyOf(new Date()));
  const [isInstallment, setIsInstallment] = useState((initial?.installments ?? 1) >= 2);
  const [installments, setInstallments] = useState(String(Math.max(2, initial?.installments ?? 2)));
  const [errors, setErrors] = useState<Errors>({});

  const snapshot = JSON.stringify([type, description, amount, category, date, isInstallment, installments]);
  const startSnapshot = useRef(snapshot);
  useEffect(() => {
    if (dirtyRef) dirtyRef.current = snapshot !== startSnapshot.current;
  }, [snapshot, dirtyRef]);
  useEffect(() => () => { if (dirtyRef) dirtyRef.current = false; }, [dirtyRef]);

  const fid = (name: string) => `${uidPrefix}-${name}`;
  const parts = isInstallment ? Number(installments) : 1;
  const parsedAmount = parseAmountInput(amount);
  const validParts = Number.isInteger(parts) && parts >= 2 && parts <= MAX_INSTALLMENTS;

  const changeType = (next: TxType) => {
    setType(next);
    // Sugere uma categoria coerente quando a atual pertence à natureza oposta.
    const nature = getCategory(category).nature;
    if (nature !== 'neutral' && nature !== next) setCategory(defaultCategoryFor(next));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    if (!description.trim()) next.description = 'Informe uma descrição.';
    if (parsedAmount == null || parsedAmount <= 0) next.amount = 'Informe um valor maior que zero.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = 'Informe uma data válida.';
    if (isInstallment && !validParts) next.installments = `Use de 2 a ${MAX_INSTALLMENTS} parcelas.`;
    setErrors(next);
    if (Object.keys(next).length) return;
    onSubmit({
      description: description.trim(),
      amount: parsedAmount!,
      type,
      category,
      date,
      installments: parts,
    });
  };

  return (
    <form id={formId} className="form" onSubmit={submit} noValidate>
      <fieldset disabled={saving} style={{ display: 'contents' }}>
      <div className="segmented segmented--full" role="radiogroup" aria-label="Tipo de movimentação">
        {(['expense', 'income'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            className={`segmented__item${type === t ? ' is-active' : ''} segmented__item--${t}`}
            onClick={() => changeType(t)}
          >
            {t === 'expense' ? 'Saída' : 'Entrada'}
          </button>
        ))}
      </div>

      <div className="field">
        <label htmlFor={fid('desc')}>Descrição</label>
        <input
          id={fid('desc')}
          className="input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Ex.: Supermercado"
          maxLength={80}
          aria-invalid={!!errors.description}
          aria-describedby={errors.description ? fid('desc-err') : undefined}
          data-autofocus
        />
        {errors.description && <p className="field__error" id={fid('desc-err')}>{errors.description}</p>}
      </div>

      <div className="form__row">
        <div className="field">
          <label htmlFor={fid('amount')}>{locked ? 'Soma das parcelas restantes (R$)' : isInstallment ? 'Valor total (R$)' : 'Valor (R$)'}</label>
          <input
            id={fid('amount')}
            className="input input--num"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={locked}
            placeholder="0,00"
            aria-invalid={!!errors.amount}
            aria-describedby={errors.amount ? fid('amount-err') : undefined}
          />
          {errors.amount && <p className="field__error" id={fid('amount-err')}>{errors.amount}</p>}
        </div>
        <div className="field">
          <label htmlFor={fid('cat')}>Categoria</label>
          <CategoryPicker id={fid('cat')} label="Categoria" value={category} onChange={(v) => v !== 'all' && setCategory(v)} />
        </div>
      </div>

      <div className="form__row">
        <div className="field">
          <label htmlFor={fid('date')}>{locked ? 'Data da 1ª parcela restante' : isInstallment ? 'Data da 1ª parcela' : 'Data'}</label>
          <input
            id={fid('date')}
            type="date"
            className="input"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={locked}
            aria-invalid={!!errors.date}
          />
          {errors.date && <p className="field__error">{errors.date}</p>}
        </div>
        <div className="field field--installment">
          <label className="check check--field">
            <input
              type="checkbox"
              checked={isInstallment}
              onChange={(e) => setIsInstallment(e.target.checked)}
              disabled={locked}
              aria-controls={fid('inst-group')}
              aria-expanded={isInstallment}
            />
            <span>Compra parcelada</span>
          </label>
          {isInstallment && (
            <div className="field reveal" id={fid('inst-group')}>
              <label htmlFor={fid('inst')} className="sr-only">Quantidade de parcelas</label>
              <div className="input-suffix">
                <input
                  id={fid('inst')}
                  type="number"
                  min={2}
                  max={MAX_INSTALLMENTS}
                  className="input input--num"
                  value={installments}
                  onChange={(e) => setInstallments(e.target.value)}
                  disabled={locked}
                  aria-invalid={!!errors.installments}
                  aria-describedby={fid('inst-hint')}
                />
                <span className="input-suffix__text" aria-hidden="true">parcelas</span>
              </div>
              <p className={errors.installments ? 'field__error' : 'field__hint'} id={fid('inst-hint')} aria-live="polite">
                {errors.installments ?? (locked ? '' : validParts && parsedAmount ? `${installmentSummary(parsedAmount, parts)}, uma por mês` : '')}
              </p>
            </div>
          )}
        </div>
      </div>
      </fieldset>
    </form>
  );
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (draft: TxDraft) => void;
  initial?: Partial<TxDraft>;
  locked?: boolean;
  title?: string;
  subtitle?: React.ReactNode;
  submitLabel?: string;
  /** Gravando: o diálogo não pode ser fechado nem enviado de novo. */
  saving?: boolean;
}

/** Diálogo que envolve o formulário; o `key` reinicia o estado a cada abertura. */
export function TransactionFormModal({ open, onClose, onSubmit, initial, locked, title, subtitle, submitLabel, saving }: ModalProps) {
  const formId = useId();
  const { dirty, guard, dialog } = useDiscardGuard();
  const editing = initial && 'description' in initial && initial.description;
  // Enquanto grava, Esc, fundo, X e Cancelar não fazem nada; com alteração, pedem confirmação.
  const requestClose = () => {
    if (!saving) guard(onClose)();
  };
  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        title={title ?? (editing ? 'Editar transação' : 'Nova transação')}
        subtitle={subtitle}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={requestClose} disabled={saving}>Cancelar</button>
            <button type="submit" form={formId} className="btn btn--primary" disabled={saving}>{saving ? 'Salvando…' : (submitLabel ?? 'Salvar')}</button>
          </>
        }
      >
        {open && <TransactionForm key={JSON.stringify(initial ?? {})} formId={formId} initial={initial} locked={locked} onSubmit={onSubmit} dirtyRef={dirty} saving={saving} />}
      </Modal>
      {dialog}
    </>
  );
}
