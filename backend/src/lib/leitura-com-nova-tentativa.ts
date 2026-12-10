/**
 * NOVA TENTATIVA E AVISO DE FALHA NA LEITURA DO CONTEXTO (chave `falha-nao-e-silencio`, 10/12/2026; causa K5 do plano do cérebro).
 *
 * O PROBLEMA: ao montar o prompt do Kommo, a leitura de memória do lead, da consulta, da etapa do cartão ou do paciente na franquia pode FALHAR (banco, Kommo ou franquia
 * piscando) e o bloco simplesmente some. Para o modelo «não consegui conferir» fica igual a «não existe»: ela nega consulta que existe, ou pergunta de novo o que já sabia.
 *
 * O QUE ESTE ARQUIVO FAZ, só com a chave LIGADA na unidade:
 *  1. a fonte que falhou é tentada DE NOVO uma vez (`ler`);
 *  2. se falhar de novo, a fonte entra na lista de `fontesComAviso()` e o compositor põe no prompt o aviso de `avisos-de-leitura.ts`;
 *  3. cada desfecho fica dito no `detalhe` da fonte no registro do contexto (`nova_tentativa_deu_certo`, `falhou_apos_nova_tentativa`, …).
 *
 * COM A CHAVE DESLIGADA (o padrão) `criarLeituraComNovaTentativa` devolve `null`, e os pontos de ligação (`lerComNovaTentativa`, `avaliarComNovaTentativa`,
 * `comDetalheDaNovaTentativa`) devolvem a MESMA promessa / a MESMA função / o MESMO objeto: nada é interposto no caminho do turno.
 *
 * O TEMPO (o turno da Sofia já leva vários segundos até a 1ª palavra; o que a chave acrescenta só existe quando uma fonte JÁ está falhando):
 *  - só tenta de novo quando a 1ª falha foi RÁPIDA (menos de `LIMITE_DA_PRIMEIRA_FALHA_MS` = 3 s: banco que piscou, conexão que caiu, 5xx). Falha LENTA é fonte pendurada
 *    (timeout de 15 s do Kommo, 30 s da franquia): tentar de novo dobraria uma espera que já foi longa, então vai direto ao aviso. Nesse caso a chave NÃO acrescenta tempo
 *    nenhum: a espera é a que a leitura de sempre já tinha;
 *  - espera `PAUSA_MS` = 150 ms antes (dá tempo de a conexão se refazer; sem pausa a 2ª tentativa bate no mesmo soluço);
 *  - a 2ª tentativa tem teto PRÓPRIO de `TETO_DA_NOVA_TENTATIVA_MS` = 2 s. ATRASO MÁXIMO que a chave acrescenta a UMA fonte: 150 ms + 2 s, **e só para falha RÁPIDA** (a leitura de
 *    sempre já esperava a 1ª). Memória, consulta e etapa são lidas em paralelo (o turno paga a pior delas); o paciente na franquia é lido DEPOIS delas (precisa da etapa), então
 *    com etapa E franquia falhando rápido o pior caso soma os dois (cerca de 4,3 s). No caso comum (soluço de banco) a 2ª leitura leva dezenas de ms;
 *  - a fonte que acabou de falhar (duas vezes, ou lenta) fica «aberta» por `JANELA_DA_FALHA_MS` = 10 s neste cartão: a volta seguinte do MESMO turno (o prompt é remontado a cada
 *    volta de ferramenta) e a mensagem seguinte não leem de novo nem repetem a espera; o aviso segue (Nygard: circuit breaker). O freio NÃO vale quando já há resposta em cache
 *    (`jaTemResposta`: a 2ª tentativa abandonada pelo teto pode terminar depois e encher o cache; aí o dado entra, em vez de o aviso ficar até 10 s com ele disponível);
 *  - a ETAPA tem ainda o cache de 90 s do serviço (`estadoEtapaDoLeadOuFalha`): falha guardada por quem for não é relida, só a nova tentativa desta própria leitura passa por cima;
 *  - a etapa do cartão não insiste enquanto a fila do Kommo está atrasada (429/403; a fila é UMA só para o processo inteiro, então um 429 de uma conta também desliga a nova tentativa nas outras unidades: é o lado seguro do erro): uma 2ª chamada só pioraria o freio (`podeTentarDeNovo`);
 *  - uma vez só: nunca um laço. Fonte que falhou duas vezes vira aviso, não terceira tentativa (Nygard: fail fast).
 *
 * NUNCA lança por conta própria: o que `ler` relança é o MESMO erro da leitura (ou `TempoEsgotado`), e quem chama já tem o `.catch` de sempre.
 * SEM texto de paciente: o log e o registro só levam o nome da fonte, o desfecho e milissegundos.
 */
