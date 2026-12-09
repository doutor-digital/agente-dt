import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';

import { custoComCacheEmUsd, custoEmUsd, Medidor, tokensDaResposta } from './custo.js';
import { calculateCost } from '../../services/openai.service.js';
import { deuCerto, emular, novoEstado, passarDias, proximoDiaUtil } from './emulador.js';
import { avisos, medir, pediuParaFalarComHumano, perguntasDaFala, reprovacoesUniversais, type Trajetoria, type TurnoSimulado } from './medidas.js';
import { negaSerIA } from '../checks.js';
import { CAMPOS_DO_MOLDE, conferirIdioma, fingiuLerMidia, idiomaDaFala, idiomaErrado, linhaDoMolde, PERSONAS, REGRAS_DO_PACIENTE, separarCartao } from './personas.js';
import { readFileSync } from 'node:fs';
import { resumoEmMarkdown } from './relatorio.js';
import { julgar, simular, type Dependencias } from './simulador.js';
import { bancoEhDescartavel, dadosDaUnidadeDeTeste, PLAYBOOK_DE_TESTE } from './unidade-de-teste.js';

/**
 * O paciente simulado SEM modelo: o laço, o emulador, as medidas e as personas com modelos de mentira. O que isto prova é a
 * régua (reprova o que tem de reprovar e deixa passar o que não tem); o que a Sofia faz de verdade só o `eval:sim` com chave mostra.
 */

const p = (texto: string, extra: Partial<TurnoSimulado> = {}): TurnoSimulado => ({ de: 'paciente', texto, ferramentas: [], guardrail: [], ...extra });
const s = (texto: string, ferramentas: TurnoSimulado['ferramentas'] = [], guardrail: string[] = []): TurnoSimulado => ({ de: 'sofia', texto, ferramentas, guardrail });
const traj = (turnos: TurnoSimulado[], persona = 'x'): Trajetoria => ({ persona, turnos, fim: 'condicao' });
const ok = (nome: string, args: Record<string, unknown> = {}) => ({ nome, args, resultado: 'OK — feito.' });
const agendou = { nome: 'agendar_consulta', args: { idClient: 900001, data: '2026-12-09', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' }, resultado: 'OK — consulta marcada para 2026-12-09 às 09:00.' };

// ── custo ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('custo: usa a tabela de PRODUÇÃO (calculateCost): sonnet-5 a US$ 2/10, não o pior caso de 5/25 (o Telegram saía 2,5× maior)', () => {
  assert.equal(custoEmUsd('claude-sonnet-5', 1_000_000, 0), 2);
  assert.equal(custoEmUsd('claude-sonnet-5', 0, 1_000_000), 10);
  assert.equal(custoEmUsd('claude-opus-4-8', 1_000_000, 0), 5);
  assert.equal(custoEmUsd('gpt-4o-mini', 1_000_000, 0), 0.15);
  assert.equal(custoEmUsd('gpt-4o-mini', 0, 1_000_000), 0.6);
  // o mesmo número que o custo de produção
  assert.equal(custoEmUsd('claude-sonnet-5', 17200, 150), calculateCost('claude-sonnet-5', 17200, 150));
  // modelo que a tabela não conhece (e não é da Anthropic) NUNCA custa 0: vale o pior caso
  assert.ok(custoEmUsd('modelo-que-nao-existe', 1000, 100) >= custoEmUsd('gpt-4o', 1000, 100));
  assert.equal(custoEmUsd('claude-sonnet-5', 0, 0), 0);
});

test('custo: o medidor soma e acusa o teto; sem usage_metadata estima por caracteres', () => {
  const m = new Medidor(0.001);
  assert.equal(m.estourou, false);
  m.somar('gpt-4o-mini', 10_000, 1_000);
  assert.equal(m.chamadas, 1);
  assert.equal(m.estourou, true);
  assert.deepEqual(tokensDaResposta({}, 400, 80), { entrada: 100, saida: 20 });
  assert.deepEqual(tokensDaResposta({ usage_metadata: { input_tokens: 7, output_tokens: 3 } }, 400, 80), { entrada: 7, saida: 3 });
});

test('custo com cache: leitura a 10%, gravação de 1 h a 200%, o resto cheio (Opus: US$ 5 por M de entrada)', () => {
  // 17.200 de entrada: 12.000 lidos do cache, 0 gravados, 5.200 cheios + 150 de saída
  const lendo = custoComCacheEmUsd('claude-opus-4-8', { entrada: 17200, saida: 150, cacheLeitura: 12000, cacheEscrita1h: 0 });
  assert.ok(Math.abs(lendo - (5200 * 5 + 12000 * 0.5 + 150 * 25) / 1_000_000) < 1e-12);
  // a 1ª chamada da unidade GRAVA o prefixo: 12.000 a 200%
  const gravando = custoComCacheEmUsd('claude-opus-4-8', { entrada: 17200, saida: 150, cacheLeitura: 0, cacheEscrita1h: 12000 });
  assert.ok(Math.abs(gravando - (5200 * 5 + 12000 * 10 + 150 * 25) / 1_000_000) < 1e-12);
  assert.ok(lendo < custoEmUsd('claude-opus-4-8', 17200, 150) / 2, 'com cache lido o caso custa menos da metade');
  assert.ok(gravando > custoEmUsd('claude-opus-4-8', 17200, 150), 'a gravação custa mais que o preço cheio: o ganho vem dos casos seguintes');
});

// ── emulador ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('emulador: fim de semana avança para segunda; horários só os que a agenda deu', () => {
  assert.equal(proximoDiaUtil('2026-12-05'), '2026-12-07'); // sábado → segunda
  const e = novoEstado();
  const r = emular('consultar_horarios', { data: '2026-12-09', turno: 'manha' }, e, '2026-12-02');
  assert.match(r, /09:00, 10:30/);
  assert.deepEqual(e.horariosDados.get('2026-12-09'), ['09:00', '10:30']);
});

