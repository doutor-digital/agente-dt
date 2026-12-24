/**
 * Onde se pergunta "esta automação está ligada nesta unidade?".
 *
 * A resposta vem do banco (`unit_automacoes`, escrito pela tela do console) e, quando não há linha
 * lá, da variável de ambiente de sempre. Essa ordem é o que torna a migração segura: a tabela nasce
 * vazia, então no primeiro deploy TODA unidade continua exatamente como estava no `.env`.
 *
 * POR QUE UM CACHE EM MEMÓRIA, E NÃO UMA CONSULTA POR PERGUNTA. As ~24 portas (`paradosLiberado`,
 * `moveLiberado`, `sofiaCaladaLiberada`…) são funções SÍNCRONAS chamadas no meio do turno da IA e
 * dentro de laços de worker — algumas por cartão. Torná-las `async` para consultar o banco seria
 * refatorar dezenas de pontos de chamada e pagar uma ida ao banco em cada um. Em vez disso um mapa
 * é carregado no boot e revalidado de tempos em tempos, e quem escreve pela tela invalida na hora.
 * Então a mudança vale em segundos, sem redeploy, que é o pedido do João (28/09/2026).
 *
 * O preço disso é honesto: uma réplica pode levar até `VALIDADE_MS` para enxergar o que a outra
 * gravou. Para ligar e desligar automação isso é irrelevante; para qualquer coisa que precise de
 * leitura imediata entre processos, este não é o lugar.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { AUTOMACOES, automacaoPorId, type Automacao } from './automacoes.js';
import { contaDaUnidade } from './chatwoot-unidades.js';

export type Estado = 'ligado' | 'seco' | 'desligado';

/**
 * Os que nascem DESLIGADOS em toda unidade, até na de conta própria (lista explícita de ids, nunca por prefixo): os avisos pelo conteúdo da mensagem e a retomada da Sofia
 * (`chatwoot-sofia-retomada`, que manda mensagem a paciente sozinha: o seco dela só existe depois de a Doutor Digital pedir), a escolha do modelo com a janela fechada (`chatwoot-sofia-modelo`, mensagem NOVA paga) e os avisos de demora à equipe numa caixa com lista (`chatwoot-demora-equipe`: só a Doutor Digital coloca a caixa no seco e depois no ligado) e os dois avisos da passagem à equipe (`chatwoot-passagem-aviso-paciente`, `chatwoot-passagem-aviso-grupo`).
 */
const NASCEM_DESLIGADOS_EM_TODA_UNIDADE: ReadonlySet<string> = new Set(['chatwoot-aviso-desmarcar', 'chatwoot-aviso-comprovante', 'chatwoot-aviso-exame', 'chatwoot-aviso-perdido-voltou', 'chatwoot-sofia-retomada', 'chatwoot-sofia-modelo', 'chatwoot-demora-equipe', 'chatwoot-passagem-aviso-paciente', 'chatwoot-passagem-aviso-grupo', 'chatwoot-ja-respondido', 'chatwoot-trava-etapa', 'chatwoot-lista-faltam-dados', 'chatwoot-cartao-unico', 'chatwoot-regua-por-pessoa', 'chatwoot-alarme-numero']);

const ESTADOS: readonly Estado[] = ['ligado', 'seco', 'desligado'];

export function ehEstado(v: unknown): v is Estado {
  return typeof v === 'string' && (ESTADOS as readonly string[]).includes(v);
}

/** De quanto em quanto tempo o mapa é relido. Curto porque ligar/desligar é operação de gente esperando. */
const VALIDADE_MS = 30_000;

/** `slug\u0000idDaAutomacao` -> estado gravado na tela. */
let mapa = new Map<string, Estado>();
let carregadoEm = 0;
/** O banco já respondeu ao menos uma vez neste processo? Sem isso, "sem linha no mapa" não quer dizer "a tela nunca falou": pode ser o banco fora. */
let leuOBanco = false;
let carregando: Promise<void> | null = null;

const chaveDoMapa = (slug: string, id: string) => `${slug}\u0000${id}`;

/**
 * Relê a tabela. Nunca lança: banco fora do ar não pode desligar automação — nesse caso o mapa
 * velho continua valendo, e quando ele expira sobra a variável de ambiente, que é o estado seguro.
 */
export async function recarregarAutomacoes(): Promise<void> {
  if (carregando) return carregando;
  carregando = (async () => {
    try {
      const linhas = await prisma.unitAutomacao.findMany({
        select: { automacao: true, estado: true, unit: { select: { slug: true } } },
      });
      const novo = new Map<string, Estado>();
      for (const l of linhas) {
        if (!ehEstado(l.estado)) continue; // lixo no banco não derruba o resto
        novo.set(chaveDoMapa(l.unit.slug, l.automacao), l.estado);
      }
      mapa = novo;
      carregadoEm = Date.now();
      leuOBanco = true;
    } catch (err) {
      logger.warn({ err: String(err) }, 'automações: falhei ao reler o banco — segue valendo o que já estava carregado');
    } finally {
      carregando = null;
    }
  })();
  return carregando;
}

