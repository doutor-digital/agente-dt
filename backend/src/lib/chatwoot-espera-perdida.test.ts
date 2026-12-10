/**
 * «Espera perdida»: a varredura acha a conversa com a etiqueta `sofia-atendendo` cuja espera de 60 s se perdeu (o servidor trocou no meio) e entrega a MESMA rodada normal da Sofia
 * (`rodarSofia`, de verdade, com portas falsas). Números, ids e textos abaixo são inventados; o relógio é injetado (nada depende do dia em que o teste roda).
 */
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { Estado } from './automacoes-estado.js';
import type { ConversaLida } from './chatwoot-porta.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';
import { ETIQUETA_SOFIA_ATENDENDO } from './chatwoot-sofia-atendendo.js';
import { aoChegar, ESPERA_SOFIA_MS, novaMemoriaDaIa, rodarSofia, type MensagemDoPaciente, type PortasDaIa } from './chatwoot-ia.js';
import type { EventoDaSofia } from './sofia-avaliacoes.js';
import { turnosEmAndamento } from './turnos-em-andamento.js';
import {
  esquecerDescartesDaEspera,
  FOLGA_DA_RODADA_ANTERIOR_MS,
  IDADE_MAXIMA_MS,
  IDADE_MINIMA_MS,
  LEITURAS_POR_VARREDURA,
  NOME_ATENDIDA,
  NOME_VELHA_DEMAIS,
  POR_VARREDURA,
  TIPO_DA_ESPERA_PERDIDA,
  varrerEsperaPerdida,
  type DepsDaEsperaPerdida,
  type ResultadoDaMarca,
} from './chatwoot-espera-perdida.js';
import { depsReais, esperaPerdidaLigada, esquecerAParada, marcarEspera, stopChatwootEsperaPerdidaWorker, unidadesDaEspera, varrerAgora, type BancoDaEspera, type TransacaoDaEspera } from './chatwoot-espera-perdida-worker.js';

const SLUG = 'doutor-hernia-parauapebas';
/** quarta-feira, 12h em São Paulo — injetado em tudo: nada aqui lê o relógio real */
const AGORA = Date.UTC(2026, 11, 9, 15, 0, 0);
const MIN = 60_000;
const SEG = 1_000;
const CAIXA = 10;
const CONVERSA = 2857;

const CAIXAS_DO_KOMMO_ANTES = process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
afterEach(() => {
  esquecerDescartesDaEspera();
  esquecerAParada();
  // restaura o que havia (o teste mexe nesta variável de ambiente, não a apaga)
  if (CAIXAS_DO_KOMMO_ANTES === undefined) delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  else process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = CAIXAS_DO_KOMMO_ANTES;
});

interface Linha {
  unitSlug: string;
  conversa: number;
  tipo: string;
  nome: string | null;
  detalhe: string | null;
  criadoEm: Date;
}
/** mensagem do Chatwoot: 0 = paciente, 1 = nossa; `created_at` em segundos */
const pac = (id: number, idadeMs: number, extra: Record<string, unknown> = {}) => ({ id, message_type: 0, private: false, content: 'texto do paciente', created_at: Math.floor((AGORA - idadeMs) / 1000), ...extra });
const nos = (id: number, idadeMs: number) => ({ id, message_type: 1, private: false, content: 'resposta', created_at: Math.floor((AGORA - idadeMs) / 1000) });

interface ConversaDoMundo {
  id: number;
  mensagens: any[];
  etiquetas?: string[];
  lida?: Partial<ConversaLida>;
  /** o `last_activity_at` que a lista devolve (padrão: o da última mensagem; 0 = o Chatwoot não disse) */
  atividade?: number;
}
interface Opcoes {
  /** as conversas da caixa (padrão: a 2857 com uma mensagem do paciente de 3 min) */
  conversas?: ConversaDoMundo[];
  sofia?: Estado;
  /** o «Sofia atendendo» está ativo (robô + recurso) */
  atendimentoAtivo?: boolean;
  /** linhas que já estão no Registro (sofia_evento) */
  registro?: Linha[];
  /** respostas já gravadas (sofia_mensagem): `conversa` + quando */
  respostasGravadas?: Array<{ conversa: number; criadoEm: Date }>;
  lider?: boolean;
  falha?: { lista?: boolean; mensagens?: boolean; registro?: boolean; marca?: boolean };
  sofiaFalha?: boolean;
  /** a rodada devolve `ocupada` (o timer pegou a conversa antes) */
  ocupada?: boolean;
}

