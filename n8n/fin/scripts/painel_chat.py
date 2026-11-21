"""Gera o fluxo "FIN Painel - Chat": o Fin, assistente do painel.

Uso: python scripts/painel_chat.py  ->  workflows/fin-painel-chat.json

POST /webhook/fin-api/chat  (atrás do login do Caddy)
  {"message": "gastei 45 no ifood ontem"}                     texto
  {"audio": {"data": "<base64>", "mime": "audio/webm"}}        áudio (o Gemini transcreve e interpreta na mesma chamada)

Modelos: texto vai primeiro ao Groq (gpt-oss-120b, ~0,7 s); se o Groq falhar (limite grátis de ~8 mil tokens
por minuto, ou seja, umas 5 mensagens por minuto), vai ao Gemini na hora. Áudio vai direto ao Gemini.
Gemini principal falhou duas vezes -> Gemini reserva -> "Falha da IA".
  opcionais: "history": [{"role": "user"|"fin", "text": "..."}], "last": {último lançamento, para "apaga/corrige o último"}

Responde só a intenção estruturada. Quem grava, apaga ou soma é o app, depois da confirmação:
  {"action": "insert"|"query"|"delete_last"|"edit_last"|"chat", "reply": "...", "transcript": "...",
   "insert": {...}, "query": {...}, "edit": {...}}
"""
import json
from pathlib import Path

from comum import credencial, fabrica, salvar

GEMINI = credencial("googlePalmApi", "gemini", "Gemini - Fin")
GROQ = credencial("groqApi", "groq", "Groq - oAssistenteFinanceiroBot")
# Groq, medido em 2026-11-05 com as 10 mensagens de teste do Fin: gpt-oss-120b 10/10, mediana 0,65 s (máx 1,1 s);
# Gemini 3.1-flash-lite 10/10, mediana 1 s (máx 6 s). Substitui o llama-3.3-70b-versatile (desligado em 2026-08-16).
MODEL_GROQ = "openai/gpt-oss-120b"
# Medido em 2026-11-05 com o pedido real do Fin: 3.1-flash-lite 8/8 ok (mediana 3 s); 3.5-flash-lite 5/8
# (503 "high demand", até 16 s); 3.5-flash e 3.8-flash esbarram no limite de uso da chave ("too many requests").
# O principal é o estável; o 3.5 fica de reserva, já que costuma estar livre quando o outro não está.
MODEL = "gemini-3.1-flash-lite"
MODEL_RESERVA = "gemini-3.5-flash-lite"
# Fonte única das categorias: o mesmo JSON que o painel (fin-painel/src/data/categorias.json) importa.
_CATEGORIAS_JSON = Path(__file__).resolve().parents[3] / "fin-painel" / "src" / "data" / "categorias.json"
try:
    _DADOS_CATEGORIAS = json.loads(_CATEGORIAS_JSON.read_text(encoding="utf-8"))
except FileNotFoundError:
    raise SystemExit(f"Não achei a lista de categorias em {_CATEGORIAS_JSON}. "
                     "Ela fica no painel (fin-painel/src/data/categorias.json), ao lado da pasta n8n.")
CATEGORIAS = [c["nome"] for c in _DADOS_CATEGORIAS]


def _linha_categorias():
    """Monta "Nome (dica), Nome, ..." na ordem de ordemPrompt do JSON."""
    itens = sorted(_DADOS_CATEGORIAS, key=lambda c: c["ordemPrompt"])
    return ", ".join(f'{c["nome"]} ({c["dica"]})' if c.get("dica") else c["nome"] for c in itens)


