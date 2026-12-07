/**
 * ÁUDIO PROTEGIDO: as regras puras da unidade que não é clínica (hoje, o escritório de advocacia).
 *
 * A nota de voz nasceu para as clínicas: uma voz só para a rede e um filtro que barra link e chave Pix, mas deixa passar valor, prazo
 * e orientação. Num escritório isso não serve. Aqui a regra é ao contrário: só vira áudio o que está LIBERADO; o resto fica em texto.
 * A lista de unidades mora no código, e não em variável, para a proteção não sumir com um `.env` vazio.
 */
import { SLUG_MAGALHAES } from './magalhaes.js';

export const UNIDADES_COM_AUDIO_PROTEGIDO: readonly string[] = [SLUG_MAGALHAES];

export function audioProtegido(slug: string | null | undefined): boolean {
  return !!slug && UNIDADES_COM_AUDIO_PROTEGIDO.includes(slug);
}

/**
 * A voz PRÓPRIA da unidade, em `AUDIO_VOZ_POR_UNIDADE` (`slug=voiceId/outra=voiceId`; `/` e quebra de linha separam, porque `;` quebra
 * o `.env` do deploy). `null` = sem voz própria, e então não há áudio. A voz da rede (`ELEVENLABS_VOICE_ID`) nunca vale como própria.
 */
export function vozPropriaDaUnidade(slug: string, env: NodeJS.ProcessEnv = process.env): string | null {
  for (const entrada of (env.AUDIO_VOZ_POR_UNIDADE ?? '').split(/[;\n/]/)) {
    const i = entrada.indexOf('=');
    if (i < 0 || entrada.slice(0, i).trim() !== slug) continue;
    const voz = entrada.slice(i + 1).trim();
    if (!/^[A-Za-z0-9]+$/.test(voz) || voz === (env.ELEVENLABS_VOICE_ID ?? '').trim()) return null;
    return voz;
  }
  return null;
}

/** Áudio curto: quem ouve não relê. */
export const MAX_CHARS_PROTEGIDO = 400;
/** O WhatsApp só mostra o play até 512 KB (documentação da Meta); fica uma folga. */
export const MAX_BYTES_NOTA_DE_VOZ = 500_000;

/** Frases afirmativas liberadas, inteiras. Só acolhimento: nenhuma afirma nada sobre o caso, prazo, valor ou direito. */
const FRASES_LIBERADAS: readonly RegExp[] = [
  /^(oi|olá)( tudo bem)?$/,
  /^((oi|olá) )?(bom dia|boa tarde|boa noite)( tudo bem)?$/,
  /^(entendi|compreendo|certo entendi)$/,
  /^(eu )?(sinto|lamento) muito( por isso| por essa situação| pelo que aconteceu)?$/,
  /^(muito )?obrigad[oa]( por (me )?(contar|explicar|compartilhar)( isso)?| pelo (seu )?(áudio|contato)| pela (sua )?mensagem)?$/,
  /^imagino que (isso |essa situação )?(não seja fácil|seja difícil)$/,
  /^(pode )?(ficar|fique) à vontade( para (me )?(contar|explicar))?$/,
  /^(estou|estamos) aqui para (te )?ouvir( você)?$/,
];

/**
 * Perguntas liberadas, também INTEIRAS. Uma lista de palavras permitidas não basta: combinadas, palavras comuns viram promessa
 * ("você pode receber algo pelo que aconteceu?") ou prazo ("pode mandar até hoje?"). Pergunta que pede dado pessoal fica em texto.
 */
const PERGUNTAS_LIBERADAS: readonly RegExp[] = [
  /^((oi|olá) )?((bom dia|boa tarde|boa noite) )?tudo bem$/,
  /^(e )?como (eu )?(posso|podemos) (te )?ajudar( você)?( hoje)?$/,
  /^(você )?(pode|poderia) me (contar|explicar)( um pouco)?( mais| melhor)?( sobre (isso|o que aconteceu|a situação)| o que aconteceu)?$/,
  /^(você )?prefere (continuar|conversar) por (texto ou( por)? áudio|áudio ou( por)? texto|mensagem ou( por)? áudio)$/,
  /^(você )?(quer|gostaria de) (continuar por (texto|áudio|mensagem)|me contar mais)$/,
];

/** O texto que vai para a voz: sem emoji (ninguém ouve emoji), mesma resposta no resto. */
export function textoParaFala(texto: string): string {
  return texto
    .normalize('NFC')
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function frases(texto: string): Array<{ palavras: string; pergunta: boolean }> {
  return (texto.match(/[^.!?…\n]+[.!?…]*/g) ?? [])
    .map((f) => ({
      pergunta: /\?[.!?…]*$/.test(f.trim()),
      palavras: f
        .toLowerCase()
        .replace(/[.,!?…]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    }))
    .filter((f) => f.palavras);
}

/**
 * Esta resposta pode virar áudio numa unidade protegida? Só se TODA frase estiver liberada: frase afirmativa idêntica a um dos moldes,
 * ou pergunta idêntica a um deles. Na dúvida, texto. O motivo não repete nada da resposta (vai para o registro).
 */
export function podeVirarAudioProtegido(texto: string): { ok: boolean; motivo?: string } {
  const t = textoParaFala(texto);
  if (!t) return { ok: false, motivo: 'texto vazio' };
  if (t.length > MAX_CHARS_PROTEGIDO) return { ok: false, motivo: `texto longo (>${MAX_CHARS_PROTEGIDO} caracteres)` };
  const lista = frases(t);
  if (!lista.length) return { ok: false, motivo: 'sem frase para falar' };
  for (const f of lista) {
    const moldes = f.pergunta ? PERGUNTAS_LIBERADAS : FRASES_LIBERADAS;
    if (!moldes.some((r) => r.test(f.palavras))) return { ok: false, motivo: `${f.pergunta ? 'pergunta' : 'frase'} fora da lista liberada` };
  }
  return { ok: true };
}

/** O arquivo é mesmo uma nota de voz (Ogg/Opus, mono, até o limite do play)? Devolve o motivo da recusa, ou null. */
export function defeitoDaNotaDeVoz(audio: Buffer): string | null {
  if (audio.length > MAX_BYTES_NOTA_DE_VOZ) return 'áudio grande demais para tocar como mensagem de voz';
  if (audio.subarray(0, 4).toString('latin1') !== 'OggS') return 'áudio não está em Ogg';
  const i = audio.subarray(0, 512).indexOf('OpusHead');
  if (i < 0) return 'áudio não está em Opus';
  if (audio[i + 9] !== 1) return 'áudio não é mono';
  return null;
}
