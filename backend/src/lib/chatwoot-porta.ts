/**
 * O Chatwoot como a Sofia e a baixa do sinal o enxergam: ler a conversa (atributos, etiquetas, telefone), gravar atributos e
 * etiquetas SEM apagar o que já está lá (o Chatwoot substitui o objeto/lista inteiro), deixar nota privada, mandar mensagem
 * pública e ler as listas vivas (valores dos atributos, etiquetas da conta). Um lugar só: o que muda na API do Chatwoot muda aqui.
 */
import { chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { GERENTE_DA_CAIXA } from './chatwoot-unidades.js';
import { fichaEmTratamento } from './chatwoot-paciente-em-tratamento.js';
import { atributosParaGravar, etapasDoContexto, papeisDaLista, papeisDoTratamentoDaLista, papeisDosAtributos, type MapaDeEtapas } from './chatwoot-etapas.js';

export interface ConversaLida {
  id: number;
  nome: string;
  /** `+55…` do contato; null = o Chatwoot não tem (sem telefone a Sofia não responde) */
  telefone: string | null;
  attrs: Record<string, unknown>;
  etiquetas: string[];
  grupo: boolean;
  /**
   * Contato INTERNO (a equipe falando com o número da unidade: «libera», «acabando»): a conversa tem a etiqueta `interno` ou o contato
   * tem o atributo `interno` marcado. A Sofia não responde.
   */
  interno: boolean;
  /** o contato do Chatwoot (id) dono da conversa: o contexto do paciente parte dele. Ausente = o Chatwoot não disse. */
  contatoId?: number;
  /** a FICHA do contato diz que ele está no funil de tratamento (`kommo_funil`=TRATAMENTO, sem alta): a Sofia não atende (chatwoot-paciente-em-tratamento.ts) */
  fichaEmTratamento?: boolean;
}

// ── etiquetas: UMA gravação por vez por conversa ───────────────────────────────────────────────────────────────────
// O Chatwoot SUBSTITUI a lista de etiquetas. Quem soma ou tira uma etiqueta lê a lista e regrava: se dois fazem isso ao mesmo tempo (o anúncio, o formulário,
// a Sofia que passou a atender), o último a gravar desfaz o outro. Aqui as gravações de UMA conversa entram em fila neste processo, e cada uma relê a lista
// DENTRO da fila — então nenhuma regrava uma lista velha. (Escritor fora desta fila segue como antes: a fila vale para quem a usa.)
const filasDeEtiquetas = new Map<string, Promise<unknown>>();

export function emFilaDeEtiquetas<T>(conta: number | undefined, conversa: number, fn: () => Promise<T>): Promise<T> {
  const chave = `${conta ?? 0}:${conversa}`;
  const minha = (filasDeEtiquetas.get(chave) ?? Promise.resolve()).catch(() => undefined).then(fn);
  const cauda = minha.catch(() => undefined);
  filasDeEtiquetas.set(chave, cauda);
  void cauda.then(() => {
    if (filasDeEtiquetas.get(chave) === cauda) filasDeEtiquetas.delete(chave);
  });
  return minha;
}

/** Soma e/ou tira etiquetas da conversa: relê a lista na fila e só grava se algo mudou. Lança se a conversa não existe. */
export async function mudarEtiquetas(ctx: ContextoChatwoot, id: number, somar: readonly string[], tirar: readonly string[] = []): Promise<void> {
  await emFilaDeEtiquetas(ctx.conta?.conta, id, async () => {
    const raw = (await chamar(ctx, 'GET', `conversations/${id}`)) as { id?: unknown; labels?: unknown } | null;
    if (!raw || !Number.isInteger(Number(raw.id))) throw new Error(`conversa ${id} não encontrada no Chatwoot`);
    const atual = Array.isArray(raw.labels) ? raw.labels.map(String) : [];
    const lista = [...new Set([...atual.filter((e) => !tirar.includes(e)), ...somar])];
    if (lista.length !== atual.length || lista.some((e, i) => e !== atual[i])) await chamar(ctx, 'POST', `conversations/${id}/labels`, { corpo: { labels: lista } });
  });
}

export interface PortaDoChatwoot {
  conversa(id: number): Promise<ConversaLida | null>;
  /** Mescla `parcial` nos atributos que a conversa tem AGORA (o Chatwoot substitui o objeto inteiro). */
  gravarAtributos(id: number, parcial: Record<string, unknown>): Promise<void>;
  /** Soma etiquetas às que a conversa já tem. */
  adicionarEtiquetas(id: number, etiquetas: string[]): Promise<void>;
  /** Tira etiquetas (e só elas) da lista que a conversa tem AGORA; sem a etiqueta, não grava nada. */
  removerEtiquetas?(id: number, etiquetas: string[]): Promise<void>;
  /**
   * Grava o NOME do contato, relendo-o antes: só grava se o nome de AGORA ainda é provisório (`provisorio`); 'ja-tem-nome' = alguém pôs um nome bom
   * no meio do turno e nada foi gravado. Opcional: portas que não sabem não gravam.
   */
  salvarNomeDoContato?(contatoId: number, nome: string, provisorio: (nomeAtual: string) => boolean): Promise<'gravado' | 'ja-tem-nome'>;
  /**
   * Grava atributos de CONTATO (cidade, idade…): relê o contato e só grava o que MUDA (o Chatwoot mescla `custom_attributes` no PUT do contato); com `soSeVazio` só grava a chave que o contato
   * ainda NÃO tem (o que a equipe digitou fica). Opcional: portas que não sabem não gravam. Devolve as chaves que de fato foram gravadas (`gravados`) e os atributos que o contato
   * tinha ANTES da gravação (`contato`: a leitura que a porta já fez, para quem precisa do valor antigo não repetir o GET).
   */
  gravarAtributosDoContato?(contatoId: number, parcial: Record<string, unknown>, o?: { soSeVazio?: boolean }): Promise<{ gravados: string[]; contato: Record<string, unknown> }>;
  /** Os atributos personalizados que o contato tem AGORA (só leitura; o espelho de cidade/idade no cartão usa o valor que o contato já tinha). Opcional. */
  atributosDoContato?(contatoId: number): Promise<Record<string, unknown>>;
  /** Nota PRIVADA. `marca` vai em content_attributes (ex.: a transcrição leva o id do áudio a que pertence). */
  nota(id: number, texto: string, marca?: Record<string, unknown>): Promise<void>;
  /** Mensagem PÚBLICA: chega ao paciente. Devolve o usuário do Chatwoot que a enviou (o da integração) e o id da mensagem, se a resposta disser. */
  publica(id: number, texto: string, marca?: Record<string, unknown>): Promise<{ usuario: number | null; mensagem?: number | null }>;
  /** Os valores válidos de um atributo de lista (definição viva do Chatwoot); [] = não é lista ou não deu para ler. */
  valoresDoAtributo(chave: string): Promise<string[]>;
  /** As etiquetas que existem na conta. */
  etiquetasDaConta(): Promise<string[]>;
  /**
   * Quem deve ser AVISADO (menção em nota privada) quando a Sofia passa a conversa: o responsável de agora (rodízio) ou, se não houver, a gerente
   * da caixa. null = ninguém para mencionar. Opcional: portas que não sabem não mencionam.
   */
  destinoDaPassagem?(id: number): Promise<{ id: number; nome: string } | null>;
  /** O link da conversa no Atende (`${url}/app/accounts/${conta}/conversations/${id}`); null = a porta não sabe a conta. Opcional. */
  linkDaConversa?(id: number): string | null;
}

/**
 * Atributo oculto da conversa: «sim» = a Sofia pôs esta conversa em «Resgate» (a etapa também é de trabalho da equipe: sem a marca o prompt de resgate não vale lá).
 * A marca só vale com a conversa ainda na etapa que a Sofia pôs: QUALQUER gravação de `etapa` por esta porta (marcar consulta, «Sofia qualifica», passar à equipe,
 * mover_etapa…) a limpa na mesma gravação.
 */
export const MARCA_DO_RESGATE = 'resgate_da_sofia';

/** O usuário «Conector Claude» (por onde saem Sofia e régua): nunca é quem vai atender. */
const USUARIO_DA_INTEGRACAO = 2;

const ehSim = (v: unknown): boolean => v === true || v === 1 || (typeof v === 'string' && ['true', 'sim', '1', 'yes'].includes(v.trim().toLowerCase()));
export const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

export function conversaLidaDoChatwoot(raw: any, mapa?: MapaDeEtapas | null): ConversaLida | null {
  const id = Number(raw?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const sender = raw?.meta?.sender ?? {};
  const adicionais = raw?.additional_attributes ?? {};
  const etiquetas: string[] = Array.isArray(raw?.labels) ? raw.labels.map(String) : [];
  const grupo = /@g\.us$/i.test(texto(sender.identifier)) || texto(adicionais.type).toLowerCase() === 'group' || adicionais.group === true;
  return {
    id,
    nome: texto(sender.name),
    telefone: texto(sender.phone_number) || null,
    // `etapa` / `etapa_tratamento` em PAPÉIS (a Sofia e o resto só conhecem papéis); sem mapa, como veio
    attrs: raw?.custom_attributes && typeof raw.custom_attributes === 'object' ? { ...papeisDosAtributos(mapa, raw.custom_attributes) } : {},
    etiquetas,
    grupo,
    interno: etiquetas.some((e) => e.trim().toLowerCase() === 'interno') || ehSim(sender.custom_attributes?.interno),
    ...(Number.isInteger(Number(sender.id)) && Number(sender.id) > 0 ? { contatoId: Number(sender.id) } : {}),
    ...(fichaEmTratamento(sender.custom_attributes) ? { fichaEmTratamento: true } : {}),
  };
}

const VALIDADE_LISTAS_MS = 5 * 60_000;

export function portaDoChatwoot(ctx: ContextoChatwoot): PortaDoChatwoot {
  const listas = new Map<string, { em: number; valores: string[] }>();
  let contaEtiquetas: { em: number; valores: string[] } | null = null;
  // o mapa é pedido a CADA chamada (a porta fica guardada em cache por conta e vive mais que a gravação do mapa: o servidor relê a configuração de minuto em minuto)
  const mapa = (): MapaDeEtapas => etapasDoContexto(ctx);
  const ler = async (id: number) => conversaLidaDoChatwoot(await chamar(ctx, 'GET', `conversations/${id}`), mapa());
  /** a conversa COMO O CHATWOOT A TEM (nomes da conta): é o que se mescla na gravação, para nunca regravar uma etapa que ninguém pediu para mudar */
  const lerCrua = async (id: number) => conversaLidaDoChatwoot(await chamar(ctx, 'GET', `conversations/${id}`));
  return {
    conversa: ler,
    async gravarAtributos(id, parcial) {
      const atual = await lerCrua(id);
      if (!atual) throw new Error(`conversa ${id} não encontrada no Chatwoot`);
      // papel → nome da conta; papel que a conta não tem sai da gravação (a etapa de agora fica); sem mapa, `parcial` segue igual
      const gravar = atributosParaGravar(mapa(), parcial);
      // a marca sai só quando a etapa MUDA de verdade (já traduzida para o nome da conta): regravar a mesma etapa, ou uma que a conta não tem, não a tira
      const mudouDeEtapa = typeof gravar.etapa === 'string' && gravar.etapa !== texto(atual.attrs.etapa);
      const limpaMarca = mudouDeEtapa && !(MARCA_DO_RESGATE in parcial) && texto(atual.attrs[MARCA_DO_RESGATE]) === 'sim' ? { [MARCA_DO_RESGATE]: 'nao' } : {};
      await chamar(ctx, 'POST', `conversations/${id}/custom_attributes`, { corpo: { custom_attributes: { ...atual.attrs, ...gravar, ...limpaMarca } } });
    },
    async salvarNomeDoContato(contatoId, nome, provisorio) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}`)) as { payload?: { name?: unknown }; name?: unknown } | null;
      const bruto = r?.payload?.name ?? r?.name;
      // a leitura veio sem o campo `name` (resposta torta): não dá para saber se o nome é provisório, então não grava
      if (typeof bruto !== 'string') return 'ja-tem-nome';
      const atual = texto(bruto);
      if (!provisorio(atual)) return 'ja-tem-nome';
      await chamar(ctx, 'PUT', `contacts/${contatoId}`, { corpo: { name: nome } });
      return 'gravado';
    },
    async atributosDoContato(contatoId) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}`)) as { payload?: { custom_attributes?: Record<string, unknown> }; custom_attributes?: Record<string, unknown> } | null;
      return r?.payload?.custom_attributes ?? r?.custom_attributes ?? {};
    },
    async gravarAtributosDoContato(contatoId, parcial, o = {}) {
      const r = (await chamar(ctx, 'GET', `contacts/${contatoId}`)) as { payload?: { custom_attributes?: Record<string, unknown> }; custom_attributes?: Record<string, unknown> } | null;
      const atual = r?.payload?.custom_attributes ?? r?.custom_attributes ?? {};
      const vazio = (v: unknown): boolean => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
      const mudou = Object.entries(parcial).filter(([k, v]) => (o.soSeVazio ? vazio(atual[k]) : JSON.stringify(atual[k] ?? null) !== JSON.stringify(v ?? null)));
      if (!mudou.length) return { gravados: [], contato: atual };
      // o Chatwoot MESCLA custom_attributes no PUT do contato (contacts_controller#contact_custom_attributes): só o que mudou vai
      await chamar(ctx, 'PUT', `contacts/${contatoId}`, { corpo: { custom_attributes: Object.fromEntries(mudou) } });
      return { gravados: mudou.map(([k]) => k), contato: atual };
    },
    adicionarEtiquetas: (id, etiquetas) => mudarEtiquetas(ctx, id, etiquetas),
    removerEtiquetas: (id, etiquetas) => mudarEtiquetas(ctx, id, [], etiquetas),
    async nota(id, t, marca) {
      await chamar(ctx, 'POST', `conversations/${id}/messages`, { corpo: { content: t, message_type: 'outgoing', private: true, ...(marca ? { content_attributes: marca } : {}) } });
    },
    async publica(id, t, marca) {
      // `marca` vai em content_attributes (o CRM lê para rotular o balão: «✨ Sofia (IA)» mesmo quando sai pelo usuário conector)
      const r = (await chamar(ctx, 'POST', `conversations/${id}/messages`, { corpo: { content: t, message_type: 'outgoing', private: false, ...(marca ? { content_attributes: marca } : {}) } })) as {
        id?: unknown;
        sender?: { id?: unknown };
      } | null;
      const usuario = Number(r?.sender?.id);
      const mensagem = Number(r?.id);
      return { usuario: Number.isInteger(usuario) && usuario > 0 ? usuario : null, mensagem: Number.isInteger(mensagem) && mensagem > 0 ? mensagem : null };
    },
    async valoresDoAtributo(chave) {
      const g = listas.get(chave);
      // a lista guardada é a do Chatwoot (nomes da conta); a tradução para papéis é feita a cada pergunta, com o mapa de AGORA
      const traduz = (v: string[]): string[] => (chave === 'etapa' ? papeisDaLista(mapa(), v) : chave === 'etapa_tratamento' ? papeisDoTratamentoDaLista(mapa(), v) : v);
      if (g && Date.now() - g.em < VALIDADE_LISTAS_MS) return traduz(g.valores);
      const defs = (await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' } })) as unknown;
      const lista = Array.isArray(defs) ? defs : [];
      const def = lista.find((d: any) => d?.attribute_key === chave) as { attribute_values?: unknown } | undefined;
      const doChatwoot = Array.isArray(def?.attribute_values) ? def!.attribute_values.map((v) => String(v).trim()).filter(Boolean) : [];
      // a pergunta é «esta conta tem a etapa X?»: `etapa` volta em PAPÉIS (o que a conta não tem não aparece); `etapa_tratamento` idem
      listas.set(chave, { em: Date.now(), valores: doChatwoot });
      return traduz(doChatwoot);
    },
    linkDaConversa: (id) => (ctx.conta ? `${ctx.conta.url.replace(/\/+$/, '')}/app/accounts/${ctx.conta.conta}/conversations/${id}` : null),
    async destinoDaPassagem(id) {
      const raw = (await chamar(ctx, 'GET', `conversations/${id}`)) as { inbox_id?: unknown; meta?: { assignee?: { id?: unknown; name?: unknown } | null } } | null;
      const dono = Number(raw?.meta?.assignee?.id);
      if (Number.isInteger(dono) && dono > 0 && dono !== USUARIO_DA_INTEGRACAO) return { id: dono, nome: texto(raw?.meta?.assignee?.name) || 'equipe' };
      const gerente = GERENTE_DA_CAIXA[Number(raw?.inbox_id)];
      if (!gerente) return null;
      const agentes = (await chamar(ctx, 'GET', 'agents').catch(() => null)) as Array<{ id?: unknown; name?: unknown }> | null;
      const nome = Array.isArray(agentes) ? texto(agentes.find((a) => Number(a?.id) === gerente)?.name) : '';
      return { id: gerente, nome: nome || 'gerente' };
    },
    async etiquetasDaConta() {
      if (contaEtiquetas && Date.now() - contaEtiquetas.em < VALIDADE_LISTAS_MS) return contaEtiquetas.valores;
      const r = (await chamar(ctx, 'GET', 'labels')) as { payload?: unknown } | null;
      const valores = (Array.isArray(r?.payload) ? r.payload : []).map((l: any) => texto(l?.title)).filter(Boolean);
      contaEtiquetas = { em: Date.now(), valores };
      return valores;
    },
  };
}
