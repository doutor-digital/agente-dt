/**
 * Os FREIOS do disparo — puros. Quem manda (o worker) só pergunta; os números moram aqui e no ambiente.
 *
 * Por que cada um existe:
 *  - janela de horário: nada de madrugada nem domingo/feriado — mensagem de marketing às 3h é bloqueio e denúncia;
 *  - teto por hora e por dia, POR UNIDADE: cada unidade tem o seu número e o seu tier na Meta (limite de 24 h). Os tetos e a janela têm o global
 *    (`DISPARO_TETO_DIA`, `DISPARO_TETO_HORA`, `DISPARO_JANELA_INICIO/FIM`) e podem ter o seu por unidade (`DISPARO_TETO_DIA_POR_UNIDADE`,
 *    `DISPARO_TETO_HORA_POR_UNIDADE`, `DISPARO_JANELA_POR_UNIDADE`, ver `freiosDaUnidade`).
 *    O teto NÃO é compartilhado entre unidades: um número que estoura não pode calar as outras oito;
 *  - parada por SAIR: a regra que o João já usava no Outubro Rosa — "mais de 3 SAIR? parar a unidade";
 *  - parada por falhas seguidas: token vencido ou número bloqueado faria o robô queimar a lista inteira como "falhou";
 *  - validade da aprovação: o João aprovou ESTA lista, daquele dia — não uma de semanas atrás.
 */
import { dataLocalISO, diaDaSemana, ehFeriadoNacional } from '../feriados.js';
import { offsetMinutosNoFuso } from '../fuso.js';

export interface Freios {
  /** hora local (inclusive) em que a janela abre */
  janelaInicio: number;
  /** hora local (exclusive) em que a janela fecha: 18 = última mensagem às 17h59 */
  janelaFim: number;
  /** segunda a sexta; sábado, domingo e feriado nacional ficam de fora */
  soDiasUteis: boolean;
  /** só estes dias da semana (`seg`, `ter`…), quando a unidade tem `DISPARO_DIAS_POR_UNIDADE`; `null` = vale `soDiasUteis`. Feriado nacional segue de fora. */
  diasDaSemana: readonly string[] | null;
  tetoPorHora: number;
  tetoPorDia: number;
  /** a unidade para quando passa de N pessoas que responderam SAIR (mais de 3, como no Outubro Rosa) */
  maxSair: number;
  /** N falhas SEGUIDAS na unidade pausam a onda */
  falhasSeguidas: number;
  /** rodadas SEGUIDAS em que a Meta pediu para esperar (limite de taxa): passou disto, pausa a unidade e alerta (esperar para sempre é martelar) */
  limiteDeTaxaSeguidos: number;
  /** quantas pessoas por rodada do worker */
  lote: number;
  /** pausa entre uma mensagem e outra, em ms */
  pausaMs: number;
  /** a aprovação vale por N dias: onda aprovada em seco e ligada semanas depois não sai com a lista velha */
  validadeDias: number;
}

export const FREIOS_PADRAO: Freios = {
  janelaInicio: 9,
  janelaFim: 18,
  soDiasUteis: true,
  diasDaSemana: null,
  tetoPorHora: 30,
  tetoPorDia: 100,
  maxSair: 3,
  falhasSeguidas: 5,
  limiteDeTaxaSeguidos: 10,
  lote: 10,
  pausaMs: 1_500,
  validadeDias: 7,
};

function inteiro(v: string | undefined, padrao: number, min: number, max: number): number {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : padrao;
}

