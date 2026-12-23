/**
 * O follow-up com contexto (bateria de 21/12/2026: 3 de 15 follow-ups da amostra erravam). Os três casos reais viram teste.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contextoDoDegrau, contextoDoFollowUp, correcaoDoDeslize, deslizeDoFollowUp, montarInstrucaoDoFollowUp, ofertaVigente, regrasDoContexto } from './follow-up.js';
import { agoraLocalISO } from './consulta-que-passou.js';

const FUSO = 'America/Sao_Paulo';
// segunda 21/12/2026 08:03 em Brasília = 11:03 UTC
const MANHA = new Date('2026-12-21T11:03:00Z');
const NOITE = new Date('2026-12-21T22:10:00Z');

test('Rio Verde 08:03: a hora local entra na regra e «ótima noite» é deslize; «bom dia» não', () => {
  const c = contextoDoFollowUp('VOCÊ: Qualquer dúvida sobre a consulta de quarta, estou aqui.\nPACIENTE: Sim.', MANHA, FUSO);
  assert.equal(c.horaLocal, '08:03');
  assert.equal(c.cumprimento, 'bom dia');
  assert.match(regrasDoContexto(c), /AGORA são 08:03/);
  const agora = agoraLocalISO(FUSO, MANHA);
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Te desejo uma ótima noite!', c, agora), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Bom dia, Jean! Qualquer coisa me chama. Tenha um ótimo dia!', c, agora), null);
  assert.match(correcaoDoDeslize('periodo-errado', c), /08:03.*bom dia/);
});

test('à noite: «boa noite» serve, «bom dia» não', () => {
  const c = contextoDoFollowUp('PACIENTE: oi', NOITE, FUSO);
  const agora = agoraLocalISO(FUSO, NOITE);
  assert.equal(c.cumprimento, 'boa noite');
  assert.equal(deslizeDoFollowUp('Boa noite, Maria! Tudo bem?', c, agora), null);
  assert.equal(deslizeDoFollowUp('Bom dia, Maria! Tudo bem?', c, agora), 'periodo-errado');
});

test('Rio Verde (Jean): já ofereceu 07:00 ou 14:30 → «manhã ou tarde?» de novo é deslize', () => {
  const conversa = 'PACIENTE: tenho dor na lombar\nVOCÊ: Entendi! Tenho terça às 07:00 ou às 14:30. Qual fica melhor?\nPACIENTE: vou ver';
  const c = contextoDoFollowUp(conversa, MANHA, FUSO);
  const agora = agoraLocalISO(FUSO, MANHA);
  assert.equal(c.jaOfereceuHorarios, true);
  assert.match(regrasDoContexto(c), /JÁ ofereceu horários/);
  assert.equal(deslizeDoFollowUp('Oi, Jean! Pra sua consulta, você prefere de manhã ou à tarde?', c, agora), 'turno-de-novo');
  assert.equal(deslizeDoFollowUp('Oi, Jean! Algum daqueles horários fica bom pra você, ou prefere que eu veja outros?', c, agora), null);
});

test('sem horário oferecido antes, «manhã ou tarde?» não é deslize desta regra (o resto da régua decide)', () => {
  const c = contextoDoFollowUp('PACIENTE: tenho dor na lombar\nVOCÊ: Sinto muito! Há quanto tempo?', MANHA, FUSO);
  assert.equal(c.jaOfereceuHorarios, false);
  assert.doesNotMatch(regrasDoContexto(c), /JÁ ofereceu horários/);
  assert.equal(deslizeDoFollowUp('Oi! Você prefere de manhã ou à tarde?', c, agoraLocalISO(FUSO, MANHA)), null);
});

test('Balsas: áudio não ouvido e pedido para escrever → retomar o pedido; perguntar turno é deslize', () => {
  const conversa = 'PACIENTE: [áudio do cliente]\nVOCÊ: Desculpa, não consegui ouvir o seu áudio. Consegue me escrever?';
  const c = contextoDoFollowUp(conversa, MANHA, FUSO);
  assert.equal(c.pedidoDeAudioPendente, true);
  assert.match(regrasDoContexto(c), /retome ESSE pedido/);
  assert.equal(deslizeDoFollowUp('Oi! Você prefere manhã ou tarde?', c, agoraLocalISO(FUSO, MANHA)), 'turno-de-novo');
  assert.match(correcaoDoDeslize('turno-de-novo', c), /áudio/);
});

test('fala da Sofia sem áudio não é pedido pendente', () => {
  const c = contextoDoFollowUp('PACIENTE: oi\nVOCÊ: Pode me escrever onde dói?', MANHA, FUSO);
  assert.equal(c.pedidoDeAudioPendente, false);
});

test('(sênior) despedida e agenda à tarde não são deslize; «boa noite» de manhã é; abertura fora da hora é', () => {
  const tarde = new Date('2026-12-21T17:00:00Z'); // 14:00 em Brasília
  const c14 = contextoDoFollowUp('PACIENTE: oi', tarde, FUSO);
  const a14 = agoraLocalISO(FUSO, tarde);
  for (const t of ['Tenha um ótimo dia!', 'Tenha um bom dia!', 'Terça seria um bom dia pra você?', 'Fica ótimo dia 23 às 9h?', 'Boa tarde! Tenha uma ótima noite.']) {
    assert.equal(deslizeDoFollowUp(t, c14, a14), null, t);
  }
  assert.equal(deslizeDoFollowUp('Bom dia, Maria! Tudo bem?', c14, a14), 'periodo-errado');
  const c08 = contextoDoFollowUp('PACIENTE: oi', MANHA, FUSO);
  assert.equal(deslizeDoFollowUp('Bom dia! Tenha uma boa tarde.', c08, agoraLocalISO(FUSO, MANHA)), null);
  assert.equal(deslizeDoFollowUp('Tenha uma boa noite!', c08, agoraLocalISO(FUSO, MANHA)), 'periodo-errado');
  const onze40 = new Date('2026-12-21T14:40:00Z'); // 11:40
  assert.equal(deslizeDoFollowUp('Boa tarde! Tudo bem?', contextoDoFollowUp('PACIENTE: oi', onze40, FUSO), agoraLocalISO(FUSO, onze40)), null);
});

test('(sênior) horário oferecido que já passou não conta como «já ofereci» (reativação dias depois)', () => {
  const c = contextoDoFollowUp('VOCÊ: Tenho 15/12 às 07:00 ou 15/12 às 14:30. Qual fica melhor?', MANHA, FUSO);
  assert.equal(c.jaOfereceuHorarios, false);
});

test('saudação com preâmbulo curto (mesmo detector da revisora): «Oi, Maria! Bom dia!» e «Olá! Boa noite!» à noite/manhã são deslize; saudação certa e não-saudação não', () => {
  const noite = contextoDoFollowUp('PACIENTE: oi', NOITE, FUSO);
  const agoraNoite = agoraLocalISO(FUSO, NOITE);
  assert.equal(deslizeDoFollowUp('Oi, Maria! Bom dia! Tudo bem por aí?', noite, agoraNoite), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Bom dia, tudo bem?', noite, agoraNoite), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Oi, Maria! Boa noite! Tudo bem por aí?', noite, agoraNoite), null);

  const manha = contextoDoFollowUp('PACIENTE: oi', MANHA, FUSO);
  const agoraManha = agoraLocalISO(FUSO, MANHA);
  assert.equal(deslizeDoFollowUp('Olá! Boa noite! Passando pra saber da sua consulta.', manha, agoraManha), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Oi, Maria! Bom dia! Passando pra saber da sua consulta.', manha, agoraManha), null);
  assert.equal(deslizeDoFollowUp('Bom dia, tudo bem?', manha, agoraManha), null);

  // NÃO é saudação: desejo de despedida e menção no meio da frase longa («bom dia» à noite, mas dito como despedida/citação)
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Tenha um bom dia amanhã!', noite, agoraNoite), null);
  assert.equal(deslizeDoFollowUp('Sua consulta é amanhã, e o doutor atende bem cedo, então chegue com calma e bom dia pra você', noite, agoraNoite), null);
});

const HA_3_DIAS = new Date('2026-12-18T14:00:00Z'); // sexta 18/12 11:00 em Brasília
const HA_2_HORAS = new Date('2026-12-21T09:00:00Z'); // segunda 21/12 06:00 em Brasília

test('horário velho não conta como «já ofereci»: «amanhã às 10h» dito há 3 dias era sábado 19/12, e hoje é segunda', () => {
  const oferta = 'Tenho amanhã às 10h ou às 15h. Qual fica melhor?';
  // lido a partir de hoje (o bug), «amanhã» seria terça 22/12 e a oferta pareceria viva
  assert.equal(ofertaVigente({ texto: oferta, em: MANHA }, MANHA, FUSO), true); // o erro de antes: lida a partir de hoje, parece viva
  assert.equal(ofertaVigente({ texto: oferta, em: HA_3_DIAS }, MANHA, FUSO), false);
  assert.equal(ofertaVigente({ texto: oferta, em: HA_2_HORAS }, MANHA, FUSO), true); // dita há 2 h: amanhã = terça 22/12
  const velho = contextoDoFollowUp(`PACIENTE: oi\nVOCÊ: ${oferta}\nPACIENTE: vou ver`, MANHA, FUSO, [{ texto: oferta, em: HA_3_DIAS }]);
  assert.equal(velho.jaOfereceuHorarios, false);
  assert.doesNotMatch(regrasDoContexto(velho), /JÁ ofereceu horários/);
  const recente = contextoDoFollowUp(`PACIENTE: oi\nVOCÊ: ${oferta}\nPACIENTE: vou ver`, MANHA, FUSO, [{ texto: oferta, em: HA_2_HORAS }]);
  assert.equal(recente.jaOfereceuHorarios, true);
});

test('horário SEM dia vence em 24 h; com dia futuro vale mesmo dito há dias', () => {
  const semDia = 'Tenho às 10h ou às 15h. Qual fica melhor?';
  assert.equal(ofertaVigente({ texto: semDia, em: HA_3_DIAS }, MANHA, FUSO), false);
  assert.equal(ofertaVigente({ texto: semDia, em: HA_2_HORAS }, MANHA, FUSO), true);
  // «dia 23/12» dito há 3 dias ainda está por vir
  assert.equal(ofertaVigente({ texto: 'Posso quarta, 23/12, às 10h ou às 15h. Qual fica melhor?', em: HA_3_DIAS }, MANHA, FUSO), true);
});

test('áudio pendente exige a FALHA de ouvir/abrir; «arquivo recebido» + pedido de nome não é pendente', () => {
  const pendente = (fala: string) => contextoDoFollowUp(`PACIENTE: [mídia]\nVOCÊ: ${fala}`, MANHA, FUSO).pedidoDeAudioPendente;
  // falha real: continua pegando (Balsas inclusive)
  assert.equal(pendente('Desculpa, não consegui ouvir o seu áudio. Consegue me escrever?'), true);
  assert.equal(pendente('Não consegui abrir o arquivo que você mandou. Pode mandar de novo?'), true);
  assert.equal(pendente('O áudio não deu pra escutar aqui. Pode digitar o que falou?'), true);
  assert.equal(pendente('Não estou conseguindo ouvir o seu áudio, pode escrever?'), true);
  // o falso positivo do banco: recebeu o arquivo e pediu o nome
  assert.equal(pendente('Recebi seu arquivo! Pode me escrever seu nome completo?'), false);
  assert.equal(pendente('Recebi o seu áudio, obrigada! Pode repetir sua cidade por escrito?'), false);
  assert.equal(pendente('Seu exame digital chegou, o arquivo está anexo. Pode digitar seu nome?'), false);
});

// ---- acerto do #862 (sênior, 22/12): a escada de pagamento e a mídia não lida ----

/** A conversa da marcação (reprodução do sênior): 5 min depois de marcar, o degrau 1 da escada de pagamento. */
const MARCOU = new Date('2026-12-21T14:05:00Z'); // seg 11:05 BRT
const minAtras = (min: number): Date => new Date(MARCOU.getTime() - min * 60000);
const FALAS_DA_MARCACAO = [
  { texto: 'Entendi, dor na lombar pra andar é bem difícil. A consulta é R$ 350 no dia ou R$ 250 no Pix. Tenho terça, 22/12, às 10h ou às 15h. Qual fica melhor?', em: minAtras(20) },
  { texto: 'Perfeito! Me passa seu nome completo pra eu deixar marcado?', em: minAtras(15) },
  { texto: 'Pronto, Maria! Sua consulta ficou marcada para terça, 22/12, às 10h. Você prefere pagar no Pix antecipado ou na clínica?', em: minAtras(8) },
  { texto: 'Combinado, Pix antecipado então!', em: minAtras(6) },
];
const CONVERSA_DA_MARCACAO = [
  'PACIENTE: tenho hernia na lombar e doi pra andar, quanto custa?',
  `VOCÊ: ${FALAS_DA_MARCACAO[0].texto}`,
  'PACIENTE: 10h',
  `VOCÊ: ${FALAS_DA_MARCACAO[1].texto}`,
  'PACIENTE: Maria Souza',
  `VOCÊ: ${FALAS_DA_MARCACAO[2].texto}`,
  'PACIENTE: pix',
  `VOCÊ: ${FALAS_DA_MARCACAO[3].texto}`,
].join('\n');

