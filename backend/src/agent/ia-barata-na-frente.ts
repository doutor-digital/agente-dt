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
 *
 * TROCA DE JANEIRO (chave `ia-barata-frente-sonnet-55`, nasce desligada): com ela a frente convive com o Sonnet 5.5, cada modelo recebe só o raciocínio
 * que ele mesmo gerou no turno atual (`limpezaDoHistorico`/`limpezaDaFrente`) e as unidades de `UNIDADES_QUE_ENTRAM_NA_FRENTE*` passam a poder ter frente.
 *
 * NO CRM (Atende/Chatwoot, 12/12/2026, João: «jogar a IA barata também em Parauapebas no CRM novo»): a MESMA frente, a MESMA chave, no laço do
 * `rodarTesteDaSofia` (controllers/playground.controller.ts). Lista própria de unidades (`UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM`): a chave de
 * Parauapebas liga SÓ o CRM e a de Araguaína segue SÓ no Kommo (o piloto de Araguaína mede até 18/12 e nada do caminho dele mudou). No CRM as
 * ferramentas agem de verdade (agenda, Pix, cadastro): a decisão da frente vem ANTES de o laço executar qualquer ferramenta, então a chamada
 * da frente que não vale nunca roda.
 *
 * MODELO POR UNIDADE (teste de 2 semanas, João 14/12/2026 16:05: «Aprovo teste 2 semanas com 5»; só no Kommo): `modeloDaFrenteDaUnidade` escolhe
 * quem atende na frente por chave própria em `unit_automacoes` — `ia-barata-frente-luna` (gpt-5.6-luna pela OpenAI) ou `ia-barata-frente-deepseek`
 * (DeepSeek pelo OpenRouter, retenção zero em toda chamada; pronta e NÃO ligada). Sem chave = Haiku (Araguaína não muda). As regras de subir são as
 * mesmas; fora da Anthropic o histórico passa por `mensagensParaOpenAI` e as ferramentas por `ferramentasParaOpenAI`; o aquecedor só aquece a frente Haiku.
 */
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAI, ChatOpenAICompletions } from '@langchain/openai';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import { AIMessage as MensagemDaIA, HumanMessage, SystemMessage, ToolMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { logger } from '../lib/logger.js';
import { LLM_TIMEOUT_MS, configurarRaciocinioAnthropic, type invokeChatModel } from '../services/openai.service.js';
import { withTimeout } from './llm-policy.js';
import { raciocinioSoDoModeloNoTurno, semRaciocinioParaPlanoB, temRaciocinioDe } from './raciocinio-plano-b.js';
import { juntarBlocosDoSistema } from '../lib/system-com-cache.js';

export const ID_IA_BARATA_NA_FRENTE = 'ia-barata-na-frente';
/**
 * Kommo. Imperatriz entrou em 14/12 (teste de 2 semanas, João: «Aprovo teste 2 semanas com 5»), com a Luna na frente (`ia-barata-frente-luna`).
 * Marabá, Açailândia, Rio Verde, Balsas, Canaã e Porto entraram em 14/12 17:07 (João: «Pode ligar até janeiro»; teste até 01/01/2027).
 * Estar na lista NÃO liga nada: a frente só atende com a linha `ia-barata-na-frente` ligada da unidade em `unit_automacoes`.
 */
export const UNIDADES_DO_PILOTO_IA_BARATA: readonly string[] = [
  'doutor-hernia-araguaina',
  'doutor-hernia-imperatriz',
  'doutor-hernia-maraba',
  'doutor-hernia-acailandia',
  'doutor-hernia-rioverde',
  'doutor-hernia-balsas',
  'doutor-hernia-canaa',
  'doutor-hernia-porto',
];
/** As unidades em que a frente atende no CRM (Chatwoot). Lista FECHADA e separada da do Kommo: a mesma chave `ia-barata-na-frente` liga cada caminho só na sua lista. */
export const UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM: readonly string[] = ['doutor-hernia-parauapebas'];
export const MODELO_DA_FRENTE = 'claude-haiku-5-5';

/**
 * Troca de modelos de janeiro (João, 25/12/2026; só a partir de 01/01): chave POR UNIDADE `ia-barata-frente-sonnet-55`, nasce DESLIGADA. Ligada ela
 * faz três coisas e nada mais: (0) pede à frente Haiku, no Kommo, a qualificação (`NOTA_DE_QUALIFICACAO`); (1) a frente passa a valer também com o modelo da unidade no Sonnet 5.5, que pensa; (2) as unidades de
 * `UNIDADES_QUE_ENTRAM_NA_FRENTE` passam a poder ter a frente. Quem liga a frente continua sendo `ia-barata-na-frente`.
 */
export const ID_FRENTE_COM_SONNET_55 = 'ia-barata-frente-sonnet-55';
/** As clínicas Doutor Hérnia com a Sofia que ainda não têm frente. Lista FECHADA: fora dela (e das duas listas do piloto) a chave nunca vale. */
export const UNIDADES_QUE_ENTRAM_NA_FRENTE: readonly string[] = [
  'doutor-hernia-bebedouro',
  'doutor-hernia-boa-vista',
  'doutor-hernia-boituva',
  'doutor-hernia-olimpia',
  'doutor-hernia-recife',
  'doutor-hernia-salto',
  'doutor-hernia-serra',
  'doutor-hernia-tatui',
];
/** As que só passam a ter frente NO CRM com a chave de janeiro (Imperatriz virou para o CRM em 24/12 e a frente dela só valia no Kommo). Canal é explícito: a chave não liga a frente num canal que ninguém pediu. */
export const UNIDADES_QUE_ENTRAM_NA_FRENTE_NO_CRM: readonly string[] = ['doutor-hernia-imperatriz'];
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

/**
 * A lista do CRM (Chatwoot): a de cima MAIS `registrar_qualificacao` e `registrar_dados_do_paciente` (cidade, idade e queixa: registro curto, conferido contra o que o paciente escreveu; a frente a chama a cada dado novo e subir ao Sonnet por isso custaria a economia dela). `registrar_nome_do_paciente` NÃO está: grava a identidade no contato e sobe ao modelo da unidade. `registrar_qualificacao` é REGISTRO, como `registrar_campo`: grava Quente/Morno/Frio num atributo da conversa
 * (valor que a conta aceita, senão a própria ferramenta recusa), não mexe em agenda, em dinheiro nem em quem atende. Fica numa lista à parte de propósito:
 * `PODE_SOZINHA` é a do Kommo e não muda enquanto o piloto de Araguaína mede. Daqui seguem FORA (sobem ao modelo da unidade): `consultar_horarios`,
 * `agendar_consulta`, `remarcar_consulta`, `cancelar_consulta`, `buscar_paciente`, `cadastrar_paciente`, `gerar_sinal_pix` e `pausar_ia`.
 */
export const PODE_SOZINHA_NO_CRM: ReadonlySet<string> = new Set([...PODE_SOZINHA, 'registrar_qualificacao', 'registrar_dados_do_paciente']);

/**
 * Argumentos que a frente PODE usar nas ferramentas da lista do CRM: ferramenta da lista com argumento fora disto SOBE. Só `mover_etapa`: no CRM ela aceita «Perdido» (em
 * Parauapebas isso dispara os 3 modelos pagos da régua de resgate; no Kommo a Haiku nunca marcou perdido: lá o `mover_etapa` recusa o status e manda usar `fechar_lead`, que está
 * fora da lista) e «Frio» (tira a conversa do funil sem o modelo da unidade: a agenda deixa de sincronizá-la, sem «Agendado» nem lembretes de véspera/dia/preparo, sai da retomada e
 * da reativação e o gestor a conta como encerrada — tudo sem erro no log). A frente só move para «Sofia qualifica». Lista de PERMITIDAS, comparação EXATA (o `mover_etapa` do CRM é um `z.enum`, sem normalização: «perdido», «PERDIDO», «Perdido » nem passam nele): o que não é
 * exatamente uma etapa segura sobe. O teste confere esta lista contra `ETAPAS_DA_SOFIA` (uma etapa nova do CRM sobe até alguém decidir).
 */
export const ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM: ReadonlySet<string> = new Set(['Sofia qualifica']);
export type ArgumentosPermitidos = Readonly<Record<string, (args: Record<string, unknown> | undefined) => boolean>>;
export const ARGUMENTOS_PERMITIDOS_NO_CRM: ArgumentosPermitidos = {
  mover_etapa: (args) => typeof args?.etapa === 'string' && ETAPAS_QUE_A_FRENTE_PODE_MOVER_NO_CRM.has(args.etapa),
};

/** O modelo da unidade roda sem raciocínio (claude-sonnet-5, haiku-4-5…): nenhum bloco `thinking` do histórico é dele, todos podem sair. */
export function modeloNaoPensa(modelo: string): boolean {
  const r = configurarRaciocinioAnthropic(modelo, null);
  return r.thinking.type === 'disabled' && !r.invocationKwargs;
}

/** Unidade que tem, ou pode vir a ter, frente em algum canal: nela o histórico pode carregar raciocínio de outro modelo (a chave pode ter sido desligada depois). */
function unidadeComHistoricoDeFrente(slug: string): boolean {
  return [UNIDADES_DO_PILOTO_IA_BARATA, UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM, UNIDADES_QUE_ENTRAM_NA_FRENTE].some((l) => l.includes(slug));
}

const ehSonnet55 = (modelo: string): boolean => /^claude-sonnet-5-5(-\d{8})?$/.test(modelo);

/** A chave da troca de janeiro nesta unidade. */
export function frenteComSonnet55Ligada(slug: string, raw: string | undefined = process.env.IA_BARATA_FRENTE_SONNET55_SLUGS): boolean {
  return unidadeComHistoricoDeFrente(slug) && estadoDaAutomacao(slug, ID_FRENTE_COM_SONNET_55, raw) === 'ligado';
}

/** A frente convive com este modelo da unidade: o que não pensa (como sempre) e, só com a chave de janeiro, o Sonnet 5.5. Opus 5.5 e outros: não. */
export function frenteConviveComOModelo(slug: string, modelo: string): boolean {
  return modeloNaoPensa(modelo) || (ehSonnet55(modelo) && frenteComSonnet55Ligada(slug));
}

/**
 * O que vai ao modelo da unidade passa por `limpezaDoHistorico`: unidade que tem (ou pode ter) frente, Anthropic, e modelo sem pensar ou Sonnet 5.5.
 * Vale com as chaves ligadas OU desligadas (o histórico fica depois de desligar); sem raciocínio de outro modelo no histórico a limpeza não toca em nada.
 */
export function limparRaciocinioParaAUnidade(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return useAnthropic && unidadeComHistoricoDeFrente(slug) && (modeloNaoPensa(modeloDaUnidade) || ehSonnet55(modeloDaUnidade));
}

/**
 * COMO limpar o que vai ao modelo da unidade. Sem pensar: sai todo raciocínio (como sempre). Sonnet 5.5: com a chave de janeiro ligada, ou numa conversa
 * que já passou pela frente, fica só o que ele mesmo gerou no turno atual; senão o histórico vai intacto (o Salto de hoje não muda).
 */
export function limpezaDoHistorico(slug: string, modeloDaUnidade: string): (messages: BaseMessage[]) => BaseMessage[] {
  if (modeloNaoPensa(modeloDaUnidade)) return semRaciocinioParaPlanoB;
  return (messages) =>
    frenteComSonnet55Ligada(slug) || temRaciocinioDe(messages, MODELO_DA_FRENTE) ? raciocinioSoDoModeloNoTurno(messages, modeloDaUnidade) : messages;
}

/** COMO limpar o que vai à frente Haiku: nada (como hoje), salvo na troca de janeiro ou numa conversa que já passou pelo Sonnet 5.5 (inclusive depois de voltar ao 5). */
export function limpezaDaFrente(slug: string): (messages: BaseMessage[]) => BaseMessage[] {
  return (messages) =>
    frenteComSonnet55Ligada(slug) || temRaciocinioDe(messages, 'claude-sonnet-5-5') ? raciocinioSoDoModeloNoTurno(messages, MODELO_DA_FRENTE) : messages;
}

/**
 * A chave da frente está LIGADA nesta unidade, NESTE canal (Kommo ou CRM), mas o modelo da unidade pensa (Sonnet 5.5, Opus 5.5…): a frente fica DESLIGADA em
 * silêncio e o modelo da unidade passa a responder TUDO — o que a frente (Haiku) respondia a custo baixo volta a ser pago ao preço dele. Quem monta o turno avisa.
 */
export function frenteBloqueadaPeloModelo(slug: string, useAnthropic: boolean, modeloDaUnidade: string, canal: 'kommo' | 'crm'): boolean {
  if (!useAnthropic || frenteConviveComOModelo(slug, modeloDaUnidade)) return false;
  return (canal === 'kommo' ? iaBarataNaFrenteEstado(slug) : iaBarataNoCrmEstado(slug)) === 'ligado';
}

const frenteBloqueadaAvisada = new Set<string>();

/** O aviso de `frenteBloqueadaPeloModelo`, uma vez por unidade, canal e modelo (voltar ao Sonnet 5 e depois ao 5.5 avisa de novo). */
export function avisarSeAFrenteFoiBloqueada(slug: string, useAnthropic: boolean, modeloDaUnidade: string, canal: 'kommo' | 'crm'): void {
  if (!frenteBloqueadaPeloModelo(slug, useAnthropic, modeloDaUnidade, canal)) return;
  const k = `${slug}:${canal}:${modeloDaUnidade}`;
  if (frenteBloqueadaAvisada.has(k)) return;
  frenteBloqueadaAvisada.add(k);
  logger.warn(
    { unit: slug, canal, modelo: modeloDaUnidade, piloto: ID_IA_BARATA_NA_FRENTE },
    `IA da frente: a chave está ligada, mas o modelo da unidade (${modeloDaUnidade}) pensa — a frente fica DESLIGADA e o modelo da unidade responde tudo (custo maior); com o Sonnet 5.5 ligar também a chave ${ID_FRENTE_COM_SONNET_55}`,
  );
}

/** A frente atende nesta unidade agora: a chave ligada E as condições de `limparRaciocinioParaAUnidade` (o atendimento e o aquecedor perguntam aqui). */
export function frenteLigadaNaUnidade(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return useAnthropic && frenteConviveComOModelo(slug, modeloDaUnidade) && iaBarataNaFrenteEstado(slug) === 'ligado';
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
  const entra = UNIDADES_QUE_ENTRAM_NA_FRENTE.includes(slug) && frenteComSonnet55Ligada(slug);
  if (!UNIDADES_DO_PILOTO_IA_BARATA.includes(slug) && !entra) return 'desligado';
  // sem modo seco: qualquer coisa que não seja «ligado» é desligado
  return estadoDaAutomacao(slug, ID_IA_BARATA_NA_FRENTE, raw) === 'ligado' ? 'ligado' : 'desligado';
}

/** A chave no CRM: mesma `ia-barata-na-frente`, mas só vale nas unidades de `UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM` (fora delas é SEMPRE desligada, mesmo com `*` ou linha gravada). */
export function iaBarataNoCrmEstado(slug: string, raw: string | undefined = process.env.IA_BARATA_NA_FRENTE_SLUGS): Estado {
  const entra = UNIDADES_QUE_ENTRAM_NA_FRENTE_NO_CRM.includes(slug) && frenteComSonnet55Ligada(slug);
  if (!UNIDADES_DO_PILOTO_IA_BARATA_NO_CRM.includes(slug) && !entra) return 'desligado';
  return estadoDaAutomacao(slug, ID_IA_BARATA_NA_FRENTE, raw) === 'ligado' ? 'ligado' : 'desligado';
}

/**
 * A frente atende o CRM desta unidade agora: chave ligada, unidade do piloto do CRM (ou com a chave de janeiro), Anthropic e modelo que convive com a
 * frente (o raciocínio do Haiku sai antes de ir ao modelo da unidade).
 */
export function frenteLigadaNoCrm(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return useAnthropic && frenteConviveComOModelo(slug, modeloDaUnidade) && iaBarataNoCrmEstado(slug) === 'ligado';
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

/**
 * Só com a chave de janeiro (Kommo). Medido em produção (15–28/12/2026): nos turnos que o Haiku respondeu sozinho a qualificação foi gravada em 0,9%
 * deles (8 de 887), e ela é o sinal que vai à Meta. A frente JÁ PODE gravar (`registrar_campo` está em `PODE_SOZINHA`); faltava o pedido explícito.
 * É instrução, não garantia: quem garante campo preenchido é o `preenche-campos`.
 */
export const NOTA_DE_QUALIFICACAO = `## Qualificação (obrigatória, o paciente não vê)
Se \`registra_qualificacao\` está entre os campos de \`registrar_campo\`: a partir da segunda mensagem do paciente, quando ele disser o que sente, perguntar preço ou horário, ou reagir a uma proposta, chame \`registrar_campo\` com esse campo NESTE turno, pelo critério escrito na regra do campo, sem escrever nada ao paciente junto da chamada: responda só depois do resultado dela. Registre uma vez; só registre de novo se o interesse dele mudar claramente (passou a querer marcar, ou desistiu).`;

/** O que vai no fim do prompt da frente nesta unidade. Com a chave de janeiro desligada é `NOTA_DA_FRENTE`, byte a byte. */
export function notaDaFrente(slug: string): string {
  return frenteComSonnet55Ligada(slug) ? `${NOTA_DA_FRENTE}\n\n${NOTA_DE_QUALIFICACAO}` : NOTA_DA_FRENTE;
}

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

/** Puro: a resposta da frente vale, ou o turno sobe? Sobe com qualquer ferramenta fora da lista (`PODE_SOZINHA`; no CRM, `PODE_SOZINHA_NO_CRM`), ou sem texto e sem ferramenta. */
export function decidirDaFrente(
  resposta: Pick<AIMessage, 'tool_calls' | 'content'> & { invalid_tool_calls?: AIMessage['invalid_tool_calls']; response_metadata?: Record<string, unknown> },
  pode: ReadonlySet<string> = PODE_SOZINHA,
  /** só o CRM passa: ferramenta da lista com argumento fora do permitido também sobe. Ausente (o Kommo) = como sempre. */
  argumentosPermitidos?: ArgumentosPermitidos,
): DecisaoDaFrente {
  const chamadas = resposta.tool_calls ?? [];
  // o raciocínio conta dentro do max_tokens: resposta que parou no limite está cortada no meio — não vai ao paciente
  // (o OpenRouter da frente por unidade avisa o corte em `finish_reason: 'length'`; a Responses API da Luna, em `status: 'incomplete'`)
  const rm = resposta.response_metadata;
  if (rm?.stop_reason === 'max_tokens' || rm?.finish_reason === 'length' || rm?.status === 'incomplete')
    return { tipo: 'sobe', ferramenta: null, motivo: 'resposta cortada no limite de tokens' };
  if (resposta.invalid_tool_calls?.length) return { tipo: 'sobe', ferramenta: resposta.invalid_tool_calls[0]?.name ?? null, motivo: 'chamada de ferramenta malformada' };
  const fora = chamadas.find((c) => !pode.has(c.name) || (argumentosPermitidos?.[c.name] ? !argumentosPermitidos[c.name]!(c.args) : false));
  if (fora) {
    const motivo =
      fora.name === NOME_DA_FERRAMENTA_PASSAR
        ? `pediu a principal${typeof fora.args?.motivo === 'string' && fora.args.motivo.trim() ? `: ${fora.args.motivo.trim().slice(0, 200)}` : ''}`
        : pode.has(fora.name)
          ? `pediu ${fora.name} com argumento que a frente não pode usar`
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

// ——— QUAL modelo atende na frente, POR UNIDADE (teste de 2 semanas, João 14/12/2026 16:05: «Aprovo teste 2 semanas com 5») ———
//
// Só no caminho do Kommo (`buildAgentGraph`); o CRM segue com o Haiku. Cada unidade do piloto escolhe o modelo por uma chave PRÓPRIA em
// `unit_automacoes` (a mesma tela/tabela das outras chaves). Sem chave = Haiku (Araguaína não muda). As regras de subir ao modelo da unidade, a lista
// `PODE_SOZINHA`, a nota e o «subiu, fica» são as MESMAS para qualquer modelo: só troca quem responde a volta.

export type IdDaFrente = 'haiku' | 'luna' | 'deepseek';
export interface ModeloDaFrente {
  id: IdDaFrente;
  /** O nome que vai à API e a `llm_calls.model` (o preço sai da tabela `MODEL_PRICES` por este nome). */
  modelo: string;
  /** O que vai em `llm_calls.provider`. */
  provedor: 'anthropic' | 'openai' | 'openrouter';
}
export const MODELOS_DA_FRENTE: Readonly<Record<IdDaFrente, ModeloDaFrente>> = {
  haiku: { id: 'haiku', modelo: MODELO_DA_FRENTE, provedor: 'anthropic' },
  // a âncora das rodadas 2 e 3 do replay (raciocínio baixo, pela Responses API — a `ChatOpenAI` da bancada): 61% de acerto, 5% inventou, R$ 48/mês nas 3 clínicas
  luna: { id: 'luna', modelo: 'gpt-5.6-luna', provedor: 'openai' },
  // pronto, SEM ligar (grupos 4 e 5 esperam o João): fornecedor chinês, só pelo OpenRouter com retenção zero — ver `PROVEDOR_OPENROUTER`
  deepseek: { id: 'deepseek', modelo: 'deepseek/deepseek-v4.1-flash-1017', provedor: 'openrouter' },
};
export const ID_FRENTE_LUNA = 'ia-barata-frente-luna';
export const ID_FRENTE_DEEPSEEK = 'ia-barata-frente-deepseek';
/** O raciocínio da Luna e do DeepSeek no replay (rodadas 2 e 3): baixo. */
export const ESFORCO_DA_FRENTE_FORA_DA_ANTHROPIC = 'low' as const;
/**
 * A chave do cache de prompt da OpenAI por unidade: as chamadas da mesma clínica caem na mesma máquina e reaproveitam o prefixo (ferramentas + regras
 * da unidade, que vêm primeiro; a parte do dia e a nota da frente vêm por último). O cache em si é automático (prefixo idêntico ≥ 1024 tokens).
 */
export const chaveDoCacheDaFrente = (slug: string): string => `sofia-frente-${slug}`;
/** Retenção estendida do cache da OpenAI (a Luna aceita: sonda de 14/12/2026 → 200; na prova o gravado ainda saiu como `ttl_30m` — efeito a medir). */
export const RETENCAO_DO_CACHE_DA_OPENAI = '24h' as const;
export const URL_DO_OPENROUTER = 'https://openrouter.ai/api/v1';
/**
 * Vai no corpo de TODA chamada ao OpenRouter (decisão do João: texto de paciente só em endpoint com retenção zero e sem uso para treino). O mesmo
 * da bancada: `quantizations` evita servidor que roda o modelo comprimido (a nota da bancada saiu com estas).
 */
export const PROVEDOR_OPENROUTER = {
  zdr: true,
  data_collection: 'deny',
  allow_fallbacks: true,
  quantizations: ['bf16', 'fp16', 'fp8', 'unknown'],
} as const;

export interface ChavesDaFrente {
  openai?: string | undefined;
  openrouter?: string | undefined;
}
const chavesDoAmbiente = (): ChavesDaFrente => ({ openai: process.env.OPENAI_API_KEY, openrouter: process.env.OPENROUTER_API_KEY });
const avisosDaFrente = new Set<string>();
function avisarUmaVez(slug: string, motivo: string): void {
  const k = `${slug}:${motivo}`;
  if (avisosDaFrente.has(k)) return;
  avisosDaFrente.add(k);
  logger.warn({ unit: slug, piloto: ID_IA_BARATA_NA_FRENTE }, `IA da frente: ${motivo} — a frente fica no Haiku`);
}

/**
 * O modelo da frente desta unidade. Haiku quando: a unidade não é do piloto do Kommo, nenhuma chave de modelo ligada, as DUAS ligadas (escolha
 * ambígua), ou falta a chave de API do provedor no serviço (DeepSeek sem `OPENROUTER_API_KEY`, Luna sem `OPENAI_API_KEY`) — nos dois últimos casos
 * loga uma vez por processo. Só decide o modelo: quem liga a frente continua sendo `ia-barata-na-frente`.
 */
export function modeloDaFrenteDaUnidade(
  slug: string,
  chaves: ChavesDaFrente = chavesDoAmbiente(),
  raw: { luna?: string | undefined; deepseek?: string | undefined } = {
    luna: process.env.IA_BARATA_FRENTE_LUNA_SLUGS,
    deepseek: process.env.IA_BARATA_FRENTE_DEEPSEEK_SLUGS,
  },
): ModeloDaFrente {
  if (!UNIDADES_DO_PILOTO_IA_BARATA.includes(slug)) return MODELOS_DA_FRENTE.haiku;
  const luna = estadoDaAutomacao(slug, ID_FRENTE_LUNA, raw.luna) === 'ligado';
  const deepseek = estadoDaAutomacao(slug, ID_FRENTE_DEEPSEEK, raw.deepseek) === 'ligado';
  if (luna && deepseek) {
    avisarUmaVez(slug, `${ID_FRENTE_LUNA} e ${ID_FRENTE_DEEPSEEK} ligadas juntas (escolha ambígua)`);
    return MODELOS_DA_FRENTE.haiku;
  }
  if (deepseek) {
    if (chaves.openrouter) return MODELOS_DA_FRENTE.deepseek;
    avisarUmaVez(slug, `${ID_FRENTE_DEEPSEEK} ligada sem OPENROUTER_API_KEY no serviço`);
    return MODELOS_DA_FRENTE.haiku;
  }
  if (luna) {
    if (chaves.openai) return MODELOS_DA_FRENTE.luna;
    avisarUmaVez(slug, `${ID_FRENTE_LUNA} ligada sem OPENAI_API_KEY no serviço`);
    return MODELOS_DA_FRENTE.haiku;
  }
  return MODELOS_DA_FRENTE.haiku;
}

/** A frente (Haiku) atende nesta unidade agora: só ela é aquecida pelo aquecedor do cache — a OpenAI e o OpenRouter fazem o cache sozinhos (não há pré-aquecimento). */
export function frenteHaikuLigadaNaUnidade(slug: string, useAnthropic: boolean, modeloDaUnidade: string): boolean {
  return frenteLigadaNaUnidade(slug, useAnthropic, modeloDaUnidade) && modeloDaFrenteDaUnidade(slug).provedor === 'anthropic';
}

/**
 * O modelo da frente fora da Anthropic (Luna pela OpenAI; DeepSeek pelo OpenRouter). Sem nova tentativa: falhou, o modelo da unidade assume.
 * `fetch` só nos testes (o corpo da requisição é conferido sem chamar a rede).
 */
export function criarModeloDaFrenteForaDaAnthropic(
  espec: ModeloDaFrente,
  chaves: ChavesDaFrente,
  slug: string,
  fetchDeTeste?: typeof fetch,
): ChatOpenAI | ChatOpenAICompletions {
  const base = {
    model: espec.modelo,
    maxTokens: MAX_TOKENS_DA_FRENTE,
    maxRetries: 0,
    timeout: TIMEOUT_DA_FRENTE_MS,
  };
  if (espec.provedor === 'openai') {
    // Responses API (/v1/responses), como a bancada que mediu a Luna (`ChatOpenAI` 1.8 com raciocínio): o Chat Completions RECUSA raciocínio
    // junto com ferramentas na família gpt-5.6 (400 em 100% das chamadas em Imperatriz, 14/12/2026). `zdrEnabled` = `store: false` (a OpenAI não
    // guarda a resposta; nada encadeia por `previous_response_id`) e sem os ids `fc_*` no histórico (que exigiriam o raciocínio junto).
    return new ChatOpenAI({
      ...base,
      apiKey: chaves.openai,
      useResponsesApi: true,
      zdrEnabled: true,
      reasoning: { effort: ESFORCO_DA_FRENTE_FORA_DA_ANTHROPIC },
      promptCacheKey: chaveDoCacheDaFrente(slug),
      promptCacheRetention: RETENCAO_DO_CACHE_DA_OPENAI,
      ...(fetchDeTeste ? { configuration: { fetch: fetchDeTeste } } : {}),
    });
  }
  if (espec.provedor === 'openrouter') {
    return new ChatOpenAICompletions({
      ...base,
      apiKey: chaves.openrouter,
      // em TODA chamada (vai no corpo): retenção zero + sem coleta; `usage` traz o custo e o cache lido
      modelKwargs: { provider: PROVEDOR_OPENROUTER, usage: { include: true }, reasoning: { effort: ESFORCO_DA_FRENTE_FORA_DA_ANTHROPIC } },
      configuration: { baseURL: URL_DO_OPENROUTER, ...(fetchDeTeste ? { fetch: fetchDeTeste } : {}) },
    });
  }
  throw new Error(`modelo da frente ${espec.id} não é de fora da Anthropic`);
}

/**
 * As ferramentas no formato da OpenAI. As da unidade podem vir com `extras.providerToolDefinition` (o `strict` da Anthropic): a `ChatOpenAI` mandaria
 * esse formato da Anthropic tal e qual e a OpenAI recusaria. Aqui vai só nome, descrição e parâmetros.
 */
export function ferramentasParaOpenAI(tools: unknown[]): ReturnType<typeof convertToOpenAITool>[] {
  return tools.map((t) => convertToOpenAITool(t as Parameters<typeof convertToOpenAITool>[0]));
}

/**
 * O histórico como a OpenAI aceita. O histórico do Kommo é montado para a Anthropic: o prompt do sistema vem em blocos com `cache_control` (a
 * `ChatOpenAI` repassaria o campo e a OpenAI recusaria), as respostas do Sonnet trazem blocos `tool_use` e as do Haiku, `thinking`. Fica: o texto
 * (sistema, respostas e resultados de ferramenta viram texto corrido), as chamadas de ferramenta (com o id) e, na mensagem do paciente, os blocos que
 * não são texto (imagem). Não altera as mensagens recebidas.
 */
export function mensagensParaOpenAI(mensagens: BaseMessage[]): BaseMessage[] {
  return mensagens.map((m) => {
    const tipo = m.getType();
    if (tipo === 'system') {
      if (typeof m.content === 'string') return m;
      // os blocos do sistema (prefixo em cache + parte dinâmica + nota da frente) separados por linha em branco, como texto corrido
      // (`marcado` = o bloco leva `cache_control`: é por isso, e não pelo texto, que `juntarBlocosDoSistema` cola os 2 blocos de 1 h sem linha a mais)
      const partes = m.content
        .map((b) => ({ text: textoDe([b]), marcado: !!b && typeof b === 'object' && 'cache_control' in (b as object) }))
        .filter((p) => p.text.length > 0);
      return new SystemMessage(juntarBlocosDoSistema(partes));
    }
    if (tipo === 'ai') {
      const ia = m as AIMessage;
      return new MensagemDaIA({ content: textoDe(ia.content), tool_calls: ia.tool_calls ?? [] });
    }
    if (tipo === 'tool') {
      const t = m as ToolMessage;
      return typeof t.content === 'string' ? t : new ToolMessage({ content: textoDe(t.content), tool_call_id: t.tool_call_id, ...(t.name ? { name: t.name } : {}) });
    }
    if (tipo === 'human' && Array.isArray(m.content)) {
      const blocos = m.content.map((b) =>
        b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? { type: 'text' as const, text: String((b as { text?: unknown }).text ?? '') } : b,
      );
      return new HumanMessage({ content: blocos as never, ...(m.name ? { name: m.name } : {}) });
    }
    return m;
  });
}

interface Invocavel {
  invoke: (messages: BaseMessage[], options?: { callbacks?: unknown[]; signal?: AbortSignal }) => Promise<unknown>;
}

/**
 * A resposta da frente de fora da Anthropic como entra no histórico. A Responses API devolve o texto em blocos (`annotations`, `phase`) e põe no
 * `additional_kwargs`/`response_metadata` o raciocínio, a saída crua e os ids `fc_*` — nada disso serve ao modelo da unidade (Sonnet), ao Haiku do
 * turno seguinte nem ao rastro. Fica: o texto corrido, as chamadas de ferramenta (com o id), o uso (`usage_metadata`, com o cache lido) e o fim da
 * resposta. Mensagem que não é da IA passa igual.
 */
export function respostaLimpaDaFrente(resposta: unknown): unknown {
  if (!MensagemDaIA.isInstance(resposta)) return resposta;
  const rm = (resposta.response_metadata ?? {}) as Record<string, unknown>;
  const meta: Record<string, unknown> = {};
  for (const k of ['model_name', 'model_provider', 'finish_reason', 'status', 'incomplete_details', 'id']) if (rm[k] != null) meta[k] = rm[k];
  return new MensagemDaIA({
    content: textoDe(resposta.content),
    tool_calls: resposta.tool_calls ?? [],
    invalid_tool_calls: resposta.invalid_tool_calls ?? [],
    ...(resposta.usage_metadata ? { usage_metadata: resposta.usage_metadata } : {}),
    ...(resposta.id ? { id: resposta.id } : {}),
    response_metadata: meta,
  });
}

/** A frente fora da Anthropic: o histórico passa por `mensagensParaOpenAI` antes de cada chamada e a resposta por `respostaLimpaDaFrente` (nos testes e no grafo, o mesmo caminho). */
export function comMensagensParaOpenAI<M extends Invocavel>(modelo: M): Invocavel {
  return { invoke: async (messages, options) => respostaLimpaDaFrente(await modelo.invoke(mensagensParaOpenAI(messages), options)) };
}

/** Um modelo numa unidade com frente: o raciocínio que não é dele sai de toda chamada (`limpezaDoHistorico`). Não altera as mensagens recebidas. */
export function semRaciocinioDaFrente<M extends Invocavel>(modelo: M, limpar: (m: BaseMessage[]) => BaseMessage[] = semRaciocinioParaPlanoB): Invocavel {
  return { invoke: (messages, options) => modelo.invoke(limpar(messages), options) };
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
export function mensagensDaFrente(mensagens: BaseMessage[], nota: string = NOTA_DA_FRENTE): BaseMessage[] {
  const [sistema, ...resto] = mensagens;
  if (!sistema || sistema.getType() !== 'system') return [new SystemMessage(nota), ...mensagens];
  const c = sistema.content;
  const comNota = Array.isArray(c)
    ? new SystemMessage({ content: [...c, { type: 'text', text: nota }] } as never)
    : new SystemMessage(`${String(c)}\n\n${nota}`);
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
  /** O que a frente pode fazer sozinha neste canal. Ausente = `PODE_SOZINHA` (o Kommo, byte a byte como antes). */
  pode?: ReadonlySet<string>;
  /** Só o CRM: argumentos que a frente pode usar nas ferramentas da lista. Ausente = o Kommo, byte a byte como antes. */
  argumentosPermitidos?: ArgumentosPermitidos;
  /** O modelo que atende na frente (rastro). Ausente = `MODELO_DA_FRENTE` (o Haiku). */
  modeloDaFrente?: string;
  /** O texto no fim do prompt da frente (`notaDaFrente`). Ausente = `NOTA_DA_FRENTE`. */
  nota?: string;
}): Promise<unknown> {
  const { frente, modeloDaUnidade } = args;
  const modeloDaFrente = args.modeloDaFrente ?? MODELO_DA_FRENTE;
  if (!frente || frente.subiu) return args.principal(0);
  const t0 = performance.now();
  // o rastro nunca derruba a resposta: falha ao gravar o passo não troca a decisão
  const registrar = (p: PassoDaFrente) => args.registrar(p).catch(() => undefined);
  let r: AIMessage;
  let decisao: DecisaoDaFrente;
  try {
    r = await args.invocarFrente(mensagensDaFrente(args.mensagens, args.nota));
    decisao = decidirDaFrente(r, args.pode, args.argumentosPermitidos);
  } catch (err) {
    frente.subiu = true;
    const gasto = Math.round(performance.now() - t0);
    await registrar({
      kind: 'ERROR',
      title: `⬆️ IA da frente falhou — o modelo da unidade (${modeloDaUnidade}) assume o turno`,
      payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: modeloDaFrente, respondeu: false, subiuPara: modeloDaUnidade, erro: (err instanceof Error ? err.message : String(err)).slice(0, 300) },
      latencyMs: gasto,
    });
    return args.principal(gasto);
  }
  const gasto = Math.round(performance.now() - t0);
  if (decisao.tipo === 'responde') {
    await registrar({
      kind: 'THINKING',
      title: `🪶 IA da frente (${modeloDaFrente}) respondeu${decisao.ferramentas.length ? ` — ${decisao.ferramentas.join(', ')}` : ''}`,
      payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: modeloDaFrente, respondeu: true, ferramentas: decisao.ferramentas },
      latencyMs: gasto,
    });
    return r;
  }
  frente.subiu = true;
  await registrar({
    kind: 'THINKING',
    title: `⬆️ IA da frente passou o turno ao modelo da unidade (${modeloDaUnidade}) — ${decisao.motivo}`,
    payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: modeloDaFrente, respondeu: false, subiuPara: modeloDaUnidade, ferramenta: decisao.ferramenta, motivo: decisao.motivo },
    latencyMs: gasto,
  });
  return args.principal(gasto);
}

// ——— o CRM (Atende/Chatwoot) ———

type ModeloDoLaco = Parameters<typeof invokeChatModel>[0]['model'];

/** A frente no CRM: o Haiku com as MESMAS ferramentas da conversa + `chamar_especialista`. `subiu` vale para o turno inteiro (um por chamada de `rodarTesteDaSofia`). */
export interface FrenteDoCrm extends FrenteDoTurno {
  modelo: ModeloDoLaco;
  tools: Array<{ name: string }>;
}

/** Monta a frente do CRM com as ferramentas já montadas da conversa (as mesmas que o modelo da unidade recebe: só assim o Haiku sabe o que existe). */
export function montarFrenteDoCrm(apiKey: string, tools: DynamicStructuredTool[]): FrenteDoCrm {
  const passar = ferramentaPassarTurno();
  const base = criarModeloDaFrente(apiKey) as unknown as { bindTools: (t: unknown[]) => unknown };
  return { modelo: base.bindTools([...tools, passar]) as ModeloDoLaco, tools: [...tools, passar], subiu: false };
}

/** Uma chamada ao modelo no CRM: quem chama põe o que é da conversa (unidade, registro do contexto) e o `invokeChatModel`. */
export type ChamarModeloDoCrm = (a: { model: ModeloDoLaco; modelName: string; messages: BaseMessage[]; tools: Array<{ name: string }>; signal?: AbortSignal }) => Promise<unknown>;

/**
 * O passo como vai ao rastro e ao log do CRM, SEM texto livre: o `motivo` de `chamar_especialista` é escrito pelo modelo e pode ter nome, queixa ou telefone; a mensagem de erro do
 * provedor também (ela já fica em `llm_calls.error_message`). Ficam o nome da ferramenta e a categoria. O Kommo não passa por aqui.
 */
export function semTextoLivre(passo: PassoDaFrente): PassoDaFrente {
  const { erro: _erro, ...payload } = passo.payload;
  const motivo = typeof payload.motivo === 'string' && payload.ferramenta === NOME_DA_FERRAMENTA_PASSAR ? 'pediu a principal' : payload.motivo;
  return { ...passo, title: passo.title.replace(/(pediu a principal): .*$/s, '$1'), payload: { ...payload, ...(motivo !== undefined ? { motivo } : {}), ...(passo.kind === 'ERROR' ? { categoria: 'falhou' } : {}) } };
}

/**
 * A volta do modelo no laço do CRM (`invocar` do `rodarLacoDoModelo`). Sem frente (chave desligada, unidade fora do piloto, modelo que pensa) é UMA chamada ao
 * modelo da unidade, com os mesmos argumentos de sempre: nenhum sinal, nenhum passo. Com frente: o Haiku responde ANTES de o laço executar qualquer ferramenta; só
 * a resposta que `decidirDaFrente` aceita (texto, ou ferramenta de `PODE_SOZINHA_NO_CRM`) chega ao laço — o resto é descartado e o modelo da unidade refaz a volta
 * (e as seguintes do turno). O raciocínio do Haiku nunca vai ao modelo da unidade e o prazo dele desconta o que a frente gastou.
 */
export function criarInvocadorDoCrm(a: {
  frente: FrenteDoCrm | null;
  /** a unidade: é dela a regra de limpeza do raciocínio (só importa com a frente montada) */
  slug?: string;
  modeloDaUnidade: ModeloDoLaco;
  nomeDoModeloDaUnidade: string;
  tools: Array<{ name: string }>;
  chamar: ChamarModeloDoCrm;
  registrar: (passo: PassoDaFrente) => Promise<unknown>;
  /** o prazo REAL de uma chamada ao modelo da unidade hoje: o de cada tentativa vezes a 1ª mais as novas tentativas (`PRAZO_TOTAL_DO_MODELO_MS`); a frente gasta dele */
  prazoDoModeloMs: number;
}): (historico: BaseMessage[]) => Promise<AIMessage> {
  // com a frente ligada, o histórico do turno pode ter blocos de raciocínio do Haiku: eles não vão ao modelo da unidade (assinatura de outro modelo → erro 400)
  const modeloDaUnidade = a.frente
    ? (semRaciocinioDaFrente(a.modeloDaUnidade as unknown as Invocavel, limpezaDoHistorico(a.slug ?? '', a.nomeDoModeloDaUnidade)) as unknown as ModeloDoLaco)
    : a.modeloDaUnidade;
  return async (historico) => {
    const principal = (gastoMs: number) =>
      a.chamar({
        model: modeloDaUnidade,
        modelName: a.nomeDoModeloDaUnidade,
        messages: historico,
        tools: a.tools,
        // sem frente (gasto 0) nenhum sinal: a chamada é a de sempre. Com a frente, ela e o modelo da unidade cabem no prazo de hoje, mas o modelo da unidade nunca fica com menos que
        // UMA tentativa inteira (`LLM_TIMEOUT_MS`): com `OPENAI_MAX_RETRIES=0` o prazo de hoje é só essa tentativa e descontar a frente a deixaria com ~15 s (paciente sem resposta onde a main responderia).
        ...(gastoMs > 0 ? { signal: AbortSignal.timeout(Math.max(LLM_TIMEOUT_MS, a.prazoDoModeloMs - gastoMs)) } : {}),
      });
    const frente = a.frente;
    // Uma ferramenta fora da lista já no histórico do turno, com a frente ainda de pé, só pode ter sido posta pelo laço (a trava do horário troca a resposta reprovada por uma
    // consulta à agenda): essa chamada não tem o raciocínio do Haiku e a Anthropic pode recusar o histórico dele. É turno de agenda: «subiu, fica».
    if (frente && !frente.subiu) {
      const fora = historico.flatMap((m) => (m.getType() === 'ai' ? ((m as AIMessage).tool_calls ?? []) : [])).find((c) => !PODE_SOZINHA_NO_CRM.has(c.name));
      if (fora) {
        frente.subiu = true;
        await a
          .registrar({
            kind: 'THINKING',
            title: `⬆️ IA da frente passou o turno ao modelo da unidade (${a.nomeDoModeloDaUnidade}) — o turno já tem ${fora.name} (posto pelo laço)`,
            payload: { piloto: ID_IA_BARATA_NA_FRENTE, modelo: MODELO_DA_FRENTE, respondeu: false, subiuPara: a.nomeDoModeloDaUnidade, ferramenta: fora.name, motivo: `o turno já tem ${fora.name}` },
            latencyMs: 0,
          })
          .catch(() => undefined);
      }
    }
    return (await atenderPelaFrente({
      frente,
      mensagens: historico,
      modeloDaUnidade: a.nomeDoModeloDaUnidade,
      pode: PODE_SOZINHA_NO_CRM,
      argumentosPermitidos: ARGUMENTOS_PERMITIDOS_NO_CRM,
      registrar: (passo) => a.registrar(semTextoLivre(passo)),
      principal,
      invocarFrente: async (mensagens) =>
        (await withTimeout(
          a.chamar({ model: frente!.modelo, modelName: MODELO_DA_FRENTE, messages: mensagens, tools: frente!.tools, signal: AbortSignal.timeout(TIMEOUT_DA_FRENTE_MS) }),
          TIMEOUT_DA_FRENTE_MS,
        )) as AIMessage,
    })) as AIMessage;
  };
}
