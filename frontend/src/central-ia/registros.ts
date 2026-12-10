/**
 * Registro da montagem de contexto: rótulos em português, gravidade, resumos e o pedido à API. Puro (sem React nem alias):
 * testado em `registros.test.ts`.
 *
 * Valor que a tela não conhece (a API vai ganhar fontes, situações e detalhes novos) aparece CRU, nunca quebra e nunca some.
 */
import type { PedidoDeRegistros } from './dados/fonte';
import type { ErroDeLeituraDoRegistro, FonteDoRegistro, LigacaoDasChamadas, RegistroDeContexto } from './contratos';
import type { PeriodoDoFiltro } from './filtros';

const FONTES: Record<string, string> = {
  historico_do_checkpoint: 'Histórico da conversa (checkpoint)',
  conversa_oficial: 'Conversa oficial',
  memoria_do_lead: 'Memória do lead',
  consulta_do_lead: 'Consulta do lead',
  etapa_do_cartao: 'Etapa do cartão',
  paciente_na_franquia: 'Paciente na franquia',
  conversa_com_outra_sofia: 'Conversa com outra Sofia',
  base_de_conhecimento: 'Base de conhecimento',
  licoes: 'Lições',
  modelos_de_mensagem: 'Modelos de mensagem',
  chatwoot_mensagens_lidas: 'Mensagens lidas (CRM Atende)',
  chatwoot_falas: 'Falas (CRM Atende)',
  chatwoot_anexos_lidos: 'Anexos lidos (CRM Atende)',
  contexto_do_paciente: 'Contexto do paciente',
};

const SITUACOES: Record<string, string> = {
  usada: 'Usada',
  vazia: 'Vazia',
  falhou: 'Falhou',
  desligada: 'Desligada',
  cortada: 'Cortada',
  inexistente_no_canal: 'Não existe neste canal',
};

const DETALHES: Record<string, string> = {
  herdada_de_unidade_irma: 'herdada de uma clínica irmã',
  poda_do_historico: 'histórico podado',
  teto_de_falas: 'teto de falas atingido',
  pagina_cheia: 'página cheia (pode haver mais)',
  pode_haver_mais: 'pode haver mais',
  so_no_papel: 'só no papel',
  pelo_telefone: 'achada pelo telefone',
  tempo_esgotado: 'tempo esgotado',
  nao_consultada: 'não consultada',
  sem_chave_de_embedding: 'sem chave de embedding',
  unidade_sem_franquia: 'clínica sem franquia',
  resposta_vazia: 'resposta vazia',
  nada_a_dizer: 'nada a dizer',
  nao_confirmada: 'não confirmada',
  substituida_pela_franquia: 'substituída pela franquia',
  comeca_na_equipe: 'começa na equipe',
  anexo_nao_lido: 'anexo não lido',
  por_ferramenta: 'lida por ferramenta',
  prompt_unico: 'prompt montado numa string só',
};

const CANAIS: Record<string, string> = { kommo: 'Kommo', chatwoot: 'CRM Atende' };

export const rotuloDaFonte = (v: string): string => Object.hasOwn(FONTES, v) ? FONTES[v]! : v;
export const rotuloDaSituacaoDaFonte = (v: string): string => (Object.hasOwn(SITUACOES, v) ? SITUACOES[v]! : v);
export const rotuloDoDetalhe = (v: string | null): string | null => (v === null ? null : Object.hasOwn(DETALHES, v) ? DETALHES[v]! : v);
export const rotuloDoCanalDoRegistro = (v: string): string => (Object.hasOwn(CANAIS, v) ? CANAIS[v]! : v);

/** Tom do selo: `falhou` e `cortada` saltam aos olhos; `desligada` e `inexistente_no_canal` NÃO são erro (cinza). */
export type TomDaSituacao = 'critico' | 'atencao' | 'bom' | 'neutro' | 'info';
export function tomDaSituacao(s: string): TomDaSituacao {
  switch (s) {
    case 'falhou':
      return 'critico';
    case 'cortada':
      return 'atencao';
    case 'usada':
      return 'bom';
    case 'vazia':
    case 'desligada':
    case 'inexistente_no_canal':
      return 'neutro';
    default:
      return 'info'; // situação nova: aparece crua, em azul, para chamar atenção sem fingir que é erro
  }
}

