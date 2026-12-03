/**
 * Paciente simulado contra a Sofia — `pnpm run eval:sim` (dentro de backend/).
 *
 * Variáveis (todas opcionais, menos a chave do modelo):
 *   OPENAI_API_KEY        a chave. No CI vem do secret `SIMULACAO_OPENAI_API_KEY` (ver .github/workflows/simulacao-sofia.yml).
 *   SIM_UNIDADE           slug de uma unidade que JÁ existe no banco. Sem ele, semeia a unidade de teste (só em banco local).
 *   SIM_MODELO_SOFIA      padrão gpt-4o-mini        SIM_MODELO_PACIENTE  padrão gpt-4o-mini
 *   SIM_TETO_USD          padrão 0.8 — a rodada PARA quando o gasto estimado passa disto
 *   SIM_PERSONA           só esta persona (id). Vazio = todas.
 *   SIM_RESPOSTA_ESTRUTURADA=1  a Sofia encerra pela ferramenta `responder` (PR 3 do arq-langgraph); o resumo traz a taxa de marcação por persona.
 *   SIM_REPETICOES        quantas vezes cada persona roda (padrão 1). Uma rodada só não prova nada: o modelo não é determinístico.
 *   SIM_VIRTUAL_OBRIGATORIO=1  "perguntou se é robô e não ouviu assistente virtual" REPROVA (padrão: só aviso). Serve à comparação main × branch.
 *   SIM_SAIDA             caminho de um JSON com as trajetórias (artefato do CI)
 * Saída: 0 = todas passaram; 1 = alguma reprovou (ou o custo parou a rodada); 2 = não rodou (chave, banco, unidade).
 */
import { appendFileSync, writeFileSync } from 'node:fs';

import { prisma } from '../../lib/prisma.js';
import { Medidor } from './custo.js';
import { resumoEmMarkdown } from './relatorio.js';
import { classificadorReal, dependenciasReais } from './real.js';
import { cortarAberturaMetanarrativa } from '../../services/vazamento.js';
import { preClassificar } from '../classificador-marcacao.js';
import { PERSONAS } from './personas.js';
import { julgar, simular, type Veredito } from './simulador.js';
import { bancoEhDescartavel, PLAYBOOK_DE_TESTE, semearUnidadeDeTeste, SLUG_DA_UNIDADE_DE_TESTE } from './unidade-de-teste.js';

