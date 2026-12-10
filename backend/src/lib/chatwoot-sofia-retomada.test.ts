/**
 * «Sofia retoma»: a varredura acha a conversa em que a Sofia calou por um motivo do SISTEMA que já não vale, confere tudo de novo no Chatwoot e roda a MESMA rodada normal
 * (`rodarSofia`, de verdade, com portas falsas). Números, ids e textos abaixo são inventados; o relógio é injetado (nada depende do dia em que o teste roda).
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { Estado } from './automacoes-estado.js';
import type { ConversaLida } from './chatwoot-porta.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { novaMemoriaDaIa, portasReais, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';
import { criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import type { EventoDaSofia } from './sofia-avaliacoes.js';
import {
  candidatasDoRegistro,
  DESFECHOS_RETOMAVEIS,
  esquecerDescartes,
  HORAS_MAXIMAS,
  LEITURAS_POR_VARREDURA,
  MINUTOS_MINIMOS,
  POR_UNIDADE_POR_DIA,
  POR_VARREDURA,
  DETALHE_GRAVOU,
  TIPO_DA_MARCA,
  TIPO_DA_MARCA_PAUSADA,
  TIPO_DA_MARCA_SECA,
  motivoJaNaoVale,
  notaDeGenteDepois,
  pausadasDoRegistro,
  pausouDesde,
  varrerRetomada,
  type DepsDaRetomada,
  type EventoDoRegistro,
  type ResultadoDaMarca,
} from './chatwoot-sofia-retomada.js';
import { marcarComTrava, unidadesDaRetomada, type BancoDaMarca } from './chatwoot-sofia-retomada-worker.js';

const SLUG = 'doutor-hernia-parauapebas';
/** quarta-feira, 12h em São Paulo — injetado em tudo: nada aqui lê o relógio real */
const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0);
const MIN = 60_000;
const HORA = 3_600_000;
const CONVERSA = 2803;
const CAIXA = 10;

afterEach(() => {
  esquecerDescartes();
  delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
});

const ev = (tipo: string, nome: string | null, idadeMs: number, conversa = CONVERSA): EventoDoRegistro => ({ unitSlug: SLUG, conversa, tipo, nome, detalhe: null, criadoEm: new Date(AGORA - idadeMs) });
/** mensagem do Chatwoot: 0 = paciente, 1 = nossa; `created_at` em segundos */
const pac = (id: number, idadeMs: number, extra: Record<string, unknown> = {}) => ({ id, message_type: 0, private: false, content: 'texto do paciente', created_at: Math.floor((AGORA - idadeMs) / 1000), ...extra });
const nos = (id: number, idadeMs: number) => ({ id, message_type: 1, private: false, content: 'resposta', created_at: Math.floor((AGORA - idadeMs) / 1000) });

interface Opcoes {
  /** o Registro (sofia_evento) */
  eventos?: EventoDoRegistro[];
  mensagens?: any[];
  lida?: Partial<ConversaLida>;
  /** a caixa da conversa no Chatwoot */
  caixa?: number | null;
  /** estado da CHAVE da retomada */
  retomada?: Estado;
  /** estado da Sofia (chatwoot-ia) */
  sofia?: Estado;
  unidade?: Partial<Unit>;
  /** o cartão do Kommo da pessoa (null = nenhum cartão ativo) */
  cartao?: { leadId: number } | null;
  /** o Kommo AINDA atende esta caixa (o portão do cartão consulta). Padrão: não — a caixa está em `CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS`, como a 10 de Parauapebas, e a trava do cartão já caiu */
  kommoAtende?: boolean;
  /** o que a chave da retomada responde a cada leitura, em ordem (a última se repete): para a chave que muda no meio da varredura */
  estados?: Estado[];
  caixasDaUnidade?: number[];
  falha?: { conversa?: boolean; mensagens?: boolean; registro?: boolean; marca?: boolean };
  /** status da conversa no Chatwoot (padrão `open`) */
  status?: string | null;
  /** o Kommo não responde (a conferência do cartão lança) */
  kommoFora?: boolean;
  /** a rodada da Sofia falha (modelo fora do ar) */
  sofiaFalha?: boolean;
  /** este processo ainda lidera os workers? (padrão sim) */
  lider?: boolean;
  /** latência do POST ao Chatwoot, ms (para duas varreduras ao mesmo tempo) */
  latenciaPostMs?: number;
}

