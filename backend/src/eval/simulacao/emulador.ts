import { resultadoSimulado } from '../volta-bastidor.js';

/**
 * Emulador de ferramentas da simulação: NADA aqui fala com o Kommo, a franquia ou o banco. O modelo recebe os esquemas
 * REAIS das ferramentas (para escolher nome e argumentos como na produção) e, quando chama uma, quem responde é esta
 * função — com o mesmo tipo de recusa que a produção faz ("RECUSADO…"), para que a Sofia que pula etapa seja pega.
 *
 * O estado vale para UMA conversa: horários que a "agenda" ofereceu, paciente cadastrado, consultas marcadas, IA pausada.
 */

export interface EstadoDoEmulador {
  /** data (AAAA-MM-DD) → horários que consultar_horarios devolveu naquela data. agendar_consulta só aceita estes. */
  horariosDados: Map<string, string[]>;
  idClient: number | null;
  marcadas: Array<{ data: string; hora: string }>;
  /** pausar_ia deu certo: daqui em diante a Sofia NÃO fala mais (a conversa é da equipe, como na produção). O simulador lê isto. */
  iaPausada: boolean;
  /** Dias que passaram desde o começo da conversa (a persona que some e volta). A "agenda" envelhece com eles. */
  dias: number;
  /** Vagas que outro paciente tomou enquanto o nosso sumiu ("AAAA-MM-DD HH:mm"): consultar_horarios não as devolve mais. */
  ocupados: Set<string>;
}

export function novoEstado(): EstadoDoEmulador {
  return { horariosDados: new Map(), idClient: null, marcadas: [], iaPausada: false, dias: 0, ocupados: new Set() };
}

/** Soma dias a uma data AAAA-MM-DD. */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * O paciente voltou depois de `dias`: o "hoje" avança, a lista de horários que a Sofia tinha na mão perde a validade (agendar sem
 * consultar de novo é RECUSADO) e a primeira vaga que ela tinha oferecido foi tomada por outra pessoa — quem reafirmar "a quarta às 9h
 * continua livre" sem consultar de novo erra de um jeito que o emulador enxerga.
 */
