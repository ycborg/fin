"""Gera o fluxo "FIN Backup - Google Drive": envia o backup diário do banco do Fin ao Google Drive.

Uso: python scripts/backup_drive.py  ->  workflows/fin-backup-drive.json

Como funciona:
  - Todo dia às 01:00 de Brasília (o pg_dump roda às 00:15 de Brasília = 03:15 UTC, cron da VM, em ~/backups/fin).
  - A VM monta ~/backups/fin só para leitura no n8n em /home/node/.n8n-files/backups-fin.
  - O fin-backup.sh deixa só o mais recente em ~/backups/fin/ultimo/; o fluxo lê só essa pasta
    (um arquivo, não os ~30 dumps) e recusa backup com mais de 2 dias (cron parado).
  - Envia esse arquivo à pasta fixa "Backups Fin" do Drive (PASTA_ID)
    e manda para a lixeira do Drive os backups com mais de 30 dias.
  - POST /webhook/fin-api/backup-agora dispara o mesmo envio na hora (atrás do login do Caddy).
  - Se falhar, o fluxo "Backup n8n workflows" (fluxo de erro) manda e-mail.
  - Execução bem-sucedida não guarda dados no n8n (o dump do banco não fica copiado nas execuções).
"""
import sys

from comum import credencial, fabrica, fluxo_de_erro, salvar

if len(sys.argv) > 1:  # a versão antiga recebia o id da credencial; agora vem de workflows/google-drive.credential.id
    print("Aviso: argumento ignorado; a credencial vem de workflows/google-drive.credential.id", file=sys.stderr)
CRED = credencial("googleDriveOAuth2Api", "google-drive", "Google Drive - Personal")
FLUXO_DE_ERRO = fluxo_de_erro()  # "Backup n8n workflows" (tem o Error Trigger com Gmail)
PASTA = "Backups Fin"
# ID fixo da pasta: buscar por nome também acharia pastas "compartilhadas comigo" e poderia
# mandar o dump para a pasta de outra pessoa
PASTA_ID = "ID_DA_SUA_PASTA_NO_DRIVE"  # troque pelo id da pasta de backup
MAX_HORAS = 48  # o cron roda todo dia; backup mais velho que isso quer dizer que parou
MIN_BYTES = 1024  # os dumps reais têm ~10 KB; menos que isso é backup vazio/quebrado
DIAS = 30
API = "https://www.googleapis.com/drive/v3/files"


node, _webhook = fabrica("fin-backup-drive")


def drive_http(name, x, y, method, url, query=None, body=None, **extra):
    p = {"method": method, "url": url, "authentication": "predefinedCredentialType",
         "nodeCredentialType": "googleDriveOAuth2Api", "options": {}}
    if query:
        p["sendQuery"] = True
        p["queryParameters"] = {"parameters": [{"name": k, "value": v} for k, v in query.items()]}
    if body:
        p.update({"sendBody": True, "specifyBody": "json", "jsonBody": body})
    return node(name, "n8n-nodes-base.httpRequest", 4.3, x, y, p, credentials=CRED, **extra)