function mundo(o: Opcoes = {}) {
  const registro: EventoDoRegistro[] = o.eventos ?? [ev('decisao', 'cartao-no-kommo', 11 * HORA - 1 * MIN)];
  const mensagens: any[] = o.mensagens ?? [pac(501, 11 * HORA)];
  const publicas: Array<{ conversa: number; texto: string }> = [];
  const notas: string[] = [];
  const simulacoes: Array<{ unitId: string; automacao: string; s: any }> = [];
  const marcas: Array<{ tipo: string; nome: string; detalhe: string }> = [];
  const adiadas: string[] = [];
  const leituras = { conversa: 0, caixa: 0, mensagens: 0, registro: 0 };
  const rodadas: string[] = [];
  const mem = novaMemoriaDaIa();
  /** o relógio do mundo (os testes de linha do tempo o avançam) */
  const rel = { t: AGORA };
  const abriu: number[] = [];
  // a unidade tem Kommo (subdomínio e token inventados): só então o portão do cartão consulta o Kommo
  const unit = { id: 'u1', slug: SLUG, businessHoursEnabled: false, kommoSubdomain: 'sub-inventada', kommoAccessToken: 'token-inventado', ...o.unidade } as unknown as Unit;
  if (o.kommoAtende) delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  else process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = [CAIXA, ...(typeof o.caixa === 'number' ? [o.caixa] : [])].map((c) => `${SLUG}:${c}`).join(',');
  const sequencia = [...(o.estados ?? [])];
  const lida: ConversaLida = { id: CONVERSA, nome: 'Paciente Inventado', telefone: '+5500000000000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o.lida };
  let cartao = o.cartao === undefined ? null : o.cartao;
  const kommo = { consultas: 0 };
  const portas: PortasDaIa = {
    estado: () => o.sofia ?? 'ligado',
    unidade: async () => unit,
    mensagens: async () => {
      leituras.mensagens++;
      if (o.falha?.mensagens) throw new Error('Chatwoot fora');
      return mensagens;
    },
    nota: async (_c, texto) => void notas.push(texto),
    publica: async (conversa, texto) => {
      if (o.latenciaPostMs) await new Promise((r) => setTimeout(r, o.latenciaPostMs));
      publicas.push({ conversa, texto });
      mensagens.push({ ...nos(900 + publicas.length, 0), created_at: Math.floor(rel.t / 1000) }); // a resposta aparece na conversa
      return { usuario: 3 };
    },
    abrirParaEquipe: async (c) => void abriu.push(c),
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => '',
    conversa: async () => {
      leituras.conversa++;
      if (o.falha?.conversa) throw new Error('Chatwoot fora');
      return lida;
    },
    leituraDaConversa: async () => {
      leituras.caixa++;
      return { caixa: o.caixa === undefined ? CAIXA : o.caixa, status: o.status === undefined ? 'open' : o.status };
    },
    cartaoNoKommo: async () => {
      kommo.consultas++;
      if (o.kommoFora) throw new Error('Kommo 503');
      return cartao;
    },
    // as portas reais sempre trazem a franquia; sem tratamento ativo ela deixa a Sofia seguir
    tratamentoNaFranquia: async () => null,
    sofia: async () => (o.sofiaFalha ? null : { resposta: 'Olá! Vi sua mensagem e já te ajudo.', acoes: [], pix: null, cartao: null, passouParaEquipe: false }),
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelar: (t) => clearTimeout(t as NodeJS.Timeout),
    hoje: () => '2026-12-09',
    agora: () => new Date(rel.t),
    registrarEvento: async (e: EventoDaSofia) => {
      registro.push({ unitSlug: e.slug, conversa: e.conversa, tipo: e.tipo, nome: e.nome ?? null, detalhe: e.detalhe ?? null, criadoEm: new Date(rel.t) });
    },
  };
  /** a MESMA marca atômica que o banco faz (confere e grava sem `await` no meio), para dois «processos» disputarem */
  const marcar: DepsDaRetomada['marcar'] = async (m) => {
    if (o.falha?.marca) throw new Error('banco fora');
    const desde = rel.t - 24 * HORA;
    const barram = m.tipo === TIPO_DA_MARCA_SECA ? [TIPO_DA_MARCA, TIPO_DA_MARCA_SECA] : [TIPO_DA_MARCA];
    if (registro.some((e) => e.unitSlug === m.slug && e.conversa === m.conversa && barram.includes(e.tipo) && e.criadoEm.getTime() >= desde)) return 'ja-retomada' as ResultadoDaMarca;
    if (registro.filter((e) => e.unitSlug === m.slug && e.tipo === m.tipo && e.criadoEm.getTime() >= desde).length >= POR_UNIDADE_POR_DIA) return 'teto-da-unidade-por-dia';
    marcas.push({ tipo: m.tipo, nome: m.nome, detalhe: m.detalhe });
    registro.push({ unitSlug: m.slug, conversa: m.conversa, tipo: m.tipo, nome: m.nome, detalhe: m.detalhe, criadoEm: new Date(rel.t) });
    return 'gravada';
  };
  const deps: DepsDaRetomada = {
    agora: () => rel.t,
    lider: async () => o.lider ?? true,
    unidades: () => [{ slug: SLUG, caixas: new Set(o.caixasDaUnidade ?? [CAIXA]) }],
    estado: () => (sequencia.length > 1 ? sequencia.shift()! : (sequencia[0] ?? o.retomada ?? 'ligado')),
    eventos: async () => {
      leituras.registro++;
      if (o.falha?.registro) throw new Error('banco fora');
      return registro;
    },
    conta: () => ({ portas, mem }),
    marcar,
    adiar: async (m) => {
      adiadas.push(m.detalhe);
      registro.push({ unitSlug: m.slug, conversa: m.conversa, tipo: TIPO_DA_MARCA_PAUSADA, nome: 'unidade-pausada', detalhe: m.detalhe, criadoEm: new Date(rel.t) });
    },
    rodar: async (m, conta) => {
      const d = await rodarSofia(m, conta.portas, conta.mem);
      rodadas.push(d);
      return d;
    },
    simular: (u, automacao, s) => void simulacoes.push({ unitId: u.id, automacao, s }),
  };
  /** o OUTRO processo: mesma conversa, mesmo Registro, memória própria */
  const outroProcesso = (): DepsDaRetomada => {
    const outra = novaMemoriaDaIa();
    return { ...deps, conta: () => ({ portas, mem: outra }), rodar: async (m, conta) => rodarSofia(m, conta.portas, conta.mem) };
  };
  return { deps, adiadas, registro, mensagens, publicas, notas, simulacoes, marcas, leituras, rodadas, mem, portas, rel, abriu, kommo, outroProcesso, trava: (c: { leadId: number } | null) => void (cartao = c) };
}

// ── o caso que motivou: conversa 2803 ──────────────────────────────────────────────────────────────

test('caso 2803, linha do tempo REAL, pela CHAVE: o cartão segue ABERTO o tempo todo, a caixa entra em CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS 3 h depois → nada gasto antes, UMA resposta depois, ZERO leituras do Kommo', async () => {
  const T0 = AGORA - 11 * HORA; // a mensagem do paciente
  // o cartão NUNCA fecha; o que muda é o portão: antes a caixa era atendida pelo Kommo (consulta o cartão), depois não é (e a franquia segura no lugar)
  const w = mundo({ kommoAtende: true, cartao: { leadId: 77 }, eventos: [ev('decisao', 'cartao-no-kommo', 11 * HORA - MIN)] });
  const linha: string[] = [];
  let caiuEm = 0;
  for (w.rel.t = T0 + 5 * MIN; w.rel.t <= T0 + 20 * HORA; w.rel.t += 5 * MIN) {
    if (!caiuEm && w.rel.t >= T0 + 3 * HORA) {
      process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = `${SLUG}:${CAIXA}`;
      caiuEm = w.rel.t;
    }
    const r = await varrerRetomada(w.deps);
    if (r.desfechos.length) linha.push(`+${Math.round((w.rel.t - T0) / MIN)}min:${r.desfechos.join(',')}`);
    if (!caiuEm) assert.equal(w.marcas.length, 0, 'enquanto o portão consulta o cartão NÃO se grava marca (a única tentativa não é gasta)');
  }
  assert.equal(w.publicas.length, 1, `uma resposta ao paciente; linha do tempo: ${linha.join(' ')}`);
  assert.deepEqual(w.rodadas, ['enviada']);
  assert.equal(w.marcas.length, 1);
  // a resposta saiu em até 1 h depois de a trava cair (a conferência é de hora em hora) e nunca antes
  const quando = Number(/\+(\d+)min/.exec(linha[0]!)![1]) * MIN + T0;
  assert.ok(quando >= caiuEm, linha.join(' '));
  // custo: a conferência do cartão NÃO lê o Kommo (só olha o portão) e a rodada, com a caixa fora do Kommo, também não
  assert.equal(w.kommo.consultas, 0, 'zero leituras do Kommo');
  // Chatwoot: 3 leituras (conversa, caixa/status, mensagens) por conferência, uma por hora enquanto segura; `leituraDaConversa` só a varredura chama, então conta as conferências (a rodada lê a conversa e as mensagens por conta própria)
  // enquanto a configuração do portão não muda, a varredura nem lê o Chatwoot (veredito `vale` de graça); depois que a caixa entra na chave, UMA conferência e a resposta
  assert.equal(w.leituras.caixa, 1, 'zero leituras do Chatwoot enquanto o portão consulta o cartão; 1 conferência quando a trava cai');
  assert.ok(quando <= caiuEm + 5 * MIN, `responde na 1ª varredura depois da queda (sem espera de 1 h): ${linha.join(' ')}`);
  // a marca guarda o id da mensagem, a idade e a caixa, nunca telefone, nome nem texto
  assert.match(w.marcas[0]!.detalhe, /^501\|\d+min\|cx10$/);
  assert.ok(!/\+55|Inventado|texto do paciente/.test(JSON.stringify(w.marcas)));
});

test('cartão ainda ativo e o Kommo ainda atende a caixa durante TODA a janela: não roda a rodada, não grava marca, não repete nota nem reabre a conversa, e não lê o Kommo', async () => {
  const w = mundo({ kommoAtende: true, cartao: { leadId: 77 } });
  for (const t of [11 * HORA, 12 * HORA, 13 * HORA]) {
    w.rel.t = AGORA - 11 * HORA + t;
    const r = await varrerRetomada(w.deps);
    assert.equal(r.retomadas, 0);
  }
  assert.deepEqual([w.rodadas, w.marcas, w.notas, w.abriu, w.publicas], [[], [], [], [], []]);
  assert.equal(w.leituras.conversa, 0, 'a configuração do portão diz `vale`: nem lê o Chatwoot');
  assert.equal(w.kommo.consultas, 0);
});

test('cartão FECHADO não é trava caída: o Kommo pode ter atendido por fora e fechado o cartão (duas Sofias) — o portão ainda consulta, então segue `vale`, sem ler o Kommo', async () => {
  const w = mundo({ kommoAtende: true, cartao: null });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['motivo-ainda-vale'], 1);
  assert.deepEqual([w.marcas.length, w.publicas.length, w.abriu.length, w.kommo.consultas, w.leituras.conversa], [0, 0, 0, 0, 0]);
});

test('motivoJaNaoVale: só CAI quando o portão deixou de consultar o Kommo (caixa na chave, unidade cortada ou sem Kommo); cartão fechado ou aberto = vale', async () => {
  const w = mundo({ kommoAtende: true });
  const unit = (await w.portas.unidade(SLUG))!;
  const a = { portas: w.portas, unit, caixa: CAIXA, telefone: '+5500000000000' };
  assert.equal((await motivoJaNaoVale('cartao-no-kommo', a)).veredito, 'vale');
  process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = `${SLUG}:${CAIXA}`;
  assert.equal((await motivoJaNaoVale('cartao-no-kommo', a)).veredito, 'caiu');
  assert.equal((await motivoJaNaoVale('cartao-no-kommo', { ...a, caixa: 3 })).veredito, 'vale', 'outra caixa da unidade segue com a trava');
  // a caixa listada SEM a porta da franquia: a rodada cala (nada seguraria o paciente em tratamento), então não caiu
  const semFranquia = { ...w.portas, tratamentoNaFranquia: undefined };
  assert.equal((await motivoJaNaoVale('cartao-no-kommo', { ...a, portas: semFranquia })).veredito, 'vale');
  delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  // unidade sem Kommo (sem credencial) e unidade cortada: o portão nem consulta
  assert.equal((await motivoJaNaoVale('cartao-no-kommo', { ...a, unit: { ...unit, kommoSubdomain: null } as Unit })).veredito, 'caiu');
  process.env.CHATWOOT_KOMMO_CORTADO_SLUGS = SLUG;
  try {
    assert.equal((await motivoJaNaoVale('cartao-no-kommo', a)).veredito, 'caiu');
  } finally {
    delete process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
  }
  assert.equal(w.kommo.consultas, 0, 'cartao-no-kommo nunca lê o Kommo');
  // falha e teto: a rodada é a conferência
  for (const d of ['falhou', 'sem-texto', 'teto']) assert.equal((await motivoJaNaoVale(d, a)).veredito, 'caiu', d);
});

