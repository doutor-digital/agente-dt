/**
 * REGISTRO DA MONTAGEM DE CONTEXTO (Context Engine, 1ª entrega, 10/12/2026).
 *
 * Para cada resposta da Sofia, nos dois caminhos (Kommo: webhook → grafo; CRM Atende: Chatwoot → `rodarTesteDaSofia`), grava no banco UMA linha
 * (`contexto_registros`) dizendo o que ENTROU no contexto enviado ao modelo e o que ficou de fora. Hoje não dá para provar, num atendimento, o que o
 * modelo recebeu: o histórico é podado sem deixar rastro, e quando uma leitura falha o bloco some do prompt em silêncio, igual a «nada a dizer».
 *
 * O QUE ESTE ARQUIVO GARANTE
 *  - Chave `registro-do-contexto` desligada (o padrão) = nenhum coletor existe, nenhuma linha é gravada e o código do turno executa o mesmo caminho de antes
 *    (os pontos de ligação são `coletor?.…` e `medirFonte(undefined, …)`, que devolve a MESMA promessa).
 *  - O coletor NUNCA lança e NUNCA espera o banco: `gravar()` engole a falha (WARN) e quem chama não aguarda (`void coletor.gravar()`).
 *  - SEM texto de paciente, nome ou telefone: as entradas são números, enumerações fechadas e ids. Texto livre não tem por onde entrar (o tipo não deixa e,
 *    em tempo de execução, `detalhe` e o nome do erro passam por lista/forma fixa).
 *
 * GRÃO: uma linha por TURNO (não por chamada ao modelo). O contexto é montado uma vez e recarregado a cada volta de ferramenta, com os mesmos dados; as
 * chamadas ao modelo do turno (1 + voltas) já são uma linha cada em `llm_calls` com custo e tokens reais. A linha do turno guarda `passadas` (quantas vezes o
 * agente montou o contexto) e o que ENTROU NA 1ª PASSADA, que é o que o modelo recebeu para decidir. Ligação: Kommo por `trace_id`; Atende por
 * `llm_calls.contexto_registro_id` (o Atende não tem trace de banco: ver o relatório da entrega).
 */
import { randomUUID } from 'node:crypto';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { automacaoNaCaixa } from './chatwoot-unidades.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

export const ID_REGISTRO_DO_CONTEXTO = 'registro-do-contexto';

export const SITUACOES = ['usada', 'vazia', 'falhou', 'desligada', 'cortada', 'inexistente_no_canal'] as const;
export type SituacaoDaFonte = (typeof SITUACOES)[number];

/** Os nomes das fontes. Lista FECHADA: o nome nunca vem de dado de paciente. */
export const FONTES = [
  // Kommo
  'historico_do_checkpoint',
  'conversa_oficial',
  'memoria_do_lead',
  'consulta_do_lead',
  'etapa_do_cartao',
  'paciente_na_franquia',
  'conversa_com_outra_sofia',
  // nos dois
  'base_de_conhecimento',
  'licoes',
  'modelos_de_mensagem',
  // Atende
  'chatwoot_mensagens_lidas',
  'chatwoot_falas',
  'contexto_do_paciente',
] as const;
export type NomeDaFonte = (typeof FONTES)[number];

/** Por quê, em código curto (nunca texto livre). Lista FECHADA: o que não está aqui é descartado. */
export const DETALHES = [
  'herdada_de_unidade_irma',
  'poda_do_historico',
  'teto_de_falas',
  'pagina_cheia',
  'so_no_papel',
  'pelo_telefone',
  'tempo_esgotado',
  'nao_consultada',
  'sem_chave_de_embedding',
  'unidade_sem_franquia',
  'resposta_vazia',
] as const;
export type DetalheDaFonte = (typeof DETALHES)[number];

export interface FonteDoContexto {
  fonte: NomeDaFonte;
  situacao: SituacaoDaFonte;
  /** quanto entrou (itens, mensagens, falas…); null = não se aplica */
  quantidade: number | null;
  /** quanto havia para entrar, quando se sabe */
  total_disponivel: number | null;
  /** há quantos segundos o dado foi gravado, quando se sabe */
  idade_do_dado_s: number | null;
  /** quanto a leitura demorou */
  ms: number | null;
  detalhe: DetalheDaFonte | null;
}

