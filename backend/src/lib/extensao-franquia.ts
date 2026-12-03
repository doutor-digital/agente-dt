/**
 * A franquia (CRM do Doutor Hérnia) vista pelo TELEFONE da conversa, para o painel da extensão: é paciente? tem avaliação marcada? sessões?
 * Reusa `consultarFranquia` (índice de telefones + ficha, com teto de tempo, nunca lança) e só acrescenta o que o painel mostra da ficha.
 * Só telefone: o nome do WhatsApp não escolhe cadastro (palpite não vira dado). Não escreve nada.
 */
import { consultarFranquia, type SinalDaFranquia } from './paciente-em-tratamento.js';
import { resumoDaAgenda, type ConsultaResumo } from './widget-agenda.js';
import type { SpineClientDetail } from '../services/spine.service.js';

export interface FranquiaDoPainel {
  /** a unidade tem a franquia conectada? */
  conectada: boolean;
  /** paciente = achado pelo telefone no cadastro; lead = só como lead lá; nao_achou; indisponivel = a franquia não respondeu (não diz que não é paciente) */
  situacao: 'paciente' | 'lead' | 'nao_achou' | 'indisponivel';
  motivo?: string;
  tratamentoAtivo?: boolean;
  avaliacaoRecente?: boolean;
  proximaConsulta?: ConsultaResumo | null;
  ultimaConsulta?: ConsultaResumo | null;
  proximaSessao?: ConsultaResumo | null;
  sessoes?: { realizadas: number; faltas: number; futuras: number };
  tratamento?: { status: string | null; tipo: string | null } | null;
}

type UnitDaFranquia = Parameters<typeof consultarFranquia>[0];

/** Tratamento mostrado: o em andamento (45) se houver; senão o último da lista. */
function tratamentoDaFicha(ts: SpineClientDetail['treatments']): { status: string | null; tipo: string | null } | null {
  const t = ts.find((x) => x.idStatus === 45) ?? ts[ts.length - 1];
  return t ? { status: t.statusName, tipo: t.typeName } : null;
}

export function franquiaParaOPainel(sinal: SinalDaFranquia, ficha: Pick<SpineClientDetail, 'schedules' | 'treatments'> | null, agora: Date): FranquiaDoPainel {
  if (sinal.tipo === 'indisponivel') return { conectada: !/sem franquia conectada/.test(sinal.motivo), situacao: 'indisponivel', motivo: 'A franquia não respondeu agora.' }; // nunca o texto do erro (String(err) pode trazer endereço/URL interna) — o detalhe fica no log do servidor
  if (sinal.tipo !== 'paciente') return { conectada: true, situacao: sinal.tipo };
  const base: FranquiaDoPainel = { conectada: true, situacao: 'paciente', tratamentoAtivo: sinal.tratamentoAtivo, avaliacaoRecente: sinal.avaliacaoRecente === true };
  if (!ficha) return base;
  const a = resumoDaAgenda(ficha.schedules, agora);
  return { ...base, proximaConsulta: a.proximaConsulta, ultimaConsulta: a.ultimaConsulta, proximaSessao: a.proximaSessao, sessoes: a.sessoes, tratamento: tratamentoDaFicha(ficha.treatments) };
}

export async function franquiaDoTelefone(unit: UnitDaFranquia, telefone: string, agora: Date = new Date()): Promise<FranquiaDoPainel> {
  let guardada: Pick<SpineClientDetail, 'schedules' | 'treatments'> | null = null;
  const sinal = await consultarFranquia(unit, telefone, {
    ficha: async (id: number) => {
      const { SpineService } = await import('../services/spine.service.js');
      const r = await SpineService.getClient(unit, id);
      guardada = r.ok ? (r.data?.client ?? null) : null;
      return guardada;
    },
    agora: () => agora,
  });
  return franquiaParaOPainel(sinal, guardada, agora);
}
