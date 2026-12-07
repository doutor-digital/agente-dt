/**
 * MENÇÃO ESQUECIDA (automação `chatwoot-aviso-mencao`, 07/12/2026): alguém foi @mencionada numa NOTA PRIVADA de uma conversa do CRM (o robô de demora, a Sofia ao passar a
 * conversa e a equipe mencionam o tempo todo) e, 1 hora ÚTIL depois, ela não escreveu nada na conversa (nem mensagem, nem nota) e a conversa segue aberta:
 *  - WhatsApp à pessoa mencionada («🔔 Cleia, você foi marcada há 1 h e não respondeu · Conversa de Paula · link»), pelo mesmo canal e números dos lembretes de tarefa
 *    (`crm_tarefa_zap`); sem número cadastrado, ao grupo da unidade (`CRM_DEMORA_GRUPOS`); sem nenhum dos dois, só a nota;
 *  - nota privada na conversa com @menção de novo (o sininho do CRM).
 *
 * Mesmo desenho do `crm-demora/ciclo.ts`: decisão aqui, banco/Chatwoot/WhatsApp entram pelas portas (`MundoDaDemora` e `Armazem` do worker da demora — os mesmos),
 * e o worker de verdade as liga em `crm-demora-worker.ts`.
 *
 * TRAVAS:
 *  - SECO: decide tudo (lê a conversa, confere resposta, janela e destino) e só anota a linha «mandaria…» no banco (regra com sufixo `~seco`): nenhum WhatsApp, nenhuma nota.
 *  - UMA VEZ POR MENÇÃO: linha de `chatwoot_regua_disparo` (UNIQUE caixa+conversa+regra+chave `m<id da nota>`) GRAVADA ANTES de agir; vale entre reinícios e cópias do servidor.
 *  - NÃO VIRA LAÇO: a nota que este aviso deixa também tem @menção; ela é reconhecida (`ehNotaDeAviso`) e não abre uma nova menção.
 *  - Só 8h–20h do fuso da unidade e a hora de espera conta só horas úteis (`minutosUteis`, a mesma do crm-demora); menção com mais de 3 h úteis não avisa (servidor parado).
 *  - A conversa é RELIDA antes de agir (a pessoa pode ter respondido entre a listagem e agora).
 */
import { logger } from '../logger.js';
import type { ContextoChatwoot } from '../../mcp-remoto/chatwoot.js';
import { USUARIO_ROBO } from '../chatwoot-pausa.js';
import { conversaLidaDoChatwoot } from '../chatwoot-porta.js';
import { dentroDaJanela, janelaDeEnvio, notaComMencao } from '../crm-tarefas/regras.js';
import { primeiroNomeSeguro } from '../disparo/regras.js';
import type { Estado } from '../automacoes-estado.js';
import type { ResultadoDoEnvio } from '../alerta-whatsapp.js';
import type { Armazem, MundoDaDemora, UnidadeDaDemora } from '../crm-demora/ciclo.js';
import { minutosUteis, recuarMinutosUteis } from '../crm-demora/regras.js';

export const ID_MENCAO = 'chatwoot-aviso-mencao';
export const REGRA_ZAP = 'mencao-esquecida';
export const REGRA_NOTA = 'mencao-esquecida-nota';
export const SUFIXO_SECO = '~seco';
/** Minutos ÚTEIS entre a menção e o aviso. */
export const MINUTOS_ATE_AVISAR = 60;
/** Depois disto (minutos úteis) a menção não avisa mais: servidor parado ou fila antiga ao ligar. */
export const VALE_ATE_MINUTOS = 180;
export const MAX_SAIDAS_POR_CICLO = 10;
/** O trecho que a nota deste aviso carrega: é por ele que ela não é tomada por uma menção nova. */
export const TRECHO_DA_NOTA = 'ainda não respondeu aqui';

export type UnidadeDaMencao = Omit<UnidadeDaDemora, 'modo'> & { modo: Estado };
export type ArmazemDaMencao = Pick<Armazem, 'registrar' | 'desfazer' | 'numeroDoAgente'>;
export type MundoDaMencao = Omit<MundoDaDemora, 'unidades'> & { unidades(): Promise<UnidadeDaMencao[]> };

