-- O que está carregado hoje em units.pipeline_intents.organizacao_ia (SÓ LEITURA; rode com default_transaction_read_only=on).
-- `parametros_confirmados` ausente ou false = a automação NÃO roda (nem em seco).
select slug, jsonb_pretty(pipeline_intents -> 'organizacao_ia') as parametros from units where slug in ('doutor-hernia-salto', 'doutor-hernia-tatui') order by slug;
