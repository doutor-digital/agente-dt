/**
 * O que o conector do Chatwoot devolve ao claude.ai, sem credencial. Vale só para a SAÍDA: devolve uma cópia e não muda o original,
 * porque o resto do servidor usa os mesmos dados. Ids, nomes e sinalizadores (`hmac_mandatory: true`) continuam visíveis.
 */
import { MASCARA, mascararTexto } from '../lib/log-sem-segredo.js';

/** Fim do nome do campo, sem caixa nem separador: `hmac_token`, `webhook_verify_token`, `smtpPassword`, `line_channel_secret`… */
const CAMPO_SECRETO = /(token|secret|password|passwd|senha|segredo|apikey|privatekey|secretkey|accesskey|signingkey|encryptionkey|hmackey|credentials?|authorization|authconfig)$/;

const campoSecreto = (campo: string): boolean => CAMPO_SECRETO.test(campo.toLowerCase().replace(/[^a-z0-9]/g, ''));

/** Parâmetros e usuário dentro de um endereço. */
const limparTexto = (s: string): string => mascararTexto(s).replace(/(https?:\/\/)[^\s/?#@"']+:[^\s/?#@"']+@/gi, `$1${MASCARA}@`);

/**
 * Cópia sem credencial, em qualquer profundidade. Campo secreto que guarda objeto ou lista é escondido inteiro.
 * `textos: false` esconde só pelo nome do campo (o resumo do dois passos tem de mostrar a mensagem exatamente como ela vai sair).
 */
export function ocultarSegredos(v: unknown, textos = true): unknown {
  if (typeof v === 'string') return textos ? limparTexto(v) : v;
  if (Array.isArray(v)) return v.map((x) => ocultarSegredos(x, textos));
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v).map(([campo, x]) => {
      const vazio = x === null || x === undefined || x === '' || typeof x === 'boolean';
      return [campo, !vazio && campoSecreto(campo) ? MASCARA : ocultarSegredos(x, textos)];
    }),
  );
}

/** O pedido traz um valor que a leitura escondeu? Gravá-lo de volta trocaria a chave de verdade pela marca e derrubaria o canal. */
export const temValorOculto = (v: unknown): boolean => JSON.stringify(v ?? null).includes(MASCARA);
