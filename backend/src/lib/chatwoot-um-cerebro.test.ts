/**
 * `chatwoot-um-cerebro`: o portão único das mensagens automáticas. O caso real (conversa 2722, conta 1, caixa 3), as regras (a)–(d), o seco × ligado
 * e a integração com o ciclo da régua. Sem banco e sem rede. 2026-12-07 é segunda; Belém é UTC-3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { _esquecerEsperaDoCerebro, MAX_LEITURAS_DO_CEREBRO_POR_CICLO, RELEITURA_DA_CALADA_MS, cicloDaCaixa, ESPERA_DO_TEXTO_DA_SOFIA_MS, reengajamentoNoLugar, type Armazem, type Chat, type DepsDoCiclo } from './chatwoot-regua-worker.js';
import { CAIXAS_CLOUD, type DadosDaUnidade, type Mudanca } from './chatwoot-regua.js';
import {
  categoriaDaRegra,
  decidir,
  divergenciaDaEtapa,
  linhaDoRegistro,
  linhasDaConversa,
  passarPeloPortao,
  PEDIDO_DE_CONTINUACAO,
  temOsDadosDoLembrete,
  textoUtilDaContinuacao,
  UNIDADES_DO_PILOTO,
  type EstadoReal,
  type LinhaDaConversa,
  type PortaDoCerebro,
} from './chatwoot-um-cerebro.js';
import { panoramaDaUnidade } from './automacoes-estado.js';
import { estadoDoPortao } from './chatwoot-um-cerebro-real.js';
import { mascarar, relatorio, totais } from './chatwoot-um-cerebro-relatorio.js';

const H = 3600_000;
const T0 = new Date('2026-12-04T17:54:00Z'); // a Sofia pergunta «onde dói» (14:54 em Belém)
const em = (base: Date, ms: number) => new Date(base.getTime() + ms);
const L = (papel: LinhaDaConversa['papel'], quando: Date, texto = ''): LinhaDaConversa => ({ papel, em: quando, texto });
const estado = (agora: Date, linhas: LinhaDaConversa[], extra: Partial<EstadoReal> = {}): EstadoReal => ({ agora, linhas, etiquetas: [], attrs: {}, reengajamentoMandado: false, ...extra });
const retomada = (o: Partial<Parameters<typeof decidir>[0]> = {}) => ({ regra: 'followup-48h', texto: 'Olá. Fiquei sem a sua resposta. Como está a sua dor?', foraDaJanela: false, sofiaPodeContinuar: false, ...o });
const encerramento = (o: Partial<Parameters<typeof decidir>[0]> = {}) => ({ regra: 'followup-120h', texto: 'Como não tivemos retorno, o seu atendimento será encerrado no nosso sistema.', foraDaJanela: true, sofiaPodeContinuar: false, ...o });

// ── o caso real ────────────────────────────────────────────────────────────────────────────────────

test('caso 2722: a Sofia perguntou «onde dói» e 17 min depois a régua NÃO diz «fiquei sem sua resposta»', () => {
  const linhas = [L('paciente', em(T0, -2 * 60_000), 'quero marcar'), L('sofia', T0, 'Onde dói, e há quanto tempo?')];
  const v = decidir(retomada(), estado(em(T0, 17 * 60_000), linhas));
  assert.equal(v.tipo, 'calar');
  assert.equal(v.tipo === 'calar' && v.motivo, 'outro-falou-ha-pouco');
});

test('caso 2722: três dias depois, «seu atendimento será encerrado» NÃO sai com a Sofia conversando (faixa «Sofia atendendo»)', () => {
  const agora = new Date('2026-12-07T18:10:00Z');
  const linhas = [L('paciente', em(agora, -26 * H), 'dói na lombar'), L('sofia', em(agora, -2 * H), 'Entendi. Posso ver um horário para você?')];
  const v = decidir(encerramento(), estado(agora, linhas, { etiquetas: ['sofia-atendendo'] }));
  assert.equal(v.tipo === 'calar' && v.motivo, 'sofia-ativa-24h');
  // sem a etiqueta, a fala da Sofia nas últimas 24 h basta
  assert.equal(decidir(encerramento(), estado(agora, linhas)).tipo, 'calar');
});

// ── (a) ninguém fala por cima de quem falou há pouco ─────────────────────────────────────────────────

test('(a) Sofia, robô ou equipe falou há < N h sem resposta do paciente: a retomada cala; passou de N h, segue', () => {
  for (const papel of ['sofia', 'robo', 'humano'] as const) {
    const linhas = [L('paciente', em(T0, -H)), L(papel, T0)];
    const cedo = decidir(retomada(), estado(em(T0, 5 * H), linhas));
    assert.equal(cedo.tipo === 'calar' && cedo.motivo, 'outro-falou-ha-pouco', papel);
    assert.equal(decidir(retomada(), estado(em(T0, 7 * H), linhas, {})).tipo, 'mandar', papel);
  }
});

test('(a) o N é configurável', () => {
  const linhas = [L('paciente', em(T0, -H)), L('robo', T0)];
  assert.equal(decidir(retomada(), estado(em(T0, 3 * H), linhas), 2).tipo, 'mandar');
  assert.equal(decidir(retomada(), estado(em(T0, 3 * H), linhas), 4).tipo, 'calar');
});

// ── (b) o encerramento ───────────────────────────────────────────────────────────────────────────────

test('(b) nada de «encerrado» com consulta futura, pausa humana, Sofia ativa ou o paciente falando por último', () => {
  const agora = new Date('2026-12-07T18:00:00Z');
  const parado = [L('paciente', em(agora, -200 * H)), L('robo', em(agora, -150 * H))];
  const motivo = (e: EstadoReal) => {
    const v = decidir(encerramento(), e);
    return v.tipo === 'calar' ? v.motivo : v.tipo;
  };
  assert.equal(motivo(estado(agora, parado)), 'mandar', 'conversa morta: o encerramento sai');
  assert.equal(motivo(estado(agora, parado, { attrs: { data_consulta: '2026-12-09', situacao_consulta: 'Agendado' } })), 'consulta-futura');
  assert.equal(motivo(estado(agora, parado, { attrs: { data_consulta: '2026-12-01', situacao_consulta: 'Atendido' } })), 'mandar', 'consulta passada não segura');
  assert.equal(motivo(estado(agora, parado, { etiquetas: ['ia-pausada'] })), 'pausa-humana');
  assert.equal(motivo(estado(agora, [...parado, L('paciente', em(agora, -3 * H), 'oi?')])), 'paciente-falou-por-ultimo');
  assert.equal(motivo(estado(agora, [...parado, L('sofia', em(agora, -10 * H))])), 'sofia-ativa-24h');
});

test('(b) o texto manda: qualquer modelo que anuncie encerrar o atendimento é tratado como encerramento', () => {
  assert.equal(categoriaDaRegra('regra-nova', 'Seu atendimento será encerrado.'), 'encerramento');
  assert.equal(categoriaDaRegra('followup-120h'), 'encerramento');
  assert.equal(categoriaDaRegra('followup-48h'), 'retomada');
  assert.equal(categoriaDaRegra('demora-espera'), 'espera');
  for (const r of ['consulta-vespera', 'consulta-dia', 'consulta-preparo', 'sessao-dia']) assert.equal(categoriaDaRegra(r), 'lembrete', r);
  // só consulta-* e sessao-* são «lembrete»; as outras do ciclo (pagamento, alta/NPS, cancelamento, pós-atendimento, boas-vindas) saem como estão
  for (const r of ['prepagamento', 'alta-nps', 'alta-conclusao', 'pos-atendimento', 'cancelamento-retorno', 'cancelamento-aviso', 'sdr-boas-vindas']) assert.equal(categoriaDaRegra(r), 'direta', r);
  for (const r of ['esquecido-nc-1', 'exlead-60', 'rotina-reativacao', 'falta-48h', 'decisao-4d', 'aniversario']) assert.equal(categoriaDaRegra(r), 'retomada', r);
});

// ── (c) janela aberta: a Sofia continua; fora dela: o template coerente ─────────────────────────────

test('(c) janela de 24 h aberta: em vez do texto pronto, pede à Sofia uma continuação (o histórico vai com ela)', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const linhas = [L('paciente', em(agora, -20 * H), 'dói a coluna'), L('humano', em(agora, -19 * H), 'Vamos agendar?')];
  const r = decidir(retomada({ sofiaPodeContinuar: true, foraDaJanela: false }), estado(agora, linhas));
  assert.equal(r.tipo, 'adaptar');
  assert.ok(r.tipo === 'adaptar' && r.via === 'sofia' && r.pedido === PEDIDO_DE_CONTINUACAO.retomada);
  const e = decidir(encerramento({ sofiaPodeContinuar: true, foraDaJanela: false }), estado(agora, linhas));
  assert.ok(e.tipo === 'adaptar' && e.via === 'sofia' && e.pedido === PEDIDO_DE_CONTINUACAO.encerramento);
  assert.match(PEDIDO_DE_CONTINUACAO.encerramento, /NÃO diga que o atendimento será encerrado/);
  // sem a Sofia ligada: a retomada segue como sempre, mas o encerramento cedo demais não sai
  assert.equal(decidir(retomada(), estado(agora, linhas)).tipo, 'mandar');
  assert.equal(decidir(encerramento({ foraDaJanela: false }), estado(agora, linhas)).tipo, 'calar');
});

test('(c) fora da janela só sai template, e o coerente com o ESTADO REAL, não com a etapa', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const recente = [L('paciente', em(agora, -60 * H)), L('sofia', em(agora, -50 * H), 'Posso ver um horário?')];
  const trocado = decidir(encerramento(), estado(agora, recente));
  assert.ok(trocado.tipo === 'adaptar' && trocado.via === 'template' && trocado.trocarPor === 'reengajamento', 'conversa com fala há 50 h: reengajamento, não encerramento');
  // o reengajamento já foi mandado: não há template coerente, cala
  const jaMandado = decidir(encerramento(), estado(agora, recente, { reengajamentoMandado: true }));
  assert.equal(jaMandado.tipo === 'calar' && jaMandado.motivo, 'encerramento-cedo');
  // conversa morta há 5 dias: o encerramento é o coerente
  const morta = [L('paciente', em(agora, -150 * H)), L('robo', em(agora, -130 * H))];
  assert.equal(decidir(encerramento(), estado(agora, morta)).tipo, 'mandar');
});

test('(c) a escada real: o 96 h (da régua) não reinicia o relógio — o encerramento de 120 h sai numa conversa que só recebeu robô', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const escada = [L('paciente', em(agora, -170 * H), 'oi'), L('sofia', em(agora, -169 * H), 'Onde dói?'), L('robo', em(agora, -120 * H), '48h'), L('robo', em(agora, -24 * H), '96h')];
  assert.equal(decidir(encerramento({ foraDaJanela: true }), estado(agora, escada, { reengajamentoMandado: true })).tipo, 'mandar');
});

test('«ok, obrigada» depois de uma fala nossa não deixa o paciente «falando por último» (nada é devido a ele)', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const linhas = [L('paciente', em(agora, -200 * H)), L('sofia', em(agora, -150 * H), 'Combinado?'), { ...L('paciente', em(agora, -149 * H), 'ok, obrigada'), cortesia: true }];
  assert.equal(decidir(encerramento(), estado(agora, linhas)).tipo, 'mandar');
  const pedido = [L('paciente', em(agora, -200 * H)), L('sofia', em(agora, -150 * H), 'Combinado?'), L('paciente', em(agora, -149 * H), 'e quanto custa?')];
  const v = decidir(encerramento(), estado(agora, pedido));
  assert.equal(v.tipo === 'calar' && v.motivo, 'paciente-falou-por-ultimo');
});

test('o reengajamento no lugar do encerramento só sai se está aprovado na Meta e a conversa tem os campos', async () => {
  const conv = { id: 1, nome: 'Maria da Silva', etiquetas: [], attrs: {}, criadaEm: new Date(), atendente: null, ultima: null } as never;
  const ok = await reengajamentoNoLugar(conv, U, async () => new Map([['parau_lead_reengajamento_48h', null]]));
  assert.ok(ok);
  assert.equal(ok!.template.nome, 'parau_lead_reengajamento_48h');
  assert.equal(await reengajamentoNoLugar(conv, U, async () => new Map()), null, 'não aprovado: espera');
});

// ── lembretes e o aviso de espera ────────────────────────────────────────────────────────────────────

const CONSULTA_ATTRS = { data_consulta: '2026-12-08', hora_consulta: '14:30', situacao_consulta: 'Agendado' };
const lembrete = (o: Partial<Parameters<typeof decidir>[0]> = {}) => ({ regra: 'consulta-vespera', texto: 'A sua consulta é amanhã, 08/12, às 14:30.', foraDaJanela: false, sofiaPodeContinuar: true, ...o });

test('lembrete: ninguém falou há pouco, ou o paciente respondeu: vai o pronto, como sempre', () => {
  const agora = new Date('2026-12-07T17:30:00Z'); // consulta amanhã 14:30 Belém
  assert.equal(decidir(lembrete(), estado(agora, [], { attrs: CONSULTA_ATTRS })).tipo, 'mandar');
  assert.equal(decidir(lembrete(), estado(agora, [L('sofia', em(agora, -2 * H)), L('paciente', em(agora, -H), 'ok, vou')], { attrs: CONSULTA_ATTRS })).tipo, 'mandar');
  assert.equal(decidir(lembrete(), estado(agora, [L('sofia', em(agora, -7 * H))], { attrs: CONSULTA_ATTRS })).tipo, 'mandar');
});

test('lembrete (adapta): falamos há < 6 h, janela de 24 h aberta: a Sofia continua e TEM de trazer data/hora/endereço, senão vai o pronto', async () => {
  const agora = new Date('2026-12-07T17:30:00Z');
  const linhas = [L('paciente', em(agora, -8 * H), 'quero marcar'), L('sofia', em(agora, -H), 'Posso te ajudar com mais algo?')];
  const e = estado(agora, linhas, { attrs: CONSULTA_ATTRS });
  const v = decidir(lembrete({ obrigatorios: ['Rua C'] }), e);
  assert.ok(v.tipo === 'adaptar' && v.via === 'sofia' && v.semTexto === 'pronto');
  assert.match(v.tipo === 'adaptar' && v.via === 'sofia' ? v.pedido : '', /DATA, HORA e ENDEREÇO/);
  const arg = { caixa: 3, conversa: 1, regra: 'consulta-vespera', chave: 'k', texto: 'pronto', foraDaJanela: false, obrigatorios: ['Rua C'] };
  const boa = portaFalsa(e, { estado: 'ligado', sofia: 'Combinado! E lembrando: sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455.' });
  assert.match((await passarPeloPortao(boa.porta, arg))!.textoNovo ?? '', /14:30/);
  const semHora = portaFalsa(e, { estado: 'ligado', sofia: 'Combinado! Lembrando da sua consulta de amanhã na Rua C.' });
  assert.equal((await passarPeloPortao(semHora.porta, arg))!.textoNovo, null, 'sem a hora: não vale, vai o pronto');
  const semRua = portaFalsa(e, { estado: 'ligado', sofia: 'Combinado! Sua consulta é amanhã, 08/12, às 14:30.' });
  assert.equal((await passarPeloPortao(semRua.porta, arg))!.textoNovo, null, 'sem o endereço: não vale');
  // sem a Sofia ligada: vai o pronto
  assert.equal(decidir(lembrete({ sofiaPodeContinuar: false }), e).tipo, 'mandar');
});

test('lembrete (espera): fora da janela de 24 h espera completar 6 h e então manda o template; nunca cala depois disso', () => {
  const t0 = new Date('2026-12-07T10:00:00Z'); // a Sofia falou às 10h; a consulta é amanhã 14:30 Belém
  const linhas = [L('paciente', em(t0, -40 * H)), L('sofia', t0, 'Posso ajudar?')];
  const fora = (agora: Date) => decidir(lembrete({ foraDaJanela: true }), estado(agora, linhas, { attrs: CONSULTA_ATTRS }));
  const cedo = fora(em(t0, 2 * H));
  assert.equal(cedo.tipo === 'calar' && cedo.motivo, 'lembrete-espera');
  assert.equal(fora(em(t0, 6 * H + 60_000)).tipo, 'mandar', 'passou das 6 h: sai o template');
});

test('lembrete (limite): a menos de 2 h da consulta vai o pronto, mesmo fora da janela e com a Sofia tendo falado agora', () => {
  const consulta = new Date('2026-12-08T17:30:00Z'); // 14:30 Belém
  const agora = em(consulta, -90 * 60_000);
  const linhas = [L('paciente', em(agora, -40 * H)), L('sofia', em(agora, -10 * 60_000), 'Posso ajudar?')];
  const v = decidir(lembrete({ foraDaJanela: true }), estado(agora, linhas, { attrs: CONSULTA_ATTRS }));
  assert.equal(v.tipo, 'mandar');
  // com a consulta a 10 h, as 6 h de espera cabem antes da margem: ainda espera
  const antes = em(consulta, -10 * H);
  const v2 = decidir(lembrete({ foraDaJanela: true }), estado(antes, [L('paciente', em(antes, -40 * H)), L('sofia', em(antes, -10 * 60_000))], { attrs: CONSULTA_ATTRS }));
  assert.equal(v2.tipo === 'calar' && v2.motivo, 'lembrete-espera');
});

test('lembrete (fora da janela, sem consulta legível): espera as 6 h, nunca deixa de lembrar', () => {
  const agora = new Date('2026-12-07T10:00:00Z');
  const v = decidir(lembrete({ foraDaJanela: true }), estado(agora, [L('sofia', em(agora, -H))], { attrs: {} }));
  assert.equal(v.tipo, 'calar');
  assert.equal(decidir(lembrete({ foraDaJanela: true }), estado(em(agora, 6 * H), [L('sofia', em(agora, -H))], { attrs: {} })).tipo, 'mandar');
});

test('aviso de espera: cala se a Sofia/robô falou depois do paciente há pouco; senão manda', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const espera = { regra: 'demora-espera', texto: 'Recebemos sua mensagem', foraDaJanela: false, sofiaPodeContinuar: false };
  assert.equal(decidir(espera, estado(agora, [L('paciente', em(agora, -10 * 60_000)), L('sofia', em(agora, -5 * 60_000))])).tipo, 'calar');
  assert.equal(decidir(espera, estado(agora, [L('paciente', em(agora, -10 * 60_000))])).tipo, 'mandar');
  assert.equal(decidir(espera, estado(agora, [L('paciente', em(agora, -3 * H)), L('sofia', em(agora, -2 * H))])).tipo, 'mandar');
});

// ── a leitura da conversa e a divergência da etapa ─────────────────────────────────────────────────

test('linhasDaConversa: a Sofia (robô do CRM) e o conector são robôs; o eco do celular e a equipe são gente', () => {
  const t = (s: string) => Math.floor(new Date(s).getTime() / 1000);
  const cruas = [
    { message_type: 0, private: false, created_at: t('2026-12-07T10:00:00Z'), content: 'oi' },
    { message_type: 1, private: false, created_at: t('2026-12-07T10:01:00Z'), content: 'Olá!', sender: { type: 'agent_bot', id: 1 } },
    { message_type: 1, private: false, created_at: t('2026-12-07T10:02:00Z'), content: 'régua', sender: { type: 'user', id: 2 }, content_attributes: { regua: true } },
    { message_type: 1, private: false, created_at: t('2026-12-07T10:03:00Z'), content: 'pelo celular', content_attributes: { external_echo: true } },
    { message_type: 1, private: true, created_at: t('2026-12-07T10:04:00Z'), content: 'nota' },
    { message_type: 2, created_at: t('2026-12-07T10:05:00Z'), content: 'atividade' },
  ];
  assert.deepEqual(linhasDaConversa(cruas, new Set([2]), false).map((l) => l.papel), ['paciente', 'sofia', 'robo', 'humano']);
});

// sênior, 4ª revisão da Sofia que sabe encerrar (11/12): o «Tá bem» que a Sofia deixou sem resposta (`encerrada`) não é «o paciente falou por último» — senão o Cérebro calaria
// toda retomada da régua para sempre
test('linhasDaConversa: o «Tá bem» depois da despedida da Sofia, com a conversa já acabada, conta como cortesia; com conteúdo, não', () => {
  const t = (s: string) => Math.floor(new Date(s).getTime() / 1000);
  const bot = { sender: { type: 'agent_bot', id: 1 } };
  const conversa = (ultima: string) => [
    { message_type: 1, private: false, created_at: t('2026-12-07T10:00:00Z'), content: 'Te mandei o endereço da clínica aqui em cima.', ...bot },
    { message_type: 0, private: false, created_at: t('2026-12-07T10:01:00Z'), content: 'Ok obrigada' },
    { message_type: 1, private: false, created_at: t('2026-12-07T10:02:00Z'), content: 'Fico no aguardo então! Qualquer coisa é só me chamar 😊', ...bot },
    { message_type: 0, private: false, created_at: t('2026-12-07T10:03:00Z'), content: ultima },
  ];
  assert.equal(linhasDaConversa(conversa('Tá bem'), new Set(), false).at(-1)!.cortesia, true);
  assert.equal(linhasDaConversa(conversa('Tá bem, e quanto fica no cartão?'), new Set(), false).at(-1)!.cortesia, undefined);
  // a despedida foi da EQUIPE: o Cérebro concorda com o alerta de demora — não é cortesia (sênior, 5ª revisão)
  const daEquipe = conversa('Tá bem');
  daEquipe[2] = { ...daEquipe[2]!, sender: { type: 'user', id: 4 } } as (typeof daEquipe)[number];
  assert.equal(linhasDaConversa(daEquipe, new Set([2]), false).at(-1)!.cortesia, undefined);
});

test('(d) divergência etapa × estado real: só registra, sem mexer em quem está em alta', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const viva = [L('paciente', em(agora, -3 * H)), L('sofia', em(agora, -2 * H))];
  assert.deepEqual(divergenciaDaEtapa(estado(agora, viva, { attrs: { etapa: 'Perdido' } })), { etapaDoCartao: 'Perdido', etapaSugerida: 'Sofia qualifica', porque: 'o cartão diz Perdido, mas a conversa está viva (paciente ou Sofia falaram nas últimas 24 h)' });
  assert.equal(divergenciaDaEtapa(estado(agora, viva, { attrs: { etapa: 'Alta' } })), null);
  assert.equal(divergenciaDaEtapa(estado(agora, [], { attrs: { etapa: 'Perdido', data_consulta: '2026-12-10', situacao_consulta: 'Confirmado' } }))?.etapaSugerida, 'Agendado');
  assert.equal(divergenciaDaEtapa(estado(agora, [], { attrs: { etapa: 'Agendado', data_consulta: '2026-12-10', situacao_consulta: 'Agendado' } })), null);
});

// ── o portão com as portas (seco × ligado) ───────────────────────────────────────────────────────────

function portaFalsa(e: EstadoReal | null, o: { estado: 'seco' | 'ligado' | 'desligado'; sofia?: string | null; aoLer?: () => void } ) {
  const gravadas: Array<ReturnType<typeof linhaDoRegistro>> = [];
  const pedidos: string[] = [];
  const porta: PortaDoCerebro = {
    estado: o.estado,
    sofiaPodeContinuar: o.sofia !== undefined,
    async ler() {
      o.aoLer?.();
      return e;
    },
    async continuar(_c, pedido) {
      pedidos.push(pedido);
      return o.sofia ?? null;
    },
    async gravar(l) {
      gravadas.push(l);
    },
  };
  return { porta, gravadas, pedidos };
}

test('portão desligado não lê nem grava nada', async () => {
  const f = portaFalsa(estado(new Date(), []), { estado: 'desligado' });
  assert.equal(await passarPeloPortao(f.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'k', texto: 'x', foraDaJanela: false }), null);
  assert.equal(f.gravadas.length, 0);
});

test('seco: decide e REGISTRA (cerebro:<regra>, modo seco), com o texto que a Sofia adaptaria', async () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const e = estado(agora, [L('paciente', em(agora, -20 * H)), L('humano', em(agora, -19 * H))], { attrs: { etapa: 'Perdido' } });
  const f = portaFalsa(e, { estado: 'seco', sofia: 'Oi! Ainda posso te ajudar a encontrar um horário?' });
  const r = await passarPeloPortao(f.porta, { caixa: 3, conversa: 2722, regra: 'followup-48h', chave: 'perdido@x', texto: 'pronto', foraDaJanela: false });
  assert.equal(r?.modo, 'seco');
  assert.equal(r?.veredito.tipo, 'adaptar');
  assert.equal(f.gravadas.length, 1);
  const g = f.gravadas[0]!;
  assert.equal(g.regra, 'cerebro:followup-48h');
  assert.equal(g.chave, 'perdido@x');
  assert.equal(g.modo, 'seco');
  assert.equal(g.conversationId, 2722);
  assert.deepEqual(JSON.parse(g.texto).v, 'adaptar');
  assert.match(JSON.parse(g.texto).novo, /horário/);
});

test('ligado: devolve a decisão para quem envia aplicar; sem leitura da conversa cala (nunca manda às cegas)', async () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const f = portaFalsa(estado(agora, [L('sofia', em(agora, -20 * 60_000))]), { estado: 'ligado' });
  const r = await passarPeloPortao(f.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'k', texto: 'x', foraDaJanela: false });
  assert.equal(r?.modo, 'ligado');
  assert.equal(r?.veredito.tipo, 'calar');
  const sem = portaFalsa(null, { estado: 'ligado' });
  const r2 = await passarPeloPortao(sem.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'k', texto: 'x', foraDaJanela: false });
  assert.equal(r2?.veredito.tipo === 'calar' && r2.veredito.motivo, 'sem-leitura');
});

test('o teto de adaptações por ciclo: acima dele não pede texto à Sofia', async () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const e = estado(agora, [L('paciente', em(agora, -20 * H)), L('humano', em(agora, -19 * H))]);
  const f = portaFalsa(e, { estado: 'seco', sofia: 'Oi, tudo bem? Posso ajudar com o horário?' });
  const r = await passarPeloPortao(f.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'k', texto: 'x', foraDaJanela: false, gastarAdaptacao: () => false });
  assert.equal(r?.textoNovo, null);
  assert.equal(f.pedidos.length, 0);
});

// ── o catálogo e o piloto ─────────────────────────────────────────────────────────────────────────────

test('catálogo: nasce desligada, tem seco, só vale na Parauapebas e passa na verificação', () => {
  const a = automacaoPorId('chatwoot-um-cerebro');
  assert.ok(a);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.exigeSecoAntes, true);
  assert.equal(a!.risco, 'manda-mensagem');
  assert.deepEqual(a!.soNasUnidades, ['doutor-hernia-parauapebas']);
  const tela = (slug: string) => panoramaDaUnidade(slug, {}).find((l) => l.id === 'chatwoot-um-cerebro')!;
  assert.equal(tela('doutor-hernia-parauapebas').fora, false);
  assert.equal(tela('doutor-hernia-timbo').fora, true, 'a tela mostra «fora» nas outras unidades');
  assert.deepEqual(UNIDADES_DO_PILOTO, ['doutor-hernia-parauapebas']);
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(estadoDoPortao('doutor-hernia-timbo', { CHATWOOT_UM_CEREBRO_SLUGS: '*' }), 'desligado', 'fora do piloto, nem com *');
});

// ── o relatório ────────────────────────────────────────────────────────────────────────────────────────

test('relatório: o que saiu × o que o cérebro faria, sem nome e sem telefone', () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const base = { caixa: 3, criadoEm: agora };
  const cal = linhaDoRegistro({ caixa: 3, conversa: 2722, regra: 'followup-120h', chave: 'p@1', modo: 'seco', v: { tipo: 'calar', motivo: 'sofia-ativa-24h', detalhe: 'x' } });
  const ada = linhaDoRegistro({ caixa: 3, conversa: 10, regra: 'followup-48h', chave: 'p@2', modo: 'seco', v: { tipo: 'adaptar', via: 'sofia', motivo: 'm', pedido: 'p', semTexto: 'esperar' }, textoNovo: 'Oi, ligue 94999990000 já', divergencia: { etapaDoCartao: 'Perdido', etapaSugerida: 'Sofia qualifica', porque: 'conversa viva' } });
  const r = relatorio(
    [
      { ...base, conversationId: 2722, regra: 'followup-120h', chave: 'p@1', modo: 'ligado', texto: 'encerrado' },
      { ...base, conversationId: 2722, regra: cal.regra, chave: cal.chave, modo: 'seco', texto: cal.texto },
      { ...base, conversationId: 10, regra: ada.regra, chave: ada.chave, modo: 'seco', texto: ada.texto },
    ],
    true,
  );
  assert.equal(r.length, 2);
  const a = r.find((x) => x.conversa === 2722)!;
  assert.equal(a.saiu, 'saiu');
  assert.equal(a.cerebro, 'calaria');
  const b = r.find((x) => x.conversa === 10)!;
  assert.equal(b.saiu, 'sem-linha-da-regua');
  assert.equal(b.cerebro, 'adaptaria');
  assert.match(b.divergenciaDeEtapa ?? '', /Perdido → Sofia qualifica/);
  assert.ok(!b.novo!.includes('94999990000'), 'telefone mascarado');
  assert.equal(relatorio([{ ...base, conversationId: 10, regra: ada.regra, chave: ada.chave, modo: 'seco', texto: ada.texto }])[0]!.novo, null, 'sem --textos não mostra o texto');
  assert.deepEqual(totais(r), { 'calaria (sofia-ativa-24h)': 1, adaptaria: 1 });
  assert.equal(mascarar('tel 5594999990000 ok'), 'tel …00 ok');
});

// ── integração: o ciclo da régua ───────────────────────────────────────────────────────────────────────

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
const bruta = (id: number, attrs: Record<string, unknown> = {}) => ({
  id,
  created_at: unix('2026-10-01T12:00:00Z'),
  labels: [],
  custom_attributes: attrs,
  meta: { sender: { name: 'Maria da Silva', phone_number: '+5594999990000' }, assignee: { name: 'Ana' } },
  last_non_activity_message: null,
});

function mundoFalso(conversas: () => unknown[]) {
  const vistos: Array<{ conversationId: number; campo: string; valor: string; desde: Date; inicial: boolean }> = [];
  const disparos: Array<{ caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }> = [];
  const armazem: Armazem = {
    async vistos() {
      return vistos.map((v) => ({ ...v }));
    },
    async salvar(_c, mudancas: Array<Mudanca & { conversationId: number }>) {
      for (const m of mudancas) {
        const i = vistos.findIndex((v) => v.conversationId === m.conversationId && v.campo === m.campo);
        if (m.tipo === 'remover') {
          if (i >= 0) vistos.splice(i, 1);
        } else if (m.tipo === 'atualizar') {
          if (i >= 0) vistos[i] = { ...vistos[i]!, valor: m.valor, desde: m.desde, inicial: false };
        } else if (i < 0) vistos.push({ conversationId: m.conversationId, campo: m.campo, valor: m.valor, desde: m.desde, inicial: m.inicial });
      }
    },
    async feitos() {
      return disparos.map((d) => ({ conversationId: d.conversationId, regra: d.regra, chave: d.chave, modo: d.modo }));
    },
    async registrar(l) {
      if (disparos.some((d) => d.conversationId === l.conversationId && d.regra === l.regra && d.chave === l.chave)) return false;
      disparos.push(l);
      return true;
    },
    async desfazer(id, regra, chave) {
      const i = disparos.findIndex((d) => d.conversationId === id && d.regra === regra && d.chave === chave);
      if (i >= 0) disparos.splice(i, 1);
    },
  };
  const mensagens: Array<{ id: number; texto: string; privada: boolean }> = [];
  const chat: Chat = {
    async pagina(_c, pagina) {
      return conversas().slice((pagina - 1) * 25, pagina * 25);
    },
    async mensagem(id, texto, privada) {
      mensagens.push({ id, texto, privada });
    },
    async ultimaDoPaciente() {
      return null;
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
  };
  return { armazem, chat, mensagens, disparos };
}

/** Conversa que ENTRA em Perdido depois da partida (como a régua exige) e roda os ciclos até o followup-48h estar devido. */
async function ate48h(m: ReturnType<typeof mundoFalso>, deps: Partial<DepsDoCiclo>, etapaRef: { v: string }) {
  const base = (modo: 'seco' | 'ligado', agora: string) => cicloDaCaixa({ armazem: m.armazem, chat: m.chat, pausa: async () => undefined, ...deps }, 2, 'doutor-hernia-parauapebas', modo, U, new Date(agora));
  return { base };
}

