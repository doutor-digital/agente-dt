/**
 * A Sofia real no Chatwoot, com portas falsas (sem banco, sem rede, sem modelo):
 *  - a chave de lead sintética e o que chega às ferramentas reais (lead da conversa, telefone do Chatwoot, sem Kommo);
 *  - SECO: as de escrita são simuladas e NADA é escrito no Chatwoot; as de leitura são as reais, sem sondagem;
 *  - LIGADO: agendar grava data/hora/situação/etapa; handoff = etiqueta + etapa + nota (etapa protegida não muda);
 *  - as que são só do Chatwoot (etiqueta, etapa, qualificação) conferem contra as listas vivas;
 *  - a saída: sem botões, guardrail, Pix e endereço só no ligado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { AIMessage, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { fraseDaUnidade } from '../agent/sem-promessa-de-retorno.js';
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import {
  atributosDoAgendamento,
  construirAgendaReal,
  etiquetaNormalizada,
  FERRAMENTAS_DO_CHATWOOT,
  montarFerramentas,
  motivoDeNaoResponder,
  passarParaEquipeNoChatwoot,
  rodarSofiaDoChatwoot,
  type ConversaLida,
  type DepsDasFerramentas,
  type EstadoDaRodada,
  type ModoDaSofia,
  type PortaDoChatwoot,
} from './chatwoot-sofia.js';
import { BASE_LEAD_CHATWOOT, conversaDoLeadChatwoot, ehLeadDoChatwoot, leadDaConversaChatwoot } from './chatwoot-lead.js';
import { desejadoDe, mudancas } from './chatwoot-agenda.js';
import { baixarNoChatwoot, ETIQUETA_PAGOU } from './sinal-pix-worker.js';
import { RastroEmMemoria } from './chatwoot-sofia.js';
import { guardarPixDoTurno } from '../agent/sinal-pix-tool.js';
import { marcarConsultaNoTurno } from './cartao-de-chegada.js';
import type { SandboxAction } from '../controllers/playground.controller.js';

/**
 * Estes testes olham as OPÇÕES que o laço recebe, como eram antes da conduta (chatwoot-sofia-conduta.ts, que põe a trava da promessa e o `aoMontarPrompt` em toda rodada). Com
 * `CHATWOOT_SOFIA_CONDUTA=0` o laço é o de sempre; a conduta ligada tem o teste dela em `chatwoot-sofia-conduta.test.ts`.
 */
async function semConduta<T>(corpo: () => Promise<T>): Promise<T> {
  const antes = process.env.CHATWOOT_SOFIA_CONDUTA;
  process.env.CHATWOOT_SOFIA_CONDUTA = '0';
  try {
    return await corpo();
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_SOFIA_CONDUTA;
    else process.env.CHATWOOT_SOFIA_CONDUTA = antes;
  }
}

const CONVERSA = 77;
const LEAD = BASE_LEAD_CHATWOOT + CONVERSA;
const FONTES = 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.';

const unidade = (over: Record<string, unknown> = {}): Unit =>
  ({
    id: 'u-parau',
    slug: 'doutor-hernia-parauapebas',
    name: 'Doutor Hérnia Parauapebas',
    category: 'saude',
    spineEnabled: true,
    spineToken: 'tok',
    spineAiPaused: false,
    spineBookingRequiresPayment: false,
    acceptsAdvancePayment: true,
    pixKey: '12.345.678/0001-90',
    pixHolder: 'Clinica LTDA',
    sourceProdutos: FONTES,
    systemPrompt: '',
    sinalPixCentavos: 5000,
    clinicAddress: 'Rua A, 10',
    clinicMapUrl: null,
    ...over,
  }) as unknown as Unit;

const LISTAS: Record<string, string[]> = {
  etapa: ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Agendado', 'Confirmado', 'Compareceu', 'Perdido', 'Frio'],
  qualificacao: ['Quente', 'Morno', 'Frio'],
  motivo_nao_agendamento: ['Preço', 'Não interagiu', 'Sem tempo'],
};

function chatFalso(o: { etiquetasDaConta?: string[]; falhaNota?: boolean } = {}) {
  const gravados: Array<Record<string, unknown>> = [];
  const etiquetas: string[][] = [];
  const notas: string[] = [];
  const chat: PortaDoChatwoot = {
    conversa: async () => null,
    gravarAtributos: async (_id, parcial) => {
      gravados.push(parcial);
    },
    adicionarEtiquetas: async (_id, e) => {
      etiquetas.push(e);
    },
    nota: async (_id, t) => {
      if (o.falhaNota) throw new Error('chatwoot fora');
      notas.push(t);
    },
    publica: async () => ({ usuario: null }),
    valoresDoAtributo: async (c) => LISTAS[c] ?? [],
    etiquetasDaConta: async () => o.etiquetasDaConta ?? ['quente', 'indicacao', 'esperando-humano', 'retomada'],
  };
  return { chat, gravados, etiquetas, notas, escreveu: () => gravados.length + etiquetas.length + notas.length };
}

/** uma ferramenta real de mentira: registra o que recebeu (inclusive o leadId que o grafo injeta) */
function ferramenta(nome: string, recebidos: Array<Record<string, unknown>>, devolve: string | ((a: Record<string, unknown>) => string), schema?: z.ZodObject<any>) {
  return new DynamicStructuredTool({
    name: nome,
    description: nome,
    schema: schema ?? z.object({ data: z.string().optional(), hora: z.string().optional(), formaPagamento: z.string().optional(), diaConfirmado: z.boolean().optional(), idClient: z.number().optional(), leadId: z.number().optional(), confirmado: z.boolean().optional(), horarioEscolhido: z.string().optional(), nome: z.string().optional(), telefone: z.string().optional() }),
    func: async (a: Record<string, unknown>) => {
      recebidos.push(a);
      return typeof devolve === 'function' ? devolve(a) : devolve;
    },
  });
}

function montar(modo: ModoDaSofia, o: { unit?: Unit; etapa?: string; chat?: ReturnType<typeof chatFalso>; sinal?: boolean; agendarDevolve?: string; grade?: DepsDasFerramentas['grade']; consulta?: DepsDasFerramentas['consulta'] } = {}) {
  const chat = o.chat ?? chatFalso();
  const recebidos: Record<string, Array<Record<string, unknown>>> = { consultar_horarios: [], buscar_paciente: [], cadastrar_paciente: [], agendar_consulta: [], remarcar_consulta: [], cancelar_consulta: [], gerar_sinal_pix: [] };
  const contextos: Array<Record<string, unknown>> = [];
  const deps: DepsDasFerramentas = {
    construirAgenda: (ctx, sinal) => {
      contextos.push(ctx as unknown as Record<string, unknown>);
      return {
        consultar_horarios: ferramenta('consultar_horarios', recebidos.consultar_horarios!, 'Horários CONFIRMADOS: 09:00'),
        buscar_paciente: ferramenta('buscar_paciente', recebidos.buscar_paciente!, 'Nenhum cadastro encontrado'),
        cadastrar_paciente: ferramenta('cadastrar_paciente', recebidos.cadastrar_paciente!, 'Cadastrado. idClient 5555'),
        agendar_consulta: ferramenta('agendar_consulta', recebidos.agendar_consulta!, o.agendarDevolve ?? 'Consulta marcada para terça-feira, 17 de novembro às 09:00.'),
        remarcar_consulta: ferramenta('remarcar_consulta', recebidos.remarcar_consulta!, 'Consulta remarcada'),
        cancelar_consulta: ferramenta('cancelar_consulta', recebidos.cancelar_consulta!, 'Consulta de terça-feira, 17 de novembro às 09:00 cancelada. Confirme ao paciente.'),
        ...(o.sinal === false
          ? {}
          : {
              gerar_sinal_pix: ferramenta('gerar_sinal_pix', recebidos.gerar_sinal_pix!, () => {
                guardarPixDoTurno(ctx.recorder.traceId, '00020126PIXCOPIAECOLA');
                void sinal;
                return 'Pix do sinal gerado';
              }),
            }),
      };
    },
    contaDividida: async () => null,
    grade: o.grade ?? (async () => ({ erro: null, slots: [{ time: '09:00', status: 'livre' }, { time: '10:00', status: 'ocupado', motivo: 'ocupado' }] })),
    consulta: o.consulta ?? (async () => null),
  };
  const acoes: SandboxAction[] = [];
  const estado: EstadoDaRodada = { etapa: o.etapa ?? '', agendou: null, passouParaEquipe: false };
  const recorder = new RastroEmMemoria(`cw-${CONVERSA}-t`, 'u-parau');
  const tools = montarFerramentas({ unit: o.unit ?? unidade(), modo, conversa: CONVERSA, telefone: '+5594999990000', chat: chat.chat, recorder, estado, onCall: (a) => acoes.push(a), deps });
  const por = (nome: string) => {
    const t = tools.find((x) => x.name === nome);
    assert.ok(t, `ferramenta ${nome} não montada`);
    return t as unknown as { invoke: (a: unknown) => Promise<string> };
  };
  return { chat, recebidos, contextos, acoes, estado, por, tools, recorder };
}

