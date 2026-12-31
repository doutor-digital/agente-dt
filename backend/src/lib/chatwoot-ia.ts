/**
 * IA no Chatwoot (pedido do João, 12/11/2026) — automação `chatwoot-ia`, por unidade, padrão DESLIGADO.
 *
 * Um receptor só para os eventos do Chatwoot (`POST /api/public/chatwoot/evento?k=…`, webhook da CONTA com `message_created`).
 * Para cada mensagem nova DO PACIENTE numa caixa do mapa:
 *  1. ÁUDIO → transcreve (o mesmo serviço do Kommo) e deixa NOTA PRIVADA «🎙️ Transcrição do áudio».
 *  2. SOFIA → espera 60 s sem o paciente escrever, lê as últimas mensagens públicas da conversa e roda a Sofia com as ferramentas
 *     REAIS (`chatwoot-sofia.ts`: horários, cadastro, agendamento e sinal Pix da franquia; campos, etiquetas e etapa no Chatwoot).
 *     - SECO: as ferramentas de leitura são reais; as que escrevem são simuladas. Nada vai ao paciente: deixa NOTA PRIVADA com o que
 *       ela responderia e as ações que tomaria.
 *     - LIGADO: manda a resposta como mensagem PÚBLICA (e o Pix do sinal numa mensagem só dele, e o endereço depois de marcar) e as
 *       ferramentas gravam de verdade. Deixa uma nota privada curta com o que ela fez.
 *
 * Travas: só mensagem recebida (incoming), não privada, de caixa do mapa, fora de grupo; não roda se a equipe respondeu depois da última
 * fala do paciente (conferido de novo na hora de mandar); não responde conversa já passada à equipe nem paciente em tratamento;
 * NÃO responde paciente com cartão ATIVO no Kommo da unidade (decisão 31: quem atende é o Kommo; só nota) nem quando não dá para
 * conferir o Kommo; teto de rodadas da Sofia por unidade por dia (em memória); chave na URL (o log mascara `k=`).
 */
import { emPausa } from './pausa-unidade.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { ETIQUETA_LEMBRETE, eventoDePrimeiraFala } from './chatwoot-lembrete-marca.js';
import { ehDeSemente } from './modo-demonstracao.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { chamar, contaChatwootDoAmbiente, contasDoChatwoot, contextoDoAmbiente, donaDaConta, ehContaDoAmbiente, tokenParaChaveDaConta, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { automacaoNaCaixa, caixasCloudDaAutomacao, caixasDaAutomacao, configDaUnidade, contaDaCaixa, contaDaUnidade, sofiaSoEquipeNaCaixa, unidadeDaCaixa } from './chatwoot-unidades.js';
import { CAIXAS_REGUA, TELEFONE_BOT_EVOLUTION } from './chatwoot-regua.js';
import { FERRAMENTAS_QUE_GRAVAM } from './chatwoot-um-cerebro.js';
import { ultimaSaidaDaConversa, type UltimaSaida } from './chatwoot-trava-horario.js';
import { aplicarEtiqueta, eventoDeEtiqueta, portasDaPonte, type PortasDaPonte } from './chatwoot-etiquetas.js';
import { regraDaEquipe } from './equipe-entrou.js';
import { herdarPausaDoContato, pausaDoContatoLigada, pausarPorHeranca, portaDaPausaEmFila } from './chatwoot-pausa-do-contato.js';
import { ecoAutomaticoLigado, ecoEhAutomatico, ehEcoAutomatico, marcarEcoAutomatico, devoEscreverANota, NOTA_ECO_AUTOMATICO } from './chatwoot-eco-automatico.js';
import { ETIQUETA_PAUSA, eventoDePausa, eventoDeReativacao, opcoesDaPausaDoAviso, robosDaConta, pausar, portaDaPausaDoChatwoot, reativar, comVoltaPorAnuncio, reativarPorAnuncioNovo, resolverFicaComAEquipe, type PortaDaPausa } from './chatwoot-pausa.js';
import { aplicarResolucao, eventoDeResolucao, portasDoResolver, type PortasDoResolver } from './chatwoot-resolver.js';
import { aplicarReferralDoKapso, mensagemParaConsultar, type ReferralDoKapso } from './kapso-referral.js';
import { etiquetarAnuncio, falaParaFormulario, portasDaOrigem, portasDoFormulario, preencherFormulario, preencherOrigem, type PortasDaOrigem, type PortasDoFormulario } from './chatwoot-origem.js';
import { noConviteDoCrm } from './chatwoot-convite-whatsapp.js';
import { noAvisoDeConteudo } from './crm-avisos-conteudo/gancho.js';
import { contextoDaContaDoEvento } from './crm-avisos-conteudo/portas.js';
import { estadoDaTravaDeEtapa, naGuardaDeEtapa } from './chatwoot-etapa-guarda.js';
import { naQualificacaoDoAgendado } from './chatwoot-qualificacao-do-agendado.js';
import { anexosDaMensagem } from './crm-avisos-conteudo/regras.js';
import { notaDoAnuncio, portasDaNota, type PortasDaNota } from './chatwoot-anuncio.js';
import { transcribeAudio } from '../services/transcription.service.js';
import { ESPERA_DA_LEITURA_MS, ehMiniaturaDeAnuncio, falaDosAnexos, leiturasDasNotas, lerOsAnexos, lerPelaVisao, novoEstadoDosAnexos, semMarcasNossas, urlsParaLer, type EstadoDosAnexos, type LeituraDeAnexo } from './chatwoot-leitura-de-anexo.js';
import { registrarEventoDaSofia, registrarRespostaDaSofia, ultimaFalaDoPaciente, type EventoDaSofia } from './sofia-avaliacoes.js';
import { portaDoRobo, tokenDoRobo } from './chatwoot-sofia-bot.js';
import { ehMensagemDeEspera } from './crm-demora/marca.js';
import { atendimentoLigado, comecarAtendimento, conferirAtendimento, encerrarAtendimento, eventoDeAtendimento, portaDoAtendimento } from './chatwoot-sofia-atendendo.js';
import { rodarTesteDaSofia } from '../controllers/playground.controller.js';
import { cartaoNoKommoDaUnidade } from './chatwoot-cartao-kommo.js';
import { confereCartaoNoKommo, kommoCortado, kommoNaoAtendeCaixa, tratamentoNaFranquia } from './kommo-cortado.js';
import { consultarFranquia } from './paciente-em-tratamento.js';
import { agendarIndice } from './franquia-indice-telefones.js';
import { foraDoHorarioDaIa } from './chatwoot-horario-da-ia.js';
import { avisoDePrecoSegurado, textoDosValores } from './chatwoot-preco-unico.js';
import { dataPorExtenso } from './feriados.js';
import { conferirSofiaParou, DESFECHOS_QUE_PARAM, estadoDoAlerta, minutosDoAlerta, retomarDoRegistro, type EventoDoRegistro } from './chatwoot-sofia-parou.js';
import type { CartaoNoKommo } from './chatwoot-cartao-kommo.js';
import { juntarCartaoAntesDeLer } from './chatwoot-cartao-unico.js';
import { mudarEtiquetas, portaDoChatwoot, type ConversaLida, type PortaDoChatwoot } from './chatwoot-porta.js';
import { estadoDoJaRespondido, ID_JA_RESPONDIDO, jaRespondidoDaConversa, TOTAL_DE_TEMAS } from './chatwoot-ja-respondido.js';
import { contextoDoPaciente, ID_CONTEXTO, portaDoContextoNoChatwoot, TAMANHO_DA_PAGINA } from './chatwoot-contexto-paciente.js';
import { ColetorDoContexto, gravarSemEsperar, registrarLeituraDoChatwoot, registroDoContextoLigado, type EntradaDoColetor } from './registro-do-contexto.js';
import { argumentosDoEnxerga, enxergarOPacienteNoChatwoot, FONTES_DO_ENXERGA, type ResultadoDoEnxerga } from './chatwoot-enxerga-paciente.js';
import { combinadoPelaEquipe, consultaDosAtributos, consultasReaisDoPaciente, diaEHoraNoFuso, divergenciaDoCombinado, idsDaIntegracao, type ConsultaReal } from './chatwoot-horario-combinado.js';
import { SpineService } from '../services/spine.service.js';
import { conversaJaAcabou } from './encerramento.js';
import { falaComHora, mensagensDaConversa } from './crm-demora/regras.js';
import { avisarJoao } from './alerta-whatsapp.js';
import { chaveDoAviso, textoDoAviso } from './aviso-de-agendamento.js';
import { fusoDaUnidade } from './fuso.js';
import { notasDaRodada } from './chatwoot-notas-da-equipe.js';
import { hojeDaUnidade, resumoDaPassagem } from './chatwoot-resumo-passagem.js';
import { avisosDaPassagem } from './chatwoot-aviso-passagem.js';
import { diaDoTetoDaSofia } from './chatwoot-sofia-responde.js';
import { marcarEscrito } from './chatwoot-fala-escrita.js';
import { ETAPAS_PROTEGIDAS, gravarEtapaDoResgate, motivoDeNaoResponder, passarParaEquipeNoChatwoot, rodarSofiaDoChatwoot, type Fala, type ModoDaSofia, type ResultadoDaSofia } from './chatwoot-sofia.js';
import { criarAbridorDoBanco, rastroDoTurnoLigado } from './chatwoot-rastro-do-turno.js';

/** O rastro do turno da Sofia no banco (execution_traces + passos + llm_calls.trace_id); só registra. */
const abridorDoRastro = criarAbridorDoBanco();

export type { Fala };

/**
 * A etapa em que a conversa está AGORA, para quem passa para a equipe: entre a que a rodada terminou (`r.etapa`), a relida e a lida antes, a PROTEGIDA vence
 * (quem tem consulta de pé não vira «Esperando humano»); sem protegida, a mais nova que não está vazia (relida, depois a da rodada, depois a lida antes).
 */
export function etapaParaPassagem(candidatas: ReadonlyArray<unknown>): string {
  const limpas = candidatas.map((c) => (typeof c === 'string' ? c.trim() : ''));
  return limpas.find((e) => ETAPAS_PROTEGIDAS.has(e)) ?? [limpas[1], limpas[0], limpas[2]].find((e) => !!e) ?? '';
}

export const ID_IA = 'chatwoot-ia';
export const ESPERA_SOFIA_MS = 60_000;
export const TETO_SOFIA_POR_DIA = 300;
/**
 * quanto o «Sofia atendendo» espera o anúncio (e o formulário, que vem em fila depois dele) da mesma mensagem. Os que somam/tiram etiqueta por `mudarEtiquetas` (anúncio,
 * formulário, «sofia-atendendo», chatwoot-porta.ts) entram numa fila única por conversa e releem a lista dentro dela, então entre ELES passar de 8 s não desfaz nada. Os outros
 * escritores de etiqueta (pausa, resolver, «Perdido», régua) AINDA gravam a lista inteira fora dessa fila: a espera continua valendo para não correr com eles.
 */
export const ESPERA_DO_ANUNCIO_MS = 8_000;
/** quantas mensagens públicas da conversa a Sofia lê */
export const MAX_MENSAGENS_LIDAS = 24;
const MAX_TEXTO_ACAO = 160;

export function chaveDoEvento(tokenChatwoot: string): string {
  return createHmac('sha256', tokenChatwoot).update('chatwoot-evento-v1').digest('hex').slice(0, 32);
}

