-- Relógio de presença do Chatwoot (07/12/2026). Só CRIA duas tabelas novas; não toca em nada existente.
-- Aplicar à mão (o banco tem drift: nunca migrate dev/reset): db execute + migrate resolve --applied.
CREATE TABLE IF NOT EXISTS "chatwoot_presenca_amostra" (
  "id" SERIAL NOT NULL,
  "slug" TEXT NOT NULL,
  "agente_id" INTEGER NOT NULL,
  "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL,
  "no_turno" BOOLEAN NOT NULL,
  "esperando" BOOLEAN NOT NULL,
  CONSTRAINT "chatwoot_presenca_amostra_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "chatwoot_presenca_amostra_slug_em_idx" ON "chatwoot_presenca_amostra"("slug", "em");
CREATE INDEX IF NOT EXISTS "chatwoot_presenca_amostra_slug_agente_id_em_idx" ON "chatwoot_presenca_amostra"("slug", "agente_id", "em");

CREATE TABLE IF NOT EXISTS "chatwoot_presenca_episodio" (
  "id" SERIAL NOT NULL,
  "slug" TEXT NOT NULL,
  "agente_id" INTEGER NOT NULL,
  "inicio" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "passou_30_em" TIMESTAMP(3),
  "avisado_em" TIMESTAMP(3),
  "fim" TIMESTAMP(3),
  CONSTRAINT "chatwoot_presenca_episodio_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "chatwoot_presenca_episodio_slug_agente_id_fim_idx" ON "chatwoot_presenca_episodio"("slug", "agente_id", "fim");
CREATE INDEX IF NOT EXISTS "chatwoot_presenca_episodio_slug_passou_30_em_idx" ON "chatwoot_presenca_episodio"("slug", "passou_30_em");
