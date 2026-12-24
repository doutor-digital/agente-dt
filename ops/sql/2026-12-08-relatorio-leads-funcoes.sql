-- Tela «Relatórios» do CRM (Doutor Digital Atende): as duas funções de LEITURA que o agente usa no Postgres do Chatwoot.
--
-- Quem aplica: o João, UMA vez, no banco `chatwoot` como dono (usuário `chatwoot`). O agente lê por `agente_metricas_leitura` (CHATWOOT_DB_LEITURA_URL),
-- que NÃO tem permissão em tabela nenhuma de conversa, contato ou mensagem: a leitura passa só por funções SECURITY DEFINER, igual a `metricas_modelos_dia`.
--
--   docker exec -i $(docker ps -qf name=chatwoot_postgres) psql -U chatwoot -d chatwoot -v ON_ERROR_STOP=1 < ops/sql/2026-12-08-relatorio-leads-funcoes.sql
--
-- Desfazer: ops/sql/2026-12-08-relatorio-leads-funcoes-desfazer.sql (só apaga as duas funções; nada de dado do Chatwoot é tocado).
--
-- SÓ LEITURA: nenhum INSERT/UPDATE/DELETE aqui dentro. As funções não devolvem telefone, e-mail nem texto de mensagem: só o que a tela mostra
-- (hora de entrada, nome do contato, caixa, etapa, atendente) mais os fatos que o servidor usa para separar «lead novo» de «retorno».
--
-- FUSO: `created_at` do Chatwoot é UTC SEM fuso. A conversão certa é `(created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Belem'` (primeiro diz «isto é UTC»,
-- depois mostra em Belém). Só `AT TIME ZONE 'America/Belem'` trataria o valor como hora de Belém e SOMARIA 3 h (em 07/12/2026 deu 29 leads em vez de 37).
-- O filtro por dia usa os limites do dia de Belém convertidos para UTC (usa o índice de `created_at`).

-- as colunas desta função mudaram durante a revisão (kommo_criado_em virou texto, criada_em saiu): se uma versão anterior já foi aplicada, o CREATE OR REPLACE
-- recusaria trocar o tipo de retorno. O DROP é só desta função (e dá para repetir o arquivo quantas vezes for preciso); o GRANT no fim devolve a permissão.
DROP FUNCTION IF EXISTS public.relatorio_leads(integer, date, date);

CREATE OR REPLACE FUNCTION public.relatorio_leads(p_conta integer, p_de date, p_ate date)
 RETURNS TABLE(
   id integer,
   t text,                 -- entrada (criação da conversa), hora de Belém: 'YYYY-MM-DD HH24:MI'
   u text,                 -- última atividade, hora de Belém
   nome text,
   canal_id integer,
   canal_tipo text,        -- 'Channel::Whatsapp' | 'Channel::Instagram' | 'Channel::FacebookPage'
   canal_nome text,
   etapa text,
   atendente text,
   anuncio boolean,        -- conversa com a etiqueta «anuncio»
   kommo boolean,          -- contato trazido do Kommo (kommo_lead_id no contato ou etiqueta kommo-*)
   kommo_criado_em text,   -- dia em que o lead nasceu no Kommo, 'YYYY-MM-DD' (no contato vem como texto 'DD/MM/AAAA', só o dia); NULL se não traz ou não é uma data legível
   anterior boolean        -- o contato já tinha OUTRA conversa mais antiga na conta, em QUALQUER caixa (inclui o histórico antigo importado em caixa API: quem já conversou antes é retorno)
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT c.id,
         to_char((c.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'America/Belem', 'YYYY-MM-DD HH24:MI'),
         to_char((COALESCE(c.last_activity_at, c.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'America/Belem', 'YYYY-MM-DD HH24:MI'),
         COALESCE(k.name, ''),
         i.id,
         i.channel_type,
         COALESCE(i.name, ''),
         NULLIF(btrim(c.custom_attributes->>'etapa'), ''),
         NULLIF(btrim(us.name), ''),
         EXISTS (SELECT 1 FROM taggings g JOIN tags tg ON tg.id = g.tag_id
                  WHERE g.taggable_type = 'Conversation' AND g.taggable_id = c.id AND g.context = 'labels' AND tg.name = 'anuncio'),
         (k.custom_attributes ? 'kommo_lead_id')
           OR EXISTS (SELECT 1 FROM taggings g JOIN tags tg ON tg.id = g.tag_id
                       WHERE g.taggable_type = 'Contact' AND g.taggable_id = k.id AND g.context = 'labels' AND tg.name LIKE 'kommo-%'),
         CASE WHEN k.custom_attributes->>'kommo_criado_em' ~ '^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/[0-9]{4}$'
              THEN substr(k.custom_attributes->>'kommo_criado_em', 7, 4) || '-' || substr(k.custom_attributes->>'kommo_criado_em', 4, 2) || '-' || substr(k.custom_attributes->>'kommo_criado_em', 1, 2) END,
         EXISTS (SELECT 1 FROM conversations p
                  WHERE p.account_id = c.account_id AND p.contact_id = c.contact_id AND p.id <> c.id
                    AND (p.created_at, p.id) < (c.created_at, c.id))
    FROM conversations c
    JOIN inboxes i ON i.id = c.inbox_id AND i.account_id = c.account_id
    JOIN contacts k ON k.id = c.contact_id
    LEFT JOIN users us ON us.id = c.assignee_id
   WHERE c.account_id = p_conta
     AND i.channel_type IN ('Channel::Whatsapp', 'Channel::Instagram', 'Channel::FacebookPage')
     -- conversa aberta pelo lembrete de consulta em que o paciente ainda não falou (etiqueta `lembrete-consulta`, tirada na 1ª mensagem dele) não é lead
     AND NOT EXISTS (SELECT 1 FROM taggings g JOIN tags tg ON tg.id = g.tag_id
                      WHERE g.taggable_type = 'Conversation' AND g.taggable_id = c.id AND g.context = 'labels' AND tg.name = 'lembrete-consulta')
     AND c.created_at >= ((p_de::timestamp AT TIME ZONE 'America/Belem') AT TIME ZONE 'UTC')
     AND c.created_at <  (((p_ate + 1)::timestamp AT TIME ZONE 'America/Belem') AT TIME ZONE 'UTC')
   ORDER BY c.created_at DESC, c.id DESC
   LIMIT 20001
$function$;

-- O dia (Belém) da conversa mais antiga das caixas que contam: a tela não compara com período anterior que começa antes disto (enganaria).
CREATE OR REPLACE FUNCTION public.relatorio_leads_inicio(p_conta integer)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT to_char((min(c.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'America/Belem', 'YYYY-MM-DD')
    FROM conversations c
    JOIN inboxes i ON i.id = c.inbox_id AND i.account_id = c.account_id
   WHERE c.account_id = p_conta
     AND i.channel_type IN ('Channel::Whatsapp', 'Channel::Instagram', 'Channel::FacebookPage')
$function$;

-- Só o usuário de leitura do agente chama (e o dono). Ninguém mais.
REVOKE ALL ON FUNCTION public.relatorio_leads(integer, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.relatorio_leads_inicio(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.relatorio_leads(integer, date, date) TO agente_metricas_leitura;
GRANT EXECUTE ON FUNCTION public.relatorio_leads_inicio(integer) TO agente_metricas_leitura;
