/**
 * «Resultados do mês» de uma unidade (aba Resultados da tela /agente/:slug), para a reunião da dona com as fisioterapeutas:
 *  1. por fisioterapeuta: avaliações (atendidas, não compareceu, desmarcado), protocolos fechados (na conta de quem avaliou o paciente, lendo a ficha
 *     dele; sem avaliação, o cadastro do tratamento) e % de fechamento (resultados-fisio.ts);
 *  2. o funil do mês: leads do Kommo → agendaram → compareceram → não compareceram → fecharam (o MESMO cruzamento do `relatorio_funil`
 *     do conector, funil.ts) e, ao lado, o que a franquia registrou no mês, de qualquer origem. As duas fontes têm rótulo próprio na tela:
 *     «agendaram» do Kommo conta PESSOAS que vieram de um lead; a agenda da franquia conta CONSULTAS, inclusive de quem nunca foi lead.
 *
 * A leitura é a do conector (`calcularUnidade`): uma conta, um token, um ritmo. Como a franquia é lenta (um mês de agenda leva dezenas de
 * segundos), o resultado fica guardado por alguns minutos e a leitura segue por trás quando a tela cansa de esperar.
 */
import { ErroDeEntrada } from '../franquia-mcp/travas.js';
import { normalizarNome, type Funil } from './funil.js';
import { calcularUnidade, diaDoItem, type DepsRelatorio } from './relatorio.js';
import * as franquia from '../franquia-mcp/consultas.js';
import { emParalelo } from '../franquia-mcp/ritmo.js';
import { consultasDaFicha, contarPorFisio, fisioDaAvaliacao, limitesDoMes, mesesDisponiveis, type AgendaDoMes, type LinhaDoFisio, type TratamentoDoMes } from './resultados-fisio.js';
import { hojeNoFuso } from './tempo.js';
import type { UnidadeKommo } from './kommo.js';

export class ErroIndisponivel extends Error {}

/** O leitor ainda está subindo (logo depois de um deploy as contas carregam em segundo plano): passa sozinho. */
export const MSG_CARREGANDO = 'A leitura ainda está carregando, tente de novo em 1 minuto.';
/** O leitor está de pé e esta unidade não está nele: não passa sozinho. */
export const MSG_SEM_UNIDADE = 'Esta unidade não está ligada à leitura do CRM e da franquia. Fale com a Doutor Digital.';

export interface FunilDoMes {
  /** leads do Kommo criados no mês */
  leads: number;
  /** quantos desses leads (pessoas) têm consulta marcada na franquia a partir da chegada */
  agendaram: number;
  compareceram: number;
  /** agendaram, nenhuma consulta atendida e pelo menos uma falta registrada — MESMO que tenham remarcado depois (a conta do `relatorio_funil`) */
  naoCompareceram: number;
  /** agendaram, sem nenhuma consulta atendida e sem nenhuma falta registrada: consulta por vir, desmarcada ou em outra situação */
  semDesfecho: number;
  fecharamTratamento: number;
  /** leads que não deu para ligar a um paciente da franquia (nunca marcaram, ou o telefone do cartão não é o do cadastro) */
  semCasamento: number;
}

/**
 * O que a tela recebe, e SÓ o que ela usa: linhas por fisioterapeuta, o total, o funil e os avisos. O resto do que se calcula (categorias contadas,
 * valor dos protocolos, nomes ambíguos…) ou vira aviso aqui ou não sai: dado que a tela não lê vira contrato que ninguém sabe se pode mudar.
 */
export interface ResultadosDoMes {
  mes: string;
  /** quando a leitura TERMINOU (a tela escreve «Lido às …») */
  geradoEm: string;
  fisios: { linhas: LinhaDoFisio[]; total: LinhaDoFisio };
  funilKommo: FunilDoMes;
  avisos: string[];
}

/** Fichas lidas ao mesmo tempo: são ~15 protocolos por mês e por unidade, e a franquia é lenta. */
export const FICHAS_EM_PARALELO = 3;

