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
import { reguaPorPessoa } from './chatwoot-regua-pessoa.js';
import { CAIXAS_CAPI, CAIXAS_REGUA, configDaUnidade, unidadeDaCaixa, unidadesConfiguradas } from './chatwoot-unidades.js';
import { caixasDoCartaoUnicoNaLista } from './chatwoot-cartao-unico-caixas.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { ehArquivo } from './chatwoot-regua.js';
import { ATRIBUTO_COPIOU, ATRIBUTO_DE, ATRIBUTO_EM, camposDeCopia, datasDaCopia, lerCopiados, origensDaCopia } from './chatwoot-cartao-unico-copia.js';

export const ID_CARTAO_UNICO = 'chatwoot-cartao-unico';
export const ATRIBUTO_CARIMBO = 'cartao_unico_ref';
// a marca dos campos que vieram por cópia (contrato com o CAPI, #783): ver chatwoot-cartao-unico-copia.ts
export { ATRIBUTO_COPIOU, ATRIBUTO_DE, ATRIBUTO_EM, camposDeCopia, datasDaCopia, lerCopiados, origensDaCopia };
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

export type Origem = 'ja-igual' | 'so-carimbo' | 'copia-da-que-mudou' | 'uniao' | 'conflito';
export interface Plano {
  dona: number;
  origem: Origem;
  /** o cartão certo da pessoa depois da junção */
  cartao: Campos;
  /** conversas que precisam ser gravadas (cartão diferente ou carimbo faltando/velho) */
  gravar: Array<{ id: number; motivo: 'cartao' | 'carimbo' }>;
  /** campos em que duas conversas MUDADAS discordavam (resolvido a favor da dona) */
  conflitos: string[];
  /** de QUAL conversa veio cada campo do cartão certo (a que o tinha no plano): vai na marca das conversas que o recebem */
  origens: Record<string, number>;
  /** a PRIMEIRA junção desta pessoa (nenhuma conversa tinha o carimbo): o que se copia é estado ANTIGO e a marca não leva data (nunca gera evento) */
  primeira: boolean;
}

/** Ordem de prioridade: mais recente primeiro (empate: id maior). */
const maisRecentePrimeiro = (a: Membro, b: Membro): number => b.atividade - a.atividade || b.id - a.id;

/**
 * Os campos que ANDAM EM BLOCO: vêm da MESMA conversa, nunca misturados (data de uma consulta com a hora de outra, «Atendido» de uma com a data de outra). O bloco inteiro vai da conversa que ganha;
 * campo que ela não tem fica sem. Campo fora destes blocos anda sozinho.
 */
export const BLOCOS_DO_CARTAO: ReadonlyArray<readonly string[]> = [
  ['data_consulta', 'hora_consulta', 'situacao_consulta', 'categoria_consulta', 'outros_horarios_do_dia'],
  ['proxima_sessao', 'hora_sessao'],
  ['etapa', 'motivo_nao_agendamento', 'motivo_espera', 'motivo_nao_fechamento', 'retomar_em'],
];
const BLOCO_DO_CAMPO: ReadonlyMap<string, readonly string[]> = new Map(BLOCOS_DO_CARTAO.flatMap((b) => b.map((f) => [f, b] as const)));