import { estadoDaAutomacao } from './automacoes-estado.js';
import { FONTES_COM_AVISO, type FonteComAviso } from './avisos-de-leitura.js';
import { logger } from './logger.js';
import type { ColetorDoContexto, DadosDaFonte, DetalheDaFonte } from './registro-do-contexto.js';

export const ID_FALHA_NAO_E_SILENCIO = 'falha-nao-e-silencio';

/** Quanto esperar antes da 2ª tentativa. */
export const PAUSA_MS = 150;
/** O teto da 2ª tentativa (só dela). */
export const TETO_DA_NOVA_TENTATIVA_MS = 2000;
/** A 1ª falha que levou mais que isto não é soluço: não se tenta de novo. */
export const LIMITE_DA_PRIMEIRA_FALHA_MS = 3000;
/** Fonte que falhou de vez fica «aberta» por este tempo neste cartão: ninguém lê de novo nem tenta de novo até passar (as voltas de ferramenta do mesmo turno incluídas). */
export const JANELA_DA_FALHA_MS = 10_000;

/**
 * Quando cada fonte falhou de vez, por cartão (`unidade:cartão:fonte`). Estado em memória do processo: some no restart, e é só um freio (nunca é lido como dado).
 * Sem unidade ou cartão na chave não há freio (o teste sem identificação não divide estado).
 */
const FALHAS_RECENTES = new Map<string, number>();
const MAX_FALHAS_RECENTES = 2000;
const chaveDoFreio = (unidade: string, leadId: number, fonte: FonteLida): string => `${unidade}:${leadId}:${fonte}`;

/**
 * Solta o freio de 10 s de UMA fonte de UM cartão numa unidade. Quem muda o dado no meio do turno (a ferramenta que marca a consulta chama `esqueceConsulta`; os robôs que movem o cartão
 * — parados, perdido-reabre, fecha-quente-morno — chamam `invalidarEtapa`; o `mover_etapa` da Sofia NÃO chama, e o aviso da etapa pode durar até 90 s) chama isto, senão a volta seguinte do prompt não leria a fonte e continuaria com o aviso, escondendo o que a Sofia acabou de fazer.
 */
export function soltarFreioDaFonte(unitId: string, leadId: number, fonte: FonteLida): void {
  FALHAS_RECENTES.delete(chaveDoFreio(unitId, leadId, fonte));
}

/** Só para o teste: quantas fontes estão com o freio aberto agora. */
export function _tamanhoDoFreioParaTeste(): number {
  return FALHAS_RECENTES.size;
}
export const LIMITE_DO_FREIO = MAX_FALHAS_RECENTES;
/** Só para o teste: esquece as falhas recentes. */
export function _esquecerFalhasRecentesParaTeste(): void {
  FALHAS_RECENTES.clear();
}

/** As fontes do Kommo que esta chave cobre (os mesmos nomes do registro do contexto). */
export const FONTES_LIDAS = ['memoria_do_lead', 'consulta_do_lead', 'etapa_do_cartao', 'paciente_na_franquia'] as const;
export type FonteLida = (typeof FONTES_LIDAS)[number];

/** Que aviso cada fonte lida gera quando falha. */
const AVISO_DA_FONTE: Readonly<Record<FonteLida, FonteComAviso>> = {
  memoria_do_lead: 'memoria',
  consulta_do_lead: 'agenda',
  etapa_do_cartao: 'etapa',
  paciente_na_franquia: 'paciente_na_franquia',
};

