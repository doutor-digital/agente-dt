/**
 * A franquia (CRM Spine) da unidade como a porta do «Cadastrar e agendar» a usa: as mesmas chamadas que a Sofia faz (`SpineService`), com as listas de origem e de tipo em cache de 24 h por unidade.
 * Só este arquivo conhece a franquia; as regras estão em `chatwoot-cadastrar-agendar.ts`.
 *
 * Os horários livres são os que a Sofia vê na grade (consultas marcadas, almoço, dias sem atendimento, bloqueios da recepção e horário que já passou já descontados). A Sofia ainda sonda a franquia
 * (marca e desmarca de mentira) antes de oferecer; aqui NÃO: a sondagem mexe na agenda de verdade a cada abertura do cartão. Quem decide por último é a própria franquia, que recusa o horário ocupado
 * na hora de marcar, e o cartão mostra o motivo.
 */
import type { Unit } from '@prisma/client';
import { gradeDoDia } from '../agent/agenda-tools.js';
import { tratamentoDeQuemAtende } from '../agent/rede-doutor-hernia.js';
import { apagarDoCache } from './cache-agenda.js';
import { configDaUnidade } from './chatwoot-unidades.js';
import { feriadoNacional } from './feriados.js';
import { comQuemVaiSerAtendido } from './nome-do-profissional.js';
import { SpineService, recusaCertaDaFranquia, searchClients, searchSchedules, somarDias } from '../services/spine.service.js';
import { maisUsadas, TETO_DA_BUSCA_POR_NOME, type Categoria, type Origem, type PortaDaFranquiaParaAgendar } from './chatwoot-cadastrar-agendar.js';

const TZ_PADRAO = 'America/Sao_Paulo';
const VALE_MS = 24 * 3600_000;
const DIAS_DO_BI = 90;

type UnidadeLida = Unit;

interface Guardado<T> {
  ate: number;
  v: T;
}
const listas = new Map<string, Guardado<{ origens: Origem[]; categorias: Categoria[]; pilulas: string[] }>>();
const emVoo = new Map<string, Promise<{ origens: Origem[]; categorias: Categoria[]; pilulas: string[] }>>();

/** Só para teste. */
export function _esquecerListasDaFranquia(): void {
  listas.clear();
  emVoo.clear();
}

/** As origens, os tipos de consulta e as 6 pílulas da unidade: 24 h de cache; lista que falha NUNCA fica guardada (nem vira «lista vazia»). */
export async function listasDaFranquia(unit: UnidadeLida, agora: () => number = Date.now): Promise<{ origens: Origem[]; categorias: Categoria[]; pilulas: string[] }> {
  const g = listas.get(unit.id);
  if (g && g.ate > agora()) return g.v;
  let p = emVoo.get(unit.id);
  if (!p) {
    p = (async () => {
      const [o, c] = await Promise.all([SpineService.listarOrigens(unit), SpineService.listarCategoriasDeAgenda(unit)]);
      if (!o.ok || !o.data) throw new Error(`origens: ${o.error ?? 'sem resposta'}`);
      if (!c.ok || !c.data) throw new Error(`tipos: ${c.error ?? 'sem resposta'}`);
      if (o.data.origens.length === 0 || c.data.categorias.length === 0) throw new Error('a franquia devolveu uma lista vazia');
      // as mais usadas: o BI (leads por origem, 90 dias). O BI dá 403 na maioria dos tokens: nesse caso, a ordem de `ORIGENS_PADRAO`
      let usos: Array<{ nome: string; total: number }> | null = null;
      try {
        const hoje = SpineService.instanteNoFuso(new Date(agora()), unit.spineTimezone || TZ_PADRAO).slice(0, 10);
        const bi = await SpineService.biLeadsSources(unit, { initialDate: somarDias(hoje, -DIAS_DO_BI), endDate: hoje });
        if (bi.ok && bi.data) usos = bi.data.sources.map((s) => ({ nome: s.sourceName, total: s.total }));
      } catch {
        usos = null;
      }
      const v = { origens: o.data.origens, categorias: c.data.categorias, pilulas: maisUsadas(o.data.origens, usos) };
      listas.set(unit.id, { ate: agora() + VALE_MS, v });
      return v;
    })().finally(() => emVoo.delete(unit.id));
    emVoo.set(unit.id, p);
  }
  return p;
}

