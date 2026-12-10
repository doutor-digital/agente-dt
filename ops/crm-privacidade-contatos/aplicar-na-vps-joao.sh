#!/usr/bin/env bash
# PRIVACIDADE DE CONTATOS DO ATENDE: monta o initializer zz_contatos_por_caixa.rb no serviço chatwoot_rails (sem imagem nova). Quem roda é o João, do PC.
#
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh                 -> só CONFERE (não muda nada): imagem, o que já está montado, o papel do dono de cada token de serviço
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --executar      -> copia o arquivo, testa em contêiner descartável e monta no serviço (o rails reinicia)
#          ... --executar --confirmo-tokens-de-servico                        -> segue mesmo que algum token de serviço NÃO seja de administrador (leia o aviso antes)
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --desligar      -> chave CHATWOOT_CONTATOS_POR_CAIXA=0 no serviço (o arquivo fica, o Chatwoot volta ao de fábrica)
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --religar       -> tira a chave (volta ao padrão: LIGADO)
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --desfazer      -> tira o arquivo montado (volta a 100% o que era antes)
#
# Variáveis: VPS (padrão root@89.116.214.130, o Swarm onde vive o chatwoot_rails; confira com `docker service ls | grep chatwoot_rails` se o CRM migrou),
#            CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
# NÃO escreve no banco do Chatwoot. Mesmo desenho do initializer de português (chatwoot-pt-br.rb, 13/11): arquivo em /root, montado somente leitura.
# O arquivo e a prova (testar.sh) estão no mesmo diretório. Antes de rodar --executar, rode `bash ops/crm-privacidade-contatos/testar.sh` no PC.
set -euo pipefail
MODO="${1:---conferir}"
CONFIRMO="${2:-}"
USO="uso: $0 [--conferir|--executar [--confirmo-tokens-de-servico]|--desligar|--religar|--desfazer]"
case "$MODO" in --conferir|--executar|--desligar|--religar|--desfazer) ;; *) echo "$USO"; exit 2;; esac
# o 2º argumento vai para um shell de root na VPS: só o valor exato, nada além
case "$CONFIRMO" in ""|--confirmo-tokens-de-servico) ;; *) echo "argumento desconhecido: $USO"; exit 2;; esac
[ -z "$CONFIRMO" ] || [ "$MODO" = "--executar" ] || { echo "$USO"; exit 2; }
# Mapa unidade -> caixas do CRM (decisão do João, 10/12: «só a unidade dona vê» o contato com o atributo `unidade`). Caixas conferidas na produção:
# 2, 3 e 10 em unit_chatwoot_caixa (doutor-hernia-parauapebas); 7 = Instagram e 8 = Facebook de Parauapebas (mesmos membros da 3 e da 10).
# O PADRÃO SÓ VALE NA PRIMEIRA MONTAGEM: se o serviço já tem o mapa e UNIDADE_CAIXAS não vier explícito, o --executar MANTÉM o que o serviço tem (senão cada
# --executar regravaria o mapa e desfaria o ajuste de quem trocou à mão: dois escritores do mesmo campo).
UNIDADE_EXPLICITA=""; [ -z "${UNIDADE_CAIXAS:-}" ] || UNIDADE_EXPLICITA=1
UNIDADE_CAIXAS="${UNIDADE_CAIXAS:-parauapebas:2,3,7,8,10}"
[[ "$UNIDADE_CAIXAS" =~ ^[a-z0-9-]+:[0-9]+(,[0-9]+)*(\;[a-z0-9-]+:[0-9]+(,[0-9]+)*)*$ ]] || { echo "UNIDADE_CAIXAS inválido (use nome:2,3;outra:5): $UNIDADE_CAIXAS"; exit 2; }
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VPS="${VPS:-root@89.116.214.130}"
CHAVE_SSH="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
ARQ="$AQUI/zz_contatos_por_caixa.rb"
[ -f "$ARQ" ] || { echo "ERRO: não achei $ARQ"; exit 1; }
SSH=(ssh -i "$CHAVE_SSH" -o ConnectTimeout=15 -o BatchMode=yes "$VPS")

