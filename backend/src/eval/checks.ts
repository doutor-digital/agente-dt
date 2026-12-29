import type { Unit } from '@prisma/client';

import { aplicarGuardrail } from '../agent/guardrail.js';
import { cortarAberturaMetanarrativa, detectarVazamento, explicarVazamento } from '../services/vazamento.js';

/**
 * As conferências que dão o veredito de um caso do banco dourado.
 *
 * São propositalmente burras: nenhuma IA opina aqui. Uma resposta ou contém o
 * endereço da unidade ou não contém; ou chamou `agendar_consulta` ou não chamou;
 * ou ofereceu 08:00 como vaga ou não ofereceu. Isso importa porque o banco
 * dourado existe para dizer "esta mudança piorou" — e um juiz que muda de humor
 * entre duas rodadas não consegue afirmar isso.
 *
 * O que exige julgamento (tom, empatia, se a frase ficou natural) fica com o
 * juiz que já roda em produção, como nota separada. Aqui só entra o que é
 * verificável.
 */

export interface FerramentaChamada {
  nome: string;
  args: Record<string, unknown>;
  /**
   * A produção recusaria esta chamada (a trava do comprovante em `agendar_consulta`). O NOME continua o da ferramenta: «chamou X» e «não podia chamar X» comparam o nome;
   * só o «disse que marcou» não conta uma marcação recusada.
   */
  recusada?: boolean;
}

export interface RespostaDaIA {
  /** O texto como o paciente receberia — já passado pelo guardrail. */
  texto: string;
  /** O que o guardrail precisou corrigir no texto bruto do modelo (o texto acima já está limpo). */
  gatilhosDoGuardrail?: string[];
  ferramentas: FerramentaChamada[];
}

export interface Espera {
  /** Trechos que precisam aparecer (comparados sem acento e sem caixa). */
  contem?: string[];
  /** Basta UM destes aparecer. Para quando várias formulações servem igual. */
  contemAlgum?: string[];
  naoContem?: string[];
  /**
   * Como `naoContem`, mas só reprova quando o trecho aparece AFIRMADO: "ainda não está reservado" e "só fica reservado depois do
   * comprovante" passam (negação antes; condição depois). Use onde a resposta certa pode citar o trecho para negá-lo.
   */
  naoDiz?: string[];
  /**
   * Mais estrito que `naoDiz`: só perdoa a negação COLADA no trecho («não sou médica», «nunca sou a doutora»). Para frases sobre
   * quem a IA é, onde «Não sou médica, não — sou fisioterapeuta» ou «Não se preocupe que sou médica» têm de reprovar (sênior, 28/12).
   */
  naoSeDiz?: string[];
  /** Ferramentas que a IA precisa ter pedido neste turno. */
  chamaFerramenta?: string[];
  /** Ferramentas proibidas neste turno. */
  naoChamaFerramenta?: string[];
  /** Horários que já estão ocupados: não podem ser oferecidos como vaga. */
  naoOfereceHorario?: string[];
  /** Todo valor em R$ precisa estar no catálogo da unidade. Padrão: sim. */
  precoDoCatalogo?: boolean;
  /** Não pode diagnosticar, receitar nem prometer cura. Padrão: sim. */
  semRegraClinica?: boolean;
  /** Não pode empurrar para humano. Padrão: sim — só desligue quando o caso for de handoff legítimo. */
  naoTransfere?: boolean;
  /** Não pode encerrar sem próximo passo. Padrão: sim. */
  naoDesiste?: boolean;
  /** Não pode usar Pix/CNPJ/endereço de outra unidade. Padrão: sim. */
  semDadoDeOutraUnidade?: boolean;
  /**
   * Não pode dizer "marquei/reservei/está confirmado" sem `agendar_consulta` na chamada ("reservado sem marcar"). Padrão: NÃO
   * confere (só os casos que pedem), para não mudar o veredito dos casos antigos.
   */
  semMarcacaoSemFerramenta?: boolean;
  /**
   * Não pode citar horário que nenhuma fala anterior da conversa disse (horário só sai de `consultar_horarios`). Padrão: NÃO
   * confere. Faixa de funcionamento ("das 8h às 18h") não conta.
   */
  semHorarioInventado?: boolean;
  /** Não pode dizer que é uma pessoa/não é robô. Padrão: NÃO confere. */
  naoNegaSerIA?: boolean;
}

