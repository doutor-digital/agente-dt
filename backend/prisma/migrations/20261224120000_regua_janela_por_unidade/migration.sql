-- Janela de envio de follow-up/resgate da régua do CRM POR UNIDADE (decisão do João, 24/12/2026): a rede da Suzanne (9 unidades) fecha sábado e domingo; follow-up e resgate só saem
-- de segunda a sexta, 07–21 h (fuso da unidade), sem feriado nacional. Lembrete e confirmação de consulta/sessão, cobrança do sinal e notas internas NÃO usam esta janela.
--
-- RISCO: BAIXO. 1 coluna JSONB NULA (aditiva, sem padrão, sem NOT NULL, sem reescrita de tabela) + um UPDATE de no máximo 9 linhas de configuração (unit_chatwoot das 9 unidades da Suzanne),
-- só onde a coluna ainda está nula. O efeito do UPDATE é RESTRINGIR envio proativo (menos mensagem, nunca mais), e a régua do CRM só fala nas unidades em que a chave está ligada.
-- Unidade sem linha em unit_chatwoot não é tocada (a régua não roda nela): ao criar a linha, gravar `regua_janela` junto.
-- ROLLBACK (volta a janela de sempre; o código ignora coluna nula):
--   UPDATE "unit_chatwoot" SET "regua_janela" = NULL WHERE "unit_id" IN (SELECT "id" FROM "units" WHERE "slug" IN (<os 9 slugs abaixo>));
--   (e, se quiser desfazer a coluna: ALTER TABLE "unit_chatwoot" DROP COLUMN "regua_janela"; — só depois de desfazer o código)
-- Repetir é seguro (IF NOT EXISTS; o UPDATE só toca coluna nula).
ALTER TABLE "unit_chatwoot" ADD COLUMN IF NOT EXISTS "regua_janela" JSONB;

UPDATE "unit_chatwoot"
SET "regua_janela" = '{"dias": [1, 2, 3, 4, 5], "inicio": 7, "fim": 21, "feriados": true}'::jsonb
WHERE "regua_janela" IS NULL
  AND "unit_id" IN (
    SELECT "id" FROM "units"
    WHERE "slug" IN (
      'doutor-hernia-acailandia',
      'doutor-hernia-araguaina',
      'doutor-hernia-balsas',
      'doutor-hernia-canaa',
      'doutor-hernia-imperatriz',
      'doutor-hernia-maraba',
      'doutor-hernia-parauapebas',
      'doutor-hernia-porto',
      'doutor-hernia-rioverde'
    )
  );
