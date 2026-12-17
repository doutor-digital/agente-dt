/**
 * «Cadastrar e agendar» no CRM Atende (Chatwoot) — pedido do João, 11/12/2026 («as meninas podem cadastrar o lead pelo ícone e agendar também»). A tela é o cartão do ícone 📅 da caixa de
 * texto (`chatwoot-cadastrar-agendar-ui.ts`); as rotas estão em `controllers/cadastrar-agendar.controller.ts`; aqui ficam as REGRAS, sem Chatwoot nem franquia dentro: as duas entram
 * por portas, para testar sem rede.
 *
 * Ao clicar «Agendar» o servidor, nesta ordem e parando no primeiro problema:
 *  1. confere que a origem e o tipo escolhidos existem na franquia (as listas vêm da API dela, nunca fixas);
 *  2. acha o paciente na franquia pelo TELEFONE INTEIRO da conversa + nome parecido (o primeiro resultado de uma busca ambígua NUNCA vira identidade: mãe e filha dividem o WhatsApp). Dois cadastros
 *     que casam = recusa; nenhum = cadastra (com a origem escolhida);
 *  3. lê as consultas de pé dele. Quem já tem consulta só remarca (a tela manda a data da consulta que a atendente VIU; se mudou na clínica, recusa e a tela reabre): cria a NOVA primeiro e só
 *     depois desmarca a antiga (errar para «duas» é recuperável, «nenhuma» não é — mesma ordem da Sofia); se a antiga não sai, o cartão grava a nova e o resultado avisa «vaga presa»;
 *  4. horário ocupado ou que já passou = recusa em português simples, sem gravar nada no CRM;
 *  5. SÓ com a franquia de acordo grava o cartão (etapa, data, hora, tipo, situação, valor, quem agendou, pagamento, observação) e a origem no contato.
 * Clique duplo é inofensivo: se o paciente já tem consulta EXATAMENTE neste horário, nada é criado na franquia e só se refaz o cartão (que é idempotente).
 * A mensagem de confirmação volta PRONTA para a atendente revisar e enviar: o servidor nunca a envia.
 */
import { categoriaDoChatwoot } from './chatwoot-agenda.js';
import { nomeParaBusca, palavrasDoNome } from './chatwoot-secao-paciente.js';
import { dataDaConfirmacao } from './feriados.js';
import { mesmoNome } from './consulta-em-outro-cadastro.js';
import { mesmoTelefoneCompleto } from './ponte-duplicados.js';
import { SPINE_STATUS, type SpineSchedule } from '../services/spine.service.js';
import { camposDoCartaoLigado, ehDoFunilComercial, etapaQualifica, podeVirarQuenteComConsulta } from './chatwoot-sofia-cartao.js';

export const ID_CADASTRAR_AGENDAR = 'chatwoot-cadastrar-agendar';
export const CHAVE_CADASTRAR_AGENDAR = 'CHATWOOT_CADASTRAR_AGENDAR_SLUGS';
/** O atributo do CONTATO onde fica a origem da FRANQUIA (a `origem` do contato é do rastreio do anúncio, em outro vocabulário: dois escritores no mesmo campo se regravariam para sempre). */
export const ATRIBUTO_ORIGEM_DA_FRANQUIA = 'origem_franquia';
export const ETIQUETA_PAGOU = 'pagou-antecipado';
/** As 6 origens que viram pílulas quando o BI da franquia não responde (ordem fixa; só entram as que a franquia tem). */
export const ORIGENS_PADRAO = ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'GOOGLE', 'INDICAÇÃO', 'IA SOFIA'] as const;
export const QUANTAS_PILULAS = 6;

export type Pagamento = 'pagou' | 'aguardando' | 'no-dia';
export const PAGAMENTOS: readonly Pagamento[] = ['pagou', 'aguardando', 'no-dia'];

export interface Origem {
  idSource: number;
  name: string;
}
export interface Categoria {
  idCategory: number;
  name: string;
}

const sem = (s: string | null | undefined): string => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// ── valor ────────────────────────────────────────────────────────────────────────────────────────

/** «250», «250,00», «1.250,50» → número em reais; vazio → null; qualquer outra coisa (ou fora de 0–100 mil) → 'invalido'. */
export function lerValor(v: unknown): number | null | 'invalido' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= 100_000 ? Math.round(v * 100) / 100 : 'invalido';
  const t = String(v).replace(/^R\$\s*/i, '').trim();
  if (!t) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+\.\d{1,2}$/.test(t)) return 'invalido';
  // «1.250» (sem vírgula) é mil duzentos e cinquenta; «12.5» e «12.50» são decimais; com vírgula, os pontos são milhar
  const n = /,/.test(t) || /^\d{1,3}(\.\d{3})+$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100_000 ? Math.round(n * 100) / 100 : 'invalido';
}

export const fmtReais = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ','));

// ── origens ──────────────────────────────────────────────────────────────────────────────────────

