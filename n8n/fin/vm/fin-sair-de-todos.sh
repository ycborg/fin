#!/usr/bin/env bash
# "Sair de todos os aparelhos": troca o segredo do cookie de sessão, mantendo usuários e senhas.
# Use quando perder um aparelho. Os aparelhos que ainda estão em uso pedem a senha uma vez e voltam
# ao login persistente. Se a senha também pode ter vazado, use fin-senha.sh.
# Uso: ./fin-sair-de-todos.sh          desconecta todos os usuários
#      ./fin-sair-de-todos.sh bia      desconecta só os aparelhos da bia
set -euo pipefail
cd "$(dirname "$0")"

ALVO=${1:-todos}
if [ "$ALVO" = todos ]; then
  read -rp "Desconectar TODOS os aparelhos de TODOS os usuários do Fin? [s/N] " RESPOSTA
else
  read -rp "Desconectar todos os aparelhos de '$ALVO'? [s/N] " RESPOSTA
fi
[[ "$RESPOSTA" =~ ^[sS]$ ]] || { echo "Nada mudou."; exit 0; }

unset FIN_USUARIO FIN_HASH FIN_REMOVER
FIN_SAIR="$ALVO" ./fin-sessao.sh
