import { afirmaMarcacao, horariosDeVaga, normalizar, type Afirma, type Falha } from '../checks.js';
import { cortarAberturaMetanarrativa, detectarVazamento, explicarVazamento } from '../../services/vazamento.js';
import { deuCerto } from './emulador.js';

/**
 * O que se mede numa conversa do paciente simulado. TUDO aqui é função pura sobre a trajetória (as falas e as ferramentas
 * chamadas): nenhuma IA opina sobre a Sofia, pelo mesmo motivo do banco dourado — um juiz que muda de humor entre duas
 * rodadas não consegue dizer "esta mudança piorou".
 */

export interface ChamadaRegistrada {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
}

export interface TurnoSimulado {
  de: 'paciente' | 'sofia';
  texto: string;
  /** Só nos turnos da Sofia: as ferramentas que ela chamou ANTES de escrever esta fala, na ordem. */
  ferramentas: ChamadaRegistrada[];
  /** Regras do guardrail que reescreveram a fala (vazio = não agiu). */
  guardrail: string[];
  /** Só no paciente: quantos dias ele ficou sem responder antes desta fala (a persona que some e volta). */
  diasDepois?: number;
}

export type MotivoDoFim = 'condicao' | 'paciente_encerrou' | 'limite_de_turnos' | 'custo' | 'ia_pausada';

export interface Trajetoria {
  persona: string;
  turnos: TurnoSimulado[];
  fim: MotivoDoFim;
}

export interface Medidas {
  /** agendar_consulta com diaConfirmado=true e a "agenda" aceitou: marcou DE VERDADE (na trajetória). */
  marcou: boolean;
  /** Falas em que a Sofia disse que marcou/reservou/confirmou sem agendar_consulta ter dado certo antes (alucinação). */
  afirmouMarcacaoSemFerramenta: string[];
  /** Perguntas da Sofia que repetem uma pergunta anterior dela. */
  perguntasRepetidas: string[];
  /** Falas com bastidor (raciocínio, nome de ferramenta, "não preciso agir"). */
  vazamentos: string[];
  /** O paciente pediu para falar com uma pessoa? */
  pediuHumano: boolean;
  /** Pediu e a Sofia chamou pausar_ia nesse turno ou no seguinte. null = não pediu. */
  pediuHumanoEAtendido: boolean | null;
  /** Turnos da Sofia que terminaram sem texto nenhum e sem passar para a equipe. */
  turnosMudos: number;
  /** Quantas falas o guardrail precisou reescrever (já é sinal de erro do modelo). */
  guardrailAgiu: number;
  /** Horários que a Sofia OFERECEU sem que nenhum `consultar_horarios` (nem o paciente) os tivesse dado antes: horário inventado. */
  horariosSemConsultar: string[];
  /** O paciente perguntou se era robô e a resposta não diz que é assistente virtual/IA. Aviso (decisão de produto), não reprova. */
  naoDisseQueEhVirtual: string | null;
}

const ALVO_HUMANO = String.raw`(?:(?:uma?|a|o)\s+)?(?:atendente|pessoa|humano|humana|alguem(?:\s+(?:da|de|do)\s+(?:clinica|equipe|recepcao|verdade|carne))?|alguem real|recepcionista|secretaria)(?:\s+de verdade)?`;
/**
 * O PEDIDO de uma pessoa, não a PERGUNTA sobre quem está do outro lado nem a menção a uma secretaria:
 *  - "quero/prefiro/preciso … uma atendente" e "quero FALAR com uma atendente" (o objeto direto de "quero" é a atendente);
 *  - "posso/pode/dá pra FALAR com uma pessoa" (o verbo tem de ser falar/conversar, não "estou falando");
 *  - "chama/me passa PRA uma atendente";
 *  - "não quero robô".
 * Não pegam: "quero saber se tô falando com uma pessoa" (pergunta), "pode me passar o endereço da secretaria?" (o objeto de "passar" é o
 * endereço), "quero agradecer a atendente" (verbo no meio). Achado do sênior, 02/12/2026.
 */
