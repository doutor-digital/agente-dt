-- Modelos inteligentes (10/12/2026), entrega A: consultar, entender, escolher e REGISTRAR. Só ADICIONA: nada existente muda.
-- 1) Três colunas NULAS em message_templates (finalidade, quando usar, quando não usar): sem default e sem NOT NULL, então não reescrevem a tabela.
ALTER TABLE "message_templates" ADD COLUMN IF NOT EXISTS "finalidade" TEXT;
ALTER TABLE "message_templates" ADD COLUMN IF NOT EXISTS "quando_usar" TEXT;
ALTER TABLE "message_templates" ADD COLUMN IF NOT EXISTS "quando_nao_usar" TEXT;

-- 2) A tabela do registro por turno. Nada escreve nela até alguém pôr uma unidade em «só no papel» na chave `modelos-inteligentes` (nasce desligada).
CREATE TABLE IF NOT EXISTS "modelo_decisoes" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "trace_id" TEXT,
    "lead_id" TEXT,
    "canal" TEXT NOT NULL,
    "decisao" TEXT NOT NULL,
    "modelo_id" TEXT,
    "disponiveis" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "candidatos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "consultou" BOOLEAN NOT NULL DEFAULT false,
    "situacao" TEXT,
    "semelhanca" DOUBLE PRECISION,
    "estado" TEXT NOT NULL,
    "desfecho" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modelo_decisoes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "modelo_decisoes_trace_id_key" ON "modelo_decisoes"("trace_id");
CREATE INDEX IF NOT EXISTS "modelo_decisoes_unit_id_created_at_idx" ON "modelo_decisoes"("unit_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "modelo_decisoes_decisao_created_at_idx" ON "modelo_decisoes"("decisao", "created_at" DESC);
