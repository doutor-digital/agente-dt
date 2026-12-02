#!/usr/bin/env bash
# Renova o login WEB do Kommo que a Sofia usa para mandar BOTÕES e ÁUDIO pelo chat (26/11/2026).
# Está morto desde 15/09: ~1.000 recusas por semana na rede toda ("sessão web recusada … HTTP 401").
#
# ANTES de rodar (2 min, no Chrome):
#   1. Entre em https://doutorherniasalto.kommo.com com o usuário "Doutor Digital" (o mesmo de antes).
#   2. F12 → aba Application (Aplicativo) → Cookies → https://doutorherniasalto.kommo.com
#   3. Copie o VALOR de "session_id" e o de "refresh_token" para o arquivo
#        ~/Kommo-Integracao/_replicacao/kommo_web_cookies.txt
#      assim, uma linha cada:
#        session_id=COLE_AQUI
#        refresh_token=COLE_AQUI
#
#   bash ops/kommo-renovar-sessao-web-joao.sh testar   -> só testa no Kommo (não grava nada)
#   bash ops/kommo-renovar-sessao-web-joao.sh gravar   -> testa e, se o Kommo aceitar, grava no banco da Sofia
set -euo pipefail
MODO="${1:-}"
case "$MODO" in testar|gravar) ;; *) sed -n 2,15p "$0"; exit 1 ;; esac

ARQ=~/Kommo-Integracao/_replicacao/kommo_web_cookies.txt
[ -f "$ARQ" ] || { echo "falta o arquivo $ARQ (veja as instruções no topo do script)"; exit 1; }
chmod 600 "$ARQ"
SID=$(grep -m1 '^session_id=' "$ARQ" | cut -d= -f2- | tr -d '[:space:]')
RT=$(grep -m1 '^refresh_token=' "$ARQ" | cut -d= -f2- | tr -d '[:space:]')
for v in "$SID" "$RT"; do
  [ -n "$v" ] || { echo "session_id ou refresh_token vazio no arquivo"; exit 1; }
  [[ "$v" =~ ^[A-Za-z0-9._%~-]+$ ]] || { echo "valor com caractere estranho — copie só o valor do cookie"; exit 1; }
done

# 1) teste: o mesmo pedido que a Sofia faz (cria um token de chat em Salto)
RESP=$(curl -sS -o /dev/stdout -w '\n%{http_code}' -X POST "https://doutorherniasalto.kommo.com/ajax/v1/chats/session" \
  -H "Cookie: session_id=$SID; refresh_token=$RT" -H 'X-Requested-With: XMLHttpRequest' \
  -H 'Content-Type: application/x-www-form-urlencoded; charset=UTF-8' \
  -H 'User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' \
  -H 'Referer: https://doutorherniasalto.kommo.com/' \
  --data 'request%5Bchats%5D%5Bsession%5D%5Baction%5D=create')
CODIGO=$(printf '%s' "$RESP" | tail -1)
if [ "$CODIGO" != 200 ] || ! printf '%s' "$RESP" | grep -q '"access_token"'; then
  echo "❌ o Kommo RECUSOU estes cookies (HTTP $CODIGO). Entre de novo no Kommo, copie de novo e rode outra vez."
  exit 1
fi
echo "✅ o Kommo aceitou os cookies (token de chat criado em Salto)."
[ "$MODO" = testar ] && exit 0

# 2) grava no banco da Sofia. As colunas são `timestamp` SEM fuso e o Prisma lê como UTC; o banco roda em America/Sao_Paulo, então `now()` puro
#    gravaria a hora local (3 h no passado) e o disjuntor da sessão (sessao-web-freio.ts) nunca enxergaria a renovação. Daí o `AT TIME ZONE 'UTC'`.
#    A cópia antiga em ~/Kommo-Integracao/_replicacao tinha `now()` puro: use esta (ou a cópia já corrigida).
#    (a linha 'default' é a única que o código lê); o SQL vai por stdin, sem segredo na linha de comando
printf "UPDATE kommo_web_sessions SET session_id = '%s', refresh_token = '%s', ultimo_erro = NULL, ultimo_ok = (now() AT TIME ZONE 'UTC'), updated_at = (now() AT TIME ZONE 'UTC') WHERE id = 'default';\nSELECT 'linhas gravadas: ' || count(*) FROM kommo_web_sessions WHERE id = 'default' AND ultimo_erro IS NULL;\n" "$SID" "$RT" \
  | ssh -i ~/.ssh/doutordigital_vps -o ConnectTimeout=15 root@89.116.214.130 \
    "docker exec -i \$(docker ps -qf name=ddagentdb_db | head -1) psql -U agente -d agente_dt -v ON_ERROR_STOP=1 -At -q"
echo "OK. A próxima resposta com botão de qualquer unidade já usa o login novo (os tokens de chat de cada unidade se refazem sozinhos)."
