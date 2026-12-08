#!/usr/bin/env bash
# HISTÓRICO ANTIGO do paciente no CRM novo («Doutor Digital Atende»): cria a tabela, conta (seco) e importa as mensagens de antes do Atende (Kapso + Sofia; Kommo quando o token chegar).
# SÓ LÊ as fontes e SÓ grava na tabela `chatwoot_historico_antigo` do agente: não cria mensagem no Chatwoot, não envia nada a ninguém. Não imprime nome, telefone, texto nem segredo.
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho).
#
#   bash ops/historico-antigo-crm-joao.sh --tabela            # 1º (uma vez): cria a tabela (CREATE IF NOT EXISTS; repetir é seguro)
#   bash ops/historico-antigo-crm-joao.sh --seco              # 2º: lê e CONTA, sem gravar
#   bash ops/historico-antigo-crm-joao.sh --gravar --ate=2026-12-08T00:00:00Z   # 3º: importa (idempotente: repetir só acrescenta o novo)
#       --ate = o instante em que a unidade ENTROU no Atende (a mais antiga mensagem da conta no Chatwoot): só entra o que foi enviado antes dele. OBRIGATÓRIO no --gravar.
#   Kommo (só depois do token novo, com permissão de chats; o arquivo de cartões fica na VPS, ver o cabeçalho de historico-antigo-importar.ts):
#   bash ops/historico-antigo-crm-joao.sh --seco --fontes=kommo --leads=/tmp/leads.jsonl --limite-leads=50
#   opções: --fontes=kapso,sofia (padrão)  --leads=<arquivo no contêiner>  --limite-leads=N  --ate=AAAA-MM-DDTHH:MM:SSZ
#   variáveis: CONTA (1), UNIDADE (doutor-hernia-parauapebas), KAPSO_NUMEROS (os dois números de Parauapebas), SOFIA_UNIDADES, VPS, CHAVE_SSH
# Pré-requisito do --seco/--gravar: o deploy do PR já ter subido (o script recusa, dizendo o motivo, se o contêiner não tiver o arquivo) e a tabela criada.
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
CONTA="${CONTA:-1}"
UNIDADE="${UNIDADE:-doutor-hernia-parauapebas}"
KAPSO_NUMEROS="${KAPSO_NUMEROS:-1143581958837087,1212928641906230}"
SOFIA_UNIDADES="${SOFIA_UNIDADES:-doutor-hernia-parauapebas,parauapebas-resgate}"
[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }
[[ "$CONTA" =~ ^[0-9]{1,6}$ && "$UNIDADE" =~ ^[a-z0-9-]{3,50}$ && "$KAPSO_NUMEROS" =~ ^[0-9,]{5,80}$ && "$SOFIA_UNIDADES" =~ ^[a-z0-9,-]{3,120}$ ]] || { echo "parâmetro inválido"; exit 2; }

MODO=""; EXTRA=""
for a in "$@"; do
  case "$a" in
    --tabela|--seco|--gravar) [ -z "$MODO" ] || { echo "use só um de --tabela, --seco, --gravar"; exit 2; }; MODO="$a" ;;
    --fontes=*|--leads=*|--limite-leads=*|--ate=*)
      [[ "$a" =~ ^--fontes=(kapso|sofia|kommo)(,(kapso|sofia|kommo))*$ || "$a" =~ ^--leads=/[A-Za-z0-9._/-]{1,100}$ || "$a" =~ ^--limite-leads=[0-9]{1,6}$ || "$a" =~ ^--ate=20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || { echo "opção inválida: $a"; exit 2; }
      EXTRA+=" $(printf '%q' "$a")" ;;
    *) echo "opção inválida: $a (use --tabela, --seco ou --gravar; opcionais --fontes= --leads= --limite-leads= --ate=)"; exit 2 ;;
  esac
done
[ -n "$MODO" ] || { echo "diga o que fazer: --tabela, --seco ou --gravar"; exit 2; }
if [ "$MODO" = "--gravar" ] && [[ "$EXTRA" != *"--ate="* ]]; then echo "RECUSO: --gravar exige --ate=<instante em que a unidade entrou no Atende> (sem isso entrariam mensagens que já são nativas)."; exit 2; fi

AGENTE="A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO: não achei o contêiner ddagent_agent'; exit 1; }"

if [ "$MODO" = "--tabela" ]; then
  SQL="$(cat "$(dirname "$0")/../backend/prisma/migrations/20261208150000_chatwoot_historico_antigo/migration.sql")"
  echo "Criando a tabela chatwoot_historico_antigo (CREATE IF NOT EXISTS)…"
  printf '%s\n' "$SQL" | ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "docker exec -i \$(docker ps -qf name=ddagentdb_db | head -1) psql -v ON_ERROR_STOP=1 -U agente -d agente_dt"
  exit 0
fi

GRAVA=""; [ "$MODO" = "--gravar" ] && GRAVA=" --gravar"
REMOTO="$AGENTE; docker exec \$A test -f /repo/backend/dist/scripts/historico-antigo-importar.js || { echo 'ERRO: o contêiner ainda não tem o script (backend/dist/scripts/historico-antigo-importar.js): publique o deploy do PR antes.'; exit 1; }; docker exec -w /repo/backend \$A node dist/scripts/historico-antigo-importar.js --conta=$CONTA --unidade=$UNIDADE --kapso-numeros=$KAPSO_NUMEROS --sofia-unidades=$SOFIA_UNIDADES$EXTRA$GRAVA"
exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
