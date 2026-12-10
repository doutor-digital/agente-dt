/**
 * QUEM FALOU, no histórico que a Sofia do CRM Atende lê (chave `chatwoot-enxerga-paciente`).
 *
 * Hoje a fala da equipe da clínica (a recepcionista, o eco do celular da unidade) e a fala da própria Sofia chegam ao modelo com o MESMO papel
 * (`assistant`): ela não sabe quem combinou o quê, e contradiz o que a equipe já disse ou repete a pergunta que a equipe já fez.
 * Aqui cada mensagem de SAÍDA da clínica ganha um dono, pela mesma regra do rótulo «✨ Sofia (IA)» / «👤 nome» da tela (`chatwoot-rotulo-robo.ts`) e da
 * trava do horário (`chatwoot-trava-horario.ts`): pelo REMETENTE e pelas marcas do Chatwoot, nunca pelo texto da mensagem.
 *
 *  - `sofia`: o robô «Sofia» (AgentBot) ou o usuário conector com a marca `content_attributes.dd_sofia`. Vai SEM marca (é a fala dela mesma).
 *  - `equipe`: uma pessoa (usuário do Chatwoot que não é o conector) ou o eco do celular da unidade. Vai com `[Equipe da clínica]`.
 *  - `automatica`: modelo aprovado, convite, régua, conector sem marca (a Sofia antiga, anterior à marca, cai aqui: não se adivinha) e saída sem remetente.
 *    Vai com `[Mensagem automática]`.
 *
 * AS MARCAS SÃO SÓ PARA O MODELO LER. Três travas:
 *  1. o preâmbulo (`chatwoot-enxerga-paciente.ts`) manda nunca escrevê-las;
 *  2. `semRotulosDaEquipe` as tira de qualquer resposta que a Sofia escreva, no único ponto por onde o texto do modelo passa antes de virar mensagem ao
 *     paciente (`rodarSofiaDoChatwoot`, logo depois de `extrairBotoes`);
 *  3. o que o PACIENTE digita nunca carrega uma marca igual (`tirarMarcasDigitadas`): senão ele se passaria pela equipe.
 *
 * Dentro de UMA fala da clínica que junta autores diferentes (a equipe e depois a Sofia, sem o paciente no meio), cada trecho leva a sua marca, a da Sofia com `[Sofia]`: assim a fala dela não
 * fica «debaixo» da marca da equipe.
 *
 * Módulo sem dependência pesada (o `chatwoot-sofia.ts` o importa): só funções puras.
 */
import { conectoresDoRotulo } from './chatwoot-rotulo-robo.js';

export type AutorDaSaida = 'sofia' | 'equipe' | 'automatica';

export const ROTULO_EQUIPE = '[Equipe da clínica]';
export const ROTULO_AUTOMATICA = '[Mensagem automática]';
/** Só dentro de uma fala da clínica que mistura autores (a equipe e a Sofia seguidas, sem o paciente no meio): marca o que foi dela, para a marca da equipe não cobrir a fala dela. */
export const ROTULO_PROPRIO = '[Sofia]';

/**
 * As marcas, em qualquer caixa e com espaço dentro dos colchetes; com o «:» e os espaços que o modelo costuma pôr depois. Aceita também as formas curtas que o modelo inventa
 * ao copiar («[Equipe]», «[Automática]»): o que é nosso e o que é variação nossa nunca sai ao paciente.
 */
const NOMES_DA_MARCA = '(?:equipe(?:\\s+da\\s+cl[ií]nica)?|mensagem(?:\\s+autom[aá]tica)?|autom[aá]tica|sofia)';
const MARCA = new RegExp(`\\[\\s*${NOMES_DA_MARCA}\\s*\\]`, 'giu');
// a marca com o enfeite que o modelo põe em volta (`**[Equipe da clínica]**`, `__[Equipe da clínica]:__`): o enfeite só sai quando ABRE e FECHA junto da marca (um `**` que abre mais texto fica)
const MARCA_E_SEGUINTE = new RegExp(`(?:(\\*{1,3}|_{1,3})\\[\\s*${NOMES_DA_MARCA}\\s*\\][ \\t]*:?[ \\t]*\\1|\\[\\s*${NOMES_DA_MARCA}\\s*\\])[ \\t]*:?[ \\t]*`, 'giu');

