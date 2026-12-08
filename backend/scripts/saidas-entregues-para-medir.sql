-- Respostas da IA entregues nos últimos 31 dias, uma linha JSON por resposta, para o indicador «saídas que a porta única barraria».
-- SÓ LEITURA. ATENÇÃO: a saída CONTÉM o texto das conversas (dado de paciente): grave em arquivo fora do repositório e apague depois de medir.
-- Como rodar (ver o cabeçalho de scripts/saidas-barradas-pelo-detector.ts):
--   q.sh backend/scripts/saidas-entregues-para-medir.sql > "$TMPDIR_SEGURO/linhas.jsonl"
select json_build_object('trace', m.trace_id, 'slug', u.slug, 'at', m.created_at, 'c', m.content)::text
from messages m
join conversations c on c.id = m.conversation_id
join units u on u.id = c.unit_id
where m.role = 'assistant'
  and m.trace_id is not null
  and m.created_at >= now() - interval '31 days';
