# Histórico antigo do paciente no CRM novo (08/12/2026)

A conversa do Atende mostra, acima das mensagens nativas, o que o paciente já conversou ANTES (WhatsApp da clínica pelo Kapso, a Sofia e, quando o token chegar, o Kommo).
Só leitura: nada é criado no Chatwoot e nada é enviado. Código: `backend/src/lib/chatwoot-historico-antigo*.ts`, `backend/src/controllers/historico-antigo.controller.ts`,
`backend/src/scripts/historico-antigo-importar.ts`; tabela `chatwoot_historico_antigo`.

## Ordem para ligar
1. Deploy do PR (o menu.js já traz a tela; sem dado na tabela ela não mostra nada; `CHATWOOT_HISTORICO_ANTIGO=0` desliga tela e rota).
2. `bash ops/historico-antigo-crm-joao.sh --tabela` (cria a tabela; repetir é seguro).
3. `bash ops/historico-antigo-crm-joao.sh --seco` (conta, não grava) e depois `--gravar --ate=<instante em que a unidade entrou no Atende, AAAA-MM-DDTHH:MM:SSZ>` (obrigatório: sem ele o `--gravar` recusa; o que foi enviado depois já é mensagem nativa e apareceria repetido na 2ª conversa do mesmo paciente). Na tela, o histórico só aparece nas caixas de uma unidade (a unidade que o importou); caixa de treinamento ou de outra clínica não mostra nada.

## Quando o token novo do Kommo chegar (permissão de chats)
1. Gravar o token na unidade `doutor-hernia-parauapebas` (campo `kommo_access_token`, como já é feito).
2. Gerar a lista de cartões no CRM (VPS): `jq -c '{lead_id: .attrs.kommo_lead_id, fone: .fone}' /root/migracao-parauapebas/import.jsonl > leads.jsonl` e copiar para o contêiner do agente.
3. Teste pequeno: `bash ops/historico-antigo-crm-joao.sh --seco --fontes=kommo --leads=/tmp/leads.jsonl --limite-leads=50` — se disser «a Kommo não entregou conversa de NENHUM cartão», o token ainda não tem permissão de chats.
4. Tudo: `--gravar --ate=... --fontes=kommo --leads=...` (a Kommo vale mais que Kapso e Sofia onde cobre: a tela passa a mostrar a Kommo nesses períodos, sem repetir).
Limite conhecido: o arquivo tem 1 cartão por telefone (o mais recente); cartões antigos do mesmo telefone ficam de fora.

## Datas dos contatos
`datas-do-contato.rb` (Rails runner; `MODO=seco|aplicar|restaurar`) troca o unix cru gravado pela importação por dd/mm/aaaa. Foi aplicado em 08/12/2026 nos 15.599 contatos (40.069 valores);
o backup dos originais ficou em `/root/migracao-parauapebas/backup-datas-contato-20261208.jsonl` na VPS e `MODO=restaurar BACKUP=...` devolve. `transformar.py` (VPS) já grava as datas em dd/mm/aaaa
(`transformar-datas.diff` é a diferença); `import.jsonl` foi regenerado: reexecutar `importar.rb` não volta a gravar número cru.
