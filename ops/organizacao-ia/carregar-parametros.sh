#!/usr/bin/env bash
# Confere ops/organizacao-ia/parametros.json (o arquivo em que o João só troca valores quando a Dra. Luana responder) e imprime o SQL que carrega
# os parâmetros em `units.pipeline_intents.organizacao_ia`. NÃO escreve em lugar nenhum (nem banco, nem Kommo): quem roda o SQL é o João.
#
#   bash ops/organizacao-ia/carregar-parametros.sh --mostrar     # só a tabela de valores (as sugestões, antes de ela responder)
#   bash ops/organizacao-ia/carregar-parametros.sh               # com "parametros_confirmados": true nas duas unidades: confere e imprime o SQL
#   ... outro arquivo: bash ops/organizacao-ia/carregar-parametros.sh outro.json [--mostrar]
#
# Ver o que está carregado hoje: `ops/organizacao-ia/parametros-carregados.sql` (SÓ LEITURA).
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
ARQ="$AQUI/parametros.json"
if [ "${1:-}" ] && [[ "$1" != --* ]]; then ARQ="$(realpath "$1")"; shift; fi
cd "$AQUI/../../backend"
exec pnpm exec tsx src/scripts/organizacao-ia-parametros.ts "$ARQ" "$@"
