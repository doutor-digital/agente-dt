/**
 * As portas de verdade dos avisos pelo conteúdo (ver `aviso.ts`): banco (`chatwoot_regua_disparo`), o Chatwoot DA CONTA do evento, a agenda da franquia
 * (a mesma fonte da Sofia e da `chatwoot-agenda`), a visão da imagem e o WhatsApp do canal dos alertas (`EVOLUTION_ALERT_*`) para o grupo de `CRM_DEMORA_GRUPOS`.
 */
import { prisma } from '../prisma.js';
import { estadoDaAutomacao } from '../automacoes-estado.js';
import { UNIDADES_SEM_DEMORA } from '../crm-demora/gerente.js';
import { fusoDaUnidade } from '../fuso.js';
import { enviarPelaEvolutionComResultado } from '../alerta-whatsapp.js';
import { portaDoChatwoot } from '../chatwoot-porta.js';
import { consultaDosAtributos, consultasReaisDoPaciente, diaEHoraNoFuso } from '../chatwoot-horario-combinado.js';
import { grupoDaDemora } from '../crm-demora/gerente.js';
import { ehLeituraDeExame } from '../exame-de-imagem-texto.js';
import { ehTranscricaoDeComprovante } from '../pagamento-antecipado.js';
import { describeImage } from '../../services/vision.service.js';
import { SpineService } from '../../services/spine.service.js';
import { logger } from '../logger.js';
import { USUARIO_ROBO } from '../chatwoot-pausa.js';
import { ehMensagemDeEspera } from '../crm-demora/marca.js';
import { chamar, contextoDaCaixa, contextoDoAmbiente, donaDaConta, ehContaDoAmbiente, type ContextoChatwoot } from '../../mcp-remoto/chatwoot.js';
import type { ConsultaReal } from '../chatwoot-horario-combinado.js';
import type { ConversaLida } from '../chatwoot-porta.js';
import { AUTOMACAO_DO_AVISO, consultaDePeDoAtributo } from './regras.js';
import { ENV_DO_AVISO, SUFIXO_FILA, type PortasDoAviso, type UnidadeDoAviso } from './aviso.js';
import type { PortasDaFila } from './fila.js';

/** A unidade muda raramente: relida a cada 10 min. */
const unidades = new Map<string, { ate: number; u: UnidadeDoAviso | null }>();
async function unidadeEmMemoria(slug: string): Promise<UnidadeDoAviso | null> {
  const g = unidades.get(slug);
  if (g && g.ate > Date.now()) return g.u;
  const unit = await prisma.unit.findUnique({ where: { slug } });
  const u = unit ? { slug, nome: unit.name, fuso: fusoDaUnidade(unit), unit } : null;
  unidades.set(slug, { ate: Date.now() + 10 * 60_000, u });
  return u;
}

/** O Chatwoot da CONTA do evento (a do ambiente, ou a da clínica de conta própria). null = não há. */
export function contextoDaContaDoEvento(conta: number): ContextoChatwoot | null {
  const base = contextoDoAmbiente();
  if (!base) return null;
  return ehContaDoAmbiente(conta) ? base : (donaDaConta(base, conta)?.ctx ?? null);
}

/**
 * A próxima consulta de pé + se deu para CONFERIR. `conferido: false` = a franquia não respondeu (erro, timeout, sem cadastro com o telefone) e a conversa também não
 * guarda consulta: «não sei» NÃO é «nenhuma» (a fila espera o próximo ciclo em vez de dispensar). `[]` da franquia é «nenhuma» de verdade (conferido: true).
 */
