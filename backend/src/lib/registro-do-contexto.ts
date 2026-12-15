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
  'chatwoot_anexos_lidos',
  'contexto_do_paciente',
  // Atende, chave `chatwoot-enxerga-paciente`: as páginas ANTIGAS da conversa lidas além da 1ª, quem falou em cada fala da clínica, e a franquia lida pelo TELEFONE da conversa
  'chatwoot_historico_paginas',
  'chatwoot_autoria_das_falas',
  'franquia_pelo_telefone',
  // Atende: as notas PRIVADAS que a equipe escreveu na conversa (só as de gente; chatwoot-notas-da-equipe.ts): quantas entraram e quantas havia na janela
  'notas_da_equipe',
  // Atende, chave `chatwoot-nota-ia`: as notas privadas que COMEÇAM com «IA:» (chatwoot-nota-ia.ts), no lugar das de gente; quantas entraram e quantas havia. Nunca o texto
  'nota_marcada_ia',
  // Atende, chave `chatwoot-ja-respondido`: quantos dos 3 temas («tempo de dor», «cidade», «impacto na rotina») o paciente já respondeu na conversa; nunca o texto dele
  'ja_respondido',
] as const;
export type NomeDaFonte = (typeof FONTES)[number];

/** Por quê, em código curto (nunca texto livre). Lista FECHADA: o que não está aqui é descartado. */
export const DETALHES = [
  'herdada_de_unidade_irma',
  'poda_do_historico',
  'teto_de_falas',
  'pagina_cheia',
  // a página do Chatwoot veio cheia: não dá para saber se ficou mensagem antiga de fora
  'pode_haver_mais',
  'so_no_papel',
  'pelo_telefone',
  'tempo_esgotado',
  'nao_consultada',
  'sem_chave_de_embedding',
  'unidade_sem_franquia',
  'resposta_vazia',
  // a leitura devolveu algo, mas o texto que vai ao prompt saiu vazio (ex.: paciente na franquia sem consulta, sem tratamento e sem atendimento)
  'nada_a_dizer',
  // a consulta do cartão entrou no prompt, mas a franquia não a confirmou (não achou, ou ficou fora do ar): o prompt a trata como «não confirmada»
  'nao_confirmada',
  // a consulta do cartão venceu e o prompt mostra o que a franquia diz agora no lugar dela
  'substituida_pela_franquia',
  // Atende: a conversa abre com fala da equipe e o prompt começa sempre por fala do paciente
  'comeca_na_equipe',
  // foto ou PDF do paciente neste turno que a leitura automática não leu: a Sofia recebe só o aviso «não foi possível ler»
  'anexo_nao_lido',
  // a lista não vai no prompt: o modelo a consulta por uma ferramenta (chave `modelos-inteligentes`); o prompt leva só um aviso de que ela existe
  'por_ferramenta',
  // a unidade usa prompt único (escrito à mão): o compositor não leva esta fonte
  'prompt_unico',
  // chave `falha-nao-e-silencio`: a 1ª leitura falhou e a 2ª funcionou (a fonte entrou normalmente, sem aviso)
  'nova_tentativa_deu_certo',
  // as duas leituras falharam: a fonte ficou de fora e o prompt leva o aviso «não foi possível conferir» (idem nas duas linhas seguintes)
  'falhou_apos_nova_tentativa',
  // a 2ª leitura passou do teto dela
  'nova_tentativa_estourou_o_tempo',
  // não se tentou de novo: a 1ª falha foi lenta (fonte pendurada), ou o Kommo está freando a conta
  'falhou_sem_nova_tentativa',
  // a fonte tinha acabado de falhar neste cartão (há menos de 10 s): nem foi lida de novo, o aviso segue
  'falha_recente_nao_leu_de_novo',
  // chave `consulta-pelo-telefone`: a busca pelo telefone falhou (ou estourou o teto dela) e o prompt leva o aviso; essa busca não tem nova tentativa (o teto já foi gasto)
  'busca_pelo_telefone_falhou',
  'busca_pelo_telefone_estourou_o_tempo',
  // Atende: o histórico passou do orçamento (quantidade ou caracteres) e as falas mais antigas ficaram de fora
  'orcamento_do_historico',
  // franquia pelo telefone: o telefone não é de paciente no índice (leitura boa, sem cadastro)
  'sem_cadastro',
  // franquia pelo telefone: o índice de telefones da unidade ainda não está pronto ou venceu — não prova que o telefone não é de paciente, e a Sofia recebe o aviso de «não conferi»
  'indice_desatualizado',
  // franquia pelo telefone: a conversa não tem telefone que sirva (Instagram, chat do site, número curto); não é falha, não há o que conferir
  'sem_telefone',
  // franquia pelo telefone: o cadastro existe, mas o número COMPLETO da conversa (DDD e número) não é o dele; a Sofia só sabe que existe cadastro (sem data nem tratamento)
  'numero_nao_confere',
  // franquia pelo telefone: o cadastro existe e o número bate, mas a decisão do dono é só dizer que existe (sem data nem tratamento)
  'so_existe_cadastro',
  // franquia pelo telefone: a franquia NÃO achou o paciente (índice sem ele) e os campos da conversa dizem que há consulta de pé (data e hora, origem desconhecida): o prompt leva só ela, dita como não conferida
  'pela_agenda_da_conversa',
  // idem, mas a leitura da franquia FALHOU (tempo, erro ou índice desatualizado: o motivo está no log, `franquiaPorque`) e o prompt leva a consulta da conversa, com a dúvida dita
  'pela_agenda_da_conversa_apos_falha',
  // notas da equipe: havia mais notas de gente na janela do que cabem (as mais antigas ficaram de fora)
  'teto_de_notas',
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

/** Os caracteres do texto de uma mensagem de sistema: texto simples, ou a soma dos blocos de texto (Anthropic, com cache em dois blocos). */
export function caracteresDoSistema(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n: number, b: unknown) => n + (typeof b === 'string' ? b.length : typeof (b as { text?: unknown } | null)?.text === 'string' ? (b as { text: string }).text.length : 0), 0);
}