const semAcento = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
/** «Hoje» em Belém (UTC−3, sem horário de verão), AAAA-MM-DD. */
export const hojeEmBelem = (agora: Date = new Date()): string => new Date(agora.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
/** Situações em que a data que sobrou no cartão NÃO é consulta de pé (vocabulário de chatwoot-agenda.ts: «Desmarcado», «Não compareceu»; «cancelada» por garantia). */
const consultaSemPe = (c: Campos): boolean => /^(desmarcad|nao compareceu|cancelad)/.test(semAcento(c.situacao_consulta));
/** Consulta DE PÉ: de hoje em diante e não desmarcada/cancelada/faltada. */
const consultaDeHojeEmDiante = (c: Campos, hoje: string): boolean => /^\d{4}-\d{2}-\d{2}/.test(String(c.data_consulta ?? '')) && String(c.data_consulta).slice(0, 10) >= hoje && !consultaSemPe(c);

/** A decisão para UMA pessoa. Pura. Grupo com menos de 2 conversas: nada a fazer. */
export function planoDaPessoa(todos: readonly Membro[], hoje: string = hojeEmBelem()): Plano | null {
  // UMA conversa por caixa: a mais recente. As antigas (resolvidas há meses, de outra rodada) têm cartão velho que não pode voltar para a conversa viva.
  const porCaixa = new Map<number, Membro>();
  for (const x of [...todos].sort(maisRecentePrimeiro)) if (!porCaixa.has(x.caixa)) porCaixa.set(x.caixa, x);
  const membros = [...porCaixa.values()];
  if (membros.length < 2) return null;
  const ordem = [...membros].sort(maisRecentePrimeiro);
  const dona = ordem[0]!;
  // grupo que JÁ foi junto (alguma conversa carimbada): a conversa SEM carimbo é nova ou REABERTA (uma resolvida velha que voltou) e só PREENCHE o que falta — nunca apaga o cartão vivo da pessoa
  // (o «Agendado 16/12» da outra conversa não pode virar o «Perdido 03/11» da reaberta). Ela só passa a ganhar o que mudar DEPOIS de receber o carimbo. Grupo que nunca foi junto (nenhuma
  // carimbada): a mais recente ganha, como em qualquer primeira junção. Todo desencontro entre uma sem carimbo e o resultado é CONFLITO e vai no log.
  const grupoJaJunto = ordem.some((m) => typeof m.attrs[ATRIBUTO_CARIMBO] === 'string');
  const info = ordem.map((m) => {
    const campos = camposDoCartao(m.attrs);
    const ref = typeof m.attrs[ATRIBUTO_CARIMBO] === 'string' ? (m.attrs[ATRIBUTO_CARIMBO] as string) : null;
    const mudou = ref !== null ? carimbo(campos) !== ref : !grupoJaJunto && Object.keys(campos).length > 0;
    return { m, campos, ref, mudou };
  });
  const mudadas = info.filter((i) => i.mudou);
  const origens: Record<string, number> = {};
  // Havendo consulta de HOJE em diante em ALGUMA conversa, o «Perdido/Frio» de outra NÃO entra no cartão (nem com a etapa da viva vazia: a Sessão de 16/12 não vira «Perdido»): vai como CONFLITO no log.
  // A barreira vale só para o Perdido/Frio de conversa SEM carimbo (velha ou reaberta): o de conversa carimbada foi decisão de alguém e vale.
  const existeFutura = info.some((i) => consultaDeHojeEmDiante(i.campos, hoje));
  const encerradaNaEtapa = (i: (typeof info)[number]): boolean => ['perdido', 'frio'].includes(semAcento(i.campos.etapa));
  const conflitosDeEtapa = new Set<string>();
  // a união por BLOCO: a primeira conversa (na ordem de prioridade) que tem QUALQUER campo do bloco leva o bloco inteiro, e as outras não mexem nele
  const uniao = (prioridade: typeof info): Campos => {
    const o: Campos = {};
    const feitos = new Set<string>();
    for (const i of prioridade) {
      for (const k of CAMPOS_DO_CARTAO) {
        if (!(k in i.campos)) continue;
        const bloco = BLOCO_DO_CAMPO.get(k) ?? [k];
        if (feitos.has(bloco[0]!)) continue;
        if (existeFutura && bloco[0] === 'etapa' && i.ref === null && encerradaNaEtapa(i)) {
          conflitosDeEtapa.add('etapa');
          continue; // o bloco da etapa fica para quem não está encerrada (ou sem etapa)
        }
        feitos.add(bloco[0]!);
        for (const f of bloco) if (f in i.campos) { o[f] = i.campos[f]; origens[f] = i.m.id; }
      }
    }
    return o;
  };
  let cartao: Campos;
  let origem: Origem;
  const tudoQuieto = info.every((i) => i.ref !== null && !i.mudou && i.ref === info[0]!.ref);
  if (tudoQuieto) {
    cartao = info[0]!.campos; // todas carimbadas, iguais e nada mudou desde a última junção: não decide de novo (0 gravações)
    origem = 'ja-igual';
  } else if (mudadas.length === 1 && mudadas[0]!.ref !== null) {
    cartao = mudadas[0]!.campos; // a única que mudou e tinha carimbo: a cópia dela vale inteira (inclusive campo esvaziado)
    for (const k of Object.keys(cartao)) origens[k] = mudadas[0]!.m.id;
    origem = 'copia-da-que-mudou';
  } else if (!grupoJaJunto) {
    // 1ª JUNÇÃO (nenhuma conversa carimbada): regra única e simples, nada de «a mais recente ganha».
    //  a) a consulta de HOJE em diante (e quem está Agendado/Confirmado) ganha de consulta passada, de Perdido/Frio e de vazio;
    //  b) conversa encerrada (Perdido/Frio sem consulta de pé, ex.: uma resolvida velha que reabriu) só PREENCHE o que falta;
    //  c) duas consultas futuras DIFERENTES (ou a mesma consulta com hora diferente) = conflito real: NÃO copia nada, deixa como está nas duas e conta como conflito para a equipe resolver.
    const futuras = info.filter((i) => consultaDeHojeEmDiante(i.campos, hoje));
    const distintas = new Set(futuras.map((i) => `${String(i.campos.data_consulta).slice(0, 10)}|${String(i.campos.hora_consulta ?? '')}`));
    if (distintas.size > 1) return { dona: dona.id, origem: 'conflito', cartao: {}, gravar: [], conflitos: ['data_consulta', 'hora_consulta'], origens: {}, primeira: true };
    const viva = (i: (typeof info)[number]): boolean => consultaDeHojeEmDiante(i.campos, hoje) || ['agendado', 'confirmado'].includes(semAcento(i.campos.etapa));
    const encerrada = (i: (typeof info)[number]): boolean => !viva(i) && ['perdido', 'frio'].includes(semAcento(i.campos.etapa));
    cartao = uniao([...info.filter(viva), ...info.filter((i) => !viva(i) && !encerrada(i)), ...info.filter(encerrada)]);
    origem = 'uniao';
  } else {
    // nenhuma mudou, ou a mudada é conversa nova/reaberta (sem carimbo), ou várias mudaram: união; quem mudou vem primeiro, e dentro disso a mais recente
    const ordemUniao = [...info.filter((i) => i.mudou), ...info.filter((i) => !i.mudou && i.ref !== null), ...info.filter((i) => !i.mudou && i.ref === null)];
    cartao = uniao(ordemUniao);
    origem = 'uniao';
  }
  // CONFLITO = uma conversa que decidiu por si (mudou depois do carimbo, ou está sem carimbo: nova, reaberta, 1ª junção) discorda do cartão que ficou, em campo que as duas têm
  const conflitos = new Set<string>(conflitosDeEtapa);
  for (const i of info) {
    if (!i.mudou && i.ref !== null) continue;
    for (const [k, v] of Object.entries(i.campos)) if (k in cartao && JSON.stringify(cartao[k]) !== JSON.stringify(v)) conflitos.add(k);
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
  return { dona: dona.id, origem: gravar.length === 0 ? 'ja-igual' : todasIguaisAntes && !jaCarimbadas ? 'so-carimbo' : origem, cartao, gravar, conflitos: [...conflitos].sort(), origens, primeira: !grupoJaJunto };
}

/** Os atributos que a conversa deve ter depois: o que ela tinha FORA do cartão, mais o cartão certo e o carimbo. */
/**
 * `quando` = o instante em que o cartão único VIU a mudança na origem; `null` (estado ANTIGO) na PRIMEIRA junção da pessoa E em toda conversa que recebe a cópia SEM ter carimbo próprio (nova ou reaberta: o cartão velho da outra conversa não nasce hoje): o campo copiado não leva data e nunca gera evento no CAPI.
 */
export function atributosDepois(atuais: Record<string, unknown>, cartao: Campos, comoCopia = false, origens: Record<string, number> = {}, quando: string | null = null, origensComCarimbo?: ReadonlySet<number>): Record<string, unknown> {
  const fora: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(atuais ?? {})) if (!CAMPOS_DO_CARTAO.includes(k) && k !== ATRIBUTO_CARIMBO && (comoCopia ? k !== ATRIBUTO_COPIOU && k !== ATRIBUTO_DE && k !== ATRIBUTO_EM : true)) fora[k] = v;
  // quem RECEBE o cartão leva a marca dos campos que vieram por cópia; quem só leva o carimbo não mexe nela
  const copiados = comoCopia ? copiadosDepois(atuais, cartao) : {};
  // de qual conversa veio cada campo copiado: a desta cópia, ou a que já valia (campo que seguiu igual)
  const de: Record<string, number> = {};
  const em: Record<string, string> = {};
  if (comoCopia) {
    const antes = origensDaCopia(atuais);
    const datasAntes = datasDaCopia(atuais);
    const anterior = lerCopiados(atuais);
    for (const k of Object.keys(copiados)) {
      const novo = anterior[k] !== copiados[k] || String(atuais?.[k] ?? '') !== copiados[k]; // este campo foi mudado por ESTA cópia
      const o = (novo ? origens[k] : undefined) ?? antes[k] ?? origens[k];
      if (o) de[k] = o;
      // data só se a conversa de ORIGEM do campo já tem carimbo próprio: origem nova/reaberta (sem carimbo) traz estado ANTIGO, que nunca é «de agora»
      const d = novo ? (!origensComCarimbo || (origens[k] !== undefined && origensComCarimbo.has(origens[k]!)) ? quando : null) : (datasAntes[k] ?? null);
      if (d) em[k] = d;
    }
  }
  return {
    ...fora, ...cartao, [ATRIBUTO_CARIMBO]: carimbo(cartao),
    ...(Object.keys(copiados).length ? { [ATRIBUTO_COPIOU]: JSON.stringify(copiados) } : {}),
    ...(Object.keys(de).length ? { [ATRIBUTO_DE]: JSON.stringify(de) } : {}),
    ...(Object.keys(em).length ? { [ATRIBUTO_EM]: JSON.stringify(em) } : {}),
  };
}

/** O que fica marcado como copiado depois desta junção: os campos que ESTA cópia mudou, mais os que já eram cópia e seguem iguais. */
function copiadosDepois(atuais: Record<string, unknown>, cartao: Campos): Record<string, string> {
  const antes = lerCopiados(atuais);
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(cartao)) {
    const valor = String(v);
    if (String(atuais?.[k] ?? '') !== valor || antes[k] === valor) o[k] = valor;
  }
  return o;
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
  // conversa RESOLVIDA (a listagem é `status=all`) não entra: o cartão dela é história, e uma resolvida velha não pode devolver campo para a conversa viva
  if (String(raw?.status ?? '') === 'resolved') return null;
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
  /** pessoas em CONFLITO REAL na 1ª junção (duas consultas futuras diferentes): nada foi copiado */
  conflitosReais: number;
  /** o que o «só no papel» (ou o bloqueio) GRAVARIA: nunca se confunde com o que foi gravado */
  copiasPlanejadas: number;
  carimbosPlanejados: number;
  conflitosPlanejados: number;
  gravadas: number;
  puladas: number;
  falhas: number;
}
const novoResumo = (): Resumo => ({ pessoas: 0, conversas: 0, comTrabalho: 0, copias: 0, carimbos: 0, conflitos: 0, conflitosReais: 0, copiasPlanejadas: 0, carimbosPlanejados: 0, conflitosPlanejados: 0, gravadas: 0, puladas: 0, falhas: 0 });

