/**
 * A RÉGUA DO «QUENTE» (28/12/2026) — trava no código, igual em qualquer modelo. Puro: quem lê o banco é `regua-quente-leitura.ts`.
 *
 * Por que: «Qualificação = Quente» vira `QualifiedLead` na Meta (n8n `classificar-etapa`), e quem julgava era o modelo. Medido em Salto,
 * 22–28/12: 93% «Quente» no Sonnet 5.5 contra 47% no Sonnet 5, inclusive no texto pronto do anúncio, antes de qualquer resposta.
 *
 * A régua: **Quente = prova de que quer marcar**, e não é de outra região.
 *  1. marcou, remarcou, confirmou ou escolheu um horário que a franquia recusou (`sinaisDosPassos`, sem contar a consulta de horários,
 *     que a Sofia faz por conta própria); ou
 *  2. respondeu a uma oferta de horários escolhendo (aceite, hora, dia ou turno); ou
 *  3. pediu para marcar ou perguntou por horário, com as palavras dele; ou
 *  4. perguntou o valor da consulta depois de contar a dor.
 * Em 2, 3 e 4 a fala só conta DEPOIS da 1ª resposta da clínica: a 1ª mensagem é o texto pronto do anúncio (mesma regra do
 * `preco-depois-da-dor`). Sem prova, o «Quente» vira «Morno» — que segue gerando `LeadSubmitted`. Errar para Morno é o lado barato.
 */
import { pacienteAceitouHorario } from '../agent/explicar-consulta.js';
import { horariosOferecidos } from '../agent/horario-oferecido.js';
import { perguntaPrecoDaConsulta } from '../agent/preco-insistido.js';
import { temQueixaClinica } from '../agent/rajada.js';
import type { Fala } from '../agent/repeticao.js';
import { sinaisDosPassos } from './qualificacao-por-sinal.js';
import { VALOR_POR_UNIDADE } from './unidade-no-cartao.js';

export const ID_REGUA_QUENTE = 'regua-quente';

export interface PassoDaRegua {
  kind: string;
  title: string;
  /** `value` das decisões `registra_cidade` / `registra_motivo_perda`. */
  valor?: string | null;
}

export interface TurnoDaRegua {
  /** O que o paciente escreveu (e o áudio transcrito) neste turno. */
  falas: string[];
  /** O que a Sofia respondeu; null no turno em andamento. */
  resposta: string | null;
  passos: PassoDaRegua[];
  /** «AAAA-MM-DDTHH:mm» local, para ler «amanhã às 10h» da oferta. */
  quando: string;
}

export type VereditoDaRegua = { quente: true; porque: string } | { quente: false; porque: string };

const limpo = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** «quero marcar», «posso agendar», «como faço pra marcar», «marcar uma consulta», «tem horário?», «que dia atende?». Sobre texto sem acento. */
const PEDE_PARA_MARCAR = [
  /\b(?:quero|queria|qro|gostaria de|desejo|preciso|posso|pode|podemos|vamos|vou|consigo|da pra|da para|como (?:faco|posso|fasso) (?:pra|para)?)\b[^.?!]{0,25}?\b(?:marcar|agendar|marca|agenda)\b/,
  /^(?:(?:sim|ok|entao|por favor)[, ]+)?(?:marcar|agendar|marque|agende)\b/,
  /\b(?:marcar|agendar) (?:uma |a |um |o |minha )?(?:consulta|avaliacao|horario)\b/,
  /\b(?:quero|queria|qro|gostaria de|preciso de) (?:uma |um )?(?:consulta|avaliacao|horario|vaga)\b/,
  /\btem (?:algum |um )?(?:horario|vaga)\b/,
  /\b(?:qual|quais)(?: o| os| sao os)? (?:dias?|horarios?)\b/,
  /\bque (?:dia|horas?|horario)s? (?:tem|pode|posso|voces? atende|atende|esta disponivel)/,
  /\bquando (?:posso|pode|podemos|tem vaga|consigo)\b/,
];
/** Recusa ou adiamento na mesma frase: não é pedido. */
const ADIA = /\bnao (?:quero|queria|gostaria|preciso|desejo|pretendo|vou|posso|consigo|tenho como|vai dar|da)\b|\bdepois\b(?! (?:de amanha|das? \d))|\b(?:mais (?:pra|para) frente|vou (?:ver|pensar)|outro momento|ano que vem|quando eu (?:puder|for))\b/;
/** «boa tarde» e «boa noite» são cumprimento, não turno escolhido; «trabalho de segunda a sexta» é rotina, não escolha. */
const NAO_E_ESCOLHA = /\b(?:bom dia|boa (?:tarde|noite))\b|\bde segunda a \w+\b|.*\btrabalh.*/g;
/** Resposta a uma oferta que escolhe quando: hora, dia da semana, turno. */
const ESCOLHE_QUANDO = /\b(?:segunda|terca|quarta|quinta|sexta|sabado|amanha|manha|tarde|noite)\b|\b\d{1,2} ?(?:h|hrs?|horas?)\b|\b\d{1,2}:\d{2}\b|\bas \d{1,2}\b/;

