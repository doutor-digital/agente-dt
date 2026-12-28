# Histórico do WhatsApp (Kapso) no CRM Atende — viradas Kommo → CRM

Na virada, o número passa a entrar na caixa WhatsApp do CRM pela Kapso, mas a caixa nasce **vazia**: a Kapso guarda o
histórico (mensagens `origin: history_sync` da coexistência + as que passaram por ela), o Chatwoot não. Este script traz
o que é **anterior à virada** para a caixa, sem disparar nada. 1ª vez: Imperatriz, 28/12/2026 (conta 6, caixa 12).

Roda no **hospedeiro da VPS do CRM** (`python3`, só biblioteca padrão). Nunca dentro do `ddagent_agent` nem do `chatwoot_rails`.

```bash
mkdir -m 700 -p /root/hist-<unidade>
docker exec $(docker ps -q -f name=ddagent_agent) printenv KAPSO_API_KEY > /root/hist-<unidade>/.k; chmod 600 /root/hist-<unidade>/.k
S=importar_historico_kapso.py; A="--pnid <phone_number_id> --pasta /root/hist-<unidade> --chave-arquivo /root/hist-<unidade>/.k"
python3 $S baixar $A                                                   # cache jsonl (600) de TODAS as mensagens do número
python3 $S medir  $A --corte 2026-12-23T15:50:00-03:00                 # conta o que entraria
python3 $S gravar $A --corte ... --conta 6 --caixa 12 --seco           # roda tudo e dá ROLLBACK (prova sem gravar)
python3 $S gravar $A --corte ... --conta 6 --caixa 12 --so-telefone 5599XXXXXXXX   # teste em 1 contato
python3 $S gravar $A --corte ... --conta 6 --caixa 12                  # tudo
python3 $S desfazer-sql --conta 6 --caixa 12                           # só IMPRIME o SQL de desfazer
```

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
  Responder dentro da conversa antiga não chega ao paciente (o destino é inválido): responda na conversa viva.
- **Contato**: o da conversa viva (wa_id com/sem 9 ou BSUID) → o da conta pelo telefone (importação da Kommo) → só cria se não
  existir (marcado com `additional_attributes.importado`).
- **Mídia** vira texto: «[áudio]», «[imagem] legenda», «[vídeo]», «[documento: nome]», «[figurinha]»… O arquivo não é baixado.
  Reação é pulada.
- **Marca** em tudo que é criado: `additional_attributes.importado = kapso_history_20261228` (mensagens, conversas, contatos
  novos) e `content_attributes.importado` nas mensagens. O desfazer só apaga o que tem a marca.

## Antes de rodar numa unidade nova

- `inboxes.lock_to_single_conversation` da caixa (com trava, o contact_inbox próprio é obrigatório — já é o padrão).
- Anote contagens e ids máximos da conta (backup; a importação só INSERE, não altera linha existente).
- Teste em 1 contato com bastante histórico, confira na tela e prove 0 evento/0 envio (log do agente e `chatwoot_regua_disparo`).
