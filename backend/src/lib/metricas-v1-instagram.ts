/**
 * Instagram na API de métricas (`/api/v1/instagram/*`, P6 do desenho) — o que é PURO: o estado da fonte em código fixo, os posts, a série da foto diária e a
 * variação de seguidores. Sem rede e sem banco aqui (o controller e o worker é que falam com a Meta e o banco).
 *
 * Regras:
 *  - dia sem foto NÃO é zero: vai `null` com `estado: 'pendente'` (antes da 1ª foto da clínica = `motivo: 'antes'`; buraco no meio = `'sem_foto'`);
 *  - a variação de seguidores só existe com 2 fotos de dias diferentes (nunca um «0» inventado);
 *  - nenhum token nem id de Instagram sai daqui; link e miniatura só passam se forem de host do Instagram (https);
 *  - a Meta não entrega alcance/visualizações com o token do CRM: o código fixo `instagram_sem_permissao_insights` diz isso (a tela explica em português).
 */
import { somar } from './chatwoot-hoje.js';
import { baldeDoDia, diasDaJanela, type EstadoDaFonte, type Fonte, type Granularidade, type Janela } from './metricas-v1.js';
import type { MidiaIg } from './instagram-graph.js';

export const INSTAGRAM_ONDE_CONECTAR = 'Configurações → Caixas de entrada → Instagram';

/** Os códigos fixos da fonte `instagram` (quem consome decide por eles, não pelo texto livre de `motivo`). */
export const CODIGOS_DO_INSTAGRAM = [
  'falta_credencial', 'leitura_do_crm_desligada', 'conta_com_varias_unidades', 'token_vencido', 'token_invalido', 'instagram_sem_permissao_basica', 'instagram_sem_permissao_insights',
  'crm_indisponivel', 'meta_indisponivel', 'meta_limite',
] as const;
export type CodigoDoInstagram = (typeof CODIGOS_DO_INSTAGRAM)[number];

const SITUACAO: Record<CodigoDoInstagram, { estado: EstadoDaFonte; motivo: string }> = {
  falta_credencial: { estado: 'conectar', motivo: `o Instagram da clínica não está conectado ao CRM: conecte em ${INSTAGRAM_ONDE_CONECTAR}` },
  leitura_do_crm_desligada: { estado: 'conectar', motivo: 'a leitura do Instagram do CRM ainda não foi ligada neste servidor (Doutor Digital)' },
  conta_com_varias_unidades: { estado: 'conectar', motivo: 'esta conta do CRM atende mais de uma clínica: o Instagram dela não pode ser atribuído a uma só' },
  token_vencido: { estado: 'conectar', motivo: `a conexão do Instagram com o CRM venceu: reconecte em ${INSTAGRAM_ONDE_CONECTAR}` },
  token_invalido: { estado: 'conectar', motivo: `a Meta recusou a conexão do Instagram com o CRM: reconecte em ${INSTAGRAM_ONDE_CONECTAR}` },
  instagram_sem_permissao_basica: { estado: 'conectar', motivo: `a conexão do Instagram com o CRM não tem a permissão básica (perfil e posts): reconecte em ${INSTAGRAM_ONDE_CONECTAR}` },
  instagram_sem_permissao_insights: { estado: 'parcial', motivo: 'a Meta ainda não liberou alcance e visualizações para o app do CRM (seguidores e posts já aparecem)' },
  crm_indisponivel: { estado: 'erro', motivo: 'não consegui ler a conexão do Instagram no CRM agora' },
  meta_indisponivel: { estado: 'erro', motivo: 'não consegui consultar o Instagram agora' },
  meta_limite: { estado: 'erro', motivo: 'o Instagram pediu para esperar um pouco (limite de uso): tente de novo em alguns minutos' },
};

/** A fonte `instagram` de UMA unidade a partir do código (ou `null` = tudo ok). */
export function fonteDoInstagram(codigo: CodigoDoInstagram | null, atualizadoEm: Date | null): Fonte {
  if (!codigo) return { fonte: 'instagram', estado: 'ok', modo: 'ao_vivo', atualizadoEm: atualizadoEm ? atualizadoEm.toISOString() : null, motivo: null, codigo: null };
  const s = SITUACAO[codigo];
  return { fonte: 'instagram', estado: s.estado, modo: 'ao_vivo', atualizadoEm: atualizadoEm ? atualizadoEm.toISOString() : null, motivo: s.motivo, codigo };
}

