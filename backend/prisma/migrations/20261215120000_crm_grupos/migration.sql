-- Grupos do WhatsApp não oficial no CRM Atende (15/12/2026). Só CRIA tabelas novas; não toca em nada existente. Roda no deploy (`prisma migrate deploy` no boot do contêiner).
-- IF NOT EXISTS deixa repetir sem efeito.
CREATE TABLE IF NOT EXISTS "crm_grupos" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "unidade" TEXT NOT NULL,
  "jid" TEXT NOT NULL,
  "nome" TEXT NOT NULL,
  "participantes" INTEGER,
  "ligado" BOOLEAN NOT NULL DEFAULT false,
  "ligado_por" TEXT,
  "ligado_em" TIMESTAMP(3),
  "desligado_em" TIMESTAMP(3),
  "importado_em" TIMESTAMP(3),
  "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "atualizado_em" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_grupos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_grupos_conta_id_unidade_jid_key" ON "crm_grupos"("conta_id", "unidade", "jid");
CREATE INDEX IF NOT EXISTS "crm_grupos_ligado_idx" ON "crm_grupos"("ligado");

CREATE TABLE IF NOT EXISTS "crm_grupo_mensagens" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "unidade" TEXT NOT NULL,
  "grupo_jid" TEXT NOT NULL,
  "wa_id" TEXT NOT NULL,
  "de_mim" BOOLEAN NOT NULL,
  "autor_chave" TEXT,
  "autor_nome" TEXT,
  "tipo" TEXT NOT NULL,
  "texto" TEXT,
  "arquivo_nome" TEXT,
  "mime" TEXT,
  "tamanho" INTEGER,
  "citada" JSONB,
  "enviada_em" TIMESTAMP(3) NOT NULL,
  "por_usuario_id" INTEGER,
  "por_nome" TEXT,
  "origem" TEXT NOT NULL DEFAULT 'whatsapp',
  "gravada_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_grupo_mensagens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_grupo_mensagens_conta_id_unidade_grupo_jid_wa_id_key" ON "crm_grupo_mensagens"("conta_id", "unidade", "grupo_jid", "wa_id");
CREATE INDEX IF NOT EXISTS "crm_grupo_mensagens_conta_id_unidade_grupo_jid_enviada_em_idx" ON "crm_grupo_mensagens"("conta_id", "unidade", "grupo_jid", "enviada_em" DESC);

CREATE TABLE IF NOT EXISTS "crm_grupo_leituras" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "unidade" TEXT NOT NULL,
  "usuario_id" INTEGER NOT NULL,
  "grupo_jid" TEXT NOT NULL,
  "lida_ate" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_grupo_leituras_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_grupo_leituras_conta_id_unidade_usuario_id_grupo_jid_key" ON "crm_grupo_leituras"("conta_id", "unidade", "usuario_id", "grupo_jid");

CREATE TABLE IF NOT EXISTS "crm_grupo_fotos" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "chave" TEXT NOT NULL,
  "estado" TEXT NOT NULL,
  "bytes" BYTEA,
  "mime" TEXT,
  "consultada_em" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_grupo_fotos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_grupo_fotos_conta_id_chave_key" ON "crm_grupo_fotos"("conta_id", "chave");

CREATE TABLE IF NOT EXISTS "crm_grupo_midias" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "unidade" TEXT NOT NULL,
  "grupo_jid" TEXT NOT NULL,
  "wa_id" TEXT NOT NULL,
  "mime" TEXT NOT NULL,
  "nome" TEXT,
  "bytes" BYTEA NOT NULL,
  "gravada_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_grupo_midias_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_grupo_midias_conta_id_unidade_grupo_jid_wa_id_key" ON "crm_grupo_midias"("conta_id", "unidade", "grupo_jid", "wa_id");