/** A origem da franquia pelo nome (sem diferenciar maiúscula nem acento). */
export function acharOrigem(lista: readonly Origem[], nome: string | null | undefined): Origem | null {
  const n = sem(nome);
  return n ? (lista.find((o) => sem(o.name) === n) ?? null) : null;
}

/**
 * As 6 pílulas: as mais usadas (o BI da franquia, últimos 90 dias) que existem na lista; faltando BI ou faltando origem, completa com as de `ORIGENS_PADRAO`. Sempre nomes EXATOS da lista da franquia.
 */
export function maisUsadas(lista: readonly Origem[], usos: ReadonlyArray<{ nome: string; total: number }> | null, quantas = QUANTAS_PILULAS): string[] {
  const saida: string[] = [];
  const poe = (nome: string): void => {
    const o = acharOrigem(lista, nome);
    if (o && !saida.includes(o.name) && saida.length < quantas) saida.push(o.name);
  };
  for (const u of [...(usos ?? [])].filter((x) => x.total > 0).sort((a, b) => b.total - a.total)) poe(u.nome);
  for (const nome of ORIGENS_PADRAO) poe(nome);
  return saida;
}

/**
 * A origem que já vem marcada, ou null. Só prova, nunca palpite: a que este cartão gravou da última vez (`origem_franquia`), a origem do contato («Meta Ads», «Instagram», ou o próprio nome de uma origem da franquia) ou, sem ela, a nota
 * «📣 Veio do anúncio» que o CRM grava (Meta → FACEBOOK; a nota que cita Instagram → INSTAGRAM). A origem sugerida tem de existir na lista da franquia.
 */
export function origemSugerida(p: { origemDoContato: unknown; origemDaFranquia?: unknown; notasDaConversa: readonly string[]; lista: readonly Origem[] }): { nome: string; porQue: 'anterior' | 'contato' | 'anuncio' } | null {
  // a que a atendente escolheu da última vez (gravada por este cartão) vale mais que qualquer palpite do rastreio
  const anterior = acharOrigem(p.lista, txt(p.origemDaFranquia));
  if (anterior) return { nome: anterior.name, porQue: 'anterior' };
  const o = txt(p.origemDoContato);
  const noContato = ((): string | null => {
    if (!o) return null;
    if (/instagram/i.test(o)) return 'INSTAGRAM';
    if (/meta|facebook|an[uú]ncio/i.test(o)) return 'FACEBOOK';
    return acharOrigem(p.lista, o)?.name ?? null;
  })();
  const a = noContato ? acharOrigem(p.lista, noContato) : null;
  if (a) return { nome: a.name, porQue: 'contato' };
  const nota = p.notasDaConversa.find((n) => /Veio do an[uú]ncio/i.test(n));
  if (!nota) return null;
  const da = acharOrigem(p.lista, /instagram/i.test(nota) ? 'INSTAGRAM' : 'FACEBOOK');
  return da ? { nome: da.name, porQue: 'anuncio' } : null;
}

// ── consultas de pé do paciente ──────────────────────────────────────────────────────────────────

const DE_PE: readonly number[] = [SPINE_STATUS.AGENDADO, SPINE_STATUS.CONFIRMADO, SPINE_STATUS.REMARCADO];

export interface ConsultaDePe {
  idSchedule: number;
  dia: string;
  hora: string;
  /** `AAAA-MM-DDTHH:mm`, a chave que a tela devolve em `remarcarDe` */
  quando: string;
  tipo: string | null;
  idStatus: number;
}

/** As consultas que AINDA VÃO acontecer (agendada, confirmada ou remarcada, de agora em diante, hora local da clínica), da mais próxima para a mais distante. */
export function consultasDePe(schedules: readonly SpineSchedule[], agoraLocal: string): ConsultaDePe[] {
  const agora = agoraLocal.slice(0, 16);
  return schedules
    .filter((s) => s.idSchedule && s.idStatus !== null && DE_PE.includes(s.idStatus) && s.dayLocal && s.timeLocal && /^\d{2}:\d{2}/.test(s.timeLocal))
    .map((s) => ({ idSchedule: s.idSchedule as number, dia: s.dayLocal as string, hora: (s.timeLocal as string).slice(0, 5), quando: `${s.dayLocal}T${(s.timeLocal as string).slice(0, 5)}`, tipo: s.categoryName, idStatus: s.idStatus as number }))
    .filter((c) => c.quando > agora)
    .sort((a, b) => a.quando.localeCompare(b.quando));
}

/** Sessão de tratamento (o paciente pode ter várias): não entra na regra «uma consulta por paciente». */
export const ehSessao = (tipo: string | null | undefined): boolean => sem(tipo).startsWith('sessao');

// ── o cartão do CRM ──────────────────────────────────────────────────────────────────────────────

