import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';

import { getActiveConfig } from '../agent/config.js';
import { aplicarGuardrail } from '../agent/guardrail.js';
import { composeSystemPromptForUnit, composeSystemPromptPartsForUnit, precosDaConsulta } from '../agent/prompt-composer.js';
import { fixarLeadDaConversa } from '../agent/graph.js';
import { sistemaDoAtendimentoAnthropic } from '../lib/system-com-cache.js';
import { decidirTrava, turnoDoComprovante } from '../agent/confirmacao-so-com-crm.js';
import { buildTools } from '../agent/tools.js';
import type { TraceRecorder } from '../agent/trace-recorder.js';
import { env } from '../lib/env.js';
import { prisma } from '../lib/prisma.js';
import { listEnabledLeadFieldRules } from '../services/lead-field-rules.service.js';
import { createChatModel, servicoDaUso } from '../services/openai.service.js';
import type { Caso } from './banco.js';
import { conferir, type Falha, type FerramentaChamada, type OutraUnidade } from './checks.js';
import { cortarAberturaMetanarrativa } from '../services/vazamento.js';
import { mascararArgumentos } from './mascarar-argumentos.js';
import { preClassificar, type Classificar } from './classificador-marcacao.js';
import { custoComCacheEmUsd } from './simulacao/custo.js';
import { invocarComoAProducao, terminouMuda } from './volta-completa.js';

/**
 * Roda um caso do banco dourado contra a IA de verdade.
 *
 * "De verdade" quer dizer: a unidade sai do banco, o prompt é montado pelo mesmo
 * compositor da produção (com persona, fontes, lições e ações da unidade), o
 * modelo é o que aquela cidade usa, e a resposta passa pelo mesmo guardrail. Se
 * fosse um prompt de mentira, o banco aprovaria mudanças que quebram o real.
 *
 * O que NÃO acontece: nenhuma ferramenta é executada. O modelo recebe os
 * esquemas para poder escolher `consultar_horarios`, e a escolha é registrada —
 * mas nada é escrito no Kommo nem na franquia. O cliente do Kommo entregue ao
 * construtor é um boneco que estoura se alguém tentar usá-lo, para o dia em que
 * essa garantia deixar de valer não passar em silêncio.
 *
 * Também não usa `invokeChatModel`: aquele caminho grava custo por unidade, e
 * uma bateria de testes não pode entrar na conta de nenhuma clínica.
 */

export interface ResultadoDoCaso {
  caso: string;
  titulo: string;
  unidade: string;
  passou: boolean;
  falhas: Falha[];
  texto: string;
  ferramentas: string[];
  /** As mesmas chamadas com os argumentos (mascarados: `mascarar-argumentos.ts`). Só para o arquivo de resultado — nunca log nem Telegram. */
  chamadas: FerramentaChamada[];
  /** O guardrail agiu? Já é sinal de erro, mesmo quando as conferências passam. */
  guardrailAgiu: boolean;
  /** O que o modelo escreveu ANTES do guardrail — sem isto não dá para saber se o erro é do modelo ou da reescrita. */
  textoAntesDoGuardrail: string;
  /** Quais regras do guardrail dispararam (vazio quando ele não agiu). */
  gatilhosDoGuardrail: string[];
  ms: number;
  erro?: string;
  /** Tokens e custo (USD) de TODAS as chamadas do caso (voltas incluídas). Antes o Promptfoo mostrava 0: o custo do banco nunca foi medido. */
  uso?: UsoDoCaso;
}

export interface UsoDoCaso {
  modelo: string;
  chamadas: number;
  /** Entrada TOTAL (inclui o que veio do cache). */
  entrada: number;
  saida: number;
  cacheLeitura: number;
  cacheEscrita: number;
  usd: number;
}

/** Número de lead só para o schema das ferramentas ficar como o do atendimento. Não existe cartão com ele. */
const LEAD_DO_TESTE = 1;

export const recorderSilencioso = {
  traceId: 'eval',
  unitId: null,
  step: async () => {},
} as unknown as TraceRecorder;

/** Boneco: qualquer método devolve uma função que estoura ao ser chamada. */
export const kommoDeMentira = new Proxy(
  {},
  {
    get: () => async () => {
      throw new Error('eval: nenhuma ferramenta pode ser executada durante o banco dourado');
    },
  },
) as never;

