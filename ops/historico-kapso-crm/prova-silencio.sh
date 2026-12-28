#!/bin/bash
# Prova de silêncio da importação do histórico (Imperatriz: pnid/caixa fixos abaixo; troque nas próximas viradas). Uso: prova-silencio.sh <T0 ISO UTC> <conversas,separadas> <contatos,separados>
T0="$1"; CONVS="$2"; CTS="$3"; TEL=$(cat /root/hist-itz/teste-tel.txt 2>/dev/null)
ALT_C=$(echo "$CONVS" | tr , '|'); ALT_K=$(echo "$CTS" | tr , '|')
echo "== log ddagent_agent desde $T0, linhas citando conversa/contato importados:"
timeout 60 docker service logs --since "$T0" ddagent_agent 2>&1 | grep -E -c "(conversa|conversation|conv)[^0-9]{0,15}($ALT_C)([^0-9]|$)|(contato|contact)[^0-9]{0,15}($ALT_K)([^0-9]|$)"
echo "== log chatwoot_sidekiq e chatwoot_rails desde $T0 citando as conversas:"
for s in chatwoot_sidekiq chatwoot_rails; do timeout 60 docker service logs --since "$T0" $s 2>&1 | grep -E -c "conversations/($ALT_C)([^0-9]|$)|conversation_id[\":= ]+($ALT_C)([^0-9]|$)"; done
D=$(docker ps -q -f name=ddagentdb_db | head -1)
cat > /root/hist-itz/p1.sql <<SQL
select 'regua_disparo nas importadas', count(*) from chatwoot_regua_disparo where conversation_id in ($CONVS);
select 'regua_disparo caixa 12 desde T0', count(*) from chatwoot_regua_disparo where caixa = 12 and criado_em >= '$T0';
SQL
docker exec -i "$D" sh -c 'psql -X -At -F" | " -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}"' < /root/hist-itz/p1.sql
P=$(docker ps -q -f name=chatwoot_postgres | head -1)
cat > /root/hist-itz/p2.sql <<SQL
select 'msgs sem marca nas importadas', count(*) from messages where conversation_id in ($CONVS) and coalesce(additional_attributes->>'importado','') = '';
select 'notificacoes', count(*) from notifications where primary_actor_type = 'Conversation' and primary_actor_id in ($CONVS);
select 'eventos de relatorio', count(*) from reporting_events where conversation_id in ($CONVS);
select 'importadas nao resolvidas', count(*) from conversations where id in ($CONVS) and status <> 1;
SQL
docker exec -i "$P" sh -c 'psql -X -At -F" | " -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-chatwoot_production}"' < /root/hist-itz/p2.sql
echo "== Kapso: mensagens de SAÍDA no número desde $T0 (últimas 100):"
K=$(cat /root/hist-itz/.k)
curl -s -m 60 -H "X-API-Key: $K" "https://api.kapso.ai/platform/v1/whatsapp/messages?phone_number_id=1192220830640227&limit=100" | T0="$T0" TEL="$TEL" python3 -c "
import sys, json, os, datetime
t0 = datetime.datetime.fromisoformat(os.environ['T0'].replace('Z', '+00:00')).timestamp()
d = json.load(sys.stdin)['data']; tel = os.environ['TEL']
s = [m for m in d if int(m['timestamp']) >= t0 and m['kapso'].get('direction') == 'outbound']
orig = {}
for m in s: orig[m['kapso'].get('origin')] = orig.get(m['kapso'].get('origin'), 0) + 1
print('saidas desde T0:', len(s), '| por origem:', orig, '| para o contato de teste:', sum(1 for m in s if tel and m['kapso'].get('phone_number') == tel))"
