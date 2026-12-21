#!/usr/bin/env bash
# O PREPARO DO LOGIN DE TREINAMENTO (usuário 20, «Atendente Treinamento») NA CONTA 2, a conta de demonstração do CRM — para ele ver, só com dado de teste, a faixa «pausar a Sofia»,
# o «!» de mensagem que não saiu, o sino, as Tarefas e o 📅 Cadastrar e agendar. NADA toca a conta 1, o Kommo, a Meta nem a franquia de verdade (a da demonstração é de mentira).
# Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho). É ESCRITA em produção: SIMULA por padrão; só com --aplicar grava. Não imprime segredo nem telefone de paciente.
#
#   bash ops/preparar-treino-conta2-joao.sh                       # 1º: mostra o que mudaria (antes/depois) — não grava nada
#   bash ops/preparar-treino-conta2-joao.sh --aplicar             # grava (só depois de «demo-hortolandia-joao.sh persona --aplicar» e ~1 min de espera)
#   bash ops/preparar-treino-conta2-joao.sh --desfazer            # simula o desfazer
#   bash ops/preparar-treino-conta2-joao.sh --desfazer --aplicar  # volta tudo: apaga SÓ o que o preparo criou (precisa do seu «pode»)
#
# São duas partes: (1) o script do agente (`backend/src/scripts/preparar-treino-conta2.ts`: unidade ativa, chave do 📅, 3 conversas de teste, 4 avisos do sino) num contêiner AVULSO
# (nunca dentro do `ddagent_agent`: 1 GB, já houve OOM) com a MESMA imagem e o MESMO env do serviço; (2) o usuário 20 na conta 2 e na caixa 6, pelo Rails do Chatwoot (mesmo padrão
# dos outros logins). No --aplicar a parte 1 vai primeiro (se ela recusar, o usuário 20 NÃO entra na conta 2); no --desfazer a parte 2 vai primeiro (ele sai antes de os dados irem).
# Pré-requisito: o deploy do PR que traz o script. A chave CRM_AVISOS_CONTAS=2 NÃO é gravada por aqui: vai no .env, por você, antes do próximo deploy.
# Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps).
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }

APLICAR=0; DESFAZER=0; ARGS=""
for a in "$@"; do
  case "$a" in
    --aplicar) APLICAR=1; ARGS+=" --aplicar" ;;
    --desfazer) DESFAZER=1; ARGS+=" --desfazer" ;;
    *) echo "opção inválida: $a (use --aplicar e/ou --desfazer)"; exit 2 ;;
  esac
done

ssh_vps() { ssh -i "$CHAVE" -o ConnectTimeout=15 "$VPS" "$@"; }

# (1) o script do agente, num contêiner avulso (lido do serviço em memória; segredo nunca vai a disco; só o host do banco troca por 127.0.0.1)
parte_agente() {
  local remoto="SV=ddagent_agent; IMG=\$(docker service inspect \$SV --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}') && [ -n \"\$IMG\" ] || { echo 'ERRO: não achei o serviço ddagent_agent'; exit 1; }; DB=\$(docker ps --filter name=ddagentdb_db --format '{{.ID}}' | head -1); [ -n \"\$DB\" ] || { echo 'ERRO: não achei o contêiner do banco (ddagentdb_db)'; exit 1; }; docker run --rm --entrypoint test \"\$IMG\" -f /repo/backend/dist/scripts/preparar-treino-conta2.js || { echo 'ERRO: a imagem do serviço ainda não tem o script (backend/dist/scripts/preparar-treino-conta2.js): publique o deploy do PR antes.'; exit 1; }; docker run --rm -i --memory 512m --cpus 0.5 --network container:\$DB --entrypoint node --env-file <(docker service inspect \$SV --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' | sed 's#@ddagentdb_db:#@127.0.0.1:#') -w /repo/backend \"\$IMG\" dist/scripts/preparar-treino-conta2.js$ARGS"
  ssh_vps "$remoto"
}

# (2) o usuário 20 na conta 2 e na caixa 6 (Rails do Chatwoot). Só mexe em: conta 2, caixa 6, usuário 20 — e confere o nome dele antes.
parte_membro() {
  local modo="simular"
  if [ "$APLICAR" = 1 ] && [ "$DESFAZER" = 1 ]; then modo="desfazer"; elif [ "$APLICAR" = 1 ]; then modo="aplicar"; fi
  echo "== usuário 20 na conta 2 / caixa 6 ($modo) =="
  ssh_vps "docker exec -i \$(docker ps -qf name=chatwoot_rails | head -1) bundle exec rails runner -" <<RUBY 2>&1 | grep -v -E 'WARN|INFO|IP_LOOKUP'
modo = "$modo"
u = User.find(20)
abort("RECUSO: o usuario 20 nao e o login de treinamento (#{u.name})") unless u.name == "Atendente Treinamento"
conta = Account.find(2)
caixa = Inbox.find(6)
abort("RECUSO: a caixa 6 nao e da conta 2") unless caixa.account_id == 2
abort("RECUSO: a caixa 6 nao e canal API") unless caixa.channel_type == "Channel::Api"
estado = lambda { "conta 2: #{AccountUser.where(account_id: 2, user_id: 20).pluck(:role).inspect} | caixa 6: #{InboxMember.where(inbox_id: 6, user_id: 20).exists? ? 'membro' : 'fora'} | contas dele: #{AccountUser.where(user_id: 20).pluck(:account_id).inspect} | caixas dele: #{InboxMember.where(user_id: 20).pluck(:inbox_id).inspect}" }
puts "ANTES:  " + estado.call
case modo
when "aplicar"
  AccountUser.find_or_create_by!(account_id: 2, user_id: 20) { |au| au.role = :agent }
  InboxMember.find_or_create_by!(inbox_id: 6, user_id: 20)
when "desfazer"
  InboxMember.where(inbox_id: 6, user_id: 20).destroy_all
  AccountUser.where(account_id: 2, user_id: 20).destroy_all
else
  puts "(simulacao: nada gravado)"
end
puts "DEPOIS: " + estado.call
RUBY
}

echo "VPS: $VPS — $([ "$APLICAR" = 1 ] && echo APLICANDO || echo 'SIMULANDO (nada é gravado; use --aplicar)')$([ "$DESFAZER" = 1 ] && echo ' · DESFAZER')"
if [ "$DESFAZER" = 1 ]; then
  parte_membro
  parte_agente
else
  parte_agente
  parte_membro
fi
echo
echo "FALTA (você, no .env, antes do próximo deploy):  CRM_AVISOS_CONTAS=2    (se já houver outra conta na lista, some a 2 a ela; o sino só nasce nas contas listadas)"
echo "Conferir depois: abrir /app/accounts/2 com o login de treinamento e rodar as 6 telas (Resgate fica de fora)."