function mundo(o: Opcoes = {}) {
  esquecerDescartesDaEspera(); // cada mundo é um processo novo: a memória de descarte não passa de um para outro
  const conversas: ConversaDoMundo[] = o.conversas ?? [{ id: CONVERSA, mensagens: [pac(501, 3 * MIN)] }];
  const registro: Linha[] = o.registro ?? [];
  const respostasGravadas = o.respostasGravadas ?? [];
  const publicas: Array<{ conversa: number; texto: string }> = [];
  const rodadasDaModelo: number[] = [];
  const marcas: Array<{ nome: string; detalhe: string; conversa: number }> = [];
  const leituras = { lista: 0, mensagens: 0, registro: 0 };
  const mem = novaMemoriaDaIa();
  const rel = { t: AGORA };
  const unit = { id: 'u1', slug: SLUG, businessHoursEnabled: false, kommoSubdomain: 'sub-inventada', kommoAccessToken: 'token-inventado' } as unknown as Unit;
  // a caixa 10 não é atendida pelo Kommo: o portão do cartão não consulta (como em Parauapebas) e a franquia segura no lugar
  process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = `${SLUG}:${CAIXA}`;
  const achar = (id: number) => conversas.find((c) => c.id === id);
  const portas: PortasDaIa = {
    estado: () => o.sofia ?? 'ligado',
    unidade: async () => unit,
    mensagens: async (id) => {
      leituras.mensagens++;
      if (o.falha?.mensagens) throw new Error('Chatwoot fora');
      return [...(achar(id)?.mensagens ?? [])]; // uma CÓPIA, como a leitura do Chatwoot: quem leu antes não vê a mensagem que chega depois
    },
    nota: async () => undefined,
    publica: async (conversa, texto) => {
      publicas.push({ conversa, texto });
      achar(conversa)?.mensagens.push({ ...nos(900 + publicas.length, 0), created_at: Math.floor(rel.t / 1000) }); // a resposta aparece na conversa
      return { usuario: 3, mensagem: 900 + publicas.length };
    },
    registrarResposta: async (r) => void respostasGravadas.push({ conversa: r.conversa, criadoEm: new Date(rel.t) }),
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => '',
    conversa: async (id) => {
      const c = achar(id);
      if (!c) return null;
      return { id, nome: 'Paciente Inventado', telefone: '+5500000000000', attrs: {}, etiquetas: c.etiquetas ?? [ETIQUETA_SOFIA_ATENDENDO], grupo: false, interno: false, ...c.lida };
    },
    cartaoNoKommo: async () => null,
    tratamentoNaFranquia: async () => null,
    sofia: async () => {
      rodadasDaModelo.push(rel.t);
      return o.sofiaFalha ? null : { resposta: 'Olá! Vi sua mensagem e já te ajudo.', acoes: [], pix: null, cartao: null, passouParaEquipe: false };
    },
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelar: (t) => clearTimeout(t as NodeJS.Timeout),
    hoje: () => '2026-12-09',
    agora: () => new Date(rel.t),
    registrarEvento: async (e: EventoDaSofia) => {
      registro.push({ unitSlug: e.slug, conversa: e.conversa, tipo: e.tipo, nome: e.nome ?? null, detalhe: e.detalhe ?? null, criadoEm: new Date(rel.t) });
    },
    abrirParaEquipe: async () => undefined,
    encerrarAtendimento: async (id) => {
      const c = achar(id);
      if (c) c.etiquetas = (c.etiquetas ?? [ETIQUETA_SOFIA_ATENDENDO]).filter((e) => e !== ETIQUETA_SOFIA_ATENDENDO);
    },
    atendimentoAtivo: o.atendimentoAtivo ?? true,
    conversasComAEtiqueta: async (caixa, etiqueta) => {
      leituras.lista++;
      if (o.falha?.lista) throw new Error('Chatwoot fora');
      assert.equal(caixa, CAIXA);
      assert.equal(etiqueta, ETIQUETA_SOFIA_ATENDENDO);
      return conversas.filter((c) => (c.etiquetas ?? [ETIQUETA_SOFIA_ATENDENDO]).includes(etiqueta)).map((c) => ({ id: c.id, atividade: c.atividade ?? c.mensagens.at(-1)?.created_at ?? 0 }));
    },
  };
  const houve = (slug: string, conversa: number, desde: Date) =>
    registro.some((e) => e.unitSlug === slug && e.conversa === conversa && e.criadoEm.getTime() >= desde.getTime()) || respostasGravadas.some((m) => m.conversa === conversa && m.criadoEm.getTime() >= desde.getTime());
  /** a MESMA marca atômica que o banco faz (confere e grava sem `await` no meio), para dois «processos» disputarem */
  const marcar: DepsDaEsperaPerdida['marcar'] = async (m) => {
    if (o.falha?.marca) throw new Error('banco fora');
    if (houve(m.slug, m.conversa, m.desde)) return 'ja-houve' as ResultadoDaMarca;
    marcas.push({ nome: m.nome, detalhe: m.detalhe, conversa: m.conversa });
    registro.push({ unitSlug: m.slug, conversa: m.conversa, tipo: TIPO_DA_ESPERA_PERDIDA, nome: m.nome, detalhe: m.detalhe, criadoEm: new Date(rel.t) });
    return 'gravada';
  };
  const deps: DepsDaEsperaPerdida = {
    agora: () => rel.t,
    unidades: () => [{ slug: SLUG, caixas: new Set([CAIXA]) }],
    conta: () => ({ portas, mem }),
    houveRodadaDepois: async (slug, conversa, desde) => {
      leituras.registro++;
      if (o.falha?.registro) throw new Error('banco fora');
      return houve(slug, conversa, desde);
    },
    marcar,
    lider: async () => o.lider ?? true,
    rodar: async (m, conta) => (o.ocupada ? 'ocupada' : rodarSofia(m, conta.portas, conta.mem)),
  };
  return { deps, portas, mem, registro, publicas, rodadasDaModelo, marcas, leituras, rel, conversas, respostasGravadas };
}

