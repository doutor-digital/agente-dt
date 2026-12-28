/**
 * Relatório de gastos do mês (IA Anthropic, OpenAI e Meta/WhatsApp) — parte PURA: sem rede, sem banco, sem Excel.
 *
 * Especificação viva: o gerador Python que gerou o Excel de novembro/2026. As regras que importam:
 *  - Anthropic: o custo OFICIAL é o da API de custo da Anthropic (`amount` em CENTAVOS, string; depois de descontos e antes de
 *    créditos: pode diferir da fatura, que é a que vale). Sem a chave de admin, cai
 *    para o `llm_calls` recalculado a preço de lista — e o relatório DIZ que isso não é a fatura.
 *  - OpenAI: `llm_calls` recalculado a preço de lista (a OpenAI não deixa ler a fatura sem chave de administrador).
 *  - `llm_calls.provider` NÃO é confiável (há linha provider=openai com modelo claude e o inverso): classifica-se pelo MODELO
 *    REAL, `COALESCE(response_body->'llmOutput'->>'model', model)`.
 *  - Meta: `whatsapp_cost_daily`; cada WABA é cobrada na própria moeda (BRL em 4 unidades), nunca somar BRL como USD.
 */

export type Provedor = 'Anthropic' | 'OpenAI' | 'Google' | 'Outro';

// ── preços de lista, US$ por MILHÃO de tokens ──────────────────────────────────────────────────────────────────

/** [entrada, saída, leitura de cache, gravação 5 min, gravação 1 h] */
export const PRECO_ANTHROPIC: Record<string, readonly [number, number, number, number, number]> = {
  'claude-sonnet-5': [2, 10, 0.2, 2.5, 4],
  // Sonnet 5.5: mesmo preço de entrada/saída/gravação do 5, leitura de cache pela metade (US$ 0,10). Tem de vir AQUI: `modeloNormalizado` casa por prefixo e,
  // sem esta linha, `claude-sonnet-5-5` viraria `claude-sonnet-5` e a leitura seria cobrada a 0,20.
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5, 4],
  'claude-opus-4-8': [5, 25, 0.5, 6.25, 10],
  'claude-haiku-4-5': [1, 5, 0.1, 1.25, 2],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125, 0.2],
};
/** [entrada, saída] */
export const PRECO_OPENAI: Record<string, readonly [number, number]> = {
  'gpt-4o': [2.5, 10],
  'gpt-4o-mini': [0.15, 0.6],
  'gpt-4.1-mini': [0.4, 1.6],
};

/** `claude-sonnet-5-20261001` → `claude-sonnet-5`; `gpt-4o-mini-2024-07-18` → `gpt-4o-mini`. Desconhecido volta como veio. */
export function modeloNormalizado(modelo: string): string {
  const m = (modelo ?? '').trim();
  const conhecidos = [...Object.keys(PRECO_ANTHROPIC), ...Object.keys(PRECO_OPENAI)];
  // do mais longo para o mais curto: `gpt-4o-mini` antes de `gpt-4o`
  for (const k of conhecidos.sort((a, b) => b.length - a.length)) if (m.startsWith(k)) return k;
  return m;
}

export function provedorDoModelo(modelo: string): Provedor {
  const m = (modelo ?? '').trim().toLowerCase();
  if (m.startsWith('claude')) return 'Anthropic';
  if (m.startsWith('gpt') || /^o\d/.test(m)) return 'OpenAI';
  if (m.startsWith('gemini')) return 'Google';
  return 'Outro';
}

export interface UsoDeChamadas {
  /** `true` = as chamadas trazem o bloco `usage` do provedor (tokens de cache etc.) */
  temUso: boolean;
  /** `llm_calls.cost_usd` somado (o que o sistema gravou) */
  registrado: number;
  promptTokens: number;
  completionTokens: number;
  entrada: number;
  saida: number;
  cacheLeitura: number;
  cacheGravado: number;
  cache5m: number;
  cache1h: number;
  /** `true` = chamadas pela Message Batches API (`provider` termina em `:lote`): a preço de lista valem METADE. */
  lote?: boolean;
}

