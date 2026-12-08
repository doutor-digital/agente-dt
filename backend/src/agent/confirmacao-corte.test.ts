/**
 * O caminho do CORTE da trava «prometeu sem marcar» (graph.ts) com a confirmação padronizada — a decisão é EXECUTADA (função pura); só a ligação dela ao grafo é conferida no código-fonte (último teste).
 * Medido pelo sênior no #647: o corte tirava só a 1ª linha («Agendado ✔») e o resto do bloco FALSO ia ao paciente; depois disso nenhuma trava o pegava.
 * Corte é a saída de 104 das 251 correções em 90 dias (41%).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cortarPromessa, datasCitadas, decidirSaidaDaPromessa, PERGUNTA_NEUTRA, reservaSemMarcar } from './reserva-sem-marcar.js';
import { afirmaConfirmacao } from './confirmacao-so-com-crm.js';
import { validarResposta } from './validar-resposta.js';
import { detectarPromessa } from '../lib/prometeu-sem-marcar.js';
import { detectarVazamento } from '../services/vazamento.js';
import { aplicarConfirmacaoNaSaida } from './confirmacao-padrao.js';

const BLOCO = 'Agendado ✔\nAvaliação: *17 de novembro às 15h*\nValor: 250$\nEndereço: Rua Capitão Lisboa, 475 - Centro - Tatuí\n\nEnviaremos uma mensagem de confirmação do seu horário, obrigada!';
const LINHA = 'Agendado ✔';

/** O que o grafo faz: a promessa detectada, a refeita (sem ferramenta) e a decisão. */
function decidir(textoFinal: string, textoRefeito: string, consultasValidas: string[] = [], linha: string | null = LINHA) {
  const promessa = reservaSemMarcar(textoFinal, { marcouAgora: false, consultasValidas, primeiraLinhaDoModelo: linha });
  assert.ok(promessa, 'a promessa foi detectada');
  const semPromessa = (t: string) => !reservaSemMarcar(t, { marcouAgora: false, consultasValidas, primeiraLinhaDoModelo: linha });
  return { promessa, decisao: decidirSaidaDaPromessa({ textoFinal, promessa, textoRefeito, desmarcada: false, semPromessa, vazou: (t) => !!detectarVazamento(t) }) };
}

test('CORTE: a refeita falhou → a confirmação padronizada NÃO é cortada (nunca sobra o bloco falso); sai a pergunta neutra', () => {
  for (const texto of [BLOCO, `Perfeito, Maria!\n${BLOCO}`]) {
    const { promessa, decisao } = decidir(texto, '');
    assert.equal(promessa.forma, 'confirmacao-padronizada');
    assert.equal(decisao.saida, 'neutra', 'o corte da 1ª linha deixaria «Avaliação… Valor… Endereço…» indo ao paciente');
    assert.equal(decisao.texto, null);
    assert.equal(cortarPromessa(texto, promessa), null);
  }
  // refeita que repete o bloco, ou o bloco sem a 1ª linha, também não serve
  assert.equal(decidir(BLOCO, BLOCO).decisao.saida, 'neutra');
  assert.equal(decidir(BLOCO, BLOCO.replace('Agendado ✔\n', '')).decisao.saida, 'neutra', 'a linha «Avaliação: dia às hora» sozinha também é a promessa');
  // refeita limpa serve
  const boa = decidir(BLOCO, 'Pra eu marcar certinho, me confirma o dia e o horário que você prefere? 😊');
  assert.equal(boa.decisao.saida, 'refeita');
});

test('o que a versão antiga fazia (reprodução do sênior): o corte da 1ª linha deixava o bloco falso passar por TODAS as travas', () => {
  // semOTrecho cortava só «Agendado ✔»; o resto não era mais promessa para nenhuma trava
  const resto = BLOCO.replace('Agendado ✔\n', '');
  assert.ok(detectarPromessa(resto), 'agora o resto do bloco TAMBÉM é promessa (linha «Avaliação: dia às hora»)');
  assert.ok(reservaSemMarcar(resto, { marcouAgora: false, consultasValidas: [] }));
  const achados = validarResposta({ texto: resto, fatos: null, resultadosDeFerramentas: [], falasDeFora: ['quero marcar'], prompt: '', unidade: { clinicAddress: 'Rua Capitão Lisboa, 475 - Centro - Tatuí' } });
  assert.ok(achados.some((a) => a.motivo === 'marcacao-sem-crm' && a.barra), 'a validação antes de enviar também acusa');
});

test('outras promessas (sem ser a padronizada) seguem cortáveis como sempre', () => {
  const t = 'Perfeito! Vou deixar reservado pra você. Só confirmando: você consegue vir no período da manhã mesmo?';
  const promessa = reservaSemMarcar(t, { marcouAgora: false, consultasValidas: [] });
  assert.ok(promessa && promessa.forma !== 'confirmacao-padronizada');
  const semPromessa = (x: string) => !reservaSemMarcar(x, { marcouAgora: false, consultasValidas: [] });
  const d = decidirSaidaDaPromessa({ textoFinal: t, promessa, textoRefeito: '', desmarcada: false, semPromessa, vazou: () => false });
  assert.equal(d.saida, 'cortada');
  assert.match(String(d.texto), /Só confirmando/);
  assert.ok(PERGUNTA_NEUTRA.length > 10);
});

