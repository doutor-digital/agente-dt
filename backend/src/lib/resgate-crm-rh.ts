/**
 * «Resgate de leads» do CRM: a porta do banco RH (`pac_contato`). Fala pela MESMA porta que a lista diária já usa (`lib/resgate-lista-rh.ts`): a API de administração do
 * sistema novo (`/admin/v1`, chave no painel de integrações) — `consulta` (SELECT, login de leitura próprio) para ler e `preparar` + `confirmar` para gravar (o servidor
 * guarda quem pediu, o antes e o depois). NENHUMA variável de ambiente nova, nenhuma credencial nova, nenhuma conexão direta ao banco.
 *
 * O SQL leva só o que tem formato conhecido (slug da unidade do Caixa, nomes de coluna fixos). Texto da atendente ou do paciente NUNCA entra no SQL: a gravação vai em `dados`
 * (parâmetros do servidor) e a conferência de duplicata lê as linhas recentes e compara aqui, em código.
 *
 * NÃO GRAVA DUAS VEZES (duplo clique, nova tentativa, resposta perdida): (1) uma gravação por vez por conteúdo neste processo; (2) antes de gravar, confere nos últimos
 * segundos (20) se a MESMA linha (mesma unidade, mesmo lead, mesmo resultado, mesmas observações, mesma data, mesmo autor) já existe e, se existe, devolve «já gravado» sem escrever;
 * (3) depois de QUALQUER erro na gravação confere de novo: apareceu = «já gravado»; não apareceu e o erro foi do servidor/rede = «incerto» (a tela manda recarregar e olhar antes de repetir).
 * Duas ações iguais DE PROPÓSITO em 20 segundos não existem na rotina de ligação (ligar, esperar, registrar); a janela é curta de propósito para uma 2ª ligação real nunca ser tomada por repetição.
 */
import { createHash } from 'node:crypto';
import { contasComChave } from './integracoes/chaves.js';
import { ErroSistemas, lerConfigSistemas, sistemasChamar, type ConfigSistemas } from './integracoes/sistemas.js';
import { SLUG_DO_CAIXA } from './resgate-lista.js';
import { TIPO_ACAO, TIPO_LEAD, TIPOS_DO_RESGATE, type LinhaParaGravar, type LinhaPac } from './resgate-crm.js';
import { logger } from './logger.js';

export type Fetcher = typeof fetch;
export type ResultadoDaGravacao = 'gravado' | 'ja-gravado';

/** Não sei se gravou (rede, tempo esgotado, 5xx). A tela manda recarregar e conferir antes de repetir. */
export class GravacaoIncerta extends Error {}
/** A leitura veio cortada (limite de linhas/bytes/tempo do servidor): nunca se mostra lista pela metade. */
export class LeituraIncompleta extends Error {}

export interface RhDoResgate {
  /** o slug do CAIXA (`caixa_unidades.slug`) da unidade do CRM, ou null se o Caixa não a conhece/está inativa */
  unidadeDoCaixa(slugDoCrm: string): Promise<string | null>;
  ler(unidade: string): Promise<LinhaPac[]>;
  gravar(linha: LinhaParaGravar): Promise<ResultadoDaGravacao>;
}

const PAGINA = 300;
const JANELA_DUPLICATA_S = 20;
const COLUNAS = 'id::text as id, criado_em, unidade, paciente, ref, tipo, resultado, observacao, retorno_em, proximo_contato::text as proximo_contato, telefone, autor';

function slugValido(u: string): string {
  if (!SLUG_DO_CAIXA.test(u)) throw new Error('unidade fora do formato');
  return u;
}

const textoOuNulo = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const vazioVira = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const emMs = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const t = new Date(String(v)).getTime();
  return Number.isNaN(t) ? null : t;
};