/** O erro da Graph (`instagram-graph.ts`) → o código fixo da fonte. */
export function codigoDoErroIg(c: 'token_invalido' | 'sem_permissao' | 'limite' | 'indisponivel', daChamada: 'basica' | 'insights' = 'basica'): CodigoDoInstagram {
  // sem permissão nos INSIGHTS é «sem alcance»; sem permissão no perfil ou nos posts tem código próprio (a conexão não serve: reconectar), nunca «seguidores e posts já aparecem»
  if (c === 'sem_permissao') return daChamada === 'insights' ? 'instagram_sem_permissao_insights' : 'instagram_sem_permissao_basica';
  return c === 'token_invalido' ? 'token_invalido' : c === 'limite' ? 'meta_limite' : 'meta_indisponivel';
}

// ── posts ────────────────────────────────────────────────────────────────────────────────────────

const TIPOS: Record<string, 'imagem' | 'video' | 'carrossel'> = { IMAGE: 'imagem', VIDEO: 'video', CAROUSEL_ALBUM: 'carrossel' };
export interface PostApi {
  tipo: 'imagem' | 'video' | 'carrossel' | 'outro';
  /** `reels` | `feed` | `story` | `ad`… como a Meta classifica; `null` se não informou */
  formato: string | null;
  data: string | null;
  curtidas: number | null;
  comentarios: number | null;
  /** curtidas + comentários (a ordem do «mais funcionou»). Com as curtidas ocultas pela clínica, só os comentários (`curtidasOcultas`). */
  engajamento: number;
  curtidasOcultas: boolean;
  link: string | null;
  miniatura: { url: string; expiraEm: string | null } | null;
}

const hostDoInstagram = (h: string): boolean => h === 'cdninstagram.com' || h.endsWith('.cdninstagram.com') || h === 'fbcdn.net' || h.endsWith('.fbcdn.net');
function urlHttps(u: string | null): URL | null {
  if (!u) return null;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' ? x : null;
  } catch {
    return null;
  }
}
/** O link permanente do post: só `https://www.instagram.com/...`. */
export function linkPermanente(u: string | null): string | null {
  const x = urlHttps(u);
  return x && (x.hostname === 'www.instagram.com' || x.hostname === 'instagram.com') ? x.toString() : null;
}
/** A miniatura de um post: a `thumbnail_url` (vídeo) ou a `media_url` (foto e carrossel; a do vídeo é o arquivo do vídeo, não serve de miniatura). Só host do Instagram. */
export function miniaturaDoPost(m: Pick<MidiaIg, 'tipo' | 'mediaUrl' | 'thumbnailUrl'>): PostApi['miniatura'] {
  const x = urlHttps(m.thumbnailUrl ?? (m.tipo === 'VIDEO' ? null : m.mediaUrl));
  if (!x || !hostDoInstagram(x.hostname)) return null;
  // o endereço da imagem é assinado e vence: o parâmetro `oe` é a hora do vencimento (segundos, em hexadecimal)
  const oe = x.searchParams.get('oe');
  const seg = oe && /^[0-9a-f]{1,12}$/i.test(oe) ? parseInt(oe, 16) : NaN;
  return { url: x.toString(), expiraEm: Number.isFinite(seg) && seg > 0 ? new Date(seg * 1000).toISOString() : null };
}

export function postDaApi(m: MidiaIg): PostApi {
  return {
    tipo: TIPOS[m.tipo] ?? 'outro',
    formato: m.tipoDoProduto ? m.tipoDoProduto.toLowerCase() : null,
    data: m.quando && !Number.isNaN(Date.parse(m.quando)) ? new Date(m.quando).toISOString() : null,
    curtidas: m.curtidas,
    comentarios: m.comentarios,
    engajamento: (m.curtidas ?? 0) + (m.comentarios ?? 0),
    curtidasOcultas: m.curtidas === null,
    link: linkPermanente(m.link),
    miniatura: miniaturaDoPost(m),
  };
}

