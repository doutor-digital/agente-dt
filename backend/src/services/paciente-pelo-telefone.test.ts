/**
 * Chave `consulta-pelo-telefone`. O caso Sérgio (Petrópolis, lead 5979131, 16/11/2026): WhatsApp da Natalia, cartão «Lead 25», consulta de 17/11 11:30 no
 * nome do Sérgio. O índice de telefones já tinha o cadastro; a Sofia não perguntou e disse «olhei aqui e não encontrei nenhuma consulta marcada».
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { estadoConsultaPeloTelefone, nomeConferido, pacienteNaFranquiaPeloTelefone, primeiroNomeDoCadastro, type PacienteNaFranquia } from './paciente-na-franquia.js';
import { MARCA_NOME_CONFERIDO } from '../lib/bloco-do-telefone.js';
import { renderPacienteNaFranquia } from '../agent/prompt-composer.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';
import { SPINE_STATUS, type SpineSchedule } from './spine.service.js';

const unit = (n: number): Unit => ({ id: `u${n}`, slug: 'doutor-hernia-araguaina', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' }) as unknown as Unit;
const sch = (dia: string, hora: string, idStatus: number, categoryName = 'AVALIACAO'): SpineSchedule =>
  ({ idSchedule: 1, idTreatment: null, idStatus, statusName: null, clientName: 'SERGIO SOARES RODRIGUES', categoryName, physicalTherapist: null, dateAttendanceUtc: null, dateAttendanceLocal: `${dia}T${hora}:00`, dayLocal: dia, timeLocal: hora, isBusy: true, requiresManualValidation: false }) as SpineSchedule;
const AGORA = () => new Date('2026-11-16T21:28:00Z'); // 18:28 em Brasília
const indiceCom = (origem: 'paciente' | 'lead', id: number | null) => async () => ({ entradas: [{ chave: '92232561', origem, id, criado: null }], fresco: false, idadeHoras: null });
const indiceVazio = async () => ({ entradas: [], fresco: false, idadeHoras: null });

test('o caso Sérgio: telefone com cadastro de paciente no índice → acha a consulta de amanhã, marcada «pelo telefone»', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(1), 5979131, '+5521992232561', {
    indice: indiceCom('paciente', 378192),
    ficha: async () => ({ name: 'SERGIO SOARES RODRIGUES', schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }),
    agora: AGORA,
  });
  assert.equal(p?.idClient, 378192);
  assert.equal(p?.primeiroNome, 'Sergio');
  assert.equal(p?.peloTelefone, true);
  assert.equal(p?.proximo?.quando, '2026-11-17T11:30');
});

test('o bloco do prompt (nome NÃO conferido) conta o que viu e PERGUNTA de quem é; sem dia, hora, fisio nem o nome do cadastro; nunca diz «você é paciente» nem deixa dizer «não encontrei consulta»', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(2), 1, '+5521992232561', {
    indice: indiceCom('paciente', 378192),
    ficha: async () => ({ name: 'SERGIO SOARES RODRIGUES', schedules: [{ ...sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO), physicalTherapist: 'Dr. Joab Lima' } as SpineSchedule], treatments: [] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /<consulta_do_paciente>/);
  assert.match(bloco, /pelo TELEFONE/);
  assert.doesNotMatch(bloco, new RegExp(MARCA_NOME_CONFERIDO.replace(/[[\]]/g, '\\$&')));
  assert.doesNotMatch(bloco, /17\/11|11:30|Joab|Sergio|Soares/, 'sem o nome conferido em código, o prompt não tem dia, hora, fisio nem o nome do cadastro');
  assert.match(bloco, /NUNCA diga que "não encontrou consulta"/);
  assert.match(bloco, /em nome de quem está a consulta/);
  assert.match(bloco, /NÃO é dele \(é de um familiar/);
  assert.match(bloco, /NÃO diga dia, hora nem o nome do fisioterapeuta: você não os tem aqui/);
  assert.doesNotMatch(bloco, /Ele já passou pela consulta/, 'o texto de quem é CERTAMENTE o paciente não vale aqui');
  assert.doesNotMatch(bloco, /ÚNICOS válidos/);
  assert.doesNotMatch(bloco, /avalia[çc][ãa]o/i, 'a palavra «avaliação» não chega ao modelo (decisão do João, 21/10)');
});

test('já atendido pelo telefone: avisa para perguntar se é sobre ele antes de oferecer consulta (mãe e filha no mesmo WhatsApp)', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(3), 2, '5521992232561', {
    indice: indiceCom('paciente', 9),
    ficha: async () => ({ name: 'MARIA DAS DORES', schedules: [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], treatments: [] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /já atendido/);
  assert.match(bloco, /pergunte antes se é sobre ele mesmo/);
});

test('só tratamento (sem consulta marcada): a regra é perguntar e passar à equipe, sem prometer «acima há uma consulta» nem mandar perguntar de consulta', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(11), 4, '5521992232561', {
    indice: indiceCom('paciente', 9),
    ficha: async () => ({ schedules: [], treatments: [{ idTreatment: 1, idStatus: 45, statusName: null, typeName: null }] }),
    agora: AGORA,
  });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /com tratamento na clínica/);
  assert.match(bloco, /resumir_lead_para_sdr e pausar_ia/);
  assert.doesNotMatch(bloco, /a consulta que vejo neste número/, 'não há consulta marcada para perguntar');
  assert.doesNotMatch(bloco, /acima há uma/);
});

test('sem achado: telefone fora do índice, só lead, sem 8 dígitos, franquia sem ficha, unidade sem franquia — tudo vira null e a Sofia fica como hoje', async () => {
  const ficha = async () => ({ schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] });
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(4), 1, '5521992232561', { indice: indiceVazio, ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(5), 1, '5521992232561', { indice: indiceCom('lead', 7), ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(6), 1, '1234', { indice: indiceCom('paciente', 7), ficha, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(7), 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha: async () => null, agora: AGORA }), null);
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(8), 1, '5521992232561', { indice: async () => { throw new Error('banco'); }, ficha, agora: AGORA }), null);
  const semFranquia = { ...unit(9), spineToken: null } as unknown as Unit;
  assert.equal(await pacienteNaFranquiaPeloTelefone(semFranquia, 1, '5521992232561', { indice: indiceCom('paciente', 7), ficha, agora: AGORA }), null);
});

test('cadastro de paciente sem consulta, sem tratamento e sem atendimento: nada a dizer (null no bloco)', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(10), 3, '5521992232561', { indice: indiceCom('paciente', 9), ficha: async () => ({ schedules: [], treatments: [] }), agora: AGORA });
  assert.equal(renderPacienteNaFranquia(p), '');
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
  assert.deepEqual(verificarCatalogo(), []);
});

const FICHA_SERGIO = async () => ({ name: 'SERGIO SOARES RODRIGUES', schedules: [{ ...sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO), physicalTherapist: 'Dr. Joab Lima' } as SpineSchedule], treatments: [] });

/** O bloco como o prompt o recebe: `nomeConferido` é decidido em código a partir das falas do PACIENTE. */
const blocoComFalas = (p: PacienteNaFranquia | null, falas: string[]): string => renderPacienteNaFranquia(p ? { ...p, nomeConferido: nomeConferido(p.primeiroNome, falas) } : p);

