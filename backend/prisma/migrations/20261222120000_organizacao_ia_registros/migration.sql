-- Diário da organização do cartão pela IA (Salto e Tatuí, 22/12/2026). Só CRIA uma tabela nova e dois índices nela: nada existente é
-- tocado (sem DROP, sem ALTER, sem backfill) e a tabela nasce vazia, então o deploy não bloqueia ninguém. Roda no deploy
-- (`prisma migrate deploy` no boot do contêiner); IF NOT EXISTS deixa repetir sem efeito.
-- Desfazer (só se a automação nunca rodou; escrita em produção é do João): DROP TABLE "organizacao_ia_registros";
CREATE TABLE IF NOT EXISTS "organizacao_ia_registros" (
  "id" TEXT NOT NULL,
  "unit_id" TEXT NOT NULL,
  "kommo_lead_id" INTEGER NOT NULL,
  "modo" TEXT NOT NULL,
  "rodada" TEXT NOT NULL,
  "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ultima_msg_id" TEXT,
  "ultima_msg_em" TIMESTAMP(3),
  "etapa_antes" TEXT,
  "etapa_depois" TEXT,
  "resultado" TEXT NOT NULL,
  "motivo_pulo" TEXT,
  "fatos" JSONB,
  "plano" JSONB,
  "aplicado" JSONB,
  "modelo" TEXT,
  "tokens_entrada" INTEGER,
  "tokens_saida" INTEGER,
  "custo_usd" DECIMAL(10,6),
  "duracao_ms" INTEGER,
  CONSTRAINT "organizacao_ia_registros_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organizacao_ia_registros_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "organizacao_ia_registros_lead_idx" ON "organizacao_ia_registros"("unit_id", "kommo_lead_id", "criado_em" DESC);
CREATE INDEX IF NOT EXISTS "organizacao_ia_registros_unidade_idx" ON "organizacao_ia_registros"("unit_id", "criado_em" DESC);
