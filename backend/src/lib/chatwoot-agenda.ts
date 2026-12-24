/**
 * AGENDA DA FRANQUIA → conversa do Chatwoot (pedido do João, 12/11/2026) — automação `chatwoot-agenda`, padrão DESLIGADO.
 *
 * A régua do Chatwoot (véspera, dia, preparo, falta, pós-consulta) depende de `data_consulta`, `hora_consulta` e `situacao_consulta`
 * na conversa. Em vez de alguém digitar, este worker lê a agenda da franquia (CRM Spine) da unidade e preenche.
 *
 * Como casa agendamento → conversa: a agenda só traz o NOME do paciente (sem telefone). Busca o nome na franquia
 * (`/api/clients/search`), pega o WhatsApp do cadastro com o nome IGUAL (nome repetido com telefones diferentes = não casa) e
 * procura a conversa da caixa com o mesmo telefone (DDI+DDD e 8 últimos dígitos: com e sem o 9).
 *
 * Qual agendamento vale por pessoa: o PRÓXIMO ainda de pé (hoje em diante); sem nenhum, o mais recente que já passou (para marcar
 * Atendido / Não compareceu). Grava só o que mudou.
 *  - SECO: deixa NOTA PRIVADA «🧪 [SECO] Agenda da franquia: gravaria …» (uma vez por mudança).
 *  - LIGADO: grava os atributos (mantendo os outros) e deixa nota curta do que mudou.
 * Lê de ontem até 14 dias à frente, a cada 15 min.
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { isDeepStrictEqual } from 'node:util';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, criarContextoChatwoot, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { ATRIBUTO_OUTROS_HORARIOS, ehArquivo } from './chatwoot-regua.js';
import { atributosParaGravar, etapasDoContexto, papeisDosAtributos } from './chatwoot-etapas.js';
import { mesmoTelefone } from './chatwoot-lida.js';
import { caixasDaAutomacao } from './chatwoot-unidades.js';
import { MARCA_DO_RESGATE } from './chatwoot-porta.js';
import { normalizar } from './franquia-sync.js';
import { desfechoDaAgenda } from './franquia-calendario.js';
import { searchClients, searchSchedules, somarDias, type SpineSchedule } from '../services/spine.service.js';
import { camposDoCartaoLigado, consultaDePe, ehDoFunilComercial, etapaQualifica, podeVirarQuenteComConsulta } from './chatwoot-sofia-cartao.js';

export const ID_AGENDA = 'chatwoot-agenda';
const SWEEP_MS = 15 * 60_000;
const PRIMEIRA_MS = 200_000;
const DIAS_A_FRENTE = 14;
const VALIDADE_NOME_MS = 6 * 3600_000;
const MAX_PAGINAS = 40;
/**
 * A agenda aceita a listagem da caixa que a régua leu há até 7 min (a régua roda a cada 10 min; sem esta folga a agenda lia a caixa inteira sozinha). Como ela
 * ESCREVE os atributos, antes de gravar numa conversa tirada de uma leitura reaproveitada ela confere a conversa viva (`atributosAindaOsMesmos`).
 */
export const VALIDADE_DA_LISTA_DA_AGENDA_MS = 7 * 60_000;
const CATEGORIAS = ['Avaliação', 'Sessão', 'Retorno', 'Retorno com exames', 'Retorno após tratamento'];

export interface Desejado {
  data_consulta: string;
  hora_consulta: string | null;
  situacao_consulta: string;
  categoria_consulta: string | null;
  /** os outros horários de pé da MESMA pessoa no mesmo dia, depois deste, cada um com a data («2026-11-20 14:30, 2026-11-20 17:00»); ausente/vazio = um horário só */
  outros_horarios_do_dia?: string;
}

