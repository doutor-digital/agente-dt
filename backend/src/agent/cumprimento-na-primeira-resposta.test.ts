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

import { garantirCumprimentoNaAbertura, ID_AUTOMACAO_SAUDACAO, registrarDaSaudacao, saudacaoNaDeclaracao, saudacaoSegueNoTexto, unidadePedeOlaComPeriodo } from './saudacao-pela-hora.js';
import { aplicarGuardrail } from './guardrail.js';
import { isFirstTurnDaConversa } from './graph.js';
import { cumprimentoForaDeHora, saudacoesDoTexto } from '../lib/revisora-de-saida.js';
import { _semearParaTeste } from '../lib/automacoes-estado.js';
import { rodarSofiaDoChatwoot, type ConversaLida, type Fala, type PortaDoChatwoot } from '../lib/chatwoot-sofia.js';
import type { Simulacao } from '../lib/so-no-papel.js';
import { clinicaJaFalouNaPagina } from '../lib/chatwoot-ia.js';
import { clinicaJaFalouNaConversa, normalizar, type MensagemOficial } from '../services/kommo-talks-normalizar.js';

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
  assert.match(fonte, /primeiraResposta: isFirstTurn && !state\.clinicaJaFalou && !passouPorSinal && !candidatoNoTurno && !respostaFixa && !trava,/);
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
  // e quem monta o pedido (chatwoot-ia.ts) conta a clínica na página lida (template incluso), não nas falas cortadas
  const fonte = readFileSync(new URL('../lib/chatwoot-ia.ts', import.meta.url), 'utf8');
  assert.match(fonte, /clinicaJaFalou: clinicaJaFalouNaPagina\(enxerga\?\.mensagens \?\? mensagens\),/);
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

// ── a revisão do sênior (PR #827): Kommo com a clínica já falando, texto inteiro, Chatwoot tipo 3, Olá com período, nits ─────────────────

const ana = (texto: string, nome = 'Ana'): MensagemOficial => ({ id: `e${texto.length}`, em: new Date('2026-12-09T17:00:00Z'), direcao: 'saida', autor: 'equipe', autorNome: nome, texto, anexo: null, status: null });
const paciente = (texto: string): MensagemOficial => ({ id: `p${texto.length}`, em: new Date('2026-12-09T17:05:00Z'), direcao: 'entrada', autor: 'paciente', autorNome: '', texto, anexo: null, status: null });
const PERGUNTA_DA_EQUIPE = 'Boa tarde! Tudo bem? Aqui é a Ana da Doutor Hérnia. Qual o seu nome?';
const RESPOSTA_SEM_CUMPRIMENTO = 'Prazer, Maria! Dor na lombar atrapalha muito. Há quanto tempo?';