const inteiro = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : null);
/** O NOME do erro, nunca a mensagem: o `code` se for texto (ex.: `P2002`, `ECONNRESET`); `code` numérico (status HTTP, errno) não serve de nome e cai no `name` (ex.: `TypeError`); sem nenhum dos dois, `Erro`. */
const nomeDoErro = (err: unknown): string => {
  const valido = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(v);
  const code = (err as { code?: unknown } | null)?.code;
  const name = (err as { name?: unknown } | null)?.name;
  return valido(code) ? code : valido(name) ? name : 'Erro';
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
  private somouOFimDoPrompt = false;
  private readonly confirmadas = new Set<NomeDaFonte>();
  private confirmouAMontagem = false;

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

  /**
   * A situação sai do que ENTROU no prompt, não do que a leitura devolveu: depois de montar (ou de renderizar com as mesmas funções), quem chama diz se
   * o texto da fonte saiu não vazio. Só mexe em fonte lida sem falha (`usada` ou `vazia`) e só na 1ª vez: `falhou`, `cortada`, `desligada` e
   * `inexistente_no_canal` ficam como estão. Leitura que devolveu algo mas não rendeu texto vira `vazia/nada_a_dizer` (o que veio fica em `total_disponivel`).
   */
  confirmar(nome: NomeDaFonte, entrou: boolean, opcoes: { detalheSeVazia?: DetalheDaFonte; detalheSeUsada?: DetalheDaFonte } = {}): void {
    try {
      if (this.confirmadas.has(nome)) return;
      this.confirmadas.add(nome);
      const f = this.fontes.get(nome);
      if (!f || (f.situacao !== 'usada' && f.situacao !== 'vazia')) return;
      if (entrou) {
        f.situacao = 'usada';
        f.quantidade = f.quantidade && f.quantidade > 0 ? f.quantidade : 1;
        // `nova_tentativa_deu_certo` é a única prova de que a chave agiu: o detalhe de origem da confirmação não a apaga (a contagem em produção sairia baixa)
        f.detalhe = f.detalhe === 'nova_tentativa_deu_certo' ? f.detalhe : (opcoes.detalheSeUsada ?? f.detalhe);
      } else if (f.situacao === 'usada') {
        // a leitura TROUXE e o render não usou: é o único caso de «nada a dizer» (fonte que já veio vazia da leitura continua como veio)
        f.total_disponivel = f.total_disponivel ?? f.quantidade;
        f.situacao = 'vazia';
        f.quantidade = 0;
        f.detalhe = f.detalhe === 'herdada_de_unidade_irma' || f.detalhe === 'nova_tentativa_deu_certo' ? f.detalhe : (opcoes.detalheSeVazia ?? 'nada_a_dizer');
      }
    } catch {
      /* idem */
    }
  }

  /** `true` só na 1ª chamada: o contexto é remontado a cada volta de ferramenta e só a 1ª passada vale, então as renderizações de conferência rodam uma vez. */
  primeiraConfirmacao(): boolean {
    if (this.confirmouAMontagem) return false;
    this.confirmouAMontagem = true;
    return true;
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
   * O histórico do checkpoint (Kommo): `total` = mensagens que o checkpoint tinha ANTES de qualquer limpeza ou corte (saneamento de chamadas órfãs e poda), `enviadas` = o que foi ao modelo depois dos dois.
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
   * O tamanho do prompt deste turno (1ª passada). CONTRATO: `caracteresTotal` = os caracteres do texto do sistema que foi ao modelo, separadores (`\n\n`) incluídos, e
   * `caracteresPrefixo + caracteresDinamico = caracteresTotal` sempre que as duas partes existem (a parte dinâmica é o que sobra do total depois da fixa, então ela
   * inclui os separadores e o que o grafo acrescenta no fim). Quem monta uma string só (provedores sem cache em duas partes) passa só o `total`, e as duas partes ficam nulas.
   * Aqui entra a medida da montagem; o grafo corrige para a medida final com `tamanhoFinalDoSistema` (depois do aviso de idioma e das instruções de fim de turno).
   */
  tamanhos(prefixo: number | null, dinamico: number | null, total?: number | null): void {
    if (this.tamanhosVistos) return;
    this.tamanhosVistos = true;
    this.caracteresPrefixo = inteiro(prefixo);
    this.caracteresDinamico = inteiro(dinamico);
    this.caracteresTotal = inteiro(total ?? (this.caracteresPrefixo !== null && this.caracteresDinamico !== null ? this.caracteresPrefixo + this.caracteresDinamico : null));
  }

  /**
   * O texto do sistema como o MODELO o recebe neste turno (depois do aviso de idioma do áudio e das instruções de fim de turno: responder, etapa, correção pendente),
   * medido na mensagem pronta, e não somado por peças: somar peças perdia os separadores que cada acréscimo traz e o total não batia com o que foi enviado. Vale uma vez,
   * na 1ª passada (chamado depois de `historico`, quando `passadas` vale 1). Com a parte fixa conhecida, a dinâmica passa a ser `total - fixa`.
   */
  tamanhoFinalDoSistema(caracteres: number): void {
    try {
      if (this.somouOFimDoPrompt || this.passadas !== 1 || !this.tamanhosVistos) return;
      this.somouOFimDoPrompt = true;
      const total = inteiro(caracteres);
      if (total === null) return;
      this.caracteresTotal = total;
      if (this.caracteresPrefixo !== null) this.caracteresDinamico = Math.max(0, total - this.caracteresPrefixo);
    } catch {
      /* idem */
    }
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
      avisarFalhaDeGravacao(nomeDoErro(err), this.entrada.slug, this.entrada.canal);
    }
  }
}

