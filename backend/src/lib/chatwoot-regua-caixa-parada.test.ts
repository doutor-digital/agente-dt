/**
 * A caixa que NÃO entrega (14/12/2026): o defeito de Parauapebas (caixa oficial muda desde 08/12; a régua mandava e registrava «mandei» por ela, e o mesmo lembrete
 * ia registrado pelas duas caixas). Portas falsas (sem banco, sem rede). Os números dos casos são sintéticos: nenhum nome, telefone ou id de paciente real.
 * Caixas do cenário: 2 = a que entrega (Evolution), 3 = a parada (oficial), 10 = a dos anúncios (oficial, fora da régua).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { cicloDaCaixa, type Armazem, type Chat, type DepsDoCiclo } from './chatwoot-regua-worker.js';
import { type DadosDaUnidade } from './chatwoot-regua.js';
import { saidaDeMensagem, avaliarEnvio, type SaidaLida } from './caixa-vigia-envio.js';
import { _esquecerVeredictos, caixaSemEntrega, semIdDoWhatsApp, type MemoriaDoEpisodio } from './chatwoot-regua-caixa-parada.js';
import { caixasSemEnvio } from './chatwoot-modo-whatsapp.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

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

async function ciclos(cx: ReturnType<typeof armazemComum>, chat: Chat, caixaParada: DepsDoCiclo['caixaParada'], caixa = PARADA) {
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat, pausa: async () => undefined, caixaParada };
  await cicloDaCaixa(deps, caixa, SLUG, 'ligado', U, ANTES_DA_VESPERA);
  return cicloDaCaixa(deps, caixa, SLUG, 'ligado', U, VESPERA);
}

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

const PARADA_CFG = { motivo: 'sem-id' as const, chamarPor: 'chame pelo WhatsApp da unidade (caixa 2).' };

test('REGRESSÃO do defeito: caixa parada — o lembrete NÃO sai ao paciente, NÃO é registrado como mandado e fica UMA nota privada dizendo por onde chamar', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [PARADA]: [bruta(1)] });
  const r = await ciclos(cx, chat(PARADA), PARADA_CFG);
  assert.equal(escritas.filter((e) => !e.privada).length, 0);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.privada, true);
  assert.match(escritas[0]!.texto, /NÃO enviei.*caixa 3.*NÃO chegou ao paciente.*caixa 2/s);
  assert.deepEqual(cx.linhas.map((l) => l.regra), ['consulta-vespera!parada']); // nenhuma linha «consulta-vespera» (mandado)
  assert.equal(r.semEntrega, 1);
  assert.equal(r.disparos, 0);
  // o ciclo seguinte não repete a nota
  const deps: DepsDoCiclo = { armazem: cx.armazem, chat: chat(PARADA), pausa: async () => undefined, caixaParada: PARADA_CFG };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date(VESPERA.getTime() + 600_000));
  assert.equal(escritas.length, 1);
});

test('caixa parada: a nota que falha desfaz o registro (tenta no ciclo seguinte); as outras rotinas ficam em silêncio e nada é registrado', async () => {
  const cx = armazemComum();
  const { chat } = chatComum({ [PARADA]: [bruta(1)] });
  const falha: Chat = { ...chat(PARADA), async mensagem() { throw new Error('CRM fora'); } };
  const r = await ciclos(cx, falha, PARADA_CFG);
  assert.deepEqual(cx.linhas, []);
  assert.equal(r.falhas, 1);
  // retomada de lead (não é lembrete): silêncio total
  const cx2 = armazemComum();
  const c2 = chatComum({ [PARADA]: [bruta(1, { etapa: 'Perdido' })] });
  const deps: DepsDoCiclo = { armazem: cx2.armazem, chat: c2.chat(PARADA), pausa: async () => undefined, caixaParada: PARADA_CFG };
  await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date('2026-11-16T10:00:00Z'));
  for (const dias of [3, 5, 6]) await cicloDaCaixa(deps, PARADA, SLUG, 'ligado', U, new Date(new Date('2026-11-16T10:00:00Z').getTime() + dias * 86_400_000));
  assert.deepEqual(c2.escritas, []);
  assert.deepEqual(cx2.linhas.filter((l) => l.modo === 'ligado'), []);
});

test('caixa que ENTREGA não muda nada: sem caixaParada o lembrete sai pela própria caixa, como sempre', async () => {
  const cx = armazemComum();
  const { chat, escritas } = chatComum({ [ENTREGA]: [bruta(1)] });
  const r = await ciclos(cx, chat(ENTREGA), undefined, ENTREGA);
  assert.equal(escritas.length, 1);
  assert.equal(escritas[0]!.privada, false);
  assert.equal(r.semEntrega, 0);
});