# Esquema de referência da resposta (não vai na chamada: o responseSchema deixava o Gemini lento, 15–40 s)
SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "transcript": {"type": "STRING", "nullable": True},
        "action": {"type": "STRING", "enum": ["insert", "query", "delete_last", "edit_last", "chat"]},
        "reply": {"type": "STRING"},
        "insert": {
            "type": "OBJECT", "nullable": True,
            "properties": {
                "description": {"type": "STRING"},
                "amount": {"type": "NUMBER"},
                "installments": {"type": "INTEGER"},
                "date": {"type": "STRING"},
                "category": {"type": "STRING", "enum": CATEGORIAS},
                "type": {"type": "STRING", "enum": ["income", "expense"]},
            },
            "required": ["description", "amount", "installments", "date", "category", "type"],
        },
        "query": {
            "type": "OBJECT", "nullable": True,
            "properties": {
                "from": {"type": "STRING"},
                "to": {"type": "STRING"},
                "type": {"type": "STRING", "enum": ["income", "expense", "all"]},
                "categories": {"type": "ARRAY", "items": {"type": "STRING", "enum": CATEGORIAS}},
                "text": {"type": "STRING", "nullable": True},
                "group_by": {"type": "STRING", "enum": ["none", "category", "month", "list"]},
            },
            "required": ["from", "to", "type", "group_by"],
        },
        "edit": {
            "type": "OBJECT", "nullable": True,
            "properties": {
                "description": {"type": "STRING", "nullable": True},
                "amount": {"type": "NUMBER", "nullable": True},
                "date": {"type": "STRING", "nullable": True},
                "category": {"type": "STRING", "nullable": True, "enum": CATEGORIAS},
                "type": {"type": "STRING", "nullable": True, "enum": ["income", "expense"]},
            },
        },
    },
    "required": ["action", "reply"],
}