/** O banco já respondeu ao menos uma vez neste processo? (para os portões de segurança saberem se «sem linha» quer dizer «ninguém ligou» ou «ainda não li») */
export function bancoJaRespondeu(): boolean {
  return leuOBanco;
}

/** Alguma unidade tem esta automação gravada na tela em «seco» ou «ligado»? (síncrono, sobre o mapa carregado) */
export function algumaUnidadeForaDeDesligado(id: string): boolean {
  for (const [chave, estado] of mapa) if (estado !== 'desligado' && chave.endsWith(`\u0000${id}`)) return true;
  return false;
}

/** Espera a primeira leitura do banco (uma tentativa; nunca lança). Depois dela, `bancoJaRespondeu()` só é falso se o banco estiver fora do ar. */
export async function garantirLeituraDoBanco(): Promise<void> {
  if (!leuOBanco) await recarregarAutomacoes();
}

/** Faz a próxima leitura ir ao banco. Chamado logo depois de gravar pela tela. */
export function invalidarAutomacoes(): void {
  carregadoEm = 0;
}

/** Dispara a releitura quando vencida, sem bloquear quem perguntou (a resposta desta vez usa o mapa atual). */
function revalidarSeVencido(): void {
  if (Date.now() - carregadoEm < VALIDADE_MS) return;
  void recarregarAutomacoes();
}

/**
 * O que a TELA gravou para esta unidade, ou `null` se ela nunca falou nada — e aí quem decide é a
 * variável de ambiente. As portas que têm modo seco próprio (o worker de parados lê três variáveis
 * diferentes) precisam enxergar essa diferença, por isso este `null` não vira `'desligado'`.
 */
export function estadoGravado(slug: string, id: string): Estado | null {
  revalidarSeVencido();
  const gravado = mapa.get(chaveDoMapa(slug, id));
  if (!gravado) return null;
  // "seco" numa automação que não tem modo seco viraria "ligado" sem querer se alguém renomeasse um
  // id no catálogo. Tratar como desligado é o lado seguro do erro.
  if (gravado === 'seco' && !automacaoPorId(id)?.temSeco) return 'desligado';
  return gravado;
}

/**
 * Estado de um portão de SEGURANÇA (calar quem não pode receber a IA), que falha FECHADO quando o banco nunca respondeu: sem a linha
 * da tela o estado cairia na variável de ambiente, e variável vazia = desligado = a IA responde todo mundo. `protegida` diz que a unidade
 * PRECISA do portão (ex.: tem regra de cliente no servidor, ou está em piloto por número): nesse caso, com o banco ainda mudo, vale `ligado`.
 * Depois que o banco respondeu uma vez, vale o que ele disse (o mapa velho segue valendo se uma releitura falhar) e, sem linha, o `.env`.
 */
export function estadoDoPortaoDeSeguranca(slug: string, id: string, raw: string | undefined, protegida: boolean): Estado {
  const gravado = estadoGravado(slug, id);
  if (gravado) return gravado;
  if (protegida && !leuOBanco) return 'ligado';
  return estadoDoAmbiente(slug, raw, id);
}

/**
 * O estado de uma automação numa unidade. `raw` é a variável de ambiente que a porta já recebia —
 * continua sendo o padrão quando a tela nunca falou nada sobre essa unidade.
 */
export function estadoDaAutomacao(slug: string, id: string, raw: string | undefined): Estado {
  return estadoGravado(slug, id) ?? estadoDoAmbiente(slug, raw, id);
}

/**
 * O estado quando a tela nunca falou nada: na lista do `.env` = ligado; fora dela, o padrão do catálogo (clínica de conta própria: seco nas do CRM) —
 * desligado, ou "só no papel" para quem nasce em seco (`quandoVazio: 'seco'`).
 */
export function estadoDoAmbiente(slug: string, raw: string | undefined, id?: string): Estado {
  if (naListaDoAmbiente(slug, raw, id)) return 'ligado';
  const a = id ? automacaoPorId(id) : undefined;
  if (a?.quandoVazio === 'seco' && a.temSeco) return 'seco';
  // CLÍNICA NOVA (conta própria no Chatwoot): as automações do CRM que têm modo seco nascem em SECO, sem ninguém ter gravado nada — decidem e
  // anotam, não escrevem em ninguém. Unidade sem conta própria (Parauapebas) segue exatamente como antes: desligado.
  // (os quatro avisos pelo conteúdo — `chatwoot-aviso-*` — e a retomada da Sofia são a exceção: nascem DESLIGADOS em toda unidade, de conta própria ou não; quem tem `quandoVazio: 'seco'` já saiu acima)
  if (id && a?.temSeco && id.startsWith('chatwoot-') && !NASCEM_DESLIGADOS_EM_TODA_UNIDADE.has(id) && typeof contaDaUnidade(slug) === 'number') return 'seco';
  return 'desligado';
}

