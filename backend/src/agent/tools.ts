import axios from 'axios';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { buildAgendaTools, hojeLocal, type EstadoAgenda } from './agenda-tools.js';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { z } from 'zod';
import type { LeadFieldRule, Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { depsDeProducao, recusaDeAgendadoSemConsulta } from '../lib/agendado-so-depois-de-marcar.js';
import type { KommoClient, KommoFieldType } from '../services/kommo.service.js';
import type { TraceRecorder } from './trace-recorder.js';
import { getRecentMessagesByLead } from '../services/conversations.service.js';
import { createChatOpenAI, invokeChatModel } from '../services/openai.service.js';
import { logger } from '../lib/logger.js';
import { looksLikeName } from './name-capture.js';
import { ancoraDoNomeLigada, nomeAncoradoNaConversa } from './titulo-ancorado.js';
import { esquemaDaUnidade } from '../lib/kommo-schema.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { capturaUnificada, coergirValor, descricaoRegistrarCampo } from './captura-unificada.js';
import { sofiaNaoGravaTipoDeLead } from '../lib/tipo-lead-chegada.js';
import { ehRegraDeQualificacao } from './carimbos-do-agendamento.js';
import { aguardarMarcacaoDaIa, ehCarimboDeMarcacaoDaIa } from '../lib/marcacao-da-ia-no-turno.js';
import { classificarMotivoHandoff } from '../lib/motivo-handoff.js';
import { CAMPOS_DIGITAL, carimbarHumanoAssumiu, gravarCampoDigital } from '../services/lead-metrics.service.js';
import { esquecerPausaPropria, registrarPausaPropria } from '../lib/pausa-propria.js';
import { ehCampoQueixa, ehCampoRegiao } from '../lib/regiao-dor.js';
import { deduzirRegiaoDaQueixa, espelharEtiquetaRegiao } from '../services/regiao-dor.service.js';
import { gravarNomeConfirmadoNoContato } from '../lib/nome-no-contato.js';
import { recusaDoFunilTratamento, type DestinoDaSofia } from '../lib/guarda-funil-tratamento.js';
import { decidirFechamentoDaSofia } from '../lib/trava-perda.js';
import { RETOMAR_EM_DIAS, etiquetarNaoContatar, falasDoUltimoTurno, levarParaEsperaComRetomada } from '../lib/sofia-fecha-quente-morno.js';
import { orientacaoAoTransferir, retornoDaEquipe, type RetornoDaEquipe } from '../lib/retorno-da-equipe.js';
import { enviarTelegramSofia } from '../lib/telegram.js';
import {
  CHAVE_DO_AVISO,
  comLigarAgora,
  CONDICAO_SINAL_DE_ALERTA,
  ehHandoffPorSinalDeAlerta,
  ETIQUETA_PRIORIDADE,
  ETIQUETA_PRIORIDADE_SEM_EMOJI,
  ehTarefaDeSinal,
  SEM_AVISO_NA_PAUSA,
  textoDoAvisoUrgente,
  textoTelegramSinalDeAlerta,
} from './sinal-de-alerta.js';
import { avisoRecente, marcarAviso } from '../lib/aviso-dedupe.js';
import { marcarNaoPaciente, textoParaOModelo } from '../lib/nao-paciente.js';
import { lembrarNaoPacienteDoTurno } from '../lib/nao-paciente-do-turno.js';
import { PERFIL_DO_TIPO, tiposDaUnidade, tiposNaoPacienteLigado, type TipoNaoPaciente } from '../lib/nao-paciente-tipos.js';

/** No Kommo, 142 e 143 existem em TODO funil: ganho e perdido. */
/** Motivo de pausa com cara de sinal de alerta, além de CONDICAO_SINAL_DE_ALERTA — só para a origem da pausa (#393). */
const MOTIVO_COM_CARA_DE_ALERTA = /\bperna\b[^.]{0,30}\b(?:falh\w*|frac\w*|bamb\w*)|\bfor[cç]a\b|pronto[\s-]?socorro|\bupa\b|\bhospital\b|\bsamu\b|\bavc\b|\bderrame\b/i;

const STATUS_GANHO = 142;
const STATUS_PERDIDO = 143;

const NOME_HANDOFF_DATA = '◷ Data do handoff IA → humano';
const NOME_HANDOFF_HUMANO = '✓ Atendimento assumido por humano';

export const DEFAULT_TOOL_DESCRIPTIONS: Record<string, string> = {
  aplicar_tag:
    'Adiciona uma tag ao lead no Kommo. Use quando a análise do lead indicar ' +
    'uma classificação (ex: "Quente", "Frio", "Sem interesse"). Idempotente: ' +
    'aplicar a mesma tag duas vezes não duplica.',
  mover_etapa:
    'Move o lead para outra etapa do pipeline no Kommo. Use quando a ' +
    'análise indicar mudança de qualificação (ex: "Lead Qualificado" → ' +
    '"Em Negociação"). Requer o statusId numérico da etapa destino.',
  pausar_ia:
    'Pausa o atendimento por IA neste lead, marcando a flag "IA Pausada" no ' +
    'Kommo. Use APENAS quando: (a) o paciente pedir explicitamente pra falar ' +
    'com um humano; (b) a situação é clínica/sensível e exige atendente real; ' +
    '(c) o paciente está agitado/insatisfeito; (d) SINAL DE ALERTA clínico confirmado ' +
    '(use sinalDeAlerta: true — etiqueta 🔴 PRIORIDADE, tarefa LIGAR AGORA e aviso ao João). ' +
    'Após pausar, responda UMA frase avisando que um humano vai assumir.',
  atualizar_titulo_lead:
    'Atualiza o título do card do lead no Kommo com o nome do paciente. ' +
    'Use IMEDIATAMENTE quando o paciente disser o próprio nome. O sistema ' +
    'acrescenta automaticamente a data da conversa no formato "Nome DD/MM/YYYY" ' +
    '(ex: "Maria Silva 20/05/2026"). Você só precisa passar o NOME — não ' +
    'inclua data, ela é adicionada automaticamente. Idempotente: chamar duas ' +
    'vezes com o mesmo nome não altera o título.',
  resumir_lead_para_sdr:
    'Gera um RESUMO do lead (queixa, contexto, sinais de interesse, próximos ' +
    'passos sugeridos) e posta como NOTA INTERNA no Kommo. A nota é visível ' +
    'só pros operadores humanos (SDR/vendedor) — o paciente NÃO vê. Use no ' +
    'momento de transferir o lead pra um humano (ex: agendamento confirmado, ' +
    'caso clínico delicado, paciente quente pedindo orçamento) pra que o SDR ' +
    'pegue o lead com contexto pronto. Idempotente em termos lógicos, mas ' +
    'cria uma nota nova a cada chamada — chame só 1x por transição.',
  criar_tarefa:
    'Cria uma TAREFA no Kommo vinculada ao lead, com prazo e (opcional) ' +
    'usuário responsável. Use pra delegar follow-up ao SDR humano (ex: "ligar ' +
    'amanhã às 14h", "confirmar consulta em 2 dias"). A tarefa aparece no ' +
    'painel de tarefas do Kommo do operador. Não envia mensagem ao paciente.',
  atribuir_responsavel:
    'Define qual usuário do Kommo é o RESPONSÁVEL pelo lead (transferência ' +
    'de propriedade). Use quando o caso precisa de uma pessoa específica ' +
    '(ex: caso clínico → Dra. Ana; agendamento padrão → Equipe Comercial). ' +
    'Combine com pausar_ia se quiser que o humano assuma a conversa.',
  remover_tag:
    'Remove uma tag específica do lead no Kommo. Use pra limpar classificações ' +
    'antigas que não se aplicam mais (ex: lead estava "Frio", voltou ' +
    'engajado → remover "Frio" e aplicar "Quente"). Idempotente: remover ' +
    'tag inexistente é no-op.',
  definir_valor_lead:
    'Define o VALOR (preço, em reais) do lead no Kommo — campo nativo "price" ' +
    'do card. Use quando o paciente confirma um procedimento/plano com ' +
    'preço conhecido (ex: consulta R$200, cirurgia R$5000). Esse valor ' +
    'alimenta as métricas de pipeline em dinheiro no dashboard.',
  fechar_lead:
    'FECHA o lead formalmente como VENDA REALIZADA (won) ou VENDA PERDIDA ' +
    '(lost). Use só em momentos de encerramento explícito: paciente confirmou ' +
    'pagamento (won) ou desistiu definitivamente (lost). Pra LOST, pode ' +
    'passar o motivo (lossReasonId) se conhecido.',
  mover_funil:
    'Move o lead pra OUTRO FUNIL inteiro do Kommo (não apenas etapa). Use ' +
    'quando muda o contexto do lead — ex: lead que fechou primeira venda ' +
    'volta com nova demanda → move do funil "Captação" pro "Pós-venda". ' +
    'Se não passar statusId, Kommo coloca no primeiro status do funil destino.',
  marcar_nao_paciente:
    'Tira do funil de pacientes quem NÃO é paciente. Por ora só tipo "curriculo": a pessoa disse que quer trabalhar na clínica ' +
    '(pergunta de vaga ou emprego) ou mandou currículo, vídeo de apresentação ou arquivo de candidatura. O sistema etiqueta o cartão, ' +
    'registra o motivo, move para PERDIDO, pausa a IA e para o follow-up — tudo de uma vez. NÃO use para quem só MENCIONA o trabalho ' +
    'dele ("trabalho em laboratório", "sou enfermeira") dentro de uma conversa de paciente, nem para fornecedor, propaganda ou ' +
    'funcionário. Depois de chamar, responda UMA frase de agradecimento (o recrutamento é com a equipe da clínica; currículo recebido, se ele mandou o arquivo).',
};

/** A descrição da ferramenta onde a chave `nao-paciente-tipos` está ligada (3 pilotas + Parauapebas): os 3 tipos e o que NÃO é não-paciente. */
export const DESCRICAO_NAO_PACIENTE_COM_TIPOS =
  'Tira do funil de pacientes quem NÃO é paciente. Três tipos: "curriculo" (a pessoa quer trabalhar na clínica: perguntou de vaga/emprego ou mandou currículo, ' +
  'vídeo de apresentação ou arquivo de candidatura), "fornecedor" (vendedor, representante, agência, banco ou propaganda que oferece produto ou serviço À clínica; ' +
  'responda a frase que a ferramenta mandar) e "equipe" (funcionário ou prestador da própria clínica/rede, que escreve no número dela para tratar de trabalho; ' +
  'a ferramenta manda NÃO responder). O sistema etiqueta o cartão, registra o motivo, move para PERDIDO, pausa a IA e para o follow-up — tudo de uma vez. ' +
  'NÃO use para quem só MENCIONA o trabalho dele ("trabalho em pé o dia todo e minha coluna dói", "trabalho em laboratório", "sou enfermeira") dentro de uma ' +
  'conversa de paciente: isso é PACIENTE. Também não use para quem pergunta preço, horário ou plano de saúde para si ou para a família, nem se houver dúvida: ' +
  'na dúvida, pergunte em uma frase como pode ajudar e NÃO chame.';

export interface BuildToolsArgs {
  recorder: TraceRecorder;
  kommo: KommoClient;
  descriptionOverrides?: Record<string, string>;
  pausedFieldId?: number | null;
  leadFieldRules?: LeadFieldRule[];
  unit?: Unit;
  /**
   * O que a IA viu neste turno e prova um nome (falas do paciente + cadastro), preenchido pelo grafo a cada volta. Sem ele
   * (eval, aquecimento de cache) `atualizar_titulo_lead` não confere de onde o nome veio.
   */
  evidenciaDoNome?: { obter: () => string[] };
  /**
   * Simulador da clínica: `consultar_horarios` lê só a grade (a sondagem que marca e desmarca na franquia, de verdade, não roda) e
   * `buscar_paciente` não grava o vínculo lead↔paciente. O mesmo «seco» que o Chatwoot já usa.
   */
  seco?: boolean;
}

/**
 * Motivos em que a IA afirma não haver vaga ao pausar o atendimento.
 *
 * Amplo de propósito. Se houver vaga mesmo, a consulta devolve horários e o
 * atendimento continua; se não houver, ela devolve o PRÓXIMO dia com vaga — que é
 * justamente o que o paciente precisa ouvir. Nos dois casos a pausa deixa de ser um
 * beco sem saída, então um falso positivo custa uma consulta à agenda e nada mais.
 */
export const MOTIVO_ALEGA_FALTA_DE_VAGA =
  /sem vaga|sem hor[áa]ri|agenda (cheia|lotada|concorrid|sem)|n[ãa]o (h[áa]|tem|tenho|temos) (vaga|hor[áa]ri)|encaixe/i;

/**
 * Toda tarefa que a Sofia cria vira alerta no grupo de WhatsApp da unidade (roteador
 * n8n), e o roteador só mostra "👤 nome" quando o texto traz "[Contato: nome]". As
 * ações configuradas por unidade (ex.: sinal clínico grave) não trazem essa marca, e
 * o alerta chegava sem dizer de quem era (Rio Verde, 11/09/2026). Aqui a marca entra
 * sozinha; quem já veio com ela passa intacto.
 */
export function prefixarContato(text: string, nome: string | null | undefined): string {
  const t = text.trim();
  if (/\[Contato:/i.test(t)) return t;
  const n = (nome ?? '').trim();
  return n ? `[Contato: ${n}] ${t}` : t;
}

export function buildTools({
  recorder,
  kommo,
  descriptionOverrides = {},
  pausedFieldId = null,
  leadFieldRules = [],
  unit,
  evidenciaDoNome,
  seco,
}: BuildToolsArgs) {
  const desc = (name: string) => descriptionOverrides[name] || DEFAULT_TOOL_DESCRIPTIONS[name];

  // Ponte entre `consultar_horarios` e o safety-net do `pausar_ia`. Preenchida mais
  // abaixo, quando as tools de agenda são montadas — por isso é um objeto mutável e
  // não um valor: `pausar_ia` é construída antes delas.
  const agenda: EstadoAgenda & {
    consultar: ((data: string) => Promise<string>) | null;
    hoje: () => string;
  } = {
    consultou: false,
    consultar: null,
    hoje: () => (unit ? hojeLocal(unit) : new Date().toISOString().slice(0, 10)),
  };

  // O aviso urgente de sinal de alerta já saiu neste turno? A regra da unidade costuma criar a
  // tarefa ela mesma (criar_tarefa) antes do pausar_ia — duas tarefas iguais no cartão viram ruído.
  let avisoUrgenteNoTurno = false;

  /**
   * Sinal de alerta: a equipe fica sabendo NA HORA, sem esperar o alerta de SLA (que é opcional por
   * unidade e só sai depois de 5–15 min). Etiqueta 🔴 PRIORIDADE no cartão + tarefa "ALERTA · … LIGAR AGORA",
   * com prazo agora e no nome do responsável pelo cartão (sem isso a tarefa cai no usuário da integração e o
   * aviso do Kommo não chega a quem atende) + Telegram do João. Nunca lança: o aviso não pode impedir a pausa.
   */
  const avisarSinalDeAlerta = async (
    leadId: number,
    motivo: string,
  ): Promise<{ tarefa: 'criada' | 'repetida' | 'falhou'; telegram: Promise<boolean> }> => {
    if (!unit) return { tarefa: 'falhou', telegram: Promise.resolve(false) };
    const chave = CHAVE_DO_AVISO.transferiu;
    // A etiqueta vai SEMPRE, antes da trava de 24 h: é idempotente e é o que a recepção filtra no Kommo — se
    // alguém a tirou ou a primeira tentativa falhou, o segundo alerta tem de recolocar. Nunca lança.
    try {
      await kommo.addTag({ leadId, tag: ETIQUETA_PRIORIDADE });
      await recorder.step({
        kind: 'KOMMO_ACTION',
        title: `Etiqueta "${ETIQUETA_PRIORIDADE}" aplicada no lead ${leadId} (sinal de alerta)`,
        payload: { leadId, tag: ETIQUETA_PRIORIDADE },
      });
      // O emoji na etiqueta nunca foi provado pela API (nenhuma das 6.424 etiquetas das 18 contas tem um assim): confere
      // o que o Kommo GUARDOU. Se ele tirou ou mudou o emoji, a etiqueta fica como ele devolveu e o rastro registra.
      try {
        const guardadas = await kommo.tagsDoLead(leadId);
        if (!guardadas.includes(ETIQUETA_PRIORIDADE)) {
          await recorder.step({
            kind: 'ERROR',
            title: `Kommo guardou a etiqueta diferente de "${ETIQUETA_PRIORIDADE}" no lead ${leadId}: ${guardadas.join(' | ') || '(nenhuma)'}`,
            payload: { leadId, pedida: ETIQUETA_PRIORIDADE, guardadas },
          });
        }
      } catch (err) {
        logger.warn({ err: String(err), leadId }, 'sinal de alerta: não consegui conferir a etiqueta guardada');
      }
    } catch (err) {
      await recorder.step({
        kind: 'ERROR',
        title: `Falha ao aplicar a etiqueta "${ETIQUETA_PRIORIDADE}" no lead ${leadId}: ${err instanceof Error ? err.message : String(err)}`,
        payload: { leadId, motivo },
      });
      // O Kommo pode recusar o emoji: tenta o nome sem ele, para o cartão sair marcado do mesmo jeito.
      try {
        await kommo.addTag({ leadId, tag: ETIQUETA_PRIORIDADE_SEM_EMOJI });
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Etiqueta "${ETIQUETA_PRIORIDADE_SEM_EMOJI}" aplicada no lead ${leadId} (a com emoji falhou)`,
          payload: { leadId, tag: ETIQUETA_PRIORIDADE_SEM_EMOJI },
        });
      } catch (err2) {
        await recorder.step({
          kind: 'ERROR',
          title: `A etiqueta sem emoji também falhou no lead ${leadId}: ${err2 instanceof Error ? err2.message : String(err2)}`,
          payload: { leadId },
        });
      }
    }
    // Uma tarefa por cartão a cada 24 h: a reativação pode transferir de novo — a equipe já sabe.
    if (await avisoRecente(unit.id, leadId, chave)) {
      await recorder.step({
        kind: 'THINKING',
        title: 'Sinal de alerta: a equipe já foi avisada deste cartão nas últimas 24 h — não repito a tarefa',
        payload: { leadId, motivo },
      });
      return { tarefa: 'repetida', telegram: Promise.resolve(true) };
    }
    // Nome para o "[Contato: nome]": primeiro a conversa (é o nome que o paciente deu), depois o cartão.
    let nome: string | null = null;
    let responsavel: number | undefined;
    try {
      const conv = await prisma.conversation.findFirst({
        where: { unitId: unit.id, leadId: String(leadId) },
        orderBy: { lastMessageAt: 'desc' },
        select: { contactName: true },
      });
      nome = conv?.contactName?.trim() || null;
    } catch (err) {
      logger.warn({ err: String(err), leadId }, 'sinal de alerta: sem nome da conversa');
    }
    try {
      const lead = await kommo.getLead(leadId);
      nome = nome || lead?.name?.trim() || null;
      responsavel = lead?.responsible_user_id || undefined;
    } catch (err) {
      logger.warn({ err: String(err), leadId }, 'sinal de alerta: sem o cartão (nome/responsável)');
    }
    // Em paralelo e sem segurar a pausa (o Telegram pode levar até 10 s para desistir), mas com o
    // resultado no rastro: se não chegou, quem olhar o trace sabe que o João não foi avisado.
    // `pausar_ia` espera este resultado DEPOIS da pausa: se a tarefa e o Telegram falharem, ninguém foi avisado e o
    // paciente não pode ouvir "avisei a equipe".
    const telegram = enviarTelegramSofia(
      textoTelegramSinalDeAlerta({ unidade: unit.name, subdominio: unit.kommoSubdomain, leadId, nome, motivo }),
    )
      .catch(() => false)
      .then(async (chegou) => {
        await recorder
          .step({
            kind: chegou ? 'TOOL_RESULT' : 'ERROR',
            title: chegou
              ? `Sinal de alerta avisado no Telegram do João (lead ${leadId})`
              : `Sinal de alerta NÃO chegou ao Telegram do João (sem token ou falha) — lead ${leadId}`,
            payload: { leadId },
          })
          .catch(() => undefined);
        return chegou;
      });
    if (avisoUrgenteNoTurno) {
      await recorder.step({
        kind: 'THINKING',
        title: `Sinal de alerta: a tarefa urgente já foi criada neste turno — não repito`,
        payload: { leadId, motivo },
      });
      await marcarAviso(unit.id, leadId, chave);
      return { tarefa: 'repetida', telegram };
    }
    const text = textoDoAvisoUrgente({ slug: unit.slug, nome, motivo });
    try {
      const res = await kommo.createTask({
        leadId,
        text,
        completeAt: Math.floor(Date.now() / 1000),
        responsibleUserId: responsavel,
      });
      avisoUrgenteNoTurno = true;
      // Só depois que o Kommo confirmou: falha de rede não pode calar o aviso por 24 h.
      await marcarAviso(unit.id, leadId, chave);
      await recorder.step({
        kind: 'KOMMO_ACTION',
        title: `🚑 Aviso urgente para a equipe (sinal de alerta, LIGAR AGORA) no lead ${leadId} (tarefa ${res?.id ?? '?'})`,
        payload: { leadId, taskId: res?.id ?? null, responsibleUserId: responsavel ?? null, text },
      });
      return { tarefa: 'criada', telegram };
    } catch (err) {
      await recorder.step({
        kind: 'ERROR',
        title: `Falha ao criar o aviso urgente de sinal de alerta: ${err instanceof Error ? err.message : String(err)}`,
        payload: { leadId, motivo },
      });
      return { tarefa: 'falhou', telegram };
    }
  };

  const aplicarTagSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    tag: z
      .string()
      .min(1)
      .max(50)
      .optional()
      .describe('Nome da única tag a aplicar. Use ISTO OU `tags`, não os dois.'),
    tags: z
      .array(z.string().min(1).max(50))
      .min(1)
      .max(15)
      .optional()
      .describe(
        'Lista de tags a aplicar de uma vez (1 a 15). Prefira esta forma quando ' +
          'precisar aplicar MAIS DE UMA tag no mesmo turno — economiza chamadas ' +
          'e é atômico no Kommo.',
      ),
  });

  const moverEtapaSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    statusId: z
      .number()
      .int()
      .positive()
      .describe('ID da etapa (status) destino no pipeline do Kommo.'),
    pipelineId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('ID do pipeline destino (opcional — só se for mover entre funis).'),
  });

  const aplicar_tag = new DynamicStructuredTool({
    name: 'aplicar_tag',
    description: desc('aplicar_tag'),
    schema: aplicarTagSchema,
    func: async ({ leadId, tag, tags }) => {
      const t0 = performance.now();
      const list = [
        ...(tag ? [tag] : []),
        ...(Array.isArray(tags) ? tags : []),
      ]
        .map((t) => t?.trim())
        .filter((t): t is string => !!t);
      const label = list.length === 1 ? `tag "${list[0]}"` : `${list.length} tags`;

      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: aplicar ${label} no lead ${leadId}`,
        payload: { leadId, tags: list },
      });

      if (list.length === 0) {
        return `ERRO ao aplicar tag: nenhuma tag fornecida (passe "tag" ou "tags").`;
      }

      try {
        await kommo.addTag({ leadId, tags: list });
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: list.length === 1
            ? `Tag "${list[0]}" aplicada no Kommo`
            : `${list.length} tags aplicadas no Kommo: ${list.map((t) => `"${t}"`).join(', ')}`,
          payload: { leadId, tags: list },
          latencyMs: latency,
        });
        return `OK — ${label} aplicada(s) no lead ${leadId} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao aplicar ${label}: ${msg}`,
          payload: { leadId, tags: list, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao aplicar ${label}: ${msg}`;
      }
    },
  });

  /** Recusa (texto pra IA) quando o pedido tiraria o cartão do funil TRATAMENTO — regra de 16/10, ver `guarda-funil-tratamento.ts`. */
  const recusarSaidaDoTratamento = async (leadId: number, destino: DestinoDaSofia): Promise<string | null> => {
    const motivo = await recusaDoFunilTratamento(unit, kommo, leadId, destino);
    if (!motivo) return null;
    await recorder.step({
      kind: 'TOOL_RESULT',
      title: 'Recusado: o cartão está no funil TRATAMENTO (a Sofia não tira o paciente de lá)',
      payload: { leadId, destino },
    });
    return `RECUSADO: ${motivo}`;
  };

  /**
   * O fechamento como PERDIDO pedido pela Sofia (`fechar_lead` lost, `mover_funil` para o 143), decidido no CÓDIGO — ver
   * `trava-perda.ts` e `sofia-fecha-quente-morno.ts`. Devolve `null` quando pode fechar (e, se o paciente pediu para parar de
   * receber, já pôs a etiqueta de não contatar da conta), ou o texto da recusa para a IA:
   *  - consulta futura (conferida na franquia pelo vínculo) ou pagamento: segura e deixa UMA tarefa por dia para a equipe;
   *  - Quente/Morno sem recusa explícita: não fecha, leva para EM ESPERA com «Retomar em» +30 d (só diz o que de fato fez);
   *  - falecimento: não fecha, tarefa para a equipe.
   */
  const recusarPerdaTravada = async (leadId: number, pipelineDestino?: number): Promise<string | null> => {
    const decisao = await decidirFechamentoDaSofia(kommo, leadId, {
      pipelineDestino,
      consultaNaFranquia: unit
        ? async () => {
            // só pelo vínculo gravado (spineLeadLink): achar por telefone/nome pode cair no familiar e soltar a trava pela consulta dele
            const { franquiaDoVinculo } = await import('../lib/parados-worker.js'); // import tardio: evita ciclo agent ↔ workers
            return franquiaDoVinculo(unit, leadId, Math.floor(Date.now() / 1000));
          }
        : undefined,
      ultimasFalas: unit ? async () => falasDoUltimoTurno(await getRecentMessagesByLead(unit.id, String(leadId), 20)) : undefined,
    });
    if (decisao.tipo === 'segue') {
      if (decisao.naoContatar && unit) await etiquetarNaoContatar(unit, kommo, leadId); // ANTES de fechar: os gatilhos de PERDIDO leem a etiqueta no evento
      return null;
    }
    const travada = decisao.recusa;
    await recorder.step({
      kind: 'TOOL_RESULT',
      title: `Recusado: fechar como perdido — «${travada.motivo}»`,
      payload: { leadId, motivo: travada.motivo },
    });
    let depois = '';
    if (travada.levarParaEspera && unit) {
      try {
        const { carregarFunis } = await import('../lib/franquia-sync-worker.js'); // import tardio: evita ciclo agent ↔ workers
        const [funis, esquema, cartao] = await Promise.all([carregarFunis(kommo), esquemaDaUnidade(unit, kommo), kommo.getLead(leadId)]);
        const r = funis ? await levarParaEsperaComRetomada({ unit, kommo, funis, esquema, cartao, agoraEpoch: Math.floor(Date.now() / 1000) }) : null;
        depois = r?.naEspera
          ? r.retomada
            ? ` O cartão foi levado para EM ESPERA com «Retomar em» daqui a ${RETOMAR_EM_DIAS} dias; a régua para.`
            : ' O cartão foi levado para EM ESPERA (esta conta não tem «Retomar em»); a régua para.'
          : ' Não consegui levar o cartão para EM ESPERA: deixe-o onde está.';
      } catch (err) {
        logger.warn({ err: String(err), unit: unit.slug, leadId }, 'sofia-fecha: não consegui levar o cartão para EM ESPERA');
        depois = ' Não consegui levar o cartão para EM ESPERA: deixe-o onde está.';
      }
    }
    let tarefaAberta = false;
    if (travada.avisarEquipe && unit) {
      const chave = 'sofia-perda-recusada';
      try {
        if (await avisoRecente(unit.id, leadId, chave, 24 * 3600_000)) {
          tarefaAberta = true; // já há tarefa de hoje
        } else {
          await kommo.createTask({
            leadId,
            text: travada.textoDaTarefa ?? `A Sofia tentou fechar este lead como PERDIDO, mas o cartão está com «${travada.motivo}». Confira com o paciente: se ele desistiu, registre (cancele a consulta na franquia, se houver) e feche o cartão.`,
            completeAt: Math.floor(Date.now() / 1000) + 3600,
            responsibleUserId: travada.responsavelId,
          });
          await marcarAviso(unit.id, leadId, chave);
          tarefaAberta = true;
        }
      } catch (err) {
        logger.warn({ err: String(err), unit: unit.slug, leadId }, 'trava-perda: não consegui abrir a tarefa para a equipe');
      }
    }
    return `RECUSADO: ${travada.texto}${depois}${tarefaAberta ? ' A equipe foi avisada por tarefa.' : ''}`;
  };

  const mover_etapa = new DynamicStructuredTool({
    name: 'mover_etapa',
    description: desc('mover_etapa'),
    schema: moverEtapaSchema,
    func: async ({ leadId, statusId, pipelineId }) => {
      const t0 = performance.now();

      // 142 (ganho) e 143 (perdido) são especiais no Kommo: existem em todo
      // funil e, no caso do perdido, a conta exige o motivo junto. Esta tool
      // manda só o status_id, então a chamada volta 400 e o lead fica parado —
      // aconteceu 7 vezes em 14 dias, sempre no 143. Recusar aqui e apontar a
      // tool certa resolve na hora, em vez de virar erro silencioso.
      if (statusId === STATUS_GANHO || statusId === STATUS_PERDIDO) {
        const qual = statusId === STATUS_GANHO ? 'ganho' : 'perdido';
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `mover_etapa recusado: use a tool de ${qual}, não a de etapa`,
          payload: { leadId, statusId },
        });
        return (
          `RECUSADO: ${statusId} é a etapa de ${qual}, que não se move por aqui. ` +
          `Use \`fechar_lead\` com status="${qual === 'ganho' ? 'won' : 'lost'}"` +
          (qual === 'perdido' ? ' e o lossReasonId do motivo — sem ele o Kommo recusa.' : '.')
        );
      }

      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: mover lead ${leadId} para etapa ${statusId}`,
        payload: { leadId, statusId, pipelineId },
      });

      // 16/10: a Sofia não tira o cartão do funil TRATAMENTO (chave casamento-jornada)
      const recusa = await recusarSaidaDoTratamento(leadId, { tipo: 'etapa', statusId, pipelineId });
      if (recusa) return recusa;

      // AGENDADO só com consulta marcada: sem ela a franquia desmente o cartão em minutos (→ CONFERIR NA FRANQUIA) e a Sofia fica calada
      // no meio da negociação (Salto 27/11, lead 5478545). Ver `agendado-so-depois-de-marcar.ts`.
      const semConsulta = await recusaDeAgendadoSemConsulta({ unit, leadId, statusId }, depsDeProducao(kommo, recorder.traceId));
      if (semConsulta) {
        await recorder.step({
          kind: 'TOOL_RESULT',
          title: `Recusado: mover para AGENDADO antes de marcar — ${semConsulta.motivo}`,
          payload: { leadId, statusId },
        });
        return semConsulta.texto;
      }

      try {
        await kommo.moveStage({ leadId, statusId, pipelineId });
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Lead movido para etapa ${statusId}`,
          payload: { leadId, statusId, pipelineId },
          latencyMs: latency,
        });
        return `OK — lead ${leadId} movido para etapa ${statusId} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        // Guardar o corpo da resposta, não só o status: um "400" solto não diz
        // se a etapa não existe, se falta campo obrigatório ou se o funil está
        // errado — e as três coisas já aconteceram aqui.
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao mover etapa: ${msg}`,
          payload: {
            leadId,
            statusId,
            error: msg,
            status: axios.isAxiosError(err) ? err.response?.status : undefined,
            respostaKommo: axios.isAxiosError(err) && err.response?.data
              ? JSON.stringify(err.response.data).slice(0, 700)
              : undefined,
          },
          latencyMs: latency,
        });
        return `ERRO ao mover etapa: ${msg}`;
      }
    },
  });

  const pausarIaSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    motivo: z
      .string()
      .min(1)
      .max(200)
      .describe('Por que está pausando a IA neste lead (registrado no trace).'),
    sinalDeAlerta: z
      .boolean()
      .optional()
      .describe(
        'true quando a transferência é por SINAL DE ALERTA clínico confirmado (perda de força que piora, ' +
          'perda de controle do xixi ou das fezes, dormência na região íntima, queda/pancada, febre com dor). ' +
          'Avisa a equipe com urgência na hora. Omita nos outros casos.',
      ),
  });

  const pausar_ia = new DynamicStructuredTool({
    name: 'pausar_ia',
    description: desc('pausar_ia'),
    schema: pausarIaSchema,
    func: async ({ leadId, motivo, sinalDeAlerta }) => {
      const t0 = performance.now();
      const urgente = ehHandoffPorSinalDeAlerta(motivo, sinalDeAlerta);
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: pausar IA no lead ${leadId} (${motivo})${urgente ? ' — SINAL DE ALERTA' : ''}`,
        payload: { leadId, motivo, sinalDeAlerta: urgente },
      });

      // SAFETY-NET: pausar alegando falta de vaga SEM ter olhado a agenda.
      //
      // Caso real (Imperatriz, 28/08/2026, lead 24954279): paciente com 3 noites sem
      // dormir pediu encaixe hoje às 16h; a IA pausou com o motivo "agenda sem vaga
      // automática" tendo respondido a conversa inteira sem um único tool call. O
      // horário estava mesmo ocupado — mas ela não sabia disso, e a paciente saiu sem
      // nenhuma data alternativa, embora `consultar_horarios` avance sozinha até o
      // próximo dia com vaga.
      //
      // Em vez de recusar a pausa e torcer para o modelo obedecer o prompt, o
      // safety-net CONSULTA a agenda e devolve o resultado. Determinístico. Depois
      // desta consulta `agenda.consultou` fica true, então uma segunda chamada de
      // pausar_ia passa direto — não há laço.
      //
      // Sinal de alerta passa direto também: a regra é transferir NA HORA, e "pediu encaixe
      // hoje" no motivo não pode virar uma volta à agenda no lugar do aviso à equipe.
      if (!urgente && agenda.consultar && !agenda.consultou && MOTIVO_ALEGA_FALTA_DE_VAGA.test(motivo ?? '')) {
        const dia = agenda.hoje();
        let resultado: string;
        try {
          resultado = await agenda.consultar(dia);
        } catch (e) {
          // Agenda fora do ar não pode virar impedimento de handoff: sem ela, o
          // humano assumir É a coisa certa. Deixa a pausa seguir.
          await recorder.step({
            kind: 'ERROR',
            title: `[safety-net] agenda indisponível ao checar a alegação de "sem vaga": ${String(e)}`,
            payload: { leadId, motivo, data: dia },
          });
          resultado = '';
        }

        if (resultado) {
          await recorder.step({
            kind: 'TOOL_RESULT',
            title: '[safety-net] IA alegou falta de vaga sem consultar a agenda — consultei antes de pausar',
            payload: { leadId, motivo, data: dia, resultado },
          });
          return (
            'PAUSA NÃO APLICADA. Você afirmou que não havia vaga sem ter consultado a ' +
            `agenda. Consultei agora por você: ${resultado} ` +
            'Ofereça essas opções ao paciente com naturalidade — inclusive se forem de ' +
            'outro dia, porque uma data real vale mais do que "a equipe entra em contato". ' +
            'Só chame pausar_ia de novo se ele recusar todas, pedir para falar com humano, ' +
            'ou se o assunto não for agendamento.'
          );
        }
      }

      // Antes da pausa de propósito: se a pausa falhar, a equipe precisa saber do mesmo jeito.
      const aviso = urgente ? await avisarSinalDeAlerta(leadId, motivo) : null;

      if (!pausedFieldId) {
        const msg = 'Unit não tem kommoPausedFieldId configurado — pausa não pode ser persistida.';
        await recorder.step({
          kind: 'ERROR',
          title: msg,
          payload: { leadId, motivo },
          latencyMs: Math.round(performance.now() - t0),
        });
        // O aviso (tarefa e Telegram) já saiu acima; só a pausa não pôde ser gravada.
        return `ERRO: ${msg} Avise a equipe e prossiga sem pausar.`;
      }

      try {
        // A trava de antes de enviar não pode jogar fora o aviso deste handoff ("Responda em UMA frase").
        // A origem decide se a chave `handoff-calado` pode calar o aviso: sinal de alerta nunca é calado. Do lado
        // seguro, motivo com CARA de sinal conta como alerta mesmo sem a flag (o modelo esquece): "a perna falha",
        // pronto-socorro, UPA, hospital, SAMU — só a origem; tarefa e etiqueta seguem a regra de sempre.
        const pareceAlerta = urgente || CONDICAO_SINAL_DE_ALERTA.test(motivo) || MOTIVO_COM_CARA_DE_ALERTA.test(motivo);
        registrarPausaPropria(unit, leadId, Date.now(), pareceAlerta ? 'alerta' : 'handoff');
        await kommo.setLeadFieldFlag(leadId, pausedFieldId, true);
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `IA pausada no lead ${leadId}`,
          payload: { leadId, motivo, fieldId: pausedFieldId },
          latencyMs: latency,
        });
        void (async () => {
          try {
            if (!unit) throw new Error('unidade ausente');
            const esquema = await esquemaDaUnidade(unit, kommo);
            const idData = esquema.campoPorNome(NOME_HANDOFF_DATA);
            const idHumano = esquema.campoPorNome(NOME_HANDOFF_HUMANO);
            const faltando = [
              idData === null ? NOME_HANDOFF_DATA : null,
              idHumano === null ? NOME_HANDOFF_HUMANO : null,
            ].filter(Boolean);
            if (faltando.length > 0) {
              await recorder.step({
                kind: 'ERROR',
                title: `⚠️ Handoff não carimbado: campo inexistente nesta conta (${faltando.join(', ')})`,
                payload: { leadId, faltando },
              });
            }
            if (idData !== null) {
              await kommo.setLeadCustomFieldValue(leadId, idData, 'date', new Date().toISOString());
            }
            // Bloco DIGITAL: assumido por humano = Sim, status = Respondendo e, quando o
            // motivo livre da IA casa com uma opção, "⬢ Motivo do handoff".
            const motivoOpcao = urgente ? 'Escalonamento' : classificarMotivoHandoff(motivo);
            await carimbarHumanoAssumiu(unit, kommo, leadId, motivoOpcao);
            if (idData !== null || idHumano !== null) {
              await recorder.step({
                kind: 'KOMMO_ACTION',
                title: `Handoff carimbado (data + assumido por humano${motivoOpcao ? ` + motivo "${motivoOpcao}"` : ''}) no lead ${leadId}`,
                payload: { leadId, campoData: idData, campoHumano: idHumano, motivoOpcao },
              });
            }
          } catch (e) {
            logger.warn({ err: String(e), leadId }, 'pausar_ia: falha ao carimbar data do handoff');
          }
          try {
            if (unit?.id) {
              await prisma.conversation.updateMany({
                where: { unitId: unit.id, leadId: String(leadId) },
                data: { handoffAt: new Date(), slaAlertAt: null },
              });
            }
          } catch (e) {
            logger.warn({ err: String(e), leadId }, 'pausar_ia: falha ao marcar handoffAt');
          }
        })();
        // O que dizer sobre QUANDO a equipe responde sai daqui, com a hora certa da unidade: o prompt
        // fixo fica uma hora em cache e não sabe se a clínica está aberta agora.
        const retorno: RetornoDaEquipe = unit ? retornoDaEquipe(unit) : { tipo: 'desconhecido' };
        // Sinal de alerta: se a tarefa E o Telegram falharam, ninguém foi avisado — o paciente não pode ouvir "avisei".
        const avisada = aviso ? aviso.tarefa !== 'falhou' || (await aviso.telegram) : true;
        if (!avisada) {
          await recorder.step({
            kind: 'ERROR',
            title: `🚨 ALERTA: sinal de alerta SEM aviso à equipe — a tarefa e o Telegram falharam (lead ${leadId}). Olhar o cartão agora.`,
            payload: { leadId, motivo },
          });
        }
        return (
          `OK — IA pausada no lead ${leadId} (${latency}ms). ${avisada ? '' : `${SEM_AVISO_NA_PAUSA} `}` +
          orientacaoAoTransferir(retorno, urgente, avisada)
        );
      } catch (err) {
        // Erro não prova que a pausa falhou (timeout depois de gravar; 2ª chamada no turno). Só esquece a marca se
        // a caixinha está mesmo desmarcada; na dúvida a marca fica e a resposta sai — silêncio é o pior caso.
        let pausou = true;
        try {
          pausou = await kommo.isLeadFieldChecked(leadId, pausedFieldId);
        } catch {
          // leitura falhou: a marca fica
        }
        if (!pausou) esquecerPausaPropria(unit, leadId); // o cartão não ficou pausado: o próximo turno vai responder
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao pausar IA: ${msg}`,
          payload: { leadId, motivo, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao pausar IA: ${msg}`;
      }
    },
  });

  const atualizarTituloLeadSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    nome: z
      .string()
      .min(1)
      .max(120)
      .describe(
        'Nome real do paciente como ele se identificou. Use o que ele disse, ' +
          'com inicial maiúscula (ex: "Maria Silva"). Não invente sobrenomes.',
      ),
    nomeDeOutraPessoa: z
      .boolean()
      .optional()
      .describe(
        'true SÓ quando quem escreve no WhatsApp NÃO é o paciente — ex.: a esposa passando o nome do marido, ' +
          'a mãe marcando pro filho. Aí o nome vai só pro título; o contato continua com o nome de quem escreve. ' +
          'Omita quando o próprio paciente disse o nome.',
      ),
  });

  /**
   * Depois do título, o mesmo nome no CONTATO — é de lá que sai o "Olá, {{contact.name}}" dos modelos do
   * WhatsApp (ver `lib/nome-no-contato.ts`). Nunca derruba a ferramenta: o título já gravou.
   */
  const nomeTambemNoContato = async (leadId: number, contatoId: number | null, nome: string, deOutraPessoa: boolean) => {
    if (!unit) return;
    if (deOutraPessoa) {
      await recorder.step({
        kind: 'THINKING',
        title: `Nome de outra pessoa ("${nome}") — só no título; o contato fica com o nome de quem escreve`,
        payload: { leadId, contatoId, nome },
      });
      return;
    }
    try {
      const r = await gravarNomeConfirmadoNoContato({ unit, kommo, contatoId, nome });
      if (r.acao === 'desligado') return;
      if (r.acao === 'gravou') {
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Contato ${r.contatoId}: "${r.de}" → "${r.para}"`,
          payload: { leadId, ...r },
        });
      } else if (r.acao === 'gravaria') {
        await recorder.step({
          kind: 'THINKING',
          title: `[só no papel] contato ${r.contatoId} iria de "${r.de}" para "${r.para}"`,
          payload: { leadId, ...r },
        });
      } else {
        await recorder.step({
          kind: 'THINKING',
          title: r.acao === 'manteve' ? `Contato ${r.contatoId} mantido: ${r.motivo}` : 'Cartão sem contato — nome só no título',
          payload: { leadId, ...r },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await recorder.step({
        kind: 'ERROR',
        title: `Falha ao gravar o nome no contato (título gravou): ${msg}`,
        payload: { leadId, contatoId, nome, error: msg },
      });
    }
  };

  const atualizar_titulo_lead = new DynamicStructuredTool({
    name: 'atualizar_titulo_lead',
    description: desc('atualizar_titulo_lead'),
    schema: atualizarTituloLeadSchema,
    func: async ({ leadId, nome, nomeDeOutraPessoa }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: atualizar título do lead ${leadId} para "${nome}"`,
        payload: { leadId, nome },
      });

      if (!looksLikeName(nome)) {
        await recorder.step({
          kind: 'THINKING',
          title: `"${nome}" não parece um nome válido — não gravei no card`,
          payload: { leadId, rejeitado: nome },
          latencyMs: Math.round(performance.now() - t0),
        });
        return `NÃO gravei: "${nome}" não parece um nome de pessoa. Pergunte o nome ao paciente com clareza (ex.: "Como posso te chamar?") e só chame esta tool quando ele responder o nome de fato.`;
      }

      // Nome de onde? Tatuí 19/11/2026: o paciente disse "Olá" e a IA gravou "Ocupado" no cartão e no contato. Só grava o que
      // o paciente escreveu, o cadastro devolveu ou o perfil do WhatsApp (contato do cartão) já tinha. Ver titulo-ancorado.ts.
      if (evidenciaDoNome && ancoraDoNomeLigada()) {
        const textosDaConversa = evidenciaDoNome.obter();
        let ancora = nomeAncoradoNaConversa(nome, textosDaConversa);
        let contatoLido = '';
        if (!ancora.ancorado) {
          try {
            const lead = await kommo.getLead(leadId);
            const contatos = lead._embedded?.contacts ?? [];
            const contatoId = (contatos.find((c) => c.is_main) ?? contatos[0])?.id ?? null;
            if (contatoId) contatoLido = await kommo.getContactNome(contatoId);
            ancora = nomeAncoradoNaConversa(nome, [...textosDaConversa, contatoLido]);
          } catch (err) {
            // Sem ler o contato não dá para provar de onde veio o nome. Fica sem gravar (Codex, review do PR): nome errado no contato
            // estraga o "Olá, {{contact.name}}" dos modelos de WhatsApp; título atrasado um turno não custa nada.
            logger.warn({ err: String(err), leadId }, 'atualizar_titulo_lead: não consegui ler o contato para conferir o nome');
            await recorder.step({
              kind: 'THINKING',
              title: `"${nome}" não está nas falas do paciente e não consegui ler o contato para conferir — não gravei no card`,
              payload: { leadId, rejeitado: nome, erro: err instanceof Error ? err.message : String(err) },
              latencyMs: Math.round(performance.now() - t0),
            });
            return `NÃO gravei: não consegui conferir o nome "${nome}" agora. Siga a conversa normalmente, sem mencionar isto ao paciente, e chame esta tool de novo no próximo turno.`;
          }
        }
        if (!ancora.ancorado) {
          await recorder.step({
            kind: 'THINKING',
            title: `"${nome}" não aparece em nada que o paciente disse nem no contato do WhatsApp — não gravei no card`,
            payload: { leadId, rejeitado: nome, faltando: ancora.faltando, contato: contatoLido || null },
            latencyMs: Math.round(performance.now() - t0),
          });
          return (
            `RECUSADO: "${nome}" não é um nome que o paciente tenha escrito nesta conversa — não gravei no card. ` +
            `Não invente nome nem use palavra de exemplo do prompt. Se ainda não sabe como ele se chama, pergunte ("Como posso te chamar?") ` +
            `e só chame esta tool depois que ele responder. NÃO mencione isto ao paciente: siga a conversa normalmente.`
          );
        }
      }

      try {
        const { previous, desired, changed, contatoId } = await kommo.updateLeadTitleWithDate(
          leadId,
          nome,
          fusoDaUnidade(unit),
        );
        const latency = Math.round(performance.now() - t0);
        if (!changed) {
          await recorder.step({
            kind: 'KOMMO_ACTION',
            title: `Título já está como "${desired}" — no-op`,
            payload: { leadId, current: previous, desired },
            latencyMs: latency,
          });
          // vale também no no-op do título: o cartão pode estar com o nome certo e o contato não
          await nomeTambemNoContato(leadId, contatoId, nome, nomeDeOutraPessoa === true);
          return `OK — título já está como "${desired}" (sem alteração, ${latency}ms).`;
        }
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Título do lead ${leadId} atualizado: "${previous}" → "${desired}"`,
          payload: { leadId, nome, desired, previous },
          latencyMs: latency,
        });
        await nomeTambemNoContato(leadId, contatoId, nome, nomeDeOutraPessoa === true);
        return `OK — título do lead ${leadId} agora é "${desired}" (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao atualizar título: ${msg}`,
          payload: { leadId, nome, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao atualizar título: ${msg}`;
      }
    },
  });

  const criarTarefaSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    text: z.string().min(3).max(500).describe('Texto da tarefa (o que fazer).'),
    deadlineMinutes: z
      .number()
      .int()
      .positive()
      .max(60 * 24 * 30)
      .describe(
        'Quantos minutos a partir de agora pro deadline. Ex: 60=1h, 1440=1 dia, ' +
          '10080=1 semana. A tarefa aparece pro operador com esse prazo.',
      ),
    responsibleUserId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('ID do usuário Kommo responsável. Se omitido, herda do lead.'),
  });
  const criar_tarefa = new DynamicStructuredTool({
    name: 'criar_tarefa',
    description: desc('criar_tarefa'),
    schema: criarTarefaSchema,
    func: async ({ leadId, text: textoPedido, deadlineMinutes, responsibleUserId }) => {
      const t0 = performance.now();
      const completeAt = Math.floor(Date.now() / 1000) + deadlineMinutes * 60;
      // Nome do contato para o alerta do grupo: primeiro a conversa (sem chamada
      // externa), depois o cartão no Kommo. Sem nome, a tarefa sai como veio.
      let nomeContato: string | null = null;
      try {
        const conv = unit
          ? await prisma.conversation.findFirst({
              where: { unitId: unit.id, leadId: String(leadId) },
              orderBy: { lastMessageAt: 'desc' },
              select: { contactName: true },
            })
          : null;
        nomeContato = conv?.contactName?.trim() || null;
        if (!nomeContato) nomeContato = (await kommo.getLead(leadId))?.name?.trim() || null;
      } catch (err) {
        logger.warn({ err: String(err), leadId }, 'criar_tarefa: sem nome do contato — tarefa sai sem [Contato]');
      }
      const text = comLigarAgora(prefixarContato(textoPedido, nomeContato));
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: criar tarefa pro lead ${leadId} ("${text.slice(0, 50)}")`,
        payload: { leadId, text, deadlineMinutes, responsibleUserId: responsibleUserId ?? null, completeAt },
      });
      try {
        // id explícito = escolha (ação configurada no console): não troca para o usuário da clínica
        const result = await kommo.createTask({ leadId, text, completeAt, responsibleUserId, manterResponsavel: responsibleUserId !== undefined });
        if (ehTarefaDeSinal(text)) avisoUrgenteNoTurno = true;
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Tarefa criada no lead ${leadId} (id ${result?.id ?? '?'})`,
          payload: { leadId, taskId: result?.id ?? null, completeAt, text },
          latencyMs: latency,
        });
        return `OK — tarefa criada no lead ${leadId} pra ${new Date(completeAt * 1000).toLocaleString('pt-BR')} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao criar tarefa: ${msg}`,
          payload: { leadId, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao criar tarefa: ${msg}`;
      }
    },
  });

  const atribuirResponsavelSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    userId: z.number().int().positive().describe('ID do usuário Kommo que vai assumir o lead.'),
  });
  const atribuir_responsavel = new DynamicStructuredTool({
    name: 'atribuir_responsavel',
    description: desc('atribuir_responsavel'),
    schema: atribuirResponsavelSchema,
    func: async ({ leadId, userId }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: atribuir lead ${leadId} ao usuário ${userId}`,
        payload: { leadId, userId },
      });
      try {
        await kommo.setLeadResponsible(leadId, userId);
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Lead ${leadId} agora pertence ao usuário ${userId}`,
          payload: { leadId, userId },
          latencyMs: latency,
        });
        return `OK — lead ${leadId} atribuído ao usuário ${userId} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao atribuir responsável: ${msg}`,
          payload: { leadId, userId, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao atribuir responsável: ${msg}`;
      }
    },
  });

  const removerTagSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    tag: z.string().min(1).max(50).describe('Nome exato da tag a remover.'),
  });
  const remover_tag = new DynamicStructuredTool({
    name: 'remover_tag',
    description: desc('remover_tag'),
    schema: removerTagSchema,
    func: async ({ leadId, tag }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: remover tag "${tag}" do lead ${leadId}`,
        payload: { leadId, tag },
      });
      try {
        await kommo.removeTag(leadId, tag);
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Tag "${tag}" removida do lead ${leadId}`,
          payload: { leadId, tag },
          latencyMs: latency,
        });
        return `OK — tag "${tag}" removida do lead ${leadId} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao remover tag: ${msg}`,
          payload: { leadId, tag, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao remover tag: ${msg}`;
      }
    },
  });

  const definirValorLeadSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    price: z
      .number()
      .nonnegative()
      .max(10_000_000)
      .describe('Valor em reais (number). Ex: 1500 = R$ 1500,00.'),
  });
  const definir_valor_lead = new DynamicStructuredTool({
    name: 'definir_valor_lead',
    description: desc('definir_valor_lead'),
    schema: definirValorLeadSchema,
    func: async ({ leadId, price }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: definir valor R$ ${price} no lead ${leadId}`,
        payload: { leadId, price },
      });
      try {
        await kommo.setLeadPrice(leadId, price);
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Valor do lead ${leadId} agora é R$ ${price}`,
          payload: { leadId, price },
          latencyMs: latency,
        });
        return `OK — valor do lead ${leadId} = R$ ${price} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao definir valor: ${msg}`,
          payload: { leadId, price, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao definir valor: ${msg}`;
      }
    },
  });

  const fecharLeadSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    status: z.enum(['won', 'lost']).describe('"won" = venda realizada, "lost" = venda perdida.'),
    lossReasonId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Opcional. ID do motivo de perda (Kommo /leads/loss_reasons). Só pra lost.'),
  });
  const fechar_lead = new DynamicStructuredTool({
    name: 'fechar_lead',
    description: desc('fechar_lead'),
    schema: fecharLeadSchema,
    func: async ({ leadId, status, lossReasonId }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: fechar lead ${leadId} como ${status.toUpperCase()}`,
        payload: { leadId, status, lossReasonId: lossReasonId ?? null },
      });
      // 16/10: no funil TRATAMENTO, 142/143 são ALTA e TRATAMENTO CANCELADO — não é decisão da Sofia
      const recusa = await recusarSaidaDoTratamento(leadId, { tipo: 'fechar', ganho: status === 'won' });
      if (recusa) return recusa;
      // 26/10 (item 5 da Suzanne): quem tem consulta futura ou pagou não vai a PERDIDO por decisão da IA
      if (status === 'lost') {
        const travada = await recusarPerdaTravada(leadId);
        if (travada) return travada;
      }
      try {
        await kommo.setLeadStatus(leadId, { won: status === 'won', lossReasonId });
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Lead ${leadId} fechado como ${status === 'won' ? 'VENDA REALIZADA' : 'VENDA PERDIDA'}`,
          payload: { leadId, status, lossReasonId },
          latencyMs: latency,
        });
        return `OK — lead ${leadId} fechado como ${status} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao fechar lead: ${msg}`,
          payload: { leadId, status, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao fechar lead: ${msg}`;
      }
    },
  });

  const moverFunilSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    pipelineId: z.number().int().positive().describe('ID do funil destino.'),
    statusId: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Opcional. ID da etapa dentro do novo funil. Sem isso, Kommo usa a primeira etapa.'),
  });
  const mover_funil = new DynamicStructuredTool({
    name: 'mover_funil',
    description: desc('mover_funil'),
    schema: moverFunilSchema,
    func: async ({ leadId, pipelineId, statusId }) => {
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: mover lead ${leadId} pro funil ${pipelineId}${statusId ? ` (etapa ${statusId})` : ''}`,
        payload: { leadId, pipelineId, statusId: statusId ?? null },
      });
      const recusa = await recusarSaidaDoTratamento(leadId, { tipo: 'funil', pipelineId });
      if (recusa) return recusa;
      // 143 é o PERDIDO do COMERCIAL (no TRATAMENTO é CANCELADO, que a trava deixa passar): vale por aqui também
      if (statusId === STATUS_PERDIDO) {
        const travada = await recusarPerdaTravada(leadId, pipelineId);
        if (travada) return travada;
      }
      try {
        await kommo.setLeadPipeline(leadId, pipelineId, statusId);
        const latency = Math.round(performance.now() - t0);
        await recorder.step({
          kind: 'KOMMO_ACTION',
          title: `Lead ${leadId} movido pro funil ${pipelineId}`,
          payload: { leadId, pipelineId, statusId },
          latencyMs: latency,
        });
        return `OK — lead ${leadId} movido pro funil ${pipelineId} (${latency}ms).`;
      } catch (err) {
        const latency = Math.round(performance.now() - t0);
        const msg = err instanceof Error ? err.message : String(err);
        await recorder.step({
          kind: 'ERROR',
          title: `Falha ao mover funil: ${msg}`,
          payload: { leadId, pipelineId, error: msg },
          latencyMs: latency,
        });
        return `ERRO ao mover funil: ${msg}`;
      }
    },
  });

  const resumirLeadParaSdrSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    focusHint: z
      .string()
      .max(400)
      .optional()
      .describe(
        'Opcional. Dica do que destacar no resumo (ex: "foco em queixa clínica e ' +
          'preferência de horário"). Se omitido, gera resumo equilibrado.',
      ),
  });

  const resumir_lead_para_sdr = unit
    ? new DynamicStructuredTool({
        name: 'resumir_lead_para_sdr',
        description: desc('resumir_lead_para_sdr'),
        schema: resumirLeadParaSdrSchema,
        func: async ({ leadId, focusHint }, _runManager, config) => {
          const t0 = performance.now();
          await recorder.step({
            kind: 'TOOL_CALL',
            title: `Decisão: resumir lead ${leadId} pra SDR (nota interna)`,
            payload: { leadId, focusHint: focusHint ?? null },
          });

          try {
            const msgs = await getRecentMessagesByLead(unit.id, String(leadId), 40);
            if (msgs.length === 0) {
              const latency = Math.round(performance.now() - t0);
              await recorder.step({
                kind: 'KOMMO_ACTION',
                title: `Sem histórico de conversa pra lead ${leadId} — nota não criada`,
                payload: { leadId },
                latencyMs: latency,
              });
              return `Sem histórico de mensagens pra resumir (lead ${leadId}).`;
            }

            const transcript = msgs
              .map((m) => `${m.role === 'user' ? 'PACIENTE' : 'IA'}: ${m.content}`)
              .join('\n');
            const sys = new SystemMessage(
              [
                'Você é um assistente que escreve resumos rápidos pra um SDR ' +
                  'humano. O SDR vai abrir o lead no CRM e ler ESSE resumo ' +
                  'pra entender o contexto em até 10 segundos.',
                '',
                'FORMATO OBRIGATÓRIO — copie a estrutura abaixo EXATAMENTE, ' +
                  'incluindo as quebras de linha e os cabeçalhos em maiúsculas. ' +
                  'NÃO use markdown (sem **negrito**, sem # cabeçalho, sem ` ` ' +
                  'código). É texto puro porque o CRM não renderiza markdown.',
                '',
                'PACIENTE',
                '<nome + 1 detalhe relevante; se não souber o nome, escreva apenas o detalhe>',
                '',
                'DEMANDA',
                '<o que o paciente quer, em 1-2 frases curtas>',
                '',
                'SINAIS DE INTERESSE',
                '<urgência, prazo, orçamento mencionado, indicação, expectativa — em 1-3 frases. Se nada relevante, escreva "Nenhum sinal forte coletado.">',
                '',
                'PRÓXIMO PASSO',
                '<ação concreta pro SDR fazer agora, em 1 frase>',
                '',
                'REGRAS:',
                '- Texto entre <…> é placeholder. Substitua pelo conteúdo real, NÃO mantenha os colchetes.',
                '- Cada seção tem o cabeçalho em MAIÚSCULAS, seguido pelo conteúdo na linha de baixo, e UMA linha em branco antes da próxima seção.',
                '- Máximo 2-3 frases por seção. Tom direto e profissional, sem floreio.',
                '- Não cumprimente o SDR, não use "Olá" nem assinaturas.',
                '- Sem emojis, sem bullet points (• - *), sem números (1. 2.).',
                '- NÃO invente informação que não está na conversa. Se faltou informação, omita.',
                focusHint ? `- Foco extra desta vez: ${focusHint}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
            );
            const human = new HumanMessage(
              `Conversa entre PACIENTE e IA (mais antiga em cima):\n\n${transcript}`,
            );

            const model = createChatOpenAI(unit, {
              model: unit.openaiModel ?? undefined,
              temperature: 0.3,
              maxTokens: 600,
            });
            const t1 = performance.now();
            const response = (await invokeChatModel({
              model: model as unknown as Parameters<typeof invokeChatModel>[0]['model'],
              messages: [sys, human],
              unitId: unit.id,
              traceId: recorder.traceId,
              modelName: unit.openaiModel ?? 'gpt-4o-mini',
              // o prazo de quem chamou cancela a chamada ao modelo, não só a gravação da nota. Hoje só a taxa de reserva passa o
              // sinal (taxa-de-reserva-saida.ts); o passe-por-sinal chama a ferramenta sem sinal e o resumo segue sem prazo.
              signal: config?.signal,
            })) as { content: unknown };
            const llmMs = Math.round(performance.now() - t1);
            const summary =
              typeof response.content === 'string'
                ? response.content
                : JSON.stringify(response.content);

            // Quem chamou desistiu (prazo estourado, `signal` abortado): nada é gravado, para o "o resumo não saiu" dele ser verdade.
            if (config?.signal?.aborted) return `ERRO: resumo cancelado (prazo) antes de gravar a nota do lead ${leadId}.`;
            const note = await kommo.addLeadNote(leadId, `📋 Resumo da IA (auto):\n\n${summary}`);

            const latency = Math.round(performance.now() - t0);
            await recorder.step({
              kind: 'KOMMO_ACTION',
              title: `Nota interna criada no lead ${leadId} (resumo pra SDR)`,
              payload: {
                leadId,
                summaryPreview: summary.slice(0, 200),
                noteId: note?.id ?? null,
                msgCount: msgs.length,
                llmMs,
              },
              latencyMs: latency,
            });

            let fieldNote = '';
            if (unit.summaryCustomFieldId) {
              const fieldId = unit.summaryCustomFieldId;
              const fieldLabel = unit.summaryCustomFieldName ?? `field ${fieldId}`;
              try {
                const writeStart = performance.now();
                await kommo.setLeadCustomFieldValue(leadId, fieldId, 'textarea', summary);
                const writeMs = Math.round(performance.now() - writeStart);
                await recorder.step({
                  kind: 'KOMMO_ACTION',
                  title: `📤 PATCH "${fieldLabel}" — ${summary.length} chars (custom field do resumo)`,
                  payload: {
                    leadId,
                    fieldId,
                    fieldName: unit.summaryCustomFieldName,
                    sentLen: summary.length,
                  },
                  latencyMs: writeMs,
                });

                const readStart = performance.now();
                try {
                  const lead = await kommo.getLead(leadId);
                  const stored = lead.custom_fields_values?.find(
                    (f) => f.field_id === fieldId,
                  );
                  const storedRaw = stored?.values?.[0]?.value;
                  const storedValue =
                    typeof storedRaw === 'string' ? storedRaw : storedRaw == null ? '' : String(storedRaw);
                  const readMs = Math.round(performance.now() - readStart);
                  const sentPrefix = summary.slice(0, 80);
                  const storedPrefix = storedValue.slice(0, 80);
                  const persisted = storedValue.length > 0;
                  const looksSame = storedPrefix.replace(/[^\w\s]/g, '') ===
                    sentPrefix.replace(/[^\w\s]/g, '');
                  if (persisted && (looksSame || storedValue.length >= summary.length * 0.5)) {
                    await recorder.step({
                      kind: 'KOMMO_ACTION',
                      title: `🟢 Readback "${fieldLabel}": Kommo armazenou (${storedValue.length} chars)`,
                      payload: {
                        leadId,
                        fieldId,
                        match: true,
                        storedLen: storedValue.length,
                        sentLen: summary.length,
                        storedPreview: storedValue.slice(0, 200),
                      },
                      latencyMs: readMs,
                    });
                    fieldNote = ` + campo "${fieldLabel}"`;
                  } else {
                    await recorder.step({
                      kind: 'ERROR',
                      title: `🔴 Readback "${fieldLabel}": Kommo NÃO persistiu o resumo (silent rejection)`,
                      payload: {
                        leadId,
                        fieldId,
                        match: false,
                        sentLen: summary.length,
                        storedLen: storedValue.length,
                        storedPreview: storedValue.slice(0, 200),
                        sentPreview: summary.slice(0, 200),
                        diagnostico:
                          'PATCH retornou 200 mas o Kommo descartou. Verifique se o field é text/textarea e se o token tem permissão. Pode ser limite de tamanho do tipo text (single line).',
                      },
                      latencyMs: readMs,
                    });
                    fieldNote =
                      ' (atenção: Kommo aceitou 200 mas campo NÃO foi populado — readback detectou)';
                  }
                } catch (readErr) {
                  const errMsg = readErr instanceof Error ? readErr.message : String(readErr);
                  await recorder.step({
                    kind: 'ERROR',
                    title: `⚠️ Readback falhou (PATCH foi enviado): ${errMsg}`,
                    payload: { leadId, fieldId, error: errMsg },
                  });
                  fieldNote = ` + campo "${fieldLabel}" (readback falhou — verificar manualmente)`;
                }
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                await recorder.step({
                  kind: 'ERROR',
                  title: `Falha ao gravar resumo no campo custom (nota foi criada): ${errMsg}`,
                  payload: { leadId, fieldId, error: errMsg },
                });
                fieldNote = ' (atenção: campo custom NÃO atualizou — nota foi postada)';
              }
            }

            return `OK — resumo postado como nota interna no lead ${leadId}${fieldNote} (${msgs.length} msgs analisadas, ${llmMs}ms LLM, ${latency}ms total).`;
          } catch (err) {
            const latency = Math.round(performance.now() - t0);
            const msg = err instanceof Error ? err.message : String(err);
            await recorder.step({
              kind: 'ERROR',
              title: `Falha ao gerar resumo pra SDR: ${msg}`,
              payload: { leadId, error: msg },
              latencyMs: latency,
            });
            return `ERRO ao resumir lead: ${msg}`;
          }
        },
      })
    : null;

  // Captura unificada (env por unidade): uma `registrar_campo` no lugar de uma tool por regra — o prefixo cacheado
  // perde ~11 mil tokens de schema e o modelo continua sabendo quando gravar cada campo (descrição da tool).
  // "⬢ Tipo de lead": com a chave `tipo-lead-chegada` LIGADA o robô é o único escritor — a Sofia nem recebe a ferramenta (e
  // `gravarCampoDaRegra` recusa mesmo assim). Em "só no papel" ela segue como hoje.
  const regrasDaSofia = leadFieldRules.filter((r) => !sofiaNaoGravaTipoDeLead(unit?.slug, r.kommoFieldName));
  const dynamicTools = capturaUnificada(unit?.slug) && regrasDaSofia.length > 0
    ? [buildRegistrarCampoTool({ rules: regrasDaSofia, kommo, recorder, tz: fusoDaUnidade(unit), unit })]
    : regrasDaSofia.map((rule) =>
    buildLeadFieldRuleTool({ rule, kommo, recorder, tz: fusoDaUnidade(unit), unit }),
  );

  // `fornecedor` e `equipe` só existem onde a chave `nao-paciente-tipos` está ligada (3 pilotas + Parauapebas); nas outras unidades o esquema e a
  // descrição são exatamente os de antes (só `curriculo`) e o modelo nem sabe dos outros dois.
  const tiposNaoPaciente = tiposDaUnidade(unit?.slug);
  const comTiposNovos = tiposNaoPaciente.length > 1;
  const marcarNaoPacienteSchema = z.object({
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
    tipo: z
      .enum(tiposNaoPaciente as unknown as [string, ...string[]])
      .describe(
        comTiposNovos
          ? '"curriculo" = candidato a vaga (perguntou de emprego ou mandou currículo/vídeo de apresentação). "fornecedor" = vendedor, representante, agência, banco ou propaganda oferecendo produto/serviço À clínica. "equipe" = funcionário ou prestador da própria clínica/rede escrevendo no número dela.'
          : '"curriculo" = candidato a vaga: perguntou de emprego ou mandou currículo/vídeo de apresentação.',
      ),
  });
  const marcar_nao_paciente = new DynamicStructuredTool({
    name: 'marcar_nao_paciente',
    // a config da unidade costuma trazer a descrição PADRÃO copiada (config.ts): só uma descrição editada à mão vence a dos tipos novos
    description: comTiposNovos && (!descriptionOverrides.marcar_nao_paciente || descriptionOverrides.marcar_nao_paciente === DEFAULT_TOOL_DESCRIPTIONS.marcar_nao_paciente) ? DESCRICAO_NAO_PACIENTE_COM_TIPOS : desc('marcar_nao_paciente'),
    schema: marcarNaoPacienteSchema,
    func: async ({ leadId, tipo: tipoPedido }) => {
      const tipo = tipoPedido as TipoNaoPaciente;
      const t0 = performance.now();
      await recorder.step({
        kind: 'TOOL_CALL',
        title: `Decisão: lead ${leadId} não é paciente (${tipoPedido})`,
        payload: { leadId, tipo: tipoPedido },
      });
      if (!unit) return 'ERRO: unidade ausente — nada foi marcado.';
      if (tipo !== 'curriculo' && !tiposNaoPacienteLigado(unit.slug)) return `RECUSADO: o tipo «${tipo}» não vale nesta unidade — nada foi marcado. Siga o atendimento normal.`;
      const r = await marcarNaoPaciente({ unit, kommo, leadId, tipo, pausedFieldId });
      // lembrado por turno: se o grafo lançar erro depois, o catch do Salesbot não manda a frase de desculpa a equipe/fornecedor (lib/nao-paciente-do-turno.ts)
      if (r.desfecho === 'feito' || r.desfecho === 'ja_estava' || r.desfecho === 'parcial') lembrarNaoPacienteDoTurno(recorder.traceId, tipo);
      await recorder.step({
        kind: r.desfecho === 'recusado' ? 'TOOL_RESULT' : r.desfecho === 'parcial' || r.desfecho === 'erro' ? 'ERROR' : 'KOMMO_ACTION',
        title:
          r.desfecho === 'recusado'
            ? `Não marcado como ${PERFIL_DO_TIPO[tipo].rotulo.toLowerCase()} (${tipo}): ${r.recusa}`
            : r.desfecho === 'erro'
              ? `${PERFIL_DO_TIPO[tipo].rotulo} (${tipo}) NÃO marcado: não consegui ler o cartão no Kommo (${r.falhas.join('; ')})`
              : `${PERFIL_DO_TIPO[tipo].rotulo} (${tipo}) ${r.desfecho === 'ja_estava' ? 'já estava marcado' : r.desfecho === 'feito' ? 'marcado' : 'marcado em parte'}: ` +
              `etiqueta ${r.etiquetas ? 'sim' : 'NÃO'}, motivo ${r.motivo}, PERDIDO ${r.movido ? 'sim' : 'não'}, IA ${r.pausada ? 'pausada' : 'NÃO pausada'}` +
              (r.falhas.length ? ` — falhas: ${r.falhas.join('; ')}` : ''),
        payload: { leadId, tipo, ...r },
        latencyMs: Math.round(performance.now() - t0),
      });
      return textoParaOModelo(r);
    },
  });

  const nativeTools: DynamicStructuredTool[] = [
    aplicar_tag,
    mover_etapa,
    pausar_ia,
    atualizar_titulo_lead,
    criar_tarefa,
    atribuir_responsavel,
    remover_tag,
    definir_valor_lead,
    fechar_lead,
    mover_funil,
    marcar_nao_paciente,
  ];
  if (resumir_lead_para_sdr) nativeTools.push(resumir_lead_para_sdr);

  const agendaTools = unit ? buildAgendaTools({ unit, recorder, kommo, estado: agenda, semSondagem: seco, semGravar: seco }) : [];

  // Fecha a ponte: agora `pausar_ia` consegue consultar a agenda por conta própria.
  const consultarHorarios = agendaTools.find((t) => t.name === 'consultar_horarios');
  if (consultarHorarios) {
    agenda.consultar = async (data: string) => String(await consultarHorarios.invoke({ data }));
  }

  return [...nativeTools, ...agendaTools, ...dynamicTools];
}

