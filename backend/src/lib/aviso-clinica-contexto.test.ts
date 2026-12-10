/**
 * R-146 (Salto, 25/11/2026): «vocês estão pedindo para retomar, mas vocês estão vendo o contexto? A IA falhou, ela reclamou e marcou em outra unidade.»
 * Prova: o aviso «ofereceu e não fechou» não sai quando o telefone virou paciente em outra unidade (o que o paciente DISSE não cala, só aparece no texto), e quando sai diz o que foi oferecido e manda LER a conversa.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMACOES, verificarCatalogo } from './automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import {
  decisaoDoContexto,
  estadoDoContexto,
  lerContextoDoAviso,
  resumoDaOferta,
  type LeituraDoBanco,
} from './aviso-clinica-contexto.js';
import { textoNaoFechou } from './aviso-clinica-agendamento.js';
import { fraseDoContexto, textoTelegramPerdido } from './agendamento-perdido-worker.js';

const unit = { id: 'u-salto', slug: 'doutor-hernia-salto', kommoSubdomain: 'salto' };
const ofereceuEm = new Date('2026-11-25T20:00:00Z'); // só para o texto do Telegram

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

// ── o que o paciente disse NÃO cala (sênior, 10/12: o reconhecedor calava paciente que queria marcar) ───────────────

test('recusa e «já marquei» NÃO calam o aviso: a conversa não tem desfecho e a fala vai no texto, para a recepção decidir', async () => {
  for (const f of [
    'desisti',
    'Não tenho interesse, obrigada',
    'Pode cancelar',
    'não quero mais',
    'já marquei em outra clínica',
    'liguei e ninguém atende, desisto',
    'tá caro, desisti',
  ]) {
    const c = await lerContextoDoAviso({ unit, leadId: '1' }, { leitura: leitura({ falas: ['oi', f], oferta: 'Tenho sábado, 28/11 às 09:00' }) });
    assert.equal(c.desfecho, null, f);
    assert.equal(c.ultimaFala, f);
    // ligada: o aviso sai, com contexto
    assert.deepEqual(decisaoDoContexto('ligado', c), { pula: false, anotaPularia: null, comContexto: true }, f);
    const t = textoNaoFechou({ nome: 'Joana', ultimaFala: c.ultimaFala, link: null, contexto: { oferta: c.oferta, falouComOutraUnidade: c.falouComOutraUnidade } });
    assert.ok(t.includes(`Última fala do paciente: "${f}"`), f);
    assert.ok(t.includes('Leia a conversa antes de retomar.'));
  }
});

test('depois de «desisti», quem aceita («pensando bem, sábado às 9h», «sim, pode ser») continua com aviso e a última fala é a do aceite', async () => {
  for (const aceite of ['pensando bem, sábado às 9h', 'sim, pode ser']) {
    const c = await lerContextoDoAviso({ unit, leadId: '1' }, { leitura: leitura({ falas: ['desisti', aceite] }) });
    assert.equal(c.desfecho, null);
    assert.equal(c.ultimaFala, aceite);
  }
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

test('virou PACIENTE em outra unidade depois da oferta: o aviso não sai. Só LEAD em outra unidade: sai, com a frase «também falou com outra unidade»', async () => {
  const p = await lerContextoDoAviso({ unit, leadId: '1' }, { leitura: leitura({ cadastros: ['paciente'] }) });
  assert.equal(p.desfecho?.codigo, 'paciente-em-outra-unidade');
  const l = await lerContextoDoAviso({ unit, leadId: '1' }, { leitura: leitura({ cadastros: ['lead'] }) });
  assert.equal(l.desfecho, null);
  assert.equal(l.falouComOutraUnidade, true);
});

test('conversa aberta de verdade: sem desfecho, com o que foi oferecido e a última fala', async () => {
  const c = await lerContextoDoAviso(
    { unit, leadId: '1' },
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
  const c = await lerContextoDoAviso({ unit, leadId: '1' }, { leitura: quebrada });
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
  const frase = 'O paciente também falou com outra unidade da rede depois da oferta.';
  assert.ok(fraseDoContexto('x.', { oferta: null, ultimaFala: null, falouComOutraUnidade: true }).includes(frase));
  assert.ok(t.includes('Leia a conversa antes de retomar.'));
  assert.ok(t.includes(frase));
  assert.ok(!t.includes('Ele também'));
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
  const comDesfecho = { desfecho: { codigo: 'paciente-em-outra-unidade' as const, texto: 'x' } };
  assert.deepEqual(decisaoDoContexto('desligado', comDesfecho), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('desligado', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', null), { pula: false, anotaPularia: null, comContexto: false });
});

test('decisaoDoContexto: SECO manda como sempre e só anota; LIGADA pula quem tem desfecho e põe contexto em quem não tem', () => {
  const comDesfecho = { desfecho: { codigo: 'paciente-em-outra-unidade' as const, texto: 'virou paciente em outra unidade' } };
  assert.deepEqual(decisaoDoContexto('seco', comDesfecho), { pula: false, anotaPularia: 'virou paciente em outra unidade', comContexto: false });
  assert.deepEqual(decisaoDoContexto('seco', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', comDesfecho), { pula: true, anotaPularia: null, comContexto: false });
  assert.deepEqual(decisaoDoContexto('ligado', { desfecho: null }), { pula: false, anotaPularia: null, comContexto: true });
});