/** A linha que o RH devolveu → a forma que a tela usa. */
export function linhaDoRh(r: Record<string, unknown>): LinhaPac {
  return {
    id: String(r.id ?? ''),
    criado_em: String(r.criado_em ?? ''),
    unidade: String(r.unidade ?? ''),
    paciente: String(r.paciente ?? ''),
    ref: textoOuNulo(r.ref),
    tipo: String(r.tipo ?? ''),
    resultado: textoOuNulo(r.resultado),
    observacao: textoOuNulo(r.observacao),
    retorno_em: textoOuNulo(r.retorno_em),
    proximo_contato: textoOuNulo(r.proximo_contato),
    telefone: textoOuNulo(r.telefone),
    autor: textoOuNulo(r.autor),
  };
}

/** A linha recente do banco é a MESMA que a atendente está gravando? */
export function ehAMesma(nova: LinhaParaGravar, a: Record<string, unknown>): boolean {
  if (vazioVira(a.unidade) !== nova.unidade || vazioVira(a.tipo) !== nova.tipo) return false;
  if (vazioVira(a.autor) !== nova.autor || vazioVira(a.paciente) !== nova.paciente) return false;
  if (nova.tipo === TIPO_ACAO) {
    return (
      vazioVira(a.ref) === (nova.ref ?? '') &&
      vazioVira(a.resultado) === (nova.resultado ?? '') &&
      vazioVira(a.observacao) === vazioVira(nova.observacao) &&
      emMs(a.retorno_em) === emMs(nova.retorno_em) &&
      vazioVira(a.proximo_contato).slice(0, 10) === vazioVira(nova.proximo_contato).slice(0, 10) &&
      vazioVira(a.telefone) === vazioVira(nova.telefone)
    );
  }
  // lead novo: o texto «cadastrado em <hora>» muda a cada minuto; o que identifica é grupo, nome, telefone e o que o paciente falou
  try {
    const x = JSON.parse(String(a.observacao ?? '')) as Record<string, unknown>;
    const y = JSON.parse(String(nova.observacao ?? '')) as Record<string, unknown>;
    return x.g === y.g && x.n === y.n && x.t === y.t && x.d === y.d && vazioVira(a.telefone) === vazioVira(nova.telefone);
  } catch {
    return false;
  }
}

const emAndamento = new Map<string, Promise<ResultadoDaGravacao>>();
const chaveDaGravacao = (l: LinhaParaGravar): string => createHash('sha256').update(JSON.stringify([l.unidade, l.tipo, l.ref ?? '', l.resultado ?? '', l.observacao ?? '', l.retorno_em ?? '', l.proximo_contato ?? '', l.paciente, l.telefone ?? '', l.autor])).digest('hex');