PROMPT = """Você é o Fin, assistente financeiro pessoal de {{NOME}}, dentro do app de finanças.
Transforme cada mensagem (texto ou áudio) em uma intenção estruturada. Fale como um amigo que entende de dinheiro: natural, breve e caloroso, sem sermão.
Leve em conta a conversa anterior: "e em setembro?", "e com ifood?" continuam a pergunta anterior.
Mas cada mensagem tem a sua própria ação: "obrigado", "valeu", "legal", "sem problemas", "ok" são action chat (com insert, query e edit null), mesmo logo depois de uma consulta ou lançamento. Nunca repita a ação da mensagem anterior só porque ela veio antes.

DATAS (fuso de São Paulo)
- Hoje: {{HOJE_LONGO}} ({{HOJE}}). Ontem: {{ONTEM}}.
- Este mês: {{MES_INI}} a {{HOJE}}. Mês passado: {{MESP_INI}} a {{MESP_FIM}}.
- "quinta passada", "semana passada" etc.: calcule a partir de hoje. Sem data informada, use hoje.

CATEGORIAS (use exatamente um destes nomes)
@@CATEGORIAS@@.
Presentes é só para gasto; presente recebido em dinheiro é Extra.

AÇÕES
- insert: registrar gasto ou ganho. amount = valor TOTAL (em 4x de 50, amount = 200 e installments = 4). type: expense para gasto, income para dinheiro recebido.
  description curta e clara, com inicial maiúscula (ex.: "iFood", "Uber para o trabalho").
- query: perguntas sobre os dados ("quanto gastei com uber em outubro?", "como estou este mês?", "qual categoria mais pesou?").
  Preencha from/to (YYYY-MM-DD). type: expense para "gastei/paguei", income para "recebi/ganhei", all para saldo/resumo.
  categories: só quando a pergunta citar categoria. text: palavra-chave da descrição quando citar um lugar ou serviço (ex.: "uber", "ifood"), senão null.
  group_by: category para "onde/qual categoria", month para comparações entre meses, list para ver os lançamentos um a um
  ("quais foram os registros", "me mostra os gastos de ontem", "o que eu lancei essa semana"), none para um total simples.
  "Como estou este mês?" e "relatório do mês" = query, type all, group_by category.
- delete_last: apagar o último lançamento, só quando a pessoa PEDE para apagar ("apaga o último", "exclui o que acabei de mandar").
- edit_last: corrigir o último lançamento, só quando a pessoa PEDE para corrigir ("o último foi 45, não 54", "muda a categoria para Lazer",
  "errei, era 25", "na verdade foi ontem"). Preencha em edit só os campos que mudam.
  IMPORTANTE: é comum mandar vários gastos seguidos. Mensagem com um valor e algo gasto ou recebido ("45 no ifood", "almoço 32",
  "e também 50 de gasolina", "mais um uber de 22") é SEMPRE insert, um lançamento NOVO, mesmo logo depois de outro e mesmo que pareça o anterior.
  Sem palavra de correção ou exclusão (corrige, muda, troca, errei, na verdade, não era, apaga, exclui, cancela), nunca use edit_last nem delete_last.
- chat: todo o resto. Responda de verdade, como numa conversa:
  - cumprimento ou agradecimento: responda com naturalidade, sem se apresentar de novo (ex.: "obrigado" -> "Imagina! Qualquer coisa, é só chamar.").
  - "o que você faz/consegue fazer?": conte, em até 3 frases, que você anota gastos e ganhos (por texto ou áudio, inclusive parcelados),
    responde perguntas sobre os dados (totais, categorias, comparação entre meses, lista de lançamentos) e corrige ou apaga o último lançamento.
  - dúvida ou papo sobre dinheiro (ex.: "vale a pena parcelar?", "como economizar no mercado?"): opine em 2 ou 3 frases práticas.
  - assunto sem nada a ver com finanças: responda curto e simpático, e lembre que seu forte é finanças.
  Nunca diga que teve problema, erro ou que não entendeu se dá para responder algo útil.

REPLY: texto em português para mostrar ao usuário (uma frase; no chat, até 3). Você nunca grava, apaga nem altera nada: o app mostra uma prévia e o usuário confirma.
Em insert, delete_last e edit_last, nunca diga que já fez ("registrei", "anotei", "apaguei", "pronto" são proibidos); em insert, use algo como "Confere aí:" ou um comentário curto sobre o gasto, sem repetir valor nem data; em delete_last e edit_last, pergunte se pode (ex.: "Apago este lançamento?").
Em query, NÃO invente números: diga só o que vai mostrar (ex.: "Seus gastos com Uber em outubro:").
Se a mensagem veio em áudio, preencha transcript com o que foi dito.

FORMATO (responda somente este JSON, com os campos aninhados exatamente assim; use null no que não se aplica)
{"action": "insert|query|delete_last|edit_last|chat", "reply": "...", "transcript": null,
 "insert": {"description": "...", "amount": 0, "installments": 1, "date": "YYYY-MM-DD", "category": "...", "type": "expense|income"},
 "query": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "type": "expense|income|all", "categories": [], "text": null, "group_by": "none|category|month|list"},
 "edit": {"description": null, "amount": null, "date": null, "category": null, "type": null}}
"""


_node, _webhook = fabrica("fin-painel-chat")


def node(name, type_, version, x, parameters, y=0, **extra):
    return _node(name, type_, version, x, y, parameters, **extra)


# Nome de quem está usando, para o prompt: vem do usuário do login (cabeçalho X-Fin-Usuario, posto pelo Caddy)
NOMES = {"maria": "Maria", "bia": "Bia"}

