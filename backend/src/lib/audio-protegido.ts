/**
 * NOTA DE VOZ PROTEGIDA: o caminho do áudio nas unidades de `audio-protegido-regras.ts`. As outras seguem por `resposta-em-voz.ts`.
 *
 * Chave `audio-protegido` (por unidade), que só tem efeito nas unidades protegidas:
 *  - `desligado` (padrão) → tudo em texto, mesmo com a caixinha antiga do console marcada;
 *  - `seco` → registra se a resposta viraria áudio e manda texto. Não gera voz, não lê telefone e não chama serviço pago;
 *  - `ligado` → exige também a caixinha "Responder em áudio" da unidade, voz própria e telefone em `AUDIO_NUMEROS_DE_TESTE`
 *    (`slug=telefone,telefone`). Sem entrada = ninguém, e `*` também é ninguém: abrir para todos é outra decisão, depois do teste.
 *
 * DUAS ETAPAS, e a ordem importa. `prepararVozProtegida` faz o demorado (voz e upload) ANTES de o webhook ver se chegou mensagem nova
 * e conferir a pausa. `enviarVozPreparada` manda e espera a confirmação.
 *
 * TUDO DENTRO DO TURNO, de propósito: nada roda depois que ele fecha. Assim a fila do lead segura a próxima mensagem e o desligamento
 * espera. Se o processo for morto no meio, o trace fica RUNNING; a tentativa, gravada antes do envio (`audio-tentativa.ts`), impede
 * a recuperação do start de tomar o áudio por resposta da equipe e fechar o pedido sem tarefa. Só conta como entregue com
 * `delivery_status` >= 2. Sem isso, o webhook confere a pausa de novo e manda o texto pelo caminho normal (pode chegar em dobro).
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { audioProtegido, defeitoDaNotaDeVoz, podeVirarAudioProtegido, textoParaFala, vozPropriaDaUnidade } from './audio-protegido-regras.js';
import { listaDeTesteDoAmbiente } from './disparo/porto.js';
import { telefoneDoCartao, telefoneNaLista } from './ia-so-numeros-de-teste.js';
import { avisarJoao } from './alerta-whatsapp.js';
import { estaDesligando } from './agent-coalescer.js';
import { DEPS_ANTES_DE_ENVIAR_PADRAO, type DepsAntesDeEnviar } from './pausa-equipe.js';
import { createKommoClient, MIME_VOZ } from '../services/kommo.service.js';
import { sintetizarFala } from '../services/tts.service.js';
import { chatSemSessao, enviarNotaDeVoz, obterTokenDeChat, SessaoWebMorta, verificarEntregaDaNota } from '../services/kommo-chat.service.js';
import { PASSO_SESSAO_MORTA } from './sessao-web-freio.js';
import { vigiaDaSessaoLigado } from './vigia-canais-banco.js';
import { registrarTentativaDeAudio } from './audio-tentativa.js';
import type { TentativaDeVoz } from './resposta-em-voz.js';

export const ID_AUDIO_PROTEGIDO = 'audio-protegido';

/** Esperas antes de cada releitura, e o teto de cada releitura. No pior caso, 18 s: o cliente está esperando. */
const ESPERAS_MS: readonly number[] = [2_000, 3_000, 4_000];
export const TETO_DA_LEITURA_MS = 3_000;
const ENTREGUE = 2;

export function estadoDoAudioProtegido(slug: string, raw: string | undefined = process.env.AUDIO_PROTEGIDO_SLUGS): Estado {
  return audioProtegido(slug) ? estadoDaAutomacao(slug, ID_AUDIO_PROTEGIDO, raw) : 'desligado';
}

/** Conjunto vazio = ninguém (e `*` vira vazio). Lista PRÓPRIA: abrir o disparo ou a IA não abre o áudio. */
export function listaDeTesteDoAudio(slug: string, env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  return listaDeTesteDoAmbiente(slug, { DISPARO_LISTA_DE_TESTE: env.AUDIO_NUMEROS_DE_TESTE } as NodeJS.ProcessEnv) ?? new Set();
}

