"""Gera o fluxo "FIN Painel - API": endpoints que o painel usa para ler e gravar no Postgres da VM.

Uso: python scripts/painel_api.py  ->  workflows/fin-painel-api.json
(A versão antiga, que usava o Notion, está em scripts/painel_api_notion.py.)

Endpoints (todos atrás do login do Caddy):
  GET  /webhook/fin-api/transactions   lista todos os lançamentos
  POST /webhook/fin-api/create         {"items": [{id?, description, amount, date, category, type, billId?, purchaseId?,
                                                   installmentIndex?, installments?, createdAt?}]}
                                       id é gerado pelo painel: repetir o mesmo pedido não duplica (devolve os já gravados)
  POST /webhook/fin-api/update         {"ids": ["<uuid>", ...], "items": [...como no create]}
                                       troca os lançamentos antigos pelos novos numa única instrução SQL;
                                       repetir uma edição já aplicada devolve os novos já gravados
  POST /webhook/fin-api/delete         {"ids": ["<uuid>", ...]}   (exclusão lógica: excluido_em)
  No máximo MAX_ITENS (48) itens e ids por pedido: o limite de parcelas do app.
  GET  /webhook/fin-api/bills          contas fixas (inclui as sugestões recusadas, com ignored=true)
  POST /webhook/fin-api/bills/save     {"bill": {id?, description, amount, day, category, type, ignored}}
  POST /webhook/fin-api/bills/delete   {"id": "<uuid>"}   (exclusão lógica)

Usuários: cada lançamento e conta fixa tem dono (coluna usuario, vm/fin-usuarios.sql). O dono é o usuário
do login do Caddy, que o Caddy põe no cabeçalho X-Fin-Usuario (o que o navegador mandar nesse cabeçalho é
sobrescrito). Toda consulta filtra por ele: um usuário não vê, não altera e não exclui o que é do outro.

Banco: tabela "lancamentos" (vm/fin-schema.sql + fin-compra-id.sql + fin-parcelas.sql), credencial "Postgres - Fin".
Os dados do corpo chegam ao SQL como um único parâmetro em base64 ($1), então
vírgulas, aspas e acentos não interferem na query.
"""
import json
from pathlib import Path

from comum import credencial, fabrica, salvar

CREDENCIAL_PG = credencial("postgres", "postgres-fin", "Postgres - Fin")

# Colunas no formato que o painel espera
SELECT = """id, descricao as description, valor::float8 as amount, to_char(data, 'YYYY-MM-DD') as date,
  categoria as category, tipo as type, conta_fixa_id as "billId", compra_id as "purchaseId",
  parcela as "installmentIndex", parcelas as "installments",
  to_char(criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt\""""

JSON_PARAM = "convert_from(decode($1, 'base64'), 'UTF8')::jsonb"

# Fonte única das categorias: o mesmo JSON que o painel (fin-painel/src/data/categorias.json) importa.
_CATEGORIAS_JSON = Path(__file__).resolve().parents[3] / "fin-painel" / "src" / "data" / "categorias.json"
try:
    _DADOS_CATEGORIAS = json.loads(_CATEGORIAS_JSON.read_text(encoding="utf-8"))
except FileNotFoundError:
    raise SystemExit(f"Não achei a lista de categorias em {_CATEGORIAS_JSON}. "
                     "Ela fica no painel (fin-painel/src/data/categorias.json), ao lado da pasta n8n.")
CATEGORIAS = [c["nome"] for c in _DADOS_CATEGORIAS]


node, _webhook = fabrica("fin-painel-api")


def webhook(name, path, method, y):
    return _webhook(name, path, method, 0, y,
                    {"path": path, "httpMethod": method, "responseMode": "responseNode", "options": {}})


def postgres(name, x, y, query, param=None):
    options = {"queryReplacement": param} if param else {}
    return node(name, "n8n-nodes-base.postgres", 2.6, x, y,
                {"operation": "executeQuery", "query": query, "options": options},
                credentials=CREDENCIAL_PG, alwaysOutputData=True)