const AGENDAR = { idClient: 5555, data: '2026-11-17', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' };

test('seco, agenda PAUSADA pela recepção: o mesmo texto da produção (sem citar a equipe, sem prometer retorno, sem mandar pausar a IA); fora da regra, o de antes', async () => {
  const pausada = (slug: string): Unit => ({ ...unidade(), slug, spineEnabled: true, spineToken: 'tok', spineAiPaused: true }) as unknown as Unit;
  const dentro = await montar('seco', { unit: pausada('doutor-hernia-parauapebas') }).por('agendar_consulta').invoke(AGENDAR);
  assert.equal(dentro, `AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que ${fraseDaUnidade('doutor-hernia-parauapebas', 'agendar-agenda-pausada')}NÃO diga que está agendado.`);
  assert.match(dentro, /por enquanto você não consegue marcar/);
  assert.doesNotMatch(dentro.replace(/NÃO use pausar_ia[^.]*\./, '').replace('sem citar a equipe', ''), /equipe|em seguida|em instantes|passe a conversa/i);
  const fora = await montar('seco', { unit: pausada('doutor-hernia-salto') }).por('agendar_consulta').invoke(AGENDAR);
  assert.equal(fora, 'AGENDAMENTO PAUSADO pela recepção. A consulta NÃO foi marcada. Explique que houve uma intercorrência na agenda e que a equipe confirma o horário em seguida. NÃO diga que está agendado.');
});

test('chave de lead: faixa reservada acima dos ids do Kommo, ida e volta, e recusa conversa que não cabe', () => {
  assert.equal(leadDaConversaChatwoot(CONVERSA), LEAD);
  assert.ok(LEAD > 100_000_000 && LEAD <= 2_147_483_647);
  assert.equal(conversaDoLeadChatwoot(LEAD), CONVERSA);
  assert.equal(conversaDoLeadChatwoot(28_123_456), null); // cartão do Kommo
  assert.equal(ehLeadDoChatwoot(28_123_456), false);
  assert.equal(ehLeadDoChatwoot(LEAD), true);
  assert.throws(() => leadDaConversaChatwoot(0));
  assert.throws(() => leadDaConversaChatwoot(200_000_000));
});

test('ferramentas reais: sem Kommo, com o telefone do Chatwoot; o lead que chega é o da conversa mesmo que o modelo escreva outro', async () => {
  const m = montar('ligado');
  assert.equal(m.contextos.length, 1);
  const ctx = m.contextos[0]!;
  assert.equal(ctx.kommo, undefined);
  assert.equal(ctx.telefoneDaConversa, '+5594999990000');
  assert.equal(ctx.semSondagem, false);
  assert.equal(ctx.semGravar, false);
  await m.por('buscar_paciente').invoke({ nome: 'Maria da Silva', leadId: 24954279 });
  await m.por('consultar_horarios').invoke({ data: '2026-11-17' });
  assert.equal(m.recebidos.buscar_paciente![0]!.leadId, LEAD, 'o leadId do modelo foi trocado pelo da conversa');
  assert.equal(m.recebidos.consultar_horarios![0]!.leadId, LEAD);
  // o modelo nem vê o leadId no esquema
  const schema = m.tools.find((t) => t.name === 'buscar_paciente')!.schema as unknown as { shape: Record<string, unknown> };
  assert.ok(!('leadId' in schema.shape));
});

test('SECO: leitura real SEM sondagem e sem gravar vínculo', () => {
  const m = montar('seco');
  assert.equal(m.contextos[0]!.semSondagem, true);
  assert.equal(m.contextos[0]!.semGravar, true);
});

test('SECO: agendar/cadastrar/remarcar/cancelar/sinal são simulados — a ferramenta real NÃO roda e nada é escrito no Chatwoot', async () => {
  const m = montar('seco');
  const r1 = await m.por('cadastrar_paciente').invoke({ nome: 'Maria da Silva', telefone: '+5594999990000', horarioEscolhido: '2099-11-17 09:00' });
  assert.match(r1, /^Cadastrado\. idClient 999001/);
  const r2 = await m.por('agendar_consulta').invoke(AGENDAR);
  assert.match(r2, /^Consulta marcada para .* às 09:00\./);
  const r3 = await m.por('gerar_sinal_pix').invoke({});
  assert.match(r3, /Pix do sinal de R\$ 50 gerado/);
  assert.ok(!/asaas\.com|http/i.test(r3), 'o seco não inventa link');
  const r4 = await m.por('cancelar_consulta').invoke({ confirmado: true });
  assert.match(r4, /não tem consulta marcada/);
  for (const nome of ['cadastrar_paciente', 'agendar_consulta', 'gerar_sinal_pix', 'remarcar_consulta', 'cancelar_consulta']) {
    assert.equal(m.recebidos[nome]!.length, 0, `${nome} real rodou no seco`);
  }
  assert.equal(m.chat.escreveu(), 0, 'o seco escreveu no Chatwoot');
  // o que ela GRAVARIA aparece nas ações
  const g = m.acoes.find((a) => a.tool === 'gravar_no_chatwoot');
  assert.ok(g && /SECO/.test(g.result));
  assert.deepEqual(g!.args, { data_consulta: '2026-11-17', hora_consulta: '09:00', situacao_consulta: 'Agendado', qualificacao: 'Quente', etapa: 'Agendado' });
  assert.equal(m.estado.agendou?.hora, '09:00');
});

test('SECO: as portas do agendamento valem também na simulação (dia não confirmado, forma de pagamento, horário ocupado, feriado)', async () => {
  const m = montar('seco');
  assert.match(await m.por('agendar_consulta').invoke({ ...AGENDAR, diaConfirmado: false }), /^Consulta NÃO marcada ainda\. Antes de reservar falta/);
  assert.match(await m.por('agendar_consulta').invoke({ ...AGENDAR, formaPagamento: undefined }), /falta: .*como ele prefere garantir/);
  assert.match(await m.por('agendar_consulta').invoke({ ...AGENDAR, hora: '10:00' }), /não está mais disponível/);
  assert.match(await m.por('agendar_consulta').invoke({ ...AGENDAR, hora: '11:00' }), /não é um horário de atendimento/);
  assert.match(await m.por('agendar_consulta').invoke({ ...AGENDAR, data: '2026-12-25' }), /feriado nacional/);
  assert.equal(m.estado.agendou, null);
  // sinal sem consulta marcada na rodada: recusa, como a real
  assert.match(await m.por('gerar_sinal_pix').invoke({}), /Ainda não há consulta marcada/);
  assert.equal(m.chat.escreveu(), 0);
});

test('SECO: com o sinal, a escolha «sinal» (pix_antecipado) vira o fluxo do sinal e manda gerar o Pix', async () => {
  const m = montar('seco');
  const r = await m.por('agendar_consulta').invoke({ ...AGENDAR, formaPagamento: 'pix_antecipado' });
  assert.match(r, /chame gerar_sinal_pix AGORA/);
});

test('LIGADO: agendar de verdade grava data, hora, situação, qualificação e etapa «Agendado» na conversa', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  const r = await m.por('agendar_consulta').invoke(AGENDAR);
  assert.match(r, /^Consulta marcada para/);
  assert.equal(m.recebidos.agendar_consulta!.length, 1);
  assert.equal(m.recebidos.agendar_consulta![0]!.leadId, LEAD);
  assert.deepEqual(m.chat.gravados, [{ data_consulta: '2026-11-17', hora_consulta: '09:00', situacao_consulta: 'Agendado', qualificacao: 'Quente', etapa: 'Agendado' }]);
  assert.equal(m.estado.etapa, 'Agendado');
  assert.equal(m.estado.agendou?.data, '2026-11-17');
});

test('LIGADO: quem já passou de Agendado (alta, pós-consulta) ganha os campos mas NÃO muda de etapa', async () => {
  for (const etapa of ['Compareceu', 'Pós-consulta', 'Fechou', 'Confirmado']) {
    const m = montar('ligado', { etapa });
    await m.por('agendar_consulta').invoke(AGENDAR);
    assert.equal('etapa' in m.chat.gravados[0]!, false, etapa);
    assert.equal(m.chat.gravados[0]!.data_consulta, '2026-11-17');
  }
});

test('LIGADO: a Sofia passou a conversa para a equipe e a ferramenta ainda assim marcou: os campos entram, a etapa continua «Esperando humano»', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  await m.por('pausar_ia').invoke({ motivo: 'cadastro duplicado' });
  await m.por('agendar_consulta').invoke(AGENDAR);
  const grav = m.chat.gravados.at(-1)!;
  assert.equal(grav.data_consulta, '2026-11-17');
  assert.equal('etapa' in grav, false);
  assert.equal(m.estado.etapa, 'Esperando humano');
});

test('LIGADO: agendamento recusado pela ferramenta não grava nada na conversa', async () => {
  const m = montar('ligado', { agendarDevolve: 'RECUSADO: este paciente já tem consulta em terça. NÃO marque uma segunda.' });
  await m.por('agendar_consulta').invoke(AGENDAR);
  assert.equal(m.chat.escreveu(), 0);
  assert.equal(m.estado.agendou, null);
});

test('LIGADO: se gravar nos atributos falhar, a resposta da ferramenta (consulta marcada) continua valendo', async () => {
  const m = montar('ligado');
  m.chat.chat.gravarAtributos = async () => {
    throw new Error('Chatwoot 500');
  };
  assert.match(await m.por('agendar_consulta').invoke(AGENDAR), /^Consulta marcada para/);
});

test('LIGADO: remarcar e cancelar também atualizam a conversa (a véspera não pode sair para o dia velho nem para consulta desmarcada)', async () => {
  const r = montar('ligado', { etapa: 'Agendado', consulta: async () => ({ quando: '2026-11-18T10:00' }) });
  await r.por('remarcar_consulta').invoke({ idClient: 5555, data: '2026-11-18', hora: '10:00' });
  assert.deepEqual(r.chat.gravados, [{ data_consulta: '2026-11-18', hora_consulta: '10:00', situacao_consulta: 'Agendado' }]);
  // a franquia NÃO mostra o horário novo (remarcação recusada): nada é gravado
  const n = montar('ligado', { etapa: 'Agendado', consulta: async () => ({ quando: '2026-11-17T09:00' }) });
  await n.por('remarcar_consulta').invoke({ idClient: 5555, data: '2026-11-18', hora: '10:00' });
  assert.equal(n.chat.gravados.length, 0);
  const c = montar('ligado', { etapa: 'Agendado' });
  await c.por('cancelar_consulta').invoke({ confirmado: true });
  assert.deepEqual(c.chat.gravados, [{ situacao_consulta: 'Desmarcado' }]);
  assert.equal(c.estado.etapa, 'Agendado', 'etapa não muda');
});

test('SECO: consultar_horarios avisa nas ações que é só a grade (sem a sondagem do ligado)', async () => {
  const m = montar('seco');
  await m.por('consultar_horarios').invoke({ data: '2026-11-17' });
  assert.match(String(m.acoes[0]!.args.observacao), /sem a sondagem/);
  const l = montar('ligado');
  await l.por('consultar_horarios').invoke({ data: '2026-11-17' });
  assert.equal('observacao' in l.acoes[0]!.args, false);
});

test('sem Kommo, os avisos da agenda (cadastro duplicado, agenda sem conferir, vaga presa) viram etiqueta + nota na conversa', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  const aviso = (m.contextos[0] as { avisoSemKommo: (motivo: string, detalhe: string) => Promise<boolean> }).avisoSemKommo;
  assert.equal(await aviso('cadastro_duplicado', 'Cadastro usado pela IA: 55'), true);
  assert.deepEqual(m.chat.etiquetas, [['esperando-humano']]);
  assert.match(m.chat.notas[0]!, /cadastro duplicado — Cadastro usado pela IA: 55/);
});

test('o que a Sofia grava ao agendar é IGUAL ao que a varredura da agenda (chatwoot-agenda) grava: não há briga entre os dois escritores', () => {
  const minha = atributosDoAgendamento({ data: '2026-11-17', hora: '09:00' }, 'Sofia qualifica', ['Quente']);
  const daAgenda = desejadoDe({ dayLocal: '2026-11-17', timeLocal: '09:00:00', statusName: 'Agendado', idStatus: 1, categoryName: 'Consulta' } as never);
  assert.ok(daAgenda);
  // aplicado o que a Sofia gravou, a varredura da agenda só acrescentaria a categoria (que a Sofia não escreve), nunca data/hora/situação
  const depois = mudancas(minha, { ...daAgenda!, categoria_consulta: null });
  assert.deepEqual(depois, {});
});

