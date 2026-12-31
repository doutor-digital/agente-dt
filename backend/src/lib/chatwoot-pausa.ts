/**
 * Pausa da IA por conversa no Chatwoot (pedido do João, 13/11/2026): "quando pausar a IA, assumir o atendimento; após mandar msg
 * fora do Chatwoot, pause a IA também".
 *
 * Antes, a Sofia só ficava calada enquanto a ÚLTIMA mensagem era da equipe: se o paciente respondesse de novo, ela voltava a falar
 * por cima da atendente. Agora a pausa PERSISTE (etiqueta `ia-pausada` na conversa) até alguém reativar ou a conversa ser resolvida.
 *
 * Pausa sozinha quando:
 *  - uma PESSOA manda mensagem pública pelo Chatwoot (usuário que não é o robô — o usuário 2, por onde saem Sofia e régua) →
 *    pausa e a conversa passa a ser de quem respondeu ("assumir o atendimento");
 *  - sai mensagem pelo CELULAR (coexistência do WhatsApp oficial: o Chatwoot grava o eco como saída sem remetente, com
 *    `content_attributes.external_echo`; na caixa antiga do Evolution, o usuário 7 "📱 Celular da unidade") → pausa, sem mudar quem atende.
 * Volta sozinha quando a conversa é RESOLVIDA — o status virando «resolvida», não a conversa já resolvida que ganhou a pausa (a próxima conversa do paciente começa com a IA ativa).
 * Nada vai ao paciente: só etiqueta, atribuição, atributos e uma nota privada.
 */
import { fichaEmTratamento, motivoDePaciente } from './chatwoot-paciente-em-tratamento.js';
import { logger } from './logger.js';
import { chamar, type ContextoChatwoot, type SessaoDoChatwoot } from '../mcp-remoto/chatwoot.js';
import { caixasDaAutomacao, ehUsuarioCelular, sofiaSoEquipeNaCaixa } from './chatwoot-unidades.js';
import { ehMensagemDeEspera } from './crm-demora/marca.js';
import { regraDaEquipe } from './equipe-entrou.js';

export const ETIQUETA_PAUSA = 'ia-pausada';
/** Atributo da conversa que a pausa grava (quem pausou): enquanto existir, a conversa ESTÁ pausada, mesmo que a etiqueta tenha sido desfeita por outra gravação. */
export const ATRIBUTO_PAUSADA_POR = 'ia_pausada_por';
/** O usuário "Conector Claude": por ele saem a Sofia e a régua. Mensagem dele NÃO pausa. */
export const USUARIO_ROBO = 2;

/**
 * Os usuários que são ROBÔ nesta conta: o 2 de sempre e o conector que o Chatwoot disser (uma clínica de conta própria tem outro id: 61 em Imperatriz, 22 no Trauma).
 * A leitura do `/api/v1/profile` (fora do caminho da conta, 5 s no máximo) é guardada UMA vez por conta: o sucesso por 1 h; a FALHA por 5 min (um ciclo), seguindo com
 * o conjunto padrão — nunca uma chamada por conversa/mensagem. A chave leva a conta e o token (conta própria por clínica). Usada pela régua e pela pausa.
 */