test('(acerto #862) a conversa da marcação SEM a escada ainda lê «já ofereceu» (a base não mudou)', () => {
  const c = contextoDoFollowUp(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO);
  assert.equal(c.jaOfereceuHorarios, true);
  assert.match(regrasDoContexto(c), /JÁ ofereceu horários/);
});

test('(acerto #862) escada de pagamento: quem acabou de marcar NÃO recebe «pergunte se algum daqueles horários fica bom» e «manhã ou tarde?» não é mais deslize de turno', () => {
  const c = contextoDoFollowUp(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, { consultaMarcada: true });
  const regras = regrasDoContexto(c);
  assert.equal(c.jaOfereceuHorarios, false);
  assert.doesNotMatch(regras, /JÁ ofereceu horários/);
  assert.doesNotMatch(regras, /algum daqueles horários/);
  assert.match(regras, /consulta deste paciente JÁ está marcada/);
  // lembrete do Pix passa; perguntar o turno a quem já marcou é deslize, e a correção NÃO manda «ver se algum horário fica bom»
  assert.equal(deslizeDoFollowUp('Oi, Maria! Passando pra lembrar do Pix da consulta de amanhã.', c, agoraLocalISO(FUSO, MARCOU)), null);
  assert.equal(deslizeDoFollowUp('Oi, Maria! Você prefere de manhã ou à tarde?', c, agoraLocalISO(FUSO, MARCOU)), 'turno-de-novo');
  const correcao = correcaoDoDeslize('turno-de-novo', c);
  assert.match(correcao, /JÁ está marcada/);
  assert.doesNotMatch(correcao, /algum dos horários/);
  // o período do dia segue vigiado
  assert.equal(deslizeDoFollowUp('Boa noite, Maria! Lembrete do Pix.', c, agoraLocalISO(FUSO, MARCOU)), 'periodo-errado');
});

