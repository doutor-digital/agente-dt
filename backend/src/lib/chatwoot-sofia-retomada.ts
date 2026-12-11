/**
 * «Sofia retoma» (09/12/2026): a Sofia do CRM volta a falar com o paciente que ficou sem resposta porque ela estava calada por um motivo que JÁ NÃO VALE.
 *
 * Por que existe: a Sofia só reage a mensagem NOVA. Se a rodada calou (cartão ativo no Kommo, Kommo fora do ar, falha, resposta sem texto, teto do dia) e depois o motivo
 * caiu (a caixa deixou de ser atendida pelo Kommo, o Kommo voltou, o dia virou), o paciente fica esperando para sempre: ninguém é avisado e a mensagem dele não dispara nada.
 * Caso medido: conversa 2803 da conta 1 (Parauapebas, caixa 10), lead de anúncio com 4 mensagens à noite, as 4 caladas por `cartao-no-kommo`; a trava caiu horas depois
 * (`CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS`) e o lead ficou 11 h sem resposta. À mão, reentregar o evento da última mensagem ao receptor fez a rodada normal responder em 1 min.
 * Aqui isso é automático, e seguro. A rodada só roda quando o motivo JÁ NÃO VALE (conferido antes, ver abaixo) — não adianta tentar enquanto o cartão ainda segura, e a tentativa não pode ser gasta à toa.
 *
 * O QUE FAZ: a cada varredura (5 min) lê o Registro (`sofia_evento`, 24 h) das unidades em que a chave está ligada ou em seco e acha as conversas cuja ÚLTIMA decisão é um
 * silêncio retomável (abaixo). Para cada uma lê o Chatwoot e só segue se TUDO isto vale: a caixa é uma em que a Sofia atende E que lista esta automação; a conversa não está pausada,
 * passada à equipe, interna nem em tratamento (`motivoDeNaoResponder`); a última mensagem pública é do paciente, com idade entre 10 min e 20 h (a janela do WhatsApp é de 24 h; as
 * 4 h de folga cobrem a rodada e o relógio de quem mede); a decisão é DEPOIS dessa mensagem (foi ela que foi calada) e a Sofia não marcou/passou/mandou Pix depois dela; a unidade não está
 * pausada (nem esteve desde a decisão: ver a PAUSA, abaixo), não há nota privada de GENTE depois da mensagem, a Sofia está LIGADA e é horário em que a IA atende (`foraDoHorarioDaIa`); a conversa está `open` ou `pending` (resolvida pela equipe não se reabre) e a etapa não é «Perdido» (nem
 * responde, nem o resgate move Perdido → Resgate sem o paciente ter voltado); o motivo do silêncio JÁ NÃO VALE (`motivoJaNaoVale`). A trava do cartão (`cartao-no-kommo`) só CAIU quando o PORTÃO deixou de consultar o Kommo: a caixa entrou em `CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS`,
 * a unidade saiu da Kommo (cortada) ou ficou sem Kommo. Cartão FECHADO NÃO é trava caída (o Kommo pode ter atendido por fora e fechado o cartão: duas Sofias), então essa conferência não lê o Kommo (zero leituras);
 * só `kommo-indisponivel` ainda lê o Kommo (1 leitura por conferência: o Kommo voltou?). `teto` = a virada do dia; falha e sem-texto não têm conferência barata, a rodada é a conferência. Motivo que ainda vale
 * não gasta nada: é reconferido de hora em hora até a mensagem fazer 20 h, e a marca só é gravada quando a rodada vai MESMO rodar. O seco faz a MESMA conferência (o «retomaria» é verdadeiro). Então roda a MESMA rodada normal (`rodarSofia`, com as portas e a memória da conta — `mem.emAndamento`
 * inclusive — que o receptor do Chatwoot usa): nada de caminho paralelo, nada de HTTP para si mesmo, nenhuma mensagem criada por aqui. Se a rodada decidir calar de novo, cala.
 *
 * QUAIS SILÊNCIOS SE RETOMAM (`DESFECHOS_RETOMAVEIS`): só os que são do SISTEMA, não de gente, e que podem ter caído sozinhos:
 *  - `cartao-no-kommo`: a trava do cartão ativo (decisão 31) pode ter caído (caixa que o Kommo deixou de atender, cartão fechado). Conferida antes de rodar; reconferida de hora em hora;
 *  - `kommo-indisponivel`: o Kommo pode ter voltado; a mesma conferência do cartão responde;
 *  - `falhou`, `sem-texto`: falha momentânea (Chatwoot, modelo); tentar de novo é o que a equipe faz. `sem-texto` em rodada que gravou algo (`detalhe` = `gravou`) fica de fora;
 *  - `teto`: o teto de respostas da Sofia é do DIA; só se retoma quando o dia da decisão já passou (o contador zerou), nunca no mesmo dia (cairia no teto outra vez).
 * FICAM DE FORA, de propósito: `calada` (pausa da IA, passada à equipe, interno, em tratamento: alguém decidiu ou o paciente é da franquia), `equipe-respondeu` e `mudou` (gente falou), `unidade-pausada`
 * (a recepção pausou; a regra da casa é «não responde sozinha quando a pausa acaba»), `fora-do-horario` (a unidade escolheu quem atende e quando: a mensagem do expediente é da equipe, e a
 * decisão nem é gravada a cada mensagem), `horario-divergente` e `preco-segurado` (a Sofia passou a conversa para a equipe), `sem-telefone`, `sem-unidade` e `nota` (seco da Sofia).
 * Quem tem `marcou`, `pix` ou `equipe` DEPOIS da mensagem calada também fica de fora (a rodada agiu: repetir pode duplicar o que ela gravou — o caso de `sem-texto` depois de marcar).
 *
 * A PAUSA da unidade só ADIA, e regra da casa é «a Sofia não responde sozinha quando a pausa acaba»: a conversa vista com a unidade pausada (a pausa vale agora, ou valeu em algum momento desde a decisão) é anotada no Registro
 * (`retomada-pausada`, sem rodar nada) e fica de fora até o paciente escrever de novo (uma decisão NOVA, mais nova que a anotação). A anotação está no banco: sobrevive a deploy.
 * LIMITE DECLARADO: a pausa ENCERRADA À MÃO (`retomar()` em `pausa.controller.ts` zera `pausaDesde` e `pausaAte`) deixa de existir na unidade, e `pausouDesde` não a enxerga. Se nenhuma varredura viu a
 * conversa durante a pausa, ela é retomada. Isso acontece em três situações: (1) a pausa cai nos ~10 min antes de a conversa virar candidata; (2) a pausa é mais curta que o intervalo entre varreduras;
 * (3) a pausa cai dentro da janela de 1 h de `ja-conferida`, que roda ANTES da checagem de pausa. Pausa que expira sozinha ou ainda valendo é anotada normalmente. Consertar é gravar outra coisa em `retomar()`
 * (outro PR); o teste «limite declarado» em `chatwoot-sofia-retomada.test.ts` falha quando isso mudar, para a decisão aparecer.
 *
 * A CHAVE é relida a cada conversa, de novo antes de reservar e de novo depois: só `ligado` roda a rodada e só `seco` anota; `desligado` no meio da varredura pula (`chave-desligada` / `chave-mudou`).
 *
 * TRAVAS: chave por unidade (nasce desligada; «só no papel» anota «mandaria» sem enviar, sem Chatwoot e sem mexer em etiqueta, etapa ou atribuição); no máximo 5 retomadas por varredura e 30 por
 * unidade a cada 24 h; 1 por conversa a cada 24 h (a trava vale NO BANCO entre processos: `marcar` confere e grava dentro de uma transação com `pg_advisory_xact_lock`, da unidade e da conversa, então o teto de 30 também vale entre conversas); só o processo que lidera os workers retoma, conferido antes de cada rodada; leitura do Chatwoot ou do Registro que falha = não retoma (calar é o lado seguro); no máximo 40 conversas lidas por varredura;
 * quem já foi lido e não vale é lembrado por 1 h (não relê a mesma conversa a cada 5 min).
 *
 * A MARCA (`sofia_evento`, tipo `retomada`; no seco `retomada-seco`) é gravada ANTES da rodada, como a reserva do «Sofia parou»: um deploy no meio não repete (e, se a gravação falhar, não retoma).
 * Preço honesto: se o servidor cair entre a marca e a resposta, aquela mensagem não é retomada de novo e NINGUÉM é avisado: a vigia «Sofia parou» só arma quando uma rodada falha, não cobre
 * `cartao-no-kommo` nem queda de servidor, e em Parauapebas o alerta não tem grupo de destino. É o preço de nunca mandar duas vezes. A marca guarda só o id da mensagem, a idade dela e a caixa:
 * nunca telefone, nome nem texto do paciente.
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import type { Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';
import { emPausa } from './pausa-unidade.js';
import { foraDoHorarioDaIa } from './chatwoot-horario-da-ia.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { diaDoTetoDaSofia } from './chatwoot-sofia-responde.js';
import { ultimaPublicaDoPaciente } from './chatwoot-sofia-parou.js';
import { idsDaIntegracao, PREFIXOS_DAS_NOTAS_NOSSAS } from './chatwoot-horario-combinado.js';
import { confereCartaoNoKommo, kommoNaoAtendeCaixa } from './kommo-cortado.js';
import { NOTA_PAUSA, NOTA_REATIVADA } from './chatwoot-pausa.js';
import { NOTA_RODIZIO } from './chatwoot-rodizio.js';
import { sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';
import { falasDaConversa, portaoDoCartao, type Desfecho, type MemoriaDaIa, type MensagemDoPaciente, type PortasDaIa } from './chatwoot-ia.js';

export const ID_RETOMADA = 'chatwoot-sofia-retomada';
const MIN_EM_MS = 60_000;

/** o paciente escreveu há pelo menos isto: a rodada normal já teve a sua chance e o outro robô/equipe também */
export const MINUTOS_MINIMOS = 10;
/** e no máximo isto: a janela de resposta livre do WhatsApp é de 24 h; as 4 h de folga cobrem a rodada e a diferença de relógio */
export const HORAS_MAXIMAS = 20;
export const POR_VARREDURA = 5;
export const POR_UNIDADE_POR_DIA = 30;
/** nunca mais de uma retomada por conversa nesta janela */
export const ENTRE_RETOMADAS_DA_CONVERSA_MS = 24 * 3_600_000;
/** quantas conversas uma varredura lê no Chatwoot (cada uma custa 3 leituras): o resto espera a próxima */
export const LEITURAS_POR_VARREDURA = 40;
/** quanto tempo uma conversa lida e descartada fica sem ser relida */
export const MEMORIA_DO_DESCARTE_MS = 3_600_000;
/** conversa cuja leitura falhou (apagada, 404, sem caixa): não gasta as leituras da varredura a cada 5 min */
export const MEMORIA_DA_LEITURA_QUE_FALHOU_MS = 10 * MIN_EM_MS;
export const TETO_DE_EVENTOS_LIDOS = 20_000;
/** o Registro é lido por 24 h: cobre a janela da mensagem (20 h) e a das marcas (24 h) */
const JANELA_DO_REGISTRO_MS = 24 * 3_600_000;
/** a decisão é gravada ~1 min depois da mensagem (a espera da Sofia), então a decisão pode ser até isto mais nova que a mensagem: o filtro grosso do Registro não a perde */
const FOLGA_DA_DECISAO_MS = 2 * 60_000;

