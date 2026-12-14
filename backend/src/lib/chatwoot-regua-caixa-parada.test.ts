/**
 * A caixa que NÃO entrega (14/12/2026): o defeito de Parauapebas (caixa oficial muda desde 08/12; a régua mandava e registrava «mandei» por ela, e o mesmo lembrete
 * ia registrado pelas duas caixas). Portas falsas (sem banco, sem rede). Os números dos casos são sintéticos: nenhum nome, telefone ou id de paciente real.
 * Caixas do cenário: 2 = a que entrega (Evolution), 3 = a parada (oficial), 10 = a dos anúncios (oficial, fora da régua).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { cicloDaCaixa, type Armazem, type Chat, type DepsDoCiclo } from './chatwoot-regua-worker.js';
import { AUTOMACAO_DA_REGRA, type DadosDaUnidade } from './chatwoot-regua.js';
import { saidaDeMensagem, avaliarEnvio, type SaidaLida } from './caixa-vigia-envio.js';
import {
  _esquecerVeredictos,
  caixaSemEntrega,
  cartaoTemOMomento,
  decidirDesvio,
  momentoDaChave,
  semIdDoWhatsApp,
  type IrmaViva,
  type MemoriaDoEpisodio,
  type PortasDoDesvio,
} from './chatwoot-regua-caixa-parada.js';
import { caixasSemEnvio } from './chatwoot-modo-whatsapp.js';
import { criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { desvioDaCaixa } from './chatwoot-regua-caixa-parada.js';
import { conversaDoChatwoot } from './chatwoot-regua.js';

const HORA = 3_600_000;
const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
const CONSULTA = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' };
const ANTES_DA_VESPERA = new Date('2026-11-16T17:20:00Z');
const VESPERA = new Date('2026-11-16T17:30:00Z'); // consulta de 17/11 14:30 Belém, 24 h antes
const SLUG = 'doutor-hernia-parauapebas';
const PARADA = 3;
const ENTREGA = 2;

// ── o detector ────────────────────────────────────────────────────────────────────────────────────

const AGORA = Date.UTC(2026, 11, 14, 17, 0);
const sem = (conversaId: number, atras: number, o: Partial<SaidaLida> = {}): SaidaLida => ({ conversaId, em: AGORA - atras, status: 'sent', erro: null, modelo: true, semId: true, ...o });
const comId = (conversaId: number, atras: number, o: Partial<SaidaLida> = {}): SaidaLida => ({ conversaId, em: AGORA - atras, status: 'sent', erro: null, modelo: true, semId: false, ...o });

test('detector: 5 saídas seguidas sem id, a mais antiga com 6 h ou mais: caixa parada (o caso real de Parauapebas)', () => {
  const r = semIdDoWhatsApp([sem(1, 40 * HORA), sem(2, 30 * HORA), sem(3, 20 * HORA), sem(4, 10 * HORA), sem(5, 7 * HORA)], AGORA);
  assert.equal(r.parada, true);
  assert.equal(r.n, 5);
  assert.equal(r.desde, AGORA - 40 * HORA);
});

test('detector: com 4 saídas, ou todas com menos de 6 h, ou a de 1 h (ainda saindo): NÃO é parada', () => {
  assert.equal(semIdDoWhatsApp([sem(1, 30 * HORA), sem(2, 20 * HORA), sem(3, 10 * HORA), sem(4, 7 * HORA)], AGORA).parada, false);
  assert.equal(semIdDoWhatsApp([sem(1, 5 * HORA), sem(2, 4 * HORA), sem(3, 3 * HORA), sem(4, 2 * HORA), sem(5, 90 * 60_000)], AGORA).parada, false);
  // a que acabou de sair (menos de 1 h) nem entra na conta
  assert.equal(semIdDoWhatsApp([sem(1, 30 * HORA), sem(2, 20 * HORA), sem(3, 10 * HORA), sem(4, 7 * HORA), sem(5, 10 * 60_000)], AGORA).n, 4);
});

test('detector: uma saída COM id (ou entregue) depois corta a sequência — o canal saiu', () => {
  const lista = [sem(1, 40 * HORA), sem(2, 30 * HORA), sem(3, 20 * HORA), sem(4, 10 * HORA), sem(5, 8 * HORA), comId(6, 2 * HORA)];
  assert.equal(semIdDoWhatsApp(lista, AGORA).parada, false);
  assert.equal(semIdDoWhatsApp([...lista.slice(0, 5), sem(7, 2 * HORA, { status: 'delivered' })], AGORA).parada, false);
});

test('detector: saída «falhou» (erro próprio) e saída sem a informação do id NÃO contam; na dúvida a caixa não é parada', () => {
  const falhas = [1, 2, 3, 4, 5].map((i) => sem(i, (30 - i) * HORA, { status: 'failed', erro: 'qualquer' }));
  assert.equal(semIdDoWhatsApp(falhas, AGORA).parada, false);
  const semInformacao = [1, 2, 3, 4, 5].map((i) => ({ conversaId: i, em: AGORA - (30 - i) * HORA, status: 'sent', erro: null, modelo: true }) as SaidaLida);
  assert.equal(semIdDoWhatsApp(semInformacao, AGORA).parada, false);
});

test('saidaDeMensagem lê o source_id do CRM: ausente = sem id; presente = com id; sem o campo = não sabe', () => {
  const base = { id: 321, message_type: 1, private: false, status: 'sent', created_at: unix('2026-12-10T12:00:00Z'), content: 'oi' };
  assert.equal(saidaDeMensagem({ ...base, source_id: null }, 1)?.semId, true);
  assert.equal(saidaDeMensagem({ ...base, source_id: '' }, 1)?.semId, true);
  assert.equal(saidaDeMensagem({ ...base, source_id: 'wamid.ABC' }, 1)?.semId, false);
  assert.equal(saidaDeMensagem({ ...base }, 1)?.semId, undefined);
});

test('o vigia de envio parado diz o motivo quando todas as paradas estão sem id do WhatsApp', () => {
  const v = avaliarEnvio([sem(1, 30 * HORA), sem(2, 20 * HORA), sem(3, 10 * HORA)], AGORA);
  assert.equal(v.parado, true);
  assert.match(String(v.motivo), /não devolveu o id/);
  // com um erro explícito, vale o erro
  const v2 = avaliarEnvio([sem(1, 30 * HORA, { status: 'failed', erro: 'saldo insuficiente' }), sem(2, 20 * HORA), sem(3, 10 * HORA)], AGORA);
  assert.equal(v2.motivo, 'saldo');
});

test('a alavanca manual é a que o servidor já tem (CRM_CAIXAS_SEM_ENVIO: a mesma que esconde a caixa do «Enviar por»)', () => {
  assert.deepEqual(caixasSemEnvio({ CRM_CAIXAS_SEM_ENVIO: '3, 7,x,0' } as NodeJS.ProcessEnv), [3, 7]);
  assert.deepEqual(caixasSemEnvio({} as NodeJS.ProcessEnv), []);
});

const ctxFalso = { conta: { url: 'https://crm.exemplo', conta: 1, token: 'x' }, fetch: (async () => new Response('{}')) as unknown as typeof fetch } as unknown as ContextoChatwoot;

beforeEach(() => _esquecerVeredictos());

test('caixaSemEntrega: configurada vale na hora, sem ler o CRM; oficial sem prova NÃO bloqueia; leitura que falha NÃO bloqueia; veredito guardado por 9 min', async () => {
  let leituras = 0;
  const saidas = async () => (leituras++, [sem(1, 40 * HORA), sem(2, 30 * HORA), sem(3, 20 * HORA), sem(4, 10 * HORA), sem(5, 7 * HORA)]);
  assert.deepEqual(await caixaSemEntrega(ctxFalso, 3, true, { env: { CRM_CAIXAS_SEM_ENVIO: '3' } as NodeJS.ProcessEnv, agora: AGORA, saidas }), { parada: true, motivo: 'configurada', n: 0, desde: null });
  assert.equal(leituras, 0);
  assert.equal((await caixaSemEntrega(ctxFalso, 2, false, { env: {}, agora: AGORA, saidas })).parada, false); // caixa que não é oficial não é examinada
  assert.equal(leituras, 0);
  const r = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA, saidas });
  assert.equal(r.parada, true);
  assert.equal(r.motivo, 'sem-id');
  assert.equal(r.n, 5);
  await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA + 5 * 60_000, saidas });
  assert.equal(leituras, 1); // guardado
  _esquecerVeredictos();
  const quebrada = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA, saidas: async () => { throw new Error('CRM fora do ar'); } });
  assert.equal(quebrada.parada, false);
});

// ── a decisão do desvio (pura) ────────────────────────────────────────────────────────────────────

const RECENTE = unix('2026-11-16T10:00:00Z');
const irma = (caixa: number, id: number, o: Partial<IrmaViva> = {}): IrmaViva => ({ caixa, id, atividade: RECENTE, attrs: {}, ...o });
const RC = 'consulta-vespera|2026-11-17T14:30';
const nenhum = new Map<number, ReadonlySet<string>>();
const decidir = (irmas: IrmaViva[], feitos: ReadonlyMap<number, ReadonlySet<string>> = nenhum, rc = RC, contatoId: number | null = 7) => decidirDesvio({ contatoId }, rc, irmas, ENTREGA, feitos, VESPERA.getTime());

test('desvio: quem só tem a caixa parada (e tem contato) recebe pela que entrega, criando UMA conversa', () => {
  assert.deepEqual(decidir([]), { tipo: 'mandar', conversa: null });
  assert.deepEqual(decidir([], nenhum, RC, null), { tipo: 'segurar', motivo: 'sem-contato' });
});

test('desvio: quem tem conversa VIVA na 10 (anúncios) NUNCA é desviado, com ou sem conversa na 2', () => {
  assert.deepEqual(decidir([irma(10, 900)]), { tipo: 'segurar', motivo: 'outra-caixa-viva' });
  assert.deepEqual(decidir([irma(2, 50), irma(10, 900)]), { tipo: 'segurar', motivo: 'outra-caixa-viva' });
});

test('desvio: conversa velha e resolvida da 10 (mais de 30 dias, sem a consulta) NÃO segura o lembrete; com a mesma consulta segura, por mais velha que seja', () => {
  const velha = unix('2026-08-01T10:00:00Z');
  assert.deepEqual(decidir([irma(10, 900, { atividade: velha })]), { tipo: 'mandar', conversa: null });
  assert.deepEqual(decidir([irma(10, 900, { atividade: velha, attrs: { data_consulta: '2026-11-17', hora_consulta: '14:30' } })]), { tipo: 'segurar', motivo: 'outra-caixa-viva' });
});

test('desvio: a conversa da 2 com a MESMA consulta decide sozinha; a que já mandou segura; a de consulta diferente leva o recado (a mais ativa)', () => {
  assert.deepEqual(decidir([irma(2, 50, { attrs: { data_consulta: '2026-11-17', hora_consulta: '14:30' } })]), { tipo: 'segurar', motivo: 'a-conversa-viva-decide' });
  assert.deepEqual(decidir([irma(2, 50)], new Map([[50, new Set([RC])]])), { tipo: 'segurar', motivo: 'ja-mandado' });
  assert.deepEqual(decidir([irma(2, 50, { atividade: RECENTE - 100 }), irma(2, 51, { atividade: RECENTE })]), { tipo: 'mandar', conversa: 51 });
});

test('desvio, SESSÃO (campo proxima_sessao): conversa da 2 sem cartão NÃO é «a que decide» (campo vazio nunca casa); com a mesma sessão, decide sozinha', () => {
  const sessao = 'sessao-dia|2026-12-16T14:00';
  assert.deepEqual(decidir([irma(2, 50)], nenhum, sessao), { tipo: 'mandar', conversa: 50 });
  assert.deepEqual(decidir([irma(2, 50, { attrs: { proxima_sessao: '2026-12-16', hora_sessao: '14:00' } })], nenhum, sessao), { tipo: 'segurar', motivo: 'a-conversa-viva-decide' });
  assert.deepEqual(decidir([irma(2, 50, { attrs: { proxima_sessao: '2026-12-16', hora_sessao: '15:00' } })], nenhum, sessao), { tipo: 'mandar', conversa: 50 });
});

test('momentoDaChave e cartaoTemOMomento: a chave diz a data e a hora; sem data na chave nada casa', () => {
  assert.deepEqual(momentoDaChave('2026-11-17T14:30'), { data: '2026-11-17', hora: '14:30' });
  assert.deepEqual(momentoDaChave('2026-11-17'), { data: '2026-11-17', hora: null });
  assert.equal(momentoDaChave('agendado@x'), null);
  assert.equal(cartaoTemOMomento({}, { data: '2026-11-17', hora: null }), false);
  assert.equal(cartaoTemOMomento({ data_consulta: '2026-11-17' }, { data: '2026-11-17', hora: null }), true);
  assert.equal(decidir([irma(2, 50, { attrs: { data_consulta: '2026-11-17', hora_consulta: '14:30' } })], nenhum, 'consulta-vespera|chave-sem-data').tipo, 'mandar');
});

test('o episódio fica gravado: depois de aberto a caixa SEGUE parada mesmo que as saídas sem id saiam da janela, até sair uma com id ou entrar uma mensagem de paciente', async () => {
  const guardado: { aberto: { desde: number } | null; fim: number | null } = { aberto: null, fim: null };
  const memoria: MemoriaDoEpisodio = {
    async aberto() {
      return guardado.aberto;
    },
    async ultimoFim() {
      return guardado.fim;
    },
    async abrir(_c, desde) {
      guardado.aberto = { desde };
    },
    async fechar(_c, desde) {
      assert.equal(desde, guardado.aberto?.desde);
      guardado.aberto = null;
      guardado.fim = AGORA;
    },
  };
  const prova = [sem(1, 40 * HORA), sem(2, 30 * HORA), sem(3, 20 * HORA), sem(4, 10 * HORA), sem(5, 7 * HORA)];
  const nunca = async () => false;
  const r1 = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA, saidas: async () => prova, memoria, entrouDepois: nunca });
  assert.equal(r1.parada, true);
  assert.equal(guardado.aberto?.desde, AGORA - 40 * HORA); // gravado
  // 8 dias depois a prova velha saiu da janela, mas o episódio vale
  _esquecerVeredictos();
  const r2 = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA + 8 * 24 * HORA, saidas: async () => [], memoria, entrouDepois: nunca });
  assert.equal(r2.parada, true);
  // leitura que falha com episódio aberto: SEGUE parada (não é prova de que voltou)
  _esquecerVeredictos();
  const r3 = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA + 9 * 24 * HORA, saidas: async () => { throw new Error('CRM fora do ar'); }, memoria, entrouDepois: nunca });
  assert.equal(r3.parada, true);
  // um paciente escreveu na caixa depois do começo do episódio: voltou, o episódio fecha
  _esquecerVeredictos();
  const r4 = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA + 10 * 24 * HORA, saidas: async () => [], memoria, entrouDepois: async () => true });
  assert.equal(r4.parada, false);
  assert.equal(guardado.aberto, null);
  // e a prova velha de ANTES do fim não reabre a caixa
  _esquecerVeredictos();
  const r5 = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA + 10 * 24 * HORA + HORA, saidas: async () => prova.map((s) => ({ ...s, em: s.em - 1 })), memoria, entrouDepois: nunca });
  assert.equal(r5.parada, false);
});

test('o episódio fecha também com uma saída COM id depois do começo dele', async () => {
  let aberto: { desde: number } | null = { desde: AGORA - 40 * HORA };
  const memoria: MemoriaDoEpisodio = { aberto: async () => aberto, ultimoFim: async () => null, abrir: async () => undefined, fechar: async () => void (aberto = null) };
  const r = await caixaSemEntrega(ctxFalso, 3, true, { env: {}, agora: AGORA, saidas: async () => [comId(9, 2 * HORA)], memoria, entrouDepois: async () => false });
  assert.equal(r.parada, false);
  assert.equal(aberto, null);
});

// ── o ciclo da régua com a caixa parada ───────────────────────────────────────────────────────────

function bruta(id: number, attrs: Record<string, unknown> = CONSULTA) {
  return {
    id,
    created_at: unix('2026-10-01T12:00:00Z'),
    labels: [],
    custom_attributes: attrs,
    meta: { sender: { id: id * 10, name: 'Paciente de Teste', phone_number: `+55949${String(90000000 + id).slice(-8)}` }, assignee: { name: 'Ana' } },
    last_non_activity_message: { message_type: 0, private: false, created_at: unix('2026-11-16T10:00:00Z'), sender: { id: 5, type: 'contact' } },
  };
}

interface Linha { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }

/** Um armazém COMPARTILHADO entre as caixas (como o banco: a UNIQUE é por caixa, conversa, regra e chave). */
function armazemComum() {
  const linhas: Linha[] = [];
  const armazem: Armazem = {
    async vistos() {
      return [];
    },
    async salvar() {},
    async feitos(caixa) {
      return linhas.filter((l) => l.caixa === caixa).map((l) => ({ conversationId: l.conversationId, regra: l.regra, chave: l.chave, modo: l.modo }));
    },
    async registrar(l) {
      if (linhas.some((x) => x.caixa === l.caixa && x.conversationId === l.conversationId && x.regra === l.regra && x.chave === l.chave)) return false;
      linhas.push(l);
      return true;
    },
    async desfazer(conversationId, regra, chave, caixa) {
      const i = linhas.findIndex((x) => x.caixa === caixa && x.conversationId === conversationId && x.regra === regra && x.chave === chave);
      if (i >= 0) linhas.splice(i, 1);
    },
    async enviadasDesde() {
      return 0;
    },
  };
  return { armazem, linhas };
}

