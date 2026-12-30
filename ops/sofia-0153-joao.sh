#!/usr/bin/env bash
# Põe a SOFIA para atender o número novo do Doutor Digital Atende (o 0153 — caixa 10 «WhatsApp anúncios · 94 8442-0153», conta 1 do CRM, Parauapebas).
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). Não imprime telefone de paciente, nome nem segredo.
#
#   bash ops/sofia-0153-joao.sh medir                      # 1º: SÓ LEITURA — o que existe hoje, e quais automações rodariam na caixa 10 ANTES e DEPOIS do aplicar
#   bash ops/sofia-0153-joao.sh aplicar                    # 1) PAUSA quem já tem gente atendendo, 2) cadastra a caixa 10 (número + WABA do 0153) SÓ com a Sofia + o contexto,
#                                                          # 3) espera o servidor carregar, 4) pausa de novo quem foi atendido no meio, 5) liga o robô (só visual)
#   bash ops/sofia-0153-joao.sh aplicar --contexto=seco    # idem + liga em SECO a chave «contexto por paciente» (chatwoot-contexto-paciente)
#   bash ops/sofia-0153-joao.sh aplicar --contexto=ligado  # idem, mas ligada de verdade (a Sofia passa a receber o contexto)
#   bash ops/sofia-0153-joao.sh aplicar --com chatwoot-capi  # ACRESCENTA uma automação por nome à caixa 10 (pode repetir; nomes aceitos abaixo)
#   bash ops/sofia-0153-joao.sh aplicar --so-conferir      # roda as pré-condições do aplicar em transação SOMENTE LEITURA (não grava nada)
#   bash ops/sofia-0153-joao.sh robo                       # retoma do passo 3 (caixa já cadastrada): espera o servidor carregar, pausa de novo e liga o robô
#   bash ops/sofia-0153-joao.sh soltar-pausas --confirmo   # só se o aplicar parou ANTES do cadastro: solta as pausas que o script pôs (recusa se a caixa 10 existe)
#   bash ops/sofia-0153-joao.sh desfazer --confirmo        # confere o banco, tira o robô, DESCADASTRA a caixa, espera o servidor largá-la e SÓ ENTÃO tira as pausas que o script pôs
#
# ORDEM (por que): a Sofia começa a responder quando a LINHA da caixa 10 entra no banco e o servidor a relê (até 60 s depois), NÃO quando o robô liga: o webhook da conta vale
# para todas as caixas e o servidor só olha a lista da caixa. Por isso as conversas com gente atendendo são pausadas ANTES do cadastro (e de novo depois da releitura, para
# pegar quem foi atendido no meio) e o robô é só a parte visual. O desfazer é o contrário: tira a caixa, espera o servidor largá-la e só então solta as pausas.
#
# O QUE RODA NA CAIXA 10: só o que está na lista da caixa (coluna `automacoes` de unit_chatwoot_caixa). Por padrão: chatwoot-ia (a Sofia atende, pausa quando a
# equipe responde, reativa ao resolver) e chatwoot-contexto-paciente (memória por paciente). Régua, rotinas de ex-lead/esquecidos/aniversário, demora (menos a chatwoot-demora-equipe, abaixo), alertas,
# tarefas, vigia e disparos NÃO rodam na caixa 10 e não há como listá-los aqui. Nomes que o `--com` aceita (e só eles):
#   chatwoot-capi (conversões para a Meta pela WABA do 0153), chatwoot-origem (anúncio de origem do lead), chatwoot-sofia-parou (alerta «Sofia parou»),
#   chatwoot-sofia-retomada (a Sofia retoma quem ficou sem resposta porque ela estava calada por um motivo que já não vale), chatwoot-sofia-modelo (a Sofia escolhe e manda o modelo aprovado quando a janela de 24 h fechou), chatwoot-aviso-agendamento (aviso de agendamento no cartão), chatwoot-demora-equipe (aviso de demora SÓ à equipe, 10 e 30 min; chave própria, nasce desligada), chatwoot-ia, chatwoot-contexto-paciente, chatwoot-enxerga-paciente (a ficha do paciente chega à Sofia; só vale em caixa que a CITA nesta lista, e a chave da unidade nasce desligada), chatwoot-agenda (a agenda da franquia preenche data/hora/situação/categoria da consulta no cartão e move a etapa; 11/12/2026).
#   Cada automação listada só roda se a chave da UNIDADE também está ligada (o `medir` mostra os dois lados).
#   chatwoot-lista-faltam-dados (de manhã, a lista dos pacientes sem os dados da etapa vai ao grupo da clínica; manda WhatsApp: nasce desligada, liga primeiro em «só no papel»).
#   chatwoot-organiza-cartao (a IA preenche cidade, idade, queixa e qualificação em branco lendo a conversa; nasce em «só no papel» na conta própria).
#   chatwoot-trava-etapa (a equipe só muda a etapa com os dados que ela pede: se mudar por fora da tela, o servidor devolve a etapa e deixa uma nota; nasce desligada, liga primeiro em «só no papel»).
#   chatwoot-ja-respondido (a Sofia não pergunta de novo o que o paciente já respondeu: tempo de dor, cidade, rotina; só vale se a lista da caixa a cita E a unidade a liga).
#
# ANTES de aplicar:
#   1) o PR «feat(sofia): número próprio por caixa + contexto por paciente» tem de estar MESCLADO e DEPLOYADO (o deploy roda a migration que cria as 4 colunas
#      da caixa: `prisma migrate deploy`). Antes disso o `aplicar` RECUSA e nada é alterado.
#   2) leia o «medir». O `aplicar` também RECUSA se algum contêiner do agente ainda é a versão sem a lista (um servidor antigo trataria a caixa 10 como caixa normal e
#      ela rodaria tudo); a lista é gravada no mesmo insert da caixa.
#   3) o lead que chega por ANÚNCIO só tem origem/campanha e conversão para a Meta se `chatwoot-origem` e `chatwoot-capi` estiverem na lista (`--com chatwoot-origem --com chatwoot-capi`); o padrão não os liga.
# Repetir é seguro: o `aplicar` recusa se a caixa 10 já está cadastrada; o `desfazer` recusa se não achar o que o `aplicar` deixou.
# Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
SLUG="doutor-hernia-parauapebas"
CAIXA=10
NUMERO_KAPSO="1143581958837087"   # phone_number_id do Kapso do 0153
WABA="3564213513728686"           # a WABA do 0153 (a do 5883 é outra: 2146287749563217)
BOT=1                             # o robô «Sofia» da conta 1 do Chatwoot (o mesmo da caixa 3)
ESPERA_MAX_RELEITURA=240          # a API relê as caixas do banco de 60 em 60 s; o script espera o log do servidor por até isto
MARCA_PAUSA="sofia-0153-joao.sh"  # o «ia_pausada_por» das pausas que ESTE script põe: é por ele que o desfazer reconhece o que é seu
ESTADO_PAUSAS="${ESTADO_PAUSAS:-$HOME/.local/state/sofia-0153/pausas-caixa10.txt}"   # uma linha «conversa=ID em=DATA» por pausa que o script pôs

