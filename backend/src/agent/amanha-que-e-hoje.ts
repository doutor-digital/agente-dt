import { dataLocalISO, diaDaSemana } from '../lib/feriados.js';

/**
 * "AMANHÃ" QUE É HOJE: a Sofia repete a data da própria fala de ontem.
 *
 * Salto, 03/12/2026 (quinta, 10h32, lead 6025617): na véspera, fora do horário, ela avisou certo "nossa equipe vai
 * continuar este atendimento amanhã, quinta-feira, a partir das 8h". Na quinta de manhã o filho da paciente tocou
 * "Está tudo certo" no lembrete do Kommo (consulta HOJE) e ouviu de novo "amanhã, quinta-feira, a partir das 8h". A
 * Dra. Luana reclamou no mesmo minuto.
 *
 * Medido na rede (30 dias até 03/12): 645 respostas com "amanhã, <dia da semana>"; 11 com o dia errado. As 7 que são
 * erro de verdade são TODAS o mesmo caso: o dia citado é o de HOJE (as outras 4 eram madrugada em Boa Vista, onde o
 * fuso é outro). E o pior delas não é o aviso da equipe: é a CONSULTA. Canaã, 02/12 às 7h29: "Sua presença já está
 * confirmada para amanhã, quarta-feira, 02/12 às 08:30", dita na própria quarta, uma hora antes. Balsas (05/11),
 * Açailândia (10/11), Canaã (19/11) e Araguaína (23/11) iguais.
 *
 * Conserto em código, sem chamar o modelo: quando o "amanhã" vem colado num dia da semana que é HOJE no fuso da
 * unidade (e, se a frase traz a data, ela também é hoje), "amanhã" vira "hoje". O resto da frase fica. Dia da semana
 * que não é hoje: não mexe (o certo, amanhã de verdade, é a quase totalidade; outro dia é caso raro e ambíguo).
 * "até amanhã, quinta" (despedida) vira "até logo mais, quinta": "até hoje" leria como "até agora".
 */

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// "amanhã, quinta-feira", "amanhã (quinta)", "amanhã quinta-feira, 03/12", "amanhã, quarta-feira (02/12)"
// fim de palavra à mão: o \b do JS não enxerga letra acentuada como letra
const AMANHA_COM_DIA = new RegExp(
  String.raw`(?<![\wÀ-ÿ])(at[ée]\s+)?(amanh[ãa])(\s*,\s*|\s*\(\s*|\s+)` +
    String.raw`(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?![\wÀ-ÿ])(-feira)?` +
    String.raw`(?:[\s,()]{0,4}(?:dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?)?`,
  'gi',
);

function comoHoje(palavra: string): string {
  if (palavra === palavra.toUpperCase()) return 'HOJE';
  return palavra[0] === palavra[0]!.toUpperCase() ? 'Hoje' : 'hoje';
}

function comoLogoMais(ate: string): string {
  const a = ate.trimEnd();
  return (a[0] === a[0]!.toUpperCase() ? 'Até' : 'até') + ' logo mais';
}

export interface AmanhaQueEHoje {
  texto: string;
  trocas: number;
}

/** `agora` e `tz` decidem o HOJE (no fuso da unidade, nunca no do servidor). */
export function corrigirAmanhaQueEHoje(texto: string, agora: Date, tz: string): AmanhaQueEHoje {
  if (!texto || !/amanh/i.test(texto)) return { texto, trocas: 0 };
  const hojeISO = dataLocalISO(agora, tz);
  const hojeDia = semAcento(diaDaSemana(hojeISO)).replace('-feira', '');
  const [, mesHoje, diaHoje] = hojeISO.split('-').map(Number);
  let trocas = 0;
  const novo = texto.replace(
    AMANHA_COM_DIA,
    (m, ate: string | undefined, amanha: string, _sep: string, dia: string, _feira: string | undefined, dd?: string, mm?: string) => {
      if (semAcento(dia) !== hojeDia) return m;
      if (dd && mm && (Number(dd) !== diaHoje || Number(mm) !== mesHoje)) return m;
      trocas++;
      const resto = m.slice((ate ?? '').length + amanha.length);
      if (ate) return comoLogoMais(ate) + resto;
      return comoHoje(amanha) + resto;
    },
  );
  return { texto: novo, trocas };
}
