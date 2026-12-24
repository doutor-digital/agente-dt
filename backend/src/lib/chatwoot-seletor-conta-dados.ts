/**
 * Seletor de clínica do CRM Atende — os DADOS que o servidor entrega à tela (a tela em si é `chatwoot-seletor-conta.ts`).
 *
 * Quem é a pessoa e quais contas ela tem vem do PERFIL da sessão do Chatwoot (`GET /api/v1/profile`, conferido em `chatwoot-sessao.ts`): a lista de contas NUNCA vem do pedido,
 * então ninguém descobre uma clínica de que não é membro. Para cada conta o servidor soma o que o navegador não enxerga: a unidade (slug), a cidade, quantos números de WhatsApp e o
 * ESTADO de três automações, que viram os três selos do cartão:
 *   IA ativa      = `chatwoot-ia`      (a Sofia responde no CRM)
 *   Traqueamento  = `chatwoot-capi`    (conversões de volta para a Meta)
 *   Rastreio      = `chatwoot-origem`  (origem e campanha no contato)
 * O estado é o MESMO que o console e as portas do código usam (`panoramaDaUnidade`: linha da tela, senão o `.env`, senão o padrão do catálogo; `fora` conta como desligado), nunca uma
 * cópia: o selo não pode dizer «ativa» numa unidade em que a porta diz «seco». Conta com mais de uma unidade (a conta do ambiente pode abrigar várias): todas iguais = esse estado;
 * diferentes = `misto`. Só contam as unidades com configuração (um slug do mapa sem unidade cadastrada não entra no selo). Conta SEM unidade cadastrada (ex.: ainda sem linha em `units`) vai com os três estados `null`: a tela diz «sem dados de status» em vez de inventar «a ligar».
 *
 * Só leitura; nada é gravado. O número de conversas abertas NÃO vem daqui: o navegador pergunta ao próprio Chatwoot (conta a conta, com o login da pessoa), então o servidor não faz
 * 14 chamadas por abertura da tela.
 */

import { ehUnidadeDemo, slugDeDemonstracao } from './chatwoot-unidades.js';

export type EstadoDaAutomacao = 'ligado' | 'seco' | 'desligado';
/** `misto` = a conta tem mais de uma unidade e elas não estão iguais. */
export type EstadoDoSelo = EstadoDaAutomacao | 'misto';

/** Selo da tela → id da automação no catálogo. */
export const AUTOMACAO_DO_SELO = { ia: 'chatwoot-ia', capi: 'chatwoot-capi', origem: 'chatwoot-origem' } as const;
export type ChaveDoSelo = keyof typeof AUTOMACAO_DO_SELO;

export interface ContaDoSeletor {
  conta: number;
  nome: string;
  /** o papel da pessoa NESSA conta (`administrator`, `agent`…) */
  papel: string;
  slug: string | null;
  /** clínica de treino da equipe (a «Demonstração»): a tela mostra «Modo treino» em vez dos selos */
  demo: boolean;
  /** `hernia` = a marca Doutor Hérnia (franquia): a tela usa a logo; as outras ganham a inicial colorida */
  marca: 'hernia' | 'outra';
  cidade: string | null;
  numeros: number | null;
  ia: EstadoDoSelo | null;
  capi: EstadoDoSelo | null;
  origem: EstadoDoSelo | null;
}

/** O que o servidor sabe de uma unidade (portas, para o teste não precisar de banco nem de `.env`). */
export interface UnidadeParaOSeletor {
  nomeDaClinica: string;
  cidade: string;
  endereco: string;
  /** números de WhatsApp (oficial e não oficial; o histórico não conta) */
  numeros: number;
}
export interface PortasDoSeletor {
  unidadesDaConta(conta: number): string[];
  unidade(slug: string): UnidadeParaOSeletor | undefined;
  estado(slug: string, automacao: string): EstadoDaAutomacao;
}

/** Os e-mails que podem usar o seletor (`CHATWOOT_SELETOR_CONTA_EMAILS`, separados por vírgula/espaço). Vazio = desligado para todos (padrão). */
export function emailsDoSeletor(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set(String(env.CHATWOOT_SELETOR_CONTA_EMAILS ?? '').split(/[,;\s]+/).map((e) => e.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter((e) => e.includes('@')))];
}