const GRAVIDADE: Record<string, number> = { falhou: 0, cortada: 1, vazia: 3, usada: 4, desligada: 5, inexistente_no_canal: 6 };
const gravidade = (s: string): number => (Object.hasOwn(GRAVIDADE, s) ? GRAVIDADE[s]! : 2);

const ORDEM_DAS_FONTES: string[] = Object.keys(FONTES);
const posicaoDaFonte = (nome: string): number => {
  const i = ORDEM_DAS_FONTES.indexOf(nome);
  return i === -1 ? ORDEM_DAS_FONTES.length : i;
};

/**
 * Falhou e cortada primeiro. Dentro do mesmo grupo a ordem é a NOSSA (a da lista de rótulos; fonte desconhecida por último, por
 * nome): a API manda `fontes` numa ordem que muda de uma linha para outra, e a tela não pode mudar de lugar a cada registro.
 */
export function ordenarFontesPorGravidade(fontes: FonteDoRegistro[]): FonteDoRegistro[] {
  return [...fontes].sort(
    (a, b) => gravidade(a.situacao) - gravidade(b.situacao) || posicaoDaFonte(a.fonte) - posicaoDaFonte(b.fonte) || a.fonte.localeCompare(b.fonte),
  );
}

/** Acha a fonte PELO NOME, nunca pela posição em `fontes`. */
export function fontePorNome(fontes: FonteDoRegistro[], nome: string): FonteDoRegistro | undefined {
  return fontes.find((f) => f.fonte === nome);
}

/**
 * `total_disponivel` nulo com página cheia (`pode_haver_mais`/`pagina_cheia`) NÃO é «tudo lido»: o total não é conhecido.
 * Devolve o aviso, ou `null` quando não se aplica.
 */
export function avisoDeQuantidade(f: Pick<FonteDoRegistro, 'quantidade' | 'total_disponivel' | 'detalhe'>): string | null {
  if (f.total_disponivel !== null) return null;
  if (f.detalhe !== 'pode_haver_mais' && f.detalhe !== 'pagina_cheia') return null;
  return f.quantidade === null
    ? 'O total não é conhecido: pode haver mais além do que foi lido.'
    : `Foram lidos ${f.quantidade.toLocaleString('pt-BR')}, mas o total não é conhecido: pode haver mais além disso.`;
}

export interface SeloDoStatusDaChamada {
  tom: 'bom' | 'critico' | 'neutro' | 'info';
  rotulo: string;
}
/** `success` é sucesso; `error` e `cancelled` têm rótulo; QUALQUER outro valor aparece cru em azul, nunca em verde. */
export function seloDoStatusDaChamada(status: string): SeloDoStatusDaChamada {
  if (status === 'success') return { tom: 'bom', rotulo: 'Ok' };
  if (status === 'error') return { tom: 'critico', rotulo: 'Erro' };
  if (status === 'cancelled') return { tom: 'neutro', rotulo: 'Cancelada' };
  return { tom: 'info', rotulo: status };
}

export interface Alertas {
  falhou: number;
  cortada: number;
  errosDeLeitura: number;
}
export function alertasDoRegistro(r: Pick<RegistroDeContexto, 'fontes' | 'errosDeLeitura'>): Alertas {
  return {
    falhou: r.fontes.filter((f) => f.situacao === 'falhou').length,
    cortada: r.fontes.filter((f) => f.situacao === 'cortada').length,
    errosDeLeitura: r.errosDeLeitura.length,
  };
}
export const temAlerta = (a: Alertas): boolean => a.falhou + a.cortada + a.errosDeLeitura > 0;

export interface SeloDeAlerta {
  tom: 'critico' | 'atencao';
  texto: string;
}
/** Os selos da coluna «Alertas». Falhou, cortada e erro de leitura aparecem JUNTOS: um não esconde o outro. */
export function selosDeAlerta(a: Alertas): SeloDeAlerta[] {
  const l: SeloDeAlerta[] = [];
  if (a.falhou > 0) l.push({ tom: 'critico', texto: `${a.falhou} falhou` });
  if (a.cortada > 0) l.push({ tom: 'atencao', texto: `${a.cortada} cortada${a.cortada > 1 ? 's' : ''}` });
  if (a.errosDeLeitura > 0) l.push({ tom: 'critico', texto: `${a.errosDeLeitura} erro${a.errosDeLeitura > 1 ? 's' : ''} de leitura` });
  return l;
}