/**
 * As fontes cujo registro é feito por `medirFonte` (a falha delas é anotada aqui, ANTES de `medir` ver a rejeição, para o `detalhe` entrar). A do paciente na franquia não:
 * o compositor a anota depois, juntando a busca por nome e a por telefone, e uma anotação nossa a tomaria (a 1ª vale).
 */
const ANOTA_NO_REGISTRO: ReadonlySet<FonteLida> = new Set<FonteLida>(['memoria_do_lead', 'consulta_do_lead', 'etapa_do_cartao']);

/** Os desfechos, que são também detalhes do registro do contexto (o teste confere que todos estão em `DETALHES`). */
export const DESFECHOS = ['nova_tentativa_deu_certo', 'falhou_apos_nova_tentativa', 'nova_tentativa_estourou_o_tempo', 'falhou_sem_nova_tentativa', 'falha_recente_nao_leu_de_novo', 'busca_pelo_telefone_falhou', 'busca_pelo_telefone_estourou_o_tempo'] as const satisfies readonly DetalheDaFonte[];
export type DesfechoDaLeitura = (typeof DESFECHOS)[number];

/** A leitura falhou sem lançar (o serviço engole o erro e devolve `null`): quem chama a transforma nisto para a nova tentativa enxergá-la. */
export class FalhaDeLeitura extends Error {
  constructor(readonly fonte: FonteLida) {
    super(`leitura falhou: ${fonte}`);
    this.name = 'FalhaDeLeitura';
  }
}

/**
 * A fonte NÃO foi lida de novo porque acabou de falhar (o freio de 10 s deste cartão, ou a falha que o cache da etapa já guardava): não há nova tentativa e não há WARN a mais,
 * porque nenhuma leitura aconteceu. O aviso ao modelo segue.
 */
export class FalhaRecente extends FalhaDeLeitura {
  constructor(fonte: FonteLida) {
    super(fonte);
    this.name = 'FalhaRecente';
  }
}

/** Erros que o leitor já registrou em WARN ao desistir da fonte (a mesma instância sobe para quem chamou): o `.catch` de quem chamou não repete a linha. */
const JA_AVISADOS = new WeakSet<object>();

/**
 * Quem tem um `.catch` que registra a falha em WARN pergunta antes: este erro é a falha que a chave já registrou? Vale para a `FalhaDeLeitura` (e a `FalhaRecente`, que é uma delas)
 * e para o erro da própria leitura que o leitor relançou depois de dar o WARN dele (com o desfecho e o erro). Repetir o WARN no `.catch` do compositor dobraria as linhas do
 * log de cada falha e de cada volta de ferramenta.
 */
export function eFalhaDeLeitura(err: unknown): boolean {
  return err instanceof FalhaDeLeitura || (typeof err === 'object' && err !== null && JA_AVISADOS.has(err));
}

/** A 2ª tentativa passou do teto dela. */
export class TempoEsgotado extends Error {
  constructor(ms: number) {
    super(`nova tentativa passou de ${ms} ms`);
    this.name = 'TempoEsgotado';
  }
}

export interface OpcoesDaLeitura {
  /**
   * Diz se vale insistir na fonte DEPOIS da 1ª falha. O Kommo, por exemplo, atrasa a fila inteira do processo (todas as contas) quando responde 429/403: uma 2ª chamada nesse momento só piora o freio
   * (e esperaria na fila além do teto), então a etapa do cartão pergunta à fila do Kommo antes de tentar de novo.
   */
  podeTentarDeNovo?: () => boolean;
  /**
   * Diz se a fonte já tem resposta fresca em cache. Com ela o freio de 10 s não vale: a leitura devolve o cache na hora, e o dado entra no prompt em vez do aviso (a 2ª tentativa
   * que o teto abandonou pode terminar e gravar o cache depois).
   */
  jaTemResposta?: () => boolean;
}