def code(name, x, y, js):
    return node(name, "n8n-nodes-base.code", 2, x, y, {"mode": "runOnceForAllItems", "jsCode": js})


def responder(name, x, y):
    return node(name, "n8n-nodes-base.respondToWebhook", 1.1, x, y,
                {"respondWith": "firstIncomingItem", "options": {}})


SELECT_BILL = """id, descricao as description, valor::float8 as amount, dia::int as day,
  categoria as category, tipo as type, ignorada as ignored"""

JUNTAR_CONTAS = """
const bills = $input.all().map((i) => i.json).filter((b) => b.id);
return [{ json: { bills } }];
"""

# Uma regex de UUID só, para todos os nós Code (entra no JS por concatenação ou como valor de f-string)
UUID_JS = "const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;"

# Quem está usando: o Caddy põe o usuário do login no cabeçalho. Lido nos nós Code logo depois do
# webhook ($input é a saída do webhook) e devolvido em "usuario", que vira o $2 das queries.
USUARIO_JS = r"""const USUARIO = String($input.first().json.headers?.['x-fin-usuario'] ?? '');
if (!/^[a-z][a-z0-9]{1,30}$/.test(USUARIO)) throw new Error('Usuário não identificado');"""

# Nas listagens (GET), o webhook vai direto ao Postgres: sem cabeçalho, $1 fica vazio e a chamada falha (nada é listado)
PARAM_USUARIO_GET = "={{ $json.headers['x-fin-usuario'] ?? '' }}"
# b64 e usuario nunca têm vírgula (base64 e [a-z0-9]), então a lista separada por vírgula é segura
PARAM_B64_USUARIO = "={{ $json.b64 }},{{ $json.usuario }}"

# Itens (create/update) e ids (update/delete) por pedido: o mesmo limite de parcelas do app
MAX_ITENS = 48
LIMITE_JS = f"""const MAX_ITENS = {MAX_ITENS};
// Pedido grande demais é recusado inteiro, com mensagem clara, antes de chegar ao banco
function limitar(lista) {{
  if (Array.isArray(lista) && lista.length > MAX_ITENS) throw new Error(`No máximo ${{MAX_ITENS}} lançamentos por vez`);
}}"""

