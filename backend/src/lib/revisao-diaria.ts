/**
 * REVISÃO DIÁRIA (08/12/2026) — todo dia às 7h de Belém, as mensagens AUTOMÁTICAS de ontem (Sofia, régua, portão, rotina) passam por um juiz
 * (um modelo) que lê a conversa antes e depois e marca o que parece errado. É o segundo olho: o paciente avisa pelo SINAL (`sinal-de-erro.ts`);
 * o juiz acha o que o paciente não disse.
 *
 * Aqui só a parte que não toca o mundo: amostra, pedido ao juiz, leitura da resposta, texto do resumo e o passo completo com as portas
 * injetadas (`DepsDaRevisao`). Quem lê o Chatwoot, grava no banco e manda o zap é `revisao-diaria-worker.ts`.
 *
 * NUNCA fala com grupo, clínica ou paciente. O único destino possível é o WhatsApp do João, e só pela porta `enviarAoJoao` (que o worker
 * liga atrás de `REVISAO_DIARIA_WHATSAPP=ligado`).
 */
import { mascararPii } from './pii.js';
import { acharSinais, ROTULO_DO_SINAL, type CategoriaDoSinal, type MensagemDaConversa, type SinalDeErro } from './sinal-de-erro.js';

/** Quantas mensagens o juiz lê por dia (o resto do dia fica de fora; menos que isto, entram todas). */
export const TETO_DA_AMOSTRA = 60;
/** Quantas falas o juiz vê antes e depois da mensagem revisada. */
export const FALAS_ANTES = 6;
export const FALAS_DEPOIS = 4;
/** Linhas por seção no resumo ao João («lista curta»). */
export const MAX_LINHAS_NO_RESUMO = 8;
const TAMANHO_MAX_DA_FALA = 600;

export const MOTIVOS = ['fora-de-contexto', 'dado-nao-bate', 'repetida', 'tom-errado'] as const;
export type Motivo = (typeof MOTIVOS)[number];
export const ROTULO_DO_MOTIVO: Readonly<Record<Motivo, string>> = {
  'fora-de-contexto': 'fora de contexto',
  'dado-nao-bate': 'data/hora/valor que não bate',
  repetida: 'repetida',
  'tom-errado': 'tom errado',
};

// ── o dia ─────────────────────────────────────────────────────────────────────────────────────────────────────

const FUSO = 'America/Belem';

function partes(d: Date): { ano: number; mes: number; dia: number; hora: number } {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(d);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? '0');
  return { ano: n('year'), mes: n('month'), dia: n('day'), hora: n('hour') };
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** `AAAA-MM-DD` de hoje em Belém. */
export function hojeEmBelem(agora: Date): string {
  const p = partes(agora);
  return `${p.ano}-${doisDigitos(p.mes)}-${doisDigitos(p.dia)}`;
}

/**
 * O dia de ONTEM em Belém: o texto `AAAA-MM-DD` e os dois instantes que o limitam. Belém é UTC-3 o ano todo (sem horário de verão desde 2019),
 * então 00:00 de Belém é 03:00 UTC.
 */
export function ontemEmBelem(agora: Date): { dia: string; de: Date; ate: Date } {
  const hoje = hojeEmBelem(agora);
  const [a, m, d] = hoje.split('-').map(Number);
  const inicioHoje = Date.UTC(a, m - 1, d, 3, 0, 0);
  const de = new Date(inicioHoje - 24 * 3_600_000);
  const p = partes(de);
  return { dia: `${p.ano}-${doisDigitos(p.mes)}-${doisDigitos(p.dia)}`, de, ate: new Date(inicioHoje) };
}

/** A hora de Belém (0–23). */
export const horaEmBelem = (agora: Date): number => partes(agora).hora;

export const HORA_DA_REVISAO = 7;
/** Depois deste horário o dia fica sem revisão (o resumo de ontem às 15h seria ruído, e o de amanhã já chega). */
export const HORA_LIMITE_DA_REVISAO = 12;

