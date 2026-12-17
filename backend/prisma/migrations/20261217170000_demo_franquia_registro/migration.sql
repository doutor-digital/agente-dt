-- A franquia de mentira da clínica de demonstração (lib/agenda-demo.ts): pacientes, leads e agendamentos fictícios da unidade com `demo: true`.
-- Migration ADITIVA: uma tabela nova que nenhuma unidade de verdade lê nem escreve. Repetir é seguro (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS "demo_franquia_registro" (
    "id" SERIAL NOT NULL,
    "unit_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "dados" JSONB NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "demo_franquia_registro_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "demo_franquia_registro_unit_id_tipo_idx" ON "demo_franquia_registro"("unit_id", "tipo");