test('KOMMO, o que o sênior reproduziu: a Equipe já disse «Boa tarde!» e a Sofia NÃO acrescenta outro; sem fala da clínica, acrescenta (os dois sentidos)', () => {
  _semearParaTeste([{ slug: 'k-equipe', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const sofia = (msgs: MensagemOficial[] | null) => {
    // o grafo de verdade: `isFirstTurn` (nenhuma AIMessage no estado) E a clínica ainda não falou
    const primeira = isFirstTurnDaConversa([new HumanMessage(`<conversa_oficial>…</conversa_oficial>\n\nMaria, dor na lombar`)] as never) && !clinicaJaFalouNaConversa(msgs);
    return aplicarGuardrail(RESPOSTA_SEM_CUMPRIMENTO, unidade('k-equipe'), { agora: TARDE, primeiraResposta: primeira }).text;
  };
  assert.equal(sofia([ana(PERGUNTA_DA_EQUIPE), paciente('Maria, dor na lombar')]), RESPOSTA_SEM_CUMPRIMENTO, 'a equipe já falou: nada muda');
  assert.equal(sofia([paciente('Maria, dor na lombar')]), `Boa tarde! ${RESPOSTA_SEM_CUMPRIMENTO}`, 'só o paciente falou: acrescenta');
});

test('KOMMO: «a clínica já falou» é QUALQUER saída — equipe, celular da clínica, salesbot de boas-vindas, aviso de fora do horário — menos aviso do sistema e saída vazia', () => {
  const lite = (texto: string): MensagemOficial => ({ ...ana(texto, 'WhatsApp Lite') });
  const salesbot: MensagemOficial = { ...ana('Olá! Seja bem-vindo à clínica. Já já alguém te atende.', 'Salesbot'), autor: 'sofia' };
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi')]), false);
  assert.equal(clinicaJaFalouNaConversa([]), false);
  assert.equal(clinicaJaFalouNaConversa([ana('Oi, tudo bem?'), paciente('Oi')]), true, 'equipe humana');
  assert.equal(clinicaJaFalouNaConversa([salesbot, paciente('Oi')]), true, 'salesbot de boas-vindas');
  // DECISÃO: o aviso automático de «fora do horário» CONTA (o bloco <conversa_oficial> o esconde do prompt, mas ele é fala da clínica)
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), lite('Agradecemos o seu contato! Nosso atendimento é de segunda a sexta, das 8h às 18h.')]), true, 'fora do horário do app (Lite)');
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), ana('Estamos fora do horário de atendimento. Retornamos amanhã.', 'WhatsApp Business')]), true, 'fora do horário do app (Business)');
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), { ...ana('', 'Ana'), anexo: { tipo: 'voice', link: null } }]), true, 'áudio da equipe');
  // não são fala de ninguém
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), lite("'messageContextInfo' is not yet supported")]), false, 'aviso do sistema');
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), ana('Unable to open this message')]), false, 'aviso do sistema');
  assert.equal(clinicaJaFalouNaConversa([paciente('Oi'), ana('')]), false, 'saída vazia');
  // leitura da rota oficial falhou: não se sabe, e um segundo «Boa tarde» é pior que nenhum
  assert.equal(clinicaJaFalouNaConversa(null), true);
  assert.equal(clinicaJaFalouNaConversa(undefined), true);
});

test('KOMMO: a lista que sai do Kommo de verdade (normalizar) — a mensagem da equipe e a do salesbot entram; o paciente sozinho não', () => {
  const crua = (id: number, type: 'incoming' | 'outgoing', nome: string, autorTipo: string, text: string) => ({ id, type, text, created_at: 1_765_300_000 + id, author: { name: nome, type: autorTipo } }) as never;
  assert.equal(clinicaJaFalouNaConversa(normalizar([crua(1, 'incoming', 'Maria', 'external', 'Oi')])), false);
  assert.equal(clinicaJaFalouNaConversa(normalizar([crua(1, 'outgoing', 'Ana', 'user', PERGUNTA_DA_EQUIPE), crua(2, 'incoming', 'Maria', 'external', 'Maria, dor na lombar')])), true);
  assert.equal(clinicaJaFalouNaConversa(normalizar([crua(1, 'outgoing', 'Salesbot', 'bot', 'Seja bem-vindo!'), crua(2, 'incoming', 'Maria', 'external', 'Oi')])), true);
});

test('KOMMO: o webhook e o salesbot passam `clinicaJaFalou` ao grafo (lido da conversa oficial inteira), e o estado tem o campo', () => {
  const ler = (arq: string) => readFileSync(new URL(arq, import.meta.url), 'utf8');
  assert.match(ler('../controllers/webhook.controller.ts'), /messages: \[new HumanMessage\(entradaDoModelo\)\],\s*\/\/[^\n]*\n\s*clinicaJaFalou: clinicaJaFalouNaConversa\(conversaLida\.msgs\),/);
  const sales = ler('../controllers/salesbot.controller.ts');
  assert.match(sales, /messages: \[new HumanMessage\(entradaDoModelo\)\],\s*\/\/[^\n]*\n\s*clinicaJaFalou: clinicaJaFalouNaConversa\(conversaLida\.msgs\),/);
  assert.match(sales, /saida: conversaLida,/);
  assert.match(ler('./state.ts'), /clinicaJaFalou: Annotation<boolean>/);
});