[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }

# Automações que a lista da caixa consegue ligar (a MESMA lista de AUTOMACOES_POR_CAIXA em backend/src/lib/chatwoot-unidades.ts; um teste confere as duas).
PERMITIDAS=(chatwoot-ia chatwoot-contexto-paciente chatwoot-sofia-parou chatwoot-sofia-retomada chatwoot-sofia-modelo chatwoot-aviso-agendamento chatwoot-capi chatwoot-origem chatwoot-demora-equipe registro-do-contexto chatwoot-enxerga-paciente chatwoot-agenda chatwoot-ja-respondido chatwoot-nome-no-contato chatwoot-trava-etapa chatwoot-lista-faltam-dados chatwoot-organiza-cartao)
LISTA=(chatwoot-ia chatwoot-contexto-paciente)   # o padrão da caixa 10: só a Sofia e o contexto

acrescentar() { # valida o nome contra a lista de permitidas e acrescenta (sem duplicar)
  local n="$1" p ok=0 x
  for p in "${PERMITIDAS[@]}"; do [ "$p" = "$n" ] && ok=1; done
  [ "$ok" = 1 ] || { echo "RECUSO: «$n» não está entre as automações que a caixa aceita: ${PERMITIDAS[*]}"; exit 2; }
  for x in "${LISTA[@]}"; do [ "$x" = "$n" ] && return 0; done
  LISTA+=("$n")
}

ACAO="${1:-}"; shift || true
CONTEXTO=""; CONFIRMO=0; SO_CONFERIR=0
while [ $# -gt 0 ]; do
  a="$1"; shift
  case "$a" in
    --contexto=seco|--contexto=ligado) CONTEXTO="${a#--contexto=}" ;;
    --sem-robo) echo "RECUSO: --sem-robo não existe mais. A Sofia começa a responder quando a caixa $CAIXA entra no banco, com ou sem o robô; cadastrar sem pausar quem já tem gente atendendo a poria no meio do atendimento."; exit 2 ;;
    --confirmo) CONFIRMO=1 ;;
    --so-conferir) SO_CONFERIR=1 ;;
    --com=*) acrescentar "${a#--com=}" ;;
    --com) [ $# -gt 0 ] || { echo "--com pede o nome da automação"; exit 2; }; acrescentar "$1"; shift ;;
    *) echo "opção inválida: $a"; exit 2 ;;
  esac
done
# a lista como jsonb e como linhas de «values» (os nomes já foram validados contra PERMITIDAS: só letras minúsculas, dígitos e hífen)
LISTA_JSON="[$(printf '"%s",' "${LISTA[@]}" | sed 's/,$//')]"
LISTA_VALUES="$(printf "('%s')," "${LISTA[@]}" | sed 's/,$//')"

ssh_vps() { ssh -i "$CHAVE" -o ConnectTimeout=15 -o BatchMode=yes "$VPS" "$1"; }

# SQL no banco do AGENTE. $1 = SQL; $2 = «ro» para transação somente leitura. O SQL vai em base64 (nada é interpretado pelo shell remoto).
sql_agente() {
  local b64 modo=""; b64=$(printf '%s' "$1" | base64 -w0)
  [ "${2:-}" = "ro" ] && modo="-e PGOPTIONS='-c default_transaction_read_only=on'"
  ssh_vps "C=\$(docker ps -qf name=ddagentdb_db | head -1); [ -n \"\$C\" ] || { echo 'ERRO: não achei o contêiner do banco do agente'; exit 1; }; echo $b64 | base64 -d | docker exec -i $modo \$C psql -U agente -d agente_dt -v ON_ERROR_STOP=1 -P pager=off"
}

# SQL no banco do CHATWOOT, SEMPRE somente leitura. $2 = «puro» para sair só com os valores (sem cabeçalho, separados por «|»).
sql_chatwoot() {
  local b64 puro=""; b64=$(printf '%s' "$1" | base64 -w0)
  [ "${2:-}" = "puro" ] && puro="-At"
  ssh_vps "C=\$(docker ps -qf name=chatwoot_postgres | head -1); [ -n \"\$C\" ] || { echo 'ERRO: não achei o contêiner do Chatwoot'; exit 1; }; echo $b64 | base64 -d | docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' \$C sh -c 'psql -U \"\${POSTGRES_USER:-postgres}\" -d \"\${POSTGRES_DB:-postgres}\" -v ON_ERROR_STOP=1 -P pager=off $puro'"
}

# Chama a API do Chatwoot de DENTRO do contêiner do agente (que já tem URL, conta e token no ambiente; o valor nunca é impresso).
# $1 = ler | ligar | tirar. «ler» só faz GET.
bot_chatwoot() {
  local js b64
  js='const e=process.env,u=(e.CHATWOOT_URL||"https://atendimento.doutordigitalconsultoria.com").replace(/\/+$/,""),c=e.CHATWOOT_CONTA_ID,t=e.CHATWOOT_API_TOKEN;
if(!t||!c){console.log("ERRO: o contêiner não tem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID");process.exit(1)}
const url=u+"/api/v1/accounts/"+c+"/inboxes/"+e.CAIXA+"/";
const h={api_access_token:t,"content-type":"application/json"};
(async()=>{
 if(e.ACAO==="ler"){const r=await fetch(url+"agent_bot",{headers:h});const j=await r.json().catch(()=>({}));console.log("http",r.status,"robo_atual",JSON.stringify(j&&j.agent_bot&&j.agent_bot.id!==undefined?j.agent_bot.id:(j&&j.id)||null));return}
 const corpo=e.ACAO==="ligar"?{agent_bot:Number(e.BOT)}:{agent_bot:null};
 const r=await fetch(url+"set_agent_bot",{method:"POST",headers:h,body:JSON.stringify(corpo)});
 console.log("http",r.status);if(!r.ok)process.exit(1)
})().catch(x=>{console.log("ERRO:",String(x));process.exit(1)})'
  b64=$(printf '%s' "$js" | base64 -w0)
  ssh_vps "A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO: não achei o contêiner ddagent_agent'; exit 1; }; docker exec -e ACAO=$1 -e CAIXA=$CAIXA -e BOT=$BOT \$A node -e \"\$(echo $b64 | base64 -d)\""
}