/** Etapas em que a conversa ainda não é «paciente marcado» (como `etapaDaConsulta` da agenda) + as de quem desistiu (a atendente marcou: o paciente voltou) + as de consulta marcada (remarcar zera a confirmação). */
const ETAPAS_QUE_VIRAM_AGENDADO: ReadonlySet<string> = new Set(['', 'Novo lead', 'Sofia qualifica', 'Esperando humano', 'Resgate', 'Perdido', 'Frio', 'Agendado', 'Confirmado']);
/** Tipos que são consulta COMERCIAL (lead que vira paciente); sessão e retorno pós-tratamento são paciente em tratamento. */
const CATEGORIAS_COMERCIAIS: ReadonlySet<string> = new Set(['Avaliação', 'Retorno', 'Retorno com exames']);

/**
 * A etapa a gravar («Agendado», em PAPEL; o controlador troca pelo nome da conta), ou null = não mexe na etapa. NUNCA mexe em quem está no funil do Tratamento (a etapa de Alta/Tratamento
 * cancelado dispara mensagem ao paciente meses depois), em quem já passou de Agendado (Compareceu, Fechou, Pós-consulta…) nem em tipo que não é consulta comercial (sessão). O campo vai; a etapa não.
 */
export function etapaDoAgendamento(atual: { etapa?: unknown; etapa_tratamento?: unknown; funil?: unknown }, tipoDoCartao: string | null): { etapa: 'Agendado' | null; porque?: string } {
  if (txt(atual.funil).toLowerCase() === 'tratamento' || txt(atual.etapa_tratamento)) return { etapa: null, porque: 'paciente no funil do Tratamento' };
  if (!tipoDoCartao || !CATEGORIAS_COMERCIAIS.has(tipoDoCartao)) return { etapa: null, porque: 'o tipo não é consulta comercial' };
  const e = txt(atual.etapa);
  if (!ETAPAS_QUE_VIRAM_AGENDADO.has(e)) return { etapa: null, porque: `a conversa já está em «${e}»` };
  return { etapa: 'Agendado' };
}

export interface EntradaDoCartao {
  dia: string;
  hora: string;
  /** o tipo como o franquia o chama («Reavaliação») */
  tipo: string;
  valor: number | null;
  quemAgendou: string | null;
  pagamento: Pagamento | null;
  observacao: string | null;
  /** o resultado de `etapaDoAgendamento` */
  etapa: 'Agendado' | null;
  /** «Confirmado» só no clique repetido de uma consulta que o paciente já confirmou (o cartão não volta para «Agendado») */
  situacao?: 'Agendado' | 'Confirmado';
  /**
   * A Qualificação que o cartão tem AGORA ('' = vazia): vazia ou «Morno», quem marca grava «Quente»; «Frio» e «Quente» ficam. AUSENTE (`undefined`) = não grava: quem chama só a passa
   * quando a conta tem «Quente» na lista e o cartão é do funil comercial.
   */
  qualificacaoAtual?: string;
  /** a etapa que o cartão tem AGORA (papel): vale a que esta gravação põe (`etapa`), senão esta. Frio/Perdido que NÃO viram Agendado, Compareceu, Fechou… não ganham «Quente» (igual à agenda). */
  etapaAtual?: string;
}

/**
 * O que muda nos atributos da conversa. O tipo vai como a agenda automática (`chatwoot-agenda`) o escreveria (`categoriaDoChatwoot`: «Reavaliação» → «Avaliação»): as duas leem a MESMA franquia
 * e têm de escrever o MESMO valor, senão uma refaria a gravação da outra para sempre. Campo sem valor (valor, quem, pagamento, observação) NÃO é gravado: nunca apaga o que a equipe já pôs.
 */
export function atributosDoCartao(e: EntradaDoCartao): Record<string, unknown> {
  const o: Record<string, unknown> = {
    data_consulta: e.dia,
    hora_consulta: e.hora,
    categoria_consulta: categoriaDoChatwoot(e.tipo) ?? e.tipo,
    situacao_consulta: e.situacao ?? 'Agendado',
  };
  if (e.etapa) o.etapa = e.etapa;
  // quem marca consulta é «Quente» (chatwoot-sofia-cartao.ts): vazia ou Morno sobe, Frio/Quente ficam; a agenda automática faz a mesma conta
  if (e.qualificacaoAtual !== undefined && podeVirarQuenteComConsulta(e.qualificacaoAtual) && camposDoCartaoLigado() && etapaQualifica(String(e.etapa ?? e.etapaAtual ?? '').trim()) && ehDoFunilComercial({ categoria_consulta: categoriaDoChatwoot(e.tipo) ?? e.tipo })) o.qualificacao = 'Quente';
  if (e.valor !== null) o.valor_consulta = e.valor;
  if (e.quemAgendou) o.quem_agendou = e.quemAgendou;
  if (e.pagamento) o.pagamento_antecipado = e.pagamento !== 'no-dia';
  if (e.observacao) o.observacao_gac = e.observacao;
  return o;
}

