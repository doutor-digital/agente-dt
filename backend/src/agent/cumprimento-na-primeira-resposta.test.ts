/**
 * «A 1ª resposta da Sofia SEMPRE abre com Bom dia / Boa tarde / Boa noite» (João, 17/12/2026: «Pode corrigir em todas»).
 *
 * Medido na bateria noturna (simulador no grafo de produção, caso «ja-respondida»: o paciente já chega com nome e dor): a 1ª resposta saía sem cumprimento em Araguaína, Rio Verde,
 * Açailândia, Imperatriz e Marabá. A regra de saudação pela hora (saudacao-pela-hora.ts) só trocava cumprimento ERRADO; o que faltava ninguém acrescentava, e o prompt manda «saudação calorosa»,
 * não «bom dia». Textos SINTÉTICOS (nenhum dado de paciente).
 *
 * Cada grupo vale nos dois sentidos: o que DEVE ganhar o cumprimento e o que NÃO pode (já cumprimentou, 2º turno, régua, recado fixo).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

import { garantirCumprimentoNaAbertura, ID_AUTOMACAO_SAUDACAO, registrarDaSaudacao, saudacaoNaDeclaracao, saudacaoSegueNoTexto } from './saudacao-pela-hora.js';
import { aplicarGuardrail } from './guardrail.js';
import { isFirstTurnDaConversa } from './graph.js';
import { cumprimentoForaDeHora, saudacoesDoTexto } from '../lib/revisora-de-saida.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { rodarSofiaDoChatwoot, type ConversaLida, type Fala, type PortaDoChatwoot } from '../lib/chatwoot-sofia.js';
import type { Simulacao } from '../lib/so-no-papel.js';

const h = (hora: number, min = 0) => ({ hora, min });

/** O texto do caso «ja-respondida» da bateria: o paciente já disse nome, idade, dor e tempo, e a Sofia responde sem cumprimento. */
const SEM_CUMPRIMENTO = 'Prazer, Carlos! 😊 Três meses com essa dor lombar descendo pra perna cansam muito. É exatamente o que a gente trata aqui, com tratamento conservador.';

// ── a função pura ─────────────────────────────────────────────────────────────────────────

test('o caso da bateria: o paciente já se apresentou e a resposta não cumprimenta: «Boa tarde!» vai na frente, o resto fica intacto', () => {
  const r = garantirCumprimentoNaAbertura(SEM_CUMPRIMENTO, h(15, 10));
  assert.equal(r.texto, `Boa tarde! ${SEM_CUMPRIMENTO}`);
  assert.deepEqual(r.decisao, { dito: 'nenhum', certo: 'boa tarde', hora: '15:10', motivo: 'inserida', trocou: true });
  assert.equal(saudacoesDoTexto(r.texto).length, 1, 'o detector enxerga a saudação acrescentada');
  assert.equal(cumprimentoForaDeHora(r.texto, h(15, 10)), null, 'e ela serve à hora');
});

test('as outras aberturas da bateria (Rio Verde: «Entendi, Carlos…»; Araguaína: «Sinto muito…») ganham o cumprimento na frente', () => {
  assert.equal(garantirCumprimentoNaAbertura('Entendi, Carlos. Dor na lombar há 3 meses realmente atrapalha.', h(10, 0)).texto, 'Bom dia! Entendi, Carlos. Dor na lombar há 3 meses realmente atrapalha.');
  assert.equal(garantirCumprimentoNaAbertura('Sinto muito que a dor esteja tão forte 😢 Aqui a gente trata coluna.', h(21, 0)).texto, 'Boa noite! Sinto muito que a dor esteja tão forte 😢 Aqui a gente trata coluna.');
  assert.equal(garantirCumprimentoNaAbertura('😊 Que bom te receber!', h(10, 0)).texto, 'Bom dia! 😊 Que bom te receber!');
});

test('as 3 faixas do dia e as fronteiras: 04:00 bom dia, 12:30 boa tarde, 18:30 boa noite, 03:59 boa noite', () => {
  const certo = (hora: number, min: number) => garantirCumprimentoNaAbertura('Entendi!', h(hora, min)).decisao?.certo;
  assert.deepEqual([certo(9, 0), certo(15, 0), certo(20, 0)], ['bom dia', 'boa tarde', 'boa noite']);
  assert.deepEqual([certo(4, 0), certo(12, 0), certo(12, 30), certo(18, 0), certo(18, 30), certo(3, 59), certo(0, 0)], ['bom dia', 'bom dia', 'boa tarde', 'boa tarde', 'boa noite', 'boa noite', 'boa noite']);
});

