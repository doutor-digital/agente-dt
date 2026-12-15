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
 *  - DEVAGAR (pisos e tetos que a variável nunca fura, só ajusta DENTRO deles): consulta a cada 3 s a 10 min; volta a cada 20 min a 24 h; teto por 24 h de 30 a 150, PADRÃO 60.
 *    Lote por volta limitado (40).
 *  - SÓ COM A INSTÂNCIA CONECTADA: antes de cada volta (e a cada 5 consultas) `GET /instance/connectionState`; se não vier `open`, a volta é pulada (aviso no log quando a situação muda; a repetição vai para debug). Uma instância
 *    desconectada ou freada responde 200 com foto nula, e isso não pode virar «sem foto» por 30 dias.
 *  - UMA CONSULTA = UMA LINHA em `chatwoot_regua_disparo` (regra `foto-contato`, conversa 0), gravada NA HORA: o teto de 24 h conta essas linhas e vale entre voltas, deploys e reinícios.
 *    `texto`: `achou` | `ja-tinha` | `sem-foto` valem `CHATWOOT_FOTOS_CONTATOS_REPETIR_DIAS` (30 dias); `so-null` e `falha` valem 1 dia.
 *    Resposta sem foto grava `so-null`. Se a volta achar ao menos UMA foto de verdade (a instância responde), as `so-null` DESTA volta são PROMOVIDAS a `sem-foto` (UPDATE da mesma linha).
 *    Se as 30 primeiras consultas da volta vierem todas sem foto, a volta para; elas ficam `so-null` (1 dia) e não há nada a desfazer.
 *  - Quando 401/403/404/429 (QUALQUER 404: a Evolution não responde 404 por número) param a volta, NADA é gravado no contato: a culpa não é dele. 3 falhas seguidas também param a volta.
 *  - Volta que para por recusa OU por «só null» PAUSA a unidade por 3 h; a pausa é uma linha no banco (`foto-contato-pausa`), então sobrevive a deploy e reinício.
 *  - O contato é conferido no Chatwoot ANTES de consultar a Evolution (já tem foto = pula, sem consulta, sem linha, sem gastar teto).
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
/** o intervalo entre duas consultas à Evolution: de 3 s (piso) a 10 min; fora disso trava na ponta, nunca volta ao padrão */
export const INTERVALO_MINIMO_MS = 3_000;
export const INTERVALO_MAXIMO_MS = 10 * 60_000;
/** o teto das 24 h: PADRÃO 60 (maior que a amostra, para uma volta interrompida não travar a unidade por um dia), de 30 até a TRAVA de 150 */
export const TETO_PADRAO = 60;
export const TETO_MINIMO = 30;
export const TETO_TRAVA = 150;
/** as primeiras consultas de uma volta sem foto nenhuma que fazem a volta parar (instância freada/desconectada responde 200 com foto nula) */
export const AMOSTRA_DO_SO_NULL = 30;
/** o ciclo entre voltas: de 20 min a 24 h (acima de 2^31−1 ms o Node trocaria por 1 ms: o teto fica bem antes) */
export const CICLO_MINIMO_MS = 20 * 60_000;
export const CICLO_MAXIMO_MS = 24 * 60 * 60_000;
const DIAS_PADRAO = 30;
const REPETIR_PADRAO = 30;
/** quantos contatos uma volta consulta no máximo (a volta dura ~lote × intervalo) */
export const LOTE_POR_VOLTA = 40;
const MAX_PAGINAS_POR_CAIXA = 40;
const FALHAS_SEGUIDAS_PARA_PARAR = 3;
const CONFERIR_INSTANCIA_A_CADA = 5;
/** espera depois de cada contato que já tinha foto (conferência sem consulta à Evolution): evita rajada de leituras no Chatwoot */
export const PAUSA_ENTRE_CONFERENCIAS_MS = 500;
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