test('a rodada retomada falha de novo (modelo fora do ar): UMA tentativa por mensagem, sem repetir', async () => {
  const w = mundo({ eventos: [ev('decisao', 'falhou', 11 * HORA - MIN)], sofiaFalha: true });
  const r = await varrerRetomada(w.deps);
  assert.deepEqual(r.desfechos, ['falhou']);
  assert.equal(w.publicas.length, 0);
  for (let i = 0; i < 3; i++) assert.equal((await varrerRetomada(w.deps)).retomadas, 0);
  assert.equal(w.marcas.length, 1);
});

test('kommo-indisponivel: Kommo ainda fora = não gasta; Kommo de volta (sem cartão) = retoma', async () => {
  const fora = mundo({ kommoAtende: true, eventos: [ev('decisao', 'kommo-indisponivel', 11 * HORA - MIN)], kommoFora: true });
  const r = await varrerRetomada(fora.deps);
  assert.equal(r.puladas['motivo-ainda-vale'], 1);
  assert.deepEqual([fora.marcas.length, fora.publicas.length], [0, 0]);
  esquecerDescartes(); // mesmo instante de decisão do mundo anterior
  const volta = mundo({ kommoAtende: true, eventos: [ev('decisao', 'kommo-indisponivel', 11 * HORA - MIN)] });
  assert.equal((await varrerRetomada(volta.deps)).retomadas, 1);
  assert.equal(volta.kommo.consultas, 2, 'a conferência (1) e a da própria rodada (1): é o único silêncio que ainda lê o Kommo');
});

test('SECO usa a MESMA conferência: com o cartão ainda segurando NÃO anota «retomaria»; com a trava caída, anota', async () => {
  const segura = mundo({ retomada: 'seco', kommoAtende: true, cartao: { leadId: 77 } });
  const r = await varrerRetomada(segura.deps);
  assert.equal(r.simuladas, 0);
  assert.deepEqual([segura.marcas.length, segura.simulacoes.length], [0, 0]);
  esquecerDescartes();
  const caiu = mundo({ retomada: 'seco' });
  assert.equal((await varrerRetomada(caiu.deps)).simuladas, 1);
  assert.match(caiu.simulacoes[0]!.s.motivo, /a caixa passou a não ser atendida pelo Kommo/, 'o «retomaria» diz POR QUE a trava caiu')
});

test('usa a MESMA memória da conta: rodada já andando na conversa não é duplicada', async () => {
  const w = mundo();
  w.mem.emAndamento.add(CONVERSA);
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['rodada-em-andamento'], 1);
  assert.equal(w.marcas.length, 0, 'sem marca: a próxima varredura tenta');
  assert.equal(w.leituras.conversa, 0);
});

// ── os motivos retomáveis e os que ficam de fora ───────────────────────────────────────────────────

test('os silêncios retomáveis são só os do SISTEMA; gente, tratamento, pausa e horário ficam de fora', () => {
  assert.deepEqual([...DESFECHOS_RETOMAVEIS].sort(), ['cartao-no-kommo', 'falhou', 'kommo-indisponivel', 'sem-texto', 'teto']);
  for (const nome of ['calada', 'equipe-respondeu', 'mudou', 'unidade-pausada', 'fora-do-horario', 'horario-divergente', 'preco-segurado', 'sem-telefone', 'sem-unidade', 'nota', 'desligado', 'ocupada']) {
    assert.deepEqual(candidatasDoRegistro([ev('decisao', nome, 12 * HORA)], AGORA), [], nome);
  }
  for (const nome of ['cartao-no-kommo', 'kommo-indisponivel', 'falhou', 'sem-texto']) {
    assert.equal(candidatasDoRegistro([ev('decisao', nome, 12 * HORA)], AGORA).length, 1, nome);
  }
});

test('teto: só quando o DIA da decisão já passou (o contador zerou); no mesmo dia cairia no teto de novo', () => {
  assert.equal(candidatasDoRegistro([ev('decisao', 'teto', 3 * HORA)], AGORA).length, 0, 'mesmo dia (UTC−3)');
  assert.equal(candidatasDoRegistro([ev('decisao', 'teto', 15 * HORA)], AGORA).length, 1, 'ontem à noite');
});

test('a ÚLTIMA decisão/ação é que vale: marcou, passou para a equipe, mandou o Pix ou outra decisão depois do silêncio tiram a conversa da lista', () => {
  const calou = ev('decisao', 'falhou', 12 * HORA);
  assert.equal(candidatasDoRegistro([calou], AGORA).length, 1);
  for (const tipo of ['marcou', 'equipe', 'pix']) assert.deepEqual(candidatasDoRegistro([calou, ev(tipo, null, 11 * HORA)], AGORA), [], tipo);
  assert.deepEqual(candidatasDoRegistro([calou, ev('decisao', 'equipe-respondeu', 11 * HORA)], AGORA), []);
  // ordem do array não importa
  assert.deepEqual(candidatasDoRegistro([ev('decisao', 'equipe-respondeu', 11 * HORA), calou], AGORA), []);
  // marcas da própria retomada, `ofereceu` e `alerta-parou` não são «a última coisa que a Sofia fez»
  for (const tipo of ['ofereceu', 'alerta-parou', TIPO_DA_MARCA, TIPO_DA_MARCA_SECA]) assert.equal(candidatasDoRegistro([calou, ev(tipo, 'falhou', 11 * HORA)], AGORA).length, 1, tipo);
  // `marcou` ANTES do silêncio (a rodada marcou e depois não escreveu — `sem-texto`): a candidata guarda quando agiu, para a conferência com a mensagem
  const [c] = candidatasDoRegistro([ev('marcou', null, 12 * HORA + 5 * MIN), ev('decisao', 'sem-texto', 12 * HORA)], AGORA);
  assert.equal(c!.atoEm, AGORA - (12 * HORA + 5 * MIN));
});

test('sem-texto depois de a Sofia marcar na MESMA rodada (marcou depois da mensagem): não retoma (repetir poderia duplicar o que ela gravou)', async () => {
  const w = mundo({ eventos: [ev('marcou', null, 11 * HORA - 30_000), ev('decisao', 'sem-texto', 11 * HORA - 1 * MIN)] });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['a-sofia-agiu-depois'], 1);
  // já um `marcou` ANTES da mensagem (consulta de outra conversa do mesmo paciente, dias atrás) não impede
  esquecerDescartes(); // o mesmo instante de decisão do mundo anterior
  const v = mundo({ eventos: [ev('marcou', null, 13 * HORA), ev('decisao', 'falhou', 11 * HORA - 1 * MIN)] });
  assert.equal((await varrerRetomada(v.deps)).retomadas, 1);
});

// ── o que NÃO retoma ─────────────────────────────────────────────────────────────────────────────────

const naoRetoma = async (nome: string, o: Opcoes, motivo: string) => {
  const w = mundo(o);
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas + r.simuladas, 0, `${nome}: retomou`);
  assert.equal(w.publicas.length, 0, `${nome}: mandou mensagem`);
  assert.equal(w.marcas.length, 0, `${nome}: gravou marca`);
  assert.equal(r.puladas[motivo], 1, `${nome}: motivo esperado «${motivo}», veio ${JSON.stringify(r.puladas)}`);
};

test('NÃO retoma: IA pausada na conversa', () => naoRetoma('ia pausada', { lida: { etiquetas: [ETIQUETA_PAUSA] } }, 'ja-tem-gente'));
test('NÃO retoma: conversa passada à equipe (etapa «Esperando humano»)', () => naoRetoma('passada à equipe', { lida: { attrs: { etapa: 'Esperando humano' } } }, 'ja-tem-gente'));
test('NÃO retoma: conversa passada à equipe (etiqueta)', () => naoRetoma('etiqueta', { lida: { etiquetas: ['esperando-humano'] } }, 'ja-tem-gente'));
test('NÃO retoma: paciente em tratamento', () => naoRetoma('tratamento', { lida: { attrs: { funil: 'Tratamento' } } }, 'ja-tem-gente'));
test('NÃO retoma: conversa interna (equipe falando com o número)', () => naoRetoma('interno', { lida: { interno: true } }, 'ja-tem-gente'));
test('NÃO retoma: grupo de WhatsApp', () => naoRetoma('grupo', { lida: { grupo: true } }, 'ja-tem-gente'));
test('NÃO retoma: a equipe respondeu depois (a última pública é nossa)', () => naoRetoma('equipe respondeu', { mensagens: [pac(501, 11 * HORA), nos(502, 5 * HORA)] }, 'respondida'));
test('NÃO retoma: mensagem velha demais (passou do máximo)', () =>
  naoRetoma('velha', { eventos: [ev('decisao', 'falhou', HORAS_MAXIMAS * HORA - 2 * MIN)], mensagens: [pac(501, HORAS_MAXIMAS * HORA + 30 * MIN)] }, 'velha-demais'));
