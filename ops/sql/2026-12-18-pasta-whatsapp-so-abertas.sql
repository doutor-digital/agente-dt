-- 18/12/2026 — CRM (Chatwoot, conta 1): a pasta «WhatsApp» de cada pessoa só filtrava `inbox_id in [caixas de WhatsApp]`, SEM status. O chip «Tudo» (que clica em
-- «Limpar filtros» e volta para a pasta) mostrava as conversas ARQUIVADAS junto com as abertas. Este script faz o MESMO conserto que o menu.js faz sozinho quando a pessoa
-- clica em «WhatsApp» (PR fix/crm-pasta-whatsapp-so-abertas): acrescenta a condição «status = aberta» à consulta e põe o operador «and» na primeira condição.
-- Serve para quem NÃO clica no botão e para não esperar cada pessoa abrir o CRM. Se o João preferir, não precisa rodar: o menu.js corrige cada pasta na 1ª vez que a pessoa clica.
--
-- Alvo: custom_filters 137 (user 13), 138 (user 5) e 139 (user 4), conta 1 — medidos em produção em 18/12/2026: 181 caracteres de consulta e nenhum status.
-- NÃO rodar sem o «sim» do João. Antes de rodar, rode o PASSO 0 (só leitura) e guarde a saída: é a cópia do `query` antigo (o desfazer também a lê do backup abaixo).
--
-- Como rodar (o banco do Chatwoot, como dono; sem `-i` dentro de `bash -s`: mande o arquivo e redirecione):
--   scp este.sql root@189.24.45.241:/tmp/ && ssh root@189.24.45.241 \
--     'C=$(docker ps -qf name=chatwoot_postgres | head -1); docker exec -i "$C" psql -U chatwoot -d chatwoot -v ON_ERROR_STOP=1 < /tmp/2026-12-18-pasta-whatsapp-so-abertas.sql'
--
-- Para DESFAZER: ops/sql/2026-12-18-pasta-whatsapp-so-abertas-desfazer.sql (volta o `query` guardado em backup_custom_filters_whatsapp_20261218).
-- ABORTAR É O ESPERADO se UMA das 3 pastas fugir do formato (já mexida, já corrigida, ainda com a Treinamento): nada é alterado e o menu.js cuida dela no clique. Não adapte o script à mão sem olhar o PASSO 0.
-- Risco: BAIXO. Só 3 linhas de uma tabela de preferência de tela; nenhuma conversa, contato ou mensagem é tocada; o desfazer devolve o texto original.

-- PASSO 0 — só leitura: a cópia do `query` antigo (guarde a saída antes de seguir)
select id, account_id, user_id, name, query::text as query_antigo, length(query::text) as tamanho
from custom_filters where id in (137, 138, 139) order by id;

begin;

-- 1) Guarda de pré-condições. Qualquer falha dá RAISE e NADA é alterado (nem o backup).
do $$
declare
  r record;
  n int := 0;
  f jsonb;
begin
  if (select data_type from information_schema.columns where table_name = 'custom_filters' and column_name = 'query') is distinct from 'jsonb' then
    raise exception 'custom_filters.query não é jsonb — nada foi alterado';
  end if;
  if to_regclass('backup_custom_filters_whatsapp_20261218') is not null then
    raise exception 'backup_custom_filters_whatsapp_20261218 já existe: este script já rodou (ou alguém mexeu) — confira à mão; nada foi alterado';
  end if;
  for r in select id, account_id, name, query from custom_filters where id in (137, 138, 139) order by id loop
    n := n + 1;
    if r.account_id <> 1 then
      raise exception 'pasta % não é da conta 1 (conta %) — nada foi alterado', r.id, r.account_id;
    end if;
    if r.name !~* 'whatsapp' then
      raise exception 'pasta % se chama «%», não «WhatsApp» — nada foi alterado', r.id, r.name;
    end if;
    -- só o formato que o menu.js criou: 1 condição, inbox_id «igual a», sem operador e sem nenhuma condição de status
    if jsonb_typeof(r.query -> 'payload') is distinct from 'array' or jsonb_array_length(r.query -> 'payload') <> 1 then
      raise exception 'pasta % não tem exatamente 1 condição (já mexida? já corrigida?) — nada foi alterado', r.id;
    end if;
    f := r.query -> 'payload' -> 0;
    if f ->> 'attribute_key' is distinct from 'inbox_id' or f ->> 'filter_operator' is distinct from 'equal_to' or jsonb_typeof(f -> 'values') is distinct from 'array' then
      raise exception 'pasta % não está no formato esperado (inbox_id igual a [caixas]) — nada foi alterado', r.id;
    end if;
    if f -> 'query_operator' is distinct from 'null'::jsonb then
      raise exception 'pasta % tem operador na 1ª condição — nada foi alterado', r.id;
    end if;
    -- a caixa de Treinamento não pode estar no filtro: o menu.js só tira esse id de pasta de 1 condição, e este script a deixaria com 2
    if exists (select 1 from inboxes i where i.account_id = r.account_id and i.name ilike '%treinamento%' and i.id in (select (jsonb_array_elements_text(f -> 'values'))::bigint)) then
      raise exception 'pasta % ainda leva a caixa de Treinamento: deixe o menu.js consertar (ele tira a Treinamento e põe o status no mesmo PATCH) — nada foi alterado', r.id;
    end if;
  end loop;
  if n <> 3 then
    raise exception 'esperava achar as 3 pastas (137, 138, 139) e achei % — nada foi alterado', n;
  end if;
end $$;

-- 2) A cópia do que está agora (fica no banco; o desfazer lê daqui).
create table backup_custom_filters_whatsapp_20261218 as
  select id, account_id, user_id, name, query, updated_at from custom_filters where id in (137, 138, 139);

-- 3) O conserto: 1ª condição ganha o operador «and»; entra «status = aberta» (o mesmo formato que o menu.js grava).
update custom_filters
set query = jsonb_build_object('payload', jsonb_build_array(
      jsonb_set(query -> 'payload' -> 0, '{query_operator}', '"and"'::jsonb),
      '{"attribute_key":"status","attribute_model":"standard","filter_operator":"equal_to","values":["open"],"query_operator":null,"custom_attribute_type":""}'::jsonb
    )),
    updated_at = now()
where id in (137, 138, 139);

-- 4) Conferência: deve mostrar 3 linhas, 2 condições cada, a 2ª = status.
select id, user_id, jsonb_array_length(query -> 'payload') as condicoes, query -> 'payload' -> 1 ->> 'attribute_key' as segunda, query -> 'payload' -> 1 -> 'values' as valores
from custom_filters where id in (137, 138, 139) order by id;

commit;