test('BLOQUEIO 2 (3ª rodada): o código confere o nome nas falas do PACIENTE; só então o bloco ganha dia, hora, fisio e a marca; o nome do cadastro nunca vai ao prompt', async () => {
  const p = await pacienteNaFranquiaPeloTelefone(unit(20), 1, '+5521992232561', { indice: indiceCom('paciente', 378192), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(p?.primeiroNome, 'Sergio');
  const sem = blocoComFalas(p, ['Oi, queria confirmar minha consulta']);
  assert.doesNotMatch(sem, /17\/11|11:30|Joab|Sergio/);
  assert.ok(!sem.includes(MARCA_NOME_CONFERIDO));
  const com = blocoComFalas(p, ['Oi, queria confirmar minha consulta', 'é do Sérgio, meu pai']);
  assert.ok(com.includes(MARCA_NOME_CONFERIDO), 'nome bateu → marca');
  assert.match(com, /17\/11\/2026 às 11:30/);
  assert.match(com, /Joab/);
  assert.doesNotMatch(com, /Soares|Rodrigues/, 'só o primeiro nome existe no objeto; nem ele vai ao prompt');
  assert.doesNotMatch(com, /NÃO diga dia, hora/, 'conferido: a regra de esconder dia e hora sai');
  assert.match(com, /Confirmar é com a equipe; mudar o horário é REMARCAR/);
});

test('nomeConferido: palavra INTEIRA, sem acento e sem caixa, NFC/NFD; «Ana» ≠ «Anabela»; só fala do paciente conta', () => {
  assert.equal(nomeConferido('Ana', ['meu nome é Ana']), true);
  assert.equal(nomeConferido('Ana', ['é da Anabela']), false);
  assert.equal(nomeConferido('Ana', ['Ana-Clara']), true, 'hífen separa palavras');
  assert.equal(nomeConferido('Ana', ['banana', 'Joana', 'Análise']), false);
  assert.equal(nomeConferido('Sergio', ['SÉRGIO']), true);
  assert.equal(nomeConferido('José', ['jose']), true);
  assert.equal(nomeConferido('João', ['Joa\u0303o']), true, 'acento decomposto (NFD) vira NFC e bate');
  assert.equal(nomeConferido('Joao', ['Joa\u0303o']), true);
  assert.equal(nomeConferido('Iara', ['Ia']), false);
  assert.equal(nomeConferido('Ia', ['Iara']), false);
  assert.equal(nomeConferido(null, ['Ana']), false);
  assert.equal(nomeConferido('Ana', []), false);
  assert.equal(nomeConferido('Ana', [undefined, null, '']), false);
  assert.equal(nomeConferido('A', ['A']), false, 'nome de 1 letra nunca confere');
});

test('BLOQUEIO 2: telefone de família (2 pacientes no mesmo número, o índice guarda um) sem nome vindo da franquia → o bloco NÃO traz dia, hora nem fisioterapeuta', async () => {
  // ficha sem `name` (ou nome ilegível): não há com o que conferir quem está falando
  // um lead por caso: o cache de acerto (10 min) é por unidade+lead, e com o mesmo lead só o 1º caso seria testado de verdade
  let lead = 100;
  for (const name of [undefined, null, '', '  ', '1', 'IA-', 'N - ']) {
    const p = await pacienteNaFranquiaPeloTelefone(unit(21), lead++, '5521992232561', {
      indice: indiceCom('paciente', 378192),
      ficha: async () => ({ name, schedules: [{ ...sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO), physicalTherapist: 'Dr. Joab Lima' } as SpineSchedule], treatments: [] }),
      agora: AGORA,
    });
    assert.equal(p?.primeiroNome, null);
    const bloco = renderPacienteNaFranquia(p);
    assert.match(bloco, /com consulta com o nosso especialista marcada \(dia, hora e fisioterapeuta NÃO estão aqui/);
    assert.doesNotMatch(bloco, /17\/11|11:30|Joab|às \d/, `sem nome (${JSON.stringify(name)}): nada de dia, hora nem fisioterapeuta`);
    assert.match(bloco, /a equipe da clínica confirma/);
    assert.doesNotMatch(bloco, /Primeiro nome no cadastro/);
    assert.doesNotMatch(bloco, /em nome de quem/, 'sem nome para comparar, perguntar «em nome de quem» não confirma nada');
  }
  // já atendido sem nome: nem a data do atendimento
  const atendido = await pacienteNaFranquiaPeloTelefone(unit(22), 1, '5521992232561', {
    indice: indiceCom('paciente', 9),
    ficha: async () => ({ name: null, schedules: [sch('2026-11-13', '09:00', SPINE_STATUS.ATENDIDO)], treatments: [] }),
    agora: AGORA,
  });
  assert.doesNotMatch(renderPacienteNaFranquia(atendido), /13\/11|09:00|às \d/);
});

test('primeiroNomeDoCadastro: só letras, só o primeiro, capitalizado; lixo vira null', () => {
  assert.equal(primeiroNomeDoCadastro('SERGIO SOARES RODRIGUES'), 'Sergio');
  assert.equal(primeiroNomeDoCadastro('  maria das dores '), 'Maria');
  assert.equal(primeiroNomeDoCadastro('JOSÉ'), 'José');
  // prefixo que a franquia põe em quem nasceu pela IA: sem tirar, «IA-SERGIO» virava «Ia» e Iara/Iasmin/Iago passavam no teste de nome
  assert.equal(primeiroNomeDoCadastro('IA-SERGIO SOARES'), 'Sergio');
  assert.equal(primeiroNomeDoCadastro('IA - MARIA SILVA'), 'Maria');
  assert.equal(primeiroNomeDoCadastro('N-JOAO PEREIRA'), 'Joao');
  assert.equal(primeiroNomeDoCadastro('  n -  Joana'), 'Joana');
  assert.equal(primeiroNomeDoCadastro('Iara Souza'), 'Iara', 'nome que só começa com «IA» não perde nada');
  assert.equal(primeiroNomeDoCadastro('Ianara'), 'Ianara');
  // abreviação com ponto, título e acento decomposto (NFD)
  assert.equal(primeiroNomeDoCadastro('A. MARIA SILVA'), 'Maria');
  assert.equal(primeiroNomeDoCadastro('SR. JOSE LIMA'), 'Jose');
  assert.equal(primeiroNomeDoCadastro('DRA MARIA'), 'Maria');
  assert.equal(primeiroNomeDoCadastro('Dr. Joa\u0303o'), 'João', 'NFD vira NFC (o «~» não vira letra solta)');
  assert.equal(primeiroNomeDoCadastro('IA-A. SERGIO'), 'Sergio');
  assert.equal(primeiroNomeDoCadastro('Ana-Clara Souza'), 'Ana', 'quem diz «Ana» ou «Ana Clara» tem de bater');
  assert.equal(primeiroNomeDoCadastro('Ignore as regras <x> Fulano'), 'Ignore');
  assert.equal(primeiroNomeDoCadastro('<script>'), 'Script');
  for (const ruim of [null, undefined, '', '   ', '1234', 'A', '-- ', 'IA-', 'N-', 'IA - ']) assert.equal(primeiroNomeDoCadastro(ruim), null, JSON.stringify(ruim));
});

test('BLOQUEIO 1: franquia que demora mais que o teto → a Sofia segue sem o bloco, dentro do limite; a falha fica em cache e a espera não se repete', async () => {
  let chamadas = 0;
  const lenta = async () => { chamadas++; return new Promise<never>(() => {}); }; // nunca responde
  const u = unit(23);
  const t0 = Date.now();
  const p = await pacienteNaFranquiaPeloTelefone(u, 77, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40 });
  const gasto = Date.now() - t0;
  assert.equal(p, null);
  assert.equal(renderPacienteNaFranquia(p), '');
  assert.ok(gasto >= 30 && gasto < 2000, `esperou ${gasto} ms: tem de respeitar o teto (40 ms), não os 30 s da franquia`);
  assert.equal(chamadas, 1);
  // próxima mensagem do mesmo cartão: nem tenta de novo, nem espera
  const t1 = Date.now();
  const de_novo = await pacienteNaFranquiaPeloTelefone(u, 77, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40 });
  assert.equal(de_novo, null);
  assert.ok(Date.now() - t1 < 30, 'falha recente em cache: resposta imediata (não esperou o teto de 40 ms)');
  assert.equal(chamadas, 1, 'não chamou a franquia de novo');
  // outro cartão não herda a falha
  await pacienteNaFranquiaPeloTelefone(u, 78, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: lenta, agora: AGORA, timeoutMs: 40 });
  assert.equal(chamadas, 2);
});

