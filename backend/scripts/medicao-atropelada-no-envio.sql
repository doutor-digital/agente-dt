-- Medição da chave `resposta-atropelada-no-envio` (PR da conferência no instante do envio). SÓ LEITURA.
-- Rodar dentro de BEGIN READ ONLY (por exemplo pelo q.sh). `created_at` das tabelas é UTC sem fuso: as janelas usam `now() at time zone 'utc'`.
-- Troque os «7 days» pela janela desejada (o seco precisa de pelo menos 3 dias para dizer se dá para ligar).
--
-- «Entregou» = o mesmo critério da tela de respostas da unidade (ia-unidade.controller.ts): passo «Resposta entregue ao paciente via …»
-- (menos lead_note, que é nota interna) ou «🔊 Resposta enviada em áudio».

-- 1) Respostas «atropeladas» entregues hoje (assistente seguido de assistente de traces diferentes, sem mensagem do paciente no meio), por unidade.
--    Base de 30 dias até 08/12/2026: 794 (~26/dia na rede).
with a as (
 select m.conversation_id, m.trace_id, m.created_at, c.unit_id,
  lag(m.created_at) over w pc, lag(m.trace_id) over w ptr
 from messages m join conversations c on c.id=m.conversation_id
 where m.role='assistant' and m.created_at>=now() at time zone 'utc' - interval '7 days'
 window w as (partition by m.conversation_id order by m.created_at, m.id)
), d as (select * from a where ptr is not null and trace_id is not null and trace_id<>ptr and created_at-pc < interval '120 seconds')
select u.slug, count(*) pares_120s,
 count(*) filter (where not exists (select 1 from messages x where x.conversation_id=d.conversation_id and x.role='user' and x.created_at>d.pc and x.created_at<d.created_at)) sem_usuario_entre
from d join units u on u.id=d.unit_id group by 1 order by 3 desc;

-- 2) O que o SECO diz que a chave ligada seguraria (agora conta de verdade: só entra quem passou por todas as regras, inclusive o teto de 2 seguidas)
--    e quanto antes a mensagem nova chegou. Os motivos de «não seguraria» (turno_com_escrita, turno_muda_etapa, sem_rede_de_seguranca,
--    fora_do_horario_do_alerta, teto_de_seguradas_seguidas, audio_tentado) vêm no passo «🧷 … (só no papel)».
select (select slug from units where id=t.unit_id) slug,
 count(*) filter (where s.title like '🧪 resposta-atropelada-no-envio%') seguraria,
 percentile_cont(0.5) within group (order by (s.payload->>'atrasoMs')::numeric) filter (where s.title like '🧪 resposta-atropelada-no-envio%') mediana_ms,
 count(*) filter (where s.title like '🧷 Resposta NÃO segurada no envio%' and s.payload->>'estado'='seco') nao_seguraria_seco
from execution_steps s join execution_traces t on t.id=s.trace_id
where s.created_at>=now() at time zone 'utc' - interval '7 days'
  and (s.title like '🧪 resposta-atropelada-no-envio%' or s.title like '🧷 Resposta NÃO segurada no envio%')
group by 1 order by 2 desc;

-- 3) Motivos de «não segurada» e as respostas seguradas (antigas + no envio), com a chave ligada ou no papel.
select case when title like '⏭%' then 'segurada' else 'nao_segurada' end tipo, payload->>'estado' estado, payload->>'motivo' motivo, count(*)
from execution_steps
where created_at>=now() at time zone 'utc' - interval '7 days'
  and (title like '⏭ Resposta segurada%' or title like '🧷 Resposta NÃO segurada no envio%')
group by 1,2,3 order by 4 desc;