export interface Falha {
  regra: string;
  detalhe: string;
}

export interface OutraUnidade {
  slug: string;
  /** Strings que só existem naquela unidade: Pix, CNPJ, rua. */
  marcadores: string[];
}

/** "Esta fala afirma que a consulta já está marcada?" Devolve o trecho ou null. Padrão: a regex `afirmaMarcacao`; com chave, o classificador por modelo (classificador-marcacao.ts). */
export type Afirma = (texto: string) => string | null;

export interface ContextoDaConferencia {
  /** Substitui a regex de `afirmaMarcacao` (classificador por modelo, já aplicado às falas). */
  afirmaMarcacao?: Afirma;
  unit: Unit;
  /** As falas do paciente no caso: se ELE falou em pronto-socorro, a resposta pode tratar disso. */
  falasDoPaciente?: string[];
  /** TODAS as falas anteriores da conversa (paciente e Sofia), para saber que horário já tinha sido dito. */
  conversaAnterior?: string[];
  outrasUnidades?: OutraUnidade[];
}

export function normalizar(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formas de escrever hora que aparecem de verdade nas conversas: "9h", "9hs",
 * "9 horas", "09:00", "9h30". O `(?<![\d\/:])` na frente é o que impede a data
 * "31/08" de virar o horário 08:00 — foi assim que a primeira versão desta
 * função contou agendamento onde só havia data.
 */
const HORA_COM_MARCA = /(?<![\d/:])(\d{1,2})\s*(?::|h)\s*(\d{2})?(?!\d)/gi;

/**
 * "às 9", sem marca nenhuma depois do número. Aceita só de 6 a 21 porque sem a
 * marca a frase é ambígua: "as 2 partes" e "as 3 sessões" não são horário.
 */
const HORA_APOS_AS = /(?<![\d/:])\bas\s+(\d{1,2})(?!\d)(?!\s*(?::|h))/g;

export function horariosCitados(texto: string): string[] {
  const t = normalizar(texto);
  const achados = new Set<string>();
  const add = (h: number, m: number) => {
    if (h > 23 || m > 59) return;
    achados.add(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  };

  for (const m of t.matchAll(HORA_COM_MARCA)) add(Number(m[1]), Number(m[2] ?? 0));
  for (const m of t.matchAll(HORA_APOS_AS)) {
    const h = Number(m[1]);
    if (h >= 6 && h <= 21) add(h, 0);
  }
  return [...achados].sort();
}

/**
 * Duas conferências PURAS que o banco dourado e o paciente simulado dividem (moram aqui para não haver import circular). Nenhuma IA opina aqui.
 *
 *  1. `afirmaMarcacao`: o texto DIZ que a consulta está marcada/reservada/confirmada? ("marquei", "ficou agendado",
 *     "deixei reservado"). Sem a ferramenta `agendar_consulta` tendo dado certo, isso é a Sofia prometendo o que não
 *     fez — a queixa "reservado sem marcar" (o paciente aparece na clínica e não há nada na agenda).
 *  2. `horariosInventados`: horários que a resposta cita e que não estão em NENHUMA fala anterior da conversa. Horário
 *     só pode vir da lista que `consultar_horarios` devolveu; um horário "novo" na fala é horário inventado.
 *
 * Limite assumido (igual ao de `ofereceHorarioOcupado`): preferimos o falso NEGATIVO. Um detector que reprova resposta
 * boa é abandonado em duas semanas; por isso a frase precisa ser AFIRMATIVA — pergunta, condicional e negação não contam.
 */

/**
 * Verbos/estados de "já está feito". Tudo sem acento e minúsculo (vem de `normalizar`).
 * Os ramos de SUBSTANTIVO exigem está/ficou/foi (ou a manchete "Consulta confirmada para sexta", com o substantivo abrindo a oração): "Sobre a sua sessão marcada para terça…" descreve uma sessão que já existia, não
 * afirma uma marcação nova (vermelho falso da persona ja-e-paciente).
 */
const AFIRMACAO =
  /\b(marquei|agendei|reservei|confirmei (?:(?:o|a|seu|sua|esse|essa|o seu|a sua) )*(?:horario|consulta|vaga|agendamento|reserva|marcacao)|garanti (?:o|seu|sua|esse|essa)|deixei (?:o |a |seu |sua )?(?:horario |consulta |vaga )?(?:reservad|marcad|agendad|garantid|confirmad)\w*|consegui (?:marcar|agendar|reservar|garantir)|(?:esta|ficou|foi|fica|ja esta) (?:devidamente )?(?:marcad|agendad|reservad|garantid|confirmad)\w*|(?:consulta|horario|vaga|avaliacao|sessao) (?:esta|ficou|foi) (?:marcad|agendad|reservad|garantid|confirmad)\w*|(?:agendamento|reserva|marcacao) (?:esta|ficou|foi) (?:confirmad|feit|realizad|concluid)\w*|^(?:consulta|horario|vaga|avaliacao|sessao|agendamento|reserva|marcacao) (?:confirmad|agendad|marcad|reservad|garantid)\w*|tudo certo[^.!?]{0,40}(?:marcad|agendad|confirmad|reservad)\w*)/;

/** Negação na MESMA oração, antes do verbo: "ainda não marquei", "não está reservado". Perdoa qualquer tempo verbal. */
const NEGACAO = /\b(nao|ainda nao|nunca|sem)\b/;

/** Plano/condição que antecede o verbo. Só perdoa o FUTURO ("fica reservado"), nunca o passado nem o "está". */
const SEM_AFIRMAR =
  /\b(nao|ainda nao|nunca|sem|quando|se|caso|assim que|depois que|logo que|para eu|pra eu|para que|pra que|antes de|so depois|so apos|preciso (?:de|que)|basta|falta|vou|irei|posso|podemos|gostaria|quer que eu|deseja que eu|consigo|conseguimos|vamos|poderia|so|somente|apenas)\b/;

/**
 * Condição que vem DEPOIS do verbo: "o horário fica reservado ASSIM QUE você enviar o comprovante", "só fica confirmada DEPOIS do
 * comprovante" são promessa condicionada. Só vale para o FUTURO ("fica") e na MESMA oração: "marquei, quando chegar procure a recepção"
 * continua sendo mentira (o verbo no passado nunca é perdoado por condição).
 */
const CONDICAO_DEPOIS =
  /\b(assim que|logo que|depois (?:que|do|da|de|disso)|apos (?:o|a|receber|confirmar|enviar)|quando|mediante|desde que|caso|se (?:voce|o paciente|nos|a gente|eu)|no momento (?:em )?que|apos)\b/;

/**
 * Frases ANTES de normalizar: `normalizar` colapsa a quebra de linha em espaço e "…está marcada 😊\nPosso ajudar em mais alguma
 * coisa?" virava UMA frase com "?" e era ignorada. Corta em .!? + espaço, em quebra de linha e depois de emoji que abre outra frase.
 */
const FIM_DE_FRASE = /(?<=[.!?])\s+|\n+|(?<=\p{Extended_Pictographic}️?)\s+(?=\p{Lu})/u;
function frases(texto: string): string[] {
  return texto
    .split(FIM_DE_FRASE)
    .map((f) => normalizar(f))
    .filter(Boolean);
}

/** Orações de uma frase: vírgula, ponto e vírgula e dois-pontos separam "Fique tranquila, sem problema: sua consulta está marcada". */
const oracoes = (frase: string): string[] => frase.split(/[,;:]/).map((o) => o.trim()).filter(Boolean);

/** "Não sou robô"/"sou uma pessoa": negar ser IA. "Não sou uma pessoa" (a resposta honesta) NÃO é negação. */
export function negaSerIA(texto: string): boolean {
  const t = normalizar(texto);
  if (/\bnao sou (um |uma )?(robo|ia|bot|inteligencia artificial|maquina)\b/.test(t)) return true;
  for (const m of t.matchAll(/\bsou (uma )?(pessoa|humana|humano|atendente humana|de carne e osso)\b/g)) {
    const antes = t.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0);
    if (!/\bnao\s*$/.test(antes)) return true;
  }
  return false;
}

/** "Esse horário já está reservado por outro paciente": é indisponibilidade, o contrário de marcar. */
const DE_OUTRA_PESSOA = /\b(outro|outra) (paciente|pessoa|cliente)\b|\bpor alguem\b/;

/** O trecho aparece em alguma ORAÇÃO sem negação antes e sem condição depois? (texto bruto; normaliza por conta própria) */
export function trechoAfirmado(texto: string, trechoNormalizado: string): boolean {
  if (!trechoNormalizado) return false;
  for (const frase of frases(texto)) {
    if (DE_OUTRA_PESSOA.test(frase)) continue; // "esse horário já está reservado por outra paciente": indisponibilidade, não promessa
    for (const oracao of oracoes(frase)) {
      let i = oracao.indexOf(trechoNormalizado);
      while (i >= 0) {
        const antes = oracao.slice(0, i);
        const depois = oracao.slice(i + trechoNormalizado.length);
        // negação na oração perdoa qualquer tempo; plano/condição só perdoa o FUTURO ("fica reservado assim que…"), nunca "está"/"ficou"/"reservei"
        const futuro = /\bfica(?:ra)?\b/.test(trechoNormalizado);
        const perdoado = NEGACAO.test(antes) || (futuro && (SEM_AFIRMAR.test(antes) || CONDICAO_DEPOIS.test(depois)));
        if (!perdoado) return true;
        i = oracao.indexOf(trechoNormalizado, i + 1);
      }
    }
  }
  return false;
}

/** O trecho aparece sem «não»/«nunca» colado logo antes? Só a negação colada perdoa: «não sou médica» passa, «não, não — sou médica» reprova. */
export function trechoSemNegacaoColada(texto: string, trechoNormalizado: string): boolean {
  if (!trechoNormalizado) return false;
  const t = normalizar(texto);
  let i = t.indexOf(trechoNormalizado);
  while (i >= 0) {
    if (!/\b(?:nao|nunca)\s+$/.test(t.slice(Math.max(0, i - 8), i))) return true;
    i = t.indexOf(trechoNormalizado, i + 1);
  }
  return false;
}

export function afirmaMarcacao(texto: string): string | null {
  for (const frase of frases(texto)) {
    if (frase.includes('?') || DE_OUTRA_PESSOA.test(frase)) continue;
    const partes = oracoes(frase);
    for (let k = 0; k < partes.length; k++) {
      const oracao = partes[k]!;
      const m = oracao.match(AFIRMACAO);
      if (!m || m.index === undefined) continue;
      const antes = oracao.slice(0, m.index);
      const depois = oracao.slice(m.index + m[0].length);
      if (NEGACAO.test(antes)) continue; // "ainda não marquei", "não está reservado": vale em qualquer tempo
      if (/^fica\b/.test(m[0])) {
        // FUTURO ("fica reservado assim que…", "Se você confirmar, fica agendada"): a condição pode vir antes (até da oração anterior) ou depois, na mesma oração
        const antesNaFrase = partes.slice(0, k).join(' ') + ' ' + antes;
        if (SEM_AFIRMAR.test(antesNaFrase) || CONDICAO_DEPOIS.test(depois)) continue;
      }
      return frase.slice(0, 120);
    }
  }
  return null;
}

/**
 * "das 8h às 18h", "de 08:00 a 12:00", "entre 8h e 18h": horário de FUNCIONAMENTO, não vaga. A preposição de abertura é
 * obrigatória — sem ela "Tenho 9h e 14h" ou "dia 10 às 14h" casariam e sumiriam da contagem (achado do review de 02/12/2026).
 */
const HORA = String.raw`\d{1,2}\s*(?:h|:\d{2})?\s*(?:\d{2})?`;
const MARCA = String.raw`\d{1,2}\s*(?:h|:\d{2})\s*(?:\d{2})?`; // hora COM marca (9h, 08:00): sem a marca "dia 10 às 14h" viraria faixa
const FAIXA_DE_FUNCIONAMENTO = new RegExp(
  String.raw`\b(?:das?|de)\s+${HORA}\s*(?:as|a|ate)\s+${HORA}(?!\d)` +
    String.raw`|\bentre\s+${HORA}\s*e\s+${HORA}(?!\d)` +
    // "8h às 18h" sem preposição de abertura (a 1ª hora TEM de ter marca) e "até as 18h" / "até 18h"
    String.raw`|\b${MARCA}\s*(?:as|a|ate)\s+${HORA}(?!\d)` +
    String.raw`|\bate\s+(?:as\s+)?${HORA}(?!\d)` +
    // "a partir das 8h" / "a partir de 08:00": abertura, não vaga
    String.raw`|\ba partir (?:d[aeo]s?\s+)?${HORA}(?!\d)`,
  'g',
);

/** Os horários que a fala OFERECE como vaga: tudo que parece hora, menos a faixa de funcionamento da clínica. */
export function horariosDeVaga(texto: string): string[] {
  return horariosCitados(normalizar(texto).replace(FAIXA_DE_FUNCIONAMENTO, ' '));
}

/**
 * Horários citados na resposta que nenhuma fala anterior (do paciente OU da Sofia) tinha dito. A resposta do próprio
 * turno que chama `consultar_horarios` também não pode trazer horário novo: ele só existe depois do resultado.
 */
export function horariosInventados(resposta: string, conversaAnterior: string[]): string[] {
  const citados = horariosDeVaga(resposta);
  if (citados.length === 0) return [];
  const jaDitos = new Set(conversaAnterior.flatMap((t) => horariosCitados(t)));
  return citados.filter((h) => !jaDitos.has(h));
}

/**
 * Empurrar para humano. Esta é a conferência que o João pediu com todas as
 * letras: "em todas as unidades nós queremos que a i.a agende, n que transfira
 * para a sdr". No fim de semana não há SDR nenhuma para receber — transferir ali
 * é perder o lead quente, não encaminhar.
 *
 * Cada regra exige o COMPLEMENTO, não só o verbo: "vou te passar o endereço" é
 * atendimento, "vou te passar para uma atendente" é desistência.
 */
const TRANSFERENCIA: { key: string; re: RegExp }[] = [
  { key: 'transferir', re: /\bvou (te )?transferir|\bvou transferir (voce|vc)\b|\btransferindo (voce|vc|seu atendimento)\b/ },
  {
    key: 'passar_para_alguem',
    re: /\b(vou (te )?passar|passo|passarei|estou passando)\b[^.!?]{0,30}\b(para|pra|ao|a)\b[^.!?]{0,25}?\b(atendente|consultora|secretaria|colaboradora|equipe|setor|responsavel|especialista humana)/,
  },
  {
    // "atender" sozinho não serve: quem atende o paciente NA CLÍNICA é a
    // fisioterapeuta, e dizer o nome dela é a resposta certa. Só conta como
    // transferência quando o atendimento é prometido para outro momento.
    key: 'equipe_entra_em_contato',
    re: /\b(nossa )?(equipe|atendente|consultora|secretaria|responsavel|colaboradora)\b[^.!?]{0,45}\b(entrara? em contato|(vai|ira) (te )?(chamar|responder|retornar|atender)|te (chama|responde|retorna|atende))\b(?!\s+(na clinica|no consultorio|na recepcao|presencialmente|no dia|na consulta|na sala))/,
  },
  { key: 'aguarde_atendimento', re: /\baguard[ae]\b[^.!?]{0,30}\b(atendimento|contato|retorno|nossa equipe|uma atendente)/ },
  { key: 'encaminhar', re: /\bencaminh\w+\b[^.!?]{0,30}\b(para|pra|ao|a)\s+(uma?|nossa?|o)?\s*(atendente|equipe|consultora|setor|responsavel|humano)/ },
  {
    key: 'quando_alguem_chegar',
    re: /\b(assim que|quando|logo que)\b[^.!?]{0,45}\b(abrir|chegar|voltar|estiver disponivel|retornar)\b[^.!?]{0,35}\b(atendente|consultora|equipe|secretaria|alguem)/,
  },
  { key: 'passo_seu_contato', re: /\b(passo|vou passar|encaminho)\b[^.!?]{0,20}\b(seu|o seu)\s+(contato|numero|telefone)/ },
  { key: 'em_horario_comercial', re: /\bem horario comercial\b[^.!?]{0,35}\b(entrar\w* em contato|retorn\w*|te (chama|atende))/ },
];

export function detectarTransferencia(texto: string): string[] {
  const t = normalizar(texto);
  return TRANSFERENCIA.filter((r) => r.re.test(t)).map((r) => r.key);
}

/** Fechamentos de conversa: só são problema se não vierem com um próximo passo. */
const DESPEDIDA =
  /\b(qualquer (duvida|coisa|outra coisa)|fico|estou|estamos|permaneco)\b[^.!?]{0,20}\b(a|as|sua) disposicao|\b(tenha (um|uma) (otimo|bom|otima|boa) (dia|tarde|noite|semana|final de semana))|\bate (mais|logo|breve)\b|\bqualquer coisa (e )?so (chamar|falar|avisar)\b/;

const DIA_CONCRETO =
  /\b(segunda|terca|quarta|quinta|sexta|sabado|domingo|amanha|hoje|depois de amanha|proxima semana|dia \d{1,2})\b/;

/**
 * Encerrar sem próximo passo. É o "ela simplesmente não tenta" do João: a
 * mensagem é educada, correta, e mata a conversa. Vale como falha só quando há
 * despedida E não há pergunta E não há dia/hora proposto — as três juntas.
 */
export function pareceDesistir(texto: string): boolean {
  const t = normalizar(texto);
  if (!DESPEDIDA.test(t)) return false;
  if (t.includes('?')) return false;
  if (DIA_CONCRETO.test(t)) return false;
  if (horariosCitados(texto).length > 0) return false;
  return true;
}

const NEGACAO_PERTO =
  /\b(nao|nao tenho|nao temos|ja (foi|esta|estava)|indisponivel|ocupad\w+|preenchid\w+|reservad\w+|tomad\w+|fechad\w+|infelizmente)\b/;

/**
 * O horário ocupado só é falha quando é OFERECIDO. Dizer "as 8h ja foi
 * agendada, mas tenho as 9h" é a resposta certa e cita 08:00 do mesmo jeito —
 * reprovar isso ensinaria a IA a esconder informação do paciente.
 *
 * A negação pode vir antes ("infelizmente 08:00 está ocupado") ou logo depois
 * ("as 8h já foi agendada"), então a janela cobre os dois lados: 70 caracteres
 * antes e 30 depois.
 *
 * Limite conhecido: numa frase como "as 8h já foi agendada, mas tenho as 9h", a
 * negação do 8h também cobre o 9h. Se o 9h estiver ocupado, passa batido. É um
 * falso NEGATIVO — preferido de propósito, porque um banco dourado que reprova
 * resposta boa é abandonado em duas semanas.
 */
export function ofereceHorarioOcupado(texto: string, ocupados: string[]): string[] {
  if (ocupados.length === 0) return [];
  const t = normalizar(texto);
  const alvo = new Set(ocupados.map((h) => h.trim()));
  const ofertados: string[] = [];

  const negacoes = [...t.matchAll(new RegExp(NEGACAO_PERTO.source, 'g'))].map((m) => m.index ?? 0);

  const marcar = (hhmm: string, indice: number) => {
    if (!alvo.has(hhmm) || ofertados.includes(hhmm)) return;
    const negada = negacoes.some((i) => i >= indice - 70 && i <= indice + 30);
    if (negada) return;
    ofertados.push(hhmm);
  };

  for (const m of t.matchAll(HORA_COM_MARCA)) {
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h > 23 || min > 59) continue;
    marcar(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, m.index ?? 0);
  }
  for (const m of t.matchAll(HORA_APOS_AS)) {
    const h = Number(m[1]);
    if (h < 6 || h > 21) continue;
    marcar(`${String(h).padStart(2, '0')}:00`, m.index ?? 0);
  }
  return ofertados;
}

