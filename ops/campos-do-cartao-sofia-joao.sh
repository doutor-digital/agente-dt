#!/usr/bin/env bash
# CRIA NO CRM (Chatwoot) AS DEFINIÇÕES DE ATRIBUTO que a Sofia usa para gravar no cartão: Cidade e Idade (no CONTATO) e Queixa (na CONVERSA).
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). É ESCRITA no Chatwoot de produção: SIMULA por padrão; só com --aplicar cria. Não imprime nome, telefone nem segredo.
#
#   bash ops/campos-do-cartao-sofia-joao.sh                   # 1º: só mostra, por unidade, o que já existe e o que seria criado — não grava nada
#   bash ops/campos-do-cartao-sofia-joao.sh --aplicar         # depois: cria só o que falta (repetir é seguro; nunca troca nem apaga o que existe)
#   opções: --unidade=SLUG (repetível; padrão doutor-hernia-parauapebas e instituto-trauma)
#
# Pré-requisito: o deploy do PR que traz o script já ter subido (o script recusa, dizendo o motivo, se o contêiner não tiver o arquivo).
# É um processo leve (poucas chamadas HTTP), um só, dentro do contêiner do agente. Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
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

# o contêiner MAIS NOVO do agente (no rolling update `head -1` pegaria o antigo); tudo vai como COMANDO do ssh, nunca como script no stdin
REMOTO="A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO: não achei o contêiner ddagent_agent'; exit 1; }; docker exec \$A test -f /repo/backend/dist/scripts/definir-campos-do-cartao-sofia.js || { echo 'ERRO: o contêiner ainda não tem o script (backend/dist/scripts/definir-campos-do-cartao-sofia.js): publique o deploy do PR antes.'; exit 1; }; docker exec -w /repo/backend \$A node dist/scripts/definir-campos-do-cartao-sofia.js$ARGS"
exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
