/**
 * DISJUNTOR DA SESSÃO WEB DO KOMMO, por conta (02/12/2026).
 *
 * Por que existe: a sessão web (cookies `session_id`/`refresh_token`) é o que cria o token de chat para áudio, botões e cartão de chegada.
 * Ela está recusada (HTTP 401) desde 15/09 — última prova boa em `kommo_web_sessions.ultimo_ok`. Em 7 dias isso deu 530 «🔊 Áudio falhou»,
 * 483 «🔘 Botões não saíram» e 15 «🏥 Cartão de chegada não saiu»: a cada resposta a Sofia gerava a voz (TTS pago), subia o arquivo no Drive e SÓ
 * ENTÃO descobria a recusa — mediana de 6,8 s, média de 8,6 s, máximo de 94 s a mais antes de cair para texto. Tudo para um erro que a
 * última tentativa já tinha dado.
 *
 * Como funciona (Nygard, «Release It!»: fail fast + circuit breaker):
 *   - o Kommo recusa a sessão numa conta (401/403) → a conta fica «morta» (`morta_desde`);
 *   - conta morta e sem token de chat válido em cache → áudio, botões e cartão NEM COMEÇAM: texto na hora, sem TTS, sem Drive, sem espera;
 *   - a cada `SESSAO_WEB_REPROVA_MS` UM turno re-testa (barato: uma chamada), e uma sessão renovada de verdade (`kommo_web_sessions.ultimo_ok`
 *     depois do último teste — é o que o script de renovação grava) reabre na mesma hora;
 *   - criar um token com sucesso reabre a conta (`voltou_em`), e é o que fecha o aviso do vigia.
 *
 * Só falha DE VERDADE da sessão (401/403) abre o disjuntor. Timeout, 5xx e rede NÃO: é instabilidade do Kommo, não sessão morta.
 *
 * Esta parte é a decisão (pura) e o acesso ao banco com a dependência injetável, para testar sem banco.
 */
import { prisma } from './prisma.js';

/** Quanto esperar entre dois re-testes de uma conta morta. Barato, mas não precisa ser a cada turno. */
export const SESSAO_WEB_REPROVA_MS = Number(process.env.SESSAO_WEB_REPROVA_MS) || 3 * 60 * 60_000;

/** O texto que fica no rastro quando o áudio/botões/cartão nem foram tentados. */
export const PASSO_SESSAO_MORTA = '🔌 Sessão web do Kommo morta nesta conta — mandei texto direto';

/** Status do Kommo que significam «esta sessão não vale aqui». Os outros (5xx, timeout, rede) são instabilidade e não abrem o disjuntor. */
export function ehRecusaDeSessao(status: number | undefined): boolean {
  return status === 401 || status === 403;
}

export interface LinhaDoFreio {
  unitId: string;
  slug: string;
  mortaDesde: Date | null;
  ultimoTesteEm: Date | null;
  voltouEm: Date | null;
  ultimoErro: string | null;
}

export type DecisaoDoFreio = 'liberar' | 'reprovar' | 'bloquear';

/**
 * `liberar`  → conta viva (ou nunca recusada): tenta normalmente;
 * `reprovar` → conta morta, mas é hora de UMA tentativa (passou a espera, ou a sessão foi renovada depois do último teste);
 * `bloquear` → conta morta e testada há pouco: não tenta.
 */
export function decidirFreio(
  linha: Pick<LinhaDoFreio, 'mortaDesde' | 'ultimoTesteEm'> | null,
  agora: Date,
  sessaoRenovadaEm: Date | null,
  reprovaMs: number = SESSAO_WEB_REPROVA_MS,
): DecisaoDoFreio {
  if (!linha || !linha.mortaDesde) return 'liberar';
  const teste = linha.ultimoTesteEm;
  if (!teste) return 'reprovar';
  if (agora.getTime() - teste.getTime() >= reprovaMs) return 'reprovar';
  if (sessaoRenovadaEm && sessaoRenovadaEm.getTime() > teste.getTime()) return 'reprovar';
  return 'bloquear';
}

export interface DepsDoFreio {
  ler(unitId: string): Promise<LinhaDoFreio | null>;
  /** quando a sessão web foi provada boa pela última vez (`kommo_web_sessions.ultimo_ok`) */
  sessaoRenovadaEm(): Promise<Date | null>;
  /** reserva o re-teste: só UM chamador ganha (compara o `ultimo_teste_em` que leu). Devolve true se ganhou. */
  reservarTeste(unitId: string, testeAnterior: Date | null, agora: Date): Promise<boolean>;
  gravarMorta(unit: { id: string; slug: string }, erro: string, agora: Date): Promise<void>;
  gravarViva(unitId: string, agora: Date): Promise<void>;
  /** o re-teste não chegou a uma resposta do Kommo (timeout, 5xx): devolve a vez, para a conta não ficar 3 h sem tentar à toa */
  devolverVez(unitId: string): Promise<void>;
  listarMortas(): Promise<LinhaDoFreio[]>;
}

