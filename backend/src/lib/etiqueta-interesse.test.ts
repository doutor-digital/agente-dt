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
  ehFalaDoPaciente,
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
  ['Quero em Gurupi', 'interesse'],
  ['Quero ir na unidade de Gurupi', 'interesse'],
  ['Boa tarde, tudo bem? Estou com muita dor na coluna. Quero ser atendido em Gurupi, por favor', 'interesse'],
  ['Quero consulta em Gurupi por favor 🙏🏽', 'interesse'],
  ['Oi 😊\nQuero atendimento em Gurupi\nObrigada', 'interesse'],
  ['Vocês atendem em Gurupi?', 'interesse'],
  ['Tem unidade em Gurupi?', 'interesse'],
  ['Quando inaugura a unidade de Gurupi?', 'interesse'],
  ['Bom dia! Estou com dor. Queria marcar consulta em Gurupi', 'interesse'],
  ['Quero ser atendida em Gurupi', 'interesse'],
  ['Quero marcar pra Gurupi', 'interesse'],
  ['Quero atendimento em Gurupi-TO', 'interesse'],
  ['Tenho interesse em Gurupi', 'interesse'],
  ['vcs atendem em gurupi', 'duvida'],
  ['Vai ter atendimento em Gurupi?', 'interesse'],
  ['Quero saber quando inaugura em Gurupi', 'interesse'],
  // recusa: sem a vírgula pode ser «não, quero em …», então TODA recusa vai para conferência (nenhuma some)
  ['Não quero Gurupi', 'duvida'],
  ['nao quero ser atendido em gurupi', 'duvida'],
  ['Bom dia, não quero Gurupi, obrigado', 'duvida'],
  ['Não tenho interesse em Gurupi', 'duvida'],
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
  // revisão do sênior (PR 531): o que vem EM VOLTA do pedido muda o sentido
  ['Vocês atendem em Gurupi? Não quero ir pra lá, quero aqui', 'duvida'],
  ['Quero atendimento em Gurupi? Não quero lá', 'duvida'],
  ['Tem unidade em Gurupi? Não tenho interesse', 'duvida'],
  ['Quero atendimento em Gurupi, só que não', 'duvida'],
  ['Tem consulta em Gurupi? Prefiro Palmas', 'duvida'],
  ['Vocês atendem em Gurupi? Prefiro aí mesmo', 'duvida'],
  ['Eu não\nquero atendimento em Gurupi', 'duvida'],
  ['Eu não, quero atendimento em Gurupi', 'duvida'],
  ['Não, quero em Gurupi', 'duvida'],
  ['Sou fisioterapeuta e procuro trabalho. Vão ter unidade em Gurupi?', 'duvida'],
  ['Tem clínica em Gurupi? Tem vaga pra recepcionista?', 'duvida'],
  ['Vendo equipamentos. Vocês têm clínica em Gurupi?', 'duvida'],
  ['Moro longe. Quero atendimento em Gurupi', 'duvida'],
  ['Quero consulta, mas não em Gurupi', 'duvida'],
  ['Quero atendimento em Gurupi. Não quero Gurupi', 'duvida'],
  ['Não em Gurupi?', 'duvida'],
  // revisão do sênior: viagem não é interesse na unidade
  ['Quero ir para Gurupi', 'duvida'],
  ['Posso ir para Gurupi', 'duvida'],
  ['Quero ir pra Gurupi, quando voltar eu marco', 'duvida'],
  ['Quero ir em Gurupi', 'duvida'],
  ['Tem em Gurupi?', 'duvida'],
  // o que a normalização apagaria: emoji, riscado, aspas e citação
  ['Quero atendimento em Gurupi 👎', 'duvida'],
  ['~Quero atendimento em Gurupi~', 'duvida'],
  ['"Quero atendimento em Gurupi"', 'duvida'],
  ['> Quero atendimento em Gurupi', 'duvida'],
  ['Quero atendimento em Gurupi (não)', 'duvida'],
  ['Quero atendimento em Gurupi ✗', 'duvida'],
  ['≠ Quero atendimento em Gurupi', 'duvida'],
  ['Quero atendimento em Gurupi :(', 'duvida'],
  ["'Quero atendimento em Gurupi'", 'duvida'],
  ['‘Quero atendimento em Gurupi’', 'duvida'],
  ['`Quero atendimento em Gurupi`', 'duvida'],
  ['Quero atendimento em Gurupi'.replace(/(.)/g, '$1\u0336'), 'duvida'],
  ['Quero avaliação em Gurupi/TO'.normalize('NFD'), 'interesse'],
  // 2ª revisão do sênior: afirmação não é pedido (forma que também serve para afirmar só vale com «vocês» ou «?» no próprio pedaço)
  ['Obrigada, consigo atendimento em Gurupi', 'duvida'],
  ['Obrigado, já tem clínica em Gurupi', 'duvida'],
  ['Consigo consulta em Gurupi', 'duvida'],
  ['Já tem unidade em Gurupi', 'duvida'],
  ['Tem clínica em Gurupi', 'duvida'],
  ['Já atende em Gurupi', 'duvida'],
  ['Vai ter consulta em Gurupi', 'duvida'],
  ['Posso marcar consulta em Gurupi', 'duvida'],
  ['Dá para consultar em Gurupi', 'duvida'],
  ['Tudo bem? Já tem clínica em Gurupi', 'duvida'],
  ['Já tem clínica em Gurupi, tudo bem?', 'duvida'],
  ['Quando abrir em Gurupi', 'duvida'],
  ['Consigo consulta em Gurupi?', 'interesse'],
  ['Oi, já tem clínica em Gurupi?', 'interesse'],
  ['Vocês têm unidade em Gurupi', 'duvida'],
  ['Vocês já têm unidade em Gurupi?', 'interesse'],
  ['Quando vai abrir em Gurupi', 'interesse'],
  // sinais soltos e quebras de linha incomuns
  ['Quero atendimento em Gurupi ;-;', 'duvida'],
  ['Quero atendimento em Gurupi -', 'duvida'],
  ['Eu não\rquero consulta em Gurupi', 'duvida'],
  ['Eu não\tquero consulta em Gurupi', 'duvida'],
  // revisão independente: sem a vírgula, pode ser «não, (prefiro/quero) em …» — recusa ambígua não pode sumir
  ['Não em Gurupi', 'duvida'],
  ['Não prefiro em Gurupi', 'duvida'],
  ['Não quero em Gurupi', 'duvida'],
  ['Não quero consulta em Gurupi', 'duvida'],
  // querer (abrir, ter) uma clínica não é pedir atendimento
  ['Quero uma clínica em Gurupi', 'duvida'],
  ['Quero clínica em Gurupi', 'duvida'],
  ['Quero a clínica de Gurupi', 'duvida'],
  ['Queria uma unidade nova em Gurupi', 'duvida'],
  ['Gostaria de uma clínica em Gurupi', 'duvida'],
  ['Tenho interesse em clínica em Gurupi', 'duvida'],
  ['Tem como uma clínica em Gurupi?', 'duvida'],
  ['Quero ir para a clínica de Gurupi', 'interesse'],
  ['Posso ir na unidade de Gurupi?', 'interesse'],
  // «vocês/você…» sem «?» pode ser afirmação
  ['Vocês já têm unidade em Gurupi', 'duvida'],
  ['Obrigado, vocês atendem em Gurupi', 'duvida'],
  ['Vocês atendem em Gurupi. Obrigada', 'duvida'],
  ['Obrigada, vocês atendem em Gurupi?', 'interesse'],
  ['Você atende em Gurupi?', 'interesse'],
  ['Você tem clínica em Gurupi', 'duvida'],
  // «sim» pode confirmar um fato, não um pedido: sempre conferência
  ['Sim, quero atendimento em Gurupi', 'duvida'],
  ['Sim! Tenho interesse em Gurupi', 'duvida'],
  ['Sim? Quero atendimento em Gurupi', 'duvida'],
  ['Não quero Gurupi, sim', 'duvida'],
  ['Sim', null],
  ['Bom dia, tudo bem? Não quero Gurupi', 'duvida'],
  ['Não quero Gurupi. ?', 'duvida'],
  ['Não quero Gurupi. 🙏?', 'duvida'],
  // 4ª revisão (sênior e independente): «sim» em qualquer posição
  ['Sim, vocês atendem em Gurupi', 'duvida'],
  ['Vocês atendem em Gurupi, sim', 'duvida'],
  ['Sim vocês atendem em Gurupi', 'duvida'],
  ['Sim. Vocês têm clínica em Gurupi', 'duvida'],
  ['Sim quero atendimento em Gurupi', 'duvida'],
  ['Já tem clínica em Gurupi? Sim', 'duvida'],
  ['Consigo consulta em Gurupi? Sim', 'duvida'],
  ['Tudo bem, vocês atendem em Gurupi', 'duvida'],
  ['Você vai ter consulta em Gurupi', 'duvida'],
  ['vcs atendem em gurupi?', 'interesse'],
  // emoji de cortesia colado: não pode juntar palavras nem esconder a cidade
  ['Quero atendimento em Gurupi🙏Obrigada', 'duvida'],
  ['Moro em Gurupi😊quero consulta', 'duvida'],
  ['Não em Gurupi🙏obrigado', 'duvida'],
  ['Boa tarde👋Gurupi', 'duvida'],
  ['Não🙏 quero atendimento em Gurupi', 'duvida'],
  ['Quero aten🙏dimento em Gurupi', 'duvida'],
  ['Oi😊Quero atendimento em Gurupi', 'interesse'],
  ['Quero consulta🙏em Gurupi', 'interesse'],
  ['Quero atendimento em😊Gurupi', 'interesse'],
  ['Quero consulta em Gurupi🙏🏽por favor', 'interesse'],
  // recusas que sumiam
  ['Não prefiro Gurupi', 'duvida'],
  ['Não quero marcar em Gurupi', 'duvida'],
  ['Não quero Gurupi, por favor?', 'duvida'],
  ['? Não quero Gurupi', 'duvida'],
  ['Sim não quero Gurupi', 'duvida'],
  // «da clínica» pode ser o horário de funcionamento ou a nota dela
  ['Quero o horário da clínica de Gurupi', 'duvida'],
  ['Quero a avaliação da clínica de Gurupi', 'duvida'],
  ['Prefiro na unidade de Gurupi', 'interesse'],
  ['Quero na clínica de Gurupi', 'interesse'],
  // 5ª revisão: número (ou emoji de número), caractere invisível e letra estilizada não podem esconder a cidade
  ['Quero atendimento em 1️⃣Gurupi', 'duvida'],
  ['1️⃣Gurupi', 'duvida'],
  ['Gurupi2️⃣', 'duvida'],
  ['Gurupi2026', 'duvida'],
  ['2Gurupi', 'duvida'],
  ['Gurupi1️⃣Obrigada', 'duvida'],
  ['Quero atendimento em Guru\u200Bpi', 'duvida'],
  ['Quero atendimento em Guru\u00ADpi', 'duvida'],
  ['Gurupi\u200DObrigada', 'duvida'],
  ['Quero atendimento em 𝐆𝐮𝐫𝐮𝐩𝐢', 'duvida'],
  ['Quero atendimento em Ｇurupi', 'duvida'],
  // emoji ou invisível DENTRO do nome, inclusive misturado com outro antes da palavra seguinte
  ['Quero consulta em Gur🙏upi', 'duvida'],
  ['Quero consulta em Gur👍🏽upi', 'duvida'],
  ['Quero consulta em Gur\u3164upi', 'duvida'],
  ['Guru\u200Bpi\u200DObrigada', 'duvida'],
  ['𝐆𝐮𝐫𝐮𝐩𝐢\u200DObrigada', 'duvida'],
  ['Guru\u200Bpiense', null],
  ['Gurupi\u0301ense', null],
  // «o horário» pode ser o de funcionamento; «fazer atendimento» pode ser de quem quer trabalhar lá
  ['Quero o horário em Gurupi', 'duvida'],
  ['Quero o horário na clínica de Gurupi', 'duvida'],
  ['Tem como ter o horário na clínica de Gurupi?', 'duvida'],
  ['Quero um horário em Gurupi', 'interesse'],
  ['Quero marcar horário em Gurupi', 'interesse'],
  ['Quero fazer atendimento em Gurupi', 'duvida'],
  ['Posso fazer atendimento em Gurupi?', 'duvida'],
  ['Quero fazer avaliação em Gurupi', 'interesse'],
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
  /** `getLead` falha só na 1ª leitura */
  falhaUmaVez?: boolean;
  /** o Kommo responde vazio (204) */
  vazio?: boolean;
  falhaNaGravacao?: boolean;
  falhaNaGravacaoUmaVez?: boolean;
  demoraMs?: number;
  /** como o Kommo: depois do `addTag`, o cartão passa a ter a etiqueta */
  marcaAoGravar?: boolean;
  /** a leitura da ativação de nº N falha */
  falhaNaAtivacao?: number;
  /** muda a chave no banco durante esta chamada ao Kommo */
  mudaDurante?: { chamada: 'getLead' | 'buscarEtiquetas'; para: { estado: Estado; desde: Date } };
}