const AGORA_48H = '2026-12-07T12:10:00Z';
async function prepararPerdido(m: ReturnType<typeof mundoFalso>, etapa: { v: string }, deps: Partial<DepsDoCiclo>, modo: 'seco' | 'ligado') {
  _esquecerEsperaDoCerebro();
  const { base } = await ate48h(m, deps, etapa);
  await base(modo, '2026-12-05T12:00:00Z');
  etapa.v = 'Perdido';
  await base(modo, '2026-12-05T12:10:00Z');
  return base;
}

test('integração (ligado): a Sofia falou há 17 min, a régua NÃO manda o «fiquei sem sua resposta»; quando passa o silêncio, manda', async () => {
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  let linhas: LinhaDaConversa[] = [L('sofia', new Date('2026-12-07T11:53:00Z'), 'Onde dói?')];
  const f = portaFalsa(null, { estado: 'ligado' });
  const porta: PortaDoCerebro = { ...f.porta, ler: async () => estado(new Date(AGORA_48H), linhas) };
  const base = await prepararPerdido(m, etapa, { cerebro: porta }, 'ligado');
  const r = await base('ligado', AGORA_48H);
  assert.equal(m.mensagens.length, 0, 'calada');
  assert.equal(r.cerebroCalou, 1);
  assert.equal(m.disparos.filter((d) => d.regra === 'followup-48h').length, 0, 'não registrou: tenta no próximo ciclo');
  linhas = [L('sofia', new Date('2026-12-07T01:00:00Z'), 'Onde dói?')];
  await base('ligado', '2026-12-07T12:20:00Z');
  assert.equal(m.mensagens.length, 0, 'calada há 10 min: ainda não relê');
  await base('ligado', '2026-12-07T12:31:00Z');
  assert.equal(m.mensagens.length, 1, 'passou o silêncio e a espera da releitura: sai');
  assert.match(m.mensagens[0]!.texto, /./);
});

