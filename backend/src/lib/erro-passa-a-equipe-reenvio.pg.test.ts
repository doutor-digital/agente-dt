/**
 * O SQL das marcas do alerta «paciente aguardando a equipe» contra um Postgres de verdade com o FUSO DE PRODUÇÃO (America/Sao_Paulo): origem própria da marca,
 * `pegar` que soma tentativas e só deixa UM ganhar, `houveRecente` que NÃO conta pendente nem desistido, `concluir` com motivo, `pendentes` com a idade certa,
 * a reabertura de uma marca pendente por id repetido, o reenvio de ponta a ponta e a consulta de contagem do PR (só `estado = 'enviado'`).
 * Sem docker, ou com SEM_DOCKER=1, o arquivo é pulado e diz que pulou.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { protegerContainer } from './pg-descartavel.js';

const BACKEND = fileURLToPath(new URL('../../', import.meta.url));
const temDocker = process.env.SEM_DOCKER !== '1' && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0;
const PULAR = temDocker ? false : 'sem docker (ou SEM_DOCKER=1): o SQL das marcas do alerta da falha não foi provado contra um Postgres de verdade';

const nome = `pg-reenvio-${randomUUID().slice(0, 8)}`;
let prisma: typeof import('./prisma.js').prisma;
let indisponivel: string | null = null;

before(async () => {
  if (PULAR) return;
  try {
    execFileSync(
      'docker',
      ['run', '-d', '--rm', '--name', nome, '-e', 'POSTGRES_PASSWORD=x', '-p', '127.0.0.1::5432', 'postgres:16-alpine', '-c', 'timezone=America/Sao_Paulo'],
      { stdio: 'ignore' },
    );
    protegerContainer(nome);
    const porta = execFileSync('docker', ['port', nome, '5432/tcp']).toString().trim().split('\n')[0].split(':').pop();
    for (let i = 0; ; i++) {
      const r = spawnSync('docker', ['exec', nome, 'psql', '-U', 'postgres', '-tAc', 'select 1'], { stdio: 'ignore' });
      if (r.status === 0) break;
      if (i > 60) throw new Error('postgres descartável não subiu em 30 s');
      await new Promise((r2) => setTimeout(r2, 500));
    }
    process.env.DATABASE_URL = `postgresql://postgres:x@127.0.0.1:${porta}/postgres`;
    execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], { cwd: BACKEND, env: process.env, stdio: 'ignore' });
    ({ prisma } = await import('./prisma.js'));
    const tz = await prisma.$queryRawUnsafe<Array<{ tz: string }>>("select current_setting('TimeZone') as tz");
    assert.equal(tz[0].tz, 'America/Sao_Paulo', 'o banco de teste precisa ter o fuso de produção');
  } catch (err) {
    indisponivel = `Postgres descartável indisponível (${String(err).slice(0, 120)}): o SQL das marcas NÃO foi provado`;
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  }
});

after(async () => {
  if (PULAR) return;
  await prisma?.$disconnect().catch(() => undefined);
  spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
});


const GRUPO = '120363000000000000@g.us';
const ENV = {
  AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'u-reenvio': GRUPO }),
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL: 'https://evolucao.exemplo/message/sendText/instancia',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_HEADER: 'apikey',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_VALUE: 'segredo',
};

async function unidade(slug: string) {
  return prisma.unit.create({ data: { slug, name: slug, kommoSubdomain: slug } });
}

test('a marca do alerta da falha grava a origem DELA; a do aviso à recepção segue gravando a sua', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-origem');
  const dela = `aviso-falha-grupo:${u.id}:1:1`;
  const outra = `aviso-clinica-marcou:${u.id}:1:2026-12-10T09:00`;
  assert.equal(await marcadorNoBanco.reivindicar(dela, { unitId: u.id, leadId: '1', titulo: 't', payload: { leadId: 1 }, estado: 'enviando', origem: 'erro-passa-a-equipe-avisa-grupo' }), 'novo');
  assert.equal(await marcadorNoBanco.reivindicar(outra, { unitId: u.id, leadId: '1', titulo: 't', payload: {}, estado: 'enviando' }), 'novo');
  const lido = await prisma.executionTrace.findMany({ where: { id: { in: [dela, outra] } }, select: { id: true, input: true } });
  const origem = (id: string) => (lido.find((l) => l.id === id)?.input as { origem?: string }).origem;
  assert.equal(origem(dela), 'erro-passa-a-equipe-avisa-grupo');
  assert.equal(origem(outra), 'aviso-clinica-agendamento');
});

test('`pegar` soma uma tentativa e só UM chamador ganha; `concluir` com motivo grava o motivo; `pendentes` devolve a idade certa (no fuso de produção)', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-pegar');
  const id = `aviso-falha-grupo:${u.id}:7:1`;
  await marcadorNoBanco.reivindicar(id, { unitId: u.id, leadId: '7', titulo: 't', payload: { leadId: 7, texto: 'oi' }, estado: 'enviando' });
  await marcadorNoBanco.concluir(id, 'pendente');

  const [p] = await marcadorNoBanco.pendentes('aviso-falha-grupo:', 60 * 60_000);
  assert.equal(p.id, id);
  assert.equal(p.payload.texto, 'oi');
  assert.ok(p.criadoEm && Math.abs(Date.now() - p.criadoEm.getTime()) < 5 * 60_000, `criadoEm ${p.criadoEm?.toISOString()} deveria ser agora (com o fuso trocado seria ±3 h)`);

  const ganhou = await Promise.all([marcadorNoBanco.pegar(id), marcadorNoBanco.pegar(id), marcadorNoBanco.pegar(id)]);
  assert.equal(ganhou.filter(Boolean).length, 1, 'só um ganha a marca');
  const passo = async () => (await prisma.executionStep.findFirstOrThrow({ where: { traceId: id } })).payload as Record<string, unknown>;
  assert.equal((await passo()).estado, 'enviando');
  assert.equal((await passo()).tentativas, 1);

  await marcadorNoBanco.concluir(id, 'pendente');
  assert.equal(await marcadorNoBanco.pegar(id), true);
  assert.equal((await passo()).tentativas, 2, 'a segunda pegada soma outra');

  await marcadorNoBanco.concluir(id, 'pendente'); // recusou de novo
  await marcadorNoBanco.concluir(id, 'desistido', 'tentativas');
  assert.deepEqual({ estado: (await passo()).estado, motivo: (await passo()).motivo, texto: (await passo()).texto }, { estado: 'desistido', motivo: 'tentativas', texto: 'oi' });
  assert.equal((await marcadorNoBanco.pendentes('aviso-falha-grupo:', 60 * 60_000)).length, 0, 'desistido não volta como pendente');
});

test('`houveRecente` conta enviado, incerto e enviando — e NÃO conta pendente nem desistido (o alerta de 15 min não pode ser calado por um aviso que nunca saiu)', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const { prefixoDaMarcaDoAviso } = await import('./erro-passa-a-equipe-aviso.js');
  const { passagemCaladaJaAvisouNoBanco } = await import('./sem-resposta-grupo.js');
  const u = await unidade('u-recente');
  const agora = new Date();
  const casos: Array<[number, string, boolean]> = [
    [1, 'enviado', true],
    [2, 'incerto', true],
    [3, 'enviando', true],
    [4, 'pendente', false],
    [5, 'desistido', false],
  ];
  for (const [lead, estado] of casos) {
    const id = `${prefixoDaMarcaDoAviso(u.id, lead)}1`;
    await marcadorNoBanco.reivindicar(id, { unitId: u.id, leadId: String(lead), titulo: 't', payload: {}, estado: 'enviando' });
    if (estado === 'desistido') await marcadorNoBanco.concluir(id, 'pendente'); // desistido só vale sobre pendente
    if (estado !== 'enviando') await marcadorNoBanco.concluir(id, estado as 'enviado');
  }
  for (const [lead, estado, conta] of casos) {
    assert.equal(await marcadorNoBanco.houveRecente(u.id, String(lead), prefixoDaMarcaDoAviso(u.id, lead), 60 * 60_000), conta, estado);
    // a leitura que o alerta de 15 min usa, pelo mesmo caminho
    assert.equal(await passagemCaladaJaAvisouNoBanco(u, lead, new Date(agora.getTime() - 10 * 60_000), agora), conta, `${estado} (alerta de 15 min)`);
  }
});

test('de ponta a ponta no banco: Evolution recusa → marca pendente com o texto → a varredura reenvia UMA vez → «enviado»; e a consulta de contagem do PR conta só o que saiu', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { avisarGrupoDaFalha, esquecerAlertasDaFalha } = await import('./erro-passa-a-equipe-aviso.js');
  const { reenviarAvisosDaFalhaPendentes } = await import('./erro-passa-a-equipe-reenvio.js');
  const u = await unidade('u-reenvio');
  esquecerAlertasDaFalha();
  const enviados: string[] = [];
  let evolucao: 'recusado' | 'ok' = 'recusado';
  const enviar = async (a: { texto: string }) => {
    enviados.push(a.texto);
    return evolucao;
  };

  // três cartões: o 11 será reenviado; o 12 a equipe já respondeu; o 13 recusa e depois fica velho (descartado por idade)
  for (const lead of [11, 12, 13]) {
    assert.equal(await avisarGrupoDaFalha({ unit: u, leadId: lead }, { estado: 'ligado', env: ENV, enviar, nomeDoCartao: async () => 'MARIA DA SILVA' }), 'recusado');
  }
  assert.equal(enviados.length, 3);
  const pendentes = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM execution_steps s JOIN execution_traces t ON t.id = s.trace_id WHERE t.unit_id = ${u.id} AND starts_with(t.id, 'aviso-falha-grupo:') AND s.payload->>'estado' = 'pendente'`;
  assert.equal(Number(pendentes[0].n), 3);

  // envelhece a do 13 (3 h atrás)
  await prisma.$executeRaw`UPDATE execution_traces SET created_at = created_at - interval '3 hours' WHERE unit_id = ${u.id} AND lead_id = '13'`;

  evolucao = 'ok';
  const msg = (direcao: 'entrada' | 'saida', minAtras: number) => ({ id: `${direcao}${minAtras}`, em: new Date(Date.now() - minAtras * 60_000), direcao, autor: direcao === 'entrada' ? 'paciente' : 'equipe', autorNome: '', texto: 'Oi, preciso marcar', anexo: null, status: null });
  const r = await reenviarAvisosDaFalhaPendentes({
    env: ENV,
    enviar,
    estado: () => 'ligado',
    // o banco é compartilhado com os outros testes do arquivo: só esta unidade conta
    unidade: async (id) => (id === u.id ? u : null),
    oficiais: async (_u, leadId) => (leadId === 12 ? [msg('entrada', 30), msg('saida', 10)] : [msg('entrada', 30)]) as never,
  });
  assert.deepEqual({ enviados: r.enviados, desistidos: r.desistidos }, { enviados: 1, desistidos: 2 });
  assert.equal(enviados.length, 4, '3 da queda + 1 reenvio (o 12 e o 13 não saíram de novo)');

  const estado = async (lead: number) => {
    const p = (await prisma.executionStep.findFirstOrThrow({ where: { trace: { unitId: u.id, leadId: String(lead), id: { startsWith: 'aviso-falha-grupo:' } } } })).payload as Record<string, unknown>;
    return `${p.estado}${p.motivo ? `/${p.motivo}` : ''}`;
  };
  assert.equal(await estado(11), 'enviado');
  assert.equal(await estado(12), 'desistido/equipe_respondeu');
  assert.equal(await estado(13), 'desistido/velho');

  // a varredura seguinte não tem mais nada a fazer
  const de_novo = await reenviarAvisosDaFalhaPendentes({ env: ENV, enviar, estado: () => 'ligado', unidade: async (id) => (id === u.id ? u : null), oficiais: async () => [msg('entrada', 5)] as never });
  assert.deepEqual({ enviados: de_novo.enviados, desistidos: de_novo.desistidos }, { enviados: 0, desistidos: 0 });
  assert.equal(enviados.length, 4, 'e nada saiu de novo');

  // a consulta de contagem do PR: só o que SAIU. Contar as marcas sem olhar o estado daria 3.
  const contagem = await prisma.$queryRaw<Array<{ saiu: bigint; marcas: bigint; talvez: bigint }>>`
    SELECT count(*) FILTER (WHERE s.payload->>'estado' = 'enviado') AS saiu,
           count(*) AS marcas,
           count(*) FILTER (WHERE s.payload->>'estado' = 'incerto') AS talvez
      FROM execution_steps s JOIN execution_traces t ON t.id = s.trace_id
     WHERE t.unit_id = ${u.id} AND starts_with(t.id, 'aviso-falha-grupo:')`;
  assert.deepEqual({ saiu: Number(contagem[0].saiu), marcas: Number(contagem[0].marcas), talvez: Number(contagem[0].talvez) }, { saiu: 1, marcas: 3, talvez: 0 });
});

test('o id determinístico no banco: a segunda marca do MESMO cartão e janela é recusada (P2002) — entre processos —, e uma marca pendente é reaberta por quem vem depois', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const { idDaMarcaDoAviso } = await import('./erro-passa-a-equipe-aviso.js');
  const u = await unidade('u-det');
  const id = idDaMarcaDoAviso(u.id, 21, new Date());
  const a = { unitId: u.id, leadId: '21', titulo: 't', payload: {}, estado: 'enviando' as const };
  const [x, y] = await Promise.all([marcadorNoBanco.reivindicar(id, a), marcadorNoBanco.reivindicar(id, a)]);
  assert.deepEqual([x, y].sort(), ['novo', 'repetido'], 'dois processos: um só ganha');
  await marcadorNoBanco.concluir(id, 'pendente');
  assert.equal(await marcadorNoBanco.reivindicar(id, a), 'novo', 'pendente: quem chega depois reabre a marca');
  assert.equal(await marcadorNoBanco.reivindicar(id, a), 'repetido', 'e agora ela está enviando: ninguém mais');
});

test('uma marca DESISTIDA é reaberta por uma queda nova (id repetido): zera tentativas, tira o motivo, troca o texto — e a marca `enviado` NÃO é reaberta', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-reabre');
  const passo = async (id: string) => (await prisma.executionStep.findFirstOrThrow({ where: { traceId: id } })).payload as Record<string, unknown>;
  const a = (texto: string) => ({ unitId: u.id, leadId: '31', titulo: 't', payload: { leadId: 31, texto }, estado: 'enviando' as const });

  const id = `aviso-falha-grupo:${u.id}:31:1`;
  await marcadorNoBanco.reivindicar(id, a('às 20:05'));
  await marcadorNoBanco.concluir(id, 'pendente');
  await marcadorNoBanco.pegar(id); // tentativas 1
  await marcadorNoBanco.concluir(id, 'pendente');
  await marcadorNoBanco.concluir(id, 'desistido', 'tentativas');
  assert.equal(await marcadorNoBanco.reivindicar(id, a('às 20:45')), 'novo', 'queda nova no mesmo cartão e janela: reabre');
  assert.deepEqual({ estado: (await passo(id)).estado, tentativas: (await passo(id)).tentativas, motivo: (await passo(id)).motivo, texto: (await passo(id)).texto }, { estado: 'enviando', tentativas: 0, motivo: undefined, texto: 'às 20:45' });
  assert.equal(await marcadorNoBanco.reivindicar(id, a('às 20:50')), 'repetido', 'agora está enviando: ninguém mais');

  // enviado nunca é reaberto
  const ok = `aviso-falha-grupo:${u.id}:32:1`;
  await marcadorNoBanco.reivindicar(ok, { ...a('x'), leadId: '32' });
  await marcadorNoBanco.concluir(ok, 'enviado');
  assert.equal(await marcadorNoBanco.reivindicar(ok, { ...a('y'), leadId: '32' }), 'repetido');
  assert.equal((await passo(ok)).estado, 'enviado');
  assert.equal((await passo(ok)).texto, 'x', 'e o texto não é trocado');

  // pendente reaberto por queda nova: o texto novo substitui o antigo e a tentativa soma
  const pend = `aviso-falha-grupo:${u.id}:33:1`;
  await marcadorNoBanco.reivindicar(pend, { ...a('às 20:05'), leadId: '33' });
  await marcadorNoBanco.concluir(pend, 'pendente');
  assert.equal(await marcadorNoBanco.reivindicar(pend, { ...a('às 20:40'), leadId: '33' }), 'novo');
  assert.deepEqual({ texto: (await passo(pend)).texto, tentativas: (await passo(pend)).tentativas }, { texto: 'às 20:40', tentativas: 1 });
});

test('a varredura carrega a unidade COMPLETA (credenciais do Kommo): o cliente do Kommo é criado sem lançar', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { carregarUnidadeDoReenvio } = await import('./erro-passa-a-equipe-reenvio.js');
  const { createKommoClient } = await import('../services/kommo.service.js');
  const u = await prisma.unit.create({ data: { slug: 'u-creds', name: 'u-creds', kommoSubdomain: 'clinicacreds', kommoAccessToken: 'token-de-teste-123' } });
  const lida = await carregarUnidadeDoReenvio(u.id);
  assert.ok(lida);
  assert.equal(lida.kommoAccessToken, 'token-de-teste-123');
  assert.doesNotThrow(() => createKommoClient(lida), 'sem credenciais, o reenvio nunca leria a conversa e ficaria parado em silêncio');
  assert.equal(await carregarUnidadeDoReenvio('nao-existe'), null);
});

test('`desistido` só vale sobre marca PENDENTE (não passa por cima de enviando/enviado); e o relógio da marca renova na queda nova e no envio da marca reaberta', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-relogio');
  const passo = async (id: string) => (await prisma.executionStep.findFirstOrThrow({ where: { traceId: id } })).payload as Record<string, unknown>;
  const criado = async (id: string) => (await prisma.executionTrace.findUniqueOrThrow({ where: { id } })).createdAt.getTime();
  const a = (lead: number) => ({ unitId: u.id, leadId: String(lead), titulo: 't', payload: { leadId: lead, texto: 'x' }, estado: 'enviando' as const });

  // 1. desistir sobre enviando/enviado não faz nada; sobre pendente faz
  for (const [lead, estado] of [[41, 'enviando'], [42, 'enviado'], [43, 'pendente']] as const) {
    const id = `aviso-falha-grupo:${u.id}:${lead}:1`;
    await marcadorNoBanco.reivindicar(id, a(lead));
    if (estado !== 'enviando') await marcadorNoBanco.concluir(id, estado);
    await marcadorNoBanco.concluir(id, 'desistido', 'equipe_respondeu');
    assert.equal((await passo(id)).estado, estado === 'pendente' ? 'desistido' : estado, `desistir sobre ${estado}`);
  }

  // 2. o relógio: a marca nasceu há 100 min (queda antiga na mesma janela); a queda nova a reabre e o relógio volta a «agora»
  const id = `aviso-falha-grupo:${u.id}:44:1`;
  await marcadorNoBanco.reivindicar(id, a(44));
  await marcadorNoBanco.concluir(id, 'pendente');
  await marcadorNoBanco.concluir(id, 'desistido', 'tentativas');
  await prisma.$executeRaw`UPDATE execution_traces SET created_at = created_at - interval '100 minutes' WHERE id = ${id}`;
  assert.ok(Date.now() - (await criado(id)) > 99 * 60_000);
  assert.equal(await marcadorNoBanco.reivindicar(id, a(44)), 'novo');
  assert.ok(Math.abs(Date.now() - (await criado(id))) < 2 * 60_000, 'queda nova: relógio recomeça');

  // 3. marca reaberta pela varredura e que SAIU: o relógio é o do envio (a janela de 2 h do dedupe conta daqui); marca nunca reaberta não é tocada
  const id2 = `aviso-falha-grupo:${u.id}:45:1`;
  await marcadorNoBanco.reivindicar(id2, a(45));
  await marcadorNoBanco.concluir(id2, 'pendente');
  await prisma.$executeRaw`UPDATE execution_traces SET created_at = created_at - interval '100 minutes' WHERE id = ${id2}`;
  await marcadorNoBanco.pegar(id2);
  assert.ok(Date.now() - (await criado(id2)) > 99 * 60_000, 'pegar não mexe no relógio (a idade máxima conta da passagem)');
  await marcadorNoBanco.concluir(id2, 'enviado');
  assert.ok(Math.abs(Date.now() - (await criado(id2))) < 2 * 60_000, 'enviou: relógio do envio');
  const id3 = `aviso-falha-grupo:${u.id}:46:1`;
  await marcadorNoBanco.reivindicar(id3, a(46));
  await prisma.$executeRaw`UPDATE execution_traces SET created_at = created_at - interval '100 minutes' WHERE id = ${id3}`;
  await marcadorNoBanco.concluir(id3, 'enviado');
  assert.ok(Date.now() - (await criado(id3)) > 99 * 60_000, 'marca que nunca foi reaberta: intocada');
});

test('O «MARCOU» E O «NÃO FECHOU» (ligados em várias unidades) SE COMPORTAM COMO ANTES: sem tentativas na marca, sem trocar o texto, sem renovar o relógio, sem reabrir `desistido`', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-marcou');
  const passo = async (id: string) => (await prisma.executionStep.findFirstOrThrow({ where: { traceId: id } })).payload as Record<string, unknown>;
  const criado = async (id: string) => (await prisma.executionTrace.findUniqueOrThrow({ where: { id } })).createdAt.getTime();
  const velho = (id: string) => prisma.$executeRaw`UPDATE execution_traces SET created_at = created_at - interval '100 minutes' WHERE id = ${id}`;
  const a = (texto: string) => ({ unitId: u.id, leadId: '51', titulo: 't', payload: { texto }, estado: 'enviando' as const });

  for (const id of [`aviso-clinica:marcou:${u.id}:51:2026-12-10T09:00`, `aviso-clinica:naofechou:${u.id}:51:1`]) {
    // guardado/recusado → pendente → reaberto por `pegar` (a varredura do «marcou») e por reivindicar (chamada repetida) → enviado
    await marcadorNoBanco.reivindicar(id, a('original'));
    assert.equal((await prisma.executionTrace.findUniqueOrThrow({ where: { id } })).input && ((await prisma.executionTrace.findUniqueOrThrow({ where: { id } })).input as { origem?: string }).origem, 'aviso-clinica-agendamento');
    await marcadorNoBanco.concluir(id, 'pendente');
    await velho(id);
    assert.equal(await marcadorNoBanco.pegar(id), true);
    assert.deepEqual(await passo(id), { texto: 'original', estado: 'enviando' }, 'o payload é exatamente o de antes: nada de `tentativas`');
    await marcadorNoBanco.concluir(id, 'pendente');
    assert.equal(await marcadorNoBanco.reivindicar(id, a('outro texto')), 'novo', 'pendente reaberto por quem chega, como antes');
    assert.deepEqual(await passo(id), { texto: 'original', estado: 'enviando' }, 'o texto NÃO é trocado');
    await marcadorNoBanco.concluir(id, 'enviado');
    assert.ok(Date.now() - (await criado(id)) > 99 * 60_000, 'o relógio da marca NÃO é renovado (nem na reabertura nem no envio)');
    assert.equal((await passo(id)).estado, 'enviado');
    // `desistido` não existe nestes avisos e, se existisse, o id repetido segue recusado
    await marcadorNoBanco.concluir(id, 'pendente');
  }
  const id = `aviso-clinica:marcou:${u.id}:51:desistido`;
  await marcadorNoBanco.reivindicar(id, a('x'));
  await marcadorNoBanco.concluir(id, 'pendente');
  await marcadorNoBanco.concluir(id, 'desistido', 'x');
  assert.equal(await marcadorNoBanco.reivindicar(id, a('y')), 'repetido', 'só a marca do alerta da falha é reaberta depois de desistida');
});

test('`concluir` diz se mudou alguma coisa: desistir sobre marca que não está pendente devolve false', { skip: PULAR }, async (ctx) => {
  if (indisponivel) return ctx.skip(indisponivel);
  const { marcadorNoBanco } = await import('./aviso-clinica-agendamento.js');
  const u = await unidade('u-mudou');
  const id = `aviso-falha-grupo:${u.id}:61:1`;
  await marcadorNoBanco.reivindicar(id, { unitId: u.id, leadId: '61', titulo: 't', payload: {}, estado: 'enviando' });
  assert.equal(await marcadorNoBanco.concluir(id, 'desistido', 'x'), false, 'enviando: nada muda');
  await marcadorNoBanco.concluir(id, 'pendente');
  assert.equal(await marcadorNoBanco.concluir(id, 'desistido', 'x'), true);
});