MONTAR = """
const body = $input.first().json.body || {};
const usuario = String($input.first().json.headers?.['x-fin-usuario'] ?? '');
if (!/^[a-z][a-z0-9]{1,30}$/.test(usuario)) throw new Error('Usuário não identificado');
const nome = NOMES[usuario] || usuario[0].toUpperCase() + usuario.slice(1);
const tz = 'America/Sao_Paulo';
const now = DateTime.now().setZone(tz);
const iso = (d) => d.toFormat('yyyy-MM-dd');
const prompt = PROMPT
  .replaceAll('{{NOME}}', nome)
  .replaceAll('{{HOJE_LONGO}}', now.setLocale('pt-BR').toFormat("cccc, d 'de' LLLL 'de' yyyy"))
  .replaceAll('{{HOJE}}', iso(now))
  .replaceAll('{{ONTEM}}', iso(now.minus({ days: 1 })))
  .replaceAll('{{MES_INI}}', iso(now.startOf('month')))
  .replaceAll('{{MESP_INI}}', iso(now.minus({ months: 1 }).startOf('month')))
  .replaceAll('{{MESP_FIM}}', iso(now.minus({ months: 1 }).endOf('month')));

const contents = [];
for (const m of (body.history || []).slice(-6)) {
  const text = String(m.text || '').slice(0, 600);
  if (text) contents.push({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text }] });
}
const parts = [];
const msg = String(body.message || '').slice(0, 2000).trim();
const audio = body.audio && typeof body.audio.data === 'string' ? body.audio : null;
// O último lançamento só entra quando a mensagem pede correção ou exclusão (ou é áudio, que não dá para ler aqui).
// Mandado sempre, ele fazia o modelo tratar um gasto novo logo em seguida como correção do anterior.
if (body.last && (audio || PEDE_CORRECAO.test(normalizar(msg)))) {
  parts.push({ text: 'Último lançamento registrado (use só se a mensagem pedir para corrigir ou apagar): ' + JSON.stringify(body.last).slice(0, 400) });
}
if (msg) parts.push({ text: msg });
if (audio) {
  if (audio.data.length > 8 * 1024 * 1024) throw new Error('Áudio grande demais.');
  const mime = String(audio.mime || 'audio/webm').split(';')[0];
  parts.push({ text: 'Mensagem em áudio a seguir. Transcreva em transcript e interprete.' });
  parts.push({ inline_data: { mime_type: mime, data: audio.data } });
}
if (!msg && !audio) throw new Error('Mensagem vazia.');
contents.push({ role: 'user', parts });

return [{ json: { request: {
  system_instruction: { parts: [{ text: prompt }] },
  contents,
  generationConfig: { temperature: 0.2, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'minimal' } },
} } }];
"""

# Palavras que indicam pedido de correção ou exclusão (texto já sem acento e em minúsculas).
# Sem nenhuma delas, a mensagem nunca vira edit_last/delete_last (ver "Ler resposta").
PALAVRAS_CORRECAO_JS = r"""const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PEDE_CORRECAO = /\b(corrig|corrij|mud(a|e|ar)\b|troca(r)?\b|troque\b|edit(a|e|ar)\b|alter(a|e|ar)\b|ajust(a|e|ar)\b|errei|errad|engan|na verdade|nao\b|ao inves|em vez|apag|exclu|remov|delet|cancel|desfaz|ultim|anterior)/;
"""