// ── a mensagem de confirmação (volta pronta, nunca é enviada daqui) ──────────────────────────────

/** «ernaldo paciente» → «Ernaldo» */
export function primeiroNome(nome: string): string {
  const p = nome.trim().split(/\s+/)[0] ?? '';
  return p ? p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1).toLocaleLowerCase('pt-BR') : '';
}

/**
 * O formato que a equipe já usa. Linha sem dado confirmado SAI (endereço, link, quem atende, valor): nunca se inventa o local nem o profissional. Endereço e link vêm da configuração da unidade.
 */
export function mensagemDeConfirmacao(p: { nome: string; dia: string; hora: string; endereco?: string | null; mapa?: string | null; atende?: string | null; valor?: number | null; pagamento?: Pagamento | null }): string {
  const l: string[] = [`✅ Agendamento confirmado, ${primeiroNome(p.nome)}!`, ''];
  l.push(`⭐ Data: ${dataDaConfirmacao(p.dia) || p.dia}`);
  l.push(`⏰ Horário: ${p.hora}`);
  const end = txt(p.endereco);
  if (end) l.push(`📍 Local: ${end}`);
  const mapa = txt(p.mapa);
  if (mapa && /^https:\/\/\S+$/.test(mapa)) l.push(mapa);
  const atende = txt(p.atende);
  if (atende) l.push(`👨‍⚕️ Atendimento com ${atende}`);
  l.push('⏳ Chegue 15 minutos antes.');
  if (typeof p.valor === 'number' && p.valor > 0) {
    const forma = p.pagamento === 'no-dia' ? ' (pago no dia, na clínica)' : p.pagamento === 'pagou' ? ' (já pago)' : p.pagamento === 'aguardando' ? ' (pagamento antecipado pelo Pix)' : '';
    l.push(`💰 Valor: R$ ${fmtReais(p.valor)}${forma}`);
  }
  return l.join('\n');
}

// ── o pedido e a conversa com as portas ──────────────────────────────────────────────────────────

export interface Entrada {
  /** o nome como a atendente digitou (nome e sobrenome) */
  nome: string;
  /** o telefone DA CONVERSA (lido do Chatwoot, nunca do pedido) */
  telefone: string;
  origem: string;
  tipo: string;
  dia: string;
  hora: string;
  valor: number | null;
  quemAgendou: string | null;
  pagamento: Pagamento | null;
  observacao: string | null;
  /** `AAAA-MM-DDTHH:mm` da consulta que a atendente VIU e quer trocar */
  remarcarDe: string | null;
  /** os atributos da conversa AGORA (a etapa já em papel) */
  atributos: Record<string, unknown>;
}

export interface PortaDaFranquiaParaAgendar {
  origens(): Promise<Origem[]>;
  categorias(): Promise<Categoria[]>;
  /** os horários livres do dia (os mesmos que a Sofia oferece, antes da sondagem) */
  horariosLivres(dia: string): Promise<{ ok: true; horarios: string[] } | { ok: false; erro: string }>;
  /** busca por nome; null = a franquia não respondeu */
  pacientesPorNome(nome: string): Promise<Array<{ idClient: number; nome: string | null; whatsapp: string | null }> | null>;
  criarPaciente(i: { nome: string; telefone: string; idSource: number }): Promise<{ ok: true; idClient: number } | { ok: false; erro: string }>;
  /** as consultas do paciente (todas); null = a franquia não respondeu */
  consultasDe(idClient: number): Promise<SpineSchedule[] | null>;
  marcar(i: { idClient: number; dia: string; hora: string; idCategory: number }): Promise<{ ok: true; idSchedule: number | null } | { ok: false; erro: string; certa: boolean }>;
  desmarcar(i: { idSchedule: number; dia: string }): Promise<{ ok: true } | { ok: false; erro: string }>;
  /** «fisioterapeuta Fulana» da consulta recém-marcada, ou null */
  quemAtende(i: { dia: string; idSchedule: number | null }): Promise<string | null>;
  /** agora na clínica, `AAAA-MM-DDTHH:mm:ss` */
  agoraLocal(): string;
  /** endereço, link do mapa e tratamento de quem atende (a configuração da unidade) */
  unidade(): { endereco: string | null; mapa: string | null; atende: string | null };
}

export interface PortaDoCartao {
  /** mescla na conversa (o Chatwoot troca o objeto inteiro: relê e grava o conjunto) */
  gravarAtributos(mudar: Record<string, unknown>): Promise<void>;
  /** nome e origem da franquia no contato */
  gravarContato(c: { nome: string | null; origemDaFranquia: string }): Promise<void>;
  /** soma a etiqueta, preservando as outras */
  somarEtiqueta(etiqueta: string): Promise<void>;
  nota(texto: string): Promise<void>;
}