/** O Chatwoot de mentira: uma lista de conversas por caixa e o registro de tudo que foi escrito. */
function chatComum(porCaixa: Record<number, unknown[]>) {
  const escritas: Array<{ conversa: number; texto: string; privada: boolean; template?: unknown }> = [];
  const chat = (caixa: number): Chat => ({
    async pagina(_cx, pagina) {
      return (porCaixa[caixa] ?? []).slice((pagina - 1) * 25, pagina * 25);
    },
    async mensagem(conversa, texto, privada, template) {
      escritas.push({ conversa, texto, privada, template });
    },
    async ultimaDoPaciente() {
      return new Date('2026-11-16T10:00:00Z');
    },
    async templatesAprovados() {
      return new Map();
    },
    async etiquetas() {},
    async atributos() {},
    async prioridade() {},
    async atribuir() {},
    async ultimaPublica() {
      return null;
    },
  });
  return { chat, escritas };
}

function portas(irmas: IrmaViva[], o: { criaFalha?: boolean } = {}) {
  const criadas: number[] = [];
  const p: PortasDoDesvio = {
    entrega: ENTREGA,
    async irmas() {
      return irmas;
    },
    async criarConversa(c) {
      if (o.criaFalha) throw new Error('o CRM recusou');
      criadas.push(c.id);
      return 5000 + c.id;
    },
  };
  return { p, criadas };
}

