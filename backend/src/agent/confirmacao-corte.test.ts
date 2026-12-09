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
import { abrirTarefaParaEquipe } from './confirmacao-so-com-crm.js';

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

test('TAREFA da equipe (confirmacao_sem_marcar): só CONFERIR — a IA segue ligada e marca sozinha, então a equipe NÃO marca na hora (consulta em dobro)', async () => {
  const tarefas: Array<Record<string, unknown>> = [];
  const kommo = { getLead: async () => ({ name: 'Maria', responsible_user_id: 7 }), createTask: async (a: Record<string, unknown>) => (tarefas.push(a), { id: 9 }) };
  const dedupe = { avisoRecente: async () => false, marcarAviso: async () => undefined };
  const r = await abrirTarefaParaEquipe({
    slug: 'doutor-hernia-salto', unitId: 'u', leadId: 1, kommo: kommo as never, recorder: { step: async () => undefined } as never,
    motivo: 'confirmacao_sem_marcar', dedupe: dedupe as never, agora: () => 1_000_000_000_000,
  });
  assert.equal(r, 'criada');
  const texto = String(tarefas[0].text);
  assert.equal(tarefas[0].completeAt, 1_000_000_000 + 3600, 'o «em 1 h» do texto é o prazo da tarefa');
  assert.match(texto, /^CONFERIR MARCAÇÃO · doutor-hernia-salto · Maria/);
  assert.match(texto, /NÃO marque agora/);
  assert.match(texto, /se a IA já marcou, nada a fazer/);
  assert.match(texto, /se em 1 h não houver consulta marcada, marque/);
  assert.match(texto, /segue ligada e marca sozinha/);
  assert.doesNotMatch(texto, /marcar na franquia e confirmar a ele em até 1 h/, 'o texto antigo mandava marcar direto');
});

