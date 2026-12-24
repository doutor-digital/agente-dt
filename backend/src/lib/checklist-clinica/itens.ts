/**
 * Catálogo do «Checklist da clínica nova» (CRM Atende + IA) — v4 de 24/12/2026.
 * Fonte: _replicacao/checklist-franqueado-2412/CHECKLIST.md. Cada item: `[ID] o quê — QUEM · QUANDO · (lição)`.
 * `robo` = o checklist original marca 🤖 (dá para conferir sozinho). `auto` = o verificador que existe NESTA versão (só leitura do banco do agente);
 * `robo` sem `auto` = a fonte (Kapso, Meta, n8n) não está no banco: o item vira manual e a prova diz «conferir à mão: <onde>».
 * Fora do pacote por enquanto: Caixa / nota fiscal / boleto (decisão de 24/12).
 */

export type Quem = 'DD' | 'clínica' | 'GAC' | 'franqueadora';
export type Quando = 'D-15' | 'semana 1' | 'semana 2' | 'entrega' | 'treinamento';

export type VerificadorId =
  | 'conta_crm'
  | 'unidade_endereco_mapa'
  | 'grade_horario'
  | 'preco'
  | 'caixa_oficial'
  | 'agenda_ligada'
  | 'agenda_bloqueios'
  | 'agenda_dias_fechados'
  | 'agenda_robo'
  | 'base_ia'
  | 'trava_preco'
  | 'sinal'
  | 'ia_ligada';

export interface ItemDoChecklist {
  id: string;
  bloco: number;
  blocoNome: string;
  titulo: string;
  quem: Quem[];
  quando: Quando;
  /** Dias a somar ao prazo normal da etapa (13.3 vence D+30). */
  prazoExtraDias?: number;
  licao?: string;
  /** Marcado 🤖 no checklist original. */
  robo: boolean;
  /** Verificador implementado nesta versão (leitura do banco do agente). */
  auto?: VerificadorId;
  /** Onde conferir à mão quando é 🤖 mas a fonte não está no banco do agente. */
  conferirNa?: string;
  /** O item só vale em certas clínicas (ex.: 8.5 só se exige sinal). */
  condicional?: string;
  /** Aviso fixo que a tela mostra junto do item. */
  aviso?: string;
}

const B = [
  'Pedir à clínica de uma vez (D-15)',
  'Estrutura do CRM',
  'Número oficial via Kapso',
  'Número não oficial (QR)',
  'Instagram e Messenger',
  'Rastreamento',
  'Traqueamento (Meta)',
  'Agenda da franquia',
  'IA — cérebro único (Sofia)',
  'Follow-ups / modelos da Meta',
  'Automações e alarmes',
  'Extensão do WhatsApp Web («Ponte»)',
  'Entrega',
  'Treinamento',
] as const;

type Base = Omit<ItemDoChecklist, 'bloco' | 'blocoNome' | 'robo'> & { robo?: boolean };

function bloco(n: number, itens: Base[]): ItemDoChecklist[] {
  return itens.map((i) => ({ ...i, robo: i.robo ?? false, bloco: n, blocoNome: B[n]! }));
}

