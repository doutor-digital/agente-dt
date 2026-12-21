/**
 * ALARME DE NÚMERO CAÍDO (21/12/2026) — «alerta se o WhatsApp cair», a qualquer hora, com a clínica aberta ou fechada.
 *
 * Por que existe: em 18/12 18:41 o 0153 de Parauapebas (caixa 10, Kapso, coexistência) parou de entregar ao CRM e a Meta tirou o parceiro em 19/12 18:59. Ninguém do CRM soube por mais de 57 h:
 *  - o vigia de caixa (`caixa-vigia.ts`) só olha as caixas SEM lista de automações (o mapa das caixas sem lista) e a caixa 10 TEM lista (régua e rotinas); em 12 dias avisou 43 vezes, todas da caixa 3 (morta);
 *  - o silêncio dele só conta no horário de atendimento, e a saúde do número no Kapso só acorda no horário (a queda foi sexta à noite e o fim de semana vem fechado);
 *  - o vigia de canais abriu `meta:…:status` e só o Telegram do João soube.
 *
 * O QUE FAZ (a cada 5 min, 24 h por dia, em TODA caixa de WhatsApp oficial de unidade com a chave em seco/ligado — com ou sem lista de automações; histórico nunca):
 *  SINAL FORTE (o número caiu): o Kapso lista o número fora de CONNECTED, com recebimento desligado, sem listá-lo, ou a saúde dele reprova um teste de RECEBER (conexão, inscrição/verificação do
 *    webhook, ou qualquer outro teste que não seja o de ENVIO — `messaging_health`, nome de exibição em análise, não impede de receber). Sem detalhe nenhum e a saúde geral «unhealthy» também conta.
 *  SINAL FRACO (silêncio anormal, só com o Chatwoot): ZERO mensagem de paciente nas últimas 6 h cheias numa caixa que, nas MESMAS horas do MESMO dia da semana das últimas 4 semanas, recebia
 *    em média pelo menos 20 (30 quando só há 1 semana comparável: caixa nova). Vale a qualquer hora (a noite se compara com a noite, o domingo com os domingos, feriado nacional e a noite de 24/12 e 31/12 ficam de fora) e só
 *    vale se continuar verdadeiro 1 h depois (um balde isolado não avisa). Caixa sem tráfego nos últimos 14 dias nunca dispara por silêncio: só pelo Kapso.
 *    NÃO é silêncio (21/12): mensagem de paciente que já entrou na hora CORRENTE (a janela são as 6 h cheias; a hora que ainda está enchendo fica de fora dela, mas desmente o silêncio), nem o silêncio que
 *    uma queda FORTE já avisada explica (episódio forte aberto, ou fechado com a janela por cima, ou seja há menos de ~6 h): o «voltou» da queda não é seguido de um «silêncio incomum» das mesmas horas.
 *
 * UMA VEZ POR QUEDA: um aviso quando começa; lembrete a cada 12 h (só sinal forte, só caixa com tráfego nos últimos 14 dias, nunca de 22h às 7h); UM «voltou» quando o Kapso mostra o número de pé
 * de novo E já entrou mensagem depois do começo da queda (caixa sem tráfego recente: basta o Kapso). Queda que pisca (menos de 10 min) não vira «voltou». O estado fica em `vigia_alertas`
 * (chaves `numero-caido:<caixa>:forte` e `…:fraco`, a mesma tabela do vigia da rede e dos canais) e vale entre reinícios.
 *
 * O KAPSO (revisão do sênior no #849): a lista de números é por PÁGINA (`page`/`per_page`/`meta.total_pages`) e só «não lista mais» quando a lista veio COMPLETA e a saúde não respondeu; a saúde tem limite de
 * 60/min por projeto, dividido com o vigia de caixa: leituras espaçadas e, depois de um 429, em pausa (`kapso-saude-ritmo.ts`); no máximo `LEITURAS_POR_VARREDURA` por varredura, em fila circular. Leitura que
 * não saiu é «não leu», nunca «caiu» e nunca «voltou»: fonte não lida na varredura não fecha episódio (nem calado) e não prova a volta; o episódio fica como está até a próxima leitura.
 *
 * DESTINO: o Telegram do João e o WhatsApp do João (os dois, em paralelo; basta um receber). O GRUPO DA CLÍNICA fica atrás de três coisas JUNTAS, todas fora do ar hoje:
 *  `ALARME_NUMERO_GRUPO=1`, `ALARME_NUMERO_GRUPOS` (JSON slug → grupo) e o TEXTO (`ALARME_NUMERO_GRUPO_TEXTO`, e `…_VOLTOU`), que não tem versão padrão: o texto do grupo precisa do «pode mandar» do João.
 * O «voltou» só vai ao grupo que recebeu o «caiu»: o registro fica em `vigia_alertas` (chave `numero-caido-grupo:<slug>:<caixa>`, sem migration) e vale depois de reiniciar.
 *
 * CHAVE: `chatwoot-alarme-numero` por unidade (CHATWOOT_ALARME_NUMERO_SLUGS / tela do console). NASCE DESLIGADA e exige «só no papel» antes de ligar. «Só no papel» decide tudo, loga
 * «[SECO] avisaria…», não manda nada e não grava nada (estado só em memória). `ALARME_NUMERO=0` desliga o worker inteiro. Só LÊ (Kapso e Chatwoot); a única escrita é o estado do episódio, só ligado.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { avisarJoao, enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { ehFeriadoNacionalAgora } from './feriados.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { caixasOficiaisDePaciente } from './chatwoot-unidades.js';
import { contextoDaCaixa, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { marcarPulso } from './alarme-numero-pulso.js';
import { HORA_MS, configDoGrupo, destinoDoGrupo, ignoradas, kapsoReal, problemasDeReceber, serieDaCaixa, type ListaDeNumeros, type NumeroDoKapso, type Serie } from './caixa-vigia.js';
import { pedirVagaDaSaude, registrar429 } from './kapso-saude-ritmo.js';
import { cidadeDoNome, quandoCurto } from './caixa-vigia-envio.js';
import { duracao, emSilencioNoturno, type EstadoAlerta, type EstadoStore } from './vigia-rede.js';
import { criarStoreDoBanco, enviarAvisoDoVigia } from './vigia-rede-banco.js';

export const ID_ALARME = 'chatwoot-alarme-numero';
export const PREFIXO_DA_CHAVE = 'numero-caido:';
/** Dois episódios por caixa: a QUEDA (sinal forte, do Kapso) e o SILÊNCIO (sinal fraco, do Chatwoot). */
export const chaveDoEpisodio = (caixa: number, tipo: 'forte' | 'fraco'): string => `${PREFIXO_DA_CHAVE}${caixa}:${tipo}`;

export const estadoDoAlarme = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => estadoDaAutomacao(slug, ID_ALARME, env.CHATWOOT_ALARME_NUMERO_SLUGS);