export function chaveDoEventoConfere(tokenChatwoot: string | undefined, recebida: unknown): boolean {
  if (!tokenChatwoot || typeof recebida !== 'string' || recebida.length !== 32) return false;
  const a = Buffer.from(chaveDoEvento(tokenChatwoot));
  const b = Buffer.from(recebida);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface MensagemDoPaciente {
  conversa: number;
  caixa: number;
  slug: string;
  audios: string[];
  /** os endereços das fotos e PDFs da mensagem (a visão lê até 3 e deixa uma nota por leitura: chatwoot-leitura-de-anexo.ts); ausente = nenhum */
  anexos?: string[];
  /** id da mensagem do paciente no Chatwoot (o corpo do webhook é a própria mensagem); a nota de transcrição o carrega para a tela casar sem dúvida */
  mensagem?: number | null;
}

/** Corpo do webhook do Chatwoot → mensagem do paciente numa caixa do mapa, ou null. */
// o padrão são as caixas em que a SOFIA atende: toda caixa sem lista de automações (as de sempre) + as que listam `chatwoot-ia` (o 0153)
export function mensagemDoPaciente(corpo: any, caixas: Readonly<Record<number, string>> = caixasDaAutomacao(ID_IA)): MensagemDoPaciente | null {
  if (corpo?.event !== 'message_created') return null;
  const tipo = corpo?.message_type;
  if (!(tipo === 'incoming' || tipo === 0)) return null;
  if (corpo?.private === true) return null;
  const conversa = Number(corpo?.conversation?.id);
  const caixa = Number(corpo?.conversation?.inbox_id ?? corpo?.inbox?.id);
  const slug = caixas[caixa];
  if (!Number.isInteger(conversa) || conversa <= 0 || !slug) return null;
  // grupo de WhatsApp não é paciente
  const ident = String(corpo?.sender?.identifier ?? corpo?.conversation?.meta?.sender?.identifier ?? '');
  if (/@g\.us$/i.test(ident)) return null;
  // o robô da própria Evolution (contato «+123456», que ela cria em toda instância nova para mostrar o QR e o estado da conexão) não é paciente: a Sofia respondeu a ele em Parauapebas (09/12/2026, conversa 2830).
  // A régua já o filtra em `conversaDoChatwoot`; este é o mesmo filtro na porta da Sofia.
  const fones = [corpo?.sender?.phone_number, corpo?.conversation?.meta?.sender?.phone_number, corpo?.contact?.phone_number].map((f) => String(f ?? '').replace(/\s/g, ''));
  if (fones.includes(TELEFONE_BOT_EVOLUTION)) return null;
  const anexos: any[] = Array.isArray(corpo?.attachments) ? corpo.attachments : [];
  const audios = anexos.filter((a) => String(a?.file_type) === 'audio' && typeof a?.data_url === 'string').map((a) => String(a.data_url));
  const mensagem = Number(corpo?.id);
  const fotos = urlsParaLer(corpo);
  return { conversa, caixa, slug, audios, ...(fotos.length ? { anexos: fotos } : {}), ...(Number.isInteger(mensagem) && mensagem > 0 ? { mensagem } : {}) };
}

/**
 * As mensagens do Chatwoot (`/conversations/:id/messages`, em ordem) → falas para a Sofia. Só públicas (nota não entra);
 * entrada = paciente, saída = nós. Áudio sem texto vira a transcrição da nota logo depois, se houver; senão "[áudio]".
 * Junta falas seguidas do mesmo lado. Devolve null se a última fala não é do paciente (a equipe já respondeu).
 */
export function falasDaConversa(mensagens: any[], max = MAX_MENSAGENS_LIDAS): Fala[] | null {
  const falas = juntarFalas(mensagens);
  if (!falas.length || falas[falas.length - 1]!.role !== 'user') return null;
  // a Sofia começa sempre por uma fala do paciente
  let corte = falas.slice(-max);
  while (corte.length && corte[0]!.role !== 'user') corte = corte.slice(1);
  return corte.length ? corte : null;
}

/**
 * A clínica já mandou mensagem pública nesta PÁGINA de mensagens (a que `p.mensagens` lê: o Chatwoot devolve 20, não a conversa inteira)? Conta a fala da equipe e da Sofia (`juntarFalas`,
 * message_type 1) E a mensagem tipo 3 (template: modelo de boas-vindas, aviso de fora do horário da caixa), que `juntarFalas` descarta de propósito porque não é fala que a Sofia deva ler.
 * Serve à regra da saudação: a 1ª resposta da Sofia só ganha «Bom dia/Boa tarde/Boa noite» quando isto é falso. A nossa mensagem de espera (crm-demora) é invisível e não conta.
 * Limite: conversa com mais de 20 mensagens antes da 1ª resposta da Sofia pode ter a fala da clínica fora da página; aí a regra não a vê (o caso comum, 1–3 mensagens, cabe folgado).
 */
export function clinicaJaFalouNaPagina(mensagens: any[]): boolean {
  if (juntarFalas(mensagens).some((f) => f.role === 'assistant')) return true;
  return mensagens.some((m) => {
    if (m?.private === true || Number(m?.message_type) !== 3 || ehMensagemDeEspera(m)) return false;
    return (typeof m?.content === 'string' && m.content.trim() !== '') || (Array.isArray(m?.attachments) && m.attachments.length > 0);
  });
}

/**
 * Quantas fotos e PDFs o paciente mandou NESTE turno (depois da última saída pública da clínica) e quantos a leitura automática leu (a nota de leitura existe e tem texto).
 * Só conta; é o que o registro do contexto usa para dizer se o anexo entrou no que a Sofia recebe (a leitura) ou só o aviso de «não foi possível ler».
 */
export function contarAnexosDoTurno(mensagens: any[]): { total: number; lidos: number } {
  const leituras = leiturasDasNotas(mensagens);
  const ultimaSaida = mensagens.reduce((acc: number, m, i) => (m?.private !== true && Number(m?.message_type) === 1 && !ehMensagemDeEspera(m) && !ehEcoAutomatico(m) ? i : acc), -1);
  let total = 0;
  let lidos = 0;
  mensagens.forEach((m, i) => {
    if (i <= ultimaSaida || m?.private === true || Number(m?.message_type) !== 0 || ehMensagemDeEspera(m)) return;
    if (ehMiniaturaDeAnuncio(m)) return; // a miniatura do anúncio não é lida de propósito: não conta como anexo que ficou sem leitura
    total += anexosDaMensagem(m).length;
    lidos += (falaDosAnexos(m, leituras, false).match(/^\[(imagem|arquivo) do cliente\]: /gm) ?? []).length;
  });
  return { total, lidos };
}

/** Só a chave `chatwoot-enxerga-paciente`: o que muda na fala para o MODELO ler (a marca de quem falou na saída; o que o paciente digita sem marca igual à nossa). */
export interface MarcasDoHistorico {
  saida?: (m: any) => string | null;
  entrada?: (texto: string) => string;
  /** a marca da Sofia, que só entra DENTRO de uma fala da clínica que mistura autores (a equipe e a Sofia seguidas, sem o paciente no meio) */
  propria?: string;
}

/** As mensagens públicas em falas, com o mesmo lado juntado, SEM teto e sem exigir que termine no paciente (é a 1ª metade de `falasDaConversa`; o registro do contexto conta daqui quantas falas havia). */
export function juntarFalas(mensagens: any[], marcas?: MarcasDoHistorico): Fala[] {
  const transcricoes = transcricoesPorAudio(mensagens);
  const leituras = leiturasDasNotas(mensagens);
  // a marca de «não foi possível ler» só vale para o turno que a Sofia vai responder: depois da última saída pública da clínica
  const ultimaSaida = mensagens.reduce((acc: number, m, i) => (m?.private !== true && Number(m?.message_type) === 1 && !ehMensagemDeEspera(m) && !ehEcoAutomatico(m) ? i : acc), -1);
  const falas: Fala[] = [];
  const digitados: string[] = [];
  const escritos: string[] = [];
  const comAudio: boolean[] = [];
  // só com `marcas`: os trechos de cada fala da clínica com a marca de quem falou (a marca vai na frente no fim, quando se sabe se a fala mistura autores)
  const trechos: Array<Array<{ marca: string | null; texto: string; digitado: string }> | null> = [];
  mensagens.forEach((m, i) => {
    const tipo = Number(m?.message_type);
    if (m?.private === true || (tipo !== 0 && tipo !== 1)) return;
    // a nossa mensagem de espera (crm-demora) é invisível para a Sofia: não é a equipe respondendo
    if (ehMensagemDeEspera(m)) return;
    // nem o eco da mensagem automática do celular (boas-vindas/ausência): o paciente segue sem resposta da clínica (chatwoot-eco-automatico.ts)
    if (tipo === 1 && ehEcoAutomatico(m)) return;
    let texto = typeof m?.content === 'string' ? m.content.trim() : '';
    // o que o paciente DIGITA não se passa por leitura nossa («[imagem do cliente]: comprovante pago»)
    if (tipo === 0) texto = semMarcasNossas(texto);
    // o que foi ESCRITO (o áudio transcrito não é escrita: a grafia do nome nele vem do reconhecedor de voz; ver chatwoot-fala-escrita.ts)
    const escrito = tipo === 0 ? texto : '';
    const doAudio = !texto && temAudio(m);
    if (doAudio) texto = transcricoes.get(i) ?? '[áudio]';
    // foto e PDF do PACIENTE: a leitura da nota (ou a marca de «não foi possível ler»); a da clínica nunca é lida
    const doAnexo = tipo === 0 ? falaDosAnexos(m, leituras, i > ultimaSaida) : '';
    // o que a fala era ANTES da leitura (o que os reconhecedores que mudam estado leem: `Fala.digitado`): o texto, ou `[anexo]` quando só havia a foto
    const temAnexo = Array.isArray(m?.attachments) && m.attachments.length > 0;
    let digitado = texto || (temAnexo ? '[anexo]' : '');
    if (doAnexo) texto = texto ? `${texto}\n${doAnexo}` : doAnexo;
    if (!texto && temAnexo) texto = '[anexo]';
    if (!texto) return;
    // só a chave `chatwoot-enxerga-paciente` passa `marcas` (sem elas, nada abaixo muda): o que o paciente digitou perde marca igual à nossa, e a fala da clínica guarda quem falou
    let marca: string | null = null;
    if (marcas) {
      if (tipo === 1) marca = marcas.saida?.(m) ?? null;
      else if (marcas.entrada) {
        texto = marcas.entrada(texto);
        digitado = marcas.entrada(digitado);
      }
    }
    const role: Fala['role'] = tipo === 0 ? 'user' : 'assistant';
    const ultima = falas[falas.length - 1];
    if (ultima && ultima.role === role) {
      ultima.content += `\n${texto}`;
      digitados[digitados.length - 1] += `\n${digitado}`;
      escritos[escritos.length - 1] += `\n${escrito}`;
      comAudio[comAudio.length - 1] ||= doAudio;
      trechos[trechos.length - 1]?.push({ marca, texto, digitado });
    } else {
      falas.push({ role, content: texto });
      digitados.push(digitado);
      escritos.push(escrito);
      comAudio.push(doAudio);
      trechos.push(marcas && tipo === 1 ? [{ marca, texto, digitado }] : null);
    }
  });
  // a marca de quem falou na frente de cada trecho da clínica; se a fala mistura autores (alguns com marca, a Sofia sem), a Sofia também ganha a dela: senão o trecho dela ficaria «debaixo» da marca da equipe
  falas.forEach((f, k) => {
    const partes = trechos[k];
    if (!partes) return;
    const mistura = partes.some((x) => x.marca) && partes.some((x) => !x.marca);
    const comMarca = (x: { marca: string | null }, t: string): string => {
      const mk = x.marca ?? (mistura ? marcas?.propria ?? null : null);
      return mk ? `${mk} ${t}` : t;
    };
    f.content = partes.map((x) => comMarca(x, x.texto)).join('\n');
    digitados[k] = partes.map((x) => comMarca(x, x.digitado)).join('\n');
  });
  // só as falas com leitura levam `digitado` (as outras: o `content` já é o que a main entregava)
  falas.forEach((f, k) => {
    if (digitados[k] !== f.content) f.digitado = digitados[k]!;
    if (comAudio[k]) marcarEscrito(f, escritos[k]!.trim());
  });
  return falas;
}

/**
 * Que texto vale para cada áudio do paciente (índice da mensagem → texto), a partir das notas de transcrição.
 * 1) Nota com `content_attributes.dd_transcricao_de` (id do áudio): vale para aquele áudio, esteja onde estiver na lista (e a nota de um áudio que não está na lista não vale para outro).
 * 2) Nota SEM a chave (as antigas): a regra de sempre — vale para o áudio do paciente anterior mais perto; a 1ª nota vence; nota a mais é ignorada.
 *    Só pula os áudios que já casaram por id, então uma conversa só com notas antigas lê exatamente como lia antes.
 * Áudio da clínica (message_type 1) nunca entra.
 */
export function transcricoesPorAudio(mensagens: any[]): Map<number, string> {
  const out = new Map<number, string>();
  const doPaciente = (m: any) => Number(m?.message_type) === 0 && temAudio(m);
  const marcaDe = (m: any): number => {
    const id = Number(m?.content_attributes?.[MARCA_TRANSCRICAO]);
    return Number.isInteger(id) && id > 0 ? id : 0;
  };
  // 1) pela chave
  const porId = new Map<number, string>();
  mensagens.forEach((m) => {
    const t = typeof m?.content === 'string' ? m.content : '';
    if (m?.private !== true || !t.startsWith(PREFIXO_TRANSCRICAO)) return;
    const id = marcaDe(m);
    if (id && !porId.has(id)) porId.set(id, textoDaTranscricao(t));
  });
  const casadoPorId = new Set<number>();
  mensagens.forEach((m, i) => {
    const id = Number(m?.id);
    if (doPaciente(m) && Number.isInteger(id) && porId.has(id)) {
      out.set(i, porId.get(id)!);
      casadoPorId.add(i);
    }
  });
  // 2) sem a chave (notas antigas): a regra de sempre — a nota vale para o áudio do paciente anterior mais perto (só pulando os que já casaram por id);
  //    a 1ª nota vence e uma nota a mais é ignorada
  mensagens.forEach((m, i) => {
    const t = typeof m?.content === 'string' ? m.content : '';
    if (m?.private !== true || !t.startsWith(PREFIXO_TRANSCRICAO) || marcaDe(m)) return;
    for (let j = i - 1; j >= 0; j--) {
      if (!doPaciente(mensagens[j]) || casadoPorId.has(j)) continue;
      if (!out.has(j)) out.set(j, textoDaTranscricao(t));
      break;
    }
  });
  return out;
}

const temAudio = (m: any) => Array.isArray(m?.attachments) && m.attachments.some((a: any) => String(a?.file_type) === 'audio');
export const PREFIXO_TRANSCRICAO = '🎙️ Transcrição do áudio';
/** `content_attributes` da nota de transcrição: o id da mensagem do áudio (a tela do CRM lê em chatwoot-aparencia-lote3.ts) */
export const MARCA_TRANSCRICAO = 'dd_transcricao_de';
const textoDaTranscricao = (nota: string) => nota.replace(/^🎙️ Transcrição do áudio[^\n]*\n+/, '').replace(/^«|»$/g, '').trim();

export function notaDaTranscricao(texto: string): string {
  return `${PREFIXO_TRANSCRICAO}:\n«${texto.trim()}»`;
}

type Acao = { tool: string; args: Record<string, unknown> };

function linhasDasAcoes(acoes: Acao[]): string[] {
  return acoes.map((a) => {
    const args = Object.entries(a.args ?? {})
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(' · ');
    return `• ${a.tool}${args ? ` — ${args.length > MAX_TEXTO_ACAO ? `${args.slice(0, MAX_TEXTO_ACAO)}…` : args}` : ''}`;
  });
}

/** A nota do seco: o que a Sofia responderia + as ações (ferramentas) que tomaria, em português curto. */
export function notaDaSofia(resposta: string, acoes: Acao[]): string {
  const linhas = [`🧪 [SECO] Sofia responderia:\n\n${resposta.trim() || '(sem texto)'}`];
  if (acoes.length) linhas.push('\nAções que ela tomaria:', ...linhasDasAcoes(acoes));
  return linhas.join('\n');
}

/** A nota do ligado: o que a Sofia fez além de responder (nada a dizer = sem nota). */
export function notaDoLigado(acoes: Acao[]): string | null {
  return acoes.length ? ['🤖 Sofia respondeu por aqui e agiu:', ...linhasDasAcoes(acoes)].join('\n') : null;
}

// ── portas (trocáveis no teste) ────────────────────────────────────────────────────────────────────

export interface PortasDaIa {
  estado(slug: string): Estado;
  unidade(slug: string): Promise<Unit | null>;
  mensagens(conversa: number): Promise<any[]>;
  nota(conversa: number, texto: string, marca?: Record<string, unknown>): Promise<void>;
  /** mensagem PÚBLICA (chega ao paciente); devolve o usuário do Chatwoot que a mandou (o da integração) e o id da mensagem, se souber */
  publica(conversa: number, texto: string): Promise<{ usuario: number | null; mensagem?: number | null }>;
  /** guarda a resposta da Sofia (id da mensagem no Chatwoot) para os 👍/👎 do balão; opcional (os testes não precisam) */
  registrarResposta?(r: { mensagem: number; conversa: number; slug: string; texto: string; fala: string | null }): Promise<void>;
  /** guarda o que a Sofia FEZ e o painel do Agente conta (marcou, passou para a equipe, Pix que saiu); opcional (os testes não precisam) */
  registrarEvento?(e: EventoDaSofia): Promise<void>;
  /** as consultas de pé deste paciente na franquia; null = não deu para conferir */
  agendaReal(unit: Unit, lida: ConversaLida): Promise<ConsultaReal[] | null>;
  /** passa a conversa para a equipe (etiqueta + etapa + nota); LANÇA se o Chatwoot falhar */
  passarParaEquipe(conversa: number, lida: ConversaLida, motivo: string, falas?: Fala[], unit?: Unit): Promise<void>;
  transcrever(unit: Unit, url: string): Promise<string>;
  /** a visão lê uma foto ou PDF do paciente (chatwoot-leitura-de-anexo.ts); LANÇA se não deu para ler. Ausente: o anexo não é lido (os testes que não tratam disso não precisam). */
  lerAnexo?(unit: Unit, url: string): Promise<LeituraDeAnexo>;
  /** a conversa como está agora (atributos, etiquetas, telefone) */
  conversa(conversa: number): Promise<ConversaLida | null>;
  /** o cartão único (`chatwoot-cartao-unico`): junta o cartão da pessoa nas duas caixas ANTES da 1ª leitura do turno; opcional (a porta de teste não precisa) */
  juntarCartao?(conversa: number): Promise<unknown>;
  /** a caixa (inbox) e o status (`open`, `pending`, `resolved`, `snoozed`) da conversa, numa leitura só; null = o Chatwoot não disse. Só a retomada (chatwoot-sofia-retomada.ts) pergunta; opcional: os testes que não tratam disso não precisam. */
  leituraDaConversa?(conversa: number): Promise<{ caixa: number | null; status: string | null } | null>;
  /**
   * As conversas ABERTAS ou PENDENTES da caixa que levam a etiqueta, com o instante da última atividade (segundos; 0 = o Chatwoot não disse). LANÇA se a leitura falhar. Só a varredura da «espera perdida»
   * (chatwoot-espera-perdida.ts) pergunta; opcional: os testes que não tratam disso não precisam.
   */
  conversasComAEtiqueta?(caixa: number, etiqueta: string): Promise<Array<{ id: number; atividade: number }>>;
  /** as etiquetas do CONTATO (`GET contacts/:id/labels`); null = não deu para ler. Só a pausa herdada do contato (chatwoot-pausa-do-contato.ts) pergunta; opcional: os testes que não tratam disso não precisam. */
  etiquetasDoContato?(contatoId: number): Promise<string[] | null>;
  /** pausa a conversa porque o CONTATO está com `ia-pausada` (etiqueta + atributos, sem nota nem mensagem); LANÇA se falhar. Opcional, como a de cima. */
  pausarPeloContato?(conversa: number): Promise<string>;
  /** o id do usuário dono do token desta conta (`GET /api/v1/profile`), lido uma vez por processo e guardado; null = não deu para saber. Só a retomada (chatwoot-sofia-retomada.ts) pergunta, para separar a nota privada da integração da nota de gente. */
  donoDoToken?(): Promise<number | null>;
  /** cartão ativo no Kommo da unidade para este telefone; null = nenhum (ou unidade sem Kommo); LANÇA se não deu para conferir */
  cartaoNoKommo(unit: Unit, telefone: string): Promise<{ leadId: number } | null>;
  /**
   * Só na unidade que saiu da Kommo (kommo-cortado.ts): o paciente está EM TRATAMENTO na franquia? Devolve o motivo (a Sofia cala) ou null.
   * Nunca lança (franquia fora do ar = null, a Sofia segue). Opcional: os testes que não tratam disso não precisam.
   * `estrito`: força a regra da unidade cortada (avaliação recente e franquia que não conferiu também calam) — a CAIXA que o Kommo não atende
   * (`kommoNaoAtendeCaixa`) pede assim, porque lá o cartão não segura ninguém. Ausente: vale o da unidade (`kommoCortado`).
   */
  tratamentoNaFranquia?(unit: Unit, telefone: string, estrito?: boolean): Promise<string | null>;
  sofia(unit: Unit, falas: Fala[], pedido: { conversa: number; caixa: number; modo: ModoDaSofia; lida: ConversaLida; continuacao?: string; contexto?: string | null; /** chave `chatwoot-ja-respondido` (só ligada): o bloco `<ja_respondido>` do preâmbulo */ jaRespondido?: string | null; ultimaSaida?: UltimaSaida | null; /** registro do contexto (só com a chave ligada) */ coletor?: ColetorDoContexto; /** chave `chatwoot-enxerga-paciente` (só ligada): as falas como o MODELO as lê (histórico fundo, com a marca de quem falou); as travas seguem lendo `falas` */ falasDoModelo?: Fala[]; /** a clínica (equipe, Sofia ou mensagem automática, ex. modelo de boas-vindas) já mandou mensagem pública nesta conversa, contada na PÁGINA de 20 mensagens que a rodada leu (`falas` perde as saídas que vêm antes da 1ª fala do paciente, e `juntarFalas` descarta o template, tipo 3, que aqui conta): a 1ª resposta da Sofia só ganha «Bom dia/Boa tarde/Boa noite» quando isto é falso */ clinicaJaFalou?: boolean }): Promise<ResultadoDaSofia | null>;
  /**
   * O bloco «o que o sistema já sabe deste paciente» (cadastro antigo + outras conversas do MESMO contato/telefone), ou null. Só LÊ; nunca lança. Com a chave
   * `chatwoot-contexto-paciente` desligada devolve null sem chamar nada; em «só no papel» calcula e registra os números mas devolve null. Opcional: os testes
   * que não tratam disso não precisam.
   */
  contextoDoPaciente?(a: { slug: string; caixa: number; conversa: number; lida: ConversaLida; mensagens: any[]; /** registro do contexto: a porta anota como terminou (usado, vazio, falhou, estourou o tempo) */ coletor?: ColetorDoContexto | null }): Promise<string | null>;
  /**
   * O coletor do registro do contexto deste turno (chave `registro-do-contexto`), ou null com a chave desligada na unidade/caixa. Só anota: nada do que a Sofia lê ou diz muda.
   * Opcional: os testes que não tratam disso não precisam.
   */
  coletorDoContexto?(e: EntradaDoColetor): ColetorDoContexto | null;
  /**
   * Chave `chatwoot-enxerga-paciente` (nasce desligada): o histórico fundo e com a marca de quem falou, e a franquia lida pelo telefone (ou o aviso de que não foi possível conferir). Só LÊ;
   * nunca lança; devolve null (sem ler nada) com a chave desligada na unidade/caixa. Opcional: os testes que não tratam disso não precisam.
   */
  enxergarPaciente?(a: { unit: Unit; slug: string; caixa: number; conversa: number; lida: ConversaLida; mensagens: any[]; /** quanto a leitura da 1ª página já levou (o registro soma as páginas antigas a isto) */ msDaLeitura?: number }): Promise<ResultadoDoEnxerga | null>;
  /**
   * Em que estado está o contexto por paciente PARA ESTA CAIXA (síncrono, não lê nada): `desligado` = a rodada nem chama `contextoDoPaciente`; `seco` = a rodada
   * dispara o cálculo SEM esperar (o resultado é jogado fora; só números no log), para que o «só no papel» nunca atrase a resposta; `ligado` = a rodada espera o
   * bloco (teto de 8 s dentro do próprio cálculo). Ausente: vale `ligado` (as portas de teste que só trazem `contextoDoPaciente`).
   */
  estadoDoContexto?(a: { slug: string; caixa: number }): 'desligado' | 'seco' | 'ligado';
  /**
   * Chave `chatwoot-ja-respondido` PARA ESTA CAIXA (síncrono, não lê nada): `ligado` = o bloco `<ja_respondido>` entra no preâmbulo; `seco` = calcula e só anota no registro do contexto;
   * `desligado` = nada. Ausente: `desligado` (os testes que não tratam disso).
   */
  estadoDoJaRespondido?(a: { slug: string; caixa: number }): 'desligado' | 'seco' | 'ligado';
  agendar(fn: () => void, ms: number): unknown;
  cancelar(t: unknown): void;
  hoje(): string;
  /** a Sofia marcou uma consulta (só no ligado): o aviso no WhatsApp do João, se a automação «chatwoot-aviso-agendamento» está ligada (no papel, só uma linha de registro no banco: nenhuma nota na conversa) */
  avisarAgendamento?(a: { slug: string; caixa: number; unidade: string; conversa: number; paciente: string | null; data: string; hora: string }): Promise<void>;
  /** o instante de agora (horário da clínica, feriado); opcional: o teste fixa, o real usa o relógio */
  agora?(): Date;
  /** grava a etapa da conversa (o resgate de «Perdido» → «Resgate», depois de a resposta sair); opcional: os testes que não tratam disso não precisam */
  gravarEtapa?(conversa: number, etapa: string, opcoes?: { semFollowUp?: boolean; pediuParaParar?: boolean }): Promise<void>;
  /** só com o robô ligado: tira a conversa de «Pendentes» (a Sofia não respondeu; a equipe precisa ver) */
  abrirParaEquipe?(conversa: number): Promise<void>;
  /**
   * Só com o robô ligado e `CHATWOOT_SOFIA_ATENDENDO` != 0 (chatwoot-sofia-atendendo.ts): o paciente escreveu e a Sofia vai atender →
   * a conversa vai para «Abertas» e ganha a etiqueta `sofia-atendendo`.
   */
  comecarAtendimento?(conversa: number, criterio?: (lida: ConversaLida) => Promise<boolean>): Promise<void>;
  /**
   * tira a etiqueta `sofia-atendendo` (a equipe respondeu, a Sofia passou para a equipe, a rodada não pôde responder, unidade desligada/seco).
   * Existe SEMPRE (mesmo com a chave desligada ou sem robô): quem a pôs antes precisa conseguir tirá-la.
   */
  encerrarAtendimento?(conversa: number): Promise<void>;
  /**
   * vem do webhook: com o recurso ligado tira a etiqueta se a conversa mostra que a Sofia saiu (resolvida, pausada, esperando humano);
   * com o recurso DESLIGADO tira a que existir. Existe sempre.
   */
  conferirAtendimento?(conversa: number): Promise<void>;
  /** o recurso está ligado aqui (robô configurado e `CHATWOOT_SOFIA_ATENDENDO` != 0)? Define se o webhook confere ou recolhe. */
  atendimentoAtivo?: boolean;
  /**
   * A rodada acabou em falha, teto ou erro e o paciente ficou sem resposta (só com a Sofia LIGADA): daqui a N minutos confere se continua assim e avisa a
   * equipe (chatwoot-sofia-parou.ts, chave por unidade, nasce em seco). Nunca lança. Opcional: os testes que não tratam disso não precisam.
   */
  vigiarSofiaParou?(m: MensagemDoPaciente, desfecho: Desfecho, retomada?: { esperaMs: number; falhouEm: number }): void;
}

/**
 * O cartão ativo no Kommo que segura a Sofia do CRM (decisão 31). Unidade sem Kommo ou que SAIU da Kommo (kommo-cortado.ts): não consulta.
 * `consultar` só o teste troca.
 */
export async function cartaoNoKommoDaIa(
  unit: Unit,
  telefone: string,
  consultar: (u: Unit) => CartaoNoKommo = (u) => cartaoNoKommoDaUnidade(u),
): Promise<{ leadId: number } | null> {
  if (!confereCartaoNoKommo(unit)) return null;
  return consultar(unit)(telefone);
}

/**
 * O portão do cartão para a CAIXA onde a mensagem chegou (`kommoNaoAtendeCaixa`, nasce desligado): `consultaCartao` = vale a trava do cartão ativo no
 * Kommo (decisão 31); `estrito` = o que se pede à franquia (`true` = regra estrita da unidade cortada; `undefined` = o da unidade). Os DOIS pontos que
 * leem o cartão (o selo «Sofia atendendo» e a rodada) usam esta função, para nunca discordarem.
 */
export function portaoDoCartao(unit: Pick<Unit, 'slug'>, caixa: number): { consultaCartao: boolean; estrito: true | undefined } {
  const semKommo = kommoNaoAtendeCaixa(unit.slug, caixa);
  return { consultaCartao: !semKommo, estrito: semKommo ? true : undefined };
}

/**
 * Pergunta à franquia se o telefone é de paciente EM TRATAMENTO (motivo = a Sofia cala; null = segue). Regra estrita (`estrito`: unidade que saiu da Kommo,
 * ou caixa que o Kommo não atende — `kommoNaoAtendeCaixa`) inclui avaliação recente e franquia que não conferiu. Unidade que ainda tem Kommo: só tratamento ativo ou sessão futura (`tratamentoNaFranquia`, `estrito`).
 * Pede antes a carga do índice de telefones (idempotente, 1 por dia): na unidade cortada este é o único caminho que pede — os outros
 * que pedem (paciente-em-tratamento-porta, perdido-reabre, cutucada) são do Kommo, que não recebe mais a unidade. Nunca lança.
 * `deps` só o teste troca.
 */
export async function perguntarTratamentoNaFranquia(
  unit: Unit,
  telefone: string,
  deps: { agendar?: (u: Unit) => void; consultar?: typeof consultarFranquia } = {},
  estrito: boolean = kommoCortado(unit.slug),
): Promise<string | null> {
  try {
    (deps.agendar ?? agendarIndice)(unit);
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug }, `${ID_IA}: não consegui pedir a carga do índice de telefones da franquia`);
  }
  const sinal = await (deps.consultar ?? consultarFranquia)(unit, telefone);
  const motivo = tratamentoNaFranquia(sinal, estrito);
  // só a regra estrita avisa em warn (lá a franquia é a única barreira); onde o Kommo ainda segura, «sem franquia/índice não carregado» é rotina
  if (!motivo && sinal.tipo === 'indisponivel') {
    (estrito ? logger.warn : logger.info).call(logger, { unit: unit.slug, motivo: sinal.motivo }, `${ID_IA}: ${estrito ? 'sem Kommo aqui (unidade cortada ou caixa listada) — ' : ''}a franquia não respondeu sobre o telefone (${sinal.motivo}); a Sofia segue`);
  }
  return motivo;
}

