/**
 * Atualização do app instalado (PWA): o celular não recarrega o app sozinho quando sai uma versão nova,
 * principalmente quando ele só volta do segundo plano. Toda vez que o app volta a ficar visível (e a cada
 * 30 min com ele aberto), confere o version.json gerado no build; se a versão mudou, recarrega.
 * Se houver uma janela aberta (formulário que pode ter algo digitado), espera ela fechar.
 */

declare const __APP_VERSION__: string;

const CHECK_EVERY_MS = 30 * 60 * 1000;
let pendingReload = false;

const hasOpenDialog = () => !!document.querySelector('[role="dialog"][aria-modal="true"]');

function reloadWhenSafe() {
  if (!hasOpenDialog()) {
    window.location.reload();
    return;
  }
  // Janela aberta: recarrega assim que ela fechar (confere a cada 2 s)
  if (pendingReload) return;
  pendingReload = true;
  const timer = window.setInterval(() => {
    if (!hasOpenDialog()) {
      window.clearInterval(timer);
      window.location.reload();
    }
  }, 2000);
}

async function check() {
  if (import.meta.env.DEV || pendingReload) return;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return;
    const { version } = (await res.json()) as { version?: string };
    if (version && version !== __APP_VERSION__) reloadWhenSafe();
  } catch {
    // Sem rede ou sessão expirada: tenta de novo na próxima vez
  }
}

export function watchForUpdates(): void {
  check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  // Volta do "voltar" do navegador com a página guardada (bfcache)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) check();
  });
  window.setInterval(check, CHECK_EVERY_MS);
}
