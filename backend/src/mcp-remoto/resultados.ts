/**
 * «Resultados do mês» de uma unidade (aba Resultados da tela /agente/:slug), para a reunião da dona com as fisioterapeutas:
 *  1. por fisioterapeuta: avaliações (atendidas, não compareceu, desmarcado), protocolos fechados e % de fechamento (resultados-fisio.ts);
 *  2. o funil do mês: leads do Kommo → agendaram → compareceram → não compareceram → fecharam (o MESMO cruzamento do `relatorio_funil`
 *     do conector, funil.ts) e, ao lado, o que a franquia registrou no mês, de qualquer origem. As duas fontes têm rótulo próprio na tela:
 *     «agendaram» do Kommo conta PESSOAS que vieram de um lead; a agenda da franquia conta CONSULTAS, inclusive de quem nunca foi lead.
 *
 * A leitura é a do conector (`calcularUnidade`): uma conta, um token, um ritmo. Como a franquia é lenta (um mês de agenda leva dezenas de
 * segundos), o resultado fica guardado por alguns minutos e a leitura segue por trás quando a tela cansa de esperar.
 */
import { ErroDeEntrada } from '../franquia-mcp/travas.js';
import type { Funil } from './funil.js';
import { calcularUnidade, diaDoItem, precoDe, type DepsRelatorio } from './relatorio.js';
import { contarPorFisio, limitesDoMes, mesesDisponiveis, type AgendaDoMes, type ResultadoPorFisio, type TratamentoDoMes } from './resultados-fisio.js';
import { hojeNoFuso } from './tempo.js';
import type { UnidadeKommo } from './kommo.js';

export class ErroIndisponivel extends Error {}

export interface FunilDoMes {
  /** leads do Kommo criados no mês */
  leads: number;
  /** quantos desses leads (pessoas) têm consulta marcada na franquia a partir da chegada */
  agendaram: number;
  compareceram: number;
  naoCompareceram: number;
  /** agendaram e ainda não têm desfecho: consulta a vir, remarcada ou desmarcada */
  semDesfecho: number;
  fecharamTratamento: number;
  /** quantos leads deu para ligar a um paciente da franquia (o resto fica fora das etapas, não é «não agendou») */
  casadosComPaciente: number;
  semCasamento: number;
}

export interface ResultadosDoMes {
  slug: string;
  unidade: string;
  mes: string;
  inicio: string;
  fim: string;
  geradoEm: string;
  fisios: ResultadoPorFisio;
  funilKommo: FunilDoMes;
  avisos: string[];
}

export function funilDoMes(f: Funil): FunilDoMes {
  return {
    leads: f.leads,
    agendaram: f.agendaram,
    compareceram: f.compareceram,
    naoCompareceram: f.naoCompareceram,
    semDesfecho: Math.max(0, f.agendaram - f.compareceram - f.naoCompareceram),
    fecharamTratamento: f.fecharamTratamento,
    casadosComPaciente: f.viraramPaciente,
    semCasamento: f.cobertura.semCasamento,
  };
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** A unidade do conector que responde por esta unidade da tela (o slug da página pode ser de resgate, financeiro…: a franquia é a mesma). */
export function unidadeDoConector(deps: DepsRelatorio, slug: string): UnidadeKommo | undefined {
  return [...deps.kommo.unidades.values()].find((u) => u.slug === slug || u.slugsDaFranquia.includes(slug));
}

/** O mês corrente da unidade (AAAA-MM), no fuso dela. */
export function mesCorrente(ku: UnidadeKommo, agora?: Date): string {
  return hojeNoFuso(ku.fuso, agora).slice(0, 7);
}

export async function calcularResultados(deps: DepsRelatorio, slug: string, mes: string, agora?: Date): Promise<ResultadosDoMes> {
  const ku = unidadeDoConector(deps, slug);
  if (!ku) throw new ErroIndisponivel('esta unidade ainda não está ligada ao leitor do CRM e da franquia');
  const hoje = hojeNoFuso(ku.fuso, agora);
  if (!/^\d{4}-\d{2}$/.test(mes) || !mesesDisponiveis(hoje).includes(mes)) {
    throw new ErroDeEntrada(`mês fora do alcance: escolha um destes: ${mesesDisponiveis(hoje).join(', ')}`);
  }
  const { inicio, fim } = limitesDoMes(mes);
  const { brutos } = await calcularUnidade(deps, ku.slug, inicio, fim, 'origem');
  if (!brutos) throw new ErroIndisponivel('esta unidade não tem a franquia ligada: sem agenda e tratamentos não há o que contar');

  const agenda: AgendaDoMes[] = brutos.agenda.map((a) => ({
    fisio: texto(a.physicalTherapist),
    categoria: String(a.categoryName ?? ''),
    dia: diaDoItem(a, 'dateAttendance'),
    status: String(a.statusName ?? ''),
    idStatus: typeof a.idStatus === 'number' ? a.idStatus : null,
  }));
  const tratamentos: TratamentoDoMes[] = brutos.tratamentos.map((t) => ({ fisio: texto(t.staffName), criado: diaDoItem(t, 'created'), preco: precoDe(t.price) }));
  const fisios = contarPorFisio({ agenda, tratamentos, inicio, fim });

  const avisos = [...brutos.avisos];
  if (agenda.length && !fisios.categoriasContadas.length) avisos.push('a agenda do mês não tem nenhuma consulta na categoria «AVALIAÇÃO»: a tabela por fisioterapeuta só tem protocolos');
  const semNome = fisios.linhas.find((l) => l.semNome);
  if (semNome) avisos.push('há consultas ou protocolos sem o nome da fisioterapeuta na franquia: aparecem na linha «Sem nome na franquia»');
  if (fisios.linhasComNomeAmbiguo.length) avisos.push(`o nome de mais de uma fisioterapeuta pode ter sido somado numa linha só (mesmo primeiro e último nome): ${fisios.linhasComNomeAmbiguo.join(', ')}. Confira com a franquia`);
  const soProtocolo =fisios.linhas.filter((l) => l.soProtocolo).map((l) => l.nome);
  if (soProtocolo.length) avisos.push(`protocolo sem avaliação no mês (ou nome que não casou com a agenda): ${soProtocolo.join(', ')}`);

  return {
    slug: ku.slug,
    unidade: ku.nome,
    mes,
    inicio,
    fim,
    geradoEm: (agora ?? new Date()).toISOString(),
    fisios,
    funilKommo: funilDoMes(brutos.funil),
    avisos: [...new Set(avisos)],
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
    if (!ku) throw new ErroIndisponivel('esta unidade ainda não está ligada ao leitor do CRM e da franquia');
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