export interface VozPreparada {
  arquivo: { uuid: string; versionUuid: string; nome: string };
  chars: number;
  bytes: number;
}

export interface DepsAudioProtegido {
  estado: (slug: string) => Estado;
  lista: (slug: string) => ReadonlySet<string>;
  voz: (slug: string) => string | null;
  telefone: (args: { unit: Unit; leadId: number; contactId: string | null }) => Promise<string | null>;
  sintetizar: typeof sintetizarFala;
  subir: (unit: Unit, audio: Buffer, nome: string) => Promise<{ uuid: string; versionUuid: string | null }>;
  /** Grava a tentativa antes do envio; lança se não gravou. */
  registrar: typeof registrarTentativaDeAudio;
  enviar: typeof enviarNotaDeVoz;
  verificar: typeof verificarEntregaDaNota;
  /** A conta está com a sessão web morta e sem token de chat válido? Aí nem gera voz. */
  semSessao: typeof chatSemSessao;
  /** Garante o token de chat ANTES de gerar a voz e subir no Drive (a recusa aparece antes do gasto). */
  garantirToken: (unit: Unit) => Promise<unknown>;
  avisar: typeof avisarJoao;
  esperar: (ms: number) => Promise<void>;
  /** O serviço está saindo? Aí não começa áudio nem espera confirmação: vai o texto. */
  desligando: () => boolean;
}

export const DEPS_AUDIO_PROTEGIDO: DepsAudioProtegido = {
  estado: (slug) => estadoDoAudioProtegido(slug),
  lista: (slug) => listaDeTesteDoAudio(slug),
  voz: (slug) => vozPropriaDaUnidade(slug),
  telefone: telefoneDoCartao,
  sintetizar: sintetizarFala,
  subir: (unit, audio, nome) => createKommoClient(unit).uploadToDriveDetalhado(audio, nome, MIME_VOZ),
  registrar: registrarTentativaDeAudio,
  enviar: enviarNotaDeVoz,
  verificar: (unit, chatId, messageId) => verificarEntregaDaNota(unit, chatId, messageId, { buscarConta: true }),
  semSessao: chatSemSessao,
  garantirToken: (unit) => obterTokenDeChat(unit),
  avisar: avisarJoao,
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  desligando: estaDesligando,
};

type Tentativa = Omit<TentativaDeVoz, 'recorder'> & { recorder: Pick<TentativaDeVoz['recorder'], 'step' | 'traceId'> };

async function falhou(a: Tentativa, err: unknown, deps: DepsAudioProtegido): Promise<null> {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof SessaoWebMorta) {
    // O disjuntor fechou no meio deste turno: não é erro novo, não pede aviso por lead (o vigia cuida da conta).
    await a.recorder.step({ kind: 'THINKING', title: PASSO_SESSAO_MORTA, payload: { canal: 'audio' } });
    return null;
  }
  const sessao = /sess[aã]o web|KOMMO_WEB_SESSION_ID/i.test(msg);
  logger.warn({ err: msg, unit: a.unit.slug, leadId: a.leadId }, 'voz protegida: falhou — respondendo em texto');
  await a.recorder.step({
    kind: 'ERROR',
    title: `🔊 Áudio falhou — respondendo em texto: ${sessao ? 'sessão web do Kommo recusada' : msg.slice(0, 120)}`,
    payload: { erro: msg },
  });
  // Trava de repetição POR UNIDADE: o alerta de outra unidade não pode esconder o desta. E sem o erro cru, que pode repetir dado do cliente.
  // sessão web caída: com a parte `sessao` do vigia ligada o João já recebe esse aviso (Telegram); não duplica
  if (!(sessao && vigiaDaSessaoLigado())) void deps.avisar(
    `🔊 O áudio da IA falhou em ${a.unit.slug} (lead ${a.leadId}) e vai seguir em texto, se a conversa não tiver sido pausada.` +
      (sessao ? '\n\n⚠️ A sessão web do Kommo não vale nesta conta: caiu, ou o usuário dela não tem acesso aqui.' : '\nO motivo está no histórico da execução.'),
    `${sessao ? 'voz-sessao' : 'voz-falha'}:${a.unit.slug}`,
  );
  return null;
}