-- 4) CADA «seguraria» do seco cruzado com «o turno seguinte entregou em até 10 min?».
--    Turno seguinte = o próximo trace do MESMO cartão (unit_id pode ser nulo: compara com `is not distinct from`).
--    entregou_10min = false  => com a chave ligada o paciente ficaria sem resposta (é o número que decide se dá para ligar).
--    «Turno seguinte» ignora o trace vazio de mensagem JUNTADA ao turno (`ia_decision` = `__coalesced_into__:…`): ele não é um turno que responde.
--    prox_pulado lê o `ia_decision` do turno seguinte (marcas `__paused…__`, `__out_of_hours__`, `__stage_…__`, `__abandoned_by_restart__`…: todas começam com `__`),
--    não o título dos passos. prox_status/prox_decisao separam «a equipe assumiu / a Sofia pausou» (prox_pulado) de «a Sofia calou».
--    O «próximo trace» do cartão pode ser outro tipo de execução (régua, cutucada): por isso `qualquer_entrega_10min` olha QUALQUER resposta entregue
--    ao cartão no período, sem depender de qual trace foi (o número mais seguro para decidir; a diferença entre os dois mostra o viés).
with sg as (
  select s.id step_id, s.created_at seguraria_em, t.id trace_id, t.unit_id, t.lead_id, t.created_at trace_em,
         (s.payload->>'atrasoMs')::numeric atraso_ms, (s.payload->>'seguidasAntes')::int seguidas_antes
  from execution_steps s join execution_traces t on t.id=s.trace_id
  where s.created_at>=now() at time zone 'utc' - interval '7 days'
    and s.title like '🧪 resposta-atropelada-no-envio%seguraria%'
), seg as (
  select sg.*, n.id prox_trace, n.created_at prox_em, n.status prox_status, left(n.ia_decision #>> '{}', 80) prox_decisao,
         starts_with(coalesce(n.ia_decision #>> '{}',''), '__') prox_pulado
  from sg left join lateral (
    select t2.id, t2.created_at, t2.status, t2.ia_decision
    from execution_traces t2
    where t2.lead_id = sg.lead_id and t2.unit_id is not distinct from sg.unit_id and t2.id <> sg.trace_id and t2.created_at > sg.trace_em
      and not starts_with(coalesce(t2.ia_decision #>> '{}',''), '__coalesced_into__')
    order by t2.created_at limit 1
  ) n on true
)
select (select slug from units where id=seg.unit_id) slug, seg.lead_id, seg.seguraria_em, seg.atraso_ms, seg.seguidas_antes,
 seg.prox_trace is not null tem_proximo_turno,
 seg.prox_status, seg.prox_decisao,
 exists (select 1 from execution_steps e where e.trace_id=seg.prox_trace
          and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
          and e.created_at < seg.seguraria_em + interval '10 minutes') entregou_10min,
 seg.prox_pulado,
 exists (select 1 from execution_steps e join execution_traces t3 on t3.id=e.trace_id
          where t3.lead_id=seg.lead_id and t3.unit_id is not distinct from seg.unit_id
            and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
            and e.trace_id<>seg.trace_id and e.created_at>seg.seguraria_em and e.created_at<seg.seguraria_em + interval '10 minutes') qualquer_entrega_10min
from seg order by seg.seguraria_em;

-- 4b) O mesmo, resumido por unidade (quantos «seguraria» teriam ficado sem resposta em 10 min e por quê).
with sg as (
  select s.created_at seguraria_em, t.id trace_id, t.unit_id, t.lead_id, t.created_at trace_em
  from execution_steps s join execution_traces t on t.id=s.trace_id
  where s.created_at>=now() at time zone 'utc' - interval '7 days'
    and s.title like '🧪 resposta-atropelada-no-envio%seguraria%'
), seg as (
  select sg.*, n.id prox_trace, starts_with(coalesce(n.ia_decision #>> '{}',''), '__') prox_pulado
  from sg left join lateral (
    select t2.id, t2.ia_decision from execution_traces t2
    where t2.lead_id = sg.lead_id and t2.unit_id is not distinct from sg.unit_id and t2.id <> sg.trace_id and t2.created_at > sg.trace_em
      and not starts_with(coalesce(t2.ia_decision #>> '{}',''), '__coalesced_into__')
    order by t2.created_at limit 1
  ) n on true
), r as (
  select seg.*,
   exists (select 1 from execution_steps e where e.trace_id=seg.prox_trace
            and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
            and e.created_at < seg.seguraria_em + interval '10 minutes') entregou,
   seg.prox_pulado pulado,
   exists (select 1 from execution_steps e join execution_traces t3 on t3.id=e.trace_id
            where t3.lead_id=seg.lead_id and t3.unit_id is not distinct from seg.unit_id
              and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
              and e.trace_id<>seg.trace_id and e.created_at>seg.seguraria_em and e.created_at<seg.seguraria_em + interval '10 minutes') qualquer
  from seg
)
select (select slug from units where id=r.unit_id) slug, count(*) seguraria,
 count(*) filter (where prox_trace is null) sem_proximo_turno,
 count(*) filter (where prox_trace is not null and entregou) seguinte_entregou_10min,
 count(*) filter (where prox_trace is not null and not entregou and pulado) seguinte_pulado,
 count(*) filter (where prox_trace is not null and not entregou and not pulado) seguinte_calou,
 count(*) filter (where not qualquer) sem_nenhuma_entrega_10min
from r group by 1 order by 2 desc;

-- 5) Silêncio com a chave LIGADA (a falha que não pode acontecer): resposta segurada no envio sem nenhuma resposta entregue ao paciente depois, em 10 min.
--    (corrigido: `unit_id` nulo compara com `is not distinct from`, senão acusava silêncio falso; mostra o status do turno seguinte para separar
--     «a equipe assumiu / a Sofia pausou» de «a Sofia calou».)
select t.unit_id, t.lead_id, s.created_at segurada_em,
 (select n.status from execution_traces n where n.lead_id=t.lead_id and n.unit_id is not distinct from t.unit_id and n.id<>t.id and n.created_at>t.created_at order by n.created_at limit 1) prox_status,
 (select left(n.ia_decision::text, 80) from execution_traces n where n.lead_id=t.lead_id and n.unit_id is not distinct from t.unit_id and n.id<>t.id and n.created_at>t.created_at order by n.created_at limit 1) prox_decisao
from execution_steps s join execution_traces t on t.id=s.trace_id
where s.created_at>=now() at time zone 'utc' - interval '7 days' and s.title like '⏭ Resposta segurada no envio%'
  and not exists (select 1 from execution_steps e join execution_traces t2 on t2.id=e.trace_id
                  where t2.lead_id=t.lead_id and t2.unit_id is not distinct from t.unit_id
                    and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
                    and e.created_at>s.created_at and e.created_at<s.created_at + interval '10 minutes');