/**
 * O WARN de falha de gravação vai para `system_logs` (uma linha no banco por WARN). Banco oscilando = uma falha por turno: sem agrupar, a rajada de log
 * cairia no MESMO banco que está ruim. Então: uma linha por janela, com a contagem. A 1ª falha avisa na hora (conta 1); as seguintes só somam e,
 * ao fim da janela, uma linha diz quantas foram. Estado em memória do processo.
 */
export const JANELA_DO_AVISO_MS = 60_000;
const falhasDeGravacao = { naJanela: 0, avisadas: 0, aberta: false, ultimoErro: 'Erro', unidades: new Set<string>() };
function avisarFalhaDeGravacao(erro: string, slug: string, canal: string): void {
  try {
    const f = falhasDeGravacao;
    f.naJanela++;
    f.ultimoErro = erro;
    if (f.unidades.size < 20) f.unidades.add(slug);
    if (f.aberta) return;
    f.aberta = true;
    f.avisadas = 1;
    logger.warn({ err: erro, unit: slug, canal, falhas: 1, janela_s: JANELA_DO_AVISO_MS / 1000 }, `${ID_REGISTRO_DO_CONTEXTO}: não consegui gravar o registro do turno (o turno seguiu); as próximas falhas desta janela entram numa linha só`);
    fechar.timer = setTimeout(encerrarJanelaDoAviso, JANELA_DO_AVISO_MS);
    fechar.timer.unref?.();
  } catch {
    /* log nunca derruba o turno */
  }
}
const fechar: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
/** Fim da janela: se houve mais falhas além da 1ª, uma linha com o total. Exportada só para o teste. */
export function encerrarJanelaDoAviso(): void {
  try {
    const f = falhasDeGravacao;
    if (fechar.timer) clearTimeout(fechar.timer);
    fechar.timer = null;
    const extras = f.naJanela - f.avisadas;
    if (f.aberta && extras > 0) logger.warn({ err: f.ultimoErro, falhas: f.naJanela, unidades: [...f.unidades], janela_s: JANELA_DO_AVISO_MS / 1000 }, `${ID_REGISTRO_DO_CONTEXTO}: ${f.naJanela} registros de turno não gravados na última janela`);
    f.naJanela = 0;
    f.avisadas = 0;
    f.aberta = false;
    f.unidades.clear();
  } catch {
    /* idem */
  }
}