test('(acerto #862) mídia não lida pendente com horários na frase: só a linha de retomar o áudio, sem a de «veja se algum horário fica bom»', () => {
  const audio = 'Não consegui abrir seu áudio aqui 🙏 Pode me escrever o que você queria falar? Se for sobre o horário: terça, 22/12, às 10h ou quarta, 23/12, às 15h?';
  const c = contextoDoFollowUp(`PACIENTE: [áudio]\nVOCÊ: ${audio}`, MARCOU, FUSO, [{ texto: audio, em: minAtras(60) }]);
  assert.equal(c.pedidoDeAudioPendente, true);
  assert.equal(c.jaOfereceuHorarios, true, 'a frase leva horários');
  const regras = regrasDoContexto(c);
  assert.match(regras, /retome ESSE pedido/);
  assert.doesNotMatch(regras, /algum daqueles horários/);
  assert.doesNotMatch(regras, /JÁ ofereceu horários/);
  // a checagem de turno continua valendo para o áudio pendente
  assert.equal(deslizeDoFollowUp('Oi! Você prefere manhã ou tarde?', c, agoraLocalISO(FUSO, MARCOU)), 'turno-de-novo');
});

test('(acerto #862) escada de pagamento + áudio pendente: só a ordem do áudio, sem a linha «consulta marcada» (as duas se contradiriam)', () => {
  const audio = 'Não consegui abrir seu áudio aqui 🙏 Pode me escrever o que você queria falar?';
  const c = contextoDoFollowUp(`PACIENTE: [áudio]\nVOCÊ: ${audio}`, MARCOU, FUSO, [{ texto: audio, em: minAtras(60) }], { consultaMarcada: true });
  assert.equal(c.pedidoDeAudioPendente, true);
  const regras = regrasDoContexto(c);
  assert.match(regras, /retome ESSE pedido/);
  assert.doesNotMatch(regras, /JÁ está marcada/);
  assert.match(correcaoDoDeslize('turno-de-novo', c), /áudio/);
});