test('PREÇOS (sênior #660): as 4 frases que davam valor ERRADO agora dão vazio ou o certo — nunca o preço de outra forma', async () => {
  const { precosDaFonte, valorDaConfirmacao } = await import('./precos-da-confirmacao.js');
  const v = (t: string) => ({ clinica: valorDaConfirmacao(t, 'na_clinica', undefined), pix: valorDaConfirmacao(t, 'pix_antecipado', undefined) });
  // «R$ 200, pagando antecipado via Pix, ou R$ 250»: o Pix é 200; o 250 não tem rótulo → vazio (antes: Pix saía 250)
  assert.deepEqual(v('Avaliação: R$ 200, pagando antecipado via Pix, ou R$ 250.'), { clinica: null, pix: 200 });
  // «R$ 250, pagando no dia, ou R$ 200 no Pix»: a clínica é 250; o 200 não tem rótulo → vazio (antes: clínica saía 200)
  assert.deepEqual(v('Avaliação: R$ 250, pagando no dia, ou R$ 200 no Pix.'), { clinica: 250, pix: null });
  // o produto da frase passa para o valor seguinte (antes: Pix saía 120, preço da sessão)
  assert.deepEqual(v('Sessão de fisioterapia: R$ 150 no dia, R$ 120 antecipado.'), { clinica: null, pix: null });
  assert.deepEqual(v('Sessão: R$ 150 no dia, R$ 120 antecipado.'), { clinica: null, pix: null });
  // «antecipar» também é negado (antes: Pix saía 250)
  assert.deepEqual(v('Avaliação R$ 250, sem precisar antecipar.'), { clinica: null, pix: null });
  // o que precisa seguir certo
  // sem vírgula: o rótulo colado a cada valor decide («e», «ou», «/»)
  assert.deepEqual(v('Pix antecipado R$ 200 e no dia R$ 250.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('No dia R$ 250 e antecipado R$ 200.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('No dia R$ 250 ou antecipado R$ 200.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('R$ 250 no dia / R$ 200 antecipado.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('R$ 250 no dia e R$ 200 antecipado.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Antecipado R$ 200, no dia R$ 250.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Avaliação R$ 250, pagando no dia, ou R$ 200 se antecipar.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('R$ 250 no dia, R$ 200 antecipado.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Consulta com exame físico R$ 250,00 pagando no dia.'), { clinica: 250, pix: null });
  assert.deepEqual(v('R$ 250,00 no dia (já inclui a 1ª sessão).'), { clinica: 250, pix: null });
  // os valores de produção
  const { PRECOS_SALTO, PRECOS_TATUI } = await import('./fixtures/precos-salto-tatui.js');
  const salto = precosDaFonte(PRECOS_SALTO);
  assert.deepEqual([salto.noDia, salto.antecipado, salto.conveniado], [250, 200, 150]);
  const tatui = precosDaFonte(PRECOS_TATUI);
  assert.deepEqual([tatui.noDia, tatui.antecipado, tatui.conveniado], [250, 200, null]);
});

test('NITS: «Rua 7 de Setembro» numa promessa comum não é a data 7/9; «Pronto ✅» como 1ª linha do molde é reconhecido', () => {
  assert.deepEqual([...datasCitadas('Sua consulta está confirmada para terça às 15h, na Rua 7 de Setembro, 100.')], []);
  assert.deepEqual([...datasCitadas('Av. 15 de Novembro, 10 — 17 de novembro às 15h')], ['17/11']);
  const promessa = 'Sua consulta está confirmada para terça às 15h, na Rua 7 de Setembro, 100.';
  assert.equal(reservaSemMarcar(promessa, { marcouAgora: false, consultasValidas: ['Consulta: 17/11/2026 às 15:00'] }), null, 'é a consulta que existe');
  assert.equal(detectarPromessa('Pronto ✅\nAvaliação: *17 de novembro às 15h*\nValor: 250$')?.forma, 'confirmacao-padronizada');
  assert.ok(reservaSemMarcar('Pronto ✅\nTe espero lá!', { marcouAgora: false, primeiraLinhaDoModelo: 'Pronto ✅' }), '1ª linha «Pronto ✅» do molde da unidade');
  assert.ok(reservaSemMarcar('Feito ✅\nTe espero lá!', { marcouAgora: false, primeiraLinhaDoModelo: 'Feito ✅' }), '1ª linha curta mas com o símbolo de confirmado');
  assert.equal(reservaSemMarcar('Ok!\nTe espero lá!', { marcouAgora: false, primeiraLinhaDoModelo: 'Ok!' }), null);
  assert.ok(reservaSemMarcar('Pronto ✔️\nTe espero lá!', { marcouAgora: false, primeiraLinhaDoModelo: 'Pronto ✅' }), 'com outro símbolo');
});

test('CAMINHO REAL (valorDaMarcacao, com a reserva do leitor antigo): as frases do sênior não voltam com valor de outra forma', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const v = (t: string) => {
    const u = { sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true } as never;
    return { clinica: valorDaMarcacao(u, 'na_clinica', undefined), pix: valorDaMarcacao(u, 'pix_antecipado', undefined) };
  };
  assert.deepEqual(v('Sessão de fisioterapia: R$ 150 no dia, R$ 120 antecipado.'), { clinica: null, pix: null }, 'antes a reserva devolvia 150 e 120 (preço da sessão)');
  assert.deepEqual(v('Avaliação: R$ 200, pagando antecipado via Pix, ou R$ 250.'), { clinica: null, pix: 200 });
  assert.deepEqual(v('Avaliação R$ 250, sem precisar antecipar.'), { clinica: null, pix: null });
});

test('PREÇOS (sênior #677): o produto que vem DEPOIS do valor também o tira da avaliação; «Consulta: R$ 250,00» volta a dar 250 — sem valor de outra forma', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const { precosDaFonte, valorDaConfirmacao } = await import('./precos-da-confirmacao.js');
  const reserva = { noDia: 250, antecipado: null };
  const v = (t: string) => ({
    clinica: valorDaConfirmacao(t, 'na_clinica', undefined, reserva),
    pix: valorDaConfirmacao(t, 'pix_antecipado', undefined, reserva),
  });
  assert.deepEqual(v('Avaliação: R$ 250 no dia. R$ 1.200 o pacote de 10 sessões, pagando antecipado.'), { clinica: 250, pix: null }, 'antes: Pix = 1.200 (preço do pacote)');
  assert.deepEqual(v('Avaliação R$ 250 no dia, R$ 200 antecipado. R$ 80 cada sessão avulsa no dia.'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Pacote de sessões R$ 1.200, consulta R$ 250 no dia, R$ 200 antecipado'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Consulta: R$ 250,00'), { clinica: 250, pix: null }, 'antes: vazio, porque o leitor novo via o valor e o antigo nem entrava');
  // o produto do valor seguinte continua valendo para ele, e a avaliação com «(já inclui a 1ª sessão)» segue sendo a avaliação
  assert.deepEqual(v('R$ 1.200 o pacote de 10 sessões, R$ 200 antecipado'), { clinica: null, pix: null });
  assert.deepEqual(v('R$ 250,00 no dia (já inclui a 1ª sessão), R$ 200 antecipado'), { clinica: 250, pix: 200 });
  // «Consulta: R$ N» só vale quando é o ÚNICO valor da frase, sem forma de pagamento nem outro preço lido
  assert.deepEqual(v('Consulta: R$ 200,00 no Pix'), { clinica: null, pix: null });
  assert.deepEqual(v('Consulta: R$ 250,00. Sessão: R$ 150 no dia'), { clinica: null, pix: null });
  assert.deepEqual(v('Avaliação R$ 250, sem precisar antecipar'), { clinica: null, pix: null });
  // outro produto citado DEPOIS da forma de pagamento, ou só como complemento, não tira o preço da avaliação (review do /code-review)
  assert.deepEqual(v('Consulta R$ 250 no dia - inclui sessão de fisio'), { clinica: 250, pix: null });
  assert.deepEqual(v('Consulta: R$ 250 no dia e o retorno em até 30 dias é gratuito'), { clinica: 250, pix: null });
  assert.deepEqual(v('Consulta R$ 250 no dia: o retorno é gratuito'), { clinica: 250, pix: null });
  // duas fichas sem forma e sem acordo: desconhecido, a reserva não chuta
  assert.deepEqual(v('Consulta: R$ 250,00\nConsulta: R$ 300,00'), { clinica: null, pix: null });
  // preço de outro serviço, ou consulta com qualificativo depois de um pacote, não é o da consulta
  assert.deepEqual(v('Valor da cirurgia: R$ 15.000'), { clinica: null, pix: null });
  assert.deepEqual(v('Pacote de sessões R$ 1.200, consulta de acompanhamento R$ 300 no dia'), { clinica: null, pix: null });
  // caminho real, com o leitor antigo
  const u = (t: string) => ({ sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true }) as never;
  assert.equal(valorDaMarcacao(u('Consulta: R$ 250,00'), 'na_clinica', undefined), 250);
  assert.equal(valorDaMarcacao(u('Consulta: R$ 250,00'), 'pix_antecipado', undefined), null);
  assert.equal(valorDaMarcacao(u('Avaliação: R$ 250 no dia. R$ 1.200 o pacote de 10 sessões, pagando antecipado.'), 'pix_antecipado', undefined), null);
  // produção
  const { PRECOS_SALTO, PRECOS_TATUI } = await import('./fixtures/precos-salto-tatui.js');
  assert.deepEqual([precosDaFonte(PRECOS_SALTO).noDia, precosDaFonte(PRECOS_SALTO).antecipado, precosDaFonte(PRECOS_SALTO).conveniado], [250, 200, 150]);
  assert.deepEqual([precosDaFonte(PRECOS_TATUI).noDia, precosDaFonte(PRECOS_TATUI).antecipado, precosDaFonte(PRECOS_TATUI).conveniado], [250, 200, null]);
});

test('PREÇOS (sênior #688): rótulo colado ao valor; produto depois de «(», «-», «:» e vencendo «avaliação»; forma de pagamento antes do produto não libera o valor', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const { valorDaConfirmacao } = await import('./precos-da-confirmacao.js');
  const u = (t: string) => ({ sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true }) as never;
  const v = (t: string) => ({ clinica: valorDaMarcacao(u(t), 'na_clinica', undefined), pix: valorDaMarcacao(u(t), 'pix_antecipado', undefined) });
  // 1) «Consulta:» só vale colado ao valor: o R$ 800 da infiltração não vira o preço da clínica
  assert.deepEqual(v('Infiltração (feita após a consulta): R$ 800'), { clinica: null, pix: null }, 'no #688 saía 800');
  // 2) produto depois de «(», «-», «:» e mais forte que a palavra «avaliação» adiante
  assert.deepEqual(v('R$ 1.200 (pacote de 10 sessões), pagando antecipado'), { clinica: null, pix: null }, 'no #688 o Pix saía 1.200');
  assert.deepEqual(v('R$ 1.200 o pacote de 10 sessões indicado na avaliação, pagando antecipado'), { clinica: null, pix: null }, 'no #688 o Pix saía 1.200');
  assert.deepEqual(v('R$ 1.200 - pacote de 10 sessões, pagando antecipado'), { clinica: null, pix: null });
  // 3) forma de pagamento ANTES do produto («na clínica pelo retorno»): o valor é do retorno/exame, não da avaliação
  assert.deepEqual(v('Avaliação: R$ 250. R$ 150 na clínica pelo retorno.'), { clinica: null, pix: null }, 'no #677 saía 150');
  assert.deepEqual(v('Consulta: R$ 250. R$ 150 na clínica pelo retorno.'), { clinica: null, pix: null });
  assert.deepEqual(v('Avaliação: R$ 250. R$ 90 no dia pelo exame.'), { clinica: null, pix: null }, 'no #677 saía 90');
  // o que continua certo: complemento depois do valor não tira o preço da avaliação
  assert.deepEqual(v('R$ 250,00 no dia (já inclui a 1ª sessão).'), { clinica: 250, pix: null });
  assert.deepEqual(v('Consulta R$ 250 no dia - inclui sessão'), { clinica: 250, pix: null });
  assert.deepEqual(v('R$ 1.200 o pacote de 10 sessões, R$ 250 a consulta no dia'), { clinica: 250, pix: null });
  // a reserva do leitor antigo só vale se concordar com o «Consulta: R$ N» lido
  assert.equal(valorDaConfirmacao('Consulta: R$ 250,00', 'na_clinica', undefined, { noDia: 150, antecipado: null }), null);
  assert.equal(valorDaConfirmacao('Consulta: R$ 250,00', 'na_clinica', undefined, { noDia: 250, antecipado: null }), 250);
});

test('PREÇOS (review do #688): complemento depois de «Consulta: R$ N» não tira o preço; forma de pagamento no cartão não é «sem forma»', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const u = (t: string) => ({ sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true }) as never;
  assert.equal(valorDaMarcacao(u('Consulta: R$ 250 (retorno incluso)'), 'na_clinica', undefined), 250);
  assert.equal(valorDaMarcacao(u('Consulta: R$ 250,00 – retorno grátis'), 'na_clinica', undefined), 250);
  assert.equal(valorDaMarcacao(u('Consulta: R$ 250,00 em 3x no crédito'), 'na_clinica', undefined), null);
});

