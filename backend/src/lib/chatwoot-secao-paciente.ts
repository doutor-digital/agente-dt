/**
 * A seção «Paciente» da tela de DADOS DO CONTATO do CRM «Doutor Digital Atende» (Chatwoot) — pedido do João, 08/12/2026.
 *
 * A atendente abre os dados do contato e vê, SÓ PARA LER, o que a clínica sabe desse telefone: o próximo atendimento, o último, o tratamento,
 * as sessões e os últimos pagamentos do Caixa. Aqui fica a parte PURA e as regras; as portas (franquia, Caixa) entram por parâmetro, como em
 * `chatwoot-agenda.ts`, e a rota HTTP está em `controllers/secao-paciente.controller.ts`. A tela (JavaScript do `menu.js`) está em `chatwoot-secao-paciente-ui.ts`.
 *
 * REGRAS (cada uma tem teste):
 *  - a chave é o TELEFONE da conversa, nunca o nome. O índice da franquia acha o cadastro pelos 8 últimos dígitos; antes de mostrar qualquer dado, o telefone INTEIRO
 *    do cadastro (DDI+DDD+8 dígitos) tem de bater com o da conversa — senão não vale como achado (palpite não vira dado). E «não bateu» NUNCA vira «não é paciente»: cadastro com o telefone SEM DDD, VAZIO ou com o DDD DIFERENTE (os mesmos 8 dígitos
 *    quase sempre são a mesma pessoa com o DDD digitado errado, e o índice guarda só o cadastro mais antigo de cada final) = `nao_conferido`, e a tela não afirma «é» nem «não é» paciente.
 *    `nao_paciente` SÓ quando o telefone não está no índice fresco (`indice_sem_paciente`);
 *  - dois cadastros no mesmo telefone (mãe e filha no mesmo WhatsApp): o índice guarda UM cadastro por telefone, então só a busca por NOME do contato na franquia pode achar o segundo.
 *    Achou mais de um com o telefone inteiro igual: devolve só os NOMES (`varios`) e nenhum dado. A busca só vale se o nome da conversa é um nome de verdade E a busca confirma o
 *    cadastro do índice; sem isso o dado aparece COM AVISO («este telefone pode estar em mais de um cadastro, confirme o nome»). Busca que falha = `indisponivel`, nunca «não é paciente»;
 *  - nome do cadastro diferente do nome da conversa = aviso («confira se é a mesma pessoa»), sem esconder o dado;
 *  - franquia fora do ar = «não consegui ler agora» (nunca «não é paciente»); Caixa fora do ar derruba só o bloco dos pagamentos;
 *  - o Caixa só entra pelo id do cadastro da franquia (`crm_id`): lançamento só com o NOME do paciente não é ligado a ninguém;
 *  - a franquia NÃO diz de quantas sessões é o tratamento: mostra só as feitas/marcadas/faltas (e o nome do protocolo, que muitas vezes traz «03 MESES»);
 *  - nada é gravado em lugar nenhum; nada de telefone, nome, CPF nem id de paciente no log: `registrar` recebe só o estado e o MOTIVO (um código fixo), para contar em produção.
 */
import { resumoDaAgenda, type ConsultaResumo } from './widget-agenda.js';
import { SPINE_STATUS, type SpineClientDetail, type SpineSchedule } from '../services/spine.service.js';
import { mesmoTelefoneCompleto, telefoneCompleto } from './ponte-duplicados.js';

// ── tipos das portas ─────────────────────────────────────────────────────────────────────

export interface FichaDaFranquia {
  idClient: number;
  name: string | null;
  whatsapp: string | null;
  schedules: SpineSchedule[];
  treatments: SpineClientDetail['treatments'];
}

/** `motivo` (só em `indisponivel`): código fixo para o log, sem dado de ninguém. */
export type AchadoNoIndice = { tipo: 'paciente'; idClient: number } | { tipo: 'nao_paciente' } | { tipo: 'indisponivel'; motivo?: string };

export interface PortaDaFranquia {
  /** a franquia está conectada nesta unidade? */
  conectada(): boolean;
  /** o índice de telefones (pelos 8 últimos dígitos). `indisponivel` = índice velho/vazio ou erro: nunca «não é paciente». */
  porTelefone(telefone: string): Promise<AchadoNoIndice>;
  /** a ficha; null = não veio */
  ficha(idClient: number): Promise<FichaDaFranquia | null>;
  /** busca por nome; null = a franquia não respondeu */
  porNome(nome: string): Promise<Array<{ idClient: number; nome: string | null; whatsapp: string | null }> | null>;
}