// ── limiares (a calibragem com os dados reais de 22/10 a 21/12 está no PR) ───────────────────────────────────────────────
/** A varredura: 5 min. Uma queda de número é avisada em até 5 min depois que o Kapso a enxerga. */
export const VARREDURA_MS = 5 * 60_000;
/** Janela do silêncio: as 6 horas CHEIAS que já terminaram. */
export const HORAS_DA_JANELA = 6;
/** Semanas comparadas (o mesmo dia da semana e a mesma hora). */
export const SEMANAS = 4;
/** Média esperada na janela para o silêncio valer: 20 com 2+ semanas comparáveis; 30 com 1 só (caixa nova, base fraca). Com 20 a chance de zero por acaso é ~e^-20. */
export const ESPERADO_COM_BASE = 20;
export const ESPERADO_BASE_FRACA = 30;
/** A caixa «tem tráfego» se recebeu pelo menos isto nos últimos 14 dias. Sem isso (a caixa 3, parada desde 07/12) não há silêncio a cobrar nem lembrete a repetir. */
export const DIAS_DE_TRAFEGO = 14;
export const MINIMO_DE_TRAFEGO = 10;
/** Lembrete: no máximo a cada 12 h, nunca de 22h às 7h (Brasília). */
export const LEMBRETE_MS = 12 * HORA_MS;
/** O problema some e volta depois de mais que isto: é outra queda (aviso novo), não a mesma. */
export const RECORRENCIA_MS = 3 * HORA_MS;
/** Só dá o «voltou» depois de tanto tempo sem ver o problema (a saúde do Kapso pisca). */
export const FIRME_PARA_VOLTAR_MS = 10 * 60_000;
/** Varreduras seguidas sem ler uma fonte até avisar que o alarme está cego nela (12 × 5 min = 1 h). */
export const VARREDURAS_CEGAS = 12;
const HISTORICO_DIAS = SEMANAS * 7 + 1;
/** A sequência «sinal forte visto» só vale se a última leitura ruim foi há menos que isto (30 min = 6 varreduras): chave desligada e religada, ou leitura que sumiu por um tempo, recomeça a contagem. */
export const VALIDADE_DA_CONFIRMACAO_MS = 30 * 60_000;
/** Quantas leituras de SAÚDE por varredura, no máximo (o Kapso limita a 60/min por projeto, dividido com o vigia de caixa): a lista de números vem inteira de graça, a saúde é 1 chamada por caixa. */
export const LEITURAS_POR_VARREDURA = 100;
/** O sinal forte só abre a queda depois de visto em 2 varreduras seguidas (≥ 4 min): a saúde do Kapso pisca e ninguém acorda às 3h por um piscar. */
export const CONFIRMACAO_DO_FORTE_MS = 4 * 60_000;

// ── puro: o sinal forte (saúde do Kapso) ─────────────────────────────────────────────────────────────────────────────
/** Testes da saúde que NÃO impedem de receber: o de ENVIO (nome de exibição em análise, qualidade) não derruba nada. */
const TESTES_DE_ENVIO: ReadonlySet<string> = new Set(['messaging_health']);
/** Teste desconhecido que fala de ENVIO ou de cadastro (qualidade, nome de exibição, limite, modelo): não impede de receber e não é queda. */
const PARECE_DE_ENVIO = /(messag|quality|display|tier|limit|template|verification_status|business_verification)/i;

/**
 * O que a saúde e a lista do Kapso dizem que impede de RECEBER. Estende `problemasDeReceber` (que só conhece 3 testes pelo nome): QUALQUER outro teste reprovado também conta — a queda do 0153
 * veio como «unhealthy: missing permissions», sem o nome de nenhum dos 3. Sem testes detalhados, a saúde geral `unhealthy` conta. [] = de pé (ou sem leitura).
 */
export function problemasDoNumero(saude: unknown, n?: Pick<NumeroDoKapso, 'status' | 'recebimentoLigado'>): string[] {
  const p = problemasDeReceber(saude, n);
  const h = (saude ?? {}) as { checks?: Record<string, { passed?: unknown; message?: unknown }>; status?: unknown; overall_status?: unknown; healthy?: unknown };
  const checks = h.checks && typeof h.checks === 'object' ? h.checks : {};
  const conhecidos = new Set(['phone_number_connection', 'webhook_subscription', 'webhook_verified']);
  let achouTeste = false;
  for (const [nome, t] of Object.entries(checks)) {
    if (!t || typeof t !== 'object') continue;
    achouTeste = true; // a lista traz testes: se só os de ENVIO reprovam, a saúde geral «unhealthy» é do envio (nome de exibição em análise) e não conta
    if (TESTES_DE_ENVIO.has(nome) || (PARECE_DE_ENVIO.test(nome) && !/^webhook_/.test(nome))) continue;
    if (!conhecidos.has(nome) && t.passed === false) p.push(`teste «${nome}» da saúde do número reprovado${typeof t.message === 'string' && t.message.trim() ? ` (${t.message.trim().slice(0, 80)})` : ''}`);
  }
  const geral = String(h.status ?? h.overall_status ?? '').toLowerCase();
  if (!achouTeste && !p.length && (geral === 'unhealthy' || h.healthy === false)) p.push('saúde geral do número «unhealthy» no Kapso');
  return p.filter((v, i, l) => l.indexOf(v) === i);
}

// ── puro: o sinal fraco (silêncio anormal, 24 h) ─────────────────────────────────────────────────────────────────────

export interface DecisaoDoSilencio {
  /** `silencio` = zero na janela contra um esperado que não é pouco; `ok` = entrou mensagem; `pouco-esperado`; `sem-historico` (caixa nova demais); `feriado` (hora de feriado nacional na janela); `vespera` (a noite de 24/12 ou de 31/12 na janela) */
  veredito: 'silencio' | 'ok' | 'pouco-esperado' | 'sem-historico' | 'feriado' | 'vespera';
  observado: number;
  esperado: number;
  /** quantas semanas comparáveis (no mínimo, entre as horas da janela) sustentam o esperado */
  semanas: number;
  desde: number;
  ate: number;
}

/** O início da primeira hora com mensagem na série; antes disso a caixa nem existia (o relatório do Chatwoot traz balde com zero para esse passado, e ele não vale como «normal»). */
export function primeiraHoraComDado(serie: Serie): number | null {
  let m: number | null = null;
  for (const [t, v] of serie) if (v > 0 && (m === null || t < m)) m = t;
  return m;
}

/** O FIM (ms) da última hora com mensagem; null = a série não tem nenhuma. */
export function ultimaEntradaDaSerie(serie: Serie): number | null {
  let m: number | null = null;
  for (const [t, v] of serie) if (v > 0 && (m === null || t > m)) m = t;
  return m === null ? null : m + HORA_MS;
}

/** A NOITE (a partir das 17h) de 24/12 e de 31/12: o movimento despenca na véspera de Natal e de Ano Novo e a clínica fecha cedo. Tratada como feriado para o silêncio: nem avisa nem entra na média. */
export function ehVesperaAgora(d: Date, tz: string): boolean {
  const p = partesNoFuso(d, tz);
  return p.mes === 12 && (p.dia === 24 || p.dia === 31) && p.hora >= 17;
}

export const entradasNosUltimosDias = (serie: Serie, agora: number, dias = DIAS_DE_TRAFEGO): number => {
  let s = 0;
  for (const [t, v] of serie) if (t >= agora - dias * 24 * HORA_MS && t < agora) s += v;
  return s;
};

/** Entrou mensagem de paciente em algum balde que começou no fim da janela (`ate`) ou depois, até `agora` (a hora corrente)? Balde que começa depois de `agora` não existia ainda. */
export function entrouDepoisDaJanela(serie: Serie, ate: number, agora: number): boolean {
  for (const [t, v] of serie) if (v > 0 && t >= ate && t <= agora) return true;
  return false;
}