/** Decide e, se for o caso, gera a voz e sobe o arquivo. Não manda nada ao cliente. `null` = texto. Nunca lança. */
export async function prepararVozProtegida(a: Tentativa, deps: DepsAudioProtegido = DEPS_AUDIO_PROTEGIDO): Promise<VozPreparada | null> {
  const { unit, leadId, reply, recorder } = a;
  if (!audioProtegido(unit.slug) || a.modoWidget || !a.audioUrl) return null;
  const estado = deps.estado(unit.slug);
  if (estado === 'desligado') return null;

  const ficaEmTexto = async (motivo: string): Promise<null> => {
    await recorder.step({ kind: 'THINKING', title: `🔊 Resposta fica em texto: ${motivo}`, payload: { motivo, estado, chars: reply.length } });
    return null;
  };

  try {
    const apto = podeVirarAudioProtegido(reply);
    if (!apto.ok) return await ficaEmTexto(apto.motivo ?? 'fora da lista liberada');
    if (estado === 'seco') {
      await recorder.step({
        kind: 'THINKING',
        title: '📝 Só no papel: esta resposta viraria áudio — nenhuma voz foi gerada',
        payload: { chars: textoParaFala(reply).length, temVozPropria: !!deps.voz(unit.slug) },
      });
      return null;
    }
    if (deps.desligando()) return await ficaEmTexto('o serviço está reiniciando');
    if (!unit.voiceReplyEnabled) return await ficaEmTexto('a resposta em áudio está desmarcada na unidade');
    if (!a.chatId || !a.authorId || !unit.kommoSubdomain) return await ficaEmTexto('faltam dados da conversa para mandar áudio');
    if (!deps.voz(unit.slug)) return await ficaEmTexto('a unidade não tem voz própria');
    const lista = deps.lista(unit.slug);
    const telefone = lista.size ? await deps.telefone({ unit, leadId, contactId: a.contactId }).catch(() => null) : null;
    if (!telefoneNaLista(lista, telefone)) return await ficaEmTexto('número fora da lista de teste do áudio');

    if (await deps.semSessao(unit)) {
      await recorder.step({ kind: 'THINKING', title: PASSO_SESSAO_MORTA, payload: { canal: 'audio' } });
      return null;
    }

    await deps.garantirToken(unit);
    const fala = await deps.sintetizar(unit, textoParaFala(reply));
    const defeito = defeitoDaNotaDeVoz(fala.audio);
    if (defeito) throw new Error(defeito);
    const nome = `resposta-${Date.now()}.ogg`;
    const arquivo = await deps.subir(unit, fala.audio, nome);
    if (!arquivo.versionUuid) throw new Error('Drive não devolveu version_uuid');
    return { arquivo: { uuid: arquivo.uuid, versionUuid: arquivo.versionUuid, nome }, chars: fala.chars, bytes: fala.audio.length };
  } catch (err) {
    return falhou(a, err, deps);
  }
}

/**
 * Manda a nota já preparada (chamar DEPOIS da trava de pausa) e espera a confirmação. Só devolve valor com a entrega CONFIRMADA.
 * `null` = não saiu ou não deu para confirmar: confira a pausa de novo (`depsDaTravaDepoisDoAudio`) e mande o texto. Nunca lança.
 */
