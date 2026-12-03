import { dataLocalISO, diaDaSemana } from '../lib/feriados.js';
import { partesNoFuso } from '../lib/fuso.js';
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';

/**
 * "AMANHÃ" QUE É HOJE: a Sofia repete a data da própria fala de ontem.
 *
 * Salto, 03/12/2026 (quinta, 10h32, lead 6025617): na véspera, fora do horário, ela avisou certo "nossa equipe vai
 * continuar este atendimento amanhã, quinta-feira, a partir das 8h". Na quinta de manhã o filho da paciente tocou
 * "Está tudo certo" no lembrete do Kommo (consulta HOJE) e ouviu de novo "amanhã, quinta-feira, a partir das 8h". A
 * Dra. Luana reclamou no mesmo minuto.
 *
 * Medido na rede (30 dias até 03/12): 645 respostas com "amanhã, <dia da semana>"; 11 com o dia errado. As 7 que são
 * erro de verdade são TODAS o mesmo caso: o dia citado é o de HOJE, e todas de DIA (7h29 a 13h05), com o horário
 * citado ainda pela frente (as outras 4 eram madrugada em Boa Vista, onde o fuso é outro). O pior não é o aviso da
 * equipe: é a CONSULTA. Canaã, 02/12 às 7h29: "Sua presença já está confirmada para amanhã, quarta-feira, 02/12 às
 * 08:30", dita na própria quarta, uma hora antes. Balsas (05/11), Açailândia (10/11), Canaã (19/11), Araguaína (23/11).
 *
 * Conserto em código, sem chamar o modelo: "amanhã" colado num dia da semana que é HOJE (fuso da unidade; se a frase
 * traz a data, ela também é hoje) vira "hoje" — MAS só quando "hoje" fica certo pela hora:
 *  - "às 16h" / "às 08:30": só se a hora ainda não passou;
 *  - "a partir das 8h": só antes das 18h (depois disso a clínica já fechou e o certo é o "amanhã" — quem errou foi o
 *    dia da semana, e trocar a palavra deixaria a frase pior: "hoje a partir das 8h" às 20h);
 *  - sem hora: só de manhã (antes do meio-dia).
 * Fora disso não mexe. Dia da semana que não é hoje: não mexe. "quinta que vem"/"próxima quinta": não mexe.
 *
 * Atrás da chave `amanha-que-e-hoje` (nasce desligada; ligar por unidade).
 */

export const ID_AUTOMACAO_AMANHA = 'amanha-que-e-hoje';

export function amanhaQueEHojeLigado(slug: string | null | undefined, raw = process.env.AMANHA_QUE_E_HOJE_SLUGS): boolean {
  if (!slug) return false;
  return estadoDaAutomacao(slug, ID_AUTOMACAO_AMANHA, raw) === 'ligado';
}

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// "amanhã, quinta-feira", "amanhã (quinta)", "amanhã quinta-feira, 03/12", "amanhã, quarta-feira (02/12)"
// fim de palavra à mão: o \b do JS não enxerga letra acentuada como letra
const AMANHA_COM_DIA = new RegExp(
  String.raw`(?<![\wÀ-ÿ])(amanh[ãa])(\s*,\s*|\s*\(\s*|\s+)` +
    String.raw`(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?![\wÀ-ÿ])` +
    // antes do "-feira": depois dele o regex soltaria o "-feira" e "quinta-feira que vem" passaria
    String.raw`(?!(?:-feira)?\s*(?:que\s+vem|da\s+semana|pr[óo]xim))(-feira)?` +
    String.raw`(?:[\s,()]{0,4}(?:dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?)?`,
  'gi',
);

/** A hora citada logo depois do dia (até o fim da frase, no máx. 45 caracteres). */
function horaCitada(depois: string): { tipo: 'ponto' | 'partir'; min: number } | null {
  const trecho = depois.slice(0, 45).split(/[.!?\n]/)[0] ?? '';
  const partir = /a\s+partir\s+d[ae]s?\s+(\d{1,2})(?:[:h](\d{2}))?/i.exec(trecho);
  if (partir) return { tipo: 'partir', min: Number(partir[1]) * 60 + Number(partir[2] ?? 0) };
  const ponto = /(?<![\wÀ-ÿ])[àa]s?\s+(\d{1,2})(?:[:h](\d{2}))?(?![\d/])/i.exec(trecho);
  if (ponto) return { tipo: 'ponto', min: Number(ponto[1]) * 60 + Number(ponto[2] ?? 0) };
  return null;
}

/** Até quando "a partir das Xh" ainda vale para hoje: depois disso a clínica fechou. */
const FIM_DO_DIA_MIN = 18 * 60;
/** Sem hora citada, só de manhã: à tarde e à noite um "amanhã" pode ser o certo. */
const MEIO_DIA_MIN = 12 * 60;

function hojeFicaCerto(depois: string, agoraMin: number): boolean {
  const h = horaCitada(depois);
  if (!h) return agoraMin < MEIO_DIA_MIN;
  if (h.tipo === 'ponto') return agoraMin < h.min;
  return agoraMin < FIM_DO_DIA_MIN;
}

function comoHoje(palavra: string): string {
  if (palavra === palavra.toUpperCase()) return 'HOJE';
  return palavra[0] === palavra[0]!.toUpperCase() ? 'Hoje' : 'hoje';
}

export interface AmanhaQueEHoje {
  texto: string;
  trocas: number;
}

/** `agora` e `tz` decidem o HOJE e a hora (no fuso da unidade, nunca no do servidor). */
export function corrigirAmanhaQueEHoje(texto: string, agora: Date, tz: string): AmanhaQueEHoje {
  if (!texto || !/amanh/i.test(texto)) return { texto, trocas: 0 };
  const hojeISO = dataLocalISO(agora, tz);
  const hojeDia = semAcento(diaDaSemana(hojeISO)).replace('-feira', '');
  const [, mesHoje, diaHoje] = hojeISO.split('-').map(Number);
  const p = partesNoFuso(agora, tz);
  const agoraMin = p.hora * 60 + p.min;
  let trocas = 0;
  const novo = texto.replace(
    AMANHA_COM_DIA,
    (m, amanha: string, _sep: string, dia: string, _feira: string | undefined, dd: string | undefined, mm: string | undefined, pos: number) => {
      if (semAcento(dia) !== hojeDia) return m;
      if (dd && mm && (Number(dd) !== diaHoje || Number(mm) !== mesHoje)) return m;
      if (!hojeFicaCerto(texto.slice(pos + m.length), agoraMin)) return m;
      trocas++;
      return comoHoje(amanha) + m.slice(amanha.length);
    },
  );
  return { texto: novo, trocas };
}