/** O que o «só no papel» já contou (por dona): o mesmo plano não é logado de novo a cada 2 min. */
const assinaturasDoSeco = new Map<number, string>();
/** Pessoas (contato) em andamento: o ciclo e a pré-leitura da Sofia nunca gravam a mesma pessoa ao mesmo tempo. */
const emAndamento = new Set<number>();

/**
 * Aplica o plano de UMA pessoa. Só no papel: conta o que gravaria (campos `*Planejad*`) e loga ids. Ligado, cada conversa é RELIDA logo antes da gravação DELA e o cartão é mesclado sobre essa leitura
 * (uma pausa ou outro campo que a equipe gravou no intervalo não é apagado). As que RECEBEM o cartão vão primeiro, as que só levam o carimbo por último (se algo falhar no meio, o ciclo seguinte decide igual).
 * Cópias, carimbos e conflitos só são contados DEPOIS de gravados.
 */
async function aplicar(p: PortasCartaoUnico, membros: readonly ConversaCrua[], plano: Plano, modo: 'seco' | 'ligado', r: Resumo, orcamento: { restante: number }, slug: string): Promise<void> {
  r.comTrabalho++;
  if (modo === 'seco') {
    for (const g of plano.gravar) {
      if (g.motivo === 'cartao') r.copiasPlanejadas++;
      else r.carimbosPlanejados++;
    }
    r.conflitosPlanejados += plano.conflitos.length ? 1 : 0;
    // só contagens e ids — nunca nome nem telefone
    const assinatura = `${plano.dona}|${plano.origem}|${plano.gravar.map((g) => `${g.id}${g.motivo}`).join(',')}|${carimbo(plano.cartao)}`;
    if (assinaturasDoSeco.get(plano.dona) === assinatura) return;
    assinaturasDoSeco.set(plano.dona, assinatura);
    if (assinaturasDoSeco.size > 5000) assinaturasDoSeco.clear();
    logger.info({ slug, dona: plano.dona, origem: plano.origem, conversas: plano.gravar.map((g) => `${g.id}:${g.motivo}`), campos: Object.keys(plano.cartao).length, conflitos: plano.conflitos }, `${ID_CARTAO_UNICO}: [SECO] gravaria`);
    return;
  }
  // o grupo da pessoa é gravado INTEIRO ou nada: o teto não corta uma pessoa no meio
  if (orcamento.restante < plano.gravar.length) { r.puladas += plano.gravar.length; return; }
  const ordem = [...plano.gravar].sort((x, y) => Number(x.motivo === 'carimbo') - Number(y.motivo === 'carimbo') || Number(x.id === plano.dona) - Number(y.id === plano.dona));
  let copias = 0;
  let carimbos = 0;
  let gravadasDaPessoa = 0;
  try {
    for (const g of ordem) {
      const antes = membros.find((m) => m.id === g.id)!;
      const viva = await p.viva(g.id); // a leitura logo antes DESTA gravação
      if (!viva || carimbo(camposDoCartao(viva.attrs)) !== carimbo(camposDoCartao(antes.attrs)) || viva.attrs[ATRIBUTO_CARIMBO] !== antes.attrs[ATRIBUTO_CARIMBO]) {
        r.puladas += ordem.length - gravadasDaPessoa; // mudou depois da leitura do ciclo: para por aqui, o próximo ciclo decide de novo
        break;
      }
      await p.gravar(g.id, atributosDepois(viva.attrs, plano.cartao, g.motivo === 'cartao', plano.origens, plano.primeira || typeof viva.attrs[ATRIBUTO_CARIMBO] !== 'string' ? null : new Date().toISOString(), new Set(membros.filter((x) => typeof x.attrs[ATRIBUTO_CARIMBO] === 'string').map((x) => x.id))));
      orcamento.restante--;
      gravadasDaPessoa++;
      if (g.motivo === 'cartao') copias++;
      else carimbos++;
    }
  } catch (err) {
    r.falhas++;
    logger.warn({ err: String(err), slug }, `${ID_CARTAO_UNICO}: falhou numa pessoa`);
  }
  r.gravadas += gravadasDaPessoa;
  r.copias += copias;
  r.carimbos += carimbos;
  if (gravadasDaPessoa === ordem.length && plano.conflitos.length) r.conflitos++;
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
    if (plano.origem === 'conflito') {
      // conflito real da 1ª junção: nada é copiado; vai para o log (uma vez por situação) para a equipe resolver
      r.conflitosReais++;
      const assinatura = `conflito|${membros.map((m) => m.id).sort().join(',')}`;
      if (assinaturasDoSeco.get(plano.dona) !== assinatura) {
        assinaturasDoSeco.set(plano.dona, assinatura);
        logger.warn({ slug, conversas: membros.map((m) => m.id) }, `${ID_CARTAO_UNICO}: CONFLITO na 1ª junção — duas consultas futuras diferentes; não copiei nada, a equipe resolve`);
      }
      continue;
    }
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

/** As caixas da unidade em que o cartão é unificado: SÓ as da lista explícita da unidade (`CHATWOOT_CARTAO_UNICO_CAIXAS`) que falam com paciente (a de histórico fica de fora). */
export function caixasDoCartaoUnico(slug: string, env: NodeJS.ProcessEnv = process.env): number[] {
  const daUnidade = new Set((configDaUnidade(slug)?.caixas ?? []).filter((c) => c.tipo !== 'historico').map((c) => c.id));
  return caixasDoCartaoUnicoNaLista(slug, env.CHATWOOT_CARTAO_UNICO_CAIXAS).filter((id) => daUnidade.has(id));
}

export const estadoCartaoUnico = (slug: string, e: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_CARTAO_UNICO, e.CHATWOOT_CARTAO_UNICO_SLUGS);

/**
 * TRAVAS EM CÓDIGO (senior, 14/12): copiar o cartão entre as caixas faria OUTRAS automações agirem de novo.
 *  - `chatwoot-capi` LIGADO na unidade com alguma caixa do grupo no CAPI: a etapa/«fechou tratamento» copiada pode repetir Purchase/AddToCart (event_id é por conversa, até o PR #783 estar no ar).
 *    Quem liberar depois do #783 em produção põe `CHATWOOT_CARTAO_UNICO_COM_CAPI=1`.
 *  - `chatwoot-regua` LIGADA com alguma caixa do grupo na régua: a etapa copiada da caixa sem régua para a caixa com régua dispara a régua dela (qualificação, perdido, parabéns da alta, NPS), e o «sem resposta →
 *    Perdido» da régua subiria para a outra caixa. Enquanto a régua não souber que as duas conversas são a mesma pessoa, não grava. `CHATWOOT_CARTAO_UNICO_COM_REGUA=1` libera (decisão de quem leu o seco).
 * Bloqueado = o ciclo roda em «só no papel» (decide e conta o que gravaria, não grava) e a pré-leitura da Sofia não grava. Devolve o motivo, ou null.
 */
export function bloqueioDoCartaoUnico(slug: string, caixas: readonly number[], e: NodeJS.ProcessEnv = process.env): 'capi-ligado' | 'regua-ligada' | null {
  if (e.CHATWOOT_CARTAO_UNICO_COM_CAPI !== '1' && estadoDaAutomacao(slug, 'chatwoot-capi', e.CHATWOOT_CAPI_SLUGS) === 'ligado' && caixas.some((c) => CAIXAS_CAPI[c])) return 'capi-ligado';
  // a trava da régua LIBERA SOZINHA quando a régua por pessoa está ativa na unidade (ligada): ela já trata as duas conversas como uma pessoa (cópia não dispara, mensagem uma vez só, última mensagem da pessoa)
  if (e.CHATWOOT_CARTAO_UNICO_COM_REGUA !== '1' && reguaPorPessoa(slug, e) !== 'ligado' && estadoDaAutomacao(slug, 'chatwoot-regua', e.CHATWOOT_REGUA_SLUGS) === 'ligado' && caixas.some((c) => CAIXAS_REGUA[c])) return 'regua-ligada';
  return null;
}
const bloqueiosAvisados = new Set<string>();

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
    if (bloqueioDoCartaoUnico(slug, caixas)) return false; // travado (CAPI/régua ligados): a Sofia lê a conversa como está
    return await sincronizarPessoa(portasDoChatwoot(ctx), contato, caixas);
  } catch (err) {
    logger.warn({ err: String(err), conversa }, `${ID_CARTAO_UNICO}: não consegui juntar o cartão antes de ler`);
    return false;
  }
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

