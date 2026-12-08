-- Sinais de erro do paciente e revisão diária pelo juiz (08/12/2026). Só CRIA duas tabelas novas: nada existente muda.
-- Nada escreve nelas até alguém ligar CHATWOOT_SINAIS_SLUGS (nasce desligada, só Parauapebas).
CREATE TABLE IF NOT EXISTS "chatwoot_sinal_de_erro" (
    "id" SERIAL NOT NULL,
    "caixa" INTEGER NOT NULL,
    "conversation_id" INTEGER NOT NULL,
    "resposta_id" INTEGER NOT NULL,
    "resposta_em" TIMESTAMP(3) NOT NULL,
    "texto_resposta" TEXT NOT NULL,
    "categorias" TEXT[],
    "automatica_id" INTEGER NOT NULL,
    "automatica_papel" TEXT NOT NULL,
    "regra" TEXT,
    "texto_automatico" TEXT NOT NULL,
    "minutos_depois" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'novo',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chatwoot_sinal_de_erro_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "chatwoot_sinal_de_erro_caixa_conversation_id_resposta_id_key" ON "chatwoot_sinal_de_erro"("caixa", "conversation_id", "resposta_id");
CREATE INDEX IF NOT EXISTS "chatwoot_sinal_de_erro_caixa_resposta_em_idx" ON "chatwoot_sinal_de_erro"("caixa", "resposta_em");
CREATE INDEX IF NOT EXISTS "chatwoot_sinal_de_erro_status_criado_em_idx" ON "chatwoot_sinal_de_erro"("status", "criado_em");

CREATE TABLE IF NOT EXISTS "chatwoot_revisao_diaria" (
    "id" SERIAL NOT NULL,
    "dia" TEXT NOT NULL,
    "caixa" INTEGER NOT NULL,
    "conversation_id" INTEGER NOT NULL,
    "mensagem_id" INTEGER NOT NULL,
    "mensagem_em" TIMESTAMP(3) NOT NULL,
    "papel" TEXT NOT NULL,
    "regra" TEXT,
    "texto_automatico" TEXT NOT NULL,
    "veredito" TEXT NOT NULL,
    "motivos" TEXT[],
    "explicacao" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'novo',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chatwoot_revisao_diaria_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "chatwoot_revisao_diaria_caixa_conversation_id_mensagem_id_key" ON "chatwoot_revisao_diaria"("caixa", "conversation_id", "mensagem_id");
CREATE INDEX IF NOT EXISTS "chatwoot_revisao_diaria_dia_veredito_idx" ON "chatwoot_revisao_diaria"("dia", "veredito");