nodes = [
    node("Todo dia 01:00", "n8n-nodes-base.scheduleTrigger", 1.2, 0, 0,
         {"rule": {"interval": [{"triggerAtHour": 1}]}}),
    _webhook("POST backup-agora", "fin-api/backup-agora", "POST", 0, 200,
             {"path": "fin-api/backup-agora", "httpMethod": "POST", "responseMode": "lastNode", "options": {}}),
    node("Ler último backup", "n8n-nodes-base.readWriteFile", 1, 250, 100,
         {"operation": "read", "fileSelector": "/home/node/.n8n-files/backups-fin/ultimo/fin-*.sql.gz", "options": {}},
         executeOnce=True),
    node("Mais recente", "n8n-nodes-base.code", 2, 500, 100, {"mode": "runOnceForAllItems", "jsCode": """
// ultimo/ tem um arquivo só; a ordenação fica por garantia (fin-AAAAMMDD-HHMM.sql.gz: alfabética = cronológica)
const itens = $input.all().filter((i) => i.binary?.data?.fileName);
if (!itens.length) throw new Error('Nenhum backup encontrado em ~/backups/fin/ultimo');
itens.sort((a, b) => a.binary.data.fileName.localeCompare(b.binary.data.fileName));
const maisRecente = itens.at(-1);
// Backup vazio ou truncado não pode ir ao Drive: falha para o fluxo de erro mandar e-mail
const buf = await this.helpers.getBinaryDataBuffer($input.all().indexOf(maisRecente), 'data');
if (buf.length < """ + str(MIN_BYTES) + """) {
  throw new Error(`Backup ${maisRecente.binary.data.fileName} pequeno demais (${buf.length} bytes): o pg_dump provavelmente falhou`);
}
// Cron parado: não reenviar o mesmo backup velho todo dia sem ninguém saber
const m = maisRecente.binary.data.fileName.match(/^fin-(\\d{4})(\\d{2})(\\d{2})-(\\d{2})(\\d{2})\\.sql\\.gz$/);
if (!m) throw new Error(`Nome de backup inesperado: ${maisRecente.binary.data.fileName}`);
const horas = (Date.now() - Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) / 36e5;
if (horas > """ + str(MAX_HORAS) + """) {
  throw new Error(`O backup mais recente (${maisRecente.binary.data.fileName}) tem ${Math.floor(horas)} h: o cron fin-backup.sh parou?`);
}
return [maisRecente];
"""}),
    node("Enviar ao Drive", "n8n-nodes-base.googleDrive", 3, 750, 100, {
        "name": "={{ $binary.data.fileName }}",
        "driveId": {"__rl": True, "mode": "list", "value": "My Drive"},
        "folderId": {"__rl": True, "mode": "id", "value": PASTA_ID},
        "options": {}}, credentials=CRED),
    drive_http("Listar antigos", 1000, 100, "GET", API, query={
        "q": "={{ \"'" + PASTA_ID + "' in parents and trashed = false and createdTime < '\""
             " + $now.minus({ days: " + str(DIAS) + " }).toUTC().toISO() + \"'\" }}",
        "fields": "files(id,name)", "pageSize": "100"}, alwaysOutputData=True),
    node("Separar antigos", "n8n-nodes-base.code", 2, 1250, 100, {"mode": "runOnceForAllItems", "jsCode": """
const files = $input.first().json.files || [];
return files.map((f) => ({ json: { id: f.id, name: f.name } }));
"""}),
    drive_http("Mandar para a lixeira", 1500, 100, "PATCH", "={{ '" + API + "/' + $json.id }}",
               body='{"trashed": true}'),
    node("Resumo", "n8n-nodes-base.code", 2, 1500, 300, {"mode": "runOnceForAllItems", "jsCode": """
return [{ json: { enviado: $('Mais recente').first().binary.data.fileName, pasta: '""" + PASTA + """' } }];
"""}, alwaysOutputData=True),
]

def liga(a, b, saida=0):
    return a, saida, b


conexoes = [
    liga("Todo dia 01:00", "Ler último backup"),
    liga("POST backup-agora", "Ler último backup"),
    liga("Ler último backup", "Mais recente"),
    liga("Mais recente", "Enviar ao Drive"),
    liga("Enviar ao Drive", "Listar antigos"),
    liga("Listar antigos", "Separar antigos"),
    liga("Separar antigos", "Mandar para a lixeira"),
    liga("Listar antigos", "Resumo"),
]
connections = {}
for a, saida, b in conexoes:
    main = connections.setdefault(a, {"main": []})["main"]
    while len(main) <= saida:
        main.append([])
    main[saida].append({"node": b, "type": "main", "index": 0})

wf = {"name": "FIN Backup - Google Drive", "nodes": nodes, "connections": connections,
      "settings": {"executionOrder": "v1", "errorWorkflow": FLUXO_DE_ERRO, "timezone": "America/Sao_Paulo",
                   # Sucesso não guarda dados (o dump ficaria copiado nas execuções); erro continua
                   # guardado e dispara o e-mail do fluxo de erro
                   "saveDataSuccessExecution": "none", "saveDataErrorExecution": "all"}}
salvar(wf, "fin-backup-drive")