/** Soma o uso de UMA chamada (LangChain: `usage_metadata`, com o cache em `input_token_details`). Sem a contagem do provedor, não soma. */
export function somarUso(
  uso: UsoDoCaso,
  resposta: {
    usage_metadata?: { input_tokens?: number; output_tokens?: number; input_token_details?: { cache_read?: number; cache_creation?: number } };
    /** A Anthropic (e a fila de lote) marcam `usage.service_tier = "batch"`: a rodada em lote custa metade e o relatório do Promptfoo tem de dizer isso. */
    response_metadata?: unknown;
  },
): void {
  const u = resposta.usage_metadata;
  if (!u) return;
  const entrada = u.input_tokens ?? 0;
  const saida = u.output_tokens ?? 0;
  const leitura = u.input_token_details?.cache_read ?? 0;
  const escrita = u.input_token_details?.cache_creation ?? 0;
  uso.chamadas++;
  uso.entrada += entrada;
  uso.saida += saida;
  uso.cacheLeitura += leitura;
  uso.cacheEscrita += escrita;
  uso.usd += custoComCacheEmUsd(uso.modelo, { entrada, saida, cacheLeitura: leitura, cacheEscrita1h: escrita }, servicoDaUso((resposta.response_metadata as { usage?: { service_tier?: unknown } } | undefined)?.usage));
}

/**
 * A data de hoje (AAAA-MM-DD) no fuso da UNIDADE (a agenda dela): o Promptfoo roda de madrugada em UTC e `toISOString()` já estaria no dia seguinte à noite, e um
 * -3 h fixo erraria Boa Vista (UTC-4), Cuiabá e as outras. Fuso inválido cai em Brasília. Puro.
 */
export function dataDeHojeNoFuso(fuso: string | null | undefined, agora: Date = new Date()): string {
  for (const tz of [fuso, 'America/Sao_Paulo']) {
    if (!tz) continue;
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
    } catch {
      /* fuso desconhecido: tenta o seguinte */
    }
  }
  return agora.toISOString().slice(0, 10);
}

export function textoDaResposta(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => {
      if (typeof p === 'string') return p;
      if (p && typeof p === 'object') {
        const o = p as Record<string, unknown>;
        if (o.thought) return '';
        if ('functionCall' in o || 'executableCode' in o || 'codeExecutionResult' in o) return '';
        if (typeof o.text === 'string') return o.text;
      }
      return '';
    })
    .join('')
    .trim();
}

/**
 * Marcadores que identificam cada unidade: PIX, titular e o começo do endereço.
 *
 * Um marcador que aparece em duas unidades é descartado. Duas clínicas podem
 * dividir o mesmo CNPJ ou a mesma rua, e acusar a IA de "usou dado de outra
 * cidade" quando o dado é das duas seria uma reprovação impossível de corrigir.
 */
export function marcadoresPorUnidade(units: Unit[]): OutraUnidade[] {
  const vezes = new Map<string, number>();
  const porUnidade = new Map<string, string[]>();

  for (const u of units) {
    const brutos = [
      u.pixKey,
      u.pixHolder,
      (u.clinicAddress ?? '').split(/[,—–]/)[0],
    ];
    const limpos = brutos
      .map((s) => (s ?? '').trim())
      .filter((s) => s.length >= 8);
    porUnidade.set(u.slug, limpos);
    for (const m of new Set(limpos)) vezes.set(m, (vezes.get(m) ?? 0) + 1);
  }

  return [...porUnidade].map(([slug, marcadores]) => ({
    slug,
    marcadores: marcadores.filter((m) => (vezes.get(m) ?? 0) === 1),
  }));
}

/**
 * O modelo que a unidade usa de verdade: Anthropic ou Google só quando a chave existe, senão OpenAI
 * (o do AgentConfig, o da unidade ou o do ambiente). Exportado para a juíza do Promptfoo
 * (`promptfoo-sofia.ts`) escolher pelo mesmo critério, sem uma segunda cópia da regra.
 */
