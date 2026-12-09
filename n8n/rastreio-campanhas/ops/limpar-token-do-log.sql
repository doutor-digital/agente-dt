-- NÃO FOI EXECUTADO. Quem roda é o João, no banco n8n_rastreio (VPS 89.116.214.130, container postgres_postgres).
--   docker exec -i $(docker ps --format "{{.Names}}" | grep ^postgres_postgres) psql -U postgres -d n8n_rastreio -v ON_ERROR_STOP=1 < limpar-token-do-log.sql
--
-- O que apaga: SÓ a chave `tokenAds` de dentro de `payload.cfg`, nas linhas de ctwa_logs que a têm.
-- Medido em 08/12 (só leitura): 1 linha, id 230136 (07/12, Trauma, etapa kommo, status falha), em 235.907 linhas.
-- Nenhuma outra chave com nome de token/segredo existe em ctwa_logs (varredura recursiva por objeto).
-- O resto do payload (erro, cfg sem o token, ids) fica intacto. Não há o que guardar antes: a única coisa removida é o segredo,
-- e guardar uma cópia dele recriaria o vazamento. Por isso o token de Trauma deve ser GIRADO na Meta (ele ficou em texto puro no banco).
begin;

select count(*) as antes_linhas_com_tokenAds from ctwa_logs where jsonb_typeof(payload #> '{cfg,tokenAds}') = 'string' and length(payload #>> '{cfg,tokenAds}') > 0;      -- esperado: 1

do $$
declare n int;
begin
  select count(*) into n from ctwa_logs where jsonb_typeof(payload #> '{cfg,tokenAds}') = 'string' and length(payload #>> '{cfg,tokenAds}') > 0;
  if n > 5 then raise exception 'esperava ~1 linha com tokenAds, achei % — abortando sem apagar', n; end if;
end $$;

update ctwa_logs
   set payload = payload #- '{cfg,tokenAds}'
 where jsonb_typeof(payload #> '{cfg,tokenAds}') = 'string' and length(payload #>> '{cfg,tokenAds}') > 0;                                                                  -- esperado: UPDATE 1

select count(*) as depois_linhas_com_tokenAds from ctwa_logs where jsonb_typeof(payload #> '{cfg,tokenAds}') = 'string' and length(payload #>> '{cfg,tokenAds}') > 0;      -- esperado: 0
select id, unidade, etapa, status, (payload ? 'cfg') as ainda_tem_cfg from ctwa_logs where id = 230136;           -- cfg continua, sem tokenAds

commit;

-- O UPDATE deixa a versão antiga da linha (com o token) no heap até o vacuum, e nos backups/WAL até rodarem. Por isso o token do Trauma TEM que ser girado na Meta.
vacuum (analyze) ctwa_logs;
