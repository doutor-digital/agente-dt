-- Imperatriz: os modelos do WhatsApp foram criados pela Kapso com o prefixo curto «imp_» + 6 caracteres aleatórios (`imp_consulta_lembrete_vespera_5avbzs`), e a régua procurava
-- `imperatriz_consulta_lembrete_vespera`. O código novo (nomeDoModeloAprovado) só usa o prefixo curto quando ele está escrito em dados_modelos.prefixoMetaCurto.
-- Só acrescenta uma chave no JSON existente (sem coluna nova, sem DDL), só se ela ainda não existir, só na unidade de prefixo «imperatriz_» (nunca troca um valor existente).
-- rollback: UPDATE "unit_chatwoot" SET "dados_modelos" = "dados_modelos" - 'prefixoMetaCurto' WHERE "prefixo_modelos" = 'imperatriz_';
UPDATE "unit_chatwoot"
SET "dados_modelos" = COALESCE("dados_modelos", '{}'::jsonb) || '{"prefixoMetaCurto": "imp_"}'::jsonb
WHERE "prefixo_modelos" = 'imperatriz_'
  AND NOT (COALESCE("dados_modelos", '{}'::jsonb) ? 'prefixoMetaCurto');