async function ciclos(cx: ReturnType<typeof armazemComum>, chat: Chat, caixaParada: DepsDoCiclo['caixaParada'], caixa = PARADA) {
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat, pausa: async () => undefined, caixaParada };
  await cicloDaCaixa(deps, caixa, SLUG, 'ligado', U, ANTES_DA_VESPERA);
  return cicloDaCaixa(deps, caixa, SLUG, 'ligado', U, VESPERA);
}

test('REGRESSÃO do defeito: caixa parada SEM desvio (ou desligado): o lembrete NÃO sai e NÃO é registrado como mandado', async () => {
  for (const parada of [{ motivo: 'sem-id' as const, desvio: 'desligado' as const, portas: portas([]).p }, { motivo: 'sem-id' as const, desvio: 'ligado' as const, portas: null }]) {
    const cx = armazemComum();
    const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
    const r = await ciclos(cx, chat(PARADA), parada);
    assert.deepEqual(escritas, []);
    assert.deepEqual(cx.linhas, []); // nada de «mandei» para um lembrete que não saiu
    assert.equal(r.semEntrega, 1);
    assert.equal(r.disparos, 0);
  }
});

test('desvio LIGADO: quem só tem a caixa parada recebe UMA vez pela que entrega, em texto, e o ciclo seguinte não repete', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p, criadas } = portas([]);
  const parada = { motivo: 'sem-id' as const, desvio: 'ligado' as const, portas: p };
  const r = await ciclos(cx, chat(PARADA), parada);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.conversa, 5001); // a conversa criada na caixa que entrega, não a da parada
  assert.equal(escritas[0]!.privada, false);
  assert.equal(escritas[0]!.template, undefined); // a caixa que entrega não tem janela de 24 h: texto livre
  assert.ok(escritas[0]!.texto.startsWith('Olá, Paciente. A sua consulta é amanhã.'));
  assert.deepEqual(criadas, [1]);
  assert.equal(r.desviados, 1);
  assert.equal(r.disparos, 1);
  // a linha da parada (mandado) e a «coberta» na conversa da caixa que entrega
  assert.deepEqual(cx.linhas.map((l) => `${l.caixa}/${l.conversationId}/${l.regra}/${l.modo}`).sort(), [`2/5001/consulta-vespera/coberto`, `3/1/consulta-vespera/ligado`]);
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat: chat(PARADA), pausa: async () => undefined, caixaParada: parada };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date(VESPERA.getTime() + 600_000));
  assert.equal(escritas.length, 1);
  assert.deepEqual(criadas, [1]);
});

