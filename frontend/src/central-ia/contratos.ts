/**
 * Central da IA — contratos de API.
 *
 * ESTE É O ÚNICO ARQUIVO DE TIPOS DA SEÇÃO. Ele tem duas partes que não se misturam:
 *
 *   PARTE A — EXISTENTE: o que as rotas de hoje devolvem, conferido nos controllers do backend
 *             (backend/src/controllers/traces.controller.ts, llm-calls.controller.ts, logs.controller.ts,
 *              reports.controller.ts, saude-ia.controller.ts, automacoes.controller.ts e o schema Prisma).
 *   PARTE B — PROPOSTO: rotas que AINDA NÃO EXISTEM. Servem de pedido de implementação para o backend.
 *             Nenhuma tela da Central chama uma rota da parte B: os módulos que dependem delas mostram
 *             «Ainda sem dados» (ver modulos/ModuloPendente.tsx). Quando a rota existir, o tipo vira parte A.
 *
 * Datas: sempre texto ISO 8601 em UTC (o JSON do Prisma). Dinheiro: USD, número (o backend converte o Decimal).
 * Os nomes dos campos são exatamente os do JSON (camelCase), em português só os nomes dos TIPOS.
 */

// ===========================================================================================================
// PARTE A — EXISTENTE
// ===========================================================================================================

/** Situação de uma execução (enum `TraceStatus` do Prisma). */
export type SituacaoDaExecucao = 'RUNNING' | 'SUCCESS' | 'FAILED';

/** Tipo de passo (enum `StepKind` do Prisma). */
export type TipoDePasso =
  | 'WEBHOOK_RECEIVED'
  | 'THINKING'
  | 'TOOL_CALL'
  | 'TOOL_RESULT'
  | 'KOMMO_ACTION'
  | 'META_ACTION'
  | 'COMPLETED'
  | 'ERROR';

/**
 * Canal da execução. O schema documenta `kommo | salesbot | meta | manual`, mas a coluna é texto livre:
 * a tela trata qualquer valor desconhecido como «outro». O CRM Atende ainda NÃO grava execução.
 */
export type CanalDaExecucao = 'kommo' | 'salesbot' | 'meta' | 'manual' | (string & {});

/**
 * GET /api/traces?unitId=&limit=   (limit máximo 200; mais recentes primeiro)
 * Resposta: `{ traces: ExecucaoResumo[] }`.
 * NÃO existe filtro de canal, período nem situação no servidor: a tela filtra o que foi carregado.
 * UNIT_ADMIN só enxerga a própria unidade (o servidor força); a Central é só de SUPER_ADMIN.
 */
export interface ExecucaoResumo {
  id: string;
  threadId: string;
  leadId: string;
  unitId: string | null;
  channel: CanalDaExecucao;
  status: SituacaoDaExecucao;
  latencyMs: number | null;
  createdAt: string;
  /**
   * Coluna Json. Na prática é um TEXTO curto com a decisão da IA («agendou», «handoff»...) ou um marcador
   * `__nome__` (ex.: `__coalesced_into__:<id>` = o turno foi agrupado em outra execução). Pode vir null ou objeto.
   */
  iaDecision: unknown;
}

/** Um passo da execução (tabela `execution_steps`). `sequence` é único por execução e é a ordem de verdade. */
export interface PassoDaExecucao {
  id: string;
  traceId: string;
  sequence: number;
  kind: TipoDePasso;
  title: string;
  /** Json livre; o formato depende de quem gravou o passo. Pode ser null. */
  payload: unknown;
  latencyMs: number | null;
  createdAt: string;
}

/** Chamada ao modelo, como aparece DENTRO de GET /api/traces/:id (sem o corpo). */
export interface ChamadaDaExecucao {
  id: string;
  model: string;
  endpoint: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  /** `success` | `error` | `cancelled` (o schema só documenta os dois primeiros; `recordLlmCall` também grava `cancelled`). */
  status: StatusDaChamada;
  createdAt: string;
}

export type StatusDaChamada = 'success' | 'error' | 'cancelled';

/**
 * GET /api/traces/:id → `{ trace: ExecucaoDetalhe }`. 404 se não existe.
 * `steps` vem ordenado por `sequence`; `llmCalls` por `createdAt`.
 */