export function decidirSilencio(a: { serie: Serie; agora: number; tz: string; horas?: number; semanas?: number }): DecisaoDoSilencio {
  const horas = a.horas ?? HORAS_DA_JANELA;
  const semanas = a.semanas ?? SEMANAS;
  const ate = Math.floor(a.agora / HORA_MS) * HORA_MS;
  const desde = ate - horas * HORA_MS;
  const base = { desde, ate };
  const janela = Array.from({ length: horas }, (_, i) => desde + i * HORA_MS);
  if (janela.some((h) => ehFeriadoNacionalAgora(new Date(h), a.tz))) return { ...base, veredito: 'feriado', observado: 0, esperado: 0, semanas: 0 };
  if (janela.some((h) => ehVesperaAgora(new Date(h), a.tz))) return { ...base, veredito: 'vespera', observado: 0, esperado: 0, semanas: 0 };
  const observado = janela.reduce((s, h) => s + (a.serie.get(h) ?? 0), 0);
  if (observado > 0) return { ...base, veredito: 'ok', observado, esperado: 0, semanas: 0 };
  // a janela são as 6 h CHEIAS já terminadas; a hora CORRENTE (o balde que ainda está enchendo) fica de fora dela, mas uma mensagem de paciente que já entrou nela desmente o silêncio: foi o aviso falso de
  // 21/12 (o número voltou às 16:33, entraram 10 mensagens, e às 16:46 o alarme ainda dizia «zero nas últimas 6 h» olhando só 10h–16h, as horas em que ele estava caído)
  if (entrouDepoisDaJanela(a.serie, ate, a.agora)) return { ...base, veredito: 'ok', observado, esperado: 0, semanas: 0 };
  const primeira = primeiraHoraComDado(a.serie);
  if (primeira === null) return { ...base, veredito: 'sem-historico', observado, esperado: 0, semanas: 0 };
  let esperado = 0;
  let comparaveis = Infinity;
  for (const h of janela) {
    let soma = 0;
    let n = 0;
    for (let w = 1; w <= semanas; w++) {
      const t = h - w * 7 * 24 * HORA_MS; // o mesmo dia da semana e a mesma hora, w semanas antes
      if (t < primeira || !a.serie.has(t) || ehFeriadoNacionalAgora(new Date(t), a.tz) || ehVesperaAgora(new Date(t), a.tz)) continue; // antes de a caixa existir, sem dado, feriado ou véspera de Natal/Ano Novo: não é «normal»
      soma += a.serie.get(t) ?? 0;
      n++;
    }
    comparaveis = Math.min(comparaveis, n);
    esperado += n ? soma / n : 0;
  }
  if (comparaveis < 1) return { ...base, veredito: 'sem-historico', observado, esperado, semanas: 0 };
  const minimo = comparaveis >= 2 ? ESPERADO_COM_BASE : ESPERADO_BASE_FRACA;
  return { ...base, veredito: esperado >= minimo ? 'silencio' : 'pouco-esperado', observado, esperado, semanas: comparaveis };
}

/** Só vale o silêncio que continua verdadeiro 1 h depois: agora e uma hora atrás, os dois em «silencio». */
export function silencioConfirmado(a: { serie: Serie; agora: number; tz: string }): DecisaoDoSilencio {
  const d = decidirSilencio(a);
  if (d.veredito !== 'silencio') return d;
  const antes = decidirSilencio({ ...a, agora: a.agora - HORA_MS });
  return antes.veredito === 'silencio' ? d : { ...d, veredito: 'pouco-esperado' };
}

// ── puro: a decisão do episódio (uma queda = um aviso) ───────────────────────────────────────────────────────────────

export type Acao = 'novo' | 'lembrete' | 'voltou' | 'fechar-calado' | 'atualizar' | 'nada';

export function decidirEpisodio(a: {
  ativo: boolean;
  /** há sinal forte agora (só ele repete lembrete) */
  forte: boolean;
  /** o problema deste episódio está sendo VISTO agora (o sinal, não a persistência até a prova de volta): só ele justifica um aviso «caiu» */
  sinal: boolean;
  estado: EstadoAlerta | null;
  agora: number;
  /** a caixa tem tráfego nos últimos 14 dias (sem ele, sem lembrete) */
  viva: boolean;
  /** a prova de que voltou: Kapso de pé E mensagem entrando depois do começo (ou caixa sem tráfego recente) */
  comprovaVolta: boolean;
  /** a FONTE deste episódio foi lida nesta varredura (a saúde do Kapso para a queda, o relatório do Chatwoot para o silêncio)? Ausente = lida. Leitura que falhou não é «o sinal sumiu»: não fecha nada */
  leu?: boolean;
}): Acao {
  const { estado, agora } = a;
  const aberto = estado !== null && estado.resolvidoEm === null;
  if (!aberto) return a.ativo ? 'novo' : 'nada';
  if (a.ativo) {
    // abriu e o aviso não saiu: tenta de novo ENQUANTO o sinal continua; se o sinal sumiu (e a fonte foi LIDA), o João nunca soube e não há o que dizer («CAIU… Motivo: .» seria um aviso vazio): fecha calado
    // (sinal ausente por LEITURA que falhou — 429, a vez de outra caixa, Chatwoot fora — não é o sinal ter sumido: segura o episódio como está e tenta de novo na próxima varredura)
    if (estado.ultimoAvisoEm === null) return a.sinal ? 'novo' : a.leu === false ? 'nada' : 'fechar-calado';
    // sumiu por mais de 3 h e voltou: é OUTRA queda (o episódio velho ficou aberto sem prova de volta, por falta de mensagem de madrugada)
    if (agora - estado.ultimoVistoEm.getTime() > RECORRENCIA_MS) return a.sinal ? 'novo' : 'atualizar';
    const devido = agora - estado.ultimoAvisoEm.getTime() >= LEMBRETE_MS;
    return devido && a.forte && a.viva && !emSilencioNoturno(new Date(agora)) ? 'lembrete' : 'atualizar';
  }
  if (!a.comprovaVolta) return 'nada';
  if (agora - estado.ultimoVistoEm.getTime() < FIRME_PARA_VOLTAR_MS) return 'nada';
  return estado.ultimoAvisoEm === null ? 'fechar-calado' : 'voltou'; // nunca foi avisado: dizer «voltou» de algo que o João não soube é barulho
}

// ── textos (sem nome nem telefone de paciente; o telefone é o da CLÍNICA) ────────────────────────────────────────────

export interface DadosDoTexto {
  nomeDaUnidade: string;
  caixa: number;
  /** o número da clínica como o Kapso mostra */
  telefone: string | null;
  fuso: string;
  agora: number;
  /** o motivo, uma linha cada */
  motivos: readonly string[];
  /** fim da hora da última mensagem de paciente que entrou (ms) */
  ultimaEntrada: number | null;
  /** quando começou a queda (ms): o primeiro varrimento que a viu, ou o do episódio aberto */
  desde: number;
}

const rotulo = (d: DadosDoTexto): string => `${cidadeDoNome(d.nomeDaUnidade)} · caixa ${d.caixa}${d.telefone ? ` (${d.telefone})` : ''}`;
const ultima = (d: DadosDoTexto): string => (d.ultimaEntrada ? `\nÚltima mensagem de paciente que entrou: ${quandoCurto(d.ultimaEntrada - HORA_MS, d.agora, d.fuso)}.` : '');

