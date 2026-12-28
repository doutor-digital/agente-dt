/**
 * «Cadastrar e agendar» do CRM Atende (ícone 📅 da caixa de texto). As regras estão em `lib/chatwoot-cadastrar-agendar.ts`; a tela em `lib/chatwoot-cadastrar-agendar-ui.ts`. Rotas (todas com `?conta=<id>`):
 *   GET  /api/public/agendar/estado?conversa=<n>     { ligado } — o 📅 só aparece com true (nunca erro para a tela)
 *   GET  /api/public/agendar/dados?conversa=<n>      o que o cartão precisa: nome, origens (pílulas, todas, a sugerida), tipos, dias abertos, consulta de pé, valores
 *   GET  /api/public/agendar/horarios?conversa=<n>&dia=AAAA-MM-DD   os horários LIVRES da agenda da franquia nesse dia
 *   POST /api/public/agendar                         { conversa, nome, origem, tipo, dia, hora, valor?, quemAgendou?, pagamento?, observacao?, remarcarDe? } — GRAVA na franquia e no cartão
 *
 * Segurança (a mesma do botão «Pausar a Sofia»): só o login do Chatwoot da PRÓPRIA pessoa (X-CW-Token/Client/Uid), conferido no /profile; a conversa é lida COM esse login (só alcança o que ela já vê);
 * o telefone e a unidade vêm da conversa lida e da caixa dela, NUNCA do pedido; a pessoa só agenda numa caixa cuja unidade tem a chave ligada. Desligada por padrão: sem a unidade na lista de
 * `CHATWOOT_CADASTRAR_AGENDAR_SLUGS` (ou ligada na tela de automações) tudo responde «desligado» e o 📅 nem entra no `menu.js`.
 */
import { ehHistoricoArquivadoDaKapso } from '../lib/chatwoot-regua.js';
import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import type { SessaoChatwoot } from '../lib/funil-chatwoot.js';
import { CAIXAS_HISTORICO, contaDaCaixa, unidadeDaCaixa } from '../lib/chatwoot-unidades.js';
import { algumaUnidadeForaDeDesligado, estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { atributosParaGravar, etapasDoContexto, papeisDosAtributos } from '../lib/chatwoot-etapas.js';
import { emFilaDeEtiquetas } from '../lib/chatwoot-porta.js';
import { precosDaConsulta } from '../agent/prompt-composer.js';
import { avisarJoao } from '../lib/alerta-whatsapp.js';
import { nomeUsavel } from '../lib/chatwoot-secao-paciente.js';
import { diasAbertos, franquiaParaAgendar, listasDaFranquia } from '../lib/chatwoot-cadastrar-agendar-franquia.js';
import {
  ATRIBUTO_ORIGEM_DA_FRANQUIA,
  CHAVE_CADASTRAR_AGENDAR,
  ID_CADASTRAR_AGENDAR,
  PAGAMENTOS,
  acharPacienteDaConversa,
  avisoDeCadastroParecido,
  ehAvaliacao,
  agendarNoCartao,
  consultasDePe,
  diaValido,
  ehSessao,
  lerValor,
  origemSugerida,
  primeiroNome,
  type Codigo,
  type ConsultaDePe,
  type Pagamento,
  type PortaDoCartao,
} from '../lib/chatwoot-cadastrar-agendar.js';
import { leituraComLogin } from './assistente.controller.js';
import { sessaoDaAtendente } from './funil.controller.js';

const CANAIS_COM_TELEFONE = new Set(['Channel::Whatsapp', 'Channel::Api']);

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────

/**
 * A unidade (slug) em que o «Cadastrar e agendar» está LIGADO para esta caixa; null = desligado. Vale por UNIDADE: toda caixa dela que fala com paciente (inclusive a que tem lista própria de automações,
 * como o 0153) — a lista da caixa não entra aqui, é a chave da unidade que manda. A caixa de histórico antigo (canal API, só leitura) nunca.
 */
export function unidadeLigadaNaCaixa(caixa: number | null, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!caixa || CAIXAS_HISTORICO.has(caixa)) return null;
  const slug = unidadeDaCaixa(caixa);
  if (!slug) return null;
  return estadoDaAutomacao(slug, ID_CADASTRAR_AGENDAR, env[CHAVE_CADASTRAR_AGENDAR]) === 'ligado' ? slug : null;
}

