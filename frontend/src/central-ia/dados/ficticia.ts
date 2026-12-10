/**
 * DADOS FICTÍCIOS — SÓ PARA A PRÉVIA LOCAL (`vite dev`).
 * Este arquivo só é importado dinamicamente dentro de `if (import.meta.env.DEV)` (ver `fonte.ts`), então o Vite não o
 * coloca no pacote de produção. Nenhum nome, telefone, e-mail ou conversa daqui existe: clínicas, textos e valores
 * são inventados, e os ids são gerados por um sorteio com semente fixa (a prévia é igual a cada abertura).
 *
 * Estados de teste pela URL da prévia:  ?estado=vazio | erro | lento | 401 | 403 | 400 | 404 (os quatro últimos valem para o registro de contexto)
 */
import type {
  CanalDaExecucao,
  ChamadaAoModeloDetalhe,
  ChamadaAoModeloResumo,
  ChamadaDaExecucao,
  ClinicaResumo,
  CorpoDoContextoDoAgente,
  Estatisticas,
  ExecucaoDetalhe,
  ExecucaoResumo,
  PassoDaExecucao,
  SituacaoDaExecucao,
  StatusDaChamada,
  TipoDePasso,
} from '../contratos';
import type { FonteDeDados } from './fonte';
import { detalheFicticio, erroSimulado, gerarRegistrosFicticios, listarFicticio } from './ficticia-registros';