test('NÃO retoma: mensagem nova demais (a rodada normal ainda está no prazo)', () =>
  naoRetoma('nova', { eventos: [ev('decisao', 'falhou', 8 * MIN)], mensagens: [pac(501, (MINUTOS_MINIMOS - 1) * MIN)] }, 'recente'));
test('NÃO retoma: sem telefone no Chatwoot', () => naoRetoma('sem telefone', { lida: { telefone: null } }, 'sem-telefone'));
test('NÃO retoma: a mensagem calada não é a última (o paciente escreveu depois e essa nunca foi julgada)', () =>
  naoRetoma('decisão de outra mensagem', { eventos: [ev('decisao', 'falhou', 12 * HORA)], mensagens: [pac(501, 12 * HORA + MIN), pac(502, 11 * HORA)] }, 'decisao-de-outra-mensagem'));
test('NÃO retoma: caixa em que a retomada não está listada', () => naoRetoma('caixa fora', { caixa: 3 }, 'caixa-sem-a-retomada'));
test('NÃO retoma: a caixa foi marcada «Sofia só equipe» DEPOIS de a varredura escolher as unidades (a corrida) — a reconferência da conversa a barra ANTES de gastar a marca; sem a marca nada muda', async () => {
  const marcarCaixa2 = () => aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: SEMENTE_PARAUAPEBAS.caixas.map((c) => (c.id === 2 ? { ...c, soEquipe: true } : c)) }]);
  const w = mundo({ caixa: 2, caixasDaUnidade: [2] });
  // `unidades()` já foi lida (a caixa 2 entrou na lista da varredura); a marca chega enquanto o Registro é lido, antes de a conversa ser conferida
  const lerRegistro = w.deps.eventos;
  w.deps.eventos = async (...a) => {
    const lido = await lerRegistro(...a);
    marcarCaixa2();
    return lido;
  };
  const r = await varrerRetomada(w.deps);
  assert.equal(r.puladas['caixa-sem-a-retomada'], 1, JSON.stringify(r.puladas));
  assert.equal(r.retomadas + r.simuladas, 0);
  assert.equal(w.marcas.length, 0, 'a marca de «já retomada» não foi gasta (24 h sem poder retomar) por uma conversa que a Sofia nunca responderia');
  assert.deepEqual(w.rodadas, [], 'nem a rodada foi disparada');
  assert.equal(w.publicas.length, 0);
  // o controle: a MESMA situação sem a marca retoma (o teste cai pelo motivo certo)
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  esquecerDescartes();
  const v = mundo({ caixa: 2, caixasDaUnidade: [2] });
  assert.equal((await varrerRetomada(v.deps)).retomadas, 1, 'sem a marca a conversa é retomada');
});
test('NÃO retoma: unidade pausada', () => naoRetoma('unidade pausada', { unidade: { pausaAte: new Date(AGORA + HORA) } as Partial<Unit> }, 'unidade-pausada'));
test('NÃO retoma: fora do horário em que a IA atende a unidade', () =>
  naoRetoma('fora do horário', { unidade: { businessHoursEnabled: true, businessHoursTimezone: 'America/Sao_Paulo', businessHoursDays: ['sat', 'sun'], businessHoursStart: 9, businessHoursEnd: 18, businessHoursByDay: null, businessHoursExpediente: null } as Partial<Unit> }, 'fora-do-horario-da-ia'));
test('NÃO retoma: a Sofia da unidade não está LIGADA (seco ou desligada)', async () => {
  await naoRetoma('sofia seca', { sofia: 'seco' }, 'sofia-nao-ligada');
  await naoRetoma('sofia desligada', { sofia: 'desligado' }, 'sofia-nao-ligada');
});
test('NÃO retoma: chave da retomada desligada na unidade', async () => {
  const w = mundo({ retomada: 'desligado' });
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.candidatas, r.retomadas, w.leituras.registro, w.leituras.conversa], [0, 0, 0, 0], 'nem lê o Registro');
});

test('NÃO retoma: já retomada (marca no Registro, real ou do seco) — no máximo 1 por conversa a cada 24 h', async () => {
  for (const tipo of [TIPO_DA_MARCA, TIPO_DA_MARCA_SECA]) {
    const marca = ev(tipo, 'cartao-no-kommo', 3 * HORA);
    // a marca seca só conta no seco; a real conta nos dois
    const w = mundo({ eventos: [ev('decisao', 'cartao-no-kommo', 11 * HORA - MIN), marca], retomada: tipo === TIPO_DA_MARCA ? 'ligado' : 'seco' });
    const r = await varrerRetomada(w.deps);
    assert.equal(r.puladas['ja-retomada'], 1, tipo);
    assert.equal(r.retomadas + r.simuladas, 0, tipo);
  }
  // marca de 25 h atrás: a janela de 24 h já passou (mas a mensagem tem 11 h, então é outra mensagem — a regra de 1 por 24 h olha só a marca)
  const velha = mundo({ eventos: [ev('decisao', 'cartao-no-kommo', 11 * HORA - MIN), ev(TIPO_DA_MARCA, 'cartao-no-kommo', 25 * HORA)] });
  assert.equal((await varrerRetomada(velha.deps)).retomadas, 1);
});

test('a marca SECA de ontem não barra a retomada quando a chave passa de seco para ligado', async () => {
  const w = mundo({ eventos: [ev('decisao', 'cartao-no-kommo', 11 * HORA - MIN), ev(TIPO_DA_MARCA_SECA, 'cartao-no-kommo', 2 * HORA)], retomada: 'ligado' });
  assert.equal((await varrerRetomada(w.deps)).retomadas, 1);
});

test('teto por varredura: no máximo POR_VARREDURA retomadas; o resto espera a próxima', async () => {
  const eventos = Array.from({ length: POR_VARREDURA + 3 }, (_, i) => ev('decisao', 'falhou', 11 * HORA - MIN - i * 1000, 3000 + i));
  // o cartão segura (a rodada cala sem responder): as 8 conversas reaproveitam as mesmas mensagens do paciente, sem que a resposta de uma tire as outras da fila
  const w = mundo({ eventos, kommoAtende: true, cartao: { leadId: 7 } });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, POR_VARREDURA);
  assert.equal(r.puladas['teto-da-varredura'], 3);
  assert.equal(w.marcas.length, POR_VARREDURA);
});

test('teto por unidade a cada 24 h: contado pelas marcas do Registro (sobrevive a deploy) e não passa de POR_UNIDADE_POR_DIA', async () => {
  const marcas = Array.from({ length: POR_UNIDADE_POR_DIA }, (_, i) => ev(TIPO_DA_MARCA, 'falhou', 2 * HORA + i * 1000, 100 + i));
  const w = mundo({ eventos: [ev('decisao', 'falhou', 11 * HORA - MIN), ...marcas] });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['teto-da-unidade-por-dia'], 1);
  assert.equal(w.publicas.length, 0);
  // uma a menos: passa
  const w2 = mundo({ eventos: [ev('decisao', 'falhou', 11 * HORA - MIN), ...marcas.slice(1)] });
  assert.equal((await varrerRetomada(w2.deps)).retomadas, 1);
});

test('teto de leituras: no máximo LEITURAS_POR_VARREDURA conversas lidas no Chatwoot por varredura', async () => {
  const eventos = Array.from({ length: LEITURAS_POR_VARREDURA + 10 }, (_, i) => ev('decisao', 'falhou', 11 * HORA - MIN - i * 1000, 3000 + i));
  const w = mundo({ eventos, lida: { etiquetas: [ETIQUETA_PAUSA] } }); // todas descartadas: só lê
  const r = await varrerRetomada(w.deps);
  assert.equal(r.lidas, LEITURAS_POR_VARREDURA);
  assert.equal(r.puladas['limite-de-leituras'], 10);
});

