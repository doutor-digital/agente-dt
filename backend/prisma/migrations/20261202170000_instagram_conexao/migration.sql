-- Conexão do Instagram com a permissão de alcance (02/12/2026). Só TABELAS NOVAS, sem FK: nada existente muda.
CREATE TABLE "instagram_conexao" (
    "unit_id" TEXT NOT NULL,
    "instagram_id" TEXT NOT NULL,
    "token_cifrado" TEXT NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ok',
    "conectado_por" INTEGER,
    "conectado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "renovado_em" TIMESTAMP(3),
    "verificada" BOOLEAN NOT NULL DEFAULT false,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "instagram_conexao_pkey" PRIMARY KEY ("unit_id")
);

CREATE TABLE "instagram_oauth_usado" (
    "nonce" TEXT NOT NULL,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instagram_oauth_usado_pkey" PRIMARY KEY ("nonce")
);
