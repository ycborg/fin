#!/usr/bin/env bash
# Cria um usuário do Fin ou troca a senha de um que já existe, e recarrega o Caddy.
# Cada usuário tem os próprios dados: quem entra como "bia" só vê o que a bia lançou.
# Trocar a senha desconecta só os aparelhos desse usuário (os outros continuam logados).
# (Para só desconectar aparelhos sem trocar a senha: fin-sair-de-todos.sh)
set -euo pipefail
umask 077
cd "$(dirname "$0")"

[ -f fin-usuarios.txt ] && echo "Usuários atuais: $(cut -d' ' -f1 fin-usuarios.txt | tr '\n' ' ')"
read -rp "Usuário (novo ou existente): " USUARIO
[[ "$USUARIO" =~ ^[a-z][a-z0-9]{1,30}$ ]] || { echo "Use só minúsculas e números (começando por letra), ex.: bia"; exit 1; }
read -rsp "Senha: " SENHA; echo
read -rsp "Repita a senha: " SENHA2; echo
[ "$SENHA" = "$SENHA2" ] || { echo "As senhas não conferem."; exit 1; }
[ "${#SENHA}" -ge 10 ] || { echo "Use pelo menos 10 caracteres."; exit 1; }

# printf é builtin: a senha vai pelo stdin e não aparece no `ps`
HASH=$(printf '%s\n' "$SENHA" | docker exec -i n8n-caddy-1 caddy hash-password)
unset SENHA SENHA2

# Por variável de ambiente (só deste processo filho), não por argumento, para o hash não aparecer no `ps`
FIN_USUARIO="$USUARIO" FIN_HASH="$HASH" ./fin-sessao.sh
