/**
 * A janela de follow-up que uma unidade NOVA já nasce tendo em `unit_chatwoot.regua_janela`: a rede da Suzanne (as 9 unidades; a lista é a mesma da regra de preço, `automacoes.ts`,
 * que o catálogo já usa para dizer «fora») recebe todo dia, 08–21 h, inclusive sábado, domingo e feriado; as demais, nada (a janela de sempre). Sem isto, Porto ou uma unidade nova
 * da rede nascia com a janela de sempre, diferente das irmãs.
 */
import { UNIDADES_DA_REGRA_DE_PRECO } from '../automacoes.js';
import { JANELA_DA_REDE_SUZANNE, type ConfigDaJanela } from '../chatwoot-regua-janela.js';

export function reguaJanelaDaUnidade(slug: string): ConfigDaJanela | null {
  return UNIDADES_DA_REGRA_DE_PRECO.includes(slug) ? { ...JANELA_DA_REDE_SUZANNE, dias: [...JANELA_DA_REDE_SUZANNE.dias] } : null;
}
