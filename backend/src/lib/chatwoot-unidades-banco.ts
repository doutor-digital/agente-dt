/**
 * Leitura da configuração do CRM por unidade (`unit_chatwoot`) no boot, revalidada a cada minuto. A parte pura (tipos, semente, mapas
 * derivados) está em `chatwoot-unidades.ts`. Mesmo desenho de `automacoes-estado.ts`: nunca lança; banco fora do ar mantém o que já
 * estava carregado (no primeiro boot, a semente de Parauapebas = o comportamento de sempre).
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { aplicarEtapasDasContas, problemasDoMapa } from './chatwoot-etapas.js';
import { lerJanelaConfigurada } from './chatwoot-regua-janela.js';
import { aplicarConfigs, aplicarDominios, caixasSoEquipeCarregadas, configDaLinha, listasDasCaixas, linhasInertasSemConflito, mesclarComSemente, type LinhaDoBanco } from './chatwoot-unidades.js';

const avisados = new Set<string>();
let carregando: Promise<void> | null = null;
let ultimoErro: string | null = null;
let ultimasListas: string | null = null;
let ultimasSoEquipe: string | null = null;
let ultimasSoEquipeLista: number[] = [];
const RELEITURA_MS = 60_000;

/** Relê o banco. Nunca lança: banco fora do ar mantém o que já estava carregado (a semente, no primeiro boot). */
export async function recarregarConfigChatwoot(): Promise<void> {
  if (carregando) return carregando;
  carregando = (async () => {
    try {
      const linhas = (await prisma.unitChatwoot.findMany({
        include: { unit: { select: { slug: true } }, caixas: true },
      })) as unknown as LinhaDoBanco[];
      // o aviso de uma linha ruim sai UMA vez por motivo (a releitura é de minuto em minuto: não pode virar enxurrada no log)
      const lista = mesclarComSemente(linhas.map(configDaLinha), (msg, slug) => {
        const chave = `${slug}|${msg}`;
        if (avisados.has(chave)) return;
        avisados.add(chave);
        logger.warn({ slug }, `chatwoot-unidades: ${msg}`);
      });
      aplicarConfigs(lista);
      // o que cada caixa COM lista roda, no log quando muda (e uma vez no boot): é por aqui que o `aplicar` do script prova que o servidor já carregou a caixa
      // nova com a lista antes de ligar o robô. Só ids de automação e números de caixa: nada de paciente.
      const listas = listasDasCaixas();
      const assinatura = JSON.stringify(listas);
      if (assinatura !== ultimasListas) {
        ultimasListas = assinatura;
        logger.info({ caixasComLista: listas }, 'chatwoot-unidades: caixas com lista de automações carregadas');
      }
      // as caixas «Sofia só equipe» (a Sofia não responde paciente nelas): no log quando muda (e uma vez no boot), para provar que o servidor já carregou a marca. Só números de caixa.
      const soEquipe = caixasSoEquipeCarregadas();
      const assinaturaSoEquipe = JSON.stringify(soEquipe);
      if (assinaturaSoEquipe !== ultimasSoEquipe) {
        // a caixa que SAIU do conjunto (a marca desfeita de propósito, ou a linha da unidade descartada por conflito/erro e a semente de volta) devolve a caixa à Sofia: sobe como aviso
        const saiu = ultimasSoEquipeLista.filter((c) => !soEquipe.includes(c));
        if (saiu.length) logger.warn({ caixasQueSairam: saiu }, 'chatwoot-unidades: caixa só equipe deixou de estar carregada — a Sofia volta a responder nela (esperado só se a marca foi desfeita)');
        ultimasSoEquipeLista = soEquipe;
        ultimasSoEquipe = assinaturaSoEquipe;
        logger.info({ caixasSoEquipe: soEquipe }, 'chatwoot-unidades: caixas só equipe (Sofia não responde paciente) carregadas');
      }
      // o ENDEREÇO da linha inerte (sem caixa) entra nas origens aceitas; não torna a config válida. Só as inertes SEM conflito: a linha que o próprio sistema
      // descartou acima (prefixo ou caixa repetidos, ou inválida por outro motivo) NÃO vira origem confiável
      aplicarDominios(linhasInertasSemConflito(linhas, lista));
      // as etapas por conta: TODA linha com conta própria (a de Timbó pode ainda não ter caixa); a conta do ambiente nunca tem mapa
      // só as linhas que o sistema ACEITOU (configuração válida ou inerte sem conflito): a descartada (caixa/prefixo repetido) não manda no mapa
      const aceitas = new Set(lista.map((c) => c.slug));
      const inertas = linhasInertasSemConflito(linhas, lista);
      const dasEtapas = linhas.filter((l) => aceitas.has(l.unit.slug) || inertas.includes(l));
      // mapa gravado mas inválido: a conta fica no molde (nunca um mapa pela metade) — e isso aparece no log, uma vez por motivo
      for (const l of dasEtapas) {
        if (l.etapas === null || l.etapas === undefined) continue;
        const problemas = problemasDoMapa(l.etapas);
        if (!problemas.length) continue;
        const chave = `${l.unit.slug}|etapas|${problemas.join(';')}`;
        if (avisados.has(chave)) continue;
        avisados.add(chave);
        logger.warn({ slug: l.unit.slug, problemas }, 'chatwoot-unidades: unit_chatwoot.etapas inválido — a conta segue com as etapas do molde');
      }
      aplicarEtapasDasContas(dasEtapas);
      // janela de follow-up gravada mas inválida: a unidade volta à janela de sempre (seg–sáb, 08–20 h) — o caminho que manda MAIS mensagem — então aparece no log, uma vez por motivo
      for (const l of linhas) {
        if (l.reguaJanela === null || l.reguaJanela === undefined || lerJanelaConfigurada(l.reguaJanela)) continue;
        const chave = `${l.unit.slug}|regua_janela|${JSON.stringify(l.reguaJanela)}`;
        if (avisados.has(chave)) continue;
        avisados.add(chave);
        logger.warn({ slug: l.unit.slug, reguaJanela: l.reguaJanela }, 'chatwoot-unidades: unit_chatwoot.regua_janela inválido — a unidade segue com a janela de sempre (seg–sáb, 08–20 h), sem a restrição de follow-up');
      }
      ultimoErro = null;
    } catch (err) {
      // uma vez por erro diferente (banco fora do ar ou tabela ainda não migrada não pode virar uma linha de log por minuto)
      const msg = String(err);
      if (msg !== ultimoErro) logger.warn({ err: msg }, 'chatwoot-unidades: não consegui ler o banco — segue valendo o que já estava carregado');
      ultimoErro = msg;
    } finally {
      carregando = null;
    }
  })();
  return carregando;
}

let timer: NodeJS.Timeout | null = null;

/** No boot: lê uma vez (antes dos workers) e revalida a cada minuto. */
export async function iniciarConfigChatwoot(): Promise<void> {
  await recarregarConfigChatwoot();
  if (timer) return;
  timer = setInterval(() => void recarregarConfigChatwoot(), RELEITURA_MS);
  timer.unref?.();
}

export function pararConfigChatwoot(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
