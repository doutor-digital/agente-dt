import { z } from 'zod';
import type { Unit } from '@prisma/client';
import { automacaoLigada } from './automacoes-estado.js';
import { fusoDaUnidade } from './fuso.js';

/**
 * O nome da IA por faixa de horário, na hora LOCAL da unidade.
 *
 * Pedido da Dra. Luana (Tatuí), 08/12/2026 10:22: "das 00h às 13h30 se chamará Sara / das 13h30 às
 * 23h59 se chamará Cíntia". Antes isso morava dentro do texto do papel da unidade e quem decidia o
 * nome era o MODELO, olhando o relógio do prompt — e a regra fixa «você é a Sofia» da rede passava por
 * cima dela (o nome por turno sumia sem erro nenhum). Aqui quem decide é o servidor, por conta de
 * relógio, e o prompt recebe UM nome já escolhido.
 *
 * A configuração mora na unidade (`persona_agent_turnos`), sem nome de pessoa no código:
 *
 *   { "faixas": [ { "das": "00:00", "ate": "13:30", "nome": "Sara" },
 *                 { "das": "13:30", "ate": "24:00", "nome": "Cíntia" } ],
 *     "continuidadeMin": 120, "reescreverFontes": true }
 *
 * - Faixa é [das, ate): 13:29 é da primeira, 13:30 já é da segunda. "24:00" fecha o dia. Se `das` é
 *   maior que `ate` a faixa atravessa a meia-noite (22:00 → 06:00).
 * - Hora fora de qualquer faixa = sem nome por turno (vale o que a unidade já fazia).
 * - Configuração inválida = ignorada, e a unidade se comporta como se a chave estivesse desligada.
 *   Nunca lança: nome torto não pode deixar paciente sem resposta.
 * - `continuidadeMin`: quem já ouviu um nome nesta conversa continua ouvindo o MESMO por até esse
 *   tempo depois da última fala da IA (a conversa que atravessa 13h30 não troca de nome no meio).
 * - `reescreverFontes`: troca, no texto das Fontes (papel, produtos, negócio, demografia) e nas
 *   instruções extras, os OUTROS nomes da lista pelo nome de agora — é o que impede um «Sara»
 *   esquecido no papel de ganhar do relógio. Desligue se a clínica tem profissional com o mesmo nome.
 */

export const ID_NOME_POR_TURNO = 'nome-por-turno';

const HORA = /^([01]?\d|2[0-3]):([0-5]\d)$|^24:00$/;

const FaixaSchema = z.object({
  das: z.string().regex(HORA),
  ate: z.string().regex(HORA),
  nome: z.string().trim().min(1).max(60),
});

const ConfigSchema = z.object({
  faixas: z.array(FaixaSchema).min(1).max(12),
  continuidadeMin: z.number().int().min(0).max(24 * 60).default(120),
  reescreverFontes: z.boolean().default(true),
});

export type ConfigNomePorTurno = z.infer<typeof ConfigSchema>;

/** O nome escolhido para ESTE turno e o que mais o prompt precisa saber para não se contradizer. */
export interface NomeDaIa {
  nome: string;
  /** Todos os nomes da configuração — os que não são o de agora são os que a reescrita troca. */
  nomes: string[];
  reescreverFontes: boolean;
}