export interface OpcoesDaNovaTentativa {
  coletor?: ColetorDoContexto | null;
  /** só para o teste (e para ajustar sem mexer em constante) */
  pausaMs?: number;
  tetoMs?: number;
  limiteDaPrimeiraFalhaMs?: number;
  /** quem é a unidade/o cartão: o log usa o `slug`; o freio de 10 s usa o `unitId` (o mesmo id que `esqueceConsulta` e `invalidarEtapa` recebem), e na falta dele o `slug` */
  slug?: string;
  unitId?: string;
  leadId?: number;
}

/** Roda `fn` com teto: passou do teto, rejeita com `TempoEsgotado` (a leitura em si continua e é descartada; o erro dela, se vier, já tem dono). */
function comTeto<T>(fn: () => Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const relogio = setTimeout(() => reject(new TempoEsgotado(ms)), ms);
    let leitura: Promise<T>;
    try {
      leitura = fn();
    } catch (err) {
      clearTimeout(relogio);
      reject(err);
      return;
    }
    leitura.then(
      (v) => {
        clearTimeout(relogio);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(relogio);
        reject(e);
      },
    );
  });
}

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Desfechos em que nenhuma leitura rodou NESTA passada: não geram WARN (o da leitura que falhou de verdade já saiu). */
const NIVEL_SEM_LEITURA: ReadonlySet<DesfechoDaLeitura> = new Set<DesfechoDaLeitura>(['falha_recente_nao_leu_de_novo', 'busca_pelo_telefone_falhou', 'busca_pelo_telefone_estourou_o_tempo']);

export class LeituraComNovaTentativa {
  private readonly desfechos = new Map<FonteLida, DesfechoDaLeitura>();
  private readonly falhas = new Set<FonteLida>();
  private readonly pausaMs: number;
  private readonly tetoMs: number;
  private readonly limiteMs: number;

  constructor(private readonly opcoes: OpcoesDaNovaTentativa = {}) {
    this.pausaMs = opcoes.pausaMs ?? PAUSA_MS;
    this.tetoMs = opcoes.tetoMs ?? TETO_DA_NOVA_TENTATIVA_MS;
    this.limiteMs = opcoes.limiteDaPrimeiraFalhaMs ?? LIMITE_DA_PRIMEIRA_FALHA_MS;
  }

  /**
   * Lê uma fonte; se a 1ª tentativa falhar (lançar) e tiver sido rápida, tenta UMA vez mais. Sucesso (em qualquer das duas) devolve o valor; falha nas duas relança o
   * erro da última e deixa a fonte marcada para o aviso.
   */
  async ler<T>(nome: FonteLida, fn: () => Promise<T>, opcoes: OpcoesDaLeitura = {}): Promise<T> {
    const inicio = Date.now();
    const chave = this.chaveDaFalha(nome);
    const falhouHaPouco = chave ? FALHAS_RECENTES.get(chave) : undefined;
    if (falhouHaPouco !== undefined && inicio - falhouHaPouco >= 0 && inicio - falhouHaPouco < JANELA_DA_FALHA_MS && !this.temResposta(opcoes)) {
      // acabou de falhar neste cartão (e nada em cache): não lê de novo (nem espera de novo); o aviso segue valendo
      this.marcarFalha(nome, 'falha_recente_nao_leu_de_novo', 0);
      throw new FalhaRecente(nome);
    }
    try {
      const valor = await fn();
      if (chave) FALHAS_RECENTES.delete(chave);
      return valor;
    } catch (primeira) {
      const gastou = Date.now() - inicio;
      if (primeira instanceof FalhaRecente) {
        // a própria leitura diz que a falha já estava guardada (cache da etapa): nada foi lido, então não há o que tentar de novo
        this.marcarFalha(nome, 'falha_recente_nao_leu_de_novo', gastou);
        throw primeira;
      }
      if (gastou >= this.limiteMs || !this.valeTentarDeNovo(opcoes)) {
        this.marcarFalha(nome, 'falhou_sem_nova_tentativa', gastou, primeira);
        this.lembrarDaFalha(chave);
        throw primeira;
      }
      this.avisarNoLog(nome, 'a 1ª leitura falhou; tentando de novo uma vez', gastou, 'info'); // info: só o desfecho final vira WARN (que vai para o banco)
      await dormir(this.pausaMs);
      try {
        const valor = await comTeto(fn, this.tetoMs);
        this.desfechos.set(nome, 'nova_tentativa_deu_certo');
        if (chave) FALHAS_RECENTES.delete(chave);
        this.avisarNoLog(nome, 'a 2ª leitura funcionou', Date.now() - inicio, 'info');
        return valor;
      } catch (segunda) {
        this.marcarFalha(nome, segunda instanceof TempoEsgotado ? 'nova_tentativa_estourou_o_tempo' : 'falhou_apos_nova_tentativa', Date.now() - inicio, segunda);
        this.lembrarDaFalha(chave);
        throw segunda;
      }
    }
  }