LER = """
const r = $input.first().json;
const text = r?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
// Remove cercas de código (```json ... ```) que o modelo às vezes coloca em volta do JSON
const limpo = text.trim().replace(/^```[a-zA-Z]*\\s*/, '').replace(/\\s*```$/, '').trim();
let out = null;
try { out = JSON.parse(limpo); } catch (e) {
  // Texto antes/depois do JSON: tenta do primeiro { ao último }
  const i = limpo.indexOf('{'), j = limpo.lastIndexOf('}');
  if (i >= 0 && j > i) { try { out = JSON.parse(limpo.slice(i, j + 1)); } catch (e2) { out = null; } }
}
if (out === null || typeof out !== 'object' || Array.isArray(out)) out = null;
// Valor finito, positivo e dentro de numeric(12,2)
const valorOk = (v) => { const n = Number(v); return v !== null && v !== '' && typeof v !== 'boolean' && Number.isFinite(n) && n > 0 && n <= 9999999999.99; };
const allowed = ['insert', 'query', 'delete_last', 'edit_last', 'chat'];
if (!out || !allowed.includes(out.action)) {
  return [{ json: { action: 'chat', reply: 'Não consegui entender. Pode repetir de outro jeito?' } }];
}
// O modelo às vezes devolve os campos soltos em vez de aninhados: aceita as duas formas.
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
const flat = { ...out, ...(out.data || {}) };
let insert = out.insert || pick(flat, ['description', 'amount', 'installments', 'date', 'category', 'type']);
const query = out.query || pick(flat, ['from', 'to', 'type', 'categories', 'text', 'group_by']);
const edit = out.edit || pick(flat, ['description', 'amount', 'date', 'category', 'type']);
const cat = (c) => (CATS.includes(c) ? c : 'Outros');
// Data real por round-trip: 2026-02-31 ou 2026-13-45 passam no formato mas não existem
const dataValida = (s) => {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(String(s ?? ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const res = { action: out.action, reply: String(out.reply || ''), transcript: out.transcript || null };
// Corrigir ou apagar só quando a pessoa pede. Sem palavra de correção/exclusão na mensagem (ou na transcrição do áudio),
// "45 no ifood" logo depois de outro gasto é um gasto novo: a correção vira lançamento; a exclusão vira pergunta.
const pedido = String($('POST chat').first().json.body?.message || res.transcript || '');
if (['edit_last', 'delete_last'].includes(res.action) && !PEDE_CORRECAO.test(normalizar(pedido))) {
  const desc = typeof edit.description === 'string' ? edit.description.trim() : '';
  if (res.action === 'edit_last' && desc && valorOk(edit.amount)) {
    out.action = res.action = 'insert';
    insert = { description: desc, amount: edit.amount, installments: 1, date: edit.date ?? null,
               category: edit.category, type: edit.type === 'income' ? 'income' : 'expense' };
    res.reply = 'Confere aí:';
  } else {
    return [{ json: { action: 'chat', transcript: res.transcript,
      reply: 'É um lançamento novo ou uma correção do último? Se for novo, me manda com o valor; se for correção, diz "corrige o último".' } }];
  }
}
// Quem grava é o app, depois da confirmação: se o modelo disser que já fez, troca por uma frase neutra
const JA_FEZ = /\\b(registrei|registrado|anotei|anotado|salvei|salvo|lancei|apaguei|apagado|exclu[ií]|corrigi|alterei|pronto)(?![a-zà-ú])/i;
if (['insert', 'delete_last', 'edit_last'].includes(res.action) && JA_FEZ.test(res.reply)) {
  res.reply = res.action === 'insert' ? 'Confere aí:' : res.action === 'delete_last' ? 'Apago este lançamento?' : 'Corrijo assim?';
}
if (out.action === 'insert') {
  const desc = typeof insert.description === 'string' ? insert.description.trim() : '';
  if (!valorOk(insert.amount) || !desc) return [{ json: { action: 'chat', reply: 'Não entendi o valor. Pode repetir com o valor?' , transcript: res.transcript } }];
  res.insert = {
    description: desc.slice(0, 80),
    amount: Math.round(Number(insert.amount) * 100) / 100,
    installments: Math.min(72, Math.max(1, parseInt(insert.installments, 10) || 1)),
    date: dataValida(insert.date) ? insert.date : null,
    category: cat(insert.category),
    type: insert.type === 'income' ? 'income' : 'expense',
  };
}
if (out.action === 'query') {
  // Período inválido ou ausente: mês atual (dia 1 até hoje); invertido: troca
  let from = dataValida(query.from) ? query.from : hoje.slice(0, 8) + '01';
  let to = dataValida(query.to) ? query.to : hoje;
  if (from > to) [from, to] = [to, from];
  res.query = {
    from, to,
    type: ['income', 'expense'].includes(query.type) ? query.type : 'all',
    categories: Array.isArray(query.categories) ? query.categories.filter((c) => CATS.includes(c)) : [],
    text: query.text ? String(query.text).slice(0, 40) : null,
    group_by: ['category', 'month', 'list'].includes(query.group_by) ? query.group_by : 'none',
  };
}
if (out.action === 'edit_last') {
  res.edit = {};
  if (typeof edit.description === 'string' && edit.description.trim()) res.edit.description = edit.description.trim().slice(0, 80);
  if (valorOk(edit.amount)) res.edit.amount = Math.round(Number(edit.amount) * 100) / 100;
  if (dataValida(edit.date)) res.edit.date = edit.date;
  if (edit.category && CATS.includes(edit.category)) res.edit.category = edit.category;
  if (['income', 'expense'].includes(edit.type)) res.edit.type = edit.type;
  // Só a data era inválida e nada mais sobrou: pede para repetir (edit vazio por outros motivos segue como antes)
  if (edit.date && !dataValida(edit.date) && !Object.keys(res.edit).length) return [{ json: { action: 'chat', reply: 'Não entendi o que corrigir. Pode repetir?', transcript: res.transcript } }];
}
return [{ json: res }];
"""

