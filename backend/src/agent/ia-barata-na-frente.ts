/**
 * PILOTO «IA BARATA NA FRENTE» (João, 11/12/2026: «Pode colocar como piloto Araguaína»). SÓ em `doutor-hernia-araguaina`, 3 dias.
 *
 * O Haiku 5.5 COM raciocínio (a irmã menor da IA de hoje, mesma chave da Anthropic) atende o paciente: acolhe, explora a dor, responde o que
 * está nas regras e registra os campos. Quando o turno pede qualquer ferramenta fora da lista `PODE_SOZINHA` (agenda, cadastro, pausar ou
 * passar à equipe, fechar, mover de funil, marcar não paciente…) ou ele mesmo pede ajuda (`chamar_especialista`), a resposta DAQUELA volta é
 * DESCARTADA (nenhuma ferramenta dela roda) e o modelo da unidade (Sonnet) refaz a volta e segue até o fim do turno. O que a frente já fez em
 * voltas ANTERIORES do mesmo turno com ferramenta da lista (campo, título, etiqueta, etapa, tarefa) já rodou e fica.
 * Medido em replay de 84 turnos reais (rodada 2, 11/12): 65% de acerto × 44% do Sonnet no mesmo juiz, subiu ao Sonnet em 10% dos turnos,
 * R$ 0,21 por conversa × R$ 0,94 hoje.
 *
 * CHAVE `ia-barata-na-frente` (por unidade; env `IA_BARATA_NA_FRENTE_SLUGS`; nasce DESLIGADA; SEM modo seco — não dá para «só registrar» qual
 * modelo responderia sem pagar as duas chamadas). Fora de `UNIDADES_DO_PILOTO_IA_BARATA` é SEMPRE desligada, mesmo com `*` ou linha gravada.
 * Desligada: nenhuma ferramenta a mais, nenhuma chamada a mais, o modelo da unidade é montado byte a byte como antes.
 *
 * Por turno a regra é «subiu, fica»: depois que a principal assumiu, as voltas seguintes do MESMO turno (resultado de ferramenta, volta do
 * `validar`) são dela. No turno seguinte a frente tenta de novo.
 *
 * Raciocínio: os blocos `thinking` do Haiku ficam no histórico (o próprio Haiku precisa deles de volta no laço de ferramentas), mas são ligados
 * ao modelo que os gerou — por isso, NAS UNIDADES DO PILOTO e COM A CHAVE LIGADA OU DESLIGADA (o histórico fica depois de desligar), tudo que
 * vai ao modelo da unidade passa antes por `semRaciocinioParaPlanoB`. A frente só liga se o modelo da unidade NÃO pensa (`modeloNaoPensa`): um
 * modelo que pensa tem os próprios blocos, que não podem sair.
 */