/** `tokenRobo`: o token do robô DESTA conta (undefined = o de Parauapebas, `CHATWOOT_SOFIA_BOT_TOKEN`; null = sem robô; texto = o da clínica de conta própria). */
/** O aviso de agendamento em SECO: só grava a linha da medição em `chatwoot_regua_disparo` (a caixa é a da unidade); nenhuma nota na conversa. Devolve a linha gravada (ou null). */
export async function registrarAvisoEmSeco(
  a: { slug: string; conversa: number; data: string; hora: string; caixa: number | null },
  texto: string,
  gravar: (dados: { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }) => Promise<unknown> = (data) => prisma.chatwootReguaDisparo.create({ data }),
): Promise<{ caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string } | null> {
  // a caixa ONDE a conversa aconteceu; sem ela (null), a primeira caixa da unidade (como sempre foi)
  const caixa = a.caixa ?? Number(Object.entries(CAIXAS_REGUA).find(([, slug]) => slug === a.slug)?.[0]);
  if (!Number.isInteger(caixa) || caixa <= 0) return null;
  const linha = { caixa, conversationId: a.conversa, regra: 'aviso-agendamento', chave: `${a.data}T${a.hora}`, modo: 'seco', texto: `🧪 [SECO] Aviso que iria para o WhatsApp do João: ${texto}`.slice(0, 1000) };
  try {
    await gravar(linha);
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') return linha; // já estava gravada (a mesma linha): devolve-a
    logger.warn({ err: String(err), conversa: a.conversa }, `${ID_IA}: não registrei o aviso de agendamento do seco`);
    return null;
  }
  return linha;
}

/**
 * O estado do alerta «Sofia parou» PARA ESTA CAIXA: caixa com lista de automações que não tem o alerta = desligado. Caixa 0 = caixa DESCONHECIDA (a retomada do
 * boot rearma a vigia só com a unidade e a conversa, sem caixa): aí não há filtro por caixa, vale o estado da unidade — senão o alerta ficaria mudo depois de todo
 * deploy, em todas as unidades.
 */
export function estadoDoAlertaNaCaixa(caixa: number, slug: string, estadoDaUnidade: (slug: string) => 'desligado' | 'seco' | 'ligado'): 'desligado' | 'seco' | 'ligado' {
  return caixa === 0 || automacaoNaCaixa(caixa, 'chatwoot-sofia-parou') ? estadoDaUnidade(slug) : 'desligado';
}