/** Situação da franquia → a lista do Chatwoot (Agendado, Confirmado, Atendido, Não compareceu, Remarcado, Desmarcado). */
export function situacaoDoChatwoot(s: Pick<SpineSchedule, 'statusName'> & { idStatus?: number | null }): string {
  const d = desfechoDaAgenda(s.statusName, 'fechar', s.idStatus ?? null);
  if (d === 'atendido') return 'Atendido';
  if (d === 'faltou') return 'Não compareceu';
  if (d === 'desmarcado') return 'Desmarcado';
  if (d === 'remarcado') return 'Remarcado';
  return normalizar(s.statusName).includes('confirm') ? 'Confirmado' : 'Agendado';
}

export function categoriaDoChatwoot(nome: string | null | undefined): string | null {
  const n = normalizar(nome);
  if (!n) return null;
  // a mais específica primeiro ("retorno após tratamento" antes de "retorno")
  for (const c of [...CATEGORIAS].sort((a, b) => b.length - a.length)) if (n.includes(normalizar(c))) return c;
  if (n.includes('consulta') || n.includes('avalia')) return 'Avaliação';
  return null;
}

/** O agendamento que vale para a pessoa: o próximo de pé; sem ele, o mais recente que passou. */
export function agendamentoQueVale(lista: SpineSchedule[], hoje: string): SpineSchedule | null {
  const comDia = lista.filter((s) => s.dayLocal);
  const dePe = comDia
    .filter((s) => s.dayLocal! >= hoje && ['Agendado', 'Confirmado'].includes(situacaoDoChatwoot(s)))
    .sort((a, b) => `${a.dayLocal} ${a.timeLocal ?? ''}`.localeCompare(`${b.dayLocal} ${b.timeLocal ?? ''}`));
  if (dePe.length) return dePe[0]!;
  const passados = comDia.filter((s) => s.dayLocal! <= hoje).sort((a, b) => `${b.dayLocal} ${b.timeLocal ?? ''}`.localeCompare(`${a.dayLocal} ${a.timeLocal ?? ''}`));
  if (passados[0]) return passados[0];
  // só sobrou consulta DESMARCADA para o futuro (a pessoa desmarcou antes do dia): vale a mais próxima, para o cartão deixar de ser «Agendado» e a régua parar de lembrar. Só o Desmarcado:
  // o Remarcado já tem a data nova em outro registro (que vale quando de pé) e o resto não existe em data futura.
  const desmarcadasAdiante = comDia
    .filter((s) => situacaoDoChatwoot(s) === 'Desmarcado')
    .sort((a, b) => `${a.dayLocal} ${a.timeLocal ?? ''}`.localeCompare(`${b.dayLocal} ${b.timeLocal ?? ''}`));
  return desmarcadasAdiante[0] ?? null;
}

/**
 * Os outros horários, no MESMO dia do agendamento que vale, que a mesma pessoa tem de pé (Agendado/Confirmado) e são DEPOIS dele, cada um com a data («2026-11-20 14:30, 2026-11-20 17:00»). Só quando o
 * que vale é de hoje em diante e de pé: de um que já passou não se anuncia nada. Vazio = um horário só.
 */
export function outrosHorariosDoDia(vale: SpineSchedule, lista: SpineSchedule[], hoje: string): string {
  const hora = (t: string | null): string | null => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null);
  const minha = hora(vale.timeLocal);
  if (!minha || !vale.dayLocal || vale.dayLocal < hoje || !['Agendado', 'Confirmado'].includes(situacaoDoChatwoot(vale))) return '';
  const outras = new Set<string>();
  const categoria = categoriaDoChatwoot(vale.categoryName);
  for (const x of lista) {
    const h = hora(x.timeLocal);
    // só o que é do MESMO tipo: uma sessão da tarde não entra no lembrete da avaliação da manhã (e o lembrete dela não pode ser dado como feito)
    if (x === vale || !h || x.dayLocal !== vale.dayLocal || h <= minha || categoriaDoChatwoot(x.categoryName) !== categoria || !['Agendado', 'Confirmado'].includes(situacaoDoChatwoot(x))) continue;
    outras.add(h);
  }
  return [...outras].sort().map((h) => `${vale.dayLocal} ${h}`).join(', ');
}

