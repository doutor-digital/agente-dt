/**
 * Tela «Relatórios» do CRM (Doutor Digital Atende): as REGRAS puras do que a tela mostra. Quem lê o banco é `leitorDoCrmDoAmbiente().leadsDaConta`
 * (as funções SECURITY DEFINER `relatorio_leads*`, ops/sql/2026-12-08-relatorio-leads-funcoes.sql); aqui só se decide o que cada linha É.
 *
 * Uma linha = uma conversa que nasceu no período, em WhatsApp, Instagram ou Facebook. Caixas de canal API (treinamento, histórico antigo, número desligado)
 * não entram: a função do banco só devolve os três canais acima.
 *
 * Formato (o mesmo da prévia aprovada): `{id, t, u, n, c, o, e, a, r}` — id da conversa, entrada (`YYYY-MM-DD HH:MM`, hora de Belém), última atividade
 * (idem), nome, canal, origem, etapa, atendente e `r` (true = RETORNO).
 *
 * «Lead NOVO» x «RETORNO» (regra de 08/12, pedido do João): lead novo é quem NUNCA conversou antes. É RETORNO:
 *  - o contato já tinha outra conversa mais antiga na conta; ou
 *  - é paciente antigo trazido do Kommo (`kommo_lead_id` no contato, ou a etiqueta `kommo-…` da migração de 08/12: 15.605 contatos de Parauapebas) E o lead
 *    nasceu no Kommo num DIA ANTERIOR ao da conversa. A data vem do contato (`custom_attributes.kommo_criado_em`, texto `DD/MM/AAAA` — só o dia, sem hora; o SQL a
 *    entrega como `AAAA-MM-DD`). Sem esta comparação, quem chegou por anúncio no dia 07 (lead criado no Kommo no mesmo dia) era contado como «retorno» só porque a
 *    migração do dia 08 colocou o marcador do Kommo nele. O lead do Kommo sem data legível vale pelo marcador (retorno).
 */

/** O que a função do banco devolve, já com os nomes de campo em camelCase. */
export interface LinhaBruta {
  id: number;
  t: string;
  u: string;
  nome: string;
  canalId: number;
  canalTipo: string;
  canalNome: string;
  etapa: string | null;
  atendente: string | null;
  anuncio: boolean;
  kommo: boolean;
  /** dia (Belém) em que o lead nasceu no Kommo, `AAAA-MM-DD`; null = o contato não traz a data (ou ela não é legível) */
  kommoCriadoEm: string | null;
  anterior: boolean;
}

/** A linha que a tela recebe. */
export interface LinhaDoRelatorio {
  id: number;
  t: string;
  u: string;
  n: string;
  c: string;
  o: 'Anúncio' | 'Orgânico';
  e: string;
  a: string;
  r: boolean;
}

export const SEM_ETAPA = 'Sem etapa';
export const SEM_ATENDENTE = 'Sem atendente';
/** O mais que uma resposta carrega (a função do banco pede 20.001 e o servidor corta aqui, avisando `truncado`). */
export const MAX_LINHAS = 20_000;
/** O maior intervalo que o servidor entrega de uma vez (a tela pede o período e, à parte, o anterior). */
export const MAX_DIAS = 400;

/** Retorno = quem já era conhecido. Ver o cabeçalho do arquivo. */
export function ehRetorno(l: Pick<LinhaBruta, 'anterior' | 'kommo' | 'kommoCriadoEm' | 't'>): boolean {
  if (l.anterior) return true;
  if (!l.kommo) return false;
  // data que não existe no calendário (31/02) ou fora do formato = sem data legível: vale o marcador
  const diaKommo = diaValido(l.kommoCriadoEm);
  if (diaKommo === null) return true;
  // `t` = 'AAAA-MM-DD HH:MM' em Belém; o dia do Kommo é tomado no mesmo fuso (o Kommo da clínica é de Belém/Araguaia: ±1 h do mesmo dia), texto ISO compara na ordem do calendário.
  // Quem chega às 23:55 e vira a meia-noite conta como retorno (a data do Kommo traz só o dia): erro conhecido e raro
  return diaKommo < l.t.slice(0, 10);
}