/** Custo a preço de lista pelos tokens. Modelo sem preço conhecido = o que o sistema gravou (`registrado`). */
export function custoRecalculado(modelo: string, u: UsoDeChamadas): number {
  const m = modeloNormalizado(modelo);
  const a = PRECO_ANTHROPIC[m];
  if (a) {
    // lote = metade do preço de lista; o `registrado` já foi gravado pela metade e NÃO é cortado de novo
    const fator = u.lote ? 0.5 : 1;
    if (u.temUso) {
      const resto = Math.max(0, u.cacheGravado - u.cache5m - u.cache1h);
      return ((u.entrada * a[0] + u.saida * a[1] + u.cacheLeitura * a[2] + (u.cache5m + resto) * a[3] + u.cache1h * a[4]) / 1e6) * fator;
    }
    return u.registrado > 0 ? u.registrado : ((u.promptTokens * a[0] + u.completionTokens * a[1]) / 1e6) * fator;
  }
  const o = PRECO_OPENAI[m];
  if (o) return (u.promptTokens * o[0] + u.completionTokens * o[1]) / 1e6;
  return u.registrado;
}

// ── Anthropic: API de custo ────────────────────────────────────────────────────────────────────────────────────

/** `amount` e `list_amount` da API vêm em CENTAVOS de dólar, como string (ex.: "12345.67" = US$ 123,4567). */
export function centavosParaUsd(valor: unknown): number {
  const n = typeof valor === 'number' ? valor : Number(String(valor ?? '').trim());
  return Number.isFinite(n) ? n / 100 : 0;
}

export interface LinhaCustoAnthropic {
  group?: { model?: string | null; api_key_id?: string | null };
  cost?: { amount?: unknown; list_amount?: unknown; requests?: number | null };
  starting_at?: string;
}
export interface ChaveAnthropic {
  id: string;
  name: string | null;
  hint: string | null;
}
export interface CustoAnthropicChave {
  chave: string;
  modelo: string;
  requisicoes: number;
  usd: number;
  lista: number;
}

/** Linhas modelo × chave da API de custo → uma linha por chave/modelo, maior custo primeiro. */
export function custoPorChaveEModelo(linhas: readonly LinhaCustoAnthropic[], chaves: readonly ChaveAnthropic[]): CustoAnthropicChave[] {
  const nomes = new Map(chaves.map((k) => [k.id, k.name || k.id]));
  const acc = new Map<string, CustoAnthropicChave>();
  for (const x of linhas) {
    const id = x.group?.api_key_id ?? '';
    const chave = nomes.get(id) ?? (id || '(sem chave)');
    const modelo = modeloNormalizado(x.group?.model ?? '');
    const k = `${chave}|${modelo}`;
    const e = acc.get(k) ?? { chave, modelo, requisicoes: 0, usd: 0, lista: 0 };
    e.requisicoes += Number(x.cost?.requests ?? 0) || 0;
    e.usd += centavosParaUsd(x.cost?.amount);
    e.lista += centavosParaUsd(x.cost?.list_amount);
    acc.set(k, e);
  }
  return [...acc.values()].sort((a, b) => b.usd - a.usd);
}

/** Linhas dia × modelo da API de custo → `{ 'AAAA-MM-DD': { modelo: usd } }` (dia em UTC). */
export function custoPorDiaEModelo(linhas: readonly LinhaCustoAnthropic[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const x of linhas) {
    const dia = (x.starting_at ?? '').slice(0, 10);
    if (!dia) continue;
    const m = modeloNormalizado(x.group?.model ?? '');
    out[dia] ??= {};
    out[dia][m] = (out[dia][m] ?? 0) + centavosParaUsd(x.cost?.amount);
  }
  return out;
}