/** Inteiro entre `min` e `max`; fora disso (ou lixo) vale o padrão. */
function inteiro(v: string | undefined, padrao: number, min: number, max: number): number {
  const n = Number(String(v ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
}

/** Número da variável TRAVADO entre `min` e `max` (nunca volta ao padrão por estar fora: fora vira a ponta). Lixo (não número) = padrão. */
function travado(v: string | undefined, padrao: number, min: number, max: number): number {
  const texto = String(v ?? '').trim();
  const n = Number(texto);
  return texto !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : padrao;
}

/** O teto das 24 h: lixo, zero e negativo = 60; de 1 a 29 vale 30; acima da TRAVA vale a TRAVA (qualquer número, até «1e20»). */
export function tetoDoDia(v: string | undefined): number {
  const n = Number(String(v ?? '').trim());
  return Number.isFinite(n) && n >= 1 ? travado(v, TETO_PADRAO, TETO_MINIMO, TETO_TRAVA) : TETO_PADRAO;
}

/** O ciclo entre voltas: de 20 min a 24 h. Lixo = 20 min. */
export function cicloDasFotosMs(e: NodeJS.ProcessEnv = process.env): number {
  return travado(e.CHATWOOT_FOTOS_CONTATOS_CICLO_MS, CICLO_MINIMO_MS, CICLO_MINIMO_MS, CICLO_MAXIMO_MS);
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
    intervaloMs: travado(e.CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS, INTERVALO_MINIMO_MS, INTERVALO_MINIMO_MS, INTERVALO_MAXIMO_MS),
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
  /** quantas consultas à Evolution já foram feitas (linhas gravadas, de qualquer resultado) desde `desdeMs`, nesta caixa */
  tentativasDesde(caixa: number, desdeMs: number): Promise<number>;
  /** os contatos que não se consulta de novo: `achou`/`sem-foto`/`ja-tinha` desde `desdeMs`, `so-null`/`falha` desde `duvidaDesdeMs` */
  jaTentados(caixa: number, desdeMs: number, duvidaDesdeMs: number): Promise<Set<number>>;
  /** Grava a consulta NA HORA: UMA linha por consulta (é o que faz o teto de 24 h valer entre voltas e reinícios). */
  registrar(caixa: number, contatoId: number, resultado: 'achou' | 'sem-foto' | 'ja-tinha' | 'so-null' | 'falha'): Promise<void>;
  /** Promove a linha `so-null` de hoje deste contato a `sem-foto` (UPDATE da mesma linha: a consulta continua sendo uma só no teto). */
  promover(caixa: number, contatoId: number): Promise<void>;
  /** a instância da unidade está conectada (`open`)? Qualquer outra resposta, ou erro, vale «não» */
  instanciaAberta(): Promise<boolean>;
  buscarFoto(telefone: string): Promise<ResultadoDaBusca>;
  /** o contato ainda está sem foto? (a lista pode ter horas: alguém pode ter posto uma foto, e a do WhatsApp não a sobrescreve) */
  semFotoAinda(contatoId: number): Promise<boolean>;
  gravarAvatar(contatoId: number, url: string): Promise<void>;
}

/** O erro lançado por `chamar` (mcp-remoto/chatwoot.ts) leva o `status` HTTP: 404/410 = o recurso não existe mais. */
export function statusGoneDoChatwoot(err: unknown): boolean {
  const st = (err as { status?: unknown } | null)?.status;
  return st === 404 || st === 410;
}

export type MotivoDoFim = 'fim' | 'teto' | 'lote' | 'falhas' | 'fatal' | 'seco' | 'sem-candidato' | 'desconectada' | 'so-null';

export interface ResumoDaVolta {
  motivo: MotivoDoFim;
  candidatos: number;
  consultados: number;
  achou: number;
  semFoto: number;
  jaTinha: number;
  /** contatos que o Chatwoot já não tem (404/410: apagado ou mesclado) e saíram da fila */
  descartados: number;
  falhas: number;
}

/**
 * Consulta, um por vez e com o intervalo, os candidatos que ainda não foram tentados. Devolve os que sobraram (a próxima volta continua dali).
 * SECO: nada além de contar (não consulta, não grava, não lembra).
 *
 * Portões, nesta ordem (nada é gravado antes de passar por eles): folga no teto de 24 h para a amostra inteira → instância `open` (reconferida a cada 5 consultas).
 * Por contato: PRIMEIRO a conferência do avatar no Chatwoot (já tem foto = pula, sem consulta, sem linha, sem gastar teto, com 0,5 s de espera; Chatwoot fora = o contato volta ao fim da fila),
 * DEPOIS a espera do intervalo e a consulta à Evolution.
 * Cada consulta vira UMA linha NA HORA: sem foto = `so-null` (1 dia); depois da primeira foto de verdade da volta, as `so-null` desta volta são promovidas a `sem-foto` (30 dias)
 * e as próximas já nascem `sem-foto`. Se a amostra (30) fecha sem foto nenhuma, a volta para e as `so-null` ficam como estão.
 */
export async function voltaDasFotos(
  alvo: Pick<AlvoDaUnidade, 'caixaEvolution'>,
  fila: Candidato[],
  cfg: Pick<ConfigDasFotos, 'modo' | 'tetoPorDia' | 'intervaloMs' | 'repetirDias'> & { amostra?: number },
  portas: PortasDasFotos,
): Promise<{ resumo: ResumoDaVolta; sobra: Candidato[] }> {
  const resumo: ResumoDaVolta = { motivo: 'fim', candidatos: 0, consultados: 0, achou: 0, semFoto: 0, jaTinha: 0, descartados: 0, falhas: 0 };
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
  if (!(await portas.instanciaAberta().catch(() => false))) return { resumo: { ...resumo, motivo: 'desconectada' }, sobra: pendentes };
  let seguidas = 0;
  /** falhas SEGUIDAS do Chatwoot na conferência do avatar (separadas das da Evolution) */
  let foraChatwoot = 0;
  let proximo = 0;
  /** quem o Chatwoot não deixou conferir volta ao fim da fila */
  const adiados: Candidato[] = [];
  /** os contatos desta volta gravados como `so-null`, à espera de uma foto de verdade que os confirme */
  let duvidosos: number[] = [];
  let confirmada = false;
  const confirmar = async () => {
    confirmada = true;
    const lote = duvidosos;
    duvidosos = [];
    for (const id of lote) await portas.promover(caixa, id);
  };
  const falhou = async (c: Candidato) => {
    await portas.registrar(caixa, c.contatoId, 'falha'); // gasta do teto e some da fila por 1 dia
    restante--;
    resumo.falhas++;
    seguidas++;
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
    const c = pendentes[proximo++]!;
    // ANTES de gastar a consulta à Evolution (e o teto): o contato pode ter ganhado foto (da equipe, de outra volta) desde que a lista foi lida. Sem consulta não há linha nem espera
    try {
      if (!(await portas.semFotoAinda(c.contatoId))) {
        resumo.jaTinha++;
        foraChatwoot = 0;
        await portas.dormir(PAUSA_ENTRE_CONFERENCIAS_MS); // sem linha no banco, uma lista velha repetiria isto: nada de rajada de leituras seguidas no Chatwoot
        continue;
      }
      foraChatwoot = 0;
    } catch (err) {
      // 404/410 (o `chamar` põe o status no erro lançado): o contato foi apagado ou mesclado no Chatwoot. DESCARTADO: sem linha no banco, sem voltar à fila, sem contar como Chatwoot fora do ar
      if (statusGoneDoChatwoot(err)) {
        resumo.descartados++;
        continue;
      }
      // erro passageiro (5xx, rede, 429): não é consulta à Evolution (nada gravado, não gasta teto). O contato NÃO se perde: volta ao fim da fila; 3 seguidas param a volta
      resumo.falhas++;
      adiados.push(c);
      if (++foraChatwoot >= FALHAS_SEGUIDAS_PARA_PARAR) {
        resumo.motivo = 'falhas';
        break;
      }
      continue;
    }
    if (resumo.consultados > 0) {
      await portas.dormir(cfg.intervaloMs);
      // a instância pode cair no meio da volta: reconfere de tempos em tempos
      if (resumo.consultados % CONFERIR_INSTANCIA_A_CADA === 0 && !(await portas.instanciaAberta().catch(() => false))) {
        resumo.motivo = 'desconectada';
        proximo--; // este contato nem foi consultado: segue na fila
        break;
      }
    }
    resumo.consultados++;
    let r: ResultadoDaBusca;
    try {
      r = await portas.buscarFoto(c.telefone);
    } catch {
      r = { tipo: 'falha', fatal: false };
    }
    if (r.tipo === 'falha' && r.fatal) {
      // chave recusada, instância inexistente (qualquer 404) ou freio: a culpa não é do contato. Nada é gravado nele e ele continua na fila
      resumo.falhas++;
      resumo.motivo = 'fatal';
      proximo--;
      break;
    }
    if (r.tipo === 'falha') {
      await falhou(c);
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
        await portas.registrar(caixa, c.contatoId, 'so-null');
        duvidosos.push(c.contatoId);
        if (duvidosos.length >= amostra) {
          resumo.motivo = 'so-null'; // a amostra fechou sem foto nenhuma: instância freada ou sem acesso. As linhas ficam `so-null` (1 dia)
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
    await confirmar(); // houve foto: a instância responde de verdade, as `so-null` desta volta viram `sem-foto`
  }
  return { resumo, sobra: [...pendentes.slice(proximo), ...adiados] };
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
  // o dia da chave é o do INÍCIO da volta: `registrar` e `promover` usam sempre o mesmo, mesmo que a volta cruze a meia-noite UTC
  const dia = Math.floor(Date.now() / DIA_MS);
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
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: 0, regra: REGRA_DA_FOTO, chave: `${contatoId}:${dia}`, modo: 'ligado', texto: resultado } });
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err;
      }
    },
    async promover(caixa, contatoId) {
      // a MESMA linha (uma consulta = uma linha no teto): só `so-null` de hoje sobe para `sem-foto`; outra coisa ou linha que não existe mais não muda nada
      await prisma.chatwootReguaDisparo.updateMany({
        where: { caixa, conversationId: 0, regra: REGRA_DA_FOTO, chave: `${contatoId}:${dia}`, texto: 'so-null' },
        data: { texto: 'sem-foto' },
      });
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
/**
 * PAUSA da unidade, GRAVADA NO BANCO (sobrevive a deploy e reinício): uma linha `foto-contato-pausa` (conversa 0, caixa Evolution da unidade). Pausam a volta por 3 h:
 * `fatal` (chave errada, instância inexistente, freio: nada é gravado nos contatos, então o teto não protegeria) e `so-null` (instância freada ou sem acesso: o teto até protegeria, mas
 * a volta repetiria a mesma amostra a cada 20 min). Linha própria (regra diferente de `foto-contato`): não entra na conta do teto.
 */
export const REGRA_DA_PAUSA = 'foto-contato-pausa';
export const PAUSA_MS = 3 * 60 * 60_000;
export const MOTIVOS_QUE_PAUSAM: readonly string[] = ['fatal', 'so-null'];

export async function unidadePausada(caixa: number, agora = Date.now()): Promise<boolean> {
  const l = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: 0, regra: REGRA_DA_PAUSA, criadoEm: { gte: new Date(agora - PAUSA_MS) } }, select: { id: true } });
  return !!l;
}