export async function conferirConsulta(u: UnidadeDoAviso, lida: ConversaLida, agora: Date): Promise<{ consulta: ConsultaReal | null; conferido: boolean }> {
  const agoraLocal = diaEHoraNoFuso(agora.toISOString(), u.fuso);
  // o que o CRM guardou na conversa só vale se a consulta AINDA é de pé (dia e hora), nunca a de hoje de manhã que já aconteceu
  const doAtributo = consultaDePeDoAtributo(consultaDosAtributos(lida.attrs, agoraLocal?.dia ?? ''), agoraLocal);
  const consultaFranquia = !!(u.unit.spineEnabled && u.unit.spineToken && lida.telefone);
  let franquia: ConsultaReal[] | null = null;
  if (consultaFranquia) {
    franquia = await consultasReaisDoPaciente(
      {
        async buscarPorNome(nome) {
          const r = await SpineService.searchClients(u.unit, nome);
          return r.ok && r.data ? r.data.clients : null;
        },
        async agendamentos(idClient) {
          const det = await SpineService.getClient(u.unit, idClient);
          return det.ok ? (det.data?.client?.schedules ?? []).map((s) => ({ idStatus: s.idStatus ?? null, dateAttendanceUtc: s.dateAttendanceUtc ?? null })) : null;
        },
      },
      { nome: lida.nome, telefone: lida.telefone ?? '', fuso: u.fuso, agora },
    ).catch(() => null);
  }
  // a franquia, quando respondeu, é a verdade (inclusive «nenhuma»); o que o CRM guardou só vale se a franquia não deu para conferir
  if (franquia) return { consulta: franquia[0] ?? null, conferido: true };
  if (doAtributo) return { consulta: doAtributo, conferido: true };
  return { consulta: null, conferido: !consultaFranquia };
}

export function portasReaisDoAviso(ctx: ContextoChatwoot): PortasDoAviso {
  const chat = portaDoChatwoot(ctx);
  return {
    // a clínica de demonstração nunca liga automação nenhuma (como a demora)
    estado: (slug, aviso) => (UNIDADES_SEM_DEMORA.has(slug) ? 'desligado' : estadoDaAutomacao(slug, AUTOMACAO_DO_AVISO[aviso], process.env[ENV_DO_AVISO[aviso]])),
    unidade: unidadeEmMemoria,
    conversa: (id) => chat.conversa(id),
    async consultaFutura(u, lida, agora) {
      return (await conferirConsulta(u, lida, agora)).consulta;
    },
    async ler(u, anexo, { comValor }) {
      const d = await describeImage(u.unit, anexo.url, { marcarExameDeImagem: true, estruturarComprovante: comValor });
      const ehComprovante = ehTranscricaoDeComprovante(`[${d.tipo} do cliente]: ${d.text}`);
      if (ehComprovante) {
        const dados = d.comprovante?.dados;
        // o valor só vai ao grupo quando a 2ª leitura veio em campos e o recibo parece genuíno
        return { tipo: 'comprovante', valor: dados && dados.pareceAutentico === true && typeof dados.valor === 'number' ? dados.valor : null };
      }
      return { tipo: ehLeituraDeExame(d.text) ? 'exame' : 'outro', valor: null };
    },
    async registrar(l) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { ...l, texto: l.texto.slice(0, 1000) } });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    async desfazer(l) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, chave: l.chave } });
    },
    async existe(l) {
      return !!(await prisma.chatwootReguaDisparo.findFirst({ where: { caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, chave: l.chave }, select: { id: true } }));
    },
    async enviadoRecente(l, desde) {
      return !!(await prisma.chatwootReguaDisparo.findFirst({ where: { caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, modo: 'ligado', criadoEm: { gte: desde } }, select: { id: true } }));
    },
    nota: (conversa, texto) => chat.nota(conversa, texto),
    async zap(grupo, texto) {
      const { EVOLUTION_ALERT_URL: url, EVOLUTION_ALERT_HEADER: header, EVOLUTION_ALERT_VALUE: valor } = process.env;
      if (!url || !header || !valor) return 'recusado'; // canal dos alertas não configurado: não saiu e não vai sair sozinho
      return enviarPelaEvolutionComResultado({ url, header, valor, numero: grupo, texto });
    },
    grupo: (slug) => grupoDaDemora(slug),
    link: (conversa) => (ctx.conta ? `${ctx.conta.url}/app/accounts/${ctx.conta.conta}/conversations/${conversa}` : ''),
    agora: () => new Date(),
  };
}

// ── a fila (fila.ts) ──────────────────────────────────────────────────────────────────────────────

