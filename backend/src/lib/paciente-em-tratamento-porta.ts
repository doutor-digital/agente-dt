/**
 * A porta do webhook para `calar-paciente-em-tratamento`: junta o que a decisão pura (`paciente-em-tratamento.ts`) precisa
 * (telefone, funil, vínculo com a franquia) e, quando manda calar, deixa a nota. Nunca lança: qualquer falha = a Sofia responde.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { createKommoClient, type KommoClient } from '../services/kommo.service.js';
import { esquemaDaUnidade } from './kommo-schema.js';
import { contatoPrincipal } from './kommo-lead-util.js';
import { avisoRecente, marcarAviso } from './aviso-dedupe.js';
import { agendarIndice } from './franquia-indice-telefones.js';
import { ehNumeroInterno, lerNumerosInternos } from './numeros-internos.js';
import { VALIDADE_DA_MARCA_DIAS, naoPacienteManualLigada, telefoneMarcadoNaoPaciente } from './nao-paciente-manual.js';
import { tiposNaoPacienteLigado } from './nao-paciente-tipos.js';
import { equipeDoRhConhecida, telefoneDaEquipeDoRh } from './equipe-rh.js';
import {
  calarPacienteEstado,
  consultarFranquia,
  decidir,
  notaNaoPaciente,
  notaEquipeRh,
  notaNumeroInterno,
  notaPacienteEmTratamento,
  ehFunilComercial,
  precisaConsultarFranquia,
  REGRA_NOTA_EQUIPE_RH,
  REGRA_NOTA_INTERNO,
  REGRA_NOTA_NAO_PACIENTE,
  REGRA_NOTA_PACIENTE,
  type Decisao,
  type SinalDaFranquia,
} from './paciente-em-tratamento.js';
import type { Estado } from './automacoes-estado.js';

export interface ResultadoDaPorta {
  estado: Exclude<Estado, 'desligado'>;
  decisao: Decisao;
  sinal: SinalDaFranquia | null;
  /** a nota foi deixada agora (só no estado ligado, 1x/dia por lead) */
  anotou: boolean;
}

/**
 * VOLUME: com SÓ a chave `nao-paciente-tipos` ligada a porta rodaria em TODA mensagem (2 chamadas ao Kommo + consultas ao banco). Quem já foi conferido e não é da
 * equipe nem marcado fica anotado por alguns minutos: a mesma conversa não repete a conferência a cada mensagem. Só vale no modo «só equipe» (a porta de
 * tratamento, quando ligada, segue como sempre) e só guarda o «nada a fazer» — um calar nunca fica em cache. Memória do processo; reiniciar zera.
 */
const SEM_INDICIO_MS = 10 * 60_000;
const semIndicio = new Map<string, number>();
export function _esquecerSemIndicioParaTeste(): void {
  semIndicio.clear();
}

