import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import {
  CONFIG_PADRAO,
  ID_FIGURA,
  MAX_DISPAROS,
  _limparMemoriaDaFigura,
  configDaFigura,
  decidirPelaConversa,
  estadoDaFigura,
  idDaMarcaDaFigura,
  resultadoDoTrigger,
  varrerFigura,
  type ConfigDaFigura,
  type DepsDaFigura,
  type ResultadoDoDisparo,
} from './figura-lead-mudo.js';
import { automacaoPorId } from './automacoes.js';
import { _semearParaTeste } from './automacoes-estado.js';
import type { MensagemOficial } from '../services/kommo-talks.service.js';
import type { KommoLead } from '../services/kommo.service.js';

const AGORA = new Date('2026-12-14T18:00:00Z');
const min = (n: number) => new Date(AGORA.getTime() - n * 60_000);

type Msg = Pick<MensagemOficial, 'direcao' | 'autor' | 'em' | 'anexo'>;
const pac = (minAtras: number): Msg => ({ direcao: 'entrada', autor: 'paciente', em: min(minAtras), anexo: null });
const sofia = (minAtras: number, anexo: Msg['anexo'] = null): Msg => ({ direcao: 'saida', autor: 'sofia', em: min(minAtras), anexo });
const equipe = (minAtras: number): Msg => ({ direcao: 'saida', autor: 'equipe', em: min(minAtras), anexo: null });

// ─── a regra da conversa (pura) ─────────────────────────────────────────────────────────────────

test('dispara: um bloco do paciente + saudação + 30 min de silêncio', () => {
  const d = decidirPelaConversa([pac(45), sofia(44)], AGORA, 30);
  assert.equal(d.tipo, 'disparar');
});

test('bloco de várias mensagens do paciente e saudação em 2 falas: conta da ÚLTIMA fala da saudação', () => {
  assert.equal(decidirPelaConversa([pac(50), pac(49), sofia(48), sofia(29)], AGORA, 30).tipo, 'esperar');
  assert.equal(decidirPelaConversa([pac(50), pac(49), sofia(48), sofia(31)], AGORA, 30).tipo, 'disparar');
});

test('espera: ainda não deu 30 min da saudação, e devolve quando libera', () => {
  const d = decidirPelaConversa([pac(20), sofia(19)], AGORA, 30);
  assert.equal(d.tipo, 'esperar');
  assert.equal(d.tipo === 'esperar' && d.ate.getTime(), min(19).getTime() + 30 * 60_000);
});

test('espera: a Sofia ainda não saudou / conversa vazia', () => {
  assert.equal(decidirPelaConversa([pac(40)], AGORA, 30).tipo, 'esperar');
  assert.equal(decidirPelaConversa([], AGORA, 30).tipo, 'esperar');
});

test('nunca: o paciente respondeu depois da saudação', () => {
  const d = decidirPelaConversa([pac(90), sofia(89), pac(60), sofia(59)], AGORA, 30);
  assert.deepEqual(d, { tipo: 'nunca', motivo: 'o paciente respondeu depois da saudação' });
});

test('nunca: a equipe falou na conversa', () => {
  assert.equal(decidirPelaConversa([pac(90), sofia(89), equipe(80)], AGORA, 30).tipo, 'nunca');
});

test('nunca: a conversa começou por nós (disparo/modelo)', () => {
  assert.equal(decidirPelaConversa([sofia(120), pac(90), sofia(89)], AGORA, 30).tipo, 'nunca');
});

test('nunca: já recebeu imagem nossa (a figura manual de Tatuí)', () => {
  assert.equal(decidirPelaConversa([pac(90), sofia(89), sofia(40, { tipo: 'picture', link: null })], AGORA, 30).tipo, 'nunca');
  // áudio da Sofia não é «material»: a saudação por voz continua valendo
  assert.equal(decidirPelaConversa([pac(90), sofia(89, { tipo: 'voice', link: null })], AGORA, 30).tipo, 'disparar');
});

test('nunca: fora da janela de 24 h do WhatsApp (23 h com folga)', () => {
  assert.equal(decidirPelaConversa([pac(23 * 60 + 1), sofia(30)], AGORA, 30).tipo, 'nunca');
  assert.equal(decidirPelaConversa([pac(22 * 60), sofia(40)], AGORA, 30).tipo, 'disparar');
});