export function desejadoDe(s: SpineSchedule): Desejado | null {
  if (!s.dayLocal) return null;
  const hora = s.timeLocal && /^\d{2}:\d{2}/.test(s.timeLocal) ? s.timeLocal.slice(0, 5) : null;
  return { data_consulta: s.dayLocal, hora_consulta: hora, situacao_consulta: situacaoDoChatwoot(s), categoria_consulta: categoriaDoChatwoot(s.categoryName) };
}

/** Etapas em que a conversa ainda não é «paciente marcado»: com consulta de pé na agenda, a etapa passa a Agendado/Confirmado (como a sincronização franquia → Kommo move para AGENDADO). */
const ETAPAS_QUE_VIRAM_AGENDADO: ReadonlySet<string> = new Set(['', 'Novo lead', 'Sofia qualifica', 'Esperando humano', 'Resgate']);
/** Etapas de quem desistiu: consulta nova de pé NÃO as mexe (decisão humana); só vai para o log. */
const ETAPAS_SEGURADAS: ReadonlySet<string> = new Set(['Perdido', 'Frio']);
/** Só estas duas (igual a `agendamentoQueVale`): Remarcado é horário que NÃO vale mais, a data nova pode estar fora da janela lida. */
/** Categorias da agenda que são consulta COMERCIAL (lead que vira paciente). Sessão e Retorno após tratamento são paciente em tratamento: não vão para a etapa comercial. */
const CATEGORIAS_COMERCIAIS: ReadonlySet<string> = new Set(['Avaliação', 'Retorno', 'Retorno com exames']);
const SITUACOES_DE_PE: ReadonlySet<string> = new Set(['Agendado', 'Confirmado']);
/** As etapas de «consulta marcada»: com a avaliação Atendida elas viram Compareceu. */
const ETAPAS_DE_CONSULTA_MARCADA: ReadonlySet<string> = new Set(['Agendado', 'Confirmado']);

/**
 * A etapa que a consulta de pé pede, ou a etapa que ficou SEGURADA (Perdido/Frio). Nunca rebaixa nem sobrescreve Compareceu, Fechou,
 * Pós-consulta, Agendado/Confirmado já gravados, nem mexe em quem está no funil de Tratamento nem em consulta de Sessão/Retorno após
 * tratamento (só promove Avaliação, Retorno e Retorno com exames). {} = nada a fazer.
 * Sem esta etapa a régua não monta véspera/dia/preparo (ela só olha Agendado, Confirmado e Fechou).
 */
export function etapaDaConsulta(atual: Record<string, unknown>, d: Desejado, hoje: string): { etapa?: string; segurada?: string; porCategoria?: string } {
  if (String(atual.funil ?? '').trim() === 'Tratamento' || String(atual.etapa_tratamento ?? '').trim() !== '') return {};
  const etapa = String(atual.etapa ?? '').trim();
  // A avaliação ATENDIDA fecha o ciclo: Agendado/Confirmado → Compareceu (decisão do João, 12/11: a agenda da franquia move a etapa direto). Só a consulta
  // da janela que a agenda lê (de ontem em diante): mexer numa mais velha acordaria decisão-4d/7d de uma consulta de dias atrás (mensagem retroativa ao paciente).
  // «Não compareceu» NÃO move: a régua de falta só olha Agendado/Confirmado/Fechou (a conversa SEGUE na etapa, decisão de 12/11). «Desmarcado» também não: não há etapa dele no molde.
  if (d.situacao_consulta === 'Atendido') {
    return d.categoria_consulta === 'Avaliação' && ETAPAS_DE_CONSULTA_MARCADA.has(etapa) && d.data_consulta >= somarDias(hoje, -1) ? { etapa: 'Compareceu' } : {};
  }
  if (!SITUACOES_DE_PE.has(d.situacao_consulta) || d.data_consulta < hoje) return {};
  if (ETAPAS_SEGURADAS.has(etapa)) return { segurada: etapa };
  if (!ETAPAS_QUE_VIRAM_AGENDADO.has(etapa)) return {};
  // Sessão / Retorno após tratamento = paciente em TRATAMENTO (o cartão nem sempre diz): a etapa comercial não é dele, e a régua comercial
  // (preparo «leve documento, exames…») não fala com ele. Só registro no log, como Perdido/Frio. Categoria desconhecida também não promove.
  if (!d.categoria_consulta || !CATEGORIAS_COMERCIAIS.has(d.categoria_consulta)) return { porCategoria: d.categoria_consulta ?? '(sem categoria)' };
  return { etapa: d.situacao_consulta === 'Confirmado' ? 'Confirmado' : 'Agendado' };
}