export function leadFieldRuleSchema(rule: LeadFieldRule) {
  const fieldType = rule.kommoFieldType as KommoFieldType;
  const enums = (rule.kommoFieldEnums as Array<{ id: number; value: string }> | null) ?? [];
  const enumValues = enums.map((e) => e.value);

  const baseSchema: Record<string, z.ZodTypeAny> = {
    leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
  };

  if (fieldType === 'numeric' || fieldType === 'monetary') {
    baseSchema.value = z
      .number()
      .describe(
        rule.valueHint ??
          (fieldType === 'monetary'
            ? `Valor em reais pra "${rule.kommoFieldName}" — só o número, sem "R$" e sem separador de milhar (ex: 200 ou 200.50).`
            : `Valor numérico pra "${rule.kommoFieldName}".`),
      );
  } else if (fieldType === 'date' || fieldType === 'birthday') {
    baseSchema.value = z
      .string()
      .describe(
        rule.valueHint ??
          'Data em ISO 8601 (YYYY-MM-DD). Converta o que o paciente disser pra esse formato.',
      );
  } else if (fieldType === 'multiselect') {
    const arr = enumValues.length > 0 ? z.array(z.enum(enumValues as [string, ...string[]])) : z.array(z.string());
    baseSchema.values = arr.describe(
      rule.valueHint ??
        (enumValues.length > 0
          ? `Uma ou mais opções dentre: ${enumValues.join(', ')}`
          : `Opções pra "${rule.kommoFieldName}".`),
    );
  } else if ((fieldType === 'select' || fieldType === 'radiobutton') && enumValues.length > 0) {
    baseSchema.value = z
      .enum(enumValues as [string, ...string[]])
      .describe(
        rule.valueHint ?? `Escolha UMA das opções: ${enumValues.join(', ')}`,
      );
  } else {
    baseSchema.value = z
      .string()
      .min(1)
      .max(2000)
      .describe(rule.valueHint ?? `Valor pra "${rule.kommoFieldName}".`);
  }

  return z.object(baseSchema);
}

