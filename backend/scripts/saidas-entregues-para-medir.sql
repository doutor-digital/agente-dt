-- Respostas da IA entregues nos últimos 31 dias, uma linha JSON por resposta, para o indicador «saídas que a porta única barraria» (rodado à mão ou agendado por quem quiser; não há agendamento no repositório).
-- SÓ LEITURA. ATENÇÃO: a saída CONTÉM o texto das conversas (dado de paciente): grave em arquivo fora do repositório e apague depois de medir.
-- Entram: respostas do agente (têm execução/trace) E as da régua de follow-up, reativação e cutucada, que são gravadas SEM execução
-- (meta com followUp / reactivation / cutucada) e também passam pela porta antes de sair (medido em 08/12: 5.401 de 37.199 respostas em 31 dias).
-- Fora, de propósito: fala da equipe (kommo_talks) e o que o código monta sem modelo (lembretes, confirmações de texto fixo, Pix, cartão de chegada).
-- O dia sai como o banco guarda `created_at` (sem converter fuso).
-- Como rodar: ver o cabeçalho de scripts/saidas-barradas-pelo-detector.ts.
select json_build_object('trace', m.trace_id, 'msg', m.id, 'slug', u.slug, 'at', m.created_at, 'c', m.content)::text
from messages m
join conversations c on c.id = m.conversation_id
join units u on u.id = c.unit_id
where m.role = 'assistant'
  and m.created_at >= now() - interval '31 days'
  and (
    m.trace_id is not null
    or (case when jsonb_typeof(m.meta) = 'object' then m.meta ?| array['followUp', 'reactivation', 'cutucada'] else false end)
  );