test('em QUALQUER minuto do dia o texto acrescentado serve à hora (o detector da revisora não acusa nem 5 minutos depois)', () => {
  for (let m = 0; m < 1440; m++) {
    const hora = h(Math.floor(m / 60), m % 60);
    const r = garantirCumprimentoNaAbertura(SEM_CUMPRIMENTO, hora);
    assert.equal(r.decisao?.motivo, 'inserida', `${m}`);
    assert.equal(cumprimentoForaDeHora(r.texto, hora), null, `${m}`);
    const depois = (m + 5) % 1440;
    const cincoDepois = h(Math.floor(depois / 60), depois % 60);
    const cobre = (['bom dia', 'boa tarde', 'boa noite'] as const).some((c) => !cumprimentoForaDeHora(`${c}! Oi`, hora) && !cumprimentoForaDeHora(`${c}! Oi`, cincoDepois));
    if (cobre) assert.equal(cumprimentoForaDeHora(r.texto, cincoDepois), null, `${m}+5`);
  }
});

test('NÃO DUPLICA: com qualquer saudação de hora no texto (certa ou errada) a função não mexe e não decide nada', () => {
  for (const texto of [
    'Oi, Carlos! Boa tarde 😊 Três meses com essa dor cansam muito.', // o formato do Parauapebas que PASSOU na bateria
    'Boa tarde, Carlos! Prazer 😊 Três meses com essa dor.',
    'Bom dia! Aqui é a Sofia.',
    'Olá, tudo bem? Boa noite!',
    'boa tarde! tudo bem?',
    '\n\nBoa noite! Posso ajudar?',
  ]) {
    const r = garantirCumprimentoNaAbertura(texto, h(15, 10));
    assert.equal(r.texto, texto, texto);
    assert.equal(r.decisao, null, texto);
  }
});

test('«Oi», «Oiê», «Olá» na abertura VIRAM o cumprimento (não fica «Oi, Carlos! Boa tarde»)', () => {
  const casos: Array<[string, string]> = [
    ['Oi, Carlos! Que bom que você chegou.', 'Boa tarde, Carlos! Que bom que você chegou.'],
    ['Oi! 😊 Aqui é a Sofia.', 'Boa tarde! 😊 Aqui é a Sofia.'],
    ['Oiê! 🌷 Que bom te receber por aqui.', 'Boa tarde! 🌷 Que bom te receber por aqui.'],
    ['Oii, tudo bem?', 'Boa tarde, tudo bem?'],
    ['Olá, Carlos!', 'Boa tarde, Carlos!'],
    ['Ola Carlos, tudo bem?', 'Boa tarde, Carlos, tudo bem?'],
    ['oi tudo bem? aqui é a Sofia', 'Boa tarde, tudo bem? aqui é a Sofia'],
    ['Oi', 'Boa tarde'],
    ['\n  Oi, Maria!', '\n  Boa tarde, Maria!'],
    ['Oi😊 Carlos, tudo bem?', 'Boa tarde😊 Carlos, tudo bem?'],
    ['Oi… Carlos, tudo bem?', 'Boa tarde… Carlos, tudo bem?'],
  ];
  for (const [antes, depois] of casos) {
    const r = garantirCumprimentoNaAbertura(antes, h(15, 10));
    assert.equal(r.texto, depois, antes);
    assert.equal(r.decisao?.trocou, true, antes);
    assert.equal(saudacoesDoTexto(r.texto).length, 1, antes);
  }
});

test('palavra que só COMEÇA como «oi»/«olá» não é interjeição: ganha o cumprimento na frente e a palavra fica', () => {
  assert.equal(garantirCumprimentoNaAbertura('Oitavo dia de dor é muito tempo.', h(15)).texto, 'Boa tarde! Oitavo dia de dor é muito tempo.');
  assert.equal(garantirCumprimentoNaAbertura('Olaria fica longe daqui?', h(15)).texto, 'Boa tarde! Olaria fica longe daqui?');
});