/** Alguma unidade tem a chave ligada? Sem nenhuma, o `menu.js` nem leva o bloco (e as rotas respondem «desligado» antes de ler qualquer conversa). */
export function algumaUnidadeLigada(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env[CHAVE_CADASTRAR_AGENDAR] ?? '').replace(/^['"]|['"]$/g, '').trim() || algumaUnidadeForaDeDesligado(ID_CADASTRAR_AGENDAR);
}

// ── a conversa da atendente ──────────────────────────────────────────────────────────────────────

interface ConversaBruta {
  id?: unknown;
  inbox_id?: unknown;
  labels?: unknown;
  custom_attributes?: Record<string, unknown> | null;
  meta?: { channel?: unknown; sender?: { id?: unknown; name?: unknown; phone_number?: unknown; custom_attributes?: Record<string, unknown> | null } };
}

interface Contexto {
  a: NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>;
  conversa: number;
  bruta: ConversaBruta;
  unit: Unit;
  slug: string;
  caixa: number;
  telefone: string;
  nome: string;
}

type UnidadeAbrir = (slug: string) => Promise<Unit | null>;
/** Onde a rota busca o mundo (um objeto para o teste trocar). */
export const portas = {
  unidade: (async (slug) => prisma.unit.findUnique({ where: { slug } })) as UnidadeAbrir,
  franquia: franquiaParaAgendar,
  listas: listasDaFranquia,
};

/** Confere TUDO antes de qualquer dado: chave, login, conta, conversa vista por ela, caixa, unidade ativa com franquia, telefone. Responde e devolve null quando algo falha. */
async function abrir(req: Request, res: Response, idBruto: unknown): Promise<Contexto | null> {
  res.setHeader('Cache-Control', 'private, no-store');
  // o login e a conta vêm PRIMEIRO, como em toda rota com login (quem não é da conta recebe a mesma recusa, ligada ou não); depois a chave
  const a = await sessaoDaAtendente(req, res);
  if (!a) return null;
  if (!algumaUnidadeLigada()) {
    res.status(404).json({ error: 'desligado', ligado: false });
    return null;
  }
  const conversa = Number(idBruto);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.status(400).json({ error: 'conversa inválida' });
    return null;
  }
  let bruta: ConversaBruta;
  try {
    bruta = (await leituraComLogin(a.c, a.sessao).conversa(conversa)).bruta as ConversaBruta;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    res.status(status === 401 || status === 403 || status === 404 ? 404 : 502).json({ error: 'não consegui abrir esta conversa' });
    return null;
  }
  const caixa = Number(bruta?.inbox_id);
  const slug = unidadeLigadaNaCaixa(Number.isInteger(caixa) ? caixa : null);
  // a conta da caixa é a da requisição: uma conversa de outra clínica nunca passa por aqui
  const contaDaCx = Number.isInteger(caixa) ? contaDaCaixa(caixa) : undefined;
  const minhaConta = a.c.conta?.conta;
  if (!slug || (typeof contaDaCx === 'number' && contaDaCx !== minhaConta)) {
    res.status(404).json({ error: 'desligado', ligado: false });
    return null;
  }
  // o histórico copiado na virada é arquivo: cadastro e agendamento por ele sairiam numa conversa que ninguém acompanha
  if (ehHistoricoArquivadoDaKapso(bruta)) {
    res.status(422).json({ error: 'esta conversa é o histórico antigo do WhatsApp: use a conversa atual do paciente', codigo: 'historico' });
    return null;
  }
  const unit = await portas.unidade(slug).catch(() => null);
  if (!unit || !unit.isActive || !unit.spineEnabled || !unit.spineToken) {
    res.status(404).json({ error: 'a agenda da clínica não está conectada', ligado: false });
    return null;
  }
  const telefone = CANAIS_COM_TELEFONE.has(String(bruta?.meta?.channel ?? '')) && typeof bruta?.meta?.sender?.phone_number === 'string' ? bruta.meta.sender.phone_number : '';
  if (telefone.replace(/\D/g, '').length < 10) {
    res.status(409).json({ error: 'esta conversa não tem telefone: não dá para cadastrar nem agendar por ela', codigo: 'sem-telefone' });
    return null;
  }
  return { a, conversa, bruta, unit, slug, caixa, telefone, nome: typeof bruta?.meta?.sender?.name === 'string' ? bruta.meta.sender.name : '' };
}

