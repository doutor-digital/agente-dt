/**
 * «Resultados do mês» por fisioterapeuta (aba Resultados da tela /agente/:slug). Função PURA: recebe a agenda e os tratamentos que a
 * franquia devolveu e conta, por fisioterapeuta: avaliações (atendidas, não compareceu, desmarcado), protocolos fechados e a % de fechamento.
 *
 * As regras (pedido da dona de Boituva, Cerquilho e Capivari, 30/11/2026; medidas em Boituva/nov):
 *  - AVALIAÇÃO = consulta da agenda, pela DATA DA CONSULTA, cuja categoria se chama «AVALIAÇÃO». O id da categoria muda de unidade para
 *    unidade, por isso o casamento é pelo NOME. «REAVALIAÇÃO» não conta (é outra categoria, com outro nome).
 *  - PROTOCOLO = tratamento CRIADO no mês, na conta de QUEM AVALIOU o paciente (regra da gestora, 10/12/2026: «sempre quem avalia é responsável pelo
 *    fechamento»): a fisio da ÚLTIMA avaliação ATENDIDA do paciente com data <= o dia da criação do tratamento (pode ser de meses antes). Sem
 *    avaliação atendida até lá, ou sem conseguir ler a ficha, vale o `staffName` do tratamento (em Capivari ele é quem FICA com as sessões, que
 *    nem sempre é quem avaliou). Quem decide é `fisioDaAvaliacao`; a leitura das fichas é de `resultados.ts`; `origem` guarda de onde veio.
 *  - % DE FECHAMENTO = protocolos ÷ avaliações atendidas (não ÷ agendadas: quem faltou ou desmarcou não teve avaliação para fechar).
 *  - O nome vem diferente nas duas fontes («DR. WILIAN DIAS LEÃO» na agenda, «WILIAN LEÃO» no tratamento): tira o DR./DRA., ignora acento e
 *    caixa e casa pelo PRIMEIRO + ÚLTIMO nome. O que não casa aparece numa linha própria — nada some da conta.
 */
import { paraLocal } from '../franquia-mcp/normalizar.js';
import { compareceu, naoCompareceu, normalizarNome } from './funil.js';

export interface AgendaDoMes {
  /** `physicalTherapist` da agenda; vazio = a franquia não disse quem atendeu */
  fisio: string | null;
  /** `categoryName` */
  categoria: string;
  /** dia da consulta no fuso da unidade, AAAA-MM-DD */
  dia: string;
  status: string;
  idStatus?: number | null;
}

/** De onde veio a fisio do protocolo: da avaliação do paciente ou do cadastro do tratamento (`staffName`). */
export type OrigemDoProtocolo = 'avaliacao' | 'cadastro';

export interface TratamentoDoMes {
  /** a fisio em cuja conta o protocolo cai (já resolvida por `resultados.ts`; sem resolver, é o `staffName`) */
  fisio: string | null;
  /** dia de criação no fuso da unidade, AAAA-MM-DD */
  criado: string;
  /** `idClient` do paciente na franquia (para ler a ficha e achar a avaliação) */
  idClient?: number | null;
  /** `staffName` do tratamento, como está no cadastro */
  fisioDoCadastro?: string | null;
  /** de onde veio `fisio`; vazio = nunca resolvido (vale o cadastro) */
  origem?: OrigemDoProtocolo;
}

/** Uma consulta da ficha do paciente, no que a regra precisa. */
export interface ConsultaDaFicha {
  fisio: string | null;
  categoria: string;
  /** data e hora local da unidade, AAAA-MM-DDTHH:mm:ss (para desempatar o mesmo dia) */
  quando: string;
  status: string;
  idStatus?: number | null;
}

export interface Avaliacoes {
  /** todas as avaliações da agenda no mês, de qualquer status */
  total: number;
  atendidas: number;
  naoCompareceu: number;
  desmarcado: number;
  /** o resto, qualquer outra situação: agendada, confirmada, remarcada, cancelada… (nem atendida, nem falta, nem desmarcada) */
  outras: number;
}

export interface LinhaDoFisio {
  nome: string;
  avaliacoes: Avaliacoes;
  protocolos: number;
  /** protocolos ÷ avaliações atendidas, em %, com uma casa; `null` quando não houve avaliação atendida */
  fechamentoPct: number | null;
  /** linha de quem a franquia não identificou (agenda ou tratamento sem nome) */
  semNome?: boolean;
  /** só tem protocolo: o nome do tratamento não casou com nenhuma fisio da agenda (ou ela não avaliou no mês) */
  soProtocolo?: boolean;
}

