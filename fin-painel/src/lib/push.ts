import { api } from './api';
import { KEYS, readJSON, writeJSON } from './storage';

/**
 * Notificações no celular (Web Push), por aparelho. Quem decide o que avisar e quando é o servidor
 * (fluxo "FIN Notificações" no n8n); aqui o app só pede permissão, registra o aparelho e o desativa.
 */

// Chave pública VAPID do servidor (identifica quem pode mandar notificações para este aparelho).
// Vem do build: fin-painel/.env.production (não é segredo; a privada fica só na VM).
const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
const SW_URL = `${import.meta.env.BASE_URL}sw.js`;

export type PushState =
  | 'unsupported'   // navegador sem Web Push (ou iPhone fora da Tela de Início)
  | 'unconfigured'  // build sem a chave pública
  | 'denied'        // o usuário bloqueou as notificações para o site
  | 'off'
  | 'on';

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** No iPhone, notificação só funciona com o app adicionado à Tela de Início. */
export const needsHomeScreen = () => isIOS() && !isStandalone();

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration(SW_URL)) ?? navigator.serviceWorker.register(SW_URL, { scope: import.meta.env.BASE_URL });
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(SW_URL);
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported() || needsHomeScreen()) return 'unsupported';
  if (!VAPID_PUBLIC) return 'unconfigured';
  if (Notification.permission === 'denied') return 'denied';
  return (await currentSubscription()) ? 'on' : 'off';
}

/** Mostrar valores na notificação (tela de bloqueio). Guardado no aparelho e enviado ao servidor. */
export const getShowValues = () => readJSON<boolean>(KEYS.pushShowValues, true);

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Pede permissão (precisa vir de um toque do usuário) e registra este aparelho. */
export async function enablePush(showValues: boolean): Promise<PushState> {
  if (!pushSupported() || needsHomeScreen()) return 'unsupported';
  if (!VAPID_PUBLIC) return 'unconfigured';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC) as BufferSource }));
  await api.pushSubscribe(sub.toJSON(), showValues);
  writeJSON(KEYS.pushShowValues, showValues);
  return 'on';
}

/** Troca só a preferência de valores (o aparelho já está ativo). */
export async function setShowValues(showValues: boolean): Promise<void> {
  const sub = await currentSubscription();
  if (sub) await api.pushSubscribe(sub.toJSON(), showValues);
  writeJSON(KEYS.pushShowValues, showValues);
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  // Avisa o servidor antes: se o cancelamento local falhar, pelo menos ele para de enviar
  await api.pushUnsubscribe(sub.endpoint);
  await sub.unsubscribe();
}

export async function sendTestPush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) throw new Error('As notificações não estão ativas neste aparelho.');
  await api.pushTest(sub.endpoint);
}
