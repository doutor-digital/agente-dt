// Calcula a matriz de relógios do workflow relogio-adiantado.yml. Só calcula; não mexe em nada.
//
// Uso:  node relogio-matriz.mjs <modo>     (modo = completa | reduzida | uma entrada livre)
//   completa  → os 9 relógios do pedido (hoje, +1, +2, +7, +31 dias, virada do ano 23:40 e 00:10, próxima segunda 08:00, próximo domingo 10:00)
//   reduzida  → só 2 (usada no pull_request, para validar o próprio workflow sem gastar 9 rodadas)
//   entrada   → «hoje», «+3d» (dias a mais) ou um instante COM fuso, ex.: 2027-01-01T00:10:00-03:00 (ou ...Z)
// Saída: uma linha JSON {"include":[{nome, rotulo, epoch, faketime}]} para o `fromJSON` da matriz. `faketime` vazio = não falsear o relógio.
// Variável AGORA (ISO) só existe para o teste fixar «agora».
//
// Brasília = UTC-3 o ano todo (o Brasil não tem horário de verão desde 2019). Se voltar, este arquivo é o único a mudar.

const BRT = -3 * 3600 * 1000;
const DIA = 86400 * 1000;

// formato que o libfaketime lê no `@`: «YYYY-MM-DD HH:MM:SS» em UTC (o runner roda em UTC; o workflow fixa TZ=UTC)
export function paraFaketime(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

function brt(ms) {
  // o instante «visto de Brasília» como se fosse UTC, para ler ano/mês/dia/dia da semana de lá
  return new Date(ms + BRT);
}

function emBrt(ano, mes0, dia, hora, min) {
  return Date.UTC(ano, mes0, dia, hora, min) - BRT;
}

function item(nome, rotulo, ms) {
  return { nome, rotulo, epoch: ms == null ? 0 : Math.floor(ms / 1000), faketime: ms == null ? '' : paraFaketime(ms) };
}

// próximo dia da semana (0=domingo … 6=sábado) ESTRITAMENTE depois de hoje (em Brasília), na hora dada
function proximoDiaDaSemana(agora, diaSemana, hora, min) {
  const hoje = brt(agora);
  let falta = (diaSemana - hoje.getUTCDay() + 7) % 7;
  if (falta === 0) falta = 7;
  return emBrt(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() + falta, hora, min);
}

export function matriz(modo, agoraMs = Date.now()) {
  const hoje = item('hoje', 'hoje (relógio de verdade)', null);
  const mais = (n) => item(`mais-${n}-dia${n > 1 ? 's' : ''}`, `+${n} dia${n > 1 ? 's' : ''}`, agoraMs + n * DIA);

  // a próxima virada do ano: 31/12 23:40 de Brasília (se já passou do 31/12 23:40, o do ano seguinte)
  let anoVirada = brt(agoraMs).getUTCFullYear();
  if (emBrt(anoVirada, 11, 31, 23, 40) <= agoraMs) anoVirada += 1;
  const antesDaVirada = item('virada-2340', '31/12 23:40 (Brasília)', emBrt(anoVirada, 11, 31, 23, 40));
  const depoisDaVirada = item('virada-0010', '01/01 00:10 (Brasília)', emBrt(anoVirada + 1, 0, 1, 0, 10));

  const segunda = item('segunda-0800', 'próxima segunda 08:00 (Brasília)', proximoDiaDaSemana(agoraMs, 1, 8, 0));
  const domingo = item('domingo-1000', 'próximo domingo 10:00 (Brasília)', proximoDiaDaSemana(agoraMs, 0, 10, 0));

  if (modo === 'completa') return [hoje, mais(1), mais(2), mais(7), mais(31), antesDaVirada, depoisDaVirada, segunda, domingo];
  if (modo === 'reduzida') return [mais(1), depoisDaVirada];

  const entrada = String(modo).trim();
  if (entrada === 'hoje') return [hoje];
  const dias = /^\+(\d{1,4})d$/.exec(entrada);
  if (dias) return [item(`mais-${dias[1]}-dias`, `+${dias[1]} dias`, agoraMs + Number(dias[1]) * DIA)];
  // instante livre: EXIGE fuso explícito (Z ou ±hh:mm); sem ele, `new Date` usaria o fuso do runner e o resultado enganaria
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:?\d{2})$/.test(entrada)) {
    const ms = Date.parse(entrada);
    if (!Number.isNaN(ms)) return [item('livre', `instante livre ${entrada}`, ms)];
  }
  throw new Error(`relógio inválido: «${entrada}». Use hoje, +Nd ou um instante com fuso, ex.: 2027-01-01T00:10:00-03:00`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const agora = process.env.AGORA ? Date.parse(process.env.AGORA) : Date.now();
    console.log(JSON.stringify({ include: matriz(process.argv[2] || 'completa', agora) }));
  } catch (e) {
    console.error(`::error title=Relógio inválido::${e.message}`);
    process.exit(1);
  }
}
