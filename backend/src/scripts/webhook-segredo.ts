/**
 * Mostra a URL do webhook de uma ou mais unidades JÁ COM o segredo (`?k=`), para recadastrar no Kommo. Só calcula: não lê nem grava banco, não chama o Kommo.
 *
 * Uso: DENTRO do container do agente, onde o WEBHOOK_SEGREDO_MESTRE já está (NÃO digite o mestre na linha de comando: fica no histórico do bash).
 * A saída É o segredo — cole só no Kommo e não deixe em chat, arquivo ou histórico:
 *   docker exec -it $(docker ps -qf name=ddagent_agent | head -1) node dist/scripts/webhook-segredo.js doutor-hernia-taubate [outra-slug-da-conta ...] [--base=https://agente-vps.doutordigitalconsultoria.com]
 *
 * Roteiro interno de virada, fora do repositório.
 */
import { segredoDoWebhook } from '../lib/webhook-entrada.js';

const BASE_PADRAO = 'https://agente-vps.doutordigitalconsultoria.com';

function main(): void {
  const args = process.argv.slice(2);
  const base = (args.find((a) => a.startsWith('--base='))?.slice('--base='.length) ?? BASE_PADRAO).replace(/\/$/, '');
  const slugs = args.filter((a) => !a.startsWith('--'));
  if (slugs.length === 0) {
    console.error('Uso (dentro do container do agente): webhook-segredo <slug> [<slug> ...] [--base=https://...]');
    process.exit(2);
  }
  for (const slug of slugs) {
    const k = segredoDoWebhook(slug, process.env.WEBHOOK_SEGREDO_MESTRE);
    if (!k) {
      console.error('WEBHOOK_SEGREDO_MESTRE ausente ou com menos de 32 caracteres: não há como gerar o segredo.');
      process.exit(1);
    }
    console.log(`${slug}\n  kommo:    ${base}/api/webhooks/${slug}/kommo?k=${k}\n  salesbot: ${base}/api/webhooks/${slug}/salesbot?k=${k}\n`);
  }
}

main();