// ── estado ───────────────────────────────────────────────────────────────────────────────────────

/** Só diz se o 📅 aparece. Nunca dá erro para a tela: qualquer problema vira «ligado: false». */
export async function agendarEstadoHandler(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  if (!algumaUnidadeLigada()) {
    res.json({ ligado: false });
    return;
  }
  const conversa = Number(req.query.conversa);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.json({ ligado: false });
    return;
  }
  try {
    const bruta = (await leituraComLogin(a.c, a.sessao).conversa(conversa)).bruta as ConversaBruta;
    const caixa = Number(bruta?.inbox_id);
    const slug = unidadeLigadaNaCaixa(Number.isInteger(caixa) ? caixa : null);
    const contaDaCx = Number.isInteger(caixa) ? contaDaCaixa(caixa) : undefined;
    const tel = CANAIS_COM_TELEFONE.has(String(bruta?.meta?.channel ?? '')) && typeof bruta?.meta?.sender?.phone_number === 'string';
    let ok = !!slug && tel && !(typeof contaDaCx === 'number' && contaDaCx !== a.c.conta?.conta) && !ehHistoricoArquivadoDaKapso(bruta);
    // a mesma conferência do abrir(): unidade ativa e com a franquia conectada (senão o 📅 apareceria para dar erro em toda conversa)
    if (ok && slug) {
      const unit = await portas.unidade(slug).catch(() => null);
      ok = !!unit && unit.isActive && unit.spineEnabled && !!unit.spineToken;
    }
    res.json({ ligado: ok });
  } catch {
    res.json({ ligado: false });
  }
}

// ── dados do cartão ──────────────────────────────────────────────────────────────────────────────

const TIPO_PADRAO = 'Avaliação';

