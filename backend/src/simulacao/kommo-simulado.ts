/**
 * O «Kommo» da simulação: um cartão de paciente novo na memória, mais as LEITURAS de metadados da conta (campos, funis, usuários) feitas no
 * Kommo de verdade. Toda ESCRITA é anotada no livro de efeitos e devolve um resultado inofensivo — nunca chega ao Kommo de ninguém.
 *
 * Por que os metadados vêm do Kommo real e não de uma lista vazia: `esquemaDaUnidade` guarda campos e funis num cache do PROCESSO, por unidade, por
 * 30 minutos. Um Kommo de mentira com lista vazia, ali, quebraria a etiqueta, o carimbo e a etapa de pacientes REAIS da mesma unidade. O que o
 * simulador escreve em qualquer cache compartilhado tem de ser verdade.
 *
 * Falha fechada: o método que não está numa das duas listas abaixo conta como escrita. Um método novo no `KommoClient` nasce, aqui, bloqueado — e a
 * guarda de rede (guarda-de-rede.ts) ainda recusa o PATCH/POST se um dia alguém o classificar como leitura por engano.
 */
import type { KommoClient } from '../services/kommo.service.js';
import { registrarEfeitoBloqueado, type ContextoDaSimulacao } from './contexto.js';

/** Id do contato do cartão de teste. Fora do alcance de qualquer id do Kommo. */
const ID_DO_CONTATO = 2_100_000_001;

/** Leituras de METADADOS da conta (iguais para todo paciente): vão ao Kommo de verdade. */
const LEITURAS_DA_CONTA = new Set([
  'listLeadCustomFields',
  'listLeadCustomFieldsTyped',
  'listPipelines',
  'listUsers',
  'usuariosDaClinica',
  'listLossReasons',
  'buscarEtiquetas',
  'listarTiposDeTarefa',
  'listChatTemplates',
  // etiquetas, campos e robôs da CONTA: alimentam caches do processo (etiqueta de não-contatar, campos da ponte) — vazios, envenenariam o atendimento
  'listLeadTags',
  'listarCamposDoCartao',
  'listSalesbots',
]);

/** Leituras DO CARTÃO (ou do contato) de teste: nunca saem; devolvem um cartão novo e vazio. */
const LEITURAS_DE_LISTA = /^(list|listar|buscar|eventos|leadsDo|telefones|mudancas|tags|cartoes|contatos|atividade)/i;
const LEITURAS_DE_VALOR = /^(get|ler|ultima|is|campoMudou|contatoComCartoes|autorDa|leadMudou|contatoEscreveu)/i;

function cartao(c: ContextoDaSimulacao['cartao']) {
  return {
    id: c.leadId,
    name: c.nome,
    price: 0,
    status_id: 0,
    pipeline_id: 0,
    responsible_user_id: 0,
    custom_fields_values: [] as unknown[],
    _embedded: { tags: [] as unknown[], contacts: [{ id: ID_DO_CONTATO, is_main: true }] },
  };
}

export function criarKommoSimulado(real: KommoClient, c: ContextoDaSimulacao['cartao']): KommoClient {
  const sinteticos: Record<string, (...a: unknown[]) => Promise<unknown>> = {
    getLead: async () => cartao(c),
    tagsDoLead: async () => [],
    getContactPhone: async () => null,
    getContactNome: async () => null,
    getFirstContactId: async () => ID_DO_CONTATO,
  };
  return new Proxy(sinteticos, {
    get(alvo, nome) {
      if (typeof nome !== 'string') return undefined;
      // `then` nunca pode existir: o Proxy seria tratado como promessa por qualquer `await`
      if (nome === 'then') return undefined;
      if (nome in alvo) return alvo[nome];
      // só o que é MÉTODO do cliente vira função (e, se for escrita, barrada): `toJSON`, `constructor`, `inspect`… não são chamadas ao Kommo
      if (nome in Object.prototype || typeof (real as unknown as Record<string, unknown>)[nome] !== 'function') return undefined;
      if (LEITURAS_DA_CONTA.has(nome)) {
        const f = (real as unknown as Record<string, unknown>)[nome];
        return typeof f === 'function' ? (f as (...a: unknown[]) => unknown).bind(real) : undefined;
      }
      if (LEITURAS_DE_LISTA.test(nome)) return async () => [];
      if (LEITURAS_DE_VALOR.test(nome)) return async () => null;
      // tudo o mais é escrita: anota, não envia
      return async (...args: unknown[]) => {
        registrarEfeitoBloqueado('kommo', nome);
        return { id: c.leadId, via: 'simulacao', detail: { metodo: nome, args: args.length } };
      };
    },
  }) as unknown as KommoClient;
}
