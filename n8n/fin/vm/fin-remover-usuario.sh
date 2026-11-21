#!/usr/bin/env bash
# Tira o acesso de um usuário do Fin (login e sessões). Os dados dele continuam no banco
# (coluna usuario); se ele for criado de novo com o mesmo nome, volta a ver tudo.
# Uso: ./fin-remover-usuario.sh bia
set -euo pipefail
cd "$(dirname "$0")"

USUARIO=${1:-}
[ -n "$USUARIO" ] || { echo "Uso: $0 <usuario>"; exit 1; }
read -rp "Tirar o acesso de '$USUARIO' ao Fin? [s/N] " RESPOSTA
[[ "$RESPOSTA" =~ ^[sS]$ ]] || { echo "Nada mudou."; exit 0; }

unset FIN_USUARIO FIN_HASH FIN_SAIR
FIN_REMOVER="$USUARIO" ./fin-sessao.sh