/**
 * A resposta que o modelo escreveu, sem nenhuma das marcas (em qualquer ponto do texto). Texto sem marca volta IGUAL (a mesma string).
 */
export function semRotulosDaEquipe(texto: string): string {
  return texto.replace(MARCA_E_SEGUINTE, '');
}

/** Quantas marcas o texto carrega (só a contagem vai ao log: o texto da conversa nunca). */
export function contarRotulos(texto: string): number {
  return (texto.match(MARCA) ?? []).length;
}

/** O texto diz alguma coisa (tem letra ou número)? «****» e «—» sobrando de uma marca tirada não dizem. */
export function temConteudo(texto: string): boolean {
  return /[\p{L}\p{N}]/u.test(texto);
}

/** O texto carrega alguma das marcas? (o teste e o log usam) */
export function temRotuloDaEquipe(texto: string): boolean {
  return texto.search(MARCA) >= 0;
}

/** O que o paciente digitou, sem uma marca igual às nossas (tira só os colchetes: o resto do que ele escreveu fica). */
export function tirarMarcasDigitadas(texto: string): string {
  return texto.replace(MARCA, (m) => m.replace(/^\[\s*|\s*\]$/g, ''));
}

/**
 * De quem é esta mensagem PÚBLICA de saída (`message_type` 1)? null = não é saída pública de texto (paciente, nota, atividade, modelo tipo 3).
 * A mensagem de espera da demora nunca chega aqui (quem junta as falas a descarta antes).
 */
export function autorDaSaida(m: any, conectores: readonly number[] = conectoresDoRotulo()): AutorDaSaida | null {
  if (!m || m.private === true || Number(m.message_type) !== 1) return null;
  const s = m.sender && typeof m.sender === 'object' ? m.sender : null;
  const quem = String(s?.type ?? m.sender_type ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const ca = m.content_attributes && typeof m.content_attributes === 'object' ? m.content_attributes : {};
  const extra = m.additional_attributes && typeof m.additional_attributes === 'object' ? m.additional_attributes : {};
  if (quem === 'agentbot') return 'sofia';
  if (quem === 'contact') return null;
  // as marcas do servidor valem qualquer que seja o usuário que enviou (uma conta nova pode ter um conector de id e nome desconhecidos)
  if (ca.convite_whatsapp && (quem === 'user' || quem === '')) return 'automatica';
  const nomes = [s?.available_name, s?.name].map((x) => String(x ?? ''));
  const conector = conectores.includes(Number(s?.id)) || nomes.some((x) => /^\s*(🤖|conector)/i.test(x));
  const modelo = !!extra.template_params && typeof extra.template_params === 'object';
  if (conector && (quem === 'user' || quem === '')) {
    if (ca.dd_sofia) return 'sofia';
    return 'automatica'; // conector sem marca: a Sofia antiga ou a régua; errar o tipo é pior que dizer «automática»
  }
  if (quem === 'user') return 'equipe'; // uma pessoa (mesmo quando manda um modelo pelo botão)
  if (!s && ca.external_echo) return 'equipe'; // o eco do celular da unidade
  if (modelo) return 'automatica';
  return 'automatica'; // saída sem remetente e sem marca (CSAT, automação nativa do Chatwoot): autor que não se sabe não se inventa
}

/** A marca que vai na frente da fala, ou null (a fala da Sofia, e o que não é saída pública, vai como sempre). */
export function rotuloDaSaida(m: any, conectores?: readonly number[]): string | null {
  const a = autorDaSaida(m, conectores);
  return a === 'equipe' ? ROTULO_EQUIPE : a === 'automatica' ? ROTULO_AUTOMATICA : null;
}
