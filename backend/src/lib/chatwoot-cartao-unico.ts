/**
 * UM CARTÃO POR PESSOA (CRM Chatwoot, pedido de 14/12/2026) — automação `chatwoot-cartao-unico`, por unidade, nasce DESLIGADA.
 *
 * O problema: o contato já é um só (a junção de duplicados cuida), mas o Chatwoot abre UMA CONVERSA POR CAIXA, e o cartão (etapa, consulta, motivos…) mora em
 * `conversations.custom_attributes`. Quem fala pelos dois números tem duas conversas e dois cartões que se afastam.
 *
 * O DESENHO (módulo fundo, interface rasa): este arquivo é o ÚNICO que copia o cartão de uma conversa para a outra. Ninguém mais muda. Cada conversa continua sendo
 * gravada pelos escritores de sempre (Sofia, régua, agenda, cadastrar-agendar, rodízio, telas do funil, e a menina pela barra lateral do Chatwoot); esta rotina olha a
 * PESSOA (contato) com conversa em 2 ou mais caixas da unidade e junta as cópias por uma conta de TRÊS PONTAS:
 *  - cada conversa do grupo leva `cartao_unico_ref` = o carimbo (hash) dos campos do cartão como ficaram na última junção;
 *  - conversa cujo cartão != carimbo foi MUDADA depois da junção (ou é conversa nova que já nasceu com conteúdo);
 *  - uma só mudou (e tinha carimbo): a cópia dela vale inteira, inclusive um campo esvaziado, e vai para as outras;
 *  - nenhuma mudou mas as cópias diferem (conversa nova e vazia chegando): união, a mais recente primeiro;
 *  - duas ou mais mudaram, ou a única que mudou é conversa nova: união, a conversa MAIS RECENTE (a «dona») ganha o conflito, e o conflito é contado.
 * Depois da junção todas ficam iguais e carimbadas: o ciclo seguinte não acha nada para fazer. Não há dois escritores no mesmo campo: o carimbo diz quem mudou por
 * último, então ninguém regrava ninguém «para sempre» (o teste `cartao-unico: ponto fixo` prova: segundo ciclo = zero gravação).
 *
 * ATENÇÃO (bloqueio para ligar): copiar etapa/fechou_tratamento para a conversa da OUTRA caixa pode fazer o CAPI dela enviar de novo um evento que a primeira já enviou
 * (o event_id leva o id da conversa). NÃO ligar numa unidade com `chatwoot-capi` ligado antes de o CAPI deduplicar por pessoa.
 *
 * O QUE FICA DE FORA, de propósito:
 *  - a PAUSA da IA (`ia_pausada_por/em` + etiqueta `ia-pausada`): é um par etiqueta+atributo preso à conversa e ao «resolver reativa»; copiar só o atributo deixaria
 *    meia-pausa. Segue por conversa (decisão aberta ao João);
 *  - tudo o que não está em CAMPOS_DO_CARTAO (marcas do resgate, etc.): nunca é lido nem apagado;
 *  - o contato: `contacts.custom_attributes` tem `etapa`/`funil` da importação do Kommo (kommo_*) — outra fonte, outra precedência; NÃO é tocado aqui;
 *  - conversa de GRUPO, ARQUIVO do histórico (`ehArquivo`) e caixa do tipo `historico`: não entram.
 *
 * SÓ NO PAPEL: decide tudo, LOGA só contagens e ids (nunca nome nem telefone) e não grava nada. LIGADO: grava, no máximo MAX_GRAVACOES_POR_CICLO conversas por ciclo, relendo a
 * conversa ao vivo antes de gravar (se o cartão dela mudou no caminho, pula; o próximo ciclo decide de novo). Nunca apaga conversa, nunca a resolve, nunca mexe em etiqueta.
 */
