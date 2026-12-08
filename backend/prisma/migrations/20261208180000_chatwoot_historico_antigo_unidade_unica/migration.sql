-- Histórico antigo: a chave única passa a incluir a UNIDADE (duas clínicas na mesma conta do Chatwoot podem importar o mesmo id externo sem uma apagar a outra).
-- Roda no deploy (`prisma migrate deploy` no boot do contêiner), NÃO à mão; a migration anterior (que diz «aplicar à mão») está errada nesse ponto e não foi editada por já ter sido aplicada.
-- Seguro com ou sem linhas: a chave nova é mais frouxa que a antiga (tudo que cabia na antiga cabe na nova). IF [NOT] EXISTS deixa repetir sem efeito.
DROP INDEX IF EXISTS "chatwoot_historico_antigo_conta_id_fonte_id_externo_key";
CREATE UNIQUE INDEX IF NOT EXISTS "chatwoot_historico_antigo_conta_id_unidade_fonte_id_externo_key" ON "chatwoot_historico_antigo"("conta_id", "unidade", "fonte", "id_externo");
