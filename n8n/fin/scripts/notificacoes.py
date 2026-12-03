"""Gera o fluxo "FIN Notificações": avisos no celular (Web Push) e os endpoints que o app usa para ativá-los.

Uso: python scripts/notificacoes.py  ->  workflows/fin-notificacoes.json

Endpoints (atrás do login do Caddy, que manda o usuário em X-Fin-Usuario):
  POST /webhook/fin-api/push/subscribe    {"subscription": {endpoint, keys: {p256dh, auth}}, "showValues": true}
                                          ativa (ou atualiza) este aparelho para o usuário
  POST /webhook/fin-api/push/unsubscribe  {"endpoint": "..."}  desativa este aparelho
  POST /webhook/fin-api/push/test         {"endpoint": "..."}  manda uma notificação de teste só para ele

Rotina das 09:00 de Brasília, para quem tem aparelho ativo:
  - conta fixa (saída) que vence AMANHÃ e ainda não foi registrada no mês        -> "vence amanhã"
  - conta fixa (saída) que venceu ONTEM e continua sem registro (avisa uma vez)  -> "ficou para trás"
  - dia 1: resumo do mês que fechou (saldo, entrou, saiu)
Rotina das 20:00: quem está há 7 dias ou mais sem lançar nada recebe "Uma semana sem lançamentos"
  (uma vez por período parado: lançou de novo, volta a valer).
Textos curtos de propósito: notificação se lê em uma ou duas linhas.
  "Registrada" segue a regra do app (src/lib/bills.ts, paysBill): lançamento ligado à conta, ou com
  todas as palavras do nome da conta. Cada aviso é reservado em notificacoes_enviadas antes do envio,
  então rodar duas vezes no mesmo dia não repete nada.

Quem entrega é o serviço fin-push (n8n/vm/fin-push), na rede interna do Docker. Aparelho que o serviço
de push dá como inexistente (404/410) é desativado.
"""
from comum import credencial, fabrica, fluxo_de_erro, salvar

CREDENCIAL_PG = credencial("postgres", "postgres-fin", "Postgres - Fin")
FIN_PUSH = "http://fin-push:8080/enviar"
JSON_PARAM = "convert_from(decode($1, 'base64'), 'UTF8')::jsonb"

node, _webhook = fabrica("fin-notificacoes")


def webhook(name, path, y):
    return _webhook(name, path, "POST", 0, y, {"path": path, "httpMethod": "POST", "responseMode": "responseNode", "options": {}})


def postgres(name, x, y, query, param=None, **extra):
    options = {"queryReplacement": param} if param else {}
    return node(name, "n8n-nodes-base.postgres", 2.6, x, y, {"operation": "executeQuery", "query": query, "options": options},
                credentials=CREDENCIAL_PG, alwaysOutputData=True, **extra)


def code(name, x, y, js, **extra):
    return node(name, "n8n-nodes-base.code", 2, x, y, {"mode": "runOnceForAllItems", "jsCode": js}, **extra)


def responder(name, x, y):
    return node(name, "n8n-nodes-base.respondToWebhook", 1.1, x, y, {"respondWith": "firstIncomingItem", "options": {}})


def enviar_push(name, x, y):
    # Um item por envio: {inscricoes, aviso}. Erro do serviço não derruba os outros envios.
    return node(name, "n8n-nodes-base.httpRequest", 4.3, x, y, {
        "method": "POST", "url": FIN_PUSH, "sendBody": True, "specifyBody": "json",
        "jsonBody": "={{ JSON.stringify({ inscricoes: $json.inscricoes, aviso: $json.aviso }) }}",
        "options": {"timeout": 20000},
    }, onError="continueRegularOutput")