test('ITEM 2: «já cumprimentou» olha o texto INTEIRO — o cumprimento no fim da frase longa não ganha outro na frente', () => {
  for (const texto of [
    'Olá, Carlos! Seja muito bem-vindo à Doutor Hérnia de Araguaína, boa tarde!',
    'Oi, Maria! Eu sou a Sofia, secretária da Clínica Doutor Hérnia de Tatuí, e hoje estou de plantão. Bom dia, tudo bem?',
    'Prazer, Carlos!\nAqui é a clínica Doutor Hérnia de Rio Verde, estamos felizes com o seu contato. Boa noite!',
  ]) {
    const r = garantirCumprimentoNaAbertura(texto, h(15, 10));
    assert.equal(r.texto, texto, texto);
    assert.equal(r.decisao, null, texto);
  }
  // despedida e citação seguem sem contar, mesmo longe do começo da linha
  const longa = 'Prazer, Carlos! Aqui é a clínica Doutor Hérnia de Rio Verde e a gente cuida de coluna. Tenha uma boa noite!';
  assert.equal(garantirCumprimentoNaAbertura(longa, h(15, 10)).texto, `Boa tarde! ${longa}`);
  const citacao = 'Prazer, Carlos! Aqui é a clínica Doutor Hérnia de Rio Verde e você disse bom dia, que bom! Onde dói?';
  assert.equal(garantirCumprimentoNaAbertura(citacao, h(15, 10)).decisao?.motivo, 'inserida');
});

test('ITEM 3: CRM novo — o template (message_type 3: boas-vindas, fora do horário da caixa) conta como «a clínica já falou»; nota privada e mensagem de espera não', () => {
  const entrada = (content: string) => ({ id: 1, message_type: 0, private: false, content });
  const template = (content: string, extra: object = {}) => ({ id: 2, message_type: 3, private: false, content, ...extra });
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi, quero marcar')]), false);
  assert.equal(clinicaJaFalouNaPagina([template('Olá! Seja bem-vindo à clínica.'), entrada('Oi, quero marcar')]), true, 'boas-vindas');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), template('Estamos fora do horário. Voltamos amanhã às 8h.')]), true, 'fora do horário');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), { id: 3, message_type: 1, private: false, content: 'Oi, aqui é da recepção' }]), true, 'saída normal segue contando');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), template('nota', { private: true })]), false, 'privada não é fala');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), template('')]), false, 'template vazio');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), { id: 4, message_type: 2, private: false, content: 'Conversa atribuída' }]), false, 'atividade não é fala');
  assert.equal(clinicaJaFalouNaPagina([entrada('Oi'), { id: 5, message_type: 3, private: false, content: 'x', attachments: [{ file_type: 'image' }] }]), true);
});

