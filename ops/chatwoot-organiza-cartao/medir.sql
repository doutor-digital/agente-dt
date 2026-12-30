-- «Só no papel» de 24 h da automação chatwoot-organiza-cartao (só leitura). No diário, `kommo_lead_id` é o id da CONVERSA do CRM nestas unidades.
-- 0) antes de ligar: alguma caixa com lista de automações ficou de fora? (lista preenchida sem `chatwoot-organiza-cartao` = a caixa não é lida)
select c.caixa_id, u.slug, c.automacoes from unit_chatwoot_caixa c join units u on u.id = c.unit_id where c.caixa_id between 12 and 18 order by 1;

-- 1) conversas lidas pela IA, % que ganharia cada campo e custo, por unidade
with ult as (
  select distinct on (r.unit_id, r.kommo_lead_id) u.slug, r.* from organizacao_ia_registros r
  join units u on u.id = r.unit_id join unit_chatwoot_caixa c on c.unit_id = u.id and c.caixa_id between 12 and 18
  where r.modelo is not null and r.criado_em > now() - interval '24 hours'
  order by r.unit_id, r.kommo_lead_id, r.criado_em desc
)
select slug, count(*) as conversas,
  round(100.0 * count(*) filter (where plano->'mudancas' @> '[{"campo":"cidade"}]') / count(*)) as pct_cidade,
  round(100.0 * count(*) filter (where plano->'mudancas' @> '[{"campo":"idade"}]') / count(*)) as pct_idade,
  round(100.0 * count(*) filter (where plano->'mudancas' @> '[{"campo":"queixa"}]') / count(*)) as pct_queixa,
  round(100.0 * count(*) filter (where plano->'mudancas' @> '[{"campo":"qualificacao"}]') / count(*)) as pct_qualificacao,
  round(sum(custo_usd)::numeric, 4) as custo_usd
from ult group by slug order by slug;

-- 2) amostra de 20 para conferir, com a frase do paciente
select u.slug, r.kommo_lead_id as conversa, m->>'campo' as campo, m->>'depois' as valor, m->>'porque' as porque, m->>'trecho' as frase_do_paciente
from organizacao_ia_registros r join units u on u.id = r.unit_id join unit_chatwoot_caixa c on c.unit_id = u.id and c.caixa_id between 12 and 18,
  jsonb_array_elements(r.plano->'mudancas') m
where r.criado_em > now() - interval '24 hours'
order by random() limit 20;