# Validação comum ao create e ao update: os dois gravam itens no mesmo formato.
# id (gerado pelo painel), purchaseId (id da compra parcelada) e createdAt só entram no item quando
# vêm válidos; ausentes, o SQL recebe null (id novo / sem compra / criado_em = now()).
# installmentIndex/installments: as duas juntas e coerentes, ou nenhuma (à vista).
VALIDAR_ITENS = f"""const CATS = {json.dumps(CATEGORIAS, ensure_ascii=False)};
{UUID_JS}
{LIMITE_JS}
// Painel antigo (em cache no navegador) ainda manda "X - parcela i/n" na descrição
const SUFIXO = /^(.+) - parcela ([0-9]{{1,2}})\\/([0-9]{{1,2}})$/;
const parcelaValida = (i, n) => Number.isInteger(n) && n >= 2 && n <= MAX_ITENS && Number.isInteger(i) && i >= 1 && i <= n;
const ISO = /^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}T[0-9]{{2}}:[0-9]{{2}}:[0-9]{{2}}(\\.[0-9]{{1,6}})?(Z|[+-][0-9]{{2}}:[0-9]{{2}})$/;
// Data real por round-trip: 2026-02-31 passa no formato mas o ::date do Postgres daria 500
function dataValida(s) {{
  const m = /^([0-9]{{4}})-([0-9]{{2}})-([0-9]{{2}})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}}
function validarItens(entrada) {{
  if (!Array.isArray(entrada)) throw new Error('Lançamento inválido');
  limitar(entrada);
  const itens = entrada.map((t) => {{
    t = t && typeof t === 'object' ? t : {{}};
    let description = String(t.description ?? '').trim();
    let i = Number(t.installmentIndex), n = Number(t.installments);
    // Só sem o campo (painel antigo); o novo manda installments: null no à vista e o texto fica como o usuário digitou
    const m = 'installments' in t ? null : SUFIXO.exec(description);
    if (m && parcelaValida(+m[2], +m[3])) [description, i, n] = [m[1].trim(), +m[2], +m[3]];
    const parcelado = parcelaValida(i, n);
    const item = {{
      id: UUID.test(String(t.id ?? '')) ? String(t.id).toLowerCase() : null,
      description: description.slice(0, 2000),
      amount: Math.round(Number(t.amount) * 100) / 100,
      date: String(t.date ?? '').slice(0, 10),
      category: CATS.includes(t.category) ? t.category : 'Outros',
      type: t.type === 'income' ? 'income' : 'expense',
      billId: UUID.test(String(t.billId ?? '')) ? t.billId : null,
      installmentIndex: parcelado ? i : null,
      installments: parcelado ? n : null,
    }};
    if (UUID.test(String(t.purchaseId ?? ''))) item.purchaseId = t.purchaseId;
    if (ISO.test(String(t.createdAt ?? '')) && !isNaN(Date.parse(t.createdAt))) item.createdAt = t.createdAt;
    return item;
  }});
  // Valor finito, positivo e dentro de numeric(12,2): 0, null, 1e400 (vira null no JSON) e 1e15 são recusados
  const ruins = itens.filter((t) => !t.description || !(Number.isFinite(t.amount) && t.amount > 0 && t.amount <= 9999999999.99) || !dataValida(t.date));
  if (!itens.length || ruins.length) throw new Error('Lançamento inválido');
  // O mesmo id duas vezes no pedido derrubaria o insert (chave primária)
  const ids = itens.map((t) => t.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new Error('Lançamento inválido');
  return itens;
}}"""

# Colunas que o SQL lê de cada item validado
COLUNAS_ITEM = """x(id uuid, description text, amount numeric, date text, category text, type text, "billId" uuid,
    "purchaseId" uuid, "installmentIndex" smallint, installments smallint, "createdAt" text)"""

# billId de uma conta fixa de outro usuário é descartado (vira null)
def conta_do_usuario(expr):
    return f"(select c.id from contas_fixas c where c.id = {expr} and c.usuario = $2)"


JUNTAR = """
// alwaysOutputData devolve um item vazio quando a query não retorna linhas
const transactions = $input.all().map((i) => i.json).filter((t) => t.id);
return [{ json: { transactions } }];
"""

