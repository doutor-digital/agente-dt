/**
 * Agendados COM e SEM pagamento antecipado (relatório do CRM: tela Marketing e tela Hoje).
 *
 * A fonte é o atributo da conversa `pagamento_antecipado` (gravado por chatwoot-cadastrar-agendar e por kommo-historico-crm), lido com o MESMO `ehSim`
 * da régua. Vazio (ou «não») conta como «SEM pagamento antecipado» e a tela diz quantos estão sem a informação: «sem informação» é quem nunca teve o campo.
 * «Combinou pagar» não é «pagou»: o pagamento confirmado é a etiqueta `pagou-antecipado` (a régua a põe), e a divisão mostra quantos dos «com» já pagaram.
 * Conta por PESSOA, não por conversa: a mesma pessoa em duas caixas (cartão único) entra uma vez só. A chave é o telefone (DDD + os 8 últimos dígitos: serve com ou sem o 9), senão o id do contato, senão a conversa;
 * a pessoa é «com» se QUALQUER conversa dela diz que sim (ou já tem a etiqueta de pago: quem pagou, combinou), e «pagou» se qualquer uma tem a etiqueta.
 * O atributo costuma ser BOOLEANO (`false` = «Não», preenchido): só ausente ou vazio conta como «sem a informação». Conta sem pagamento antecipado (semAntecipado) não mostra a divisão: devolve null.
 * Pura: nada de rede nem banco; nenhum nome ou telefone sai daqui, só contagens.
 */
import { ehSim } from './chatwoot-regua.js';

export const ETIQUETA_PAGOU_ANTECIPADO = 'pagou-antecipado';

export interface AgendadosPorPagamento {
  /** pessoas agendadas (sem repetir pessoa) */
  total: number;
  /** o atributo diz que sim */
  com: number;
  /** o atributo diz que não OU está vazio */
  sem: number;
  /** dos «sem», os que nunca tiveram o atributo (a tela avisa) */
  semInformacao: number;
  /** dos «com», os que já pagaram (etiqueta `pagou-antecipado`) */
  pagaram: number;
}

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
/** o campo foi preenchido (inclui o booleano `false`)? */
const preenchido = (v: unknown): boolean => typeof v === 'boolean' || texto(v) !== '';

function chaveDaPessoa(c: any): string {
  let tel = texto(c?.meta?.sender?.phone_number).replace(/\D/g, '');
  if (tel.startsWith('55') && tel.length >= 12) tel = tel.slice(2);
  if (tel.length >= 10) return `t:${tel.slice(0, 2)}${tel.slice(-8)}`;
  if (tel.length >= 8) return `t:${tel.slice(-8)}`;
  const id = texto(c?.meta?.sender?.id);
  return id ? `s:${id}` : `c:${texto(c?.id)}`;
}

export function agendadosPorPagamento(conversas: readonly any[], agendados: ReadonlySet<number>, semAntecipado: boolean): AgendadosPorPagamento | null {
  if (semAntecipado) return null;
  const pessoas = new Map<string, { sim: boolean; informado: boolean; pagou: boolean }>();
  for (const c of conversas) {
    if (!agendados.has(Number(c?.id))) continue;
    const a = c?.custom_attributes && typeof c.custom_attributes === 'object' ? (c.custom_attributes as Record<string, unknown>) : {};
    const etiquetas: string[] = Array.isArray(c?.labels) ? c.labels.map(String) : [];
    const p = pessoas.get(chaveDaPessoa(c)) ?? { sim: false, informado: false, pagou: false };
    if (ehSim(a.pagamento_antecipado)) p.sim = true;
    if (preenchido(a.pagamento_antecipado)) p.informado = true;
    if (etiquetas.includes(ETIQUETA_PAGOU_ANTECIPADO)) p.pagou = true;
    pessoas.set(chaveDaPessoa(c), p);
  }
  const r: AgendadosPorPagamento = { total: pessoas.size, com: 0, sem: 0, semInformacao: 0, pagaram: 0 };
  for (const p of pessoas.values()) {
    if (p.sim || p.pagou) {
      r.com++;
      if (p.pagou) r.pagaram++;
    } else {
      r.sem++;
      if (!p.informado) r.semInformacao++;
    }
  }
  return r;
}