import { createHash } from 'node:crypto';
import { logger } from './logger.js';
import { algumaUnidadeForaDeDesligado, estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contaChatwootDoAmbiente, contextoDaUnidade, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { automacaoNaCaixa, configDaUnidade, unidadeDaCaixa, unidadesConfiguradas } from './chatwoot-unidades.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { ehArquivo } from './chatwoot-regua.js';

export const ID_CARTAO_UNICO = 'chatwoot-cartao-unico';
export const ATRIBUTO_CARIMBO = 'cartao_unico_ref';
export const MAX_GRAVACOES_POR_CICLO = 20;
const MAX_PAGINAS = 60;
const SWEEP_MS = 2 * 60_000;
const PRIMEIRA_MS = 150_000;
const VALIDADE_DA_LISTA_MS = 60_000;

/** O cartão: os atributos de CONVERSA que descrevem a PESSOA (etapa, consulta, motivos, tratamento). Lista fechada: chave fora dela nunca é lida nem apagada. */
export const CAMPOS_DO_CARTAO: readonly string[] = [
  'etapa', 'funil', 'etapa_tratamento', 'motivo_espera', 'motivo_nao_agendamento', 'motivo_nao_fechamento', 'qualificacao', 'pagamento_antecipado',
  'situacao_consulta', 'data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou', 'valor_consulta', 'retomar_em', 'outros_horarios_do_dia',
  'data_alta', 'data_retorno', 'proxima_sessao', 'hora_sessao', 'sessoes_previstas', 'sessoes_realizadas', 'compareceu_ultima_sessao', 'fechou_tratamento',
  'valor_fechado', 'valor_parcela', 'vencimento', 'programa', 'deixou_avaliacao_google', 'observacao_gac', 'ligacoes',
];

export type Campos = Record<string, unknown>;
export interface Membro {
  id: number;
  caixa: number;
  /** `last_activity_at` (segundos): a mais recente é a «dona» */
  atividade: number;
  /** os `custom_attributes` da conversa, como o Chatwoot os tem */
  attrs: Record<string, unknown>;
}

const vazio = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** Só os campos do cartão que têm valor. */
export function camposDoCartao(attrs: Record<string, unknown> | null | undefined): Campos {
  const o: Campos = {};
  for (const k of CAMPOS_DO_CARTAO) if (attrs && !vazio(attrs[k])) o[k] = attrs[k];
  return o;
}

const ordenar = (c: Campos): Campos => Object.fromEntries(Object.keys(c).sort().map((k) => [k, c[k]]));
export const carimbo = (c: Campos): string => createHash('sha1').update(JSON.stringify(ordenar(c))).digest('hex').slice(0, 12);
const iguais = (a: Campos, b: Campos): boolean => carimbo(a) === carimbo(b);

export type Origem = 'ja-igual' | 'so-carimbo' | 'copia-da-que-mudou' | 'uniao';
export interface Plano {
  dona: number;
  origem: Origem;
  /** o cartão certo da pessoa depois da junção */
  cartao: Campos;
  /** conversas que precisam ser gravadas (cartão diferente ou carimbo faltando/velho) */
  gravar: Array<{ id: number; motivo: 'cartao' | 'carimbo' }>;
  /** campos em que duas conversas MUDADAS discordavam (resolvido a favor da dona) */
  conflitos: string[];
}

/** Ordem de prioridade: mais recente primeiro (empate: id maior). */
const maisRecentePrimeiro = (a: Membro, b: Membro): number => b.atividade - a.atividade || b.id - a.id;

/** A decisão para UMA pessoa. Pura. Grupo com menos de 2 conversas: nada a fazer. */
export function planoDaPessoa(todos: readonly Membro[]): Plano | null {
  // UMA conversa por caixa: a mais recente. As antigas (resolvidas há meses, de outra rodada) têm cartão velho que não pode voltar para a conversa viva.
  const porCaixa = new Map<number, Membro>();
  for (const x of [...todos].sort(maisRecentePrimeiro)) if (!porCaixa.has(x.caixa)) porCaixa.set(x.caixa, x);
  const membros = [...porCaixa.values()];
  if (membros.length < 2) return null;
  const ordem = [...membros].sort(maisRecentePrimeiro);
  const dona = ordem[0]!;
  // grupo que JÁ foi junto (alguma conversa carimbada): a conversa sem carimbo é NOVA, nasceu depois, e o valor de partida dela (a etapa padrão) não derruba o cartão adiantado
  // da pessoa: ela só preenche o que falta. Grupo que nunca foi junto (nenhuma carimbada): a mais recente ganha, como em qualquer primeira junção.
  const grupoJaJunto = ordem.some((m) => typeof m.attrs[ATRIBUTO_CARIMBO] === 'string');
  const info = ordem.map((m) => {
    const campos = camposDoCartao(m.attrs);
    const ref = typeof m.attrs[ATRIBUTO_CARIMBO] === 'string' ? (m.attrs[ATRIBUTO_CARIMBO] as string) : null;
    const mudou = ref !== null ? carimbo(campos) !== ref : grupoJaJunto ? false : Object.keys(campos).length > 0;
    return { m, campos, ref, mudou };
  });
  const mudadas = info.filter((i) => i.mudou);
  const uniao = (prioridade: typeof info): Campos => {
    const o: Campos = {};
    for (const i of prioridade) for (const [k, v] of Object.entries(i.campos)) if (!(k in o)) o[k] = v;
    return o;
  };
  const conflitos = new Set<string>();
  for (let x = 0; x < mudadas.length; x++) {
    for (let y = x + 1; y < mudadas.length; y++) {
      for (const k of Object.keys(mudadas[x]!.campos)) if (k in mudadas[y]!.campos && JSON.stringify(mudadas[x]!.campos[k]) !== JSON.stringify(mudadas[y]!.campos[k])) conflitos.add(k);
    }
  }
  let cartao: Campos;
  let origem: Origem;
  if (mudadas.length === 1 && mudadas[0]!.ref !== null) {
    cartao = mudadas[0]!.campos; // a única que mudou e tinha carimbo: a cópia dela vale inteira (inclusive campo esvaziado)
    origem = 'copia-da-que-mudou';
  } else {
    // nenhuma mudou, ou a mudada é conversa nova (sem carimbo), ou várias mudaram: união; quem mudou vem primeiro, e dentro disso a mais recente
    const ordemUniao = [...info.filter((i) => i.mudou), ...info.filter((i) => !i.mudou && i.ref !== null), ...info.filter((i) => !i.mudou && i.ref === null)];
    cartao = uniao(ordemUniao);
    origem = 'uniao';
  }
  const alvo = carimbo(cartao);
  const gravar: Plano['gravar'] = [];
  for (const i of info) {
    const cartaoCerto = carimbo(i.campos) === alvo;
    if (!cartaoCerto) gravar.push({ id: i.m.id, motivo: 'cartao' });
    else if (i.ref !== alvo) gravar.push({ id: i.m.id, motivo: 'carimbo' });
  }
  const todasIguaisAntes = info.every((i) => carimbo(i.campos) === alvo);
  const jaCarimbadas = info.every((i) => i.ref === alvo);
  return { dona: dona.id, origem: gravar.length === 0 ? 'ja-igual' : todasIguaisAntes && !jaCarimbadas ? 'so-carimbo' : origem, cartao, gravar, conflitos: [...conflitos].sort() };
}

/** Os atributos que a conversa deve ter depois: o que ela tinha FORA do cartão, mais o cartão certo e o carimbo. */
export function atributosDepois(atuais: Record<string, unknown>, cartao: Campos): Record<string, unknown> {
  const fora: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(atuais ?? {})) if (!CAMPOS_DO_CARTAO.includes(k) && k !== ATRIBUTO_CARIMBO) fora[k] = v;
  return { ...fora, ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao) };
}

