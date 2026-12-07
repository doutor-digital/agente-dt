-- Token da extensão «Doutor Digital no WhatsApp Web». Só o hash do token; revogável; vale para uma unidade.
CREATE TABLE IF NOT EXISTS "extensao_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "agente_id" INTEGER,
    "email" TEXT NOT NULL,
    "nome" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "ultimo_uso_em" TIMESTAMP(3),
    "revogado_em" TIMESTAMP(3),

    CONSTRAINT "extensao_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "extensao_tokens_token_hash_key" ON "extensao_tokens"("token_hash");
CREATE INDEX IF NOT EXISTS "extensao_tokens_unit_id_idx" ON "extensao_tokens"("unit_id");
CREATE INDEX IF NOT EXISTS "extensao_tokens_email_idx" ON "extensao_tokens"("email");

ALTER TABLE "extensao_tokens" ADD CONSTRAINT "extensao_tokens_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
