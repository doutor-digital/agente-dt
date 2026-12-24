/**
 * Motor do «Checklist da clínica»: junta o catálogo (itens.ts), o que dá para CONFERIR SOZINHO no banco do agente
 * (verificadores, só leitura), as marcações manuais da equipe e o prazo derivado da data de entrega.
 *
 * Puro: não toca em banco nem em relógio. Quem lê o banco é `fonte-prisma.ts` (monta a `LeituraDaUnidade`); o teste monta a leitura na mão.
 * Nunca devolve segredo, token ou telefone na prova: só «token presente», contagens e datas.
 */
import { ITENS, type ItemDoChecklist, type Quando, type Quem, type VerificadorId } from './itens.js';

export type StatusDoItem = 'feito' | 'falta' | 'nao_se_aplica' | 'sem_dado';
export type EstadoDaChave = 'ligado' | 'seco' | 'desligado';
export type StatusManual = 'feito' | 'nao_se_aplica' | 'falta';

export interface Marcacao {
  itemId: string;
  status: StatusManual;
  obs: string | null;
  marcadoPor: string;
  marcadoEm: Date;
}

/** Tudo que o banco do agente sabe da unidade — já reduzido a fatos (sem segredo). */
export interface LeituraDaUnidade {
  unidade: { id: string; slug: string; nome: string };
  enderecoPreenchido: boolean;
  mapaPreenchido: boolean;
  fuso: string | null;
  agenda: { ligada: boolean; tokenPresente: boolean };
  /** Grade de atendimento: `configurada` = difere da fábrica (08–18, seg–sex, almoço 12–13) ou tem horário por dia; `resumo` descreve o que vale. */
  grade: { configurada: boolean; resumo: string };
  /** Do `dados_modelos` da conta do CRM, em reais (null = vazio). */
  preco: { valor: number | null; comSinal: number | null };
  exigeSinal: boolean;
  chatwoot: null | {
    contaId: number | null;
    celularDaUnidade: boolean;
    caixasOficiais: number;
    caixasNaoOficiais: number;
    numeroKapsoVinculado: boolean;
    wabaVinculada: boolean;
  };
  bloqueios: { total: number; ultimoCriadoEm: Date | null; diasInteirosAFrente: number; proximoDiaInteiro: string | null };
  baseIa: { entradas: number };
  chaves: { ia: EstadoDaChave; agenda: EstadoDaChave; travaPreco: EstadoDaChave };
  iaMensagens7d: number;
}

export interface ResultadoDoVerificador {
  status: StatusDoItem;
  prova: string;
}

export const MIN_BASE_IA = 10;
export const TABELA_UNICA = { valor: 350, comSinal: 250 } as const;

const FUSO_BR = 'America/Sao_Paulo';