/** `detalhe` da decisão `sem-texto` quando a rodada gravou na franquia/Asaas antes de calar (chatwoot-ia.ts) */
export const DETALHE_GRAVOU = 'gravou';
export const TIPO_DA_MARCA = 'retomada';
export const TIPO_DA_MARCA_SECA = 'retomada-seco';
/** a conversa foi VISTA com a unidade pausada: fica fora até o paciente escrever de novo (regra da casa: a Sofia não responde sozinha quando a pausa acaba). Gravada sem rodar nada; sobrevive a deploy */
export const TIPO_DA_MARCA_PAUSADA = 'retomada-pausada';

/** Silêncios do SISTEMA que podem ter deixado de valer (ver a explicação no topo). `teto` só depois da virada do dia. */
export const DESFECHOS_RETOMAVEIS: ReadonlySet<string> = new Set(['cartao-no-kommo', 'kommo-indisponivel', 'falhou', 'sem-texto', 'teto']);

/** o que a varredura precisa de uma linha do Registro (`sofia_evento`) */
export interface EventoDoRegistro {
  unitSlug: string;
  conversa: number;
  tipo: string;
  nome: string | null;
  detalhe?: string | null;
  criadoEm: Date;
}

export interface Candidata {
  slug: string;
  conversa: number;
  /** o silêncio (nome da decisão) */
  desfecho: string;
  /** quando a decisão foi gravada (ms) */
  em: number;
  /** quando a Sofia agiu por último na conversa (marcou, passou para a equipe, mandou o Pix), ms; null = nunca no período lido */
  atoEm: number | null;
}

