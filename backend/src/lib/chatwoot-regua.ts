/**
 * A RÉGUA do Kommo de Parauapebas, no Chatwoot (pedido do João, 12/11/2026): "as automações iguais às da Kommo, tudo que der,
 * em seco primeiro". Aqui mora SÓ a decisão (pura, sem rede nem banco): dada uma conversa, o que o worker já viu dela e a hora,
 * quais mensagens da régua estão na hora. Quem fala com o Chatwoot e com o banco é `chatwoot-regua-worker.ts`.
 *
 * Como cada regra é decidida:
 *  - Regra de DATA (consulta, sessão, alta, retorno, retomar em): o alvo sai do campo da conversa (data + hora, em UTC-3).
 *  - Regra de ENTRADA (perdido há 48 h, etapa nova, etiqueta nova): o Chatwoot não guarda "desde quando", então o worker anota
 *    a 1ª vez que viu aquele valor (`Visto`). O que já estava lá na partida do worker é marcado `inicial` e NUNCA dispara regra
 *    de entrada: sem isso, o 1º ciclo mandaria "reengajamento" a todo o estoque de perdidos de uma vez.
 *  - ATRASO MÁXIMO: regra "X h antes" vale até 2 h depois do alvo (e nunca depois da própria consulta); regra "depois"/em horário
 *    fixo vale até 12 h depois. Passou: não manda (vira só uma linha de log), para não disparar atrasado em massa depois de uma queda.
 *  - JANELA: só entre 08:00 e 20:00 de Belém (UTC-3), segunda a sábado. Fora dela espera — dentro do atraso máximo.
 *  - NUNCA REPETE: a `chave` amarra a ocorrência (a consulta, o `desde` da etapa…). Remarcou → chave nova → avisa de novo.
 *  - Campo faltando no texto → não manda; o seco deixa UMA nota dizendo o que falta (por chave).
 */
import { pediuParaNaoReceber, temNaoContatar } from './nao-contatar.js';
import { ETIQUETAS_NAO_LEAD_GENERICA, temEtiquetaNaoLead } from './nao-lead.js';
import { TEXTOS_PARAU } from './chatwoot-regua-textos.js';
import { datasDaCopia } from './chatwoot-cartao-unico-copia.js';
import { detectarPromessa } from './prometeu-sem-marcar.js';
import { pediuParaSair } from './campanha/metricas.js';
import { recusaCurta } from './pediu-para-parar.js';
import { ehEncerramento } from './encerramento.js';
import { camposDeCopia, origensDaCopia } from './chatwoot-cartao-unico-copia.js';
import { SEMENTE_PARAUAPEBAS, ehUsuarioCelular } from './chatwoot-unidades.js';
// Caixa→unidade, caixas de nuvem/histórico, gerente: agora vêm da configuração por unidade (`chatwoot-unidades.ts`, tabela
// `unit_chatwoot`); os nomes e o formato antigos continuam aqui para quem já importava deles daqui.
export { CAIXAS_REGUA, CAIXAS_CLOUD, CAIXAS_HISTORICO, GERENTE_DA_CAIXA } from './chatwoot-unidades.js';
import { padraoMin } from './robos-tempo.js';
import { ehMolde, nomeParaGravar, papelDaEtapa, papelDaEtapaDoTratamento, papeisDosAtributos, type MapaDeEtapas } from './chatwoot-etapas.js';
import { ehMensagemDeEspera } from './crm-demora/marca.js';
import { janelaDaRegra, janelaEstaAberta, proximaAberturaDa, REGRAS_QUE_NAO_ESPERAM, tipoDaRegra, type JanelasDaRegua } from './chatwoot-regua-janela.js';
import { aniversarioCala, ehEncerramentoDeAntes, ehNaoPerturbar, escadaDePerdidoCala, roboComercialCala, roboDeEsperaCala, type PoliticaDeMotivos } from './motivos-canonicos.js';

export const ID_REGUA = 'chatwoot-regua';
/** O idioma em que os 33 templates `parau_*` foram criados na Meta (o mesmo das outras unidades). */
export const IDIOMA_TEMPLATE = 'pt_BR';
/**
 * Janela de 24 h do WhatsApp: conta da ÚLTIMA mensagem RECEBIDA do paciente (a mesma conta do Chatwoot, `MessageWindowService`).
 * Folga de 15 min: o ciclo roda a cada 10 min e o Chatwoot manda depois, em segundo plano; no limite é melhor o template (vale sempre)
 * do que um texto que o Chatwoot marca como falhou ao chegar a hora.
 */
export const JANELA_24H_MS = 24 * 3600_000;
export const FOLGA_DA_JANELA_MS = 15 * 60_000;
/*
 * CAIXAS_REGUA / CAIXAS_CLOUD / CAIXAS_HISTORICO (re-exportadas acima): quem é de quem mora em `unit_chatwoot_caixa`.
 * - CAIXAS_CLOUD: canal WhatsApp Cloud (oficial, via Kapso): fora da janela de 24 h só vai TEMPLATE aprovado; a Evolution não tem janela.
 * - CAIXAS_HISTORICO (13/11/2026): o histórico antigo do app do celular de Parauapebas, importado do Kapso, mora na caixa 4 (canal API,
 *   que não envia nada). Funil e Hoje não leem estas caixas; régua, Sofia e agenda também não (não estão em CAIXAS_REGUA).
 */

/**
 * UNIFICAÇÃO (pedido do João, 13/11/2026: "o histórico é pra subir no zap oficial, unificar"): as conversas da caixa de histórico
 * passam para a caixa do WhatsApp oficial com a etiqueta `historico` e a data real da última mensagem. Enquanto ninguém mexe
 * nelas, são ARQUIVO: ficam fora da régua, da agenda, do rastreio de conversões, do Hoje e das telas de gestão; no funil e em
 * Oportunidades só entram se tiverem etapa. Quando o paciente escreve (ou alguém responde), a atividade passa do corte e ela
 * volta a ser uma conversa como qualquer outra (na 1ª vez que a régua a vê, o estado antigo é ponto de partida, não disparo).
 */
export const ETIQUETA_HISTORICO = 'historico';
/** 14/11/2026 00:00 em Belém: toda conversa do histórico tem a última mensagem antes disso. */
export const CORTE_DO_HISTORICO_MS = Date.parse('2026-11-14T03:00:00Z');
/** Situações da consulta que mantêm a conversa viva: de pé (a régua manda os lembretes) ou recém-encerrada (falta, pós-atendimento, decisão). Desmarcado e vazio não. */
const SITUACOES_QUE_TIRAM_DO_ARQUIVO: ReadonlySet<string> = new Set(['Agendado', 'Confirmado', 'Remarcado', 'Atendido', 'Não compareceu']);
/** Depois de quantos dias da consulta a conversa do histórico volta a ser arquivo (as sequências da régua vão até 30 dias). */
export const DIAS_DA_CONSULTA_VIVA = 35;
/** Os atributos que a importação da Kommo (ops/crm-historico-kommo) põe na conversa que CRIA: o id do cartão e o instante (epoch, segundos) da gravação. */
export const KOMMO_LEAD_ID = 'kommo_lead_id';
export const KOMMO_IMPORTADO_EM = 'kommo_importado_em';
/** `true` = o cartão estava ABERTO na Kommo quando foi importado (Ganho/Perdido/Alta = `false`). */
export const KOMMO_ABERTO = 'kommo_aberto';
/** Os eventos do CAPI (AddToCart, InitiateCheckout, Purchase) que o estado importado já alcançava: o importador os grava; o CAPI nunca os manda. */
export const KOMMO_CAPI_INICIAL = 'kommo_capi_inicial';

/** A conversa foi criada pela importação da Kommo e leva o instante da gravação (sem ele não dá para saber se alguém mexeu depois). */
export function importadaDaKommo(raw: any): boolean {
  const ad = raw?.additional_attributes;
  const lead = ad?.[KOMMO_LEAD_ID];
  const em = Number(ad?.[KOMMO_IMPORTADO_EM]);
  return lead !== undefined && lead !== null && String(lead) !== '' && Number.isFinite(em) && em > 0;
}

/**
 * Conversa da Kommo que NINGUÉM mexeu desde a importação: continua resolvida e a última atividade não passou do instante da gravação. Basta o paciente
 * escrever (a caixa tem a trava de conversa única: a mensagem cai nesta conversa e a reabre), a equipe responder ou alguém reabrir, e ela deixa de valer
 * como arquivo — a marca não é «arquivo para sempre».
 */
function intactaDesdeAImportacao(raw: any): boolean {
  if (raw?.status !== 'resolved') return false;
  // alguns avisos do Chatwoot não trazem `last_activity_at` (só `timestamp`); sem nenhum dos dois não dá para provar que ninguém mexeu: vale como mexida
  const t = Number(raw?.last_activity_at ?? raw?.timestamp) * 1000;
  const importadaEm = Number(raw?.additional_attributes?.[KOMMO_IMPORTADO_EM]) * 1000;
  return Number.isFinite(t) && t > 0 && t <= importadaEm;
}

/** As situações em que a consulta marcada AINDA VAI acontecer: as únicas que fazem a conversa da Kommo nascer viva (o exportador usa a mesma lista). */
export const SITUACOES_DE_CONSULTA_DE_PE: ReadonlySet<string> = new Set(['Agendado', 'Confirmado', 'Remarcado']);

/** Consulta de pé: a de hoje em diante (Belém) ou de até `diasAtras` dias atrás, com uma das `situacoes` (padrão: Agendado/Confirmado/Remarcado/Atendido/Não compareceu). */
function consultaDePe(raw: any, agora: Date, diasAtras: number = DIAS_DA_CONSULTA_VIVA, situacoes: ReadonlySet<string> = SITUACOES_QUE_TIRAM_DO_ARQUIVO): boolean {
  const a = raw?.custom_attributes;
  const dia = lerData(a?.data_consulta);
  const hoje = lerData(diaEmBelem(agora));
  if (!dia || !hoje) return false;
  return dia.iso >= somarDias(hoje, -diasAtras).iso && situacoes.has(str(a?.situacao_consulta));
}

/**
 * Paciente com consulta marcada não é arquivo, mesmo parado: a consulta de hoje em diante (Belém) ou de até 35 dias atrás, com situação
 * Agendado/Confirmado/Remarcado/Atendido/Não compareceu. É paciente vivo: a régua manda véspera/dia/preparo e depois falta,
 * pós-atendimento e decisão, e a agenda pode gravar Atendido/Não compareceu. Desmarcado, sem situação ou consulta mais velha: arquivo.
 * O que ela já mostra segue «inicial» na 1ª vista (etiqueta `historico`, ver `atualizarVistos`), e as sequências que olham para trás
 * (falta 48 h, pós-atendimento, decisão) só valem para consulta do dia em que a régua a viu pela 1ª vez em diante (ver `candidatos`).
 */
export function ehArquivo(raw: any, agora: Date = new Date()): boolean {
  const etiquetas: unknown[] = Array.isArray(raw?.labels) ? raw.labels : [];
  if (!etiquetas.some((e) => String(e) === ETIQUETA_HISTORICO)) return false;
  // Histórico do Instagram/Messenger (importação de 19/11/2026, ops/crm-historico-social): a conversa importada leva
  // `additional_attributes.meta_conversation_id`. Enquanto estiver RESOLVIDA é SEMPRE arquivo, mesmo com última mensagem depois de 14/11 — a pessoa
  // que escreve de novo abre outra conversa (a caixa não trava em conversa única), então esta não "volta a viver" e não aparece no funil como lead
  // novo. Se alguém a REABRIU (status diferente de resolved), é trabalho da equipe: segue a regra de sempre (atividade depois do corte = viva).
  const ad = raw?.additional_attributes;
  if (typeof ad?.meta_conversation_id === 'string' && ad.meta_conversation_id !== '' && raw?.status === 'resolved') return true;
  // Histórico da KOMMO (importação de Timbó, ops/crm-historico-kommo): a caixa do WhatsApp TRAVA em conversa única, então a próxima mensagem do paciente
  // cai nesta mesma conversa. É arquivo SÓ enquanto ninguém mexeu depois da importação; mexeu (paciente voltou, equipe respondeu, alguém reabriu), é uma
  // conversa como qualquer outra — régua, agenda, CAPI, telas e o aviso de demora a enxergam. O corte de 14/11 abaixo é de Parauapebas (as datas importadas
  // de Timbó são recentes e o tirariam do arquivo todas de uma vez): aqui vale o instante da importação. A consulta de pé (cartão ABERTO — AGENDADO, NÃO COMPARECEU remarcado… — com
  // consulta de HOJE em diante; a dos últimos 35 dias e as etapas Perdido/Fechou/Alta nascem arquivo e acordam quando o paciente fala) mantém a conversa VIVA desde o nascimento: o paciente recebe os lembretes do CRM.
  if (importadaDaKommo(raw)) return intactaDesdeAImportacao(raw) && !(raw.additional_attributes[KOMMO_ABERTO] === true && consultaDePe(raw, agora, 0, SITUACOES_DE_CONSULTA_DE_PE));
  const t = Number(raw?.last_activity_at) * 1000;
  if (Number.isFinite(t) && t > 0 && t >= CORTE_DO_HISTORICO_MS) return false;
  return !consultaDePe(raw, agora);
}

/**
 * O rótulo `historico` SILENCIA o aviso de demora e a etiqueta `falta-etapa` (a conversa não é de um paciente a atender). Na conversa da Kommo o rótulo
 * só silencia enquanto NINGUÉM mexeu depois da importação (resolvida e sem atividade nova): o paciente que voltou é atendido como qualquer outro. A consulta de
 * pé NÃO tira esse silêncio (ela decide só a régua, a agenda e as telas: `ehArquivo`) — a equipe nunca tocou na conversa, não há paciente esperando. Nas demais
 * (Parauapebas, Instagram/Messenger) vale o rótulo, como sempre valeu.
 */
export function historicoSilencia(raw: any): boolean {
  const etiquetas: unknown[] = Array.isArray(raw?.labels) ? raw.labels : [];
  if (!etiquetas.some((e) => String(e) === ETIQUETA_HISTORICO)) return false;
  return importadaDaKommo(raw) ? intactaDesdeAImportacao(raw) : true;
}
/**
 * Conversa do histórico do WhatsApp copiado da Kapso na virada (`ops/historico-kapso-crm`): é a marca `meta_conversation_id = 'kapso:<telefone>'` que o importador grava.
 * Sozinha diz só de onde a conversa veio; quem precisa saber se ela segue arquivada combina com `ehArquivo`.
 */
export function vemDoHistoricoDaKapso(raw: any): boolean {
  const marca: unknown = raw?.additional_attributes?.meta_conversation_id;
  return typeof marca === 'string' && marca.startsWith('kapso:');
}
/** Histórico da Kapso que segue arquivado (resolvido, com a etiqueta `historico`): ninguém age nele nem o escolhe como «a conversa do paciente». */
export function ehHistoricoArquivadoDaKapso(raw: any, agora: Date = new Date()): boolean {
  return vemDoHistoricoDaKapso(raw) && ehArquivo(raw, agora);
}
/**
 * Histórico da Kapso em que ninguém mexeu desde a importação: sem atividade depois da última mensagem copiada (`kapso_hist_ate`, epoch em segundos, gravado pelo importador).
 * Só este prova que «dali para trás é tudo histórico»: etiquetar, atribuir ou resolver em massa gera atividade e sobe a conversa para o topo da lista.
 */