export async function enviarVozPreparada(
  a: Tentativa,
  voz: VozPreparada,
  deps: DepsAudioProtegido = DEPS_AUDIO_PROTEGIDO,
): Promise<{ via: string; detail: unknown } | null> {
  // Desligar a chave (ou o serviço) enquanto a voz era gerada também vale para esta resposta.
  if (deps.estado(a.unit.slug) !== 'ligado' || deps.desligando()) return null;
  try {
    await deps.registrar(a.recorder, Date.now());
    const enviada = await deps.enviar(a.unit, {
      chatId: a.chatId!,
      recipientId: a.authorId!,
      talkId: a.talkId ? Number(a.talkId) : null,
      contactId: a.contactId ? Number(a.contactId) : null,
      accountId: a.accountId,
      arquivo: voz.arquivo,
    });
    const { messageId } = enviada;
    await a.recorder.step({
      kind: 'THINKING',
      title: '🔊 Áudio aceito pelo Kommo — aguardando a confirmação da entrega',
      payload: { messageId, deliveryStatus: enviada.deliveryStatus, chars: voz.chars, bytes: voz.bytes, uuid: voz.arquivo.uuid },
    });
    const entrega = await esperarEntrega(a, messageId, deps);
    if (!entrega.ok) throw new Error(entrega.motivo);
    await a.recorder.step({
      kind: 'KOMMO_ACTION',
      title: `🔊 Resposta enviada em áudio (${voz.chars} chars, ${Math.round(voz.bytes / 1024)} KB), entrega confirmada`,
      payload: { messageId, deliveryStatus: entrega.deliveryStatus },
    });
    return { via: 'voz_amojo', detail: { messageId, deliveryStatus: entrega.deliveryStatus, chars: voz.chars } };
  } catch (err) {
    return falhou(a, err, deps);
  }
}

async function esperarEntrega(
  a: Tentativa,
  messageId: string,
  deps: DepsAudioProtegido,
): Promise<{ ok: true; deliveryStatus: number } | { ok: false; motivo: string }> {
  for (const ms of ESPERAS_MS) {
    if (deps.desligando()) break;
    await deps.esperar(ms);
    let timer: NodeJS.Timeout | undefined;
    try {
      const v = await Promise.race([
        deps.verificar(a.unit, a.chatId!, messageId),
        new Promise<never>((_, recusar) => {
          timer = setTimeout(() => recusar(new Error('releitura demorou demais')), TETO_DA_LEITURA_MS);
        }),
      ]);
      if (v.encontrada && v.erro) return { ok: false, motivo: 'o Kommo marcou erro no áudio' };
      if (v.encontrada && v.deliveryStatus !== null && v.deliveryStatus >= ENTREGUE) return { ok: true, deliveryStatus: v.deliveryStatus };
    } catch (err) {
      logger.warn({ err: String(err), unit: a.unit.slug, leadId: a.leadId }, 'voz protegida: não reli a entrega');
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, motivo: 'entrega do áudio não confirmada' };
}

/**
 * As dependências da trava de pausa quando o áudio foi tentado e não teve confirmação. (A nossa nota já sai da leitura da conversa:
 * ver `audio-tentativa.ts`.) Muda duas coisas:
 *  - pausa marcada pela própria IA DEPOIS do envio não é a deste turno: vale e segura o texto;
 *  - a nota no cartão diz que o áudio pode ter chegado, em vez de "NÃO enviou".
 */
export function depsDaTravaDepoisDoAudio(
  envioEm: number,
  resposta: string,
  base: DepsAntesDeEnviar = DEPS_ANTES_DE_ENVIAR_PADRAO,
): DepsAntesDeEnviar {
  return {
    ...base,
    pausouSozinha: (unit, leadId, desde) => base.pausouSozinha(unit, leadId, desde) && !base.pausouSozinha(unit, leadId, envioEm),
    anotar: (unit, leadId) =>
      base.anotar(
        unit,
        leadId,
        `⏸ O áudio da IA não teve entrega confirmada (pode ter chegado). O texto não foi enviado porque a conversa foi pausada. O que ela ia dizer: "${resposta.trim().slice(0, 300)}"`,
      ),
  };
}

/** O `sendChatReply` diz "salesbot" também quando PULOU o texto por ser igual a um recente: aí nada saiu. */
export function textoFoiPulado(envio: { via: string; detail?: unknown }): boolean {
  return (envio.detail as { via?: unknown } | null | undefined)?.via === 'skipped_duplicate';
}