export const ITENS: readonly ItemDoChecklist[] = [
  ...bloco(0, [
    { id: '0.1', titulo: 'Formulário da unidade: endereço, LINK DO MAPA, horário por dia, preços, especialistas, cidades, plano de saúde, fuso', quem: ['clínica'], quando: 'D-15' },
    { id: '0.2', titulo: 'Dias FECHADOS do ano: feriados da cidade, recesso de fim de ano, sábado aberto ou fechado', quem: ['clínica'], quando: 'D-15', licao: 'Rede seg–sex 07–21; recesso esquecido = IA marca em dia fechado' },
    { id: '0.3', titulo: 'Nome + e-mail de cada pessoa da equipe (login do CRM + curso, bloco 13)', quem: ['clínica'], quando: 'D-15' },
    { id: '0.4', titulo: 'Cobra SINAL antes de agendar? Se sim: valor e conta do franqueado (sinal via Pluggy, bloco 8.5)', quem: ['clínica'], quando: 'D-15' },
    { id: '0.5', titulo: 'Chamado à franqueadora (texto padrão): TOKEN da agenda + LOGIN do robô COM ACESSO à clínica', quem: ['DD', 'franqueadora'], quando: 'D-15', licao: 'Caxias 24/12: login sem acesso à clínica 243' },
    { id: '0.6', titulo: 'Ficha dos modelos de follow-up escrita pela própria clínica (emoji/botões do jeito dela)', quem: ['clínica'], quando: 'D-15', licao: '21/12: sem padrão único' },
    { id: '0.7', titulo: '9103 dentro do grupo de MARKETING da clínica', quem: ['clínica'], quando: 'D-15' },
    { id: '0.8', titulo: 'Quem da clínica atende o ALERTA da IA (perna fraca / «sinal de alerta») e em quanto tempo', quem: ['clínica'], quando: 'D-15', licao: 'IA2GO 17/12: 185 alertas, 0 horários, 89% sem resposta' },
    { id: '0.9', titulo: 'Quem é marcado nos relatórios 06:55/20:00 (o TIME da recepção, não o consultor)', quem: ['clínica'], quando: 'D-15', licao: 'Imperatriz 19/12 marcava o Gabriel' },
    { id: '0.10', titulo: 'Business da Meta: NÃO pedir à clínica — a GAC convida o João e entramos pela BM deles', quem: ['GAC'], quando: 'D-15' },
  ]),
  ...bloco(1, [
    { id: '1.1', robo: true, auto: 'conta_crm', titulo: 'Conta própria isolada + usuários «Conector», «📱 Celular da unidade», equipe', quem: ['DD'], quando: 'semana 1' },
    { id: '1.2', titulo: 'Etapas, etiquetas, motivos de perda', quem: ['DD'], quando: 'semana 1' },
    { id: '1.3', titulo: 'Campos do cartão que a Sofia grava (Cidade, Idade, Queixa)', quem: ['DD'], quando: 'semana 1', licao: '17/12: Sofia não gravava campos' },
    { id: '1.4', titulo: 'Contatos + HISTÓRICO do Kommo importados', quem: ['DD'], quando: 'semana 1' },
    { id: '1.5', titulo: 'Duplicados mesclados depois da importação (mesmo telefone em 2 contatos)', quem: ['DD'], quando: 'semana 1', licao: 'Imperatriz 24/12: mesclas de madrugada' },
    { id: '1.6', robo: true, auto: 'unidade_endereco_mapa', titulo: 'Unidade no banco com ENDEREÇO + MAPA ANTES da virada, fuso certo, ID da franquia (a ligação da agenda é conferida no 7.1)', quem: ['DD'], quando: 'semana 1', licao: 'Imperatriz 23/12: sem endereço a config é ignorada' },
    { id: '1.7', robo: true, auto: 'grade_horario', titulo: 'Grade de horário por dia no banco (sábado aberto/fechado)', quem: ['DD'], quando: 'semana 1', licao: 'IA oferecia horário fora da grade' },
    { id: '1.8', robo: true, auto: 'preco', titulo: 'Preço no banco = tabela única da rede (350/250 c/ sinal) ou o plano da cidade', quem: ['DD'], quando: 'semana 1', licao: '16/12 tabela única; Canaã plano R$200' },
  ]),
  ...bloco(2, [
    { id: '2.1', robo: true, conferirNa: 'Kapso → Números de WhatsApp → saúde (escopos whatsapp_business_*)', titulo: 'Link de setup → conectado → saúde ok (escopos whatsapp_business_*)', quem: ['DD', 'clínica'], quando: 'semana 1' },
    { id: '2.2', robo: true, auto: 'caixa_oficial', titulo: 'Caixa no CRM + webhooks + token/.env + reinício fora do horário (risco MÉDIO)', quem: ['DD'], quando: 'semana 1' },
    { id: '2.3', titulo: 'Desconectar da Kommo + desligar os robôs da Kommo um a um (inclusive follow-up-24h)', quem: ['DD'], quando: 'semana 1', licao: '17/12: 55 robôs Pbas ligados' },
    { id: '2.4', titulo: 'Nenhum webhook de OUTRA unidade apontando para esta caixa', quem: ['DD'], quando: 'semana 1', licao: '17/12: webhook Aragua→Recife' },
    { id: '2.5', titulo: 'Modelos com prefixo da unidade', quem: ['DD'], quando: 'semana 1', licao: 'Ex.: imp_' },
    { id: '2.6', robo: true, conferirNa: 'Kapso → saúde do número + alarme diário da Kapso', titulo: 'Saúde Kapso no alarme diário (escopo caiu = aviso no mesmo dia) + quem mexe na BM sabe que remover o app derruba', quem: ['DD', 'GAC'], quando: 'semana 2', licao: '0153 19/12: a Meta tirou a Kapso' },
    { id: '2.7', titulo: 'Saldo/plano Kapso positivo antes de ligar', quem: ['DD'], quando: 'semana 1', licao: 'Trauma: saldo negativo' },
  ]),
  ...bloco(3, [
    { id: '3.1', titulo: 'Caixa «Não oficial»; grupos da clínica no CRM', quem: ['DD'], quando: 'semana 1' },
    { id: '3.2', titulo: 'Teste no grupo de Marketing LIDO pelo número (não confiar no HTTP 201)', quem: ['DD'], quando: 'semana 1', licao: '9103 fora do grupo Caixa: 201 e nada chegou' },
    { id: '3.3', titulo: 'Alarme de QR desconectado', quem: ['DD'], quando: 'semana 2', licao: 'Mossoró 09/12: Lite desconectou e ninguém viu por 9 dias' },
  ]),
  ...bloco(4, [
    { id: '4.1', robo: true, conferirNa: 'CRM → Configurações → Caixas de entrada (Instagram e Messenger)', titulo: 'Caixas Instagram + Messenger conectadas', quem: ['DD', 'GAC'], quando: 'semana 1' },
    { id: '4.2', titulo: 'Lead de Messenger/página não traz anúncio → origem à mão', quem: ['clínica'], quando: 'treinamento', licao: 'Salto' },
  ]),
  ...bloco(5, [
    { id: '5.1', titulo: 'Origem/campanha/anúncio no contato; URL do clique decide FB × Insta', quem: ['DD'], quando: 'semana 1', licao: 'Salto/Tatuí 21/12: Insta caía como FB' },
    { id: '5.2', robo: true, conferirNa: 'CRM: abrir 1 lead novo de anúncio e ver a origem; n8n: execução do rastreio', titulo: 'Prova com 1 lead real de anúncio com origem certa', quem: ['DD'], quando: 'semana 2' },
  ]),
  ...bloco(6, [
    { id: '6.1', titulo: 'Dataset certo, CAPI ligada, sem evento em dobro', quem: ['DD'], quando: 'semana 1' },
    { id: '6.2', titulo: 'App da Meta PUBLICADO e número registrado na BM certa (não pela Kommo)', quem: ['DD', 'GAC'], quando: 'semana 1', licao: 'Tatuí 22/12: 0 eventos em 30 dias' },
    { id: '6.3', robo: true, conferirNa: 'Console → Eventos enviados à Meta (n8n) + alarme «0 eventos 48 h»', titulo: 'Prova: evento chegou na Meta nos últimos 7 dias + alarme «0 eventos 48 h» ligado para a unidade', quem: ['DD'], quando: 'semana 2' },
    { id: '6.4', titulo: 'Quente/Morno/Frio: NÓS colocamos o padrão das outras unidades; só Quente vira lead quente na Meta', quem: ['DD'], quando: 'semana 1', licao: 'Salto 20/12: Morno como quente = leads ruins' },
  ]),
  ...bloco(7, [
    { id: '7.1', robo: true, auto: 'agenda_ligada', titulo: 'Token em segredo; agenda ligada', quem: ['DD'], quando: 'semana 1' },
    { id: '7.2', robo: true, auto: 'agenda_bloqueios', titulo: 'Sync de bloqueios lendo a clínica CERTA: bloqueios aparecendo no banco', quem: ['DD'], quando: 'semana 1', licao: 'Tatuí: nenhum bloqueio sincronizado; Caxias: login sem acesso' },
    { id: '7.3', robo: true, auto: 'agenda_dias_fechados', titulo: 'Dias fechados do bloco 0 lançados (recesso, feriados)', quem: ['DD'], quando: 'semana 1' },
    { id: '7.4', robo: true, auto: 'agenda_robo', titulo: 'ROBÔ DA AGENDA (chatwoot-agenda, nasce DESLIGADO): marcação da franquia aparece no cartão → LIGAR', quem: ['DD'], quando: 'semana 2' },
    { id: '7.5', titulo: 'Consultas marcadas ANTES da virada: lembrete conferido à mão', quem: ['DD'], quando: 'entrega', licao: 'Imperatriz 24 e 26/12' },
  ]),
  ...bloco(8, [
    { id: '8.1', robo: true, auto: 'base_ia', titulo: 'Base da IA preenchida', quem: ['DD'], quando: 'semana 1', licao: 'Recife 23/12: base vazia = 86 conversas / 7 agendamentos' },
    { id: '8.2', titulo: 'Regras da rede; «só agenda com sim»; follow-up só pela IA; nomes dos especialistas', quem: ['DD'], quando: 'semana 1' },
    { id: '8.3', robo: true, auto: 'trava_preco', titulo: 'Trava do preço ligada (#845) e preço respondido na 1ª fala', quem: ['DD'], quando: 'semana 1', licao: 'Bateria 21/12: preço segurado em 7 de 11' },
    { id: '8.4', titulo: 'Alerta da IA (perna fraca) chega à pessoa do 0.8', quem: ['DD'], quando: 'semana 2' },
    {
      id: '8.5', auto: 'sinal', titulo: 'SINAL OBRIGATÓRIO — só se a clínica exige sinal', quem: ['DD'], quando: 'semana 1',
      condicional: 'Só se a clínica exige sinal antes de agendar',
      aviso: 'DECIDIDO 24/12: PLUGGY, vendido junto com a IA. Pendente: preço + teste no sandbox. Cobrança NÃO implementada aqui.',
      licao: 'Hoje: spineBookingRequiresPayment (Boa Vista); furo = comprovante falso',
    },
    { id: '8.6', titulo: 'Bateria de testes ANTES de ligar', quem: ['DD'], quando: 'semana 2' },
    { id: '8.7', robo: true, auto: 'ia_ligada', titulo: 'SECO → LIGADO: a IA respondeu de verdade em produção (data marcada para virar)', quem: ['DD'], quando: 'semana 2', licao: 'Caxias/Petrópolis ficaram em seco' },
  ]),
  ...bloco(9, [
    { id: '9.1', robo: true, conferirNa: 'Kapso → Modelos da WABA da unidade (status APPROVED)', titulo: 'Modelos da ficha criados e APROVADOS', quem: ['DD'], quando: 'semana 1' },
    { id: '9.2', titulo: 'Versão de reserva para o erro 130472 (a Meta segura marketing para parte dos números)', quem: ['DD'], quando: 'semana 1', licao: 'Parauapebas 17/12' },
    { id: '9.3', titulo: 'Régua (lembrete, confirmação, perdido, retomada) + prova de 1 lembrete real', quem: ['DD'], quando: 'semana 2' },
  ]),
  ...bloco(10, [
    { id: '10.1', titulo: 'Trava de etapa + alerta «esperando resposta»', quem: ['DD'], quando: 'semana 2' },
    { id: '10.2', titulo: 'Caixa nova no caixa-vigia (alarme número caído, só no horário)', quem: ['DD'], quando: 'semana 2', licao: '19/12: vigia não olhava a caixa 10' },
    { id: '10.3', titulo: 'Relatórios 06:55 / 20:00: chegaram no grupo D+1, contam REMARCADO, marcam o time do 0.9 (falha = tenta de novo)', quem: ['DD'], quando: 'semana 2' },
    { id: '10.4', titulo: 'Grupos da clínica no vigia de menções com a regra TI × gerência (não responde, só avisa o João)', quem: ['DD'], quando: 'semana 2', licao: 'Suzanne 19/12' },
    { id: '10.5', titulo: 'TODA chave que nasceu em seco tem data para virar ligado (IA, robô da agenda, régua, trava)', quem: ['DD'], quando: 'entrega', licao: 'Seco esquecido' },
  ]),
  ...bloco(11, [
    { id: '11.1', titulo: 'Instalada no WhatsApp Web da recepção com os campos do CRM; abre a conta certa', quem: ['DD', 'clínica'], quando: 'semana 2' },
  ]),
  ...bloco(12, [
    { id: '12.1', titulo: 'Ponta a ponta: anúncio → conversa → origem → IA → agenda → evento na Meta → lembrete', quem: ['DD'], quando: 'entrega' },
    { id: '12.2', titulo: 'Logins entregues', quem: ['DD'], quando: 'entrega' },
    { id: '12.3', titulo: 'Medir D+1 e D+7. Só então «entregue»', quem: ['DD'], quando: 'entrega' },
  ]),
  ...bloco(13, [
    { id: '13.1', titulo: 'Acesso de cada pessoa ao curso do CRM (e-mails do 0.3) + ensinar a entrar', quem: ['DD'], quando: 'treinamento' },
    { id: '13.2', titulo: '1º encontro na agenda DD (na entrega)', quem: ['DD'], quando: 'treinamento' },
    { id: '13.3', titulo: '2º encontro ~D+30; depois só cursos (escrito para o franqueado desde o começo)', quem: ['DD'], quando: 'treinamento', prazoExtraDias: 30 },
  ]),
];

export const NOMES_DOS_BLOCOS: readonly string[] = B;
