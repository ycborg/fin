import { useEffect, useState } from 'react';
import { useToast } from '../context/ToastContext';
import { disablePush, enablePush, getShowValues, needsHomeScreen, pushState, sendTestPush, setShowValues, type PushState } from '../lib/push';
import { Modal } from './Modal';

interface Props {
  open: boolean;
  onClose: () => void;
}

const AVISOS = [
  ['Conta para vencer', 'na véspera, às 9h, se ainda não foi registrada'],
  ['Conta atrasada', 'uma vez, no dia seguinte ao vencimento, se continuar sem registro'],
  ['Resumo do mês', 'no dia 1, como fechou o mês anterior'],
  ['Semana sem lançamentos', 'às 20h, se passar 7 dias sem nada registrado (uma vez só)'],
] as const;

/** Liga/desliga as notificações neste aparelho. O que avisar e quando fica no servidor. */
export function NotificationsDialog({ open, onClose }: Props) {
  const notify = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [showValues, setShowValuesState] = useState(getShowValues);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) pushState().then(setState).catch(() => setState('unsupported'));
  }, [open]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.', 'negative');
    } finally {
      setBusy(false);
    }
  };

  const enable = () => run(async () => {
    const s = await enablePush(showValues);
    setState(s);
    if (s === 'on') notify('Notificações ativadas neste aparelho.', 'positive');
  });
  const disable = () => run(async () => {
    await disablePush();
    setState('off');
    notify('Notificações desativadas neste aparelho.');
  });
  const test = () => run(async () => {
    await sendTestPush();
    notify('Notificação de teste enviada. Ela chega em alguns segundos.');
  });
  const toggleValues = (v: boolean) => {
    setShowValuesState(v);
    if (state === 'on') run(() => setShowValues(v));
  };

  return (
    <Modal open={open} onClose={onClose} title="Notificações" subtitle="Avisos no celular, mesmo com o Fin fechado" size="sm">
      <div className="notif">
        <ul className="notif__list">
          {AVISOS.map(([title, when]) => (
            <li key={title}>
              <strong>{title}</strong>
              <span>{when}</span>
            </li>
          ))}
        </ul>

        {state === 'unsupported' && (
          <p className="notif__note">
            {needsHomeScreen()
              ? 'No iPhone, as notificações só funcionam com o Fin na Tela de Início: no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início", e abra o Fin por lá.'
              : 'Este navegador não recebe notificações. No celular, use o Fin instalado pelo Chrome (Android) ou pela Tela de Início (iPhone).'}
          </p>
        )}
        {state === 'unconfigured' && <p className="notif__note">As notificações ainda não foram configuradas no servidor.</p>}
        {state === 'denied' && (
          <p className="notif__note">
            As notificações do Fin estão bloqueadas neste aparelho. Para liberar, abra as configurações do site no navegador
            (ou do app, no Android) e permita as notificações. Depois volte aqui.
          </p>
        )}

        {(state === 'on' || state === 'off') && (
          <label className="check notif__values">
            <input type="checkbox" checked={showValues} disabled={busy} onChange={(e) => toggleValues(e.target.checked)} />
            Mostrar valores nas notificações
          </label>
        )}
        {(state === 'on' || state === 'off') && (
          <p className="notif__hint">{showValues ? 'Ex.: "Internet vence amanhã · R$ 119,90".' : 'Ex.: "Internet vence amanhã", sem o valor na tela de bloqueio.'}</p>
        )}

        <div className="notif__actions">
          {state === 'off' && <button type="button" className="btn btn--primary" disabled={busy} onClick={enable}>{busy ? 'Ativando…' : 'Ativar neste aparelho'}</button>}
          {state === 'on' && (
            <>
              <p className="notif__status">Ativadas neste aparelho.</p>
              <button type="button" className="btn btn--secondary" disabled={busy} onClick={test}>Enviar teste</button>
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={disable}>Desativar</button>
            </>
          )}
          {state === null && <p className="notif__status">Verificando…</p>}
        </div>
      </div>
    </Modal>
  );
}
