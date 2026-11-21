import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/Modal';
import { IconClose, IconSend } from '../components/Icons';
import { LogoMark } from '../components/Logo';
import { useData, type SavePlan } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { getCategory } from '../data/categories';
import { useTransactionActions } from '../hooks/useTransactionActions';
import { api, type ChatRequest, type FinIntent } from '../lib/api';
import { applyEdit, blockedEdits, intentToDraft, lastRegistered, runQuery, type QueryResult } from '../lib/fin';
import { amountParts, formatBRL, formatDate, formatSigned, monthLabel } from '../lib/format';
import { groupToDraft, installmentSummary, isIncompleteGroup } from '../lib/installments';
import { KEYS, readJSON, writeJSON } from '../lib/storage';
import type { Transaction, TxDraft } from '../types';

// 'saving' = gravando agora (botões travados); 'unknown' = a página recarregou durante a gravação;
// 'adjusting' = formulário de ajuste aberto (sem botões); 'adjusted' = registrado pelo formulário
type Status = 'pending' | 'saving' | 'unknown' | 'adjusting' | 'done' | 'cancelled' | 'adjusted';

// plan: gravação montada no 1º Confirmar (com os ids novos), guardada no card para que Confirmar
// de novo depois de um erro reenvie os mesmos ids e o servidor não grave duas vezes
type Card =
  | { kind: 'insert'; draft: TxDraft; status: Status; plan?: SavePlan }
  | { kind: 'query'; result: QueryResult }
  | { kind: 'delete'; tx: Transaction; groupSize: number; status: Status }
  | { kind: 'edit'; tx: Transaction; before: TxDraft; draft: TxDraft; blocked?: string[]; status: Status; plan?: SavePlan };

interface Msg {
  id: string;
  role: 'user' | 'fin';
  text: string;
  audio?: boolean;
  card?: Card;
  error?: boolean;
}

const SUGGESTIONS = ['Como estou este mês?', 'Gastei 32 na farmácia hoje', 'Quanto gastei com transporte este mês?', 'Apaga o último'];
const MAX_MESSAGES = 80;
const MAX_RECORDING_S = 60;
const newId = () => Math.random().toString(36).slice(2, 10);

/**
 * Cards que ficaram no meio do caminho no localStorage:
 * 'saving' -> não dá para saber se gravou, então não oferece Confirmar de novo;
 * 'adjusting' -> o formulário se perdeu e o card não gravou nada, então volta a 'pending'.
 */
function settleSaving(list: Msg[]): Msg[] {
  return list.map((m) => {
    if (!m.card || !('status' in m.card)) return m;
    if (m.card.status === 'saving') return { ...m, card: { ...m.card, status: 'unknown' } as Card };
    if (m.card.status === 'adjusting') return { ...m, card: { ...m.card, status: 'pending' } as Card };
    return m;
  });
}

/** Última requisição ao Fin que falhou; só em memória (áudio é grande demais para o localStorage). */
interface Failed {
  errorId: string;
  userId: string;
  req: ChatRequest;
  text: string;
  audio: boolean;
}