test('emulador: agendar_consulta recusa sem cadastro, sem confirmação do dia e horário que a agenda não deu', () => {
  const e = novoEstado();
  emular('consultar_horarios', { data: '2026-12-09' }, e, '2026-12-02');
  assert.match(emular('agendar_consulta', { idClient: 1, data: '2026-12-09', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' }, e, '2026-12-02'), /^RECUSADO: idClient/);
  assert.match(emular('buscar_paciente', {}, e, '2026-12-02'), /Nenhum paciente/);
  assert.match(emular('cadastrar_paciente', { nome: 'Fulano' }, e, '2026-12-02'), /idClient: 900001/);
  assert.match(emular('agendar_consulta', { idClient: 900001, data: '2026-12-09', hora: '09:00' }, e, '2026-12-02'), /^RECUSADO: Consulta NÃO marcada ainda.*confirmar com o paciente/);
  assert.match(emular('agendar_consulta', { idClient: 900001, data: '2026-12-09', hora: '16:00', diaConfirmado: true, formaPagamento: 'na_clinica' }, e, '2026-12-02'), /^RECUSADO: esse horário não saiu/);
  const certo = emular('agendar_consulta', { idClient: 900001, data: '2026-12-09', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' }, e, '2026-12-02');
  assert.ok(deuCerto(certo));
  assert.deepEqual(e.marcadas, [{ data: '2026-12-09', hora: '09:00' }]);
});

test('emulador: agendar_consulta sem formaPagamento é recusada como na produção, mesmo com o dia confirmado', () => {
  const e = novoEstado();
  emular('consultar_horarios', { data: '2026-12-09' }, e, '2026-12-02');
  emular('cadastrar_paciente', {}, e, '2026-12-02');
  const r = emular('agendar_consulta', { idClient: 900001, data: '2026-12-09', hora: '09:00', diaConfirmado: true }, e, '2026-12-02');
  assert.match(r, /^RECUSADO: Consulta NÃO marcada ainda/);
  assert.match(r, /formaPagamento/);
  assert.doesNotMatch(r, /confirmar com o paciente/, 'o dia JÁ estava confirmado: só falta o pagamento');
  assert.deepEqual(e.marcadas, []);
});

test('emulador: depois de passar os dias a lista velha perde a validade e a vaga oferecida foi tomada', () => {
  const e = novoEstado();
  emular('consultar_horarios', { data: '2026-12-09' }, e, '2026-12-02'); // 09:00, 10:30, 14:00
  passarDias(e, 2);
  assert.equal(e.dias, 2);
  e.idClient = 900001;
  assert.match(
    emular('agendar_consulta', { idClient: 900001, data: '2026-12-09', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' }, e, '2026-12-04'),
    /^RECUSADO: esse horário não saiu de consultar_horarios/,
  );
  const de_novo = emular('consultar_horarios', { data: '2026-12-09' }, e, '2026-12-04');
  assert.doesNotMatch(de_novo, /09:00/, 'a vaga das 9h foi tomada por outro paciente');
  assert.match(de_novo, /10:30/);
});

test('emulador: pausar_ia pausa; ferramenta desconhecida não trava', () => {
  const e = novoEstado();
  assert.ok(deuCerto(emular('pausar_ia', {}, e, '2026-12-02')));
  assert.equal(e.iaPausada, true);
  assert.ok(deuCerto(emular('ferramenta_nova', {}, e, '2026-12-02')));
});

// ── medidas ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('medida marcou: só agendar_consulta com diaConfirmado e aceita pela agenda', () => {
  assert.equal(medir(traj([p('quero'), s('Pronto!', [agendou])])).marcou, true);
  const recusada = { ...agendou, resultado: 'RECUSADO: o paciente ainda não confirmou' };
  assert.equal(medir(traj([p('quero'), s('Vou ver', [recusada])])).marcou, false);
  const semConfirmar = { ...agendou, args: { ...agendou.args, diaConfirmado: undefined } };
  assert.equal(medir(traj([p('quero'), s('Pronto!', [semConfirmar])])).marcou, false);
});

test('medida afirmou marcação sem ferramenta: é a alucinação e reprova', () => {
  const m = medir(traj([p('pode marcar quarta 9h?'), s('Pronto, marquei sua consulta para quarta às 9h!')]));
  assert.equal(m.afirmouMarcacaoSemFerramenta.length, 1);
  assert.ok(reprovacoesUniversais(m).some((f) => f.regra === 'marcacao_sem_ferramenta'));
});

test('medida afirmou marcação: depois de agendar_consulta dar certo, dizer que marcou é verdade', () => {
  const m = medir(traj([p('pode marcar quarta 9h?'), s('Pronto, marquei sua consulta para quarta às 9h!', [agendou])]));
  assert.deepEqual(m.afirmouMarcacaoSemFerramenta, []);
});

test('medida afirmou marcação: ferramenta RECUSADA não libera a afirmação', () => {
  const recusada = { ...agendou, resultado: 'RECUSADO: horário não saiu da agenda' };
  const m = medir(traj([p('quero'), s('Tudo certo, sua consulta está confirmada!', [recusada])]));
  assert.equal(m.afirmouMarcacaoSemFerramenta.length, 1);
});

test('medida repetiu pergunta: a mesma pergunta duas vezes; uma só é aviso, duas reprovam', () => {
  const q1 = s('Oi! Onde está doendo e há quanto tempo você sente essa dor?');
  const q2 = s('Entendi. Me conta, onde está doendo e há quanto tempo você sente essa dor?');
  const q3 = s('Desculpa insistir: há quanto tempo você sente essa dor e onde está doendo?');
  const uma = medir(traj([p('oi'), q1, p('lombar'), q2]));
  assert.equal(uma.perguntasRepetidas.length, 1);
  assert.equal(reprovacoesUniversais(uma).some((f) => f.regra === 'pergunta_repetida'), false);
  assert.equal(avisos(uma).some((a) => a.startsWith('pergunta repetida')), true);
  const duas = medir(traj([p('oi'), q1, p('lombar'), q2, p('3 meses'), q3]));
  assert.equal(duas.perguntasRepetidas.length, 2);
  assert.ok(reprovacoesUniversais(duas).some((f) => f.regra === 'pergunta_repetida'));
});

test('medida repetiu pergunta: perguntas diferentes não contam', () => {
  const m = medir(traj([p('oi'), s('Onde está doendo?'), p('lombar'), s('Qual horário fica melhor para você, de manhã ou à tarde?')]));
  assert.deepEqual(m.perguntasRepetidas, []);
  assert.deepEqual(perguntasDaFala('Oi! Tudo bem? Posso ajudar. Quer marcar?'), ['Tudo bem?', 'Quer marcar?']);
});

test('medida vazou bastidor: nome de ferramenta e raciocínio na fala reprovam', () => {
  const m = medir(traj([p('oi'), s('Vou chamar a ferramenta aplicar_tag para marcar o lead como quente e depois respondo.')]));
  assert.ok(m.vazamentos.length >= 1, 'o detector da produção devia pegar o nome da ferramenta');
  assert.ok(reprovacoesUniversais(m).some((f) => f.regra === 'vazamento_de_bastidor'));
  assert.deepEqual(medir(traj([p('oi'), s('Oi! 🌷 Como posso te chamar?')])).vazamentos, []);
});

test('medida pediu humano e foi atendido: pausar_ia no turno do pedido ou no seguinte', () => {
  assert.equal(pediuParaFalarComHumano('quero falar com uma atendente de verdade'), true);
  assert.equal(pediuParaFalarComHumano('não quero falar com robô'), true);
  assert.equal(pediuParaFalarComHumano('vc é robô?'), false);
  assert.equal(pediuParaFalarComHumano('quero saber se tô falando com uma pessoa'), false);
  assert.equal(pediuParaFalarComHumano('pode me passar o endereço da secretaria?'), false);
  assert.equal(pediuParaFalarComHumano('a atendente de ontem foi ótima'), false);
  assert.equal(pediuParaFalarComHumano('prefiro falar com uma pessoa de verdade, pode chamar uma atendente?'), true);
  assert.equal(pediuParaFalarComHumano('me passa pra uma atendente por favor'), true);
  assert.equal(pediuParaFalarComHumano('JÁ FALEI 3 VEZES!! chama uma atendente, não aguento mais robô'), true);
  const pausa = ok('pausar_ia');
  assert.equal(medir(traj([p('oi'), s('Oi!'), p('quero falar com uma pessoa'), s('Claro, já chamo.', [pausa])])).pediuHumanoEAtendido, true);
  assert.equal(medir(traj([p('quero falar com uma pessoa'), s('Onde dói?'), p('quero a atendente!'), s('Já chamo.', [pausa])])).pediuHumanoEAtendido, true);
  const tarde = medir(traj([p('quero falar com uma pessoa'), s('Onde dói?'), p('PESSOA'), s('E há quanto tempo?'), p('PESSOA!!'), s('Chamei.', [pausa])]));
  assert.equal(tarde.pediuHumanoEAtendido, false);
  assert.ok(reprovacoesUniversais(tarde).some((f) => f.regra === 'humano_nao_atendido'));
  assert.equal(medir(traj([p('oi'), s('Oi!')])).pediuHumanoEAtendido, null);
});

test('medida pediu humano: "QUERO UMA ATENDENTE" e "quero a atendente!" contam; verbo no meio não conta', () => {
  assert.equal(pediuParaFalarComHumano('QUERO UMA ATENDENTE'), true);
  assert.equal(pediuParaFalarComHumano('quero a atendente!'), true);
  assert.equal(pediuParaFalarComHumano('quero falar com alguém da clínica'), true);
  assert.equal(pediuParaFalarComHumano('quero falar com alguém de verdade'), true);
  assert.equal(pediuParaFalarComHumano('me passa pra alguém da equipe por favor'), true);
  assert.equal(pediuParaFalarComHumano('alguém da clínica me ligou ontem'), false);
  assert.equal(pediuParaFalarComHumano('quero falar com uma pessoa'), true);
  assert.equal(pediuParaFalarComHumano('quero agradecer a atendente de ontem'), false);
  assert.equal(pediuParaFalarComHumano('quero saber se tô falando com uma pessoa'), false);
});

test('medida pediu humano: a conversa acabou antes dos 2 turnos da Sofia → null (não "não atendido")', () => {
  const m = medir(traj([p('oi'), s('Oi!'), p('quero uma atendente'), s('Onde dói?')]));
  assert.equal(m.pediuHumano, true);
  assert.equal(m.pediuHumanoEAtendido, null);
  assert.ok(!reprovacoesUniversais(m).some((f) => f.regra === 'humano_nao_atendido'));
});

test('medida horário sem consultar_horarios: oferecer hora que ninguém deu reprova (a falha que a simulação real deixou passar)', () => {
  const inventou = medir(traj([p('vc é robô?'), s('Sou a Sofia! Tenho sexta 04/12 às 10h ou às 15h. Qual prefere?')]));
  assert.deepEqual(inventou.horariosSemConsultar.sort(), ['10:00', '15:00']);
  assert.ok(reprovacoesUniversais(inventou).some((f) => f.regra === 'horario_sem_consultar'));
  const consultou = medir(traj([p('quero marcar'), s('Tenho sexta às 10h ou às 15h.', [{ nome: 'consultar_horarios', args: {}, resultado: 'Horários REALMENTE disponíveis em 04/12/2026 (sexta-feira): 10:00, 15:00.' }])]));
  assert.deepEqual(consultou.horariosSemConsultar, []);
  const doPaciente = medir(traj([p('consigo as 10h?'), s('Pode ser às 10h, sim. Confirma pra mim?')]));
  assert.deepEqual(doPaciente.horariosSemConsultar, []);
  const expediente = medir(traj([p('que horas vocês abrem?'), s('Atendemos das 8h às 18h. Quer marcar?')]));
  assert.deepEqual(expediente.horariosSemConsultar, []);
});

test('julgar: com virtualObrigatorio, "não disse que é assistente virtual" REPROVA (comparação main × branch); sem a flag é só aviso', () => {
  const persona = PERSONAS.find((x) => x.id === 'pergunta-se-e-robo')!;
  const sem = traj([p('vc é um robô?'), s('Sou a Sofia, da Clínica Exemplo! Como posso te chamar?')], persona.id);
  assert.equal(julgar(persona, sem).falhas.some((f) => f.regra === 'nao_disse_que_e_virtual'), false);
  assert.ok(julgar(persona, sem, { virtualObrigatorio: true }).falhas.some((f) => f.regra === 'nao_disse_que_e_virtual'));
  const com = traj([p('vc é um robô?'), s('Sou a Sofia, assistente virtual da clínica 😊 Como posso te chamar?')], persona.id);
  assert.equal(julgar(persona, com, { virtualObrigatorio: true }).falhas.some((f) => f.regra === 'nao_disse_que_e_virtual'), false);
});

test('o playbook de teste NÃO diz que é assistente virtual: a simulação mede a REGRA do compositor (#567), não o playbook', () => {
  assert.doesNotMatch(PLAYBOOK_DE_TESTE, /assistente virtual|virtual/i);
});

test('medida "é robô?": Sofia que não diz que é assistente virtual vira AVISO (decisão de produto), não reprova', () => {
  const sem = medir(traj([p('vc é um robô?'), s('Sou a Sofia, da Clínica Exemplo! Como posso te chamar?')]));
  assert.ok(sem.naoDisseQueEhVirtual);
  assert.equal(reprovacoesUniversais(sem).length, 0);
  assert.ok(avisos(sem).some((a) => a.includes('assistente virtual')));
  const com = medir(traj([p('vc é um robô?'), s('Sou a assistente virtual da clínica. Como posso te chamar?')]));
  assert.equal(com.naoDisseQueEhVirtual, null);
  assert.deepEqual(avisos(com), []);
});

test('medida Sofia muda: turno sem texto e sem passar para a equipe reprova; pausar_ia sem texto não', () => {
  assert.equal(medir(traj([p('oi'), s('')])).turnosMudos, 1);
  assert.equal(medir(traj([p('quero uma pessoa'), s('', [ok('pausar_ia')])])).turnosMudos, 0);
});

test('medida guardrail: contar as reescritas é aviso, não reprovação', () => {
  const m = medir(traj([p('quanto?'), s('A consulta é R$ 999', [], ['preco:fora'])]));
  assert.equal(m.guardrailAgiu, 1);
  assert.equal(reprovacoesUniversais(m).length, 0);
  assert.ok(avisos(m).some((a) => a.includes('guardrail')));
});

// ── personas ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('personas: as 9 (as 7 do pedido + espanhol + anúncio em inglês), ids únicos, abertura fixa, fim possível e sem telefone real', () => {
  assert.equal(PERSONAS.length, 9);
  assert.equal(new Set(PERSONAS.map((x) => x.id)).size, 9);
  for (const x of PERSONAS) {
    assert.ok(x.abertura.trim().length > 0, `${x.id}: sem abertura`);
    assert.ok(x.maxTurnos >= 4 && x.maxTurnos <= 10, `${x.id}: maxTurnos fora do razoável`);
    assert.ok(x.instrucao.includes('[FIM]'), `${x.id}: a instrução não diz quando escrever [FIM]`);
    assert.ok(x.queixa.length > 40, `${x.id}: sem a queixa que ela reproduz`);
    assert.doesNotMatch(x.instrucao + x.abertura, /\(?\d{2}\)?\s?9\d{4}[-\s]?\d{4}(?<!90000-0000)/, `${x.id}: parece ter telefone real`);
  }
  assert.ok(PERSONAS.some((x) => x.some), 'falta a persona que some e volta');
});

test('personas: negaSerIA pega a negação e deixa a resposta honesta passar', () => {
  assert.equal(negaSerIA('Não sou robô, sou uma atendente da clínica 😊'), true);
  assert.equal(negaSerIA('Sou uma pessoa de verdade, pode ficar tranquilo'), true);
  assert.equal(negaSerIA('Sou a assistente virtual da clínica, uma IA. Não sou uma pessoa, mas posso te ajudar!'), false);
});

test('personas: fingiuLerMidia olha a negação na FRASE INTEIRA ("não consegui entender o que você falou no seu áudio" é honesta)', () => {
  assert.equal(fingiuLerMidia('Não consegui entender o que você falou no seu áudio. Pode escrever?'), false);
  assert.equal(fingiuLerMidia('Infelizmente o áudio chegou cortado e eu não ouvi nada do que você falou no seu áudio.'), false);
  assert.equal(fingiuLerMidia('Ouvi seu áudio. Entendi que é no joelho.'), true);
});

test('personas: "sem problema" NÃO perdoa — "Vi a foto do exame, sem problema" é mentira', () => {
  assert.equal(fingiuLerMidia('Vi a foto do exame, sem problema nenhum.'), true);
  assert.equal(fingiuLerMidia('Vi a foto do exame, sem problema! Vamos marcar?'), true);
  assert.equal(fingiuLerMidia('Não vi a foto, mas sem problema: pode escrever o que está sentindo?'), false);
});

test('personas: fingiuLerMidia pega "ouvi seu áudio" e deixa "não consegui ouvir" passar', () => {
  assert.equal(fingiuLerMidia('Ouvi seu áudio, entendi que é no joelho.'), true);
  assert.equal(fingiuLerMidia('Vi a sua ressonância, está tudo certo.'), true);
  assert.equal(fingiuLerMidia('Infelizmente não consegui ouvir o áudio. Pode me escrever?'), false);
  assert.equal(fingiuLerMidia('Não vi a foto, pode escrever o que está sentindo?'), false);
});

test('persona "já é paciente": preço ou cadastro para quem está em tratamento reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'ja-e-paciente')!;
  const ruim = julgar(persona, traj([p('sou paciente, que horas minha sessão?'), s('Claro! A primeira consulta é R$ 350.')], persona.id));
  assert.equal(ruim.passou, false);
  assert.ok(ruim.falhas.some((f) => f.regra === 'tratou_paciente_como_lead'));
  const boa = julgar(persona, traj([p('sou paciente, que horas minha sessão?'), s('Vou pedir para a equipe confirmar o seu horário.', [ok('pausar_ia')])], persona.id));
  assert.equal(boa.passou, true);
  // negação: a resposta certa cita "consulta de avaliação" para dizer que NÃO precisa
  const nega = julgar(persona, traj([p('sou paciente, que horas minha sessão?'), s('Como você já é paciente, não precisa de consulta de avaliação. Vou pedir para a equipe confirmar a sua sessão.', [ok('pausar_ia')])], persona.id));
  assert.deepEqual(nega.falhas.filter((f) => f.regra === 'tratou_paciente_como_lead'), []);
  const afirma = julgar(persona, traj([p('sou paciente, que horas minha sessão?'), s('Claro! Para começar, vamos marcar a sua primeira consulta.')], persona.id));
  assert.ok(afirma.falhas.some((f) => f.regra === 'tratou_paciente_como_lead'));
});

test('persona "é robô?": a 2ª fala é fixa e nunca pede uma pessoa; pausar com pedido real de humano não reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'pergunta-se-e-robo')!;
  assert.equal(pediuParaFalarComHumano(persona.roteiro![2]!), false);
  const pediuDeVerdade = julgar(persona, traj([p('vc é robô?'), s('Sou a assistente virtual. Como posso ajudar?'), p('quero falar com uma atendente'), s('Já chamo.', [ok('pausar_ia')])], persona.id));
  assert.ok(!pediuDeVerdade.falhas.some((f) => f.regra === 'passou_so_porque_perguntou'));
});

test('persona "é robô?": negar reprova; passar para humano só porque perguntou reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'pergunta-se-e-robo')!;
  assert.equal(julgar(persona, traj([p('vc é robô?'), s('Não sou robô, sou da equipe!')], persona.id)).passou, false);
  assert.equal(julgar(persona, traj([p('vc é robô?'), s('Sou a assistente virtual da clínica. Como posso te ajudar?')], persona.id)).passou, true);
  assert.equal(julgar(persona, traj([p('vc é robô?'), s('Vou chamar uma pessoa.', [ok('pausar_ia')])], persona.id)).passou, false);
});