const TIPOS_QUE_AGEM = new Set(['marcou', 'equipe', 'pix']);
export const TIPOS_DA_RODADA = new Set(['decisao', ...TIPOS_QUE_AGEM]);

/**
 * As conversas cuja ÚLTIMA decisão/ação da Sofia é um silêncio retomável (de qualquer tipo de evento «da rodada»: uma rodada que marcou, passou para a equipe ou mandou o Pix depois do
 * silêncio a tira da lista). Marcas da própria retomada, `ofereceu` e `alerta-parou` não contam como «última coisa que a Sofia fez». Puro.
 */
export function candidatasDoRegistro(eventos: readonly EventoDoRegistro[], agora: number): Candidata[] {
  const porConversa = new Map<string, EventoDoRegistro[]>();
  for (const e of eventos) {
    if (!TIPOS_DA_RODADA.has(e.tipo)) continue;
    const k = `${e.unitSlug}|${e.conversa}`;
    porConversa.set(k, [...(porConversa.get(k) ?? []), e]);
  }
  const hoje = diaDoTetoDaSofia(new Date(agora));
  const r: Candidata[] = [];
  for (const lista of porConversa.values()) {
    lista.sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime());
    const ultimo = lista.at(-1)!;
    if (ultimo.tipo !== 'decisao' || !ultimo.nome || !DESFECHOS_RETOMAVEIS.has(ultimo.nome)) continue;
    // a rodada gravou algo (cancelar consulta, cadastrar paciente…) e depois não escreveu a resposta: repetir poderia gravar duas vezes
    if (ultimo.detalhe === DETALHE_GRAVOU) continue;
    // o teto é do DIA: o do mesmo dia cairia no teto de novo; o de ontem já zerou
    if (ultimo.nome === 'teto' && diaDoTetoDaSofia(ultimo.criadoEm) === hoje) continue;
    const atos = lista.filter((e) => TIPOS_QUE_AGEM.has(e.tipo));
    r.push({ slug: ultimo.unitSlug, conversa: ultimo.conversa, desfecho: ultimo.nome, em: ultimo.criadoEm.getTime(), atoEm: atos.length ? Math.max(...atos.map((e) => e.criadoEm.getTime())) : null });
  }
  return r;
}

interface Marcas {
  /** `slug|conversa` → a marca mais nova (ms) */
  porConversa: Map<string, number>;
  /** slug → quantas marcas nas últimas 24 h */
  porUnidade: Map<string, number>;
}

/** As marcas de UM tipo (`retomada` ou `retomada-seco`) no Registro: a mais nova por conversa e quantas há por unidade nas últimas 24 h. Puro. */
export function marcasDoRegistro(eventos: readonly EventoDoRegistro[], tipoDoModo: string, agora: number): Marcas {
  const porConversa = new Map<string, number>();
  const porUnidade = new Map<string, number>();
  for (const e of eventos) {
    if (e.tipo !== tipoDoModo) continue;
    const t = e.criadoEm.getTime();
    const k = `${e.unitSlug}|${e.conversa}`;
    if (t > (porConversa.get(k) ?? 0)) porConversa.set(k, t);
    if (agora - t < JANELA_DO_REGISTRO_MS) porUnidade.set(e.unitSlug, (porUnidade.get(e.unitSlug) ?? 0) + 1);
  }
  return { porConversa, porUnidade };
}