test('nunca: saudação com mais de 3 h (ligar a chave não manda para quem foi saudado de manhã)', () => {
  assert.equal(decidirPelaConversa([pac(182), sofia(181)], AGORA, 30).tipo, 'nunca');
  assert.equal(decidirPelaConversa([pac(179), sofia(178)], AGORA, 30).tipo, 'disparar');
});

// ─── configuração e chave ───────────────────────────────────────────────────────────────────────

test('config: Salto e Tatuí com o robô e a etapa medidos; outra unidade sem config', () => {
  assert.deepEqual(configDaFigura('doutor-hernia-tatui', undefined), { robo: 23517, etapa: 113020319, minutos: 30, soAnuncio: false });
  assert.deepEqual(configDaFigura('doutor-hernia-salto', undefined), { robo: 24927, etapa: 113199863, minutos: 30, soAnuncio: false });
  assert.equal(configDaFigura('doutor-hernia-serra', undefined), null);
});

test('config: env soma unidade nova e troca minutos; JSON quebrado = só o padrão', () => {
  const raw = JSON.stringify({ 'doutor-hernia-serra': { robo: 9, etapa: 8 }, 'doutor-hernia-salto': { minutos: 45, soAnuncio: true } });
  assert.deepEqual(configDaFigura('doutor-hernia-serra', raw), { robo: 9, etapa: 8, minutos: 30, soAnuncio: false });
  assert.deepEqual(configDaFigura('doutor-hernia-salto', raw), { robo: 24927, etapa: 113199863, minutos: 45, soAnuncio: true });
  assert.deepEqual(configDaFigura('doutor-hernia-tatui', '{quebrado'), CONFIG_PADRAO['doutor-hernia-tatui']);
});

test('chave: nasce DESLIGADA (sem linha e sem env); a tela liga por unidade', () => {
  _semearParaTeste([]);
  assert.equal(estadoDaFigura('doutor-hernia-salto', undefined), 'desligado');
  assert.equal(estadoDaFigura('doutor-hernia-salto', ''), 'desligado');
  _semearParaTeste([{ slug: 'doutor-hernia-salto', automacao: ID_FIGURA, estado: 'ligado' }]);
  assert.equal(estadoDaFigura('doutor-hernia-salto', undefined), 'ligado');
  assert.equal(estadoDaFigura('doutor-hernia-tatui', undefined), 'desligado');
  _semearParaTeste([]);
  const a = automacaoPorId(ID_FIGURA);
  assert.ok(a, 'a chave está no catálogo (a tela de Automações a mostra)');
  assert.equal(a.risco, 'manda-mensagem');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.arquivo, 'src/lib/figura-lead-mudo.ts');
});

test('resultado do disparo: com código = recusado (solta a marca); «?» = sem resposta (pode ter saído)', () => {
  assert.deepEqual(resultadoDoTrigger({ ok: true }), { ok: true });
  assert.equal((resultadoDoTrigger({ ok: false, error: '400: Bad Request' }) as { recusado: boolean }).recusado, true);
  assert.equal((resultadoDoTrigger({ ok: false, error: '?: timeout of 15000ms exceeded' }) as { recusado: boolean }).recusado, false);
  // 5xx (504 depois de o robô já ter rodado) NÃO é recusa: soltar a marca mandaria a figura duas vezes
  for (const e of ['500: Internal', '502: Bad Gateway', '504: Gateway Timeout']) {
    assert.equal((resultadoDoTrigger({ ok: false, error: e }) as { recusado: boolean }).recusado, false, e);
  }
});

test('marca: um id por unidade e cartão (chave primária = uma vez para sempre)', () => {
  assert.equal(idDaMarcaDaFigura('u1', 42), 'figura-lead-mudo-u1-42');
});

// ─── a varredura (mundo falso) ──────────────────────────────────────────────────────────────────

const UNIT = { id: 'u-salto', slug: 'doutor-hernia-salto', kommoPausedFieldId: 777 } as unknown as Unit;
const CFG: ConfigDaFigura = { robo: 24927, etapa: 113199863, minutos: 30, soAnuncio: false };