/**
 * A chave (do cadastro da unidade) é a mesma da API de administração? A API só mostra uma dica (`partial_key_hint`, ex.
 * `sk-ant-api03-IGs...eAAA`: começo + `...` + 4 últimos). Casa quando a chave começa pelo começo e termina pelo fim da dica;
 * assim não depende de quantos caracteres a Anthropic resolve mostrar. Dica curta demais não casa com nada.
 */
export function chaveCasaComDica(chave: string, dica: string | null | undefined): boolean {
  if (!dica) return false;
  const i = dica.indexOf('...');
  if (i < 0) return false;
  const inicio = dica.slice(0, i);
  const fim = dica.slice(i + 3);
  return inicio.length >= 8 && fim.length >= 3 && chave.startsWith(inicio) && chave.endsWith(fim);
}

/**
 * Custo Anthropic por clínica. Chave de uma clínica só: vai inteira. Chave dividida entre clínicas: rateio pelo uso MEDIDO
 * de cada uma no sistema (se nenhuma mediu nada, partes iguais). Chave que nenhuma unidade usa: aparece com o nome da chave.
 */
export function custoAnthropicPorClinica(
  porChave: readonly CustoAnthropicChave[],
  clinicasDaChave: ReadonlyMap<string, readonly string[]>,
  medidoPorClinica: ReadonlyMap<string, number>,
): { porClinica: Map<string, number>; observacoes: Map<string, string> } {
  const porClinica = new Map<string, number>();
  const observacoes = new Map<string, string>();
  const soma = (c: string, v: number) => porClinica.set(c, (porClinica.get(c) ?? 0) + v);
  for (const r of porChave) {
    const clinicas = clinicasDaChave.get(r.chave) ?? [`${SEM_CLINICA}${r.chave}`];
    if (clinicas.length === 1) {
      soma(clinicas[0], r.usd);
      continue;
    }
    const base = clinicas.reduce((s, c) => s + (medidoPorClinica.get(c) ?? 0), 0);
    for (const c of clinicas) {
      const parte = base > 0 ? (medidoPorClinica.get(c) ?? 0) / base : 1 / clinicas.length;
      soma(c, r.usd * parte);
      observacoes.set(c, `chave compartilhada (${r.chave}): rateio pelo uso medido no sistema`);
    }
  }
  return { porClinica, observacoes };
}

// ── clínicas ───────────────────────────────────────────────────────────────────────────────────────────────────

const NOME_CLINICA: Record<string, string> = {
  acailandia: 'Açailândia', araguaina: 'Araguaína', balsas: 'Balsas', bebedouro: 'Bebedouro', 'boa-vista': 'Boa Vista',
  boituva: 'Boituva', canaa: 'Canaã dos Carajás', caxias: 'Duque de Caxias', imperatriz: 'Imperatriz', maraba: 'Marabá',
  mossoro: 'Mossoró', olimpia: 'Olímpia', parauapebas: 'Parauapebas', petropolis: 'Petrópolis', porto: 'Porto Nacional',
  rioverde: 'Rio Verde', salto: 'Salto', serra: 'Serra', tatui: 'Tatuí', taubate: 'Taubaté', timbo: 'Timbó',
  capivari: 'Capivari', cerquilho: 'Cerquilho', divinopolis: 'Divinópolis',
};
const OUTRAS_EMPRESAS: Record<string, string> = {
  'magalhaes-advocacia': 'Magalhães Advocacia', 'hm-tecnologia': 'HM Tecnologia', default: 'Instituto Trauma',
  'doutor-digital': 'Doutor Digital (interno)', 'clinica-demonstracao': 'Demonstração (interno)', 'demo-hortolandia': 'Demonstração (interno)',
  'laboratorio-kommo': 'Laboratório (interno)',
};

/** `llm_calls` com unit_id nulo: em 2026-11 é Timbó (a unidade foi apagada ao cancelar, 25/11); em outro mês não se sabe. */
export const SEM_UNIDADE = '(sem unidade)';
export const semUnidadeDoMes = (mes: string): string => (mes === '2026-11' ? 'Timbó' : SEM_UNIDADE);