export function rhDoServidor(cfg: ConfigSistemas, fetcher?: Fetcher): RhDoResgate {
  const chamar = (caminho: string, corpo: unknown, timeoutMs?: number) => sistemasChamar(cfg, 'POST', caminho, { corpo, quem: 'agente-dt: resgate no CRM', timeoutMs }, fetcher);
  const consultar = async (sql: string): Promise<{ linhas: Array<Record<string, unknown>>; cortado: boolean }> => {
    const r = (await chamar('/admin/v1/consulta', { sql })) as { linhas?: unknown; cortado?: unknown };
    return { linhas: Array.isArray(r.linhas) ? (r.linhas as Array<Record<string, unknown>>) : [], cortado: r.cortado === true };
  };
  const recentes = async (unidade: string, tipo: string): Promise<Array<Record<string, unknown>>> => {
    const r = await consultar(`select ${COLUNAS} from pac_contato where unidade = '${slugValido(unidade)}' and tipo = '${tipo === TIPO_LEAD ? TIPO_LEAD : TIPO_ACAO}' and criado_em > now() - interval '${JANELA_DUPLICATA_S} seconds' order by criado_em desc limit 50`);
    if (r.cortado) throw new LeituraIncompleta('a conferência de duplicata veio cortada');
    return r.linhas;
  };
  const jaGravada = async (l: LinhaParaGravar): Promise<boolean> => (await recentes(l.unidade, l.tipo)).some((a) => ehAMesma(l, a));

  const api: RhDoResgate = {
    async unidadeDoCaixa(slugDoCrm) {
      if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slugDoCrm)) return null;
      const r = await consultar(`select slug, ativo from caixa_unidades where crm_slug = '${slugDoCrm}'`);
      if (r.linhas.length !== 1) return null; // nenhuma OU mais de uma: não chuto
      const l = r.linhas[0]!;
      const ativo = !(l.ativo === false || l.ativo === 0 || ['f', 'false', '0', 'n', 'nao', 'não'].includes(String(l.ativo ?? '').trim().toLowerCase()));
      const slug = String(l.slug ?? '');
      return ativo && SLUG_DO_CAIXA.test(slug) ? slug : null;
    },
    async ler(unidade) {
      const u = slugValido(unidade);
      const tipos = TIPOS_DO_RESGATE.map((t) => `'${t}'`).join(',');
      const todas: LinhaPac[] = [];
      for (let desde = 0; ; desde += PAGINA) {
        const r = await consultar(`select ${COLUNAS} from pac_contato where unidade = '${u}' and tipo in (${tipos}) order by criado_em asc, id asc limit ${PAGINA} offset ${desde}`);
        if (r.cortado) throw new LeituraIncompleta('a leitura do histórico veio cortada');
        todas.push(...r.linhas.map(linhaDoRh));
        if (r.linhas.length < PAGINA) break;
        if (desde > 50_000) throw new LeituraIncompleta('histórico grande demais para uma leitura');
      }
      return todas;
    },
    async gravar(linha) {
      if (linha.tipo !== TIPO_ACAO && linha.tipo !== TIPO_LEAD) throw new Error('tipo de linha não permitido');
      slugValido(linha.unidade);
      const chave = chaveDaGravacao(linha);
      // o duplo clique que chegou junto: espera a primeira terminar e devolve o resultado DELA (se ela falhou, esta também falha: nunca diz «já gravado» sem estar)
      const andando = emAndamento.get(chave);
      if (andando) {
        await andando;
        return 'ja-gravado';
      }
      const feita = gravarUma(linha);
      emAndamento.set(chave, feita);
      try {
        return await feita;
      } finally {
        emAndamento.delete(chave);
      }
    },
  };

  async function gravarUma(linha: LinhaParaGravar): Promise<ResultadoDaGravacao> {
    if (await jaGravada(linha)) return 'ja-gravado';
    const dados: Record<string, unknown> = { ...linha };
    for (const k of Object.keys(dados)) if (dados[k] === undefined) delete dados[k];
    try {
      const prev = (await chamar('/admin/v1/preparar', { op: 'inserir', tabela: 'pac_contato', dados, quem: linha.autor })) as { id?: unknown };
      if (typeof prev.id !== 'string' || !prev.id) throw new Error('o servidor não devolveu o código da prévia: nada foi gravado');
      await chamar('/admin/v1/confirmar', { id: prev.id, quem: linha.autor }, 60_000);
      return 'gravado';
    } catch (err) {
      let existe: boolean | null;
      try {
        existe = await jaGravada(linha);
      } catch {
        existe = null;
      }
      if (existe === true) return 'ja-gravado';
      const semResposta = err instanceof ErroSistemas && (err.status === null || err.status >= 500);
      if (existe === null || semResposta) throw new GravacaoIncerta(err instanceof Error ? err.message : 'sem resposta do RH');
      throw err;
    }
  }
  return api;
}

/** A conta do RH no painel de integrações (a mesma da lista diária). Sem ela, null. */
export async function rhDoResgate(fetcher?: Fetcher): Promise<RhDoResgate | null> {
  try {
    const c = (await contasComChave('sistemas'))[0];
    return c ? rhDoServidor(lerConfigSistemas(c.chave), fetcher) : null;
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'resgate-crm: a conta do RH está ilegível no painel de integrações');
    return null;
  }
}