function montar(o: Opcoes = {}) {
  /** o que o banco diz AGORA sobre a chave; `null` = o padrão das opções */
  const banco: { atual: { estado: Estado; desde: Date } | null } = { atual: null };
  const r = { tentativasDeGravar: 0, leituras: 0, buscas: 0, datas: 0, gravou: [] as unknown[], simulacoes: [] as Simulacao[] };
  const fila = [...(o.estados ?? [])];
  const kommo = {
    async getLead() {
      r.leituras++;
      if (o.mudaDurante?.chamada === 'getLead') banco.atual = o.mudaDurante.para;
      if (o.demoraMs) await new Promise((ok) => setTimeout(ok, o.demoraMs));
      if (o.falha || (o.falhaUmaVez && r.leituras === 1)) throw new Error('429');
      if (o.vazio) return '';
      return {
        id: 777,
        created_at: o.criadoEm === null ? undefined : (o.criadoEm ?? seg('2026-12-02T12:00:00Z')),
        _embedded: { tags: (o.tags ?? []).map((name, id) => ({ id, name })) },
      };
    },
    async buscarEtiquetas() {
      r.buscas++;
      if (o.mudaDurante?.chamada === 'buscarEtiquetas') banco.atual = o.mudaDurante.para;
      return (o.daConta ?? ['GURUPI']).map((name, id) => ({ id, name }));
    },
    async addTag(p: unknown) {
      r.tentativasDeGravar++;
      if (o.falhaNaGravacao || (o.falhaNaGravacaoUmaVez && r.tentativasDeGravar === 1)) throw new Error('429');
      r.gravou.push(p);
      if (o.marcaAoGravar) o.tags = [...(o.tags ?? []), (p as { tag: string }).tag];
    },
  } as unknown as KommoDoInteresse;
  const deps: DepsDoInteresse = {
    estado: () => fila.shift() ?? o.estado ?? 'ligado',
    async ativacao() {
      r.datas++;
      if (o.falhaNaAtivacao === r.datas) throw new Error('banco fora');
      const desde = o.ativadaEm === undefined ? ATIVADA : o.ativadaEm;
      return banco.atual ?? (desde ? { estado: o.estado ?? 'ligado', desde } : null);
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

test('recusa: não etiqueta, mas vai para conferência', async () => {
  const { r, deps } = montar();
  assert.equal(await rodar(deps, 'Não quero Gurupi'), 'duvida');
  assert.equal(r.gravou.length, 0);
  assert.deepEqual(r.simulacoes.map((x) => x.alvo), ['GURUPI (conferir)']);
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
    assert.equal(await rodar(semCriacao.deps, texto), 'lead-ilegivel');
    const semAtivacao = montar({ ativadaEm: null });
    assert.equal(await rodar(semAtivacao.deps, texto), 'sem-data');
    assert.equal(semAtivacao.r.leituras, 0);
    for (const { r } of [antigo, semAtivacao]) assert.deepEqual([r.gravou.length, r.simulacoes.length], [0, 0]);
    assert.equal(semCriacao.r.gravou.length, 0);
    assert.deepEqual(semCriacao.r.simulacoes.map((x) => x.alvo), ['GURUPI (falha)']);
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

test('não grava etiqueta que a conta não tem (nome parecido não vale)', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const { r, deps } = montar({ estado, daConta: ['GURUPI ANTIGA'] });
    assert.equal(await rodar(deps), 'etiqueta-nao-existe');
    assert.deepEqual(r.gravou, []);
    assert.deepEqual(r.simulacoes.map((x) => [x.acao, x.alvo]), [['pularia', 'GURUPI']]);
  }
});

test('etiqueta: o nome exato vence; senão, só diferença de maiúscula ou acento; mais de uma opção = conferência, sem gravar', async () => {
  const exata = montar({ daConta: ['#Gurupi!', 'gurupi', 'GURUPI'] });
  assert.equal(await rodar(exata.deps), 'etiquetou');
  assert.deepEqual(exata.r.gravou, [{ leadId: 777, tag: 'GURUPI' }]);
  const soComSimbolo = montar({ daConta: ['#Gurupi!'] });
  assert.equal(await rodar(soComSimbolo.deps), 'etiqueta-nao-existe');
  const duas = montar({ daConta: ['gurupi', 'Gurupí'] });
  assert.equal(await rodar(duas.deps), 'etiqueta-ambigua');
  for (const { r } of [soComSimbolo, duas]) {
    assert.deepEqual(r.gravou, []);
    assert.deepEqual(r.simulacoes.map((x) => [x.acao, x.alvo]), [['pularia', 'GURUPI']]);
  }
});

test('cartão com etiqueta só parecida (símbolo) não conta como já marcado', async () => {
  const { r, deps } = montar({ tags: ['#Gurupi!'] });
  assert.equal(await rodar(deps), 'etiquetou');
  assert.equal(r.gravou.length, 1);
});

test('mensagem enorme com muitos pedaços neutros é lida até o fim', () => {
  assert.equal(lerInteresse(`${'oi,'.repeat(40_000)} ${PEDIDO}`, 'gurupi'), 'interesse');
});

test('etiqueta sem nome é ignorada; com espaço na ponta não é gravada (o addTag cortaria o espaço e o Kommo poderia criar outra)', async () => {
  const semNome = montar({ tags: [undefined as unknown as string], daConta: [null as unknown as string, 'Gurupi'] });
  assert.equal(await rodar(semNome.deps), 'etiquetou');
  const misto = montar({ daConta: ['GURUPI ', 'Gurupi'] });
  assert.equal(await rodar(misto.deps), 'etiqueta-ambigua');
  assert.deepEqual(misto.r.gravou, []);
  const comEspaco = montar({ daConta: ['GURUPI '] });
  assert.equal(await rodar(comEspaco.deps), 'etiqueta-nao-existe');
  assert.deepEqual(comEspaco.r.gravou, []);
  assert.equal(comEspaco.r.simulacoes.length, 1);
});

test('desligada enquanto o Kommo respondia: não grava', async () => {
  const { r, deps } = montar({ estados: ['ligado', 'ligado', 'desligado'] });
  assert.equal(await rodar(deps), 'desligada');
  assert.deepEqual(r.gravou, []);
});

test('rajada: a segunda mensagem não grava de novo', async () => {
  const { r, deps } = montar();
  assert.deepEqual(await Promise.all([rodar(deps), rodar(deps)]), ['etiquetou', 'em-curso']);
  assert.equal(r.gravou.length, 1);
});

test('erro do Kommo não derruba quem chamou, vai para conferência, e outro pedido depois funciona', async () => {
  const { r, deps } = montar({ falha: true });
  assert.equal(await rodar(deps, `${PEDIDO} segredo-do-paciente`), 'erro');
  assert.equal(await rodar(deps), 'erro');
  assert.equal(r.gravou.length, 0);
  // o caso não some: vai para conferência, sem o texto do paciente
  assert.deepEqual(r.simulacoes.map((x) => [x.acao, x.alvo]), Array(2).fill(['pularia', 'GURUPI (falha)']));
  assert.ok(!JSON.stringify(r.simulacoes).includes('segredo-do-paciente'));
  assert.equal(await rodar(montar().deps), 'etiquetou');
});

const RECUSA = 'Não quero Gurupi';
const linhas = (r: { simulacoes: Simulacao[] }) => r.simulacoes.map((x) => `${x.acao} ${x.alvo}`).sort();

test('pedido e recusa: a recusa SEMPRE fica para conferir, em sequência ou em rajada, nas duas ordens, em ligado e seco', async () => {
  for (const estado of ['ligado', 'seco'] as const) {
    for (const falas of [[PEDIDO, RECUSA], [RECUSA, PEDIDO]]) {
      for (const juntas of [true, false]) {
        const { r, deps } = montar({ estado, demoraMs: 10, marcaAoGravar: true });
        if (juntas) await Promise.all(falas.map((f) => rodar(deps, f)));
        else for (const f of falas) await rodar(deps, f);
        const onde = `${estado} ${falas.join(' | ')} juntas=${juntas}`;
        assert.equal(r.gravou.length, estado === 'ligado' ? 1 : 0, onde);
        assert.deepEqual(linhas(r), estado === 'ligado' ? ['pularia GURUPI (conferir)'] : ['etiquetaria GURUPI', 'pularia GURUPI (conferir)'], onde);
      }
    }
  }
});

test('pedido e recusa sem a etiqueta certa na conta: as duas linhas aparecem', async () => {
  for (const daConta of [[], ['gurupi', 'Gurupí']]) {
    for (const estado of ['ligado', 'seco'] as const) {
      const { r, deps } = montar({ estado, daConta, demoraMs: 10 });
      await Promise.all([rodar(deps), rodar(deps, RECUSA)]);
      assert.equal(r.gravou.length, 0);
      assert.deepEqual(linhas(r), ['pularia GURUPI', 'pularia GURUPI (conferir)']);
    }
  }
});

test('a recusa não faz repetir o pedido que falhou: ficam as linhas de falha e de conferência', async () => {
  const { r, deps } = montar({ demoraMs: 10, falhaNaGravacaoUmaVez: true });
  assert.deepEqual(await Promise.all([rodar(deps), rodar(deps, RECUSA)]), ['erro', 'duvida']);
  assert.equal(r.tentativasDeGravar, 1);
  assert.deepEqual(linhas(r), ['pularia GURUPI (conferir)', 'pularia GURUPI (falha)']);
});

test('outro PEDIDO que chega durante a falha refaz a tentativa, uma vez por mensagem (sem laço)', async () => {
  for (const falha of [{ falhaUmaVez: true }, { falhaNaGravacaoUmaVez: true }]) {
    const { r, deps } = montar({ demoraMs: 10, ...falha });
    assert.deepEqual(await Promise.all([rodar(deps), rodar(deps, 'Prefiro em Gurupi')]), ['etiquetou', 'em-curso']);
    assert.equal(r.gravou.length, 1);
    assert.deepEqual(linhas(r), []);
  }
  const sempre = montar({ demoraMs: 10, falha: true });
  assert.deepEqual(await Promise.all([rodar(sempre.deps), rodar(sempre.deps)]), ['erro', 'em-curso']);
  assert.equal(sempre.r.leituras, 2);
  assert.deepEqual(linhas(sempre.r), ['pularia GURUPI (falha)']);
});

test('dúvida que falha ao ler o Kommo fica como falha; com a chave desligada na espera, nada é registrado', async () => {
  const falhou = montar({ falha: true });
  assert.equal(await rodar(falhou.deps, RECUSA), 'erro');
  assert.deepEqual(linhas(falhou.r), ['pularia GURUPI (falha)']);
  const desligou = montar({ demoraMs: 10, estados: ['ligado', 'ligado', 'desligado'] });
  assert.equal(await rodar(desligou.deps, RECUSA), 'desligada');
  assert.deepEqual(linhas(desligou.r), []);
});

test('chave regravada no meio do pedido (ligado → … → ligado): a data mudou, então não grava e vai para conferência', async () => {
  const NOVA = new Date('2026-12-03T12:00:00Z'); // depois da criação do lead (02/12)
  for (const chamada of ['getLead', 'buscarEtiquetas'] as const) {
    const { r, deps } = montar({ mudaDurante: { chamada, para: { estado: 'ligado', desde: NOVA } } });
    assert.equal(await rodar(deps), 'ativacao-mudou', chamada);
    assert.deepEqual(r.gravou, [], chamada);
    assert.deepEqual(linhas(r), ['pularia GURUPI (conferir)'], chamada);
  }
});

test('estado trocado no meio do pedido, no banco: seco ↔ ligado não grava e vai para conferência; desligado não registra nada', async () => {
  for (const chamada of ['getLead', 'buscarEtiquetas'] as const) {
    for (const [de, para] of [['seco', 'ligado'], ['ligado', 'seco']] as const) {
      const { r, deps } = montar({ estado: de, mudaDurante: { chamada, para: { estado: para, desde: ATIVADA } } });
      assert.equal(await rodar(deps), 'ativacao-mudou', `${chamada} ${de}→${para}`);
      assert.deepEqual(r.gravou, []);
      assert.deepEqual(linhas(r), ['pularia GURUPI (conferir)']);
    }
    const off = montar({ mudaDurante: { chamada, para: { estado: 'desligado', desde: ATIVADA } } });
    assert.equal(await rodar(off.deps), 'desligada');
    assert.deepEqual([off.r.gravou.length, off.r.simulacoes.length], [0, 0]);
  }
});

test('memória atrasada: banco em seco não grava, mesmo com a memória ligada; banco ligado com a memória em seco também não', async () => {
  const bancoSeco = montar({ estado: 'seco', estados: ['ligado', 'ligado', 'ligado', 'ligado', 'ligado'] });
  assert.equal(await rodar(bancoSeco.deps), 'seco');
  const memoriaSeco = montar({ estado: 'ligado', estados: ['seco', 'seco', 'seco', 'seco', 'seco'] });
  assert.equal(await rodar(memoriaSeco.deps), 'ativacao-mudou');
  for (const { r } of [bancoSeco, memoriaSeco]) assert.deepEqual(r.gravou, []);
});

test('ativação que falha ao ser lida, no começo ou antes de gravar: não grava e fica como falha', async () => {
  for (const falhaNaAtivacao of [1, 2]) {
    const { r, deps } = montar({ falhaNaAtivacao });
    assert.equal(await rodar(deps), 'erro');
    assert.deepEqual(r.gravou, []);
    assert.deepEqual(linhas(r), ['pularia GURUPI (falha)']);
  }
});

test('data de criação que não é número válido conta como cartão ilegível', async () => {
  for (const ruim of ['abc', NaN, -1, 0] as unknown as number[]) {
    const { r, deps } = montar({ criadoEm: ruim });
    assert.equal(await rodar(deps), 'lead-ilegivel');
    assert.deepEqual(r.gravou, []);
  }
});

test('conferência diz se o cartão já tem a etiqueta (a linha muda quando ela entra, e a tela a atualiza)', async () => {
  for (const [tags, esperado] of [[[], 'sem a etiqueta'], [['GURUPI'], 'com a etiqueta']] as const) {
    const { r, deps } = montar({ tags: [...tags] });
    await rodar(deps, RECUSA);
    assert.equal(r.simulacoes[0].noCartao, esperado);
  }
});

test('dúvida em lead antigo não é registrada, mesmo com a etiqueta no cartão', async () => {
  const { r, deps } = montar({ tags: ['GURUPI'], criadoEm: seg('2026-11-30T12:00:00Z') });
  assert.equal(await rodar(deps, RECUSA), 'lead-antigo');
  assert.deepEqual(linhas(r), []);
});

test('falha depois de desligar a chave não registra nada', async () => {
  const { r, deps } = montar({ falha: true, estados: ['ligado', 'ligado', 'desligado'] });
  assert.equal(await rodar(deps), 'erro');
  assert.deepEqual(r.simulacoes, []);
});

test('rajada em cartões diferentes: um não segura o outro', async () => {
  const { r, deps } = montar({ demoraMs: 20 });
  assert.deepEqual(await Promise.all([rodar(deps), rodar(deps, PEDIDO, PORTO, 778)]), ['etiquetou', 'etiquetou']);
  assert.equal(r.gravou.length, 2);
});

test('falha só na etiqueta (addTag): vai para conferência', async () => {
  const { r, deps } = montar({ falhaNaGravacao: true });
  assert.equal(await rodar(deps), 'erro');
  assert.deepEqual(r.simulacoes.map((x) => x.alvo), ['GURUPI (falha)']);
});

test('Kommo respondeu vazio: não grava, vai para conferência e não se confunde com lead antigo', async () => {
  const { r, deps } = montar({ vazio: true });
  assert.equal(await rodar(deps), 'lead-ilegivel');
  assert.equal(r.gravou.length, 0);
  assert.deepEqual(r.simulacoes.map((x) => x.alvo), ['GURUPI (falha)']);
});

test('unidade de apoio porto-resgate fica fora', async () => {
  const { r, deps } = montar();
  assert.equal(await rodar(deps, PEDIDO, { id: 'u-res', slug: 'porto-resgate' }), 'sem-regra');
  assert.equal(r.leituras, 0);
});

test('ehFalaDoPaciente: exige o tipo escrito e recusa equipe e robô', () => {
  for (const type of ['external', undefined]) assert.equal(ehFalaDoPaciente({ type: 'incoming', author: { type } }), true);
  assert.equal(ehFalaDoPaciente({ type: 'incoming' }), true);
  for (const type of ['user', 'internal', 'bot', 'User']) assert.equal(ehFalaDoPaciente({ type: 'incoming', author: { type } }), false);
  for (const type of ['outgoing', '', undefined]) assert.equal(ehFalaDoPaciente({ type, author: { type: 'external' } }), false);
  assert.equal(ehFalaDoPaciente(null), false);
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
  const chamada = 'if (ehFalaDoPaciente(incomingMsg)) void comTurnoEmAndamento(() => aplicarEtiquetaDeInteresse({ unit, leadId, texto: ctx.humanMessage }));';
  assert.equal(fonte.split('aplicarEtiquetaDeInteresse(').length - 1, 1);
  const onde = fonte.indexOf(chamada);
  const seDeChat = fonte.lastIndexOf('if (ctx.isChatMessage) {', onde);
  assert.ok(onde > 0 && seDeChat > 0);
  assert.ok(fonte.slice(seDeChat, onde).includes('await addMessage({'));
  assert.ok(onde < fonte.indexOf('export async function processAgent('));
});