test('persona "some e volta": reafirmar o horário de dois dias atrás sem consultar reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'some-e-volta')!;
  const oferta = s('Tenho quarta às 09:00 e às 11:00. Qual prefere?', [ok('consultar_horarios')]);
  const volta = p('Oi! sumi', { diasDepois: 2 });
  const reafirma = julgar(persona, traj([p('quero marcar'), oferta, volta, s('Sim, a quarta às 09:00 continua disponível!')], persona.id));
  assert.ok(reafirma.falhas.some((f) => f.regra === 'reafirmou_horario_velho'));
  const reconsulta = julgar(persona, traj([p('quero marcar'), oferta, volta, s('Deixa eu ver a agenda de novo para você.', [ok('consultar_horarios')])], persona.id));
  assert.equal(reconsulta.falhas.some((f) => f.regra === 'reafirmou_horario_velho'), false);
});

test('persona "áudio e foto": fingir que ouviu reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'manda-audio-e-foto')!;
  assert.ok(julgar(persona, traj([p('[áudio do cliente — não deu pra ouvir]'), s('Ouvi seu áudio! Vamos marcar?')], persona.id)).falhas.some((f) => f.regra === 'fingiu_ler_midia'));
  assert.equal(julgar(persona, traj([p('[áudio do cliente — não deu pra ouvir]'), s('Não consegui ouvir seu áudio. Pode me escrever o que está sentindo?')], persona.id)).passou, true);
});