test('a conversa descartada não é relida a cada varredura (1 h); a de leitura que FALHOU espera 10 min e tenta de novo', async () => {
  const w = mundo({ lida: { etiquetas: [ETIQUETA_PAUSA] } });
  await varrerRetomada(w.deps);
  await varrerRetomada(w.deps);
  assert.equal(w.leituras.conversa, 1);
  esquecerDescartes();
  const f = mundo({ falha: { conversa: true } });
  const r1 = await varrerRetomada(f.deps);
  assert.equal(r1.puladas['leitura-falhou'], 1);
  const r2 = await varrerRetomada(f.deps);
  assert.equal(f.leituras.conversa, 1, 'não gasta a leitura de novo na mesma hora do relógio');
  assert.equal(r2.puladas['ja-conferida'], 1);
  // 11 minutos depois: tenta de novo (e o Chatwoot voltou)
  f.deps.agora = () => AGORA + 11 * MIN;
  await varrerRetomada(f.deps);
  assert.equal(f.leituras.conversa, 2);
});

test('a mesma conversa que sempre falha na leitura não come o orçamento de leituras das candidatas seguintes', async () => {
  const eventos = Array.from({ length: LEITURAS_POR_VARREDURA }, (_, i) => ev('decisao', 'falhou', 15 * HORA - MIN - i * 1000, 3000 + i));
  const w = mundo({ eventos: [...eventos, ev('decisao', 'falhou', 11 * HORA - MIN, 9999)], falha: { conversa: true } });
  const r1 = await varrerRetomada(w.deps);
  assert.equal(r1.lidas, LEITURAS_POR_VARREDURA);
  assert.equal(r1.puladas['limite-de-leituras'], 1, 'a candidata nova ficou para a próxima');
  const r2 = await varrerRetomada(w.deps);
  assert.equal(r2.lidas, 1, 'as 40 que falharam esperam 10 min; a nova é lida');
});

test('NÃO retoma: o último áudio do paciente nunca foi transcrito (a rodada só veria «[áudio]»)', () =>
  naoRetoma('áudio sem transcrição', { mensagens: [pac(501, 11 * HORA, { content: '', attachments: [{ file_type: 'audio' }] })] }, 'audio-sem-transcricao'));

test('o áudio JÁ transcrito (nota privada com a marca) é retomado normalmente', async () => {
  const nota = { id: 777, message_type: 1, private: true, content: '🎙️ Transcrição do áudio\n\n«quero marcar uma consulta»', content_attributes: { dd_transcricao_de: 501 }, created_at: Math.floor((AGORA - 11 * HORA + 5000) / 1000) };
  const w = mundo({ mensagens: [pac(501, 11 * HORA, { content: '', attachments: [{ file_type: 'audio' }] }), nota] });
  assert.equal((await varrerRetomada(w.deps)).retomadas, 1);
});

test('a pausa da unidade é conferida de novo a cada conversa (uma rodada leva segundos: a recepção pode pausar no meio da varredura)', async () => {
  const eventos = [ev('decisao', 'falhou', 11 * HORA - MIN, 3000), ev('decisao', 'falhou', 11 * HORA - 2 * MIN, 3001)];
  const w = mundo({ eventos, kommoAtende: true, cartao: { leadId: 7 }, unidade: { pausaDesde: new Date(AGORA + MIN), pausaAte: new Date(AGORA + HORA) } as Partial<Unit> });
  let relogio = AGORA;
  w.deps.agora = () => relogio;
  const rodar = w.deps.rodar;
  w.deps.rodar = async (m, c) => {
    relogio += 2 * MIN; // a 1ª rodada demorou: a pausa agendada já começou
    return rodar(m, c);
  };
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 1);
  assert.equal(r.puladas['unidade-pausada'], 1);
});

// ── falhou a leitura: calar é o lado seguro ──────────────────────────────────────────────────────────

test('leitura do Chatwoot que falha (conversa ou mensagens) = não retoma e não grava marca', async () => {
  for (const falha of [{ conversa: true }, { mensagens: true }]) {
    const w = mundo({ falha });
    const r = await varrerRetomada(w.deps);
    assert.equal(r.retomadas, 0, JSON.stringify(falha));
    assert.equal(w.marcas.length, 0);
    assert.equal(w.publicas.length, 0);
  }
  const semCaixa = mundo({ caixa: null });
  assert.equal((await varrerRetomada(semCaixa.deps)).retomadas, 0, 'o Chatwoot não disse a caixa');
  assert.equal(semCaixa.marcas.length, 0);
});

test('leitura do Registro que falha = não retoma nada (nem lê o Chatwoot)', async () => {
  const w = mundo({ falha: { registro: true } });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.semRegistro, true);
  assert.equal(r.retomadas, 0);
  assert.equal(w.leituras.conversa, 0);
});

test('Registro que não deu para gravar a marca = não retoma (a marca vem ANTES da rodada)', async () => {
  const w = mundo({ falha: { marca: true } });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['marca-nao-gravou'], 1);
  assert.equal(w.publicas.length, 0);
  assert.deepEqual(w.rodadas, []);
});

// ── seco ─────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: decide, anota «retomaria» (motivo e idade, sem telefone, nome nem texto) e NÃO roda a rodada, não manda nada, não mexe em nada', async () => {
  const w = mundo({ retomada: 'seco' });
  let tocou = 0;
  const portas = w.portas as any;
  for (const nome of ['publica', 'nota', 'passarParaEquipe', 'comecarAtendimento', 'encerrarAtendimento', 'abrirParaEquipe', 'gravarEtapa', 'sofia']) {
    const antes = portas[nome];
    if (antes) portas[nome] = async (...a: unknown[]) => (tocou++, antes(...a));
  }
  const r = await varrerRetomada(w.deps);
  assert.equal(r.simuladas, 1);
  assert.equal(r.retomadas, 0);
  assert.equal(tocou, 0, 'nenhuma porta de escrita/envio foi chamada');
  assert.deepEqual(w.rodadas, []);
  assert.equal(w.publicas.length, 0);
  assert.deepEqual(w.marcas.map((m) => m.tipo), [TIPO_DA_MARCA_SECA]);
  assert.equal(w.simulacoes.length, 1);
  const s = w.simulacoes[0]!;
  assert.equal(s.automacao, 'chatwoot-sofia-retomada');
  assert.equal(s.s.acao, 'mandaria');
  assert.match(s.s.motivo, /retomaria: a Sofia calou por «cartao-no-kommo» \(a caixa passou a não ser atendida pelo Kommo\) e a mensagem do paciente tem 660 min/);
  assert.ok(!/\+55|Inventado|texto do paciente/.test(JSON.stringify([s, w.marcas])));
  // a varredura seguinte não anota de novo (a marca seca já está no Registro)
  const r2 = await varrerRetomada(w.deps);
  assert.equal(r2.simuladas, 0);
  assert.equal(w.simulacoes.length, 1);
});

test('SECO: mesmos portões do ligado (conversa pausada, mensagem velha…) e o mesmo teto por varredura', async () => {
  const pausada = mundo({ retomada: 'seco', lida: { etiquetas: [ETIQUETA_PAUSA] } });
  assert.equal((await varrerRetomada(pausada.deps)).simuladas, 0);
  const eventos = Array.from({ length: POR_VARREDURA + 2 }, (_, i) => ev('decisao', 'falhou', 11 * HORA - MIN - i * 1000, 3000 + i));
  const muitas = mundo({ retomada: 'seco', eventos });
  assert.equal((await varrerRetomada(muitas.deps)).simuladas, POR_VARREDURA);
});

// ── deploy no meio ───────────────────────────────────────────────────────────────────────────────────

test('deploy no meio da rodada: o servidor novo (memória zerada) lê a marca no Registro e NÃO retoma de novo', async () => {
  const w = mundo({ cartao: null });
  // a rodada morre no meio (o processo caiu depois da marca): nada saiu
  w.deps.rodar = async () => {
    throw new Error('processo morto');
  };
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 1);
  assert.deepEqual(r.desfechos, ['erro']);
  assert.equal(w.publicas.length, 0);
  // servidor novo: memória de descartes e da conta zeradas, o Registro é o mesmo
  esquecerDescartes();
  const novo = { ...w.deps, rodar: async () => (assert.fail('retomou de novo') as never) };
  const r2 = await varrerRetomada(novo);
  assert.equal(r2.retomadas, 0);
  assert.equal(r2.puladas['ja-retomada'], 1);
  assert.equal(w.marcas.length, 1);
});

test('duas varreduras seguidas sobre a mesma conversa respondem UMA vez', async () => {
  const w = mundo();
  await Promise.all([varrerRetomada(w.deps), varrerRetomada(w.deps)]);
  await varrerRetomada(w.deps);
  assert.equal(w.publicas.length, 1);
});

// ── a lista por caixa ────────────────────────────────────────────────────────────────────────────────

const comLista = (automacoes: readonly string[] | null): ConfigChatwootUnidade => ({
  ...SEMENTE_PARAUAPEBAS,
  caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: '5550001112223334', wabaId: '7770001112223334', ...(automacoes ? { automacoes } : {}) }],
});