test('ITEM 3: CRM novo, ponta a ponta — com o template já enviado a Sofia não acrescenta; sem ele, acrescenta', async () => {
  _semearParaTeste([{ slug: 'crm-tpl', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' }]);
  const pagina = (comTemplate: boolean) => [...(comTemplate ? [{ message_type: 3, private: false, content: 'Olá! Seja bem-vindo à clínica.' }] : []), { message_type: 0, private: false, content: FALA_DO_CASO }];
  for (const comTemplate of [true, false]) {
    const r = await rodarSofiaDoChatwoot(
      { caixa: 2, unit: unidade('crm-tpl'), falas: [{ role: 'user', content: FALA_DO_CASO }], conversa: 12, modo: 'ligado', lida, chat, agora: () => TARDE, clinicaJaFalou: clinicaJaFalouNaPagina(pagina(comTemplate)) },
      { rodarTeste: modelo(SEM_CUMPRIMENTO), simular: (() => undefined) as never },
    );
    assert.equal(r!.resposta, comTemplate ? SEM_CUMPRIMENTO : `Boa tarde! ${SEM_CUMPRIMENTO}`, `com template: ${comTemplate}`);
  }
});

// ── Salto e Tatuí: «Olá, bom dia…» (pedido da Dra. Luana) ──

const PAPEL_DE_SALTO = `PRIMEIRA MENSAGEM (palavra por palavra):
Cumprimente pelo turno e se apresente.
- Mulher: "Olá, bom dia {nome}! Tudo bem com a senhora? Me chamo Ana, sou secretária da Clínica Modelo. *Atendemos o melhor tratamento do mundo!* Onde são as dores?"`;
const PAPEL_DE_TATUI = `1. SAUDAÇÃO — sempre a primeira mensagem
"Olá, \\[bom dia/boa tarde/boa noite\\] {nome}! Me chamo \\[Sara/Cíntia, conforme o turno\\], secretária da Clínica Modelo."`;
const PAPEL_COMUM = 'Você é a Sofia, secretária da clínica. Seja cordial e peça o nome do paciente.';

test('ITEM 4: o «Olá» FICA e o período entra depois dele («Olá, Maria!» → «Olá, boa tarde, Maria!»); «Oi» continua virando o cumprimento', () => {
  const ola = { olaComPeriodo: true };
  const casos: Array<[string, string]> = [
    ['Olá, Maria! Tudo bem com a senhora? Me chamo Sara, sou secretária da Clínica Doutor Hérnia de Tatuí.', 'Olá, boa tarde, Maria! Tudo bem com a senhora? Me chamo Sara, sou secretária da Clínica Doutor Hérnia de Tatuí.'],
    ['Olá!', 'Olá, boa tarde!'],
    ['Olá! Tudo bem?', 'Olá, boa tarde! Tudo bem?'],
    ['Olá tudo bem?', 'Olá, boa tarde, tudo bem?'],
    ['olá, maria!', 'olá, boa tarde, maria!'],
    ['Ola, Maria!', 'Ola, boa tarde, Maria!'],
    ['*Olá*, Maria! Tudo bem?', '*Olá, boa tarde*, Maria! Tudo bem?'],
    ['Olá, olá, Maria!', 'Olá, boa tarde, Maria!'],
    ['Oi, Maria! Tudo bem?', 'Boa tarde, Maria! Tudo bem?'],
    ['Prazer, Maria! Me conta onde dói?', 'Boa tarde! Prazer, Maria! Me conta onde dói?'],
  ];
  for (const [antes, depois] of casos) {
    const r = garantirCumprimentoNaAbertura(antes, h(15, 10), ola);
    assert.equal(r.texto, depois, antes);
    assert.equal(cumprimentoForaDeHora(r.texto, h(15, 10)), null, antes);
    assert.equal(garantirCumprimentoNaAbertura(r.texto, h(15, 10), ola).decisao, null, `idempotente: ${antes}`);
  }
  // sem a opção o padrão de sempre: o «Olá» vira o cumprimento
  assert.equal(garantirCumprimentoNaAbertura('Olá, Maria!', h(15, 10)).texto, 'Boa tarde, Maria!');
  assert.equal(garantirCumprimentoNaAbertura('Olá, Maria!', h(9, 0), ola).texto, 'Olá, bom dia, Maria!');
  assert.equal(garantirCumprimentoNaAbertura('Olá, Maria!', h(21, 0), ola).texto, 'Olá, boa noite, Maria!');
});

test('ITEM 4: quem pede é o PAPEL da unidade (a abertura fixa «Olá, bom dia…»), não o slug: Salto e Tatuí sim, papel comum não', () => {
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: PAPEL_DE_SALTO }), true, 'Salto');
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: PAPEL_DE_TATUI }), true, 'Tatuí');
  assert.equal(unidadePedeOlaComPeriodo({ systemPrompt: PAPEL_DE_SALTO }), true, 'no prompt da unidade');
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: PAPEL_COMUM }), false);
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: null, systemPrompt: null }), false);
  assert.equal(unidadePedeOlaComPeriodo({}), false);
  // «Olá, bom dia» só como EXEMPLO de tom (sem o título da abertura fixa) não é pedido
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: 'Exemplo de tom: "Olá, bom dia {nome}! Tudo bem com a senhora? Me chamo Ana, da Clínica Modelo."' }), false);
  // abertura fixa que não é «Olá» + período
  assert.equal(unidadePedeOlaComPeriodo({ sourcePapel: 'PRIMEIRA MENSAGEM (palavra por palavra):\n- "Oi {nome}! Tudo bem com a senhora? Me chamo Ana, secretária da Clínica Modelo. Onde são as dores?"' }), false);
});