// ---- acerto do #862 (sênior, 23/12): o conserto da escada tem de ter teste que caia se for desfeito ----

const SEM_COMENTARIOS = (t: string): string => t.replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const instrucaoDo = (escadaDePagamento: boolean, extra: { ultimoDegrau?: boolean; evitar?: string | null } = {}): string => {
  const contexto = contextoDoDegrau(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, { escadaDePagamento });
  return montarInstrucaoDoFollowUp({
    intencaoDoDegrau: 'Lembre o Pix da consulta.',
    contexto,
    regraDoNome: '- Chame-o de Maria.\n',
    regraDePagamento: '',
    pedidosDeNome: 0,
    ultimoDegrau: extra.ultimoDegrau ?? false,
    evitar: extra.evitar ?? null,
    escadaDePagamento,
    conversa: CONVERSA_DA_MARCACAO,
  });
};

test('(acerto #862) a instrução da ESCADA não traz «ofereça verificar», «Ofereça VER» nem «algum daqueles»; traz «já está marcada»', () => {
  const t = instrucaoDo(true);
  assert.doesNotMatch(t, /ofereça verificar/);
  assert.doesNotMatch(t, /Ofereça VER/);
  assert.doesNotMatch(t, /algum daqueles/);
  assert.doesNotMatch(t, /JÁ ofereceu horários/);
  assert.match(t, /consulta deste paciente JÁ está marcada/);
  // o resto da instrução segue inteiro
  assert.match(t, /NÃO invente horário, preço, endereço nem disponibilidade\./);
  assert.match(t, /esta mensagem não marca nada\./);
  assert.match(t, /CONVERSA ATÉ AGORA:\nPACIENTE: tenho hernia/);
});

