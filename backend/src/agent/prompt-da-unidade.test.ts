import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import type { Unit } from '@prisma/client';

import { escolherBase } from './prompt-composer.js';
import { createHash } from 'node:crypto';
import { DEFAULT_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT_ANTERIOR, ehTextoPadraoSemeado } from './prompt-padrao.js';
import { DEFAULTS } from './config.js';
import { travarProntoSocorroPorLinha } from './sinal-de-alerta.js';

/**
 * Qual texto vira as instruções da IA.
 *
 * Existe por causa de um achado de 31/08/2026: o manual escrito em cada unidade
 * — 18 a 21 mil caracteres, com a regra do comprovante de Boa Vista dentro —
 * nunca chegava ao modelo, porque o prompt genérico do AgentConfig ganhava
 * sempre. Ninguém viu por meses: a IA continuava respondendo bem, só que sem o
 * manual.
 *
 * A troca é por unidade, e o padrão é NÃO mudar nada. Um interruptor que muda
 * o comportamento de 26 clínicas sozinho não é interruptor, é acidente.
 */

const GENERICO = 'Você é um agente de qualificação de leads do CRM Kommo. Responda em UMA frase.';
const MANUAL = 'Paciente escolheu: NÃO agende ainda. Peça o comprovante do PIX antes de reservar.';

function unidade(over: Partial<Unit> = {}): Unit {
  return { slug: 'doutor-hernia-boa-vista', systemPrompt: MANUAL, ...over } as Unit;
}

afterEach(() => {
  delete process.env.PROMPT_DA_UNIDADE_SLUGS;
});

test('sem o piloto ligado, nada muda: o config continua ganhando', () => {
  assert.equal(escolherBase(unidade(), GENERICO), GENERICO);
});

test('com a unidade no piloto, o manual dela ganha', () => {
  process.env.PROMPT_DA_UNIDADE_SLUGS = 'doutor-hernia-boa-vista';
  assert.equal(escolherBase(unidade(), GENERICO), MANUAL);
});

test('o piloto vale só para quem está na lista', () => {
  process.env.PROMPT_DA_UNIDADE_SLUGS = 'doutor-hernia-boa-vista';
  assert.equal(escolherBase(unidade({ slug: 'doutor-hernia-porto' }), GENERICO), GENERICO);
});

test('lista com várias unidades, com espaço no meio', () => {
  process.env.PROMPT_DA_UNIDADE_SLUGS = ' doutor-hernia-porto , doutor-hernia-boa-vista ';
  assert.equal(escolherBase(unidade(), GENERICO), MANUAL);
  assert.equal(escolherBase(unidade({ slug: 'doutor-hernia-porto' }), GENERICO), MANUAL);
});

test('o asterisco liga para todas', () => {
  process.env.PROMPT_DA_UNIDADE_SLUGS = '*';
  assert.equal(escolherBase(unidade({ slug: 'qualquer-uma' }), GENERICO), MANUAL);
});

test('unidade no piloto SEM manual próprio cai no config, não fica muda', () => {
  // Sem esta regra, ligar o piloto numa unidade recém-criada deixaria a IA sem
  // instrução nenhuma — pior do que o problema que estamos consertando.
  // `systemPrompt` e `String @default("")` no schema: unidade sem manual chega
  // como string vazia, nunca como nulo. Testar nulo aqui seria testar um caso
  // que o banco nao produz — e foi o que quebrou o build da v1.59.0.
  process.env.PROMPT_DA_UNIDADE_SLUGS = '*';
  assert.equal(escolherBase(unidade({ systemPrompt: '   ' }), GENERICO), GENERICO);
  assert.equal(escolherBase(unidade({ systemPrompt: '' }), GENERICO), GENERICO);
});

test('sem config e sem manual, devolve indefinido em vez de string vazia', () => {
  assert.equal(escolherBase(unidade({ systemPrompt: '' }), ''), undefined);
  assert.equal(escolherBase(unidade({ systemPrompt: '  ' }), undefined), undefined);
});

test('sem config, o manual da unidade é usado mesmo fora do piloto', () => {
  // É o comportamento que já existia e que faz o sistema funcionar em unidade
  // nova, antes de o AgentConfig ser semeado.
  assert.equal(escolherBase(unidade(), ''), MANUAL);
  assert.equal(escolherBase(unidade(), undefined), MANUAL);
});

test('lista vazia ou só vírgulas não liga o piloto sem querer', () => {
  for (const ruim of ['', '   ', ',,', ' , , ']) {
    process.env.PROMPT_DA_UNIDADE_SLUGS = ruim;
    assert.equal(escolherBase(unidade(), GENERICO), GENERICO, `lista "${ruim}" ligou o piloto`);
  }
});

// ── o canal do CRM (recebe a lista de ferramentas do canal): o texto PADRÃO do AgentConfig não entra ──
const CANAL = new Set(['pausar_ia', 'aplicar_tag']);
// o compositor acrescenta a ressalva da rede à linha que cita pronto-socorro/red flag, em qualquer texto de base

test('os dois textos padrão semeados são os que estão salvos nas unidades em produção (md5 medido em 10/12/2026: 25 com o atual, 5 com o anterior); mexer neles tira o reconhecimento', () => {
  const md5 = (t: string) => createHash('md5').update(t).digest('hex');
  assert.equal(md5(DEFAULT_SYSTEM_PROMPT), '1111e4146b51e894848fe7684547b366');
  assert.equal(md5(DEFAULT_SYSTEM_PROMPT_ANTERIOR), 'b9316bd01f2b37c05a4e62b7a3e77e4f');
});

