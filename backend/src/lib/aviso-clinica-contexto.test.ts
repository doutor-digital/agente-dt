/**
 * R-146 (Salto, 25/11/2026): «vocês estão pedindo para retomar, mas vocês estão vendo o contexto? A IA falhou, ela reclamou e marcou em outra unidade.»
 * Prova: o aviso «ofereceu e não fechou» não sai quando a conversa já tem desfecho, e quando sai diz o que foi oferecido e manda LER a conversa.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMACOES, verificarCatalogo } from './automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import {
  decisaoDoContexto,
  desfechoNasFalas,
  estadoDoContexto,
  leituraDaFala,
  lerContextoDoAviso,
  resumoDaOferta,
  type LeituraDoBanco,
} from './aviso-clinica-contexto.js';
import { textoNaoFechou } from './aviso-clinica-agendamento.js';
import { fraseDoContexto, textoTelegramPerdido } from './agendamento-perdido-worker.js';

const unit = { id: 'u-salto', slug: 'doutor-hernia-salto', kommoSubdomain: 'salto' };
const ofereceuEm = new Date('2026-11-25T20:00:00Z'); // só para o texto do Telegram
const campo = (field_name: string, value: unknown) => ({ field_id: 1, field_name, values: [{ value }] });
const cartao = (...campos: Array<ReturnType<typeof campo>>) => ({ custom_fields_values: campos as never });

function leitura(o: Partial<{ falas: string[]; oferta: string | null; cadastros: Array<'paciente' | 'lead'> }> = {}): LeituraDoBanco {
  return {
    falasDepois: async () => o.falas ?? [],
    textoDaOferta: async () => o.oferta ?? null,
    cadastrosEmOutraUnidade: async () => o.cadastros ?? [],
  };
}

// ── a chave ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('chave: nasce DESLIGADA, a lista do .env liga e a tela põe em seco; o catálogo segue sem problema', () => {
  _esquecerOBancoParaTeste();
  assert.equal(estadoDoContexto('doutor-hernia-salto', ''), 'desligado');
  assert.equal(estadoDoContexto('doutor-hernia-salto', 'doutor-hernia-salto'), 'ligado');
  _semearParaTeste([{ slug: 'doutor-hernia-tatui', automacao: 'aviso-clinica-com-contexto', estado: 'seco' }]);
  assert.equal(estadoDoContexto('doutor-hernia-tatui', ''), 'seco');
  _esquecerOBancoParaTeste();
  const a = AUTOMACOES.find((x) => x.id === 'aviso-clinica-com-contexto');
  assert.ok(a);
  assert.equal(a.chave, 'AVISO_CLINICA_COM_CONTEXTO_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
});

// ── o que o paciente disse ──────────────────────────────────────────────────────────────────────────────────────────

test('recusa clara e «já resolvi» claro são reconhecidos', () => {
  for (const f of ['Não tenho interesse, obrigada', 'Oi, boa tarde! Desisti', 'desisti', 'não quero mais', 'Pode cancelar', 'não tenho mais interesse. obrigado!']) {
    assert.equal(leituraDaFala(f), 'recusou', f);
  }
  for (const f of ['já marquei em outra clínica', 'Demorou, já marquei em outro lugar', 'agendei lá', 'Eu já marquei com outra doutora', 'já marquei no particular']) {
    assert.equal(leituraDaFala(f), 'ja-resolveu', f);
  }
});

test('o paciente que está só pensando, perguntando ou recusando o HORÁRIO continua sendo lead (não cala o aviso)', () => {
  for (const f of [
    'vou ver com meu marido e te falo',
    'não quero de manhã, só à tarde', // recusa o horário, não o serviço
    'não quero esperar tanto',
    'ainda não marquei', // negação: nada marcado
    'já marquei?', // pergunta
    'será que eu já marquei em outra clínica?', // pergunta
    'quero marcar',
    'tem outra unidade perto de Salto?',
    'depois eu vejo',
    // negociação e negação: NÃO são recusa nem «já resolvi» (o aviso continua)
    'não quero mais de manhã, só à tarde',
    'não quero mais esperar',
    'não tenho interesse nesse horário',
    'pode cancelar a quinta e marcar sexta',
    // pode ser o aceite da oferta, com a consulta ainda sem gravar: o aviso EXISTE para isso
    'já marquei com vocês',
    'marquei na quinta mesmo',
    'agendei com a recepção',
    'já marquei',
    'marquei em Sorocaba', // cidade: fora do alcance declarado
    'não marquei com ninguém ainda',
    'não marquei em nenhum lugar',
    'já marquei, mas queria mudar para sexta',
    'não me mande mais mensagem de manhã', // pede para mudar o horário do contato; fora do alcance, vira aviso
    '',
    null,
  ]) {
    assert.equal(leituraDaFala(f), null, String(f));
  }
});

test('mensagem comprida não é lida como recusa (mistura assuntos)', () => {
  const longa = `${'Boa tarde, estou com muita dor na coluna e queria saber o valor, '.repeat(4)} já marquei em outra clínica mas não gostei`;
  assert.ok(longa.length > 200);
  assert.equal(leituraDaFala(longa), null);
});

test('desfechoNasFalas: vale a ÚLTIMA fala clara; quem volta a pedir para marcar depois dela reabriu a conversa', () => {
  assert.equal(desfechoNasFalas(['oi', 'pode ser quinta?', 'já marquei em outro lugar'])?.codigo, 'ja-resolveu');
  assert.equal(desfechoNasFalas(['já marquei em outro lugar', 'ok obrigado'])?.codigo, 'ja-resolveu');
  assert.equal(desfechoNasFalas(['já marquei em outro lugar', 'cancelei lá, quero marcar com vocês'])?.codigo ?? null, null);
  assert.equal(desfechoNasFalas(['desisti', 'posso marcar para sexta?']), null);
  assert.equal(desfechoNasFalas(['não tenho interesse'])?.codigo, 'recusou');
  assert.equal(desfechoNasFalas(['ok', 'vou ver']), null);
});

// ── o que foi oferecido ─────────────────────────────────────────────────────────────────────────────────────────────

test('resumoDaOferta: dia, data e horários, no máximo 3, só o que foi achado', () => {
  assert.equal(
    resumoDaOferta('Tenho vaga no sábado, 28/11 às 09:00 ou às 16:30. Qual prefere?'),
    'sábado 28/11 às 09:00, 16:30',
  );
  assert.equal(resumoDaOferta('Posso na quinta às 8h ou na sexta às 14h30?'), 'quinta às 08:00, sexta às 14:30');
  assert.equal(resumoDaOferta('segunda 9:00, 10:00, 11:00 e 12:00'), 'segunda às 09:00, 10:00, 11:00');
});

test('resumoDaOferta: o dia mais PERTO do horário vale, não o da saudação nem uma palavra solta dentro de outra', () => {
  assert.equal(resumoDaOferta('Oi Maria! Hoje a agenda está lotada, mas tenho amanhã às 9h ou às 10h'), 'amanhã às 09:00, 10:00');
  assert.equal(resumoDaOferta('Para a segunda consulta tenho sexta às 9h'), 'sexta às 09:00');
  assert.equal(resumoDaOferta('Tenho segunda-feira, 30/11 às 14:30'), 'segunda-feira 30/11 às 14:30');
});

test('resumoDaOferta: faixa de funcionamento no texto = não resume (não dá para separar do que foi oferecido)', () => {
  assert.equal(resumoDaOferta('Funcionamos das 8h às 18h; tenho sábado às 10:30'), null);
  assert.equal(resumoDaOferta('Atendemos entre 8:00 e 17:00. Quinta às 9h?'), null);
});

test('resumoDaOferta: sem horário reconhecível = null; nunca devolve pedaço de texto solto (nome, telefone, CPF)', () => {
  assert.equal(resumoDaOferta('Onde dói e há quanto tempo?'), null);
  assert.equal(resumoDaOferta(null), null);
  const r = resumoDaOferta('Maria Souza, CPF 123.456.789-10, fone 11 98765-4321, quarta às 10:30');
  assert.equal(r, 'quarta às 10:30');
});

// ── a leitura: desfecho ─────────────────────────────────────────────────────────────────────────────────────────────

test('Salto 25/11: a paciente já tinha marcado em outro lugar — o aviso não sai', async () => {
  const c = await lerContextoDoAviso({ unit, leadId: '1', cartao: cartao() }, { leitura: leitura({ falas: ['vcs demoraram, já marquei em outra clínica'] }) });
  assert.equal(c.desfecho?.codigo, 'ja-resolveu');
});

test('já é paciente pelo cartão (consulta atendida há pouco): o aviso não sai; atendida há mais de 60 dias, sai', async () => {
  const agora = new Date('2026-11-25T20:30:00Z');
  const recente = Math.floor(Date.parse('2026-11-10T12:00:00Z') / 1000);
  const velha = Math.floor(Date.parse('2026-05-10T12:00:00Z') / 1000);
  const c1 = await lerContextoDoAviso(
    { unit, leadId: '1', cartao: cartao(campo('✓ Situação da consulta', 'Atendido'), campo('◷ Data da Consulta', recente)) },
    { leitura: leitura(), agora: () => agora },
  );
  assert.equal(c1.desfecho?.codigo, 'ja-paciente');
  const c2 = await lerContextoDoAviso(
    { unit, leadId: '1', cartao: cartao(campo('✓ Situação da consulta', 'Atendido'), campo('◷ Data da Consulta', velha)) },
    { leitura: leitura(), agora: () => agora },
  );
  assert.equal(c2.desfecho, null);
});

test('virou PACIENTE em outra unidade depois da oferta: o aviso não sai. Só LEAD em outra unidade: sai, com a frase «também falou com outra unidade»', async () => {
  const p = await lerContextoDoAviso({ unit, leadId: '1', cartao: cartao() }, { leitura: leitura({ cadastros: ['paciente'] }) });
  assert.equal(p.desfecho?.codigo, 'paciente-em-outra-unidade');
  const l = await lerContextoDoAviso({ unit, leadId: '1', cartao: cartao() }, { leitura: leitura({ cadastros: ['lead'] }) });
  assert.equal(l.desfecho, null);
  assert.equal(l.falouComOutraUnidade, true);
});

test('conversa aberta de verdade: sem desfecho, com o que foi oferecido e a última fala', async () => {
  const c = await lerContextoDoAviso(
    { unit, leadId: '1', cartao: cartao() },
    { leitura: leitura({ falas: ['oi', 'tem sábado de manhã?'], oferta: 'Tenho sábado, 28/11 às 09:00 ou 10:30' }) },
  );
  assert.equal(c.desfecho, null);
  assert.equal(c.oferta, 'sábado 28/11 às 09:00, 10:30');
  assert.equal(c.ultimaFala, 'tem sábado de manhã?');
});

test('leitura que falha: nunca lança e nunca inventa desfecho (o aviso sai)', async () => {
  const quebrada: LeituraDoBanco = {
    falasDepois: async () => {
      throw new Error('banco fora');
    },
    textoDaOferta: async () => {
      throw new Error('banco fora');
    },
    cadastrosEmOutraUnidade: async () => {
      throw new Error('banco fora');
    },
  };
  const c = await lerContextoDoAviso({ unit, leadId: '1', cartao: null }, { leitura: quebrada });
  assert.deepEqual(c, { desfecho: null, oferta: null, ultimaFala: null, falouComOutraUnidade: false });
});

// ── os textos ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('SEM contexto (chave desligada) o texto do grupo da recepção é EXATAMENTE o de antes', () => {
  assert.equal(
    textoNaoFechou({ nome: 'Joana Pereira', ultimaFala: 'vou ver com meu marido e te falo', link: 'https://x.kommo.com/leads/detail/7' }),
    '⚠️ A Sofia ofereceu horário a *Joana* e não fechou. Última fala do paciente: "vou ver com meu marido e te falo". Vale retomar. Cartão: https://x.kommo.com/leads/detail/7',
  );
  assert.equal(textoNaoFechou({ nome: 'Joana', ultimaFala: '', link: null }), '⚠️ A Sofia ofereceu horário a *Joana* e não fechou. Vale retomar.');
});

test('COM contexto: diz o que foi oferecido e a última fala, e manda ler a conversa (sem «Vale retomar»)', () => {
  const t = textoNaoFechou({
    nome: 'Joana Pereira',
    ultimaFala: 'vou ver com meu marido e te falo',
    link: 'https://x.kommo.com/leads/detail/7',
    contexto: { oferta: 'sábado 28/11 às 09:00, 10:30', falouComOutraUnidade: false },
  });
  assert.equal(
    t,
    '⚠️ A Sofia ofereceu horário a *Joana* e não fechou. Ofereceu: sábado 28/11 às 09:00, 10:30. Última fala do paciente: "vou ver com meu marido e te falo". Leia a conversa antes de retomar. Cartão: https://x.kommo.com/leads/detail/7',
  );
  assert.ok(!t.includes('Vale retomar'));
});

test('COM contexto e sem oferta nem fala achadas: ainda manda ler a conversa; telefone na fala continua sendo cortado', () => {
  const t = textoNaoFechou({ nome: 'Joana', ultimaFala: 'meu cpf 123.456.789-10', link: null, contexto: { oferta: null, falouComOutraUnidade: true } });
  // o Telegram e a nota do cartão dizem a mesma coisa que o grupo
  assert.ok(fraseDoContexto('x.', { oferta: null, ultimaFala: null, falouComOutraUnidade: true }).includes('também falou com outra unidade'));
  assert.ok(t.includes('Leia a conversa antes de retomar.'));
  assert.ok(t.includes('também falou com outra unidade'));
  assert.ok(!t.includes('123'));
});

test('Telegram e nota do vigia: sem contexto = o texto de sempre; com contexto = oferta + fala + «leia a conversa»', () => {
  const base = { unidade: 'Doutor Hérnia Salto', subdominio: 'salto', leadId: 7, nomeDoCartao: 'Joana', ofereceuEm, fuso: 'America/Sao_Paulo' };
  const antes = textoTelegramPerdido(base);
  assert.ok(antes.includes('Vale retomar antes que esfrie.'));
  const depois = textoTelegramPerdido({ ...base, contexto: { oferta: 'sábado 28/11 às 09:00', ultimaFala: 'já marquei? não sei' } });
  assert.ok(!depois.includes('Vale retomar'));
  assert.ok(depois.includes('Ofereceu: sábado 28/11 às 09:00.'));
  assert.ok(depois.includes('Leia a conversa antes de retomar.'));
  assert.equal(fraseDoContexto('x.', { oferta: null, ultimaFala: null }), 'x. Leia a conversa antes de retomar.');
});

test('decisaoDoContexto: DESLIGADA = igual a antes (nunca pula, nunca anota, nunca muda o texto), com ou sem desfecho', () => {
  const comDesfecho = { desfecho: { codigo: 'recusou' as const, texto: 'x' } };
  assert.deepEqual(decisaoDoContexto('desligado', comDesfecho), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('desligado', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', null), { pula: false, anotaPularia: null, comContexto: false });
});

test('decisaoDoContexto: SECO manda como sempre e só anota; LIGADA pula quem tem desfecho e põe contexto em quem não tem', () => {
  const comDesfecho = { desfecho: { codigo: 'ja-resolveu' as const, texto: 'já marcou' } };
  assert.deepEqual(decisaoDoContexto('seco', comDesfecho), { pula: false, anotaPularia: 'já marcou', comContexto: false });
  assert.deepEqual(decisaoDoContexto('seco', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', comDesfecho), { pula: true, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: true });
});
