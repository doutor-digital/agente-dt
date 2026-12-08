#!/usr/bin/env bash
# HISTÓRICO ANTIGO do paciente no CRM novo («Doutor Digital Atende»): cria a tabela, conta (seco) e importa as mensagens de antes do Atende (Kapso + Sofia; Kommo quando o token chegar).
# SÓ LÊ as fontes e SÓ grava na tabela `chatwoot_historico_antigo` do agente: não cria mensagem no Chatwoot, não envia nada a ninguém. Não imprime nome, telefone, texto nem segredo.
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho).
#
#   bash ops/historico-antigo-crm-joao.sh --cortes            # (leitura) mede no Chatwoot a 1ª mensagem NATIVA de cada caixa: de onde saem os cortes abaixo
#   bash ops/historico-antigo-crm-joao.sh --seco $CORTES      # lê e CONTA, sem gravar
#   bash ops/historico-antigo-crm-joao.sh --gravar $CORTES    # importa (idempotente: repetir só acrescenta o novo)
#   (--tabela só existe de reserva: a tabela é criada pelo deploy, `prisma migrate deploy` no boot; ela é CREATE IF NOT EXISTS, repetir é seguro)
#
# CORTE POR FONTE (NÃO é um valor único): cada fonte só entra até o instante em que o Atende passou a ter as mensagens dela nativamente; o que veio nele ou depois já está na conversa.
# Medidos em 08/12/2026 (1ª mensagem nativa de cada caixa; o `--cortes` refaz a conta):
#   5883  (Kapso 1212928641906230, caixa 3):   --ate-kapso=1212928641906230=2026-05-18T11:53:41Z   (a caixa 3 já tem as mensagens do 5883 desde 18/05: pelo corte nada entra, tudo é nativo)
#   0153  (Kapso 1143581958837087, caixa 10):  --ate-kapso=1143581958837087=2026-12-07T15:52:56Z   (a caixa 10 só nasceu em 07/12 15:52Z: antes dela é histórico)
#   Sofia (banco do agente):                   --ate-sofia=2026-12-07T15:52:56Z
#   Kommo (só quando houver token):            --ate-kommo=2026-12-07T15:52:56Z
#   CORTES="--ate-kapso=1212928641906230=2026-05-18T11:53:41Z,1143581958837087=2026-12-07T15:52:56Z --ate-sofia=2026-12-07T15:52:56Z"
#   O --gravar RECUSA sem o corte de cada fonte e de cada número. (Além disso a tela corta POR PACIENTE: só vale o que veio antes da 1ª mensagem nativa dele.)
#   Kommo (só depois do token novo, com permissão de chats; o arquivo de cartões fica na VPS, ver o cabeçalho de historico-antigo-importar.ts):
#   bash ops/historico-antigo-crm-joao.sh --seco --fontes=kommo --leads=/tmp/leads.jsonl --limite-leads=50 --ate-kommo=2026-12-07T15:52:56Z
#   opções: --fontes=kapso,sofia (padrão)  --leads=<arquivo no contêiner>  --limite-leads=N  --ate-kapso=<número>=<instante>[,…]  --ate-sofia=<instante>  --ate-kommo=<instante>
#   variáveis: CONTA (1), UNIDADE (doutor-hernia-parauapebas), KAPSO_NUMEROS (os dois números de Parauapebas), SOFIA_UNIDADES, VPS, CHAVE_SSH
#   A tela só liga com CHATWOOT_HISTORICO_ANTIGO=1 no ambiente do agente (desligada por padrão: com a tabela vazia, ligar gastaria uma leitura por conversa aberta).
# Pré-requisito do --seco/--gravar: o deploy já ter subido (o script recusa, dizendo o motivo, se o contêiner não tiver o arquivo); a tabela vem do deploy.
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
    --tabela|--seco|--gravar|--cortes) [ -z "$MODO" ] || { echo "use só um de --tabela, --seco, --gravar, --cortes"; exit 2; }; MODO="$a" ;;
    --fontes=*|--leads=*|--limite-leads=*|--ate-kapso=*|--ate-sofia=*|--ate-kommo=*)
      [[ "$a" =~ ^--fontes=(kapso|sofia|kommo)(,(kapso|sofia|kommo))*$ || "$a" =~ ^--leads=/[A-Za-z0-9._/-]{1,100}$ || "$a" =~ ^--limite-leads=[0-9]{1,6}$ || "$a" =~ ^--ate-kapso=[0-9]{5,25}=20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z(,[0-9]{5,25}=20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)*$ || "$a" =~ ^--ate-(sofia|kommo)=20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || { echo "opção inválida: $a"; exit 2; }
      EXTRA+=" $(printf '%q' "$a")" ;;
    *) echo "opção inválida: $a (use --tabela, --seco ou --gravar; opcionais --fontes= --leads= --limite-leads= --ate-kapso= --ate-sofia= --ate-kommo=)"; exit 2 ;;
  esac
done
[ -n "$MODO" ] || { echo "diga o que fazer: --tabela, --seco ou --gravar"; exit 2; }
if [ "$MODO" = "--gravar" ]; then
  FONTES="kapso,sofia"; [[ "$EXTRA" =~ --fontes=([a-z,]+) ]] && FONTES="${BASH_REMATCH[1]}"
  FALTA=""
  [[ ",$FONTES," == *",kapso,"* && "$EXTRA" != *"--ate-kapso="* ]] && FALTA+=" --ate-kapso=<número>=<instante> (CADA número)"
  [[ ",$FONTES," == *",sofia,"* && "$EXTRA" != *"--ate-sofia="* ]] && FALTA+=" --ate-sofia=<instante>"
  [[ ",$FONTES," == *",kommo,"* && "$EXTRA" != *"--ate-kommo="* ]] && FALTA+=" --ate-kommo=<instante>"
  [ -z "$FALTA" ] || { echo "RECUSO: --gravar exige o corte de cada fonte usada; falta:$FALTA (ver o cabeçalho): sem isso entrariam mensagens que já são nativas."; exit 2; }
fi

AGENTE="A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO: não achei o contêiner ddagent_agent'; exit 1; }"

if [ "$MODO" = "--cortes" ]; then
  echo "1ª e última mensagem NATIVA (entrada, saída ou modelo) de cada caixa da conta $CONTA no Chatwoot (só leitura):"
  printf '%s\n' "set default_transaction_read_only=on; select inbox_id as caixa, min(created_at) as primeira_nativa, max(created_at) as ultima, count(*) as mensagens from messages where account_id=$CONTA and message_type in (0,1,3) group by 1 order by 1;" | ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" 'C=$(docker ps -qf name=chatwoot_postgres | head -1); U=$(docker exec $C printenv POSTGRES_USER); D=$(docker exec $C printenv POSTGRES_DB); docker exec -i $C psql -U "${U:-postgres}" -d "${D:-chatwoot_production}" -v ON_ERROR_STOP=1 -f -'
  exit 0
fi

if [ "$MODO" = "--tabela" ]; then
  SQL="$(cat "$(dirname "$0")"/../backend/prisma/migrations/20261208150000_chatwoot_historico_antigo/migration.sql "$(dirname "$0")"/../backend/prisma/migrations/20261208180000_chatwoot_historico_antigo_unidade_unica/migration.sql)"
  echo "Criando a tabela chatwoot_historico_antigo (CREATE IF NOT EXISTS; o deploy já faz isto sozinho)…"
  printf '%s\n' "$SQL" | ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "docker exec -i \$(docker ps -qf name=ddagentdb_db | head -1) psql -v ON_ERROR_STOP=1 -U agente -d agente_dt"
  exit 0
fi

GRAVA=""; [ "$MODO" = "--gravar" ] && GRAVA=" --gravar"
REMOTO="$AGENTE; docker exec \$A test -f /repo/backend/dist/scripts/historico-antigo-importar.js || { echo 'ERRO: o contêiner ainda não tem o script (backend/dist/scripts/historico-antigo-importar.js): publique o deploy do PR antes.'; exit 1; }; docker exec -w /repo/backend \$A node dist/scripts/historico-antigo-importar.js --conta=$CONTA --unidade=$UNIDADE --kapso-numeros=$KAPSO_NUMEROS --sofia-unidades=$SOFIA_UNIDADES$EXTRA$GRAVA"
exec ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$REMOTO"