// ── leitura e gravação no Chatwoot ───────────────────────────────────────────────────────────────

export interface ConversaCrua {
  id: number;
  caixa: number;
  contato: number;
  atividade: number;
  attrs: Record<string, unknown>;
}

export interface PortasCartaoUnico {
  /** todas as conversas das caixas da unidade (cruas, já sem grupo/arquivo) */
  listar(caixas: readonly number[]): Promise<ConversaCrua[]>;
  /** as conversas de UMA pessoa nas caixas dadas (leitura ao vivo) */
  daPessoa(contato: number, caixas: readonly number[]): Promise<ConversaCrua[]>;
  /** a conversa AGORA */
  viva(id: number): Promise<ConversaCrua | null>;
  gravar(id: number, atributos: Record<string, unknown>): Promise<void>;
}

function lerCrua(raw: any): ConversaCrua | null {
  const id = Number(raw?.id);
  const contato = Number(raw?.meta?.sender?.id);
  const caixa = Number(raw?.inbox_id);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(contato) || contato <= 0 || !Number.isInteger(caixa) || caixa <= 0) return null;
  if (/@g\.us$/i.test(String(raw?.meta?.sender?.identifier ?? '')) || raw?.additional_attributes?.type === 'group' || raw?.additional_attributes?.group === true) return null;
  if (ehArquivo(raw)) return null;
  const attrs = raw?.custom_attributes && typeof raw.custom_attributes === 'object' && !Array.isArray(raw.custom_attributes) ? { ...raw.custom_attributes } : {};
  return { id, caixa, contato, atividade: Number(raw?.last_activity_at) || 0, attrs };
}