/** O que muda nos atributos da conversa (só chaves com valor novo). Vazio = nada a fazer. `hoje` (AAAA-MM-DD) liga a etapa da consulta de pé. */
export function mudancas(atual: Record<string, unknown>, d: Desejado, hoje?: string): Record<string, string> {
  const o: Record<string, string> = {};
  const dataAtual = String(atual.data_consulta ?? '').slice(0, 10);
  if (dataAtual !== d.data_consulta) o.data_consulta = d.data_consulta;
  if (d.hora_consulta && String(atual.hora_consulta ?? '') !== d.hora_consulta) o.hora_consulta = d.hora_consulta;
  if (String(atual.situacao_consulta ?? '') !== d.situacao_consulta) o.situacao_consulta = d.situacao_consulta;
  if (d.categoria_consulta && String(atual.categoria_consulta ?? '') !== d.categoria_consulta) o.categoria_consulta = d.categoria_consulta;
  // duas sessões no mesmo dia viram UMA mensagem com os dois horários: a agenda é a única que escreve este campo (a régua só lê)
  const outros = d.outros_horarios_do_dia ?? '';
  if (String(atual[ATRIBUTO_OUTROS_HORARIOS] ?? '') !== outros) o[ATRIBUTO_OUTROS_HORARIOS] = outros;
  const e = hoje ? etapaDaConsulta(atual, d, hoje) : {};
  if (e.etapa) o.etapa = e.etapa;
  // consulta comercial de pé na franquia e Qualificação VAZIA ou «Morno» → «Quente» (auditoria de 17/12/2026: 41 de 45 cartões com consulta de pé sem qualificação). Só vazio ou Morno:
  // o «Frio» e o «Quente» ficam como estão (o Morno de antes de marcar não pode impedir o Quente de quem marcou; dois escritores só não brigam se ninguém esfria nem desfaz). Só no funil comercial
  // aberto: Frio/Perdido (a etapa fica segurada, a conversa 3084), Compareceu/Fechou e paciente em tratamento (Sessão) não ganham «Quente».
  const etapaFinal = String(o.etapa ?? atual.etapa ?? '').trim();
  if (hoje && camposDoCartaoLigado() && podeVirarQuenteComConsulta(atual.qualificacao) && d.categoria_consulta && CATEGORIAS_COMERCIAIS.has(d.categoria_consulta)
    && ehDoFunilComercial({ ...atual, categoria_consulta: d.categoria_consulta }) && etapaQualifica(etapaFinal)
    && consultaDePe({ data_consulta: d.data_consulta, situacao_consulta: d.situacao_consulta }, hoje)) o.qualificacao = 'Quente';
  return o;
}

const NOMES: Record<string, string> = { qualificacao: 'qualificação', data_consulta: 'data', hora_consulta: 'hora', situacao_consulta: 'situação', categoria_consulta: 'categoria', etapa: 'etapa', [ATRIBUTO_OUTROS_HORARIOS]: 'outros horários do dia' };
export function descricao(m: Record<string, string>): string {
  return Object.entries(m)
    .map(([k, v]) => `${NOMES[k] ?? k} = ${k === 'data_consulta' ? v.split('-').reverse().join('/') : v === '' ? '(nenhum)' : v}`)
    .join(' · ');
}