test('integração (seco): o envio sai IGUAL e a decisão é registrada', async () => {
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  const f = portaFalsa(estado(new Date(AGORA_48H), [L('sofia', new Date('2026-12-07T11:53:00Z'), 'Onde dói?')]), { estado: 'seco' });
  const base = await prepararPerdido(m, etapa, { cerebro: f.porta }, 'ligado');
  const r = await base('ligado', AGORA_48H);
  assert.equal(m.mensagens.length, 1, 'o seco não muda o envio');
  assert.equal(r.cerebroCalou, 0);
  assert.equal(f.gravadas.length, 1);
  assert.equal(f.gravadas[0]!.regra, 'cerebro:followup-48h');
  assert.equal(f.gravadas[0]!.modo, 'seco');
  assert.equal(JSON.parse(f.gravadas[0]!.texto).v, 'calar');
});

test('integração (ligado, janela aberta): sai o texto da Sofia, nunca o pronto; sem texto da Sofia, espera', async () => {
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  const agora = new Date(AGORA_48H);
  const linhas = [L('paciente', em(agora, -20 * H), 'dói'), L('humano', em(agora, -19 * H), 'Vamos agendar?')];
  const comSofia = portaFalsa(null, { estado: 'ligado', sofia: 'Oi! Quer que eu veja um horário para você esta semana?' });
  const porta: PortaDoCerebro = { ...comSofia.porta, ler: async () => estado(agora, linhas) };
  const base = await prepararPerdido(m, etapa, { cerebro: porta }, 'ligado');
  const r = await base('ligado', AGORA_48H);
  assert.equal(r.cerebroAdaptou, 1);
  assert.equal(m.mensagens.length, 1);
  assert.equal(m.mensagens[0]!.texto, 'Oi! Quer que eu veja um horário para você esta semana?');
  assert.equal(m.mensagens[0]!.privada, false);
  assert.match(m.disparos.find((d) => d.regra === 'followup-48h')!.texto, /^\[chatwoot-um-cerebro\]/);

  const m2 = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  const semTexto = portaFalsa(null, { estado: 'ligado', sofia: null });
  const base2 = await prepararPerdido(m2, etapa, { cerebro: { ...semTexto.porta, ler: async () => estado(agora, linhas) } }, 'ligado');
  await base2('ligado', AGORA_48H);
  assert.equal(m2.mensagens.length, 0, 'o texto pronto NÃO sai');
  assert.equal(m2.disparos.filter((d) => d.regra === 'followup-48h').length, 0);
});