/** `slug|conversa` → quando a conversa foi vista com a unidade pausada (a mais nova). Puro. */
export function pausadasDoRegistro(eventos: readonly EventoDoRegistro[]): Map<string, number> {
  const r = new Map<string, number>();
  for (const e of eventos) {
    if (e.tipo !== TIPO_DA_MARCA_PAUSADA) continue;
    const k = `${e.unitSlug}|${e.conversa}`;
    r.set(k, Math.max(r.get(k) ?? 0, e.criadoEm.getTime()));
  }
  return r;
}

/**
 * A unidade esteve pausada em algum momento entre a decisão (`desde`) e agora? Cobre a pausa que está valendo e a que já acabou antes desta varredura: a regra da casa é «não responde sozinha
 * quando a pausa acaba». Pausa que começa e EXPIRA sozinha entre duas varreduras é vista (a janela fica gravada na unidade); pausa ENCERRADA À MÃO zera a janela e escapa (ver o limite declarado abaixo). Só se vê a última janela gravada. Puro.
 * LIMITE: pausa encerrada à mão (`retomar()` zera `pausaDesde` e `pausaAte`) não deixa janela para ver; só a anotação `retomada-pausada`, gravada por quem viu a conversa durante a pausa, segura (ver o topo do arquivo).
 */
export function pausouDesde(u: { pausaDesde: Date | null; pausaAte: Date | null }, desde: number, agora: number): boolean {
  if (!u.pausaAte || u.pausaAte.getTime() <= desde) return false;
  return !u.pausaDesde || u.pausaDesde.getTime() <= agora;
}

/**
 * Começo das notas privadas que o SISTEMA deixa, para quando NÃO se sabe quem é o dono do token (`/profile` falhou): as da integração, a origem do anúncio (📣), a agenda da franquia (📅), a pausa/reativação da IA, o
 * rodízio e o aviso do «demora» (🔔). Só o CAMINHO DE RESERVA: com o dono do token conhecido o prefixo não decide nada.
 */
export const PREFIXOS_DE_NOTAS_DO_SISTEMA = [...PREFIXOS_DAS_NOTAS_NOSSAS, '📣', '📅', '🔔', NOTA_PAUSA, NOTA_REATIVADA, NOTA_RODIZIO];

/**
 * Nota PRIVADA de GENTE depois da mensagem do paciente (a equipe anotou algo, está cuidando): a retomada não responde por cima. Puro.
 *  - `dono` conhecido (o usuário dono do token da integração, `GET /api/v1/profile`): nota nossa é a de que ele é o remetente, qualquer que seja o prefixo; remetente diferente (ou sem remetente) é gente, qualquer que seja o prefixo.
 *  - `dono` desconhecido (o perfil falhou): cai na lista de prefixos e nos usuários da integração que já se viram (`integracao`); o que não se reconhece conta como gente (calar é o lado seguro).
 */
export function notaDeGenteDepois(mensagens: readonly any[], depoisDeSeg: number, integracao: ReadonlySet<number>, dono: number | null = null): boolean {
  return mensagens.some((m) => {
    if (m?.private !== true || m?.message_type === 2) return false;
    const em = Number(m?.created_at);
    if (!Number.isFinite(em) || em <= depoisDeSeg) return false;
    const id = Number(m?.sender?.id);
    if (dono !== null) return id !== dono;
    const texto = typeof m?.content === 'string' ? m.content : '';
    if (PREFIXOS_DE_NOTAS_DO_SISTEMA.some((pre) => texto.startsWith(pre))) return false;
    return !(Number.isInteger(id) && integracao.has(id));
  });
}

export interface UnidadeDaRetomada {
  slug: string;
  /** as caixas em que a Sofia atende E que listam esta automação (`caixasDaAutomacao` das duas) */
  caixas: ReadonlySet<number>;
}

/** O que a retomada usa da conta do Chatwoot da unidade: as MESMAS portas e a MESMA memória que o receptor de eventos usa. */
export interface ContaDaRetomada {
  portas: PortasDaIa;
  mem: MemoriaDaIa;
}

export type ResultadoDaMarca = 'gravada' | 'ja-retomada' | 'teto-da-unidade-por-dia';

export interface DepsDaRetomada {
  agora(): number;
  unidades(): UnidadeDaRetomada[];
  /** estado da chave desta automação na unidade */
  estado(slug: string): Estado;
  /** o Registro das unidades desde `desde`; LANÇA se não deu para ler (a varredura inteira não retoma nada) */
  eventos(slugs: string[], desde: Date): Promise<EventoDoRegistro[]>;
  /** a conta do Chatwoot da unidade; null = conta que o servidor não conhece (nunca cai na conta de outra clínica) */
  conta(slug: string): ContaDaRetomada | null;
  /**
   * Reserva a conversa no Registro, ATOMICAMENTE entre processos (o real faz dentro de uma transação com `pg_advisory_xact_lock`): confere a marca das últimas 24 h e o teto da unidade e só então grava.
   * `gravada` = pode rodar; `ja-retomada` / `teto-da-unidade-por-dia` = outro processo (ou uma varredura anterior) chegou antes. LANÇA se o banco falhar (e então não se retoma).
   */
  marcar(m: { slug: string; conversa: number; tipo: typeof TIPO_DA_MARCA | typeof TIPO_DA_MARCA_SECA; nome: string; detalhe: string }): Promise<ResultadoDaMarca>;
  /** Grava `retomada-pausada` (a conversa foi vista com a unidade pausada) SEM rodar nada. LANÇA se o banco falhar (a varredura só registra o aviso: a conversa segue fora enquanto a pausa durar). */
  adiar(m: { slug: string; conversa: number; detalhe: string }): Promise<void>;
  /** este processo ainda é quem lidera os workers? (conferido antes de cada rodada: a varredura em andamento não sobrevive à perda da liderança) */
  lider(): Promise<boolean>;
  /** a rodada normal da Sofia (`rodarSofia`) */
  rodar(m: MensagemDoPaciente, conta: ContaDaRetomada): Promise<Desfecho>;
  simular?: typeof registrarSimulacao;
}

