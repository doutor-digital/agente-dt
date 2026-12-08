-- Modelo fixo da mensagem de confirmação do agendamento, por unidade (marcadores {data}, {hora}, {valor}).
-- NULL = a confirmação de hoje, para todas as unidades. Pedido da Dra. Luana (Salto e Tatuí), 07/12/2026.
-- Só cria a coluna: nenhuma unidade muda até alguém gravar um modelo (ops/sql/2026-12-08-modelo-confirmacao-salto-tatui.sql).
ALTER TABLE "units" ADD COLUMN "confirmation_template" TEXT;
