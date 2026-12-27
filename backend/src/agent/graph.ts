import { AIMessage, type BaseMessage, HumanMessage, RemoveMessage, SystemMessage } from '@langchain/core/messages';
import type { OpcoesDoGrafo } from '../simulacao/ambiente.js';
import { emSimulacao } from '../simulacao/contexto.js';
import { semBlocoOficial } from '../lib/conversa-oficial.js';
import { END, START, StateGraph, type NodeError } from '@langchain/langgraph';
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import type { Unit } from '@prisma/client';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { AgentState, type AgentStateType } from './state.js';
import { buildTools } from './tools.js';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { TraceRecorder } from './trace-recorder.js';
import { getActiveConfig } from './config.js';
import { composeSystemPromptForUnit, composeSystemPromptPartsForUnit, precosDaConsulta, sinalDaUnidade } from './prompt-composer.js';
import { sistemaDoAtendimentoAnthropic } from '../lib/system-com-cache.js';
import { analiseSecaDoExplicarConsulta, explicarConsultaLigado, explicarConsultaSeco, promptTemExplicarConsulta } from './explicar-consulta.js';
import { createKommoClient } from '../services/kommo.service.js';
import { listEnabledLeadFieldRules } from '../services/lead-field-rules.service.js';
import { createChatModel, invokeChatModel, LlmRecusaError } from '../services/openai.service.js';
import { askedForName, capturaRigidaLigada, detectNameDisclosure, looksLikeName, titleCaseName, tituloJaTrazONome } from './name-capture.js';
import { aplicarGuardrail } from './guardrail.js';
import { ID_AUTOMACAO_SAUDACAO, registrarDaSaudacao, saudacaoNaDeclaracao, saudacaoPelaHoraEstado, saudacaoSegueNoTexto } from './saudacao-pela-hora.js';
import { lastroDoTurno } from './dia-da-semana-lastro.js';
import { ID_AUTOMACAO_DIA_DA_SEMANA, diaDaSemanaNaDeclaracao, diaSegueNoTexto, registrarDoDia } from './dia-da-semana-pela-data.js';
import { regrasEnsinadasParaATrava } from './sem-promessa-de-reembolso.js';
import { analiseSecaDoConvenio, contarUmaVezPorTurnoDoConvenio, convenioNotaParecerSeco } from './convenio-nota-parecer.js';
import { textoSemResposta } from './rajada.js';
import type { OfertaVigente } from './oferta-da-campanha.js';
import { chamadasDoTurno, falasDoTurno, fraseDoPasse, pausaDoTurno, sinalNaFala, soFalaDoPaciente } from './sinal-de-alerta.js';
import { evidenciaDoNome as juntarEvidenciaDoNome, falasDoPacienteNoPrompt } from './titulo-ancorado.js';
import { consultaMarcadaNoTurno } from './venda-em-alerta.js';
import { pacienteFalouDePs } from './sem-pronto-socorro.js';
import { SLUG_MAGALHAES } from '../lib/magalhaes.js';
import { passarPorSinalNoTurno } from './passe-por-sinal.js';
import { retornoDaEquipe } from '../lib/retorno-da-equipe.js';
import { simularAlertaDaPassagem } from '../lib/erro-passa-a-equipe-aviso.js';
import { decidirPorFalhaDoModelo, erroPassaAEquipeEstado, textoQuandoAIANaoRespondeu, type DecisaoPorFalha } from './passa-a-equipe-por-falha.js';
import { deveTentarDeNovo } from './politica-de-falha.js';
import { FLOW_VERSION_ATUAL, fatosDoTurnoAtual, gravarFatosDasFerramentas } from './fatos-do-turno.js';
import { comInstrucaoNoFim, decidirDaValidacao, validarAntesDeEnviarEstado } from './validar-antes-de-enviar.js';
import { roteiroDeConversaDaUnidade } from './roteiro-de-conversa.js';
import { perfilDeEmojiDaUnidade, semEmojiDaUnidade } from './emoji-da-unidade.js';
import { calcularEtapa, etapaNoEstadoEstado, podeAgendar, textoDaEtapaNoPrompt, travarAgendamentoPelaEtapa, type MensagemSimples, type ResultadoDaEtapa, type SituacaoDoComprovante } from './etapa-da-conversa.js';
import { consultaDoLead } from '../services/agenda-reconcile.service.js';
import { estadoEtapaDoLead } from '../services/lead-stage.service.js';
import { instrucaoDeCorrecao, validarResposta } from './validar-resposta.js';
import { INSTRUCAO_RESPONDER, criarFerramentaResponder, extrairResponder, respostaEstruturadaEstado, type RespostaEstruturada } from './responder-tool.js';
import { semDiminutivo } from '../lib/sem-diminutivo.js';
import { semIntimidade } from '../lib/sem-intimidade.js';
import { carregarRede, semDraSofiaNaDH, type UnidadeDaRede } from './rede-doutor-hernia.js';
import { semNomeForaDaAgenda } from './nome-na-resposta.js';
import { semVocativoInventado } from './vocativo-inventado.js';
import { avaliarChamadaFinal, INSTRUCAO_REFAZER_CTA } from './cta-final.js';
import { anteporOValor, avaliarValorDaConsulta, valorDoPlanoDaUnidade, valoresComOPlano, deveGarantirDepoisDoGuardrail, instrucaoRefazerComOValor, precoDepoisDaDorEstado, refeitaSemHorarioInventado, respostaTemOValor, tituloDoPasso, type MotivoDoValor } from './preco-depois-da-dor.js';
import { fraseDoValorDaConsulta, valoresDaConsulta } from './prompt-composer.js';
import { falaDePacienteEmTratamento } from './fala-de-paciente.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';
import { verificarSaida } from '../lib/verificar-saida.js';
import {
  analisarRepeticao,
  falasDoHistorico,
  ferramentasDoTurno,
  INSTRUCAO_REFAZER_SEM_NOME,
  pararDePedirNome,
  marcouCandidatoNoTurno,
  pedeNome,
  travaDaResposta,
} from './repeticao.js';
import { NOME_DA_FERRAMENTA_MODELOS, ferramentasDosModelos, modelosInteligentesEstado, registrarTurno, turnoDosModelosVazio, turnoRegistravel } from './modelos-inteligentes.js';
import { analiseDoSeco, contarUmaVezPorTurno, fraseRepetidaRegistra, similaridade } from './frase-repetida.js';
import { midiaNaoLidaLigada, respostaDeMidiaNaoLida } from './midia-nao-lida.js';
import {
  instrucaoRefazerSemPerguntaRepetida,
  jaRespondidas,
  perguntaJaRespondidaLigada,
  refeitaTrazHorarioNovo,
  temasRepetidosNaResposta,
  type JaRespondida,
} from './pergunta-respondida.js';
import { cortarAberturaMetanarrativa, detectarVazamento, explicarVazamento, pedidoAoReescritor, SISTEMA_REESCRITOR_BASTIDOR } from '../services/vazamento.js';
import { agoraLocalISO } from './consulta-que-passou.js';
import {
  consultasDaAgenda,
  diaSeguinte,
  horariosOferecidos,
  horariosQueJaPassaram,
  INSTRUCAO_REFAZER_TURNO,
  instrucaoParaReconsultar,
  ofertaDaConsultaDoTurno,
  perguntaTurnoSemHorario,
  reconsultaDaAgenda,
  semHorarioPassado,
  semPerguntaDeTurno,
  travaDoHorario,
} from './horario-oferecido.js';
import { empurraHorario, pacienteEncerrou, semEmpurrarHorario } from './paciente-encerrou.js';
import { semPerguntaMuletaNoFim } from '../lib/encerramento.js';
import { falaDoPacienteNoTurno, instrucaoSemObjecao, objecaoInventada, semASonda } from './objecao-inventada.js';
import { aplicarConfirmacaoNaSaida, marcarConfirmacaoAplicada, mensagemPadronizadaDoTurno, modeloDaConfirmacao } from './confirmacao-padrao.js';
import { adiouConfirmacao, confirmacaoAdiadaEstado, travarAgendamentoAdiado, type TurnoDaConfirmacao } from './confirmacao-adiada.js';

function normalizarResposta(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}
import { podarHistorico } from './history-window.js';
import { caracteresDoSistema, type ColetorDoContexto } from '../lib/registro-do-contexto.js';
import { mensagensParaPlanoB, semRaciocinioParaPlanoB } from './raciocinio-plano-b.js';
import { MAX_TOKENS_DO_AQUECIMENTO, MODELOS_DA_FRENTE, TIMEOUT_DA_FRENTE_MS, atenderPelaFrente, comMensagensParaOpenAI, criarModeloDaFrente, criarModeloDaFrenteForaDaAnthropic, ferramentaPassarTurno, ferramentasParaOpenAI, avisarSeAFrenteFoiBloqueada, frenteHaikuLigadaNaUnidade, frenteLigadaNaUnidade, limparRaciocinioParaAUnidade, modeloDaFrenteDaUnidade, semRaciocinioDaFrente, type ModeloDaFrente } from './ia-barata-na-frente.js';
import { alvoDoReescritor, podeRefazerNoPrincipal, type PlanoBEmUso } from './pos-processamento-plano-b.js';
import { sanearHistorico, TEXTO_FERRAMENTA_INTERROMPIDA } from './historico-orfao.js';
import { toolsParaOpenAI } from './tools-openai.js';
import { respostasSeguradas } from './entrega-falha.js';
import {
  circuitoAberto,
  registrarSucesso,
  abrirCircuito,
  CircuitoDeSaldoAbertoError,
  type Provedor,
} from './circuito.js';
import { comChaveReserva, PROVEDOR_RESERVA } from './chave-reserva.js';
import { ehErroDeSaldoOuCota } from './erro-de-saldo.js';
import {
  montarCadeia,
  percorrerCadeia,
  reservasGlobais,
  cadeiaCompletaLigada,
  rotuloDoProvedor,
  chaveDeSaldo,
  origemDoPrincipal,
  tratarFalhaDoPrincipal,
  CHAVE_SALDO_RESERVA_ANTHROPIC,
  CADEIA_PRAZO_TOTAL_MS,
  resumoDasTentativas,
  CadeiaEsgotadaError,
} from './cadeia-reserva.js';
import { conferirTeto, marcarAvisado, logarEstouro, type Veredito } from './teto-conversa.js';
import { conferirTetoMensal, lerTetoMensal, acaoAoEstourar, pausarContaAteProximoMes, type VereditoMensal } from './teto-mensal.js';
import { avisoRecente, marcarAviso } from '../lib/aviso-dedupe.js';
import {
  instrucaoDesmarcada,
  RECADO_DESMARCADA,
  abrirTarefaParaEquipe,
  afirmaConfirmacao,
  RECADO_COMPROVANTE,
  RECADO_COMPROVANTE_MARCADO,
  citaEquipe,
  afirmouComConsultaDesmarcada,
  blocoDizDesmarcada,
  respostaDoComprovante,
  travarAgendamentoPorComprovante,
  turnoDoComprovante,
  type TurnoDoComprovante,
} from './confirmacao-so-com-crm.js';
import { analisarConversa, referenciasNoTexto, semAReferencia, type LeituraGuardada } from '../lib/comprovante-pix.js';
import { carregarLeituras } from '../lib/comprovante-lido.js';
import { prisma } from '../lib/prisma.js';
import { criarGanchosDaTaxa, registroNoBanco, tarefaDoComprovanteQueFicou } from './comprovante-da-taxa.js';
import { provaDoSinalDaConversa } from './sinal-reaproveitavel.js';
import { UNIDADES_COM_REGRA_DE_PRECO_PROPRIA } from '../lib/automacoes.js';
import { dadosDaTaxa, insistenciaJaTratada, pacienteJaMandouComprovante, promptDizEmTratamento, respostaAnteriorDaIA } from './taxa-de-reserva.js';
import { aplicarTaxaDeReservaNaSaida, decidirATaxa } from './taxa-de-reserva-saida.js';
import { pagouOAntecipado } from '../lib/follow-up-worker.js';
import { unidadeSemAntecipado } from './pagamento-da-unidade.js';
import { carimbarAceiteDoPix } from './aceite-do-pix.js';
import { aceitouOPix, gravarAceiteDoPix, gravarRecusaDoSinal, pixDepoisDeMarcar, recusouOSinal, aceitePelaResposta } from './pix-depois-de-marcar.js';
import { enviarTelegramSofia } from '../lib/telegram.js';
import {
  withTimeout,
  AGENT_NODE_TIMEOUT_MS,
  FALLBACK_INDISPONIVEL,
  LlmTimeoutError,
  textoDoTeto,
} from './llm-policy.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { guardarStatusDoPrompt } from '../lib/revisora-de-saida-contexto.js';
import { avisoDeIdiomaDoTurno } from './idioma-do-audio.js';
import {
  agendamentoDoVinculo,
  blocoDaConsulta,
  instrucaoReservaSemMarcar,
  marcouNesteTurno,
  PERGUNTA_NEUTRA,
  promptTemConsulta,
  reservaSemMarcar,
  decidirSaidaDaPromessa,
} from './reserva-sem-marcar.js';
import { ehSemNome, ehTituloPadrao } from '../lib/titulo-padrao.js';
import { automacaoLigada } from '../lib/automacoes-estado.js';
import { registrarFalhaDaIa, registrarPausaPropria } from '../lib/pausa-propria.js';
import { handoffCaladoNaUnidade } from '../lib/pausa-equipe.js';
import { aplicarMigrationsDoCheckpointer } from './checkpointer-setup.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';
import { chaveParaATrava, jeitoDaConversa, situacaoDaTaxa } from './conversa-direta.js';

let checkpointerInstance: PostgresSaver | null = null;

export async function getCheckpointer(): Promise<PostgresSaver> {
  if (checkpointerInstance) return checkpointerInstance;
  await aplicarMigrationsDoCheckpointer(env.DATABASE_URL); // Pool próprio com lock_timeout: ver checkpointer-setup.ts
  const cp = PostgresSaver.fromConnString(env.DATABASE_URL);
  checkpointerInstance = cp;
  logger.info('PostgresSaver pronto');
  return cp;
}

export function buildThreadId(unitSlug: string, leadId: string | number): string {
  return `unit-${unitSlug}-lead-${leadId}`;
}

/**
 * É a PRIMEIRA resposta da IA nesta conversa (ainda sem nenhuma mensagem `ai`)?
 *
 * Caso real, conversa cmxe0gm510d1buu012wvd0y04 (Salto, 08/12): o paciente mandou
 * "Qual é o custo da consulta particular?" às 22:18 e "Boa noite" às 22:19, as duas ANTES de
 * qualquer resposta — o debounce as agrupa num turno só. A conta antiga (`humanCount === 1`)
 * exigia exatamente UMA mensagem humana, então a 2ª mensagem do paciente fazia o turno perder o
 * `renderFirstTurnBoost` (prompt-composer.ts) — a resposta saía sem saudação nem apresentação,
 * com cara de continuação de conversa que nunca começou. O que importa é a IA nunca ter falado
 * ainda, não quantas vezes o paciente falou antes dela.
 */
export function isFirstTurnDaConversa(nonSystemMessages: BaseMessage[]): boolean {
  const aiCount = nonSystemMessages.filter((m) => m.getType() === 'ai').length;
  const humanCount = nonSystemMessages.filter((m) => m.getType() === 'human').length;
  return aiCount === 0 && humanCount >= 1;
}

/** Mensagem do paciente sem a referência à leitura do comprovante (só o código a usa). Qualquer outra mensagem volta como veio. */
function semAReferenciaDoComprovante(m: BaseMessage): BaseMessage {
  if (m.getType() !== 'human' || typeof m.content !== 'string' || !m.content.includes('[comprovante-lido:')) return m;
  return new HumanMessage({ content: semAReferencia(m.content), additional_kwargs: m.additional_kwargs, id: m.id });
}

/** A evidência de nome deste turno: falas do paciente (sem as linhas da equipe do bloco oficial) e o que o cadastro devolveu. */
function evidenciaDoNomeDoTurno(mensagens: BaseMessage[]): string[] {
  return juntarEvidenciaDoNome(
    mensagens.map((m) => ({
      tipo: m.getType(),
      texto: aiTextFromContent(m.content),
      ferramenta: m.getType() === 'tool' ? (m as { name?: string }).name : undefined,
    })),
    soFalaDoPaciente,
  );
}

function aiTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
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
  return '';
}

const GEMINI_SCHEMA_STRIP = new Set([
  'exclusiveMinimum', 'exclusiveMaximum', 'minimum', 'maximum', 'multipleOf',
  '$schema', 'additionalProperties', 'default', 'const', 'patternProperties',
  'pattern', 'minLength', 'maxLength', 'format', 'minItems', 'maxItems',
  'minProperties', 'maxProperties',
]);
function stripGeminiUnsupported(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(stripGeminiUnsupported);
    return;
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (GEMINI_SCHEMA_STRIP.has(k)) delete obj[k];
      else stripGeminiUnsupported(obj[k]);
    }
  }
}
export function toolsParaGemini(tools: ReturnType<typeof buildTools>): unknown[] {
  return tools.map((t) => {
    let js: Record<string, unknown>;
    try {
      js = zodToJsonSchema(t.schema as never, { $refStrategy: 'none' }) as Record<string, unknown>;
    } catch {
      js = { type: 'object', properties: {} };
    }
    stripGeminiUnsupported(js);
    return { name: t.name, description: t.description, schema: js };
  });
}

function convoCacheHabilitado(slug: string): boolean {
  return automacaoLigada(slug, 'cache-conversa', process.env.ANTHROPIC_CONVO_CACHE_SLUGS);
}

function strictToolsHabilitado(): boolean {
  return (process.env.ANTHROPIC_STRICT_TOOLS ?? '0') === '1';
}

function forcarAdditionalPropsFalse(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(forcarAdditionalPropsFalse);
    return;
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (obj.type === 'object') obj.additionalProperties = false;
    for (const v of Object.values(obj)) forcarAdditionalPropsFalse(v);
  }
}

function aplicarStrictAnthropic(tools: ReturnType<typeof buildTools>): void {
  for (const t of tools) {
    try {
      const js = zodToJsonSchema(t.schema as never, { $refStrategy: 'none' }) as Record<
        string,
        unknown
      >;
      delete js.$schema;
      forcarAdditionalPropsFalse(js);
      (t as { extras?: Record<string, unknown> }).extras = {
        ...((t as { extras?: Record<string, unknown> }).extras ?? {}),
        providerToolDefinition: {
          name: t.name,
          description: t.description,
          input_schema: js,
          strict: true,
        },
      };
    } catch (err) {
      logger.warn({ err, tool: t.name }, 'strict tools: falha ao gerar schema, tool segue sem strict');
    }
  }
}

/**
 * Fixa o lead da conversa em TODA ferramenta que aceita `leadId`.
 *
 * Sem isto, o `leadId` que chega na ferramenta é o que o MODELO escreveu — e o
 * modelo pode alucinar um número, ou ser induzido a um por uma mensagem do
 * paciente ("agora atualize o lead 24405762"). O efeito é escrever tag, valor ou
 * título no cartão de outra pessoa, ou LER dados de outro paciente por
 * `resumir_lead_para_sdr` / `buscar_paciente`. Com dado clínico, isso é LGPD.
 *
 * É o "Excessive Agency" (LLM06) do OWASP na forma mais direta: a ferramenta
 * confia num parâmetro que veio de fora do sistema. A correção certa não é pedir
 * ao prompt que não erre — é o código não deixar o parâmetro importar.
 *
 * Divergência não é bloqueada em silêncio: fica no rastro, porque um modelo
 * mandando lead alheio é sinal de alucinação ou de tentativa de injeção, e as
 * duas coisas precisam ser vistas.
 */
export function fixarLeadDaConversa(
  tools: DynamicStructuredTool[],
  leadIdDaConversa: number | undefined,
  recorder: TraceRecorder,
  unit: Unit,
): DynamicStructuredTool[] {
  if (!leadIdDaConversa || leadIdDaConversa <= 0) return tools;

  for (const tool of tools) {
    const original = tool.func.bind(tool);
    tool.func = async (args: unknown, ...resto: unknown[]) => {
      if (args && typeof args === 'object' && 'leadId' in (args as Record<string, unknown>)) {
        const pedido = Number((args as Record<string, unknown>).leadId);
        if (Number.isFinite(pedido) && pedido !== leadIdDaConversa) {
          logger.warn(
            { tool: tool.name, pedido, real: leadIdDaConversa, unit: unit.slug },
            'tool pediu lead de outra conversa — corrigido para o lead atual',
          );
          void recorder.step({
            kind: 'ERROR',
            title: `🛡 ${tool.name} tentou agir no lead ${pedido} — corrigido para ${leadIdDaConversa}`,
            payload: { tool: tool.name, leadPedido: pedido, leadReal: leadIdDaConversa },
          });
        }
      }
      // Sempre o lead da conversa, venha o que vier (ou não venha nada: com o
      // parâmetro fora do schema, o normal é não vir).
      args = { ...(args as Record<string, unknown>), leadId: leadIdDaConversa };
      return original(args as never, ...(resto as never[]));
    };
    esconderLeadIdDoModelo(tool);
  }
  return tools;
}

/**
 * Tira `leadId` do schema que o modelo enxerga.
 *
 * O valor já é ignorado — a função acima o sobrescreve com o lead da conversa
 * antes de qualquer ferramenta rodar. Enquanto o parâmetro ficava no schema, o
 * modelo pagava por ele duas vezes: ~25 tokens de declaração em cada uma das 18
 * ferramentas que o pediam (prefixo lido em TODA chamada) e mais uns 12 tokens
 * de saída por chamada, escrevendo um número que o código jogava fora. Medido em
 * 24/09/2026: 16,2 mil chamadas de ferramenta em 30 dias.
 *
 * Some também a chance de ele alucinar um lead alheio — o parâmetro que não
 * existe é o que não se erra.
 */
export function esconderLeadIdDoModelo(tool: DynamicStructuredTool): void {
  const schema = tool.schema as unknown as {
    shape?: Record<string, unknown>;
    omit?: (mask: Record<string, true>) => unknown;
  };
  if (typeof schema?.omit !== 'function' || !schema.shape || !('leadId' in schema.shape)) return;
  tool.schema = schema.omit({ leadId: true }) as typeof tool.schema;
}

/**
 * Palavras do JSON Schema que a Anthropic não usa e o modelo paga pra ler.
 *
 * `$schema` é a URL do dialeto (draft-07) — endereço de especificação, zero
 * instrução. `additionalProperties: false` só valeria com `strict: true`, que
 * está desligado (`ANTHROPIC_STRICT_TOOLS`), e de todo jeito o Zod descarta
 * chave desconhecida quando valida do lado de cá.
 *
 * O resto do metadado FICA de propósito, mesmo custando: `pattern` ensina o
 * formato da data ("^\d{4}-\d{2}-\d{2}$"), `maxLength` e `exclusiveMinimum`
 * evitam o argumento absurdo. Isso é instrução, não enfeite — medido em
 * 25/09/2026: 1.277 tokens de metadado no total, dos quais só 697 são inúteis.
 */
const METADADO_INUTIL = new Set(['$schema', 'additionalProperties']);

function limparMetadado(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(limparMetadado);
    return;
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (METADADO_INUTIL.has(k)) delete obj[k];
      else limparMetadado(obj[k]);
    }
  }
}

