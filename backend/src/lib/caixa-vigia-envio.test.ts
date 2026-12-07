/**
 * Vigia de ENVIO PARADO: o que SAI do CRM pela caixa oficial e não vira «entregue». Banco, CRM e WhatsApp de mentira. Prova:
 *  - DISPARA: 3 ou mais mensagens nossas «enviadas» há mais de 1 h sem entrega depois, ou 1 que falhou com erro de saldo; o texto aprovado, palavra por palavra;
 *  - NÃO DISPARA: 1–2 paradas (celular desligado), mensagem ainda dentro de 1 h, canal que entregou depois, eco do celular, entrada do paciente;
 *  - SECO: só anota «mandaria…» (~seco) e não manda nada;
 *  - UMA VEZ por episódio, repete só a cada 6 h, e avisa UMA vez quando voltar;
 *  - o aviso vai SÓ ao João (porta `avisar`), com chave própria; envio que falha é desfeito e tentado de novo.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';

Object.defineProperty(prisma, 'systemLog', { value: { create: async () => ({}) }, configurable: true });

const V = await import('./caixa-vigia-envio.js');
const { automacaoPorId, verificarCatalogo } = await import('./automacoes.js');
const { _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
type Estado = import('./automacoes-estado.js').Estado;
type SaidaLida = import('./caixa-vigia-envio.js').SaidaLida;

const MIN = 60_000;
const HORA = 3_600_000;
const FUSO = 'America/Sao_Paulo';
// terça 24/11/2026 às 10h em São Paulo (13h UTC)
let agora = Date.UTC(2026, 10, 24, 13, 0);
const atras = (ms: number) => agora - ms;

const parada = (conversaId: number, quando: number, o: Partial<SaidaLida> = {}): SaidaLida => ({ conversaId, em: quando, status: 'sent', erro: null, modelo: true, ...o });
const entregue = (conversaId: number, quando: number): SaidaLida => ({ conversaId, em: quando, status: 'delivered', erro: null, modelo: true });

let saidas: SaidaLida[];
let linhas: Map<string, { caixa: number; regra: string; chave: string; texto: string; modo: string; criadoEm: number }>;
let avisos: Array<{ texto: string; chave: string }>;
let avisoFunciona = true;
let leituraFalha = false;

function deps(modo: Estado) {
  return {
    estado: () => modo,
    unidade: async (slug: string) => ({ slug, nome: 'Doutor Hérnia Parauapebas', fuso: FUSO }),
    saidas: async () => {
      if (leituraFalha) throw new Error('CRM fora do ar');
      return saidas;
    },
    ultimo: async (caixa: number, regra: string) => {
      const ls = [...linhas.values()].filter((l) => l.caixa === caixa && l.regra === regra).sort((x, y) => y.criadoEm - x.criadoEm);
      return ls[0] ? { chave: ls[0].chave, criadoEm: ls[0].criadoEm } : null;
    },
    registrar: async (l: { caixa: number; regra: string; chave: string; modo: string; texto: string }) => {
      const k = `${l.caixa}|${l.regra}|${l.chave}`;
      if (linhas.has(k)) return false;
      linhas.set(k, { ...l, criadoEm: agora });
      return true;
    },
    desfazer: async (l: { caixa: number; regra: string; chave: string }) => {
      linhas.delete(`${l.caixa}|${l.regra}|${l.chave}`);
    },
    avisar: async (texto: string, chave: string) => {
      if (!avisoFunciona) return false;
      avisos.push({ texto, chave });
      return true;
    },
    agora: () => agora,
  };
}
const rodar = (modo: Estado) => V.cicloDoEnvio(deps(modo) as never, 3, 'doutor-hernia-parauapebas');
const regras = () => [...linhas.values()].map((l) => l.regra).sort();

beforeEach(() => {
  agora = Date.UTC(2026, 10, 24, 13, 0);
  saidas = [];
  linhas = new Map();
  avisos = [];
  avisoFunciona = true;
  leituraFalha = false;
});

// ── catálogo ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('catálogo: as duas chaves novas existem, têm seco, NASCEM DESLIGADAS e o catálogo segue válido', () => {
  _esquecerOBancoParaTeste();
  for (const [id, chave] of [
    ['chatwoot-aviso-envio-parado', 'CHATWOOT_AVISO_ENVIO_PARADO_SLUGS'],
    ['chatwoot-aviso-mencao', 'CHATWOOT_AVISO_MENCAO_SLUGS'],
  ] as const) {
    const a = automacaoPorId(id);
    assert.ok(a && a.temSeco && a.exigeSecoAntes && a.quandoVazio === 'desligado' && a.chave === chave, id);
    assert.equal(V.estadoDoEnvioParado('doutor-hernia-parauapebas', {} as never), 'desligado');
  }
  assert.deepEqual(verificarCatalogo(), []);
});

// ── puro ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('saidaDeMensagem: só saída NOSSA e pública; o eco do celular, a entrada, a nota e a atividade não contam; status numérico do enum também lê', () => {
  const base = { id: 1, private: false, created_at: Math.floor(agora / 1000), content: 'oi' };
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1, status: 'sent' }, 9)?.status, 'sent');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1, status: 0 }, 9)?.status, 'sent');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1, status: 3, content_attributes: { external_error: 'Saldo insuficiente' } }, 9)?.erro, 'Saldo insuficiente');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 3, status: 'sent' }, 9)?.modelo, true);
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 0, status: 'sent' }, 9), null, 'entrada do paciente');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1, status: 'sent', private: true }, 9), null, 'nota privada');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1, status: 'sent', content_attributes: { external_echo: true } }, 9), null, 'eco do celular');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 2, status: 'sent' }, 9), null, 'atividade');
  assert.equal(V.saidaDeMensagem({ ...base, message_type: 1 }, 9), null, 'sem status não dá para saber');
});

test('textos: o aprovado, palavra por palavra (saldo, motivo desconhecido, erro claro) e o «voltou»', () => {
  const desde = Date.UTC(2026, 10, 23, 17, 0); // ontem 14h em SP
  const v = (m: string | null, n = 12, soModelos = true) => ({ parado: true, n, desde, motivo: m, soModelos, ultimaEntregue: null });
  const t = (m: string | null, n?: number, so?: boolean) => V.textoEnvioParado({ nome: 'Doutor Hérnia Parauapebas', v: v(m, n, so), desde, agora, fuso: FUSO });
  assert.equal(t('saldo'), 'Doutor Digital · Parauapebas\n🚫 Mensagens automáticas NÃO estão saindo\n12 lembretes parados desde ontem 14h\nMotivo: saldo do WhatsApp oficial acabou\n→ Recarregar no Kapso');
  assert.equal(t(null), 'Doutor Digital · Parauapebas\n🚫 Mensagens automáticas NÃO estão saindo\n12 lembretes parados desde ontem 14h\nMotivo: desconhecido — confira o Kapso\n→ Conferir no Kapso');
  assert.match(t('Número bloqueado'), /Motivo: Número bloqueado\n→ Conferir no Kapso$/);
  assert.match(t('saldo', 1), /1 lembrete parado desde/);
  assert.match(t('saldo', 5, false), /5 mensagens paradas desde/);
  assert.equal(V.textoVoltou('Doutor Hérnia Parauapebas'), 'Doutor Digital · Parauapebas\n✅ Mensagens voltaram a sair');
  assert.equal(V.quandoCurto(Date.UTC(2026, 10, 24, 17, 20), agora, FUSO), 'hoje 14h20');
  assert.equal(V.quandoCurto(Date.UTC(2026, 10, 20, 17, 0), agora, FUSO), '20/11 14h');
});

test('avaliarEnvio: erro de saldo reconhecido; erro com número longo é mascarado; resposta que não fala de saldo vira o motivo (curto)', () => {
  const f = (erro: string) => V.avaliarEnvio([parada(1, atras(5 * MIN), { status: 'failed', erro })], agora);
  assert.equal(f('(#131042) Business eligibility payment issue').motivo, 'saldo');
  assert.equal(f('Insufficient balance').parado, true);
  assert.equal(f('Saldo insuficiente na conta').motivo, 'saldo');
  const outro = f('Número 5594999990000 bloqueado');
  assert.equal(outro.parado, false, 'uma falha sem saldo sozinha não dispara');
  assert.equal(outro.motivo, 'Número … bloqueado', 'telefone mascarado');
});

// ── dispara / não dispara ───────────────────────────────────────────────────────────────────────────────────────────

test('DISPARA: 3 enviadas há mais de 1 h sem entrega → avisa o João (e só o João), texto aprovado, linha gravada ANTES', async () => {
  saidas = [parada(1, atras(20 * HORA)), parada(2, atras(10 * HORA)), parada(3, atras(2 * HORA))];
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]!.texto, /^Doutor Digital · Parauapebas\n🚫 Mensagens automáticas NÃO estão saindo\n3 lembretes parados desde ontem 14h\nMotivo: desconhecido — confira o Kapso\n→ Conferir no Kapso$/);
  assert.deepEqual(regras(), ['envio-parado']);
});

test('DISPARA com erro de saldo em UMA mensagem que falhou', async () => {
  saidas = [parada(1, atras(10 * MIN), { status: 'failed', erro: '(#131042) payment issue' })];
  assert.equal(await rodar('ligado'), 'avisou');
  assert.match(avisos[0]!.texto, /Motivo: saldo do WhatsApp oficial acabou\n→ Recarregar no Kapso$/);
});

test('NÃO dispara: 1–2 paradas, mensagem com menos de 1 h, e canal que entregou DEPOIS (só vale o que veio depois da última entregue)', async () => {
  saidas = [parada(1, atras(5 * HORA)), parada(2, atras(4 * HORA))];
  assert.equal(await rodar('ligado'), 'ok', 'só 2');
  saidas = [parada(1, atras(50 * MIN)), parada(2, atras(40 * MIN)), parada(3, atras(30 * MIN))];
  assert.equal(await rodar('ligado'), 'ok', 'ainda dentro de 1 h');
  saidas = [parada(1, atras(9 * HORA)), parada(2, atras(8 * HORA)), parada(3, atras(7 * HORA)), entregue(4, atras(3 * HORA)), parada(5, atras(2 * HORA))];
  assert.equal(await rodar('ligado'), 'ok', 'entregou depois das paradas: o canal está saindo');
  assert.equal(avisos.length, 0);
  assert.equal(linhas.size, 0);
});

test('sem leitura do CRM: não avisa e não anota nada', async () => {
  leituraFalha = true;
  assert.equal(await rodar('ligado'), 'sem-leitura');
  assert.equal(avisos.length + linhas.size, 0);
});

test('desligado: não lê nada', async () => {
  saidas = [parada(1, atras(5 * HORA)), parada(2, atras(5 * HORA)), parada(3, atras(5 * HORA))];
  assert.equal(await rodar('desligado'), 'desligado');
  assert.equal(avisos.length + linhas.size, 0);
});

// ── seco ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: decide e anota «mandaria ao João…» (~seco) UMA vez; não manda nada', async () => {
  saidas = [parada(1, atras(20 * HORA)), parada(2, atras(10 * HORA)), parada(3, atras(2 * HORA))];
  assert.equal(await rodar('seco'), 'seco');
  assert.equal(avisos.length, 0, 'nada vai ao João');
  assert.deepEqual(regras(), ['envio-parado~seco']);
  assert.match([...linhas.values()][0]!.texto, /^mandaria ao João: Doutor Digital · Parauapebas/);
  assert.equal(await rodar('seco'), 'aguarda', 'o ciclo seguinte não repete');
  assert.equal(linhas.size, 1);
  // ligando: o seco não impede (as linhas do ligado são outras)
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 1);
});

// ── uma vez, repete a cada 6 h, volta ──────────────────────────────────────────────────────────────────────────────

test('UMA VEZ por episódio; repete SÓ depois de 6 h, enquanto durar; a mensagem diz «desde» o começo do episódio', async () => {
  const inicio = atras(20 * HORA);
  saidas = [parada(1, inicio), parada(2, atras(10 * HORA)), parada(3, atras(2 * HORA))];
  assert.equal(await rodar('ligado'), 'avisou');
  agora += 15 * MIN;
  assert.equal(await rodar('ligado'), 'aguarda');
  agora += 5 * HORA;
  assert.equal(await rodar('ligado'), 'aguarda', '5 h 15 min: ainda não');
  assert.equal(avisos.length, 1);
  agora += 1 * HORA; // 6 h 15 min depois do 1º
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 2, 'repetiu depois de 6 h');
  assert.equal(avisos[0]!.chave === avisos[1]!.chave, false, 'chave própria por repetição');
  // a mais antiga saiu da janela de 2 dias, mas o «desde» continua o do episódio
  saidas = [parada(2, atras(1 * HORA + 30 * MIN)), parada(3, atras(2 * HORA)), parada(4, atras(90 * MIN))];
  agora += 6 * HORA + MIN;
  assert.equal(await rodar('ligado'), 'avisou');
  assert.match(avisos[2]!.texto, /desde ontem 14h/);
});

test('VOLTA AO NORMAL: depois do aviso, uma mensagem entregue criada depois do começo do episódio → «✅ Mensagens voltaram a sair», UMA vez', async () => {
  saidas = [parada(1, atras(20 * HORA)), parada(2, atras(10 * HORA)), parada(3, atras(2 * HORA))];
  await rodar('ligado');
  agora += 30 * MIN;
  saidas = [...saidas, entregue(4, agora - 5 * MIN)];
  assert.equal(await rodar('ligado'), 'voltou');
  assert.equal(avisos.at(-1)!.texto, 'Doutor Digital · Parauapebas\n✅ Mensagens voltaram a sair');
  assert.equal(await rodar('ligado'), 'ok', 'o episódio fechou: não avisa de novo');
  assert.equal(avisos.length, 2);
  assert.deepEqual(regras(), ['envio-parado', 'envio-parado-voltou']);
  // e um problema NOVO depois disso abre outro episódio
  agora += 30 * HORA;
  saidas = [parada(7, agora - 5 * HORA), parada(8, agora - 4 * HORA), parada(9, agora - 3 * HORA)];
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 3);
});

test('sem aviso anterior, canal normal: nada de «voltou» sozinho', async () => {
  saidas = [entregue(1, atras(2 * HORA))];
  assert.equal(await rodar('ligado'), 'ok');
  assert.equal(avisos.length, 0);
});

test('o aviso NÃO saiu (Evolution fora do ar): a linha é desfeita e o ciclo seguinte tenta de novo; sem repetir quando saiu', async () => {
  saidas = [parada(1, atras(5 * HORA)), parada(2, atras(4 * HORA)), parada(3, atras(3 * HORA))];
  avisoFunciona = false;
  assert.equal(await rodar('ligado'), 'nao-saiu');
  assert.equal(linhas.size, 0, 'nada fica gravado como «avisado»');
  avisoFunciona = true;
  agora += 15 * MIN;
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 1);
});

test('SEM EFEITO se outra cópia do servidor gravou antes (UNIQUE): não manda em dobro', async () => {
  saidas = [parada(1, atras(5 * HORA)), parada(2, atras(4 * HORA)), parada(3, atras(3 * HORA))];
  const d = deps('ligado');
  d.registrar = async () => false;
  assert.equal(await V.cicloDoEnvio(d as never, 3, 'doutor-hernia-parauapebas'), 'ja-registrado');
  assert.equal(avisos.length, 0);
});

// ── a leitura do CRM (fetch de mentira) ─────────────────────────────────────────────────────────────────────────────

test('saidasDaCaixa: lê a ÚLTIMA mensagem de cada conversa ativa; sem status na listagem, lê a conversa; entrada e conversa velha ficam de fora', async () => {
  const seg = (ms: number) => Math.floor(ms / 1000);
  const lista = [
    { id: 1, last_activity_at: seg(atras(3 * HORA)), last_non_activity_message: { id: 11, message_type: 1, private: false, status: 'sent', created_at: seg(atras(3 * HORA)) } },
    { id: 2, last_activity_at: seg(atras(4 * HORA)), last_non_activity_message: { id: 22, message_type: 1, private: false, created_at: seg(atras(4 * HORA)) } }, // sem status: lê a conversa
    { id: 3, last_activity_at: seg(atras(5 * HORA)), last_non_activity_message: { id: 33, message_type: 0, private: false, created_at: seg(atras(5 * HORA)) } }, // entrada
    { id: 4, last_activity_at: seg(atras(100 * HORA)), last_non_activity_message: { id: 44, message_type: 1, private: false, status: 'sent', created_at: seg(atras(100 * HORA)) } }, // velha
  ];
  const chamadas: string[] = [];
  const ctx = {
    conta: { url: 'https://crm.exemplo.test', conta: 1, token: 'tk' },
    fetch: async (url: string) => {
      chamadas.push(url);
      const corpo = url.includes('/conversations/2/messages') ? { payload: [{ id: 22, message_type: 1, private: false, status: 'failed', content_attributes: { external_error: 'Saldo insuficiente' }, created_at: seg(atras(4 * HORA)) }] } : url.includes('page=1') ? { data: { payload: lista } } : { data: { payload: [] } };
      return { ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) } as never;
    },
  } as never;
  const r = await V.saidasDaCaixa(ctx, 3, atras(48 * HORA));
  assert.deepEqual(r.map((x) => [x.conversaId, x.status, x.erro]).sort(), [[1, 'sent', null], [2, 'failed', 'Saldo insuficiente']]);
  assert.ok(chamadas.every((u) => !/method=POST/.test(u)));
});

// ── correções da revisão ────────────────────────────────────────────────────────────────────────────────────────────

test('erro do DESTINATÁRIO (número sem WhatsApp, limite de marketing, modelo) NÃO é pane do canal: 3 deles não disparam; saldo no meio continua disparando', () => {
  const f = (erro: string, i: number) => parada(i, atras(5 * MIN), { status: 'failed', erro });
  const v = V.avaliarEnvio([f('(#131026) Message undeliverable', 1), f('(#131049) marketing limit per user', 2), f('Template paused', 3), f('(#132012) Parameter format mismatch', 4)], agora);
  assert.equal(v.parado, false);
  assert.equal(v.n, 0);
  const w = V.avaliarEnvio([f('(#131026) Message undeliverable', 1), f('(#131042) payment issue', 2)], agora);
  assert.equal(w.parado, true);
  assert.equal(w.motivo, 'saldo');
});

test('episódio velho (último aviso com mais de 2 dias) não fica aberto para sempre: o novo problema abre OUTRO episódio com o «desde» certo', async () => {
  saidas = [parada(1, atras(20 * HORA)), parada(2, atras(10 * HORA)), parada(3, atras(2 * HORA))];
  await rodar('ligado');
  agora += 3 * 24 * HORA; // ninguém entregou, ninguém recarregou: 3 dias depois, sem nada na janela
  saidas = [];
  assert.equal(await rodar('ligado'), 'ok', 'sem «voltou» sem prova');
  saidas = [parada(7, atras(6 * HORA)), parada(8, atras(5 * HORA)), parada(9, atras(4 * HORA))];
  assert.equal(await rodar('ligado'), 'avisou');
  assert.equal(avisos.length, 2);
  assert.match(avisos[1]!.texto, /desde hoje 04h|desde hoje 4h/, 'o desde é o do episódio NOVO, não o de 3 dias atrás');
});

test('varrerEnvioParado respeita as caixas/unidades ignoradas, só vê caixa oficial e não roda duas vezes junto', async () => {
  const visitadas: number[] = [];
  const d = deps('seco');
  d.unidade = async () => {
    throw new Error('não deveria ser chamado');
  };
  const { CAIXAS_REGUA, CAIXAS_CLOUD } = await import('./chatwoot-unidades.js');
  const cloud = Object.entries(CAIXAS_REGUA).filter(([c]) => CAIXAS_CLOUD.has(Number(c)));
  assert.ok(cloud.length > 0, 'há ao menos uma caixa oficial configurada (Parauapebas)');
  d.estado = ((slug: string) => {
    visitadas.push(1);
    return 'seco' as const;
  }) as never;
  await V.varrerEnvioParado({} as never, {} as never, d as never, { caixas: new Set(cloud.map(([c]) => Number(c))), unidades: new Set() });
  assert.equal(visitadas.length, 0, 'todas ignoradas por caixa: nem pergunta o estado');
  await V.varrerEnvioParado({} as never, {} as never, d as never, { caixas: new Set(), unidades: new Set(cloud.map(([, s]) => s)) });
  assert.equal(visitadas.length, 0, 'todas ignoradas por unidade');
});