test('saudação que é CITAÇÃO do paciente ou agradecimento não conta como «já cumprimentou»: a abertura ainda ganha o cumprimento', () => {
  const r = garantirCumprimentoNaAbertura('Prazer, Carlos! Obrigada pelo bom dia. Me conta: onde dói?', h(15, 10));
  assert.equal(r.texto, 'Boa tarde! Prazer, Carlos! Obrigada pelo bom dia. Me conta: onde dói?');
  const dito = garantirCumprimentoNaAbertura('Você disse bom dia, Carlos. Que bom! Onde dói?', h(15, 10));
  assert.equal(dito.decisao?.motivo, 'inserida');
});

test('texto vazio ou só espaço: nada a fazer; linhas seguintes nunca são tocadas', () => {
  assert.deepEqual(garantirCumprimentoNaAbertura('', h(15)), { texto: '', decisao: null });
  assert.deepEqual(garantirCumprimentoNaAbertura('  \n ', h(15)), { texto: '  \n ', decisao: null });
  assert.equal(garantirCumprimentoNaAbertura('Entendi, Carlos.\n\nA consulta é na quinta, às 15h.\nTenha uma boa noite!', h(15)).texto, 'Boa tarde! Entendi, Carlos.\n\nA consulta é na quinta, às 15h.\nTenha uma boa noite!');
});

test('idempotente: aplicar de novo no resultado não faz nada (nenhum «Boa tarde! Boa tarde!»)', () => {
  for (const texto of [SEM_CUMPRIMENTO, 'Oi, Carlos! Tudo bem?', 'Entendi.']) {
    const um = garantirCumprimentoNaAbertura(texto, h(15, 10));
    const dois = garantirCumprimentoNaAbertura(um.texto, h(15, 10));
    assert.equal(dois.texto, um.texto, texto);
    assert.equal(dois.decisao, null, texto);
  }
});

// ── o guardrail: chave, seco, hora no fuso da unidade, e quem pode pedir ───────────────────────

const SP = 'America/Sao_Paulo';
const BV = 'America/Boa_Vista';
const unidade = (slug: string, tz = SP) =>
  ({ id: `id-${slug}`, slug, category: 'saude', businessHoursTimezone: tz, sourceProdutos: null, sourcePapel: null, sourceNegocio: null }) as unknown as Unit;
// quarta-feira, 09/12/2026, 15h10 em São Paulo (14h10 em Boa Vista)
const TARDE = new Date('2026-12-09T18:10:00Z');

