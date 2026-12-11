-- Desfaz 2026-12-11-modelos-do-contato.sql: apaga SÓ a função de leitura. Nenhum dado do Chatwoot é tocado.
-- Sem ela, a «Sofia escolhe o modelo» não consegue contar os modelos do paciente e NÃO MANDA nada (fecha), por desenho.
DROP FUNCTION IF EXISTS public.modelos_do_contato(integer, integer, timestamp, timestamp);
