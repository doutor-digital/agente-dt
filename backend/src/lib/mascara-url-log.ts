/**
 * A URL que vai para o log de debug do servidor, sem o que é segredo no endereço: o token do cofre de arquivos, o código do formulário «nova clínica»
 * (`/nova-clinica/<codigo>` e `/api/public/nova-clinica/<codigo>`) e as chaves em `?k=` / `?access_token=`.
 */
export function mascararUrlDoLog(url: string): string {
  return url
    .replace(/^(\/arquivos\/(?:enviar|baixar)\/)[^/?]+/, '$1[token]')
    .replace(/^(\/infinitepay\/webhook\/[^/?]+\/[^/?]+\/)[^/?]+/, '$1[assinatura]')
    .replace(/^(\/focus-nfe\/webhook\/[^/?]+\/)[^/?]+/, '$1[assinatura]')
    .replace(/(\/nova-clinica\/)[^/?#\s]+/, '$1[codigo]')
    // TODAS as ocorrências (`?k=a&k=b` ou `?k=a&x=1&k=b`): o Express junta repetidas, e mascarar só a primeira deixaria a outra no log
    .replace(/([?&]k=)[^&]+/gi, '$1[chave]')
    .replace(/([?&]access_token=)[^&]+/gi, '$1[chave]');
}
