-- Override por unidade de como chamar quem atende (padrão continua "fisioterapeuta").
-- NULL = comportamento de hoje, para as 17 unidades. Pedido da Dra. Luana (Salto), 05/12/2026.
ALTER TABLE "units" ADD COLUMN "professional_title" TEXT;