export async function varrerCartaoUnico(ctx: ContextoChatwoot, e: NodeJS.ProcessEnv = process.env, portas: (c: ContextoChatwoot) => PortasCartaoUnico = portasDoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    for (const u of unidadesConfiguradas()) {
      let modo = estadoCartaoUnico(u.slug, e);
      if (modo === 'desligado') continue;
      const caixas = caixasDoCartaoUnico(u.slug, e);
      if (caixas.length < 2) continue;
      const bloqueio = modo === 'ligado' ? bloqueioDoCartaoUnico(u.slug, caixas, e) : null;
      if (bloqueio) {
        modo = 'seco'; // ligado, mas travado: decide e conta o que gravaria, não grava
        if (!bloqueiosAvisados.has(`${u.slug}|${bloqueio}`)) { bloqueiosAvisados.add(`${u.slug}|${bloqueio}`); logger.warn({ slug: u.slug, bloqueio }, `${ID_CARTAO_UNICO}: ligado, mas TRAVADO (${bloqueio}) — rodo em «só no papel» e não gravo nada`); }
      }
      const c = contextoDaUnidade(ctx, u.slug, e);
      if (!c) { logger.warn({ slug: u.slug }, `${ID_CARTAO_UNICO}: sem token/URL válidos — pulo`); continue; }
      try {
        await cicloCartaoUnico(portas(c), caixas, modo, u.slug);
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
