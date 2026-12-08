-- 08/12/2026 — Taubaté: ao falar de convênio, a Sofia diz «R$ 200 COM nota fiscal e parecer» JÁ na primeira resposta (pedido da clínica).
-- Muda DADOS (não código): 1 regra ensinada (unit_lessons) e o roteiro da unidade (units.system_prompt). Três camadas mandavam calar até o paciente perguntar de recibo;
-- as duas que são código (o bloco do turno e a trava de saída) ficam atrás da chave `convenio-nota-parecer` (PR feat/sofia-convenio-consulta-repeticao).
--
-- ORDEM (não inverta, e faça os passos 2 e 3 no mesmo minuto):
--   1) o PR tem de estar MESCLADO e DEPLOYADO;
--   2) Automações (tela) → «Convênio: citar nota fiscal e parecer já na primeira resposta» → ligar SÓ em Taubaté (a trava `sem-promessa-reembolso` já está ligada lá);
--   3) rodar este script.
--   Com a chave ligada e este texto ainda antigo (ou o contrário), o modelo recebe duas ordens opostas por alguns minutos: por isso os dois passos juntos.
-- NUNCA em Caxias nem Petrópolis (a chave não liga neles de qualquer jeito).
--
-- O que NÃO muda: a regra «nunca garanta que o plano vai reembolsar» (continua no roteiro e na trava de saída), o valor (R$ 200) e o resto do roteiro.
--
-- Como rodar (mande o arquivo e redirecione; sem `-i` dentro de `bash -s`):
--   scp este.sql root@89.116.214.130:/tmp/ && ssh root@89.116.214.130 \
--     'C=$(docker ps -qf name=ddagentdb_db | head -1); docker exec -i "$C" psql -U agente -d agente_dt -v ON_ERROR_STOP=1 < /tmp/2026-12-08-taubate-convenio-nota-parecer.sql'
-- Para DESFAZER: ops/sql/2026-12-08-taubate-convenio-nota-parecer-desfazer.sql (volta o texto de antes, guardado em backup_convenio_nota_parecer_20261208).
--
-- ── TEXTO, ANTES × DEPOIS ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A) Regra ensinada (unit_lessons.id = 651b3795fdc0caf0d296cc65eefe1f87, source «unidade»). Entra UMA frase antes do último período:
--    ANTES : «… responda direto nas duas partes: não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200. Depois siga a conversa normalmente.»
--    DEPOIS: «… responda direto nas duas partes: não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200. Já na PRIMEIRA resposta sobre convênio, diga também que
--             a clínica emite nota fiscal e parecer fisioterapêutico dessa consulta, documentos que o paciente pode apresentar ao plano para pedir reembolso, conforme as regras do plano, sem esperar ele
--             perguntar de recibo. Nunca garanta que o plano vai reembolsar. Depois siga a conversa normalmente.»
-- B) Roteiro (units.system_prompt), três trechos:
--    B1 cabeçalho  ANTES : «(a clínica não atende pelo plano; quem tem convênio paga R$ 200)»
--                  DEPOIS: «(a clínica não atende pelo plano; quem tem convênio paga R$ 200, com nota fiscal e parecer fisioterapêutico)»
--    B2 convênio   ANTES : «Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". »
--                  DEPOIS: «Convênio → responda direto, já na primeira resposta e sem esperar perguntarem de recibo ou reembolso: "não atendemos pelo plano, mas para quem tem convênio a consulta sai
--                           por R$ 200, com nota fiscal e parecer fisioterapêutico, que você pode apresentar ao plano para pedir reembolso, conforme as regras do convênio". »
--    B3 recibo     ANTES : «Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200 e a clínica emite»
--                  DEPOIS: «Recibo ou reembolso (o paciente perguntando ou não): com convênio a consulta sai por R$ 200 e a clínica emite»
begin;

-- 1) Guarda de pré-condições. Qualquer falha dá RAISE e NADA é alterado (nem o backup).
do $$
declare
  v_unit text;
  v_prompt text;
  v_licao text;
