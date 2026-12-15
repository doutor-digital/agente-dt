/**
 * FOTO DOS CONTATOS no CRM (15/12/2026): a lista, o topo da conversa e a bolinha do áudio mostram a foto do paciente no lugar das iniciais.
 * O Chatwoot já faz isso sozinho quando o contato TEM avatar; o que faltava era o avatar: a Meta não manda foto nos números oficiais (Kapso).
 * Aqui um processo de fundo, devagar, pergunta a foto do WhatsApp à instância Evolution da MESMA unidade e grava no contato (`avatar_url`; o Chatwoot baixa).
 *
 * Regras (cada uma tem teste):
 *  - NASCE DESLIGADO: sem `CHATWOOT_FOTOS_CONTATOS_CONTAS` (ids de contas do Chatwoot, separados por vírgula) nada roda. Com a conta na lista e SEM `CHATWOOT_FOTOS_CONTATOS_MODO=ligado` vale o
 *    SECO: só lê o Chatwoot e conta quantos contatos entrariam; não chama a Evolution, não grava no contato, não grava no banco.
 *  - Só contato SEM avatar, com conversa nos últimos N dias (`CHATWOOT_FOTOS_CONTATOS_DIAS`, padrão 30) numa caixa que fala com paciente (oficial ou Evolution) da unidade.
 *  - A instância é a da MESMA unidade (a caixa `evolution` dela em `unit_chatwoot_caixa`); unidade sem instância fica de fora. Nome de instância, número e chave nunca moram no código.
 *    A chave da instância vem de `CHATWOOT_FOTOS_EVO_CHAVES` (`slug=chave;slug2=chave2`); a URL, de `CHATWOOT_FOTOS_EVO_URL` (ou `HISTORICO_EVO_URL`, ou o endereço de sempre).
 *  - DEVAGAR: no máximo 1 consulta a cada 3 s e uma volta a cada 20 min, no mínimo (os dois pisos não se mudam por variável, só se alongam), e um teto por 24 h
 *    (`CHATWOOT_FOTOS_CONTATOS_TETO_DIA`: padrão 30; a variável vai de 30 até a TRAVA de 150, nunca mais). Lote por volta limitado.
 *  - SÓ LIGA COM A INSTÂNCIA CONECTADA: antes de cada volta pergunta `GET /instance/connectionState`; se não vier `open`, a volta é pulada sem gravar nada (uma instância desconectada ou freada
 *    responde 200 com foto nula, e isso virava «sem foto» por 30 dias). E se TODAS as 30 primeiras consultas da volta vierem sem foto, a volta para sem gravar nada (com log).
 *  - LEMBRA quem já foi tentado (achou ou não): uma linha em `chatwoot_regua_disparo` (regra `foto-contato`, conversa 0, `texto` = achou|sem-foto) e só tenta de novo depois de
 *    `CHATWOOT_FOTOS_CONTATOS_REPETIR_DIAS` (padrão 30). Cada consulta é gravada NA HORA (o teto vale entre voltas e reinícios): `falha` e `so-null` ficam «em dúvida» por 1 dia, só `achou`/`sem-foto`/`ja-tinha` valem 30; 3 falhas seguidas ou resposta 401/403/404/429 (QUALQUER 404: a Evolution não responde 404 por número) param a volta.
 *  - A foto só vale se a resposta é do MESMO telefone consultado (o `wuid` confere); resposta de outro número é descartada.
 *  - Nunca imprime telefone, nome, endereço da foto nem chave: o log só tem contagem.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { URL_PADRAO } from './historico-whatsapp.js';
import { mesmoTelefone } from './chatwoot-lida.js';
import { unidadesConfiguradas, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, contextoDoAmbiente, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

export const REGRA_DA_FOTO = 'foto-contato';
/** o piso entre duas consultas à Evolution: a variável pode ENCOMPRIDAR o intervalo, nunca encurtar */
export const INTERVALO_MINIMO_MS = 3_000;
/** o teto diário: PADRÃO de 30 por dia; a variável pode subir, mas NUNCA acima da TRAVA de 150, e nunca abaixo de 30 (a amostra do «só null» precisa de 30 consultas) */
export const TETO_PADRAO = 30;
export const TETO_MINIMO = 30;
export const TETO_TRAVA = 150;
/** as primeiras consultas de uma volta que decidem o «só null»: se TODAS vierem sem foto, a volta para sem gravar nada (instância freada/desconectada responde 200 com foto nula) */
export const AMOSTRA_DO_SO_NULL = 30;
/** o piso entre duas voltas: a variável pode ALONGAR o ciclo, nunca encurtar */
export const CICLO_MINIMO_MS = 20 * 60_000;
const DIAS_PADRAO = 30;
const REPETIR_PADRAO = 30;
/** quantos contatos uma volta consulta no máximo (a volta dura ~lote × intervalo) */
export const LOTE_POR_VOLTA = 40;
const MAX_PAGINAS_POR_CAIXA = 40;
const FALHAS_SEGUIDAS_PARA_PARAR = 3;
const MAX_FALHAS_POR_CONTATO = 3;
const CONFERIR_INSTANCIA_A_CADA = 5;
const LISTA_VALE_MS = 6 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;