test('ehTextoPadraoSemeado: igualdade exata depois do trim; nada de heurística', () => {
  for (const t of [DEFAULT_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT_ANTERIOR, `\n ${DEFAULT_SYSTEM_PROMPT} \n`]) assert.equal(ehTextoPadraoSemeado(t), true);
  for (const t of [undefined, null, '', '   ', GENERICO, `${DEFAULT_SYSTEM_PROMPT}\n- a mais`, DEFAULT_SYSTEM_PROMPT.replace('Seja conciso.', 'Seja breve.'), DEFAULT_SYSTEM_PROMPT.replace(/\n/g, '\r\n')]) assert.equal(ehTextoPadraoSemeado(t), false, String(t).slice(0, 30));
});

test('canal do CRM: a versão ANTERIOR do texto padrão (salva em 5 unidades) também sai', () => {
  assert.equal(escolherBase(unidade(), DEFAULT_SYSTEM_PROMPT_ANTERIOR, CANAL), undefined);
  assert.equal(escolherBase(unidade(), DEFAULT_SYSTEM_PROMPT_ANTERIOR), undefined, 'no Kommo também sai (S2, 22/12/2026)');
});

test('o texto padrão semeado é o mesmo que o painel mostra (config.ts importa o de prompt-padrao.ts)', () => {
  assert.equal(DEFAULTS.systemPrompt, DEFAULT_SYSTEM_PROMPT);
});

test('canal do CRM: o config igual ao padrão (também com espaço nas pontas) sai, e o manual NÃO entra no lugar dele com a chave desligada', () => {
  assert.equal(escolherBase(unidade(), DEFAULT_SYSTEM_PROMPT, CANAL), undefined);
  assert.equal(escolherBase(unidade(), `\n ${DEFAULT_SYSTEM_PROMPT}  \n`, CANAL), undefined);
  assert.equal(escolherBase(unidade({ systemPrompt: '' }), DEFAULT_SYSTEM_PROMPT, CANAL), undefined);
});

test('canal do CRM com a chave prompt-da-unidade ligada: o manual ganha como sempre; sem manual, o padrão não volta a entrar', () => {
  process.env.PROMPT_DA_UNIDADE_SLUGS = 'doutor-hernia-boa-vista';
  assert.equal(escolherBase(unidade(), DEFAULT_SYSTEM_PROMPT, CANAL), MANUAL);
  assert.equal(escolherBase(unidade({ systemPrompt: '' }), DEFAULT_SYSTEM_PROMPT, CANAL), undefined);
});

test('canal do CRM: config escrito pela clínica (qualquer diferença do padrão) entra como sempre', () => {
  assert.equal(escolherBase(unidade(), GENERICO, CANAL), GENERICO);
  const parecido = `${DEFAULT_SYSTEM_PROMPT}\n- Mais uma regra.`;
  assert.equal(escolherBase(unidade(), parecido, CANAL), travarProntoSocorroPorLinha(parecido));
  assert.equal(escolherBase(unidade({ systemPrompt: '' }), GENERICO, CANAL), GENERICO);
});

test('sem a lista do canal (Kommo): o texto padrão também SAI — igual ao CRM —, com e sem a chave; o manual só entra onde a chave o põe', () => {
  const kommo = (u: Unit, cfg: string | undefined) => escolherBase(u, cfg);
  const crm = (u: Unit, cfg: string | undefined) => escolherBase(u, cfg, CANAL);
  // chave desligada: o padrão (as duas versões, com espaço nas pontas) não entra, e o manual NÃO entra no lugar dele — como já era no CRM
  for (const cfg of [DEFAULT_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT_ANTERIOR, `\n ${DEFAULT_SYSTEM_PROMPT} \n`]) {
    assert.equal(kommo(unidade(), cfg), undefined);
    assert.equal(kommo(unidade({ systemPrompt: '' }), cfg), undefined);
  }
  // chave ligada: o manual ganha; sem manual o padrão não volta
  process.env.PROMPT_DA_UNIDADE_SLUGS = '*';
  assert.equal(kommo(unidade(), DEFAULT_SYSTEM_PROMPT), MANUAL);
  assert.equal(kommo(unidade({ systemPrompt: '' }), DEFAULT_SYSTEM_PROMPT), undefined);
  delete process.env.PROMPT_DA_UNIDADE_SLUGS;
  // Kommo e CRM decidem igual, em todas as combinações (a mesma regra, `escolherBase`)
  for (const lig of [false, true]) {
    if (lig) process.env.PROMPT_DA_UNIDADE_SLUGS = '*';
    for (const cfg of [undefined, '', GENERICO, DEFAULT_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT_ANTERIOR, `${DEFAULT_SYSTEM_PROMPT}\n- a mais`]) {
      for (const man of [MANUAL, '']) assert.equal(kommo(unidade({ systemPrompt: man }), cfg), crm(unidade({ systemPrompt: man }), cfg), `chave ${lig}, config ${String(cfg).slice(0, 20)}, manual ${man ? 'sim' : 'não'}`);
    }
  }
});

test('Kommo: o texto escrito pela clínica (qualquer diferença do padrão) continua entrando', () => {
  assert.equal(escolherBase(unidade(), GENERICO), GENERICO);
  const parecido = `${DEFAULT_SYSTEM_PROMPT}\n- Mais uma regra.`;
  assert.equal(escolherBase(unidade(), parecido), travarProntoSocorroPorLinha(parecido));
});
