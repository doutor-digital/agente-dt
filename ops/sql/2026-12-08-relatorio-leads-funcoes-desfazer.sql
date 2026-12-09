-- Desfaz 2026-12-08-relatorio-leads-funcoes.sql: apaga SÓ as duas funções de leitura da tela «Relatórios». Nenhum dado do Chatwoot é tocado.
-- A tela passa a responder «a leitura do CRM não tem a função» (503) até alguém reaplicar o arquivo.
DROP FUNCTION IF EXISTS public.relatorio_leads(integer, date, date);
DROP FUNCTION IF EXISTS public.relatorio_leads_inicio(integer);