test('integração (ligado): a Sofia sem texto não é chamada de novo a cada ciclo — espera 30 min', async () => {
  _esquecerEsperaDoCerebro();
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  const agora = new Date(AGORA_48H);
  const linhas = [L('paciente', em(agora, -20 * H), 'dói'), L('humano', em(agora, -19 * H), 'Vamos agendar?')];
  const f = portaFalsa(null, { estado: 'ligado', sofia: null });
  let leituras = 0;
  const porta: PortaDoCerebro = { ...f.porta, ler: async () => (leituras++, estado(agora, linhas)) };
  const base = await prepararPerdido(m, etapa, { cerebro: porta }, 'ligado');
  await base('ligado', AGORA_48H);
  assert.equal(f.pedidos.length, 1);
  await base('ligado', '2026-12-07T12:20:00Z');
  assert.equal(f.pedidos.length, 1, 'dentro dos 30 min: nem relê a conversa nem pede de novo');
  assert.equal(leituras, 1);
  await base('ligado', new Date(new Date(AGORA_48H).getTime() + ESPERA_DO_TEXTO_DA_SOFIA_MS + 60_000).toISOString());
  assert.equal(f.pedidos.length, 2, 'passou a espera: tenta de novo');
  assert.equal(m.mensagens.length, 0, 'o texto pronto nunca sai');
});

