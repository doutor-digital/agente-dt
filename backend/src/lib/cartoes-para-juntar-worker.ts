/**
 * O worker do «Cartões para juntar» (regras em `cartoes-para-juntar.ts`, leitura em `cartoes-para-juntar-leitura.ts`).
 *
 * Roda UMA vez por dia, em horário FIXO fora do pico (03h de Brasília; `CARTOES_JUNTAR_HORA`), só nas contas Kommo em que alguma unidade ligou a chave `cartoes-para-juntar` na tela de Automações
 * (padrão: DESLIGADO). Estados: desligado = nada roda, nem consulta ao Kommo; «só no papel» = lê (GET) e mostra na tela «Só no papel»
 * «etiquetaria ⚠ Juntar cartão no #X (mesmo telefone do #Y)», sem escrever NADA no Kommo; ligado = põe a etiqueta nos cartões que
 * não são o sugerido (nunca junta, nunca move, nunca manda mensagem).
 *
 * CAXIAS E PETRÓPOLIS: nunca. Unidade em `SEM_ROBO_NOVO` não conta para o estado da conta, em nenhum estado — «nada de robô novo lá».
 * Conta dividida entre clínicas (`unit_crm_compartilhado`) também é pulada: a etiqueta caberia à clínica errada.
 *
 * CARGA (revisão do sênior, 02/12): o limitador do Kommo é ÚNICO para a rede (180 ms). 19 contas × ~110 pedidos a cada 6 h + 1 por deploy eram 8 a 15 mil
 * pedidos por dia (~45% da fila por 15–25 min). Agora é 1× por dia às 03h (~2 mil pedidos), NUNCA minutos depois de um deploy; o sinal de parada é
 * respeitado entre contas; 429 em etiqueta interrompe a conta; busca por telefone que falha devolve o PARCIAL.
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
import { ALVO_JUNTAR, ID_JUNTAR, TAG_JUNTAR, cartoesParaMarcar, erroSemDados, motivoDaFamilia, motivoDoGrupo, roboPodeRodar, type GrupoParaJuntar } from './cartoes-para-juntar.js';
import { lerGruposParaJuntar, type PortaDeLeitura } from './cartoes-para-juntar-leitura.js';

const CHECA_A_CADA_MS = 10 * 60_000;
/** hora (Brasília) em que a rodada do dia acontece; fora do pico de atendimento */
export const horaDaRodada = (env: NodeJS.ProcessEnv = process.env): number => {
  const h = Number(env.CARTOES_JUNTAR_HORA);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 3;
};
/** a rodada do dia deve acontecer agora? Só na hora fixa, uma vez por dia (data de Brasília), nunca por causa de um deploy. */
export function deveRodarAgora(agora: Date, ultimoDia: string | null, hora = horaDaRodada()): { rodar: boolean; dia: string } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const p = (t: string) => f.find((x) => x.type === t)?.value ?? '';
  const dia = `${p('year')}-${p('month')}-${p('day')}`;
  return { rodar: Number(p('hour')) === hora && ultimoDia !== dia, dia };
}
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
  /** grupos de NOMES diferentes no mesmo telefone (família): pulados */
  familiaPulada: number;
  /** o Kommo respondeu 429 numa etiqueta: a conta parou ali */
  interrompidoPor429: boolean;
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
    registrar: (s: { leadId: number; acao: 'etiquetaria' | 'pularia'; alvo: string; motivo: string }) => void;
    /** ids já etiquetados nesta conta (vem do BANCO: sobrevive a deploy e à SDR que tirou a etiqueta) */
    jaMarcados: Set<number>;
    /** grava o que acabou de ser etiquetado (uma vez etiquetado, nunca mais) */
    gravarMarcado?: (leadId: number) => Promise<void>;
    pausa?: (ms: number) => Promise<void>;
    cancelado?: () => boolean;
  },
): Promise<ResumoJuntar> {
  const r: ResumoJuntar = { grupos: grupos.length, cartoesParaMarcar: 0, marcados: 0, registradosNoPapel: 0, falhas: 0, truncado: false, familiaPulada: 0, interrompidoPor429: false };
  if (estado === 'desligado') return r;
  const pausa = io.pausa ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  for (const g of grupos) {
    if (g.nomesDiferentes) {
      // família no mesmo telefone: não é duplicado. Em seco mostra que PULOU; ligado, nada.
      r.familiaPulada++;
      if (estado === 'seco') for (const c of g.cartoes.filter((x) => x.leadId !== g.sugerido)) io.registrar({ leadId: c.leadId, acao: 'pularia', alvo: ALVO_JUNTAR, motivo: motivoDaFamilia });
      continue;
    }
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
        await io.gravarMarcado?.(c.leadId).catch((err) => logger.warn({ err: erroSemDados(err) }, `${ID_JUNTAR}: não consegui gravar o cartão etiquetado`));
        r.marcados++;
        await pausa(PAUSA_ESCRITA_MS);
      } catch (err) {
        r.falhas++;
        logger.warn({ err: erroSemDados(err), leadId: c.leadId }, `${ID_JUNTAR}: não consegui etiquetar`);
        // 429: o limitador do Kommo é da rede inteira; insistir só piora a fila da Sofia — a conta para aqui e o resto fica para amanhã
        if (/\b429\b/.test(erroSemDados(err))) {
          r.interrompidoPor429 = true;
          return r;
        }
      }
    }
  }
  return r;
}