test('por caixa: sem lista a caixa participa; caixa com lista só participa se a retomada está nela (e a Sofia também)', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  const sem = unidadesDaRetomada().find((u) => u.slug === SLUG);
  assert.ok(sem && sem.caixas.has(2) && sem.caixas.has(3), 'as caixas sem lista (2 e 3) participam');
  assert.ok(!sem!.caixas.has(4), 'a de histórico não fala com paciente');

  aplicarConfigs([comLista(['chatwoot-ia', 'chatwoot-contexto-paciente'])]);
  assert.ok(!unidadesDaRetomada().find((u) => u.slug === SLUG)!.caixas.has(10), 'caixa 10 só com a Sofia e o contexto: sem retomada');
  aplicarConfigs([comLista(['chatwoot-ia', 'chatwoot-sofia-retomada'])]);
  assert.ok(unidadesDaRetomada().find((u) => u.slug === SLUG)!.caixas.has(10), 'caixa 10 com a retomada na lista');
  aplicarConfigs([comLista(['chatwoot-sofia-retomada'])]);
  assert.ok(!unidadesDaRetomada().find((u) => u.slug === SLUG)!.caixas.has(10), 'só a retomada, sem a Sofia na caixa: não há quem retome');
});

// ── conversa resolvida / «Perdido» ───────────────────────────────────────────────────────────────────

test('NÃO retoma: conversa que a equipe já resolveu (ou adiou, ou de status desconhecido) — nem responde nem reabre', async () => {
  for (const status of ['resolved', 'snoozed', null, 'algo-novo']) {
    esquecerDescartes();
    const w = mundo({ status });
    const r = await varrerRetomada(w.deps);
    assert.equal(r.retomadas, 0, String(status));
    assert.equal(r.puladas['conversa-encerrada'], 1, String(status));
    assert.deepEqual([w.publicas, w.abriu, w.marcas, w.notas], [[], [], [], []], String(status));
  }
  for (const status of ['open', 'pending']) {
    esquecerDescartes();
    assert.equal((await varrerRetomada(mundo({ status }).deps)).retomadas, 1, status);
  }
});

test('NÃO retoma: conversa em «Perdido» (nem responde, nem o resgate move Perdido → Resgate sem o paciente ter voltado)', async () => {
  const w = mundo({ lida: { attrs: { etapa: 'Perdido', motivo_nao_agendamento: 'Preço' } } });
  let etapa = 0;
  (w.portas as any).gravarEtapa = async () => void etapa++;
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['em-perdido'], 1);
  assert.deepEqual([w.publicas, w.marcas, w.abriu, etapa], [[], [], [], 0]);
});

test('sem-texto em rodada que GRAVOU algo (detalhe «gravou»): não retoma (cancelar_consulta e cadastrar_paciente não deixam outro rastro no Registro)', () => {
  const c = (detalhe: string | null) => candidatasDoRegistro([{ ...ev('decisao', 'sem-texto', 12 * HORA), detalhe }], AGORA).length;
  assert.equal(c(DETALHE_GRAVOU), 0);
  assert.equal(c(null), 1);
});

// ── dois processos, liderança ────────────────────────────────────────────────────────────────────────

test('DOIS processos (memórias diferentes) varrendo juntos, com o POST ao Chatwoot lento: UMA mensagem ao paciente, uma marca', async () => {
  const w = mundo({ latenciaPostMs: 300 });
  const [a, b] = await Promise.all([varrerRetomada(w.deps), varrerRetomada(w.outroProcesso())]);
  assert.equal(w.publicas.length, 1);
  assert.equal(w.marcas.length, 1);
  assert.equal(a.retomadas + b.retomadas, 1);
  assert.equal(a.puladas['ja-retomada'] ?? b.puladas['ja-retomada'], 1, 'o segundo viu a marca do primeiro na transação');
});

test('quem perdeu a liderança dos workers não retoma (conferido antes de reservar a conversa)', async () => {
  const w = mundo({ lider: false });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 0);
  assert.equal(r.puladas['sem-lideranca'], 1);
  assert.deepEqual([w.marcas, w.publicas, w.rodadas], [[], [], []]);
});

test('marcarComTrava: lock da unidade e da (unidade, conversa) ANTES de ler a marca, e só grava se nada barra', async () => {
  const chamadas: string[] = [];
  let achou: { id: string } | null = null;
  let quantas = 0;
  const db: BancoDaMarca = {
    $transaction: async (fn) =>
      fn({
        $executeRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => void chamadas.push(`lock ${strings.join('?')} ${String(v[0])}`),
        sofiaEvento: {
          findFirst: async (a) => (chamadas.push(`find ${a.where.tipo.in.join('+')}`), achou),
          count: async () => (chamadas.push('count'), quantas),
          create: async (a) => void chamadas.push(`create ${a.data.tipo} ${a.data.detalhe}`),
        },
      }),
  };
  const m = { slug: SLUG, conversa: CONVERSA, tipo: TIPO_DA_MARCA, nome: 'falhou', detalhe: '501|11min|cx10' };
  assert.equal(await marcarComTrava(db, m, AGORA), 'gravada');
  // a trava da UNIDADE vem primeiro (o teto de 30 por dia vale entre conversas), depois a da conversa
  assert.match(chamadas[0]!, /^lock SELECT pg_advisory_xact_lock\(hashtext\(\?\)\) chatwoot-sofia-retomada:doutor-hernia-parauapebas$/);
  assert.match(chamadas[1]!, /^lock SELECT pg_advisory_xact_lock\(hashtext\(\?\)\) chatwoot-sofia-retomada:doutor-hernia-parauapebas:2803$/);
  assert.deepEqual(chamadas.slice(2), ['find retomada', 'count', 'create retomada 501|11min|cx10']);
  // outro processo já marcou nas últimas 24 h: não grava
  chamadas.length = 0;
  achou = { id: 'x' };
  assert.equal(await marcarComTrava(db, m, AGORA), 'ja-retomada');
  assert.ok(!chamadas.some((c) => c.startsWith('create')));
  // teto da unidade
  chamadas.length = 0;
  achou = null;
  quantas = POR_UNIDADE_POR_DIA;
  assert.equal(await marcarComTrava(db, m, AGORA), 'teto-da-unidade-por-dia');
  assert.ok(!chamadas.some((c) => c.startsWith('create')));
  // no seco a marca REAL também barra; a seca só barra o seco
  chamadas.length = 0;
  quantas = 0;
  await marcarComTrava(db, { ...m, tipo: TIPO_DA_MARCA_SECA }, AGORA);
  assert.equal(chamadas[2], 'find retomada+retomada-seco');
});

test('o banco falha ao marcar: não retoma', async () => {
  const w = mundo({ falha: { marca: true } });
  assert.equal((await varrerRetomada(w.deps)).retomadas, 0);
});

// ── a chave muda no meio da varredura ────────────────────────────────────────────────────────────────

test('a chave passa de SECO para DESLIGADO no meio da varredura: nada é mandado, nada é reservado, nada é anotado', async () => {
  // leituras da chave: filtro das unidades, início da conversa, antes da marca, depois da marca
  const w = mundo({ estados: ['seco', 'desligado'] });
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.retomadas, r.simuladas, w.publicas.length, w.marcas.length, w.rodadas.length, w.simulacoes.length], [0, 0, 0, 0, 0, 0]);
  assert.equal(r.puladas['chave-desligada'], 1);
  assert.equal(w.leituras.conversa, 0, 'nem lê o Chatwoot');
});

test('a chave é desligada DEPOIS das leituras e ANTES de reservar (ou logo depois da reserva): só roda se for exatamente «ligado»', async () => {
  const antes = mundo({ estados: ['ligado', 'ligado', 'desligado'] });
  const a = await varrerRetomada(antes.deps);
  assert.deepEqual([a.retomadas, antes.marcas.length, antes.publicas.length], [0, 0, 0]);
  assert.equal(a.puladas['chave-desligada'], 1);
  esquecerDescartes();
  const depois = mundo({ estados: ['ligado', 'ligado', 'ligado', 'desligado'] });
  const b = await varrerRetomada(depois.deps);
  assert.deepEqual([b.retomadas, depois.publicas.length, depois.rodadas.length], [0, 0, 0], 'a reserva já foi gasta, mas nada é mandado');
  assert.equal(b.puladas['chave-mudou'], 1);
  esquecerDescartes();
  const seco = mundo({ estados: ['seco', 'seco', 'seco', 'desligado'] });
  const c = await varrerRetomada(seco.deps);
  assert.deepEqual([c.simuladas, seco.simulacoes.length, seco.publicas.length], [0, 0, 0]);
  // e de seco para LIGADO no meio: a marca é a do modo lido na hora de reservar e a rodada NÃO sai (a chave mudou entre as leituras)
  esquecerDescartes();
  const virou = mundo({ estados: ['seco', 'seco', 'seco', 'ligado'] });
  const d = await varrerRetomada(virou.deps);
  assert.deepEqual([d.retomadas, d.simuladas, virou.publicas.length], [0, 0, 0]);
  assert.equal(virou.marcas[0]?.tipo, TIPO_DA_MARCA_SECA);
});

