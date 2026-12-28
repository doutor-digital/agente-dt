/**
 * As frases de RESERVA do guardrail e do laço (o que o código escreve no lugar da resposta do modelo) nas unidades da regra do «não prometer retorno» (Suzanne, 22/12/2026).
 *
 * Revisão do sênior no #884: no Kommo nada pausa nem abre tarefa quando o código troca a resposta, então a frase NÃO pode prometer resposta da equipe («Vou pedir pra equipe te
 * responder»). Dentro das 17 unidades ela diz só que não vai passar o dado sem certeza e devolve a conversa ao paciente; fora, o texto de antes, palavra por palavra.
 *
 * Mutação que estes testes têm de pegar: voltar `fallback-lacuna`/`fallback-preco`/`fallback-loop` à promessa, ou trocar `unit.slug` por outra coisa nos três pontos do
 * `guardrail.ts` e no do `graph.ts` (que só se alcança com o grafo inteiro: a fiação é conferida na fonte, como o resto da suíte faz com o grafo).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';
import { _esquecerOBancoParaTeste } from '../lib/automacoes-estado.js';

const DENTRO = ['doutor-hernia-balsas', 'doutor-hernia-maraba', 'parauapebas-resgate'];
const FORA = ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias'];

function unidade(slug: string): Unit {
  return {
    id: `u-${slug}`,
    slug,
    name: slug,
    category: 'saude',
    spineEnabled: true,
    spineBookingRequiresPayment: false,
    acceptsAdvancePayment: true,
    pixKey: '12.345.678/0001-90',
    pixHolder: 'Clinica LTDA',
    sourceProdutos: 'A CONSULTA presencial: R$ 350 no dia, ou R$ 250 com pagamento antecipado do sinal de R$ 50 (R$ 50 agora por Pix + R$ 200 no dia).',
    sourcePapel: null,
    sourceNegocio: null,
    systemPrompt: '',
    personaEmojis: [],
    handoffKeywords: [],
    sinalPixCentavos: null,
  } as unknown as Unit;
}

const ANTES_LACUNA = 'Deixa eu confirmar esse dado com a equipe pra não te passar nada errado 🙏 Já te retorno por aqui, tá bem?';
const ANTES_PRECO = 'Sobre o valor, deixa eu confirmar direito pra não te passar informação errada 🙏 Já te falo por aqui, tá bem?';
const ANTES_LOOP = 'Deixa eu confirmar essa informação com a equipe pra não te passar nada errado 🙏 Já te retorno por aqui, tá bem?';

const LACUNA = 'Nosso endereço é [endereço da clínica].';
const PRECO_FORA_DO_CATALOGO = 'R$ 350 no dia, ou R$ 250 garantindo com sinal de R$ 50 (R$ 50 + R$ 200 no dia). Se precisar de raio-x, é mais R$ 120 na clínica.';

function comRoteiro<T>(slug: string, fn: () => T): T {
  const antes = process.env.ROTEIRO_CONVERSAO_SLUGS;
  process.env.ROTEIRO_CONVERSAO_SLUGS = slug;
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    if (antes === undefined) delete process.env.ROTEIRO_CONVERSAO_SLUGS;
    else process.env.ROTEIRO_CONVERSAO_SLUGS = antes;
    _esquecerOBancoParaTeste();
  }
}

test('as 3 reservas novas não prometem resposta da equipe nem prazo: só devolvem a conversa ao paciente', () => {
  for (const chave of ['fallback-lacuna', 'fallback-loop', 'fallback-preco'] as const) {
    const t = fraseDaUnidade('doutor-hernia-balsas', chave);
    assert.doesNotMatch(t, /equipe|retorno|retorn|já te|vou pedir|aguard/i, chave);
    assert.match(t, /Em que mais posso te ajudar\?$/, chave);
  }
});

test('guardrail, lacuna que sobrou («[endereço]») — guardrail.ts, 2º ponto da lacuna: dentro a nova, fora a de antes', () => {
  for (const slug of DENTRO) {
    const r = aplicarGuardrail(LACUNA, unidade(slug), {});
    assert.equal(r.text, fraseDaUnidade(slug, 'fallback-lacuna'), slug);
    assert.ok(r.triggered.some((t) => t.startsWith('lacuna:')), slug);
  }
  for (const slug of FORA) assert.equal(aplicarGuardrail(LACUNA, unidade(slug), {}).text, ANTES_LACUNA, slug);
});

test('guardrail, marcador do roteiro sem o dado — guardrail.ts, 1º ponto da lacuna: dentro a nova, fora a de antes', () => {
  for (const slug of DENTRO) {
    const r = comRoteiro(slug, () => aplicarGuardrail('A consulta é {valor da unidade}. Tenho {horário 1} ou {horário 2}. Qual fica melhor?', unidade(slug)));
    assert.ok(r.triggered.includes('lacuna:marcador_do_roteiro'), `${slug}: o caminho do marcador foi o que rodou`);
    assert.equal(r.text, fraseDaUnidade(slug, 'fallback-lacuna'), slug);
  }
  for (const slug of FORA) {
    const r = comRoteiro(slug, () => aplicarGuardrail('A consulta é {valor da unidade}. Tenho {horário 1} ou {horário 2}. Qual fica melhor?', unidade(slug)));
    assert.equal(r.text, ANTES_LACUNA, slug);
  }
});

test('guardrail, valor fora do catálogo (preço segurado do Kommo): dentro a nova, fora a de antes', () => {
  for (const slug of DENTRO) {
    const r = aplicarGuardrail(PRECO_FORA_DO_CATALOGO, unidade(slug), {});
    assert.equal(r.text, fraseDaUnidade(slug, 'fallback-preco'), slug);
    assert.ok(r.triggered.some((t) => t.startsWith('preco:')), slug);
  }
  for (const slug of FORA) assert.equal(aplicarGuardrail(PRECO_FORA_DO_CATALOGO, unidade(slug), {}).text, ANTES_PRECO, slug);
});

test('laço do guardrail (graph.ts): a frase vem da unidade — fora dela é a de antes (a fiação está na fonte, nos dois pontos de uso)', () => {
  const g = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  assert.match(g, /const FALLBACK_LOOP_GUARDRAIL = fraseDaUnidade\(unit\.slug, 'fallback-loop'\);/, 'declarada dentro do buildAgentGraph, com o slug da unidade');
  assert.equal((g.match(/FALLBACK_LOOP_GUARDRAIL =/g) ?? []).length, 1, 'uma só declaração (nenhum literal solto)');
  assert.match(g, /response\.content = FALLBACK_LOOP_GUARDRAIL;/);
  assert.doesNotMatch(g, /Já te retorno por aqui|Vou pedir pra equipe te responder/, 'nenhuma frase de reserva escrita no graph.ts');
  assert.equal(fraseDaUnidade('doutor-hernia-salto', 'fallback-loop'), ANTES_LOOP);
  assert.notEqual(fraseDaUnidade('doutor-hernia-balsas', 'fallback-loop'), ANTES_LOOP);
});

test('guardrail.ts não escreve frase de reserva: as três saem do catálogo, com o slug da unidade', () => {
  const g = readFileSync(new URL('./guardrail.ts', import.meta.url), 'utf8');
  assert.equal((g.match(/fraseDaUnidade\(unit\.slug, 'fallback-lacuna'\)/g) ?? []).length, 2);
  assert.equal((g.match(/fraseDaUnidade\(unit\.slug, 'fallback-preco'\)/g) ?? []).length, 1);
});