export interface Dependencias {
  franquia: PortaDaFranquiaParaAgendar;
  cartao: PortaDoCartao;
  /** aviso ao João quando a vaga antiga fica presa (opcional) */
  avisarVagaPresa?: (p: { antigaPorExtenso: string; novaPorExtenso: string; idSchedule: number; erro: string | null }) => Promise<void> | void;
  /** a etapa em nome da conta (papel → nome); devolve null se a conta não tem a etapa */
  etapaDaConta?: (papel: 'Agendado') => string | null;
  /** a conta tem «Quente» na lista de Qualificação? Ausente ou falhando = não grava a qualificação */
  contaTemQuente?: () => Promise<boolean>;
  registrar?: (evento: string, extra?: Record<string, unknown>) => void;
}

export type Codigo =
  | 'dados-invalidos'
  | 'origem-invalida'
  | 'tipo-invalido'
  | 'franquia-fora'
  | 'varios-cadastros'
  | 'cadastro-parecido'
  | 'nao-remarcavel'
  | 'ja-tem-consulta'
  | 'consulta-mudou'
  | 'horario-passou'
  | 'horario-ocupado'
  | 'franquia-recusou'
  | 'cadastro-falhou'
  | 'cartao-falhou';

export type Resultado =
  | {
      ok: true;
      remarcou: boolean;
      /** o paciente já tinha consulta neste mesmo horário (clique repetido): nada foi criado na franquia */
      jaEstava: boolean;
      cadastrouPaciente: boolean;
      confirmacao: string;
      consulta: { dia: string; hora: string; tipo: string };
      avisos: string[];
    }
  | { ok: false; codigo: Codigo; erro: string; /** a franquia FEZ e só o cartão falhou: clicar de novo termina */ franquiaFez?: boolean; /** a consulta de pé que a tela deve oferecer remarcar */ existente?: ConsultaDePe | null; /** o nome do cadastro PARECIDO que a franquia tem neste telefone (só em `cadastro-parecido`) */ nomeNaFranquia?: string };

const falha = (codigo: Codigo, erro: string, extra: { franquiaFez?: boolean; existente?: ConsultaDePe | null; nomeNaFranquia?: string } = {}): Resultado => ({ ok: false, codigo, erro, ...extra });

const PORQUE_DA_FRANQUIA = 'Não consegui falar com a agenda da clínica agora. Nada foi gravado. Tente de novo daqui a pouco.';

/** A recusa da franquia em português simples (sem código nem URL). */
export function recusaEmPortugues(erro: string): string {
  const e = sem(erro);
  if (/kommo|unidade de atendimento|widget do cartao/.test(e)) return 'Esta unidade ainda não está liberada para marcar pelo CRM. Chame o suporte.';
  if (/409|ocupad|indispon|conflit|ja existe|j[aá] agendad/.test(e)) return 'A clínica não aceitou este horário (já está ocupado). Escolha outro horário.';
  if (/passad|anterior|pass[ae]/.test(e)) return 'A clínica não aceita marcar em horário que já passou. Escolha outro horário.';
  if (/403|permiss/.test(e)) return 'O sistema da clínica não deixou marcar (sem permissão). Chame o suporte.';
  if (/401|token/.test(e)) return 'O sistema da clínica recusou o acesso. Chame o suporte.';
  return 'A clínica não aceitou esta marcação. Confira o dia e o horário e tente de novo; se continuar, chame o suporte.';
}