export interface ErroDeLeitura {
  fonte: NomeDaFonte;
  /** o NOME do erro (`TypeError`, `P2024`…), nunca a mensagem: mensagem de erro carrega valor de dado */
  tipo: string;
}

export interface EntradaDoColetor {
  unitId: string;
  slug: string;
  canal: 'kommo' | 'chatwoot';
  /** Kommo: o thread_id do checkpoint */
  threadId?: string | null;
  /** Kommo: o trace do turno (as `llm_calls` do turno o carregam) */
  traceId?: string | null;
  /** Atende: a conta (null = a do ambiente), a caixa e a conversa */
  chatwoot?: { conta: number | null; caixa: number; conversa: number };
}

/** O que `fonte()` aceita: tudo número, enumeração ou nulo. */
export interface DadosDaFonte {
  situacao: SituacaoDaFonte;
  quantidade?: number | null;
  total?: number | null;
  idadeS?: number | null;
  ms?: number | null;
  detalhe?: DetalheDaFonte | null;
}

/** Só o que o coletor usa do banco (o teste troca por um falso). */
export interface BancoDoRegistro {
  contextoRegistro: { create(args: { data: Record<string, unknown> }): Promise<unknown> };
}

// ── o estado da chave ────────────────────────────────────────────────────────────────────────────

/**
 * A chave está LIGADA aqui? Por unidade; no Atende, a caixa também precisa rodar a automação (caixa com lista de automações que não lista esta = não grava).
 * Não tem «só no papel» (`temSeco: false`): «seco» gravado na tela vale «desligado».
 */
export function registroDoContextoLigado(slug: string, caixa: number | null): boolean {
  if (caixa !== null && !automacaoNaCaixa(caixa, ID_REGISTRO_DO_CONTEXTO)) return false;
  return estadoDaAutomacao(slug, ID_REGISTRO_DO_CONTEXTO, process.env.REGISTRO_DO_CONTEXTO_SLUGS) === 'ligado';
}

/** O coletor do Kommo, ou `null` com a chave desligada (e então NADA no turno muda). */
export function criarColetorDoKommo(unit: { id: string; slug: string }, threadId: string, traceId: string | null): ColetorDoContexto | null {
  try {
    if (!registroDoContextoLigado(unit.slug, null)) return null;
    return new ColetorDoContexto({ unitId: unit.id, slug: unit.slug, canal: 'kommo', threadId, traceId });
  } catch {
    return null;
  }
}

// ── o coletor ────────────────────────────────────────────────────────────────────────────────────

const inteiro = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : null);
const nomeDoErro = (err: unknown): string => {
  const bruto = (err as { code?: unknown } | null)?.code ?? (err as { name?: unknown } | null)?.name;
  return typeof bruto === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(bruto) ? bruto : 'Erro';
};
const DETALHES_VALIDOS: ReadonlySet<string> = new Set(DETALHES);

/** As fontes que o prompt do Atende NUNCA tem: o prompt é montado sem cartão (sem lead). */
const SEM_LEAD_NO_ATENDE: readonly NomeDaFonte[] = ['memoria_do_lead', 'consulta_do_lead', 'etapa_do_cartao', 'paciente_na_franquia', 'conversa_com_outra_sofia', 'conversa_oficial', 'historico_do_checkpoint'];

export class ColetorDoContexto {
  /** o id do turno: é o id da linha E o que as `llm_calls` do Atende carregam em `contexto_registro_id` */
  readonly id = randomUUID();
  private readonly fontes = new Map<NomeDaFonte, FonteDoContexto>();
  private readonly erros: ErroDeLeitura[] = [];
  private passadas = 0;
  private historicoVisto = false;
  private tamanhosVistos = false;
  private montagemMs: number | null = null;
  private primeiroTurno: boolean | null = null;
  private caracteresPrefixo: number | null = null;
  private caracteresDinamico: number | null = null;
  private caracteresTotal: number | null = null;
  private gravado = false;

  constructor(
    readonly entrada: EntradaDoColetor,
    private readonly deps: { banco?: BancoDoRegistro } = {},
  ) {
    if (entrada.canal === 'chatwoot') for (const f of SEM_LEAD_NO_ATENDE) this.fonte(f, { situacao: 'inexistente_no_canal' });
  }

