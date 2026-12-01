/**
 * Trava da unidade de atendimento — nada é criado na franquia a partir de um cartão que não é da cidade dela.
 *
 * Por quê (14/10/2026): a conta Kommo de Petrópolis (`doutorhernialvp`) atende DUAS clínicas, Petrópolis e Caxias
 * (campo `⌂ Unidade de atendimento` no cartão), mas a unidade do agente só tem o token da franquia de PETRÓPOLIS.
 * Marcar, remarcar ou cadastrar um paciente de Caxias por aqui o põe na agenda e na base de Petrópolis. Regra do
 * João (14/10): "marcar a consulta ou cadastrar o lead tem que ser de acordo com a unidade correta".
 *
 * Vale para toda escrita que CRIA algo na franquia a partir de um cartão: marcar pelo widget; consultar horários
 * (a sondagem marca e desmarca), cadastrar, agendar e remarcar da Sofia; espelho de lead e cadastro de paciente
 * (webhook e painel). Cancelar e confirmar uma consulta que JÁ está na agenda desta franquia não travam: não criam
 * nada no lugar errado, e travar impediria desfazer uma marcação errada.
 *
 * Na conta com unidade de atendimento (as de `REGRAS_POR_UNIDADE`, hoje só Petrópolis):
 *  - cartão da cidade da franquia (`cidadeDaFranquia`) → segue normal;
 *  - cartão de OUTRA cidade → recusa, sem chamar a franquia;
 *  - campo VAZIO → recusa: a SDR escolhe a unidade antes de marcar ou cadastrar (exceto com a divisão desfeita, abaixo);
 *  - cartão que não deu para ler (sem lead, Kommo fora) → recusa. Trava que falha aberta não é trava.
 * Nas outras unidades nada muda: a função devolve null na hora, sem nem ler o Kommo.
 *
 * DIVISÃO DESFEITA (01/12/2026): quando TODAS as linhas da conta em `unit_crm_compartilhado` estão em `ativo=false` e as
 * irmãs têm Kommo PRÓPRIO (Petrópolis × Caxias, 12/11: o João separou os dois Kommos), o campo VAZIO deixa de recusar — o
 * Kommo é só desta cidade, então cartão sem unidade é da franquia (`contaSemDivisao`, lida com cache de 30 s). Cartão marcado
 * com OUTRA cidade segue recusado. `ativo=false` com o Kommo ainda compartilhado NÃO conta: tudo como antes.
 *
 * RESERVA (14/10/2026, PR #58): quando a conta tem a divisão gravada em `unit_crm_compartilhado` — Petrópolis e
 * Caxias como duas unidades, cada uma com o seu token —, quem decide é o roteamento (`crm-compartilhado.ts`:
 * Caxias escreve com o token de Caxias, vazio recusa) com a trava de escrita (`trava-escrita-franquia.ts`) por
 * trás, e esta função sai do caminho. Sem a divisão gravada, ela vale como sempre. Assim o deploy é seguro antes
 * e depois do script de ligar, em qualquer ordem.
 */
import type { Unit } from '@prisma/client';
import { createKommoClient, type KommoClient, type KommoLead } from '../services/kommo.service.js';
import { logger } from './logger.js';
import { normalizarNome } from './kommo-schema.js';
import { CAMPO_UNIDADE, REGRAS_POR_UNIDADE, type RegrasDaUnidade } from './unidade-por-canal.js';
import { divisaoDesfeita, grupoDaUnidade } from './crm-compartilhado.js';

export type CodigoTrava = 'unidade_de_outra_cidade' | 'unidade_vazia' | 'unidade_ilegivel';

export interface TravaDaFranquia {
  codigo: CodigoTrava;
  /** Frase pronta para a SDR (widget, painel). */
  motivo: string;
  /** O que a Sofia recebe da ferramenta no lugar do cadastro ou da marcação. */
  paraIa: string;
  /** Curto, para tarefa de alerta e log: "cartão de Caxias". */
  resumo: string;
}

/** As regras da conta com unidade de atendimento; null = unidade comum (a trava não existe para ela). */
export function regrasDaUnidade(slug: string | null | undefined): RegrasDaUnidade | null {
  if (!slug || !Object.prototype.hasOwnProperty.call(REGRAS_POR_UNIDADE, slug)) return null;
  return REGRAS_POR_UNIDADE[slug];
}

/** As cidades da conta, a da franquia primeiro, sem repetir: "Petrópolis ou Caxias". */
function cidadesDa(regras: RegrasDaUnidade): string[] {
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const c of [regras.cidadeDaFranquia, ...Object.values(regras.contasDeAnuncio), ...Object.values(regras.ddd)]) {
    const chave = normalizarNome(c);
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push(c);
  }
  return saida;
}

/**
 * O valor do `⌂ Unidade de atendimento` no cartão (pelo nome do campo, sem id fixo); null se vazio. Nome exato
 * primeiro, como o robô `unidade-por-canal` acha o campo; sem acento/símbolo só se o exato não vier.
 */