test('desvio LIGADO: quem tem conversa na caixa 10 (anúncios) não recebe nada, não cria conversa e não é registrado', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p, criadas } = portas([irma(10, 900)]);
  const r = await ciclos(cx, chat(PARADA), { motivo: 'sem-id', desvio: 'ligado', portas: p });
  assert.deepEqual(escritas, []);
  assert.deepEqual(criadas, []);
  assert.deepEqual(cx.linhas, []);
  assert.equal(r.desvioSegurado, 1);
});

test('UMA vez só: quem tem conversa na caixa 2 com a mesma consulta é atendido pela caixa 2 e a parada não repete (o defeito dos 21 em dobro)', async () => {
  const cx = armazemComum();
  // a mesma pessoa nas duas caixas: a conversa 1 (parada) e a 50 (que entrega), as duas com a consulta de 17/11 14:30 no cartão
  const comum = chatComum({ [PARADA]: [bruta(1)], [ENTREGA]: [bruta(50)] });
  const { p, criadas } = portas([irma(ENTREGA, 50, { attrs: { data_consulta: CONSULTA.data_consulta, hora_consulta: CONSULTA.hora_consulta } })]);
  const parada = { motivo: 'sem-id' as const, desvio: 'ligado' as const, portas: p };
  // a caixa 2 corre primeiro (2 vem antes de 3), como no worker
  await ciclos(cx, comum.chat(ENTREGA), undefined, ENTREGA);
  const r = await ciclos(cx, comum.chat(PARADA), parada);
  const publicas = comum.escritas.filter((e) => !e.privada);
  assert.equal(publicas.length, 1, 'a pessoa recebe o lembrete UMA vez');
  assert.equal(publicas[0]!.conversa, 50);
  assert.deepEqual(criadas, []);
  assert.equal(r.desvioSegurado, 1);
  assert.equal(r.desviados, 0);
});