  /** Anota uma fonte. A PRIMEIRA anotação vale (o contexto é remontado a cada volta de ferramenta: o que o modelo recebeu para decidir é o da 1ª passada). Nunca lança. */
  fonte(nome: NomeDaFonte, d: DadosDaFonte): void {
    try {
      if (this.fontes.has(nome)) return;
      this.fontes.set(nome, {
        fonte: nome,
        situacao: SITUACOES.includes(d.situacao) ? d.situacao : 'vazia',
        quantidade: inteiro(d.quantidade),
        total_disponivel: inteiro(d.total),
        idade_do_dado_s: inteiro(d.idadeS),
        ms: inteiro(d.ms),
        detalhe: d.detalhe && DETALHES_VALIDOS.has(d.detalhe) ? d.detalhe : null,
      });
    } catch {
      /* anotar nunca derruba o turno */
    }
  }

  /** Anota que a leitura de uma fonte lançou (só o nome do erro). */
  erroDeLeitura(nome: NomeDaFonte, err: unknown): void {
    try {
      if (this.erros.length < 30 && !this.erros.some((e) => e.fonte === nome)) this.erros.push({ fonte: nome, tipo: nomeDoErro(err) });
    } catch {
      /* idem */
    }
  }

  /**
   * Segue a promessa de uma leitura SEM mudar o que ela devolve nem o que ela lança: no sucesso `avaliar` diz a situação; na falha anota `falhou` e relança
   * o MESMO erro (o `.catch` que já existia no chamador continua sendo quem decide o que fazer).
   */
  medir<T>(nome: NomeDaFonte, promessa: Promise<T>, avaliar: (valor: T) => Omit<DadosDaFonte, 'ms'>): Promise<T> {
    const t0 = Date.now();
    return promessa.then(
      (valor) => {
        try {
          this.fonte(nome, { ...avaliar(valor), ms: Date.now() - t0 });
        } catch {
          /* avaliar com defeito não derruba a leitura */
        }
        return valor;
      },
      (err: unknown) => {
        this.fonte(nome, { situacao: 'falhou', ms: Date.now() - t0 });
        this.erroDeLeitura(nome, err);
        throw err;
      },
    );
  }

  /**
   * O histórico do checkpoint (Kommo): `total` = mensagens que o checkpoint tinha, `enviadas` = o que foi ao modelo depois do saneamento e da poda.
   * Chamado a cada volta do agente: conta a passada e guarda só a 1ª.
   */
  historico(total: number, enviadas: number, opcoes: { primeiroTurno?: boolean } = {}): void {
    try {
      this.passadas++;
      if (this.historicoVisto) return;
      this.historicoVisto = true;
      if (typeof opcoes.primeiroTurno === 'boolean') this.primeiroTurno = opcoes.primeiroTurno;
      const cortadas = total > enviadas;
      this.fonte('historico_do_checkpoint', { situacao: cortadas ? 'cortada' : total === 0 ? 'vazia' : 'usada', quantidade: enviadas, total, detalhe: cortadas ? 'poda_do_historico' : null });
    } catch {
      /* idem */
    }
  }

  /**
   * O tamanho do prompt deste turno (1ª passada): a parte fixa (cacheável) e a que muda; quem monta uma string só (provedores sem cache em duas partes) passa só o
   * `total`. Sem o total, ele é a soma das duas partes.
   */
  tamanhos(prefixo: number | null, dinamico: number | null, total?: number | null): void {
    if (this.tamanhosVistos) return;
    this.tamanhosVistos = true;
    this.caracteresPrefixo = inteiro(prefixo);
    this.caracteresDinamico = inteiro(dinamico);
    this.caracteresTotal = inteiro(total ?? (this.caracteresPrefixo !== null && this.caracteresDinamico !== null ? this.caracteresPrefixo + this.caracteresDinamico : null));
  }

  /** Quanto durou a montagem do contexto (1ª passada). */
  montagem(ms: number): void {
    if (this.montagemMs === null) this.montagemMs = inteiro(ms);
  }

  /** É o primeiro turno da conversa? (no Kommo vem junto de `historico`; no Atende, de quem monta o prompt) */
  oPrimeiroTurno(b: boolean): void {
    if (this.primeiroTurno === null) this.primeiroTurno = b;
  }