/** `doutor-hernia-salto-resgate` → `Salto`. Slug desconhecido volta como veio. */
export function clinicaDoSlug(slug: string): string {
  if (OUTRAS_EMPRESAS[slug]) return OUTRAS_EMPRESAS[slug];
  let s = slug.replace('doutor-hernia-', '');
  for (const suf of ['-resgate', '-financeiro', '-tratamento']) s = s.replace(suf, '');
  return NOME_CLINICA[s] ?? s;
}

/** Prefixo de uma chave Anthropic que nenhuma unidade usa (onboarding, testes, chave exposta/antiga): não é clínica. */
export const SEM_CLINICA = '(sem clínica / uso interno) ';

export function grupoDaClinica(c: string): 'Doutor Hérnia' | 'Outras empresas' | 'Interno' {
  if (c.startsWith(SEM_CLINICA)) return 'Interno';
  if (['Magalhães Advocacia', 'HM Tecnologia', 'Instituto Trauma'].includes(c)) return 'Outras empresas';
  return c.includes('(interno)') ? 'Interno' : 'Doutor Hérnia';
}

// ── agregação do llm_calls ─────────────────────────────────────────────────────────────────────────────────────

export interface LinhaLlm extends UsoDeChamadas {
  slug: string;
  /** `COALESCE(response_body->'llmOutput'->>'model', model)` */
  modelo: string;
  status: string;
  chamadas: number;
}
export interface UsoClinicaModelo {
  clinica: string;
  modelo: string;
  provedor: Provedor;
  ok: number;
  erro: number;
  registrado: number;
  recalculado: number;
  promptTokens: number;
  completionTokens: number;
  entrada: number;
  saida: number;
  cacheLeitura: number;
  cacheGravado: number;
}

export function agruparLlmPorClinica(linhas: readonly LinhaLlm[], semUnidade: string = SEM_UNIDADE): UsoClinicaModelo[] {
  const acc = new Map<string, UsoClinicaModelo>();
  for (const l of linhas) {
    const clinica = l.slug === SEM_UNIDADE ? semUnidade : clinicaDoSlug(l.slug);
    const modelo = modeloNormalizado(l.modelo);
    const k = `${clinica}|${modelo}`;
    const e = acc.get(k) ?? {
      clinica, modelo, provedor: provedorDoModelo(modelo), ok: 0, erro: 0, registrado: 0, recalculado: 0,
      promptTokens: 0, completionTokens: 0, entrada: 0, saida: 0, cacheLeitura: 0, cacheGravado: 0,
    };
    if (l.status === 'success') {
      e.ok += l.chamadas;
      e.registrado += l.registrado;
      e.recalculado += custoRecalculado(modelo, l);
      e.promptTokens += l.promptTokens;
      e.completionTokens += l.completionTokens;
      e.entrada += l.entrada;
      e.saida += l.saida;
      e.cacheLeitura += l.cacheLeitura;
      e.cacheGravado += l.cacheGravado;
    } else {
      e.erro += l.chamadas;
    }
    acc.set(k, e);
  }
  return [...acc.values()];
}

/** Recalculado por clínica, só do provedor pedido. */
export function recalculadoPorClinica(uso: readonly UsoClinicaModelo[], provedor: Provedor): Map<string, number> {
  const out = new Map<string, number>();
  for (const u of uso) if (u.provedor === provedor) out.set(u.clinica, (out.get(u.clinica) ?? 0) + u.recalculado);
  return out;
}

// ── Meta ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LinhaMeta {
  slug: string;
  waba: string;
  /** AAAA-MM-DD (UTC) */
  dia: string;
  categoria: string;
  tipo: string;
  volume: number;
  /** valor NA MOEDA gravada em `currency` (a coluna se chama `cost_usd` por legado) */
  valor: number;
  currency: string | null;
  /** quando a linha foi gravada pelo sync: a mais recente decide a moeda da WABA */
  syncedAt: Date;
}
export interface LinhaMetaMoeda extends LinhaMeta {
  clinica: string;
  moeda: string;
}

