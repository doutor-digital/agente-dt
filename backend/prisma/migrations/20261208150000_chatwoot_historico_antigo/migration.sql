-- Histórico antigo do paciente no CRM novo (08/12/2026). Só CRIA uma tabela nova; não toca em nada existente.
-- Roda no deploy (`prisma migrate deploy` no boot do contêiner); `IF NOT EXISTS` deixa repetir sem efeito. Nunca migrate dev/reset (o banco tem drift).
CREATE TABLE IF NOT EXISTS "chatwoot_historico_antigo" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "unidade" TEXT NOT NULL,
  "fone_chave" TEXT NOT NULL,
  "fonte" TEXT NOT NULL,
  "id_externo" TEXT NOT NULL,
  "enviada_em" TIMESTAMP(3) NOT NULL,
  "autor" TEXT NOT NULL,
  "tipo" TEXT NOT NULL,
  "texto" TEXT,
  "detalhe" TEXT,
  "importada_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chatwoot_historico_antigo_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "chatwoot_historico_antigo_conta_id_fonte_id_externo_key" ON "chatwoot_historico_antigo"("conta_id", "fonte", "id_externo");
CREATE INDEX IF NOT EXISTS "chatwoot_historico_antigo_conta_id_fone_chave_enviada_em_idx" ON "chatwoot_historico_antigo"("conta_id", "fone_chave", "enviada_em");