export const DEPS_DO_FREIO: DepsDoFreio = {
  async ler(unitId) {
    const r = await prisma.kommoSessaoWebConta.findUnique({ where: { unitId } });
    return r ? { unitId: r.unitId, slug: r.slug, mortaDesde: r.mortaDesde, ultimoTesteEm: r.ultimoTesteEm, voltouEm: r.voltouEm, ultimoErro: r.ultimoErro } : null;
  },
  async sessaoRenovadaEm() {
    const s = await prisma.kommoWebSession.findUnique({ where: { id: 'default' }, select: { ultimoOk: true } });
    return s?.ultimoOk ?? null;
  },
  async reservarTeste(unitId, testeAnterior, agora) {
    const r = await prisma.kommoSessaoWebConta.updateMany({
      where: { unitId, mortaDesde: { not: null }, ultimoTesteEm: testeAnterior },
      data: { ultimoTesteEm: agora },
    });
    return r.count === 1;
  },
  async gravarMorta(unit, erro, agora) {
    // Numa transação só (a linha fica travada até o fim): `morta_desde` não é zerado por um re-teste que falha de novo
    // e o `gravarViva` de outro turno não se intercala entre os dois comandos. (Sem SQL cru: o banco roda em America/Sao_Paulo e as datas do Prisma são UTC.)
    await prisma.$transaction(async (tx) => {
      await tx.kommoSessaoWebConta.upsert({
        where: { unitId: unit.id },
        create: { unitId: unit.id, slug: unit.slug, mortaDesde: agora, ultimoErro: erro.slice(0, 200), ultimoTesteEm: agora },
        update: { slug: unit.slug, ultimoErro: erro.slice(0, 200), ultimoTesteEm: agora },
      });
      await tx.kommoSessaoWebConta.updateMany({ where: { unitId: unit.id, mortaDesde: null }, data: { mortaDesde: agora } });
    });
  },
  async gravarViva(unitId, agora) {
    await prisma.kommoSessaoWebConta.updateMany({ where: { unitId, mortaDesde: { not: null } }, data: { mortaDesde: null, voltouEm: agora, ultimoErro: null } });
  },
  async devolverVez(unitId) {
    await prisma.kommoSessaoWebConta.updateMany({ where: { unitId, mortaDesde: { not: null } }, data: { ultimoTesteEm: null } });
  },
  async listarMortas() {
    const rs = await prisma.kommoSessaoWebConta.findMany({ where: { mortaDesde: { not: null } }, orderBy: { slug: 'asc' } });
    return rs.map((r) => ({ unitId: r.unitId, slug: r.slug, mortaDesde: r.mortaDesde, ultimoTesteEm: r.ultimoTesteEm, voltouEm: r.voltouEm, ultimoErro: r.ultimoErro }));
  },
};

/**
 * Só LEITURA, sem reservar nada: o áudio/botão/cartão pergunta antes de gastar voz e Drive. `true` = nem tente. Qualquer falha do banco
 * vira «tenta» (abre o disjuntor às cegas seria pior que o comportamento de hoje).
 */
export async function contaComSessaoMorta(unit: { id: string }, agora: Date = new Date(), deps: DepsDoFreio = DEPS_DO_FREIO): Promise<boolean> {
  try {
    const linha = await deps.ler(unit.id);
    if (!linha?.mortaDesde) return false;
    return decidirFreio(linha, agora, await deps.sessaoRenovadaEm()) === 'bloquear';
  } catch {
    return false;
  }
}

/**
 * Chamado antes de CRIAR um token de chat (quando não há um válido). `true` = pode chamar o Kommo agora; `false` = disjuntor aberto.
 * Em `reprovar` só um chamador ganha a vez (os outros seguem bloqueados até o teste dele terminar).
 */
export async function liberarCriacaoDeToken(unit: { id: string }, agora: Date = new Date(), deps: DepsDoFreio = DEPS_DO_FREIO): Promise<boolean> {
  let linha: LinhaDoFreio | null;
  try {
    linha = await deps.ler(unit.id);
    const d = decidirFreio(linha, agora, linha?.mortaDesde ? await deps.sessaoRenovadaEm() : null);
    if (d === 'liberar') return true;
    if (d === 'bloquear') return false;
  } catch {
    return true;
  }
  try {
    return await deps.reservarTeste(unit.id, linha?.ultimoTesteEm ?? null, agora);
  } catch {
    return true;
  }
}

/** O Kommo recusou a sessão nesta conta. Nunca lança: o disjuntor não pode derrubar a resposta ao paciente. */
export async function registrarSessaoMorta(unit: { id: string; slug: string }, status: number | undefined, agora: Date = new Date(), deps: DepsDoFreio = DEPS_DO_FREIO): Promise<void> {
  try {
    await deps.gravarMorta(unit, `HTTP ${status ?? '?'}`, agora);
  } catch {
    /* o disjuntor é ajuda; sem banco, tudo segue como antes */
  }
}

/** Um token de chat foi criado: a sessão vale nesta conta. */
export async function registrarSessaoViva(unit: { id: string }, agora: Date = new Date(), deps: DepsDoFreio = DEPS_DO_FREIO): Promise<void> {
  try {
    await deps.gravarViva(unit.id, agora);
  } catch {
    /* idem */
  }
}

/** O re-teste não teve resposta do Kommo (timeout, 5xx): devolve a vez. Nunca lança. */
export async function devolverVezDoTeste(unit: { id: string }, deps: DepsDoFreio = DEPS_DO_FREIO): Promise<void> {
  try {
    await deps.devolverVez(unit.id);
  } catch {
    /* idem */
  }
}

/** Ids das contas hoje marcadas «mortas» (para o guardião re-testar todas, tenham tráfego ou não). Banco fora = lista vazia. */
export async function contasMortas(deps: DepsDoFreio = DEPS_DO_FREIO): Promise<string[]> {
  try {
    return (await deps.listarMortas()).map((l) => l.unitId);
  } catch {
    return [];
  }
}