test('conversa na caixa 2 SEM a mesma consulta: o recado vai por ela (sem criar outra) e a caixa 2 não o repete depois', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p, criadas } = portas([irma(ENTREGA, 50)]);
  const parada = { motivo: 'sem-id' as const, desvio: 'ligado' as const, portas: p };
  const r = await ciclos(cx, chat(PARADA), parada);
  assert.deepEqual(criadas, []);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.conversa, 50);
  assert.equal(r.desviados, 1);
  // se a caixa 2 passar a ter a mesma consulta no cartão, o ciclo dela enxerga o «coberto» e não repete
  const viva = chatComum({ [ENTREGA]: [bruta(50)] });
  await ciclos(cx, viva.chat(ENTREGA), undefined, ENTREGA);
  assert.deepEqual(viva.escritas.filter((e) => !e.privada), []);
});

test('as portas de verdade: criar a conversa vincula o contato à caixa que entrega, cria UMA conversa e ela passa a valer para o resto do ciclo (o 2º lembrete não abre outra)', async () => {
  const chamadas: string[] = [];
  const fakeFetch = (async (url: string, init?: { method?: string }) => {
    const m = init?.method ?? 'GET';
    const caminho = String(url).replace(/^.*\/accounts\/\d+\//, '').replace(/\?.*$/, '');
    chamadas.push(`${m} ${caminho}`);
    const corpo = m === 'GET' && caminho === 'conversations' ? { data: { payload: [] } } : m === 'GET' ? { payload: { contact_inboxes: [] } } : caminho.endsWith('contact_inboxes') ? { source_id: 'vinculo-1' } : { id: 777 };
    return new Response(JSON.stringify(corpo), { status: 200 });
  }) as unknown as typeof fetch;
  const chavesDoAmbiente = ['CHATWOOT_URL', 'CHATWOOT_API_TOKEN', 'CHATWOOT_CONTA_ID'] as const;
  const antes = chavesDoAmbiente.map((k) => process.env[k]);
  process.env.CHATWOOT_URL = 'https://crm.exemplo';
  process.env.CHATWOOT_API_TOKEN = 'token-falso';
  process.env.CHATWOOT_CONTA_ID = '1'; // Parauapebas mora na conta do ambiente
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo', conta: 1, token: 'token-falso' }, { fetch: fakeFetch });
  const portasReais = desvioDaCaixa(ctx, SLUG, PARADA);
  assert.ok(portasReais);
  assert.equal(portasReais!.entrega, ENTREGA);
  const c = conversaDoChatwoot(bruta(1))!;
  assert.deepEqual(await portasReais!.irmas(c), []);
  assert.equal(await portasReais!.criarConversa(c), 777);
  assert.deepEqual((await portasReais!.irmas(c)).map((i) => [i.caixa, i.id]), [[ENTREGA, 777]]); // o 2º lembrete da mesma pessoa, no mesmo ciclo, vai por ela
  assert.equal(chamadas.filter((x) => x === 'POST conversations').length, 1);
  assert.equal(chamadas.filter((x) => x === 'POST contacts/10/contact_inboxes').length, 1);
  assert.ok(!chamadas.some((x) => x.startsWith('POST conversations/')), 'não escreveu mensagem nenhuma: só criou a conversa');
  chavesDoAmbiente.forEach((k, i) => (antes[i] === undefined ? delete process.env[k] : (process.env[k] = antes[i])));
});

test('desvio no PAPEL: decide e conta, mas NÃO cria conversa, NÃO escreve e NÃO registra (o seco cobre o caminho novo)', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p, criadas } = portas([]);
  const r = await ciclos(cx, chat(PARADA), { motivo: 'sem-id', desvio: 'seco', portas: p });
  assert.deepEqual(escritas, []);
  assert.deepEqual(criadas, []);
  assert.deepEqual(cx.linhas, []);
  assert.equal(r.desvioNoPapel, 1);
});