/** Os freios com o que o ambiente sobrescreve. Valor ilegível volta ao padrão: nunca vira "sem teto". */
export function freiosDoAmbiente(env: NodeJS.ProcessEnv = process.env): Freios {
  const p = FREIOS_PADRAO;
  const inicio = inteiro(env.DISPARO_JANELA_INICIO, p.janelaInicio, 0, 23);
  const fim = inteiro(env.DISPARO_JANELA_FIM, p.janelaFim, 1, 24);
  return {
    janelaInicio: fim > inicio ? inicio : p.janelaInicio,
    janelaFim: fim > inicio ? fim : p.janelaFim,
    soDiasUteis: env.DISPARO_SO_DIAS_UTEIS !== '0',
    diasDaSemana: null,
    tetoPorHora: inteiro(env.DISPARO_TETO_HORA, p.tetoPorHora, 1, 1_000),
    tetoPorDia: inteiro(env.DISPARO_TETO_DIA, p.tetoPorDia, 1, 10_000),
    maxSair: inteiro(env.DISPARO_MAX_SAIR, p.maxSair, 0, 1_000),
    falhasSeguidas: inteiro(env.DISPARO_FALHAS_SEGUIDAS, p.falhasSeguidas, 1, 100),
    limiteDeTaxaSeguidos: inteiro(env.DISPARO_LIMITE_DE_TAXA_SEGUIDOS, p.limiteDeTaxaSeguidos, 1, 100),
    lote: inteiro(env.DISPARO_LOTE, p.lote, 1, 100),
    pausaMs: inteiro(env.DISPARO_PAUSA_MS, p.pausaMs, 0, 60_000),
    validadeDias: inteiro(env.DISPARO_VALIDADE_DIAS, p.validadeDias, 1, 90),
  };
}

/**
 * Três números têm versão POR UNIDADE, todos no mesmo formato `slug=valor`, unidades separadas por `/` (`;` e quebra de linha também valem).
 * A `/` existe porque o deploy faz `set -a; . ./.env` e o `;` quebraria o .env (mesmo padrão de `DISPARO_LISTA_DE_TESTE`).
 * Entrada ilegível é IGNORADA com aviso e a unidade cai no global — nunca vira "sem teto" nem "sem janela". Slug repetido: vale o primeiro valor legível.
 *  - `DISPARO_TETO_DIA_POR_UNIDADE`   `slug=N`   teto de 24 h, N de 1 a 10000;
 *  - `DISPARO_TETO_HORA_POR_UNIDADE`  `slug=N`   teto por hora, N de 1 a 1000;
 *  - `DISPARO_JANELA_POR_UNIDADE`     `slug=I-F` janela de envio no horário LOCAL da unidade (I inclusive, F exclusive), horas de 0 a 24 e F maior que I.
 *    Ex.: `doutor-hernia-rioverde=8-9` manda só entre 8h00 e 8h59. Dias úteis (`DISPARO_SO_DIAS_UTEIS`) continua global.
 *  - `DISPARO_DIAS_POR_UNIDADE`       `slug=dia-dia` dias da semana de envio, de `dom` a `sáb` (`sab` vale), sem virar a semana. Ex.: `magalhaes-advocacia=seg-qui` não manda
 *    na sexta, no sábado nem no domingo. Feriado nacional fica de fora SEMPRE (mesmo com `DISPARO_SO_DIAS_UTEIS=0`). Sem entrada, vale `DISPARO_SO_DIAS_UTEIS` (global).
 *  Atenção: o teto de 24 h é MÓVEL (as últimas 24 h, não o dia civil). Com janela de 1 h e teto de 24 h igual ao da hora, o que saiu ontem às 8h50
 *  ainda conta às 8h00 de hoje e só libera aos poucos: um dia atrasado encolhe o seguinte. O teto por hora sozinho já garante no máximo N por dia numa janela de 1 h.
 */
export const VARIAVEL_TETO_POR_UNIDADE = 'DISPARO_TETO_DIA_POR_UNIDADE';
export const VARIAVEL_TETO_HORA_POR_UNIDADE = 'DISPARO_TETO_HORA_POR_UNIDADE';
export const VARIAVEL_JANELA_POR_UNIDADE = 'DISPARO_JANELA_POR_UNIDADE';
export const VARIAVEL_DIAS_POR_UNIDADE = 'DISPARO_DIAS_POR_UNIDADE';

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;

