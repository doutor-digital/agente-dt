-- Janela de envio de follow-up/resgate da régua do CRM POR UNIDADE (decisão do João, 24/12/2026): a rede da Suzanne (9 unidades) fecha sábado e domingo; follow-up e resgate só saem
-- de segunda a sexta, 07–21 h (fuso da unidade), sem feriado nacional. Lembrete e confirmação de consulta/sessão, cobrança do sinal e notas internas NÃO usam esta janela.
--
-- RISCO: BAIXO. 1 coluna JSONB NULA (aditiva, sem padrão, sem NOT NULL, sem reescrita de tabela) + um UPDATE de configuração em até 9 linhas de unit_chatwoot (as unidades da Suzanne
-- que TÊM linha: 8 hoje, Porto ainda não tem), só onde a coluna ainda está nula. O efeito do UPDATE é RESTRINGIR envio proativo (menos mensagem, nunca mais).
-- A régua do CRM só fala nas unidades em que a chave está ligada (hoje Parauapebas): nela o follow-up deixa de sair no sábado e passa a sair 07–21 h assim que a migration roda.
-- Unidade sem linha em unit_chatwoot não é tocada: a linha criada depois já nasce com a janela (scripts/nova-unidade, kit-unidade/janela-da-rede.ts).
-- Carimbo: posterior e único (o 20261224120000 é o da checklist_clinica, que já rodou em produção).
-- Repetir é seguro (IF NOT EXISTS; o UPDATE só toca coluna nula).
-- rollback: UPDATE "unit_chatwoot" SET "regua_janela" = NULL WHERE "unit_id" IN (SELECT "id" FROM "units" WHERE "slug" IN ('doutor-hernia-acailandia','doutor-hernia-araguaina','doutor-hernia-balsas','doutor-hernia-canaa','doutor-hernia-imperatriz','doutor-hernia-maraba','doutor-hernia-parauapebas','doutor-hernia-porto','doutor-hernia-rioverde')); -- e, só depois de reverter o código: ALTER TABLE "unit_chatwoot" DROP COLUMN "regua_janela";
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