# Funções que rodam NA VPS (mandadas junto). conferir_tokens: o papel do dono de cada CHATWOOT_API_TOKEN* do agente, SÓ LEITURA (GET /api/v1/profile).
# O token nunca é impresso nem vai na linha de comando (entra por stdin do curl). Devolve 1 se algum não é administrador ou não foi possível conferir.
read -r -d '' FUNCOES <<'FUNCOES_FIM' || true
conferir_tokens() {
  local ruim=0 envs url linha nome tok resp achou=0
  envs=$(docker service inspect ddagent_agent --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' 2>/dev/null || true)
  url=$(printf '%s\n' "$envs" | sed -n 's/^CHATWOOT_URL=//p' | head -1); url="${url:-https://atendimento.doutordigitalconsultoria.com}"
  while IFS= read -r linha; do
    nome="${linha%%=*}"; tok="${linha#*=}"
    [ -n "$tok" ] || continue
    achou=1
    resp=$(curl -s -m 15 -H @- "$url/api/v1/profile" <<<"api_access_token: $tok" || true)
    printf '%s' "$resp" | python3 -c '
import json, sys
nome = sys.argv[1]
try:
    d = json.load(sys.stdin)
    papeis = ["%s:%s" % (a.get("id"), a.get("role")) for a in d.get("accounts", [])]
    ok = bool(papeis) and all(p.split(":")[1] == "administrator" for p in papeis)
    print("  %-34s %s  papéis %s  -> %s" % (nome, d.get("email", "?"), ",".join(papeis) or "(nenhum)", "ok (administrador)" if ok else "NAO E ADMINISTRADOR"))
    sys.exit(0 if ok else 1)
except Exception as e:
    print("  %-34s resposta inválida (%s): não consegui conferir" % (nome, type(e).__name__))
    sys.exit(1)
' "$nome" || ruim=1
  done < <(printf '%s\n' "$envs" | grep -E '^CHATWOOT_API_TOKEN[A-Z0-9_]*=' || true)
  if [ "$achou" = 0 ]; then echo "  nenhum CHATWOOT_API_TOKEN* no serviço ddagent_agent: não consegui conferir"; ruim=1; fi
  return "$ruim"
}
# Contatos que SOMEM para o atendente (não administrador) quando a proteção ligar: sem conversa e sem caixa (contact_inbox), EXCETO o que tem o atributo
# `unidade` de uma unidade do mapa. Só leitura (SELECT). Conta TODAS as contas do CRM, uma linha por conta, e marca quais estão protegidas
# (CHATWOOT_CONTATOS_CONTAS, padrão 1): conta fora da lista segue como o Chatwoot de fábrica.
env_do_servico() {
  docker service inspect chatwoot_rails --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n "s/^$1=//p" | head -1
}
# mesma regra do initializer: ids separados por vírgula; vazio ou torto = só a conta 1
contas_protegidas() {
  local v ids
  v=$(env_do_servico CHATWOOT_CONTATOS_CONTAS || true)
  # igual ao Ruby: separa por vírgula, tira os espaços de cada item, só aceita número (007 vira 7); «1 2» é um item torto e cai fora
  ids=$(printf '%s' "${v:-1}" | tr ',' '\n' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | grep -E '^[0-9]+$' | sed 's/^0*\([0-9]\)/\1/' | sort -un | tr '\n' ' ' || true)
  ids=$(echo $ids)
  echo "${ids:-1}"
}
linhas_no_yml() { local n; n=$(grep -c -- "$1" /root/stack-chatwoot.yml 2>/dev/null) || n=0; echo "${n:-0}"; }
# o VALOR inteiro do mapa no yml (sem aspas nem espaços) tem de ser IGUAL ao do serviço: pedaço não vale (`parauapebas:2,3` não é `parauapebas:2,3,7,8,10`)
yml_tem_mapa() { grep 'CHATWOOT_UNIDADE_CAIXAS' /root/stack-chatwoot.yml 2>/dev/null | sed -n 's/.*CHATWOOT_UNIDADE_CAIXAS[=:][[:space:]]*//p' | tr -d "\"' \r" | grep -xF -- "$1" >/dev/null; }
contar_por_unidade() {
  local c="$1" conta="$2" mapa="$3" lista chaves linha un n visiveis=0 somem=0 marca
  lista=$(docker exec "$c" psql -U chatwoot -d chatwoot -tAF' ' -c "select coalesce(lower(x.custom_attributes->>'unidade'),'(sem unidade)'), count(*) from contacts x where x.account_id=$conta and not exists (select 1 from conversations v where v.contact_id=x.id) and not exists (select 1 from contact_inboxes i where i.contact_id=x.id) group by 1 order by 2 desc" </dev/null 2>&1)
  chaves=$(echo "$mapa" | tr ';' '\n' | sed 's/:.*//' | tr 'A-Z' 'a-z')
  echo "      sem conversa e sem caixa, por atributo «unidade» (mapa: ${mapa:-vazio}):"
  while IFS= read -r linha; do
    [ -n "$linha" ] || continue
    n="${linha##* }"; un="${linha% *}"
    if [[ "$n" =~ ^[0-9]+$ ]] && printf '%s\n' "$chaves" | grep -xF -- "$un" >/dev/null; then marca="visível para a unidade dona"; visiveis=$((visiveis + n))
    elif [[ "$n" =~ ^[0-9]+$ ]]; then marca="SOME para o atendente (unidade fora do mapa ou sem unidade)"; somem=$((somem + n))
    else marca="(linha inesperada do banco)"; fi
    echo "        $linha  -> $marca"
  done <<< "$lista"
  echo "      total visível pela unidade dona: $visiveis; some para o atendente: $somem"
  for un in $chaves; do
    printf '%s\n' "$lista" | grep -- "^$un " >/dev/null || echo "      ATENÇÃO: a unidade «$un» do mapa não bate com nenhum atributo «unidade» destes contatos: confira a grafia (o mapa compara em minúsculas) antes de ligar."
  done
}
avisar_caixas_api() {
  local c="$1" ids linhas conta id nome hm
  ids=$(printf '%s\n' $2 | paste -sd, -)
  linhas=$(docker exec "$c" psql -U chatwoot -d chatwoot -tA -F '|' -c "select b.account_id, b.id, b.name, c.hmac_mandatory from inboxes b join channel_api c on c.id=b.channel_id where b.channel_type='Channel::Api' and b.account_id in ($ids) order by 1,2" </dev/null 2>&1)
  echo "  caixas API das contas protegidas (a API pública /public/api/v1/inboxes/<identificador>, sem login, é acessível a quem lê o identificador, e todo atendente da caixa lê):"
  [ -n "$linhas" ] || echo "    nenhuma"
  while IFS='|' read -r conta id nome hm; do
    [ -n "$conta" ] || continue
    if [ "$hm" = t ]; then echo "    conta $conta caixa $id «$nome»: HMAC obrigatório (o atendente não consegue assinar: hmac_token só aparece para administrador)"
    elif [ "$hm" = f ]; then echo "    ATENÇÃO conta $conta caixa $id «$nome»: hmac_mandatory=NÃO. O conserto barra ligar/mesclar contato EXISTENTE por essa API, mas ela ainda aceita criar contato novo e conversa sem login. O script só avisa: mudar a caixa é decisão do João (quem usa a caixa sem assinar quebraria)."
    else echo "    (linha inesperada do banco: $conta|$id|$nome|$hm)"; fi
  done <<< "$linhas"
}
# Caixa de SITE (web widget) usa a API do widget, que também junta contato existente (ContactIdentifyAction) e o conserto NÃO cobre: só avisa se existir.
avisar_caixas_de_site() {
  local c="$1" ids linhas conta tipo n
  ids=$(printf '%s\n' $2 | paste -sd, -)
  linhas=$(docker exec "$c" psql -U chatwoot -d chatwoot -tA -F '|' -c "select b.account_id, b.channel_type, count(*) from inboxes b where b.channel_type='Channel::WebWidget' and b.account_id in ($ids) group by 1,2 order by 1" </dev/null 2>&1)
  if [ -z "$linhas" ]; then echo "  caixas de site (web widget) nas contas protegidas: nenhuma (a API do widget não é coberta pelo conserto)"; return 0; fi
  while IFS='|' read -r conta tipo n; do
    [ -n "$conta" ] || continue
    echo "    ATENÇÃO conta $conta tem $n caixa(s) de site (web widget): a API do widget pode juntar contato existente e NÃO é coberta pelo conserto (README)."
  done <<< "$linhas"
}
contar_por_conta() {
  local mapa="${1:-}" protegidas="${2:-1}" c linhas id nome total sem caixas marca protegida
  c=$(docker ps -q -f name=chatwoot_postgres | head -1)
  if [ -z "$c" ]; then echo "  (não achei o contêiner chatwoot_postgres: conte à mão, README)"; return 0; fi
  linhas=$(docker exec "$c" psql -U chatwoot -d chatwoot -tA -F '|' -c "select a.id, a.name, (select count(*) from contacts x where x.account_id=a.id), (select count(*) from contacts x where x.account_id=a.id and not exists (select 1 from conversations v where v.contact_id=x.id) and not exists (select 1 from contact_inboxes i where i.contact_id=x.id)), (select count(*) from inboxes b where b.account_id=a.id) from accounts a order by a.id" </dev/null 2>&1)
  echo "  contas do CRM (a regra só vale nas contas protegidas: CHATWOOT_CONTATOS_CONTAS = $protegidas):"
  while IFS='|' read -r id nome total sem caixas; do
    [ -n "$id" ] || continue
    if ! [[ "$id" =~ ^[0-9]+$ ]]; then echo "    (linha inesperada do banco: $id)"; continue; fi
    protegida=0; if printf '%s\n' $protegidas | grep -xF -- "$id" >/dev/null; then protegida=1; fi
    if [ "$protegida" = 1 ]; then marca="PROTEGIDA"; else marca="NÃO protegida (segue como o Chatwoot de fábrica: o atendente vê os $total contatos)"; fi
    echo "    conta $id «$nome»: $total contatos, $caixas caixas, $sem sem conversa e sem caixa -> $marca"
    if [ "$protegida" = 1 ]; then contar_por_unidade "$c" "$id" "$mapa"
    elif [ "${caixas:-0}" -ge 2 ] 2>/dev/null; then echo "      ATENÇÃO: a conta $id tem $caixas caixas e NÃO está na lista de protegidas: se forem unidades diferentes, o atendente de uma vê os contatos da outra. Acrescente $id a CHATWOOT_CONTATOS_CONTAS (e monte o mapa dela)."; fi
  done <<< "$linhas"
  avisar_caixas_api "$c" "$protegidas"
  avisar_caixas_de_site "$c" "$protegidas"
}
FUNCOES_FIM

if [ "$MODO" = "--executar" ]; then
  # o arquivo vai junto, em base64, numa só conexão (nada de scp separado)
  B64="$(base64 -w0 "$ARQ")"
  { echo "B64='$B64'"; echo "CONFIRMO='$CONFIRMO'"; echo "UNIDADE_CAIXAS='$UNIDADE_CAIXAS'"; echo "UNIDADE_EXPLICITA='$UNIDADE_EXPLICITA'"; echo "$FUNCOES"; cat <<'CORPO'
set -euo pipefail
SV=chatwoot_rails
ALVO=/app/config/initializers/zz_contatos_por_caixa.rb
FONTE=/root/chatwoot-contatos-por-caixa.rb
docker service inspect "$SV" >/dev/null 2>&1 || { echo "ERRO: serviço $SV não existe neste Swarm (ssh caiu no host errado?)"; exit 1; }
IMG=$(docker service inspect "$SV" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' | sed 's/@sha256.*//')
echo "imagem do rails: $IMG"
case "$IMG" in *v4.19.1-ce*) ;; *) echo "ERRO: o conserto foi testado SÓ na v4.19.1-ce. Imagem diferente: não monto. Refaça testar.sh com IMG=$IMG antes."; exit 1;; esac
echo "== papel do dono de cada token de serviço do agente (a proteção só limita quem NÃO é administrador)"
if ! conferir_tokens; then
  if [ "$CONFIRMO" = "--confirmo-tokens-de-servico" ]; then echo "  (seguindo mesmo assim: você confirmou)"
  else echo "ERRO: algum token de serviço não é de administrador (ou não deu para conferir). Com a proteção, a Sofia/os relatórios que usam esse token passariam a ver só as caixas desse usuário. Nada foi montado. Para seguir mesmo assim: --executar --confirmo-tokens-de-servico"; exit 1; fi
fi
MAPA_SERVICO=$(env_do_servico CHATWOOT_UNIDADE_CAIXAS || true)
if [ "$UNIDADE_EXPLICITA" != 1 ] && [ -n "$MAPA_SERVICO" ]; then
  if [[ "$MAPA_SERVICO" =~ ^[a-z0-9-]+:[0-9]+(,[0-9]+)*(\;[a-z0-9-]+:[0-9]+(,[0-9]+)*)*$ ]]; then
    UNIDADE_CAIXAS="$MAPA_SERVICO"
    echo "== mapa de unidades: MANTENHO o que o serviço já tem ($UNIDADE_CAIXAS); o padrão só vale na primeira montagem. Para trocar: UNIDADE_CAIXAS=... --executar"
  else echo "ERRO: o mapa atual do serviço está torto ($MAPA_SERVICO). Passe UNIDADE_CAIXAS=... explícito. Nada foi montado."; exit 1; fi
else
  echo "== mapa de unidades que vai junto: CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS ($([ "$UNIDADE_EXPLICITA" = 1 ] && echo explícito || echo 'padrão, primeira montagem'))"
fi
echo "== o que SOME para o atendente (não administrador) quando a proteção ligar, conta por conta"
contar_por_conta "$UNIDADE_CAIXAS" "$(contas_protegidas)"
JA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Target}} {{end}}')
case " $JA" in *" $ALVO "*) echo "já montado em $ALVO (atualizo o arquivo em $FONTE e reinicio para ler a versão nova)"; JA_MONTADO=1;; *) JA_MONTADO=0;; esac
echo "$B64" | base64 -d > "$FONTE.novo"
[ -s "$FONTE.novo" ] || { echo "ERRO: arquivo novo vazio"; exit 1; }
echo "== teste em contêiner DESCARTÁVEL (sem rede e sem banco: só carrega o Chatwoot e aplica os ganchos)"
SAIDA=$(timeout 240 docker run --rm --network none --env-file /root/chatwoot.env -e RAILS_LOG_TO_STDOUT=true \
  -v "$FONTE.novo":"$ALVO":ro "$IMG" \
  bundle exec rails runner 'puts "STATUS " + DoutorDigital::ContatosPorCaixa.status.inspect' </dev/null 2>&1 | grep -E "STATUS|contatos-por-caixa|Error" | tail -6) || true