import { ChatAnthropic } from '@langchain/anthropic';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { SystemMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { configurarRaciocinioAnthropic } from '../services/openai.service.js';
import { semRaciocinioParaPlanoB } from './raciocinio-plano-b.js';

export const ID_IA_BARATA_NA_FRENTE = 'ia-barata-na-frente';
export const UNIDADES_DO_PILOTO_IA_BARATA: readonly string[] = ['doutor-hernia-araguaina'];
export const MODELO_DA_FRENTE = 'claude-haiku-5-5';
/** O raciocínio do replay (EFFORT=medium). Sem raciocínio o Haiku caiu de 58% para 54% de acerto e de 53% para 29% de registro no CRM. */
export const ESFORCO_DA_FRENTE = 'medium' as const;
/** O raciocínio conta dentro do `max_tokens`: com o teto da unidade (400 em Araguaína) a resposta sairia cortada. */
export const MAX_TOKENS_DA_FRENTE = 4096;
/** Mediana do replay ~5 s; passou disto, a principal assume (o turno não espera o tempo inteiro do nó). */
/** Teto de 20 s mesmo se a variável vier maior: o modelo da unidade recebe o prazo do nó (35 s) MENOS o que a frente gastou. */
export const TIMEOUT_DA_FRENTE_MS = Math.min(Number(process.env.IA_BARATA_TIMEOUT_MS) || 15000, 20000);
export const NOME_DA_FERRAMENTA_PASSAR = 'chamar_especialista';

/**
 * O que a frente pode fazer SOZINHA. Lista FECHADA de propósito: ferramenta nova (ou de nome trocado) sobe ao Sonnet até alguém decidir
 * colocá-la aqui. `pausar_ia` NÃO está: no replay o Haiku pausou um sinal de alerta (perda de força na perna) mas esqueceu a etiqueta de
 * alerta e a tarefa urgente que o Sonnet põe.
 */
export const PODE_SOZINHA: ReadonlySet<string> = new Set([
  'responder',
  'registrar_campo',
  'atualizar_titulo_lead',
  'aplicar_tag',
  'remover_tag',
  'mover_etapa',
  'criar_tarefa',
  'resumir_lead_para_sdr',
  'definir_valor_lead',
  'atribuir_responsavel',
  'consultar_modelos',
]);

/** O modelo da unidade roda sem raciocínio (claude-sonnet-5, haiku-4-5…): nenhum bloco `thinking` do histórico é dele, todos podem sair. */
export function modeloNaoPensa(modelo: string): boolean {
  const r = configurarRaciocinioAnthropic(modelo, null);
  return r.thinking.type === 'disabled' && !r.invocationKwargs;
}

/** Tirar o raciocínio (da frente) do que vai ao modelo da unidade: unidade do piloto, Anthropic e modelo que não pensa — chave ligada OU desligada. */
export function limparRaciocinioParaAUnidade(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return useAnthropic && UNIDADES_DO_PILOTO_IA_BARATA.includes(slug) && modeloNaoPensa(modeloDaUnidade);
}

/** A frente atende nesta unidade agora: a chave ligada E as condições de `limparRaciocinioParaAUnidade` (o atendimento e o aquecedor perguntam aqui). */
export function frenteLigadaNaUnidade(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return limparRaciocinioParaAUnidade(slug, useAnthropic, modeloDaUnidade) && iaBarataNaFrenteEstado(slug) === 'ligado';
}

/**
 * O aquecedor do cache (lib/cache-keepalive-worker.ts) chama a frente com `max_tokens: 0`: a Anthropic só lê o prefixo (ferramentas + prompt
 * fixo), renova o cache de 1 h e devolve sem escrever nada. É o pré-aquecimento documentado e aceita o raciocínio adaptativo (o `1` do modelo
 * da unidade, que não pensa, não serve aqui).
 */
export const MAX_TOKENS_DO_AQUECIMENTO = 0;

/** Resposta maior que isto sobe (o teto de tokens da frente é 4096 por causa do raciocínio; o da unidade, em Araguaína, é 400). */
export const MAX_CARACTERES_DA_FRENTE = 1500;

export function iaBarataNaFrenteEstado(slug: string, raw: string | undefined = process.env.IA_BARATA_NA_FRENTE_SLUGS): Estado {
  if (!UNIDADES_DO_PILOTO_IA_BARATA.includes(slug)) return 'desligado';
  // sem modo seco: qualquer coisa que não seja «ligado» é desligado
  return estadoDaAutomacao(slug, ID_IA_BARATA_NA_FRENTE, raw) === 'ligado' ? 'ligado' : 'desligado';
}

/** O texto acrescentado no FIM do prompt só da frente (o prefixo em cache fica igual). É o mesmo do replay da rodada 2. */
export const NOTA_DA_FRENTE = `## Encaminhamento interno (o paciente não vê)
Você é a primeira linha do atendimento. Em vez de responder, chame a ferramenta \`${NOME_DA_FERRAMENTA_PASSAR}\` quando:
- o paciente quer ver horários, marcar, remarcar, cancelar ou confirmar consulta;
- é preciso cadastrar ou localizar o paciente no sistema;
- o paciente mandou comprovante ou diz que já pagou;
- o paciente pergunta preço, desconto, forma de pagamento, convênio ou outra regra e você não tem CERTEZA absoluta pela regra escrita acima (inclui preço de consulta para hoje/encaixe);
- você está em dúvida sobre o que responder.
Nos outros casos (saudação, acolher e explorar a dor, perguntas simples já respondidas nas regras), responda você mesma e registre os dados como as regras mandam.`;

/** Só a frente recebe esta ferramenta; ela nunca é executada (a chamada sobe o turno antes do ToolNode). */
export function ferramentaPassarTurno(): DynamicStructuredTool {
  return new DynamicStructuredTool({
    name: NOME_DA_FERRAMENTA_PASSAR,
    description:
      'Passa ESTE turno para a atendente sênior (interna, o paciente não vê a troca). Use quando o turno pede agenda, cadastro, comprovante/pagamento feito, preço/condição/regra que você não tem certeza absoluta, ou quando estiver em dúvida. Não escreva nada ao paciente junto.',
    schema: z.object({ motivo: z.string().describe('por que passar, em poucas palavras') }),
    func: async () => 'ok',
  });
}

export type DecisaoDaFrente =
  | { tipo: 'responde'; ferramentas: string[] }
  | { tipo: 'sobe'; ferramenta: string | null; motivo: string };

function textoDe(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (typeof b === 'string' ? b : b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? String((b as { text?: unknown }).text ?? '') : ''))
    .join('');
}

