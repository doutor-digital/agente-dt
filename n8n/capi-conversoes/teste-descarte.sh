#!/usr/bin/env bash
# Executa o SQL do "Registrar descarte" v3 num Postgres DESCARTAVEL (nunca o de produção).
#   docker run -d --name pgtest -e POSTGRES_PASSWORD=x -p 127.0.0.1:54329:5432 postgres:16-alpine
#   PGPASSWORD=x ./teste-descarte.sh "-h 127.0.0.1 -p 54329 -U postgres"
# Tudo roda dentro de BEGIN ... ROLLBACK (nada fica no banco, nem se um ASSERT falhar).
# Cria capi_envios e capi_descartes (estrutura lida de information_schema em produção, 07/12) e RECUSA rodar
# se elas já existirem, para nunca tocar em banco de verdade.
set -euo pipefail
CONN="${1:?uso: teste-descarte.sh \"-h host -p porta -U usuario\" (banco descartável)}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
PSQL="psql $CONN -v ON_ERROR_STOP=1 -At -q"
if [ "$($PSQL -c "select count(*) from information_schema.tables where table_name in ('capi_envios','capi_descartes')")" != "0" ]; then
  echo "RECUSO: capi_envios/capi_descartes já existem neste banco (não parece descartável)" >&2; exit 2
fi
SQL_V3="$(sed '/^--/d; s/;[[:space:]]*$//' "$AQUI/registrar-descarte.v3.sql")"
{
echo 'BEGIN;'
cat <<'DDL'
create table capi_envios (id bigserial primary key, event_id text not null unique, event_name text not null, unidade text, pixel_id text, ctwa_clid text, telefone text, kommo_lead_id text, wamid text, status text not null, http_status int, resposta jsonb, enviado_em timestamptz, valor numeric, reservado_em timestamptz not null default now());
create table capi_descartes (id bigserial primary key, motivo text, event_name text, kommo_lead_id text, telefone text, pipeline_id text, detalhe jsonb, em timestamptz default now());
DDL
echo "PREPARE descarte AS"; echo "$SQL_V3;"
SQL_RES="$(sed '/^--/d; s/;[[:space:]]*$//' "$AQUI/reservar-envio.v2.sql")"
echo "PREPARE reservar AS"; echo "$SQL_RES;"
cat <<'CASOS'
-- parâmetros: motivo, event_name, lead, telefone, pipeline, detalhe, event_id, unidade
EXECUTE descarte('sem_ctwa_clid','Purchase','777','5594','14304439','{"event_id":"ganho-777"}','ganho-777','canaa');
EXECUTE descarte('sem_ctwa_clid','Purchase','777','5594','14304439','{"event_id":"ganho-777"}','ganho-777','canaa');
EXECUTE descarte('sem_ctwa_clid','LeadSubmitted','777','5594','14304439','{"event_id":"quente-777"}','quente-777','canaa');
EXECUTE descarte('fora_da_janela_7d','Purchase','888','5594','14304439','{}','ganho-888','canaa');
EXECUTE descarte('sem_ctwa_clid','Purchase','999','5594','14304439','{}',NULL,'canaa');
EXECUTE descarte('sem_ctwa_clid','Purchase','555','5594','14304439','{}','','canaa');
DO $$ BEGIN
  ASSERT (select count(*) from capi_descartes) = 6, 'o descarte original precisa ser gravado sempre (6 linhas)';
  ASSERT (select count(*) from capi_envios) = 1, 'só 1 reserva: Purchase sem clique com event_id, sem duplicar na repetição';
  ASSERT (select status from capi_envios where event_id = 'ganho-777') = 'descartado', 'status descartado';
  ASSERT (select unidade from capi_envios where event_id = 'ganho-777') = 'canaa', 'unidade gravada';
END $$;
-- o "Reservar envio" de produção (texto EXATO dos 17 fluxos vivos, reservar-envio.v2.sql) NÃO devolve a linha descartada
-- e continua reaproveitando a que FALHOU
INSERT INTO capi_envios (event_id, event_name, unidade, status) VALUES ('ganho-F','Purchase','canaa','falhou');
EXECUTE reservar('ganho-777','Purchase','canaa','px','CLID','5594','777','w','3500');
EXECUTE reservar('ganho-F','Purchase','canaa','px','CLID','5594','1','w','3500');
EXECUTE reservar('ganho-N','Purchase','canaa','px','CLID','5594','2','w','3500');
DO $$ BEGIN
  ASSERT (select status from capi_envios where event_id = 'ganho-777') = 'descartado', 'Reservar envio não pode reaproveitar a linha descartada';
  ASSERT (select status from capi_envios where event_id = 'ganho-F') = 'reservado', 'a linha que falhou continua sendo reaproveitada';
  ASSERT (select status from capi_envios where event_id = 'ganho-N') = 'reservado', 'evento novo é reservado';
END $$;
SELECT 'ok: Reservar envio (texto exato de produção) não reaproveita descartado, reaproveita falhou';
ROLLBACK;
CASOS
} | $PSQL
echo "ok: SQL do descarte v3 validado"