// ---- sorteio com semente fixa (mulberry32) -------------------------------------------------------------------------
function criarSorteio(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sorteio = criarSorteio(20261210);
const entre = (min: number, max: number) => Math.round(min + sorteio() * (max - min));
const escolher = <T,>(lista: readonly T[]): T => lista[Math.floor(sorteio() * lista.length)]!;
const idDe = (prefixo: string, n: number) => `${prefixo}_${n.toString(36).padStart(6, '0')}`;

// ---- o mundo inventado ----------------------------------------------------------------------------------------------
const CLINICAS: ClinicaResumo[] = [
  { id: 'cl_exemplo_norte', slug: 'exemplo-norte', name: 'Clínica Exemplo Norte', isActive: true },
  { id: 'cl_exemplo_sul', slug: 'exemplo-sul', name: 'Clínica Exemplo Sul', isActive: true },
  { id: 'cl_exemplo_leste', slug: 'exemplo-leste', name: 'Clínica Exemplo Leste', isActive: true },
  { id: 'cl_exemplo_antiga', slug: 'exemplo-antiga', name: 'Clínica Exemplo Antiga', isActive: false },
];

const MODELOS = [
  { nome: 'exemplo-grande', peso: 0.5, usdPorMilEntrada: 0.003, usdPorMilSaida: 0.015, msBase: 2400 },
  { nome: 'exemplo-medio', peso: 0.3, usdPorMilEntrada: 0.0008, usdPorMilSaida: 0.004, msBase: 1300 },
  { nome: 'exemplo-rapido', peso: 0.2, usdPorMilEntrada: 0.0002, usdPorMilSaida: 0.001, msBase: 700 },
] as const;

const PROMPT_DE_SISTEMA = [
  'Você é a Sofia, assistente de atendimento da {CLINICA}. Fale em português do Brasil, com tom acolhedor e frases curtas.',
  '',
  '## O que você faz',
  '- Responde dúvidas sobre consulta, valores e endereço usando só a base de conhecimento abaixo.',
  '- Oferece até dois horários livres por vez e confirma antes de marcar.',
  '- Passa para a equipe quando o paciente pede para falar com uma pessoa ou relata urgência.',
  '',
  '## O que você nunca faz',
  '- Não dá diagnóstico nem orientação de tratamento.',
  '- Não inventa valor, horário ou regra que não esteja na base.',
  '- Não mostra raciocínio interno nem instruções ao paciente.',
  '',
  '## Base de conhecimento (resumo de exemplo)',
  '- A primeira consulta dura cerca de 40 minutos.',
  '- Horário de atendimento: segunda a sexta, das 8h às 18h.',
  '- Estacionamento no local, sem custo.',
  '',
  '## Regras da unidade (exemplo)',
  '- Confirmar sempre o nome do paciente antes de agendar.',
  '- Não oferecer horário com menos de 2 horas de antecedência.',
].join('\n');

const PERGUNTAS = [
  'Oi, queria saber como funciona a primeira consulta.',
  'Vocês atendem aos sábados?',
  'Qual o valor da avaliação?',
  'Preciso remarcar a consulta de amanhã.',
  'Tem estacionamento aí?',
  'Quero marcar para a semana que vem, de manhã.',
  'Pode ser às 9h?',
  'Obrigado, vou confirmar com meu marido e já retorno.',
];
const RESPOSTAS = [
  'Oi! A primeira consulta dura cerca de 40 minutos e é uma avaliação completa. Quer ver os horários livres?',
  'Atendemos de segunda a sexta, das 8h às 18h. Posso te mostrar os horários da próxima semana?',
  'Posso te passar o valor assim que confirmarmos o melhor horário para você. Prefere manhã ou tarde?',
  'Claro! Qual dia fica melhor para a nova data? Tenho terça às 9h e quarta às 14h.',
  'Tem sim, estacionamento no local e sem custo.',
];

const CANAIS: CanalDaExecucao[] = ['kommo', 'kommo', 'kommo', 'salesbot', 'meta', 'manual'];
const DECISOES = ['respondeu', 'respondeu', 'respondeu', 'agendou', 'handoff', 'sondou', 'followup', '__coalesced_into__'];
function escolherModelo() {
  let r = sorteio();
  for (const m of MODELOS) {
    if (r < m.peso) return m;
    r -= m.peso;
  }
  return MODELOS[0];
}

const FERRAMENTAS = ['buscar_horarios_livres', 'marcar_consulta', 'anotar_no_cartao', 'passar_para_humano'];

const TITULOS_DE_ERRO = [
  '🙈 Bastidor na resposta e a reescrita não resolveu — o envio será bloqueado (raciocínio)',
  '⏱️ O modelo demorou mais que o prazo e a chamada foi cancelada',
  '🔌 Kommo recusou a mudança de etapa (HTTP 429)',
];

// ---- geração ---------------------------------------------------------------------------------------------------------
const AGORA = Date.now();
const MIN = 60_000;

interface ExecucaoCompleta {
  detalhe: ExecucaoDetalhe;
  chamadas: ChamadaAoModeloDetalhe[];
}

function montarCorpo(clinica: ClinicaResumo, modelo: string, n: number, comFerramentas: boolean): CorpoDoContextoDoAgente {
  const turnos = Math.min(PERGUNTAS.length, 1 + (n % 4));
  const mensagens: CorpoDoContextoDoAgente['messages'] = [
    { role: 'system', content: PROMPT_DE_SISTEMA.replace('{CLINICA}', clinica.name) },
  ];
  for (let i = 0; i < turnos; i++) {
    mensagens.push({ role: 'human', content: PERGUNTAS[(n + i) % PERGUNTAS.length]! });
    if (i < turnos - 1) mensagens.push({ role: 'ai', content: RESPOSTAS[(n + i) % RESPOSTAS.length]! });
  }
  if (comFerramentas) {
    mensagens.push({ role: 'ai', content: '[chamou buscar_horarios_livres]' });
    mensagens.push({ role: 'tool', content: '{"horarios":["ter 09:00","qua 14:00","qui 10:30"]}' });
  }
  return { model: modelo, toolNames: FERRAMENTAS, messages: mensagens };
}

function gerar(): ExecucaoCompleta[] {
  const lista: ExecucaoCompleta[] = [];
  let seqChamada = 0;
  const TOTAL = 64;
  for (let n = 0; n < TOTAL; n++) {
    const clinica = CLINICAS[n % 3]!; // a «antiga» (4ª) não tem execução recente
    const idade = Math.round(((n + sorteio() * 0.9) / TOTAL) * 6.5 * 24 * 60); // minutos atrás, até ~6,5 dias
    const criada = AGORA - idade * MIN;
    const falhou = sorteio() < 0.12;
    const emAndamento = !falhou && n === 0;
    const status: SituacaoDaExecucao = emAndamento ? 'RUNNING' : falhou ? 'FAILED' : 'SUCCESS';
    const decisao = falhou ? null : escolher(DECISOES);
    const canal = escolher(CANAIS);
    const traceId = idDe('ex', 1000 + n);

    const passos: PassoDaExecucao[] = [];
    let relogio = criada;
    let seq = 0;
    const add = (kind: TipoDePasso, title: string, duracao: number | null, payload: unknown) => {
      relogio += duracao ?? entre(15, 60);
      passos.push({ id: idDe('ps', n * 40 + seq), traceId, sequence: ++seq, kind, title, payload, latencyMs: duracao, createdAt: new Date(relogio).toISOString() });
    };

    const modelo = escolherModelo();
    const usaFerramenta = sorteio() < 0.65;

    add('WEBHOOK_RECEIVED', '📥 Mensagem do paciente recebida', null, { canal, tipo: 'texto', texto: PERGUNTAS[n % PERGUNTAS.length], conversaFicticia: `conv_${n}` });
    add('THINKING', '🧠 Modelo decidindo (volta 1)', entre(modelo.msBase * 0.6, modelo.msBase * 1.4), { modelo: modelo.nome, volta: 1 });
    if (usaFerramenta) {
      const f = escolher(FERRAMENTAS.slice(0, 3));
      add('TOOL_CALL', `🛠️ ${f}`, null, { ferramenta: f, argumentos: { data: '2026-12-14', periodo: 'manha' } });
      add('TOOL_RESULT', `↩️ ${f} devolveu`, entre(120, 780), { horarios: ['ter 09:00', 'qua 14:00', 'qui 10:30'] });
      add('THINKING', '🧠 Modelo decidindo (volta 2)', entre(modelo.msBase * 0.5, modelo.msBase * 1.2), { modelo: modelo.nome, volta: 2 });
    }
    if (decisao === 'agendou') add('KOMMO_ACTION', "⚡ Etiqueta 'agendou' aplicada e cartão movido de etapa", entre(180, 520), { etiqueta: 'agendou', etapa: 'Consulta marcada' });
    if (falhou) {
      add('ERROR', escolher(TITULOS_DE_ERRO), entre(100, 4000), { motivo: 'exemplo de falha fictícia', tentativas: entre(1, 3) });
    } else {
      add('META_ACTION', '💬 Resposta enviada ao paciente', entre(300, 900), { texto: RESPOSTAS[n % RESPOSTAS.length] });
      if (!emAndamento) add('COMPLETED', '✅ Execução concluída', null, null);
    }

    // chamadas ao modelo (uma por passo THINKING)
    const chamadas: ChamadaAoModeloDetalhe[] = passos
      .filter((p) => p.kind === 'THINKING')
      .map((p, i) => {
        const promptTokens = entre(1500, 3600) + i * 300;
        const completionTokens = entre(40, 380);
        const erro = falhou && i === passos.filter((x) => x.kind === 'THINKING').length - 1 && sorteio() < 0.5;
        const status: StatusDaChamada = erro ? 'error' : 'success';
        const custo = (promptTokens / 1000) * modelo.usdPorMilEntrada + (completionTokens / 1000) * modelo.usdPorMilSaida;
        const corpo = montarCorpo(clinica, modelo.nome, n + i, i > 0);
        return {
          id: idDe('ch', ++seqChamada),
          unitId: clinica.id,
          traceId,
          provider: 'exemplo',
          model: modelo.nome,
          endpoint: 'chat.completions',
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          costUsd: custo,
          latencyMs: p.latencyMs ?? 0,
          status,
          errorMessage: erro ? 'Tempo esgotado (exemplo fictício)' : null,
          createdAt: p.createdAt,
          requestBody: corpo,
          responseBody: erro ? null : { stop_reason: 'end_turn', content: [{ type: 'text', text: RESPOSTAS[(n + i) % RESPOSTAS.length] }], usage: { input_tokens: promptTokens, output_tokens: completionTokens } },
        };
      });

    const resumoDeChamada = (c: ChamadaAoModeloDetalhe): ChamadaDaExecucao => ({
      id: c.id, model: c.model, endpoint: c.endpoint, promptTokens: c.promptTokens, completionTokens: c.completionTokens,
      totalTokens: c.totalTokens, costUsd: c.costUsd, latencyMs: c.latencyMs, status: c.status, createdAt: c.createdAt,
    });

    const total = relogio - criada;
    lista.push({
      chamadas,
      detalhe: {
        id: traceId,
        threadId: `thr_${1000 + n}`,
        leadId: `lead_${2000 + n}`,
        unitId: clinica.id,
        channel: canal,
        status,
        latencyMs: emAndamento ? null : total,
        createdAt: new Date(criada).toISOString(),
        updatedAt: new Date(relogio).toISOString(),
        iaDecision: decisao === '__coalesced_into__' ? `__coalesced_into__:${idDe('ex', 1000 + Math.max(0, n - 1))}` : decisao,
        input: { canal, evento: 'mensagem_recebida', texto: PERGUNTAS[n % PERGUNTAS.length] },
        errorMessage: falhou ? 'falha de exemplo (fictícia)' : null,
        steps: passos,
        llmCalls: chamadas.map(resumoDeChamada),
        unit: { id: clinica.id, slug: clinica.slug, name: clinica.name },
      },
    });
  }
  return lista.sort((a, b) => b.detalhe.createdAt.localeCompare(a.detalhe.createdAt));
}

const EXECUCOES = gerar();

/** Chamadas sem execução (o juiz e a revisora gravam assim): aparecem na lista de chamadas, não numa execução. */
function chamadasAvulsas(): ChamadaAoModeloDetalhe[] {
  const out: ChamadaAoModeloDetalhe[] = [];
  for (let i = 0; i < 14; i++) {
    const clinica = CLINICAS[i % 3]!;
    const modelo = MODELOS[2];
    const promptTokens = entre(800, 1800);
    const completionTokens = entre(30, 120);
    out.push({
      id: idDe('av', i),
      unitId: clinica.id,
      traceId: null,
      provider: 'exemplo',
      model: modelo.nome,
      endpoint: 'chat.completions',
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      costUsd: (promptTokens / 1000) * modelo.usdPorMilEntrada + (completionTokens / 1000) * modelo.usdPorMilSaida,
      latencyMs: entre(400, 1100),
      status: 'success',
      errorMessage: null,
      createdAt: new Date(AGORA - entre(5, 8000) * MIN).toISOString(),
      requestBody: { judge: true, conversationId: `conv_${i}`, promptHash: 'a1b2c3' },
      responseBody: { nota: 4, motivo: 'exemplo fictício' },
    });
  }
  return out;
}

const REGISTROS = gerarRegistrosFicticios(
  EXECUCOES.map((e) => ({ id: e.detalhe.id, threadId: e.detalhe.threadId, unitId: e.detalhe.unitId!, createdAt: e.detalhe.createdAt, latencyMs: e.detalhe.latencyMs })),
  CLINICAS,
  AGORA,
);

const TODAS_AS_CHAMADAS: ChamadaAoModeloDetalhe[] = [...EXECUCOES.flatMap((e) => e.chamadas), ...chamadasAvulsas()].sort((a, b) =>
  b.createdAt.localeCompare(a.createdAt),
);

// ---- a fonte -----------------------------------------------------------------------------------------------------------
function estadoDePrevia(): string | null {
  return new URLSearchParams(window.location.search).get('estado');
}

async function espera<T>(valor: () => T): Promise<T> {
  const estado = estadoDePrevia();
  await new Promise((r) => setTimeout(r, estado === 'lento' ? 4500 : entre(180, 420)));
  if (estado === 'erro') {
    throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
  }
  return valor();
}

function resumo(e: ExecucaoDetalhe): ExecucaoResumo {
  return {
    id: e.id, threadId: e.threadId, leadId: e.leadId, unitId: e.unitId, channel: e.channel,
    status: e.status, latencyMs: e.latencyMs, createdAt: e.createdAt, iaDecision: e.iaDecision,
  };
}
function resumoDaChamada(c: ChamadaAoModeloDetalhe): ChamadaAoModeloResumo {
  const { requestBody: _a, responseBody: _b, ...resto } = c;
  void _a;
  void _b;
  return resto;
}

export const fonteFicticia: FonteDeDados = {
  ficticia: true,

  listarClinicas: () => espera(() => CLINICAS),

  listarExecucoes: ({ unitId, limite }) =>
    espera(() => (estadoDePrevia() === 'vazio' ? [] : EXECUCOES.filter((e) => !unitId || e.detalhe.unitId === unitId).slice(0, limite).map((e) => resumo(e.detalhe)))),

  obterExecucao: (id) =>
    espera(() => {
      const e = EXECUCOES.find((x) => x.detalhe.id === id);
      if (!e) throw Object.assign(new Error('not found'), { response: { status: 404 } });
      return e.detalhe;
    }),

  listarChamadas: ({ unitId, traceId, limite }) =>
    espera(() => {
      if (estadoDePrevia() === 'vazio') return [];
      const lista = TODAS_AS_CHAMADAS.filter((c) => (!unitId || c.unitId === unitId) && (!traceId || c.traceId === traceId));
      if (new URLSearchParams(window.location.search).get('cobertura') !== 'parcial' || traceId) return lista.slice(0, limite).map(resumoDaChamada);
      // `?cobertura=parcial`: simula a rota cheia (devolve exatamente `limite` chamadas, juiz e revisora incluídos) que só
      // alcança as 15 execuções mais recentes — as mais antigas ficam fora e a tela tem de dizer que não as conferiu.
      const daClinica = EXECUCOES.filter((e) => !unitId || e.detalhe.unitId === unitId);
      // Com 15 execuções ou menos não há o que cortar: a rota «cheia» alcançaria todas (sem isto o corte vira data inválida).
      if (daClinica.length <= 15) return lista.slice(0, limite).map(resumoDaChamada);
      const corte = daClinica[14]!.detalhe.createdAt;
      const recentes = lista.filter((c) => c.createdAt > corte);
      const enchimento = Array.from({ length: Math.max(0, limite - recentes.length) }, (_, i) => ({
        ...(lista.find((c) => c.traceId === null) ?? lista[0]!),
        id: `enchimento_${i}`,
        traceId: null,
        createdAt: new Date(Date.parse(corte) + (i + 1) * 1000).toISOString(),
      }));
      return [...recentes, ...enchimento].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limite).map(resumoDaChamada);
    }),

  obterChamada: (id) =>
    espera(() => {
      const c = TODAS_AS_CHAMADAS.find((x) => x.id === id);
      if (!c) throw Object.assign(new Error('not found'), { response: { status: 404 } });
      return c;
    }),

  listarRegistrosDeContexto: (p) =>
    espera(() => {
      const e = estadoDePrevia();
      const simulado = erroSimulado(e, false);
      if (simulado) throw simulado;
      return e === 'vazio' ? { registros: [], proximo: null } : listarFicticio(REGISTROS, p);
    }),

  obterRegistroDeContexto: (id) =>
    espera(() => {
      const simulado = erroSimulado(estadoDePrevia(), true);
      if (simulado) throw simulado;
      return detalheFicticio(REGISTROS, id, (traceId) => {
        const e = EXECUCOES.find((x) => x.detalhe.id === traceId);
        return e ? e.chamadas.map(({ requestBody: _a, responseBody: _b, unitId: _u, traceId: _t, provider: _p, errorMessage: _e, ...c }) => c) : null;
      });
    }),

  obterEstatisticas: (unitId) =>
    espera((): Estatisticas => {
      if (estadoDePrevia() === 'vazio') return { total: 0, success: 0, failed: 0, running: 0, successRate: 0, avgLatencyMs: 0, llm: { calls: 0, totalTokens: 0, costUsd: 0 } };
      const base = EXECUCOES.filter((e) => !unitId || e.detalhe.unitId === unitId).map((e) => e.detalhe);
      // O acumulado é maior que a amostra (a prévia multiplica por 37 só para parecer um histórico).
      const k = 37;
      const sucesso = base.filter((e) => e.status === 'SUCCESS');
      const chamadas = TODAS_AS_CHAMADAS.filter((c) => !unitId || c.unitId === unitId);
      const lat = sucesso.map((e) => e.latencyMs ?? 0).filter(Boolean);
      return {
        total: base.length * k,
        success: sucesso.length * k,
        failed: base.filter((e) => e.status === 'FAILED').length * k,
        running: base.filter((e) => e.status === 'RUNNING').length,
        successRate: base.length ? sucesso.length / base.length : 0,
        avgLatencyMs: lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0,
        llm: { calls: chamadas.length * k, totalTokens: chamadas.reduce((a, c) => a + c.totalTokens, 0) * k, costUsd: chamadas.reduce((a, c) => a + c.costUsd, 0) * k },
      };
    }),
};
