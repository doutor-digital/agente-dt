/**
 * A FILA dos avisos que caíram fora do horário (20h–8h da unidade): o WhatsApp ao grupo fica GUARDADO e sai no 1º ciclo depois das 8h, em ordem de chegada,
 * uma vez só. Sem worker novo: quem chama é o ciclo do `crm-demora` (a cada 5 min no máximo), e a fila é a própria tabela `chatwoot_regua_disparo`
 * (linha `aviso-x-fila`, modo `pendente` → `enviado` | `dispensado` | `incerto` | `falhou`; o texto do grupo fica na linha). Só o ligado enfileira.
 *
 * Antes de mandar, relê a conversa: se já foi RESOLVIDA ou se alguém da equipe RESPONDEU depois do evento, o aviso perdeu o sentido e a linha vira
 * `dispensado`. «Uma vez só» continua pela linha normal do WhatsApp (`aviso-x`): se o paciente escreveu de novo dentro do horário e o aviso já saiu, a fila
 * dispensa («já enviado»). Aviso com mais de 36 h vira `dispensado` («vencido»: servidor parado). Chave voltou para seco = fica esperando; desligada = dispensa.
 */
import { logger } from '../logger.js';
import type { Estado } from '../automacoes-estado.js';
import type { ResultadoDoEnvio } from '../alerta-whatsapp.js';
import { CAIXAS_REGUA } from '../chatwoot-regua.js';
import { dentroDaJanela, janelaDeEnvio } from '../crm-tarefas/regras.js';
import { AVISOS, REGRA_DO_AVISO, type Aviso } from './regras.js';
import { SUFIXO_FILA, TETO_DE_WHATSAPP_POR_HORA, type MemoriaDoAviso, type UnidadeDoAviso } from './aviso.js';

export const VALIDADE_DA_FILA_MS = 36 * 3600_000;
export const MAX_POR_CICLO = 20;

export interface ItemDaFila {
  caixa: number;
  conversationId: number;
  /** `aviso-x-fila` */
  regra: string;
  chave: string;
  /** o texto completo do WhatsApp ao grupo */
  texto: string;
  criadoEm: Date;
}

export interface PortasDaFila {
  /** os pendentes, do mais antigo para o mais novo */
  pendentes(): Promise<ItemDaFila[]>;
  marcar(i: ItemDaFila, modo: 'enviado' | 'dispensado' | 'incerto' | 'falhou', motivo: string): Promise<void>;
  estado(slug: string, aviso: Aviso): Estado;
  unidade(slug: string): Promise<UnidadeDoAviso | null>;
  grupo(slug: string): string | null;
  /** o que a conversa é AGORA; null = não deu para conferir (tenta no próximo ciclo) */
  situacao(i: ItemDaFila): Promise<{ resolvida: boolean; equipeRespondeu: boolean } | null>;
  registrar(l: { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }): Promise<boolean>;
  desfazer(l: { caixa: number; conversationId: number; regra: string; chave: string }): Promise<void>;
  zap(grupo: string, texto: string): Promise<ResultadoDoEnvio>;
  agora(): Date;
  env?: NodeJS.ProcessEnv;
}

export interface ResumoDaFila {
  lidos: number;
  enviados: number;
  dispensados: Record<string, number>;
  esperando: number;
  falhas: number;
}

const msg = (e: unknown): string => String(e instanceof Error ? e.message : e).slice(0, 200);

export async function despacharFila(p: PortasDaFila, mem: MemoriaDoAviso, caixas: Readonly<Record<number, string>> = CAIXAS_REGUA): Promise<ResumoDaFila> {
  const r: ResumoDaFila = { lidos: 0, enviados: 0, dispensados: {}, esperando: 0, falhas: 0 };
  const dispensar = async (i: ItemDaFila, motivo: string) => {
    r.dispensados[motivo] = (r.dispensados[motivo] ?? 0) + 1;
    await p.marcar(i, 'dispensado', motivo);
  };
  let pendentes: ItemDaFila[];
  try {
    pendentes = await p.pendentes();
  } catch (err) {
    logger.warn({ err: msg(err) }, 'crm-avisos-conteudo (fila): não consegui ler a fila — tento no próximo ciclo');
    return r;
  }
  for (const i of pendentes) {
    if (r.enviados >= MAX_POR_CICLO) {
      r.esperando++;
      continue;
    }
    r.lidos++;
    try {
      const slug = caixas[i.caixa];
      const aviso = AVISOS.find((a) => `${REGRA_DO_AVISO[a]}${SUFIXO_FILA}` === i.regra);
      if (!slug || !aviso) {
        await dispensar(i, 'sem unidade ou aviso conhecido');
        continue;
      }
      const estado = p.estado(slug, aviso);
      if (estado === 'desligado') {
        await dispensar(i, 'chave desligada');
        continue;
      }
      if (estado === 'seco') {
        r.esperando++;
        continue;
      }
      const agora = p.agora();
      if (agora.getTime() - i.criadoEm.getTime() > VALIDADE_DA_FILA_MS) {
        await dispensar(i, 'vencido (mais de 36 h)');
        continue;
      }
      const u = await p.unidade(slug);
      const grupo = p.grupo(slug);
      if (!u || !grupo || !dentroDaJanela(agora, u.fuso, janelaDeEnvio(p.env ?? process.env))) {
        r.esperando++;
        continue;
      }
      const hora = `${slug}|${Math.floor(agora.getTime() / 3_600_000)}`;
      if ((mem.zaps.get(hora) ?? 0) >= TETO_DE_WHATSAPP_POR_HORA) {
        r.esperando++;
        continue;
      }
      const sit = await p.situacao(i);
      if (!sit) {
        r.esperando++;
        continue;
      }
      if (sit.resolvida) {
        await dispensar(i, 'conversa já resolvida');
        continue;
      }
      if (sit.equipeRespondeu) {
        await dispensar(i, 'a equipe já respondeu');
        continue;
      }
      const base = { caixa: i.caixa, conversationId: i.conversationId, chave: i.chave };
      const regra = i.regra.slice(0, -SUFIXO_FILA.length);
      // a linha do WhatsApp é a trava de «uma vez só»: se já existe, o aviso já saiu por outro caminho
      if (!(await p.registrar({ ...base, regra, modo: 'ligado', texto: i.texto }))) {
        await dispensar(i, 'já enviado');
        continue;
      }
      mem.zaps.set(hora, (mem.zaps.get(hora) ?? 0) + 1);
      const res = await p.zap(grupo, i.texto);
      if (res === 'ok') {
        r.enviados++;
        await p.marcar(i, 'enviado', 'enviado às 8h');
      } else if (res === 'incerto') {
        r.falhas++;
        await p.marcar(i, 'incerto', 'WhatsApp sem resposta (pode ter saído)');
      } else {
        r.falhas++;
        const primeira = await p.registrar({ ...base, regra: `${regra}-recusa`, modo: 'ligado', texto: 'WhatsApp recusado (fila): 1 nova tentativa' }).catch(() => false);
        if (primeira) await p.desfazer({ ...base, regra }).catch(() => undefined); // fica pendente: tenta no próximo ciclo
        else await p.marcar(i, 'falhou', 'WhatsApp recusado pela 2ª vez');
      }
    } catch (err) {
      r.falhas++;
      logger.warn({ conversa: i.conversationId, err: msg(err) }, 'crm-avisos-conteudo (fila): falhou num item — sigo com os outros');
    }
  }
  if (r.enviados || r.falhas || Object.keys(r.dispensados).length) logger.info(r, 'crm-avisos-conteudo (fila): ciclo');
  return r;
}
