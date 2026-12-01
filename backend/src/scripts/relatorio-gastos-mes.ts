import { resolve } from 'node:path';
import { prisma } from '../lib/prisma.js';
import { intervaloDoMes, mesValido } from '../lib/relatorio-mensal-rede.js';
import { type EntradasDoRelatorio, mediaPtax, montarDados } from '../lib/relatorio-gastos-mes.js';
import { montarPlanilha } from '../lib/relatorio-gastos-mes-xlsx.js';
import { lerCustoAnthropic, lerLlmDoMes, lerMetaDoMes, lerPtax, lerUnidades } from '../lib/relatorio-gastos-mes-fontes.js';

/**
 * Excel de gastos do mês (Anthropic, OpenAI e Meta/WhatsApp). SÓ LEITURA: nada é gravado no banco nem em serviço externo;
 * o único arquivo escrito é o .xlsx de saída.
 *
 *   node dist/scripts/relatorio-gastos-mes.js --mes 2026-11 [--saida arquivo.xlsx] [--cambio 5.6645] [--iof 0.035]
 *
 *   ANTHROPIC_ADMIN_KEY (opcional): chave de ADMINISTRADOR (poder total na organização da Anthropic). NÃO a ponha no .env do
 *   serviço; passe só na hora: docker exec -e ANTHROPIC_ADMIN_KEY=... <container> node dist/scripts/relatorio-gastos-mes.js ...
 *   Com ela, o custo da Anthropic é o oficial da API (pode diferir da fatura). Sem ela, cai para o llm_calls recalculado a
 *   preço de lista, e a planilha diz que NÃO é o custo oficial.
 *   --cambio: usa este câmbio (R$ por US$) em vez da média da PTAX de venda do Banco Central no mês.
 */

function arg(nome: string): string | undefined {
  const a = process.argv.slice(2);
  const i = a.findIndex((x) => x === `--${nome}` || x.startsWith(`--${nome}=`));
  if (i < 0) return undefined;
  return a[i].includes('=') ? a[i].slice(a[i].indexOf('=') + 1) : a[i + 1];
}

/** Número decimal (aceita vírgula). `minimo` = menor valor aceito; fora disso, `null`. */
const numero = (v: string | undefined, minimo = Number.MIN_VALUE): number | null => {
  if (v === undefined) return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) && n >= minimo ? n : null;
};

async function main(): Promise<void> {
  const mes = arg('mes') ?? '';
  if (!mesValido(mes)) {
    console.error('uso: relatorio-gastos-mes --mes AAAA-MM [--saida arquivo.xlsx] [--cambio 5.6645] [--iof 0.035]');
    process.exit(2);
  }
  const { de, ate } = intervaloDoMes(mes);
  const saida = resolve(arg('saida') ?? `Gastos-IA-OpenAI-Meta-${mes}.xlsx`);
  const iof = arg('iof') === undefined ? 0.035 : numero(arg('iof'), 0); // IOF zero é válido (ver o total sem imposto)
  if (iof === null) {
    console.error('--iof inválido (ex.: 0.035)');
    process.exit(2);
  }

  // câmbio: o informado, ou a média da PTAX de venda do mês. Sem nenhum dos dois, não se inventa.
  let cambio = numero(arg('cambio'));
  let cambioFonte = `informado na linha de comando (--cambio ${cambio})`;
  let ptax: EntradasDoRelatorio['ptax'] = [];
  if (arg('cambio') !== undefined && cambio === null) {
    console.error('--cambio inválido (ex.: 5.6645)');
    process.exit(2);
  }
  if (cambio === null) {
    ptax = await lerPtax(de, ate);
    cambio = mediaPtax(ptax);
    if (cambio === null) {
      console.error(`sem PTAX do Banco Central para ${mes}; informe --cambio`);
      process.exit(1);
    }
    cambioFonte = `PTAX de venda do Banco Central, média dos ${ptax.length} dias úteis de ${de} a ${ate}`;
  }

  const adminKey = process.env.ANTHROPIC_ADMIN_KEY?.trim();
  let oficial: EntradasDoRelatorio['oficial'] = null;
  let avisoOficial: string | undefined;
  if (adminKey) {
    try {
      oficial = await lerCustoAnthropic({ adminKey, de, ate });
    } catch (err) {
      // a mensagem do erro traz só status e caminho, nunca a chave
      avisoOficial = `a API de custo da Anthropic falhou (${err instanceof Error ? err.message : 'erro'}): usei o llm_calls recalculado, que NÃO é a fatura`;
      console.error(avisoOficial);
    }
  } else {
    avisoOficial = 'ANTHROPIC_ADMIN_KEY não definida: o custo da Anthropic é o llm_calls recalculado a preço de lista, que NÃO é a fatura';
    console.error(avisoOficial);
  }

  const [llm, meta, unidades] = await Promise.all([lerLlmDoMes(de, ate), lerMetaDoMes(de, ate), lerUnidades(oficial?.chaves ?? [])]);
  const dados = montarDados({
    mes, de, ate, geradoEm: new Date(), cambio, cambioFonte, iof, ptax, oficial, avisoOficial,
    llmPorClinica: llm.porClinica, llmPorDia: llm.porDia, erros: llm.erros, meta, unidades,
  });
  if (dados.moedaSuspeita.length) {
    console.error(`ATENÇÃO: moeda da Meta suspeita em ${dados.moedaSuspeita.join(', ')} (WABA em real gravada como dólar?). Veja a aba "Fontes e lacunas".`);
  }

  await montarPlanilha(dados).xlsx.writeFile(saida);
  const metaPorMoeda = dados.meta.reduce<Record<string, number>>((a, l) => ((a[l.moeda] = (a[l.moeda] ?? 0) + l.valor), a), {});
  console.log(JSON.stringify({
    arquivo: saida, mes, cambio,
    anthropicUsd: Math.round(dados.anthropic.total * 100) / 100, anthropicCustoOficialPelaApi: dados.anthropic.oficial,
    openaiUsd: Math.round(dados.openai.total * 100) / 100,
    meta: Object.fromEntries(Object.entries(metaPorMoeda).map(([m, v]) => [m, Math.round(v * 100) / 100])),
    metaSemDados: dados.metaSemDados.map((x) => x.clinica), moedaSuspeita: dados.moedaSuspeita,
  }, null, 2));
}

main()
  .catch((err) => {
    console.error('relatorio-gastos-mes falhou:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