test('pausar_ia no LIGADO: etiqueta esperando-humano + etapa «Esperando humano» + nota com o motivo', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  const r = await m.por('pausar_ia').invoke({ motivo: 'quer falar com a Dra.' });
  assert.match(r, /passada para a equipe/);
  assert.deepEqual(m.chat.etiquetas, [['esperando-humano']]);
  assert.deepEqual(m.chat.gravados, [{ etapa: 'Esperando humano' }]);
  assert.match(m.chat.notas[0]!, /Sofia passou esta conversa para a equipe: quer falar com a Dra\./);
  assert.equal(m.estado.passouParaEquipe, true);
});

test('pausar_ia com motivo LONGO (400 caracteres): a passagem acontece e o motivo chega cortado em 300 — recusar deixaria o paciente sem passagem; vazio continua recusado', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  const longo = `SINAL DE ALERTA: ${'perdeu a força na perna e não sente a virilha. '.repeat(10)}`.slice(0, 400);
  assert.equal(longo.length, 400);
  const r = await m.por('pausar_ia').invoke({ motivo: longo });
  assert.match(r, /passada para a equipe/, 'o motivo longo foi recusado em vez de cortado');
  assert.equal(m.estado.passouParaEquipe, true);
  assert.deepEqual(m.chat.etiquetas, [['esperando-humano']]);
  assert.equal(m.chat.notas.length, 1);
  assert.ok(m.chat.notas[0]!.includes(longo.slice(0, 300)), 'a nota perdeu o começo do motivo');
  assert.ok(!m.chat.notas[0]!.includes(longo.slice(0, 301)), 'a nota levou mais de 300 caracteres do motivo');
  // um motivo de 300 ou menos passa inteiro, como antes
  const curto = 'x'.repeat(300);
  const c = montar('ligado', { etapa: 'Sofia qualifica' });
  await c.por('pausar_ia').invoke({ motivo: curto });
  assert.ok(c.chat.notas[0]!.includes(curto));
  // vazio continua recusado (não há passagem sem dizer por quê)
  const v = montar('ligado', { etapa: 'Sofia qualifica' });
  await assert.rejects(() => v.por('pausar_ia').invoke({ motivo: '' }));
  assert.equal(v.estado.passouParaEquipe, false);
  assert.deepEqual(v.chat.etiquetas, []);
});

test('pausar_ia guarda o MOTIVO em categoria (só o código, o texto fica na nota); o 1º motivo da rodada vale; Chatwoot fora não grava', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  await m.por('pausar_ia').invoke({ motivo: 'o paciente quer falar com uma pessoa' });
  assert.equal(m.estado.motivoDaPassagem, 'pediu-pessoa');
  await m.por('pausar_ia').invoke({ motivo: 'dúvida sobre o exame' });
  assert.equal(m.estado.motivoDaPassagem, 'pediu-pessoa', 'o primeiro vale');
  const f = montar('ligado', { chat: chatFalso({ falhaNota: true }) });
  await f.por('pausar_ia').invoke({ motivo: 'quer falar com a Dra.' });
  assert.equal(f.estado.motivoDaPassagem ?? null, null, 'a equipe não foi avisada: nada de motivo');
});

test('pausar_ia com consulta de pé: etiqueta e nota, mas a ETAPA não muda (a régua lê a etapa)', async () => {
  const m = montar('ligado', { etapa: 'Agendado' });
  await m.por('pausar_ia').invoke({ motivo: 'dúvida sobre o exame' });
  assert.deepEqual(m.chat.etiquetas, [['esperando-humano']]);
  assert.deepEqual(m.chat.gravados, []);
  assert.equal(m.chat.notas.length, 1);
});

test('pausar_ia com o Chatwoot fora: não promete (a ferramenta diz que não conseguiu)', async () => {
  const m = montar('ligado', { chat: chatFalso({ falhaNota: true }) });
  assert.match(await m.por('pausar_ia').invoke({ motivo: 'x' }), /NÃO consegui avisar a equipe/);
  assert.equal(m.estado.passouParaEquipe, false, 'só conta como passada quando a equipe foi mesmo avisada');
});

test('pausar_ia no SECO: não escreve nada', async () => {
  const m = montar('seco');
  assert.match(await m.por('pausar_ia').invoke({ motivo: 'x' }), /^\[SECO\]/);
  assert.equal(m.chat.escreveu(), 0);
  assert.equal(m.acoes.at(-1)!.tool, 'pausar_ia');
});

test('Pix do sinal que NÃO sai no ligado: vira aviso à equipe (etiqueta + nota), no lugar da tarefa do Kommo', async () => {
  const capturado: { f?: (motivo: 'sinal_pix_falhou' | 'sinal_pix_sem_registro', detalhe: string) => Promise<boolean> } = {};
  const deps = ferramentasFalsas();
  const construir = deps.construirAgenda;
  deps.construirAgenda = (ctx, sinal) => {
    capturado.f = sinal.avisarEquipe; // a porta que o montador entrega à ferramenta real do sinal
    return construir(ctx, sinal);
  };
  const chat = chatFalso();
  montarFerramentas({ unit: unidade(), modo: 'ligado', conversa: CONVERSA, telefone: null, chat: chat.chat, recorder: new RastroEmMemoria('cw-x', 'u'), estado: { etapa: 'Sofia qualifica', agendou: null, passouParaEquipe: false }, onCall: () => undefined, deps });
  assert.equal(await capturado.f!('sinal_pix_falhou', 'Motivo: o Asaas recusou'), true);
  assert.deepEqual(chat.etiquetas, [['esperando-humano']]);
  assert.match(chat.notas[0]!, /o Pix do sinal não saiu\. Motivo: o Asaas recusou/);
});

test('mover_etapa: só as etapas da Sofia; Frio e Perdido exigem motivo da lista; etapa protegida não muda; seco não grava', async () => {
  const m = montar('ligado', { etapa: 'Sofia qualifica' });
  assert.match(await m.por('mover_etapa').invoke({ etapa: 'Perdido' }), /exige motivo_nao_agendamento/);
  assert.match(await m.por('mover_etapa').invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'inventado' }), /exige motivo_nao_agendamento/);
  assert.equal(m.chat.escreveu(), 0);
  // Perdido esfria também a qualificação (a decisão do modelo; o sistema não passa por cima na mesma rodada)
  assert.match(await m.por('mover_etapa').invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'Preço' }), /Etapa → Perdido/);
  assert.deepEqual(m.chat.gravados, [{ etapa: 'Perdido', motivo_nao_agendamento: 'Preço', qualificacao: 'Frio' }]);
  assert.equal(m.estado.qualificouNoTurno, true);
  // 'Agendado' / 'Esperando humano' nem passam pelo esquema
  await assert.rejects(() => m.por('mover_etapa').invoke({ etapa: 'Agendado' }));
  // protegida
  const p = montar('ligado', { etapa: 'Agendado' });
  assert.match(await p.por('mover_etapa').invoke({ etapa: 'Frio', motivo_nao_agendamento: 'Sem tempo' }), /RECUSADO: esta conversa está em «Agendado»/);
  assert.equal(p.chat.escreveu(), 0);
  // Frio SEM motivo é recusado (a auditoria de 17/12: Frio sem motivo); no seco também
  const s = montar('seco', { etapa: 'Sofia qualifica' });
  assert.match(await s.por('mover_etapa').invoke({ etapa: 'Frio' }), /RECUSADO: «Frio» exige motivo_nao_agendamento/);
  assert.match(await s.por('mover_etapa').invoke({ etapa: 'Frio', motivo_nao_agendamento: 'Sem tempo' }), /^\[SECO\] Etapa → Frio/);
  assert.equal(s.chat.escreveu(), 0);
});

test('registrar_qualificacao e aplicar_tag: conferem a lista viva; etiqueta reservada da régua e inexistente são recusadas', async () => {
  const m = montar('ligado');
  assert.match(await m.por('registrar_qualificacao').invoke({ qualificacao: 'Morno' }), /Qualificação → Morno/);
  assert.deepEqual(m.chat.gravados, [{ qualificacao: 'Morno' }]);
  const r = await m.por('aplicar_tag').invoke({ tags: ['Quente', 'retomada', 'esperando-humano', 'inventada', 'interno'] });
  assert.match(r, /aplicada\(s\): quente/);
  assert.match(r, /RECUSADO \(não é sua\): retomada, esperando-humano, interno/);
  assert.match(r, /Não existe na conta: inventada/);
  assert.deepEqual(m.chat.etiquetas, [['quente']]);
  // «sofia-atendendo» é sinal do servidor: o modelo não põe (mesmo existindo na conta)
  const x = montar('ligado', { chat: chatFalso({ etiquetasDaConta: ['quente', 'sofia-atendendo'] }) });
  assert.match(await x.por('aplicar_tag').invoke({ tags: ['sofia-atendendo'] }), /RECUSADO \(não é sua\): sofia-atendendo/);
  assert.deepEqual(x.chat.etiquetas, []);
  const s = montar('seco');
  await s.por('aplicar_tag').invoke({ tag: 'quente' });
  assert.equal(s.chat.escreveu(), 0);
  assert.equal(etiquetaNormalizada('  Indicação  Médica '), 'indicacao-medica');
});

test('aplicar_tag: «anuncio» é só do servidor (anúncio comprovado no Kapso); a Sofia é recusada mesmo com acento e a etiqueta existindo', async () => {
  const m = montar('ligado', { chat: chatFalso({ etiquetasDaConta: ['quente', 'anuncio'] }) });
  const r = await m.por('aplicar_tag').invoke({ tags: ['Anúncio', 'quente'] });
  assert.match(r, /RECUSADO \(não é sua\): anuncio/);
  assert.deepEqual(m.chat.etiquetas, [['quente']]);
});

test('quando não responder: espera por humano, em tratamento, grupo', () => {
  const c = (o: Partial<ConversaLida>): ConversaLida => ({ id: 1, nome: '', telefone: '+55', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o });
  assert.equal(motivoDeNaoResponder(c({})), null);
  assert.equal(motivoDeNaoResponder(c({ attrs: { etapa: 'Esperando humano' } })), 'esperando-humano');
  assert.equal(motivoDeNaoResponder(c({ etiquetas: ['esperando-humano'] })), 'esperando-humano');
  assert.equal(motivoDeNaoResponder(c({ attrs: { funil: 'Tratamento' } })), 'em-tratamento');
  assert.equal(motivoDeNaoResponder(c({ grupo: true })), 'grupo');
});

