-- «Sofia escolhe o modelo» (#731): a função de LEITURA que conta quantos modelos (mensagens de modelo aprovado do WhatsApp) o CRM já mandou a um CONTATO.
--
-- POR QUE O BANCO E NÃO A API: no Chatwoot 4.19.1 a API de mensagens (`_message.json.jbuilder`) devolve só `content_attributes`; o `additional_attributes` (onde mora o `template_params`
-- de todo modelo que o agente manda) NUNCA sai pela API. Contar pela API dava sempre 0 e o limite por paciente não barrava ninguém. O banco tem o dado, e `whatsapp-modelos-crm.ts`
-- já o lê assim (`additional_attributes->'template_params'`) pelo mesmo usuário só-leitura.
--
-- Quem aplica: o João, UMA vez, no banco `chatwoot` como dono (usuário `chatwoot`). O agente lê por `agente_metricas_leitura` (CHATWOOT_DB_LEITURA_URL), que NÃO tem permissão em tabela nenhuma de
-- conversa, contato ou mensagem: a leitura passa só por funções SECURITY DEFINER, igual a `metricas_modelos_dia` e `relatorio_leads`.
--
--   docker exec -i $(docker ps -qf name=chatwoot_postgres) psql -U chatwoot -d chatwoot -v ON_ERROR_STOP=1 < ops/sql/2026-12-11-modelos-do-contato.sql
--
-- Desfazer: ops/sql/2026-12-11-modelos-do-contato-desfazer.sql (só apaga a função; nenhum dado do Chatwoot é tocado).
--
-- SÓ LEITURA: nenhum INSERT/UPDATE/DELETE. Devolve DOIS NÚMEROS (nada de texto, telefone ou nome): quantos modelos saíram para o contato desde `p_corte_curto` e desde `p_corte_longo`
-- (`p_corte_curto` deve ser >= `p_corte_longo`), em TODAS as conversas dele na conta, de qualquer caixa e de qualquer origem (régua, tarefa, disparo, Sofia). Conta também o que falhou na
-- entrega (na dúvida, conta). Nota privada e mensagem recebida nunca contam.
--
-- O QUE É «MODELO» AQUI: SÓ `message_type = 1` (saída) com `template_params` OBJETO em `additional_attributes` (é o que o Chatwoot 4.19.1 grava em `message_builder.rb:152` quando o agente
-- manda `POST conversations/:id/messages` com `template_params`: régua, tarefas, disparo e a própria Sofia). O `message_type = 3` NÃO é modelo: no 4.19.1 é a mensagem AUTOMÁTICA do próprio
-- Chatwoot (fora do expediente, saudação, pesquisa de satisfação, coleta de e-mail, resolução automática). Contá-lo barraria por 3 dias quem escreveu à noite, o público deste recurso.
-- Limite conhecido: a campanha nativa do Chatwoot manda modelo sem gravar mensagem e não entra na conta (hoje não é usada).
--
-- FUSO: `created_at` do Chatwoot é UTC SEM fuso, e os dois cortes entram como UTC sem fuso (o agente manda `Date` em UTC).

CREATE OR REPLACE FUNCTION public.modelos_do_contato(p_conta integer, p_contato integer, p_corte_curto timestamp, p_corte_longo timestamp)
 RETURNS TABLE(em_curto integer, em_longo integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT (count(*) FILTER (WHERE m.created_at >= p_corte_curto))::integer,
         count(*)::integer
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id AND c.account_id = m.account_id
   WHERE m.account_id = p_conta
     AND c.contact_id = p_contato
     AND m.created_at >= LEAST(p_corte_curto, p_corte_longo)
     AND m.private = false
     AND m.message_type = 1
     AND jsonb_typeof(m.additional_attributes::jsonb -> 'template_params') = 'object'
$function$;

-- Só o usuário de leitura do agente chama (e o dono). Ninguém mais.
REVOKE ALL ON FUNCTION public.modelos_do_contato(integer, integer, timestamp, timestamp) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.modelos_do_contato(integer, integer, timestamp, timestamp) TO agente_metricas_leitura;