# Mesmo formato de usuário dos scripts de login; mesma lista de serviços de push do fin-push
USUARIO_JS = r"""const USUARIO = String($input.first().json.headers?.['x-fin-usuario'] ?? '');
if (!/^[a-z][a-z0-9]{1,30}$/.test(USUARIO)) throw new Error('Usuário não identificado');
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
// Sem URL(): o ambiente de código do n8n não tem; o host sai de uma regex (https://host[:porta]/...)
const endpointValido = (e) => {
  const m = /^https:\/\/([a-z0-9.-]+)(?::[0-9]+)?\/[^\s]*$/i.exec(String(e ?? ''));
  return !!m && String(e).length <= 1000 && HOSTS.some((h) => h.test(m[1].toLowerCase()));
};
"""

VALIDAR_INSCRICAO = USUARIO_JS + r"""
const b = $input.first().json.body || {};
const s = b.subscription || {};
const p256dh = String(s.keys?.p256dh ?? ''), auth = String(s.keys?.auth ?? '');
if (!endpointValido(s.endpoint) || !/^[A-Za-z0-9_=-]{20,200}$/.test(p256dh) || !/^[A-Za-z0-9_=-]{10,100}$/.test(auth)) throw new Error('Inscrição inválida');
const dados = { endpoint: String(s.endpoint), p256dh, auth, mostrar: b.showValues !== false };
return [{ json: { usuario: USUARIO, b64: Buffer.from(JSON.stringify(dados), 'utf8').toString('base64') } }];
"""

VALIDAR_ENDPOINT = USUARIO_JS + r"""
const endpoint = String($input.first().json.body?.endpoint ?? '');
if (!endpointValido(endpoint)) throw new Error('Aparelho inválido');
return [{ json: { usuario: USUARIO, b64: Buffer.from(JSON.stringify({ endpoint }), 'utf8').toString('base64') } }];
"""

MONTAR_TESTE = r"""
const i = $input.first().json;
if (!i.endpoint) throw new Error('Este aparelho não está com as notificações ativas');
return [{ json: {
  inscricoes: [{ endpoint: i.endpoint, p256dh: i.p256dh, auth: i.auth }],
  aviso: { title: 'Notificações do Fin ativadas', body: i.mostrar_valores
    ? 'Os avisos de contas e o resumo do mês vão chegar aqui.'
    : 'Os avisos vão chegar sem mostrar valores.', url: '/fin/#/visao-geral', tag: 'fin-teste' },
} }];
"""

RESULTADO_TESTE = r"""
const r = $input.first().json?.resultados?.[0];
if (!r?.ok) throw new Error('O serviço de push recusou o envio' + (r?.status ? ' (' + r.status + ')' : ''));
return [{ json: { ok: true } }];
"""

# Dados de quem tem aparelho ativo: contas fixas e lançamentos do mês passado em diante
CARREGAR = """select i.usuario,
  (select coalesce(json_agg(json_build_object('id', c.id, 'descricao', c.descricao, 'valor', c.valor::float8, 'dia', c.dia,
      'tipo', c.tipo, 'categoria', c.categoria)), '[]'::json)
     from contas_fixas c where c.usuario = i.usuario and c.excluido_em is null and not c.ignorada) as contas,
  (select coalesce(json_agg(json_build_object('descricao', l.descricao, 'valor', l.valor::float8, 'data', to_char(l.data, 'YYYY-MM-DD'),
      'tipo', l.tipo, 'categoria', l.categoria, 'contaId', l.conta_fixa_id, 'parcelas', l.parcelas)), '[]'::json)
     from lancamentos l where l.usuario = i.usuario and l.excluido_em is null
       and l.data >= (date_trunc('month', (now() at time zone 'America/Sao_Paulo')) - interval '1 month')::date) as lancamentos,
  (select to_char(max(l.criado_em) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS') from lancamentos l
     where l.usuario = i.usuario and l.excluido_em is null) as ultimo
from (select distinct usuario from push_inscricoes where desativada_em is null) i"""

