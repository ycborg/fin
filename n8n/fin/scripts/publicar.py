"""Publica um fluxo gerado em workflows/<nome>.json no n8n (PUT + ativar).

Uso (dentro de Projetos/n8n/fin): python scripts/publicar.py fin-painel-api fin-painel-chat
O id de cada fluxo fica em workflows/<nome>.id; a chave da API vem do .env.
"""
import json
import sys
import urllib.request

from comum import ENV, WORKFLOWS

# A chave da API do n8n fica no .env do projeto n8n, uma pasta acima de fin (não é copiada para cá)
env = dict(l.strip().split('=', 1) for l in open(ENV, encoding='utf-8') if '=' in l and not l.startswith('#'))
BASE = env['N8N_BASE_URL'].rstrip('/') + '/api/v1/workflows/'


def chamar(metodo, url, corpo=None):
    req = urllib.request.Request(url, method=metodo, data=json.dumps(corpo).encode() if corpo is not None else None,
                                 headers={'X-N8N-API-KEY': env['N8N_API_KEY'], 'Content-Type': 'application/json'})
    return json.load(urllib.request.urlopen(req))


for nome in sys.argv[1:]:
    wf = json.loads((WORKFLOWS / f'{nome}.json').read_text(encoding='utf-8'))
    wid = (WORKFLOWS / f'{nome}.id').read_text().strip()
    chamar('PUT', BASE + wid, {k: wf[k] for k in ('name', 'nodes', 'connections', 'settings')})
    r = chamar('POST', BASE + wid + '/activate')
    print(f"{wf['name']}: ativo={r.get('active')}")