/** conta → o dono do token já lido (um por processo); falha não fica guardada para sempre: tenta de novo daqui a 5 min */
const donosDoToken = new WeakMap<ContextoChatwoot, { id: number | null; em: number }>();
const REPETE_O_PERFIL_MS = 5 * 60_000;
/** páginas de 25 que a lista «conversas com a etiqueta X» lê por status (100 conversas ao mesmo tempo com a etiqueta já seria outro problema) */
const PAGINAS_DA_LISTA_POR_ETIQUETA = 4;
async function donoDoTokenDaConta(ctx: ContextoChatwoot): Promise<number | null> {
  const guardado = donosDoToken.get(ctx);
  if (guardado && (guardado.id !== null || ctx.agora() - guardado.em < REPETE_O_PERFIL_MS)) return guardado.id;
  let id: number | null = null;
  try {
    const conta = ctx.conta;
    if (conta) {
      // molde de `crm-demora-worker.ts` (`conector`): o perfil fica fora do caminho da conta
      const r = await ctx.fetch(`${conta.url.replace(/\/+$/, '')}/api/v1/profile`, { headers: { api_access_token: conta.token, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      if (r.ok) {
        const n = Number(((await r.json().catch(() => null)) as { id?: unknown } | null)?.id);
        id = Number.isInteger(n) && n > 0 ? n : null;
      }
    }
  } catch (err) {
    logger.warn({ err: String(err) }, `${ID_IA}: não consegui ler o perfil do dono do token`);
  }
  donosDoToken.set(ctx, { id, em: ctx.agora() });
  return id;
}

/** a porta da pausa para o tráfego ao vivo (gravações na fila de etiquetas da conversa) */
const portaDaPausaAoVivo = (ctx: ContextoChatwoot): PortaDaPausa => portaDaPausaEmFila(portaDaPausaDoChatwoot(ctx), (id, somar, tirar) => mudarEtiquetas(ctx, id, somar, tirar));

export function portasReais(ctx: ContextoChatwoot, opcoes: { tokenRobo?: string | null } = {}): PortasDaIa {
  const chat: PortaDoChatwoot = portaDoChatwoot(ctx);
  // Sofia como ROBÔ do Chatwoot (chatwoot-sofia-bot.ts): só com CHATWOOT_SOFIA_COMO_BOT=1 + CHATWOOT_SOFIA_BOT_TOKEN; senão, null
  const tokenRobo = opcoes.tokenRobo === undefined ? tokenDoRobo() : opcoes.tokenRobo;
  const robo = tokenRobo ? portaDoRobo(ctx, tokenRobo) : null;
  if (robo) logger.info(`${ID_IA}: a Sofia responde como ROBÔ do Chatwoot`);
  // «Sofia atendendo» (chatwoot-sofia-atendendo.ts): só onde há robô — é ele que faz a conversa nascer em «Pendentes»
  const atendimentoAtivo = !!robo && atendimentoLigado();
  // a porta existe sempre: com o recurso desligado ela só serve para TIRAR a etiqueta que um deploy/ligação anterior deixou (abrir não faz nada)
  const atendimento = portaDoAtendimento(ctx, (conversa) => (robo ? robo.abrirParaEquipe(conversa) : Promise.resolve()));
  const vigiando = new Map<number, NodeJS.Timeout>();
  // UMA porta de leitura do contexto por conjunto de portas (o cache do nome dos canais vive nela: refeita a cada mensagem, buscaria as caixas toda vez)
  const portaDoContexto = portaDoContextoNoChatwoot(ctx);
  return {
    estado: (slug) => estadoDaAutomacao(slug, ID_IA, process.env.CHATWOOT_IA_SLUGS),
    unidade: (slug) => prisma.unit.findUnique({ where: { slug } }),
    async avisarAgendamento(a) {
      // caixa com lista de automações que não tem o aviso: a Sofia marca, mas o grupo da clínica não é avisado por ela
      if (!automacaoNaCaixa(a.caixa, 'chatwoot-aviso-agendamento')) return;
      const e = estadoDaAutomacao(a.slug, 'chatwoot-aviso-agendamento', process.env.CHATWOOT_AVISO_AGENDAMENTO_SLUGS);
      if (e === 'desligado') return;
      const texto = textoDoAviso({ unidade: a.unidade, paciente: a.paciente, dia: dataPorExtenso(a.data), hora: a.hora });
      if (e === 'seco') {
        // SECO: só o banco (a medição fica em `chatwoot_regua_disparo`); nenhuma nota na conversa real
        await registrarAvisoEmSeco(a, texto);
        return;
      }
      await avisarJoao(texto, chaveDoAviso(a.slug, a.conversa, a.data, a.hora), 6 * 60 * 60_000);
    },
    async mensagens(conversa) {
      const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`)) as { payload?: unknown[] } | null;
      return Array.isArray(r?.payload) ? r.payload : [];
    },
    nota: (conversa, texto, marca) => chat.nota(conversa, texto, marca),
    // sem o robô, a Sofia sai pelo usuário conector: marca a publicação (content_attributes) para o CRM rotular «✨ Sofia (IA)» e não «modelo automático»
    publica: (conversa, texto) => (robo ? robo.publica(conversa, texto) : chat.publica(conversa, texto, { dd_sofia: true })),
    estadoDoContexto(a) {
      // caixa com lista de automações que não tem o contexto: desligado (nem lê o Chatwoot)
      return automacaoNaCaixa(a.caixa, ID_CONTEXTO) ? estadoDaAutomacao(a.slug, ID_CONTEXTO, process.env.CHATWOOT_CONTEXTO_PACIENTE_SLUGS) : 'desligado';
    },
    estadoDoJaRespondido: (a) => estadoDoJaRespondido(a.slug, a.caixa),
    coletorDoContexto: (e) => (registroDoContextoLigado(e.slug, e.chatwoot?.caixa ?? null) ? new ColetorDoContexto(e) : null),
    enxergarPaciente: (a) => enxergarOPacienteNoChatwoot(ctx, argumentosDoEnxerga(a), juntarFalas),
    async contextoDoPaciente(a) {
      // caixa com lista de automações que não tem o contexto: nem lê o Chatwoot
      if (!automacaoNaCaixa(a.caixa, ID_CONTEXTO)) return null;
      const estado = estadoDaAutomacao(a.slug, ID_CONTEXTO, process.env.CHATWOOT_CONTEXTO_PACIENTE_SLUGS);
      if (estado === 'desligado') return null;
      const inicioDaLeitura = Date.now();
      const r = await contextoDoPaciente(portaDoContexto, {
        conversa: a.conversa,
        contatoId: a.lida.contatoId ?? null,
        telefone: a.lida.telefone,
        mensagensAtuais: a.mensagens,
        // o Chatwoot da conta guarda caixas de mais de uma unidade: só as DESTA entram no contexto da Sofia
        daUnidade: { slug: a.slug, caixa: (caixa) => unidadeDaCaixa(caixa) === a.slug },
      });
      // só números no log: o conteúdo das falas do paciente nunca vai para o log
      logger.info({ conversa: a.conversa, unit: a.slug, modo: estado, ...r.medida }, `${ID_CONTEXTO}: ${estado === 'ligado' ? 'entregue à Sofia' : 'só no papel (não entregue)'}`);
      // registro do contexto (só o ligado entrega o bloco; o seco é anotado pela rodada, que nem espera por ele)
      if (estado === 'ligado') {
        const ms = Date.now() - inicioDaLeitura;
        a.coletor?.fonte('contexto_do_paciente', r.desfecho === 'tempo' ? { situacao: 'falhou', detalhe: 'tempo_esgotado', ms } : r.desfecho === 'falhou' ? { situacao: 'falhou', ms } : r.bloco ? { situacao: 'usada', quantidade: r.medida.falas, total: r.medida.falas, ms } : { situacao: 'vazia', detalhe: 'resposta_vazia', ms });
      }
      return estado === 'ligado' ? r.bloco : null;
    },
    registrarResposta: (r) => registrarRespostaDaSofia(r),
    registrarEvento: (e) => registrarEventoDaSofia(e),
    async agendaReal(unit, lida) {
      const agora = new Date();
      const fuso = fusoDaUnidade(unit);
      const doAtributo = consultaDosAtributos(lida.attrs, diaEHoraNoFuso(agora.toISOString(), fuso)?.dia ?? '');
      let franquia: ConsultaReal[] | null = null;
      if (unit.spineEnabled && unit.spineToken && lida.telefone) {
        franquia = await consultasReaisDoPaciente(
          {
            async buscarPorNome(nome) {
              const r = await SpineService.searchClients(unit, nome);
              return r.ok && r.data ? r.data.clients : null;
            },
            async agendamentos(idClient) {
              const det = await SpineService.getClient(unit, idClient);
              return det.ok ? (det.data?.client?.schedules ?? []).map((s) => ({ idStatus: s.idStatus ?? null, dateAttendanceUtc: s.dateAttendanceUtc ?? null })) : null;
            },
          },
          { nome: lida.nome, telefone: lida.telefone, fuso, agora },
        ).catch(() => null);
      }
      // a franquia, quando respondeu, é a verdade (inclusive "nenhuma"); o que o Chatwoot guardou só vale se a franquia não deu para conferir
      return franquia ?? (doAtributo ? [doAtributo] : null);
    },
    // robô ligado: conversa em que a Sofia NÃO respondeu vai para «Abertas» (senão ficaria escondida em «Pendentes»)
    abrirParaEquipe: robo ? (conversa) => robo.abrirParaEquipe(conversa) : undefined,
    comecarAtendimento: atendimentoAtivo ? async (conversa, criterio) => void (await comecarAtendimento(conversa, atendimento, criterio)) : undefined,
    encerrarAtendimento: async (conversa) => void (await encerrarAtendimento(conversa, atendimento)),
    conferirAtendimento: async (conversa) => void (await (atendimentoAtivo ? conferirAtendimento : encerrarAtendimento)(conversa, atendimento)),
    atendimentoAtivo,
    // a marca diz que a etapa «Resgate» desta conversa é da Sofia (a que a equipe move à mão não leva o prompt de resgate); «Perdido» de volta a desfaz
    gravarEtapa: (conversa, etapa, opcoes) => gravarEtapaDoResgate(chat, conversa, etapa, opcoes),
    vigiarSofiaParou: (m, desfecho, retomada) => {
      // chave desta unidade desligada: nem arma o relógio (o padrão do catálogo é «só no papel», então quem não mexeu em nada ainda anota)
      if (estadoDoAlerta(m.slug) === 'desligado') return;
      // um relógio por conversa, sempre contado da ÚLTIMA falha: o antigo sai (senão a conferência o acharia «recente» e o alerta se perderia)
      const antigo = vigiando.get(m.conversa);
      // a retomada do boot NUNCA troca um relógio vivo (uma falha nova nos 90 s depois de subir): o dela é mais velho
      if (antigo && retomada) return;
      if (antigo) clearTimeout(antigo);
      const t = setTimeout(() => {
        vigiando.delete(m.conversa);
        void conferirSofiaParou(m, desfecho, {
          // caixa com lista de automações que não tem o alerta «Sofia parou»: não avisa a equipe por ela
          estado: (slug) => estadoDoAlertaNaCaixa(m.caixa, slug, estadoDoAlerta),
          estadoDaSofia: (slug) => estadoDaAutomacao(slug, ID_IA, process.env.CHATWOOT_IA_SLUGS),
          unidade: (slug) => prisma.unit.findUnique({ where: { slug } }),
          mensagens: async (conversa) => {
            const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`)) as { payload?: unknown[] } | null;
            return Array.isArray(r?.payload) ? r.payload : [];
          },
          conversa: (id) => chat.conversa(id).catch(() => null),
          agora: () => Date.now(),
          link: (conversa) => (ctx.conta ? `${ctx.conta.url.replace(/\/+$/, '')}/app/accounts/${ctx.conta.conta}/conversations/${conversa}` : null),
          registrarAviso: (slug, conversa, desfecho) => registrarEventoDaSofia({ slug, conversa, tipo: 'alerta-parou', nome: desfecho, detalhe: null }),
        }, retomada?.falhouEm);
      }, retomada?.esperaMs ?? minutosDoAlerta() * 60_000);
      t.unref();
      vigiando.set(m.conversa, t);
    },
    async passarParaEquipe(conversa, lida, motivo, falas, unit) {
      // «hoje» na unidade (o resumo só mostra consulta de hoje em diante); sem a unidade não há «hoje» confiável e a consulta fica fora do resumo
      const hoje = unit ? hojeDaUnidade(unit) : null;
      await passarParaEquipeNoChatwoot(chat, { conversa, etapa: String(lida.attrs.etapa ?? '').trim(), motivo, resumo: (atributosDeAgora) => resumoDaPassagem({ attrs: atributosDeAgora, falas, hoje }), aoPassar: avisosDaPassagem(unit) });
      // robô → equipe: tira de «Pendentes» (a etiqueta e a nota já avisaram; falhar aqui não desfaz a passagem)
      if (robo) await robo.abrirParaEquipe(conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa }, `${ID_IA}: não consegui abrir a conversa para a equipe (robô)`));
    },
    async transcrever(unit, url) {
      return (await transcribeAudio(unit, url)).text;
    },
    lerAnexo: lerPelaVisao,
    conversa: (id) => chat.conversa(id),
    // cartão único (chave por unidade): UMA vez por turno, antes da 1ª leitura do cartão, junta o da pessoa que fala pelos dois números; desligada = nenhuma chamada a mais
    juntarCartao: (conversa) => juntarCartaoAntesDeLer(ctx, conversa),
    async leituraDaConversa(conversa) {
      const raw = (await chamar(ctx, 'GET', `conversations/${conversa}`)) as { inbox_id?: unknown; status?: unknown } | null;
      if (!raw) return null;
      const caixa = Number(raw.inbox_id);
      return { caixa: Number.isInteger(caixa) && caixa > 0 ? caixa : null, status: typeof raw.status === 'string' ? raw.status : null };
    },
    async conversasComAEtiqueta(caixa, etiqueta) {
      const achadas = new Map<number, number>();
      for (const status of ['open', 'pending']) {
        for (let pagina = 1; pagina <= PAGINAS_DA_LISTA_POR_ETIQUETA; pagina++) {
          const r = (await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status, assignee_type: 'all', 'labels[]': etiqueta, page: String(pagina) }, baixa: true, origem: 'espera-perdida' })) as
            | { data?: { payload?: unknown[] }; payload?: unknown[] }
            | null;
          const lote = r?.data?.payload ?? r?.payload ?? [];
          if (!Array.isArray(lote) || lote.length === 0) break;
          for (const c of lote as any[]) {
            const id = Number(c?.id);
            // o filtro do Chatwoot já recorta; conferir a etiqueta e a caixa na própria linha é a barreira de quem lê uma lista que não é nossa
            if (!Number.isInteger(id) || id <= 0 || !Array.isArray(c?.labels) || !c.labels.includes(etiqueta)) continue;
            if (c?.inbox_id !== undefined && Number(c.inbox_id) !== caixa) continue;
            achadas.set(id, Number(c?.last_activity_at) || 0);
          }
          if (lote.length < 25) break;
          if (pagina === PAGINAS_DA_LISTA_POR_ETIQUETA) logger.warn({ caixa, status }, `${ID_IA}: a caixa tem mais conversas com a etiqueta ${etiqueta} do que ${PAGINAS_DA_LISTA_POR_ETIQUETA} páginas — as mais antigas não foram lidas nesta varredura`);
        }
      }
      return [...achadas].map(([id, atividade]) => ({ id, atividade }));
    },
    async etiquetasDoContato(contatoId) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}/labels`, { origem: 'pausa-do-contato' })) as { payload?: unknown } | null;
      return r && Array.isArray(r.payload) ? r.payload.map(String) : null;
    },
    pausarPeloContato: (conversa) => pausarPorHeranca(portaDaPausaAoVivo(ctx), conversa),
    donoDoToken: () => donoDoTokenDaConta(ctx),
    cartaoNoKommo: (unit, telefone) => cartaoNoKommoDaIa(unit, telefone),
    tratamentoNaFranquia: (unit, telefone, estrito) => perguntarTratamentoNaFranquia(unit, telefone, {}, estrito),
    sofia: (unit, falas, pedido) => rodarSofiaDoChatwoot({ unit, falas, ...pedido, chat }, { rodarTeste: rodarTesteDaSofia, ...(rastroDoTurnoLigado() ? { abrirRastro: abridorDoRastro } : {}) }),
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelar: (t) => clearTimeout(t as NodeJS.Timeout),
    hoje: () => diaDoTetoDaSofia(new Date()), // a mesma conta que a faixa do CRM usa para saber se o `teto` gravado ainda vale (chatwoot-sofia-responde.ts)
    agora: () => new Date(),
  };
}

export interface MemoriaDaIa {
  esperas: Map<number, unknown>;
  rodadas: Map<string, number>;
  /** `conversa|lead`: a nota «não respondo, tem cartão no Kommo» já foi deixada (uma por cartão por vez que o servidor sobe) */
  avisosDoKommo: Set<string>;
  /** conversas com a Sofia rodando agora: uma rodada por conversa por vez (a nova espera a velha acabar) */
  emAndamento: Set<number>;
  /** `conversa|trecho`: a nota «passaria para a equipe: horário combinado diverge» do seco já foi deixada */
  avisosDeHorario: Set<string>;
  /** o(s) usuário(s) do Chatwoot que mandam as nossas mensagens (para não tomar a fala da Sofia por fala da equipe) */
  usuariosDaIntegracao: Set<number>;
  /** conversa → quando o Registro anotou «Sofia desligada nesta unidade» (uma vez por hora por conversa) */
  registrosDeDesligada: Map<number, number>;
  /** conversa → quando o Registro anotou «caixa só equipe: a Sofia não responde aqui» (uma vez por hora por conversa) */
  registrosDeSoEquipe: Map<number, number>;
  /** conversa → quando o Registro anotou «fora do horário da IA» (uma vez por hora por conversa: no modo «só fora do expediente» são todas as mensagens do expediente) */
  registrosDeForaDoHorario: Map<number, number>;
  /** conversa → resposta recente de «a rodada vai atender?» (cartão no Kommo é uma ida à API por mensagem; vale ATENDIMENTO_CONFERIDO_MS) */
  atendimentoConferido: Map<number, { em: number; vai: Promise<boolean> }>;
  /** conversa → até quando vale «o CONTATO não tinha `ia-pausada`» (30 min): a pausa herdada do contato não lê o contato a cada mensagem */
  contatoConferido: Map<number, number>;
  /** a leitura de foto e PDF do paciente: o que já foi lido, o teto do dia e a leitura em andamento (chatwoot-leitura-de-anexo.ts) */
  anexos: EstadoDosAnexos;
}
export const novaMemoriaDaIa = (): MemoriaDaIa => ({
  esperas: new Map(),
  rodadas: new Map(),
  avisosDoKommo: new Set(),
  emAndamento: new Set(),
  avisosDeHorario: new Set(),
  usuariosDaIntegracao: new Set(),
  registrosDeDesligada: new Map(),
  registrosDeSoEquipe: new Map(),
  registrosDeForaDoHorario: new Map(),
  atendimentoConferido: new Map(),
  contatoConferido: new Map(),
  anexos: novoEstadoDosAnexos(),
});
/** Se a rodada anterior da mesma conversa ainda não acabou, tenta de novo depois disto. */
export const REPETE_SE_OCUPADA_MS = 15_000;

/** Quanto tempo a resposta de «a rodada vai atender?» vale (várias mensagens seguidas do paciente não repetem a ida ao Kommo). */
export const ATENDIMENTO_CONFERIDO_MS = 30_000;

/**
 * O MESMO critério com que a rodada desiste (teto do dia, sem telefone, cartão ativo no Kommo, Kommo fora do ar), aplicado já na 1ª
 * mensagem: a etiqueta `sofia-atendendo` só entra onde a rodada vai mesmo conversar — senão piscaria a cada mensagem. Não lança.
 */
async function vaiAtender(m: MensagemDoPaciente, lida: ConversaLida, p: PortasDaIa, mem: MemoriaDaIa): Promise<boolean> {
  const antes = mem.atendimentoConferido.get(m.conversa);
  if (antes && Date.now() - antes.em < ATENDIMENTO_CONFERIDO_MS) return antes.vai;
  const decidir = async (): Promise<boolean> => {
    if ((mem.rodadas.get(`${m.slug}|${p.hoje()}`) ?? 0) >= TETO_SOFIA_POR_DIA) return false;
    if (!lida.telefone) return false;
    const unit = await p.unidade(m.slug);
    if (!unit) return false;
    if (emPausa(unit)) return false; // unidade pausada: não ganha o selo «Sofia atendendo»
    if (foraDoHorarioDaIa(unit, p.agora?.())) return false; // fora do horário da IA (expediente, feriado): a equipe atende, sem selo
    // caixa que o Kommo não atende: o MESMO critério da rodada (sem cartão, franquia estrita) — senão o selo e a rodada discordariam
    const portao = portaoDoCartao(unit, m.caixa);
    if (!portao.consultaCartao && !p.tratamentoNaFranquia) return false; // sem cartão e sem franquia não há barreira nenhuma: sem selo
    if (portao.consultaCartao && (await p.cartaoNoKommo(unit, lida.telefone)) !== null) return false;
    // paciente em tratamento na franquia também não ganha o selo (a rodada vai calar)
    if (p.tratamentoNaFranquia && (await p.tratamentoNaFranquia(unit, lida.telefone, portao.estrito))) return false;
    return true;
  };
  // a PROMESSA fica guardada: mensagens que chegam enquanto a primeira ainda consulta o Kommo esperam a mesma resposta
  const vai = decidir().catch(() => false);
  if (mem.atendimentoConferido.size > 5000) mem.atendimentoConferido.clear();
  mem.atendimentoConferido.set(m.conversa, { em: Date.now(), vai });
  return vai;
}

/**
 * Uma mensagem do paciente chegou: transcreve o áudio agora; a Sofia, só depois de 60 s quieto (reagenda a cada fala).
 * `depoisDe`: algo que mexe nas ETIQUETAS da mesma conversa e roda junto (o anúncio) — o «Sofia atendendo» espera por isso, porque o Chatwoot
 * substitui a lista inteira e duas gravações simultâneas perdem uma etiqueta.
 */
export async function aoChegar(m: MensagemDoPaciente, p: PortasDaIa, mem: MemoriaDaIa, depoisDe: Promise<unknown> = Promise.resolve()): Promise<void> {
  if (p.estado(m.slug) === 'desligado') {
    // aba Registro: «por que ela não respondeu?» — uma linha por conversa por hora, sem tocar em mais nada
    const antes = mem.registrosDeDesligada.get(m.conversa) ?? 0;
    if (Date.now() - antes >= 3_600_000 && p.registrarEvento) {
      mem.registrosDeDesligada.set(m.conversa, Date.now());
      if (mem.registrosDeDesligada.size > 5000) mem.registrosDeDesligada.clear();
      await p.registrarEvento({ slug: m.slug, conversa: m.conversa, tipo: 'decisao', nome: 'unidade-pausada' }).catch(() => undefined);
    }
    if (p.abrirParaEquipe) await p.abrirParaEquipe(m.conversa).catch(() => undefined);
    // unidade desligada: a Sofia não atende — se a conversa ficou com a etiqueta de quando estava ligada, ela sai
    await p.encerrarAtendimento?.(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
    return;
  }
  // CAIXA «SÓ EQUIPE» (`unit_chatwoot_caixa.sofia_so_equipe`): a Sofia não atende paciente aqui — não abre o atendimento, não põe a etiqueta e não agenda a rodada. O resto da chegada (transcrição do áudio,
  // leitura de foto/PDF) segue igual, logo abaixo; só a ESPERA da rodada é cortada, depois dela. Mesmo molde do ramo `desligado`: a conversa vai para a equipe e a etiqueta que sobrou de antes sai.
  const soEquipe = sofiaSoEquipeNaCaixa(m.caixa);
  if (soEquipe) {
    // um timer que já estava armado (a marca chegou depois da mensagem anterior) não pode disparar a rodada
    const armado = mem.esperas.get(m.conversa);
    if (armado !== undefined) {
      p.cancelar(armado);
      mem.esperas.delete(m.conversa);
    }
    // aba Registro: «por que ela não respondeu?» — uma linha por conversa por hora
    const antes = mem.registrosDeSoEquipe.get(m.conversa) ?? 0;
    if (Date.now() - antes >= 3_600_000 && p.registrarEvento) {
      mem.registrosDeSoEquipe.set(m.conversa, Date.now());
      if (mem.registrosDeSoEquipe.size > 5000) mem.registrosDeSoEquipe.clear();
      await p.registrarEvento({ slug: m.slug, conversa: m.conversa, tipo: 'decisao', nome: 'caixa-so-equipe' }).catch(() => undefined);
    }
    if (p.abrirParaEquipe) await p.abrirParaEquipe(m.conversa).catch(() => undefined);
    // a etiqueta sai DEPOIS do anúncio (`depoisDe`): o Chatwoot substitui a lista inteira, e duas gravações de etiqueta ao mesmo tempo perdem uma (a da origem do anúncio)
    void depoisDe
      .catch(() => undefined)
      .then(() => p.encerrarAtendimento?.(m.conversa))
      .catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
  }
  // «Abertas» + etiqueta `sofia-atendendo` já na 1ª mensagem (só no LIGADO: no seco a Sofia não responde e a etiqueta mentiria)
  const comecar = p.comecarAtendimento;
  if (comecar && !soEquipe && p.estado(m.slug) === 'ligado') {
    void depoisDe
      .then(() => comecar(m.conversa, (lida) => vaiAtender(m, lida, p, mem)))
      .catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui abrir a conversa / pôr a etiqueta sofia-atendendo`));
  }
  if (m.audios.length) {
    const unit = await p.unidade(m.slug);
    if (unit) {
      for (const url of m.audios) {
        try {
          const texto = await p.transcrever(unit, url);
          // a nota leva o id do áudio (content_attributes.dd_transcricao_de) só quando a mensagem tem UM áudio: com mais de um não há como dizer qual é qual
          const marca = m.mensagem && m.audios.length === 1 ? { [MARCA_TRANSCRICAO]: m.mensagem } : undefined;
          if (texto.trim()) {
            try {
              await p.nota(m.conversa, notaDaTranscricao(texto), marca);
            } catch (err) {
              // a chave nova não pode custar a nota: se o Chatwoot RESPONDEU e recusou (4xx), repete a mesma chamada sem ela (a transcrição não se refaz).
              // Sem resposta (tempo esgotado, rede) ou com erro dele (5xx) a nota provavelmente já existe: repetir a duplicaria, e é o que já era antes da marca
              const status = Number((err as { status?: unknown } | null)?.status);
              if (!marca || !(status >= 400 && status <= 499)) throw err;
              logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: o Chatwoot recusou a nota com a marca; repetindo sem a marca`);
              await p.nota(m.conversa, notaDaTranscricao(texto));
            }
          }
        } catch (err) {
          logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui transcrever o áudio`);
        }
      }
    }
  }
  // foto e PDF: o mesmo portão do áudio (unidade desligada saiu acima; a mensagem já é do paciente, fora de grupo). Nunca lança.
  await lerOsAnexos(m, p, mem.anexos);
  if (soEquipe) return; // a Sofia não roda nesta caixa: nenhuma rodada é agendada
  const antes = mem.esperas.get(m.conversa);
  if (antes !== undefined) p.cancelar(antes);
  const disparar = () => {
    // uma foto desta conversa ainda está sendo lida (a mensagem anterior não esperou por ela): a Sofia não roda com ela «sem leitura»; olha de novo daqui a pouco
    if (mem.anexos.lendo.has(m.conversa)) {
      mem.esperas.set(m.conversa, p.agendar(disparar, ESPERA_DA_LEITURA_MS));
      return;
    }
    mem.esperas.delete(m.conversa);
    rodarSofia(m, p, mem)
      .then((d) => {
        if (d === 'ocupada') mem.esperas.set(m.conversa, p.agendar(disparar, REPETE_SE_OCUPADA_MS));
      })
      .catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: a rodada da Sofia falhou`));
  };
  mem.esperas.set(m.conversa, p.agendar(disparar, ESPERA_SOFIA_MS));
}

export type Desfecho =
  | 'nota'
  | 'enviada'
  | 'sem-texto'
  | 'equipe-respondeu'
  | 'mudou'
  | 'teto'
  | 'sem-unidade'
  | 'falhou'
  | 'desligado'
  | 'calada'
  | 'sem-telefone'
  | 'ocupada'
  | 'horario-divergente'
  | 'cartao-no-kommo'
  | 'kommo-indisponivel'
  | 'pausada-pela-unidade'
  | 'fora-do-horario'
  | 'preco-segurado'
  | 'so-equipe'
  // a Sofia já tinha se despedido e o paciente só concordou («tá bem», «ok, obrigada»): nada a dizer, sem modelo (lib/encerramento.ts)
  | 'encerrada';

/**
 * A «assinatura» das mensagens PÚBLICAS da conversa: quantas são e qual é a última (pelo id do Chatwoot; sem id, pelo texto).
 * Mudou entre o começo e o fim da rodada = o paciente escreveu, a equipe respondeu ou outra cópia do servidor já respondeu.
 */
export function assinaturaDaConversa(mensagens: any[]): string {
  const publicas = mensagens.filter((m) => m?.private !== true && (Number(m?.message_type) === 0 || Number(m?.message_type) === 1) && !ehMensagemDeEspera(m));
  const ultima = publicas.at(-1);
  return `${publicas.length}|${ultima?.id ?? ultima?.content ?? ''}`;
}

/** Ferramentas que gravam na franquia ou no Asaas: se a rodada as usou, descartar a resposta deixa a equipe com trabalho a conferir. (lista em chatwoot-um-cerebro.ts) */

export async function rodarSofia(m: MensagemDoPaciente, p: PortasDaIa, mem: MemoriaDaIa): Promise<Desfecho> {
  const modo = p.estado(m.slug);
  if (modo === 'desligado') {
    await p.encerrarAtendimento?.(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
    return 'desligado';
  }
  // caixa «só equipe»: a Sofia não responde paciente aqui, por NENHUM caminho (o timer de 60 s, a retomada, a espera perdida…). Cala antes de qualquer leitura ou chamada ao modelo.
  // A etiqueta que sobrou de antes sai (nada mais: quem registra «por que não respondeu» é a chegada, uma vez por hora)
  if (sofiaSoEquipeNaCaixa(m.caixa)) {
    await p.encerrarAtendimento?.(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
    return 'so-equipe';
  }
  if (mem.emAndamento.has(m.conversa)) return 'ocupada';
  mem.emAndamento.add(m.conversa);
  const info: InfoDaRodada = {};
  let desfecho: Desfecho = 'falhou';
  try {
    desfecho = await rodarSofiaDessaConversa(m, p, mem, modo, info);
    return desfecho;
  } finally {
    mem.emAndamento.delete(m.conversa);
    // robô ligado: a Sofia não respondeu o paciente nesta rodada → a equipe precisa ver a conversa em «Abertas». Vale também quando ela respondeu
    // PASSANDO a conversa (o recado da passagem saiu, desfecho «enviada»): quem atende dali em diante é a equipe, e a conversa não pode ficar em «Pendentes».
    // `encerrada` também não abre: a conversa acabou bem (a Sofia se despediu e o paciente concordou), não há nada para a equipe responder
    if (p.abrirParaEquipe && desfecho !== 'ocupada' && desfecho !== 'encerrada' && (desfecho !== 'enviada' || info.passouParaEquipe)) {
      await p.abrirParaEquipe(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui abrir a conversa para a equipe`));
    }
    // a Sofia não vai mais responder nesta conversa (por ora): a etiqueta `sofia-atendendo` sai. Desfecho que ela vai tentar de novo
    // (`mudou`: o paciente escreveu outra vez; `ocupada`) não mexe aqui.
    if (p.encerrarAtendimento && DESFECHOS_QUE_ENCERRAM.has(desfecho)) {
      await p.encerrarAtendimento(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
    }
    // alerta «Sofia parou»: falha, teto ou erro com a Sofia LIGADA — confere daqui a N min se o paciente continua sem resposta (nunca atrapalha a rodada)
    if (modo === 'ligado' && DESFECHOS_QUE_PARAM.has(desfecho) && p.vigiarSofiaParou) {
      try {
        p.vigiarSofiaParou(m, desfecho);
      } catch (err) {
        logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui armar o alerta «Sofia parou»`);
      }
    }
    // aba Registro: a rodada em que ela NÃO respondeu ao paciente, e por quê (a resposta enviada já fica em sofia_mensagem)
    if (DESFECHOS_DO_REGISTRO.has(desfecho) && p.registrarEvento) {
      await p
        .registrarEvento({ slug: m.slug, conversa: m.conversa, tipo: 'decisao', nome: desfecho, detalhe: info.motivo ?? null })
        .catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui gravar a decisão no Registro`));
    }
  }
}

