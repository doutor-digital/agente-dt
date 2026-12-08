/**
 * `chatwoot-um-cerebro` — a AGENDA RELIDA na franquia, na hora, antes de uma mensagem que fala de consulta sair.
 *
 * O problema: o portão decidia pelo `data_consulta`/`hora_consulta`/`situacao_consulta` da conversa, e esses campos só são gravados pela `chatwoot-agenda` a cada 15 min.
 * Se o paciente remarcou ou cancelou há 10 minutos, o lembrete saía com o dado velho («amanhã às 14h» para uma consulta que já não existe).
 *
 * A porta é a MESMA da `chatwoot-agenda` (`searchSchedules` + `searchClients` + `whatsDoCadastro` + `agendamentoQueVale` + `situacaoDoChatwoot`), sem inventar outra:
 * o paciente é achado pelo telefone da conversa (o cadastro com o nome do contato cujo WhatsApp é o dele; nome repetido com telefones diferentes NÃO casa) e a agenda
 * é a lista da franquia filtrada pelo nome do cadastro. Só há CALAR com PROVA (um agendamento dele que mostra outra coisa); sem prova — franquia fora, cadastro
 * não achado, nome ambíguo, teto de chamadas — o lembrete SEGUE com o dado do campo e o registro leva `agenda-sem-confirmar`: lembrete de consulta nunca deixa de sair.
 *
 * Teto e cache: a lista da janela (hoje−3 … hoje+14) é UMA leitura da franquia reaproveitada por todos os pacientes por `VALIDADE_DA_AGENDA_MS`; a busca do cadastro
 * por nome idem; o que passar de `MAX_CHAMADAS_POR_CICLO` chamadas à franquia num ciclo da régua vira `agenda-sem-confirmar`.
 */
import { logger } from './logger.js';
import { lerData } from './chatwoot-regua.js';
import type { Conferencia, ConsultaDaFranquia, PedidoDeConferencia } from './chatwoot-um-cerebro.js';
import { mesmoTelefone } from './chatwoot-lida.js';
import { normalizar } from './franquia-sync.js';
import { fonesDoNomeEmCache, guardarFonesDoNome, situacaoDoChatwoot, whatsDoCadastro } from './chatwoot-agenda.js';
import { searchClients, searchSchedules, somarDias, type SpineClient, type SpineResult, type SpineSchedule, type SpineUnit } from '../services/spine.service.js';

/** Quanto tempo a lista da agenda (e a busca do cadastro) lida vale. Curto: o paciente que remarcou há 10 min tem de aparecer no ciclo seguinte. */
export const VALIDADE_DA_AGENDA_MS = 3 * 60_000;
/** Chamadas à franquia (a lista da janela e cada busca de cadastro) que um ciclo da régua pode gastar com o portão. */
export const MAX_CHAMADAS_POR_CICLO = 25;
/** A janela relida: de 3 dias atrás (a falta de 48 h) a 14 dias à frente (como a `chatwoot-agenda`). */
export const DIAS_PARA_TRAS = 3;
export const DIAS_PARA_FRENTE = 14;
/** Quanto tempo uma busca de cadastro que falhou (e a franquia depois de 3 falhas seguidas) fica sem ser repetida. */
export const VALIDADE_DA_FALHA_MS = 60_000;
export const FALHAS_PARA_PARAR = 3;
/** pausa entre duas buscas de cadastro na franquia (a `chatwoot-agenda` usa 250 ms) */
export const PAUSA_ENTRE_BUSCAS_MS = 200;

/** As que dizem «você faltou»: valem só enquanto a consulta SEGUE como falta e o paciente não remarcou. */
const DE_FALTA = /^(falta-|sessao-falta)/;
/**
 * A sessão de quem está em tratamento é do CAMPO que a equipe mantém (`proxima_sessao`/`hora_sessao`: a régua o prefere à agenda, `chatwoot-regua.ts`) e a franquia pode
 * ter o mesmo horário um pouco diferente (15:00 no campo, 15:10 na franquia). Para estas só há CALAR com prova DIRETA: o mesmo dia e hora, e a franquia diz que aquele horário foi desmarcado ou já
 * foi atendido. «Não achei o horário, mas ele tem outro» não é prova: o lembrete segue.
 */
