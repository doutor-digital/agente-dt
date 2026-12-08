#!/usr/bin/env bash
# Põe a SOFIA para atender o número novo do Doutor Digital Atende (o 0153 — caixa 10 «WhatsApp anúncios · 94 8442-0153», conta 1 do CRM, Parauapebas).
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). Não imprime telefone de paciente, nome nem segredo.
#
#   bash ops/sofia-0153-joao.sh medir                      # 1º: SÓ LEITURA — o que existe hoje e o que o «aplicar» mudaria
#   bash ops/sofia-0153-joao.sh aplicar --aceito-automacoes  # cadastra a caixa 10 (número + WABA do 0153), espera a releitura e liga a Sofia (agent_bot 1)
#   bash ops/sofia-0153-joao.sh aplicar --contexto=seco    # idem + liga em SECO a chave «contexto por paciente» (chatwoot-contexto-paciente)
#   bash ops/sofia-0153-joao.sh aplicar --contexto=ligado  # idem, mas ligada de verdade (a Sofia passa a receber o contexto)
#   bash ops/sofia-0153-joao.sh aplicar --so-conferir      # roda as pré-condições do aplicar em transação SOMENTE LEITURA (não grava nada)
#   bash ops/sofia-0153-joao.sh aplicar --sem-robo         # só cadastra a caixa (a Sofia NÃO é ligada; liga depois com «robo»)
#   bash ops/sofia-0153-joao.sh robo                       # só liga a Sofia na caixa 10 (se a caixa já foi cadastrada)
#   bash ops/sofia-0153-joao.sh desfazer --confirmo        # tira a Sofia da caixa 10, descadastra a caixa e devolve a chave do contexto ao que era
#
# ANTES de aplicar:
#   1) o PR «feat(sofia): número próprio por caixa + contexto por paciente» tem de estar MESCLADO e DEPLOYADO (o deploy roda a migration que cria as 3 colunas
#      da caixa: `prisma migrate deploy`). Antes disso o `aplicar` RECUSA e nada é alterado.
#   2) leia o «medir»: cadastrar a caixa 10 NÃO liga só a Sofia. Toda automação de Parauapebas que está «ligado» (régua, rotinas de ex-lead / esquecidos /
#      aniversário, demora, alerta, tarefas, CAPI…) passa a valer também para a caixa 10. Hoje a régua nem tem modelo com o nome exato na caixa 10
#      (nesse caso ela PULA e deixa uma nota, nunca manda por outro número), mas as rotinas de texto livre dentro da janela de 24 h passam a falar por lá.
#      Por isso o `aplicar` EXIGE `--aceito-automacoes` (quem roda confirma que leu o `medir` e aceita isso). Se não quiser, não aplique: avise o João.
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
ESPERA_RELEITURA=80               # a API relê as caixas do banco de 60 em 60 s

[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }

ACAO="${1:-}"; shift || true
CONTEXTO=""; SEM_ROBO=0; CONFIRMO=0; SO_CONFERIR=0; ACEITO_AUTOMACOES=0
for a in "$@"; do
  case "$a" in
    --contexto=seco|--contexto=ligado) CONTEXTO="${a#--contexto=}" ;;
    --sem-robo) SEM_ROBO=1 ;;
    --confirmo) CONFIRMO=1 ;;
    --so-conferir) SO_CONFERIR=1 ;;
    --aceito-automacoes) ACEITO_AUTOMACOES=1 ;;
    *) echo "opção inválida: $a"; exit 2 ;;
  esac
done

ssh_vps() { ssh -i "$CHAVE" -o ConnectTimeout=15 -o BatchMode=yes "$VPS" "$1"; }

# SQL no banco do AGENTE. $1 = SQL; $2 = «ro» para transação somente leitura. O SQL vai em base64 (nada é interpretado pelo shell remoto).
sql_agente() {
  local b64 modo=""; b64=$(printf '%s' "$1" | base64 -w0)
  [ "${2:-}" = "ro" ] && modo="-e PGOPTIONS='-c default_transaction_read_only=on'"
  ssh_vps "C=\$(docker ps -qf name=ddagentdb_db | head -1); [ -n \"\$C\" ] || { echo 'ERRO: não achei o contêiner do banco do agente'; exit 1; }; echo $b64 | base64 -d | docker exec -i $modo \$C psql -U agente -d agente_dt -v ON_ERROR_STOP=1 -P pager=off"
}

