-- Registro da montagem de contexto: UMA coluna nula em llm_calls (sem default, sem índice, sem chave estrangeira: não reescreve a tabela grande).
-- Fica numa migration SÓ DELA: cada migration é uma transação, então a trava ACCESS EXCLUSIVE do ALTER só existe durante o próprio ALTER, e, se as tentativas
-- acabarem, nada mais ficou pela metade.
--
-- O ALTER pede ACCESS EXCLUSIVE em `llm_calls` (uma linha por chamada ao modelo, gravada a cada turno). Se uma transação longa a estiver segurando, o ALTER
-- entra na fila e TODA leitura/gravação nova na tabela fica atrás dele (pode esgotar o pool de conexões). Desistir de primeira também é ruim: a migration falhada
-- deixa o `migrate deploy` em P3009 e QUALQUER boot para, inclusive o da imagem antiga. Por isso o laço tenta de novo DENTRO da migration: até 12 tentativas,
-- cada uma esperando no máximo 2 s a trava (SET LOCAL lock_timeout) e dormindo 3 s entre elas (~1 min no total). Cada tentativa é uma subtransação
-- (BEGIN ... EXCEPTION): ao falhar é desfeita e SOLTA a trava, então nada fica segurado enquanto o laço dorme (esta migration não toca em mais nada).
--
-- Medido num Postgres 16 descartável (prisma migrate deploy):
--   (a) sem trava: aplica na hora.
--   (b) trava de 12 s em llm_calls que solta no meio: a migration espera e aplica sozinha, sem migration marcada como falhada.
--   (c) trava que dura além das 12 tentativas (~58 s medidos): a migration FALHA com P3018 (55P03, lock timeout), o banco fica como estava (sem a coluna, nada pela metade) e a linha desta migration em
--       _prisma_migrations fica «falhada» (finished_at nulo, rolled_back_at nulo). A partir daí o `migrate deploy` seguinte (e o boot, que o roda antes do node)
--       para em P3009 até alguém rodar, com a trava já solta:
--         pnpm exec prisma migrate resolve --rolled-back 20261210120100_llm_calls_contexto_registro_id
--       (d) depois desse comando o `migrate deploy` aplica sozinho (o script é idempotente). SEM o comando, não reaplica.
--   Não dá para «pular» a coluna em silêncio: o Prisma Client lista todas as colunas do modelo em todo SELECT de llm_calls, então a coluna faltando derrubaria toda chamada ao modelo.
DO $$
DECLARE tentativa integer := 0;
BEGIN
  LOOP
    tentativa := tentativa + 1;
    BEGIN
      SET LOCAL lock_timeout = '2s';
      ALTER TABLE "llm_calls" ADD COLUMN IF NOT EXISTS "contexto_registro_id" TEXT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF tentativa >= 12 THEN RAISE; END IF;
      PERFORM pg_sleep(3);
    END;
  END LOOP;
END $$;