export interface ResultadoPorFisio {
  linhas: LinhaDoFisio[];
  total: LinhaDoFisio;
  /** nomes de categoria da agenda que contaram como avaliação (normalmente só «AVALIAÇÃO») */
  categoriasContadas: string[];
  /** categorias com «avalia» no nome que NÃO entraram (ex.: «REAVALIAÇÃO», «AVALIAÇÃO INICIAL»), com a quantidade; `resultados.ts` põe na tela as que não são REAVALIAÇÃO */
  categoriasDeFora: Record<string, number>;
  /** linhas em que o primeiro+último nome juntou nomes que parecem ser de pessoas diferentes («ANA PAULA SILVA» e «ANA CLARA SILVA»): a tela avisa */
  linhasComNomeAmbiguo: string[];
  /** quantos protocolos do mês vieram de cada fonte (a avaliação do paciente × o cadastro do tratamento): dá para conferir a regra */
  protocolosPorOrigem: Record<OrigemDoProtocolo, number>;
}

const TITULOS = new Set(['dr', 'dra', 'dres', 'drs', 'doutor', 'doutora', 'fisio', 'fisioterapeuta', 'prof', 'profa']);
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** Palavras do nome sem o título (DR./DRA.), sem acento e em minúsculas. */
function palavras(nome: string | null | undefined): string[] {
  const todas = normalizarNome(nome).split(' ').filter(Boolean);
  while (todas.length > 1 && TITULOS.has(todas[0]!)) todas.shift();
  return todas;
}

/**
 * A chave que casa a agenda com o tratamento: primeiro + último nome («DRA. RITHIELLI VITORIA SILVA LEITE» e «RITHIELLI LEITE» →
 * `rithielli leite`). Partículas (de, da, dos) não contam como último nome. Nome de uma palavra só vira a própria palavra.
 */
export function chaveDoNome(nome: string | null | undefined): string {
  const p = palavras(nome).filter((x) => !PARTICULAS.has(x));
  if (!p.length) return '';
  return p.length === 1 ? p[0]! : `${p[0]} ${p[p.length - 1]}`;
}

/**
 * Tira os títulos do começo do nome CRU, uma palavra inteira por vez («DR. WILIAN» → «WILIAN»; «DRÁUZIO VARELLA» fica como está: «DRÁUZIO» não é um
 * título). Nada de regex com `\b` aqui: com letra acentuada ela enxerga «DR» como palavra e cortava o começo de «DRÁUZIO».
 */
function semTitulos(cru: string): string {
  let t = cru.replace(/\s+/g, ' ').trim();
  for (;;) {
    const m = /^([^\s.]+)\.?\s*(.*)$/u.exec(t);
    if (!m || !m[2] || !TITULOS.has(normalizarNome(m[1]))) return t;
    t = m[2];
  }
}

/** Como o nome aparece na tela: sem DR./DRA., sem espaço sobrando, com inicial maiúscula («Wilian Dias Leão»). */
export function nomeParaMostrar(nome: string | null | undefined): string {
  return semTitulos(String(nome ?? ''))
    .toLocaleLowerCase('pt-BR')
    .split(' ')
    .map((w, i) => (i > 0 && PARTICULAS.has(w) ? w : w.charAt(0).toLocaleUpperCase('pt-BR') + w.slice(1)))
    .join(' ');
}

const zerado = (): Avaliacoes => ({ total: 0, atendidas: 0, naoCompareceu: 0, desmarcado: 0, outras: 0 });
const STATUS_DESMARCADO = 57;

export type SituacaoDaConsulta = 'atendida' | 'naoCompareceu' | 'desmarcado' | 'outra';

/** Em que pé ficou a consulta. Pelo id da franquia (42, 40, 57) e, na falta, pelo texto do status. */
export function situacaoDaConsulta(a: { status: string; idStatus?: number | null }): SituacaoDaConsulta {
  const ag = { nomePaciente: '', dia: '', status: a.status, idStatus: a.idStatus };
  if (compareceu(ag)) return 'atendida';
  if (naoCompareceu(ag)) return 'naoCompareceu';
  if (a.idStatus === STATUS_DESMARCADO || /\bdesmarcad/.test(normalizarNome(a.status))) return 'desmarcado';
  return 'outra';
}