/** `null` = chave desligada, ou nada a decidir (falha ao ler o cartão): a Sofia segue como sempre. */
export async function portaPacienteEmTratamento(args: { unit: Unit; leadId: number; contactId: string | null; humanMessage: string; /** só o teste troca o Kommo */ cliente?: KommoClient; /** o Salesbot: só a parte «equipe / já marcado» (nunca a franquia nem «paciente em tratamento»), mesmo com a `calar-paciente-em-tratamento` ligada; exige a chave dos tipos */ soEquipe?: boolean; /** o chamador já desistiu de esperar (o teto de 3 s do Salesbot) e a Sofia vai responder: a porta NÃO deixa a nota «a Sofia não responde», que seria mentira */ desistiu?: () => boolean }): Promise<ResultadoDaPorta | null> {
  const { unit, leadId, contactId, humanMessage } = args;
  const estadoDaChave = calarPacienteEstado(unit.slug);
  // A chave `nao-paciente-tipos` (3 pilotas + Parauapebas) liga SÓ a parte «equipe / não-paciente já marcado» desta porta, mesmo com a
  // `calar-paciente-em-tratamento` desligada: aí a franquia NÃO é consultada e «paciente em tratamento» não cala ninguém (a regra de hoje).
  if (args.soEquipe && !tiposNaoPacienteLigado(unit.slug)) return null;
  const soEquipe = (estadoDaChave === 'desligado' || args.soEquipe === true) && tiposNaoPacienteLigado(unit.slug);
  if (estadoDaChave === 'desligado' && !soEquipe) return null;
  const estado: Exclude<Estado, 'desligado'> = soEquipe || estadoDaChave === 'desligado' ? 'ligado' : estadoDaChave;
  try {
    const chaveCache = `${unit.id}:${leadId}`;
    if (soEquipe && (semIndicio.get(chaveCache) ?? 0) > Date.now()) return null;
    // CUSTO (documentado): com o RH fora do ar `conferiuTudo` fica falso e nada vira «sem indício»: cada mensagem paga getLead + telefone do contato (2 chamadas ao Kommo) até o RH voltar. É o preço de não
    // guardar como certeza um «não é da equipe» que foi só falta de resposta; o teto de 3 s do Salesbot e a lista velha em memória (que segue valendo) limitam o estrago.
    const kommo = args.cliente ?? createKommoClient(unit);
    const lead = await kommo.getLead(leadId);
    let funil: string | null = null;
    try {
      if (lead.pipeline_id && lead.status_id) funil = (await esquemaDaUnidade(unit, kommo)).nomeDoStatus(lead.pipeline_id, lead.status_id)?.pipeline ?? null;
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'paciente-em-tratamento: não li o esquema da conta (segue sem calar)');
    }
    // fora do COMERCIAL e sem lista de internos não há o que decidir: nem telefone, nem banco, nem franquia
    if (!ehFunilComercial(funil) && lerNumerosInternos().chaves.size === 0 && !naoPacienteManualLigada(unit.slug) && !soEquipe) return null;

    const idContato = contactId && Number.isFinite(Number(contactId)) ? Number(contactId) : contatoPrincipal(lead);
    const telefone = idContato ? await kommo.getContactPhone(idContato).catch(() => null) : null;

    // interno = a lista escrita à mão (`NUMEROS_INTERNOS`) OU um colaborador ativo do RH (equipe-rh.ts; só onde a chave dos tipos está ligada)
    const daListaInterna = !!telefone && ehNumeroInterno(telefone);
    const doRh = !daListaInterna && !!telefone && (await telefoneDaEquipeDoRh(unit.slug, telefone));
    const interno = daListaInterna || doRh;
    // O que é NOVO (prazo de `VALIDADE_DA_MARCA_DIAS` e «paciente vence») vale SÓ onde a chave `nao-paciente-tipos` está ligada. Só com a `nao-paciente-manual`, a porta age
    // exatamente como antes: a marca que a equipe pôs à mão (funcionário de Petrópolis, currículo) vale para sempre e não olha idClient nem funil.
    const regraNova = tiposNaoPacienteLigado(unit.slug);
    // telefone que a equipe já marcou como não-paciente nesta unidade (automação nao-paciente-manual + chave dos tipos): motivo e nota próprios.
    // Com a chave nova: PACIENTE VENCE (cartão com idClient, ou fora do funil COMERCIAL — tratamento, pós-consulta — nunca é calado pela marca) e a marca vale por
    // `VALIDADE_DA_MARCA_DIAS` (ex-candidato que volta com dor lombar é lead de novo).
    const funilForaDoComercial = regraNova && funil !== null && !ehFunilComercial(funil);
    let conferiuTudo = !!telefone && equipeDoRhConhecida(); // telefone lido e lista do RH na mão: «não é da equipe» é resposta, não silêncio
    const marcado =
      !interno &&
      !funilForaDoComercial &&
      !!telefone &&
      (await telefoneMarcadoNaoPaciente(unit, telefone, regraNova ? { validadeDias: VALIDADE_DA_MARCA_DIAS, aoFalhar: () => (conferiuTudo = false) } : {}));
    // só é preciso saber do idClient se há algo a calar (interno/marcado) ou se a porta de tratamento vai consultar a franquia
    // O colaborador do RH TAMBÉM perde para o paciente (mesma regra da marca): quem é da equipe E tem idClient na franquia, ou está num funil fora do COMERCIAL (tratamento), é atendido. Só o
    // número da lista escrita à mão (`NUMEROS_INTERNOS`: números da rede, não pessoas de RH) segue calando sempre, como era.
    const temIdClient =
      daListaInterna || (soEquipe && !marcado && !doRh)
        ? false
        : !!(await prisma.spineLeadLink.findFirst({ where: { unitId: unit.id, kommoLeadId: leadId, spineIdClient: { not: null } }, select: { id: true } }));
    const naoPaciente = marcado && !(regraNova && temIdClient);
    const equipeRh = doRh && !(regraNova && (temIdClient || funilForaDoComercial));
    const base = { interno: daListaInterna || equipeRh, temIdClient, funil };
    let sinal: SinalDaFranquia | null = null;
    if (!naoPaciente && !soEquipe && precisaConsultarFranquia(base)) {
      // o índice de telefones da franquia precisa existir para a pergunta ter resposta; é idempotente (1 carga por dia)
      agendarIndice(unit);
      sinal = await consultarFranquia(unit, telefone);
    }
    const decisao: Decisao = naoPaciente
      ? { calar: true, motivo: 'nao_paciente', detalhe: 'telefone marcado como não-paciente (funcionário/currículo) nesta unidade' }
      : equipeRh
        ? { calar: true, motivo: 'equipe_rh', detalhe: 'telefone de colaborador ativo do RH desta unidade' }
        : decidir({ ...base, sinal });

    let anotou = false;
    if (decisao.calar && estado === 'ligado' && !args.desistiu?.()) {
      const regra =
        decisao.motivo === 'numero_interno'
          ? REGRA_NOTA_INTERNO
          : decisao.motivo === 'equipe_rh'
            ? REGRA_NOTA_EQUIPE_RH
            : decisao.motivo === 'nao_paciente'
              ? REGRA_NOTA_NAO_PACIENTE
              : REGRA_NOTA_PACIENTE;
      if (!(await avisoRecente(unit.id, leadId, regra))) {
        const texto =
          decisao.motivo === 'numero_interno'
            ? notaNumeroInterno(humanMessage)
            : decisao.motivo === 'equipe_rh'
              ? notaEquipeRh(humanMessage)
              : decisao.motivo === 'nao_paciente'
                ? notaNaoPaciente(humanMessage)
                : notaPacienteEmTratamento(humanMessage);
        try {
          if (args.desistiu?.()) return { estado, decisao, sinal, anotou: false };
          const nota = await kommo.addLeadNote(leadId, texto);
          if (nota?.id) {
            await marcarAviso(unit.id, leadId, regra);
            anotou = true;
          }
        } catch (err) {
          logger.warn({ err: String(err), unit: unit.slug, leadId }, 'paciente-em-tratamento: falha ao deixar a nota (segue calada)');
        }
      }
    }
    // só guarda o «nada a fazer» quando TODA conferência respondeu (telefone lido, RH conhecido, banco ok): falha de uma delas não vira certeza por 10 min
    if (soEquipe && !decisao.calar && conferiuTudo) {
      if (semIndicio.size > 5000) semIndicio.clear();
      semIndicio.set(chaveCache, Date.now() + SEM_INDICIO_MS);
    }
    return { estado, decisao, sinal, anotou };
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'paciente-em-tratamento: porta falhou — a Sofia responde como sempre');
    return null;
  }
}
