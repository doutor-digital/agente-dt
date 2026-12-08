/**
 * Os TIPOS de «não é paciente» e a chave que liga os dois novos (08/12/2026, plano aprovado pelo João).
 *
 *  - `curriculo`: candidato a vaga. Global desde 04/11/2026, sem chave. A Sofia agradece em 1 frase e para.
 *  - `fornecedor`: vendedor, representante, agência, banco, propaganda. A Sofia responde UMA vez, com a frase fixa abaixo (aprovada pelo
 *    João; o CÓDIGO a põe, o modelo não a reescreve) e para.
 *  - `equipe`: funcionário ou prestador da clínica/rede. A Sofia não responde nada: só marca e cala.
 *
 * Os dois últimos ficam atrás da chave por unidade `nao-paciente-tipos` E de uma lista FECHADA no código (as 3 pilotas + Parauapebas, a
 * unidade do CRM novo): Caxias e Petrópolis nunca entram, nem com «*» no `.env` nem com linha gravada na tela. Fora disso a ferramenta só
 * conhece `curriculo` — o prompt, o esquema da ferramenta e a descrição ficam byte a byte como antes.
 *
 * Arquivo sem banco nem rede (só o cache de automações em memória): quem muda cartão está em `nao-paciente.ts` (Kommo) e
 * `chatwoot-nao-paciente.ts` (Chatwoot).
 */
import { automacaoLigada } from './automacoes-estado.js';

export const TIPOS_NAO_PACIENTE = ['curriculo', 'fornecedor', 'equipe'] as const;
export type TipoNaoPaciente = (typeof TIPOS_NAO_PACIENTE)[number];

export const ehTipoNaoPaciente = (v: unknown): v is TipoNaoPaciente => typeof v === 'string' && (TIPOS_NAO_PACIENTE as readonly string[]).includes(v);

export const ID_NAO_PACIENTE_TIPOS = 'nao-paciente-tipos';

/** As únicas unidades onde a chave pode valer: as 3 pilotas e Parauapebas (CRM novo). Lista fechada no código, de propósito. */
export const UNIDADES_DOS_TIPOS_NAO_PACIENTE: readonly string[] = ['doutor-hernia-araguaina', 'doutor-hernia-boa-vista', 'doutor-hernia-taubate', 'doutor-hernia-parauapebas'];

/** A frase ÚNICA que o fornecedor recebe (texto exato aprovado pelo João em 08/12/2026). */
export const FRASE_FORNECEDOR = 'Obrigada pelo contato! Vou passar para a gestão da clínica.';

/** `fornecedor` e `equipe` valem nesta unidade? (`curriculo` não depende de nada: é global.) */
export function tiposNaoPacienteLigado(slug: string | null | undefined, raw: string | undefined = process.env.NAO_PACIENTE_TIPOS_SLUGS): boolean {
  if (!slug || !UNIDADES_DOS_TIPOS_NAO_PACIENTE.includes(slug)) return false;
  return automacaoLigada(slug, ID_NAO_PACIENTE_TIPOS, raw);
}

/** Os tipos que a ferramenta aceita nesta unidade. Sem a chave: só `curriculo`, como sempre foi. */
export function tiposDaUnidade(slug: string | null | undefined): readonly TipoNaoPaciente[] {
  return tiposNaoPacienteLigado(slug) ? TIPOS_NAO_PACIENTE : (['curriculo'] as const);
}

export interface PerfilDoTipo {
  /** o que a atendente lê (nota do cartão, menu do CRM) */
  rotulo: string;
  /** etiqueta do cartão no Kommo (a de «não contatar» entra sempre, junto) */
  etiquetaKommo: string;
  /** nomes das opções de «⊘ Motivo do não agendamento», em ordem de preferência; a primeira que a conta tiver é a gravada (nunca outra no lugar) */
  motivosKommo: readonly string[];
  /** `conversations.follow_up_stopped_reason`: a marca de que o TELEFONE não é de paciente (começa sempre com «não é paciente») */
  paradaDoFollowUp: string;
  /** etiqueta da conversa no Chatwoot (além de `nao-paciente`) */
  etiquetaChatwoot: string;
  /** opções de `motivo_nao_agendamento` do Chatwoot, em ordem; sem nenhuma na conta, a etapa vai a «Perdido» sem motivo */
  motivosChatwoot: readonly string[];
  /** a Sofia diz algo ao contato? `modelo` = uma frase escrita por ela; texto = a frase fixa; null = nada */
  resposta: 'modelo' | typeof FRASE_FORNECEDOR | null;
}