function lida(o: Partial<ConversaLida> = {}): ConversaLida {
  return { id: CONVERSA, nome: 'Maria', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o };
}

/** o modelo de mentira: monta as ferramentas, chama as que o roteiro manda e devolve a resposta */
function modeloDeMentira(roteiro: Array<[string, Record<string, unknown>]>, resposta: string) {
  return async (_unit: Unit, _falas: unknown, opts: any) => {
    const acoes: SandboxAction[] = [];
    const tools = opts.ferramentas({ onCall: (a: SandboxAction) => acoes.push(a), tz: 'America/Belem' }) as DynamicStructuredTool[];
    for (const [nome, args] of roteiro) await (tools.find((t) => t.name === nome) as unknown as { invoke: (a: unknown) => Promise<string> }).invoke(args);
    return { ok: true as const, reply: resposta, actions: acoes, timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  };
}

function depsDaRodada(roteiro: Array<[string, Record<string, unknown>]>, resposta: string, ferramentas?: DepsDasFerramentas) {
  return { rodarTeste: modeloDeMentira(roteiro, resposta) as never, ferramentas };
}

function ferramentasFalsas(): DepsDasFerramentas {
  const lixo: Array<Record<string, unknown>> = [];
  return {
    construirAgenda: (ctx) => ({
      consultar_horarios: ferramenta('consultar_horarios', lixo, 'Horários CONFIRMADOS: 09:00'),
      buscar_paciente: ferramenta('buscar_paciente', lixo, 'Nenhum cadastro'),
      cadastrar_paciente: ferramenta('cadastrar_paciente', lixo, 'Cadastrado. idClient 5555'),
      agendar_consulta: ferramenta('agendar_consulta', lixo, () => {
        marcarConsultaNoTurno(ctx.recorder.traceId); // a real faz o mesmo: é o gatilho do endereço depois de marcar
        return 'Consulta marcada para terça-feira, 17 de novembro às 09:00.';
      }),
      remarcar_consulta: ferramenta('remarcar_consulta', lixo, ''),
      cancelar_consulta: ferramenta('cancelar_consulta', lixo, ''),
      gerar_sinal_pix: ferramenta('gerar_sinal_pix', lixo, () => {
        guardarPixDoTurno(ctx.recorder.traceId, '00020126PIXCOPIAECOLA');
        return 'Pix gerado';
      }),
    }),
    contaDividida: async () => null,
    grade: async () => ({ erro: null, slots: [{ time: '09:00', status: 'livre' }] }),
    consulta: async () => null,
  };
}

test('a rodada: tira a linha de botões, passa pelo guardrail e, no LIGADO, devolve o Pix e o endereço para mensagens à parte', async () => {
  const chat = chatFalso();
  const roteiro: Array<[string, Record<string, unknown>]> = [
    ['agendar_consulta', { ...AGENDAR, formaPagamento: 'pix_antecipado' }],
    ['gerar_sinal_pix', {}],
  ];
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: { etapa: 'Novo lead' } }), chat: chat.chat },
    depsDaRodada(roteiro, 'Marcado! A consulta fica R$ 250 com o sinal de R$ 50.\n[[botoes: Sim | Não]]', ferramentasFalsas()),
  );
  assert.ok(r);
  assert.ok(!r!.resposta.includes('[[botoes'));
  assert.ok(r!.resposta.startsWith('Marcado!'));
  assert.equal(r!.pix, '00020126PIXCOPIAECOLA');
  assert.equal(r!.cartao, '📍 Rua A, 10\n\nChega uns 15 minutos antes, tá? Te esperamos! 💙');
  assert.deepEqual(r!.acoes.map((a) => a.tool), ['agendar_consulta', 'gravar_no_chatwoot', 'gerar_sinal_pix']);
  assert.ok(r!.acoes.every((a) => !('leadId' in a.args)), 'o leadId sintético não aparece nas ações');
  // a etapa «Novo lead» foi para «Agendado» pelo agendamento — e a primeira resposta não a puxa de volta para «Sofia qualifica»
  assert.deepEqual(chat.gravados.map((g) => g.etapa), ['Agendado']);
});

test('a rodada no SECO: nada de Pix nem endereço para enviar, nada escrito; só o que ela faria nas ações', async () => {
  const chat = chatFalso();
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: CONVERSA, modo: 'seco', lida: lida(), chat: chat.chat },
    depsDaRodada([], 'Oi! Em que posso ajudar?', ferramentasFalsas()),
  );
  assert.equal(r!.pix, null);
  assert.equal(r!.cartao, null);
  assert.equal(chat.escreveu(), 0);
  // a primeira resposta tira a conversa de «Novo lead»: no seco aparece só como ação
  assert.deepEqual(r!.acoes, [{ tool: 'mover_etapa', args: { etapa: 'Sofia qualifica', automatico: true } }]);
});

test('a primeira resposta põe a conversa em «Sofia qualifica» no LIGADO; quem já está em outra etapa fica; quem foi passado à equipe também', async () => {
  const a = chatFalso();
  await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: {} }), chat: a.chat }, depsDaRodada([], 'Oi!', ferramentasFalsas()));
  assert.deepEqual(a.gravados, [{ etapa: 'Sofia qualifica' }]);
  const b = chatFalso();
  await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: { etapa: 'Frio' } }), chat: b.chat }, depsDaRodada([], 'Oi!', ferramentasFalsas()));
  assert.equal(b.gravados.length, 0);
  const c = chatFalso();
  const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'quero um humano' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: { etapa: 'Novo lead' } }), chat: c.chat }, depsDaRodada([['pausar_ia', { motivo: 'pediu humano' }]], 'Já chamo a equipe!', ferramentasFalsas()));
  assert.equal(r!.passouParaEquipe, true);
  assert.deepEqual(c.gravados, [{ etapa: 'Esperando humano' }]);
});

test('seco: depois de «agendar» a rodada não mostra «Sofia qualifica» (o ligado gravaria «Agendado»); ligado com a gravação falhando também não puxa a etapa de volta', async () => {
  const seco = chatFalso();
  const rs = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'quero marcar' }], conversa: CONVERSA, modo: 'seco', lida: lida({ attrs: { etapa: 'Novo lead' } }), chat: seco.chat },
    depsDaRodada([['agendar_consulta', AGENDAR]], 'Marcado!', ferramentasFalsas()),
  );
  assert.deepEqual(rs!.acoes.map((a) => a.tool), ['agendar_consulta', 'gravar_no_chatwoot']);
  const ligado = chatFalso();
  ligado.chat.gravarAtributos = async () => {
    throw new Error('Chatwoot 500');
  };
  const rl = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: { etapa: 'Novo lead' } }), chat: ligado.chat },
    depsDaRodada([['agendar_consulta', AGENDAR]], 'Marcado!', ferramentasFalsas()),
  );
  assert.equal(rl!.acoes.some((a) => a.tool === 'mover_etapa'), false);
});

test('o modelo falha DEPOIS de as ferramentas gravarem: devolve as ações com «semResposta» (quem chama avisa a equipe), nunca texto de depuração', async () => {
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado', lida: lida(), chat: chatFalso().chat },
    {
      ferramentas: ferramentasFalsas(),
      rodarTeste: (async (_u: Unit, _f: unknown, opts: any) => {
        const tools = opts.ferramentas({ onCall: () => undefined, tz: 'x' }) as DynamicStructuredTool[];
        await (tools.find((t) => t.name === 'agendar_consulta') as unknown as { invoke: (a: unknown) => Promise<string> }).invoke(AGENDAR);
        return { ok: false as const, status: 502, error: 'sem_resposta_final' };
      }) as never,
    },
  );
  assert.equal(r!.semResposta, true);
  assert.equal(r!.resposta, '');
  assert.ok(r!.acoes.some((a) => a.tool === 'agendar_consulta'));
});

test('o modelo que falha devolve null (nada é enviado por quem chama)', async () => {
  const r = await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: CONVERSA, modo: 'ligado', lida: lida(), chat: chatFalso().chat },
    { rodarTeste: (async () => ({ ok: false as const, status: 500, error: 'x' })) as never },
  );
  assert.equal(r, null);
});

test('trava do horário: DESLIGADA o laço não recebe o gancho (o resultado é o de sempre); ligada recebe; a continuação do «um cérebro» nunca recebe', () => semConduta(async () => {
  const pedido = (extra: { unit?: Unit; continuacao?: string } = {}) => ({ unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat, ...extra });
  const captura = () => {
    const vistas: Array<Record<string, unknown>> = [];
    const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, unknown>) => {
      vistas.push(opts);
      return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    return { vistas, rodarTeste };
  };
  const semChave = captura();
  const rSem = await rodarSofiaDoChatwoot(pedido(), { rodarTeste: semChave.rodarTeste });
  const desligada = captura();
  const rDes = await rodarSofiaDoChatwoot(pedido(), { rodarTeste: desligada.rodarTeste, travaHorario: 'desligado' });
  assert.equal('travaDaResposta' in semChave.vistas[0], false, 'sem chave nenhuma: sem gancho');
  assert.equal('travaDaResposta' in desligada.vistas[0], false, 'desligada: sem gancho');
  assert.deepEqual(Object.keys(desligada.vistas[0]).sort(), ['ferramentas', 'ferramentasDoCanal', 'maxVoltas', 'preambulo'], 'as opções do laço são as de antes mais a lista de ferramentas do canal');
  assert.deepEqual(rDes, rSem);
  for (const estado of ['seco', 'ligado'] as const) {
    const c = captura();
    await rodarSofiaDoChatwoot(pedido(), { rodarTeste: c.rodarTeste, travaHorario: estado });
    assert.equal(typeof c.vistas[0].travaDaResposta, 'function', `${estado}: o laço recebe o gancho`);
  }
  const cont = captura();
  await rodarSofiaDoChatwoot(pedido({ continuacao: 'lembre a consulta' }), { rodarTeste: cont.rodarTeste, travaHorario: 'ligado' });
  assert.equal('travaDaResposta' in cont.vistas[0], false, 'a continuação do portão não passa pela trava');
  const fora = captura();
  await rodarSofiaDoChatwoot(pedido({ unit: unidade({ spineEnabled: false }) }), { rodarTeste: fora.rodarTeste, travaHorario: 'ligado' });
  assert.equal('travaDaResposta' in fora.vistas[0], false, 'sem agenda conectada: sem gancho');
}));

