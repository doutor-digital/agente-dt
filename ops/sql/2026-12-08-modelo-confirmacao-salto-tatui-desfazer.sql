-- DESFAZ 2026-12-08-modelo-confirmacao-salto-tatui.sql: devolve `confirmation_template` ao valor de antes (backup) e registra no histórico.
-- Efeito: Salto e Tatuí voltam à confirmação de sempre (texto do modelo de linguagem + cartão de chegada). Não apaga o backup.
-- Como rodar: igual ao script de ida (scp + docker exec -i … psql -v ON_ERROR_STOP=1 < arquivo).
begin;

do $$
begin
  if to_regclass('backup_confirmation_template_20261208') is null then
    raise exception 'não achei backup_confirmation_template_20261208 — o script de ida não rodou; nada foi alterado';
  end if;
end $$;

update units u set confirmation_template = b.confirmation_template
from backup_confirmation_template_20261208 b
where b.unit_id = u.id;

insert into unit_change_log (id, unit_id, category, summary, details, author, created_at)
select gen_random_uuid()::text, b.unit_id, 'config',
       'Confirmação do agendamento voltou ao texto de sempre (modelo fixo desfeito)',
       'Valor restaurado de backup_confirmation_template_20261208.',
       'claude (desfazer do modelo de confirmação, 08/12/2026)', now()
from backup_confirmation_template_20261208 b;

select slug, confirmation_template is not null as tem_modelo from units where slug in ('doutor-hernia-salto', 'doutor-hernia-tatui') order by slug;

commit;
