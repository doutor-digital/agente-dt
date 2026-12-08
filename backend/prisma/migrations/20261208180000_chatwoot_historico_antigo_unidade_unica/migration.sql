-- Histórico antigo: a chave única passa a incluir a UNIDADE (duas clínicas na mesma conta do Chatwoot podem importar o mesmo id externo sem uma apagar a outra).
-- A tabela é nova e está vazia; roda no deploy (`prisma migrate deploy`). IF [NOT] EXISTS deixa repetir sem efeito.
DROP INDEX IF EXISTS "chatwoot_historico_antigo_conta_id_fonte_id_externo_key";
CREATE UNIQUE INDEX IF NOT EXISTS "chatwoot_historico_antigo_conta_id_unidade_fonte_id_externo_key" ON "chatwoot_historico_antigo"("conta_id", "unidade", "fonte", "id_externo");