  private chaveDaFalha(nome: FonteLida): string | null {
    const { slug, unitId, leadId } = this.opcoes;
    const dono = unitId ?? slug;
    return dono && leadId ? chaveDoFreio(dono, leadId, nome) : null;
  }

  private lembrarDaFalha(chave: string | null): void {
    if (!chave) return;
    if (FALHAS_RECENTES.size >= MAX_FALHAS_RECENTES) FALHAS_RECENTES.clear();
    FALHAS_RECENTES.set(chave, Date.now());
  }

  /** `jaTemResposta` que lança conta como «não tem»: na dúvida, o freio vale. */
  private temResposta(opcoes: OpcoesDaLeitura): boolean {
    try {
      return opcoes.jaTemResposta ? opcoes.jaTemResposta() : false;
    } catch {
      return false;
    }
  }

  /**
   * Anota que a fonte terminou o turno SEM leitura por um motivo que o chamador já conhece, e que NÃO pede nova tentativa (a busca pelo telefone: o teto dela já foi gasto).
   * Entra em `fontesComAviso()` e no `detalhe`. Não alimenta o freio de 10 s: o serviço já guarda a falha por conta própria.
   */
  registrarFalha(nome: FonteLida, desfecho: DesfechoDaLeitura): void {
    this.marcarFalha(nome, desfecho, 0);
  }

  /** `podeTentarDeNovo` que lança conta como «não pode»: na dúvida, não insiste na fonte. */
  private valeTentarDeNovo(opcoes: OpcoesDaLeitura): boolean {
    try {
      return opcoes.podeTentarDeNovo ? opcoes.podeTentarDeNovo() : true;
    } catch {
      return false;
    }
  }

  private marcarFalha(nome: FonteLida, desfecho: DesfechoDaLeitura, ms: number, err?: unknown): void {
    this.desfechos.set(nome, desfecho);
    this.falhas.add(nome);
    if (typeof err === 'object' && err !== null) JA_AVISADOS.add(err);
    // sem leitura nesta passada (falha recente; busca pelo telefone, que o serviço já avisou e guarda por 3 min) o log é só info: o WARN da leitura que de fato falhou já foi gravado, e o compositor passa por aqui a cada volta de ferramenta
    this.avisarNoLog(nome, `a fonte não pôde ser conferida (${desfecho}); o prompt leva o aviso`, ms, NIVEL_SEM_LEITURA.has(desfecho) ? 'info' : 'warn', err);
    if (ANOTA_NO_REGISTRO.has(nome)) this.opcoes.coletor?.fonte(nome, { situacao: 'falhou', ms, detalhe: desfecho });
  }

  private avisarNoLog(fonte: FonteLida, texto: string, ms: number, nivel: 'warn' | 'info' = 'warn', err?: unknown): void {
    try {
      logger[nivel]({ fonte, ms, unit: this.opcoes.slug, leadId: this.opcoes.leadId, ...(err === undefined ? {} : { err }) }, `${ID_FALHA_NAO_E_SILENCIO}: ${texto}`);
    } catch {
      /* log nunca derruba o turno */
    }
  }

