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
# Mapa unidade -> caixas do CRM (decisão do João, 10/12: «só a unidade dona vê» o contato com o atributo `unidade`). Caixas 2, 3 e 10 conferidas em
# unit_chatwoot_caixa (doutor-hernia-parauapebas); 7 e 8 vêm do João (não estão nessa tabela). Conta do CRM: 1.
UNIDADE_CAIXAS="${UNIDADE_CAIXAS:-parauapebas:2,3,7,8,10}"
CONTA_CRM="${CONTA_CRM:-1}"
[[ "$UNIDADE_CAIXAS" =~ ^[a-z0-9-]+:[0-9]+(,[0-9]+)*(\;[a-z0-9-]+:[0-9]+(,[0-9]+)*)*$ ]] || { echo "UNIDADE_CAIXAS inválido (use nome:2,3;outra:5): $UNIDADE_CAIXAS"; exit 2; }
[[ "$CONTA_CRM" =~ ^[0-9]+$ ]] || { echo "CONTA_CRM inválida: $CONTA_CRM"; exit 2; }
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
# EFEITO COLATERAL QUE VOCÊ PRECISA CONHECER: contato sem nenhuma conversa e sem caixa (ex.: os leads do Kommo de Parauapebas importados em 08/12) deixa de
# aparecer na busca e em /contacts para quem NÃO é administrador, EXCETO o que tem o atributo `unidade` de uma unidade que o atendente atende (mapa
# CHATWOOT_UNIDADE_CAIXAS). Só leitura (SELECT count), só na conta do CRM ($CONTA_CRM).
contar_sem_conversa() {
  local mapa="${1:-}" c lista chaves linha un n visiveis=0 somem=0 marca
  c=$(docker ps -q -f name=chatwoot_postgres | head -1)
  if [ -z "$c" ]; then echo "  (não achei o contêiner chatwoot_postgres: conte à mão, README)"; return 0; fi
  lista=$(docker exec "$c" psql -U chatwoot -d chatwoot -tAF' ' -c "select coalesce(lower(x.custom_attributes->>'unidade'),'(sem unidade)'), count(*) from contacts x where x.account_id=$CONTA_CRM and not exists (select 1 from conversations v where v.contact_id=x.id) and not exists (select 1 from contact_inboxes i where i.contact_id=x.id) group by 1 order by 2 desc" </dev/null 2>&1 | sed -n '1,30p')
  chaves=$(echo "$mapa" | tr ';' '\n' | sed 's/:.*//' | tr 'A-Z' 'a-z')
  echo "  contatos SEM conversa e SEM caixa na conta $CONTA_CRM, por atributo «unidade» (mapa: ${mapa:-vazio}):"
  while IFS= read -r linha; do
    [ -n "$linha" ] || continue
    n="${linha##* }"; un="${linha% *}"
    if [[ "$n" =~ ^[0-9]+$ ]] && printf '%s\n' "$chaves" | grep -xF -- "$un" >/dev/null; then marca="visível para a unidade dona"; visiveis=$((visiveis + n))
    elif [[ "$n" =~ ^[0-9]+$ ]]; then marca="SOME para o atendente (unidade fora do mapa ou sem unidade)"; somem=$((somem + n))
    else marca="(linha inesperada do banco)"; fi
    echo "    $linha  -> $marca"
  done <<< "$lista"
  echo "  total visível pela unidade dona: $visiveis; some para o atendente: $somem"
  for un in $chaves; do
    printf '%s\n' "$lista" | grep -- "^$un " >/dev/null || echo "  ATENÇÃO: a unidade «$un» do mapa não bate com nenhum atributo «unidade» destes contatos: confira a grafia (o mapa compara em minúsculas) antes de ligar."
  done
}
FUNCOES_FIM

if [ "$MODO" = "--executar" ]; then
  # o arquivo vai junto, em base64, numa só conexão (nada de scp separado)
  B64="$(base64 -w0 "$ARQ")"
  { echo "B64='$B64'"; echo "CONFIRMO='$CONFIRMO'"; echo "UNIDADE_CAIXAS='$UNIDADE_CAIXAS'"; echo "CONTA_CRM='$CONTA_CRM'"; echo "$FUNCOES"; cat <<'CORPO'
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
echo "== mapa de unidades que vai junto: CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS"
echo "== o que SOME para o atendente (não administrador) quando a proteção ligar"
contar_sem_conversa "$UNIDADE_CAIXAS"
JA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Target}} {{end}}')
case " $JA" in *" $ALVO "*) echo "já montado em $ALVO (atualizo o arquivo em $FONTE e reinicio para ler a versão nova)"; JA_MONTADO=1;; *) JA_MONTADO=0;; esac
echo "$B64" | base64 -d > "$FONTE.novo"
[ -s "$FONTE.novo" ] || { echo "ERRO: arquivo novo vazio"; exit 1; }
echo "== teste em contêiner DESCARTÁVEL (sem rede e sem banco: só carrega o Chatwoot e aplica os ganchos)"
SAIDA=$(timeout 240 docker run --rm --network none --env-file /root/chatwoot.env -e RAILS_LOG_TO_STDOUT=true \
  -v "$FONTE.novo":"$ALVO":ro "$IMG" \
  bundle exec rails runner 'puts "STATUS " + DoutorDigital::ContatosPorCaixa.status.inspect' </dev/null 2>&1 | grep -E "STATUS|contatos-por-caixa|Error" | tail -6) || true