export interface ConversaDaCaixa {
  id: number;
  telefone: string;
  /** os atributos com `etapa` em PAPEL (é com eles que se decide) */
  attrs: Record<string, unknown>;
  /** os mesmos como o Chatwoot os tem (nomes da conta): é com eles que se mescla a gravação. Ausente = os de `attrs`. */
  attrsDaConta?: Record<string, unknown>;
  atividade: number;
}

/** Junta agendamentos por pessoa e casa com as conversas pelo telefone. `whatsDoNome` devolve o(s) WhatsApp do cadastro com o nome igual. */
export function casar(
  agenda: SpineSchedule[],
  conversas: ConversaDaCaixa[],
  whatsDoNome: (nome: string) => string[] | null,
  hoje: string,
): Array<{ conversa: ConversaDaCaixa; muda: Record<string, string>; nome: string; segurada?: string; porCategoria?: string }> {
  const porNome = new Map<string, SpineSchedule[]>();
  for (const s of agenda) {
    const n = normalizar(s.clientName);
    if (!n) continue;
    porNome.set(n, [...(porNome.get(n) ?? []), s]);
  }
  const saida: Array<{ conversa: ConversaDaCaixa; muda: Record<string, string>; nome: string; segurada?: string; porCategoria?: string }> = [];
  for (const [nome, lista] of porNome) {
    const whats = whatsDoNome(nome);
    // sem cadastro, ou o mesmo nome com telefones diferentes: não dá para saber quem é
    if (!whats || whats.length !== 1) continue;
    const alvo = conversas.filter((c) => mesmoTelefone(c.telefone, whats[0]!)).sort((a, b) => b.atividade - a.atividade)[0];
    if (!alvo) continue;
    const s = agendamentoQueVale(lista, hoje);
    const d = s ? desejadoDe(s) : null;
    if (!d) continue;
    d.outros_horarios_do_dia = outrosHorariosDoDia(s!, lista, hoje);
    const muda = mudancas(alvo.attrs, d, hoje);
    const { segurada, porCategoria } = etapaDaConsulta(alvo.attrs, d, hoje);
    if (Object.keys(muda).length || segurada || porCategoria) {
      saida.push({ conversa: alvo, muda, nome: lista[0]!.clientName ?? nome, ...(segurada ? { segurada } : {}), ...(porCategoria ? { porCategoria } : {}) });
    }
  }
  return saida;
}

/** O(s) WhatsApp do cadastro cujo nome é IGUAL (normalizado). null = a busca falhou; [] = ninguém. */
export function whatsDoCadastro(clientes: Array<{ name: string | null; whatsapp: string | null }>, nome: string): string[] {
  const n = normalizar(nome);
  const fones = new Set<string>();
  for (const c of clientes) {
    if (normalizar(c.name) !== n) continue;
    const d = String(c.whatsapp ?? '').replace(/\D/g, '');
    if (d.length >= 10) fones.add(d.length <= 11 ? `55${d}` : d);
  }
  return [...fones];
}

// ── o worker ───────────────────────────────────────────────────────────────────────────────────────

const cacheNome = new Map<string, { fones: string[]; ate: number }>();
/**
 * O cache «nome (normalizado) → WhatsApp do cadastro» (6 h) é um só: o portão `chatwoot-um-cerebro` lê (e preenche) o MESMO, para achar a pessoa pelo telefone sem
 * repetir as buscas que esta automação já fez.
 */
export function fonesDoNomeEmCache(slug: string, nomeNormalizado: string): string[] | undefined {
  const c = cacheNome.get(`${slug}:${nomeNormalizado}`);
  return c && c.ate > Date.now() ? c.fones : undefined;
}
export function guardarFonesDoNome(slug: string, nomeNormalizado: string, fones: string[]): void {
  cacheNome.set(`${slug}:${nomeNormalizado}`, { fones, ate: Date.now() + VALIDADE_NOME_MS });
}
const notasFeitas = new Set<string>();
const seguradasLogadas = new Set<string>();