export function estaNaHoraDaRevisao(agora: Date): boolean {
  const h = horaEmBelem(agora);
  return h >= HORA_DA_REVISAO && h < HORA_LIMITE_DA_REVISAO;
}

// ── a amostra ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface Candidata {
  conversationId: number;
  mensagemId: number;
  papel: 'sofia' | 'robo';
  em: Date;
  texto: string;
  regra: string | null;
  /** o paciente respondeu a esta mensagem com um sinal de erro (`sinal-de-erro.ts`): entra primeiro */
  comSinal: boolean;
}

/** Hash pequeno e estável (FNV-1a): a «aleatoriedade» da amostra é a mesma se o passo for repetido no mesmo dia. */
export function hashEstavel(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Até `teto` mensagens. Com menos que isso, TODAS. Com mais, a prioridade é: (1) as que o paciente já reclamou; (2) as da régua/portão/rotina
 * (os lembretes e retomadas, onde o erro é mais caro e o texto é de modelo); (3) as da Sofia, sorteadas pelo dia (estável, não muda se repetir).
 */
export function amostrar(candidatas: readonly Candidata[], dia: string, teto: number = TETO_DA_AMOSTRA): Candidata[] {
  if (candidatas.length <= teto) return [...candidatas].sort((a, b) => a.em.getTime() - b.em.getTime());
  const ordem = (c: Candidata) => (c.comSinal ? 0 : c.papel === 'robo' ? 1 : 2);
  return [...candidatas]
    .sort((a, b) => ordem(a) - ordem(b) || hashEstavel(`${dia}:${a.conversationId}:${a.mensagemId}`) - hashEstavel(`${dia}:${b.conversationId}:${b.mensagemId}`))
    .slice(0, teto)
    .sort((a, b) => a.em.getTime() - b.em.getTime());
}

// ── o juiz ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface FatosDaConversa {
  data_consulta?: string;
  hora_consulta?: string;
  situacao_consulta?: string;
}

const QUEM: Readonly<Record<MensagemDaConversa['papel'], string>> = { paciente: 'PACIENTE', sofia: 'SOFIA (IA)', robo: 'AUTOMÁTICA (régua/rotina)', humano: 'EQUIPE' };

const corta = (t: string) => (t.length > TAMANHO_MAX_DA_FALA ? `${t.slice(0, TAMANHO_MAX_DA_FALA)}…` : t);

export const SISTEMA_DO_JUIZ = [
  'Você revisa mensagens AUTOMÁTICAS que uma clínica de fisioterapia mandou a pacientes pelo WhatsApp. Você NÃO reescreve nada: só diz se a mensagem marcada com >>> parece ERRADA, lendo o que veio antes e depois.',
  'Marque "suspeita" SOMENTE se houver um motivo claro, entre estes:',
  '- fora-de-contexto: a mensagem não tem a ver com o que o paciente vinha dizendo, ou fala de algo que a conversa mostra que já aconteceu ou não existe;',
  '- dado-nao-bate: data, hora, dia da semana, valor ou endereço que contradiz os FATOS ou o que a própria conversa diz;',
  '- repetida: repete o que acabou de ser dito/mandado, sem o paciente ter pedido;',
  '- tom-errado: tom frio, pressionando, ou alegre demais para o que o paciente disse (dor, queixa, luto, irritação).',
  'Os FATOS são o estado do cartão HOJE: a consulta pode ter sido remarcada, cancelada ou atendida DEPOIS da mensagem. Não use o fato novo contra uma mensagem que estava certa quando foi enviada; use a própria conversa.',
  'Na dúvida, "ok". Mensagem de modelo curta e educada, mesmo genérica, é "ok". Não critique estilo.',
  'Responda SOMENTE um JSON: {"veredito":"ok"|"suspeita","motivos":[…só os motivos acima…],"explicacao":"uma frase curta, sem nomes nem telefones"}.',
].join('\n');

export interface PedidoDoJuiz {
  system: string;
  user: string;
}