export function historicoDaKapsoIntocado(raw: any, agora: Date = new Date()): boolean {
  const ate = Number(raw?.additional_attributes?.kapso_hist_ate);
  const atividade = Number(raw?.last_activity_at);
  return ehHistoricoArquivadoDaKapso(raw, agora) && ate > 0 && atividade > 0 && atividade <= ate;
}
/** Arquivo que mesmo assim vale no funil: tem etapa (a do Kommo, gravada na unificação). */
export function arquivoComEtapa(raw: any, agora: Date = new Date()): boolean {
  const etapa = raw?.custom_attributes?.etapa;
  return ehArquivo(raw, agora) && typeof etapa === 'string' && etapa.trim() !== '';
}
/* GERENTE_DA_CAIXA (re-exportada acima): caixa → agente gerente (lead quente parado vai para ela; decisão 26 do João). Parauapebas: Cleia (id 4). */
/**
 * O usuário "📱 Celular da unidade": autor das mensagens que a equipe manda pelo celular (o Evolution usa o token dele). LEGADO: o valor de
 * Parauapebas; o código novo pergunta `ehUsuarioCelular(id, slug)` (cada unidade tem o seu usuário, na configuração).
 * @deprecated comparar com ela vale só para Parauapebas.
 */
export const USUARIO_CELULAR = SEMENTE_PARAUAPEBAS.usuarioCelularId as number;
export const ETIQUETA_CELULAR = 'respondeu-pelo-celular';
/** O contato do bot do Evolution (não é paciente). */
export const TELEFONE_BOT_EVOLUTION = '+123456';

const HORA = 3600_000;
const DIA = 24 * HORA;
export const ATRASO_MAX_ANTES_MS = 2 * HORA;
export const ATRASO_MAX_DEPOIS_MS = 12 * HORA;
/** Fuso fixo da unidade (Pará não tem horário de verão). */
const UTC_MENOS_3 = 3 * HORA;
/** Consulta sem hora: nas regras "depois" ela conta como meio-dia. */
const HORA_PADRAO_DEPOIS = 12;
/** Perdida só entra na lista se acabou de expirar (para o log não repetir a mesma a cada ciclo). */
export const JANELA_DO_LOG_PERDIDA_MS = 25 * 60_000;
/** Sufixo da regra quando o que se registra é "faltou campo" (não a mensagem). */
export const SUFIXO_FALTA = '!falta';

// ── tipos ──────────────────────────────────────────────────────────────────────────────────────────

export interface MensagemResumo {
  saida: boolean;
  privada: boolean;
  autorId: number | null;
  /** 'user' (agente do Chatwoot), 'contact', 'agent_bot'… */
  autorTipo: string | null;
  criadaEm: Date;
  /** mensagem MANDADA PELA RÉGUA (marca `content_attributes.regua`): não conta como «a equipe respondeu» */
  daRegua?: boolean;
  /** o eco do celular da unidade (a equipe respondeu pelo aparelho): o Chatwoot o entrega SEM remetente e com `content_attributes.external_echo` — é gente da equipe */
  eco?: boolean;
  /** o texto (até 300 caracteres), quando a listagem o traz: o alerta de «sem resposta» não chama agradecimento de pergunta */
  texto?: string;
}

/** O que o banco sabe da conversa e a listagem do Chatwoot não: as falas da Sofia e o que ela fez nas últimas 24 h. */
export interface FatosDaConversa {
  falasDaSofia: Array<{ texto: string; em: Date }>;
  eventos: Array<{ tipo: string; detalhe: string | null; em: Date }>;
}

export interface ConversaRegua {
  id: number;
  nome: string;
  etiquetas: string[];
  attrs: Record<string, unknown>;
  criadaEm: Date;
  /** nome do agente atribuído à conversa (assignee), se houver */
  atendente: string | null;
  /** QUANDO cada campo copiado mudou na origem (`cartao_unico_em`, ISO): sem data = estado antigo da 1ª junção, que nunca gera evento no CAPI */
  quandoDaCopiaDoCartaoUnico?: Record<string, string>;
  ultima: MensagemResumo | null;
  /** telefone do contato (`+55…`), para conferir cartão ativo no Kommo antes de falar com o paciente */
  telefone?: string;
  /** só preenchido pelo worker quando a automação que precisa deles está ligada ou no papel */
  fatos?: FatosDaConversa;
  /** AAAA-MM-DD do aniversário (de hoje ou dos 3 dias anteriores) confirmado pela franquia com casamento seguro; null/ausente = não */
  aniversarioEm?: string | null;
  /** o contato (para conferir o pedido de SAIR em todas as conversas dele) */
  contatoId?: number | null;
  /** prioridade da conversa na listagem (`urgent`, `high`…): o alerta não rebaixa uma urgente */
  prioridade?: string | null;
  /**
   * Quando o PACIENTE escreveu por último (a mensagem DELE, nunca a da régua), lido do histórico pelo worker. `null` = nunca escreveu; ausente = o worker não leu
   * (vale a última pública da listagem, se for dele). É a âncora do ex-lead e do «paciente respondeu» das escadas.
   */
  pacienteEscreveuEm?: Date | null;
  /**
   * Quando a EQUIPE HUMANA falou por último (mensagem pública de uma pessoa, nunca a da régua nem a de espera), lido do histórico pelo worker. `null` = nunca;
   * ausente = o worker não leu (vale a última pública da listagem, se for de uma pessoa). Encerra as escadas de esquecidos mesmo que a régua fale depois.
   */
  equipeFalouEm?: Date | null;
  /**
   * Conversa criada pela importação da Kommo: os eventos do CAPI que o estado VINDO DA KOMMO já alcança (gravados pelo importador no momento de importar:
   * `additional_attributes.kommo_capi_inicial`). O CAPI os trata como «inicial» para sempre — determinístico, sem depender de marca, de ciclo nem de cópia do servidor.
   * Ausente = conversa que não é da Kommo (ou importada sem a lista): vale a regra de sempre (etiqueta `historico`).
   */
  kommoCapiInicial?: string[];
  /**
   * Os campos do cartão que esta conversa RECEBEU por cópia do cartão único (`chatwoot-cartao-unico`) e que ainda têm o valor copiado (`cartao_unico_copiou`). O CAPI não manda evento nascido
   * deles (o evento já nasceu na outra conversa da pessoa). Ausente = nenhum.
   */
  camposDeCopiaDoCartaoUnico?: string[];
  /** de QUAL conversa da pessoa veio cada um desses campos (`cartao_unico_de`): o CAPI usa na exceção «a origem nunca vai poder mandar» */
  origemDaCopiaDoCartaoUnico?: Record<string, number>;
}

/** A 1ª vez que o worker viu a conversa com este valor neste campo. */
export interface Visto {
  valor: string;
  desde: Date;
  /** já estava assim quando o worker passou a olhar: não vale como "entrou agora" */
  inicial: boolean;
}
export type Vistos = ReadonlyMap<string, Visto>;

export interface Memoria {
  vistos: Vistos;
  /** `regra|chave` já registrados (mensagem ou nota de campo faltando) */
  feitos: ReadonlySet<string>;
  /** quantas reativações da rotina (30/60/90) este contato já recebeu NA VIDA (o histórico de `feitos` é de 130 dias): ao chegar no limite, para */
  reativacoes?: number;
  /** `regra|chave` que REALMENTE foram mandados (modo ligado; o seco só registra): é o que vale para «o mesmo modelo não sai duas vezes»; sem ele, vale `feitos` */
  mandados?: ReadonlySet<string>;
  /** quando cada `regra|chave` foi registrado (o worker lê do banco): exige 24 h entre um degrau e o anterior e conta os 30 dias das sequências */
  feitosEm?: ReadonlyMap<string, Date>;
}

export interface DadosDaUnidade {
  nome: string;
  pixKey: string | null;
  /** valor da consulta com pagamento antecipado, em reais */
  valorAntecipado: number | null;
  /** valor da consulta paga no dia, em reais (o portão `chatwoot-um-cerebro` só deixa a Sofia citar os valores que estão nos dados da unidade) */
  valorNoDia?: number | null;
  /** os textos dos modelos COM os dados desta unidade (`textosDoSlug`); sem isto vale `TEXTOS_PARAU` (Parauapebas, como sempre) */
  textos?: Readonly<Record<string, string>>;
  /** prefixo dos modelos desta unidade na Meta ("parau_"); sem isto o nome na Meta é o nome base */
  prefixoModelos?: string;
  /** prefixo curto dos modelos criados pela Kapso («imp_»), quando a unidade tem (`dadosModelos.prefixoMetaCurto`); o nome real vem de `nomeDoModeloAprovado` */
  prefixoMetaCurto?: string;
  /**
   * Unidade que NÃO recebe pagamento antecipado (`unidadeSemAntecipado`: Timbó, só paga no dia). Nela a régua nunca cobra Pix: `prepagamento` e
   * `prepagamento-pendente` não saem, mesmo que alguém tenha marcado «Pagamento antecipado» na conversa (ou que a marca tenha vindo de uma importação).
   * Ausente = como sempre (Parauapebas e as demais).
   */
  semAntecipado?: boolean;
  /** as janelas de envio desta unidade (serviço × follow-up, no fuso dela): o worker e a prévia as põem em `AjustesDaRegua.janelas`. Ausente = a janela de sempre. */
  janelas?: JanelasDaRegua;
}

/** As regras que COBRAM um Pix (a chave, o valor «com pagamento antecipado»): nunca saem em unidade sem antecipado. */
export const REGRAS_DE_COBRANCA: ReadonlySet<string> = new Set(['prepagamento', 'prepagamento-pendente']);

/**
 * Regras INTERNAS: no Kommo são robôs que não falam com o paciente (criam tarefa, põem etiqueta, mudam etapa). Aqui viram nota
 * privada para a equipe + a ação, nunca mensagem pública.
 */
export type AcaoInterna = 'quente-parado' | 'sem-resposta' | 'pendencia-fechou' | 'alerta-sem-resposta' | 'prometeu-sem-marcar' | 'agendamento-perdido';
export const DESCRICAO_INTERNA: Readonly<Record<AcaoInterna, string>> = {
  'quente-parado': '⚠️ Lead QUENTE parado há 3 h — priorize! (prioridade → urgente e a conversa vai para a gerente)',
  'sem-resposta':
    'Paciente sem responder há 24 h: etiqueta «sem-resposta», motivo do não agendamento = «Não interagiu» e etapa → Perdido.',
  'pendencia-fechou': 'Etapa «Fechou», mas «Fechou tratamento» está desmarcado: corrigir a conversa (etiqueta «pendente-de-revisao»).',
  'alerta-sem-resposta': '⏰ Paciente sem resposta: ninguém respondeu a última mensagem dele. Responda agora (prioridade → alta).',
  'prometeu-sem-marcar': '⚠️ A Sofia disse que a consulta estava marcada, mas não há consulta marcada: ligue para o paciente e marque.',
  'agendamento-perdido': '⚠️ A Sofia ofereceu horários e a consulta não foi marcada: vale retomar antes que esfrie.',
};

export interface Disparo {
  regra: string;
  chave: string;
  /** nome do modelo no Kommo (rastreio); regra interna = `interna:<ação>` */
  modelo: string;
  /** texto pronto; null quando falta campo */
  texto: string | null;
  /** valores de {{1}}, {{2}}… do template de mesmo nome na Meta (já limpos); null quando falta campo */
  variaveis: string[] | null;
  faltando: string[];
  alvo: Date;
  /** presente = regra interna (nota privada + ação, nunca mensagem ao paciente) */
  interna?: AcaoInterna;
  /**
   * Só no lembrete «sem pedido» (quem já confirmou): o MESMO lembrete na versão original, com a pergunta, já renderizado. O worker o manda no lugar quando o
   * «sem pedido» não está aprovado na Meta (caixa oficial, janela de 24 h fechada): melhor o lembrete com a pergunta do que nenhum.
   */
  reserva?: { modelo: string; texto: string; variaveis: string[] };
  /** as chaves dos outros horários do dia que o texto já cita (ver `Candidato.cobre`): o worker as registra como feitas junto com esta */
  cobre?: string[];
  /** até quando a regra ainda vale (depois disso ela expira e não sai mais): o portão `chatwoot-um-cerebro` não faz o lembrete esperar além disto */
  limite?: Date;
}

/** Uma retomada de lead de candidato: a regra e a chave do evento (a mesma de `feitos`, ex.: `perdido@<instante>`): um 2º «Perdido» da mesma conversa é outro evento. */
export interface EventoDeCandidato {
  regra: string;
  chave: string;
}

export interface Decisao {
  disparos: Disparo[];
  /** regras que acabaram de passar do atraso máximo sem disparar (só para o log) */
  perdidas: string[];
  /** retomadas de lead seguradas porque a conversa tem consulta de pé ou avaliou há pouco (só quando houve; o worker as registra no log) */
  seguradas?: string[];
  /**
   * Retomadas de lead de conversa de CANDIDATO (etiqueta `curriculo`, a que o CRM já põe): `calou` = ficou sem sair (chave `chatwoot-regua-sem-candidato` ligada);
   * `calaria` = SAIRIA como sempre e o worker só registra que a chave calaria (modo «só no papel»). Só aparece quando houve.
   */
  candidato?: { calou: EventoDeCandidato[]; calaria: EventoDeCandidato[] };
}

// ── texto/valor ────────────────────────────────────────────────────────────────────────────────────

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

export function ehSim(v: unknown): boolean {
  if (v === true || v === 1) return true;
  return typeof v === 'string' && ['true', 'sim', '1', 'yes'].includes(v.trim().toLowerCase());
}

interface DataCivil {
  y: number;
  m: number;
  d: number;
  iso: string;
}

/** "2026-11-13" ou ISO ("2026-11-13T03:00:00.000Z"): vale o dia que está escrito. Data impossível = null. */
export function lerData(v: unknown): DataCivil | null {
  const mt = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v));
  if (!mt) return null;
  const y = Number(mt[1]);
  const m = Number(mt[2]);
  const d = Number(mt[3]);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return { y, m, d, iso: `${mt[1]}-${mt[2]}-${mt[3]}` };
}

/** "14:30", "9:30", "14h30", "14h". Hora impossível ou texto solto = null. */
export function lerHora(v: unknown): { hh: number; mm: number } | null {
  const mt = /^(\d{1,2})(?::(\d{2})|h(\d{2})?)$/i.exec(str(v));
  if (!mt) return null;
  const hh = Number(mt[1]);
  const mm = Number(mt[2] ?? mt[3] ?? 0);
  return hh <= 23 && mm <= 59 ? { hh, mm } : null;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** Horário de Belém (UTC-3) → instante. */
function emBelem(d: Pick<DataCivil, 'y' | 'm' | 'd'>, hh: number, mm = 0): Date {
  return new Date(Date.UTC(d.y, d.m - 1, d.d, hh, mm) + UTC_MENOS_3);
}

function somarDias(d: DataCivil, n: number): DataCivil {
  const t = new Date(Date.UTC(d.y, d.m - 1, d.d + n));
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + 1;
  const dia = t.getUTCDate();
  return { y, m, d: dia, iso: `${y}-${doisDigitos(m)}-${doisDigitos(dia)}` };
}

/** O dia (civil) em Belém de um instante. */
export function diaEmBelem(t: Date): string {
  return new Date(t.getTime() - UTC_MENOS_3).toISOString().slice(0, 10);
}

/** 08:00–20:00 de Belém, segunda a sábado. */
export function janelaAberta(agora: Date): boolean {
  const l = new Date(agora.getTime() - UTC_MENOS_3);
  const h = l.getUTCHours();
  return l.getUTCDay() !== 0 && h >= 8 && h < 20;
}

/**
 * O primeiro instante em que a régua fala, a partir de `t` (o próprio `t` se a janela já está aberta): fora de 08–20 h vai para as 08:00 seguintes, e o domingo pula para
 * a segunda. Usada pelos degraus do Perdido (F1, 21/12/2026): o degrau que vencia no domingo morria antes da segunda 08:00.
 */
export function proximaAbertura(t: Date): Date {
  if (janelaAberta(t)) return t;
  const l = new Date(t.getTime() - UTC_MENOS_3);
  let dia = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + (l.getUTCHours() >= 8 ? 1 : 0), 8));
  while (dia.getUTCDay() === 0) dia = new Date(dia.getTime() + DIA);
  return new Date(dia.getTime() + UTC_MENOS_3);
}

