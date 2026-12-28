-- Medida da organização do cartão pela IA (SÓ LEITURA). Rodar com default_transaction_read_only=on, no banco do agente.
-- 1) o que a automação fez por unidade/modo nas últimas 36 h
select u.slug, r.modo, r.rodada, r.resultado, count(*) leituras, count(distinct r.kommo_lead_id) cartoes,
       count(*) filter (where r.modelo is not null) chamadas_ia, round(coalesce(sum(r.custo_usd),0)::numeric, 4) custo_usd,
       round(coalesce(sum(r.tokens_entrada),0)/nullif(count(*) filter (where r.modelo is not null),0)) tokens_entrada_medio
from organizacao_ia_registros r join units u on u.id = r.unit_id
where r.criado_em > now() - interval '36 hours' group by 1,2,3,4 order by 1,2,3,4;
-- 2) REGRAVAÇÃO (dois escritores no mesmo campo): mais de 2 gravações do mesmo campo no mesmo cartão em 24 h. Esperado: 0 linhas (exceção: a ★ que subiu para Quente não conta no teto).
select u.slug, r.kommo_lead_id, m->>'campo' campo, count(*) gravacoes
from organizacao_ia_registros r join units u on u.id = r.unit_id, jsonb_array_elements(r.plano->'mudancas') m
where r.modo = 'ligado' and r.criado_em > now() - interval '24 hours' and m->>'tipo' = 'campo' and (r.aplicado->'feito') ? (m->>'campo')
group by 1,2,3 having count(*) > 2;
-- 3) o que falhou ao gravar (modo ligado). Esperado: poucas linhas, todas com motivo legível.
select u.slug, r.kommo_lead_id, r.resultado, left(r.motivo_pulo, 160) motivo, r.criado_em
from organizacao_ia_registros r join units u on u.id = r.unit_id
where r.modo = 'ligado' and r.resultado in ('erro','aplicou_parte') and r.criado_em > now() - interval '36 hours' order by r.criado_em desc limit 50;
-- 4) distribuição da ★ Qualificação que a regra DARIA (seco) ou DEU (ligado), por unidade
select u.slug, r.plano->'temperatura'->>'temperatura' temperatura, count(distinct r.kommo_lead_id) cartoes
from organizacao_ia_registros r join units u on u.id = r.unit_id
where r.criado_em > now() - interval '36 hours' and r.plano ? 'temperatura' group by 1,2 order by 1,2;
-- 5) quantas mudanças de etapa por alvo
select u.slug, r.modo, m->>'alvo' alvo, coalesce(m->>'motivoDePerda','') motivo, count(*) n
from organizacao_ia_registros r join units u on u.id = r.unit_id, jsonb_array_elements(r.plano->'mudancas') m
where r.criado_em > now() - interval '36 hours' and m->>'tipo' = 'etapa' and r.resultado in ('planejou','aplicou','aplicou_parte') group by 1,2,3,4 order by 1,2,5 desc;
