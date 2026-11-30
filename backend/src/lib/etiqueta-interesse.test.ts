/**
 * Etiqueta de interesse (Porto Nacional → GURUPI). Sem banco e sem Kommo: as dependências são trocadas e as falas são inventadas.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { _semearParaTeste, type Estado } from './automacoes-estado.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import type { Simulacao } from './so-no-papel.js';
import {
  ID_ETIQUETA_INTERESSE,
  REGRAS_DE_INTERESSE,
  aplicarEtiquetaDeInteresse,
  estadoDaEtiquetaInteresse,
  lerInteresse,
  type DepsDoInteresse,
  type KommoDoInteresse,
  type Leitura,
} from './etiqueta-interesse.js';

const PORTO = { id: 'u-porto', slug: 'doutor-hernia-porto' };
const ATIVADA = new Date('2026-12-01T12:00:00Z');
const seg = (iso: string) => Date.parse(iso) / 1000;
const PEDIDO = 'Quero atendimento em Gurupi';

beforeEach(() => _semearParaTeste([]));

// ── a leitura da fala ─────────────────────────────────────────────────────────────────────────────

const CASOS: Array<[string, Leitura]> = [
  // pedido claro
  ['Quero atendimento em Gurupi', 'interesse'],
  ['QUERO CONSULTA EM GURUPÍ!!', 'interesse'],
  ['gostaria de agendar na unidade de gurupi', 'interesse'],
  ['Tenho interesse na clínica de Gurupi', 'interesse'],
  ['Prefiro em Gurupi', 'interesse'],
  ['Não, quero em Gurupi', 'interesse'],
  ['Vocês atendem em Gurupi?', 'interesse'],
  ['Tem unidade em Gurupi?', 'interesse'],
  ['Quando inaugura a unidade de Gurupi?', 'interesse'],
  ['Bom dia! Estou com dor. Queria marcar consulta em Gurupi', 'interesse'],
  ['Quero ser atendida em Gurupi', 'interesse'],
  ['Quero marcar pra Gurupi', 'interesse'],
  ['Quero atendimento em Gurupi-TO', 'interesse'],
  ['Tenho interesse em Gurupi', 'interesse'],
  ['vcs atendem em gurupi', 'interesse'],
  ['Vai ter atendimento em Gurupi?', 'interesse'],
  ['Quero saber quando inaugura em Gurupi', 'interesse'],
  ['Moro longe. Quero atendimento em Gurupi', 'interesse'],
  // recusa
  ['Não quero Gurupi', 'sem-interesse'],
  ['nao quero ser atendido em gurupi', 'sem-interesse'],
  ['Quero consulta, mas não em Gurupi', 'sem-interesse'],
  ['Não tenho interesse em Gurupi', 'sem-interesse'],
  // cita a cidade, sem certeza
  ['Gurupi', 'duvida'],
  ['Moro em Gurupi', 'duvida'],
  ['Sou de Gurupi, quero marcar uma consulta', 'duvida'],
  ['Quero consulta moro em Gurupi', 'duvida'],
  ['Estou em Gurupi, quanto custa?', 'duvida'],
  ['Consigo ir de Gurupi para a consulta', 'duvida'],
  ['Quero ir de Gurupi para Porto Nacional', 'duvida'],
  ['Posso fazer o exame em Gurupi e levar na consulta?', 'duvida'],
  ['Tem vaga de emprego na clínica de Gurupi?', 'duvida'],
  ['Vocês não atendem em Gurupi?', 'duvida'],
  ['Quero atendimento em Gurupi. Na verdade não quero Gurupi', 'duvida'],
  ['Moro em Gurupi. Quero atendimento em Gurupi', 'duvida'],
  // a 1ª versão (palavras soltas) marcava estas como interesse: nunca mais
  ['Já consultei em Gurupi e quero marcar aí', 'duvida'],
  ['Quero cancelar a consulta em Gurupi', 'duvida'],
  ['Quero consulta em Gurupi, aliás, quero cancelar', 'duvida'],
  ['Quero desmarcar meu atendimento em Gurupi', 'duvida'],
  ['Fui atendido em Gurupi e gostaria de tratamento', 'duvida'],
  ['Gostaria de tratamento porque em Gurupi o atendimento é ruim', 'duvida'],
  ['Jamais quero atendimento em Gurupi', 'duvida'],
  ['Quero saber se é melhor consulta em Palmas ou em Gurupi', 'duvida'],
  ['Ñ quero atendimento em Gurupi', 'duvida'],
  ['n quero consulta em gurupi', 'duvida'],
  ['Quero falar com a clínica de Gurupi sobre boleto', 'duvida'],
  ['Queria atendimento antes de viajar para Gurupi', 'duvida'],
  ['Eu queria consulta em Gurupi, agora prefiro Porto', 'duvida'],
  ['Quero atendimento em Gurupi? Não!', 'duvida'],
  ['Não posso ir a outro lugar só em Gurupi', 'duvida'],
  // não cita
  ['Quero marcar uma consulta', null],
  ['Gurupiense com dor na coluna', null],
  ['', null],
];

for (const [fala, esperado] of CASOS) {
  test(`lerInteresse: «${fala}» → ${esperado}`, () => assert.equal(lerInteresse(fala, 'gurupi'), esperado));
}

test('lerInteresse: valor que não é texto não quebra', () => {
  assert.equal(lerInteresse(null, 'gurupi'), null);
  assert.equal(lerInteresse(undefined, 'gurupi'), null);
});

// ── a automação ───────────────────────────────────────────────────────────────────────────────────

interface Opcoes {
  estado?: Estado;
  estados?: Estado[];
  ativadaEm?: Date | null;
  criadoEm?: number | null;
  tags?: string[];
  daConta?: string[];
  falha?: boolean;
}

function montar(o: Opcoes = {}) {
  const r = { leituras: 0, buscas: 0, datas: 0, gravou: [] as unknown[], simulacoes: [] as Simulacao[] };
  const fila = [...(o.estados ?? [])];
  const kommo = {
    async getLead() {
      r.leituras++;
      if (o.falha) throw new Error('429');
      return {
        id: 777,
        created_at: o.criadoEm === null ? undefined : (o.criadoEm ?? seg('2026-12-02T12:00:00Z')),
        _embedded: { tags: (o.tags ?? []).map((name, id) => ({ id, name })) },
      };
    },
    async buscarEtiquetas() {
      r.buscas++;
      return (o.daConta ?? ['GURUPI']).map((name, id) => ({ id, name }));
    },
    async addTag(p: unknown) {
      r.gravou.push(p);
    },
  } as unknown as KommoDoInteresse;
  const deps: DepsDoInteresse = {
    estado: () => fila.shift() ?? o.estado ?? 'ligado',
    async ativadaEm() {
      r.datas++;
      return o.ativadaEm === undefined ? ATIVADA : o.ativadaEm;
    },
    kommo: () => kommo,
    simular: (_u, _a, s) => void r.simulacoes.push(s),
  };
  return { r, deps };
}

const rodar = (deps: DepsDoInteresse, texto = PEDIDO, unit = PORTO, leadId = 777) => aplicarEtiquetaDeInteresse({ unit, leadId, texto }, deps);

test('ligado: só acrescenta a etiqueta que já existe, com o nome da conta', async () => {
  const { r, deps } = montar({ tags: ['Origem: Anuncio pago'], daConta: ['GURUPI ANTIGA', 'Gurupi'] });
  assert.equal(await rodar(deps), 'etiquetou');
  assert.deepEqual(r.gravou, [{ leadId: 777, tag: 'Gurupi' }]);
  assert.deepEqual(r.simulacoes, []);
});

test('seco: registra «etiquetaria» e não grava', async () => {
  const { r, deps } = montar({ estado: 'seco' });
  assert.equal(await rodar(deps), 'seco');
  assert.deepEqual(r.gravou, []);
  assert.equal(r.simulacoes.length, 1);
  assert.equal(r.simulacoes[0].acao, 'etiquetaria');
  assert.equal(r.simulacoes[0].alvo, 'GURUPI');
});

test('desligado, outra unidade ou fala sem a cidade: nenhuma consulta', async () => {
  const desligado = montar({ estado: 'desligado' });
  assert.equal(await rodar(desligado.deps), 'desligada');
  const outra = montar();
  assert.equal(await rodar(outra.deps, PEDIDO, { id: 'u-tim', slug: 'doutor-hernia-timbo' }), 'sem-regra');
  const semCidade = montar();
  assert.equal(await rodar(semCidade.deps, 'Quero marcar consulta'), 'nao-cita');
  const semLead = montar();
  assert.equal(await rodar(semLead.deps, PEDIDO, PORTO, 0), 'ignorada');
  for (const { r } of [desligado, outra, semCidade, semLead]) assert.deepEqual([r.datas, r.leituras, r.buscas, r.gravou.length], [0, 0, 0, 0]);
});

test('recusa: não etiqueta nem vai para conferência', async () => {
  const { r, deps } = montar();
  assert.equal(await rodar(deps, 'Não quero Gurupi'), 'sem-interesse');
  assert.deepEqual([r.leituras, r.gravou.length, r.simulacoes.length], [0, 0, 0]);
});

test('dúvida: vai para conferência (seco e ligado), em linha separada, sem gravar e sem o texto do paciente', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { r, deps } = montar({ estado });
    assert.equal(await rodar(deps, 'Moro em Gurupi segredo-do-paciente'), 'duvida');
    assert.deepEqual(r.gravou, []);
    assert.equal(r.simulacoes[0].acao, 'pularia');
    assert.equal(r.simulacoes[0].alvo, 'GURUPI (conferir)');
    assert.ok(!JSON.stringify(r.simulacoes).includes('segredo-do-paciente'));
  }
});

test('nada retroativo: lead anterior à ativação, sem data de criação ou sem data de ativação fica de fora', async () => {
  for (const texto of [PEDIDO, 'Moro em Gurupi']) {
    const antigo = montar({ criadoEm: seg('2026-12-01T11:59:59Z') });
    assert.equal(await rodar(antigo.deps, texto), 'lead-antigo');
    const semCriacao = montar({ criadoEm: null });
    assert.equal(await rodar(semCriacao.deps, texto), 'lead-antigo');
    const semAtivacao = montar({ ativadaEm: null });
    assert.equal(await rodar(semAtivacao.deps, texto), 'sem-data');
    assert.equal(semAtivacao.r.leituras, 0);
    for (const { r } of [antigo, semCriacao, semAtivacao]) assert.deepEqual([r.gravou.length, r.simulacoes.length], [0, 0]);
  }
});

test('lead criado no instante da ativação entra', async () => {
  const { deps } = montar({ criadoEm: ATIVADA.getTime() / 1000 });
  assert.equal(await rodar(deps), 'etiquetou');
});

test('não repete: o cartão já tem a etiqueta, em qualquer grafia', async () => {
  const { r, deps } = montar({ tags: ['Gurupi'] });
  assert.equal(await rodar(deps), 'ja-tem');
  assert.deepEqual([r.buscas, r.gravou.length], [0, 0]);
});

test('nunca cria a etiqueta: se a conta não tem (nome parecido não vale), não grava', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { r, deps } = montar({ estado, daConta: ['GURUPI ANTIGA'] });
    assert.equal(await rodar(deps), 'etiqueta-nao-existe');
    assert.deepEqual(r.gravou, []);
    assert.equal(r.simulacoes.length, estado === 'seco' ? 1 : 0);
  }
});

test('desligada enquanto o Kommo respondia: não grava', async () => {
  const { r, deps } = montar({ estados: ['ligado', 'desligado'] });
  assert.equal(await rodar(deps), 'desligada');
  assert.deepEqual(r.gravou, []);
});

test('rajada: a segunda mensagem não grava de novo', async () => {
  const { r, deps } = montar();
  assert.deepEqual(await Promise.all([rodar(deps), rodar(deps)]), ['etiquetou', 'em-curso']);
  assert.equal(r.gravou.length, 1);
});

test('erro do Kommo não derruba quem chamou, e a próxima fala tenta de novo', async () => {
  const { deps } = montar({ falha: true });
  assert.equal(await rodar(deps), 'erro');
  assert.equal(await rodar(montar().deps), 'etiquetou');
});

// ── catálogo e webhook ────────────────────────────────────────────────────────────────────────────

test('catálogo: nasce desligada, tem seco e exige o seco antes de ligar', () => {
  const a = automacaoPorId(ID_ETIQUETA_INTERESSE);
  assert.ok(a);
  assert.equal(a.chave, 'ETIQUETA_INTERESSE_SLUGS');
  assert.deepEqual([a.temSeco, a.exigeSecoAntes, a.quandoVazio], [true, true, 'desligado']);
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(estadoDaEtiquetaInteresse(PORTO.slug, undefined), 'desligado');
  _semearParaTeste([{ slug: PORTO.slug, automacao: ID_ETIQUETA_INTERESSE, estado: 'seco' }]);
  assert.equal(estadoDaEtiquetaInteresse(PORTO.slug, undefined), 'seco');
});

test('só Porto tem regra, com a cidade só em letras (ela entra numa expressão regular)', () => {
  assert.deepEqual(Object.keys(REGRAS_DE_INTERESSE), ['doutor-hernia-porto']);
  for (const r of Object.values(REGRAS_DE_INTERESSE)) assert.match(r.cidade, /^[a-z]+$/);
});

test('webhook: chamada uma vez, só na mensagem recebida e fora do processAgent', () => {
  const fonte = readFileSync(new URL('../controllers/webhook.controller.ts', import.meta.url), 'utf8');
  const chamada = 'void aplicarEtiquetaDeInteresse({ unit, leadId, texto: ctx.humanMessage });';
  assert.equal(fonte.split('aplicarEtiquetaDeInteresse(').length - 1, 1);
  const onde = fonte.indexOf(chamada);
  const seDeChat = fonte.lastIndexOf('if (ctx.isChatMessage) {', onde);
  assert.ok(onde > 0 && seDeChat > 0);
  assert.ok(fonte.slice(seDeChat, onde).includes('await addMessage({'));
  assert.ok(onde < fonte.indexOf('export async function processAgent('));
});
