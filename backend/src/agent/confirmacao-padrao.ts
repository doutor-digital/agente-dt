/**
 * Modelo FIXO da mensagem de confirmação do agendamento, por unidade (`units.confirmation_template`).
 *
 * Pedido da Dra. Luana (Salto e Tatuí, 07/12/2026): quando a Sofia agenda a avaliação, a mensagem é SEMPRE a mesma, mudando
 * só o dia/mês, a hora e o valor combinado — «sem resumo, sem profissional, sem Pix, sem nada além disto».
 *
 * Por que o CÓDIGO monta, e não o modelo de linguagem: o modelo reescreve («Agendado com a doutora…»), acrescenta e esquece. Aqui o
 * texto da unidade é um molde com três marcadores e a data, a hora e o valor saem do que a ferramenta `agendar_consulta` GRAVOU
 * (nunca do que o modelo escreveu). Fluxo:
 *   1. `agendar_consulta` deu certo → a PRÓPRIA FERRAMENTA monta a mensagem (com o molde que leu do banco) e a devolve ao modelo,
 *      mandando copiá-la exatamente (`registrarConfirmacaoDoTurno`);
 *   2. o grafo, no fim do turno, é só a REDE DE SEGURANÇA (`aplicarConfirmacaoNaSaida`): se o modelo não copiou, a resposta é trocada pela
 *      mensagem — ou, no turno de aviso urgente, a mensagem é anexada depois do aviso. Não consulta a unidade do cache: a decisão já foi da ferramenta;
 *   3. o cartão de chegada (foto + endereço + «chega 15 minutos antes») só deixa de sair se a mensagem de fato foi ao paciente
 *      (`confirmacaoAplicadaNoTurno`): é «algo além disto» SÓ quando o modelo já leva o endereço.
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

// ── o que a ferramenta montou neste turno ───────────────────────────────────────────────────────────────────

interface DoTurno {
  em: number;
  /** A mensagem JÁ MONTADA pela ferramenta, com o modelo que ELA leu do banco: o grafo não depende do cache da unidade (30 s). */
  mensagem: string;
  /** A resposta que vai ao paciente É a mensagem (trocada, anexada ou o modelo já a copiou): só então o cartão de chegada some. */
  aplicada: boolean;
}
const doTurno = new Map<string, DoTurno>();
const TTL_MS = 10 * 60_000;

/** `agendar_consulta` marcou (não remarcou) e montou a mensagem: guarda-a. Marcar de novo no mesmo turno substitui. */
export function registrarConfirmacaoDoTurno(traceId: string, mensagem: string): void {
  const agora = Date.now();
  for (const [k, v] of doTurno) if (agora - v.em > TTL_MS) doTurno.delete(k);
  doTurno.set(traceId, { em: agora, mensagem, aplicada: false });
}

/** Cancelou ou remarcou COM SUCESSO neste turno: o que foi marcado antes nele já não vale — o grafo não pode mandar o dia/hora velho. */
export function esquecerConfirmacaoDoTurno(traceId: string): void {
  doTurno.delete(traceId);
}

/** A mensagem montada neste turno, ou null. Lê sem consumir: o grafo pode passar pelo nó de resposta mais de uma vez no mesmo turno. */
export function mensagemPadronizadaDoTurno(traceId: string): string | null {
  const g = doTurno.get(traceId);
  return g && Date.now() - g.em <= TTL_MS ? g.mensagem : null;
}

/** A resposta ao paciente passou a ser (ou já era) a mensagem montada. */
export function marcarConfirmacaoAplicada(traceId: string): void {
  const g = doTurno.get(traceId);
  if (g) g.aplicada = true;
}

/** O cartão de chegada só some se a confirmação padronizada de fato foi para o paciente neste turno. */
export function confirmacaoAplicadaNoTurno(traceId: string): boolean {
  const g = doTurno.get(traceId);
  return !!g && g.aplicada && Date.now() - g.em <= TTL_MS;
}

export interface SaidaDaConfirmacao {
  texto: string;
  /** A mensagem montada está no texto que vai ao paciente. */
  aplicada: boolean;
  como: 'ja-estava' | 'trocada' | 'anexada';
}