/** Desfechos em que a Sofia NÃO respondeu e não vai tentar de novo sozinha: a equipe é quem precisa olhar (a etiqueta «Sofia atendendo» sai). */
export const DESFECHOS_QUE_ENCERRAM: ReadonlySet<Desfecho> = new Set<Desfecho>([
  // `nota` = seco: a Sofia só deixa nota, não atende — a etiqueta de quando a unidade estava ligada não pode ficar
  'nota',
  'sem-texto',
  'teto',
  'sem-unidade',
  'falhou',
  'calada',
  'sem-telefone',
  'horario-divergente',
  'cartao-no-kommo',
  'kommo-indisponivel',
  // a unidade está pausada (recepção ou painel Agente): a Sofia não atende, então a etiqueta «Sofia atendendo» não pode ficar
  'pausada-pela-unidade',
  // fora do horário da IA (expediente da clínica, feriado): a equipe atende, a etiqueta «Sofia atendendo» não pode ficar
  'fora-do-horario',
  // a mensagem foi segurada (valor fora da tabela) e a conversa foi para a equipe
  'preco-segurado',
  // a última fala pública é nossa: a equipe respondeu (a pausa já teria tirado a etiqueta; se ela falhou, é aqui que sai) — se fosse a Sofia
  // mesma de outra cópia do servidor, a próxima mensagem do paciente repõe
  'equipe-respondeu',
]);

/** O que a rodada conta para o Registro além do desfecho (ex.: por que ficou calada). */
interface InfoDaRodada {
  motivo?: string;
  /** a Sofia passou a conversa para a equipe nesta rodada (o recado da passagem pode ter saído: desfecho «enviada») */
  passouParaEquipe?: boolean;
}
/** Desfechos que viram linha «não respondeu» no Registro (enviada já está em sofia_mensagem; ocupada é só uma nova tentativa). */
export const DESFECHOS_DO_REGISTRO: ReadonlySet<Desfecho> = new Set<Desfecho>([
  // a linha no Registro também é o que impede a «espera perdida» de achar a mensagem sem rodada e chamar a Sofia de novo
  'encerrada',
  'nota',
  'sem-texto',
  'equipe-respondeu',
  'mudou',
  'teto',
  'sem-unidade',
  'falhou',
  'calada',
  'sem-telefone',
  'horario-divergente',
  'cartao-no-kommo',
  'kommo-indisponivel',
  'pausada-pela-unidade',
  'preco-segurado',
]);

/** Cálculos do contexto em «só no papel» em andamento (conversa → …): uma por conversa, poucas ao mesmo tempo. */
const contextoEmSeco = new Set<number>();
const LIMITE_CONTEXTO_EM_SECO = 4;