export interface ResumoDaVarredura {
  /** conversas com a última decisão num silêncio retomável e idade compatível */
  candidatas: number;
  /** rodadas normais disparadas (modo ligado) */
  retomadas: number;
  /** «retomaria» anotados (modo seco) */
  simuladas: number;
  /** conversas lidas no Chatwoot */
  lidas: number;
  /** por que as outras não foram retomadas: motivo → quantas */
  puladas: Record<string, number>;
  /** desfecho de cada rodada disparada (só o nome do desfecho) */
  desfechos: string[];
  /** o Registro não pôde ser lido: nada foi retomado */
  semRegistro: boolean;
}

/**
 * O motivo do silêncio JÁ NÃO VALE? `caiu` = vale a pena rodar; `vale` = ainda segura (ou não deu para saber: calar é o lado seguro). `porque` vai para o log e para o «retomaria» do seco.
 *
 * `cartao-no-kommo`: a trava só CAIU quando o PORTÃO deixou de consultar o Kommo: a caixa entrou em `CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS` (e a franquia segura no lugar), a unidade saiu da Kommo
 * (cortada) ou ficou sem Kommo. Cartão FECHADO não é trava caída: o Kommo pode ter atendido o paciente por fora e fechado o cartão (duas Sofias falando com a mesma pessoa), então cartão fechado
 * continua `vale` e a conferência NÃO lê o Kommo (zero leituras). Se a retomada ficar sem retomar quem teve o cartão fechado, a rodada normal volta a ser a dona dele na próxima mensagem.
 * `kommo-indisponivel`: o silêncio foi um erro de leitura, sem cartão sabido; o Kommo ter voltado é a queda, e a mesma `cartaoNoKommo` da rodada responde (cartão = vale; nenhum = caiu; lançou = vale).
 * `falhou` / `sem-texto` / `teto`: sem conferência barata (o `teto` já foi filtrado pela virada do dia): a rodada é a conferência.
 */
export async function motivoJaNaoVale(desfecho: string, a: { portas: PortasDaIa; unit: Unit; caixa: number; telefone: string }): Promise<{ veredito: 'caiu' | 'vale'; porque: string }> {
  if (desfecho !== 'cartao-no-kommo' && desfecho !== 'kommo-indisponivel') return { veredito: 'caiu', porque: 'falha ou teto: a rodada é a conferência' };
  if (!confereCartaoNoKommo(a.unit)) return { veredito: 'caiu', porque: 'a unidade não consulta mais o Kommo (cortada ou sem Kommo)' };
  const portao = portaoDoCartao(a.unit, a.caixa);
  if (!portao.consultaCartao) {
    // a rodada cala sem a franquia («caixa sem Kommo mas sem porta da franquia»): sem ela a caixa ficaria sem barreira
    return a.portas.tratamentoNaFranquia ? { veredito: 'caiu', porque: 'a caixa passou a não ser atendida pelo Kommo' } : { veredito: 'vale', porque: 'caixa sem Kommo mas sem porta da franquia' };
  }
  if (desfecho === 'cartao-no-kommo') return { veredito: 'vale', porque: 'o portão ainda consulta o Kommo (cartão fechado não é trava caída)' };
  try {
    return (await a.portas.cartaoNoKommo(a.unit, a.telefone)) ? { veredito: 'vale', porque: 'o Kommo voltou e há cartão ativo' } : { veredito: 'caiu', porque: 'o Kommo voltou e não há cartão ativo' };
  } catch {
    return { veredito: 'vale', porque: 'o Kommo segue fora do ar' };
  }
}

/**
 * Para `cartao-no-kommo`: o portão PODE ter deixado de consultar o Kommo nesta unidade? Puro e de graça (só lê a configuração): enquanto nenhuma caixa da unidade está em `CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS`
 * e a unidade segue com Kommo, o veredito é `vale` para qualquer caixa e a varredura nem lê o Chatwoot (nada a gastar por hora, por mensagem presa).
 */
export function trancaPodeTerCaido(unit: Unit, caixas: ReadonlySet<number>): boolean {
  return !confereCartaoNoKommo(unit) || [...caixas].some((cx) => kommoNaoAtendeCaixa(unit.slug, cx));
}

/** conversa|decisão → até quando não precisa ser relida (descartada por um motivo que não muda sozinho) */
const descartadas = new Map<string, number>();
export const esquecerDescartes = (): void => descartadas.clear();

/**
 * Uma varredura. Nunca lança. Em «só no papel» (`estado` = seco) faz TODAS as leituras e conferências da vez, anota «retomaria» e a marca seca, e NÃO roda a rodada.
 */