export interface ExecucaoDetalhe extends ExecucaoResumo {
  /** O que chegou (webhook/payload). Json livre. */
  input: unknown;
  errorMessage: string | null;
  updatedAt: string;
  steps: PassoDaExecucao[];
  llmCalls: ChamadaDaExecucao[];
  unit: { id: string; slug: string; name: string } | null;
}

/**
 * GET /api/llm-calls?unitId=&traceId=&limit=   (limit máximo 500; mais recentes primeiro)
 * Resposta: `{ calls: ChamadaAoModeloResumo[] }`. Não traz o corpo.
 */
export interface ChamadaAoModeloResumo {
  id: string;
  unitId: string | null;
  traceId: string | null;
  /** `openai` | `bytegpt` | ... (texto livre; hoje também `anthropic`/`google` por unidade). */
  provider: string;
  model: string;
  /** `chat.completions` | `assistants` | ... */
  endpoint: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  status: StatusDaChamada;
  errorMessage: string | null;
  createdAt: string;
}

/**
 * GET /api/llm-calls/:id → `{ call: ChamadaAoModeloDetalhe }`. 404 `llm_call_not_found`.
 * ATENÇÃO: no JSON os campos são `requestBody`/`responseBody` (camelCase), não `request_body`.
 * O corpo é gravado com PII mascarada (telefone, CPF, CNPJ, e-mail saem; queixa e nome ficam).
 */
export interface ChamadaAoModeloDetalhe extends ChamadaAoModeloResumo {
  requestBody: unknown;
  responseBody: unknown;
}

/**
 * Forma REAL do `requestBody` das chamadas do agente (backend/src/services/openai.service.ts, ~linha 540).
 * Só o agente principal grava assim. Outras chamadas gravam outra coisa (`{ revisora: true, ... }`,
 * `{ judge: true, ... }`) e as que falharam gravam só `{ model, toolNames }`. Por isso o leitor
 * (`modulos/inspetor/lerContexto.ts`) trata TUDO como desconhecido até conferir a forma.
 *
 * O que NÃO existe aí: o esquema (parâmetros) das ferramentas — só os NOMES (`toolNames`).
 */
export interface CorpoDoContextoDoAgente {
  model: string;
  toolNames: string[];
  messages: Array<{
    /** `getType()` do LangChain: `system` | `human` | `ai` | `tool` | `function` | `generic`. */
    role: string;
    /** Sempre texto; conteúdo que não era texto vira JSON em texto. */
    content: string;
  }>;
}

/** GET /api/stats?unitId=  — ACUMULADO de sempre (não aceita período nem canal). */
export interface Estatisticas {
  total: number;
  success: number;
  failed: number;
  running: number;
  /** success / total (0 a 1; 0 se não há execução). */
  successRate: number;
  /** Média de latencyMs só das execuções com SUCCESS e latência gravada, em ms (0 se nenhuma). */
  avgLatencyMs: number;
  /** Soma de TODAS as chamadas ao modelo da unidade (inclui juiz e revisora, que não têm execução). */
  llm: { calls: number; totalTokens: number; costUsd: number };
}

export type NivelDoLog = 'WARN' | 'ERROR' | 'FATAL';

/**
 * GET /api/system-logs?level=&module=&q=&since=&limit=   (limit máximo 200)
 * `counts` é o total ACUMULADO por nível (só respeita unitId; ignora level, q e since).
 */
export interface LogDoSistema {
  id: string;
  level: NivelDoLog;
  module: string | null;
  msg: string;
  context: unknown;
  unitId: string | null;
  traceId: string | null;
  createdAt: string;
}
export interface RespostaDeLogs {
  logs: LogDoSistema[];
  counts: Record<NivelDoLog, number>;
}
/** GET /api/system-logs/modules → `{ modules: string[] }`. */

/**
 * GET /api/units → `{ units: Unit[] }` (a lista cheia tem segredos de integração; a Central só lê estes campos).
 * O tipo completo está em `types/api.ts`.
 */
export interface ClinicaResumo {
  id: string;
  slug: string;
  name: string;
  isActive: boolean;
}

