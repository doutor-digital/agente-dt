-- «Checklist da clínica» (24/12/2026). SÓ CRIA duas tabelas novas; não altera nem apaga nada existente. Roda no deploy (`prisma migrate deploy`).
-- Rollback: DROP TABLE checklist_clinica_marcacao; DROP TABLE checklist_clinica;  (o código tolera as tabelas ausentes: a conferência automática segue)
CREATE TABLE IF NOT EXISTS "checklist_clinica" (
  "unit_id" TEXT NOT NULL,
  "data_entrega" DATE,
  "atualizado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "atualizado_por" TEXT,
  CONSTRAINT "checklist_clinica_pkey" PRIMARY KEY ("unit_id"),
  CONSTRAINT "checklist_clinica_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "checklist_clinica_marcacao" (
  "unit_id" TEXT NOT NULL,
  "item_id" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "obs" TEXT,
  "marcado_por" TEXT NOT NULL,
  "marcado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "checklist_clinica_marcacao_pkey" PRIMARY KEY ("unit_id", "item_id"),
  CONSTRAINT "checklist_clinica_marcacao_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
