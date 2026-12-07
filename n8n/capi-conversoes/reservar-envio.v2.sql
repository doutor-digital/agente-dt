-- Reserva ANTES de chamar a Meta: o event_id é UNIQUE, então dois webhooks
-- para o mesmo lead não viram duas conversões. Conversão duplicada infla o
-- ROAS e envenena a otimização da campanha.
--
-- O DO UPDATE devolve a linha de novo quando a tentativa anterior FALHOU, ou
-- quando ficou pendurada em 'reservado' há mais de uma hora (execução morreu
-- no meio). 'enviado' nunca é devolvido: o que saiu, saiu uma vez só.
-- reservado_em NÃO é atualizado de propósito — é o marco da primeira tentativa.
INSERT INTO capi_envios
  (event_id, event_name, unidade, pixel_id, ctwa_clid, telefone, kommo_lead_id, wamid, valor, status)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'reservado')
ON CONFLICT (event_id) DO UPDATE
   SET status = 'reservado'
 WHERE capi_envios.status = 'falhou'
    OR capi_envios.status = 'simulado'   -- ensaio seco NAO queima o envio
    OR (capi_envios.status = 'reservado'
        AND capi_envios.reservado_em < now() - interval '1 hour')
RETURNING event_id;