export interface Mencao {
  /** id da nota privada que mencionou */
  nota: number;
  /** quando (ms) */
  em: number;
  /** id do usuário mencionado */
  usuario: number;
  /** o nome que veio na menção */
  nome: string;
}

export interface MemoriaDaMencao {
  /** `caixa:conversa` → as menções SEM resposta vistas na «assinatura» da conversa (não relê as mensagens a cada varredura) */
  conversas: Map<string, { assinatura: string; mencoes: Mencao[] }>;
  /** `caixa|conversa|regra|chave` que este processo já tratou */
  tratados: Set<string>;
}
export const novaMemoriaDaMencao = (): MemoriaDaMencao => ({ conversas: new Map(), tratados: new Set() });

// ── puro: as menções de uma conversa ──────────────────────────────────────────────────────────────────────────────────

const MENCAO = /mention:\/\/user\/(\d+)\/([^)\s]*)/g;

/** A nota que ESTE aviso deixa: «🔔 [@Cleia](mention://user/7/Cleia) você foi marcada há 1 h e ainda não respondeu aqui.» — o formato inteiro, não só o trecho (uma nota humana com a mesma frase continua valendo). */
const NOTA_DO_AVISO = /^🔔 \[@[^\]]*\]\(mention:\/\/user\/\d+\/[^)\s]*\) você foi marcada há [^.]*? e ainda não respondeu aqui\.$/u;
export const ehNotaDeAviso = (conteudo: unknown): boolean => typeof conteudo === 'string' && NOTA_DO_AVISO.test(conteudo.trim());

const decodifica = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const msDe = (m: any): number => Number(m?.created_at) * 1000;

/** As @menções a USUÁRIOS em notas privadas (a de equipe, `mention://team/…`, não casa; o robô e quem se menciona não contam; a nota deste aviso também não). */
export function mencoesDasNotas(mensagens: readonly any[]): Mencao[] {
  const saida: Mencao[] = [];
  for (const m of mensagens) {
    if (m?.private !== true || Number(m?.message_type) === 2 || typeof m?.content !== 'string') continue;
    if (ehNotaDeAviso(m.content)) continue;
    const id = Number(m?.id);
    const em = msDe(m);
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(em) || em <= 0) continue;
    const autor = Number(m?.sender?.id ?? m?.sender_id);
    const vistos = new Set<number>();
    for (const x of m.content.matchAll(MENCAO)) {
      const usuario = Number(x[1]);
      if (!Number.isInteger(usuario) || usuario <= 0 || usuario === USUARIO_ROBO || usuario === autor || vistos.has(usuario)) continue;
      vistos.add(usuario);
      saida.push({ nota: id, em, usuario, nome: decodifica(x[2] ?? '') });
    }
  }
  return saida;
}

/** A pessoa escreveu na conversa (mensagem ou nota) depois da menção? */
export function respondeu(m: Mencao, mensagens: readonly any[]): boolean {
  return mensagens.some((x) => {
    if (Number(x?.id) === m.nota || msDe(x) < m.em) return false;
    const tipo = String(x?.sender?.type ?? x?.sender_type ?? '').toLowerCase();
    return tipo === 'user' && Number(x?.sender?.id ?? x?.sender_id) === m.usuario;
  });
}

export const semResposta = (mensagens: readonly any[]): Mencao[] => mencoesDasNotas(mensagens).filter((m) => !respondeu(m, mensagens));

/** «1 h» enquanto está perto da hora; depois, o tempo útil de verdade. */
export function haQuanto(minutos: number): string {
  if (minutos < 75) return '1 h';
  const h = Math.floor(minutos / 60);
  const r = minutos % 60;
  return r >= 10 ? `${h} h ${r} min` : `${h} h`;
}

export function textoDaMencao(a: { unidade: string; primeiroNome: string; minutos: number; paciente: string | null; link: string }): string {
  return `Doutor Digital · ${a.unidade}\n🔔 ${a.primeiroNome}, você foi marcada há ${haQuanto(a.minutos)} e não respondeu\nConversa de ${a.paciente ?? 'um paciente'}${a.link ? `\n${a.link}` : ''}`;
}