echo "$SAIDA"
# basta UMA das duas provas: a linha de log «LIGADO em 9 pontos» ou o STATUS (o boot sem rede pode reclamar do Redis depois de aplicar os ganchos)
echo "$SAIDA" | grep -q -E 'contatos-por-caixa\] LIGADO em 9 pontos|STATUS .*aplicado: \["Api' || { echo "ERRO: os ganchos NÃO aplicaram no teste descartável. Nada foi montado."; rm -f "$FONTE.novo"; exit 1; }
if echo "$SAIDA" | grep -q "NÃO APLICADO"; then echo "ERRO: o arquivo disse NÃO APLICADO. Nada foi montado."; rm -f "$FONTE.novo"; exit 1; fi
T=$(date +%Y%m%d-%H%M)
[ -f "$FONTE" ] && cp -p "$FONTE" "$FONTE.bak-$T"
mv "$FONTE.novo" "$FONTE"; chmod 644 "$FONTE"
if [ "$JA_MONTADO" = 1 ]; then
  docker service update --quiet --force --env-add "CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS" --update-order start-first "$SV" >/dev/null
else
  docker service update --quiet --env-add "CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS" --mount-add "type=bind,source=$FONTE,target=$ALVO,readonly" --update-order start-first "$SV" >/dev/null
