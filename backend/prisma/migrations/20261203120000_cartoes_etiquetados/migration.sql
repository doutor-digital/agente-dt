-- Cartões que o robô «Cartões para juntar» já etiquetou: uma vez etiquetado, nunca mais (mesmo se a SDR tirar a etiqueta, mesmo após deploy).
CREATE TABLE IF NOT EXISTS "cartoes_etiquetados" (
    "id" TEXT NOT NULL,
    "conta" TEXT NOT NULL,
    "lead_id" INTEGER NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cartoes_etiquetados_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "cartoes_etiquetados_conta_lead_id_key" ON "cartoes_etiquetados"("conta", "lead_id");