# A lista de números do Kapso do ambiente (KAPSO_PHONE_NUMBER_IDS; são ids de número, não segredos). Vazia = o sistema usa os números configurados nas caixas.
# Preenchida e SEM o número do 0153 = mídia (áudio, foto) e referral do anúncio do 0153 NÃO passam: o `aplicar` recusa nesse caso.
lista_kapso() {
  ssh_vps "A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO'; exit 1; }; docker exec \$A sh -c 'printf %s \"\$KAPSO_PHONE_NUMBER_IDS\"'"
}
numero_na_lista() { # 0 = pode (lista vazia ou contém o número do 0153)
  local l; l=$(lista_kapso) || return 2
  [ "$l" = "ERRO" ] && return 2
  [ -z "${l// /}" ] && return 0
  [[ ",${l// /,}," == *",$NUMERO_KAPSO,"* ]]
}

# O servidor em execução JÁ lê a lista de automações da caixa? Confere TODOS os contêineres do agente (um deploy em andamento deixa o velho de pé por alguns
# minutos). Um servidor antigo trata a caixa com lista como caixa normal: a régua e as rotinas passariam a valer para o 0153. 0 = todos leem.
servidor_le_a_lista() {
  local r
  r=$(ssh_vps "N=0; F=0; for A in \$(docker ps -qf name=ddagent_agent); do N=\$((N+1)); docker exec \$A sh -c 'grep -q automacaoNaCaixa dist/lib/chatwoot-unidades.js && grep -q listasDasCaixas dist/lib/chatwoot-unidades.js && grep -q pausarSemMensagem dist/lib/chatwoot-pausa.js && grep -q snoozed dist/lib/chatwoot-pausa.js' >/dev/null 2>&1 || F=\$((F+1)); done; echo \$N \$F") || return 2
  set -- $r
  [ "${1:-0}" -gt 0 ] && [ "${2:-1}" = 0 ]
}

# O servidor em execução JÁ CARREGOU a caixa $CAIXA com a lista de automações? O servidor loga «caixas com lista de automações carregadas» sempre que o que ele
# tem carregado muda (o que está no banco só vale depois da releitura de 60 s). Confere o ÚLTIMO desses logs de CADA contêiner do agente. 0 = todos carregaram.
servidor_carregou_a_caixa() {
  local esperado r
  esperado="\"$CAIXA\":[$(printf '"%s",' $(printf '%s\n' "${LISTA[@]}" | LC_ALL=C sort) | sed 's/,$//')]"
  r=$(ssh_vps "N=0; F=0; for A in \$(docker ps -qf name=ddagent_agent); do N=\$((N+1)); docker logs \$A 2>&1 | grep 'caixas com lista de automa' | tail -1 | grep -qF '$esperado' || F=\$((F+1)); done; echo \$N \$F") || return 2
  set -- $r
  [ "${1:-0}" -gt 0 ] && [ "${2:-1}" = 0 ]
}

# O inverso: o ÚLTIMO log «caixas com lista de automações carregadas» de CADA contêiner já NÃO traz a caixa $CAIXA (o servidor largou a caixa depois do DELETE). 0 = todos largaram.
servidor_sem_a_caixa() {
  local r
  r=$(ssh_vps "N=0; F=0; for A in \$(docker ps -qf name=ddagent_agent); do N=\$((N+1)); U=\$(docker logs \$A 2>&1 | grep 'caixas com lista de automa' | tail -1); [ -n \"\$U\" ] && ! printf '%s' \"\$U\" | grep -qF '\"$CAIXA\":[' || F=\$((F+1)); done; echo \$N \$F") || return 2
  set -- $r
  [ "${1:-0}" -gt 0 ] && [ "${2:-1}" = 0 ]
}

# Repete «$@» a cada 5 s até dar certo ou passar ESPERA_MAX_RELEITURA (o servidor relê o banco de 60 em 60 s). 0 = deu certo.
esperar_ate() {
  local t=0
  while [ "$t" -lt "$ESPERA_MAX_RELEITURA" ]; do
    "$@" && return 0
    sleep 5; t=$((t + 5))
  done
  "$@"
}

