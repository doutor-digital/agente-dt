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
import { novaMemoriaDaIa, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';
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
  TIPO_DA_MARCA,
  TIPO_DA_MARCA_SECA,
  varrerRetomada,
  type DepsDaRetomada,
  type EventoDoRegistro,
} from './chatwoot-sofia-retomada.js';
import { unidadesDaRetomada } from './chatwoot-sofia-retomada-worker.js';

const SLUG = 'doutor-hernia-parauapebas';
/** quarta-feira, 12h em São Paulo — injetado em tudo: nada aqui lê o relógio real */
const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0);
const MIN = 60_000;
const HORA = 3_600_000;
const CONVERSA = 2803;
const CAIXA = 10;

afterEach(() => {
  esquecerDescartes();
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
  /** o cartão do Kommo que segura a Sofia; null = trava caída */
  cartao?: { leadId: number } | null;
  caixasDaUnidade?: number[];
  falha?: { conversa?: boolean; mensagens?: boolean; registro?: boolean; marca?: boolean };
}

function mundo(o: Opcoes = {}) {
  const registro: EventoDoRegistro[] = o.eventos ?? [ev('decisao', 'cartao-no-kommo', 11 * HORA - 1 * MIN)];
  const mensagens: any[] = o.mensagens ?? [pac(501, 11 * HORA)];
  const publicas: Array<{ conversa: number; texto: string }> = [];
  const notas: string[] = [];
  const simulacoes: Array<{ unitId: string; automacao: string; s: any }> = [];
  const marcas: Array<{ tipo: string; nome: string; detalhe: string }> = [];
  const leituras = { conversa: 0, caixa: 0, mensagens: 0, registro: 0 };
  const rodadas: string[] = [];
  const mem = novaMemoriaDaIa();
  const unit = { id: 'u1', slug: SLUG, businessHoursEnabled: false, ...o.unidade } as unknown as Unit;
  const lida: ConversaLida = { id: CONVERSA, nome: 'Paciente Inventado', telefone: '+5500000000000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o.lida };
  let cartao = o.cartao === undefined ? null : o.cartao;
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
      publicas.push({ conversa, texto });
      mensagens.push(nos(900 + publicas.length, 0)); // a resposta aparece na conversa
      return { usuario: 3 };
    },
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => '',
    conversa: async () => {
      leituras.conversa++;
      if (o.falha?.conversa) throw new Error('Chatwoot fora');
      return lida;
    },
    caixaDaConversa: async () => {
      leituras.caixa++;
      return o.caixa === undefined ? CAIXA : o.caixa;
    },
    cartaoNoKommo: async () => cartao,
    sofia: async () => ({ resposta: 'Olá! Vi sua mensagem e já te ajudo.', acoes: [], pix: null, cartao: null, passouParaEquipe: false }),
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelar: (t) => clearTimeout(t as NodeJS.Timeout),
    hoje: () => '2026-12-09',
    agora: () => new Date(AGORA),
    registrarEvento: async (e: EventoDaSofia) => {
      registro.push({ unitSlug: e.slug, conversa: e.conversa, tipo: e.tipo, nome: e.nome ?? null, detalhe: e.detalhe ?? null, criadoEm: new Date(AGORA) });
    },
  };
  const deps: DepsDaRetomada = {
    agora: () => AGORA,
    unidades: () => [{ slug: SLUG, caixas: new Set(o.caixasDaUnidade ?? [CAIXA]) }],
    estado: () => o.retomada ?? 'ligado',
    eventos: async () => {
      leituras.registro++;
      if (o.falha?.registro) throw new Error('banco fora');
      return registro;
    },
    conta: () => ({ portas, mem }),
    marcar: async (m) => {
      if (o.falha?.marca) throw new Error('banco fora');
      marcas.push({ tipo: m.tipo, nome: m.nome, detalhe: m.detalhe });
      registro.push({ unitSlug: m.slug, conversa: m.conversa, tipo: m.tipo, nome: m.nome, detalhe: m.detalhe, criadoEm: new Date(AGORA) });
    },
    rodar: async (m, conta) => {
      const d = await rodarSofia(m, conta.portas, conta.mem);
      rodadas.push(d);
      return d;
    },
    simular: (u, automacao, s) => void simulacoes.push({ unitId: u.id, automacao, s }),
  };
  return { deps, registro, mensagens, publicas, notas, simulacoes, marcas, leituras, rodadas, mem, portas, trava: (c: { leadId: number } | null) => void (cartao = c) };
}

// ── o caso que motivou: conversa 2803 ──────────────────────────────────────────────────────────────

test('caso 2803: calada por «cartao-no-kommo» 11 h atrás, a trava caiu → a rodada normal responde e a marca fica no Registro', async () => {
  const w = mundo({ cartao: null });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 1);
  assert.deepEqual(r.desfechos, ['enviada']);
  assert.equal(w.publicas.length, 1);
  assert.equal(w.publicas[0]!.conversa, CONVERSA);
  assert.deepEqual(w.marcas.map((m) => [m.tipo, m.nome]), [[TIPO_DA_MARCA, 'cartao-no-kommo']]);
  // a marca guarda o id da mensagem e a idade, nunca telefone, nome nem texto
  assert.equal(w.marcas[0]!.detalhe, '501|660min');
  assert.ok(!/\+55|Inventado|texto do paciente/.test(JSON.stringify(w.marcas)));
  // a varredura seguinte não repete: a última pública já é da Sofia e a marca está no Registro
  const r2 = await varrerRetomada(w.deps);
  assert.equal(r2.retomadas, 0);
  assert.equal(w.publicas.length, 1);
});

test('a rodada normal decide calar de novo (cartão ainda ativo): cala, e a mesma mensagem NÃO é tentada outra vez', async () => {
  const w = mundo({ cartao: { leadId: 77 } });
  const r = await varrerRetomada(w.deps);
  assert.equal(r.retomadas, 1);
  assert.deepEqual(r.desfechos, ['cartao-no-kommo']);
  assert.equal(w.publicas.length, 0);
  // a rodada gravou a decisão nova no Registro (é a que vale agora) e, mesmo assim, a mensagem não é retomada de novo
  assert.ok(w.registro.some((e) => e.tipo === 'decisao' && e.nome === 'cartao-no-kommo' && e.criadoEm.getTime() === AGORA));
  for (let i = 0; i < 3; i++) assert.equal((await varrerRetomada(w.deps)).retomadas, 0);
  assert.equal(w.marcas.length, 1);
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
  const w = mundo({ eventos, cartao: { leadId: 7 } });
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
  const w = mundo({ eventos, cartao: { leadId: 7 }, unidade: { pausaDesde: new Date(AGORA + MIN), pausaAte: new Date(AGORA + HORA) } as Partial<Unit> });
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
  assert.match(s.s.motivo, /retomaria: a Sofia calou por «cartao-no-kommo» e a mensagem do paciente tem 660 min/);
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
