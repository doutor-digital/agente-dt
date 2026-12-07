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
import { contextoDoAmbiente, donaDaConta, ehContaDoAmbiente, type ContextoChatwoot } from '../../mcp-remoto/chatwoot.js';
import { AUTOMACAO_DO_AVISO, consultaDePeDoAtributo } from './regras.js';
import { ENV_DO_AVISO, type PortasDoAviso, type UnidadeDoAviso } from './aviso.js';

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

export function portasReaisDoAviso(ctx: ContextoChatwoot): PortasDoAviso {
  const chat = portaDoChatwoot(ctx);
  return {
    // a clínica de demonstração nunca liga automação nenhuma (como a demora)
    estado: (slug, aviso) => (UNIDADES_SEM_DEMORA.has(slug) ? 'desligado' : estadoDaAutomacao(slug, AUTOMACAO_DO_AVISO[aviso], process.env[ENV_DO_AVISO[aviso]])),
    unidade: unidadeEmMemoria,
    conversa: (id) => chat.conversa(id),
    async consultaFutura(u, lida, agora) {
      const agoraLocal = diaEHoraNoFuso(agora.toISOString(), u.fuso);
      // o que o CRM guardou na conversa só vale se a consulta AINDA é de pé (dia e hora), nunca a de hoje de manhã que já aconteceu
      const doAtributo = consultaDePeDoAtributo(consultaDosAtributos(lida.attrs, agoraLocal?.dia ?? ''), agoraLocal);
      let franquia = null;
      if (u.unit.spineEnabled && u.unit.spineToken && lida.telefone) {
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
          { nome: lida.nome, telefone: lida.telefone, fuso: u.fuso, agora },
        ).catch(() => null);
      }
      // a franquia, quando respondeu, é a verdade (inclusive «nenhuma»); o que o CRM guardou só vale se a franquia não deu para conferir
      return (franquia ?? (doAtributo ? [doAtributo] : []))[0] ?? null;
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