export async function agendarDadosHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res, req.query.conversa);
  if (!c) return;
  try {
    const f = portas.franquia(c.unit);
    const listas = await portas.listas(c.unit);
    const hoje = f.agoraLocal().slice(0, 10);
    // a origem que já vem marcada: a do contato; sem ela, a nota «Veio do anúncio» (até 2 páginas de mensagens, só se precisar)
    const origemDoContato = c.bruta?.meta?.sender?.custom_attributes?.origem;
    const origemDaFranquia = c.bruta?.meta?.sender?.custom_attributes?.[ATRIBUTO_ORIGEM_DA_FRANQUIA];
    let sugerida = origemSugerida({ origemDoContato, origemDaFranquia, notasDaConversa: [], lista: listas.origens });
    if (!sugerida) {
      const msgs = (await leituraComLogin(c.a.c, c.a.sessao).mensagens(c.conversa).catch(() => null)) as { payload?: unknown } | null;
      const notas = (Array.isArray(msgs?.payload) ? (msgs!.payload as Array<{ content?: unknown }>) : []).map((m) => (typeof m?.content === 'string' ? m.content : '')).filter(Boolean);
      sugerida = origemSugerida({ origemDoContato, origemDaFranquia, notasDaConversa: notas, lista: listas.origens });
    }
    // a consulta de pé, na franquia (só se o nome da conversa já é nome e sobrenome: sem ele não há como saber quem é)
    let consulta: ConsultaDePe | null = null;
    let parecido: { nomeNaFranquia: string; aviso: string } | null = null;
    if (nomeUsavel(c.nome) && c.nome.trim().split(/\s+/).length >= 2) {
      const achado = await acharPacienteDaConversa(f, c.nome, c.telefone);
      if (achado.tipo === 'achou') {
        const todas = await f.consultasDe(achado.idClient).catch(() => null);
        consulta = consultasDePe(todas ?? [], f.agoraLocal()).find((x) => !ehSessao(x.tipo) && ehAvaliacao(x.tipo)) ?? null;
      } else if (achado.tipo === 'parecido') {
        parecido = { nomeNaFranquia: achado.nomeNaFranquia, aviso: avisoDeCadastroParecido(c.nome, achado.nomeNaFranquia) };
      }
    }
    const precos = precosDaConsulta(c.unit);
    res.json({
      ligado: true,
      nome: c.nome,
      telefone: c.telefone,
      origens: { pilulas: listas.pilulas, todas: listas.origens.map((o) => o.name).sort((x, y) => x.localeCompare(y, 'pt-BR')), sugerida: sugerida?.nome ?? null, porQue: sugerida?.porQue ?? null },
      tipos: listas.categorias.map((x) => x.name),
      tipoPadrao: listas.categorias.find((x) => x.name === TIPO_PADRAO)?.name ?? listas.categorias[0]!.name,
      hoje,
      dias: diasAbertos(c.unit, hoje),
      consulta,
      parecido,
      valores: precos ? { antecipado: precos.antecipado, noDia: precos.noDia } : null,
      quemAgendou: primeiroNome(c.a.nome ?? ''),
    });
  } catch (e) {
    logger.warn({ err: String(e), conversa: c.conversa }, 'cadastrar-agendar: dados falharam');
    res.status(502).json({ error: 'Não consegui ler as listas da clínica agora. Tente de novo daqui a pouco.' });
  }
}

// ── horários livres ──────────────────────────────────────────────────────────────────────────────

export async function agendarHorariosHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res, req.query.conversa);
  if (!c) return;
  const dia = String(req.query.dia ?? '');
  if (!diaValido(dia)) {
    res.status(400).json({ error: 'dia inválido' });
    return;
  }
  try {
    const f = portas.franquia(c.unit);
    const agora = f.agoraLocal();
    const r = await f.horariosLivres(dia);
    if (!r.ok) {
      logger.warn({ conversa: c.conversa, erro: r.erro }, 'cadastrar-agendar: a agenda não respondeu');
      res.status(502).json({ error: 'Não consegui ler a agenda da clínica agora. Tente de novo daqui a pouco.' });
      return;
    }
    // horário que já passou não é oferecido (a grade já tira o de hoje; a conferência de novo é barata)
    res.json({ dia, horarios: r.horarios.filter((h) => `${dia}T${h}` > agora.slice(0, 16)) });
  } catch (e) {
    logger.warn({ err: String(e), conversa: c.conversa }, 'cadastrar-agendar: horários falharam');
    res.status(502).json({ error: 'Não consegui ler a agenda da clínica agora. Tente de novo daqui a pouco.' });
  }
}

// ── agendar ──────────────────────────────────────────────────────────────────────────────────────

const corpoSchema = z.object({
  conversa: z.number().int().positive(),
  nome: z.string().trim().min(3).max(120),
  origem: z.string().trim().min(1).max(80),
  tipo: z.string().trim().min(1).max(60),
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  hora: z.string().regex(/^\d{2}:\d{2}$/),
  valor: z.union([z.string().max(20), z.number(), z.null()]).optional(),
  quemAgendou: z.string().trim().max(60).nullable().optional(),
  pagamento: z.enum(PAGAMENTOS as unknown as [Pagamento, ...Pagamento[]]).nullable().optional(),
  observacao: z.string().trim().max(500).nullable().optional(),
  remarcarDe: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).nullable().optional(),
});