/** É a categoria «AVALIAÇÃO»? Pelo nome (o id muda por unidade); «REAVALIAÇÃO» é outra. */
export function ehAvaliacao(categoria: string | null | undefined): boolean {
  return normalizarNome(categoria) === 'avaliacao';
}

/**
 * A fisio da avaliação de um protocolo: quem fez a ÚLTIMA consulta de categoria «AVALIAÇÃO» ATENDIDA do paciente com data <= o dia da criação do
 * tratamento (o mesmo dia conta; avaliação marcada, não atendida, desmarcada ou DEPOIS da criação é ignorada). `null` = não há quem diga (sem
 * avaliação atendida até lá, ou a última veio sem o nome da fisio): quem chama usa o `staffName` do cadastro.
 */
export function fisioDaAvaliacao(consultas: ConsultaDaFicha[], criado: string): string | null {
  let ultima: ConsultaDaFicha | null = null;
  for (const c of consultas) {
    if (!ehAvaliacao(c.categoria) || situacaoDaConsulta(c) !== 'atendida' || c.quando.slice(0, 10) > criado) continue;
    if (!ultima || c.quando > ultima.quando) ultima = c;
  }
  const nome = String(ultima?.fisio ?? '').trim();
  return nome || null;
}

/**
 * As consultas da ficha do paciente (`GET /api/clients/:id` → `schedules`). Na ficha a categoria vem em `category` e a data em UTC
 * (`dateAttendance`); a agenda do mês usa `categoryName`. Item sem data que se entenda fica de fora.
 */
export function consultasDaFicha(ficha: unknown, fuso: string): ConsultaDaFicha[] {
  const lista = (ficha as { schedules?: unknown } | null | undefined)?.schedules;
  if (!Array.isArray(lista)) return [];
  const saida: ConsultaDaFicha[] = [];
  for (const s of lista as Array<Record<string, unknown> | null>) {
    if (!s || typeof s !== 'object') continue;
    const quando = typeof s.dateAttendanceLocal === 'string' ? s.dateAttendanceLocal : paraLocal(s.dateAttendance, fuso);
    if (!quando) continue;
    saida.push({
      fisio: typeof s.physicalTherapist === 'string' ? s.physicalTherapist : null,
      categoria: String(s.category ?? s.categoryName ?? ''),
      quando,
      status: String(s.statusName ?? ''),
      idStatus: typeof s.idStatus === 'number' ? s.idStatus : null,
    });
  }
  return saida;
}

const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

interface Grupo {
  /** os nomes que chegaram para esta pessoa, na ordem em que apareceram */
  nomes: string[];
  avaliacoes: Avaliacoes;
  protocolos: number;
}