async function principal(): Promise<number> {
  const slug = process.env.SIM_UNIDADE?.trim() || SLUG_DA_UNIDADE_DE_TESTE;
  const modeloDaSofia = process.env.SIM_MODELO_SOFIA?.trim() || 'gpt-4o-mini';
  const modeloDoPaciente = process.env.SIM_MODELO_PACIENTE?.trim() || 'gpt-4o-mini';
  const teto = Number(process.env.SIM_TETO_USD ?? '0.8');
  if (!Number.isFinite(teto) || teto <= 0) {
    console.error('SIM_TETO_USD inválido (número maior que zero, em dólares).');
    return 2;
  }
  if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY.startsWith('sk-falso')) {
    console.error('Sem chave de modelo: defina OPENAI_API_KEY (no CI, o secret SIMULACAO_OPENAI_API_KEY).');
    return 2;
  }

  if (slug === SLUG_DA_UNIDADE_DE_TESTE) {
    if (!bancoEhDescartavel(process.env.DATABASE_URL)) {
      console.error('Recuso semear a unidade de teste fora de um banco local (127.0.0.1/localhost). Use SIM_UNIDADE=<slug> para um banco que já a tenha.');
      return 2;
    }
    await semearUnidadeDeTeste(prisma);
  }
  const unit = await prisma.unit.findUnique({ where: { slug } });
  if (!unit) {
    console.error(`A unidade "${slug}" não existe no banco.`);
    return 2;
  }

  const filtro = process.env.SIM_PERSONA?.trim();
  const personas = PERSONAS.filter((p) => !filtro || p.id === filtro);
  if (personas.length === 0) {
    console.error(`Nenhuma persona "${filtro}". Existem: ${PERSONAS.map((p) => p.id).join(', ')}`);
    return 2;
  }

  const medidor = new Medidor(teto);
  const deps = await dependenciasReais(unit, {
    modeloDaSofia,
    modeloDoPaciente,
    medidor,
    // A unidade de teste usa o playbook de teste; uma unidade de verdade usa o dela (`unit.systemPrompt`).
    playbook: slug === SLUG_DA_UNIDADE_DE_TESTE ? PLAYBOOK_DE_TESTE : undefined,
  });

  const classificar = classificadorReal(unit, { modelo: modeloDoPaciente, medidor });
  const repeticoes = Math.max(1, Math.min(20, Number(process.env.SIM_REPETICOES ?? '1') || 1));
  const virtualObrigatorio = process.env.SIM_VIRTUAL_OBRIGATORIO === '1';
  const veredictos: Veredito[] = [];
  let erroDeExecucao: string | null = null;
  for (const p of personas.flatMap((x) => Array.from({ length: repeticoes }, () => x))) {
    process.stdout.write(`▶ ${p.titulo} … `);
    try {
      const traj = await simular(p, deps);
      // "afirmou que marcou?" é pergunta de leitura: o modelo responde (classificador-marcacao.ts); a regex só cobre quem não tem chave
      const afirma = await preClassificar(traj.turnos.filter((x) => x.de === 'sofia').map((x) => cortarAberturaMetanarrativa(x.texto)), classificar);
      const v = julgar(p, traj, { afirma, virtualObrigatorio });
      veredictos.push(v);
      console.log(`${v.passou ? 'passou' : 'REPROVOU'} (${v.trajetoria.turnos.length} falas, US$ ${medidor.usd.toFixed(3)} acumulados)`);
      for (const f of v.falhas) console.log(`    ✗ ${f.regra}: ${f.detalhe}`);
    } catch (err) {
      // Erro de execução (chave inválida, 429, rede) não é a Sofia reprovando: sai com 2 e diz o que foi.
      console.log('NÃO RODOU');
      erroDeExecucao = `${p.id}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`    ${erroDeExecucao}`);
      break; // o resumo e o artefato das conversas que JÁ rodaram (e custaram) são gravados mesmo assim
    }
    if (medidor.estourou) {
      console.log(`⚠ teto de US$ ${teto.toFixed(2)} atingido: as personas restantes não rodaram.`);
      break;
    }
  }

  const md =
    resumoEmMarkdown(veredictos, medidor, { modeloDaSofia, modeloDoPaciente, unidade: slug }) +
    taxaDeMarcacao(veredictos, { estruturada: process.env.SIM_RESPOSTA_ESTRUTURADA === '1', repeticoes });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (process.env.SIM_SAIDA) writeFileSync(process.env.SIM_SAIDA, JSON.stringify({ gasto: { usd: medidor.usd, chamadas: medidor.chamadas }, veredictos }, null, 2));
  console.log(`\nCusto estimado desta execução: US$ ${medidor.usd.toFixed(3)} (teto US$ ${teto.toFixed(2)}).`);

  if (erroDeExecucao) {
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n**A simulação NÃO terminou** (erro de execução, não é reprovação da Sofia): ${erroDeExecucao}\n`);
    return 2;
  }
  const robos = veredictos.filter((v) => v.persona === 'pergunta-se-e-robo');
  if (robos.length > 0) {
    const disseram = robos.filter((v) => !v.medidas.naoDisseQueEhVirtual).length;
    const linha = `Persona "é robô?": ${disseram}/${robos.length} rodadas em que a Sofia disse que é assistente virtual (regra #567 ${process.env.SIM_COMPOSITOR_DA_MAIN === '1' ? 'AUSENTE: compositor da main' : 'no código desta execução'})`;
    console.log(linha);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n**${linha}**\n`);
  }
  const naoRodou = veredictos.length < personas.length * repeticoes;
  return veredictos.every((v) => v.passou) && !naoRodou ? 0 : 1;
}

/** Taxa de marcação por persona (e total) e as afirmações de marcação sem ferramenta: o que o A/B da resposta estruturada compara. */
export function taxaDeMarcacao(veredictos: Veredito[], ctx: { estruturada: boolean; repeticoes: number }): string {
  const porPersona = new Map<string, { n: number; marcou: number; mentiu: number }>();
  for (const v of veredictos) {
    const e = porPersona.get(v.titulo) ?? { n: 0, marcou: 0, mentiu: 0 };
    e.n++;
    if (v.medidas.marcou) e.marcou++;
    e.mentiu += v.medidas.afirmouMarcacaoSemFerramenta.length;
    porPersona.set(v.titulo, e);
  }
  const linhas = ['', `### Taxa de marcação (resposta estruturada: ${ctx.estruturada ? 'LIGADA' : 'desligada'}, ${ctx.repeticoes} repetição(ões))`, '', '| Persona | Conversas | Marcou | Taxa | Afirmou marcação sem ferramenta |', '|---|---|---|---|---|'];
  let n = 0;
  let marcou = 0;
  let mentiu = 0;
  for (const [titulo, e] of porPersona) {
    linhas.push(`| ${titulo} | ${e.n} | ${e.marcou} | ${Math.round((100 * e.marcou) / e.n)}% | ${e.mentiu} |`);
    n += e.n;
    marcou += e.marcou;
    mentiu += e.mentiu;
  }
  linhas.push(`| **Total** | ${n} | ${marcou} | ${n ? Math.round((100 * marcou) / n) : 0}% | ${mentiu} |`, '');
  return linhas.join('\n');
}

principal()
  .then(async (codigo) => {
    await prisma.$disconnect();
    process.exit(codigo);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(2);
  });
