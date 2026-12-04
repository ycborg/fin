#!/bin/bash
# Backup diário do banco do Fin (cron 03:15 UTC = 00:15 de Brasília). Guarda 30 dias.
# O mais recente também fica sozinho em ~/backups/fin/ultimo/, que é o que o n8n envia ao Drive.
# Falha alto (código != 0 e mensagem no stderr, que o cron grava em ~/backups/fin-backup.log)
# e só apaga backups antigos depois de um backup novo e válido.
set -euo pipefail

DEST=$HOME/backups/fin
MIN_BYTES=1024  # os dumps reais têm ~10 KB; menos que 1 KB é dump vazio/quebrado

# Isolado numa função para o teste poder trocá-lo por um falso
dump() {
  docker compose exec -T postgres pg_dump -U fin -d fin --clean --if-exists
}

mkdir -p "$DEST"
FINAL="$DEST/fin-$(date +%Y%m%d-%H%M).sql.gz"
TMP="$FINAL.tmp"
trap 'rm -f "$TMP"' EXIT  # nunca deixa .tmp para trás, em falha ou sucesso

cd "$HOME/docker/fin"

# pipefail faz a falha do pg_dump derrubar o pipe; o if captura sem acionar o set -e
if ! dump | gzip > "$TMP"; then
  echo "fin-backup: pg_dump falhou; nada foi gravado nem apagado" >&2
  exit 1
fi

if ! gzip -t "$TMP"; then
  echo "fin-backup: arquivo gzip corrompido; nada foi apagado" >&2
  exit 1
fi

TAMANHO=$(wc -c < "$TMP")
if [ "$TAMANHO" -le "$MIN_BYTES" ]; then
  echo "fin-backup: backup pequeno demais ($TAMANHO bytes, mínimo $MIN_BYTES); nada foi apagado" >&2
  exit 1
fi

mv "$TMP" "$FINAL"

# Cópia do mais recente sozinha em ultimo/: o n8n (fluxo do Drive) lê só essa pasta,
# em vez de carregar os ~30 dumps na memória para usar um
ULTIMO="$DEST/ultimo"
mkdir -p "$ULTIMO"
cp "$FINAL" "$ULTIMO/.novo"
find "$ULTIMO" -maxdepth 1 -name 'fin-*.sql.gz' -delete
mv "$ULTIMO/.novo" "$ULTIMO/$(basename "$FINAL")"

# Só chega aqui com um backup novo e válido (maxdepth 1: não mexe em ultimo/)
find "$DEST" -maxdepth 1 -name 'fin-*.sql.gz' -mtime +30 -delete