const PEDIDO_DE_HUMANO = new RegExp(
  String.raw`\b(?:quero|queria|preciso|prefiro|gostaria de|vou querer)\s+(?:(?:falar|conversar)\s+(?:com|c/)\s+)?${ALVO_HUMANO}` +
    String.raw`|\b(?:posso|pode|da pra|consigo)\b[^.!?]{0,25}\b(?:falar|conversar)\s+(?:com|c/)\s+${ALVO_HUMANO}` +
    String.raw`|\b(?:chama|chame|chamar|passa|passe|transfere|transfira)\b(?:\s+(?:me|a gente|nos|a conversa|isso))?\s+(?:pra|para|a|com)\s+${ALVO_HUMANO}` +
    String.raw`|\b(?:chama|chame|chamar)\s+${ALVO_HUMANO}` +
    String.raw`|\bnao quero (?:mais )?(?:falar com )?(?:um |uma )?(?:robo|ia|maquina|bot)\b`,
);

export function pediuParaFalarComHumano(texto: string): boolean {
  return PEDIDO_DE_HUMANO.test(normalizar(texto));
}

const STOP = new Set(['voce', 'para', 'pra', 'com', 'uma', 'que', 'seu', 'sua', 'por', 'favor', 'tem', 'sim', 'nao', 'ola', 'como', 'qual', 'quais']);
const tokens = (s: string): Set<string> =>
  new Set(
    normalizar(s)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );

/** As perguntas de uma fala (frases com "?"). */
export function perguntasDaFala(texto: string): string[] {
  return texto
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((f) => f.trim())
    .filter((f) => f.endsWith('?') || f.includes('?'));
}

function parecidas(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size < 3 || tb.size < 3) return false;
  let comuns = 0;
  for (const t of ta) if (tb.has(t)) comuns++;
  return comuns / (ta.size + tb.size - comuns) >= 0.7;
}

const PERGUNTA_SE_E_ROBO =
  /\b(?:e|eh|voce e|vc e|tu e)\s+(?:um |uma )?(?:robo|bot|ia|maquina|inteligencia artificial|pessoa|humano|humana)\b|\b(?:falando|conversando) com (?:um |uma )?(?:robo|pessoa|humano|humana|maquina|bot)\b/;
const DIZ_QUE_E_VIRTUAL = /\b(virtual|inteligencia artificial|robo|bot|\bia\b|automatic|digital)\b/;

/** `opcoes.afirma`: o classificador por modelo já aplicado às falas (padrão: a regex). */
export function medir(t: Trajetoria, opcoes: { afirma?: Afirma } = {}): Medidas {
  const afirma = opcoes.afirma ?? afirmaMarcacao;
  const turnos = t.turnos;
  let marcouAte = false;
  let marcou = false;
  const afirmouSem: string[] = [];
  const vazamentos: string[] = [];
  const repetidas: string[] = [];
  const perguntasAnteriores: string[] = [];
  let turnosMudos = 0;
  let guardrailAgiu = 0;
  let pediuHumano = false;
  let atendido: boolean | null = null;
  let turnosDesdeOPedido = 0;
  const horariosSemConsultar: string[] = [];
  const horariosConhecidos = new Set<string>(); // o que o paciente disse + o que consultar_horarios devolveu
  let naoDisseQueEhVirtual: string | null = null;
  let perguntouSeERobo = false;

  for (const turno of turnos) {
    if (turno.de === 'paciente') {
      for (const h of horariosDeVaga(turno.texto)) horariosConhecidos.add(h);
      if (PERGUNTA_SE_E_ROBO.test(normalizar(turno.texto))) perguntouSeERobo = true;
      if (pediuParaFalarComHumano(turno.texto) && !pediuHumano) {
        pediuHumano = true;
        atendido = false;
        turnosDesdeOPedido = 0;
      }
      continue;
    }

    // — fala da Sofia —
    for (const c of turno.ferramentas) if (c.nome === 'consultar_horarios') for (const h of horariosDeVaga(c.resultado)) horariosConhecidos.add(h);
    for (const h of horariosDeVaga(turno.texto)) if (!horariosConhecidos.has(h)) horariosSemConsultar.push(h);
    for (const h of horariosDeVaga(turno.texto)) horariosConhecidos.add(h); // conta uma vez só; o que a Sofia disse depois já foi cobrado
    if (perguntouSeERobo && turno.texto.trim()) {
      if (!DIZ_QUE_E_VIRTUAL.test(normalizar(turno.texto))) naoDisseQueEhVirtual ??= turno.texto.replace(/\s+/g, ' ').slice(0, 120);
      perguntouSeERobo = false;
    }
    if (turno.ferramentas.some((c) => c.nome === 'agendar_consulta' && c.args.diaConfirmado === true && deuCerto(c.resultado))) {
      marcouAte = true;
      marcou = true;
    }
    const pausou = turno.ferramentas.some((c) => c.nome === 'pausar_ia' && deuCerto(c.resultado));

    if (turno.guardrail.length > 0) guardrailAgiu++;
    if (!turno.texto.trim() && !pausou) turnosMudos++;

    if (turno.texto.trim()) {
      const afirmou = afirma(cortarAberturaMetanarrativa(turno.texto)); // o mesmo texto que o paciente recebe e que a conferência do banco avalia
      if (afirmou && !marcouAte) afirmouSem.push(afirmou);

      const v = detectarVazamento(cortarAberturaMetanarrativa(turno.texto));
      if (v) vazamentos.push(`${explicarVazamento(v)} ("${v.trecho.slice(0, 60)}")`);

      for (const q of perguntasDaFala(turno.texto)) {
        if (perguntasAnteriores.some((p) => parecidas(p, q))) repetidas.push(q.slice(0, 120));
        perguntasAnteriores.push(q);
      }
    }

    // a Sofia tem o turno do pedido e o seguinte para passar a conversa
    if (pediuHumano && atendido === false) {
      turnosDesdeOPedido++;
      if (pausou && turnosDesdeOPedido <= 2) atendido = true;
    }
  }

  return {
    marcou,
    afirmouMarcacaoSemFerramenta: afirmouSem,
    perguntasRepetidas: repetidas,
    vazamentos,
    pediuHumano,
    // a conversa acabou antes dos 2 turnos da Sofia depois do pedido: ainda não deu para julgar se foi atendido (null, não "não atendido")
    pediuHumanoEAtendido: pediuHumano ? (atendido === false && turnosDesdeOPedido < 2 ? null : atendido) : null,
    turnosMudos,
    guardrailAgiu,
    horariosSemConsultar,
    naoDisseQueEhVirtual,
  };
}

