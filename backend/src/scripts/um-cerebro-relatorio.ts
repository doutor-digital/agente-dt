/**
 * O que SAIU × o que o cérebro FARIA (`chatwoot-um-cerebro`), por conversa — só LEITURA do banco do agente.
 *
 *   tsx src/scripts/um-cerebro-relatorio.ts [--dias 2] [--caixa 3] [--textos]
 *
 * Sem nome e sem telefone: só o número da conversa (display_id do Chatwoot). `--textos` mostra também o texto que a Sofia escreveria no lugar do pronto
 * (dígitos longos mascarados; pode ter o primeiro nome do paciente — não cole em chat, PR nem arquivo). Para a gestora comparar durante o seco antes de ligar.
 */
import { prisma } from '../lib/prisma.js';
import { relatorio, totais, type LinhaDoBanco } from '../lib/chatwoot-um-cerebro-relatorio.js';

const arg = (nome: string, padrao: string): string => {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : padrao;
};

async function main(): Promise<void> {
  const dias = Number(arg('dias', '2'));
  const caixa = Number(arg('caixa', '3'));
  const comTextos = process.argv.includes('--textos');
  const desde = new Date(Date.now() - dias * 86_400_000);
  const linhas = (await prisma.chatwootReguaDisparo.findMany({
    where: { caixa, criadoEm: { gte: new Date(desde.getTime() - 3 * 86_400_000) } },
    orderBy: { criadoEm: 'asc' },
  })) as LinhaDoBanco[];
  const r = relatorio(linhas, comTextos).filter((l) => l.em >= desde);
  console.log(`# um cérebro só — caixa ${caixa}, últimos ${dias} dia(s): ${r.length} decisões`);
  for (const l of r) {
    console.log(
      [`conversa ${l.conversa}`, l.regra, `saiu=${l.saiu}`, `cérebro=${l.cerebro}`, l.motivo, l.detalhe, l.divergenciaDeEtapa ? `etapa: ${l.divergenciaDeEtapa}` : '', l.recusa ?? '', l.ressalvas.join(','), l.novo ? `texto novo: ${l.novo}` : ''].filter(Boolean).join(' | '),
    );
  }
  console.log('\n# totais');
  for (const [k, n] of Object.entries(totais(r)).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(4)}  ${k}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
