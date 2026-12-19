/**
 * A MARCA DA SEMENTE da clínica de demonstração (17/12/2026). O script `scripts/demo-hortolandia.ts` povoa a conta de demonstração com ~25 pacientes INVENTADOS, espalhados pelo funil,
 * para a tela parecer uma clínica em uso. Eles são de mentira e NUNCA podem receber nada: nem da régua, nem da Sofia, nem de aviso, disparo ou alerta de demora.
 *
 * Três camadas, da mais forte para a mais fraca:
 *  1. ESTRUTURAL — o contato da semente NÃO tem telefone (só um identificador `demo-semente-NN`): a Evolution não tem para onde entregar, mesmo que alguma automação escreva na conversa.
 *  2. A MARCA — a conversa e o contato nascem com o atributo `demo_semente` (junto na criação, sem janela de corrida) e a etiqueta `demo-semente`. Quem lê conversas ou eventos para AGIR
 *     (régua, CAPI, agenda, demora, Sofia…) enxerga esta marca e a pula: `eventoChatwootHandler` ignora o evento, e os leitores de fundo tiram a conversa de semente DEPOIS de ler cada página (`paginasDaCaixa` e um filtro em cada leitor que lista conversas, inclusive o sino de avisos `crm-avisos-worker`:
 *     o fim da leitura se decide pela página CRUA, nunca pela filtrada — uma página só de sementes não pode esconder as seguintes).
 *     A tela do funil (que lê com a sessão da pessoa, sem `baixa`) continua vendo tudo: é para isso que a semente existe.
 *  3. O script só aceita a conta 2 (a de demonstração) e só mexe no que tem a marca.
 *
 * Sem dependência de propósito: o handler de eventos e os leitores de fundo importam este arquivo.
 */

/** A etiqueta que a semente põe em toda conversa que cria. */
export const ETIQUETA_DA_SEMENTE = 'demo-semente';
/** O atributo (conversa e contato) com o mesmo sentido; vai na CRIAÇÃO, então nenhuma mensagem ou evento chega antes dele. */
export const ATRIBUTO_DA_SEMENTE = 'demo_semente';
/** Todo contato da semente tem identificador começando assim (e nenhum telefone). */
export const PREFIXO_DO_IDENTIFICADOR = 'demo-semente-';

const marcado = (v: unknown): boolean => v === true || v === 1 || (typeof v === 'string' && /^(true|1|sim)$/i.test(v.trim()));

function temMarca(o: any): boolean {
  if (!o || typeof o !== 'object') return false;
  if (Array.isArray(o.labels) && o.labels.map(String).includes(ETIQUETA_DA_SEMENTE)) return true;
  if (marcado(o.custom_attributes?.[ATRIBUTO_DA_SEMENTE])) return true;
  if (typeof o.identifier === 'string' && o.identifier.startsWith(PREFIXO_DO_IDENTIFICADOR)) return true;
  return false;
}

/**
 * Esta conversa (item de listagem) ou este evento do Chatwoot (corpo do webhook) é de SEMENTE? Olha a conversa, o contato e o remetente, onde quer que o Chatwoot os ponha
 * (listagem: `meta.sender`; webhook: `sender`, `conversation.meta.sender`, `contact`). Qualquer sinal basta.
 */
export function ehDeSemente(x: any): boolean {
  if (!x || typeof x !== 'object') return false;
  return (
    temMarca(x) ||
    temMarca(x.conversation) ||
    temMarca(x.meta?.sender) ||
    temMarca(x.conversation?.meta?.sender) ||
    temMarca(x.sender) ||
    temMarca(x.contact) ||
    temMarca(x.conversation?.contact_inbox?.contact)
  );
}