// ── os 9 casos pedidos ─────────────────────────────────────────────────────────────────────────────

test('1. mensagem de 3 min, com a etiqueta e sem resposta: UMA rodada, a resposta sai, a marca tem só id, idade e caixa', async () => {
  const w = mundo();
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 1);
  assert.deepEqual(r.desfechos, ['enviada']);
  assert.equal(w.rodadasDaModelo.length, 1);
  assert.equal(w.publicas.length, 1);
  assert.deepEqual(
    w.marcas.map((m) => [m.nome, m.conversa]),
    [[NOME_ATENDIDA, CONVERSA]],
  );
  assert.match(w.marcas[0]!.detalhe, /^501\|3min\|cx10$/);
  assert.ok(!/\+55|Inventado|texto do paciente/.test(JSON.stringify(w.marcas)), 'a marca nunca leva telefone, nome nem texto');
});

test('2. a mesma varredura duas (e três) vezes: UMA rodada só, com ou sem a memória de descarte', async () => {
  const w = mundo();
  await varrerEsperaPerdida(w.deps);
  w.rel.t += 2 * MIN;
  const r2 = await varrerEsperaPerdida(w.deps);
  esquecerDescartesDaEspera(); // sem a memória do processo, só o Registro e a conversa seguram
  w.rel.t += 2 * MIN;
  const r3 = await varrerEsperaPerdida(w.deps);
  assert.equal(r2.atendidas + r3.atendidas, 0);
  assert.equal(w.rodadasDaModelo.length, 1);
  assert.equal(w.publicas.length, 1);
  assert.equal(w.marcas.length, 1);
});

test('3. mensagem de 30 s: nada (o timer de 60 s ainda pode estar certo); com 2 min e meio ela passa a valer', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 30 * SEG)] }] });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 0);
  assert.equal(r.puladas['recente'], 1);
  assert.deepEqual([w.rodadasDaModelo.length, w.publicas.length, w.marcas.length], [0, 0, 0]);
  assert.equal(w.leituras.registro, 0, 'nem consulta o Registro: é recente');
  // o relógio anda: a mesma mensagem agora tem 2 min 30 s
  w.rel.t += 2 * MIN;
  assert.equal((await varrerEsperaPerdida(w.deps)).atendidas, 1);
  assert.equal(IDADE_MINIMA_MS, 2 * MIN);
});

test('4. mensagem de 20 min: nada é enviado, UM registro «velha demais», e a varredura seguinte não grava outro', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 20 * MIN)] }] });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 0);
  assert.equal(r.velhas, 1);
  assert.deepEqual([w.rodadasDaModelo.length, w.publicas.length], [0, 0]);
  assert.deepEqual(
    w.registro.map((e) => [e.tipo, e.nome]),
    [[TIPO_DA_ESPERA_PERDIDA, NOME_VELHA_DEMAIS]],
  );
  for (let i = 0; i < 3; i++) {
    w.rel.t += 2 * MIN;
    if (i === 1) esquecerDescartesDaEspera(); // sem a memória: o Registro sozinho segura
    assert.equal((await varrerEsperaPerdida(w.deps)).velhas, 0);
  }
  assert.equal(w.registro.length, 1, 'uma linha por mensagem, não por varredura');
  assert.equal(IDADE_MAXIMA_MS, 15 * MIN);
});

test('4b. 14 min 59 s ainda responde; 15 min 1 s não', async () => {
  const dentro = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 14 * MIN + 59 * SEG)] }] });
  assert.equal((await varrerEsperaPerdida(dentro.deps)).atendidas, 1);
  const fora = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 15 * MIN + SEG)] }] });
  const r = await varrerEsperaPerdida(fora.deps);
  assert.deepEqual([r.atendidas, r.velhas], [0, 1]);
});

test('5. conversa pausada ou com atendente que assumiu: nada (sem rodada, sem marca)', async () => {
  for (const lida of [{ etiquetas: [ETIQUETA_SOFIA_ATENDENDO, ETIQUETA_PAUSA] }, { attrs: { etapa: 'Esperando humano' } }, { interno: true }]) {
    const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 3 * MIN)], lida }] });
    const r = await varrerEsperaPerdida(w.deps);
    assert.equal(r.atendidas, 0, JSON.stringify(lida));
    assert.equal(r.puladas['ja-tem-gente'], 1, JSON.stringify(lida));
    assert.deepEqual([w.rodadasDaModelo.length, w.publicas.length, w.marcas.length], [0, 0, 0]);
  }
});