/** Formato de gravação aceito pelo navegador (Chrome grava webm, Safari grava mp4). */
function pickMime(): string {
  for (const m of ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Fin: o assistente dentro do app. Texto ou áudio; nada é gravado sem confirmação. */
export function Fin() {
  const { transactions, planSave, addTransaction, updateTransaction, removeTransaction, getGroup } = useData();
  const notify = useToast();
  const actions = useTransactionActions();
  const [messages, setMessages] = useState<Msg[]>(() => settleSaving(readJSON<Msg[]>(KEYS.chat, [])));
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [recording, setRecording] = useState<{ startedAt: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const discard = useRef(false);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  // trava síncrona: o estado do React só atualiza no próximo render, então dois cliques no mesmo tick passariam
  const inFlight = useRef(new Set<string>());
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => writeJSON(KEYS.chat, messages.slice(-MAX_MESSAGES)), [messages]);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, thinking]);
  // ao sair da aba: descarta a gravação e solta o microfone
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      discard.current = true;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - recording.startedAt) / 1000);
      setElapsed(s);
      if (s >= MAX_RECORDING_S) stopRecording();
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  // se a aba já saiu da tela, o setState se perde: grava o status final direto no localStorage
  const settle = (id: string, status: Status) => {
    if (alive.current) return setStatus(id, status);
    const list = readJSON<Msg[]>(KEYS.chat, []);
    writeJSON(KEYS.chat, list.map((m) => (m.id === id && m.card && 'status' in m.card ? { ...m, card: { ...m.card, status } as Card } : m)));
  };
  const patch = (id: string, change: Partial<Msg>) => setMessages((list) => list.map((m) => (m.id === id ? { ...m, ...change } : m)));
  const setStatus = (id: string, status: Status) =>
    setMessages((list) => list.map((m) => (m.id === id && m.card && 'status' in m.card ? { ...m, card: { ...m.card, status } as Card } : m)));

  // retry: reenvia uma requisição que falhou, reaproveitando a bolha do usuário (sem duplicar)
  async function send(req: ChatRequest, userText: string, audio = false, retry?: Failed) {
    const userId = retry?.userId ?? newId();
    const history = messages.filter((m) => m.id !== retry?.userId && m.id !== retry?.errorId).slice(-6).map((m) => ({ role: m.role, text: m.text }));
    const last = lastRegistered(transactions);
    setFailed(null); // envio novo: a bolha de erro antiga perde o "Tentar de novo"
    if (retry) {
      setMessages((list) => list.filter((m) => m.id !== retry.errorId));
      if (!audio) setInput((cur) => (cur === userText ? '' : cur));
    } else {
      setMessages((list) => [...list, { id: userId, role: 'user', text: userText, audio }]);
    }
    setThinking(true);
    let intent: FinIntent;
    try {
      intent = await api.chat({
        ...req,
        history,
        last: last ? { description: last.description, amount: last.amount, date: last.date.slice(0, 10), category: getCategory(last.category).name } : undefined,
      });
    } catch (e) {
      const timeout = e instanceof Error && e.message === 'A conexão demorou demais. Tente de novo.';
      intent = { action: 'chat', reply: timeout ? e.message : 'Não consegui falar com o Fin agora. Verifique a conexão e tente de novo.', error: true };
    }
    if (audio) patch(userId, { text: intent.transcript ? `“${intent.transcript}”` : 'Áudio' });
    const msg = toMessage(intent);
    if (intent.error) {
      setFailed({ errorId: msg.id, userId, req, text: userText, audio });
      // devolve o texto ao campo, se o usuário ainda não digitou outra coisa
      if (!audio) setInput((cur) => cur || userText);
    }
    setMessages((list) => [...list, msg]);
    setThinking(false);
  }

  function toMessage(intent: FinIntent): Msg {
    const base: Msg = { id: newId(), role: 'fin', text: intent.reply, error: intent.error };
    if (intent.action === 'insert' && intent.insert) return { ...base, card: { kind: 'insert', draft: intentToDraft(intent.insert), status: 'pending' } };
    if (intent.action === 'query' && intent.query) return { ...base, card: { kind: 'query', result: runQuery(transactions, intent.query) } };
    if (intent.action === 'delete_last' || intent.action === 'edit_last') {
      const last = lastRegistered(transactions);
      if (!last) return { ...base, text: 'Ainda não encontrei nenhum lançamento para isso.' };
      const group = last.groupId ? getGroup(last.groupId) : [];
      if (intent.action === 'delete_last') return { ...base, card: { kind: 'delete', tx: last, groupSize: group.length, status: 'pending' } };
      const edit = intent.edit ?? {};
      const blocked = blockedEdits(group, edit);
      const before = group.length > 1 || isIncompleteGroup(group) ? groupToDraft(group) : { ...last };
      const draft = applyEdit(last, group, edit);
      // Só havia valor/data a mudar numa compra incompleta: nada a confirmar, sem botões
      const nothing = blocked.length > 0 && draft.description === before.description && draft.category === before.category && draft.type === before.type;
      return { ...base, card: { kind: 'edit', tx: last, before, draft, blocked, status: nothing ? 'cancelled' : 'pending' } };
    }
    return base;
  }

  const onSubmit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text || thinking) return;
    setInput('');
    send({ message: text }, text);
  };

  async function startRecording() {
    const mime = pickMime();
    if (!navigator.mediaDevices?.getUserMedia || !mime) return notify('Este navegador não grava áudio.', 'negative');
    let media: MediaStream | null = null;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      const tracks = media;
      const rec = new MediaRecorder(tracks, { mimeType: mime });
      stream.current = tracks;
      chunks.current = [];
      discard.current = false;
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = async () => {
        tracks.getTracks().forEach((t) => t.stop());
        if (stream.current === tracks) stream.current = null;
        setRecording(null);
        if (discard.current || !chunks.current.length) return;
        try {
          const blob = new Blob(chunks.current, { type: mime });
          const data = await blobToBase64(blob);
          if (discard.current) return;
          send({ audio: { data, mime } }, 'Áudio', true);
        } catch {
          notify('Não consegui ler o áudio.', 'negative');
        }
      };
      recorder.current = rec;
      rec.start();
      setElapsed(0);
      setRecording({ startedAt: Date.now() });
    } catch {
      media?.getTracks().forEach((t) => t.stop());
      stream.current = null;
      notify('Permita o uso do microfone para mandar áudio.', 'negative');
    }
  }

  function stopRecording(cancel = false) {
    discard.current = cancel;
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }

  async function confirm(m: Msg) {
    const card = m.card;
    if (!card || !('status' in card) || card.status !== 'pending') return;
    if (inFlight.current.has(m.id)) return;
    inFlight.current.add(m.id);
    try {
      if (card.kind !== 'insert' && !transactions.some((t) => t.id === card.tx.id)) {
        notify('Esse lançamento não existe mais.', 'negative');
        return setStatus(m.id, 'cancelled');
      }
      if (card.kind === 'delete') {
        setStatus(m.id, 'saving');
        await removeTransaction(card.tx.id, card.groupSize > 1 ? 'group' : 'single');
        notify(`"${card.tx.description}" excluído.`, 'negative');
        return settle(m.id, 'done');
      }
      // Correção criada com a compra completa e confirmada depois de uma parcela ser excluída:
      // recalcula com o grupo de agora; valor e data pedidos ficam de fora e o card passa a dizer isso
      let work = card;
      if (card.kind === 'edit' && card.tx.groupId) {
        const group = getGroup(card.tx.groupId);
        const asked = [
          Math.abs(card.draft.amount - card.before.amount) > 0.001 && 'valor',
          card.draft.date.slice(0, 10) !== card.before.date.slice(0, 10) && 'data',
        ].filter((x): x is string => !!x);
        if (isIncompleteGroup(group) && asked.length) {
          const base = groupToDraft(group);
          const draft: TxDraft = { ...base, description: card.draft.description, category: card.draft.category, type: card.draft.type };
          const nothing = draft.description === base.description && draft.category === base.category && draft.type === base.type;
          // o plano antigo era do rascunho antigo: descarta e monta outro coerente com o que será gravado
          work = { ...card, before: base, draft, blocked: asked, plan: undefined };
          if (nothing) {
            patch(m.id, { card: { ...work, status: 'cancelled' } });
            return notify('Nada foi corrigido: uma parcela desta compra foi excluída.', 'negative');
          }
        }
      }
      // O rascunho do card não muda: a gravação (com os ids novos) é montada uma vez e reaproveitada nas novas tentativas
      const plan = work.plan ?? planSave(work.draft, work.kind === 'edit' ? work.tx.id : undefined);
      if (!plan) {
        notify('Esse lançamento não existe mais.', 'negative');
        return setStatus(m.id, 'cancelled');
      }
      // grava 'saving' e o plano (e persiste, pelo efeito) antes do await: se a página recarregar, o card não volta a pedir Confirmar
      patch(m.id, { card: { ...work, status: 'saving', plan } });
      if (work.kind === 'insert') {
        const created = await addTransaction(work.draft, plan);
        notify(created.length > 1 ? `Registrado em ${created.length} parcelas.` : 'Lançamento registrado.', 'positive');
      } else {
        await updateTransaction(work.tx.id, work.draft, plan);
        notify(work.blocked?.length ? 'Lançamento corrigido em parte.' : 'Lançamento corrigido.', 'positive');
      }
      settle(m.id, 'done');
    } catch {
      settle(m.id, 'pending');
      notify('Não foi possível salvar. Tente de novo.', 'negative');
    } finally {
      inFlight.current.delete(m.id);
    }
  }

  // Ajustar: abre o formulário; só vira 'adjusted' se salvar, e volta a 'pending' se fechar sem salvar
  function adjust(m: Msg) {
    const card = m.card;
    if (!card || card.kind !== 'insert' || card.status !== 'pending') return;
    if (inFlight.current.has(m.id)) return;
    inFlight.current.add(m.id); // segura o id enquanto o formulário está aberto: Confirmar não roda junto
    setStatus(m.id, 'adjusting');
    actions.create(card.draft, {
      onSaved: () => settle(m.id, 'adjusted'),
      onClose: (saved) => {
        inFlight.current.delete(m.id);
        if (saved) return;
        // só desfaz se ainda estiver 'adjusting' (não pisa em outro estado)
        if (alive.current) setMessages((list) => list.map((x) => (x.id === m.id && x.card && 'status' in x.card && x.card.status === 'adjusting' ? { ...x, card: { ...x.card, status: 'pending' } as Card } : x)));
      },
    });
  }

  const isAction = (m: Msg) => m.card && m.card.kind !== 'query';
  const pendingCards = messages.filter((m) => isAction(m) && m.card && 'status' in m.card && m.card.status === 'pending').length;
  const savingCards = messages.filter((m) => isAction(m) && m.card && 'status' in m.card && m.card.status === 'saving').length;
  const empty = messages.length === 0;

  return (
    <div className="fin-chat">
      <header className="fin-chat__head">
        <span className="fin-chat__avatar"><LogoMark size={26} /></span>
        <div>
          <h1 className="fin-chat__name serif">Fin</h1>
          <p className="fin-chat__role">seu assistente financeiro</p>
        </div>
        {!empty && (
          <button type="button" className="btn btn--ghost btn--sm fin-chat__clear" onClick={() => setConfirmClear(true)}>Limpar</button>
        )}
      </header>

      {/* A barra de escrever fica dentro da área que rola, presa embaixo (sticky):
          as mensagens passam por trás dela, desfocadas, em vez de sumirem num corte seco */}
      <div className="fin-chat__log" ref={logRef}>
        <div className="fin-chat__column fin-chat__thread" role="log" aria-live="polite" aria-label="Conversa com o Fin">
          {empty && (
            <div className="fin-chat__hello">
              <LogoMark size={44} />
              <p className="serif">Oi! Me conta um gasto, um ganho ou pergunte sobre o seu mês.</p>
              <p className="text-secondary">Por texto ou áudio. Eu mostro antes de gravar qualquer coisa.</p>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`bubble-row bubble-row--${m.role}`}>
              {m.text && <p className={`bubble bubble--${m.role}${m.audio ? ' bubble--audio' : ''}${m.error ? ' bubble--error' : ''}`}>{m.audio && <span aria-hidden="true">🎙 </span>}{m.text}</p>}
              {failed?.errorId === m.id && (
                <div className="fin-card__actions fin-card__actions--one">
                  <button type="button" onClick={() => send(failed.req, failed.text, failed.audio, failed)} disabled={thinking}>Tentar de novo</button>
                </div>
              )}
              {m.card && (
                <FinCard
                  card={m.card}
                  onConfirm={() => confirm(m)}
                  onCancel={() => setStatus(m.id, 'cancelled')}
                  onAdjust={m.card.kind === 'insert' ? () => adjust(m) : undefined}
                />
              )}
            </div>
          ))}
          {thinking && (
            <div className="bubble-row bubble-row--fin">
              <p className="bubble bubble--fin bubble--typing" aria-label="O Fin está pensando"><span /><span /><span /></p>
            </div>
          )}
        </div>

      <footer className="fin-chat__composer">
        <div className="fin-chat__column">
          {empty && (
            <div className="fin-chat__suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => send({ message: s }, s)} disabled={thinking}>{s}</button>
              ))}
            </div>
          )}
          {recording ? (
            <div className="composer composer--recording">
              <button type="button" className="icon-btn" onClick={() => stopRecording(true)} aria-label="Cancelar gravação"><IconClose /></button>
              <span className="composer__rec"><i aria-hidden="true" /> Gravando… {elapsed}s</span>
              <button type="button" className="composer__send" onClick={() => stopRecording()} aria-label="Enviar áudio"><IconSend size={18} /></button>
            </div>
          ) : (
            <form className="composer" onSubmit={onSubmit}>
              <label htmlFor="fin-input" className="sr-only">Mensagem para o Fin</label>
              <textarea
                id="fin-input"
                className="composer__input"
                rows={1}
                placeholder="Escreva ou toque no microfone"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    onSubmit();
                  }
                }}
                maxLength={500}
              />
              {input.trim() ? (
                <button type="submit" className="composer__send" disabled={thinking} aria-label="Enviar"><IconSend size={18} /></button>
              ) : (
                <button type="button" className="composer__send" onClick={startRecording} disabled={thinking} aria-label="Gravar áudio">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
                </button>
              )}
            </form>
          )}
        </div>
      </footer>
      </div>
      {actions.dialogs}
      <ConfirmDialog
        open={confirmClear}
        title="Limpar conversa"
        message={[
          pendingCards > 0 && `Há ${pendingCards} ${pendingCards === 1 ? 'lançamento ainda não confirmado que será descartado' : 'lançamentos ainda não confirmados que serão descartados'}.`,
          savingCards > 0 && `${savingCards} ainda gravando; ${savingCards === 1 ? 'ele termina' : 'eles terminam'} mesmo se apagar a conversa.`,
        ].filter(Boolean).join(' ') || 'Apagar a conversa?'}
        confirmLabel="Apagar"
        danger
        onConfirm={() => {
          setConfirmClear(false);
          setFailed(null);
          setMessages([]);
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}

const STATUS_TEXT: Record<Card['kind'], Partial<Record<Status, string>>> = {
  insert: { done: 'Registrado.', cancelled: 'Descartado.', adjusting: 'Ajustando no formulário…', adjusted: 'Registrado (ajustado no formulário).' },
  delete: { done: 'Excluído.', cancelled: 'Mantido.' },
  edit: { done: 'Corrigido.', cancelled: 'Sem alterações.' },
  query: {},
};
const UNKNOWN_TEXT = 'Não sei se foi salvo. Confira em Lançamentos.';

function FinCard({ card, onConfirm, onCancel, onAdjust }: { card: Card; onConfirm: () => void; onCancel: () => void; onAdjust?: () => void }) {
  if (card.kind === 'query') return <QueryCard r={card.result} />;
  const busy = card.status === 'saving';
  const pending = card.status === 'pending' || busy; // 'saving' mantém os botões, só que travados
  const blockedList = card.kind === 'edit' ? card.blocked ?? [] : [];
  const statusText =
    card.status === 'unknown'
      ? UNKNOWN_TEXT
      : card.kind === 'edit' && card.status === 'cancelled' && blockedList.length && !changesApplicable(card)
        ? 'Nada para corrigir: uma parcela desta compra foi excluída.'
        : card.kind === 'edit' && card.status === 'done' && blockedList.length
          ? `Corrigido em parte: ${blockedList.join(' e ')} não ${blockedList.length > 1 ? 'mudam' : 'muda'} porque uma parcela desta compra foi excluída.`
          : STATUS_TEXT[card.kind][card.status];

  if (card.kind === 'insert') {
    const d = card.draft;
    const c = getCategory(d.category);
    const { int, cents } = amountParts(d.amount);
    return (
      <div className={`fin-card${pending ? '' : ' is-settled'}`}>
        <div className="fin-card__body">
          <p className="eyebrow">{d.type === 'income' ? 'Entrada' : 'Saída'} · {c.name}</p>
          <p className={`fin-card__amount serif${d.type === 'income' ? ' is-positive' : ''}`}><small>R$</small>{int}<small>,{cents}</small></p>
          <p>{d.description}</p>
        </div>
        <dl className="fin-card__facts">
          <dt>Data</dt><dd>{formatDate(d.date)}</dd>
          <dt>Parcelas</dt><dd>{d.installments > 1 ? installmentSummary(d.amount, d.installments) : 'à vista'}</dd>
        </dl>
        {pending ? (
          <div className="fin-card__actions">
            <button type="button" onClick={onCancel} disabled={busy}>Descartar</button>
            <button type="button" onClick={onAdjust} disabled={busy}>Ajustar</button>
            <button type="button" className="is-primary" onClick={onConfirm} disabled={busy}>{busy ? 'Salvando…' : 'Confirmar'}</button>
          </div>
        ) : (
          <p className={`fin-card__status${card.status === 'done' || card.status === 'adjusted' ? ' is-positive' : ''}`}>{statusText}</p>
        )}
      </div>
    );
  }

  const tx = card.tx;
  return (
    <div className={`fin-card${pending ? '' : ' is-settled'}`}>
      <div className="fin-card__body">
        <p className="eyebrow">{card.kind === 'delete' ? 'Excluir' : 'Corrigir'} · último lançamento</p>
        <p className="fin-card__line">
          <span>{tx.description}</span>
          <span>{tx.type === 'income' ? '+' : '−'} {formatBRL(tx.amount)}</span>
        </p>
        <p className="text-secondary">
          {getCategory(tx.category).name} · {formatDate(tx.date)}
          {card.kind === 'delete' && card.groupSize > 1 ? ` · as ${card.groupSize} parcelas` : ''}
        </p>
      </div>
      {card.kind === 'edit' && (
        <dl className="fin-card__facts">
          {changes(card.before, card.draft).map(([label, before, after]) => (
            <div key={label} className="fin-card__change">
              <dt>{label}</dt>
              <dd><s>{before}</s> → <b>{after}</b></dd>
            </div>
          ))}
        </dl>
      )}
      {card.kind === 'edit' && !!card.blocked?.length && (
        <p className="text-secondary">
          Não dá para mudar {card.blocked.join(' e ')}: algumas parcelas desta compra foram excluídas. Só descrição, categoria e tipo mudam.
        </p>
      )}
      {pending ? (
        <div className="fin-card__actions fin-card__actions--two">
          <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button type="button" className={card.kind === 'delete' ? 'is-danger' : 'is-primary'} onClick={onConfirm} disabled={busy}>
            {busy ? 'Salvando…' : card.kind === 'delete' ? 'Excluir' : 'Corrigir'}
          </button>
        </div>
      ) : (
        <p className={`fin-card__status${card.status === 'done' ? ' is-positive' : ''}`}>{statusText}</p>
      )}
    </div>
  );
}

/** Há alguma mudança que o app aplicaria (descrição, categoria ou tipo)? */
function changesApplicable(card: Extract<Card, { kind: 'edit' }>): boolean {
  const { before: a, draft: d } = card;
  return d.description !== a.description || d.category !== a.category || d.type !== a.type;
}

/** Lista o que muda entre o lançamento (ou a compra parcelada inteira) e a correção. */
function changes(a: TxDraft, d: TxDraft): [string, string, string][] {
  const out: [string, string, string][] = [];
  if (d.description !== a.description) out.push(['Descrição', a.description, d.description]);
  if (Math.abs(d.amount - a.amount) > 0.001) out.push([a.installments > 1 ? 'Valor total' : 'Valor', formatBRL(a.amount), formatBRL(d.amount)]);
  if (d.date.slice(0, 10) !== a.date.slice(0, 10)) out.push(['Data', formatDate(a.date), formatDate(d.date)]);
  if (d.category !== a.category) out.push(['Categoria', getCategory(a.category).name, getCategory(d.category).name]);
  if (d.type !== a.type) out.push(['Tipo', a.type === 'income' ? 'Entrada' : 'Saída', d.type === 'income' ? 'Entrada' : 'Saída']);
  return out.length ? out : [['Sem mudanças', '—', '—']];
}

/** Lançamentos mostrados no card de lista; o resto fica em Lançamentos. */
const LIST_SHOWN = 10;

function QueryCard({ r }: { r: QueryResult }) {
  const label = r.type === 'income' ? 'Entrou' : r.type === 'expense' ? 'Saiu' : 'Saldo';
  const { int, cents } = amountParts(r.total);
  const max = Math.max(...r.groups.map((g) => g.value), 1);
  return (
    <div className="fin-card">
      <div className="fin-card__body">
        <p className="eyebrow">{label} · {formatDate(r.from)} a {formatDate(r.to)}</p>
        <p className={`fin-card__amount serif${r.type === 'all' ? (r.total >= 0 ? ' is-positive' : ' is-negative') : r.type === 'income' ? ' is-positive' : ''}`}>
          {r.type === 'all' && <span>{r.total >= 0 ? '+' : '−'}</span>}<small>R$</small>{int}<small>,{cents}</small>
        </p>
        <p className="text-secondary">
          {r.count} {r.count === 1 ? 'lançamento' : 'lançamentos'}
          {r.type === 'all' && ` · entrou ${formatBRL(r.income)} · saiu ${formatBRL(r.expense)}`}
        </p>
      </div>
      {r.groups.length > 0 && (
        <ul className="fin-card__groups">
          {r.groups.slice(0, 6).map((g) => (
            <li key={g.label}>
              <span>{/^[0-9]{4}-[0-9]{2}$/.test(g.label) ? monthLabel(g.label) : g.label}</span>
              <span>{formatBRL(g.value)}</span>
              <i style={{ width: `${(g.value / max) * 100}%`, background: g.color ?? 'var(--text-secondary)' }} />
            </li>
          ))}
        </ul>
      )}
      {r.items && r.items.length > 0 && (
        <ul className="fin-card__items">
          {r.items.slice(0, LIST_SHOWN).map((t) => (
            <li key={t.id}>
              <span className="fin-card__item-date">{formatDate(t.date).slice(0, 5)}</span>
              <span className="fin-card__item-desc">{t.description}{t.installments >= 2 ? ` (${t.installmentIndex}/${t.installments})` : ''}</span>
              <span className={t.type === 'income' ? 'is-positive' : undefined}>{formatSigned(t.type === 'income' ? t.amount : -t.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {r.items && r.count > Math.min(r.items.length, LIST_SHOWN) && (
        <p className="fin-card__foot">E mais {r.count - Math.min(r.items.length, LIST_SHOWN)}. A lista completa fica em Lançamentos.</p>
      )}
      {!r.items && r.biggest && r.count > 1 && r.type !== 'all' && (
        <p className="fin-card__foot">Maior: {r.biggest.description} · {formatSigned(r.biggest.type === 'income' ? r.biggest.amount : -r.biggest.amount)} em {formatDate(r.biggest.date)}</p>
      )}
    </div>
  );
}