nodes = [
    # --- Listar ---
    webhook("GET transactions", "fin-api/transactions", "GET", 0),
    postgres("Listar", 250, 0, f"select {SELECT}\nfrom lancamentos\nwhere excluido_em is null and usuario = $1\norder by data desc, criado_em desc",
             PARAM_USUARIO_GET),
    code("Juntar lista", 500, 0, JUNTAR),
    responder("Responder lista", 750, 0),

    # --- Criar ---
    webhook("POST create", "fin-api/create", "POST", 250),
    code("Validar itens", 250, 250, f"""
{USUARIO_JS}
{VALIDAR_ITENS}
const itens = validarItens($input.first().json.body?.items);
return [{{ json: {{ n: itens.length, usuario: USUARIO, b64: Buffer.from(JSON.stringify(itens), 'utf8').toString('base64') }} }}];
"""),
    # Grava com o id que o painel gerou. Se o pedido for repetido (o primeiro demorou, o app deu
    # erro e o usuário tentou de novo, mas o primeiro gravou), o id já existe: não grava de novo
    # e devolve a linha que já estava lá. A consulta final não enxerga o que o próprio insert
    # gravou (mesma foto do banco), por isso junta "novos" com os que já existiam.
    # Id que já existe e é de outro usuário: nada é gravado nem devolvido, e "Juntar criados" dá erro.
    postgres("Inserir", 500, 250, f"""with itens as (
  select * from jsonb_to_recordset({JSON_PARAM})
    as {COLUNAS_ITEM}
),
novos as (
  insert into lancamentos (id, usuario, descricao, valor, data, categoria, tipo, conta_fixa_id, compra_id, parcela, parcelas, criado_em)
  select coalesce(x.id, gen_random_uuid()), $2, x.description, x.amount, x.date::date, x.category, x.type,
    {conta_do_usuario('x."billId"')},
    x."purchaseId", x."installmentIndex", x.installments, coalesce(x."createdAt"::timestamptz, now())
  from itens x
  on conflict (id) do nothing
  returning *
)
select {SELECT}
from (
  select * from novos
  union all
  select l.* from lancamentos l
  where l.excluido_em is null and l.usuario = $2 and l.id in (select id from itens) and l.id not in (select id from novos)
) t""", PARAM_B64_USUARIO),
    code("Juntar criados", 750, 250, """
const transactions = $input.all().map((i) => i.json).filter((t) => t.id);
// Faltou linha: o id já existia mas excluído, ou outro pedido igual gravou no mesmo instante.
// Erro em vez de sucesso parcial; repetir o pedido devolve tudo.
if (transactions.length !== $('Validar itens').first().json.n) throw new Error('Lançamento não gravado');
return [{ json: { transactions } }];
"""),
    responder("Responder criados", 1000, 250),

    # --- Editar: troca os lançamentos antigos pelos novos de uma vez só ---
    # Uma única instrução SQL: ou exclui os antigos e grava os novos, ou não faz nada.
    # Se algum id antigo já não existe (excluído, ou alterado por outra edição), nada é gravado e o
    # fluxo dá erro, assim um segundo clique não cria cópias. Os novos herdam o criado_em e a conta
    # fixa dos antigos. Repetição da MESMA edição (mesmos ids novos, gerados pelo painel) que já foi
    # aplicada: os novos já estão no banco e voltam como sucesso.
    webhook("POST update", "fin-api/update", "POST", 1500),
    code("Validar edição", 250, 1500, f"""
{USUARIO_JS}
{VALIDAR_ITENS}
const body = $input.first().json.body || {{}};
if (!Array.isArray(body.ids) || !body.ids.length) throw new Error('Lançamento inválido');
limitar(body.ids);
// Minúsculas para a contagem bater com o banco (o mesmo UUID em caixas diferentes conta uma vez)
const ids = [...new Set(body.ids.map((id) => String(id).toLowerCase()))];
if (!ids.every((id) => UUID.test(id))) throw new Error('Lançamento inválido');
const items = validarItens(body.items);
// Os novos precisam de ids próprios: trocar uma linha por ela mesma apagaria o lançamento
if (items.some((t) => t.id && ids.includes(t.id))) throw new Error('Lançamento inválido');
return [{{ json: {{ usuario: USUARIO, b64: Buffer.from(JSON.stringify({{ ids, items }}), 'utf8').toString('base64') }} }}];
"""),
    postgres("Substituir", 500, 1500, f"""with entrada as (select {JSON_PARAM} as j),
antigos as (
  select id, criado_em, conta_fixa_id from lancamentos
  where excluido_em is null and usuario = $2
    and id in (select value::uuid from jsonb_array_elements_text((select j from entrada)->'ids'))
  for update
),
itens as (
  select * from jsonb_to_recordset((select j from entrada)->'items')
    as {COLUNAS_ITEM}
),
-- Ids novos que já estão no banco: esta edição já foi aplicada antes (se forem de outro usuário,
-- só impedem a gravação; não contam como repetição nem são devolvidos)
ja_gravados as (
  select l.* from lancamentos l where l.id in (select id from itens)
),
conferido as (
  select count(*) = (select jsonb_array_length(j->'ids') from entrada)
      and not exists (select 1 from ja_gravados) as ok,
    -- repetição: todos os novos já gravados e ativos (itens sem id nunca contam como repetição)
    (select count(*) from ja_gravados where excluido_em is null and usuario = $2) = (select count(*) from itens)
      and not exists (select 1 from itens where id is null) as repetido,
    min(criado_em) as criado_em,
    (array_agg(conta_fixa_id) filter (where conta_fixa_id is not null))[1] as conta_fixa_id
  from antigos
),
excluidos as (
  update lancamentos set excluido_em = now()
  where id in (select id from antigos) and (select ok from conferido)
  returning id
),
novos as (
  insert into lancamentos (id, usuario, descricao, valor, data, categoria, tipo, conta_fixa_id, compra_id, parcela, parcelas, criado_em)
  select coalesce(x.id, gen_random_uuid()), $2, x.description, x.amount, x.date::date, x.category, x.type,
    coalesce({conta_do_usuario('x."billId"')}, c.conta_fixa_id), x."purchaseId", x."installmentIndex", x.installments, c.criado_em
  from conferido c, itens x
  where c.ok
  returning *
)
select {SELECT}
from (
  select * from novos
  union all
  select g.* from ja_gravados g, conferido c where c.repetido and not c.ok and g.usuario = $2
) t""", PARAM_B64_USUARIO),
    code("Juntar atualizados", 750, 1500, """
const transactions = $input.all().map((i) => i.json).filter((t) => t.id);
// Nada gravado: algum lançamento antigo já tinha sido excluído ou alterado
if (!transactions.length) throw new Error('Lançamento não encontrado ou já alterado');
return [{ json: { transactions } }];
"""),
    responder("Responder atualizados", 1000, 1500),

    # --- Excluir (lógico: fica no banco com excluido_em preenchido) ---
    webhook("POST delete", "fin-api/delete", "POST", 500),
    code("Validar ids", 250, 500, USUARIO_JS + "\n" + UUID_JS + "\n" + LIMITE_JS + """
const lista = $input.first().json.body?.ids;
limitar(lista);
const ids = (Array.isArray(lista) ? lista : []).map(String).filter((id) => UUID.test(id));
return [{ json: { usuario: USUARIO, b64: Buffer.from(JSON.stringify(ids), 'utf8').toString('base64') } }];
"""),
    postgres("Marcar excluídos", 500, 500, f"""update lancamentos set excluido_em = now()
where excluido_em is null and usuario = $2
  and id in (select value::uuid from jsonb_array_elements_text({JSON_PARAM}))
returning id""", PARAM_B64_USUARIO),
    code("Resumo exclusão", 750, 500, """
return [{ json: { deleted: $input.all().map((i) => i.json.id).filter(Boolean) } }];
"""),
    responder("Responder exclusão", 1000, 500),

    # --- Contas fixas ---
    webhook("GET bills", "fin-api/bills", "GET", 750),
    postgres("Listar contas", 250, 750, f"""select {SELECT_BILL}
from contas_fixas
where excluido_em is null and usuario = $1
order by dia, descricao""", PARAM_USUARIO_GET),
    code("Juntar contas", 500, 750, JUNTAR_CONTAS),
    responder("Responder contas", 750, 750),

    webhook("POST bills/save", "fin-api/bills/save", "POST", 1000),
    code("Validar conta", 250, 1000, f"""
{USUARIO_JS}
const CATS = {json.dumps(CATEGORIAS, ensure_ascii=False)};
{UUID_JS}
const b = $input.first().json.body?.bill || {{}};
const conta = {{
  id: UUID.test(String(b.id ?? '')) ? b.id : null,
  description: String(b.description ?? '').trim().slice(0, 200),
  amount: Math.round(Number(b.amount) * 100) / 100,
  day: Number(b.day),
  category: CATS.includes(b.category) ? b.category : 'Outros',
  type: b.type === 'income' ? 'income' : 'expense',
  ignored: b.ignored === true,
}};
// Dia inteiro de verdade (0.6 não vira 1); valor finito, positivo e dentro de numeric(12,2)
if (!conta.description || !(Number.isFinite(conta.amount) && conta.amount > 0 && conta.amount <= 9999999999.99) || !(Number.isInteger(conta.day) && conta.day >= 1 && conta.day <= 31)) throw new Error('Conta fixa inválida');
return [{{ json: {{ usuario: USUARIO, b64: Buffer.from(JSON.stringify(conta), 'utf8').toString('base64') }} }}];
"""),
    # Id de conta de outro usuário: o "where" do on conflict não deixa alterar, nada volta e "Conta gravada" dá erro
    postgres("Gravar conta", 500, 1000, f"""insert into contas_fixas (id, usuario, descricao, valor, dia, categoria, tipo, ignorada)
select coalesce(x.id, gen_random_uuid()), $2, x.description, x.amount, x.day, x.category, x.type, x.ignored
from jsonb_to_record({JSON_PARAM})
  as x(id uuid, description text, amount numeric, day smallint, category text, type text, ignored boolean)
on conflict (id) do update set descricao = excluded.descricao, valor = excluded.valor, dia = excluded.dia,
  categoria = excluded.categoria, tipo = excluded.tipo, ignorada = excluded.ignorada
  where contas_fixas.usuario = excluded.usuario
returning {SELECT_BILL}""", PARAM_B64_USUARIO),
    code("Conta gravada", 750, 1000, """
const bill = $input.first().json;
if (!bill.id) throw new Error('Conta fixa não encontrada');
return [{ json: { bill } }];
"""),
    responder("Responder conta", 1000, 1000),

    webhook("POST bills/delete", "fin-api/bills/delete", "POST", 1250),
    code("Validar id da conta", 250, 1250, USUARIO_JS + "\n" + UUID_JS + """
const id = String($input.first().json.body?.id ?? '');
if (!UUID.test(id)) throw new Error('Conta fixa inválida');
return [{ json: { id, usuario: USUARIO } }];
"""),
    postgres("Excluir conta", 500, 1250,
             "update contas_fixas set excluido_em = now() where id = $1::uuid and usuario = $2 and excluido_em is null returning id",
             "={{ $json.id }},{{ $json.usuario }}"),
    code("Resumo conta excluída", 750, 1250, "return [{ json: { deleted: $input.all().map((i) => i.json.id).filter(Boolean) } }];"),
    responder("Responder conta excluída", 1000, 1250),
]