/**
 * GET /api/reports/{conversations|llm-cost|actions|errors|whatsapp-cost}
 *   ?format=csv|pdf (padrão csv) &unitId= &from=AAAA-MM-DD &to=AAAA-MM-DD (padrão: últimos 30 dias)
 * A resposta é um ARQUIVO (text/csv ou application/pdf) e NÃO JSON: serve para baixar, não para desenhar tela.
 * Por isso a Visão geral não usa os relatórios.
 */
export interface ParametrosDeRelatorio {
  format?: 'csv' | 'pdf';
  unitId?: string;
  from?: string;
  to?: string;
}

/**
 * Já tipados no console e reaproveitados sem cópia (para não divergirem):
 *   GET /api/automacoes/rede              → RedeAutomacoes
 *   GET /api/units/:id/automacoes         → PanoramaAutomacoes
 *   GET /api/units/:id/saude-ia           → SaudeIa
 * Só SUPER_ADMIN nas duas primeiras (requireSuperAdmin).
 */
export type { RedeAutomacoes, PanoramaAutomacoes } from '@/lib/api';
export type { SaudeIa } from '@/types/api';

// ===========================================================================================================
// PARTE B — PROPOSTO  (NÃO EXISTE NO BACKEND. Nada abaixo é chamado pela tela hoje.)
// ===========================================================================================================
//
// Convenções do pedido:
//  - Prefixo novo `/api/central-ia/...`, só SUPER_ADMIN (`requireSuperAdmin`), somente leitura.
//  - Mesmo padrão das rotas atuais: `unitId` opcional (sem ele = rede toda), datas ISO, limite máximo explícito.
//  - Dado de paciente continua com a mascaragem que o backend já aplica (`mascararPiiProfundo`).
//  - O canal do CRM Atende entra como `channel: 'atende'` nas execuções quando a outra entrega gravar o rastro.

/**
 * PROPOSTO — registro da montagem de contexto.
 * GET /api/central-ia/execucoes/:traceId/contexto → `{ contexto: MontagemDeContexto | null }` (null = montagem não registrada).
 *
 * Hoje só se sabe o que FOI ENVIADO (o requestBody). Não se sabe de onde cada pedaço veio, o que foi
 * cortado por falta de espaço, que memória entrou, nem se uma leitura falhou. Este registro responde isso.
 * Deve ser gravado por quem monta o contexto, no mesmo momento, uma linha por chamada ao modelo.
 */
export interface MontagemDeContexto {
  traceId: string;
  /** A chamada ao modelo que recebeu esta montagem (liga ao `requestBody` real). */
  llmCallId: string;
  montadoEm: string;
  orcamento: { limiteDeTokens: number; tokensUsados: number };
  fontes: FonteDeContexto[];
  memorias: MemoriaUsada[];
  /** Tudo que foi candidato e NÃO entrou, com o motivo. */
  deFora: ItemDeFora[];
  errosDeLeitura: ErroDeLeitura[];
}

export type TipoDeFonte =
  | 'prompt_base'
  | 'regras_da_unidade'
  | 'base_de_conhecimento'
  | 'historico_da_conversa'
  | 'campos_do_lead'
  | 'agenda'
  | 'memoria'
  | 'ferramentas';

export interface FonteDeContexto {
  id: string;
  tipo: TipoDeFonte;
  /** Nome legível («Regras da unidade», «Base: valores»). Nunca conteúdo de paciente. */
  rotulo: string;
  /** De onde veio (tabela, arquivo ou serviço), para quem for investigar. */
  origem: string;
  /** Ordem em que entrou no prompt (0 = primeiro). */
  posicao: number;
  caracteres: number;
  tokensEstimados: number;
  /** Versão ou hash do conteúdo naquele momento (para saber se o texto mudou entre duas execuções). */
  versao: string | null;
}

export interface MemoriaUsada {
  id: string;
  tipo: 'licao' | 'preferencia_do_paciente' | 'fato_da_conversa' | 'conhecimento';
  /** Trecho que entrou (mascarado). */
  conteudo: string;
  /** Relevância de 0 a 1 que decidiu a entrada, quando a busca é por similaridade. */
  pontuacao: number | null;
  tokensEstimados: number;
}

export type MotivoDeExclusao =
  | 'limite_de_tokens'
  | 'menos_relevante'
  | 'duplicado'
  | 'desligado_na_unidade'
  | 'erro_de_leitura';

