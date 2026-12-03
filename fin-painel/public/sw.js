// Service worker do Fin: só notificações (Web Push).
// De propósito, NÃO tem "fetch": não guarda cópia do app nem responde pedidos. Assim o app continua
// sempre vindo do servidor e a atualização automática (src/lib/appUpdate.ts) segue funcionando.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let aviso = {};
  try {
    aviso = event.data ? event.data.json() : {};
  } catch {
    aviso = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(aviso.title || 'Fin', {
      body: aviso.body || '',
      // Sem "icon": no Android ele vira uma segunda imagem à direita (o ícone do app já aparece à esquerda).
      // "badge" é o ícone da barra de status: silhueta branca do logo (o sistema usa só a transparência).
      badge: '/fin/badge-96.png',
      // Mesmo tag substitui o aviso anterior do mesmo tipo em vez de empilhar
      tag: aviso.tag || 'fin',
      data: { url: aviso.url || '/fin/' },
    }),
  );
});

// Tocar na notificação: traz o Fin para a frente (ou abre) já na tela do aviso
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/fin/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (abertas) => {
      const fin = abertas.find((c) => c.url.startsWith(self.registration.scope));
      if (fin) {
        await fin.focus();
        if ('navigate' in fin) return fin.navigate(url);
        return undefined;
      }
      return self.clients.openWindow(url);
    }),
  );
});