/** Quantas fontes em cada situação, na ordem de gravidade; situações novas entram também. */
export function contagemPorSituacao(fontes: FonteDoRegistro[]): Array<{ situacao: string; quantidade: number }> {
  const m = new Map<string, number>();
  for (const f of fontes) m.set(f.situacao, (m.get(f.situacao) ?? 0) + 1);
  return [...m.entries()].map(([situacao, quantidade]) => ({ situacao, quantidade })).sort((a, b) => gravidade(a.situacao) - gravidade(b.situacao));
}

/** «50 de 70», «50», ou «—». */
export function quantidadeDaFonte(f: Pick<FonteDoRegistro, 'quantidade' | 'total_disponivel'>): string {
  const n = (v: number) => v.toLocaleString('pt-BR');
  if (f.quantidade === null && f.total_disponivel === null) return '—';
  if (f.quantidade !== null && f.total_disponivel !== null) return `${n(f.quantidade)} de ${n(f.total_disponivel)}`;
  return n((f.quantidade ?? f.total_disponivel) as number);
}

export function formatarIdade(segundos: number | null): string {
  if (segundos === null || !Number.isFinite(segundos) || segundos < 0) return '—';
  if (segundos < 90) return `${Math.round(segundos)} s`;
  if (segundos < 5400) return `${Math.round(segundos / 60)} min`;
  if (segundos < 129_600) return `${Math.round(segundos / 3600)} h`;
  return `${Math.round(segundos / 86_400)} d`;
}

export type TamanhoDoRegistro =
  | { tipo: 'dividido'; prefixo: number; dinamico: number; total: number; confere: boolean }
  | { tipo: 'so_total'; total: number }
  | { tipo: 'sem_registro' };

/** Prefixo e dinâmico `null` (string única) → só o total. Total `null` → nada registrado. Nunca inventa o que falta. */
export function tamanhoDoRegistro(r: Pick<RegistroDeContexto, 'caracteresPrefixo' | 'caracteresDinamico' | 'caracteresTotal'>): TamanhoDoRegistro {
  const { caracteresPrefixo: p, caracteresDinamico: d, caracteresTotal: t } = r;
  if (p !== null && d !== null) return { tipo: 'dividido', prefixo: p, dinamico: d, total: t ?? p + d, confere: t === null || p + d === t };
  if (t !== null) return { tipo: 'so_total', total: t };
  return { tipo: 'sem_registro' };
}

export function descricaoDaConversa(r: Pick<RegistroDeContexto, 'canal' | 'threadId' | 'contaChatwoot' | 'conversaChatwoot'>): string {
  if (r.canal === 'chatwoot') {
    const conta = r.contaChatwoot === null ? 'conta do ambiente' : `conta ${r.contaChatwoot}`;
    return r.conversaChatwoot === null ? conta : `${conta} · conversa ${r.conversaChatwoot}`;
  }
  return r.threadId ?? '—';
}

export interface TextoDaLigacao {
  /** `nao_ligado` = não deu para achar as chamadas: NUNCA se lê como «sem chamadas». */
  tipo: 'ligado' | 'nao_ligado';
  titulo: string;
  texto: string;
}
export function textoDaLigacao(ligacao: LigacaoDasChamadas | string, chamadas: number): TextoDaLigacao {
  if (ligacao === 'indisponivel_sem_trace_id')
    return {
      tipo: 'nao_ligado',
      titulo: 'Não foi possível ligar este registro às chamadas ao modelo',
      texto: 'Esta linha do Kommo foi gravada sem o id da execução, então não há por onde achar as chamadas. Isso NÃO quer dizer que não houve chamada.',
    };
  const texto =
    ligacao === 'contexto_registro_id'
      ? 'Ligação exata: chamadas gravadas com o id deste registro (coluna própria da chamada).'
      : ligacao === 'trace_id'
        ? 'Chamadas da execução com o mesmo trace deste registro.'
        : `Ligação de um tipo que a tela não conhece («${ligacao}»): as chamadas aparecem como a API as devolveu.`;
  return {
    tipo: 'ligado',
    titulo: chamadas === 0 ? 'Nenhuma chamada ao modelo ligada a este registro' : `${chamadas.toLocaleString('pt-BR')} ${chamadas === 1 ? 'chamada ao modelo' : 'chamadas ao modelo'}`,
    texto,
  };
}

