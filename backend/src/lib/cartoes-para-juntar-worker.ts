/**
 * O worker do «Cartões para juntar» (regras em `cartoes-para-juntar.ts`, leitura em `cartoes-para-juntar-leitura.ts`).
 *
 * Roda de 6 em 6 horas, só nas contas Kommo em que alguma unidade ligou a chave `cartoes-para-juntar` na tela de Automações
 * (padrão: DESLIGADO). Estados: desligado = nada roda, nem consulta ao Kommo; «só no papel» = lê (GET) e mostra na tela «Só no papel»
 * «etiquetaria ⚠ Juntar cartão no #X (mesmo telefone do #Y)», sem escrever NADA no Kommo; ligado = põe a etiqueta nos cartões que
 * não são o sugerido (nunca junta, nunca move, nunca manda mensagem).
 *
 * CAXIAS E PETRÓPOLIS: nunca. Unidade em `SEM_ROBO_NOVO` não conta para o estado da conta, em nenhum estado — «nada de robô novo lá».
 * Conta dividida entre clínicas (`unit_crm_compartilhado`) também é pulada: a etiqueta caberia à clínica errada.
 *
 * Teto de escrita por rodada: 15 etiquetas, com pausa. A conta do Kommo é dividida com o atendimento da Sofia. A etiqueta é posta
 * UMA vez por cartão POR PROCESSO (o Kommo ignora etiqueta repetida; um reinício repete as mesmas no máximo, sem efeito). A etiqueta
 * NÃO sai sozinha quando o duplicado é resolvido: a limpeza é da SDR (filtra pela etiqueta, junta, tira).
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { createKommoClientSemFreio } from '../services/kommo.service.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { agruparPorConta, dividida, estadoDaConta, quemVeAPrevia } from './entrada-automatica-worker.js';
import { ALVO_JUNTAR, ID_JUNTAR, TAG_JUNTAR, cartoesParaMarcar, erroSemDados, motivoDoGrupo, roboPodeRodar, type GrupoParaJuntar } from './cartoes-para-juntar.js';
import { lerGruposParaJuntar, type PortaDeLeitura } from './cartoes-para-juntar-leitura.js';

const SWEEP_MS = Number(process.env.CARTOES_JUNTAR_SWEEP_MS) || 6 * 3600_000;
const PRIMEIRA_VARREDURA_MS = 10 * 60_000;
export const DIAS_DA_JANELA = 30;
export const MAX_BUSCAS = 60;
export const MAX_ETIQUETAS = 15;
const PAUSA_ESCRITA_MS = 600;

export const estadoJuntar = (slug: string): Estado =>
  roboPodeRodar(slug) ? estadoDaAutomacao(slug, ID_JUNTAR, process.env.CARTOES_PARA_JUNTAR_SLUGS) : 'desligado';

export interface ResumoJuntar {
  grupos: number;
  cartoesParaMarcar: number;
  marcados: number;
  registradosNoPapel: number;
  falhas: number;
  truncado: boolean;
}

export interface PortaDeEscrita {
  addTag: (p: { leadId: number; tag: string }) => Promise<void>;
}

/** Decide e (só em «ligado») escreve. Pura em relação ao Kommo/banco: tudo entra por parâmetro, para o teste provar o seco. */
export async function aplicarGrupos(
  grupos: readonly GrupoParaJuntar[],
  estado: Estado,
  io: {
    escrita: PortaDeEscrita;
    registrar: (s: { leadId: number; acao: 'etiquetaria'; alvo: string; motivo: string }) => void;
    jaMarcados: Set<number>;
    pausa?: (ms: number) => Promise<void>;
    cancelado?: () => boolean;
  },
): Promise<ResumoJuntar> {
  const r: ResumoJuntar = { grupos: grupos.length, cartoesParaMarcar: 0, marcados: 0, registradosNoPapel: 0, falhas: 0, truncado: false };
  if (estado === 'desligado') return r;
  const pausa = io.pausa ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  for (const g of grupos) {
    for (const c of cartoesParaMarcar(g)) {
      if (io.jaMarcados.has(c.leadId)) continue;
      r.cartoesParaMarcar++;
      if (estado === 'seco') {
        io.registrar({ leadId: c.leadId, acao: 'etiquetaria', alvo: ALVO_JUNTAR, motivo: motivoDoGrupo(g) });
        r.registradosNoPapel++;
        continue;
      }
      if (io.cancelado?.()) return r;
      if (r.marcados >= MAX_ETIQUETAS) {
        r.truncado = true;
        continue;
      }
      try {
        await io.escrita.addTag({ leadId: c.leadId, tag: TAG_JUNTAR });
        io.jaMarcados.add(c.leadId);
        r.marcados++;
        await pausa(PAUSA_ESCRITA_MS);
      } catch (err) {
        r.falhas++;
        logger.warn({ err: erroSemDados(err), leadId: c.leadId }, `${ID_JUNTAR}: não consegui etiquetar`);
      }
    }
  }
  return r;
}

