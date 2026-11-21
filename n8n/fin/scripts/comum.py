"""Peças comuns dos geradores de fluxos do n8n (ids estáveis, caminhos, credenciais, saída JSON).

Tudo é resolvido a partir deste arquivo, então os scripts rodam de qualquer pasta.
"""
import json
import uuid
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]      # .../n8n/fin
WORKFLOWS = RAIZ / "workflows"
ENV = RAIZ.parent / ".env"                       # .../n8n/.env (chave da API do n8n)

# Namespace fixo do projeto: NÃO mudar, senão todos os ids mudam e o git mostra tudo como alterado
NAMESPACE = uuid.uuid5(uuid.NAMESPACE_URL, "https://github.com/ycaro/fin/n8n-workflows")


def id_estavel(*partes):
    """uuid5 determinístico: o mesmo fluxo/nó/webhook gera sempre o mesmo id."""
    return str(uuid.uuid5(NAMESPACE, "|".join(partes)))


def ler_id(nome):
    """Lê workflows/<nome> (um id numa linha só)."""
    caminho = WORKFLOWS / nome
    try:
        return caminho.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        raise SystemExit(f"Falta o arquivo {caminho} (com o id do n8n).")


def credencial(tipo, arquivo, nome):
    """Credencial no formato do n8n; o id vem de workflows/<arquivo>.credential.id e o n8n liga por ele."""
    return {tipo: {"id": ler_id(f"{arquivo}.credential.id"), "name": nome}}


def fluxo_de_erro():
    return ler_id("fluxo-de-erro.id")


def fabrica(fluxo):
    """Devolve (node, webhook) do fluxo `fluxo`; o id do nó vem do nome, o do webhook de método+caminho."""
    def node(name, type_, version, x, y, parameters, **extra):
        return {"id": id_estavel(fluxo, name), "name": name, "type": type_, "typeVersion": version,
                "position": [x, y], "parameters": parameters, **extra}

    def webhook(name, path, method, x, y, parameters, **extra):
        return node(name, "n8n-nodes-base.webhook", 2, x, y, parameters,
                    webhookId=id_estavel(fluxo, "webhook", method, path), **extra)

    return node, webhook


def salvar(wf, arquivo):
    """Grava workflows/<arquivo>.json de forma estável e imprime o caminho."""
    destino = WORKFLOWS / f"{arquivo}.json"
    # newline="\n": mesmo byte a byte no Windows e no Linux (sem CRLF no git)
    with open(destino, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(wf, ensure_ascii=False, indent=2))
    print(f"{len(wf['nodes'])} nós -> {destino}")