/**
 * Grava sem esperar e SEM deixar rejeição sem dono (no Node 22 uma rejeição não tratada derruba o processo). `gravar()` já engole a falha do banco; o `.catch`
 * é o cinto para o dia em que ela rejeitar por outro motivo. Sem coletor (chave desligada) não faz nada.
 */
export function gravarSemEsperar(coletor: ColetorDoContexto | null | undefined): void {
  if (!coletor) return;
  try {
    void Promise.resolve(coletor.gravar()).catch(() => undefined);
  } catch {
    /* gravar nunca derruba o turno */
  }
}

/** Kommo, `conversa_oficial`: a leitura da rota oficial falhou (o turno segue sem o bloco). */
export function anotarFalhaDaConversaOficial(coletor: ColetorDoContexto | null | undefined, err: unknown, ms: number): void {
  if (!coletor) return;
  coletor.fonte('conversa_oficial', { situacao: 'falhou', ms });
  coletor.erroDeLeitura('conversa_oficial', err);
}

/**
 * Kommo, `conversa_oficial`: `itens` = quantas mensagens ENTRARAM no bloco; `lidas` = quantas a rota oficial devolveu (até 40). Não é conversa de chat (nota
 * etc.) = `inexistente_no_canal`. Se a leitura falhou, a falha anotada antes é a que vale (a 1ª anotação vence).
 */
export function anotarConversaOficial(
  coletor: ColetorDoContexto | null | undefined,
  d: { ehConversaDeChat: boolean; blocoVazio: boolean; itens: number | null | undefined; lidas: number | null | undefined; ms: number },
): void {
  if (!coletor) return;
  coletor.fonte('conversa_oficial', d.ehConversaDeChat ? { situacao: d.blocoVazio ? 'vazia' : 'usada', quantidade: d.blocoVazio ? 0 : (d.itens ?? null), total: d.lidas ?? null, ms: d.ms } : { situacao: 'inexistente_no_canal' });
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
  d: { lidas: number; juntas: number; enviadas: number; teto: number; pagina: number; ms: number; anexos?: { total: number; lidos: number } },
): void {
  if (!coletor) return;
  const paginaCheia = d.lidas >= d.pagina;
  // Página cheia NÃO prova corte: o Chatwoot devolve uma página sem dizer se há mais. Só é falta com motivo para crer que algo ficou de fora; aqui não há, então fica «usada» e o
  // detalhe diz que pode haver mais (as falas cortadas pelo teto ou pela abertura da equipe, estas sim provadas, são `chatwoot_falas`).
  coletor.fonte('chatwoot_mensagens_lidas', { situacao: d.lidas === 0 ? 'vazia' : 'usada', quantidade: d.lidas, ms: d.ms, detalhe: paginaCheia ? 'pode_haver_mais' : null });
  // Fotos e PDFs do paciente NESTE turno (a visão os lê e a leitura entra na fala): `usada` = todos lidos; `cortada` = alguns; `falhou` = nenhum (a Sofia recebeu só o aviso de que não foi possível ler)
  if (d.anexos) {
    const { total, lidos } = d.anexos;
    coletor.fonte('chatwoot_anexos_lidos', total === 0 ? { situacao: 'vazia', quantidade: 0 } : lidos >= total ? { situacao: 'usada', quantidade: lidos, total } : { situacao: lidos === 0 ? 'falhou' : 'cortada', quantidade: lidos, total, detalhe: 'anexo_nao_lido' });
  }
  const tetoAtingido = d.juntas > d.teto;
  // enviadas < juntas sem estourar o teto = a conversa abre com fala da equipe e o prompt começa sempre pelo paciente: também é corte, com o motivo dele
  const cortou = d.enviadas > 0 && d.enviadas < d.juntas;
  const motivo = tetoAtingido ? 'teto_de_falas' : cortou ? 'comeca_na_equipe' : null;
  coletor.fonte('chatwoot_falas', { situacao: d.enviadas === 0 ? 'vazia' : cortou ? 'cortada' : 'usada', quantidade: d.enviadas, total: d.juntas, detalhe: motivo });
}