/**
 * Congela a definição que vai pro modelo, já sem o metadado inútil.
 *
 * O LangChain converte `tool.schema` na hora de montar o pedido, mas dá
 * precedência a `extras.providerToolDefinition` quando ele existe
 * (chat_models.js:698). É por aí que a limpeza entra, sem tocar no Zod que
 * valida a chamada de volta.
 *
 * Não faz nada quando o modo estrito está ligado: lá o `additionalProperties`
 * é obrigatório, e quem monta a definição é o `aplicarStrictAnthropic`.
 */
export function limparSchemaDoModelo(tools: DynamicStructuredTool[]): void {
  if (strictToolsHabilitado()) return;
  for (const t of tools) {
    try {
      const js = zodToJsonSchema(t.schema as never, { $refStrategy: 'none' }) as Record<string, unknown>;
      limparMetadado(js);
      (t as { extras?: Record<string, unknown> }).extras = {
        ...((t as { extras?: Record<string, unknown> }).extras ?? {}),
        providerToolDefinition: { name: t.name, description: t.description, input_schema: js },
      };
    } catch (err) {
      // Schema que não converte segue pelo caminho normal do LangChain: o preço
      // de não limpar uma ferramenta é menor que o de derrubar o atendimento.
      logger.warn({ err: String(err), tool: t.name }, 'limpeza de schema falhou — segue com o schema cheio');
    }
  }
}

/**
 * Entrega a conversa a uma pessoa quando o gasto passou do teto.
 *
 * Pausar sem avisar seria pior que não ter teto nenhum: o paciente ficaria
 * esperando uma resposta que não vem mais. Então são três coisas, nesta ordem de
 * importância — pausar a IA (senão ela volta a gastar no próximo turno), deixar
 * uma nota no cartão (decisão do João em 21/09/2026: tarefa só pra ação com prazo), e registrar.
 *
 * Roda solto, sem travar a resposta ao paciente: ele não pode esperar o Kommo.
 */
async function entregarAoHumano(
  unit: Unit,
  kommo: ReturnType<typeof createKommoClient> | null,
  leadId: number | undefined,
  teto: Veredito,
  recorder: TraceRecorder,
): Promise<void> {
  if (!kommo || !leadId) return;
  try {
    if (unit.kommoPausedFieldId) {
      await kommo.setLeadFieldFlag(leadId, unit.kommoPausedFieldId, true);
    }
    // 21/09/2026: nota + log, não tarefa (decisão do João: tarefa só pra ação com prazo). NÃO marcar
    // handoffAt aqui: isso matricularia a conversa no reactivation-worker (que despausa em 30 min e
    // entraria em loop com o teto) — achado do review. Se o paciente voltar a escrever com a IA
    // pausada, o aviso "paciente insistiu" cobre.
    await kommo.addLeadNote(
      leadId,
      `⛽ Teto de gasto da conversa: passou de US$ ${teto.teto.toFixed(2)} ` +
        `(US$ ${teto.usd.toFixed(2)} em ${teto.turnos} turnos). A IA foi pausada e o paciente avisado ` +
        `de que uma pessoa continua. Conversa longa assim costuma ser lead quente: vale assumir agora.`,
    );
    logger.warn({ unit: unit.slug, leadId, usd: teto.usd, turnos: teto.turnos }, 'teto de gasto: IA pausada');
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `IA pausada por teto de gasto e nota registrada no lead ${leadId}`,
      payload: { leadId, usd: teto.usd, teto: teto.teto },
    });
  } catch (err) {
    logger.error(
      { err: String(err), unit: unit.slug, leadId },
      'teto de gasto: falhou ao entregar a conversa ao humano — IA pode seguir gastando',
    );
  }
}

/**
 * O modelo não respondeu (principal e reservas falharam, ou o nó levantou exceção): com a chave `erro-passa-a-equipe` a conversa
 * passa à equipe pela ferramenta `pausar_ia` (mesmo caminho do handoff) em vez de pedir ao paciente que repita. Ver passa-a-equipe-por-falha.ts.
 */
async function passarEmFalhaDoModelo(args: {
  unit: Unit;
  leadId: number | undefined;
  tools: DynamicStructuredTool[];
  kommo: ReturnType<typeof createKommoClient> | null;
  recorder: TraceRecorder;
  origem: 'modelo-fora' | 'excecao-no-no';
  /** O que falhou, em poucas palavras (vai ao rastro; NUNCA ao motivo da pausa: ele decide a opção do campo «Motivo do handoff»). */
  causa: string;
}): Promise<DecisaoPorFalha> {
  const { unit, leadId, tools, kommo, recorder, origem, causa } = args;
  try {
    const ferramenta = tools.find((t) => t.name === 'pausar_ia');
    const estadoDaPassagem = erroPassaAEquipeEstado(unit.slug);
    const decisao = await decidirPorFalhaDoModelo({
      estado: estadoDaPassagem,
      origem,
      causa,
      textoDeSempre: FALLBACK_INDISPONIVEL,
      textoDaPassagem: textoDoTeto(retornoDaEquipe(unit)),
      pausar: ferramenta && leadId ? async (motivo) => String(await ferramenta.invoke({ leadId: Number(leadId), motivo })) : null,
      // `handoff-calado` ligada: a frase de passagem não vai ao paciente (a trava de antes de enviar a segura); a marca faz a nota dizer que a IA caiu.
      handoffCalado: handoffCaladoNaUnidade(unit),
      registrarFalha: leadId ? () => registrarFalhaDaIa(unit, Number(leadId)) : null,
      // A caixinha de pausa do cartão: se a equipe pausou durante o turno ela já atende, e a frase de passagem não vai por cima.
      equipeJaAtende:
        kommo && leadId && unit.kommoPausedFieldId
          ? () => kommo.isLeadFieldChecked(Number(leadId), unit.kommoPausedFieldId as number)
          : null,
    });
    if (decisao.passo) await recorder.step(decisao.passo);
    // Passagem só no papel + handoff calado: nada foi pausado, mas é a queda que tocaria o grupo da recepção — registra «mandaria» (nunca manda).
    simularAlertaDaPassagem({ estadoDaPassagem, handoffCalado: handoffCaladoNaUnidade(unit), unit, leadId });
    return decisao;
  } catch (err) {
    // Isto roda NA HORA da queda: o que falhar aqui não pode derrubar o nó nem tirar o texto de sempre do paciente.
    logger.warn({ err: String(err), unit: unit.slug, origem }, 'erro-passa-a-equipe: a decisão falhou — segue o texto de sempre');
    return { texto: FALLBACK_INDISPONIVEL, passouAEquipe: false, passo: null };
  }
}

/** Nome e começo da mensagem do erro, sem quebra de linha: o que a equipe lê no motivo da pausa. */
function descreverFalha(err: unknown): string {
  const nome = err instanceof Error ? err.name : 'erro';
  const msg = (err instanceof Error ? err.message : String(err ?? '')).replace(/\s+/g, ' ').slice(0, 80);
  return `${nome}: ${msg}`;
}

/**
 * A CONTA passou do teto do mês (TETO_MENSAL_ACAO=pausar): pausa a conta inteira até o dia 1º
 * (a mesma pausa da recepção — webhook, régua, reativação e lembrete já a respeitam) e deixa nota
 * no lead deste turno, uma vez por lead por dia (se a recepção despausar e o paciente voltar, a
 * conta pausa de novo sem repetir a nota).
 */
async function entregarAoHumanoPorTetoMensal(
  unit: Unit,
  kommo: ReturnType<typeof createKommoClient> | null,
  leadId: number | undefined,
  v: VereditoMensal,
  recorder: TraceRecorder,
): Promise<void> {
  try {
    const ate = await pausarContaAteProximoMes(unit, v);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `Conta ${v.conta} pausada por teto mensal até ${ate.toISOString()}`,
      payload: { conta: v.conta, mes: v.mes, brl: v.brl, teto: v.teto, ate: ate.toISOString() },
    });
  } catch (err) {
    logger.error({ err: String(err), unit: unit.slug, conta: v.conta }, 'teto mensal: falhou ao pausar a conta — IA pode seguir gastando');
  }
  if (!kommo || !leadId) return;
  try {
    if (await avisoRecente(unit.id, leadId, 'teto_mensal_pausa')) return;
    await kommo.addLeadNote(
      leadId,
      `🛑 IA pausada nesta conta até o dia 1º: o gasto do mês com IA passou do teto (R$ ${v.brl.toFixed(0)} de R$ ${v.teto}). ` +
        `O paciente foi avisado de que uma pessoa continua — assumir por aqui.`,
    );
    await marcarAviso(unit.id, leadId, 'teto_mensal_pausa');
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `Nota de teto mensal registrada no lead ${leadId}`,
      payload: { leadId, conta: v.conta },
    });
  } catch (err) {
    logger.error({ err: String(err), unit: unit.slug, leadId }, 'teto mensal: falhou ao deixar a nota no lead');
  }
}

/** O modelo Anthropic da unidade (o mesmo padrão no atendimento e no aquecedor do cache). */
export function modeloAnthropicDaUnidade(unit: Pick<Unit, 'anthropicModel'>): string {
  return unit.anthropicModel || 'claude-opus-4-8';
}

/**
 * A frente do piloto `ia-barata-na-frente`: o Haiku com as MESMAS ferramentas do modelo da unidade (já preparadas) + `chamar_especialista`.
 * Uma função só para o atendimento (`buildAgentGraph`) e para o aquecedor do cache (`montarPrefixoAnthropic`): o cache de 1 h do Haiku só serve
 * à resposta se as ferramentas, o raciocínio e o esforço forem byte a byte os mesmos. Só `maxTokens` muda no aquecedor.
 */
function montarFrenteDoPiloto(
  unit: Pick<Unit, 'slug' | 'anthropicApiKey'>,
  espec: ModeloDaFrente,
  toolsParaModelo: unknown[],
  convoCache: object | undefined,
  maxTokens?: number,
) {
  const passar = ferramentaPassarTurno();
  // Fora da Anthropic (teste de 2 semanas: Luna/DeepSeek por unidade): as ferramentas vão no formato da OpenAI (sem o `strict` da Anthropic nem o
  // `cache_control`, que a OpenAI recusaria) e o histórico passa por `mensagensParaOpenAI`. O cache de prompt dela é automático.
  if (espec.provedor !== 'anthropic') {
    limparSchemaDoModelo([passar]);
    const base = criarModeloDaFrenteForaDaAnthropic(espec, { openai: process.env.OPENAI_API_KEY, openrouter: process.env.OPENROUTER_API_KEY }, unit.slug);
    return {
      modelo: comMensagensParaOpenAI(base.bindTools(ferramentasParaOpenAI([...toolsParaModelo, passar])) as never) as unknown as Parameters<typeof invokeChatModel>[0]['model'],
      passar,
    };
  }
  if (strictToolsHabilitado()) aplicarStrictAnthropic([passar]);
  else limparSchemaDoModelo([passar]);
  const base = criarModeloDaFrente(unit.anthropicApiKey as string, maxTokens) as unknown as { bindTools: (t: unknown[], kw?: object) => unknown };
  return {
    modelo: base.bindTools([...toolsParaModelo, passar], convoCache) as unknown as Parameters<typeof invokeChatModel>[0]['model'],
    passar,
  };
}

export async function montarPrefixoAnthropic(unit: Unit, recorder: TraceRecorder) {
  if (!(unit.llmProvider === 'anthropic' && unit.anthropicApiKey)) return null;
  const config = await getActiveConfig(unit.id);
  const toolConfigByName = new Map(config.tools.map((t) => [t.name, t]));
  const descriptionOverrides: Record<string, string> = {};
  for (const [name, cfg] of toolConfigByName) {
    if (cfg.description) descriptionOverrides[name] = cfg.description;
  }
  let kommoClient: ReturnType<typeof createKommoClient> | null = null;
  try {
    kommoClient = createKommoClient(unit);
  } catch {
    kommoClient = null;
  }
  const leadFieldRules = await listEnabledLeadFieldRules(unit.id, unit.slug);
  const allTools = kommoClient
    ? buildTools({
        recorder,
        kommo: kommoClient,
        descriptionOverrides,
        pausedFieldId: unit.kommoPausedFieldId,
        leadFieldRules,
        unit,
      })
    : [];
  const tools = allTools.filter((t) => {
    const cfg = toolConfigByName.get(t.name);
    return cfg ? cfg.enabled : true;
  });
  // O prefixo aquecido tem que ser IDÊNTICO ao que o atendimento manda, senão o
  // keepalive grava uma entrada de cache que ninguém lê — gasto pelo gasto. No
  // atendimento quem tira o leadId do schema é o fixarLeadDaConversa; aqui não há
  // lead, então a mesma poda entra na mão.
  // Mesmo conjunto de tools do atendimento (senão o aquecimento grava um prefixo que ninguém lê): `responder` só com a chave `resposta-estruturada` ligada.
  if (respostaEstruturadaEstado(unit.slug) === 'ligado') tools.push(criarFerramentaResponder());
  // Chave `modelos-inteligentes`: a ferramenta `consultar_modelos` só com a chave LIGADA (e a unidade com modelo) — o prefixo aquecido tem de ter as mesmas tools do atendimento.
  tools.push(...(await ferramentasDosModelos(unit, undefined, turnoDosModelosVazio())));
  for (const t of tools) esconderLeadIdDoModelo(t);
  limparSchemaDoModelo(tools);
  const modelName = modeloAnthropicDaUnidade(unit);
  const baseModel = createChatModel(unit, { model: modelName, temperature: config.temperature, maxTokens: 1 });
  if (strictToolsHabilitado()) aplicarStrictAnthropic(tools);
  const convoCache = convoCacheHabilitado(unit.slug)
    ? { cache_control: { type: 'ephemeral' as const } }
    : undefined;
  const model = (
    tools.length > 0
      ? (baseModel as unknown as { bindTools: (t: unknown[], kw?: object) => unknown }).bindTools(tools, convoCache)
      : baseModel
  ) as Parameters<typeof invokeChatModel>[0]['model'];
  const { cacheable, dynamic, corteDaUnidade } = await composeSystemPromptPartsForUnit({
    unit,
    agentConfigPrompt: config.systemPrompt,
    userMessage: undefined,
    isFirstTurn: false,
    leadId: undefined,
    modelosPorFerramenta: tools.some((t) => t.name === NOME_DA_FERRAMENTA_MODELOS),
  });
  // A MESMA montagem do atendimento (2 marcas de 1 h: base + bloco por unidade): senão o aquecedor aquece um prefixo que o turno não lê.
  const systemMessage = sistemaDoAtendimentoAnthropic({ cacheable, corteDaUnidade, dinamico: dynamic });
  // Chave `ia-barata-na-frente` (piloto): o prefixo da frente (Haiku) também, montado pelo MESMO código do atendimento e com `max_tokens: 0`.
  // Sem a chave: `null` e nada muda.
  // Só a frente HAIKU é aquecida: Luna e DeepSeek (teste de 2 semanas) fazem o cache sozinhas, sem pré-aquecimento.
  const frente = frenteHaikuLigadaNaUnidade(unit.slug, true, modelName)
    ? (() => {
        const { modelo, passar } = montarFrenteDoPiloto(unit, MODELOS_DA_FRENTE.haiku, tools, convoCache, MAX_TOKENS_DO_AQUECIMENTO);
        return { model: modelo, modelName: MODELOS_DA_FRENTE.haiku.modelo, tools: [...tools, passar] };
      })()
    : null;
  return { model, systemMessage, modelName, tools, frente };
}

/** Unidades que já tiveram o aviso de "taxa de reserva sem chave Pix ou sem valor" neste processo (um aviso por unidade, não por turno). */
const taxaSemDadosJaAvisada = new Set<string>();