export function horarioValido(h: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
}
export function diaValido(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/** O teto da busca por nome (a franquia aceita até 100 por página): lista cheia = pode haver mais gente que o nome casa, e «não achei» deixaria de ser verdade. */
export const TETO_DA_BUSCA_POR_NOME = 100;

/**
 * Nome PARECIDO (não igual): o primeiro nome igual e ao menos duas palavras em comum (ou o cadastro da franquia ter uma palavra só). Isto NUNCA prova que é a mesma pessoa («Maria Clara Silva» ×
 * «Maria Silva» passam aqui e podem ser filha e mãe no mesmo WhatsApp): serve só para AVISAR de um possível duplicado. Quem é o paciente é decidido por `mesmoNome` (nome igual).
 */
export function mesmaPessoaPeloNome(digitado: string | null | undefined, cadastrado: string | null | undefined): boolean {
  const a = palavrasDoNome(digitado);
  const b = palavrasDoNome(cadastrado);
  if (a.length === 0 || b.length === 0 || a[0] !== b[0]) return false;
  if (a.length === 1 || b.length === 1) return true;
  return a.filter((t) => b.includes(t)).length >= 2;
}

/**
 * O paciente desta conversa na franquia = telefone INTEIRO igual E nome IDÊNTICO (a regra da casa de `consulta-em-outro-cadastro`: `mesmoNome`, a normalização da franquia). A busca é por nome,
 * então só entra quem a franquia devolveu. O primeiro resultado de uma busca ambígua nunca vira identidade: dois idênticos = `varios`; lista cheia = `demais`. Telefone igual com nome só PARECIDO
 * = `parecido` (possível duplicado, talvez mãe e filha): ninguém usa esse cadastro, a recepção resolve na franquia. Nenhum = `nenhum` (o cadastro nasce depois, com o nome digitado).
 */
export async function acharPacienteDaConversa(
  f: Pick<PortaDaFranquiaParaAgendar, 'pacientesPorNome'>,
  nome: string,
  telefone: string,
): Promise<{ tipo: 'achou'; idClient: number } | { tipo: 'nenhum' } | { tipo: 'varios' } | { tipo: 'demais' } | { tipo: 'parecido'; nomeNaFranquia: string } | { tipo: 'fora' }> {
  try {
    const achados = await f.pacientesPorNome(nomeParaBusca(nome));
    if (achados === null) return { tipo: 'fora' };
    const comTelefone = achados.filter((c) => c.idClient && mesmoTelefoneCompleto(telefone, c.whatsapp));
    const iguais = comTelefone.filter((c) => mesmoNome(nome, c.nome));
    if (iguais.length > 1) return { tipo: 'varios' };
    if (iguais[0]) return { tipo: 'achou', idClient: iguais[0].idClient };
    const parecidos = comTelefone.filter((c) => mesmaPessoaPeloNome(nome, c.nome));
    if (parecidos.length > 0) return { tipo: 'parecido', nomeNaFranquia: [...new Set(parecidos.map((c) => String(c.nome ?? '').trim()).filter(Boolean))].slice(0, 2).join(' / ') };
    return achados.length >= TETO_DA_BUSCA_POR_NOME ? { tipo: 'demais' } : { tipo: 'nenhum' };
  } catch {
    return { tipo: 'fora' };
  }
}

/** O aviso do possível duplicado, com o nome que a franquia tem (a atendente vê os dois lado a lado). */
export function avisoDeCadastroParecido(digitado: string, nomeNaFranquia: string): string {
  return `A clínica já tem um cadastro neste telefone com nome parecido: «${nomeNaFranquia}» (você escreveu «${digitado.trim()}»). Pode ser a mesma pessoa ou outra (mãe e filha dividem o WhatsApp). Nada foi gravado: peça à recepção para conferir e resolver na franquia.`;
}

/** Só a AVALIAÇÃO (e a reavaliação) se remarca daqui: retorno, tratamento e consulta sem tipo ficam com a agenda da clínica. */
export const ehAvaliacao = (tipo: string | null | undefined): boolean => categoriaDoChatwoot(tipo) === 'Avaliação';

export async function agendarNoCartao(d: Dependencias, e: Entrada): Promise<Resultado> {
  const reg = d.registrar ?? (() => undefined);
  const f = d.franquia;
  if (!diaValido(e.dia) || !horarioValido(e.hora)) return falha('dados-invalidos', 'Escolha o dia e o horário.');
  if (e.telefone.replace(/\D/g, '').length < 10) return falha('dados-invalidos', 'Esta conversa não tem um telefone completo (DDD e número): não dá para cadastrar nem agendar por ela.');
  const partes = e.nome.trim().split(/\s+/).filter((x) => x.length >= 2);
  if (partes.length < 2) return falha('dados-invalidos', 'Escreva o nome e o sobrenome do paciente.');

  // 1. as listas da franquia
  let origem: Origem | null;
  let tipo: Categoria | null;
  try {
    const [origens, categorias] = await Promise.all([f.origens(), f.categorias()]);
    origem = acharOrigem(origens, e.origem);
    tipo = categorias.find((c) => sem(c.name) === sem(e.tipo)) ?? null;
  } catch {
    return falha('franquia-fora', PORQUE_DA_FRANQUIA);
  }
  if (!origem) return falha('origem-invalida', 'Escolha uma origem da lista.');
  if (!tipo) return falha('tipo-invalido', 'Escolha o tipo da consulta.');

  // 2. o paciente: telefone INTEIRO + nome parecido; dois que casam = recusa
  const achado = await acharPacienteDaConversa(f, e.nome, e.telefone);
  if (achado.tipo === 'fora') return falha('franquia-fora', PORQUE_DA_FRANQUIA);
  if (achado.tipo === 'varios') return falha('varios-cadastros', 'Este telefone está em mais de um cadastro parecido na clínica. Peça à recepção para conferir qual é o paciente.');
  if (achado.tipo === 'parecido') return falha('cadastro-parecido', avisoDeCadastroParecido(e.nome, achado.nomeNaFranquia), { nomeNaFranquia: achado.nomeNaFranquia });
  if (achado.tipo === 'demais') return falha('varios-cadastros', 'Há cadastros demais com este nome na clínica para conferir daqui. Peça à recepção para conferir o paciente.');
  let idClient: number | null = achado.tipo === 'achou' ? achado.idClient : null;

  // 3. as consultas de pé dele
  const agoraLocal = f.agoraLocal();
  let dePe: ConsultaDePe[] = [];
  if (idClient !== null) {
    let todas: SpineSchedule[] | null;
    try {
      todas = await f.consultasDe(idClient);
    } catch {
      todas = null;
    }
    if (todas === null) return falha('franquia-fora', PORQUE_DA_FRANQUIA);
    dePe = consultasDePe(todas, agoraLocal);
  }
  const quando = `${e.dia}T${e.hora}`;
  // clique repetido: o paciente já tem consulta neste horário E do mesmo tipo (outro tipo no mesmo horário não é «a mesma consulta»)
  const jaNoHorario = dePe.find((c) => c.quando === quando && (!c.tipo || sem(c.tipo) === sem(tipo.name))) ?? null;
  const comerciais = dePe.filter((c) => !ehSessao(c.tipo));

  // a consulta antiga a desmarcar: só a que a atendente VIU (`remarcarDe`) e só se é AVALIAÇÃO (sessão, retorno e consulta sem tipo nunca são desmarcados daqui, nem por um pedido montado à mão). No
  // clique repetido, se a antiga ainda está de pé (a primeira tentativa não conseguiu desmarcar), tenta de novo; se já saiu, tudo certo.
  const remarcaveis = comerciais.filter((c) => ehAvaliacao(c.tipo));
  let aRemarcar: ConsultaDePe | null = null;
  if (e.remarcarDe) {
    const alvo = comerciais.filter((c) => c.quando === e.remarcarDe && c.idSchedule !== jaNoHorario?.idSchedule);
    if (alvo.length === 1 && ehAvaliacao(alvo[0]!.tipo)) aRemarcar = alvo[0]!;
    else if (alvo.length === 1 && !jaNoHorario) return falha('nao-remarcavel', 'A consulta marcada deste paciente não é uma avaliação: ela não se remarca por aqui. Use a agenda da clínica.');
    else if (!jaNoHorario) return falha('consulta-mudou', 'A consulta que você ia remarcar mudou na clínica. Confira o aviso no cartão e tente de novo.', { existente: remarcaveis[0] ?? null });
  }
  if (!jaNoHorario) {
    if (!aRemarcar && !ehSessao(tipo.name) && comerciais.length > 0) {
      // «um paciente tem no máximo uma consulta»: marcar outra sem remarcar criaria duas
      return remarcaveis[0]
        ? falha('ja-tem-consulta', 'Este paciente já tem consulta marcada. Veja o aviso no cartão: para trocar o horário, use «Remarcar».', { existente: remarcaveis[0] })
        : falha('nao-remarcavel', 'Este paciente já tem uma consulta marcada que não é avaliação: ela não se remarca por aqui. Use a agenda da clínica.');
    }

    // 4. o horário: ainda vale e ainda está livre
    if (quando <= agoraLocal.slice(0, 16)) return falha('horario-passou', 'Esse horário já passou. Escolha outro.');
    const grade = await f.horariosLivres(e.dia).catch(() => ({ ok: false as const, erro: 'falhou' }));
    if (!grade.ok) return falha('franquia-fora', PORQUE_DA_FRANQUIA);
    if (!grade.horarios.includes(e.hora)) return falha('horario-ocupado', 'Esse horário não está mais livre na agenda da clínica. Escolha outro.');
  }

  // 5. cadastrar (só quem ainda não existe)
  let cadastrou = false;
  let idSchedule: number | null = jaNoHorario?.idSchedule ?? null;
  if (!jaNoHorario) {
    if (idClient === null) {
      const c = await f.criarPaciente({ nome: e.nome.trim(), telefone: e.telefone, idSource: origem.idSource }).catch((er: unknown) => ({ ok: false as const, erro: String(er) }));
      if (!c.ok) {
        reg('cadastro-falhou', { erro: c.erro });
        return falha('cadastro-falhou', 'Não consegui cadastrar o paciente na clínica. Confira o telefone e tente de novo; se continuar, chame o suporte.');
      }
      idClient = c.idClient;
      cadastrou = true;
    }
    // 6. marcar a NOVA primeiro
    const m = await f.marcar({ idClient, dia: e.dia, hora: e.hora, idCategory: tipo.idCategory }).catch((er: unknown) => ({ ok: false as const, erro: String(er), certa: false }));
    if (!m.ok) {
      reg('franquia-recusou', { certa: m.certa });
      // recusa incerta (queda no meio): pode ter marcado. Diz isso em vez de «não marcou»
      return falha(m.certa ? 'franquia-recusou' : 'franquia-fora', m.certa ? recusaEmPortugues(m.erro) : 'Não consegui confirmar com a clínica se a consulta foi marcada. Confira na agenda antes de tentar de novo.');
    }
    idSchedule = m.idSchedule;
  }
  // 7. desmarcar a antiga
  const avisos: string[] = [];
  if (aRemarcar) {
    const c = await f.desmarcar({ idSchedule: aRemarcar.idSchedule, dia: aRemarcar.dia }).catch((er: unknown) => ({ ok: false as const, erro: String(er) }));
    if (!c.ok) {
      const antiga = `${aRemarcar.dia.split('-').reverse().join('/')} às ${aRemarcar.hora}`;
      const nova = `${e.dia.split('-').reverse().join('/')} às ${e.hora}`;
      avisos.push(`A consulta nova está marcada, mas não consegui desmarcar a antiga (${antiga}). Peça à recepção para desmarcar na agenda da clínica.`);
      reg('vaga-presa', { idSchedule: aRemarcar.idSchedule });
      await Promise.resolve(d.avisarVagaPresa?.({ antigaPorExtenso: antiga, novaPorExtenso: nova, idSchedule: aRemarcar.idSchedule, erro: c.erro })).catch(() => undefined);
    }
  }

  // 8. o cartão do CRM — só com a franquia de acordo
  const u = f.unidade();
  const atende = u.atende ?? (await f.quemAtende({ dia: e.dia, idSchedule }).catch(() => null));
  // clique repetido numa consulta que o paciente já confirmou: o cartão continua «Confirmado» (etapa e situação), não volta para «Agendado»
  const situacao = jaNoHorario?.idStatus === SPINE_STATUS.CONFIRMADO ? 'Confirmado' : 'Agendado';
  const etapaPapel: { etapa: 'Agendado' | null; porque?: string } = situacao === 'Confirmado' ? { etapa: null } : etapaDoAgendamento(e.atributos, categoriaDoChatwoot(tipo.name) ?? tipo.name);
  const etapaDaConta = etapaPapel.etapa ? (d.etapaDaConta ? d.etapaDaConta('Agendado') : 'Agendado') : null;
  if (etapaPapel.etapa && !etapaDaConta) avisos.push('Esta conta não tem a etapa «Agendado»: a etapa do cartão não foi mexida.');
  if (!etapaPapel.etapa && etapaPapel.porque) avisos.push(`A etapa do cartão não foi mexida (${etapaPapel.porque}).`);
  const atributos = atributosDoCartao({ dia: e.dia, hora: e.hora, tipo: tipo.name, valor: e.valor, quemAgendou: e.quemAgendou, pagamento: e.pagamento, observacao: e.observacao, etapa: etapaDaConta ? 'Agendado' : null, situacao, ...(ehDoFunilComercial(e.atributos) && (await d.contaTemQuente?.().catch(() => false)) ? { qualificacaoAtual: String(e.atributos.qualificacao ?? ''), etapaAtual: String(e.atributos.etapa ?? '') } : {}) });
  if (etapaDaConta) atributos.etapa = etapaDaConta;
  // «pagou»: a etiqueta vai ANTES dos campos. A régua cobra o Pix de quem está Agendado com pagamento antecipado e sem a etiqueta: com os campos primeiro, ela poderia cobrar quem já pagou
  const falhouNoCartao = (er: unknown): Resultado => {
    reg('cartao-falhou', { erro: String(er) });
    return falha('cartao-falhou', 'A consulta foi marcada na clínica, mas não consegui atualizar o cartão. Clique em «Agendar» de novo para terminar (não marca duas vezes).', { franquiaFez: true });
  };
  if (e.pagamento === 'pagou') {
    try {
      await d.cartao.somarEtiqueta(ETIQUETA_PAGOU);
    } catch (er) {
      return falhouNoCartao(er);
    }
  }
  try {
    await d.cartao.gravarAtributos(atributos);
  } catch (er) {
    return falhouNoCartao(er);
  }
  // o resto é complemento: se falhar, o cartão e a franquia já estão certos e a tela avisa
  await d.cartao.gravarContato({ nome: e.nome.trim(), origemDaFranquia: origem.name }).catch(() => avisos.push('Não consegui salvar o nome e a origem no contato.'));
  const resumo = `📅 ${e.quemAgendou || 'A equipe'} ${aRemarcar ? 'remarcou' : 'agendou'} pelo cartão: ${tipo.name} em ${e.dia.split('-').reverse().join('/')} às ${e.hora}${e.valor !== null ? `, R$ ${fmtReais(e.valor)}` : ''}. A clínica confirmou na agenda.`;
  await d.cartao.nota(resumo).catch(() => undefined);

  return {
    ok: true,
    remarcou: !!aRemarcar,
    jaEstava: !!jaNoHorario,
    cadastrouPaciente: cadastrou,
    confirmacao: mensagemDeConfirmacao({ nome: e.nome, dia: e.dia, hora: e.hora, endereco: u.endereco, mapa: u.mapa, atende, valor: e.valor, pagamento: e.pagamento }),
    consulta: { dia: e.dia, hora: e.hora, tipo: tipo.name },
    avisos,
  };
}
