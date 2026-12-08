-- 08/12/2026 — grava o MODELO FIXO da mensagem de confirmação do agendamento em Salto e Tatuí (pedido da Dra. Luana, 07/12 21:47):
--   «Quando agendar, a mensagem é padronizada alterando somente dia, mês, hora e valor combinado com o paciente.»
-- Marcadores: {data} = «17 de novembro», {hora} = «15h» ou «15h30», {valor} = «250». O código monta a mensagem (agent/confirmacao-padrao.ts).
--
-- ORDEM (não inverta):
--   1) o PR com a coluna `units.confirmation_template` e o código tem de estar MESCLADO e DEPLOYADO (o `prisma migrate deploy` cria a coluna);
--   2) só então rode este script. Antes do deploy ele ABORTA (a coluna não existe) e nada é alterado.
-- NÃO rodar sem o OK da Dra. Luana/João: a partir daqui Salto e Tatuí passam a mandar SÓ este texto ao marcar (sem o cartão de chegada).
--
-- Como rodar (sem `-i` dentro de `bash -s`; mande o arquivo e redirecione):
--   scp este.sql root@89.116.214.130:/tmp/ && ssh root@89.116.214.130 \
--     'C=$(docker ps -qf name=ddagentdb_db | head -1); docker exec -i "$C" psql -U agente -d agente_dt -v ON_ERROR_STOP=1 < /tmp/2026-12-08-modelo-confirmacao-salto-tatui.sql'
--
-- Para DESFAZER: ops/sql/2026-12-08-modelo-confirmacao-salto-tatui-desfazer.sql (volta o valor de antes, guardado em backup_confirmation_template_20261208).
begin;

-- 1) Guarda de pré-condições. Qualquer falha dá RAISE e NADA é alterado (nem o backup).
do $$
declare
  r record;
  n int := 0;
begin
  if not exists (select 1 from information_schema.columns where table_name = 'units' and column_name = 'confirmation_template') then
    raise exception 'a coluna units.confirmation_template não existe — o deploy do PR ainda não rodou a migration; nada foi alterado';
  end if;
  for r in
    select slug, confirmation_template, sinal_pix_centavos, spine_booking_requires_payment
    from units where slug in ('doutor-hernia-salto', 'doutor-hernia-tatui')
  loop
    n := n + 1;
    if r.confirmation_template is not null then
      raise exception '% já tem um modelo de confirmação gravado — confira à mão (o backup guardaria, mas não vou sobrescrever em silêncio)', r.slug;
    end if;
    if coalesce(r.sinal_pix_centavos, 0) > 0 or coalesce(r.spine_booking_requires_payment, false) then
      raise exception '% usa sinal por Pix ou taxa de reserva: o código IGNORA o modelo nessa unidade (o Pix precisa ir na mensagem). Decida antes com o João', r.slug;
    end if;
  end loop;
  if n <> 2 then
    raise exception 'esperava achar as 2 unidades (Salto e Tatuí) e achei % — nada foi alterado', n;
  end if;
end $$;

-- 1b) SÓ MOSTRA (não aborta): com o modelo, a confirmação NÃO leva a chave Pix, mesmo onde o paciente escolheu o Pix antecipado — é o que a Dra. Luana pediu
--     («sem Pix»). Se `accepts_advance_payment` = true e há `pix_key`, a oferta do antecipado deixa de sair NA confirmação: confirme com o João antes de rodar.
select slug, accepts_advance_payment, (coalesce(pix_key, '') <> '') as tem_chave_pix, sinal_pix_centavos
from units where slug in ('doutor-hernia-salto', 'doutor-hernia-tatui') order by slug;

-- 2) Backup do valor de antes (falha se a tabela já existe: não sobrescreve backup antigo).
create table backup_confirmation_template_20261208 as
  select id as unit_id, slug, confirmation_template, now() as salvo_em
  from units where slug in ('doutor-hernia-salto', 'doutor-hernia-tatui');

-- 3) Grava os dois modelos (só muda o endereço) + uma linha no histórico da unidade cada.
update units set confirmation_template = $modelo$Agendado ✔
Avaliação: *{data} às {hora}*
Valor: {valor}$
Endereço: Rua Capitão Lisboa, 475 - Centro - Tatuí

Enviaremos uma mensagem de confirmação do seu horário, obrigada!$modelo$
where slug = 'doutor-hernia-tatui';

update units set confirmation_template = $modelo$Agendado ✔
Avaliação: *{data} às {hora}*
Valor: {valor}$
Endereço: Rua Barão do Rio Branco, 425 - Centro de Salto-SP

Enviaremos uma mensagem de confirmação do seu horário, obrigada!$modelo$
where slug = 'doutor-hernia-salto';

insert into unit_change_log (id, unit_id, category, summary, details, author, created_at)
select gen_random_uuid()::text, u.id, 'config',
       'Confirmação do agendamento padronizada: a Sofia manda só o modelo da clínica (dia, hora e valor mudam)',
       'Pedido da Dra. Luana (07/12/2026). Valor de antes (NULL) em backup_confirmation_template_20261208. Desfazer: ops/sql/2026-12-08-modelo-confirmacao-salto-tatui-desfazer.sql.',
       'claude (pedido da Dra. Luana, 07/12/2026)', now()
from units u where u.slug in ('doutor-hernia-salto', 'doutor-hernia-tatui');

-- 4) Prova: as duas unidades com modelo, nenhuma outra tocada.
select slug, confirmation_template is not null as tem_modelo, length(confirmation_template) as tamanho
from units where confirmation_template is not null order by slug;

commit;