# As conversas ABERTAS, PENDENTES ou ADIADAS da caixa $CAIXA em que gente já respondeu (mensagem pública de saída de uma PESSOA — usuário do Chatwoot que não é o
# robô (id 2) — ou o eco do celular da clínica, que o `chatwoot-pausa` também trata como a equipe respondendo). Só leitura. Saída: «conversa|pessoa|celular|ja_pausada».
# ATENÇÃO: em produção `messages.content_attributes` é `json` e o Chatwoot o grava como TEXTO json (json_typeof = string): sem desembrulhar, `external_echo` dá NULL sempre
# e as conversas respondidas só pelo celular ficam de fora (medido: 49 conversas, não 23).
conversas_com_gente() {
  sql_chatwoot "
select display_id, pessoa, celular, ja_pausada from (
  select c.display_id,
         exists (select 1 from messages m where m.conversation_id = c.id and m.message_type = 1 and m.private = false and m.sender_type = 'User' and m.sender_id <> 2) as pessoa,
         exists (select 1 from messages m where m.conversation_id = c.id and m.message_type = 1 and m.private = false
                   and (case when json_typeof(m.content_attributes) = 'string' then (m.content_attributes #>> '{}')::jsonb else m.content_attributes::jsonb end) ->> 'external_echo' = 'true') as celular,
         exists (select 1 from taggings tg join tags t on t.id = tg.tag_id
                  where tg.taggable_type = 'Conversation' and tg.taggable_id = c.id and tg.context = 'labels' and t.name = 'ia-pausada') as ja_pausada
    from conversations c where c.inbox_id = $CAIXA and c.status in (0, 2, 3)
) x where pessoa or celular order by display_id;" puro
}

resumo_das_conversas_com_gente() { # $1 = a saída de conversas_com_gente
  printf '%s\n' "$1" | awk -F'|' -v cx="$CAIXA" 'NF >= 4 { t++; if ($2 == "t") p++; if ($3 == "t") c++; if ($4 == "t") j++ }
    END { printf "%d conversa(s) aberta(s)/pendente(s)/adiada(s) da caixa %s com resposta de gente (por pessoa no Chatwoot: %d; pelo celular da clínica: %d); já com ia-pausada: %d; A PAUSAR AGORA: %d\n", t, cx, p, c, j, t - j }'
}

# LISTA e PAUSA as conversas com gente atendendo (o passo que roda ANTES do cadastro e de novo DEPOIS dele). $1 = rótulo para o texto. Só etiqueta + atributos, nada de mensagem.
# O que o script pausou vai para o arquivo de estado (gravado ANTES de olhar as falhas). Qualquer falha: exit 1 (nada mais acontece).
pausar_quem_tem_gente() {
  local gente ids saida falhas pausadas c
  echo "-- $1: pausando as conversas com gente atendendo (sem mensagem nenhuma)"
  gente=$(conversas_com_gente) || { echo "RECUSO: não consegui listar as conversas da caixa $CAIXA no Chatwoot."; exit 1; }
  resumo_das_conversas_com_gente "$gente"
  ids=$(printf '%s\n' "$gente" | awk -F'|' 'NF >= 4 { printf "%s%s", (n++ ? "," : ""), $1 }')
  if [ -z "$ids" ]; then echo "   nenhuma conversa para pausar"; return 0; fi
  saida=$(pausa_em_lote pausar "$ids") || { echo "$saida"; echo "RECUSO: a pausa falhou."; exit 1; }
  printf '%s\n' "$saida" | awk '$1 == "RESULTADO" { c[$3]++ } END { for (k in c) printf "   %s: %d\n", k, c[k] }'
  printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && $3 == "ignorada" { print "   ATENÇÃO: a conversa " $2 " não foi pausada (já não está aberta/pendente/adiada: resolvida entre a listagem e a pausa?)" }'
  # o estado é gravado ANTES de olhar as falhas: o que o script já pausou (agora, ou numa rodada anterior que caiu no meio) tem de estar no arquivo, senão o desfazer não o acha
  pausadas=$(printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && ($3 == "pausou" || $3 == "ja-pausada-nossa") { print $2 }')
  if [ -n "$pausadas" ]; then
    umask 077
    mkdir -p "$(dirname "$ESTADO_PAUSAS")"
    while read -r c; do
      [ -n "$c" ] || continue
      grep -q "^conversa=$c " "$ESTADO_PAUSAS" 2>/dev/null || echo "conversa=$c em=$(date -u +%FT%TZ)" >> "$ESTADO_PAUSAS"
    done <<< "$pausadas"
    echo "   estado guardado em $ESTADO_PAUSAS (o desfazer tira SÓ estas pausas)"
  fi
  falhas=$(printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && $3 == "falhou"' | wc -l)
  if [ "$falhas" != "0" ]; then printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && $3 == "falhou"'; echo "RECUSO: $falhas conversa(s) não puderam ser pausadas. Rode de novo (as já pausadas são puladas)."; exit 1; fi
}

# Põe `ia-pausada` (etiqueta + ia_pausada_por + ia_pausada_em, o MESMO formato do `chatwoot-pausa`) nas conversas dadas, SEM nota, sem atribuição e sem mensagem
# nenhuma (só etiqueta e atributos). Roda DENTRO do contêiner do agente, com o código do próprio servidor. $1 = pausar | simular (só lê) | despausar; $2 = ids separados por vírgula.
# Saída: uma linha «RESULTADO <conversa> <resultado>» por conversa.
pausa_em_lote() {
  local js b64
  js='const base="/repo/backend/dist";
const { criarContextoChatwoot, contaChatwootDoAmbiente } = await import(base + "/mcp-remoto/chatwoot.js");
const P = await import(base + "/lib/chatwoot-pausa.js");
const porta = P.portaDaPausaDoChatwoot(criarContextoChatwoot(contaChatwootDoAmbiente(process.env)));
const ids = (process.env.CONVERSAS || "").split(",").filter(Boolean).map(Number);
const por = process.env.POR;
const fazer = process.env.ACAO === "despausar" ? (id) => P.despausarSemMensagem(id, por, porta) : (id) => P.pausarSemMensagem(id, por, porta, { simular: process.env.ACAO === "simular" });
for (const x of await P.emLote(ids, fazer)) console.log("RESULTADO", x.conversa, x.resultado, x.erro || "");'
  b64=$(printf '%s' "$js" | base64 -w0)
  ssh_vps "A=\$(docker ps --filter 'name=ddagent_agent' --format '{{.CreatedAt}}|{{.ID}}' | sort -r | head -1 | cut -d'|' -f2); [ -n \"\$A\" ] || { echo 'ERRO: não achei o contêiner ddagent_agent'; exit 1; }; docker exec -e ACAO=$1 -e CONVERSAS=$2 -e POR=$MARCA_PAUSA \$A node --input-type=module -e \"\$(echo $b64 | base64 -d)\""
}

SQL_UNIDADE="(select id from units where slug = '$SLUG')"

medir() {
  echo "== 1) Banco do agente: a configuração do CRM de Parauapebas (só leitura) =="
  sql_agente "
select 'migration das 4 colunas por caixa rodou?' as item,
       case when (select count(*) from information_schema.columns where table_name = 'unit_chatwoot_caixa' and column_name in ('kapso_phone_number_id','waba_id','prefixo_modelos','automacoes')) = 4 then 'SIM' else 'NAO (o aplicar vai recusar: falta o deploy do PR)' end as valor;
select 'número e WABA da UNIDADE (a caixa 3)' as item, kapso_phone_number_id, waba_id, prefixo_modelos from unit_chatwoot where unit_id = $SQL_UNIDADE;
select 'caixas cadastradas' as item, to_jsonb(c) - 'unit_id' as linha from unit_chatwoot_caixa c where c.unit_id = $SQL_UNIDADE order by c.caixa_id;
select 'chave do contexto por paciente' as item, coalesce((select estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente'), '(sem linha = desligada)') as estado;
select 'automações chatwoot-* LIGADAS em Parauapebas (valeriam para a caixa 10 SE ela fosse cadastrada sem lista, como as caixas 2 e 3; desde 15/12/2026 isso vale também para chatwoot-enxerga-paciente: caixa sem lista recebe, caixa com lista só se a citar)' as item, count(*) as qtd
  from unit_automacoes where unit_id = $SQL_UNIDADE and automacao like 'chatwoot-%' and estado = 'ligado';
select automacao, estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao like 'chatwoot-%' and estado <> 'desligado' order by 1;
" ro
  echo
  echo "== 1b) QUAIS AUTOMAÇÕES RODARIAM NA CAIXA $CAIXA =="
  echo "-- ANTES (hoje): a caixa $CAIXA está cadastrada no servidor?"
  sql_agente "select case when exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA) then 'cadastrada: confira a linha acima' else 'NAO cadastrada: nenhuma automação do servidor enxerga a caixa $CAIXA (nem a Sofia): 0 rodando' end as hoje;" ro
  echo "-- DEPOIS do aplicar (lista gravada na caixa: $LISTA_JSON; chave do contexto: ${CONTEXTO:-como está hoje}):"
  sql_agente "
with lista(id) as (values $LISTA_VALUES)
select l.id as automacao,
       coalesce(case when l.id = 'chatwoot-contexto-paciente' and '$CONTEXTO' <> '' then '$CONTEXTO' end, a.estado, 'desligado') as chave_da_unidade,
       case coalesce(case when l.id = 'chatwoot-contexto-paciente' and '$CONTEXTO' <> '' then '$CONTEXTO' end, a.estado, 'desligado')
            when 'ligado' then 'RODA na caixa $CAIXA'
            when 'seco' then 'roda em SECO (calcula e registra; nada é enviado)'
            else 'na lista, mas a chave da unidade está DESLIGADA: não roda' end as na_caixa_$CAIXA
  from lista l left join unit_automacoes a on a.unit_id = $SQL_UNIDADE and a.automacao = l.id order by l.id;
select 'todas as outras automações chatwoot-* ligadas na unidade (' || count(*) || ') NAO rodam na caixa $CAIXA: ficam fora da lista' as fora_da_lista
  from unit_automacoes a where a.unit_id = $SQL_UNIDADE and a.automacao like 'chatwoot-%' and a.estado = 'ligado' and a.automacao not in (select id from (values $LISTA_VALUES) v(id));
" ro
  echo
  echo "== 2) Chatwoot: a caixa $CAIXA e a caixa 3 (só leitura) =="
  sql_chatwoot "
select i.id as caixa, i.name, w.phone_number as numero_da_caixa from inboxes i join channel_whatsapp w on w.id = i.channel_id and i.channel_type = 'Channel::Whatsapp' where i.id in (3, $CAIXA) order by 1;
select a.inbox_id as caixa, a.agent_bot_id as robo, a.status from agent_bot_inboxes a where a.inbox_id in (3, $CAIXA) order by 1;
select i.id as caixa,
       count(*) filter (where t->>'status' = 'APPROVED' and lower(t->>'language') = 'pt_br') as modelos_aprovados_pt_br,
       count(*) filter (where t->>'status' = 'APPROVED' and lower(t->>'language') = 'pt_br' and t->>'name' like 'parau\_%') as comecam_com_parau
from inboxes i join channel_whatsapp w on w.id = i.channel_id and i.channel_type = 'Channel::Whatsapp'
cross join lateral jsonb_array_elements(case when jsonb_typeof(w.message_templates::jsonb) = 'array' then w.message_templates::jsonb else '[]'::jsonb end) t
where i.id in (3, $CAIXA) group by i.id order by 1;
select inbox_id as caixa, status, count(*) as conversas from conversations where inbox_id = $CAIXA group by 1, 2 order by 2;
"
  echo
  echo "== 3) O robô Sofia nesta caixa (API, só GET) =="
  bot_chatwoot ler || true
  echo
  echo "== 4) KAPSO_PHONE_NUMBER_IDS no contêiner (mídia e referral do 0153 dependem dela) =="
  if numero_na_lista; then echo "OK: a lista está vazia (vale o das caixas) ou já contém o número do 0153 (preenchida COM o número, ela manda e a caixa 10 segue lendo mídia e referral por ele)."; else echo "ATENÇÃO: a lista está preenchida e NÃO tem $NUMERO_KAPSO — o aplicar recusa até alguém pôr o número na variável do serviço."; fi
  echo
  echo "== 4b) Conversas da caixa $CAIXA com gente atendendo (o aplicar as PAUSA antes de ligar a Sofia; só leitura aqui) =="
  resumo_das_conversas_com_gente "$(conversas_com_gente)"
  echo
  echo "== 5) O servidor em execução já lê a lista de automações por caixa? =="
  if servidor_le_a_lista; then echo "OK: todos os contêineres do agente têm a versão que lê a lista."; else echo "NAO: algum contêiner do agente ainda é a versão SEM a lista (deploy do PR pendente ou em andamento): o aplicar recusa."; fi
  cat <<EOF

== O que o «aplicar» faria (nada disto foi feito agora), NESTA ORDEM ==
  1. PAUSA (etiqueta ia-pausada + atributos, sem mensagem nenhuma) as conversas abertas/pendentes/adiadas da caixa $CAIXA em que gente já respondeu (quantas: ver «4b»),
     e guarda quais no arquivo de estado. É ANTES do cadastro porque a Sofia passa a responder quando a linha da caixa entra no banco e o servidor a relê, não quando o robô liga;
  2. grava a caixa $CAIXA em unit_chatwoot_caixa: tipo cloud, número $NUMERO_KAPSO, WABA $WABA, sem prefixo próprio (vale o parau_ da unidade),
     e a lista de automações $LISTA_JSON (SÓ elas rodam nessa caixa; régua, rotinas, alertas, vigia, demora, tarefas, disparos e agenda ficam de fora);
     (backup das linhas de antes em tabelas backup_*_20261208; uma linha no histórico da unidade);
  3. espera (até ${ESPERA_MAX_RELEITURA} s) o log do servidor mostrar a caixa $CAIXA carregada com a lista (senão aborta);
  4. PAUSA DE NOVO quem foi atendido por gente no meio;
  5. liga o robô $BOT (Sofia) na caixa $CAIXA: só a parte visual;
  • com --contexto=seco|ligado, grava também a chave chatwoot-contexto-paciente (sem a opção, ela fica como está: DESLIGADA, e o contexto não roda);
  • com --com <nome>, acrescenta uma automação à lista (confira a tabela «DEPOIS» acima);
  • NÃO manda mensagem a ninguém.
EOF
}

aplicar() {
  local sql contexto_sql="" pre
  if [ -n "$CONTEXTO" ]; then
    contexto_sql="
update unit_automacoes set estado = '$CONTEXTO', atualizado_por = 'ops sofia-0153-joao.sh', atualizado_em = now()
  where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente';
insert into unit_automacoes (id, unit_id, automacao, estado, atualizado_por, criado_em, atualizado_em)
  select 'c' || substr(md5(random()::text || clock_timestamp()::text), 1, 24), $SQL_UNIDADE, 'chatwoot-contexto-paciente', '$CONTEXTO', 'ops sofia-0153-joao.sh', now(), now()
  where not exists (select 1 from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente');"
  fi
  pre="-- 1) Pré-condições. Qualquer falha dá RAISE e NADA é alterado.
do \$\$
begin
  if (select count(*) from information_schema.columns where table_name = 'unit_chatwoot_caixa' and column_name in ('kapso_phone_number_id','waba_id','prefixo_modelos','automacoes')) <> 4 then
    raise exception 'as 4 colunas por caixa (número, WABA, prefixo e lista de automações) não existem: o deploy do PR (que roda a migration) ainda não aconteceu; nada foi alterado';
  end if;
  if $SQL_UNIDADE is null then raise exception 'unidade $SLUG não encontrada'; end if;
  if not exists (select 1 from unit_chatwoot where unit_id = $SQL_UNIDADE) then raise exception 'Parauapebas não tem linha em unit_chatwoot'; end if;
  if exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA) then raise exception 'a caixa $CAIXA já está cadastrada: confira à mão (nada foi alterado)'; end if;
  if exists (select 1 from information_schema.tables where table_name in ('backup_caixa_0153_20261208', 'backup_contexto_0153_20261208')) then raise exception 'já existe backup deste aplicar (backup_*_0153_20261208): alguém já rodou; confira antes'; end if;
end \$\$;
"
  sql="
begin;

$pre

-- 2) Backup do que existe hoje (falha se a tabela já existe: não sobrescreve backup antigo).
create table backup_caixa_0153_20261208 as select c.*, now() as salvo_em from unit_chatwoot_caixa c where c.unit_id = $SQL_UNIDADE;
create table backup_contexto_0153_20261208 as select a.*, now() as salvo_em from unit_automacoes a where a.unit_id = $SQL_UNIDADE and a.automacao = 'chatwoot-contexto-paciente';

-- 3) A caixa 10 como WhatsApp oficial (cloud) de Parauapebas, com o número e a WABA PRÓPRIOS do 0153.
-- A LISTA de automações da caixa vai gravada JUNTO: sem ela a caixa rodaria tudo o que a unidade tem ligado (régua, rotinas, alertas...).
insert into unit_chatwoot_caixa (caixa_id, unit_id, tipo, kapso_phone_number_id, waba_id, automacoes)
values ($CAIXA, $SQL_UNIDADE, 'cloud', '$NUMERO_KAPSO', '$WABA', '$LISTA_JSON'::jsonb);
$contexto_sql

-- 4) Uma linha no histórico da unidade.
insert into unit_change_log (id, unit_id, category, summary, details, author, created_at)
values (gen_random_uuid()::text, $SQL_UNIDADE, 'config',
  'Caixa $CAIXA (WhatsApp anúncios, 94 8442-0153) cadastrada com número e WABA próprios: a Sofia passa a atender por ela; só as automações da lista rodam nela',
  'Lista de automações da caixa: $LISTA_JSON. Backup do antes: backup_caixa_0153_20261208 e backup_contexto_0153_20261208. Desfazer: bash ops/sofia-0153-joao.sh desfazer --confirmo. Chave do contexto por paciente: ${CONTEXTO:-como estava}.',
  'claude (pedido do João, 08/12/2026)', now());

-- 5) Prova.
select caixa_id, tipo, kapso_phone_number_id, waba_id, prefixo_modelos, automacoes from unit_chatwoot_caixa where unit_id = $SQL_UNIDADE order by caixa_id;
select automacao, estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente';

commit;
"
  if [ "$SO_CONFERIR" = 1 ]; then
    echo "== aplicar --so-conferir: SÓ as pré-condições, em transação SOMENTE LEITURA (nada é gravado) =="
    ERRO_TMP=$(mktemp)
    if sql_agente "begin; $pre commit;" ro >/dev/null 2>"$ERRO_TMP"; then echo "PRÉ-CONDIÇÕES DO BANCO: OK (a migration rodou, a caixa $CAIXA ainda não existe, não há backup antigo)"; else echo "PRÉ-CONDIÇÕES DO BANCO: FALHOU — $(grep -m1 'ERROR' "$ERRO_TMP" | sed 's/^ERROR: *//')"; fi
    rm -f "$ERRO_TMP"
    if numero_na_lista; then echo "LISTA DO KAPSO: OK"; else echo "LISTA DO KAPSO: FALHOU — KAPSO_PHONE_NUMBER_IDS não tem o número do 0153"; fi
    if servidor_le_a_lista; then echo "SERVIDOR LÊ A LISTA POR CAIXA: OK"; else echo "SERVIDOR LÊ A LISTA POR CAIXA: FALHOU — algum contêiner ainda é a versão antiga (o aplicar recusa)"; fi
    echo "LISTA QUE SERIA GRAVADA NA CAIXA $CAIXA: $LISTA_JSON (só estas rodam nela)"
    local gente ids
    gente=$(conversas_com_gente)
    echo "PAUSA ANTES DO CADASTRO (nada é gravado agora): $(resumo_das_conversas_com_gente "$gente")"
    ids=$(printf '%s\n' "$gente" | awk -F'|' 'NF >= 4 { printf "%s%s", (n++ ? "," : ""), $1 }')
    if [ -n "$ids" ] && servidor_le_a_lista; then
      echo "SIMULAÇÃO PELA API DO CHATWOOT (só GET): $(pausa_em_lote simular "$ids" | awk '$1 == "RESULTADO" { c[$3]++ } END { for (k in c) printf "%s=%d ", k, c[k] }')"
    fi
    return 0
  fi
  numero_na_lista || { echo "RECUSO: KAPSO_PHONE_NUMBER_IDS está preenchida no contêiner e NÃO tem $NUMERO_KAPSO: a mídia (áudio, foto) do 0153 não passaria. Ponha o número na variável do serviço e rode de novo."; exit 1; }
  servidor_le_a_lista || { echo "RECUSO: nem todo contêiner do agente em execução tem a versão que lê a lista de automações da caixa (deploy do PR pendente ou em andamento). Com um servidor antigo a caixa $CAIXA rodaria TODAS as automações de Parauapebas. Espere o deploy terminar e rode de novo."; exit 1; }
  # as pré-condições do BANCO antes de gravar qualquer coisa (inclusive pausa): migration rodou, caixa não existe, sem backup antigo
  ERRO_TMP=$(mktemp)
  if ! sql_agente "begin; $pre commit;" ro >/dev/null 2>"$ERRO_TMP"; then
    echo "RECUSO: $(grep -m1 'ERROR' "$ERRO_TMP" | sed 's/^ERROR: *//'). Nada foi alterado (nem pausa)."; rm -f "$ERRO_TMP"; exit 1
  fi
  rm -f "$ERRO_TMP"
  # (a) PAUSAR antes de a caixa existir para o servidor: ela só passa a responder quando a linha entra no banco e é relida, e quem já tem gente atendendo não pode ser pego no meio
  echo "== aplicar 1/5: pausando quem já tem gente atendendo, ANTES do cadastro =="
  pausar_quem_tem_gente "antes do cadastro"
  # (b) o cadastro
  echo "== aplicar 2/5: cadastrando a caixa $CAIXA só com: ${LISTA[*]} =="
  sql_agente "$sql" || { echo "RECUSO: o cadastro FALHOU (nada foi gravado no banco: é uma transação). As conversas pausadas no passo 1 CONTINUAM pausadas (estado em $ESTADO_PAUSAS). Corrija o motivo acima e rode «aplicar» de novo (as já pausadas são puladas); se desistir, «bash ops/sofia-0153-joao.sh soltar-pausas --confirmo»."; exit 1; }
  # (c)(d)(e) esperar o servidor, pausar de novo (quem foi atendido no meio) e o robô
  robo
}

robo() {
  echo "== robô Sofia ($BOT) na caixa $CAIXA =="
  local n
  n=$(sql_agente "select count(*) from unit_chatwoot_caixa where caixa_id = $CAIXA and unit_id = $SQL_UNIDADE;" ro | sed -n '3p' | tr -d ' ')
  [ "$n" = "1" ] || { echo "RECUSO: a caixa $CAIXA não está cadastrada em Parauapebas (rode «aplicar»)."; exit 1; }
  # a lista que o servidor deve ter carregado é a que ESTÁ NO BANCO (o `robo` sozinho não sabe os --com do aplicar)
  local real
  real=$(sql_agente "select coalesce(string_agg(x, ' ' order by x), '') from unit_chatwoot_caixa c, jsonb_array_elements_text(coalesce(c.automacoes, '[]'::jsonb)) x where c.caixa_id = $CAIXA;" ro | sed -n '3p' | sed 's/^ *//; s/ *$//')
  [ -n "$real" ] || { echo "RECUSO: a caixa $CAIXA está cadastrada SEM lista de automações (ou a coluna não existe): uma caixa sem lista roda TUDO. Confira à mão; o robô NÃO foi ligado."; exit 1; }
  read -ra LISTA <<< "$real"
  LISTA_JSON="[$(printf '"%s",' "${LISTA[@]}" | sed 's/,$//')]"
  # (c) o servidor precisa JÁ TER CARREGADO a caixa com a lista (releitura de 60 s): é a partir daí que a Sofia responde nela
  echo "== 3/5: esperando o servidor carregar a caixa $CAIXA com a lista (relê o banco de 60 em 60 s; até ${ESPERA_MAX_RELEITURA} s) =="
  esperar_ate servidor_carregou_a_caixa || { echo "RECUSO: o servidor ainda NÃO carregou a caixa $CAIXA com a lista ${LISTA_JSON} (o ÚLTIMO log «caixas com lista de automações carregadas» de algum contêiner não mostra \"$CAIXA\" com essa lista: ou a releitura ainda não passou, ou o banco não está como o aplicar deixou). A caixa está cadastrada e as conversas com gente já foram pausadas; rode «bash ops/sofia-0153-joao.sh robo» de novo; o robô NÃO foi ligado."; exit 1; }
  echo "   o servidor já tem a caixa $CAIXA com a lista ${LISTA_JSON}"
  # (d) PAUSAR DE NOVO: quem foi atendido por gente entre a primeira pausa e agora (a pausa automática do servidor só vale depois que ele carregou a caixa)
  echo "== 4/5: pausando de novo quem foi atendido no meio =="
  pausar_quem_tem_gente "depois da releitura"
  # (e) o robô é só a parte visual (a Sofia já responde pela caixa cadastrada)
  echo "== 5/5: robô =="
  echo "antes:"; bot_chatwoot ler
  bot_chatwoot ligar
  echo "depois:"; bot_chatwoot ler
  echo "Prova que falta (depois): a 1ª mensagem real no 0153 respondida pela Sofia — veja a conversa no CRM; este script não manda mensagem."
}

# Tira as pausas que ESTE script pôs (e só elas): as do arquivo de estado que ainda carregam a marca do script; sem o arquivo, acha pela marca no Chatwoot.
# Só depois que o servidor largou a caixa (ou se ela nunca foi cadastrada): quem chama garante.
soltar_pausas_do_script() {
  echo "== tirando as pausas que o script pôs (só as do arquivo de estado) =="
  local ids saida falhas
  ids=""
  if [ -s "$ESTADO_PAUSAS" ]; then
    ids=$(sed -n 's/^conversa=\([0-9]*\) .*/\1/p' "$ESTADO_PAUSAS" | sort -un | paste -sd, -)
  else
    # sem o arquivo (outro computador, outro $HOME): as pausas do script se reconhecem pela MARCA no atributo; só leitura para achar, e o código só desfaz a que tem a marca
    echo "   sem arquivo de estado ($ESTADO_PAUSAS): procurando no Chatwoot as conversas com ia_pausada_por = $MARCA_PAUSA"
    ids=$(sql_chatwoot "select display_id from conversations where inbox_id = $CAIXA and status in (0, 2, 3) and custom_attributes ->> 'ia_pausada_por' = '$MARCA_PAUSA' order by 1;" puro | paste -sd, -)
  fi
  if [ -n "$ids" ]; then
    saida=$(pausa_em_lote despausar "$ids") || { echo "$saida"; echo "RECUSO: não consegui tirar as pausas; o arquivo de estado foi mantido. Rode o desfazer de novo."; exit 1; }
    printf '%s\n' "$saida" | awk '$1 == "RESULTADO" { c[$3]++ } END { for (k in c) printf "   %s: %d\n", k, c[k] }'
    falhas=$(printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && $3 == "falhou"' | wc -l)
    if [ "$falhas" != "0" ]; then printf '%s\n' "$saida" | awk '$1 == "RESULTADO" && $3 == "falhou"'; echo "RECUSO: $falhas pausa(s) não puderam ser tiradas; o arquivo de estado foi mantido. Rode o desfazer de novo."; exit 1; fi
    if [ -s "$ESTADO_PAUSAS" ]; then mv "$ESTADO_PAUSAS" "$ESTADO_PAUSAS.desfeito-$(date -u +%Y%m%dT%H%M%SZ)"; echo "   (o arquivo de estado foi renomeado, não apagado)"; fi   # guardado, não apagado
  else
    echo "   nenhuma pausa do script para tirar"
  fi
}

# Solta as pausas do script quando o aplicar parou ANTES de cadastrar a caixa (a Sofia nunca respondeu nelas): recusa se a caixa $CAIXA existe no banco.
soltar_pausas_sem_caixa() {
  [ "$CONFIRMO" = 1 ] || { echo "RECUSO: soltar as pausas devolve a Sofia a conversas que gente já atendeu (se a caixa existir). Rode com --confirmo."; exit 1; }
  local n
  n=$(sql_agente "select count(*) from unit_chatwoot_caixa where caixa_id = $CAIXA;" ro | sed -n '3p' | tr -d ' ')
  [ "$n" = "0" ] || { echo "RECUSO: a caixa $CAIXA está cadastrada: use o «desfazer» (ele descadastra, espera o servidor largar a caixa e só então solta as pausas)."; exit 1; }
  soltar_pausas_do_script
}

desfazer() {
  [ "$CONFIRMO" = 1 ] || { echo "RECUSO: o desfazer descadastra a caixa $CAIXA. Rode com --confirmo depois de ler o «medir»."; exit 1; }
  local conferir situacao
  conferir="
do \$\$
begin
  if not exists (select 1 from information_schema.tables where table_name = 'backup_caixa_0153_20261208') then raise exception 'não achei o backup do aplicar: nada foi alterado'; end if;
  if not exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA and kapso_phone_number_id = '$NUMERO_KAPSO' and waba_id = '$WABA') then
    raise exception 'a caixa $CAIXA não está como o aplicar a deixou (número/WABA diferentes): confira à mão; nada foi alterado';
  end if;
end \$\$;"
  # 1) O BANCO PRIMEIRO, em transação somente leitura. Três situações: a caixa está como o aplicar deixou (caminho normal); já foi descadastrada por um desfazer que parou
  #    no meio (retoma do passo 4); ou está diferente (para AQUI, sem tirar o robô de ninguém).
  echo "== desfazer 1/5: conferindo o banco (somente leitura) =="
  situacao=$(sql_agente "select case when exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA and kapso_phone_number_id = '$NUMERO_KAPSO' and waba_id = '$WABA') then 'como-o-aplicar-deixou'
       when not exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA) and exists (select 1 from information_schema.tables where table_name = 'backup_caixa_0153_20261208') then 'ja-descadastrada'
       else 'diferente' end as situacao;" ro | sed -n '3p' | tr -d ' ')
  case "$situacao" in
    como-o-aplicar-deixou) ERRO_TMP=$(mktemp)
      if ! sql_agente "begin; $conferir commit;" ro >/dev/null 2>"$ERRO_TMP"; then
        echo "RECUSO: $(grep -m1 'ERROR' "$ERRO_TMP" | sed 's/^ERROR: *//'). Nada foi alterado (o robô continua ligado)."; rm -f "$ERRO_TMP"; exit 1
      fi
      rm -f "$ERRO_TMP"; echo "   ok: a caixa $CAIXA está como o aplicar a deixou" ;;
    ja-descadastrada) echo "   a caixa $CAIXA já foi descadastrada (um desfazer anterior parou depois do passo 3): retomando do passo 4" ;;
    *) echo "RECUSO: a caixa $CAIXA não está como o aplicar a deixou (ou não há backup): confira à mão. Nada foi alterado (o robô continua ligado)."; exit 1 ;;
  esac
  # 2) o robô (a parte visual: pode sair antes)
  echo "== desfazer 2/5: tirando o robô Sofia da caixa $CAIXA =="
  bot_chatwoot tirar
  # 3) DESCADASTRAR a caixa PRIMEIRO: a Sofia responde pela linha da caixa; as pausas só podem sair depois que o servidor largar a caixa
  if [ "$situacao" = "como-o-aplicar-deixou" ]; then
    echo "== desfazer 3/5: descadastrando a caixa $CAIXA e devolvendo a chave do contexto =="
    sql_agente "
begin;
$conferir
delete from unit_chatwoot_caixa where caixa_id = $CAIXA and kapso_phone_number_id = '$NUMERO_KAPSO' and waba_id = '$WABA';
-- a chave do contexto volta ao que era: com linha no backup, o estado de antes; sem linha, a que o aplicar criou sai
update unit_automacoes a set estado = b.estado, atualizado_por = 'ops sofia-0153-joao.sh desfazer', atualizado_em = now()
  from backup_contexto_0153_20261208 b where a.unit_id = b.unit_id and a.automacao = b.automacao;
delete from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente' and atualizado_por = 'ops sofia-0153-joao.sh'
  and not exists (select 1 from backup_contexto_0153_20261208);
insert into unit_change_log (id, unit_id, category, summary, details, author, created_at)
values (gen_random_uuid()::text, $SQL_UNIDADE, 'config', 'Caixa $CAIXA (0153) descadastrada: volta ao que era antes do aplicar', 'Backups mantidos: backup_caixa_0153_20261208 e backup_contexto_0153_20261208 (nada foi apagado deles).', 'claude (desfazer pedido pelo João)', now());
select caixa_id, tipo from unit_chatwoot_caixa where unit_id = $SQL_UNIDADE order by caixa_id;
commit;
"
  else
    echo "== desfazer 3/5: (a caixa já estava descadastrada) =="
  fi
  # 4) esperar o servidor LARGAR a caixa (o log «caixas com lista» sem a $CAIXA): enquanto ele a tem, a Sofia responde por ela e as pausas precisam continuar
  echo "== desfazer 4/5: esperando o servidor largar a caixa $CAIXA (relê o banco de 60 em 60 s; até ${ESPERA_MAX_RELEITURA} s) =="
  esperar_ate servidor_sem_a_caixa || { echo "RECUSO: o servidor ainda mostra a caixa $CAIXA carregada. A caixa JÁ foi descadastrada, o robô já saiu e as PAUSAS FORAM MANTIDAS (soltá-las agora deixaria a Sofia responder no meio de atendimento humano). Rode o desfazer de novo em 2 minutos: ele retoma daqui."; exit 1; }
  echo "   o servidor já largou a caixa $CAIXA"
  # 5) agora sim as pausas que ESTE script pôs (e só elas): as do arquivo de estado que ainda carregam a marca do script
  echo "== desfazer 5/5 =="
  soltar_pausas_do_script
  echo "== feito. As tabelas backup_*_0153_20261208 ficam (não apago nada sem você pedir). =="
}

case "$ACAO" in
  medir) medir ;;
  aplicar) aplicar ;;
  robo) robo ;;
  desfazer) desfazer ;;
  soltar-pausas) soltar_pausas_sem_caixa ;;
  *) echo "uso: bash ops/sofia-0153-joao.sh medir | aplicar [--contexto=seco|ligado] [--com <automação>] [--so-conferir] | robo | desfazer --confirmo | soltar-pausas --confirmo"; exit 2 ;;
esac
