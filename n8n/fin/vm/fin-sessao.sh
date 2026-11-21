#!/usr/bin/env bash
# Mantém a lista de usuários do Fin (fin-usuarios.txt) e gera dela o snippet (fin_auth) do Caddy.
# Cada usuário tem a própria senha e o próprio segredo de sessão: trocar a senha de um ou
# desconectar os aparelhos de um não mexe no outro.
#
# Uso (chamado pelos outros scripts; o hash vem por variável de ambiente e não por argumento,
# para não aparecer no `ps`):
#   FIN_USUARIO=<usuario> FIN_HASH=<hash bcrypt> ./fin-sessao.sh   cria o usuário ou troca a senha dele (fin-senha.sh)
#   FIN_SAIR=<usuario> ./fin-sessao.sh                              desconecta os aparelhos de um usuário
#   FIN_SAIR=todos ./fin-sessao.sh                                  desconecta todos (fin-sair-de-todos.sh)
#   FIN_REMOVER=<usuario> ./fin-sessao.sh                           tira o acesso (fin-remover-usuario.sh)
#   ./fin-sessao.sh                                                 só gera o snippet de novo
#
# fin-usuarios.txt: uma linha por usuário, "usuario hash segredo". Na primeira vez, se ele não
# existe, o usuário e o segredo do snippet antigo (um usuário só) são aproveitados: ninguém é
# desconectado na troca de formato.
#
# O usuário é também o dono dos dados no banco (coluna usuario): o Caddy o manda ao n8n no
# cabeçalho X-Fin-Usuario. Por isso o formato é restrito (minúsculas e números).
#
# Cookie: renovado a cada uso por 90 dias. Aparelho em uso nunca pede senha de novo;
# aparelho parado 90 dias (ou perdido) cai sozinho. Vale só em /fin e /webhook/fin-api,
# então não vai para a UI do n8n nem para outros webhooks.
set -euo pipefail
umask 077  # os arquivos têm hashes e segredos: só o dono lê
cd "$(dirname "$0")"

ARQ=fin-auth.caddy
USUARIOS=fin-usuarios.txt
MAX_AGE=7776000  # 90 dias, renovado a cada requisição autenticada
CADDY=${FIN_CADDY:-n8n-caddy-1}  # outro container só em teste
FORMATO_USUARIO='^[a-z][a-z0-9]{1,30}$'
FORMATO_HASH='^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$'

novo_segredo() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# --- Lista de usuários atual (ou migrada do snippet antigo) ---
LISTA=$(mktemp "$USUARIOS.novo.XXXXXX")
NOVO=$(mktemp "$ARQ.novo.XXXXXX")
trap 'rm -f "$LISTA" "$NOVO"' EXIT

if [ -f "$USUARIOS" ]; then
  cat "$USUARIOS" > "$LISTA"
elif [ -f "$ARQ" ]; then
  read -r U H < <(awk '/basic_auth/ {dentro=1; next} dentro && /}/ {exit} dentro && NF {print $1, $2; exit}' "$ARQ") || true
  S=$(grep -o 'fin_sessao=[0-9a-f]\{64\}' "$ARQ" | head -n1 | cut -d= -f2 || true)
  if [ -n "${U:-}" ] && [ -n "${H:-}" ]; then
    echo "$U $H ${S:-$(novo_segredo)}" > "$LISTA"
    echo "Formato antigo encontrado: usuário '$U' mantido, com a mesma sessão."
  fi
fi

# --- Mudança pedida ---
if [ -n "${FIN_USUARIO:-}" ] || [ -n "${FIN_HASH:-}" ]; then
  [[ "${FIN_USUARIO:-}" =~ $FORMATO_USUARIO ]] || { echo "Usuário inválido: use minúsculas e números (2 a 31), começando por letra."; exit 1; }
  [[ "${FIN_HASH:-}" =~ $FORMATO_HASH ]] || { echo "Hash bcrypt inválido."; exit 1; }
  # Senha nova = segredo novo: os aparelhos DESTE usuário pedem a senha de novo
  { awk -v u="$FIN_USUARIO" '$1 != u' "$LISTA"; echo "$FIN_USUARIO $FIN_HASH $(novo_segredo)"; } > "$LISTA.tmp"
  cat "$LISTA.tmp" > "$LISTA"; rm -f "$LISTA.tmp"
elif [ -n "${FIN_SAIR:-}" ]; then
  if [ "$FIN_SAIR" != todos ] && ! awk -v u="$FIN_SAIR" '$1 == u {achou=1} END {exit !achou}' "$LISTA"; then
    echo "Usuário '$FIN_SAIR' não existe."; exit 1
  fi
  while read -r U H S; do
    [ -n "$U" ] || continue
    if [ "$FIN_SAIR" = todos ] || [ "$FIN_SAIR" = "$U" ]; then S=$(novo_segredo); fi
    echo "$U $H $S"
  done < "$LISTA" > "$LISTA.tmp"
  cat "$LISTA.tmp" > "$LISTA"; rm -f "$LISTA.tmp"