export function leadFieldRuleDescription(rule: LeadFieldRule): string {
  const examplesBlock =
    rule.examples.length > 0
      ? ` Exemplos de quando chamar: ${rule.examples.slice(0, 5).map((e) => `"${e}"`).join('; ')}.`
      : '';

  const titleHint = rule.updatesLeadTitle
    ? ' TAMBÉM atualiza o título do card no Kommo com este valor (formato "<Valor> DD/MM/YYYY").'
    : '';
  return `${rule.instruction.trim()} Salva em "${rule.kommoFieldName}".${titleHint}${examplesBlock}`;
}

// Mora em carimbos-do-agendamento: `agendar_consulta` também precisa achar o campo de qualificação.
export { ehRegraDeQualificacao };

/** Grava o valor no campo da regra (e no título, se a regra manda). Usado pela tool por regra e pela `registrar_campo`. */
export async function gravarCampoDaRegra({
  rule,
  kommo,
  recorder,
  tz,
  leadId,
  value,
  unit,
}: {
  rule: LeadFieldRule;
  kommo: KommoClient;
  recorder: TraceRecorder;
  tz: string;
  leadId: number;
  value: string | number | string[];
  unit?: Unit;
}): Promise<string> {
  const fieldType = rule.kommoFieldType as KommoFieldType;
  const enums = (rule.kommoFieldEnums as Array<{ id: number; value: string }> | null) ?? [];
  const t0 = performance.now();

  // O robô da chegada (`tipo-lead-chegada`, ligado) é o único escritor do ⬢ Tipo de lead: a captura grava SEM LER e sobrescreveria
  // o que ele (ou a SDR) pôs. Nada é gravado; a resposta diz à IA para seguir sem o campo.
  if (sofiaNaoGravaTipoDeLead(unit?.slug, rule.kommoFieldName)) {
    await recorder.step({
      kind: 'TOOL_CALL',
      title: `${rule.toolName} ignorado — "${rule.kommoFieldName}" é preenchido pelo sistema quando o lead chega`,
      payload: { leadId, campo: rule.kommoFieldName, value },
    });
    return `OK — "${rule.kommoFieldName}" é preenchido pelo sistema; não grave este campo.`;
  }

  // "Feito por = IA" diz que a IA marcou ("Situação = Agendado" é o estado da consulta e não é travado). Quem carimba isso é
  // `agendar_consulta`, quando dá certo; a gravação avulsa só vale se a marcação da IA deu certo neste turno (Timbó, 29/10/2026: gravou em paralelo, antes do
  // resultado, e a marcação tinha sido da recepção).
  if (ehCarimboDeMarcacaoDaIa(rule.kommoFieldName, value) && !(await aguardarMarcacaoDaIa(recorder.traceId))) {
    await recorder.step({
      kind: 'ERROR',
      title: `${rule.toolName} recusado — "${rule.kommoFieldName}" = ${String(value)} sem marcação da IA neste turno`,
      payload: { leadId, campo: rule.kommoFieldName, value },
    });
    return (
      `RECUSADO: "${rule.kommoFieldName}" = "${String(value)}" diz que VOCÊ marcou a consulta, e nenhuma marcação sua deu certo neste turno. ` +
      'NÃO grave isso. Se você chamou agendar_consulta e ele deu certo, ele mesmo já grava este campo; se recusou ou falhou, ' +
      'a consulta não foi marcada por você (ou foi a equipe) — não registre nada aqui.'
    );
  }

  await recorder.step({
    kind: 'TOOL_CALL',
    title: `Decisão: ${rule.toolName}(leadId=${leadId}) → "${rule.kommoFieldName}"`,
    payload: { leadId, fieldId: rule.kommoFieldId, fieldName: rule.kommoFieldName, fieldType, value },
  });

  try {
    await kommo.setLeadCustomFieldValue(
      leadId,
      rule.kommoFieldId,
      fieldType,
      value as string | number | string[],
      enums,
    );
    const latency = Math.round(performance.now() - t0);
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: `"${rule.kommoFieldName}" gravado no lead ${leadId}`,
      payload: { leadId, fieldId: rule.kommoFieldId, fieldType, value },
      latencyMs: latency,
    });

    // Bloco DIGITAL: a hora em que a IA qualificou. Fora do caminho da resposta.
    if (unit && ehRegraDeQualificacao(rule.kommoFieldName)) {
      void gravarCampoDigital(unit, kommo, leadId, CAMPOS_DIGITAL.DATA_QUALIFICACAO, 'date', new Date().toISOString()).catch((err) =>
        logger.warn({ err: String(err), leadId }, 'captura: falha ao carimbar data da qualificação'),
      );
    }

    // Região da dor (pedido da chefe da DH, 18/09/2026): etiqueta lombar/cervical pra disparo; e,
    // quando a IA grava a Queixa sem ter gravado a região, deduz pela palavra-chave.
    if (ehCampoRegiao(rule.kommoFieldName)) {
      void espelharEtiquetaRegiao(kommo, leadId, value).catch((err) =>
        logger.warn({ err: String(err), leadId }, 'captura: falha ao espelhar etiqueta da região'),
      );
    } else if (unit && ehCampoQueixa(rule.kommoFieldName) && typeof value === 'string') {
      void deduzirRegiaoDaQueixa(unit, kommo, leadId, value).catch((err) =>
        logger.warn({ err: String(err), leadId }, 'captura: falha ao deduzir região da queixa'),
      );
    }

    let titleNote = '';
    if (rule.updatesLeadTitle && typeof value === 'string' && value.trim()) {
      try {
    const { previous, desired, changed } = await kommo.updateLeadTitleWithDate(
      leadId,
      value.trim(),
      tz,
    );
    await recorder.step({
      kind: 'KOMMO_ACTION',
      title: changed
        ? `Título atualizado: "${previous}" → "${desired}"`
        : `Título já estava como "${desired}" — no-op`,
      payload: { leadId, previous, desired, changed, via: rule.toolName },
    });
    titleNote = changed
      ? ` + título do card atualizado pra "${desired}"`
      : ` (título já estava em "${desired}")`;
      } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recorder.step({
      kind: 'ERROR',
      title: `Falha ao atualizar título (campo principal gravou ok): ${msg}`,
      payload: { leadId, via: rule.toolName, error: msg },
    });
    titleNote = ' (atenção: título do card NÃO atualizou — campo gravou)';
      }
    }

    return `OK — "${rule.kommoFieldName}" gravado (${latency}ms)${titleNote}.`;
  } catch (err) {
    const latency = Math.round(performance.now() - t0);
    const msg = err instanceof Error ? err.message : String(err);
    await recorder.step({
      kind: 'ERROR',
      title: `Falha em ${rule.toolName}: ${msg}`,
      payload: { leadId, fieldId: rule.kommoFieldId, fieldType, value, error: msg },
      latencyMs: latency,
    });
    return `ERRO ao gravar "${rule.kommoFieldName}": ${msg}`;
  }

}