export function contarPorFisio(e: { agenda: AgendaDoMes[]; tratamentos: TratamentoDoMes[]; inicio: string; fim: string }): ResultadoPorFisio {
  const grupos = new Map<string, Grupo>();
  const SEM_NOME = '';
  const grupoDe = (chave: string, nome: string | null | undefined): Grupo => {
    let g = grupos.get(chave);
    if (!g) grupos.set(chave, (g = { nomes: [], avaliacoes: zerado(), protocolos: 0 }));
    const n = String(nome ?? '').trim();
    if (n && !g.nomes.includes(n)) g.nomes.push(n);
    return g;
  };

  const contadas = new Set<string>();
  const deFora: Record<string, number> = {};
  const naAgenda = new Set<string>();
  for (const a of e.agenda) {
    if (a.dia < e.inicio || a.dia > e.fim) continue;
    if (!ehAvaliacao(a.categoria)) {
      if (/avalia/.test(normalizarNome(a.categoria))) deFora[a.categoria] = (deFora[a.categoria] ?? 0) + 1;
      continue;
    }
    contadas.add(a.categoria.trim());
    const chave = chaveDoNome(a.fisio) || SEM_NOME;
    if (chave) naAgenda.add(chave);
    const av = grupoDe(chave, a.fisio).avaliacoes;
    av.total++;
    const s = situacaoDaConsulta(a);
    if (s === 'atendida') av.atendidas++;
    else if (s === 'naoCompareceu') av.naoCompareceu++;
    else if (s === 'desmarcado') av.desmarcado++;
    else av.outras++;
  }

  // nome de uma palavra só no tratamento («WILIAN»): vale para a única fisio da agenda que começa assim; se houver duas, fica à parte
  const porOrigem: Record<OrigemDoProtocolo, number> = { avaliacao: 0, cadastro: 0 };
  const porPrimeiro = new Map<string, string[]>();
  for (const k of naAgenda) {
    const primeiro = k.split(' ')[0]!;
    porPrimeiro.set(primeiro, [...(porPrimeiro.get(primeiro) ?? []), k]);
  }
  for (const t of e.tratamentos) {
    if (t.criado < e.inicio || t.criado > e.fim) continue;
    let chave = chaveDoNome(t.fisio) || SEM_NOME;
    if (chave && !chave.includes(' ') && !naAgenda.has(chave)) {
      const candidatas = porPrimeiro.get(chave) ?? [];
      if (candidatas.length === 1) chave = candidatas[0]!;
    }
    const g = grupoDe(chave, t.fisio);
    g.protocolos++;
    porOrigem[t.origem ?? 'cadastro']++;
  }

  /** dois nomes que só casaram pela chave e têm palavras que um não tem do outro (nem um é a forma curta do outro) */
  const parecemDiferentes = (g: Grupo): boolean => {
    const conjuntos = g.nomes.map((n) => new Set(palavras(n).filter((x) => !PARTICULAS.has(x))));
    return conjuntos.some((a, i) => conjuntos.slice(i + 1).some((b) => ![...a].every((x) => b.has(x)) && ![...b].every((x) => a.has(x))));
  };

  const linhaDe = (chave: string, g: Grupo): LinhaDoFisio => {
    const semNome = chave === SEM_NOME;
    // o nome mais completo (o da agenda costuma ter o sobrenome inteiro)
    const melhor = [...g.nomes].sort((a, b) => b.length - a.length)[0] ?? '';
    return {
      nome: semNome ? 'Sem nome na franquia' : nomeParaMostrar(melhor),
      avaliacoes: g.avaliacoes,
      protocolos: g.protocolos,
      fechamentoPct: pct(g.protocolos, g.avaliacoes.atendidas),
      ...(semNome ? { semNome: true } : {}),
      ...(!semNome && g.avaliacoes.total === 0 && g.protocolos > 0 ? { soProtocolo: true } : {}),
    };
  };

  const linhas = [...grupos].map(([k, g]) => linhaDe(k, g));
  const linhasComNomeAmbiguo = [...grupos].filter(([k, g]) => k !== SEM_NOME && parecemDiferentes(g)).map(([k, g]) => linhaDe(k, g).nome);
  // o maior movimento primeiro; «sem nome» sempre por último
  linhas.sort((a, b) => Number(!!a.semNome) - Number(!!b.semNome) || b.avaliacoes.atendidas - a.avaliacoes.atendidas || b.protocolos - a.protocolos || a.nome.localeCompare(b.nome, 'pt-BR'));

  const soma = linhas.reduce(
    (t, l) => ({
      total: t.total + l.avaliacoes.total,
      atendidas: t.atendidas + l.avaliacoes.atendidas,
      naoCompareceu: t.naoCompareceu + l.avaliacoes.naoCompareceu,
      desmarcado: t.desmarcado + l.avaliacoes.desmarcado,
      outras: t.outras + l.avaliacoes.outras,
    }),
    zerado(),
  );
  const protocolos = linhas.reduce((s, l) => s + l.protocolos, 0);
  return {
    linhas,
    total: { nome: 'Total', avaliacoes: soma, protocolos, fechamentoPct: pct(protocolos, soma.atendidas) },
    categoriasContadas: [...contadas].sort(),
    categoriasDeFora: deFora,
    linhasComNomeAmbiguo,
    protocolosPorOrigem: porOrigem,
  };
}

/** Os meses que a aba oferece: o corrente e os 4 anteriores (o funil cruzado só lê 180 dias para trás), do mais novo ao mais velho. */
export function mesesDisponiveis(hoje: string): string[] {
  let [a, m] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7))];
  const meses: string[] = [];
  for (let i = 0; i < 5; i++) {
    meses.push(`${a}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      a -= 1;
    }
  }
  return meses;
}

/** Primeiro e último dia do mês `AAAA-MM`. */
export function limitesDoMes(mes: string): { inicio: string; fim: string } {
  const a = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimo).padStart(2, '0')}` };
}