export function portasDoChatwoot(ctx: ContextoChatwoot): PortasCartaoUnico {
  return {
    async listar(caixas) {
      const saida: ConversaCrua[] = [];
      for (const caixa of caixas) {
        const lida = await paginasDaCaixa(ctx, caixa, { maxPaginas: MAX_PAGINAS, validadeMs: VALIDADE_DA_LISTA_MS, origem: 'cartao-unico' });
        if (lida.truncada) logger.warn({ caixa }, `${ID_CARTAO_UNICO}: a caixa passou do teto de páginas — pessoa com conversa além dele pode não ser unificada`);
        for (const pagina of lida.paginas as any[][]) for (const raw of pagina) { const c = lerCrua(raw); if (c) saida.push(c); }
      }
      return saida;
    },
    async daPessoa(contato, caixas) {
      const r = (await chamar(ctx, 'GET', `contacts/${contato}/conversations`)) as { payload?: any[] } | null;
      const ids = (Array.isArray(r?.payload) ? r.payload : []).filter((c) => caixas.includes(Number(c?.inbox_id))).map((c) => Number(c?.id));
      const saida: ConversaCrua[] = [];
      for (const id of ids) {
        const c = lerCrua(await chamar(ctx, 'GET', `conversations/${id}`));
        if (c && c.contato === contato) saida.push(c);
      }
      return saida;
    },
    async viva(id) {
      return lerCrua(await chamar(ctx, 'GET', `conversations/${id}`, { baixa: true, origem: 'cartao-unico' }));
    },
    async gravar(id, atributos) {
      await chamar(ctx, 'POST', `conversations/${id}/custom_attributes`, { corpo: { custom_attributes: atributos }, origem: 'cartao-unico' });
    },
  };
}

export interface Resumo {
  pessoas: number;
  conversas: number;
  /** pessoas com algo a fazer */
  comTrabalho: number;
  /** conversas que seriam/foram gravadas, por motivo */
  copias: number;
  carimbos: number;
  conflitos: number;
  gravadas: number;
  puladas: number;
  falhas: number;
}
const novoResumo = (): Resumo => ({ pessoas: 0, conversas: 0, comTrabalho: 0, copias: 0, carimbos: 0, conflitos: 0, gravadas: 0, puladas: 0, falhas: 0 });

/** O que o «só no papel» já contou (por dona): o mesmo plano não é logado de novo a cada 2 min. */
const assinaturasDoSeco = new Map<number, string>();
/** Pessoas (contato) em andamento: o ciclo e a pré-leitura da Sofia nunca gravam a mesma pessoa ao mesmo tempo. */
const emAndamento = new Set<number>();