fi
echo "montado. Esperando o rails subir..."
sleep 90
docker service ps "$SV" --filter desired-state=running --format '{{.Name}} {{.CurrentState}}'
echo "== log do rails (procure «LIGADO em 9 pontos»)"
timeout 60 docker service logs --since 10m "$SV" 2>&1 | grep -E "contatos-por-caixa" | tail -5 || echo "(nenhuma linha ainda: espere 1 min e rode --conferir)"
echo "$(date -Is) chatwoot_rails monta $ALVO (contatos por caixa); backup $FONTE.bak-$T (se havia)" >> /root/kit/logs/ligar-27-11.log 2>/dev/null || true
if grep -q 'zz_contatos_por_caixa' /root/stack-chatwoot.yml 2>/dev/null && yml_tem_mapa "$UNIDADE_CAIXAS"; then echo "stack-chatwoot.yml já tem o mount e o mapa com o MESMO valor ($UNIDADE_CAIXAS): ok."; else
  echo "ATENÇÃO (1): o /root/stack-chatwoot.yml NÃO tem o mount e/ou o mapa com o valor $UNIDADE_CAIXAS. Um 'docker stack deploy' com ele TIRA a proteção sem aviso. Acrescente (volumes: - $FONTE:$ALVO:ro; environment: CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS) e confira o mount depois de cada deploy do stack."; fi