// ── o ciclo ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ResumoDaMencao {
  unidades: number;
  lidas: number;
  /** menções sem resposta vistas */
  abertas: number;
  /** devidas que o SECO só anotou */
  simuladas: number;
  /** WhatsApp que saíram (ligado) */
  zaps: number;
  /** notas que saíram (ligado) */
  notas: number;
  barrados: Record<string, number>;
  saidas: number;
  falhas: number;
  noTeto: number;
}
const resumoVazio = (): ResumoDaMencao => ({ unidades: 0, lidas: 0, abertas: 0, simuladas: 0, zaps: 0, notas: 0, barrados: {}, saidas: 0, falhas: 0, noTeto: 0 });

const msgDoErro = (e: unknown): string => String(e instanceof Error ? e.message : e).slice(0, 200);
const statusDoErro = (e: unknown): number | undefined => {
  const s = (e as { status?: number } | null)?.status;
  return typeof s === 'number' ? s : undefined;
};
const contar = (r: Record<string, number>, k: string) => void (r[k] = (r[k] ?? 0) + 1);
const LIMITE_DA_MEMORIA = 20_000;

const assinatura = (raw: any): string =>
  [raw?.last_non_activity_message?.id ?? '', raw?.status ?? '', raw?.last_activity_at ?? ''].join('|');

interface Alvo {
  u: UnidadeDaMencao;
  ctx: ContextoChatwoot;
  conta: number;
  caixa: number;
}

interface Ctx {
  deps: { armazem: ArmazemDaMencao; mundo: MundoDaMencao; memoria: MemoriaDaMencao };
  resumo: ResumoDaMencao;
}

const nomeDaRegra = (a: Alvo, base: string): string => `${base}${a.u.modo === 'seco' ? SUFIXO_SECO : ''}`;
const chaveDaMemoria = (a: Alvo, id: number, base: string, chave: string): string => `${a.caixa}|${id}|${nomeDaRegra(a, base)}|${chave}`;

async function registrar(c: Ctx, a: Alvo, conversationId: number, base: string, chave: string, texto: string): Promise<boolean> {
  const novo = await c.deps.armazem.registrar({ caixa: a.caixa, conversationId, regra: nomeDaRegra(a, base), chave, modo: a.u.modo, texto: texto.slice(0, 1000) });
  const t = c.deps.memoria.tratados;
  if (t.size > LIMITE_DA_MEMORIA) t.clear();
  t.add(chaveDaMemoria(a, conversationId, base, chave));
  return novo;
}
const jaTratado = (c: Ctx, a: Alvo, id: number, base: string, chave: string): boolean => c.deps.memoria.tratados.has(chaveDaMemoria(a, id, base, chave));
async function desfazer(c: Ctx, a: Alvo, id: number, base: string, chave: string): Promise<void> {
  await c.deps.armazem.desfazer({ caixa: a.caixa, conversationId: id, regra: nomeDaRegra(a, base), chave }).catch(() => undefined);
  c.deps.memoria.tratados.delete(chaveDaMemoria(a, id, base, chave));
}

const linkDaConversa = (a: Alvo, id: number): string => (a.ctx.conta ? `${a.ctx.conta.url}/app/accounts/${a.conta}/conversations/${id}` : '');

const abertaOuPendente = (status: unknown): boolean => status === 'open' || status === 'pending';