def liga(*nomes):
    return {a: {"main": [[{"node": b, "type": "main", "index": 0}]]} for a, b in zip(nomes, nomes[1:])}


connections = {}
connections.update(liga("GET transactions", "Listar", "Juntar lista", "Responder lista"))
connections.update(liga("POST create", "Validar itens", "Inserir", "Juntar criados", "Responder criados"))
connections.update(liga("POST update", "Validar edição", "Substituir", "Juntar atualizados", "Responder atualizados"))
connections.update(liga("POST delete", "Validar ids", "Marcar excluídos", "Resumo exclusão", "Responder exclusão"))
connections.update(liga("GET bills", "Listar contas", "Juntar contas", "Responder contas"))
connections.update(liga("POST bills/save", "Validar conta", "Gravar conta", "Conta gravada", "Responder conta"))
connections.update(liga("POST bills/delete", "Validar id da conta", "Excluir conta", "Resumo conta excluída", "Responder conta excluída"))

# Execuções bem-sucedidas não ficam salvas (cada chamada do painel guardaria o corpo com os dados
# financeiros no banco do n8n); as com erro ficam, para diagnóstico. Para testar/depurar, troque
# "none" por "all" aqui, rode o script e publique; volte para "none" ao terminar.
wf = {"name": "FIN Painel - API", "nodes": nodes, "connections": connections,
      "settings": {"executionOrder": "v1", "saveDataSuccessExecution": "none", "saveDataErrorExecution": "all"}}
salvar(wf, "fin-painel-api")