echo "FALTA: provar com o login de treino (README, seção 'Como provar em produção')."
CORPO
  } | "${SSH[@]}" 'bash -s'
  exit 0
fi

{ echo "MODO='$MODO'"; echo "UNIDADE_CAIXAS='$UNIDADE_CAIXAS'"; echo "$FUNCOES"; cat <<'REMOTO'
set -euo pipefail
SV=chatwoot_rails
ALVO=/app/config/initializers/zz_contatos_por_caixa.rb
docker service inspect "$SV" >/dev/null 2>&1 || { echo "ERRO: serviço $SV não existe neste Swarm"; exit 1; }
estado() {
  echo "imagem: $(docker service inspect "$SV" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' | sed 's/@sha256.*//')"
  echo "montagens: $(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Source}}->{{.Target}} {{end}}')"
  echo "chave: CHATWOOT_CONTATOS_POR_CAIXA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n 's/^CHATWOOT_CONTATOS_POR_CAIXA=//p' | head -1) (vazio = padrão LIGADO)"
  MAPA_ATUAL=$(env_do_servico CHATWOOT_UNIDADE_CAIXAS || true)
  echo "mapa: CHATWOOT_UNIDADE_CAIXAS=$MAPA_ATUAL (vazio = o atributo «unidade» não abre nada)"
  echo "contas protegidas: CHATWOOT_CONTATOS_CONTAS=$(env_do_servico CHATWOOT_CONTATOS_CONTAS || true) (vazio = padrão: só a conta 1)"
  echo "stack-chatwoot.yml tem o mount: $(linhas_no_yml zz_contatos_por_caixa) linha(s); o mapa: $(linhas_no_yml CHATWOOT_UNIDADE_CAIXAS) linha(s), com o MESMO valor do serviço: $(if [ -n "$MAPA_ATUAL" ] && yml_tem_mapa "$MAPA_ATUAL"; then echo sim; else echo NÃO; fi) (NÃO/0 = um 'docker stack deploy' tira essa parte da proteção)"
  echo "papel do dono de cada token de serviço do agente:"; conferir_tokens || echo "  (algum NÃO é administrador ou não deu para conferir: o --executar recusa sem --confirmo-tokens-de-servico)"
  [ -n "$MAPA_ATUAL" ] || echo "ATENÇÃO: o serviço NÃO tem o mapa CHATWOOT_UNIDADE_CAIXAS: com a proteção ligada, os contatos importados somem para os atendentes. Abaixo, a conta com o mapa PLANEJADO ($UNIDADE_CAIXAS)."
  contar_por_conta "${MAPA_ATUAL:-$UNIDADE_CAIXAS}" "$(contas_protegidas)"
  timeout 60 docker service logs --since 24h "$SV" 2>&1 | grep -E "contatos-por-caixa" | tail -3 || true
}
case "$MODO" in
  --conferir) estado; echo; echo "Só conferi. Para aplicar: --executar";;
  --desligar) docker service update --quiet --env-add CHATWOOT_CONTATOS_POR_CAIXA=0 --update-order start-first "$SV" >/dev/null; echo "DESLIGADO (rails reiniciando)."; ;;
  --religar)  docker service update --quiet --env-rm CHATWOOT_CONTATOS_POR_CAIXA --update-order start-first "$SV" >/dev/null; echo "RELIGADO (padrão; rails reiniciando).";;
  --desfazer) docker service update --quiet --mount-rm "$ALVO" --env-rm CHATWOOT_UNIDADE_CAIXAS --update-order start-first "$SV" >/dev/null; echo "DESFEITO: arquivo desmontado e mapa de unidades tirado (rails reiniciando). O arquivo em /root fica guardado.";;
esac
REMOTO
} | "${SSH[@]}" 'bash -s'
