/**
 * O SINAL JÁ PAGO VALE PARA A NOVA CONSULTA? (Boa Vista, decisão do João de 26/12/2026: «na remarcação vale o sinal que o paciente já pagou; a Sofia NÃO pede outro Pix».)
 *
 * «Sinal pago e ainda não gasto» = o comprovante foi lido e ACEITO pelo código para uma consulta que NÃO se realizou (desmarcada, cancelada). Gasto = a consulta foi atendida: a consulta nova pede a taxa de novo.
 * A PROVA é uma cadeia que o código confere (nunca o texto da conversa):
 *  1. há um comprovante LIDO (foto/PDF lido pelo servidor) de negociação anterior, com E2E (`comprovanteDeNegociacaoAnterior`);
 *  2. a linha do banco desse E2E (`comprovantes_pix_usados`) é DESTE paciente (unidade + lead) e traz a data da consulta que ele pagou;
 *  3. a consulta que está desmarcada/cancelada (franquia ou cartão «Desmarcou»/«Cancelada») tem EXATAMENTE essa data: o sinal pagou aquela consulta, e ela não aconteceu;
 *  4. o paciente não faltou (quem faltou vai para a equipe), não é paciente em tratamento e não tem consulta ainda por vir (aí é remarcar, que não pede taxa).
 * Qualquer elo faltando = nada é reaproveitado e a taxa é pedida como sempre (o lado seguro). O resultado alimenta, pela MESMA decisão, o texto da Sofia, a análise do comprovante (`analisarConversa`, opção `reuso`)
 * e a reserva do E2E no `agendar_consulta`: o prompt nunca diz «vale» onde a ferramenta recusa.
 */

import { comprovanteDeNegociacaoAnterior, type LeituraGuardada, type MensagemDaConversa } from '../lib/comprovante-pix.js';

export interface LinhaDoE2E {
  unitId: string;
  kommoLeadId: number;
  /** «AAAA-MM-DDTHH:mm» da consulta que este comprovante pagou (gravada ao marcar) */
  consultaEm: string | null;
}

/** «AAAA-MM-DDTHH:mm»: a data e a hora até o minuto, sem segundos nem fuso (as duas fontes escrevem em hora local da unidade). */
export const minutoDaConsulta = (s: string | null | undefined): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(s ?? '').trim());
  return m ? `${m[1]}T${m[2]}` : null;
};

export interface EntradaDoSinal {
  /** o E2E do comprovante lido mais recente de negociação anterior (`comprovanteDeNegociacaoAnterior`) */
  e2eCandidato: string | null;
  /** a linha desse E2E no banco (`null` = não há) */
  linha: LinhaDoE2E | null;
  /** a consulta desmarcada/cancelada, em hora local «AAAA-MM-DDTHH:mm» (`calcularEtapa`: franquia «cancelada» ou cartão «Desmarcou»/«Cancelada») */
  consultaCanceladaEm: string | null;
  /** o cartão diz que ele FALTOU (só «não compareceu|faltou|no-show»; nunca «desmarc|cancelad») */
  faltouPassada: boolean;
  /** funil de tratamento / ganho */
  ehPaciente: boolean;
  /** já existe consulta ainda por vir (é remarcar, não marcar) */
  temConsultaPorVir: boolean;
  unitId: string;
  leadId: number;
}

export interface SinalReaproveitavel {
  e2e: string;
  /** a data da consulta cancelada que este sinal pagou: a reserva do E2E só troca de consulta se a linha ainda tem ESTA data */
  consultaEm: string;
}

export function sinalReaproveitavel(e: EntradaDoSinal): SinalReaproveitavel | null {
  if (!e.e2eCandidato || !e.linha) return null;
  if (e.faltouPassada || e.ehPaciente || e.temConsultaPorVir) return null;
  const cancelada = minutoDaConsulta(e.consultaCanceladaEm);
  const paga = minutoDaConsulta(e.linha.consultaEm);
  if (!cancelada || !paga || cancelada !== paga) return null;
  if (e.linha.unitId !== e.unitId || e.linha.kommoLeadId !== e.leadId) return null;
  return { e2e: e.e2eCandidato, consultaEm: paga };
}

/** O que o cartão e a consulta dizem (`ResultadoDaEtapa.contextoDoSinal`, de `calcularEtapa`). */
export interface ContextoDoSinal {
  faltou: boolean;
  consultaCanceladaEm: string | null;
  ehPaciente: boolean;
  consultaPorVir: boolean;
}

/**
 * A prova inteira, a partir do histórico (as leituras guardadas pelo servidor e as marcas das ferramentas), do cartão/consulta (`contexto`) e do banco (`linhaDoE2E`). Usada pelo grafo e pelos testes:
 * o mesmo caminho, sem `sinalAceito` escrito à mão.
 */
export async function provaDoSinalDaConversa(p: {
  /** a unidade é de regra de preço própria (Boa Vista) E a chave `preco-depois-da-dor` está LIGADA: sem isso nada é reaproveitado e o `agendar_consulta` fica exatamente como era (a chave desligada não muda a ferramenta) */
  ativa: boolean;
  mensagens: ReadonlyArray<MensagemDaConversa>;
  leituras: ReadonlyMap<string, LeituraGuardada>;
  contexto: ContextoDoSinal | undefined;
  linhaDoE2E: (e2e: string) => Promise<LinhaDoE2E | null>;
  unitId: string;
  leadId: number | undefined;
}): Promise<SinalReaproveitavel | null> {
  if (!p.ativa || !p.contexto?.consultaCanceladaEm || !p.leadId) return null;
  const candidato = comprovanteDeNegociacaoAnterior(p.mensagens, p.leituras);
  if (!candidato) return null;
  return sinalReaproveitavel({
    e2eCandidato: candidato.e2e,
    linha: await p.linhaDoE2E(candidato.e2e),
    consultaCanceladaEm: p.contexto.consultaCanceladaEm,
    faltouPassada: p.contexto.faltou,
    ehPaciente: p.contexto.ehPaciente,
    temConsultaPorVir: p.contexto.consultaPorVir,
    unitId: p.unitId,
    leadId: p.leadId,
  });
}
