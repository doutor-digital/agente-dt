import type { ComponentType } from 'react';
import { Bot, Brain, CheckCircle2, CircleAlert, CornerDownLeft, Inbox, MessageCircle, Wrench, Zap } from 'lucide-react';
import type { TipoDePasso } from '../contratos';

export interface MetaDoPasso {
  rotulo: string;
  /** Uma frase: o que este tipo de passo significa. */
  significado: string;
  icone: ComponentType<{ className?: string }>;
  /** Variável de cor (paleta validada). Nunca é o único sinal: o tipo também tem ícone e rótulo. */
  cor: string;
}

export const META_DO_PASSO: Record<TipoDePasso, MetaDoPasso> = {
  WEBHOOK_RECEIVED: {
    rotulo: 'Entrada',
    significado: 'A mensagem ou o evento que acordou a IA.',
    icone: Inbox,
    cor: 'var(--viz-1)',
  },
  THINKING: {
    rotulo: 'Raciocínio',
    significado: 'O modelo foi chamado para decidir o que fazer ou responder.',
    icone: Brain,
    cor: 'var(--viz-7)',
  },
  TOOL_CALL: {
    rotulo: 'Chamou ferramenta',
    significado: 'O modelo pediu uma ferramenta (buscar horário, marcar, anotar...).',
    icone: Wrench,
    cor: 'var(--viz-3)',
  },
  TOOL_RESULT: {
    rotulo: 'Resposta da ferramenta',
    significado: 'O que a ferramenta devolveu ao modelo.',
    icone: CornerDownLeft,
    cor: 'var(--viz-3)',
  },
  KOMMO_ACTION: {
    rotulo: 'Ação no Kommo',
    significado: 'Mudança feita no CRM: etapa, etiqueta, campo, tarefa.',
    icone: Zap,
    cor: 'var(--viz-2)',
  },
  META_ACTION: {
    rotulo: 'Envio no WhatsApp',
    significado: 'Mensagem enviada ao paciente pelo WhatsApp.',
    icone: MessageCircle,
    cor: 'var(--viz-4)',
  },
  COMPLETED: {
    rotulo: 'Concluído',
    significado: 'A execução terminou.',
    icone: CheckCircle2,
    cor: 'var(--st-bom)',
  },
  ERROR: {
    rotulo: 'Erro',
    significado: 'Algo falhou neste ponto.',
    icone: CircleAlert,
    cor: 'var(--st-critico)',
  },
};

export const ICONE_DA_IA = Bot;

/** Tipo que o servidor não conhece ainda (enum novo): cai num rótulo neutro em vez de quebrar a tela. */
export function metaDoPasso(tipo: string): MetaDoPasso {
  return (
    (META_DO_PASSO as Record<string, MetaDoPasso | undefined>)[tipo] ?? {
      rotulo: tipo,
      significado: 'Tipo de passo desconhecido para esta versão da tela.',
      icone: Bot,
      cor: 'var(--z-400)',
    }
  );
}