export function unidadeNoCartao(lead: Pick<KommoLead, 'custom_fields_values'>): string | null {
  const campos = lead.custom_fields_values ?? [];
  const alvo = normalizarNome(CAMPO_UNIDADE);
  const campo =
    campos.find((f) => (f.field_name ?? '').trim() === CAMPO_UNIDADE) ?? campos.find((f) => normalizarNome(f.field_name ?? '') === alvo);
  const v = campo?.values?.[0]?.value;
  return v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim();
}

const ILEGIVEL: TravaDaFranquia = {
  codigo: 'unidade_ilegivel',
  motivo: 'Não consegui ler a unidade de atendimento do cartão agora. Nada foi feito na franquia. Tente de novo em instantes.',
  paraIa: 'RECUSADO: não consegui ler a unidade de atendimento do cartão. Não cadastre nem mexa na agenda: transfira para a equipe.',
  resumo: 'não consegui ler a unidade de atendimento do cartão',
};

/**
 * Puro. `noCartao` = valor do campo (null se vazio). null = pode escrever na franquia.
 * `vazioEDaFranquia`: a divisão da conta foi desfeita (Kommo só desta cidade) — campo vazio é da franquia; só o cartão
 * marcado com OUTRA cidade continua recusado.
 */
export function travaPeloCampo(
  regras: RegrasDaUnidade | null,
  noCartao: string | null,
  ajustes: { vazioEDaFranquia?: boolean } = {},
): TravaDaFranquia | null {
  if (!regras) return null;
  const valor = noCartao?.trim() || null;
  if (!valor && ajustes.vazioEDaFranquia) return null;
  if (!valor) {
    const cidades = cidadesDa(regras).join(' ou ');
    return {
      codigo: 'unidade_vazia',
      motivo: `Escolha a unidade de atendimento do cartão (${cidades}) antes de marcar ou cadastrar.`,
      paraIa:
        `RECUSADO: o cartão ainda não diz a unidade de atendimento (${cidades}) e por aqui só dá para mexer na agenda de ` +
        `${regras.cidadeDaFranquia}. Não cadastre nem mexa na agenda: transfira para a equipe escolher a unidade.`,
      resumo: 'cartão sem unidade de atendimento',
    };
  }
  if (normalizarNome(valor) === normalizarNome(regras.cidadeDaFranquia)) return null;
  return {
    codigo: 'unidade_de_outra_cidade',
    motivo: `Este paciente é de ${valor}. Marque na agenda de ${valor}. A marcação pelo widget para ${valor} chega na próxima atualização.`,
    paraIa:
      `RECUSADO: este paciente é de ${valor} e por aqui só dá para mexer na agenda de ${regras.cidadeDaFranquia}. ` +
      `Não cadastre, não marque, não remarque e não ofereça horário: transfira para a equipe cuidar na agenda de ${valor}.`,
    resumo: `cartão de ${valor}; esta unidade só tem a agenda de ${regras.cidadeDaFranquia}`,
  };
}

/**
 * A trava para um cartão, antes de qualquer escrita na franquia. Unidade comum: null na hora, sem ler o Kommo.
 * `kommo` = o cliente que o chamador já tem (senão cria um com o token da unidade).
 */
export async function travaDaUnidadeDeAtendimento(
  unit: Unit,
  leadId: number | null | undefined,
  kommo?: Pick<KommoClient, 'getLead'> | null,
  deps: { divisaoDesfeita?: (unit: Pick<Unit, 'id' | 'kommoSubdomain'>) => Promise<boolean> } = {},
): Promise<TravaDaFranquia | null> {
  const regras = regrasDaUnidade(unit.slug);
  if (!regras) return null;
  // Divisão gravada: o roteamento por unidade do cartão decide (ver o cabeçalho). Sem ela, a trava vale.
  if (await grupoDaUnidade(unit.id)) return null;

  let trava: TravaDaFranquia | null = ILEGIVEL;
  if (leadId && Number.isInteger(leadId) && leadId > 0) {
    const cliente = kommo ?? (unit.kommoAccessToken ? createKommoClient(unit) : null);
    const lead = cliente ? await cliente.getLead(leadId).catch(() => null) : null;
    if (lead) {
      const valor = unidadeNoCartao(lead);
      // Petrópolis, 01/12/2026: desde 12/11 o Kommo é só de Petrópolis (divisão desfeita) e 136 de 312 cartões novos têm o
      // campo vazio — a trava de campo vazio travava a marcação da Sofia justo na hora de oferecer o horário. Só lê a
      // divisão quando o campo vem vazio (o único caso em que ela muda a resposta).
      const vazioEDaFranquia = !valor && (await (deps.divisaoDesfeita ?? divisaoDesfeita)(unit));
      trava = travaPeloCampo(regras, valor, { vazioEDaFranquia });
    }
  }
  if (trava) logger.warn({ unit: unit.slug, leadId, codigo: trava.codigo }, 'trava da unidade de atendimento: não escrevi na franquia');
  return trava;
}