/** `seg-qui` → ['seg','ter','qua','qui']; um dia só (`qua`) também vale. Ilegível (ou que vira a semana, como `sex-seg`) → `null`. */
function diasPorUnidade(valor: string): readonly string[] | null {
  const m = /^([a-zá]{3})(?:\s*-\s*([a-zá]{3}))?$/.exec(valor.trim().toLowerCase().replace(/sab/g, 'sáb'));
  if (!m) return null;
  const de = (SEMANA as readonly string[]).indexOf(m[1]!);
  const ate = m[2] === undefined ? de : (SEMANA as readonly string[]).indexOf(m[2]);
  if (de < 0 || ate < de) return null;
  return SEMANA.slice(de, ate + 1);
}

function inteiroPorUnidade(min: number, max: number): (valor: string) => number | null {
  return (valor) => {
    const n = /^\d+$/.test(valor) ? Number(valor) : NaN;
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
}

function janelaPorUnidade(valor: string): { inicio: number; fim: number } | null {
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(valor);
  if (!m) return null;
  const inicio = Number(m[1]);
  const fim = Number(m[2]);
  return inicio >= 0 && fim <= 24 && fim > inicio ? { inicio, fim } : null;
}

function lerPorUnidade<T>(env: NodeJS.ProcessEnv, variavel: string, formato: string, ler: (valor: string) => T | null): { valores: Map<string, T>; avisos: string[]; ilegiveis: string[] } {
  const valores = new Map<string, T>();
  const textos = new Map<string, string>();
  const avisos: string[] = [];
  const ilegiveis: string[] = []; // as que caem no valor da REDE; a repetida NÃO entra (a unidade fica com o primeiro valor)
  for (const bruta of (env[variavel] ?? '').split(/[;\n/]/)) {
    const entrada = bruta.trim();
    if (!entrada) continue;
    const i = entrada.indexOf('=');
    const slug = (i < 0 ? '' : entrada.slice(0, i)).trim().toLowerCase();
    const valor = (i < 0 ? '' : entrada.slice(i + 1)).trim();
    const lido = /^[a-z0-9][a-z0-9._-]*$/.test(slug) ? ler(valor) : null;
    if (lido === null) {
      const aviso = `${variavel}: a entrada "${entrada.slice(0, 40)}" não vale (o formato é ${formato}, unidades separadas por /): a unidade fica no valor global`;
      avisos.push(aviso);
      ilegiveis.push(aviso);
      continue;
    }
    if (valores.has(slug)) {
      avisos.push(`${variavel}: "${slug}" aparece mais de uma vez: vale o primeiro (${textos.get(slug)})`);
      continue;
    }
    valores.set(slug, lido);
    textos.set(slug, valor);
  }
  return { valores, avisos, ilegiveis };
}

const lerTetosPorUnidade = (env: NodeJS.ProcessEnv) => lerPorUnidade(env, VARIAVEL_TETO_POR_UNIDADE, 'slug=N, com N de 1 a 10000', inteiroPorUnidade(1, 10_000));
const lerTetosPorHoraPorUnidade = (env: NodeJS.ProcessEnv) => lerPorUnidade(env, VARIAVEL_TETO_HORA_POR_UNIDADE, 'slug=N, com N de 1 a 1000', inteiroPorUnidade(1, 1_000));
const lerDiasPorUnidade = (env: NodeJS.ProcessEnv) => lerPorUnidade(env, VARIAVEL_DIAS_POR_UNIDADE, 'slug=dia-dia, de dom a sáb e sem virar a semana, ex. magalhaes-advocacia=seg-qui', diasPorUnidade);
const lerJanelasPorUnidade = (env: NodeJS.ProcessEnv) => lerPorUnidade(env, VARIAVEL_JANELA_POR_UNIDADE, 'slug=início-fim, horas de 0 a 24 e fim maior que início, ex. rio-verde=8-9', janelaPorUnidade);

/** Os slugs que as três variáveis POR UNIDADE citam (entradas legíveis): o worker confere no boot se cada um existe, porque slug com erro de digitação cai em silêncio no global. */
export function slugsComFreioProprio(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set([...lerTetosPorUnidade(env).valores.keys(), ...lerTetosPorHoraPorUnidade(env).valores.keys(), ...lerJanelasPorUnidade(env).valores.keys(), ...lerDiasPorUnidade(env).valores.keys()])];
}

