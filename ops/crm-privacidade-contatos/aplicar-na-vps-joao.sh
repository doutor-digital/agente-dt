#!/usr/bin/env bash
# PRIVACIDADE DE CONTATOS DO ATENDE: monta o initializer zz_contatos_por_caixa.rb no serviço chatwoot_rails (sem imagem nova). Quem roda é o João, do PC.
#
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh                 -> só CONFERE (não muda nada): versão da imagem, o que já está montado, o teste do arquivo
#   bash ops/crm-privacidade-contatos/aplicar-na-vps-joao.sh --executar      -> copia o arquivo, testa em contêiner descartável e monta no serviço (derruba/sobe o rails)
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
case "$MODO" in --conferir|--executar|--desligar|--religar|--desfazer) ;; *) echo "uso: $0 [--conferir|--executar|--desligar|--religar|--desfazer]"; exit 2;; esac
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VPS="${VPS:-root@89.116.214.130}"
CHAVE_SSH="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
ARQ="$AQUI/zz_contatos_por_caixa.rb"
[ -f "$ARQ" ] || { echo "ERRO: não achei $ARQ"; exit 1; }
SSH=(ssh -i "$CHAVE_SSH" -o ConnectTimeout=15 -o BatchMode=yes "$VPS")

if [ "$MODO" = "--executar" ]; then
  # o arquivo vai junto, em base64, numa só conexão (nada de scp separado)
  B64="$(base64 -w0 "$ARQ")"
  { echo "B64='$B64'"; cat <<'CORPO'
set -euo pipefail
SV=chatwoot_rails
ALVO=/app/config/initializers/zz_contatos_por_caixa.rb
FONTE=/root/chatwoot-contatos-por-caixa.rb
docker service inspect "$SV" >/dev/null 2>&1 || { echo "ERRO: serviço $SV não existe neste Swarm (ssh caiu no host errado?)"; exit 1; }
IMG=$(docker service inspect "$SV" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' | sed 's/@sha256.*//')
echo "imagem do rails: $IMG"
case "$IMG" in *v4.19.1-ce*) ;; *) echo "ERRO: o conserto foi testado SÓ na v4.19.1-ce. Imagem diferente: não monto. Refaça testar.sh com IMG=$IMG antes."; exit 1;; esac
JA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Target}} {{end}}')
case " $JA" in *" $ALVO "*) echo "já montado em $ALVO (atualizo o arquivo em $FONTE e reinicio para ler a versão nova)"; JA_MONTADO=1;; *) JA_MONTADO=0;; esac
echo "$B64" | base64 -d > "$FONTE.novo"
[ -s "$FONTE.novo" ] || { echo "ERRO: arquivo novo vazio"; exit 1; }
echo "== teste em contêiner DESCARTÁVEL (sem rede e sem banco: só carrega o Chatwoot e aplica os ganchos)"
SAIDA=$(timeout 240 docker run --rm --network none --env-file /root/chatwoot.env -e RAILS_LOG_TO_STDOUT=true \
  -v "$FONTE.novo":"$ALVO":ro "$IMG" \
  bundle exec rails runner 'puts "STATUS " + DoutorDigital::ContatosPorCaixa.status.inspect' </dev/null 2>&1 | grep -E "STATUS|contatos-por-caixa|Error|error" | tail -5) || true
echo "$SAIDA"
echo "$SAIDA" | grep -q 'STATUS .*aplicado: \["Api' || { echo "ERRO: os ganchos NÃO aplicaram no teste descartável. Nada foi montado."; rm -f "$FONTE.novo"; exit 1; }
T=$(date +%Y%m%d-%H%M)
[ -f "$FONTE" ] && cp -p "$FONTE" "$FONTE.bak-$T"
mv "$FONTE.novo" "$FONTE"; chmod 644 "$FONTE"
if [ "$JA_MONTADO" = 1 ]; then
  docker service update --quiet --force --update-order start-first "$SV" >/dev/null
else
  docker service update --quiet --mount-add "type=bind,source=$FONTE,target=$ALVO,readonly" --update-order start-first "$SV" >/dev/null
fi
echo "montado. Esperando o rails subir..."
sleep 90
docker service ps "$SV" --filter desired-state=running --format '{{.Name}} {{.CurrentState}}'
echo "== log do rails (procure «LIGADO em 7 pontos»)"
timeout 60 docker service logs --since 10m "$SV" 2>&1 | grep -E "contatos-por-caixa" | tail -5 || echo "(nenhuma linha ainda: espere 1 min e rode --conferir)"
echo "$(date -Is) chatwoot_rails monta $ALVO (contatos por caixa); backup $FONTE.bak-$T (se havia)" >> /root/kit/logs/ligar-27-11.log 2>/dev/null || true
echo "FALTA (1): se o rails é recriado por 'docker stack deploy', acrescente o mount no /root/stack-chatwoot.yml (volumes: - $FONTE:$ALVO:ro), senão o próximo deploy do stack TIRA a proteção."
echo "FALTA (2): provar com o login de treino (README, seção 'Como provar em produção')."
CORPO
  } | "${SSH[@]}" 'bash -s'
  exit 0
fi

"${SSH[@]}" "MODO=$MODO bash -s" <<'REMOTO'
set -euo pipefail
SV=chatwoot_rails
ALVO=/app/config/initializers/zz_contatos_por_caixa.rb
docker service inspect "$SV" >/dev/null 2>&1 || { echo "ERRO: serviço $SV não existe neste Swarm"; exit 1; }
estado() {
  echo "imagem: $(docker service inspect "$SV" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}' | sed 's/@sha256.*//')"
  echo "montagens: $(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Mounts}}{{.Source}}->{{.Target}} {{end}}')"
  echo "chave: CHATWOOT_CONTATOS_POR_CAIXA=$(docker service inspect "$SV" --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed -n 's/^CHATWOOT_CONTATOS_POR_CAIXA=//p' | head -1) (vazio = padrão LIGADO)"
  echo "stack-chatwoot.yml tem o mount: $(grep -c 'zz_contatos_por_caixa' /root/stack-chatwoot.yml 2>/dev/null || echo 0) (0 = um 'docker stack deploy' tira a proteção)"
  timeout 60 docker service logs --since 24h "$SV" 2>&1 | grep -E "contatos-por-caixa" | tail -3 || true
}
case "$MODO" in
  --conferir) estado; echo; echo "Só conferi. Para aplicar: --executar";;
  --desligar) docker service update --quiet --env-add CHATWOOT_CONTATOS_POR_CAIXA=0 --update-order start-first "$SV" >/dev/null; echo "DESLIGADO (rails reiniciando)."; ;;
  --religar)  docker service update --quiet --env-rm CHATWOOT_CONTATOS_POR_CAIXA --update-order start-first "$SV" >/dev/null; echo "RELIGADO (padrão; rails reiniciando).";;
  --desfazer) docker service update --quiet --mount-rm "$ALVO" --update-order start-first "$SV" >/dev/null; echo "DESFEITO: arquivo desmontado (rails reiniciando). O arquivo em /root fica guardado.";;
esac
REMOTO
