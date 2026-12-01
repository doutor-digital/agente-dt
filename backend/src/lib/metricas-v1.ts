/**
 * API de métricas da Meta (`/api/v1`, só GET) — o que é PURO: envelope da resposta e o estado de cada fonte.
 * Desenho: «API Doutor Digital de Métricas da Meta» (contrato §2). Sem rede e sem banco aqui.
 *
 * Regras que valem para toda resposta:
 *  - Dinheiro SEMPRE `{ valor, moeda }` com a moeda da fonte (a da WABA). Moedas diferentes nunca se somam: quem agrega devolve `totaisPorMoeda`.
 *  - Taxa = contadores somados primeiro, divisão depois; divisor zero = `null` (nunca 0, nunca NaN).
 *  - Fonte que falta: o campo vai `null` e o motivo aparece em `fontes`. Nada é inventado.
 *  - Só números agregados (LGPD): nenhum telefone, nome ou texto de paciente sai daqui.
 */
/** O fuso dos DIAS que a API devolve: os baldes diários da Meta (custo, modelos) são em UTC, não em Belém. Períodos nomeados (`hoje`, `7d`…) contam o dia de Belém. */
export const FUSO = 'UTC';
export const GRANULARIDADES = ['total', 'dia', 'semana', 'mes'] as const;
export type Granularidade = (typeof GRANULARIDADES)[number];

