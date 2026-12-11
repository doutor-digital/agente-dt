/**
 * De onde vem o token do Instagram de uma clínica: o que ela JÁ conectou no CRM (Chatwoot: Configurações → Caixas de entrada → Instagram).
 * Nada de copiar segredo para outro lugar: o token fica só no Postgres do Chatwoot e o agente o LÊ na hora de usar, guarda 10 min na memória e esquece.
 *
 * Por que o banco do Chatwoot e não a API dele: a API do Chatwoot não devolve o token de uma caixa de Instagram (só o `instagram_id`). A leitura é
 * por um usuário SÓ-LEITURA com permissão de coluna em UMA tabela (`channel_instagram`: conta, id do Instagram, token, vencimento) — nada de
 * conversa, contato nem mensagem. A conexão vem de `CHATWOOT_DB_LEITURA_URL` (no `.env` do agente, igual à `RASTREIO_DATABASE_URL`); sem ela a
 * leitura fica DESLIGADA e a API responde «conectar» com o código `leitura_do_crm_desligada` (nada quebra). O SQL e o passo a passo estão no PR.
 *
 * O token nunca é logado nem devolvido: quem chama só o repassa para `instagram-graph.ts`, que o manda no cabeçalho Authorization.
 */
import { PrismaClient } from '@prisma/client';
import type { LinhaBruta } from './relatorio-leads.js';

export interface CanalInstagram {
  instagramId: string;
  token: string;
  expiraEm: Date | null;
}
/**
 * Uma linha do que o CRM registrou: quantas mensagens de MODELO (aprovado do WhatsApp) o CRM mandou num dia, por modelo, por status (0 enviada, 1 entregue, 2 lida, 3 falhou) e por
 * `saiu` (a mensagem ganhou id do WhatsApp, `source_id`). `saiu = false` com status 0 é mensagem que NÃO saiu: foi recusada antes de chegar ao WhatsApp (ex.: saldo da Kapso
 * esgotado, que o Chatwoot não consegue ler e por isso nunca marca como falha). Só agregado.
 */
export interface LinhaDeModeloDoCrm {
  dia: string;
  modelo: string;
  idioma: string;
  status: number;
  saiu: boolean;
  n: number;
}
/** A porta de leitura (o teste põe uma falsa). `null` = a leitura do CRM não está ligada neste servidor. */
export interface LeitorDoCrm {
  canaisDaConta(conta: number): Promise<CanalInstagram[]>;
  /** Os modelos enviados pelo CRM da conta entre `desde` (inclusive) e `ate` (exclusive), em UTC: pela função `metricas_modelos_dia` (só agregados, nunca texto nem telefone). */
  modelosDaConta?(conta: number, desde: Date, ate: Date): Promise<LinhaDeModeloDoCrm[]>;
  /**
   * Quantos modelos (mensagens de modelo aprovado) o CRM mandou a um CONTATO da conta, em TODAS as conversas dele, de qualquer caixa e origem, desde `corteCurto` e desde `corteLongo`
   * (UTC): pela função `modelos_do_contato` (só dois números). A API do Chatwoot não devolve o `additional_attributes` onde mora o `template_params`, então só o banco enxerga isto.
   * LANÇA se o banco não respondeu ou a função não existe: quem chama não pode tratar falha como «zero».
   */
  modelosDoContato?(conta: number, contato: number, corteCurto: Date, corteLongo: Date): Promise<{ emCurto: number; emLongo: number }>;
  /** Tela «Relatórios»: as conversas que nasceram entre os DIAS `de` e `ate` (inclusive, dia de Belém, `YYYY-MM-DD`), pela função `relatorio_leads` (SÓ leitura; mais velha que 20.001 linhas é cortada). */
  leadsDaConta?(conta: number, de: string, ate: string): Promise<LinhaBruta[]>;
  /** O dia (Belém, `YYYY-MM-DD`) da conversa mais antiga das caixas que contam; `null` = a conta não tem conversa. Pela função `relatorio_leads_inicio`. */
  inicioDaConta?(conta: number): Promise<string | null>;
}

