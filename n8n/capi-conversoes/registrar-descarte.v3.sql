-- v3: Purchase descartado por falta de clique TAMBEM reserva o event_id (status 'descartado').
--
-- Sem isso, o descarte nao reserva nada: se o paciente em tratamento clicar num anuncio DEPOIS,
-- o rastreio grava o ctwa_clid no cartao, o webhook volta, e sai um Purchase atribuido a um clique
-- POSTERIOR a venda (caso real: Imperatriz, lead 30114439 — venda descartada em 24/11 sem clique,
-- clique em 30/11 12:35, Purchase em 30/11 12:41). O 'Reservar envio' so devolve a linha de quem
-- esta 'falhou', 'simulado' ou 'reservado' ha mais de 1 h, entao 'descartado' trava para sempre.
-- Só Purchase: Lead/Qualified/AddToCart/InitiateCheckout com o clique novo continuam sendo
-- eventos legitimos daquele clique.
WITH descarte AS (
  INSERT INTO capi_descartes (motivo, event_name, kommo_lead_id, telefone, pipeline_id, detalhe)
  VALUES ($1,$2,$3,$4,$5,$6::jsonb)
  RETURNING 1
)
INSERT INTO capi_envios (event_id, event_name, unidade, kommo_lead_id, status)
SELECT $7::text, $2::text, $8::text, $3::text, 'descartado'
 WHERE $1::text = 'sem_ctwa_clid'
   AND $2::text = 'Purchase'
   AND NULLIF($7::text, '') IS NOT NULL
ON CONFLICT (event_id) DO NOTHING;
