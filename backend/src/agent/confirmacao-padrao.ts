/**
 * Modelo FIXO da mensagem de confirmação do agendamento, por unidade (`units.confirmation_template`).
 *
 * Pedido da Dra. Luana (Salto e Tatuí, 07/12/2026): quando a Sofia agenda a avaliação, a mensagem é SEMPRE a mesma, mudando
 * só o dia/mês, a hora e o valor combinado — «sem resumo, sem profissional, sem Pix, sem nada além disto».
 *
 * Por que o CÓDIGO monta, e não o modelo de linguagem: o modelo reescreve («Agendado com a doutora…»), acrescenta e esquece. Aqui o
 * texto da unidade é um molde com três marcadores e a data, a hora e o valor saem do que a ferramenta `agendar_consulta` GRAVOU
 * (nunca do que o modelo escreveu). Fluxo:
 *   1. `agendar_consulta` deu certo → `registrarConfirmacaoDoTurno(traceId, { data, hora, valorReais })`;
 *   2. o grafo, no fim do turno, pergunta `confirmacaoPadraoDoTurno(unit, traceId)`: se a unidade tem molde E houve marcação neste
 *      turno, a resposta inteira é trocada pela mensagem montada;
 *   3. o cartão de chegada (foto + endereço + «chega 15 minutos antes») NÃO sai: é «algo além disto» (`legendaDoCartao`).
 *
 * Sem molde (NULL, vazio, ou sem {data}/{hora}, ou com marcador desconhecido): `modeloDaConfirmacao` devolve null e TUDO segue
 * como antes — é a garantia de que as outras unidades não mudam.
 */

import { unidadeComSinal, type FlagsDePagamento } from './pagamento-da-unidade.js';

/** Marcadores aceitos no molde. Qualquer outro `{algo}` invalida o molde (melhor ignorá-lo que mandar `{profissional}` ao paciente). */
export const MARCADORES_DO_MODELO = ['data', 'hora', 'valor'] as const;

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** «2026-11-17» → «17 de novembro» (sem zero à esquerda, sem ano). Data inválida: null. */
export function diaEMesDaConfirmacao(dataISO: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dataISO ?? '');
  if (!m) return null;
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return `${dia} de ${MESES[mes - 1]}`;
}

/** «15:00» → «15h»; «15:30» → «15h30»; «09:05» → «9h05». Hora inválida: null. */
export function horaDaConfirmacaoPadrao(hhmm: string): string | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return min === 0 ? `${h}h` : `${h}h${m[2]}`;
}

/** 250 → «250»; 250.5 → «250,50». Sem o símbolo: ele vem do molde («{valor}$»). */
export function valorDoModelo(reais: number): string | null {
  if (!Number.isFinite(reais) || reais <= 0) return null;
  return Number.isInteger(reais) ? String(reais) : reais.toFixed(2).replace('.', ',');
}

/**
 * O molde da unidade, normalizado (\r\n → \n, sem espaço nas pontas), ou null se não há molde utilizável.
 * Unidade com SINAL por Pix ou TAXA DE RESERVA não usa molde: a confirmação dela leva o Pix/valor que o paciente precisa para pagar, e um
 * molde «sem Pix» o esconderia. É o lado seguro (a unidade segue como sempre), igual à precedência de `unidadeComSinal`.
 */
export function modeloDaConfirmacao(
  unit: (FlagsDePagamento & { confirmationTemplate?: string | null }) | null | undefined,
): string | null {
  const bruto = unit?.confirmationTemplate;
  if (typeof bruto !== 'string') return null;
  if (unit?.spineBookingRequiresPayment || unidadeComSinal(unit)) return null;
  const modelo = bruto.replace(/\r\n?/g, '\n').trim();
  if (!modelo || !modelo.includes('{data}') || !modelo.includes('{hora}')) return null;
  const marcadores = [...modelo.matchAll(/\{([^{}\n]*)\}/g)].map((x) => x[1]);
  if (marcadores.some((x) => !(MARCADORES_DO_MODELO as readonly string[]).includes(x))) return null;
  // Sem valor confiável a LINHA do {valor} sai: se ela também carregasse o dia ou a hora, a confirmação perderia os dois.
  if (modelo.split('\n').some((l) => l.includes('{valor}') && (l.includes('{data}') || l.includes('{hora}')))) return null;
  return modelo;
}

export interface DadosDaConfirmacao {
  /** AAAA-MM-DD, como a ferramenta gravou. */
  data: string;
  /** HH:mm, como a ferramenta gravou. */
  hora: string;
  /** O valor combinado, em reais. null = não há valor confiável: a linha com {valor} SAI (nunca um número inventado). */
  valorReais: number | null;
}

/** Monta a mensagem. null se a data/hora não são válidas (quem chama NÃO troca a resposta do modelo nesse caso). */
export function montarConfirmacao(modelo: string, d: DadosDaConfirmacao): string | null {
  const dia = diaEMesDaConfirmacao(d.data);
  const hora = horaDaConfirmacaoPadrao(d.hora);
  if (!dia || !hora) return null;
  const valor = d.valorReais === null ? null : valorDoModelo(d.valorReais);
  const linhas = modelo.split('\n').filter((l) => valor !== null || !l.includes('{valor}'));
  return linhas
    .join('\n')
    .replace(/\{data\}/g, dia)
    .replace(/\{hora\}/g, hora)
    .replace(/\{valor\}/g, valor ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** O molde com os marcadores escritos para o MODELO DE LINGUAGEM (prompt): ele copia o formato, o código troca o texto de qualquer jeito. */
export function modeloParaOPrompt(modelo: string): string {
  return modelo
    .replace(/\{data\}/g, '{dia e mês por extenso — ex.: 17 de novembro}')
    .replace(/\{hora\}/g, '{hora — ex.: 15h ou 15h30}')
    .replace(/\{valor\}/g, '{valor combinado com o paciente — ex.: 250}');
}

// ── o que a ferramenta gravou neste turno ────────────────────────────────────────────────────────────────

const doTurno = new Map<string, { em: number; dados: DadosDaConfirmacao }>();
const TTL_MS = 10 * 60_000;

/** `agendar_consulta` marcou (não remarcou): guarda o que o paciente vai ler. Marcar de novo no mesmo turno substitui. */
export function registrarConfirmacaoDoTurno(traceId: string, dados: DadosDaConfirmacao): void {
  const agora = Date.now();
  for (const [k, v] of doTurno) if (agora - v.em > TTL_MS) doTurno.delete(k);
  doTurno.set(traceId, { em: agora, dados });
}

/** Cancelou ou remarcou neste turno: o que foi marcado antes nele já não vale — o grafo não pode mandar o dia/hora velho. */
export function esquecerConfirmacaoDoTurno(traceId: string): void {
  doTurno.delete(traceId);
}

/** Lê sem consumir: o grafo pode passar pelo nó de resposta mais de uma vez no mesmo turno (volta do `validar`). */
export function confirmacaoDoTurno(traceId: string): DadosDaConfirmacao | null {
  const g = doTurno.get(traceId);
  return g && Date.now() - g.em <= TTL_MS ? g.dados : null;
}

/** A mensagem final do turno, ou null (unidade sem molde, ou nada foi marcado neste turno). */
export function confirmacaoPadraoDoTurno(unit: FlagsDePagamento & { confirmationTemplate?: string | null }, traceId: string): string | null {
  const modelo = modeloDaConfirmacao(unit);
  if (!modelo) return null;
  const dados = confirmacaoDoTurno(traceId);
  return dados ? montarConfirmacao(modelo, dados) : null;
}