export interface LancamentoDoCaixa {
  /** AAAA-MM-DD */
  data: string;
  valor: number;
  forma: string | null;
  categoria: string | null;
}

export interface CaixaDoPaciente {
  pagamentos: LancamentoDoCaixa[];
  /** boletos do Asaas ainda não pagos (a vencer ou vencidos) */
  abertos: { quantidade: number; vencidos: number; valor: number };
}

export interface PortaDoCaixa {
  /** lança se o Caixa não responder; devolve vazio se o paciente não tem lançamento ligado ao id dele */
  doPaciente(idClient: number): Promise<CaixaDoPaciente>;
}

// ── a resposta (já em português, uma informação por linha) ───────────────────────────────

export type Tom = 'ok' | 'atencao' | 'neutro';
export interface Linha {
  rotulo: string;
  texto: string;
  tom?: Tom;
}

export type SecaoPaciente =
  | { estado: 'sem_telefone' }
  | { estado: 'sem_franquia' }
  | { estado: 'indisponivel' }
  | { estado: 'nao_paciente' }
  /** O índice achou um cadastro pelos 8 últimos dígitos, mas o telefone dele está sem DDD ou vazio: não dá para provar que é a mesma pessoa NEM que não é. Não afirma nada. */
  | { estado: 'nao_conferido' }
  | { estado: 'varios'; nomes: string[] }
  | {
      estado: 'achou';
      nome: string;
      /** ex.: «O nome do cadastro é diferente do nome desta conversa» */
      aviso: string | null;
      linhas: Linha[];
      pagamentos: { estado: 'ok' | 'indisponivel'; linhas: Linha[] };
    };

// ── textos ───────────────────────────────────────────────────────────────────────────────

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** «ter 09/12 às 08:00» no fuso da unidade. */
export function quandoPorExtenso(iso: string | null, fuso: string): string | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  const p = new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(t));
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  const sem = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  const hora = g('hour') === '24' ? '00' : g('hour');
  return `${sem >= 0 ? DIAS[sem] : ''} ${g('day')}/${g('month')} às ${hora}:${g('minute')}`.trim();
}

/** O status da franquia em palavras da recepção. Atendimento que já passou e ainda está «marcado» = ninguém deu baixa. */
export function situacaoEmPalavras(c: Pick<ConsultaResumo, 'idStatus' | 'status' | 'futura'>): { texto: string; tom: Tom } {
  switch (c.idStatus) {
    case SPINE_STATUS.AGENDADO:
      return c.futura ? { texto: 'Marcado', tom: 'neutro' } : { texto: 'Marcado, sem baixa na clínica', tom: 'atencao' };
    case SPINE_STATUS.CONFIRMADO:
      return c.futura ? { texto: 'Confirmado', tom: 'ok' } : { texto: 'Confirmado, sem baixa na clínica', tom: 'atencao' };
    case SPINE_STATUS.REMARCADO:
      return c.futura ? { texto: 'Remarcado', tom: 'neutro' } : { texto: 'Remarcado, sem baixa na clínica', tom: 'atencao' };
    case SPINE_STATUS.ATENDIDO:
      return { texto: 'Atendido', tom: 'ok' };
    case SPINE_STATUS.NAO_COMPARECEU:
      return { texto: 'Faltou', tom: 'atencao' };
    case SPINE_STATUS.DESMARCADO:
      return { texto: 'Desmarcado', tom: 'neutro' };
    default:
      return { texto: c.status ? c.status.toLowerCase().replace(/^./, (m) => m.toUpperCase()) : 'Sem situação', tom: 'neutro' };
  }
}

function tipoDoAtendimento(categoria: string | null, sessao: boolean): string {
  if (sessao) return 'Sessão';
  const c = String(categoria ?? '').toLowerCase();
  if (c.includes('retorno')) return 'Retorno';
  if (c.includes('avalia') || c.includes('consulta')) return 'Avaliação';
  return categoria ? categoria.replace(/^./, (m) => m.toUpperCase()) : 'Atendimento';
}