/** O texto que o juiz lê: os fatos da conversa, as falas de antes, a mensagem marcada e as falas de depois. Telefone/CPF/e-mail saem antes de ir ao modelo. */
export function montarPedidoDoJuiz(alvo: Candidata, conversa: readonly MensagemDaConversa[], fatos: FatosDaConversa = {}): PedidoDoJuiz {
  const ordem = [...conversa].sort((a, b) => a.em.getTime() - b.em.getTime());
  const i = ordem.findIndex((m) => m.id === alvo.mensagemId && m.papel !== 'paciente');
  const antes = i >= 0 ? ordem.slice(Math.max(0, i - FALAS_ANTES), i) : [];
  const depois = i >= 0 ? ordem.slice(i + 1, i + 1 + FALAS_DEPOIS) : [];
  const linha = (m: MensagemDaConversa, marca = '') => `${marca}[${QUEM[m.papel]}] ${mascararPii(corta(m.texto.replace(/\s+/g, ' ').trim()))}`;
  const fatosTxt = Object.entries(fatos)
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => `- ${k}: ${String(v).trim()}`);
  const user = [
    `FATOS DO CARTÃO (estado de HOJE, do CRM; podem faltar):\n${fatosTxt.length ? fatosTxt.join('\n') : '- (nenhum)'}`,
    `ANTES:\n${antes.length ? antes.map((m) => linha(m)).join('\n') : '(início da conversa)'}`,
    `MENSAGEM REVISADA (enviada em ${alvo.em.toISOString()}, regra ${alvo.regra ?? alvo.papel}):\n${linha({ id: alvo.mensagemId, papel: alvo.papel, em: alvo.em, texto: alvo.texto }, '>>> ')}`,
    `DEPOIS:\n${depois.length ? depois.map((m) => linha(m)).join('\n') : '(nada depois)'}`,
  ].join('\n\n');
  return { system: SISTEMA_DO_JUIZ, user };
}

export interface Veredito {
  veredito: 'ok' | 'suspeita';
  motivos: Motivo[];
  explicacao: string;
}

/**
 * A resposta do juiz → veredito. `null` = resposta que não dá para confiar (JSON quebrado, veredito fora da lista, «suspeita» sem nenhum motivo
 * válido): NÃO vira registro (ficaria uma suspeita sem dizer de quê) e é contada como «sem veredito».
 */