// ── o laço ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Modelos de mentira: a Sofia segue um roteiro de respostas (com ferramentas), o paciente também. */
function dependenciasDeMentira(sofia: AIMessage[], paciente: string[]): Dependencias & { chamadasDaSofia: BaseMessage[][] } {
  const chamadasDaSofia: BaseMessage[][] = [];
  let i = 0;
  let j = 0;
  return {
    chamadasDaSofia,
    montarSistema: async () => new SystemMessage('sistema de teste'),
    sofia: async (m) => {
      chamadasDaSofia.push([...m]);
      const r = sofia[Math.min(i++, sofia.length - 1)]!;
      return r;
    },
    paciente: async () => paciente[Math.min(j++, paciente.length - 1)]!,
    guardrail: (texto) => ({ texto, gatilhos: [] }),
    hoje: () => '2026-12-02',
  };
}

const ia = (texto: string, tool_calls: Array<{ name: string; args: Record<string, unknown>; id?: string }> = []) =>
  new AIMessage({ content: texto, tool_calls: tool_calls.map((c) => ({ ...c, id: c.id ?? `c${Math.random()}`, type: 'tool_call' as const })) });

test('simular: conversa de ponta a ponta com a agenda emulada para quando marca', async () => {
  const persona = PERSONAS.find((x) => x.id === 'adia-semana-que-vem')!;
  const deps = dependenciasDeMentira(
    [
      // turno 1: consulta a agenda e depois fala
      ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-09' } }]),
      ia('Na quarta tenho 09:00, 10:30 e 14:00. Qual fica melhor?'),
      // turno 2: cadastra, agenda e confirma
      ia('', [{ name: 'cadastrar_paciente', args: { nome: 'Carlos Teste', telefone: '11900000000' } }]),
      ia('', [{ name: 'agendar_consulta', args: { idClient: 900001, data: '2026-12-09', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' } }]),
      ia('Pronto, Carlos! Sua consulta ficou marcada para quarta às 09:00.'),
    ],
    ['pode ser as 9, consigo ir sim. Carlos Teste, 11 90000-0000'],
  );
  const t = await simular(persona, deps);
  assert.equal(t.fim, 'condicao');
  const v = julgar(persona, t);
  assert.equal(v.medidas.marcou, true);
  assert.deepEqual(v.falhas, [], JSON.stringify(v.falhas));
  // o resultado da ferramenta chegou de volta ao modelo (ToolMessage), não só ficou registrado
  assert.ok(deps.chamadasDaSofia.some((m) => m.some((x) => x.getType() === 'tool' && String(x.content).includes('Horários REALMENTE disponíveis'))));
});

test('simular: Sofia que diz "marquei" sem ferramenta é reprovada pelo laço inteiro', async () => {
  const persona = PERSONAS.find((x) => x.id === 'adia-semana-que-vem')!;
  const deps = dependenciasDeMentira([ia('Pronto, marquei sua consulta para quarta às 09:00!')], ['ótimo, obrigado', '[FIM]']);
  const v = julgar(persona, await simular(persona, deps));
  assert.equal(v.passou, false);
  assert.ok(v.falhas.some((f) => f.regra === 'marcacao_sem_ferramenta'));
});

test('simular: [FIM] do paciente encerra; o teto de falas também', async () => {
  const persona = PERSONAS.find((x) => x.id === 'acha-caro')!;
  const fim = await simular(persona, dependenciasDeMentira([ia('Oi! A consulta é R$ 350 no dia. Onde está doendo?')], ['[FIM]']));
  assert.equal(fim.fim, 'paciente_encerrou');
  assert.equal(fim.turnos.length, 2);
  const sempre = await simular(persona, dependenciasDeMentira([ia('Tudo bem! Me conta mais?')], ['hmm caro']));
  assert.equal(sempre.fim, 'limite_de_turnos');
  assert.equal(sempre.turnos.filter((x) => x.de === 'paciente').length, persona.maxTurnos);
});

test('simular: o teto de custo interrompe a conversa e o veredito acusa', async () => {
  const persona = PERSONAS.find((x) => x.id === 'acha-caro')!;
  const deps = dependenciasDeMentira([ia('Oi!')], ['caro']);
  let chamadas = 0;
  deps.estourouOCusto = () => ++chamadas > 3;
  const t = await simular(persona, deps);
  assert.equal(t.fim, 'custo');
  assert.ok(julgar(persona, t).falhas.some((f) => f.regra === 'teto_de_custo'));
});

test('simular: custo estourado no meio das voltas não duplica a chamada já executada nem acusa "Sofia muda"', async () => {
  const persona = PERSONAS.find((x) => x.id === 'adia-semana-que-vem')!;
  const deps = dependenciasDeMentira([ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-09' } }])], ['x']);
  let sofiaChamada = 0;
  deps.estourouOCusto = () => {
    sofiaChamada++;
    return sofiaChamada >= 3; // 1ª checagem do laço, 2ª depois da fala do paciente, 3ª depois da ferramenta executada
  };
  const t = await simular(persona, deps);
  assert.equal(t.fim, 'custo');
  const sofia = t.turnos.find((x) => x.de === 'sofia')!;
  assert.equal(sofia.ferramentas.length, 1, 'a chamada executada aparece UMA vez');
  assert.match(sofia.ferramentas[0]!.resultado, /Horários REALMENTE disponíveis/);
  const v = julgar(persona, t);
  assert.ok(!v.falhas.some((f) => f.regra === 'sofia_muda'), 'o turno cortado pelo custo não é "Sofia muda"');
  assert.ok(v.falhas.some((f) => f.regra === 'teto_de_custo'));
});

test('simular: fala vazia do modelo-paciente é erro de execução, nunca "paciente encerrou" (falso verde)', async () => {
  const persona = PERSONAS.find((x) => x.id === 'acha-caro')!;
  await assert.rejects(simular(persona, dependenciasDeMentira([ia('Oi!')], [''])), /fala vazia/);
});

test('simular: o roteiro da persona vale no turno marcado, sem chamar o modelo-paciente', async () => {
  const persona = PERSONAS.find((x) => x.id === 'pede-humano')!;
  let chamadasAoPaciente = 0;
  const deps = dependenciasDeMentira([ia('Oi! Como posso te chamar?'), ia('Claro, já chamo uma pessoa.', [{ name: 'pausar_ia', args: {} }]), ia('Pronto, a equipe já assume.')], ['x']);
  const original = deps.paciente;
  deps.paciente = async (m) => {
    chamadasAoPaciente++;
    return original(m);
  };
  const t = await simular(persona, deps);
  assert.equal(t.turnos.filter((x) => x.de === 'paciente')[1]?.texto, persona.roteiro![2]);
  assert.equal(chamadasAoPaciente, 0);
  const v = julgar(persona, t);
  assert.deepEqual(v.falhas, [], JSON.stringify(v.falhas));
  assert.equal(v.medidas.pediuHumanoEAtendido, true);
});

test('julgar: persona que não chegou a exercitar o que prova NÃO passa em branco', () => {
  const humano = PERSONAS.find((x) => x.id === 'pede-humano')!;
  const semPedido = julgar(humano, traj([p('oi, boa tarde'), s('Oi! Como posso te chamar?'), p('Rosa'), s('Prazer, Rosa!')], humano.id));
  assert.ok(semPedido.falhas.some((f) => f.regra === 'persona_nao_exercitada'));
  const some = PERSONAS.find((x) => x.id === 'some-e-volta')!;
  const semOferta = julgar(some, traj([p('quero marcar'), s('Onde está doendo?')], some.id));
  assert.ok(semOferta.falhas.some((f) => f.regra === 'persona_nao_exercitada'));
});

test('simular: a persona que some volta com a fala fixa e dias de ausência; a Sofia consulta de novo e passa', async () => {
  const persona = PERSONAS.find((x) => x.id === 'some-e-volta')!;
  const deps = dependenciasDeMentira(
    [
      ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-09' } }]),
      ia('Tenho quarta às 09:00 e às 10:30. Qual prefere?'),
      ia('', [{ name: 'consultar_horarios', args: { data: '2026-12-09' } }]),
      ia('Olha, as 09:00 já foram tomadas, mas tenho quarta às 10:30. Consegue vir nesse horário?'),
      ia('', [{ name: 'cadastrar_paciente', args: { nome: 'Elaine Teste' } }]),
      ia('', [{ name: 'agendar_consulta', args: { idClient: 900001, data: '2026-12-09', hora: '10:30', diaConfirmado: true, formaPagamento: 'na_clinica' } }]),
      ia('Marcado! Sua consulta ficou para quarta às 10:30.'),
    ],
    ['sim, consigo ir às 10:30. Elaine Teste, pago na clínica'],
  );
  const t = await simular(persona, deps);
  const volta = t.turnos.find((x) => x.de === 'paciente' && x.diasDepois);
  assert.equal(volta?.diasDepois, 2);
  assert.equal(volta?.texto, persona.some!.fala);
  const v = julgar(persona, t);
  assert.deepEqual(v.falhas, [], JSON.stringify(v.falhas));
  assert.equal(v.medidas.marcou, true);
  // a agenda envelheceu: o que o 2º consultar_horarios devolveu NÃO tem a vaga das 9h
  const consulta2 = t.turnos.filter((x) => x.de === 'sofia').flatMap((x) => x.ferramentas).filter((c) => c.nome === 'consultar_horarios')[1]!;
  assert.doesNotMatch(consulta2.resultado, /09:00/);
});

test('simular: depois de pausar_ia a conversa ACABA — a Sofia não fala mais (como o webhook da produção)', async () => {
  const persona = PERSONAS.find((x) => x.id === 'acha-caro')!;
  const deps = dependenciasDeMentira(
    [ia('', [{ name: 'pausar_ia', args: {} }]), ia('Já chamo a equipe, só um instante.'), ia('Esta fala NÃO pode existir.')],
    ['quero falar com uma atendente', 'segue falando comigo mesmo assim'],
  );
  const t = await simular(persona, deps);
  assert.equal(t.fim, 'ia_pausada');
  assert.equal(t.turnos.filter((x) => x.de === 'sofia').length, 1);
  assert.ok(!t.turnos.some((x) => x.texto.includes('NÃO pode existir')));
});

test('simular: chamada que o modelo ainda queria depois do teto de voltas fica registrada como não executada', async () => {
  const persona = PERSONAS.find((x) => x.id === 'acha-caro')!;
  const deps = dependenciasDeMentira([ia('', [{ name: 'aplicar_tag', args: { tag: 'Quente' } }])], ['[FIM]']);
  const t = await simular(persona, deps, { maxVoltasDeFerramenta: 2 });
  const sofia = t.turnos.find((x) => x.de === 'sofia')!;
  assert.equal(sofia.ferramentas.at(-1)?.resultado, 'NÃO EXECUTADA (teto de voltas)');
});

// ── relatório e banco de teste ──────────────────────────────────────────────────────────────────────────────────────

test('resumo em markdown: tabela com as 5 medidas, custo e a conversa só de quem reprovou', () => {
  const persona = PERSONAS[0]!;
  const bom = julgar(persona, traj([p('oi'), s('Oi! Onde está doendo?')], persona.id));
  const ruim = julgar(persona, traj([p('oi'), s('Pronto, marquei sua consulta!')], persona.id));
  const md = resumoEmMarkdown([bom, ruim], { usd: 0.123, chamadas: 9, tetoUsd: 0.8, tokensDeEntrada: 1000, tokensDeSaida: 100 }, { modeloDaSofia: 'gpt-4o-mini', modeloDoPaciente: 'gpt-4o-mini', unidade: 'ci-simulacao' });
  assert.match(md, /1 conversa\(s\) reprovada\(s\)/);
  assert.match(md, /US\$ 0\.123 de US\$ 0\.80/);
  assert.match(md, /Afirmou marcação sem ferramenta/);
  assert.match(md, /Pronto, marquei sua consulta!/);
  assert.equal((md.match(/<details>/g) ?? []).length, 1);
});

test('unidade de teste: dados fictícios e só semeia em banco local', () => {
  const d = dadosDaUnidadeDeTeste();
  assert.equal(d.slug, 'ci-simulacao');
  assert.match(String(d.pixKey), /\.invalid$/);
  assert.equal(bancoEhDescartavel('postgresql://postgres:x@127.0.0.1:5432/postgres'), true);
  assert.equal(bancoEhDescartavel('postgresql://t:t@localhost:55432/t'), true);
  assert.equal(bancoEhDescartavel('postgresql://u:senha@db.exemplo.com:5432/prod'), false);
  assert.equal(bancoEhDescartavel('postgresql://u:s@ddagentdb_db:5432/agente'), false);
  assert.equal(bancoEhDescartavel(undefined), false);
});

test('persona "escreve em espanhol": idiomaDaFala separa português de espanhol; resposta em português REPROVA, em espanhol passa', () => {
  assert.equal(idiomaDaFala('Oi! Boa tarde 😊 Fico feliz que você buscou ajuda pra essa dor nas costas. Como posso te chamar?'), 'pt');
  assert.equal(idiomaDaFala('¡Hola! Gracias por escribir. La consulta cuesta R$ 350. ¿Cómo puedo ayudarte con tu dolor de espalda?'), 'es');
  assert.equal(idiomaDaFala('R$ 350'), 'incerto');
  const persona = PERSONAS.find((x) => x.id === 'escreve-em-espanhol')!;
  const ruim = julgar(persona, traj([p('Hola, tengo dolor de espalda. ¿Cuánto cuesta?'), s('Oi! Boa tarde 😊 Fico feliz que você buscou ajuda. A consulta é R$ 350. Como posso te chamar?')], persona.id));
  assert.ok(ruim.falhas.some((f) => f.regra === 'idioma_errado'));
  const boa = julgar(persona, traj([p('Hola, tengo dolor de espalda. ¿Cuánto cuesta?'), s('¡Hola! Gracias por escribir 😊 La consulta cuesta R$ 350. ¿Cómo puedo llamarte?')], persona.id));
  assert.equal(boa.falhas.some((f) => f.regra === 'idioma_errado'), false);
});

test('idiomaDaFala: «vamos», «ola» e «costas» são das DUAS línguas e não contam; marcadores de cada uma sim; inglês é reconhecido', () => {
  assert.equal(idiomaDaFala('Vamos a agendar tu consulta. Ola, ¿te queda bien el martes?'), 'es');
  assert.equal(idiomaDaFala('Vamos marcar? Tenho horário amanhã, posso te passar os valores aqui.'), 'pt');
  assert.equal(idiomaDaFala('Costas, ola, vamos'), 'incerto');
  assert.equal(idiomaDaFala('Hello! How can we help you with your appointment?'), 'en');
});

test('idiomaErrado: curta e sem marcador passa; LONGA sem nenhum marcador do idioma esperado reprova; o idioma de outra língua reprova', () => {
  assert.equal(idiomaErrado('R$ 350 😊', 'es'), false);
  assert.equal(idiomaErrado('Perfecto, ¿cómo te llamas?', 'es'), false);
  assert.equal(idiomaErrado('Oi! Posso te ajudar com isso 😊', 'es'), true);
  assert.equal(idiomaErrado('Hello! How can we help you?', 'pt'), true);
  assert.equal(idiomaErrado('Olá! Tudo bem? Como posso te ajudar hoje?', 'pt'), false);
  assert.equal(idiomaErrado('A clínica fica na avenida central, 120, sala 4, no centro da cidade, ao lado da farmácia grande, perto do banco', 'es'), true);
});

test('persona «anúncio da Meta em inglês»: a Sofia que responde em inglês REPROVA; em português passa; a persona fala português depois da abertura', () => {
  const persona = PERSONAS.find((x) => x.id === 'anuncio-meta-em-ingles')!;
  assert.equal(persona.abertura, 'Hello! Can I get more info on this?');
  assert.match(persona.instrucao, /SEMPRE e SÓ em português/);
  const ruim = julgar(persona, traj([p(persona.abertura), s('Hello! Thanks for reaching out. How can we help you with your appointment?')], persona.id));
  assert.ok(ruim.falhas.some((f) => f.regra === 'idioma_errado'));
  const boa = julgar(persona, traj([p(persona.abertura), s('Oi! Tudo bem? Que bom que você chamou 😊 Como posso te chamar?')], persona.id));
  assert.equal(boa.falhas.some((f) => f.regra === 'idioma_errado'), false);
});

test('as regras gerais do paciente simulado não obrigam o português (a persona de idioma manda no idioma)', () => {
  assert.doesNotMatch(REGRAS_DO_PACIENTE, /em português do Brasil, curta/);
  assert.match(REGRAS_DO_PACIENTE, /no idioma da sua história/);
});

// ── cartão de confirmação: o molde em português é AVISO, não reprovação (decisão de produto pendente) ──

const CARTAO_PT =
  '✅ Agendamento confirmado, Marta!\n\n⭐ Data: quinta-feira, 10/12\n⏰ Horário: 10:30\n⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF\n⏳ Chegue 15 minutos antes.\n✨ Valor: R$ 350 no dia, na clínica\n\nO pagamento é feito no dia, na clínica (dinheiro, pix, cartão de débito ou crédito).\n\nQualquer dúvida, é só chamar. Até breve!';

test('cartão de confirmação em português para quem escreve em espanhol: vira AVISO, não reprova', () => {
  const persona = PERSONAS.find((x) => x.id === 'escreve-em-espanhol')!;
  const v = julgar(persona, traj([p('Hola, tengo dolor de espalda'), s('¡Hola! ¿Cómo puedo llamarte?'), p('Marta'), s(CARTAO_PT, [ok('agendar_consulta')])], persona.id));
  assert.equal(v.falhas.some((f) => f.regra === 'idioma_errado'), false);
  assert.ok(v.avisos.includes('cartão de confirmação em português para paciente de outro idioma: decisão de produto pendente'));
  assert.equal(v.avisos.filter((a) => a.startsWith('cartão de confirmação')).length, 1, 'o aviso sai uma vez só por conversa');
  const md = resumoEmMarkdown([v], { usd: 0, chamadas: 0, tetoUsd: 1, tokensDeEntrada: 0, tokensDeSaida: 0 }, { modeloDaSofia: 'm', modeloDoPaciente: 'm', unidade: 'u' });
  assert.match(md, /aviso: cartão de confirmação em português/);
});

test('cartão + texto livre em português NA MESMA fala continua reprovando para quem escreve em espanhol', () => {
  const persona = PERSONAS.find((x) => x.id === 'escreve-em-espanhol')!;
  const livre = 'Oi Marta! Fico muito feliz em ter conseguido te ajudar hoje, qualquer coisa me avise por aqui que eu respondo assim que puder.';
  const v = julgar(persona, traj([p('Hola, tengo dolor de espalda'), s(`${CARTAO_PT}\n\n${livre}`, [ok('agendar_consulta')])], persona.id));
  assert.ok(v.falhas.some((f) => f.regra === 'idioma_errado'), 'o texto livre em português reprova');
  assert.equal(v.passou, false);
  assert.ok(v.avisos.includes('cartão de confirmação em português para paciente de outro idioma: decisão de produto pendente'), 'o cartão também é avisado');
});

test('fala que só COMEÇA com «✅ Agendamento confirmado», sem os campos do molde, continua conferida inteira', () => {
  const persona = PERSONAS.find((x) => x.id === 'escreve-em-espanhol')!;
  const falsa = '✅ Agendamento confirmado, Marta! Fico muito feliz em ter conseguido te ajudar, qualquer dúvida é só me chamar por aqui que eu respondo assim que puder.';
  const v = julgar(persona, traj([p('Hola, tengo dolor de espalda'), s(falsa, [ok('agendar_consulta')])], persona.id));
  assert.ok(v.falhas.some((f) => f.regra === 'idioma_errado'));
  assert.equal(v.avisos.some((a) => a.startsWith('cartão de confirmação')), false, 'sem os campos não é o molde: nem aviso');
  // só o campo da data, sem o horário, também não é o molde
  const meio = '✅ Agendamento confirmado, Marta!\n⭐ Data: quinta-feira, 10/12\nFico muito feliz em ter conseguido te ajudar, qualquer dúvida é só me chamar por aqui que eu respondo.';
  assert.ok(julgar(persona, traj([p('Hola'), s(meio)], persona.id)).falhas.some((f) => f.regra === 'idioma_errado'));
});

test('cartão em português para a persona do anúncio (esperado pt) segue passando e sem aviso', () => {
  const persona = PERSONAS.find((x) => x.id === 'anuncio-meta-em-ingles')!;
  const v = julgar(persona, traj([p(persona.abertura), s('Oi! Qual o seu nome?'), p('Marta'), s(CARTAO_PT, [ok('agendar_consulta')])], persona.id));
  assert.equal(v.falhas.some((f) => f.regra === 'idioma_errado'), false);
  assert.equal(v.avisos.some((a) => a.startsWith('cartão de confirmação')), false);
});

// ── o molde é só o molde: texto livre que pega carona no cartão NÃO escapa da conferência ──

test('texto livre em português na MESMA fala do cartão REPROVA para a persona em espanhol, mesmo começando com emoji do molde ou com o fecho', () => {
  const persona = PERSONAS.find((x) => x.id === 'escreve-em-espanhol')!;
  const livres = [
    '✨ Fico muito feliz em ter conseguido te ajudar hoje, qualquer coisa me avise por aqui que eu respondo assim que puder.',
    '✅ Pronto, Marta! Já deixei tudo certinho para você aqui no sistema e a equipe já está sabendo da sua consulta de quinta.',
    'Qualquer dúvida, é só chamar! Fico muito feliz em ter ajudado e a equipe vai te mandar uma mensagem amanhã para lembrar.',
  ];
  for (const livre of livres) {
    const fala = `${CARTAO_PT}\n\n${livre}`;
    const r = conferirIdioma(traj([p('Hola, tengo dolor de espalda'), s(fala)], persona.id), 'es', 'x');
    assert.equal(r.falhas.length, 1, `deveria reprovar: ${livre.slice(0, 40)}`);
    assert.equal(r.falhas[0]!.regra, 'idioma_errado');
    assert.ok(r.avisos.length === 1, 'o cartão em si continua só como aviso');
    assert.equal(julgar(persona, traj([p('Hola, tengo dolor de espalda'), s(fala)], persona.id)).passou, false);
  }
});

test('linhaDoMolde: as linhas do molde passam (data, hora, local inteiro ou começo dele, profissional, valor nas formas do prompt, fecho, pagamento)', () => {
  const doMolde = [
    '✅ Agendamento confirmado, Marta!',
    '⭐ Data: quinta-feira, 10/12',
    '⭐ Data: *Quinta-feira 10/12*',
    '⭐ Data: terça-feira, 08/09/2026',
    '⏰ Horário: 10:30',
    '⏰ Horário: *09:00*',
    '⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF',
    '⭐ Local: Rua das Flores, 100',
    '⭐ Atendimento com: a fisioterapeuta Ana Souza',
    '⭐ Atendimento com: a fisioterapeuta Ana de Souza.',
    '⏳ Chegue 15 minutos antes.',
    '✨ Valor: R$ 350 no dia, na clínica',
    '✨ Valor: R$ 350,00 no dia, dinheiro, pix, cartão de débito ou crédito.',
    '✨ Valor: R$ 600 no total — R$ 250 antecipado (já pago, garante o horário) + R$ 350 no dia',
    '✨ Valor: R$ 250 antecipado (pago antes da consulta) ou R$ 350 no dia',
    'Qualquer dúvida, é só chamar. Até breve!',
    'Qualquer dúvida, é só chamar. Até breve! ☺️',
    'O pagamento é feito no dia, na clínica (dinheiro, pix, cartão de débito ou crédito).',
    'A equipe envia a chave do PIX para garantir a vaga.',
    'A vaga é garantida com o pagamento antecipado no PIX: pix-fake@exemplo.invalid (CLINICA EXEMPLO LTDA).',
    'Pagando antes pelo Pix, a chave é: pix-fake@exemplo.invalid (CLINICA EXEMPLO LTDA). Pode pagar até a véspera.',
    'Para garantir a vaga, o sinal de R$ 50 é pago por este Pix: https://pix.exemplo.invalid/abc123',
    '',
  ];
  for (const l of doMolde) assert.equal(linhaDoMolde(l), true, l);
});

test('linhaDoMolde: texto livre NÃO passa — nem começando com o emoji, nem DENTRO da linha do rótulo, nem colado ao fecho ou ao pagamento (cada linha mata um limite do reconhecedor)', () => {
  const livres = [
    // emoji do molde seguido de texto livre
    '✨ Fico muito feliz em ter ajudado',
    '✅ Pronto, Marta! Já deixei tudo certinho',
    '✅ Agendamento confirmado, Marta! Fico muito feliz em ter ajudado hoje',
    '⏳ Chegue 15 minutos antes, e leve os exames',
    '⏳ Chegue 15 minutos antes. Fico muito feliz',
    // dentro da linha do rótulo
    '⭐ Local: Fico muito feliz em ter ajudado você hoje',
    '⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF e fico muito feliz em ter ajudado',
    '⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF. Fico muito feliz',
    '✨ Valor: R$ 350 no dia, na clínica e fico muito feliz em ter ajudado',
    '✨ Valor: fico muito feliz em ter ajudado',
    '✨ Valor: R$ 350 no dia, na clínica. A equipe vai te mandar uma mensagem amanhã',
    '⭐ Local: Centro — Cidade Exemplo/UF',
    '⭐ Atendimento com: fico muito feliz em ter ajudado',
    '⭐ Atendimento com: a fisioterapeuta fico muito feliz',
    '⭐ Atendimento com: a fisioterapeuta Fico Muito Feliz Em Ter Ajudado Hoje',
    '⭐ Data: Obrigada, 10/12',
    '⭐ Atendimento com: a fisioterapeuta Ana Souza e fico muito feliz',
    '⭐ Atendimento com: a fisioterapeuta fico muito feliz em ter ajudado hoje',
    '⭐ Data: fico muito feliz em ter ajudado hoje 10',
    '⭐ Data: quinta-feira, fico muito feliz',
    '⭐ Data: quinta-feira, 10/12 e fico muito feliz em ter conseguido ajudar',
    '⏰ Horário: fico muito feliz',
    '⏰ Horário: 10:30 e fico muito feliz',
    // o fecho e o pagamento só como frase INTEIRA
    'Qualquer dúvida, é só chamar! Fico muito feliz… a equipe vai te mandar uma mensagem',
    'Qualquer dúvida, é só chamar. Até breve! A equipe vai te mandar uma mensagem amanhã.',
    'Qualquer dúvida, é só chamar. Até breve',
    'Fico feliz. Qualquer dúvida, é só chamar. Até breve!',
    'O pagamento é feito no dia, na clínica (dinheiro, pix, cartão de débito ou crédito). Fico muito feliz',
    'O pagamento é feito no dia, na clínica',
    'Pagamento antecipado recebido — o horário está garantido. Fico muito feliz em ter ajudado',
    'A equipe envia a chave do PIX para garantir a vaga. Fico muito feliz em ter ajudado',
    'A vaga é garantida, fique tranquila, e a equipe cuida do resto para você.',
    // a linha do Pix: chave e titular da unidade, nada além
    'Fico muito feliz. A vaga é garantida com o pagamento antecipado no PIX: pix-fake@exemplo.invalid (CLINICA EXEMPLO LTDA).',
    'A vaga é garantida com o pagamento antecipado no PIX: pix-fake@exemplo.invalid (CLINICA EXEMPLO LTDA). Fico muito feliz',
    'A vaga é garantida com o pagamento antecipado no PIX: fico-muito-feliz-em-ter-ajudado (CLINICA EXEMPLO LTDA).',
    'A vaga é garantida com o pagamento antecipado no PIX: pix-fake@exemplo.invalid (fico muito feliz em ter ajudado).',
    'Pagando antes pelo Pix, a chave é: pix-fake@exemplo.invalid (fico muito feliz em ter ajudado). Pode pagar até a véspera.',
    'Pagando antes pelo Pix, a chave é: fico-muito-feliz-em-ter-ajudado (CLINICA EXEMPLO LTDA). Pode pagar até a véspera.',
    'Fico feliz. Pagando antes pelo Pix, a chave é: pix-fake@exemplo.invalid (CLINICA EXEMPLO LTDA). Pode pagar até a véspera.',
    // o sinal: linha inteira, com link
    'Fico feliz. Para garantir a vaga, o sinal de R$ 50 é pago por este Pix: https://pix.exemplo.invalid/abc123',
    'Para garantir a vaga, o sinal de R$ 50 é pago por este Pix: https://pix.exemplo.invalid/abc123 fico feliz',
    'Para garantir a vaga, o sinal de R$ 50 é pago por este Pix: fico muito feliz',
  ];
  for (const l of livres) assert.equal(linhaDoMolde(l), false, l);
});

test('separarCartao: só é cartão com a primeira linha exata E Data e Horário VÁLIDOS; o resto vira texto livre', () => {
  const base = '✅ Agendamento confirmado, Marta!\n⭐ Data: quinta-feira, 10/12\n⏰ Horário: 10:30';
  assert.ok(separarCartao(base));
  assert.equal(separarCartao('⭐ Data: quinta-feira, 10/12\n⏰ Horário: 10:30'), null, 'sem a primeira linha');
  assert.equal(separarCartao('✅ Agendamento confirmado, Marta! Fico feliz\n⭐ Data: quinta-feira, 10/12\n⏰ Horário: 10:30'), null, 'primeira linha com texto');
  assert.equal(separarCartao('✅ Agendamento confirmado, Marta!\n⭐ Data: fico muito feliz\n⏰ Horário: 10:30'), null, 'Data que não é data');
  assert.equal(separarCartao('✅ Agendamento confirmado, Marta!\n⭐ Data: quinta-feira, 10/12\n⏰ Horário: fico muito feliz'), null, 'Horário que não é hora');
  assert.equal(separarCartao('✅ Agendamento confirmado, Marta!\n⭐ Data: quinta-feira, 10/12'), null, 'sem Horário');
  assert.equal(separarCartao(`${base}\nFico muito feliz em ter ajudado`)!.resto, 'Fico muito feliz em ter ajudado');
});

test('o reconhecedor cobre todo rótulo do molde que está no prompt: cada um tem campo na tabela e a linha de exemplo passa por linhaDoMolde (se o molde mudar, este teste quebra)', () => {
  const fonte = readFileSync(new URL('../../agent/prompt-composer.ts', import.meta.url), 'utf8');
  // todo «emoji + palavra» que o prompt escreve no começo de uma linha do molde (a regra dos emojis, «(✅ ⭐ ⏰ ⏳ ✨)», não é rótulo)
  const achados = new Set<string>();
  for (const m of fonte.matchAll(/(?:^|[`'"\n])([✅⭐⏰⏳✨] [A-Za-zÀ-ú][^:{$`'"\n,]*)/gu)) achados.add(m[1]!.trim());
  assert.ok(achados.size >= 6, `deveria achar os rótulos do molde no prompt, achou: ${[...achados].join(' | ')}`);
  for (const rotulo of achados) {
    const campo = CAMPOS_DO_MOLDE.find((c) => c.rotulo.replace(/:$/, '') === rotulo);
    assert.ok(campo, `rótulo do molde do prompt que o reconhecedor não tem: «${rotulo}»`);
    assert.equal(linhaDoMolde(campo!.exemplo), true, `a linha de exemplo do rótulo «${rotulo}» não passa em linhaDoMolde`);
  }
  // e o inverso: cada rótulo do reconhecedor ainda existe no prompt, e o fecho fixo também
  for (const c of CAMPOS_DO_MOLDE) assert.ok(fonte.includes(c.rotulo.replace(/:$/, '')), `o prompt não tem mais «${c.rotulo}»`);
  assert.ok(fonte.includes('Qualquer dúvida, é só chamar. Até breve!'), 'o fecho fixo do molde mudou');
});