test('integração: lembrete passa pelo portão — sem fala recente vai o pronto; com a Sofia dando texto sem os dados, vai o pronto; com os dados, vai o da Sofia', async () => {
  const consulta = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-12-08', hora_consulta: '14:30' };
  const rodar = async (sofia: string | null, linhas: LinhaDaConversa[]) => {
    const m = mundoFalso(() => [bruta(1, consulta)]);
    const f = portaFalsa(null, { estado: 'ligado', sofia });
    const agora = new Date('2026-12-07T17:30:00Z');
    const porta: PortaDoCerebro = { ...f.porta, ler: async () => estado(agora, linhas, { attrs: consulta }) };
    const deps = { armazem: m.armazem, chat: m.chat, pausa: async () => undefined, cerebro: porta };
    await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, new Date('2026-12-07T17:20:00Z'));
    await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, agora);
    return m.mensagens;
  };
  const agora = new Date('2026-12-07T17:30:00Z');
  const recente = [L('paciente', em(agora, -8 * H)), L('sofia', em(agora, -H), 'Algo mais?')];
  const pronto = await rodar(null, []);
  assert.equal(pronto.length, 1);
  assert.match(pronto[0]!.texto, /Olá, Maria\. A sua consulta é amanhã\./);
  const semDados = await rodar('Oi! Tudo certo por aí? Qualquer dúvida estou aqui.', recente);
  assert.equal(semDados.length, 1);
  assert.match(semDados[0]!.texto, /A sua consulta é amanhã/, 'a Sofia não trouxe os dados: vai o pronto');
  const comDados = await rodar('Oi! Lembrando: sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A.', recente);
  assert.equal(comDados.length, 1);
  assert.match(comDados[0]!.texto, /^Oi! Lembrando/);
});

