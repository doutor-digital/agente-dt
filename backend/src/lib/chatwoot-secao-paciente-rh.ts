/**
 * A porta do CAIXA da seção «Paciente»: lê, no banco do RH/Caixa (a mesma porta `/admin/v1/consulta` do conector e da lista de resgate, só SELECT), os
 * últimos pagamentos de UM paciente e os boletos dele ainda em aberto.
 *
 * Só entra pelo id do cadastro da franquia (`caixa_lanc.crm_id`): lançamento só com o NOME do paciente não é ligado a ninguém (palpite não vira dado).
 * Os valores que vão para dentro do SQL (a consulta do servidor é só texto) só passam com formato conhecido: slug `[a-z0-9-]` e id inteiro.
 */
import { contasComChave } from './integracoes/chaves.js';
import { lerConfigSistemas, sistemasChamar } from './integracoes/sistemas.js';
import type { CaixaDoPaciente, LancamentoDoCaixa, PortaDoCaixa } from './chatwoot-secao-paciente.js';

export type ConsultaSql = (sql: string) => Promise<Array<Record<string, unknown>>>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;

const numero = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** O slug do Caixa dessa unidade (`caixa_unidades.crm_slug` = slug da unidade no agente). */
export function sqlDaUnidadeDoCaixa(slugDaUnidade: string): string {
  if (!SLUG.test(slugDaUnidade)) throw new Error('slug fora do formato');
  return `select slug from caixa_unidades where crm_slug = '${slugDaUnidade}' and ativo is not false limit 1`;
}

/** Os 3 últimos pagamentos (entrada, não cancelada) ligados ao id do cadastro. */
export function sqlDosPagamentos(unidadeDoCaixa: string, idClient: number): string {
  if (!SLUG.test(unidadeDoCaixa) || !Number.isInteger(idClient) || idClient <= 0) throw new Error('unidade ou id fora do formato');
  return (
    `select to_char(data, 'YYYY-MM-DD') as data, valor::float8 as valor, forma, categoria from caixa_lanc ` +
    `where unidade = '${unidadeDoCaixa}' and crm_id = '${idClient}' and tipo = 'entrada' and coalesce(status, '') <> 'cancelado' ` +
    `order by data desc, criado_em desc limit 3`
  );
}

/** Boletos do Asaas deste paciente ainda não pagos: a vencer (PENDING) e vencidos (OVERDUE). */
export function sqlDosBoletosEmAberto(unidadeDoCaixa: string, idClient: number): string {
  if (!SLUG.test(unidadeDoCaixa) || !Number.isInteger(idClient) || idClient <= 0) throw new Error('unidade ou id fora do formato');
  return (
    `select count(*)::int as n, count(*) filter (where upper(status) = 'OVERDUE')::int as vencidos, coalesce(sum(valor), 0)::float8 as valor from caixa_asaas ` +
    `where unidade = '${unidadeDoCaixa}' and tipo = 'boleto' and upper(status) in ('PENDING', 'OVERDUE') ` +
    `and lanc_id in (select id from caixa_lanc where unidade = '${unidadeDoCaixa}' and crm_id = '${idClient}')`
  );
}

export function lancamentosDasLinhas(linhas: Array<Record<string, unknown>>): LancamentoDoCaixa[] {
  return linhas
    .map((l) => ({ data: texto(l.data) ?? '', valor: numero(l.valor), forma: texto(l.forma), categoria: texto(l.categoria) }))
    .filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.data));
}

const VALE_SLUG_MS = 10 * 60_000;

/** A porta do Caixa sobre uma função de consulta (em produção: o RH do painel de integrações; nos testes: uma falsa). */
export function caixaDoRh(consultar: ConsultaSql, slugDaUnidade: string, agora: () => number = Date.now): PortaDoCaixa {
  let guardado: { slug: string | null; ate: number } | null = null;
  const unidadeDoCaixa = async (): Promise<string | null> => {
    if (guardado && guardado.ate > agora()) return guardado.slug;
    const r = await consultar(sqlDaUnidadeDoCaixa(slugDaUnidade));
    const slug = texto(r[0]?.slug);
    guardado = { slug: slug && SLUG.test(slug) ? slug : null, ate: agora() + VALE_SLUG_MS };
    return guardado.slug;
  };
  return {
    async doPaciente(idClient: number): Promise<CaixaDoPaciente> {
      const un = await unidadeDoCaixa();
      if (!un) return { pagamentos: [], abertos: { quantidade: 0, vencidos: 0, valor: 0 } }; // a unidade não está no Caixa: sem lançamento ligado
      const [pag, aberto] = await Promise.all([consultar(sqlDosPagamentos(un, idClient)), consultar(sqlDosBoletosEmAberto(un, idClient))]);
      const a = aberto[0] ?? {};
      return { pagamentos: lancamentosDasLinhas(pag), abertos: { quantidade: numero(a.n), vencidos: numero(a.vencidos), valor: numero(a.valor) } };
    },
  };
}

let configGuardada: { cfg: ReturnType<typeof lerConfigSistemas> | null; ate: number } | null = null;

/** A consulta do RH do painel de integrações (a conta do provedor `sistemas`). Sem a conta, lança (o bloco dos pagamentos fica «não consegui ler»). */
export const consultaDoRhDoPainel: ConsultaSql = async (sql) => {
  if (!configGuardada || configGuardada.ate < Date.now()) {
    const c = (await contasComChave('sistemas'))[0];
    configGuardada = { cfg: c ? lerConfigSistemas(c.chave) : null, ate: Date.now() + 5 * 60_000 };
  }
  if (!configGuardada.cfg) throw new Error('o RH não está ligado no painel de integrações');
  const r = (await sistemasChamar(configGuardada.cfg, 'POST', '/admin/v1/consulta', { corpo: { sql }, quem: 'agente-dt: seção Paciente do CRM (leitura)', timeoutMs: 8_000 })) as { linhas?: unknown };
  return Array.isArray(r.linhas) ? (r.linhas as Array<Record<string, unknown>>) : [];
};
