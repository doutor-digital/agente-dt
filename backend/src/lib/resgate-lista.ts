/**
 * LISTA DE RESGATE diária por unidade — a parte PURA (01/12/2026, pedido da Suzanne).
 *
 * Todo dia às 07:00 (Brasília) cada unidade ganha UMA lista de gente a recuperar. Esta parte monta a lista e o corpo da linha que vai
 * para `pac_contato` do banco RH (`tipo='resgate_lista'`, `ref='carga:AAAA-MM-DD'`); ler a origem e gravar é do worker.
 *
 * O FORMATO é o que o painel já lê (as 11 listas que a Lia gravou à mão em 23 e 26/11): `observacao` é um JSON
 * `{"titulo","meta_dia","leads":[{k,g,n,q,dt,t,a}]}` — k = chave, g = grupo (prioridade), n = nome, q = motivo, dt = data do fato,
 * t = telefone, a = o que fazer. Nenhum campo novo.
 *
 * UMA LINHA POR UNIDADE E DIA, `ref` = `carga:AAAA-MM-DD`, sem fatiar: o corpo é CORTADO no fim (menor prioridade) quando passa do tamanho, nunca dividido em partes (partes com o
 * mesmo ref colidem no índice único do RH, e carga fatiada que para no meio fica incompleta para sempre).
 *
 * IDENTIDADE: `k` é SEMPRE o id da origem — o id do cartão do Kommo (só dígitos) ou `crm:<idClient da franquia>`. Nunca casa por nome:
 * quem não tem id exato de origem não entra (o worker conta quantos ficaram de fora, para quem confere o seco decidir).
 */

export const ID_RESGATE_LISTA = 'resgate-lista';
export const TIPO_NO_RH = 'resgate_lista';
export const AUTOR_NO_RH = 'Rotina resgate-lista (agente-dt)';
/** O relógio é o de Brasília para todas as unidades (as do Norte/Nordeste/Goiás usam o mesmo horário). */
export const FUSO_DA_CARGA = 'America/Sao_Paulo';
export const HORA_DA_CARGA = 7;
/** Depois disto o dia perdeu a vez (servidor fora do ar o dia todo): a lista de hoje não sai, a de amanhã sai normal. */
export const HORA_LIMITE_DA_CARGA = 12;
export const META_DIA_PADRAO = 4;
export const MAXIMO_PADRAO = 150;
/** Um corpo maior que isto não vai ao RH (o painel carrega a linha inteira): corta o fim da lista. */
export const TAMANHO_MAXIMO_DO_CORPO = 60_000;

export type Origem = 'fechou-nao-iniciou' | 'lead-perdido' | 'nao-compareceu' | 'avaliou-nao-fechou' | 'lead-semana';
export type GrupoDaLista = 'A' | 'FALTOU' | 'B';

/** Ordem de prioridade (quem fica no topo quando a lista passa do teto) e o grupo `g` de cada origem. */
export const ORIGENS: Record<Origem, { ordem: number; g: GrupoDaLista; acao: string }> = {
  'fechou-nao-iniciou': { ordem: 1, g: 'A', acao: 'Fechou o tratamento e ainda não começou: ligar, entender o que travou e oferecer o 1º horário.' },
  'lead-perdido': { ordem: 2, g: 'A', acao: 'Ligar, ouvir onde dói e há quanto tempo e oferecer 2 horários.' },
  'nao-compareceu': { ordem: 3, g: 'FALTOU', acao: 'Ligar com carinho: "Sentimos sua falta na consulta, está tudo bem? Vamos remarcar?" Oferecer 2 horários.' },
  'avaliou-nao-fechou': { ordem: 4, g: 'B', acao: 'Resgate: perguntar como está a dor e oferecer 2 horários.' },
  'lead-semana': { ordem: 5, g: 'B', acao: 'Queria agendar e a consulta não foi marcada: ligar e oferecer 2 horários.' },
};

/** Quem a origem entrega, já sem quem o cartão tira da lista (não quer contato, opt-out, motivo encerrado, consulta futura…). */
export interface Candidato {
  /** id da ORIGEM: cartão do Kommo (só dígitos) ou `crm:<idClient>` */
  k: string;
  origem: Origem;
  nome: string | null;
  /** telefone como a origem entrega (qualquer máscara); null = a origem não tem */
  telefone: string | null;
  /** AAAA-MM-DD do fato (consulta, criação do cartão, fechamento) */
  dt: string;
}

export interface LeadDaLista {
  k: string;
  g: GrupoDaLista;
  n: string;
  q: string;
  dt: string;
  t?: string;
  a: string;
}