test('6. já houve saída pública depois da mensagem do paciente: nada', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 5 * MIN), nos(502, 3 * MIN)] }] });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 0);
  assert.equal(r.puladas['respondida'], 1);
  assert.deepEqual([w.rodadasDaModelo.length, w.publicas.length, w.marcas.length], [0, 0, 0]);
  // a nota privada de gente depois da mensagem do paciente NÃO é saída pública: segue candidata (o timer normal também não a trataria como resposta)
  const comNota = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 5 * MIN), { id: 503, message_type: 1, private: true, content: 'nota', created_at: Math.floor((AGORA - 3 * MIN) / 1000) }] }] });
  assert.equal((await varrerEsperaPerdida(comNota.deps)).atendidas, 1);
});

test('6b. alguma rodada já deixou linha depois da mensagem (Registro ou resposta gravada): nada, e nada é gravado como velha demais', async () => {
  const comEvento = mundo({ registro: [{ unitSlug: SLUG, conversa: CONVERSA, tipo: 'decisao', nome: 'calada', detalhe: null, criadoEm: new Date(AGORA - 2 * MIN) }] });
  const r = await varrerEsperaPerdida(comEvento.deps);
  assert.deepEqual([r.atendidas, r.puladas['ja-houve-rodada']], [0, 1]);
  const comResposta = mundo({ respostasGravadas: [{ conversa: CONVERSA, criadoEm: new Date(AGORA - 2 * MIN) }] });
  assert.equal((await varrerEsperaPerdida(comResposta.deps)).atendidas, 0);
  // a linha é de ANTES da mensagem (outra mensagem, outra rodada): a conversa segue candidata
  const antiga = mundo({ registro: [{ unitSlug: SLUG, conversa: CONVERSA, tipo: 'decisao', nome: 'calada', detalhe: null, criadoEm: new Date(AGORA - 4 * MIN) }] });
  assert.equal((await varrerEsperaPerdida(antiga.deps)).atendidas, 1);
  // mensagem velha com linha depois dela: não foi espera perdida, não se registra «velha demais»
  const velhaComLinha = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 20 * MIN)] }], registro: [{ unitSlug: SLUG, conversa: CONVERSA, tipo: 'decisao', nome: 'falhou', detalhe: null, criadoEm: new Date(AGORA - 19 * MIN) }] });
  assert.equal((await varrerEsperaPerdida(velhaComLinha.deps)).velhas, 0);
});

test('7. espera pendente (ou rodada em andamento) NESTE processo: nada, o timer cuida', async () => {
  const w = mundo();
  w.mem.esperas.set(CONVERSA, setTimeout(() => undefined, 1_000_000).unref());
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 0);
  assert.equal(r.puladas['espera-pendente'], 1);
  assert.deepEqual([w.rodadasDaModelo.length, w.marcas.length, w.leituras.mensagens], [0, 0, 0], 'nem lê a conversa');
  clearTimeout(w.mem.esperas.get(CONVERSA) as NodeJS.Timeout);
  w.mem.esperas.delete(CONVERSA);
  w.mem.emAndamento.add(CONVERSA);
  const r2 = await varrerEsperaPerdida(w.deps);
  assert.equal(r2.puladas['rodada-em-andamento'], 1);
  assert.equal(w.rodadasDaModelo.length, 0);
});

test('8. mais de 5 candidatas: atende 5 (as mais antigas primeiro); as outras ficam para a varredura seguinte, ainda dentro da janela', async () => {
  const conversas = Array.from({ length: 8 }, (_, i) => ({ id: 3000 + i, mensagens: [pac(600 + i, (10 - i) * MIN)] })); // 3000 é a mais velha (10 min), 3007 a mais nova (3 min)
  const w = mundo({ conversas });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(POR_VARREDURA, 5);
  assert.equal(r.atendidas, 5);
  assert.equal(r.puladas['teto-da-varredura'], 3);
  assert.deepEqual(
    w.publicas.map((p) => p.conversa),
    [3000, 3001, 3002, 3003, 3004],
  );
  w.rel.t += 2 * MIN;
  const r2 = await varrerEsperaPerdida(w.deps);
  assert.equal(r2.atendidas, 3, 'as 3 que sobraram');
  assert.equal(w.publicas.length, 8);
});

test('9. erro do Chatwoot na leitura (lista, mensagens) ou do banco (Registro, marca): não lança e não age', async () => {
  for (const falha of [{ lista: true }, { mensagens: true }, { registro: true }, { marca: true }]) {
    const w = mundo({ falha });
    const r = await varrerEsperaPerdida(w.deps); // não lança
    assert.equal(r.atendidas, 0, JSON.stringify(falha));
    assert.deepEqual([w.rodadasDaModelo.length, w.publicas.length], [0, 0], JSON.stringify(falha));
  }
  // dependência que LANÇA fora do esperado: a varredura inteira segura
  const w = mundo();
  const r = await varrerEsperaPerdida({ ...w.deps, unidades: () => { throw new Error('configuração quebrada'); } });
  assert.equal(r.atendidas, 0);
  // a leitura que falhou não vira memória de descarte: na varredura seguinte, com o Chatwoot de volta, atende
  const opcoes = { falha: { mensagens: true } };
  const volta = mundo(opcoes);
  assert.equal((await varrerEsperaPerdida(volta.deps)).atendidas, 0);
  opcoes.falha.mensagens = false;
  assert.equal((await varrerEsperaPerdida(volta.deps)).atendidas, 1);
});