begin
  select id, system_prompt into v_unit, v_prompt from units where slug = 'doutor-hernia-taubate';
  if v_unit is null then raise exception 'unidade doutor-hernia-taubate não encontrada'; end if;
  if (select count(*) from units where slug = 'doutor-hernia-taubate') <> 1 then raise exception 'mais de uma unidade com o slug'; end if;
  if to_regclass('public.backup_convenio_nota_parecer_20261208') is not null then raise exception 'o backup backup_convenio_nota_parecer_20261208 já existe: este script já rodou (use o desfazer antes de rodar de novo)'; end if;

  select content into v_licao from unit_lessons where id = '651b3795fdc0caf0d296cc65eefe1f87' and unit_id = v_unit and source = 'unidade' and enabled;
  if v_licao is null then raise exception 'a regra de convênio (651b3795…) não está ativa em Taubaté'; end if;
  if (length(v_licao) - length(replace(v_licao, 'Depois siga a conversa normalmente.', ''))) <> length('Depois siga a conversa normalmente.') then
    raise exception 'a regra de convênio não tem exatamente UMA vez «Depois siga a conversa normalmente.» — o texto mudou; confira antes de aplicar';
  end if;
  if v_licao ~* 'nota fiscal' then raise exception 'a regra de convênio já cita nota fiscal — nada a fazer'; end if;

  if (length(v_prompt) - length(replace(v_prompt, '(a clínica não atende pelo plano; quem tem convênio paga R$ 200)', ''))) <> length('(a clínica não atende pelo plano; quem tem convênio paga R$ 200)') then
    raise exception 'B1: o cabeçalho do roteiro não casa exatamente uma vez';
  end if;
  if (length(v_prompt) - length(replace(v_prompt, 'Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". ', ''))) <> length('Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". ') then
    raise exception 'B2: a linha de convênio do roteiro não casa exatamente uma vez';
  end if;
  if (length(v_prompt) - length(replace(v_prompt, 'Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200 e a clínica emite', ''))) <> length('Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200 e a clínica emite') then
    raise exception 'B3: a linha «se perguntarem de recibo» do roteiro não casa exatamente uma vez';
  end if;
end $$;

-- 2) Backup do texto de antes (volta com o desfazer).
create table backup_convenio_nota_parecer_20261208 as
  select 'unit_lessons'::text as tabela, l.id::text as id, l.content as texto, now() as guardado_em
    from unit_lessons l where l.id = '651b3795fdc0caf0d296cc65eefe1f87'
  union all
  select 'units.system_prompt', u.id::text, u.system_prompt, now() from units u where u.slug = 'doutor-hernia-taubate';

-- 3) A regra ensinada.
update unit_lessons
   set content = replace(content, 'Depois siga a conversa normalmente.',
         'Já na PRIMEIRA resposta sobre convênio, diga também que a clínica emite nota fiscal e parecer fisioterapêutico dessa consulta, documentos que o paciente pode apresentar ao plano para pedir reembolso, conforme as regras do plano, sem esperar ele perguntar de recibo. Nunca garanta que o plano vai reembolsar. Depois siga a conversa normalmente.'),
       updated_at = now()
 where id = '651b3795fdc0caf0d296cc65eefe1f87';

-- 4) O roteiro da unidade.
update units
   set system_prompt = replace(replace(replace(system_prompt,
         '(a clínica não atende pelo plano; quem tem convênio paga R$ 200)',
         '(a clínica não atende pelo plano; quem tem convênio paga R$ 200, com nota fiscal e parecer fisioterapêutico)'),
         'Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". ',
         'Convênio → responda direto, já na primeira resposta e sem esperar perguntarem de recibo ou reembolso: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico, que você pode apresentar ao plano para pedir reembolso, conforme as regras do convênio". '),
         'Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200 e a clínica emite',
         'Recibo ou reembolso (o paciente perguntando ou não): com convênio a consulta sai por R$ 200 e a clínica emite'),
       updated_at = now()
 where slug = 'doutor-hernia-taubate';

-- 5) Conferência: tudo o que mudou, e só isso. Se algum número abaixo não for 1, o script para e desfaz sozinho (rollback).
do $$
declare
  v_licao text;
  v_prompt text;
begin
  select content into v_licao from unit_lessons where id = '651b3795fdc0caf0d296cc65eefe1f87';
  select system_prompt into v_prompt from units where slug = 'doutor-hernia-taubate';
  if v_licao !~ 'Já na PRIMEIRA resposta sobre convênio' then raise exception 'conferência: a regra não ficou com o texto novo'; end if;
  if v_prompt !~ 'sem esperar perguntarem de recibo ou reembolso' or v_prompt !~ 'Recibo ou reembolso \(o paciente perguntando ou não\)' or v_prompt !~ 'paga R\$ 200, com nota fiscal e parecer fisioterapêutico\)' then
    raise exception 'conferência: o roteiro não ficou com os três trechos novos';
  end if;
  if v_prompt ~ 'Se perguntarem de recibo ou reembolso' then raise exception 'conferência: sobrou o «se perguntarem» antigo'; end if;
  if (select count(*) from backup_convenio_nota_parecer_20261208) <> 2 then raise exception 'conferência: o backup não tem as 2 linhas'; end if;
end $$;

select 'ok' as resultado, length(content) as tamanho_da_regra from unit_lessons where id = '651b3795fdc0caf0d296cc65eefe1f87';
select 'ok' as resultado, length(system_prompt) as tamanho_do_roteiro from units where slug = 'doutor-hernia-taubate';

commit;