export interface ItemDeFora {
  fonteId: string | null;
  tipo: TipoDeFonte;
  rotulo: string;
  motivo: MotivoDeExclusao;
  tokensEstimados: number;
}

export interface ErroDeLeitura {
  fonteId: string | null;
  rotulo: string;
  mensagem: string;
  /** A resposta seguiu sem essa fonte? (`true` = degradou em silêncio, o caso mais perigoso.) */
  seguiuSemEla: boolean;
  ocorridoEm: string;
}

/**
 * PROPOSTO — radar de erros.
 * GET /api/central-ia/erros/radar?unitId=&canal=&de=&ate=&tipo=  → RadarDeErros
 *
 * O backend já tem a matéria-prima: `lib/radar-erros.ts` (CATEGORIAS, por título de passo e por `ia_decision`)
 * e `system_logs`. Falta expor agrupado, com tendência e uma execução de exemplo por grupo.
 * `tipo` usa o `id` de `CATEGORIAS` do radar (ex.: `bastidor_bloqueado`), mais os tipos técnicos abaixo.
 */
export interface RadarDeErros {
  de: string;
  ate: string;
  totais: { ocorrencias: number; grupos: number; novosNaJanela: number; execucoesAfetadas: number };
  grupos: GrupoDeErro[];
}

export type FamiliaDeErro = 'modelo' | 'ferramenta' | 'integracao' | 'saida_bloqueada' | 'contexto' | 'outro';

export interface GrupoDeErro {
  /** Impressão digital estável do erro (tipo + trecho normalizado da mensagem). */
  id: string;
  /** `id` da categoria do radar, quando o erro cai numa; senão o tipo técnico. */
  tipo: string;
  familia: FamiliaDeErro;
  titulo: string;
  ocorrencias: number;
  primeiraVez: string;
  ultimaVez: string;
  estado: 'novo' | 'recorrente' | 'em_queda';
  clinicasAfetadas: Array<{ unitId: string; slug: string; ocorrencias: number }>;
  /** Série diária para a miniatura de tendência. */
  porDia: Array<{ dia: string; ocorrencias: number }>;
  /** Uma execução de exemplo, para abrir na Linha do tempo. */
  exemploDeExecucaoId: string | null;
  /** O que provavelmente é (a mesma frase do campo `provavel` do radar). */
  provavel: string | null;
}

/**
 * PROPOSTO — modelos de MENSAGEM (não são modelos de IA): os textos prontos que a clínica envia, por clínica e por caixa.
 *
 * GET /api/central-ia/modelos-de-mensagem?unitId=&inboxId=&origem= → `{ modelos: ModeloDeMensagem[] }`
 * GET /api/central-ia/modelos-de-mensagem/uso?unitId=&inboxId=&de=&ate=&threadId= → `{ usos: UsoDeModeloNoAtendimento[] }`
 *
 * Hoje esses textos moram em lugares diferentes: templates da Meta (conta do WhatsApp Business), respostas prontas
 * (tabela `message_templates`: nome, palavras-gatilho e texto), a confirmação fixa e a mensagem fixa da unidade (colunas
 * da unidade) e a régua de lembretes. Falta uma fonte única que a tela possa ler. O CUSTO e o uso por modelo de IA ficam
 * só na Visão geral (`/api/llm-calls`, parte A); nada disso entra aqui.
 */
export type OrigemDoModeloDeMensagem = 'meta' | 'resposta_pronta' | 'confirmacao_fixa' | 'mensagem_fixa_da_unidade' | 'regua';