export function textoDaQueda(d: DadosDoTexto, forte: boolean): string {
  if (!forte) {
    return `Doutor Digital · ${rotulo(d)}\n⚠️ Silêncio incomum no WhatsApp: nenhuma mensagem de paciente nas últimas ${HORAS_DA_JANELA} h, numa caixa que costuma receber mais a esta hora.\nO Kapso NÃO mostra o número caído; pode ser só movimento fraco.${ultima(d)}\n→ Se continuar, confira o número no Kapso e a campanha.`;
  }
  return `Doutor Digital · ${rotulo(d)}\n🚨 WhatsApp CAIU — mensagens de paciente podem não estar entrando no CRM, e a Sofia e os lembretes não saem por esse número.\nMotivo: ${d.motivos.join('; ')}.${ultima(d)}\n→ Conferir no Kapso. Reconectar exige o celular e o login do Facebook da clínica.`;
}

export function textoDoLembrete(d: DadosDoTexto): string {
  return `Doutor Digital · ${rotulo(d)}\n🔔 Continua FORA há ${duracao(d.agora - d.desde)}.\nMotivo: ${d.motivos.join('; ')}.${ultima(d)}`;
}

export function textoDoVoltou(d: DadosDoTexto, forte: boolean): string {
  if (!forte) return `Doutor Digital · ${rotulo(d)}\n✅ O silêncio acabou: voltou a entrar mensagem de paciente (ficou ${duracao(d.agora - d.desde)} sem nenhuma, desde ${quandoCurto(d.desde, d.agora, d.fuso)}).`;
  return `Doutor Digital · ${rotulo(d)}\n✅ Voltou ao normal: o Kapso mostra o número de pé e já entrou mensagem de paciente.\nFicou fora ${duracao(d.agora - d.desde)} (desde ${quandoCurto(d.desde, d.agora, d.fuso)}).`;
}

// ── o ciclo de uma caixa ──────────────────────────────────────────────────────────────────────────────────────────

/** A saúde do número respondeu 404: o Kapso não conhece este número (diferente de «não leu», que é erro, timeout ou 429). */
export const NUMERO_INEXISTENTE = Symbol('numero-inexistente-no-kapso');

/** O que o alarme enxerga do Kapso: a lista de números (uma leitura por varredura, todas as páginas) e a saúde crua de cada um (null = não deu para ler: erro, timeout ou 429 — nunca é queda). */
export interface PortaDoKapsoDoAlarme {
  lista(): Promise<ListaDeNumeros>;
  /** a saúde crua; null = não deu para ler (erro, timeout, 429 ou pausa); `NUMERO_INEXISTENTE` = 404 */
  saude(numero: string): Promise<unknown | typeof NUMERO_INEXISTENTE | null>;
}

export interface UnidadeDoAlarme {
  nome: string;
  fuso: string;
}

export interface DepsDoAlarme {
  estado(slug: string): Estado;
  ignorada(caixa: number, slug: string): boolean;
  unidade(slug: string): Promise<UnidadeDoAlarme | null>;
  /** a série horária de mensagens de paciente da caixa (com os baldes de zero); lança se o Chatwoot não respondeu. `fresca` = ignora o cache (há queda aberta: a prova de volta não pode esperar) */
  serie(caixa: number, agora: number, tz: string, fresca?: boolean): Promise<Serie>;
  kapso: PortaDoKapsoDoAlarme | null;
  /** a lista de números do Kapso lida NESTA varredura (vazia = não leu) */
  numerosDoKapso: Map<string, NumeroDoKapso>;
  /** a lista veio COMPLETA (todas as páginas, a contagem do Kapso batendo)? Só assim «não está na lista» prova alguma coisa */
  listaCompleta: boolean;
  /** esta caixa tem a vez de ler a SAÚDE nesta varredura (o limite do Kapso: ver `LEITURAS_POR_VARREDURA`)? Ausente = sempre */
  deveLerASaude?(caixa: number): boolean;
  /** o estado do episódio: no ligado o banco (`vigia_alertas`); no seco, memória (não grava nada) */
  store(modo: Estado): EstadoStore;
  /** manda ao João (Telegram e WhatsApp) e, se tudo estiver ligado, ao grupo da clínica; true = o João recebeu por ao menos um canal */
  enviar(a: { slug: string; caixa: number; texto: string; grupo: 'caiu' | 'voltou' | null }): Promise<boolean>;
  /** uma fonte ficou cega nesta caixa (ver `VARREDURAS_CEGAS`) */
  cegueira(caixa: number, fonte: 'kapso' | 'chatwoot', cega: boolean, modo: Estado): Promise<void>;
  agora(): number;
}

export type ResultadoDoAlarme = 'desligado' | 'sem-unidade' | 'sem-leitura' | 'ok' | 'seco' | 'avisou' | 'lembrou' | 'voltou' | 'nao-saiu' | 'fechou-calado';

