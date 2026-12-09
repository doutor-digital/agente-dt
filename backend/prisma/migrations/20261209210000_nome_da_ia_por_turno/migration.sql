-- Nome da IA por faixa de horário local da unidade (pedido da Dra. Luana, Tatuí, 08/12).
-- Nasce NULL em todas as unidades: sem configuração e sem a automação `nome-por-turno` ligada,
-- nada muda. Nullable e sem default, então não reescreve a tabela.
ALTER TABLE "units" ADD COLUMN IF NOT EXISTS "persona_agent_turnos" JSONB;