export interface Momento {
  data: DataCivil;
  hora: { hh: number; mm: number } | null;
  /** data + hora, o que identifica a ocorrência (remarcou = outra) */
  chave: string;
  /**
   * Outros horários do MESMO dia, depois deste («HH:MM», em ordem): a agenda grava o que a pessoa tem a mais no dia (com a data) em `outros_horarios_do_dia`. O texto do
   * lembrete mostra todos («18/11 às 09:00 e 14:30»): duas sessões no mesmo dia viram UMA mensagem. Ausente = um horário só.
   */
  mais?: string[];
}

/**
 * O atributo da conversa com os outros horários do mesmo dia, CADA UM COM A SUA DATA («2026-11-20 14:30, 2026-11-20 17:00»); a agenda (`chatwoot-agenda.ts`)
 * é a única que o grava. A data vai junto porque outros escritores (a Sofia, a equipe) remarcam `data_consulta`/`hora_consulta` sem tocar neste campo: um horário
 * de outro dia não pode aparecer («e 14:30» do dia 20 num lembrete do dia 25) nem ser dado como coberto.
 */
export const ATRIBUTO_OUTROS_HORARIOS = 'outros_horarios_do_dia';

/** Os horários do atributo que são do MESMO DIA do principal e DEPOIS dele, sem repetir, em ordem («HH:MM»). Sem hora principal, sem data, outra data ou nada válido: []. */
export function outrosHorarios(valor: unknown, principal: Momento | null): string[] {
  if (!principal?.hora) return [];
  const base = principal.hora.hh * 60 + principal.hora.mm;
  const achados = new Map<number, string>();
  for (const pedaco of str(valor).split(/[,;]+/)) {
    const par = /^(\d{4}-\d{2}-\d{2})\s+(\S+)$/.exec(pedaco.trim());
    if (!par || lerData(par[1])?.iso !== principal.data.iso) continue; // sem data, ou de outro dia: ignora
    const h = lerHora(par[2]);
    const min = h ? h.hh * 60 + h.mm : -1;
    if (h && min > base) achados.set(min, `${doisDigitos(h.hh)}:${doisDigitos(h.mm)}`);
  }
  return [...achados.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t);
}

function momento(dataV: unknown, horaV: unknown): Momento | null {
  const data = lerData(dataV);
  if (!data) return null;
  const hora = lerHora(horaV);
  return { data, hora, chave: hora ? `${data.iso}T${doisDigitos(hora.hh)}:${doisDigitos(hora.mm)}` : data.iso };
}

function instante(m: Momento, horaPadrao: number): Date {
  return emBelem(m.data, m.hora ? m.hora.hh : horaPadrao, m.hora ? m.hora.mm : 0);
}

const ddmm = (d: DataCivil) => `${doisDigitos(d.d)}/${doisDigitos(d.m)}`;
const juntarHorarios = (horas: string[]): string => (horas.length <= 1 ? horas.join('') : `${horas.slice(0, -1).join(', ')} e ${horas[horas.length - 1]}`);
const textoDoMomento = (m: Momento) =>
  m.hora ? `${ddmm(m.data)} às ${juntarHorarios([`${doisDigitos(m.hora.hh)}:${doisDigitos(m.hora.mm)}`, ...(m.mais ?? [])])}` : ddmm(m.data);

/** "R$ 350", "R$ 1.234,50". */
export function brl(v: number): string {
  const inteiro = Number.isInteger(v);
  const [i, c] = v.toFixed(2).split('.') as [string, string];
  return `R$ ${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${inteiro ? '' : `,${c}`}`;
}