/** «23/12 18:02» no horário de Brasília. */
export function dataHoraBr(d: Date): string {
  const p = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO_BR, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('day')}/${g('month')} ${g('hour')}:${g('minute')}`;
}

/** «2026-12-23» → «23/12». */
function diaBr(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** A data de hoje no fuso de Brasília, como AAAA-MM-DD. */
export function hojeBr(agora: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_BR, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
  return p;
}

const plural = (n: number, um: string, varios: string) => (n === 1 ? `${n} ${um}` : `${n} ${varios}`);

const sim = (prova: string): ResultadoDoVerificador => ({ status: 'feito', prova });
const nao = (prova: string): ResultadoDoVerificador => ({ status: 'falta', prova });

function chave(estado: EstadoDaChave, ligadoProva: string, nome: string): ResultadoDoVerificador {
  if (estado === 'ligado') return sim(ligadoProva);
  if (estado === 'seco') return nao(`${nome} está em «só no papel» (seco): falta ligar`);
  // «a IA» é feminino; «o robô» masculino — a prova é lida pelo João, tem de soar certo.
  return nao(`${nome} está ${/^a /i.test(nome) ? 'desligada' : 'desligado'}`);
}

const VERIFICADORES: Record<VerificadorId, (l: LeituraDaUnidade) => ResultadoDoVerificador> = {
  conta_crm: (l) => {
    const c = l.chatwoot;
    if (!c) return nao('a unidade ainda não tem conta no CRM (sem registro em unit_chatwoot)');
    if (c.contaId === null) return { status: 'sem_dado', prova: 'usa a conta do ambiente (não é conta própria): conferir à mão' };
    if (!c.celularDaUnidade) return nao(`conta ${c.contaId} criada, mas falta o usuário «📱 Celular da unidade»`);
    return sim(`conta própria ${c.contaId}, usuário «Celular da unidade» definido`);
  },
  unidade_endereco_mapa: (l) => {
    const falta = [!l.enderecoPreenchido && 'endereço', !l.mapaPreenchido && 'link do mapa', !l.fuso && 'fuso'].filter(Boolean);
    if (falta.length) return nao(`falta: ${falta.join(', ')}`);
    return sim(`endereço, mapa e fuso (${l.fuso}) preenchidos`);
  },
  grade_horario: (l) =>
    l.grade.configurada ? sim(`grade definida: ${l.grade.resumo}`) : nao(`ainda no padrão de fábrica (${l.grade.resumo}): sem grade da clínica`),
  preco: (l) => {
    const { valor, comSinal } = l.preco;
    if (valor === null && comSinal === null) return nao('sem valor da consulta na conta do CRM');
    if (valor === TABELA_UNICA.valor && comSinal === TABELA_UNICA.comSinal) return sim(`R$ ${valor} / R$ ${comSinal} com sinal = tabela única da rede`);
    return { status: 'sem_dado', prova: `R$ ${valor ?? '—'} / R$ ${comSinal ?? '—'} com sinal fora da tabela única (${TABELA_UNICA.valor}/${TABELA_UNICA.comSinal}): conferir se é o plano da cidade` };
  },
  caixa_oficial: (l) => {
    const c = l.chatwoot;
    if (!c || c.caixasOficiais === 0) return nao('nenhuma caixa oficial (WhatsApp via Kapso) cadastrada no CRM');
    const falta = [!c.numeroKapsoVinculado && 'número Kapso', !c.wabaVinculada && 'WABA'].filter(Boolean);
    if (falta.length) return nao(`${plural(c.caixasOficiais, 'caixa oficial', 'caixas oficiais')}, mas falta vincular: ${falta.join(', ')}`);
    return sim(`${plural(c.caixasOficiais, 'caixa oficial', 'caixas oficiais')} com número e WABA vinculados`);
  },
  agenda_ligada: (l) => {
    if (l.agenda.ligada && l.agenda.tokenPresente) return sim('token presente, agenda ligada');
    if (l.agenda.tokenPresente) return nao('token presente, mas a agenda está desligada');
    return nao('sem token da agenda');
  },
  agenda_bloqueios: (l) => {
    const b = l.bloqueios;
    if (b.total === 0) return nao('nenhum bloqueio sincronizado no banco');
    return sim(`${plural(b.total, 'bloqueio', 'bloqueios')}${b.ultimoCriadoEm ? `, último ${dataHoraBr(b.ultimoCriadoEm)}` : ''}`);
  },
  agenda_dias_fechados: (l) => {
    const b = l.bloqueios;
    if (b.diasInteirosAFrente === 0) return nao('nenhum dia inteiro bloqueado de hoje em diante (recesso/feriados)');
    return sim(`${plural(b.diasInteirosAFrente, 'dia inteiro bloqueado', 'dias inteiros bloqueados')} de hoje em diante${b.proximoDiaInteiro ? `, o próximo ${diaBr(b.proximoDiaInteiro)}` : ''}`);
  },
  agenda_robo: (l) => chave(l.chaves.agenda, 'robô da agenda (chatwoot-agenda) ligado', 'o robô da agenda'),
  base_ia: (l) => {
    const n = l.baseIa.entradas;
    if (n >= MIN_BASE_IA) return sim(`${plural(n, 'item', 'itens')} na base da IA`);
    return nao(n === 0 ? 'base da IA vazia' : `só ${plural(n, 'item', 'itens')} na base da IA (mínimo ${MIN_BASE_IA})`);
  },
  trava_preco: (l) => chave(l.chaves.travaPreco, 'trava do preço ligada (a resposta do preço na 1ª fala se prova na bateria, item 8.6)', 'a trava do preço'),
  sinal: (l) =>
    l.exigeSinal
      ? { status: 'sem_dado', prova: 'a unidade exige sinal no banco; a cobrança ainda depende da decisão do João (não implementada)' }
      : { status: 'nao_se_aplica', prova: 'a unidade não exige sinal no banco' },
  ia_ligada: (l) => {
    if (l.chaves.ia === 'ligado') {
      return l.iaMensagens7d > 0
        ? sim(`IA ligada, ${plural(l.iaMensagens7d, 'mensagem', 'mensagens')} nos últimos 7 dias`)
        : nao('IA ligada, mas 0 mensagens da IA nos últimos 7 dias');
    }
    return chave(l.chaves.ia, '', 'a IA');
  },
};

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** «R$ 350,00» | 350 | «350» → 350. Qualquer outra coisa → null. */
export function moedaEmReais(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const limpo = v.replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(limpo);
  return limpo !== '' && Number.isFinite(n) ? n : null;
}

export function resumoDaGrade(u: { spineAgendaStart: string; spineAgendaEnd: string; spineLunchStart: string | null; spineLunchEnd: string | null; spineAgendaDays: number[]; spineDayHours: unknown }): { configurada: boolean; resumo: string } {
  const dias = [...u.spineAgendaDays].sort((a, b) => a - b);
  const porDia = u.spineDayHours && typeof u.spineDayHours === 'object' && !Array.isArray(u.spineDayHours) ? Object.keys(u.spineDayHours as object) : [];
  const fabrica = u.spineAgendaStart === '08:00' && u.spineAgendaEnd === '18:00' && u.spineLunchStart === '12:00' && u.spineLunchEnd === '13:00' && dias.join(',') === '1,2,3,4,5';
  const nomes = dias.map((d) => DIAS[d] ?? String(d)).join('/');
  const extra = porDia.length ? ` + horário próprio em ${porDia.map((d) => DIAS[Number(d)] ?? d).join('/')}` : '';
  return { configurada: !fabrica || porDia.length > 0, resumo: `${nomes || 'nenhum dia'} ${u.spineAgendaStart}–${u.spineAgendaEnd}${extra}` };
}

// --- prazo ------------------------------------------------------------------------------------------------------------------

const OFFSET_DO_QUANDO: Record<Quando, number> = { 'D-15': -15, 'semana 1': -8, 'semana 2': -1, entrega: 0, treinamento: 0 };

export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(a, m - 1, d + dias));
  return t.toISOString().slice(0, 10);
}

/** Prazo do item para uma data de entrega D (AAAA-MM-DD). Sem data de entrega não há prazo. */
export function prazoDoItem(item: Pick<ItemDoChecklist, 'quando' | 'prazoExtraDias'>, dataEntrega: string | null): string | null {
  if (!dataEntrega) return null;
  return somarDias(dataEntrega, OFFSET_DO_QUANDO[item.quando] + (item.prazoExtraDias ?? 0));
}

// --- saída --------------------------------------------------------------------------------------------------------------------

export interface ItemConferido {
  id: string;
  bloco: number;
  blocoNome: string;
  titulo: string;
  quem: Quem[];
  quando: Quando;
  licao: string | null;
  robo: boolean;
  condicional: string | null;
  aviso: string | null;
  status: StatusDoItem;
  /** O item pode ser marcado à mão (não tem verificador que decida sozinho). */
  manual: boolean;
  prova: string;
  prazo: string | null;
  vencido: boolean;
  obs: string | null;
  marcadoPor: string | null;
  marcadoEm: string | null;
}

export interface BlocoConferido {
  bloco: number;
  nome: string;
  itens: ItemConferido[];
}

export interface ChecklistConferido {
  unidade: { slug: string; nome: string };
  dataEntrega: string | null;
  hoje: string;
  faltam: number;
  proximoVencido: ItemConferido | null;
  /** Avisos para a tela (ex.: as marcações à mão não puderam ser lidas). */
  avisos: string[];
  blocos: BlocoConferido[];
}

const PENDENTE = (s: StatusDoItem) => s === 'falta' || s === 'sem_dado';

function conferirItem(item: ItemDoChecklist, l: LeituraDaUnidade, marca: Marcacao | undefined, dataEntrega: string | null, hoje: string): ItemConferido {
  let status: StatusDoItem;
  let prova: string;
  let autoSemDado = false;
  if (item.auto) {
    const r = VERIFICADORES[item.auto](l);
    status = r.status;
    prova = r.prova;
    autoSemDado = r.status === 'sem_dado';
  } else if (item.robo) {
    status = 'sem_dado';
    prova = `conferir à mão: ${item.conferirNa ?? 'sem fonte no banco do agente'}`;
    autoSemDado = true;
  } else {
    status = 'falta';
    prova = 'sem marcação';
  }

  let marcadoPor: string | null = null;
  let marcadoEm: string | null = null;
  let obs: string | null = null;
  const manualDecide = !item.auto || autoSemDado;
  if (marca) {
    if (manualDecide && marca.status !== 'falta') {
      status = marca.status;
      prova = `marcado por ${marca.marcadoPor} em ${dataHoraBr(marca.marcadoEm)}`;
      marcadoPor = marca.marcadoPor;
      marcadoEm = marca.marcadoEm.toISOString();
      obs = marca.obs;
    } else if (!manualDecide && marca.status !== 'falta') {
      // a conferência automática tem dado e vence: mostra a divergência em vez de esconder
      if (marca.status !== status) prova = `${prova} (${marca.marcadoPor} marcou «${marca.status === 'feito' ? 'feito' : 'não se aplica'}» à mão, mas a conferência automática manda)`;
    }
  }

  const prazo = prazoDoItem(item, dataEntrega);
  return {
    id: item.id,
    bloco: item.bloco,
    blocoNome: item.blocoNome,
    titulo: item.titulo,
    quem: item.quem,
    quando: item.quando,
    licao: item.licao ?? null,
    robo: item.robo,
    condicional: item.condicional ?? null,
    aviso: item.aviso ?? null,
    status,
    manual: manualDecide,
    prova,
    prazo,
    vencido: prazo !== null && prazo < hoje && PENDENTE(status),
    obs,
    marcadoPor,
    marcadoEm,
  };
}

/** O mais atrasado entre os vencidos; sem vencido, o próximo a vencer; sem data de entrega, o primeiro da ordem do checklist. */
export function escolherProximo(itens: ItemConferido[]): ItemConferido | null {
  const pend = itens.filter((i) => PENDENTE(i.status));
  if (pend.length === 0) return null;
  const ordem = new Map(itens.map((i, n) => [i.id, n] as const));
  const porPrazo = (a: ItemConferido, b: ItemConferido) => (a.prazo ?? '9999').localeCompare(b.prazo ?? '9999') || ordem.get(a.id)! - ordem.get(b.id)!;
  const vencidos = pend.filter((i) => i.vencido).sort(porPrazo);
  if (vencidos[0]) return vencidos[0];
  // 8.5 «condicional» sem dado não é o próximo passo do dia a dia: só entra se for o único que sobrou
  const normais = pend.filter((i) => !i.condicional);
  return [...(normais.length ? normais : pend)].sort(porPrazo)[0] ?? null;
}

export function conferirChecklist(
  leitura: LeituraDaUnidade,
  o: { dataEntrega: string | null; marcacoes: readonly Marcacao[]; hoje?: string; itens?: readonly ItemDoChecklist[]; avisos?: string[] },
): ChecklistConferido {
  const hoje = o.hoje ?? hojeBr();
  const marcas = new Map(o.marcacoes.map((m) => [m.itemId, m] as const));
  const todos = (o.itens ?? ITENS).map((i) => conferirItem(i, leitura, marcas.get(i.id), o.dataEntrega, hoje));
  const blocos: BlocoConferido[] = [];
  for (const it of todos) {
    let b = blocos.find((x) => x.bloco === it.bloco);
    if (!b) blocos.push((b = { bloco: it.bloco, nome: it.blocoNome, itens: [] }));
    b.itens.push(it);
  }
  return {
    unidade: { slug: leitura.unidade.slug, nome: leitura.unidade.nome },
    dataEntrega: o.dataEntrega,
    hoje,
    faltam: todos.filter((i) => PENDENTE(i.status)).length,
    proximoVencido: escolherProximo(todos),
    avisos: o.avisos ?? [],
    blocos,
  };
}
