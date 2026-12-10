#!/usr/bin/env bash
# PROVA DA PRIVACIDADE DE CONTATOS numa instalação DESCARTÁVEL do Chatwoot 4.19.1-ce no SEU computador (Postgres e Redis próprios, banco vazio, nenhum dado
# de paciente, nenhuma ligação com a produção; apaga tudo no fim). Duas rodadas, as duas com pedidos HTTP de verdade à API:
#   1) SEM o conserto: tem de REPRODUZIR o defeito (agente de uma unidade vê contato de outra);
#   2) COM o conserto montado como na VPS (/app/config/initializers/zz_contatos_por_caixa.rb): o agente só vê contato com conversa numa caixa dele.
# Uso:  bash ops/crm-privacidade-contatos/testar.sh        (precisa de Docker; imagem chatwoot/chatwoot:v4.19.1-ce, a MESMA da produção)
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMG="${IMG:-chatwoot/chatwoot:v4.19.1-ce}"
SUF="$$"
NET="cw-priv-$SUF"; PG="cw-priv-pg-$SUF"; RD="cw-priv-redis-$SUF"
TRAB="$(mktemp -d)"
ok=0
limpar() { docker rm -f "$PG" "$RD" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; rm -rf "$TRAB"; }
trap limpar EXIT
docker network create "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" -e POSTGRES_PASSWORD=teste -e POSTGRES_USER=postgres -e POSTGRES_DB=chatwoot pgvector/pgvector:pg16 >/dev/null
docker run -d --name "$RD" --network "$NET" redis:7-alpine >/dev/null 2>&1 || docker run -d --name "$RD" --network "$NET" redis:alpine >/dev/null
# por TCP: o servidor temporário da inicialização do Postgres só atende pelo socket, e o `db:schema:load` bateria no reinício
for _ in $(seq 1 120); do docker exec -e PGPASSWORD=teste "$PG" psql -h 127.0.0.1 -U postgres -d chatwoot -Atc 'select 1' >/dev/null 2>&1 && break; sleep 1; done
cat > "$TRAB/env" <<ENV
RAILS_ENV=production
SECRET_KEY_BASE=teste-privacidade-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
POSTGRES_HOST=$PG
POSTGRES_USERNAME=postgres
POSTGRES_PASSWORD=teste
POSTGRES_DATABASE=chatwoot
REDIS_URL=redis://$RD:6379
FRONTEND_URL=https://teste.invalid
ENABLE_ACCOUNT_SIGNUP=false
INSTALLATION_ENV=docker
DISABLE_DATABASE_ENVIRONMENT_CHECK=1
FORCE_SSL=false
RAILS_LOG_TO_STDOUT=true
ENV
rodar() { docker run --rm --network "$NET" --env-file "$TRAB/env" -v "$AQUI/privacidade-teste.rb":/t/privacidade-teste.rb:ro "$@"; }
SEMENTE() { rodar "$IMG" bundle exec rails db:schema:load > "$TRAB/semente.log" 2>&1 || { echo "!! db:schema:load falhou:"; tail -15 "$TRAB/semente.log"; ok=1; }; }
filtra() { awk '/contatos-por-caixa/ {print; next} /^[WIDE], \[/ {next} /^[[:space:]]*$/ {next} /INFO: Sidekiq|warning:/ {next} {print}'; }
if [ "${1:-}" = "--desempenho" ]; then
  echo "== medida de desempenho (dados inventados no tamanho da conta 1; SQL antigo × novo)"
  SEMENTE
  docker run --rm --network "$NET" --env-file "$TRAB/env" -v "$AQUI/desempenho-teste.rb":/t/desempenho-teste.rb:ro \
    -v "$AQUI/zz_contatos_por_caixa.rb":/app/config/initializers/zz_contatos_por_caixa.rb:ro "$IMG" bundle exec rails runner /t/desempenho-teste.rb 2>&1 | filtra > "$TRAB/desemp"
  grep -E "^(DADOS|MEDIDA|DESEMPENHO)" "$TRAB/desemp" || head -12 "$TRAB/desemp"
  grep -q "^DESEMPENHO OK" "$TRAB/desemp"; exit $?
fi
echo "== 1/2 SEM o conserto (tem de reproduzir o defeito)"
SEMENTE
rodar -e COM_CONSERTO=0 "$IMG" bundle exec rails runner /t/privacidade-teste.rb 2>&1 | filtra | tee "$TRAB/sem" | grep -E "^(VAZA|FALHOU|DEFEITO|PASSOU  \[controle\]|.*Error)"
grep -q "^DEFEITO REPRODUZIDO" "$TRAB/sem" || { echo "!! o defeito NÃO foi reproduzido: o teste não prova nada"; ok=1; }
echo
echo "== 2/2 COM o conserto montado como na VPS"
# banco novo (o teste cria os dados dele)
docker exec "$PG" psql -U postgres -d postgres -qc "drop database chatwoot" -c "create database chatwoot" >/dev/null 2>&1
SEMENTE
rodar -v "$AQUI/zz_contatos_por_caixa.rb":/app/config/initializers/zz_contatos_por_caixa.rb:ro -e COM_CONSERTO=1 "$IMG" bundle exec rails runner /t/privacidade-teste.rb 2>&1 | filtra | tee "$TRAB/com" | grep -E "^(PASSOU|FALHOU|TUDO|HOUVE|STATUS|PULOU|.*Error|.*contatos-por-caixa)"
grep -q "^TUDO PASSOU" "$TRAB/com" || ok=1
echo
[ "$ok" = 0 ] && echo "PROVA DA PRIVACIDADE: TUDO PASSOU (defeito reproduzido sem o conserto, sumiu com ele)" || echo "PROVA DA PRIVACIDADE: HOUVE FALHA (veja acima)"
exit "$ok"