export async function pausarUnidade(caixa: number, motivo: string, agora = Date.now()): Promise<void> {
  try {
    await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: 0, regra: REGRA_DA_PAUSA, chave: String(agora), modo: 'ligado', texto: motivo } });
  } catch (err) {
    if ((err as { code?: string })?.code !== 'P2002') throw err;
  }
}
/** O que se faz quando a volta termina: recusa ou «só null» pausa a unidade por 3 h. Nunca lança (se o banco falhar, o log diz e a volta seguinte tenta de novo). Devolve se pausou. */
export async function aoFimDaVolta(caixa: number, motivo: string, pausar: typeof pausarUnidade = pausarUnidade): Promise<boolean> {
  if (!MOTIVOS_QUE_PAUSAM.includes(motivo)) return false;
  try {
    await pausar(caixa, motivo);
    return true;
  } catch (err) {
    logger.warn({ erro: (err as Error)?.name ?? 'Error', motivo }, 'fotos-contatos: não consegui gravar a pausa da unidade (a próxima volta tenta de novo)');
    return false;
  }
}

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
          if (await unidadePausada(alvo.caixaEvolution)) continue; // recusa ou só-null nas últimas 3 h (gravado no banco)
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
          await aoFimDaVolta(alvo.caixaEvolution, resumo.motivo); // recusa ou só-null: 3 h sem insistir (gravado no banco)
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
