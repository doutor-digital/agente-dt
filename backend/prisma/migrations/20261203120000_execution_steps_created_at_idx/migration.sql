-- Índice por data em execution_steps (1,27 milhão de linhas, 876 MB): a leitura "passos" do radar de erros (radar-erros-banco.ts) parte dos
-- passos pela janela de created_at. Sem ele o planner partia dos traces e fazia ~19 mil buscas aleatórias por pedaço: 28,8 s com as páginas
-- frias (estourava o statement_timeout de 25 s, 57014).
--
-- Produção JÁ TEM este índice (criado à mão com CONCURRENTLY em 03/12/2026): aqui o IF NOT EXISTS vira no-op. Em banco novo a tabela é
-- pequena e o CONCURRENTLY não trava escrita. Precisa ser a ÚNICA instrução do arquivo: CONCURRENTLY não roda dentro de transação, e o
-- Prisma manda o arquivo inteiro de uma vez. (Se um CONCURRENTLY for interrompido ele deixa um índice INVALID e o IF NOT EXISTS não o
-- refaz: confira `pg_index.indisvalid` e apague/recrie.)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "execution_steps_created_at_idx" ON "execution_steps"("created_at");