/** Aplica o plano de UMA pessoa. `vivaDe` relê ao vivo; o cartão que mudou no caminho faz a conversa ser pulada neste ciclo. */
async function aplicar(p: PortasCartaoUnico, membros: readonly ConversaCrua[], plano: Plano, modo: 'seco' | 'ligado', r: Resumo, orcamento: { restante: number }, slug: string): Promise<void> {
  r.comTrabalho++;
  r.conflitos += plano.conflitos.length ? 1 : 0;
  for (const g of plano.gravar) {
    if (g.motivo === 'cartao') r.copias++;
    else r.carimbos++;
  }
  if (modo === 'seco') {
    // só contagens e ids — nunca nome nem telefone
    const assinatura = `${plano.dona}|${plano.origem}|${plano.gravar.map((g) => `${g.id}${g.motivo}`).join(",")}|${carimbo(plano.cartao)}`;
    if (assinaturasDoSeco.get(plano.dona) === assinatura) return;
    assinaturasDoSeco.set(plano.dona, assinatura);
    if (assinaturasDoSeco.size > 5000) assinaturasDoSeco.clear();
    logger.info({ slug, dona: plano.dona, origem: plano.origem, conversas: plano.gravar.map((g) => `${g.id}:${g.motivo}`), campos: Object.keys(plano.cartao).length, conflitos: plano.conflitos }, `${ID_CARTAO_UNICO}: [SECO] gravaria`);
    return;
  }
  // o grupo da pessoa é gravado INTEIRO ou nada: o teto não corta uma pessoa no meio (a metade gravada inverteria quem ganha no ciclo seguinte)
  if (orcamento.restante < plano.gravar.length) { r.puladas += plano.gravar.length; return; }
  try {
    const vivas = new Map<number, ConversaCrua>();
    for (const g of plano.gravar) {
      const antes = membros.find((m) => m.id === g.id)!;
      const viva = await p.viva(g.id);
      if (!viva || carimbo(camposDoCartao(viva.attrs)) !== carimbo(camposDoCartao(antes.attrs)) || viva.attrs[ATRIBUTO_CARIMBO] !== antes.attrs[ATRIBUTO_CARIMBO]) {
        r.puladas += plano.gravar.length; // mudou entre a leitura e a gravação: ninguém é gravado, o próximo ciclo decide de novo
        return;
      }
      vivas.set(g.id, viva);
    }
    // a dona por ÚLTIMO: se uma gravação falhar no meio, a dona ainda tem o cartão antigo e o ciclo seguinte decide igual
    for (const g of [...plano.gravar].sort((x, y) => Number(x.id === plano.dona) - Number(y.id === plano.dona))) {
      await p.gravar(g.id, atributosDepois(vivas.get(g.id)!.attrs, plano.cartao));
      orcamento.restante--;
      r.gravadas++;
    }
  } catch (err) {
    r.falhas++;
    logger.warn({ err: String(err), slug }, `${ID_CARTAO_UNICO}: falhou numa pessoa`);
  }
}

/** Um ciclo da unidade inteira. */
export async function cicloCartaoUnico(p: PortasCartaoUnico, caixas: readonly number[], modo: 'seco' | 'ligado', slug = ''): Promise<Resumo> {
  const todas = await p.listar(caixas);
  const porPessoa = new Map<number, ConversaCrua[]>();
  for (const c of todas) {
    const g = porPessoa.get(c.contato) ?? [];
    g.push(c);
    porPessoa.set(c.contato, g);
  }
  const r = novoResumo();
  const orcamento = { restante: MAX_GRAVACOES_POR_CICLO };
  for (const membros of porPessoa.values()) {
    // «mais de uma caixa»: duas conversas na MESMA caixa não são o caso (o Chatwoot trava em uma por caixa; o resto é histórico da mesma linha)
    if (new Set(membros.map((m) => m.caixa)).size < 2) continue;
    const plano = planoDaPessoa(membros.map((m) => ({ id: m.id, caixa: m.caixa, atividade: m.atividade, attrs: m.attrs })));
    if (!plano) continue;
    r.pessoas++;
    r.conversas += membros.length;
    if (!plano.gravar.length) continue;
    const contato = membros[0]!.contato;
    if (emAndamento.has(contato)) { r.puladas += plano.gravar.length; continue; }
    emAndamento.add(contato);
    try { await aplicar(p, membros, plano, modo, r, orcamento, slug); } finally { emAndamento.delete(contato); }
  }
  logger.info({ slug, modo, ...r }, `${ID_CARTAO_UNICO}: ciclo`);
  return r;
}