  /** A fonte terminou o turno SEM leitura (as duas tentativas falharam, ou a 1ª foi lenta demais)? */
  falhou(nome: FonteLida): boolean {
    return this.falhas.has(nome);
  }

  /** O que aconteceu com a fonte, se houve falha na 1ª tentativa; `null` = leu de primeira. É o `detalhe` do registro. */
  detalhe(nome: FonteLida): DesfechoDaLeitura | null {
    return this.desfechos.get(nome) ?? null;
  }

  /** As fontes que levam aviso no prompt, na forma que `textoDoAvisoDeLeitura` entende (sem repetir, na ordem do catálogo). */
  fontesComAviso(): FonteComAviso[] {
    const que = new Set([...this.falhas].map((f) => AVISO_DA_FONTE[f]));
    return FONTES_COM_AVISO.filter((f) => que.has(f));
  }
}

/** A chave está LIGADA nesta unidade? (sem «só no papel»: ligada, tenta de novo e avisa) */
export function falhaNaoESilencioLigada(slug: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return estadoDaAutomacao(slug, ID_FALHA_NAO_E_SILENCIO, env.FALHA_NAO_E_SILENCIO_SLUGS) === 'ligado';
}

/** O leitor deste turno, ou `null` com a chave desligada (e então NADA no turno muda). Sem cartão (`leadId` ausente) também é `null`: não há o que ler. */
export function criarLeituraComNovaTentativa(slug: string, leadId: number | undefined, coletor: ColetorDoContexto | null | undefined, opcoes: OpcoesDaNovaTentativa = {}): LeituraComNovaTentativa | null {
  try {
    if (!leadId || !falhaNaoESilencioLigada(slug)) return null;
    return new LeituraComNovaTentativa({ ...opcoes, coletor, slug, leadId });
  } catch {
    return null;
  }
}

// ── os pontos de ligação: sem o leitor (chave desligada), devolvem o que já havia ───────────────

/** Sem leitor devolve `fn()`: a MESMA promessa de sempre, sem nada interposto. */
export function lerComNovaTentativa<T>(nt: LeituraComNovaTentativa | null, nome: FonteLida, fn: () => Promise<T>, opcoes?: OpcoesDaLeitura): Promise<T> {
  return nt ? nt.ler(nome, fn, opcoes) : fn();
}

/** Sem leitor devolve a MESMA função `avaliar`; com ele, junta o `detalhe` da nova tentativa à avaliação (sem tomar o lugar do que já diz de onde veio o dado). */
export function avaliarComNovaTentativa<T>(nt: LeituraComNovaTentativa | null, nome: FonteLida, avaliar: (valor: T) => Omit<DadosDaFonte, 'ms'>): (valor: T) => Omit<DadosDaFonte, 'ms'> {
  if (!nt) return avaliar;
  return (valor: T) => {
    const dados = avaliar(valor);
    return juntarDetalhe(dados, nt.detalhe(nome));
  };
}

/** Sem leitor devolve o MESMO objeto; com ele, o `detalhe` da nova tentativa entra nos dados da fonte (mesma regra de `avaliarComNovaTentativa`). */
export function comDetalheDaNovaTentativa(nt: LeituraComNovaTentativa | null, nome: FonteLida, dados: DadosDaFonte): DadosDaFonte {
  return juntarDetalhe(dados, nt?.detalhe(nome) ?? null);
}

/** O desfecho da nova tentativa só toma o lugar do `detalhe` quando a fonte falhou, ou quando ela não tinha nenhum: `herdada_de_unidade_irma`, `pelo_telefone` e `nada_a_dizer` dizem de onde veio (ou por que não rendeu) o dado e valem mais. */
function juntarDetalhe<D extends Omit<DadosDaFonte, 'ms'>>(dados: D, desfecho: DesfechoDaLeitura | null): D {
  if (!desfecho) return dados;
  if (dados.detalhe && dados.situacao !== 'falhou') return dados;
  return { ...dados, detalhe: desfecho };
}
