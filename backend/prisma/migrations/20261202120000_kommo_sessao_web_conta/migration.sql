-- Disjuntor da sessão web do Kommo por conta (expand: tabela nova, nada que já existe muda).
-- Linha só nasce quando o Kommo recusa a sessão (401/403); `morta_desde` nulo = conta viva de novo.
CREATE TABLE "kommo_sessao_web_conta" (
  "unit_id"         TEXT NOT NULL,
  "slug"            TEXT NOT NULL,
  "morta_desde"     TIMESTAMP(3),
  "ultimo_erro"     TEXT,
  "ultimo_teste_em" TIMESTAMP(3),
  "voltou_em"       TIMESTAMP(3),
  "updated_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kommo_sessao_web_conta_pkey" PRIMARY KEY ("unit_id")
);
