-- Número, WABA e prefixo de modelos POR CAIXA (opcionais) — a caixa 10 «WhatsApp anúncios · 94 8442-0153» de Parauapebas é de OUTRA WABA.
-- Migration aditiva: 4 colunas anuláveis em `unit_chatwoot_caixa`. NULL = vale o da unidade (`unit_chatwoot`), o comportamento de sempre:
-- nenhuma caixa existente muda até alguém gravar um valor (ops/sofia-0153-joao.sh). Repetir é seguro (IF NOT EXISTS).
ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "kapso_phone_number_id" TEXT;
ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "waba_id" TEXT;
ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "prefixo_modelos" TEXT;
-- Automações POR CAIXA (opcional): NULL = todas as da unidade (as caixas de sempre ficam IGUAIS); lista JSON de ids = só essas rodam na caixa.
-- jsonb e não TEXT[]: o Prisma não distingue NULL de lista vazia numa lista escalar, e «vazia» (nada roda) e «sem restrição» (tudo roda) são opostos.
ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "automacoes" JSONB;