export type CredencialInstagram =
  | { ok: true; token: string; instagramId: string; expiraEm: Date | null; origem: 'crm' | 'proprio' }
  | { ok: false; codigo: 'leitura_do_crm_desligada' | 'falta_credencial' | 'conta_com_varias_unidades' | 'token_vencido' | 'crm_indisponivel' };

let leitorDoAmbiente: LeitorDoCrm | null | undefined;
let leitorForcado: LeitorDoCrm | null | undefined;
const fechadoresDoLeitor: Array<() => Promise<void>> = [];

/** Só para teste: troca o leitor do CRM por um falso (`null` = leitura desligada; `undefined` = volta ao do ambiente). */
export function _usarLeitorDoCrm(l: LeitorDoCrm | null | undefined): void {
  leitorForcado = l;
  guardado.clear();
}

/** O leitor real: um PrismaClient só para a leitura (só `$queryRaw`, no máximo 2 conexões), criado na primeira necessidade. Sem a variável: `null`. */
export function leitorDoCrmDoAmbiente(e: NodeJS.ProcessEnv = process.env): LeitorDoCrm | null {
  if (leitorForcado !== undefined) return leitorForcado;
  const url = e.CHATWOOT_DB_LEITURA_URL?.trim();
  if (!url) return null;
  if (leitorDoAmbiente !== undefined) return leitorDoAmbiente;
  // no máximo 2 conexões no Postgres do Chatwoot, mesmo que a URL não diga (o padrão do Prisma abriria núcleos×2+1)
  const u = new URL(url);
  if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '2');
  if (!u.searchParams.has('connect_timeout')) u.searchParams.set('connect_timeout', '5');
  const cliente = new PrismaClient({ datasourceUrl: u.toString(), log: ['error'] });
  fechadoresDoLeitor.push(() => cliente.$disconnect());
  leitorDoAmbiente = {
    async canaisDaConta(conta) {
      const linhas = await cliente.$queryRaw<Array<{ instagram_id: string | null; access_token: string | null; expires_at: Date | null }>>`
        SELECT instagram_id, access_token, expires_at FROM channel_instagram WHERE account_id = ${conta} ORDER BY id`;
      return linhas
        .filter((l) => !!l.instagram_id && !!l.access_token)
        .map((l) => ({ instagramId: String(l.instagram_id), token: String(l.access_token), expiraEm: l.expires_at ?? null }));
    },
    async modelosDaConta(conta, desde, ate) {
      const linhas = await cliente.$queryRaw<Array<{ dia: Date; modelo: string | null; idioma: string | null; status: number | null; saiu: boolean | null; n: bigint | number }>>`
        SELECT dia, modelo, idioma, status, saiu, n FROM metricas_modelos_dia(${conta}::integer, ${desde}::timestamp, ${ate}::timestamp)`;
      return linhas.filter((l) => !!l.modelo && l.status !== null).map((l) => ({ dia: l.dia.toISOString().slice(0, 10), modelo: String(l.modelo), idioma: l.idioma ?? '', status: Number(l.status), saiu: l.saiu !== false, n: Number(l.n) }));
    },
    async modelosDoContato(conta, contato, corteCurto, corteLongo) {
      // `created_at` do Chatwoot é UTC sem fuso: os cortes vão como instante (ISO com «Z») e viram UTC sem fuso AQUI, e não pelo fuso da sessão do usuário de leitura (um `::timestamp` direto deslocaria a borda)
      const linhas = await cliente.$queryRaw<Array<{ em_curto: number | bigint | null; em_longo: number | bigint | null }>>`
        SELECT em_curto, em_longo FROM modelos_do_contato(${conta}::integer, ${contato}::integer, (${corteCurto.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${corteLongo.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`;
      const emCurto = Number(linhas[0]?.em_curto);
      const emLongo = Number(linhas[0]?.em_longo);
      if (linhas.length !== 1 || !Number.isInteger(emCurto) || !Number.isInteger(emLongo) || emCurto < 0 || emLongo < emCurto) throw new Error('modelos_do_contato devolveu uma resposta que não confere');
      return { emCurto, emLongo };
    },
    async leadsDaConta(conta, de, ate) {
      const linhas = await cliente.$queryRaw<
        Array<{ id: number; t: string; u: string; nome: string | null; canal_id: number; canal_tipo: string; canal_nome: string | null; etapa: string | null; atendente: string | null; anuncio: boolean | null; kommo: boolean | null; kommo_criado_em: string | null; anterior: boolean | null }>
      >`SELECT id, t, u, nome, canal_id, canal_tipo, canal_nome, etapa, atendente, anuncio, kommo, kommo_criado_em, anterior FROM relatorio_leads(${conta}::integer, ${de}::date, ${ate}::date)`;
      return linhas.map((l) => ({
        id: Number(l.id), t: String(l.t), u: String(l.u), nome: l.nome ?? '', canalId: Number(l.canal_id), canalTipo: String(l.canal_tipo), canalNome: l.canal_nome ?? '',
        etapa: l.etapa ?? null, atendente: l.atendente ?? null, anuncio: l.anuncio === true, kommo: l.kommo === true,
        kommoCriadoEm: l.kommo_criado_em === null ? null : String(l.kommo_criado_em), anterior: l.anterior === true,
      }));
    },
    async inicioDaConta(conta) {
      const r = await cliente.$queryRaw<Array<{ d: string | null }>>`SELECT relatorio_leads_inicio(${conta}::integer) AS d`;
      return r[0]?.d ?? null;
    },
  };
  return leitorDoAmbiente;
}