/**
 * Põe cada protocolo na conta de QUEM AVALIOU o paciente (a gestora: «sempre quem avalia é responsável pelo fechamento»): lê a ficha do paciente
 * (`lerFicha(idClient)` → o que o `paciente_por_id` devolve) e vale a fisio da última avaliação atendida até o dia da criação do tratamento
 * (`fisioDaAvaliacao`). Sem avaliação atendida, sem idClient ou com a ficha que não veio, fica o `staffName` do cadastro: uma ficha ruim NUNCA
 * derruba o painel. Cada paciente é lido uma vez, mesmo com dois protocolos no mês. Devolve também quantas fichas não puderam ser lidas.
 */
export async function atribuirFisioPelaAvaliacao(
  tratamentos: TratamentoDoMes[],
  lerFicha: (idClient: number) => Promise<unknown>,
  fuso: string,
  limite = FICHAS_EM_PARALELO,
): Promise<{ tratamentos: TratamentoDoMes[]; fichasComFalha: number }> {
  const ids = [...new Set(tratamentos.map((t) => t.idClient).filter((id): id is number => typeof id === 'number' && Number.isFinite(id)))];
  const fichas = new Map<number, ReturnType<typeof consultasDaFicha> | null>();
  await emParalelo(ids, limite, async (id) => {
    try {
      fichas.set(id, consultasDaFicha(await lerFicha(id), fuso));
    } catch {
      fichas.set(id, null);
    }
  });
  const comFalha = new Set([...fichas].filter(([, c]) => c === null).map(([id]) => id));
  const saida = tratamentos.map((t): TratamentoDoMes => {
    const doCadastro = t.fisioDoCadastro ?? t.fisio;
    const consultas = typeof t.idClient === 'number' ? fichas.get(t.idClient) : null;
    const avaliou = consultas ? fisioDaAvaliacao(consultas, t.criado) : null;
    return avaliou ? { ...t, fisio: avaliou, fisioDoCadastro: doCadastro, origem: 'avaliacao' } : { ...t, fisio: doCadastro, fisioDoCadastro: doCadastro, origem: 'cadastro' };
  });
  return { tratamentos: saida, fichasComFalha: comFalha.size };
}