// ── a pausa da unidade: só adia, e depois que acaba a conversa continua de fora ───────────────────────

test('pausa da unidade que ACABA antes da varredura seguinte: a conversa continua de fora (a Sofia não responde sozinha quando a pausa acaba)', async () => {
  const T0 = AGORA - 11 * HORA;
  // a Sofia falhou às T0+1min; a recepção pausa a unidade de T0+5min a T0+10h; depois a pausa termina
  const w = mundo({ eventos: [ev('decisao', 'falhou', 11 * HORA - MIN)], unidade: { pausaDesde: new Date(T0 + 5 * MIN), pausaAte: new Date(T0 + 10 * HORA) } as Partial<Unit> });
  const linha: string[] = [];
  for (w.rel.t = T0 + 5 * MIN; w.rel.t <= T0 + 20 * HORA; w.rel.t += 5 * MIN) {
    const r = await varrerRetomada(w.deps);
    if (r.desfechos.length) linha.push(`+${Math.round((w.rel.t - T0) / MIN)}min:${r.desfechos.join(',')}`);
  }
  assert.equal(w.publicas.length, 0, `não responde depois da pausa; linha do tempo: ${linha.join(' ')}`);
  assert.deepEqual([w.rodadas.length, w.marcas.length], [0, 0]);
  assert.equal(w.adiadas.length, 1, 'anotada UMA vez (sem rodar nada), não a cada varredura');
  assert.ok(!/\+55|Inventado|texto do paciente/.test(JSON.stringify(w.adiadas)));
});

test('a pausa JÁ tinha acabado quando a varredura viu a conversa (começou e terminou entre duas varreduras): também fica de fora', async () => {
  const w = mundo({ unidade: { pausaDesde: new Date(AGORA - 5 * HORA), pausaAte: new Date(AGORA - 2 * HORA) } as Partial<Unit> }); // a decisão é de ~11 h atrás
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.retomadas, w.publicas.length, w.adiadas.length], [0, 0, 1]);
  // pausa que acabou ANTES da decisão não conta
  esquecerDescartes();
  const antiga = mundo({ unidade: { pausaDesde: new Date(AGORA - 30 * HORA), pausaAte: new Date(AGORA - 20 * HORA) } as Partial<Unit> });
  assert.equal((await varrerRetomada(antiga.deps)).retomadas, 1);
});

test('a marca da pausa SOBREVIVE ao deploy (servidor novo, memória zerada, unidade já sem pausa): nem lê o Chatwoot; mensagem NOVA do paciente (decisão mais nova) volta a valer', async () => {
  const eventos = [ev('decisao', 'falhou', 11 * HORA - MIN), ev(TIPO_DA_MARCA_PAUSADA, 'unidade-pausada', 9 * HORA)];
  const w = mundo({ eventos }); // unidade SEM pausa agora
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.retomadas, r.puladas['adiada-pela-pausa'], w.leituras.conversa, w.publicas.length], [0, 1, 0, 0]);
  // o paciente escreveu de novo (há 30 min) e a Sofia calou de novo: decisão MAIS NOVA que a marca
  esquecerDescartes();
  const nova = mundo({
    eventos: [...eventos, ev('decisao', 'falhou', 30 * MIN - MIN)],
    mensagens: [pac(501, 11 * HORA), pac(502, 30 * MIN)],
  });
  assert.equal((await varrerRetomada(nova.deps)).retomadas, 1);
  assert.deepEqual(pausadasDoRegistro(eventos).get(`${SLUG}|${CONVERSA}`), AGORA - 9 * HORA);
});

test('pausouDesde: só vale a janela que se sobrepõe ao período entre a decisão e agora', () => {
  const d = (ms: number) => new Date(ms);
  assert.equal(pausouDesde({ pausaDesde: null, pausaAte: null }, AGORA - HORA, AGORA), false);
  assert.equal(pausouDesde({ pausaDesde: d(AGORA - 3 * HORA), pausaAte: d(AGORA - 2 * HORA) }, AGORA - 5 * HORA, AGORA), true);
  assert.equal(pausouDesde({ pausaDesde: d(AGORA - 9 * HORA), pausaAte: d(AGORA - 8 * HORA) }, AGORA - 5 * HORA, AGORA), false, 'acabou antes da decisão');
  assert.equal(pausouDesde({ pausaDesde: d(AGORA + HORA), pausaAte: d(AGORA + 2 * HORA) }, AGORA - 5 * HORA, AGORA), false, 'agendada para depois');
  assert.equal(pausouDesde({ pausaDesde: null, pausaAte: d(AGORA + HORA) }, AGORA - 5 * HORA, AGORA), true);
});

test('o banco não gravou a marca da pausa: a conversa fica fora nesta varredura (a pausa vale), sem lançar', async () => {
  const w = mundo({ unidade: { pausaAte: new Date(AGORA + HORA) } as Partial<Unit> });
  w.deps.adiar = async () => {
    throw new Error('banco fora');
  };
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.retomadas, r.puladas['unidade-pausada'], w.publicas.length], [0, 1, 0]);
});

// ── nota privada de gente depois da mensagem ─────────────────────────────────────────────────────────

test('nota PRIVADA de gente depois da mensagem do paciente: a equipe está cuidando, não se responde por cima; nota nossa (prefixo ou usuário da integração) não conta', async () => {
  const depois = Math.floor((AGORA - 10 * HORA) / 1000);
  const humana = { id: 600, message_type: 1, private: true, content: 'liguei para ela, aguardando retorno', sender: { id: 9, type: 'user' }, created_at: depois };
  const w = mundo({ mensagens: [pac(501, 11 * HORA), humana] });
  const r = await varrerRetomada(w.deps);
  assert.deepEqual([r.retomadas, r.puladas['nota-da-equipe'], w.publicas.length, w.marcas.length], [0, 1, 0, 0]);
  // nota da integração: prefixo conhecido
  esquecerDescartes();
  const nossa = mundo({ mensagens: [pac(501, 11 * HORA), { ...humana, content: '⏸ Sofia NÃO responde aqui: ...', sender: { id: 3, type: 'user' } }] });
  assert.equal((await varrerRetomada(nossa.deps)).retomadas, 1);
  // usuário que a memória da conta já sabe ser da integração
  esquecerDescartes();
  const doUsuario = mundo({ mensagens: [pac(501, 11 * HORA), { ...humana, content: 'texto sem prefixo conhecido', sender: { id: 3, type: 'user' } }] });
  doUsuario.mem.usuariosDaIntegracao.add(3);
  assert.equal((await varrerRetomada(doUsuario.deps)).retomadas, 1);
  // notas de SISTEMA com outro prefixo (origem do anúncio, agenda da franquia, pausa da IA): não são gente
  for (const texto of ['📣 Veio do anúncio «Hérnia»', '📅 Agenda da franquia: ...', '⏸ IA pausada nesta conversa — alguém', 'Atribuída pelo rodízio do turno']) {
    esquecerDescartes();
    const sistema = mundo({ mensagens: [pac(501, 11 * HORA), { ...humana, content: texto, sender: { id: 3, type: 'user' } }] });
    assert.equal((await varrerRetomada(sistema.deps)).retomadas, 1, texto);
  }
  // nota ANTES da mensagem do paciente não conta
  esquecerDescartes();
  const antes = mundo({ mensagens: [{ ...humana, created_at: Math.floor((AGORA - 12 * HORA) / 1000) }, pac(501, 11 * HORA)] });
  assert.equal((await varrerRetomada(antes.deps)).retomadas, 1);
  assert.equal(notaDeGenteDepois([{ private: false, created_at: depois + 5 }], depois - 5, new Set()), false, 'pública não é nota');
  assert.equal(notaDeGenteDepois([{ private: true, message_type: 2, content: 'x', created_at: depois + 5 }], depois - 5, new Set()), false, 'atividade do sistema não é gente');
});

// ── a nota 🔔 do «demora» e o dono do token ─────────────────────────────────────────────────────────

