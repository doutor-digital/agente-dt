import { fraseDaUnidade, intencaoSemPromessa, semPromessaDeRetorno } from '../agent/sem-promessa-de-retorno.js';

export interface Degrau {
  aposMin: number;
  intencao: string;
  /** Degrau sobre pagamento: não sai para quem já pagou o antecipado. */
  pularSePagou?: boolean;
  /** Só sai para quem ESCOLHEU pagar por Pix antecipado ao marcar. Quem escolheu pagar na clínica não ouve falar de Pix. */
  soPix?: boolean;
}

export interface Preset {
  statusId: number;
  statusName: string;
  lossReasonId: number | null;
  lossReasonName: string | null;
  notes: string;
  steps: Degrau[];
}

export const ETAPAS = {
  QUALIFICACAO: 108773004,
  AGENDADO: 108773008,
  COMPARECEU: 108773012,
  NEGOCIACAO: 108773016,
  PERDIDO: 143,
} as const;

export const MOTIVOS_INTOCAVEIS: Array<{ id: number; nome: string; porque: string }> = [
  { id: 37797692, nome: 'Sem condições financeiras', porque: 'já disse que não pode pagar — insistir constrange' },
  { id: 37797684, nome: 'Financeiramente vulnerável', porque: 'mesma razão, e aqui a exposição é maior' },
  { id: 37797664, nome: 'Bandeira vermelha', porque: 'risco clínico — precisa de gente, não de automação' },
  { id: 37797716, nome: 'Sem interesse', porque: 'é um não claro; insistir vira bloqueio no WhatsApp' },
  { id: 37797708, nome: 'Clicou por engano', porque: 'nunca foi um lead' },
  { id: 37797700, nome: 'Informação para terceiro', porque: 'quem decide não é quem está na conversa' },
  { id: 37797680, nome: 'Assinou contrato', porque: 'já converteu' },
  { id: 37797652, nome: 'Caso enviado para a franquia', porque: 'saiu da nossa alçada' },
  { id: 37797660, nome: 'Mora em outra cidade', porque: 'não é objeção, é impossibilidade' },
  { id: 37797688, nome: 'Outra cidade', porque: 'mesma razão' },
];