test('valor da consulta depois da dor (chave `preco-depois-da-dor`): DESLIGADA o laço não recebe o gancho nem a ferramenta de sistema; ligada recebe os dois e a ação de sistema não vira ação da Sofia', () => semConduta(async () => {
  const falas = [
    { role: 'user' as const, content: 'Oi, bom dia' },
    { role: 'assistant' as const, content: 'Bom dia! Como posso te ajudar?' },
    { role: 'user' as const, content: 'Olá, tenho hérnia de disco na lombar, dói muito para andar' },
    { role: 'assistant' as const, content: 'Sinto muito! Há quanto tempo você sente isso?' },
    { role: 'user' as const, content: 'Quanto é a consulta?' },
  ];
  const pedido = (extra: { continuacao?: string } = {}) => ({ unit: unidade(), falas, conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat, ...extra });
  const captura = () => {
    const vistas: Array<Record<string, any>> = [];
    const nomes: string[][] = [];
    const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, any>) => {
      vistas.push(opts);
      nomes.push((opts.ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[]).map((t) => t.name));
      return { ok: true as const, reply: 'Só me conta antes: há quanto tempo?', actions: [{ tool: 'conferir_valor_da_consulta', args: {}, result: 'x' }], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    return { vistas, nomes, rodarTeste };
  };
  const desligada = captura();
  await rodarSofiaDoChatwoot(pedido(), { rodarTeste: desligada.rodarTeste, precoDepoisDaDor: 'desligado' });
  assert.equal('travaDaResposta' in desligada.vistas[0], false, 'desligada: sem gancho');
  assert.equal(desligada.nomes[0].includes('conferir_valor_da_consulta'), false, 'desligada: sem a ferramenta de sistema');
  const ligada = captura();
  const r = await rodarSofiaDoChatwoot(pedido(), { rodarTeste: ligada.rodarTeste, precoDepoisDaDor: 'ligado' });
  assert.equal(typeof ligada.vistas[0].travaDaResposta, 'function', 'ligada: o laço recebe o gancho');
  assert.equal(ligada.nomes[0].includes('conferir_valor_da_consulta'), true, 'ligada: a ferramenta de sistema existe');
  assert.equal(r!.acoes.some((a) => a.tool === 'conferir_valor_da_consulta'), false, 'a ferramenta de sistema não aparece como ação da Sofia');
  // o gancho de verdade: a resposta sem valor depois da dor volta ao modelo com a chamada da ferramenta
  const g = ligada.vistas[0].travaDaResposta as (p: { texto: string; historico: BaseMessage[]; voltasRestantes: number }) => { acao: string; chamada?: AIMessage };
  const v = g({ texto: 'Só me conta antes: há quanto tempo?', historico: [new HumanMessage('Quanto é a consulta?'), new AIMessage('Só me conta antes: há quanto tempo?')], voltasRestantes: 6 });
  assert.equal(v.acao, 'consultar');
  assert.equal(v.chamada!.tool_calls![0].name, 'conferir_valor_da_consulta');
  const seco = captura();
  await rodarSofiaDoChatwoot(pedido(), { rodarTeste: seco.rodarTeste, precoDepoisDaDor: 'seco', simular: (() => undefined) as never });
  assert.equal(typeof seco.vistas[0].travaDaResposta, 'function', 'só no papel: o gancho existe (só anota)');
  const cont = captura();
  await rodarSofiaDoChatwoot(pedido({ continuacao: 'lembre a consulta' }), { rodarTeste: cont.rodarTeste, precoDepoisDaDor: 'ligado' });
  assert.equal('travaDaResposta' in cont.vistas[0], false, 'a continuação do portão não passa pela trava');
  // cartão com consulta de pé / funil Tratamento: fora
  const marcada = captura();
  await rodarSofiaDoChatwoot({ ...pedido(), lida: lida({ attrs: { data_consulta: '2099-01-10', situacao_consulta: 'Agendado' } }) }, { rodarTeste: marcada.rodarTeste, precoDepoisDaDor: 'ligado' });
  assert.equal('travaDaResposta' in marcada.vistas[0], false, 'consulta de pé no cartão: sem gancho');
  const tratamento = captura();
  await rodarSofiaDoChatwoot({ ...pedido(), lida: lida({ attrs: { funil: 'Tratamento' } }) }, { rodarTeste: tratamento.rodarTeste, precoDepoisDaDor: 'ligado' });
  assert.equal('travaDaResposta' in tratamento.vistas[0], false, 'funil Tratamento: sem gancho');
}));

test('valor depois da dor, DEPOIS do guardrail (CRM): reescrita de tom que levou o valor → a frase volta; FALLBACK_PRECO («deixa eu confirmar o valor») → NÃO antepõe o valor', () => semConduta(async () => {
  const falas = [
    { role: 'user' as const, content: 'Oi, bom dia' },
    { role: 'assistant' as const, content: 'Bom dia! Como posso te ajudar?' },
    { role: 'user' as const, content: 'Olá, tenho hérnia de disco na lombar, dói muito para andar' },
    { role: 'assistant' as const, content: 'Sinto muito! Há quanto tempo você sente isso?' },
    { role: 'user' as const, content: 'Quanto é a consulta?' },
  ];
  const pedido = { unit: unidade(), falas, conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat };
  // o «laço» de mentira faz a trava AGIR (a resposta sem valor volta ao modelo) e termina com o texto `reply`
  const rodarComResposta = async (reply: string) => {
    const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, any>) => {
      const v = opts.travaDaResposta({ texto: 'Só me conta antes: há quanto tempo?', historico: [new HumanMessage('Quanto é a consulta?'), new AIMessage('Só me conta antes: há quanto tempo?')], voltasRestantes: 6 });
      assert.equal(v.acao, 'consultar', 'a trava agiu');
      return { ok: true as const, reply, actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    return (await rodarSofiaDoChatwoot(pedido, { rodarTeste, precoDepoisDaDor: 'ligado' }))!.resposta;
  };
  // tom (só→only): o guardrail reescreve sem tirar de segurança; o texto não tem o valor → a frase das fontes vem na frente
  const comTom = await rodarComResposta('Entendi, only me conta há quanto tempo você sente isso?');
  assert.match(comTom, /^A consulta com o nosso especialista é R\$ 350 no dia, ou R\$ 250/);
  assert.match(comTom, /só me conta/);
  // valor fora do catálogo: o guardrail troca TUDO por FALLBACK_PRECO; antepor o valor a ele se contradiria
  const fora = await rodarComResposta('A consulta é R$ 350 no dia, ou R$ 250 antes no Pix. O tratamento custa R$ 999. Qual horário fica melhor?');
  // Parauapebas está na regra do «não prometer retorno»: a frase de preço segurado é a da regra (a de antes é a das unidades de fora)
  assert.equal(fora, fraseDaUnidade('doutor-hernia-parauapebas', 'fallback-preco').trim());
}));

test('trava do horário com a conduta LIGADA (produção): o gancho do laço é a composição — a trava do horário só por chave e unidade, a da promessa sempre; a continuação do «um cérebro» não leva nenhuma', async () => {
  const pedido = (extra: { unit?: Unit; continuacao?: string } = {}) => ({ unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat, ...extra });
  const captura = () => {
    const vistas: Array<Record<string, unknown>> = [];
    const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, unknown>) => {
      vistas.push(opts);
      return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    return { vistas, rodarTeste };
  };
  for (const travaHorario of [undefined, 'desligado', 'seco', 'ligado'] as const) {
    const c = captura();
    await rodarSofiaDoChatwoot(pedido(), { rodarTeste: c.rodarTeste, ...(travaHorario ? { travaHorario } : {}) });
    assert.equal(typeof c.vistas[0].travaDaResposta, 'function', `${travaHorario ?? 'sem chave'}: a promessa da equipe está sempre no gancho`);
    // sem horário a tratar nem equipe citada, a resposta passa como veio
    const g = c.vistas[0].travaDaResposta as (p: { texto: string; historico: BaseMessage[]; voltasRestantes: number }) => { acao: string; texto?: string };
    assert.deepEqual(g({ texto: 'Oi! Me conta o que você sente?', historico: [new HumanMessage('oi'), new AIMessage('Oi!')], voltasRestantes: 5 }), { acao: 'seguir', texto: 'Oi! Me conta o que você sente?' });
  }
  const cont = captura();
  await rodarSofiaDoChatwoot(pedido({ continuacao: 'lembre a consulta' }), { rodarTeste: cont.rodarTeste, travaHorario: 'ligado' });
  assert.equal('travaDaResposta' in cont.vistas[0], false, 'a continuação do portão não passa por trava nenhuma');
  const fora = captura();
  await rodarSofiaDoChatwoot(pedido({ unit: unidade({ spineEnabled: false }) }), { rodarTeste: fora.rodarTeste, travaHorario: 'ligado' });
  const gf = fora.vistas[0].travaDaResposta as (p: { texto: string; historico: BaseMessage[]; voltasRestantes: number }) => { acao: string };
  assert.equal(gf({ texto: 'Tenho quinta, 10/12, às 8h ou às 15h.', historico: [new HumanMessage('oi'), new AIMessage('x')], voltasRestantes: 5 }).acao, 'seguir', 'sem agenda conectada a trava do horário não age (a da promessa segue)');
});

test('IA barata na frente no CRM: DESLIGADA a opção nem chega ao laço; ligada em Parauapebas chega (e o passo vai ao rastro); a continuação do «um cérebro», o modo seco e outra unidade nunca recebem', async () => {
  const pedido = (extra: { unit?: Unit; continuacao?: string } = {}) => ({ unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat, ...extra });
  const captura = () => {
    const vistas: Array<Record<string, unknown>> = [];
    const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, unknown>) => {
      vistas.push(opts);
      return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    return { vistas, rodarTeste };
  };
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  try {
    delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    const desligada = captura();
    await rodarSofiaDoChatwoot(pedido(), { rodarTeste: desligada.rodarTeste });
    assert.equal('registrarDaFrente' in desligada.vistas[0], false, 'chave desligada: o laço é o de sempre');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '*';
    const ligada = captura();
    await rodarSofiaDoChatwoot(pedido(), { rodarTeste: ligada.rodarTeste });
    assert.equal(typeof ligada.vistas[0].registrarDaFrente, 'function', 'ligada em Parauapebas: o laço recebe o registro dos passos');
    const cont = captura();
    await rodarSofiaDoChatwoot(pedido({ continuacao: 'lembre a consulta' }), { rodarTeste: cont.rodarTeste });
    assert.equal('registrarDaFrente' in cont.vistas[0], false, 'a continuação do portão não usa a frente');
    const seco = captura();
    await rodarSofiaDoChatwoot({ ...pedido(), modo: 'seco' as const }, { rodarTeste: seco.rodarTeste });
    assert.equal('registrarDaFrente' in seco.vistas[0], false, 'modo de observação (seco): a frente não roda — pagaria a Haiku por resposta que ninguém lê');
    const outra = captura();
    await rodarSofiaDoChatwoot(pedido({ unit: unidade({ slug: 'doutor-hernia-araguaina' }) }), { rodarTeste: outra.rodarTeste });
    assert.equal('registrarDaFrente' in outra.vistas[0], false, 'Araguaína segue só no Kommo, mesmo com «*»');
    // o registro nunca derruba a rodada
    await assert.doesNotReject((ligada.vistas[0].registrarDaFrente as (p: unknown) => Promise<unknown>)({ kind: 'THINKING', title: '🪶 IA da frente (claude-haiku-5-5) respondeu', payload: { respondeu: true, ferramentas: [] }, latencyMs: 5 }));
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
});

/** a bateria da fiação da trava do horário: roda com a conduta DESLIGADA (o laço de antes) e LIGADA (produção: a trava do horário composta com a da promessa da equipe) */
async function bateriaDaFiacaoDaTravaDoHorario(condutaLigada: boolean) {
  const AGORA = new Date('2026-12-09T13:00:00Z'); // 10:00 em Belém
  const OFERTA = 'Tenho quinta-feira, 10/12, às 8h ou às 15h. Qual fica melhor?';
  const CONFIRMA = 'Pode ser quinta 10/12 às 8h? Me confirma seu nome completo.';
  let gancho: ((p: { texto: string; historico: BaseMessage[]; voltasRestantes: number }) => { acao: string; texto?: string }) | undefined;
  const rodarTeste = (async (_u: Unit, _f: unknown, opts: any) => {
    gancho = opts.travaDaResposta;
    return { ok: true as const, reply: 'Oi', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  }) as never;
  const pedido = (extra: { falas?: Array<{ role: 'user' | 'assistant'; content: string }>; ultimaSaida?: { deSofia: boolean; texto: string; emMs: number } } = {}) => ({
    unit: unidade(),
    caixa: 2,
    falas: extra.falas ?? [{ role: 'user' as const, content: 'quero marcar' }, { role: 'assistant' as const, content: OFERTA }, { role: 'user' as const, content: 'pode ser 8h' }],
    conversa: CONVERSA,
    modo: 'ligado' as const,
    lida: lida(),
    chat: chatFalso().chat,
    ...(extra.ultimaSaida ? { ultimaSaida: extra.ultimaSaida } : {}),
  });
  const decide = (texto: string) => gancho!({ texto, historico: [new HumanMessage('pode ser 8h'), new AIMessage(texto)], voltasRestantes: 5 });
  const saida = { deSofia: true, texto: OFERTA, emMs: AGORA.getTime() - 20 * 60_000 };

  // com a última saída DA SOFIA, há 20 min, e o relógio da rodada: a confirmação passa
  await rodarSofiaDoChatwoot(pedido({ ultimaSaida: saida }), { rodarTeste, travaHorario: 'ligado', agora: () => AGORA });
  assert.deepEqual(decide(CONFIRMA), { acao: 'seguir', texto: CONFIRMA });
  // sem a última saída (a fiação não a entregou): reconsulta
  await rodarSofiaDoChatwoot(pedido(), { rodarTeste, travaHorario: 'ligado', agora: () => AGORA });
  assert.equal(decide(CONFIRMA).acao, 'consultar');
  // o relógio das deps vale sobre o do pedido; o do pedido vale quando as deps não trazem o seu; dias depois a oferta já não está no prazo
  const DEPOIS = () => new Date(AGORA.getTime() + 10 * 86_400_000);
  await rodarSofiaDoChatwoot({ ...pedido({ ultimaSaida: saida }), agora: DEPOIS }, { rodarTeste, travaHorario: 'ligado', agora: () => AGORA });
  assert.deepEqual(decide(CONFIRMA), { acao: 'seguir', texto: CONFIRMA }, 'o relógio das deps vence');
  await rodarSofiaDoChatwoot({ ...pedido({ ultimaSaida: saida }), agora: DEPOIS }, { rodarTeste, travaHorario: 'ligado' });
  assert.equal(decide(CONFIRMA).acao, 'consultar', 'o relógio do pedido, 10 dias depois: fora do prazo');
  await rodarSofiaDoChatwoot({ ...pedido({ ultimaSaida: saida }), agora: () => AGORA }, { rodarTeste, travaHorario: 'ligado' });
  assert.deepEqual(decide(CONFIRMA), { acao: 'seguir', texto: CONFIRMA }, 'o relógio do pedido, dentro do prazo');
  // «só no papel»: a linha vai para o `simular` das deps (a fiação do registro) e a resposta sai como veio
  const linhas: Array<{ automacao: string; alvo: string }> = [];
  await rodarSofiaDoChatwoot(pedido(), { rodarTeste, travaHorario: 'seco', agora: () => AGORA, simular: ((_u: unknown, automacao: string, l: { alvo: string }) => void linhas.push({ automacao, alvo: l.alvo })) as never });
  assert.deepEqual(decide(CONFIRMA), { acao: 'seguir', texto: CONFIRMA });
  assert.deepEqual(linhas, [{ automacao: 'chatwoot-trava-horario', alvo: 'sem-consulta@2026-12-09T10:00' }]);
  // o paciente agradeceu/encerrou: as falas chegam à trava e ela nem entra
  gancho = undefined;
  await rodarSofiaDoChatwoot(pedido({ falas: [{ role: 'user' as const, content: 'quero marcar' }, { role: 'assistant' as const, content: 'Sua consulta está marcada para amanhã às 9h.' }, { role: 'user' as const, content: 'Obrigado!' }] }), { rodarTeste, travaHorario: 'ligado', agora: () => AGORA });
  // com a conduta ligada o gancho existe sempre (a trava da promessa), mas sem a do horário ele só deixa passar a resposta que não cita a equipe
  if (condutaLigada) assert.deepEqual(gancho!({ texto: CONFIRMA, historico: [new HumanMessage('Obrigado!'), new AIMessage(CONFIRMA)], voltasRestantes: 5 }), { acao: 'seguir', texto: CONFIRMA });
  else assert.equal(gancho, undefined);
}

test('trava do horário: a fiação entrega as falas, a última saída da clínica e o relógio à trava (conduta DESLIGADA: o laço de antes)', () => semConduta(() => bateriaDaFiacaoDaTravaDoHorario(false)));
test('trava do horário: a MESMA bateria com a conduta LIGADA (produção): a trava do horário composta com a da promessa decide como antes', () => bateriaDaFiacaoDaTravaDoHorario(true));

test('baixa do sinal de conversa do Chatwoot: pago = etiqueta «pagou-antecipado» + nota; vencido = só a nota; nunca mexe em atributo', async () => {
  const feito: string[] = [];
  const deps = { etiqueta: async (c: number, e: string) => void feito.push(`etiqueta ${c} ${e}`), nota: async (c: number, t: string) => void feito.push(`nota ${c} ${t}`) };
  await baixarNoChatwoot(deps, 77, 'pago', true);
  await baixarNoChatwoot(deps, 78, 'venceu', false);
  assert.deepEqual(feito, [`etiqueta 77 ${ETIQUETA_PAGOU}`, 'nota 77 pago', 'nota 78 venceu']);
});

test('com as ferramentas REAIS montadas (sem Kommo): o conjunto, o sinal só em unidade com sinal, o esquema sem leadId; o seco simula por cima do esquema real', async () => {
  const montarReal = (u: Unit) =>
    montarFerramentas({
      unit: u,
      modo: 'seco',
      conversa: CONVERSA,
      telefone: '+5594999990000',
      chat: chatFalso().chat,
      recorder: new RastroEmMemoria('cw-r', u.id),
      estado: { etapa: '', agendou: null, passouParaEquipe: false },
      onCall: () => undefined,
      // o construtor REAL das ferramentas de agenda; só a grade da franquia é trocada
      deps: { construirAgenda: construirAgendaReal, contaDividida: async () => null, grade: async () => ({ erro: null, slots: [{ time: '09:00', status: 'livre' }] }), consulta: async () => null },
    });
  const com = montarReal(unidade());
  assert.deepEqual(
    com.map((t) => t.name).sort(),
    ['agendar_consulta', 'aplicar_tag', 'buscar_paciente', 'cadastrar_paciente', 'cancelar_consulta', 'consultar_horarios', 'gerar_sinal_pix', 'mover_etapa', 'pausar_ia', 'registrar_dados_do_paciente', 'registrar_nome_do_paciente', 'registrar_qualificacao', 'remarcar_consulta'],
  );
  assert.ok(!montarReal(unidade({ sinalPixCentavos: null })).some((t) => t.name === 'gerar_sinal_pix'));
  for (const t of com) assert.ok(!('leadId' in ((t.schema as unknown as { shape?: Record<string, unknown> }).shape ?? {})), `${t.name} mostra leadId ao modelo`);
  // o esquema REAL do agendar vale também no seco
  const agendar = com.find((t) => t.name === 'agendar_consulta') as unknown as { invoke: (a: unknown) => Promise<string> };
  assert.match(await agendar.invoke({ idClient: 1, data: '2026-11-17', hora: '09:00', diaConfirmado: true, formaPagamento: 'na_clinica' }), /^Consulta marcada para/);
  await assert.rejects(() => agendar.invoke({ idClient: 1, data: '17/11', hora: '9h' }));
});

test('cartão ativo no Kommo: casa pelo telefone, ignora ganho/perdido, olha TODOS os cartões numa leitura só e não cai se um foi apagado', async () => {
  const { cartaoNoKommoDaUnidade } = await import('./chatwoot-cartao-kommo.js');
  const lidos: number[][] = [];
  const kommo = (contatos: Array<{ id: number; telefones: string[]; leadIds: number[] }>, leads: Array<{ id: number; status_id: number }>) =>
    ({
      buscarContatosPorTelefone: async () => contatos,
      listLeadsPorIds: async (ids: number[]) => {
        lidos.push(ids);
        return leads.filter((l) => ids.includes(l.id));
      },
    }) as never;
  const U = unidade() as never;
  const muitos = Array.from({ length: 12 }, (_, i) => 100 + i);
  // o ativo é o 12º: com a leitura em lote ele aparece
  const a = cartaoNoKommoDaUnidade(U, kommo([{ id: 1, telefones: ['+55 94 99999-0000'], leadIds: muitos }], muitos.map((id) => ({ id, status_id: id === 111 ? 77 : 142 }))));
  assert.deepEqual(await a('+5594999990000'), { leadId: 111 });
  assert.deepEqual(lidos[0], muitos);
  // só ganhos/perdidos, ou cartão apagado (não volta na leitura): nenhum
  const b = cartaoNoKommoDaUnidade(U, kommo([{ id: 1, telefones: ['94999990000'], leadIds: [1, 2, 3] }], [{ id: 1, status_id: 143 }, { id: 2, status_id: 142 }]));
  assert.equal(await b('+5594999990000'), null);
  // contato de OUTRO telefone não vale; telefone curto não consulta nada
  const c = cartaoNoKommoDaUnidade(U, kommo([{ id: 1, telefones: ['94911112222'], leadIds: [5] }], [{ id: 5, status_id: 77 }]));
  assert.equal(await c('+5594999990000'), null);
  assert.equal(await c('123'), null);
  // Kommo fora do ar lança (quem chama não responde)
  const d = cartaoNoKommoDaUnidade(U, { buscarContatosPorTelefone: async () => { throw new Error('403'); }, listLeadsPorIds: async () => [] } as never);
  await assert.rejects(() => d('+5594999990000'), /403/);
});

// ── a passagem AVISA quem está com a conversa (a conversa já nasce aberta: o Chatwoot não notifica a caixa na passagem) ──

function chatDaPassagem(o: { destino?: { id: number; nome: string } | null; etiquetasAntes?: string[]; semDestino?: boolean } = {}) {
  const base = chatFalso();
  const consultas: number[] = [];
  const chat: PortaDoChatwoot = {
    ...base.chat,
    conversa: async (id) => ({ id, nome: 'X', telefone: '+5594999990000', attrs: {}, etiquetas: o.etiquetasAntes ?? [], grupo: false, interno: false }),
    ...(o.semDestino ? {} : { destinoDaPassagem: async (id: number) => (consultas.push(id), o.destino === undefined ? { id: 9, nome: 'Lorena Souza' } : o.destino) }),
  };
  return { chat, consultas, notas: base.notas, etiquetas: base.etiquetas };
}

test('passagem: nota privada com @menção ao responsável do rodízio, no formato do painel de Tarefas', async () => {
  const c = chatDaPassagem({ destino: { id: 9, nome: 'Lorena Souza' } });
  await passarParaEquipeNoChatwoot(c.chat, { conversa: CONVERSA, etapa: 'Sofia qualifica', motivo: 'quer falar com a Dra.' });
  assert.deepEqual(c.notas, ['🔔 [@Lorena](mention://user/9/Lorena) 🙋 A Sofia passou esta conversa para você: quer falar com a Dra.']);
  assert.deepEqual(c.etiquetas, [['esperando-humano']]);
});

test('passagem: sem destino (ninguém com a conversa e sem gerente) ou porta que não sabe → a nota de sempre, sem menção', async () => {
  for (const o of [{ destino: null }, { semDestino: true }]) {
    const c = chatDaPassagem(o);
    await passarParaEquipeNoChatwoot(c.chat, { conversa: CONVERSA, etapa: 'Sofia qualifica', motivo: 'dúvida' });
    assert.deepEqual(c.notas, ['🙋 Sofia passou esta conversa para a equipe: dúvida']);
  }
});

test('passagem: já passada antes (etiqueta esperando-humano no lugar) NÃO chama a pessoa de novo', async () => {
  const c = chatDaPassagem({ etiquetasAntes: ['esperando-humano'] });
  await passarParaEquipeNoChatwoot(c.chat, { conversa: CONVERSA, etapa: 'Sofia qualifica', motivo: 'dúvida' });
  assert.equal(c.consultas.length, 0);
  assert.ok(!c.notas[0]!.includes('mention://'));
});

test('passagem: falhar ao achar quem avisar não derruba a passagem', async () => {
  const base = chatFalso();
  const chat: PortaDoChatwoot = { ...base.chat, destinoDaPassagem: async () => { throw new Error('Chatwoot 500'); } };
  await passarParaEquipeNoChatwoot(chat, { conversa: CONVERSA, etapa: 'Sofia qualifica', motivo: 'dúvida' });
  assert.deepEqual(base.notas, ['🙋 Sofia passou esta conversa para a equipe: dúvida']);
  assert.deepEqual(base.etiquetas, [['esperando-humano']]);
});

test('destino da passagem (Chatwoot de verdade): o responsável do rodízio; sem dono, a gerente da caixa (Parauapebas: Cleia, user 4); o usuário da integração nunca', async () => {
  const { portaDoChatwoot } = await import('./chatwoot-porta.js');
  const { criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
  const conversa = (assignee: unknown) => ({ id: 77, inbox_id: 3, status: 'open', meta: { assignee }, labels: [] });
  const porta = (c: unknown) => portaDoChatwoot(criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'tk' }, {
    fetch: (async (url: string) => {
      const u = new URL(url);
      const j = u.pathname.endsWith('/agents') ? [{ id: 3, name: 'Outra' }, { id: 4, name: 'Cleia Santos' }] : c;
      return { ok: true, status: 200, text: async () => JSON.stringify(j) } as Response;
    }) as unknown as typeof fetch,
  }));
  assert.deepEqual(await porta(conversa({ id: 9, name: 'Lorena Souza' })).destinoDaPassagem!(77), { id: 9, nome: 'Lorena Souza' });
  assert.deepEqual(await porta(conversa(null)).destinoDaPassagem!(77), { id: 4, nome: 'Cleia Santos' });
  assert.deepEqual(await porta(conversa({ id: 2, name: 'Conector Claude' })).destinoDaPassagem!(77), { id: 4, nome: 'Cleia Santos' });
  assert.equal(await porta({ ...conversa(null), inbox_id: 999 }).destinoDaPassagem!(77), null);
});

test('a rodada entrega ao compositor do prompt a lista de ferramentas do canal (o prompt não manda chamar o título do cartão, que o CRM não tem)', async () => {
  let recebida: unknown;
  const rodarTeste = async (_u: Unit, _f: unknown, opts: any) => {
    recebida = opts.ferramentasDoCanal;
    // as ferramentas que a rodada monta de verdade estão todas dentro da lista
    const tools = opts.ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[];
    // a ferramenta da conferência da equipe é do SISTEMA (a trava a chama; o prompt não a cita): fica fora da lista do canal de propósito
    for (const t of tools) assert.ok(FERRAMENTAS_DO_CHATWOOT.has(t.name) || t.name === 'conferir_promessa_de_equipe', `${t.name} montada mas fora da lista do canal`);
    return { ok: true as const, reply: 'Oi!', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  };
  await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'Luiz' }], conversa: CONVERSA, modo: 'ligado', lida: lida({ attrs: {} }), chat: chatFalso().chat }, { rodarTeste: rodarTeste as never, ferramentas: ferramentasFalsas() });
  assert.equal(recebida, FERRAMENTAS_DO_CHATWOOT);
  assert.equal(FERRAMENTAS_DO_CHATWOOT.has('atualizar_titulo_lead'), false);
});

