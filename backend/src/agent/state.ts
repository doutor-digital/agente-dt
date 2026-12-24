import { Annotation, messagesStateReducer } from '@langchain/langgraph';
import type { BaseMessage } from '@langchain/core/messages';
import { mesclarFatos, type FatosDoTurno } from './fatos-do-turno.js';
import { mesclarConsultaDeHorarios, type ConsultaDeHorarios } from './consulta-de-horarios.js';

export const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
    default: () => [],
  }),

  leadId: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  leadSnapshot: Annotation<Record<string, unknown> | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  decision: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  traceId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),

  // ── PR 2 (arq-langgraph): campos OPCIONAIS — thread gravado antes deles segue igual (default aplicado na leitura) ──
  /** O que as ferramentas provaram NESTE turno (fatos-do-turno.ts). Vale só para o `traceId` em que foi escrito. */
  fatosDoTurno: Annotation<FatosDoTurno | null>({
    reducer: (prev, next) => mesclarFatos(prev, next),
    default: () => null,
  }),

  /** Marca o thread que já passou pelo fluxo novo (ferramentas com `Command`, nó `validar`). 0/ausente = thread antigo. */
  flowVersion: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),

  // ── PR 4 (arq-langgraph): campos OPCIONAIS — thread antigo segue igual (default aplicado na leitura) ──
  /** A etapa da conversa (etapa-da-conversa.ts), calculada pelo nó `situar` com a chave `etapa-no-estado` ligada. null = nunca situado. */
  etapa: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  /** Desde quando a conversa está nessa etapa (ISO): só muda quando a etapa muda. */
  etapaDesde: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),

  /**
   * A CLÍNICA já falou com o paciente antes da 1ª resposta da Sofia (equipe, salesbot de boas-vindas, aviso de fora do horário…): quem monta o turno lê a rota oficial do Kommo e passa aqui
   * (`clinicaJaFalouNaConversa`). Só a regra da saudação lê: com isto verdadeiro a 1ª resposta NÃO ganha «Bom dia/Boa tarde/Boa noite» (a clínica já cumprimentou). Opcional: thread antigo e quem não passa = falso.
   */
  clinicaJaFalou: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),

  /** Quando `consultar_horarios` foi consultada pela última vez e o que devolveu: é daqui que se sabe que a lista envelheceu. */
  consultaDeHorarios: Annotation<ConsultaDeHorarios | null>({
    // as listas do MESMO turno (e as de turnos anteriores ainda válidas) se somam: o paciente escolhe de qualquer uma que viu
    reducer: (prev, next) => mesclarConsultaDeHorarios(prev, next),
    default: () => null,
  }),
});

export type AgentStateType = typeof AgentState.State;