/** Só para teste. */
export function _esquecerLeitorDoCrm(): void {
  leitorDoAmbiente = undefined;
  guardado.clear();
}

/** Só para teste: fecha as conexões do leitor real (antes de o teste apagar o banco) e o esquece. */
export async function _fecharLeitorDoCrm(): Promise<void> {
  _esquecerLeitorDoCrm();
  await Promise.all(fechadoresDoLeitor.splice(0).map((f) => f().catch(() => undefined)));
}

const VALE_MS = 10 * 60_000;
const VALE_FALHA_MS = 60_000;
const guardado = new Map<number, { ate: number; v: CredencialInstagram }>();

/**
 * A credencial do Instagram da conta `conta` do CRM: a primeira caixa que ainda não venceu (uma conta é uma clínica; se houver mais de uma caixa
 * de Instagram, vale a mais antiga). Vencida = `token_vencido` (a clínica reconecta no CRM). Erro do banco = `crm_indisponivel`, sem o texto do erro.
 */
export async function credencialDoInstagram(conta: number, leitor?: LeitorDoCrm | null, agora: () => number = Date.now): Promise<CredencialInstagram> {
  let l: LeitorDoCrm | null;
  try {
    // montar o leitor também pode falhar (variável malformada): vira «CRM indisponível», nunca uma exceção que derrube a API ou o worker
    l = leitor === undefined ? leitorDoCrmDoAmbiente() : leitor;
  } catch {
    return { ok: false, codigo: 'crm_indisponivel' };
  }
  if (!l) return { ok: false, codigo: 'leitura_do_crm_desligada' };
  const g = guardado.get(conta);
  if (g && g.ate > agora()) return g.v;
  let v: CredencialInstagram;
  try {
    const canais = await l.canaisDaConta(conta);
    const valido = canais.find((c) => !c.expiraEm || c.expiraEm.getTime() > agora());
    if (valido) v = { ok: true, token: valido.token, instagramId: valido.instagramId, expiraEm: valido.expiraEm, origem: 'crm' };
    else v = { ok: false, codigo: canais.length ? 'token_vencido' : 'falta_credencial' };
  } catch {
    v = { ok: false, codigo: 'crm_indisponivel' };
  }
  // o cache nunca passa do vencimento do token: perto de vencer, a credencial é lida de novo (o Chatwoot renova o token no banco) em vez de esperar os 10 min
  const vale = v.ok ? Math.min(VALE_MS, v.expiraEm ? v.expiraEm.getTime() - agora() : VALE_MS) : VALE_FALHA_MS;
  guardado.set(conta, { ate: agora() + Math.max(0, vale), v });
  return v;
}
