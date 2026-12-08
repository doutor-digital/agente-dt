/**
 * A FILA dos avisos que caíram fora do horário (20h–8h da unidade): o WhatsApp ao grupo fica GUARDADO e sai no 1º ciclo depois das 8h, em ordem de chegada,
 * uma vez só. Sem worker novo: quem chama é o ciclo do `crm-demora` (a cada 5 min no máximo), e a fila é a própria tabela `chatwoot_regua_disparo`
 * (linha `aviso-x-fila`, modo `pendente` → `enviado` | `dispensado` | `incerto` | `falhou`; a linha guarda os DADOS do aviso em JSON, sem o texto pronto e sem a fala do paciente). Só o ligado enfileira.
 *
 * Antes de mandar, relê a conversa: se já foi RESOLVIDA, se alguém da equipe RESPONDEU depois do evento, se a conversa já saiu de PERDIDO
 * (perdido-voltou) ou se a consulta não está mais de pé (desmarcar), o aviso perdeu o sentido e a linha vira `dispensado`. O texto é REMONTADO no envio
 * (o «hoje/amanhã» do dia de então) e nunca leva a fala do paciente. No máximo 1 aviso de «dia» por conversa a cada 18 h. «Uma vez só» continua pela linha normal do WhatsApp (`aviso-x`): se o paciente escreveu de novo dentro do horário e o aviso já saiu, a fila
 * dispensa («já enviado»). Aviso com mais de 36 h vira `dispensado` («vencido»: servidor parado). Chave voltou para seco = fica esperando; desligada = dispensa.
 */
import { logger } from '../logger.js';
import type { Estado } from '../automacoes-estado.js';
import type { ResultadoDoEnvio } from '../alerta-whatsapp.js';
import { CAIXAS_REGUA } from '../chatwoot-regua.js';
import { dentroDaJanela, janelaDeEnvio } from '../crm-tarefas/regras.js';
import { diaNoFuso } from '../crm-demora/regras.js';
import { AVISOS, REGRA_DO_AVISO, textoDoGrupo, type Aviso, type DadosDoTexto } from './regras.js';
import { ETAPA_PERDIDO, JANELA_DO_DIA_MS, SUFIXO_FILA, TETO_DE_WHATSAPP_POR_HORA, type MemoriaDoAviso, type UnidadeDoAviso } from './aviso.js';

export const VALIDADE_DA_FILA_MS = 36 * 3600_000;
export const MAX_POR_CICLO = 20;

export interface ItemDaFila {
  caixa: number;
  conversationId: number;
  /** `aviso-x-fila` */
  regra: string;
  chave: string;
  /** JSON `{unidade, link, d}` (sem a fala do paciente): o texto do grupo é REMONTADO no envio, com o «hoje/amanhã» do dia de então */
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
  /**
   * o que a conversa é AGORA; null = não deu para conferir (tenta no próximo ciclo).
   * `etapa` (perdido-voltou): o papel da etapa agora. `consulta` (desmarcar): a chave `consulta-diaThora` da consulta de pé agora, null = nenhuma. `consultaConferida: false` = a franquia não respondeu (erro/timeout): «não sei» ≠ «nenhuma», o item ESPERA o próximo ciclo.
   */
  situacao(i: ItemDaFila, aviso: Aviso, u: UnidadeDoAviso): Promise<{ resolvida: boolean; equipeRespondeu: boolean; etapa: string | null; consulta: string | null; consultaConferida: boolean } | null>;
  enviadoRecente(l: { caixa: number; conversationId: number; regra: string }, desde: Date): Promise<boolean>;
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
      const agora = p.agora();
      // a validade vem ANTES do seco: aviso velho não fica «esperando» para sempre numa chave que voltou ao seco
      if (agora.getTime() - i.criadoEm.getTime() > VALIDADE_DA_FILA_MS) {
        await dispensar(i, 'vencido (mais de 36 h)');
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
      let payload: { unidade: string; link: string; d: DadosDoTexto } | null = null;
      try {
        const j = JSON.parse(i.texto);
        if (j && typeof j.unidade === 'string' && typeof j.link === 'string' && j.d && j.d.aviso === aviso) payload = j;
      } catch {
        /* texto ilegível: dispensa abaixo */
      }
      if (!payload) {
        await dispensar(i, 'conteúdo da fila ilegível');
        continue;
      }
      const sit = await p.situacao(i, aviso, u);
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
      // o aviso diz respeito a um FATO: se ele mudou desde a madrugada, o aviso perdeu o sentido (e na dúvida não manda)
      if (aviso === 'perdido-voltou' && sit.etapa !== ETAPA_PERDIDO) {
        await dispensar(i, 'a conversa já saiu de PERDIDO');
        continue;
      }
      if (aviso === 'desmarcar' && !sit.consultaConferida) {
        r.esperando++; // a franquia não respondeu: não dispensa (nem manda) sem saber
        continue;
      }
      if (aviso === 'desmarcar' && sit.consulta !== i.chave) {
        await dispensar(i, 'a consulta não está mais de pé (ou mudou)');
        continue;
      }
      const base = { caixa: i.caixa, conversationId: i.conversationId, chave: i.chave };
      const regra = i.regra.slice(0, -SUFIXO_FILA.length);
      // avisos de «dia»: no máximo 1 por conversa a cada 18 h (a madrugada e o das 8h30 não saem os dois; dois da fila na mesma conversa, só o 1º)
      if (aviso !== 'desmarcar' && (await p.enviadoRecente({ caixa: i.caixa, conversationId: i.conversationId, regra }, new Date(agora.getTime() - JANELA_DO_DIA_MS)))) {
        await dispensar(i, 'já enviado nas últimas 18 h');
        continue;
      }
      // a linha do WhatsApp é a trava de «uma vez só»: se já existe, o aviso já saiu por outro caminho
      const texto = textoDoGrupo(payload.unidade, payload.d, payload.link, diaNoFuso(agora, u.fuso));
      if (!(await p.registrar({ ...base, regra, modo: 'ligado', texto }))) {
        await dispensar(i, 'já enviado');
        continue;
      }
      mem.zaps.set(hora, (mem.zaps.get(hora) ?? 0) + 1);
      const res = await p.zap(grupo, texto);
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
