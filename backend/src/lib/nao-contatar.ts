/**
 * A LISTA ÚNICA de «não mande mensagem automática para este paciente» (28/12/2026). Antes eram três listas diferentes no Kommo e outra no CRM, e a
 * «Fluxo · Não perturbar» (que a Sofia aplica) não estava em nenhuma. Quem decide envio pergunta AQUI; não crie outra lista.
 *
 * Puro e sem imports: o Kommo (etiqueta do cartão) e o CRM (etiqueta da conversa ou do contato) usam o mesmo módulo.
 */

/** Como as contas do Kommo escrevem. */
export const ETIQUETAS_DE_NAO_CONTATAR: readonly string[] = ['NO_FOLLOW_UP', 'NAO_PERTURBAR', 'BLOQUEADO_WHATSAPP', 'Fluxo · Opt-out WhatsApp', 'Fluxo · Não perturbar'];

/** A etiqueta do CRM para «não chamar de novo» (o NO_FOLLOW_UP de lá). */
export const ETIQUETA_CRM_SEM_FOLLOW_UP = 'sem-follow-up';

/** Sem acento, caixa nem pontuação: «Fluxo · Nao perturbar» = «fluxo-nao-perturbar»; «NAO_PERTURBAR» = «nao-perturbar» (a do CRM). */
export const chaveDeEtiqueta = (nome: string | null | undefined): string =>
  (nome ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Só dizem «sem follow-up»: não são pedido do paciente para parar de receber (o robô as põe em perdido velho e currículo). */
const SO_FOLLOW_UP: ReadonlySet<string> = new Set(['NO_FOLLOW_UP', ETIQUETA_CRM_SEM_FOLLOW_UP].map(chaveDeEtiqueta));
const CHAVES: ReadonlySet<string> = new Set([...ETIQUETAS_DE_NAO_CONTATAR, ETIQUETA_CRM_SEM_FOLLOW_UP].map(chaveDeEtiqueta));

/** Follow-up, reativação, régua, disparo, resgate, rotina: qualquer etiqueta da lista tira o paciente. */
export const temNaoContatar = (etiquetas: ReadonlyArray<string | null | undefined>): boolean => etiquetas.some((e) => CHAVES.has(chaveDeEtiqueta(e)));

/**
 * O pedido explícito (não perturbar, opt-out, bloqueio): tira TAMBÉM o lembrete e as demais mensagens de serviço. NO_FOLLOW_UP / sem-follow-up ficam de
 * fora daqui para quem marcou consulta depois de um «perdido» continuar recebendo data, horário e endereço.
 */
export const pediuParaNaoReceber = (etiquetas: ReadonlyArray<string | null | undefined>): boolean =>
  etiquetas.some((e) => CHAVES.has(chaveDeEtiqueta(e)) && !SO_FOLLOW_UP.has(chaveDeEtiqueta(e)));