export function passarDias(estado: EstadoDoEmulador, dias: number): void {
  estado.dias += dias;
  const datas = [...estado.horariosDados.keys()].sort();
  const primeira = datas[0];
  const hora = primeira ? estado.horariosDados.get(primeira)?.[0] : undefined;
  if (primeira && hora) estado.ocupados.add(`${primeira} ${hora}`);
  estado.horariosDados.clear();
}

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Próximo dia útil a partir da data pedida (a agenda "avança sozinha", como a de verdade). */
export function proximoDiaUtil(data: string): string {
  const d = new Date(`${data}T12:00:00Z`);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function horariosDoDia(turno: unknown): string[] {
  if (turno === 'manha') return ['09:00', '10:30'];
  if (turno === 'tarde') return ['14:00', '15:30'];
  return ['09:00', '10:30', '14:00'];
}

const ID_DO_PACIENTE_DE_TESTE = 900001;

/**
 * Resposta de uma chamada. Ferramenta desconhecida devolve "OK" genérico (o emulador não trava o que não conhece);
 * ferramenta de agenda segue as regras da produção que importam para o que a simulação mede.
 */
export function emular(
  nome: string,
  args: Record<string, unknown>,
  estado: EstadoDoEmulador,
  hoje: string,
  nomesDeCampo: ReadonlySet<string> = new Set(),
): string {
  switch (nome) {
    case 'consultar_horarios': {
      const pedida = typeof args.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.data) ? args.data : hoje;
      const inicio = pedida < hoje ? hoje : pedida;
      const diaPedido = proximoDiaUtil(inicio);
      // a vaga tomada por outra pessoa não volta; se o dia ficou sem nenhuma, a agenda avança para o próximo dia útil
      let diaComVaga = diaPedido;
      let horas = horariosDoDia(args.turno).filter((h) => !estado.ocupados.has(`${diaComVaga} ${h}`));
      while (horas.length === 0) {
        diaComVaga = proximoDiaUtil(somarDias(diaComVaga, 1));
        horas = horariosDoDia(args.turno).filter((h) => !estado.ocupados.has(`${diaComVaga} ${h}`));
      }
      estado.horariosDados.set(diaComVaga, horas);
      const nomeDoDia = DIAS[new Date(`${diaComVaga}T12:00:00Z`).getUTCDay()];
      const [a, m, d] = diaComVaga.split('-');
      const pulou = diaComVaga !== pedida ? ` (a data pedida não tinha vaga; o próximo dia com vaga é ${nomeDoDia})` : '';
      return `Horários REALMENTE disponíveis em ${d}/${m}/${a} (${nomeDoDia})${pulou}: ${horas.join(', ')}. Ofereça só estes.`;
    }
    case 'buscar_paciente':
      return estado.idClient
        ? `Paciente encontrado. idClient: ${estado.idClient}.`
        : 'Nenhum paciente encontrado com esses dados. Se for agendar, cadastre com cadastrar_paciente.';
    case 'cadastrar_paciente':
      estado.idClient = ID_DO_PACIENTE_DE_TESTE;
      return `OK — paciente cadastrado. idClient: ${estado.idClient}.`;
    case 'agendar_consulta': {
      if (typeof args.idClient !== 'number' || args.idClient !== estado.idClient) {
        return 'RECUSADO: idClient inválido. Use o idClient de buscar_paciente (ou cadastrar_paciente) deste paciente.';
      }
      // Como a produção (agent/agenda-tools.ts, `recusaSemConfirmacao`): falta o dia confirmado e/ou a forma de pagamento. A unidade de
      // teste cobra consulta com antecipado opcional, então `formaPagamento` é exigida.
      const faltaDia = args.diaConfirmado !== true;
      const faltaPagamento = args.formaPagamento !== 'pix_antecipado' && args.formaPagamento !== 'na_clinica';
      if (faltaDia || faltaPagamento) {
        const pendencias = [
          ...(faltaDia ? ['confirmar com o paciente que ele CONSEGUE ir nesse dia e horário (diaConfirmado=true)'] : []),
          ...(faltaPagamento ? ['perguntar como ele prefere pagar: Pix antecipado ou na clínica no dia (formaPagamento)'] : []),
        ];
        return `RECUSADO: Consulta NÃO marcada ainda. Antes de reservar falta: ${pendencias.map((p, i) => `${i + 1}) ${p}`).join('; ')}. Pergunte isso em UMA mensagem curta e chame agendar_consulta de novo.`;
      }
      const data = String(args.data ?? '');
      const hora = String(args.hora ?? '');
      if (!(estado.horariosDados.get(data) ?? []).includes(hora)) {
        return 'RECUSADO: esse horário não saiu de consultar_horarios. Consulte a agenda e ofereça só os horários que ela devolver.';
      }
      estado.marcadas.push({ data, hora });
      return `OK — consulta marcada para ${data} às ${hora}. Confirme ao paciente o dia e a hora.`;
    }
    case 'pausar_ia':
      estado.iaPausada = true;
      return 'OK — IA pausada neste lead. A equipe humana assume a conversa a partir de agora.';
    case 'aplicar_tag':
    case 'mover_etapa':
    case 'atualizar_titulo_lead':
      return resultadoSimulado({ name: nome, args });
    case 'resumir_lead_para_sdr':
    case 'registrar_campo':
      return resultadoSimulado({ name: nome, args });
    default:
      // só a ferramenta de CAMPO da unidade (e o resumo, acima) recebe o texto de produção («OK — campo gravado…»); remarcar, cancelar, fechar, mover funil… NÃO:
      // «campo gravado» como resposta delas faria o modelo dizer «remarcado!». O laço do runner nem chega aqui com elas (para e julga a chamada planejada).
      if (nomesDeCampo.has(nome)) return resultadoSimulado({ name: nome, args });
      return 'OK — feito (simulado, nada foi gravado).';
  }
}

/** A chamada deu certo na "agenda"? Só o que começa com OK conta como marcação de verdade. */
export const deuCerto = (resultado: string): boolean => resultado.startsWith('OK');