/** Quem é o dono do token desta conta (o conector: sua fala é do robô, não da equipe). */
async function conectorDaConta(ctx: ContextoChatwoot): Promise<number | null> {
  const conta = ctx.conta;
  if (!conta) return null;
  const r = await ctx.fetch(`${conta.url}/api/v1/profile`, { headers: { api_access_token: conta.token, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return null;
  const id = Number(((await r.json().catch(() => null)) as { id?: unknown } | null)?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function portasReaisDaFila(): PortasDaFila {
  const base = portasReaisDoAviso({ conta: null } as unknown as ContextoChatwoot); // só estado/unidade/grupo/registrar/desfazer/zap, que não usam o Chatwoot
  const conectores = new Map<number, number>();
  const ctxDaCaixa = (caixa: number): ContextoChatwoot | null => {
    const amb = contextoDoAmbiente();
    return amb ? contextoDaCaixa(amb, caixa) : null;
  };
  return {
    async pendentes() {
      const linhas = await prisma.chatwootReguaDisparo.findMany({ where: { modo: 'pendente', regra: { endsWith: SUFIXO_FILA, startsWith: 'aviso-' } }, orderBy: { criadoEm: 'asc' }, take: 200 });
      return linhas.map((l) => ({ caixa: l.caixa, conversationId: l.conversationId, regra: l.regra, chave: l.chave, texto: l.texto, criadoEm: l.criadoEm }));
    },
    async marcar(i, modo, motivo) {
      await prisma.chatwootReguaDisparo.updateMany({ where: { caixa: i.caixa, conversationId: i.conversationId, regra: i.regra, chave: i.chave }, data: { modo, texto: `[${motivo}] ${i.texto}`.slice(0, 1000) } });
    },
    estado: base.estado,
    unidade: base.unidade,
    grupo: base.grupo,
    enviadoRecente: base.enviadoRecente,
    async situacao(i, aviso, u) {
      const ctx = ctxDaCaixa(i.caixa);
      if (!ctx?.conta) return null;
      try {
        const conta = ctx.conta.conta;
        let robo = conectores.get(conta);
        if (robo === undefined) {
          const c = await conectorDaConta(ctx);
          if (c !== null) conectores.set(conta, (robo = c));
        }
        const conversa = (await chamar(ctx, 'GET', `conversations/${i.conversationId}`, { baixa: true, origem: 'crm-avisos-fila' })) as { status?: unknown } | null;
        if (!conversa) return null;
        const r = (await chamar(ctx, 'GET', `conversations/${i.conversationId}/messages`, { baixa: true, origem: 'crm-avisos-fila' })) as { payload?: unknown[] } | null;
        const msgs = (Array.isArray(r?.payload) ? r!.payload : []) as any[];
        const equipeRespondeu = msgs.some((m) => {
          if (m?.private === true || !(m?.message_type === 1 || m?.message_type === 'outgoing')) return false;
          if (Number(m?.created_at) * 1000 <= i.criadoEm.getTime()) return false;
          const id = Number(m?.sender?.id);
          if (ehMensagemDeEspera(m)) return false;
          return String(m?.sender?.type ?? 'user') === 'user' && id !== USUARIO_ROBO && id !== robo;
        });
        // o fato de que o aviso fala, relido AGORA (a etapa pelo papel; a consulta pela mesma fonte do aviso: franquia, senão o atributo)
        const real = portasReaisDoAviso(ctx);
        const lida = await real.conversa(i.conversationId);
        if (!lida) return null;
        const etapa = aviso === 'perdido-voltou' ? String(lida.attrs.etapa ?? '').trim() : null;
        let consulta: string | null = null;
        let consultaConferida = true;
        if (aviso === 'desmarcar') {
          const c = await conferirConsulta(u, lida, new Date());
          consulta = c.consulta ? `consulta-${c.consulta.dia}T${c.consulta.hora}` : null;
          consultaConferida = c.conferido;
        }
        return { resolvida: String(conversa.status) === 'resolved', equipeRespondeu, etapa, consulta, consultaConferida };
      } catch (err) {
        logger.warn({ conversa: i.conversationId, err: String(err) }, 'crm-avisos-conteudo (fila): não consegui reler a conversa');
        return null;
      }
    },
    registrar: base.registrar,
    desfazer: base.desfazer,
    zap: base.zap,
    agora: () => new Date(),
  };
}
