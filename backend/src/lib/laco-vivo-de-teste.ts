import { after, before } from 'node:test';

/**
 * Só para testes. O código de produção espera com `setTimeout(...).unref()` (um timer de espera não pode segurar o processo aberto).
 * Quando o TESTE aguarda uma promessa que só é resolvida por um timer assim, o laço de eventos não tem mais nada com ref e o executor do
 * Node 22 (o da imagem de produção) cancela o teste — e todos os que vêm depois no arquivo — com «Promise resolution is still pending but
 * the event loop has already resolved». O Node 24 tolera. Um intervalo COM ref, só enquanto o arquivo roda, mantém o laço vivo; sai no `after`,
 * então nada fica aberto no fim (e o `--test-force-exit` continua proibido). Não muda comportamento de produção.
 */
export function manterOLacoVivoNoArquivo(): void {
  let vivo: NodeJS.Timeout | undefined;
  before(() => {
    vivo = setInterval(() => undefined, 1_000);
  });
  after(() => {
    if (vivo) clearInterval(vivo);
    vivo = undefined;
  });
}
