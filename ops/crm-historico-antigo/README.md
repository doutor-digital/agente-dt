# Histórico antigo do paciente no CRM novo (08/12/2026)

A conversa do Atende mostra, acima das mensagens nativas, o que o paciente já conversou ANTES (WhatsApp da clínica pelo Kapso, a Sofia e, quando o token chegar, o Kommo).
Só leitura: nada é criado no Chatwoot e nada é enviado. Código: `backend/src/lib/chatwoot-historico-antigo*.ts`, `backend/src/controllers/historico-antigo.controller.ts`,
`backend/src/scripts/historico-antigo-importar.ts`; tabela `chatwoot_historico_antigo`.

## Ordem para ligar
A tela nasce **DESLIGADA** (com a tabela vazia, ligada gastaria uma leitura por conversa aberta): só `CHATWOOT_HISTORICO_ANTIGO=1` no ambiente do agente põe o bloco no `menu.js` e a rota. A tabela é criada pelo deploy (`prisma migrate deploy` no boot).
1. Conferir a tabela e medir os cortes: `bash ops/historico-antigo-crm-joao.sh --cortes` (1ª mensagem nativa de cada caixa, só leitura).
2. `bash ops/historico-antigo-crm-joao.sh --seco $CORTES` (conta, não grava).
3. `bash ops/historico-antigo-crm-joao.sh --gravar $CORTES`, com os cortes POR FONTE (o `--gravar` recusa sem eles; **não existe um instante único**), medidos em 08/12/2026:
   - 5883 (Kapso `1212928641906230`, caixa 3): `2026-05-18T11:53:41Z` — a 1ª mensagem nativa da caixa 3 é de 18/05 e o Kapso do 5883 só tem mensagens de 18/05 em diante: o seco mediu **0** do 5883 a importar (19.492 lidas, todas no corte ou depois). O corte só descarta o que veio NELE ou depois: confira esse zero no `--seco` antes do `--gravar`. Não foi conferido telefone a telefone que todo paciente do 5883 tem conversa na caixa 3.
   - 0153 (Kapso `1143581958837087`, caixa 10): `2026-12-07T15:52:56Z` — a caixa 10 nasceu nesse instante; o que veio antes é histórico.
   - Sofia: `2026-12-07T15:52:56Z`. Kommo (quando houver token): o mesmo.
   - `CORTES="--ate-kapso=1212928641906230=2026-05-18T11:53:41Z,1143581958837087=2026-12-07T15:52:56Z --ate-sofia=2026-12-07T15:52:56Z"`
   - NÃO use «a mais antiga mensagem da conta» (22/05/2023, de caixas que não são do Atende) nem um instante só para todas as fontes: um valor único perde o que a Sofia e o 0153 têm de 13/11 a 07/12 ou importa o 5883 que já é nativo.
4. Na tela o corte é **por paciente**: só vale o que veio antes da 1ª mensagem NATIVA dele em qualquer conversa das caixas da unidade (quem tem 2 conversas não recebe de volta, como «antigo», o que está na anterior). A caixa 10 só mostra histórico depois de cadastrada como caixa da unidade.
5. Ligar `CHATWOOT_HISTORICO_ANTIGO=1` e abrir uma conversa com histórico e uma sem.

## Quando o token novo do Kommo chegar (permissão de chats)
1. Gravar o token na unidade `doutor-hernia-parauapebas` (campo `kommo_access_token`, como já é feito).
2. Gerar a lista de cartões no CRM (VPS): `jq -c '{lead_id: .attrs.kommo_lead_id, fone: .fone}' /root/migracao-parauapebas/import.jsonl > leads.jsonl` e copiar para o contêiner do agente.
3. Teste pequeno: `bash ops/historico-antigo-crm-joao.sh --seco --fontes=kommo --leads=/tmp/leads.jsonl --limite-leads=50 --ate-kommo=2026-12-07T15:52:56Z` — se disser «a Kommo não entregou conversa de NENHUM cartão», o token ainda não tem permissão de chats.
4. Tudo: `--gravar $CORTES --ate-kommo=2026-12-07T15:52:56Z --fontes=kommo --leads=...` (a Kommo vale mais que Kapso e Sofia onde cobre: a tela passa a mostrar a Kommo nesses períodos, sem repetir).
Limite conhecido: o arquivo tem 1 cartão por telefone (o mais recente); cartões antigos do mesmo telefone ficam de fora.

## Datas dos contatos
`datas-do-contato.rb` (Rails runner; `MODO=seco|aplicar|restaurar`) troca o unix cru gravado pela importação por dd/mm/aaaa. Foi aplicado em 08/12/2026 nos 15.599 contatos (40.069 valores);
o backup dos originais ficou em `/root/migracao-parauapebas/backup-datas-contato-20261208.jsonl` na VPS e `MODO=restaurar BACKUP=...` devolve. `transformar.py` (VPS) já grava as datas em dd/mm/aaaa
(`transformar-datas.diff` é a diferença); `import.jsonl` foi regenerado: reexecutar `importar.rb` não volta a gravar número cru.
