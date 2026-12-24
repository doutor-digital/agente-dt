#!/usr/bin/env bash
# CRIA NO CRM (Chatwoot) AS 5 DEFINIÇÕES DE ATRIBUTO que a Sofia usa para gravar no cartão: Cidade e Idade no CONTATO, e Cidade, Idade (cópia do contato) e Queixa na CONVERSA.
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). É ESCRITA no Chatwoot de produção: SIMULA por padrão; só com --aplicar cria. Não imprime nome, telefone nem segredo.
#
#   bash ops/campos-do-cartao-sofia-joao.sh                   # 1º: só mostra, por unidade, o que já existe e o que seria criado — não grava nada
#   bash ops/campos-do-cartao-sofia-joao.sh --aplicar         # depois: cria só o que falta (repetir é seguro; nunca troca nem apaga o que existe)
#   opções: --unidade=SLUG (repetível; padrão doutor-hernia-parauapebas e instituto-trauma)
#
# Pré-requisito: o deploy do PR que traz o script já ter subido (o script recusa, dizendo o motivo, se a imagem do serviço não tiver o arquivo).
# NÃO roda dentro do contêiner do agente (limite de 1 GB: já foi OOMKilled por script de medição, 11/12/2026). Roda num contêiner AVULSO (`docker run --rm`, 512 MB, 0,5 CPU) com:
#  - a MESMA imagem que o serviço `ddagent_agent` está rodando (lida do `docker service inspect`, com o digest);
#  - o MESMO env do serviço (o `.env` de /opt/doutordigital/agente-dt já aplicado: lido do serviço e passado por `--env-file` em memória, sem gravar segredo em disco), só com o host do banco trocado por 127.0.0.1;
#  - a rede do banco: a rede overlay do serviço (`portainer-next`) NÃO é anexável por `docker run`, então o contêiner entra no namespace de rede do contêiner do banco (`--network container:`), que fica nela e sai para a internet (a API pública do Chatwoot).
# Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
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

# tudo vai como COMANDO do ssh (bash na VPS), nunca como script no stdin
REMOTO="SV=ddagent_agent; IMG=\$(docker service inspect \$SV --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}') && [ -n \"\$IMG\" ] || { echo 'ERRO: não achei o serviço ddagent_agent'; exit 1; }; DB=\$(docker ps --filter name=ddagentdb_db --format '{{.ID}}' | head -1); [ -n \"\$DB\" ] || { echo 'ERRO: não achei o contêiner do banco (ddagentdb_db)'; exit 1; }; docker run --rm --entrypoint test \"\$IMG\" -f /repo/backend/dist/scripts/definir-campos-do-cartao-sofia.js || { echo 'ERRO: a imagem do serviço ainda não tem o script (backend/dist/scripts/definir-campos-do-cartao-sofia.js): publique o deploy do PR antes.'; exit 1; }; docker run --rm -i --memory 512m --cpus 0.5 --network container:\$DB --entrypoint node --env-file <(docker service inspect \$SV --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed 's#@ddagentdb_db:#@127.0.0.1:#') -w /repo/backend \"\$IMG\" dist/scripts/definir-campos-do-cartao-sofia.js$ARGS"
exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
