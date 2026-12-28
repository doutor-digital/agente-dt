// Canário do LOTE (Message Batches): prova com a API de verdade o que os testes locais não provam — quanto o lote demora, se o PRIMER faz os irmãos LEREM o cache
// e se a resposta volta marcada como lote. Custa centavos (Haiku 5.5, 1 primer + 3 irmãos de ~6 mil tokens, pela metade do preço).
// Uso (de dentro de backend/): ANTHROPIC_API_KEY=sk-ant-... pnpm exec tsx src/scripts/canario-lote.ts
// Leia a saída assim: no primer `cache_creation` > 0; nos irmãos `cache_read` ≈ o tamanho do prefixo. Se os irmãos mostrarem cache_creation de novo, o primer NÃO esquenta
// o cache dentro do lote e o `ANTHROPIC_LOTE_AQUECER` não compensa (o lote só vale onde o cache não pesa).
import Anthropic from '@anthropic-ai/sdk';
import { criarFetchEmLote, fabricaPadrao, FilaDeLote, lerOpcoesDoLote } from '../lib/anthropic-lote.js';

const chave = process.env.ANTHROPIC_API_KEY;
if (!chave) throw new Error('defina ANTHROPIC_API_KEY');
const modelo = process.env.CANARIO_MODELO ?? 'claude-haiku-5-5';

const prefixo = Array.from({ length: 400 }, (_, i) => `Regra ${i + 1}: responda sempre em português, com no máximo duas frases, sem inventar preço nem horário.`).join('\n');
const fila = new FilaDeLote({ fabrica: fabricaPadrao(), opcoes: { ...lerOpcoesDoLote(process.env), janelaMs: 3_000, pollMs: 10_000 } });
const cliente = new Anthropic({ apiKey: chave, maxRetries: 0, timeout: 40 * 60_000, fetch: criarFetchEmLote(fila) });

const t0 = Date.now();
async function perguntar(nome: string, pergunta: string) {
  const r = await cliente.messages.create({
    model: modelo,
    max_tokens: 64,
    system: [{ type: 'text', text: `Você é a Sofia.\n${prefixo}`, cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{ role: 'user', content: pergunta }],
  });
  const u = r.usage as unknown as Record<string, unknown>;
  console.log(
    `${nome} +${Math.round((Date.now() - t0) / 1000)}s`,
    JSON.stringify({ service_tier: u.service_tier, input: u.input_tokens, cache_creation: u.cache_creation_input_tokens, cache_read: u.cache_read_input_tokens, output: u.output_tokens }),
  );
}

await Promise.all(['primeira', 'segunda', 'terceira', 'quarta'].map((n, i) => perguntar(n, `Pergunta ${i + 1}: diga «ok ${i + 1}».`)));
await fila.drenar();
console.log(`fim em ${Math.round((Date.now() - t0) / 1000)}s`);