// ── blocos do sênior (08/12) ───────────────────────────────────────────────────────────────────────

test('bloqueio 1: a véspera fora da janela não espera além do prazo em que a regra expira (alvo + 2 h): vai o pronto', () => {
  const alvo = new Date('2026-12-07T17:30:00Z'); // 24 h antes da consulta de 08/12 14:30 Belém
  const agora = em(alvo, 10 * 60_000);
  const linhas = [L('paciente', em(agora, -40 * H)), L('sofia', em(agora, -H), 'Posso ajudar?')];
  const e = estado(agora, linhas, { attrs: CONSULTA_ATTRS });
  const comPrazo = decidir(lembrete({ foraDaJanela: true, prazoAte: em(alvo, 2 * H) }), e);
  assert.equal(comPrazo.tipo, 'mandar', 'esperar 5 h passaria do prazo de 2 h da regra');
  // sem o prazo curto, ainda espera (a consulta está a 23 h)
  assert.equal(decidir(lembrete({ foraDaJanela: true, prazoAte: em(alvo, 30 * H) }), e).tipo, 'calar');
  // e a espera não passa da margem de 2 h antes da consulta
  const tarde = new Date('2026-12-08T11:00:00Z'); // consulta às 17:30Z; falamos às 10:30Z: 6 h de espera acabaria às 16:30Z (> 15:30Z - folga)
  const e2 = estado(tarde, [L('paciente', em(tarde, -40 * H)), L('sofia', em(tarde, -30 * 60_000))], { attrs: CONSULTA_ATTRS });
  assert.equal(decidir(lembrete({ foraDaJanela: true }), e2).tipo, 'mandar');
});