export function textoDoErroDeLeitura(e: ErroDeLeituraDoRegistro): string {
  return `${rotuloDaFonte(e.fonte)}: ${e.tipo || 'Erro'}`;
}

// ---- o pedido à API ----------------------------------------------------------------------------------------------------

export const LIMITE_DA_LISTA = 50;
export const LIMITE_DA_AMOSTRA = 200;

export interface FiltrosDeMontagem {
  /** `''` = os dois canais. */
  canal: '' | 'kommo' | 'chatwoot';
  periodo: PeriodoDoFiltro;
}
export const FILTROS_DE_MONTAGEM_PADRAO: FiltrosDeMontagem = { canal: '', periodo: 'tudo' };

const MS_DO_PERIODO: Record<PeriodoDoFiltro, number | null> = { tudo: null, '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 };

/**
 * O pedido de `GET /contexto-registros`, ou `null` quando NÃO se deve chamar: a API exige `unitId`, então sem clínica a tela
 * pede a clínica em vez de chamar e levar um 400.
 */
export function pedidoDeRegistros(
  clinicaId: string | null,
  f: FiltrosDeMontagem,
  { agora = Date.now(), limite = LIMITE_DA_LISTA, antes }: { agora?: number; limite?: number; antes?: string } = {},
): PedidoDeRegistros | null {
  if (!clinicaId) return null;
  const ms = MS_DO_PERIODO[f.periodo];
  return {
    unitId: clinicaId,
    limite,
    ...(f.canal ? { canal: f.canal } : {}),
    ...(ms !== null ? { de: new Date(agora - ms).toISOString() } : {}),
    ...(antes ? { antes } : {}),
  };
}

/** A chave que identifica «a mesma lista»: clínica, canal e período. Não inclui o relógio. */
export const chaveDaLista = (clinicaId: string | null, f: FiltrosDeMontagem): string => `${clinicaId ?? ''}|${f.canal}|${f.periodo}`;

export type EstadoDaLista = 'pedir_clinica' | 'carregando' | 'erro' | 'vazio' | 'lista';
export function estadoDaLista(clinicaId: string | null, consulta: 'carregando' | 'ok' | 'erro', quantidade: number): EstadoDaLista {
  if (!clinicaId) return 'pedir_clinica';
  if (consulta === 'carregando') return 'carregando';
  if (consulta === 'erro') return 'erro';
  return quantidade === 0 ? 'vazio' : 'lista';
}

export const TEXTO_DO_VAZIO =
  'Nenhum registro neste período. A chave «registro-do-contexto» pode estar desligada nesta clínica: sem ela, nada é gravado.';

// ---- achar o registro de UMA execução ------------------------------------------------------------------------------------

export const PAGINAS_NA_BUSCA_DA_EXECUCAO = 5;

export type AchadoDaExecucao =
  | { tipo: 'achado'; registro: RegistroDeContexto }
  /** Olhou TODOS os registros da janela e nenhum é desta execução. */
  | { tipo: 'sem_registro'; lidos: number }
  /** Parou no limite de páginas com mais registros por ler: NÃO dá para dizer que não existe. */
  | { tipo: 'nao_achado_entre_os_lidos'; lidos: number };

/**
 * Procura, pelo `traceId`, o registro de uma execução na janela do pedido, página por página (cursor), até achar, até acabar
 * (`proximo` nulo) ou até o limite de páginas. Só afirma «sem registro» quando leu tudo; senão diz quantos leu.
 */
export async function procurarRegistroDaExecucao(
  listar: (antes: string | undefined) => Promise<{ registros: RegistroDeContexto[]; proximo: string | null }>,
  traceId: string,
  maxPaginas = PAGINAS_NA_BUSCA_DA_EXECUCAO,
): Promise<AchadoDaExecucao> {
  let antes: string | undefined;
  let lidos = 0;
  for (let i = 0; i < maxPaginas; i++) {
    const p = await listar(antes);
    lidos += p.registros.length;
    const registro = p.registros.find((r) => r.traceId === traceId);
    if (registro) return { tipo: 'achado', registro };
    if (!p.proximo) return { tipo: 'sem_registro', lidos }; // nulo, ausente ou vazio = fim da lista
    antes = p.proximo;
  }
  return { tipo: 'nao_achado_entre_os_lidos', lidos };
}
