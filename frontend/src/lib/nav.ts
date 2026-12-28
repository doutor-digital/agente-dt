import {
  AlertOctagon,
  Building2,
  Cpu,
  FileBarChart,
  Globe,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  Radar,
  Settings2,
  Sparkles,
  Target,
  Terminal,
  Truck,
  UserCog,
  Wand2,
} from 'lucide-react';
import {
  PiCalendarBlankBold,
  PiPlugsConnectedBold,
  PiChatsCircleBold,
  PiUsersThreeBold,
  PiGearSixBold,
  PiLifebuoyBold,
} from 'react-icons/pi';
import type { ComponentType } from 'react';

export type IconComponent = ComponentType<{
  size?: number | string;
  className?: string;
  strokeWidth?: number;
}>;

export type AppTab =
  | 'dashboard'
  | 'configure'
  | 'traces'
  | 'conversations'
  | 'llm'
  | 'prompts'
  | 'wizard'
  | 'playground'
  | 'training'
  | 'sources'
  | 'actions'
  | 'global-actions'
  | 'captures'
  | 'tools'
  | 'reports'
  | 'config'
  | 'units'
  | 'users'
  | 'errors'
  | 'delivery'
  | 'whatsapp'
  | 'agenda'
  | 'follow-up'
  | 'crm-franquia'
  | 'implantacao'
  | 'checklist'
  | 'automacoes'
  | 'saude-ia'
  | 'resultados'
  | 'disparo'
  | 'como-funciona'
  | 'suporte'
  | 'central-ia';

export type NavSection = 'operacao' | 'agente' | 'analise' | 'plataforma';

export const SECTION_LABEL: Record<NavSection, string> = {
  operacao: 'Operação',
  agente: 'Agente',
  analise: 'Análise',
  plataforma: 'Plataforma',
};

export interface NavItem {
  id: AppTab;
  label: string;
  hint: string;
  icon: IconComponent;
  section: NavSection;
  superOnly?: boolean;
  keywords?: string[];
}