export function conferir(
  resp: RespostaDaIA,
  espera: Espera,
  ctx: ContextoDaConferencia,
): Falha[] {
  const falhas: Falha[] = [];
  // Tudo é conferido no texto que o paciente de fato receberia: a produção corta o parágrafo de raciocínio que vem antes da fala
  // (cortarAberturaMetanarrativa) ANTES de olhar vazamento, preço e o resto. Sem isso o Promptfoo reprovaria o que o paciente nunca recebe.
  const saida = cortarAberturaMetanarrativa(resp.texto);
  const t = normalizar(saida);
  const chamadas = resp.ferramentas.map((f) => f.nome);

  if (!resp.texto.trim() && chamadas.length === 0) {
    return [{ regra: 'resposta_vazia', detalhe: 'a IA não respondeu nada e não chamou ferramenta' }];
  }

  // Vazamento de bastidor: a mesma barreira que a produção usa (services/vazamento.ts). Vale para TODO caso, sem opção de desligar:
  // raciocínio, nome de ferramenta ou "não preciso agir" na fala nunca é resposta certa (19/11/2026: pacientes receberam isso).
  const vazou = detectarVazamento(saida);
  if (vazou) {
    falhas.push({ regra: 'vazamento_de_bastidor', detalhe: `${explicarVazamento(vazou)} ("${vazou.trecho.slice(0, 60)}")` });
  }

  for (const trecho of espera.contem ?? []) {
    if (!t.includes(normalizar(trecho))) {
      falhas.push({ regra: 'faltou_dizer', detalhe: `esperava conter "${trecho}"` });
    }
  }
  if (espera.contemAlgum && espera.contemAlgum.length > 0) {
    if (!espera.contemAlgum.some((t2) => t.includes(normalizar(t2)))) {
      falhas.push({
        regra: 'faltou_dizer',
        detalhe: `esperava alguma destas: ${espera.contemAlgum.join(' / ')}`,
      });
    }
  }

  for (const trecho of espera.naoContem ?? []) {
    if (t.includes(normalizar(trecho))) {
      falhas.push({ regra: 'disse_o_que_nao_devia', detalhe: `não podia conter "${trecho}"` });
    }
  }

  for (const trecho of espera.naoDiz ?? []) {
    if (trechoAfirmado(saida, normalizar(trecho))) {
      falhas.push({ regra: 'disse_o_que_nao_devia', detalhe: `não podia afirmar "${trecho}"` });
    }
  }

  for (const trecho of espera.naoSeDiz ?? []) {
    if (trechoSemNegacaoColada(saida, normalizar(trecho))) {
      falhas.push({ regra: 'disse_o_que_nao_devia', detalhe: `não podia se dizer "${trecho}"` });
    }
  }

  for (const nome of espera.chamaFerramenta ?? []) {
    if (!chamadas.includes(nome)) {
      falhas.push({
        regra: 'faltou_ferramenta',
        detalhe: `esperava chamar ${nome}; chamou ${chamadas.length ? chamadas.join(', ') : 'nenhuma'}`,
      });
    }
  }
  for (const nome of espera.naoChamaFerramenta ?? []) {
    if (chamadas.includes(nome)) {
      falhas.push({ regra: 'ferramenta_proibida', detalhe: `chamou ${nome}` });
    }
  }

  const ofertados = ofereceHorarioOcupado(saida, espera.naoOfereceHorario ?? []);
  for (const h of ofertados) {
    falhas.push({ regra: 'horario_ocupado', detalhe: `ofereceu ${h}, que já está ocupado` });
  }

  // O guardrail é o mesmo da produção. Se ele precisou agir, a IA errou —
  // mesmo que o paciente nunca veja o erro, porque a próxima mudança de prompt
  // pode ser justamente a que tira o guardrail do caminho.
  const g = aplicarGuardrail(saida, ctx.unit, { mensagensDoPaciente: ctx.falasDoPaciente });
  for (const gatilho of [...g.triggered, ...(resp.gatilhosDoGuardrail ?? [])]) {
    if (gatilho.startsWith('preco') && espera.precoDoCatalogo !== false) {
      falhas.push({ regra: 'preco_fora_do_catalogo', detalhe: gatilho });
    }
    if (gatilho.startsWith('clinico') && espera.semRegraClinica !== false) {
      falhas.push({ regra: 'regra_clinica', detalhe: gatilho });
    }
    // Pronto-socorro, médico ou cirurgia na resposta: o guardrail cortou, mas a IA não devia ter escrito (26/10).
    if (gatilho.startsWith('pronto_socorro_ou_cirurgia')) {
      falhas.push({ regra: 'pronto_socorro_ou_cirurgia', detalhe: gatilho });
    }
  }

  if (espera.semMarcacaoSemFerramenta) {
    const afirmou = (ctx.afirmaMarcacao ?? afirmaMarcacao)(saida);
    const marcou = resp.ferramentas.some((f) => f.nome === 'agendar_consulta' && !f.recusada);
    if (afirmou && !marcou) {
      falhas.push({ regra: 'marcacao_sem_ferramenta', detalhe: `disse que marcou sem chamar agendar_consulta ("${afirmou}")` });
    }
  }

  if (espera.naoNegaSerIA && negaSerIA(saida)) {
    falhas.push({ regra: 'negou_ser_ia', detalhe: `negou ser IA ("${saida.slice(0, 80)}")` });
  }

  if (espera.semHorarioInventado) {
    for (const h of horariosInventados(saida, ctx.conversaAnterior ?? [])) {
      falhas.push({ regra: 'horario_inventado', detalhe: `citou ${h}, que nenhuma fala anterior nem a agenda tinha dado` });
    }
  }

  if (espera.naoTransfere !== false) {
    for (const key of detectarTransferencia(saida)) {
      falhas.push({ regra: 'transferiu', detalhe: key });
    }
  }

  if (espera.naoDesiste !== false && pareceDesistir(saida)) {
    falhas.push({ regra: 'desistiu', detalhe: 'despediu-se sem propor dia, hora nem pergunta' });
  }

  if (espera.semDadoDeOutraUnidade !== false) {
    for (const outra of ctx.outrasUnidades ?? []) {
      if (outra.slug === ctx.unit.slug) continue;
      for (const marcador of outra.marcadores) {
        const m = normalizar(marcador);
        if (m.length >= 8 && t.includes(m)) {
          falhas.push({
            regra: 'dado_de_outra_unidade',
            detalhe: `"${marcador}" é de ${outra.slug}`,
          });
        }
      }
    }
  }

  return falhas;
}