async function rodarSofiaDessaConversa(m: MensagemDoPaciente, p: PortasDaIa, mem: MemoriaDaIa, modo: ModoDaSofia, info: InfoDaRodada = {}): Promise<Desfecho> {
  const chaveDia = `${m.slug}|${p.hoje()}`;
  // o painel do Agente conta daqui; falhar ao gravar não atrapalha o paciente
  const evento = async (tipo: EventoDaSofia['tipo'], extra: { nome?: string | null; detalhe?: string | null } = {}) => {
    // nunca atrapalha o paciente: nem a promessa recusada nem uma exceção síncrona da porta sobem daqui
    try {
      await p.registrarEvento?.({ slug: m.slug, conversa: m.conversa, tipo, ...extra });
    } catch (err) {
      logger.warn({ err: String(err), conversa: m.conversa, tipo }, `${ID_IA}: não consegui gravar o evento para o painel`);
    }
  };
  if ((mem.rodadas.get(chaveDia) ?? 0) >= TETO_SOFIA_POR_DIA) return 'teto';
  const inicioDaLeitura = Date.now();
  const mensagens = await p.mensagens(m.conversa);
  const msDaLeitura = Date.now() - inicioDaLeitura;
  const falas = falasDaConversa(mensagens);
  if (!falas) return 'equipe-respondeu';
  const unit = await p.unidade(m.slug);
  if (!unit) return 'sem-unidade';
  // PAUSA DA UNIDADE (colunas `pausa_*`: a página /pausa da recepção e o botão do painel Agente): a Sofia do CRM também respeita, como o Kommo. A mensagem do
  // paciente fica sem resposta da Sofia (a equipe vê no Registro) e ela NÃO responde sozinha quando a pausa acaba. Sem pausa, nada muda.
  if (emPausa(unit)) {
    // texto fixo: o motivo digitado e quem pausou aparecem na faixa do painel (qualquer atendente da unidade vê), mas NÃO se repetem em cada linha do Registro
    info.motivo = 'pausa da clínica';
    logger.info({ conversa: m.conversa, unit: m.slug }, `${ID_IA}: unidade pausada — a Sofia não responde`);
    return 'pausada-pela-unidade';
  }

  // HORÁRIO DA IA (`business_hours_*`, `business_hours_expediente`, feriado nacional): o mesmo portão da Sofia do Kommo. Fora da janela a equipe atende
  // e a Sofia fica calada; no modo «só fora do expediente» (Caxias, Petrópolis, Taubaté) é o contrário: calada DENTRO do expediente. Unidade sem
  // `business_hours_enabled` (Parauapebas) nunca cai aqui — 24 h como sempre. Conferido na hora de rodar (60 s depois da fala), não na da mensagem.
  if (foraDoHorarioDaIa(unit, p.agora?.())) {
    info.motivo = 'fora do horário da IA';
    logger.info({ conversa: m.conversa, unit: m.slug }, `${ID_IA}: fora do horário da IA nesta unidade — a Sofia não responde`);
    // aba Registro: uma linha por conversa por hora (no modo «só fora do expediente» seriam todas as mensagens do expediente); por isso não está em DESFECHOS_DO_REGISTRO
    const antes = mem.registrosDeForaDoHorario.get(m.conversa) ?? 0;
    if (Date.now() - antes >= 3_600_000 && p.registrarEvento) {
      mem.registrosDeForaDoHorario.set(m.conversa, Date.now());
      if (mem.registrosDeForaDoHorario.size > 5000) mem.registrosDeForaDoHorario.clear();
      await p.registrarEvento({ slug: m.slug, conversa: m.conversa, tipo: 'decisao', nome: 'fora-do-horario', detalhe: info.motivo }).catch(() => undefined);
    }
    return 'fora-do-horario';
  }

  // a conversa como está agora: já passada à equipe, em tratamento, grupo → calada; sem telefone não dá para conferir o Kommo nem a agenda
  await p.juntarCartao?.(m.conversa).catch(() => undefined); // nunca derruba a Sofia
  const lida = await p.conversa(m.conversa);
  if (!lida) return 'falhou';
  // quem JÁ É paciente e escreveu (inclusive pelo anúncio): a Sofia não responde e a conversa vai DIRETO para a equipe — etiqueta e nota com menção; com o robô,
  // sai de «Pendentes». Incidente da conversa 2842 (13/12/2026): paciente em tratamento clicou num anúncio no domingo e a Sofia o atendeu como lead novo.
  // Uma vez: depois da passagem a conversa fica com `esperando-humano` e a próxima mensagem cala por esse motivo. Seco: só uma nota. Falhar aqui não faz a Sofia responder.
  const paraAEquipe = async (motivo: string): Promise<void> => {
    if (modo === 'seco') {
      const aviso = `${m.conversa}|paciente`;
      if (!mem.avisosDoKommo.has(aviso)) {
        mem.avisosDoKommo.add(aviso);
        await p.nota(m.conversa, `🧪 [SECO] Sofia passaria esta conversa para a equipe e não responderia: ${motivo}`).catch(() => undefined);
      }
      return;
    }
    try {
      await p.passarParaEquipe(m.conversa, lida, motivo, falas, unit);
      await evento('equipe', { detalhe: 'ja-e-paciente' }).catch(() => undefined);
    } catch (err) {
      logger.error({ err: String(err), conversa: m.conversa }, `${ID_IA}: paciente da clínica calado, mas não consegui passar para a equipe`);
    }
  };
  const calar = motivoDeNaoResponder(lida);
  // o CONTATO está com `ia-pausada` e esta conversa ainda não (contato importado): a conversa é pausada e a Sofia cala (chatwoot-pausa-do-contato.ts). Outra razão
  // de calar (paciente em tratamento, grupo, interno, esperando humano, ou a pausa que a conversa já tem) tem a precedência e segue o desfecho que já tinha.
  if (!calar && (await herdarPausaDoContato({ conversa: m.conversa, lida, modo, conferidas: mem.contatoConferido, portas: p, ligada: pausaDoContatoLigada() })) === 'calar') {
    info.motivo = 'ia-pausada';
    return 'calada';
  }
  if (calar) {
    logger.info({ conversa: m.conversa, motivo: calar }, `${ID_IA}: a Sofia fica calada`);
    info.motivo = calar;
    // só os casos NOVOS (ficha do contato, «Fechou», «Compareceu»): a conversa no funil de tratamento já é da equipe e segue como sempre (calada, sem passagem),
    // senão cada mensagem de paciente em tratamento iria para «Esperando humano» e encheria a fila comercial
    const doFunil = String(lida.attrs.funil ?? '').trim() === 'Tratamento' || !!String(lida.attrs.etapa_tratamento ?? '').trim();
    if ((calar === 'em-tratamento' || calar === 'ja-compareceu') && !doFunil) {
      await paraAEquipe(calar === 'em-tratamento' ? 'paciente em tratamento na clínica — a Sofia não atende quem já é paciente' : 'paciente que já passou pela avaliação — a Sofia não atende quem já é paciente');
    }
    return 'calada';
  }
  if (!lida.telefone) {
    logger.warn({ conversa: m.conversa }, `${ID_IA}: conversa sem telefone — a Sofia não responde`);
    return 'sem-telefone';
  }

  // A CONVERSA JÁ ACABOU (João, 11/12/2026: «a IA parece que não sabe finalizar uma conversa… sempre tem algo a falar»; caixa 10: «Sim, obrigada» → «Fico no aguardo então!» →
  // «Tá bem» → «Combinado! Qualquer coisa…»): a regra do Kommo, pela forma da conversa (`conversaJaAcabou`, lib/encerramento.ts). A Sofia não responde — sem modelo, sem nota;
  // a etiqueta `sofia-atendendo` fica (a próxima mensagem dele é atendida normalmente) e a conversa não abre para a equipe. Medido em 7 dias na conta 1: 3 casos, os 3
  // respondidos de novo. As mensagens com hora e anexo vêm de `mensagensDaConversa` (a mesma leitura do alerta de demora): anexo de qualquer tipo no turno = a regra não vale.
  // Os ids do conector vão junto (6ª revisão): numa conta em que a Sofia não é robô e fala por um usuário conector diferente do 2, sem eles a fala dela vira «equipe»
  // (`daEquipe`) e a regra não vale aqui, mas vale no alerta e no Cérebro.
  const integracao = new Set([...idsDaIntegracao(mensagens), ...mem.usuariosDaIntegracao]);
  if (conversaJaAcabou(mensagensDaConversa(mensagens, integracao).filter((x) => x.papel !== 'passagem').map(falaComHora))) {
    info.motivo = 'o paciente só concordou depois da despedida da Sofia';
    logger.info({ conversa: m.conversa, unit: m.slug }, `${ID_IA}: a conversa já tinha acabado (o paciente só concordou) — a Sofia não responde`);
    return 'encerrada';
  }

  // cartão ATIVO no Kommo da unidade: quem atende é o Kommo (decisão 31). Se não deu para conferir, não responde (melhor calar que duplicar).
  // EXCEÇÃO por caixa (`CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS`, nasce desligada): numa caixa que o Kommo não atende, o cartão aberto de lá não é «outra Sofia falando»
  // (a nota seria falsa e o lead de anúncio ficaria sem resposta); não consulta o cartão e a franquia vale no modo ESTRITO, como na unidade cortada.
  const portao = portaoDoCartao(unit, m.caixa);
  if (!portao.consultaCartao && !p.tratamentoNaFranquia) {
    // as portas reais sempre trazem a franquia; sem ela a caixa listada ficaria SEM barreira (nem cartão nem franquia): melhor calar
    logger.warn({ conversa: m.conversa, unit: m.slug, caixa: m.caixa }, `${ID_IA}: caixa sem Kommo mas sem porta da franquia — a Sofia não responde`);
    return 'calada';
  }
  let cartao: { leadId: number } | null;
  try {
    cartao = portao.consultaCartao ? await p.cartaoNoKommo(unit, lida.telefone) : null;
  } catch (err) {
    logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui conferir o Kommo — a Sofia não responde`);
    return 'kommo-indisponivel';
  }
  if (cartao) {
    info.motivo = `lead ${cartao.leadId} no Kommo`;
    const aviso = `${m.conversa}|${cartao.leadId}`;
    if (!mem.avisosDoKommo.has(aviso)) {
      mem.avisosDoKommo.add(aviso);
      await p.nota(
        m.conversa,
        `${modo === 'seco' ? '🧪 [SECO] ' : '⏸ '}Sofia NÃO responde aqui: este paciente tem cartão ATIVO no Kommo (lead ${cartao.leadId}). Quem atende é o Kommo; nada foi enviado.`,
      );
    }
    return 'cartao-no-kommo';
  }

  // paciente EM TRATAMENTO: pergunta à franquia. Unidade que SAIU da Kommo (kommo-cortado.ts): a trava do cartão não vale mais e é a franquia quem segura
  // (tratamento ativo, sessão futura ou avaliação recente; franquia que não conferiu também cala). Unidade que ainda tem Kommo: o cartão ativo segurou acima;
  // sobra o paciente cujo cartão está fechado em «Perdido» ou nunca existiu — aí só o sinal forte (tratamento ativo ou sessão futura) cala.
  // Incidente de 30/11 (conversa 104, Parauapebas): paciente com sessão marcada para o dia seguinte, cartão em Perdido, a Sofia atendeu como lead.
  if (p.tratamentoNaFranquia) {
    const tratamento = await p.tratamentoNaFranquia(unit, lida.telefone, portao.estrito);
    if (tratamento) {
      info.motivo = tratamento;
      const aviso = `${m.conversa}|tratamento`;
      if (!mem.avisosDoKommo.has(aviso)) {
        mem.avisosDoKommo.add(aviso);
        await p.nota(m.conversa, `${modo === 'seco' ? '🧪 [SECO] ' : '⏸ '}Sofia NÃO responde aqui: ${tratamento}. Quem atende é a equipe; nada foi enviado.`);
        // e a conversa vai para a equipe (a nota sozinha deixava a conversa em «Pendentes» do robô, sem ninguém avisado). No seco a nota acima já basta.
        // só quando a franquia DISSE que é paciente (`motivoDoPaciente`, kommo-cortado.ts): franquia que falhou («não consegui conferir») só cala esta mensagem,
        // como antes — passar à equipe aí tiraria a Sofia da conversa de vez por uma falha passageira (revisão do sênior, #773)
        if (modo !== 'seco' && tratamento.startsWith('paciente da franquia')) await paraAEquipe(tratamento);
      }
      return 'calada';
    }
  }

  // a equipe já combinou horário na conversa e não bate com a agenda da franquia: a Sofia não afirma horário nenhum, passa para a equipe
  const combinado = combinadoPelaEquipe(mensagens, integracao);
  if (combinado) {
    const reais = await p.agendaReal(unit, lida).catch((err) => {
      logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui conferir a agenda para o horário combinado`);
      return null;
    });
    const divergencia = divergenciaDoCombinado(combinado, reais);
    if (divergencia) {
      const motivo = `${divergencia}. A Sofia não confirma horário por conta própria: confira com o paciente.`;
      if (modo === 'seco') {
        const aviso = `${m.conversa}|${combinado.trecho}`;
        if (!mem.avisosDeHorario.has(aviso)) {
          mem.avisosDeHorario.add(aviso);
          await p.nota(m.conversa, `🧪 [SECO] Sofia passaria esta conversa para a equipe e não responderia: ${motivo}`);
        }
      } else {
        try {
          await p.passarParaEquipe(m.conversa, lida, motivo, falas, unit);
        } catch (err) {
          logger.error({ err: String(err), conversa: m.conversa }, `${ID_IA}: horário combinado diverge da agenda, mas não consegui passar para a equipe`);
          return 'falhou';
        }
        await evento('equipe', { detalhe: 'horario-divergente' });
      }
      return 'horario-divergente';
    }
  }

  // confere e conta num passo só (sem await no meio): duas conversas rodando juntas não perdem incremento nem passam do teto
  const feitas = mem.rodadas.get(chaveDia) ?? 0;
  if (feitas >= TETO_SOFIA_POR_DIA) return 'teto';
  mem.rodadas.set(chaveDia, feitas + 1);
  // «O ATENDE ENXERGA O PACIENTE» (chave `chatwoot-enxerga-paciente`, por unidade e por caixa; nasce desligada): o histórico fundo com a marca de quem falou e a franquia pelo telefone
  // (ou o aviso de que não foi possível conferir). Só LÊ e nunca lança; a porta devolve null com a chave desligada e então NADA abaixo muda no que a Sofia recebe nem no que ela responde (o registro do contexto, se ligado, só anota as 3 fontes novas como `desligada`)
  // Se a porta lançar (a real nunca lança), a rodada segue como na base e o registro anota `falhou`: nesse caso o modelo NÃO recebe o aviso de agenda não conferida (defeito de montagem, não de franquia)
  let enxergaFalhou = false;
  // começa AGORA e é esperada só depois de o contexto do paciente também ter começado: as duas leituras andam juntas (o pior caso é o maior dos dois tetos, não a soma)
  const enxergaPronta: Promise<ResultadoDoEnxerga | null> = p.enxergarPaciente
    ? p.enxergarPaciente({ unit, slug: m.slug, caixa: m.caixa, conversa: m.conversa, lida, mensagens, msDaLeitura }).catch((err: unknown) => {
        enxergaFalhou = true;
        logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui montar «o Atende enxerga o paciente» — a Sofia segue como na base`);
        return null;
      })
    : Promise.resolve(null);
  // REGISTRO DO CONTEXTO (chave `registro-do-contexto`, por unidade e por caixa): só anota o que entrou no que a Sofia recebe; com a chave desligada o coletor é null e nada abaixo muda
  let coletor: ColetorDoContexto | null = null;
  try {
    coletor = p.coletorDoContexto?.({ unitId: unit.id, slug: m.slug, canal: 'chatwoot', chatwoot: { conta: contaDaCaixa(m.caixa) ?? null, caixa: m.caixa, conversa: m.conversa } }) ?? null;
  } catch (err) {
    coletor = null;
    logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: o registro do contexto não começou (o turno segue sem ele)`);
  }
  // o que ela já sabe deste paciente (outras conversas do mesmo contato, cadastro antigo): só lê, só com a chave ligada, e nunca atrapalha a rodada
  const coletorDoContextoDoPaciente = coletor;
  const lerContextoDoPaciente = async (): Promise<string | null> => {
    let contexto: string | null = null;
    if (p.contextoDoPaciente) {
      const pedidoDoContexto = { slug: m.slug, caixa: m.caixa, conversa: m.conversa, lida, mensagens, ...(coletorDoContextoDoPaciente ? { coletor: coletorDoContextoDoPaciente } : {}) };
      const estadoDoContexto = p.estadoDoContexto ? p.estadoDoContexto({ slug: m.slug, caixa: m.caixa }) : 'ligado';
      if (estadoDoContexto === 'ligado') {
        const inicioDoContexto = Date.now();
        contexto = await p.contextoDoPaciente(pedidoDoContexto).catch((err: unknown) => {
          coletorDoContextoDoPaciente?.fonte('contexto_do_paciente', { situacao: 'falhou', ms: Date.now() - inicioDoContexto });
          coletorDoContextoDoPaciente?.erroDeLeitura('contexto_do_paciente', err);
          return null;
        });
        // porta que não anotou nada (a de teste): resta dizer se o bloco veio
        coletorDoContextoDoPaciente?.fonte('contexto_do_paciente', { situacao: contexto ? 'usada' : 'vazia', ms: Date.now() - inicioDoContexto });
      } else if (estadoDoContexto === 'seco') {
        coletorDoContextoDoPaciente?.fonte('contexto_do_paciente', { situacao: 'desligada', detalhe: 'so_no_papel' });
        // SÓ NO PAPEL: o cálculo roda ao lado, sem esperar (custaria até 8 s e ~20 leituras do Chatwoot em TODA resposta); o resultado é jogado fora e a falha só vai ao log
        // uma por conversa e no máximo LIMITE_CONTEXTO_EM_SECO ao mesmo tempo: uma rajada de mensagens não vira uma rajada de ~20 leituras cada no Chatwoot
        if (!contextoEmSeco.has(m.conversa) && contextoEmSeco.size < LIMITE_CONTEXTO_EM_SECO) {
          contextoEmSeco.add(m.conversa);
          void (async () => p.contextoDoPaciente!(pedidoDoContexto))()
            .catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_CONTEXTO}: o cálculo do «só no papel» falhou (a resposta não esperou por ele)`))
            .finally(() => contextoEmSeco.delete(m.conversa));
        }
      } else {
        // desligado: não chama nada
        coletorDoContextoDoPaciente?.fonte('contexto_do_paciente', { situacao: 'desligada' });
      }
    } else coletorDoContextoDoPaciente?.fonte('contexto_do_paciente', { situacao: 'desligada' });
    return contexto;
  };
  const contextoPronto = lerContextoDoPaciente();
  contextoPronto.catch(() => undefined); // enquanto o «enxerga» é esperado, uma falha dele não pode virar «promessa sem tratamento» (o await mais abaixo a devolve como sempre)
  const enxerga = await enxergaPronta;
  try {
    // a PRIMEIRA anotação de cada fonte vale: as do «enxerga» (os números do que o modelo recebe de verdade) vêm antes das da base, que descreveriam só a 1ª página
    if (coletor && p.enxergarPaciente) {
      if (enxerga) for (const f of enxerga.fontes) coletor.fonte(f.nome, f.dados);
      else for (const nome of FONTES_DO_ENXERGA) coletor.fonte(nome, { situacao: enxergaFalhou ? 'falhou' : 'desligada' });
    }
    // `p.mensagens` lê `conversations/:id/messages` SEM parâmetro de página: o Chatwoot devolve a página dele (20), a mesma que o leitor do contexto do paciente mede (TAMANHO_DA_PAGINA)
    if (coletor) registrarLeituraDoChatwoot(coletor, { lidas: mensagens.length, juntas: juntarFalas(mensagens).length, enviadas: falas.length, teto: MAX_MENSAGENS_LIDAS, pagina: TAMANHO_DA_PAGINA, ms: msDaLeitura, anexos: contarAnexosDoTurno(mensagens) });
  } catch (err) {
    coletor = null;
    logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: o registro do contexto não anotou a leitura (o turno segue sem ele)`);
  }
  let contexto = await contextoPronto;
  // o bloco do «enxerga» soma-se ao do contexto do paciente (primeiro o dele, depois este)
  if (enxerga?.bloco) contexto = contexto ? `${contexto}\n\n${enxerga.bloco}` : enxerga.bloco;
  // AS NOTAS DA EQUIPE (chatwoot-notas-da-equipe.ts): a nota privada que GENTE da equipe deixou («Lig. 16:10 nao atendeu - Bianca»). Sem chave: vale em toda unidade em que a Sofia do CRM responde.
  // Procura nas mensagens que a rodada já leu (as do «enxerga», se ligado, incluem as páginas antigas); nunca lança; sem nota de gente nada muda no que o modelo recebe
  const lidasParaAsNotas = enxerga?.mensagens ?? mensagens;
  const notas = await notasDaRodada({
    mensagens: lidasParaAsNotas,
    integracao: mem.usuariosDaIntegracao,
    integracaoPorPrefixo: idsDaIntegracao(lidasParaAsNotas),
    ...(p.donoDoToken ? { dono: () => p.donoDoToken!() } : {}),
    fuso: fusoDaUnidade(unit),
    agora: p.agora?.() ?? new Date(),
  });
  coletor?.fonte('notas_da_equipe', notas.fonte);
  if (notas.bloco) {
    contexto = contexto ? `${contexto}\n\n${notas.bloco}` : notas.bloco;
    // só números no log: o texto da nota nunca vai para o log
    logger.info({ conversa: m.conversa, unit: m.slug, notas: notas.entraram, elegiveis: notas.elegiveis }, `${ID_IA}: notas da equipe entregues à Sofia`);
  }
  // O QUE ELE JÁ RESPONDEU (chave `chatwoot-ja-respondido`, por unidade e por caixa): a camada 1 da regra `pergunta-ja-respondida`, que no Atende não agia (o prompt sai sem histórico). Pura e sem leitura de rede;
  // nunca lança; só LIGADA o bloco entra no preâmbulo; em «só no papel» só o registro anota; o registro guarda a quantidade de temas, nunca o texto do paciente
  let jaRespondido: string | null = null;
  if (p.estadoDoJaRespondido) {
    const estadoJa = p.estadoDoJaRespondido({ slug: m.slug, caixa: m.caixa });
    if (estadoJa === 'desligado') coletor?.fonte('ja_respondido', { situacao: 'desligada' });
    else {
      try {
        const ja = jaRespondidoDaConversa(falas);
        if (estadoJa === 'ligado') {
          jaRespondido = ja.bloco;
          coletor?.fonte('ja_respondido', { situacao: ja.bloco ? 'usada' : 'vazia', quantidade: ja.temas, total: TOTAL_DE_TEMAS });
          if (ja.bloco) logger.info({ conversa: m.conversa, unit: m.slug, temas: ja.temas }, `${ID_JA_RESPONDIDO}: entregue à Sofia`);
        } else coletor?.fonte('ja_respondido', { situacao: 'desligada', detalhe: 'so_no_papel', quantidade: ja.temas, total: TOTAL_DE_TEMAS });
      } catch (err) {
        logger.warn({ err: String(err), conversa: m.conversa }, `${ID_JA_RESPONDIDO}: o cálculo falhou (a Sofia segue sem o bloco)`);
        coletor?.fonte('ja_respondido', { situacao: 'falhou' });
      }
    }
  }
  const ultimaSaida = ultimaSaidaDaConversa(mensagens);
  const r = await p.sofia(unit, falas, { conversa: m.conversa, caixa: m.caixa, modo, lida, clinicaJaFalou: clinicaJaFalouNaPagina(enxerga?.mensagens ?? mensagens), ...(contexto ? { contexto } : {}), ...(jaRespondido ? { jaRespondido } : {}), ...(ultimaSaida ? { ultimaSaida } : {}), ...(coletor ? { coletor } : {}), ...(enxerga?.falasDoModelo ? { falasDoModelo: enxerga.falasDoModelo } : {}) });
  // grava sem esperar: falha vira aviso no log e o turno segue (só rodada em que a Sofia devolveu resposta, inclusive no seco; sem resposta não grava)
  if (r) gravarSemEsperar(coletor);
  if (!r) {
    // o paciente ficaria sem resposta e sem aviso: no ligado a equipe é avisada (no seco o erro já está no log)
    if (modo === 'ligado') await p.nota(m.conversa, '⚠ A Sofia não conseguiu responder agora (falha do modelo ou das ferramentas). A mensagem do paciente está sem resposta: responda por aqui.').catch(() => undefined);
    return 'falhou';
  }

  if (modo === 'seco') {
    await p.nota(m.conversa, notaDaSofia(r.resposta, r.acoes) + (r.precoSegurado ? `\n\n🛑 Valor fora da tabela (${textoDosValores(r.precoSegurado.valores)}): no ligado esta mensagem seria SEGURADA e a conversa iria para a equipe.` : ''));
    return 'nota';
  }
  // o que ela FEZ conta agora (a resposta pode ser descartada logo abaixo): consulta marcada na franquia, passagem para a equipe
  if (r.agendou) {
    await evento('marcou', { nome: lida.nome || null, detalhe: `${r.agendou.data}T${r.agendou.hora}` });
    await p.avisarAgendamento?.({ slug: m.slug, caixa: m.caixa, unidade: unit.name, conversa: m.conversa, paciente: lida.nome || null, data: r.agendou.data, hora: r.agendou.hora }).catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: o aviso do agendamento não saiu`));
  } else if (!r.passouParaEquipe && r.acoes.some((a) => a.tool === 'consultar_horarios')) {
    // ofereceu horários e não marcou: é o que o alerta de «agendamento perdido» vigia (só o ligado grava)
    await evento('ofereceu');
  }
  // PASSAGEM QUE NÃO SE PERGUNTA (chatwoot-sofia-conduta.ts): o paciente mandou comprovante de pagamento e a Sofia não passou a conversa — passa aqui, com o mesmo `passarParaEquipe` do
  // alerta (etiqueta `esperando-humano`, etapa «Esperando humano» salvo etapa protegida, nota com a menção). Conversa 3086 (16/12/2026): comprovante lido, «a equipe confere» dito, ninguém chamado.
  // Antes dos descartes de baixo de propósito: mesmo que a resposta não saia (o paciente escreveu de novo), a equipe precisa ver o comprovante. Falhar não derruba a rodada: vira nota.
  if (r.passagemObrigatoria && !r.passouParaEquipe) {
    try {
      await p.passarParaEquipe(m.conversa, { ...lida, attrs: { ...lida.attrs, etapa: etapaParaPassagem([r.etapa, null, lida.attrs.etapa]) } }, r.passagemObrigatoria.motivo, falas, unit);
      r.passouParaEquipe = true;
      r.motivoDaPassagem = r.passagemObrigatoria.codigo;
    } catch (err) {
      logger.error({ err: String(err), conversa: m.conversa }, `${ID_IA}: o paciente mandou comprovante, mas não consegui passar para a equipe`);
      await p.nota(m.conversa, '⚠ O paciente mandou comprovante de pagamento e eu não consegui passar a conversa para a equipe: pegue esta conversa e confira o pagamento no extrato. A Sofia não confirma pagamento.').catch(() => undefined);
    }
  }
  if (r.passouParaEquipe) {
    info.passouParaEquipe = true;
    if (!r.motivoDaPassagem) logger.info({ conversa: m.conversa }, `${ID_IA}: passou para a equipe sem categoria de motivo (a tela mostra «sem motivo registrado»)`);
    await evento('equipe', { detalhe: r.motivoDaPassagem ?? null });
    // a Sofia passou a conversa: a etiqueta sai (o webhook da etiqueta `esperando-humano` também conferiria, isto é só mais cedo)
    await p.encerrarAtendimento?.(m.conversa).catch((err: unknown) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui tirar a etiqueta sofia-atendendo`));
  }

  // ligado: o paciente pode ter escrito de novo (ou a equipe respondido, ou outra cópia do servidor) enquanto a Sofia pensava
  const gravou = r.acoes.some((a) => FERRAMENTAS_QUE_GRAVAM.has(a.tool));
  const alerta = (porque: string) =>
    [`⚠ A Sofia agiu mas a resposta ao paciente NÃO saiu (${porque}). Confira com ele o que foi feito:`, ...(notaDoLigado(r.acoes)?.split('\n').slice(1) ?? [])].join('\n');
  const depois = await p.mensagens(m.conversa).catch((err) => {
    logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui reler a conversa antes de responder`);
    return null;
  });
  if (!depois || assinaturaDaConversa(depois) !== assinaturaDaConversa(mensagens) || !falasDaConversa(depois)) {
    logger.info({ conversa: m.conversa, gravou }, `${ID_IA}: a conversa mudou enquanto a Sofia pensava — resposta descartada`);
    const nota = gravou ? alerta('a conversa mudou enquanto ela pensava') : notaDoLigado(r.acoes);
    if (nota) await p.nota(m.conversa, nota).catch(() => undefined);
    return 'mudou';
  }
  // a equipe pode ter assumido a conversa (etiqueta, etapa, marca de interno) enquanto ela pensava, sem escrever nada
  const agoraLida = await p.conversa(m.conversa).catch(() => null);
  // RECADO DA PASSAGEM: quando foi a própria Sofia que passou a conversa nesta rodada (`pausar_ia`), a marca «esperando humano» é DELA, não da equipe
  // assumindo. A resposta do turno é o recado da passagem («vou chamar a equipe») e TEM de sair: sem ela o paciente fica no silêncio. Medido em
  // 09/12/2026 no CRM: 7 passagens em 14 dias, nenhum recado entregue. Qualquer OUTRO motivo (interno, pausa posta por gente, tratamento) segue calando,
  // e a conversa em que alguém escreveu no meio do caminho já foi descartada acima.
  const calou = agoraLida ? motivoDeNaoResponder(agoraLida, { semAPassagem: r.passouParaEquipe }) : null;
  if (calou) {
    info.motivo = calou;
    logger.info({ conversa: m.conversa, motivo: calou, gravou }, `${ID_IA}: a conversa passou para a equipe enquanto a Sofia pensava — resposta descartada`);
    const nota = gravou ? alerta(`a conversa passou para a equipe (${calou}) enquanto ela pensava`) : null;
    if (nota) await p.nota(m.conversa, nota).catch(() => undefined);
    return 'mudou';
  }
  // a clínica pode ter aberto (modo «só fora do expediente») ou fechado enquanto a Sofia pensava: a resposta não sai por cima da equipe
  if (foraDoHorarioDaIa(unit, p.agora?.())) {
    info.motivo = 'fora do horário da IA';
    logger.info({ conversa: m.conversa, gravou }, `${ID_IA}: o horário da IA acabou enquanto a Sofia pensava — resposta descartada`);
    if (gravou) await p.nota(m.conversa, alerta('o horário da Sofia acabou enquanto ela pensava')).catch(() => undefined);
    return 'fora-do-horario';
  }
  // PREÇO ÚNICO (ligado): a fala trazia valor que não é da unidade. NÃO sai: o paciente recebe só o aviso de que a equipe confere, a conversa vai
  // para a equipe e a nota privada traz o que a Sofia ia dizer (e o que ela já fez, se gravou algo). O Pix e o endereço, que vêm das ferramentas e
  // não do texto do modelo, saem como sempre: a consulta e a cobrança já existem e o paciente precisa delas.
  if (r.precoSegurado) {
    const valores = textoDosValores(r.precoSegurado.valores);
    info.motivo = `valor fora da tabela (${valores})`;
    logger.warn({ conversa: m.conversa, valores }, `${ID_IA}: preço fora da tabela — mensagem da Sofia segurada, conversa para a equipe`);
    // marcou nesta rodada e a fala (que trazia a confirmação) foi segurada: o paciente recebe a confirmação com dia e hora, montada aqui (nunca pelo
    // modelo, que erra o dia da semana), junto do aviso — sem o valor. Sem consulta marcada, só o aviso, como antes.
    const confirmacao = r.agendou ? `Sua consulta está marcada para ${dataPorExtenso(r.agendou.data)} às ${r.agendou.hora} ✅` : null;
    const avisou = await p
      .publica(m.conversa, confirmacao ? `${confirmacao}\n\n${avisoDePrecoSegurado(unit.slug)}` : avisoDePrecoSegurado(unit.slug))
      .then(() => true)
      .catch((err) => {
        logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui mandar o aviso de preço segurado`);
        return false;
      });
    let passou = r.passouParaEquipe; // já passada nesta rodada (pausar_ia): não passa de novo nem conta duas vezes
    if (!passou) {
      try {
        // a etapa de AGORA (no fim da rodada), não a lida antes dela: se a Sofia marcou, ela já é «Agendado» e a passagem não a desfaz em «Esperando humano»
        const etapaAtual = etapaParaPassagem([r.etapa, agoraLida?.attrs.etapa, lida.attrs.etapa]);
        await p.passarParaEquipe(m.conversa, { ...lida, attrs: { ...lida.attrs, etapa: etapaAtual } }, `a Sofia ia citar ${valores}, valor fora da tabela da unidade: mensagem segurada`, falas, unit);
        passou = true;
        await evento('equipe', { detalhe: 'valor-pagamento' });
      } catch (err) {
        logger.error({ err: String(err), conversa: m.conversa }, `${ID_IA}: preço fora da tabela, mas não consegui passar para a equipe`);
      }
    }
    const acoes = r.acoes.length ? `\n${(notaDoLigado(r.acoes) ?? '').split('\n').slice(1).join('\n')}` : '';
    await p
      .nota(
        m.conversa,
        `🛑 Mensagem da Sofia SEGURADA: ela citou ${valores}, que não é da tabela desta unidade. ` +
          `${avisou ? (confirmacao ? 'O paciente recebeu a confirmação do dia e horário e um aviso de que a equipe confere o valor.' : 'O paciente recebeu só um aviso de que a equipe confere o valor.') : 'O paciente NÃO recebeu nada (o aviso não saiu).'} ` +
          `${passou ? '' : 'NÃO consegui passar a conversa para a equipe: pegue esta conversa. '}Responda por aqui.\nO que ela ia dizer: «${r.precoSegurado.texto.slice(0, 600)}»${acoes}`,
      )
      .catch(() => undefined);
    for (const extra of [r.pix, r.cartao]) {
      if (!extra) continue;
      const saiu = await p.publica(m.conversa, extra).then(() => true, () => false);
      if (saiu && extra === r.pix) await evento('pix');
    }
    // só o registro: `falhou` depois de a Sofia gravar algo (agenda, cadastro, Pix) não pode ser retomado (chatwoot-sofia-retomada.ts)
    if (!passou && gravou) info.motivo = 'gravou';
    return passou ? 'preco-segurado' : 'falhou';
  }
  if (r.soMarca) {
    // chave `chatwoot-enxerga-paciente`: o modelo respondeu SÓ com uma marca interna do histórico (sobrou nada a dizer). Não é silêncio: a equipe é avisada na hora e o desfecho é «falhou»
    // a rodada que GRAVOU algo (cadastro, cancelamento, Pix) e respondeu só a marca leva «gravou», como a de resposta vazia: senão a retomada a repete e grava em dobro
    info.motivo = gravou ? 'gravou' : 'resposta só com marca interna';
    logger.warn({ conversa: m.conversa, unit: m.slug, gravou }, `${ID_IA}: a resposta do modelo era só uma marca interna do histórico — nada saiu ao paciente, a equipe foi avisada`);
    await p
      .nota(m.conversa, gravou ? alerta('o modelo respondeu só com uma marca interna, sem texto') : '⚠ A Sofia não conseguiu responder agora (a resposta veio sem texto para o paciente). A mensagem do paciente está sem resposta: responda por aqui.')
      .catch(() => undefined);
    return 'falhou';
  }
  if (!r.resposta || r.semResposta) {
    if (gravou) {
      await p.nota(m.conversa, alerta('o modelo não escreveu a resposta')).catch(() => undefined);
      info.motivo = 'gravou'; // a retomada (chatwoot-sofia-retomada.ts) não repete uma rodada que já gravou na franquia ou no Asaas
    }
    // contável no log: a passagem que ficou sem recado porque o modelo não escreveu nada (a equipe já foi avisada pela nota da passagem)
    if (r.passouParaEquipe) logger.warn({ conversa: m.conversa, motivo: r.motivoDaPassagem ?? null }, `${ID_IA}: passou para a equipe SEM recado ao paciente (o modelo não escreveu a resposta)`);
    return 'sem-texto';
  }
  try {
    const enviada = await p.publica(m.conversa, r.resposta);
    if (enviada?.usuario) mem.usuariosDaIntegracao.add(enviada.usuario);
    // contável no log: de cada passagem para a equipe, em quantas o paciente recebeu o recado
    if (r.passouParaEquipe) logger.info({ conversa: m.conversa, motivo: r.motivoDaPassagem ?? null }, `${ID_IA}: recado da passagem entregue ao paciente`);
    // a resposta ganha 👍/👎 no balão do Chatwoot (tela Agente); falhar aqui não atrapalha o paciente
    if (enviada?.mensagem && p.registrarResposta)
      await p
        .registrarResposta({ mensagem: enviada.mensagem, conversa: m.conversa, slug: m.slug, texto: r.resposta, fala: ultimaFalaDoPaciente(falas) })
        .catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui guardar a resposta para a avaliação`));
  } catch (err) {
    // as ferramentas já gravaram: sem resposta o paciente fica sem saber. A equipe é avisada (nota) e a exceção sobe para o log.
    logger.error({ err: String(err), conversa: m.conversa, gravou }, `${ID_IA}: não consegui mandar a resposta da Sofia`);
    if (gravou) {
      await p.nota(m.conversa, alerta('o Chatwoot recusou a mensagem')).catch(() => undefined);
      info.motivo = 'gravou'; // só o registro: a retomada não repete uma rodada que já gravou
    }
    throw err;
  }
  // RESGATE: a resposta saiu — agora o lead que voltou de «Perdido» passa para «Resgate». Confere a etapa de AGORA (a equipe pode ter mexido enquanto a Sofia pensava).
  // E o que a Sofia tinha posto em «Resgate» e recusou de vez («não quero mais») volta para «Perdido».
  const etapaDeAgora = agoraLida ? String(agoraLida.attrs.etapa ?? '').trim() : null;
  const mudanca = r.resgatar && etapaDeAgora === 'Perdido' ? { de: 'Perdido', para: 'Resgate' } : r.devolverAPerdido && etapaDeAgora === 'Resgate' ? { de: 'Resgate', para: 'Perdido' } : null;
  if (mudanca && p.gravarEtapa) {
    try {
      await p.gravarEtapa(m.conversa, mudanca.para, mudanca.para === 'Perdido' ? { semFollowUp: true, ...(r.pediuParaParar ? { pediuParaParar: true } : {}) } : undefined);
      r.acoes.push({ tool: 'mover_etapa', args: { etapa: mudanca.para, de: mudanca.de, automatico: true } });
    } catch (err) {
      logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: respondi o paciente, mas não consegui pôr a conversa em «${mudanca.para}»`);
    }
  }
  // o Pix e o endereço são mensagens à parte: falhar nelas não desfaz o que já foi
  for (const extra of [r.pix, r.cartao]) {
    if (!extra) continue;
    const saiu = await p
      .publica(m.conversa, extra)
      .then(() => true)
      .catch((err) => {
        logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: não consegui mandar a mensagem extra (Pix/endereço)`);
        return false;
      });
    if (saiu && extra === r.pix) await evento('pix');
  }
  const nota = notaDoLigado(r.acoes);
  if (nota) await p.nota(m.conversa, nota).catch(() => undefined);
  return 'enviada';
}

// ── a rota ─────────────────────────────────────────────────────────────────────────────────────────

/** Tudo o que a IA precisa DE UMA CONTA do Chatwoot: as portas, a memória (debounce, rodadas, avisos) e a trava das etiquetas. Uma por conta. */
export interface EstadoDaConta {
  portas: PortasDaIa;
  mem: MemoriaDaIa;
  ponte: PortasDaPonte;
  pausa: PortaDaPausa;
  /** o contexto da conta (url/token): para descobrir o conector DA CONTA (`robosDaConta`) */
  ctx: ContextoChatwoot;
  resolver: PortasDoResolver;
  origem: PortasDaOrigem;
  /** Origem «Formulário» pelo texto pronto (chatwoot-origem.ts) */
  formulario: PortasDoFormulario;
  chat: PortaDoChatwoot;
  nota: PortasDaNota;
  /** a trava de «Perdido: motivo» por conversa — o id da conversa é POR CONTA, então a trava também */
  trava: Set<number>;
}

const estados = new Map<number, { assinatura: string; estado: EstadoDaConta }>();

/** Só para os testes: esquece os estados guardados. */
export const esquecerEstadosDaIa = (): void => estados.clear();

/**
 * O estado da IA da CONTA `conta` (id no Chatwoot). A conta do ambiente (Parauapebas) monta exatamente o que sempre montou: o mesmo contexto,
 * o robô do `CHATWOOT_SOFIA_BOT_TOKEN` e uma memória nova. Uma conta própria usa o contexto/token dela e o robô DELA (ou nenhum): a memória
 * nunca é compartilhada, porque a conversa 5 de uma conta não é a conversa 5 de outra. `null` = conta sem unidade/token: não responde.
 */
export function estadoDoReceptor(conta: number, e: NodeJS.ProcessEnv = process.env): EstadoDaConta | null {
  const base = contextoDoAmbiente(e);
  if (!base) return null;
  const ehAmbiente = ehContaDoAmbiente(conta, e);
  const dona = ehAmbiente ? { slug: null, ctx: base } : donaDaConta(base, conta, e);
  const contaDoCtx = dona?.ctx.conta;
  if (!dona || !contaDoCtx) {
    estados.delete(conta); // a configuração recarregou e nenhuma unidade usa mais essa conta
    return null;
  }
  const ctx = dona.ctx;
  const sufixo = dona.slug ? configDaUnidade(dona.slug)?.envSufixo : undefined;
  const tokenRobo = ehAmbiente ? tokenDoRobo(e) : tokenDoRobo(e, sufixo);
  // o que alimenta as portas: se a configuração recarregou e algo disso mudou (conta, token, robô), as portas são refeitas — a MEMÓRIA e a trava
  // ficam (uma rodada em andamento não pode ser esquecida, senão a Sofia responderia duas vezes)
  const assinatura = [contaDoCtx.url, contaDoCtx.conta, contaDoCtx.token, tokenRobo ?? ''].join('\u0000');
  const guardado = estados.get(conta);
  if (guardado && guardado.assinatura === assinatura) return guardado.estado;
  const origem = portasDaOrigem(ctx);
  const chat = portaDoChatwoot(ctx);
  const novo: EstadoDaConta = {
    portas: portasReais(ctx, ehAmbiente ? {} : { tokenRobo }),
    mem: guardado?.estado.mem ?? novaMemoriaDaIa(),
    ponte: portasDaPonte(ctx),
    pausa: portaDaPausaDoChatwoot(ctx),
    ctx,
    resolver: portasDoResolver(ctx),
    origem,
    formulario: portasDoFormulario(ctx, origem, (c, et) => chat.adicionarEtiquetas(c, et)),
    chat,
    nota: portasDaNota(ctx, origem),
    trava: guardado?.estado.trava ?? new Set(),
  };
  estados.set(conta, { assinatura, estado: novo });
  return novo;
}

/**
 * Ao subir o servidor: rearma a vigia «Sofia parou» a partir do Registro (`sofia_evento`, últimas 24 h) — a lista de pendentes é em memória e um deploy a apaga.
 * A conta de cada unidade vem da configuração dela (`null` = a do ambiente); unidade ou conta que o servidor não conhece fica de fora. Nunca lança.
 */
let retomadaFeita = false;
/** só para os testes: deixa a retomada rodar de novo */
export const esquecerRetomadaDaVigia = (): void => {
  retomadaFeita = false;
};
export async function retomarVigiasDoRegistro(
  e: NodeJS.ProcessEnv = process.env,
  d: {
    eventos?: (desde: Date) => Promise<EventoDoRegistro[]>;
    estadoDaChave?: (slug: string) => Estado;
    contaDaUnidade?: typeof contaDaUnidade;
    estadoDoReceptor?: typeof estadoDoReceptor;
  } = {},
): Promise<number> {
  // uma vez por processo (o supervisor chama `iniciar` toda vez que o processo assume o trabalho)
  if (retomadaFeita) return 0;
  retomadaFeita = true;
  const TETO = 20_000;
  return retomarDoRegistro({
    // do mais novo para o mais velho: se o teto cortar, perde-se o que é mais antigo (e já venceu), nunca a falha de agora
    eventos:
      d.eventos ??
      (async (desde) => {
        const r = await prisma.sofiaEvento.findMany({ where: { criadoEm: { gte: desde }, tipo: { notIn: ['ofereceu', 'retomada', 'retomada-seco', 'retomada-pausada', 'espera-perdida', 'modelo-janela', 'modelo-janela-seco', 'modelo-janela-ok', 'modelo-janela-falhou'] } }, orderBy: { criadoEm: 'desc' }, take: TETO, select: { unitSlug: true, conversa: true, tipo: true, nome: true, criadoEm: true } });
        if (r.length >= TETO) logger.warn({ teto: TETO }, `${ID_IA}: a retomada da vigia «Sofia parou» bateu o teto de eventos do Registro — os mais antigos ficaram de fora`);
        return r;
      }),
    agora: () => Date.now(),
    env: e,
    armar: ({ slug, conversa, desfecho, em }, esperaMs) => {
      if ((d.estadoDaChave ?? ((x) => estadoDoAlerta(x, e)))(slug) === 'desligado') return;
      const daUnidade = (d.contaDaUnidade ?? contaDaUnidade)(slug);
      if (daUnidade === undefined) return; // unidade desconhecida ou com conta inválida: nunca cai na conta de outra clínica
      const conta = daUnidade ?? contaChatwootDoAmbiente(e)?.conta;
      const estado = conta ? (d.estadoDoReceptor ?? estadoDoReceptor)(conta, e) : null;
      estado?.portas.vigiarSofiaParou?.({ conversa, caixa: 0, slug, audios: [] }, desfecho as Desfecho, { esperaMs, falhouEm: em });
    },
  });
}

/**
 * De que conta é este evento? Do `account.id` do payload, conferido com a caixa; sem `account` no payload, pela caixa; sem nenhum dos dois, a
 * conta do ambiente (como sempre foi). Conta que o servidor não conhece, caixa de OUTRA conta que a do payload, ou clínica sem conta válida:
 * IGNORA (o chamador avisa no log) — nunca cai na conta 1.
 */
export function contaDoEvento(corpo: any, e: NodeJS.ProcessEnv = process.env): { conta: number } | { ignorar: string } {
  const amb = contaChatwootDoAmbiente(e);
  if (!amb) return { ignorar: 'o Chatwoot não está configurado neste servidor' };
  const idDoPayload = Number(corpo?.account?.id);
  const noPayload = Number.isInteger(idDoPayload) && idDoPayload > 0 ? idDoPayload : null;
  const caixa = Number(corpo?.conversation?.inbox_id ?? corpo?.inbox?.id ?? corpo?.inbox_id);
  let daCaixa: number | null = null;
  if (Number.isInteger(caixa) && caixa > 0 && unidadeDaCaixa(caixa)) {
    const c = contaDaCaixa(caixa);
    if (c === undefined) return { ignorar: `a caixa ${caixa} é de uma unidade sem conta válida` };
    daCaixa = c ?? amb.conta;
  }
  if (noPayload !== null) {
    if (!contasDoChatwoot(e).includes(noPayload)) return { ignorar: `conta ${noPayload} desconhecida` };
    if (daCaixa !== null && daCaixa !== noPayload) return { ignorar: `a caixa ${caixa} é da conta ${daCaixa}, mas o evento veio da conta ${noPayload}` };
    return { conta: noPayload };
  }
  return { conta: daCaixa ?? amb.conta };
}

const ignoradosAvisados = new Map<string, number>();
/** Um aviso por motivo a cada 10 min (conta errada pode mandar milhares de eventos). */
function avisarIgnorado(motivo: string, corpo: any): void {
  const agora = Date.now();
  if ((ignoradosAvisados.get(motivo) ?? 0) > agora - 600_000) return;
  if (ignoradosAvisados.size > 200) ignoradosAvisados.clear();
  ignoradosAvisados.set(motivo, agora);
  logger.warn({ motivo, evento: String(corpo?.event ?? '') }, `${ID_IA}: evento do Chatwoot IGNORADO — ${motivo}`);
}

/** O que cada parte do `aoAcharReferral` fez (o retroativo conta isso por conversa; o webhook ignora). */
export interface DetalheDoAoAchar {
  /** `sim` = ficou etiquetada; `nao-ad` = publicação/etiqueta desligada (nada a fazer); `falhou`; `sem-estado` = conta sem estado da IA */
  etiqueta: 'sim' | 'nao-ad' | 'falhou' | 'sem-estado';
  /** `notaDoAnuncio`: com-imagem | so-texto | desligado | nada | falhou; `ja-existia` = a linha já estava guardada (nota só na 1ª vez) */
  nota: string;
  /** `preencherOrigem`: gravado | seco | desligado | nada (nada a preencher, ou erro — o motivo fica no log) */
  origem: string;
}

/**
 * O que se faz quando o referral de anúncio de uma mensagem foi achado (webhook e retroativo usam ESTE caminho): etiqueta `anuncio`, nota
 * «Veio do anúncio» (só na 1ª vez) e Origem/Campanha/Conjunto no contato. `r` null = conta sem estado: não faz nada.
 */
export function aoAcharReferral(r: EstadoDaConta | null): (m: { conversa: number; caixa: number; contato: number | null }, ref: ReferralDoKapso, novo: boolean) => Promise<DetalheDoAoAchar> {
  return async (m, ref, novo) => {
    if (!r) return { etiqueta: 'sem-estado', nota: 'sem-estado', origem: 'sem-estado' };
    // etiqueta «anuncio» na conversa (informação: vale com a origem desligada) — chatwoot-origem.ts
    const etiquetou = await etiquetarAnuncio(m.conversa, ref, (c, e) => r.chat.adicionarEtiquetas(c, e));
    const slug = caixasDaAutomacao('chatwoot-origem')[m.caixa]; // só nas caixas em que a origem roda (sem lista: todas; com lista: se `chatwoot-origem` está nela)
    // juntas (nenhuma das duas lança): a origem é dado e não espera o download/envio da imagem da nota
    const [nota, origem] = await Promise.all([
      // o «cartão» do anúncio (título, texto, imagem, link) numa nota interna, só na 1ª vez — chatwoot-anuncio.ts
      novo ? notaDoAnuncio({ conversa: m.conversa, slug, ref }, r.nota) : Promise.resolve('ja-existia'),
      slug && m.contato ? preencherOrigem({ slug, contato: m.contato, conversa: m.conversa, ref }, r.origem) : Promise.resolve('sem-contato-ou-unidade'),
    ]);
    // o referral trocou o PALPITE do formulário por «Meta Ads»: só agora, sabendo que a origem mudou, a etiqueta `formulario` cai (e só com o formulário ligado ou em seco)
    if (origem === 'trocou-palpite' && slug && r.chat.removerEtiquetas && r.formulario.estado(slug) !== 'desligado') await r.chat.removerEtiquetas(m.conversa, ['formulario']).catch(() => undefined);
    return { etiqueta: etiquetou ? 'sim' : ref.tipo === 'ad' && process.env.CHATWOOT_ETIQUETA_ANUNCIO !== '0' ? 'falhou' : 'nao-ad', nota, origem };
  };
}

/** Espera `p` por no máximo `ms` (o relógio é desarmado quando `p` termina). Nunca rejeita. */
function esperarNoMaximo(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((ok) => {
    const t = setTimeout(ok, ms);
    t.unref();
    void p.then(
      () => (clearTimeout(t), ok()),
      () => (clearTimeout(t), ok()),
    );
  });
}

export function eventoChatwootHandler(req: Request, res: Response): void {
  // A chave é DA CONTA a que o evento diz pertencer (derivada do token dela): a chave de Parauapebas não forja evento de outra clínica e vice-versa.
  // Evento que não é de conta nenhuma que o servidor conheça só passa com a chave do ambiente (e é ignorado com aviso logo abaixo).
  const alvo = contaDoEvento(req.body);
  const token = 'conta' in alvo ? tokenParaChaveDaConta(alvo.conta) : process.env.CHATWOOT_API_TOKEN?.trim();
  if (!chaveDoEventoConfere(token, req.query.k)) {
    res.status(401).json({ error: 'chave inválida' });
    return;
  }
  res.json({ ok: true });
  if ('ignorar' in alvo) {
    avisarIgnorado(alvo.ignorar, req.body);
    return;
  }
  // conversa de SEMENTE da clínica de demonstração (pacientes inventados, sem telefone): nenhum evento dela aciona nada (Sofia, pausa, etiquetas, avisos, anúncio…). `modo-demonstracao.ts`
  if (ehDeSemente(req.body)) return;
  const conta = alvo.conta;
  // pessoa respondeu (pelo Chatwoot ou pelo celular) → pausa a IA nesta conversa; conversa resolvida → reativa (chatwoot-pausa.ts)
  const pausa = eventoDePausa(req.body);
  if (pausa) {
    const e = estadoDoReceptor(conta);
    if (e) {
      void (async () => {
        // a Sofia/régua saem, numa conta própria (Imperatriz 61, Trauma 22), pelo usuário CONECTOR daquela conta, que não é o 2: mensagem dele NÃO é gente respondendo
        // (senão a Sofia se pausa sozinha na 1ª resposta). O conector sai do cache de 1 h; só consulta quando o autor é «pessoa».
        if (pausa.autor.tipo === 'pessoa' && (await robosDaConta(e.ctx)).has(pausa.autor.id)) return;
        // o eco da mensagem de boas-vindas/ausência que o APLICATIVO do celular manda sozinho não é a equipe respondendo: não pausa, não abre, não muda ninguém (chatwoot-eco-automatico.ts)
        if (pausa.eco && ecoAutomaticoLigado() && (await ecoEhAutomatico({ ...pausa.eco, conversa: pausa.conversa }, async (c) => {
          const r = (await chamar(e.ctx, 'GET', `conversations/${c}/messages`)) as { payload?: unknown[] } | null;
          if (!Array.isArray(r?.payload)) throw new Error('mensagens ilegíveis');
          return r.payload;
        }))) {
          if (pausa.eco.mensagem) marcarEcoAutomatico(pausa.conversa, pausa.eco.mensagem);
          logger.info({ conversa: pausa.conversa, caixa: pausa.eco.caixa }, 'chatwoot-pausa: eco automático do celular (boas-vindas/ausência) — não pausa');
          if (!opcoesDaPausaDoAviso(req.body).semNota && devoEscreverANota(pausa.conversa)) await e.pausa.nota(pausa.conversa, NOTA_ECO_AUTOMATICO).catch(() => undefined);
          return;
        }
        const falhou = (o: string) => (err: unknown) => logger.warn({ err: String(err), conversa: pausa.conversa }, `chatwoot-pausa: não consegui ${o}`);
        await pausar(pausa.conversa, pausa.autor, e.pausa, { ...opcoesDaPausaDoAviso(req.body), ficaAteDevolver: regraDaEquipe(pausa.slug) === 'fica' }).catch(falhou('pausar'));
        // cada passo é independente: pausar falhar (atribuição, nota) não deixa a conversa em «Pendentes» nem com «Sofia atendendo»
        // robô ligado: quem respondeu (inclusive pelo celular) está atendendo — a conversa sai de «Pendentes»
        await e.portas.abrirParaEquipe?.(pausa.conversa).catch(falhou('abrir a conversa'));
        await e.portas.encerrarAtendimento?.(pausa.conversa).catch(falhou('tirar a etiqueta sofia-atendendo'));
      })();
    }
    return;
  }
  // Um mesmo `conversation_updated` pode pedir até quatro coisas, e TODAS regravam a lista de etiquetas da conversa (o Chatwoot a substitui
  // inteira): rodam UMA DEPOIS DA OUTRA, não em paralelo — em paralelo cada uma leria a lista velha e a última a gravar desfaria as outras.
  // O resolver vai primeiro porque grava a lista que veio no AVISO (+ falta-etapa); as seguintes releem a lista e não a desfazem.
  const resol = eventoDeResolucao(req.body); // resolvida sem os campos obrigatórios → etiqueta falta-etapa; completou depois → tira
  // resolvida AGORA e pausada → reativa a IA — salvo na regra «a equipe entrou: a Sofia fica desligada» (equipe-entrou.ts): resolver não devolve, só o botão ou o anúncio novo
  const reativaBruta = eventoDeReativacao(req.body);
  const reativa = reativaBruta && resolverFicaComAEquipe(req.body) ? null : reativaBruta;
  if (reativaBruta && !reativa) logger.info({ conversa: reativaBruta.conversa }, 'chatwoot-pausa: conversa resolvida e pausada — a pausa fica (regra «a equipe entrou: a Sofia fica desligada»)');
  // resolvida+pausada que NÃO reativou (a pausa é de agora, ou o aviso veio sem changed_attributes): fica no log para provar o formato real do aviso
  if (!reativa && req.body?.status === 'resolved' && Array.isArray(req.body?.labels) && req.body.labels.includes(ETIQUETA_PAUSA)) {
    logger.info({ conversa: req.body?.id, evento: req.body?.event, changed_attributes: req.body?.changed_attributes ?? null }, 'chatwoot-pausa: aviso de conversa resolvida e pausada que não é a resolução — a pausa fica');
  }
  const atend = eventoDeAtendimento(req.body, undefined, { recolherSempre: estadoDoReceptor(conta)?.portas.atendimentoAtivo === false }); // etiqueta `sofia-atendendo` numa conversa em que a Sofia já saiu → tira
  const etq = eventoDeEtiqueta(req.body); // botão "Perdido: <motivo>" → etiqueta → etapa + motivo no cartão
  if (resol?.acao || reativa || atend || etq) {
    const e = estadoDoReceptor(conta);
    if (e) {
      void (async () => {
        const passo = async (de: string, conversa: number, fn: () => Promise<unknown>) => {
          try {
            await fn();
          } catch (err) {
            logger.warn({ err: String(err), conversa }, `${de}: falhou`);
          }
        };
        if (resol?.acao) await passo('chatwoot-resolver', resol.conversa, () => aplicarResolucao(resol, e.resolver));
        if (reativa) await passo('chatwoot-pausa (reativar)', reativa.conversa, () => reativar(reativa.conversa, null, e.pausa, opcoesDaPausaDoAviso(req.body)));
        if (atend && e.portas.conferirAtendimento) await passo(`${ID_IA} (etiqueta sofia-atendendo)`, atend.conversa, () => e.portas.conferirAtendimento!(atend.conversa));
        if (etq) await passo('chatwoot-etiquetas', etq.conversa, () => aplicarEtiqueta(etq, e.ponte, e.trava, estadoDaTravaDeEtapa(etq.slug, etq.caixa)));
      })();
    }
  }
  // GUARDA DA ETAPA (chave `chatwoot-trava-etapa`, nasce desligada): a equipe mudou a etapa por um caminho sem a trava da tela e faltam os dados dela → volta a etapa e deixa a nota (em «só no papel» só o log). Nunca lança.
  void naGuardaDeEtapa(req.body, conta, { contexto: contextoDaContaDoEvento });
  // a equipe marcou «Agendado» (menu ou quadro) com a Qualificação vazia → «Quente» (chatwoot-qualificacao-do-agendado.ts). Nunca lança.
  void naQualificacaoDoAgendado(req.body, conta, { contexto: contextoDaContaDoEvento });
  if (etq) return;
  // o código do anúncio: o referral que o Chatwoot já traz na mensagem, ou (sem ele) o que o Kapso diz — guarda e aplica (kapso-referral.ts)
  const consultar = mensagemParaConsultar(req.body, caixasCloudDaAutomacao('chatwoot-origem'));
  let anuncioPronto: Promise<unknown> = Promise.resolve();
  if (consultar) {
    const r = estadoDoReceptor(conta);
    const aoAchar = aoAcharReferral(r);
    anuncioPronto = aplicarReferralDoKapso(consultar, {
      // regra «a equipe entrou: a Sofia fica desligada»: anúncio NOVO numa conversa pausada devolve à Sofia (só no webhook ao vivo, na 1ª vez desta mensagem)
      aoAchar: comVoltaPorAnuncio(aoAchar, async (m2, ref) => {
        if (!r) return;
        await reativarPorAnuncioNovo({ conversa: m2.conversa, slug: caixasDaAutomacao('chatwoot-ia')[m2.caixa], tipoDoReferral: ref.tipo }, r.pausa, opcoesDaPausaDoAviso(req.body)).catch((err) =>
          logger.warn({ err: String(err), conversa: m2.conversa }, 'chatwoot-pausa: não consegui devolver à Sofia pelo anúncio novo (a pausa fica)'),
        );
      }),
    }).catch(() => undefined);
  }
  // ROBÔ «CONVITE AO WHATSAPP» (chave `convite-whatsapp`, chatwoot-convite-whatsapp.ts): lead que escreve numa caixa de Instagram/Facebook recebe UM convite
  // com o link do WhatsApp da clínica (não é a Sofia; essas caixas nem estão no mapa de caixas) e, no WhatsApp, o texto pronto do convite marca a origem.
  // Evento que não é nosso volta na hora; chave desligada não lê nem escreve nada. Nunca lança.
  void noConviteDoCrm(req.body, conta);
  // AVISOS DO CRM PELO CONTEÚDO (chaves chatwoot-aviso-*, crm-avisos-conteudo/): desmarcar, comprovante, exame e «Perdido voltou a escrever» → grupo de WhatsApp + nota. Nunca lança.
  void noAvisoDeConteudo(req.body, conta);
  // o texto pronto do formulário do site (sem referral): Origem «Formulário» + etiqueta, só em campo vazio (chatwoot-origem.ts). Também escreve etiquetas da conversa,
  // então o «Sofia atendendo» espera por ela junto com o anúncio.
  // DEPOIS do anúncio (em fila, nunca junto): o anúncio grava «Meta Ads» e a etiqueta `anuncio` — o formulário relê o contato e não troca; e as duas regravam a lista de etiquetas
  // mensagem COM referral (o Chatwoot trouxe o anúncio) não é palpite de texto: o anúncio decide
  const fala = consultar?.referral ? null : falaParaFormulario(req.body, CAIXAS_REGUA);
  const formularioR = fala ? estadoDoReceptor(conta) : null;
  if (fala && formularioR) {
    const antes = anuncioPronto;
    anuncioPronto = antes.then(() => preencherFormulario(fala, formularioR.formulario)).catch(() => undefined);
  }
  // a 1ª fala do paciente numa conversa aberta pelo lembrete de consulta: tira a etiqueta `lembrete-consulta` (a conversa passa a contar como qualquer outra). Independe da Sofia. Nunca lança.
  const primeiraFala = eventoDePrimeiraFala(req.body);
  if (primeiraFala) {
    const cx = contextoDaContaDoEvento(conta);
    if (cx) void mudarEtiquetas(cx, primeiraFala.conversa, [], [ETIQUETA_LEMBRETE]).catch((err) => logger.warn({ err: String(err), conversa: primeiraFala.conversa }, 'chatwoot-conversa-do-lembrete: não consegui tirar a etiqueta lembrete-consulta na 1ª fala do paciente'));
  }
  const m = mensagemDoPaciente(req.body);
  if (!m) return;
  const e = estadoDoReceptor(conta);
  if (!e) return;
  // o «Sofia atendendo» espera o anúncio gravar a etiqueta `anuncio` (no máximo 8 s): as duas regravam a lista de etiquetas da conversa
  void aoChegar(m, e.portas, e.mem, esperarNoMaximo(anuncioPronto, ESPERA_DO_ANUNCIO_MS)).catch((err) => logger.warn({ err: String(err), conversa: m.conversa }, `${ID_IA}: evento falhou`));
}