export interface ModeloDeMensagem {
  id: string;
  origem: OrigemDoModeloDeMensagem;
  unitId: string;
  /** Caixa (número de WhatsApp) em que o modelo vale. `null` = vale em todas as caixas da clínica. */
  inboxId: string | null;
  nome: string;
  /** Código do idioma (`pt_BR`). Só os templates da Meta têm; os demais são sempre texto livre em português. */
  idioma: string | null;
  /** Categoria na Meta (`UTILITY`, `MARKETING`, `AUTHENTICATION`). `null` fora da Meta. */
  categoria: string | null;
  /** Situação da aprovação na Meta. `null` fora da Meta. */
  statusNaMeta: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED' | 'DISABLED' | null;
  /** O texto, com as variáveis ainda no lugar (`{{1}}`, `{{nome}}`). */
  corpo: string;
  /** Variáveis do texto, na ordem, com o que cada uma recebe. */
  variaveis: Array<{ nome: string; descricao: string | null }>;
  /** Para que serve (texto livre da equipe): «confirmar consulta», «cobrar sinal»... */
  finalidade: string | null;
  /** A IA pode escolher este modelo sozinha? `false` = só uma regra fixa ou uma pessoa envia. */
  liberadoParaIa: boolean;
  /** Mudanças registradas (criação, edição de texto, aprovação, rejeição, liberação para a IA), da mais recente para a mais antiga. */
  eventos: Array<{ em: string; tipo: 'criado' | 'texto_editado' | 'aprovado_na_meta' | 'rejeitado_na_meta' | 'liberado_para_ia' | 'retirado_da_ia'; por: string | null }>;
}

/**
 * PROPOSTO — o que a IA fez com os modelos de mensagem NUM atendimento (uma execução). Responde: quais ela considerou, qual
 * escolheu e por quê, se havia um aplicável que ignorou, e se o envio foi barrado (e por quê).
 */
export interface UsoDeModeloNoAtendimento {
  executionId: string;
  threadId: string;
  em: string;
  /** Modelos que ela olhou antes de decidir. */
  considerados: Array<{ modeloId: string; aplicavel: boolean; motivo: string | null }>;
  /** O que foi enviado. `null` = nenhum modelo (texto livre ou nada). */
  escolhidoId: string | null;
  /** A justificativa que a IA registrou para a escolha. */
  justificativa: string | null;
  /** Havia modelo aplicável e a IA não usou? Preenche o item da lista que ela ignorou. */
  aplicavelIgnoradoId: string | null;
  /** O envio foi barrado? (janela de 24 h da Meta fechada, template não aprovado, regra da unidade...) */
  envioBloqueado: boolean;
  motivoDoBloqueio: string | null;
}

/**
 * PROPOSTO — núcleo da IA (o que está valendo agora, por versão).
 * GET /api/central-ia/nucleo?unitId= → NucleoDaIa
 */
export interface NucleoDaIa {
  versaoDoPrompt: { id: string; hash: string; atualizadaEm: string };
  modeloPrincipal: string;
  ferramentas: Array<{ nome: string; ligada: boolean; chamadas7d: number; falhas7d: number }>;
  guardas: Array<{ id: string; nome: string; estado: 'ligado' | 'seco' | 'desligado'; barrouNos7d: number }>;
}

/**
 * PROPOSTO — painel por clínica.
 * GET /api/central-ia/clinicas → `{ clinicas: SaudeDaClinica[] }`
 */
export interface SaudeDaClinica {
  unitId: string;
  slug: string;
  nome: string;
  canais: string[];
  iaPausada: boolean;
  ultimaExecucaoEm: string | null;
  execucoes24h: number;
  falhas24h: number;
  custo24hUsd: number;
}

/**
 * PROPOSTO — avaliação (conjuntos de teste e rodadas).
 * GET  /api/central-ia/avaliacao/conjuntos            → `{ conjuntos: ConjuntoDeAvaliacao[] }`
 * GET  /api/central-ia/avaliacao/rodadas?conjuntoId=  → `{ rodadas: RodadaDeAvaliacao[] }`
 * POST /api/central-ia/avaliacao/rodadas { conjuntoId, versaoDoPrompt? } → RodadaDeAvaliacao (estado `na_fila`)
 * O POST é a ÚNICA escrita proposta (dispara custo de modelo): exige confirmação explícita na tela.
 */
export interface ConjuntoDeAvaliacao {
  id: string;
  nome: string;
  casos: number;
  criadoEm: string;
}
export interface RodadaDeAvaliacao {
  id: string;
  conjuntoId: string;
  versaoDoPrompt: string;
  estado: 'na_fila' | 'rodando' | 'concluida' | 'falhou';
  criadaEm: string;
  concluidaEm: string | null;
  casosPassaram: number;
  casosFalharam: number;
  /** Nota média 0 a 1 (juiz), null enquanto não terminou. */
  notaMedia: number | null;
  custoUsd: number;
}