test('PREÇOS (sênior #688, 2ª rodada): produto no próprio rótulo não é limpo por «consulta inclusa/à parte» depois do valor; o rótulo «Consulta:» não libera «– pacote…»', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const u = (t: string) => ({ sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true }) as never;
  const v = (t: string) => ({ clinica: valorDaMarcacao(u(t), 'na_clinica', undefined), pix: valorDaMarcacao(u(t), 'pix_antecipado', undefined) });
  const vazio = { clinica: null, pix: null };
  assert.deepEqual(v('Pacote de 10 sessões R$ 1.200 consulta inclusa, pagando antecipado'), vazio, 'no #688 o Pix saía 1.200');
  assert.deepEqual(v('Sessão avulsa R$ 150 consulta à parte, no dia'), vazio, 'no #688 a clínica saía 150');
  assert.deepEqual(v('Consulta: R$ 1.200 – pacote de 10 sessões'), vazio, 'no #688 a clínica saía 1.200');
  assert.deepEqual(v('Consulta: R$ 1.200 (pacote de 10 sessões), pagando antecipado'), vazio);
  assert.deepEqual(v('Valor: R$ 1.200 (pacote de 10 sessões), pagando antecipado'), vazio);
  // «mais a 1ª sessão» / «+ 1 sessão» é complemento da avaliação, não o produto do valor
  assert.deepEqual(v('Avaliação R$ 250 no dia mais a 1ª sessão, ou R$ 200 antecipado'), { clinica: 250, pix: 200 }, 'no #688 saía vazio');
  assert.deepEqual(v('Avaliação: R$ 250 no dia + 1 sessão de ondas de choque'), { clinica: 250, pix: null });
  // o que já valia segue valendo
  assert.deepEqual(v('Consulta: R$ 250 (retorno incluso)'), { clinica: 250, pix: null });
  assert.deepEqual(v('Consulta: R$ 250 (retorno em 30 dias)'), vazio, '«Consulta:» pura pode ser o retorno: vazio, como no ar');
  assert.deepEqual(v('Avaliação: R$ 250. R$ 150 na clínica pelo retorno.'), vazio);
});