const frases = (s: string): string[] => s.split(/(?<=[.?!])\s+|\n+/).map(limpo).filter(Boolean);

export function pedeParaMarcar(fala: string): boolean {
  return frases(fala).some((f) => !ADIA.test(f) && PEDE_PARA_MARCAR.some((r) => r.test(f)));
}

/** Outra região: motivo «Outra cidade» registrado, ou a cidade registrada é a de OUTRA clínica da rede. Cidade vizinha sem clínica NÃO veta. */
export function foraDaRegiao(slug: string, passos: PassoDaRegua[]): string | null {
  let motivo: string | null = null;
  let cidade: string | null = null;
  for (const p of passos) {
    if (p.title.startsWith('Decisão: registra_motivo_perda') && p.valor) motivo = p.valor;
    if (p.title.startsWith('Decisão: registra_cidade') && p.valor) cidade = p.valor;
  }
  if (motivo && /outra cidade|fora da regiao/.test(limpo(motivo))) return 'motivo registrado: outra cidade';
  const cidadesDe = (s: string): string[] => {
    const v = VALOR_POR_UNIDADE[s.replace(/-(resgate|tratamento|financeiro)$/, '')];
    if (!v) return [];
    return ('fixo' in v ? [v.fixo] : Object.values(v.porAtendimento)).map((c) => limpo(c.replace(/\/[A-Z]{2}$/, '')));
  };
  if (!cidade) return null;
  // Salto e Tatuí não estão em `VALOR_POR_UNIDADE`: a cidade delas sai do slug.
  const daTabela = cidadesDe(slug);
  const proprias = daTabela.length ? daTabela : [slug.replace(/^doutor-hernia-/, '').replace(/-/g, ' ')];
  const dita = ` ${limpo(cidade).replace(/[^a-z0-9]+/g, ' ')} `;
  if (proprias.some((c) => dita.includes(` ${c} `))) return null;
  const outra = [...Object.keys(VALOR_POR_UNIDADE).flatMap(cidadesDe), 'salto', 'tatui'].find((c) => dita.includes(` ${c} `));
  return outra ? 'a cidade dele tem outra clínica da rede' : null;
}

export function avaliarQuente(slug: string, turnos: TurnoDaRegua[]): VereditoDaRegua {
  const passos = turnos.flatMap((t) => t.passos);
  const marcou = sinaisDosPassos(passos).ferramentas.find((f) => f !== 'consultar_horarios');
  if (marcou) return { quente: true, porque: `escolheu um horário (${marcou})` };

  const fora = foraDaRegiao(slug, passos);
  if (fora) return { quente: false, porque: `fora da região: ${fora}` };

  const primeira = turnos.findIndex((t) => t.resposta);
  const doAnuncio = limpo(turnos[0]?.falas[0] ?? '');
  const historico: Fala[] = [];
  let contouADor = false;
  let oferta: string | null = null;
  for (let i = 0; i < turnos.length; i++) {
    const t = turnos[i]!;
    for (const texto of t.falas) historico.push({ papel: 'paciente', texto });
    // só depois da 1ª resposta da clínica, e nunca o texto do anúncio repetido
    const dele = primeira >= 0 && i > primeira ? t.falas.filter((f) => limpo(f) !== doAnuncio) : [];
    if (dele.length) {
      if (oferta && (pacienteAceitouHorario(historico, t.quando) || dele.some((f) => frases(f).some((x) => !ADIA.test(x) && x.length <= 80 && ESCOLHE_QUANDO.test(x.replace(NAO_E_ESCOLHA, ' ')))))) {
        return { quente: true, porque: 'escolheu entre os horários oferecidos' };
      }
      if (dele.some(pedeParaMarcar)) return { quente: true, porque: 'pediu para marcar' };
      contouADor ||= dele.some((f) => f.split('\n').some(temQueixaClinica));
      if (contouADor && dele.some(perguntaPrecoDaConsulta)) return { quente: true, porque: 'perguntou o valor depois de contar a dor' };
    }
    if (t.resposta) {
      historico.push({ papel: 'ia', texto: t.resposta });
      oferta = horariosOferecidos(t.resposta, t.quando).length > 0 ? t.resposta : null;
    }
  }
  return { quente: false, porque: 'sem pedido de horário, escolha de horário nem pergunta de valor depois da dor' };
}