echo "$SAIDA"
# basta UMA das duas provas: a linha de log «LIGADO em 8 pontos» ou o STATUS (o boot sem rede pode reclamar do Redis depois de aplicar os ganchos)
echo "$SAIDA" | grep -q -E 'contatos-por-caixa\] LIGADO em 8 pontos|STATUS .*aplicado: \["Api' || { echo "ERRO: os ganchos NÃO aplicaram no teste descartável. Nada foi montado."; rm -f "$FONTE.novo"; exit 1; }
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
echo "== log do rails (procure «LIGADO em 8 pontos»)"
timeout 60 docker service logs --since 10m "$SV" 2>&1 | grep -E "contatos-por-caixa" | tail -5 || echo "(nenhuma linha ainda: espere 1 min e rode --conferir)"
echo "$(date -Is) chatwoot_rails monta $ALVO (contatos por caixa); backup $FONTE.bak-$T (se havia)" >> /root/kit/logs/ligar-27-11.log 2>/dev/null || true
if grep -q 'zz_contatos_por_caixa' /root/stack-chatwoot.yml 2>/dev/null && grep -q 'CHATWOOT_UNIDADE_CAIXAS' /root/stack-chatwoot.yml 2>/dev/null; then echo "stack-chatwoot.yml já tem o mount e o mapa: ok."; else
  echo "ATENÇÃO (1): o /root/stack-chatwoot.yml NÃO tem o mount e/ou o mapa. Um 'docker stack deploy' com ele TIRA a proteção sem aviso. Acrescente (volumes: - $FONTE:$ALVO:ro; environment: CHATWOOT_UNIDADE_CAIXAS=$UNIDADE_CAIXAS) e confira o mount depois de cada deploy do stack."; fi
echo "FALTA: provar com o login de treino (README, seção 'Como provar em produção')."
CORPO
  } | "${SSH[@]}" 'bash -s'
  exit 0
fi

{ echo "MODO='$MODO'"; echo "CONTA_CRM='$CONTA_CRM'"; echo "UNIDADE_CAIXAS='$UNIDADE_CAIXAS'"; echo "$FUNCOES"; cat <<'REMOTO'
set -euo pipefail
SV=chatwoot_rails
ALVO=/app/config/initializers/zz_contatos_por_caixa.rb
docker service inspect "$SV" >/dev/null 2>&1 || { echo "ERRO: serviço $SV não existe neste Swarm"; exit 1; }
estado() {
  echo "imagem: $(docker service inspect "$SV" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' | sed 's/@sha256.*//')"
  echo "montagens: $(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Source}}->{{.Target}} {{end}}')"
  echo "chave: CHATWOOT_CONTATOS_POR_CAIXA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n 's/^CHATWOOT_CONTATOS_POR_CAIXA=//p' | head -1) (vazio = padrão LIGADO)"
  echo "mapa: CHATWOOT_UNIDADE_CAIXAS=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n 's/^CHATWOOT_UNIDADE_CAIXAS=//p' | head -1) (vazio = o atributo «unidade» não abre nada)"
  echo "stack-chatwoot.yml tem o mount: $(grep -c 'zz_contatos_por_caixa' /root/stack-chatwoot.yml 2>/dev/null || true) e o mapa: $(grep -c 'CHATWOOT_UNIDADE_CAIXAS' /root/stack-chatwoot.yml 2>/dev/null || true) (0 em qualquer um = um 'docker stack deploy' tira essa parte da proteção)"
  echo "papel do dono de cada token de serviço do agente:"; conferir_tokens || echo "  (algum NÃO é administrador ou não deu para conferir: o --executar recusa sem --confirmo-tokens-de-servico)"
  MAPA_ATUAL=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n 's/^CHATWOOT_UNIDADE_CAIXAS=//p' | head -1)
  [ -n "$MAPA_ATUAL" ] || echo "ATENÇÃO: o serviço NÃO tem o mapa CHATWOOT_UNIDADE_CAIXAS: com a proteção ligada, os contatos importados somem para os atendentes. Abaixo, a conta com o mapa PLANEJADO ($UNIDADE_CAIXAS)."
  contar_sem_conversa "${MAPA_ATUAL:-$UNIDADE_CAIXAS}"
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