// ── «sem dobro» ───────────────────────────────────────────────────────────────────────────────────

/** o processo ANTIGO vivo: o caminho real (`aoChegar`), com o timer de 60 s controlado à mão */
function processoAntigo(w: ReturnType<typeof mundo>) {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const portas: PortasDaIa = { ...w.portas, agendar: (fn, ms) => (timers.push({ fn, ms }), timers.length), cancelar: () => undefined, comecarAtendimento: undefined };
  return { portas, timers };
}
const msgNova = (id: number): MensagemDoPaciente => ({ conversa: CONVERSA, caixa: CAIXA, slug: SLUG, audios: [], mensagem: id });

test('sem dobro, antigo VIVO × novo varrendo: o timer de 60 s do antigo responde; a varredura (outro processo, memória própria) não faz nada depois', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 0)] }] });
  const antigo = processoAntigo(w);
  await aoChegar(msgNova(501), antigo.portas, w.mem);
  assert.equal(antigo.timers[0]!.ms, ESPERA_SOFIA_MS);
  // a varredura do contêiner NOVO tem outra memória: o que a segura é a idade, a saída pública e o Registro
  const memDoNovo = novaMemoriaDaIa();
  const novo = { ...w.deps, conta: () => ({ portas: w.portas, mem: memDoNovo }) };
  w.rel.t += 30 * SEG; // 30 s: recente
  assert.equal((await varrerEsperaPerdida(novo)).atendidas, 0);
  w.rel.t += 31 * SEG; // 61 s: o timer do antigo dispara e a rodada dele responde
  antigo.timers[0]!.fn();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(w.publicas.length, 1, 'o antigo respondeu');
  for (const passo of [60 * SEG, 2 * MIN, 2 * MIN]) {
    w.rel.t += passo;
    assert.equal((await varrerEsperaPerdida(novo)).atendidas, 0);
  }
  assert.equal(w.publicas.length, 1, 'UMA resposta no total');
  assert.equal(w.rodadasDaModelo.length, 1);
});

test('sem dobro, mesmo processo: a espera pendente (aoChegar) segura a varredura; quando o timer dispara e responde, a varredura segue sem fazer nada', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 0)] }] });
  const antigo = processoAntigo(w);
  await aoChegar(msgNova(501), antigo.portas, w.mem);
  assert.ok(w.mem.esperas.has(CONVERSA));
  w.rel.t += 3 * MIN; // o timer ainda não disparou (travado de propósito): a varredura vê a espera pendente
  assert.equal((await varrerEsperaPerdida(w.deps)).atendidas, 0);
  assert.equal(w.rodadasDaModelo.length, 0);
});

test('sem dobro, webhook NO MEIO: o paciente escreve de novo durante a varredura — a rodada entregue vê a mensagem nova (ou descarta), o timer da nova não responde em cima', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 3 * MIN)] }] });
  // o modelo «pensa» e, enquanto isso, chega a mensagem nova e o aoChegar agenda o timer de 60 s
  const antigo = processoAntigo(w);
  const pensar = w.portas.sofia;
  w.portas.sofia = async (...a) => {
    const r = await pensar(...a);
    w.conversas[0]!.mensagens.push({ ...pac(502, 0), created_at: Math.floor(w.rel.t / 1000) });
    await aoChegar(msgNova(502), antigo.portas, w.mem);
    return r;
  };
  const r = await varrerEsperaPerdida(w.deps);
  assert.deepEqual(r.desfechos, ['mudou'], 'a resposta à mensagem velha é descartada: a conversa mudou enquanto ela pensava');
  assert.equal(w.publicas.length, 0);
  // o timer da mensagem nova responde UMA vez; a varredura seguinte não faz nada
  w.portas.sofia = pensar;
  w.rel.t += 61 * SEG;
  antigo.timers.at(-1)!.fn();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(w.publicas.length, 1);
  w.rel.t += 2 * MIN;
  assert.equal((await varrerEsperaPerdida(w.deps)).atendidas, 0);
  assert.equal(w.publicas.length, 1);
});

test('sem dobro, dois processos varrendo juntos (lease fail-open): a marca atômica deixa passar UM', async () => {
  const w = mundo();
  const outraMem = novaMemoriaDaIa();
  const outro = { ...w.deps, conta: () => ({ portas: w.portas, mem: outraMem }) };
  const [a, b] = await Promise.all([varrerEsperaPerdida(w.deps), varrerEsperaPerdida(outro)]);
  assert.equal(a.atendidas + b.atendidas, 1);
  assert.equal(w.publicas.length, 1);
  assert.equal(w.marcas.length, 1);
});

// ── os portões ────────────────────────────────────────────────────────────────────────────────────

