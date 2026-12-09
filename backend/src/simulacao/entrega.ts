/**
 * O que o paciente RECEBERIA da resposta da Sofia: a mesma sequência que o webhook de produção aplica à decisão do grafo antes de enviar
 * (`processAgent`, webhook.controller.ts) — sem enviar.
 *
 *   decisão do grafo → sem travessão → `[[botoes: …]]` vira botões → descartada se só tem emoji → bloqueada se for bastidor →
 *   botões saem se a chave `chat-botoes` da unidade está ligada → áudio só como espelho de um áudio do paciente, e só se o texto dá para ouvir.
 *
 * Funções puras e as MESMAS que a produção chama (importadas, não copiadas): se a regra mudar lá, muda aqui junto.
 * Áudio: só a marcação (`podeVirarAudio`); nenhuma voz é gerada.
 */
import type { Unit } from '@prisma/client';
import { semTravessao } from '../lib/sem-travessao.js';
import { extrairBotoes } from '../lib/botoes.js';
import { botoesLigadosPara } from '../lib/resposta-com-botoes.js';
import { audioProtegido, podeVirarAudioProtegido } from '../lib/audio-protegido-regras.js';
import { estadoDoAudioProtegido } from '../lib/audio-protegido.js';
import { temPalavra } from '../services/kommo.service.js';
import { podeVirarAudio } from '../services/kommo-chat.service.js';
import { explicarVazamento } from '../services/vazamento.js';
import { verificarSaida } from '../lib/verificar-saida.js';

export interface EntregaSimulada {
  /** O texto exatamente como o paciente o leria (já reescrito pelo grafo, sem a linha de botões). Vazio quando nada seria enviado. */
  texto: string;
  /** Se nada sairia, por quê. */
  naoSairia: null | { motivo: 'so-emoji-ou-pontuacao' | 'bastidor-na-resposta'; detalhe: string };
  /** Os rótulos dos botões que a Sofia pediu. */
  botoes: string[];
  /** A chave `chat-botoes` da unidade está ligada: com ela, os botões saem pelo chat (se a sessão web do Kommo estiver de pé; sem ela, o texto já traz as opções). */
  botoesSairiam: boolean;
  audio: {
    /** A unidade responde em áudio quando o paciente manda áudio. */
    unidadeFalaEmAudio: boolean;
    /** O texto desta resposta dá para ouvir (curto, sem link, sem chave Pix, sem bloco estruturado). */
    textoServeParaAudio: boolean;
    /** Se não serve, por quê. */
    motivo?: string;
    /** O paciente mandou áudio neste turno (o teste diz). */
    pacienteMandouAudio: boolean;
    /** Tudo junto: esta resposta iria em áudio. */
    iriaEmAudio: boolean;
  };
}

export function entregaDaResposta(decisao: string | null | undefined, unit: Pick<Unit, 'slug' | 'voiceReplyEnabled'>, opcoes: { pacienteMandouAudio?: boolean } = {}): EntregaSimulada {
  const replyBruto = semTravessao((decisao ?? '').toString().trim());
  const { texto, botoes } = extrairBotoes(replyBruto);

  let naoSairia: EntregaSimulada['naoSairia'] = null;
  if (texto.length > 0 && !temPalavra(texto)) {
    naoSairia = { motivo: 'so-emoji-ou-pontuacao', detalhe: 'a resposta só tem emoji ou pontuação: seria descartada' };
  } else {
    const vazamento = texto ? verificarSaida(texto).vazamento : null;
    if (vazamento) naoSairia = { motivo: 'bastidor-na-resposta', detalhe: explicarVazamento(vazamento) };
  }

  // Unidade de áudio protegido (audio-protegido.ts): a voz só sai com a chave `ligado` (em «seco» só marca no papel) e a unidade com a resposta em áudio
  // marcada. As demais seguem `voiceReplyEnabled`.
  const protegida = audioProtegido(unit.slug);
  const unidadeFalaEmAudio = protegida ? estadoDoAudioProtegido(unit.slug) === 'ligado' && !!unit.voiceReplyEnabled : !!unit.voiceReplyEnabled;
  const apto = audioProtegido(unit.slug) ? podeVirarAudioProtegido(texto) : podeVirarAudio(texto);
  const botoesSairiam = botoes.length > 0 && botoesLigadosPara(unit.slug);
  const pacienteMandouAudio = !!opcoes.pacienteMandouAudio;
  return {
    texto: naoSairia ? '' : texto,
    naoSairia,
    botoes,
    botoesSairiam,
    audio: {
      unidadeFalaEmAudio,
      textoServeParaAudio: apto.ok,
      ...(apto.ok ? {} : { motivo: apto.motivo }),
      pacienteMandouAudio,
      // webhook.controller.ts:2157: na unidade protegida, resposta COM botões nunca vira voz (haja ou não o chat de botões); nas demais, só se os botões não saírem
      iriaEmAudio: !naoSairia && unidadeFalaEmAudio && pacienteMandouAudio && apto.ok && (protegida ? botoes.length === 0 : !botoesSairiam),
    },
  };
}