/** Linha que é o aviso de segurança (pronto-socorro, urgência), para não perdê-lo quando o modelo o escreve DEPOIS da confirmação. */
const ALERTA_DE_URGENCIA = /pronto[- ]?socorro|urg[eê]ncia|emerg[eê]ncia|\bsamu\b|\b192\b|\bupa\b|hospital|procure (?:um |o )?(?:atendimento|m[eé]dico)/i;

/** Linha para comparar: sem seletor de emoji, sem negrito/itálico do WhatsApp, sem espaço duplicado, sem caixa. */
function comparavel(l: string): string {
  return l.replace(/[\uFE0E\uFE0F*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * O texto final do turno que marcou a avaliação numa unidade com modelo. A ferramenta já mandou o modelo copiar a mensagem; aqui é a REDE DE SEGURANÇA:
 *  - o texto É a mensagem (o modelo copiou, sem nada antes nem depois): fica como está; com as linhas «---» ou frases em volta, é trocado;
 *  - turno comum: a resposta inteira é trocada pela mensagem;
 *  - turno de AVISO URGENTE (`urgente`): o aviso de segurança do modelo vem primeiro e NÃO é apagado, e a mensagem vai logo depois — o paciente
 *    com sinal de alerta que marcou recebe o aviso E o dia, a hora e o endereço.
 */
export function aplicarConfirmacaoNaSaida(textoAtual: string, mensagem: string, urgente: boolean): SaidaDaConfirmacao {
  // As linhas «---» são o cercado que a ferramenta usa para o modelo copiar; se ele as copiou junto, não podem chegar ao paciente.
  const semCerca = textoAtual
    .split('\n')
    .filter((l) => l.trim() !== '---')
    .join('\n')
    .trim();
  if (textoAtual.trim() === mensagem.trim()) return { texto: textoAtual, aplicada: true, como: 'ja-estava' };
  if (urgente) {
    // O aviso do modelo fica; a versão do modelo para a confirmação NÃO (ela sairia em dobro, e com o dia/hora/valor que ele inventou). Vale o que
    // vem ANTES da 1ª linha do molde («Agendado ✔»); depois dela só ficam as linhas que são de aviso de urgência (o modelo pode fechar com o
    // «procure um pronto-socorro»). Sem a linha do molde, saem as linhas que são da confirmação (as do molde, os rótulos «Valor:», «Endereço:», o Pix).
    // A mensagem certa vai depois, uma vez só.
    const alvo = comparavel(mensagem.split('\n')[0]);
    const linhas = semCerca.split('\n');
    // «Agendado ✅» / «Agendado ✓» (o modelo troca o símbolo) é a mesma linha de abertura.
    const abertura = (l: string) => (alvo !== '' && comparavel(l) === alvo) || (/^agendad[oa]\s*[✔✅✓☑]/u.test(comparavel(l)) && /^agendad[oa]\s*[✔✅✓☑]/u.test(alvo));
    const corte = alvo ? linhas.findIndex(abertura) : -1;
    const daMensagem = new Set(mensagem.split('\n').map(comparavel).filter(Boolean));
    const rotulos = new Set(mensagem.split('\n').map((l) => /^([^:\n]{2,25}):/.exec(l.trim())?.[1]?.toLowerCase()).filter(Boolean));
    const rotuloDe = (l: string) => /^[\s*_]*([^:\n]{2,25}):/.exec(l)?.[1]?.trim().toLowerCase();
    const ehDaConfirmacao = (l: string) =>
      daMensagem.has(comparavel(l)) || rotulos.has(rotuloDe(l) ?? '') || /^[\s*_]*(?:a\s+)?(?:chave\s+)?pix\b/i.test(l);
    const mantidas =
      corte >= 0
        ? linhas.filter((l, k) => k < corte || (k > corte && ALERTA_DE_URGENCIA.test(l) && !ehDaConfirmacao(l)))
        : linhas.filter((l) => !ehDaConfirmacao(l));
    const aviso = mantidas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (aviso) return { texto: `${aviso}\n\n${mensagem}`, aplicada: true, como: 'anexada' };
  }
  // Turno comum (ou nada além da cópia): a resposta é SÓ a mensagem — nada antes nem depois dela (resumo, profissional, chave Pix).
  return { texto: mensagem, aplicada: true, como: 'trocada' };
}