test('(acerto #862) os OUTROS degraus ficam com o texto de hoje (as duas linhas genéricas e a de «já ofereceu» no lugar)', () => {
  const t = instrucaoDo(false);
  assert.match(t, /NÃO invente horário, preço, endereço nem disponibilidade\. Se precisar falar de\n  horário, fale no geral e ofereça verificar\./);
  assert.match(t, /esta mensagem não marca nada\. Ofereça VER os horários quando ele quiser\./);
  assert.match(t, /Você JÁ ofereceu horários nesta conversa[^\n]*algum daqueles horários fica bom/);
  assert.doesNotMatch(t, /consulta deste paciente JÁ está marcada/);
  assert.match(instrucaoDo(false, { ultimoDegrau: true }), /ESTA É A ÚLTIMA/);
  assert.match(instrucaoDo(true, { evitar: 'texto-recusado:hora-errada' }), /JÁ está marcada: não ofereça ver horários/);
});

test('(acerto #862) a ligação: escadaDePagamento → consulta marcada (contextoDoDegrau); sem ela o contexto é o de sempre', () => {
  const com = contextoDoDegrau(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, { escadaDePagamento: true });
  assert.equal(com.consultaMarcada, true);
  assert.equal(com.jaOfereceuHorarios, false);
  for (const args of [{ escadaDePagamento: false }, {}]) {
    const sem = contextoDoDegrau(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, args);
    assert.equal(sem.consultaMarcada, false);
    assert.equal(sem.jaOfereceuHorarios, true);
  }
});

test('(acerto #862) runAgentFollowUp usa essa ligação e essa instrução (padrão de saida-so-pela-porta.test.ts: lê o fonte)', () => {
  const fonte = SEM_COMENTARIOS(readFileSync(new URL('./follow-up.ts', import.meta.url), 'utf8'));
  const corpo = fonte.slice(fonte.indexOf('export async function runAgentFollowUp('));
  assert.match(corpo, /contextoDoDegrau\(conversa, agora, fuso, falasDaIa, args\)/, 'o contexto não vem mais de contextoDoDegrau(…, args)');
  assert.doesNotMatch(corpo, /contextoDoFollowUp\(/, 'runAgentFollowUp voltou a montar o contexto sem a escada');
  assert.match(corpo, /montarInstrucaoDoFollowUp\(\{[\s\S]*contexto,[\s\S]*escadaDePagamento: args\.escadaDePagamento,[\s\S]*\}\)/, 'a instrução não sai de montarInstrucaoDoFollowUp com o contexto e a escada');
  assert.match(corpo, /gerar\(instrucao\)/, 'o modelo não recebe a instrução montada');
  assert.doesNotMatch(corpo, /ofereça verificar|Ofereça VER/, 'as linhas genéricas voltaram para dentro de runAgentFollowUp');
});

test('(acerto #862) a correção da escada não diz «de novo» (quem acabou de marcar não foi perguntado antes); a dos outros casos segue igual', () => {
  const escada = correcaoDoDeslize('turno-de-novo', contextoDoDegrau(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, { escadaDePagamento: true }));
  assert.doesNotMatch(escada, /turno\) de novo/);
  assert.match(escada, /JÁ está marcada/);
  const outro = correcaoDoDeslize('turno-de-novo', contextoDoDegrau(CONVERSA_DA_MARCACAO, MARCOU, FUSO, FALAS_DA_MARCACAO, {}));
  assert.match(outro, /perguntou «manhã ou tarde\?» \(ou o turno\) de novo/);
  assert.match(outro, /algum dos horários que você passou fica bom/);
});