const conectoresPorConta = new Map<string, { id: number | null; ate: number }>();
const DURACAO_DO_CONECTOR_MS = 3600_000;
const DURACAO_DA_FALHA_DO_CONECTOR_MS = 5 * 60_000;
export const _esquecerConectores = (): void => conectoresPorConta.clear();
export async function robosDaConta(ctx: ContextoChatwoot, agora: number = Date.now()): Promise<ReadonlySet<number>> {
  const robos = new Set<number>([USUARIO_ROBO]);
  const conta = ctx.conta;
  if (!conta) return robos;
  const k = `${conta.url}|${conta.conta}|${conta.token}`;
  let g = conectoresPorConta.get(k);
  if (!g || g.ate < agora) {
    let id: number | null = null;
    try {
      const r = await ctx.fetch(`${conta.url}/api/v1/profile`, { headers: { api_access_token: conta.token, Accept: 'application/json' }, signal: AbortSignal.timeout(5_000) });
      const n = r.ok ? Number(((await r.json().catch(() => null)) as { id?: unknown } | null)?.id) : NaN;
      id = Number.isInteger(n) && n > 0 ? n : null;
    } catch {
      id = null;
    }
    g = { id, ate: agora + (id === null ? DURACAO_DA_FALHA_DO_CONECTOR_MS : DURACAO_DO_CONECTOR_MS) };
    conectoresPorConta.set(k, g);
  }
  if (g.id !== null) robos.add(g.id);
  return robos;
}
export const NOTA_PAUSA = '⏸ IA pausada nesta conversa';
export const NOTA_REATIVADA = '▶ IA reativada nesta conversa';
export const NOTA_SEGUE_PAUSADA = '⏸ A conversa foi resolvida, mas a IA segue pausada: este contato já é paciente (tratamento/avaliação) — a equipe segue com ele.';
export const NOTA_SEGUE_PAUSADA_ANUNCIO = '⏸ O paciente chegou por um anúncio novo, mas a IA segue pausada: este contato já é paciente (tratamento/avaliação) — a equipe segue com ele.';

export type AutorDaPausa = { tipo: 'pessoa'; id: number; nome: string } | { tipo: 'celular' };

export interface EventoDePausa {
  conversa: number;
  slug: string;
  autor: AutorDaPausa;
  /** só no eco do WhatsApp do celular (`external_echo`): o que `chatwoot-eco-automatico.ts` precisa para separar a mensagem automática da resposta de gente */
  eco?: { caixa: number; mensagem: number | null; texto: string };
}

const numero = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export interface OpcoesDaPausa {
  /**
   * Sem as notas privadas «IA pausada» / «IA reativada». É o que a caixa «Sofia só equipe» pede: ali a Sofia nunca responde, e a nota diria à equipe que ela parou (ou voltou) quando não há o que parar nem o que voltar.
   * SÓ a nota some. A etiqueta `ia-pausada`, os atributos de quem/quando e a atribuição ficam como em qualquer caixa, porque OUTRAS automações leem isso: a régua não manda rotina a quem a equipe assumiu
   * (`pausadaPelaEquipe`, chatwoot-regua.ts), o rodízio e o convite ao WhatsApp pulam conversa pausada, e a demora avisa o nome de quem é o responsável (`meta.assignee`).
   */
  semNota?: boolean;
  /** A clínica está na regra «a equipe entrou: a Sofia fica desligada»: resolver a conversa NÃO devolve; a nota da pausa diz como devolver (botão ou anúncio novo). */
  ficaAteDevolver?: boolean;
  /** Por que a IA volta quando NÃO é a conversa resolvida (ex.: «o paciente chegou por um anúncio novo»): vai na nota e muda o aviso de quem segue pausado. */
  motivo?: string;
}

/** O aviso do Chatwoot (mensagem da equipe ou conversa resolvida) é de uma caixa «Sofia só equipe»? Então a pausa/volta dele não escreve nota (`OpcoesDaPausa.semNota`). */
export function opcoesDaPausaDoAviso(corpo: any): OpcoesDaPausa {
  const caixa = numero(corpo?.conversation?.inbox_id ?? corpo?.inbox?.id ?? corpo?.inbox_id);
  return caixa !== null && sofiaSoEquipeNaCaixa(caixa) ? { semNota: true } : {};
}