# Regra de "conta registrada" igual à do app (fin-painel/src/lib/bills.ts) e os textos dos avisos
DECIDIR = r"""
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'para', 'pra', 'com', 'no', 'na', 'meu', 'minha']);
const palavras = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !STOP.has(w));
const paga = (t, c) => {
  if (t.contaId) return t.contaId === c.id;
  if (t.tipo !== c.tipo || (t.parcelas ?? 1) >= 2) return false;
  const tem = new Set(palavras(t.descricao)), precisa = palavras(c.descricao);
  return precisa.length > 0 && precisa.every((w) => tem.has(w));
};
const tz = 'America/Sao_Paulo';
const hoje = DateTime.now().setZone(tz).startOf('day');
const iso = (d) => d.toFormat('yyyy-MM-dd');
const mesDe = (d) => d.toFormat('yyyy-MM');
// Dia 31 vira o último dia em meses curtos (igual ao app)
const vencimento = (c, d) => d.set({ day: Math.min(c.dia, d.daysInMonth) });
const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Resumo do mês sem centavos: "R$ 2.700" cabe melhor numa linha
const brlInteiro = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
// Rodada das 20h: só o aviso de semana parada; a das 9h faz contas e resumo
const noite = $('Todo dia 20:00').isExecuted;
const nomes = (l) => l.length === 1 ? l[0] : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1];
const MESES = ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];

const out = [];
for (const { json: u } of $input.all()) {
  if (!u.usuario) continue;
  const contas = (u.contas || []).filter((c) => c.tipo === 'expense');
  const lancs = u.lancamentos || [];
  // Contas que vencem em `dia` e não têm lançamento no mês dela (um lançamento paga uma conta só)
  const pendentes = (dia) => {
    const doMes = lancs.filter((t) => t.data.slice(0, 7) === mesDe(dia));
    const usados = new Set();
    const lista = [];
    for (const c of [...contas].sort((a, b) => a.dia - b.dia)) {
      const i = doMes.findIndex((t, k) => !usados.has(k) && paga(t, c));
      if (i >= 0) { usados.add(i); continue; }
      if (iso(vencimento(c, dia)) === iso(dia)) lista.push(c);
    }
    return lista;
  };

  // Textos curtos: notificação se lê em uma ou duas linhas. Título diz o quê; corpo, quanto (ou nada).
  const amanha = hoje.plus({ days: 1 }), ontem = hoje.minus({ days: 1 });
  if (!noite) {
    const vencem = pendentes(amanha);
    if (vencem.length) {
      const total = vencem.reduce((s, c) => s + c.valor, 0);
      const um = vencem.length === 1;
      const titulo = um ? vencem[0].descricao + ' vence amanhã' : vencem.length + ' contas vencem amanhã';
      out.push({ usuario: u.usuario, chave: 'vence:' + iso(amanha), url: '/fin/#/visao-geral', tag: 'fin-vence',
        comValores: { title: titulo, body: um ? brl(total) : brl(total) + ' no total' },
        semValores: { title: titulo, body: um ? '' : nomes(vencem.map((c) => c.descricao)) } });
    }
    const atrasadas = pendentes(ontem);
    if (atrasadas.length) {
      const total = atrasadas.reduce((s, c) => s + c.valor, 0);
      const um = atrasadas.length === 1;
      const titulo = um ? atrasadas[0].descricao + ' venceu ontem' : atrasadas.length + ' contas venceram ontem';
      out.push({ usuario: u.usuario, chave: 'atrasada:' + iso(ontem), url: '/fin/#/visao-geral', tag: 'fin-atrasada',
        comValores: { title: titulo, body: brl(total) + ' · ainda sem registro' },
        semValores: { title: titulo, body: 'Ainda sem registro' } });
    }

    if (hoje.day === 1) {
      const mes = hoje.minus({ months: 1 });
      const doMes = lancs.filter((t) => t.data.slice(0, 7) === mesDe(mes));
      if (doMes.length) {
        let entrou = 0, saiu = 0;
        for (const t of doMes) t.tipo === 'income' ? (entrou += t.valor) : (saiu += t.valor);
        const saldo = entrou - saiu;
        const nomeMes = MESES[mes.month - 1];
        const Nome = nomeMes[0].toUpperCase() + nomeMes.slice(1);
        out.push({ usuario: u.usuario, chave: 'resumo:' + mesDe(mes), url: '/fin/#/visao-geral', tag: 'fin-resumo',
          comValores: { title: Nome + ' fechou em ' + (saldo >= 0 ? '+' : '−') + brlInteiro(Math.abs(saldo)),
                        body: 'Entrou ' + brlInteiro(entrou) + ' · saiu ' + brlInteiro(saiu) },
          semValores: { title: 'Resumo de ' + nomeMes + ' pronto', body: '' } });
      }
    }
  } else if (u.ultimo) {
    // Uma semana sem lançar nada: pergunta uma vez por período parado (a chave é o último lançamento;
    // lançou de novo, a chave muda e o aviso volta a valer)
    const ultimo = DateTime.fromISO(u.ultimo).setZone(tz);
    if (hoje.diff(ultimo.startOf('day'), 'days').days >= 7) {
      const aviso = { title: 'Uma semana sem lançamentos', body: 'Esqueceu de anotar algo?' };
      out.push({ usuario: u.usuario, chave: 'parado:' + ultimo.toISO(), url: '/fin/#/fin', tag: 'fin-parado', comValores: aviso, semValores: aviso });
    }
  }
}
if (!out.length) return [];
return [{ json: { b64: Buffer.from(JSON.stringify(out), 'utf8').toString('base64') } }];
"""