interface Mundo {
  deps: DepsDaFigura;
  disparos: Array<{ robo: number; leadId: number }>;
  marcas: Set<number>;
  soltas: number[];
  simulacoes: Array<{ leadId: number; acao: string }>;
  gravadas: number[];
}

function mundo(o: {
  leads?: number[];
  lead?: (id: number) => Partial<KommoLead>;
  conversa?: (id: number) => Msg[];
  disparo?: (id: number) => ResultadoDoDisparo;
  pausaComData?: boolean;
  franquia?: string | null;
  chaveLigada?: boolean;
  getLeadFalha?: (id: number) => boolean;
} = {}): Mundo {
  const marcas = new Set<number>();
  const m: Mundo = { disparos: [], marcas, soltas: [], simulacoes: [], gravadas: [], deps: undefined as unknown as DepsDaFigura };
  m.deps = {
    agora: () => AGORA,
    unidadeEmPausaAgora: async () => false,
    candidatas: async () => (o.leads ?? [101]).map((leadId) => ({ leadId, ultimaDoPacienteEm: min(45) })),
    jaDisparados: async (_u, ids) => new Set(ids.filter((i) => marcas.has(i))),
    leadPausadoPorJanela: async () => o.pausaComData ?? false,
    getLead: async (_u, id) => {
      if (o.getLeadFalha?.(id)) throw new Error('Kommo 504');
      return { id, status_id: CFG.etapa, custom_fields_values: [], ...(o.lead?.(id) ?? {}) } as KommoLead;
    },
    oficiais: async (_u, id) => (o.conversa?.(id) ?? [pac(45), sofia(44)]) as MensagemOficial[],
    porQueAFranquiaSegura: async () => o.franquia ?? null,
    chaveLigadaAgora: async () => o.chaveLigada ?? true,
    gravarMarca: async (_u, id) => {
      if (marcas.has(id)) return 'ja_existia';
      marcas.add(id);
      return 'criada';
    },
    soltarMarca: async (_u, id) => {
      marcas.delete(id);
      m.soltas.push(id);
    },
    disparar: async (_u, robo, leadId) => {
      m.disparos.push({ robo, leadId });
      return o.disparo?.(leadId) ?? { ok: true };
    },
    gravarNaConversa: async (_u, id) => {
      m.gravadas.push(id);
    },
    simular: (_u, leadId, acao) => {
      m.simulacoes.push({ leadId, acao });
    },
  };
  return m;
}

beforeEach(() => _limparMemoriaDaFigura());

test('ligado: dispara o robô da unidade UMA vez e grava a fala no histórico; a varredura seguinte não repete', async () => {
  const m = mundo();
  const r1 = await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(r1.disparados, 1);
  assert.deepEqual(m.disparos, [{ robo: 24927, leadId: 101 }]);
  assert.deepEqual(m.gravadas, [101]);
  _limparMemoriaDaFigura(); // mesmo sem memória (reinício), a marca no banco segura
  const r2 = await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(r2.disparados, 0);
  assert.equal(m.disparos.length, 1);
});

test('outra réplica gravou a marca primeiro: não dispara', async () => {
  const m = mundo();
  m.deps.jaDisparados = async () => new Set(); // a leitura não viu, mas a gravação esbarra na chave primária
  m.marcas.add(101);
  await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(m.disparos.length, 0);
});

test('não dispara: cartão fora de EM QUALIFICAÇÃO (ganho, perdido, tratamento, outra etapa)', async () => {
  for (const status_id of [142, 143, 999]) {
    _limparMemoriaDaFigura();
    const m = mundo({ lead: () => ({ status_id }) });
    await varrerFigura(UNIT, 'ligado', CFG, m.deps);
    assert.equal(m.disparos.length, 0, `etapa ${status_id}`);
  }
});

test('não dispara: caixinha Pausar IA marcada / pausa com data no cartão', async () => {
  const m1 = mundo({ lead: () => ({ custom_fields_values: [{ field_id: 777, values: [{ value: true }] }] as KommoLead['custom_fields_values'] }) });
  await varrerFigura(UNIT, 'ligado', CFG, m1.deps);
  assert.equal(m1.disparos.length, 0);
  _limparMemoriaDaFigura();
  const m2 = mundo({ pausaComData: true });
  await varrerFigura(UNIT, 'ligado', CFG, m2.deps);
  assert.equal(m2.disparos.length, 0);
});