export function funilDoMes(f: Funil): FunilDoMes {
  return {
    leads: f.leads,
    agendaram: f.agendaram,
    compareceram: f.compareceram,
    naoCompareceram: f.naoCompareceram,
    semDesfecho: Math.max(0, f.agendaram - f.compareceram - f.naoCompareceram),
    fecharamTratamento: f.fecharamTratamento,
    semCasamento: f.cobertura.semCasamento,
  };
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** A unidade do conector que responde por esta unidade da tela (o slug da página pode ser de resgate, financeiro…: a franquia é a mesma). */
export function unidadeDoConector(deps: DepsRelatorio, slug: string): UnidadeKommo | undefined {
  return [...deps.kommo.unidades.values()].find((u) => u.slug === slug || u.slugsDaFranquia.includes(slug));
}

/** Sem nenhuma conta carregada ainda = o leitor está subindo; com contas e sem esta unidade = ela não está ligada. */
export function motivoDeNaoHaUnidade(deps: DepsRelatorio): string {
  return deps.kommo.unidades.size === 0 || deps.franquia.unidades.size === 0 ? MSG_CARREGANDO : MSG_SEM_UNIDADE;
}

/** O mês corrente da unidade (AAAA-MM), no fuso dela. */
export function mesCorrente(ku: UnidadeKommo, agora?: Date): string {
  return hojeNoFuso(ku.fuso, agora).slice(0, 7);
}

/**
 * Os avisos de quem leu: categorias que parecem avaliação e NÃO entraram na conta (REAVALIAÇÃO é de propósito e não é avisada), nome sem dono,
 * nome que pode juntar duas pessoas, protocolo sem avaliação.
 */
export function avisosDaConta(r: ReturnType<typeof contarPorFisio>, haAgenda: boolean): string[] {
  const avisos: string[] = [];
  if (haAgenda && !r.categoriasContadas.length) avisos.push('A agenda do mês não tem nenhuma consulta na categoria «AVALIAÇÃO»: a tabela por fisioterapeuta só tem protocolos.');
  const deFora = Object.entries(r.categoriasDeFora).filter(([cat]) => !/^reavalia/.test(normalizarNome(cat))); // «REAVALIAÇÃO», «Reavaliações», «REAVALIAÇÃO FISIO»…: de propósito fora, nunca avisadas
  if (deFora.length) {
    avisos.push(
      `Consultas de outra categoria com «avaliação» no nome NÃO entraram na conta: ${deFora.map(([cat, n]) => `${cat} (${n})`).join(', ')}. Só a categoria «AVALIAÇÃO» conta; se estas são avaliações, peça à Doutor Digital para incluí-las.`,
    );
  }
  if (r.linhas.some((l) => l.semNome)) avisos.push('Há consultas ou protocolos sem o nome da fisioterapeuta na franquia: aparecem na linha «Sem nome na franquia».');
  if (r.linhasComNomeAmbiguo.length) avisos.push(`O nome de mais de uma fisioterapeuta pode ter sido somado numa linha só (mesmo primeiro e último nome): ${r.linhasComNomeAmbiguo.join(', ')}. Confira com a franquia.`);
  const soProtocolo = r.linhas.filter((l) => l.soProtocolo).map((l) => l.nome);
  if (soProtocolo.length) avisos.push(`Protocolo de quem não avaliou no mês (ou nome que não casou com a agenda): ${soProtocolo.join(', ')}.`);
  return avisos;
}

export async function calcularResultados(deps: DepsRelatorio, slug: string, mes: string, agora?: Date): Promise<ResultadosDoMes> {
  const ku = unidadeDoConector(deps, slug);
  if (!ku) throw new ErroIndisponivel(motivoDeNaoHaUnidade(deps));
  const hoje = hojeNoFuso(ku.fuso, agora);
  if (!/^\d{4}-\d{2}$/.test(mes) || !mesesDisponiveis(hoje).includes(mes)) {
    throw new ErroDeEntrada(`mês fora do alcance: escolha um destes: ${mesesDisponiveis(hoje).join(', ')}`);
  }
  const { inicio, fim } = limitesDoMes(mes);
  // leitura de TELA: o Kommo pelo cliente sem freio global (um 403/429 daqui não pode segurar a Sofia das outras unidades)
  const { brutos } = await calcularUnidade(deps, ku.slug, inicio, fim, 'origem', { leituraDeTela: true });
  if (!brutos) throw new ErroIndisponivel(deps.franquia.unidades.size === 0 ? MSG_CARREGANDO : 'Esta unidade não tem a franquia ligada: sem agenda e tratamentos não há o que contar.');

  const agenda: AgendaDoMes[] = brutos.agenda.map((a) => ({
    fisio: texto(a.physicalTherapist),
    categoria: String(a.categoryName ?? ''),
    dia: diaDoItem(a, 'dateAttendance'),
    status: String(a.statusName ?? ''),
    idStatus: typeof a.idStatus === 'number' ? a.idStatus : null,
  }));
  // só os protocolos do mês precisam da ficha do paciente; a conta (contarPorFisio) também só olha estes
  const doMes: TratamentoDoMes[] = brutos.tratamentos
    .map((t) => ({ fisio: texto(t.staffName), criado: diaDoItem(t, 'created'), idClient: typeof t.idClient === 'number' ? t.idClient : null }))
    .filter((t) => t.criado >= inicio && t.criado <= fim);
  const { tratamentos, fichasComFalha } = await atribuirFisioPelaAvaliacao(
    doMes,
    (idClient) => franquia.pacientePorId(deps.franquia, { unidade: ku.slug, idClient }).then((r) => r.paciente),
    brutos.fuso,
  );
  const fisios = contarPorFisio({ agenda, tratamentos, inicio, fim });

  return {
    mes,
    // a hora em que a leitura terminou, não a em que o pedido chegou (a leitura leva dezenas de segundos)
    geradoEm: new Date().toISOString(),
    fisios: { linhas: fisios.linhas, total: fisios.total },
    funilKommo: funilDoMes(brutos.funil),
    avisos: [
      ...new Set([
        ...brutos.avisos,
        ...avisosDaConta(fisios, agenda.length > 0),
        ...(fichasComFalha ? [`Não consegui ler a ficha de ${fichasComFalha} paciente(s) com protocolo no mês: esses protocolos ficaram na conta da fisioterapeuta do cadastro do tratamento.`] : []),
      ]),
    ],
  };
}

// ───────────────────────── guardar por alguns minutos ─────────────────────────

export type RespostaResultados =
  | { estado: 'pronto'; dados: ResultadosDoMes; desatualizado?: boolean; atualizando?: boolean }
  | { estado: 'carregando' };

interface Guardado {
  em: number;
  dados: ResultadosDoMes;
}

/**
 * Guarda cada mês de cada unidade: 5 minutos o mês corrente (muda o dia todo), 30 o mês fechado. Passado o prazo, serve o antigo
 * (até 6 h) e renova por trás. Falha fica lembrada por 1 minuto: a tela repergunta de poucos em poucos segundos e não pode
 * bater na franquia a cada pergunta.
 */
export class LeitorDeResultados {
  private guardado = new Map<string, Guardado>();
  private lendo = new Map<string, Promise<ResultadosDoMes>>();
  private falhas = new Map<string, { em: number; erro: unknown }>();

  constructor(
    private readonly op: { agora?: () => number; ttlCorrenteMs?: number; ttlFechadoMs?: number; velhoMs?: number; falhaMs?: number; calcular?: typeof calcularResultados } = {},
  ) {}

  private agora(): number {
    return (this.op.agora ?? Date.now)();
  }

  async obter(deps: DepsRelatorio, slug: string, mes: string, esperaMs: number): Promise<RespostaResultados> {
    const ku = unidadeDoConector(deps, slug);
    if (!ku) throw new ErroIndisponivel(motivoDeNaoHaUnidade(deps));
    const agoraMs = this.agora();
    const hoje = hojeNoFuso(ku.fuso, new Date(agoraMs));
    // mês inventado não pode abrir uma chave de cache nova a cada pergunta
    if (!/^\d{4}-\d{2}$/.test(mes) || !mesesDisponiveis(hoje).includes(mes)) {
      throw new ErroDeEntrada(`mês fora do alcance: escolha um destes: ${mesesDisponiveis(hoje).join(', ')}`);
    }
    const chave = `${ku.slug}|${mes}`;
    const ttl = mes === hoje.slice(0, 7) ? (this.op.ttlCorrenteMs ?? 5 * 60_000) : (this.op.ttlFechadoMs ?? 30 * 60_000);
    const g = this.guardado.get(chave);
    if (g && agoraMs - g.em < ttl) return { estado: 'pronto', dados: g.dados };

    const velho = g && agoraMs - g.em < (this.op.velhoMs ?? 6 * 3_600_000) ? g : undefined;
    const falha = this.falhas.get(chave);
    if (falha && agoraMs - falha.em < (this.op.falhaMs ?? 60_000)) {
      if (velho) return { estado: 'pronto', dados: velho.dados, desatualizado: true };
      throw falha.erro;
    }
    const leitura = this.iniciar(chave, () => (this.op.calcular ?? calcularResultados)(deps, slug, mes, new Date(agoraMs)));
    if (velho) return { estado: 'pronto', dados: velho.dados, desatualizado: true, atualizando: true };

    let espera: NodeJS.Timeout | undefined;
    const demorou = Symbol('demorou');
    try {
      const r = await Promise.race([leitura, new Promise<typeof demorou>((ok) => { espera = setTimeout(() => ok(demorou), esperaMs); })]);
      if (r === demorou) return { estado: 'carregando' };
      return { estado: 'pronto', dados: r };
    } finally {
      clearTimeout(espera);
    }
  }

  private iniciar(chave: string, ler: () => Promise<ResultadosDoMes>): Promise<ResultadosDoMes> {
    const andando = this.lendo.get(chave);
    if (andando) return andando;
    const p = ler().then(
      (dados) => {
        this.guardado.set(chave, { em: this.agora(), dados });
        this.falhas.delete(chave);
        this.lendo.delete(chave);
        return dados;
      },
      (erro: unknown) => {
        this.falhas.set(chave, { em: this.agora(), erro });
        this.lendo.delete(chave);
        throw erro;
      },
    );
    // quem desistiu de esperar não pode deixar uma rejeição sem dono
    p.catch(() => undefined);
    this.lendo.set(chave, p);
    return p;
  }
}

export const leitorDeResultados = new LeitorDeResultados();