function buildLeadFieldRuleTool({
  rule,
  kommo,
  recorder,
  tz,
  unit,
}: {
  rule: LeadFieldRule;
  kommo: KommoClient;
  recorder: TraceRecorder;
  tz: string;
  unit?: Unit;
}) {
  const fieldType = rule.kommoFieldType as KommoFieldType;
  return new DynamicStructuredTool({
    name: rule.toolName,
    description: leadFieldRuleDescription(rule),
    schema: leadFieldRuleSchema(rule),
    func: async (args: Record<string, unknown>) => {
      const leadId = Number(args.leadId);
      const value = (fieldType === 'multiselect' ? args.values : args.value) as string | number | string[];
      return gravarCampoDaRegra({ rule, kommo, recorder, tz, leadId, value, unit });
    },
  });
}

/**
 * Captura unificada: uma ferramenta pra todos os campos da unidade. O modelo escolhe `campo` (o nome que a regra
 * já tinha) e manda `valor` como texto; a coerção pro tipo do Kommo e a validação das opções ficam aqui, e um
 * valor inválido volta pro modelo com a lista certa em vez de gravar lixo.
 */
function buildRegistrarCampoTool({
  rules,
  kommo,
  recorder,
  tz,
  unit,
}: {
  rules: LeadFieldRule[];
  kommo: KommoClient;
  recorder: TraceRecorder;
  tz: string;
  unit?: Unit;
}) {
  const nomes = rules.map((r) => r.toolName) as [string, ...string[]];
  const porNome = new Map(rules.map((r) => [r.toolName, r]));
  return new DynamicStructuredTool({
    name: 'registrar_campo',
    description: descricaoRegistrarCampo(rules),
    schema: z.object({
      leadId: z.number().int().positive().describe('ID numérico do lead no Kommo.'),
      campo: z.enum(nomes).describe('Qual informação gravar (um dos campos listados na descrição).'),
      valor: z.string().min(1).max(2000).describe('O valor, como texto, no formato indicado pro campo (opções, número, data AAAA-MM-DD; várias opções separadas por ";").'),
    }),
    func: async (args: Record<string, unknown>) => {
      const rule = porNome.get(String(args.campo));
      if (!rule) return `ERRO: campo "${String(args.campo)}" não existe. Campos válidos: ${nomes.join(', ')}.`;
      const coercao = coergirValor(rule, args.valor);
      if (!coercao.ok) {
        await recorder.step({ kind: 'ERROR', title: `registrar_campo(${rule.toolName}) recusado: ${coercao.erro}`, payload: { campo: rule.toolName, valor: args.valor } });
        return `ERRO: ${coercao.erro}. Chame de novo com um valor válido.`;
      }
      return gravarCampoDaRegra({ rule, kommo, recorder, tz, leadId: Number(args.leadId), value: coercao.valor, unit });
    },
  });
}

export type AgentTools = ReturnType<typeof buildTools>;
