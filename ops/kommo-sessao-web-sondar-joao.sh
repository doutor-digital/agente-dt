#!/usr/bin/env bash
# SONDA se a sessão web do Kommo dá para renovar SEM o navegador (02/12/2026). NÃO grava nada em lugar nenhum e NÃO imprime cookie:
# só códigos HTTP e «sim/não». Roda no computador do João, com os mesmos cookies do ops/kommo-renovar-sessao-web-joao.sh
# (~/Kommo-Integracao/_replicacao/kommo_web_cookies.txt, linhas `session_id=...` e `refresh_token=...`).
#
# Por que existe: o servidor já manda os dois cookies para /ajax/v1/chats/session e recebe 401 desde 15/09. Não está provado se a Kommo
# renova o session_id por outro caminho (por exemplo, abrindo a página com o refresh_token). Esta sonda responde isso em 4 chamadas:
#   A) o que o servidor faz hoje (session_id + refresh_token)          -> espera 200 com cookie FRESCO, 401 com cookie velho
#   B) só o refresh_token na mesma rota                                 -> se der 200, o refresh_token sozinho basta
#   C) abrir a página inicial só com o refresh_token                    -> a Kommo devolve um session_id novo? (sim/não)
#   D) se C devolveu: usar esse session_id novo na rota do chat         -> 200 = RENOVAÇÃO SEM NAVEGADOR FUNCIONA
#
# ATENÇÃO: a Kommo rotaciona os cookies quando ACEITA (qualquer das chamadas A, B ou C). Se alguma aceitar, o refresh_token do arquivo foi
# gasto e as chamadas seguintes já usam um cookie velho (podem dar 401 só por isso). Copie cookies novos do Chrome antes de rodar
# `ops/kommo-renovar-sessao-web-joao.sh gravar`. Esta sonda não guarda o cookie novo em lugar nenhum: nada é gravado, nem em arquivo.
#
#   bash ops/kommo-sessao-web-sondar-joao.sh [subdominio]     (padrão: doutorherniasalto)
set -euo pipefail
SUB="${1:-doutorherniasalto}"
[[ "$SUB" =~ ^[a-z0-9-]+$ ]] || { echo "subdomínio inválido: $SUB"; exit 2; }
ARQ=~/Kommo-Integracao/_replicacao/kommo_web_cookies.txt
[ -f "$ARQ" ] || { echo "falta o arquivo $ARQ (veja o topo de ops/kommo-renovar-sessao-web-joao.sh)"; exit 1; }
SID=$(grep -m1 '^session_id=' "$ARQ" | cut -d= -f2- | tr -d '[:space:]' || true)
RT=$(grep -m1 '^refresh_token=' "$ARQ" | cut -d= -f2- | tr -d '[:space:]' || true)
VALOR_OK='^[^[:space:];]+$'
for v in "$SID" "$RT"; do
  [ -n "$v" ] && [[ "$v" =~ $VALOR_OK ]] || { echo "session_id/refresh_token ausente no arquivo, ou com espaço ou ; no valor (copie só o valor do cookie)"; exit 1; }
done

UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
BASE="https://$SUB.kommo.com"
DADOS='request%5Bchats%5D%5Bsession%5D%5Baction%5D=create'

# o cookie vai por descritor (<(...)), nunca na linha de comando nem em arquivo
chat() { local c; c=$(curl -sS --max-time 25 -o /dev/null -w '%{http_code}' -X POST "$BASE/ajax/v1/chats/session" -H @<(printf 'Cookie: %s' "$1") \
  -H 'X-Requested-With: XMLHttpRequest' -H 'Content-Type: application/x-www-form-urlencoded; charset=UTF-8' -H "User-Agent: $UA" -H "Referer: $BASE/" --data "$DADOS") || true; if [ -z "$c" ] || [ "$c" = 000 ]; then echo '?'; else echo "$c"; fi; }

echo "conta: $SUB"
echo "A) session_id + refresh_token (o que o servidor faz hoje): HTTP $(chat "session_id=$SID; refresh_token=$RT")"
echo "B) só refresh_token na rota do chat:                       HTTP $(chat "refresh_token=$RT")"

# C) página inicial só com o refresh_token, sem seguir redirecionamento; só olha SE veio Set-Cookie de session_id (o valor nunca é impresso)
CABECALHOS=$(curl -sS --max-time 25 -o /dev/null -D - --max-redirs 0 "$BASE/" -H @<(printf 'Cookie: refresh_token=%s' "$RT") -H "User-Agent: $UA" || true)
CODIGO_C=$(printf '%s' "$CABECALHOS" | head -1 | tr -d '\r' | awk '{print $2}')
NOVO_SID=$(printf '%s' "$CABECALHOS" | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: session_id=\([^;]*\).*/\1/p' | tail -1)
NOVO_RT=$(printf '%s' "$CABECALHOS" | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: refresh_token=\([^;]*\).*/\1/p' | tail -1)
if [ -n "$NOVO_SID" ]; then SIM=sim; else SIM=não; fi
echo "C) página inicial só com refresh_token: HTTP ${CODIGO_C:-?} | a Kommo devolveu session_id novo? $SIM"

if [ -n "$NOVO_SID" ]; then
  COOKIE_D="session_id=$NOVO_SID; refresh_token=${NOVO_RT:-$RT}"
  CODIGO_D=$(chat "$COOKIE_D")
  echo "D) session_id novo na rota do chat: HTTP $CODIGO_D"
  if [ "$CODIGO_D" = 200 ]; then
    echo "=> RENOVAÇÃO SEM NAVEGADOR FUNCIONA (abrir a página com o refresh_token devolve sessão válida). O servidor pode fazer isso sozinho."
  else
    echo "=> a página devolveu session_id, mas a rota do chat o recusou: não é o caminho."
  fi
else
  echo "=> sem renovação pela página: precisa dos cookies do navegador (ops/kommo-renovar-sessao-web-joao.sh)."
fi