const SO_COM_PROVA_DIRETA = /^sessao-dia/;

const DE_PE: ReadonlySet<string> = new Set(['Agendado', 'Confirmado']);
const horaDe = (t: string | null | undefined): string | null => (t && /^\d{2}:\d{2}/.test(t) ? t.slice(0, 5) : null);
const veio = (s: SpineSchedule): ConsultaDaFranquia | null => (s.dayLocal ? { data: s.dayLocal, hora: horaDe(s.timeLocal), situacao: situacaoDoChatwoot(s) } : null);
const curto = (c: ConsultaDaFranquia): string => `${c.data}${c.hora ? ` ${c.hora}` : ''} (${c.situacao})`;

/**
 * PURA: o campo da conversa × os agendamentos DESTA pessoa na franquia (já filtrados por quem ela é). Só dá `mudou` com prova.
 * `lista` vazia nunca prova nada (pode ser nome escrito de outro jeito na agenda): `sem-confirmar`.
 */
export function compararComAFranquia(a: { regra: string; alvo: { data: string; hora: string | null } | null; lista: readonly SpineSchedule[]; hoje: string; /** a lista pode estar incompleta (a franquia tinha mais páginas que o teto, ou um nome da agenda do dia ficou sem cadastro lido): NUNCA cala, só confirma */ incompleta?: boolean }): Conferencia {
  const r = comparar(a);
  // lista incompleta: o registro que falta pode ser exatamente o que prova o contrário. Confirmar vale; calar não.
  if (a.incompleta && r.tipo === 'mudou') return { tipo: 'sem-confirmar', detalhe: `lista incompleta (${r.detalhe}); sem prova inteira, o lembrete segue` };
  return r;
}

