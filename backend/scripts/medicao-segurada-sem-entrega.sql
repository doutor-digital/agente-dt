-- Medição da chave `resposta-segurada-nao-some` e do «caminho antigo» da `resposta-atropelada-no-envio` (item 1.4b). SÓ LEITURA.
-- Rodar dentro de BEGIN READ ONLY (por exemplo pelo q.sh). `created_at` das tabelas é UTC sem fuso: as janelas usam `now() at time zone 'utc'`.
-- Troque os «30 days» pela janela desejada. NENHUMA consulta devolve texto de paciente nem texto da Sofia: só contagens e rótulos.
--
-- «Entregou» = o mesmo critério da tela de respostas da unidade: passo «Resposta entregue ao paciente via …» (menos lead_note, que é nota interna)
-- ou «🔊 Resposta enviada em áudio». «Segurada» = passo «⏭ Resposta segurada…» (os dois caminhos).
-- Base medida em 08/12/2026 (30 dias): 2.119 seguradas; 65 (3,1%) sem entrega em 60 min. Motivos: IA pausada 21, trava no envio 14, equipe falou 7,
-- etapa não liberada 6 (= 48 parada humana/regra), Sofia calou 6, falha de envio no Kommo 4, cadeia 4, reinício 3 (= 17 perda possível).

-- 1) Por que as seguradas ficaram sem entrega em 60 min (a chave desligada deve manter estes números; ligada, o foco é nos 17 e na visibilidade dos 48).
with sg as (
 select s.id step_id, s.created_at seg_em, t.id trace_id, t.unit_id, t.lead_id, t.created_at trace_em, s.title like '⏭ Resposta segurada no envio%' no_envio
 from execution_steps s join execution_traces t on t.id=s.trace_id
 where s.created_at>=now() at time zone 'utc' - interval '30 days' and s.title like '⏭ Resposta segurada%'
), ent as (
 select e.created_at em, t.lead_id, t.unit_id, t.id trace_id
 from execution_steps e join execution_traces t on t.id=e.trace_id
 where e.created_at>=now() at time zone 'utc' - interval '31 days'
   and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
), r as (
 select sg.*,
  exists (select 1 from ent where ent.lead_id=sg.lead_id and ent.unit_id is not distinct from sg.unit_id and ent.trace_id<>sg.trace_id and ent.em>sg.seg_em and ent.em<sg.seg_em+interval '60 minutes') entregou60,
  n.id prox_trace, n.status prox_status, n.created_at prox_em, n.ia_decision #>> '{}' prox_dec
 from sg left join lateral (
  select t2.id,t2.status,t2.created_at,t2.ia_decision from execution_traces t2
  where t2.lead_id=sg.lead_id and t2.unit_id is not distinct from sg.unit_id and t2.id<>sg.trace_id and t2.created_at>sg.trace_em
    and not starts_with(coalesce(t2.ia_decision #>> '{}',''),'__coalesced_into__')
  order by t2.created_at limit 1) n on true
)
, c as (
 select r.*,
  case
   when prox_dec='__paused__' then '1 IA pausada (cartao/Pausar IA no turno seguinte)'
   when prox_dec='__paused_by_team__' then '2 equipe falou (turno seguinte pulado)'
   when prox_dec='__stage_not_allowed__' then '3 etapa nao liberada'
   when prox_dec='__out_of_hours__' then '4 fora do horario'
   when prox_dec like '__abandoned_by_restart__%' then '5 reinicio/deploy'
   when prox_dec like '\_\_%' then '6 outra marca __'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and e.title like '⏸ Resposta descartada antes de enviar%') then '7 trava no envio do turno seguinte (Pausar IA / equipe falou)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and (e.title like '🔇 Resposta NÃO chegou%' or e.title like '%caindo pra nota interna%' or e.title like '📝 Caiu no fallback%' or e.title like 'Falha ao enviar resposta ao Kommo%')) then '8 falha de envio no Kommo (virou nota)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and e.title like '⏭ Resposta segurada%') then '9 segurada de novo (cadeia)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and (e.title like 'Decisão: pausar IA%' or e.title like 'IA pausada no lead%')) then 'A Sofia pausou no turno seguinte'
   when prox_status='FAILED' then 'B turno seguinte falhou (modelo/erro)'
   else 'Z outro: turno seguinte rodou e nao entregou'
  end motivo
 from r where not entregou60
)
select motivo, count(*) n from c group by 1 order by 1;