test('ITEM 4: no guardrail, a unidade de Salto/Tatuí ganha «Olá, boa tarde, Maria!»; a comum ganha «Boa tarde, Maria!»; a declaração do responder repete a mesma forma; o seco não muda o texto', () => {
  _semearParaTeste([
    { slug: 'u-salto', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
    { slug: 'u-comum', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'ligado' },
    { slug: 'u-seco', automacao: ID_AUTOMACAO_SAUDACAO, estado: 'seco' },
  ]);
  const salto = { ...unidade('u-salto'), sourcePapel: PAPEL_DE_SALTO } as unknown as Unit;
  const comum = { ...unidade('u-comum'), sourcePapel: PAPEL_COMUM } as unknown as Unit;
  const seca = { ...unidade('u-seco'), sourcePapel: PAPEL_DE_TATUI } as unknown as Unit;
  const texto = 'Olá, Maria! Tudo bem com a senhora? Me conta onde dói?';
  const g = aplicarGuardrail(texto, salto, { agora: TARDE, primeiraResposta: true });
  assert.equal(g.text, 'Olá, boa tarde, Maria! Tudo bem com a senhora? Me conta onde dói?');
  assert.equal(g.saudacao?.olaComPeriodo, true);
  assert.equal(aplicarGuardrail(texto, comum, { agora: TARDE, primeiraResposta: true }).text, 'Boa tarde, Maria! Tudo bem com a senhora? Me conta onde dói?');
  const s = aplicarGuardrail(texto, seca, { agora: TARDE, primeiraResposta: true });
  assert.equal(s.text, texto);
  assert.equal(s.saudacao?.estado, 'seco');
  // a declaração do `responder` recebe a mesma forma (senão a conferência das declarações perderia a mensagem)
  const dec = saudacaoNaDeclaracao({ mensagem: texto, passaAEquipe: false }, g.saudacao!);
  assert.equal(dec!.mensagem, g.text);
  assert.equal(saudacaoSegueNoTexto(g.text, g.saudacao), true);
  // a 2ª resposta não passa `primeiraResposta`: nada
  assert.equal(aplicarGuardrail(texto, salto, { agora: TARDE }).text, texto);
});

// ── nits ──

test('NIT: resposta em espanhol ou inglês não ganha cumprimento em português', () => {
  for (const texto of [
    '¡Hola, Carlos! ¿Cómo estás? Aquí es Sofia.',
    'Hola Carlos, ¿en qué te puedo ayudar?',
    'Buenas, Carlos! En que te ayudo?',
    'Buenos días, Carlos. Soy Sofia.',
    'Buenas tardes! Soy la secretaria de la clínica.',
    '*Hola*, Carlos! Soy Sofia.',
    '😊 Hola Carlos, soy Sofia.',
    'Carlos, ¿cuánto tiempo tienes con ese dolor?',
    'Hello Carlos! How can I help?',
    'Hi Carlos, I am Sofia.',
    'Good afternoon, Carlos!',
  ]) {
    const r = garantirCumprimentoNaAbertura(texto, h(15, 10));
    assert.equal(r.texto, texto, texto);
    assert.equal(r.decisao, null, texto);
  }
  // e palavra portuguesa que só começa parecido continua ganhando
  assert.equal(garantirCumprimentoNaAbertura('Hidratação é importante.', h(15, 10)).texto, 'Boa tarde! Hidratação é importante.');
  assert.equal(garantirCumprimentoNaAbertura('Buenaventura fica longe daqui?', h(15, 10)).texto, 'Boa tarde! Buenaventura fica longe daqui?');
});

test('NIT: «Oi oi, Carlos!» vira «Boa tarde, Carlos!» (o «oi» repetido sai), sem «Boa tarde, oi, Carlos!»', () => {
  const casos: Array<[string, string]> = [
    ['Oi oi, Carlos!', 'Boa tarde, Carlos!'],
    ['Oi, oi, Carlos! Tudo bem?', 'Boa tarde, Carlos! Tudo bem?'],
    ['Oi oi! Tudo bem?', 'Boa tarde! Tudo bem?'],
    ['Olá oi, Maria!', 'Boa tarde, Maria!'],
    ['Oi oi oi, Carlos!', 'Boa tarde, Carlos!'],
    ['Oi, Carlos! Oi de novo é força de expressão.', 'Boa tarde, Carlos! Oi de novo é força de expressão.'],
  ];
  for (const [antes, depois] of casos) assert.equal(garantirCumprimentoNaAbertura(antes, h(15, 10)).texto, depois, antes);
});

test('NIT: cumprimento atrás de negrito/itálico ou emoji, e «Oiee»/«Olááá», é reconhecido: vira o cumprimento, sem duplicar', () => {
  const casos: Array<[string, string]> = [
    ['*Olá*, Maria! Tudo bem?', '*Boa tarde*, Maria! Tudo bem?'],
    ['*Olá, Maria!* Tudo bem?', '*Boa tarde, Maria!* Tudo bem?'],
    ['_Oi_, Carlos, tudo bem?', '_Boa tarde_, Carlos, tudo bem?'],
    ['😊 Oi, Carlos! Que bom te receber.', '😊 Boa tarde, Carlos! Que bom te receber.'],
    ['👋 *Oi*, Carlos!', '👋 *Boa tarde*, Carlos!'],
    ['Oiee, tudo bem?', 'Boa tarde, tudo bem?'],
    ['Oieee! Aqui é a Sofia.', 'Boa tarde! Aqui é a Sofia.'],
    ['Olááá, Carlos! Tudo bem?', 'Boa tarde, Carlos! Tudo bem?'],
    ['OLÁ, CARLOS!', 'Boa tarde, CARLOS!'],
  ];
  for (const [antes, depois] of casos) {
    const r = garantirCumprimentoNaAbertura(antes, h(15, 10));
    assert.equal(r.texto, depois, antes);
    assert.equal(saudacoesDoTexto(r.texto).length, 1, antes);
    assert.equal(garantirCumprimentoNaAbertura(r.texto, h(15, 10)).decisao, null, `idempotente: ${antes}`);
  }
  // emoji sem interjeição: o cumprimento vai na frente, o emoji fica
  assert.equal(garantirCumprimentoNaAbertura('😊 Que bom te receber!', h(10, 0)).texto, 'Bom dia! 😊 Que bom te receber!');
});

test('REVISÃO: «bom dia» seguido de número é o dia do mês, não saudação (a 1ª resposta ainda ganha o cumprimento); «_boa noite_» em itálico é saudação para o detector', () => {
  assert.equal(garantirCumprimentoNaAbertura('Entendi, Carlos. Fica bom dia 15 às 14h?', h(16, 0)).texto, 'Boa tarde! Entendi, Carlos. Fica bom dia 15 às 14h?');
  assert.equal(garantirCumprimentoNaAbertura('Entendi, Carlos. Tem vaga bom dia, 15 às 14h?', h(16, 0)).decisao, null, 'com vírgula depois não é dia do mês');
  assert.equal(saudacoesDoTexto('_boa noite_, Carlos!').length, 1);
  assert.equal(cumprimentoForaDeHora('_boa noite_, Carlos!', h(10, 0))?.regra, 'cumprimento_fora_de_hora');
  assert.equal(saudacoesDoTexto('umaboa noite').length, 0, 'letra colada continua não sendo saudação');
});

test('REVISÃO: o rastro registra «a clínica já falou» quando a regra está em seco/ligada e não acrescentou por isso', () => {
  const fonte = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(fonte, /if \(!guard\.saudacao && isFirstTurn && state\.clinicaJaFalou && saudacaoPelaHoraEstado\(unit\.slug\) !== 'desligado'\)/);
  assert.match(fonte, /motivo: 'clinica_ja_falou'/);
});