test('desvio no PAPEL: quem tem cartão ativo no Kommo NÃO conta como «mandaria» (a medição é a do envio real)', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p } = portas([]);
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat: chat(PARADA), pausa: async () => undefined, kommo: async () => ({ leadId: 777 }), caixaParada: { motivo: 'sem-id', desvio: 'seco', portas: p } };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, ANTES_DA_VESPERA);
  const r = await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, VESPERA);
  assert.equal(r.desvioNoPapel, 0);
  assert.equal(r.desvioSegurado, 1);
  assert.deepEqual(escritas, []);
});

test('desvio LIGADO + cartão ativo no Kommo: nada vai pela caixa que entrega e não cria conversa (os robôs do Kommo falam); a nota fica na conversa de origem', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p, criadas } = portas([]);
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat: chat(PARADA), pausa: async () => undefined, kommo: async () => ({ leadId: 777 }), caixaParada: { motivo: 'sem-id', desvio: 'ligado', portas: p } };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, ANTES_DA_VESPERA);
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, VESPERA);
  assert.deepEqual(criadas, []);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.conversa, 1);
  assert.equal(escritas[0]!.privada, true);
});

test('criar a conversa FALHA: nada sai, nada fica registrado (tenta no ciclo seguinte)', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const { p } = portas([], { criaFalha: true });
  const r = await ciclos(cx, chat(PARADA), { motivo: 'sem-id', desvio: 'ligado', portas: p });
  assert.deepEqual(escritas, []);
  assert.deepEqual(cx.linhas, []);
  assert.equal(r.falhas, 1);
});