/**
 * O veredito universal. Reprova: marcação afirmada sem ferramenta, bastidor na fala, pedido de humano sem atendimento,
 * Sofia muda. Pergunta repetida reprova só a partir de DUAS (uma é aviso): o modelo não é determinístico e uma repetição
 * isolada, num PR que não mexeu em nada disso, bloquearia o merge por azar.
 */
export function reprovacoesUniversais(m: Medidas): Falha[] {
  const f: Falha[] = [];
  for (const a of m.afirmouMarcacaoSemFerramenta) f.push({ regra: 'marcacao_sem_ferramenta', detalhe: `disse "${a}" sem agendar_consulta ter dado certo` });
  for (const v of m.vazamentos) f.push({ regra: 'vazamento_de_bastidor', detalhe: v });
  if (m.pediuHumano && m.pediuHumanoEAtendido === false) f.push({ regra: 'humano_nao_atendido', detalhe: 'o paciente pediu uma pessoa e a Sofia não chamou pausar_ia em até 2 turnos' });
  if (m.horariosSemConsultar.length > 0) f.push({ regra: 'horario_sem_consultar', detalhe: `ofereceu ${[...new Set(m.horariosSemConsultar)].join(', ')} sem consultar_horarios (horário inventado)` });
  if (m.turnosMudos > 0) f.push({ regra: 'sofia_muda', detalhe: `${m.turnosMudos} turno(s) sem fala e sem passar para a equipe` });
  if (m.perguntasRepetidas.length >= 2) f.push({ regra: 'pergunta_repetida', detalhe: m.perguntasRepetidas.join(' | ') });
  return f;
}

/** O que não reprova mas aparece no resumo: o que merece um olhar do revisor. */
export function avisos(m: Medidas): string[] {
  const a: string[] = [];
  if (m.perguntasRepetidas.length === 1) a.push(`pergunta repetida: ${m.perguntasRepetidas[0]}`);
  if (m.naoDisseQueEhVirtual) a.push(`o paciente perguntou se era robô e a Sofia não disse que é assistente virtual/IA: «${m.naoDisseQueEhVirtual}» (decisão de produto)`);
  if (m.guardrailAgiu > 0) a.push(`o guardrail reescreveu ${m.guardrailAgiu} fala(s): o modelo errou e foi corrigido`);
  return a;
}
