/**
 * GUARDA DA ETAPA NO SERVIDOR (automação `chatwoot-trava-etapa`, decisão do João em 14/12/2026): «antes do lead ser movimentado pra qualquer etapa, é obrigatório ter os campos preenchidos».
 *
 * O menu «Etapa» do CRM já trava a mudança na própria tela (chatwoot-aparencia-guia.ts). Mas a pessoa também muda a etapa por OUTROS caminhos (a lista de atributos da conversa do Chatwoot,
 * o quadro do funil), que passam por fora. Esta é a segunda camada: o Chatwoot manda `conversation_updated` com `changed_attributes` (`[{custom_attributes:{previous_value,current_value}}]`);
 * se a etapa mudou, a mudança NÃO foi do nosso código e a etapa nova exige dado que não está gravado, o servidor DESFAZ (volta a etapa anterior, em segundos) e deixa uma NOTA PRIVADA dizendo o que falta.
 *
 * O QUE EXIGE (a única fonte): chatwoot-etapa-exige.ts. As etapas são PAPÉIS (`papelDaEtapa(mapa, nome)`): a conta pode chamar a etapa de outro nome. Campo que a conta não define não é exigido.
 *
 * QUEM VALE: SÓ a equipe. A Sofia e as automações do nosso código mudam a etapa como sempre mudaram. O aviso não diz quem mudou, então TODA gravação de etapa do nosso código leva, no MESMO POST, o atributo
 * `etapa_origem = sistema:<quem>:<epoch em ms>-<6 hex>` (único por gravação; `chamar`, mcp-remoto/chatwoot.ts). Scripts e o conector também passam por `chamar`: contam como SISTEMA. A guarda olha o
 * `changed_attributes` do MESMO aviso: etapa E etapa_origem mudaram juntos (para um valor DIFERENTE do de antes, não mais velho que ele e escrito há pouco, contado do instante da ESCRITA) = sistema;
 * mudou só a etapa = equipe. É DURÁVEL: a decisão vem do próprio aviso, não de memória do processo (a marca em memória foi reprovada: no deploy sobem 2 contêineres e o aviso cai no que não gravou).
 * A chave `etapa_origem` não tem definição no CRM: não aparece na lista lateral (o Chatwoot lista só as definições) nem entra no filtro; já há chaves assim em produção (`ia_pausada_por`…). A volta da guarda também é
 * gravação nossa e leva a marca: o eco dela é sistema (nunca há laço).
 *
 * DECISÕES (e por quê):
 *  - SECO PRIMEIRO. A chave nasce desligada; «só no papel» (seco) decide tudo e só escreve no log «voltaria…», sem mexer na conversa. Só depois de medir se liga.
 *  - A leitura é FRESCA: antes de agir o servidor relê a conversa. Se a etapa que está lá agora já não é a do aviso (outra mudança veio depois, aviso fora de ordem), não faz nada; se o dado já foi preenchido
 *    nesse meio tempo, não desfaz. A decisão é sempre sobre o ESTADO de agora, nunca sobre o aviso.
 *  - Duas mudanças seguidas na mesma conversa (Frio → Agendado → Fechou): uma de cada vez por conversa; os avisos que chegam com a conversa ocupada ficam numa fila, EM ORDEM (até 10), e cada um é conferido com o estado atual da chave. Se a conferência da primeira não pôde
 *    agir porque a etapa já mudou de novo e a primeira ESTAVA sem os dados, a cadeia lembra o `de` dela: a volta vai para a etapa de ANTES DA PRIMEIRA mudança não tratada (Frio), nunca para a do meio (Agendado vazio).
 *  - Nos primeiros 60 s depois de subir a guarda não age (rede de segurança de deploy).
 *  - SEM ETAPA ANTERIOR (a conversa não tinha etapa e a equipe pôs uma sem os dados): NÃO desfaz e não escreve nota. Voltar «para vazio» apagaria a etapa da conversa (ela sairia do quadro, sem Desfazer
 *    e sem ninguém ver); é pior do que deixar passar. Fica no log («sem-anterior») e o aviso laranja do guia e o filtro «Faltam dados» mostram quem ficou sem dado.
 *  - Sem as definições dos campos lidas (rede), a guarda NÃO segura nada (mesma regra do menu).
 *  - A volta grava o objeto INTEIRO lido agora com a etapa anterior (o Chatwoot troca o objeto): quem preencher outro campo no mesmo instante da leitura pode ser desfeito (janela de uma leitura e uma gravação).
 *
 * Limite conhecido: o aviso de entrada na etapa pode já ter disparado outras automações que olham a etapa (por exemplo o rastreio de «Agendado»). A guarda volta a etapa em segundos, mas não desfaz o que outra
 * automação fez nesse intervalo.
 */