// ── nome no contato (chatwoot-nome-do-paciente.ts) ─────────────────────────────────────────────────

function chatComContato(nomeNoChatwoot: string) {
  const base = chatFalso();
  const gravados: Array<{ contato: number; nome: string }> = [];
  let nomeAgora = nomeNoChatwoot;
  const chat: PortaDoChatwoot = {
    ...base.chat,
    salvarNomeDoContato: async (contato, nome, provisorio) => {
      if (!provisorio(nomeAgora)) return 'ja-tem-nome';
      gravados.push({ contato, nome });
      nomeAgora = nome;
      return 'gravado';
    },
  };
  return { chat, gravados, notas: base.notas, mudaPara: (n: string) => (nomeAgora = n) };
}

const FALAS_COM_NOME: Array<{ role: 'user' | 'assistant'; content: string }> = [{ role: 'assistant', content: 'Como posso te chamar?' }, { role: 'user', content: 'Me chamo Carlos Souza' }];

async function rodarComNome(estado: 'desligado' | 'seco' | 'ligado', o: { conversa?: number; caixaDoPedido?: number; nome?: string; modo?: ModoDaSofia; falas?: typeof FALAS_COM_NOME; simular?: (...a: any[]) => void } = {}) {
  const c = chatComContato(o.nome ?? '.');
  const simulacoes: Array<Record<string, unknown>> = [];
  const r = await rodarSofiaDoChatwoot(
    { unit: unidade(), caixa: o.caixaDoPedido ?? 2, falas: o.falas ?? FALAS_COM_NOME, conversa: o.conversa ?? CONVERSA, modo: o.modo ?? 'ligado', lida: lida({ nome: o.nome ?? '.', contatoId: 41, attrs: { etapa: 'Sofia qualifica' } }), chat: c.chat },
    { ...depsDaRodada([], 'Prazer, Carlos!', ferramentasFalsas()), nomeNoContato: estado, nomeNaCaixa: (c: number) => c !== 987654, simular: ((_u: unknown, _id: string, s: Record<string, unknown>) => simulacoes.push(s)) as never },
  );
  return { r, c, simulacoes };
}

