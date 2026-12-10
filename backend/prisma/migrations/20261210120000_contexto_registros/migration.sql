-- Registro da montagem de contexto (Context Engine, 1ª entrega): uma linha por turno respondido da Sofia, SEM texto de paciente.
-- Só aditivo. Esta migration cria a tabela nova (e a chave estrangeira para units); a coluna nula em llm_calls vem na migration seguinte, 20261210120100_llm_calls_contexto_registro_id, separada de propósito (ver lá).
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

-- A chave estrangeira pede trava (SHARE ROW EXCLUSIVE) em `units`, que já existe e está em uso. Se uma transação longa a estiver segurando, o ALTER entra na fila.
-- Em vez de esperar sem limite (fila atrás dele) ou desistir (a migration falharia e, a partir daí, QUALQUER boot pararia em P3009, inclusive o da imagem antiga),
-- tenta de novo DENTRO da migration: até 12 tentativas, cada uma esperando no máximo 2 s a trava (SET LOCAL lock_timeout) e dormindo 3 s entre elas (~1 min no total).
-- Cada tentativa é uma subtransação (BEGIN ... EXCEPTION): ao falhar ela é desfeita e solta a trava, então NADA fica segurado enquanto o laço dorme (a única trava
-- que a transação da migration segura durante o sono é a da tabela nova contexto_registros, que ninguém usa ainda).
-- Se as 12 tentativas acabarem (transação com mais de ~1 min segurando `units`): a migration falha, nada é aplicado (tudo é uma transação) e o `migrate deploy`
-- sai com erro; o banco volta a como estava e a linha desta migration em _prisma_migrations fica «falhada» (finished_at nulo) — aí o boot seguinte para em P3009 até
-- alguém rodar:  pnpm exec prisma migrate resolve --rolled-back 20261210120000_contexto_registros  (o script é idempotente; depois o `migrate deploy` aplica sozinho).
DO $$
DECLARE tentativa integer := 0;
BEGIN
  LOOP
    tentativa := tentativa + 1;
    BEGIN
      SET LOCAL lock_timeout = '2s';
      ALTER TABLE "contexto_registros" ADD CONSTRAINT "contexto_registros_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
      EXIT;
    EXCEPTION
      WHEN duplicate_object THEN EXIT;
      WHEN lock_not_available THEN
        IF tentativa >= 12 THEN RAISE; END IF;
        PERFORM pg_sleep(3);
    END;
  END LOOP;
END $$;