export function seletorLiberadoParaEmail(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return !!email && emailsDoSeletor(env).includes(email.trim().toLowerCase());
}

const texto = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');

const UFS: ReadonlySet<string> = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']);

/** «Parauapebas/PA, 68515-000» ou «… - SC» → `PA` / `SC`: a ÚLTIMA sigla de estado do endereço («Av. X, 100 - BR 163, Cidade/PA» não vira «BR»); sem UF, nada. */
export function ufDoEndereco(endereco: string): string | null {
  const todas = [...endereco.matchAll(/(?:\/|\s-\s)([A-Z]{2})\b/g)].map((m) => m[1]!).filter((u) => UFS.has(u));
  return todas.length ? todas[todas.length - 1]! : null;
}

function agrupar(estados: EstadoDaAutomacao[]): EstadoDoSelo | null {
  if (!estados.length) return null;
  return estados.every((e) => e === estados[0]) ? estados[0]! : 'misto';
}

// a conta de treino da equipe: pelo cadastro (`demo: true`) OU pelo nome do slug (`demo-hortolandia`, o antigo `clinica-demonstracao`): as mesmas duas regras que o resto do servidor usa
const ehDemonstracao = (slug: string): boolean => ehUnidadeDemo(slug) || slugDeDemonstracao(slug);

/** As contas do perfil, prontas para a tela: a demonstração por último, o resto pela ordem do número da conta. */
export function contasDoSeletor(perfil: unknown, portas: PortasDoSeletor): ContaDoSeletor[] {
  const lista = Array.isArray((perfil as { accounts?: unknown } | null)?.accounts) ? ((perfil as { accounts: unknown[] }).accounts as Array<{ id?: unknown; name?: unknown; role?: unknown }>) : [];
  const vistas = new Set<number>();
  const saida: ContaDoSeletor[] = [];
  for (const a of lista) {
    const conta = Number(a?.id);
    if (!Number.isInteger(conta) || conta <= 0 || vistas.has(conta)) continue;
    vistas.add(conta);
    const slugs = portas.unidadesDaConta(conta);
    const unidades = slugs.map((s) => portas.unidade(s)).filter((u): u is UnidadeParaOSeletor => !!u);
    const primeira = unidades[0];
    // slug, marca, demonstração, cidade e números só da(s) unidade(s) que o servidor CONHECE: um slug do mapa sem cadastro não afirma logo nem «conta própria»
    const resolvidos = slugs.filter((s) => !!portas.unidade(s));
    const nome = texto(a?.name, 80) || (resolvidos.length === 1 ? primeira?.nomeDaClinica ?? '' : '') || `Conta ${conta}`;
    const cidade = resolvidos.length === 1 && primeira?.cidade ? [primeira.cidade, ufDoEndereco(primeira.endereco)].filter(Boolean).join(' · ') : null;
    // os selos só leem unidades resolvidas: o estado de um slug sem cadastro seria «desligado» (a porta não o conhece) e o selo mentiria «a ligar» (ou «em parte» ao lado de uma unidade boa)
    const selo = (k: ChaveDoSelo) => agrupar(resolvidos.map((s) => portas.estado(s, AUTOMACAO_DO_SELO[k])));
    saida.push({
      conta,
      nome,
      papel: texto(a?.role, 30) || 'agent',
      slug: resolvidos.length === 1 ? resolvidos[0]! : null,
      demo: resolvidos.length > 0 && resolvidos.every(ehDemonstracao),
      marca: resolvidos.length > 0 && resolvidos.every((s) => s.startsWith('doutor-hernia')) ? 'hernia' : 'outra',
      cidade,
      numeros: resolvidos.length === 1 && primeira ? primeira.numeros : null,
      ia: selo('ia'),
      capi: selo('capi'),
      origem: selo('origem'),
    });
  }
  return saida.sort((x, y) => Number(x.demo) - Number(y.demo) || x.conta - y.conta);
}