# SQL no banco do CHATWOOT, SEMPRE somente leitura.
sql_chatwoot() {
  local b64; b64=$(printf '%s' "$1" | base64 -w0)
  ssh_vps "C=\$(docker ps -qf name=chatwoot_postgres | head -1); [ -n \"\$C\" ] || { echo 'ERRO: não achei o contêiner do Chatwoot'; exit 1; }; echo $b64 | base64 -d | docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' \$C sh -c 'psql -U \"\${POSTGRES_USER:-postgres}\" -d \"\${POSTGRES_DB:-postgres}\" -v ON_ERROR_STOP=1 -P pager=off'"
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

SQL_UNIDADE="(select id from units where slug = '$SLUG')"

medir() {
  echo "== 1) Banco do agente: a configuração do CRM de Parauapebas (só leitura) =="
  sql_agente "
select 'migration das 3 colunas por caixa rodou?' as item,
       case when (select count(*) from information_schema.columns where table_name = 'unit_chatwoot_caixa' and column_name in ('kapso_phone_number_id','waba_id','prefixo_modelos')) = 3 then 'SIM' else 'NAO (o aplicar vai recusar: falta o deploy do PR)' end as valor;
select 'número e WABA da UNIDADE (a caixa 3)' as item, kapso_phone_number_id, waba_id, prefixo_modelos from unit_chatwoot where unit_id = $SQL_UNIDADE;
select 'caixas cadastradas' as item, to_jsonb(c) - 'unit_id' as linha from unit_chatwoot_caixa c where c.unit_id = $SQL_UNIDADE order by c.caixa_id;
select 'chave do contexto por paciente' as item, coalesce((select estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente'), '(sem linha = desligada)') as estado;
select 'automações chatwoot-* LIGADAS em Parauapebas (valem para a caixa 10 depois do aplicar)' as item, count(*) as qtd
  from unit_automacoes where unit_id = $SQL_UNIDADE and automacao like 'chatwoot-%' and estado = 'ligado';
select automacao, estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao like 'chatwoot-%' and estado <> 'desligado' order by 1;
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
  if numero_na_lista; then echo "OK: a lista está vazia (vale o das caixas) ou já contém o número do 0153."; else echo "ATENÇÃO: a lista está preenchida e NÃO tem $NUMERO_KAPSO — o aplicar recusa até alguém pôr o número na variável do serviço."; fi
  cat <<EOF

== O que o «aplicar» faria (nada disto foi feito agora) ==
  • grava a caixa $CAIXA em unit_chatwoot_caixa: tipo cloud, número $NUMERO_KAPSO, WABA $WABA, sem prefixo próprio (vale o parau_ da unidade);
  • (backup das linhas de antes em tabelas backup_*_20261208; uma linha no histórico da unidade);
  • espera ${ESPERA_RELEITURA} s (a API relê as caixas de 60 em 60 s) e liga o robô $BOT (Sofia) na caixa $CAIXA;
  • com --contexto=seco|ligado, grava também a chave chatwoot-contexto-paciente (sem a opção, ela fica DESLIGADA);
  • NÃO manda mensagem a ninguém.
  ATENÇÃO — leia a linha «automações chatwoot-* LIGADAS»: todas passam a valer para a caixa $CAIXA. A régua, quando a janela de 24 h está fechada, só
  manda por modelo com o NOME EXATO aprovado na caixa; se não houver, pula e deixa uma nota privada (a conferência «comecam_com_parau» acima mostra
  que os modelos da caixa $CAIXA têm sufixo no nome, então hoje todos seriam pulados).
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
  if (select count(*) from information_schema.columns where table_name = 'unit_chatwoot_caixa' and column_name in ('kapso_phone_number_id','waba_id','prefixo_modelos')) <> 3 then
    raise exception 'as 3 colunas por caixa não existem: o deploy do PR (que roda a migration) ainda não aconteceu; nada foi alterado';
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
insert into unit_chatwoot_caixa (caixa_id, unit_id, tipo, kapso_phone_number_id, waba_id)
values ($CAIXA, $SQL_UNIDADE, 'cloud', '$NUMERO_KAPSO', '$WABA');
$contexto_sql

-- 4) Uma linha no histórico da unidade.
insert into unit_change_log (id, unit_id, category, summary, details, author, created_at)
values (gen_random_uuid()::text, $SQL_UNIDADE, 'config',
  'Caixa $CAIXA (WhatsApp anúncios, 94 8442-0153) cadastrada com número e WABA próprios: a Sofia passa a atender por ela',
  'Backup do antes: backup_caixa_0153_20261208 e backup_contexto_0153_20261208. Desfazer: bash ops/sofia-0153-joao.sh desfazer --confirmo. Chave do contexto por paciente: ${CONTEXTO:-desligada}.',
  'claude (pedido do João, 08/12/2026)', now());

-- 5) Prova.
select caixa_id, tipo, kapso_phone_number_id, waba_id, prefixo_modelos from unit_chatwoot_caixa where unit_id = $SQL_UNIDADE order by caixa_id;
select automacao, estado from unit_automacoes where unit_id = $SQL_UNIDADE and automacao = 'chatwoot-contexto-paciente';

commit;
"
  if [ "$SO_CONFERIR" = 1 ]; then
    echo "== aplicar --so-conferir: SÓ as pré-condições, em transação SOMENTE LEITURA (nada é gravado) =="
    ERRO_TMP=$(mktemp)
    if sql_agente "begin; $pre commit;" ro >/dev/null 2>"$ERRO_TMP"; then echo "PRÉ-CONDIÇÕES DO BANCO: OK (a migration rodou, a caixa $CAIXA ainda não existe, não há backup antigo)"; else echo "PRÉ-CONDIÇÕES DO BANCO: FALHOU — $(grep -m1 'ERROR' "$ERRO_TMP" | sed 's/^ERROR: *//')"; fi
    rm -f "$ERRO_TMP"
    if numero_na_lista; then echo "LISTA DO KAPSO: OK"; else echo "LISTA DO KAPSO: FALHOU — KAPSO_PHONE_NUMBER_IDS não tem o número do 0153"; fi
    [ "$(sql_agente "select count(*) from unit_automacoes where unit_id = $SQL_UNIDADE and automacao like 'chatwoot-%' and estado = 'ligado';" ro | sed -n '3p' | tr -d ' ')" -gt 0 ] && echo "AUTOMAÇÕES: há chatwoot-* ligadas em Parauapebas; o aplicar exige --aceito-automacoes (leia o «medir»)"
    return 0
  fi
  if [ "$ACEITO_AUTOMACOES" != 1 ]; then
    echo "RECUSO: cadastrar a caixa $CAIXA liga para ela TODAS as automações chatwoot-* que estão «ligado» em Parauapebas (régua, rotinas de ex-lead/esquecidos/aniversário, demora, alertas, CAPI…)."
    echo "        Leia o «medir» e, se for isso mesmo, rode de novo com --aceito-automacoes."
    exit 1
  fi
  numero_na_lista || { echo "RECUSO: KAPSO_PHONE_NUMBER_IDS está preenchida no contêiner e NÃO tem $NUMERO_KAPSO: a mídia e o referral do 0153 não passariam. Ponha o número na variável do serviço e rode de novo."; exit 1; }
  echo "== aplicar: cadastrando a caixa $CAIXA =="
  sql_agente "$sql"
  if [ "$SEM_ROBO" = 1 ]; then
    echo "== --sem-robo: a Sofia NÃO foi ligada na caixa $CAIXA. Quando quiser: bash ops/sofia-0153-joao.sh robo =="
    return 0
  fi
  echo "== esperando ${ESPERA_RELEITURA} s para a API reconhecer a caixa $CAIXA (relê de 60 em 60 s) =="
  sleep "$ESPERA_RELEITURA"
  robo
}

robo() {
  echo "== robô Sofia ($BOT) na caixa $CAIXA =="
  local n
  n=$(sql_agente "select count(*) from unit_chatwoot_caixa where caixa_id = $CAIXA and unit_id = $SQL_UNIDADE;" ro | sed -n '3p' | tr -d ' ')
  [ "$n" = "1" ] || { echo "RECUSO: a caixa $CAIXA não está cadastrada em Parauapebas (rode «aplicar --sem-robo» antes)."; exit 1; }
  echo "antes:"; bot_chatwoot ler
  bot_chatwoot ligar
  echo "depois:"; bot_chatwoot ler
  echo "Prova que falta (depois): a 1ª mensagem real no 0153 respondida pela Sofia — veja a conversa no CRM; este script não manda mensagem."
}

desfazer() {
  [ "$CONFIRMO" = 1 ] || { echo "RECUSO: o desfazer descadastra a caixa $CAIXA. Rode com --confirmo depois de ler o «medir»."; exit 1; }
  echo "== desfazer 1/2: tirando a Sofia da caixa $CAIXA =="
  bot_chatwoot tirar
  echo "== desfazer 2/2: descadastrando a caixa $CAIXA e devolvendo a chave do contexto =="
  sql_agente "
begin;
do \$\$
begin
  if not exists (select 1 from information_schema.tables where table_name = 'backup_caixa_0153_20261208') then raise exception 'não achei o backup do aplicar: nada foi alterado'; end if;
  if not exists (select 1 from unit_chatwoot_caixa where caixa_id = $CAIXA and kapso_phone_number_id = '$NUMERO_KAPSO' and waba_id = '$WABA') then
    raise exception 'a caixa $CAIXA não está como o aplicar a deixou (número/WABA diferentes): confira à mão; nada foi alterado';
  end if;
end \$\$;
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
  echo "== feito. As tabelas backup_*_0153_20261208 ficam (não apago nada sem você pedir). =="
}

case "$ACAO" in
  medir) medir ;;
  aplicar) aplicar ;;
  robo) robo ;;
  desfazer) desfazer ;;
  *) echo "uso: bash ops/sofia-0153-joao.sh medir | aplicar [--contexto=seco|ligado] [--sem-robo] | robo | desfazer --confirmo"; exit 2 ;;
esac