test('não dispara: paciente respondeu / franquia segurou / chave desligada na tela agora', async () => {
  const m1 = mundo({ conversa: () => [pac(90), sofia(89), pac(60), sofia(59)] });
  await varrerFigura(UNIT, 'ligado', CFG, m1.deps);
  assert.equal(m1.disparos.length, 0);
  _limparMemoriaDaFigura();
  const m2 = mundo({ franquia: 'tratamento em andamento na franquia' });
  await varrerFigura(UNIT, 'ligado', CFG, m2.deps);
  assert.equal(m2.disparos.length, 0);
  _limparMemoriaDaFigura();
  const m3 = mundo({ chaveLigada: false });
  await varrerFigura(UNIT, 'ligado', CFG, m3.deps);
  assert.equal(m3.disparos.length, 0);
  assert.equal(m3.marcas.size, 0);
});

test('paciente falou há menos de 30 min: nem lê o Kommo', async () => {
  const m = mundo();
  let lidas = 0;
  m.deps.candidatas = async () => [{ leadId: 101, ultimaDoPacienteEm: min(10) }];
  const get = m.deps.getLead;
  m.deps.getLead = async (u, id) => {
    lidas++;
    return get(u, id);
  };
  await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(lidas, 0);
  assert.equal(m.disparos.length, 0);
});

test('só no papel: registra «mandaria» e não toca no paciente nem grava marca', async () => {
  const m = mundo();
  const r = await varrerFigura(UNIT, 'seco', CFG, m.deps);
  assert.equal(r.mandaria, 1);
  assert.deepEqual(m.simulacoes, [{ leadId: 101, acao: 'mandaria' }]);
  assert.equal(m.disparos.length, 0);
  assert.equal(m.marcas.size, 0);
});

test('Kommo RECUSOU o disparo: solta a marca e tenta de novo; sem resposta: a marca fica', async () => {
  const m1 = mundo({ disparo: () => ({ ok: false, recusado: true, erro: '400: Bad Request' }) });
  await varrerFigura(UNIT, 'ligado', CFG, m1.deps);
  assert.deepEqual(m1.soltas, [101]);
  assert.equal(m1.marcas.has(101), false);
  _limparMemoriaDaFigura();
  const m2 = mundo({ disparo: () => ({ ok: false, recusado: false, erro: '?: timeout' }) });
  await varrerFigura(UNIT, 'ligado', CFG, m2.deps);
  assert.deepEqual(m2.soltas, []);
  assert.equal(m2.marcas.has(101), true);
});

test('erro do Kommo num cartão: loga e segue para o próximo', async () => {
  const m = mundo({ leads: [101, 102], getLeadFalha: (id) => id === 101 });
  const r = await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(r.erros, 1);
  assert.deepEqual(m.disparos, [{ robo: 24927, leadId: 102 }]);
});

test('teto conta também o disparo que falhou (Kommo fora não vira 30 tentativas por varredura)', async () => {
  const leads = Array.from({ length: MAX_DISPAROS + 3 }, (_, i) => 300 + i);
  const m = mundo({ leads, disparo: () => ({ ok: false, recusado: true, erro: '429: Too Many Requests' }) });
  await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(m.disparos.length, MAX_DISPAROS);
});

test('teto de disparos por varredura: ligar a chave não solta rajada', async () => {
  const leads = Array.from({ length: MAX_DISPAROS + 3 }, (_, i) => 200 + i);
  const m = mundo({ leads });
  const r = await varrerFigura(UNIT, 'ligado', CFG, m.deps);
  assert.equal(r.disparados, MAX_DISPAROS);
});

test('opção «só anúncio» (padrão desligada): cartão sem prova de anúncio não recebe', async () => {
  const m = mundo();
  await varrerFigura(UNIT, 'ligado', { ...CFG, soAnuncio: true }, m.deps);
  assert.equal(m.disparos.length, 0);
});