/** A caixa que recebe o tráfego dos anúncios é a que leva «anúncio(s)» no nome. */
export const ehCaixaDeAnuncio = (nome: string): boolean => /an[uú]ncios?/i.test(nome);

/** «WhatsApp · 5883», «Anúncios · 0153», «Instagram», «Facebook» — os 4 últimos dígitos vêm do nome da caixa (nenhum telefone mora no código). */
export function rotuloDoCanal(tipo: string, nome: string): string {
  if (tipo === 'Channel::Instagram') return 'Instagram';
  if (tipo === 'Channel::FacebookPage') return 'Facebook';
  const base = ehCaixaDeAnuncio(nome) ? 'Anúncios' : 'WhatsApp';
  const fim = /(\d{4})\D*$/.exec(nome);
  return fim ? `${base} · ${fim[1]}` : base;
}

const limpo = (s: string | null | undefined): string => (s ?? '').trim();

export function montarLinha(l: LinhaBruta): LinhaDoRelatorio {
  return {
    id: l.id,
    t: l.t,
    u: l.u,
    n: limpo(l.nome).slice(0, 40) || 'Sem nome',
    c: rotuloDoCanal(l.canalTipo, l.canalNome),
    o: l.anuncio || ehCaixaDeAnuncio(l.canalNome) ? 'Anúncio' : 'Orgânico',
    e: limpo(l.etapa) || SEM_ETAPA,
    a: limpo(l.atendente) || SEM_ATENDENTE,
    r: ehRetorno(l),
  };
}

// ── o período pedido ────────────────────────────────────────────────────────────────────────────────

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const MS_DIA = 86_400_000;

/** `YYYY-MM-DD` que existe de verdade (nada de 2026-02-31), ou null. */
export function diaValido(v: unknown): string | null {
  if (typeof v !== 'string' || !DIA.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

/** O dia de hoje em Belém (o dia que a tela chama de «hoje»), `YYYY-MM-DD`. */
export function hojeEmBelem(agora: number): string {
  return new Date(agora - 3 * 3_600_000).toISOString().slice(0, 10);
}

const diasEntre = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / MS_DIA) + 1;

export type PeriodoPedido = { ok: true; de: string; ate: string } | { ok: false; erro: string };

/**
 * `de` e `ate` livres: inválido = erro; `de` depois de `ate` troca os dois de lugar; só o `ate` no futuro vira hoje; período INTEIRO no futuro = erro (não
 * devolve os dados de hoje sob um intervalo que a pessoa não pediu); mais de 400 dias = erro (a tela pede o período e o anterior em duas chamadas).
 */
export function resolverPeriodo(deBruto: unknown, ateBruto: unknown, hoje: string): PeriodoPedido {
  let de = diaValido(deBruto);
  let ate = diaValido(ateBruto);
  if (!de || !ate) return { ok: false, erro: 'datas inválidas (use AAAA-MM-DD)' };
  if (de > ate) [de, ate] = [ate, de];
  if (de > hoje) return { ok: false, erro: 'o período começa depois de hoje' };
  if (ate > hoje) ate = hoje;
  if (diasEntre(de, ate) > MAX_DIAS) return { ok: false, erro: `o intervalo passa de ${MAX_DIAS} dias` };
  return { ok: true, de, ate };
}

// ── as contas que têm a tela ────────────────────────────────────────────────────────────────────────

/** `CHATWOOT_RELATORIOS_CONTAS` = ids das contas do CRM com a tela «Relatórios» (ex.: `1`). Vazia ou ausente = DESLIGADA em todas. */
export function contasDosRelatorios(env: NodeJS.ProcessEnv = process.env): number[] {
  return String(env.CHATWOOT_RELATORIOS_CONTAS ?? '')
    .split(/[\s,;]+/)
    .map((s) => (/^[1-9][0-9]{0,9}$/.test(s) ? Number(s) : 0))
    .filter((n, i, a) => n > 0 && a.indexOf(n) === i);
}

export const relatoriosLigadosNaConta = (conta: number, env: NodeJS.ProcessEnv = process.env): boolean => contasDosRelatorios(env).includes(conta);