test('só age onde a Sofia está LIGADA e o «Sofia atendendo» está ativo; seco, desligado, sem a porta da lista ou sem liderança: nada', async () => {
  for (const o of [{ sofia: 'seco' as Estado }, { sofia: 'desligado' as Estado }, { atendimentoAtivo: false }]) {
    const w = mundo(o);
    const r = await varrerEsperaPerdida(w.deps);
    assert.equal(r.atendidas, 0, JSON.stringify(o));
    assert.equal(w.leituras.lista, 0, 'nem lista a caixa');
  }
  const semPorta = mundo();
  delete (semPorta.portas as any).conversasComAEtiqueta;
  assert.equal((await varrerEsperaPerdida(semPorta.deps)).atendidas, 0);
  const semLider = mundo({ lider: false });
  const r = await varrerEsperaPerdida(semLider.deps);
  assert.deepEqual([r.atendidas, r.puladas['sem-lideranca'], semLider.marcas.length], [0, 1, 0]);
  const semConta = mundo();
  assert.equal((await varrerEsperaPerdida({ ...semConta.deps, conta: () => null })).atendidas, 0);
});

test('a conversa perdeu a etiqueta entre a lista e a leitura: nada; áudio sem transcrição: nada (e, passando de 15 min, vira «velha demais»)', async () => {
  const semEtiqueta = mundo();
  const lerAntes = semEtiqueta.portas.conversa;
  semEtiqueta.portas.conversa = async (id) => ({ ...(await lerAntes(id))!, etiquetas: [] });
  const r = await varrerEsperaPerdida(semEtiqueta.deps);
  assert.deepEqual([r.atendidas, r.puladas['sem-etiqueta']], [0, 1]);
  const audio = mundo({ conversas: [{ id: CONVERSA, mensagens: [{ id: 501, message_type: 0, private: false, content: '', attachments: [{ file_type: 'audio', data_url: 'https://exemplo.invalido/a.ogg' }], created_at: Math.floor((AGORA - 3 * MIN) / 1000) }] }] });
  const ra = await varrerEsperaPerdida(audio.deps);
  assert.deepEqual([ra.atendidas, ra.puladas['audio-sem-transcricao']], [0, 1]);
  audio.rel.t += 13 * MIN;
  assert.equal((await varrerEsperaPerdida(audio.deps)).velhas, 1);
});

test('a rodada entregue passa pelas portas de sempre: unidade pausada = não responde (a rodada decide e registra), nada de caminho paralelo', async () => {
  const w = mundo();
  const unidadeAntes = w.portas.unidade;
  w.portas.unidade = async (s) => ({ ...(await unidadeAntes(s))!, pausaDesde: new Date(Date.now() - 60 * MIN), pausaAte: new Date(Date.now() + 60 * MIN) }) as Unit;
  const r = await varrerEsperaPerdida(w.deps);
  assert.deepEqual(r.desfechos, ['pausada-pela-unidade']);
  assert.equal(w.publicas.length, 0);
  assert.equal(w.rodadasDaModelo.length, 0);
});

test('caixa marcada «só equipe» DEPOIS de a lista sair: nem grava a marca, nem roda a Sofia (a conversa não fica «atendida» sem ter sido)', async () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: CAIXA, tipo: 'cloud', soEquipe: true }] }]);
  try {
    const w = mundo();
    const r = await varrerEsperaPerdida(w.deps);
    assert.equal(r.atendidas, 0);
    assert.equal(r.puladas['caixa-so-equipe'], 1);
    assert.deepEqual([w.marcas.length, w.rodadasDaModelo.length, w.publicas.length], [0, 0, 0]);
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('caixa marcada «só equipe» ENTRE a conferência e o `marcar` (a corrida): a rodada cala (`so-equipe`) e a conversa NÃO conta como atendida nem entra nos desfechos', async () => {
  const w = mundo();
  const marcarOriginal = w.deps.marcar;
  w.deps.marcar = async (...a) => {
    const r = await marcarOriginal(...a);
    // a marca chega agora: a conferência da caixa (acima do `marcar`) já passou
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: CAIXA, tipo: 'cloud', soEquipe: true }] }]);
    return r;
  };
  try {
    const r = await varrerEsperaPerdida(w.deps);
    assert.equal(r.atendidas, 0, 'a Sofia não respondeu: não foi atendida');
    assert.deepEqual(r.desfechos, [], 'o desfecho `so-equipe` não entra como «rodada entregue»');
    assert.equal(r.puladas['caixa-so-equipe'], 1, JSON.stringify(r.puladas));
    assert.equal(w.publicas.length, 0);
    assert.equal(w.rodadasDaModelo.length, 0, 'nem chamou o modelo');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('a rodada entregue que falha (modelo fora do ar) conta como atendida, uma vez só; a mensagem não é entregue de novo', async () => {
  const w = mundo({ sofiaFalha: true });
  assert.deepEqual((await varrerEsperaPerdida(w.deps)).desfechos, ['falhou']);
  for (let i = 0; i < 3; i++) {
    w.rel.t += 2 * MIN;
    assert.equal((await varrerEsperaPerdida(w.deps)).atendidas, 0);
  }
  assert.equal(w.marcas.length, 1);
});

test('o limite de leituras por varredura: conversa de mais não estoura as chamadas ao Chatwoot', async () => {
  const conversas = Array.from({ length: LEITURAS_POR_VARREDURA + 10 }, (_, i) => ({ id: 4000 + i, mensagens: [pac(700 + i, 3 * MIN), nos(800 + i, 2 * MIN)] })); // todas já respondidas
  const w = mundo({ conversas });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(w.leituras.mensagens, LEITURAS_POR_VARREDURA);
  assert.equal(r.puladas['limite-de-leituras'], 10);
});

// ── as ligações reais ─────────────────────────────────────────────────────────────────────────────

test('marcarEspera: dentro da transação confere de novo (outra linha depois da mensagem) e só então grava; dois ao mesmo tempo passam UM', async () => {
  const linhas: Array<{ unitSlug: string; conversa: number; tipo: string; nome: string; detalhe: string; criadoEm: Date }> = [];
  const mensagens: Array<{ unitSlug: string; conversa: number; criadoEm: Date }> = [];
  let fila: Promise<unknown> = Promise.resolve(); // a trava do banco: uma transação por vez
  const tx: TransacaoDaEspera = {
    $executeRaw: async () => undefined,
    sofiaEvento: {
      findFirst: async (a) => (linhas.some((l) => l.unitSlug === a.where.unitSlug && l.conversa === a.where.conversa && l.criadoEm >= a.where.criadoEm.gte) ? { id: 'x' } : null),
      create: async (a) => void linhas.push({ ...a.data, criadoEm: new Date(AGORA) }),
    },
    sofiaMensagem: { findFirst: async (a) => (mensagens.some((l) => l.unitSlug === a.where.unitSlug && l.conversa === a.where.conversa && l.criadoEm >= a.where.criadoEm.gte) ? { messageId: 1 } : null) },
  };
  const db: BancoDaEspera = {
    $transaction: (fn) => {
      const r = fila.then(() => fn(tx));
      fila = r.catch(() => undefined);
      return r as never;
    },
  };
  const m = { slug: SLUG, conversa: CONVERSA, nome: NOME_ATENDIDA, detalhe: '501|3min|cx10', desde: new Date(AGORA - 3 * MIN) };
  const [a, b] = await Promise.all([marcarEspera(db, m), marcarEspera(db, m)]);
  assert.deepEqual([a, b].sort(), ['gravada', 'ja-houve']);
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0]!.tipo, TIPO_DA_ESPERA_PERDIDA);
  // uma resposta gravada pelo OUTRO processo depois da mensagem também barra
  mensagens.push({ unitSlug: SLUG, conversa: 9999, criadoEm: new Date(AGORA) });
  assert.equal(await marcarEspera(db, { ...m, conversa: 9999 }), 'ja-houve');
  assert.equal(linhas.length, 1);
});

