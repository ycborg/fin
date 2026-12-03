// Entrega notificações Web Push do Fin. Roda só na rede interna do Docker (sem porta publicada):
// o n8n decide o que avisar e quando, e chama POST http://fin-push:8080/enviar.
//
// Corpo: { "inscricoes": [{ "endpoint", "p256dh", "auth" }], "aviso": { "title", "body", "url", "tag" } }
// Resposta: { "resultados": [{ "endpoint", "ok", "status", "expirada" }] }
//   expirada = true quando o serviço de push diz que o aparelho não existe mais (404/410): o n8n desativa.
//
// Chaves VAPID (identificam o Fin para os serviços de push) vêm do ambiente: VAPID_PUBLIC, VAPID_PRIVATE,
// VAPID_SUBJECT (URL https do app). Para gerar um par novo: docker compose run --rm fin-push node server.js --gerar-chaves
'use strict';
const http = require('node:http');
const webpush = require('web-push');

if (process.argv.includes('--gerar-chaves')) {
  const k = webpush.generateVAPIDKeys();
  console.log(`VAPID_PUBLIC=${k.publicKey}\nVAPID_PRIVATE=${k.privateKey}`);
  process.exit(0);
}

const { VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT } = process.env;
if (!VAPID_PUBLIC || !VAPID_PRIVATE || !VAPID_SUBJECT) {
  console.error('Faltam VAPID_PUBLIC, VAPID_PRIVATE ou VAPID_SUBJECT no ambiente.');
  process.exit(1);
}
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

// Só os serviços de push dos navegadores: o endpoint vem do aparelho do usuário, e sem essa lista
// daria para fazer o servidor mandar requisições para qualquer endereço (inclusive da rede interna)
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
function endpointValido(e) {
  try {
    const u = new URL(e);
    return u.protocol === 'https:' && HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

const MAX_CORPO = 256 * 1024;
const MAX_INSCRICOES = 50;

async function enviar({ inscricoes, aviso }) {
  if (!Array.isArray(inscricoes) || inscricoes.length > MAX_INSCRICOES) throw new Error('inscricoes inválidas');
  if (!aviso || typeof aviso.title !== 'string' || !aviso.title) throw new Error('aviso sem título');
  const payload = JSON.stringify({
    title: aviso.title.slice(0, 120),
    body: String(aviso.body || '').slice(0, 300),
    url: String(aviso.url || '/fin/').slice(0, 200),
    tag: String(aviso.tag || 'fin').slice(0, 100),
  });
  return Promise.all(inscricoes.map(async (s) => {
    if (!s || !endpointValido(s.endpoint)) return { endpoint: s?.endpoint, ok: false, status: 0, expirada: true };
    try {
      // TTL 24 h: aparelho desligado recebe quando ligar, desde que no mesmo dia
      const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'normal' });
      return { endpoint: s.endpoint, ok: true, status: r.statusCode, expirada: false };
    } catch (e) {
      const status = e.statusCode || 0;
      return { endpoint: s.endpoint, ok: false, status, expirada: status === 404 || status === 410 };
    }
  }));
}

http.createServer((req, res) => {
  const responder = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && req.url === '/saude') return responder(200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/enviar') return responder(404, { erro: 'não encontrado' });
  let corpo = '';
  req.on('data', (c) => {
    corpo += c;
    if (corpo.length > MAX_CORPO) req.destroy();
  });
  req.on('end', async () => {
    try {
      const resultados = await enviar(JSON.parse(corpo));
      responder(200, { resultados });
    } catch (e) {
      responder(400, { erro: e.message });
    }
  });
}).listen(8080, () => console.log('fin-push ouvindo na 8080 (rede interna)'));
