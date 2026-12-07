-- Lista de resgate diária por unidade (01/12/2026). Só TABELA NOVA, sem FK: nada existente muda.
CREATE TABLE "resgate_lista_dia" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "unidade" TEXT NOT NULL,
    "dia" TEXT NOT NULL,
    "modo" TEXT NOT NULL,
    "situacao" TEXT NOT NULL,
    "json" JSONB,
    "contagens" JSONB,
    "motivo" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resgate_lista_dia_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resgate_lista_dia_unit_id_dia_modo_key" ON "resgate_lista_dia"("unit_id", "dia", "modo");

CREATE INDEX "resgate_lista_dia_dia_modo_idx" ON "resgate_lista_dia"("dia", "modo");
