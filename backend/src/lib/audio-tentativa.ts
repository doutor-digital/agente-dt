/**
 * A TENTATIVA DE ÁUDIO, gravada ANTES do envio (unidades de `audio-protegido-regras.ts`).
 *
 * A nota de voz sai pela sessão "Doutor Digital", e na conversa oficial ela só é reconhecida como da IA se houver um envio registrado
 * (`separarSessaoDaEquipe`). Áudio que saiu e não foi confirmado não tem esse registro: passaria por fala da equipe, pausaria o cartão
 * no turno seguinte e, se o processo morresse no meio, a recuperação do start fecharia o pedido como respondido, sem avisar ninguém.
 *
 * A marca é um passo do trace, e não uma mensagem: assim NÃO conta como resposta da IA. Vale mesmo com a chave `audio-protegido`
 * desligada depois. Quem lê é `mensagensOficiaisDaUnidade`, então trava, porta, recuperação e o bloco da conversa veem o mesmo.
 */
import { prisma } from './prisma.js';
import type { MensagemOficial } from '../services/kommo-talks-normalizar.js';

export const TITULO_TENTATIVA_DE_AUDIO = '🔊 Vou enviar o áudio (tentativa registrada)';

/** A hora da conversa oficial vem em segundos, e os relógios podem diferir um pouco. */
const FOLGA_ANTES_MS = 5_000;
/** Busca de token, envio e nova tentativa podem passar de 2 min. */
const JANELA_DA_NOTA_MS = 3 * 60_000;

export interface GravadorDePasso {
  traceId: string;
  step(args: { kind: 'THINKING'; title: string; payload?: unknown }): Promise<void>;
}
type Banco = Pick<typeof prisma, 'executionStep' | 'unit'>;

/** Grava e CONFERE (o gravador de passos engole a falha). Lança se não ficou no banco: sem a marca, não se manda áudio. */
export async function registrarTentativaDeAudio(recorder: GravadorDePasso, envioEm: number, banco: Pick<Banco, 'executionStep'> = prisma): Promise<void> {
  await recorder.step({ kind: 'THINKING', title: TITULO_TENTATIVA_DE_AUDIO, payload: { envioEm } });
  const gravada = await banco.executionStep.findFirst({
    where: { traceId: recorder.traceId, title: TITULO_TENTATIVA_DE_AUDIO, payload: { path: ['envioEm'], equals: envioEm } },
    select: { id: true },
  });
  if (!gravada) throw new Error('não registrei a tentativa de áudio');
}

/** Quando tentamos mandar áudio a este lead desde `desde`, em qualquer unidade da mesma conta do Kommo. */
export async function tentativasDeAudio(
  unit: { id: string; kommoSubdomain: string | null },
  leadId: number,
  desde: Date,
  banco: Banco = prisma,
): Promise<number[]> {
  const unidades = unit.kommoSubdomain
    ? (await banco.unit.findMany({ where: { kommoSubdomain: unit.kommoSubdomain }, select: { id: true } })).map((u) => u.id)
    : [unit.id];
  const passos = await banco.executionStep.findMany({
    where: {
      title: TITULO_TENTATIVA_DE_AUDIO,
      createdAt: { gte: desde },
      trace: { leadId: String(leadId), unitId: { in: unidades } },
    },
    select: { payload: true },
  });
  return passos
    .map((p) => (p.payload as { envioEm?: unknown } | null)?.envioEm)
    .filter((v): v is number => typeof v === 'number')
    .sort((a, b) => a - b);
}

const ehNotaDaSessao = (m: MensagemOficial) => m.direcao === 'saida' && m.pelaSessao === true && m.anexo?.tipo === 'voice' && !m.texto;

/**
 * PURA: tira da conversa a nota de voz de cada tentativa, mas só a que passaria por fala da equipe (a confirmada já é da IA). Cada
 * tentativa tira no MÁXIMO uma: havendo outra nota da mesma sessão na janela, sobra uma, que conta como gente. Na dúvida, a IA se cala.
 */
export function semNotasDasTentativas(msgs: readonly MensagemOficial[], tentativas: readonly number[]): MensagemOficial[] {
  const nossas = new Set<MensagemOficial>();
  for (const envioEm of tentativas) {
    const nota = msgs
      .filter((m) => ehNotaDaSessao(m) && !nossas.has(m))
      .filter((m) => m.em.getTime() >= envioEm - FOLGA_ANTES_MS && m.em.getTime() <= envioEm + JANELA_DA_NOTA_MS)
      .sort((a, b) => a.em.getTime() - b.em.getTime())[0];
    if (nota) nossas.add(nota);
  }
  return msgs.filter((m) => !(nossas.has(m) && m.autor === 'equipe'));
}