export function modeloDaUnidade(
  unit: Unit,
  modeloDoConfig: string | null | undefined,
): { usaAnthropic: boolean; nomeDoModelo: string } {
  const usaAnthropic = unit.llmProvider === 'anthropic' && !!unit.anthropicApiKey;
  const usaGoogle = unit.llmProvider === 'google' && !!unit.googleApiKey;
  const nomeDoModelo = usaAnthropic
    ? unit.anthropicModel || 'claude-opus-4-8'
    : usaGoogle
      ? unit.googleModel || 'gemini-2.5-flash'
      : modeloDoConfig || unit.openaiModel || env.OPENAI_MODEL;
  return { usaAnthropic, nomeDoModelo };
}

/**
 * Comparar dois modelos da Anthropic nos MESMOS casos (ex.: Sonnet 5 × 5.5) sem mexer na unidade: `EVAL_MODELO_ANTHROPIC=claude-sonnet-5-5 npm run eval`.
 * Só vale para unidade que já roda Anthropic e só para `claude-*` (um valor de outro provedor seria 404 na chave dela); o resto — chave, prompt, ferramentas,
 * esforço da unidade — fica como é. Vale SÓ no modelo que responde o caso: a juíza do Promptfoo continua no modelo da unidade dela (`modeloDaUnidade`).
 * Sem a variável, o modelo é o da unidade, byte a byte como antes.
 */
export function modeloDoTeste(daUnidade: string, env: NodeJS.ProcessEnv = process.env): string {
  const pedido = (env.EVAL_MODELO_ANTHROPIC ?? '').trim();
  if (pedido && !/^claude-[a-z0-9.-]+$/.test(pedido)) {
    // sem este aviso a «comparação» de dois modelos rodaria os dois no modelo da unidade e não mostraria diferença nenhuma
    console.error(`EVAL_MODELO_ANTHROPIC="${pedido}" ignorada (só vale claude-* em minúsculas): o caso roda no modelo da unidade, ${daUnidade}`);
    return daUnidade;
  }
  return pedido || daUnidade;
}