/**
 * Uma WABA é cobrada numa moeda só. Vale a da linha gravada mais recentemente (linhas antigas que o sync marcou USD por
 * engano têm o número certo da moeda da WABA). Várias unidades podem dividir a mesma WABA: cada (WABA, dia, categoria,
 * tipo) entra uma vez só, senão o custo dobra.
 */
export function metaComMoeda(linhas: readonly LinhaMeta[]): LinhaMetaMoeda[] {
  const recente = new Map<string, LinhaMeta>();
  for (const l of linhas) {
    const r = recente.get(l.waba);
    if (!r || l.syncedAt > r.syncedAt) recente.set(l.waba, l);
  }
  const donoDaLinha = new Map<string, string>();
  const out: LinhaMetaMoeda[] = [];
  for (const l of [...linhas].sort((a, b) => a.slug.localeCompare(b.slug))) {
    // cada (WABA, dia, categoria, tipo) é contado UMA vez: fica com a primeira unidade (ordem do slug) que o tem. Se uma
    // unidade irmã tem um dia que a primeira não tem, esse dia entra mesmo assim.
    const chave = [l.waba, l.dia, l.categoria, l.tipo].join('|');
    const dono = donoDaLinha.get(chave) ?? l.slug;
    donoDaLinha.set(chave, dono);
    if (l.slug !== dono) continue;
    out.push({ ...l, clinica: clinicaDoSlug(l.slug), moeda: (recente.get(l.waba)?.currency ?? 'USD').trim().toUpperCase() || 'USD' });
  }
  return out.sort((a, b) => a.clinica.localeCompare(b.clinica) || a.dia.localeCompare(b.dia) || a.categoria.localeCompare(b.categoria));
}

/**
 * Sintoma de WABA em BRL ainda gravada como USD (o bug do sync antigo): marketing pago a mais de US$ 0,20 por mensagem
 * (o preço em dólar é ~0,0625; em reais, ~0,32). Devolve as WABAs suspeitas, para o relatório avisar em vez de calar.
 */
export function wabasComMoedaSuspeita(linhas: readonly LinhaMetaMoeda[]): string[] {
  const por = new Map<string, { vol: number; val: number }>();
  for (const l of linhas) {
    if (l.moeda !== 'USD' || !/^MARKETING/i.test(l.categoria) || l.tipo.toUpperCase() !== 'REGULAR') continue;
    const e = por.get(l.clinica) ?? { vol: 0, val: 0 };
    e.vol += l.volume;
    e.val += l.valor;
    por.set(l.clinica, e);
  }
  return [...por.entries()].filter(([, e]) => e.vol >= 20 && e.val / e.vol > 0.2).map(([c]) => c).sort();
}

export function somaMetaPorMoeda(linhas: readonly LinhaMetaMoeda[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of linhas) out[l.moeda] = (out[l.moeda] ?? 0) + l.valor;
  return out;
}

// ── câmbio ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CotacaoPtax {
  cotacaoVenda: number;
  dataHoraCotacao: string;
}
/** Média simples de `cotacaoVenda`, 4 casas. Sem cotação = `null` (o chamador exige `--cambio`). */
export function mediaPtax(cotacoes: readonly CotacaoPtax[]): number | null {
  const v = cotacoes.map((c) => Number(c.cotacaoVenda)).filter((n) => Number.isFinite(n) && n > 0);
  if (!v.length) return null;
  return Math.round((v.reduce((s, n) => s + n, 0) / v.length) * 1e4) / 1e4;
}

/** `2026-11-01` → `11-01-2026` (formato que o OData do BCB pede). */
export function dataParaBcb(iso: string): string {
  const [a, m, d] = iso.split('-');
  return `${m}-${d}-${a}`;
}