export const PERFIL_DO_TIPO: Readonly<Record<TipoNaoPaciente, PerfilDoTipo>> = {
  curriculo: {
    rotulo: 'Candidato a vaga',
    etiquetaKommo: 'CURRÍCULO',
    motivosKommo: ['Não é paciente (currículo)'],
    paradaDoFollowUp: 'não é paciente (currículo)',
    etiquetaChatwoot: 'curriculo',
    motivosChatwoot: ['Currículo'],
    resposta: 'modelo',
  },
  fornecedor: {
    rotulo: 'Fornecedor / vendedor / agência',
    etiquetaKommo: 'FORNECEDOR',
    motivosKommo: ['Fornecedor/propaganda', 'Fornecedor / propaganda', 'Não é paciente (fornecedor)'],
    paradaDoFollowUp: 'não é paciente (fornecedor)',
    etiquetaChatwoot: 'fornecedor',
    motivosChatwoot: ['Fornecedor/propaganda'],
    resposta: FRASE_FORNECEDOR,
  },
  equipe: {
    rotulo: 'Funcionário / equipe',
    etiquetaKommo: 'EQUIPE',
    motivosKommo: ['Não é paciente (equipe)'],
    paradaDoFollowUp: 'não é paciente (equipe)',
    etiquetaChatwoot: 'equipe',
    motivosChatwoot: ['Equipe'],
    resposta: null,
  },
};

/**
 * O texto que o contato recebe depois de marcado como não-paciente. Quem decide é o CÓDIGO, não o modelo: fornecedor = a frase fixa; equipe = nada (texto
 * vazio: ninguém envia); candidato a vaga = a frase que o modelo escreveu (como sempre foi). Uma função só, usada pelo grafo do Kommo e pela Sofia do Chatwoot.
 */
export function textoDoNaoPaciente(tipo: TipoNaoPaciente, doModelo: string): string {
  const fixo = PERFIL_DO_TIPO[tipo].resposta;
  return fixo === null ? '' : fixo === 'modelo' ? doModelo : fixo;
}

/** O que fica no HISTÓRICO do modelo quando o tipo não manda texto (equipe): uma mensagem vazia quebra o modelo, e o texto que ele escreveu NÃO foi enviado — este marcador diz a verdade. */
export const MARCADOR_DE_HISTORICO_SEM_RESPOSTA = '(sem resposta ao contato: é da equipe da clínica)';

/** O texto que entra no histórico do modelo no lugar da fala dele: o que o contato de fato recebeu (fornecedor = a frase; equipe = o marcador; candidato = a fala do modelo). */
export function textoDoHistoricoDoNaoPaciente(tipo: TipoNaoPaciente, doModelo: string): string {
  const enviado = textoDoNaoPaciente(tipo, doModelo);
  return enviado === '' ? MARCADOR_DE_HISTORICO_SEM_RESPOSTA : enviado;
}

/** Toda marca de telefone «não é paciente» começa assim (a de currículo é a mais antiga, com o texto completo). */
export const PREFIXO_PARADA_NAO_PACIENTE = 'não é paciente';

/** O `detalhe` da decisão «calada» quando o telefone é de colaborador do RH (a faixa da conversa e o Registro leem este código). */
export const MOTIVO_EQUIPE_RH = 'equipe-rh';

/** Etiquetas do Chatwoot: a geral (cala a Sofia, tira da régua e das métricas de lead) e uma por tipo. */
export const ETIQUETA_NAO_PACIENTE = 'nao-paciente';

/** Sem acento nem caixa, como o Kommo compara etiqueta. */
const semAcentoNemCaixa = (t: unknown): string => (typeof t === 'string' ? t.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() : '');

/** O cartão carrega a etiqueta de algum tipo de não-paciente (CURRÍCULO, FORNECEDOR, EQUIPE)? Só olha o TIPO: a de «não contatar» é de quem pediu para parar, e é outra regra. */
export function temEtiquetaDeTipoNaoPaciente(nomes: Iterable<unknown>): boolean {
  const tipos = new Set(TIPOS_NAO_PACIENTE.map((t) => semAcentoNemCaixa(PERFIL_DO_TIPO[t].etiquetaKommo)));
  for (const n of nomes) if (tipos.has(semAcentoNemCaixa(n))) return true;
  return false;
}