/** Uma menção vencida: relê a conversa, confere tudo e age (ou, no seco, só anota). */
async function tratarMencao(c: Ctx, a: Alvo, conversaId: number, m: Mencao, minutos: number): Promise<void> {
  const { mundo, armazem } = c.deps;
  const chave = `m${m.nota}`;
  const rZap = jaTratado(c, a, conversaId, REGRA_ZAP, chave);
  const rNota = jaTratado(c, a, conversaId, REGRA_NOTA, chave);
  // sem número nem grupo só a nota existe: com ela feita a menção está resolvida (não relê a conversa a cada varredura por um WhatsApp que não há)
  const semDestinoResolvido = rNota && jaTratado(c, a, conversaId, 'sem-destino', chave);
  if (a.u.modo === 'seco' ? rZap : (rZap && rNota) || semDestinoResolvido) return;
  const agora = mundo.agora();
  const janela = janelaDeEnvio(mundo.env ?? process.env);
  if (!dentroDaJanela(agora, a.u.fuso, janela)) {
    contar(c.resumo.barrados, 'fora de 8h–20h');
    return;
  }
  // RELÊ: a pessoa pode ter respondido, ou a conversa foi resolvida, entre a listagem e agora
  const [raw, msgs] = await Promise.all([mundo.conversa(a.ctx, conversaId), mundo.mensagens(a.ctx, conversaId)]);
  if (!abertaOuPendente(raw?.status)) {
    contar(c.resumo.barrados, 'conversa não está mais aberta');
    return;
  }
  if (!semResposta(msgs).some((x) => x.nota === m.nota && x.usuario === m.usuario)) {
    contar(c.resumo.barrados, 'a pessoa já respondeu');
    return;
  }
  const lida = conversaLidaDoChatwoot(raw);
  const z = await armazem.numeroDoAgente(a.conta, m.usuario);
  const nomeCompleto = z?.nome || m.nome || 'atendente';
  const primeiroNome = nomeCompleto.trim().split(/\s+/)[0]!.replace(/[\[\]()]/g, '') || 'atendente';
  const destino = z?.telefone ?? a.u.grupo ?? null;
  const paraQuem = z?.telefone ? 'a pessoa' : a.u.grupo ? 'o grupo' : null;
  const texto = textoDaMencao({ unidade: a.u.nome, primeiroNome, minutos, paciente: primeiroNomeSeguro(lida?.nome), link: linkDaConversa(a, conversaId) });

  if (a.u.modo === 'seco') {
    if (!(await registrar(c, a, conversaId, REGRA_ZAP, chave, `mandaria: WhatsApp ${paraQuem ? `para ${paraQuem}` : 'NÃO (sem número nem grupo)'} + nota com @${primeiroNome} (há ${haQuanto(minutos)})`))) return;
    c.resumo.simuladas++;
    logger.info({ unit: a.u.slug, conversa: conversaId, usuario: m.usuario, minutos, whatsapp: paraQuem }, `${ID_MENCAO}: SECO — mandaria o aviso de menção esquecida (nada foi enviado)`);
    return;
  }

  // o WhatsApp (a razão de ser do aviso)
  if (destino && !rZap) {
    if (c.resumo.saidas + 1 > MAX_SAIDAS_POR_CICLO) c.resumo.noTeto++;
    else if (await registrar(c, a, conversaId, REGRA_ZAP, chave, `WhatsApp para ${paraQuem}`)) {
      c.resumo.saidas++;
      const r: ResultadoDoEnvio = await mundo.zap(destino, texto);
      if (r === 'ok') c.resumo.zaps++;
      else {
        c.resumo.falhas++;
        if (r === 'incerto') logger.warn({ unit: a.u.slug, conversa: conversaId }, `${ID_MENCAO}: WhatsApp sem resposta (pode ter saído) — não repito`);
        else {
          // recusado (não saiu): desfaz e tenta UMA vez de novo; a 2ª recusa fecha a conta
          const primeira = await armazem.registrar({ caixa: a.caixa, conversationId: conversaId, regra: `${REGRA_ZAP}-recusa`, chave, modo: a.u.modo, texto: 'WhatsApp recusado ou Evolution fora do ar (1 nova tentativa permitida)' });
          if (primeira) await desfazer(c, a, conversaId, REGRA_ZAP, chave);
          else logger.warn({ unit: a.u.slug, conversa: conversaId }, `${ID_MENCAO}: WhatsApp recusado pela 2ª vez — desisto deste aviso`);
        }
      }
    }
  } else if (!destino) {
    contar(c.resumo.barrados, 'sem número da pessoa nem grupo (só a nota)');
    c.deps.memoria.tratados.add(chaveDaMemoria(a, conversaId, 'sem-destino', chave));
  }

  // a nota privada com @menção de novo
  if (!rNota) {
    if (c.resumo.saidas + 1 > MAX_SAIDAS_POR_CICLO) c.resumo.noTeto++;
    else if (await registrar(c, a, conversaId, REGRA_NOTA, chave, `nota com @${primeiroNome}`)) {
      c.resumo.saidas++;
      try {
        await mundo.nota(a.ctx, conversaId, notaComMencao({ id: m.usuario, nome: nomeCompleto }, `você foi marcada há ${haQuanto(minutos)} e ${TRECHO_DA_NOTA}.`));
        c.resumo.notas++;
      } catch (err) {
        c.resumo.falhas++;
        const s = statusDoErro(err);
        if (s !== undefined && s >= 400 && s < 500) await desfazer(c, a, conversaId, REGRA_NOTA, chave); // recusa do CRM: não saiu (tenta de novo no ciclo seguinte)
        logger.warn({ unit: a.u.slug, conversa: conversaId, status: s, err: msgDoErro(err) }, `${ID_MENCAO}: não consegui deixar a nota com menção`);
      }
    }
  }
}