test('as caixas varridas são as da Sofia (`chatwoot-ia`); o freio de emergência CHATWOOT_ESPERA_PERDIDA=0 desliga', () => {
  // semente + a caixa 10 com lista que traz a Sofia + a caixa 11 com lista que NÃO a traz: só entram as caixas em que a Sofia atende
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-ia'] }, { id: 11, tipo: 'cloud', automacoes: ['chatwoot-capi'] }] }]);
  try {
    const unidades = unidadesDaEspera();
    assert.equal(unidades.length, 1, JSON.stringify(unidades.map((u) => [u.slug, [...u.caixas]])));
    assert.equal(unidades[0]!.slug, SLUG);
    assert.deepEqual([...unidades[0]!.caixas].sort((x, y) => x - y), [2, 3, 10]);
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
  assert.equal(esperaPerdidaLigada({}), true);
  assert.equal(esperaPerdidaLigada({ CHATWOOT_ESPERA_PERDIDA: '0' }), false);
  assert.equal(esperaPerdidaLigada({ CHATWOOT_ESPERA_PERDIDA: '1' }), true);
});

// ── o que o /code-review achou (10/12) ────────────────────────────────────────────────────────────

test('linha de uma rodada ANTERIOR que ainda pensava quando o paciente escreveu (nos 50 s depois da mensagem) NÃO conta como a espera cumprida', async () => {
  const msgEm = AGORA - 3 * MIN;
  // `mudou` de uma fala velha gravado 20 s depois da mensagem nova (o deploy matou o timer da nova)
  const w = mundo({ registro: [{ unitSlug: SLUG, conversa: CONVERSA, tipo: 'decisao', nome: 'mudou', detalhe: null, criadoEm: new Date(msgEm + 20 * SEG) }] });
  assert.equal((await varrerEsperaPerdida(w.deps)).atendidas, 1, 'o `mudou` da rodada velha não esconde a mensagem');
  // idem a resposta da fala velha gravada logo depois (a publicação saiu antes da mensagem, o registro veio depois)
  const v = mundo({ respostasGravadas: [{ conversa: CONVERSA, criadoEm: new Date(msgEm + 5 * SEG) }] });
  assert.equal((await varrerEsperaPerdida(v.deps)).atendidas, 1);
  // a partir do momento em que o timer desta mensagem teria disparado, a linha vale
  const dentro = mundo({ registro: [{ unitSlug: SLUG, conversa: CONVERSA, tipo: 'decisao', nome: 'mudou', detalhe: null, criadoEm: new Date(msgEm + FOLGA_DA_RODADA_ANTERIOR_MS + SEG) }] });
  assert.equal((await varrerEsperaPerdida(dentro.deps)).atendidas, 0);
  assert.equal(FOLGA_DA_RODADA_ANTERIOR_MS, 50_000);
});

test('`ocupada` depois da marca (o timer pegou a conversa): não conta como atendida e a rodada normal é quem cuida', async () => {
  const w = mundo({ ocupada: true });
  const r = await varrerEsperaPerdida(w.deps);
  assert.deepEqual([r.atendidas, r.puladas['ocupada-depois-da-marca'], r.desfechos], [0, 1, []]);
  assert.equal(w.publicas.length, 0);
});

test('«velha demais» que outro processo já registrou: não conta como registrada aqui', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 20 * MIN)] }] });
  const r = await varrerEsperaPerdida({ ...w.deps, houveRodadaDepois: async () => false, marcar: async () => 'ja-houve' });
  assert.deepEqual([r.velhas, r.puladas['ja-houve-rodada'], r.puladas['velha-demais']], [0, 1, undefined]);
});