export const PRESETS: Preset[] = [
  {
    statusId: ETAPAS.QUALIFICACAO,
    statusName: 'EM QUALIFICAÇÃO',
    lossReasonId: null,
    lossReasonName: null,
    notes: 'Conversou e parou antes de marcar. O objetivo é voltar ao horário.',
    steps: [
      {
        aposMin: 5,
        intencao:
          'Toque leve, uma linha, como quem continua a mesma conversa. NÃO recomece ' +
          'nem se reapresente. Retome exatamente onde parou e devolva a pergunta que ' +
          'ficou no ar. Se você tinha oferecido horários, ofereça os mesmos de novo.',
      },
      {
        aposMin: 30,
        intencao:
          'Ele pode ter se distraído. Retome pelo lado DELE — a queixa que contou — e ' +
          'facilite a resposta: pergunta fechada, de escolher entre duas opções.',
      },
      {
        aposMin: 120,
        intencao:
          'Traga valor, não cobrança. Um esclarecimento curto sobre o que acontece na ' +
          'consulta e o que a especialista avalia. Termine oferecendo horário, sem pressa.',
      },
      {
        aposMin: 360,
        intencao:
          'Último toque com oferta ativa. Reconheça o tempo que passou sem cobrar ' +
          '("imagino que a correria apertou") e ofereça verificar os horários.',
      },
      {
        aposMin: 1200,
        intencao:
          'Encerramento educado, SEM pedir resposta. Deixe claro que ele pode chamar ' +
          'quando quiser e que a porta fica aberta.',
      },
    ],
  },

  {
    statusId: ETAPAS.AGENDADO,
    statusName: 'AGENDADO',
    lossReasonId: null,
    lossReasonName: null,
    notes:
      'Marcou e escolheu Pix antecipado. Duas mensagens no máximo, sem pressão: cobrar três ' +
      'vezes em poucas horas fazia o paciente ceder a vaga ("achei que era golpe"). Quem ' +
      'escolheu pagar na clínica não recebe nada desta escada; a confirmação de véspera ' +
      'sai pelo lembrete, com pergunta.',
    steps: [
      {
        aposMin: 5,
        pularSePagou: true,
        soPix: true,
        intencao:
          'Ele acabou de marcar e ESCOLHEU pagar por Pix antecipado. UMA mensagem, curta e ' +
          'tranquila, com três coisas: a chave Pix da unidade copiada caractere por caractere ' +
          'das Fontes Oficiais (com o nome do titular), o valor antecipado e até quando pagar ' +
          '(a véspera da consulta). Se a chave ou o valor não estiverem escritos nas Fontes ' +
          'Oficiais, NÃO escreva colchete nem lacuna: ' +
          fraseDaUnidade(null, 'preset-chave-faltando') +
          ' Diga que ' +
          'depois desse prazo vale o valor na clínica no dia, sem drama. NÃO fale em vagas ' +
          'concorridas, NÃO peça comprovante agora, NÃO repita endereço nem o resumo do ' +
          'agendamento — ele acabou de receber.',
      },
      {
        aposMin: 1440,
        pularSePagou: true,
        soPix: true,
        intencao:
          'Passou um dia e o Pix não chegou. UM lembrete só, leve: o prazo é a véspera da ' +
          'consulta; se preferir pagar na clínica no dia, é só dizer que está tudo certo do ' +
          'mesmo jeito. Sem cobrança, sem "sua vaga depende disso", sem repetir a chave a ' +
          'não ser que ele peça.',
      },
    ],
  },

  {
    statusId: ETAPAS.PERDIDO,
    statusName: 'PERDIDO',
    lossReasonId: 37797672,
    lossReasonName: 'Achou caro',
    notes: 'Objeção de preço. Reancorar no custo de não tratar, nunca dar desconto.',
    steps: [
      {
        aposMin: 120,
        intencao:
          'NÃO defenda o preço e NÃO dê desconto. Pergunte, com genuíno interesse, quanto ' +
          'ele já gastou tentando resolver por conta — pomada, remédio, sessão avulsa. ' +
          'Deixe ele fazer a conta. Termine oferecendo o antecipado de R$ 150.',
      },
      {
        aposMin: 1200,
        intencao:
          'Um último toque leve: diga que se ele quiser retomar depois a porta fica ' +
          'aberta, e que a consulta é onde se descobre a causa. NÃO peça resposta.',
      },
    ],
  },
  {
    statusId: ETAPAS.PERDIDO,
    statusName: 'PERDIDO',
    lossReasonId: 37797676,
    lossReasonName: 'Vai se organizar financeiramente',
    notes:
      'Não é um não — é um "ainda não". Aqui só se mantém a porta aberta; cobrar ' +
      'quem está se organizando empurra pro lado de quem não pode pagar.',
    steps: [
      {
        aposMin: 1200,
        intencao:
          'Uma mensagem só, curta e sem cobrança. Diga que entende, que a vaga existe ' +
          'quando ele puder, e que é só chamar. NÃO ofereça horário nem fale de valor.',
      },
    ],
  },
  {
    statusId: ETAPAS.PERDIDO,
    statusName: 'PERDIDO',
    lossReasonId: 37797656,
    lossReasonName: 'Decidir com a família',
    notes: 'A decisão é de casa. O papel aqui é facilitar, não disputar.',
    steps: [
      {
        aposMin: 180,
        intencao:
          'Ofereça mandar por escrito o que ele precisa pra conversar em casa: o que a ' +
          'consulta avalia, quanto custa, quanto dura. Facilite a conversa dele com a ' +
          'família em vez de disputar com ela.',
      },
      {
        aposMin: 1200,
        intencao:
          'Pergunte, sem pressa, se conseguiram conversar — e ofereça segurar um horário ' +
          'se decidirem seguir.',
      },
    ],
  },
  {
    statusId: ETAPAS.PERDIDO,
    statusName: 'PERDIDO',
    lossReasonId: 37797648,
    lossReasonName: 'Solicitado exames',
    notes: 'Está esperando exame. O gancho é o próprio exame.',
    steps: [
      {
        aposMin: 1200,
        intencao:
          'Diga que quando os exames ficarem prontos a especialista os analisa na consulta, ' +
          'e ofereça já deixar um horário reservado pra depois da data prevista.',
      },
    ],
  },
  {
    statusId: ETAPAS.PERDIDO,
    statusName: 'PERDIDO',
    lossReasonId: 37797696,
    lossReasonName: 'Não interagiu',
    notes: 'Nunca respondeu. Uma tentativa só, curta — mais que isso é insistência com quem nunca falou.',
    steps: [
      {
        aposMin: 240,
        intencao:
          'Uma linha, leve, sem cobrar o silêncio. Pergunte de forma simples se ele ainda ' +
          'sente a dor que o trouxe até aqui. Pergunta fechada, fácil de responder.',
      },
    ],
  },
];

/**
 * Os degraus do modelo para ESTA unidade. O texto do modelo é COPIADO para `follow_up_rules.steps` quando a unidade salva a regra: mudar o modelo não muda o que já está gravado. Nas
 * unidades da regra do «não prometer retorno» a cópia nova sai sem «a equipe manda a chave em seguida»; fora delas é o próprio modelo (a mesma lista, sem copiar).
 */
export function passosDoPresetParaUnidade(steps: Degrau[], slug: string | null | undefined): Degrau[] {
  if (!semPromessaDeRetorno(slug) || !Array.isArray(steps)) return steps;
  return steps.map((d) => (typeof d?.intencao === 'string' ? { ...d, intencao: intencaoSemPromessa(d.intencao, slug) } : d));
}

export function ehIntocavel(lossReasonId: number | null | undefined): boolean {
  if (lossReasonId == null) return false;
  return MOTIVOS_INTOCAVEIS.some((m) => m.id === lossReasonId);
}

/**
 * O que o fim da escada grava em `conversations.follow_up_stopped_reason`. É o sinal que o worker de
 * parados lê para a "régua esgotada → PERDIDO" — por isso mora aqui, num lugar só, e não como texto
 * solto nos dois lados (foi o desencontro que deixou a regra sem disparar; auditoria 16/10, item 12).
 */
export const MOTIVO_ESCADA_CONCLUIDA = 'escada concluída';
/** O último degrau foi pulado (portão ou trava) e NENHUMA cobrança tinha saído: a escada acaba sem «Sem resposta» (os parados só leem «escada concluída»). Contável no banco. */
export const MOTIVO_PULADO_SEM_ENVIO = 'degrau pulado sem envio anterior';
