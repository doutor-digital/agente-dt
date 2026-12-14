/**
 * Agendados COM e SEM pagamento antecipado (relatório do CRM: tela Marketing e tela Hoje).
 *
 * A fonte é o atributo da conversa `pagamento_antecipado` (gravado por chatwoot-cadastrar-agendar e por kommo-historico-crm), lido com o MESMO `ehSim`
 * da régua. «Não» (campo preenchido) é «SEM pagamento antecipado»; campo vazio/ausente é «SEM A INFORMAÇÃO», em linha própria (não vira «sem»: a Suzanne não pode ler «ninguém quer pagar» onde é só campo em branco).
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
  /** o atributo diz que NÃO (preenchido, inclui `false`) */
  sem: number;
  /** o atributo nunca foi preenchido (nem etiqueta de pago): fora de «sem», em linha própria */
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

type Pessoa = { sim: boolean; informado: boolean; pagou: boolean; naoPassou: boolean };

function somar(p: Pessoa, c: any): void {
  const a = c?.custom_attributes && typeof c.custom_attributes === 'object' ? (c.custom_attributes as Record<string, unknown>) : {};
  const etiquetas: string[] = Array.isArray(c?.labels) ? c.labels.map(String) : [];
  if (ehSim(a.pagamento_antecipado)) p.sim = true;
  if (preenchido(a.pagamento_antecipado)) p.informado = true;
  if (etiquetas.includes(ETIQUETA_PAGOU_ANTECIPADO)) p.pagou = true;
}

function contar(pessoas: Iterable<Pessoa>, total: number): AgendadosPorPagamento {
  const r: AgendadosPorPagamento = { total, com: 0, sem: 0, semInformacao: 0, pagaram: 0 };
  for (const p of pessoas) {
    if (p.sim || p.pagou) {
      r.com++;
      if (p.pagou) r.pagaram++;
    } else if (p.informado) r.sem++;
    else r.semInformacao++;
  }
  return r;
}

export function agendadosPorPagamento(conversas: readonly any[], agendados: ReadonlySet<number>, semAntecipado: boolean): AgendadosPorPagamento | null {
  if (semAntecipado) return null;
  const pessoas = new Map<string, Pessoa>();
  for (const c of conversas) {
    if (!agendados.has(Number(c?.id))) continue;
    const p = pessoas.get(chaveDaPessoa(c)) ?? { sim: false, informado: false, pagou: false, naoPassou: true };
    somar(p, c);
    pessoas.set(chaveDaPessoa(c), p);
  }
  return contar(pessoas.values(), pessoas.size);
}

/**
 * «Agendados AGORA»: quem ESTÁ hoje em Agendado ou Confirmado (a etapa de hoje, não a do período), por pessoa. A pessoa cuja consulta já PASSOU (todas as conversas dela
 * em Agendado/Confirmado têm data_consulta antes de `hoje`, YYYY-MM-DD) não é «agendada agora»: vai à parte em `jaPassou` («atualizar o cartão»). Sem data ou com data de hoje em diante: agora.
 */
export function agendadosAgoraEPassou(conversas: readonly any[], hoje: string, semAntecipado: boolean): { agora: AgendadosPorPagamento; jaPassou: AgendadosPorPagamento } | null {
  if (semAntecipado) return null;
  const pessoas = new Map<string, Pessoa>();
  for (const c of conversas) {
    const e = texto(c?.custom_attributes?.etapa);
    if (e !== 'Agendado' && e !== 'Confirmado') continue;
    const d = texto(c?.custom_attributes?.data_consulta).slice(0, 10);
    const passada = /^\d{4}-\d{2}-\d{2}$/.test(d) && d < hoje;
    const k = chaveDaPessoa(c);
    const p = pessoas.get(k) ?? { sim: false, informado: false, pagou: false, naoPassou: false };
    somar(p, c);
    if (!passada) p.naoPassou = true;
    pessoas.set(k, p);
  }
  const todas = [...pessoas.values()];
  const agora = todas.filter((p) => p.naoPassou), passou = todas.filter((p) => !p.naoPassou);
  return { agora: contar(agora, agora.length), jaPassou: contar(passou, passou.length) };
}