export async function cicloDoAlarme(d: DepsDoAlarme, c: { caixa: number; slug: string; numero: string }): Promise<ResultadoDoAlarme> {
  const { caixa, slug, numero } = c;
  const modo = d.estado(slug);
  if (modo === 'desligado' || d.ignorada(caixa, slug)) {
    esquecerOForte(caixa); // desligar e religar a chave recomeça a contagem: uma leitura ruim de antes da pausa não pode virar «CAIU» sozinha
    return 'desligado';
  }
  const unit = await d.unidade(slug);
  if (!unit) {
    esquecerOForte(caixa);
    return 'sem-unidade';
  }
  const agora = d.agora();
  const tz = unit.fuso;

  // 1. SINAL FORTE: o Kapso
  const fortes: string[] = [];
  let leuKapso = false;
  let leuSaude = false;
  let telefone: string | null = null;
  if (d.kapso) {
    const info = d.numerosDoKapso.get(numero);
    // a lista respondeu, está COMPLETA e o número NÃO está nela: o Kapso o perdeu (offboarded). Lista vazia ou cortada = não leu: sem veredito.
    const foraDaLista = !info && d.listaCompleta && d.numerosDoKapso.size > 0;
    // o suspeito é lido FORA da vez: a saúde dele é a prova que falta
    const lerSaude = foraDaLista || (d.deveLerASaude?.(caixa) ?? true);
    const resposta = lerSaude ? await d.kapso.saude(numero) : null;
    const inexistente = resposta === NUMERO_INEXISTENTE;
    const saude = inexistente ? null : resposta;
    telefone = info?.telefone ?? null;
    leuSaude = saude !== null;
    leuKapso = leuSaude || d.numerosDoKapso.size > 0;
    if (saude !== null) fortes.push(...problemasDoNumero(saude, info));
    else if (info) fortes.push(...problemasDeReceber(null, info)); // a saúde não respondeu mas a lista disse o status
    // «não lista» só com a lista completa E o Kapso dizendo, na saúde, que não conhece o número (404): com a saúde respondendo 200 o número existe, esteja a lista como estiver; e leitura que
    // NÃO saiu (429, pausa, timeout, 5xx) é «não leu», nunca «sumiu»
    if (foraDaLista && inexistente) fortes.push('o Kapso não lista mais este número');
  }
  await d.cegueira(caixa, 'kapso', !leuKapso, modo);
  if (leuKapso) marcarPulso(slug, agora); // o vigia de caixa só cala a frase dele sobre a saúde enquanto o alarme está lendo o Kapso

  const store = d.store(modo);
  const todos = await store.listar();
  const algumaAberta = todos.some((e) => e.chave.startsWith(`${PREFIXO_DA_CHAVE}${caixa}:`) && e.resolvidoEm === null);

  // 2. SINAL FRACO: o silêncio, pelo Chatwoot
  let serie: Serie | null = null;
  try {
    serie = await d.serie(caixa, agora, tz, algumaAberta);
  } catch (err) {
    logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ALARME}: não consegui ler a série da caixa — sem veredito de silêncio e sem prova de volta`);
  }
  await d.cegueira(caixa, 'chatwoot', serie === null, modo);
  if (!leuKapso && serie === null) {
    esquecerOForte(caixa);
    return 'sem-leitura';
  }
  const viva = serie === null ? true : entradasNosUltimosDias(serie, agora) >= MINIMO_DE_TRAFEGO; // sem leitura, assume viva (lembra, não cala)
  let dec = serie !== null && viva ? silencioConfirmado({ serie, agora, tz }) : null;
  // a série sem episódio aberto vem do cache (até 10 min): antes de DIZER que há silêncio, relê fresca — uma mensagem que entrou depois da última leitura desmente o silêncio (a hora corrente muda a cada minuto).
  // Se a releitura falhar, não há veredito de silêncio (melhor calar que dar o aviso falso sobre uma série velha).
  if (dec?.veredito === 'silencio' && !algumaAberta && serie !== null) {
    try {
      serie = await d.serie(caixa, agora, tz, true);
      dec = silencioConfirmado({ serie, agora, tz });
    } catch (err) {
      logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ALARME}: não consegui reler a série fresca para confirmar o silêncio — sem veredito de silêncio nesta varredura`);
      dec = null;
    }
  }
  const forte = fortes.length > 0;
  const silencio = dec?.veredito === 'silencio';
  // o Kapso de pé: a saúde LIDA e sem problema (sem chave do Kapso, só o Chatwoot fala)
  const kapsoDePe = d.kapso === null || (leuSaude && !forte);

  // o sinal forte só vale depois de visto em 2 varreduras seguidas (a saúde do Kapso pisca). A sequência acaba com uma leitura BOA da saúde (ou com a chave desligada: ver acima);
  // sem leitura (429, vez de outra caixa) ela fica como está, mas só vale 30 min.
  if (forte) {
    const f = forteDesde.get(caixa);
    if (!f || agora - f.visto > VALIDADE_DA_CONFIRMACAO_MS) forteDesde.set(caixa, { desde: agora, visto: agora });
    else f.visto = agora;
  } else if (leuSaude) forteDesde.delete(caixa);
  const forteFirme = forte && agora - (forteDesde.get(caixa)?.desde ?? agora) >= CONFIRMACAO_DO_FORTE_MS;
  const resultados: ResultadoDoAlarme[] = [];
  // DOIS episódios por caixa, independentes: a QUEDA (sinal forte) e o SILÊNCIO (sinal fraco). Um silêncio que depois ganha a confirmação do Kapso vira um 2º aviso («agora o Kapso diz que caiu»);
  // o silêncio nunca abre enquanto a queda forte está ativa ou aberta (seria o mesmo problema dito duas vezes).
  // …nem enquanto a queda já avisada explica o silêncio: episódio FORTE aberto, ou fechado com a janela do silêncio por cima (fechado há menos de ~6 h). Depois do «voltou» as 6 h cheias ainda
  // têm as horas em que o número estava caído; o silêncio delas já foi dito pela queda (21/12: «voltou» às 16:41, «silêncio incomum» às 16:46).
  const forteAnterior = todos.find((e) => e.chave === chaveDoEpisodio(caixa, 'forte')) ?? null;
  const quedaExplicaOSilencio = (): boolean => {
    if (!forteAnterior) return false;
    // só a queda que o João SOUBE explica um silêncio (o aviso pode ter saído com o banco falhando ao marcar: vale a memória do processo, como no laço abaixo). Queda aberta que nunca foi avisada
    // (fonte ilegível, Evolution fora) não cala o silêncio de ninguém: o silêncio é a única coisa que o João saberia.
    const avisadaEm = forteAnterior.ultimoAvisoEm?.getTime() ?? avisosEnviados.get(forteAnterior.chave) ?? null;
    if (avisadaEm === null || avisadaEm < forteAnterior.abertoEm.getTime()) return false;
    if (forteAnterior.resolvidoEm === null) return true;
    const janelaDesde = (dec?.desde ?? Math.floor(agora / HORA_MS) * HORA_MS - HORAS_DA_JANELA * HORA_MS);
    return forteAnterior.resolvidoEm.getTime() > janelaDesde;
  };
  for (const tipo of ['forte', 'fraco'] as const) {
    const chave = chaveDoEpisodio(caixa, tipo);
    const doBanco = todos.find((e) => e.chave === chave) ?? null;
    // o aviso SAIU mas o banco falhou ao marcar: vale a memória do processo, senão ele repetia a cada varredura (5 min) até o banco voltar
    const naMemoria = avisosEnviados.get(chave);
    let estado = doBanco && doBanco.ultimoAvisoEm === null && naMemoria !== undefined && naMemoria >= doBanco.abertoEm.getTime() ? { ...doBanco, ultimoAvisoEm: new Date(naMemoria) } : doBanco;
    const aberto = estado !== null && estado.resolvidoEm === null;
    const doTipo = tipo === 'forte' ? forteFirme || (forte && aberto) : silencio && !forte && !quedaExplicaOSilencio();
    // entrou mensagem de paciente depois do começo da queda? (os baldes são de 1 h: vale a hora SEGUINTE à da abertura)
    const horaDaAbertura = estado !== null ? Math.floor(estado.abertoEm.getTime() / HORA_MS) * HORA_MS : null;
    const entrou = serie !== null && horaDaAbertura !== null && [...serie].some(([t, v]) => v > 0 && t > horaDaAbertura);
    // o problema CONTINUA até alguém provar o contrário: de madrugada o silêncio do Chatwoot some do veredito (o normal da noite é baixo) sem que nada tenha voltado — sem isto a queda
    // reabriria todo dia de manhã (os 43 avisos da caixa 3 em outro formato). Caixa sem tráfego recente nunca receberia essa prova: ali basta o Kapso.
    const persiste = aberto && viva && !entrou;
    const ativo = doTipo || persiste;
    // SEM FONTE para este tipo (o Kapso inteiro ilegível, ou o Chatwoot): nada foi visto, mas também nada provou que o problema passou. Sem isto, uma caixa SEM tráfego (que não persiste)
    // com o Kapso ilegível por mais de 3 h veria a MESMA queda como «outra» (o relógio da recorrência) e avisaria de novo.
    const semFonte = tipo === 'forte' ? !leuKapso : serie === null;
    if (aberto && semFonte && !ativo) {
      await store.visto(chave, new Date(agora));
      estado = { ...estado!, ultimoVistoEm: new Date(agora) };
    }
    const comprovaVolta = kapsoDePe && (tipo === 'forte' || !silencio) && serie !== null && (entrou || (!viva && tipo === 'forte' && d.kapso !== null));
    // a fonte do episódio foi lida? (a saúde do número para a queda; o relatório do Chatwoot para o silêncio) — sem leitura, a ausência do sinal não prova nada
    const leu = tipo === 'forte' ? leuSaude : serie !== null;
    const acao = decidirEpisodio({ ativo, forte: tipo === 'forte' && forte, sinal: doTipo, estado, agora, viva, comprovaVolta, leu });
    if (acao === 'nada') continue;

    const motivos = tipo === 'forte' ? fortes : [`zero mensagem de paciente nas últimas ${HORAS_DA_JANELA} h (o normal nesse horário é ~${Math.round(dec?.esperado ?? 0)})`];
    const dados = (desde: number): DadosDoTexto => ({ nomeDaUnidade: unit.nome, caixa, telefone, fuso: tz, agora, motivos, ultimaEntrada: serie ? ultimaEntradaDaSerie(serie) : null, desde });
    const abertoEm = estado?.abertoEm.getTime() ?? agora;
    if (acao === 'atualizar') {
      await store.visto(chave, new Date(agora));
      continue;
    }
    if (acao === 'fechar-calado') {
      await store.fechar(chave, new Date(agora));
      resultados.push('fechou-calado');
      continue;
    }

    let texto: string;
    let grupo: 'caiu' | 'voltou' | null = null;
    if (acao === 'novo') {
      texto = textoDaQueda(dados(agora), tipo === 'forte');
      grupo = tipo === 'forte' ? 'caiu' : null; // o silêncio é sinal fraco: nunca vai ao grupo da clínica
    } else if (acao === 'lembrete') {
      texto = textoDoLembrete(dados(abertoEm));
    } else {
      texto = textoDoVoltou(dados(abertoEm), tipo === 'forte');
      grupo = tipo === 'forte' ? 'voltou' : null;
    }
    if (modo === 'seco') logger.info({ slug, caixa, acao, tipo }, `${ID_ALARME}: [SECO] avisaria o João${grupo ? ' (e o grupo da clínica, se ligado)' : ''}: ${texto.replace(/\n/g, ' | ')}`);

    // o estado muda SÓ no que deu certo: aviso que não saiu é tentado de novo na próxima varredura (5 min)
    if (acao === 'novo' && (!aberto || estado!.ultimoAvisoEm !== null)) await store.abrir(chave, new Date(agora), new Date(agora)); // reabre: ciclo novo
    if (acao === 'novo' || acao === 'lembrete') await store.visto(chave, new Date(agora));
    const saiu = modo === 'seco' ? true : await d.enviar({ slug, caixa, texto, grupo });
    if (!saiu) {
      logger.warn({ slug, caixa, acao, tipo }, `${ID_ALARME}: o aviso NÃO saiu (nem Telegram nem WhatsApp do João) — tento na próxima varredura`);
      resultados.push('nao-saiu');
      continue;
    }
    avisosEnviados.set(chave, agora);
    if (acao === 'voltou') await store.fechar(chave, new Date(agora));
    else await store.avisou(chave, new Date(agora), acao === 'lembrete');
    logger.info({ slug, caixa, acao, tipo }, `${ID_ALARME}: ${modo === 'seco' ? '[SECO] ' : ''}${acao} (${tipo})`);
    resultados.push(modo === 'seco' ? 'seco' : acao === 'voltou' ? 'voltou' : acao === 'lembrete' ? 'lembrou' : 'avisou');
  }
  return resultados.find((r) => r === 'nao-saiu') ?? resultados[0] ?? 'ok';
}

