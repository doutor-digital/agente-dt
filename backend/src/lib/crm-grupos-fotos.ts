/**
 * AS FOTOS dos Grupos do CRM: a do grupo (lista e topo da conversa) e a de quem escreveu (ao lado de cada mensagem), como no WhatsApp. Sem foto = a tela mostra as iniciais.
 *
 * Quem busca é um processo de FUNDO, devagar, NUNCA o pedido da tela e NUNCA em laço sobre a lista:
 *  - uma consulta a cada 4 s (piso de 3 s), no máximo `CHATWOOT_GRUPOS_FOTOS_POR_HORA` por hora (padrão 120, de 10 a 300);
 *  - a fila só tem o que falta: autor de mensagem de grupo ESCOLHIDO e o próprio grupo escolhido, sem foto guardada (ou com consulta vencida: «sem foto» vence em 7 dias, «falha» em 1 dia);
 *  - só com a instância CONECTADA (conferida a cada 60 s): instância parada responde 200 com foto nula e isso não pode virar «sem foto»;
 *  - 401/403/404/429 da Evolution PAUSAM por 3 h e não gravam nada (a culpa não é da pessoa); 10 respostas «nula» seguidas sem nunca ter visto uma foto real também pausam, e ficam como «falha» (1 dia);
 *  - a foto de GRUPO vem do endereço que a lista de grupos já traz (nenhuma consulta extra à Evolution); a de PESSOA, de uma consulta por telefone;
 *  - a imagem só é baixada de endereço do próprio WhatsApp (`hostDeFotoPermitido`), https, até 1 MB, 10 s; o que vier de outro lugar é recusado;
 *  - grava no banco pequena (bytes), então a foto sobrevive à validade do endereço do WhatsApp e a tela nunca fica refém dele.
 *  Nunca imprime telefone, nome nem endereço de foto: só contagens.
 */
import { logger } from './logger.js';
import { bancoDosGrupos, type BancoDosGrupos } from './crm-grupos-banco.js';
import { gruposLigadoNaUnidade, evolutionDaUnidade } from './crm-grupos-chave.js';
import { clienteDaEvolution, ErroDaEvolution, hostDeFotoPermitido, type ClienteDaEvolution } from './crm-grupos-evolution.js';
import { contaDaUnidade, unidadesConfiguradas } from './chatwoot-unidades.js';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';

export const INTERVALO_MS = 4_000;
export const INTERVALO_MINIMO_MS = 3_000;
export const POR_HORA_PADRAO = 120;
export const POR_HORA_MIN = 10;
export const POR_HORA_MAX = 300;
export const SEM_FOTO_VENCE_MS = 7 * 86_400_000;
export const FALHA_VENCE_MS = 86_400_000;
export const PAUSA_MS = 3 * 3_600_000;
export const MAX_BYTES_DA_FOTO = 1_000_000;
const SO_NULL_PARA_PAUSAR = 10;
const CONEXAO_VALE_MS = 60_000;
const LISTA_VALE_MS = 5 * 60_000;
const RELER_A_CADA_MS = 10 * 60_000;
const MAX_NA_FILA = 400;

export const porHoraDasFotos = (env: NodeJS.ProcessEnv = process.env): number => {
  const n = Number(String(env.CHATWOOT_GRUPOS_FOTOS_POR_HORA ?? '').trim());
  return Number.isFinite(n) && n >= 1 ? Math.min(POR_HORA_MAX, Math.max(POR_HORA_MIN, Math.floor(n))) : POR_HORA_PADRAO;
};

interface Item {
  conta: number;
  unidade: string;
  chave: string;
}

/** Baixa a imagem do endereço do WhatsApp: https, host permitido, até 1 MB, 10 s. Devolve null se algo não confere. */
export async function baixarFoto(url: string, buscar: typeof fetch = globalThis.fetch): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!hostDeFotoPermitido(url)) return null;
  const r = await buscar(url, { signal: AbortSignal.timeout(10_000), redirect: 'error', headers: { Accept: 'image/*' } });
  if (!r.ok) return null;
  const mime = String(r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
  const declarado = Number(r.headers.get('content-length') ?? 0);
  if (declarado > MAX_BYTES_DA_FOTO) return null;
  const bytes = Buffer.from(await r.arrayBuffer());
  return bytes.length > 0 && bytes.length <= MAX_BYTES_DA_FOTO ? { bytes, mime } : null;
}

export interface DepsDasFotos {
  env: NodeJS.ProcessEnv;
  agora(): number;
  banco: BancoDosGrupos;
  evolution(slug: string): ClienteDaEvolution | null;
  buscar: typeof fetch;
}

