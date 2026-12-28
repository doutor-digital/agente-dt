/**
 * A RÉGUA DO «QUENTE» (28/12/2026) — trava no código, igual em qualquer modelo. Puro: quem lê o banco é `regua-quente-leitura.ts`.
 *
 * Por que: «Qualificação = Quente» vira `QualifiedLead` na Meta (n8n `classificar-etapa`), e quem julgava era o modelo. Medido em Salto,
 * 22–28/12: 93% «Quente» no Sonnet 5.5 contra 47% no Sonnet 5, inclusive no texto pronto do anúncio, antes de qualquer resposta.
 *
 * A régua: **Quente = prova de que quer marcar**, e não é de outra região.
 *  1. marcou, remarcou, confirmou ou escolheu um horário que a franquia recusou (`sinaisDosPassos`, sem contar a consulta de horários,
 *     que a Sofia faz por conta própria); ou
 *  2. aceitou um horário que a Sofia ofereceu (`pacienteAceitouHorario`, aceite estrito); ou
 *  3. perguntou o valor da consulta depois de contar a dor.
 * Em 2 e 3 a fala só conta DEPOIS da 1ª resposta da clínica: a 1ª mensagem é o texto pronto do anúncio (mesma regra do
 * `preco-depois-da-dor`). Sem prova, o «Quente» vira «Morno» — que segue gerando `LeadSubmitted`. Errar para Morno é o lado barato.
 *
 * NÃO existe «pediu para marcar» por texto livre, de propósito (28/12): reprovou duas vezes em revisão por frases que viravam «Quente»
 * («não sei se quero marcar», «quero marcar, mas…», «queria uma vaga de emprego»). Regra da casa: apagar, não remendar.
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

/** «ok, obrigada» é despedida: não escolhe o horário. */
const SO_AGRADECE = /^(?:(?:ok|okay|beleza|perfeito|ta|certo)[\s,.!]*)*(?:muito )?obrigad[oa][\s,.!]*$/;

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
    const v = VALOR_POR_UNIDADE[s];
    if (!v) return [];
    return ('fixo' in v ? [v.fixo] : Object.values(v.porAtendimento)).map((c) => limpo(c.replace(/\/[A-Z]{2}$/, '')));
  };
  if (!cidade) return null;
  // Salto e Tatuí não estão em `VALOR_POR_UNIDADE`: a cidade delas sai do slug.
  // as contas gêmeas (`-resgate`, `-tratamento`, `-financeiro`) são a mesma clínica da dona
  const curto = slug.replace(/-(resgate|tratamento|financeiro)$/, '').replace(/^doutor-hernia-/, '');
  const daTabela = cidadesDe(`doutor-hernia-${curto}`);
  const proprias = daTabela.length ? daTabela : [curto.replace(/-/g, ' ')];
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
  // só há o que aceitar se a última resposta trouxe horário de verdade (botão «Sim | Não» não é oferta)
  let temOferta = false;
  for (let i = 0; i < turnos.length; i++) {
    const t = turnos[i]!;
    for (const texto of t.falas) historico.push({ papel: 'paciente', texto });
    // só depois da 1ª resposta da clínica, e nunca o texto do anúncio repetido
    const dele = primeira >= 0 && i > primeira ? t.falas.filter((f) => limpo(f) !== doAnuncio) : [];
    if (dele.length) {
      // só o aceite ESTRITO: dia, turno ou hora soltos («amanhã te respondo», «faz 2 horas que dói») não escolhem nada
      if (temOferta && !SO_AGRADECE.test(limpo(dele.join(' '))) && pacienteAceitouHorario(historico, t.quando)) {
        return { quente: true, porque: 'escolheu entre os horários oferecidos' };
      }
      contouADor ||= dele.some((f) => f.split('\n').some(temQueixaClinica));
      if (contouADor && dele.some(perguntaPrecoDaConsulta)) return { quente: true, porque: 'perguntou o valor depois de contar a dor' };
    }
    if (t.resposta) {
      historico.push({ papel: 'ia', texto: t.resposta });
      temOferta = horariosOferecidos(t.resposta, t.quando).length > 0;
    }
  }
  return { quente: false, porque: 'sem horário aceito nem pergunta de valor depois da dor' };
}