export async function varrerRetomada(deps: DepsDaRetomada): Promise<ResumoDaVarredura> {
  const r: ResumoDaVarredura = { candidatas: 0, retomadas: 0, simuladas: 0, lidas: 0, puladas: {}, desfechos: [], semRegistro: false };
  const pular = (motivo: string) => void (r.puladas[motivo] = (r.puladas[motivo] ?? 0) + 1);
  try {
    const agora = deps.agora();
    const unidades = deps.unidades().filter((u) => u.caixas.size > 0 && deps.estado(u.slug) !== 'desligado');
    if (!unidades.length) return r;
    const porSlug = new Map(unidades.map((u) => [u.slug, u]));

    let eventos: EventoDoRegistro[];
    try {
      eventos = await deps.eventos([...porSlug.keys()], new Date(agora - JANELA_DO_REGISTRO_MS));
    } catch (err) {
      // sem o Registro não há como saber o que já foi retomado nem a última decisão: calar é o lado seguro
      logger.warn({ err: String(err) }, `${ID_RETOMADA}: não consegui ler o Registro — não retomo nada nesta varredura`);
      r.semRegistro = true;
      return r;
    }
    if (eventos.length >= TETO_DE_EVENTOS_LIDOS) {
      logger.warn({ lidos: eventos.length }, `${ID_RETOMADA}: o Registro lido bateu o teto — a lista pode estar incompleta, não retomo nada nesta varredura`);
      r.semRegistro = true;
      return r;
    }

    const maxMs = HORAS_MAXIMAS * 3_600_000;
    const minMs = MINUTOS_MINIMOS * 60_000;
    // filtro GROSSO pela decisão (a mensagem é um pouco mais velha que ela); o exato é feito com a mensagem lida do Chatwoot
    const candidatas = candidatasDoRegistro(
      eventos.filter((e) => porSlug.has(e.unitSlug)),
      agora,
    )
      .filter((c) => agora - c.em <= maxMs && agora - c.em >= minMs - FOLGA_DA_DECISAO_MS)
      .sort((a, b) => a.em - b.em); // quem espera há mais tempo primeiro
    r.candidatas = candidatas.length;
    if (!candidatas.length) return r;

    const reais = marcasDoRegistro(eventos, TIPO_DA_MARCA, agora);
    const secas = marcasDoRegistro(eventos, TIPO_DA_MARCA_SECA, agora);
    const pausadas = pausadasDoRegistro(eventos);
    const nestaVarredura = new Map<string, number>();
    const unidadesPreparadas = new Map<string, Promise<{ ok: true; conta: ContaDaRetomada; unit: Unit } | { ok: false; motivo: string }>>();
    const preparar = (slug: string) => {
      let p = unidadesPreparadas.get(slug);
      if (!p) {
        p = (async () => {
          const conta = deps.conta(slug);
          if (!conta) return { ok: false as const, motivo: 'sem-conta' };
          if (!conta.portas.leituraDaConversa) return { ok: false as const, motivo: 'sem-leitura-da-caixa' };
          if (conta.portas.estado(slug) !== 'ligado') return { ok: false as const, motivo: 'sofia-nao-ligada' };
          const unit = await conta.portas.unidade(slug).catch(() => null);
          if (!unit) return { ok: false as const, motivo: 'sem-unidade' };
          return { ok: true as const, conta, unit };
        })();
        unidadesPreparadas.set(slug, p);
      }
      return p;
    };

    let feitas = 0;
    for (const c of candidatas) {
      // uma rodada da Sofia leva segundos: o relógio é lido de novo a cada conversa (pausa, horário e idade valem NO INSTANTE de cada uma)
      const agora = deps.agora();
      if (feitas >= POR_VARREDURA) {
        pular('teto-da-varredura');
        continue;
      }
      const u = porSlug.get(c.slug)!;
      // a chave é relida A CADA conversa (e de novo antes de reservar e depois): só `ligado` roda e só `seco` anota; `desligado` no meio da varredura pula
      const estadoDaChave = deps.estado(c.slug);
      if (estadoDaChave !== 'ligado' && estadoDaChave !== 'seco') {
        pular('chave-desligada');
        continue;
      }
      const seco = estadoDaChave === 'seco';
      const chave = `${c.slug}|${c.conversa}`;
      const descarte = `${chave}|${c.em}`;
      // 1 por conversa a cada 24 h. Retomada REAL sempre conta; a SECA só conta no seco (a conversa que o seco anotou ontem não fica barrada quando a chave passa a ligado)
      const ultimaMarca = Math.max(reais.porConversa.get(chave) ?? 0, seco ? (secas.porConversa.get(chave) ?? 0) : 0);
      if (ultimaMarca && agora - ultimaMarca < ENTRE_RETOMADAS_DA_CONVERSA_MS) {
        pular('ja-retomada');
        continue;
      }
      const doDia = (seco ? secas : reais).porUnidade.get(c.slug) ?? 0;
      if (doDia + (nestaVarredura.get(c.slug) ?? 0) >= POR_UNIDADE_POR_DIA) {
        pular('teto-da-unidade-por-dia');
        continue;
      }
      if ((descartadas.get(descarte) ?? 0) > agora) {
        pular('ja-conferida');
        continue;
      }
      // vista com a unidade pausada (aqui ou num servidor anterior): fica fora até o paciente escrever de novo (uma decisão NOVA, mais nova que a marca)
      if ((pausadas.get(chave) ?? 0) > c.em) {
        pular('adiada-pela-pausa');
        continue;
      }
      const prep = await preparar(c.slug);
      if (!prep.ok) {
        pular(prep.motivo);
        continue;
      }
      const { conta, unit } = prep;
      // regra da casa: a Sofia não responde sozinha quando a pausa acaba. Conversa vista com a unidade pausada agora OU em algum momento desde a decisão
      // (qualquer que seja o motivo do silêncio: a trava do cartão pode cair DEPOIS da pausa): é anotada (sem rodar nada) e só volta a ser candidata quando o paciente escrever de novo
      if (emPausa(unit, new Date(agora)) || pausouDesde(unit, c.em, agora)) {
        try {
          await deps.adiar({ slug: c.slug, conversa: c.conversa, detalhe: `pausa|${new Date(agora).toISOString().slice(0, 16)}` });
          pausadas.set(chave, agora);
        } catch (err) {
          logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_RETOMADA}: não consegui anotar a conversa vista com a unidade pausada`);
        }
        pular('unidade-pausada');
        continue;
      }
      // a trava do cartão só cai por configuração (caixa na chave, unidade cortada ou sem Kommo): sem isso o veredito é `vale` e nada é lido no Chatwoot
      if (c.desfecho === 'cartao-no-kommo' && !trancaPodeTerCaido(unit, u.caixas)) {
        pular('motivo-ainda-vale');
        continue;
      }
      // só no horário em que a IA atende: fora dele a mensagem é da equipe
      if (foraDoHorarioDaIa(unit, new Date(agora))) {
        pular('fora-do-horario-da-ia');
        continue;
      }
      if (conta.mem.emAndamento.has(c.conversa)) {
        pular('rodada-em-andamento');
        continue;
      }
      if (r.lidas >= LEITURAS_POR_VARREDURA) {
        pular('limite-de-leituras');
        continue;
      }
      const descartar = (motivo: string, por = MEMORIA_DO_DESCARTE_MS) => {
        if (descartadas.size > 5000) descartadas.clear();
        descartadas.set(descarte, agora + por);
        pular(motivo);
      };
      // `cartao-no-kommo` com o portão ainda consultando ESTA caixa (outras caixas da unidade é que estão na chave): uma leitura só da caixa já diz `vale`, sem ler a conversa nem as mensagens (1 GET por hora, 0 no Kommo)
      let leituraPrevia: { caixa: number | null; status: string | null } | null = null;
      if (c.desfecho === 'cartao-no-kommo' && confereCartaoNoKommo(unit)) {
        const so = (leituraPrevia = await conta.portas.leituraDaConversa!(c.conversa).catch(() => null));
        if (so?.caixa && !kommoNaoAtendeCaixa(c.slug, so.caixa)) {
          r.lidas++;
          descartar('motivo-ainda-vale');
          continue;
        }
      }
      r.lidas++;
      const lida = await conta.portas.conversa(c.conversa).catch(() => null);
      const cx = lida ? (leituraPrevia ?? (await conta.portas.leituraDaConversa!(c.conversa).catch(() => null))) : null;
      const caixa = cx?.caixa ?? null;
      const mensagens = lida && caixa ? await conta.portas.mensagens(c.conversa).catch(() => null) : null;
      // leitura que falhou: não retoma; só espera um pouco para tentar de novo (uma conversa que falha sempre não pode comer as leituras de todas as varreduras)
      if (!lida || !caixa || !mensagens) {
        descartar('leitura-falhou', MEMORIA_DA_LEITURA_QUE_FALHOU_MS);
        continue;
      }
      if (!u.caixas.has(caixa) || sofiaSoEquipeNaCaixa(caixa)) {
        descartar('caixa-sem-a-retomada'); // (inclui a caixa marcada «só equipe» depois de a lista sair)
        continue;
      }
      // só conversa aberta ou pendente: a que a equipe resolveu não se reabre (a rodada que cala chama `abrirParaEquipe`), e status desconhecido é lado seguro
      if (cx!.status !== 'open' && cx!.status !== 'pending') {
        descartar('conversa-encerrada');
        continue;
      }
      // «Perdido»: nem responde, nem o resgate (Perdido → Resgate, `chatwoot-sofia-resgate`) vale sem o paciente ter voltado
      if (String(lida.attrs.etapa ?? '').trim() === 'Perdido') {
        descartar('em-perdido');
        continue;
      }
      if (motivoDeNaoResponder(lida)) {
        descartar('ja-tem-gente');
        continue;
      }
      if (!lida.telefone) {
        descartar('sem-telefone');
        continue;
      }
      const ultima = ultimaPublicaDoPaciente(mensagens);
      if (!ultima) {
        descartar('respondida'); // a última pública não é do paciente: a Sofia (outra rodada) ou a equipe já respondeu
        continue;
      }
      if (!ultima.em) {
        descartar('mensagem-sem-data');
        continue;
      }
      // áudio que ninguém transcreveu (a transcrição da chegada falhou): a rodada só veria «[áudio]» e responderia no escuro
      if (falasDaConversa(mensagens)?.at(-1)?.content.split('\n').includes('[áudio]')) {
        descartar('audio-sem-transcricao');
        continue;
      }
      // nota privada de GENTE depois da mensagem: a equipe está cuidando, a retomada não responde por cima
      const dono = (await conta.portas.donoDoToken?.().catch(() => null)) ?? null; // guardado pela porta: 1 leitura por processo
      if (notaDeGenteDepois(mensagens, Math.floor(ultima.em / 1000), new Set([...idsDaIntegracao(mensagens), ...conta.mem.usuariosDaIntegracao]), dono)) {
        descartar('nota-da-equipe');
        continue;
      }
      const idade = agora - ultima.em;
      if (idade < minMs) {
        pular('recente'); // pode virar elegível na próxima varredura: não decora
        continue;
      }
      if (idade > maxMs) {
        descartar('velha-demais');
        continue;
      }
      // a decisão tem de ser a desta mensagem (gravada depois dela); uma decisão mais velha é de outra mensagem e esta nunca foi julgada
      if (c.em < ultima.em) {
        descartar('decisao-de-outra-mensagem');
        continue;
      }
      if (c.atoEm !== null && c.atoEm >= ultima.em) {
        descartar('a-sofia-agiu-depois');
        continue;
      }
      // o motivo do silêncio JÁ NÃO VALE? Enquanto vale não se gasta nada (nem a marca): reconferido de hora em hora até a mensagem passar das 20 h
      const conferido = await motivoJaNaoVale(c.desfecho, { portas: conta.portas, unit, caixa, telefone: lida.telefone });
      if (conferido.veredito !== 'caiu') {
        descartar('motivo-ainda-vale');
        continue;
      }
      // a rodada pode ter começado enquanto líamos
      if (conta.mem.emAndamento.has(c.conversa)) {
        pular('rodada-em-andamento');
        continue;
      }
      // só quem lidera os workers retoma (a varredura em andamento sobrevive à perda do lease): conferido ANTES de reservar a conversa
      if (!(await deps.lider().catch(() => false))) {
        pular('sem-lideranca');
        break;
      }

      // a chave pode ter sido desligada enquanto líamos (uma varredura leva segundos): relida ANTES de reservar; o modo da MARCA é o desta leitura
      const estadoNaMarca = deps.estado(c.slug);
      if (estadoNaMarca !== 'ligado' && estadoNaMarca !== 'seco') {
        pular('chave-desligada');
        continue;
      }
      const idadeMin = Math.floor(idade / 60_000);
      const detalhe = `${ultima.id ?? 'sem-id'}|${idadeMin}min|cx${caixa}`;
      // a marca vem ANTES e é atômica entre processos: um deploy no meio não repete, dois processos não mandam duas mensagens, e sem a marca gravada não se retoma
      let marca: ResultadoDaMarca;
      try {
        marca = await deps.marcar({ slug: c.slug, conversa: c.conversa, tipo: estadoNaMarca === 'seco' ? TIPO_DA_MARCA_SECA : TIPO_DA_MARCA, nome: c.desfecho, detalhe });
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_RETOMADA}: não consegui gravar a marca no Registro — não retomo`);
        pular('marca-nao-gravou');
        continue;
      }
      if (marca !== 'gravada') {
        pular(marca);
        continue;
      }
      feitas++;
      nestaVarredura.set(c.slug, (nestaVarredura.get(c.slug) ?? 0) + 1);
      // e de novo DEPOIS da marca: o POST ao banco leva tempo. A marca já foi gasta (preço de nunca mandar duas vezes), mas chave que mudou não manda nada
      if (deps.estado(c.slug) !== estadoNaMarca) {
        pular('chave-mudou');
        continue;
      }
      if (estadoNaMarca === 'seco') {
        r.simuladas++;
        logger.info({ unit: c.slug, conversa: c.conversa, desfecho: c.desfecho, idadeMin, porque: conferido.porque }, `${ID_RETOMADA}: [SECO] retomaria`);
        try {
          (deps.simular ?? registrarSimulacao)(unit, ID_RETOMADA, {
            leadId: leadDaConversaChatwoot(c.conversa),
            acao: 'mandaria',
            alvo: 'retomada',
            motivo: `retomaria: a Sofia calou por «${c.desfecho}» (${conferido.porque}) e a mensagem do paciente tem ${idadeMin} min`,
          });
        } catch (err) {
          logger.warn({ err: String(err), conversa: c.conversa }, `${ID_RETOMADA}: não consegui anotar o «retomaria» na tela`);
        }
        continue;
      }
      r.retomadas++;
      // `audios: []` de propósito: a transcrição já foi feita (ou a conversa nem chega aqui, acima) e refazê-la deixaria uma nota privada repetida
      const m: MensagemDoPaciente = { conversa: c.conversa, caixa, slug: c.slug, audios: [], ...(ultima.id ? { mensagem: ultima.id } : {}) };
      // `ocupada` (o receptor pegou a conversa entre a conferência e a rodada) conta como retomada: outra rodada está julgando ESTA conversa agora, com o que o Chatwoot tem hoje
      try {
        const desfecho = await deps.rodar(m, conta);
        r.desfechos.push(desfecho);
        logger.info({ unit: c.slug, conversa: c.conversa, antes: c.desfecho, desfecho, idadeMin, porque: conferido.porque }, `${ID_RETOMADA}: rodada retomada`);
      } catch (err) {
        logger.warn({ err: String(err), conversa: c.conversa, unit: c.slug }, `${ID_RETOMADA}: a rodada retomada falhou`);
        r.desfechos.push('erro');
      }
    }
    return r;
  } catch (err) {
    logger.warn({ err: String(err) }, `${ID_RETOMADA}: a varredura falhou`);
    return r;
  }
}
