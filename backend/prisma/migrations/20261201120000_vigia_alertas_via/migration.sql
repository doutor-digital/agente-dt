-- Vigia dos canais (fase 2): por onde saiu o último aviso do problema ('grupo' = WhatsApp, 'telegram' = Telegram do João).
-- Coluna nova, anulável, sem valor padrão: nada que já lê a tabela muda (expand; nenhum contract).
ALTER TABLE "vigia_alertas" ADD COLUMN "ultimo_aviso_via" TEXT;