test('conversa sem `last_activity_at` vai para o FIM da fila (não come as leituras das novas); a que não tem o que fazer não é relida por 4 min', async () => {
  const w = mundo({
    conversas: [
      { id: 5000, mensagens: [pac(801, 3 * MIN)], atividade: 0 },
      { id: 5001, mensagens: [pac(802, 4 * MIN)] },
    ],
  });
  await varrerEsperaPerdida(w.deps);
  assert.deepEqual(
    w.publicas.map((p) => p.conversa),
    [5001, 5000],
  );
  // «já tem gente»: lida uma vez, sem releitura nos 4 min seguintes; depois relê
  const g = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 3 * MIN)], lida: { interno: true } }] });
  await varrerEsperaPerdida(g.deps);
  g.rel.t += 2 * MIN;
  await varrerEsperaPerdida(g.deps);
  assert.equal(g.leituras.mensagens, 1);
  g.rel.t += 3 * MIN;
  await varrerEsperaPerdida(g.deps);
  assert.equal(g.leituras.mensagens, 2);
});

test('depois do `stop` a varredura em andamento não atende mais ninguém (lider() passa a dizer não)', async () => {
  try {
    stopChatwootEsperaPerdidaWorker();
    assert.equal(await depsReais({}).lider(), false);
  } finally {
    esquecerAParada();
  }
});

test('na fila, as conversas na janela de 2 a 15 min vêm ANTES das muito antigas já respondidas (logo depois de um deploy a memória de descarte está vazia): com 45 antigas e 1 perdida, a perdida é lida na 1ª varredura', async () => {
  const antigas = Array.from({ length: LEITURAS_POR_VARREDURA + 5 }, (_, i) => ({ id: 6000 + i, mensagens: [pac(900 + i, 3 * 60 * MIN), nos(950 + i, 3 * 60 * MIN - MIN)] })); // 3 h atrás, já respondidas
  const w = mundo({ conversas: [...antigas, { id: CONVERSA, mensagens: [pac(501, 3 * MIN)] }] });
  const r = await varrerEsperaPerdida(w.deps);
  assert.equal(r.atendidas, 1);
  assert.deepEqual(
    w.publicas.map((p) => p.conversa),
    [CONVERSA],
  );
});

test('a «velha demais» também confere a liderança antes de gravar', async () => {
  const w = mundo({ conversas: [{ id: CONVERSA, mensagens: [pac(501, 20 * MIN)] }], lider: false });
  const r = await varrerEsperaPerdida(w.deps);
  assert.deepEqual([r.velhas, r.puladas['sem-lideranca'], w.marcas.length], [0, 1, 0]);
});

test('desligamento: a varredura que já começou conta como turno em andamento (o contador não está em 0 entre a marca e a rodada) e, com `parando`, ninguém novo é marcado nem atendido', async () => {
  const conversas = [
    { id: 7000, mensagens: [pac(1000, 5 * MIN)] },
    { id: 7001, mensagens: [pac(1001, 4 * MIN)] },
  ];
  const w = mundo({ conversas });
  let parar = false;
  const noMeio: number[] = [];
  const deps: DepsDaEsperaPerdida = {
    ...w.deps,
    marcar: async (m) => {
      noMeio.push(turnosEmAndamento()); // entre a leitura e a rodada
      return w.deps.marcar(m);
    },
    rodar: async (m, conta) => {
      noMeio.push(turnosEmAndamento());
      const d = await w.deps.rodar(m, conta);
      parar = true; // o SIGTERM chega durante a primeira rodada
      return d;
    },
    parando: () => parar,
  };
  assert.equal(turnosEmAndamento(), 0);
  const r = await varrerAgora(deps);
  assert.ok(r);
  assert.deepEqual(noMeio, [1, 1], 'a marca e a rodada acontecem DENTRO do turno em andamento');
  assert.equal(r.atendidas, 1, 'a rodada em curso terminou; a segunda conversa não foi marcada');
  assert.equal(r.puladas['parando'], 1);
  assert.deepEqual(
    w.publicas.map((p) => p.conversa),
    [7000],
  );
  assert.equal(w.marcas.length, 1);
  assert.equal(turnosEmAndamento(), 0, 'o turno acaba junto com a varredura');
});