export function interpretarVeredito(bruto: string): Veredito | null {
  let o: unknown;
  try {
    const t = String(bruto ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    o = JSON.parse(t);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as { veredito?: unknown; motivos?: unknown; explicacao?: unknown };
  const explicacao = typeof r.explicacao === 'string' ? mascararPii(r.explicacao.trim()).slice(0, 300) : '';
  if (r.veredito === 'ok') return { veredito: 'ok', motivos: [], explicacao };
  if (r.veredito !== 'suspeita') return null;
  const motivos = (Array.isArray(r.motivos) ? r.motivos : []).filter((m): m is Motivo => (MOTIVOS as readonly unknown[]).includes(m));
  if (motivos.length === 0) return null;
  return { veredito: 'suspeita', motivos: [...new Set(motivos)], explicacao };
}

// ── o resumo ao João ──────────────────────────────────────────────────────────────────────────────────────────

export interface CasoDoResumo {
  link: string | null;
  rotulo: string;
}

export interface DadosDoResumo {
  dia: string;
  unidade: string;
  revisadas: number;
  semVeredito: number;
  suspeitas: CasoDoResumo[];
  sinais: CasoDoResumo[];
  /** conversas ativas que NÃO foram lidas (passou do teto de conversas ou a leitura falhou): o que não foi lido pode ser o erro */
  naoLidas?: number;
}

const dataCurta = (dia: string) => dia.split('-').reverse().slice(0, 2).join('/');

/** Acima desta fração de mensagens «sem veredito» a revisão NÃO vale como «sem erro»: o que o juiz não leu pode ser justamente o erro. */
export const LIMITE_SEM_VEREDITO = 0.2;

export function revisaoIncompleta(revisadas: number, semVeredito: number): boolean {
  const total = revisadas + semVeredito;
  return semVeredito > 0 && total > 0 && semVeredito / total > LIMITE_SEM_VEREDITO;
}

/**
 * 1 linha por caso, com o link da conversa no CRM e o motivo. Sem nada no dia: «✅ Nenhum erro provável ontem» — mas SÓ se o juiz leu (quase) tudo:
 * com mais de 20% das mensagens sem veredito o texto diz «INCOMPLETA» e nunca leva o ✅ (1 lida e 59 sem veredito não é «nenhum erro»).
 */
export function textoDoResumo(d: DadosDoResumo): string {
  const juizIncompleto = revisaoIncompleta(d.revisadas, d.semVeredito);
  const naoLidas = d.naoLidas ?? 0;
  const incompleta = juizIncompleto || naoLidas > 0;
  const porques = [
    juizIncompleto ? `o juiz não respondeu em ${d.semVeredito} de ${d.revisadas + d.semVeredito} mensagens` : '',
    naoLidas > 0 ? `${naoLidas} conversas ativas não foram lidas` : '',
  ].filter(Boolean);
  const cabecalhoIncompleto = `Revisão de ontem (${dataCurta(d.dia)}) INCOMPLETA · ${d.unidade}: ${porques.join('; ')}. Isto NÃO quer dizer que ontem não teve erro.`;
  if (d.suspeitas.length === 0 && d.sinais.length === 0) {
    if (incompleta) return cabecalhoIncompleto;
    const nota = d.revisadas === 0 ? 'nenhuma mensagem automática para revisar' : `${d.revisadas} mensagens revisadas${d.semVeredito ? `, ${d.semVeredito} sem veredito` : ''}`;
    return `✅ Nenhum erro provável ontem\n(${nota} · ${d.unidade})`;
  }
  const linhas: string[] = [incompleta ? cabecalhoIncompleto : `Revisão de ontem (${dataCurta(d.dia)}) · ${d.unidade} · ${d.revisadas} mensagens revisadas${d.semVeredito ? `, ${d.semVeredito} sem veredito` : ''}`];
  const secao = (titulo: string, casos: CasoDoResumo[]) => {
    if (casos.length === 0) return;
    linhas.push('', `${titulo} (${casos.length})`);
    casos.slice(0, MAX_LINHAS_NO_RESUMO).forEach((c, i) => linhas.push(`${i + 1}. ${c.rotulo}${c.link ? ` — ${c.link}` : ''}`));
    if (casos.length > MAX_LINHAS_NO_RESUMO) linhas.push(`… e mais ${casos.length - MAX_LINHAS_NO_RESUMO} na tela de revisão`);
  };
  secao('Mensagens suspeitas', d.suspeitas);
  secao('O paciente respondeu como se estivesse errado', d.sinais);
  return linhas.join('\n');
}

export const rotuloDoMotivo = (motivos: readonly string[]): string =>
  motivos.map((m) => ROTULO_DO_MOTIVO[m as Motivo] ?? m).join(', ');

export const rotuloDoSinal = (categorias: readonly string[]): string =>
  categorias.map((c) => ROTULO_DO_SINAL[c as CategoriaDoSinal] ?? c).join(', ');

// ── o passo completo, com as portas injetadas ────────────────────────────────────────────────────────────────

/** Uma conversa já lida do Chatwoot: as mensagens públicas classificadas e os fatos do cartão. */
export interface ConversaLida {
  id: number;
  fatos: FatosDaConversa;
  mensagens: MensagemDaConversa[];
}

export interface DepsDaRevisao {
  /**
   * as conversas da caixa com atividade desde `ativasDesde` (o começo de ontem: só elas podem ter mensagem ou resposta de ontem), com as
   * mensagens lidas para trás até `mensagensDesde` (48 h antes: a automática de anteontem a que o paciente respondeu ontem)
   */
  lerConversas(o: { ativasDesde: Date; mensagensDesde: Date }): Promise<ConversaLida[]>;
  /** a regra da régua que gerou esta mensagem do conector (`chatwoot_regua_disparo`); null = não se acha */
  regraDaMensagem(conversationId: number, em: Date): string | null;
  /** o texto cru que o modelo devolveu (pode lançar) */
  julgar(p: PedidoDoJuiz): Promise<string>;
  gravarSinais(sinais: Array<SinalDeErro & { conversationId: number; regra: string | null }>): Promise<number>;
  gravarRevisoes(dia: string, linhas: Array<{ conversationId: number; mensagemId: number; mensagemEm: Date; papel: 'sofia' | 'robo'; regra: string | null; texto: string; v: Veredito }>): Promise<void>;
  linkDaConversa(conversationId: number): string | null;
  /** só a revisão que ainda não foi feita; ids já revisados (mesmo dia ou outro) não gastam o modelo de novo */
  jaRevisadas(conversationIds: number[]): Promise<Set<string>>;
  /** depois de `lerConversas`: quantas conversas ativas ficaram sem leitura (teto de conversas, erro de leitura). Opcional; sem ela, conta 0. */
  conversasNaoLidas?(): number;
  /**
   * o que já foi revisado e gravado PARA ESTE DIA (uma tentativa anterior que ficou incompleta): entra na contagem e na lista do resumo, senão a
   * segunda tentativa «esqueceria» as suspeitas da primeira. Opcional: sem ela, o resumo só conta esta passada.
   */
  revisoesDoDia?(dia: string): Promise<Array<{ conversationId: number; regra: string | null; veredito: string; motivos: string[] }>>;
}

export interface ResultadoDoPasso {
  dia: string;
  conversasLidas: number;
  candidatas: number;
  revisadas: number;
  semVeredito: number;
  suspeitas: number;
  sinaisNovos: number;
  /** mais de 20% sem veredito: o resumo diz «INCOMPLETA» e o worker tenta de novo antes de dar o dia por feito */
  incompleta: boolean;
  /** conversas ativas que ficaram sem leitura (entra em `incompleta`) */
  naoLidas: number;
  texto: string;
}

/**
 * Lê as conversas, acha os sinais do paciente de ontem, escolhe a amostra, pergunta ao juiz uma a uma, grava e monta o resumo. Nunca envia: devolve o
 * texto e quem chamou decide (o worker manda ao João só se a chave estiver ligada). Falha do juiz numa mensagem NÃO derruba as outras.
 */
export async function passoDaRevisao(deps: DepsDaRevisao, o: { agora: Date; unidade: string }): Promise<ResultadoDoPasso> {
  const { dia, de, ate } = ontemEmBelem(o.agora);
  // só as conversas com atividade desde o começo de ontem podem ter mensagem ou resposta de ontem; as mensagens são lidas 48 h para trás
  // (a resposta de ontem pode ser a uma automática de anteontem)
  const conversas = await deps.lerConversas({ ativasDesde: de, mensagensDesde: new Date(de.getTime() - 48 * 3_600_000) });

  // Os sinais são procurados até AGORA (a resposta das 00:20 a uma automática das 23:50 de ontem entra na prioridade da amostra de hoje), mas o
  // resumo de hoje lista só os de ONTEM: o de hoje cedo aparece amanhã, uma vez só (a gravação é idempotente).
  const sinais: Array<SinalDeErro & { conversationId: number; regra: string | null }> = [];
  const comSinal = new Set<string>();
  for (const c of conversas) {
    for (const s of acharSinais(c.mensagens, { desde: de })) {
      const regra = s.automaticaPapel === 'robo' ? deps.regraDaMensagem(c.id, s.automaticaEm) : 'sofia';
      sinais.push({ ...s, conversationId: c.id, regra });
      comSinal.add(`${c.id}:${s.automaticaId}`);
    }
  }
  const sinaisNovos = sinais.length ? await deps.gravarSinais(sinais) : 0;
  const sinaisDeOntem = sinais.filter((s) => s.respostaEm.getTime() < ate.getTime());

  const candidatas: Candidata[] = [];
  for (const c of conversas) {
    for (const m of c.mensagens) {
      if ((m.papel !== 'sofia' && m.papel !== 'robo') || !m.texto.trim()) continue;
      if (m.em.getTime() < de.getTime() || m.em.getTime() >= ate.getTime()) continue;
      candidatas.push({
        conversationId: c.id,
        mensagemId: m.id,
        papel: m.papel,
        em: m.em,
        texto: m.texto,
        regra: m.papel === 'robo' ? deps.regraDaMensagem(c.id, m.em) : 'sofia',
        comSinal: comSinal.has(`${c.id}:${m.id}`),
      });
    }
  }
  const feitas = await deps.jaRevisadas([...new Set(candidatas.map((c) => c.conversationId))]);
  const pendentes = candidatas.filter((c) => !feitas.has(`${c.conversationId}:${c.mensagemId}`));
  // tentativa anterior do mesmo dia (incompleta): o que ela gravou conta no teto de 60 do dia, entra na contagem e na lista do resumo desta
  const anteriores = deps.revisoesDoDia ? await deps.revisoesDoDia(dia) : [];
  const amostra = amostrar(pendentes, dia, Math.max(0, TETO_DA_AMOSTRA - anteriores.length));

  const porConversa = new Map(conversas.map((c) => [c.id, c]));
  const suspeitas: CasoDoResumo[] = [];
  for (const r of anteriores) {
    if (r.veredito === 'suspeita') suspeitas.push({ link: deps.linkDaConversa(r.conversationId), rotulo: `${rotuloDoMotivo(r.motivos)}${r.regra && r.regra !== 'sofia' ? ` (${r.regra})` : ''}` });
  }
  const gravar: Parameters<DepsDaRevisao['gravarRevisoes']>[1] = [];
  let semVeredito = 0;
  for (const a of amostra) {
    const c = porConversa.get(a.conversationId);
    if (!c) continue;
    let v: Veredito | null = null;
    try {
      v = interpretarVeredito(await deps.julgar(montarPedidoDoJuiz(a, c.mensagens, c.fatos)));
    } catch {
      v = null;
    }
    if (!v) {
      semVeredito++;
      continue;
    }
    gravar.push({ conversationId: a.conversationId, mensagemId: a.mensagemId, mensagemEm: a.em, papel: a.papel, regra: a.regra, texto: a.texto, v });
    if (v.veredito === 'suspeita') suspeitas.push({ link: deps.linkDaConversa(a.conversationId), rotulo: `${rotuloDoMotivo(v.motivos)}${a.regra && a.regra !== 'sofia' ? ` (${a.regra})` : ''}` });
  }
  // o juiz não respondeu NENHUMA (chave vencida, cota, modelo que não existe): isso não é «nenhum erro provável». Falha o passo, o worker solta o lease e
  // tenta de novo; a mensagem «✅ Nenhum erro» nunca sai por causa de um juiz mudo.
  // (com revisões do mesmo dia já gravadas por uma tentativa anterior NÃO lança: devolve o resumo INCOMPLETA com as suspeitas que já existem)
  if (amostra.length > 0 && gravar.length === 0 && semVeredito === amostra.length && anteriores.length === 0) {
    throw new Error(`o juiz não respondeu em nenhuma das ${amostra.length} mensagens`);
  }
  if (gravar.length) await deps.gravarRevisoes(dia, gravar);

  const sinaisDoResumo: CasoDoResumo[] = sinaisDeOntem.map((s) => ({ link: deps.linkDaConversa(s.conversationId), rotulo: rotuloDoSinal(s.categorias) }));
  const revisadasNoDia = anteriores.length + gravar.length;
  const naoLidas = deps.conversasNaoLidas?.() ?? 0;
  const dados: DadosDoResumo = { dia, unidade: o.unidade, revisadas: revisadasNoDia, semVeredito, suspeitas, sinais: sinaisDoResumo, naoLidas };
  return {
    dia,
    conversasLidas: conversas.length,
    candidatas: candidatas.length,
    revisadas: revisadasNoDia,
    semVeredito,
    suspeitas: suspeitas.length,
    sinaisNovos,
    incompleta: revisaoIncompleta(revisadasNoDia, semVeredito) || naoLidas > 0,
    naoLidas,
    texto: textoDoResumo(dados),
  };
}