/** Só uma pessoa, na hora (a Sofia chama antes de ler o cartão, quando ligado). Devolve true se gravou alguma conversa. */
export async function sincronizarPessoa(p: PortasCartaoUnico, contato: number, caixas: readonly number[]): Promise<boolean> {
  const membros = await p.daPessoa(contato, caixas);
  if (new Set(membros.map((m) => m.caixa)).size < 2) return false;
  const plano = planoDaPessoa(membros.map((m) => ({ id: m.id, caixa: m.caixa, atividade: m.atividade, attrs: m.attrs })));
  if (!plano || !plano.gravar.length) return false;
  if (emAndamento.has(contato)) return false;
  emAndamento.add(contato);
  try {
    const r = novoResumo();
    await aplicar(p, membros, plano, 'ligado', r, { restante: MAX_GRAVACOES_POR_CICLO }, '');
    return r.gravadas > 0;
  } finally {
    emAndamento.delete(contato);
  }
}

// ── estado, caixas e worker ──────────────────────────────────────────────────────────────────────

/** As caixas da unidade em que o cartão é unificado: as que falam com paciente (a de histórico fica de fora). */
export function caixasDoCartaoUnico(slug: string): number[] {
  return (configDaUnidade(slug)?.caixas ?? []).filter((c) => c.tipo !== 'historico' && automacaoNaCaixa(c.id, ID_CARTAO_UNICO)).map((c) => c.id);
}

export const estadoCartaoUnico = (slug: string): Estado => estadoDaAutomacao(slug, ID_CARTAO_UNICO, process.env.CHATWOOT_CARTAO_UNICO_SLUGS);

/**
 * A Sofia pergunta antes de ler a conversa: a pessoa tem outra conversa em outra caixa? Só com a unidade LIGADA (no «só no papel» não muda nada para ninguém) e,
 * com a automação desligada em todo lugar, não faz NENHUMA chamada. Falha de rede nunca derruba a Sofia: devolve false e ela lê a conversa como está.
 */
export async function juntarCartaoAntesDeLer(ctx: ContextoChatwoot, conversa: number): Promise<boolean> {
  try {
    if (!algumaUnidadeForaDeDesligado(ID_CARTAO_UNICO) && !process.env.CHATWOOT_CARTAO_UNICO_SLUGS?.trim()) return false;
    const raw = (await chamar(ctx, 'GET', `conversations/${conversa}`)) as any;
    const caixa = Number(raw?.inbox_id);
    const contato = Number(raw?.meta?.sender?.id);
    const slug = unidadeDaCaixa(caixa);
    if (!slug || !Number.isInteger(contato) || contato <= 0 || estadoCartaoUnico(slug) !== 'ligado') return false;
    const caixas = caixasDoCartaoUnico(slug);
    if (!caixas.includes(caixa) || caixas.length < 2) return false;
    return await sincronizarPessoa(portasDoChatwoot(ctx), contato, caixas);
  } catch (err) {
    logger.warn({ err: String(err), conversa }, `${ID_CARTAO_UNICO}: não consegui juntar o cartão antes de ler`);
    return false;
  }
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

export async function varrerCartaoUnico(ctx: ContextoChatwoot, e: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    for (const u of unidadesConfiguradas()) {
      const modo = estadoCartaoUnico(u.slug);
      if (modo === 'desligado') continue;
      const caixas = caixasDoCartaoUnico(u.slug);
      if (caixas.length < 2) continue;
      const c = contextoDaUnidade(ctx, u.slug, e);
      if (!c) { logger.warn({ slug: u.slug }, `${ID_CARTAO_UNICO}: sem token/URL válidos — pulo`); continue; }
      try {
        await cicloCartaoUnico(portasDoChatwoot(c), caixas, modo, u.slug);
      } catch (err) {
        logger.warn({ err: String(err), slug: u.slug }, `${ID_CARTAO_UNICO}: ciclo falhou — tento no próximo`);
      }
    }
  } finally {
    rodando = false;
  }
}

export function startChatwootCartaoUnicoWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  primeira = setTimeout(() => void varrerCartaoUnico(ctx), PRIMEIRA_MS);
  timer = setInterval(() => void varrerCartaoUnico(ctx), SWEEP_MS);
  logger.info(`${ID_CARTAO_UNICO}: worker iniciado`);
}

export function stopChatwootCartaoUnicoWorker(): void {
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