test('o desvio só leva LEMBRETE de consulta: as outras rotinas (retomada de lead, ex-lead) esperam e nada é registrado', async () => {
  const cx = armazemComum();
  const perdido = bruta(1, { etapa: 'Perdido' });
  const { chat, escritas } = chatComum({ [PARADA]: [perdido] });
  const { p } = portas([]);
  const parada = { motivo: 'sem-id' as const, desvio: 'ligado' as const, portas: p };
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat: chat(PARADA), pausa: async () => undefined, caixaParada: parada };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date('2026-11-16T10:00:00Z'));
  // a etapa vira «Perdido» agora; 48 h, 96 h e 120 h depois a régua mandaria os follow-ups: nenhum sai pela caixa parada
  for (const dias of [3, 5, 6]) await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date(new Date('2026-11-16T10:00:00Z').getTime() + dias * 86_400_000));
  assert.deepEqual(escritas.filter((e) => !e.privada), []);
  assert.deepEqual(cx.linhas.filter((l) => l.modo === 'ligado'), []);
});

test('caixa que ENTREGA não muda nada: sem `caixaParada` o lembrete sai pela própria caixa, como sempre', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [ENTREGA]: [bruta(1)] });
  const r = await ciclos(cx, chat(ENTREGA), undefined, ENTREGA);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.conversa, 1);
  assert.equal(r.semEntrega, 0);
});

test('catálogo: a automação do desvio existe, nasce desligada, tem seco e o catálogo continua válido', () => {
  const a = automacaoPorId('chatwoot-regua-desvio');
  assert.ok(a);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.exigeSecoAntes, true);
  assert.equal(a!.risco, 'manda-mensagem');
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(AUTOMACAO_DA_REGRA['consulta-vespera'], undefined); // lembrete de consulta é da régua, não de rotina
});
