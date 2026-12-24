#!/usr/bin/env bash
# A CLÍNICA DE DEMONSTRAÇÃO «Doutor Hérnia Hortolândia»: persona + base de conhecimento (persona), pacientes inventados no funil (semente) e o desfazer da semente.
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). É ESCRITA em produção: SIMULA por padrão; só com --aplicar grava. Não imprime segredo nem telefone (a semente não tem nenhum).
#
#   bash ops/demo-hortolandia-joao.sh persona                       # 1º: mostra o que mudaria (unidade, caixa 6, automações, base) — não grava nada
#   bash ops/demo-hortolandia-joao.sh persona --aplicar [--instancia=demo-hortolandia]
#   bash ops/demo-hortolandia-joao.sh semente                       # depois de ~1 min (o servidor relê a configuração): simula
#   bash ops/demo-hortolandia-joao.sh semente --aplicar [--hoje=AAAA-MM-DD]     # 25 pacientes inventados; rode ANTES de ligar a Evolution na caixa 6
#   bash ops/demo-hortolandia-joao.sh semente --aplicar                         # (de novo, domingo à noite: reancora as datas da agenda, não duplica nada)
#   bash ops/demo-hortolandia-joao.sh webhook [--aplicar] [--instancia=NOME]    # depois de criar a instância na Evolution: confere/grava o webhook da caixa 6 (`--limpar --aplicar` apaga)
#   bash ops/demo-hortolandia-joao.sh desfazer [--aplicar]          # apaga SÓ os pacientes da semente
#
# Pré-requisito: o deploy do PR que traz o script e a migration já ter subido (o script recusa, dizendo o motivo, se a imagem do serviço não tiver o arquivo).
# NÃO roda dentro do contêiner do agente (limite de 1 GB: já foi OOMKilled por script de medição). Roda num contêiner AVULSO (`docker run --rm`, 512 MB, 0,5 CPU) com a MESMA imagem
# do serviço `ddagent_agent` e o MESMO env dele (lido do serviço em memória, sem gravar segredo em disco), só com o host do banco trocado por 127.0.0.1; a rede é a do contêiner do banco.
# O questionário (`ops/kit-unidade/unidades/demo-hortolandia.yaml`) e o molde da Sofia vão por ssh para uma pasta temporária da VPS (a imagem só leva `backend/`).
# Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }

COMANDO="${1:-}"
[[ "$COMANDO" == "persona" || "$COMANDO" == "semente" || "$COMANDO" == "desfazer" || "$COMANDO" == "webhook" ]] || { echo "uso: $0 <persona|semente|desfazer|webhook> [--aplicar] [--instancia=NOME] [--hoje=AAAA-MM-DD] [--limite=N]"; exit 2; }
shift

# só as opções conhecidas, no formato certo (nada é interpretado na VPS)
ARGS=""
for a in "$@"; do
  if [[ "$a" == "--aplicar" || "$a" =~ ^--instancia=[a-z0-9][a-z0-9-]{2,60}$ || "$a" =~ ^--hoje=[0-9]{4}-[0-9]{2}-[0-9]{2}$ || "$a" =~ ^--limite=[0-9]{1,2}$ || "$a" == "--limpar" ]]; then
    ARGS+=" $(printf '%q' "$a")"
  else
    echo "opção inválida: $a (use --aplicar, --instancia=NOME, --hoje=AAAA-MM-DD, --limite=N, --limpar)"; exit 2
  fi
done

PASTA="/root/demo-hortolandia"
if [[ "$COMANDO" == "persona" ]]; then
  for f in "$AQUI/kit-unidade/unidades/demo-hortolandia.yaml" "$AQUI/kit-unidade/molde-sofia/bloco-conversa.md"; do [ -r "$f" ] || { echo "RECUSO: não achei $f"; exit 1; }; done
  ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "umask 077; mkdir -p $PASTA && cat > $PASTA/demo-hortolandia.yaml" < "$AQUI/kit-unidade/unidades/demo-hortolandia.yaml"
  ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "umask 077; cat > $PASTA/bloco-conversa.md" < "$AQUI/kit-unidade/molde-sofia/bloco-conversa.md"
  ARGS+=" --questionario=/demo/demo-hortolandia.yaml --molde=/demo/bloco-conversa.md"
fi

# tudo vai como COMANDO do ssh (bash na VPS), nunca como script no stdin
REMOTO="SV=ddagent_agent; IMG=\$(docker service inspect \$SV --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}') && [ -n \"\$IMG\" ] || { echo 'ERRO: não achei o serviço ddagent_agent'; exit 1; }; DB=\$(docker ps --filter name=ddagentdb_db --format '{{.ID}}' | head -1); [ -n \"\$DB\" ] || { echo 'ERRO: não achei o contêiner do banco (ddagentdb_db)'; exit 1; }; docker run --rm --entrypoint test \"\$IMG\" -f /repo/backend/dist/scripts/demo-hortolandia.js || { echo 'ERRO: a imagem do serviço ainda não tem o script (backend/dist/scripts/demo-hortolandia.js): publique o deploy do PR antes.'; exit 1; }; docker run --rm -i --memory 512m --cpus 0.5 --network container:\$DB --entrypoint node -v $PASTA:/demo:ro --env-file <(docker service inspect \$SV --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed 's#@ddagentdb_db:#@127.0.0.1:#') -w /repo/backend \"\$IMG\" dist/scripts/demo-hortolandia.js $COMANDO$ARGS"
if [[ "$COMANDO" == "persona" ]]; then
  # a saída da persona é o ÚNICO registro dos valores antigos da unidade (o SQL de desfazer só a descarta, não restaura nada): fica guardada em arquivo, com data e hora
  ARQ="$HOME/demo-hortolandia-persona-$(date +%Y-%m-%d-%H%M%S)$([[ " $ARGS " == *" --aplicar "* ]] && echo -aplicada || echo -simulacao).txt"
  ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO" 2>&1 | tee "$ARQ"
  echo "saída guardada em: $ARQ"
else
  exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
fi