/** `message_created` de saída feita por gente (Chatwoot ou celular), pública, numa caixa do mapa → pausa; senão null. */
// o pausar/reativar acompanha a SOFIA: vale nas caixas em que ela atende (`chatwoot-ia`), e nas outras nem se pausa o que ela nunca falou
export function eventoDePausa(corpo: any, caixas: Readonly<Record<number, string>> = caixasDaAutomacao('chatwoot-ia')): EventoDePausa | null {
  if (corpo?.event !== 'message_created') return null;
  const tipo = corpo?.message_type;
  if (!(tipo === 'outgoing' || tipo === 1)) return null;
  if (corpo?.private === true) return null;
  // a nossa mensagem de «recebemos sua mensagem» (crm-demora) não é a equipe respondendo: nunca pausa a Sofia nem tira o «sofia-atendendo»,
  // venha de qual usuário vier (o conector de outra conta pode não ser o usuário 2)
  if (ehMensagemDeEspera(corpo)) return null;
  const conversa = numero(corpo?.conversation?.id);
  const caixa = numero(corpo?.conversation?.inbox_id ?? corpo?.inbox?.id);
  const slug = caixa ? caixas[caixa] : undefined;
  if (!conversa || !slug) return null;
  const atributos = corpo?.content_attributes && typeof corpo.content_attributes === 'object' ? corpo.content_attributes : {};
  if (atributos.external_echo === true || atributos.external_echo === 'true') {
    return { conversa, slug, autor: { tipo: 'celular' }, eco: { caixa: caixa!, mensagem: numero(corpo?.id), texto: typeof corpo?.content === 'string' ? corpo.content : '' } };
  }
  const sender = corpo?.sender ?? {};
  const id = numero(sender.id);
  const ehUsuario = String(sender.type ?? '').toLowerCase() === 'user';
  if (!ehUsuario || !id || id === USUARIO_ROBO) return null;
  if (ehUsuarioCelular(id, slug)) return { conversa, slug, autor: { tipo: 'celular' } };
  return { conversa, slug, autor: { tipo: 'pessoa', id, nome: String(sender.name ?? '').trim() || `usuário ${id}` } };
}

/**
 * O aviso diz que o STATUS da conversa acabou de virar «resolvida»? O Chatwoot manda `conversation_updated` a cada alteração (etiqueta, atributo,
 * atribuição) e o corpo traz o status ATUAL: uma conversa que JÁ estava resolvida e ganhou a etiqueta `ia-pausada` chega como «resolved + ia-pausada»,
 * idêntica à de quem acabou de ser resolvida. O que as separa é `changed_attributes` (`[{status:{previous_value,current_value}}]`, nulo quando só
 * etiqueta/atributo mudou) — ou o evento `conversation_status_changed`, que só existe quando o status mudou.
 */
export function virouResolvida(corpo: any): boolean {
  if (String(corpo?.status ?? '') !== 'resolved') return false;
  if (corpo?.event === 'conversation_status_changed') return true;
  const mudancas: unknown[] = Array.isArray(corpo?.changed_attributes) ? corpo.changed_attributes : corpo?.changed_attributes && typeof corpo.changed_attributes === 'object' ? [corpo.changed_attributes] : [];
  return mudancas.some((m) => {
    const st = (m as any)?.status;
    return String(st?.current_value ?? '') === 'resolved' && String(st?.previous_value ?? '') !== 'resolved';
  });
}

/**
 * Conversa que ACABOU de ser resolvida e ainda está pausada, numa caixa do mapa → reativar; senão null.
 * Resolvida ANTES e pausada agora (a equipe respondeu pelo celular numa conversa encerrada por inatividade) NÃO reativa: a pausa é de agora.
 * Incidente de 30/11/2026 (conversa 104): a pausa gravava a etiqueta, o aviso «resolved + ia-pausada» voltava, a pausa era desfeita no mesmo segundo
 * (duas vezes: etiqueta e atributo) e a Sofia atendeu paciente com a sessão marcada.
 */
export function eventoDeReativacao(corpo: any, caixas: Readonly<Record<number, string>> = caixasDaAutomacao('chatwoot-ia')): { conversa: number } | null {
  if (corpo?.event !== 'conversation_updated' && corpo?.event !== 'conversation_status_changed') return null;
  if (!virouResolvida(corpo)) return null;
  const conversa = numero(corpo?.id);
  const caixa = numero(corpo?.inbox_id);
  if (!conversa || !caixa || !caixas[caixa]) return null;
  const etiquetas: unknown[] = Array.isArray(corpo?.labels) ? corpo.labels : [];
  return etiquetas.some((e) => String(e) === ETIQUETA_PAUSA) ? { conversa } : null;
}