async function conversasDaCaixa(ctx: ContextoChatwoot, caixa: number): Promise<{ conversas: ConversaDaCaixa[]; reaproveitada: boolean }> {
  const saida: ConversaDaCaixa[] = [];
  const mapa = etapasDoContexto(ctx);
  const lida = await paginasDaCaixa(ctx, caixa, { maxPaginas: MAX_PAGINAS, validadeMs: VALIDADE_DA_LISTA_DA_AGENDA_MS, origem: 'agenda' });
  for (const lista of lida.paginas as any[][]) {
    for (const c of lista) {
      const tel = String(c?.meta?.sender?.phone_number ?? '');
      // arquivo do histórico (unificado, parado): a agenda não grava nele — a consulta vai para a conversa viva
      if (!tel || /@g\.us$/i.test(String(c?.meta?.sender?.identifier ?? '')) || ehArquivo(c)) continue;
      const crus = c?.custom_attributes ?? {};
      const papeis = papeisDosAtributos(mapa, crus);
      saida.push({ id: Number(c.id), telefone: tel, attrs: papeis, ...(papeis !== crus ? { attrsDaConta: crus } : {}), atividade: Number(c?.last_activity_at) || 0 });
    }
  }
  return { conversas: saida, reaproveitada: lida.reaproveitada };
}

/**
 * Os atributos da conversa AGORA (uma leitura só dela) ainda são os da listagem em que a decisão foi tomada? O Chatwoot troca o objeto inteiro ao gravar:
 * gravar em cima de uma listagem mais velha apagaria o que a equipe mudou depois dela. Não são: pula esta conversa neste ciclo (o próximo decide de novo).
 */
export async function atributosAindaOsMesmos(ctx: ContextoChatwoot, conversa: ConversaDaCaixa): Promise<boolean> {
  const viva = (await chamar(ctx, 'GET', `conversations/${conversa.id}`, { baixa: true, origem: 'agenda' })) as { custom_attributes?: unknown } | null;
  return isDeepStrictEqual(viva?.custom_attributes ?? {}, conversa.attrsDaConta ?? conversa.attrs);
}

const hojeEm = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** A memória das notas do seco (uma por conversa e mudança). A CAIXA entra na chave: o id da conversa é por conta do Chatwoot. */
export const chaveDaNota = (caixa: number, conversa: number, muda: unknown): string => `${caixa}|${conversa}|${JSON.stringify(muda)}`;