/** Um clique por vez por conversa: o segundo, enquanto o primeiro roda, recebe 409 (o clique repetido depois que acabou é inofensivo: ver `jaEstava`). */
const emAndamento = new Set<string>();

const STATUS: Record<Codigo, number> = {
  'dados-invalidos': 400,
  'origem-invalida': 400,
  'tipo-invalido': 400,
  'franquia-fora': 502,
  'varios-cadastros': 409,
  'cadastro-parecido': 409,
  'nao-remarcavel': 409,
  'ja-tem-consulta': 409,
  'consulta-mudou': 409,
  'horario-passou': 409,
  'horario-ocupado': 409,
  'franquia-recusou': 409,
  'cadastro-falhou': 502,
  'cartao-falhou': 502,
};

/** O cartão do CRM, com o login de quem clicou (o histórico mostra o nome dela). */
export function cartaoDoChatwoot(ctx: ContextoChatwoot, sessao: SessaoChatwoot, conversa: number, contato: number | null, nomeAtual = ''): PortaDoCartao {
  const o = { sessao, origem: 'cadastrar-agendar' };
  return {
    async gravarAtributos(mudar) {
      // o Chatwoot troca o objeto inteiro: lê o que a conversa tem AGORA e grava o conjunto
      const viva = (await chamar(ctx, 'GET', `conversations/${conversa}`, o)) as { custom_attributes?: Record<string, unknown> | null } | null;
      const atuais = viva?.custom_attributes && typeof viva.custom_attributes === 'object' ? viva.custom_attributes : {};
      await chamar(ctx, 'POST', `conversations/${conversa}/custom_attributes`, { ...o, corpo: { custom_attributes: { ...atuais, ...mudar } } });
    },
    async gravarContato(c) {
      if (!contato) throw new Error('conversa sem contato');
      // o Chatwoot MESCLA custom_attributes no PUT do contato; só mexe no nome se a atendente o mudou
      await chamar(ctx, 'PUT', `contacts/${contato}`, { ...o, corpo: { ...(c.nome && c.nome.trim() !== nomeAtual.trim() ? { name: c.nome } : {}), custom_attributes: { [ATRIBUTO_ORIGEM_DA_FRANQUIA]: c.origemDaFranquia } } });
    },
    async somarEtiqueta(etiqueta) {
      await emFilaDeEtiquetas(ctx.conta?.conta, conversa, async () => {
        const viva = (await chamar(ctx, 'GET', `conversations/${conversa}`, o)) as { labels?: unknown } | null;
        const atual = Array.isArray(viva?.labels) ? viva!.labels.map(String) : [];
        if (!atual.includes(etiqueta)) await chamar(ctx, 'POST', `conversations/${conversa}/labels`, { ...o, corpo: { labels: [...atual, etiqueta] } });
      });
    },
    async nota(texto) {
      await chamar(ctx, 'POST', `conversations/${conversa}/messages`, { ...o, corpo: { content: texto, message_type: 'outgoing', private: true } });
    },
  };
}