function comparar(a: { regra: string; alvo: { data: string; hora: string | null } | null; lista: readonly SpineSchedule[]; hoje: string; incompleta?: boolean }): Conferencia {
  const dia = a.alvo ? lerData(a.alvo.data) : null;
  if (!dia) return { tipo: 'nao-se-aplica' };
  const horaCampo = a.alvo!.hora;
  // a lista cobre só [hoje − 3, hoje + 14]: uma consulta do campo FORA dessa janela não aparece nela mesmo estando intacta, e «não achei» não prova nada
  if (dia.iso < somarDias(a.hoje, -DIAS_PARA_TRAS) || dia.iso > somarDias(a.hoje, DIAS_PARA_FRENTE)) {
    return { tipo: 'sem-confirmar', detalhe: 'a data do campo está fora da janela de agenda lida (3 dias para trás, 14 para a frente)' };
  }
  if (!a.lista.length) return { tipo: 'sem-confirmar', detalhe: 'a franquia não tem agendamento desta pessoa na janela lida' };
  const doDia = a.lista.filter((s) => s.dayLocal === dia.iso);
  const noHorario = doDia.filter((s) => !horaCampo || horaDe(s.timeLocal) === horaCampo);
  const dePeDepois = a.lista.filter((s) => s.dayLocal && s.dayLocal >= a.hoje && DE_PE.has(situacaoDoChatwoot(s)));

  if (DE_FALTA.test(a.regra)) {
    // «faltou»: só vale enquanto a consulta SEGUE como falta e o paciente não marcou outra
    const faltou = noHorario.find((s) => situacaoDoChatwoot(s) === 'Não compareceu');
    const outra = noHorario.map(veio).find((c) => c && c.situacao !== 'Não compareceu' && c.situacao !== 'Remarcado');
    if (!faltou && noHorario.some((x) => situacaoDoChatwoot(x) === 'Remarcado')) return { tipo: 'sem-confirmar', detalhe: 'o registro da falta está Remarcado: a franquia pode ter movido o horário' };
    // Só ATENDIDO ou DESMARCADO provam mudança. A clínica aperta «Não veio» no CRM (`chatwoot-crm-enxuto-logica`, outro escritor do mesmo campo) e a
    // franquia pode seguir com AGENDADO/CONFIRMADO num horário que já passou: isso é a franquia atrasada, não o paciente que apareceu. Todo o resto: sem-confirmar.
    if (!faltou && outra) {
      if (outra.situacao === 'Atendido' || outra.situacao === 'Desmarcado') return { tipo: 'mudou', detalhe: `a franquia agora diz ${curto(outra)} para a consulta que o campo dá como falta`, consulta: outra };
      return { tipo: 'sem-confirmar', detalhe: `a franquia ainda diz ${curto(outra)} num horário que já passou: pode ser só o «Não veio» do CRM que ela não recebeu` };
    }
    // (`sessao-falta` hoje não chega aqui: a chave `faltou-sessao@…` traz o dia da MUDANÇA do campo, `alvoDaMensagem` devolve null e a conferência diz «nao-se-aplica»; a ressalva fica por defesa)
    // «já tem outra consulta marcada» só vale para a falta de CONSULTA (avaliação). Na falta de SESSÃO o paciente em tratamento já tem as próximas marcadas (o normal de um pacote): isso não é remarcar
    const nova = a.regra.startsWith('sessao-falta') ? undefined : dePeDepois.map(veio).find((c): c is ConsultaDaFranquia => !!c && (c.data > dia.iso || (c.data === dia.iso && (c.hora ?? '') > (horaCampo ?? ''))));
    if (nova) return { tipo: 'mudou', detalhe: `o paciente já tem outra consulta marcada (${curto(nova)})`, consulta: nova };
    if (faltou) return { tipo: 'confere', consulta: veio(faltou)! };
    return { tipo: 'sem-confirmar', detalhe: 'a franquia não tem agendamento nesse dia e horário' };
  }

  // lembrete / cobrança do sinal: a consulta do campo tem de seguir de pé, no mesmo dia e hora
  const dePe = noHorario.find((s) => DE_PE.has(situacaoDoChatwoot(s)));
  if (dePe) return { tipo: 'confere', consulta: veio(dePe)! };
  if (noHorario.some((x) => situacaoDoChatwoot(x) === 'Remarcado')) return { tipo: 'sem-confirmar', detalhe: 'o registro da consulta está Remarcado: a franquia pode ter movido o horário' };
  const outroEstado = noHorario.map(veio).find((c): c is ConsultaDaFranquia => !!c);
  if (outroEstado) return { tipo: 'mudou', detalhe: `a consulta do campo (${dia.iso}${horaCampo ? ` ${horaCampo}` : ''}) agora está ${outroEstado.situacao} na franquia`, consulta: outroEstado };
  // nada nesse dia/hora, mas ele tem consulta de pé em outro (a mais próxima): remarcou. Só para quem NÃO tem o horário no campo da equipe (`SO_COM_PROVA_DIRETA`)
  const nova = SO_COM_PROVA_DIRETA.test(a.regra) ? undefined : dePeDepois.map(veio).filter((c): c is ConsultaDaFranquia => !!c).sort((x, y) => `${x.data} ${x.hora ?? ''}`.localeCompare(`${y.data} ${y.hora ?? ''}`))[0];
  if (nova) return { tipo: 'mudou', detalhe: `a consulta do campo não está mais na franquia; ele tem ${curto(nova)}`, consulta: nova };
  // só passado/cancelado e nada nesse dia: sem prova do que houve
  return { tipo: 'sem-confirmar', detalhe: 'a franquia não tem agendamento desta pessoa nesse dia e horário' };
}

// ── as portas da franquia ─────────────────────────────────────────────────────────────────────────

export interface PortasDaFranquia {
  agenda(desde: string, ate: string): Promise<SpineResult<{ schedules: SpineSchedule[]; truncada?: boolean }>>;
  clientes(nome: string): Promise<SpineResult<{ clients: SpineClient[] }>>;
  /** hoje em Belém (AAAA-MM-DD) */
  hoje(agora: Date): string;
  /** o cache de 6 h «nome (normalizado) → WhatsApp do cadastro» que a `chatwoot-agenda` já mantém; ausente = só o cache deste conferidor */
  fonesEmCache?(nomeNormalizado: string): string[] | undefined;
  guardarFones?(nomeNormalizado: string, fones: string[]): void;
}