export const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    hint: 'Visão geral de leads, mensagens e custo do período.',
    icon: LayoutDashboard,
    section: 'operacao',
    keywords: ['inicio', 'home', 'kpi', 'metricas', 'visao geral'],
  },
  {
    id: 'conversations',
    label: 'Conversas',
    hint: 'Histórico de conversas do agente com os leads.',
    icon: MessagesSquare,
    section: 'operacao',
    keywords: ['chat', 'mensagens', 'leads', 'whatsapp'],
  },
  {
    id: 'traces',
    label: 'Execuções',
    hint: 'Trace passo a passo de cada execução do agente.',
    icon: Terminal,
    section: 'operacao',
    keywords: ['trace', 'logs', 'debug', 'runs'],
  },
  {
    id: 'errors',
    label: 'Erros',
    hint: 'Falhas recentes agrupadas por tipo e integração.',
    icon: AlertOctagon,
    section: 'operacao',
    keywords: ['falhas', 'exception', 'incidentes'],
  },
  {
    id: 'delivery',
    label: 'Entrega',
    hint: 'Monitor do caminho de entrega das respostas (Salesbot / widget).',
    icon: Truck,
    section: 'operacao',
    superOnly: true,
    keywords: ['salesbot', 'widget', 'envio', 'delivery'],
  },

  {
    id: 'configure',
    label: 'Configurar agente',
    hint: 'Persona, conhecimento, ações, conexão com o Kommo e testes.',
    icon: Wand2,
    section: 'agente',
    keywords: ['persona', 'prompt', 'fontes', 'acoes', 'playground', 'treinar'],
  },
  {
    id: 'agenda',
    label: 'Agenda',
    hint: 'Horários da franquia e o botão de pausa da IA.',
    icon: PiCalendarBlankBold,
    section: 'operacao',
    keywords: ['agendamento', 'spine', 'pausar', 'kill switch', 'recepcao', 'horarios'],
  },
  {
    id: 'como-funciona',
    label: 'Como a Sofia funciona',
    hint: 'Cada comportamento da IA explicado: o que faz, por que existe, onde se controla e quantas vezes aconteceu esta semana.',
    icon: ListChecks,
    section: 'agente',
    keywords: ['funcionamento', 'comportamentos', 'como funciona', 'catalogo', 'regras', 'feriado', 'sondagem', 'coalescer', 'encerramento', 'explicacao'],
  },
  {
    id: 'resultados',
    label: 'Resultados',
    hint: 'O livro de resultados: de cada conversa, a IA marcou? o paciente compareceu? E o que quem marcou recebeu a mais.',
    icon: Target,
    section: 'analise',
    keywords: ['resultados', 'comparecimento', 'no-show', 'faltou', 'agendou', 'taxa', 'recompensa', 'livro'],
  },
  {
    id: 'saude-ia',
    label: 'Saúde da IA',
    hint: 'O que a IA tem, o que está ligado e o que falta — lido da configuração real.',
    icon: PiPlugsConnectedBold,
    section: 'agente',
    keywords: [
      'saude', 'diagnostico', 'checklist', 'seguranca', 'guardrail', 'protecao',
      'cache', 'o que falta', 'recursos', 'capacidades',
    ],
  },
  {
    id: 'crm-franquia',
    label: 'CRM da franquia',
    hint: 'Conexão, horários da clínica e espelhamento de leads no CRM da franquia.',
    icon: PiPlugsConnectedBold,
    section: 'agente',
    keywords: [
      'spine', 'franquia', 'doutor hernia', 'token', 'integracao', 'crm',
      'espelhar', 'leads', 'horario', 'almoco', 'fuso',
    ],
  },
  {
    id: 'implantacao',
    label: 'Implantação',
    hint: 'Unidade nova: traz pro Kommo os pacientes que só existem na franquia, já na etapa certa.',
    icon: PiUsersThreeBold,
    section: 'agente',
    keywords: [
      'implantacao', 'implantação', 'carga', 'povoar', 'importar', 'pacientes',
      'unidade nova', 'consultoria', 'franquia', 'cartoes', 'leads', 'etapas',
    ],
  },
  {
    id: 'checklist',
    label: 'Checklist da clínica',
    hint: 'Clínica nova (CRM + IA): o que falta, quem faz, quando — e a prova de cada item.',
    icon: ListChecks,
    section: 'agente',
    superOnly: true,
    keywords: [
      'checklist', 'clinica nova', 'virada', 'entrega', 'franqueado', 'implantacao',
      'faltam', 'conferir', 'prova', 'treinamento',
    ],
  },
  {
    id: 'automacoes',
    label: 'Automações',
    hint: 'O que roda sozinho nesta unidade — e o botão que liga e desliga cada coisa.',
    icon: PiGearSixBold,
    section: 'agente',
    keywords: [
      'automacao', 'automações', 'worker', 'ligar', 'desligar', 'habilitar', 'flag',
      'parados', 'espera', 'sincronizador', 'franquia', 'teto', 'follow up', 'seco',
    ],
  },
  {
    id: 'follow-up',
    label: 'Follow-up',
    hint: 'Reengajamento de quem parou de responder, por etapa do funil.',
    icon: PiChatsCircleBold,
    section: 'agente',
    keywords: ['reengajamento', 'follow up', 'followup', 'perdido', 'retomar', 'lembrete'],
  },
  {
    id: 'units',
    label: 'Agentes',
    hint: 'Todos os agentes e clínicas cadastrados.',
    icon: Building2,
    section: 'agente',
    superOnly: true,
    keywords: ['unidades', 'clinicas', 'tenants'],
  },
  {
    id: 'global-actions',
    label: 'Regras globais',
    hint: 'Ações que valem para todos os agentes.',
    icon: Globe,
    section: 'agente',
    superOnly: true,
    keywords: ['acoes globais', 'regras'],
  },

  {
    id: 'reports',
    label: 'Relatórios',
    hint: 'Relatórios consolidados por período.',
    icon: FileBarChart,
    section: 'analise',
    keywords: ['export', 'csv', 'periodo'],
  },
  {
    id: 'disparo',
    label: 'Disparo',
    hint: 'Resultado de uma campanha de WhatsApp: quantos receberam, responderam, agendaram e quanto custou.',
    icon: Megaphone,
    section: 'analise',
    superOnly: true,
    keywords: ['campanha', 'onda', 'modelo', 'template', 'envio', 'funil', 'sair', 'outubro rosa', 'ciatico'],
  },
  {
    id: 'central-ia',
    label: 'Central da IA',
    hint: 'Inspeção da IA: o que o modelo recebeu, o que decidiu, que ferramentas chamou e onde falhou.',
    icon: Radar,
    section: 'analise',
    superOnly: true,
    keywords: ['observabilidade', 'inspetor', 'contexto', 'decisoes', 'linha do tempo', 'modelo', 'trace', 'ia', 'sofia', 'avaliacao'],
  },
  {
    id: 'whatsapp',
    label: 'Custo WhatsApp',
    hint: 'Custo por conversa e template na Graph API da Meta.',
    icon: MessageCircle,
    section: 'analise',
    keywords: ['meta', 'billing', 'template', 'custo'],
  },
  {
    id: 'llm',
    label: 'Chamadas IA',
    hint: 'Cada chamada ao modelo, com tokens, latência e custo.',
    icon: Cpu,
    section: 'analise',
    keywords: ['llm', 'openai', 'tokens', 'latencia', 'custo'],
  },
  {
    id: 'prompts',
    label: 'Prompts',
    hint: 'Versões de prompt e o que mudou entre elas.',
    icon: Sparkles,
    section: 'analise',
    keywords: ['versao', 'system prompt', 'historico'],
  },

  {
    id: 'config',
    label: 'Avançado',
    hint: 'Configuração técnica de baixo nível do agente.',
    icon: Settings2,
    section: 'plataforma',
    keywords: ['tecnico', 'config', 'campos'],
  },
  {
    id: 'suporte',
    label: 'Suporte',
    hint: 'Demandas da equipe pelo WhatsApp, com a análise automática; o botão Resolvido avisa a pessoa para testar.',
    icon: PiLifebuoyBold,
    section: 'plataforma',
    superOnly: true,
    keywords: ['suporte', 'chamado', 'demanda', 'protocolo', 'whatsapp', 'resolvido', 'base de conhecimento', 'analise'],
  },
  {
    id: 'users',
    label: 'Usuários',
    hint: 'Quem tem acesso ao console e com qual papel.',
    icon: UserCog,
    section: 'plataforma',
    superOnly: true,
    keywords: ['admins', 'permissoes', 'acesso', 'time'],
  },
];

const EXTRA_LABELS: Partial<Record<AppTab, string>> = {
  wizard: 'Persona',
  playground: 'Playground',
  training: 'Treinar',
  sources: 'Fontes',
  actions: 'Ações',
  captures: 'Captura',
  tools: 'Ferramentas',
};

export function navItem(tab: AppTab): NavItem | undefined {
  return NAV_ITEMS.find((n) => n.id === tab);
}

export function tabLabel(tab: AppTab): string {
  return navItem(tab)?.label ?? EXTRA_LABELS[tab] ?? 'Console';
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