export interface CorpoDaLista {
  titulo: string;
  meta_dia: number;
  leads: LeadDaLista[];
}

export interface ContagensDaLista {
  /** quantos entraram, por origem */
  porOrigem: Record<Origem, number>;
  total: number;
  comTelefone: number;
  semTelefone: number;
  /** a mesma pessoa vinda de duas origens (mesmo id ou mesmo telefone): fica a de maior prioridade */
  repetidos: number;
  /** passaram do teto da lista */
  cortados: number;
  /** entraram dois ou mais com o MESMO telefone e nomes diferentes (família no mesmo número): ficam todos, só se conta */
  telefoneCompartilhado: number;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const K_KOMMO = /^\d{1,12}$/;
const K_CRM = /^crm:\d{1,12}$/;
/** O slug do Caixa vai para dentro de SQL e de filtro; só letras minúsculas, dígitos e hífen. */
export const SLUG_DO_CAIXA = /^[a-z0-9][a-z0-9-]{1,39}$/;

export const refDaCarga = (dia: string): string => {
  if (!DATA.test(dia)) throw new Error(`dia inválido: ${dia}`);
  return `carga:${dia}`;
};

const dm = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const dmy = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Só dígitos com o 55 na frente. Vale telefone brasileiro: DDD de 11 a 99 e, com 11 dígitos, celular (começa em 9); 10 e 11 dígitos ganham o 55, 12 e 13 já
 * têm de começar em 55. Qualquer outra coisa (estrangeiro, lixo) não é telefone da lista: null.
 */
export function telefoneDaLista(bruto: string | null | undefined): string | null {
  // zero de tronco («011 99999-9999», «+55 011…») é comum em cadastro manual: sai antes de contar os dígitos
  const d = String(bruto ?? '').replace(/\D+/g, '').replace(/^0+/, '').replace(/^550+/, '55');
  let local: string;
  if (d.length === 10 || d.length === 11) local = d;
  else if ((d.length === 12 || d.length === 13) && d.startsWith('55')) local = d.slice(2);
  else return null;
  const ddd = Number(local.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  if (local.length === 11 && local[2] !== '9') return null;
  if (local.length === 10 && !/[2-9]/.test(local[2]!)) return null;
  return `55${local}`;
}

/**
 * As formas em que o MESMO celular pode estar escrito em outro cadastro: com e sem o nono dígito (87% dos contatos do Kommo destas unidades têm 12 dígitos, SEM o 9; a franquia
 * grava com ele). Entra o telefone da lista (55 + DDD + número) e saem as formas dele, a dele primeiro, sempre com o 55. Fixo (começa em 2 a 5) só tem uma forma.
 */
export function variantesDoTelefone(t: string): string[] {
  const ddd = t.slice(2, 4);
  const resto = t.slice(4);
  const formas = [t];
  if (resto.length === 9 && resto[0] === '9') formas.push(`55${ddd}${resto.slice(1)}`);
  else if (resto.length === 8 && /[6-9]/.test(resto[0]!)) formas.push(`55${ddd}9${resto}`);
  return formas;
}

/** Chave de comparação de telefone: DDD + os 8 últimos dígitos (cobre celular com e sem o 9; DDD diferente é outro telefone). */
const chaveDoTelefone = (t: string): string => `${t.slice(2, 4)}${t.slice(-8)}`;

/** O nome como a recepção lê: sem o «IA-» / «N-» que a franquia põe em quem nasceu pela IA; vazio = «Paciente (sem nome)». */
export function nomeParaExibir(nome: string | null | undefined): string {
  return String(nome ?? '').replace(/^\s*(IA|N)\s*-\s*/i, '').trim() || 'Paciente (sem nome)';
}

/** O primeiro nome, sem acento nem caixa e sem o «IA-» / «N-» que a franquia põe em quem nasceu pela IA; vazio = sem nome. */
export function primeiroNomeNormalizado(nome: string | null | undefined): string {
  const limpo = String(nome ?? '').replace(/^\s*(IA|N)\s*-\s*/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return limpo.split(/[^a-z0-9]+/).find((x) => x.length > 0) ?? '';
}

export function motivoDaOrigem(o: Origem, dt: string): string {
  switch (o) {
    case 'fechou-nao-iniciou': return `💰 Fechou e não iniciou ${dm(dt)}`;
    case 'lead-perdido': return 'Lead da semana – foi p/ PERDIDO';
    case 'nao-compareceu': return `Faltou consulta ${dm(dt)}`;
    case 'avaliou-nao-fechou': return `💰 Avaliou, não fechou ${dm(dt)}`;
    case 'lead-semana': return 'Lead da semana sem agendamento';
  }
}

export interface EntradaDaMontagem {
  nomeDaUnidade: string;
  /** AAAA-MM-DD de hoje em Brasília */
  hoje: string;
  candidatos: ReadonlyArray<Candidato>;
  metaDia?: number;
  maximo?: number;
}

const kValido = (k: string): boolean => K_KOMMO.test(k) || K_CRM.test(k);

/**
 * Monta a lista: tira repetidos (mesmo id, ou mesmo telefone E mesmo primeiro nome — quem tem duas origens fica com a de maior prioridade), ordena
 * (prioridade da origem, depois o fato mais recente), corta no teto e escreve o corpo do painel. Candidato com `k` fora do formato
 * (nome, id interno…) é recusado: LANÇA, porque isso é bug de quem coletou, e uma lista com chave errada não se corrige depois.
 */
export function montarLista(e: EntradaDaMontagem): { corpo: CorpoDaLista; contagens: ContagensDaLista } {
  const maximo = Math.max(1, e.maximo ?? MAXIMO_PADRAO);
  const meta = Math.max(1, e.metaDia ?? META_DIA_PADRAO);
  for (const c of e.candidatos) {
    if (!kValido(c.k)) throw new Error(`chave de origem inválida na lista (${c.origem}): só id do Kommo ou crm:<id>`);
    if (!DATA.test(c.dt)) throw new Error(`data inválida na lista (${c.origem}): ${c.dt}`);
  }
  const ordenados = [...e.candidatos].sort((a, b) => ORIGENS[a.origem].ordem - ORIGENS[b.origem].ordem || (a.dt < b.dt ? 1 : a.dt > b.dt ? -1 : 0) || (a.k < b.k ? -1 : 1));

  const ks = new Set<string>();
  /** telefone → primeiros nomes de quem já entrou com ele */
  const telefones = new Map<string, Set<string>>();
  const itens: Array<{ lead: LeadDaLista; origem: Origem }> = [];
  let repetidos = 0;
  let cortados = 0;
  let telefoneCompartilhado = 0;
  for (const c of ordenados) {
    const t = telefoneDaLista(c.telefone);
    const nome1 = primeiroNomeNormalizado(c.nome);
    const chave = t ? chaveDoTelefone(t) : null;
    const jaComEsteTelefone = chave ? telefones.get(chave) : undefined;
    // A MESMA pessoa: o mesmo id de origem, ou o mesmo telefone COM o mesmo primeiro nome (o cartão do Kommo e o cadastro da franquia de quem é a mesma pessoa).
    // Mesmo telefone e nome diferente é outra pessoa (mãe e filho no mesmo número): as duas ficam, e a lista só conta o compartilhamento.
    if (ks.has(c.k) || (jaComEsteTelefone && nome1 !== '' && jaComEsteTelefone.has(nome1))) {
      repetidos++;
      continue;
    }
    ks.add(c.k);
    if (chave) {
      if (jaComEsteTelefone) telefoneCompartilhado++;
      const nomes = jaComEsteTelefone ?? new Set<string>();
      if (nome1) nomes.add(nome1);
      telefones.set(chave, nomes);
    }
    if (itens.length >= maximo) {
      cortados++;
      continue;
    }
    const o = ORIGENS[c.origem];
    itens.push({ origem: c.origem, lead: { k: c.k, g: o.g, n: nomeParaExibir(c.nome), q: motivoDaOrigem(c.origem, c.dt), dt: c.dt, ...(t ? { t } : {}), a: o.acao } });
  }

  const titulo = `Resgate ${e.nomeDaUnidade.trim() || 'unidade'} – ${dm(e.hoje)}`;
  const corpoDe = (): CorpoDaLista => ({ titulo, meta_dia: meta, leads: itens.map((i) => i.lead) });
  // o painel carrega a linha inteira: se passou do tamanho, corta o fim (as de menor prioridade) e conta como cortado
  while (itens.length > 1 && JSON.stringify(corpoDe()).length > TAMANHO_MAXIMO_DO_CORPO) {
    itens.pop();
    cortados++;
  }
  const porOrigem: Record<Origem, number> = { 'fechou-nao-iniciou': 0, 'lead-perdido': 0, 'nao-compareceu': 0, 'avaliou-nao-fechou': 0, 'lead-semana': 0 };
  for (const i of itens) porOrigem[i.origem]++;
  const corpo = corpoDe();
  const comTelefone = corpo.leads.filter((l) => l.t).length;
  return { corpo, contagens: { porOrigem, total: corpo.leads.length, comTelefone, semTelefone: corpo.leads.length - comTelefone, repetidos, cortados, telefoneCompartilhado } };
}

/**
 * O motivo de uma falha, que vai para o banco do agente (texto livre que quem confere o seco lê em SQL) e para o log. Mensagem de banco repete a LINHA
 * que falhou («Failing row contains (…)»), e a linha da lista tem nome e telefone de paciente: corta daí em diante e apaga qualquer sequência longa de dígitos.
 */
export function motivoSeguro(err: unknown, limite = 200): string {
  const bruto = err instanceof Error ? err.message : String(err ?? 'falhou');
  const sem = bruto.split(/Failing row|DETAIL:|Detail:/)[0]!.replace(/\d{8,}/g, '…').replace(/\s+/g, ' ').trim();
  return (sem || 'falhou').slice(0, limite);
}

// ── a linha do RH ─────────────────────────────────────────────────────────────────────────────

export interface LinhaDoRh {
  unidade: string;
  paciente: string;
  ref: string;
  tipo: typeof TIPO_NO_RH;
  observacao: string;
  autor: string;
}

/** A linha de `pac_contato`: 1 por unidade e dia. `paciente` (NOT NULL no RH) leva o rótulo da lista, como as da Lia («LISTA RESGATE … (1/1)»). */
export function linhaDoRh(unidadeDoCaixa: string, hoje: string, corpo: CorpoDaLista): LinhaDoRh {
  if (!SLUG_DO_CAIXA.test(unidadeDoCaixa)) throw new Error('slug da unidade do Caixa inválido');
  return {
    unidade: unidadeDoCaixa,
    paciente: `LISTA RESGATE ${dmy(hoje)} (1/1)`,
    ref: refDaCarga(hoje),
    tipo: TIPO_NO_RH,
    observacao: JSON.stringify(corpo),
    autor: AUTOR_NO_RH,
  };
}

// ── o mapa de unidades (slug do CRM → slug do Caixa) ──────────────────────────────────────────

export interface UnidadeDoCaixa {
  slug: string;
  crm_slug: string | null;
  nome?: string | null;
  ativo?: boolean | null;
}

/**
 * `caixa_unidades` do RH: slug do CRM (`doutor-hernia-porto`) → slug do Caixa (`porto`). É o do Caixa que vai em `pac_contato.unidade`, porque a
 * regra de acesso do painel (`caixa_pode(unidade)`) olha ele: a lista de 26/11 saiu `portonacional` e o login de Porto não a via.
 * Só entra unidade ativa, com `crm_slug`, e slug dos dois lados num formato seguro. CRM sem Caixa não está no mapa: o worker pula (nunca adivinha).
 */
export function mapaDeUnidades(linhas: ReadonlyArray<UnidadeDoCaixa>): Map<string, { slug: string; nome: string }> {
  const m = new Map<string, { slug: string; nome: string }>();
  const ambiguos = new Set<string>();
  for (const l of linhas) {
    const crm = String(l.crm_slug ?? '').trim();
    const slug = String(l.slug ?? '').trim();
    if (l.ativo === false || !crm || !SLUG_DO_CAIXA.test(slug) || !SLUG_DO_CAIXA.test(crm)) continue;
    // dois (ou mais) Caixas para o mesmo CRM: ambíguo PARA SEMPRE, ninguém recebe (melhor sem lista do que na unidade errada)
    if (ambiguos.has(crm) || m.has(crm)) {
      ambiguos.add(crm);
      m.delete(crm);
      continue;
    }
    m.set(crm, { slug, nome: String(l.nome ?? '').trim() || slug });
  }
  return m;
}

// ── o relógio ─────────────────────────────────────────────────────────────────────────────────

/** Hoje (AAAA-MM-DD) e a hora em Brasília. */
export function diaEHoraDeBrasilia(agora: Date): { dia: string; hora: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_DA_CARGA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { dia: `${g('year')}-${g('month')}-${g('day')}`, hora: Number(g('hour')) };
}

/** É hora da carga? Das 07:00 às 12:00 de Brasília (a janela longa é para o servidor que estava fora às 07:00 e para a nova tentativa depois de uma falha). */
export function horaDaCarga(agora: Date): boolean {
  const { hora } = diaEHoraDeBrasilia(agora);
  return hora >= HORA_DA_CARGA && hora < HORA_LIMITE_DA_CARGA;
}