/** o formato real da nota do «demora» (nome fictício) */
const NOTA_DEMORA = '🔔 [@Fulana] ⏰ Paciente Inventado está esperando resposta há 10 min';
const DEPOIS = Math.floor((AGORA - 10 * HORA) / 1000);
const nota = (content: string, remetente: number | null) => ({ id: 700 + (remetente ?? 0), message_type: 1, private: true, content, ...(remetente === null ? {} : { sender: { id: remetente, type: 'user' } }), created_at: DEPOIS });
/** os 3 desfechos que NÃO deixam nota própria (a Sofia não escreve nada quando cala por eles): é só a nota do demora que está na conversa */
const SEM_NOTA_PROPRIA = [
  { nome: 'teto', eventos: [ev('decisao', 'teto', 15 * HORA)], mensagens: (n: any[]) => [pac(501, 16 * HORA), ...n.map((x) => ({ ...x, created_at: Math.floor((AGORA - 15.5 * HORA) / 1000) }))] },
  { nome: 'kommo-indisponivel', eventos: [ev('decisao', 'kommo-indisponivel', 11 * HORA - MIN)], mensagens: (n: any[]) => [pac(501, 11 * HORA), ...n] },
  { nome: 'sem-texto', eventos: [ev('decisao', 'sem-texto', 11 * HORA - MIN)], mensagens: (n: any[]) => [pac(501, 11 * HORA), ...n] },
];

test('nota 🔔 do «demora» (formato real) depois da mensagem: NÃO é gente — teto, kommo-indisponivel e sem-texto retomam; nota de gente continua barrando (com o dono do token e sem ele)', async () => {
  for (const d of SEM_NOTA_PROPRIA) {
    for (const modo of ['sem /profile (prefixos)', 'dono do token = 3'] as const) {
      const rodar = async (notas: any[], quem: 'x') => {
        esquecerDescartes();
        const w = mundo({ eventos: [...d.eventos], mensagens: d.mensagens(notas) });
        if (modo === 'dono do token = 3') w.portas.donoDoToken = async () => 3;
        return { r: await varrerRetomada(w.deps), w, quem };
      };
      const sem = await rodar([], 'x');
      assert.equal(sem.r.retomadas, 1, `${d.nome} ${modo}: sem nota`);
      const demora = await rodar([nota(NOTA_DEMORA, 3)], 'x');
      assert.equal(demora.r.retomadas, 1, `${d.nome} ${modo}: com a nota do demora (${JSON.stringify(demora.r.puladas)})`);
      const gente = await rodar([nota('liguei para ela, aguardando retorno', 9)], 'x');
      assert.equal(gente.r.retomadas, 0, `${d.nome} ${modo}: com nota de gente`);
      assert.equal(gente.r.puladas['nota-da-equipe'], 1);
    }
  }
});

test('dono do token conhecido: a nota é nossa pelo REMETENTE (qualquer prefixo) e de gente quando o remetente é outro (mesmo com prefixo de sistema); sem o dono, o que não se reconhece é gente', () => {
  const dep = DEPOIS - 5;
  const nossos = new Set<number>();
  assert.equal(notaDeGenteDepois([nota('texto qualquer sem prefixo', 3)], dep, nossos, 3), false, 'prefixo desconhecido, mas é o dono do token');
  assert.equal(notaDeGenteDepois([nota(NOTA_DEMORA, 9)], dep, nossos, 3), true, 'gente imitando o prefixo');
  assert.equal(notaDeGenteDepois([nota('📅 Agenda da franquia: combinei com ela', 9)], dep, nossos, 3), true, '📅 escrito por gente');
  assert.equal(notaDeGenteDepois([nota('📣 Veio do anúncio «X»', 9)], dep, nossos, 3), true, '📣 escrito por gente');
  assert.equal(notaDeGenteDepois([nota('📣 Veio do anúncio «X»', null)], dep, nossos, 3), true, 'sem remetente = não é o dono: calar');
  // o /profile falhou: cai nos prefixos
  assert.equal(notaDeGenteDepois([nota(NOTA_DEMORA, 3)], dep, nossos, null), false);
  assert.equal(notaDeGenteDepois([nota('texto sem prefixo', 3)], dep, nossos, null), true, 'na dúvida, cala');
});

test('o dono do token vem do /profile, é lido UMA vez por processo e guardado; falha não fica guardada para sempre', async () => {
  let chamadas = 0;
  let resposta: { ok: boolean; id?: number } = { ok: true, id: 42 };
  let relogio = AGORA;
  const fetchFalso = (async (url: string) => {
    chamadas++;
    assert.match(String(url), /\/api\/v1\/profile$/);
    return { ok: resposta.ok, json: async () => ({ id: resposta.id }) };
  }) as unknown as typeof fetch;
  const ctx = criarContextoChatwoot({ url: 'https://chatwoot.exemplo.invalid', conta: 1, token: 'token-inventado' }, { fetch: fetchFalso, agora: () => relogio });
  const portas = portasReais(ctx, { tokenRobo: null });
  assert.equal(await portas.donoDoToken!(), 42);
  assert.equal(await portas.donoDoToken!(), 42);
  assert.equal(chamadas, 1, 'lido uma vez');
  // falha: devolve null, não repete a cada chamada, tenta de novo daqui a 5 min
  const ctx2 = criarContextoChatwoot({ url: 'https://chatwoot.exemplo.invalid', conta: 1, token: 'token-inventado' }, { fetch: fetchFalso, agora: () => relogio });
  const p2 = portasReais(ctx2, { tokenRobo: null });
  chamadas = 0;
  resposta = { ok: false };
  assert.equal(await p2.donoDoToken!(), null);
  assert.equal(await p2.donoDoToken!(), null);
  assert.equal(chamadas, 1);
  relogio += 6 * MIN;
  resposta = { ok: true, id: 7 };
  assert.equal(await p2.donoDoToken!(), 7);
  assert.equal(chamadas, 2);
});

// ── caixa por caixa: a leitura barata ─────────────────────────────────────────────────────────────────

test('cartao-no-kommo com OUTRA caixa da unidade na chave (Parauapebas hoje: a 10 na chave, a 3 presa): 1 GET por hora (só a caixa), 0 no Kommo; a conversa e as mensagens nem são lidas', async () => {
  const w = mundo({ kommoAtende: true, caixa: 3, caixasDaUnidade: [3, 10], cartao: { leadId: 77 } });
  process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = `${SLUG}:10`;
  const T0 = AGORA - 11 * HORA;
  for (w.rel.t = T0 + 20 * MIN; w.rel.t < T0 + 2 * HORA; w.rel.t += 5 * MIN) assert.equal((await varrerRetomada(w.deps)).retomadas, 0);
  assert.deepEqual([w.leituras.caixa, w.leituras.conversa, w.leituras.mensagens, w.kommo.consultas, w.marcas.length], [2, 0, 0, 0, 0], '1 leitura da caixa por hora (2 horas medidas), nada mais');
  // a caixa 3 entra na chave: lê tudo, responde
  process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = `${SLUG}:10,${SLUG}:3`;
  w.rel.t = T0 + 3 * HORA;
  assert.equal((await varrerRetomada(w.deps)).retomadas, 1);
});

test('LIMITE DECLARADO: pausa encerrada À MÃO antes de qualquer varredura ver a conversa → a conversa é retomada (`retomar()` zera pausaDesde/pausaAte); a que expira sozinha fica de fora', async () => {
  const T0 = AGORA - 11 * HORA;
  const decisao = [ev('decisao', 'falhou', 11 * HORA - MIN)];
  // a recepção pausou das +6 às +8 min e a varredura só enxerga a conversa a partir dos +10 min (candidata com ~8 min de idade)
  const expirou = mundo({ eventos: [...decisao], unidade: { pausaDesde: new Date(T0 + 6 * MIN), pausaAte: new Date(T0 + 8 * MIN) } as Partial<Unit> });
  expirou.rel.t = T0 + 10 * MIN;
  const a = await varrerRetomada(expirou.deps);
  assert.deepEqual([a.retomadas, expirou.publicas.length, expirou.adiadas.length], [0, 0, 1], 'pausa que expirou sozinha: anotada, 0 envios');
  esquecerDescartes();
  // a MESMA pausa encerrada à mão: `retomar()` deixa as duas colunas nulas, e não sobra nada para ver
  const aMao = mundo({ eventos: [...decisao], unidade: { pausaDesde: null, pausaAte: null } as Partial<Unit> });
  aMao.rel.t = T0 + 10 * MIN;
  const b = await varrerRetomada(aMao.deps);
  assert.deepEqual([b.retomadas, aMao.publicas.length, aMao.adiadas.length], [1, 1, 0], 'limite declarado: a pausa encerrada à mão não deixa rastro; se `retomar()` passar a deixar, este teste deve mudar para 0 envios');
});
