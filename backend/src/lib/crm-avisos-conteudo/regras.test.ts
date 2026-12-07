/** As regras puras dos avisos pelo conteúdo: o que cada fala/anexo é, e o texto aprovado de cada aviso. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anexosDaMensagem, consultaDePeDoAtributo, corpoDoAviso, descricaoDosAnexos, nomeNoGrupo, pediuParar, querDesmarcar, rotuloDaConsulta, textoDeComprovante, textoDeExame, textoDoGrupo, trechoDoPaciente, valorEmReais } from './regras.js';

test('desmarcar: as falas que pedem, e as que não', () => {
  for (const t of ['quero desmarcar', 'Preciso CANCELAR a consulta', 'não vou conseguir ir amanhã', 'não vou poder ir', 'Nao consigo ir', 'posso remarcar?', 'vou reagendar', 'não irei', 'não vou ir mais', 'não vai dar pra ir']) assert.equal(querDesmarcar(t), true, t);
  for (const t of ['quero agendar', 'não quero desmarcar não', 'não cancele por favor', 'ok, obrigada', 'vou conseguir ir sim', 'não vou desmarcar', '', null]) assert.equal(querDesmarcar(t), false, String(t));
});

test('comprovante no texto: só pagamento FEITO; com anexo basta a palavra solta', () => {
  for (const t of ['segue o comprovante', 'paguei agora', 'já transferi', 'fiz o pix', 'pix feito', 'acabei de fazer o pix?']) assert.equal(textoDeComprovante(t, false), t === 'acabei de fazer o pix?' ? false : true, t);
  assert.equal(textoDeComprovante('qual é o pix?', false), false);
  assert.equal(textoDeComprovante('posso pagar no pix?', false), false);
  assert.equal(textoDeComprovante('pix', true), true);
  assert.equal(textoDeComprovante('segue o sinal', true), true);
  assert.equal(textoDeComprovante('bom dia', true), false);
});

test('exame: palavra de exame na legenda ou no nome do arquivo', () => {
  assert.equal(textoDeExame('segue minha ressonância'), true);
  assert.equal(textoDeExame('laudo.pdf'), true);
  assert.equal(textoDeExame('Raio X'), true);
  assert.equal(textoDeExame('bom dia'), false);
});

test('SAIR e «pare de mandar» não são «chance de agendar»', () => {
  for (const t of ['SAIR', 'sair', 'pare de mandar mensagem', 'não quero mais receber']) assert.equal(pediuParar(t), true, t);
  assert.equal(pediuParar('ainda tem horário essa semana?'), false);
});

test('anexos: só foto e PDF; o nome vem do endereço', () => {
  const a = anexosDaMensagem({
    attachments: [
      { file_type: 'image', data_url: 'https://x.test/rails/active_storage/blobs/a/foto.jpg' },
      { file_type: 'file', extension: 'pdf', data_url: 'https://x.test/rails/active_storage/blobs/b/laudo%20coluna.pdf' },
      { file_type: 'audio', data_url: 'https://x.test/a.ogg' },
      { file_type: 'file', data_url: 'https://x.test/planilha.xlsx' },
      { file_type: 'image' },
    ],
  });
  assert.deepEqual(a.map((x) => [x.tipo, x.nome]), [['foto', 'foto.jpg'], ['pdf', 'laudo coluna.pdf']]);
  assert.equal(descricaoDosAnexos([a[0]!]), '1 foto');
  assert.equal(descricaoDosAnexos([a[0]!, a[0]!]), '2 fotos');
  assert.equal(descricaoDosAnexos([a[1]!]), '1 PDF');
  assert.equal(descricaoDosAnexos(a), '2 arquivos');
});

test('trecho: ≤ 80 caracteres, sem número comprido, sem aspas duplas', () => {
  assert.equal(trechoDoPaciente('não vou conseguir ir amanhã'), 'não vou conseguir ir amanhã');
  const longo = trechoDoPaciente('a'.repeat(200));
  assert.ok(longo.length <= 80 && longo.endsWith('…'));
  assert.equal(trechoDoPaciente('meu cpf é 123.456.789-00 e tel (94) 99999-1234'), 'meu cpf é … e tel …');
  assert.equal(trechoDoPaciente('disse "oi"\n\n tudo bem'), "disse 'oi' tudo bem");
});

test('nome no grupo: só o primeiro nome seguro', () => {
  assert.equal(nomeNoGrupo('ana maria souza'), 'Ana');
  assert.equal(nomeNoGrupo('+5594999991234'), 'Um paciente');
  assert.equal(nomeNoGrupo(''), 'Um paciente');
  assert.equal(nomeNoGrupo('Paciente'), 'Um paciente');
});

test('rótulo da consulta: hoje, amanhã, ou dia/mês; hora sem :00', () => {
  assert.equal(rotuloDaConsulta({ dia: '2026-11-19', hora: '14:30' }, '2026-11-18'), 'amanhã 14h30');
  assert.equal(rotuloDaConsulta({ dia: '2026-11-18', hora: '09:00' }, '2026-11-18'), 'hoje 9h');
  assert.equal(rotuloDaConsulta({ dia: '2026-11-25', hora: '15:00' }, '2026-11-18'), '25/11 15h');
  assert.equal(valorEmReais(50), 'R$ 50');
  assert.equal(valorEmReais(350.5), 'R$ 350,50');
});

test('os textos aprovados, linha por linha', () => {
  const U = 'Doutor Hérnia Parauapebas';
  const L = 'https://crm.test/app/accounts/1/conversations/7';
  assert.equal(
    textoDoGrupo(U, { aviso: 'desmarcar', nome: 'Ana', trecho: 'não vou conseguir ir amanhã', consulta: { dia: '2026-11-19', hora: '14:30' } }, L, '2026-11-18'),
    `Doutor Digital · Doutor Hérnia Parauapebas\n📅❌ Ana quer DESMARCAR — consulta amanhã 14h30\nLigue e ofereça outro horário\n${L}`,
  );
  assert.equal(textoDoGrupo(U, { aviso: 'comprovante', nome: 'Carlos', trecho: '', valor: 'R$ 50' }, L, '2026-11-18'), `Doutor Digital · ${U}\n💰 Carlos mandou comprovante (R$ 50)\nConfira no extrato antes de confirmar\n${L}`);
  assert.equal(textoDoGrupo(U, { aviso: 'comprovante', nome: 'Carlos', trecho: '', valor: null }, L, '2026-11-18'), `Doutor Digital · ${U}\n💰 Carlos mandou comprovante\nConfira no extrato antes de confirmar\n${L}`);
  assert.equal(textoDoGrupo(U, { aviso: 'exame', nome: 'Maria', trecho: '', anexos: '1 foto', naFranquia: false }, L, '2026-11-18'), `Doutor Digital · ${U}\n🩻 Maria mandou exame (1 foto)\nConfira na conversa\n${L}`);
  assert.equal(corpoDoAviso({ aviso: 'exame', nome: 'Maria', trecho: '', anexos: '1 foto', naFranquia: true }, '2026-11-18')[1], 'Já está no cadastro da franquia');
  assert.equal(
    textoDoGrupo(U, { aviso: 'perdido-voltou', nome: 'José', trecho: 'ainda tem horário essa semana?' }, L, '2026-11-18'),
    `Doutor Digital · ${U}\n🔁 José voltou a escrever (estava em PERDIDO)\nResponda: é chance de agendar\n${L}`,
  );
  // a NOTA privada leva a fala (e só ela); sem fala (só anexo) a linha some
  assert.equal(corpoDoAviso({ aviso: 'perdido-voltou', nome: 'José', trecho: 'ainda tem horário essa semana?' }, '2026-11-18')[1], '"ainda tem horário essa semana?"');
  assert.equal(corpoDoAviso({ aviso: 'perdido-voltou', nome: 'José', trecho: '' }, '2026-11-18').length, 2);
});

test('desmarcar: «não vou poder pagar», «não posso cancelar» não avisam; «não dá pra ir» avisa', () => {
  for (const t of ['não vou poder pagar o pix agora', 'não posso cancelar, né?', 'não vou conseguir enviar o comprovante hoje', 'não consigo desmarcar pelo app']) assert.equal(querDesmarcar(t), false, t);
  for (const t of ['não dá pra ir amanhã', 'não vou conseguir', 'não vou poder amanhã', 'infelizmente não irei']) assert.equal(querDesmarcar(t), true, t);
});

test('trecho: a data fica; e-mail, CPF, telefone e número longo somem', () => {
  assert.equal(trechoDoPaciente('quero remarcar de 10/12/2026 para outro dia'), 'quero remarcar de 10/12/2026 para outro dia');
  assert.equal(trechoDoPaciente('meu e-mail é x@y.com e o pix 12345678901234'), 'meu e-mail é … e o pix …');
  assert.equal(trechoDoPaciente('cpf 12345678900 tel 94999991234'), 'cpf … tel …');
});

test('consulta guardada na conversa: só vale se dia E hora ainda estão à frente (a de hoje de manhã já passou)', () => {
  const agoraLocal = { dia: '2026-11-18', hora: '15:00' };
  assert.equal(consultaDePeDoAtributo({ dia: '2026-11-18', hora: '09:00' }, agoraLocal), null);
  assert.deepEqual(consultaDePeDoAtributo({ dia: '2026-11-18', hora: '16:30' }, agoraLocal), { dia: '2026-11-18', hora: '16:30' });
  assert.deepEqual(consultaDePeDoAtributo({ dia: '2026-11-19', hora: '08:00' }, agoraLocal), { dia: '2026-11-19', hora: '08:00' });
  assert.equal(consultaDePeDoAtributo({ dia: '2026-11-19', hora: '08:00' }, null), null, 'sem o relógio local não afirma nada');
  assert.equal(consultaDePeDoAtributo(null, agoraLocal), null);
});

test('bloqueio 6: particípio (remarcado, reagendado, cancelado) e relato não pedem para desmarcar; o pedido com intenção pede', () => {
  for (const t of ['foi remarcada', 'consulta remarcada para sexta', 'já reagendei', 'está reagendado, obrigado', 'a consulta foi cancelada pela clínica', 'vi que cancelou', 'ok, remarcado!']) assert.equal(querDesmarcar(t), false, t);
  for (const t of ['quero remarcar', 'preciso reagendar a consulta', 'gostaria de cancelar', 'posso desmarcar?', 'pode cancelar a consulta', 'desmarcar', 'cancelar a consulta', 'não vou poder ir']) assert.equal(querDesmarcar(t), true, t);
});

test('bloqueio 5: «ainda não paguei», «comprovante de comparecimento», «quando eu pagar mando» não são comprovante (com ou sem anexo)', () => {
  for (const t of ['ainda não paguei', 'não paguei ainda', 'vou pagar amanhã', 'comprovante de comparecimento', 'preciso de um comprovante de comparecimento', 'quando eu pagar mando o comprovante', 'assim que pagar envio o comprovante', 'ainda não fiz o pix']) {
    assert.equal(textoDeComprovante(t, false), false, t);
    assert.equal(textoDeComprovante(t, true), false, `${t} (com anexo)`);
  }
  for (const t of ['segue o comprovante', 'paguei agora', 'já paguei']) assert.equal(textoDeComprovante(t, false), true, t);
});

test('bloqueio 3: o rótulo da consulta é feito com o dia de HOJE na hora do envio', () => {
  const U = 'U';
  const d = { aviso: 'desmarcar' as const, nome: 'Ana', trecho: '', consulta: { dia: '2026-11-19', hora: '14:30' } };
  assert.match(textoDoGrupo(U, d, 'L', '2026-11-18'), /consulta amanhã 14h30/);
  assert.match(textoDoGrupo(U, d, 'L', '2026-11-19'), /consulta hoje 14h30/);
  assert.match(textoDoGrupo(U, d, 'L', '2026-11-17'), /consulta 19\/11 14h30/);
});

test('bloqueio A: pedidos reais de desmarcar (frase longa, «tenho que», «teria como», «precisava») avisam; agradecimento e particípio não', () => {
  for (const t of [
    'tenho que desmarcar a consulta de amanhã',
    'meu filho ficou doente, tenho que cancelar minha consulta amanhã',
    'infelizmente terei que cancelar minha consulta de amanhã',
    'teria como remarcar minha consulta?',
    'seria possível remarcar minha consulta para a semana que vem?',
    'é possível reagendar minha consulta de amanhã?',
    'Bom dia, precisava remarcar minha consulta de amanhã',
  ]) assert.equal(querDesmarcar(t), true, t);
  for (const t of ['obrigada por remarcar', 'obrigado por remarcar a minha consulta', 'valeu por reagendar', 'a consulta foi remarcada, obrigada']) assert.equal(querDesmarcar(t), false, t);
});

test('bloqueio B: a negativa não vence pagamento já feito («paguei, mas não tenho o comprovante» avisa)', () => {
  for (const t of ['paguei, mas não tenho o comprovante', 'fiz o pix agora, vou te mandar o comprovante', 'já paguei, amanhã eu mando o print']) assert.equal(textoDeComprovante(t, false), true, t);
  assert.equal(textoDeComprovante('segue, não esqueci do comprovante', true), true);
  // e as negativas puras continuam fora
  for (const t of ['ainda não paguei', 'ainda não fiz o pix', 'não tenho o comprovante ainda', 'quando eu pagar mando o comprovante']) assert.equal(textoDeComprovante(t, false), false, t);
});