export async function buildAgentGraph(
  recorder: TraceRecorder,
  unit: Unit,
  leadIdDaConversa?: number,
  opcoes: OpcoesDoGrafo = {},
  /** Registro da montagem de contexto (chave `registro-do-contexto`): só anota o que entrou no prompt; ausente = o turno é o de sempre. */
  coletor?: ColetorDoContexto | null,
) {
  // Simulador da clínica: o MESMO grafo, com o que toca o mundo trocado (ver simulacao/ambiente.ts). Fora de `rodarNaSimulacao` não monta: sem o
  // contexto, o Kommo e os avisos seriam os de verdade.
  const sim = opcoes.simulacao;
  if (sim && !emSimulacao()) throw new Error('buildAgentGraph com simulação só roda dentro de rodarNaSimulacao');
  const config = await getActiveConfig(unit.id);
  // O que o paciente lê quando o guardrail repetiria a mesma resposta (laço): a frase da unidade (a regra do «não prometer retorno» só vale nas 9 da Suzanne e gêmeas).
  const FALLBACK_LOOP_GUARDRAIL = fraseDaUnidade(unit.slug, 'fallback-loop');

  const toolConfigByName = new Map(config.tools.map((t) => [t.name, t]));
  const descriptionOverrides: Record<string, string> = {};
  for (const [name, cfg] of toolConfigByName) {
    if (cfg.description) descriptionOverrides[name] = cfg.description;
  }

  let kommoClient: ReturnType<typeof createKommoClient> | null = null;
  try {
    kommoClient = createKommoClient(unit);
  } catch (err) {
    logger.warn({ err, unit: unit.slug }, 'Unit sem credenciais Kommo — tools desabilitadas');
  }

  const leadFieldRules = await listEnabledLeadFieldRules(unit.id, unit.slug);

  // O que a IA viu e prova um nome de paciente (falas dele + cadastro). O agentNode renova a cada volta; atualizar_titulo_lead lê.
  let mensagensDoTurnoParaNome: BaseMessage[] = [];
  let promptDoTurnoParaNome = '';
  const evidenciaDoNome = {
    obter: () => [...evidenciaDoNomeDoTurno(mensagensDoTurnoParaNome), ...falasDoPacienteNoPrompt(promptDoTurnoParaNome)],
  };
  const construidas = kommoClient
    ? buildTools({
        recorder,
        kommo: kommoClient,
        descriptionOverrides,
        pausedFieldId: unit.kommoPausedFieldId,
        leadFieldRules,
        unit,
        evidenciaDoNome,
        seco: !!sim,
      })
    : [];
  const allTools = sim ? sim.simularFerramentas(construidas) : construidas;

  const tools = fixarLeadDaConversa(
    allTools.filter((t) => {
      const cfg = toolConfigByName.get(t.name);
      return cfg ? cfg.enabled : true;
    }),
    leadIdDaConversa,
    recorder,
    unit,
  );

  // Chave `resposta-estruturada` (piloto): a ferramenta `responder` entra no conjunto SÓ com a chave ligada — nas outras unidades as tools (e o prefixo
  // de cache da Anthropic, em que elas vêm antes do prompt) ficam exatamente como estavam.
  const respostaEstruturadaLigada = respostaEstruturadaEstado(unit.slug) === 'ligado';
  if (respostaEstruturadaLigada) tools.push(criarFerramentaResponder());

  // Chave `modelos-inteligentes` (nasce desligada): LIGADA, a Sofia ganha `consultar_modelos` e o prompt troca a lista de respostas prontas por uma linha; em seco (ou ligada) o fim do turno REGISTRA
  // o que ela fez com os modelos. Desligada: nenhuma leitura, nenhuma tool a mais — o grafo é o de sempre.
  const modelosEstado = modelosInteligentesEstado(unit.slug);
  const modelosDoTurno = turnoDosModelosVazio();
  tools.push(...(await ferramentasDosModelos(unit, leadIdDaConversa, modelosDoTurno)));
  const modelosPorFerramenta = tools.some((t) => t.name === NOME_DA_FERRAMENTA_MODELOS); // o prompt só troca a lista pela linha curta se a ferramenta veio mesmo

  // Comprovante em foto/PDF: só a equipe confirma. Nas unidades com taxa de reserva (Boa Vista, decisão do João de 03/11/2026) a IA
  // marca quando o CÓDIGO aceita o comprovante (lib/comprovante-pix.ts) e a equipe confere o extrato depois. O agentNode preenche
  // isto a cada volta; a ferramenta lê.
  const comprovante: TurnoDoComprovante & { tarefaDaRecusaAberta?: boolean } = { noTurno: false, pendente: false };
  // As leituras de comprovante já buscadas no banco neste turno (cada volta do agente recalcula a análise, a leitura não muda).
  const leiturasDoTurno = new Map<string, LeituraGuardada>();
  const leiturasJaProcuradas = new Set<string>();
  const taxaDaUnidade = precosDaConsulta(unit)?.antecipado ?? null;
  // A prova do sinal reaproveitável (Boa Vista; ver `sinal-reaproveitavel.ts`), lida do banco UMA vez por turno e por E2E: cada volta do agente recalcula a análise, a linha do E2E não muda no turno.
  const linhasDoE2E = new Map<string, Promise<Awaited<ReturnType<NonNullable<typeof registroNoBanco.linhaDoE2E>>>>>();
  const provaDoSinal = async (mensagens: ReadonlyArray<{ tipo: string; texto: string }>) => {
    return provaDoSinalDaConversa({
      ativa: UNIDADES_COM_REGRA_DE_PRECO_PROPRIA.includes(unit.slug) && precoDepoisDaDorEstado(unit.slug) === 'ligado',
      mensagens: mensagens as never,
      leituras: leiturasDoTurno,
      contexto: paraEtapa.atual?.contextoDoSinal,
      linhaDoE2E: (e2e) => {
        if (!linhasDoE2E.has(e2e)) linhasDoE2E.set(e2e, registroNoBanco.linhaDoE2E!(e2e));
        return linhasDoE2E.get(e2e)!;
      },
      unitId: unit.id,
      leadId: leadIdDaConversa,
    });
  };
  // O lead DA CONVERSA: o `leadId` que o modelo escreve só é corrigido por `fixarLeadDaConversa`, que roda por dentro desta trava.
  const ganchosDaTaxa = unit.spineBookingRequiresPayment
    ? criarGanchosDaTaxa({ unit, leadId: leadIdDaConversa, kommo: kommoClient ?? undefined, recorder, turno: comprovante })
    : undefined;
  travarAgendamentoPorComprovante(tools, comprovante, recorder, {
    exigePagamento: Boolean(unit.spineBookingRequiresPayment),
    // O valor da taxa vem de onde a unidade já guarda o antecipado; sem ele a IA não marca (vai para a equipe).
    taxaEsperada: taxaDaUnidade,
    pixKey: unit.pixKey,
    pixHolder: unit.pixHolder,
    ganchos: ganchosDaTaxa,
  });
  // O paciente ADIOU a confirmação ("te confirmo na parte da tarde", Salto 25/11): com a chave `confirmacao-adiada` ligada a ferramenta não marca;
  // em seco só registra que teria recusado. Nasce DESLIGADA. O agentNode preenche `confirmacao` a cada volta.
  const confirmacao: TurnoDaConfirmacao = { adiou: null };
  travarAgendamentoAdiado(tools, confirmacao, recorder, () => confirmacaoAdiadaEstado(unit.slug));
  // Chave `validar-antes-de-enviar`: com ela em seco/ligado as ferramentas de agenda e sinal gravam no ESTADO o que provaram neste turno
  // (Command com update). Desligada, as ferramentas ficam exatamente como eram. Embrulho por último: o que vale é o resultado final que o modelo lê.
  const validarEstado = validarAntesDeEnviarEstado(unit.slug);
  // Chave `etapa-no-estado` (PR 4): o nó `situar` calcula a etapa antes do agente; o carimbo da consulta de horários também vem das ferramentas com fatos.
  const etapaLigada = etapaNoEstadoEstado(unit.slug) === 'ligado';
  if (validarEstado !== 'desligado' || etapaLigada) gravarFatosDasFerramentas(tools, recorder);
  // O que o nó `situar` calculou neste turno e o que o agente precisa dele (o grafo nasce a cada turno): a etapa e, se `agendar_consulta` deve recusar, o porquê.
  const paraEtapa = { atual: null as ResultadoDaEtapa | null, recusa: null as { motivo: string; texto: string } | null, horariosValidos: null as string[] | null };
  if (etapaLigada) travarAgendamentoPelaEtapa(tools, paraEtapa, recorder);

  const useAnthropic = unit.llmProvider === 'anthropic' && !!unit.anthropicApiKey;
  const useGoogle = unit.llmProvider === 'google' && !!unit.googleApiKey;
  const provider = useAnthropic ? 'anthropic' : useGoogle ? 'google' : 'openai';
  const modelName = useAnthropic
    ? unit.anthropicModel || 'claude-opus-4-8'
    : useGoogle
      ? unit.googleModel || 'gemini-2.5-flash'
      : config.model || unit.openaiModel || env.OPENAI_MODEL;
  if (useAnthropic && strictToolsHabilitado()) {
    aplicarStrictAnthropic(tools);
  } else if (useAnthropic) {
    limparSchemaDoModelo(tools);
  }
  const toolsParaModelo = useGoogle ? toolsParaGemini(tools) : tools;
  const convoCache =
    useAnthropic && convoCacheHabilitado(unit.slug)
      ? { cache_control: { type: 'ephemeral' as const } }
      : undefined;
  // Chave `ia-barata-na-frente` (piloto Araguaína, 11/12/2026; agent/ia-barata-na-frente.ts): o Haiku atende na frente e o modelo da unidade
  // assume o turno que pede agenda/cadastro/equipe. Fora das unidades do piloto nada daqui roda e o modelo é montado como sempre.
  // Na unidade do piloto, com a chave ligada OU desligada, o raciocínio do Haiku que ficou no histórico não vai ao modelo da unidade.
  const limparRaciocinio = limparRaciocinioParaAUnidade(unit.slug, useAnthropic, modelName);
  // a frente só liga se o modelo da unidade não pensa (os blocos dele não poderiam sair)
  const frenteLigada = frenteLigadaNaUnidade(unit.slug, useAnthropic, modelName);
  avisarSeAFrenteFoiBloqueada(unit.slug, useAnthropic, modelName, 'kommo');
  // Uma função só pra montar o modelo: a chave reserva (chave-reserva.ts) precisa do MESMO modelo,
  // com os mesmos parâmetros e ferramentas — só a chave muda.
  const montarModelo = (u: Unit) => {
    const baseModel = createChatModel(u, {
      model: modelName,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
    });
    const montado = (
      tools.length > 0
        ? (
            baseModel as unknown as { bindTools: (t: unknown[], kw?: object) => unknown }
          ).bindTools(toolsParaModelo, convoCache)
        : baseModel
    ) as unknown as Parameters<typeof invokeChatModel>[0]['model'];
    // no piloto, o histórico pode ter raciocínio do Haiku: ele não vai ao modelo da unidade (assinatura de outro modelo)
    return limparRaciocinio ? (semRaciocinioDaFrente(montado) as typeof montado) : montado;
  };
  const model = montarModelo(unit);
  // A frente do piloto: o Haiku com as MESMAS ferramentas + `chamar_especialista`, e o fim do prompt com a nota de quando passar o turno.
  // `subiu` vale para o turno inteiro (o grafo nasce a cada turno): depois que o modelo da unidade assumiu, as voltas seguintes são dele.
  // Teste de 2 semanas (14/12/2026): o MODELO da frente é por unidade (`modeloDaFrenteDaUnidade`; sem chave de modelo = Haiku, como até hoje).
  const frente = frenteLigada
    ? (() => {
        const espec = modeloDaFrenteDaUnidade(unit.slug);
        const { modelo, passar } = montarFrenteDoPiloto(unit, espec, toolsParaModelo, convoCache);
        return { modelo, tools: [...tools, passar], subiu: false, espec };
      })()
    : null;

  // A conversa é a unidade que o teto de gasto vigia — não a mensagem, não a
  // execução. É dentro de UMA conversa que o custo foge do controle.
  const idDaConversa = leadIdDaConversa ? buildThreadId(unit.slug, leadIdDaConversa) : null;

  /**
   * O texto do paciente quando a IA não respondeu (modelo fora do ar, ou exceção no nó): o aviso do SINAL DE ALERTA pelo código vem primeiro
   * (a frase do passe vale; se a pausa do alerta falhar, a frase do passe fica mesmo assim), e só depois a chave `erro-passa-a-equipe`. Só troca a
   * frase quando a conversa REALMENTE passou à equipe; em qualquer outro caso (chave desligada, seco, pausa que não pegou) sai o que saía antes.
   */
  const resolverQueda = async (args: {
    mensagens: BaseMessage[];
    leadId: number | undefined;
    origem: 'modelo-fora' | 'excecao-no-no';
    causa: string;
  }): Promise<string> => {
    const mensagens = args.mensagens.filter((m) => m.getType() !== 'system');
    const falas = falasDoTurno(mensagens.map((m) => ({ tipo: m.getType(), texto: aiTextFromContent(m.content) })));
    return textoQuandoAIANaoRespondeu({
      textoDeSempre: FALLBACK_INDISPONIVEL,
      modeloJaPausou: pausaDoTurno(chamadasDoTurno(mensagens)).pausou,
      passe: () =>
        passarPorSinalNoTurno({ unit, leadId: args.leadId, mensagens, falasDoPaciente: falas, tools, recorder, textoFinal: FALLBACK_INDISPONIVEL }),
      decidir: () => passarEmFalhaDoModelo({ unit, leadId: args.leadId, tools, kommo: kommoClient, recorder, origem: args.origem, causa: args.causa }),
      aoFalharOPasse: (err) => logger.warn({ err: String(err), unit: unit.slug }, 'sinal de alerta: a rede de segurança falhou com o modelo fora do ar'),
    });
  };

  // A trava "reservado sem marcar" refaz COM ferramentas no máximo uma vez por turno: a refeita pode chamar
  // agendar_consulta, o grafo volta aqui, e uma segunda promessa no mesmo turno só é cortada, nunca refeita.
  let reservaJaRefeita = false;
  // A agenda reconsultada pelo código (horário vencido, "manhã ou tarde?", objeção inventada) e a refeita do "manhã ou
  // tarde?": no máximo UMA vez por turno cada — a volta da ferramenta passa por aqui de novo.
  let agendaJaReconsultada = false;
  let turnoJaRefeito = false;
  // Valor da consulta depois da dor (preco-depois-da-dor.ts): refaz no máximo UMA vez por turno (a refeita pode chamar a agenda, o grafo volta aqui) e grava o resultado uma vez só.
  let valorJaRefeito = false;
  let valorResultadoGravado = false;
  let valorMotivo: MotivoDoValor = 'contou-a-dor';
  /** A instrução da refeita que foi à agenda: segue no fim do sistema da volta. À PARTE da `paraValidar.instrucaoPendente` (a correção do `validar` não pode ser sobrescrita nem apagada por esta). */
  let valorInstrucaoPendente: string | null = null;
  /** A resposta que ia sair antes de a trava agir: volta no lugar da refeita que também veio sem o valor. */
  let valorTextoOriginal = '';
  /** A trava agiu neste turno (ligado): o valor é obrigatório até a mensagem sair. */
  let valorObrigatorio = false;
  // O que o nó `validar` precisa e só o nó do agente sabe (o estado do grafo não carrega o prompt do turno). Por turno: o grafo nasce a cada turno.
  const paraValidar = {
    prompt: '',
    pacienteEncerrou: false,
    /** true = a resposta não é do modelo (teto, queda, texto fixo do código, passe de alerta): não há o que conferir. */
    pular: true,
    instrucaoPendente: null as string | null,
    /** A resposta reprovada na 1ª passagem: se a volta cair com o modelo fora, ela (usável) sai no lugar da frase de instabilidade. */
    textoReprovado: null as string | null,
    voltou: false,
    voltasDoTurno: 0,
  };
  // A hora do turno, fixada aqui: o nó roda de novo a cada volta de ferramenta, e a hora por minuto mudaria o bloco do turno
  // (e o cache da conversa que vem depois dele) no meio da resposta. Só entra no prompt de quem ligou `hora-no-turno`.
  const agoraDoTurno = new Date();
  // isFirstTurn também precisa ser fixado AQUI, pela mesma razão do agoraDoTurno: o nó roda de novo a cada volta de
  // ferramenta (`.addEdge('tools', 'agent')`), e cada volta empilha no estado a AIMessage da volta anterior (ainda que
  // ela só tenha chamado ferramenta, sem texto para o paciente). Recalcular isFirstTurn a cada volta faria `aiCount`
  // virar 1 assim que o 1º turno precisasse de uma ferramenta antes de responder (ex.: "Tem vaga pra amanhã às 14h?"
  // chama a agenda primeiro) — a resposta que o paciente de fato lê perderia a saudação, reabrindo o CAMINHO A que
  // este arquivo conserta. Calcula uma vez, na primeira passagem do turno, e vale para todas as voltas dele.
  let isFirstTurnCalculado: boolean | null = null;

  const agentNode = async (state: AgentStateType) => {
    paraValidar.pular = true; // só o caminho de uma resposta do modelo (mais abaixo) libera a conferência
    await recorder.step({
      kind: 'THINKING',
      title: 'IA analisando intenção',
      payload: { model: modelName, msgCount: state.messages.length, unit: unit.slug },
    });

    const nonSystemMessages = state.messages.filter((m) => m.getType() !== 'system');
    mensagensDoTurnoParaNome = nonSystemMessages;
    // O que o PACIENTE disse neste turno (sem as linhas da equipe do <conversa_oficial>): de onde saem a rede de
    // segurança do sinal de alerta e a exceção do pronto-socorro.
    const mensagensDoPaciente = falasDoTurno(nonSystemMessages.map((m) => ({ tipo: m.getType(), texto: aiTextFromContent(m.content) })));
    const lastHuman = [...nonSystemMessages].reverse().find((m) => m.getType() === 'human');
    // O HumanMessage carrega o bloco <conversa_oficial> pregado na frente (webhook e salesbot).
    // Tudo que decide sobre O QUE O PACIENTE ESCREVEU — só um cumprimento, busca no RAG, nome —
    // precisa da mensagem crua, senão lê o bloco como se fosse fala dele.
    const textoEfetivoDoTurno = lastHuman ? (typeof lastHuman.content === 'string' ? lastHuman.content : JSON.stringify(lastHuman.content)) : '';
    const userMessage = semBlocoOficial(
      lastHuman
        ? typeof lastHuman.content === 'string'
          ? lastHuman.content
          : JSON.stringify(lastHuman.content)
        : undefined,
    );
    // A conversa em falas: as contas de repetição (nome pedido 2x, mesma pergunta sem resposta, áudio não ouvido)
    // e de insistência no preço saem daqui, em código — o prompt recebe o resultado, não a tarefa de contar.
    // Sem as respostas seguradas (o paciente mandou outra mensagem enquanto elas nasciam): contam as que ele leu.
    const falas = falasDoHistorico(nonSystemMessages, leadIdDaConversa ? respostasSeguradas(unit.id, leadIdDaConversa) : []);
    const repeticao = analisarRepeticao(falas);
    confirmacao.adiou = confirmacaoAdiadaEstado(unit.slug) === 'desligado' ? null : adiouConfirmacao(falaDoPacienteNoTurno(falas));
    // Unidade com chave Pix FIXA (sem sinal, com chave cadastrada e os dois preços): é onde o aceite do Pix grava `pix_antecipado` e carimba o cartão.
    const aceiteDeChaveFixa = !sinalDaUnidade(unit) && !!unit.pixKey?.trim() && !!precosDaConsulta(unit);
    const registrarAceiteDoPix = (origem: 'botao' | 'resposta') => {
      if (!state.leadId || sim) return; // simulação: o aceite é gravado na conversa do cartão, e o cartão de teste não existe no banco
      const leadNum = Number(state.leadId);
      void gravarAceiteDoPix(unit, state.leadId, {
        carimbar: kommoClient ? (q) => carimbarAceiteDoPix({ unit, kommo: kommoClient as never, leadId: leadNum, data: q.data, hora: q.hora }) : undefined,
        // pela RESPOSTA (a chave saiu) nunca troca um "na clínica" escolhido — só o "Quero o Pix" explícito troca (sênior, 8ª rodada do #520)
        deNaClinica: origem === 'botao',
      })
        .then((gravou) => {
          // passo no rastro para medir o piloto: aceites pelo botão × pela resposta
          if (gravou) {
            return recorder.step({
              kind: 'KOMMO_ACTION',
              title: `💳 Aceite do Pix antecipado (${origem === 'botao' ? 'pelo botão/fala "Quero o Pix"' : 'pela resposta: a chave Pix saiu'})`,
              payload: { leadId: leadNum, origem },
            });
          }
          return undefined;
        })
        .catch(() => undefined);
    };
    // Chave `pix-depois-de-marcar`: a resposta à oferta do antecipado/sinal ("Pago no dia", "Quero o Pix") vira escolha gravada — ANTES de chamar o modelo, para
    // não se perder se ele estiver fora. Só vale com o marcador da oferta na conversa e a consulta ainda de pé (lib em pix-depois-de-marcar.ts).
    if (state.leadId && pixDepoisDeMarcar(unit, { semAntecipado: unidadeSemAntecipado(unit), taxaObrigatoria: !!unit.spineBookingRequiresPayment })) {
      const falaDele = falaDoPacienteNoTurno(falas);
      if (recusouOSinal(falaDele)) { if (!sim) void gravarRecusaDoSinal(unit, state.leadId); }
      // com sinal, "Quero o Pix" é o link (gerar_sinal_pix troca o marcador); com chave Pix fixa, o aceite grava `pix_antecipado`
      else if (aceiteDeChaveFixa && aceitouOPix(falaDele)) registrarAceiteDoPix('botao');
    }
    if (isFirstTurnCalculado === null) isFirstTurnCalculado = isFirstTurnDaConversa(nonSystemMessages);
    const isFirstTurn = isFirstTurnCalculado;

    // Teto do MÊS da conta (chefe, 21/09/2026: R$ 300/clínica). Conferido ANTES de montar o prompt,
    // que é caro. O aviso de 80 %/100 % sai dentro de conferirTetoMensal; bloquear só com
    // TETO_MENSAL_ACAO=pausar — e aí a CONTA inteira entra em pausa (a mesma da recepção, até o
    // dia 1º): o paciente deste turno é avisado e os próximos nem chegam aqui, o webhook já pula
    // unidade em pausa. No MEIO de um turno (depois de uma ferramenta rodar) não corta: a consulta
    // que acabou de ser marcada precisa ser confirmada pro paciente.
    const ultimaMsg = nonSystemMessages[nonSystemMessages.length - 1];
    const meioDoTurno = ultimaMsg?.getType() === 'tool';
    // simulação: o teste RESPEITA o teto (estourou, não chama o modelo e devolve o texto do teto), mas só lê — pausar a CONTA e avisar o João é do atendimento
    if (!meioDoTurno) {
      const mensal = sim ? await lerTetoMensal(unit) : await conferirTetoMensal(unit);
      if (mensal.nivel === 'estourou' && acaoAoEstourar() === 'pausar') {
        await recorder.step({
          kind: 'ERROR',
          title: `💸 Conta ${mensal.conta} passou do teto do mês (R$ ${mensal.brl.toFixed(0)} de R$ ${mensal.teto}) — conta pausada até o dia 1º, equipe assume`,
          payload: { conta: mensal.conta, mes: mensal.mes, brl: mensal.brl, teto: mensal.teto },
        });
        if (!sim) {
          registrarPausaPropria(unit, leadIdDaConversa); // o FALLBACK_TETO tem de sair mesmo com a conta pausada
          void entregarAoHumanoPorTetoMensal(unit, kommoClient, leadIdDaConversa, mensal, recorder);
        }
        const aviso = textoDoTeto(retornoDaEquipe(unit));
        return {
          messages: [new AIMessage(aviso)],
          decision: aviso,
        } satisfies Partial<AgentStateType>;
      }
    }

    if (isFirstTurn && kommoClient && state.leadId && ENTRY_DATE_TAG_SLUGS.has(unit.slug)) {
      void maybeAddEntryDateTag({ recorder, kommo: kommoClient, leadId: state.leadId, tz: fusoDaUnidade(unit) });
    }

    // A oferta do disparo de campanha que este paciente recebeu: o prompt a ensina à Sofia e o guardrail de preço a aceita.
    // O prompt a carrega (junto com o resto, em paralelo) e a deixa aqui, para o guardrail ler a MESMA coisa sem consultar de novo.
    const ofertaDoTurno: { valor?: OfertaVigente | null } = {};
    // Os fatos do cartão, deixados pelo prompt pela mesma razão: a trava de pergunta repetida (pergunta-respondida.ts) lê o mesmo cartão.
    const fatosDoTurno: { valor?: Record<string, unknown> | null } = {};

    // Unidade com taxa de reserva: o comprovante DESTA negociação, conferido com o histórico inteiro (a ordem das mensagens e as
    // respostas das ferramentas dizem se ele é de antes de uma consulta anterior). Recalculado a cada volta. Os CAMPOS do comprovante
    // vêm do banco (leitura guardada pelo servidor, presa a este cartão): o texto da conversa só diz onde cada leitura apareceu.
    if (unit.spineBookingRequiresPayment) {
      const mensagensDaConversa = nonSystemMessages.map((m) => ({
        tipo: m.getType(),
        texto: m.getType() === 'human' ? (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)) : aiTextFromContent(m.content),
      }));
      const citadas = referenciasNoTexto(mensagensDaConversa.filter((m) => m.tipo === 'human').map((m) => m.texto).join('\n'));
      // o que o banco não devolveu (inventado, de outro cartão, banco fora) também não é procurado de novo a cada volta do agente
      const faltam = citadas.filter((id) => !leiturasJaProcuradas.has(id));
      if (faltam.length > 0) {
        try {
          for (const [id, l] of await carregarLeituras(prisma, unit.id, leadIdDaConversa ?? Number(state.leadId), faltam)) leiturasDoTurno.set(id, l);
          for (const id of faltam) leiturasJaProcuradas.add(id);
        } catch (err) {
          // não consegui perguntar ao banco: nenhum comprovante vale NESTA volta, e a próxima pergunta de novo
          logger.warn({ err: String(err), unit: unit.slug }, 'comprovante: não consegui ler as leituras guardadas — nenhum comprovante vale nesta volta');
        }
      }
      // Remarcação (Boa Vista, decisão do João de 26/12): o sinal de uma consulta DESMARCADA/CANCELADA vale para a nova. A prova é a cadeia de `sinal-reaproveitavel.ts` (comprovante lido + linha do E2E deste
      // paciente com a data da consulta + essa consulta cancelada/desmarcada, sem falta nem consulta por vir); lida UMA vez por turno. Só Boa Vista; sem a prova, tudo como sempre.
      const reuso = await provaDoSinal(mensagensDaConversa);
      comprovante.reuso = reuso ?? undefined;
      comprovante.analise = analisarConversa(
        mensagensDaConversa,
        { taxa: taxaDaUnidade, pixKey: unit.pixKey ?? null, pixHolder: unit.pixHolder ?? null, agora: Date.now() },
        leiturasDoTurno,
        reuso ? { e2e: reuso.e2e } : undefined,
      );
    }
    // O que o CÓDIGO sabe da taxa e o prompt não lê no histórico (só Boa Vista): o comprovante ACEITO (desta negociação ou o sinal reaproveitado) e se faltou à consulta passada; «o comprovante aceito DESTA
    // negociação vence uma falta antiga» (o sinal reaproveitado, de outra consulta, não: quem faltou e está sem sinal novo vai para a equipe)
    const taxaParaOPrompt = UNIDADES_COM_REGRA_DE_PRECO_PROPRIA.includes(unit.slug)
      ? {
          sinalAceito: !!comprovante.analise?.aceito,
          faltouPassada: !!paraEtapa.atual?.contextoDoSinal?.faltou && !(comprovante.analise?.aceito && !comprovante.analise.aceito.reaproveitado),
        }
      : undefined;

    let systemMessage: SystemMessage;
    // Áudio nunca muda o idioma (Taubaté, 04/12): quando o turno traz fala transcrita, o aviso vai no bloco DINÂMICO (o prefixo cacheável não muda).
    const avisoDeIdioma = avisoDeIdiomaDoTurno(state.traceId || recorder.traceId, unit.personaLanguage);
    // O prompt deste turno em texto: a guarda do nome do profissional (lá embaixo) só deixa sair
    // nome que esteja aqui ou no que as ferramentas devolveram agora.
    let promptDoTurno = '';
    if (useAnthropic) {
      const { cacheable, dynamic, corteDaUnidade } = await composeSystemPromptPartsForUnit({
        unit,
        agentConfigPrompt: config.systemPrompt,
        userMessage,
        isFirstTurn,
        leadId: state.leadId,
        historico: falas,
        ...(taxaParaOPrompt ? { taxaDoTurno: taxaParaOPrompt } : {}),
        ofertaSaida: ofertaDoTurno,
        fatosSaida: fatosDoTurno,
        agora: agoraDoTurno,
        coletor,
        modelosPorFerramenta,
      });
      promptDoTurno = `${cacheable}\n${dynamic ?? ''}`;
      // 2 marcas de 1 h (base + bloco por unidade com a data): a virada do dia regrava só o 2º (ver `blocosDoSistemaAnthropic`).
      systemMessage = sistemaDoAtendimentoAnthropic({ cacheable, corteDaUnidade, dinamico: [dynamic, avisoDeIdioma].filter(Boolean).join('\n\n') });
    } else {
      const dynamicPrompt = await composeSystemPromptForUnit({
        unit,
        agentConfigPrompt: config.systemPrompt,
        userMessage,
        isFirstTurn,
        leadId: state.leadId,
        historico: falas,
        ...(taxaParaOPrompt ? { taxaDoTurno: taxaParaOPrompt } : {}),
        ofertaSaida: ofertaDoTurno,
        fatosSaida: fatosDoTurno,
        agora: agoraDoTurno,
        coletor,
        modelosPorFerramenta,
      });
      promptDoTurno = dynamicPrompt;
      systemMessage = new SystemMessage(avisoDeIdioma ? `${dynamicPrompt}\n\n${avisoDeIdioma}` : dynamicPrompt);
    }
    // Chave `explicar-consulta-ao-marcar`: quando o bloco <explicar_consulta> entrou no prompt, um passo no rastro (sem texto de paciente) para medir quantas vezes entra. NÃO é «só na 1ª chamada do turno»: roda em toda chamada que não vem logo depois de ferramenta (`!meioDoTurno`), então com `validar-antes-de-enviar` ligada e turno sem ferramenta o passo é gravado 2 vezes no mesmo rastro. A medição (seco e ligado) conta RASTROS DISTINTOS, não passos.
    if (!meioDoTurno && explicarConsultaLigado(unit.slug) && promptTemExplicarConsulta(promptDoTurno)) {
      await recorder.step({
        kind: 'THINKING',
        title: '📖 Explicar a consulta: bloco entrou (paciente escolheu o horário e a conversa ainda não explicou a consulta)',
        payload: { unidade: unit.slug },
      });
    } else if (!meioDoTurno && explicarConsultaSeco(unit.slug)) {
      // SECO: o prompt NÃO leva o bloco; só um passo diz que ele entraria (motivo e contagem, sem texto de paciente nem da ficha). Falha da conferência nunca vira falha da resposta.
      try {
        const seca = analiseSecaDoExplicarConsulta(unit, falas, agoraLocalISO(fusoDaUnidade(unit), agoraDoTurno));
        if (seca) {
          await recorder.step({
            kind: 'THINKING',
            title: seca.titulo,
            payload: { seco: true, entraria: true, reconhecedor: seca.reconhecedor, palavrasDoTexto: seca.palavrasDoTexto, unidade: unit.slug },
          });
        }
      } catch (err) {
        logger.warn({ err, unit: unit.slug }, 'explicar a consulta (seco): a conferência falhou — o prompt segue como estava');
      }
    }
    promptDoTurnoParaNome = promptDoTurno;
    sim?.aoMontarPrompt?.(promptDoTurno);
    paraValidar.prompt = promptDoTurno;
    paraValidar.pular = true;
    // O que o paciente JÁ respondeu (tempo da dor, cidade, rotina): a resposta que pergunta de novo é refeita uma vez, mais abaixo.
    const respondidas: JaRespondida[] = perguntaJaRespondidaLigada(unit.slug) ? jaRespondidas(falas, fatosDoTurno.valor) : [];
    // A trava de reembolso lê também as regras ensinadas pela unidade (`unit_lessons`): só lê do banco quando a chave está ligada nela (desligada, nada muda).
    const regrasEnsinadas = await regrasEnsinadasParaATrava(unit);
    const extrasDoGuardrail = { ofertaDaCampanha: ofertaDoTurno.valor?.oferta ?? null, regrasEnsinadas };
    // Chave `convenio-nota-parecer` em SECO, no lado PERIGOSO: o que o bloco <convenio_neste_turno> MANDARIA citar neste turno de convênio (só nomes de documento e o motivo; o prompt e a resposta
    // são os da main). Um passo por turno (`traceId`), também com a lista vazia («não autorizaria»). Falha da conferência nunca vira falha da resposta.
    if (!meioDoTurno && convenioNotaParecerSeco(unit.slug)) {
      try {
        const seca = analiseSecaDoConvenio(unit, regrasEnsinadas.map((content) => ({ content, source: 'unidade', enabled: true })), textoSemResposta(falas) ?? userMessage, falas);
        if (seca && contarUmaVezPorTurnoDoConvenio(state.traceId || recorder.traceId)) {
          await recorder.step({
            kind: 'THINKING',
            title: seca.titulo,
            payload: { seco: true, automacao: 'convenio-nota-parecer', onde: 'bloco-do-turno', decisao: seca.decisao, documentos: seca.documentos, motivo: seca.motivo, unidade: unit.slug },
          });
        }
      } catch (err) {
        logger.warn({ err, unit: unit.slug }, 'convenio-nota-parecer (seco): a conferência do bloco falhou — o prompt segue como estava');
      }
    }
    // Comprovante (foto/PDF) neste turno, ou nas últimas falas do paciente: a ferramenta de agendar recusa e a resposta que
    // afirma confirmação vira o recado (confirmacao-so-com-crm.ts). Com a consulta já no CRM (a equipe criou) a espera acabou.
    Object.assign(
      comprovante,
      turnoDoComprovante(
        nonSystemMessages
          .filter((m) => m.getType() === 'human')
          .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))),
        promptTemConsulta(promptDoTurno),
      ),
    );
    // (a análise do comprovante da taxa roda mais acima, ANTES de montar o prompt: o prompt precisa saber se o código ACEITOU o comprovante, inclusive o sinal reaproveitado de consulta cancelada)
    // Chamada de ferramenta sem resultado (turno cortado no meio) deixaria o lead preso pra sempre no 400 do modelo:
    // o histórico vive no checkpoint. Sanea-se o histórico INTEIRO antes da janela (a poda não pode separar a chamada
    // do resultado e fazer o saneamento inventar "interrompida" para uma ação que deu certo) e só o que VAI ao modelo
    // é alterado. O rastro registra, pra poder contar em produção.
    const saneado = sanearHistorico(nonSystemMessages);
    const janela = podarHistorico(saneado.messages);
    coletor?.historico(nonSystemMessages.length, janela.length, { primeiroTurno: isFirstTurn });
    const sinteticosNaJanela = janela.filter(
      (m) => m.getType() === 'tool' && m.content === TEXTO_FERRAMENTA_INTERROMPIDA,
    ).length;
    if (sinteticosNaJanela > 0 || saneado.removidos > 0) {
      logger.warn(
        { unit: unit.slug, leadId: leadIdDaConversa, completados: saneado.completados, removidos: saneado.removidos },
        'histórico com chamada de ferramenta sem resultado — saneado antes de ir ao modelo',
      );
      await recorder.step({
        kind: 'THINKING',
        title: `🩹 Histórico com ${saneado.completados.length} chamada(s) de ferramenta sem resultado e ${saneado.removidos} resultado(s) sem chamada — saneado antes de ir ao modelo`,
        payload: { completados: saneado.completados, removidos: saneado.removidos },
      });
    }
    // A referência à leitura do comprovante (`[comprovante-lido:…]`) é para o CÓDIGO: o modelo lê só a transcrição.
    // Volta do `validar`: a instrução de correção entra no FIM do prompt (o começo, as ferramentas e o cache não mudam).
    // Etapa da conversa (chave `etapa-no-estado`): o bloco e os exemplos vão no FIM do prompt (nada no prefixo cacheado; as ferramentas não mudam).
    // Depois de consultar a agenda NESTE turno a lista vencida já foi renovada, e `agendar_consulta` passa a depender só do aceite do paciente.
    let textoDaEtapa = '';
    paraEtapa.recusa = null;
    paraEtapa.horariosValidos = null;
    if (etapaLigada && paraEtapa.atual) {
      const fatosAgora = fatosDoTurnoAtual(state.fatosDoTurno, state.traceId || recorder.traceId);
      const consultouNesteTurno = (fatosAgora?.horariosOferecidos?.length ?? 0) > 0;
      const etapaDoTurnoBase: ResultadoDaEtapa = consultouNesteTurno
        ? { ...paraEtapa.atual, consultaVelha: false, consultouAgenda: true, idadeDaConsultaHoras: 0, horariosVencidos: [] }
        : paraEtapa.atual;
      // taxa obrigatória (Boa Vista): a chave Pix já foi enviada? (só muda o texto de «confirmar» com a chave do valor ligada)
      const situacaoDaTaxaDoTurno = unit.spineBookingRequiresPayment ? situacaoDaTaxa(falas, unit.pixKey, agoraLocalISO(fusoDaUnidade(unit), agoraDoTurno), taxaParaOPrompt) : null;
      const etapaDoTurno: ResultadoDaEtapa = situacaoDaTaxaDoTurno ? { ...etapaDoTurnoBase, ...situacaoDaTaxaDoTurno } : etapaDoTurnoBase;
      // o que o CÓDIGO decidiu sobre o comprovante (só ele sabe se «não peça de novo» vale)
      const a = comprovante.analise;
      const situacaoDoComprovante: SituacaoDoComprovante = a?.aceito
        ? { situacao: 'aceito' }
        : a?.falha
          ? { situacao: 'recusado', codigo: a.falha.codigo, destino: a.falha.destino }
          : unit.spineBookingRequiresPayment
            ? { situacao: 'desconhecida' }
            : { situacao: 'sem_analise' };
      textoDaEtapa = textoDaEtapaNoPrompt(etapaDoTurno, String(leadIdDaConversa ?? state.leadId), situacaoDoComprovante, roteiroDeConversaDaUnidade(unit) !== '', perfilDeEmojiDaUnidade(unit), unit.slug, jeitoDaConversa(unit));
      // as listas que o paciente viu e ainda valem: a do estado (já somada por turno) e o que as consultas DESTE turno devolveram
      const listasVistas = [...new Set([...(state.consultaDeHorarios?.horarios ?? []), ...(fatosAgora?.horariosOferecidos ?? [])])];
      // quem já está marcado, é paciente ou já passou tem as próprias travas: a conferência do horário é de quem está negociando
      const negociando = etapaDoTurno.etapa !== 'agendado' && etapaDoTurno.etapa !== 'paciente' && etapaDoTurno.etapa !== 'pos_consulta';
      paraEtapa.horariosValidos = negociando && listasVistas.length ? listasVistas : null;
      const decisao = podeAgendar(etapaDoTurno, {
        consultouNesteTurno,
        horariosOferecidos: listasVistas,
        agoraLocal: agoraLocalISO(fusoDaUnidade(unit), agoraDoTurno),
      });
      if (!decisao.pode) paraEtapa.recusa = { motivo: decisao.motivo, texto: decisao.texto };
    }
    const instrucoesDoFim = [respostaEstruturadaLigada ? INSTRUCAO_RESPONDER : null, textoDaEtapa || null, paraValidar.instrucaoPendente].filter(Boolean).join('\n\n');
    // a instrução da refeita do valor que foi à agenda vai DEPOIS, à parte (não sobrescreve nem apaga a correção do `validar`)
    const instrucoesComOValor = [instrucoesDoFim, valorInstrucaoPendente].filter(Boolean).join('\n\n');
    const sistemaDoTurno = instrucoesComOValor ? comInstrucaoNoFim(systemMessage, instrucoesComOValor) : systemMessage;
    coletor?.tamanhoFinalDoSistema(caracteresDoSistema(sistemaDoTurno.content));
    // A instrução NÃO é apagada aqui: se a correção pede uma ferramenta (agendar_consulta), a volta seguinte do agente também a lê. Quem apaga é o `validar`.
    const finalMessages: BaseMessage[] = [sistemaDoTurno, ...(unit.spineBookingRequiresPayment ? janela.map(semAReferenciaDoComprovante) : janela)];

    // Conferido ANTES de gastar de novo, e FORA do try: se caísse no catch, o
    // plano B chamaria o modelo assim mesmo e o teto não seguraria nada.
    if (idDaConversa) {
      const teto = conferirTeto(idDaConversa);
      if (teto.estourou) {
        if (marcarAvisado(idDaConversa)) {
          logarEstouro(idDaConversa, teto, unit.slug);
          await recorder.step({
            kind: 'ERROR',
            title: `💸 Conversa passou do teto de gasto (US$ ${teto.usd.toFixed(2)} em ${teto.turnos} turnos) — humano assume`,
            payload: { usd: teto.usd, turnos: teto.turnos, teto: teto.teto },
          });
          // o FALLBACK_TETO avisa o paciente: a trava não o descarta. Sem o campo de pausa nada é pausado, e a
          // marca soltaria a resposta atropelada com o próximo turno respondendo de novo.
          if (unit?.kommoPausedFieldId) registrarPausaPropria(unit, leadIdDaConversa);
          void entregarAoHumano(unit, kommoClient, leadIdDaConversa, teto, recorder);
        }
        // O paciente NÃO fica no vácuo. Conversa cara é quase sempre conversa
        // quente: sumir agora seria perder exatamente o lead que mais interessa.
        const aviso = textoDoTeto(retornoDaEquipe(unit));
        return {
          messages: [new AIMessage(aviso)],
          decision: aviso,
        } satisfies Partial<AgentStateType>;
      }
    }

    const t0 = performance.now();
    let response: AIMessage;
    // O modelo caiu (principal e plano B): o paciente recebe o texto de "IA indisponível", MAS se ele disse um sinal de
    // alerta a equipe é avisada do mesmo jeito (pausar_ia com a flag) e a frase do passe sai no lugar.
    const respostaIndisponivel = async (): Promise<Partial<AgentStateType>> => {
      if (paraValidar.textoReprovado) {
        // a volta do `validar` caiu com o modelo fora: a 1ª resposta (que só tinha um defeito apontado) vale mais que «tive uma instabilidade»
        const t = paraValidar.textoReprovado;
        paraValidar.textoReprovado = null;
        await recorder.step({ kind: 'ERROR', title: '🚧 validar: a volta caiu com o modelo fora — sai a 1ª resposta, a que o validar apontou', payload: { texto: t.slice(0, 300) } });
        return { messages: [new AIMessage(t)], decision: t };
      }
      const texto = await resolverQueda({ mensagens: nonSystemMessages, leadId: state.leadId, origem: 'modelo-fora', causa: 'o modelo não respondeu' });
      return { messages: [new AIMessage(texto)], decision: texto };
    };
    // Quem respondeu este turno. Muda só quando a chave reserva assume — aí a reescrita da
    // pergunta final (mais abaixo) também sai pela reserva, em vez de bater de novo na chave morta.
    let modeloAtivo = model;
    let provedorAtivo: string = provider;
    let respondeuPlanoB = false;
    // Qual plano B respondeu (se algum): as chamadas de pós-processamento saem por ele, não pelo principal que caiu.
    let planoBEmUso: PlanoBEmUso | null = null;
    // Chave reserva GLOBAL no ambiente liga a cadeia completa (saldo abre o circuito, reservas passam por ele). Sem ela, é o plano B de hoje.
    const cadeiaViva = cadeiaCompletaLigada(reservasGlobais());
    // Saldo é da chave: o circuito de saldo do principal é desta unidade (ou do ambiente), não do provedor inteiro.
    const saldoDoPrincipal = chaveDeSaldo(provider as Provedor, origemDoPrincipal(provider as Provedor, unit), unit.id);
    // A chave reserva da Anthropic foi tentada e falhou por OUTRO motivo que saldo (timeout, 5xx): não se sabe se ela está boa,
    // então o saldo da chave da unidade não abre o circuito (abrir pularia a reserva por 2 min).
    let reservaFalhouPorOutroMotivo = false;
    const inicioDoTurnoMs = Date.now();
    try {
      // Provedor comprovadamente fora não ganha mais 35 segundos de espera por
      // mensagem: pula direto pro plano B, e volta sozinho quando se recuperar.
      if (circuitoAberto(provider as Provedor)) {
        throw new LlmTimeoutError(0);
      }
      // Circuito de SALDO da chave: erro à parte, que nunca conta como falha de infra do provedor.
      if (cadeiaViva && circuitoAberto(saldoDoPrincipal)) {
        throw new CircuitoDeSaldoAbertoError(saldoDoPrincipal);
      }
      let modeloReserva: typeof model | null = null;
      response = (await comChaveReserva({
        unidade: unit,
        provedor: provider,
        // A reserva global da Anthropic sem saldo (circuito aberto) não é tentada de novo a cada mensagem.
        chaveReserva: cadeiaViva && circuitoAberto(CHAVE_SALDO_RESERVA_ANTHROPIC) ? null : undefined,
        chamar: (chaveReserva) => {
          const modeloDaVez = chaveReserva ? montarModelo({ ...unit, anthropicApiKey: chaveReserva }) : model;
          if (chaveReserva) modeloReserva = modeloDaVez;
          // `gastoMs`: o que a frente do piloto já gastou — frente + modelo da unidade cabem no prazo de hoje (sem a frente é sempre 0)
          const principal = (gastoMs = 0) =>
            withTimeout(
              invokeChatModel({
                model: modeloDaVez,
                messages: finalMessages,
                unitId: unit.id,
                traceId: recorder.traceId,
                modelName,
                provider: chaveReserva ? PROVEDOR_RESERVA : provider,
                tools,
                conversaId: idDaConversa,
              }),
              AGENT_NODE_TIMEOUT_MS - gastoMs,
            );
          // piloto `ia-barata-na-frente`: a frente só na chave da unidade; com a chave reserva quem responde é o modelo da unidade
          return chaveReserva
            ? principal()
            : atenderPelaFrente({
                frente,
                mensagens: finalMessages,
                principal,
                modeloDaUnidade: modelName,
                ...(frente ? { modeloDaFrente: frente.espec.modelo } : {}),
                registrar: (passo) => recorder.step(passo),
                invocarFrente: async (mensagens) =>
                  (await withTimeout(
                    invokeChatModel({
                      model: frente!.modelo,
                      messages: mensagens,
                      unitId: unit.id,
                      traceId: recorder.traceId,
                      // llm_calls com o modelo e o provedor DE QUEM respondeu (o preço sai do nome do modelo)
                      modelName: frente!.espec.modelo,
                      provider: frente!.espec.provedor === 'anthropic' ? provider : frente!.espec.provedor,
                      tools: frente!.tools,
                      conversaId: idDaConversa,
                    }),
                    TIMEOUT_DA_FRENTE_MS,
                  )) as AIMessage,
              });
        },
        aoUsarReserva: async (falha) => {
          registrarSucesso(CHAVE_SALDO_RESERVA_ANTHROPIC);
          if (modeloReserva) {
            modeloAtivo = modeloReserva;
            provedorAtivo = PROVEDOR_RESERVA;
          }
          await recorder.step({
            kind: 'THINKING',
            title: `🔑 Chave da unidade recusada (${falha.status ?? '?'}/${falha.tipo}) — a chave reserva respondeu`,
            payload: { falha, modelo: modelName },
            latencyMs: Math.round(performance.now() - t0),
          });
        },
        aoFalharReserva: async (falha, erroReserva) => {
          if (!ehErroDeSaldoOuCota(erroReserva)) reservaFalhouPorOutroMotivo = true;
          else if (cadeiaViva) abrirCircuito(CHAVE_SALDO_RESERVA_ANTHROPIC);
          await recorder.step({
            kind: 'ERROR',
            title: `🔑 Chave da unidade recusada (${falha.status ?? '?'}/${falha.tipo}) e a chave reserva também falhou — seguindo pro plano B`,
            payload: { falha, erroReserva: erroReserva instanceof Error ? erroReserva.message : String(erroReserva) },
            latencyMs: Math.round(performance.now() - t0),
          });
        },
      })) as AIMessage;
      registrarSucesso(provider as Provedor);
    } catch (err) {
      const erroPrincipal = err instanceof Error ? err.message : String(err);
      // Recusa do modelo: o provedor está de pé — não conta para o circuito (ehFalhaDeInfra é false). Fica no rastro.
      if (err instanceof LlmRecusaError) {
        await recorder.step({
          kind: 'ERROR',
          title: `🚫 ${provider} recusou responder (stop_reason=refusal${err.categoria ? `, categoria ${err.categoria}` : ''}) — resposta descartada`,
          payload: { provider, modelo: modelName, stopReason: 'refusal', categoria: err.categoria },
          latencyMs: Math.round(performance.now() - t0),
        });
      }
      const aprendeu = tratarFalhaDoPrincipal({ err, provider: provider as Provedor, saldoKey: saldoDoPrincipal, cadeiaViva, reservaFalhouPorOutroMotivo });
      if (aprendeu === 'saldo-abriu') {
        // Saldo/cota não passa com o tempo (26/11: 15 h sem resposta): corta a CHAVE já e deixa as próximas mensagens irem
        // direto pro reserva, sem pagar uma chamada morta cada uma. Só com a cadeia completa ligada (chave reserva global).
        logger.error({ provider, unit: unit.slug, erro: erroPrincipal.slice(0, 300) }, 'provedor de IA sem saldo/cota — circuito aberto, indo pro reserva');
        await recorder.step({
          kind: 'ERROR',
          title: `💳 ${provider} sem saldo/cota — circuito aberto, a cadeia de reserva assume até ele voltar`,
          payload: { provider, erro: erroPrincipal.slice(0, 300) },
          latencyMs: Math.round(performance.now() - t0),
        });
      } else if (aprendeu === 'infra-abriu') {
        logger.error(
          { provider, unit: unit.slug, erro: erroPrincipal },
          'provedor de IA cortado após falhas seguidas — indo direto pro plano B',
        );
        void recorder.step({
          kind: 'ERROR',
          title: `⚡ ${provider} cortado após falhas seguidas — plano B assume até ele voltar`,
          payload: { provider, erro: erroPrincipal },
        });
      }
      // Cadeia de reserva (cadeia-reserva.ts): sem chave reserva global é só o plano B de hoje; com ela, todos os outros provedores.
      const passosDeReserva = montarCadeia({
        unit,
        principal: provider as Provedor,
        temChaveOpenAiNoAmbiente: !!env.OPENAI_API_KEY,
      });
      if (passosDeReserva.length > 0) {
        try {
          const vencedora = await percorrerCadeia({
            passos: passosDeReserva,
            comCircuito: cadeiaViva,
            unitId: unit.id,
            // principal + reservas dentro do prazo do deploy (60 s); sem a cadeia ligada, o plano B de hoje não tem prazo
            prazoAte: cadeiaViva ? inicioDoTurnoMs + CADEIA_PRAZO_TOTAL_MS : undefined,
            chamar: async (passo) => {
              const modeloB = createChatModel(
                { ...unit, ...passo.credenciais, llmProvider: passo.provider },
                { model: passo.modelName, temperature: config.temperature, maxTokens: config.maxTokens },
              );
              const modeloBComTools = (
                tools.length > 0
                  ? (modeloB as unknown as { bindTools: (t: unknown[]) => unknown }).bindTools(
                      passo.provider === 'google'
                        ? toolsParaGemini(tools)
                        : passo.provider === 'openai'
                          ? toolsParaOpenAI(tools)
                          : tools,
                    )
                  : modeloB
              ) as unknown as Parameters<typeof invokeChatModel>[0]['model'];

              return invokeChatModel({
                model: modeloBComTools,
                // Os blocos de raciocínio da Anthropic só valem no modelo que os gerou: o plano B de outro provedor não os recebe.
                messages: mensagensParaPlanoB(passo.provider, limparRaciocinio ? semRaciocinioParaPlanoB(finalMessages) : finalMessages),
                unitId: unit.id,
                traceId: recorder.traceId,
                modelName: passo.modelName,
                // A chave reserva global aparece separada em llm_calls ("google-reserva"): dá pra ver quanto ela gastou.
                provider: rotuloDoProvedor(passo),
                tools,
                conversaId: idDaConversa,
              });
            },
          });
          response = vencedora.resposta as AIMessage;
          const planoB = { provider: vencedora.passo.provider, modelName: vencedora.passo.modelName };

          respondeuPlanoB = true;
          planoBEmUso = { ...planoB, credenciais: vencedora.passo.credenciais, rotulo: rotuloDoProvedor(vencedora.passo) };
          await recorder.step({
            kind: 'THINKING',
            title:
              `🔁 Plano B: ${planoB.provider} (${planoB.modelName}${vencedora.passo.origemChave === 'reserva-global' ? ', chave reserva' : ''}) respondeu no lugar do modelo principal` +
              (vencedora.tentativas.length > 1 ? ` — ${resumoDasTentativas(vencedora.tentativas)}` : ''),
            payload: { erroPrincipal, planoB, chaveReserva: vencedora.passo.origemChave === 'reserva-global', tentativas: vencedora.tentativas },
            latencyMs: Math.round(performance.now() - t0),
          });
        } catch (err2) {
          const tentativas = err2 instanceof CadeiaEsgotadaError ? err2.tentativas : undefined;
          const ultimo = err2 instanceof CadeiaEsgotadaError ? err2.ultimoErro : err2;
          await recorder.step({
            kind: 'ERROR',
            title:
              passosDeReserva.length > 1
                ? `⏱️ IA indisponível — principal e ${passosDeReserva.length} reservas falharam${tentativas ? ` (${resumoDasTentativas(tentativas)})` : ''}`
                : '⏱️ IA indisponível — principal e plano B falharam',
            payload: {
              erroPrincipal,
              erroPlanoB: ultimo instanceof Error ? ultimo.message : String(ultimo ?? err2),
              // só provedor e modelo: o passo carrega a chave reserva, que nunca vai pro rastro
              planoB: { provider: passosDeReserva[0].provider, modelName: passosDeReserva[0].modelName },
              tentativas,
            },
            latencyMs: Math.round(performance.now() - t0),
          });
          return respostaIndisponivel();
        }
      } else {
        const foiRecusa = err instanceof LlmRecusaError;
        await recorder.step({
          kind: 'ERROR',
          title: foiRecusa
            ? '🚫 O modelo recusou responder e não há plano B configurado — fallback enviado'
            : '⏱️ IA indisponível — sem plano B configurado, fallback enviado',
          payload: foiRecusa ? { erroPrincipal } : { erroPrincipal, timeoutMs: AGENT_NODE_TIMEOUT_MS },
          latencyMs: Math.round(performance.now() - t0),
        });
        return respostaIndisponivel();
      }
    }
    const latency = Math.round(performance.now() - t0);

    // Resposta estruturada (chave `resposta-estruturada`): a chamada de `responder`, sozinha, VIRA a resposta de texto (só `mensagem` vai adiante) e segue por
    // todas as travas de sempre; os campos declarados vão ao estado para o `validar`. Texto puro (modelo não chamou) vale como antes — o rastro conta.
    let respostaEstruturada: RespostaEstruturada | null = null;
    /** Uma trava trocou ou cortou a resposta do modelo: a declaração dela não descreve mais o que vai ao paciente. */
    const soltarDeclaracao = () => {
      respostaEstruturada = null;
    };
    if (respostaEstruturadaLigada) {
      const ex = extrairResponder(response);
      if (ex.tipo === 'ok') {
        respostaEstruturada = ex.resposta;
        await recorder.step({
          kind: 'THINKING',
          title: `🧾 Resposta estruturada: afirmaMarcacao=${ex.resposta.afirmaMarcacao}, passaAEquipe=${ex.resposta.passaAEquipe}${ex.resposta.horarioCitado ? `, horário ${ex.resposta.horarioCitado}` : ''}`,
          payload: { campos: { ...ex.resposta, mensagem: undefined }, descartado: aiTextFromContent(response.content).slice(0, 300) },
        });
        response = new AIMessage({ content: ex.resposta.mensagem });
      } else if (ex.tipo === 'invalida') {
        await recorder.step({ kind: 'ERROR', title: `🧾 responder com campos inválidos (${ex.erro}) — a ferramenta segue como outra qualquer`, payload: { erro: ex.erro } });
      } else if (ex.tipo === 'nao-chamou' && (response.tool_calls ?? []).length === 0) {
        await recorder.step({ kind: 'THINKING', title: '🧾 O modelo respondeu em texto puro (não chamou `responder`) — vale o texto', payload: { modelo: modelName } });
      }
    }

    const toolCalls = response.tool_calls ?? [];
    if (toolCalls.length === 0) {
      const text = aiTextFromContent(response.content);
      await recorder.step({
        kind: 'THINKING',
        title: 'IA respondeu (sem tool call)',
        payload: { text },
        latencyMs: latency,
      });

      // Juiz determinístico da pergunta final: resposta que só informa e para é refeita UMA vez, com a
      // instrução na cara. Só quando nada mais mexeu no texto (guardrail limpo) — senão a reescrita brigaria
      // com a correção de preço/lacuna. Se a segunda tentativa vier com tool call ou vazia, fica a original.
      let textoFinal = text;

      // Antes do detector: o parágrafo de abertura que pensa alto ("a transcrição veio genérica… vou pedir pra ele"; "a equipe já
      // confirmou… não preciso agir, só responder o cumprimento") sai SEM chamada de modelo quando o resto da resposta já fala com
      // o paciente (Caxias, 13/11/2026; 16/11 e 03/11/2026). Se não der para cortar com segurança, o detector abaixo manda reescrever.
      const semAbertura = cortarAberturaMetanarrativa(text);
      if (semAbertura !== text) {
        textoFinal = semAbertura;
        response.content = semAbertura;
        await recorder.step({
          kind: 'THINKING',
          title: '🙈 Abertura de bastidor cortada (raciocínio antes da fala) — ficou só a fala para o paciente',
          payload: { original: text, final: semAbertura },
        });
      }
      // Bastidor na resposta (15/10/2026, Mossoró: a paciente recebeu "Registrei o acompanhamento com a
      // Zuzu — ela qualificou…"). Reescreve numa chamada SEPARADA — sem histórico e sem ferramentas — só
      // transformando o rascunho em mensagem para o paciente. Se ainda vazar, fica a original, e a barreira
      // da entrega (webhook.controller) não deixa sair: melhor o paciente sem resposta neste turno.
      const vazou = detectarVazamento(textoFinal);
      if (vazou) {
        const t1 = performance.now();
        let reescrito = '';
        let erroReescrita: string | null = null;
        try {
          // Plano B respondeu: o reescritor sai por ele (o principal está fora e custaria o tempo limite inteiro).
          const alvo = alvoDoReescritor({ unit, modelName, provedorAtivo, planoBEmUso, criarModelo: createChatModel, maxTokens: 400 });
          const r = (await withTimeout(
            invokeChatModel({
              model: alvo.model as unknown as Parameters<typeof invokeChatModel>[0]['model'],
              messages: [new SystemMessage(SISTEMA_REESCRITOR_BASTIDOR), new HumanMessage(pedidoAoReescritor(userMessage ?? null, textoFinal))],
              unitId: unit.id,
              traceId: recorder.traceId,
              modelName: alvo.modelName,
              provider: alvo.provider,
              tools: [],
              conversaId: idDaConversa,
            }),
            AGENT_NODE_TIMEOUT_MS,
          )) as AIMessage;
          reescrito = aiTextFromContent(r.content).trim().replace(/^["“]|["”]$/g, '');
        } catch (err) {
          erroReescrita = err instanceof Error ? err.message : String(err);
        }
        const limpo = !!reescrito && !detectarVazamento(reescrito);
        if (limpo) {
          textoFinal = reescrito;
          response.content = reescrito;
          soltarDeclaracao();
        }
        await recorder.step({
          kind: limpo ? 'THINKING' : 'ERROR',
          title: limpo
            ? `🙈 Bastidor na resposta — reescrita só com a mensagem pro paciente (${explicarVazamento(vazou)})`
            : `🙈 Bastidor na resposta e a reescrita não resolveu — o envio será bloqueado (${explicarVazamento(vazou)})`,
          payload: { original: text, reescrita: reescrito || null, trecho: vazou.trecho, erro: erroReescrita },
          latencyMs: Math.round(performance.now() - t1),
        });
      }

      // As refeitas (instrução na cara, mesmas tools e mesmo fim de prompt) também encerram com `responder` quando a chave está ligada: a chamada
      // sozinha vira texto (só `mensagem`) e passa a ser a declaração mais recente; qualquer outra coisa segue como veio.
      // A declaração da refeita só vale SE a refeita for adotada (`adotar`); descartada, a declaração da resposta que ficou continua sendo a de antes.
      const declaracaoDaRefeita = new WeakMap<AIMessage, RespostaEstruturada>();
      const desembrulhar = (m: AIMessage): AIMessage => {
        if (!respostaEstruturadaLigada) return m;
        const ex = extrairResponder(m);
        if (ex.tipo !== 'ok') return m;
        const texto = new AIMessage({ content: ex.resposta.mensagem });
        declaracaoDaRefeita.set(texto, ex.resposta);
        return texto;
      };
      /** O texto que sai passou a ser o da refeita `m`: a declaração dela (ou nenhuma, se veio em texto puro) substitui a da resposta anterior. */
      const adotar = (m: AIMessage | null | undefined) => {
        if (respostaEstruturadaLigada) respostaEstruturada = (m && declaracaoDaRefeita.get(m)) || null;
      };

      // Refaz a resposta UMA vez com uma instrução na cara, com as ferramentas (a refeita pode chamar uma).
      const refazerComInstrucao = async (instrucao: string) => {
        const t1 = performance.now();
        try {
          const msg = (await withTimeout(
            invokeChatModel({
              model: modeloAtivo,
              messages: [...finalMessages, response, new HumanMessage(instrucao)],
              unitId: unit.id,
              traceId: recorder.traceId,
              modelName,
              provider: provedorAtivo,
              tools,
              conversaId: idDaConversa,
            }),
            AGENT_NODE_TIMEOUT_MS,
          )) as AIMessage;
          return { msg: desembrulhar(msg), erro: null as string | null, ms: Math.round(performance.now() - t1) };
        } catch (err) {
          return { msg: null, erro: err instanceof Error ? err.message : String(err), ms: Math.round(performance.now() - t1) };
        }
      };

      // Agenda × resposta (auditoria de Araguaína, 21/10/2026). Paciente que agradeceu ou encerrou não recebe horário:
      // o empurrão sai mais abaixo (paciente-encerrou.ts). Fora isso — horário que já passou, horários de uma consulta
      // velha à agenda, "manhã ou tarde?" no lugar de dois horários, objeção que ele não levantou (horario-oferecido.ts,
      // objecao-inventada.ts) — a agenda é consultada de novo, UMA vez por turno: o grafo chama consultar_horarios e o
      // modelo escreve de novo com a agenda de agora. Gemini (exige assinatura na chamada de ferramenta) não recebe
      // chamada montada pelo código: refaz com a instrução. Com o plano B respondendo, só os cortes, sem modelo.
      const agoraDaUnidade = agoraLocalISO(fusoDaUnidade(unit));
      const encerrou = pacienteEncerrou(falas);
      if (tools.some((t) => t.name === 'consultar_horarios') && !encerrou) {
        const consultas = consultasDaAgenda(nonSystemMessages);
        const travaHorario = travaDoHorario({
          texto: textoFinal,
          agoraLocal: agoraDaUnidade,
          consultas,
          ferramentas: ferramentasDoTurno(nonSystemMessages),
          jaReconsultou: agendaJaReconsultada,
        });
        // A sondagem só leva à agenda quando a resposta não trouxe horário; com horário, só a pergunta sai (lá embaixo).
        const sonda = travaHorario ? null : objecaoInventada(falas, textoFinal);
        const reconsulta =
          travaHorario?.acao === 'reconsultar'
            ? travaHorario
            : sonda && horariosOferecidos(textoFinal, agoraDaUnidade).length === 0 && !agendaJaReconsultada && !consultas.some((c) => c.noTurno)
              ? { motivo: `perguntou o que pesa sem ele ter levantado dúvida ("${sonda.slice(0, 80)}")`, data: diaSeguinte(agoraDaUnidade) }
              : null;
        const aindaServe = (t: string) =>
          !!t &&
          !detectarVazamento(t) &&
          horariosQueJaPassaram(horariosOferecidos(t, agoraDaUnidade), agoraDaUnidade).length === 0 &&
          !perguntaTurnoSemHorario(t, agoraDaUnidade) &&
          !objecaoInventada(falas, t);
        if (reconsulta && !respondeuPlanoB) {
          // marcado ANTES dos dois caminhos (chamada montada e refeita do Gemini): a volta da ferramenta não reconsulta de novo
          agendaJaReconsultada = true;
          if (!useGoogle) {
            await recorder.step({
              kind: 'THINKING',
              title: `🗓️ ${reconsulta.motivo} — consultando a agenda de novo (a partir de ${reconsulta.data})`,
              payload: { original: textoFinal, data: reconsulta.data },
            });
            return { messages: [reconsultaDaAgenda(reconsulta.data)] } satisfies Partial<AgentStateType>;
          }
          const r = await refazerComInstrucao(
            travaHorario ? instrucaoParaReconsultar(reconsulta.motivo) : instrucaoSemObjecao(falaDoPacienteNoTurno(falas)),
          );
          const chamadas = r.msg?.tool_calls ?? [];
          if (r.msg && chamadas.length > 0) {
            await recorder.step({
              kind: 'THINKING',
              title: `🗓️ ${reconsulta.motivo} — refeita chamando ${chamadas.map((c) => c.name).join(', ')}`,
              payload: { original: textoFinal, chamadas: chamadas.map((c) => ({ nome: c.name, args: c.args })) },
              latencyMs: r.ms,
            });
            return { messages: [r.msg] } satisfies Partial<AgentStateType>;
          }
          const textoRefeito = r.msg ? aiTextFromContent(r.msg.content).trim() : '';
          const serve = aindaServe(textoRefeito);
          if (serve) {
            textoFinal = textoRefeito;
            response.content = textoRefeito;
            adotar(r.msg);
          }
          await recorder.step({
            kind: 'THINKING',
            title: serve ? `🗓️ ${reconsulta.motivo} — refeita` : `🗓️ ${reconsulta.motivo}; a refeita não serviu — seguem os cortes`,
            payload: { refeita: textoRefeito || null, final: textoFinal, erro: r.erro },
            latencyMs: r.ms,
          });
        } else if (travaHorario?.acao === 'refazer_turno') {
          // Refaz UMA vez; se não der (refeita ruim, plano B, já refeita), a pergunta do turno dá lugar, em código, aos
          // dois horários que a agenda devolveu neste turno — "manhã ou tarde?" não sai.
          let serve = false;
          let textoRefeito = '';
          let refeitaDoTurno: AIMessage | null = null;
          let erro: string | null = null;
          let ms = 0;
          if (!respondeuPlanoB && !turnoJaRefeito) {
            turnoJaRefeito = true;
            const r = await refazerComInstrucao(INSTRUCAO_REFAZER_TURNO);
            refeitaDoTurno = r.msg;
            textoRefeito = r.msg && (r.msg.tool_calls ?? []).length === 0 ? aiTextFromContent(r.msg.content).trim() : '';
            serve = aindaServe(textoRefeito) && horariosOferecidos(textoRefeito, agoraDaUnidade).length > 0;
            erro = r.erro;
            ms = r.ms;
          }
          textoFinal = serve
            ? textoRefeito
            : semPerguntaDeTurno(textoFinal, agoraDaUnidade, ofertaDaConsultaDoTurno(nonSystemMessages));
          response.content = textoFinal;
          if (serve) adotar(refeitaDoTurno);
          else soltarDeclaracao();
          await recorder.step({
            kind: 'THINKING',
            title: serve ? `🗓️ ${travaHorario.motivo} — refeita com dois horários` : `🗓️ ${travaHorario.motivo} — a pergunta do turno deu lugar aos horários da agenda`,
            payload: { refeita: textoRefeito || null, final: textoFinal, erro },
            latencyMs: ms,
          });
        }
        // Sem modelo: horário que já passou nunca sai; a sondagem sai quando sobra resposta sem ela.
        const semPassado = semHorarioPassado(textoFinal, agoraDaUnidade, ofertaDaConsultaDoTurno(nonSystemMessages));
        if (semPassado !== textoFinal) {
          await recorder.step({
            kind: 'ERROR',
            title: '🗓️ Horário que já passou saiu da resposta',
            payload: { original: textoFinal, final: semPassado, agora: agoraDaUnidade },
          });
          textoFinal = semPassado;
          response.content = semPassado;
          soltarDeclaracao();
        }
        const sondaQueFicou = objecaoInventada(falas, textoFinal);
        const semSonda = sondaQueFicou ? semASonda(textoFinal, sondaQueFicou) : '';
        if (sondaQueFicou && semSonda) {
          await recorder.step({
            kind: 'THINKING',
            title: `🗓️ Perguntou o que pesa sem ele ter levantado dúvida — a pergunta saiu ("${sondaQueFicou.slice(0, 80)}")`,
            payload: { original: textoFinal, final: semSonda },
          });
          textoFinal = semSonda;
          response.content = semSonda;
          soltarDeclaracao();
        }
      }

      // "Reservado" sem consulta (19/10/2026, Olímpia: o Anderson pagou o 11h30 que a IA disse ter reservado, e o
      // horário foi pra outro paciente — ver reserva-sem-marcar.ts). Antes de enviar: refaz UMA vez com as
      // ferramentas, para a IA poder MARCAR; texto refeito só vale sem a promessa; senão o trecho sai.
      const doTurno: string[] = [];
      for (let i = nonSystemMessages.length - 1; i >= 0 && nonSystemMessages[i].getType() !== 'human'; i--) {
        const m = nonSystemMessages[i];
        if (m.getType() === 'tool') doTurno.push(typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
      }
      const marcouAgora = marcouNesteTurno(doTurno);
      const blocoConsulta = blocoDaConsulta(promptDoTurno);
      // Taxa de reserva (taxa-de-reserva.ts): o que a trava precisa saber do turno. Lido na hora, porque `comprovante` é preenchido a cada volta.
      const dadosDaTaxaDaUnidade = dadosDaTaxa(unit);
      if (unit.spineBookingRequiresPayment && !dadosDaTaxaDaUnidade && !taxaSemDadosJaAvisada.has(unit.slug)) {
        // flag ligada e a trava desligada por falta de chave Pix ou do valor da taxa: o bug de "a equipe te envia a chave" volta, e sem aviso
        taxaSemDadosJaAvisada.add(unit.slug);
        logger.warn({ unit: unit.slug }, 'taxa de reserva: unidade com a flag mas sem chave Pix ou sem o valor da taxa nas fontes — a trava da chave está desligada');
      }
      // O histórico só é percorrido em unidade com a taxa ativa (flag + chave + valor): nas outras 21 a trava nem começa.
      const taxaDoTurno = dadosDaTaxaDaUnidade
        ? {
            respostaAnterior: respostaAnteriorDaIA(nonSystemMessages.map((m) => ({ tipo: m.getType(), texto: aiTextFromContent(m.content) }))),
            // SÓ Boa Vista (Caxias e as outras ficam com a conta antiga): a fonte única OU a última resposta (ver `chaveParaATrava`)
            ...chaveParaATrava(unit.slug, falas, dadosDaTaxaDaUnidade.chave, agoraLocalISO(fusoDaUnidade(unit), agoraDoTurno), respostaAnteriorDaIA(nonSystemMessages.map((m) => ({ tipo: m.getType(), texto: aiTextFromContent(m.content) })))),
            // comprovante lido em QUALQUER data: quem já pagou não paga de novo porque a equipe demorou mais de 24 h para criar a consulta
            jaMandouComprovante: pacienteJaMandouComprovante(
              nonSystemMessages.filter((m) => m.getType() === 'human').map((m) => aiTextFromContent(m.content)),
            ),
            insistenciaJaEncaminhada: insistenciaJaTratada(nonSystemMessages.filter((m) => m.getType() === 'ai').map((m) => aiTextFromContent(m.content))),
          }
        : null;
      const contextoDaTaxa = () => ({
        falasDoPaciente: mensagensDoPaciente,
        respostaAnterior: taxaDoTurno?.respostaAnterior ?? '',
        ...(taxaDoTurno && 'chaveJaEnviada' in taxaDoTurno ? { chaveJaEnviada: taxaDoTurno.chaveJaEnviada } : {}),
        consultaDePe: promptTemConsulta(promptDoTurno) || marcouAgora,
        emTratamento: promptDizEmTratamento(promptDoTurno),
        comprovanteLido: comprovante.pendente,
        jaMandouComprovante: taxaDoTurno?.jaMandouComprovante ?? false,
        insistenciaJaEncaminhada: taxaDoTurno?.insistenciaJaEncaminhada ?? false,
      });
      // O vínculo da consulta (gravado por agendar_consulta) e o campo do cartão são lidos UMA vez por turno, e só quando alguém
      // precisa: o prompt pode não ter trazido a consulta, e o cartão diz se ele já pagou.
      let vinculoLido: Promise<string | null> | undefined;
      const lerVinculo = () =>
        (vinculoLido ??= state.leadId ? agendamentoDoVinculo(unit.id, Number(state.leadId), fusoDaUnidade(unit)) : Promise.resolve(null));
      let cartaoLido: Promise<boolean> | undefined;
      const lerCartao = () =>
        (cartaoLido ??=
          kommoClient && state.leadId
            ? kommoClient.getLead(Number(state.leadId)).then((lead) => pagouOAntecipado(lead.custom_fields_values))
            : Promise.resolve(false));
      const provasDaTaxa = { consultaGravada: async () => !!(await lerVinculo()), cartaoDizPago: lerCartao };
      // Toda reescrita feita depois (pergunta final, "pediu o nome pela 3ª vez") passa pelas travas de confirmação: se ela
      // reabrir a afirmação, fica a resposta anterior.
      const reabreAfirmacao = async (t: string) =>
        !!t &&
        (!!respostaDoComprovante(t, comprovante, promptTemConsulta(promptDoTurno) || marcouAgora, recadoDoComprovante) ||
          !!afirmouComConsultaDesmarcada(t, { marcouAgora, bloco: blocoConsulta, promessa: null }) ||
          !!(await decidirATaxa(t, dadosDaTaxaDaUnidade, contextoDaTaxa(), provasDaTaxa)).troca);
      // Comprovante em foto/PDF: só a equipe confirma a consulta (decisão do João, 26/10/2026). A resposta que
      // afirma confirmação vira o recado fixo e a equipe ganha a tarefa — aberta pelo código, não pela IA.
      // `respostaFixa`: o texto é um recado nosso — a "pergunta final" não o reescreve (ele já diz o próximo passo).
      let respostaFixa = false;
      // O CÓDIGO trocou o texto do modelo (frase da trava de repetição que pausou, reescrita do guardrail, fallback de loop): não há o que o `validar` conferir.
      let textoDoCodigo = false;
      // Boa Vista com a consulta no CRM (marcada agora pelo comprovante, ou pela equipe): «pagamento confirmado» vira «recebi o comprovante,
      // a consulta está confirmada» — mandar esperar a equipe confirmar contradiria a consulta que já existe.
      // Comprovante que o código RECUSOU neste turno não é «consulta confirmada»: aí vale o recado de sempre.
      const recadoDoComprovante =
        unit.spineBookingRequiresPayment && (promptTemConsulta(promptDoTurno) || marcouAgora) && !comprovante.analise?.falha ? RECADO_COMPROVANTE_MARCADO : undefined;
      // `marcouAgora`: a consulta acabou de ser criada no CRM (unidade com taxa de reserva, depois do comprovante da taxa): falar
      // DELA é verdade; "pagamento confirmado" continua sendo da equipe.
      const recadoComprovante = respostaDoComprovante(textoFinal, comprovante, promptTemConsulta(promptDoTurno) || marcouAgora, recadoDoComprovante);
      if (recadoComprovante) {
        respostaFixa = true;
        await recorder.step({
          kind: 'THINKING',
          title: '🧾 Comprovante: a resposta confirmava a consulta — trocada pelo recado (só a equipe confirma)',
          payload: { original: textoFinal, final: recadoComprovante, noTurno: comprovante.noTurno },
        });
        textoFinal = recadoComprovante;
        response.content = recadoComprovante;
        soltarDeclaracao();
      }
      if (comprovante.noTurno && kommoClient && state.leadId) {
        if (!unit.spineBookingRequiresPayment) {
          await abrirTarefaParaEquipe({
            slug: unit.slug,
            unitId: unit.id,
            leadId: Number(state.leadId),
            kommo: kommoClient,
            recorder,
            motivo: 'comprovante',
          });
        } else if (!comprovante.marcouPorComprovante && !comprovante.tarefaDaRecusaAberta) {
          // Boa Vista, comprovante deste turno e a consulta NÃO foi marcada por ele (a «conferir no extrato» sai ao marcar): o paciente
          // ouviu «recebi», e alguém da equipe tem de saber que o comprovante existe — ver `tarefaDoComprovanteQueFicou`.
          const ficou = tarefaDoComprovanteQueFicou(comprovante, promptTemConsulta(promptDoTurno) || marcouAgora);
          if (ficou?.tipo === 'recusa') {
            await ganchosDaTaxa?.aoRecusar(ficou.rejeicao, {}).catch((err) => logger.warn({ err: String(err) }, 'comprovante: falha ao avisar a equipe'));
          } else if (ficou) {
            await abrirTarefaParaEquipe({
              slug: unit.slug,
              unitId: unit.id,
              leadId: Number(state.leadId),
              kommo: kommoClient,
              recorder,
              motivo: 'comprovante',
              detalhe: ficou.detalhe,
              semLancar: ficou.marcaSozinha,
            });
          }
        }
      }

      const consultasValidas = promptTemConsulta(promptDoTurno) ? [blocoConsulta] : [];
      const linhaDoModelo = modeloDaConfirmacao(unit)?.split('\n')[0] ?? null;
      let promessa = reservaSemMarcar(textoFinal, { marcouAgora, consultasValidas, primeiraLinhaDoModelo: linhaDoModelo });
      if (promessa && state.leadId) {
        const doVinculo = await lerVinculo();
        // a mesma prova vale para conferir a reescrita lá embaixo (4º achado do Codex)
        if (doVinculo) consultasValidas.push(doVinculo);
        if (doVinculo) promessa = reservaSemMarcar(textoFinal, { marcouAgora, consultasValidas, primeiraLinhaDoModelo: linhaDoModelo });
      }
      // Consulta desmarcada no CRM e a resposta a trata como de pé (Balsas #28858838, 22/10): entra na mesma trava, com
      // uma instrução própria (a IA só marca se o paciente pediu horário NOVO) e, sem saída limpa, o recado fixo.
      const blocoDesmarcada = blocoDizDesmarcada(blocoConsulta);
      // Chave `pix-depois-de-marcar`: a instrução da refeita não manda checar "como vai pagar" (a forma vem depois de marcar).
      const pixDepois = pixDepoisDeMarcar(unit, { semAntecipado: unidadeSemAntecipado(unit), taxaObrigatoria: !unidadeSemAntecipado(unit) && !!unit.spineBookingRequiresPayment });
      if (!promessa) promessa = afirmouComConsultaDesmarcada(textoFinal, { marcouAgora, bloco: blocoConsulta, promessa });
      const desmarcada = blocoDesmarcada && !marcouAgora && !!promessa;
      if (promessa) {
        const t1 = performance.now();
        let refeita: AIMessage | null = null;
        let erroRefeita: string | null = null;
        // Com o plano B respondendo, o modelo principal está fora: refazer nele só gastaria o tempo limite.
        if (!reservaJaRefeita && !respondeuPlanoB) {
          reservaJaRefeita = true;
          try {
            refeita = (await withTimeout(
              invokeChatModel({
                model: modeloAtivo,
                messages: [...finalMessages, response, new HumanMessage(desmarcada ? instrucaoDesmarcada(unidadeSemAntecipado(unit) || pixDepois) : instrucaoReservaSemMarcar(unidadeSemAntecipado(unit), pixDepois))],
                unitId: unit.id,
                traceId: recorder.traceId,
                modelName,
                provider: provedorAtivo,
                tools,
                conversaId: idDaConversa,
              }),
              AGENT_NODE_TIMEOUT_MS,
            )) as AIMessage;
            refeita = desembrulhar(refeita);
          } catch (err) {
            erroRefeita = err instanceof Error ? err.message : String(err);
          }
        }
        const chamadas = refeita?.tool_calls ?? [];
        if (refeita && chamadas.length > 0) {
          await recorder.step({
            kind: 'THINKING',
            title: `📅 Disse que estava reservado sem marcar — refeita chamando ${chamadas.map((c) => c.name).join(', ')}`,
            payload: { original: textoFinal, trecho: promessa.trecho, chamadas: chamadas.map((c) => ({ nome: c.name, args: c.args })) },
            latencyMs: Math.round(performance.now() - t1),
          });
          return { messages: [refeita] } satisfies Partial<AgentStateType>;
        }
        const textoRefeito = refeita ? aiTextFromContent(refeita.content).trim() : '';
        const semPromessa = (t: string) =>
          !reservaSemMarcar(t, { marcouAgora: false, consultasValidas, primeiraLinhaDoModelo: linhaDoModelo }) && !(desmarcada && afirmaConfirmacao(t, { estrito: true }));
        const decisao = decidirSaidaDaPromessa({ textoFinal, promessa, textoRefeito, desmarcada, semPromessa, vazou: (t) => !!detectarVazamento(t) });
        const saida: 'refeita' | 'cortada' | 'neutra' = decisao.saida;
        if (decisao.saida === 'refeita') {
          textoFinal = decisao.texto;
          adotar(refeita);
        } else if (decisao.saida === 'cortada') {
          textoFinal = decisao.texto;
          soltarDeclaracao();
        } else {
          // Nem a refeita nem o corte tiraram a promessa: a original NÃO sai (achado do Codex, 19/10).
          textoFinal = desmarcada ? RECADO_DESMARCADA : PERGUNTA_NEUTRA;
          respostaFixa = true;
          soltarDeclaracao();
        }
        response.content = textoFinal;
        // Confirmação padronizada escrita sem marcar e que NÃO deu para refazer: a pergunta neutra é a saída, e a equipe é avisada (o paciente pode ter
        // pedido horário e ficou sem consulta marcada; a mensagem falsa não saiu, então nenhum outro vigia a enxerga).
        if (promessa.forma === 'confirmacao-padronizada' && saida === 'neutra' && !desmarcada && kommoClient && state.leadId) {
          await abrirTarefaParaEquipe({
            slug: unit.slug,
            unitId: unit.id,
            leadId: Number(state.leadId),
            kommo: kommoClient,
            recorder,
            motivo: 'confirmacao_sem_marcar',
          });
        }
        // Tarefa quando a resposta final cita a equipe/recepção/clínica (o recado fixo cita): sem adivinhar "promessa" pelo texto.
        if (desmarcada && (saida === 'neutra' || citaEquipe(textoFinal)) && kommoClient && state.leadId) {
          await abrirTarefaParaEquipe({
            slug: unit.slug,
            unitId: unit.id,
            leadId: Number(state.leadId),
            kommo: kommoClient,
            recorder,
            motivo: 'desmarcada',
          });
        }
        await recorder.step({
          kind: saida === 'neutra' ? 'ERROR' : 'THINKING',
          title:
            saida === 'refeita'
              ? `📅 Disse que estava reservado sem marcar — reescrita sem a promessa ("${promessa.trecho.slice(0, 80)}")`
              : saida === 'cortada'
                ? `📅 Disse que estava reservado sem marcar — o trecho saiu da resposta ("${promessa.trecho.slice(0, 80)}")`
                : `📅 Disse que estava reservado sem marcar e não consegui tirar — saiu a pergunta neutra ("${promessa.trecho.slice(0, 80)}")`,
          payload: { trecho: promessa.trecho, forma: promessa.forma, refeita: textoRefeito || null, final: textoFinal, erro: erroRefeita },
          latencyMs: Math.round(performance.now() - t1),
        });
      }

      // Taxa de reserva (Boa Vista, 27–28/10/2026): a chave Pix sai por código, e horário não é dado como garantido sem
      // consulta no CRM nem comprovante da taxa (taxa-de-reserva.ts). Depois das travas de cima: se elas já trocaram a
      // resposta, esta confere o que sobrou. Sem chave ou sem valor cadastrado, nada muda. Só unidade com a flag.
      // A decisão, a prova (consulta gravada, cartão pago) e o aviso à equipe moram em taxa-de-reserva-saida.ts.
      if (dadosDaTaxaDaUnidade) {
        const resumirDaTaxa = state.leadId ? tools.find((tl) => tl.name === 'resumir_lead_para_sdr') : undefined;
        const saidaDaTaxa = await aplicarTaxaDeReservaNaSaida(textoFinal, dadosDaTaxaDaUnidade, contextoDaTaxa(), {
          recorder,
          leadId: state.leadId ? Number(state.leadId) : null,
          ...provasDaTaxa,
          resumir: resumirDaTaxa,
          abrirTarefa:
            kommoClient && state.leadId
              ? () =>
                  abrirTarefaParaEquipe({
                    slug: unit.slug,
                    unitId: unit.id,
                    leadId: Number(state.leadId),
                    kommo: kommoClient,
                    recorder,
                    motivo: 'insistiu_na_clinica',
                    // o aviso padrão do Telegram diz "a equipe confirma em até 1 hora": não é o caso aqui; o aviso certo sai de aplicarTaxaDeReservaNaSaida
                    alertar: async () => undefined,
                  })
              : undefined,
          slug: unit.slug,
          alertar: (texto) => enviarTelegramSofia(texto),
        });
        if (saidaDaTaxa.troca) {
          respostaFixa = true;
          textoFinal = saidaDaTaxa.texto;
          response.content = textoFinal;
          soltarDeclaracao();
        }
      }

      // Sinal de alerta dito com todas as letras e o modelo NÃO avisou (26/10/2026): a regra de 21/10 estava no prompt e
      // Olímpia/Mossoró/Balsas/Rio Verde ficaram sem etiqueta, sem tarefa e sem aviso. Aqui o código passa pela mesma
      // ferramenta pausar_ia (etiqueta 🔴 PRIORIDADE + tarefa LIGAR AGORA + Telegram do João). Só frase sem ambiguidade
      // (sinal-de-alerta.ts); a fala vaga fica com o modelo, que pergunta UM sinal.
      const passe = await passarPorSinalNoTurno({
        unit,
        leadId: state.leadId,
        mensagens: nonSystemMessages,
        falasDoPaciente: mensagensDoPaciente,
        tools,
        recorder,
        textoFinal,
      });
      // A rede trocou o texto (mesmo com a pausa falha): a refeita da "pergunta final" não pode virar a frase do passe em
      // pergunta de venda com a IA ligada.
      const passouPorSinal = passe.avisou || passe.texto !== textoFinal;
      if (passe.texto !== textoFinal) {
        textoFinal = passe.texto;
        response.content = textoFinal;
        soltarDeclaracao();
      }

      // Valor da consulta DEPOIS DA DOR (regra da Suzanne, preco-depois-da-dor.ts): ele pediu o valor da consulta, já contou a dor (ou é a 2ª vez, ou não quer contar) e a resposta
      // saiu sem «R$». Refaz UMA vez com a instrução de dizer o valor da unidade e oferecer 2 horários; se a refeita também não servir (sem valor, horário inventado, falhou), o CÓDIGO põe a frase do valor das fontes antes da resposta que ia sair. Chave por
      // unidade: desligada = nada; «seco» = só o passo no rastro, sem 2ª chamada ao modelo. Recado nosso, passe de sinal de alerta, candidato, passagem à equipe e consulta
      // marcada/cancelada no turno ficam de fora.
      const estadoDoValor = precoDepoisDaDorEstado(unit.slug);
      // A GARANTIA no fim: depois do bloco abaixo ainda há trocas de texto (a «pergunta final», a pergunta repetida, o nome) e o `validar` pode mandar escrever de novo; nenhuma
      // confere o valor. Quando a trava agiu neste turno, `garantirOValor` roda de novo logo antes do guardrail e põe a frase se o valor sumiu.
      let garantirOValor: ((base: string) => Promise<string | null>) | null = null;
      if (estadoDoValor !== 'desligado' && !encerrou && !passouPorSinal && !respostaFixa && !marcouCandidatoNoTurno(nonSystemMessages)) {
        const feitasNoTurno = ferramentasDoTurno(nonSystemMessages);
        const foraDoEscopo =
          !!sinalNaFala(mensagensDoPaciente) ||
          !!falaDePacienteEmTratamento(falas) ||
          ['agendado', 'paciente', 'pos_consulta'].includes(paraEtapa.atual?.etapa ?? '') || // a etapa já calculada no estado do grafo (chave `etapa-no-estado`; sem chamada nova à Kommo): consulta marcada, em tratamento ou pós-consulta
          promptTemConsulta(promptDoTurno) || // já tem consulta de pé (marcada antes, pela recepção ou remarcada): o valor não é a pergunta, e horários novos seriam remarcação
          feitasNoTurno.some((f) => ['pausar_ia', 'agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'marcar_nao_paciente', 'fechar_lead'].includes(f));
        // quem falou de plano (Canaã: R$ 200) já recebeu o valor quando a Sofia diz o valor de plano da ficha: sem isso o código colava 350/250 na frente
        const valoresDaUnidade = valoresComOPlano(
          valoresDaConsulta(unit, ofertaDoTurno.valor?.oferta),
          valorDoPlanoDaUnidade([unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel, unit.systemPrompt], precosDaConsulta(unit)?.antecipado),
          falas,
        );
        const fraseDoValor = fraseDoValorDaConsulta(unit);
        garantirOValor = async (base) => {
          if (!valorObrigatorio || foraDoEscopo || !fraseDoValor || respostaTemOValor(base, valoresDaUnidade)) return null;
          const comFrase = anteporOValor(base, fraseDoValor);
          if (comFrase === base) return null;
          await recorder.step({
            kind: 'THINKING',
            title: tituloDoPasso({ motivo: valorMotivo, resultado: 'valor-pelo-codigo' }),
            payload: { motivo: valorMotivo, via: 'fim-do-turno', original: base, final: comFrase },
          });
          return comFrase;
        };
        const doValor = foraDoEscopo ? null : avaliarValorDaConsulta({ falas, fatos: fatosDoTurno.valor, resposta: textoFinal, valores: valoresDaUnidade });
        if (valorJaRefeito && !valorResultadoGravado) {
          // Segunda passagem do turno (a refeita foi consultar a agenda e voltou, já com a instrução no fim do sistema): agora a resposta tem de trazer o valor; se não trouxe, volta a ORIGINAL
          // (a que ia sair antes de a trava agir). A agenda dela já foi conferida pela trava da agenda, acima, nesta mesma passagem.
          valorResultadoGravado = true;
          valorInstrucaoPendente = null;
          const comValor = respostaTemOValor(textoFinal, valoresDaUnidade) && verificarSaida(textoFinal).ok;
          const textoDaVolta = textoFinal;
          // Se a refeita usou uma ferramenta que GRAVA (marcou a consulta, passou à equipe…), a resposta dela reflete esse efeito: fica como veio.
          const mudouOTurno = !comValor && foraDoEscopo;
          // Sem o valor na volta: o CAMINHO SEGURO (`anteporOValor`) — a frase do valor das fontes antes da resposta da volta (que já passou pela trava da agenda, com os horários) ou, se ela vazou
          // bastidor, antes da original. Sem a frase (fontes sem os dois valores) volta a original.
          let resultadoDaVolta: Parameters<typeof tituloDoPasso>[0]['resultado'] = comValor ? 'refeita' : mudouOTurno ? 'mudou-o-turno' : 'refeita-sem-valor';
          if (!comValor && !mudouOTurno) {
            const base = verificarSaida(textoDaVolta).ok && textoDaVolta.trim() ? textoDaVolta : valorTextoOriginal;
            const comFrase = anteporOValor(base, fraseDoValor);
            textoFinal = fraseDoValor && comFrase !== base ? comFrase : valorTextoOriginal || textoFinal;
            response.content = textoFinal;
            soltarDeclaracao();
            if (fraseDoValor && comFrase !== base) resultadoDaVolta = 'valor-pelo-codigo';
          }
          await recorder.step({
            kind: 'THINKING',
            title: tituloDoPasso({ motivo: valorMotivo, resultado: resultadoDaVolta }),
            payload: { motivo: valorMotivo, via: 'agenda-antes', comValor, original: valorTextoOriginal || null, refeita: textoDaVolta, final: textoFinal },
          });
        } else if (doValor?.dispara && doValor.motivo && !valorJaRefeito) {
          const motivo = doValor.motivo;
          const dadosDoPasso = { motivo, dorVia: doValor.dorVia ?? null, unidade: unit.slug };
          if (estadoDoValor === 'seco') {
            // uma vez por turno: a volta de uma ferramenta (reconsulta da agenda, correção do `validar`) passa por aqui de novo e contaria duas vezes o mesmo turno
            if (!valorResultadoGravado) {
              valorResultadoGravado = true;
              registrarSimulacao(unit, 'preco-depois-da-dor', { leadId: Number(leadIdDaConversa ?? state.leadId) || 0, acao: 'mandaria', alvo: 'mensagem', valor: motivo, motivo: 'a resposta saiu sem o valor da consulta e a regra manda o valor agora' });
              await recorder.step({ kind: 'THINKING', title: tituloDoPasso({ motivo, resultado: 'seco' }), payload: dadosDoPasso });
            }
          } else if (!podeRefazerNoPrincipal(respondeuPlanoB)) {
            // o plano B respondeu: sem 2ª chamada (o principal está fora), mas a frase do valor não precisa de modelo
            const comFrase = anteporOValor(textoFinal, fraseDoValor);
            const posFrase = comFrase !== textoFinal;
            valorJaRefeito = true;
            valorMotivo = motivo;
            valorResultadoGravado = true;
            valorObrigatorio = true;
            if (posFrase) {
              textoFinal = comFrase;
              response.content = comFrase;
              soltarDeclaracao();
            }
            await recorder.step({ kind: 'THINKING', title: tituloDoPasso({ motivo, resultado: posFrase ? 'valor-pelo-codigo' : 'plano-b' }), payload: dadosDoPasso });
          } else {
            valorJaRefeito = true;
            valorObrigatorio = true;
            valorMotivo = motivo;
            valorTextoOriginal = textoFinal;
            const instrucao = instrucaoRefazerComOValor({ motivo, frase: fraseDoValorDaConsulta(unit), taxaObrigatoria: !!unit.spineBookingRequiresPayment });
            const r = await refazerComInstrucao(instrucao);
            const chamadas = r.msg?.tool_calls ?? [];
            if (r.msg && chamadas.length > 0) {
              // A refeita foi consultar a agenda (consultar_horarios) para escrever com os 2 horários: o grafo roda a ferramenta e volta aqui. A instrução precisa SEGUIR com ela (a
              // mensagem de instrução da refeita não vai ao estado): fica no fim do sistema da próxima passagem, como a correção do `validar`, e sai quando o resultado é gravado.
              valorInstrucaoPendente = instrucao;
              await recorder.step({
                kind: 'THINKING',
                title: tituloDoPasso({ motivo, resultado: 'refeita-com-ferramenta' }),
                payload: { ...dadosDoPasso, chamadas: chamadas.map((c) => c.name) },
                latencyMs: r.ms,
              });
              return { messages: [r.msg] } satisfies Partial<AgentStateType>;
            }
            valorResultadoGravado = true;
            const textoRefeito = r.msg ? aiTextFromContent(r.msg.content).trim() : '';
            const textoOriginal = textoFinal;
            // A refeita roda DEPOIS da trava da agenda (acima): horário que ela escreveu sem a agenda deste turno, horário que já passou ou «manhã ou tarde?» não passam.
            const agendaServe = refeitaSemHorarioInventado(textoRefeito, agoraDaUnidade, consultasDaAgenda(nonSystemMessages).some((c) => c.noTurno));
            const serve = !!textoRefeito && respostaTemOValor(textoRefeito, valoresDaUnidade) && agendaServe && verificarSaida(textoRefeito).ok && !(await reabreAfirmacao(textoRefeito));
            let resultado: Parameters<typeof tituloDoPasso>[0]['resultado'] = serve ? 'refeita' : r.erro ? 'falhou' : 'refeita-sem-valor';
            if (serve) {
              textoFinal = textoRefeito;
              response.content = textoRefeito;
              adotar(r.msg);
            } else {
              // O CAMINHO SEGURO: a refeita não serviu (sem valor, com horário inventado, falhou) → a frase do valor das fontes vai antes da resposta que já ia sair.
              const comFrase = anteporOValor(textoOriginal, fraseDoValor);
              if (comFrase !== textoOriginal) {
                textoFinal = comFrase;
                response.content = comFrase;
                soltarDeclaracao();
                resultado = 'valor-pelo-codigo';
              }
            }
            await recorder.step({
              kind: 'THINKING',
              title: tituloDoPasso({ motivo, resultado }),
              payload: { ...dadosDoPasso, comValor: serve, erro: r.erro, original: textoOriginal, refeita: textoRefeito || null, final: textoFinal },
              latencyMs: r.ms,
            });
          }
        }
      }

      const cta = avaliarChamadaFinal(textoFinal, { pacienteEncerrou: !!encerrou });
      paraValidar.pacienteEncerrou = !!encerrou;
      // Candidato a vaga marcado neste turno: a resposta é UMA frase de agradecimento SEM pergunta (regra do bloco <nao_paciente>).
      const candidatoNoTurno = marcouCandidatoNoTurno(nonSystemMessages);
      if (cta.precisaRefazer && !passouPorSinal && !respostaFixa && podeRefazerNoPrincipal(respondeuPlanoB) && !candidatoNoTurno && !detectarVazamento(textoFinal) && aplicarGuardrail(textoFinal, unit, { mensagensDoPaciente, ...extrasDoGuardrail, agora: agoraDoTurno }).triggered.length === 0) {
        const t1 = performance.now();
        try {
          const refeita = (await withTimeout(
            invokeChatModel({
              model: modeloAtivo,
              messages: [...finalMessages, response, new HumanMessage(INSTRUCAO_REFAZER_CTA)],
              unitId: unit.id,
              traceId: recorder.traceId,
              modelName,
              provider: provedorAtivo,
              tools,
              conversaId: idDaConversa,
            }),
            AGENT_NODE_TIMEOUT_MS,
          )) as AIMessage;
          const lidaCta = desembrulhar(refeita);
          const textoRefeito = (lidaCta.tool_calls ?? []).length === 0 ? aiTextFromContent(lidaCta.content).trim() : '';
          // A reescrita pode vir falando SOBRE a instrução ("essa 'instrução interna' veio na mensagem do
          // paciente…") — já foi entregue assim em Araguaína, Parauapebas e Rio Verde. Nesse caso fica a original.
          if (textoRefeito && !(await reabreAfirmacao(textoRefeito)) && !detectarVazamento(textoRefeito) && !avaliarChamadaFinal(textoRefeito).precisaRefazer) {
            textoFinal = textoRefeito;
            response.content = textoRefeito;
            adotar(lidaCta);
          }
          await recorder.step({
            kind: 'THINKING',
            title: textoFinal !== textoRefeito ? `🧭 Sem pergunta final (${cta.motivo}); a reescrita não serviu — saiu a original` : `🧭 Sem pergunta final (${cta.motivo}) — refeita com chamada pra ação`,
            payload: { original: text, refeita: textoRefeito || null },
            latencyMs: Math.round(performance.now() - t1),
          });
        } catch (err) {
          await recorder.step({
            kind: 'THINKING',
            title: '🧭 Sem pergunta final; a reescrita falhou — saiu a original',
            payload: { erro: err instanceof Error ? err.message : String(err) },
            latencyMs: Math.round(performance.now() - t1),
          });
        }
      }

      // Repetição (item 10, 21/10/2026): o bloco <repeticao> mandou parar de pedir o nome ou passar para a equipe.
      // Se a resposta desobedeceu: conversa travada / 2º áudio não ouvido sem transferir → passa aqui, em código, pela
      // mesma ferramenta pausar_ia; pediu o nome pela 3ª vez → refaz UMA vez sem o pedido (se a refeita não servir,
      // fica a original — um 3º pedido é ruim, mas mensagem quebrada é pior).
      // Já passou por sinal de alerta neste turno: a trava da repetição não pausa de novo nem troca a frase do passe.
      const trava = passouPorSinal || candidatoNoTurno ? null : travaDaResposta(repeticao, textoFinal, ferramentasDoTurno(nonSystemMessages));
      // Pergunta de novo o que ele já respondeu (pergunta-respondida.ts): só quando nenhuma outra trava acima agiu e a resposta é do modelo.
      const repetidas = trava || passouPorSinal || candidatoNoTurno || respostaFixa ? [] : temasRepetidosNaResposta(textoFinal, respondidas);
      if (trava?.acao === 'passar_para_equipe') {
        const pausar = tools.find((t) => t.name === 'pausar_ia');
        let resultadoPausa: string | null = null;
        if (pausar && state.leadId) {
          try {
            resultadoPausa = String(await pausar.invoke({ leadId: Number(state.leadId), motivo: trava.motivo }));
          } catch (err) {
            resultadoPausa = `falhou: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        // Só troca a resposta se a pausa pegou: dizer "alguém da equipe continua" com a IA ainda ligada (unidade sem o
        // campo de pausa, pausar_ia desligada) seria prometer o que não aconteceu.
        const pausou = !!resultadoPausa && resultadoPausa.startsWith('OK');
        await recorder.step({
          kind: pausou ? 'THINKING' : 'ERROR',
          title: pausou
            ? `🔁 ${trava.motivo} e a IA não transferiu — passada para a equipe pelo código`
            : `🔁 ${trava.motivo} e a IA não transferiu; a pausa pelo código não pegou — saiu a resposta do modelo`,
          payload: { original: textoFinal, frase: trava.frase, pausa: resultadoPausa },
        });
        if (pausou) {
          textoFinal = trava.frase;
          response.content = textoFinal;
          textoDoCodigo = true;
          soltarDeclaracao();
        }
      } else if ((trava?.acao === 'refazer_sem_nome' || repetidas.length > 0) && !respondeuPlanoB) {
        const porNome = trava?.acao === 'refazer_sem_nome';
        const t1 = performance.now();
        let textoRefeito = '';
        let refeitaLida: AIMessage | null = null;
        try {
          const refeita = (await withTimeout(
            invokeChatModel({
              model: modeloAtivo,
              messages: [...finalMessages, response, new HumanMessage(porNome ? INSTRUCAO_REFAZER_SEM_NOME : instrucaoRefazerSemPerguntaRepetida(repetidas, respondidas))],
              unitId: unit.id,
              traceId: recorder.traceId,
              modelName,
              provider: provedorAtivo,
              tools,
              conversaId: idDaConversa,
            }),
            AGENT_NODE_TIMEOUT_MS,
          )) as AIMessage;
          const lida = desembrulhar(refeita);
          refeitaLida = lida;
          textoRefeito = (lida.tool_calls ?? []).length === 0 ? aiTextFromContent(lida.content).trim() : '';
        } catch (err) {
          logger.warn({ err: String(err), unit: unit.slug }, 'repetição: a resposta refeita (sem o nome ou sem a pergunta repetida) falhou — fica a original');
        }
        const semOPedido = porNome ? !pedeNome(textoRefeito) : temasRepetidosNaResposta(textoRefeito, respondidas).length === 0;
        // A refeita da PERGUNTA REPETIDA (atrás da chave) roda DEPOIS das travas do turno e não pode desfazê-las: sem horário novo ou vencido,
        // sem "manhã ou tarde?", sem sondagem de objeção que ele não levantou, sem o 3º pedido de nome. Falhou: fica o rascunho.
        // A refeita do NOME segue exatamente como era (sem chave): só `semOPedido`, vazamento e reabertura de afirmação.
        const passaAsTravasDoTurno =
          porNome ||
          (!refeitaTrazHorarioNovo(textoFinal, textoRefeito, agoraDaUnidade) &&
            !perguntaTurnoSemHorario(textoRefeito, agoraDaUnidade) &&
            !objecaoInventada(falas, textoRefeito) &&
            !(pararDePedirNome(repeticao) && pedeNome(textoRefeito)));
        const serve = !!textoRefeito && semOPedido && passaAsTravasDoTurno && !detectarVazamento(textoRefeito) && !(await reabreAfirmacao(textoRefeito));
        if (serve) {
          textoFinal = textoRefeito;
          response.content = textoRefeito;
          adotar(refeitaLida);
        }
        await recorder.step({
          kind: 'THINKING',
          title: porNome
            ? serve
              ? `🔁 Pediu o nome pela ${repeticao.pedidosDeNome + 1}ª vez — refeita sem o pedido`
              : `🔁 Pediu o nome pela ${repeticao.pedidosDeNome + 1}ª vez; a refeita não serviu — saiu a original`
            : serve
              ? `🔁 Perguntou de novo o que ele já respondeu (${repetidas.join(', ')}) — refeita sem a pergunta`
              : `🔁 Perguntou de novo o que ele já respondeu (${repetidas.join(', ')}); a refeita não serviu — saiu a original`,
          payload: { refeita: textoRefeito || null, final: textoFinal, ...(porNome ? {} : { repetidas, respondidas }) },
          latencyMs: Math.round(performance.now() - t1),
        });
      }

      // Mandou só um áudio, foto ou arquivo que ninguém leu e a resposta não diz isso (silêncio, despedida, "ótimo!" como se tivesse
      // ouvido): sai a frase fixa que pede para escrever, com os horários da mesa (midia-nao-lida.ts). Nunca depois de uma passagem
      // para a equipe, e nunca duas vezes seguidas.
      let midiaFixa = false;
      if (!trava && !passouPorSinal && !candidatoNoTurno && !respostaFixa && midiaNaoLidaLigada(unit.slug)) {
        const fixa = respostaDeMidiaNaoLida({
          // o texto EFETIVO do turno, com o <conversa_oficial> (equipe, áudio recuperado): `userMessage` o tira
          entrada: textoEfetivoDoTurno,
          resposta: textoFinal,
          ferramentas: ferramentasDoTurno(nonSystemMessages),
          falas,
          agoraLocal: agoraDaUnidade,
        });
        if (fixa) {
          respostaFixa = true;
          midiaFixa = true;
          await recorder.step({
            kind: 'THINKING',
            title: `📎 Mídia que ninguém leu (${fixa.tipo}) e a resposta não dizia isso — saiu o pedido para escrever`,
            payload: { original: textoFinal, final: fixa.texto, tipo: fixa.tipo },
          });
          textoFinal = fixa.texto;
          response.content = fixa.texto;
          soltarDeclaracao();
        }
      }

      // Ele agradeceu, se despediu ou disse que vai se organizar (paciente-encerrou.ts): a resposta não empurra horário.
      // Quem retoma é a régua. Corte em código, sem modelo — sobra a parte calorosa, ou a despedida curta.
      if (encerrou && !midiaFixa && empurraHorario(textoFinal, agoraDaUnidade)) {
        const semEmpurrao = semEmpurrarHorario(textoFinal, agoraDaUnidade, encerrou);
        await recorder.step({
          kind: 'THINKING',
          title: `🤝 Paciente ${encerrou === 'agradeceu' ? 'agradeceu/se despediu' : encerrou === 'concordou' ? 'só concordou depois da despedida' : 'disse que vai se organizar'} e a resposta empurrava horário — o empurrão saiu`,
          payload: { original: textoFinal, final: semEmpurrao },
        });
        textoFinal = semEmpurrao;
        response.content = semEmpurrao;
        soltarDeclaracao();
      }
      // Ele encerrou: a resposta não termina com a muleta «Combinado?» — pede mais uma resposta e a conversa não acaba (vira «Combinado!»; «Pode ser?» e as outras perguntas ficam). lib/encerramento.ts
      // Recado nosso (`respostaFixa`) não é reescrito.
      if (encerrou && !respostaFixa && typeof textoFinal === 'string') {
        const semMuleta = semPerguntaMuletaNoFim(textoFinal);
        if (semMuleta !== textoFinal) {
          await recorder.step({ kind: 'THINKING', title: '🤝 Paciente encerrou e a resposta terminava com «Combinado?» — virou afirmação', payload: { original: textoFinal, final: semMuleta } });
          textoFinal = semMuleta;
          response.content = semMuleta;
          soltarDeclaracao();
        }
      }

      // Chave `pix-depois-de-marcar` (chave Pix fixa): o aceite pelo que a Sofia ENVIA — a resposta final traz a chave Pix da unidade. Vale para o botão e
      // para quem DIGITA ("pode ser no pix", "manda a chave", "pix"…; os botões estão mortos na rede). Não vale no turno que acabou de marcar (a confirmação
      // pode citar a chave sem ele ter escolhido) nem sem o marcador da oferta (gravarAceiteDoPix confere). O link/código do sinal já é tratado por gerar_sinal_pix.
      if (
        state.leadId &&
        aceitePelaResposta({
          chaveLigada: pixDepoisDeMarcar(unit, { semAntecipado: unidadeSemAntecipado(unit), taxaObrigatoria: !!unit.spineBookingRequiresPayment }),
          chaveFixaComPrecos: aceiteDeChaveFixa,
          ferramentasDoTurno: ferramentasDoTurno(nonSystemMessages),
          resposta: textoFinal,
          chavePix: unit.pixKey,
        })
      ) {
        registrarAceiteDoPix('resposta');
      }

      // Diminutivo sai aqui, no ÚNICO ponto onde a resposta ao paciente é finalizada — antes de
      // qualquer caminho de entrega (chat com botões, Salesbot legado, MODO WIDGET). Ficava nos
      // serviços de entrega e era errado por dois motivos: o modo widget escapava, e o
      // sanitizador do cliente Kommo também escreve CAMPO, NOTA e TAREFA — ou seja, uma
      // observação do paciente ("sente uma dorzinha ao levantar") era reescrita no cartão,
      // mudando o que ele disse. Aqui só passa mensagem que vai para o paciente.
      // Nome de profissional que não veio da agenda AGORA sai da resposta (ver nome-na-resposta.ts).
      // Antes das travas de tom, para elas continuarem envolvendo textoFinal no guardrail.
      const comNomeChecado = semNomeForaDaAgenda(textoFinal, promptDoTurno, nonSystemMessages);
      if (comNomeChecado.removidos.length > 0) {
        await recorder.step({
          kind: 'THINKING',
          title: `🪪 Nome de profissional que não veio da agenda agora saiu da resposta (${comNomeChecado.removidos.join(', ')})`,
          payload: { original: textoFinal, reescrito: comNomeChecado.texto, removidos: comNomeChecado.removidos },
        });
        textoFinal = comNomeChecado.texto;
        response.content = textoFinal;
      }
      // Nome do PACIENTE que não apareceu em lugar nenhum do turno sai do vocativo (ver vocativo-inventado.ts).
      const semNomeInventado = semVocativoInventado(textoFinal, promptDoTurno, nonSystemMessages);
      if (semNomeInventado.removidos.length > 0) {
        await recorder.step({
          kind: 'THINKING',
          title: `🪪 Nome do paciente que não apareceu na conversa saiu da resposta (${semNomeInventado.removidos.join(', ')})`,
          payload: { original: textoFinal, reescrito: semNomeInventado.texto, removidos: semNomeInventado.removidos },
        });
        textoFinal = semNomeInventado.texto;
        response.content = textoFinal;
      }
      // "Dra. Sofia" → "Sofia" nas clínicas Doutor Hérnia (decisão do João, 21/10) — ver rede-doutor-hernia.ts.
      // A rede (cache de 10 min) reconhece o slug de resgate que divide o Kommo de uma clínica DH.
      const rede = await carregarRede().catch(() => [] as UnidadeDaRede[]);
      const semDra = semDraSofiaNaDH(textoFinal, unit, rede);
      if (semDra !== textoFinal) {
        textoFinal = semDra;
        response.content = textoFinal;
      }
      // Turno de aviso urgente: se o corte do pronto-socorro levar a resposta inteira, sai a frase do passe (não a de reserva).
      // Lastro da regra do dia da semana: a data de horário consultado ou de consulta marcada NESTE turno, ou a da consulta de pé que o prompt já traz (nada de consulta nova; se o turno remarcou ou cancelou, a de antes sai).
      // O valor da consulta é obrigatório até aqui (preco-depois-da-dor.ts): as trocas de texto de depois do bloco da trava não o apagam. Recado nosso, passe de alerta e passagem à equipe ficam de fora.
      if (garantirOValor && !respostaFixa && !passouPorSinal && trava?.acao !== 'passar_para_equipe') {
        const comValor = await garantirOValor(textoFinal);
        if (comValor) {
          textoFinal = comValor;
          response.content = comValor;
          soltarDeclaracao();
        }
      }
      const lastroDoDia = lastroDoTurno({ resultados: doTurno, agoraLocal: agoraLocalISO(fusoDaUnidade(unit), agoraDoTurno), prompt: promptDoTurno });
      const guardBruto = aplicarGuardrail(semIntimidade(semDiminutivo(textoFinal)), unit, {
        ...extrasDoGuardrail,
        agora: agoraDoTurno,
        datasComLastro: lastroDoDia,
        mensagensDoPaciente,
        fraseDeReserva: passouPorSinal ? fraseDoPasse(retornoDaEquipe(unit), pacienteFalouDePs(mensagensDoPaciente)) : undefined,
        // Marcou, remarcou, cancelou ou confirmou presença neste turno: a resposta é a única que o paciente recebe com o dia e a hora; o guardrail não a troca pela frase do passe
        // (turno de alerta) nem por «vou confirmar com a equipe» (marcador do roteiro). Vale em QUALQUER turno, não só no de alerta.
        consultaMarcada: consultaMarcadaNoTurno(doTurno),
        // 1ª resposta da conversa (`isFirstTurn`, fixado no começo do turno, E a clínica ainda não falou: `state.clinicaJaFalou` vem da rota oficial do Kommo, que `isFirstTurn` não enxerga porque
        // a fala da equipe, o salesbot de boas-vindas e o aviso de fora do horário chegam no bloco <conversa_oficial> colado na fala do paciente, nunca como AIMessage): sem «Bom dia/Boa tarde/Boa noite»
        // na abertura, a chave `saudacao-pela-hora` acrescenta o da hora local da unidade.
        // Recado nosso (aviso urgente, comprovante, mídia sem leitura, frase da trava) não é a fala da Sofia: não leva cumprimento. A régua e a cutucada não passam por aqui.
        primeiraResposta: isFirstTurn && !state.clinicaJaFalou && !passouPorSinal && !candidatoNoTurno && !respostaFixa && !trava,
      });
      // O que o guardrail devolve (correção ou texto de reserva) passa pela mesma trava do nome.
      const guard = { ...guardBruto, text: semDraSofiaNaDH(guardBruto.text, unit, rede) };
      // Revisora de saída (modo seco): o status do paciente só o prompt DESTE turno sabe. Fica guardado por traceId para o `processAgent`
      // entregá-lo à revisora depois do envio — aqui nada é decidido nem alterado (ver lib/revisora-de-saida-contexto.ts).
      guardarStatusDoPrompt(unit.slug, recorder.traceId, promptDoTurno);
      if (guard.rewritten) {
        textoDoCodigo = true;
        const ultimaIA = [...nonSystemMessages].reverse().find((m) => m.getType() === 'ai');
        const textoUltima = ultimaIA ? aiTextFromContent(ultimaIA.content) : '';
        const repetindo = normalizarResposta(textoUltima) === normalizarResposta(guard.text);

        if (repetindo) {
          await recorder.step({
            kind: 'ERROR',
            title: `🔁 Guardrail em LOOP (${guard.triggered.join(', ')}) — repetiria a mesma resposta; escalando`,
            payload: { original: textoFinal, reescrito: guard.text, motivos: guard.triggered },
          });
          response.content = FALLBACK_LOOP_GUARDRAIL;
        } else {
          response.content = guard.text;
          await recorder.step({
            kind: 'THINKING',
            title: `🛡️ Guardrail reescreveu a resposta (${guard.triggered.join(', ')})`,
            payload: { original: textoFinal, reescrito: guard.text, motivos: guard.triggered },
          });
          // Se a reescrita do guardrail (tom, preço corrigido…) levou o valor da consulta que a trava tinha posto, ele volta — menos quando a reescrita é de SEGURANÇA (pronto-socorro, alerta, regra clínica…).
          if (garantirOValor && !respostaFixa && !passouPorSinal && trava?.acao !== 'passar_para_equipe' && deveGarantirDepoisDoGuardrail(guard)) {
            const comValor = await garantirOValor(guard.text);
            // o grafo devolve `decision: guard.text`: o texto novo tem de ir nos dois (achado do Codex)
            if (comValor) {
              response.content = comValor;
              guard.text = comValor;
            }
          }
        }
      }

      // Saudação pela hora (saudacao-pela-hora.ts): a troca do cumprimento já está em `guard.text` (só no ligado) e NÃO conta como texto do código (`guard.rewritten`),
      // então o `validar` segue valendo neste turno. Aqui se acerta o histórico (`response.content`, que no rewritten já foi acertado acima) e a DECLARAÇÃO do `responder`:
      // o `validar` só a confere se `mesmoTexto(declarada, texto que sai)` >= 0,85, e a troca de 2 palavras derrubaria isso em mensagem curta (perderia `passa-sem-pausar`).
      // O rastro e o registro (`automacao_simulacoes`: só o par «de → para», a hora local e o código do motivo, nunca o texto) vêm depois da confirmação padronizada, que pode trocar tudo.
      if (guard.saudacao?.trocou) {
        if (!guard.rewritten) response.content = guard.text;
        respostaEstruturada = saudacaoNaDeclaracao(respostaEstruturada, guard.saudacao);
      }

      // Dia da semana pela data (dia-da-semana-pela-data.ts): a troca já está em `guard.text` (só no ligado) e NÃO conta como texto do código (`guard.rewritten`), então o `validar` segue
      // valendo neste turno. Aqui se acerta o histórico (`response.content`, que no rewritten já foi acertado acima) e a DECLARAÇÃO do `responder`: o `validar` só a confere se
      // `mesmoTexto(declarada, texto que sai)` >= 0,85, e a troca de uma palavra derrubaria isso em mensagem curta (perderia `passa-sem-pausar`).
      // O rastro e o registro (`automacao_simulacoes`: o par «de → para», a data e o código do motivo, nunca o texto) vêm depois da confirmação padronizada, que pode trocar tudo.
      const trocouODia = !!guard.diaDaSemana?.decisoes.some((d) => d.trocou);
      if (trocouODia) {
        if (!guard.rewritten) response.content = guard.text;
        respostaEstruturada = diaDaSemanaNaDeclaracao(respostaEstruturada, agoraDoTurno, fusoDaUnidade(unit), lastroDoDia);
      }

      // Automação em SECO que teria agido no guardrail (hoje só a `convenio-nota-parecer`): um passo por decisão, só motivo e contagem (sem texto de paciente). A resposta já saiu como a da main.
      for (const d of guard.seco ?? []) {
        await recorder.step({
          kind: 'THINKING',
          title: `📄 seco: ${d.decisao} — ${d.automacao} (${d.documentos.join(' e ')}; a trava de hoje corta ${d.oracoesQueAMainCorta} oração(ões))`,
          payload: { seco: true, automacao: d.automacao, decisao: d.decisao, reconhecedor: d.reconhecedor, documentos: d.documentos, oracoesQueAMainCorta: d.oracoesQueAMainCorta },
        });
      }

      // Modelo fixo de confirmação da unidade (Salto, Tatuí): REDE DE SEGURANÇA. A ferramenta agendar_consulta já montou a mensagem e mandou o modelo copiá-la;
      // aqui, se ele não copiou, a resposta é trocada por ela (ou, no turno de aviso urgente, a mensagem vai DEPOIS do aviso, sem apagá-lo). A decisão de haver modelo
      // foi da ferramenta (que leu o banco), não da `unit` em cache: sem mensagem registrada neste turno nada muda. Recados fixos do código (comprovante, mídia sem
      // leitura, candidato) não são trocados — e aí o cartão de chegada sai como sempre, porque a mensagem NÃO foi ao paciente.
      // A confirmação padronizada tomou o texto? UMA marca para a saudação e para o dia da semana: «trocada» = a mensagem do molde ficou no lugar da resposta; «anexada» = o aviso do modelo
      // (turno de aviso urgente) FICA e o molde vai depois, então cada troca só se perdeu se a frase dela sumiu do texto que sai.
      let confirmacao: 'nenhuma' | 'anexada' | 'trocada' = 'nenhuma';
      const mensagemPadrao = mensagemPadronizadaDoTurno(recorder.traceId);
      if (mensagemPadrao && !respostaFixa && !candidatoNoTurno && response.content !== FALLBACK_LOOP_GUARDRAIL) {
        const saida = aplicarConfirmacaoNaSaida(guard.text, mensagemPadrao, passouPorSinal);
        marcarConfirmacaoAplicada(recorder.traceId);
        if (saida.como !== 'ja-estava') {
          await recorder.step({
            kind: 'THINKING',
            title:
              saida.como === 'anexada'
                ? '📝 Confirmação padronizada: turno de aviso urgente — o aviso ficou e a mensagem do modelo fixo foi anexada depois'
                : '📝 Confirmação padronizada da unidade: o texto do modelo de linguagem foi trocado pela mensagem montada',
            payload: { original: guard.text, final: saida.texto },
          });
          textoDoCodigo = true;
          confirmacao = saida.como === 'anexada' ? 'anexada' : 'trocada';
          response.content = saida.texto;
          guard.text = saida.texto;
        }
      }

      // O texto que sai ainda é a resposta que o guardrail (ou o dia/saudação trocados) entregou? `aindaNoTexto` = a frase trocada sobreviveu (só importa na confirmação «anexada»).
      const textoTomado = (aindaNoTexto: boolean) => response.content === FALLBACK_LOOP_GUARDRAIL || confirmacao === 'trocada' || (confirmacao === 'anexada' && !aindaNoTexto);

      // Rastro e registro da saudação pela hora, já sabendo se a resposta que sai ainda é a que foi (ou seria) trocada (o recado do loop do guardrail e a confirmação padronizada tomam o lugar dela).
      // `motivo === 'trocada'` vale no seco também: lá a troca não acontece (`trocou` é falso), mas se o recado do loop ou a confirmação tomariam o texto, a decisão «trocaria» não vale e não é anotada.
      // Em turno que o `validar` refaz, cada volta que passa por aqui anota a sua decisão (um registro por cartão: a última que ANOTOU vale); uma volta SEM cumprimento fora de hora
      // não anota nada e, portanto, não apaga o que a volta anterior anotou (limite declarado no PR).
      if (guard.saudacao) {
        const sd = guard.saudacao;
        const substituida = (sd.motivo === 'trocada' || sd.motivo === 'inserida') && textoTomado(saudacaoSegueNoTexto(guard.text, sd));
        if (!substituida) registrarDaSaudacao(unit, Number(state.leadId || leadIdDaConversa || 0), sd);
        await recorder.step({
          kind: 'THINKING',
          title: substituida
            ? `🕐 Saudação ${sd.trocou ? (sd.motivo === 'inserida' ? 'acrescentada' : 'trocada') : sd.motivo === 'inserida' ? 'que seria acrescentada' : 'que seria trocada'} pela hora local, mas a resposta foi substituída depois (${sd.dito} → ${sd.certo}, ${sd.hora})`
            : sd.trocou
              ? sd.motivo === 'inserida'
                ? `🕐 1ª resposta sem cumprimento: acrescentado «${sd.certo}» pela hora local (${sd.hora})`
                : `🕐 Saudação trocada pela hora local (${sd.dito} → ${sd.certo}, ${sd.hora})`
              : sd.motivo === 'inserida'
                ? `🕐 1ª resposta sem cumprimento, só no papel: acrescentaria «${sd.certo}» pela hora local (${sd.hora})`
                : `🕐 Saudação fora de hora, ${sd.estado === 'seco' ? 'só no papel' : 'deixada como está'} (${sd.dito}, ${sd.hora}: ${sd.motivo})`,
          payload: { automacao: ID_AUTOMACAO_SAUDACAO, estado: sd.estado, dito: sd.dito, certo: sd.certo, hora: sd.hora, motivo: sd.motivo, trocou: sd.trocou && !substituida },
        });
      }

      // 1ª resposta em que a regra NÃO acrescenta cumprimento porque a clínica já falou (equipe, salesbot de boas-vindas, aviso de fora do horário): fica no rastro, para a bateria e a medição
      // separarem «a regra está desligada» de «a regra viu a clínica falando» (só com a chave em seco ou ligada; um passo por 1ª resposta)
      if (!guard.saudacao && isFirstTurn && state.clinicaJaFalou && saudacaoPelaHoraEstado(unit.slug) !== 'desligado') {
        await recorder.step({
          kind: 'THINKING',
          title: '🕐 1ª resposta sem cumprimento acrescentado: a clínica já falou antes (equipe, boas-vindas ou aviso automático)',
          payload: { automacao: ID_AUTOMACAO_SAUDACAO, motivo: 'clinica_ja_falou' },
        });
      }

      // Rastro e registro do dia da semana pela data, já sabendo se a resposta que sai ainda é a que foi (ou seria) trocada. Mesma marca da saudação (`textoTomado`): o recado do loop do guardrail e a
      // confirmação padronizada tomam o lugar dela; no seco o «trocaria» de um texto tomado também não é anotado (`motivo === 'trocado'` vale nos dois estados).
      if (guard.diaDaSemana) {
        for (const d of guard.diaDaSemana.decisoes) {
          const substituida = d.motivo === 'trocado' && textoTomado(diaSegueNoTexto(guard.text, d));
          if (!substituida) registrarDoDia(unit, Number(state.leadId || leadIdDaConversa || 0), d);
          await recorder.step({
            kind: 'THINKING',
            title: substituida
              ? `📅 Dia da semana ${d.trocou ? 'trocado' : 'que seria trocado'} pela data, mas a resposta foi substituída depois (${d.de} → ${d.para}, ${d.data})`
              : d.trocou
                ? `📅 Dia da semana trocado pela data (${d.de} → ${d.para}, ${d.data})`
                : `📅 Dia da semana não bate com a data ${d.data} (${d.de}, calendário: ${d.para || 'data inválida'}): ${guard.diaDaSemana.estado === 'seco' ? 'só no papel' : 'deixado como está'} (${d.motivo})`,
            payload: { automacao: ID_AUTOMACAO_DIA_DA_SEMANA, estado: guard.diaDaSemana.estado, de: d.de, para: d.para, data: d.data, motivo: d.motivo, trocou: d.trocou && !substituida },
          });
        }
      }

      // Chave `emoji-da-unidade`: a unidade que proíbe emoji só manda os emojis que os textos dela trazem (o ✨ do roteiro fica, o 😊 do modelo sai). Por último, depois da confirmação
      // padronizada: só o que os textos da unidade trazem (modelo de confirmação, papel) passa inteiro. Não marca `textoDoCodigo`: é só o emoji, a resposta continua sendo a do modelo para o `validar`.
      const semEmoji = semEmojiDaUnidade(guard.text, unit);
      if (semEmoji.removidos.length > 0) {
        await recorder.step({
          kind: 'THINKING',
          title: `🧹 Emoji fora do que a unidade autoriza: ${semEmoji.removidos.join(' ')} — tirado da resposta`,
          payload: { original: guard.text, final: semEmoji.texto },
        });
        guard.text = semEmoji.texto;
        if (response.content !== FALLBACK_LOOP_GUARDRAIL) response.content = semEmoji.texto; // o histórico do grafo também fica sem o emoji que o modelo não deveria copiar depois
      }

      // Frase repetida, SÓ EM SECO (frase-repetida.ts, chave por unidade): a resposta traz uma frase quase igual a uma das últimas falas da própria Sofia. Aqui NADA muda — o texto que
      // sai é o de sempre e não há chamada extra ao modelo: o passo no rastro diz o motivo e quantas palavras um corte tiraria (sem texto de paciente), para medir antes de cortar.
      // A análise é feita sobre o texto da VOLTA em que este código roda, DEPOIS do guardrail (que pode trocar a resposta inteira por FALLBACK_PRECO, FALLBACK_LACUNA, a frase do passe ou
      // FALLBACK_LOOP_GUARDRAIL) e da confirmação padronizada. O passo diz se o código trocou a resposta do modelo (`respostaTrocadaPeloCodigo`), para a leitura separar os dois casos.
      // LIMITE CONHECIDO (declarado, não consertado): conta UMA vez por traceId, e o `validar` pode refazer o turno e voltar aqui; nesse caso fica gravada a 1ª VOLTA (que pode não ser a que saiu) e a que
      // saiu NÃO é gravada. Saber qual volta sai só se sabe depois do `validar`; por isso a leitura do seco é por amostra, turno a turno. Mesmos portões da pergunta repetida (nada sobre resposta fixa, passagem à equipe ou turno que marcou).
      // Falha da conferência NUNCA vira falha da resposta.
      if (fraseRepetidaRegistra(unit.slug) && !trava && !passouPorSinal && !candidatoNoTurno && !respostaFixa && !midiaFixa && repetidas.length === 0) {
        try {
          const textoQueSai = response.content === FALLBACK_LOOP_GUARDRAIL ? FALLBACK_LOOP_GUARDRAIL : guard.text;
          const analise = analiseDoSeco({ texto: textoQueSai, falas, consultaMarcada: consultaMarcadaNoTurno(doTurno) });
          if (analise && contarUmaVezPorTurno(recorder.traceId)) {
            await recorder.step({
              kind: 'THINKING',
              title: analise.titulo,
              payload: {
                seco: true,
                motivo: analise.motivo,
                frases: analise.frases,
                palavrasQueSairiam: analise.palavrasQueSairiam,
                palavrasNoTotal: analise.palavrasNoTotal,
                similaridadeMaxima: analise.similaridadeMaxima,
                respostaTrocadaPeloCodigo: similaridade(textoFinal, textoQueSai) < 0.8,
              },
            });
          }
        } catch (err) {
          logger.warn({ err, unit: unit.slug }, 'frase repetida (seco): a conferência falhou — a resposta segue como estava');
        }
      }

      // Modelos inteligentes (entrega A): só REGISTRA, em segundo plano, o que a resposta fez com os modelos (usou, escreveu livre havendo modelo, nenhum serviu). Nada muda no texto; falha nunca vira falha da resposta.
      // Mesmos portões da frase repetida (nada sobre resposta fixa do código, passagem à equipe ou turno que marcou), nunca na simulação (não grava no banco de verdade) e nunca quando o
      // texto que sai é do código (`textoDoCodigo`: guardrail que reescreveu ou confirmação padronizada; ou o aviso do guardrail em laço): a linha é sobre a decisão da Sofia.
      if (
        modelosEstado !== 'desligado' &&
        turnoRegistravel({
          simulacao: Boolean(sim),
          trava: Boolean(trava),
          passouPorSinal: Boolean(passouPorSinal),
          candidatoNoTurno: Boolean(candidatoNoTurno),
          respostaFixa: Boolean(respostaFixa),
          midiaFixa: Boolean(midiaFixa),
          textoDoCodigo,
          guardrailEmLaco: response.content === FALLBACK_LOOP_GUARDRAIL,
          frasesRepetidas: repetidas.length,
        })
      ) {
        void registrarTurno({
          unit,
          leadId: leadIdDaConversa ?? (state.leadId || null),
          traceId: recorder.traceId,
          fala: userMessage ?? '',
          resposta: guard.text,
          turno: modelosDoTurno,
          estado: modelosEstado,
        });
      }

      if (kommoClient && unit.collectNameEnabled && userMessage && state.leadId) {
        const lastAssistant = [...nonSystemMessages].reverse().find((m) => m.getType() === 'ai');
        const lastAssistantText = lastAssistant
          ? typeof lastAssistant.content === 'string'
            ? lastAssistant.content
            : JSON.stringify(lastAssistant.content)
          : null;
        const detected = detectNameDisclosure(userMessage, { nameWasAsked: askedForName(lastAssistantText) });
        if (detected) {
          await maybeAutoUpdateLeadTitle({
            recorder,
            kommo: kommoClient,
            leadId: state.leadId,
            name: detected,
            tz: fusoDaUnidade(unit),
          });
        }
      }

      // resposta do modelo (não do passe de alerta nem texto fixo do código): o `validar` pode conferir
      paraValidar.pular = respostaFixa || passouPorSinal || textoDoCodigo;
      return {
        messages: [response],
        decision: guard.text,
        // o que o modelo declarou em `responder`: o `validar` só o usa se o texto final ainda for a própria mensagem
        // Sempre que a chave está ligada: a declaração desta volta SUBSTITUI a da volta anterior do mesmo turno (volta do `validar` em texto puro,
        // ou texto trocado por uma trava, não pode herdar a declaração da resposta que saiu) — `resposta: undefined` apaga no `mesclarFatos`.
        ...(respostaEstruturadaLigada ? { fatosDoTurno: { traceId: state.traceId || recorder.traceId, resposta: respostaEstruturada ?? undefined }, flowVersion: FLOW_VERSION_ATUAL } : {}),
      } satisfies Partial<AgentStateType>;
    }

    return { messages: [response] } satisfies Partial<AgentStateType>;
  };

  const toolNode = new ToolNode(tools);

  const shouldContinue = (state: AgentStateType): 'tools' | 'validar' | typeof END => {
    const last = state.messages[state.messages.length - 1] as AIMessage | undefined;
    if (last && Array.isArray(last.tool_calls) && last.tool_calls.length > 0) {
      return 'tools';
    }
    // `validar-antes-de-enviar` desligada: direto ao fim, sem superstep (nem escrita de checkpoint) a mais.
    return validarEstado === 'desligado' ? END : 'validar';
  };

  /**
   * Confere a resposta final contra o ESTADO do turno (fatos que as ferramentas gravaram) e a configuração da unidade — validar-resposta.ts.
   * Seco: registra «🧪 validar teria barrado: <motivo>» e deixa as travas por regex agirem. Ligado: volta UMA vez ao agente com a instrução.
   * A volta tira do estado a resposta reprovada (RemoveMessage): o histórico guarda só a corrigida.
   */
  const validarNode = async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    paraValidar.voltou = false;
    paraValidar.instrucaoPendente = null;
    paraValidar.textoReprovado = null;
    const texto = (state.decision ?? '').toString().trim();
    if (paraValidar.pular || !texto) return {};
    const tratar = (m: BaseMessage) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
    const entrada = {
      texto,
      fatos: fatosDoTurnoAtual(state.fatosDoTurno, state.traceId || recorder.traceId),
      resposta: fatosDoTurnoAtual(state.fatosDoTurno, state.traceId || recorder.traceId)?.resposta ?? null,
      resultadosDeFerramentas: state.messages.filter((m) => m.getType() === 'tool').map(tratar),
      falasDeFora: state.messages.filter((m) => m.getType() === 'human').map(tratar),
      prompt: paraValidar.prompt,
      unidade: {
        clinicAddress: unit.clinicAddress,
        clinicMapUrl: unit.clinicMapUrl,
        fontesDoEndereco: [unit.sourceProdutos, unit.systemPrompt],
        sinal: sinalDaUnidade(unit),
        conveniosAceitos: null,
        primeiraLinhaDoModelo: modeloDaConfirmacao(unit)?.split('\n')[0] ?? null,
      },
      pacienteEncerrou: paraValidar.pacienteEncerrou,
      // Horários que só existem numa consulta VENCIDA (etapa-no-estado): citá-los sem consultar de novo neste turno é o «horário velho re-oferecido»
      horariosVencidos: etapaLigada && paraEtapa.atual?.consultaVelha ? paraEtapa.atual.horariosVencidos : undefined,
      pausouNoTurno: pausaDoTurno(chamadasDoTurno(state.messages.filter((m) => m.getType() !== 'system'))).pausou,
    };
    let achados = validarResposta(entrada);
    // «Marcou antes e o prompt não trouxe a consulta»: o vínculo gravado por agendar_consulta é prova (como na trava de texto). Só é lido se a regra disparou.
    if (achados.some((a) => a.motivo === 'marcacao-sem-crm') && state.leadId) {
      const vinculo = await agendamentoDoVinculo(unit.id, Number(state.leadId), fusoDaUnidade(unit)).catch(() => null);
      if (vinculo) achados = validarResposta({ ...entrada, consultaDoVinculo: vinculo });
    }
    if (achados.length === 0) return {};
    const { voltar, passos } = decidirDaValidacao(validarEstado, achados, paraValidar.voltasDoTurno);
    for (const p of passos) await recorder.step({ kind: 'THINKING', title: p.title, payload: { ...p.payload, resposta: texto.slice(0, 600) } });
    const ultima = state.messages[state.messages.length - 1];
    // sem id não há como tirar a resposta reprovada do histórico: voltar deixaria o modelo diante da própria resposta como última mensagem
    if (!voltar || !ultima?.id) return {};
    paraValidar.voltasDoTurno += 1;
    paraValidar.voltou = true;
    paraValidar.textoReprovado = texto;
    paraValidar.instrucaoPendente = instrucaoDeCorrecao(achados, { comResponder: respostaEstruturadaLigada });
    return {
      messages: [new RemoveMessage({ id: ultima.id })],
      flowVersion: FLOW_VERSION_ATUAL,
    };
  };

  /**
   * `situar`: a etapa da conversa, calculada SEM modelo (etapa-da-conversa.ts) a partir do cartão, da consulta da franquia e do que as ferramentas
   * provaram no histórico. Grava o canal `etapa` e o passo «🧭 etapa: X (motivo)». Nunca derruba o turno: sem etapa, o agente segue como sempre.
   */
  const situarNode = async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    try {
      const leadId = Number(state.leadId || leadIdDaConversa || 0);
      const instante = new Date(agoraDoTurno.getTime());
      const [cartao, consulta] = await Promise.all([
        estadoEtapaDoLead(unit, leadId || undefined).catch(() => null),
        unit.spineEnabled && leadId ? consultaDoLead(unit, leadId).catch(() => null) : Promise.resolve(null),
      ]);
      const mensagens: MensagemSimples[] = state.messages
        .filter((m) => m.getType() !== 'system')
        .map((m) =>
          m.getType() === 'human'
            ? { tipo: 'human' as const, texto: semBlocoOficial(aiTextFromContent(m.content)) ?? '' }
            : m.getType() === 'tool'
              ? { tipo: 'tool' as const, nome: (m as { name?: string }).name, texto: aiTextFromContent(m.content) }
              : { tipo: 'ai' as const, texto: aiTextFromContent(m.content) },
        );
      const r = calcularEtapa({
        mensagens,
        consultaDeHorarios: state.consultaDeHorarios ?? null,
        agora: instante,
        agoraLocal: agoraLocalISO(fusoDaUnidade(unit), instante),
        cartao: cartao
          ? {
              jaAgendadoOuPaciente: cartao.jaAgendadoOuPaciente,
              consultaNoCartao: cartao.consultaNoCartao ?? null,
              // «paciente» só no funil de tratamento ou no status ganho (142): «Agendado» e depois dele («Não compareceu») não são
              ehPaciente: Boolean(cartao.funilTratamento) || cartao.statusId === 142,
              etapaDoCartao: cartao.nome ?? null,
            }
          : null,
        consultaMarcada: consulta ? { quando: consulta.quando, estado: consulta.estado } : null,
      });
      paraEtapa.atual = r;
      await recorder.step({
        kind: 'THINKING',
        title: `🧭 etapa: ${r.etapa} (${r.motivo})`,
        payload: { etapa: r.etapa, antes: state.etapa ?? null, consultaVelha: r.consultaVelha, idadeDaConsultaHoras: r.idadeDaConsultaHoras },
      });
      return {
        etapa: r.etapa,
        etapaDesde: state.etapa === r.etapa && state.etapaDesde ? state.etapaDesde : agoraDoTurno.toISOString(),
        flowVersion: FLOW_VERSION_ATUAL,
      };
    } catch (err) {
      paraEtapa.atual = null;
      logger.warn({ err: String(err), unit: unit.slug }, 'situar falhou — o agente segue sem etapa neste turno');
      return {};
    }
  };

  const passaPelaEquipeLigada = erroPassaAEquipeEstado(unit.slug) === 'ligado';
  const workflow = new StateGraph(AgentState)
    .addNode('agent', agentNode, {
      // O padrão do LangGraph E NÃO o que repetir não adianta (saldo/cota, recusa do modelo, circuito de saldo, estouro do prazo do nó).
      retryPolicy: { maxAttempts: 2, retryOn: deveTentarDeNovo },
      // Retentativas esgotadas: com `erro-passa-a-equipe` LIGADA o turno acaba com o texto de `resolverQueda` (sinal de alerta primeiro, depois a
      // passagem à equipe, que não pausa de novo quem já foi pausado nem fala por cima de quem a equipe já atende). Só se registra com a chave
      // ligada: um errorHandler que relança NÃO propaga o erro — o LangGraph 1.4.21 devolve o estado de entrada como se o turno tivesse dado
      // certo (provado em politica-de-falha.test.ts), e o trace deixaria de ser FAILED.
      ...(passaPelaEquipeLigada
        ? {
            errorHandler: async (estado: AgentStateType, falha: NodeError) => {
              logger.error({ err: String(falha.error), unit: unit.slug, leadId: estado.leadId || leadIdDaConversa }, 'nó agent falhou após as retentativas');
              const texto = await resolverQueda({
                mensagens: estado.messages,
                leadId: estado.leadId || leadIdDaConversa,
                origem: 'excecao-no-no',
                causa: descreverFalha(falha.error),
              });
              return { messages: [new AIMessage(texto)], decision: texto } satisfies Partial<AgentStateType>;
            },
          }
        : {}),
    })
    .addNode('tools', toolNode)
    .addNode('validar', validarNode)
    .addNode('situar', situarNode)
    // `etapa-no-estado` desligada: START vai direto ao agente (nenhum superstep a mais); ligada, passa por `situar` antes.
    .addConditionalEdges(START, () => (etapaLigada ? 'situar' : 'agent'), { situar: 'situar', agent: 'agent' })
    .addEdge('situar', 'agent')
    .addConditionalEdges('agent', shouldContinue, {
      tools: 'tools',
      validar: 'validar',
      [END]: END,
    })
    .addConditionalEdges('validar', () => (paraValidar.voltou ? 'agent' : END), {
      agent: 'agent',
      [END]: END,
    })
    .addEdge('tools', 'agent');

  // simulação: a conversa de teste fica na memória do processo, num saver só dela — nunca no Postgres do atendimento
  const checkpointer = sim ? sim.checkpointer : await getCheckpointer();
  const compiled = workflow.compile({ checkpointer });

  return compiled;
}

async function maybeAutoUpdateLeadTitle({
  recorder,
  kommo,
  leadId,
  name,
  tz,
}: {
  recorder: TraceRecorder;
  kommo: ReturnType<typeof createKommoClient>;
  leadId: number;
  name: string;
  tz: string;
}): Promise<void> {
  const t0 = performance.now();
  if (!looksLikeName(name, capturaRigidaLigada())) {
    await recorder.step({
      kind: 'THINKING',
      title: `[safety-net] "${name}" não parece nome — captura descartada`,
      payload: { leadId, rejeitado: name },
      latencyMs: Math.round(performance.now() - t0),
    });
    return;
  }
  const display = titleCaseName(name);
  try {
    const lead = await kommo.getLead(leadId);
    const current = (lead.name ?? '').trim();
    // "Lead #123" do Kommo e o nosso provisório "Lead 23/09/2026" são placeholders: o nome capturado vence
    // Rígido: título que já traz o nome NÃO é reescrito. Antes `includes` contava como "genérico", e a rede regravava por cima o título
    // que a IA acabara de pôr: 225 de 317 trocas (05–21/11/2026) foram regravação idêntica no Kommo, 13 trocaram "da/de/do" por
    // "Da/De/Do", 2 CORTARAM sobrenome que a IA tinha posto ("Antônio Souza" → "Antônio") e 1 trocou a data. Dois escritores do mesmo campo.
    const rigido = capturaRigidaLigada();
    const placeholder = ehSemNome(current) || ehTituloPadrao(current);
    if (rigido && !placeholder && tituloJaTrazONome(current, display)) {
      await recorder.step({
        kind: 'KOMMO_ACTION',
        title: `[safety-net] título do lead já traz o nome "${display}" ("${current}") — não regravo`,
        payload: { leadId, current, detected: display },
        latencyMs: Math.round(performance.now() - t0),
      });
      return;
    }
    const looksGeneric = placeholder || (!rigido && current.toLowerCase().includes(display.toLowerCase()));
    if (!looksGeneric) {
      await recorder.step({
        kind: 'KOMMO_ACTION',
        title: `[safety-net] título do lead já está como "${current}" — não sobrescreve`,
        payload: { leadId, current, detected: display },
        latencyMs: Math.round(performance.now() - t0),
      });
      return;
    }
    const createdAtMs = (lead.created_at ?? Math.floor(Date.now() / 1000)) * 1000;
    const dateBR = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(createdAtMs));
    const desired = `${display} ${dateBR}`;
    await kommo.updateLeadName(leadId, desired);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `[safety-net] IA esqueceu de chamar atualizar_titulo_lead — corrigido: "${current}" → "${desired}"`,
      payload: { leadId, previous: current, desired, name: display, dateBR },
      latencyMs: Math.round(performance.now() - t0),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recorder.step({
      kind: 'ERROR',
      title: `[safety-net] falha ao atualizar título automaticamente: ${msg}`,
      payload: { leadId, name: display, error: msg },
      latencyMs: Math.round(performance.now() - t0),
    });
  }
}

const ENTRY_DATE_TAG_SLUGS = new Set([SLUG_MAGALHAES]);

async function maybeAddEntryDateTag({
  recorder,
  kommo,
  leadId,
  tz,
}: {
  recorder: TraceRecorder;
  kommo: ReturnType<typeof createKommoClient>;
  leadId: number;
  tz: string;
}): Promise<void> {
  const t0 = performance.now();
  try {
    const lead = await kommo.getLead(leadId);
    const createdAtMs = (lead.created_at ?? Math.floor(Date.now() / 1000)) * 1000;
    const dateTag = new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(createdAtMs));
    await kommo.addTag({ leadId, tag: dateTag });
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `tag de data de entrada aplicada: "${dateTag}"`,
      payload: { leadId, dateTag },
      latencyMs: Math.round(performance.now() - t0),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recorder.step({
      kind: 'ERROR',
      title: `falha ao aplicar tag de data de entrada: ${msg}`,
      payload: { leadId, error: msg },
      latencyMs: Math.round(performance.now() - t0),
    });
  }
}