test('bloqueio 2: leitura que falha — lembrete vai o pronto; retomada cala', async () => {
  const sem = portaFalsa(null, { estado: 'ligado' });
  const l = await passarPeloPortao(sem.porta, { caixa: 3, conversa: 1, regra: 'consulta-vespera', chave: 'k', texto: 'x', foraDaJanela: false });
  assert.equal(l?.veredito.tipo, 'mandar');
  const r = await passarPeloPortao(sem.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'k', texto: 'x', foraDaJanela: false });
  assert.equal(r?.veredito.tipo, 'calar');
});

test('bloqueio 3: a Sofia que chamou ferramenta que GRAVA (agendar, remarcar, cancelar, Pix, cadastrar) não vira texto ao paciente', () => {
  const ok = { resposta: 'Oi! Posso te ajudar com o horário?', passouParaEquipe: false, acoes: [] as unknown[] };
  assert.equal(textoUtilDaContinuacao(ok), ok.resposta);
  for (const tool of ['agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'gerar_sinal_pix', 'cadastrar_paciente']) {
    assert.equal(textoUtilDaContinuacao({ ...ok, acoes: [{ tool }] }), null, tool);
  }
  // o mover_etapa AUTOMÁTICO («Sofia qualifica»; gravado em toda conversa sem etapa ou em «Novo lead», até em seco) NÃO descarta o texto: senão a retomada nunca sai
  const mover = { tool: 'mover_etapa', args: { etapa: 'Sofia qualifica', automatico: true } };
  assert.equal(textoUtilDaContinuacao({ ...ok, acoes: [mover] }), ok.resposta);
  assert.equal(textoUtilDaContinuacao({ ...ok, acoes: [mover, { tool: 'consultar_horarios' }] }), ok.resposta);
  assert.equal(textoUtilDaContinuacao({ ...ok, acoes: [mover, { tool: 'agendar_consulta' }] }), null, 'mover + ferramenta que grava: descarta');
  assert.equal(textoUtilDaContinuacao({ ...ok, passouParaEquipe: true }), null);
  assert.equal(textoUtilDaContinuacao({ ...ok, precoSegurado: {} }), null);
  assert.equal(textoUtilDaContinuacao(null), null);
});

test('bloqueio 4: a hora inteira, a data certa e hoje/amanhã só com a diferença real de dias', () => {
  const agora = new Date('2026-12-07T15:00:00Z'); // consulta amanhã 08/12 às 14:30
  const a = CONSULTA_ATTRS;
  assert.equal(temOsDadosDoLembrete('Amanhã, 08/12, às 14:30.', a, [], agora), true);
  assert.equal(temOsDadosDoLembrete('Amanhã, 08/12, às 14h.', a, [], agora), false, '14h não é 14:30');
  assert.equal(temOsDadosDoLembrete('Amanhã, 08/12, às 14h30.', a, [], agora), true);
  assert.equal(temOsDadosDoLembrete('Amanhã às 14:30.', a, [], agora), true, 'amanhã bate com a diferença real');
  assert.equal(temOsDadosDoLembrete('Hoje às 14:30.', a, [], agora), false, 'hoje não bate: a consulta é amanhã');
  assert.equal(temOsDadosDoLembrete('Dia 08 de dezembro, às 14:30.', a, [], agora), true);
  assert.equal(temOsDadosDoLembrete('Dia 08 de janeiro, às 14:30.', a, [], agora), false, 'mês errado');
  assert.equal(temOsDadosDoLembrete('Dia 08/12 às 14:30 na Rua C', a, ['Rua C'], agora), true);
  assert.equal(temOsDadosDoLembrete('Dia 08/12 às 14:30', a, ['Rua C'], agora), false);
  const hora0 = { ...a, hora_consulta: '14:00' };
  assert.equal(temOsDadosDoLembrete('08/12 às 14:30', hora0, [], agora), false, '14:30 não passa por 14:00');
  assert.equal(temOsDadosDoLembrete('08/12 às 14h', hora0, [], agora), true);
});

const encerramentoDe120h = async (falha: boolean) => {
  assert.ok(CAIXAS_CLOUD.has(3), 'o teste precisa de uma caixa de WhatsApp Cloud');
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  const agora = new Date('2026-12-10T12:30:00Z'); // 120 h depois de Perdido (05/12 12:10)
  const linhas = [L('paciente', em(agora, -60 * H)), L('sofia', em(agora, -50 * H), 'Posso ver um horário?')];
  const f = portaFalsa(null, { estado: 'ligado' });
  const porta: PortaDoCerebro = { ...f.porta, ler: async () => estado(agora, linhas) };
  const chat: Chat = {
    ...m.chat,
    ultimaDoPaciente: async () => em(agora, -60 * H),
    templatesAprovados: async () => new Map<string, number | null>([['parau_lead_encerramento_120h', null], ['parau_lead_reengajamento_48h', null]]),
    mensagem: async (id, texto, privada, template) => {
      if (falha) throw Object.assign(new Error('recusado'), { status: 422 });
      (m.mensagens as unknown[]).push({ id, texto, privada, template });
    },
  };
  const deps = { armazem: m.armazem, chat, pausa: async () => undefined, cerebro: porta };
  await cicloDaCaixa(deps, 3, 'doutor-hernia-parauapebas', 'ligado', U, new Date('2026-12-05T12:00:00Z'));
  etapa.v = 'Perdido';
  await cicloDaCaixa(deps, 3, 'doutor-hernia-parauapebas', 'ligado', U, new Date('2026-12-05T12:10:00Z'));
  await cicloDaCaixa(deps, 3, 'doutor-hernia-parauapebas', 'ligado', U, agora);
  return m;
};

test('bloqueio 5: o «coberto» do followup-48h só é gravado depois que o reengajamento SAIU (e some se a Meta recusar)', async () => {
  const ok = await encerramentoDe120h(false);
  assert.equal(ok.mensagens.length, 1);
  assert.equal((ok.mensagens[0] as { template?: { nome: string } }).template?.nome, 'parau_lead_reengajamento_48h', 'o reengajamento no lugar do encerramento');
  assert.ok(ok.disparos.some((d) => d.regra === 'followup-48h' && d.modo === 'coberto'));
  const recusado = await encerramentoDe120h(true);
  assert.equal(recusado.mensagens.length, 0);
  assert.ok(!recusado.disparos.some((d) => d.regra === 'followup-48h' && d.modo === 'coberto'), 'recusado pela Meta: nada de cobertura fantasma');
});

test('bloqueio 6: conversa calada não é relida a cada ciclo (e há teto de leituras por ciclo)', async () => {
  _esquecerEsperaDoCerebro();
  const etapa = { v: '' };
  const m = mundoFalso(() => [bruta(2722, etapa.v ? { etapa: etapa.v } : {})]);
  let leituras = 0;
  const f = portaFalsa(null, { estado: 'ligado' });
  const porta: PortaDoCerebro = { ...f.porta, ler: async () => (leituras++, estado(new Date(AGORA_48H), [L('sofia', new Date('2026-12-07T11:53:00Z'), 'Onde dói?')])) };
  const base = await prepararPerdido(m, etapa, { cerebro: porta }, 'ligado');
  await base('ligado', AGORA_48H);
  await base('ligado', '2026-12-07T12:20:00Z');
  assert.equal(leituras, 1, 'o 2º ciclo (10 min depois) não relê');
  await base('ligado', new Date(new Date(AGORA_48H).getTime() + RELEITURA_DA_CALADA_MS + 60_000).toISOString());
  assert.equal(leituras, 2, 'passou a espera: relê');

  _esquecerEsperaDoCerebro();
  const muitas = Array.from({ length: MAX_LEITURAS_DO_CEREBRO_POR_CICLO + 5 }, (_, i) => 3000 + i);
  const etapa2 = { v: '' };
  const m2 = mundoFalso(() => muitas.map((id) => ({ ...bruta(id, etapa2.v ? { etapa: etapa2.v } : {}), meta: { sender: { name: 'Paciente Teste', phone_number: '+559499' + String(id).padStart(6, '0') }, assignee: { name: 'Ana' } } })));
  let l2 = 0;
  const p2: PortaDoCerebro = { ...f.porta, ler: async () => (l2++, estado(new Date(AGORA_48H), [L('sofia', new Date('2026-12-07T11:53:00Z'), 'x')])) };
  const base2 = await prepararPerdido(m2, etapa2, { cerebro: p2 }, 'ligado');
  await base2('ligado', AGORA_48H);
  assert.equal(l2, MAX_LEITURAS_DO_CEREBRO_POR_CICLO, 'no máximo 20 leituras por ciclo; o resto fica para o próximo');
});

test('bloqueio 2 (08/12): régua que não é lembrete de consulta nunca espera nem cala — vai como está, mesmo com a Sofia tendo falado há 1 h', () => {
  const agora = new Date('2026-12-07T17:30:00Z');
  const e = estado(agora, [L('paciente', em(agora, -8 * H)), L('sofia', em(agora, -H), 'Algo mais?')]);
  for (const regra of ['alta-nps', 'alta-conclusao', 'pos-atendimento', 'cancelamento-retorno', 'sdr-boas-vindas', 'prepagamento']) {
    for (const foraDaJanela of [true, false]) {
      const v = decidir({ regra, texto: 'Olá.', foraDaJanela, sofiaPodeContinuar: true }, e);
      assert.equal(v.tipo, 'mandar', regra);
    }
  }
  // o lembrete de verdade, fora da janela, com a mesma conversa, ESPERA
  assert.equal(decidir({ regra: 'sessao-dia', texto: 'Olá.', foraDaJanela: true, sofiaPodeContinuar: true }, e).tipo, 'calar');
});

test('bloqueio 3 (08/12): a Sofia escreveu no lugar do lembrete — os outros horários do dia NÃO ficam «cobertos» (o texto dela não os cita); com o pronto, ficam', async () => {
  const consulta = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-12-08', hora_consulta: '14:30', outros_horarios_do_dia: '2026-12-08 16:00' };
  const agora = new Date('2026-12-07T17:30:00Z');
  const recente = [L('paciente', em(agora, -8 * H)), L('sofia', em(agora, -H), 'Algo mais?')];
  const rodar = async (sofia: string | null, linhas: LinhaDaConversa[]) => {
    _esquecerEsperaDoCerebro();
    const m = mundoFalso(() => [bruta(1, consulta)]);
    const f = portaFalsa(null, { estado: 'ligado', sofia });
    const porta: PortaDoCerebro = { ...f.porta, ler: async () => estado(agora, linhas, { attrs: consulta }) };
    const deps = { armazem: m.armazem, chat: m.chat, pausa: async () => undefined, cerebro: porta };
    await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, new Date('2026-12-07T17:20:00Z'));
    await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, agora);
    return m;
  };
  const daSofia = await rodar('Oi! Lembrando: sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A.', recente);
  assert.equal(daSofia.mensagens.length, 1);
  assert.match(daSofia.mensagens[0]!.texto, /^Oi! Lembrando/);
  assert.ok(daSofia.disparos.some((d) => d.modo === 'ligado' && d.chave === '2026-12-08T14:30'));
  assert.ok(!daSofia.disparos.some((d) => d.modo === 'coberto'), 'o texto da Sofia não cita as 16:00: o lembrete delas continua devido');
  const pronto = await rodar(null, []);
  assert.equal(pronto.mensagens.length, 1);
  assert.ok(pronto.disparos.some((d) => d.modo === 'coberto' && d.chave === '2026-12-08T16:00'), 'o pronto cita os dois horários: o 2º fica coberto');
});