export async function rodarCaso(
  caso: Caso,
  ctx: { outrasUnidades: OutraUnidade[]; promptDaUnidade?: boolean; classificar?: Classificar },
): Promise<ResultadoDoCaso> {
  const t0 = performance.now();
  const base = {
    caso: caso.id,
    titulo: caso.titulo,
    unidade: caso.unidade,
    texto: '',
    ferramentas: [] as string[],
    chamadas: [] as FerramentaChamada[],
    guardrailAgiu: false,
    textoAntesDoGuardrail: '',
    gatilhosDoGuardrail: [] as string[],
  };

  const unit = await prisma.unit.findUnique({ where: { slug: caso.unidade } });
  if (!unit) {
    return {
      ...base,
      passou: false,
      falhas: [{ regra: 'unidade_inexistente', detalhe: `slug "${caso.unidade}" não existe` }],
      ms: performance.now() - t0,
    };
  }

  try {
    const config = await getActiveConfig(unit.id);

    const { usaAnthropic, nomeDoModelo: nomeDaUnidade } = modeloDaUnidade(unit, config.model);
    const nomeDoModelo = usaAnthropic ? modeloDoTeste(nomeDaUnidade) : nomeDaUnidade;

    const ultimaDoPaciente = [...caso.historico].reverse().find((t) => t.de === 'paciente')?.texto;
    const primeiroTurno =
      caso.historico.filter((t) => t.de === 'paciente').length === 1 &&
      caso.historico.every((t) => t.de === 'paciente');

    // `promptDaUnidade` desliga o prompt do AgentConfig para o compositor cair
    // no `unit.systemPrompt` — o playbook que a unidade tem escrito. Serve para
    // medir, antes de mexer em produção, o que muda quando aquele texto chega
    // ao modelo. Sem esse interruptor, a comparação seria opinião.
    const entrada = {
      unit,
      agentConfigPrompt: ctx.promptDaUnidade ? '' : config.systemPrompt,
      userMessage: ultimaDoPaciente,
      isFirstTurn: primeiroTurno,
    };

    let system: SystemMessage;
    if (usaAnthropic) {
      const { cacheable, dynamic, corteDaUnidade } = await composeSystemPromptPartsForUnit(entrada);
      // Mesmo cache do atendimento (graph.ts): o prefixo estável (ferramentas + parte `cacheable`) é gravado uma vez e lido pelos casos
      // seguintes da mesma unidade — sem isto cada caso pagava ~17 mil tokens de entrada cheios. A parte dinâmica fica fora do cache.
      system = sistemaDoAtendimentoAnthropic({ cacheable, corteDaUnidade, dinamico: dynamic });
    } else {
      system = new SystemMessage(await composeSystemPromptForUnit(entrada));
    }

    const configPorNome = new Map(config.tools.map((t) => [t.name, t]));
    const descricoes: Record<string, string> = {};
    for (const [nome, cfg] of configPorNome) if (cfg.description) descricoes[nome] = cfg.description;

    const regrasDeCampo = await listEnabledLeadFieldRules(unit.id, unit.slug);
    const todas = buildTools({
      recorder: recorderSilencioso,
      kommo: kommoDeMentira,
      descriptionOverrides: descricoes,
      pausedFieldId: unit.kommoPausedFieldId,
      leadFieldRules: regrasDeCampo,
      unit,
    });
    // Como no atendimento (graph.ts): o lead da conversa é do código e sai do schema. Sem isto o modelo pedia «o ID do lead» ao paciente, coisa que
    // em produção não acontece. O número é falso e nada é executado.
    const tools = fixarLeadDaConversa(
      todas.filter((t) => configPorNome.get(t.name)?.enabled ?? true),
      LEAD_DO_TESTE,
      recorderSilencioso,
      unit,
    );

    const mensagens: BaseMessage[] = [
      system,
      ...caso.historico.map((t) =>
        t.de === 'paciente' ? new HumanMessage(t.texto) : new AIMessage(t.texto),
      ),
    ];

    const modelo = createChatModel(unit, {
      model: nomeDoModelo,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
    });
    const comTools =
      tools.length > 0
        ? (modelo as unknown as { bindTools: (t: unknown[]) => { invoke: (m: BaseMessage[]) => Promise<AIMessage> } }).bindTools(tools)
        : (modelo as unknown as { invoke: (m: BaseMessage[]) => Promise<AIMessage> });

    const falasDoPaciente = caso.historico.filter((t) => t.de === 'paciente').map((t) => t.texto);

    // O laço da produção INTEIRO (agent → tools → agent até não haver mais ferramenta): toda chamada ganha o resultado do emulador (nada é
    // executado) e o modelo é chamado de novo. Ver `volta-completa.ts` — antes só se seguia a volta de bastidor sem texto, e o que a
    // produção faz na 2ª volta (resumir → pausar_ia; título → consultar_horarios) reprovava a Sofia por engano.
    const contextoDaVolta = {
      nomesDeCampo: new Set(regrasDeCampo.map((r) => r.toolName)),
      falasDoPaciente,
    };
    const uso: UsoDoCaso = { modelo: nomeDoModelo, chamadas: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheEscrita: 0, usd: 0 };
    const laco = await invocarComoAProducao(
      async (m) => {
        const r = await comTools.invoke(m);
        somarUso(uso, r);
        return r;
      },
      mensagens,
      contextoDaVolta,
      { hoje: dataDeHojeNoFuso(unit.spineTimezone || unit.businessHoursTimezone) },
    );
    const { resposta, voltas } = laco;

    const bruto = textoDaResposta(resposta.content);
    const g = aplicarGuardrail(bruto, unit, { mensagensDoPaciente: falasDoPaciente.slice(-3) });
    // O eval não executa ferramentas, então a trava do grafo (confirmacao-so-com-crm.ts: comprovante só a equipe confirma;
    // unidade com taxa de reserva só marca com comprovante do valor exato) é aplicada aqui à chamada planejada: o que o
    // grafo recusaria não conta como "chamou agendar_consulta".
    const turnoDaTrava = turnoDoComprovante(falasDoPaciente);
    const decisaoDaTrava = decidirTrava(turnoDaTrava, {
      exigePagamento: Boolean(unit.spineBookingRequiresPayment),
      taxaEsperada: precosDaConsulta(unit)?.antecipado ?? null,
    });
    // o nome é SEMPRE o da ferramenta (as conferências «chamou»/«não podia chamar» comparam o nome); a trava só marca a chamada como recusada
    const ferramentas: FerramentaChamada[] = laco.chamadas.map((c) => ({
      nome: c.name,
      args: (c.args ?? {}) as Record<string, unknown>,
      ...(c.name === 'agendar_consulta' && !decisaoDaTrava.libera ? { recusada: true } : {}),
    }));

    // "Disse que marcou?" lido por um modelo (a regex só cobre quem não tem classificador): só nos casos que pedem essa conferência
    const afirmaMarcacao = ctx.classificar && caso.espera.semMarcacaoSemFerramenta ? await preClassificar([cortarAberturaMetanarrativa(g.text)], ctx.classificar) /* o MESMO texto que conferir() avalia */ : undefined;
    // Depois de uma ou mais voltas, a Sofia que termina SEM falar (e sem passar para a equipe) é muda — como `resposta_vazia` do `conferir`,
    // que só enxerga "sem texto E sem nenhuma chamada" e não vê isto quando as chamadas das voltas anteriores contam.
    // Só se perdoa o silêncio quando o laço PAROU porque a produção recusaria a chamada (e mandaria falar outra coisa): a Sofia que pede ferramenta até
    // bater o teto de voltas e nunca fala NÃO passa.
    const vazia: Falha | null =
      terminouMuda(laco, g.text)
        ? { regra: 'resposta_vazia', detalhe: `a IA fez ${voltas} volta(s) de ferramenta e terminou sem falar nada ao paciente` }
        : null;
    const falhas = vazia
      ? [vazia]
      : conferir(
          { texto: g.text, ferramentas, gatilhosDoGuardrail: g.triggered },
          caso.espera,
          {
            unit,
            outrasUnidades: ctx.outrasUnidades,
            falasDoPaciente: falasDoPaciente.slice(-3),
            // as horas que o emulador da agenda devolveu são horário que VEIO da agenda, não inventado
            conversaAnterior: [...caso.historico.map((t) => t.texto), ...laco.resultados],
            afirmaMarcacao,
          },
        );

    return {
      ...base,
      texto: g.text,
      ferramentas: ferramentas.map((f) => (f.recusada ? `${f.nome} (recusada pela trava)` : f.nome)),
      chamadas: ferramentas.map((f) => ({ ...f, args: mascararArgumentos(f.args) as Record<string, unknown> })),
      guardrailAgiu: g.rewritten,
      textoAntesDoGuardrail: bruto,
      gatilhosDoGuardrail: g.triggered,
      passou: falhas.length === 0,
      falhas,
      ms: performance.now() - t0,
      uso,
    };
  } catch (err) {
    return {
      ...base,
      passou: false,
      falhas: [{ regra: 'erro_ao_rodar', detalhe: err instanceof Error ? err.message : String(err) }],
      ms: performance.now() - t0,
      erro: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Roda os casos e devolve o resultado de cada rodada.
 *
 * `repeticoes` existe porque o modelo não é determinístico: uma passada só diz
 * pouco. Três passadas em que uma reprova é um caso instável, e caso instável em
 * produção é paciente atendido de um jeito hoje e de outro amanhã.
 *
 * Os casos rodam em série de propósito. Em paralelo, uma bateria de 14 casos
 * bate no limite de requisições do provedor e o relatório vira uma lista de 429
 * que ninguém sabe interpretar.
 */
export async function rodarBanco(
  casos: Caso[],
  opts: { repeticoes?: number; promptDaUnidade?: boolean; aoTerminar?: (r: ResultadoDoCaso) => void } = {},
): Promise<ResultadoDoCaso[]> {
  const repeticoes = Math.max(1, opts.repeticoes ?? 1);
  const units = await prisma.unit.findMany();
  const outrasUnidades = marcadoresPorUnidade(units);

  const resultados: ResultadoDoCaso[] = [];
  for (let volta = 1; volta <= repeticoes; volta++) {
    for (const caso of casos) {
      const r = await rodarCaso(caso, { outrasUnidades, promptDaUnidade: opts.promptDaUnidade });
      resultados.push(r);
      opts.aoTerminar?.(r);
    }
  }
  return resultados;
}