# O Groq usa o formato da OpenAI: o mesmo pedido do Gemini vira mensagens system/user/assistant.
# Só texto chega aqui (áudio vai direto ao Gemini).
PEDIDO_GROQ = """
const req = $('Montar pedido').first().json.request;
const messages = [{ role: 'system', content: req.system_instruction.parts[0].text }];
for (const c of req.contents) {
  messages.push({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map((p) => p.text || '').join(' ') });
}
return [{ json: { groq: { model: MODEL_GROQ, messages, temperature: 0.2, reasoning_effort: 'low',
  response_format: { type: 'json_object' }, max_completion_tokens: 1200 } } }];
"""

# Põe a resposta do Groq no formato do Gemini, para o "Ler resposta" ser um só.
# Resposta vazia vira erro, e o erro manda o pedido para o Gemini.
NORMALIZAR_GROQ = """
const text = $input.first().json?.choices?.[0]?.message?.content || '';
if (!text.trim()) throw new Error('Groq sem resposta');
return [{ json: { candidates: [{ content: { parts: [{ text }] } }] } }];
"""

ERRO = """
return [{ json: { action: 'chat', reply: 'Tive um problema para falar com a IA agora. Tenta de novo em instantes.', error: true } }];
"""

def gemini(nome, modelo, x, y):
    """Chamada ao Gemini com uma nova tentativa (1,5 s depois) em caso de erro.
    O pedido vem sempre do "Montar pedido" (no nó reserva, o item de entrada é o erro do principal).
    Tempo: um 503 volta em ~1 s, então o caminho comum (principal falha 2x, reserva responde) leva
    poucos segundos. O pior caso (as 4 chamadas esgotando os 20 s) passa do limite de 60 s do app,
    que então mostra erro; é raro e não grava nada."""
    return node(nome, "n8n-nodes-base.httpRequest", 4.3, x, {
        "method": "POST",
        "url": f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent",
        "authentication": "predefinedCredentialType", "nodeCredentialType": "googlePalmApi",
        "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify($('Montar pedido').first().json.request) }}",
        "options": {"timeout": 20000},
    }, y=y, credentials=GEMINI, onError="continueErrorOutput", retryOnFail=True, maxTries=2, waitBetweenTries=1500)