export async function agendarGravarHandler(req: Request, res: Response): Promise<void> {
  const p = corpoSchema.safeParse(req.body);
  const c = await abrir(req, res, (req.body as { conversa?: unknown } | undefined)?.conversa);
  if (!c) return;
  if (!p.success) {
    res.status(400).json({ error: 'Confira o nome, o dia e o horário.', codigo: 'dados-invalidos' });
    return;
  }
  const b = p.data;
  const valor = lerValor(b.valor ?? null);
  if (valor === 'invalido') {
    res.status(400).json({ error: 'O valor não é um número válido (ex.: 250 ou 250,00).', codigo: 'dados-invalidos' });
    return;
  }
  const chave = `${c.a.c.conta?.conta ?? 0}/${c.conversa}`;
  if (emAndamento.has(chave)) {
    res.status(409).json({ error: 'Já estou marcando esta consulta. Aguarde um instante.', codigo: 'em-andamento' });
    return;
  }
  emAndamento.add(chave);
  try {
    const f = portas.franquia(c.unit);
    const mapa = etapasDoContexto(c.a.c);
    const crus = c.bruta.custom_attributes && typeof c.bruta.custom_attributes === 'object' ? c.bruta.custom_attributes : {};
    const contato = Number(c.bruta?.meta?.sender?.id);
    const r = await agendarNoCartao(
      {
        franquia: f,
        cartao: cartaoDoChatwoot(c.a.c, c.a.sessao, c.conversa, Number.isInteger(contato) && contato > 0 ? contato : null, c.nome),
        // a etapa em nome da conta (papel → nome); null = a conta não tem a etapa
        etapaDaConta: (papel) => atributosParaGravar(mapa, { etapa: papel }).etapa ?? null,
        // a conta tem «Quente» na lista de Qualificação? (a lista viva do Chatwoot; sem ela a qualificação não é gravada)
        contaTemQuente: async () => {
          const defs = (await chamar(c.a.c, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' } })) as unknown;
          const def = (Array.isArray(defs) ? defs : []).find((x: any) => x?.attribute_key === 'qualificacao') as { attribute_values?: unknown } | undefined;
          return Array.isArray(def?.attribute_values) && def.attribute_values.map((v) => String(v).trim()).includes('Quente');
        },
        avisarVagaPresa: async (v) => {
          await avisarJoao(`⚠️ *${c.unit.name}* — vaga presa na agenda (remarcação pelo cartão «Cadastrar e agendar»)\n\nA consulta nova de ${v.novaPorExtenso} foi marcada, mas a antiga de ${v.antigaPorExtenso} (idSchedule ${v.idSchedule}) não saiu${v.erro ? `: ${v.erro}` : ''}. Falta desmarcar na agenda da clínica.`, `vagapresa:${c.unit.slug}:${v.idSchedule}`, 24 * 3600_000).catch(() => undefined);
        },
        registrar: (evento, extra) => logger.warn({ conversa: c.conversa, unidade: c.slug, ...extra }, `cadastrar-agendar: ${evento}`),
      },
      {
        nome: b.nome,
        telefone: c.telefone,
        origem: b.origem,
        tipo: b.tipo,
        dia: b.dia,
        hora: b.hora,
        valor,
        quemAgendou: b.quemAgendou?.trim() || primeiroNome(c.a.nome ?? '') || null,
        pagamento: b.pagamento ?? null,
        observacao: b.observacao?.trim() || null,
        remarcarDe: b.remarcarDe ?? null,
        // a etapa chega em PAPEL: é com o papel que se decide
        atributos: papeisDosAtributos(mapa, crus),
      },
    );
    if (r.ok) {
      // sem telefone, nome nem id de paciente no log: só o desfecho
      logger.info({ conversa: c.conversa, unidade: c.slug, remarcou: r.remarcou, jaEstava: r.jaEstava, cadastrou: r.cadastrouPaciente, tipo: r.consulta.tipo, quem: c.a.id }, 'cadastrar-agendar: agendado');
      res.json(r);
      return;
    }
    logger.info({ conversa: c.conversa, unidade: c.slug, codigo: r.codigo }, 'cadastrar-agendar: recusado');
    // `error` é o nome que a tela lê em toda recusa (as outras rotas também)
    res.status(STATUS[r.codigo] ?? 409).json({ ...r, error: r.erro });
  } catch (e) {
    logger.warn({ err: String(e), conversa: c.conversa }, 'cadastrar-agendar: falha inesperada');
    res.status(502).json({ error: 'Não consegui concluir agora. Confira a agenda da clínica antes de tentar de novo.', codigo: 'franquia-fora' });
  } finally {
    emAndamento.delete(chave);
  }
}

/** Só para teste. */
export const _emAndamento = emAndamento;