/** O teto de 24 h que vale para ESTA unidade: o dela em `DISPARO_TETO_DIA_POR_UNIDADE`, ou o global (`DISPARO_TETO_DIA`, padrão 100). */
export function tetoPorDiaDaUnidade(slug: string, env: NodeJS.ProcessEnv = process.env): number {
  return lerTetosPorUnidade(env).valores.get(slug.trim().toLowerCase()) ?? freiosDoAmbiente(env).tetoPorDia;
}

/**
 * Os freios de UMA unidade: os do ambiente com o que a unidade sobrescreve (teto de 24 h, teto por hora e janela de horário).
 * Toda decisão ou tela de uma unidade passa por aqui, não por `freiosDoAmbiente()`. Unidade sem entrada fica nos valores globais.
 */
export function freiosDaUnidade(slug: string, env: NodeJS.ProcessEnv = process.env): Freios {
  const chave = slug.trim().toLowerCase();
  const base = freiosDoAmbiente(env);
  const janela = lerJanelasPorUnidade(env).valores.get(chave);
  const dias = lerDiasPorUnidade(env).valores.get(chave);
  return {
    ...base,
    tetoPorDia: lerTetosPorUnidade(env).valores.get(chave) ?? base.tetoPorDia,
    tetoPorHora: lerTetosPorHoraPorUnidade(env).valores.get(chave) ?? base.tetoPorHora,
    ...(janela ? { janelaInicio: janela.inicio, janelaFim: janela.fim } : {}),
    ...(dias ? { diasDaSemana: dias } : {}),
  };
}

function horaLocal(agora: Date, tz: string): number {
  const min = (agora.getUTCHours() * 60 + agora.getUTCMinutes() + offsetMinutosNoFuso(agora, tz) + 1440) % 1440;
  return Math.floor(min / 60);
}

/** `ok` quando pode mandar agora; senão o motivo, para o log e a tela. */
export function dentroDaJanela(agora: Date, tz: string, f: Freios): { ok: true } | { ok: false; motivo: string } {
  const dia = dataLocalISO(agora, tz);
  const semana = diaDaSemana(dia, true);
  // os dias PRÓPRIOS da unidade (ex.: seg-qui) valem no lugar de «segunda a sexta»; o feriado nacional fica de fora nos dois casos
  if (f.diasDaSemana) {
    if (!f.diasDaSemana.includes(semana)) return { ok: false, motivo: semana === 'sáb' ? 'sábado' : semana === 'dom' ? 'domingo' : `${semana} não é dia de envio desta unidade` };
    if (ehFeriadoNacional(dia)) return { ok: false, motivo: 'feriado' };
  } else if (f.soDiasUteis) {
    if (semana === 'sáb') return { ok: false, motivo: 'sábado' };
    if (semana === 'dom') return { ok: false, motivo: 'domingo' };
    if (ehFeriadoNacional(dia)) return { ok: false, motivo: 'feriado' };
  }
  const h = horaLocal(agora, tz);
  if (h < f.janelaInicio || h >= f.janelaFim) return { ok: false, motivo: `fora da janela ${f.janelaInicio}h–${f.janelaFim}h (agora ${h}h)` };
  return { ok: true };
}

/** Quantas mensagens ainda cabem agora, dado o que a unidade já mandou na última hora e nas últimas 24 h. */
export function vagas(f: Freios, naUltimaHora: number, nasUltimas24h: number): number {
  return Math.max(0, Math.min(f.tetoPorHora - naUltimaHora, f.tetoPorDia - nasUltimas24h, f.lote));
}

/** Passou do limite? "Mais de N": com N = 3, a 4ª pessoa que responde SAIR para a unidade. */
export function passouDoLimiteDeSair(sairam: number, f: Freios): boolean {
  return sairam > f.maxSair;
}