test('nome no contato: LIGADO grava no contato com a nota; contato «.» vira o nome que o paciente disse', async () => {
  const { r, c } = await rodarComNome('ligado', { conversa: 9101 });
  assert.deepEqual(c.gravados, [{ contato: 41, nome: 'Carlos Souza' }]);
  assert.deepEqual(c.notas, ['👤 Nome salvo: Carlos Souza (o paciente disse)']);
  assert.deepEqual(r!.acoes, [], 'não vira ação da Sofia: a nota do nome é à parte e o resto do fluxo não muda');
  assert.equal(r!.resposta, 'Prazer, Carlos!');
});

test('nome no contato: DESLIGADA (o padrão) não faz nada; SECO só anota o que gravaria; modo de observação também não grava', async () => {
  const d = await rodarComNome('desligado');
  assert.deepEqual([d.c.gravados, d.c.notas, d.simulacoes], [[], [], []]);
  const s = await rodarComNome('seco', { conversa: 9102 });
  assert.deepEqual([s.c.gravados, s.c.notas], [[], []]);
  assert.equal(s.simulacoes.length, 1);
  assert.equal(s.simulacoes[0]!.acao, 'gravaria');
  assert.equal(s.simulacoes[0]!.alvo, 'contato.nome');
  const o = await rodarComNome('ligado', { modo: 'seco', conversa: 9103 });
  assert.deepEqual([o.c.gravados, o.c.notas], [[], []]);
});

test('nome no contato: nome da equipe nunca é sobrescrito; o contato relido na hora de gravar também vale; paciente que nega não grava', async () => {
  const eq = await rodarComNome('ligado', { nome: 'Ana (recepção)', conversa: 9104 });
  assert.deepEqual([eq.c.gravados, eq.c.notas], [[], []]);
  // a equipe digitou o nome ENTRE a leitura da conversa e a gravação
  const c = chatComContato('.');
  c.mudaPara('Nome da equipe');
  await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: FALAS_COM_NOME, conversa: CONVERSA, modo: 'ligado', lida: lida({ nome: '.', contatoId: 41, attrs: { etapa: 'Sofia qualifica' } }), chat: c.chat },
    { ...depsDaRodada([], 'Oi!', ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true },
  );
  assert.deepEqual([c.gravados, c.notas], [[], []]);
  const n = await rodarComNome('ligado', { conversa: 9105, falas: [{ role: 'user', content: 'Me chamo Carlos' }, { role: 'user', content: 'não sou eu, é minha mãe' }] });
  assert.deepEqual([n.c.gravados, n.c.notas], [[], []]);
});