/** Quais destes cartões já foram etiquetados nesta conta (BANCO). */
async function jaEtiquetadosNoBanco(conta: string, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const linhas = await prisma.cartaoEtiquetado.findMany({ where: { conta, leadId: { in: ids } }, select: { leadId: true } });
  return new Set(linhas.map((l) => l.leadId));
}

const rodadasPorConta = new Map<string, number>();
let rodando = false;
let parado = false;

export async function varrerJuntar(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const units = await prisma.unit.findMany({ where: { isActive: true }, orderBy: { slug: 'asc' } });
    for (const [conta, membros] of agruparPorConta(units)) {
      if (parado) break; // SIGTERM/perdeu a liderança: nada de começar outra conta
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
        // quem já foi etiquetado alguma vez (banco) nunca mais é, mesmo que a SDR tenha tirado a etiqueta
        const candidatos = leitura.grupos.flatMap((g) => g.cartoes.map((c) => c.leadId));
        const jaMarcados = await jaEtiquetadosNoBanco(conta, candidatos);
        for (const g of leitura.grupos) for (const c of g.cartoes) if (c.jaEtiquetado) jaMarcados.add(c.leadId);
        const ve = quemVeAPrevia(membros, estadoJuntar);
        const resumo = await aplicarGrupos(leitura.grupos, estado, {
          escrita: { addTag: (p) => kommo.addTag(p) },
          registrar: (s) => {
            for (const u of ve.length ? ve : [dona]) registrarSimulacao(u, ID_JUNTAR, s);
          },
          jaMarcados,
          gravarMarcado: async (leadId) => {
            await prisma.cartaoEtiquetado.createMany({ data: [{ conta, leadId }], skipDuplicates: true });
          },
          cancelado: () => parado,
        });
        logger.info({ conta, estado, lidos: leitura.lidos, buscas: leitura.buscasFeitas, semBusca: leitura.telefonesSemBusca, leituraTruncada: leitura.truncado, buscaInterrompida: leitura.buscaInterrompida, avisoDaBusca: leitura.avisoDaBusca, ...resumo }, `${ID_JUNTAR}: rodada`);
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
let ultimoDia: string | null = null;

/** De 10 em 10 min só CONFERE a hora: a rodada acontece uma vez por dia, na hora fixa. Um deploy NUNCA dispara rodada. */
function conferirHora(): void {
  const { rodar, dia } = deveRodarAgora(new Date(), ultimoDia);
  if (!rodar) return;
  ultimoDia = dia;
  void varrerJuntar();
}

export function startCartoesParaJuntarWorker(): void {
  if (timer) return;
  parado = false;
  timer = setInterval(conferirHora, CHECA_A_CADA_MS);
  logger.info({ horaDeBrasilia: horaDaRodada() }, `${ID_JUNTAR}: worker iniciado (1 rodada por dia, hora fixa)`);
}

export function stopCartoesParaJuntarWorker(): void {
  parado = true;
  if (timer) clearInterval(timer);
  timer = null;
}
