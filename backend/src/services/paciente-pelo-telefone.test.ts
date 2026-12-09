/**
 * Chave `consulta-pelo-telefone`. O caso real (Petrópolis, lead 5979131, 16/11/2026): WhatsApp de uma familiar, cartão «Lead 25», consulta de 17/11 11:30 no
 * nome do paciente. O índice de telefones já tinha o cadastro; a Sofia não perguntou e disse «olhei aqui e não encontrei nenhuma consulta marcada».
 *
 * Desenho final (4ª rodada do sênior): o telefone NÃO prova de quem é o cadastro, então o bloco (`<cadastro_pelo_telefone>`, etiqueta própria) só diz
 * que EXISTE cadastro — nunca data, hora, fisioterapeuta, nome nem valor.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { estadoConsultaPeloTelefone, pacienteNaFranquiaPeloTelefone } from './paciente-na-franquia.js';
import { cabeBuscaPeloTelefone, renderCadastroPeloTelefone } from '../agent/prompt-composer.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';
import { SPINE_STATUS, type SpineSchedule } from './spine.service.js';

const unit = (n: number): Unit => ({ id: `u${n}`, slug: 'doutor-hernia-araguaina', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number, categoryName = 'AVALIACAO'): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'SERGIO SOARES RODRIGUES', categoryName, physicalTherapist: 'Dr. Joab Lima', dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z'); // 18:28 em Brasília
const indiceCom = (origem: 'paciente' | 'lead', id: number | null, fresco = false) => async () => ({ entradas: [{ chave: '92232561', origem, id, criado: null }], fresco, idadeHoras: null });
const indiceVazio = async () => ({ entradas: [], fresco: false, idadeHoras: null });
const FICHA_SERGIO = async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] });

test('o caso Sérgio: telefone com cadastro de paciente no índice → acha o cadastro (a ficha com a consulta de amanhã)', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(1), 5979131, '+5521992232561', { indice: indiceCom('paciente', 378192), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(p?.idClient, 378192);
  assert.equal(p?.proximo?.quando, '2026-11-17T11:30');
});

test('o bloco tem etiqueta PRÓPRIA, só diz que EXISTE cadastro (nada de consulta, tratamento, atendimento, data, nome, fisio ou valor) e manda acionar a equipe por TAREFA', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(2), 1, '+5521992232561', { indice: indiceCom('paciente', 378192), ficha: FICHA_SERGIO, agora: AGORA });
  const bloco = renderCadastroPeloTelefone(p);
  assert.match(bloco, /^<cadastro_pelo_telefone>/);
  assert.doesNotMatch(bloco, /consulta_do_paciente/, 'nenhuma trava lê este bloco como prova de consulta: a etiqueta é outra');
  assert.match(bloco, /pelo TELEFONE/);
  assert.match(bloco, /existe cadastro de paciente na clínica com este telefone \(pode ser de outra pessoa da família\)/);
  assert.doesNotMatch(bloco, /17\/11|11:30|11h|2026|Joab|Sergio|Sérgio|Soares|R\$|\d{1,2}:\d{2}/, 'sem data, hora, fisioterapeuta, nome nem valor');
  assert.doesNotMatch(bloco, /consulta marcada|tratamento na clínica|já foi atendido|em tratamento|atendid/i, 'dado de saúde de outra pessoa: o bloco não diferencia consulta, tratamento nem atendimento');
  assert.match(bloco, /NUNCA diga que "não encontrou consulta" nem que "não encontrou cadastro"/);
  assert.match(bloco, /PRIMEIRO pergunte "em nome de quem está a consulta\?"; depois diga que a equipe da clínica confirma o horário certinho e chame criar_tarefa\(\{ text: "Confirmar a consulta com o paciente, em nome de <nome que ele disse>"/);
  assert.doesNotMatch(bloco, /resumir_lead_para_sdr/, 'resumir_lead_para_sdr só posta nota no Kommo: não aciona ninguém');
  assert.match(bloco, /A tarefa é o que aciona a equipe/);
  assert.match(bloco, /botões «Confirmar presença» e «Preciso remarcar» seguem ESTA regra[^\n]*não chame confirmar_presenca, consultar_horarios nem remarcar_consulta/);
  assert.match(bloco, /consulta NOVA para si, siga o fluxo normal/);
  assert.match(bloco, /NÃO chame pausar_ia só por causa deste bloco/);
  assert.doesNotMatch(bloco, /(?<!NÃO )chame[^.\n]*pausar_ia/, 'nada manda pausar a IA');
  assert.doesNotMatch(bloco, /avalia[çc][ãa]o/i, 'a palavra «avaliação» não chega ao modelo (decisão do João, 21/10)');
  assert.doesNotMatch(bloco, /você já é paciente/i);
});

test('consulta marcada, sessão de tratamento, tratamento aberto, já atendido, atendimento há mais de 90 dias e cadastro vazio: o bloco é o MESMO (só «existe cadastro»)', async () => {
  const fichas: Array<[number, Parameters<typeof pacienteNaFranquiaPeloTelefone>[3]]> = [
    [3, { ficha: FICHA_SERGIO }],
    [11, { ficha: async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO, 'SESSAO')], treatments: [] }) }],
    [13, { ficha: async () => ({ schedules: [], treatments: [{ idTreatment: 1, idStatus: 45, statusName: null, typeName: null }] }) }],
    [14, { ficha: async () => ({ schedules: [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], treatments: [] }) }],
    [15, { ficha: async () => ({ schedules: [sch('2026-05-02', '09:00', SPINE_STATUS.ATENDIDO)], treatments: [] }) }],
    [16, { ficha: async () => ({ schedules: [], treatments: [] }) }],
  ];
  const blocos = new Set<string>();
  for (const [n, deps] of fichas) {
    const p = await pacienteNaFranquiaPeloTelefone(unit(n), n, '5521992232561', { indice: indiceCom('paciente', 9), agora: AGORA, ...deps });
    assert.ok(p, `caso ${n}: achou o cadastro`);
    const b = renderCadastroPeloTelefone(p);
    assert.notEqual(b, '', `caso ${n}: «existe cadastro» sempre gera o bloco (inclusive atendimento antigo e cadastro vazio)`);
    blocos.add(b);
  }
  assert.equal(blocos.size, 1, 'o bloco não diferencia consulta, tratamento nem atendimento');
});

test('a busca pelo telefone só cabe no cartão NOVO e VAZIO: com o cartão «agendado/paciente», com consulta ou com o que a busca por nome achou, não entra', () => {
  assert.equal(cabeBuscaPeloTelefone({ pacienteFranquia: null, consulta: null, jaAgendadoOuPaciente: false }), true);
  assert.equal(cabeBuscaPeloTelefone({ pacienteFranquia: null, consulta: null, jaAgendadoOuPaciente: undefined }), true, 'sem etapa lida = cartão vazio');
  assert.equal(cabeBuscaPeloTelefone({ pacienteFranquia: null, consulta: null, jaAgendadoOuPaciente: true }), false, 'cartão agendado/paciente: o bloco da etapa manda (TRATAMENTO: nunca agende do zero, pausar_ia)');
  assert.equal(cabeBuscaPeloTelefone({ pacienteFranquia: { idClient: 1 }, consulta: null, jaAgendadoOuPaciente: false }), false);
  assert.equal(cabeBuscaPeloTelefone({ pacienteFranquia: null, consulta: { quando: 'x' }, jaAgendadoOuPaciente: false }), false);
});

test('sem achado: telefone fora do índice, só lead, sem 8 dígitos, franquia sem ficha, banco fora, unidade sem franquia — tudo vira null e o bloco vira vazio', async () => {
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(4), 1, '5521992232561', { indice: indiceVazio, ficha: FICHA_SERGIO, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(5), 1, '5521992232561', { indice: indiceCom('lead', 7), ficha: FICHA_SERGIO, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(6), 1, '1234', { indice: indiceCom('paciente', 7), ficha: FICHA_SERGIO, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(7), 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha: async () => null, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(8), 1, '5521992232561', { indice: async () => { throw new Error('banco'); }, ficha: FICHA_SERGIO, agora: AGORA }), null);
  const semFranquia = { ...unit(9), spineToken: null } as unknown as Unit;
  assert.equal(await pacienteNaFranquiaPeloTelefone(semFranquia, 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha: FICHA_SERGIO, agora: AGORA }), null);
  assert.equal(renderCadastroPeloTelefone(null), '');
});

test('a chave nasce desligada; Caxias e Petrópolis valem desligado mesmo com `*` ou linha gravada; o catálogo segue sem problema', () => {
  _esquecerOBancoParaTeste();
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-araguaina', {} as NodeJS.ProcessEnv), 'desligado');
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-araguaina', { CONSULTA_PELO_TELEFONE_SLUGS: '*' } as NodeJS.ProcessEnv), 'ligado');
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    _semearParaTeste([{ slug, automacao: 'consulta-pelo-telefone', estado: 'ligado' }]);
    assert.equal(estadoConsultaPeloTelefone(slug, { CONSULTA_PELO_TELEFONE_SLUGS: '*' } as NodeJS.ProcessEnv), 'desligado', slug);
  }
  _semearParaTeste([{ slug: 'doutor-hernia-taubate', automacao: 'consulta-pelo-telefone', estado: 'seco' }]);
  assert.equal(estadoConsultaPeloTelefone('doutor-hernia-taubate', {} as NodeJS.ProcessEnv), 'seco');
  _esquecerOBancoParaTeste();
  const a = AUTOMACOES.find((x) => x.id === 'consulta-pelo-telefone');
  assert.ok(a);
  assert.equal(a.temSeco, true);
  assert.match(a.pegadinha ?? '', /NUNCA traz dia, hora, fisioterapeuta, nome nem valor/);
  assert.match(a.pegadinha ?? '', /diz só que EXISTE cadastro/);
  assert.match(a.pegadinha ?? '', /criar_tarefa/);
  assert.match(a.pegadinha ?? '', /resumir_lead_para_sdr só posta nota no Kommo/);
  assert.deepEqual(verificarCatalogo(), []);
});

test('TETO: franquia que demora mais que o teto → a Sofia segue sem o bloco, dentro do limite; a falha fica em cache e a espera não se repete', async () => {
  let chamadas = 0;
  const lenta = async () => { chamadas++; return new Promise<never>(() => {}); }; // nunca responde
  const u = unit(23);
  const t0 = Date.now();
  const p = await pacienteNaFranquiaPeloTelefone(u, 77, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40, tetoCheioMs: 40 });
  const gasto = Date.now() - t0;
  assert.equal(p, null);
  assert.equal(renderCadastroPeloTelefone(p), '');
  assert.ok(gasto >= 30 && gasto < 2000, `esperou ${gasto} ms: tem de respeitar o teto (40 ms), não os 30 s da franquia`);
  assert.equal(chamadas, 1);
  const t1 = Date.now();
  const de_novo = await pacienteNaFranquiaPeloTelefone(u, 77, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40, tetoCheioMs: 40 });
  assert.equal(de_novo, null);
  assert.ok(Date.now() - t1 < 30, 'falha recente em cache: resposta imediata (não esperou o teto de 40 ms)');
  assert.equal(chamadas, 1, 'não chamou a franquia de novo');
  await pacienteNaFranquiaPeloTelefone(u, 78, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40, tetoCheioMs: 40 });
  assert.equal(chamadas, 2, 'outro cartão não herda a falha');
});

test('TETO: índice lento (não só a ficha) também respeita o teto; a franquia rápida segue valendo e entra no cache de acerto', async () => {
  const indiceLento = () => new Promise<never>(() => {});
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(24), 1, '5521992232561', { indice: indiceLento as never, ficha: FICHA_SERGIO, agora: AGORA, timeoutMs: 30 }), null);
  let n = 0;
  const rapida = async () => { n++; return FICHA_SERGIO(); };
  const u = unit(25);
  const a = await pacienteNaFranquiaPeloTelefone(u, 5, '5521992232561', { indice: indiceCom('paciente', 9), ficha: rapida, agora: AGORA, timeoutMs: 500 });
  const b = await pacienteNaFranquiaPeloTelefone(u, 5, '5521992232561', { indice: indiceCom('paciente', 9), ficha: rapida, agora: AGORA, timeoutMs: 500 });
  assert.equal(a?.idClient, 9);
  assert.equal(b, a);
  assert.equal(n, 1);
});

test('«não achei» só fica em cache com o índice FRESCO (chave recém-ligada: índice ainda carregando não pode negar por 10 min); com índice fresco, fica', async () => {
  let consultas = 0;
  const vazio = (fresco: boolean) => async () => { consultas++; return { entradas: [], fresco, idadeHoras: fresco ? 1 : null }; };
  const u = unit(26);
  await pacienteNaFranquiaPeloTelefone(u, 1, '5521992232561', { indice: vazio(false), ficha: FICHA_SERGIO, agora: AGORA });
  await pacienteNaFranquiaPeloTelefone(u, 1, '5521992232561', { indice: vazio(false), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(consultas, 2, 'índice não fresco: não guardou o «não achei»');
  const achou = await pacienteNaFranquiaPeloTelefone(u, 1, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(achou?.idClient, 378192);
  const u2 = unit(27);
  await pacienteNaFranquiaPeloTelefone(u2, 1, '5521992232561', { indice: vazio(true), ficha: FICHA_SERGIO, agora: AGORA });
  await pacienteNaFranquiaPeloTelefone(u2, 1, '5521992232561', { indice: vazio(true), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(consultas, 3, 'índice fresco: «não achei» fica em cache (só mais 1 consulta ao índice, não 2)');
});

test('franquia que responde DEPOIS do teto: a mensagem atual segue sem bloco, mas o resultado tardio não se perde (o turno seguinte o usa)', async () => {
  const u = unit(28);
  const tardia = () => new Promise<Awaited<ReturnType<typeof FICHA_SERGIO>>>((ok) => setTimeout(() => ok({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }), 80));
  const primeira = await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: tardia, agora: AGORA, timeoutMs: 20 });
  assert.equal(primeira, null, 'estourou o teto: sem bloco nesta mensagem');
  await new Promise((r) => setTimeout(r, 150));
  const segunda = await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: async () => { throw new Error('não deveria chamar de novo'); }, agora: AGORA, timeoutMs: 20 });
  assert.equal(segunda?.idClient, 378192);
});

test('quem pega uma busca JÁ em andamento respeita o PRÓPRIO teto (não herda o teto maior do outro turno), sem envenenar o cache', async () => {
  const u = unit(40);
  const devagar = () => new Promise<Awaited<ReturnType<typeof FICHA_SERGIO>>>((ok) => setTimeout(() => ok({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }), 250));
  const primeira = pacienteNaFranquiaPeloTelefone(u, 3, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: devagar, agora: AGORA, timeoutMs: 2000 });
  const t0 = Date.now();
  const segunda = await pacienteNaFranquiaPeloTelefone(u, 3, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: devagar, agora: AGORA, timeoutMs: 30 });
  assert.equal(segunda, null);
  assert.ok(Date.now() - t0 < 200, `esperou ${Date.now() - t0} ms: tem de respeitar os 30 ms do próprio teto`);
  assert.equal((await primeira)?.idClient, 378192, 'a busca original segue e entra no cache');
});

test('o teto CURTO de um turno (sobra do teto da busca por nome) estourar NÃO grava a falha de 3 min; o teto CHEIO estourar grava', async () => {
  let chamadas = 0;
  const lenta = async () => { chamadas++; return new Promise<never>(() => {}); };
  const u = unit(41);
  // teto curto (< TIMEOUT_FRANQUIA_MS): não envenena as próximas mensagens
  assert.equal(await pacienteNaFranquiaPeloTelefone(u, 8, '5521992232561', { indice: indiceCom('paciente', 9), ficha: lenta, agora: AGORA, timeoutMs: 20 }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(u, 8, '5521992232561', { indice: indiceCom('paciente', 9), ficha: lenta, agora: AGORA, timeoutMs: 20 }), null);
  assert.equal(chamadas, 2, 'sem falha gravada: a segunda mensagem tentou de novo');
  // erro de verdade grava mesmo com teto curto
  let erros = 0;
  const quebra = async () => { erros++; throw new Error('franquia 500'); };
  await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 9), ficha: quebra, agora: AGORA, timeoutMs: 20 });
  await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 9), ficha: quebra, agora: AGORA, timeoutMs: 20 });
  assert.equal(erros, 1, 'erro real fica em cache por 3 min');
});
