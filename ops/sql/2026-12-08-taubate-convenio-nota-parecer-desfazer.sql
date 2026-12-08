-- DESFAZ ops/sql/2026-12-08-taubate-convenio-nota-parecer.sql: volta a regra de convênio e o roteiro de Taubaté ao texto de antes, guardado em backup_convenio_nota_parecer_20261208.
-- Não apaga o backup (fica para conferência; apague só depois, com a pergunta de sempre ao João).
-- Rode também o desligar da chave `convenio-nota-parecer` em Taubaté (tela Automações), se for voltar tudo ao que era.
begin;
do $$
begin
  if to_regclass('public.backup_convenio_nota_parecer_20261208') is null then raise exception 'sem backup: nada a desfazer'; end if;
  if (select count(*) from backup_convenio_nota_parecer_20261208) <> 2 then raise exception 'o backup não tem as 2 linhas esperadas'; end if;
end $$;

update unit_lessons l
   set content = b.texto, updated_at = now()
  from backup_convenio_nota_parecer_20261208 b
 where b.tabela = 'unit_lessons' and l.id::text = b.id;

update units u
   set system_prompt = b.texto, updated_at = now()
  from backup_convenio_nota_parecer_20261208 b
 where b.tabela = 'units.system_prompt' and u.id::text = b.id;

do $$
begin
  if (select content from unit_lessons where id = '651b3795fdc0caf0d296cc65eefe1f87') ~ 'PRIMEIRA resposta sobre convênio' then raise exception 'a regra ainda tem o texto novo'; end if;
  if (select system_prompt from units where slug = 'doutor-hernia-taubate') !~ 'Se perguntarem de recibo ou reembolso' then raise exception 'o roteiro não voltou'; end if;
end $$;
commit;