elif [ -n "${FIN_REMOVER:-}" ]; then
  awk -v u="$FIN_REMOVER" '$1 == u {achou=1} END {exit !achou}' "$LISTA" || { echo "Usuário '$FIN_REMOVER' não existe."; exit 1; }
  awk -v u="$FIN_REMOVER" '$1 != u' "$LISTA" > "$LISTA.tmp"
  cat "$LISTA.tmp" > "$LISTA"; rm -f "$LISTA.tmp"
fi

# --- Confere a lista inteira antes de gerar ---
[ -s "$LISTA" ] || { echo "Nenhum usuário. Rode fin-senha.sh para criar o primeiro."; exit 1; }
while read -r U H S; do
  [[ "$U" =~ $FORMATO_USUARIO ]] || { echo "Linha inválida em $USUARIOS (usuário '$U')."; exit 1; }
  [[ "$H" =~ $FORMATO_HASH ]] || { echo "Hash inválido para '$U' em $USUARIOS."; exit 1; }
  [[ "$S" =~ ^[0-9a-f]{64}$ ]] || { echo "Segredo inválido para '$U' em $USUARIOS."; exit 1; }
done < "$LISTA"
[ "$(cut -d' ' -f1 "$LISTA" | sort | uniq -d)" = "" ] || { echo "Usuário repetido em $USUARIOS."; exit 1; }

COOKIE="Max-Age=$MAX_AGE; Secure; HttpOnly; SameSite=Lax"
{
  echo "# Gerado por fin-sessao.sh a partir de $USUARIOS. Não edite à mão."
  echo "(fin_auth) {"
  echo "	# Quem é, pelo cookie de sessão (cada usuário tem o próprio segredo); \"-\" = sem sessão válida"
  echo "	map {http.request.cookie.fin_sessao} {fin_usuario_cookie} {"
  while read -r U H S; do echo "		$S $U"; done < "$LISTA"
  echo "		default -"
  echo "	}"
  echo "	@fin_sem_sessao vars {fin_usuario_cookie} -"
  echo "	basic_auth @fin_sem_sessao {"
  while read -r U H S; do echo "		$U $H"; done < "$LISTA"
  echo "	}"
  echo "	# Quem é, no fim: pelo cookie (\"maria|\") ou pela senha (\"-|maria\"). Só um dos dois vem preenchido,"
  echo "	# porque a senha só é pedida quando não há cookie válido. Daqui sai o segredo do cookie a renovar."
  echo "	map {fin_usuario_cookie}|{http.auth.user.id} {fin_usuario} {fin_segredo} {"
  while read -r U H S; do
    echo "		$U| $U $S"
    echo "		-|$U $U $S"
  done < "$LISTA"
  echo "		default - -"
  echo "	}"
  echo "	# Não deveria acontecer (o basic_auth já barrou); garante que nada passe sem dono"
  echo "	@fin_sem_usuario vars {fin_usuario} -"
  echo "	respond @fin_sem_usuario \"Sessão inválida\" 401"
  echo "	# Só roda depois do basic_auth aprovar (o Caddyfile importa isto dentro de route)."
  echo "	# Um cookie por caminho: o app precisa dele no painel e na API."
  echo "	header +Set-Cookie \"fin_sessao={fin_segredo}; $COOKIE; Path=/fin\""
  echo "	header +Set-Cookie \"fin_sessao={fin_segredo}; $COOKIE; Path=/webhook/fin-api\""
  echo "	# Apaga o cookie antigo com Path=/ (formato anterior), que ia para o n8n inteiro"
  echo "	header @fin_sem_sessao +Set-Cookie \"fin_sessao=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax\""
  echo "}"
} > "$NOVO"

# --- Grava e recarrega; se o Caddy recusar, volta tudo ---
TEM_BAK=0
if [ -f "$ARQ" ]; then cp "$ARQ" "$ARQ.bak"; TEM_BAK=1; fi
TEM_BAK_U=0
if [ -f "$USUARIOS" ]; then cp "$USUARIOS" "$USUARIOS.bak"; TEM_BAK_U=1; fi
# cat > (e não mv): o arquivo é montado sozinho no container, e mv trocaria o inode;
# o Caddy continuaria vendo o arquivo antigo
cat "$NOVO" > "$ARQ"
cat "$LISTA" > "$USUARIOS"
chmod 600 "$ARQ" "$USUARIOS"

if docker exec "$CADDY" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
  # Os .bak têm segredos que podem ter acabado de ser revogados: não ficam guardados
  rm -f "$ARQ.bak" "$USUARIOS.bak"
  echo "Pronto. Usuários: $(cut -d' ' -f1 "$LISTA" | tr '\n' ' ')"
else
  if [ "$TEM_BAK" = 1 ]; then cat "$ARQ.bak" > "$ARQ"; rm -f "$ARQ.bak"; fi
  if [ "$TEM_BAK_U" = 1 ]; then cat "$USUARIOS.bak" > "$USUARIOS"; rm -f "$USUARIOS.bak"; else rm -f "$USUARIOS"; fi
  echo "Falhou; a configuração anterior foi mantida. Veja o erro acima."
  exit 1
fi
