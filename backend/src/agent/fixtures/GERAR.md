# checkpoint-legado-lg1.4.21.json

Linhas das tabelas `checkpoints`, `checkpoint_blobs` e `checkpoint_writes` gravadas pelo LangGraph **antigo**
(`@langchain/langgraph` 1.4.21 + `@langchain/langgraph-checkpoint-postgres` 1.0.6, esquema v4 = o de produção em 03/12/2026).
Duas conversas sintéticas (sem dado de paciente): `unit-fixture-lead-1` (dois turnos, com ferramenta) e
`unit-fixture-lead-2` (turno que caiu no meio, com escrita pendente). Usado por `../checkpoint-legado.pg.test.ts`.

Para regerar: o gerador está em `gerar-checkpoint-legado.ts.txt` (extensão `.txt` para o tsc e a suíte não o pegarem).
Precisa rodar num checkout com as versões ANTIGAS instaladas (ex.: o commit `f3b0798d`) e um Postgres vazio:
copie para `backend/zz-gerar.ts`, rode `DB=postgresql://... pnpm exec tsx zz-gerar.ts <saida.json>` e apague a cópia.
Só regere se o esquema legado mudar de definição — o ponto do arquivo é ser uma fotografia do que a versão antiga gravou.