export interface ConfigDasFotos {
  contas: number[];
  modo: 'seco' | 'ligado';
  tetoPorDia: number;
  intervaloMs: number;
  dias: number;
  repetirDias: number;
  url: string;
  chaves: Readonly<Record<string, string>>;
}

/** Inteiro entre `min` e `max`; fora disso (ou lixo) vale o padrão. A TRAVA do teto não é «padrão»: ver `inteiroComTrava`. */
function inteiro(v: string | undefined, padrao: number, min: number, max: number): number {
  const n = Number(String(v ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
}

/** O teto das 24 h: lixo = 30; abaixo de 30 vale 30; acima da TRAVA vale a TRAVA (qualquer número, até «1e20»). */
export function tetoDoDia(v: string | undefined): number {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) && n >= 1 ? Math.min(TETO_TRAVA, Math.max(TETO_MINIMO, Math.floor(n))) : TETO_PADRAO;
}

/** O ciclo entre voltas: o da variável, mas nunca menor que 20 min. Lixo = 20 min. */
export function cicloDasFotosMs(e: NodeJS.ProcessEnv = process.env): number {
  const n = Number(String(e.CHATWOOT_FOTOS_CONTATOS_CICLO_MS ?? '').trim());
  return Number.isFinite(n) && n > 0 ? Math.max(CICLO_MINIMO_MS, n) : CICLO_MINIMO_MS;
}

export function configDasFotos(e: NodeJS.ProcessEnv = process.env): ConfigDasFotos {
  const contas = [...new Set(String(e.CHATWOOT_FOTOS_CONTATOS_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
  const chaves: Record<string, string> = {};
  for (const parte of String(e.CHATWOOT_FOTOS_EVO_CHAVES ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i <= 0) continue;
    const slug = parte.slice(0, i).trim();
    const chave = parte.slice(i + 1).trim();
    if (slug && chave) chaves[slug] = chave;
  }
  return {
    contas,
    modo: String(e.CHATWOOT_FOTOS_CONTATOS_MODO ?? '').trim().toLowerCase() === 'ligado' ? 'ligado' : 'seco',
    tetoPorDia: tetoDoDia(e.CHATWOOT_FOTOS_CONTATOS_TETO_DIA),
    intervaloMs: Math.max(INTERVALO_MINIMO_MS, inteiro(e.CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS, INTERVALO_MINIMO_MS, 0, 600_000)),
    dias: inteiro(e.CHATWOOT_FOTOS_CONTATOS_DIAS, DIAS_PADRAO, 1, 365),
    repetirDias: inteiro(e.CHATWOOT_FOTOS_CONTATOS_REPETIR_DIAS, REPETIR_PADRAO, 1, 365),
    url: (e.CHATWOOT_FOTOS_EVO_URL?.trim() || e.HISTORICO_EVO_URL?.trim() || URL_PADRAO).replace(/\/+$/, ''),
    chaves,
  };
}

// ── o mapa unidade → caixas → instância ───────────────────────────────────────────────────────────

export interface AlvoDaUnidade {
  slug: string;
  /** as caixas que falam com paciente (oficial e Evolution); a de histórico fica de fora */
  caixas: number[];
  /** a caixa Evolution e a instância dela: é por ela que a foto é pedida */
  caixaEvolution: number;
  instancia: string;
}

/** As unidades da conta que TÊM instância Evolution (as outras não entram). `contaDoAmbiente` = a conta das unidades sem conta própria. */
export function alvosDaConta(conta: number, contaDoAmbiente: number | null, unidades: readonly ConfigChatwootUnidade[] = unidadesConfiguradas()): AlvoDaUnidade[] {
  const alvos: AlvoDaUnidade[] = [];
  for (const u of unidades) {
    if ((u.contaId ?? contaDoAmbiente) !== conta) continue;
    const evo = u.caixas.find((c) => c.tipo === 'evolution' && typeof c.instanciaEvolution === 'string' && c.instanciaEvolution.trim());
    if (!evo) continue;
    const caixas = u.caixas.filter((c) => c.tipo === 'cloud' || c.tipo === 'evolution').map((c) => c.id);
    alvos.push({ slug: u.slug, caixas, caixaEvolution: evo.id, instancia: evo.instanciaEvolution!.trim() });
  }
  return alvos;
}

// ── quem entra (puro) ─────────────────────────────────────────────────────────────────────────────

export interface Candidato {
  contatoId: number;
  telefone: string;
  atividade: number;
  /** quantas vezes esta fila já falhou com ele (só em memória) */
  falhas?: number;
}

/** Só dígitos, 10 a 15 (o telefone do contato do Chatwoot vem como «+55…»); qualquer outra coisa (robô do QR, Instagram sem número) não vale. */
export function telefoneValido(bruto: unknown): string | null {
  const d = String(bruto ?? '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d : null;
}

/** A conversa da lista do Chatwoot → candidato, `'velha'` (a atividade é anterior ao corte: como a lista vem da mais nova para a mais velha, a leitura pode parar) ou `null` (não serve). */
export function candidatoDaConversa(c: any, desdeSeg: number): Candidato | 'velha' | null {
  const atividade = Number(c?.last_activity_at ?? c?.timestamp);
  if (Number.isFinite(atividade) && atividade > 0 && atividade < desdeSeg) return 'velha';
  const s = c?.meta?.sender;
  const contatoId = Number(s?.id);
  if (!Number.isInteger(contatoId) || contatoId <= 0) return null;
  if (typeof s?.thumbnail === 'string' && s.thumbnail.trim()) return null; // já tem foto
  const telefone = telefoneValido(s?.phone_number);
  if (!telefone) return null;
  if (Array.isArray(c?.labels) && c.labels.some((l: unknown) => String(l) === 'historico')) return null;
  return { contatoId, telefone, atividade: Number.isFinite(atividade) ? atividade : 0 };
}

/** Lê as páginas de uma caixa, da conversa mais recente para a mais velha, até o corte, o fim ou o teto de páginas. Sem repetir contato. */
export async function candidatosDaCaixa(lerPagina: (pagina: number) => Promise<unknown[]>, desdeSeg: number, vistos: Set<number>, maxPaginas = MAX_PAGINAS_POR_CAIXA): Promise<{ candidatos: Candidato[]; truncado: boolean }> {
  const candidatos: Candidato[] = [];
  for (let p = 1; p <= maxPaginas; p++) {
    const pagina = await lerPagina(p);
    if (!pagina.length) return { candidatos, truncado: false };
    for (const c of pagina) {
      const r = candidatoDaConversa(c, desdeSeg);
      if (r === 'velha') return { candidatos, truncado: false };
      if (!r || vistos.has(r.contatoId)) continue;
      vistos.add(r.contatoId);
      candidatos.push(r);
    }
  }
  return { candidatos, truncado: true };
}

// ── a volta (puro: tudo de fora entra por `PortasDasFotos`) ──────────────────────────────────────

export type ResultadoDaBusca = { tipo: 'foto'; url: string } | { tipo: 'sem-foto' } | { tipo: 'falha'; fatal: boolean };

export interface PortasDasFotos {
  agora(): number;
  dormir(ms: number): Promise<void>;
  /** quantas consultas à Evolution já foram feitas (de qualquer resultado) desde `desdeMs`, nesta caixa */
  tentativasDesde(caixa: number, desdeMs: number): Promise<number>;
  /** os contatos que não se consulta de novo: `achou`/`sem-foto`/`ja-tinha` desde `desdeMs`, `so-null`/`falha` desde `duvidaDesdeMs` */
  jaTentados(caixa: number, desdeMs: number, duvidaDesdeMs: number): Promise<Set<number>>;
  /**
   * Grava a consulta NA HORA (é o que faz o teto de 24 h valer entre voltas e reinícios). `achou`, `sem-foto` e `ja-tinha` (a Evolution achou a foto, mas o contato já tinha ganhado uma)
   * valem `repetirDias`; `so-null` (sem foto numa volta que não viu foto nenhuma) e `falha` valem 1 dia.
   */
  registrar(caixa: number, contatoId: number, resultado: 'achou' | 'sem-foto' | 'ja-tinha' | 'so-null' | 'falha'): Promise<void>;
  /** a instância da unidade está conectada (`open`)? Qualquer outra resposta, ou erro, vale «não» */
  instanciaAberta(): Promise<boolean>;
  buscarFoto(telefone: string): Promise<ResultadoDaBusca>;
  /** o contato ainda está sem foto? (a lista pode ter horas: alguém pode ter posto uma foto, e a do WhatsApp não a sobrescreve) */
  semFotoAinda(contatoId: number): Promise<boolean>;
  gravarAvatar(contatoId: number, url: string): Promise<void>;
}

export type MotivoDoFim = 'fim' | 'teto' | 'lote' | 'falhas' | 'fatal' | 'seco' | 'sem-candidato' | 'desconectada' | 'so-null';

export interface ResumoDaVolta {
  motivo: MotivoDoFim;
  candidatos: number;
  consultados: number;
  achou: number;
  semFoto: number;
  jaTinha: number;
  falhas: number;
}

/**
 * Consulta, um por vez e com o intervalo, os candidatos que ainda não foram tentados. Devolve os que sobraram (a próxima volta continua dali).
 * SECO: nada além de contar (não consulta, não grava, não lembra).
 *
 * Ordem dos portões (nada é gravado antes de passar por eles): folga no teto de 24 h para a amostra inteira → instância `open` (reconferida a cada 5 consultas).
 * Cada consulta é gravada NA HORA (o teto vale entre voltas e reinícios). O «sem foto» fica SEGURADO até a volta ver uma foto de verdade: uma instância freada ou desconectada
 * responde 200 com foto nula, e isso não pode virar «sem foto» por 30 dias. Se a amostra (30) fecha sem foto nenhuma, a volta para; o que ficou segurado vira `so-null` (1 dia).
 */
export async function voltaDasFotos(
  alvo: Pick<AlvoDaUnidade, 'caixaEvolution'>,
  fila: Candidato[],
  cfg: Pick<ConfigDasFotos, 'modo' | 'tetoPorDia' | 'intervaloMs' | 'repetirDias'> & { amostra?: number },
  portas: PortasDasFotos,
): Promise<{ resumo: ResumoDaVolta; sobra: Candidato[] }> {
  const resumo: ResumoDaVolta = { motivo: 'fim', candidatos: 0, consultados: 0, achou: 0, semFoto: 0, jaTinha: 0, falhas: 0 };
  const caixa = alvo.caixaEvolution;
  const agora = portas.agora();
  const tentados = await portas.jaTentados(caixa, agora - cfg.repetirDias * DIA_MS, agora - DIA_MS);
  const pendentes = fila.filter((c) => !tentados.has(c.contatoId));
  resumo.candidatos = pendentes.length;
  if (cfg.modo !== 'ligado') return { resumo: { ...resumo, motivo: 'seco' }, sobra: pendentes };
  if (!pendentes.length) return { resumo: { ...resumo, motivo: 'sem-candidato' }, sobra: [] };
  const amostra = cfg.amostra ?? AMOSTRA_DO_SO_NULL;
  let restante = cfg.tetoPorDia - (await portas.tentativasDesde(caixa, agora - DIA_MS));
  // a volta só roda com folga para a amostra inteira: sem ela o «só null» nunca seria julgado (o teto de 24 h devolve as vagas aos poucos)
  if (restante < amostra) return { resumo: { ...resumo, motivo: 'teto' }, sobra: pendentes };
  // instância desconectada ou freada: a Evolution responde 200 com foto nula; nada disso pode virar «sem foto» por 30 dias
  if (!(await portas.instanciaAberta().catch(() => false))) return { resumo: { ...resumo, motivo: 'desconectada' }, sobra: pendentes };
  let seguidas = 0;
  let proximo = 0;
  /** o «sem foto» ainda não confirmado por uma foto de verdade NESTA volta */
  const seguradas: Candidato[] = [];
  let confirmada = false;
  const confirmar = async () => {
    confirmada = true;
    for (const x of seguradas.splice(0)) await portas.registrar(caixa, x.contatoId, 'sem-foto');
  };
  /** quem falhou volta ao fim da fila, mas só até `MAX_FALHAS_POR_CONTATO`: um número que sempre dá erro não trava a fila para sempre */
  const falhados: Candidato[] = [];
  const falhou = async (c: Candidato) => {
    await portas.registrar(caixa, c.contatoId, 'falha'); // gasta do teto e some da fila por 1 dia
    restante--;
    resumo.falhas++;
    seguidas++;
    const n = (c.falhas ?? 0) + 1;
    if (n < MAX_FALHAS_POR_CONTATO) falhados.push({ ...c, falhas: n });
  };
  while (proximo < pendentes.length) {
    if (restante <= 0) {
      resumo.motivo = 'teto';
      break;
    }
    if (resumo.consultados >= LOTE_POR_VOLTA) {
      resumo.motivo = 'lote';
      break;
    }
    if (resumo.consultados > 0) {
      await portas.dormir(cfg.intervaloMs);
      // a instância pode cair no meio da volta: reconfere de tempos em tempos
      if (resumo.consultados % CONFERIR_INSTANCIA_A_CADA === 0 && !(await portas.instanciaAberta().catch(() => false))) {
        resumo.motivo = 'desconectada';
        break;
      }
    }
    const c = pendentes[proximo++]!;
    resumo.consultados++;
    let r: ResultadoDaBusca;
    try {
      r = await portas.buscarFoto(c.telefone);
    } catch {
      r = { tipo: 'falha', fatal: false };
    }
    if (r.tipo === 'falha') {
      await falhou(c);
      if (r.fatal) {
        resumo.motivo = 'fatal';
        break;
      }
      if (seguidas >= FALHAS_SEGUIDAS_PARA_PARAR) {
        resumo.motivo = 'falhas';
        break;
      }
      continue;
    }
    if (r.tipo === 'sem-foto') {
      seguidas = 0;
      restante--;
      resumo.semFoto++;
      if (confirmada) await portas.registrar(caixa, c.contatoId, 'sem-foto');
      else {
        seguradas.push(c);
        if (seguradas.length >= amostra) {
          // a amostra fechou SEM foto nenhuma (falha de rede não conta como foto): instância freada ou sem acesso
          resumo.motivo = 'so-null';
          break;
        }
      }
      continue;
    }
    try {
      if (!(await portas.semFotoAinda(c.contatoId))) {
        // já ganhou foto (da equipe, de outra volta): não se sobrescreve. A consulta à Evolution foi feita: gasta do teto e fica anotada
        seguidas = 0;
        restante--;
        resumo.jaTinha++;
        await portas.registrar(caixa, c.contatoId, 'ja-tinha');
        await confirmar(); // a Evolution devolveu uma foto de verdade
        continue;
      }
      await portas.gravarAvatar(c.contatoId, r.url);
    } catch {
      await falhou(c); // o Chatwoot recusou: não fica lembrado como «achou»
      if (seguidas >= FALHAS_SEGUIDAS_PARA_PARAR) {
        resumo.motivo = 'falhas';
        break;
      }
      continue;
    }
    seguidas = 0;
    restante--;
    resumo.achou++;
    await portas.registrar(caixa, c.contatoId, 'achou');
    await confirmar(); // houve foto: a instância responde de verdade, os «sem foto» segurados valem
  }
  // o que ficou segurado numa volta sem foto nenhuma (parou por fatal/falhas/fim/teto/so-null) fica EM DÚVIDA por 1 dia, nunca «sem foto» por 30
  for (const x of seguradas) await portas.registrar(caixa, x.contatoId, 'so-null');
  return { resumo, sobra: [...pendentes.slice(proximo), ...falhados] };
}

// ── as portas de verdade ──────────────────────────────────────────────────────────────────────────

/** O endereço da foto só vale se for https (o Chatwoot o baixa por conta própria). */
export function urlDaFotoValida(u: unknown): string | null {
  if (typeof u !== 'string') return null;
  try {
    const x = new URL(u.trim());
    return x.protocol === 'https:' ? x.toString() : null;
  } catch {
    return null;
  }
}

/** `GET /instance/connectionState/<instância>` → está `open`? Erro, recusa ou qualquer outro estado = não. */
export async function instanciaEstaAberta(o: { url: string; instancia: string; chave: string }, buscar: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await buscar(`${o.url}/instance/connectionState/${encodeURIComponent(o.instancia)}`, { headers: { apikey: o.chave }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return false;
    const j = (await r.json().catch(() => null)) as { instance?: { state?: unknown }; state?: unknown } | null;
    return String(j?.instance?.state ?? j?.state ?? '').toLowerCase() === 'open';
  } catch {
    return false;
  }
}

export async function buscarFotoNaEvolution(
  o: { url: string; instancia: string; chave: string; telefone: string },
  buscar: typeof fetch = fetch,
): Promise<ResultadoDaBusca> {
  let r: Response;
  try {
    r = await buscar(`${o.url}/chat/fetchProfilePictureUrl/${encodeURIComponent(o.instancia)}`, {
      method: 'POST',
      headers: { apikey: o.chave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: o.telefone }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { tipo: 'falha', fatal: false };
  }
  // recusa de chave, instância que não existe (QUALQUER 404: a Evolution não responde 404 por número) e freio: parar a volta, sem gravar nada (insistir só piora)
  if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 429) return { tipo: 'falha', fatal: true };
  if (!r.ok) return { tipo: 'falha', fatal: false };
  const j = (await r.json().catch(() => null)) as { wuid?: unknown; profilePictureUrl?: unknown } | null;
  const url = urlDaFotoValida(j?.profilePictureUrl);
  if (!url) return { tipo: 'sem-foto' };
  // a resposta tem de ser do telefone perguntado: sem o `wuid`, ou com o de outro número, nunca vira foto deste contato (na dúvida, sem foto)
  const wuid = typeof j?.wuid === 'string' ? j.wuid : '';
  if (!/@s\.whatsapp\.net$/.test(wuid) || !mesmoTelefone(wuid.split('@')[0]!, o.telefone)) return { tipo: 'sem-foto' };
  return { tipo: 'foto', url };
}

const RESULTADOS_LEMBRADOS = ['achou', 'sem-foto', 'ja-tinha'];
const RESULTADOS_EM_DUVIDA = ['so-null', 'falha'];

function portasReais(alvo: AlvoDaUnidade, cfg: ConfigDasFotos, ctx: ContextoChatwoot, chave: string): PortasDasFotos {
  const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
  return {
    agora: () => Date.now(),
    dormir,
    // o teto vem SÓ do banco (toda consulta é gravada na hora): vale entre voltas, deploys e reinícios
    async tentativasDesde(caixa, desdeMs) {
      return prisma.chatwootReguaDisparo.count({ where: { caixa, conversationId: 0, regra: REGRA_DA_FOTO, criadoEm: { gte: new Date(desdeMs) } } });
    },
    async jaTentados(caixa, desdeMs, duvidaDesdeMs) {
      const linhas = await prisma.chatwootReguaDisparo.findMany({
        where: {
          caixa,
          conversationId: 0,
          regra: REGRA_DA_FOTO,
          OR: [
            { texto: { in: RESULTADOS_LEMBRADOS }, criadoEm: { gte: new Date(desdeMs) } },
            { texto: { in: RESULTADOS_EM_DUVIDA }, criadoEm: { gte: new Date(duvidaDesdeMs) } },
          ],
        },
        select: { chave: true },
      });
      return new Set(linhas.map((l) => Number(l.chave.split(':')[0])).filter((n) => Number.isInteger(n)));
    },
    async semFotoAinda(contatoId) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}`, { baixa: true, origem: 'fotos-contatos' })) as { payload?: { thumbnail?: unknown }; thumbnail?: unknown } | null;
      const t = r?.payload?.thumbnail ?? r?.thumbnail;
      return !(typeof t === 'string' && t.trim());
    },
    async registrar(caixa, contatoId, resultado) {
      try {
        // a chave leva o dia: passada a janela de repetição, o mesmo contato pode ganhar outra linha (a UNIQUE nunca bloqueia a nova tentativa)
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: 0, regra: REGRA_DA_FOTO, chave: `${contatoId}:${Math.floor(Date.now() / DIA_MS)}:${resultado}`, modo: 'ligado', texto: resultado } });
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err;
      }
    },
    instanciaAberta: () => instanciaEstaAberta({ url: cfg.url, instancia: alvo.instancia, chave }),
    buscarFoto: (telefone) => buscarFotoNaEvolution({ url: cfg.url, instancia: alvo.instancia, chave, telefone }),
    async gravarAvatar(contatoId, url) {
      await chamar(ctx, 'PATCH', `contacts/${contatoId}`, { corpo: { avatar_url: url }, baixa: true, origem: 'fotos-contatos' });
    },
  };
}

async function listarCandidatos(ctx: ContextoChatwoot, alvo: AlvoDaUnidade, dias: number, agora: number): Promise<{ candidatos: Candidato[]; truncado: boolean }> {
  const desdeSeg = Math.floor(agora / 1000) - dias * 86_400;
  const vistos = new Set<number>();
  const todos: Candidato[] = [];
  let truncado = false;
  for (const caixa of alvo.caixas) {
    const r = await candidatosDaCaixa(async (pagina) => {
      const resp = (await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: String(pagina) }, baixa: true, origem: 'fotos-contatos' })) as { data?: { payload?: unknown[] }; payload?: unknown[] } | null;
      const lista = resp?.data?.payload ?? resp?.payload ?? [];
      return Array.isArray(lista) ? lista : [];
    }, desdeSeg, vistos);
    todos.push(...r.candidatos);
    truncado = truncado || r.truncado;
  }
  todos.sort((a, b) => b.atividade - a.atividade); // quem falou por último primeiro
  return { candidatos: todos, truncado };
}

// ── o worker ──────────────────────────────────────────────────────────────────────────────────────

const CICLO_MS = cicloDasFotosMs();
const PRIMEIRO_CICLO_MS = 4 * 60_000;
let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;
/** a fila de cada unidade (em memória; o banco é quem lembra quem já foi tentado, então um reinício só refaz a leitura) */
const filas = new Map<string, { fila: Candidato[]; listadoEm: number }>();
/** o motivo da última volta de cada unidade (só para o log não repetir o mesmo aviso a cada 20 min) */
const motivoAnterior = new Map<string, string>();

/** Uma volta por unidade das contas ligadas. Nunca lança. */
export async function varrerAsFotos(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const cfg = configDasFotos(env);
    if (!cfg.contas.length) return;
    const base = contextoDoAmbiente(env);
    if (!base) return;
    const contaAmbiente = contaChatwootDoAmbiente(env)?.conta ?? null;
    for (const conta of cfg.contas) {
      for (const alvo of alvosDaConta(conta, contaAmbiente)) {
        try {
          const chave = cfg.chaves[alvo.slug];
          if (cfg.modo === 'ligado' && !chave) {
            logger.warn({ unit: alvo.slug }, 'fotos-contatos: sem a chave da instância (CHATWOOT_FOTOS_EVO_CHAVES) — a unidade não roda');
            continue;
          }
          const ctx = contextoDaCaixa(base, alvo.caixaEvolution, env);
          if (!ctx?.conta) continue;
          const agora = Date.now();
          let estado = filas.get(alvo.slug);
          if (!estado || (!estado.fila.length && agora - estado.listadoEm > LISTA_VALE_MS) || agora - estado.listadoEm > DIA_MS) {
            const l = await listarCandidatos(ctx, alvo, cfg.dias, agora);
            estado = { fila: l.candidatos, listadoEm: agora };
            filas.set(alvo.slug, estado);
            if (l.truncado) logger.warn({ unit: alvo.slug }, 'fotos-contatos: a lista de conversas bateu o teto de páginas — os mais antigos ficam para depois');
          }
          const { resumo, sobra } = await voltaDasFotos(alvo, estado.fila, cfg, portasReais(alvo, cfg, ctx, chave ?? ''));
          estado.fila = sobra;
          // aviso só no que importa: volta que PAROU por motivo anormal (só null, recusa, falhas) ou que mudou de situação (instância fora, teto); o resto repetido a cada ciclo vai para debug
          const anormal = ['so-null', 'fatal', 'falhas'].includes(resumo.motivo);
          const mudou = motivoAnterior.get(alvo.slug) !== resumo.motivo;
          motivoAnterior.set(alvo.slug, resumo.motivo);
          const nivel = anormal || (resumo.motivo === 'desconectada' && mudou) ? logger.warn : resumo.consultados > 0 || mudou ? logger.info : logger.debug;
          nivel.call(logger, { unit: alvo.slug, modo: cfg.modo, ...resumo, naFila: sobra.length }, anormal || resumo.motivo === 'desconectada' ? `fotos-contatos: volta parada ou pulada (${resumo.motivo})` : 'fotos-contatos: volta');
        } catch (err) {
          // só a classe e o status: a mensagem do erro do Chatwoot pode trazer o corpo da resposta (nome, endereço da foto)
          logger.warn({ status: (err as { status?: number })?.status ?? null, erro: (err as Error)?.name ?? 'Error', unit: alvo.slug }, 'fotos-contatos: a volta falhou (ignorado)');
        }
      }
    }
  } finally {
    rodando = false;
  }
}

export function startFotosContatosWorker(): void {
  if (timer) return;
  if (!configDasFotos().contas.length) {
    logger.info('fotos-contatos: sem contas em CHATWOOT_FOTOS_CONTATOS_CONTAS — worker não sobe');
    return;
  }
  primeira = setTimeout(() => void varrerAsFotos(), PRIMEIRO_CICLO_MS);
  timer = setInterval(() => void varrerAsFotos(), CICLO_MS);
  logger.info('fotos-contatos: worker iniciado');
}

export function stopFotosContatosWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}

/** Só para teste. */
export function _esquecerAsFilas(): void {
  filas.clear();
  motivoAnterior.clear();
}
