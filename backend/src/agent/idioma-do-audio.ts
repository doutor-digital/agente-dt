/**
 * Áudio do paciente NUNCA muda o idioma da resposta.
 *
 * Taubaté, 04/12/2026 (conversa cmx894l010b59ld01tdry28ih, trace cmx8qt27n107bld0126c19b5o): o paciente mandou um ÁUDIO em português, a
 * transcrição (gpt-4o-mini-transcribe, já forçada em `language='pt'`) devolveu lixo latino («Pardon, me pasadina.») e a Sofia, com a regra de
 * idioma de 03/12 («MENSAGEM de verdade em OUTRO idioma → responda nele»), respondeu EM ESPANHOL e por VOZ. O paciente bloqueou a clínica.
 *
 * A regra mora em duas camadas:
 *   1. o prompt estável (`renderLanguage`, prompt-composer.ts) diz que só TEXTO digitado muda o idioma;
 *   2. aqui: o código, e não o modelo, decide quando o turno traz fala transcrita e põe o AVISO no bloco DINÂMICO do prompt (depois do prefixo
 *      cacheável, que não muda). Fora da mensagem do paciente de propósito: o grafo lê essa mensagem para saudação solta, busca na base,
 *      repetição e pergunta respondida, e o checkpoint a guardaria para sempre. A ponte é por `traceId`, em memória, como a de
 *      `lib/revisora-de-saida-contexto.ts`.
 */

/** O texto vai no bloco dinâmico do prompt do turno. Não manda falar de «transcrição» ao paciente: é instrução para o modelo. */
export const AVISO_IDIOMA_DO_AUDIO =
  '[Aviso do sistema sobre o idioma: a fala do paciente neste turno veio de ÁUDIO, e áudio NUNCA muda o idioma da resposta. A transcrição é forçada em português; ' +
  'se ela saiu em outra língua, em palavras soltas ou sem sentido, é erro da transcrição, não o idioma do paciente. Responda em português do Brasil ' +
  '(se ele DIGITOU em outro idioma em mensagens anteriores, siga o idioma da última mensagem digitada) e, se não deu para entender, peça em português, em uma frase, ' +
  'para ele repetir ou escrever. Nunca fale de transcrição.]';

/** As linhas próprias de `renderLanguage` (prompt-composer.ts); qualquer outro valor cai na linha pt-BR, lá e aqui. */
const OUTROS_IDIOMAS = new Set(['en-US', 'es-ES', 'fr-FR']);
const VALIDADE_MS = 10 * 60_000;
const marcados = new Map<string, number>();

/** O webhook transcreveu fala do paciente neste turno (áudio do webhook com texto, ou áudio que a rota oficial leu). Nunca lança. */
export function marcarFalaTranscritaDoTurno(traceId: string, agora: number = Date.now()): void {
  for (const [k, em] of marcados) if (agora - em > VALIDADE_MS) marcados.delete(k);
  marcados.set(traceId, agora);
}

/**
 * O aviso que o prompt DESTE turno leva, ou '' (sem fala transcrita, ou unidade que não é pt-BR: a persona en-US/es-ES/fr-FR tem a sua linha
 * de idioma e o aviso mandaria responder em português). NÃO consome: o nó do modelo roda de novo a cada volta das ferramentas.
 */
export function avisoDeIdiomaDoTurno(traceId: string | null | undefined, personaLanguage: string | null | undefined, agora: number = Date.now()): string {
  if (!traceId || OUTROS_IDIOMAS.has(personaLanguage ?? '')) return '';
  const em = marcados.get(traceId);
  return em !== undefined && agora - em <= VALIDADE_MS ? AVISO_IDIOMA_DO_AUDIO : '';
}
