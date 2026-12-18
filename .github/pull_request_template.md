<!-- Modelo de PR (E2 do plano de segurança, 17/12/2026). Apague o que não se aplica, mas NÃO apague as 5 seções. -->

## O que muda
<!-- 1 a 3 linhas, em português simples. -->

## Nível de risco: BAIXO | MÉDIO | ALTO | CRÍTICO
<!-- Escolha UM e diga o motivo em 1 linha.
BAIXO: só acrescenta (tela, rota nova, coluna nullable/com DEFAULT, índice CONCURRENTLY).
MÉDIO: backfill/UPDATE com WHERE, índice sem CONCURRENTLY, muda default, mexe em fluxo que fala com paciente.
ALTO: trava ou quebra o código no ar (ALTER TYPE, SET NOT NULL, RENAME, ADD CONSTRAINT sem NOT VALID, DROP COLUMN).
CRÍTICO: perde dado (DROP TABLE, TRUNCATE, DELETE/UPDATE em massa) ou mexe em dinheiro/nota fiscal.
ALTO/CRÍTICO: só mescla com o «pode» do João registrado + etiqueta `banco-aprovado-joao` + bloco `-- rollback:` no SQL. -->
Motivo:

## ANTES → DEPOIS
- ANTES:
- DEPOIS:

## O que pode quebrar em produção
<!-- Quem depende disso? Quantas linhas/tabelas/unidades (MEDIDO em prod, não chutado)? Quanto tempo trava? A versão velha aguenta o banco novo (deploy start-first)? -->

## Rollback
<!-- É reversível? Como (reverter o PR / imagem anterior no Swarm / SQL de volta / restaurar zz_bkp_* ou backup) e quanto tempo leva. Receita: docs/rollback.md -->

## Prova
<!-- Testes rodados (com número), check verde, e o que vai ser medido em produção depois (contagem no banco, grep no log). -->

<!-- Banco: toca backend/prisma/migrations/**? O check `guarda-migration` comenta o nível por arquivo. -->
