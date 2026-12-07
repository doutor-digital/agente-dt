-- Foto diária do Instagram por unidade (API de métricas, 02/12/2026). Só TABELA NOVA, sem FK: nada existente muda.
CREATE TABLE "instagram_foto_diaria" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "followers" INTEGER,
    "follows" INTEGER,
    "media_count" INTEGER,
    "coletado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instagram_foto_diaria_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "instagram_foto_diaria_uniq" ON "instagram_foto_diaria"("unit_id", "date");

CREATE INDEX "instagram_foto_diaria_date_idx" ON "instagram_foto_diaria"("date" DESC);