export type OrdemDosPosts = 'engajamento' | 'recentes';
export const ORDENS_DOS_POSTS: readonly OrdemDosPosts[] = ['engajamento', 'recentes'];

/**
 * Os posts DENTRO do período (dia de Belém → `de`..`ate`, em UTC-3 fixo: Belém não tem horário de verão), na ordem pedida, no máximo `limite`.
 * `completo = false` quando a Meta devolveu o máximo pedido e o post mais antigo ainda está dentro do período (pode haver mais posts antigos).
 */
export function montarPosts(midias: MidiaIg[], periodo: Janela, ordem: OrdemDosPosts, limite: number, pedidos: number): { posts: PostApi[]; totalNoPeriodo: number; completo: boolean } {
  const ini = Date.parse(`${periodo.de}T03:00:00Z`);
  const fim = Date.parse(`${periodo.ate}T03:00:00Z`) + 86_400_000;
  const dentro = midias.map(postDaApi).filter((p) => p.data !== null && Date.parse(p.data) >= ini && Date.parse(p.data) < fim);
  const porData = (a: PostApi, b: PostApi) => Date.parse(b.data ?? '') - Date.parse(a.data ?? '');
  dentro.sort(ordem === 'recentes' ? porData : (a, b) => b.engajamento - a.engajamento || porData(a, b));
  const maisAntigo = midias.map((m) => (m.quando ? Date.parse(m.quando) : NaN)).filter((t) => !Number.isNaN(t)).sort((a, b) => a - b)[0];
  const completo = !(midias.length >= pedidos && maisAntigo !== undefined && maisAntigo >= ini);
  return { posts: dentro.slice(0, limite), totalNoPeriodo: dentro.length, completo };
}

// ── foto diária: série e variação ────────────────────────────────────────────────────────────────

export interface FotoDoDia {
  data: string;
  seguidores: number | null;
  seguindo: number | null;
  posts: number | null;
}
export interface PontoDaSerie extends FotoDoDia {
  estado: 'ok' | 'pendente';
  /** só no pendente: `antes` = a clínica ainda não tinha foto neste dia (começou a ser lida depois) · `sem_foto` = buraco depois da 1ª foto */
  motivo: 'antes' | 'sem_foto' | null;
}

/**
 * Um ponto por dia (por semana/mês na granularidade pedida: vale a ÚLTIMA foto do balde). `primeiraFoto` = o dia da 1ª foto que a unidade já teve
 * (mesmo fora do período): dia antes dela é `antes`, o resto sem foto é `sem_foto`.
 */
export function montarSerie(fotos: FotoDoDia[], periodo: Janela, g: Granularidade, primeiraFoto: string | null): PontoDaSerie[] {
  const porDia = new Map(fotos.map((f) => [f.data, f]));
  const dias = diasDaJanela(periodo);
  if (g === 'total' || g === 'dia') {
    return dias.map((d) => {
      const f = porDia.get(d);
      if (f) return { ...f, estado: 'ok' as const, motivo: null };
      return { data: d, seguidores: null, seguindo: null, posts: null, estado: 'pendente' as const, motivo: primeiraFoto && d >= primeiraFoto ? ('sem_foto' as const) : ('antes' as const) };
    });
  }
  const baldes = new Map<string, FotoDoDia | null>();
  const ultimoDiaDoBalde = new Map<string, string>();
  for (const d of dias) {
    const b = baldeDoDia(d, g);
    const f = porDia.get(d) ?? null;
    baldes.set(b, f ?? baldes.get(b) ?? null);
    ultimoDiaDoBalde.set(b, d);
  }
  // balde sem foto: `antes` só quando o balde INTEIRO é anterior à 1ª foto (o último dia dele ainda é antes); se algum dia dele já tinha foto a ser tirada, é `sem_foto`
  return [...baldes].map(([b, f]) =>
    f
      ? { ...f, data: b, estado: 'ok' as const, motivo: null }
      : { data: b, seguidores: null, seguindo: null, posts: null, estado: 'pendente' as const, motivo: primeiraFoto && (ultimoDiaDoBalde.get(b) ?? b) >= primeiraFoto ? ('sem_foto' as const) : ('antes' as const) },
  );
}