export const depsPadraoDasFotos = (): DepsDasFotos => ({
  env: process.env,
  agora: Date.now,
  banco: bancoDosGrupos,
  evolution: (slug) => {
    const cfg = evolutionDaUnidade(slug);
    return cfg ? clienteDaEvolution(cfg) : null;
  },
  buscar: globalThis.fetch,
});

export class FilaDeFotos {
  private itens: Item[] = [];
  private vistos = new Set<string>();
  pausaAte = 0;
  consultas: number[] = [];
  nulasSeguidas = 0;
  viuFotoReal = false;
  private conexao = new Map<string, { ate: number; ok: boolean }>();
  private listas = new Map<string, { ate: number; v: Map<string, string | null> }>();
  proximaLeitura = 0;

  pedir(i: Item): void {
    const k = `${i.conta}|${i.unidade}|${i.chave}`;
    if (this.vistos.has(k) || this.itens.length >= MAX_NA_FILA) return;
    this.vistos.add(k);
    this.itens.push(i);
  }
  proximo(): Item | undefined {
    const i = this.itens.shift();
    if (i) this.vistos.delete(`${i.conta}|${i.unidade}|${i.chave}`);
    return i;
  }
  get tamanho(): number {
    return this.itens.length;
  }
  async conectada(slug: string, ev: ClienteDaEvolution, agora: number): Promise<boolean> {
    const g = this.conexao.get(slug);
    if (g && g.ate > agora) return g.ok;
    const ok = await ev.conectada();
    this.conexao.set(slug, { ate: agora + CONEXAO_VALE_MS, ok });
    return ok;
  }
  /** jid do grupo → endereço da foto na lista da Evolution (guardada 5 min: uma leitura serve a todos os grupos) */
  async fotosDosGrupos(slug: string, ev: ClienteDaEvolution, agora: number): Promise<Map<string, string | null>> {
    const g = this.listas.get(slug);
    if (g && g.ate > agora) return g.v;
    const v = new Map((await ev.listarGrupos()).map((x) => [x.jid, x.fotoUrl] as const));
    this.listas.set(slug, { ate: agora + LISTA_VALE_MS, v });
    return v;
  }
  esquecer(): void {
    this.itens = [];
    this.vistos.clear();
    this.pausaAte = 0;
    this.consultas = [];
    this.nulasSeguidas = 0;
    this.viuFotoReal = false;
    this.conexao.clear();
    this.listas.clear();
    this.proximaLeitura = 0;
  }
}
export const filaDeFotos = new FilaDeFotos();
export const pedirFotoDoGrupo = (conta: number, unidade: string, chave: string): void => filaDeFotos.pedir({ conta, unidade, chave });

/** As unidades com a chave ligada e a conta do CRM de cada uma. */
export function unidadesComGrupos(env: NodeJS.ProcessEnv = process.env, contaDoAmbiente: number | null = contaChatwootDoAmbiente(env)?.conta ?? null): Array<{ slug: string; conta: number }> {
  const r: Array<{ slug: string; conta: number }> = [];
  for (const u of unidadesConfiguradas()) {
    if (!gruposLigadoNaUnidade(u.slug, env)) continue;
    const c = contaDaUnidade(u.slug);
    const conta = c === null ? contaDoAmbiente : c;
    if (typeof conta === 'number' && Number.isInteger(conta) && conta > 0) r.push({ slug: u.slug, conta });
  }
  return r;
}

/** Lê o banco e põe na fila o que falta (fotos dos grupos escolhidos e de quem escreveu nelas). Só enfileira; não consulta ninguém. */
export async function encherAFila(fila: FilaDeFotos, deps: DepsDasFotos): Promise<number> {
  const antes = fila.tamanho;
  const agora = new Date(deps.agora());
  for (const { slug, conta } of unidadesComGrupos(deps.env)) {
    for (const g of (await deps.banco.grupos(conta, slug)).filter((x) => x.ligado)) {
      const f = await deps.banco.foto(conta, `g:${g.jid}`);
      const vencida = !f || (f.estado === 'sem' && agora.getTime() - f.consultadaEm.getTime() > SEM_FOTO_VENCE_MS) || (f.estado === 'falha' && agora.getTime() - f.consultadaEm.getTime() > FALHA_VENCE_MS);
      if (vencida) fila.pedir({ conta, unidade: slug, chave: `g:${g.jid}` });
    }
    for (const chave of await deps.banco.autoresSemFoto(conta, slug, agora, SEM_FOTO_VENCE_MS, FALHA_VENCE_MS, 40)) fila.pedir({ conta, unidade: slug, chave });
  }
  return fila.tamanho - antes;
}