/** Puro: a resposta da frente vale, ou o turno sobe? Sobe com qualquer ferramenta fora de `PODE_SOZINHA`, ou sem texto e sem ferramenta. */
export function decidirDaFrente(
  resposta: Pick<AIMessage, 'tool_calls' | 'content'> & { invalid_tool_calls?: AIMessage['invalid_tool_calls']; response_metadata?: Record<string, unknown> },
): DecisaoDaFrente {
  const chamadas = resposta.tool_calls ?? [];
  // o raciocínio conta dentro do max_tokens: resposta que parou no limite está cortada no meio — não vai ao paciente
  if (resposta.response_metadata?.stop_reason === 'max_tokens') return { tipo: 'sobe', ferramenta: null, motivo: 'resposta cortada no limite de tokens' };
  if (resposta.invalid_tool_calls?.length) return { tipo: 'sobe', ferramenta: resposta.invalid_tool_calls[0]?.name ?? null, motivo: 'chamada de ferramenta malformada' };
  const fora = chamadas.find((c) => !PODE_SOZINHA.has(c.name));
  if (fora) {
    const motivo =
      fora.name === NOME_DA_FERRAMENTA_PASSAR
        ? `pediu a principal${typeof fora.args?.motivo === 'string' && fora.args.motivo.trim() ? `: ${fora.args.motivo.trim().slice(0, 200)}` : ''}`
        : `pediu ${fora.name}`;
    return { tipo: 'sobe', ferramenta: fora.name, motivo };
  }
  const texto = textoDe(resposta.content).trim();
  if (!chamadas.length && !texto) return { tipo: 'sobe', ferramenta: null, motivo: 'respondeu vazio' };
  // com `resposta-estruturada` ligada o texto ao paciente vai em `responder.mensagem`, não no texto solto: mede os dois
  const tamanho = texto.length + chamadas.reduce((n, c) => n + (c.name === 'responder' && typeof c.args?.mensagem === 'string' ? c.args.mensagem.length : 0), 0);
  if (tamanho > MAX_CARACTERES_DA_FRENTE) return { tipo: 'sobe', ferramenta: null, motivo: `resposta longa demais (${tamanho} caracteres)` };
  return { tipo: 'responde', ferramentas: chamadas.map((c) => c.name) };
}

/**
 * O modelo da frente: Haiku 5.5 com raciocínio adaptativo, com a chave Anthropic da unidade. Sem nova tentativa: falhou, a principal assume.
 * `maxTokens` só muda no aquecedor do cache (`MAX_TOKENS_DO_AQUECIMENTO`): raciocínio e esforço ficam IGUAIS aos da resposta, porque entram no
 * prefixo em cache — com outros valores o aquecimento gravaria uma entrada que a resposta nunca lê.
 */
export function criarModeloDaFrente(apiKey: string, maxTokens: number = MAX_TOKENS_DA_FRENTE): ChatAnthropic {
  return new ChatAnthropic({
    apiKey,
    model: MODELO_DA_FRENTE,
    maxTokens,
    maxRetries: 0,
    clientOptions: { timeout: TIMEOUT_DA_FRENTE_MS },
    thinking: { type: 'adaptive' },
    outputConfig: { effort: ESFORCO_DA_FRENTE },
  });
}

interface Invocavel {
  invoke: (messages: BaseMessage[], options?: { callbacks?: unknown[]; signal?: AbortSignal }) => Promise<unknown>;
}

/** O modelo principal numa unidade do piloto: os blocos de raciocínio (da frente) saem de toda chamada a ele. Não altera as mensagens recebidas. */
export function semRaciocinioDaFrente<M extends Invocavel>(modelo: M): Invocavel {
  return { invoke: (messages, options) => modelo.invoke(semRaciocinioParaPlanoB(messages), options) };
}

