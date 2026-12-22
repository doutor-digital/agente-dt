#!/usr/bin/env bash
# Os «20 exemplos» do dia em seco da organização do cartão pela IA (markdown legível: nome mascarado, antes → depois, frase do paciente).
# SÓ LEITURA: abre o banco do agente com `default_transaction_read_only=on` pelo ssh e passa as linhas para o exemplos.mjs (que não toca em nada).
# Roda no COMPUTADOR do João (nunca dentro do contêiner do agente).
#
#   bash ops/organizacao-ia/exemplos.sh [horas=30] [n=20] [slug]      # slug: doutor-hernia-salto | doutor-hernia-tatui (padrão: as duas)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
HORAS="${1:-30}"; N="${2:-20}"; SLUG="${3:-}"
[[ "$HORAS" =~ ^[0-9]+$ && "$N" =~ ^[0-9]+$ ]] || { echo "uso: exemplos.sh [horas] [n] [slug]" >&2; exit 2; }
[[ -z "$SLUG" || "$SLUG" =~ ^doutor-hernia-(salto|tatui)$ ]] || { echo "slug inválido" >&2; exit 2; }
FILTRO="u.slug in ('doutor-hernia-salto','doutor-hernia-tatui')"; [ -n "$SLUG" ] && FILTRO="u.slug = '$SLUG'"
KEY="${KEY_VPS:-$HOME/.ssh/doutordigital_vps}"; VPS="${VPS:-root@89.116.214.130}"
{
  echo "SET default_transaction_read_only=on;"
  cat <<SQL
select row_to_json(t) from (
  select u.slug, r.kommo_lead_id, r.modo, r.rodada, r.criado_em, r.etapa_antes, r.etapa_depois, r.resultado, r.fatos, r.plano
  from organizacao_ia_registros r join units u on u.id = r.unit_id
  where $FILTRO and r.criado_em > now() - interval '$HORAS hours' and r.resultado in ('planejou','aplicou','aplicou_parte')
  order by r.criado_em desc limit 2000
) t;
SQL
} | ssh -i "$KEY" -o BatchMode=yes "$VPS" 'CID=$(docker ps --filter name=ddagentdb_db --format "{{.ID}}" | head -1); docker exec -i "$CID" psql -U agente -d agente_dt -At -v ON_ERROR_STOP=1 -f -' \
  | node "$AQUI/exemplos.mjs" --n="$N"
