-- Custo estimado do WhatsApp na Kapso (02/12/2026). Só TABELA NOVA, sem FK: nada existente muda.
CREATE TABLE "whatsapp_cost_kapso_daily" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "volume" INTEGER NOT NULL DEFAULT 0,
    "tarifa_usd" DECIMAL(10,6),
    "cost_usd" DECIMAL(12,6),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_cost_kapso_daily_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "whatsapp_cost_kapso_daily_uniq" ON "whatsapp_cost_kapso_daily"("unit_id", "date", "category");

CREATE INDEX "whatsapp_cost_kapso_daily_unit_id_date_idx" ON "whatsapp_cost_kapso_daily"("unit_id", "date" DESC);

CREATE TABLE "whatsapp_cost_kapso_sync" (
    "unit_id" TEXT NOT NULL,
    "desde" DATE NOT NULL,
    "ate" DATE NOT NULL,
    "sincronizado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_cost_kapso_sync_pkey" PRIMARY KEY ("unit_id")
);