export interface ConversaDaPausa {
  etiquetas: string[];
  atendente: number | null;
  attrs: Record<string, unknown>;
  /** status da conversa no Chatwoot (`open`, `resolved`…): a volta sozinha da pausa só acontece quando ele MUDA para `resolved` */
  status?: string | null;
  /**
   * Já é paciente (funil de tratamento, «Fechou»/«Compareceu» ou a ficha do contato em tratamento — chatwoot-paciente-em-tratamento.ts): resolver a conversa
   * NÃO devolve à Sofia (incidente da conversa 2842, 13/12/2026).
   */
  emTratamento?: boolean;
  /** o contato da conversa (`meta.sender.id`): a pausa que veio do CONTATO (chatwoot-pausa-do-contato.ts) só acaba no «Devolver para a Sofia» */
  contatoId?: number;
}

/** Chave de emergência da pausa herdada do contato: `CHATWOOT_PAUSA_DO_CONTATO=0` desliga (ligada por padrão). */
export const pausaDoContatoLigada = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_PAUSA_DO_CONTATO ?? '').trim() !== '0';

export interface PortaDaPausa {
  conversa(id: number): Promise<ConversaDaPausa>;
  etiquetas(id: number, lista: string[]): Promise<void>;
  atribuir(id: number, usuario: number): Promise<void>;
  /** grava os atributos da conversa (o Chatwoot SUBSTITUI o objeto: mandar todos) */
  atributos(id: number, attrs: Record<string, unknown>): Promise<void>;
  nota(id: number, texto: string): Promise<void>;
  /** as etiquetas do CONTATO (`GET contacts/:id/labels`); LANÇA se falhar. Opcional: os testes e quem não trata de contato não precisam. */
  etiquetasDoContato?(contatoId: number): Promise<string[]>;
  /** grava a lista de etiquetas do CONTATO (o Chatwoot substitui a lista); LANÇA se falhar */
  gravarEtiquetasDoContato?(contatoId: number, lista: string[]): Promise<void>;
  agora(): Date;
}

/** A conversa crua do Chatwoot (`GET conversations/:id`) no formato da pausa. Lança 404 se não for uma conversa. */
export function conversaDaPausaDeRaw(raw: any): ConversaDaPausa {
  if (!raw || !numero(raw.id)) throw Object.assign(new Error('conversa não encontrada'), { status: 404 });
  return {
    etiquetas: Array.isArray(raw.labels) ? raw.labels.map(String) : [],
    atendente: numero(raw?.meta?.assignee?.id),
    attrs: raw.custom_attributes && typeof raw.custom_attributes === 'object' ? { ...raw.custom_attributes } : {},
    status: typeof raw.status === 'string' ? raw.status : null,
    ...(numero(raw?.meta?.sender?.id) ? { contatoId: numero(raw.meta.sender.id)! } : {}),
    ...(motivoDePaciente(raw.custom_attributes && typeof raw.custom_attributes === 'object' ? raw.custom_attributes : {}, fichaEmTratamento(raw?.meta?.sender?.custom_attributes)) ? { emTratamento: true } : {}),
  };
}