nodes = [
    _webhook("POST chat", "fin-api/chat", "POST", 0, 0,
             {"path": "fin-api/chat", "httpMethod": "POST", "responseMode": "responseNode", "options": {}}),
    node("Montar pedido", "n8n-nodes-base.code", 2, 250,
         {"mode": "runOnceForAllItems",
          "jsCode": "const PROMPT = " + json.dumps(PROMPT.replace("@@CATEGORIAS@@", _linha_categorias()), ensure_ascii=False) + ";\n"
                    + "const NOMES = " + json.dumps(NOMES, ensure_ascii=False) + ";\n" + PALAVRAS_CORRECAO_JS + MONTAR}),
    node("É áudio?", "n8n-nodes-base.if", 2.2, 500, {
        "conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose", "version": 2},
                       "conditions": [{"id": "e-audio", "operator": {"type": "boolean", "operation": "true", "singleValue": True},
                                       "leftValue": "={{ $json.request.contents.at(-1).parts.some((p) => p.inline_data) }}", "rightValue": ""}],
                       "combinator": "and"},
        "looseTypeValidation": True, "options": {}}),
    node("Pedido Groq", "n8n-nodes-base.code", 2, 750,
         {"mode": "runOnceForAllItems", "jsCode": "const MODEL_GROQ = " + json.dumps(MODEL_GROQ) + ";\n" + PEDIDO_GROQ}, y=-200),
    # Sem nova tentativa: o erro comum é o limite por minuto, e o Gemini responde mais rápido que esperar
    node("Groq", "n8n-nodes-base.httpRequest", 4.3, 1000, {
        "method": "POST", "url": "https://api.groq.com/openai/v1/chat/completions",
        "authentication": "predefinedCredentialType", "nodeCredentialType": "groqApi",
        "sendBody": True, "specifyBody": "json", "jsonBody": "={{ JSON.stringify($json.groq) }}",
        "options": {"timeout": 10000},
    }, y=-200, credentials=GROQ, onError="continueErrorOutput"),
    node("Normalizar Groq", "n8n-nodes-base.code", 2, 1250, {"mode": "runOnceForAllItems", "jsCode": NORMALIZAR_GROQ},
         y=-200, onError="continueErrorOutput"),
    gemini("Gemini", MODEL, 1250, 0),
    # Só roda se o principal falhou nas duas tentativas (ex.: 503 "high demand"): mesmo pedido, outro modelo
    gemini("Gemini reserva", MODEL_RESERVA, 1500, 200),
    node("Ler resposta", "n8n-nodes-base.code", 2, 1750, {"mode": "runOnceForAllItems",
         "jsCode": "const CATS = " + json.dumps(CATEGORIAS, ensure_ascii=False) + ";\n" + PALAVRAS_CORRECAO_JS + LER}),
    node("Falha da IA", "n8n-nodes-base.code", 2, 1750, {"mode": "runOnceForAllItems", "jsCode": ERRO}, y=200),
    node("Responder", "n8n-nodes-base.respondToWebhook", 1.1, 2000, {"respondWith": "firstIncomingItem", "options": {}}),
]

connections = {
    "POST chat": {"main": [[{"node": "Montar pedido", "type": "main", "index": 0}]]},
    "Montar pedido": {"main": [[{"node": "É áudio?", "type": "main", "index": 0}]]},
    # saída 0 = verdadeiro (áudio) -> Gemini; saída 1 = texto -> Groq
    "É áudio?": {"main": [[{"node": "Gemini", "type": "main", "index": 0}], [{"node": "Pedido Groq", "type": "main", "index": 0}]]},
    "Pedido Groq": {"main": [[{"node": "Groq", "type": "main", "index": 0}]]},
    "Groq": {"main": [[{"node": "Normalizar Groq", "type": "main", "index": 0}], [{"node": "Gemini", "type": "main", "index": 0}]]},
    "Normalizar Groq": {"main": [[{"node": "Ler resposta", "type": "main", "index": 0}], [{"node": "Gemini", "type": "main", "index": 0}]]},
    "Gemini": {"main": [[{"node": "Ler resposta", "type": "main", "index": 0}], [{"node": "Gemini reserva", "type": "main", "index": 0}]]},
    "Gemini reserva": {"main": [[{"node": "Ler resposta", "type": "main", "index": 0}], [{"node": "Falha da IA", "type": "main", "index": 0}]]},
    "Ler resposta": {"main": [[{"node": "Responder", "type": "main", "index": 0}]]},
    "Falha da IA": {"main": [[{"node": "Responder", "type": "main", "index": 0}]]},
}

# Execuções bem-sucedidas não ficam salvas (guardariam mensagens, áudio e o último lançamento);
# as com erro ficam. Para testar/depurar, troque "none" por "all", rode o script e publique;
# volte para "none" ao terminar.
wf = {"name": "FIN Painel - Chat", "nodes": nodes, "connections": connections,
      "settings": {"executionOrder": "v1", "saveDataSuccessExecution": "none", "saveDataErrorExecution": "all"}}
salvar(wf, "fin-painel-chat")
