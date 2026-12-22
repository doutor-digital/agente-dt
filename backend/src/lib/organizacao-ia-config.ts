/**
 * Os parâmetros da organização do cartão pela IA, POR UNIDADE (Salto e Tatuí, 22/12/2026).
 *
 * Eles foram à Dra. Luana para confirmar e as respostas dela podem mudar: nada daqui é fixo no código da regra. O valor mora em
 * `units.pipeline_intents.organizacao_ia` (JSON, sem migration; é o mesmo lugar de `origem_por_texto`). Chave ausente = o padrão
 * de `PADRAO_DA_UNIDADE` abaixo, que são as SUGESTÕES enviadas a ela. Valor inválido cai no padrão (e a regra nunca lança por isso).
 *
 * Exemplo para mudar (escrita em produção é do João):
 *   update units set pipeline_intents = coalesce(pipeline_intents,'{}'::jsonb)
 *     || jsonb_build_object('organizacao_ia', jsonb_build_object('cidades', jsonb_build_array('Tatuí','Cerquilho'), 'hora_varredura_final','18:30'))
 *   where slug = 'doutor-hernia-tatui';   -- (substitui o objeto inteiro: repita as chaves que quiser manter)
 */
import { normalizar } from './franquia-sync.js';

export interface ConfigDaUnidade {
  /** cidades que a clínica atende (como escritas; a comparação é sem acento e caixa). Vazia = nenhuma cidade conta como «da região» (ninguém é Quente). */
  cidades: string[];
  /** dores EXTRAS que também contam como «a dor que a clínica trata» (além de coluna/hérnia/ciática). Vazia = só coluna. */
  doresExtras: string[];
  /** horas desde a 1ª mensagem, sem o paciente dizer nada além do anúncio, para PERDIDO «Não interagiu» */
  horasNaoInteragiu: number;
  /** dias sem mensagem, de quem conversou e parou, para PERDIDO «Não deu continuidade ao atendimento» */
  diasNaoDeuContinuidade: number;
  /** horas do paciente calado antes de PERDIDO por «sem dinheiro» ou «só plano de saúde» (fechar no meio da conversa não vale) */
  horasEncerrado: number;
  /** dias até «Retomar em» quando o paciente não deu data */
  diasRetomarPadrao: number;
  /** teto da data que o paciente dá para voltar */
  maxDiasRetomar: number;
  /** hora local (HH:MM) da varredura do fim do dia. null = fim da agenda da clínica + 30 min (à espera da resposta dela) */
  horaVarreduraFinal: string | null;
  /** deixa uma nota curta no cartão dizendo o que mudou. DESLIGADO até a Dra. Luana responder */
  notaNoCartao: boolean;
  /** reescreve «Quente» que já está no cartão e a conversa não sustenta. Desligado: decisão do João */
  rebaixaQuente: boolean;
  /** «Não interagiu» exige que a clínica tenha falado (senão o paciente está esperando resposta, não ignorando) */
  exigeRespostaDaClinica: boolean;
}

/** As sugestões enviadas à Dra. Luana. Tatuí: lista de cidades vazia, à espera dela. */
export const PADRAO_DA_UNIDADE: Readonly<Record<string, ConfigDaUnidade>> = {
  'doutor-hernia-salto': base(['Salto', 'Itu', 'Indaiatuba', 'Itupeva']),
  'doutor-hernia-tatui': base([]),
};

function base(cidades: string[]): ConfigDaUnidade {
  return {
    cidades,
    doresExtras: [],
    horasNaoInteragiu: 24,
    diasNaoDeuContinuidade: 3,
    horasEncerrado: 24,
    diasRetomarPadrao: 7,
    maxDiasRetomar: 180,
    horaVarreduraFinal: null,
    notaNoCartao: false,
    rebaixaQuente: false,
    exigeRespostaDaClinica: true,
  };
}

export const UNIDADES_DA_ORGANIZACAO: readonly string[] = Object.keys(PADRAO_DA_UNIDADE);

const listaDeTextos = (v: unknown, padrao: string[]): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && normalizar(x) !== '').map((x) => x.trim().slice(0, 60)).slice(0, 40) : padrao;
const numero = (v: unknown, padrao: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : padrao);
const booleano = (v: unknown, padrao: boolean): boolean => (typeof v === 'boolean' ? v : padrao);

/** Lê `pipeline_intents.organizacao_ia` de uma unidade. Unidade fora da lista devolve `null`: a automação não existe lá. */
export function lerConfigDaUnidade(slug: string, pipelineIntents: unknown): ConfigDaUnidade | null {
  const padrao = PADRAO_DA_UNIDADE[slug];
  if (!padrao) return null;
  const bruto = pipelineIntents && typeof pipelineIntents === 'object' ? (pipelineIntents as Record<string, unknown>).organizacao_ia : undefined;
  const j = bruto && typeof bruto === 'object' ? (bruto as Record<string, unknown>) : {};
  const hora = typeof j.hora_varredura_final === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(j.hora_varredura_final) ? j.hora_varredura_final : padrao.horaVarreduraFinal;
  return {
    cidades: listaDeTextos(j.cidades, padrao.cidades),
    doresExtras: listaDeTextos(j.dores_extras, padrao.doresExtras),
    horasNaoInteragiu: numero(j.horas_nao_interagiu, padrao.horasNaoInteragiu, 1, 720),
    diasNaoDeuContinuidade: numero(j.dias_nao_deu_continuidade, padrao.diasNaoDeuContinuidade, 1, 90),
    horasEncerrado: numero(j.horas_encerrado, padrao.horasEncerrado, 1, 720),
    diasRetomarPadrao: numero(j.dias_retomar_padrao, padrao.diasRetomarPadrao, 1, 60),
    maxDiasRetomar: numero(j.max_dias_retomar, padrao.maxDiasRetomar, 7, 365),
    horaVarreduraFinal: hora,
    notaNoCartao: booleano(j.nota_no_cartao, padrao.notaNoCartao),
    rebaixaQuente: booleano(j.rebaixa_quente, padrao.rebaixaQuente),
    exigeRespostaDaClinica: booleano(j.exige_resposta_da_clinica, padrao.exigeRespostaDaClinica),
  };
}
