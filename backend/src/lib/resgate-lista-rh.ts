/**
 * O banco RH para a lista de resgate: ler o mapa de unidades do Caixa e gravar a linha do dia em `pac_contato`.
 *
 * Fala pela MESMA porta do conector (`/admin/v1` do sistema novo, com a chave guardada no painel de integrações): `consulta` (SELECT) para
 * ler e `preparar` + `confirmar` para gravar — o servidor guarda quem pediu, o antes e o depois (`sistemas_log`). Nada de conexão direta ao banco.
 *
 * IDEMPOTÊNCIA da gravação (`ref` = `carga:AAAA-MM-DD`, uma linha por unidade e dia), em camadas que valem mesmo ANTES de o índice único
 * parcial `(unidade, ref) where tipo='resgate_lista' and ref is not null` existir no RH:
 *   1. confere se já existe (`select`) e, se existe, devolve «já gravado» sem escrever;
 *   2. uma gravação por vez neste processo (a mesma unidade e dia nunca entra duas vezes ao mesmo tempo);
 *   3. quem chama reivindica o dia no banco do agente antes (`resgate_lista_dia`, único por unidade+dia+modo) — vale entre processos;
 *   4. depois de QUALQUER erro na gravação confere de novo: se a linha apareceu (inclusive pelo índice único recusando a duplicata: 409 / 23505), é «já gravado»;
 *      se NÃO apareceu, o erro não é duplicata do dia (outro índice, prévia vencida…) e sobe como falha.
 * Resposta incerta (rede caiu depois do pedido) NUNCA é tratada como falha limpa: vira `incerto`, e a próxima rodada confere antes de tentar.
 */
import { contasComChave } from './integracoes/chaves.js';
import { ErroSistemas, lerConfigSistemas, sistemasChamar, type ConfigSistemas } from './integracoes/sistemas.js';
import { SLUG_DO_CAIXA, TIPO_NO_RH, type LinhaDoRh, type UnidadeDoCaixa } from './resgate-lista.js';
import { logger } from './logger.js';

export type Fetcher = typeof fetch;

export type ResultadoDaGravacao = 'gravado' | 'ja-gravado';

/** A prévia não trouxe código: NADA foi preparado nem gravado (falha limpa, não incerteza). */
export class PreviaSemCodigo extends Error {}

/** Não sei se gravou (rede, tempo esgotado, 5xx). Quem chama marca `incerto` e confere antes de repetir. */
export class GravacaoIncerta extends Error {}

export interface RhDaLista {
  unidadesDoCaixa(): Promise<UnidadeDoCaixa[]>;
  jaGravada(unidade: string, ref: string): Promise<boolean>;
  gravar(linha: LinhaDoRh): Promise<ResultadoDaGravacao>;
}

const REF = /^carga:\d{4}-\d{2}-\d{2}$/;

/** Os valores vão para dentro do SQL (a consulta do servidor é só texto): só passa o que tem formato conhecido. */
function sqlJaGravada(unidade: string, ref: string): string {
  if (!SLUG_DO_CAIXA.test(unidade) || !REF.test(ref)) throw new Error('unidade ou ref fora do formato');
  return `select 1 as ok from pac_contato where unidade = '${unidade}' and tipo = '${TIPO_NO_RH}' and ref = '${ref}' limit 1`;
}

const emAndamento = new Set<string>();

export function rhDoServidor(cfg: ConfigSistemas, fetcher?: Fetcher): RhDaLista {
  const chamar = (caminho: string, corpo: unknown, timeoutMs?: number) => sistemasChamar(cfg, 'POST', caminho, { corpo, quem: 'agente-dt: resgate-lista', timeoutMs }, fetcher);
  const consultar = async (sql: string): Promise<Array<Record<string, unknown>>> => {
    const r = (await chamar('/admin/v1/consulta', { sql })) as { linhas?: unknown };
    return Array.isArray(r.linhas) ? (r.linhas as Array<Record<string, unknown>>) : [];
  };
  const jaGravada = async (unidade: string, ref: string): Promise<boolean> => (await consultar(sqlJaGravada(unidade, ref))).length > 0;

  return {
    async unidadesDoCaixa() {
      const linhas = await consultar('select slug, crm_slug, nome, ativo from caixa_unidades');
      return linhas.map((l) => ({
        slug: String(l.slug ?? ''),
        crm_slug: l.crm_slug == null ? null : String(l.crm_slug),
        nome: l.nome == null ? null : String(l.nome),
        ativo: !(l.ativo === false || l.ativo === 0 || ['f', 'false', '0', 'n', 'nao', 'não'].includes(String(l.ativo ?? '').trim().toLowerCase())),
      }));
    },
    jaGravada,
    async gravar(linha) {
      const chave = `${linha.unidade}|${linha.ref}`;
      if (emAndamento.has(chave)) throw new GravacaoIncerta('este processo já está gravando esta lista'); // o dia é reivindicado antes: só acontece por bug
      emAndamento.add(chave);
      try {
        if (await jaGravada(linha.unidade, linha.ref)) return 'ja-gravado';
        try {
          const prev = (await chamar('/admin/v1/preparar', { op: 'inserir', tabela: 'pac_contato', dados: { ...linha }, quem: linha.autor })) as { id?: unknown };
          if (typeof prev.id !== 'string' || !prev.id) throw new PreviaSemCodigo('o servidor não devolveu o código da prévia: nada foi gravado');
          await chamar('/admin/v1/confirmar', { id: prev.id, quem: linha.autor }, 60_000);
          return 'gravado';
        } catch (err) {
          if (err instanceof PreviaSemCodigo) throw err; // nada saiu do lado de cá da confirmação: não há o que conferir nem incerteza
          // O índice único parcial do RH (`pac_contato_resgate_carga_uq`: (unidade, ref) where tipo='resgate_lista' and ref is not null) recusa a 2ª linha do mesmo
          // dia (23505 / 409 por REST): isso é «já carregada», não falha. Mas quem decide é a CONFERÊNCIA, não o texto do erro: outro índice único qualquer de
          // `pac_contato`, uma prévia vencida ou uma confirmação repetida dão o mesmo 409/«duplicate key» e NÃO são «já carregada». (Por SQL, o ON CONFLICT teria de
          // repetir o predicado do índice; por aqui a conferência vale com ou sem o índice.)
          let existe: boolean | null = null;
          try {
            existe = await jaGravada(linha.unidade, linha.ref);
          } catch {
            existe = null;
          }
          if (existe === true) return 'ja-gravado';
          const semResposta = err instanceof ErroSistemas && (err.status === null || err.status >= 500);
          if (existe === null || semResposta) throw new GravacaoIncerta(err instanceof Error ? err.message : 'sem resposta do RH');
          throw err;
        }
      } finally {
        emAndamento.delete(chave);
      }
    },
  };
}

/** A conta do RH no painel de integrações (a do provedor `sistemas`; é uma só, na unidade `doutor-digital`). Sem ela, null. */
export async function rhDoPainel(fetcher?: Fetcher): Promise<RhDaLista | null> {
  try {
    const contas = await contasComChave('sistemas');
    const c = contas[0];
    if (!c) return null;
    return rhDoServidor(lerConfigSistemas(c.chave), fetcher);
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'resgate-lista: a conta do RH está ilegível no painel de integrações');
    return null;
  }
}
