-- O sino de avisos do CRM (17/12/2026). Só CRIA tabelas novas; não toca em nada existente. Roda no deploy (`prisma migrate deploy` no boot do contêiner).
-- IF NOT EXISTS deixa repetir sem efeito.
CREATE TABLE IF NOT EXISTS "crm_avisos" (
  "id" TEXT NOT NULL,
  "conta_id" INTEGER NOT NULL,
  "caixa_id" INTEGER,
  "conversa_id" INTEGER,
  "atribuido_id" INTEGER,
  "tipo" TEXT NOT NULL,
  "grupo" TEXT NOT NULL,
  "urgente" BOOLEAN NOT NULL DEFAULT false,
  "alcance" TEXT NOT NULL DEFAULT 'equipe',
  "titulo" TEXT NOT NULL,
  "texto" TEXT NOT NULL,
  "contato_nome" TEXT,
  "chave" TEXT NOT NULL,
  "ocorrido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_avisos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "crm_avisos_conta_id_chave_key" ON "crm_avisos"("conta_id", "chave");
CREATE INDEX IF NOT EXISTS "crm_avisos_conta_id_criado_em_idx" ON "crm_avisos"("conta_id", "criado_em");

CREATE TABLE IF NOT EXISTS "crm_avisos_lidos" (
  "aviso_id" TEXT NOT NULL,
  "usuario_id" INTEGER NOT NULL,
  "lido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_avisos_lidos_pkey" PRIMARY KEY ("aviso_id", "usuario_id"),
  CONSTRAINT "crm_avisos_lidos_aviso_id_fkey" FOREIGN KEY ("aviso_id") REFERENCES "crm_avisos"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "crm_avisos_lidos_usuario_id_idx" ON "crm_avisos_lidos"("usuario_id");

CREATE TABLE IF NOT EXISTS "crm_avisos_marca" (
  "conta_id" INTEGER NOT NULL,
  "usuario_id" INTEGER NOT NULL,
  "lido_ate" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "crm_avisos_marca_pkey" PRIMARY KEY ("conta_id", "usuario_id")
);