function linhaDoAtendimento(rotulo: string, c: ConsultaResumo, sessao: boolean, fuso: string): Linha {
  const quando = quandoPorExtenso(c.quando, fuso) ?? [c.dia, c.hora].filter(Boolean).join(' ');
  const s = situacaoEmPalavras(c);
  return { rotulo, texto: `${tipoDoAtendimento(c.categoria, sessao)} · ${quando} · ${s.texto}`, tom: s.tom };
}

const STATUS_DO_TRATAMENTO: Record<number, string> = { 44: 'fechado, ainda não começou', 45: 'em andamento', 46: 'finalizado (teve alta)' };

/** O tratamento mostrado: o em andamento; senão o fechado que ainda não começou; senão o último da lista. */
export function tratamentoDaFicha(ts: FichaDaFranquia['treatments']): { nome: string | null; situacao: string | null; idStatus: number | null } | null {
  const t = ts.find((x) => x.idStatus === 45) ?? ts.find((x) => x.idStatus === 44) ?? ts[ts.length - 1];
  if (!t) return null;
  return { nome: t.typeName?.trim() || null, situacao: t.idStatus !== null && STATUS_DO_TRATAMENTO[t.idStatus] ? STATUS_DO_TRATAMENTO[t.idStatus]! : t.statusName?.toLowerCase() ?? null, idStatus: t.idStatus };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function reais(v: number): string {
  return `R$ ${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}`;
}

const FORMAS: Record<string, string> = { pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', dinheiro: 'Dinheiro', boleto: 'Boleto', doutorsim: 'Doutor Sim' };
const MOTIVOS: Record<string, string> = {
  consulta: 'Consulta',
  recebimento_consulta: 'Consulta',
  trat_entrada: 'Entrada do tratamento',
  recebimento_tratamento: 'Parcela do tratamento',
};

export function linhasDoCaixa(c: CaixaDoPaciente): Linha[] {
  const linhas: Linha[] = [];
  if (!c.pagamentos.length) linhas.push({ rotulo: 'Últimos pagamentos', texto: 'Nenhum pagamento ligado ao cadastro no Caixa', tom: 'neutro' });
  c.pagamentos.slice(0, 3).forEach((p, i) => {
    const dia = /^\d{4}-(\d{2})-(\d{2})/.exec(p.data);
    const quando = dia ? `${dia[2]}/${dia[1]}` : p.data;
    const forma = p.forma ? FORMAS[p.forma.toLowerCase()] ?? p.forma : null;
    const motivo = p.categoria ? MOTIVOS[p.categoria] ?? null : null;
    linhas.push({ rotulo: i === 0 ? 'Últimos pagamentos' : '', texto: [quando, reais(p.valor), forma, motivo].filter(Boolean).join(' · '), tom: 'neutro' });
  });
  const a = c.abertos;
  linhas.push(
    a.quantidade > 0
      ? { rotulo: 'Boletos em aberto', texto: `${plural(a.quantidade, 'boleto', 'boletos')} · ${reais(a.valor)}${a.vencidos > 0 ? ` · ${plural(a.vencidos, 'vencido', 'vencidos')}` : ''}`, tom: 'atencao' }
      : { rotulo: 'Boletos em aberto', texto: 'Nenhum', tom: 'ok' },
  );
  return linhas;
}

// ── nome ─────────────────────────────────────────────────────────────────────────────────

const LIGACOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

export function palavrasDoNome(nome: string | null | undefined): string[] {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !LIGACOES.has(t));
}

/** O nome como a busca da franquia aguenta: sem acento, emoji nem sinal (a franquia responde erro 500 a nome com caractere fora do ASCII). Mantém maiúsculas e minúsculas. */
export function nomeParaBusca(nome: string | null | undefined): string {
  return String(nome ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** O nome da conversa é um nome de verdade (e não só número, emoji ou «Lead 23»)? */
export function nomeUsavel(nome: string | null | undefined): boolean {
  const t = palavrasDoNome(nome).filter((x) => x !== 'lead');
  return t.length >= 1 && t.join('').length >= 3;
}

/** Os dois nomes têm alguma palavra em comum? (um nome só do WhatsApp, «Dona Bia», casa com «Bia Cardoso») */
export function nomesParecidos(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = new Set(palavrasDoNome(a));
  return palavrasDoNome(b).some((t) => x.has(t));
}

// ── a seção ──────────────────────────────────────────────────────────────────────────────

export interface EntradaDaSecao {
  /** o telefone da conversa, como o Chatwoot guarda («+5594…») */
  telefone: string | null | undefined;
  /** o nome do contato no Chatwoot */
  nomeDoContato: string | null | undefined;
  fuso: string;
}

export interface MesmoTelefone {
  (a: string, b: string): boolean;
}

/** Mesmo número? O critério da Ponte (`mesmoTelefoneCompleto`): os dois com DDD, mesmo DDD e mesmos 8 últimos dígitos; com ou sem o 55, com ou sem o nono dígito. Cadastro salvo sem o 55 também vale. */
export const mesmoNumero: MesmoTelefone = (a, b) => mesmoTelefoneCompleto(a, b);

/** Por que a leitura terminou assim: código fixo (nunca telefone, nome nem id), para o log contar em produção. */
export interface RegistroDaSecao {
  estado: SecaoPaciente['estado'];
  motivo: string;
  /** só em `achou`: a busca por nome confirmou o cadastro (a checagem de «mais de uma pessoa neste telefone» foi feita de verdade) */
  conferido?: boolean;
  /** só em `achou` */
  caixaLeitura?: 'ok' | 'timeout' | 'erro';
}

/** `timeout` (o teto de `comTimeout`) ou `erro`: só a classe, nunca a mensagem (ela pode trazer URL com nome). */
export function causaDoErro(e: unknown): 'timeout' | 'erro' {
  return e instanceof Error && /^timeout de \d+ ms$/.test(e.message) ? 'timeout' : 'erro';
}

const AVISO_NOME_DIFERENTE = 'O nome do cadastro é diferente do nome desta conversa. Confira se é a mesma pessoa.';
const AVISO_NOME_INUTILIZAVEL = 'O nome desta conversa não é um nome de verdade, então não deu para conferir se este telefone tem mais de um cadastro na clínica. Confirme o nome com a pessoa antes de usar estes dados.';
const AVISO_NAO_CONFIRMOU = 'Este telefone pode estar em mais de um cadastro na clínica e a busca pelo nome desta conversa não confirmou. Confirme o nome com a pessoa antes de usar estes dados.';
/** Quantos cadastros a busca por nome pede à franquia. Lista que chegou cheia pode ter ficado sem o segundo cadastro: não vale como checagem. */
export const LIMITE_DA_BUSCA_POR_NOME = 30;

const CAIXA_INDISPONIVEL: Linha[] = [{ rotulo: 'Pagamentos', texto: 'Não consegui ler agora. Tente de novo daqui a pouco.', tom: 'atencao' }];

/** O instante do atendimento em ms; sem data (ou data ruim) vai para o fim da ordem (`semData`), nunca vira NaN dentro de um `sort`. */
export function msDe(c: Pick<ConsultaResumo, 'quando'>, semData: number): number {
  const t = c.quando ? Date.parse(c.quando) : NaN;
  return Number.isFinite(t) ? t : semData;
}

export function linhasDaFicha(f: FichaDaFranquia, agora: Date, fuso: string): Linha[] {
  // desmarcado nunca foi atendimento, e remarcado que já passou é horário que foi movido: nenhum dos dois é «o último atendimento» nem entra na conta
  const reais = f.schedules.filter((x) => {
    if (x.idStatus === SPINE_STATUS.DESMARCADO) return false;
    const t = x.dateAttendanceUtc ? Date.parse(x.dateAttendanceUtc) : NaN;
    return !(x.idStatus === SPINE_STATUS.REMARCADO && Number.isFinite(t) && t <= agora.getTime());
  });
  const a = resumoDaAgenda(reais, agora);
  const linhas: Linha[] = [];

  // próximo: o mais cedo entre a avaliação/retorno e a sessão que ainda estão de pé
  const proximos = [
    a.proximaConsulta ? { c: a.proximaConsulta, sessao: false } : null,
    a.proximaSessao ? { c: a.proximaSessao, sessao: true } : null,
  ].filter((x): x is { c: ConsultaResumo; sessao: boolean } => !!x).sort((p, q) => msDe(p.c, Infinity) - msDe(q.c, Infinity));
  linhas.push(proximos[0] ? linhaDoAtendimento('Próximo atendimento', proximos[0].c, proximos[0].sessao, fuso) : { rotulo: 'Próximo atendimento', texto: 'Nenhum marcado', tom: 'neutro' });

  // último: o mais recente que já passou, entre avaliação/retorno e sessão
  const passados = [
    a.ultimaConsulta ? { c: a.ultimaConsulta, sessao: false } : null,
    a.ultimaSessao ? { c: a.ultimaSessao, sessao: true } : null,
  ].filter((x): x is { c: ConsultaResumo; sessao: boolean } => !!x).sort((p, q) => msDe(q.c, -Infinity) - msDe(p.c, -Infinity));
  if (passados[0]) linhas.push(linhaDoAtendimento('Último atendimento', passados[0].c, passados[0].sessao, fuso));

  const t = tratamentoDaFicha(f.treatments);
  linhas.push(
    t
      ? { rotulo: 'Tratamento', texto: [t.nome ?? 'Tratamento sem nome', t.situacao].filter(Boolean).join(' · '), tom: t.idStatus === 45 ? 'ok' : 'neutro' }
      : { rotulo: 'Tratamento', texto: 'Nenhum tratamento fechado', tom: 'neutro' },
  );

  const s = a.sessoes;
  const total = s.realizadas + s.faltas + s.futuras;
  const partes = [plural(s.realizadas, 'feita', 'feitas'), plural(s.futuras, 'marcada', 'marcadas'), s.faltas ? plural(s.faltas, 'falta', 'faltas') : ''].filter(Boolean);
  // a ficha não separa as sessões por tratamento: com mais de um tratamento, o número é de todos juntos
  linhas.push({ rotulo: 'Sessões', texto: total === 0 ? 'Nenhuma sessão ainda' : `${partes.join(' · ')}${f.treatments.length > 1 ? ' (de todos os tratamentos)' : ''}`, tom: 'neutro' });
  return linhas;
}

export interface DepsDaSecao {
  franquia: PortaDaFranquia;
  caixa: PortaDoCaixa;
  agora?: () => Date;
  /** só para teste: troca a comparação de telefone */
  mesmo?: MesmoTelefone;
  /** chamada UMA vez por leitura, com o estado e o motivo (para o log); uma falha aqui nunca derruba a resposta */
  registrar?: (r: RegistroDaSecao) => void;
}

export async function montarSecaoPaciente(deps: DepsDaSecao, e: EntradaDaSecao): Promise<SecaoPaciente> {
  const mesmo = deps.mesmo ?? mesmoNumero;
  const fim = <T extends SecaoPaciente>(s: T, motivo: string, extra: Partial<RegistroDaSecao> = {}): T => {
    try {
      deps.registrar?.({ estado: s.estado, motivo, ...extra });
    } catch {
      // o log nunca derruba a resposta
    }
    return s;
  };
  const tel = String(e.telefone ?? '').replace(/[^\d]/g, '');
  if (tel.length < 10) return fim({ estado: 'sem_telefone' }, 'telefone_curto_ou_ausente');
  if (!deps.franquia.conectada()) return fim({ estado: 'sem_franquia' }, 'unidade_sem_franquia');

  const achado = await deps.franquia.porTelefone(tel);
  if (achado.tipo === 'indisponivel') return fim({ estado: 'indisponivel' }, achado.motivo ? `indice_${achado.motivo}` : 'indice_indisponivel');
  if (achado.tipo === 'nao_paciente') return fim({ estado: 'nao_paciente' }, 'indice_sem_paciente');

  let ficha: FichaDaFranquia | null;
  try {
    ficha = await deps.franquia.ficha(achado.idClient);
  } catch (err) {
    return fim({ estado: 'indisponivel' }, `ficha_${causaDoErro(err)}`);
  }
  if (!ficha) return fim({ estado: 'indisponivel' }, 'ficha_nao_veio');

  const fichas = new Map<number, FichaDaFranquia>();
  // o índice usa só 8 dígitos: confere o telefone INTEIRO antes de mostrar qualquer dado
  const casa = ficha.whatsapp ? mesmo(ficha.whatsapp, tel) : false;
  if (casa) fichas.set(ficha.idClient, ficha);

  // outro cadastro com o MESMO telefone (mãe e filha no mesmo WhatsApp): só a busca por nome acha o segundo
  const nomes = new Map<number, string | null>();
  if (casa) nomes.set(ficha.idClient, ficha.name);
  const buscaPorNome = nomeUsavel(e.nomeDoContato);
  let achados: Awaited<ReturnType<PortaDaFranquia['porNome']>> = null;
  if (buscaPorNome) {
    let causa = 'sem_resposta';
    try {
      achados = await deps.franquia.porNome(nomeParaBusca(e.nomeDoContato));
    } catch (err) {
      achados = null;
      causa = causaDoErro(err);
    }
    // a busca é a ÚNICA checagem de «duas pessoas neste telefone»: sem ela, nem «não é paciente» nem dado — «não consegui ler» (e não fica guardado)
    if (achados === null) return fim({ estado: 'indisponivel' }, `busca_nome_${causa}`);
    for (const x of achados) if (x.whatsapp && mesmo(x.whatsapp, tel) && !nomes.has(x.idClient)) nomes.set(x.idClient, x.nome);
  }

  if (nomes.size === 0) {
    // o telefone do cadastro não é o desta conversa. Sem número ou sem DDD NÃO prova nada (pode ser o mesmo telefone mal digitado): não afirma «não é paciente».
    // Mesmo com o número completo e o DDD diferente: os mesmos 8 dígitos quase sempre são a mesma pessoa com o DDD digitado errado, e o índice guarda só o cadastro MAIS ANTIGO de cada final,
    // então o cadastro certo pode estar escondido. Também não afirma nada. «Não é paciente» só com o telefone fora do índice (`indice_sem_paciente`).
    if (!ficha.whatsapp) return fim({ estado: 'nao_conferido' }, 'cadastro_sem_telefone');
    if (!telefoneCompleto(ficha.whatsapp)) return fim({ estado: 'nao_conferido' }, 'cadastro_sem_ddd');
    return fim({ estado: 'nao_conferido' }, 'telefone_do_cadastro_difere');
  }
  if (nomes.size > 1) {
    const lista = [...new Set([...nomes.values()].map((n) => (n ?? 'Cadastro sem nome').trim()))].slice(0, 6);
    return fim({ estado: 'varios', nomes: lista }, 'varios_cadastros');
  }

  const [idUnico] = [...nomes.keys()];
  let alvo = fichas.get(idUnico!);
  if (!alvo) {
    // veio só pela busca por nome (o índice apontou para outro cadastro com o mesmo final de telefone): lê a ficha dele
    let causa = 'nao_veio';
    try {
      alvo = (await deps.franquia.ficha(idUnico!)) ?? undefined;
    } catch (err) {
      alvo = undefined;
      causa = causaDoErro(err);
    }
    if (!alvo) return fim({ estado: 'indisponivel' }, `ficha_do_achado_por_nome_${causa}`);
  }

  // a checagem de «mais de uma pessoa neste telefone» só vale quando a busca por nome rodou E trouxe de volta este mesmo cadastro com o telefone inteiro igual
  // (lista que chegou no limite pode ter ficado sem o segundo cadastro: nome comum, como «Maria», não confirma nada)
  const conferido = buscaPorNome && (achados ?? []).length < LIMITE_DA_BUSCA_POR_NOME && (achados ?? []).some((x) => x.idClient === alvo!.idClient && !!x.whatsapp && mesmo(x.whatsapp, tel));

  const agora = (deps.agora ?? (() => new Date()))();
  const linhas = linhasDaFicha(alvo, agora, e.fuso);
  let pagamentos: { estado: 'ok' | 'indisponivel'; linhas: Linha[] };
  let caixaLeitura: NonNullable<RegistroDaSecao['caixaLeitura']> = 'ok';
  try {
    pagamentos = { estado: 'ok', linhas: linhasDoCaixa(await deps.caixa.doPaciente(alvo.idClient)) };
  } catch (err) {
    caixaLeitura = causaDoErro(err);
    pagamentos = { estado: 'indisponivel', linhas: CAIXA_INDISPONIVEL };
  }
  const avisoNome = buscaPorNome && alvo.name && !nomesParecidos(e.nomeDoContato, alvo.name) ? AVISO_NOME_DIFERENTE : null;
  const aviso = [avisoNome, conferido ? null : buscaPorNome ? AVISO_NAO_CONFIRMOU : AVISO_NOME_INUTILIZAVEL].filter(Boolean).join(' ') || null;
  return fim({ estado: 'achou', nome: alvo.name?.trim() || 'Paciente sem nome no cadastro', aviso, linhas, pagamentos }, conferido ? 'achado_conferido' : buscaPorNome ? 'achado_busca_nao_confirmou' : 'achado_nome_inutilizavel', { conferido, caixaLeitura });
}
