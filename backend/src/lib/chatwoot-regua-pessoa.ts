/**
 * A RÉGUA SABE QUE AS DUAS CONVERSAS SÃO A MESMA PESSOA (14/12/2026) — automação `chatwoot-regua-por-pessoa`, por unidade, nasce DESLIGADA.
 *
 * Com o cartão único (`chatwoot-cartao-unico`) a pessoa que fala pelos dois números tem o MESMO cartão nas duas conversas. A régua lê o cartão de cada conversa; sem isto ela
 * trataria a etapa que CHEGOU POR CÓPIA como «entrou na etapa» e dispararia a sequência dela (qualificação, perdido, parabéns da alta, NPS), mandaria a mesma mensagem pelos dois
 * números e acharia que o paciente «não respondeu» quando ele respondeu pelo outro número. Ligada, a régua passa a:
 *  1. NÃO tratar como mudança o que veio por cópia (campo marcado em `cartao_unico_copiou` que ainda tem o valor copiado): só mudança de ORIGEM (a menina, a Sofia, a agenda) dispara;
 *  2. mandar cada mensagem UMA vez por pessoa: o que qualquer conversa da pessoa já registrou (`regra|chave`) vale para as outras, em qualquer caixa da régua da unidade;
 *  3. contar a ÚLTIMA mensagem da PESSOA (as duas conversas): resposta do paciente em qualquer número zera a espera («sem resposta → Perdido», escadas dos esquecidos e do ex-lead).
 * Só age em conversa que o cartão único já juntou (tem `cartao_unico_ref`) e só com o cartão único NÃO desligado na unidade: com a chave do cartão único desligada, a régua não muda nada
 * (nenhuma leitura a mais, nenhuma marca lida). «Só no papel»: decide o que mudaria e só loga (ids e contagens), a régua segue exatamente como era.
 * Quando esta chave está LIGADA, a trava `regua-ligada` do cartão único se libera sozinha (`bloqueioDoCartaoUnico`).
 */
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
export const ATRIBUTO_CARIMBO_DA_JUNCAO = 'cartao_unico_ref'; // o mesmo de `chatwoot-cartao-unico.ts` (um teste confere): este arquivo não pode importá-lo (a trava de lá lê este)
import type { MensagemResumo } from './chatwoot-regua.js';

export const ID_REGUA_POR_PESSOA = 'chatwoot-regua-por-pessoa';
const ID_CARTAO_UNICO_LOCAL = 'chatwoot-cartao-unico'; // o mesmo id de `chatwoot-cartao-unico.ts` (um teste confere): este arquivo não pode importá-lo (a trava de lá lê este)

/** O estado EFETIVO da régua por pessoa na unidade: cartão único desligado = desligada, qualquer que seja a chave desta. */
export function reguaPorPessoa(slug: string, e: NodeJS.ProcessEnv = process.env): Estado {
  if (estadoDaAutomacao(slug, ID_CARTAO_UNICO_LOCAL, e.CHATWOOT_CARTAO_UNICO_SLUGS) === 'desligado') return 'desligado';
  return estadoDaAutomacao(slug, ID_REGUA_POR_PESSOA, e.CHATWOOT_REGUA_POR_PESSOA_SLUGS);
}

/** A conversa já foi JUNTA pelo cartão único (tem o carimbo)? Só ela pode ter irmã; as outras não gastam nenhuma leitura. */
export const ehConversaJunta = (attrs: Record<string, unknown> | null | undefined): boolean => typeof attrs?.[ATRIBUTO_CARIMBO_DA_JUNCAO] === 'string' && attrs[ATRIBUTO_CARIMBO_DA_JUNCAO] !== '';

/** A mais recente das duas mensagens públicas (a da conversa e a da irmã); nota privada nunca conta. */
export function ultimaDaPessoa(propria: MensagemResumo | null | undefined, irma: MensagemResumo | null | undefined): MensagemResumo | null {
  const a = propria && !propria.privada ? propria : null;
  const b = irma && !irma.privada ? irma : null;
  if (!a) return b;
  if (!b) return a;
  return b.criadaEm.getTime() > a.criadaEm.getTime() ? b : a;
}

/** O maior dos dois instantes (null = nunca). `a` undefined = o worker NÃO leu a própria conversa: continua «não li» (nunca vira o valor da irmã sozinho). */
export function maisTarde(a: Date | null | undefined, b: Date | null | undefined): Date | null | undefined {
  if (a === undefined) return undefined;
  if (b === undefined || b === null) return a;
  if (a === null) return b;
  return b.getTime() > a.getTime() ? b : a;
}