test('melhoria (08/12): lembrete de consulta fica FORA do teto de leituras por ciclo (nenhum espera por causa dos outros)', async () => {
  _esquecerEsperaDoCerebro();
  const consulta = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-12-08', hora_consulta: '14:30' };
  const agora = new Date('2026-12-07T17:30:00Z');
  const n = MAX_LEITURAS_DO_CEREBRO_POR_CICLO + 5;
  const ids = Array.from({ length: n }, (_, i) => 4000 + i);
  const m = mundoFalso(() => ids.map((id) => ({ ...bruta(id, consulta), meta: { sender: { name: 'Paciente Teste', phone_number: '+559499' + String(id).padStart(6, '0') }, assignee: { name: 'Ana' } } })));
  let leituras = 0;
  const f = portaFalsa(null, { estado: 'ligado' });
  const porta: PortaDoCerebro = { ...f.porta, ler: async () => (leituras++, estado(agora, [], { attrs: consulta })) };
  const deps = { armazem: m.armazem, chat: m.chat, pausa: async () => undefined, cerebro: porta };
  await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, new Date('2026-12-07T17:20:00Z'));
  await cicloDaCaixa(deps, 2, 'doutor-hernia-parauapebas', 'ligado', U, agora);
  assert.equal(m.mensagens.length, n, 'todos os lembretes saem no mesmo ciclo');
  assert.equal(leituras, n);
});

test('relatório: adaptação do ligado que não saiu NÃO conta como «adaptou»', () => {
  const ada = linhaDoRegistro({ caixa: 3, conversa: 10, regra: 'followup-48h', chave: 'p@2', modo: 'ligado', v: { tipo: 'adaptar', via: 'sofia', motivo: 'm', pedido: 'p', semTexto: 'esperar' } });
  const r = relatorio([{ caixa: 3, conversationId: 10, regra: ada.regra, chave: ada.chave, modo: 'ligado', texto: ada.texto, criadoEm: new Date() }]);
  assert.equal(r[0]!.cerebro, 'nao-aplicou');
});