test('nome no contato: se o Evolution trocar o nome salvo por «.» de novo, a rodada seguinte regrava; erro do Chatwoot não derruba a resposta', async () => {
  const c = chatComContato('.');
  const pedido = () => ({ unit: unidade(), falas: FALAS_COM_NOME, caixa: 2, conversa: 9106, modo: 'ligado' as const, lida: lida({ nome: '.', contatoId: 41, attrs: { etapa: 'Sofia qualifica' } }), chat: c.chat });
  await rodarSofiaDoChatwoot(pedido(), { ...depsDaRodada([], 'Oi!', ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true });
  c.mudaPara('.');
  await rodarSofiaDoChatwoot(pedido(), { ...depsDaRodada([], 'Oi!', ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true });
  assert.equal(c.gravados.length, 2);
  assert.equal(c.notas.length, 1, 'a nota sai UMA vez por conversa e nome');
  // a terceira vez: algo de fora segue trocando o nome → a rede PARA (no máximo 2 gravações por conversa e nome)
  c.mudaPara('.');
  await rodarSofiaDoChatwoot(pedido(), { ...depsDaRodada([], 'Oi!', ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true });
  assert.equal(c.gravados.length, 2);
  assert.equal(c.notas.length, 1);
  const quebrada: PortaDoChatwoot = { ...chatFalso().chat, salvarNomeDoContato: async () => { throw new Error('chatwoot fora'); } };
  const r = await rodarSofiaDoChatwoot({ ...pedido(), conversa: 9107, chat: quebrada }, { ...depsDaRodada([], 'Oi!', ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true });
  assert.equal(r!.resposta, 'Oi!');
});

test('nome no contato: a ferramenta NÃO entra no canal (o prompt segue sem citar nada novo)', () => {
  assert.equal(FERRAMENTAS_DO_CHATWOOT.has('salvar_nome'), false);
});

test('nome no contato: respeita a lista de automações da caixa (caixa desconhecida/sem a chave: não grava); sem caixa no pedido (só o teste) segue', async () => {
  const fora = await rodarComNome('ligado', { conversa: 9108, caixaDoPedido: 987654 });
  assert.deepEqual([fora.c.gravados, fora.c.notas], [[], []]);
});

test('nome no contato (nome fora da lista): grava só se a resposta da Sofia no mesmo turno o tratou pelo nome; sem isso, não', async () => {
  const falas = [{ role: 'assistant' as const, content: 'Como posso te chamar?' }, { role: 'user' as const, content: 'Me chamo Belarmino Quintela' }];
  const rodar = async (resposta: string, conversa: number) => {
    const c = chatComContato('.');
    await rodarSofiaDoChatwoot(
      { caixa: 2, unit: unidade(), falas, conversa, modo: 'ligado', lida: lida({ nome: '.', contatoId: 41, attrs: { etapa: 'Sofia qualifica' } }), chat: c.chat },
      { ...depsDaRodada([], resposta, ferramentasFalsas()), nomeNoContato: 'ligado', nomeNaCaixa: () => true },
    );
    return c;
  };
  const com = await rodar('Prazer, Belarmino! Em que posso ajudar?', 9201);
  assert.deepEqual(com.gravados, [{ contato: 41, nome: 'Belarmino Quintela' }]);
  assert.deepEqual(com.notas, ['👤 Nome salvo: Belarmino Quintela (o paciente disse)']);
  const sem = await rodar('Claro! Em que posso ajudar?', 9202);
  assert.deepEqual([sem.gravados, sem.notas], [[], []]);
});

test('rastro do turno no banco: a frente respondeu → o trace leva o passo da frente e o id vai às chamadas ao modelo; quem pede a frente NÃO muda', async () => {
  const pedido = { unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat };
  const gravado: { abertos: string[]; passos: Array<{ title: string; payload: unknown }>; fechos: Array<Record<string, unknown>> } = { abertos: [], passos: [], fechos: [] };
  const abrirRastro = async (a: { traceId: string }) => {
    gravado.abertos.push(a.traceId);
    return {
      traceId: a.traceId,
      passo: (p: { title: string; payload: unknown }) => void gravado.passos.push(p),
      meta: () => undefined,
      fechar: async (f: Record<string, unknown>) => void gravado.fechos.push(f),
    };
  };
  const vistas: Array<Record<string, unknown>> = [];
  const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, any>) => {
    vistas.push(opts);
    await opts.registrarDaFrente?.({ kind: 'THINKING', title: '🪶 IA da frente (claude-haiku-5-5) respondeu', payload: { respondeu: true, modelo: 'claude-haiku-5-5', ferramentas: [] }, latencyMs: 5 });
    return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  }) as never;
  const antes = process.env.IA_BARATA_NA_FRENTE_SLUGS;
  try {
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '*';
    const r = await rodarSofiaDoChatwoot(pedido, { rodarTeste, abrirRastro: abrirRastro as never });
    assert.ok(r, 'a Sofia respondeu como sempre');
    assert.equal(gravado.abertos.length, 1);
    assert.equal(vistas[0].traceIdDoRastro, gravado.abertos[0], 'as chamadas ao modelo gravam llm_calls.trace_id com o id do rastro');
    assert.equal(gravado.passos.length, 1);
    assert.match(gravado.passos[0].title, /IA da frente/);
    assert.equal(gravado.fechos.length, 1);
    assert.equal((gravado.fechos[0].resultado as { resposta: string }).resposta, r!.resposta);
    // sem o rastro (testes, chave de emergência): o laço não recebe `traceId` e nada muda
    const sem = [] as Array<Record<string, unknown>>;
    const rodarSem = (async (_u: Unit, _f: unknown, opts: Record<string, unknown>) => {
      sem.push(opts);
      return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
    }) as never;
    const r2 = await rodarSofiaDoChatwoot(pedido, { rodarTeste: rodarSem });
    assert.equal('traceIdDoRastro' in sem[0], false);
    assert.equal(r2?.resposta, r?.resposta, 'a resposta é a mesma com e sem o rastro');
  } finally {
    if (antes === undefined) delete process.env.IA_BARATA_NA_FRENTE_SLUGS;
    else process.env.IA_BARATA_NA_FRENTE_SLUGS = antes;
  }
});

test('rastro do turno no banco: abrir ou fechar que LANÇAM não derrubam a resposta; erro do modelo fecha o rastro e segue lançando como antes', async () => {
  const pedido = { unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat };
  const ok = (async () => ({ ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;
  const r1 = await rodarSofiaDoChatwoot(pedido, { rodarTeste: ok, abrirRastro: (async () => { throw new Error('banco fora'); }) as never });
  assert.ok(r1?.resposta, 'abrir lançou: a resposta sai igual');
  const r2 = await rodarSofiaDoChatwoot(pedido, { rodarTeste: ok, abrirRastro: (async () => ({ traceId: 'x', passo: () => undefined, meta: () => undefined, fechar: async () => { throw new Error('banco fora'); } })) as never });
  assert.ok(r2?.resposta, 'fechar lançou: a resposta sai igual');
  const fechos: Array<Record<string, unknown>> = [];
  const quebra = (async () => { throw new Error('modelo caiu'); }) as never;
  await assert.rejects(
    rodarSofiaDoChatwoot(pedido, { rodarTeste: quebra, abrirRastro: (async () => ({ traceId: 'x', passo: () => undefined, meta: () => undefined, fechar: async (f: Record<string, unknown>) => void fechos.push(f) })) as never }),
    /modelo caiu/,
  );
  assert.equal(fechos.length, 1, 'o rastro foi fechado com o erro');
  assert.ok(fechos[0].erro);
});

test('rastro do turno no banco: um fechamento que PENDURA não atrasa a resposta ao paciente', async () => {
  const pedido = { unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat };
  const ok = (async () => ({ ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;
  const penduraFecho = (async () => ({ traceId: 'x', passo: () => undefined, meta: () => undefined, fechar: () => new Promise(() => undefined) })) as never;
  const r = await Promise.race([rodarSofiaDoChatwoot(pedido, { rodarTeste: ok, abrirRastro: penduraFecho }), new Promise<'preso'>((res) => setTimeout(() => res('preso'), 3000))]);
  assert.notEqual(r, 'preso', 'a resposta não espera o banco fechar o rastro');
});

test('rastro do turno no banco: a continuação do portão «um cérebro» (rascunho, modo seco) NÃO abre rastro', async () => {
  const pedido = { unit: unidade(), falas: [{ role: 'user' as const, content: 'quero marcar' }], conversa: CONVERSA, modo: 'seco' as const, lida: lida(), caixa: 2, chat: chatFalso().chat };
  let abertos = 0;
  const vistas: Array<Record<string, unknown>> = [];
  const rodarTeste = (async (_u: Unit, _f: unknown, opts: Record<string, unknown>) => {
    vistas.push(opts);
    return { ok: true as const, reply: 'Oi! Me conta o que você sente?', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  }) as never;
  const abrirRastro = (async () => { abertos++; return { traceId: 'x', passo: () => undefined, meta: () => undefined, fechar: async () => undefined }; }) as never;
  await rodarSofiaDoChatwoot({ ...pedido, continuacao: 'lembre a consulta' }, { rodarTeste, abrirRastro });
  assert.equal(abertos, 0, 'continuação = só rascunho: não é turno respondido nem entra na medida');
  assert.equal('traceIdDoRastro' in vistas[0], false);
  await rodarSofiaDoChatwoot(pedido, { rodarTeste, abrirRastro });
  assert.equal(abertos, 1, 'a rodada normal em modo seco segue com rastro (e o modo vai no passo final)');
});

test('rastro do turno no banco: o id do trace leva a conta e a conversa', async () => {
  const ids: string[] = [];
  const abrirRastro = (async (a: { traceId: string }) => { ids.push(a.traceId); return { traceId: null, passo: () => undefined, meta: () => undefined, fechar: async () => undefined }; }) as never;
  const ok = (async () => ({ ok: true as const, reply: 'Oi!', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } })) as never;
  await rodarSofiaDoChatwoot({ unit: unidade(), falas: [{ role: 'user' as const, content: 'oi' }], conversa: CONVERSA, modo: 'ligado' as const, lida: lida(), caixa: 2, chat: chatFalso().chat }, { rodarTeste: ok, abrirRastro });
  assert.match(ids[0], new RegExp(`^cw-[^-]+-${CONVERSA}-\\d+$`));
});
