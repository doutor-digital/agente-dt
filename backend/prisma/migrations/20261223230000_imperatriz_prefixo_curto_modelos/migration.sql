-- Imperatriz: os modelos do WhatsApp foram criados pela Kapso com o prefixo curto «imp_» + 6 caracteres aleatórios (`imp_consulta_lembrete_vespera_5avbzs`), e a régua procurava
-- `imperatriz_consulta_lembrete_vespera`. O código novo (nomeDoModeloAprovado) só usa o prefixo curto quando ele está escrito em dados_modelos.prefixoMetaCurto.
-- Só acrescenta uma chave no JSON existente (sem coluna nova, sem DDL), só se ela ainda não existir, só na unidade doutor-hernia-imperatriz (nunca troca um valor existente).
-- Conferido em produção (SELECT, 23/12/2026): unit_chatwoot dela tem prefixo_modelos = 'imperatriz_' e dados_modelos sem a chave; 1 linha afetada.
-- rollback: UPDATE "unit_chatwoot" SET "dados_modelos" = "dados_modelos" - 'prefixoMetaCurto' WHERE "unit_id" IN (SELECT "id" FROM "units" WHERE "slug" = 'doutor-hernia-imperatriz');
UPDATE "unit_chatwoot"
SET "dados_modelos" = COALESCE("dados_modelos", '{}'::jsonb) || '{"prefixoMetaCurto": "imp_"}'::jsonb
WHERE "unit_id" IN (SELECT "id" FROM "units" WHERE "slug" = 'doutor-hernia-imperatriz')
  AND NOT (COALESCE("dados_modelos", '{}'::jsonb) ? 'prefixoMetaCurto');
