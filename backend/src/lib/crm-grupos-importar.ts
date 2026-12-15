/**
 * A IMPORTAÇÃO de um grupo recém-escolhido: os últimos 7 dias de mensagens, lidos da Evolution (`/chat/findMessages`, SÓ LEITURA) e gravados em `crm_grupo_mensagens`.
 *
 *  - «uma vez só»: a primeira vez traz 7 dias. Quem decide é `importadoEm` do grupo (NÃO haver mensagem guardada: o webhook pode ter gravado uma antes). Religar um grupo que já foi importado só COMPLETA o que faltou desde a
 *    última mensagem guardada (nunca mais que 7 dias para trás). Importação que falhou deixa `importadoEm` vazio e é REFEITA sozinha (`iniciarImportacoesPendentes`, a cada 10 min) ou ao salvar de novo na tela.
 *  - Idempotente: o id da mensagem no WhatsApp é a chave, então rodar de novo (ou o webhook chegando no meio) não duplica.
 *  - Um grupo por vez e nunca dois ao mesmo tempo para o mesmo grupo; no máximo 2.000 mensagens (25 páginas de 100); se cortar, o log diz `truncado`.
 *  - Mensagem importada NÃO conta como não lida (o instante de «ligado» é anterior à importação; ver `naoLidas` no banco).
 */
import { logger } from './logger.js';
import { bancoDosGrupos, type BancoDosGrupos } from './crm-grupos-banco.js';
import { normalizarMensagem, type MensagemDeGrupo } from './crm-grupos-mensagem.js';
import { evolutionDaUnidade } from './crm-grupos-chave.js';
import { clienteDaEvolution, type ClienteDaEvolution } from './crm-grupos-evolution.js';
import { filaDeFotos, unidadesComGrupos } from './crm-grupos-fotos.js';

export const DIAS_DA_IMPORTACAO = 7;
const emAndamento = new Set<string>();

export interface ResultadoDaImportacao {
  estado: 'ok' | 'ja-andando' | 'falhou';
  lidas: number;
  novas: number;
  truncado: boolean;
}

export async function importarGrupo(o: { conta: number; unidade: string; jid: string }, deps: { banco: BancoDosGrupos; evolution: ClienteDaEvolution; agora(): number; pedirFoto?(conta: number, unidade: string, chave: string): void }): Promise<ResultadoDaImportacao> {
  const chave = `${o.conta}|${o.unidade}|${o.jid}`;
  if (emAndamento.has(chave)) return { estado: 'ja-andando', lidas: 0, novas: 0, truncado: false };
  emAndamento.add(chave);
  try {
    const agora = deps.agora();
    const limite = Math.floor((agora - DIAS_DA_IMPORTACAO * 86_400_000) / 1000);
    const grupo = (await deps.banco.grupos(o.conta, o.unidade)).find((g) => g.jid === o.jid);
    const ultima = grupo?.importadoEm ? await deps.banco.ultimaEnviadaEm(o.conta, o.unidade, o.jid) : null;
    // já importado e com mensagem guardada: completa só o que faltou (uma folga de 2 min cobre relógio e ordem); senão, os 7 dias
    const desde = ultima ? Math.max(limite, Math.floor(ultima.getTime() / 1000) - 120) : limite;
    const { registros, truncado } = await deps.evolution.mensagensDoGrupo(o.jid, desde);
    const linhas: MensagemDeGrupo[] = [];
    for (const r of registros) {
      const m = normalizarMensagem(r);
      if (m && m.grupoJid === o.jid) linhas.push(m);
    }
    // da mais velha para a mais nova: a ordem de gravação é a do tempo
    linhas.sort((a, b) => a.enviadaEm.getTime() - b.enviadaEm.getTime());
    let novas = 0;
    for (let i = 0; i < linhas.length; i += 200) novas += await deps.banco.gravarMensagens(o.conta, o.unidade, linhas.slice(i, i + 200));
    await deps.banco.marcarImportado(o.conta, o.unidade, o.jid, new Date(deps.agora()));
    for (const k of new Set(linhas.filter((l) => !l.deMim && l.autorChave && !l.autorChave.startsWith('lid:')).map((l) => l.autorChave!))) deps.pedirFoto?.(o.conta, o.unidade, `p:${k}`);
    logger.info({ conta: o.conta, unidade: o.unidade, lidas: registros.length, novas, truncado }, 'crm-grupos: importação do grupo');
    return { estado: 'ok', lidas: registros.length, novas, truncado };
  } catch (e) {
    logger.warn({ conta: o.conta, unidade: o.unidade, erro: (e as Error)?.name ?? 'Error', status: (e as { status?: number })?.status ?? null }, 'crm-grupos: a importação do grupo falhou');
    return { estado: 'falhou', lidas: 0, novas: 0, truncado: false };
  } finally {
    emAndamento.delete(chave);
  }
}

// ── as importações que ficaram pendentes (a primeira falhou) ─────────────────────────────────────

/** Refaz a importação dos grupos LIGADOS que nunca terminaram uma (`importadoEm` vazio), no máximo `max` por passada. Devolve quantas tentou. */
export async function retomarImportacoes(deps: { env: NodeJS.ProcessEnv; banco: BancoDosGrupos; evolution(slug: string): ClienteDaEvolution | null; agora(): number; pedirFoto?(conta: number, unidade: string, chave: string): void }, max = 2): Promise<number> {
  let feitas = 0;
  for (const { slug, conta } of unidadesComGrupos(deps.env)) {
    const ev = deps.evolution(slug);
    if (!ev) continue;
    for (const g of (await deps.banco.grupos(conta, slug)).filter((x) => x.ligado && !x.importadoEm)) {
      if (feitas >= max) return feitas;
      feitas++;
      await importarGrupo({ conta, unidade: slug, jid: g.jid }, { banco: deps.banco, evolution: ev, agora: deps.agora, pedirFoto: deps.pedirFoto });
    }
  }
  return feitas;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let parado = true;
/** A cada 10 min (a 1ª vez 2 min depois do boot): sem nenhuma unidade com a chave ligada não lê o banco. Nunca lança. */
export function iniciarImportacoesPendentes(): void {
  if (!parado) return;
  parado = false;
  const deps = {
    env: process.env,
    banco: bancoDosGrupos,
    evolution: (slug: string) => {
      const cfg = evolutionDaUnidade(slug);
      return cfg ? clienteDaEvolution(cfg) : null;
    },
    agora: Date.now,
    pedirFoto: (conta: number, unidade: string, chave: string) => filaDeFotos.pedir({ conta, unidade, chave }),
  };
  const laco = async (): Promise<void> => {
    if (parado) return;
    try {
      if (unidadesComGrupos(deps.env).length) await retomarImportacoes(deps);
    } catch (e) {
      logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos: não consegui retomar as importações pendentes');
    }
    if (!parado) {
      timer = setTimeout(laco, 10 * 60_000);
      timer.unref?.();
    }
  };
  timer = setTimeout(laco, 2 * 60_000);
  timer.unref?.();
}
export function pararImportacoesPendentes(): void {
  parado = true;
  if (timer) clearTimeout(timer);
  timer = null;
}