test('LIGADA + 1ª resposta: o cumprimento é acrescentado, a decisão volta, e NÃO conta como reescrita do código (o validar segue valendo)', () => {
  _semearParaTeste([{ slug: 'cn-ligada', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const g = aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-ligada'), { agora: TARDE, primeiraResposta: true });
  assert.equal(g.text, `Boa tarde! ${SEM_CUMPRIMENTO}`);
  assert.equal(g.rewritten, false);
  assert.deepEqual(g.triggered, []);
  assert.equal(g.saudacao?.motivo, 'inserida');
  assert.equal(g.saudacao?.trocou, true);
  assert.equal(g.saudacao?.estado, 'ligado');
});

test('NÃO REPETE no 2º turno: sem `primeiraResposta` (o que todo turno seguinte, a régua, a cutucada e o assistente fazem) o texto sai como veio', () => {
  _semearParaTeste([{ slug: 'cn-2turno', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  for (const ctx of [{ agora: TARDE }, { agora: TARDE, primeiraResposta: false }]) {
    const g = aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-2turno'), ctx);
    assert.equal(g.text, SEM_CUMPRIMENTO);
    assert.equal(g.saudacao, undefined);
  }
});

test('SECO: a resposta sai IGUAL e a decisão «acrescentaria» volta (para registrar); DESLIGADA: nada', () => {
  _semearParaTeste([{ slug: 'cn-seca', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'seco' }]);
  const seca = aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-seca'), { agora: TARDE, primeiraResposta: true });
  assert.equal(seca.text, SEM_CUMPRIMENTO);
  assert.deepEqual([seca.saudacao?.motivo, seca.saudacao?.trocou, seca.saudacao?.estado, seca.saudacao?.certo], ['inserida', false, 'seco', 'boa tarde']);
  _semearParaTeste([]);
  const desligada = aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-desligada'), { agora: TARDE, primeiraResposta: true });
  assert.equal(desligada.text, SEM_CUMPRIMENTO);
  assert.equal(desligada.saudacao, undefined);
});

test('1ª resposta que JÁ cumprimentou certo: nada muda e nada é registrado; cumprimento ERRADO continua sendo TROCADO (não acrescentado)', () => {
  _semearParaTeste([{ slug: 'cn-ja', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const certo = aplicarGuardrail('Oi, Carlos! Boa tarde 😊 Três meses com essa dor cansam.', unidade('cn-ja'), { agora: TARDE, primeiraResposta: true });
  assert.equal(certo.text, 'Oi, Carlos! Boa tarde 😊 Três meses com essa dor cansam.');
  assert.equal(certo.saudacao, undefined);
  const errado = aplicarGuardrail('Bom dia, Carlos! Três meses com essa dor cansam.', unidade('cn-ja'), { agora: TARDE, primeiraResposta: true });
  assert.equal(errado.text, 'Boa tarde, Carlos! Três meses com essa dor cansam.');
  assert.equal(errado.saudacao?.motivo, 'trocada');
});

test('o FUSO é o da unidade: o mesmo instante (15h40Z) é «Boa tarde» em São Paulo (12h40) e «Bom dia» em Boa Vista (11h40)', () => {
  _semearParaTeste([
    { slug: 'cn-sp', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
    { slug: 'cn-bv', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
  ]);
  const agora = new Date('2026-12-09T15:40:00Z');
  assert.equal(aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-sp', SP), { agora, primeiraResposta: true }).text, `Boa tarde! ${SEM_CUMPRIMENTO}`);
  assert.equal(aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-bv', BV), { agora, primeiraResposta: true }).text, `Bom dia! ${SEM_CUMPRIMENTO}`);
  // a virada da noite: 21h30Z = 18h30 em São Paulo (boa noite) e 17h30 em Boa Vista (boa tarde)
  const noite = new Date('2026-12-09T21:30:00Z');
  assert.equal(aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-sp', SP), { agora: noite, primeiraResposta: true }).text, `Boa noite! ${SEM_CUMPRIMENTO}`);
  assert.equal(aplicarGuardrail(SEM_CUMPRIMENTO, unidade('cn-bv', BV), { agora: noite, primeiraResposta: true }).text, `Boa tarde! ${SEM_CUMPRIMENTO}`);
});

test('convive com as outras travas: preço corrigido e cumprimento acrescentado no mesmo texto', () => {
  _semearParaTeste([{ slug: 'cn-conv', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const u = { ...unidade('cn-conv'), sourceProdutos: 'Consulta de avaliação: R$ 250' } as unknown as Unit;
  const g = aplicarGuardrail('Prazer, Carlos! A consulta de avaliação custa R$ 999.', u, { agora: TARDE, primeiraResposta: true });
  assert.match(g.text, /^Boa tarde! Prazer, Carlos! A consulta de avaliação custa R\$ 250\.?$/);
  assert.equal(g.rewritten, true, 'o preço foi reescrito pelo código');
  assert.equal(g.saudacao?.motivo, 'inserida');
});

// ── declaração do responder, registro e rastro ───────────────────────────────────────────────

test('a DECLARAÇÃO do responder leva o mesmo cumprimento (senão o validar perde a conferência em mensagem curta)', () => {
  const resposta = { mensagem: 'Entendi, Carlos. Vou chamar a equipe.', passaAEquipe: true };
  const d = { hora: '15:10', trocou: true, motivo: 'inserida' as const };
  assert.deepEqual(saudacaoNaDeclaracao(resposta, d), { ...resposta, mensagem: 'Boa tarde! Entendi, Carlos. Vou chamar a equipe.' });
  assert.equal(saudacaoNaDeclaracao(resposta, { ...d, trocou: false }), resposta, 'seco: a declaração não muda');
  const jaCumprimentou = { mensagem: 'Boa tarde! Vou chamar a equipe.', passaAEquipe: true };
  assert.equal(saudacaoNaDeclaracao(jaCumprimentou, d), jaCumprimentou, 'declaração que já cumprimenta não duplica');
  // a troca de cumprimento errado segue funcionando (sem `motivo`, como o grafo chamava antes)
  assert.equal(saudacaoNaDeclaracao({ mensagem: 'Bom dia! Oi.' }, { hora: '15:10', trocou: true })!.mensagem, 'Boa tarde! Oi.');
});

test('saudacaoSegueNoTexto: o cumprimento acrescentado no ligado é procurado no texto; no seco não há o que procurar (a abertura do modelo é a que sai)', () => {
  const ligado = { dito: 'nenhum' as const, certo: 'boa tarde' as const, trocou: true };
  assert.equal(saudacaoSegueNoTexto('Boa tarde! Entendi.\n\nAgendado ✔', ligado), true);
  assert.equal(saudacaoSegueNoTexto('Agendado ✔\nQuinta, 10h', ligado), false, 'a confirmação tomou o lugar');
  assert.equal(saudacaoSegueNoTexto('Entendi.', { ...ligado, trocou: false }), true);
});

test('registrarDaSaudacao grava «nenhum → boa tarde» com o motivo próprio, sem texto da mensagem nem nome', () => {
  const chamadas: Array<{ automacao: string; s: Simulacao }> = [];
  const simular = ((_u: unknown, automacao: string, s: Simulacao) => void chamadas.push({ automacao, s })) as never;
  const u = { id: 'u1', slug: 'x' };
  registrarDaSaudacao(u, 4321, { dito: 'nenhum', certo: 'boa tarde', hora: '15:10', motivo: 'inserida', trocou: false }, simular);
  registrarDaSaudacao(u, 4322, { dito: 'nenhum', certo: 'boa tarde', hora: '15:10', motivo: 'inserida', trocou: true }, simular);
  assert.deepEqual(chamadas[0]!.s, { leadId: 4321, acao: 'gravaria', alvo: 'saudação da abertura', valor: 'nenhum → boa tarde', motivo: 'primeira_resposta_sem_cumprimento às 15:10 (hora local); trocaria: inserida' });
  assert.equal(chamadas[1]!.s.valor, 'nenhum → boa tarde (trocou)', 'ligado: «(trocou)» separa do seco para a trava de 1 hora');
  assert.match(String(chamadas[1]!.s.motivo), /; trocou: inserida$/);
  assert.ok(!JSON.stringify(chamadas).includes('Carlos'));
});

// ── caminho Kommo (o grafo) ──────────────────────────────────────────────────────────────────

test('KOMMO: só a 1ª resposta do turno (nenhuma mensagem da IA antes) conta como primeira; do 2º turno em diante não', () => {
  assert.equal(isFirstTurnDaConversa([new HumanMessage('Oi, me chamo Carlos, a dor é na lombar')]), true);
  assert.equal(isFirstTurnDaConversa([new HumanMessage('Oi'), new HumanMessage('Qual o valor?')]), true, 'duas falas antes da 1ª resposta (debounce) ainda é a 1ª');
  assert.equal(isFirstTurnDaConversa([new HumanMessage('Oi'), new AIMessage('Boa tarde! Tudo bem?'), new HumanMessage('E o valor?')]), false);
});

test('KOMMO: o grafo passa `primeiraResposta` ao guardrail só na 1ª resposta e nunca em recado fixo; a declaração, o rastro e o registro seguem a mesma decisão', () => {
  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(fonte, /primeiraResposta: isFirstTurn && !passouPorSinal && !candidatoNoTurno && !respostaFixa && !trava,/);
  // só a chamada da resposta ao paciente: a verificação que decide se refaz a chamada final e a das outras rotas não passam
  assert.equal(fonte.split('primeiraResposta:').length - 1, 1, 'uma única chamada do grafo pede o cumprimento');
  // a declaração do responder recebe a decisão inteira (com o `motivo`), senão a inserção não chega nela
  assert.match(fonte, /respostaEstruturada = saudacaoNaDeclaracao\(respostaEstruturada, guard\.saudacao\);/);
  assert.match(fonte, /\(sd\.motivo === 'trocada' \|\| sd\.motivo === 'inserida'\) && textoTomado\(saudacaoSegueNoTexto\(guard\.text, sd\)\)/);
  assert.match(fonte, /1ª resposta sem cumprimento: acrescentado/);
});

test('RÉGUA, cutucada e assistente: nenhum deles passa `primeiraResposta` (a mensagem de régua nunca ganha cumprimento por esta regra)', () => {
  const seguidores = ['./follow-up.ts', '../lib/chatwoot-assistente.ts', '../services/strategy-lab.service.ts'];
  for (const arq of seguidores) assert.ok(!readFileSync(new URL(arq, import.meta.url), 'utf8').includes('primeiraResposta'), arq);
  _semearParaTeste([{ slug: 'cn-regua', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  // a chamada da régua (follow-up.ts): sem `primeiraResposta`
  const g = aplicarGuardrail('Faz um tempinho que a gente não se fala. Ainda quer marcar?', unidade('cn-regua'), { ofertaDaCampanha: null, regrasEnsinadas: [], agora: TARDE });
  assert.equal(g.text, 'Faz um tempinho que a gente não se fala. Ainda quer marcar?');
  assert.equal(g.saudacao, undefined);
});

// ── caminho CRM novo (Chatwoot) ──────────────────────────────────────────────────────────────

const lida: ConversaLida = { id: 12, nome: 'Carlos', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false };
const chat: PortaDoChatwoot = {
  conversa: async () => null,
  gravarAtributos: async () => {},
  adicionarEtiquetas: async () => {},
  nota: async () => {},
  publica: async () => ({ usuario: null }),
  valoresDoAtributo: async () => [],
  etiquetasDaConta: async () => [],
};
const modelo = (reply: string) =>
  (async () => ({ ok: true as const, reply, actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;

const FALA_DO_CASO = 'Oi, me chamo Carlos, tenho 45 anos e a dor é na coluna lombar há 3 meses, desce pra perna';

async function sofiaDoCrm(slug: string, falas: Fala[], reply: string, extra: { quando?: Date; modo?: 'seco' | 'ligado'; tz?: string; continuacao?: string; falasDoModelo?: Fala[] } = {}) {
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const r = await rodarSofiaDoChatwoot(
    {
      caixa: 2,
      unit: unidade(slug, extra.tz ?? SP),
      falas,
      conversa: 12,
      modo: extra.modo ?? 'ligado',
      lida,
      chat,
      agora: () => extra.quando ?? TARDE,
      ...(extra.continuacao ? { continuacao: extra.continuacao } : {}),
      ...(extra.falasDoModelo ? { falasDoModelo: extra.falasDoModelo } : {}),
    },
    { rodarTeste: modelo(reply), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  return { resposta: r!.resposta, simuladas: simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO) };
}

test('CRM novo, LIGADA, 1ª resposta (só o paciente falou): o cumprimento é acrescentado e o registro anota «nenhum → boa tarde (trocou)»', async () => {
  _semearParaTeste([{ slug: 'crm-cn', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const { resposta, simuladas } = await sofiaDoCrm('crm-cn', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO);
  assert.equal(resposta, `Boa tarde! ${SEM_CUMPRIMENTO}`);
  assert.equal(simuladas.length, 1);
  assert.deepEqual([simuladas[0]!.s.acao, simuladas[0]!.s.valor], ['gravaria', 'nenhum → boa tarde (trocou)']);
  assert.ok(!JSON.stringify(simuladas).includes('lombar'), 'o texto da conversa não vai para o banco');
});

test('CRM novo: a hora e o fuso são os da unidade (Boa Vista, 15h40Z = 11h40: «Bom dia»)', async () => {
  _semearParaTeste([{ slug: 'crm-bv', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const quando = new Date('2026-12-09T15:40:00Z');
  const sp = await sofiaDoCrm('crm-bv', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO, { quando, tz: SP });
  const bv = await sofiaDoCrm('crm-bv', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO, { quando, tz: BV });
  assert.equal(sp.resposta, `Boa tarde! ${SEM_CUMPRIMENTO}`);
  assert.equal(bv.resposta, `Bom dia! ${SEM_CUMPRIMENTO}`);
});

test('CRM novo, 2º turno (a clínica já falou antes): NÃO cumprimenta de novo', async () => {
  _semearParaTeste([{ slug: 'crm-2t', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const falas: Fala[] = [
    { role: 'user', content: FALA_DO_CASO },
    { role: 'assistant', content: 'Boa tarde, Carlos! Prazer 😊 Essa dor tem atrapalhado o seu sono?' },
    { role: 'user', content: 'E como funciona o tratamento de vocês?' },
  ];
  const reply = 'O tratamento é conservador, sem cirurgia: a ideia é descomprimir a coluna.';
  const { resposta, simuladas } = await sofiaDoCrm('crm-2t', falas, reply);
  assert.equal(resposta, reply);
  assert.deepEqual(simuladas, []);
  // fala da EQUIPE antes da Sofia também conta como «a clínica já falou»: a Sofia não abre de novo com cumprimento
  const equipe = await sofiaDoCrm('crm-2t', [{ role: 'assistant', content: 'Olá! Aqui é da recepção.' }, { role: 'user', content: 'Quero marcar' }], reply);
  assert.equal(equipe.resposta, reply);
  // histórico mais fundo do modelo (chave `chatwoot-enxerga-paciente`) também vale
  const fundo = await sofiaDoCrm('crm-2t', [{ role: 'user', content: 'Quero marcar' }], reply, { falasDoModelo: [{ role: 'assistant', content: 'Olá! Aqui é da recepção.' }, { role: 'user', content: 'Quero marcar' }] });
  assert.equal(fundo.resposta, reply);
});

test('CRM novo: a clínica já falou ANTES da 1ª fala do paciente (modelo de boas-vindas que a janela lida não mostra): NÃO acrescenta cumprimento', async () => {
  _semearParaTeste([{ slug: 'crm-boasvindas', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const simuladas: Array<{ automacao: string; s: Simulacao }> = [];
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade('crm-boasvindas'), falas: [{ role: 'user', content: FALA_DO_CASO }], conversa: 12, modo: 'ligado', lida, chat, agora: () => TARDE, clinicaJaFalou: true },
    { rodarTeste: modelo(SEM_CUMPRIMENTO), simular: ((_u: unknown, automacao: string, s: Simulacao) => void simuladas.push({ automacao, s })) as never },
  );
  assert.equal(r!.resposta, SEM_CUMPRIMENTO);
  assert.equal(simuladas.filter((x) => x.automacao === ID_AUTOMACAO_SAUDACAO).length, 0);
  // e quem monta o pedido (chatwoot-ia.ts) conta a clínica na conversa INTEIRA, não nas falas cortadas
  const fonte = readFileSync(new URL('../lib/chatwoot-ia.ts', import.meta.url), 'utf8');
  assert.match(fonte, /clinicaJaFalou: juntarFalas\(mensagens\)\.some\(\(f\) => f\.role === 'assistant'\),/);
});

test('CRM novo, 1ª resposta que o modelo JÁ cumprimentou: nada muda e nada é gravado', async () => {
  _semearParaTeste([{ slug: 'crm-ja', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const reply = `Oi, Carlos! Boa tarde 😊 ${SEM_CUMPRIMENTO.replace('Prazer, Carlos! 😊 ', '')}`;
  const { resposta, simuladas } = await sofiaDoCrm('crm-ja', [{ role: 'user', content: FALA_DO_CASO }], reply);
  assert.equal(resposta, reply);
  assert.deepEqual(simuladas, []);
});

test('CRM novo, SECO (a chave em seco, ou o CRM em modo de observação): a resposta sai IGUAL e o registro diz «trocaria», nunca «trocou»', async () => {
  _semearParaTeste([{ slug: 'crm-seco', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'seco' }]);
  const seca = await sofiaDoCrm('crm-seco', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO);
  assert.equal(seca.resposta, SEM_CUMPRIMENTO);
  assert.equal(seca.simuladas[0]!.s.valor, 'nenhum → boa tarde');
  _semearParaTeste([{ slug: 'crm-obs', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const obs = await sofiaDoCrm('crm-obs', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO, { modo: 'seco' });
  assert.equal(obs.resposta, `Boa tarde! ${SEM_CUMPRIMENTO}`, 'em observação a rodada mostra o que a Sofia diria (a mensagem não chega ao paciente)');
  assert.equal(obs.simuladas[0]!.s.valor, 'nenhum → boa tarde');
});

test('CRM novo, DESLIGADA: nada muda; CONTINUAÇÃO pedida pelo sistema (régua) nunca ganha cumprimento', async () => {
  _semearParaTeste([]);
  const desligada = await sofiaDoCrm('crm-off', [{ role: 'user', content: FALA_DO_CASO }], SEM_CUMPRIMENTO);
  assert.equal(desligada.resposta, SEM_CUMPRIMENTO);
  assert.deepEqual(desligada.simuladas, []);
  _semearParaTeste([{ slug: 'crm-cont', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const cont = await sofiaDoCrm('crm-cont', [{ role: 'user', content: FALA_DO_CASO }], 'Faz um tempinho que a gente não se fala. Ainda quer marcar?', { continuacao: 'retome a conversa' });
  assert.equal(cont.resposta, 'Faz um tempinho que a gente não se fala. Ainda quer marcar?');
  assert.deepEqual(cont.simuladas, []);
});
