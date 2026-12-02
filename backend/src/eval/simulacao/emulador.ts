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
  iaPausada: boolean;
}

export function novoEstado(): EstadoDoEmulador {
  return { horariosDados: new Map(), idClient: null, marcadas: [], iaPausada: false };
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
export function emular(nome: string, args: Record<string, unknown>, estado: EstadoDoEmulador, hoje: string): string {
  switch (nome) {
    case 'consultar_horarios': {
      const pedida = typeof args.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.data) ? args.data : hoje;
      const inicio = pedida < hoje ? hoje : pedida;
      const dia = proximoDiaUtil(inicio);
      const horas = horariosDoDia(args.turno);
      estado.horariosDados.set(dia, horas);
      const nomeDoDia = DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()];
      const [a, m, d] = dia.split('-');
      const pulou = dia !== pedida ? ` (a data pedida não tinha vaga; o próximo dia com vaga é ${nomeDoDia})` : '';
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
      if (args.diaConfirmado !== true) {
        return 'RECUSADO: o paciente ainda não confirmou, com as palavras dele, que consegue ir nesse dia e horário (diaConfirmado=true). Pergunte antes.';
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
    default:
      return 'OK — feito (simulado, nada foi gravado).';
  }
}

/** A chamada deu certo na "agenda"? Só o que começa com OK conta como marcação de verdade. */
export const deuCerto = (resultado: string): boolean => resultado.startsWith('OK');