# Reserva cada aviso (usuario + chave). Só os que ainda não existiam voltam, com os aparelhos do usuário.
RESERVAR = f"""with avisos as (
  select * from jsonb_to_recordset({JSON_PARAM})
    as x(usuario text, chave text, url text, tag text, "comValores" jsonb, "semValores" jsonb)
),
novos as (
  insert into notificacoes_enviadas (usuario, chave)
  select usuario, chave from avisos
  on conflict do nothing
  returning usuario, chave
)
select a.usuario, a.chave, a.url, a.tag, a."comValores", a."semValores",
  (select coalesce(json_agg(json_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth, 'mostrar', p.mostrar_valores)), '[]'::json)
     from push_inscricoes p where p.usuario = a.usuario and p.desativada_em is null) as aparelhos
from avisos a join novos n using (usuario, chave)"""

# Um envio por aviso e por versão (com ou sem valores), cada um para os aparelhos daquela preferência
MONTAR_ENVIOS = r"""
const out = [];
for (const { json: a } of $input.all()) {
  if (!a.chave) continue;
  for (const mostrar of [true, false]) {
    const inscricoes = (a.aparelhos || []).filter((p) => p.mostrar === mostrar).map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth }));
    if (!inscricoes.length) continue;
    const texto = mostrar ? a.comValores : a.semValores;
    out.push({ json: { inscricoes, aviso: { title: texto.title, body: texto.body, url: a.url, tag: a.tag } } });
  }
}
return out;
"""

# Aparelhos que o serviço de push deu como inexistentes (404/410) são desativados
EXPIRADAS = r"""
const endpoints = $input.all().flatMap((i) => i.json?.resultados || []).filter((r) => r.expirada && r.endpoint).map((r) => r.endpoint);
if (!endpoints.length) return [];
return [{ json: { b64: Buffer.from(JSON.stringify(endpoints), 'utf8').toString('base64') } }];
"""

PARAM_B64_USUARIO = "={{ $json.b64 }},{{ $json.usuario }}"