import { logger } from './logger.js';
import { ATRIBUTO_ETAPA_ORIGEM, chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { camposQueFaltam, etapaExige, textoDeFalta } from './chatwoot-etapa-exige.js';
import { etapasDaConta, papelDaEtapa, type MapaDeEtapas } from './chatwoot-etapas.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { caixasDaAutomacao } from './chatwoot-unidades.js';
import { historicoSilencia } from './chatwoot-regua.js';

export const ID_TRAVA_ETAPA = 'chatwoot-trava-etapa';
/** Depois de subir, a guarda espera isto antes de agir. */
export const CARENCIA_DO_BOOT_MS = 60_000;
/**
 * A marca de sistema só vale se foi escrita há pouco. O tempo conta do instante da ESCRITA: o epoch DENTRO da marca contra o `updated_at` do aviso (a hora em que o Chatwoot gravou; o aviso
 * pode chegar depois, com a fila do Sidekiq cheia). Sem `updated_at` confiável no aviso não há como saber a hora da escrita: aí a conta é contra a hora em que o aviso CHEGOU, com folga maior (10 min).
 */
export const VALIDADE_DA_ORIGEM_MS = 120_000;
export const VALIDADE_DA_ORIGEM_SEM_HORA_MS = 600_000;
/** Quanto tempo uma mudança não tratada continua «a primeira» da cadeia. */
const VALIDADE_DA_CADEIA_MS = 2 * 60_000;
const SUBIU_EM = Date.now();

const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** O estado da chave PARA ESTA CAIXA: unidade E lista da caixa (`caixasDaAutomacao` já considera a lista). Caixa que não é de unidade, ou com a chave fora da lista dela: desligado. */
export function estadoDaTravaDeEtapa(slug: string, caixa: number, caixas: Readonly<Record<number, string>> = caixasDaAutomacao(ID_TRAVA_ETAPA)): Estado {
  if (!caixas[caixa]) return 'desligado';
  return estadoDaAutomacao(slug, ID_TRAVA_ETAPA, process.env.CHATWOOT_TRAVA_ETAPA_SLUGS);
}

export interface MudancaDeEtapa {
  conversa: number;
  caixa: number;
  slug: string;
  /** a etapa de antes, como a conta a escreve; '' = a conversa não tinha etapa */
  de: string;
  /** a etapa de agora, como a conta a escreve */
  para: string;
  /** os atributos da conversa NA HORA do aviso */
  atributos: Record<string, unknown>;
  /** os atributos da conversa ANTES da mudança (o `previous_value` do aviso; da PRIMEIRA mudança, numa cadeia); null = o aviso não trouxe */
  atributosAntes: Record<string, unknown> | null;
  /** o nosso código gravou esta etapa (a `etapa_origem` mudou junto, no mesmo aviso, para um valor diferente, não mais velho e escrito há pouco) */
  doSistema: boolean;
}

const ehObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * O aviso `conversation_updated` diz que a ETAPA da conversa mudou? Só então devolve a mudança; qualquer outro aviso (mensagem, etiqueta, outro campo, aviso sem `changed_attributes`) é null.
 * Conversa do histórico (etiqueta `historico` intacta) fica de fora, como no resolver.
 */
const epochDaOrigem = (v: unknown): number | null => {
  const m = typeof v === 'string' ? /^sistema:[a-z0-9-]*:(\d{12,14})-[0-9a-f]{6}$/.exec(v) : null;
  return m ? Number(m[1]) : null;
};

/**
 * A `etapa_origem` NOVA deste aviso é gravação do sistema? Sim quando: tem o formato `sistema:<quem>:<ms>-<6 hex>`; é DIFERENTE da de antes (se for igual, ninguém a mexeu: a tela da pessoa devolve a que estava lá);
 * não é mais VELHA que a de antes (uma tela desatualizada que devolve uma marca anterior); e foi escrita há pouco. Não exige «um segundo maior»: duas gravações do sistema no mesmo segundo (ou no mesmo
 * milissegundo, com sufixos diferentes) são as duas sistema. `escritaEm` = a hora da escrita pelo aviso (`updated_at`), quando o aviso a traz.
 */
export function origemEhDoSistema(v: unknown, ref: { agora: number; escritaEm?: number }, anterior?: unknown): boolean {
  const e = epochDaOrigem(v);
  if (e === null || v === anterior) return false;
  const a = epochDaOrigem(anterior);
  if (a !== null && e < a) return false;
  const quando = ref.escritaEm ?? ref.agora;
  const janela = ref.escritaEm === undefined ? VALIDADE_DA_ORIGEM_SEM_HORA_MS : VALIDADE_DA_ORIGEM_MS;
  const d = quando - e;
  return d <= janela && d >= -60_000;
}

/** O `updated_at` do aviso (segundos com fração, como o Chatwoot manda) em ms, ou undefined quando não é um instante confiável. */
const escritaDoAviso = (corpo: any): number | undefined => {
  const t = Number(corpo?.updated_at);
  return Number.isFinite(t) && t > 1_000_000_000 && t < 100_000_000_000 ? Math.round(t * 1000) : undefined;
};

export function mudancaDeEtapaDoAviso(corpo: any, caixas: Readonly<Record<number, string>> = caixasDaAutomacao(ID_TRAVA_ETAPA), agoraMs: number = Date.now()): MudancaDeEtapa | null {
  if (corpo?.event !== 'conversation_updated') return null;
  const conversa = Number(corpo?.id);
  const caixa = Number(corpo?.inbox_id);
  const slug = caixas[caixa];
  if (!Number.isInteger(conversa) || conversa <= 0 || !slug) return null;
  const cruas: unknown[] = Array.isArray(corpo?.changed_attributes) ? corpo.changed_attributes : ehObjeto(corpo?.changed_attributes) ? [corpo.changed_attributes] : [];
  const mudou = cruas.map((m) => (ehObjeto(m) ? m.custom_attributes : undefined)).find(ehObjeto);
  if (!mudou) return null;
  const antes = ehObjeto(mudou.previous_value) ? mudou.previous_value : {};
  const agora_ = ehObjeto(mudou.current_value) ? mudou.current_value : null;
  const para = typeof agora_?.etapa === 'string' ? agora_.etapa.trim() : '';
  const de = typeof antes.etapa === 'string' ? antes.etapa.trim() : '';
  if (!agora_ || !para || semAcento(de) === semAcento(para)) return null;
  if (historicoSilencia(corpo)) return null;
  const doSistema = origemEhDoSistema(agora_[ATRIBUTO_ETAPA_ORIGEM], { agora: agoraMs, escritaEm: escritaDoAviso(corpo) }, antes[ATRIBUTO_ETAPA_ORIGEM]);
  return { conversa, caixa, slug, de, para, atributos: agora_, atributosAntes: ehObjeto(mudou.previous_value) ? mudou.previous_value : null, doSistema };
}

export type Decisao =
  | { acao: 'ignorar'; motivo: 'do-sistema' | 'sem-exigencia' | 'em-regra' | 'sem-definicoes' }
  | { acao: 'sem-anterior'; falta: string[] }
  | { acao: 'desfazer'; voltarPara: string; falta: string[]; nota: string };

/**
 * A decisão, pura. `tem(chave)` = a conta define o campo (null = as definições não foram lidas); `doSistema` = o nosso código gravou esta etapa há pouco; `atributos` = os da conversa AGORA.
 * Ordem: do sistema → etapa que não exige nada → sem definições → está em regra → sem etapa anterior → desfazer.
 */
export function decidir(m: Pick<MudancaDeEtapa, 'de' | 'para'>, o: { mapa: MapaDeEtapas; tem: ((chave: string) => boolean) | null; doSistema: boolean; atributos: Record<string, unknown> }): Decisao {
  if (o.doSistema) return { acao: 'ignorar', motivo: 'do-sistema' };
  const papel = papelDaEtapa(o.mapa, m.para);
  if (!etapaExige(papel)) return { acao: 'ignorar', motivo: 'sem-exigencia' };
  if (!o.tem) return { acao: 'ignorar', motivo: 'sem-definicoes' };
  const falta = camposQueFaltam(papel, o.atributos, o.tem);
  if (!falta.length) return { acao: 'ignorar', motivo: 'em-regra' };
  if (!m.de) return { acao: 'sem-anterior', falta };
  return { acao: 'desfazer', voltarPara: m.de, falta, nota: `Etapa mantida em ${m.de}. ${textoDeFalta(m.para, falta)}` };
}

export interface PortasDaGuarda {
  conta: number;
  mapa: MapaDeEtapas;
  /** a conversa AGORA (`custom_attributes` inclusive) */
  conversa(id: number): Promise<{ custom_attributes?: Record<string, unknown> | null } | null>;
  /** as chaves dos atributos de conversa que a conta define; null = não deu para ler */
  definicoes(): Promise<ReadonlySet<string> | null>;
  /** grava o objeto INTEIRO (o Chatwoot troca todos os atributos) */
  gravarAtributos(id: number, atributos: Record<string, unknown>): Promise<void>;
  /** nota PRIVADA (a equipe vê, o paciente nunca) */
  nota(id: number, texto: string): Promise<void>;
  agora?(): number;
}

export type Resultado = 'ignorado' | 'em-regra' | 'seco' | 'desfeito' | 'sem-anterior' | 'mudou-de-novo' | 'ocupado' | 'freado' | 'nao-volta' | 'falhou';

/** Freio (Nygard): no máximo 3 voltas por conversa a cada 10 min. Mais que isso é alguém (pessoa teimosa ou outro sistema que escreve no Chatwoot por fora) brigando com a guarda: para de voltar e avisa no log. */
export const MAXIMO_DE_VOLTAS = 3;
export const JANELA_DAS_VOLTAS_MS = 10 * 60_000;
/** E um freio por CONTA: mais que isto em 10 min não é equipe, é uma importação em massa (script avulso roda em outro processo e o servidor não vê que a etapa foi gravada por ele): para e avisa. */
export const MAXIMO_DE_VOLTAS_POR_CONTA = 20;

/** Quantas conversas o freio lembra. Passou disso, saem só as mais antigas (10%), nunca o mapa inteiro (zerar o freio de todo mundo de uma vez). */
export const TETO_DO_FREIO = 5000;
/** Tira do começo do mapa (a ordem de inserção) os mais antigos, 10% do teto, quando ele passa do teto. */
export function aparaOsMaisAntigos<K, V>(mapa: Map<K, V>, teto: number): void {
  if (mapa.size <= teto) return;
  let tirar = Math.max(Math.floor(teto / 10), mapa.size - teto);
  for (const k of mapa.keys()) {
    if (tirar-- <= 0) break;
    mapa.delete(k);
  }
}

export interface MemoriaDaGuarda {
  ocupadas: Set<string>;
  /** os avisos que chegaram com a conversa ocupada, EM ORDEM (no máximo 10 por conversa) */
  pendentes: Map<string, MudancaDeEtapa[]>;
  /** a primeira mudança NÃO tratada de uma sequência (Frio → Agendado → Fechou): para onde voltar se a última também faltar dados */
  cadeia: Map<string, { de: string; para: string; ate: number; atributosAntes: Record<string, unknown> | null }>;
  /** instantes das últimas voltas, por conversa (para o freio) */
  voltas: Map<string, number[]>;
  /** instantes das últimas voltas, por conta */
  voltasPorConta: Map<number, number[]>;
}
export const novaMemoriaDaGuarda = (): MemoriaDaGuarda => ({ ocupadas: new Set(), pendentes: new Map(), cadeia: new Map(), voltas: new Map(), voltasPorConta: new Map() });

/** O estado da chave (a guarda é sempre `seco` ou `ligado`; `desligado` só aparece quando a chave foi desligada com um aviso esperando). Função = o estado de AGORA, relido a cada conferência. */
export type EstadoDaGuarda = Estado | (() => Estado);

/**
 * Aplica a guarda a UMA mudança de etapa. Nunca lança. Uma conversa por vez; os avisos que chegam com a conversa ocupada ficam guardados, em ordem, e são conferidos quando a conferência em andamento
 * termina (cada um com o estado ATUAL da chave: desligada no meio do caminho, não age).
 */
export async function aplicarGuarda(m: MudancaDeEtapa, estado: EstadoDaGuarda, p: PortasDaGuarda, mem: MemoriaDaGuarda = memoriaPadrao): Promise<Resultado> {
  const k = `${p.conta}:${m.conversa}`;
  if (mem.ocupadas.has(k)) {
    const fila = mem.pendentes.get(k) ?? [];
    fila.push(m);
    if (fila.length > 10) fila.shift();
    mem.pendentes.set(k, fila);
    return 'ocupado';
  }
  mem.ocupadas.add(k);
  let r: Resultado;
  try {
    r = await conferir(m, estado, p, mem, k);
  } catch (err) {
    logger.warn({ err: String(err), unit: m.slug, conversa: m.conversa }, 'trava-etapa: falhou (ignorado)');
    r = 'falhou';
  } finally {
    mem.ocupadas.delete(k);
  }
  const fila = mem.pendentes.get(k);
  const prox = fila?.shift();
  if (fila && !fila.length) mem.pendentes.delete(k);
  if (prox) return aplicarGuarda(prox, estado, p, mem); // o estado lido de novo manda: se nada mais vale, não faz nada
  return r;
}

async function conferir(m0: MudancaDeEtapa, estadoDaGuarda: EstadoDaGuarda, p: PortasDaGuarda, mem: MemoriaDaGuarda, k: string): Promise<Resultado> {
  const estado = typeof estadoDaGuarda === 'function' ? estadoDaGuarda() : estadoDaGuarda;
  if (estado === 'desligado') return 'ignorado'; // a chave foi desligada enquanto o aviso esperava
  const t0 = p.agora?.() ?? Date.now();
  // a cadeia: esta mudança parte da etapa em que a anterior (não tratada) parou? Então a «etapa de antes» que vale é a de ANTES DA PRIMEIRA
  const cad = mem.cadeia.get(k);
  mem.cadeia.delete(k);
  const m: MudancaDeEtapa = cad && cad.ate > t0 && !m0.doSistema && semAcento(cad.para) === semAcento(m0.de) ? { ...m0, de: cad.de, atributosAntes: cad.atributosAntes } : m0;
  const id = { unit: m.slug, conta: p.conta, conversa: m.conversa, de: m.de || null, para: m.para };
  // 1) o que não precisa de rede: gravação do nosso código e etapa que não exige nada
  const antes = decidir(m, { mapa: p.mapa, tem: () => true, doSistema: m.doSistema, atributos: m.atributos });
  if (antes.acao === 'ignorar' && (antes.motivo === 'do-sistema' || antes.motivo === 'sem-exigencia')) {
    if (antes.motivo === 'do-sistema') logger.info({ ...id }, 'trava-etapa: ignorado (a etapa foi gravada pelo nosso código)');
    return 'ignorado';
  }
  // 2) as definições dos campos da conta (sem elas a guarda não segura nada) e a conversa AGORA
  const defs = await p.definicoes();
  if (!defs) {
    logger.warn({ ...id }, 'trava-etapa: sem as definições dos campos, não confere');
    return 'ignorado';
  }
  const fresca = await p.conversa(m.conversa);
  const atributos = ehObjeto(fresca?.custom_attributes) ? fresca!.custom_attributes! : null;
  if (!atributos) return 'falhou';
  if (typeof atributos.etapa !== 'string' || semAcento(atributos.etapa) !== semAcento(m.para)) {
    logger.info({ ...id, agora: typeof atributos.etapa === 'string' ? atributos.etapa : null }, 'trava-etapa: a etapa já mudou de novo, nada a fazer neste aviso');
    // esta mudança estava sem os dados (pelos atributos DO AVISO)? Então é a primeira não tratada: a volta da próxima aponta para o `de` dela
    const d1 = decidir(m, { mapa: p.mapa, tem: (c) => defs.has(c), doSistema: m.doSistema, atributos: m.atributos });
    if (d1.acao === 'desfazer' || d1.acao === 'sem-anterior') mem.cadeia.set(k, { de: m.de, para: m.para, ate: t0 + VALIDADE_DA_CADEIA_MS, atributosAntes: m.atributosAntes });
    return 'mudou-de-novo';
  }
  const d = decidir(m, { mapa: p.mapa, tem: (c) => defs.has(c), doSistema: m.doSistema, atributos });
  if (d.acao === 'ignorar') {
    if (d.motivo === 'em-regra') logger.info({ ...id }, 'trava-etapa: a mudança já tem os dados');
    return d.motivo === 'em-regra' ? 'em-regra' : 'ignorado';
  }
  if (d.acao === 'sem-anterior') {
    logger.info({ ...id, falta: d.falta, estado }, 'trava-etapa: a conversa não tinha etapa antes; não desfaz (só registra)');
    return 'sem-anterior';
  }
  // 2b) o «Desfazer» do menu e a limpeza de campos de propósito: NÃO se volta para a etapa de antes quando a PESSOA apagou dado que ela tinha.
  // O «Desfazer» grava do navegador, sem marca: devolve a etapa de antes e limpa os campos novos. Frio sem motivo → o menu põe Agendado com os 4 campos → «Desfazer» devolve Frio sem os campos; voltar para Agendado produziria
  // um Agendado vazio. A regra (só ela): algum campo que a etapa de ANTES exige estava preenchido ANTES da mudança (o `previous_value` do aviso; o da PRIMEIRA mudança, numa cadeia) e está vazio AGORA → `nao-volta`.
  // Se a etapa de antes já estava incompleta antes da mudança (Sofia → Esperando humano sem qualificação, por exemplo), voltar é só devolver o que lá estava, sem inventar nada: volta como sempre.
  // Sem `previous_value` no aviso não dá para saber o que a pessoa apagou: onde a etapa de antes está incompleta com os atributos de agora, não volta (e diz o motivo).
  const papelDeAntes = papelDaEtapa(p.mapa, d.voltarPara);
  const temNaConta = (c: string): boolean => defs.has(c); // as definições da CONTA: campo que ela não tem não conta como apagado
  const faltaDeAgora = camposQueFaltam(papelDeAntes, atributos, temNaConta);
  if (faltaDeAgora.length) {
    if (!m.atributosAntes) {
      logger.info({ ...id, faltaDeAgora, estado }, 'trava-etapa: não voltaria (o aviso veio sem previous_value e a etapa de antes está incompleta; não dá para saber o que foi apagado)');
      return 'nao-volta';
    }
    const faltavaAntes = camposQueFaltam(papelDeAntes, m.atributosAntes, temNaConta);
    const apagados = faltaDeAgora.filter((c) => !faltavaAntes.includes(c));
    if (apagados.length) {
      logger.info({ ...id, apagados, estado }, 'trava-etapa: não voltaria (a pessoa apagou dado que a etapa de antes tinha: «Desfazer» ou limpeza de propósito)');
      return 'nao-volta';
    }
  }
  // 3) só no papel: decide e anota, não mexe na conversa
  if (estado === 'seco') {
    logger.info({ ...id, falta: d.falta }, 'trava-etapa: voltaria (só no papel, nada foi gravado)');
    return 'seco';
  }
  // 4a) o freio: a conversa já voltou MAXIMO_DE_VOLTAS vezes há pouco, quem muda a etapa não está lendo a nota (ou é outro sistema): deixa quieto e avisa
  const t = p.agora?.() ?? Date.now();
  const recentes = (mem.voltas.get(k) ?? []).filter((x) => t - x < JANELA_DAS_VOLTAS_MS);
  if (recentes.length >= MAXIMO_DE_VOLTAS) {
    mem.voltas.set(k, recentes);
    logger.warn({ ...id, falta: d.falta, voltas: recentes.length }, 'trava-etapa: FREADO, a conversa já voltou várias vezes em 10 min; não volta mais (alguém ou outro sistema está brigando com a guarda)');
    return 'freado';
  }
  const daConta = (mem.voltasPorConta.get(p.conta) ?? []).filter((x) => t - x < JANELA_DAS_VOLTAS_MS);
  if (daConta.length >= MAXIMO_DE_VOLTAS_POR_CONTA) {
    mem.voltasPorConta.set(p.conta, daConta);
    logger.warn({ ...id, falta: d.falta, voltasNaConta: daConta.length }, 'trava-etapa: FREADO NA CONTA, muitas voltas em 10 min (importação em massa ou outro sistema gravando etapa por fora?); não volta mais por enquanto');
    return 'freado';
  }
  // 4b) ligado: volta a etapa (o objeto inteiro lido agora) e deixa a nota. A volta passa por `chamar`, que a marca como gravação nossa (`etapa_origem`): o eco dela não é tratado de novo
  await p.gravarAtributos(m.conversa, { ...atributos, etapa: d.voltarPara });
  aparaOsMaisAntigos(mem.voltas, TETO_DO_FREIO);
  mem.voltas.set(k, [...recentes, t]);
  mem.voltasPorConta.set(p.conta, [...daConta, t]);
  try {
    await p.nota(m.conversa, d.nota);
  } catch (err) {
    logger.warn({ err: String(err), ...id }, 'trava-etapa: a etapa voltou, mas a nota não saiu');
  }
  logger.info({ ...id, falta: d.falta }, 'trava-etapa: etapa desfeita (faltava preencher)');
  return 'desfeito';
}

const memoriaPadrao = novaMemoriaDaGuarda();

// ── as portas de verdade ─────────────────────────────────────────────────────────────────────────

const VALIDADE_DAS_DEFINICOES_MS = 5 * 60_000;
const definicoesGuardadas = new Map<number, { ate: number; chaves: ReadonlySet<string> }>();

export function portasReaisDaGuarda(ctx: ContextoChatwoot, conta: number): PortasDaGuarda {
  return {
    conta,
    // getter: o mapa de AGORA (a configuração pode ser recarregada com o servidor no ar)
    get mapa() {
      return etapasDaConta(conta);
    },
    conversa: async (id) => (await chamar(ctx, 'GET', `conversations/${id}`, { origem: 'trava-etapa' })) as { custom_attributes?: Record<string, unknown> | null } | null,
    async definicoes() {
      const g = definicoesGuardadas.get(conta);
      if (g && g.ate > Date.now()) return g.chaves;
      try {
        const defs = (await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' }, origem: 'trava-etapa' })) as unknown;
        const lista = Array.isArray(defs) ? defs : [];
        const chaves = new Set(lista.map((d: any) => (typeof d?.attribute_key === 'string' ? d.attribute_key : '')).filter(Boolean));
        if (!chaves.size) return null; // lista vazia = leitura que não prova nada
        definicoesGuardadas.set(conta, { ate: Date.now() + VALIDADE_DAS_DEFINICOES_MS, chaves });
        return chaves;
      } catch (err) {
        logger.warn({ err: String(err), conta }, 'trava-etapa: não consegui ler as definições dos campos');
        return null;
      }
    },
    async gravarAtributos(id, atributos) {
      await chamar(ctx, 'POST', `conversations/${id}/custom_attributes`, { corpo: { custom_attributes: atributos }, origem: 'trava-etapa' });
    },
    async nota(id, texto) {
      await chamar(ctx, 'POST', `conversations/${id}/messages`, { corpo: { content: texto, private: true, message_type: 'outgoing' }, origem: 'trava-etapa' });
    },
  };
}

/** Só para os testes. */
export const esquecerAsDefinicoes = (): void => definicoesGuardadas.clear();

/**
 * O que o receptor de eventos do Chatwoot (`chatwoot-ia.ts`) chama a cada `conversation_updated`. Aviso que não é mudança de etapa de caixa com a chave ligada ou em seco volta na hora, sem rede.
 * Nunca lança.
 */
export async function naGuardaDeEtapa(corpo: any, conta: number, d: { portas?: PortasDaGuarda; mem?: MemoriaDaGuarda; /** as caixas em que a chave vale (caixa → unidade); sem isto, as da configuração carregada */ caixas?: Readonly<Record<number, string>>; /** o Chatwoot DA CONTA do evento (a do ambiente ou a da clínica de conta própria) */ contexto?: (conta: number) => ContextoChatwoot | null; /** só para teste */ agora?: number; subiuEm?: number } = {}): Promise<Resultado | null> {
  try {
    const agora = d.agora ?? Date.now();
    const m = mudancaDeEtapaDoAviso(corpo, d.caixas, agora);
    if (!m) return null;
    if (estadoDaTravaDeEtapa(m.slug, m.caixa, d.caixas) === 'desligado') return null;
    // rede de segurança de deploy: nos primeiros 60 s depois de subir a guarda não age
    if (agora - (d.subiuEm ?? SUBIU_EM) < CARENCIA_DO_BOOT_MS) {
      logger.info({ unit: m.slug, conta, conversa: m.conversa }, 'trava-etapa: o servidor acabou de subir, não confere este aviso');
      return null;
    }
    let portas = d.portas;
    if (!portas) {
      const ctx = d.contexto?.(conta) ?? null;
      if (!ctx) return null;
      portas = portasReaisDaGuarda(ctx, conta);
    }
    return await aplicarGuarda(m, () => estadoDaTravaDeEtapa(m.slug, m.caixa, d.caixas), portas, d.mem);
  } catch (err) {
    logger.warn({ err: String(err), conta }, 'trava-etapa: falha inesperada (ignorada)');
    return null;
  }
}