-- 2) Cobertura: das seguradas sem entrega em 60 min, quantas tiveram aviso à equipe (seco «avisaria» ou ligado «nota deixada») num turno do mesmo cartão até 60 min depois.
--    sem_aviso deve cair para ~0 com a chave ligada (sobra: unidade com a chave desligada, e segurada mais velha que 30 min, que a chave ignora).
with sg as (
 select s.id step_id, s.created_at seg_em, t.id trace_id, t.unit_id, t.lead_id, t.created_at trace_em, s.title like '⏭ Resposta segurada no envio%' no_envio
 from execution_steps s join execution_traces t on t.id=s.trace_id
 where s.created_at>=now() at time zone 'utc' - interval '30 days' and s.title like '⏭ Resposta segurada%'
), ent as (
 select e.created_at em, t.lead_id, t.unit_id, t.id trace_id
 from execution_steps e join execution_traces t on t.id=e.trace_id
 where e.created_at>=now() at time zone 'utc' - interval '31 days'
   and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
), r as (
 select sg.*,
  exists (select 1 from ent where ent.lead_id=sg.lead_id and ent.unit_id is not distinct from sg.unit_id and ent.trace_id<>sg.trace_id and ent.em>sg.seg_em and ent.em<sg.seg_em+interval '60 minutes') entregou60,
  n.id prox_trace, n.status prox_status, n.created_at prox_em, n.ia_decision #>> '{}' prox_dec
 from sg left join lateral (
  select t2.id,t2.status,t2.created_at,t2.ia_decision from execution_traces t2
  where t2.lead_id=sg.lead_id and t2.unit_id is not distinct from sg.unit_id and t2.id<>sg.trace_id and t2.created_at>sg.trace_em
    and not starts_with(coalesce(t2.ia_decision #>> '{}',''),'__coalesced_into__')
  order by t2.created_at limit 1) n on true
)
, c as (
 select r.*,
  case
   when prox_dec='__paused__' then '1 IA pausada (cartao/Pausar IA no turno seguinte)'
   when prox_dec='__paused_by_team__' then '2 equipe falou (turno seguinte pulado)'
   when prox_dec='__stage_not_allowed__' then '3 etapa nao liberada'
   when prox_dec='__out_of_hours__' then '4 fora do horario'
   when prox_dec like '__abandoned_by_restart__%' then '5 reinicio/deploy'
   when prox_dec like '\_\_%' then '6 outra marca __'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and e.title like '⏸ Resposta descartada antes de enviar%') then '7 trava no envio do turno seguinte (Pausar IA / equipe falou)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and (e.title like '🔇 Resposta NÃO chegou%' or e.title like '%caindo pra nota interna%' or e.title like '📝 Caiu no fallback%' or e.title like 'Falha ao enviar resposta ao Kommo%')) then '8 falha de envio no Kommo (virou nota)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and e.title like '⏭ Resposta segurada%') then '9 segurada de novo (cadeia)'
   when exists (select 1 from execution_steps e where e.trace_id=r.prox_trace and (e.title like 'Decisão: pausar IA%' or e.title like 'IA pausada no lead%')) then 'A Sofia pausou no turno seguinte'
   when prox_status='FAILED' then 'B turno seguinte falhou (modelo/erro)'
   else 'Z outro: turno seguinte rodou e nao entregou'
  end motivo
 from r where not entregou60
)
, av as (
  select t.lead_id, t.unit_id, e.created_at em from execution_steps e join execution_traces t on t.id=e.trace_id
  where e.created_at>=now() at time zone 'utc' - interval '31 days'
    and (e.title like '🧪 resposta-segurada-nao-some%avisaria%' or e.title like '📝 Resposta segurada sem entrega — nota deixada no cartão%')
)
select motivo, count(*) sem_entrega_60,
 count(*) filter (where exists (select 1 from av where av.lead_id=c.lead_id and av.unit_id is not distinct from c.unit_id and av.em>c.seg_em and av.em<c.seg_em+interval '60 minutes')) com_aviso,
 count(*) filter (where not exists (select 1 from av where av.lead_id=c.lead_id and av.unit_id is not distinct from c.unit_id and av.em>c.seg_em and av.em<c.seg_em+interval '60 minutes')) sem_aviso
from c group by 1 order by 1;

-- 3) O que a chave fez: «avisaria» (seco), «nota deixada» e «tarefa aberta» (ligado), e quando o aviso NÃO saiu (Kommo recusou), por unidade e motivo.
select (select slug from units where id=t.unit_id) slug, s.payload->>'estado' estado, s.payload->>'motivo' motivo,
 count(*) filter (where s.title like '🧪 resposta-segurada-nao-some%avisaria (nota)%') avisaria_nota,
 count(*) filter (where s.title like '🧪 resposta-segurada-nao-some%avisaria (nota + tarefa)%') avisaria_nota_e_tarefa,
 count(*) filter (where s.title like '📝 Resposta segurada sem entrega — nota deixada no cartão%') avisou_nota,
 count(*) filter (where s.title like '📌 Resposta segurada sem entrega — tarefa aberta%') avisou_tarefa,
 count(*) filter (where s.title like '📝 Resposta segurada sem entrega — o aviso à equipe NÃO saiu%') aviso_nao_saiu,
 coalesce(sum((s.payload->>'retidasPelaVerificacao')::int),0) respostas_retidas_pela_verificacao