/** As últimas respostas da Meta (mais recente primeiro): todas falhas e já N? Então algo está quebrado, não é a lista. */
export function falhasSeguidasDemais(ultimos: ReadonlyArray<'enviado' | 'falhou'>, f: Freios): boolean {
  return ultimos.length >= f.falhasSeguidas && ultimos.slice(0, f.falhasSeguidas).every((e) => e === 'falhou');
}

/** O que o ambiente pediu e NÃO valeu (o código volta ao padrão em silêncio; o worker lê isto e avisa no log). */
export function avisosDoAmbiente(env: NodeJS.ProcessEnv = process.env): string[] {
  const avisos: string[] = [];
  const f = freiosDoAmbiente(env);
  if ((env.DISPARO_JANELA_INICIO ?? env.DISPARO_JANELA_FIM) !== undefined && (f.janelaInicio !== inteiro(env.DISPARO_JANELA_INICIO, f.janelaInicio, 0, 23) || f.janelaFim !== inteiro(env.DISPARO_JANELA_FIM, f.janelaFim, 1, 24))) {
    avisos.push(`DISPARO_JANELA_INICIO/FIM não valem juntos (início ${env.DISPARO_JANELA_INICIO ?? '—'}, fim ${env.DISPARO_JANELA_FIM ?? '—'}): ficou ${f.janelaInicio}h–${f.janelaFim}h`);
  }
  for (const [chave, valor] of Object.entries({ DISPARO_TETO_HORA: f.tetoPorHora, DISPARO_TETO_DIA: f.tetoPorDia, DISPARO_MAX_SAIR: f.maxSair, DISPARO_FALHAS_SEGUIDAS: f.falhasSeguidas, DISPARO_LIMITE_DE_TAXA_SEGUIDOS: f.limiteDeTaxaSeguidos, DISPARO_LOTE: f.lote, DISPARO_PAUSA_MS: f.pausaMs, DISPARO_VALIDADE_DIAS: f.validadeDias })) {
    const bruto = env[chave];
    if (bruto !== undefined && bruto.trim() !== '' && Number(bruto) !== valor) avisos.push(`${chave}="${bruto}" não vale: ficou ${valor}`);
  }
  avisos.push(...avisosPorUnidade(env));
  return avisos;
}

/**
 * As entradas POR UNIDADE (teto, janela, dias) que o ambiente trouxe e NÃO valeram. Cada uma volta ao valor da rede em silêncio
 * (ex.: `magalhaes-advocacia=seg a qui` manda de segunda a sexta), por isso o worker NÃO deixa só no log: avisa o João no Telegram.
 */
export function entradasIlegiveisPorUnidade(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...lerTetosPorUnidade(env).ilegiveis, ...lerTetosPorHoraPorUnidade(env).ilegiveis, ...lerJanelasPorUnidade(env).ilegiveis, ...lerDiasPorUnidade(env).ilegiveis];
}

/** Todos os avisos por unidade (ilegíveis E repetidas): vão para o log; só as ilegíveis vão para o Telegram. */
export function avisosPorUnidade(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...lerTetosPorUnidade(env).avisos, ...lerTetosPorHoraPorUnidade(env).avisos, ...lerJanelasPorUnidade(env).avisos, ...lerDiasPorUnidade(env).avisos];
}

/** «segunda a sexta, sem feriado nacional» (o padrão) ou os dias próprios da unidade: o texto que as telas mostram ao lado da janela. */
export function textoDosDias(f: Pick<Freios, 'soDiasUteis' | 'diasDaSemana'>): string {
  if (f.diasDaSemana && f.diasDaSemana.length > 0) {
    const nomes: Record<string, string> = { dom: 'domingo', seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', 'sáb': 'sábado' };
    const d = f.diasDaSemana;
    const lista = d.length === 1 ? nomes[d[0]!]! : `${nomes[d[0]!]} a ${nomes[d[d.length - 1]!]}`;
    return `, ${lista}, sem feriado nacional`;
  }
  return f.soDiasUteis ? ', segunda a sexta, sem feriado nacional' : '';
}