/** O Chatwoot, com o token da conta (eventos) ou com o login de quem clicou (painel: a atribuição sai no nome dela). */
export function portaDaPausaDoChatwoot(ctx: ContextoChatwoot, sessao: SessaoDoChatwoot | null = null): PortaDaPausa {
  const o = sessao ? { sessao } : {};
  return {
    async conversa(id) {
      return conversaDaPausaDeRaw(await chamar(ctx, 'GET', `conversations/${id}`, o));
    },
    async etiquetas(id, lista) {
      await chamar(ctx, 'POST', `conversations/${id}/labels`, { ...o, corpo: { labels: lista } });
    },
    async atribuir(id, usuario) {
      await chamar(ctx, 'POST', `conversations/${id}/assignments`, { ...o, corpo: { assignee_id: usuario } });
    },
    async atributos(id, attrs) {
      await chamar(ctx, 'POST', `conversations/${id}/custom_attributes`, { ...o, corpo: { custom_attributes: attrs } });
    },
    async nota(id, texto) {
      await chamar(ctx, 'POST', `conversations/${id}/messages`, { ...o, corpo: { content: texto, message_type: 'outgoing', private: true } });
    },
    async etiquetasDoContato(contatoId) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}/labels`, { ...o, origem: 'pausa-do-contato' })) as { payload?: unknown } | null;
      if (!r || !Array.isArray(r.payload)) throw new Error(`não consegui ler as etiquetas do contato ${contatoId}`);
      return r.payload.map(String);
    },
    async gravarEtiquetasDoContato(contatoId, lista) {
      await chamar(ctx, 'POST', `contacts/${contatoId}/labels`, { ...o, corpo: { labels: lista }, origem: 'pausa-do-contato' });
    },
    agora: () => new Date(),
  };
}

const quemFoi = (a: AutorDaPausa) => (a.tipo === 'celular' ? 'respondeu pelo celular' : `${a.nome} assumiu o atendimento`);

/**
 * Pausa a IA na conversa. Já pausada: só garante que a conversa fica com quem respondeu (se foi uma pessoa). Devolve o que fez.
 * Ordem: etiqueta primeiro (é ela que cala a Sofia), depois atributos, atribuição e nota — se algo depois falhar, a IA já está calada.
 */
export async function pausar(conversa: number, autor: AutorDaPausa, p: PortaDaPausa, o: OpcoesDaPausa = {}): Promise<'pausou' | 'ja-pausada'> {
  const c = await p.conversa(conversa);
  const jaPausada = c.etiquetas.includes(ETIQUETA_PAUSA);
  if (!jaPausada) {
    await p.etiquetas(conversa, [...c.etiquetas, ETIQUETA_PAUSA]);
    const por = autor.tipo === 'pessoa' ? autor.nome : 'celular';
    await p.atributos(conversa, { ...c.attrs, [ATRIBUTO_PAUSADA_POR]: por, ia_pausada_em: p.agora().toISOString() }).catch((err) =>
      logger.warn({ err: String(err), conversa }, 'chatwoot-pausa: não consegui gravar quem pausou'),
    );
  }
  if (autor.tipo === 'pessoa' && c.atendente !== autor.id) await p.atribuir(conversa, autor.id);
  if (!jaPausada && !o.semNota) {
    const comoVolta = o.ficaAteDevolver
      ? 'A Sofia não responde aqui até alguém clicar em «Devolver para a Sofia» ou o paciente chegar por um anúncio novo (resolver a conversa não devolve).'
      : 'A Sofia não responde aqui até alguém reativar ou a conversa ser resolvida.';
    await p.nota(conversa, `${NOTA_PAUSA} — ${quemFoi(autor)}. ${comoVolta}`);
  }
  return jaPausada ? 'ja-pausada' : 'pausou';
}

/** reativações em andamento por conversa: o mesmo fim de conversa chega em dois avisos (`conversation_updated` e `conversation_status_changed`) quase juntos */
const reativando = new Map<number, Promise<unknown>>();

/**
 * Tira a pausa. `quem` = nome de quem reativou (painel) ou null (conversa resolvida).
 * Uma de cada vez por conversa: a segunda chamada simultânea espera a primeira, relê a conversa, vê que não está mais pausada e não repete a nota.
 */
export async function reativar(conversa: number, quem: string | null, p: PortaDaPausa, o: OpcoesDaPausa = {}): Promise<'reativou' | 'nao-estava-pausada' | 'segue-pausada'> {
  const antes = reativando.get(conversa) ?? Promise.resolve();
  const minha = antes.catch(() => undefined).then(() => reativarAgora(conversa, quem, p, o));
  reativando.set(conversa, minha);
  try {
    return await minha;
  } finally {
    if (reativando.get(conversa) === minha) reativando.delete(conversa);
  }
}

/** conversa → quando a nota «segue pausada» saiu (o mesmo fim de conversa chega em dois avisos: a nota sai uma vez) */
const avisosSeguePausada = new Map<number, number>();
const NOTA_SEGUE_PAUSADA_MS = 10 * 60_000;

async function reativarAgora(conversa: number, quem: string | null, p: PortaDaPausa, o: OpcoesDaPausa): Promise<'reativou' | 'nao-estava-pausada' | 'segue-pausada'> {
  const c = await p.conversa(conversa);
  if (!c.etiquetas.includes(ETIQUETA_PAUSA)) return 'nao-estava-pausada';
  // conversa RESOLVIDA de quem já é paciente: a pausa fica (a equipe segue com ele). Só a pessoa que clica em «Devolver para a Sofia» (`quem`) tira.
  if (!quem && c.emTratamento) {
    const antes = avisosSeguePausada.get(conversa) ?? 0;
    const agora = p.agora().getTime();
    if (!o.semNota && agora - antes >= NOTA_SEGUE_PAUSADA_MS) {
      avisosSeguePausada.set(conversa, agora);
      if (avisosSeguePausada.size > 5000) avisosSeguePausada.clear();
      await p.nota(conversa, o.motivo ? NOTA_SEGUE_PAUSADA_ANUNCIO : NOTA_SEGUE_PAUSADA).catch(() => undefined);
    }
    return 'segue-pausada';
  }
  // A PAUSA QUE VEIO DO CONTATO (importado do Kommo com `ia-pausada` no contato): só uma PESSOA clicando em «Devolver para a Sofia» a encerra. Resolver a conversa e o
  // anúncio novo (`quem` = null) não devolvem; e o «Devolver» tira a etiqueta do contato TAMBÉM, senão a Sofia a herdaria de novo (chatwoot-pausa-do-contato.ts).
  // A etiqueta do contato sai ANTES da da conversa: se falhar, o erro sobe e a conversa segue pausada (a pessoa tenta de novo).
  if (c.contatoId && p.etiquetasDoContato && pausaDoContatoLigada()) {
    const ehPausa = (e: string) => e.trim().toLowerCase() === ETIQUETA_PAUSA; // a mesma comparação de `herdarPausaDoContato`
    let doContato: string[] | null = null;
    try {
      doContato = await p.etiquetasDoContato(c.contatoId);
    } catch (err) {
      // «Devolver» (uma pessoa): sem saber do contato a volta não seguraria — o erro sobe e a conversa segue pausada (ela tenta de novo).
      // Resolver / anúncio novo: segue como sempre foi; se o contato estiver pausado, a próxima mensagem pausa a conversa de novo (herdarPausaDoContato).
      if (quem !== null) throw err;
      logger.warn({ err: String(err), conversa }, 'chatwoot-pausa: não consegui ler as etiquetas do contato — a conversa é devolvida como antes');
    }
    if (doContato?.some(ehPausa)) {
      if (quem === null) return 'segue-pausada';
      if (!p.gravarEtiquetasDoContato) throw new Error('a porta não sabe gravar as etiquetas do contato');
      await p.gravarEtiquetasDoContato(c.contatoId, doContato.filter((e) => !ehPausa(e)));
    }
  }
  await p.etiquetas(conversa, c.etiquetas.filter((e) => e !== ETIQUETA_PAUSA));
  const { ia_pausada_por: _por, ia_pausada_em: _em, ...resto } = c.attrs;
  await p.atributos(conversa, resto).catch(() => undefined);
  if (o.semNota) return 'reativou';
  await p.nota(conversa, quem ? `${NOTA_REATIVADA} por ${quem}.` : o.motivo ? `${NOTA_REATIVADA}: ${o.motivo}.` : `${NOTA_REATIVADA}: a conversa foi resolvida.`);
  return 'reativou';
}

/**
 * Junta o `aoAchar` do referral (etiqueta `anuncio`, nota, origem) com a volta à Sofia por anúncio novo: a volta roda SÓ na 1ª vez da mensagem (`novo`) e roda MESMO se o `aoAchar`
 * falhar (uma nota que o Chatwoot recusou não pode deixar o paciente do anúncio sem resposta) — e o erro dele segue para quem chamou, como antes.
 */
export function comVoltaPorAnuncio<M, R, Ref>(
  aoAchar: (m: M, ref: Ref, novo: boolean) => Promise<R>,
  devolver: (m: M, ref: Ref) => Promise<unknown>,
): (m: M, ref: Ref, novo: boolean) => Promise<R> {
  return async (m, ref, novo) => {
    let resultado: { ok: true; valor: R } | { ok: false; erro: unknown };
    try {
      resultado = { ok: true, valor: await aoAchar(m, ref, novo) };
    } catch (erro) {
      resultado = { ok: false, erro };
    }
    if (novo) await devolver(m, ref).catch(() => undefined);
    if (!resultado.ok) throw resultado.erro;
    return resultado.valor;
  };
}

/**
 * Regra «a equipe entrou: a Sofia fica desligada» (equipe-entrou.ts), lado do CRM: nesta clínica a conversa RESOLVIDA deixa de devolver à Sofia — a pausa fica até alguém
 * clicar em «Devolver para a Sofia» ou o paciente chegar por um anúncio novo (`reativarPorAnuncioNovo`). Nas clínicas em «como era antes» (e na regra de 24 h, que no
 * CRM não existe) resolver a conversa continua devolvendo. `corpo` = o aviso do Chatwoot; clínica fora do mapa de caixas = não segura nada.
 */
export function resolverFicaComAEquipe(corpo: any, caixas: Readonly<Record<number, string>> = caixasDaAutomacao('chatwoot-ia')): boolean {
  const caixa = numero(corpo?.inbox_id ?? corpo?.conversation?.inbox_id ?? corpo?.inbox?.id);
  const slug = caixa ? caixas[caixa] : undefined;
  return !!slug && regraDaEquipe(slug) === 'fica';
}

/**
 * O paciente chegou por um ANÚNCIO NOVO (referral `ad`) numa conversa pausada: na regra «a equipe entrou: a Sofia fica desligada» a IA volta, com nota. Paciente em tratamento
 * não volta (a mesma trava da conversa resolvida, #773). Só roda no webhook ao vivo, nunca no retroativo (uma mensagem velha não devolve nada). Não lança além do que `reativar` lança.
 */
export async function reativarPorAnuncioNovo(
  a: { conversa: number; slug: string | undefined; tipoDoReferral: string | null | undefined },
  p: PortaDaPausa,
  o: OpcoesDaPausa = {},
): Promise<'reativou' | 'nao-estava-pausada' | 'segue-pausada' | 'fora-da-regra'> {
  if (a.tipoDoReferral !== 'ad' || !a.slug || regraDaEquipe(a.slug) !== 'fica') return 'fora-da-regra';
  return reativar(a.conversa, null, p, { ...o, motivo: 'o paciente chegou por um anúncio novo' });
}

// ── pausa/volta EM LOTE, sem mensagem nenhuma (o script do 0153, antes de ligar a Sofia numa caixa que já tem gente atendendo) ─────────────────────────────

/**
 * Pausa a IA numa conversa EXATAMENTE como `pausar` (etiqueta `ia-pausada` + atributos `ia_pausada_por` e `ia_pausada_em`), mas SEM nota, sem atribuir e sem
 * mensagem de qualquer tipo: só etiqueta e atributos. `por` identifica quem pôs (o script grava um nome fixo, para o desfazer reconhecer o que é dele).
 * Só conversa ABERTA, PENDENTE ou ADIADA (a adiada volta sozinha para «aberta» e a Sofia responderia); já pausada fica como está (quem pausou antes continua sendo o dono da pausa). `simular`: só lê, não grava nada.
 * Lança se, depois de gravar, a etiqueta não está lá (a pausa que não pegou não pode passar por feita).
 */
export async function pausarSemMensagem(conversa: number, por: string, p: PortaDaPausa, opcoes: { simular?: boolean } = {}): Promise<'pausou' | 'ja-pausada' | 'ja-pausada-nossa' | 'ignorada'> {
  const c = await p.conversa(conversa);
  if (c.status !== 'open' && c.status !== 'pending' && c.status !== 'snoozed') return 'ignorada';
  // já pausada: se foi ESTE `por` que pausou (uma rodada anterior que caiu no meio), o script precisa saber para guardar no estado; se foi outra pessoa, não é nossa
  if (c.etiquetas.includes(ETIQUETA_PAUSA)) return c.attrs[ATRIBUTO_PAUSADA_POR] === por ? 'ja-pausada-nossa' : 'ja-pausada';
  if (opcoes.simular) return 'pausou';
  await p.etiquetas(conversa, [...c.etiquetas, ETIQUETA_PAUSA]);
  try {
    await p.atributos(conversa, { ...c.attrs, [ATRIBUTO_PAUSADA_POR]: por, ia_pausada_em: p.agora().toISOString() });
  } catch (err) {
    // etiqueta sem a marca de quem pôs não pode ficar para trás (o desfazer não a reconheceria): tira a etiqueta de volta e devolve o erro
    await p.etiquetas(conversa, c.etiquetas).catch(() => undefined);
    throw err;
  }
  const depois = await p.conversa(conversa);
  if (!depois.etiquetas.includes(ETIQUETA_PAUSA)) throw new Error(`a etiqueta ${ETIQUETA_PAUSA} não ficou na conversa ${conversa}`);
  return 'pausou';
}

/**
 * Desfaz SÓ a pausa que `pausarSemMensagem` pôs com este `por`: se a conversa já não está pausada, ou se a pausa é de outra pessoa/outro motivo (alguém reativou e
 * pausou de novo, ou o atributo mudou), não toca. Sem nota. Devolve o que fez.
 */
export async function despausarSemMensagem(conversa: number, por: string, p: PortaDaPausa): Promise<'reativou' | 'nao-estava-pausada' | 'nao-era-nossa'> {
  const c = await p.conversa(conversa);
  if (!c.etiquetas.includes(ETIQUETA_PAUSA)) return 'nao-estava-pausada';
  if (c.attrs[ATRIBUTO_PAUSADA_POR] !== por) return 'nao-era-nossa';
  // os atributos saem ANTES da etiqueta (enquanto `ia_pausada_por` existe a conversa ESTÁ pausada): se a etiqueta não sair, a marca volta, para a etiqueta nunca ficar sem dono
  // (uma etiqueta sem marca não seria reconhecida pelo desfazer e a Sofia ficaria calada ali para sempre)
  const { ia_pausada_por: _por, ia_pausada_em: _em, ...resto } = c.attrs;
  await p.atributos(conversa, resto);
  try {
    await p.etiquetas(conversa, c.etiquetas.filter((e) => e !== ETIQUETA_PAUSA));
  } catch (err) {
    await p.atributos(conversa, c.attrs).catch(() => undefined);
    throw err;
  }
  return 'reativou';
}

/** Uma de cada vez (o Chatwoot do João não aguenta rajada); a falha de uma conversa não impede as outras, mas é devolvida. */
export async function emLote<T extends string>(ids: readonly number[], fazer: (id: number) => Promise<T>): Promise<Array<{ conversa: number; resultado: T | 'falhou'; erro?: string }>> {
  const saida: Array<{ conversa: number; resultado: T | 'falhou'; erro?: string }> = [];
  for (const id of ids) {
    try {
      saida.push({ conversa: id, resultado: await fazer(id) });
    } catch (err) {
      saida.push({ conversa: id, resultado: 'falhou', erro: String(err).slice(0, 200) });
    }
  }
  return saida;
}

/** Estado para o painel: pausada? por quem e quando. */
export function estadoDaPausa(c: ConversaDaPausa): { pausada: boolean; por: string | null; em: string | null } {
  const pausada = c.etiquetas.includes(ETIQUETA_PAUSA);
  const por = typeof c.attrs.ia_pausada_por === 'string' ? c.attrs.ia_pausada_por : null;
  const em = typeof c.attrs.ia_pausada_em === 'string' ? c.attrs.ia_pausada_em : null;
  return { pausada, por: pausada ? por : null, em: pausada ? em : null };
}
