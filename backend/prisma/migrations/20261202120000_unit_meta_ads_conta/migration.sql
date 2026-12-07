-- Conta de anúncios (Meta) escolhida pela gestão na tela «Métricas» (02/12/2026). Só TABELA NOVA: nada existente muda.
CREATE TABLE "unit_meta_ads_conta" (
    "unit_id" TEXT NOT NULL,
    "ad_account_id" TEXT NOT NULL,
    "nome" TEXT,
    "moeda" TEXT,
    "escolhido_por" TEXT NOT NULL,
    "escolhido_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unit_meta_ads_conta_pkey" PRIMARY KEY ("unit_id")
);

CREATE UNIQUE INDEX "unit_meta_ads_conta_ad_account_id_key" ON "unit_meta_ads_conta"("ad_account_id");

ALTER TABLE "unit_meta_ads_conta" ADD CONSTRAINT "unit_meta_ads_conta_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
