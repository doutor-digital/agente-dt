/**
 * O endereço de um anúncio do Facebook/Instagram (o que o clique no anúncio traz na 1ª mensagem): https, e o domínio é fb.me ou facebook.com (com ou sem subdomínio), seguido de barra ou do fim.
 * UMA regra para as duas pontas, para a tela e o servidor nunca discordarem:
 *  - a tela (chatwoot-aparencia-notas.ts, `linkDoAnuncio`) a usa como COMEÇO do endereço de um link da nota «Veio do anúncio»;
 *  - o servidor (chatwoot-leitura-de-anexo.ts, `ehMiniaturaDeAnuncio`) a usa para reconhecer a última linha da mensagem do clique.
 * Fica como TEXTO da expressão (sem as barras e sem o `^`) porque a tela é um trecho de JavaScript que roda no navegador: lá ela é interpolada no código.
 * http puro e fb.com não valem (o anúncio real vem em https://fb.me/…): na dúvida, não é anúncio.
 */
export const ENDERECO_DE_ANUNCIO_FONTE = String.raw`https:\/\/([a-z0-9-]+\.)*(fb\.me|facebook\.com)(\/|$)`;

const COMECA_COM_ENDERECO_DE_ANUNCIO = new RegExp(`^${ENDERECO_DE_ANUNCIO_FONTE}`, 'i');

/** O texto COMEÇA com o endereço de um anúncio? (sem espaço antes) */
export const comecaComEnderecoDeAnuncio = (texto: string): boolean => COMECA_COM_ENDERECO_DE_ANUNCIO.test(texto);