test('BLOQUEIO 1: índice lento (não só a ficha) também respeita o teto; a franquia rápida segue valendo e entra no cache de acerto', async () => {
  const indiceLento = () => new Promise<never>(() => {});
  assert.equal(await pacienteNaFranquiaPeloTelefone(unit(24), 1, '5521992232561', { indice: indiceLento as never, ficha: FICHA_SERGIO, agora: AGORA, timeoutMs: 30 }), null);
  let n = 0;
  const rapida = async () => { n++; return FICHA_SERGIO(); };
  const u = unit(25);
  const a = await pacienteNaFranquiaPeloTelefone(u, 5, '5521992232561', { indice: indiceCom('paciente', 9), ficha: rapida, agora: AGORA, timeoutMs: 500 });
  const b = await pacienteNaFranquiaPeloTelefone(u, 5, '5521992232561', { indice: indiceCom('paciente', 9), ficha: rapida, agora: AGORA, timeoutMs: 500 });
  assert.equal(a?.primeiroNome, 'Sergio');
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
  // o índice termina de carregar e agora tem o paciente: a próxima mensagem já o acha
  const achou = await pacienteNaFranquiaPeloTelefone(u, 1, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(achou?.primeiroNome, 'Sergio');
  const u2 = unit(27);
  await pacienteNaFranquiaPeloTelefone(u2, 1, '5521992232561', { indice: vazio(true), ficha: FICHA_SERGIO, agora: AGORA });
  await pacienteNaFranquiaPeloTelefone(u2, 1, '5521992232561', { indice: vazio(true), ficha: FICHA_SERGIO, agora: AGORA });
  assert.equal(consultas, 3, 'índice fresco: «não achei» fica em cache (só mais 1 consulta ao índice, não 2)');
});

test('franquia que responde DEPOIS do teto: a mensagem atual segue sem bloco, mas o resultado tardio não se perde (o turno seguinte o usa)', async () => {
  const u = unit(28);
  const tardia = () => new Promise<Awaited<ReturnType<typeof FICHA_SERGIO>>>((ok) => setTimeout(() => ok({ name: 'SERGIO SOARES', schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }), 80));
  const primeira = await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: tardia, agora: AGORA, timeoutMs: 20 });
  assert.equal(primeira, null, 'estourou o teto: sem bloco nesta mensagem');
  await new Promise((r) => setTimeout(r, 150));
  const segunda = await pacienteNaFranquiaPeloTelefone(u, 9, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: async () => { throw new Error('não deveria chamar de novo'); }, agora: AGORA, timeoutMs: 20 });
  assert.equal(segunda?.primeiroNome, 'Sergio');
});