nodes = [
    # --- Ativar / atualizar este aparelho ---
    webhook("POST push/subscribe", "fin-api/push/subscribe", 0),
    code("Validar inscrição", 250, 0, VALIDAR_INSCRICAO),
    # Mesmo aparelho de outro usuário (celular compartilhado): passa a ser de quem ativou agora
    postgres("Gravar inscrição", 500, 0, f"""insert into push_inscricoes (usuario, endpoint, p256dh, auth, mostrar_valores)
select $2, x.endpoint, x.p256dh, x.auth, x.mostrar
from jsonb_to_record({JSON_PARAM}) as x(endpoint text, p256dh text, auth text, mostrar boolean)
on conflict (endpoint) do update set usuario = excluded.usuario, p256dh = excluded.p256dh, auth = excluded.auth,
  mostrar_valores = excluded.mostrar_valores, desativada_em = null
returning mostrar_valores as "showValues\"""", PARAM_B64_USUARIO),
    code("Inscrição gravada", 750, 0, "return [{ json: { ok: true, showValues: $input.first().json.showValues !== false } }];"),
    responder("Responder inscrição", 1000, 0),

    # --- Desativar este aparelho ---
    webhook("POST push/unsubscribe", "fin-api/push/unsubscribe", 250),
    code("Validar desativação", 250, 250, VALIDAR_ENDPOINT),
    postgres("Desativar aparelho", 500, 250, f"""update push_inscricoes set desativada_em = now()
where usuario = $2 and desativada_em is null and endpoint = ({JSON_PARAM})->>'endpoint'
returning id""", PARAM_B64_USUARIO),
    code("Aparelho desativado", 750, 250, "return [{ json: { ok: true } }];"),
    responder("Responder desativação", 1000, 250),

    # --- Notificação de teste para este aparelho ---
    webhook("POST push/test", "fin-api/push/test", 500),
    code("Validar teste", 250, 500, VALIDAR_ENDPOINT),
    postgres("Aparelho do teste", 500, 500, f"""select endpoint, p256dh, auth, mostrar_valores from push_inscricoes
where usuario = $2 and desativada_em is null and endpoint = ({JSON_PARAM})->>'endpoint'""", PARAM_B64_USUARIO),
    code("Montar teste", 750, 500, MONTAR_TESTE),
    enviar_push("Enviar teste", 1000, 500),
    code("Resultado do teste", 1250, 500, RESULTADO_TESTE),
    responder("Responder teste", 1500, 500),

    # --- Rotina diária ---
    node("Todo dia 09:00", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 800, {"rule": {"interval": [{"triggerAtHour": 9}]}}),
    node("Todo dia 20:00", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 1000, {"rule": {"interval": [{"triggerAtHour": 20}]}}),
    postgres("Carregar dados", 250, 800, CARREGAR),
    code("Decidir avisos", 500, 800, DECIDIR),
    postgres("Reservar avisos", 750, 800, RESERVAR, "={{ $json.b64 }}"),
    code("Montar envios", 1000, 800, MONTAR_ENVIOS),
    enviar_push("Enviar", 1250, 800),
    code("Aparelhos expirados", 1500, 800, EXPIRADAS),
    postgres("Desativar expirados", 1750, 800, f"""update push_inscricoes set desativada_em = now()
where desativada_em is null and endpoint in (select value from jsonb_array_elements_text({JSON_PARAM}))""", "={{ $json.b64 }}"),
]


def liga(*nomes):
    return {a: {"main": [[{"node": b, "type": "main", "index": 0}]]} for a, b in zip(nomes, nomes[1:])}


connections = {}
connections.update(liga("POST push/subscribe", "Validar inscrição", "Gravar inscrição", "Inscrição gravada", "Responder inscrição"))
connections.update(liga("POST push/unsubscribe", "Validar desativação", "Desativar aparelho", "Aparelho desativado", "Responder desativação"))
connections.update(liga("POST push/test", "Validar teste", "Aparelho do teste", "Montar teste", "Enviar teste", "Resultado do teste", "Responder teste"))
connections.update(liga("Todo dia 20:00", "Carregar dados"))
connections.update(liga("Todo dia 09:00", "Carregar dados", "Decidir avisos", "Reservar avisos", "Montar envios", "Enviar",
                        "Aparelhos expirados", "Desativar expirados"))

# Sucesso não guarda dados (inscrições e valores); erro guarda e dispara o fluxo de erro (e-mail)
wf = {"name": "FIN Notificações", "nodes": nodes, "connections": connections,
      "settings": {"executionOrder": "v1", "errorWorkflow": fluxo_de_erro(), "timezone": "America/Sao_Paulo",
                   "saveDataSuccessExecution": "none", "saveDataErrorExecution": "all"}}
salvar(wf, "fin-notificacoes")