function minutos(hhmm: string): number {
  if (hhmm === '24:00') return 24 * 60;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Lê o JSON gravado na unidade. `null` = não há configuração utilizável. */
export function lerConfigNomePorTurno(bruto: unknown): ConfigNomePorTurno | null {
  if (bruto == null) return null;
  const r = ConfigSchema.safeParse(bruto);
  return r.success ? r.data : null;
}

/** Minutos desde a meia-noite, no relógio do fuso — nunca no do servidor. */
export function minutoLocal(agora: Date, tz: string): number {
  const partes = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(agora);
  const h = Number(partes.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(partes.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}

/** O nome da faixa que cobre este instante, ou `null` se nenhuma cobre. Primeira que casar vence. */
export function nomeDaFaixa(cfg: ConfigNomePorTurno, agora: Date, tz: string): string | null {
  const min = minutoLocal(agora, tz);
  for (const f of cfg.faixas) {
    const de = minutos(f.das);
    const ate = minutos(f.ate);
    if (de === ate) continue; // faixa vazia
    const dentro = de < ate ? min >= de && min < ate : min >= de || min < ate;
    if (dentro) return f.nome;
  }
  return null;
}

/** A porta: chave por unidade que NASCE DESLIGADA. Vazio = ninguém. */
export function nomePorTurnoLigado(
  slug: string | null | undefined,
  lista = process.env.NOME_POR_TURNO_SLUGS,
): boolean {
  if (!slug) return false;
  return automacaoLigada(slug, ID_NOME_POR_TURNO, lista);
}

function escapar(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** As letras com acento que um nome escrito sem acento («Cintia») ou com outro («Cíntia») pode ter. */
const VARIANTES: Record<string, string> = {
  a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ',
  A: 'AÁÀÂÃÄ', E: 'EÉÈÊË', I: 'IÍÌÎÏ', O: 'OÓÒÔÕÖ', U: 'UÚÙÛÜ', C: 'CÇ', N: 'NÑ',
};

/** O nome tolerante a acento: «Cíntia» casa «Cintia», «Cíntia» e «CÍNTIA». */
function semAcentoNoPadrao(nome: string): string {
  return [...nome.normalize('NFD').replace(/\p{M}/gu, '')]
    .map((ch) => (VARIANTES[ch] ? `[${VARIANTES[ch]}]` : escapar(ch)))
    .join('');
}

/**
 * O nome como palavra inteira ("Sara" não casa dentro de "Sarah" nem de "Nasara"), sem ligar para
 * acento. `soComoNome` exige a forma de NOME: inicial maiúscula («Sara») ou tudo em maiúsculas
 * («SARA») — assim a reescrita não troca uma palavra comum que coincida («rosa», «flor»).
 */
function regexNome(nome: string, o: { soComoNome: boolean }): RegExp {
  const base = semAcentoNoPadrao(nome);
  const corpo = o.soComoNome
    ? `(?:${base}|${semAcentoNoPadrao(nome.toUpperCase())})`
    : base;
  return new RegExp(`(?<![\\p{L}\\p{N}])${corpo}(?![\\p{L}\\p{N}])`, o.soComoNome ? 'gu' : 'giu');
}

/**
 * A fala se APRESENTA com este nome? Só vale quem assina — «aqui é a Sara», «sou a Sara», «me chamo
 * Sara», «meu nome é Sara», «Sara aqui» —, não quem cita: «Oi, Sara!» é o paciente se chamando como a
 * faixa, e não pode fixar o nome da IA.
 */
export function seApresentouComo(texto: string, nome: string): boolean {
  const n = semAcentoNoPadrao(nome);
  const art = '(?:a|o)\\s+';
  const antes = `(?:aqui\\s+(?:quem\\s+fala\\s+)?[eé]\\s+${art}|quem\\s+fala\\s+[eé]\\s+${art}|(?:eu\\s+)?sou\\s+${art}|me\\s+chamo\\s+|meu\\s+nome\\s+[eé]\\s+)`;
  const depois = `${n}(?![\\p{L}\\p{N}])(?=\\s*(?:aqui|falando)\\b)`;
  return (
    new RegExp(`(?<![\\p{L}\\p{N}])${antes}${n}(?![\\p{L}\\p{N}])`, 'iu').test(texto) ||
    new RegExp(`(?<![\\p{L}\\p{N}])${depois}`, 'iu').test(texto)
  );
}

/**
 * O nome que a conversa já está usando. `falas` são as falas da IA, da mais NOVA para a mais antiga.
 *
 * Conversa VIVA = cadeia de falas da IA em que a mais nova é de menos de `continuidadeMin` antes de
 * agora e cada uma é de menos de `continuidadeMin` depois da anterior (pausa maior que isso quebra
 * a cadeia: é outro atendimento). Dentro da cadeia, o nome é o da apresentação mais recente. A
 * janela conta da ÚLTIMA fala da IA, não da apresentação — a IA costuma se apresentar uma vez só.
 * `null` = ninguém se apresentou na cadeia, ou a conversa esfriou: vale o relógio.
 */
export function nomeJaEmUso(
  cfg: ConfigNomePorTurno,
  falas: ReadonlyArray<{ content: string; createdAt: Date }>,
  agora: Date,
): string | null {
  if (cfg.continuidadeMin <= 0) return null;
  const janela = cfg.continuidadeMin * 60_000;
  const nomes = [...new Set(cfg.faixas.map((f) => f.nome))];
  let referencia = agora.getTime();
  for (const f of falas) {
    if (referencia - f.createdAt.getTime() > janela) break; // a conversa esfriou aqui
    referencia = f.createdAt.getTime();
    const achado = nomes.find((n) => seApresentouComo(f.content, n));
    if (achado) return achado;
  }
  return null;
}

/**
 * O nome da IA para este turno, ou `null` quando nada muda (chave desligada, sem configuração, hora
 * fora das faixas). `emUso` é o nome que a conversa já ouviu, quando o chamador sabe — ele ganha do
 * relógio.
 */
export function resolverNomeDaIa(
  unit: Pick<Unit, 'slug' | 'businessHoursTimezone' | 'spineTimezone' | 'personaAgentTurnos'>,
  agora: Date = new Date(),
  emUso: string | null = null,
  lista = process.env.NOME_POR_TURNO_SLUGS,
): NomeDaIa | null {
  if (!nomePorTurnoLigado(unit.slug, lista)) return null;
  const cfg = lerConfigNomePorTurno(unit.personaAgentTurnos);
  if (!cfg) return null;
  const doRelogio = nomeDaFaixa(cfg, agora, fusoDaUnidade(unit));
  const nome = emUso && cfg.faixas.some((f) => f.nome === emUso) ? emUso : doRelogio;
  if (!nome) return null;
  return { nome, nomes: [...new Set(cfg.faixas.map((f) => f.nome))], reescreverFontes: cfg.reescreverFontes };
}

/**
 * Troca no texto os outros nomes da lista pelo de agora. Sem `reescreverFontes`, ou sem nada para
 * trocar, devolve o MESMO texto (mesma referência de conteúdo, byte a byte).
 */
export function reescreverNome(texto: string, n: NomeDaIa | null): string {
  if (!n || !n.reescreverFontes || !texto) return texto;
  let out = texto;
  for (const outro of n.nomes) {
    if (outro.toLowerCase() === n.nome.toLowerCase()) continue;
    out = out.replace(regexNome(outro, { soComoNome: true }), n.nome);
  }
  return out;
}

/** A regra que entra no prompt. Curta: vai em toda mensagem da unidade. */
export function regraDoNomeDaIa(n: NomeDaIa): string {
  const outros = n.nomes.filter((x) => x.toLowerCase() !== n.nome.toLowerCase());
  return (
    `NOME: neste momento você se chama ${n.nome}. É o ÚNICO nome que você usa para se apresentar e para ` +
    `assinar${outros.length ? `; se um trecho do histórico ou das fontes citar outro nome de atendente (${outros.join(', ')}), vale ESTE` : ''}. ` +
    'Não diga que seu nome muda por horário nem que "outra colega assume". ' +
    'Se você já se apresentou nesta conversa, não se apresente de novo.'
  );
}

/** Os campos de texto da unidade onde um nome de atendente escrito à mão pode estar. */
const CAMPOS_COM_NOME = ['sourcePapel', 'sourceProdutos', 'sourceNegocio', 'sourceDemografia', 'personaGreeting', 'systemPrompt'] as const;

/**
 * Onde a unidade-cópia guarda o nome aplicado. Propriedade com chave `Symbol`: o spread (`{ ...unit }`)
 * de um refactor futuro a leva junto, o que um WeakMap por identidade do objeto não faria.
 */
const NOME_APLICADO = Symbol('nome-da-ia-aplicado');

export function nomeAplicadoNaUnidade(unit: object): NomeDaIa | null {
  return (unit as { [NOME_APLICADO]?: NomeDaIa })[NOME_APLICADO] ?? null;
}

/**
 * A unidade como o prompt deve enxergá-la neste turno: `personaAgentName` = o nome de agora (é o campo
 * que TODOS os pontos que montam o nome já leem — persona, bloco da rede, régua) e os outros nomes da
 * lista trocados pelo de agora nos textos da unidade. Sem nome (`null`) devolve a MESMA unidade, sem
 * copiar nada: com a chave desligada o prompt sai byte a byte o da main.
 */
export function aplicarNomeDaIa<T extends Unit>(unit: T, n: NomeDaIa | null): T {
  if (!n) return unit;
  const copia: T = { ...unit, personaAgentName: n.nome };
  for (const campo of CAMPOS_COM_NOME) {
    const v = copia[campo];
    if (typeof v === 'string') (copia as Record<string, unknown>)[campo] = reescreverNome(v, n);
  }
  (copia as { [NOME_APLICADO]?: NomeDaIa })[NOME_APLICADO] = n;
  return copia;
}

/**
 * O nome que um texto fixo da régua (a instrução da cutucada) deve usar. `undefined` = o texto de
 * sempre. Com a chave ligada na unidade mas sem nome da faixa (hora fora das faixas), vale o
 * `personaAgentName` da unidade, o mesmo que o prompt de sistema usa — senão os dois se contradizem.
 */
export function nomeParaTextoFixo(
  unit: Pick<Unit, 'slug' | 'personaAgentName'>,
  aplicado: NomeDaIa | null,
  lista = process.env.NOME_POR_TURNO_SLUGS,
): string | undefined {
  if (aplicado) return aplicado.nome;
  if (!nomePorTurnoLigado(unit.slug, lista)) return undefined;
  return unit.personaAgentName?.trim() || undefined;
}

/**
 * Os exemplos escritos à mão nas intenções da régua («aqui é a Sofia 😊 não quero te deixar sem sua
 * consulta…») citam o nome da rede. Com nome aplicado, o exemplo passa a citar o dele. Sem nome
 * (`undefined`), o texto volta intacto.
 */
export function nomeNaIntencao(intencao: string, nome: string | undefined): string {
  if (!nome) return intencao;
  return intencao.replace(/(?<![\p{L}\p{N}])Sofia(?![\p{L}\p{N}])/gu, nome);
}