export type ResultadoDoPasso = 'pausado' | 'vazio' | 'teto' | 'desconectada' | 'foto' | 'sem-foto' | 'falha' | 'sem-evolution';

/** UM passo do processo de fundo: consulta no máximo UMA foto. Nunca lança. */
export async function passoDasFotos(fila: FilaDeFotos, deps: DepsDasFotos): Promise<ResultadoDoPasso> {
  const agora = deps.agora();
  if (agora < fila.pausaAte) return 'pausado';
  if (agora >= fila.proximaLeitura) {
    fila.proximaLeitura = agora + RELER_A_CADA_MS;
    await encherAFila(fila, deps).catch((e) => logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos-fotos: não consegui montar a fila'));
  }
  fila.consultas = fila.consultas.filter((t) => agora - t < 3_600_000);
  if (fila.consultas.length >= porHoraDasFotos(deps.env)) return 'teto';
  const item = fila.proximo();
  if (!item) return 'vazio';
  const ev = gruposLigadoNaUnidade(item.unidade, deps.env) ? deps.evolution(item.unidade) : null;
  if (!ev) return 'sem-evolution';
  const gravar = (estado: 'ok' | 'sem' | 'falha', f?: { bytes: Buffer; mime: string }) =>
    deps.banco.gravarFoto(item.conta, item.chave, { estado, bytes: f?.bytes ?? null, mime: f?.mime ?? null, consultadaEm: new Date(deps.agora()) });
  try {
    if (!(await fila.conectada(item.unidade, ev, agora))) return 'desconectada'; // a pessoa volta à fila no próximo ciclo (nada gravado)
    fila.consultas.push(agora);
    let url: string | null;
    if (item.chave.startsWith('g:')) url = (await fila.fotosDosGrupos(item.unidade, ev, agora)).get(item.chave.slice(2)) ?? null;
    else if (item.chave.startsWith('p:') && /^\d{8,20}$/.test(item.chave.slice(2))) url = await ev.fotoDe(`${item.chave.slice(2)}@s.whatsapp.net`);
    else return 'falha';
    if (!url) {
      fila.nulasSeguidas++;
      if (!fila.viuFotoReal && fila.nulasSeguidas >= SO_NULL_PARA_PAUSAR) {
        fila.pausaAte = agora + PAUSA_MS;
        logger.warn({ unidade: item.unidade }, 'crm-grupos-fotos: só respostas sem foto desde o início — pausado por 3 h (instância parada?)');
      }
      // sem nunca ter visto uma foto real, «sem foto» não é prova: vence em 1 dia (como falha)
      await gravar(fila.viuFotoReal ? 'sem' : 'falha');
      return 'sem-foto';
    }
    const img = await baixarFoto(url, deps.buscar);
    if (!img) {
      await gravar('falha');
      return 'falha';
    }
    fila.viuFotoReal = true;
    fila.nulasSeguidas = 0;
    await gravar('ok', img);
    return 'foto';
  } catch (e) {
    const status = e instanceof ErroDaEvolution ? e.status : null;
    if (status === 401 || status === 403 || status === 404 || status === 429) {
      fila.pausaAte = agora + PAUSA_MS;
      logger.warn({ unidade: item.unidade, status }, 'crm-grupos-fotos: a Evolution recusou — pausado por 3 h, nada gravado');
      return 'pausado';
    }
    logger.warn({ unidade: item.unidade, erro: (e as Error)?.name ?? 'Error', status }, 'crm-grupos-fotos: consulta falhou (tenta de novo depois)');
    return 'falha';
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
let parado = true;
export function iniciarFotosDosGrupos(deps: DepsDasFotos = depsPadraoDasFotos()): void {
  if (!parado) return;
  parado = false;
  const intervalo = Math.max(INTERVALO_MINIMO_MS, INTERVALO_MS);
  const laco = async (): Promise<void> => {
    if (parado) return;
    try {
      // sem nenhuma unidade com a chave ligada o passo nem existe (nada lê o banco)
      if (unidadesComGrupos(deps.env).length) await passoDasFotos(filaDeFotos, deps);
    } catch (e) {
      logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos-fotos: passo falhou');
    }
    if (!parado) timer = setTimeout(laco, intervalo);
  };
  timer = setTimeout(laco, 60_000); // espera 1 min depois do boot
  timer.unref?.();
}
export function pararFotosDosGrupos(): void {
  parado = true;
  if (timer) clearTimeout(timer);
  timer = null;
}