export function portasDaFranquia(unit: SpineUnit & { spineTimezone?: string | null }, slug?: string): PortasDaFranquia {
  return {
    agenda: (desde, ate) => searchSchedules(unit, { initialDate: desde, endDate: ate, rowsPerPage: 100 }),
    clientes: (nome) => searchClients(unit, nome, 20),
    hoje: (agora) => new Intl.DateTimeFormat('en-CA', { timeZone: unit.spineTimezone || 'America/Belem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora),
    ...(slug ? { fonesEmCache: (n: string) => fonesDoNomeEmCache(slug, n), guardarFones: (n: string, f: string[]) => guardarFonesDoNome(slug, n, f) } : {}),
  };
}

interface Guardado<T> {
  ate: number;
  valor: T;
}

/**
 * Um por unidade e por ciclo da régua: carrega o teto de chamadas. A pessoa é achada pelo TELEFONE da conversa, na mesma direção da `chatwoot-agenda`: cada nome da agenda
 * da janela → o(s) WhatsApp do cadastro com aquele nome (cache de 6 h compartilhado com a `chatwoot-agenda`, que já o preenche a cada 15 min) → o nome cujo telefone é o da
 * conversa. (O nome do contato no CRM é o do perfil do WhatsApp, não o do cadastro: achar pelo nome do contato resolvia 5 de 46 conversas.) Nome repetido com telefones
 * diferentes não casa; telefone dividido por duas pessoas (mãe e filha) compara a união dos agendamentos — qualquer um de pé que bata confirma, nunca o contrário.
 * Os nomes da agenda do DIA da consulta são consultados primeiro; o que não couber no teto fica sem consultar e a conferência vira `sem-confirmar` se não achou ninguém.
 */
export function criarConferidor(portas: PortasDaFranquia, opcoes: { teto?: number; validadeMs?: number; relogio?: () => number; pausa?: (ms: number) => Promise<void> } = {}) {
  const teto = opcoes.teto ?? MAX_CHAMADAS_POR_CICLO;
  const validade = opcoes.validadeMs ?? VALIDADE_DA_AGENDA_MS;
  const relogio = opcoes.relogio ?? Date.now;
  let chamadas = 0;
  const agendas = new Map<string, Guardado<{ schedules: SpineSchedule[]; truncada: boolean } | null>>();
  const fones = new Map<string, string[]>();
  /** busca de cadastro que FALHOU: não se repete até `ate` (uma franquia fora não pode gastar o teto inteiro tentando o mesmo nome, nem 25 nomes diferentes) */
  const falhou = new Map<string, number>();
  let falhasSeguidas = 0;
  let franquiaForaAte = 0;

  const gastar = (): boolean => {
    if (chamadas >= teto) return false;
    chamadas++;
    return true;
  };

  async function agendaDaJanela(hoje: string): Promise<{ schedules: SpineSchedule[]; truncada: boolean } | 'teto' | null> {
    const g = agendas.get(hoje);
    if (g && g.ate > relogio()) return g.valor;
    if (!gastar()) return 'teto';
    const r = await portas.agenda(somarDias(hoje, -DIAS_PARA_TRAS), somarDias(hoje, DIAS_PARA_FRENTE)).catch((err) => ({ ok: false as const, error: String(err) }));
    const valor = r.ok && r.data ? { schedules: r.data.schedules, truncada: !!r.data.truncada } : null;
    agendas.set(hoje, { ate: relogio() + (valor ? validade : 30_000), valor });
    return valor;
  }

  /** os WhatsApp do cadastro com este nome; undefined = não deu para saber (franquia fora ou teto) */
  async function fonesDoNome(norm: string, original: string): Promise<string[] | undefined> {
    const guardados = fones.get(norm) ?? portas.fonesEmCache?.(norm);
    if (guardados) return guardados;
    const agora = relogio();
    if ((falhou.get(norm) ?? 0) > agora || franquiaForaAte > agora) return undefined;
    if (!gastar()) return undefined;
    const r = await portas.clientes(original).catch(() => null);
    await (opcoes.pausa ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))))(PAUSA_ENTRE_BUSCAS_MS); // a mesma folga da `chatwoot-agenda` entre buscas de cadastro
    if (!r?.ok || !r.data) {
      falhou.set(norm, relogio() + VALIDADE_DA_FALHA_MS);
      // 3 falhas seguidas: a franquia está fora — as buscas seguintes esperam, em vez de gastar o teto de chamadas do ciclo
      if (++falhasSeguidas >= FALHAS_PARA_PARAR) franquiaForaAte = relogio() + VALIDADE_DA_FALHA_MS;
      return undefined;
    }
    falhasSeguidas = 0;
    const lidos = whatsDoCadastro(r.data.clients, original);
    fones.set(norm, lidos);
    portas.guardarFones?.(norm, lidos);
    return lidos;
  }

  return {
    chamadasGastas: () => chamadas,
    /** Relê a agenda DESTA pessoa na franquia agora e compara com o campo. Nunca lança: qualquer falha é `sem-confirmar`. */
    async conferir(p: PedidoDeConferencia): Promise<Conferencia> {
      try {
        if (!p.alvo) return { tipo: 'nao-se-aplica' };
        const fone = p.contato?.telefone;
        if (!fone) return { tipo: 'sem-confirmar', detalhe: 'a conversa não tem telefone para achar o cadastro' };
        const hoje = portas.hoje(p.agora);
        const agenda = await agendaDaJanela(hoje);
        if (agenda === 'teto') return { tipo: 'sem-confirmar', detalhe: `teto de ${teto} chamadas à franquia neste ciclo` };
        if (!agenda) return { tipo: 'sem-confirmar', detalhe: 'a franquia não respondeu (agenda)' };
        // os nomes da agenda, os do dia da consulta primeiro
        const nomes = new Map<string, { original: string; doDia: boolean }>();
        for (const x of agenda.schedules) {
          const n = normalizar(x.clientName);
          if (!n) continue;
          const doDia = x.dayLocal === p.alvo.data;
          const antes = nomes.get(n);
          nomes.set(n, { original: antes?.original ?? x.clientName!, doDia: !!antes?.doDia || doDia });
        }
        const ordem = [...nomes.entries()].sort((x, y) => Number(y[1].doDia) - Number(x[1].doDia));
        const donos: string[] = [];
        let semSaber = 0;
        /** algum nome da agenda do DIA da consulta ficou sem cadastro lido: o dono do telefone pode ser ele (mãe e filha no mesmo telefone), então a lista está incompleta */
        let nomeDoDiaSemResposta = false;
        /** um nome do dia tem mais de um WhatsApp e um é o desta conversa: não dá para dizer quem é o dono */
        let ambiguo = false;
        for (const [n, { original, doDia }] of ordem) {
          // achado o dono, só os nomes do DIA da consulta ainda importam (telefone dividido entre duas pessoas); os outros não gastam chamada da franquia
          if (donos.length && !doDia) break;
          const f = await fonesDoNome(n, original);
          if (!f) {
            semSaber++;
            if (doDia) nomeDoDiaSemResposta = true;
            continue;
          }
          if (f.length === 1 && mesmoTelefone(f[0]!, fone)) donos.push(n);
          // o cadastro tem MAIS de um WhatsApp e um deles é o desta conversa (cadastro duplicado, mãe no mesmo número): não dá para dizer quem é o dono
          else if (doDia && f.length > 1 && f.some((x) => mesmoTelefone(x, fone))) {
            nomeDoDiaSemResposta = true;
            ambiguo = true;
          }
        }
        if (!donos.length) return { tipo: 'sem-confirmar', detalhe: ambiguo ? 'um nome da agenda do dia tem mais de um WhatsApp no cadastro e um deles é o desta conversa: não dá para dizer quem é o dono' : semSaber ? `não consultei o cadastro de ${semSaber} nome(s) da agenda (teto de ${teto} chamadas ou franquia fora)` : 'ninguém na agenda da janela tem este telefone' };
        const lista = agenda.schedules.filter((s) => donos.includes(normalizar(s.clientName)));
        return compararComAFranquia({ regra: p.regra, alvo: p.alvo, lista, hoje, incompleta: agenda.truncada || nomeDoDiaSemResposta });
      } catch (err) {
        logger.warn({ err: String(err) }, 'chatwoot-um-cerebro: não consegui reler a agenda — segue com o campo');
        return { tipo: 'sem-confirmar', detalhe: 'erro ao reler a agenda' };
      }
    },
  };
}

export type ConferidorDaAgenda = ReturnType<typeof criarConferidor>;
