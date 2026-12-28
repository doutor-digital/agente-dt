#!/bin/bash
# Prova de silêncio da importação do histórico. Roda no HOSPEDEIRO da VPS do CRM, depois do `gravar`. Só LÊ.
# Uso: prova-silencio.sh <pasta> <pnid> <conta> <caixa> <T0 ISO UTC, ex. 2026-12-28T19:00:00Z> <URL do CRM> [marca]
# Precisa de <pasta>/.k (chave da Kapso) e <pasta>/.token (token de acesso de um administrador da conta no CRM: Perfil > Token de acesso), ambos 600.
# Sai 0 só se TUDO foi conferido e nada apareceu. «SEM CONTROLE» = a prova não conseguiu enxergar evento nenhum, então o zero não vale.
set -u
[ $# -ge 6 ] || { sed -n '2,5p' "$0"; exit 2; }
export PASTA="$1" PNID="$2" CONTA="$3" CAIXA="$4" T0="$5" BASE="${6%/}" MARCA="${7:-kapso_history_20261228}"
[[ "$PNID$CONTA$CAIXA" =~ ^[0-9]+$ && "$T0" =~ ^[0-9T:.Z+-]+$ && "$MARCA" =~ ^[a-zA-Z0-9_]+$ ]] || { echo "argumento inválido"; exit 2; }
umask 077
TMP=$(mktemp -d "$PASTA/prova.XXXXXX") || exit 2
export TMP
FALHAS=0
ok() { echo "OK            $1"; }
ruim() { echo "FALHOU        $1"; FALHAS=$((FALHAS + 1)); }
cego() { echo "SEM CONTROLE  $1"; FALHAS=$((FALHAS + 1)); }
zero() { if [ "$1" = 0 ]; then ok "$2: 0"; else ruim "$2: ${1:-não li}"; fi; }

CW=$(docker ps -q -f name=chatwoot_postgres | head -1); DD=$(docker ps -q -f name=ddagentdb_db | head -1)
cw() { docker exec -i "$CW" sh -c 'psql -v ON_ERROR_STOP=1 -X -At -F" " -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-chatwoot_production}"'; }
dd_() { docker exec -i "$DD" sh -c 'psql -v ON_ERROR_STOP=1 -X -At -F" " -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}"'; }

# id interno (banco do CRM), display_id (o que a API, o agente e a régua usam), id do contato, telefone
echo "select c.id, c.display_id, c.contact_id, coalesce(c.additional_attributes->>'kapso_hist_chave', '') from conversations c join contacts ct on ct.id = c.contact_id
      where c.account_id = $CONTA and c.inbox_id = $CAIXA and c.additional_attributes->>'importado' = '$MARCA' order by c.id;" | cw > "$TMP/convs" || { echo "não li o banco do CRM"; exit 2; }
N=$(wc -l < "$TMP/convs")
[ "$N" -gt 0 ] || { echo "nenhuma conversa importada com a marca $MARCA na caixa $CAIXA"; exit 2; }
echo "== $N conversas importadas; conferindo desde $T0"
IDS=$(cut -d' ' -f1 "$TMP/convs" | paste -sd,); DISP=$(cut -d' ' -f2 "$TMP/convs" | paste -sd,)

echo "== banco do CRM"
for par in "mensagens sem a marca nas importadas|select count(*) from messages where conversation_id in ($IDS) and coalesce(additional_attributes->>'importado','') = ''" \
           "notificações sobre as importadas|select count(*) from notifications where primary_actor_type = 'Conversation' and primary_actor_id in ($IDS)" \
           "eventos de relatório das importadas|select count(*) from reporting_events where conversation_id in ($IDS)" \
           "contatos novos com telefone que já existia|select count(*) from contacts c where c.account_id = $CONTA and c.additional_attributes->>'importado' = '$MARCA' and c.phone_number <> '' and exists (select 1 from contacts o where o.account_id = c.account_id and o.id <> c.id and o.phone_number = c.phone_number)" \
           "importadas que não estão resolvidas|select count(*) from conversations where id in ($IDS) and status <> 1"; do
  zero "$(echo "${par#*|};" | cw)" "${par%%|*}"
done
echo "== régua (banco do agente)"
zero "$(echo "select count(*) from chatwoot_regua_disparo where caixa = $CAIXA and conversation_id in ($DISP);" | dd_)" "disparos nas importadas"

echo "== logs desde $T0"
for s in chatwoot_rails chatwoot_sidekiq ddagent_agent; do
  if ! timeout 60 docker service logs --since "$T0" "$s" > "$TMP/$s.log" 2>&1; then cego "$s: não li o log inteiro em 60 s"; continue; fi
  [ -s "$TMP/$s.log" ] && ok "$s: $(wc -l < "$TMP/$s.log") linhas lidas" || cego "$s: log vazio"
done
touch "$TMP/chatwoot_rails.log" "$TMP/chatwoot_sidekiq.log" "$TMP/ddagent_agent.log"
[ "$(grep -c 'Completed 200' "$TMP/chatwoot_rails.log")" -gt 0 ] || cego "rails: nenhuma linha «Completed 200»: não dá para afirmar que não houve 500"
zero "$(grep -c 'Completed 500' "$TMP/chatwoot_rails.log")" "rails: Completed 500"
zero "$(grep -c 'TypeError' "$TMP/chatwoot_rails.log")" "rails: TypeError"
zero "$(grep -c 'TypeError' "$TMP/chatwoot_sidekiq.log")" "sidekiq: TypeError"
zero "$(grep -c 'ciclo falhou' "$TMP/ddagent_agent.log")" "agente: «ciclo falhou»"
python3 -I - > "$TMP/citas" <<'PY'
import os, re
t = os.environ['TMP']
linhas = [l.split(' ') for l in open(f'{t}/convs').read().splitlines()]
disp = {l[1] for l in linhas}
conv = re.compile(r'"(?:conversa|conversation|conversationId|conversation_id)":\s*"?(\d+)')
caminho = re.compile(r'accounts/%s/conversations/(\d+)' % os.environ['CONTA'])
print(sum(1 for l in open(f'{t}/ddagent_agent.log', errors='replace') if set(conv.findall(l)) & disp),
      sum(1 for s in ('chatwoot_rails', 'chatwoot_sidekiq') for l in open(f'{t}/{s}.log', errors='replace') if set(caminho.findall(l)) & disp))
PY
read -r NO_AGENTE NO_CRM < "$TMP/citas"
echo "AVISO         linhas que citam importada: agente ${NO_AGENTE:-?} (o número da conversa repete entre contas: conferir se for > 0), CRM ${NO_CRM:-?} (inclui quem abriu na tela)"

echo "== tela do CRM (as mesmas chamadas que ela faz)"
if [ -r "$PASTA/.token" ]; then
  python3 -I - <<'PY' || FALHAS=$((FALHAS + 1))
import json, os, sys, time, urllib.error, urllib.request
e = os.environ
token = open(e['PASTA'] + '/.token').read().strip()
def get(caminho):
    req = urllib.request.Request(f"{e['BASE']}/api/v1/accounts/{e['CONTA']}/{caminho}", headers={'api_access_token': token})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as x:
        return x.code, None
    except Exception as x:
        return type(x).__name__, None
ruins, pagina, listadas = [], 1, set()
while pagina <= 400:
    st, d = get(f"conversations?inbox_id={e['CAIXA']}&status=all&assignee_type=all&page={pagina}")
    if st != 200:
        ruins.append(f'página {pagina}: {st}')
        if len(ruins) >= 5: break
    else:
        lista = (d.get('data') or d).get('payload') or []
        if not lista: break
        listadas |= {str(c.get('id')) for c in lista}
    pagina += 1
    time.sleep(0.2)
convs = [l.split(' ') for l in open(e['TMP'] + '/convs').read().splitlines()]
for c in convs[:3] + convs[-3:]:
    for caminho in (f'conversations/{c[1]}', f'conversations/{c[1]}/messages'):
        st, d = get(caminho)
        if st != 200: ruins.append(f'{caminho}: {st}')
faltam = len({c[1] for c in convs} - listadas)
if faltam: ruins.append(f'{faltam} conversa(s) importada(s) não aparecem na listagem da caixa')
print(('FALHOU        ' + '; '.join(ruins)) if ruins else f'OK            {pagina - 1} páginas e {len(listadas)} conversas em 200; 6 conversas importadas abrem')
sys.exit(1 if ruins else 0)
PY
else
  cego "falta $PASTA/.token: a listagem e a conversa na tela NÃO foram conferidas"
fi

echo "== Kapso: saídas pela API desde $T0"
python3 -I - <<'PY' || FALHAS=$((FALHAS + 1))
import json, os, sys, time, urllib.request
from datetime import datetime
e = os.environ
chave = open(e['PASTA'] + '/.k').read().strip()
t0 = datetime.fromisoformat(e['T0'].replace('Z', '+00:00')).timestamp()
def ler(direcao):
    msgs, depois = [], ''
    for _ in range(30):
        url = f"https://api.kapso.ai/platform/v1/whatsapp/messages?phone_number_id={e['PNID']}&limit=100&direction={direcao}{depois}"
        with urllib.request.urlopen(urllib.request.Request(url, headers={'X-API-Key': chave}), timeout=60) as r:
            d = json.load(r)
        msgs += d.get('data') or []
        pg = d.get('paging') or {}
        cur = (pg.get('cursors') or {}).get('after')
        # a Kapso devolve da data mais nova para a mais velha (conferido em 28/12 em 111 mil mensagens): página inteira antes de T0-24h = acabou
        if not pg.get('next') or not cur or all(int(m['timestamp']) < t0 - 86400 for m in d.get('data') or []):
            return msgs, True
        depois = '&after=' + cur
        time.sleep(0.25)
    return msgs, False
saidas, completo = ler('outbound')
entradas, completo_e = ler('inbound')
# controle positivo: a mesma leitura e o mesmo filtro têm de enxergar um envio real pela API (se não houver nenhum, mande um pelo CRM para o seu número e rode de novo)
controle = [m for m in saidas if m['kapso'].get('origin') == 'cloud_api' and int(m['timestamp']) >= t0 - 86400]
if not controle:
    print('SEM CONTROLE  nenhum envio pela API visto nas 24 h antes de T0 ou depois: o zero não provaria nada'); sys.exit(1)
if not (completo and completo_e):
    print('SEM CONTROLE  mais de 30 páginas: a leitura não chegou até T0'); sys.exit(1)
canon = lambda t: t[:4] + t[5:] if len(t) == 13 and t.startswith('55') and t[4] == '9' else t
# a chave do importador é o telefone sem o 9 ou, sem telefone, o BSUID; a outra ponta da mensagem é lida como ele lê
importados = {l.split(' ')[3] for l in open(e['TMP'] + '/convs').read().splitlines()} - {''}
def chaves(m):
    entrada = m['kapso'].get('direction') == 'inbound'
    tel = ''.join(c for c in (m['kapso'].get('phone_number') or (m.get('from') if entrada else m.get('to')) or '') if c.isdigit())
    return {canon(tel), (m.get('from_user_id') if entrada else m.get('to_user_id')) or ''} - {''}
escreveu = set().union(set(), *(chaves(m) for m in entradas if int(m['timestamp']) >= t0 - 86400))
desde = [m for m in controle if int(m['timestamp']) >= t0]
soltas = [m for m in desde if chaves(m) & importados and not chaves(m) & escreveu]
print(f"{'FALHOU       ' if soltas else 'OK           '} envios pela API desde T0: {len(desde)}; para importado que não escreveu nas últimas 24 h: {len(soltas)} (controle: {len(controle)} envios vistos)")
sys.exit(1 if soltas else 0)
PY

rm -r -- "$TMP"
echo "== $([ $FALHAS = 0 ] && echo 'SILÊNCIO PROVADO' || echo "NÃO PROVADO ($FALHAS item(ns))")"
exit $((FALHAS > 0))