async function contaTemQuente(ctx: ContextoChatwoot): Promise<boolean> {
  try {
    const defs = (await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' }, baixa: true, origem: 'agenda' })) as unknown;
    const def = (Array.isArray(defs) ? defs : []).find((d: any) => d?.attribute_key === 'qualificacao') as { attribute_values?: unknown } | undefined;
    return Array.isArray(def?.attribute_values) && def.attribute_values.map((v) => String(v).trim()).includes('Quente');
  } catch {
    return false;
  }
}

export async function cicloDaAgenda(ctx: ContextoChatwoot, caixa: number, slug: string, modo: Exclude<Estado, 'desligado'>): Promise<{ agenda: number; casadas: number; gravadas: number }> {
  const unit = await prisma.unit.findUnique({ where: { slug } });
  if (!unit?.spineToken) return { agenda: 0, casadas: 0, gravadas: 0 };
  const hoje = hojeEm(unit.spineTimezone || 'America/Belem');
  const r = await searchSchedules(unit, { initialDate: somarDias(hoje, -1), endDate: somarDias(hoje, DIAS_A_FRENTE), rowsPerPage: 100 });
  if (!r.ok || !r.data) {
    logger.warn({ slug, erro: r.error }, `${ID_AGENDA}: não li a agenda da franquia`);
    return { agenda: 0, casadas: 0, gravadas: 0 };
  }
  const agenda = r.data.schedules;
  // nomes da agenda → WhatsApp do cadastro (com cache de 6 h)
  const nomes = [...new Set(agenda.map((s) => normalizar(s.clientName)).filter(Boolean))];
  const fonesDe = new Map<string, string[] | null>();
  for (const n of nomes) {
    const k = `${slug}:${n}`;
    const c = cacheNome.get(k);
    if (c && c.ate > Date.now()) {
      fonesDe.set(n, c.fones);
      continue;
    }
    const original = agenda.find((s) => normalizar(s.clientName) === n)?.clientName ?? n;
    const busca = await searchClients(unit, original, 20);
    if (!busca.ok || !busca.data) {
      fonesDe.set(n, null);
      continue;
    }
    const fones = whatsDoCadastro(busca.data.clients, original);
    cacheNome.set(k, { fones, ate: Date.now() + VALIDADE_NOME_MS });
    fonesDe.set(n, fones);
    await new Promise((ok) => setTimeout(ok, 250));
  }
  const { conversas, reaproveitada } = await conversasDaCaixa(ctx, caixa);
  const plano = casar(agenda, conversas, (n) => fonesDe.get(n) ?? null, hoje);
  let gravadas = 0;
  // a conta tem «Quente» na lista de Qualificação? (lida UMA vez por ciclo, e só se alguma conversa pede). Sem a leitura ou sem o valor, a qualificação não é gravada.
  let temQuente: boolean | null = null;
  for (const { conversa, muda, nome, segurada, porCategoria } of plano) {
    if (muda.qualificacao) {
      temQuente ??= await contaTemQuente(ctx);
      if (!temQuente) delete muda.qualificacao;
    }
    if (porCategoria) {
      const k = `${caixa}|${conversa.id}|cat:${porCategoria}|${muda.data_consulta ?? conversa.attrs.data_consulta ?? ''}`;
      if (!seguradasLogadas.has(k)) {
        if (seguradasLogadas.size >= 5000) seguradasLogadas.clear();
        seguradasLogadas.add(k);
        logger.info({ slug, conversa: conversa.id, categoria: porCategoria, nome }, `${ID_AGENDA}: consulta de pé de categoria ${porCategoria} — etapa comercial não mexida (paciente em tratamento)`);
      }
    }
    // Perdido/Frio com consulta nova de pé: a etapa fica como está (decisão humana) — só registra no log, uma vez
    if (segurada) {
      const k = `${caixa}|${conversa.id}|${segurada}|${muda.data_consulta ?? conversa.attrs.data_consulta ?? ''}`;
      if (!seguradasLogadas.has(k)) {
        if (seguradasLogadas.size >= 5000) seguradasLogadas.clear(); // teto: o log pode repetir uma vez, a memória não cresce sem fim
        seguradasLogadas.add(k);
        logger.info({ slug, conversa: conversa.id, etapa: segurada, nome }, `${ID_AGENDA}: consulta de pé em conversa ${segurada} — etapa não mexida (decisão da equipe)`);
      }
    }
    if (!Object.keys(muda).length) continue;
    const chave = chaveDaNota(caixa, conversa.id, muda); // a caixa na chave: a conversa 5 de uma conta não é a conversa 5 de outra
    try {
      if (modo === 'seco' && notasFeitas.has(chave)) continue;
      // leitura que não é minha: confere a conversa viva antes de qualquer escrita (inclusive a nota do seco, que mostra o que gravaria)
      if (reaproveitada && !(await atributosAindaOsMesmos(ctx, conversa))) {
        logger.info({ slug, conversa: conversa.id }, `${ID_AGENDA}: os atributos mudaram depois da listagem — deixo esta conversa para o próximo ciclo`);
        continue;
      }
      if (modo === 'seco') {
        await chamar(ctx, 'POST', `conversations/${conversa.id}/messages`, {
          corpo: { content: `🧪 [SECO] Agenda da franquia (${nome}): gravaria ${descricao(atributosParaGravar(etapasDoContexto(ctx), muda))}`, message_type: 'outgoing', private: true },
        });
        notasFeitas.add(chave);
      } else {
        await chamar(ctx, 'POST', `conversations/${conversa.id}/custom_attributes`, { corpo: { custom_attributes: atributosDaGravacaoDaAgenda(conversa.attrsDaConta ?? conversa.attrs, atributosParaGravar(etapasDoContexto(ctx), muda)) } });
        await chamar(ctx, 'POST', `conversations/${conversa.id}/messages`, {
          corpo: { content: `📅 Agenda da franquia: ${descricao(atributosParaGravar(etapasDoContexto(ctx), muda))}`, message_type: 'outgoing', private: true },
        });
      }
      gravadas++;
    } catch (err) {
      logger.warn({ err: String(err), slug, conversa: conversa.id }, `${ID_AGENDA}: não consegui gravar`);
    }
  }
  logger.info({ slug, caixa, modo, agenda: agenda.length, casadas: plano.length, gravadas }, `${ID_AGENDA}: ciclo`);
  return { agenda: agenda.length, casadas: plano.length, gravadas };
}

/**
 * Os atributos que o ciclo grava: os que a conversa TEM (o Chatwoot troca o objeto inteiro) mais o que a agenda muda. A varredura promove «Resgate» → «Agendado» sem
 * passar pela porta do Chatwoot, então a marca «resgate da Sofia» sai AQUI quando a etapa muda (senão a conversa volta a «Resgate» pela equipe, meses depois, e a Sofia diz
 * «foi dada como Perdido»).
 */
export function atributosDaGravacaoDaAgenda(atuais: Record<string, unknown>, muda: Record<string, unknown>): Record<string, unknown> {
  const mudouDeEtapa = typeof muda.etapa === 'string' && muda.etapa !== atuais.etapa;
  const limpaMarca = mudouDeEtapa && atuais[MARCA_DO_RESGATE] === 'sim' && !(MARCA_DO_RESGATE in muda) ? { [MARCA_DO_RESGATE]: 'nao' } : {};
  return { ...atuais, ...muda, ...limpaMarca };
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

/**
 * Um ciclo por caixa, no Chatwoot da CONTA da caixa (cada clínica tem a sua). Caixa de unidade sem conta válida é pulada, sem chamar o Chatwoot.
 * `ciclo` é injetável para o teste de identidade: com só Parauapebas, as chamadas são as de sempre — mesmas caixas, mesma ordem, o MESMO contexto.
 * As caixas: as de sempre (sem lista de automações) e as que LISTAM `chatwoot-agenda` (`caixasDaAutomacao`; 11/12/2026, o 0153 de Parauapebas: o cartão ficava sem data e
 * hora da consulta marcada na franquia).
 */
export async function varrerAgenda(ctx: ContextoChatwoot, ciclo: typeof cicloDaAgenda = cicloDaAgenda, e: NodeJS.ProcessEnv = process.env): Promise<void> {
  for (const [caixaTxt, slug] of Object.entries(caixasDaAutomacao(ID_AGENDA))) {
    const modo = estadoDaAutomacao(slug, ID_AGENDA, e.CHATWOOT_AGENDA_SLUGS);
    if (modo === 'desligado') continue;
    const c = contextoDaCaixa(ctx, Number(caixaTxt), e);
    if (!c) {
      logger.warn({ slug, caixa: caixaTxt }, `${ID_AGENDA}: a caixa ${caixaTxt} não tem conta do Chatwoot válida — pulo, sem chamar o Chatwoot`);
      continue;
    }
    try {
      await ciclo(c, Number(caixaTxt), slug, modo);
    } catch (err) {
      logger.warn({ err: String(err), slug }, `${ID_AGENDA}: ciclo falhou`);
    }
  }
}

async function varrer(ctx: ContextoChatwoot): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerAgenda(ctx);
  } finally {
    rodando = false;
  }
}

export function startChatwootAgendaWorker(): void {
  if (timer) return;
  const conta = contaChatwootDoAmbiente();
  if (!conta) return;
  const ctx = criarContextoChatwoot(conta);
  setTimeout(() => void varrer(ctx), PRIMEIRA_MS);
  timer = setInterval(() => void varrer(ctx), SWEEP_MS);
  logger.info(`${ID_AGENDA}: worker iniciado`);
}
