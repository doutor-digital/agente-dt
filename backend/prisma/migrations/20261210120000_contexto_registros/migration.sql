-- Registro da montagem de contexto (Context Engine, 1ª entrega): uma linha por turno respondido da Sofia, SEM texto de paciente.
-- Só aditivo: tabela nova e UMA coluna nula em llm_calls (sem default, sem índice, sem chave estrangeira: não reescreve nem trava a tabela grande).
-- Nasce vazia; só se grava com a automação `registro-do-contexto` ligada (nasce desligada).
CREATE TABLE IF NOT EXISTS "contexto_registros" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "canal" TEXT NOT NULL,
    "thread_id" TEXT,
    "conta_chatwoot" INTEGER,
    "caixa_chatwoot" INTEGER,
    "conversa_chatwoot" INTEGER,
    "trace_id" TEXT,
    "montagem_ms" INTEGER,
    "passadas" INTEGER NOT NULL DEFAULT 1,
    "primeiro_turno" BOOLEAN,
    "caracteres_prefixo" INTEGER,
    "caracteres_dinamico" INTEGER,
    "caracteres_total" INTEGER,
    "fontes" JSONB NOT NULL,
    "faltas" TEXT[],
    "erros_de_leitura" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contexto_registros_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "contexto_registros_unit_id_created_at_idx" ON "contexto_registros"("unit_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "contexto_registros_unit_id_thread_id_idx" ON "contexto_registros"("unit_id", "thread_id");
CREATE INDEX IF NOT EXISTS "contexto_registros_conversa_idx" ON "contexto_registros"("unit_id", "conta_chatwoot", "conversa_chatwoot");
CREATE INDEX IF NOT EXISTS "contexto_registros_trace_id_idx" ON "contexto_registros"("trace_id");

-- Os dois comandos abaixo pedem trava em tabela que JÁ existe e está em uso (units: a FK; llm_calls: a coluna). Se uma transação longa estiver segurando
-- uma delas, o ALTER entra na fila e TODA leitura/gravação nova na tabela fica atrás dele (llm_calls recebe uma linha por chamada ao modelo).
-- Com lock_timeout curto, ele desiste em vez de formar fila: a migration falha e o `migrate deploy` do boot sai com erro (o contêiner antigo segue servindo;
-- depois de `prisma migrate resolve --rolled-back 20261210120000_contexto_registros` o deploy tenta de novo, e o script é idempotente).
SET lock_timeout = '5s';

DO $$ BEGIN
  ALTER TABLE "contexto_registros" ADD CONSTRAINT "contexto_registros_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "llm_calls" ADD COLUMN IF NOT EXISTS "contexto_registro_id" TEXT;

RESET lock_timeout;