  /** O registro como vai ao banco (e como o teste estrutural o confere). */
  paraGravar(): Record<string, unknown> {
    const fontes = [...this.fontes.values()];
    const e = this.entrada;
    return {
      id: this.id,
      unitId: e.unitId,
      canal: e.canal,
      threadId: e.threadId ?? null,
      contaChatwoot: e.chatwoot?.conta ?? null,
      caixaChatwoot: e.chatwoot?.caixa ?? null,
      conversaChatwoot: e.chatwoot?.conversa ?? null,
      traceId: e.traceId ?? null,
      montagemMs: this.montagemMs,
      passadas: Math.max(1, this.passadas),
      primeiroTurno: this.primeiroTurno,
      caracteresPrefixo: this.caracteresPrefixo,
      caracteresDinamico: this.caracteresDinamico,
      caracteresTotal: this.caracteresTotal,
      fontes,
      faltas: fontes.filter((f) => f.situacao === 'falhou' || f.situacao === 'cortada').map((f) => f.fonte),
      errosDeLeitura: this.erros,
    };
  }

  /**
   * Grava a linha, UMA vez. NUNCA lança: falha do banco vira WARN. Quem chama NÃO deve esperar (`void coletor.gravar()`): o turno não paga latência pelo
   * registro, e banco lento ou fora do ar não segura a resposta ao paciente. O preço: se o processo cair nesse instante, a linha daquele turno se perde.
   */
  async gravar(): Promise<void> {
    if (this.gravado) return;
    this.gravado = true;
    try {
      const banco = this.deps.banco ?? (prisma as unknown as BancoDoRegistro);
      await banco.contextoRegistro.create({ data: this.paraGravar() });
    } catch (err) {
      logger.warn({ err: nomeDoErro(err), unit: this.entrada.slug, canal: this.entrada.canal }, `${ID_REGISTRO_DO_CONTEXTO}: não consegui gravar o registro do turno (o turno seguiu)`);
    }
  }
}

/** Sem coletor (chave desligada) devolve a MESMA promessa: nada é interposto no caminho do turno. */
export function medirFonte<T>(coletor: ColetorDoContexto | null | undefined, nome: NomeDaFonte, promessa: Promise<T>, avaliar: (valor: T) => Omit<DadosDaFonte, 'ms'>): Promise<T> {
  return coletor ? coletor.medir(nome, promessa, avaliar) : promessa;
}

// ── avaliações prontas (só contagens) ───────────────────────────────────────────────────────────

/** Lista que pode vir vazia: `usada` com itens, `vazia` sem. */
export const avaliarLista = <T>(l: readonly T[] | null | undefined): Omit<DadosDaFonte, 'ms'> => ({ situacao: l && l.length > 0 ? 'usada' : 'vazia', quantidade: l?.length ?? 0 });

/** Valor único que pode ser nulo. */
export const avaliarPresenca = (v: unknown): Omit<DadosDaFonte, 'ms'> => ({ situacao: v ? 'usada' : 'vazia', quantidade: v ? 1 : 0 });

/**
 * As mensagens que o Atende leu do Chatwoot e as falas que foram ao modelo. O Chatwoot devolve UMA página (`pagina` mensagens) sem paginação: página cheia = pode haver mais
 * antes, que a Sofia não vê (`cortada`). `juntas` = falas depois de juntar o mesmo lado; acima do `teto` o excesso é cortado.
 */
export function registrarLeituraDoChatwoot(
  coletor: ColetorDoContexto | null | undefined,
  d: { lidas: number; juntas: number; enviadas: number; teto: number; pagina: number; ms: number },
): void {
  if (!coletor) return;
  const paginaCheia = d.lidas >= d.pagina;
  coletor.fonte('chatwoot_mensagens_lidas', { situacao: d.lidas === 0 ? 'vazia' : paginaCheia ? 'cortada' : 'usada', quantidade: d.lidas, ms: d.ms, detalhe: paginaCheia ? 'pagina_cheia' : null });
  const tetoAtingido = d.juntas > d.teto;
  coletor.fonte('chatwoot_falas', { situacao: d.enviadas === 0 ? 'vazia' : tetoAtingido ? 'cortada' : 'usada', quantidade: d.enviadas, total: d.juntas, detalhe: tetoAtingido ? 'teto_de_falas' : null });
}