// ── dados do relatório (o que o Excel recebe) ──────────────────────────────────────────────────────────────────

export interface DadosRelatorio {
  mes: string;
  de: string;
  ate: string;
  geradoEm: Date;
  cambio: number;
  /** de onde veio o câmbio (texto para a aba Parâmetros) */
  cambioFonte: string;
  iof: number;
  ptax: CotacaoPtax[];
  anthropic: {
    /** `true` = API oficial de custo da Anthropic (pode diferir da fatura: `amount` é depois de descontos e antes de créditos). `false` = `llm_calls` recalculado (NÃO é a fatura). */
    oficial: boolean;
    total: number;
    porChave: CustoAnthropicChave[];
    /** nome da chave → clínicas que a usam */
    clinicasDaChave: Record<string, string[]>;
    porClinica: Record<string, number>;
    observacaoPorClinica: Record<string, string>;
    /** dia (UTC na oficial, Brasília no recalculado) → modelo → US$ */
    porDia: Record<string, Record<string, number>>;
    atualizadoEm: string | null;
    medidoNoSistema: number;
  };
  openai: { total: number; porClinica: Record<string, number>; porDia: Record<string, number> };
  uso: UsoClinicaModelo[];
  falhasPorDia: Record<string, number>;
  erros: Array<{ modelo: string; erro: string; quantidade: number }>;
  meta: LinhaMetaMoeda[];
  /** unidades sem dado de Meta no mês, com o motivo */
  metaSemDados: Array<{ clinica: string; motivo: string }>;
  /** clínicas cuja WABA parece estar em BRL gravada como USD */
  moedaSuspeita: string[];
  /** avisos soltos (ex.: fonte que falhou) que vão para a aba Fontes */
  avisos: string[];
}


export interface UnidadeParaRelatorio {
  slug: string;
  wabaId: string | null;
  ativa: boolean;
  /** NOME (na API de administração) da chave Anthropic própria da unidade; nunca a chave */
  nomeDaChave: string | null;
}

export interface EntradasDoRelatorio {
  mes: string;
  de: string;
  ate: string;
  geradoEm: Date;
  cambio: number;
  cambioFonte: string;
  iof: number;
  ptax: CotacaoPtax[];
  /** `null` = sem `ANTHROPIC_ADMIN_KEY` (ou a API falhou): cai para o `llm_calls` recalculado */
  oficial: { porChaveModelo: LinhaCustoAnthropic[]; porDiaModelo: LinhaCustoAnthropic[]; chaves: ChaveAnthropic[]; atualizadoEm: string | null } | null;
  avisoOficial?: string;
  llmPorClinica: readonly LinhaLlm[];
  llmPorDia: ReadonlyArray<LinhaLlm & { dia?: string }>;
  erros: DadosRelatorio['erros'];
  meta: readonly LinhaMeta[];
  unidades: readonly UnidadeParaRelatorio[];
}

const somaMapa = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((s, n) => s + n, 0);
const paraObjeto = (m: ReadonlyMap<string, number>): Record<string, number> => Object.fromEntries(m);