export interface Janela {
  de: string;
  ate: string;
}
/** Um parâmetro de query: só texto simples (repetido, objeto e vazio são recusados). */
export function paramTexto(v: unknown): string | undefined | null {
  if (v === undefined) return undefined;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

// ── fontes ───────────────────────────────────────────────────────────────────────────────────────

export type EstadoDaFonte = 'ok' | 'parcial' | 'conectar' | 'erro';
export interface Fonte {
  fonte: string;
  estado: EstadoDaFonte;
  modo: 'ao_vivo' | 'sincronizado';
  atualizadoEm: string | null;
  motivo: string | null;
}

/** Fonte da qual a API ainda NÃO tem endpoint (anúncios e Instagram entram nas fases seguintes): diz se a credencial existe, não se há dado. */
export interface FonteDeUnidade extends Fonte {
  /** `true` = já existe endpoint em `/api/v1` que lê esta fonte */
  naApi: boolean;
  /** só nas fontes de dinheiro: a moeda em que a fonte cobra */
  moeda?: string | null;
}

/** Sem dado novo da Meta por mais de 48 h = a fonte sincronizada está parada (o sync roda 1× por dia). */
export const FONTE_PARADA_MS = 48 * 3_600_000;

export interface EntradaDeFontes {
  agora: number;
  whatsapp: { credencial: boolean; moeda: string | null; ultimaSync: Date | null };
  modelos: { credencial: boolean; ultimaSync: Date | null };
  anuncios: { falta: string[] };
  instagram: { credencial: boolean };
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/**
 * O estado das fontes de UMA unidade, só pela configuração e pelo que já foi sincronizado — sem falar com a Meta (isto é só leitura barata).
 * Nunca devolve token, id de WABA, de conta de anúncios ou de Instagram: só ok / falta e o motivo.
 */
export function fontesDaUnidade(e: EntradaDeFontes): FonteDeUnidade[] {
  const parada = (d: Date | null) => !d || e.agora - d.getTime() > FONTE_PARADA_MS;
  const custo: FonteDeUnidade = e.whatsapp.credencial
    ? {
        fonte: 'whatsapp_custo', modo: 'sincronizado', naApi: true, moeda: e.whatsapp.moeda, atualizadoEm: iso(e.whatsapp.ultimaSync),
        ...(parada(e.whatsapp.ultimaSync)
          ? { estado: 'parcial' as const, motivo: e.whatsapp.ultimaSync ? 'sem dado novo da Meta há mais de 48 h' : 'ainda não sincronizou nenhum custo' }
          : { estado: 'ok' as const, motivo: null }),
      }
    : { fonte: 'whatsapp_custo', modo: 'sincronizado', naApi: true, moeda: null, atualizadoEm: null, estado: 'conectar', motivo: 'falta a WABA ou o token do WhatsApp' };
  const modelos: FonteDeUnidade = e.modelos.credencial
    ? {
        fonte: 'whatsapp_modelos', modo: 'sincronizado', naApi: true, atualizadoEm: iso(e.modelos.ultimaSync),
        ...(parada(e.modelos.ultimaSync)
          ? {
              estado: 'parcial' as const,
              motivo: e.modelos.ultimaSync ? 'sem dado novo de modelo há mais de 48 h' : 'nenhum dado de modelo sincronizado (insights de modelo desligados na Meta, ou nenhum envio)',
            }
          : { estado: 'ok' as const, motivo: null }),
      }
    : { fonte: 'whatsapp_modelos', modo: 'sincronizado', naApi: true, atualizadoEm: null, estado: 'conectar', motivo: 'falta a WABA ou o token do WhatsApp' };
  const anuncios: FonteDeUnidade = e.anuncios.falta.length
    ? { fonte: 'meta_ads', modo: 'ao_vivo', naApi: false, atualizadoEm: null, estado: 'conectar', motivo: 'falta a conta de anúncios ou o token' }
    : { fonte: 'meta_ads', modo: 'ao_vivo', naApi: false, atualizadoEm: null, estado: 'ok', motivo: 'configurada; ainda sem endpoint na API' };
  const instagram: FonteDeUnidade = e.instagram.credencial
    ? { fonte: 'instagram', modo: 'sincronizado', naApi: false, atualizadoEm: null, estado: 'ok', motivo: 'configurada; ainda sem endpoint na API' }
    : { fonte: 'instagram', modo: 'sincronizado', naApi: false, atualizadoEm: null, estado: 'conectar', motivo: 'falta o Instagram da clínica e o token' };
  return [custo, modelos, anuncios, instagram];
}

/** O resumo da fonte entre várias unidades: todas ok = ok; todas conectar = conectar; todas erro = erro; qualquer outra mistura = parcial. */
export function resumirFonte(nome: string, fontes: readonly Fonte[]): Fonte {
  const dela = fontes.filter((f) => f.fonte === nome);
  const modo = dela[0]?.modo ?? 'sincronizado';
  const datas = dela.map((f) => f.atualizadoEm).filter((d): d is string => !!d).sort();
  const todas = (s: EstadoDaFonte) => dela.length > 0 && dela.every((f) => f.estado === s);
  const estado: EstadoDaFonte = todas('ok') ? 'ok' : todas('conectar') ? 'conectar' : todas('erro') ? 'erro' : dela.length === 0 ? 'conectar' : 'parcial';
  const faltam = dela.filter((f) => f.estado !== 'ok').length;
  return {
    fonte: nome, estado, modo, atualizadoEm: datas.length ? datas[datas.length - 1]! : null,
    motivo: estado === 'ok' ? null : dela.length === 0 ? 'nenhuma unidade na conta' : `${faltam} de ${dela.length} unidade(s) sem a fonte pronta`,
  };
}

// ── envelope ─────────────────────────────────────────────────────────────────────────────────────

export interface Envelope<D> {
  conta: number;
  unidades: string[];
  periodo: (Janela & { fuso: string; granularidade: Granularidade }) | null;
  dados: D;
  fontes: Fonte[];
  avisos: string[];
  pagina: { proximo: null; limite: number };
}

export function envelope<D>(o: { conta: number; unidades: string[]; periodo?: Janela; granularidade?: Granularidade; dados: D; fontes: Fonte[]; avisos?: string[] }): Envelope<D> {
  return {
    conta: o.conta,
    unidades: o.unidades,
    periodo: o.periodo ? { de: o.periodo.de, ate: o.periodo.ate, fuso: FUSO, granularidade: o.granularidade ?? 'total' } : null,
    dados: o.dados,
    fontes: o.fontes,
    avisos: o.avisos ?? [],
    // todas as unidades da conta cabem numa página (uma conta é uma clínica); a paginação (`limite`/`cursor`) entra com as listas de campanhas
    pagina: { proximo: null, limite: 200 },
  };
}