from execution_steps s join execution_traces t on t.id=s.trace_id
where s.created_at>=now() at time zone 'utc' - interval '30 days'
  and (s.title like '🧪 resposta-segurada-nao-some%' or s.title like '📝 Resposta segurada sem entrega%' or s.title like '📌 Resposta segurada sem entrega%')
group by 1,2,3 order by 1,2,3;

-- 3b) Falso positivo (o que NÃO pode acontecer): aviso «nota deixada»/«avisaria» num cartão que recebeu resposta da Sofia até 5 min DEPOIS do aviso.
select count(*) avisos, count(*) filter (where exists (
   select 1 from execution_steps e2 join execution_traces t2 on t2.id=e2.trace_id
   where t2.lead_id=t.lead_id and t2.unit_id is not distinct from t.unit_id and t2.id<>t.id
     and ((e2.title like 'Resposta entregue ao paciente via%' and strpos(e2.title,'lead_note')=0) or e2.title like '🔊 Resposta enviada em áudio%')
     and e2.created_at>s.created_at and e2.created_at<s.created_at + interval '5 minutes')) seguido_de_resposta_em_5min
from execution_steps s join execution_traces t on t.id=s.trace_id
where s.created_at>=now() at time zone 'utc' - interval '30 days'
  and (s.title like '🧪 resposta-segurada-nao-some%avisaria%' or s.title like '📝 Resposta segurada sem entrega — nota deixada no cartão%');

-- 4) Item 3 — «caminho antigo» da chave do #675: turno que confirmou algo e seria (seco) ou deixou de ser (ligado) segurado antes da espera.
--    estado = seco → «não seguraria (caminho antigo)»; estado = ligado → «não segurada (caminho antigo)». A mesma medição da resposta-atropelada-no-envio.
select (select slug from units where id=t.unit_id) slug, s.payload->>'estado' estado, s.payload->>'momento' momento, s.payload->>'motivo' motivo, count(*) n
from execution_steps s join execution_traces t on t.id=s.trace_id
where s.created_at>=now() at time zone 'utc' - interval '30 days'
  and s.title like '🧷 Resposta NÃO segurada no envio%' and s.payload->>'momento'='caminho_antigo'
group by 1,2,3,4 order by 5 desc;

-- 5) Base do item 3: seguradas cujo turno MARCOU consulta (o cartão de chegada e o código do Pix do turno se perdem na segurada), e quantas tiveram o cartão depois.
with sg as (
 select s.id step_id, s.created_at seg_em, t.id trace_id, t.unit_id, t.lead_id, t.created_at trace_em, s.title like '⏭ Resposta segurada no envio%' no_envio
 from execution_steps s join execution_traces t on t.id=s.trace_id
 where s.created_at>=now() at time zone 'utc' - interval '30 days' and s.title like '⏭ Resposta segurada%'
), ent as (
 select e.created_at em, t.lead_id, t.unit_id, t.id trace_id
 from execution_steps e join execution_traces t on t.id=e.trace_id
 where e.created_at>=now() at time zone 'utc' - interval '31 days'
   and ((e.title like 'Resposta entregue ao paciente via%' and strpos(e.title,'lead_note')=0) or e.title like '🔊 Resposta enviada em áudio%')
), r as (
 select sg.*,
  exists (select 1 from ent where ent.lead_id=sg.lead_id and ent.unit_id is not distinct from sg.unit_id and ent.trace_id<>sg.trace_id and ent.em>sg.seg_em and ent.em<sg.seg_em+interval '60 minutes') entregou60,
  n.id prox_trace, n.status prox_status, n.created_at prox_em, n.ia_decision #>> '{}' prox_dec
 from sg left join lateral (
  select t2.id,t2.status,t2.created_at,t2.ia_decision from execution_traces t2
  where t2.lead_id=sg.lead_id and t2.unit_id is not distinct from sg.unit_id and t2.id<>sg.trace_id and t2.created_at>sg.trace_em
    and not starts_with(coalesce(t2.ia_decision #>> '{}',''),'__coalesced_into__')
  order by t2.created_at limit 1) n on true
)
, f as (
 select r.*, exists (select 1 from execution_steps e where e.trace_id=r.trace_id and (e.title like 'Consulta marcada:%' or e.title like 'Consulta marcada na franquia:%')) marcou,
  exists (select 1 from execution_steps e2 join execution_traces t2 on t2.id=e2.trace_id where t2.lead_id=r.lead_id and t2.unit_id is not distinct from r.unit_id and e2.title like '🏥 Cartão de chegada enviado%' and e2.created_at>r.seg_em and e2.created_at<r.seg_em+interval '60 minutes') cartao_saiu
 from r)
select count(*) seguradas, count(*) filter (where marcou) marcou_consulta, count(*) filter (where marcou and not cartao_saiu) marcou_sem_cartao_60min from f;