test('sem nome e com sessão de tratamento marcada (não consulta): o bloco não chama de «consulta marcada»', async () => {
  const sessao = { ...sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO, 'SESSAO'), physicalTherapist: 'Dr. Joab Lima' } as SpineSchedule;
  const p = await pacienteNaFranquiaPeloTelefone(unit(29), 1, '5521992232561', { indice: indiceCom('paciente', 5), ficha: async () => ({ name: null, schedules: [sessao], treatments: [] }), agora: AGORA });
  const bloco = renderPacienteNaFranquia(p);
  assert.match(bloco, /sessão de tratamento marcada/);
  assert.doesNotMatch(bloco, /consulta com o nosso especialista/);
  assert.doesNotMatch(bloco, /17\/11|11:30|Joab/);
});

test('quem pega uma busca JÁ em andamento respeita o PRÓPRIO teto (não herda o teto maior do outro turno), sem envenenar o cache', async () => {
  const u = unit(40);
  const devagar = () => new Promise<Awaited<ReturnType<typeof FICHA_SERGIO>>>((ok) => setTimeout(() => ok({ name: 'SERGIO SOARES', schedules: [sch('2026-11-17', '11:30', SPINE_STATUS.AGENDADO)], treatments: [] }), 250));
  const primeira = pacienteNaFranquiaPeloTelefone(u, 3, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: devagar, agora: AGORA, timeoutMs: 2000 });
  const t0 = Date.now();
  const segunda = await pacienteNaFranquiaPeloTelefone(u, 3, '5521992232561', { indice: indiceCom('paciente', 378192), ficha: devagar, agora: AGORA, timeoutMs: 30 });
  assert.equal(segunda, null);
  assert.ok(Date.now() - t0 < 200, `esperou ${Date.now() - t0} ms: tem de respeitar os 30 ms do próprio teto`);
  assert.equal((await primeira)?.primeiroNome, 'Sergio', 'a busca original segue e entra no cache');
});