export async function rodarCicloDaMencao(deps: { armazem: ArmazemDaMencao; mundo: MundoDaMencao; memoria: MemoriaDaMencao }): Promise<ResumoDaMencao> {
  const { mundo, memoria } = deps;
  const resumo = resumoVazio();
  const c: Ctx = { deps, resumo };
  const janela = janelaDeEnvio(mundo.env ?? process.env);
  for (const u of await mundo.unidades()) {
    if (u.modo === 'desligado') continue;
    if (!u.ctx?.conta) {
      logger.warn({ unit: u.slug }, `${ID_MENCAO}: a unidade não tem conta válida no CRM — pulo`);
      continue;
    }
    resumo.unidades++;
    for (const caixa of u.caixas) {
      const a: Alvo = { u, ctx: u.ctx, conta: u.ctx.conta.conta, caixa: caixa.id };
      let lista: any[];
      try {
        lista = await mundo.listar(a.ctx, caixa.id, Math.floor(recuarMinutosUteis(mundo.agora(), VALE_ATE_MINUTOS, u.fuso, janela).getTime() / 1000));
      } catch (err) {
        logger.warn({ unit: u.slug, caixa: caixa.id, err: msgDoErro(err) }, `${ID_MENCAO}: não consegui listar as conversas — tento no próximo ciclo`);
        resumo.falhas++;
        continue;
      }
      for (const raw of lista) {
        if (resumo.saidas >= MAX_SAIDAS_POR_CICLO) {
          resumo.noTeto++;
          break;
        }
        resumo.lidas++;
        try {
          const id = Number(raw?.id);
          if (!Number.isInteger(id) || id <= 0 || !abertaOuPendente(raw?.status)) continue;
          const chave = `${caixa.id}:${id}`;
          const sig = assinatura(raw);
          let guardada = memoria.conversas.get(chave);
          if (!guardada || guardada.assinatura !== sig) {
            guardada = { assinatura: sig, mencoes: semResposta(await mundo.mensagens(a.ctx, id)) };
            if (memoria.conversas.size > 4000) memoria.conversas.clear();
            memoria.conversas.set(chave, guardada);
          }
          for (const m of guardada.mencoes) {
            resumo.abertas++;
            const agora = mundo.agora();
            const minutos = minutosUteis(new Date(m.em), agora, u.fuso, janela);
            if (minutos < MINUTOS_ATE_AVISAR) continue;
            if (minutos > VALE_ATE_MINUTOS) {
              contar(resumo.barrados, 'menção velha demais');
              continue;
            }
            const antes = resumo.saidas;
            await tratarMencao(c, a, id, m, minutos);
            if (resumo.saidas > antes) await mundo.pausa(150);
          }
        } catch (err) {
          resumo.falhas++;
          logger.warn({ unit: u.slug, caixa: caixa.id, err: msgDoErro(err) }, `${ID_MENCAO}: falhou numa conversa — sigo com as outras`);
        }
      }
    }
  }
  if (resumo.noTeto) logger.warn({ saidas: resumo.saidas, teto: MAX_SAIDAS_POR_CICLO }, `${ID_MENCAO}: teto de saídas do ciclo atingido — o resto fica para o próximo`);
  if (resumo.simuladas || resumo.zaps || resumo.notas || resumo.falhas) logger.info(resumo, `${ID_MENCAO}: ciclo`);
  return resumo;
}