/** Junta as fontes já lidas nos números do relatório. Puro: todo o julgamento (qual fonte vale) está aqui. */
export function montarDados(e: EntradasDoRelatorio): DadosRelatorio {
  const uso = agruparLlmPorClinica(e.llmPorClinica, semUnidadeDoMes(e.mes));
  const medidoAnthropic = recalculadoPorClinica(uso, 'Anthropic');
  const openaiPorClinica = recalculadoPorClinica(uso, 'OpenAI');

  // por dia (Brasília), do llm_calls
  const llmDia = { Anthropic: {} as Record<string, Record<string, number>>, OpenAI: {} as Record<string, number> };
  const falhasPorDia: Record<string, number> = {};
  for (const l of e.llmPorDia) {
    const dia = l.dia ?? '';
    if (!dia) continue;
    if (l.status !== 'success') {
      falhasPorDia[dia] = (falhasPorDia[dia] ?? 0) + l.chamadas;
      continue;
    }
    const modelo = modeloNormalizado(l.modelo);
    const v = custoRecalculado(modelo, l);
    const p = provedorDoModelo(modelo);
    if (p === 'OpenAI') llmDia.OpenAI[dia] = (llmDia.OpenAI[dia] ?? 0) + v;
    else if (p === 'Anthropic') {
      llmDia.Anthropic[dia] ??= {};
      llmDia.Anthropic[dia][modelo] = (llmDia.Anthropic[dia][modelo] ?? 0) + v;
    }
  }

  // clínicas de cada chave da Anthropic: casa a dica da chave de cada unidade com a dica que a API devolve
  const clinicasDaChave: Record<string, string[]> = {};
  const porChave = e.oficial ? custoPorChaveEModelo(e.oficial.porChaveModelo, e.oficial.chaves) : [];
  if (e.oficial) {
    for (const u of e.unidades) {
      if (!u.nomeDaChave) continue;
      const c = clinicaDoSlug(u.slug);
      const lista = (clinicasDaChave[u.nomeDaChave] ??= []);
      if (!lista.includes(c)) lista.push(c);
    }
  }

  const rateio = e.oficial
    ? custoAnthropicPorClinica(porChave, new Map(Object.entries(clinicasDaChave)), medidoAnthropic)
    : { porClinica: new Map(medidoAnthropic), observacoes: new Map<string, string>() };
  const anthropicTotal = e.oficial ? porChave.reduce((s, r) => s + r.usd, 0) : somaMapa(medidoAnthropic);
  const anthropicPorDia: Record<string, Record<string, number>> = e.oficial ? custoPorDiaEModelo(e.oficial.porDiaModelo) : llmDia.Anthropic;

  // Meta
  const meta = metaComMoeda(e.meta);
  const comDado = new Set(meta.map((m) => m.clinica));
  // unidade que divide a WABA de outra: o custo está na «dona» (cada WABA conta uma vez), então ela não é lacuna
  const wabasComDado = new Set(meta.map((m) => m.waba));
  const metaSemDados: DadosRelatorio['metaSemDados'] = [];
  const vistas = new Set<string>();
  for (const u of e.unidades) {
    if (!u.ativa) continue;
    const c = clinicaDoSlug(u.slug);
    if (comDado.has(c) || vistas.has(c) || grupoDaClinica(c) === 'Interno' || (u.wabaId && wabasComDado.has(u.wabaId))) continue;
    // só entra quem usa IA no mês ou tem WABA: unidade sem nada disso não é lacuna
    if (!u.wabaId && !(medidoAnthropic.get(c) || openaiPorClinica.get(c))) continue;
    vistas.add(c);
    metaSemDados.push({ clinica: c, motivo: u.wabaId ? 'WABA sem custo gravado no mês (token sem acesso ou sync parado)' : 'sem WABA cadastrada no sistema' });
  }

  return {
    mes: e.mes, de: e.de, ate: e.ate, geradoEm: e.geradoEm, cambio: e.cambio, cambioFonte: e.cambioFonte, iof: e.iof, ptax: e.ptax,
    anthropic: {
      oficial: !!e.oficial, total: anthropicTotal, porChave, clinicasDaChave, porClinica: paraObjeto(rateio.porClinica),
      observacaoPorClinica: Object.fromEntries(rateio.observacoes),
      porDia: anthropicPorDia, atualizadoEm: e.oficial?.atualizadoEm ?? null, medidoNoSistema: somaMapa(medidoAnthropic),
    },
    openai: { total: somaMapa(openaiPorClinica), porClinica: paraObjeto(openaiPorClinica), porDia: llmDia.OpenAI },
    uso, falhasPorDia, erros: [...e.erros], meta, metaSemDados,
    moedaSuspeita: wabasComMoedaSuspeita(meta),
    avisos: e.avisoOficial ? [e.avisoOficial] : [],
  };
}
