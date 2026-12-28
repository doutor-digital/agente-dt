# Histórico do WhatsApp (Kapso) no CRM Atende — viradas Kommo → CRM

Na virada, o número passa a entrar na caixa WhatsApp do CRM pela Kapso, mas a caixa nasce **vazia**: a Kapso guarda o
histórico (mensagens `origin: history_sync` da coexistência + as que passaram por ela), o Chatwoot não. Este script traz
o que é **anterior à virada** para a caixa, sem disparar nada. 1ª vez: Imperatriz, 28/12/2026 (conta 6, caixa 12).

Roda no **hospedeiro da VPS do CRM** (`python3`, só biblioteca padrão). Nunca dentro do `ddagent_agent` nem do `chatwoot_rails`.

```bash
S=importar_historico_kapso.py; U="--unidade maraba"        # imperatriz | maraba | balsas | araguaina | rioverde | acailandia | canaa
mkdir -m 700 -p /root/hist-mar                             # a pasta da unidade (tabela UNIDADES no script)
docker exec $(docker ps -q -f name=ddagent_agent) printenv KAPSO_API_KEY > /root/hist-mar/.k; chmod 600 /root/hist-mar/.k
python3 $S baixar $U                                       # cache jsonl (600) de TODAS as mensagens do número
python3 $S medir  $U                                       # corte = created_at da caixa; mostra também o que faltou depois dele
python3 $S contatos $U                                     # só confere os telefones (novos_com_telefone_ja_existente tem de ser 0)
python3 $S gravar $U --seco                                # roda tudo e dá ROLLBACK
python3 $S gravar $U --so-telefone 55XXXXXXXXXXX           # teste em 1 contato
python3 $S gravar $U                                       # tudo
bash prova-silencio.sh /root/hist-mar <pnid> <conta> X <T0 = hora do gravar> https://<domínio do CRM da clínica>
python3 $S desfazer-sql --conta C --caixa X                # só IMPRIME o SQL de desfazer
```

**Rode a prova até uns 30 minutos depois do `gravar`**: ela lê o log dos serviços desde T0, e um log de 2 horas ou mais não
cabe nos 60 s do `docker service logs` (sai «SEM CONTROLE»).

## Antes do `gravar`

Cada caixa recebe **um** histórico: caixa que já tem o da Kommo é recusada aqui, e a da Kapso é recusada pelo importador da Kommo.

1. **PR #918 publicado** (a Sofia e as varreduras do agente ignoram o histórico copiado).
2. **A caixa existe** e é a do número (o script confere a conta e o `phone_number_id` e recusa caixa errada).
3. **O sync da coexistência terminou**: `baixar` duas vezes, com intervalo, e a contagem não muda. Se mensagens antigas chegarem
   depois do `gravar`, a re-rodada pula e lista a conversa afetada (entrariam fora de ordem): `desfazer-sql` e `gravar` de novo.
4. `<pasta>/.token` (600) para a prova de silêncio conferir a tela.

## Por que nada dispara

- Grava **direto no Postgres** do Chatwoot (`psql`, uma transação só). Webhook para o agente (CAPI, origem, Sofia, régua),
  automações nativas, agent bot, notificação, e-mail, ActionCable, jobs e eventos de relatório nascem nos callbacks do Rails —
  SQL puro não passa por eles. Único gatilho do banco nessas tabelas: `conversations_before_insert_row_tr` (display_id).
- A Kapso só é **lida** (GET em `/platform/v1/whatsapp/messages`). Não existe chamada de envio no script.
- Conversa **resolvida**, etiqueta `historico` e `additional_attributes.meta_conversation_id = 'kapso:<telefone>'`:
  `ehArquivo` (`backend/src/lib/chatwoot-regua.ts`) a trata como **arquivo** enquanto resolvida — régua, CAPI, agenda, funil e
  telas não a contam como lead nem agem nela.

## Regras

- **Corte**: só mensagem com horário **antes** de `--corte` (a hora da virada). `wamid` que já está na caixa é pulado
  (idempotente: rodar 2× não duplica; o `messages.source_id` é o `wamid`).
- **Uma conversa por telefone** (forma canônica sem o 9), com todas as mensagens antigas em ordem e a data/hora original.
- **Contact_inbox próprio** (`source_id = '0' + telefone`, que nunca é número de verdade): a caixa trava em conversa única e o
  Chatwoot põe a próxima mensagem do paciente na conversa de **maior id** do contact_inbox. Se o histórico ficasse no mesmo
  contact_inbox da conversa viva, a próxima mensagem do paciente cairia nele e o reabriria. Separado, ele nunca captura
  mensagem nova e as conversas vivas não são tocadas. Na tela ele aparece no contato, em «conversas anteriores».
  Responda na conversa viva (o que acontece ao responder dentro da conversa antiga **não foi medido**).
- **Contato**: o da conversa viva (wa_id com/sem 9, como a Kapso o escreve, ou BSUID) → o da conta pelo telefone, também como a
  Kapso o escreve (o CRM exige telefone único por conta) → só cria se não
  existir (marcado com `additional_attributes.importado`).
- **Mídia** vira texto: «[áudio]», «[imagem] legenda», «[vídeo]», «[documento: nome]», «[figurinha]»… O arquivo não é baixado.
  Reação é pulada.
- **Marca** em tudo que é criado: `additional_attributes.importado = kapso_history_20261228` (mensagens, conversas, contatos
  novos) e `content_attributes.importado` nas mensagens. O desfazer só apaga o que tem a marca.

## Antes de rodar numa unidade nova

- `inboxes.lock_to_single_conversation` da caixa (com trava, o contact_inbox próprio é obrigatório — já é o padrão).
- Anote contagens e ids máximos da conta (backup; a importação só INSERE, não altera linha existente).
- Teste em 1 contato com bastante histórico, confira na tela e rode `prova-silencio.sh`.