const jaMarcadosPorConta = new Map<string, Set<number>>();
/** quantas rodadas cada conta já teve (gira o ponto de partida das buscas) */
const rodadasPorConta = new Map<string, number>();
let rodando = false;
let parado = false;

export async function varrerJuntar(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const units = await prisma.unit.findMany({ where: { isActive: true }, orderBy: { slug: 'asc' } });
    for (const [conta, membros] of agruparPorConta(units)) {
      // Caxias/Petrópolis: fora, em qualquer estado (estadoJuntar já devolve 'desligado' para elas)
      const estado = estadoDaConta(membros.map((u) => estadoJuntar(u.slug)));
      if (estado === 'desligado') continue;
      const comToken = membros.filter((u) => !!u.kommoAccessToken && roboPodeRodar(u.slug));
      const dona: Unit | undefined = comToken.find((u) => estadoJuntar(u.slug) !== 'desligado') ?? comToken[0];
      if (!dona) continue;
      if ((await dividida(membros)) !== 'nao') {
        logger.warn({ conta }, `${ID_JUNTAR}: conta dividida entre clínicas (ou sem resposta do banco) — não mexo`);
        continue;
      }
      try {
        const kommo = createKommoClientSemFreio(dona);
        const leitura = await lerGruposParaJuntar(kommo as unknown as PortaDeLeitura, { dias: DIAS_DA_JANELA, maxBuscas: MAX_BUSCAS, agora: Math.floor(Date.now() / 1000), inicio: (rodadasPorConta.get(conta) ?? 0) * MAX_BUSCAS });
        rodadasPorConta.set(conta, (rodadasPorConta.get(conta) ?? 0) + 1);
        const jaMarcados = jaMarcadosPorConta.get(conta) ?? new Set<number>();
        jaMarcadosPorConta.set(conta, jaMarcados);
        const ve = quemVeAPrevia(membros, estadoJuntar);
        const resumo = await aplicarGrupos(leitura.grupos, estado, {
          escrita: { addTag: (p) => kommo.addTag(p) },
          registrar: (s) => {
            for (const u of ve.length ? ve : [dona]) registrarSimulacao(u, ID_JUNTAR, s);
          },
          jaMarcados,
          cancelado: () => parado,
        });
        logger.info({ conta, estado, lidos: leitura.lidos, buscas: leitura.buscasFeitas, semBusca: leitura.telefonesSemBusca, leituraTruncada: leitura.truncado, ...resumo }, `${ID_JUNTAR}: rodada`);
      } catch (err) {
        logger.warn({ err: erroSemDados(err), conta }, `${ID_JUNTAR}: a conta falhou`);
      }
    }
  } catch (err) {
    logger.warn({ err: String(err) }, `${ID_JUNTAR}: a rodada falhou`);
  } finally {
    rodando = false;
  }
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;

export function startCartoesParaJuntarWorker(): void {
  if (timer) return;
  parado = false;
  primeira = setTimeout(() => void varrerJuntar(), PRIMEIRA_VARREDURA_MS);
  timer = setInterval(() => void varrerJuntar(), SWEEP_MS);
  logger.info({ sweepMs: SWEEP_MS }, `${ID_JUNTAR}: worker iniciado`);
}

export function stopCartoesParaJuntarWorker(): void {
  parado = true;
  if (timer) clearInterval(timer);
  if (primeira) clearTimeout(primeira);
  timer = null;
  primeira = null;
}