/**
 * O estado pelo `.env` de uma automação com DUAS listas (o calendário): na primeira e fora da segunda = "só no papel"; nas duas = ligado.
 * É a ÚNICA definição: a tela (`panoramaDaUnidade`) e o worker (`modoDoCalendario`) usam esta, para nunca mostrarem uma coisa e fazerem outra.
 */
export function estadoDoAmbienteComAplicar(slug: string, rawLista: string | undefined, rawAplicar: string | undefined): Estado {
  if (!naListaDoAmbiente(slug, rawLista)) return 'desligado';
  return naListaDoAmbiente(slug, rawAplicar) ? 'ligado' : 'seco';
}

/** Atalho para as portas que só querem saber se roda. */
export function automacaoLigada(slug: string, id: string, raw: string | undefined): boolean {
  return estadoDaAutomacao(slug, id, raw) === 'ligado';
}

/**
 * A leitura do csv de sempre: `serra,imperatriz` ou `*`, com aspas sobrando toleradas porque é
 * comum o valor chegar do `.env` entre aspas. Vazio = ninguém, EXCETO nas automações que o catálogo
 * marca como `quandoVazio: 'todas'` — que nasceram ligadas pra rede inteira, e é justamente esse
 * tipo de coisa que ninguém lembra sem a tela.
 */
export function naListaDoAmbiente(slug: string, raw: string | undefined, id?: string): boolean {
  const bruto = (raw ?? '').replace(/^['"]|['"]$/g, '').trim();
  if (!bruto) return id ? automacaoPorId(id)?.quandoVazio === 'todas' : false;
  const lista = bruto
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return lista.includes('*') || lista.includes(slug);
}

/** O que a tela mostra: cada automação, o que ela faz, e o estado de cada unidade. */
export interface LinhaDaTela extends Automacao {
  estado: Estado;
  /** `true` quando ninguém mexeu na tela e o valor ainda vem do `.env` — é o "como sempre foi". */
  vemDoAmbiente: boolean;
  /** O csv cru da variável, pra conferir contra a VPS sem abrir o Docker. */
  ambiente: string;
  /** A unidade está FORA desta automação por regra do código (`foraDasUnidades`, ou `soNasUnidades` sem a unidade): estado «desligado», sem como ligar. */
  fora: boolean;
}

export function panoramaDaUnidade(slug: string, ambiente: NodeJS.ProcessEnv = process.env): LinhaDaTela[] {
  return AUTOMACOES.map((a) => {
    const raw = ambiente[a.chave];
    const gravado = estadoGravado(slug, a.id);
    // o calendário tem DUAS listas no .env: na primeira e fora de _APLICAR é "só no papel", não "ligado"
    const doAmbiente = a.chaveAplicar ? estadoDoAmbienteComAplicar(slug, raw, ambiente[a.chaveAplicar]) : estadoDoAmbiente(slug, raw, a.id);
    const fora = a.foraDasUnidades?.includes(slug) === true || (a.soNasUnidades !== undefined && !a.soNasUnidades.includes(slug));
    return {
      ...a,
      estado: fora ? 'desligado' : (gravado ?? doAmbiente),
      vemDoAmbiente: gravado === null,
      ambiente: (raw ?? '').trim(),
      fora,
    };
  });
}

/**
 * Grava o que a tela escolheu para uma automação numa unidade (e quem escolheu) e já vale na próxima pergunta. É o MESMO caminho para o
 * console (super admin) e para a tela «Robôs» do Chatwoot (administrador do Chatwoot): um só registro de «quem mudou e quando».
 */
export async function gravarEstadoDaAutomacao(unit: { id: string }, automacao: string, estado: Estado, por: string | null): Promise<void> {
  await prisma.unitAutomacao.upsert({
    where: { unitId_automacao: { unitId: unit.id, automacao } },
    create: { unitId: unit.id, automacao, estado, atualizadoPor: por },
    update: { estado, atualizadoPor: por },
  });
  // Vale já na próxima pergunta, sem esperar os 30 s do cache — é o que faz a tela parecer instantânea.
  invalidarAutomacoes();
  await recarregarAutomacoes();
}

/** Carrega uma vez no boot, pra primeira pergunta já ver o banco em vez de cair no `.env`. */
export async function iniciarAutomacoes(): Promise<void> {
  await recarregarAutomacoes();
  logger.info({ automacoes: AUTOMACOES.length, linhas: mapa.size }, 'automações: catálogo e estado carregados');
}

/** Só para teste: injeta um mapa sem passar pelo banco. */
export function _semearParaTeste(linhas: Array<{ slug: string; automacao: string; estado: Estado }>): void {
  mapa = new Map(linhas.map((l) => [chaveDoMapa(l.slug, l.automacao), l.estado]));
  carregadoEm = Date.now();
  leuOBanco = true;
}

/** Só para teste: volta a "o banco nunca respondeu" (processo recém-subido com o banco fora). */
export function _esquecerOBancoParaTeste(): void {
  mapa = new Map();
  carregadoEm = 0;
  leuOBanco = false;
}
