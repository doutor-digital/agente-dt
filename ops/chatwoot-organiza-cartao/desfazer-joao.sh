#!/usr/bin/env bash
# DESFAZ o que a automação «IA preenche o cartão da conversa no CRM» gravou: limpa o campo só se o valor atual ainda é o que ela gravou (lido do diário).
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). SIMULA por padrão: só com --aplicar grava. Não imprime nome, telefone nem texto de paciente.
# DESLIGUE a chave na tela antes de aplicar, senão a próxima mensagem do paciente preenche de novo.
#
#   bash ops/chatwoot-organiza-cartao/desfazer-joao.sh                                  # 1º: só mostra, por conversa, o que seria limpo
#   bash ops/chatwoot-organiza-cartao/desfazer-joao.sh --aplicar                        # limpa
#   opções: --unidade=SLUG (repetível; padrão: todas as unidades da automação)
#
# NÃO roda dentro do contêiner do agente (limite de 1 GB): sobe um contêiner AVULSO com a mesma imagem e o mesmo env do serviço, na rede do banco
# (mesmo molde de ops/campos-do-cartao-sofia-joao.sh). Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }

# só as opções conhecidas, no formato certo (nada é interpretado na VPS)
ARGS=""
for a in "$@"; do
  if [[ "$a" == "--aplicar" || "$a" =~ ^--unidade=[a-z0-9-]+$ ]]; then
    ARGS+=" $(printf '%q' "$a")"
  else
    echo "opção inválida: $a (use --aplicar, --unidade=SLUG)"; exit 2
  fi
done

REMOTO="SV=ddagent_agent; IMG=\$(docker service inspect \$SV --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}') && [ -n \"\$IMG\" ] || { echo 'ERRO: não achei o serviço ddagent_agent'; exit 1; }; DB=\$(docker ps --filter name=ddagentdb_db --format '{{.ID}}' | head -1); [ -n \"\$DB\" ] || { echo 'ERRO: não achei o contêiner do banco (ddagentdb_db)'; exit 1; }; docker run --rm --entrypoint test \"\$IMG\" -f /repo/backend/dist/scripts/desfazer-organiza-cartao.js || { echo 'ERRO: a imagem do serviço ainda não tem o script: publique o deploy antes.'; exit 1; }; docker run --rm -i --memory 512m --cpus 0.5 --network container:\$DB --entrypoint node --env-file <(docker service inspect \$SV --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed 's#@ddagentdb_db:#@127.0.0.1:#') -w /repo/backend \"\$IMG\" dist/scripts/desfazer-organiza-cartao.js$ARGS"
exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