// ── o que toca o Kapso, o banco, o João e o grupo ────────────────────────────────────────────────────────────────────

const KAPSO = 'https://api.kapso.ai/platform/v1';

export function kapsoDoAlarme(chave: string, buscar: typeof fetch = fetch): PortaDoKapsoDoAlarme {
  const base = kapsoReal(chave, buscar);
  const mascara = (err: unknown) => String(err).split(chave).join('***');
  return {
    lista: () => base.lista(),
    async saude(numero) {
      try {
        // o limite do Kapso (60/min por projeto, dividido com o vigia de caixa) fica em `kapso-saude-ritmo.ts`: espera a vez e, depois de um 429, ninguém lê até passar. Não leu ≠ caiu.
        if (!(await pedirVagaDaSaude())) return null;
        const r = await buscar(`${KAPSO}/whatsapp/phone_numbers/${encodeURIComponent(numero)}/health`, { headers: { 'X-API-Key': chave, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
        if (r.status === 429) registrar429(r.headers?.get?.('Retry-After'));
        if (r.status === 404) return NUMERO_INEXISTENTE;
        if (!r.ok) throw new Error(`Kapso respondeu ${r.status} na saúde do número`);
        return (await r.json()) as unknown;
      } catch (err) {
        logger.warn({ err: mascara(err) }, `${ID_ALARME}: não consegui ler a saúde do número no Kapso`);
        return null;
      }
    },
  };
}

/** O estado do episódio só em memória: o «só no papel» não grava nada (mas decide o mesmo, uma vez por queda, nos logs). */
export function criarStoreEmMemoria(): EstadoStore {
  const m = new Map<string, EstadoAlerta>();
  return {
    async listar() {
      return [...m.values()];
    },
    async abrir(chave, abertoEm, vistoEm) {
      m.set(chave, { chave, abertoEm, ultimoVistoEm: vistoEm, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null });
    },
    async visto(chave, vistoEm) {
      const e = m.get(chave);
      if (e && e.resolvidoEm === null) e.ultimoVistoEm = vistoEm;
    },
    async avisou(chave, quando, lembrete) {
      const e = m.get(chave);
      if (e) {
        e.ultimoAvisoEm = quando;
        if (lembrete) e.lembretes++;
      }
    },
    async fechar(chave, quando) {
      const e = m.get(chave);
      if (e && e.resolvidoEm === null) e.resolvidoEm = quando;
    },
  };
}

/** O grupo da clínica: ligado SÓ com `ALARME_NUMERO_GRUPO=1` + o grupo da unidade em `ALARME_NUMERO_GRUPOS` + o TEXTO em `ALARME_NUMERO_GRUPO_TEXTO[_VOLTOU]` (sem texto padrão: precisa do «pode mandar» do João). */
export function textoDoGrupo(tipo: 'caiu' | 'voltou', d: { unidade: string; cidade: string; caixa: number }, env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.ALARME_NUMERO_GRUPO !== '1') return null;
  const bruto = String((tipo === 'caiu' ? env.ALARME_NUMERO_GRUPO_TEXTO : env.ALARME_NUMERO_GRUPO_TEXTO_VOLTOU) ?? '').trim();
  if (!bruto) return null;
  return bruto.replace(/\{cidade\}/g, d.cidade).replace(/\{unidade\}/g, d.unidade).replace(/\{caixa\}/g, String(d.caixa));
}

export async function enviarOAlarme(
  a: { slug: string; caixa: number; texto: string; grupo: 'caiu' | 'voltou' | null; nomeDaUnidade?: string },
  env: NodeJS.ProcessEnv = process.env,
  deps: { telegram?: (t: string) => Promise<boolean>; whatsapp?: (t: string, chave: string) => Promise<boolean>; grupo?: typeof enviarPelaEvolutionComResultado; store?: EstadoStore } = {},
): Promise<boolean> {
  const telegram = deps.telegram ?? ((t: string) => enviarAvisoDoVigia(t));
  const whatsapp = deps.whatsapp ?? ((t: string, chave: string) => avisarJoao(t, chave, 0));
  const chave = `${ID_ALARME}:${a.caixa}`; // estável: o mapa de `avisarJoao` não cresce a cada aviso (e o intervalo 0 não segura nada)
  const [t, w] = await Promise.all([telegram(a.texto).catch(() => false), whatsapp(a.texto, chave).catch(() => false)]);
  const joao = t || w;
  if (!joao) return false; // o João não recebeu por canal nenhum: nada de grupo (o aviso inteiro é tentado de novo)
  if (a.grupo) {
    const store = deps.store ?? criarStoreDoBanco();
    // o «voltou» só vai ao grupo que soube da queda (o registro fica em `vigia_alertas` e vale depois de reiniciar): grupo que nunca viu o «caiu» não recebe um «voltou» solto
    const base = textoDoGrupo(a.grupo, { unidade: a.nomeDaUnidade ?? a.slug, cidade: cidadeDoNome(a.nomeDaUnidade ?? a.slug), caixa: a.caixa }, env);
    // SÓ o destino do alarme (`ALARME_NUMERO_GRUPOS`): sem ele cairia no padrão do vigia de caixa (`CAIXA_VIGIA_DESTINOS`) e o aviso iria ao grupo sem ninguém ter ligado o grupo do alarme
    const jid = destinoDoGrupo(a.slug, env.ALARME_NUMERO_GRUPOS ?? '');
    const cfg = configDoGrupo(env);
    const texto = base && jid && cfg && a.grupo === 'voltou' && !(await grupoSoubeDaQueda(store, a.slug, a.caixa)) ? null : base;
    if (texto && jid && cfg) {
      // queda NOVA: o registro da queda anterior (que pode ter ficado aberto, sem «voltou») não vale para esta — se este «caiu» não chegar ao grupo, o «voltou» também não vai
      if (a.grupo === 'caiu') await anotarGrupo(store, a.slug, a.caixa, false);
      // melhor esforço: o João é o canal garantido; o que a Evolution responder fica no log (sem retentativa: o aviso do grupo não pode virar metralhadora)
      const r = await (deps.grupo ?? enviarPelaEvolutionComResultado)({ ...cfg, numero: jid, texto });
      if (r === 'ok' || r === 'incerto') await anotarGrupo(store, a.slug, a.caixa, a.grupo === 'caiu');
      else logger.warn({ slug: a.slug, caixa: a.caixa, resultado: r }, `${ID_ALARME}: o grupo da clínica não aceitou o aviso (o João recebeu)`);
    } else if (texto) logger.warn({ slug: a.slug }, `${ID_ALARME}: grupo ligado mas falta o destino da unidade (ALARME_NUMERO_GRUPOS) ou a Evolution — só o João recebeu`);
  }
  return true;
}

/** O grupo desta caixa recebeu o «caiu» e ainda não o «voltou»? Memória primeiro; depois o banco (reiniciou o processo). Banco fora = não sabe (sem «voltou» solto). */
async function grupoSoubeDaQueda(store: EstadoStore, slug: string, caixa: number): Promise<boolean> {
  const marca = `${slug}:${caixa}`;
  if (gruposAvisados.has(marca)) return true;
  try {
    const e = (await store.listar()).find((x) => x.chave === chaveDoGrupo(slug, caixa));
    const soube = !!e && e.resolvidoEm === null && e.ultimoAvisoEm !== null;
    if (soube) gruposAvisados.add(marca);
    return soube;
  } catch (err) {
    logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ALARME}: não consegui ler se o grupo soube da queda — sem «voltou» ao grupo`);
    return false;
  }
}

async function anotarGrupo(store: EstadoStore, slug: string, caixa: number, caiu: boolean): Promise<void> {
  const marca = `${slug}:${caixa}`;
  if (caiu) gruposAvisados.add(marca);
  else gruposAvisados.delete(marca);
  try {
    const agora = new Date();
    if (caiu) {
      await store.abrir(chaveDoGrupo(slug, caixa), agora, agora);
      await store.avisou(chaveDoGrupo(slug, caixa), agora, false);
    } else await store.fechar(chaveDoGrupo(slug, caixa), agora);
  } catch (err) {
    logger.warn({ slug, caixa, err: String(err).slice(0, 200) }, `${ID_ALARME}: não consegui gravar que o grupo foi avisado (vale a memória do processo)`);
  }
}

const cegas = new Map<string, number>();
const avisosEnviados = new Map<string, number>();
/** quando cada caixa foi vista com sinal forte pela 1ª vez nesta sequência de varreduras (a confirmação de 2 varreduras) e quando foi a última vez */
const forteDesde = new Map<number, { desde: number; visto: number }>();
/** A caixa saiu do alarme (chave desligada, caixa ignorada, aposentada pelo número repetido, unidade sumida, nada lido): a sequência do sinal forte recomeça quando voltar. */
export function esquecerOForte(caixa: number): void {
  forteDesde.delete(caixa);
}
/** quedas cujo aviso JÁ foi ao grupo da clínica (cópia em memória do que está em `vigia_alertas`, chave `numero-caido-grupo:<slug>:<caixa>`) */
const gruposAvisados = new Set<string>();
export const chaveDoGrupo = (slug: string, caixa: number): string => `numero-caido-grupo:${slug}:${caixa}`;
const seriesLidas = new Map<number, { em: number; serie: Serie }>();
const CACHE_DA_SERIE_MS = 10 * 60_000;
export function esquecerAsCegueiras(): void {
  cegas.clear();
  avisosEnviados.clear();
  forteDesde.clear();
  gruposAvisados.clear();
  seriesLidas.clear();
}

export function depsReais(ctx: ContextoChatwoot, kapso: PortaDoKapsoDoAlarme | null, lista: ListaDeNumeros, env: NodeJS.ProcessEnv = process.env, deveLerASaude?: (caixa: number) => boolean): DepsDoAlarme {
  const nomes = new Map<string, string>();
  const reais: DepsDoAlarme = {
    estado: (slug) => estadoDoAlarme(slug, env),
    ignorada: (caixa, slug) => {
      const i = ignoradas(env);
      return i.caixas.has(caixa) || i.unidades.has(slug);
    },
    unidade: async (slug) => {
      const u = await prisma.unit.findUnique({ where: { slug }, select: { name: true, businessHoursTimezone: true, spineTimezone: true } });
      if (u) nomes.set(slug, u.name);
      return u ? { nome: u.name, fuso: fusoDaUnidade(u) } : null;
    },
    serie: async (caixa, agora, tz, fresca) => {
      const guardada = seriesLidas.get(caixa);
      if (!fresca && guardada && agora - guardada.em < CACHE_DA_SERIE_MS) return guardada.serie; // o relatório de 29 dias é pesado e o balde é de 1 h: não precisa de 5 em 5 min
      const c = contextoDaCaixa(ctx, caixa);
      if (!c) throw new Error('a caixa não tem conta do Chatwoot válida');
      const serie = await serieDaCaixa(c, caixa, agora, tz, HISTORICO_DIAS);
      seriesLidas.set(caixa, { em: agora, serie });
      return serie;
    },
    kapso,
    numerosDoKapso: lista.numeros,
    listaCompleta: lista.completa,
    deveLerASaude,
    store: (modo) => (modo === 'ligado' ? criarStoreDoBanco() : memoriaDoSeco),
    enviar: (a) => enviarOAlarme({ ...a, nomeDaUnidade: nomes.get(a.slug) }, env),
    cegueira: async (caixa, fonte, cega, modo) => {
      const chave = `${caixa}:${fonte}`;
      if (!cega) {
        cegas.delete(chave);
        return;
      }
      const n = (cegas.get(chave) ?? 0) + 1;
      cegas.set(chave, n);
      if (n !== VARREDURAS_CEGAS) return; // avisa UMA vez ao completar 1 h; só volta a avisar se voltar a enxergar e cegar de novo
      const onde = fonte === 'kapso' ? 'o Kapso (KAPSO_API_KEY ou a API dele)' : 'o relatório do Chatwoot (token da conta ou a API de relatórios)';
      const perde = fonte === 'kapso' ? 'não vejo o número cair' : 'não vejo o silêncio nem a prova de que voltou';
      logger.error({ caixa, fonte }, `${ID_ALARME}: CEGO — ${n} varreduras seguidas sem ler ${onde} na caixa ${caixa}`);
      if (modo === 'ligado') await avisarJoao(`⚠️ Alarme de número caído cego na caixa ${caixa}: há 1 h não consigo ler ${onde}. Enquanto isso ${perde}. Confira o acesso.`, `${ID_ALARME}-cego:${caixa}:${fonte}`, 12 * HORA_MS);
    },
    agora: () => Date.now(),
  };
  return reais;
}
const memoriaDoSeco = criarStoreEmMemoria();

// ── o worker ──────────────────────────────────────────────────────────────────────────────────────────────────────

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/**
 * Quais caixas o alarme vigia. Ignorada (CAIXA_VIGIA_IGNORAR: caixa aposentada, unidade cancelada) e desligada saem PRIMEIRO; só depois duas caixas da MESMA unidade no MESMO número do Kapso
 * (a de baixo herdou o da unidade) viram uma — a primeira que sobrou —, para não avisar em dobro. Na ordem inversa, uma caixa aposentada e ignorada «ganhava» o número e deixava sem vigia a caixa nova.
 * `esquecer` = as que ficaram de fora: a contagem do sinal forte delas recomeça quando voltarem.
 */
export function escolherCaixas<T extends { caixa: number; slug: string; numero: string }>(todas: readonly T[], env: NodeJS.ProcessEnv = process.env): { vigiar: T[]; esquecer: number[] } {
  const ign = ignoradas(env);
  const vistos = new Set<string>();
  const vigiar: T[] = [];
  const esquecer: number[] = [];
  for (const c of todas) {
    const fora = estadoDoAlarme(c.slug, env) === 'desligado' || ign.caixas.has(c.caixa) || ign.unidades.has(c.slug);
    const repetida = !fora && vistos.has(`${c.slug}:${c.numero}`);
    if (fora || repetida) {
      esquecer.push(c.caixa);
      continue;
    }
    vistos.add(`${c.slug}:${c.numero}`);
    vigiar.push(c);
  }
  return { vigiar, esquecer };
}

/**
 * A vez de ler a SAÚDE (1 chamada por caixa; o Kapso limita a 60/min por projeto, dividido com o vigia de caixa): no máximo `max` por varredura. As caixas SUSPEITAS (sinal forte visto,
 * esperando a confirmação) entram sempre; o resto roda em fila circular (o cursor é a última caixa lida), de modo que toda caixa é lida de novo em ceil(N/max) varreduras. Com N ≤ max, todas, sempre.
 */
export function escolherLeituras(caixas: readonly number[], max: number, depoisDe: number, suspeitas: ReadonlySet<number> = new Set()): { ler: Set<number>; cursor: number } {
  if (caixas.length <= max) return { ler: new Set(caixas), cursor: 0 };
  const ordenadas = [...caixas].sort((x, y) => x - y);
  // as suspeitas ficam com no máximo METADE das vagas: com mais suspeitas que vagas, as outras rodam na fila junto com o resto (ninguém fica sem leitura para sempre)
  const ler = new Set(ordenadas.filter((c) => suspeitas.has(c)).slice(0, Math.max(1, Math.floor(max / 2))));
  const fila = ordenadas.filter((c) => !ler.has(c));
  const vagas = Math.min(Math.max(0, max - ler.size), fila.length);
  // o cursor é a ÚLTIMA caixa lida (não uma posição): quando as suspeitas entram e saem da fila, a próxima a ser lida continua sendo a seguinte a ela
  const achada = fila.findIndex((c) => c > depoisDe);
  const inicio = achada === -1 ? 0 : achada;
  let ultima = depoisDe;
  for (let i = 0; i < vagas; i++) {
    ultima = fila[(inicio + i) % fila.length]!;
    ler.add(ultima);
  }
  return { ler, cursor: ultima };
}

/** `ALARME_NUMERO_LEITURAS` (1 a 1000): quantas saúdes por varredura. Padrão `LEITURAS_POR_VARREDURA`. */
export function leiturasPorVarredura(env: NodeJS.ProcessEnv = process.env): number {
  const n = Math.floor(Number(env.ALARME_NUMERO_LEITURAS));
  return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : LEITURAS_POR_VARREDURA;
}

let cursorDaFila = 0;

/** Uma varredura: lê a lista do Kapso UMA vez (todas as páginas) e passa por toda caixa oficial das unidades com a chave em seco/ligada. Nunca lança. */
export async function varrerAlarme(ctx: ContextoChatwoot, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const { vigiar: caixas, esquecer } = escolherCaixas(caixasOficiaisDePaciente(), env);
    for (const caixa of esquecer) esquecerOForte(caixa);
    if (!caixas.length) return;
    const chave = (env.KAPSO_API_KEY ?? '').trim();
    const kapso = chave ? kapsoDoAlarme(chave) : null;
    if (!kapso) logger.warn(`${ID_ALARME}: sem KAPSO_API_KEY — só o silêncio (Chatwoot) vigia; o número caído não é visto`);
    const lista = kapso ? await kapso.lista() : { numeros: new Map<string, NumeroDoKapso>(), completa: false };
    const vez = escolherLeituras(caixas.map((c) => c.caixa), leiturasPorVarredura(env), cursorDaFila, new Set(forteDesde.keys()));
    cursorDaFila = vez.cursor;
    const reais = depsReais(ctx, kapso, lista, env, (caixa) => vez.ler.has(caixa));
    for (const c of caixas) {
      try {
        const r = await cicloDoAlarme(reais, c);
        if (r !== 'desligado' && r !== 'ok') logger.info({ slug: c.slug, caixa: c.caixa, resultado: r }, `${ID_ALARME}: ciclo`);
      } catch (err) {
        logger.warn({ slug: c.slug, caixa: c.caixa, err: String(err).slice(0, 300) }, `${ID_ALARME}: ciclo falhou — tento no próximo`);
      }
    }
  } catch (err) {
    logger.warn({ err: String(err).slice(0, 300) }, `${ID_ALARME}: varredura falhou`);
  } finally {
    rodando = false;
  }
}

export function startAlarmeDeNumero(ctx: ContextoChatwoot | null, env: NodeJS.ProcessEnv = process.env): void {
  if (timer) return;
  if (env.ALARME_NUMERO === '0') {
    logger.info(`${ID_ALARME}: desligado por ALARME_NUMERO=0`);
    return;
  }
  if (!ctx?.conta) {
    logger.info(`${ID_ALARME}: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe`);
    return;
  }
  primeira = setTimeout(() => void varrerAlarme(ctx, env), 2 * 60_000);
  timer = setInterval(() => void varrerAlarme(ctx, env), VARREDURA_MS);
  logger.info(`${ID_ALARME}: worker iniciado`);
}

export function stopAlarmeDeNumero(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