/** O que o passo do rastro leva (o grafo grava com `recorder.step`). */
export interface PassoDaFrente {
  kind: 'THINKING' | 'ERROR';
  title: string;
  payload: Record<string, unknown>;
  latencyMs: number;
}

/** O estado da frente num turno: `subiu` vale para o turno inteiro (o grafo nasce a cada turno). */
export interface FrenteDoTurno {
  subiu: boolean;
}

/** A nota da frente no FIM do prompt do sistema (o prefixo em cache fica igual). */
export function mensagensDaFrente(mensagens: BaseMessage[]): BaseMessage[] {
  const [sistema, ...resto] = mensagens;
  if (!sistema || sistema.getType() !== 'system') return [new SystemMessage(NOTA_DA_FRENTE), ...mensagens];
  const c = sistema.content;
  const comNota = Array.isArray(c)
    ? new SystemMessage({ content: [...c, { type: 'text', text: NOTA_DA_FRENTE }] } as never)
    : new SystemMessage(`${String(c)}\n\n${NOTA_DA_FRENTE}`);
  return [comNota, ...resto];
}

/**
 * Uma volta do agente numa unidade do piloto. Sem frente (chave desligada) ou depois que o turno subiu: é `principal()` e nada mais.
 * Com a frente: chama `invocarFrente` com a nota no fim do prompt; resposta que vale → devolve ela (o principal NÃO é chamado). Ferramenta
 * fora da lista, texto vazio, erro ou tempo → marca `subiu`, registra o motivo e devolve `principal()` (o caminho de sempre, com a chave
 * reserva e o plano B dele). O erro do principal propaga como sempre.
 */
export async function atenderPelaFrente(args: {
  frente: FrenteDoTurno | null;
  mensagens: BaseMessage[];
  invocarFrente: (mensagens: BaseMessage[]) => Promise<AIMessage>;
  /** O caminho de sempre. `gastoMs` = o que a frente já gastou deste turno: o prazo do modelo da unidade desconta isso (frente + principal ≤ o prazo de hoje). */
  principal: (gastoMs: number) => Promise<unknown>;
  registrar: (passo: PassoDaFrente) => Promise<unknown>;
  modeloDaUnidade: string;
}): Promise<unknown> {
  const { frente, modeloDaUnidade } = args;
  if (!frente || frente.subiu) return args.principal(0);
  const t0 = performance.now();
  // o rastro nunca derruba a resposta: falha ao gravar o passo não troca a decisão
  const registrar = (p: PassoDaFrente) => args.registrar(p).catch(() => undefined);
  let r: AIMessage;
  let decisao: DecisaoDaFrente;
  try {
    r = await args.invocarFrente(mensagensDaFrente(args.mensagens));
    decisao = decidirDaFrente(r);
  } catch (err) {
    frente.subiu = true;
    const gasto = Math.round(performance.now() - t0);
    await registrar({
      kind: 'ERROR',
      title: `⬆️ IA da frente falhou — o modelo da unidade (${modeloDaUnidade}) assume o turno`,
      payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: MODELO_DA_FRENTE, respondeu: false, subiuPara: modeloDaUnidade, erro: (err instanceof Error ? err.message : String(err)).slice(0, 300) },
      latencyMs: gasto,
    });
    return args.principal(gasto);
  }
  const gasto = Math.round(performance.now() - t0);
  if (decisao.tipo === 'responde') {
    await registrar({
      kind: 'THINKING',
      title: `🪶 IA da frente (${MODELO_DA_FRENTE}) respondeu${decisao.ferramentas.length ? ` — ${decisao.ferramentas.join(', ')}` : ''}`,
      payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: MODELO_DA_FRENTE, respondeu: true, ferramentas: decisao.ferramentas },
      latencyMs: gasto,
    });
    return r;
  }
  frente.subiu = true;
  await registrar({
    kind: 'THINKING',
    title: `⬆️ IA da frente passou o turno ao modelo da unidade (${modeloDaUnidade}) — ${decisao.motivo}`,
    payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: MODELO_DA_FRENTE, respondeu: false, subiuPara: modeloDaUnidade, ferramenta: decisao.ferramenta, motivo: decisao.motivo },
    latencyMs: gasto,
  });
  return args.principal(gasto);
}