test('DATA POR EXTENSO: «17 de novembro» é 17/11 — consulta 17/11 às 15h, o modelo escreve «Agendado ✔ … 18 de novembro às 15h» sem a ferramenta → barra', () => {
  assert.deepEqual([...datasCitadas('Avaliação: *17 de novembro às 15h*')], ['17/11']);
  assert.deepEqual([...datasCitadas('1 de março e 5 de DEZEMBRO')].sort(), ['1/3', '5/12']);
  const consulta = ['2026-11-17T15:00'];
  const muda = BLOCO.replace('17 de novembro', '18 de novembro');
  assert.ok(reservaSemMarcar(muda, { marcouAgora: false, consultasValidas: consulta }), 'outro dia, mesma hora: antes só a hora era comparada e passava');
  assert.equal(reservaSemMarcar(BLOCO, { marcouAgora: false, consultasValidas: consulta }), null, 'a consulta que existe é esta mesma');
  assert.equal(reservaSemMarcar(BLOCO, { marcouAgora: false, consultasValidas: ['Consulta em 17/11/2026 às 15:00'] }), null, 'bloco do prompt em dd/mm');
  assert.ok(reservaSemMarcar(muda, { marcouAgora: false, consultasValidas: ['Consulta em 17/11/2026 às 15:00'] }));
  // as 3 travas: validarResposta com a consulta no prompt
  const achados = validarResposta({
    texto: muda, fatos: null, resultadosDeFerramentas: [], falasDeFora: ['muda pra quinta, mesmo horário'],
    prompt: '<consulta_do_paciente>Consulta em 17/11/2026 às 15:00</consulta_do_paciente>', unidade: { clinicAddress: 'Rua Capitão Lisboa, 475 - Centro - Tatuí' },
  });
  assert.ok(achados.some((a) => a.motivo === 'marcacao-sem-crm'));
  assert.ok(detectarPromessa(muda), 'e o worker/régua veem a promessa');
});

test('NITS: molde com 1ª linha genérica («Olá!») não vira promessa; «Agendado ✅» vale como «Agendado ✔»; o quando é só a linha do dia', () => {
  assert.equal(reservaSemMarcar('Olá!\nPode me dizer o melhor horário?', { marcouAgora: false, primeiraLinhaDoModelo: 'Olá!' }), null);
  assert.ok(detectarPromessa(BLOCO.replace('✔', '✅')));
  assert.equal(detectarPromessa(BLOCO)?.quando, 'Avaliação: 17 de novembro às 15h');
});

test('TURNO URGENTE: «Agendado ✅» (símbolo trocado pelo modelo) não sobra no texto', () => {
  const m = BLOCO;
  const aviso = 'Procure um pronto-socorro agora.';
  const a = aplicarConfirmacaoNaSaida(`${aviso}\nAgendado ✅\nAvaliação: 17/11 às 15h\nValor: 200$`, m, true);
  assert.equal(a.texto, `${aviso}\n\n${m}`);
  assert.equal(a.texto.split('Agendado').length - 1, 1);
});

test('o corte acontece também quando a refeita é nula e o texto vem de unidade SEM molde (só «Agendado ✔» padrão)', () => {
  const { decisao } = decidir(BLOCO, '', [], null);
  assert.equal(decisao.saida, 'neutra');
  assert.equal(afirmaConfirmacao(PERGUNTA_NEUTRA, { estrito: true }), null, 'a pergunta neutra não promete nada');
});

test('ligação no código: o grafo usa a decisão pura e avisa a equipe quando a confirmação padronizada cai na pergunta neutra', async () => {
  const { readFileSync } = await import('node:fs');
  const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(graph, /const decisao = decidirSaidaDaPromessa\(\{ textoFinal, promessa, textoRefeito, desmarcada, semPromessa,/);
  assert.match(graph, /promessa\.forma === 'confirmacao-padronizada' && saida === 'neutra'[\s\S]{0,300}motivo: 'confirmacao_sem_marcar'/);
  assert.doesNotMatch(graph, /semOTrecho\(textoFinal, promessa\.trecho\)/, 'o corte direto saiu do grafo');
});

test('review: molde distintivo que começa com «Perfeito!»; «Avaliação:» solta (lembrete) não é confirmação; «Rua 7 de Setembro» não é data; «Agendado ✅ … PS» não some', () => {
  assert.ok(reservaSemMarcar('Perfeito! Sua avaliação está agendada ✔', { marcouAgora: false, primeiraLinhaDoModelo: 'Perfeito! Sua avaliação está agendada ✔' }));
  assert.equal(reservaSemMarcar('Perfeito!', { marcouAgora: false, primeiraLinhaDoModelo: 'Perfeito!' }), null, 'a saudação sozinha como 1ª linha não conta');
  assert.equal(detectarPromessa('Lembrete:\nAvaliação: 17 de novembro às 15h'), null, 'sem o resto do bloco');
  const semData = 'Agendado ✔\nEndereço: Rua 7 de Setembro, 100';
  assert.equal(reservaSemMarcar(semData, { marcouAgora: false, consultasValidas: ['2026-11-17T15:00'] }), null, 'o endereço não vira data citada');
  const aviso = aplicarConfirmacaoNaSaida('Agendado ✅ para amanhã, mas procure um pronto-socorro se piorar', BLOCO, true);
  assert.match(aviso.texto, /procure um pronto-socorro se piorar/);
});