function valorEmReais(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  let s = str(v).replace(/[^0-9.,]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Primeiro nome do contato, com maiúscula; nome sem letra (telefone) = null. */
export function primeiroNome(nome: string): string | null {
  const t = nome.trim().split(/\s+/)[0] ?? '';
  if (!/\p{L}/u.test(t)) return null;
  const limpo = t.replace(/^[^\p{L}]+|[^\p{L}'-]+$/gu, '');
  if (!limpo) return null;
  return limpo === limpo.toLowerCase() || limpo === limpo.toUpperCase() ? limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase() : limpo;
}

// ── o que o worker observa (memória) ───────────────────────────────────────────────────────────────

export const CAMPO_VISTO_CONVERSA = '_visto';
export const CAMPO_PARTIDA = '_partida';
/** Etiquetas cuja CHEGADA dispara regra: as 4 da SDR e a `aderencia-meio` (posta por outro processo, como a tag do Kommo). */
const ETIQUETAS_OBSERVADAS = ['confirmar-retorno', 'retomada', 'reativacao', 'boas-vindas', 'aderencia-meio'] as const;

/** Os valores (não vazios) que a régua acompanha na conversa. Campo ausente aqui = vazio. */
export function camposObservados(c: ConversaRegua): Record<string, string> {
  const a = c.attrs;
  const o: Record<string, string> = {};
  for (const campo of ['etapa', 'situacao_consulta', 'etapa_tratamento', 'compareceu_ultima_sessao']) {
    const v = str(a[campo]);
    if (v) o[campo] = v;
  }
  for (const e of ETIQUETAS_OBSERVADAS) if (c.etiquetas.includes(e)) o[`etiqueta:${e}`] = 'sim';
  return o;
}

export type Mudanca =
  | { tipo: 'criar'; campo: string; valor: string; desde: Date; inicial: boolean }
  | { tipo: 'atualizar'; campo: string; valor: string; desde: Date; inicial?: boolean }
  | { tipo: 'remover'; campo: string };

/**
 * Compara o que a conversa mostra agora com o que o worker tinha visto. Devolve a memória nova e o que gravar no banco.
 * Conversa que o worker nunca viu: o que ela já mostra é `inicial` se é a partida do worker, ou se a conversa é mais velha que a
 * partida (não dá para saber desde quando é assim); conversa nascida depois da partida mostra tudo como novo.
 */
export function atualizarVistos(
  c: ConversaRegua,
  vistos: Vistos,
  agora: Date,
  partida: { primeiraVez: boolean; desde: Date | null },
  /** `camposDeCopia`: os campos que a conversa mostra por CÓPIA do cartão único (régua por pessoa ligada): entram na memória como «inicial» e NUNCA disparam sequência */
  opcoes: { camposDeCopia?: readonly string[] } = {},
): { vistos: Vistos; mudancas: Mudanca[] } {
  const conhecida = vistos.has(CAMPO_VISTO_CONVERSA);
  // conversa do HISTÓRICO unificado que acordou: o que ela já mostra (etapa do Kommo, campos antigos) é ponto de partida, nunca
  // «entrou agora» — senão a régua mandaria a sequência de Perdido, o parabéns da alta etc. por um estado de meses atrás
  const doHistorico = c.etiquetas.includes(ETIQUETA_HISTORICO);
  const inicialNovo = conhecida ? false : partida.primeiraVez || doHistorico || (partida.desde !== null && c.criadaEm.getTime() < partida.desde.getTime());
  const obs = camposObservados(c);
  const deCopia = (campo: string): boolean => (opcoes.camposDeCopia ?? []).includes(campo);
  const novo = new Map(vistos);
  const mudancas: Mudanca[] = [];
  // a memória pode ter sido gravada ANTES de a conta ter o mapa (o nome da Kommo cru: «PERDIDO», «ALTA»…): comparar em PAPEL dos dois lados, senão ligar o mapa viraria «entrou na etapa»
  // e dispararia follow-up, alta-conclusão/NPS, cancelamento e pré-pagamento sobre conversa antiga. Sem mapa (Parauapebas): comparação exata, como sempre.
  const mapaDaConta = (c as { mapaDeEtapas?: MapaDeEtapas }).mapaDeEtapas;
  // «Confirmado» é alias de «Agendado» na conta que não tem etapa própria para ele (a diferença é a situacao_consulta): vir de «Confirmado» e ler «Agendado» NÃO é entrar numa etapa
  const confirmadoEhAlias = !!mapaDaConta && nomeParaGravar(mapaDaConta, 'Confirmado') === nomeParaGravar(mapaDaConta, 'Agendado');
  const emPapel = (campo: string, v: string): string => (!mapaDaConta ? v : campo === 'etapa' ? papelDaEtapa(mapaDaConta, v) : campo === 'etapa_tratamento' ? papelDaEtapaDoTratamento(mapaDaConta, v) : v);
  if (!conhecida) {
    novo.set(CAMPO_VISTO_CONVERSA, { valor: '1', desde: agora, inicial: inicialNovo });
    mudancas.push({ tipo: 'criar', campo: CAMPO_VISTO_CONVERSA, valor: '1', desde: agora, inicial: inicialNovo });
  }
  for (const [campo, valor] of Object.entries(obs)) {
    const antes = vistos.get(campo);
    if (!antes) {
      novo.set(campo, { valor, desde: agora, inicial: inicialNovo || deCopia(campo) });
      mudancas.push({ tipo: 'criar', campo, valor, desde: agora, inicial: inicialNovo || deCopia(campo) });
    } else if (emPapel(campo, antes.valor) !== valor && !(campo === 'etapa' && antes.valor === 'Confirmado' && valor === 'Agendado' && confirmadoEhAlias)) {
      novo.set(campo, { valor, desde: agora, inicial: deCopia(campo) });
      mudancas.push({ tipo: 'atualizar', campo, valor, desde: agora, ...(deCopia(campo) ? { inicial: true } : {}) });
    }
  }
  for (const campo of vistos.keys()) {
    if (campo === CAMPO_VISTO_CONVERSA || campo in obs) continue;
    novo.delete(campo);
    mudancas.push({ tipo: 'remover', campo });
  }
  return { vistos: novo, mudancas };
}

// ── o texto ────────────────────────────────────────────────────────────────────────────────────────

/** Os campos {{…}} do modelo, sem repetir, na ordem em que aparecem pela primeira vez: é a ordem de {{1}}, {{2}}… do template na Meta. */
export function camposDoModelo(modelo: string, textos: Readonly<Record<string, string>> = TEXTOS_PARAU): string[] {
  const bruto = textos[modelo];
  if (bruto === undefined) return [];
  const campos: string[] = [];
  for (const m of bruto.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) if (!campos.includes(m[1]!)) campos.push(m[1]!);
  return campos;
}

/**
 * O que o Chatwoot manda à Meta como parâmetro: uma linha só (a Meta recusa quebra de linha e tabulação), e sem aspas simples/duplas
 * e sinais < > (o Chatwoot os apaga; trocar por aspas curvas mantém «D'Ávila» legível).
 */
export function paraParametro(v: string): string {
  return v
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/'/g, '’')
    .replace(/"/g, '”')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 1000);
}

/**
 * Troca os campos {{…}} do modelo do Kommo pelos dados da conversa e da unidade. Campo sem valor entra em `faltando`.
 * `variaveis` são os mesmos valores, um por campo distinto, na ordem de {{1}}, {{2}}… do template; null se faltou alguma coisa.
 */
/**
 * `momentoDoEnvio` = a data+hora que `candidatos()` usou para decidir o envio (os lembretes de consulta e de sessão o trazem). Vale para
 * QUALQUER modelo que esteja nesse robô — inclusive um que a Gestora trocou na tela Robôs —, nos dois campos de data. Os robôs que não trazem
 * momento (retorno, boas-vindas…) seguem sessão → retorno → consulta, como sempre.
 */
export function renderizar(modelo: string, c: ConversaRegua, u: DadosDaUnidade, momentoDoEnvio?: Momento): { texto: string | null; variaveis: string[] | null; faltando: string[] } {
  const bruto = (u.textos ?? TEXTOS_PARAU)[modelo];
  if (bruto === undefined) return { texto: null, variaveis: null, faltando: [`texto do modelo ${modelo}`] };
  const { valorDoCampo, faltando } = valoresDosCampos(c, u, momentoDoEnvio);
  const texto = bruto.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_todo, nome: string) => valorDoCampo(nome));
  const variaveis = camposDoModelo(modelo, u.textos).map((nome) => paraParametro(valorDoCampo(nome)));
  // o Chatwoot descarta parâmetro vazio e a Meta recusa o template com a conta errada: vazio é o mesmo que faltar
  if (!faltando.length && variaveis.some((v) => !v)) faltando.push('um valor do template ficou vazio');
  return faltando.length ? { texto: null, variaveis: null, faltando } : { texto, variaveis, faltando: [] };
}

/**
 * A próxima data marcada da conversa, no texto da régua («14/08 às 15:00»): a consulta; sem ela, a próxima sessão; sem ela, o retorno. DATA QUE JÁ PASSOU não vale (a atendente
 * não pode mandar «Data e horário: 20/11» no dia 25): passada a consulta, vale a próxima data futura; nada futuro = null.
 * Os mesmos atributos (data_consulta/hora_consulta, proxima_sessao/hora_sessao, data_retorno) e o mesmo formato que a régua usa nos modelos.
 */
export function proximaDataDaConversa(c: ConversaRegua, agora: Date = new Date()): string | null {
  const a = c.attrs;
  const m = [momento(a.data_consulta, a.hora_consulta), momento(a.proxima_sessao, a.hora_sessao), momento(a.data_retorno, null)].find((x) => x && naoPassou(x, agora)) ?? null;
  return m ? textoDoMomento(m) : null;
}

/** O momento ainda não passou (visto de Belém): com hora, o instante exato; só com a data, vale até o fim do dia. */
function naoPassou(m: Momento, agora: Date): boolean {
  return instante(m, 23).getTime() >= agora.getTime();
}

/**
 * A MESMA regra de «qual dado da conversa/unidade vale em cada campo {{…}}» da régua, separada para quem quer os valores campo a campo
 * (o preenchimento do modelo mandado à mão pela atendente): cada campo volta com o valor já limpo para parâmetro, ou `null` quando o dado não existe
 * (nunca inventa). A régua só envia quando TODOS existem (`renderizar`); a atendente recebe os que existem e completa o resto.
 */
export function variaveisDoModeloCampoACampo(modelo: string, c: ConversaRegua, u: DadosDaUnidade, momentoDoEnvio?: Momento, agora: Date = new Date()): Array<{ campo: string; valor: string | null }> {
  // só aqui (o preenchimento à mão) a data que JÁ PASSOU é descartada; a régua (`renderizar`) segue idêntica
  const { valorDoCampo, faltando } = valoresDosCampos(c, u, momentoDoEnvio, agora);
  return camposDoModelo(modelo, u.textos).map((campo) => {
    const antes = faltando.length;
    const v = paraParametro(valorDoCampo(campo));
    return { campo, valor: faltando.length > antes || !v ? null : v };
  });
}

/** O valor de cada campo {{…}} da régua para esta conversa e esta unidade; o que não existe entra em `faltando` e vale vazio. */
function valoresDosCampos(c: ConversaRegua, u: DadosDaUnidade, momentoDoEnvio?: Momento, apartirDe?: Date): { valorDoCampo: (nome: string) => string; faltando: string[] } {
  const a = c.attrs;
  // `apartirDe` (só o preenchimento à mão passa): data que JÁ PASSOU não vale. Sem ele, a régua decide como sempre (cada envio já nasce de uma data futura).
  const futuro = (m: Momento | null): Momento | null => (apartirDe && m && !naoPassou(m, apartirDe) ? null : m);
  const consulta = futuro(momento(a.data_consulta, a.hora_consulta));
  const sessao = futuro(momento(a.proxima_sessao, a.hora_sessao));
  const retorno = futuro(momento(a.data_retorno, null));
  const vencimento = lerData(a.vencimento);
  const valorParcela = valorEmReais(a.valor_parcela);
  const faltando: string[] = [];
  const falta = (o: string) => {
    if (!faltando.includes(o)) faltando.push(o);
    return '';
  };
  const valorDoCampo = (nome: string): string => {
    switch (nome) {
      case 'contact.name':
        return primeiroNome(c.nome) ?? falta('nome do contato');
      case 'lead.cf.2450736': {
        // passada a consulta, o preenchimento à mão usa a próxima data futura (a sessão, depois o retorno); a régua não (`apartirDe` indefinido)
        const dataDaConsulta = momentoDoEnvio ?? consulta ?? (apartirDe ? (sessao ?? retorno) : null);
        return dataDaConsulta ? textoDoMomento(dataDaConsulta) : falta('data da consulta (data_consulta)');
      }
      case 'lead.cf.2450928': {
        // próxima sessão; os modelos de retorno (SDR e cancelamento) usam o mesmo campo: sem sessão, vale o retorno e depois a consulta
        const m = momentoDoEnvio ?? sessao ?? retorno ?? consulta;
        return m ? textoDoMomento(m) : falta('data da próxima sessão (proxima_sessao)');
      }
      case 'lead.cf.2450998':
        return vencimento ? ddmm(vencimento) : falta('vencimento');
      case 'lead.cf.2451112':
      case 'lead.cf.2451110':
        return valorParcela > 0 ? brl(valorParcela) : falta('valor da parcela (valor_parcela)');
      case 'lead.cf.2451104':
        return u.valorAntecipado && u.valorAntecipado > 0 ? brl(u.valorAntecipado) : falta('valor da consulta com pagamento antecipado (não achei no cadastro da unidade)');
      case 'lead.cf.2450798':
        return u.nome.trim() || falta('nome da unidade');
      case 'lead.cf.2451006':
        return u.pixKey?.trim() || falta('chave Pix da unidade (pix_key)');
      case 'lead.cf.2450732':
        return c.atendente?.trim() || falta('atendente atribuído à conversa');
      case 'lead.cf.2450750':
        return str(a.programa) || falta('nome do programa (o Chatwoot não tem esse campo)');
      default:
        return falta(`campo {{${nome}}} sem correspondente no Chatwoot`);
    }
  };
  return { valorDoCampo, faltando };
}

// ── as regras ──────────────────────────────────────────────────────────────────────────────────────

export interface Candidato {
  regra: string;
  chave: string;
  modelo: string;
  alvo: Date;
  kind: 'antes' | 'depois';
  /** regra "antes" nunca vale depois deste instante (a própria consulta) */
  teto?: Date;
  interna?: AcaoInterna;
  /** o último instante em que pode SAIR (conferido com o `agora` do envio, não com o horário previsto) */
  saiAte?: Date;
  /** só sai em um dia (Belém) ANTERIOR a este (AAAA-MM-DD) */
  saiAntesDoDia?: string;
  /** a data+hora (consulta, sessão) que decidiu o envio: é a que o texto de sessão mostra */
  momento?: Momento;
  /** prazo próprio, em ms depois do alvo, no lugar das 12 h de sempre (alerta de sem resposta: 1 h; aniversário: 3 dias e 3 h) */
  limiteMs?: number;
  /** horas de Belém [de, até) em que este robô pode falar, além da janela de sempre (aniversário: 9–12) */
  janela?: readonly [number, number];
  /** a regra (mesma chave) que precisa ter saído antes: «um degrau por vez, sem pular» */
  requer?: string;
  /** a chave do degrau `requer`, quando não é a mesma deste (a 2ª retomada da espera tem chave própria e exige a 1ª) */
  requerChave?: string;
  /** texto da nota interna, no lugar da descrição genérica da ação */
  textoInterno?: string;
  /** o modelo ORIGINAL (com a pergunta) quando este Candidato já é o «sem pedido»: serve de reserva se o «sem pedido» não estiver aprovado na Meta */
  modeloComPedido?: string;
  /**
   * As chaves (data+hora) dos OUTROS horários do dia que esta mensagem já cita: ao sair, a regra é dada como feita também para elas (o lembrete delas seria a
   * mesma mensagem outra vez).
   */
  cobre?: string[];
}

/**
 * Qual automação do catálogo (`automacoes.ts`) governa cada regra nova. A régua toda roda sob «chatwoot-regua»; estas regras têm o estado
 * PRÓPRIO (nascem «só no papel»): desligada = não faz nada, no papel = só o REGISTRO da medição (nenhuma nota na conversa), ligada = faz (se a régua também estiver ligada).
 */
export const AUTOMACAO_DA_REGRA: Readonly<Record<string, string>> = {
  'esquecido-nc-1': 'chatwoot-rotina-esquecidos',
  'esquecido-nc-2': 'chatwoot-rotina-esquecidos',
  'esquecido-nc-3': 'chatwoot-rotina-esquecidos',
  'esquecido-neg-1': 'chatwoot-rotina-esquecidos',
  'esquecido-neg-2': 'chatwoot-rotina-esquecidos',
  'esquecido-neg-3': 'chatwoot-rotina-esquecidos',
  'rotina-reativacao': 'chatwoot-rotina-exlead',
  'exlead-60': 'chatwoot-rotina-exlead',
  'exlead-90': 'chatwoot-rotina-exlead',
  aniversario: 'chatwoot-rotina-aniversario',
  'aniversario-tratamento': 'chatwoot-rotina-aniversario',
  'alerta-sem-resposta': 'chatwoot-alerta-sem-resposta',
  'alerta-prometeu-sem-marcar': 'chatwoot-prometeu-sem-marcar',
  'alerta-agendamento-perdido': 'chatwoot-agendamento-perdido',
};
export const AUTOMACOES_DAS_ROTINAS: readonly string[] = [...new Set(Object.values(AUTOMACAO_DA_REGRA))];

/** As automações que MANDAM mensagem ao paciente (os alertas só deixam nota e avisam a equipe): são as que têm teto por dia. */
/** Etiquetas que, relidas NA HORA do envio, seguram a mensagem ao paciente (a equipe assumiu, pediram para não insistir). */
export const etiquetaSeguraNoEnvio = (etiqueta: string): boolean => etiqueta.trim().toLowerCase() === 'ia-pausada' || temNaoContatar([etiqueta]);

/**
 * Fase 2a do follow-up (14/12/2026): o ÚLTIMO portão da régua do CRM antes de mandar ao paciente. A decisão é tomada na listagem da caixa (início do ciclo) e
 * o portão da Sofia pode levar segundos escrevendo; aqui se confere o que foi RELIDO agora. Devolve o motivo para segurar (não manda neste ciclo) ou null.
 * `limite`: a mensagem mais nova que a decisão conhecia (a última da listagem; sem ela, o início do ciclo) — fala do paciente depois disso é resposta nova.
 */
export function motivoParaSegurarNoEnvio(r: { limite: Date; pacienteAgora: Date | null; sairEm: Date | null; etiquetas: readonly string[]; ligada: boolean }): string | null {
  if (r.sairEm) return 'o paciente pediu SAIR';
  const etiqueta = r.etiquetas.find(etiquetaSeguraNoEnvio);
  if (etiqueta) return `etiqueta «${etiqueta}»`;
  if (r.pacienteAgora && r.pacienteAgora > r.limite) return 'o paciente escreveu depois da decisão';
  if (!r.ligada) return 'a automação foi desligada';
  return null;
}

export const AUTOMACOES_COM_TETO: ReadonlySet<string> = new Set(['chatwoot-rotina-esquecidos', 'chatwoot-rotina-exlead', 'chatwoot-rotina-aniversario']);
export const TETO_ROTINA_POR_DIA = 50;
/**
 * Até quando uma rotina ainda vale depois do alvo: 3 dias. É o que faz o excedente do teto e o degrau que cai no DOMINGO (a régua não fala no domingo) sair no próximo
 * dia útil, em vez de se perder em 12 h e travar os degraus seguintes (`requer`). Passou de 3 dias, é dado como perdido (aparece em «perdidas»).
 */
export const LIMITE_DA_ROTINA_MS = 3 * 24 * 3600_000;
/** As regras da reativação do ex-lead (a vida do contato tem no máximo `MAX_REATIVACOES_POR_CONTATO` delas) e o limite. */
export const REGRAS_DA_REATIVACAO: ReadonlySet<string> = new Set(['rotina-reativacao', 'exlead-60', 'exlead-90']);
export const MAX_REATIVACOES_POR_CONTATO = 3;
/** As sequências que excluem os esquecidos (a falta e a decisão pós-consulta já falam com o paciente nesse momento). */
export const REGRAS_DAS_SEQUENCIAS: ReadonlySet<string> = new Set(['falta-mesmo-dia', 'falta-48h', 'decisao-4d', 'decisao-7d', 'decisao-30d']);
/** Regras que só falam com o modelo APROVADO na Meta (nunca texto livre): enquanto não aprova, fica só a nota «modelo não aprovado». */
export const REGRAS_SO_COM_MODELO_APROVADO: ReadonlySet<string> = new Set(['aniversario', 'aniversario-tratamento']);
/**
 * Teto de mensagens a pacientes POR DIA, por automação e por unidade (conta do Chatwoot): padrão 50. Uma rotina com estoque grande (ex-lead, aniversário) não
 * pode soltar centenas de mensagens na 1ª rodada: a qualidade do número na Meta é o que se protege. O que passa do teto fica para o dia seguinte (nada se perde,
 * a regra só vale dentro do prazo dela). `CHATWOOT_ROTINA_TETO_DIA` troca o número; inválido ou ≤ 0 volta para 50.
 */
export function tetoDaRotinaPorDia(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(String(env.CHATWOOT_ROTINA_TETO_DIA ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : TETO_ROTINA_POR_DIA;
}

/**
 * De/para das etapas (Kommo de Parauapebas → atributo `etapa` da Lia), decidido em 12/11/2026:
 * Leads de entrada→Novo lead · EM QUALIFICAÇÃO→Sofia qualifica/Esperando humano · AGENDADO→Agendado/Confirmado ·
 * NÃO COMPARECEU→continua Agendado com situacao_consulta=Não compareceu · COMPARECEU→Compareceu · EM NEGOCIAÇÃO→Pós-consulta ·
 * GANHO→Fechou · PERDIDO→Perdido · EM ESPERA→`retomar_em` preenchido · RETORNO PÓS-TRATAMENTO→categoria «Retorno após tratamento».
 * Funil TRATAMENTO → atributo `etapa_tratamento` (Entrada, Em tratamento, Alta, Tratamento cancelado).
 */
const ETAPAS_DA_CONSULTA = new Set(['Agendado', 'Confirmado', 'Fechou']);
const ETAPAS_DE_QUALIFICACAO = new Set(['Sofia qualifica', 'Esperando humano']);
/** situação em que a consulta ainda está de pé */
const SITUACOES_DE_PE = new Set(['', 'Agendado', 'Confirmado', 'Remarcado']);
/** Etapas em que o paciente já está marcado, atendido ou fechado: a reativação de «Em espera» não vale. */
const ETAPAS_COM_PACIENTE_ANDANDO = new Set(['Agendado', 'Confirmado', 'Compareceu', 'Pós-consulta', 'Fechou']);
/** A etiqueta de candidato a vaga: a regra «📄 Currículo ou vaga de emprego» do próprio CRM a põe (nada novo reconhece fala aqui). */
export const ETIQUETAS_DE_CANDIDATO: readonly string[] = ['curriculo', 'currículo'];
const ETIQUETAS_QUE_ENCERRAM_O_CONTATO = [...ETIQUETAS_DE_CANDIDATO, ...ETIQUETAS_NAO_LEAD_GENERICA, 'fora-do-escopo'];
/** A conversa é de candidato a vaga (etiqueta posta pela regra do CRM ou pela equipe)? */
export const conversaDeCandidato = (etiquetas: readonly string[]): boolean => etiquetas.some((e) => ETIQUETAS_DE_CANDIDATO.includes(e.toLowerCase()));
const PEDE_RESPOSTA = /\b(oi|ol[aá]|bom dia|boa tarde|boa noite|sim|n[aã]o)\b/i;
/** Agradecimento sem pergunta («ok», «obrigada 🙏»): ninguém precisa responder. */
const soAgradecimento = (t: string): boolean => t.trim() !== '' && ehEncerramento(t) && !PEDE_RESPOSTA.test(t);
/** Escadas da rotina de esquecidos (dias depois do início) e os modelos já aprovados que servem: reengajamento, convite ao método, encerramento. */
const DEGRAUS_DOS_ESQUECIDOS = { nc: [1, 3, 6], neg: [2, 5, 9] } as const;
const MODELOS_DA_ESCADA = ['parau_lead_reengajamento_48h', 'parau_lead_metodo_convite_96h', 'parau_lead_encerramento_120h'] as const;
const DEGRAUS_DO_EXLEAD = [30, 60, 90] as const;
const MODELOS_DO_EXLEAD = ['parau_sdr_reativacao_lead_frio', 'parau_lead_metodo_convite_96h', 'parau_lead_encerramento_120h'] as const;
/**
 * Os lembretes cujo texto PEDE confirmação («Está tudo certo para o seu comparecimento?», «Está tudo certo?»). Quem já está «Confirmado» não os recebe COM a pergunta:
 * a pergunta repetida, depois de ele já ter dito sim, confunde (paciente idoso não entende «confirmar de novo») e fez a unidade reclamar. Recebe o mesmo lembrete sem
 * a pergunta (o modelo «…_confirmada»), que continua trazendo data, horário, endereço e mapa: a véspera é o único aviso com o endereço, e quem confirma no sábado
 * também esquece. O preparo («leve o documento…») não pede nada e segue saindo.
 */
const MODELO_SEM_PEDIDO: ReadonlyMap<string, string> = new Map([
  ['parau_consulta_lembrete_vespera', 'parau_consulta_lembrete_vespera_confirmada'],
  ['parau_consulta_confirmacao_dia', 'parau_consulta_dia_confirmada'],
  ['parau_sessao_lembrete_vespera', 'parau_sessao_lembrete_vespera_confirmada'],
  ['parau_sessao_confirmacao_dia', 'parau_sessao_dia_confirmada'],
]);
/** Troca, nos lembretes que pedem confirmação, o modelo pelo «sem pedido»; o resto (e a regra, a chave e o horário) fica como estava. */
const semPedidoSe = (sim: boolean, k: Candidato): Candidato => (sim ? semPedido(k) : k);
const semPedido = (k: Candidato): Candidato => (MODELO_SEM_PEDIDO.has(k.modelo) ? { ...k, modelo: MODELO_SEM_PEDIDO.get(k.modelo)!, modeloComPedido: k.modelo } : k);
/** motivo da espera → modelo da régua (só estes 4 têm lembrete; os outros motivos da lista não mandam nada) */
export const MODELO_DA_ESPERA: Record<string, string> = {
  Exames: 'parau_espera_exames',
  Viajando: 'parau_espera_viagem',
  'Vai decidir': 'parau_espera_decisao',
  'Financeiro agora não': 'parau_espera_financeiro',
};
/** Etiquetas da SDR: em que etapas cada uma vale (as mesmas do gatilho no Kommo, pelo de/para). */
const MODELO_DA_ETIQUETA: Record<
  string,
  { regra: string; modelo: string; respeitaSemFollowUp: boolean; vale: (etapa: string, situ: string, a: Record<string, unknown>, tratamento: boolean) => boolean }
> = {
  'confirmar-retorno': {
    regra: 'sdr-confirmar-retorno',
    modelo: 'parau_sdr_confirmacao_retorno',
    respeitaSemFollowUp: false,
    vale: (_e, _s, a, t) => t || str(a.categoria_consulta) === 'Retorno após tratamento',
  },
  retomada: {
    regra: 'sdr-retomada',
    modelo: 'parau_sdr_retomada_pos_ligacao',
    respeitaSemFollowUp: true,
    // «Agendado»: só vale se a consulta marcada não está de pé (`retomadaSegurada` segura a conversa com consulta de pé ou avaliação recente)
    vale: (e, s, _a, t) => !t && (['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Agendado'].includes(e) || s === 'Não compareceu'),
  },
  reativacao: {
    regra: 'sdr-reativacao',
    modelo: 'parau_sdr_reativacao_lead_frio',
    respeitaSemFollowUp: true,
    vale: (e, s, _a, t) => !t && (['Sofia qualifica', 'Esperando humano', 'Perdido'].includes(e) || s === 'Não compareceu'),
  },
  'boas-vindas': {
    regra: 'sdr-boas-vindas',
    modelo: 'parau_sdr_boas_vindas_programa',
    respeitaSemFollowUp: false,
    vale: (e, _s, _a, t) => t || ['Compareceu', 'Pós-consulta', 'Fechou'].includes(e),
  },
};

/**
 * O que a Gestora configurou na tela «Robôs» para ESTA unidade (ver `robos-estado.ts`). Vazio = os valores de fábrica do código.
 * `tempoMin`: regra → minutos (a âncora e a direção são as do robô, `robos-tempo.ts`). `modelos`: `"<regra>|<modelo do código>"` → modelo
 * aprovado que passa a mandar no lugar (só com as mesmas variáveis; o worker confere a aprovação na hora de enviar).
 */
export interface AjustesDaRegua {
  tempoMin?: ReadonlyMap<string, number>;
  modelos?: ReadonlyMap<string, string>;
  /**
   * `chatwoot-regua-sem-candidato`: «ligado» = a conversa de candidato (etiqueta `curriculo`) NÃO recebe retomada de lead (`RETOMADAS_DE_LEAD`: follow-up de 48/96/120 h
   * e as retomadas da SDR); «seco» = recebe como sempre e a decisão volta em `Decisao.candidato.calaria`. Ausente = a régua de sempre (o worker só põe quando a unidade é do piloto).
   */
  calarCandidato?: 'seco' | 'ligado';
  /**
   * As janelas de envio da unidade (`chatwoot-regua-janela.ts`): a de SERVIÇO (lembrete, confirmação, sinal, notas internas) e a de follow-up/resgate, no fuso dela.
   * Ausente = a janela de sempre (seg–sáb, 08–20 h, Belém) para todas as regras. O worker preenche a partir de `unit_chatwoot.regua_janela` e do fuso da unidade.
   */
  janelas?: JanelasDaRegua;
  /** o encaixe por unidade da tabela de motivos (hoje só «Sem condições»: `cala` por padrão; a ficha da clínica a troca). Ausente = o padrão. Sem tela ainda. */
  politicaDeMotivos?: PoliticaDeMotivos;
}

/** "X horas antes" de um compromisso (consulta ou sessão): sem hora, a véspera vale 09:00 do dia anterior e as outras duas não existem. */
function lembretes(
  m: Momento,
  regras: { vespera: [string, string]; dia?: [string, string]; preparo?: [string, string] },
  /** quanto ANTES de cada um, em ms (padrão: 24 h, 3 h e 1 h) */
  antes: { vespera?: number; dia?: number; preparo?: number } = {},
): Candidato[] {
  const saida: Candidato[] = [];
  const teto = m.hora ? instante(m, 0) : emBelem(m.data, 8);
  const cobre = m.mais?.length ? { cobre: m.mais.map((h) => `${m.data.iso}T${h}`) } : {};
  saida.push({
    regra: regras.vespera[0],
    modelo: regras.vespera[1],
    chave: m.chave,
    kind: 'antes',
    teto,
    alvo: m.hora ? new Date(instante(m, 0).getTime() - (antes.vespera ?? DIA)) : emBelem(somarDias(m.data, -1), 9),
    momento: m,
    ...cobre,
  });
  if (m.hora && regras.dia) saida.push({ regra: regras.dia[0], modelo: regras.dia[1], chave: m.chave, kind: 'antes', teto, alvo: new Date(teto.getTime() - (antes.dia ?? 3 * HORA)), momento: m, ...cobre });
  if (m.hora && regras.preparo) saida.push({ regra: regras.preparo[0], modelo: regras.preparo[1], chave: m.chave, kind: 'antes', teto, alvo: new Date(teto.getTime() - (antes.preparo ?? HORA)), momento: m, ...cobre });
  return saida;
}

/** O momento com os outros horários do mesmo dia (`outros_horarios_do_dia`); sem eles, o MESMO objeto de sempre. */
function comMaisHorarios(m: Momento | null, valor: unknown): Momento | null {
  if (!m) return m;
  const mais = outrosHorarios(valor, m);
  return mais.length ? { ...m, mais } : m;
}

/** Tudo que a régua PODERIA mandar a esta conversa, antes do horário e do «feitos» (exportada para o catálogo da tela «Robôs»). */
export function candidatos(c: ConversaRegua, vistos: Vistos, ajustes?: AjustesDaRegua): Candidato[] {
  /** o tempo do robô em ms: o que a Gestora pôs na tela, ou o de fábrica */
  const tempo = (regra: string): number => (ajustes?.tempoMin?.get(regra) ?? padraoMin(regra)) * 60_000;
  const a = c.attrs;
  const etapa = str(a.etapa);
  const situ = str(a.situacao_consulta);
  const etapaTratamento = str(a.etapa_tratamento);
  const tratamento = str(a.funil) === 'Tratamento' || etapaTratamento !== '';
  /** qualquer etiqueta da lista única (`sem-follow-up`, `nao-perturbar`, as do Kommo importadas…) */
  const semFollowUp = temNaoContatar(c.etiquetas);
  const consulta = comMaisHorarios(momento(a.data_consulta, a.hora_consulta), a.outros_horarios_do_dia);
  /** consulta da agenda que é SESSÃO de tratamento: tem os lembretes de sessão (mais abaixo), não os de consulta comercial */
  const ehSessao = str(a.categoria_consulta) === 'Sessão';
  /** a consulta (ou sessão) da agenda já está «Confirmado» (ou o cartão está na etapa Confirmado sem situação marcada): não se pede a confirmação outra vez (`MODELO_SEM_PEDIDO`) */
  const jaConfirmou = situ === 'Confirmado' || (etapa === 'Confirmado' && situ === '');
  const saida: Candidato[] = [];
  /** o valor visto agora (não o que já estava na partida) */
  const novo = (campo: string, valor?: string): Visto | null => {
    const v = vistos.get(campo);
    return v && !v.inicial && (valor === undefined || v.valor === valor) ? v : null;
  };
  /**
   * Conversa que já existia quando a régua a viu pela 1ª vez (partida, histórico que acordou): consulta de ANTES desse dia é passado, não
   * gatilho — falta 48 h, pós-atendimento e decisão não valem para ela, senão a 1ª vista mandaria o que a Kommo mandou (ou não) dias atrás.
   */
  const vistaDaConversa = vistos.get(CAMPO_VISTO_CONVERSA);
  const consultaAnteriorAVista = (m: Momento): boolean => !!vistaDaConversa?.inicial && m.data.iso < diaEmBelem(vistaDaConversa.desde);

  // (lido ANTES das retomadas: fase 2a do follow-up, 14/12 — a retomada de Perdido, a falta 48 h e a decisão 4/7 d também param no SAIR, na pausa da equipe e no «não perturbar»: `semRetomada`)
  const publicaUlt = c.ultima && !c.ultima.privada ? c.ultima : null;
  const doPaciente = publicaUlt && !publicaUlt.saida ? publicaUlt : null;
  // quando o paciente escreveu por último: o histórico lido pelo worker (a régua não conta); sem ele, a última pública da listagem se for dele
  const pacienteEm: Date | null = c.pacienteEscreveuEm !== undefined ? c.pacienteEscreveuEm : (doPaciente?.criadaEm ?? null);
  // a EQUIPE humana (não a própria régua) falou por último: o histórico lido pelo worker; sem ele, a última pública da listagem se for de uma pessoa
  const equipeUlt = publicaUlt?.saida && ((publicaUlt.autorTipo === 'user' && !publicaUlt.daRegua) || publicaUlt.eco) ? publicaUlt : null;
  const equipeEm: Date | null = c.equipeFalouEm !== undefined ? c.equipeFalouEm : (equipeUlt?.criadaEm ?? null);
  // o paciente pediu SAIR na última mensagem; o histórico inteiro (todas as conversas do contato) é conferido pelo worker antes de mandar
  // «não quero mais» / «desisti» / «não tenho interesse» como fala CURTA também (F4, 21/12/2026); «não quero mais esperar» não entra (`recusaCurta`)
  const pediuSair = !!doPaciente && (pediuParaSair(doPaciente.texto) || recusaCurta(doPaciente.texto));
  const pausadaPelaEquipe = c.etiquetas.includes('ia-pausada');
  // Quem decide se o motivo cala o robô é a tabela canônica (`motivos-canonicos.ts`, fase 0 do follow-up, 24/12/2026) — era `MOTIVOS_DE_PERDA_ENCERRADA` (7 motivos, só
  // `motivo_nao_agendamento`). Vale também para `motivo_nao_fechamento`, para «Não perturbar», «Informação para terceiro», «Caso enviado…», «Financeiramente vulnerável»,
  // «Cancelamento de tratamento», currículo/fornecedor, «Sem condições» (padrão: cala; encaixe por unidade) e, só na escada de 48/96/120 h, «Lead morto».
  //
  // QUAL campo vale (UMA regra): o `motivo_nao_agendamento` é o motivo ATUAL em toda etapa de ANTES da avaliação (Perdido, Frio, sem etapa, Em espera, Resgate, Sofia qualifica,
  // Esperando humano, Novo lead, Agendado…) e só é VELHO nas etapas de DEPOIS dela (Pós-consulta, Compareceu, Fechou e todo o tratamento, Alta inclusive): ali vale só o
  // `motivo_nao_fechamento`. «Não perturbar» é pedido explícito: vale em qualquer campo e etapa, como a etiqueta.
  const politica = ajustes?.politicaDeMotivos;
  const motivoDeAgendar = str(a.motivo_nao_agendamento);
  const motivoDeFechar = str(a.motivo_nao_fechamento);
  const depoisDaAvaliacao = tratamento || etapa === 'Pós-consulta' || etapa === 'Compareceu' || etapa === 'Fechou';
  const motivosAtuais = depoisDaAvaliacao ? [motivoDeFechar] : [motivoDeAgendar, motivoDeFechar];
  const pediuNaoPerturbar = ehNaoPerturbar(motivoDeAgendar) || ehNaoPerturbar(motivoDeFechar);
  const motivoCala = pediuNaoPerturbar || motivosAtuais.some((m) => roboComercialCala(m, politica));
  const motivoCalaAEscada = pediuNaoPerturbar || motivosAtuais.some((m) => escadaDePerdidoCala(m, politica));
  /**
   * Os esquecidos 2/5/9 d (e só eles) seguem calando pelos 7 motivos que já calavam antes da tabela única, mesmo no campo velho (paridade com o teste de «esquecidos»).
   * Não vale para a espera nem para a reativação.
   */
  const encerramentoDeAntesNoCampoVelho = depoisDaAvaliacao && ehEncerramentoDeAntes(motivoDeAgendar);
  /** quem já é paciente (tratamento, ou Fechou) só é calado no parabéns por «Não perturbar» (e pelo SAIR): motivo de perda é velho, de antes de ele fechar */
  const motivoCalaOAniversario = pediuNaoPerturbar || (!(tratamento || etapa === 'Fechou') && motivosAtuais.some((m) => aniversarioCala(m, politica)));
  const semContatoPorOutroMotivo = pediuSair || semFollowUp || pausadaPelaEquipe || c.etiquetas.some((e) => ETIQUETAS_QUE_ENCERRAM_O_CONTATO.includes(e.toLowerCase()));
  /** esquecidos e reativação 30/60/90 d: «Sem condições» NUNCA os libera (nem com «Retomar em»), até existir a ficha da clínica */
  const semContato = semContatoPorOutroMotivo || motivoCala;
  const semContatoNosEsquecidos = semContato || encerramentoDeAntesNoCampoVelho;
  /** retomada de lead (Perdido 48/96/120 h, falta 48 h, decisão 4/7 d): para no SAIR da última fala, na pausa da equipe e no «não perturbar» (fase 2a, 14/12).
   *  Candidato a vaga NÃO entra aqui: tem a chave própria (`curriculo`), com seco/ligado. */
  const semRetomada = semFollowUp || pediuSair || pausadaPelaEquipe;
  if (!tratamento) {
    // follow-up: perdido há 48/96/120 h (no Kommo o de 96 h está com atraso 0 — defeito; aqui 96 h)
    const perdido = etapa === 'Perdido' ? novo('etapa', 'Perdido') : null;
    // motivo de perda que ENCERRA o contato («Sem interesse», «Outra cidade», «Plano de saúde», «Não perturbar»…) ou é «Lead morto»: nada de 48/96/120 h (F3, 21/12/2026; tabela canônica, 24/12)
    if (perdido && !semRetomada && !motivoCalaAEscada) {
      const chave = `perdido@${perdido.desde.toISOString()}`;
      // F1 (21/12/2026): o degrau que vence com a régua fechada (domingo, noite) vale até 12 h DEPOIS da próxima abertura (antes morria no domingo: 14% dos degraus); e o
      // seguinte nunca sai a menos de 24 h do anterior (o 96 h de sábado à noite e o 120 h de domingo à noite cairiam juntos na segunda 08:00)
      let anterior: Date | null = null;
      for (const [regra, modelo] of [
        ['followup-48h', 'parau_lead_reengajamento_48h'],
        ['followup-96h', 'parau_lead_metodo_convite_96h'],
        ['followup-120h', 'parau_lead_encerramento_120h'],
      ] as const) {
        const previsto = perdido.desde.getTime() + tempo(regra);
        const alvo: Date = new Date(anterior ? Math.max(previsto, anterior.getTime() + DIA) : previsto);
        const abre: Date = ajustes?.janelas ? proximaAberturaDa(alvo, ajustes.janelas.followUp) : proximaAbertura(alvo);
        saida.push({ regra, modelo, chave, kind: 'depois', alvo, limiteMs: abre.getTime() - alvo.getTime() + ATRASO_MAX_DEPOIS_MS });
        anterior = abre;
      }
    }
    // pré-pagamento (ao entrar em Agendado e 3 h depois)
    const agendado = etapa === 'Agendado' ? novo('etapa', 'Agendado') : null;
    if (agendado && ehSim(a.pagamento_antecipado) && situ === 'Agendado' && !c.etiquetas.includes('pagou-antecipado')) {
      const chave = `agendado@${agendado.desde.toISOString()}`;
      saida.push({ regra: 'prepagamento', modelo: 'parau_consulta_prepagamento', chave, kind: 'depois', alvo: agendado.desde });
      // «consigo segurar a vaga até amanhã»: o recado de pendência só sai se, NA HORA EM QUE SAI (não só na hora prevista), faltar pelo menos 1 h
      // para a consulta e ela não for no mesmo dia («até amanhã» seria mentira); decidirRegua confere isso com o `agora`
      saida.push({
        regra: 'prepagamento-pendente',
        modelo: 'parau_consulta_prepagamento_pendente',
        chave,
        kind: 'depois',
        alvo: new Date(agendado.desde.getTime() + tempo('prepagamento-pendente')),
        ...(consulta ? { saiAte: new Date(instante(consulta, 8).getTime() - HORA), saiAntesDoDia: consulta.data.iso } : {}),
      });
    }
    // véspera (24 h), dia (3 h), preparo (1 h). Em «Fechou» o Kommo manda o texto de véspera da SESSÃO.
    // (consulta_confirmada do Kommo dispara no mesmo horário da véspera = disparo duplo: não replicado)
    const naConsulta = ETAPAS_DA_CONSULTA.has(etapa);
    if (consulta && naConsulta && !ehSessao && SITUACOES_DE_PE.has(situ)) {
      saida.push(
        ...lembretes(consulta, {
          vespera: ['consulta-vespera', etapa === 'Fechou' ? 'parau_sessao_lembrete_vespera' : 'parau_consulta_lembrete_vespera'],
          dia: ['consulta-dia', 'parau_consulta_confirmacao_dia'],
          preparo: ['consulta-preparo', 'parau_consulta_preparo'],
        }, { vespera: tempo('consulta-vespera'), dia: tempo('consulta-dia'), preparo: tempo('consulta-preparo') }).map((k) => (jaConfirmou ? semPedido(k) : k)),
      );
    }
    // falta: na hora em que marcam «Não compareceu» e 48 h depois da consulta
    const faltou = naConsulta && !ehSessao && situ === 'Não compareceu' ? novo('situacao_consulta', 'Não compareceu') : null;
    // o texto diz "a consulta de hoje": só vale se a falta foi marcada no dia da consulta
    if (faltou && consulta && consulta.data.iso === diaEmBelem(faltou.desde)) {
      saida.push({ regra: 'falta-mesmo-dia', modelo: 'parau_consulta_falta_mesmo_dia', chave: `faltou@${consulta.chave}`, kind: 'depois', alvo: faltou.desde });
    }
    if (naConsulta && !ehSessao && situ === 'Não compareceu' && consulta && !semRetomada && !consultaAnteriorAVista(consulta)) {
      saida.push({ regra: 'falta-48h', modelo: 'parau_consulta_falta_48h', chave: consulta.chave, kind: 'depois', alvo: new Date(instante(consulta, HORA_PADRAO_DEPOIS).getTime() + tempo('falta-48h')) });
    }
    // depois do atendimento (no Kommo os de 4 e 30 dias estão "antes" da consulta — defeito; aqui DEPOIS)
    if (consulta && !ehSessao && situ === 'Atendido' && !consultaAnteriorAVista(consulta)) {
      const base = instante(consulta, HORA_PADRAO_DEPOIS).getTime();
      const posConsulta = etapa === 'Compareceu' || etapa === 'Pós-consulta';
      if (etapa === 'Compareceu') saida.push({ regra: 'pos-atendimento', modelo: 'parau_consulta_pos_atendimento', chave: consulta.chave, kind: 'depois', alvo: new Date(base + tempo('pos-atendimento')) });
      // decisão 4/7/30 d: também param no motivo que encerra (`motivoCala`; antes só o SAIR/pausa/etiqueta: o Perdido pós-consulta com «Plano de saúde»
      // ainda recebia o «faz um mês…»)
      if (!semRetomada && !motivoCala) {
        if (posConsulta) {
          saida.push({ regra: 'decisao-4d', modelo: 'parau_decisao_retomada_4d', chave: consulta.chave, kind: 'depois', alvo: new Date(base + tempo('decisao-4d')) });
          saida.push({ regra: 'decisao-7d', modelo: 'parau_decisao_encerramento_7d', chave: consulta.chave, kind: 'depois', alvo: new Date(base + tempo('decisao-7d')) });
        }
        if (etapa === 'Pós-consulta' || etapa === 'Perdido') {
          saida.push({ regra: 'decisao-30d', modelo: 'parau_decisao_reengajamento_30d', chave: consulta.chave, kind: 'depois', alvo: new Date(base + tempo('decisao-30d')) });
        }
      }
    }
    // em espera: no dia de `retomar_em` às 09:00 (texto pelo motivo) e 81 h depois da meia-noite (= D+3 09:00)
    const retomar = lerData(a.retomar_em);
    // a espera para na classe que encerra (encerra, precisa de gente, não é paciente, tratamento) MESMO com data. «Sem condições» (decisão do João): manda na data que o PACIENTE pediu,
    // só `espera-retomar` e `espera-retomada2` (as presas à data), e só se a data é a ATUAL (não anterior à entrada na etapa de agora: data velha não vale). Nunca libera a reativação.
    const entradaNaEtapa = novo('etapa');
    const dataAtual = !!retomar && (!entradaNaEtapa || retomar.iso >= diaEmBelem(entradaNaEtapa.desde));
    const motivoCalaAEspera = pediuNaoPerturbar || motivosAtuais.some((m) => roboDeEsperaCala(m, politica, dataAtual));
    if (retomar && !semFollowUp && !motivoCalaAEspera) {
      const modelo = MODELO_DA_ESPERA[str(a.motivo_espera)];
      const primeira = emBelem(retomar, 9);
      // a 2ª nunca sai a menos de 24 h da 1ª (`requer`): se a 1ª espera a abertura (feriado, fim de semana), a 2ª conta DAÍ — senão o prazo dela (alvo + 12 h) acabava antes das 24 h e ela nunca saía
      const abertura = (t: Date): Date => (ajustes?.janelas ? proximaAberturaDa(t, ajustes.janelas.followUp) : proximaAbertura(t));
      // SEM a 1ª (pelo modelo do motivo) NÃO há a 2ª: sem `motivo_espera` com modelo, a «Passando mais uma vez…» seria o PRIMEIRO contato (17/12/2026, a Sofia passou a gravar `retomar_em`).
      // A 2ª só sai depois de a 1ª ter saído (`requer` com a chave da 1ª) e não vai para quem já respondeu depois dela.
      if (modelo) {
        saida.push({ regra: 'espera-retomar', modelo, chave: `retomar@${retomar.iso}`, kind: 'depois', alvo: primeira });
        const respondeu = !!c.ultima && !c.ultima.saida && !c.ultima.privada && c.ultima.criadaEm.getTime() > primeira.getTime();
        if (!respondeu) saida.push({ regra: 'espera-retomada2', modelo: 'parau_espera_retomada2', chave: `retomar2@${retomar.iso}`, kind: 'depois', alvo: new Date(Math.max(emBelem(somarDias(retomar, Math.round(tempo('espera-retomada2') / DIA)), 9).getTime(), abertura(primeira).getTime() + DIA)), requer: 'espera-retomar', requerChave: `retomar@${retomar.iso}` });
      }
    }
    // internas da qualificação: quente parado 3 h; sem responder 24 h. Nota privada não conta como conversa.
    if (ETAPAS_DE_QUALIFICACAO.has(etapa)) {
      const u = c.ultima && !c.ultima.privada ? c.ultima : null;
      const base = u ? u.criadaEm : c.criadaEm;
      if (str(a.qualificacao) === 'Quente') {
        saida.push({ regra: 'lead-quente-parado', modelo: 'interna:quente-parado', interna: 'quente-parado', chave: `quente@${base.toISOString()}`, kind: 'depois', alvo: new Date(base.getTime() + tempo('lead-quente-parado')) });
      }
      if (u && u.saida) {
        saida.push({ regra: 'sem-resposta-24h', modelo: 'interna:sem-resposta', interna: 'sem-resposta', chave: `semresp@${u.criadaEm.toISOString()}`, kind: 'depois', alvo: new Date(u.criadaEm.getTime() + tempo('sem-resposta-24h')) });
      }
    }
    // interna: entrou em «Fechou» sem «Fechou tratamento» marcado
    const fechou = etapa === 'Fechou' ? novo('etapa', 'Fechou') : null;
    if (fechou && !ehSim(a.fechou_tratamento)) {
      saida.push({ regra: 'pendencia-fechou', modelo: 'interna:pendencia-fechou', interna: 'pendencia-fechou', chave: `fechou@${fechou.desde.toISOString()}`, kind: 'depois', alvo: fechou.desde });
    }
  }

  // etiquetas da SDR (ao ver a etiqueta nova), cada uma nas etapas do gatilho do Kommo
  for (const [etiqueta, r] of Object.entries(MODELO_DA_ETIQUETA)) {
    const v = c.etiquetas.includes(etiqueta) ? novo(`etiqueta:${etiqueta}`) : null;
    if (v && r.vale(etapa, situ, a, tratamento) && !(r.respeitaSemFollowUp && semFollowUp)) {
      saida.push({ regra: r.regra, modelo: r.modelo, chave: `${etiqueta}@${v.desde.toISOString()}`, kind: 'depois', alvo: v.desde });
    }
  }

  // SESSÃO vinda da agenda (categoria Sessão): véspera e «hoje» como os robôs do funil TRATAMENTO da Kommo, SEM preparo, qualquer que seja a
  // etapa comercial (a agenda não a muda para Sessão). Perdido/Frio e tratamento encerrado (Alta/cancelado) não recebem. Mesmos nomes de regra
  // e mesma chave (data+hora) dos caminhos que já existem (véspera de «Fechou», `sessao-dia` de «Em tratamento»): o «feitos» impede o 2º envio.
  if (ehSessao && consulta && SITUACOES_DE_PE.has(situ) && etapa !== 'Perdido' && etapa !== 'Frio' && !['Alta', 'Tratamento cancelado'].includes(etapaTratamento)) {
    const dele = etapaTratamento === 'Em tratamento' ? momento(a.proxima_sessao, a.hora_sessao) : null;
    // «Em tratamento» com a próxima sessão preenchida e DIFERENTE da consulta da agenda: vale o campo que a equipe mantém (sessao-dia, abaixo)
    if (!dele || dele.chave === consulta.chave) {
      saida.push(...lembretes(consulta, { vespera: ['consulta-vespera', 'parau_sessao_lembrete_vespera'], dia: ['sessao-dia', 'parau_sessao_confirmacao_dia'] }, { vespera: tempo('consulta-vespera'), dia: tempo('sessao-dia') }).map((k) => (jaConfirmou ? semPedido(k) : k)));
    }
  }
  // falta numa sessão da agenda: marcada «Não compareceu» no dia da sessão (o texto diz «hoje»); não usa os textos de falta de consulta.
  // MESMA regra e MESMA chave (o dia da falta, em Belém) do caminho de «Em tratamento» (`compareceu_ultima_sessao` → Não): a falta de um
  // dia sai uma vez, venha de onde vier; uma falta de outro dia não cala a de hoje.
  if (ehSessao && consulta && situ === 'Não compareceu' && etapa !== 'Perdido' && etapa !== 'Frio' && !['Alta', 'Tratamento cancelado'].includes(etapaTratamento)) {
    const faltou = novo('situacao_consulta', 'Não compareceu');
    if (faltou && consulta.data.iso === diaEmBelem(faltou.desde)) {
      saida.push({ regra: 'sessao-falta', modelo: 'parau_sessao_falta', chave: `faltou-sessao@${diaEmBelem(faltou.desde)}`, kind: 'depois', alvo: faltou.desde });
    }
  }

  // ── ROTINAS E ALERTAS TRAZIDOS DA KOMMO (14/11/2026): cada uma tem a automação própria (`AUTOMACAO_DA_REGRA`), que nasce «só no papel» ──
  const retomarFuturo = (quando: Date) => {
    const r = lerData(a.retomar_em);
    return !!r && r.iso >= diaEmBelem(quando);
  };
  // quem faz anos nesta janela recebe só o parabéns: os degraus que cairiam nestes dias esperam (a Kommo faz o mesmo quando a rotina está ligada)
  const aniversarioDia = lerData(c.aniversarioEm);
  const noDiaDoAniversario = (quando: Date) => !!aniversarioDia && diaEmBelem(quando) >= aniversarioDia.iso && diaEmBelem(quando) <= somarDias(aniversarioDia, 3).iso;
  /**
   * Uma escada de degraus a partir de `base`. «Esquecido» é quem NÃO respondeu: se o paciente escreveu depois da base (qualquer coisa, inclusive «sair») ou a equipe
   * respondeu depois dela, a escada ACABOU e não reabre (nem de novo contada da resposta) — daí em diante é com a Sofia ou com a equipe.
   */
  const escada = (o: { chavePrefixo: string; base: Date; dias: readonly number[]; regras: readonly string[]; modelos: readonly string[] }) => {
    if (pacienteEm && pacienteEm.getTime() > o.base.getTime()) return;
    // «houve fala humana da equipe depois do início da escada»: vale mesmo que outra regra da régua (decisão-4d…) tenha falado depois
    if (equipeEm && equipeEm.getTime() > o.base.getTime()) return;
    const inicio = o.base;
    const chave = `${o.chavePrefixo}@${inicio.toISOString()}`;
    o.dias.forEach((d, i) => {
      const alvo = new Date(inicio.getTime() + d * DIA);
      // equipe falou nas últimas 24 h antes deste degrau: espera; «Retomar em» futuro e aniversário também seguram
      if (publicaUlt?.saida && !publicaUlt.daRegua && alvo.getTime() - publicaUlt.criadaEm.getTime() < DIA) return;
      if (retomarFuturo(alvo) || noDiaDoAniversario(alvo)) return;
      saida.push({ regra: o.regras[i]!, modelo: o.modelos[i]!, chave, kind: 'depois', alvo, limiteMs: LIMITE_DA_ROTINA_MS, ...(i > 0 ? { requer: o.regras[i - 1]! } : {}) });
    });
  };
  // 1) Esquecidos: NÃO COMPARECEU 1/3/6 dias (da falta) e EM NEGOCIAÇÃO (Pós-consulta) 2/5/9 dias (da entrada na etapa)
  if (!tratamento && !semContatoNosEsquecidos && !ehSessao) {
    const faltou = ETAPAS_DA_CONSULTA.has(etapa) && situ === 'Não compareceu' && consulta && !consultaAnteriorAVista(consulta) ? consulta : null;
    if (faltou) {
      const marcada = novo('situacao_consulta', 'Não compareceu');
      const daFalta = instante(faltou, HORA_PADRAO_DEPOIS);
      escada({ chavePrefixo: 'esquecido-nc', base: marcada && marcada.desde.getTime() > daFalta.getTime() ? marcada.desde : daFalta, dias: DEGRAUS_DOS_ESQUECIDOS.nc, regras: ['esquecido-nc-1', 'esquecido-nc-2', 'esquecido-nc-3'], modelos: MODELOS_DA_ESCADA });
    }
    if (etapa === 'Pós-consulta') {
      const entrou = novo('etapa', 'Pós-consulta')?.desde ?? (consulta && situ === 'Atendido' && !consultaAnteriorAVista(consulta) ? instante(consulta, HORA_PADRAO_DEPOIS) : null);
      if (entrou) escada({ chavePrefixo: 'esquecido-neg', base: entrou, dias: DEGRAUS_DOS_ESQUECIDOS.neg, regras: ['esquecido-neg-1', 'esquecido-neg-2', 'esquecido-neg-3'], modelos: MODELOS_DA_ESCADA });
    }
  }
  // 2) Ex-lead que nunca agendou, PERDIDO ou EM ESPERA (Retomar em): 30/60/90 dias. O 1º degrau é a mesma regra e a mesma chave da reativação da SDR.
  if (!tratamento && !semContato && !consulta && str(situ) === '') {
    const diaDaEspera = lerData(a.retomar_em);
    let anel: { prefixo: string; base: Date; completo: boolean } | null = null;
    if (etapa === 'Perdido') {
      const entrou = novo('etapa', 'Perdido');
      if (entrou) anel = { prefixo: `reativacao@perdido`, base: entrou.desde, completo: true };
      // estoque antigo (sem data de entrada): só o 1º degrau, contado da última mensagem DO PACIENTE (nunca da régua: a própria reativação virava a nova base e
      // repetia a cada 30 dias, para sempre); quem nunca escreveu conta da criação da conversa. A chave é a data dessa mensagem: a mesma até ele escrever de novo.
      else anel = { prefixo: `reativacao@estoque`, base: pacienteEm ?? c.criadaEm, completo: false };
    } else if (diaDaEspera && !ETAPAS_COM_PACIENTE_ANDANDO.has(etapa)) {
      anel = { prefixo: `reativacao@espera`, base: emBelem(diaDaEspera, 9), completo: true };
    }
    if (anel) {
      const inicio = pacienteEm && pacienteEm.getTime() > anel.base.getTime() ? pacienteEm : anel.base;
      const chave = `${anel.prefixo}@${anel.prefixo === 'reativacao@espera' ? diaDaEspera!.iso : anel.base.toISOString()}`;
      DEGRAUS_DO_EXLEAD.forEach((d, i) => {
        if (i > 0 && !anel!.completo) return;
        const alvo = new Date(inicio.getTime() + d * DIA);
        if (publicaUlt?.saida && !publicaUlt.daRegua && alvo.getTime() - publicaUlt.criadaEm.getTime() < DIA) return;
        if (retomarFuturo(alvo) || noDiaDoAniversario(alvo)) return;
        const regra = i === 0 ? 'rotina-reativacao' : i === 1 ? 'exlead-60' : 'exlead-90';
        saida.push({ regra, modelo: MODELOS_DO_EXLEAD[i]!, chave, kind: 'depois', alvo, limiteMs: LIMITE_DA_ROTINA_MS, ...(i > 0 ? { requer: i === 1 ? 'rotina-reativacao' : 'exlead-60' } : {}) });
      });
    }
  }
  // 3) Aniversário: a data veio da franquia com casamento seguro (o worker preencheu `aniversarioEm`); 9–12 h, até 3 dias de atraso, 1 por ano.
  // VALE para paciente em tratamento (é só parabéns, sem convite), MAS respeita a pausa da equipe (`ia-pausada`) e o SAIR, como as outras rotinas.
  if (c.aniversarioEm && !semFollowUp && !pausadaPelaEquipe && !pediuSair && !motivoCalaOAniversario && !c.etiquetas.some((e) => ETIQUETAS_QUE_ENCERRAM_O_CONTATO.includes(e.toLowerCase()))) {
    const dia = lerData(c.aniversarioEm);
    if (dia) {
      const emTratamento = etapaTratamento === 'Em tratamento';
      saida.push({
        regra: emTratamento ? 'aniversario-tratamento' : 'aniversario',
        modelo: emTratamento ? 'parau_rotina_aniversario_tratamento' : 'parau_rotina_aniversario',
        chave: `aniversario@${dia.y}`,
        kind: 'depois',
        alvo: emBelem(dia, 9),
        limiteMs: 3 * DIA + 3 * HORA,
        janela: [9, 12],
      });
    }
  }
  // 4) Alerta: paciente sem resposta há 5 min (só mensagem da última hora, agradecimento não conta, contato interno não conta)
  if (doPaciente && !c.etiquetas.includes('interno') && !(doPaciente.texto && soAgradecimento(doPaciente.texto))) {
    const ultimaDele = (doPaciente.texto ?? '').replace(/\s+/g, ' ').slice(0, 160) || '(sem texto: áudio, imagem ou figurinha)';
    saida.push({
      regra: 'alerta-sem-resposta',
      modelo: 'interna:alerta-sem-resposta',
      interna: 'alerta-sem-resposta',
      chave: `semresp5@${doPaciente.criadaEm.toISOString()}`,
      kind: 'depois',
      alvo: new Date(doPaciente.criadaEm.getTime() + 5 * 60_000),
      limiteMs: 60 * 60_000,
      textoInterno: `⏰ Paciente sem resposta: a última mensagem dele («${ultimaDele}») está há mais de 5 minutos sem resposta de ninguém. Responda agora (prioridade → alta).`,
    });
  }
  // 5) Alertas da Sofia (precisam dos fatos do banco): «disse que marcou e não marcou» e «agendamento perdido»
  if (c.fatos && !tratamento) {
    const marcou = c.fatos.eventos.filter((e) => e.tipo === 'marcou');
    const consultaDePeEm = (em: Date) => !!consulta && SITUACOES_DE_PE.has(situ) && consulta.data.iso >= diaEmBelem(em);
    const promessa = c.fatos.falasDaSofia.map((f) => ({ f, p: detectarPromessa(f.texto) })).find((x) => x.p);
    if (promessa?.p && !marcou.length && !consultaDePeEm(promessa.f.em)) {
      saida.push({
        regra: 'alerta-prometeu-sem-marcar',
        modelo: 'interna:prometeu-sem-marcar',
        interna: 'prometeu-sem-marcar',
        chave: `prometeu@${diaEmBelem(promessa.f.em)}`,
        kind: 'depois',
        alvo: new Date(promessa.f.em.getTime() + 10 * 60_000),
        limiteMs: 6 * HORA,
        textoInterno: `⚠️ A Sofia disse ao paciente «${promessa.p.trecho.replace(/\s+/g, ' ').slice(0, 160)}»${promessa.p.quando ? ` (${promessa.p.quando})` : ''}, mas não há consulta marcada. Ligue para o paciente e marque.`,
      });
    }
    const oferta = c.fatos.eventos.filter((e) => e.tipo === 'ofereceu').sort((x, y) => y.em.getTime() - x.em.getTime())[0];
    if (oferta && !marcou.some((e) => e.em.getTime() >= oferta.em.getTime() - 60_000) && !consultaDePeEm(oferta.em)) {
      const adiou = lerData(a.retomar_em) !== null || str(a.motivo_espera) !== '';
      const respondeu = c.fatos.falasDaSofia.some((f) => f.em.getTime() > oferta.em.getTime() + 60_000) || (!!doPaciente && doPaciente.criadaEm.getTime() > oferta.em.getTime());
      // adiou (a retomada cuida) e nunca respondeu (a régua de follow-up cuida) não são venda perdida: sem alarme falso
      if (!adiou && respondeu) {
        saida.push({
          regra: 'alerta-agendamento-perdido',
          modelo: 'interna:agendamento-perdido',
          interna: 'agendamento-perdido',
          chave: `perdido@${diaEmBelem(oferta.em)}`,
          kind: 'depois',
          alvo: new Date(oferta.em.getTime() + 90 * 60_000),
          limiteMs: 14 * HORA,
          textoInterno: `⚠️ Agendamento perdido: a Sofia ofereceu horários (${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', hour: '2-digit', minute: '2-digit' }).format(oferta.em)}) e a consulta não foi marcada, mas o paciente respondeu. Vale retomar antes que esfrie.`,
        });
      }
    }
  }

  // retorno de 60 dias depois da alta (no Kommo fica no funil Comercial, etapa RETORNO PÓS-TRATAMENTO)
  const alta = lerData(a.data_alta);
  if (alta && str(a.categoria_consulta) === 'Retorno após tratamento') {
    saida.push({ regra: 'alta-retorno-60d', modelo: 'parau_alta_retorno_60d', chave: `alta@${alta.iso}`, kind: 'depois', alvo: emBelem(somarDias(alta, 60), 9) });
  }

  if (tratamento) {
    const entrou = (valor: string) => (etapaTratamento === valor ? novo('etapa_tratamento', valor) : null);
    // alta: na hora e, sem avaliação no Google, 48 h depois
    const naAlta = entrou('Alta');
    if (naAlta) {
      const chave = `alta@${naAlta.desde.toISOString()}`;
      saida.push({ regra: 'alta-conclusao', modelo: 'parau_alta_conclusao', chave, kind: 'depois', alvo: naAlta.desde });
      if (!ehSim(a.deixou_avaliacao_google)) saida.push({ regra: 'alta-nps', modelo: 'parau_alta_pesquisa_nps', chave, kind: 'depois', alvo: new Date(naAlta.desde.getTime() + tempo('alta-nps')) });
    }
    // cancelamento: acolhimento na hora; retorno marcado → véspera às 09:00
    const cancelou = entrou('Tratamento cancelado');
    if (cancelou) saida.push({ regra: 'cancelamento-acolhimento', modelo: 'parau_cancelamento_acolhimento', chave: `cancelou@${cancelou.desde.toISOString()}`, kind: 'depois', alvo: cancelou.desde });
    const retorno = lerData(a.data_retorno);
    if (retorno && etapaTratamento === 'Tratamento cancelado') {
      saida.push({ regra: 'cancelamento-retorno', modelo: 'parau_cancelamento_retorno_confirmado', chave: `retorno@${retorno.iso}`, kind: 'antes', teto: emBelem(retorno, 8), alvo: emBelem(somarDias(retorno, -1), 9) });
    }
    if (etapaTratamento === 'Em tratamento') {
      // sessão: 3 h antes (precisa da hora)
      const sessao = momento(a.proxima_sessao, a.hora_sessao);
      // «Confirmado» é a situação da CONSULTA da agenda: só vale para esta sessão se a consulta é uma SESSÃO e é a MESMA (dia e hora). Outro dia é a confirmação de
      // uma consulta antiga; outra hora no mesmo dia é outra sessão; uma avaliação ou retorno no mesmo dia não confirma a sessão
      const sessaoJaConfirmada = jaConfirmou && ehSessao && !!sessao && !!consulta && consulta.chave === sessao.chave;
      if (sessao?.hora) {
        const teto = instante(sessao, 0);
        saida.push(semPedidoSe(sessaoJaConfirmada, { regra: 'sessao-dia', modelo: 'parau_sessao_confirmacao_dia', chave: sessao.chave, kind: 'antes', teto, alvo: new Date(teto.getTime() - tempo('sessao-dia')), momento: sessao }));
      }
      // metade das sessões: chegou a etiqueta `aderencia-meio`
      const meio = c.etiquetas.includes('aderencia-meio') ? novo('etiqueta:aderencia-meio') : null;
      if (meio) saida.push({ regra: 'sessao-aderencia-meio', modelo: 'parau_sessao_aderencia_meio', chave: `meio@${meio.desde.toISOString()}`, kind: 'depois', alvo: meio.desde });
      // faltou à sessão: «Compareceu à última sessão» passou a Não
      const faltouSessao = str(a.compareceu_ultima_sessao) === 'Não' ? novo('compareceu_ultima_sessao', 'Não') : null;
      if (faltouSessao) saida.push({ regra: 'sessao-falta', modelo: 'parau_sessao_falta', chave: `faltou-sessao@${diaEmBelem(faltouSessao.desde)}`, kind: 'depois', alvo: faltouSessao.desde });
      // exame pedido e já avisado: cobra o documento 120 h depois da consulta
      if (consulta && str(a.motivo_nao_fechamento) === 'Solicitado exames' && c.etiquetas.includes('pendencia-exame-avisado') && !consultaAnteriorAVista(consulta)) {
        saida.push({ regra: 'pendencia-documento', modelo: 'parau_pendencia_documento', chave: consulta.chave, kind: 'depois', alvo: new Date(instante(consulta, HORA_PADRAO_DEPOIS).getTime() + tempo('pendencia-documento')) });
      }
    }
  }
  // a mesma regra com a mesma chave é o MESMO envio, venha de qual caminho vier (o «feitos» também vale entre ciclos)
  const vistosNoCiclo = new Set<string>();
  // quem PEDIU para não receber não recebe nem lembrete/Pix/pós-atendimento; a nota interna para a equipe continua
  const pedidoExplicito = pediuParaNaoReceber(c.etiquetas);
  return saida
    .filter((k) => !pedidoExplicito || !!k.interna)
    .filter((k) => {
      const id = `${k.regra}|${k.chave}`;
      if (vistosNoCiclo.has(id)) return false;
      vistosNoCiclo.add(id);
      return true;
    })
    // o principal já está «Confirmado»: o outro horário (talvez só «Agendado») NÃO é dado como coberto, o lembrete dele sai por conta própria
    .map((k) => {
      if (!k.cobre || situ !== 'Confirmado') return k;
      const { cobre: _naoCobre, ...resto } = k;
      return resto;
    })
    // modelo trocado na tela «Robôs» (só vale para quem fala com o paciente; a aprovação na Meta o worker confere na hora de enviar)
    .map((k) => {
      // o ajuste da tela «Robôs» é guardado pelo nome ORIGINAL do modelo (`regra|modelo do código`), mesmo quando o candidato já virou o «sem pedido»
      const novo = k.interna ? undefined : ajustes?.modelos?.get(`${k.regra}|${k.modeloComPedido ?? k.modelo}`);
      if (!novo) return k;
      const { modeloComPedido: _semReserva, ...resto } = k;
      return { ...resto, modelo: novo };
    });
}

/**
 * As mensagens que tratam a pessoa como LEAD que sumiu («tentei te ligar», «faz um tempo desde a nossa última conversa», «fiquei sem a sua resposta»,
 * «quer que eu veja os horários?»). Quem já tem consulta marcada ou avaliou há pouco não as recebe: o texto não combina com o caso e o paciente (idoso, na maioria)
 * não entende. Depois da avaliação quem fala com ele é a sequência de decisão (4/7/30 dias), que tem o texto certo.
 */
export const RETOMADAS_DE_LEAD: ReadonlySet<string> = new Set(['followup-48h', 'followup-96h', 'followup-120h', 'sdr-retomada', 'sdr-reativacao']);
/** Até quantos dias depois de uma consulta ATENDIDA a pessoa ainda conta como «avaliou há pouco». */
export const DIAS_DE_AVALIACAO_RECENTE = 30;

/**
 * A conversa tem consulta de pé (hoje em diante, Agendado/Confirmado/Remarcado) ou foi atendida (situação «Atendido») nos últimos
 * `DIAS_DE_AVALIACAO_RECENTE` dias, contados em Belém a partir de `agora`. Função pura, sobre os mesmos campos que a régua já lê.
 */
export function temConsultaOuAvaliouRecente(attrs: Record<string, unknown>, agora: Date): boolean {
  const dia = lerData(attrs.data_consulta);
  const hoje = lerData(diaEmBelem(agora));
  if (!dia || !hoje) return false;
  const situ = str(attrs.situacao_consulta);
  if (SITUACOES_DE_CONSULTA_DE_PE.has(situ) && dia.iso >= hoje.iso) return true;
  return situ === 'Atendido' && dia.iso <= hoje.iso && dia.iso >= somarDias(hoje, -DIAS_DE_AVALIACAO_RECENTE).iso;
}

/** A regra é uma retomada de lead que NÃO vale para esta conversa agora (ela tem consulta de pé ou avaliou há pouco)? Uma conta só, para o envio e para a prévia do preenchimento retroativo. */
export function retomadaSegurada(regra: string, attrs: Record<string, unknown>, agora: Date): boolean {
  return RETOMADAS_DE_LEAD.has(regra) && temConsultaOuAvaliouRecente(attrs, agora);
}

/** O que o texto da reativação mostra em «Aqui é {{2}}»: o primeiro nome de quem atende, ou «a equipe» (a reativação por etiqueta exige atendente). */
function paraRenderizar(regra: string, c: ConversaRegua): ConversaRegua {
  return regra === 'rotina-reativacao' ? { ...c, atendente: primeiroNome(c.atendente ?? '') ?? 'a equipe' } : c;
}

/**
 * Até quando a regra ainda vale. Com `janelas` PRÓPRIAS (a unidade escreveu a sua, que pode fechar fim de semana e feriado), o follow-up que vence com a régua fechada espera a próxima abertura:
 * vale até 12 h DEPOIS dela, como o degrau do Perdido já fazia (F1). Isso vale TAMBÉM para as regras com prazo próprio (`limiteMs`: reativação, esquecidos, aniversário), cujo
 * prazo contado do alvo ficava menor que o fechamento (feriado colado no fim de semana fecha a janela por mais de 3 dias e, como cada degrau exige o anterior, matava a escada
 * inteira): o prazo é o MAIOR entre o dele e «abertura + 12 h». As regras que falam de «hoje» não esperam.
 */
export function limiteDe(k: Candidato, janelas?: JanelasDaRegua): Date {
  if (k.kind === 'depois' || k.limiteMs !== undefined) {
    const proprio = k.alvo.getTime() + (k.limiteMs ?? ATRASO_MAX_DEPOIS_MS);
    const espera = k.kind === 'depois' && janelas?.propria && tipoDaRegra(k.regra) === 'follow-up' && !REGRAS_QUE_NAO_ESPERAM.has(k.regra);
    return new Date(espera ? Math.max(proprio, proximaAberturaDa(k.alvo, janelas.followUp).getTime() + ATRASO_MAX_DEPOIS_MS) : proprio);
  }
  const ate = k.alvo.getTime() + ATRASO_MAX_ANTES_MS;
  // exclusivo: na hora da própria consulta o lembrete já não faz sentido
  return new Date(k.teto ? Math.min(ate, k.teto.getTime() - 1) : ate);
}

/**
 * Função PURA: o que está na hora de mandar para esta conversa. `memoria.vistos` já deve conter a observação de agora
 * (`atualizarVistos`). Remarcar muda a chave; repetir não acontece (`memoria.feitos`).
 */
export function decidirRegua(c: ConversaRegua, memoria: Memoria, agora: Date, unidade: DadosDaUnidade, ajustes?: AjustesDaRegua): Decisao {
  const disparos: Disparo[] = [];
  const perdidas: string[] = [];
  const aberta = janelaAberta(agora);
  const seguradas: string[] = [];
  const candidato = { calou: [] as EventoDeCandidato[], calaria: [] as EventoDeCandidato[] };
  const todos = candidatos(c, memoria.vistos, ajustes);
  const recente = (f: string): boolean => {
    const quando = memoria.feitosEm?.get(f);
    return !quando || agora.getTime() - quando.getTime() < 30 * DIA;
  };
  const emSequencia = todos.some((k) => REGRAS_DAS_SEQUENCIAS.has(k.regra)) || [...memoria.feitos].some((f) => REGRAS_DAS_SEQUENCIAS.has(f.split('|')[0]!) && recente(f));
  for (const k of todos) {
    if (agora.getTime() < k.alvo.getTime()) continue;
    if (memoria.feitos.has(`${k.regra}|${k.chave}`)) continue;
    // os esquecidos NÃO rodam em conversa que está numa sequência de FALTA ou de DECISÃO pós-consulta, aberta ou concluída nos últimos 30 dias: uma sequência exclui a outra
    if (k.regra.startsWith('esquecido-') && emSequencia) continue;
    // 24 h desde o degrau anterior: o atrasado pelo teto/domingo não sai junto com o seguinte
    if (k.requer) {
      if (disparos.some((x) => x.regra === k.requer && x.chave === (k.requerChave ?? k.chave))) continue;
      const antes = memoria.feitosEm?.get(`${k.requer}|${k.requerChave ?? k.chave}`);
      if (antes && agora.getTime() - antes.getTime() < DIA) continue;
    }
    // a vida do contato: no máximo `MAX_REATIVACOES_POR_CONTATO` reativações da rotina (depois disso ele não é mais ex-lead, é caso perdido)
    if (REGRAS_DA_REATIVACAO.has(k.regra) && (memoria.reativacoes ?? 0) >= MAX_REATIVACOES_POR_CONTATO) continue;
    // o MESMO modelo de reativação não sai duas vezes para o mesmo contato: se a SDR (`sdr-reativacao`, por etiqueta) já mandou, a rotina espera, e vice-versa
    // (só o que REALMENTE saiu conta: a linha de seco da rotina, que só registra, nunca segura a SDR)
    const mandados = memoria.mandados ?? memoria.feitos;
    if (k.regra === 'rotina-reativacao' && [...mandados].some((f) => f.startsWith('sdr-reativacao|'))) continue;
    if (k.regra === 'sdr-reativacao' && [...mandados].some((f) => f.startsWith('rotina-reativacao|'))) continue;
    // «um degrau por vez, sem pular»: o degrau anterior (mesma chave) precisa ter saído (no papel também conta)
    if (k.requer && !memoria.feitos.has(`${k.requer}|${k.requerChave ?? k.chave}`)) continue;
    // unidade sem antecipado: ninguém cobra Pix (a marca «Pagamento antecipado» na conversa não vale ali)
    if (unidade.semAntecipado && REGRAS_DE_COBRANCA.has(k.regra)) continue;
    // a hora em que SAI (agora), não a prevista: depois do último instante ou no dia da consulta, esta mensagem perdeu o sentido
    if (k.saiAte && agora.getTime() > k.saiAte.getTime()) continue;
    if (k.saiAntesDoDia && diaEmBelem(agora) >= k.saiAntesDoDia) continue;
    const limite = limiteDe(k, ajustes?.janelas);
    if (agora.getTime() > limite.getTime()) {
      if (agora.getTime() - limite.getTime() <= JANELA_DO_LOG_PERDIDA_MS) perdidas.push(k.regra);
      continue;
    }
    // a janela da REGRA: serviço e notas internas na de sempre; follow-up/resgate na da unidade (todo dia 08–21 h na rede da Suzanne). Sem `janelas`, a de sempre para todos.
    if (!(ajustes?.janelas ? janelaEstaAberta(agora, janelaDaRegra(k.regra, ajustes.janelas)) : aberta)) continue;
    // horário próprio do robô (aniversário: 9–12 h de Belém), além da janela de sempre
    if (k.janela) {
      const h = new Date(agora.getTime() - UTC_MENOS_3).getUTCHours();
      if (h < k.janela[0] || h >= k.janela[1]) continue;
    }
    // retomada de lead para quem já tem consulta ou avaliou há pouco: o texto não combina com o caso (não registra: se a consulta cair, a regra ainda vale dentro do prazo).
    // Só conta como «segurada» a que sairia AGORA (no prazo e na janela): a que já passou do prazo não vira linha de log a cada ciclo.
    if (retomadaSegurada(k.regra, c.attrs, agora)) {
      if (!seguradas.includes(k.regra)) seguradas.push(k.regra);
      continue;
    }
    // retomada de lead para quem NÃO é lead (etiqueta `nao-lead`: clínica, fornecedor, spam — nao-lead.ts, 24/12/2026): não sai. Como a guarda acima, não registra nada:
    // se a equipe tirar a etiqueta, a regra volta a valer dentro do prazo.
    if (RETOMADAS_DE_LEAD.has(k.regra) && temEtiquetaNaoLead(c.etiquetas)) continue;
    // retomada de lead para candidato a vaga: quem pede emprego não é lead de paciente. Vem DEPOIS da guarda da consulta (quem voltou como paciente e marcou nunca chega aqui) e,
    // como ela, não registra nada: se a equipe tirar a etiqueta, a regra ainda vale dentro do prazo. Em «seco» a mensagem sai como sempre e só se anota que a chave calaria.
    if (ajustes?.calarCandidato && RETOMADAS_DE_LEAD.has(k.regra) && conversaDeCandidato(c.etiquetas)) {
      if (ajustes.calarCandidato === 'ligado') {
        if (!candidato.calou.some((e) => e.regra === k.regra && e.chave === k.chave)) candidato.calou.push({ regra: k.regra, chave: k.chave });
        continue;
      }
      if (!candidato.calaria.some((e) => e.regra === k.regra && e.chave === k.chave)) candidato.calaria.push({ regra: k.regra, chave: k.chave });
    }
    if (k.interna) {
      disparos.push({ regra: k.regra, chave: k.chave, modelo: k.modelo, texto: k.textoInterno ?? DESCRICAO_INTERNA[k.interna], variaveis: null, faltando: [], alvo: k.alvo, interna: k.interna });
      continue;
    }
    const r = renderizar(k.modelo, paraRenderizar(k.regra, c), unidade, k.momento);
    if (r.faltando.length && memoria.feitos.has(`${k.regra}${SUFIXO_FALTA}|${k.chave}`)) continue;
    const original = k.modeloComPedido && r.texto !== null ? renderizar(k.modeloComPedido, c, unidade, k.momento) : null;
    const reserva = original?.texto != null && original.variaveis ? { reserva: { modelo: k.modeloComPedido!, texto: original.texto, variaveis: original.variaveis } } : {};
    disparos.push({ regra: k.regra, chave: k.chave, modelo: k.modelo, texto: r.texto, variaveis: r.variaveis, faltando: r.faltando, alvo: k.alvo, limite, ...reserva, ...(k.cobre ? { cobre: k.cobre } : {}) });
  }
  return { disparos, perdidas, ...(seguradas.length ? { seguradas } : {}), ...(candidato.calou.length || candidato.calaria.length ? { candidato } : {}) };
}

/** Por onde a mensagem iria: texto livre (caixa sem janela, ou janela de 24 h aberta) ou template aprovado (janela fechada). */
export type ViaDoEnvio =
  | { tipo: 'texto'; motivo?: string }
  | { tipo: 'template'; nome: string; variaveis: string[]; aprovado: boolean; motivo?: string; problema?: string };

/** `{{1}}=Maria, {{2}}=17/11 às 14:30` */
export const descreverVariaveis = (v: readonly string[]): string => (v.length ? v.map((x, i) => `{{${i + 1}}}=${x}`).join(', ') : 'sem variáveis');

/**
 * A janela de 24 h está aberta? `ultimaDoPaciente` = quando o paciente escreveu por último (null = nunca escreveu: fechada).
 * Fecha com folga (FOLGA_DA_JANELA_MS) para o texto não chegar ao Chatwoot depois do prazo.
 */
export function janelaDe24hAberta(ultimaDoPaciente: Date | null, agora: Date): boolean {
  if (!ultimaDoPaciente || !Number.isFinite(ultimaDoPaciente.getTime())) return false;
  return agora.getTime() - ultimaDoPaciente.getTime() < JANELA_24H_MS - FOLGA_DA_JANELA_MS;
}

/** A nota privada que o modo seco deixa na conversa. `via` só existe em caixa de WhatsApp Cloud (nas outras a nota fica como sempre foi). */
export function notaDoSeco(d: Disparo, via?: ViaDoEnvio): string {
  if (d.interna) return `🧪 [SECO] Régua «${d.regra}» — faria agora: ${d.texto ?? DESCRICAO_INTERNA[d.interna]}`;
  if (d.texto === null) return `🧪 [SECO] Régua «${d.regra}» — NÃO enviaria agora, falta: ${d.faltando.join('; ')}.`;
  if (!via) return `🧪 [SECO] Régua «${d.regra}» — enviaria agora:\n\n${d.texto}`;
  if (via.tipo === 'texto') return `🧪 [SECO] Régua «${d.regra}» — enviaria agora, como TEXTO (${via.motivo ?? 'janela de 24 h aberta'}):\n\n${d.texto}`;
  return (
    `🧪 [SECO] Régua «${d.regra}» — enviaria agora pelo template ${via.nome} com ${descreverVariaveis(via.variaveis)} (${via.motivo ?? 'janela de 24 h fechada'}):\n\n${d.texto}` +
    (via.aprovado ? '' : `\n\n⚠️ O template ${via.nome} ${via.problema ?? 'ainda não está aprovado na Meta'}: no ligado, não enviaria (deixaria uma nota).`)
  );
}

/**
 * As regras internas da qualificação medem "parado desde a última mensagem". A listagem traz a última mensagem que não é
 * atividade — que pode ser uma NOTA (inclusive as do seco). Nesse caso o worker busca a última pública desta conversa.
 */
export function precisaUltimaPublica(c: ConversaRegua): boolean {
  return ETAPAS_DE_QUALIFICACAO.has(str(c.attrs.etapa)) && !!c.ultima?.privada;
}

/** Converte uma mensagem crua do Chatwoot (listagem ou /messages). null = atividade/modelo ou inválida. */
export function resumoDaMensagem(m: any): MensagemResumo | null {
  const tipo = Number(m?.message_type);
  if (!m || ![0, 1, 3].includes(tipo)) return null;
  return {
    saida: tipo === 1 || tipo === 3,
    // a nossa mensagem de espera (crm-demora) vale como NOTA para a régua: não é conversa. Sem isto o «sem-resposta-24h» contaria do último «nosso»
    // e marcaria como «Não interagiu» o paciente que a equipe deixou sem resposta; a última pública de verdade é buscada por `precisaUltimaPublica`
    privada: m.private === true || ehMensagemDeEspera(m),
    autorId: Number.isInteger(Number(m?.sender?.id)) && m?.sender?.id !== null ? Number(m.sender.id) : null,
    autorTipo: typeof m?.sender?.type === 'string' ? m.sender.type.toLowerCase() : null,
    criadaEm: new Date(Number(m.created_at) * 1000 || 0),
    ...(m?.content_attributes?.regua === true ? { daRegua: true } : {}),
    ...(tipo === 1 && !m?.sender && (m?.content_attributes?.external_echo === true || m?.content_attributes?.external_echo === 'true') ? { eco: true } : {}),
    ...(typeof m.content === 'string' && m.content.trim() ? { texto: m.content.trim().slice(0, 300) } : {}),
  };
}

/** Regra 28: a etiqueta `respondeu-pelo-celular`. 'por' | 'tirar' | null (nada a fazer). */
export function decidirEtiquetaCelular(c: ConversaRegua, slug: string): 'por' | 'tirar' | null {
  const u = c.ultima;
  // nota privada (inclusive as do seco) não diz quem respondeu por último; mensagem do paciente não muda a etiqueta
  if (!u || u.privada || !u.saida || u.autorTipo !== 'user') return null;
  const tem = c.etiquetas.includes(ETIQUETA_CELULAR);
  if (ehUsuarioCelular(u.autorId, slug)) return tem ? null : 'por';
  return tem ? 'tirar' : null;
}

/**
 * Uma conversa da listagem do Chatwoot → o que a régua precisa. null = não é paciente (grupo, bot do Evolution).
 * `last_non_activity_message` vem na própria listagem: nenhuma chamada por conversa.
 */
export function conversaDoChatwoot(raw: any, mapa?: MapaDeEtapas | null): ConversaRegua | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const sender = raw?.meta?.sender ?? {};
  const identificador = str(sender.identifier);
  const adicionais = raw?.additional_attributes ?? {};
  if (/@g\.us$/i.test(identificador) || str(adicionais.type).toLowerCase() === 'group' || adicionais.group === true) return null;
  if (str(sender.phone_number) === TELEFONE_BOT_EVOLUTION) return null;
  const ultima = resumoDaMensagem(raw?.last_non_activity_message);
  const conversa: ConversaRegua = {
    id,
    nome: str(sender.name),
    etiquetas: Array.isArray(raw?.labels) ? raw.labels.map(String) : [],
    // `etapa` e `etapa_tratamento` entram como PAPEL (o nome da conta vira o do molde): a régua só conhece papéis. Sem mapa: o mesmo objeto de sempre.
    attrs: raw?.custom_attributes && typeof raw.custom_attributes === 'object' ? papeisDosAtributos(mapa, raw.custom_attributes) : {},
    criadaEm: new Date(Number(raw?.created_at) * 1000 || 0),
    atendente: str(raw?.meta?.assignee?.name) || null,
    ...(Object.keys(datasDaCopia(raw?.custom_attributes)).length ? { quandoDaCopiaDoCartaoUnico: datasDaCopia(raw?.custom_attributes) } : {}),
    ultima,
    telefone: str(sender.phone_number),
    ...(Number.isInteger(Number(sender.id)) && Number(sender.id) > 0 ? { contatoId: Number(sender.id) } : {}),
    ...(typeof raw?.priority === 'string' && raw.priority ? { prioridade: raw.priority } : {}),
    // lido dos atributos COMO O CHATWOOT OS TEM (nomes da conta), nunca em papel: o valor copiado foi gravado assim
    ...(camposDeCopia(raw?.custom_attributes).length ? { camposDeCopiaDoCartaoUnico: camposDeCopia(raw?.custom_attributes), origemDaCopiaDoCartaoUnico: origensDaCopia(raw?.custom_attributes) } : {}),
    ...(importadaDaKommo(raw) && Array.isArray(raw.additional_attributes[KOMMO_CAPI_INICIAL]) ? { kommoCapiInicial: raw.additional_attributes[KOMMO_CAPI_INICIAL].map(String) } : {}),
  };
  // o mapa de etapas da conta vai junto, MAS fora do que se enumera (JSON, spread, deepEqual): `atualizarVistos` o usa para ler a memória em PAPEL. Sem mapa, a conversa é a de sempre.
  if (!ehMolde(mapa)) Object.defineProperty(conversa, 'mapaDeEtapas', { value: mapa, enumerable: false });
  return conversa;
}