test('PREÇOS (sênior #688, 3ª rodada): com rótulo «Avaliação»/«Primeira consulta», produto citado mais adiante não apaga o preço (as 6 frases que o #677 já lia certo)', async () => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const u = (t: string) => ({ sourceProdutos: t, systemPrompt: '', acceptsAdvancePayment: true }) as never;
  const v = (t: string) => ({ clinica: valorDaMarcacao(u(t), 'na_clinica', undefined), pix: valorDaMarcacao(u(t), 'pix_antecipado', undefined) });
  assert.deepEqual(v('Avaliação R$ 250 no dia do exame'), { clinica: 250, pix: null });
  assert.deepEqual(v('Avaliação: R$ 250 pago no dia da primeira sessão'), { clinica: 250, pix: null });
  assert.deepEqual(v('Avaliação R$ 200 pagando antes da sessão'), { clinica: null, pix: 200 });
  assert.deepEqual(v('Avaliação R$ 250 no dia, R$ 200 antecipado via Pix para quem fechar o pacote'), { clinica: 250, pix: 200 });
  assert.deepEqual(v('Avaliação no dia R$ 250 (retorno em até 30 dias)'), { clinica: 250, pix: null });
  assert.deepEqual(v('Primeira consulta: R$ 250 (sessão de 1 hora) no dia'), { clinica: 250, pix: null });
  // o produto colado ao valor ou depois de «pelo/pela/por» continua tirando o valor
  const vazio = { clinica: null, pix: null };
  assert.deepEqual(v('Avaliação: R$ 250. R$ 150 na clínica pelo retorno.'), vazio);
  assert.deepEqual(v('Avaliação R$ 250 no dia, R$ 200 antecipado pelo pacote'), { clinica: 250, pix: null });
  assert.deepEqual(v('Avaliação R$ 250 no dia, R$ 1.200 o pacote de 10 sessões antecipado'), { clinica: 250, pix: null });
  // rótulo que não é só «consulta/avaliação» não herda a regra frouxa (review): a infiltração não vira o preço da clínica
  assert.deepEqual(v('Infiltração (feita após a consulta) R$ 800 no dia da sessão'), vazio);
  assert.deepEqual(v('Infiltração após a consulta R$ 800 no dia da sessão'), vazio);
  assert.deepEqual(v('Avaliação R$ 250 no dia, infiltração R$ 800 no dia da sessão'), { clinica: 250, pix: null });
  assert.deepEqual(v('Consulta R$ 250 no dia, infiltração R$ 800 no dia da primeira sessão'), { clinica: 250, pix: null });
});