/** Os próximos `quantos` dias em que a clínica atende (dia da semana da agenda, sem feriado nacional), a partir de hoje. */
export function diasAbertos(unit: Pick<Unit, 'spineAgendaDays'>, hoje: string, quantos = 6): string[] {
  const saida: string[] = [];
  let d = hoje;
  for (let i = 0; i < 40 && saida.length < quantos; i++, d = somarDias(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (!unit.spineAgendaDays.includes(dow) || feriadoNacional(d)) continue;
    saida.push(d);
  }
  return saida;
}

export function franquiaParaAgendar(unit: UnidadeLida): PortaDaFranquiaParaAgendar {
  const tz = unit.spineTimezone || TZ_PADRAO;
  return {
    async origens() {
      return (await listasDaFranquia(unit)).origens;
    },
    async categorias() {
      return (await listasDaFranquia(unit)).categorias;
    },
    async horariosLivres(dia) {
      const dow = new Date(`${dia}T00:00:00Z`).getUTCDay();
      if (!unit.spineAgendaDays.includes(dow) || feriadoNacional(dia)) return { ok: true, horarios: [] };
      const { erro, slots } = await gradeDoDia(unit, dia);
      if (erro) return { ok: false, erro };
      return { ok: true, horarios: slots.filter((s) => s.status === 'livre').map((s) => s.time) };
    },
    async pacientesPorNome(nome) {
      const r = await searchClients(unit, nome, TETO_DA_BUSCA_POR_NOME);
      if (!r.ok) return null;
      return (r.data?.clients ?? []).filter((c) => c.idClient).map((c) => ({ idClient: Number(c.idClient), nome: c.name, whatsapp: c.whatsapp }));
    },
    async criarPaciente(i) {
      const r = await SpineService.createClient(unit, { name: i.nome, whatsapp: i.telefone, idSource: i.idSource });
      if (!r.ok || !r.data?.idClient) return { ok: false, erro: r.error ?? 'sem id' };
      return { ok: true, idClient: r.data.idClient };
    },
    async consultasDe(idClient) {
      const r = await SpineService.getClient(unit, idClient);
      if (!r.ok) return null;
      return r.data?.client?.schedules ?? [];
    },
    async marcar(i) {
      const r = await SpineService.createSchedule(unit, { idClient: i.idClient, dateAttendanceLocal: `${i.dia}T${i.hora}:00`, idCategory: i.idCategory });
      // marcou ou a franquia recusou: a busca guardada do dia (a da Sofia) ficou velha
      await apagarDoCache(unit, i.dia, r.ok ? 'cadastrar-e-agendar: marcou' : `cadastrar-e-agendar: a franquia recusou (${r.error})`).catch(() => undefined);
      if (!r.ok) return { ok: false, erro: r.error ?? 'recusada', certa: recusaCertaDaFranquia(r.error) };
      return { ok: true, idSchedule: r.data?.idSchedule ?? null };
    },
    async desmarcar(i) {
      const r = await SpineService.cancelSchedule(unit, i.idSchedule);
      if (r.ok) await apagarDoCache(unit, i.dia, 'cadastrar-e-agendar: desmarcou a antiga').catch(() => undefined);
      return r.ok ? { ok: true } : { ok: false, erro: r.error ?? 'recusada' };
    },
    async quemAtende(i) {
      if (!i.idSchedule) return null;
      const r = await searchSchedules(unit, { initialDate: i.dia, endDate: i.dia });
      const meu = (r.data?.schedules ?? []).find((s) => s.idSchedule === i.idSchedule);
      return comQuemVaiSerAtendido(meu?.physicalTherapist);
    },
    agoraLocal: () => SpineService.instanteNoFuso(new Date(), tz),
    unidade() {
      // endereço e link do mapa: a configuração da unidade no CRM; sem ela, o cadastro da unidade. Nunca um texto fixo.
      const d = configDaUnidade(unit.slug)?.dadosModelos;
      return { endereco: d?.endereco?.trim() || unit.clinicAddress?.trim() || null, mapa: d?.mapa?.trim() || unit.clinicMapUrl?.trim() || null, atende: tratamentoDeQuemAtende(unit.professionalTitle) };
    },
  };
}