export interface VariacaoDeSeguidores {
  valor: number;
  pct: number | null;
  /** o dia da foto de onde se parte e o dia onde se chega */
  de: string;
  ate: string;
  /** `dia_anterior` = a foto do dia imediatamente antes do período · `foto_anterior` = a última foto antes do período, de um dia mais antigo (`de` diz qual) · `primeira_foto_do_periodo` = a clínica só começou a ser fotografada dentro do período */
  base: 'dia_anterior' | 'foto_anterior' | 'primeira_foto_do_periodo';
}

/**
 * Quantos seguidores a clínica ganhou (ou perdeu) no período: do último dia ANTES do período (se houver foto) ou da 1ª foto dentro dele, até o último dia
 * com número (a leitura ao vivo de hoje entra como `agora`). Menos de 2 dias distintos = `null` (nunca um zero inventado).
 */
export function variacaoDeSeguidores(o: { fotos: FotoDoDia[]; antes: FotoDoDia | null; agora: { data: string; seguidores: number } | null; periodoDe: string }): VariacaoDeSeguidores | null {
  const comNumero = o.fotos.filter((f): f is FotoDoDia & { seguidores: number } => f.seguidores !== null).sort((a, b) => a.data.localeCompare(b.data));
  const fim = o.agora ?? (comNumero.length ? { data: comNumero[comNumero.length - 1]!.data, seguidores: comNumero[comNumero.length - 1]!.seguidores } : null);
  const baseAntes = o.antes && o.antes.seguidores !== null ? { data: o.antes.data, seguidores: o.antes.seguidores } : null;
  const inicio = baseAntes ?? (comNumero.length ? { data: comNumero[0]!.data, seguidores: comNumero[0]!.seguidores } : null);
  if (!inicio || !fim || fim.data <= inicio.data) return null;
  const valor = fim.seguidores - inicio.seguidores;
  return { valor, pct: inicio.seguidores > 0 ? Math.round((valor / inicio.seguidores) * 10_000) / 100 : null, de: inicio.data, ate: fim.data, base: baseAntes ? (baseAntes.data === somar(o.periodoDe, -1) ? 'dia_anterior' : 'foto_anterior') : 'primeira_foto_do_periodo' };
}

// ── alcance (insights) ───────────────────────────────────────────────────────────────────────────

/** O máximo de dias que a Meta aceita numa consulta de insights. */
export const MAX_DIAS_INSIGHTS = 30;

/**
 * A janela em segundos para a Meta: do início do dia `de` ao fim do dia `ate` no dia de BELÉM (meia-noite de Belém = 03:00 UTC, a mesma conta dos posts), no
 * máximo 30 dias (contados do fim da janela), sem passar de agora. `recortado` = o período era maior que 30 dias.
 */
export function janelaDosInsights(j: Janela, agoraMs: number): { desdeSeg: number; ateSeg: number; de: string; ate: string; recortado: boolean; vazia: boolean } {
  const BELEM = 3 * 3_600_000;
  const fimDia = Date.parse(`${j.ate}T03:00:00Z`) + 86_400_000;
  const ateMs = Math.min(fimDia, agoraMs);
  const iniMs = Date.parse(`${j.de}T03:00:00Z`);
  // alinhado ao dia de Belém e à hora: o cache da consulta não pode mudar a cada segundo
  const minimo = Math.ceil((ateMs - MAX_DIAS_INSIGHTS * 86_400_000 - BELEM) / 86_400_000) * 86_400_000 + BELEM;
  const recortado = iniMs < minimo;
  const ini = Math.max(iniMs, minimo);
  const ateAlinhado = Math.floor(ateMs / 3_600_000) * 3_600_000;
  // `vazia`: o período acabou de começar (menos de 1 hora de dado, ex.: «hoje» logo depois da meia-noite): a janela ficaria com since = until e não há o que pedir à Meta
  return { desdeSeg: Math.floor(ini / 1000), ateSeg: Math.floor(ateAlinhado / 1000), de: new Date(ini - BELEM).toISOString().slice(0, 10), ate: j.ate, recortado, vazia: ini >= ateAlinhado };
}
