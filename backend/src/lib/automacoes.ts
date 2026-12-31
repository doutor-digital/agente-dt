/**
 * O CATÁLOGO das automações que ligam e desligam por unidade.
 *
 * Por que isto existe (pedido do João, 28/09/2026): "tem coisas que eu nem sei que funcionam na
 * prática, aí eu fico perdido". Cada automação abaixo era só uma variável de ambiente num `.env`
 * dentro da VPS — para saber se a Serra tinha o worker de parados ligado era preciso abrir o Docker.
 * Ninguém lembra de 24 variáveis, e o que ninguém lembra ninguém opera.
 *
 * Este arquivo é a única lista. Quem escreve uma automação nova por slug ENTRA AQUI, senão ela
 * volta a ser invisível. O `verificarCatalogo()` no fim existe pra isso doer no teste, não em
 * produção.
 *
 * COMO O ESTADO É RESOLVIDO (ver `flags.ts`): o banco manda; sem linha no banco, vale a variável de
 * ambiente de sempre. Então enquanto ninguém mexer na tela, o comportamento é byte a byte o de
 * hoje — a migração não liga nem desliga nada sozinha.
 *
 * FORA DESTE CATÁLOGO, DE PROPÓSITO: o que é da rede inteira e não de uma unidade. Cada entrada aqui vira uma
 * linha por unidade na tela (lista de slugs), então "ligar o resumo de qualidade na Serra" não faria sentido.
 * Hoje há duas: `RESUMO_DIARIO_IA=seco|ligado|desligado` (resumo diário da Sofia no Telegram do João,
 * `resumo-diario-ia-worker.ts`; vazio = seco, que só registra o texto no log) e `SUPORTE_MENU=desligado|seco|ligado`
 * (menu de suporte da equipe no WhatsApp, `suporte-menu.ts`; vazio = desligado; seco não envia nem grava nada).
 */
/** O que a automação faz de pior, quando erra. É isso que decide se a tela pede confirmação. */
export type Risco =
  /** Move cartão de etapa sozinho — o erro aparece no funil e no relatório. */
  | 'move-cartao'
  /** Manda mensagem pro paciente ou pro time — o erro sai do CRM e chega em gente. */
  | 'manda-mensagem'
  /** Escreve campo do cartão — o erro é dado errado, corrigível. */
  | 'escreve-campo'
  /** Cria/conclui TAREFA no Kommo (calendário) — nunca toca em campo nem em etapa; o erro é tarefa a mais ou a menos, corrigível. */
  | 'cria-tarefa'
  /** Manda dado a um sistema de fora (a Meta, por exemplo) — não tem desfazer: o que saiu, saiu. */
  | 'manda-dado-externo'
  /** Só muda como a IA se comporta ou quanto custa — não move nem escreve nada. */
  | 'comportamento';

export interface Automacao {
  /** Identidade estável, usada na API e no banco. Nunca mude depois de criada. */
  id: string;
  /** A variável de ambiente que ligava isto antes — é o que está no `.env` da VPS hoje. */
  chave: string;
  /** Nome curto, como o João chamaria. */
  nome: string;
  /**
   * UMA frase de gente (até 120 caracteres): o que a clínica ou o paciente PERCEBE quando a chave está ligada. É o que a tela «Rede» mostra primeiro.
   * Sem nome de variável nem sigla da casa, e «paciente» ou «cartão» no lugar de «lead»: quem lê é a recepção. Regras checadas em `automacoes.test.ts`.
   */
  resumo: string;
  /** O detalhe técnico: o que acontece quando está ligada, com todos os casos. Aparece no clique, sob «Detalhe técnico». */
  oQueFaz: string;
  /** O detalhe que só se descobre apanhando — o que a tela mostra quando ele abre a linha. */
  pegadinha?: string;
  risco: Risco;
  /** Tem modo seco (decide e registra no log, mas não toca no Kommo). */
  temSeco: boolean;
  /**
   * Segunda variável de ambiente, a lista de quem ESCREVE: na lista de `chave` e fora desta = "só no papel"; nas duas = ligado.
   * Só o calendário tem (`FRANQUIA_CALENDARIO_APLICAR`). Sem ela, a tela mostraria "ligado" para quem está em seco.
   */
  chaveAplicar?: string;
  /** A tela só deixa passar para "ligado" quem JÁ está em "só no papel": a 1ª carga de uma automação grande precisa de um seco conferido. */
  exigeSecoAntes?: boolean;
  /**
   * O que vale quando a variável de ambiente está VAZIA. Quase tudo é `desligado`, mas duas
   * automações nasceram ligadas pra todo mundo — e isso é exatamente o tipo de coisa que ninguém
   * lembra. `seco` = nasce em "só no papel" pra rede toda: a variável lista quem está LIGADO e quem
   * não está nela fica no papel (desligar, só pela tela). Só faz sentido com `temSeco`.
   */
  quandoVazio: 'desligado' | 'todas' | 'seco';
  /** Onde a regra mora, pra quem for ler o código depois. */
  arquivo: string;
  /** Unidades que o CÓDIGO recusa, mesmo com `*` ou linha gravada: a tela mostra «fora» e o estado vale «desligado». */
  foraDasUnidades?: readonly string[];
  /** A automação SÓ existe nestas unidades (piloto): em qualquer outra a tela mostra «fora» (lista fechada, não depende do que o banco carregou depois). */
  soNasUnidades?: readonly string[];
}

/** Caxias e Petrópolis ficam fora das chaves de faltas (pedido do João, 27/11/2026). */
export const UNIDADES_FORA_DAS_FALTAS: readonly string[] = ['doutor-hernia-caxias', 'doutor-hernia-petropolis'];

/** Caxias e Petrópolis: a nota fiscal vem de regra ensinada (`unit_lessons`), que o guardrail de reembolso não lê. Lista PRÓPRIA — não é a das faltas. */
export const UNIDADES_SEM_TRAVA_DE_REEMBOLSO: readonly string[] = ['doutor-hernia-caxias', 'doutor-hernia-petropolis'];

/**
 * As 9 unidades da Suzanne e as gêmeas `-resgate` delas (a regra da clínica vale na gêmea). FORA, de propósito: Salto e Tatuí (regra própria da Dra. Luana) e as
 * outras clínicas. É a trava de verdade: o catálogo (`automacoes.ts`) usa a mesma lista para a tela mostrar «fora».
 */
export const UNIDADES_DA_REGRA_DE_PRECO: readonly string[] = [
  'doutor-hernia-acailandia',
  'doutor-hernia-araguaina',
  'doutor-hernia-balsas',
  'doutor-hernia-canaa',
  'doutor-hernia-imperatriz',
  'doutor-hernia-maraba',
  'doutor-hernia-parauapebas',
  'doutor-hernia-porto',
  'doutor-hernia-rioverde',
  'acailandia-resgate',
  'araguaina-resgate',
  'balsas-resgate',
  'canaa-resgate',
  'imperatriz-resgate',
  'maraba-resgate',
  'parauapebas-resgate',
  'porto-resgate',
];

/**
 * Unidades com REGRA DE PREÇO PRÓPRIA, que NÃO são das 9 da Suzanne (decisão do João, 24/12/2026): Boa Vista. A regra do momento é a mesma (1ª pergunta do valor: a dor
 * primeiro; contou a dor ou insistiu: o valor sai na hora, com 2 horários), mas o MODELO DE PREÇO é outro: taxa de reserva obrigatória (`spineBookingRequiresPayment`), R$ 350 no total
 * = parte antecipada por Pix + resto no dia, e a vaga só existe depois da taxa. Por isso é uma lista à parte: `UNIDADES_DA_REGRA_DE_PRECO` (a da Suzanne) segue intacta. Quem decide «a chave do valor vale nesta unidade?» chama `unidadeTemATravaDoValor`, que une as duas na hora.
 */
export const UNIDADES_COM_REGRA_DE_PRECO_PROPRIA: readonly string[] = ['doutor-hernia-boa-vista'];

/** A chave `preco-depois-da-dor` pode valer nesta unidade? As da Suzanne (e gêmeas) OU as de regra própria. Lida na hora da chamada (as duas listas), nunca copiada. */
export function unidadeTemATravaDoValor(slug: string | null | undefined): boolean {
  return !!slug && (UNIDADES_DA_REGRA_DE_PRECO.includes(slug) || UNIDADES_COM_REGRA_DE_PRECO_PROPRIA.includes(slug));
}


/**
 * Regra da Suzanne (22/12/2026): a IA NÃO promete «vou confirmar / te retorno / volto em instantes»; quando não sabe, avisa que vai pedir pra equipe responder e passa a conversa.
 * Vale só nas 9 unidades dela e nas gêmeas `-resgate` (decisão do João, 23/12). FORA, de propósito: Salto e Tatuí (Dra. Luana), Caxias, Petrópolis e as outras clínicas — nelas o texto
 * é byte a byte o de antes. Lista PRÓPRIA (não é a do preço): as duas regras podem andar separadas. Quem consulta é `agent/sem-promessa-de-retorno.ts`.
 */
export const UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO: readonly string[] = [
  'doutor-hernia-acailandia',
  'doutor-hernia-araguaina',
  'doutor-hernia-balsas',
  'doutor-hernia-canaa',
  'doutor-hernia-imperatriz',
  'doutor-hernia-maraba',
  'doutor-hernia-parauapebas',
  'doutor-hernia-porto',
  'doutor-hernia-rioverde',
  'acailandia-resgate',
  'araguaina-resgate',
  'balsas-resgate',
  'canaa-resgate',
  'imperatriz-resgate',
  'maraba-resgate',
  'parauapebas-resgate',
  'porto-resgate',
];

/**
 * Caxias e Petrópolis ficam fora da regra «a equipe entrou» (veto do João, 15/12/2026: não mexer). Lista PRÓPRIA — o código recusa mesmo com `*` ou linha
 * gravada (`regraDaEquipe`, equipe-entrou.ts) e a tela mostra «fora».
 */
export const UNIDADES_FORA_DA_REGRA_DA_EQUIPE: readonly string[] = ['doutor-hernia-caxias', 'doutor-hernia-petropolis'];

/** Onde a `chatwoot-organiza-cartao` vale: o extrator é de coluna, então o Instituto Trauma (e Salto/Tatuí, que têm a organização no Kommo) ficam fora. */
export const UNIDADES_DO_ORGANIZA_CARTAO: readonly string[] = [
  'doutor-hernia-parauapebas', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-balsas',
  'doutor-hernia-araguaina', 'doutor-hernia-rioverde', 'doutor-hernia-acailandia', 'doutor-hernia-canaa',
];

export const AUTOMACOES: readonly Automacao[] = [
  // ── movem cartão ────────────────────────────────────────────────────────────────────────────
  {
    id: 'parados',
    chave: 'PARADOS_SLUGS',
    nome: 'Worker de parados',
    resumo: 'Cartão parado há semanas sem resposta vai para PERDIDO sozinho; falta sem remarcar vai para EM ESPERA.',
    oQueFaz:
      'De hora em hora, fecha por prazo o que ninguém tocou: EM ESPERA parado há 30 dias e EM NEGOCIAÇÃO há 45 vão pra PERDIDO; NÃO COMPARECEU há 7 dias sem remarcar vai pra EM ESPERA; régua de mensagens esgotada sem resposta vai pra PERDIDO.',
    pegadinha:
      'Antes de perder alguém ele confere a franquia na hora — consulta futura ou tratamento em andamento seguram o cartão. Move no máximo 10 por regra por varredura, pra o estoque antigo entrar aos poucos em vez de numa rajada.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/parados-worker.ts',
  },
  {
    id: 'volta-espera',
    chave: 'VOLTA_ESPERA_SLUGS',
    nome: 'Volta de EM ESPERA',
    resumo: 'Paciente em EM ESPERA que volta a escrever volta sozinho para EM QUALIFICAÇÃO.',
    oQueFaz:
      'Paciente que está em EM ESPERA e volta a escrever de verdade tem o cartão devolvido pra EM QUALIFICAÇÃO na hora, com a retomada automática cancelada e uma nota explicando.',
    pegadinha:
      'Não varre etapa nenhuma: só acorda quando chega mensagem. É a rede pra SDR que estaciona cartão cedo demais. Ignora "ok, obrigado" — só conta mensagem real. Cartão com ◷ Retomar em pra frente fica em EM ESPERA (a SDR decidiu esperar; a Sofia conversa do mesmo jeito); no dia da retomada, a resposta traz o cartão de volta como sempre.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/parados-worker.ts',
  },
  {
    id: 'parados-estoques',
    chave: 'PARADOS_ESTOQUES_SLUGS',
    nome: 'Parados: o que nenhuma regra alcançava',
    resumo: 'Cartão esquecido vai para PERDIDO após 30 a 90 dias, sem consulta futura; falta recente vai para EM ESPERA.',
    oQueFaz:
      'Estende o worker de parados aos cartões que ficavam esquecidos (auditoria da Açailândia, 16/10): NÃO COMPARECEU com situação Desmarcado ou vazia, ou sem paciente achado na franquia, segue a jornada pela data da consulta (até 30 dias vai pra EM ESPERA, depois PERDIDO "desmarcou ou faltou e não remarcou"); AGENDADO com consulta vencida há mais de 30 dias (ou sem consulta) e RETORNO PÓS-TRATAMENTO sem retorno marcado há 30 dias vão pra PERDIDO; entrada e EM QUALIFICAÇÃO sem ninguém escrever nem mexer há 90 dias vão pra PERDIDO "não interagiu"; EM TRATAMENTO sem nenhum dado de sessão entra na fila da página /alta pra recepção decidir.',
    pegadinha:
      'Ligar começa a escoar o estoque que já existe (no teto de sempre: 10 por regra por varredura, de hora em hora) — por isso nasce desligada e a primeira passada deve ser "Só no papel". Só roda onde o worker de parados está ligado ou no papel. PERDIDO por fato velho (mais de 90 dias), sem data, de RETORNO PÓS e de lead dormente leva NO_FOLLOW_UP: a régua de PERDIDO não manda nada. Nada sai de EM TRATAMENTO sozinho (o gatilho da ALTA não tem condição): vai pra fila da /alta. ◷ Retomar em pra frente, consulta futura no cartão ou na franquia e tratamento em andamento seguram o cartão. Com esta chave ligada, o NÃO COMPARECEU inteiro passa a seguir a jornada (falta com mais de 30 dias vai direto pra PERDIDO, não pra EM ESPERA).',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/parados-estoques.ts',
  },
  {
    id: 'perda-ia',
    chave: 'PERDA_IA_SLUGS',
    nome: 'IA move pra PERDIDO quem já recusou',
    resumo: 'Em EM QUALIFICAÇÃO ou EM ESPERA, quem já disse que não quer e está há 48 h sem escrever vai sozinho para PERDIDO.',
    oQueFaz:
      'De hora em hora a IA lê a conversa dos cartões em EM QUALIFICAÇÃO e EM ESPERA em que o paciente não escreve há 48 h ou mais e move pra PERDIDO só quem JÁ DISSE que acabou: recusa clara ("já fechei com outro", "não tenho interesse", "achei muito caro"), fora da região ou do serviço, ou engano/spam. Grava o ⊘ Motivo do não agendamento (opção da lista da conta), uma nota com a justificativa e a frase do paciente, e a etiqueta "perdido pela IA".',
    pegadinha:
      'Nunca move: dúvida aberta (o paciente perguntou e ninguém respondeu), "vou ver / vou falar com meu marido", quem a IA não tem certeza ALTA, consulta futura (cartão ou franquia), tratamento em andamento, pagamento antecipado, Quente/Morno, ◷ Retomar em de hoje em diante, "Pausar IA" marcado, equipe falando nas últimas 24 h, NO_FOLLOW_UP/CURRÍCULO, funil TRATAMENTO. Só vale a frase do paciente que está nas 3 últimas falas dele e não é pergunta. Falha da IA ou da franquia = o cartão fica. SUMIÇO (vácuo) NÃO move aqui: é do worker de parados (régua esgotada, EM ESPERA 30 dias); aqui o vácuo só aparece como "pularia". Fica de fora NÃO COMPARECEU (tem consulta na franquia) e a entrada (é da Sofia). Teto por unidade por varredura: 20 cartões lidos e 5 movidos. Só move com motivo da lista fechada: Sem interesse, Plano de Saúde, Outra cidade, Clicou por engano, Outra patologia (levam a etiqueta NO_FOLLOW_UP ANTES da etapa, então a régua de PERDIDO de 48/96/120 h não manda nada — se a etiqueta não entrar, o cartão NÃO é movido) e Sem condições financeira (sem etiqueta: pode receber a régua). Vai se organizar, Está viajando, Assinou contrato e Informação para terceiro nunca movem. Conta sem a etiqueta NO_FOLLOW_UP (ex.: Rio Verde) não move motivo definitivo. A recusa tem de ser a última fala do paciente (depois dela só cortesia); fala com pergunta nunca conta. Em "Só no papel" a leitura RODA (~US$ 0,0004 por cartão) e a tela mostra "moveria" com padrão, motivo e justificativa — é o que se confere antes de ligar. Passa pelo mesmo fecho e pela mesma trava da perda automática do worker de parados.',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/perda-ia-worker.ts',
  },
  {
    id: 'entrada-automatica',
    chave: 'ENTRADA_AUTOMATICA_SLUGS',
    nome: 'Leads de entrada: vincular e aceitar sozinho',
    resumo: 'Conversa nova da caixa de entrada é ligada ao cartão do paciente ou entra sozinha em EM QUALIFICAÇÃO.',
    oQueFaz:
      'A cada 3 minutos olha a caixa «Leads de entrada» (só conversas de chat) e trata o lead RECENTE (com mais de 3 e menos de 120 minutos): se o telefone (últimos 8 dígitos) bate com UM cartão aberto, vincula a conversa a esse cartão; se não bate com nenhum cartão aberto, aceita o lead na primeira etapa de trabalho do funil onde ele entrou (nas Doutor Hérnia, EM QUALIFICAÇÃO). Com 2 ou mais cartões abertos no mesmo telefone não faz nada: deixa na caixa, à vista, para a recepção decidir.',
    pegadinha:
      'ACEITAR é uma mudança de etapa: os robôs de «entra na etapa» da primeira etapa (boas-vindas, primeiro contato) podem disparar. Por isso só o lead de menos de 2 horas é aceito (ENTRADA_JANELA_MIN); conversa mais velha nunca é aceita por aqui. Vincular não muda a etapa de ninguém nem dispara robô. Cartão só FECHADO (ALTA, PERDIDO, GANHO) não segura o aceite: quem volta depois da alta é cartão novo. Se a busca por telefone falha, o lead fica na caixa (nunca vira «sem cartão»). Formulário, ligação e e-mail não são tocados. Teto por rodada: 30 leads olhados e 15 escritas; erro do Kommo faz a conta descansar 5 minutos. O token precisa ser de administrador (vincular é só admin). Em «Só no papel» a tela mostra «vincularia», «aceitaria» e «pularia» (ambíguo) por lead, sem escrever nada. Junto com a Sofia: se ela já tirou o lead da caixa, o aceite dá 404 e é ignorado.',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/entrada-automatica.ts',
  },
  {
    id: 'entrada-estoque',
    chave: 'ENTRADA_ESTOQUE_SLUGS',
    nome: 'Leads de entrada: escoar o estoque antigo',
    resumo: 'Conversas antigas da caixa de entrada são ligadas ao cartão do paciente; sem cartão, esperam uma pessoa.',
    oQueFaz:
      'Para os leads de entrada com mais de 120 minutos (setembro, outubro…): se o telefone bate com UM cartão aberto, vincula a conversa a ele (como foi feito à mão em Timbó em 05/11: 274 vinculados, nenhum robô). Quem não tem cartão NÃO é aceito: fica na caixa e aparece na tela «Só no papel» como «pularia», para uma pessoa decidir. Ambíguo (2+ cartões abertos) também fica.',
    pegadinha:
      'Vincular consome o lead de entrada e não tem volta: por isso exige «Só no papel» antes. Não muda etapa, não cria cartão, não une os contatos (isso é na tela do Kommo: Contatos, Duplicados). Teto de 15 vínculos por rodada (3 em 3 minutos): um estoque de 600 leva algumas horas, sem rajada. Não depende da chave irmã «Leads de entrada: vincular e aceitar sozinho»; as duas podem ficar em estados diferentes.',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/entrada-automatica.ts',
  },
  {
    id: 'cartoes-para-juntar',
    chave: 'CARTOES_PARA_JUNTAR_SLUGS',
    nome: 'Cartões para juntar (mesmo telefone, mesmo funil)',
    resumo: 'Cartão repetido do mesmo telefone criado nos últimos 30 dias ganha a etiqueta «Juntar cartão»; nada é juntado sozinho.',
    oQueFaz:
      'De 6 em 6 horas lê (só GET) os cartões ABERTOS criados nos últimos 30 dias e procura, pelo telefone (DDD + 8 últimos dígitos), outro cartão aberto da mesma pessoa no MESMO funil — em geral um cartão velho em outro contato, em outra etapa. «Só no papel» mostra na tela «etiquetaria ⚠ Juntar cartão no #X (mesmo telefone do #Y)»; ligado põe a etiqueta «⚠ Juntar cartão» nos cartões que NÃO são o mais antigo, para a SDR filtrar. NUNCA junta, move etapa, apaga ou manda mensagem.',
    pegadinha:
      'Quem junta é uma pessoa, na tela do Kommo (Contatos › Duplicados): só ela sabe qual cartão está em AGENDADO ou EM TRATAMENTO. O aviso diz quando as etapas ou os contatos são diferentes. Teto de 15 etiquetas por rodada e 60 buscas por telefone (a conta é dividida com a Sofia). NUNCA roda em Caxias nem em Petrópolis (decisão do João: nada de robô novo lá) e pula conta dividida entre clínicas. O relatório sob demanda (GET /api/units/:id/cartoes-para-juntar) só lê e vale em qualquer unidade.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cartoes-para-juntar-worker.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'franquia-move',
    chave: 'FRANQUIA_MOVE_SLUGS',
    nome: 'A franquia move a etapa',
    resumo: 'O que acontece na franquia move o cartão: consulta marcada vira AGENDADO, atendida vira COMPARECEU.',
    oQueFaz:
      'O que acontece na franquia manda o cartão andar sozinho: marcou vira AGENDADO, foi atendido vira COMPARECEU, começou as sessões vai pra EM TRATAMENTO. Ninguém arrasta cartão na mão.',
    pegadinha:
      'A franquia nunca escreve atendido, valor nem alta por conta própria — esses três continuam vindo da tela. E a máquina se recusa a declarar falta ou perda a partir da etapa de entrada: esse cartão é da Sofia, que pode estar no meio de uma conversa. Cartão em EM ESPERA com ◷ Retomar em de hoje em diante só sai por fato novo (consulta marcada, tratamento aberto) — a mesma avaliação de antes não o puxa de volta pra COMPARECEU ou EM NEGOCIAÇÃO. Mover dispara os bots da etapa de destino: ligue em seco primeiro e leia no log (franquia-move [seco]: moveria) e no resumo da varredura (simulados) quantos cartões iriam pra onde.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-move.ts',
  },
  {
    id: 'franquia-revisao',
    chave: 'FRANQUIA_REVISAO_SLUGS',
    nome: 'Revisão dos agendados velhos',
    resumo: 'Cartões parados em AGENDADO com consulta antiga são conferidos no histórico e vão para a etapa certa.',
    oQueFaz:
      'Revê os cartões parados em AGENDADO com consulta mais antiga que D-3, buscando no histórico do paciente o que de fato aconteceu — compareceu, faltou ou desmarcou — e corrige a etapa.',
    pegadinha:
      'É a varredura que alcança o que a janela de 48 dias do sincronizador deixou pra trás. Tem modo seco próprio pra provar em produção antes de mover.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-sync-worker.ts',
  },

  {
    id: 'casamento-jornada',
    chave: 'CASAMENTO_JORNADA_SLUGS',
    nome: 'Casamento cartão × paciente e jornada (regras de 16/10)',
    resumo: 'Telefone com dois pacientes trava o cartão até a recepção escolher; mover a etapa depende de «A franquia move a etapa».',
    oQueFaz:
      'Liga as regras que o João decidiu em 16/10: dois pacientes da franquia no mesmo telefone travam o cartão com a etiqueta CONFLITO_FRANQUIA até a SDR escolher no widget qual é o paciente (o ⚙ idClient fica gravado e não pergunta de novo); o casamento cartão × paciente procura idClient → telefone → nome; ex-paciente que volta vai pra RETORNO PÓS-TRATAMENTO e tratamento finalizado nunca leva a GANHO; a jornada ancora na última avaliação; falta em retorno ou sessão não muda a etapa (vira nota + tarefa); a franquia manda no PERDIDO e na ALTA (avaliação marcada tira do PERDIDO; na ALTA, sessão marcada volta pra EM TRATAMENTO e consulta marcada vai pra RETORNO), uma vez por fato; mesmo paciente com dois cadastros na franquia ganha uma nota pra juntar; a Sofia não tira cartão do funil TRATAMENTO; e o cadastro da Sofia na franquia casa com o paciente que já existe em vez de criar outro.',
    pegadinha:
      'Em "só no papel" tudo continua como antes e a tela mostra o que as regras novas fariam de diferente (etiquetaria, moveria, alertaria, diverge, pularia). O movimento de etapa ainda passa pela chave "A franquia move a etapa": com ela desligada, nada se move. TRATAMENTO CANCELADO continua intocável (a SDR cancela no Kommo). Se a equipe puser o cartão de volta em PERDIDO ou ALTA com o mesmo fato de pé na franquia, o robô não insiste: deixa e abre uma tarefa para conferir (a marca fica em card_alert). O widget precisa da versão com o bloco "Qual é o paciente deste cartão?" para a SDR escolher.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/casamento-jornada.ts',
  },

  // NOTA: o worker de aderência ("paciente sumindo do tratamento") ainda não está commitado — mora
  // solto na árvore do João em 28/09/2026. A entrada dele foi tirada daqui de propósito: um botão
  // que não liga nada é exatamente a confusão que esta tela existe pra acabar. Quando o worker
  // subir, a entrada volta (o texto está no corpo do PR que criou este arquivo).

  // ── mandam mensagem ─────────────────────────────────────────────────────────────────────────
  {
    id: 'follow-up-24h',
    chave: 'FOLLOW_UP_24H_SLUGS',
    nome: 'Follow-up de 24h',
    resumo: 'Quem parou de responder recebe mensagem de retomada, seguindo a régua de cada etapa.',
    oQueFaz: 'Reengaja quem parou de responder, seguindo a régua configurada por etapa do funil.',
    pegadinha:
      'Onde a régua está ligada, o texto de um degrau barrado pelas travas é refeito no minuto seguinte (o modelo recebe o motivo); na 5ª barrada SEGUIDA o degrau é pulado e a escada segue. O degrau pulado não conta como envio. Se era o ÚLTIMO e alguma cobrança já tinha saído, a escada só fecha («escada concluída» + «Sem resposta») depois de reler a conversa e o cartão: com a IA pausada ou a régua desligada o degrau espera, e com pedido de saída ou opt-out a escada para com esse motivo.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/follow-up-worker.ts',
  },
  {
    id: 'cutucada-apos-equipe',
    chave: 'CUTUCADA_APOS_EQUIPE_SLUGS',
    nome: 'Cutucada da Sofia depois da equipe',
    resumo: 'Na entrada ou em EM QUALIFICAÇÃO, 2 h sem responder à equipe: a Sofia pode mandar uma única pergunta, no expediente.',
    oQueFaz:
      'Quando a SDR (a Mariana, a Giovana…) fala com um lead da entrada ou de EM QUALIFICAÇÃO e o lead não responde em 2 horas, a Sofia lê a conversa e manda UMA mensagem curta (1 ou 2 frases, terminando em pergunta) retomando o assunto da SDR. Só quando a clínica está atendendo (o horário de cada dia, ex.: sábado 7h30–13h; fuso e feriado; nunca antes das 8h nem depois das 20h), e uma única vez por lead.',
    pegadinha:
      'Quem falou por último vem da conversa oficial do Kommo, porque a fala da SDR pelo celular (WhatsApp Lite) nunca passa pelo nosso banco: o celular aparece lá como «WhatsApp Lite», a Sofia como «Salesbot» (e só vale se bate com um envio que o nosso agente registrou), e a saudação automática do app e os robôs de ▶ Retomada contam como robô, não como equipe. Fala da SDR com mais de 48 h não cutuca. Nunca cutuca: paciente em tratamento ou com consulta futura (cartão ou franquia; com o índice de telefones da franquia velho ou vazio, não manda), quem a equipe prometeu retornar («vou verificar e te retorno»: a dívida é da clínica), número interno, NO_FOLLOW_UP / NAO_PERTURBAR / CURRÍCULO / opt-out, «Pausar IA» ou pausa com data, ◷ Retomar em de hoje em diante, unidade em pausa, quem já recebeu as 2 cobranças do dia. A mensagem nunca fala de preço, Pix, sinal, horário nem ligação que a conversa não tenha citado. Em «Só no papel» a Sofia escreve de verdade (centavos) mas NÃO envia: a tela mostra o texto que mandaria e, em «pularia», o motivo. O prazo muda por unidade em «pipelineIntents.cutucada_espera_min» (padrão 120). Não mexe no follow-up-24h, e por isso ligada ela NÃO roda onde o follow-up-24h está ligado (as duas mandariam toque ao mesmo lead; no papel roda em qualquer unidade). Ligue só depois de conferir os textos do papel.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cutucada-apos-equipe-worker.ts',
  },
  {
    id: 'figura-lead-mudo',
    chave: 'FIGURA_LEAD_MUDO_SLUGS',
    nome: 'Figura ao paciente que não respondeu a saudação',
    resumo: 'Quem escreveu uma vez e ficou 30 min calado depois da saudação recebe a figura da clínica, uma única vez.',
    oQueFaz:
      'A cada 5 minutos, nas conversas do Kommo com fala do paciente nas últimas 24 h, lê a conversa oficial do Kommo. Quando ela é só um bloco do paciente, depois a saudação da Sofia (ou de robô) e 30 minutos de silêncio do paciente desde a última fala da saudação, dispara o robô da unidade que manda SÓ a figura (POST /api/v4/bots/<id>/run; Tatuí 23517, Salto 24927, em CONFIG_PADRAO de figura-lead-mudo.ts ou FIGURA_LEAD_MUDO_CONFIG). Uma vez por cartão, para sempre (marca em execution_traces, id figura-lead-mudo-<unidade>-<cartão>, gravada antes do disparo). Grava no nosso histórico uma fala «[Imagem enviada pela clínica: …]» para a Sofia entender a resposta. Pedido da Dra. Luana (Salto e Tatuí), 14/12/2026.',
    pegadinha:
      'NASCE DESLIGADA; unidade sem robô configurado não dispara mesmo ligada (diz no log). Não dispara: unidade em pausa, pausa com data no cartão, caixinha Pausar IA, cartão fora da etapa configurada (EM QUALIFICAÇÃO: ganho, perdido e tratamento ficam de fora), paciente que respondeu, conversa em que a equipe falou, que começou por nós (disparo/modelo), que já tem imagem ou arquivo nosso, ou com a última fala do paciente há mais de 23 h (janela do WhatsApp); número interno, não-paciente e paciente da franquia (a mesma conferência da cutucada, que na dúvida não manda). Sem retroativo: só fala do paciente das últimas 24 h e saudação de até 3 h (ligar a chave não manda para quem foi saudado de manhã). NÃO depende da régua nem de anúncio (opção soAnuncio na config, padrão desligada). No máximo 10 disparos por unidade a cada 5 min. Kommo que recusou (4xx) solta a marca e tenta de novo, até 3 vezes; 5xx ou disparo sem resposta mantém a marca (pode ter saído). Usa o cliente do Kommo SEM o freio global. Em «só no papel» registra «mandaria» e não toca no paciente.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/figura-lead-mudo.ts',
  },
  {
    id: 'ja-e-paciente',
    chave: 'JA_E_PACIENTE_SLUGS',
    nome: 'Quem já é paciente não recebe mensagem de lead',
    resumo: 'Paciente atendido há pouco ou em tratamento pode deixar de receber as retomadas da Sofia; quem faltou segue recebendo.',
    oQueFaz:
      'Uma lista só de «quem não recebe mensagem automática de lead»: o paciente cuja consulta já foi feita (cartão: Atendido/Compareceu), que fechou tratamento, está em tratamento, tem sessão marcada, foi avaliado nos últimos 60 dias (ou teve consulta passada ainda sem baixa) ou teve alta com sessão nos últimos 180 dias (franquia) não recebe a cutucada depois da equipe, o degrau da escada do follow-up (inclusive a cobrança de Pix) nem a reabertura pós-handoff da Sofia. Em «Só no papel», anota na tela «pularia (motivo)» e tudo segue como hoje.',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes. Falta já baixada como falta NÃO conta (quem faltou continua alvo da régua de falta); consulta atendida ou tratamento fechado no cartão há mais de 60/180 dias também não (volta com dor nova = lead) e consulta futura sozinha também não (a escada de Pix existe para quem acabou de marcar). No follow-up e na reabertura só o CARTÃO é lido (de graça: situação da consulta, compareceu, tratamento fechado); a franquia entra na cutucada, que já a consulta. NÃO cobre as réguas da rotina diária (esquecidos, ex-lead), que têm a conferência própria da franquia, nem a resposta da Sofia a quem escreve num cartão novo (outra chave). Quando bloqueia o follow-up, a conversa leva o motivo «paciente: …» e a escada não volta sozinha. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/ja-e-paciente.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'follow-up-um-cerebro',
    chave: 'FOLLOW_UP_UM_CEREBRO_SLUGS',
    nome: 'Um cérebro só na cobrança do Kommo (texto conferido antes de sair)',
    resumo: 'Confere a mensagem de retomada antes de sair e tenta barrar a que afirma dia, hora ou vaga que o sistema não confirma.',
    oQueFaz:
      'Antes de o degrau da escada do follow-up sair, o texto que a Sofia escreveu é conferido contra a consulta gravada no nosso vínculo com a franquia e contra os dados da unidade: data, hora e dia da semana que não batem, endereço, CEP ou cidade de outra unidade, link, e vaga ou horário AFIRMADO («tenho horário amanhã às 14h»). Se o texto afirma o que o dado não sustenta, ele NÃO sai: a Sofia escreve de novo no minuto seguinte (sabendo o que errou; é 1 chamada a mais ao modelo por degrau recusado) e, na segunda recusa, o degrau é pulado e a escada segue no degrau seguinte. O degrau pulado não conta como envio. Se o pulado era o ÚLTIMO degrau e alguma cobrança já tinha saído, a escada fecha, depois de reler a conversa e o cartão (parada «escada concluída» e carimbo «Sem resposta»): em até 24 h o cartão vai a PERDIDO «Não interagiu» sem a mensagem de despedida. Se nenhuma tinha saído, para como «degrau pulado sem envio anterior», sem carimbo.',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes. A conferência em si não chama o modelo (é a mesma `recusarTexto` do CRM novo, com os dados do cadastro do Kommo); só a reescrita, ligada, chama. NÃO é recusado: a OFERTA de consultar a agenda («consigo ver os horários desta semana?»), horário de funcionamento («das 8h às 18h»), hora que o próprio paciente disse (sem consulta marcada), a véspera da consulta gravada (o prazo do Pix) e, sem consulta no vínculo, dia da semana solto e «amanhã». É recusado: hora oferecida como horário de consulta («às 14h»), data concreta («dia 15/12») e vaga ou horário afirmado, sem consulta que os sustente. LIMITE CONHECIDO da conferência de hora (a main também deixa passar; medido em 30 dias: 1 caso das duas primeiras e 8 da última, nenhum com palavra de marcação): NÃO são recusadas uma faixa de horas («das 14h às 16h», «entre 14h e 15h»), hora até 40 caracteres depois de «atendemos»/«funcionamos»/«abrimos», e a hora que o paciente disse, mesmo numa frase que a dá como horário de consulta («sua avaliação fica amanhã às 14h»). Vaga afirmada depois de «fui ver/olhar/conferir»: só «tenho, temos, há, abriu, liberou, surgiu, sobrou, reservei, garanti» contam; «tem» passa («fui ver aqui e tem vaga amanhã»: 1 caso em 30 dias, a main também deixa passar). Nos degraus de PAGAMENTO sem consulta no vínculo (o vínculo só a tem em 23 de 135 cobranças de Pix) data, hora e dia do prazo NÃO são conferidos: não há com quê. O valor em reais NÃO é conferido aqui (o guardrail da régua já o confere). Em «Só no papel» o envio não muda e a tela anota UMA LINHA POR DEGRAU E TENTATIVA (alvo «follow-up:d<degrau>:t<tentativa>»): o tipo da decisão no campo «valor» (mandar | calar), o que o portão faria em «noCartao» (envia | reescreve | pula) e o motivo («texto-recusado:hora-errada»), sem gravar o texto; a tela mostra «pularia» também com a chave ligada (mesmos verbos). NÃO decide por recusa do paciente («não quero», «já marquei»): o reconhecimento de pedido de parar é o de `pediu-para-parar.ts`, na chegada da mensagem. Desligar a chave devolve a régua ao comportamento da main sem migração. NUNCA liga em Caxias e Petrópolis.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/follow-up-um-cerebro.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'nao-paciente-manual',
    chave: 'NAO_PACIENTE_MANUAL_SLUGS',
    nome: 'Não-paciente marcado pela equipe (funcionário, currículo)',
    resumo: 'Cartão «Não é paciente (currículo)» para de receber mensagem; a Sofia só se cala onde a chave de calar estiver ligada.',
    oQueFaz:
      'Quando a equipe marca um cartão como PERDIDO "Não é paciente (currículo)" — funcionário da clínica, candidato a vaga —, põe NO_FOLLOW_UP e CURRÍCULO, cancela a régua de PERDIDO do Kommo (o cartão sai e volta de PERDIDO, se a unidade tiver a etapa de passagem) e lembra do TELEFONE: nos próximos cartões dessa pessoa, a Sofia não responde e a cutucada não fala.',
    pegadinha:
      'Os robôs de PERDIDO do Kommo leem a etiqueta no evento: sem sair e voltar, a régua que já ficou agendada sai mesmo com a etiqueta. A etapa de passagem é pipeline_intents.nao_paciente_reentrada_status_id e precisa ser uma etapa do COMERCIAL SEM robô de entrada (Petrópolis: EM QUALIFICAÇÃO, 111915771); sem ela, só etiqueta. A memória do telefone é a parada de follow-up da conversa (gravada por cima de outro motivo) e vale só onde a chave está LIGADA; a Sofia só cala onde «Sofia calada para paciente em tratamento» (calar-paciente-em-tratamento) também está ligada — a nota no cartão diz «marcado como NÃO-PACIENTE». Falhou no meio? A marca pendente faz a próxima rodada refazer, e o cartão que ficou na etapa de passagem volta para PERDIDO. Marcado por engano: limpar follow_up_stopped_reason das conversas daquele telefone. Varre os PERDIDO das últimas 72 h, a cada 10 min, até 20 por rodada. "Só no papel" mostra o que faria.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/nao-paciente-manual-worker.ts',
  },
  {
    id: 'confirmacao-d2',
    chave: 'CONFIRMACAO_D2_SLUGS',
    nome: 'Reforço de confirmação (D-2)',
    resumo: 'Paciente recebe um 2º pedido de confirmação dois dias antes da consulta, salvo onde vale a confirmação no dia útil.',
    oQueFaz: 'Manda um segundo toque de confirmação dois dias antes da consulta, além do da véspera.',
    pegadinha:
      'A confirmação de véspera tem chave por consulta desde a v1.139.0 pra não repetir. 15 das 16 unidades não têm bot de lembrete no Kommo — sem ele, quem confirma é isto aqui.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/reminder-worker.ts',
  },
  {
    id: 'confirmacao-dia-util',
    chave: 'CONFIRMACAO_DIA_UTIL_SLUGS',
    nome: 'Confirmação no dia útil anterior',
    resumo: 'A confirmação da consulta sai uma vez só, no último dia útil antes dela (a de segunda sai na sexta).',
    oQueFaz:
      'A confirmação de presença da CONSULTA sai uma vez só, no último dia útil antes dela (segunda a sexta, sem feriado nacional): a de segunda é confirmada na sexta, a do dia seguinte a um feriado, antes do feriado. Substitui o reforço de 2 dias (D-2) e a véspera de calendário. Não pergunta a quem já confirmou: consulta CONFIRMADO na franquia, ou "✅ Agendamento confirmado" da Sofia nas últimas 12 h. O texto pode ser o da própria clínica (Petrópolis usa o que a equipe mandava à mão).',
    pegadinha:
      'O texto e o canal de cada unidade moram no código (confirmacao-unidade.ts, POR_UNIDADE); unidade fora da lista usa o texto da rede. Petrópolis está no WhatsApp Lite: lá a mensagem sai mesmo sem a janela de 24 h. Se a unidade for para a API oficial, tire isso do código antes. A resposta do paciente vale por 6 dias (na rede, 48 h). Se o envio cair em nota interna, vira tarefa de ligação: no dia seguinte a consulta já saiu da lista e não há 2ª chance. Sessão NÃO entra aqui.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/reminder-worker.ts',
  },
  {
    id: 'lembrete-seguro',
    chave: 'LEMBRETE_SEGURO_SLUGS',
    nome: 'Lembrete sem erro (checagens do servidor)',
    resumo: 'Antes do lembrete de consulta do sistema (não o do robô do Kommo), confere se já confirmou ou se alguém já avisou.',
    oQueFaz:
      'Antes de o servidor lembrar uma consulta (reforço de 2 dias e véspera), confere o que faltava: quem JÁ confirmou (CONFIRMADO na franquia, ou «Agendamento confirmado» há menos de 12 h) não é perguntado de novo; consulta que OUTRO já lembrou nas últimas 30 h (robô do Kommo, a equipe) não é repetida; o «seco» anota quando o nome do cartão não é o do paciente na franquia (telefone da família), só para medir — o cumprimento segue o do cartão. Em «Só no papel», anota na tela «mandaria/pularia (motivo)» sem mudar nada do que o servidor faz hoje.',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes. Nas unidades em que a véspera é do robô do Kommo (chave «Véspera pelo robô do Kommo» fora de «Desligado»), o servidor NUNCA manda: lá a chave só anota o que faria (e só em «Só no papel», até 80 consultas por varredura), para comparar com o que o robô mandou — não desliga nem muda o robô. Falha nas checagens nunca segura o lembrete: ele sai como sempre. NÃO cobre sessão (tratamento): o lembrete de sessão é 100% dos robôs do Kommo. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`). O seco lê o cartão, as etapas e a conversa de cada consulta de amanhã (leituras a mais no Kommo, só nas unidades em «Só no papel»).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/lembrete-seguro.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'confirmacao-d1',
    chave: 'CONFIRMACAO_D1_SLUGS',
    nome: 'Véspera pelo robô do Kommo',
    resumo: 'A pergunta «você vem amanhã?» da véspera passa a sair pelo robô do Kommo, que precisa do gatilho de 24 h criado lá.',
    oQueFaz:
      'A pergunta da véspera ("você vem amanhã?") passa a sair pelo robô do Kommo, 24 h antes da ◷ Data da Consulta, para TODO paciente agendado — não só para quem a Sofia marcou. Quando o paciente toca "Confirmar presença" (ou "Preciso remarcar"), o sistema responde sozinho, confirma a consulta na franquia e, se pediu para remarcar, abre tarefa para a equipe.',
    pegadinha:
      'Fora de "Desligado" — inclusive em "Só no papel" — a véspera do SERVIDOR não sai nesta unidade (senão o paciente recebe duas perguntas): crie o gatilho de 24 h no Kommo (script acailandia-gatilho-vespera.js) e mude a chave NO MESMO MOMENTO. Também vale para o botão do lembrete do dia (3 h antes). Só trata o TOQUE no botão (ou o mesmo texto digitado) quando a última mensagem da conversa foi o lembrete do robô — se a SDR ou a Sofia falaram depois, segue com a Sofia; resposta solta ("sim", "ok") também. Lembrete que não diz se é consulta ou sessão, ou hora que não bate com a agenda: responde e abre tarefa, sem confirmar na franquia. Em "Só no papel" o toque segue com a Sofia e a tela mostra o que o sistema faria.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/resposta-ao-lembrete.ts',
  },
  {
    id: 'confirmacao-manha',
    chave: 'CONFIRMACAO_MANHA_SLUGS',
    nome: 'Confirmação na manhã da consulta',
    resumo: 'No dia da consulta, de 5 h a 1h30 antes, quem ainda não confirmou pode receber «você consegue vir?» com botões.',
    oQueFaz:
      'No próprio dia da consulta, de 5 h a 1 h 30 antes do horário (e só com a clínica atendendo, 8h–20h), manda UMA mensagem curta ("sua consulta é hoje, às 14:30. Você consegue vir?") com os botões Confirmo / Preciso remarcar. Confirmou: o mesmo tratador da véspera marca CONFIRMADO na franquia e no cartão. Pediu para remarcar: segue a chave «Oferecer 2 horários a quem não vai conseguir ir».',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes: a tela mostra a mensagem que mandaria e para quem. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`). Não pergunta a quem já confirmou (CONFIRMADO na franquia, «confirmo» à véspera ou ao reforço desta consulta, «Agendamento confirmado» da Sofia há menos de 12 h), a quem pediu para remarcar, a quem escreveu que não vem, nem a cartão em etapa de cancelado/perdido/em espera. Não sai onde a véspera é do robô do Kommo (chave «Véspera pelo robô do Kommo» fora de «Desligado»): lá o lembrete do dia já é do robô. ALCANCE: só chega a unidades com a véspera do SERVIDOR (em 30 dias foram 40 perguntas do servidor contra 465 lembretes do robô do Kommo): na maior parte do volume esta chave não muda nada. A varredura é a cada 15 min. Consulta antes das 9h30 não tem margem (a clínica abre às 8h e a pergunta precisa de 1 h 30 de folga) e fica só com a véspera; entre 9h30 e 10h30 a janela é curta (só depois que a clínica abre). Canal: com a janela de 24 h aberta vai texto pelo chat; FECHADA, só sai se a unidade tiver o modelo aprovado da manhã (`pipeline_intents.manha_salesbot_id` — o da véspera diz "amanhã" e NÃO serve); sem modelo, não manda nada e não abre tarefa (tenta de novo na varredura seguinte, enquanto a janela existir). Se o Kommo falhar ao ler o cartão, as etapas ou a conversa, o paciente é pulado nessa varredura (nunca pergunta sem ter conferido). Conversa que não deu para ler conta como janela fechada. No WhatsApp Lite: no máximo 10 mensagens novas por unidade POR HORA (a varredura é de 15 em 15 min, o teto vale para a hora inteira). Marca própria (`confirmacao_d0:<horário>`): uma pergunta por consulta, horário novo é pergunta nova.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/confirmacao-manha.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'remarcar-oferta',
    chave: 'REMARCAR_OFERTA_SLUGS',
    nome: 'Oferecer 2 horários a quem não vai conseguir ir',
    resumo: 'Paciente que diz que não vai conseguir ir recebe da Sofia 2 horários reais para remarcar na hora.',
    oQueFaz:
      'Quando o paciente que JÁ tem consulta diz que não vai conseguir, pede para desmarcar ou toca em «Preciso remarcar» (ou responde "2") na pergunta de confirmação, a Sofia responde na hora com 2 horários reais de consultar_horarios, os mais próximos que cabem, em vez de cancelar ou só abrir tarefa. Só remarca se ele escolher; a consulta atual segue de pé até lá. "Não quero mais", "desisti" e afins são respeitados: sem oferta e sem insistência.',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`). São dois efeitos: (1) o prompt da Sofia ganha a regra de oferecer 2 horários antes de qualquer cancelamento — só com a chave LIGADA; (2) o toque em «Preciso remarcar» da pergunta que o SERVIDOR mandou (véspera, reforço, manhã) deixa de ter a resposta pronta e a conversa segue com a Sofia; a tarefa para a equipe continua, com prazo de 1 h, como rede de segurança (se a Sofia estiver calada naquela etapa ou o paciente não escolher, é a tarefa que segura). Em «Só no papel» só o efeito (2) aparece na tela ("responderia com 2 horários") e NADA muda para o paciente; o prompt só muda ligado. NÃO cobre o toque no botão do lembrete do ROBÔ DO KOMMO (Salto, Tatuí, Açailândia: chave «Véspera pelo robô do Kommo»): lá segue a resposta pronta e a tarefa. A oferta depende de consultar_horarios, que confere cada horário com a franquia; agenda indisponível = a Sofia não oferece e diz que a equipe confirma.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/remarcar-oferta.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'confirmar-sessao',
    chave: 'CONFIRMAR_SESSAO_SLUGS',
    nome: 'Confirmar presença das sessões',
    resumo: 'Quem toca «Confirmar presença» no lembrete da sessão tem a sessão confirmada, se o horário bater com a agenda.',
    oQueFaz:
      'Quando o paciente em tratamento toca "Confirmar presença" no lembrete da sessão (24 h ou 3 h antes da ◷ Próxima sessão), o sistema responde sozinho e marca a sessão como CONFIRMADA na franquia. "Preciso remarcar" vira tarefa para a equipe com a resposta ao paciente.',
    pegadinha:
      'Acha a sessão pelo horário da ◷ Próxima sessão, entre as sessões de TODOS os tratamentos do paciente (e confirma junto as que vêm coladas no mesmo dia, até 60 min depois — quem faz dois tratamentos seguidos) — se não bater exatamente, não confirma nada na franquia: responde e abre tarefa para a equipe confirmar na agenda. Responde mesmo com a Sofia calada na etapa, porque é resposta a um lembrete que nós mandamos.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/resposta-ao-lembrete.ts',
  },
  {
    id: 'alerta-sem-resposta',
    chave: 'ALERTA_SEM_RESPOSTA_SLUGS',
    nome: 'Alerta: paciente sem resposta (Telegram + tarefa no cartão)',
    resumo: 'No horário de atendimento, paciente sem resposta há 5 min gera aviso no Telegram do João e tarefa da equipe no cartão.',
    oQueFaz:
      'Quando uma mensagem do paciente fica 5 minutos sem NENHUMA resposta (nem da equipe, nem da Sofia, nem de robô), manda um alerta no Telegram do João com a unidade, o contato, a última mensagem e o link do cartão E também cria, no mesmo momento, uma TAREFA no cartão do Kommo para a equipe da unidade ("ALERTA · … Paciente sem resposta há N min… Responda agora"), com prazo agora e no responsável do cartão. Um alerta e uma tarefa por espera: só voltam depois que alguém responder e o paciente ficar sem resposta de novo.',
    pegadinha:
      'Só em horário de atendimento da unidade (8h–20h, dias da agenda, sem feriado) e só para mensagem dos últimos 60 minutos — a volta de uma queda não vira rajada. Quem decide se houve resposta é a conversa oficial do Kommo (a mesma que a Sofia lê). Se o Kommo recusar a tarefa, o Telegram sai mesmo assim dizendo que a tarefa não foi criada (uma tentativa por espera, para não duplicar); se faltar TELEGRAM_BOT_TOKEN no servidor, a tarefa sai e o Telegram não. Em "só no papel" nada é criado no Kommo. Os grupos das unidades no Telegram ficam para depois.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sem-resposta-worker.ts',
  },
  {
    id: 'alerta-sem-resposta-grupo',
    chave: 'ALERTA_SEM_RESPOSTA_GRUPO_SLUGS',
    nome: 'Alerta no grupo de WhatsApp da recepção: paciente 15 minutos sem resposta',
    resumo: 'Com grupo da recepção cadastrado, paciente sem resposta há 15 min no horário de atendimento gera aviso, até 6 por hora.',
    oQueFaz:
      'Quando uma mensagem do paciente fica 15 minutos sem NENHUMA resposta (nem da equipe, nem da Sofia, nem de robô), em horário de atendimento da unidade, manda UMA mensagem curta ao grupo de WhatsApp da recepção da própria clínica: «🔔 Paciente aguardando resposta — primeiro nome — sem resposta há N min — link do cartão». É o alerta que o «Alerta: paciente sem resposta (Telegram + tarefa no cartão)» faz só para o João, agora para quem pode responder. NÃO avisa paciente JÁ EM TRATAMENTO (pedido da Dra. Luana, 14/12/2026): cartão, na hora da varredura, em funil cujo nome contém «TRATAMENTO» (menos a etapa tratamento cancelado, que volta a ser lead) ou em Ganho de qualquer funil; não grava marca (saiu do tratamento, volta a valer) e, se não conseguir ler o cartão no Kommo, manda como antes.',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel»: a tela «Só no papel» mostra «mandaria» com o texto pronto e «pularia/aviso do teto» quando o teto de 6 por hora seria atingido; nada sai. INDEPENDENTE da chave «Alerta: paciente sem resposta (Telegram + tarefa no cartão)»: não liga nem muda aquela (continua 5 min, Telegram do João e tarefa); com as duas ligadas a equipe vê o grupo E a tarefa. A detecção é a MESMA do worker antigo (conversa oficial do Kommo, qualquer saída encerra a espera, agradecimento «ok/obrigada» não alerta, mensagem de até 75 min (60 min depois dos 15), 8h–20h nos dias da agenda, sem feriado), só com 15 min. «Pausar IA» NÃO exclui (igual ao antigo): a pausa tira a Sofia, não põe ninguém para responder; quando a equipe responde, a espera acaba e nada sai. USA o mesmo grupo e a mesma instância do «Aviso à recepção quando a Sofia mexe com agendamento» (AVISO_CLINICA_AGENDAMENTO_DESTINOS, JSON slug → grupo, e a instância: a URL AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL é OBRIGATÓRIA; só o cabeçalho e o valor têm recuo para EVOLUTION_ALERT_HEADER/VALUE): unidade sem destino ou sem a URL não recebe (diz no log, uma vez; hoje só Salto e Tatuí têm destino). Em «Só no papel» a simulação diz «SEM destino configurado» quando a unidade não teria para onde mandar. Um alerta por espera (a marca fica no banco e vale entre reinícios; novo só depois que alguém responder e o paciente voltar a esperar, ou 12 h). Não duplica o alerta «Paciente aguardando a equipe» da passagem calada («Se a IA não responder e a passagem for calada, avisar o grupo…», quando existir): se esse já tocou o grupo por este cartão nesta espera, este não sai. TETO: no máximo 6 alertas por hora e unidade. O que passa do teto fica sem aviso e é reavaliado a cada 5 min: sai quando abrir vaga, se o paciente seguir esperando (e a mensagem tiver menos de ~75 min), e a vaga vai para a candidata cuja ÚLTIMA FALA do paciente, gravada no banco, é a mais antiga (a ordem é pela última fala, não pelo começo da espera: quem escreve de novo vai para o fim da fila); quem espera há 30 min ou mais (tempo total de espera) e segue sem vaga dispara o AVISO ÚNICO do teto («Vários pacientes aguardando resposta», 1 por hora e unidade, sem nome e sem número), que cobre o que envelhecer sem vaga. As vagas são refeitas pelas marcas do banco depois de um reinício (o aviso único do teto não: no máximo mais um); quem foi alertado duas vezes na mesma hora conta uma vez só nessa recontagem (uma marca por cartão), e se o banco não responder à recontagem a unidade não manda nada até conseguir. O tempo aparece como no alerta antigo («16 min», «12h45»). Só nome (primeiro nome do contato; «paciente (sem nome)» se for número), minutos e link — sem telefone e sem a fala do paciente (o Telegram do João leva a última mensagem; o grupo não). Unidade cuja conversa oficial o Kommo recusa (403: Imperatriz e Parauapebas) nunca alerta, como no alerta antigo. Lê a conversa de cada candidata no Kommo (leitura que falha ou cartão sem vaga só é relido 5 min depois; soma ao que o worker antigo já lê, quando as duas estão ligadas). Envio recusado pela Evolution (ou que lança erro) não grava a marca nem gasta vaga, e a unidade para a varredura e espera 5 min antes de tentar de novo — também quando quem foi recusado é o aviso único do teto; sem resposta (pode ter saído) não repete.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sem-resposta-grupo.ts',
  },
  {
    id: 'disparo-campanha',
    chave: 'DISPARO_CAMPANHA_SLUGS',
    nome: 'Disparo de campanha pela API oficial',
    resumo: 'A campanha aprovada pelo João sai pelo WhatsApp oficial, em lotes e no horário; só à lista de teste, até ele liberar.',
    oQueFaz:
      'Manda o modelo da campanha (Outubro Rosa…) pela API oficial do WhatsApp com o token da unidade, sem a tela de Transmissões do Kommo e sem o código por e-mail. Só sai onda que o João APROVOU na tela de aprovação: ele vê a unidade, quantas pessoas e o texto final antes de sair. Depois manda sozinho, em lote, com os freios.',
    pegadinha:
      'NASCE EM "SÓ NO PAPEL" PARA A REDE TODA: em seco, decide tudo (franquia, SAIR, janela, tetos) e grava quem RECEBERIA, mas não manda nada nem escreve no Kommo — a chave lista quem está LIGADO. Mesmo ligado, só recebe de verdade quem estiver em DISPARO_LISTA_DE_TESTE (números de teste); sem a variável NINGUÉM recebe, e `*` solta a onda aprovada inteira — uma decisão à parte, depois da prova. Freios por unidade: 9h–18h de segunda a sexta (sem feriado), 30 por hora e 100 por 24 h, para de vez se mais de 3 pessoas responderem SAIR e pausa se 5 envios seguidos falharem. Nunca manda para quem tem consulta futura ou tratamento aberto na franquia (reconferido na hora do envio), para quem respondeu SAIR, nem duas vezes para a mesma pessoa na campanha. Mensagem por fora do Kommo não aparece lá: cada envio deixa uma nota no cartão.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/disparo/lote.ts',
  },
  {
    id: 'chatwoot-disparo',
    chave: 'CHATWOOT_DISPARO_SLUGS',
    nome: 'Disparos pelo CRM (tela «Disparos»)',
    resumo: 'A tela «Disparos» do CRM envia um modelo aprovado em ondas, depois da aprovação; só à lista de teste, até liberar.',
    oQueFaz:
      'A tela «Disparos» do menu do CRM: a equipe filtra as conversas da caixa de WhatsApp oficial (etiqueta, etapa, quanto tempo sem interação), escolhe um MODELO APROVADO na Meta, vê a prévia por pessoa e a administração aprova; o envio sai em ondas, pela própria conversa do CRM (a mensagem aparece lá). É o mesmo motor do «Disparo de campanha» (a lista aqui vem do CRM, não da etiqueta do Kommo): mesma janela de horário, mesmos tetos, mesma parada por SAIR.',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL» EM TODAS AS UNIDADES: em seco, monta a lista, confere tudo e grava quem RECEBERIA, mas não manda nada. Mesmo ligado, só recebe de verdade quem estiver em CHATWOOT_DISPARO_LISTA_DE_TESTE da unidade (`slug=telefone,telefone` ou `slug=*`; lista PRÓPRIA do CRM, separada da DISPARO_LISTA_DE_TESTE do Kommo; sem a unidade lá ninguém recebe). Só a Doutor Digital liga (console): a tela Robôs da clínica NÃO mostra nem muda esta automação. Só aprova administrador da Doutor Digital (KIT_ADMINS_DD); a administradora da clínica só aprova se o ajuste «gerente aprova» da unidade for ligado (desligado de fábrica). Nunca manda para: quem respondeu SAIR, etiqueta «sem-follow-up», contato «interno», telefone repetido, quem recebeu outro disparo nos últimos 7 dias nem — em unidade com agenda da franquia — quem tem consulta marcada ou tratamento aberto (reconferido na hora do envio). A caixa precisa ser WhatsApp oficial de verdade (Channel::Whatsapp): caixa de API registrada como «cloud» é recusada. Não usa a campanha nativa do CRM (ela não tem freio, manda para quem pediu SAIR).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/disparo/chatwoot/porto.ts',
  },
  {
    id: 'chatwoot-tarefas',
    chave: 'CHATWOOT_TAREFAS_SLUGS',
    nome: 'Tarefas do CRM (mensagem agendada, ligação, lembrete)',
    resumo: 'A tela «Tarefas» agenda mensagem, ligação ou lembrete e avisa a atendente no WhatsApp, se o número estiver cadastrado.',
    oQueFaz:
      'A tela «Tarefas» do CRM: a menina agenda uma MENSAGEM ao paciente (sai sozinha na hora, pela própria conversa), uma LIGAÇÃO ou um lembrete, e o robô lembra: uma nota privada com menção a ela na conversa (o sininho do CRM) e uma mensagem no WhatsApp PESSOAL dela, se a Doutor Digital cadastrou o número. Na ligação a menina registra o resultado (atendeu, não atendeu, remarcar). Quando uma mensagem sai (ou não sai), ela é avisada.',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL» EM TODAS AS CONTAS: em seco a tela funciona (criar, listar, marcar feita), mas o robô só decide e anota «mandaria…» — nada vai ao paciente, nada vai ao WhatsApp da menina e nada é escrito na conversa. Ligado: a mensagem sai por texto livre se a janela de 24 h do WhatsApp está aberta; senão só por um MODELO APROVADO escolhido ao agendar (sem modelo, não sai e a menina é avisada). Nunca manda para quem pediu SAIR, conversa com a etiqueta sem-follow-up ou contato interno, nem fora de 8h–20h (fuso da unidade; CRM_TAREFAS_JANELA muda). Tarefa atrasada em mais de 2 h (servidor fora do ar; CRM_TAREFAS_ATRASO_MAX_MIN muda) não sai sozinha: fica «Aguardando» até a menina confirmar na tela. Uma vez só: o robô pega a tarefa no banco antes de mandar; se travar no meio vira «não sei se saiu» e NUNCA é reenviada sozinha. O número do WhatsApp de cada menina só a administração da Doutor Digital cadastra (tela Tarefas). Até 20 mensagens por ciclo de 1 minuto.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/crm-tarefas/ciclo.ts',
  },
  {
    id: 'chatwoot-demora',
    chave: 'CHATWOOT_DEMORA_SLUGS',
    nome: 'Quando a equipe demora a responder (espera ao paciente + aviso à SDR e à gerente)',
    resumo: 'Paciente sem resposta da equipe pode receber «já já alguém te responde» aos 5 min; aos 10 e 30 min a equipe é avisada.',
    oQueFaz:
      'Paciente escreveu e ninguém da EQUIPE respondeu: aos 5 min vai uma mensagem de espera ao paciente («Oi, Maria! Recebemos sua mensagem 😊 Já já alguém da equipe te responde.», uma vez por conversa por dia); aos 10 min, um WhatsApp para quem está com a conversa (sem responsável ou sem número cadastrado: para a gerente) e uma nota com @menção no CRM; aos 30 min, um WhatsApp para a gerente. Cada aviso sai no máximo uma vez por espera (até a equipe responder).',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL» EM TODAS AS CONTAS: em seco decide tudo e só anota «mandaria…» no banco (chatwoot_regua_disparo, regra demora-* com sufixo ~seco) — nada vai ao paciente, ao CRM nem ao WhatsApp de ninguém. A espera NÃO usa o «aguardando» do Chatwoot (ele é zerado por qualquer mensagem de saída — a própria mensagem de espera, a régua, o robô — e, depois da mensagem de espera, a tela Hoje deixa de contar aquela conversa como «esperando»): conta da 1ª mensagem do paciente depois da última resposta HUMANA (usuário do CRM ou celular da unidade), ignorando robô, mensagem de espera e notas. A fala da Sofia zera a conta (o paciente que ela respondeu não espera a equipe) e a passagem da Sofia abre a espera na hora da passagem. Nunca fala com o paciente: com a Sofia atendendo (etiqueta sofia-atendendo) ou prestes a responder, contato interno, grupo, etiqueta historico ou sem-follow-up, quem pediu SAIR, janela de 24 h fechada, conversa resolvida/adiada, fora de 8h–20h da unidade (CRM_TAREFAS_JANELA muda), «ok/obrigada» depois de uma resposta nossa. Aviso atrasado demais (servidor parado) não sai: mensagem de espera até 60 min de espera, aviso de 10 min até 90, o de 30 até 180. WhatsApp pelo canal dos alertas (EVOLUTION_ALERT_*), com os números de «crm_tarefa_zap» (tela Tarefas): atendente sem número = o aviso vai para a gerente. Com CRM_DEMORA_GRUPOS={"<slug>":"<id>@g.us"} a unidade manda os avisos de 10 e 30 min para um GRUPO de WhatsApp (pelo mesmo canal; a instância dos alertas precisa estar no grupo), só com o primeiro nome do paciente («Um paciente» quando não há nome — nunca telefone nem sobrenome); o número do responsável e da gerente deixa de ser usado para o aviso (a gerente ainda é lida só para a menção da nota quando a conversa não tem responsável), e a nota com @menção no CRM continua. Se o grupo recusar o envio (instância fora do grupo, id trocado), o aviso é tentado 2 vezes e desiste com log «recusado pela 2ª vez» — não volta para o WhatsApp individual (para não vazar nome); id inválido na variável é ignorado e o log avisa. Ligado, também faz o aviso de «lead quente parado» da régua chegar à gerente (que nunca saiu: faltava CHATWOOT_GERENTE_WHATSAPP). Até 12 saídas por ciclo de 1 minuto. AO LIGAR (seco → ligado) o robô age só nas esperas abertas DEPOIS de ligar (marcador por caixa em chatwoot_regua_disparo, regra demora-ligado-desde): a fila antiga que o seco já anotou não vira rajada. Prazos em MINUTOS ÚTEIS (só 8h–20h contam): quem escreve à noite é avisado quando o horário abre. Com a Sofia ligada e SEM o robô do CRM na conta, a fala dela sai pelo mesmo usuário das mensagens automáticas: a fala em texto livre conta como resposta e a mensagem de espera ao paciente NÃO sai. WhatsApp sem resposta (estouro dos 15 s) nunca é repetido; recusa da Evolution — inclusive a Evolution fora do ar, quando o pedido nem chega lá — tenta mais uma vez. Voltar para seco ou desligar apaga o marcador: religar recomeça a contar dali, sem herdar as esperas do intervalo. A clínica de demonstração fica DESLIGADA, nunca em seco.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/crm-demora/ciclo.ts',
  },
  {
    id: 'chatwoot-demora-equipe',
    chave: 'CHATWOOT_DEMORA_EQUIPE_SLUGS',
    nome: 'Aviso de demora SÓ à equipe, numa caixa com lista própria de automações (o 0153)',
    resumo: 'Só nas caixas com lista própria: paciente sem resposta aos 10 e 30 min avisa a atendente e a gerente.',
    oQueFaz:
      'Vale só nas caixas cuja lista (unit_chatwoot_caixa.automacoes) tem «chatwoot-demora-equipe». Paciente escreveu e ninguém respondeu (nem a equipe nem a Sofia): aos 10 min úteis, WhatsApp para quem está com a conversa e nota com @menção no CRM; aos 30 min, WhatsApp para a gerente. Mesma conta, mesmos prazos, mesmos destinatários e mesmo grupo (CRM_DEMORA_GRUPOS) da caixa de sempre.',
    pegadinha:
      'NASCE DESLIGADA. NÃO manda a mensagem de espera ao paciente (a dos 5 min): mensagem nova a paciente numa caixa é decisão do dono e não está aqui. Esta chave só vale para as caixas COM lista; a chave «Quando a equipe demora a responder» segue mandando nas caixas de sempre e não muda. Só no papel (seco): decide tudo e só anota «mandaria…» em chatwoot_regua_disparo (caixa da conversa, regra demora-aviso-10~seco e demora-aviso-30~seco; o texto traz o primeiro nome de quem seria mencionado e o destino, nunca texto nem nome de paciente); nada vai ao CRM nem ao WhatsApp. A espera é contada pelas mensagens, como na chave irmã: a fala da Sofia (robô do CRM) conta como resposta e zera a conta; o paciente só está «esperando» com a Sofia pausada (equipe falou e ela se calou), com a Sofia passando a conversa (etiqueta esperando-humano) ou com a Sofia calada, sem responder, por 10 min úteis. Conversa com a etiqueta sofia-atendendo só é avisada depois de 15 min. NÃO reconhece o que o paciente escreveu: «ok/obrigada» sem anexo depois de uma resposta nossa não abre espera (regra de sempre); qualquer outra mensagem (link, figurinha, «tá») abre, e se ninguém responde o aviso sai. Com grupo (CRM_DEMORA_GRUPOS) o WhatsApp vai ao grupo e números individuais não entram. Sem grupo: o responsável sem WhatsApp cadastrado passa o aviso para a gerente; sem número da gerente, só a nota com menção sai (e o log do servidor registra que faltou o número, uma vez por conversa). Fora de 8h–20h da unidade (CRM_TAREFAS_JANELA muda) não sai; aviso atrasado demais não sai (10 min até 90; 30 min até 180). Uma vez só por espera, gravado antes de agir. AO LIGAR (seco → ligado) age só nas esperas abertas depois de ligar (marcador por caixa). Até 12 saídas por ciclo de 1 minuto, somadas às da caixa de sempre; a caixa com lista é lida depois dela.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-demora/ciclo.ts',
  },
  {
    id: 'chatwoot-passagem-aviso-paciente',
    chave: 'AVISO_PASSAGEM_PACIENTE_SLUGS',
    nome: 'Quando a Sofia passa a conversa com a clínica fechada: dizer ao paciente quando a equipe volta',
    resumo: 'Se a Sofia passa a conversa à equipe com a clínica fechada, o paciente recebe uma frase dizendo quando ela volta.',
    oQueFaz:
      'Em QUALQUER passagem da Sofia à equipe no CRM (ela pede atendente, agenda ou Pix com problema, valor fora da tabela, horário que diverge, paciente em tratamento…), se a clínica está FECHADA agora (noite, fim de semana ou feriado nacional), manda UMA mensagem ao paciente: «Já passei a sua conversa para a nossa equipe. Hoje é domingo e a clínica está fechada. A equipe volta a responder na segunda-feira (14/12), a partir das 6h30. Obrigada pela paciência! 🙏». Com a clínica aberta não manda nada. Uma vez por passagem: conversa que já estava passada não recebe de novo.',
    pegadinha:
      'NASCE DESLIGADA em toda unidade; comece em «Só no papel» (a tela mostra «mandaria» com o texto pronto). O horário vem SÓ do expediente da equipe cadastrado na unidade («business_hours_expediente», com o horário comercial ligado): unidade sem ele NÃO manda nada, porque a agenda tem horário padrão e a janela antiga é a da IA, não a da clínica — nunca se inventa horário. Feriado nacional fecha. A mensagem leva a mesma marca da mensagem de espera da demora: o CRM a rotula «mensagem automática» e ela NÃO conta como resposta da equipe (o alerta de «ninguém respondeu» continua valendo). É mensagem nova a paciente: só vale com a janela de 24 h do WhatsApp aberta (paciente que acabou de escrever). Falhar aqui nunca impede a passagem.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-aviso-passagem.ts',
  },
  {
    id: 'chatwoot-passagem-aviso-grupo',
    chave: 'AVISO_PASSAGEM_GRUPO_SLUGS',
    nome: 'Quando a Sofia passa a conversa à equipe: avisar no grupo de WhatsApp da clínica',
    resumo: 'A cada conversa que a Sofia passa à equipe, o grupo de WhatsApp da clínica recebe nome, pedido e o link da conversa.',
    oQueFaz:
      'Em QUALQUER passagem da Sofia à equipe no CRM, manda UMA mensagem ao grupo de WhatsApp da unidade: «🙋 Sofia passou uma conversa para a equipe — Paciente: nome — Pedido: o motivo da passagem em uma linha — Conversa: link do Atende». Com a clínica fechada (expediente cadastrado) acrescenta «fica para quando abrirem (segunda-feira (14/12), a partir das 6h30)». Uma vez por passagem: conversa que já estava passada não avisa de novo.',
    pegadinha:
      'NASCE DESLIGADA em toda unidade; comece em «Só no papel» (mostra «alertaria» com o texto pronto, ou «SEM grupo configurado»). O DESTINO é o mesmo do alerta «Sofia parou»: o grupo de AVISO_CLINICA_AGENDAMENTO_DESTINOS (pela instância do aviso de agendamento) e, sem ele, o grupo da demora (CRM_DEMORA_GRUPOS, pelo canal dos alertas); unidade sem nenhum dos dois NÃO manda nada (diz no log). Nenhuma variável nova de destino. Sem teto por hora: é uma mensagem por passagem, e conversa passada não repete. O pedido é o motivo gravado na nota privada (até 160 caracteres), sem telefone. Falhar aqui nunca impede a passagem.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-aviso-passagem.ts',
  },
  // ── AVISOS PELO CONTEÚDO DA MENSAGEM DO PACIENTE (quatro chaves, bloco contíguo; código em src/lib/crm-avisos-conteudo/) ──
  // Comum às quatro: NASCEM DESLIGADAS NA REDE (só a Doutor Digital liga, pelo console: a tela Robôs da clínica não as mostra nem muda). Em «só no papel» decidem tudo e só anotam
  // «mandaria…» no banco (chatwoot_regua_disparo, regra com sufixo ~seco): nada na conversa nem no WhatsApp (ler a imagem e a agenda da franquia são leituras e acontecem também no seco).
  // O aviso vai ao MESMO grupo do aviso de demora (CRM_DEMORA_GRUPOS), pelo mesmo canal (EVOLUTION_ALERT_*), só com o primeiro nome do paciente e a fala dele SÓ na nota privada (LGPD: nunca no grupo; até 80 caracteres, número
  // comprido vira «…»); sem grupo configurado o WhatsApp NÃO sai (só a nota). Uma vez por episódio, gravado antes de agir. O WhatsApp só sai de 8h às 20h no fuso da unidade
  // (CRM_TAREFAS_JANELA muda); fora disso a nota sai na hora e o WhatsApp fica GUARDADO e sai no 1º ciclo depois das 8h, com o texto remontado e só se ainda faz sentido (conversa
  // não resolvida, equipe não respondeu, etapa ainda PERDIDO / consulta ainda de pé); nos avisos de «dia», no máximo 1 por conversa a cada 18 h. Ignoram grupo de
  // WhatsApp, contato «interno», etiqueta «historico», caixa de histórico e mensagem com mais de 15 min. Até 20 WhatsApp por unidade por hora. Gatilho: o evento message_created do
  // Chatwoot (o mesmo receptor da Sofia), na hora, sem varredura.
  {
    id: 'chatwoot-aviso-desmarcar',
    chave: 'CHATWOOT_AVISO_DESMARCAR_SLUGS',
    nome: 'Aviso ao grupo: paciente quer desmarcar a consulta',
    resumo: 'Paciente com consulta marcada que escreve «desmarcar» ou «cancelar» gera um aviso no grupo da clínica.',
    oQueFaz:
      'Paciente com consulta de pé na agenda da franquia escreve «desmarcar», «cancelar», «remarcar», «não vou conseguir ir», «não vou poder»…: o grupo recebe «📅❌ Ana quer DESMARCAR — consulta amanhã 14h30» + «Ligue e ofereça outro horário» + o link da conversa (sem a fala dele), e a conversa ganha a nota com a fala.',
    pegadinha:
      'Só avisa quem TEM consulta futura na franquia (a mesma fonte da chatwoot-agenda; sem cadastro com o telefone dele, ou franquia fora do ar, não avisa — se a franquia não responde vale a consulta que o CRM guardou na conversa). Precisa de intenção («quero/preciso/posso desmarcar», «não vou conseguir ir»): «remarcado», «cancelado» e «já reagendei» não avisam; «não quero desmarcar» não conta. Uma vez por consulta. NASCE DESLIGADO NA REDE; o que vale para as quatro chaves de aviso pelo conteúdo está no comentário do código (grupo CRM_DEMORA_GRUPOS, 8h–20h, só o primeiro nome, uma vez por episódio).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-avisos-conteudo/aviso.ts',
  },
  {
    id: 'chatwoot-aviso-comprovante',
    chave: 'CHATWOOT_AVISO_COMPROVANTE_SLUGS',
    nome: 'Aviso ao grupo: paciente mandou o comprovante de pagamento',
    resumo: 'Paciente que manda comprovante de pagamento gera o aviso «mandou comprovante» no grupo da clínica.',
    oQueFaz:
      'Paciente manda foto ou PDF que a leitura de imagem reconhece como comprovante, ou escreve «comprovante», «paguei», «transferi», «fiz o pix»: o grupo recebe «💰 Carlos mandou comprovante (R$ 50)» + «Confira no extrato antes de confirmar» + o link, e a conversa ganha a nota.',
    pegadinha:
      'O valor «(R$ …)» só aparece quando a leitura do recibo em campos veio e o recibo parece genuíno; senão o aviso sai sem valor. O aviso NÃO confirma pagamento: a equipe confere no extrato. Anexo sem legenda é lido pela visão (uma leitura por mensagem com anexo, só em unidade com a chave em seco ou ligada). Texto solto só conta com verbo de pagamento feito («paguei», «fiz o pix»): «qual é o pix?», «ainda não paguei», «comprovante de comparecimento» e «quando eu pagar mando» não avisam; se a leitura da imagem diz «outro», a palavra solta da legenda não vale. No máximo 1 por conversa a cada 18 h (e o mesmo dia civil conta uma vez só). NASCE DESLIGADO NA REDE; o que vale para as quatro chaves de aviso pelo conteúdo está no comentário do código (grupo CRM_DEMORA_GRUPOS, 8h–20h, só o primeiro nome, uma vez por episódio).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-avisos-conteudo/aviso.ts',
  },
  {
    id: 'chatwoot-aviso-exame',
    chave: 'CHATWOOT_AVISO_EXAME_SLUGS',
    nome: 'Aviso ao grupo: paciente mandou exame ou laudo',
    resumo: 'Paciente que manda exame ou laudo gera o aviso «mandou exame» no grupo da clínica.',
    oQueFaz:
      'Paciente manda foto ou PDF de raio-X, ressonância, tomografia, ultrassom ou laudo (reconhecido pela leitura de imagem, ou dito na legenda ou no nome do arquivo): o grupo recebe «🩻 Maria mandou exame (1 foto)» + «Confira na conversa» + o link, e a conversa ganha a nota.',
    pegadinha:
      'Nenhum caminho do CRM anexa o exame no cadastro da franquia hoje, então a 2ª linha é sempre «Confira na conversa» (nunca afirma «já está no cadastro»). O aviso não leva o conteúdo do exame (LGPD). NÃO pausa a Sofia (diferente da chave do Kommo exame-de-imagem-pausa-alerta). No máximo 1 por conversa a cada 18 h (e o mesmo dia civil conta uma vez só). NASCE DESLIGADO NA REDE; o que vale para as quatro chaves de aviso pelo conteúdo está no comentário do código (grupo CRM_DEMORA_GRUPOS, 8h–20h, só o primeiro nome, uma vez por episódio).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-avisos-conteudo/aviso.ts',
  },
  {
    id: 'chatwoot-aviso-perdido-voltou',
    chave: 'CHATWOOT_AVISO_PERDIDO_VOLTOU_SLUGS',
    nome: 'Aviso ao grupo: paciente em PERDIDO voltou a escrever',
    resumo: 'Paciente em PERDIDO que volta a escrever gera um aviso no grupo da clínica.',
    oQueFaz:
      'Conversa cuja etapa é PERDIDO (funil do CRM) recebe mensagem nova do paciente: o grupo recebe «🔁 José voltou a escrever (estava em PERDIDO)» + «Responda: é chance de agendar» + o link (sem a fala dele), e a conversa ganha a nota com a fala.',
    pegadinha:
      'NÃO muda a etapa (a equipe decide). Não avisa se o paciente escreve SAIR ou «pare de mandar». No máximo 1 por conversa a cada 18 h: quem insiste vários dias seguidos em PERDIDO gera um aviso por dia, nunca dois na virada da meia-noite. NASCE DESLIGADO NA REDE; o que vale para as quatro chaves de aviso pelo conteúdo está no comentário do código (grupo CRM_DEMORA_GRUPOS, 8h–20h, só o primeiro nome, uma vez por episódio).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-avisos-conteudo/aviso.ts',
  },
  {
    id: 'aviso-agendamento',
    chave: 'AVISO_AGENDAMENTO_SLUGS',
    nome: 'Aviso no WhatsApp quando a IA marca',
    resumo: 'Toda vez que a Sofia marca uma consulta, o João recebe um aviso no WhatsApp com o dia e a hora.',
    oQueFaz: 'Avisa no WhatsApp do João, no instante, toda vez que a IA marca uma consulta — e pra quando.',
    pegadinha:
      'É por unidade de propósito. Ligar na rede toda vira metralhadora: são dezenas de agendamentos por dia somando as unidades. Vale nos primeiros dias de uma unidade nova.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/aviso-de-agendamento.ts',
  },
  {
    id: 'ligacao-whatsapp',
    chave: 'LIGACAO_WHATSAPP_SLUGS',
    nome: 'Ligação pelo WhatsApp no cartão',
    resumo: 'A equipe liga pelo WhatsApp direto do cartão, só para quem deu permissão; a ligação fica registrada.',
    oQueFaz:
      'Liga o painel "Ligar pelo WhatsApp" do widget no cartão: a SDR pede a permissão do paciente, combina pelo chat ("Posso te ligar agora?") e liga do navegador pelo número oficial. Toda ligação fica registrada no cartão com duração e resultado.',
    pegadinha:
      'A Meta só deixa ligar para quem deu permissão e corta a permissão de quem não atende — por isso há três travas: o botão só fica verde depois que o paciente responde no chat; 2 ligações seguidas sem atender travam aquele paciente; e se no dia menos da metade das ligações for atendida, a fila "Ligar próximo" pausa até amanhã e abre uma tarefa ALERTA. Em "só no papel" o painel aparece e mostra tudo, mas só liga e só pede permissão para o número de teste (LIGACAO_TESTE_TELEFONES — o do João). Precisa do campo "calls" assinado no webhook do app da Meta e encaminhado pra cá.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/ligacao-whatsapp-servico.ts',
  },
  {
    id: 'ligacao-gravar',
    chave: 'LIGACAO_GRAVAR_SLUGS',
    nome: 'Gravar as ligações pelo WhatsApp',
    resumo: 'Mostra o aviso «esta ligação pode ser gravada»; a gravação em si ainda não existe.',
    oQueFaz:
      'Marca que esta unidade quer as ligações pelo WhatsApp gravadas. Hoje só muda o aviso no painel do widget ("esta ligação pode ser gravada: avise o paciente") — a gravação em si ainda não está montada (decisão do João pendente).',
    pegadinha:
      'A Meta NÃO grava ligação (a doc de 08/10/2026 não tem gravação; só correio de voz em teste, para ligação recebida). Gravar seria o navegador da SDR gravar os dois lados e subir o áudio para o nosso servidor — exige avisar o paciente no começo (LGPD), lugar seguro para guardar e prazo para apagar. Deixe desligado até a decisão.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/ligacao-whatsapp.controller.ts',
  },
  {
    id: 'prometeu-sem-marcar',
    chave: 'PROMETEU_SEM_MARCAR_SLUGS',
    nome: 'Alerta: a IA disse que marcou e não marcou',
    resumo: 'Se a Sofia diz que marcou a consulta e ela não existe, abre uma tarefa de alerta no cartão para ligar.',
    oQueFaz:
      'Quando a IA diz ao paciente que a consulta está marcada, reservada ou confirmada ("fica reservado sexta às 9h", "te espero amanhã às 8h") e a consulta não existe — nem no rastro da IA, nem no cartão (◷ Data da Consulta), nem na franquia pelo telefone —, abre uma tarefa ALERTA no cartão pra SDR ligar e marcar.',
    pegadinha:
      'Nasce em "só no papel" na rede toda: a lista "o que faria" mostra "alertaria" (a IA prometeu e não há consulta) e "confere" (prometeu e a consulta existe), sem criar tarefa. Só confere depois que a conversa fica 10 min parada — se o paciente responde e a IA marca, não avisa. Um alerta por cartão a cada 24 h. Pergunta, oferta e condição ("quer que eu reserve?", "se quiser, deixo reservado", "o Pix garante seu horário reservado") não contam. Medido em 30 dias (set–out/2026): 642 afirmações, 273 sem agendamento da IA, 204 alertas em 194 cartões; conferindo cartão e franquia, cerca de metade some (era a recepção que tinha marcado, ou paciente em tratamento). Chave de emergência da rede: PROMETEU_SEM_MARCAR_DESLIGADO=1 nem sobe o vigia.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/prometeu-sem-marcar-worker.ts',
  },
  {
    id: 'agendamento-perdido-filtro',
    chave: 'AGENDAMENTO_PERDIDO_FILTRO_SLUGS',
    nome: 'Alerta de agendamento perdido sem alarme falso',
    resumo: 'O aviso «ofereceu horário e não marcou» não sai se o paciente adiou ou sumiu; de madrugada, espera a manhã.',
    oQueFaz:
      'O aviso "a IA ofereceu horário e a consulta não foi marcada" (nota no cartão + Telegram do João) deixa de sair em três casos que não são venda perdida: o paciente adiou e a IA gravou ⊘ Motivo da espera com ◷ Retomar em (a retomada automática cuida); o paciente nunca respondeu depois da oferta (a régua de follow-up cuida); e de madrugada, entre 21h e 8h na hora da unidade (o vigia espera a manhã e só avisa se ainda valer).',
    pegadinha:
      'Medido nos 20 alertas de 19–20/10/2026: 10 eram de quem adiou ("deixa para o próximo", "só volto em dezembro", "vou pelo plano"), 4 de quem nunca respondeu e 6 chegaram de madrugada — ligada, sobrariam 6, todos de quem respondeu e ficou sem consulta (inclusive o "vou ver com meu marido"). Em "só no papel" o aviso sai igual a hoje e a lista mostra "pularia" com o motivo. Se o paciente voltar a escrever dentro de 24 h da oferta e não marcar, o aviso sai.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/agendamento-perdido-worker.ts',
  },
  {
    id: 'aviso-clinica-agendamento',
    chave: 'AVISO_CLINICA_AGENDAMENTO_SLUGS',
    nome: 'Aviso à recepção no WhatsApp quando a Sofia mexe com agendamento',
    resumo: 'O grupo da recepção, se cadastrado, recebe aviso quando a Sofia marca ou remarca; se a oferta não fecha, pode receber.',
    oQueFaz:
      'Manda no grupo de WhatsApp da recepção da unidade dois avisos curtos: «✅ A Sofia marcou *Maria* para sábado, 28/11 às 12:30 (avaliação). Cartão: <link>» no instante em que a consulta é gravada na franquia (remarcar diz «remarcou»), e «⚠️ A Sofia ofereceu horário a *Maria* e não fechou. Última fala do paciente: "…". Vale retomar. Cartão: <link>» quando o vigia de agendamento perdido decide que a oferta não fechou.',
    pegadinha:
      'NASCE DESLIGADA. Em «só no papel» anota «mandaria…» na tela e não manda nada. Precisa do destino da unidade em AVISO_CLINICA_AGENDAMENTO_DESTINOS (JSON {"slug": "<grupo>@g.us"}) e da instância que envia em AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL (…/message/sendText/<instância>; a chave é a do EVOLUTION_ALERT_* se não houver uma própria); sem destino, sem URL ou sem chave não manda e diz no log. O «não fechou» usa a MESMA decisão da chave «agendamento-perdido-filtro» (quem adiou, quem nunca respondeu e a madrugada de 21h às 8h não geram aviso) — sempre, mesmo na unidade em que aquela chave está desligada — e confere o cartão (consulta marcada pela recepção não avisa). Um aviso por lead e evento: o «marcou» não repete (remarcar para outro horário é evento novo) e o «não fechou» sai no máximo 1 vez por lead a cada 24 h; a marca fica no banco e vale entre reinícios. Envio recusado pela Evolution deixa o aviso pendente e o vigia tenta de novo (o «não fechou» na própria varredura, o «marcou» por até 12 h); sem resposta (pode ter saído) nunca repete. O «marcou» de madrugada (21h às 7h na hora da unidade) fica guardado e sai depois das 7h, na varredura do vigia (a cada 15 min). Sem CPF, telefone nem dado clínico: só primeiro nome (sem «Dr.»/«Sra.»; vem do nome da franquia, senão do nome do contato da conversa, senão do título do cartão do Kommo — «Lead #N», «Ocupado» e afins nunca viram nome —, senão «paciente (sem nome)»), dia, hora, tipo e link (conversa do CRM Chatwoot não tem cartão no Kommo: sem link); o trecho da fala do paciente perde link, e-mail, marcas de formatação e número de 4 dígitos ou mais (CPF, conta, telefone, mesmo escritos com vírgula, ponto, traço, espaço, * ou _), e vai cortado em 80 caracteres (o que o paciente escreve em palavras ainda vai; AVISO_CLINICA_AGENDAMENTO_SEM_TRECHO=1 tira a fala do aviso). Não substitui o «Aviso no WhatsApp quando a IA marca» (esse é do João, com outro texto).',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/aviso-clinica-agendamento.ts',
  },
  {
    id: 'aviso-clinica-com-contexto',
    chave: 'AVISO_CLINICA_COM_CONTEXTO_SLUGS',
    nome: 'Aviso «ofereceu e não fechou» com o contexto da conversa',
    resumo: 'Pode deixar de avisar quem já virou paciente em outra unidade; nos outros avisos, pode trazer a oferta e a última fala.',
    oQueFaz:
      'O aviso de agendamento perdido (nota no cartão, Telegram do João e grupo da recepção) deixa de sair quando o telefone virou paciente em OUTRA unidade da rede depois da oferta. Quando sai, diz o que a Sofia ofereceu («sábado 28/11 às 09:00, 16:30»), a última fala do paciente e «leia a conversa antes de retomar», no lugar de «vale retomar».',
    pegadinha:
      'Pedido da Dra. Luana (Salto, 25/11/2026): «vocês estão pedindo para retomar, mas vocês estão vendo o contexto?». Nasce DESLIGADA: desligada, o aviso fica igual ao de hoje. Em «só no papel» o aviso sai como sempre e a tela anota «pularia — motivo» (telefone virou paciente em outra unidade) ou o texto novo («mandaria»). Tudo sem chamada de modelo. A chave NÃO cala por fala do paciente: «desisti», «não tenho interesse», «já marquei em outra clínica» e afins NÃO são reconhecidos (reconhecer fala por regex calava paciente que queria marcar); nesses casos o aviso sai com a última fala no texto e a recepção decide. Também não cala por «já é paciente pelo cartão». O «marcou em outra unidade» só é visto quando a outra unidade está no índice de telefones da franquia (18 unidades hoje) e cadastrou o telefone como PACIENTE depois da oferta; a busca do telefone olha só a conversa da PRÓPRIA unidade e a oferta é procurada nas últimas 72 h (fixo); cadastro só como lead em outra unidade não cala, só acrescenta a frase «O paciente também falou com outra unidade da rede depois da oferta.». Com a chave ligada a última fala do paciente (até 80 caracteres, sem link, e-mail nem número de 4 dígitos ou mais) passa a aparecer também na nota do cartão, no Telegram e na tela «só no papel», não só no grupo; a chave de privacidade AVISO_CLINICA_AGENDAMENTO_SEM_TRECHO=1 tira a fala de todos. Conversa silenciada é relida a cada varredura (15 min), com até 4 leituras de lote do Kommo (50 cartões por chamada) por hora e por unidade. Vale para o vigia inteiro nas unidades em que estiver ligada (nota, Telegram e grupo da recepção); o grupo da recepção continua dependendo da chave «Aviso à recepção no WhatsApp».',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/aviso-clinica-contexto.ts',
  },
  {
    id: 'rotina-exlead',
    chave: 'ROTINA_EXLEAD_SLUGS',
    nome: 'Rotina diária: ex-lead que nunca agendou',
    resumo: 'Quem nunca agendou e está em PERDIDO ou EM ESPERA recebe a Reativação aos 30 dias; aos 60 e 90, só se liberados.',
    oQueFaz:
      'Quem nunca teve consulta (nem no cartão nem na franquia) e hoje está em PERDIDO ou EM ESPERA recebe a ▶ Reativação 30 dias depois da última mensagem do paciente (ou da entrada em PERDIDO, o que for mais recente), a ▶ Reativação 2 aos 60 e a ▶ Reativação 3 aos 90.',
    pegadinha:
      'DIVIDE a ▶ Reativação com as Etiquetas ▶ automáticas pela MARCA, sem buraco: o etiquetas-auto continua pondo a Reativação de 30 d depois da perda, mas PULA a pessoa a quem esta rotina já deu algum degrau; e a Reativação que ele já pôs conta como o 1º degrau daqui (nada em dobro). O que a rotina não alcança (lista cortada, «Pausar IA», ◷ Retomar em, quem nunca escreveu) segue saindo do etiquetas-auto como sempre. É a mesma ▶ e o mesmo robô, então valem as MESMAS travas dele: sem a `_v2` do modelo, responsável vazio ou que não é gente segura o 1º toque; cartão que nasceu em PERDIDO (carga) e quem voltou em outro cartão não recebem. Nunca manda para motivo de perda encerrado — o do campo ⊘ OU o escolhido no diálogo NATIVO do Kommo (Outra cidade, Clicou por engano, Outra patologia, Plano de Saúde, Sem interesse, Bandeira vermelha, Assinou contrato…) —, NO_FOLLOW_UP, NAO_PERTURBAR, opt-out, CURRÍCULO, Fora do escopo. O 1º toque só vale enquanto o silêncio está entre 30 e 60 dias: o estoque mais velho não entra de uma vez (o teto do dia também o espalha). Em PERDIDO o relógio conta da última mensagem ou da perda; em EM ESPERA, da última mensagem ou da ENTRADA na etapa (a SDR que move para esperar uma ligação não dispara a Reativação horas depois). Depois do 1º degrau o relógio segue na última mensagem do paciente: só ela zera a régua, mudar de etapa não. Paciente que a franquia não conhece (vínculo, nome, telefone) conta como «nunca agendou». Degraus e teto são da PESSOA: dois cartões do mesmo contato não recebem dois modelos no mesmo dia. Prazos: rotina_exlead_d1..d3; degraus prontos: rotina_exlead_toques_prontos (padrão 1). Teto do dia somado com as outras réguas.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/rotina-exlead-worker.ts',
  },
  {
    id: 'etiquetas-auto',
    chave: 'ETIQUETAS_AUTO_SLUGS',
    nome: 'Etiquetas ▶ automáticas',
    resumo: 'As etiquetas Boas-vindas, Confirmar retorno e Reativação são postas sozinhas; a mensagem depende do robô do Kommo.',
    oQueFaz:
      'Põe sozinho as etiquetas que a SDR punha à mão: ▶ Boas-vindas quando o cartão entra em GANHO, ▶ Confirmar retorno 24 h antes do retorno (RETORNO PÓS-TRATAMENTO) e ▶ Reativação depois de 30 dias em PERDIDO sem conversa. A etiqueta aciona o bot do Kommo, que manda a mensagem.',
    pegadinha:
      'Só funciona se a etiqueta tiver gatilho no Kommo daquela unidade. Não põe se o modelo for sair com buraco (programa, próxima sessão ou responsável vazios — cada regra deixa de olhar esses campos quando a unidade tem a `_v2` do modelo dela aprovada: `…sdr_reativacao_lead_frio_v2` ("a equipe Doutor Digital"), `…sdr_boas_vindas_programa_v2` (sem programa nem data) e `…sdr_confirmacao_retorno_v2` (mostra a ◷ Data da Consulta); quem cria a v2 troca o modelo do bot no mesmo passo) nem pra quem pediu pra não receber — em "só no papel" isso aparece como "pularia" com o motivo. A Reativação só pega quem cruza os 30 dias agora: o estoque antigo de PERDIDO nunca entra de uma vez. A Rotina «ex-lead» dá os degraus 2 e 3 da ▶ Reativação a quem nunca agendou; este robô pula a pessoa a quem ela já deu um degrau. A ▶ Retomada não está aqui: depende do robô da 3C (a Rotina diária «esquecidos por etapa» é outra coisa). No Kommo dividido (Petrópolis + Caxias), só o cartão com a ⌂ Unidade de atendimento da unidade recebe etiqueta — o de outra unidade e o sem unidade ficam de fora (o robô da etiqueta mandaria o endereço e o Pix errados). Caxias ainda não recebe etiqueta nenhuma: espera os gatilhos com a condição de unidade e os robôs caxias_. Pra testar num cartão só: ligue e ponha os ids em pipelineIntents.etiquetas_teste_leads — o resto segue no papel.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/etiquetas-auto-worker.ts',
  },
  {
    id: 'chat-botoes',
    chave: 'CHAT_BOTOES_SLUGS',
    nome: 'Resposta com botões',
    resumo: 'A Sofia responde com botões para tocar, em vez de só texto.',
    oQueFaz: 'Deixa a IA responder com botões clicáveis no chat do Kommo, em vez de só texto.',
    pegadinha:
      'Nasce LIGADA pra todas as unidades. Só vale no caminho padrão — no modo widget a resposta precisa fechar o bot pelo return_url. Qualquer falha cai em texto, que já traz as opções escritas.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'todas',
    arquivo: 'src/lib/resposta-com-botoes.ts',
  },

  {
    id: 'rotina-robos',
    chave: 'ROTINA_ROBOS_SLUGS',
    nome: 'Rotina diária: esquecidos por etapa',
    resumo: 'Todo dia a etiqueta Retomada vai para quem parou de responder em EM QUALIFICAÇÃO, NÃO COMPARECEU ou EM NEGOCIAÇÃO.',
    oQueFaz:
      'Todo dia, em horário comercial, põe a etiqueta ▶ Retomada (e a 2 e a 3) em quem o paciente parou de responder e ninguém tocou: EM QUALIFICAÇÃO com 2, 4 e 7 dias sem resposta, NÃO COMPARECEU com 1, 3 e 6 (contados da falta ou da última mensagem, o que for mais recente), EM NEGOCIAÇÃO com 2, 5 e 9. A etiqueta aciona o robô do Kommo, que manda o modelo do WhatsApp.',
    pegadinha:
      'Um degrau por vez, na ordem, sem repetir e sem pular; qualquer mensagem do paciente zera a régua; depois do último degrau sem resposta não manda mais nada (quem move é o parados). O dia 1 da QUALIFICAÇÃO é da Sofia (follow-up-24h, dentro da janela). Nunca manda para NO_FOLLOW_UP, NAO_PERTURBAR, opt-out, CURRÍCULO, consulta futura (cartão ou franquia), ◷ Retomar em de hoje em diante, «Pausar IA», equipe que falou nas últimas 48 h ou qualquer fala nas últimas 24 h. Os degraus e o teto são da PESSOA, não do cartão: dois cartões do mesmo contato não recebem dois modelos no mesmo dia. TETO por unidade por dia (30; rotina_teto_dia) somado com as outras réguas da rotina e com a marca de cada toque. Prazos por unidade: rotina_qualificacao_d1..d3, rotina_naocompareceu_d1..d3, rotina_negociacao_d1..d3. Só funciona se a conta tiver a etiqueta e o gatilho dela no Kommo (o gatilho só se lê com sessão): rotina_toques_prontos diz quantos degraus (1 a 3) estão prontos; o padrão é 1 (▶ Retomada), e quem já recebeu o último degrau pronto sai da fila sem gastar chamada. Etiqueta que a conta não tem = não faz nada. SOBREPOSIÇÃO: em EM NEGOCIAÇÃO os robôs decisao_retomada_4d / encerramento_7d do Kommo (relativos à ◷ Data da Consulta) podem mandar a deles também; com o parados ligado, a régua esgotada da Sofia leva a QUALIFICAÇÃO para PERDIDO antes do 2º dia. Em «só no papel» a tela mostra por etapa e por degrau quantos receberiam (teto simulado por dia).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/rotina-etapas-worker.ts',
  },

  // ── escrevem campo ──────────────────────────────────────────────────────────────────────────
  {
    id: 'franquia-sync',
    chave: 'FRANQUIA_SYNC_SLUGS',
    nome: 'Sincronizador da franquia',
    resumo: 'A cada 15 min o cartão recebe da franquia consulta, situação, sessões e faltas, de 3 dias atrás a 45 dias à frente.',
    oQueFaz:
      'A cada 15 minutos copia da franquia pro cartão o que aconteceu: data da consulta, situação, fisioterapeuta, sessões, faltas, tratamento, dados da pessoa.',
    pegadinha:
      'Só enxerga a janela de D-3 a D+45, de propósito — ele roda 96 vezes por dia e alargar seria reler um passado que não muda. Por isso o histórico antigo nunca entra sozinho. Em "Só no papel" lê a franquia e registra o que gravaria, sem tocar no Kommo (útil para conferir uma unidade nova, como Caxias no Kommo de Petrópolis). Numa conta dividida entre duas unidades, cada uma só mexe nos cartões com a sua ⌂ Unidade de atendimento; cartão com o campo vazio não é de ninguém.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-sync-worker.ts',
  },
  {
    id: 'franquia-calendario',
    chave: 'FRANQUIA_CALENDARIO_SLUGS',
    nome: 'Agenda da franquia no Calendário do Kommo',
    resumo: 'Cada consulta da franquia vira tarefa no Calendário do Kommo, se houver o tipo «Consulta», e segue remarcação e falta.',
    oQueFaz:
      'Cada agendamento da franquia vira UMA tarefa no horário da consulta, no Calendário do Kommo (/todo/calendar), e acompanha a franquia: remarcou, a tarefa muda de hora; atendeu, faltou ou desmarcou, a tarefa é concluída com o resultado.',
    pegadinha:
      'Só mexe em TAREFAS (nunca em campo nem em etapa do cartão) e nunca apaga: fechar é concluir com resultado. Em "Só no papel" lê a franquia e o Kommo e registra o que criaria, sem escrever. A unidade só roda se a conta do Kommo tiver o tipo de tarefa "Consulta" (ou um tipo escolhido em unit_calendario) — sem ele fica parada e o log avisa. TROCAR O TIPO depois de criar tarefas duplica a agenda inteira. Numa conta dividida (Petrópolis × Caxias) cada unidade usa o próprio marcador e só põe a tarefa no cartão que é dela. Roda a cada 15 minutos (FRANQUIA_CALENDARIO_INTERVALO_MIN muda), então a tarefa aparece no Kommo em até esse tempo depois de marcar na franquia.',
    risco: 'cria-tarefa',
    temSeco: true,
    chaveAplicar: 'FRANQUIA_CALENDARIO_APLICAR',
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-calendario-worker.ts',
  },
  {
    id: 'preenche-campos',
    chave: 'PREENCHE_CAMPOS_SLUGS',
    nome: 'Preenche o que a IA deixou vazio',
    resumo: 'Campos do cartão que ficaram em branco são preenchidos lendo o que o paciente já disse na conversa.',
    oQueFaz:
      'Depois da conversa, sem gastar token de IA, preenche os campos que ficaram em branco lendo o que já foi dito.',
    pegadinha:
      'Existe porque mandar mais instrução no prompt não resolveu: a Serra manda "OBRIGATÓRIO deduza pelo nome" e entrega 21% de Sexo preenchido. Onde o número parece bom, é a recepção preenchendo na mão porque o Kommo trava a etapa.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/preenche-campos-worker.ts',
  },
  {
    id: 'organizacao-ia',
    chave: 'ORGANIZACAO_IA_SLUGS',
    nome: 'IA organiza o cartão lendo a conversa (Salto e Tatuí)',
    resumo: 'A IA lê a conversa de cada paciente e arruma o cartão: qualificação, queixa, região da dor, cidade e etapa.',
    oQueFaz:
      'Quando a conversa fica parada uns 30 minutos (e numa varredura no fim do expediente) a IA lê a conversa inteira no Kommo e extrai FATOS com a frase do paciente: onde mora, se tem a dor que a clínica trata, se quer marcar a avaliação, se disse «vou pensar», se diz que já marcou. O código decide: Quente só com os TRÊS (cidade da lista da unidade + dor tratada + intenção de marcar); senão Morno ou Frio. Grava ⌂ Cidade, ✎ Queixa e ⚕ Região da dor (só campo vazio) e a ★ Qualificação (vazia, ou subindo), e faz no máximo UMA mudança de etapa: EM ESPERA + «Retomar em» (vai pensar / sem dinheiro agora / deu data), CONFERIR NA FRANQUIA (diz que marcou e a franquia não tem consulta), EM NEGOCIAÇÃO (avaliou e está decidindo), ou PERDIDO («Não interagiu» 24 h depois da última mensagem do paciente; quem nunca escreveu não é tocado; «Não deu continuidade» após N dias de silêncio; «Sem condições financeira» e «Plano de Saúde» quando o paciente encerrou). Os avisos à Meta saem pelo fluxo que já existe (o n8n lê o cartão quando o campo ou a etapa muda).',
    pegadinha:
      'Nasce DESLIGADA e só existe em Salto e Tatuí. Primeiro em «Só no papel» por 1 dia: lê, roda a IA (centavos) e registra o que faria (antes → depois, com a frase do paciente) em `organizacao_ia_registros` e na tela, sem tocar no Kommo; só com o ok do João liga. NUNCA apaga cartão, NUNCA manda mensagem, NUNCA religa robô, NUNCA toca em AGENDADO, NÃO COMPARECEU, GANHO e TRATAMENTO. Todo PERDIDO leva NO_FOLLOW_UP antes do status (a régua de PERDIDO fica calada) e passa pela trava da perda automática do `parados`: só o FRIO parado vai a PERDIDO; Quente e Morno nunca são perdidos nem esfriados por ela (Quente só desce com «rebaixa Quente»). Dois escritores na ★ Qualificação (`preenche-campos` e a Sofia): aqui só preenche vazio, só SOBE para Quente com os três critérios provados, respeita quem mudou depois de mim e grava no máximo 2 vezes por campo e cartão em 24 h (subir para Quente não conta). NENHUM valor de regra é fixo no código: cidades da região, dores extras, prazos, regra de dinheiro e plano, nomes dos motivos, nota no cartão, hora da varredura final e «rebaixa Quente» são POR UNIDADE em `units.pipeline_intents.organizacao_ia` (arquivo `ops/organizacao-ia/parametros.json`). A automação só roda, nem em seco, depois que os parâmetros da Dra. Luana são carregados com `parametros_confirmados: true` e todas as chaves válidas. Tetos por rodada (leituras, chamadas à IA, cartões escritos) e por dia. «Retomar em» põe o cartão para uma data: os robôs de retomada do Kommo de Salto e Tatuí precisam seguir DESLIGADOS (conferir antes de ligar). Para a Meta parar de receber Morno como lead quente é preciso aplicar o patch do n8n (`n8n/organizacao-ia/`), que é um passo à parte.',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/organizacao-ia-worker.ts',
    soNasUnidades: ['doutor-hernia-salto', 'doutor-hernia-tatui'],
  },
  {
    id: 'organizacao-ia-relatorio',
    chave: 'ORGANIZACAO_IA_RELATORIO_SLUGS',
    nome: 'Relatório dos ajustes da IA no grupo da secretária (Salto e Tatuí)',
    resumo: 'O grupo da secretária recebe o link do cartão e o que a IA mudou em algo que a equipe já tinha preenchido.',
    oQueFaz:
      'Depois que a «IA organiza o cartão» altera uma ★ Qualificação que não foi ela quem pôs, ou a etapa de um cartão que já tinha saído da entrada, manda ao grupo de `grupo_relatorio` (parâmetros da unidade) uma relato por rodada (mensagens de até 1500 letras) com o link de cada cartão e o antes → depois.',
    pegadinha:
      'Nasce DESLIGADO. O texto é guardado no diário (`organizacao_ia_registros`) mesmo desligado; só é enviado com esta chave ligada, com `grupo_relatorio` preenchido e com ORGANIZACAO_IA_RELATORIO_EVOLUTION_URL no ambiente (o número que envia precisa estar no grupo). Falha de envio não é repetida: fica só no diário e no log.',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/organizacao-ia-relatorio.ts',
    soNasUnidades: ['doutor-hernia-salto', 'doutor-hernia-tatui'],
  },
  {
    id: 'franquia-sessoes',
    chave: 'FRANQUIA_SESSOES_SLUGS',
    nome: 'Sessões e tratamento no cartão',
    resumo: 'O cartão mostra as sessões feitas, as faltas, a próxima sessão e os dados do tratamento, vindos da franquia.',
    oQueFaz:
      'Atualiza no cartão, a cada varredura, as sessões realizadas, faltas, marcadas e previstas, a próxima e a última sessão, e o local, grau, status e id do tratamento da franquia.',
    pegadinha:
      'Sobrescreve o que está no cartão: a franquia vence. Só funciona onde o campo existe com o tipo certo (número, data, texto); campo de outro tipo é pulado. Ligue em seco primeiro e confira no log o que gravaria.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-sync-worker.ts',
  },
  {
    id: 'franquia-tela',
    chave: 'FRANQUIA_TELA_SLUGS',
    nome: 'Dados do atendimento da franquia no cartão',
    resumo: 'A forma de pagamento, a data de retorno e o motivo de não tratar são copiados da franquia para o cartão.',
    oQueFaz:
      'Lê a tela de edição do atendimento na franquia e copia pro cartão a forma de pagamento, a data do retorno (Retomar em) e o motivo para não realizar o tratamento. A SDR digita uma vez, só na franquia.',
    pegadinha:
      'A API da franquia não devolve esses campos, então o robô entra na TELA com o login FRANQUIA_TELA_USER/FRANQUIA_TELA_PASS (se a tela mudar ou a senha vencer, ele para e avisa no log). Só lê; nunca grava na franquia. A franquia vence quando tem valor, e vazia nunca apaga o cartão. Precisa dos campos novos no Kommo (forma de pagamento com as 20 opções da franquia e o texto do motivo). Ligue em seco primeiro.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/franquia-sync-worker.ts',
  },
  {
    id: 'campos-sdr',
    chave: 'CAMPOS_SDR_SLUGS',
    nome: 'Campos que a SDR preenchia (teste)',
    resumo: 'Campos vazios do cartão ganham sozinhos o tipo (Resgate ou Cadastro), quem marcou e a data do pedido de cancelamento.',
    oQueFaz:
      'Calcula Tipo de lead (Resgate = já estava na base; Cadastro = novo), Responsável agendamento (quem marcou na franquia, ou a Sofia) e Data de solicitação de cancelamento (desistência na franquia). Grava só em campo vazio.',
    pegadinha:
      'Em seco não grava nada: registra no log o que gravaria e, onde a SDR já preencheu, se o calculado CONFERE ou DIVERGE — é o teste antes de aprovar. O responsável só é conhecido enquanto a avaliação está AGENDADO (depois a recepção dá baixa e a franquia troca o nome). "Transferido de outra unidade" continua manual.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/campos-sdr.ts',
  },
  {
    id: 'consulta-pelo-telefone',
    chave: 'CONSULTA_PELO_TELEFONE_SLUGS',
    nome: 'Sofia acha a consulta pelo telefone',
    resumo: 'Em cartão novo, com o telefone já na franquia, a Sofia evita negar a consulta e pergunta em nome de quem ela está.',
    oQueFaz:
      'Quando o cartão é NOVO e VAZIO (nada diz que a pessoa já agendou nem que é paciente) mas o telefone do WhatsApp já tem cadastro de PACIENTE na franquia (índice de telefones), a Sofia passa a saber que EXISTE cadastro com esse número ANTES de responder. Resolve «não encontrei nenhuma consulta marcada em seu nome» quando a consulta está no nome de outra pessoa ou o cartão ainda não foi vinculado: ela deixa de negar, pergunta «em nome de quem está a consulta?» e cria uma TAREFA para a equipe confirmar o horário certinho. Em «Só no papel», faz a leitura e anota no log o que acharia, sem mudar o prompt.',
    pegadinha:
      'O telefone sozinho NÃO prova de quem é o cadastro: o índice guarda UM cadastro por telefone (mãe e filha no mesmo WhatsApp aparecem como um só) e casa só pelos 8 últimos dígitos, sem DDD. Por isso o bloco (etiqueta própria `<cadastro_pelo_telefone>`, que nenhuma trava de saída lê como prova de consulta ou tratamento) diz só que EXISTE cadastro, e NUNCA traz dia, hora, fisioterapeuta, nome nem valor, nem diz se é consulta, tratamento ou atendimento (seria dado de saúde de outra pessoa). A Sofia pergunta de quem é e chama criar_tarefa (é a tarefa que aciona a equipe; resumir_lead_para_sdr só posta nota no Kommo e ninguém vê na hora); os botões «Confirmar presença» e «Preciso remarcar» seguem a mesma regra enquanto o bloco existir. Se quem escreve quer uma consulta NOVA, o fluxo normal segue, e o bloco não pausa a IA. Só entra com cartão novo e vazio: cartão agendado ou de paciente já tem o bloco da etapa. Só LÊ (não grava nem carimba nada no cartão). Telefone fora do índice ou ficha que não veio = a Sofia fica como hoje. Franquia lenta ou fora: a busca tem teto de 3 s (a Sofia espera por ela antes de responder); estourou o teto cheio ou falhou, a Sofia responde SEM o bloco naquela mensagem e a falha fica 3 min em cache para as mensagens seguintes do mesmo cartão não esperarem de novo (teto curto de um turno não grava falha). Uma leitura a mais da franquia por conversa (cache de acerto de 10 min) e só quando o telefone É de paciente no índice local. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`).',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/services/paciente-na-franquia.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'tipo-lead-chegada',
    chave: 'TIPO_LEAD_CHEGADA_SLUGS',
    nome: '⬢ Tipo de lead na chegada do lead',
    resumo: 'Quando o contato chega, o cartão sem tipo ganha Resgate se a pessoa já existia ou Cadastro se é nova.',
    oQueFaz:
      'Preenche o ⬢ Tipo de lead quando o lead chega: Resgate se a pessoa já existia (na franquia ou primeiro contato há mais de 90 dias), Cadastro se é nova. Grava só em campo vazio e não troca depois.',
    pegadinha:
      'Roda sozinho a cada 3 minutos nos cartões abertos criados nas últimas 6 h (com 3 min de vida; qualquer funil), com ou sem Sofia na unidade; não mexe no estoque antigo. Escritores do ⬢ Tipo de lead: este robô (na chegada), o campos-sdr (no agendamento, só em campo vazio — com o campo já preenchido só registra confere/diverge) e a captura da Sofia, que grava SEM ler. LIGADO, a Sofia deixa de gravar esse campo (nem recebe a ferramenta) e o robô é o único escritor; em "Só no papel" a Sofia segue como hoje, então o seco ainda não mostra o resultado final. Qualquer valor no campo, inclusive "Transferido de outra unidade", é respeitado. Na dúvida NÃO grava e tenta de novo (a cada 10 a 60 min, enquanto o cartão estiver na janela): franquia fora do ar, contato sem telefone, índice ausente/velho, unidade sem franquia conectada — nunca vira "Cadastro" por erro. A franquia ignora filtro de telefone, então o telefone é procurado num ÍNDICE do nosso lado (pacientes + leads da franquia, últimos 8 dígitos), montado até 1×/dia por unidade (carga lenta, com pausa e teto de chamadas; só para unidade em seco ou ligada) e guardado no banco. Cadastro só sai com o índice da unidade inteiro e com menos de 36 h; índice ainda não montado, velho, cortado pelo teto (base muito grande) ou com erro = não grava e o log avisa. Telefone que está na franquia como paciente OU lead de data anterior ao cartão = Resgate (mãe e filha no mesmo número também). A busca por nome fica de reforço. O índice só enxerga o campo WhatsApp do cadastro e leads dos últimos 3 anos. Cartões criados em lote (15 no mesmo minuto ou 60 em 10 min: importação, carga da franquia) ficam de fora — o campos-sdr os alcança no agendamento. Cartão em que a Sofia/recepção já criou o paciente ou marcou a consulta fica para o campos-sdr (a busca acharia o paciente recém-criado). Conta sem o campo ⬢ Tipo de lead (nome exato) ou sem a opção "Resgate"/"Cadastro": não grava e avisa no log. Conta dividida (Petrópolis × Caxias): só age no cartão que já tem a ⌂ Unidade de atendimento. Em "Só no papel" lê o Kommo e a franquia (só leitura) e registra o que gravaria.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/tipo-lead-chegada.ts',
  },
  {
    id: 'campos-sdr-tipos',
    chave: 'CAMPOS_SDR_TIPOS_SLUGS',
    nome: 'Tipo de agendamento e de fechamento = Tipo de lead',
    resumo: 'O tipo de agendamento e o de fechamento, se vazios, são copiados do tipo do cartão, sem a recepção preencher.',
    oQueFaz:
      'Copia o ⬢ Tipo de lead do cartão para o ⬢ Tipo de agendamento (quando há consulta) e o ⬢ Tipo de fechamento de tratamento (quando há tratamento fechado). Grava só em campo vazio. Feito para a SDR não preencher mais esses dois.',
    pegadinha:
      'O Tipo de lead que a SDR pôs vence o calculado. "Transferido de outra unidade" não existe nessas listas e não é copiado. O dashboard ainda lê o Tipo de agendamento (quebra dos Agendados e nota de qualidade) — por isso copiar em vez de só esconder.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/campos-sdr.ts',
  },
  {
    id: 'roteiro-conversao',
    chave: 'ROTEIRO_CONVERSAO_SLUGS',
    nome: 'Sofia segue o roteiro de conversa (valor e horários juntos, poucas perguntas)',
    resumo: 'A Sofia segue um roteiro: o valor da consulta sempre vem junto de dois horários, com poucas perguntas antes.',
    oQueFaz:
      'Entra no prompt um roteiro de sete passos: abertura curta, no máximo duas perguntas de queixa, o valor da consulta SEMPRE junto das duas opções de horário (nunca preço sem horário), objeções (caro, convênio, longe, vou pensar) que voltam aos dois horários, fechamento em uma mensagem e retomada com horário novo. Perguntou o preço, o valor vai na primeira frase. Baseado na comparação com as conversas de Timbó (relatório de 04/12/2026).',
    pegadinha:
      'Só muda a ORDEM e o TAMANHO da conversa: o texto não tem número, R$, hora nem endereço (marcadores {valor da unidade}, {horário 1}…), e valor, sinal, convênio, endereço, profissional e regras clínicas seguem vindo das Fontes e do prompt da unidade. Vence a linha «não solte o valor antes da queixa» de prompts de unidade (Taubaté tem) e o «investigar mais» do <conversao>; perde para <conversa_direta>. Vale em clínica (categoria saúde), inclusive no prompt único. Só vale para quem ainda não tem consulta nem é paciente (etapas acolher, qualificar e oferecer); em agendado, pagar, paciente e pós-consulta mandam a etapa e as regras dela. Não grava etapa nem campo. Com ele ligado, o `<primeiro_turno>` de sempre (pede o nome, 2-3 emojis) sai e a Sofia deixa de PERGUNTAR a origem do lead (collectSourceEnabled) na abertura: se a unidade depende dessa pergunta, a origem fica vazia. Marcador `{…}` que o modelo escreva nunca chega ao paciente (trava de saída). NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`). Ligue numa unidade, meça agendamentos por conversa por uma semana e só então a próxima.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/roteiro-de-conversa.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'pergunta-cidade',
    chave: 'PERGUNTA_CIDADE_SLUGS',
    nome: 'Sofia pergunta a cidade cedo e avisa se é longe',
    resumo: 'A Sofia pergunta a cidade logo no começo e, se o paciente mora longe, oferece seguir ou procurar outra unidade.',
    oQueFaz:
      'A Sofia pergunta a cidade (ou o bairro, em cidade grande) logo depois do nome e da queixa, antes de falar de horário, endereço ou sinal. Quem mora em outra cidade ouve, com naturalidade, onde a clínica fica (o endereço cadastrado da unidade) e escolhe: seguir aqui ou procurar uma unidade mais perto. Só cita outra unidade quando ela está na lista da rede (com o contato copiado do cadastro); cidade fora da lista vira tarefa para a equipe confirmar a mais próxima.',
    pegadinha:
      'Só muda o texto do prompt (bloco «ONDE O PACIENTE MORA» no fim da lista da rede, só em clínica Doutor Hérnia). Não grava nada novo: a cidade segue indo para o cartão pela captura de campos de sempre. NÃO inventa distância nem endereço de outra unidade. Se o prompt PRÓPRIO da unidade manda algo diferente para quem é de outra cidade (Petrópolis: «Duque de Caxias: NÃO indique outra unidade»), confira o prompt da unidade antes de ligar: as duas instruções convivem no mesmo prompt. NUNCA liga em Caxias e Petrópolis (recusado em código, mesmo com `*`).',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/rede-doutor-hernia.ts',
    foraDasUnidades: UNIDADES_FORA_DAS_FALTAS,
  },
  {
    id: 'valor-consulta',
    chave: 'VALOR_CONSULTA_SLUGS',
    nome: 'Valor da Consulta preenchido sozinho',
    resumo: 'Com consulta marcada, o valor entra no campo vazio do cartão; convênio e unidade com taxa de reserva ficam de fora.',
    oQueFaz:
      'Preenche o ¤ Valor da Consulta com o preço da consulta das fontes da unidade quando o paciente tem consulta marcada. Grava só em campo vazio. Unidade com pagamento antecipado: grava o preço antecipado quando o ¤ Pagamento antecipado é Sim (ou a consulta já foi paga antes) e o preço no dia quando é Não; a Sofia já grava na hora de agendar. Paciente com plano/convênio e unidade com taxa de reserva ficam de fora.',
    pegadinha:
      'O preço vem do texto "CONSULTA … R$ …, pago no dia" das fontes da unidade (nada fixo no código); sem preço lá, não grava e o log avisa. Só vale para AVALIAÇÃO que ainda vai acontecer (agendada, confirmada ou remarcada, com horário no futuro): atendida, falta, desmarcada, retorno e sessão não recebem. Nunca troca o que uma pessoa digitou, nem o 0 da cortesia, e relê o cartão antes de escrever. Em unidade com pagamento antecipado (preço antecipado nas fontes), sem forma de pagamento o robô ESPERA (e no dia da consulta grava o preço no dia); se o próprio robô gravou o valor e a forma mudou (Não→Sim por comprovante), ele troca — só o que ele mesmo gravou (a marca fica na tabela valor_consulta_gravado). O preço antecipado vem das mesmas fontes que a Sofia usa; sem ele (Timbó) nada disso vale. Os modelos de WhatsApp "consulta prepagamento" e "dados pix" leem este campo. Roda junto do sincronizador da franquia (precisa estar ligado na unidade): vê os cartões que ele visita (janela de D-3 a D+45 e a revisão dos antigos), no máximo 60 por varredura (VALOR_CONSULTA_MAX). Ligado, o guia "O que eu faço agora?" deixa de pedir este campo à SDR nos cartões já casados com a franquia e com a consulta ainda por vir (exceto em unidade com pagamento antecipado, onde o robô espera a forma de pagamento: lá o guia continua pedindo enquanto o campo estiver vazio); cartão sem paciente casado ou com consulta já passada continua pedindo. Kommo dividido (Petrópolis × Caxias): o guia lê a chave e o preço da unidade da Ponte e o robô os da unidade da franquia — só ligue lá com a chave e o preço iguais nas duas. Em "Só no papel" só registra o que gravaria; se o sincronizador inteiro estiver em seco, também não grava.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/valor-consulta.ts',
  },
  {
    id: 'unidade-por-canal',
    chave: 'UNIDADE_POR_CANAL_SLUGS',
    nome: 'Unidade de atendimento (Petrópolis × Caxias)',
    resumo: 'Num número de Petrópolis e Caxias, o cartão recebe a cidade pelo anúncio ou pelo DDD; sem os dois, a recepção escolhe.',
    oQueFaz:
      'Para conta que atende duas cidades no mesmo número (Petrópolis e Caxias): marca o ⌂ Unidade de atendimento e a etiqueta da cidade pela conta de anúncios do anúncio que trouxe o paciente; sem anúncio conhecido, pelo DDD (21 = Caxias, 24 = Petrópolis); sem os dois, deixa vazio para a SDR escolher. Ligado, também atende e cadastra quem escreveu ANTES de o cartão ter unidade (a Sofia fica calada nesse intervalo): quando o cartão passa a ser de Petrópolis, a varredura relê a conversa oficial e, se o paciente ficou sem resposta (até 2 h, dentro do horário da unidade), reinicia o turno da IA uma vez; sempre tenta o cadastro do lead na franquia. Cartão de Caxias nunca é atendido nem cadastrado por Petrópolis. Em "Só no papel" só registra no log o que retomaria.',
    pegadinha:
      'Nunca troca o que a SDR marcou. Troca o que o PRÓPRIO robô marcou se a regra discordar (é assim que os 104 pacientes de Caxias marcados como Petrópolis até 13/10 se corrigem). Anúncio novo entra sozinho quando a unidade tem o token da Meta com acesso às duas contas de anúncio; sem token vale a lista conferida no código, e anúncio fora dela cai no DDD.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/unidade-por-canal.ts',
  },
  {
    id: 'unidade-no-cartao',
    chave: 'UNIDADE_NO_CARTAO_SLUGS',
    nome: '⌂ Unidade no cartão (modelo da primeira sessão)',
    resumo: 'O campo Unidade do cartão é preenchido com a cidade da clínica, para o modelo da primeira sessão sair certo.',
    oQueFaz:
      'Preenche o campo ⌂ Unidade com a cidade da unidade ("Balsas/MA") em todo cartão que estiver vazio. É o campo que o modelo de WhatsApp da primeira sessão lê: vazio, o Kommo manda o exemplo da Meta ("Unidade: Imperatriz/MA").',
    pegadinha:
      'O modelo sai no mesmo segundo em que o cartão entra em EM TRATAMENTO, então o robô preenche ANTES: cartão novo ou que mexeu, em até 5 min; o estoque (tudo menos PERDIDO), do mais novo ao mais velho, no máximo 200 por rodada, e de novo a cada 24 h. Nunca troca o que alguém escreveu — se não fala da cidade, aparece como "diverge". Petrópolis: o valor segue a ⌂ Unidade de atendimento (Petrópolis/RJ ou Duque de Caxias/RJ); vazia, não grava. A cidade de cada unidade mora no código (unidade nova: pedir pra incluir). Gravar muda a "última atualização" do cartão uma vez.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/unidade-no-cartao.ts',
  },
  {
    id: 'motivo-no-cabecalho',
    chave: 'MOTIVO_NO_CABECALHO_SLUGS',
    nome: 'Motivo no topo do cartão perdido',
    resumo: 'O motivo da perda escolhido pela recepção aparece também no topo do cartão em PERDIDO.',
    oQueFaz:
      'Copia o motivo que a SDR escolheu no campo ⊘ (não agendamento, não fechamento ou cancelamento do tratamento) para o motivo da perda do Kommo, no topo do cartão. Assim o cartão em PERDIDO deixa de mostrar "Motivo indefinido" e a SDR continua escolhendo um motivo só.',
    pegadinha:
      'Só mexe em cartão PERDIDO ou TRATAMENTO CANCELADO com o topo vazio — o que alguém ou um robô de prazo já pôs lá nunca é trocado — e só copia o que está no campo. Motivo que não existe na lista do Kommo é criado com o mesmo texto. Leva até 10 min depois de a SDR mover; na 1ª vez passa nos perdidos dos últimos 30 dias, 200 por rodada. Onde a Sofia tem régua de follow-up por motivo de perda, o cartão passa a seguir a régua daquele motivo. Petrópolis e Caxias: ligue na de Petrópolis (dona do Kommo); vale para os cartões das duas.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/motivo-no-cabecalho.ts',
  },
  {
    id: 'sinal-pix',
    chave: 'SINAL_PIX_SLUGS',
    nome: 'Baixa do sinal Pix da Sofia (Asaas)',
    resumo: 'Na unidade com sinal por Pix, o pagamento marca o cartão como «Consulta pg antecipado» e deixa uma nota.',
    oQueFaz:
      'A cada 5 min lê os Pix pagos no Asaas da unidade (só leitura, sem webhook) e, quando o link de sinal que a Sofia mandou é pago, marca "✓ Consulta pg antecipado" no cartão e deixa uma nota "Sinal de R$ 50 pago no Asaas". Link vencido sem pagamento vira nota para a SDR. Só vale na unidade com sinal ligado (units.sinal_pix_centavos). Na unidade com SOFIA_SINAL_VIA_<UNIDADE>=infinitepay o sinal sai por link da InfinitePay e a baixa vem do aviso assinado dela (o Pix do Asaas fica de reserva se a InfinitePay falhar).',
    pegadinha:
      'Ligue JUNTO com o sinal da unidade: sem esta chave a Sofia não gera o link (a equipe manda o Pix, com tarefa). Não escreve "¤ Pagamento antecipado" nem mexe em etapa. Casa o pagamento pelo link, então cobrança de outra origem na mesma conta do Asaas nunca conta. O link vale até a véspera da consulta; passados 2 dias do fim sem pagamento vira "expirado".',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sinal-pix-worker.ts',
  },
  {
    id: 'sinal-confirmacao-paciente',
    chave: 'SINAL_CONFIRMACAO_PACIENTE_SLUGS',
    nome: 'Confirmação do sinal ao paciente (Sofia)',
    resumo: 'Quem pagou o sinal e escreveu em 24 h recebe «Recebemos seu sinal» com a consulta; com a Sofia pausada, só a nota.',
    oQueFaz:
      'Quando o sinal de R$ 50 é pago (pelo Pix do Asaas ou pelo link da InfinitePay), a Sofia manda UMA mensagem curta pelo Kommo: «Recebemos seu sinal de R$ 50 ✅ Sua consulta está confirmada para <dia, data> às <hora> na Doutor Hérnia <cidade>. Até lá!». Sem a data da consulta, a frase sai sem essa parte.',
    pegadinha:
      'Texto livre só dentro das 24 h da última mensagem do paciente: fora delas NÃO envia nada (nem modelo) e deixa a nota «confirmação não enviada: fora da janela de 24 h» no cartão. Com a IA pausada (unidade, «Pausar IA» ou pausa com data) também não envia e deixa a nota. Uma por sinal pago, mesmo com o aviso da InfinitePay e a varredura chegando juntos. Só no Kommo (conversa do Chatwoot não recebe). Pagamento de mais de 12 h atrás não gera mensagem. Em «Só no papel» a tela mostra o texto que mandaria (ou o motivo de não mandar) e nada sai. Sem a variável, toda unidade fica em «só no papel»: a variável lista quem está LIGADO.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/sinal-confirmacao-paciente.ts',
  },
  {
    id: 'sugestao-motivo',
    chave: 'SUGESTAO_MOTIVO_SLUGS',
    nome: 'IA sugere o motivo do não agendamento (widget)',
    resumo: 'O botão «Sugerir motivo» do cartão lê a conversa e sugere por que o paciente não agendou.',
    oQueFaz:
      'No widget do cartão, o botão "Sugerir motivo" lê a conversa oficial (com áudio transcrito) e sugere o ⊘ Motivo do não agendamento. A SDR confirma com "Usar" ou escolhe outro.',
    pegadinha:
      'Só gasta IA no clique. Nunca grava sozinha. Medido contra o gabarito do João: ~70% de acerto (SDR 90%) — por isso é sugestão. Cada uso registra sugerido × escolhido no log (sugestao-motivo: usada).',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sugestao-motivo.ts',
  },
  {
    id: 'motivo-perdido-ia',
    chave: 'MOTIVO_PERDIDO_IA_SLUGS',
    nome: 'IA preenche o motivo do cartão que foi pra PERDIDO',
    resumo: 'Cartão que foi para PERDIDO sem motivo ganha o motivo escolhido pela Sofia, lendo a conversa, e uma nota.',
    oQueFaz:
      'Quando um cartão entra em PERDIDO (últimas 24 h, e pelo menos 10 min depois, pra SDR ter tempo de escolher) com o ⊘ Motivo do não agendamento vazio, a IA lê a conversa — a mesma leitura e o mesmo classificador do botão "Sugerir motivo" do widget — e preenche com a opção da lista DA CONTA que casa. Deixa uma nota no cartão. Depois o robô "Motivo no topo do cartão perdido" copia o motivo pro topo, se estiver ligado.',
    pegadinha:
      'Nunca sobrescreve: campo já preenchido (nem o de não fechamento), cartão de currículo e quem já foi atendido ficam como estão; relê o cartão logo antes de gravar. Sem opção que sirva na lista da conta, não grava nada (não inventa "Outro"). Se a IA estiver fora do ar, não faz nada. Em "Só no papel" a leitura RODA (custo pequeno) e a tela mostra "gravaria" com o motivo e a frase do paciente. Até 20 cartões por varredura (de hora em hora) por unidade; cada cartão é lido uma vez por dia. Modelo barato (Haiku 5.5, ~US$ 0,0004 por cartão); o botão do widget usa um modelo mais forte e acerta ~70% — compare o seco com o gabarito antes de ligar. Escrever no campo NÃO dispara os robôs de entrada em PERDIDO (eles disparam na mudança de etapa).',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/perda-ia-worker.ts',
  },
  {
    id: 'widget-cadastrar',
    chave: 'WIDGET_CADASTRAR_SLUGS',
    nome: 'Só cadastrar na franquia (widget, sem consulta)',
    resumo: 'O botão «Só cadastrar na franquia» cadastra o paciente sem marcar consulta e liga o cartão a ele.',
    oQueFaz:
      'No widget do cartão, o botão "Só cadastrar na franquia" cadastra o paciente (nome + telefone) na franquia e liga o cartão a ele, sem marcar consulta. Se a franquia já tem alguém com esse telefone, só liga o cartão.',
    pegadinha:
      'É clique de gente, nunca robô: a regra de 26/09 (a IA só cadastra quem agenda) continua valendo. Kommo dividido (Petrópolis + Caxias): segue a ⌂ Unidade de atendimento do cartão — campo vazio, recusa. Liga na unidade onde o widget está instalado (em Petrópolis vale também para os cartões de Caxias).',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cadastro-pelo-widget.ts',
  },
  {
    id: 'cadastro-todo-lead',
    chave: 'CADASTRO_TODO_LEAD_SLUGS',
    nome: 'Cadastrar TODO lead na franquia (como lead)',
    resumo: 'Com o casamento ligado, quem vem de anúncio e dá o nome completo é cadastrado na franquia; os demais, se forem paciente.',
    oQueFaz:
      'A IA cadastra na franquia, como LEAD e já na primeira mensagem, toda pessoa que entra em contato — não só quem agenda (a regra de 26/09 deixa de valer para o lead). Paciente continua sendo criado só ao agendar. Número interno da rede e telefone que fala com 3 ou mais unidades em 30 dias nunca são cadastrados — nem quando veio de anúncio. Quem veio de anúncio pago (rastreio no cartão: origem Meta-* ou campanha) é lead, sempre. Quem NÃO veio de anúncio (orgânico: um "oi", engano, secretária que não está na lista, fornecedor) tem a conversa lida por uma IA barata, que decide: lead (cadastra), não é lead (barra e guarda o motivo) ou dúvida (não cadastra agora e lê de novo numa mensagem futura — no máximo 3 leituras por lead, 1 a cada 10 minutos).',
    pegadinha:
      'Nasce DESLIGADA: a regra de 26/09 segue intacta (só a trava de um cadastro por vez por lead vale a mais). Em "Só no papel" a regra de 26/09 continua decidindo e a nova só registra no log e nesta lista: "gravaria" (cadastraria), "pularia" com o motivo (barrou interno, barrou 3+ unidades, sem telefone, barraria pela IA, dúvida). Em "Só no papel" a leitura da IA RODA (custa centavos: ~US$ 0,0001 por leitura, estimado) — só não cria nada. Falha da IA (sem chave Anthropic na unidade, fora do ar) conta como dúvida e nunca cadastra. Lead de anúncio que o rastreio ainda não gravou no cartão no 1º turno é tratado como orgânico até a próxima mensagem. Só vale onde "espelhar leads" está ligado na unidade e a franquia está conectada. Número interno: variável NUMEROS_INTERNOS (csv com o telefone COMPLETO, comparado pelos últimos 8 dígitos; item com menos de 8 dígitos é ignorado) — trocar no .env e recriar o contêiner basta, sem deploy; com a variável vazia ou ausente a regra NÃO cadastra ninguém além de quem agendou. A franquia exige "Nome Completo": quem só tem o primeiro nome fica de fora e é tentado de novo a cada 10 minutos de conversa até dar o sobrenome. Conversa sem telefone não é cadastrada. Dúvida na conferência (banco fora do ar) também não cadastra. Só cria lead onde o casamento cartão × paciente ("Casamento cartão × paciente e jornada") está LIGADO — sem ele, lead novo duplicaria quem já é paciente; quem já está na franquia (lead ou paciente) nunca é recriado. O cadastro roda no fim do turno da IA e, SÓ na conta dividida (Petrópolis × Caxias), TAMBÉM quando a IA é pulada (fora do horário, pausa da unidade ou do cartão, etapa fora da allowlist ou pausada por regra, equipe falou): lead atendido só pela SDR é cadastrado do mesmo jeito, com as mesmas travas. Nas demais unidades, com a IA pulada o lead só é cadastrado se a chave "Cadastro na franquia também quando a IA não fala" (cadastro-ia-pulada) estiver ligada nela. Etapa calada pelo nome (GANHO/ALTA/cancelado) não cadastra. Em conta dividida (Petrópolis × Caxias) o cartão que ainda não tinha unidade é cadastrado depois que o robô unidade-por-canal (ou a SDR) marca a unidade — e só se for desta. Para medir a cobertura em "Só no papel": leads novos por dia (conversas criadas) × leads distintos com decisão no log (cadastro-todo-lead).',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cadastro-todo-lead.ts',
  },
  {
    id: 'cadastro-lead-primeiro-contato',
    chave: 'CADASTRO_LEAD_PRIMEIRO_CONTATO_SLUGS',
    nome: 'Cadastrar TODO lead na franquia no 1º contato (origem IA SOFIA)',
    resumo: 'Quem escreve pela 1ª vez e não está na franquia é cadastrado na hora, com origem «IA SOFIA», tenha agendado ou não.',
    oQueFaz:
      'Pedido da franquia (27/11/2026): a Sofia cadastra na franquia, como LEAD e já no primeiro contato real do paciente, todo mundo que escreve — tenha agendado ou não — com a origem "IA SOFIA". Sem triagem pela IA (a leitura "isto é lead?" deixa de barrar) e sem esperar o nome: nome que o paciente disse ou está no cartão; senão o nome do perfil do WhatsApp (se passar no filtro de nome-lixo); senão "Paciente WhatsApp (final 1234)". Paciente continua sendo criado só ao agendar.',
    pegadinha:
      'A franquia NÃO tem como editar o lead depois (o guia da API só cria/busca/converte): o nome provisório fica lá — quando o paciente agendar, o paciente nasce com o nome certo (a conversão leva o nome). Antes de criar, procura o telefone (com/sem 55, com/sem 9) entre os LEADS e os PACIENTES da franquia: achou, não cria e registra o motivo (lead achado: o vínculo fica com o id dele; paciente achado: só o motivo, porque telefone sozinho não prova que é a mesma pessoa); a busca falhou ou o índice de telefones ainda não está pronto: não cria e tenta na próxima mensagem. A 1ª ligação de uma unidade pede a carga do índice (leva minutos). Cria no máximo 1 lead a cada 1,5 s por franquia. A origem "IA SOFIA" é conferida na lista de origens da franquia: se faltar, o lead NÃO sai (aviso na prontidão da unidade). Continuam valendo: número interno, telefone em 3+ unidades, "espelhar leads" ligado e franquia conectada; NÃO exige o casamento cartão × paciente (a busca por telefone acima faz esse papel). Lead que o paciente já tem na franquia por este caminho nunca é recriado. Ligada, vale em lugar da triagem da chave "Cadastrar TODO lead" e também com a IA pulada. Só no papel: decide e registra "cadastraria", sem criar nada. Nasce DESLIGADA.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cadastro-todo-lead.ts',
  },
  {
    id: 'primeiro-contato-triagem',
    chave: 'PRIMEIRO_CONTATO_TRIAGEM_SLUGS',
    nome: 'Cadastro no 1º contato: não cadastrar fornecedor, equipe e outra unidade',
    resumo: 'No cadastro do primeiro contato, fica de fora só quem é claramente fornecedor, equipe, outra unidade ou engano.',
    oQueFaz:
      'Dentro do "Cadastrar TODO lead no 1º contato", a IA lê as falas do contato e BARRA só quando fica claro que não é paciente: fornecedor ou prestador de serviço, profissional ou equipe da clínica, outra unidade da rede, engano evidente. Também barra, sem gastar IA, o contato cujo nome é igual ao de um profissional da escala da unidade (spine_staff_por_turno). Lead que veio de anúncio continua cadastrando sem leitura. Pedido da clínica de Olímpia (03/12/2026): apareceram na franquia um fornecedor de ar-condicionado, o próprio fisioterapeuta e o contato de outra unidade.',
    pegadinha:
      'Só tem efeito com a chave "Cadastrar TODO lead no 1º contato" ligada (ou em "Só no papel") na mesma unidade; sozinha não faz nada. Barra só o "não é lead" claro: lead, dúvida e FALHA da IA (sem chave, fora do ar, resposta ilegível) cadastram como sempre — o pedido da franquia é cadastrar todo possível paciente, e erro da IA nunca derruba o cadastro. A IA decide no PRIMEIRO contato: quem abre com um "oi" é dúvida e já é cadastrado, sem volta (a franquia não edita nem apaga lead); só pega quem já se apresenta na primeira mensagem. Mesmo teto da triagem: no máximo 3 leituras por lead, 1 a cada 10 minutos, só com fala nova; quem foi barrado e escreve algo claro de paciente é relido na próxima mensagem depois de 10 minutos, e quem agenda é cadastrado do mesmo jeito (o agendamento não passa por esta triagem). Barrar é só não criar o lead; a SDR ainda cadastra pelo widget "Só cadastrar na franquia". O nome só barra se for IGUAL ao do profissional (mesmas palavras, sem título nem acento, 2 ou mais palavras) e se ele estiver na escala por turno da unidade; profissional fora da escala só a IA pega. Em "Só no papel" a leitura RODA (~US$ 0,0001 por leitura) e a tela mostra "pularia" com o motivo (barraria pela IA / pelo nome); o cadastro segue como hoje. Nasce DESLIGADA.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cadastro-todo-lead.ts',
  },
  {
    id: 'cadastro-ia-pulada',
    chave: 'CADASTRO_IA_PULADA_SLUGS',
    nome: 'Cadastro na franquia também quando a IA não fala',
    resumo: 'Se o cadastro de todo contato estiver ligado, ele também ocorre quando a Sofia não responde (horário, pausa, equipe).',
    oQueFaz:
      'Leva o cadastro de lead na franquia ("Cadastrar TODO lead na franquia") também ao turno em que a IA NÃO responde — fora do horário dela, pausa, equipe falando. É o caso de Petrópolis: de dia quem atende é a SDR pelo celular e a Sofia só entra às 18h, então o lead do dia nunca chegava ao cadastro.',
    pegadinha:
      'Só serve para unidade de Kommo próprio: na conta dividida isto já acontece sem a chave. Usa exatamente as travas do "Cadastrar TODO lead" (número interno, 3+ unidades, triagem do orgânico pela IA, nome completo, casamento ligado) e o estado dela: se ela estiver em "Só no papel", aqui também só registra; se estiver desligada, nada roda. Etapa calada pelo nome (GANHO/ALTA/cancelado) não cadastra. Nasceu em 16/11/2026, quando Petrópolis saiu da conta dividida com Caxias (12/11) e o cadastro do dia parou sem ninguém ver.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/webhook.controller.ts',
  },
  {
    id: 'captura-silenciosa',
    chave: 'CAPTURA_SILENCIOSA_SLUGS',
    nome: 'IA preenche os campos da etapa lendo a conversa (mesmo quando a Sofia não fala)',
    resumo: 'Com a Sofia calada, a conversa é lida após uns 10 min e os campos vazios da etapa recebem o que o paciente disse.',
    oQueFaz:
      'Quando a Sofia NÃO responde (fora do horário dela, pausa, equipe atendendo), a IA espera a conversa esfriar uns 10 minutos, lê a conversa inteira no Kommo (paciente, atendente e Sofia) e preenche só os campos que a etapa do cartão mostra e que estão VAZIOS: queixa, região da dor, qualificação (quente/morno/frio), origem, observações, cidade e estado, quando a etapa os pede. É o caso de Petrópolis: de dia quem atende é a SDR pelo celular e a Sofia só entra às 18h, então ninguém anotava o que o paciente contava.',
    pegadinha:
      'Nunca sobrescreve campo que já tem valor (da SDR ou da IA), nunca manda mensagem e nunca muda a etapa. Só mexe nos campos que a etapa mostra no cartão (o molde de cabeçalho por etapa): campo escondido na etapa não é preenchido, então em Petrópolis hoje só EM QUALIFICAÇÃO tem o que preencher. Cada valor precisa de uma frase do paciente que o prove (Qualificação e Observações não): sem a frase, não grava. Em campo de texto livre (Queixa, Observações…) toda palavra de conteúdo do valor tem de ter sido escrita pelo paciente: o resumo com detalhe que ele não disse é recusado (na tela: «pularia — valor com detalhe que o paciente não disse»), a lista de palavras sem conteúdo vale pela palavra inteira, e tempo ou número no valor («há 2 anos», 3 → 8 meses) tem de estar igual numa fala dele. Frase de prova sobre OUTRA pessoa (pai, mãe, filho, marido, esposa…) não prova Queixa nem Região da dor («pularia — fala de outra pessoa»). Qualificação só depois de 2 falas do paciente, e NÃO é gravada onde o «Preenche o que a IA deixou vazio» (preenche-campos) está ligado: ele espera 6 h de propósito, para a temperatura assentar. Origem não é preenchida se o cartão já tem rastro de anúncio. Campos que outro robô escreve (Tipo de lead, Motivo do não agendamento, Situação da consulta, Retomar em, Motivo da espera) ficam fora de propósito. Nunca roda em número interno (NUMEROS_INTERNOS), currículo, funil TRATAMENTO nem cartão fechado (GANHO/PERDIDO). Teto: 3 leituras por cartão por dia e 150 por unidade por dia (o dia é o local de cada unidade); IA fora do ar faz a unidade esperar 5 min, dobrando até 1 h, mas só quando 2 cartões diferentes falham em seguida (a falha de um cartão só não pára a unidade); conversa que não mudou não é relida (e áudio que não deu para transcrever não conta como lida: tenta nos turnos seguintes e, na 3ª tentativa do dia, lê SEM o áudio, com a lacuna avisada à IA e marcada na tela e na nota). Em "Só no papel" a leitura RODA (cerca de US$ 0,001 por cartão, modelo barato Haiku) e a tela mostra "gravaria campo X = Y" com a frase do paciente, e "pularia" com o motivo do que foi recusado — nada é escrito no Kommo. Ligada, grava os campos num PATCH só (se o Kommo recusar o lote com erro 400, relê o cartão e tenta campo a campo só no que continua vazio; com 429, 403, timeout ou rede, registra e sai sem insistir) e deixa uma nota no cartão dizendo o que preencheu. ATENÇÃO: Queixa, Origem, Cidade e Estado do cartão SEGUEM PARA A FRANQUIA (o espelho de leads lê esses quatro campos, spine-sync.service.ts): o que esta chave grava vira dado do lead lá — por isso o seco primeiro. A espera dos 10 minutos fica na memória do servidor: um deploy no meio zera quem estava esperando (o próximo turno pulado agenda de novo). A fala que a SDR digita pelo celular só entra na leitura quando o paciente escreve de novo ou na próxima leitura do mesmo cartão; ela não dispara a leitura. Não deixa a etiqueta de região (lombar/cervical) que a Sofia põe ao gravar a região da dor.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/captura-silenciosa.ts',
  },
  {
    id: 'origem-texto-pronto',
    chave: 'ORIGEM_TEXTO_PRONTO_SLUGS',
    nome: 'Origem pelo texto pronto da primeira mensagem (WhatsApp Lite)',
    resumo: 'Quem chega pelo WhatsApp Lite com um texto pronto da lista da unidade ganha a origem no cartão, se estiver vazia.',
    oQueFaz:
      'No WhatsApp Lite (QR) o Kommo não recebe o anúncio que o paciente clicou, então o campo ⚑ Origem fica vazio. Mas quem vem de anúncio ou do site manda, na primeira mensagem, um texto pronto («Olá estava navegando e gostaria de mais informações sobre tratamento.»). Esta automação lê as primeiras falas do paciente e, se uma delas COMEÇA com uma frase da lista da unidade, preenche o ⚑ Origem com a opção combinada para aquela frase. Quando a frase é de anúncio pago, o «Cadastrar TODO lead na franquia» também passa a tratar a pessoa como lead de anúncio (cadastra) em vez de pedir a leitura da IA, que com um simples «bom dia» dava dúvida.',
    pegadinha:
      'Nasce DESLIGADA. A lista é dado, não código: unidade.pipeline_intents.origem_por_texto = [{"texto": "<frase>", "origem": "<nome exato da opção do ⚑ Origem>", "anuncio": true|false, "contem": true|false}]; sem a chave, a unidade não usa. Comparação sem acento, sem maiúscula, sem pontuação nem emoji; a fala só precisa COMEÇAR com a frase (o paciente às vezes escreve algo depois) — ou, com "contem": true, ter a frase em palavras inteiras em qualquer ponto (o formulário da GAC: «Vim pelo formulário»), e só as 3 primeiras falas do paciente contam. Frase com menos de 15 letras é ignorada (começo de frase curto casaria com qualquer conversa). A opção é achada pelo NOME no campo ⚑ Origem da conta (nunca por id): se o nome não existir, não grava e avisa no log. NUNCA sobrescreve: ⚑ Origem que já tem valor (rastreio, SDR, Sofia) fica como está, e se o rastreio de verdade chegar depois ele manda — esta automação não volta a mexer. É um palpite pela frase (o Lite não diz se foi Facebook, Instagram ou Google), por isso deixa uma nota no cartão. Em "Só no papel" lê o cartão e registra «gravaria ⚑ Origem = X» na tela; não escreve nada no Kommo, e o cadastro na franquia segue exatamente como estava (só LIGADA ela conta como anúncio). O espelho de leads lê a ⚑ Origem do cartão (MAPA_ORIGEM): «Site oficial - Franquia» chega na franquia como site; «WhatsApp anúncio» e «Formulário» não estão no mapa e caem na origem padrão da unidade, como hoje. Roda no fim de todo turno de chat, também quando a Sofia não fala (de dia a equipe atende pelo celular). Kommo dividido: só o cartão desta unidade, e só até a 3ª fala do paciente — o cartão que ganha a unidade DEPOIS disso (ou pelo atendimento adiado) não é coberto; hoje nenhuma unidade-alvo está em conta dividida. Conversa cuja 1ª fala é de mais de 30 dias não conta (paciente antigo não ganha origem de palpite). Em «Só no papel» o cadastro não espera a origem; ligada, o cadastro na franquia espera até 8 s a origem do lead ser gravada. Não mexe em etapa nem manda mensagem.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/origem-texto-pronto.ts',
  },
  {
    id: 'etiqueta-interesse',
    chave: 'ETIQUETA_INTERESSE_SLUGS',
    nome: 'Etiqueta de interesse em outra unidade (Porto → GURUPI)',
    resumo: 'Paciente de Porto Nacional que pede atendimento em Gurupi ganha a etiqueta GURUPI no cartão.',
    oQueFaz:
      'Quando um lead novo de Porto Nacional pede por escrito, com clareza, atendimento em Gurupi, põe a etiqueta GURUPI no cartão. Não muda etapa, campo nem outras etiquetas e não manda mensagem.',
    pegadinha:
      'Nasce DESLIGADA e só tem regra para a unidade principal de Porto (doutor-hernia-porto): ligar em outra unidade não faz nada, e o lead atendido pela unidade de apoio porto-resgate fica FORA. Não roda se o webhook da unidade estiver no modo widget ou Meta primário. Só o pedido claro ganha a etiqueta: a mensagem inteira precisa ser um pedido conhecido («Quero consulta em Gurupi»), só com saudação, cortesia ou dor em volta. TODO o resto que cite Gurupi vai para conferência na lista «Só no papel» (inclusive com a chave ligada): «moro em Gurupi», recusa («não quero Gurupi»), mensagem com «sim», querer uma clínica lá ou qualquer outra coisa junto. Pergunta que também serve para afirmar («vocês atendem em Gurupi», «já tem clínica em Gurupi», «consigo consulta em Gurupi») só vale com «?» no próprio trecho. A recusa vai para conferência mesmo se o cartão já tiver a etiqueta, mas NÃO tira a etiqueta: leia a conversa toda. Cidade escrita errada, emendada em outra palavra ou com letras decorativas raras («Guripi», «GurupiTO», «ɢᴜʀᴜᴘɪ») não é reconhecida e nem aparece na lista. Cada mensagem é lida sozinha. A leitura é por frases prontas, não por IA: pode errar, por isso confira o «Só no papel» antes de ligar. Se a última tentativa falhar ao ler ou gravar no Kommo, aparece «GURUPI (falha)» (menos se a chave já tiver sido desligada): confira também. A lista apaga o que fica 30 dias sem atualização: confira antes disso; e veja primeiro se o cartão já tem a etiqueta (a dúvida ou falha antiga não sai da lista quando a etiqueta entra depois). A etiqueta GURUPI precisa JÁ existir no Kommo: se não existir, ou se houver mais de uma parecida e nenhuma igual, nada é gravado e o caso aparece na lista. Se alguém apagar ou renomear a etiqueta bem na hora da gravação, o Kommo ainda pode recriá-la: não mexa nela com a chave ligada. Só vale para lead criado depois da última gravação deste estado na tela; passar de «Só no papel» para «Ligado» recomeça desse momento, e quem chegou antes não é etiquetado. Se a chave mudar durante a análise de um pedido e continuar ativa, ele vai para conferência, sem etiqueta; trocar a chave durante a gravação (que pode esperar cerca de 1 minuto, ou mais, pelo Kommo) ainda pode marcar esse pedido. Por isso, não regrave nem alterne a chave com mensagens chegando ou durante um deploy. Para parar por segurança, desligue na hora e só religue depois que as análises em andamento terminarem. Ligada só pela variável de ambiente, sem passar pela tela, não faz nada. Não lê áudio nem imagem. A etiqueta NÃO segura prazos nem réguas: o cartão ainda pode ir para PERDIDO. Se houver um robô do Kommo amarrado a essa etiqueta, ele pode disparar: confira antes de ligar.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/etiqueta-interesse.ts',
  },
  {
    id: 'etiqueta-resposta-disparo',
    chave: 'ETIQUETA_RESPOSTA_DISPARO_SLUGS',
    nome: 'Etiqueta da resposta ao disparo (Magalhães: «Respondeu disparo» e «Número errado»)',
    resumo: 'Na Magalhães, quem toca no botão do disparo ganha «Respondeu disparo»; resposta automática de empresa, «Número errado».',
    oQueFaz:
      'Quando quem recebeu um disparo toca no botão que quer conversar («Quero saber mais», «Sim, quero uma análise»), põe «Respondeu disparo» no cartão. Quando a primeira resposta é mensagem automática de empresa (restaurante, auto center, salão…), põe «Número errado». Não muda etapa, campo nem outras etiquetas e não manda mensagem.',
    pegadinha:
      'Nasce DESLIGADA e só tem regra para a Magalhães (magalhaes-advocacia). Só vale para quem recebeu um disparo de verdade nos últimos dias (DISPARO_OFERTA_DIAS, padrão 14): conversa avulsa não é etiquetada. A etiqueta vai no cartão da conversa e no cartão da lista que originou o envio. Clicar no botão = é gente: só ACRESCENTA «Respondeu disparo» e nunca põe «Número errado» depois. A automação NUNCA tira etiqueta: um cartão que antes recebeu uma resposta automática (ou um «número errado» posto à mão) pode ficar com as duas etiquetas, e na próxima montagem da onda o clique vence (o telefone volta a receber). Botão que recusa («Não é comigo», «Agora não») não é etiquetado. Nada é retroativo: só vale para respostas depois de ligar. Em «só no papel» decide e anota na tela, sem gravar no Kommo. O Kommo IGNORA, com resposta OK, o nome de etiqueta com maiúscula diferente da que a conta já tem (na Magalhães «número errado» é minúscula): o código grava com o nome da conta e confere no cartão.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/etiqueta-resposta-disparo.ts',
  },
  {
    id: 'carimbo-etapa',
    chave: 'CARIMBO_ETAPA_SLUGS',
    nome: 'Carimbo de início e fim do tratamento',
    resumo: 'EM TRATAMENTO carimba a data de início, ALTA ou cancelado a de fim, e GANHO ou PERDIDO marcam a conversa encerrada.',
    oQueFaz: 'Quando o cartão muda de etapa, carimba as datas de início e fim do tratamento e encerra a conversa.',
    pegadinha:
      'Só age quando o Kommo avisa a mudança de etapa (o webhook do agente assina status_lead). No Kommo dividido (Petrópolis + Caxias) vale a chave da unidade do cartão (⌂ Unidade de atendimento): cartão de Caxias só com a chave de Caxias ligada, e cartão sem unidade não ganha carimbo de ninguém — o motivo fica no log.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/carimbo-etapa.ts',
  },
  {
    id: 'titulo-padrao',
    chave: 'TITULO_PADRAO_SLUGS',
    nome: 'Título padrão pro lead sem nome',
    resumo: 'Contato novo sem nome ganha como título a data da primeira mensagem, e um número se for o segundo do dia.',
    oQueFaz:
      'Lead que chega sem nome vira "Lead dd/mm/aaaa" na primeira mensagem — e "Lead 2 dd/mm/aaaa" se for o segundo do dia.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/titulo-padrao.ts',
  },
  {
    id: 'renomear-lead',
    chave: 'RENOMEAR_LEAD_SLUGS',
    nome: 'Renomear o lead novo (sem IA)',
    resumo: 'Cartão novo com nome genérico do Kommo ganha o nome do contato do WhatsApp mais a data.',
    oQueFaz:
      'A cada 5 minutos lê os leads criados nas últimas 24 h que ainda têm o nome do Kommo ("Lead #123") e dá o nome que as SDRs dão à mão: "Nome dd/mm/aa", com o nome do contato do WhatsApp e a data de criação. Se o contato não tem nome, ou o nome não parece de pessoa (frase, emoji, número), vira "Lead dd/mm/aa" ("Lead 2 dd/mm/aa" para o segundo do dia). Nas unidades listadas na variável RENOMEAR_LEAD_DESDE do servidor (slug=AAAA-MM-DD) ele faz mais: também troca o título genérico do título padrão ("Lead dd/mm/aaaa", "Lead N dd/mm/aaaa") pelo nome do paciente — primeiro o da franquia, achado pelo telefone, depois o do contato — e alcança os cartões abertos criados desde aquele dia. Se nada serve, o título genérico que já estava lá fica como está (nunca troca "Lead" por outro "Lead").',
    pegadinha:
      'Regra fixa, sem IA — nasceu para Petrópolis e Caxias, onde o Kommo não manda mensagem para o agente. Fora da lista RENOMEAR_LEAD_DESDE nada mudou: só "Lead #123", só o nome do contato, só as últimas 24 h, sem consultar a franquia. Na lista, ligado JUNTO com o "título padrão", o renomear corrige depois o título genérico que o título padrão pôs ("Lead 6 13/11/2026" vira "Nome 13/11/26"), só aos 30 minutos de vida, para dar a vez à Sofia onde ela atende; "Lead #123" segue em 3 minutos. Nome que a SDR já deu NUNCA é tocado (relê o lead antes de gravar). O nome da franquia só vale quando o contato tem nome de pessoa de 2 ou mais palavras, todas no cadastro do paciente ("Lucilene Coelho" em "Lucilene Coelho Sendra"): o título alimenta o franquia-sync, que busca o paciente pelo título, grava o idClient e move a etapa, e o paciente errado (a mãe escrevendo pela filha no mesmo telefone) levaria a jornada dele. Contato de uma palavra só, sobrenome igual ou outro nome: a franquia não é usada e fica o nome do contato (ou o genérico). Franquia com erro: espera até 6 rodadas e segue com o contato; paciente apagado ou índice velho: segue na hora. Na conta dividida vale a chave da unidade do cartão (⌂ Unidade de atendimento); cartão sem unidade só é renomeado se as duas chaves estiverem ligadas (em "só no papel" numa e ligada na outra, ele fica só no papel) e não consulta a franquia. O estoque (cartões com mais de 24 h, só abertos, até 30 dias) anda no máximo 15 por rodada, com pausa, para não disputar o Kommo com a Sofia. Ligue primeiro em "só no papel" e confira a lista.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/renomear-lead.ts',
  },
  {
    id: 'nome-no-contato',
    chave: 'NOME_NO_CONTATO_SLUGS',
    nome: 'Nome confirmado também no contato',
    resumo: 'O nome confirmado do paciente também vai para o contato, e é ele que aparece no «Olá, Maria» dos modelos.',
    oQueFaz:
      'Quando a IA confirma o nome do paciente, grava também no CONTATO do Kommo — é dele que sai o "Olá, {{contact.name}}" dos modelos do WhatsApp.',
    pegadinha:
      'Não grava quando o nome é de outra pessoa (a esposa marcando pro marido) nem quando o contato já tem uma versão mais completa ("Anny Santos" fica, mesmo com "Anny" confirmado). Nome achado pela rede de segurança do título não entra.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/nome-no-contato.ts',
  },
  {
    id: 'telefone-de-familiar',
    chave: 'TELEFONE_FAMILIAR_SLUGS',
    nome: 'Telefone do paciente mandado por familiar vira contato do cartão',
    resumo: 'Se a esposa ou a filha manda o telefone do paciente, o número entra no mesmo cartão e fica uma nota.',
    oQueFaz:
      'Quando quem conversa (a esposa, a filha) manda no chat o celular do paciente dizendo de quem é ("esse é o número dele"), o número entra como mais um contato DESTE cartão e fica uma nota. Assim, quando a equipe ou a Sofia escreverem para ele, a conversa cai no mesmo cartão em vez de abrir um cartão novo e vazio.',
    pegadinha:
      'Só com o número E uma palavra que diga de quem é ("dele", "dela", "do meu marido", "esse é o número", "manda mensagem pra ele"), nas 3 últimas mensagens do paciente dos últimos 15 minutos — o número numa mensagem e o "é dele" na seguinte também vale. Só celular com DDD. Número em linha de CPF, Pix, carteirinha ou protocolo não entra, nem CPF válido. Mais de um número diferente, não faz nada. Grava com e sem o nono dígito (o WhatsApp de alguns números chega sem o 9). Se o número já é contato de outro cartão, liga a este também e a nota pede para conferir e Mesclar. Não junta nem apaga cartão. Nasce em "só no papel" na rede toda: a lista mostra "gravaria contato do cartão" com o número.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/telefone-de-familiar.ts',
  },
  {
    id: 'captura-unificada',
    chave: 'CAPTURA_UNIFICADA_SLUGS',
    nome: 'Captura unificada de campos',
    resumo: 'Mudança por dentro: a Sofia anota os campos por uma ferramenta só, e o paciente não percebe diferença.',
    oQueFaz:
      'Troca as ~30 ferramentas `registra_*` da IA por uma só, `registrar_campo`, com a lista de campos na descrição.',
    pegadinha:
      'É economia, não comportamento: corta ~11 mil tokens do prefixo que vai em TODA chamada — cerca de 25% do custo. O "quando preencher" de cada campo continua lá, uma linha por campo em vez de um schema inteiro.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/captura-unificada.ts',
  },

  // ── mudam o comportamento ou o custo ────────────────────────────────────────────────────────
  {
    id: 'teto-mensal',
    chave: 'TETO_MENSAL_SLUGS',
    nome: 'Teto mensal de custo da IA',
    resumo: 'A Sofia para de responder quando o gasto do mês passa do teto da clínica, e a equipe assume.',
    oQueFaz: 'A IA para de responder quando o gasto do mês estoura o teto da unidade, e quem escreve fica com a equipe.',
    pegadinha:
      'Nasce LIGADA pra rede toda — a variável vazia significa "vale pra todas", ao contrário de quase todas as outras. O alvo do chefe é ficar em até R$ 300 por clínica no mês.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'todas',
    arquivo: 'src/agent/teto-mensal.ts',
  },
  {
    id: 'sofia-calada',
    chave: 'SOFIA_CALADA_SLUGS',
    nome: 'Sofia calada em GANHO, ALTA e CANCELADO',
    resumo: 'Em GANHO, ALTA e CANCELADO a Sofia não responde o paciente; só deixa nota no cartão.',
    oQueFaz: 'Nessas três etapas a IA não responde o paciente — só deixa nota no cartão pro time ler.',
    pegadinha: 'PERDIDO e EM ESPERA continuam governados pela lista de permissão, porque lá quem trabalha é a IA de resgate.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sofia-calada.ts',
  },
  {
    id: 'handoff-calado',
    chave: 'HANDOFF_CALADO_SLUGS',
    nome: 'Passar para a equipe sem avisar o paciente',
    resumo: 'Quando a Sofia passa à equipe um atendimento comum (Pix, comprovante, pedido de pessoa), o paciente não recebe aviso.',
    oQueFaz:
      'Quando a própria IA passa o atendimento para a equipe num handoff COMUM (pausar_ia: pediu Pix, mandou comprovante, pediu pessoa, remarcar…), a frase de aviso ao paciente ("já passei pra equipe") NÃO sai: vira nota no cartão com o texto que não foi enviado. A pausa, a etiqueta, a tarefa, o aviso à equipe e a etapa de handoff seguem iguais.',
    pegadinha:
      'Pedido de Salto (17/11/2026): "sem avisar o paciente — ele deve achar que fala direto com a secretária". NUNCA cala: sinal de alerta (a regra de 26/10 vale mais que a unidade), teto de gasto, candidato a vaga, o turno em que a IA MARCOU consulta (a confirmação, o Pix e o cartão de chegada saem) e a queda da IA (`erro-passa-a-equipe`) cuja nota ao cartão não pôde ser gravada (a frase de passagem sai, de propósito: frase calada sem nota deixaria o paciente sem resposta e ninguém sabendo). Não mexe quando é a equipe ou a recepção que pausa. Só vale nos caminhos do Kommo (webhook e Salesbot); o caminho direto da Meta não passa por esta trava. Vale também para a passagem por falha da IA (`erro-passa-a-equipe`): lá a nota diz que a IA não conseguiu responder e que o paciente está sem resposta. ATENÇÃO À ORDEM: com `erro-passa-a-equipe` ligada, esta chave faz o paciente ficar sem NADA (nem a frase de passagem) e a única coisa que toca o celular da recepção é o alerta no grupo de WhatsApp — a chave `erro-passa-a-equipe-avisa-grupo`. Ligar a passagem calada SEM o alerta deixa o paciente sem resposta e a recepção sem toque (a nota no cartão não avisa ninguém). Em unidade nova: alerta primeiro, depois a passagem.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/pausa-equipe.ts',
  },
  {
    id: 'duvida-no-lembrete',
    chave: 'DUVIDA_NO_LEMBRETE_SLUGS',
    nome: 'Toque em "Tenho uma dúvida" no lembrete vai direto para a secretária',
    resumo: 'Paciente que toca «Tenho uma dúvida» no lembrete não recebe resposta da Sofia; a equipe ganha uma tarefa.',
    oQueFaz:
      'Quando o paciente toca "Tenho uma dúvida" num lembrete de consulta ou sessão que o ROBÔ DO KOMMO mandou, a Sofia não responde e o paciente não recebe nada: o cartão fica com "Pausar IA" marcado, "assumido por humano" e uma tarefa para a equipe ("responda a dúvida pelo WhatsApp"). Não mexe na etapa do cartão nem na franquia.',
    pegadinha:
      'Pedido de Salto (17/11/2026, lead 3185496): o papel da unidade manda passar para a secretária na hora, calado, e a Sofia respondeu por cima. Só vale quando o texto é EXATAMENTE "Tenho uma dúvida" e a última mensagem que saiu na conversa oficial é um lembrete de robô (não fala da equipe nem da Sofia, até 30 h, fala de consulta ou sessão); "tenho uma dúvida sobre o valor" segue para a Sofia. Cartão que já está com "Pausar IA" marcado não ganha tarefa. Unidade sem a caixinha "Pausar IA" ou conversa oficial ilegível = a Sofia responde como sempre. Quem fica com a conversa depois: a pausa só se desfaz quando a equipe desmarca "Pausar IA" (não há volta automática). Em "só no papel" decide e registra na lista, sem pausar nem abrir tarefa, e a Sofia responde como hoje.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/duvida-no-lembrete.ts',
  },
  {
    id: 'calar-paciente-em-tratamento',
    chave: 'CALAR_PACIENTE_EM_TRATAMENTO_SLUGS',
    nome: 'Sofia calada para paciente em tratamento e número interno',
    resumo: 'A Sofia não responde número interno da rede nem paciente em tratamento que escreve num cartão novo; deixa nota.',
    oQueFaz:
      'Cartão novo e vazio no funil COMERCIAL cujo telefone é de PACIENTE da franquia com tratamento ativo ou sessão futura (ex.: "Confirmado" em resposta ao lembrete de sessão): a Sofia não responde e deixa uma nota no cartão, 1 vez por dia. Telefone da lista de números internos também fica sem resposta.',
    pegadinha:
      'Só pergunta à franquia quando o cartão está no COMERCIAL e ainda sem vínculo com a franquia; franquia fora do ar ou lenta (mais de 3 s) = a Sofia responde como sempre. Paciente que só fez avaliação, ou já terminou, continua sendo atendido. O índice de telefones da franquia guarda 1 cadastro por telefone: mãe e filha no mesmo WhatsApp não aparecem como ambíguo. Atenção: os números de teste da equipe em NUMEROS_INTERNOS ficam MUDOS nas unidades onde isto estiver ligado. Em "só no papel" decide e registra no histórico da execução e no log, sem calar e sem nota.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/paciente-em-tratamento.ts',
  },
  {
    id: 'calar-robo-do-outro-lado',
    chave: 'CALAR_ROBO_DO_OUTRO_LADO_SLUGS',
    nome: 'Sofia calada quando o outro lado é um robô (resposta automática, menu, outra IA)',
    resumo: 'A partir da 2ª mensagem com cara de resposta automática em 3 dias, a Sofia pode não responder a elas e anotar no cartão.',
    oQueFaz:
      'Quando o «paciente» tem cara de robô — pelo menos 2 mensagens nos últimos 3 dias (e a que está chegando agora também com esse jeito) com resposta automática de conta comercial («obrigado por entrar em contato», «em breve retornaremos», «nosso horário de atendimento», «estamos fora do horário»), menu de robô («digite 1», «em que posso ajudar?» no começo da frase) ou o outro lado se dizendo robô («sou um robô», «sou a Ana, assistente virtual») — a Sofia não responde àquela mensagem e deixa uma nota no cartão com o motivo (no máximo 1 por dia). Nada vai para grupo nem Telegram.',
    pegadinha:
      'Caso R-081 (Balsas, Olímpia, Rio Verde, Taubaté): a chave «Sofia calada para paciente em tratamento e número interno» só cala quem está em NUMEROS_INTERNOS (6 números hoje, sem os das clínicas da rede); esta lê o conteúdo. Nasce DESLIGADA; em «só no papel» a Sofia segue respondendo e a tela mostra «ficaria calada». Limite conservador de propósito: repetição de mensagem NÃO é sinal (a regra «mesma frase 3 vezes em 30 minutos + 1 automática» foi apagada porque calava o comerciante que repete o pedido com a mensagem de ausência da conta no meio) e UMA saudação automática sozinha também não cala. Reconhecedor de fala por regex: um robô que responde com texto livre (outra IA conversando de verdade), sem saudação nem menu, NÃO é reconhecido — esse precisa do número em NUMEROS_INTERNOS. FORA de propósito: «mensagem automática», «resposta automática» e «assistente virtual de/da/do…» (paciente pergunta «isso é mensagem automática?» e reclama «a assistente virtual de vocês não resolve»). LIMITE QUE SOBRA: quem escreve uma dessas frases («obrigada por entrar em contato») 2 vezes em 3 dias é calado na segunda (1 mensagem em 30 dias na rede toda, sem palavra de paciente); a nota no cartão diz o motivo. Como volta: a decisão é refeita a cada mensagem — a primeira sem cara de automática é respondida; a equipe pode responder pelo celular, apertar «Passar para a Sofia» (vale só para aquele turno) ou desligar a chave da unidade. LIMITES: (1) só vale no Kommo (o caminho do Chatwoot não tem esta porta); (2) só impede a Sofia de RESPONDER — a escada de follow-up, a cutucada e a régua de lembretes não consultam esta chave e CONTINUAM mandando mensagem ao número já calado; (3) a leitura trata como fala do paciente tudo o que foi gravado como recebido, inclusive texto colado pela equipe; (4) mensagem só com imagem, áudio ou figurinha (sem texto) não passa por esta porta. Não estende «calar-paciente-em-tratamento» porque aquela está LIGADA em várias unidades e a regra nova entraria ligada em todas, sem o seco.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/robo-do-outro-lado.ts',
  },
  {
    id: 'perdido-responde-reabre',
    chave: 'PERDIDO_REABRE_SLUGS',
    nome: 'Paciente respondeu em PERDIDO: o cartão volta e a Sofia assume',
    resumo: 'Paciente que responde em PERDIDO pode voltar para EM QUALIFICAÇÃO e ter resposta da Sofia; depende do motivo da perda.',
    oQueFaz:
      'Quando o paciente responde num cartão em PERDIDO do funil COMERCIAL (por exemplo, toca num botão do robô de reativação), o cartão volta para EM QUALIFICAÇÃO, ganha uma nota («Cartão reaberto: o paciente respondeu em PERDIDO») e a Sofia responde essa mesma mensagem.',
    pegadinha:
      'Só vale onde PERDIDO não está nas etapas em que a Sofia atende e EM QUALIFICAÇÃO está (se não estiver, o cartão não anda). NÃO reabre: etiqueta de não contatar (NO_FOLLOW_UP, NAO_PERTURBAR, opt-out, CURRÍCULO), motivo de perda encerrado (Outra cidade, Clicou por engano, Outra patologia, Plano de Saúde, Sem interesse…) — o mesmo critério da régua de reativação —, «Pausar IA» marcado, ◷ Retomar em, consulta futura, equipe que falou com o paciente (mesma regra da pausa-equipe, mesmo com ela desligada), telefone de paciente com tratamento ativo ou sessão futura na franquia (franquia fora do ar = o cartão fica) ou marcado como não-paciente. Também não reabre "ok, obrigado", "sair" e turno refeito depois de um deploy (a etapa não se mexe). Freio anti-vaivém: reaberto e fechado de novo (por quem for), o cartão só reabre outra vez depois de 24 h. Fora do horário da IA o turno nem chega aqui: o paciente reabre ao escrever dentro do horário. O 143 do funil TRATAMENTO (TRATAMENTO CANCELADO) nunca reabre. Conta do Kommo dividida entre unidades (Petrópolis/Caxias) fica de fora. Em "só no papel" decide, registra na tela e no histórico da execução (com o motivo de cada cartão que NÃO reabriria) e não toca no Kommo.',
    risco: 'move-cartao',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/perdido-reabre.ts',
  },
  {
    id: 'audio-protegido',
    chave: 'AUDIO_PROTEGIDO_SLUGS',
    nome: 'Resposta em áudio no escritório de advocacia',
    resumo: 'Só no escritório Magalhães: cliente que manda áudio pode receber resposta em áudio no acolhimento.',
    oQueFaz:
      'Só na Magalhães: quando o cliente manda áudio, a IA pode responder em áudio com a voz própria do escritório. Só vira áudio o acolhimento e a pergunta simples de uma lista liberada; todo o resto vai em texto. Nas outras unidades esta chave não faz nada.',
    pegadinha:
      'Para sair áudio de verdade também é preciso: a caixinha "Responder em áudio" da unidade marcada, a voz em AUDIO_VOZ_POR_UNIDADE e o telefone em AUDIO_NUMEROS_DE_TESTE (slug=telefone,telefone; sem entrada ou com * = ninguém). As listas ficam no servidor, e mudar exige reiniciar. Em "só no papel" registra se a resposta viraria áudio, manda texto e não gera voz. Se a entrega do áudio não for confirmada, o texto também é enviado, e o cliente pode receber os dois.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/audio-protegido.ts',
  },
  {
    id: 'ia-so-numeros-de-teste',
    chave: 'IA_SO_NUMEROS_DE_TESTE_SLUGS',
    nome: 'IA em piloto: só responde os números de teste',
    resumo: 'A Sofia só responde os telefones de teste; os demais pacientes não recebem resposta nem nota.',
    oQueFaz:
      'Com a chave ligada, a IA da unidade só responde telefone que esteja em IA_NUMEROS_DE_TESTE (lista PRÓPRIA, slug=telefone,telefone): o webhook do Kommo pode estar ligado sem a IA ir ao ar para todo mundo. Quem está fora da lista não recebe resposta nem nota, e a conferência vem antes de Whisper, visão e mensagem de fora do horário. Para ir ao ar para todos: desligue esta chave (vale em ~30 s, sem reiniciar). Abrir o disparo (slug=* em DISPARO_LISTA_DE_TESTE) NÃO abre a IA, e slug=* na lista do piloto também não.',
    pegadinha:
      'Unidade sem entrada em IA_NUMEROS_DE_TESTE = NINGUÉM é respondido — e a lista é variável do servidor, mudar exige reiniciar. Falha fechada: se o banco nunca respondeu neste processo, a chave vale ligada para a unidade que tem entrada na lista. Telefone que não dá para ler no cartão também fica sem resposta. Vale só para mensagem de chat (turno aberto pela Ponte passa). Em "só no papel" registra no histórico da execução quem ficaria sem resposta, mas responde.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/ia-so-numeros-de-teste.ts',
  },
  {
    id: 'sofia-so-whatsapp',
    chave: 'SOFIA_SO_WHATSAPP_SLUGS',
    nome: 'A Sofia só fala no WhatsApp (Instagram e Facebook ficam com a equipe)',
    resumo: 'Quem escreve pelo Instagram ou Facebook não recebe resposta da Sofia; essa conversa fica com a equipe.',
    oQueFaz:
      'Quando a mensagem do paciente chega pelo Instagram, Facebook ou Messenger (a origem que o Kommo informa no webhook), a Sofia não responde: o turno termina antes de transcrever áudio, ler imagem ou chamar o modelo, e o histórico da execução mostra «Instagram/Facebook — a Sofia não responde esse canal nesta unidade (quem atende é a equipe)». Também não saem, para esse paciente, a escada de follow-up, a reativação depois do handoff e a cutucada depois da equipe.',
    pegadinha:
      'WhatsApp (API oficial ou Lite) e origem desconhecida seguem como sempre: a chave só cala o que sabe que é rede social. No webhook só a origem da PRÓPRIA mensagem decide (sem `origin` = WhatsApp, responde; turnos do modo widget e de cartão adiado também não trazem origem e ficam fora). Só a escada, a reativação e a cutucada, que não têm mensagem na mão, leem a última origem do cartão nos traces (a cutucada olha também a conversa do Kommo); sem nenhuma origem registrada seguem como WhatsApp. NÃO cala o que sai por outro motivo: lembretes e confirmação de consulta, cobrança do sinal Pix e cartão de chegada (só existem para quem já marcou) e tudo o que os robôs do próprio Kommo mandam. Turno aberto pela Ponte («Passar para a Sofia») passa: a equipe mandou a Sofia falar. Desligar a chave devolve a conversa à escada e à reativação (a chave só pula, não grava nada na conversa). Não confundir com «ig_enabled» da unidade (Instagram direto, outro canal). Em "só no papel" o webhook registra no histórico que calaria, mas responde; os envios por iniciativa própria seguem como hoje.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/sofia-so-whatsapp.ts',
  },
  {
    id: 'confirmacao-adiada',
    chave: 'CONFIRMACAO_ADIADA_SLUGS',
    nome: 'A Sofia não marca quem adiou a confirmação',
    resumo: 'Paciente diz «te confirmo mais tarde»: a Sofia não marca a consulta.',
    oQueFaz:
      'Quando a fala do paciente neste turno adia a confirmação do horário ("te confirmo mais tarde", "te confirmo na parte da tarde", "vou ver e te aviso", "depois te falo"), a ferramenta agendar_consulta recusa e o modelo responde sem marcar nem dizer "confirmado": tudo bem, é só avisar quando puder. Origem: Salto, lead 5032777, 25/11/2026 — "Te confirmo na parte da tarde." virou "✅ Agendamento confirmado".',
    pegadinha:
      'NASCE DESLIGADA e a primeira passada deve ser «Só no papel»: o histórico da execução mostra «agendar_consulta teria recusado — o paciente adiou a confirmação» e a consulta é marcada como sempre; confira os casos antes de ligar. Na dúvida MARCA: quem diz sim, confirmo, confirmado, fechado, pode ser, pode marcar, paguei ou mandou comprovante nunca é travado, e a última mensagem do turno decide («Vou ver com meu marido» seguido de «Confirmado!» marca). Lê UMA mensagem por vez (não atravessa a quebra de linha). Não adia: «vou confirmar» sem um quando, «confirmar» o Pix/pagamento/sinal/comprovante/endereço, «te confirmo amanhã às 15h» (é escolha de horário), «te aviso se…», «te falo o nome…». Áudio sem transcrição não é avaliado. Só vale para marcar consulta nova (`remarcar_consulta` não passa por aqui).',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/confirmacao-adiada.ts',
  },
  {
    id: 'validar-antes-de-enviar',
    chave: 'VALIDAR_ANTES_DE_ENVIAR_SLUGS',
    nome: 'Conferir a resposta da Sofia contra o que de fato aconteceu antes de enviar',
    resumo: 'Antes de enviar, confere horário, valor e endereço da Sofia e pede para refazer uma vez; na 2ª falha, a resposta sai.',
    oQueFaz:
      'Um passo a mais entre a resposta da IA e o envio: confere a resposta contra o ESTADO do turno (a consulta foi mesmo marcada? o horário citado veio da agenda?) e contra o cadastro da unidade (todo valor em R$, endereço e link de mapa citados constam nas fontes? o sinal é o valor certo?). Resposta que cita o que não existe volta UMA vez à IA com a instrução do que corrigir, antes de ir ao paciente. Convênio citado e «sem pergunta/próximo passo» só são REGISTRADOS (a unidade não tem lista de convênios; a trava de pergunta final já refaz a resposta).',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel»: o histórico da execução mostra «🧪 validar teria barrado: <motivo>» e a resposta sai como sempre (as travas por regex continuam agindo, nenhuma foi tirada). Em «ligado» a volta custa uma chamada a mais ao modelo e no máximo UMA por turno; se a 2ª também for barrada, sai e fica no rastro. Só olha respostas do modelo (teto de gasto, queda da IA, texto fixo do código e passe de alerta não passam por aqui). Com a chave em seco/ligado as ferramentas agendar/remarcar/consultar_horarios/gerar_sinal gravam fatos no estado do thread (campo opcional: thread antigo segue igual). Valor em R$ só vale se estiver nas fontes da unidade, no que o paciente disse ou no que uma ferramenta devolveu.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/validar-resposta.ts',
  },
  {
    id: 'resposta-estruturada',
    chave: 'RESPOSTA_ESTRUTURADA_SLUGS',
    nome: 'A Sofia encerra o turno por uma ferramenta «responder» (o paciente lê só o campo mensagem)',
    resumo: 'Por dentro: a Sofia tenta entregar ao paciente só o texto final, sem raciocínio nem «vou consultar a agenda».',
    oQueFaz:
      'A Sofia passa a terminar cada turno chamando a ferramenta `responder` (campos: mensagem, perguntaFinal, afirmaMarcacao, horarioCitado, pacientePediuPessoa, passaAEquipe). O que o paciente lê sai SÓ de `mensagem`: raciocínio, «vou consultar a agenda» e qualquer texto fora dela nunca chegam a ele. A resposta passa por todas as travas de sempre, e com a chave «Conferir a resposta antes de enviar» ligada os campos declarados são conferidos contra o que as ferramentas fizeram (disse que marcou sem marcar, citou horário que a agenda não deu, passou à equipe sem pausar).',
    pegadinha:
      'PILOTO EM UMA UNIDADE; NÃO TEM «SÓ NO PAPEL» (com a ferramenta oferecida o texto do paciente passa a vir dela). Nasce DESLIGADA. Ligar muda a lista de ferramentas dessa unidade: o cache do prompt da Anthropic (as ferramentas vêm antes do prompt) é regravado UMA vez nela; as outras unidades não mudam (a ferramenta só entra com a chave ligada). O modelo NÃO é obrigado a chamar `responder` (sem tool_choice forçado): se escrever texto puro, vale o texto e o histórico da execução mostra «respondeu em texto puro» — a taxa de adoção é o que se mede no piloto. `responder` junto de outra ferramenta é recusada (a resposta só vale depois de ver o resultado delas). Desligar volta a tudo como era.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/responder-tool.ts',
  },
  {
    id: 'ia-barata-na-frente',
    chave: 'IA_BARATA_NA_FRENTE_SLUGS',
    nome: 'IA mais barata na frente, IA de hoje na agenda (piloto: Araguaína no Kommo, Parauapebas no CRM)',
    resumo: 'Uma IA menor e mais barata conversa com o paciente; a IA de hoje assume quando é hora de agenda ou cadastro.',
    oQueFaz:
      'O Haiku 5.5 com raciocínio (irmã menor da IA de hoje, mesma chave da Anthropic) responde primeiro, com as mesmas ferramentas e regras e uma ferramenta a mais, `chamar_especialista`. Se ele pede qualquer ferramenta fora da lista do que pode fazer sozinho (responder, registrar campo, título, etiqueta, etapa, tarefa, resumo, valor, responsável, modelos) — ou seja agenda, cadastro, pausar/passar à equipe, fechar, mover de funil, marcar não paciente — ou pede ajuda, ou responde vazio, ou responde vazio/longo demais, ou falha/demora mais de 15 s, a resposta DAQUELA volta é descartada (nenhuma ferramenta dela roda) e o modelo da unidade (Sonnet) refaz a volta e fica com o resto do turno; o que a frente já fez em voltas anteriores do mesmo turno com ferramenta da lista (campo, etiqueta, etapa, tarefa) já rodou e fica. O prazo do Sonnet desconta o tempo que a frente gastou (os dois juntos cabem no prazo de hoje). Cada turno deixa no histórico da execução «🪶 IA da frente respondeu» ou «⬆️ IA da frente passou o turno… — motivo», e o gasto de cada modelo fica separado em llm_calls.',
    pegadinha:
      'DOIS CAMINHOS, CADA UM COM A SUA LISTA FECHADA NO CÓDIGO: a linha de Araguaína liga a frente SÓ no Kommo (como desde 11/12) e a de Parauapebas liga SÓ no CRM (Atende/Chatwoot; a Sofia que responde o paciente, não a assistente da atendente nem o playground). No CRM as ferramentas agem de verdade: a frente decide ANTES de qualquer ferramenta rodar, e agenda, cadastro, Pix, pausar, cancelar e remarcar sobem ao modelo da unidade; além da lista do Kommo, o CRM deixa a frente registrar a qualificação. No CRM os passos «🪶/⬆️» vão ao log do servidor (não há trace de banco) e cada chamada fica em llm_calls por modelo; a continuação do «um cérebro» não usa a frente; o aquecedor do cache ainda não cobre o CRM. SEM «só no papel»: não dá para medir sem pagar as duas chamadas. Nasce DESLIGADA; desligada nada muda (nem ferramenta nem prompt). Ligada: o histórico da conversa passa a guardar o raciocínio do Haiku e, por isso, tudo que vai ao Sonnet em Araguaína sai sem esses blocos — com a chave ligada OU desligada (o histórico fica depois de desligar). A frente só liga se o modelo da unidade não pensa (claude-sonnet-5 hoje) (ou no Sonnet 5.5 com a chave `ia-barata-frente-sonnet-55`, obrigatória também nas unidades novas). Contar nos 3 dias quantas vezes o Haiku moveu etapa. As correções do código depois da resposta (refazer pergunta, reserva sem marcar, reescrita) continuam saindo pelo Sonnet. Medir em 3 dias: agendamentos, % de turnos que sobem, custo por conversa e reclamação da clínica. Resposta cortada no limite de tokens e chamada de ferramenta malformada também sobem.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/ia-barata-na-frente.ts',
    soNasUnidades: ['doutor-hernia-araguaina', 'doutor-hernia-imperatriz', 'doutor-hernia-parauapebas', 'doutor-hernia-maraba', 'doutor-hernia-acailandia', 'doutor-hernia-rioverde', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-porto', 'doutor-hernia-bebedouro', 'doutor-hernia-boa-vista', 'doutor-hernia-boituva', 'doutor-hernia-olimpia', 'doutor-hernia-recife', 'doutor-hernia-salto', 'doutor-hernia-serra', 'doutor-hernia-tatui'],
  },
  {
    id: 'ia-barata-frente-sonnet-55',
    chave: 'IA_BARATA_FRENTE_SONNET55_SLUGS',
    nome: 'IA barata na frente também com o Sonnet 5.5 (troca de janeiro)',
    resumo: 'Deixa a IA mais barata continuar na frente quando a IA principal da unidade passar para a versão nova (Sonnet 5.5).',
    oQueFaz: 'A frente continua valendo com a unidade no Sonnet 5.5 (sem a chave, o 5.5 a desliga) e passa a poder ser ligada nas unidades que não a tinham. Pede à frente a qualificação (vai à Meta) e, no Kommo, o sistema grava no fim do turno o que ficou vazio: Quente só se marcou ou aceitou horário; Morno se conversou e contou a queixa.',
    pegadinha: 'Só a partir de 01/01/2027. Não liga a frente nem troca modelo. Ligar 1 minuto antes de trocar o modelo; para voltar ao Sonnet 5, DEIXAR ligada. Imperatriz passa a ter a frente no CRM. As unidades novas exigem esta chave.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/ia-barata-na-frente.ts',
    soNasUnidades: ['doutor-hernia-araguaina', 'doutor-hernia-imperatriz', 'doutor-hernia-parauapebas', 'doutor-hernia-maraba', 'doutor-hernia-acailandia', 'doutor-hernia-rioverde', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-porto', 'doutor-hernia-bebedouro', 'doutor-hernia-boa-vista', 'doutor-hernia-boituva', 'doutor-hernia-olimpia', 'doutor-hernia-recife', 'doutor-hernia-salto', 'doutor-hernia-serra', 'doutor-hernia-tatui'],
  },
  {
    id: 'ia-barata-frente-luna',
    chave: 'IA_BARATA_FRENTE_LUNA_SLUGS',
    nome: 'IA da frente = Luna, da OpenAI (teste de 2 semanas, no lugar do Haiku)',
    resumo: 'Na unidade com a IA mais barata na frente, quem conversa primeiro é a Luna, da OpenAI, em vez do Haiku.',
    oQueFaz:
      'Só muda QUAL modelo atende na frente (chave `ia-barata-na-frente`, caminho do Kommo): gpt-5.6-luna, com raciocínio baixo, pela chave OPENAI_API_KEY do serviço. Tudo o mais é igual ao Haiku: as mesmas ferramentas, a mesma nota, a mesma lista do que pode fazer sozinha e as mesmas regras de subir ao modelo da unidade (agenda, cadastro, passar à equipe, erro, demora > 15 s, resposta vazia/longa/cortada). O histórico vai à OpenAI sem os blocos que só a Anthropic entende (cache_control, tool_use, raciocínio), e as ferramentas sem o formato «strict» da Anthropic. Cada chamada fica em llm_calls com provider `openai` e model `gpt-5.6-luna`, custo pelo preço da Luna (leitura de cache 0,1×). Os passos «🪶/⬆️ IA da frente (gpt-5.6-luna)» ficam no histórico da execução.',
    pegadinha:
      'Só vale com `ia-barata-na-frente` LIGADA e nas unidades do piloto do Kommo (Araguaína, Imperatriz); o CRM segue no Haiku. Sem OPENAI_API_KEY no serviço, ou ligada junto com `ia-barata-frente-deepseek`, a frente fica no Haiku e o log avisa uma vez. O aquecedor do cache não aquece a Luna (o cache da OpenAI é automático, por prefixo, com chave por unidade); a unidade segue aquecida como sempre. Desligar = volta ao Haiku na hora (até 30 s), sem mexer na frente. Teste de 2 semanas pedido pelo João em 14/12/2026 (Imperatriz).',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/ia-barata-na-frente.ts',
    soNasUnidades: ['doutor-hernia-araguaina', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-acailandia', 'doutor-hernia-rioverde', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-porto'],
  },
  {
    id: 'ia-barata-frente-deepseek',
    chave: 'IA_BARATA_FRENTE_DEEPSEEK_SLUGS',
    nome: 'IA da frente = DeepSeek, pelo OpenRouter com retenção zero (pronta, NÃO ligar sem o João)',
    resumo: 'Na unidade com a IA mais barata na frente, quem conversa primeiro é a DeepSeek em vez do Haiku (só o João liga).',
    oQueFaz:
      'Só muda QUAL modelo atende na frente (chave `ia-barata-na-frente`, caminho do Kommo): deepseek/deepseek-v4.1-flash-1017 pelo OpenRouter, com raciocínio baixo. TODA chamada leva no corpo provider {zdr: true, data_collection: «deny»} (só servidores com retenção zero e sem uso para treino). O resto é igual ao Haiku (ferramentas, nota, lista do que pode sozinha, regras de subir). llm_calls com provider `openrouter`, custo pelo preço do DeepSeek.',
    pegadinha:
      'DECISÃO DO JOÃO PENDENTE: fornecedor chinês e dado de saúde — não ligar sem o sim dele. Precisa de OPENROUTER_API_KEY no serviço: sem ela a frente fica no Haiku e o log avisa uma vez. Ligada junto com `ia-barata-frente-luna` = Haiku. Só nas unidades do piloto do Kommo.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/ia-barata-na-frente.ts',
    soNasUnidades: ['doutor-hernia-araguaina', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-acailandia', 'doutor-hernia-rioverde', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-porto'],
  },
  {
    id: 'etapa-no-estado',
    chave: 'ETAPA_NO_ESTADO_SLUGS',
    nome: 'A Sofia sabe em que etapa a conversa está (calculada pelo código) e não oferece horário vencido',
    resumo: 'A Sofia sabe a fase da conversa e tenta não citar dia ou horário sem consultar a agenda; só marca com a agenda atual.',
    oQueFaz:
      'Antes de cada resposta um passo SEM modelo calcula a etapa do atendimento (acolher, qualificar, oferecer, confirmar, pagar, agendado, paciente, pós-consulta) a partir do cartão, da consulta da franquia e do que as ferramentas provaram, e grava no estado do thread. O fim do prompt ganha um bloco curto da etapa e duas trocas de exemplo (escolhidas por regra fixa, sem busca por semelhança). Consequências: a Sofia não escreve dia/horário sem ter consultado a agenda; se o paciente volta mais de 12 horas depois, os horários da consulta antiga não valem e ela consulta de novo; agendar_consulta só marca com a agenda fresca e o aceite do paciente. Com «Conferir a resposta antes de enviar» ligada, citar horário que só existe numa consulta vencida volta ao agente uma vez.',
    pegadinha:
      'SEM «só no papel»: nasce DESLIGADA e vale na hora em que liga (desligar volta ao de antes em até 30 s). O bloco e os exemplos entram só no FIM do prompt (o prefixo cacheado e a lista de ferramentas não mudam). O passo «🧭 etapa: X (motivo)» aparece no histórico de toda execução, e «🧭 agendar_consulta recusado pela etapa» quando a trava age: é o que se vigia nas primeiras horas (taxa de «Consulta marcada» da unidade contra a semana anterior). Thread antigo segue igual (os campos novos são opcionais; sem carimbo da consulta a idade é desconhecida e nada vence). A recusa de agendar é a mesma de quem adia a confirmação: a Sofia corrige na própria volta.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/etapa-da-conversa.ts',
  },
  {
    id: 'erro-passa-a-equipe',
    chave: 'ERRO_PASSA_A_EQUIPE_SLUGS',
    nome: 'Se a IA cair, a conversa vai para a equipe (em vez de pedir ao paciente que repita)',
    resumo: 'Se a Sofia cair, o cartão é pausado e passa à equipe sem tarefa nem aviso a ela, em vez de pedir ao paciente que repita.',
    oQueFaz:
      'Quando o modelo de IA não responde (o principal e as reservas falharam), hoje o paciente recebe «tive uma instabilidade rapidinha… pode mandar de novo?» e a Sofia segue ligada no cartão, sem ninguém avisado. Com a chave ligada a IA é pausada no cartão pelo mesmo caminho do handoff (campo de pausa, «Motivo do handoff» = «IA não soube», carimbo de handoff e reativação) e o paciente recebe a frase de passagem («vou te passar agora pra uma pessoa da equipe…»). Medido em produção (25/11 a 02/12/2026): 120 turnos em 19.461 (0,6 %).',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel»: o histórico da execução mostra «🧪 erro-passa-a-equipe (só no papel): … teria passado à equipe» e o paciente recebe o texto de sempre, sem pausar nada. ATENÇÃO: pausar a IA SEM sinal de alerta NÃO cria tarefa nem nota no cartão — a equipe só vê o cartão pausado e o «Motivo do handoff» = «IA não soube» (o vigia da rede conta as passagens por falha). COM a chave `handoff-calado` TAMBÉM ligada (hoje só Salto): a IA é pausada do mesmo jeito, mas a frase de passagem NÃO vai ao paciente (a trava de antes de enviar a segura) e o cartão recebe uma NOTA dizendo que a IA não conseguiu responder e que o paciente está sem resposta e sem aviso — sem tarefa (o handoff calado comum também não cria). Se a nota não puder ser gravada, a frase sai (senão ninguém ficaria sabendo). Exceção de sempre do handoff calado: turno que marcou/remarcou/cancelou consulta antes da queda NÃO cala — a frase sai e não há nota. O paciente fica sem NADA até alguém responder: quem acompanha Salto precisa ver essa nota — e a nota não toca o celular de ninguém. ORDEM PARA LIGAR com `handoff-calado`: primeiro `erro-passa-a-equipe-avisa-grupo` (o alerta no grupo de WhatsApp da recepção, com destino e instância conferidos), só depois esta chave; ligar a passagem calada sem o alerta deixa o paciente sem NADA e a recepção sem aviso. Só vale nos caminhos do Kommo (webhook e Salesbot), como o handoff calado; sinal de alerta nunca é calado. Com `handoff-calado` desligada nada mudou: a frase sai e não há nota. Só troca o texto SE a pausa pegou (unidade sem campo de pausa ou com pausar_ia desligada segue com o texto de sempre) e nunca por cima de quem a equipe já atende (caixinha de pausa lida antes). Sinal de alerta segue pelo caminho próprio (a frase do passe vale, mesmo se a pausa do alerta falhar; não pausa duas vezes). A saída por EXCEÇÃO no nó (rara: 0 em 7 dias) só vale com a chave LIGADA; em «só no papel» só a queda do modelo é observada.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/passa-a-equipe-por-falha.ts',
  },
  {
    id: 'erro-passa-a-equipe-avisa-grupo',
    chave: 'ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS',
    nome: 'Se a IA não responder e a passagem for calada, avisar o grupo de WhatsApp da recepção',
    resumo: 'Quando a Sofia cai e a passagem à equipe é calada, a recepção recebe aviso no grupo, se a unidade tiver grupo.',
    oQueFaz:
      'Com «Se a IA cair, a conversa vai para a equipe» e «Handoff calado» ligados (hoje só Salto), o paciente fica sem resposta e a equipe só tem uma NOTA no cartão, que não toca o celular de ninguém. Esta chave manda UMA mensagem curta ao grupo de WhatsApp da recepção da unidade: «🔔 Paciente aguardando a equipe — nome do cartão — a Sofia passou esta conversa para vocês às HH:MM, o paciente ainda não teve resposta — link do cartão».',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel»: a tela «Só no papel» mostra «mandaria» com o texto pronto e nada sai. O «só no papel» também registra quando «Se a IA cair…» está só no papel (a queda de verdade, sem pausar nada), para ver volume e texto ANTES de ligar a passagem. ORDEM PARA LIGAR EM SALTO: esta chave PRIMEIRO (ou junto), depois «Se a IA cair…» — ligar a passagem sem esta chave deixa o paciente sem resposta e a recepção sem toque. USA o mesmo grupo e a mesma instância do «Aviso à recepção quando a Sofia mexe com agendamento» (AVISO_CLINICA_AGENDAMENTO_DESTINOS, JSON slug → grupo, e AVISO_CLINICA_AGENDAMENTO_EVOLUTION_* ou EVOLUTION_ALERT_*): unidade sem destino ali não recebe (diz no log, uma vez). Confirme com a clínica que é mesmo o grupo das secretárias. Só MANDA na passagem CALADA por falha da IA (a mesma que grava a nota «a IA não conseguiu responder»); sem «Handoff calado», em turno que marcou consulta ou com sinal de alerta não manda nem registra. Com a passagem só no papel esta chave NUNCA manda mensagem: só registra «mandaria» na tela, e esse número é um TETO (conta também quedas em que a equipe já atendia ou a pausa não pegaria). No máximo 1 alerta por cartão a cada 2 h (a reativação da IA, 30 min depois, pode cair na mesma falha; a janela vale entre reinícios, pela marca no banco); envio recusado pela Evolution não gasta a janela e deixa a marca pendente: o vigia de 15 min reenvia (até 6 vezes e até 2 h depois da passagem) SÓ SE ninguém respondeu o paciente depois da passagem (qualquer mensagem de saída na conversa do Kommo, da equipe, da Sofia ou de robô, encerra — mesmo que o paciente tenha escrito de novo) e o grupo não foi tocado por este cartão depois dela (por outro alerta desta chave ou pelo «Paciente aguardando resposta» de 15 min, `alerta-sem-resposta-grupo`); se não conseguir ler a conversa, espera a próxima varredura; fora disso desiste e registra o motivo (`desistido`; com o vigia parado por mais de 24 h o pendente só fica como está); sem resposta (pode ter saído) não repete. Só nome do cartão (primeiro nome; «paciente (sem nome)» se for número ou «Lead #»), hora da passagem no fuso da unidade e link — sem telefone, sem fala do paciente e sem dizer que foi falha técnica. Não espera o envio: o turno e a nota no cartão seguem iguais se o WhatsApp falhar. Só vale nos caminhos do Kommo (webhook e Salesbot), como o handoff calado. Sem teto por unidade: numa queda longa do modelo, cada cartão novo gera um alerta (cada um é um paciente sem resposta de verdade). Cada passagem (cartão + janela de 2 h) deixa UMA marca «AVISO À RECEPÇÃO · paciente aguardando a equipe» no histórico de execuções da unidade (id `aviso-falha-grupo:…`, origem `erro-passa-a-equipe-avisa-grupo`; o reenvio e uma queda nova na mesma janela reusam a mesma marca); quantos SAÍRAM é só o que tem estado `enviado` (as `incerto` são «talvez», `pendente` e `desistido` não saíram). Contar marcas sem olhar o estado infla o número. O texto mora numa constante só (MODELO_DO_ALERTA).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/erro-passa-a-equipe-aviso.ts',
  },
  {
    id: 'convite-whatsapp',
    chave: 'CONVITE_WHATSAPP_SLUGS',
    nome: 'Convite ao WhatsApp: quem escreve no Instagram/Facebook recebe UM convite com o link da clínica',
    resumo: 'Quem escreve direto pelo Instagram ou Messenger pode receber um convite com o link do WhatsApp; de novo, só após 7 dias.',
    oQueFaz:
      'Quando um lead escreve DIRETO (Direct do Instagram ou Messenger do Facebook), um robô (não é a Sofia) responde uma vez: «Oi! Aqui é da Doutor Hérnia <cidade>. Para te atender mais rápido e já ver os horários, continue pelo nosso WhatsApp» + o link wa.me da clínica. O link já leva o texto «Olá! Vim pelo Instagram e quero saber mais.» — com a frase cadastrada em «origem por texto pronto» (contém: sim), o lead que chega ao WhatsApp já vem com a origem certa. No Kommo o convite sai pelo mesmo Salesbot da Sofia; no CRM (Chatwoot), pela API como mensagem do robô. Uma vez por conversa; de novo só depois de 7 dias. Onde está LIGADO e a unidade tem número e Salesbot, a Sofia não fala no Instagram/Facebook COM O LEAD QUE RECEBEU O CONVITE — nem a escada de follow-up, a reativação e a cutucada (não falam os dois).',
    pegadinha:
      'NUNCA convida: comentário em post (só mensagem direta), lead que JÁ conversa com a Sofia (ela respondeu nos últimos 7 dias — ligar a chave no meio de uma conversa não a cala), unidade fora da Kommo (CHATWOOT_KOMMO_CORTADO_SLUGS: quem convida é o CRM), unidade em pausa, «Pausar IA» marcado ou pausa do lead, cartão em etapa onde a Sofia não fala, conversa em que a EQUIPE já respondeu (a fala do robô e a resposta automática do celular não contam), paciente em tratamento (cartão vinculado à franquia, ou telefone com tratamento ativo, sessão futura ou avaliação recente) — contato de Instagram quase nunca tem telefone e paciente nunca é achado por nome. FALHA FECHADA: leitura que não deu = não convida. O número é o da unidade (ig_whatsapp_number / fb_whatsapp_number); unidade SEM número não convida e a Sofia continua falando por lá. Precisa de Salesbot + campo de resposta (sem eles o envio viraria nota no cartão e a Sofia continua falando); modo «bypass» não serve (cortaria o link). Se o envio falhar de modo que se SABE que nada saiu (virou nota), a marca é devolvida e o robô tenta de novo na próxima mensagem do lead, depois de 30 min; se der erro sem saber, a marca fica (melhor um convite perdido que dois). Em "só no papel" decide tudo e registra «mandaria convite» (ou o motivo de não mandar) na tela, sem enviar nada e sem gastar a marca de «uma vez». Ligar a chave NÃO liga o rastreio de origem: para marcar a origem, cadastre a frase «Vim pelo Instagram e quero saber mais» (e a do Facebook) em «origem por texto pronto» da unidade, com a opção correspondente no ⚑ Origem da conta.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/convite-whatsapp.ts',
  },
  {
    id: 'calar-cliente-do-escritorio',
    chave: 'CALAR_CLIENTE_ESCRITORIO_SLUGS',
    nome: 'IA calada para quem já é cliente do escritório',
    resumo: 'Quem já é cliente do escritório fica sem resposta do robô e ganha uma nota; na dúvida, o robô também se cala.',
    oQueFaz:
      'Antes de responder, confere se a PESSOA (todos os cartões dos contatos do lead) já é cliente: tem cartão num funil ou etapa de cliente, pela mesma regra do disparo (DISPARO_REGRA_CLIENTE). Também confere os cartões de OUTROS contatos com o mesmo telefone (contato duplicado criado pelo WhatsApp). Se for cliente, a IA não responde e deixa uma nota no cartão, 1 vez por dia.',
    pegadinha:
      'Precisa da regra DISPARO_REGRA_CLIENTE da unidade no servidor. FALHA FECHADA: só segue quem a conferência prova que NÃO é cliente; Kommo que falha (429, rede), telefone ilegível, busca incompleta, banco fora (com a regra no servidor) e regra ausente deixam a IA CALADA, sem nota (só cliente de verdade ganha nota). Complementa, não substitui, a lista de etapas permitidas. Em "só no papel" decide e registra no histórico da execução, sem calar e sem nota.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/cliente-do-escritorio.ts',
  },
  {
    id: 'pausa-equipe',
    chave: 'PAUSA_EQUIPE_SLUGS',
    nome: 'A equipe falou, a Sofia para',
    resumo: 'Quando a equipe escreve, a Sofia para; quando ela volta depende da regra «A equipe entrou» da clínica.',
    oQueFaz:
      'Quando alguém da equipe escreve para o paciente — pelo Kommo, pelo app do Kommo ou pelo celular da clínica (WhatsApp Business ou WhatsApp Lite) — a Sofia não responde por cima: marca "Pausar IA" no cartão e a conversa fica com a equipe. QUANDO ELA VOLTA é escolha da clínica (regras «A equipe entrou», 15/12/2026): no PADRÃO da rede a Sofia fica desligada até alguém desmarcar, e volta sozinha só se o paciente clicar num anúncio novo; com a regra de 24 h ela volta sozinha após 24 h sem mensagem da equipe; com as duas desligadas (como era antes; Caxias e Petrópolis) volta quando passa 1 h sem mensagem da equipe (PAUSA_EQUIPE_VOLTA_MIN, em minutos, padrão 60). Ao voltar por tempo: desmarca "Pausar IA", deixa uma nota no cartão e só volta a responder quando o paciente escrever — não puxa conversa. Se a equipe escrever enquanto a Sofia ainda está pensando, a resposta dela é descartada e vira nota no cartão.',
    pegadinha:
      'Quem decide é a conversa oficial do Kommo (a mesma que a Sofia lê): o webhook do Kommo não avisa as mensagens que saem. Só pausa a fala da equipe que veio DEPOIS da última mensagem da Sofia e nas últimas 24 h. Exceção: se a última fala é do app WhatsApp Lite, só pausa por 1 h (PAUSA_EQUIPE_VOLTA_MIN, a mesma da volta), porque a volta já teria soltado a conversa e não responde a mensagem que ficou; se a cutucada falou depois da equipe, vale 24 h a partir dela para qualquer app. Não pausa por robô (Salesbot, régua, transmissão) nem pela resposta automática do celular da clínica: no WhatsApp Business é o texto longo que sai até 20 s depois da mensagem do paciente (e, se o texto é de MODELO do app — saudação "…é especializada no tratamento…" ou ausência "horário de atendimento é…" —, até 2 min depois: 09/12, Balsas e Rio Verde); no WhatsApp Lite é o texto de ausência/saudação ("Agradecemos o seu contato!…", "Nosso atendimento é de…", e o modelo de saudação de Olímpia, que só vale com "Bem vindo (a)" E "Somos especializados no tratamento" juntos — "Seja bem-vindo(a)" sozinho é a secretária assumindo e pausa) e o aviso do sistema, sem regra de tempo (ela escondia fala humana rápida). Texto de modelo que chega minutos depois, áudio, texto curto e texto comum continuam sendo fala da equipe. LIMITES (o código faz isto): (1) no Business, pessoa que escreve texto de 120+ caracteres com "somos/é especializado(a) no tratamento", "nosso atendimento é de", "agradecemos o seu contato", "fora do (nosso) horário" ou "horário de atendimento é", de 5 s antes a 2 min depois de uma mensagem do paciente, NÃO pausa a Sofia; (2) no Lite, pessoa que escreve "bem-vindo(a)" E "somos especializados no tratamento" no mesmo texto (sem anexo), a qualquer hora, NÃO pausa; "bem-vindo(a)" sozinho pausa. NÃO tratado como automático (não dá para provar quem escreve): textos de abertura/retomada que saem pelo login "Doutor Digital" (Rio Verde, Canaã) e a retomada "Passando aqui de novo…" assinada pelo Lite (Olímpia) — os mesmos textos aparecem também assinados pelo WhatsApp Business, isto é, também são usados por gente. O robô de Retomada que sai assinado pelo Lite é tratado como robô. A volta em 1 h vale SÓ para a pausa que esta automação fez (fica registrada): a caixinha marcada por gente, a pausa com data do widget, a pausa da unidade e a pausa da própria Sofia (`pausar_ia`) nunca são desmarcadas por ela; se alguém mexer na caixinha depois, a volta automática sai de cena. Só volta se a Sofia atende na etapa do cartão (as mesmas etapas permitidas e regras globais de antes de responder; em GANHO/ALTA a pausa continua). A volta olha a última fala HUMANA (saudação/ausência do celular da clínica não contam) e é a mesma chave: em "só no papel" a lista mostra "gravaria Pausar IA (volta)"; desligada, não faz nada. Para devolver à Sofia antes disso, desmarque "Pausar IA": a fala de antes não pausa de novo; uma fala nova da equipe pausa outra vez. Em Parauapebas e Imperatriz o token não lê as conversas (403) e nada muda. Nasce em "só no papel" na rede toda: a lista mostra "gravaria Pausar IA" onde pausaria. Mesmo desligada, duas travas já valem: antes de enviar, a Sofia confere se marcaram "Pausar IA", pausaram pelo widget ou pausaram a unidade enquanto ela pensava; e a reativação de 30 min não religa quem a equipe já atendeu (inclusive pelo celular).',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/pausa-equipe.ts',
  },
  {
    id: 'equipe-entrou-fica',
    chave: 'EQUIPE_ENTROU_FICA_SLUGS',
    nome: 'A equipe entrou: a Sofia fica desligada',
    resumo: 'Depois que a equipe entra na conversa, a Sofia só volta se alguém devolver ou se o paciente clicar num anúncio novo.',
    oQueFaz:
      'Regra da Dra. Luana (Salto e Tatuí, fechada em 10/12/2026), agora o PADRÃO da rede (Kommo). (1) A equipe falou com o paciente (Kommo, app ou celular da clínica): a Sofia fica desligada naquela conversa até ALGUÉM desmarcar «Pausar IA» — acaba a volta automática de 1 h da automação «A equipe falou, a Sofia para», e a fala da equipe deixa de «vencer» em 24 h (vale 90 dias; só uma resposta de verdade da Sofia a devolve a ela — follow-up, lembrete e confirmação de véspera não). (2) O paciente volta por um CLIQUE NOVO em anúncio, depois da marcação: a Sofia desmarca «Pausar IA», deixa uma nota no cartão e responde com a saudação. (3) O paciente volta SEM anúncio: nada muda, segue com a equipe. O clique novo SÓ solta a pausa de «equipe entrou» (a que a automação da equipe registrou, ou a que uma PESSOA marcou na mão); pausa de alerta, de exame, de tratamento ou de passagem da Sofia à equipe nunca é solta por anúncio. Antes de desmarcar, o cartão é lido: com 🔴 PRIORIDADE, etapa em que a Sofia não atende, pausa com data, equipe que falou depois do clique ou paciente que o cartão já mostra como paciente, nada é solto (e nenhuma nota diz que a Sofia responde). No CRM novo (Chatwoot) a regra é a mesma: a conversa RESOLVIDA deixa de devolver à Sofia (só o botão «Devolver para a Sofia», ou o anúncio novo; paciente em tratamento nunca volta por anúncio) e a nota «IA pausada» diz isso. Esta regra é a escolha PADRÃO; as outras duas são: «A Sofia volta sozinha 24 h depois da última fala da equipe» (ligue a outra chave) e «como era antes» (desligue as duas: volta em 1 h).',
    pegadinha:
      'ESCOLHA UMA por clínica: se as duas chaves estiverem ligadas, vale a de 24 h. As duas desligadas = o comportamento de antes (volta em 1 h). Caxias e Petrópolis ficam FORA (o código recusa). Só vale onde a automação «A equipe falou, a Sofia para» está LIGADA (é ela quem pausa quando a equipe fala); onde ela está em «só no papel» ou desligada, só vale o clique novo sobre uma caixinha que uma pessoa marcou. O CLIQUE NOVO é lido do rastreio do n8n: um clique de anúncio gravado no cartão mais de 30 s DEPOIS de a caixinha ser marcada (ou da fala da equipe), pois o n8n grava a linha até ~20 s depois da mensagem. Clínica sem rastreio no n8n (Tatuí, Boa Vista e Olímpia hoje não têm linhas) NUNCA vê clique novo e a conversa fica com a equipe até alguém desmarcar; rastreio fora do ar = a conversa fica com a equipe (lado seguro). A passagem da Sofia à equipe («IA Pausada» pelo sistema) NÃO é solta por clique: só a pausa de «equipe entrou». NO CRM a volta por anúncio só existe nas caixas em que o robô `chatwoot-origem` roda (é ele que lê o `referral` do anúncio): a caixa do Evolution (QR, sem `referral`) nunca vê anúncio novo. A reativação de 30 min do handoff (`reactivation_enabled` da unidade, decisão do João) convive com esta regra: ela só age quando a equipe NÃO falou depois do handoff. A fala da equipe só é vista nas últimas 40 mensagens da conversa e até 90 dias atrás. Ao DESLIGAR esta regra numa clínica, as pausas de «equipe entrou» registradas nos últimos 14 dias voltam na próxima varredura (5 min), como era antes: a Sofia volta a responder essas conversas quando o paciente escrever. Não tem modo «só no papel».',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'todas',
    arquivo: 'src/lib/equipe-entrou.ts',
    foraDasUnidades: UNIDADES_FORA_DA_REGRA_DA_EQUIPE,
  },
  {
    id: 'equipe-entrou-volta-24h',
    chave: 'EQUIPE_ENTROU_VOLTA_24H_SLUGS',
    nome: 'A equipe entrou: a Sofia volta em 24 h',
    resumo: 'Depois que a equipe entra na conversa, a Sofia volta sozinha quando passam 24 horas sem mensagem da equipe.',
    oQueFaz:
      'Alternativa à regra «A equipe entrou: a Sofia fica desligada» para a clínica que prefere que a conversa volte para a Sofia depois de um dia sem a equipe falar. Troca só o prazo da volta automática da automação «A equipe falou, a Sofia para»: em vez de 1 h sem mensagem da equipe, 24 h. Desmarca «Pausar IA», deixa a nota no cartão e só volta a responder quando o paciente escrever. Não tem a volta por anúncio novo.',
    pegadinha:
      'ESCOLHA UMA por clínica: com as duas chaves ligadas vale esta (24 h). Nasce desligada. Só vale onde «A equipe falou, a Sofia para» está LIGADA. No CRM novo (Chatwoot) não existe volta por tempo: lá esta chave vale como «como era antes» (resolver a conversa devolve à Sofia). Caxias e Petrópolis ficam FORA (o código recusa). Não tem modo «só no papel».',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/equipe-entrou.ts',
    foraDasUnidades: UNIDADES_FORA_DA_REGRA_DA_EQUIPE,
  },
  {
    id: 'encerramento-pergunta-motivo',
    chave: 'ENCERRAMENTO_PERGUNTA_MOTIVO_SLUGS',
    nome: 'Paciente adiou: a Sofia pergunta o que pesou',
    resumo: 'Paciente que adia sem marcar recebe da Sofia uma pergunta gentil sobre o que pesou na decisão.',
    oQueFaz:
      'Quando o paciente diz que agora não pode, que vai se organizar ou agradece e encerra SEM consulta marcada, a Sofia não fecha com "claro, sem pressa, fico à disposição": acolhe numa frase e faz UMA pergunta curta e gentil para entender o que o faz esperar (dor, valor, agenda, falar com a família). Se o motivo é com a equipe (valor, convênio, condição de pagamento), oferece chamar a equipe. Pedido da Stefany (Timbó, 10/11/2026).',
    pegadinha:
      'Desligada, vale a regra da rede (21/10, auditoria de Araguaína): resposta curta e calorosa, sem pergunta. Ligada ou não, a Sofia NUNCA oferece horário nessa hora (o corte de horário continua) e quem já tem consulta marcada só recebe a despedida curta. "Tá bom"/"ok" depois de a Sofia já ter encerrado continua sem pergunta. Não tem "só no papel": é texto do prompt.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/paciente-encerrou.ts',
  },
  {
    id: 'hora-no-turno',
    chave: 'HORA_NO_TURNO_SLUGS',
    nome: 'A IA sabe a hora de agora',
    resumo: 'A Sofia passa a saber a hora da clínica e pode cumprimentar pela hora; serve à unidade cujo texto pede isso.',
    oQueFaz:
      'Põe uma linha com o dia e a hora locais da clínica ("Agora: quinta-feira 19/11, 14:44 (horário da clínica).") no bloco do turno, para a Sofia escolher "bom dia / boa tarde / boa noite" e o nome da atendente pelo turno quando o papel da unidade manda. Sem ela a Sofia não tem relógio e chuta.',
    pegadinha:
      'Só serve a unidade cujo papel (Conhecimento > Papel) manda usar a hora: hoje só Tatuí (Sara até 13h29, Cíntia a partir das 13h30). Vai no bloco do turno, DEPOIS do ponto de cache: o prompt cacheado não muda (a hora varia por minuto e derrubaria o cache em toda chamada). Não tem "só no papel": é texto do prompt. A hora é a do turno, não a de quando a conversa começou: a linha avisa a Sofia de manter o nome que já usou. Salto tem o contrário no papel (nunca "bom dia"), então não ligar lá sem reescrever o papel. Ligada em unidade cujo papel não fala de hora, a Sofia pode passar a cumprimentar por hora por conta própria.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/prompt-composer.ts',
  },
  {
    id: 'exame-de-imagem-pausa-alerta',
    chave: 'EXAME_DE_IMAGEM_SLUGS',
    nome: 'Exame de imagem no chat: Sofia pausa e avisa a equipe no grupo',
    resumo: 'Paciente que manda exame de imagem é avisado de que o especialista vai ver; a Sofia para e a equipe é avisada.',
    oQueFaz:
      'Paciente manda foto ou PDF de ressonância, tomografia, raio-X, ultrassom ou o laudo de um desses: a Sofia diz que vai passar o exame para o especialista da equipe e a IA pausa naquele cartão. A equipe recebe a tarefa "ALERTA" no cartão, que o roteador leva ao grupo das SDRs, ou a mensagem direto num grupo próprio de exames, se a unidade tiver. Pedido da dona de Timbó (10/11/2026).',
    pegadinha:
      'A pausa é garantida em código no fim do turno, também fora do horário e com a etapa calada: se a Sofia não marcou "Pausar IA", o sistema marca. Precisa do campo "Pausar IA" configurado na unidade. O aviso não leva o conteúdo do exame (LGPD), só o link do cartão. Um aviso a cada 30 min por cartão (a mesma ressonância chega em várias fotos). Grupo próprio é opcional: EXAME_DE_IMAGEM_GRUPOS (JSON {"slug": "...@g.us"}) + EXAME_DE_IMAGEM_EVOLUTION_URL (…/message/sendText/<instância>); com ele, a tarefa sai sem o prefixo ALERTA, para o aviso não chegar duas vezes. Não é sinal de alerta: sem 🔴 PRIORIDADE nem LIGAR AGORA. Comprovante Pix segue o fluxo dele; foto do corpo, print e pedido médico seguem como hoje.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/exame-de-imagem.ts',
  },
  {
    id: 'sem-pergunta-de-alerta',
    chave: 'SEM_PERGUNTA_DE_ALERTA_SLUGS',
    nome: 'Sofia não pergunta sinal de alerta (força, xixi, fezes)',
    resumo: 'A Sofia não pergunta por perda de força ou controle do xixi e das fezes; se o paciente contar, avisa a equipe.',
    oQueFaz:
      'A Sofia deixa de PERGUNTAR se a perna perdeu força, se o paciente segura o xixi ou as fezes, se a virilha está dormente. Se o paciente CONTAR um desses sinais com clareza, tudo continua: ela para, avisa a equipe, etiqueta 🔴 PRIORIDADE e tarefa LIGAR AGORA. Pedido da dona de Timbó (10/11/2026): "o lead perde o interesse nesse rodeio todo".',
    pegadinha:
      'Só tira a PERGUNTA. Sem ela, a dúvida resolve para o lado seguro: perna que "faltou", "falhou", "bambeou" ou "quase não andei" passa a CONTAR como sinal (a Sofia para e avisa), em vez de virar pergunta. "Travei" de dor e dor que vai para a virilha, sozinhos, não param nem viram pergunta. A rede de segurança em código (sinal-de-alerta.ts, passe-por-sinal.ts) pega só a fala clara e não muda; a fala do dia a dia fica com a Sofia, pelo texto do prompt. Nunca sugerir pronto-socorro segue igual. Não tem "só no papel": é texto do prompt.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/conversa-direta.ts',
  },
  {
    id: 'aprendizados-pela-unidade',
    chave: 'APRENDIZADOS_PELA_UNIDADE_SLUGS',
    nome: 'A unidade ensina a Sofia pela página /aprendizados',
    resumo: 'A equipe escreve numa página o que a Sofia deve fazer diferente e vê a prévia; regra sobre preço ou cura é recusada.',
    oQueFaz:
      'Abre a página https://agente-vps.doutordigitalconsultoria.com/aprendizados/<slug> (código de 6 dígitos da unidade, o mesmo da pausa): quem está na clínica escreve "o que a Sofia deve fazer diferente", vê a resposta da Sofia antes e depois da regra em falas de exemplo (prévia, nada gravado) e salva. A regra entra no bloco de aprendizados do prompt daquela unidade, como as do painel. Cada regra salva ou desligada avisa o João. Pedido da dona de Timbó (11/11/2026).',
    pegadinha:
      'Desligada, a página e as rotas respondem "não encontrada". Travas que a unidade não desliga: regra que cita pronto-socorro ou sinal de alerta é recusada (só o João muda); promessa de cura, valor, desconto, parcelamento, diagnóstico e remédio são recusados, salvo frase que NEGA ("nunca prometa cura"). Até 25 regras ligadas da unidade e 10 prévias por dia (a prévia roda o modelo da clínica e custa). A unidade só desliga as regras que ela mesma escreveu; as do painel aparecem só para leitura. Não tem "só no papel".',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/aprendizados.controller.ts',
  },
  {
    id: 'simulador-fiel',
    chave: 'SIMULADOR_FIEL_SLUGS',
    nome: 'A conversa de teste da página /aprendizados usa a Sofia de verdade (simulador da clínica)',
    resumo: 'A conversa de teste da página de aprendizados usa a Sofia de verdade, com a agenda real só para leitura.',
    oQueFaz:
      'A aba «Conversar com a Sofia» deixa de rodar o laço de teste antigo (agenda fictícia, ferramentas de mentira) e passa a rodar o MESMO grafo do atendimento daquela unidade: as chaves ligadas nela, os guardrails, o validar-antes-de-enviar, a etapa da conversa e as reescritas. A clínica vê o que o paciente receberia (texto final já reescrito, botões, se iria em áudio) e o que a Sofia fez (etapa, ferramentas, reescritas). A agenda é a REAL da unidade, só em leitura: horário que não existe aparece. Nada vai para o Kommo, a franquia, o Asaas, o WhatsApp nem o Telegram.',
    pegadinha:
      'Só vale para unidades com a chave «aprendizados-pela-unidade» ligada; desligada, a aba volta ao teste antigo. Cada resposta de teste custa o mesmo que uma resposta real (a Sofia pode chamar o modelo várias vezes: reescritas, validar) e entra em llm_calls como «simulador:<provedor>»; o teto de respostas por dia da unidade continua valendo. O paciente de teste é sempre novo: a busca de paciente nunca traz um cadastro de verdade. Não cobre o que acontece ANTES do grafo na produção (conversa pausada, horário de expediente, mídia e a transcrição do áudio do paciente; a caixa «Esta fala é um áudio» só liga a regra de responder em áudio, a fala continua sendo o texto digitado). A consulta de horários lê a grade real, mas SEM a conferência com a franquia que o atendimento faz (a sondagem marca e desmarca na franquia, e o teste não pode): pode oferecer um horário que a franquia recusaria ao marcar (o aviso vai na resposta). O custo do teste entra em llm_calls e, portanto, na soma do teto mensal da conta. O áudio é só a marcação: nenhuma voz é gerada. Não tem «só no papel».',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/simulacao/turno.ts',
  },
  {
    id: 'nome-na-hora-de-marcar',
    chave: 'NOME_NA_HORA_DE_MARCAR_SLUGS',
    nome: 'Sofia pede o nome só na hora de marcar',
    resumo: 'A Sofia não pergunta «como posso te chamar?» no começo: pede o nome completo só na hora de marcar.',
    oQueFaz:
      'Nada de "como posso te chamar?" no começo nem no meio da conversa: a Sofia pede o nome completo uma vez, junto da escolha do horário, porque o cadastro da consulta precisa dele. Se o paciente disser o nome antes por conta própria, ela usa. Pedido da dona de Timbó (10/11/2026).',
    pegadinha:
      'Vale mais que a chave "coletar nome" do cadastro da unidade e que o prompt próprio da unidade. O título do cartão no Kommo só ganha o nome quando ele é dito — até lá fica o título de sempre. Não tem "só no papel": é texto do prompt.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/conversa-direta.ts',
  },
  {
    id: 'conduzir-direto',
    chave: 'CONDUZIR_DIRETO_SLUGS',
    nome: 'Sofia conduz direto para a consulta (sem rodeio de sintomas)',
    resumo: 'Se o paciente já contou a dor, a Sofia vai direto aos horários, sem perguntas de sintoma.',
    oQueFaz:
      'Se o paciente já disse a dor e é algo que tratamos, a Sofia não faz mais perguntas de sintoma (há quanto tempo, intensidade) nem de impacto (sono, trabalho): diz que entende, que é exatamente o que tratamos, e oferece horários. Perguntou o valor, o valor vai na primeira frase, na hora. Pedido da dona de Timbó (10/11/2026).',
    pegadinha:
      'Desligada, vale o roteiro da rede (preço depois da queixa, uma pergunta de impacto). Ligada ou não, a Sofia nunca diagnostica, nunca promete resultado e para no sinal de alerta que o paciente contar. Não tem "só no papel": é texto do prompt.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/conversa-direta.ts',
  },
  {
    id: 'pix-depois-de-marcar',
    chave: 'PIX_DEPOIS_DE_MARCAR_SLUGS',
    nome: 'Sofia marca primeiro e oferece o Pix depois',
    resumo: 'Onde há Pix antecipado cadastrado, a Sofia marca a consulta primeiro e só depois oferece, uma vez, o desconto do Pix.',
    oQueFaz:
      'A Sofia deixa de perguntar "Pix antecipado ou na clínica?" ANTES de marcar: com o dia confirmado ("consegue vir mesmo?") e o horário escolhido, ela marca. Depois de gravar, ela oferece UMA vez o desconto do Pix antecipado (o preço não muda): nas unidades com sinal por Pix, o sinal (e, se ele aceitar, gera o Pix); nas unidades com chave Pix fixa, o valor antecipado (e, se ele aceitar, manda a chave e carimba o cartão: ¤ Pagamento antecipado = Sim e o valor antecipado). Sem resposta, vale pagar na clínica e a régua do Pix NÃO é disparada.',
    pegadinha:
      'NASCE DESLIGADA. A confirmação do dia continua obrigatória (trava de 11/09: marcava no primeiro "ok" sem saber se o dia servia). Não muda nada em Boa Vista (taxa de reserva obrigatória) nem em unidade sem antecipado (Timbó), nem na remarcação. Hoje nenhuma unidade tem sinal gerado (sinal_pix_centavos vazio): o caminho que vale é o da chave Pix fixa, que precisa de chave Pix e dos dois preços cadastrados na unidade; sem eles só marca e fica "na clínica" (gravado) e, se o paciente perguntar do antecipado, a Sofia registra a promessa para a equipe (resumir_lead_para_sdr). A oferta fica registrada na conversa (sinal_oferecido): quem não responde NÃO é cobrado pela régua do Pix e continua na lista "agendados sem Pix"; "Pago no dia" tira da lista; "Quero o Pix" vale como escolha do Pix. Não tem "só no papel": é a regra da ferramenta agendar_consulta e do prompt. Piloto por unidade, medindo marcação E comparecimento.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/pix-depois-de-marcar.ts',
  },
  {
    id: 'pergunta-ja-respondida',
    chave: 'PERGUNTA_JA_RESPONDIDA_SLUGS',
    nome: 'Sofia não pergunta de novo o que o paciente já respondeu',
    resumo: 'Resposta da Sofia que repete pergunta já respondida (tempo de dor, cidade) é refeita uma vez sem a pergunta.',
    oQueFaz:
      'Se o paciente já disse há quanto tempo dói, em que cidade mora ou como a dor atrapalha a rotina (na conversa ou no cartão), a Sofia não pergunta isso de novo: o prompt ganha um aviso com o que ele disse, a lista «o que falta para agendar» tira o item, e, se a resposta do modelo repetir a pergunta mesmo assim, ela é refeita UMA vez sem ela. Antes só o pedido de nome tinha essa trava (relatório de 27/11/2026: 2 a 3 repetições na mesma conversa).',
    pegadinha:
      'NASCE DESLIGADA: ligue uma unidade por vez (piloto sugerido: Araguaína e Imperatriz) e confira nas execuções os passos «🔁 Perguntou de novo o que ele já respondeu». Só conta resposta com evidência (frase do paciente ou fato do cartão); na dúvida a Sofia ainda pergunta. Cidade dita como «moro em casa», «no centro» ou «não moro aqui» não conta. (A regra da lista «o que falta para agendar» de que «localização» do cartão é onde dói, e não a cidade, NÃO depende desta chave: vale na rede toda.) A refeita custa uma chamada a mais do modelo, só no turno em que a repetição aconteceu. Não mexe em preço, sinal, confirmação de consulta nem na régua. Não tem «só no papel».',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/pergunta-respondida.ts',
  },
  {
    id: 'midia-nao-lida-pede-escrever',
    chave: 'MIDIA_NAO_LIDA_PEDE_ESCREVER_SLUGS',
    nome: 'Áudio, foto ou arquivo que a Sofia não leu: ela pede para escrever',
    resumo: 'Áudio ou foto que não abriu: a Sofia pede com gentileza que o paciente escreva; no WhatsApp Lite, só para áudio.',
    oQueFaz:
      'Quando o paciente manda só um áudio, foto ou arquivo e o servidor não conseguiu lê-lo, a Sofia responde na hora, com gentileza, que não conseguiu abrir e pede para ele escrever («Não consegui abrir seu áudio aqui 🙏 Pode me escrever o que você queria falar?»); se já havia horários na mesa, repete 2 deles na mesma mensagem. Só troca a resposta do modelo quando ela não diz isso (silêncio, despedida ou resposta como se tivesse ouvido). Antes a conversa podia morrer ali (relatório de 27/11/2026).',
    pegadinha:
      'NASCE DESLIGADA: ligue uma unidade por vez (piloto sugerido: Araguaína e Imperatriz) e confira nas execuções o passo «📎 Mídia que ninguém leu». Não age quando o turno já passou a conversa para a equipe (áudio não ouvido 2x, unidade que não ouve áudio) nem quando o paciente escreveu algo junto da mídia. No WhatsApp Lite só vale para ÁUDIO que a rota oficial já lista e ninguém transcreveu (foto, figurinha e reação seguem como antes); lá, falha nossa (saldo/chave), unidade que não ouve áudio ou a 2ª falha seguida (cada áudio conta uma vez, pelo id) NÃO pedem para escrever: o recado ao modelo manda passar para a equipe (pausar_ia) e abre a tarefa «ouvir o áudio»; só a 1ª falha passageira pede para escrever. Um áudio do turno transcrito zera a contagem (só com a chave ligada). Não repete a mesma frase duas vezes seguidas; se o paciente mandar outra foto/arquivo logo depois, a resposta do modelo sai sem conferência (só o áudio tem a passagem para a equipe). Se a mídia for lida depois (o Lite carrega o arquivo tarde), o turno seguinte já a recebe transcrita e a Sofia responde ao conteúdo, sem pedir de novo. Não tem «só no papel».',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/midia-nao-lida.ts',
  },
  {
    id: 'cache-agenda',
    chave: 'CACHE_AGENDA_SLUGS',
    nome: 'Cache curto dos horários da agenda',
    resumo: 'Dois pacientes que pedem horários do mesmo dia em poucos minutos usam a mesma consulta à agenda.',
    oQueFaz:
      'Quando duas conversas da mesma unidade pedem os horários do mesmo dia em poucos minutos, a segunda usa a busca da primeira em vez de ir de novo à franquia — cada busca marca e cancela um agendamento de teste para cada horário que confere (até 4 por dia).',
    pegadinha:
      'Vale 10 minutos (CACHE_AGENDA_MIN, de 1 a 60), por unidade + dia + turno pedido + configuração da agenda (horário, almoço, duração da sessão, profissional por turno): mudou a configuração, o guardado deixa de servir. Fica numa tabela do banco, que vale para todas as cópias do servidor. Só guarda dia com horário CONFIRMADO pela sondagem — erro da franquia, lista vazia e sondagem que deixou agendamento fantasma nunca. Horário que já passou sai na leitura. Apaga o dia quando a Sofia marca, remarca ou cancela, quando uma marcação falha (horário ocupado ou recusado pela franquia) e quando a recepção bloqueia ou libera horário pela tela. Marcação feita direto na franquia NÃO apaga: vale o prazo — e o agendar_consulta confere o horário de novo antes de marcar. Nasce em "só no papel" na rede toda: a Sofia sempre consulta a franquia e a lista mostra, por conversa e dia, "confere" (o cache teria acertado), "diverge" (teria oferecido horário que a franquia já não aceita) ou "pularia" (não havia busca guardada). Ligue uma unidade por vez.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/cache-agenda.ts',
  },
  {
    id: 'revisora-de-saida',
    chave: 'REVISORA_SAIDA_SLUGS',
    nome: 'Revisora de saída da Sofia',
    resumo: 'Depois que a Sofia responde, uma revisora procura erros conhecidos e só anota; não bloqueia nada.',
    oQueFaz:
      'Uma IA rápida (Haiku 5.5) confere cada resposta que a Sofia JÁ ENVIOU contra a lista de erros que já aconteceram com paciente: preço que contradiz a tabela, "sem custo", horário antes de saber a dor, consulta/preço/Pix para quem já é paciente em tratamento, diagnóstico ou pronto-socorro sem sinal de alarme, promessa sem ação ou dado inventado, falar por cima da equipe, "bom dia" fora de hora. Só anota "barraria — regra — motivo"; não bloqueia, não troca e não muda nada do que o paciente recebeu.',
    pegadinha:
      'Só existe o modo "só no papel": a revisão roda DEPOIS do envio, sem segurar a resposta, e cada uma vira uma linha em revisoes_de_saida (aprovada, barraria ou sem veredito) — é dali que se mede o alarme falso antes de existir um modo ligado. Marcar "ligado" hoje também só anota. Custa cerca de US$ 0,0002 por resposta. Se o provedor falhar 5 vezes seguidas, ela para por 1 minuto sozinha; o paciente nunca percebe. Revisa só a resposta da conversa (não a régua de follow-up, a confirmação de véspera nem o lembrete). Desligar a unidade na tela e ela para de gastar.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/services/revisora-de-saida.service.ts',
  },
  {
    id: 'preco-convenio',
    chave: 'PRECO_CONVENIO_SLUGS',
    nome: 'Trava do preço de convênio',
    resumo: 'A Sofia não diz o valor do convênio como se fosse o preço da consulta particular.',
    oQueFaz: 'Impede a IA de anunciar o valor de convênio como se fosse o preço da consulta particular.',
    pegadinha:
      'Nasce LIGADA em Bebedouro e Olímpia, mesmo sem ninguém configurar. Existe porque o valor da carteirinha estava vazando como preço do Pix.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/preco-convenio.ts',
  },
  {
    id: 'amanha-que-e-hoje',
    chave: 'AMANHA_QUE_E_HOJE_SLUGS',
    nome: '«Amanhã» que é hoje',
    resumo: 'Se a Sofia escreve «amanhã» para um dia que é hoje, a mensagem sai corrigida para «hoje».',
    oQueFaz:
      'Quando a resposta da Sofia diz "amanhã, <dia da semana>" e esse dia é HOJE (no fuso da unidade; se a frase traz a data, ela também é hoje), troca "amanhã" por "hoje" antes de enviar. É a Sofia copiando a data da própria fala de ontem: Salto 03/12 ("amanhã, quinta-feira, a partir das 8h" dito na quinta) e Canaã 02/12 ("confirmada para amanhã, quarta-feira, 02/12 às 08:30" dito na quarta às 7h29). Medido em 30 dias: 7 casos na rede, todos de dia.',
    pegadinha:
      'Só troca quando "hoje" fica certo pela hora: "às 16h" só se a hora não passou; "a partir das 8h" só antes das 18h (à noite o certo é o "amanhã" e quem errou foi o dia da semana — aí não mexe, a frase segue errada como antes); sem hora, só antes do meio-dia. "quinta que vem"/"próxima quinta" e outro dia da semana não mexem. Roda no guardrail (rastro: "data:amanha_que_e_hoje"). Sem modo seco.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/amanha-que-e-hoje.ts',
  },
  {
    id: 'saudacao-pela-hora',
    chave: 'SAUDACAO_PELA_HORA_SLUGS',
    nome: 'Saudação certa para a hora',
    resumo: 'A Sofia abre com o cumprimento certo para a hora: troca o errado e põe o que falta na 1ª resposta.',
    oQueFaz:
      'Quando a mensagem da Sofia ABRE com um cumprimento que não serve à hora local da unidade («Bom dia» às 15h, «Boa tarde» às 22h), troca só o cumprimento pelo que serve («Boa tarde», «Boa noite»…) antes de enviar. Usa o mesmo detector da revisora de saída e a mesma tabela de janelas dela; o substituto é o primeiro que serve, na ordem bom dia (04:00–12:29), boa tarde (12:30–18:29), boa noite (18:30–03:59), e nas faixas que se sobrepõem prefere o que ainda serve 5 minutos depois (o turno de 18:28 vira «Boa noite», não «Boa tarde»). Medido em 14 dias: 34 mensagens da rede com a saudação fora de hora (3 de régua/cutucada), todas com o cumprimento na abertura. SEGUNDA METADE (17/12/2026): a 1ª RESPOSTA da Sofia numa conversa sempre abre com «Bom dia», «Boa tarde» ou «Boa noite» pela hora da unidade, também quando o paciente já chega com nome e dor («Prazer, Carlos! 😊 Três meses com essa dor…» saía sem cumprimento na bateria noturna): se o texto não traz nenhuma saudação de hora, «Oi/Oiê/Olá» na abertura VIRA o cumprimento («Oi, Carlos!» → «Boa tarde, Carlos!») e qualquer outra abertura ganha «Boa tarde! » na frente; com saudação já no texto não faz nada (nunca duplica) e do 2º turno em diante não age.',
    pegadinha:
      'Só a ABERTURA (primeira linha com texto, com no máximo 40 caracteres antes do cumprimento) é trocada. NÃO mexe em: despedida e desejo («tenha um bom dia», «uma boa noite»), cumprimento entre aspas ou depois de «disse/falou/escreveu/respondeu» (citação do paciente), «obrigada pelo bom dia» (só COLADO no cumprimento: «obrigada pelo seu bom dia» NÃO é reconhecida e vira «pelo seu boa tarde»), duas saudações na mesma linha, cumprimento seguido de número («fica bom dia 15 às 14h?», dia do mês), cumprimento numa linha que não é a primeira. Limite conhecido: o detector chama de saudação o cumprimento até 40 caracteres do começo da linha; uma frase curta que não é saudação e tem «bom dia» nesse trecho, sem aspas, verbo de fala nem número, seria trocada (0 casos em 34 na medição). A hora é a da unidade (Boa Vista UTC−4, demais UTC−3): no Kommo, a do início do turno; no CRM novo, na régua, na cutucada e na sugestão do assistente, a da chamada do guardrail (em produção o CRM novo não recebe o instante do pedido), não a do envio (a sugestão pode ser enviada horas depois). A troca NÃO conta como reescrita do código: o `validar` segue conferindo o turno, e a mesma troca vai para a mensagem declarada na ferramenta `responder`, senão a conferência das declarações (passa à equipe sem pausar, marcação, horário) se perderia em mensagem curta. Na unidade com `hora-no-turno`, o prompt diz o mesmo cumprimento que a regra (madrugada = «boa noite»). SECO: a resposta NÃO muda; grava em `automacao_simulacoes` só o par «de → para», a hora local e o código do motivo, um registro por cartão (a última decisão do cartão), nunca o texto. No LIGADO grava o mesmo (motivo «trocou») no Kommo, no CRM novo e na régua, e o grafo deixa também um passo no rastro (inclusive quando decide não trocar). Anota o que o guardrail decidiu, mesmo que uma trava posterior da régua ou da cutucada descarte a mensagem (a medição conta a MAIS). A confirmação padronizada de Salto e Tatuí troca o texto inteiro depois: aí a troca não chega ao paciente e o rastro diz isso. Roda no guardrail: vale no Kommo, na régua/cutucada e no CRM novo (a sugestão para o atendente recebe a troca no ligado, sem registro). O cumprimento ACRESCENTADO (segunda metade) vale só na resposta da conversa, e só quando a clínica ainda NÃO falou: no Kommo, 1ª resposta do turno (`isFirstTurn`) E nenhuma saída da clínica na rota oficial (equipe, celular da clínica, salesbot de boas-vindas, aviso de «fora do horário»: qualquer uma conta; só aviso do sistema e saída vazia não); no CRM novo, nenhuma fala da clínica na página de 20 mensagens lida (equipe, Sofia e template tipo 3: boas-vindas e fora do horário da caixa). NÃO vale na régua, na cutucada, na continuação pedida pelo sistema, na sugestão do assistente nem em recado fixo (aviso urgente, comprovante, mídia sem leitura, modelo de confirmação). Registra «nenhum → boa tarde» (seco) ou «nenhum → boa tarde (trocou)» (ligado), motivo `primeira_resposta_sem_cumprimento`. «Já cumprimentou» olha o texto inteiro («Olá, Carlos! Seja bem-vindo à clínica, boa tarde!» não ganha outro). Resposta em espanhol ou inglês não ganha. «Oi oi», «*Olá*», «😊 Oi», «Oiee» são reconhecidos como a interjeição. Unidade cujo PAPEL traz a abertura fixa «Olá, bom dia {nome}!» (Salto, Tatuí) mantém o «Olá» e põe o período depois: «Olá, boa tarde, Maria!». Limites: leitura da rota oficial do Kommo que falhou = não acrescenta; no CRM, a fala da clínica fora da página de 20 mensagens não é vista; no Kommo, 1ª resposta que falhou ao enviar e é refeita já não conta como primeira; «Bom diaa» (letra repetida) não é reconhecido como saudação.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/saudacao-pela-hora.ts',
  },
  {
    id: 'emoji-da-unidade',
    chave: 'EMOJI_DA_UNIDADE_SLUGS',
    nome: 'Emoji só onde a unidade autoriza',
    resumo: 'Na conversa do Kommo, a Sofia deixa de usar emoji que não aparece nos textos da clínica; no CRM novo, não filtra.',
    oQueFaz:
      'Ligada, a unidade NÃO usa emoji: o prompt para de pedir emoji (primeira mensagem, pedido de nome, «como conheceu», exemplos da etapa, paleta) e a resposta final, a régua, o cartão de chegada e a confirmação da véspera perdem todo emoji que NÃO aparece nos textos da própria unidade (papel, produtos, modelo de confirmação…). Se o papel traz a saudação escrita («PRIMEIRA MENSAGEM… palavra por palavra», «1. SAUDAÇÃO — sempre a primeira mensagem»), o bloco genérico de primeira mensagem e os exemplos de acolher não entram. Pedido da Dra. Luana (Salto e Tatuí, 09/12): a 1ª resposta saiu «Bom dia! 😊 Que bom seu interesse!» com o papel dizendo «NÃO use emoji».',
    pegadinha:
      'Ligar É a decisão: o código não adivinha pelo papel. Ligue só nas unidades que não usam emoji, uma a uma pela tela, NUNCA com «*». O ✨ que o roteiro da unidade traz fica; o 😊 do modelo sai. Quem quer emoji num texto fixo (confirmação, saudação) deve pôr o emoji NESSE texto: ele é o que autoriza. Fora do filtro: a resposta do MODELO no Chatwoot (chatwoot-sofia, assistente) e no strategy-lab (o cartão de chegada filtra em qualquer canal); o aviso de teto e o texto de «IA fora do ar» (resolverQueda e errorHandler do graph.ts); o sinal Pix (sinal-confirmacao-paciente.ts); e o modelo de lembrete que a PRÓPRIA unidade escreveu (vai como ela escreveu). Sem modo seco.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/emoji-da-unidade.ts',
  },
  {
    id: 'dia-da-semana-pela-data',
    chave: 'DIA_DA_SEMANA_PELA_DATA_SLUGS',
    nome: 'Dia da semana que bate com a data',
    resumo: 'Se o dia da semana não bate com a data («sexta, 05/12») e a data está na agenda, a mensagem sai com o dia certo.',
    oQueFaz:
      'Quando a resposta da Sofia traz um dia da semana colado a uma data dd/mm e os dois não batem no calendário («sexta-feira, 05/12» sendo 05/12 um sábado), troca o dia da semana pelo que o calendário diz para aquela data. A DATA manda: ela nunca muda. Medido em 30 dias até 09/12: 6 mensagens em 2.459 que trazem o par (0,24%), em 2 conversas (Bebedouro e Imperatriz); nos 3 casos com origem identificável a data era a verdadeira. SÓ TROCA SE A DATA TEM LASTRO NA AGENDA (QA de 180 dias, 10 respostas em que a regra trocaria: 9 com a data certa e o dia errado, 1 em Taubaté com o dia certo e a data errada, sem ferramenta no turno): a data da frase tem de ser uma que a agenda sustenta neste turno, isto é, o dia que `consultar_horarios` devolveu, a consulta marcada ou remarcada no turno, ou a consulta de pé que o cartão já grava (bloco `<consulta_do_paciente>` do prompt no Kommo; `data_consulta` com situação Agendado, Confirmado ou Remarcado no CRM novo). Dos 10 casos a regra troca 7 e deixa passar 3.',
    pegadinha:
      'Sem oráculo completo: a agenda só sustenta as datas que o turno já tem em mãos; se a DATA é que estava errada e o lastro não a pega (data nova que a Sofia escreveu sem consultar), a frase fica coerente e errada em vez de contraditória, por isso nasce em seco e a leitura do que ela trocaria é humana. LIMITE DO LASTRO: sem lastro NÃO troca e o seco anota `data_sem_lastro`; se OUTRA data do lastro, a até 7 dias da escrita, cai no dia da semana escrito («quarta, 08/10» com a agenda em quarta 07/10), NÃO troca e anota `data_diverge_da_agenda` (só para medir; nada corrige a data). Isso vale mesmo com a data escrita no lastro: turno que consultou duas datas próximas (quarta 07/10 e quinta 08/10) e escreveu «quarta, 08/10» não deixa saber qual dos dois errou, e o dia certo com a data errada seria trocado para o dia errado. O lastro é só o que o turno já carrega, sem consulta nova ao banco nem ao Kommo: a régua, a cutucada, a sugestão do assistente e o eval NÃO têm lastro e ficam SEM troca (o seco só anota); consultar_horarios de turno anterior da conversa também não vale. Perdem a troca, por isso, a data de retomada da régua de resgate (2 dos 10 casos) e a frase de um turno em que a Sofia repete a consulta sem consultar e sem o cartão gravá-la. NÃO mexe em: frase com mais de uma data ou mais de um dia da semana («quinta, 10/12 ou sexta, 11/12», «segunda a sexta, 10/12»), frase com hoje/amanhã/depois de amanhã/ontem, «próxima sexta», «sexta que vem», «esta sexta» ou «semana que vem» (a palavra relativa ancora o dia e quem errou pode ser a data), data SEM ano numa frase que fala de contagem (sessão, parcela, etapa, ciclo, dose, vez, número, passo, fase: «terça (3/10)» pode ser a sessão 3 de 10), data que não existe (31/02), data que não é FUTURA PRÓXIMA (mais de 7 dias no passado, como «terça (03/10)» dita em dezembro, ou mais de 60 dias à frente, como «sexta, 02/03»), data seguida de «h», «hs», «hrs» ou «:00» (horas), a mesma data duas vezes na mesma mensagem («pediu sexta, 12/12. Só que 12/12 é sábado»), dia depois de «a/o» sozinho («A segunda, 10/12» é ordinal) ou de artigo no plural ou de palavra de gênero desconhecido quando o gênero muda (sexta → sábado), dia que já bate, dia da semana sozinho, data sozinha. Data sem ano: vale o ano que a deixa mais perto de hoje (05/01 escrito em dezembro é janeiro do ano seguinte). ALCANCE REDUZIDO (3ª rodada): só LÊ duas formas, com dia E mês de DOIS dígitos: «quinta, 10/12» e «quinta (10/12)» (ano de quatro dígitos opcional). Todo o resto não é lido e nada é trocado nem anotado: «quinta 10/12», «quinta, dia 10/12», «quinta: 10/12», «10/12 (quinta)», «10/12 é quinta», «5/12», «05/3», «8/12hrs», «sábado: 8/12:00»; dia e data em lugares separados também não. Das 8 trocas reais em 90 dias, 7 têm a forma lida; perder a oitava é o preço de não estragar frase correta. «-feira» só é mantido onde existe (sábado e domingo não têm). O artigo que vem logo antes do dia acompanha o gênero do dia novo (na/no, da/do, numa/num, pela/pelo, nesta/neste, à/ao; «na sexta, 05/12» vira «no sábado»). Na dúvida NÃO troca e grava o motivo (`artigo_solto`, `artigo_desconhecido`, `data_no_passado`, `data_longe`, `data_repetida`, `data_sem_lastro`, `data_diverge_da_agenda`); no valor gravado, «(trocou)» no fim separa o que foi trocado de verdade do que o seco trocaria: deixar passar um dia errado custa pouco (cerca de 1 troca a cada 6 dias na rede), estragar uma frase certa chega ao paciente. A hora de hoje (para o ano) é a do início do turno no Kommo e a da chamada do guardrail no CRM novo, na régua, na cutucada e na sugestão do assistente. A troca NÃO conta como reescrita do código: o `validar` segue conferindo o turno, e a mesma troca vai para a mensagem declarada na ferramenta `responder`, senão a conferência das declarações (passa à equipe sem pausar, marcação, horário) se perderia em mensagem curta. SECO: a resposta NÃO muda; grava em `automacao_simulacoes` só o par «de → para», a data e o código do motivo, um registro por cartão e por data (a última decisão), nunca o texto; no LIGADO grava o mesmo (motivo «trocou») no Kommo e no CRM novo (a régua e a cutucada só anotam `data_sem_lastro`), e o grafo deixa também um passo no rastro (inclusive quando decide não trocar). Anota o que o guardrail decidiu, mesmo que uma trava posterior da régua ou da cutucada descarte a mensagem. A confirmação padronizada de Salto e Tatuí troca o texto inteiro depois: aí a troca não chega ao paciente e o rastro diz isso. Roda no guardrail, mas SÓ TROCA onde há lastro: no Kommo e no CRM novo. Na régua, na cutucada e na sugestão para o atendente o guardrail não recebe lastro e nada é trocado (a régua e a cutucada anotam `data_sem_lastro`).',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/dia-da-semana-pela-data.ts',
  },
  {
    id: 'sem-carinha',
    chave: 'SEM_CARINHA_SLUGS',
    nome: 'Sem a carinha ☺',
    resumo: 'A Sofia deixa de trocar as carinhas coloridas pelas antigas, em preto e branco.',
    oQueFaz: 'Para de trocar 😊 e 😢 pelos glifos antigos ☺ e ☹ na hora de mandar a mensagem.',
    pegadinha:
      'A troca existia porque o banco do Kommo cortava emoji de 4 bytes. O remédio ficou pior que a doença: ☺ é um glifo preto e branco dos anos 90 e nenhum ser humano digita aquilo no meio de uma conversa.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/carinha-antiga.ts',
  },
  {
    id: 'sorriso-colorido',
    chave: 'SORRISO_COLORIDO_SLUGS',
    nome: 'Sorriso colorido ☺️ na confirmação',
    resumo: 'A confirmação de agendamento mantém o sorriso colorido no fecho, sem virar preto e branco.',
    oQueFaz:
      'Deixa passar, inteiro, o ☺️ (☺ com o seletor de variação) que a confirmação de agendamento da unidade usa no fecho, em vez de rebaixá-lo para o ☺ preto e branco.',
    pegadinha:
      'Sem isto o envio arranca o seletor de variação de todo emoji e o WhatsApp mostra o ☺ em preto e branco. Vale só para o par ☺️ exato; qualquer outro emoji segue as regras de sempre. Ligar em Timbó junto com o formato novo da confirmação.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/carinha-antiga.ts',
  },
  {
    id: 'nome-por-turno',
    chave: 'NOME_POR_TURNO_SLUGS',
    nome: 'Nome da IA por horário',
    resumo: 'A Sofia se apresenta com o nome da faixa de horário da unidade; conversa já em andamento mantém o nome que usou.',
    oQueFaz:
      'A IA se apresenta com o nome da faixa de horário em que a mensagem chega, no relógio da unidade (ex.: 00h–13h30 um nome, 13h30–24h outro). Vale na conversa e na régua de retomada.',
    pegadinha:
      'Só funciona com as faixas gravadas na unidade (coluna persona_agent_turnos); ligar sem isso não muda nada. Os nomes ficam na configuração, não no código. Uma conversa viva (a IA falou há menos de 120 min) mantém o nome da faixa em que ela começou, decidido pelo horário e só pelas falas da IA (a equipe e o robô do Kommo não contam), então a troca das 13h30 só aparece na conversa seguinte. Com a chave ligada, o servidor troca os outros nomes da lista dentro do papel/fontes da unidade — se a clínica tem profissional com o mesmo nome de uma faixa, ponha reescreverFontes=false. A régua de retomada quase sempre dispara com a conversa já fria e assina com o nome da hora em que sai, não com o da conversa antiga. Mensagens prontas (modelos fixos, botões, Salesbot do Kommo) com nome escrito à mão NÃO são alcançadas.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/nome-da-ia.ts',
  },
  {
    id: 'cartao-enxuto',
    chave: 'CARTAO_ENXUTO_SLUGS',
    nome: 'Cartão enxuto (vigia)',
    resumo: 'O aviso diário de cartão incompleto cobra só o que a equipe preenche à mão, não o que a franquia já traz.',
    oQueFaz: 'O vigia diário do cartão passa a cobrar só o que continua sendo preenchido por gente, e ignora o que a franquia já traz.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/parados.ts',
  },
  {
    id: 'prompt-da-unidade',
    chave: 'PROMPT_DA_UNIDADE_SLUGS',
    nome: 'Prompt próprio da unidade',
    resumo: 'A Sofia da clínica usa instruções escritas só para ela, em vez do texto padrão da rede.',
    oQueFaz: 'A unidade usa o prompt escrito só pra ela, em vez do prompt padrão montado pela rede.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/prompt-composer.ts',
  },
  {
    id: 'cache-conversa',
    chave: 'ANTHROPIC_CONVO_CACHE_SLUGS',
    nome: 'Cache da conversa na Anthropic',
    resumo: 'Por dentro: o histórico da conversa fica guardado para a Sofia não reler tudo a cada mensagem e gastar menos.',
    oQueFaz: 'Guarda o histórico da conversa no cache da Anthropic, pra não pagar o texto inteiro de novo a cada mensagem.',
    pegadinha: 'É economia pura. O prefixo de ~43 mil tokens é o que domina a conta da IA.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/graph.ts',
  },
  {
    id: 'meta-inbound',
    chave: 'META_INBOUND_SLUGS',
    nome: 'Entrada direto pela Meta',
    resumo: 'A mensagem do paciente passa a entrar direto pela Meta, e o que chega pelo Kommo deixa de ser respondido.',
    oQueFaz: 'A mensagem do paciente entra pelo WhatsApp Cloud API da Meta em vez de passar pelo Kommo.',
    pegadinha: 'Hoje não está montado em unidade nenhuma. O caminho que roda na rede toda é o do Kommo.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/canal-de-entrada.ts',
  },
  {
    id: 'rotina-aniversario',
    chave: 'ROTINA_ANIVERSARIO_SLUGS',
    nome: 'Rotina diária: aniversário',
    resumo: 'No aniversário, paciente e ex-paciente com cadastro na franquia recebem parabéns e convite; em tratamento, só parabéns.',
    oQueFaz:
      'No dia do aniversário (fuso da unidade, entre 9h e 12h), paciente e ex-paciente recebem a ▶ Aniversário: parabéns e um convite. Quem está em tratamento ativo recebe a ▶ Aniversário tratamento (só parabéns, sem convite).',
    pegadinha:
      'A DATA É DA FRANQUIA: só manda com ⚙ idClient no cartão e a ficha da franquia com data de nascimento que bate com hoje — sem idClient, sem franquia na unidade, ficha sem data ou com outra data, não manda (o campo do cartão só serve de peneira). Nunca por busca de nome. A trava de paciente falecido lê o status da ficha, mas ainda SEM PROVA (80 fichas reais lidas: todas «ATIVO»); o que protege de verdade é NO_FOLLOW_UP/NAO_PERTURBAR. Uma vez por ano por pessoa (a marca é do contato), nunca junto de outro toque no mesmo dia (a retomada e o ex-lead pulam quem faz aniversário hoje, quando esta está ligada), nunca para NO_FOLLOW_UP, NAO_PERTURBAR, opt-out, CURRÍCULO ou motivo de perda encerrado. O funil TRATAMENTO NÃO é trava aqui; sem a etiqueta ▶ Aniversário tratamento na conta, quem está em tratamento não recebe nada. Fim de semana ou feriado: cumprimenta no 1º dia útil, com até 3 dias de atraso; no dia em que a régua é ligada, quem fez anos nos 3 dias anteriores também recebe, uma vez. Teto do dia somado com as outras réguas.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/rotina-aniversario-worker.ts',
  },
  {
    id: 'faxina-do-mes',
    chave: 'FAXINA_DO_MES_SLUGS',
    nome: 'Faxina do mês',
    resumo: 'No dia 1 de cada mês, de madrugada, o sistema arruma pendências antigas e manda o relatório ao João.',
    oQueFaz:
      'No dia 1 de cada mês, de madrugada (2h às 7h), arruma o que o dia a dia deixou para trás e manda o relatório no Telegram do João: vincula chat antigo da fila de entrada ao cartão aberto do mesmo telefone, conclui tarefa de robô vencida há mais de 30 dias, tira etiqueta ▶ que ficou presa no cartão, relata o que as automações de etapa já fizeram e pede uma passada do motivo de perda.',
    pegadinha:
      'A faxina NÃO move cartão por regra própria e não dispara passada de etapa: LÊ o resumo da última varredura de parados, estoques parados e sincronizador/revisão dos agendados velhos (desligada fica quieta; em só no papel conta o «moveria»). Só chama o motivo-perdido-ia. Em «Só no papel» a faxina não grava NADA no Kommo e não dispara o motivo-perdido-ia ligado: o relatório diz o que FARIA. Os chats da caixa «Leads de entrada» seguem a regra da `entrada-estoque` (a mesma do robô de 3 em 3 minutos): só vincula quando o telefone (últimos 8 dígitos E mesmo DDD) bate com UM cartão aberto; 2+ cartões vão para a equipe com os links; quem não tem par fica na caixa (a faxina NUNCA aceita lead). Só trata chat com mais de 120 minutos na caixa: o mais novo é do robô de 3 em 3 minutos (se ele estiver desligado, fica na caixa). Se a `entrada-estoque` já está ligada ou em só no papel na conta, a faxina só relata a última rodada dela. Tarefa de pessoa nunca é tocada (só created_by 0 com marca de alerta), e ALERTA CLÍNICO (sinal de alerta, URGENTE, LIGAR AGORA) nunca é fechado: vai para «precisam da equipe» com o link. Tetos por unidade: 100 chats lidos, 60 vínculos, 300 tarefas, 100 etiquetas; o que passar fica para o mês seguinte. Uma vez por unidade por mês (trava no banco). Conta dividida (Petrópolis × Caxias) não junta chat. Para testar fora do dia 1: POST /units/:id/automacoes/faxina-do-mes/rodar (o relatório chega no Telegram).',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/faxina-do-mes-worker.ts',
  },
  {
    id: 'chatwoot-regua',
    chave: 'CHATWOOT_REGUA_SLUGS',
    nome: 'Régua no CRM',
    resumo: 'A régua (retomada, lembretes, pós-consulta) roda no CRM e manda ao paciente das 8h às 20h, se o texto estiver completo.',
    oQueFaz:
      'A régua de mensagens do Kommo da unidade (os mesmos gatilhos ligados lá: follow-up do perdido, pré-pagamento, véspera/dia/preparo da consulta, falta, pós-consulta e decisão, em espera, etiquetas da SDR, sessão, alta, cancelamento) rodando no CRM. «Só no papel» não manda nada ao paciente: deixa uma NOTA PRIVADA na conversa com o que faria. Ligada, manda a mensagem de verdade. Os robôs internos do Kommo (lead quente parado 3 h, 24 h sem responder, «Fechou» sem «Fechou tratamento») viram nota privada para a equipe + ação (prioridade, etiqueta, etapa Perdido) — nunca mensagem ao paciente. Em qualquer modo ligado ou no papel, também põe/tira a etiqueta «respondeu pelo celular».',
    pegadinha:
      'Hoje só a caixa da Parauapebas. Só dispara entre 8h e 20h (Belém), de segunda a sábado; regra «antes» vale até 2 h depois do horário e as «depois» até 12 h, passou disso não manda (não dispara atrasado em massa). O que a conversa já tinha antes do worker começar a olhar não conta como «entrou agora». Nunca repete a mesma ocorrência; consulta remarcada avisa de novo. Campo faltando no texto (data, valor da parcela, chave Pix, atendente) = não manda, e no papel a nota diz o que falta. Ligar depois do papel NÃO reenvia o que o papel já «enviou». Os modelos não têm botões (WhatsApp não oficial): vai só o texto.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-regua-worker.ts',
  },
  {
    id: 'chatwoot-ia',
    chave: 'CHATWOOT_IA_SLUGS',
    nome: 'Sofia e transcrição no CRM',
    resumo: 'No CRM, o áudio vira texto numa nota e a Sofia pode responder após 60 s de silêncio, se a equipe ainda não respondeu.',
    oQueFaz:
      'Para cada mensagem nova do paciente na caixa da unidade no CRM: áudio vira NOTA PRIVADA com a transcrição; e, depois de 60 s sem o paciente escrever, a Sofia lê a conversa e responde com as ferramentas REAIS (horários da agenda da franquia, cadastro, agendamento, sinal Pix, e campos/etiquetas/etapa na própria conversa). «Só no papel»: lê os horários de verdade, mas o que escreve (cadastrar, agendar, sinal, etiqueta, etapa) é simulado, e ela deixa uma NOTA PRIVADA com o que responderia e as ações que tomaria — nada vai ao paciente. Ligada: manda a resposta como mensagem pública (o Pix do sinal numa mensagem só dele, o endereço depois de marcar) e grava de verdade; depois de agendar, grava data, hora, situação «Agendado» e a etapa.',
    pegadinha:
      'Hoje só a caixa da Parauapebas. NÃO responde contato INTERNO: o número da unidade também recebe recado da própria equipe («libera», «acabando»), e a equipe marca esses contatos com a etiqueta «interno» na conversa (a etiqueta precisa existir em Configurações > Etiquetas) ou com o atributo «interno» = sim no contato — sem marca, a Sofia responde. Se a EQUIPE já combinou horário na conversa («às 08:00») e a agenda da franquia diz outro (ou não há consulta, ou a franquia não respondeu), a Sofia NÃO confirma horário nenhum: passa a conversa para a equipe (etiqueta «esperando-humano» + nota; no papel, só a nota). NÃO responde paciente com cartão ativo no Kommo da unidade (só deixa nota), nem se não conseguir conferir o Kommo — na unidade que SAIU da Kommo (CHATWOOT_KOMMO_CORTADO_SLUGS) essa trava não vale e quem segura o paciente em tratamento é a franquia —, nem conversa já passada à equipe («Esperando humano»), paciente em tratamento, grupo ou sem telefone. Não roda se alguém da equipe respondeu depois da última mensagem do paciente (conferido de novo na hora de mandar). Respeita o horário da unidade como a Sofia do Kommo (business_hours_*, expediente e feriado nacional; o modo «só fora do expediente» de Caxias/Petrópolis/Taubaté cala a Sofia DENTRO do expediente): fora da janela ela não responde e a conversa vai para «Abertas»; unidade sem business_hours_enabled atende 24 h, como sempre. Teto de chamadas da Sofia por dia por unidade; passou, para até o dia seguinte. A conversa do CRM usa uma chave de lead própria (2 bilhões + id da conversa) nas tabelas de vínculo e de sinal: não é cartão do Kommo e o lembrete do Kommo a ignora. Ligar sem ter visto o papel: a primeira marcação real é de paciente de verdade. O Pix do sinal só sai se a automação «sinal-pix» (baixa) estiver ligada na unidade; senão a Sofia passa para a equipe. NOTAS DA EQUIPE (11/12/2026, sem chave própria: vale onde esta chave responde): a nota PRIVADA escrita por gente da equipe («Lig. 16:10 nao atendeu - Bianca», «vai pensar até sexta, não insistir») entra no que a Sofia lê (até 10 notas dos últimos 14 dias, 300 caracteres cada, entre as mensagens que a rodada lê: nas caixas sem o «enxerga», só a página das 20 mensagens mais novas, então uma nota mais antiga que isso não entra): ela pode citar de forma natural, nunca diz «nota» nem copia o texto, e segue a orientação escrita, mas as regras fixas (preço, Pix, horários da agenda, segurança) vencem. As notas do sistema (conector, Sofia, passagem, transcrição, leitura de anexo, agenda, avisos, avaliação 👎 da resposta) não entram. O Registro do contexto mostra a fonte «notas_da_equipe» (quantas entraram e quantas havia).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-ia.ts',
  },
  {
    id: 'chatwoot-agenda-so-com-sim',
    chave: 'CHATWOOT_AGENDA_SO_COM_SIM_SLUGS',
    nome: 'Sofia do CRM só agenda com o «sim» do paciente',
    resumo: 'No CRM, a Sofia só marca ou remarca quando o paciente aceita aquele dia e horário; «vou ver» não marca.',
    oQueFaz:
      'Trava, no código, as ferramentas de marcar e remarcar da Sofia do CRM: só gravam na franquia se a ÚLTIMA fala do paciente aceitou ESTE dia e ESTE horário (ele nomeou o horário — «quinta às 14h» —, ou disse «sim/pode/fechado» a uma mensagem da Sofia que oferecia UM horário só, o mesmo). «Vou ver», «depois te aviso», «talvez», «não», pergunta de disponibilidade, um «sim» a uma lista de horários ou outro dia/horário que não o da ferramenta: nada é gravado, a ferramenta devolve «RECUSADO» e a Sofia pergunta de novo, em uma frase.',
    pegadinha:
      'NASCE DESLIGADA. Em «só no papel» não bloqueia nada: anota na tela o que bloquearia (para medir quantas vezes o modelo marcaria sem o aceite antes de ligar). O erro cai sempre para o lado de perguntar mais uma vez: «sim, mas onde fica?» e qualquer «não» na mesma fala recusam e a Sofia confirma de novo. Só vale na Sofia do CRM (Chatwoot); a do Kommo não passa por aqui.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-agenda-so-com-sim.ts',
  },
  {
    id: 'chatwoot-preco-unico',
    chave: 'CHATWOOT_PRECO_UNICO_SLUGS',
    nome: 'Sofia do CRM não cita valor fora da tabela da clínica',
    resumo: 'No CRM, resposta com valor que não é da clínica é retida: o paciente recebe «vou confirmar» e a equipe assume.',
    oQueFaz:
      'Confere os R$ da fala do modelo com os preços da unidade (os das fontes: produtos, papel e negócio; o antecipado e o do dia; o sinal). Se sobrar qualquer R$ que não é da clínica (nem parcela de um valor dela, nem valor do próprio paciente), a mensagem é SEGURADA: o paciente recebe só «deixa eu confirmar direito com a nossa equipe», a conversa vai para a equipe e a nota privada traz o que a Sofia ia dizer.',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL»: anota na tela o que seguraria e a mensagem sai como hoje (o guardrail de saída continua trocando o valor errado pelo mais próximo da ficha; esta chave é a segunda linha, que olha a fala do modelo ANTES dele). Unidade sem nenhum R$ nas fontes não tem com o que comparar: nada é segurado. Só vale na Sofia do CRM (Chatwoot); a do Kommo não passa por aqui.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-preco-unico.ts',
  },
  {
    id: 'chatwoot-nome-no-contato',
    chave: 'CHATWOOT_NOME_NO_CONTATO_SLUGS',
    nome: 'Sofia do CRM salva o nome que o paciente disse no contato',
    resumo: 'No CRM, quando o paciente diz o nome e o contato está com «.», emoji ou o telefone, a Sofia grava o nome no contato.',
    oQueFaz:
      'Depois de cada rodada da Sofia do CRM, se o nome do contato é provisório (vazio, sem nenhuma letra como «.» ou emoji, o próprio telefone, «Lead 01» ou um nome com a data de entrada no fim, como «Maria 16/12/26») e o paciente DISSE o nome nas falas dele («me chamo…», «meu nome é…», ou a resposta curta a «como posso te chamar?», com a mesma prova que o Kommo usa), o nome vai para o CONTATO do Chatwoot (em Title Case, sem a data) e fica uma nota privada «👤 Nome salvo: X (o paciente disse)». A Sofia também tem a ferramenta `registrar_nome_do_paciente` (o julgamento é do modelo; o nome só vale se o paciente o escreveu): quando quem escreve é a mãe, o filho ou a esposa, o contato NÃO é renomeado (a régua chamaria o filho pelo nome da mãe): só fica uma nota privada com o nome do paciente, para a equipe conferir. As duas obedecem a esta mesma chave.',
    pegadinha:
      'NASCE DESLIGADA. Em «só no papel» anota na tela o nome que gravaria, sem gravar. Nunca sobrescreve nome bom com letra (o de perfil ou o que a equipe digitou, mesmo em CAIXA ALTA); nome dito junto de outra pessoa («é para a minha mãe, Maria»), identidade negada («não sou eu») ou dois nomes diferentes na conversa: não grava. Reconfere o contato na hora de gravar. Roda a cada rodada: se algo de fora (o Evolution, com o nome do perfil) trocar o nome salvo por um provisório, a rodada seguinte o grava de novo. Só vale na Sofia do CRM (Chatwoot).',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-nome-do-paciente.ts',
  },
  {
    id: 'chatwoot-contexto-paciente',
    chave: 'CHATWOOT_CONTEXTO_PACIENTE_SLUGS',
    nome: 'Sofia do CRM lembra do paciente (cadastro antigo e outras conversas)',
    resumo: 'No CRM, a Sofia lembra do cadastro antigo e das outras conversas do paciente e não recomeça do zero.',
    oQueFaz:
      'Antes de responder, a Sofia recebe um bloco curto sobre o MESMO paciente: o que o cadastro antigo (Kommo) guardou (etapa, funil, motivo de não agendar, tratamento indicado), as últimas falas dele nas outras conversas das caixas de WhatsApp da clínica que estão cadastradas e, se a conversa é longa, um resumo do começo. Ela deixa de recomeçar do zero e de repetir pergunta que ele já respondeu.',
    pegadinha:
      'NASCE DESLIGADA. «Só no papel» calcula o bloco e registra no log só os números (contatos, conversas, falas, caracteres: nunca o conteúdo), mas NÃO o entrega à Sofia; ligada, entrega e muda o que ela diz. O mesmo paciente = o mesmo contato do CRM ou o mesmo telefone (com e sem o 9), NUNCA o mesmo nome. Só entram as conversas das caixas CADASTRADAS para a unidade (hoje as de WhatsApp): Instagram e Facebook não estão cadastrados e não entram. Sem IA e sem custo de modelo: no máximo ~1.800 caracteres e, no pior caso, uns 20 pedidos de LEITURA ao CRM por rodada (em paralelo quando dá), 8 s no total (passou, a Sofia segue sem o bloco). Só entram conversas e cadastros DA PRÓPRIA unidade (nunca de outra clínica da mesma conta). Vale para TODAS as caixas da unidade com a Sofia.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-contexto-paciente.ts',
  },
  {
    id: 'chatwoot-ja-respondido',
    chave: 'CHATWOOT_JA_RESPONDIDO_SLUGS',
    nome: 'Sofia do CRM não pergunta de novo o que o paciente já respondeu',
    resumo: 'No CRM, a Sofia sabe o que o paciente já disse (tempo de dor, cidade, rotina) e não pergunta de novo.',
    oQueFaz:
      'Antes de responder, a Sofia do CRM recebe uma lista curta do que o paciente JÁ disse nesta conversa, em três temas: há quanto tempo dói, em que cidade ele mora e como a dor atrapalha a rotina. Para cada tema respondido o bloco diz a ela para usar a resposta (em meia frase, se couber) e seguir para o próximo passo, em vez de perguntar de novo. É a mesma regra da automação «pergunta-ja-respondida», que já vale na Sofia do Kommo; no CRM ela não agia porque a Sofia daqui recebe o prompt sem o histórico da conversa.',
    pegadinha:
      'NASCE DESLIGADA e vale por caixa: precisa da linha da unidade ligada E da chave `chatwoot-ja-respondido` na lista de automações da caixa (caixa sem lista, ou com lista que não a cita, não recebe). Só LÊ as falas que a rodada já tem: não faz leitura nova do Chatwoot nem da franquia. «Só no papel» calcula e anota no Registro do contexto (fonte «ja_respondido»: quantos dos 3 temas, nunca o texto do paciente), mas NÃO muda o que a Sofia lê. SÓ A CAMADA 1: a Sofia é avisada no prompt, mas NÃO existe a segunda trava do Kommo que refaz a resposta quando ela repete a pergunta mesmo assim (medida em 10/12, ela agiu 2 vezes; quem faz o trabalho é o aviso). Só estes 3 temas, só pelo que o paciente escreveu na conversa (o cartão do Kommo não entra). O aviso reduz as repetições, não as zera: a medida de 10/12 no Kommo cobriu cerca de 1 repetição em 4. Esta chave NÃO é a `pergunta-ja-respondida` (a do Kommo, já ligada em Parauapebas): ligar uma não liga a outra.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-ja-respondido.ts',
  },
  {
    id: 'chatwoot-trava-etapa',
    chave: 'CHATWOOT_TRAVA_ETAPA_SLUGS',
    nome: 'Trava de etapa no servidor (a equipe só muda a etapa com os dados)',
    resumo: 'Se a equipe muda a etapa do paciente sem preencher o que ela pede, a etapa volta e a conversa ganha uma nota.',
    oQueFaz:
      'O menu «Etapa» do CRM já não deixa mudar sem os campos da etapa. Esta chave cobre os OUTROS caminhos (a lista de atributos da conversa no Chatwoot, o quadro do funil, o conector): quando a EQUIPE muda a etapa e a etapa nova pede um dado que não está gravado, o servidor devolve a etapa de antes em poucos segundos e deixa uma NOTA PRIVADA «Etapa mantida em X. Para mudar para Y, preencha: …». O que cada etapa pede: Agendado (data, hora, categoria, quem agendou), Confirmado (data, hora), Pós-consulta (motivo de não fechar, voltar a falar em), Fechou (valor, programa), Frio (motivo), Resgate (voltar a falar em), Esperando humano (qualificação), Perdido (motivo e 3 ligações; os motivos Não perturbar, Currículo, Fornecedor/propaganda, Clicou por engano, Informação para terceiro, Caso enviado para a franquia e Cancelamento de tratamento passam só com o motivo). A lista mora em um arquivo só (chatwoot-etapa-exige.ts), o mesmo do cartão da tela. «Só no papel» decide tudo e só escreve no log «voltaria…», sem mexer na conversa.',
    pegadinha:
      'NASCE DESLIGADA e vale por caixa (a caixa com lista de automações precisa citar `chatwoot-trava-etapa`). Vale SÓ para a equipe. Tudo que passa pelo nosso servidor (Sofia, agenda, régua, parados, scripts de importação e o conector do Claude) conta como SISTEMA: a guarda não mexe no que eles fazem. Cada gravação de etapa deles leva, no mesmo envio, um atributo oculto `etapa_origem` (valor único: «sistema», quem, hora em milissegundos e um sufixo; sem definição no CRM, não aparece na lista lateral nem no filtro). A guarda olha o mesmo aviso do Chatwoot: se a etapa e a `etapa_origem` mudaram juntas, é sistema; se mudou só a etapa, é a equipe (tela do Chatwoot, quadro do funil, ou outro programa que escreva direto no Chatwoot sem passar pelo nosso servidor). O tempo conta da hora em que o Chatwoot gravou (2 min); sem essa hora no aviso, 10 min. Nada depende de memória do servidor (no deploy sobem 2 contêineres). Nos primeiros 60 s depois de subir o servidor a guarda não age. O botão «Perdido: motivo» da equipe também vale a regra: sem as 3 ligações a etapa NÃO muda, o comando sai e fica uma nota (em «só no papel» o log diz «recusaria»). A janela «Antes de resolver» aplica a mesma exigência quando muda a etapa. Duas mudanças seguidas (Frio → Agendado → Fechou) voltam para a etapa de ANTES DA PRIMEIRA mudança sem dados (Frio). O quadro do funil do CRM também conta como equipe. Se a conversa NÃO tinha etapa antes, não desfaz (voltar para vazio apagaria a etapa): só registra no log «sem-anterior». Antes de agir relê a conversa: se a etapa já mudou de novo, ou se o dado já foi preenchido, não faz nada. Sem as definições dos campos lidas, não segura nada. Campo que a conta não tem não é exigido. LIMITE: o aviso de entrada na etapa já pode ter disparado outra automação que olha a etapa (rastreio de «Agendado»); a volta não desfaz isso. A volta grava os atributos inteiros lidos naquele instante: um campo preenchido por outra pessoa no mesmo segundo pode ser desfeito. NÃO volta quando a PESSOA apagou dado que a etapa de antes tinha: se algum campo que a etapa de antes exige estava preenchido antes da mudança (o `previous_value` do aviso; o do PRIMEIRO aviso numa sequência) e está vazio agora, é o «Desfazer» do menu ou uma limpeza de propósito, e o log diz «não voltaria» (em «só no papel» também). Se a etapa de antes já estava incompleta antes da mudança (a Sofia passou para «Esperando humano» sem qualificação, por exemplo), volta normalmente: é devolver o que lá estava. Aviso sem `previous_value` e etapa de antes incompleta agora: não volta e o log diz o motivo. FREIO: no máximo 3 voltas por conversa e 20 por conta a cada 10 minutos; depois disso não volta mais e o log diz «FREADO» (alguém, ou outro sistema, está brigando com a guarda). ATENÇÃO com IMPORTAÇÃO EM MASSA: script que passa pelo nosso servidor leva a marca e não é desfeito; mas programa que grave a etapa direto no Chatwoot (sem passar por aqui) não leva marca e conta como equipe. O freio da conta limita o estrago; nesse caso o certo é DESLIGAR a chave (ou deixar em «só no papel») durante a importação. MEDIR no seco: quantas linhas «trava-etapa: voltaria» por dia, em que etapas e se alguma é do sistema (deveria sair «ignorado (a etapa foi gravada pelo nosso código)»); mais de uma linha «voltaria» da MESMA conversa em poucos segundos é sinal de dois escritores brigando.',
    risco: 'move-cartao',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-etapa-guarda.ts',
  },
  {
    id: 'chatwoot-organiza-cartao',
    chave: 'CHATWOOT_ORGANIZA_CARTAO_SLUGS',
    nome: 'IA preenche o cartão da conversa no CRM',
    resumo: 'Cidade, idade, queixa e qualificação em branco são preenchidas lendo o que o paciente escreveu na conversa.',
    oQueFaz:
      'Quando a conversa do CRM fica parada uns 30 minutos (e numa varredura no fim do expediente) um modelo barato extrai fatos com a frase do paciente e o código preenche SÓ campo vazio da conversa: cidade, idade, queixa e qualificação (Quente = pediu horário, aceitou agendar ou perguntou preço e dia; Morno = contou a dor e segue indeciso; Frio = só curiosidade, sem dor, NÃO é gravado: só fica anotado como «seria Frio»). Em «só no papel» não grava: anota antes → depois e a frase.',
    pegadinha:
      'Não muda etapa, etiqueta nem pausa, não manda mensagem, não toca no Kommo e não dispara evento da Meta. A frase pronta do anúncio não prova dor, queixa nem intenção. Não relê conversa sem mensagem nova; até 3 leituras de IA por conversa e 400 por unidade por dia; vale só em Parauapebas e nas 7 (Imperatriz, Marabá, Balsas, Araguaína, Rio Verde, Açailândia, Canaã); nasce em «só no papel» nas de conta própria (e a IA já roda, por centavos) e desligada em Parauapebas. Caixa com lista de automações precisa citar `chatwoot-organiza-cartao`. ATENÇÃO: «Quente» gravado aqui vale como o da Sofia — com a régua ligada, a conversa parada há 3 h gera o aviso interno de lead quente à gerente.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-organiza-cartao.ts',
    soNasUnidades: UNIDADES_DO_ORGANIZA_CARTAO,
  },
  {
    id: 'chatwoot-lista-faltam-dados',
    chave: 'CHATWOOT_LISTA_FALTAM_DADOS_SLUGS',
    nome: 'Lista diária «faltam dados» no grupo da clínica',
    resumo: 'De manhã, o grupo da clínica recebe a lista dos pacientes que estão numa etapa mas sem os dados que ela pede.',
    oQueFaz:
      'Uma vez por dia (segunda a sábado, entre 8h30 e 11h no horário da clínica) o grupo de WhatsApp da clínica recebe «Bom dia! Estes pacientes estão numa etapa, mas ainda faltam dados para preencher», agrupados por etapa, só com o PRIMEIRO nome do paciente, o que falta em palavras simples (a data da consulta, o valor fechado, as ligações…) e o link da conversa. Até 12 pacientes por mensagem (o resto vira «e mais N»). Só conversas abertas. A regra do que cada etapa pede é a mesma do cartão da tela e da trava no servidor (chatwoot-etapa-exige.ts). «Só no papel» não manda nada: anota na marca do dia e escreve no log «mandaria a lista» com a CONTAGEM de pacientes.',
    pegadinha:
      'NASCE DESLIGADA em toda unidade e MANDA MENSAGEM: só a Doutor Digital liga, primeiro em «só no papel». Vale por caixa (a caixa com lista de automações precisa citar `chatwoot-lista-faltam-dados`). Usa o grupo do aviso de demora (CRM_DEMORA_GRUPOS) e o canal dos avisos (EVOLUTION_ALERT_*): sem grupo ou sem canal não manda (só o log). Sem ninguém para listar não manda nada. A marca do dia é uma linha em `chatwoot_regua_disparo` (regra «faltam-dados-lista», conversa 0, chave «unidade|dia»): reinício ou dois processos nunca mandam duas vezes; se o envio NÃO saiu a marca some e tenta de novo no ciclo seguinte (a cada 10 min, dentro da janela); se ficou INCERTO a marca fica (nunca em dobro). Nome completo, telefone e fala do paciente nunca vão ao grupo. Em conta com nomes próprios de etapa, a lista usa os nomes da conta.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-faltam-dados-lista.ts',
  },
  {
    id: 'wa-presenca-inscrever',
    chave: 'CHATWOOT_WA_PRESENCA_INSCREVER',
    nome: '«Digitando…» e «online» do número não oficial: inscrição na presença',
    resumo: 'Ao abrir a conversa, o sistema avisa ao WhatsApp do paciente que não está digitando, para poder mostrar o «digitando…».',
    oQueFaz:
      'Só no número NÃO oficial (a caixa da Evolution) e só nas contas de CHATWOOT_WA_PRESENCA_CONTAS. Quando alguém da equipe abre a conversa de um paciente, o servidor manda `POST /chat/sendPresence/<instância>` com `presence: "paused"` e `delay: 0`. No código da Evolution isso confere o número no WhatsApp, inscreve o número na presença do paciente (`presenceSubscribe`) e manda «parou de digitar» (duas vezes). O paciente não vê nada. Sem a inscrição o WhatsApp não manda o «digitando»: provado em produção em 15/12 (19 mensagens, nenhum aviso de presença). No máximo 1 inscrição por paciente a cada 10 minutos (CHATWOOT_WA_PRESENCA_INSCREVER_MIN, de 2 a 60) e 6 por minuto no total. Usa a MESMA chave da instância das fotos (CHATWOOT_FOTOS_EVO_CHAVES).',
    pegadinha:
      'NASCE DESLIGADA em toda unidade; só a Doutor Digital liga (nunca a clínica pela tela). «Só no papel» conta o que faria e não chama a Evolution. NUNCA manda «digitando» nem «online» ao paciente e não liga o «sempre online» do número (isso tiraria a notificação do celular da clínica). Não é provado que o WhatsApp entregue o «digitando» mesmo depois da inscrição (se o número precisar estar «online» para receber, não vai chegar e a saída é só avisar). Quanto dura a inscrição no WhatsApp não está documentado: os 10 minutos são uma escolha para limitar o ritmo.',
    risco: 'manda-dado-externo',
    temSeco: true,
    exigeSecoAntes: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-wa-inscrever.ts',
  },
  {
    id: 'chatwoot-sofia-parou',
    chave: 'CHATWOOT_SOFIA_PAROU_SLUGS',
    nome: 'Alerta «Sofia parou» no WhatsApp da recepção',
    resumo: 'Se a Sofia do CRM parar de responder, a recepção recebe um aviso no grupo após 15 minutos, no horário da equipe.',
    oQueFaz:
      'Quando a Sofia do CRM (LIGADA) deveria estar atendendo e a rodada acaba em falha, teto do dia ou erro, espera 15 minutos (CHATWOOT_SOFIA_PAROU_MIN), relê a conversa e, se a última mensagem pública continua sendo do paciente, avisa no grupo de WhatsApp da recepção (ou, sem ele, no grupo dos avisos de demora): «⚠️ A Sofia parou de responder no CRM: *Maria* escreveu há 17 min e ninguém respondeu (…). Abra a conversa N e responda por lá.» Na hora SÓ durante o horário da EQUIPE (dias da agenda da unidade, 8h–20h, sem feriado) e no máximo UM aviso por unidade e motivo a cada 30 minutos. O que não sai na hora (clínica fechada, ou aviso da unidade recente) fica numa lista e, quando a clínica abre (ou a janela de 30 min acaba), sai UM resumo com quem AINDA está sem resposta. Um aviso por conversa a cada 2 horas.',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL»: anota «alertaria» na tela e não manda. Destino: o do «Aviso à recepção quando a Sofia mexe com agendamento» (AVISO_CLINICA_AGENDAMENTO_DESTINOS, pela instância AVISO_CLINICA_AGENDAMENTO_EVOLUTION_*); a unidade que não está ali recebe no grupo dos avisos de demora (CRM_DEMORA_GRUPOS, pelo canal dos alertas EVOLUTION_ALERT_*). Sem nenhum dos dois não recebe (diz no log). NÃO avisa quando a Sofia não ia atender por causa da janela de horário da IA (expediente/feriado: quem atende é a equipe), nem com a unidade pausada, a conversa já passada à equipe ou a IA pausada nela. A lista de espera e o relógio dos 15 minutos são em memória: se o servidor reinicia, o que estava esperando não é avisado.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-sofia-parou.ts',
  },
  {
    id: 'chatwoot-sofia-retomada',
    chave: 'CHATWOOT_SOFIA_RETOMADA_SLUGS',
    nome: 'Sofia do CRM retoma quem ficou sem resposta por um motivo que já não vale',
    resumo: 'A Sofia retoma sozinha a conversa em que ficou calada por um motivo que já passou e o paciente esperava.',
    oQueFaz:
      'A cada 5 minutos procura conversas em que a Sofia (LIGADA) ficou calada por um motivo AUTOMÁTICO (cartão ativo no Kommo, Kommo fora do ar, falha, resposta sem texto, limite de respostas do dia que já virou), a última mensagem pública é do paciente, tem entre 10 minutos e 20 horas (dentro da janela de 24 h do WhatsApp) e ninguém da equipe respondeu. Só roda quando o motivo JÁ NÃO VALE: no cartão do Kommo isso é a caixa ter deixado de ser atendida pelo Kommo ou a unidade ter saído da Kommo (cartão fechado NÃO conta: o Kommo pode ter atendido por fora). Então roda a MESMA rodada normal da Sofia, com as mesmas travas, uma vez por mensagem.',
    pegadinha:
      'NASCE DESLIGADA. «Só no papel» anota «mandaria» na tela (com o motivo e há quantos minutos o paciente escreveu; nada do paciente) e uma marca no Registro, e NÃO manda nada, nem mexe em etiqueta, etapa ou atribuição. Ligada, manda mensagem a paciente sozinha: por isso é a Doutor Digital que liga (console), e só depois de ler o seco. Não retoma: conversa pausada, passada à equipe, interna ou em tratamento; quem a equipe já respondeu ou deixou nota privada depois da mensagem; conversa vista com a unidade pausada (fica de fora até o paciente escrever de novo, mesmo depois que a pausa acaba); fora do horário da IA; silêncio que foi escolha de gente (IA pausada, unidade pausada, fora do horário, equipe respondeu, paciente em tratamento). No máximo 5 por varredura, 30 por unidade a cada 24 h e 1 por conversa a cada 24 h; a marca fica no Registro (`sofia_evento`), então um deploy não repete. Se a leitura do Chatwoot ou do Registro falha, não retoma. Caixa com lista de automações (a 10 de Parauapebas) só participa se esta estiver na lista dela (ops/sofia-0153-joao.sh --com chatwoot-sofia-retomada). Só vale onde a Sofia do CRM está LIGADA.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-sofia-retomada.ts',
  },
  {
    id: 'chatwoot-sofia-modelo',
    chave: 'CHATWOOT_SOFIA_MODELO_SLUGS',
    nome: 'Sofia do CRM escolhe e manda o modelo aprovado quando a janela de 24 h fechou',
    resumo: 'Se o paciente escreveu e a janela de 24 h do WhatsApp fechou sem resposta, a Sofia manda um modelo aprovado.',
    oQueFaz:
      'A cada 10 minutos procura conversas em que a Sofia (LIGADA) ficou calada por um motivo AUTOMÁTICO (cartão ativo no Kommo, Kommo fora do ar, falha, resposta sem texto, limite de respostas do dia), a última mensagem pública é do paciente, JÁ PASSOU das 24 h do WhatsApp (a retomada, que fala com texto livre, desiste em 20 h) e tem no máximo 72 h. Aí a Sofia ESCOLHE, entre os modelos de conversa APROVADOS na Meta da caixa (a lista vem do catálogo único de modelos: hoje o «desculpe a demora», o convite do método e as quatro «espera»: exame, viagem, decisão, financeiro), o que serve à conversa, e manda. A IA só devolve o NOME do modelo (lista fechada); as variáveis (primeiro nome…) vêm da MESMA regra da régua e o código confere: modelo aprovado, mesmo número de variáveis do corpo na Meta, nenhum valor vazio, e, nos modelos que citam algo que o paciente teria dito, a frase dele tem de estar na fala. Sem modelo que sirva ou sem dado: não manda e deixa a nota «🤖 Sofia: janela fechada, não achei modelo que sirva para …».',
    pegadinha:
      'NASCE DESLIGADA e MANDA MENSAGEM NOVA PAGA a paciente (um modelo da Meta custa por envio): por isso é a Doutor Digital que liga (console), e só depois de ler o «só no papel». Em «só no papel» grava no Registro (`sofia_evento`, tipo modelo-janela-seco) o modelo escolhido, as variáveis e o motivo, e uma linha na tela; NÃO manda, NÃO deixa nota na conversa e NÃO mexe em etiqueta, etapa nem atribuição. Só caixa de WhatsApp Cloud (a Evolution não tem janela). NÃO manda: conversa pausada, passada à equipe, interna, em tratamento, resolvida, em «Perdido» (a régua de 48/96/120 h é a dona), com etiqueta sem-follow-up, com consulta/sessão/retorno marcado, de quem pediu SAIR, com cartão ativo no Kommo, com nota de gente depois da mensagem, se a régua já mandou mensagem depois do paciente, nem com a unidade pausada (nem depois que a pausa acaba). Fora do horário da IA da unidade não manda; em ligado só entre 8h e 20h da clínica. Limites (decisão do João): 1 modelo por paciente a cada 3 dias e no máximo 3 por paciente em 30 dias, contando NO BANCO do CRM TODO modelo que saiu para o contato em qualquer conversa e caixa (régua, disparo, este recurso; precisa da leitura do banco do CRM e da função modelos_do_contato: sem elas, com erro ou sem contato = não manda), até 50 por dia por clínica (só este recurso) e 3 por varredura; o da conversa e o da clínica ficam no banco, entre processos. SALDO DO KAPSO: o Chatwoot grava o modelo como enviado mesmo quando o Kapso recusa (402) e a mensagem fica sem id da Meta; por isso, se o último modelo que ela mandou (com mais de 10 min) não tem id da Meta, ou se o Chatwoot recusou o envio, ou se o envio voltou sem id, o DISJUNTOR abre e nenhum modelo novo sai (só um modelo de prova por hora); modelo que ficou sem entrega NÃO é reenviado. Caixa com lista de automações (a 10 de Parauapebas) só participa se esta estiver na lista dela (ops/sofia-0153-joao.sh --com chatwoot-sofia-modelo) e se os modelos da caixa estiverem aprovados na WABA dela (o prefixo vem da caixa). Só vale onde a Sofia do CRM está LIGADA.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-sofia-modelo.ts',
  },
  {
    id: 'chatwoot-sofia-resgate',
    chave: 'CHATWOOT_SOFIA_RESGATE_SLUGS',
    nome: 'Sofia do CRM atende como resgate quem volta de «Perdido»',
    resumo: 'Quem volta a escrever em «Perdido» pode ser atendido pela Sofia e ir para «Resgate»; depende do motivo e da etapa.',
    oQueFaz:
      'Quando a conversa está em «Perdido» e o paciente volta a escrever, a Sofia recebe na PRIMEIRA rodada o aviso de que ele foi dado como perdido e voltou (não recomeça do zero), e DEPOIS de a resposta sair a conversa passa de «Perdido» para «Resgate» (só se ninguém mexeu na etapa e a conta tem «Resgate»). Se ele recusa de vez («não quero mais», «pare de me mandar»), fica em «Perdido»; quem a Sofia pôs em «Resgate» e recusa volta para «Perdido» com a etiqueta sem-follow-up (a régua não manda as de 48/96/120 h). Fora do resgate: motivos mortos da casa (outra cidade, clicou por engano, outra patologia, plano de saúde, sem interesse, bandeira vermelha…), os da equipe (lead morto, cancelamento de tratamento, currículo, fornecedor, não perturbar) e luto.',
    pegadinha:
      'NASCE EM «SÓ NO PAPEL»: não muda o prompt da Sofia nem a etapa de ninguém — só anota na tela «moveria Perdido → Resgate» (e a volta). Ligar muda o que a Sofia diz ao paciente que volta, por isso é a Doutor Digital que liga (console), depois de ler o seco. A marca «resgate da Sofia» fica num atributo oculto da conversa (`resgate_da_sofia`) e só vale enquanto a etapa for «Resgate»; toda gravação de etapa pelo servidor (porta do Chatwoot, varredura da agenda) a limpa na mesma gravação. LIMITE: a mudança de etapa FEITA PELA EQUIPE à mão no Chatwoot NÃO limpa a marca na hora (o Chatwoot não avisa); ela sai na próxima mensagem do paciente — se a equipe devolver a conversa a «Resgate» antes disso, a marca ainda vale e a Sofia a trata como resgate dela. «Resgate» não tem saída automática (a régua não o trata): é decisão do João. CHATWOOT_SOFIA_RESGATE=0 desliga em todas sem deploy.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-sofia.ts',
  },
  {
    id: 'chatwoot-agenda',
    chave: 'CHATWOOT_AGENDA_SLUGS',
    nome: 'Agenda da franquia no CRM',
    resumo: 'A conversa do CRM mostra data, hora e situação da consulta da franquia, se o nome e o WhatsApp do paciente casarem.',
    oQueFaz:
      'Lê a agenda da franquia da unidade (de ontem até 14 dias à frente, a cada 15 min) e preenche na conversa do CRM a data, a hora, a situação (Agendado, Confirmado, Atendido, Não compareceu, Remarcado, Desmarcado) e a categoria da consulta — o que a régua usa para véspera, dia, preparo, falta e pós-consulta. «Só no papel» deixa NOTA PRIVADA com o que gravaria; ligado grava (mantendo os outros campos) e deixa nota curta.',
    pegadinha:
      'A agenda da franquia não traz telefone: casa pelo NOME do paciente no cadastro da franquia e pelo WhatsApp desse cadastro. Nome repetido com telefones diferentes, ou cadastro sem WhatsApp, não casa (fica como está). Por pessoa vale o próximo agendamento de pé; sem ele, o mais recente que passou. Hoje só a caixa da Parauapebas.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-agenda.ts',
  },
  {
    id: 'chatwoot-conversa-do-lembrete',
    chave: 'CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS',
    nome: 'Conversa para quem tem consulta e ainda não tem conversa no CRM',
    resumo: 'Quem tem consulta marcada e ainda não tem conversa no CRM ganha uma, para a régua mandar o lembrete.',
    oQueFaz:
      'A cada 15 min, na unidade que saiu da Kommo, lê a agenda da franquia (de hoje até o próximo dia útil + 1) e, para cada paciente com consulta de Avaliação, Retorno ou Retorno com exames de pé que NÃO tem conversa na caixa (e não está em tratamento nem de alta), acha o contato pelo telefone do cadastro da franquia (ou cria o contato) e abre UMA conversa vazia, marcada com a etiqueta «lembrete-consulta» (telas, sino e relatórios a ignoram até o paciente falar). Não manda mensagem, não grava campo e não mexe em etapa: a «Agenda da franquia no CRM» casa a conversa pelo telefone e preenche a consulta, e a régua manda a véspera (24 h) e o lembrete do dia (3 h) pelo modelo aprovado. «Só no papel» decide e registra «mandaria» na tela (nada é gravado no CRM, nem contato).',
    pegadinha:
      'ATENÇÃO: abrir a conversa põe o paciente na régua INTEIRA (véspera, dia, preparo, e depois da consulta falta, pós-atendimento, decisão…), não só no lembrete. O «só no papel» liga SOZINHO em toda unidade fora da Kommo com conta própria (Timbó, Trauma, Imperatriz…), só lendo e anotando; para valer precisa da chave própria, da Régua e da Agenda da franquia LIGADAS. Só abre de segunda a sexta, de 08 às 20 h, fora de feriado nacional (ou no expediente cadastrado da unidade). Pula quando o nome do paciente não tem UM WhatsApp no cadastro (nome repetido com telefones diferentes ou faltando), quando o telefone casa com dois contatos no CRM, quando o contato já tem conversa nesta caixa, está em tratamento/alta ou o telefone do cadastro não é celular do Brasil; também não abre para consulta de hoje que já passou. No máximo 15 conversas por ciclo. Só em unidade com UMA caixa WhatsApp Cloud.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-conversa-do-lembrete.ts',
  },
  {
    id: 'chatwoot-duplicados',
    chave: 'CHATWOOT_DUPLICADOS_SLUGS',
    nome: 'Juntar contatos duplicados no CRM',
    resumo: 'O mesmo paciente cadastrado duas vezes (com e sem o 9) tem os dois contatos juntados no CRM.',
    oQueFaz:
      'A cada 30 min procura no CRM o mesmo paciente cadastrado duas vezes (com e sem o 9: mesmo DDD e mesmos 8 últimos dígitos). «Só no papel» deixa uma nota no contato mais antigo dizendo qual juntaria. Ligada, junta: as conversas do contato novo passam para o antigo, o novo some, e fica uma nota contando.',
    pegadinha:
      'Juntar NÃO TEM VOLTA (o contato que entra é apagado). Só número do Brasil completo (55 + DDD + 8 ou 9 dígitos). No máximo 5 junções por ciclo. Fica sempre o contato mais antigo. O liga/desliga vale pela unidade da caixa do CRM (hoje Parauapebas), mas os contatos são da conta inteira.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-duplicados.ts',
  },
  {
    id: 'chatwoot-cartao-unico',
    chave: 'CHATWOOT_CARTAO_UNICO_SLUGS',
    nome: 'Um cartão por pessoa nas duas caixas (CRM)',
    resumo: 'Quem fala pelos dois números tem o MESMO cartão (etapa e campos) nas duas conversas.',
    oQueFaz:
      'A cada 2 min olha as pessoas que têm conversa em 2 caixas da unidade (ex.: o número da unidade e o de anúncios) e deixa o cartão igual nas duas: se só uma foi mudada desde a última junção, a cópia dela vale inteira; se as duas mudaram, ou uma é conversa nova, junta os campos e a conversa MAIS RECENTE ganha o conflito. Cada conversa leva um carimbo (cartao_unico_ref) para o ciclo seguinte saber quem mudou. A Sofia junta a pessoa na hora, antes de ler o cartão. «Só no papel» não grava nada: loga quantas pessoas, quantas cópias e quantos conflitos (ids, nunca nomes).',
    pegadinha:
      'Só copia campos de cartão (etapa, funil, consulta, motivos, tratamento); a PAUSA da IA segue por conversa, os atributos do CONTATO (os da importação do Kommo) não são tocados, grupo, arquivo do histórico e caixa de histórico ficam de fora. No máximo 20 conversas gravadas por ciclo; relê a conversa ao vivo antes de gravar e pula se ela mudou no caminho. Nunca apaga nem resolve conversa, nunca mexe em etiqueta. SÓ junta as caixas da LISTA EXPLÍCITA da unidade (CHATWOOT_CARTAO_UNICO_CAIXAS=slug:2+10: em Parauapebas, a caixa 2 e a 10; a 3, o 5883 antigo, fica de fora); sem a lista não faz nada. 1ª junção da pessoa: consulta de hoje em diante ganha de consulta passada, de Perdido e de vazio; conversa encerrada só preenche; duas consultas futuras diferentes = conflito real, não copia e conta no log. ATENÇÃO: gravar etapa/fechou_tratamento na conversa da outra caixa pode fazer o CAPI dela repetir um evento que a primeira já mandou (o event_id leva o id da conversa): não ligar com chatwoot-capi ligado na unidade antes de o CAPI por pessoa (PR #783) estar no ar. A régua e a agenda também enxergam a etapa nova no ciclo deles. Decisão da Suzanne (14/12): pode ser ligada direto em Parauapebas, sem passar pelo Só no papel (por isso não tem exigeSecoAntes); o modo seco segue disponível.',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-cartao-unico.ts',
  },
  {
    id: 'chatwoot-regua-por-pessoa',
    chave: 'CHATWOOT_REGUA_POR_PESSOA_SLUGS',
    nome: 'Régua sabe que as duas conversas são a mesma pessoa (CRM)',
    resumo: 'A régua trata as conversas da mesma pessoa nos dois números como uma só: sem repetir mensagem nem perder resposta.',
    oQueFaz:
      'Só age em conversa que o cartão único já juntou (chatwoot-cartao-unico) e só com o cartão único ligado ou no papel na unidade. Ligada: (1) a etapa e os campos que chegaram por CÓPIA do cartão único nunca disparam sequência da régua, só mudança de origem (a menina, a Sofia, a agenda); (2) cada mensagem da régua sai uma vez por pessoa, nunca pelos dois números; (3) qualquer mensagem do paciente (ou da equipe) em qualquer das duas caixas conta como a última da pessoa: o «sem resposta → Perdido» e as escadas olham as duas conversas. «Só no papel» só loga quais conversas trataria como a mesma pessoa (ids e contagens); a régua segue como sempre.',
    pegadinha:
      'Com o cartão único desligado na unidade esta chave não faz nada (a régua não muda um byte, nenhuma leitura a mais). Ligada, libera sozinha a trava «regua-ligada» do cartão único. Lê as conversas da pessoa (uma leitura por conversa junta por ciclo) e, se não conseguir ler, a conversa espera o próximo ciclo. A lista de automações da caixa não importa aqui: vale pela unidade. Não muda nada em quem nunca falou pelos dois números.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-regua-pessoa.ts',
  },
  {
    id: 'chatwoot-resgate-tela',
    chave: 'CHATWOOT_RESGATE_TELA_SLUGS',
    nome: 'CRM: tela «Resgate» no menu lateral',
    resumo: 'A recepção vê no menu do CRM a lista de resgate da própria clínica e registra cada ligação nela.',
    oQueFaz:
      'Ligada, aparece o item «Resgate» no menu lateral do CRM, só para as contas das unidades ligadas. A tela mostra a lista de resgate da UNIDADE da conta (a que o Painel CEO já tem: faltaram, confirmar agenda, quentes, mornos, frios, não fecharam) e deixa registrar a ligação (liguei, atendeu, mensagem, agendou, confirmou), o resultado, a data de retorno e as observações, e cadastrar um lead novo. Lê e grava nas MESMAS linhas de `pac_contato` do banco RH (`resgate_lista`, `resgate_lead`, `resgate_acao` com `ref=rl:<lead>`): o que se registra no CRM aparece no Painel CEO e o contrário. Quem fez fica gravado pelo usuário do Chatwoot.',
    pegadinha:
      'NASCE DESLIGADA e ESCREVE de verdade no banco RH (só acrescenta linhas; nada é apagado nem editado). A unidade vem do login e da conta no servidor, nunca do navegador; a conta precisa ter UMA só unidade ligada. A tela NUNCA manda mensagem nem liga sozinha: o telefone e o WhatsApp são links que a atendente clica. Duplo clique ou nova tentativa não gravam duas vezes (a mesma ação nos últimos 20 segundos vale como já gravada). Usa a conta do RH do painel de integrações, a mesma da lista diária: sem ela a tela responde que o RH está indisponível.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/resgate-crm.controller.ts',
  },
  {
    id: 'chatwoot-grupos',
    chave: 'CHATWOOT_GRUPOS_SLUGS',
    nome: 'CRM: aba «Grupos» do WhatsApp não oficial',
    resumo: 'A equipe lê e responde, pelo CRM, os grupos de WhatsApp que a gerente escolher.',
    oQueFaz:
      'Ligada, aparece o item «Grupos» no menu lateral do CRM (com a bolinha de mensagens novas, separada dos pacientes). A tela lista SÓ os grupos que a gestão da clínica marcar em «Escolher grupos» (liga/desliga por grupo), com foto do grupo, foto e nome de quem escreveu, e deixa TODA a equipe da conta ler e responder — a resposta sai pelo número NÃO OFICIAL da unidade (Evolution), para o grupo. Grupo escolhido entra com os últimos 7 dias de mensagens (uma vez; religar só completa o que faltou). As mensagens novas chegam pelo MESMO webhook da Evolution que já traz leitura e presença (`/api/public/evolution/lida`), com o evento `messages.upsert` na lista de eventos da instância (ajuste feito à mão: `ops/crm-grupos-evolution-joao.sh`).',
    pegadinha:
      'NASCE DESLIGADA, e ligada NENHUM grupo entra sozinho. Nada disto passa pelo Chatwoot: grupo não vira contato, conversa nem caixa de lá, então a Sofia, a régua, os avisos e todo robô NÃO enxergam grupo (a integração Evolution→Chatwoot segue ignorando `@g.us`). Só a resposta da equipe SAI (uma pessoa logada, num grupo escolhido, com teto de 20 por minuto por pessoa); nenhum robô chama a rota. Desligar um grupo NÃO apaga as mensagens: ele só some da tela e para de receber. A foto de quem escreve vem de um processo de fundo devagar (uma consulta a cada 4 s, teto de 120 por hora), nunca do pedido da tela. A conta precisa ter UMA só unidade ligada, a unidade precisa de caixa `evolution` e de chave da instância em `CHATWOOT_GRUPOS_EVO_CHAVES` (ou `CHATWOOT_FOTOS_EVO_CHAVES`). Arquivo (imagem, áudio, documento) é baixado da Evolution na 1ª vez que alguém abre, até 16 MB; maior que isso a tela manda abrir no celular. Só texto sai pelo CRM (anexo e áudio, ainda não).',
    risco: 'manda-mensagem',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/crm-grupos.controller.ts',
  },
  {
    id: 'chatwoot-rodizio',
    chave: 'CHATWOOT_RODIZIO_SLUGS',
    nome: 'Rodízio de conversas pelo turno (CRM)',
    resumo: 'Conversa sem dona há mais de 5 minutos é entregue a quem está no turno e tem menos conversas abertas.',
    oQueFaz:
      'A cada 2 min, dentro do horário da clínica, pega a conversa ABERTA da caixa oficial que está sem dona há mais de 5 min e entrega a quem está no turno, a que tem menos conversas abertas (online ou offline no app não importa). Quem está no turno vem do PONTO (bateu entrada e ainda não saiu; no almoço (2 batidas) segue no turno por 90 min) ou, sem ponto, de uma escala fixa. Deixa uma nota privada «Atribuída pelo rodízio do turno». «Só no papel» só anota o que faria (log e histórico da unidade).',
    pegadinha:
      'Cobre o buraco da distribuição nativa do Chatwoot, que só atribui a quem está online no app. Nunca mexe em conversa que já tem dona, com a IA pausada ou com a Sofia atendendo, e nunca redistribui as que já existem. Ninguém no turno = não atribui. No máximo 10 por ciclo. Atribuir não muda a pausa da Sofia. Os usuários de sistema (robô, celular da unidade, painel) nunca recebem. A configuração (agentes, caixas, ponto ou escala) fica em CHATWOOT_RODIZIO_CONFIG no servidor. Decisão da Suzanne (07/12): pode ser ligada direto em Parauapebas, sem passar pelo «Só no papel» (por isso não tem exigeSecoAntes).',
    risco: 'escreve-campo',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-rodizio.ts',
  },
  {
    id: 'chatwoot-presenca',
    chave: 'CRM_PRESENCA_SLUGS',
    nome: 'Relógio de presença no CRM (resumo das 20h e aviso de demora)',
    resumo: 'A gestora recebe um aviso quando alguém passa de 30 minutos online com paciente esperando, e um resumo às 20h.',
    oQueFaz:
      'A cada 2 min, no horário da clínica, anota quem está online no CRM (as meninas, nunca o robô, o celular nem o painel). Manda ao número da Suzanne (nunca ao grupo): na hora, quando alguém passa de 30 min online com paciente esperando resposta (1 aviso por episódio, só o primeiro nome, sem nome, telefone nem texto de paciente); e às 20h um resumo por pessoa: minutos online, minutos offline dentro do turno, conversas atendidas, tempo médio da 1ª resposta e quantas vezes passou de 30 min sem responder. «Só no papel» coleta e só loga o que mandaria.',
    pegadinha:
      'Usa a mesma lista de agentes, caixas e turno (ponto ou escala) do rodízio: CHATWOOT_RODIZIO_CONFIG. O destino é CRM_PRESENCA_DESTINO (um número só com dígitos, ou JSON por unidade); sem ele só coleta. «Online» inclui «ocupado». Paciente esperando = conversa aberta cuja última fala é do paciente sem resposta (a resposta da Sofia também zera). Decisão da Suzanne (07/12): nasce ligada nas unidades que estão na configuração do rodízio.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'todas',
    arquivo: 'src/lib/chatwoot-presenca.ts',
  },
  {
    id: 'chatwoot-vigia',
    chave: 'CHATWOOT_VIGIA_SLUGS',
    nome: 'Vigia de caixa parada (lead que não entra no CRM)',
    resumo: 'O João é avisado quando uma caixa do CRM com movimento costumeiro para de receber mensagens, ou o número desconecta.',
    oQueFaz:
      'A cada 15 min compara, em cada caixa do CRM, o que era esperado com o que entrou. Avisa no WhatsApp do João (e, se configurado, no grupo da clínica) quando há ZERO mensagem de paciente nas últimas 3 h dentro do horário comercial e a média das últimas 6 semanas, do MESMO dia da semana e da mesma hora, diz que deveriam ter entrado pelo menos 4; quando o Kapso tem entrega ao CRM com erro; ou quando o número está desconectado ou com o webhook falhando. Diz se o Kapso recebeu e o CRM não (entrega quebrada) ou se nem o Kapso recebeu. Um aviso por caixa a cada 3 h (a linha da saúde do Kapso, que quando o alarme de número caído está ligado vai só ao grupo da clínica, tem a trava de 3 h dela e não gasta a do João). «Só no papel» não manda nada e não grava nada: loga «[SECO] avisaria…».',
    pegadinha:
      'Só LÊ (relatórios do Chatwoot e a API do Kapso); a única escrita é a marca do aviso, e só ligado. O horário é o da agenda de CADA dia (spineDayHours: o sábado de Parauapebas é 7h–13h) e cada dia é comparado com o mesmo dia das 6 semanas anteriores (sábado com sábados). Sem 3 semanas comparáveis a caixa não é cobrada, e caixa que costuma ter menos de 4 mensagens nessas 3 h nunca avisa por silêncio. Problema do Kapso só acorda no horário de atendimento. Unidade cancelada (Timbó) vem ignorada de fábrica; outras em CAIXA_VIGIA_IGNORAR (ids de caixa ou slugs). A «saúde de envio» do Kapso (nome de exibição em análise, por exemplo) não gera aviso: não impede de receber. O grupo da clínica vem de CAIXA_VIGIA_DESTINOS (JSON slug → grupo); CAIXA_VIGIA=0 desliga o worker.',
    risco: 'manda-mensagem',
    temSeco: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/caixa-vigia.ts',
  },
  {
    id: 'chatwoot-alarme-numero',
    chave: 'CHATWOOT_ALARME_NUMERO_SLUGS',
    nome: 'Alarme de número caído (WhatsApp oficial), a qualquer hora',
    resumo: 'O João é avisado a qualquer hora, com a clínica fechada também, quando um WhatsApp oficial do CRM cai e quando volta.',
    oQueFaz:
      'A cada 5 min, em TODA caixa de WhatsApp oficial da unidade (com ou sem lista de automações; a de histórico nunca), lê o Kapso e o Chatwoot. SINAL FORTE (o número caiu): o Kapso mostra o número fora de CONECTADO, com o recebimento desligado, sem listá-lo, ou a saúde dele reprova um teste de receber (conexão, inscrição e verificação do webhook, ou qualquer outro que não seja o de envio). SINAL FRACO (silêncio anormal): zero mensagem de paciente nas últimas 6 h numa caixa que, nas mesmas horas do mesmo dia da semana das últimas 4 semanas, recebia em média 20 ou mais (30 quando só há 1 semana de base), e continua assim 1 h depois; feriado nacional fica de fora e caixa sem tráfego nos últimos 14 dias nunca dispara por silêncio. Não vira «silêncio» se já entrou mensagem de paciente na hora corrente (depois das 6 h cheias), nem enquanto uma queda do número já avisada e ainda ABERTA explica o mesmo silêncio. Depois do «voltou» a queda não explica mais nada: um silêncio novo avisa. UM aviso por queda no Telegram e no WhatsApp do João, lembrete a cada 12 h (só sinal forte, só caixa com tráfego, nunca de 22h às 7h) e UM «voltou» quando o Kapso mostra o número de pé e já entrou mensagem. O grupo da clínica fica atrás de ALARME_NUMERO_GRUPO=1 + ALARME_NUMERO_GRUPOS + o texto em ALARME_NUMERO_GRUPO_TEXTO (sem texto padrão: o texto precisa do «pode mandar» do João).',
    pegadinha:
      'NASCE DESLIGADA e exige «só no papel» antes de ligar. «Só no papel» decide tudo e só loga «[SECO] avisaria…»: não manda nada e não grava nada (o estado fica em memória). Só LÊ (Kapso e relatórios do Chatwoot); a única escrita é o estado da queda em vigia_alertas (chaves numero-caido:<caixa>:forte e :fraco), e só ligado. Ligada numa unidade, o vigia de caixa cala a frase «Número do WhatsApp com problema no Kapso» dessa unidade (era a mesma saúde, só no horário): o silêncio do horário comercial e a entrega com erro seguem lá. Leitura que falha (429 do Kapso, a vez de outra caixa, Chatwoot fora) é «não leu»: não abre queda, não prova que voltou e não fecha nenhum episódio, nem calado; a lista de números que veio incompleta, mesmo com 404 na saúde, também não vale como «o Kapso não lista mais este número». Caixa aposentada ou morta de propósito (a 3 de Parauapebas, parada desde 07/12) entra em CAIXA_VIGIA_IGNORAR, a mesma lista do vigia de caixa. A saúde do Kapso do 0153 já é lida pelo servidor (a chave está ligada em Parauapebas e no Trauma): o motivo da queda sai no próprio aviso. ALARME_NUMERO=0 desliga o worker inteiro. Só roda no líder.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/alarme-numero.ts',
  },
  // ── AVISOS DO SISTEMA (07/12/2026): dois avisos novos, em bloco; só a Doutor Digital liga (fora da tela Robôs da clínica) ──
  {
    id: 'chatwoot-aviso-envio-parado',
    chave: 'CHATWOOT_AVISO_ENVIO_PARADO_SLUGS',
    nome: 'Aviso ao João: mensagens automáticas NÃO estão saindo (caixa oficial)',
    resumo: 'O João é avisado quando as mensagens automáticas param de sair, por exemplo se acabar o saldo do WhatsApp oficial.',
    oQueFaz:
      'Na caixa de WhatsApp OFICIAL (Kapso), avisa no WhatsApp do João quando as mensagens nossas (régua, lembretes, Sofia) ficam «enviadas» sem virar «entregues», ou falham — por exemplo, quando o saldo do Kapso acaba. Texto: «🚫 Mensagens automáticas NÃO estão saindo · N lembretes parados desde ontem 14h · Motivo: saldo do WhatsApp oficial acabou · → Recarregar no Kapso» (sem erro claro: «Motivo: desconhecido — confira o Kapso»). Repete no máximo a cada 6 h enquanto durar e avisa UMA vez quando voltar («✅ Mensagens voltaram a sair»).',
    pegadinha:
      'NASCE DESLIGADA. Em «só no papel» decide tudo e só anota «mandaria ao João…» no banco (chatwoot_regua_disparo, regra envio-parado~seco) e no log — nada sai. Só LÊ o CRM (listagem de conversas da caixa). Conta a ÚLTIMA mensagem de cada conversa ativa nos últimos 2 dias que seja nossa, pública (não o eco do celular) e esteja «enviada» há mais de 60 min sem «entregue»/«lida», ou «falhou»; só vale o que veio DEPOIS da última entregue da caixa; dispara com 3 ou mais (celular desligado dá 1 ou 2, não uma fila) ou com 1 que falhou com erro de saldo/pagamento. Vai SÓ ao WhatsApp do João (canal dos alertas, EVOLUTION_ALERT_*), NUNCA ao grupo da clínica. Uma linha no banco por aviso, gravada antes de mandar (conversa 0): reinício ou duas cópias do servidor não repetem; envio que falha é desfeito e tentado de novo em 15 min. O «desde» é o da mensagem parada mais antiga DENTRO da janela de 2 dias. Só caixa oficial (cloud). Roda dentro do worker do vigia de caixa (a cada 15 min; CAIXA_VIGIA=0 desliga os dois).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/caixa-vigia-envio.ts',
  },
  {
    id: 'chatwoot-regua-detecta-caixa-parada',
    chave: 'CHATWOOT_REGUA_DETECTA_CAIXA_PARADA_SLUGS',
    nome: 'Régua descobre sozinha o WhatsApp oficial que parou de entregar',
    resumo: 'A régua para de mandar lembrete por um WhatsApp oficial que o WhatsApp não aceita mais.',
    oQueFaz:
      'Na caixa de WhatsApp oficial, a régua olha as últimas saídas: 5 ou mais seguidas sem o id do WhatsApp, a mais antiga com 6 h ou mais e nada entregue depois, e dá a caixa por parada. Parada, a régua não manda nem registra «mandei» por ela; o lembrete de consulta de quem não tem outra conversa ativa deixa uma nota privada dizendo por qual número chamar. Fica parada até uma saída com id ou uma mensagem de paciente aparecer.',
    pegadinha:
      'NASCE LIGADA (vazio = ligada em toda unidade; desligar é pela tela, sem reverter código). Desligada, só vale a lista fixa CRM_CAIXAS_SEM_ENVIO do servidor. Só lê o CRM; a única escrita é o registro do episódio em chatwoot_regua_disparo (conversa 0) e a nota privada.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'todas',
    arquivo: 'src/lib/chatwoot-regua-caixa-parada.ts',
  },
  {
    id: 'chatwoot-aviso-mencao',
    chave: 'CHATWOOT_AVISO_MENCAO_SLUGS',
    nome: 'Menção esquecida: «você foi marcada há 1 h e não respondeu»',
    resumo: 'Quem foi marcada numa nota e não respondeu em 1 hora útil recebe um lembrete no WhatsApp.',
    oQueFaz:
      'Quando alguém é @mencionada numa nota privada de uma conversa (as notas do robô de demora e as de gente) e, 1 hora ÚTIL depois (só 8h–20h contam), ela não escreveu nada na conversa (nem mensagem, nem nota) e a conversa segue aberta: manda um WhatsApp à pessoa («🔔 Bianca, você foi marcada há 1 h e não respondeu · Conversa de Paula · link»); sem número cadastrado, manda ao grupo da unidade (CRM_DEMORA_GRUPOS); e deixa uma nota privada com @menção de novo. Uma vez por menção.',
    pegadinha:
      'NASCE DESLIGADA. Em «só no papel» decide tudo e só anota «mandaria…» no banco (chatwoot_regua_disparo, regra mencao-esquecida~seco): nenhum WhatsApp, nenhuma nota. O número é o de «crm_tarefa_zap» (tela Tarefas), o mesmo dos lembretes de tarefa; sem número e sem grupo, só a nota. Paciente: só o primeiro nome. Menção a EQUIPE (@time) e ao robô não contam. A conta de 1 h pula a noite: menção às 19h30 vale às 8h30. Só avisa entre 8h e 20h do fuso da unidade (CRM_TAREFAS_JANELA muda). Menção com mais de 3 h ÚTEIS não avisa mais (servidor parado, ou fila antiga ao ligar). Duas menções à mesma pessoa na mesma conversa geram dois avisos (um por menção). Até 10 saídas por varredura (a cada 5 min). Roda dentro do worker da demora.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/crm-mencao/ciclo.ts',
  },
  {
    id: 'chatwoot-capi',
    chave: 'CHATWOOT_CAPI_SLUGS',
    nome: 'Conversões do CRM para a Meta (CAPI)',
    resumo: 'Quando a conversa de anúncio agenda, comparece ou fecha, a Meta é avisada para buscar mais pacientes assim.',
    oQueFaz:
      'A cada 10 min olha as conversas da caixa de WhatsApp oficial da unidade no CRM e, quando uma conversa que veio de anúncio «Clique para o WhatsApp» ENTRA em Agendado/Confirmado, Compareceu (ou consulta Atendida) ou Fechou (ou «Fechou tratamento»), manda UM evento para a Meta (AddToCart, InitiateCheckout, Purchase — os mesmos nomes do rastreio do Kommo), para o algoritmo buscar paciente que agenda, comparece e fecha. «Só no papel» não chama a Meta: registra e loga «enviaria evento X para a conversa Y (anúncio Z)».',
    pegadinha:
      'Hoje só a caixa 3 da Parauapebas (WhatsApp oficial via Kapso). Sem clique de anúncio (lead orgânico, ou anúncio em Status, que não traz ctwa_clid) não manda nada. Só conta a ENTRADA no estado: o que já estava assim na 1ª varredura é ignorado, e evento com mais de 7 dias não vai (a Meta recusa). NUNCA repete a mesma conversa + evento, e a Meta não deduplica este caminho: erro de tempo esgotado sem resposta fica «incerto» e não repete. Precisa de META_ADS_TOKEN_PARAUAPEBAS no servidor do agente (o mesmo token do rastreio no n8n) e do dataset da WABA (descobre sozinho, ou META_DATASET_ID_PARAUAPEBAS); sem eles não chama a Meta e avisa no log uma vez. Se o paciente também tem cartão no Kommo da unidade, o n8n pode mandar o mesmo evento: a Meta soma os dois. PESSOA EM DUAS CAIXAS (cartão único): evento nascido de campo que veio por CÓPIA do cartão único (marca cartao_unico_copiou) nunca sai pela conversa que recebeu a cópia; a EXCEÇÃO é a conversa de origem não ter clique e já ter sido processada como «sem clique»: então sai pela conversa com clique, uma vez só por fechamento. Evento já contabilizado pelo botão do CRM (modo botao) ou «inicial» na conversa irmã não sai de novo; o sinal do botão não tem data, então um fechamento novo marcado por pessoa fica barrado se o botão já mandou a Purchase do 1º tratamento na irmã (o botão não está configurado em produção).',
    risco: 'manda-dado-externo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-capi.ts',
  },
  {
    id: 'chatwoot-origem',
    chave: 'CHATWOOT_ORIGEM_SLUGS',
    nome: 'Origem e campanha no contato do CRM',
    resumo: 'Conversa que veio de anúncio «Clique para o WhatsApp» ganha no contato a origem «Meta Ads» e o nome da campanha.',
    oQueFaz:
      'Quando uma mensagem de paciente comprovadamente veio de anúncio «Clique para o WhatsApp» (o servidor acha o código do anúncio no Kapso, porque o CRM o perde), preenche no CONTATO Origem = «Meta Ads» e os nomes da Campanha e do Conjunto de anúncios (lidos na Meta pelo id do anúncio). Igual ao rastreio do Kommo, que preenche o cartão. Não marca «Orgânico» por dedução. «Só no papel» não grava: loga «preencheria no contato N: …».',
    pegadinha:
      'Só grava campo VAZIO e relê o contato antes de gravar: o que a equipe preencheu à mão nunca é trocado. Precisa do token de anúncios da unidade (o mesmo do Marketing) para os nomes; sem ele, ou se a Meta não responder, grava só a Origem. Anúncio em Status não traz o id do anúncio: fica só a Origem. Não manda nada ao paciente nem escreve na conversa.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-origem.ts',
  },
  {
    id: 'chatwoot-formulario',
    chave: 'CHATWOOT_FORMULARIO_SLUGS',
    nome: 'Origem «Formulário» no contato do CRM',
    resumo: 'Quem chega com o texto «vim pelo formulário» ganha no contato a origem «Formulário».',
    oQueFaz:
      'O lead do formulário do site abre o WhatsApp com um texto pronto («Olá! Meu nome é X… Vim pelo formulário…») e chega SEM o código do anúncio, então o contato ficava sem origem. Ao reconhecer esse texto numa das primeiras falas do paciente, grava no contato Origem = «Formulário» e põe a etiqueta «formulario» na conversa. O texto reconhecido é «vim pelo formulário» ou o que a unidade cadastrou (units.pipeline_intents.origem_por_texto, as entradas com origem «Formulário»). «Só no papel» não grava: loga «preencheria Origem = Formulário no contato N».',
    pegadinha:
      'Só grava se o contato NÃO tem origem (anúncio e o que a equipe preencheu nunca são trocados) e se a opção «Formulário» existe na lista de Origem da conta — sem ela avisa no log e não grava (adicione a opção em Configurações > Atributos personalizados antes de ligar). Só olha as 3 primeiras falas do paciente. É palpite pelo texto: se o código do anúncio chegar depois (inclusive pelo script retroativo), a origem vira «Meta Ads» com a campanha e a etiqueta «formulario» sai. Não manda nada ao paciente.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-origem.ts',
  },
  {
    id: 'agendados-sem-pix',
    chave: 'AGENDADOS_SEM_PIX_SLUGS',
    nome: 'Lista da manhã: agendados sem Pix (recepção)',
    resumo: 'Onde o banco está conectado, o grupo da recepção recebe todo dia útil a lista de quem marcou e ainda não tem Pix achado.',
    oQueFaz:
      'Todo dia útil depois da sincronização do banco (12:15, hora da unidade), cruza quem foi MARCADO desde o dia útil anterior (avaliação ou consulta que ainda não aconteceu, agendada ou confirmada) com o Pix que entrou no banco (Open Finance, só leitura) e manda no grupo da recepção: primeiro nome, dia e hora da consulta e o que achei («não achei Pix» ou «a conferir»). Sem CPF, sem sobrenome, sem valor e sem saldo na mensagem.',
    pegadinha:
      'Só unidade com pagamento antecipado, agenda da franquia e item do banco em PLUGGY_ITENS (hoje só Açailândia). Casa por NOME (primeiro + último) + VALOR (sinal ou consulta, lidos do cadastro e das frases de consulta do texto de produtos; AGENDADOS_SEM_PIX_VALORES troca) + DATA. «Não achei Pix» é o último recurso: o que não é certeza vai para «a conferir» (nome parecido, valor ou data diferente, homônimo, Pix de parente em outro nome, marcado depois da leitura do banco, marcação já confirmada, banco que não atualizou hoje). Onde o paciente pode escolher PAGAR NO DIA (todas as unidades, menos as de taxa obrigatória) a agenda não diz quem escolheu: ninguém vira «não achei», só quem a conversa da Sofia marcou como «na clínica» sai da lista. Em Açailândia, medido em 26/11: 0 de 5 marcações casaram por nome (10 de 34 Pix em 30 dias são de pagador que não está na agenda): a lista hoje é quase toda «a conferir». Pix feito depois da sincronização não aparece até o dia seguinte. NASCE EM «SÓ NO PAPEL» e só passa para ligado quem já esteve nele: grava o texto que mandaria no rastro do dia e não manda nada. Ligado sem destino NÃO manda e avisa no log: o grupo vem de AGENDADOS_SEM_PIX_DESTINOS (JSON slug → id@g.us) e a Evolution da própria AGENDADOS_SEM_PIX_EVOLUTION_URL ou da dos avisos à recepção. Uma lista por unidade por dia; recusa certa da Evolution repete com 15 min de intervalo, no máximo 3 envios, sem reler o banco; erro 5xx ou sem resposta nunca repete.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/agendados-sem-pix.ts',
  },
  {
    id: 'magalhaes-confirmacao-analise',
    chave: 'MAGALHAES_CONFIRMACAO_ANALISE_SLUGS',
    nome: 'Magalhães: confirmar a análise marcada no Tramitação',
    resumo: 'Magalhães: análise na agenda com telefone e modalidade gera confirmação no WhatsApp; ganho ou de outro funil não recebe.',
    oQueFaz:
      'A cada 10 min lê a agenda do Tramitação (atividade Event ou Task, título começando com «Atendimento» — «Atendimento - Nome (Dr/Dra X)» ou «Atendimento Nome - remoto (Dr/Dra X)» —, ainda não concluída e no futuro, criada ou alterada nas últimas 72 h). Com telefone e modalidade (uma linha «remoto» ou «presencial») na descrição, manda o modelo aprovado «confirmacao_analise_agendada» pelo WhatsApp oficial (quem já tem cartão ganho ou em outro funil NÃO recebe, ver abaixo); havendo cartão aberto do cliente no Comercial, move-o para «4 - Análise agendada» (só quem está antes dela) e deixa uma nota nele; e avisa o grupo da equipe: confirmação enviada, ou o motivo de não ter saído.',
    pegadinha:
      'NASCE DESLIGADA e exige «Só no papel» antes: em seco decide tudo e só anota «mandaria…» (tela e log) — não manda ao cliente, não move, não escreve nota, não avisa o grupo e não grava marca. Só roda na unidade magalhaes-advocacia (a configuração de funil, etapa e endereço mora em confirmacao-analise.ts; ligar em outra unidade não faz nada). Precisa da chave do Tramitação no cofre e do modelo APROVADO na Meta com o texto que temos (conferido antes de cada rodada; PENDING ou texto diferente = não envia nada e avisa o grupo «modelo não aprovado»). O aviso ao grupo precisa de MAGALHAES_CONFIRMACAO_GRUPO (id …@g.us), MAGALHAES_CONFIRMACAO_EVOLUTION_URL (…/message/sendText/<instância que está no grupo>) e a chave da Evolution (MAGALHAES_CONFIRMACAO_EVOLUTION_HEADER/_VALUE, ou os do EVOLUTION_ALERT_*); sem isso o cliente é confirmado e o log diz que o grupo não foi avisado. Sem telefone de celular válido (ou com o número de esposa, filho, recado…) ou sem modalidade clara NÃO envia e a equipe é avisada no grupo (e, havendo cartão, também por nota). O que o telefone já tem no Kommo decide: com cartão ABERTO no Comercial vale a regra da etapa (quem já passou da análise não recebe; cartão ganho ou de outro funil não trava por si só); SEM cartão aberto, com cartão GANHO ou aberto em outro funil, NÃO envia («parabéns pelo primeiro passo» a quem já fechou contrato) e o grupo é avisado («o cliente já tem cartão adiante da análise» se o nome do título bate, «o telefone tem cartão ganho ou de outro funil com outro nome: confira» se não bate — apelido, erro de digitação, outra pessoa da família; na dúvida, não envia); só cartão PERDIDO, ou nenhum cartão → ENVIA (cliente antigo que voltou), desde que o nome do título seja claro (primeiro nome legível, sem número nem «?» e que não seja um título genérico como «Paciente nova» ou «Retorno»; senão NÃO envia e o grupo é avisado), sem mover etapa nem anotar, e o aviso do grupo diz «sem cartão» (nenhum cartão no telefone) ou «só tem cartão perdido». Só 8h–20h (fuso da unidade); no máximo 10 mensagens por rodada. Uma confirmação por marcação: remarcar (mudar o início) manda de novo e o aviso diz «remarcada». O telefone de 10 dígitos que a equipe digita («63 9274-2179») ganha o nono dígito; fixo é recusado. Cliente com vários cartões abertos no telefone: usa o mais recente CUJO NOME BATE com o primeiro nome do título (nome que não bate com nenhum = não envia e o grupo é avisado) e a nota avisa. Título cancelado é ignorado (só log); descrição que fala em cancelamento/falta NÃO envia e avisa o grupo («confira»), uma vez por atividade e horário. Duas atividades do MESMO telefone: vale a de `updated_at` mais recente (mesmo horário: a outra fica «duplicada»; horário diferente: o grupo recebe «duas análises para o mesmo cliente no Tramitação: confira») — nunca saem dois horários ao mesmo cliente na mesma rodada. Meta fora do ar não vira «modelo não aprovado»: a rodada espera sem avisar o grupo; depois de 30 min seguidos (só ligado, nunca no seco) o João recebe um alerta no Telegram (DD-Avisos, TELEGRAM_BOT_TOKEN; trava de 3 h), e o número restrito pela Meta (131048) também alerta por lá (trava própria de 1 h). O botão «CONFIRMADO» que o cliente toca chega à Sofia como mensagem normal (ainda não há tratador próprio). Mover o cartão pode disparar robô da etapa «Análise agendada» no Kommo.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/confirmacao-analise-worker.ts',
  },
  {
    id: 'recuperacao-agenda',
    chave: 'RECUPERACAO_AGENDA_SLUGS',
    nome: 'Lista diária: avaliação desmarcada ou faltosa (para a recepção ligar)',
    resumo: 'Toda manhã o grupo da recepção recebe até 15 pacientes que desmarcaram ou faltaram na avaliação e ainda não remarcaram.',
    oQueFaz:
      'Todo dia de agenda, entre 8h e 12h, manda no grupo de WhatsApp da recepção a lista das avaliações que desmarcaram ou faltaram nos últimos 14 dias e cujo paciente ainda não voltou a marcar: primeiro nome, dia e hora da consulta, «desmarcou», «faltou» ou «desmarcou depois do horário (provável falta)» e o link do cartão do Kommo. Máximo de 15 pacientes por dia (RECUPERACAO_MAX_POR_DIA), do mais recente para o mais antigo; cada paciente aparece uma vez. Também guarda o histórico das mudanças de status da agenda da franquia (o que a franquia não guarda) e, depois, mede quantos da lista voltaram a marcar e a comparecer (ferramenta `recuperacao_agenda` do conector, só para quem escreve).',
    pegadinha:
      'NASCE DESLIGADA. «Só no papel» lê a franquia, monta a lista, GRAVA quem entraria (essas linhas são o grupo de comparação da medição) e registra o histórico da agenda, mas não manda nada. Ligada só manda com destino da unidade em RECUPERACAO_DESTINOS (JSON {"slug": "<grupo>@g.us"}) e instância em RECUPERACAO_EVOLUTION_URL (ou a do aviso à recepção, AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL); sem destino não manda e não marca ninguém como listado. Só AVALIAÇÃO e variantes (reavaliação), nunca sessão. Sai da lista quem: já voltou a marcar ou foi atendido, tem consulta futura, está em tratamento (as MESMAS regras do sincronizador: sessão na agenda, ou tratamento aberto/«não iniciado»/pendente na franquia; status que não se reconhece também segura) ou tem no cartão etiqueta de não contatar, opt-out, motivo de perda «morto» (Sem interesse, Outra cidade…), ◷ Retomar em ou GANHO; cartão que não pôde ser lido deixa o paciente para a próxima rodada (na dúvida não liga). A recepção usa «Desmarcado» para tudo: desmarque lançado DEPOIS do horário da consulta aparece como provável falta, sem mudar nada na franquia. O link do cartão só vai quando o telefone o confirmou; senão vai «(cartão não achado, confira o opt-out)». Uma lista por unidade por dia, mesmo se o servidor reiniciar. Só a agenda lida: unidade com Kommo dividido (Petrópolis × Caxias) fica de fora. Sem nome nem telefone no banco (o paciente é um HMAC com o segredo AGENDA_HISTORICO_SEGREDO, 32+ caracteres, que NUNCA se gira; sem o segredo nada é gravado e a lista não roda) e nada de dado clínico. AGENDA_HISTORICO_RETENCAO_DIAS (inteiro ≥ 120; vazio = nunca apaga) liga a purga diária do que passou do prazo. NÃO grava nada no cartão nem na franquia. O retorno medido é correlação, não prova de que foi a ligação.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/recuperacao-agenda-worker.ts',
  },
  {
    id: 'resgate-lista',
    chave: 'RESGATE_LISTA_SLUGS',
    nome: 'Lista de resgate diária (07h) gravada no RH',
    resumo: 'Às 7h monta a lista de quem resgatar, sem quem já esteve nela em 30 dias; faltas e confirmações dependem de liberação.',
    oQueFaz:
      'Todo dia às 07:00 (Brasília; tenta de novo até as 12:00 se falhar) monta a LISTA DE RESGATE de cada unidade do Caixa e a grava, em UMA linha por unidade e dia, em `pac_contato` do banco RH (`tipo=resgate_lista`, `ref=carga:AAAA-MM-DD`, `paciente=Lista do dia`, o JSON {leads:[{k,g,n,t,dt,ag,df,d,u,a}]} da tela nova do painel; g = CONF, FALTOU, A ou B — o C e os textos d/u não são preenchidos). Sai do Kommo: leads criados na semana que foram para PERDIDO ou seguem sem consulta; avaliou e não fechou (COMPARECEU / EM NEGOCIAÇÃO sem tratamento fechado). CONF (cartão AGENDADO de hoje até 2 dias à frente) e FALTOU (cartão em NÃO COMPARECEU) saem do CARTÃO como identidade e da AGENDA DA FRANQUIA como fonte da data e hora (`ag`, `df`), lida pelo idClient exato do cartão: CONF = só a PRÓXIMA consulta futura; quem remarcou (inclusive para antes) ou compareceu não é FALTOU; sem ag válido não vai. Sai da franquia: tratamento «não iniciado» (identidade pelo idClient, telefone do cadastro; fica fora quem já tem sessão/consulta futura ou outro tratamento em andamento, e o cartão do Kommo é procurado pelo celular com e sem o 9). NÃO REPETE: quem esteve na lista da unidade nos últimos 30 dias (JANELA_SEM_REPETIR_DIAS; o `k` das listas já guardadas, no mesmo modo: o seco lê o seco, o ligado lê o que foi gravado no RH) fica de fora, e o filtro roda já na coleta, antes do teto de vagas e das leituras no Kommo e na franquia, então a vaga vai para gente nova. Vale por tipo de lista: resgate (A, B, C) é um tipo só (pelo `k`); CONF e FALTOU contam um cada e pela CONSULTA (`ag`): quem estava no resgate e marcou entra como CONF, quem foi CONF e faltou entra como FALTOU, e quem marcou OUTRA consulta ou faltou DE NOVO (outro `ag`) também entra; só a mesma consulta repetida fica de fora. Passados 30 dias, quem segue elegível volta. Até 150 por unidade, por prioridade.',
    pegadinha:
      'O FILTRO DEIXA A LISTA MENOR: no 1º dia depois de ligado vem a lista toda; nos dias seguintes só entra gente nova (medido em 02–10/12: de 2 a 25 por unidade e dia, e quase nenhum em Porto), e quem não foi resolvido volta no 31º dia, de uma vez (quem entrou na mesma lista volta junto; como o fato que alimenta o resgate vale 90 dias, isso se repete no máximo 3 vezes por pessoa). Unidade sem ninguém novo termina «vazia» e NÃO grava linha no RH naquele dia. A identidade é o `k` (cartão do Kommo ou crm:<idClient>): a mesma pessoa que muda de `k` (ganhou cartão) conta como nova. Se o banco do agente não deixa ler as listas anteriores, a rodada falha e tenta de novo (nunca lista sem o filtro). NASCE EM «SÓ NO PAPEL» nas unidades Doutor Hérnia (crm_slug `doutor-hernia-*`) com Kommo que estejam em `caixa_unidades` (vazio = seco; desligar, só pela tela; outro crm_slug, como `default`/Trauma, só roda se alguém o ligar à mão — a tela ainda mostra «só no papel» para ele, mas o código o trata como desligado enquanto nada tiver sido gravado): monta a lista e guarda em `resgate_lista_dia` (banco do agente, modo seco) para o João Vitor conferir por SQL — NÃO escreve nada em `pac_contato`. Ligado (por unidade, depois do seco conferido) grava no RH com o slug do CAIXA (não o do CRM), confere antes de gravar e não duplica ao repetir. A identidade é sempre o id da origem (cartão do Kommo, ou crm:<idClient>) e o telefone vem da origem: NUNCA casa por nome. Fica fora quem o cartão tira: etiqueta de não contatar, opt-out, motivo de perda encerrado, ◷ Retomar em, consulta futura. Cartão sem idClient da franquia (campo ⚙ ou vínculo da Sofia) NÃO entra como CONF/FALTOU (nunca se busca por nome): o seco conta quantos ficaram de fora. O seco registra só TOTAIS por unidade e dia (linhas, com telefone, CONF, FALTOU, bytes e os zeros da auditoria: sem ag/df/data válida, ag a mais de 120 dias, CONF que já passou, repetido, bloqueado, FALTOU de quem voltou) — sem nome nem telefone no log. TRAVA: mesmo com a unidade «ligada», CONF e FALTOU só vão ao RH se a unidade estiver em `RESGATE_LISTA_CONF_FALTOU` (slugs do CRM separados por vírgula; vazio = desligada) — a Suzanne decide: «não carregue listas FALTOU/CONF em produção ainda». Ligado, lista sem ninguém para o RH com a coleta LIMPA (sem avisos) termina «vazia» (nada gravado, o dia não repete e não gasta tentativa); com qualquer aviso da coleta é «falhou» e tenta de novo. A franquia tem disjuntor (5 falhas seguidas, 20 s por leitura, 10 min por unidade): a unidade para de ler agendas e o motivo vai nos avisos do seco. Kommo dividido (Caxias/Petrópolis) fica fora desta versão.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/resgate-lista-worker.ts',
  },
  // ── rotinas e alertas da Kommo, trazidos para o CRM (Chatwoot) em 14/11/2026 — todos nascem «só no papel» ──
  {
    id: 'chatwoot-rotina-esquecidos',
    chave: 'CHATWOOT_ROTINA_ESQUECIDOS_SLUGS',
    nome: 'Rotina no Chatwoot: esquecidos por etapa',
    resumo: 'No CRM, quem faltou ou ficou sem responder na negociação recebe retomadas em degraus de poucos dias.',
    oQueFaz:
      'A rotina «esquecidos» da Kommo dentro do CRM, em degraus (sem repetir e sem pular): NÃO COMPARECEU com 1, 3 e 6 dias e EM NEGOCIAÇÃO (Pós-consulta) com 2, 5 e 9 dias sem o paciente responder (contados da falta ou da entrada na etapa, ou da última mensagem do paciente, o que for mais recente). Se o paciente responder (qualquer coisa, inclusive «sair») ou a equipe humana responder depois da falta ou da entrada na etapa, a escada ACABA e não reabre (daí em diante é com a Sofia ou com a equipe). O 1º degrau da qualificação (2 dias) é da «retomada automática» da SDR, não desta. NÃO roda em conversa que está numa sequência de FALTA (falta no dia, falta 48 h) ou de DECISÃO pós-consulta (4, 7 e 30 dias), aberta ou concluída nos últimos 30 dias: uma sequência exclui a outra (na prática, quem tem consulta marcada como «Não compareceu» fica só com a falta 48 h). Cada degrau espera 24 h depois do anterior; a equipe humana falando em qualquer momento depois do início da escada a encerra.',
    pegadinha:
      'Roda DENTRO da régua do Chatwoot: precisa de «Régua no Chatwoot» ligada ou «só no papel». Nunca manda para quem tem sem-follow-up, IA pausada pela equipe, «Retomar em», motivo de perda encerrado, currículo, funil de tratamento, ou se alguém da equipe falou nas últimas 24 h. Um telefone, uma conversa que fala; cartão ativo no Kommo = só nota. Usa os modelos já aprovados (reengajamento 48 h, convite ao método e encerramento): se quiser textos próprios de «não compareceu» e de «pós-consulta», é só criar e trocar na tela Robôs. LIGAR ENCERRA o que estava andando: os degraus cujo alvo já passou há mais de 3 dias quando a rotina vai ao ar são dados como perdidos, e os seguintes (que dependem deles) não saem — a escada só nasce de verdade para quem entra na etapa ou falta depois de ligada, e os degraus vencidos há até 3 dias saem em ordem, um por dia no mínimo. TETO: no máximo 50 mensagens a pacientes por dia por unidade (CHATWOOT_ROTINA_TETO_DIA troca o número; o dia conta desde 00h de Belém). O que passa do teto, ou cai no domingo, sai no próximo dia útil: cada degrau vale por até 3 dias depois do alvo; passou disso, é dado como perdido (e os degraus seguintes, que dependem dele, não saem).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-regua.ts',
  },
  {
    id: 'chatwoot-rotina-exlead',
    chave: 'CHATWOOT_ROTINA_EXLEAD_SLUGS',
    nome: 'Rotina no Chatwoot: ex-lead que nunca agendou (30/60/90 dias)',
    resumo: 'No CRM, quem nunca agendou e entra em PERDIDO ou EM ESPERA recebe reativação aos 30, 60 e 90 dias; os antigos, só a 1ª.',
    oQueFaz:
      'Quem nunca teve consulta e hoje está PERDIDO ou EM ESPERA (tem «Retomar em») recebe a reativação 30 dias depois (da entrada na etapa, ou do dia de «Retomar em» para quem está em espera, ou da última mensagem do paciente se ele escreveu depois), a 2ª aos 60 e a 3ª aos 90. Só quem a régua viu ENTRAR na etapa leva os três degraus; o estoque antigo, sem data de entrada, só o 1º (contado da última mensagem do PACIENTE).',
    pegadinha:
      'Roda DENTRO da régua do Chatwoot. A reativação da rotina (`rotina-reativacao`) e a da SDR por etiqueta (`sdr-reativacao`) usam o MESMO modelo: se uma já saiu para o contato, a outra espera (nunca sai duas vezes). Âncora: a última mensagem do PACIENTE (nunca a da régua; quem nunca escreveu conta da criação da conversa). No máximo 3 reativações por contato na vida. «Nunca agendou» aqui é: sem data de consulta no cartão (a franquia não é consultada). Nunca manda para sem-follow-up, IA pausada, quem pediu SAIR (conferido em todas as conversas do contato antes de cada envio; falha na leitura = não manda), motivo de perda encerrado (Outra cidade, Clicou por engano, Outra patologia, Plano de saúde, Sem interesse, Bandeira vermelha, Assinou contrato), currículo ou tratamento. Modelos: reativação do lead frio (30), convite ao método (60) e encerramento (90). LIGAR ENCERRA o que estava andando: os degraus cujo alvo já passou há mais de 3 dias quando a rotina vai ao ar são dados como perdidos, e os seguintes (que dependem deles) não saem — a escada só nasce de verdade para quem entra na etapa ou falta depois de ligada, e os degraus vencidos há até 3 dias saem em ordem, um por dia no mínimo. TETO: no máximo 50 mensagens a pacientes por dia por unidade (CHATWOOT_ROTINA_TETO_DIA troca o número; o dia conta desde 00h de Belém). O que passa do teto, ou cai no domingo, sai no próximo dia útil: cada degrau vale por até 3 dias depois do alvo; passou disso, é dado como perdido (e os degraus seguintes, que dependem dele, não saem).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-regua.ts',
  },
  {
    id: 'chatwoot-rotina-aniversario',
    chave: 'CHATWOOT_ROTINA_ANIVERSARIO_SLUGS',
    nome: 'Rotina no Chatwoot: aniversário',
    resumo: 'No CRM, o paciente achado na franquia recebe parabéns no aniversário, entre 9h e 12h, se o modelo estiver aprovado.',
    oQueFaz:
      'No dia do aniversário (entre 9h e 12h, horário de Belém) manda os parabéns; quem está em tratamento ativo recebe a versão só de parabéns, sem convite. Fim de semana ou feriado: cumprimenta no 1º dia útil, com até 3 dias de atraso. Uma vez por ano por pessoa.',
    pegadinha:
      'A DATA É DA FRANQUIA e só vale com casamento seguro: o nome COMPLETO do contato igual ao da ficha E o WhatsApp da ficha igual ao da conversa, e uma única ficha assim; senão não manda (nunca por busca solta de nome). Os modelos `parau_rotina_aniversario` e `parau_rotina_aniversario_tratamento` ainda precisam ser criados e aprovados na Meta: até lá fica só a nota «modelo não aprovado». A trava de paciente falecido lê o status da ficha, mas SEM PROVA (só se viu «ATIVO»). Vale também para quem está em tratamento (é só parabéns, sem convite). Respeita a pausa da equipe (IA pausada) e o SAIR, como as outras rotinas, além de sem-follow-up, motivo de perda encerrado e currículo. SÓ sai com o modelo APROVADO na caixa de WhatsApp Cloud: nunca como texto livre, nem com a janela de 24 h aberta, nem em caixa sem Cloud (nesses casos fica a nota «modelo não aprovado»); o kit de unidade nova não manda esses dois modelos à Meta. Consulta à franquia: no máximo 25 buscas e 25 fichas novas por ciclo e por caixa. TETO: no máximo 50 mensagens a pacientes por dia por unidade (CHATWOOT_ROTINA_TETO_DIA troca o número; o dia conta desde 00h de Belém). O que passa do teto, ou cai no domingo, sai no próximo dia útil: cada degrau vale por até 3 dias depois do alvo; passou disso, é dado como perdido (e os degraus seguintes, que dependem dele, não saem).',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-aniversario.ts',
  },
  {
    id: 'chatwoot-alerta-sem-resposta',
    chave: 'CHATWOOT_ALERTA_SEM_RESPOSTA_SLUGS',
    nome: 'Alerta no Chatwoot: paciente sem resposta',
    resumo: 'No CRM, paciente sem resposta há 5 minutos, no horário de atendimento, ganha uma nota de alerta e o aviso ao João.',
    oQueFaz:
      'Quando a última mensagem da conversa é do paciente e ninguém respondeu (nem a equipe, nem a Sofia, nem robô) há 5 minutos, deixa uma NOTA PRIVADA («Paciente sem resposta há N min») com a prioridade da conversa em Alta e avisa no Telegram do João. Uma vez por espera. Nunca escreve ao paciente.',
    pegadinha:
      'Só entre 8h e 20h (seg–sáb) e só para mensagem dos últimos 60 minutos (a volta de uma queda não vira rajada). Agradecimento («ok», «obrigada», 👍) não alerta. Contato com a etiqueta «interno» não alerta. A régua olha a cada 10 minutos, então o alerta chega entre 5 e 15 minutos depois. Se a última mensagem for uma nota privada, a régua não enxerga a espera. Os grupos das unidades no Telegram ainda não existem: o aviso vai só para o João.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-regua.ts',
  },
  {
    id: 'chatwoot-prometeu-sem-marcar',
    chave: 'CHATWOOT_PROMETEU_SEM_MARCAR_SLUGS',
    nome: 'Alerta no Chatwoot: a Sofia disse que marcou e não marcou',
    resumo: 'No CRM, se a Sofia diz que marcou e a consulta não existe, a equipe ganha uma nota para ligar e marcar.',
    oQueFaz:
      'Quando a Sofia diz ao paciente que a consulta está marcada, reservada ou confirmada («fica reservado sexta às 9h», «te espero amanhã») e não há consulta — nem marcada por ela, nem no cartão (a agenda da franquia grava a data na conversa) —, deixa uma NOTA PRIVADA para a equipe ligar e marcar e avisa o João. Um alerta por conversa por dia.',
    pegadinha:
      'Usa o mesmo detector de frases da Kommo (pergunta, oferta e condição não contam). Confere 10 minutos depois da fala, para o caso de o paciente responder e a Sofia marcar em seguida. Paciente em tratamento não alerta. Diferente da Kommo, a franquia é consultada só pela agenda que já preenche a conversa (janela de ontem a 14 dias): marcação da recepção fora dessa janela ainda pode gerar alerta.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-regua.ts',
  },
  {
    id: 'chatwoot-agendamento-perdido',
    chave: 'CHATWOOT_AGENDAMENTO_PERDIDO_SLUGS',
    nome: 'Alerta no Chatwoot: agendamento perdido (sem alarme falso)',
    resumo: 'No CRM, se a Sofia ofereceu horário, o paciente respondeu e nada foi marcado, sai um aviso 90 minutos depois.',
    oQueFaz:
      'Quando a Sofia ofereceu horários e a consulta não foi marcada, 90 minutos depois deixa uma NOTA PRIVADA «agendamento perdido» e avisa o João — só se o paciente RESPONDEU depois da oferta, não adiou (sem «Retomar em»/motivo de espera) e a equipe ainda pode agir (entre 8h e 20h). Um por conversa por dia.',
    pegadinha:
      'Já nasce com o filtro da Kommo embutido (adiou, nunca respondeu, madrugada). A oferta é gravada pela Sofia no ligado a partir de agora: não existe histórico de antes. Marcação feita pela recepção fora da janela da agenda (ontem a 14 dias) ainda pode gerar alerta.',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-regua.ts',
  },
  {
    id: 'chatwoot-aviso-agendamento',
    chave: 'CHATWOOT_AVISO_AGENDAMENTO_SLUGS',
    nome: 'Aviso no WhatsApp quando a Sofia marca (Chatwoot)',
    resumo: 'No CRM, o João recebe no WhatsApp um aviso toda vez que a Sofia marca uma consulta.',
    oQueFaz: 'Avisa no WhatsApp do João, no instante, toda vez que a Sofia marca uma consulta pelo Chatwoot — e para quando. «Só no papel» grava no banco (`chatwoot_regua_disparo`) o aviso que mandaria, sem nota na conversa.',
    pegadinha: 'É por unidade de propósito: ligar na rede toda vira metralhadora. Vale nos primeiros dias de uma unidade nova.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'seco',
    arquivo: 'src/lib/chatwoot-ia.ts',
  },
  // ── UM CÉREBRO SÓ (piloto Parauapebas) ──────────────────────────────────────────────────────
  {
    id: 'chatwoot-um-cerebro',
    chave: 'CHATWOOT_UM_CEREBRO_SLUGS',
    nome: 'Um cérebro só: portão único das mensagens automáticas (Chatwoot)',
    resumo: 'No CRM, o sistema lê a conversa e a agenda antes de cada mensagem automática e decide se manda, adapta ou cala.',
    oQueFaz:
      'Antes de a régua, as retomadas, o encerramento, as rotinas ou o aviso de espera falarem com o paciente, o portão lê a conversa de verdade (última fala do paciente, da equipe — inclusive o celular —, da Sofia e dos robôs, a pausa), a agenda da franquia e o que o sistema já mandou, e decide MANDAR, ADAPTAR (a Sofia escreve uma continuação que lê o histórico, ou um template coerente) ou CALAR. Nada de «encerrado» com consulta marcada, com a Sofia conversando, com a pausa humana ou com o paciente falando por último; nenhum robô fala por cima de outro que falou há menos de 6 h sem resposta. Lembretes de consulta também passam, mas NUNCA deixam de sair: na janela de 24 h a Sofia continua a conversa trazendo data, hora e endereço (senão vai o pronto); fora dela espera 6 h e manda o template; a menos de 2 h da consulta vai o pronto.',
    pegadinha:
      'NASCE DESLIGADA e SÓ EXISTE NA PARAUAPEBAS (as outras mostram «fora»). «Só no papel»: o portão roda para cada envio que ia sair e REGISTRA a decisão em `chatwoot_regua_disparo` (regra `cerebro:<regra>`; o envio segue igual; o texto que a Sofia adaptaria é gerado, até 3 por ciclo — gasta modelo). Ligada: aplica; sem texto da Sofia (desligada, falha, teto do ciclo) o texto pronto NÃO sai e a mensagem espera o próximo ciclo. Depende da régua e, para adaptar, da Sofia do CRM LIGADA. Compare com `tsx src/scripts/um-cerebro-relatorio.ts` antes de ligar. A etapa do cartão NÃO é trocada nesta fase: só se registra a divergência etapa × estado real. A resposta da Sofia a quem volta de «Perdido» (`chatwoot-sofia-resgate`) não passa por aqui: o paciente falou por último e ela já lê o histórico.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-um-cerebro.ts',
    soNasUnidades: ['doutor-hernia-parauapebas'],
  },
  // ── TRAVA DO HORÁRIO NA SOFIA DO CRM (Parauapebas + as 7 que saíram do Kommo) ───────────────────────────────────
  {
    id: 'chatwoot-trava-horario',
    chave: 'CHATWOOT_TRAVA_HORARIO_SLUGS',
    nome: 'Trava do horário na Sofia do CRM (horário que passou, sem consultar a agenda, «manhã ou tarde?»)',
    resumo: 'No CRM, resposta da Sofia com horário que já passou ou «manhã ou tarde?» é refeita com dois horários da agenda.',
    oQueFaz:
      'A mesma conferência que a Sofia do Kommo já faz sobre a resposta pronta, agora na do CRM: horário que já passou, horário oferecido sem ter consultado a agenda neste turno e «manhã ou tarde?» no lugar de dois horários. Ligada, a Sofia consulta a agenda de novo (uma vez) e escreve com a agenda de agora; horário que passou, ou o «manhã ou tarde?» depois de a agenda já ter sido consultada, saem da resposta e dão lugar aos dois horários da agenda.',
    pegadinha:
      'NASCE DESLIGADA em Parauapebas e SÓ EXISTE lá e nas 7 que saíram do Kommo para o CRM em dezembro (Imperatriz, Marabá, Balsas, Araguaína, Rio Verde, Açailândia, Canaã; as outras mostram «fora»). Nas 7, que têm conta própria no CRM, ela nasce em «só no papel» (regra das contas próprias em `automacoes-estado.ts`): a resposta não muda, só anota. «Só no papel»: a resposta sai como sempre e a tela anota uma linha por turno em que a trava agiria (motivo, horários citados, se houve consulta à agenda no turno). Ligada, pode custar UMA chamada a mais ao modelo e à agenda em alguns turnos. Diferença do Kommo: o CRM só guarda as consultas à agenda do turno em curso, então «consulta vencida» não existe aqui e o horário repetido num turno seguinte é «sem consulta» e reconsulta (o Kommo deixaria passar dentro de 3 h). Única tolerância: a resposta que só confirma horário que a ÚLTIMA mensagem da clínica, se for da Sofia e de no máximo 3 h atrás no mesmo dia, tinha oferecido (o dia é o da data em que ela saiu); equipe, lembrete e modelo da régua nunca valem. Não vale para as mensagens que o portão «um cérebro» pede à Sofia, nem com a Sofia desligada.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-trava-horario.ts',
    soNasUnidades: ['doutor-hernia-parauapebas', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba', 'doutor-hernia-balsas', 'doutor-hernia-araguaina', 'doutor-hernia-rioverde', 'doutor-hernia-acailandia', 'doutor-hernia-canaa'],
  },
  // ── RÉGUA SEM RETOMADA PARA CANDIDATO A VAGA (piloto Parauapebas) ─────────────────────────────
  {
    id: 'chatwoot-regua-sem-candidato',
    chave: 'CHATWOOT_REGUA_SEM_CANDIDATO_SLUGS',
    nome: 'Régua sem retomada para candidato a vaga (Chatwoot)',
    resumo: 'Conversa com a etiqueta «currículo», posta pela regra do CRM ou pela equipe, deixa de receber retomadas de paciente.',
    oQueFaz:
      'Quem pede vaga de emprego ou manda currículo (conversa com a etiqueta «curriculo», posta pela regra «Currículo ou vaga de emprego» do CRM ou pela equipe) deixa de receber as retomadas de LEAD da régua: o follow-up de 48, 96 e 120 horas depois de «Perdido» e as retomadas da SDR por etiqueta. Hoje a etiqueta já segura os esquecidos, o ex-lead e o aniversário, mas não esses follow-ups.',
    pegadinha:
      'NASCE DESLIGADA e SÓ EXISTE NA PARAUAPEBAS (as outras mostram «fora»; Caxias e Petrópolis nunca). «Só no papel»: a retomada sai como sempre e o ciclo da régua registra no log (e no contador `candidatoCalaria`) quais calaria. NÃO reconhece fala (a etiqueta vem da regra do CRM ou da equipe), NÃO cala a Sofia, NÃO mexe em etapa, etiqueta, nota, tarefa, métrica nem no que vai para a Meta. Quem tem consulta de pé ou avaliou há pouco já não recebia essas retomadas; lembretes de consulta nunca são tocados. Etiqueta posta por engano numa pessoa que é paciente tira só as retomadas de lead dela (a equipe tira a etiqueta e a retomada volta, se ainda estiver no prazo). Para ligar: «Régua no Chatwoot» precisa estar ligada.',
    risco: 'manda-mensagem',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-regua-candidato.ts',
    soNasUnidades: ['doutor-hernia-parauapebas'],
  },
  // ── SINAIS DE ERRO E REVISÃO DIÁRIA (piloto Parauapebas) ────────────────────────────────────
  {
    id: 'chatwoot-sinais-de-erro',
    chave: 'CHATWOOT_SINAIS_SLUGS',
    nome: 'Sinais de erro e revisão diária das mensagens automáticas (Chatwoot)',
    resumo: 'Todo dia às 7h confere uma amostra (até 60) das mensagens automáticas de ontem e anota as que saíram fora de contexto.',
    oQueFaz:
      'Todo dia às 7h de Belém lê as conversas das últimas 48 h e faz duas coisas SÓ DE LEITURA: (1) registra os «sinais do paciente» — quando ele responde a uma mensagem automática com «já fui», «já marquei», «quem é?», «não marquei nada», «parem»…; (2) passa uma amostra (até 60) das mensagens automáticas de ontem por um juiz (modelo) que marca o que está fora de contexto, com data/hora/valor que não bate, repetido ou com tom errado. Tudo fica no banco e na tela de revisão, com o link da conversa no CRM.',
    pegadinha:
      'NASCE DESLIGADA e SÓ EXISTE NA PARAUAPEBAS. Nunca escreve em conversa, cartão, etiqueta nem etapa e NUNCA fala com paciente, clínica ou grupo. «Seco» = lê, julga e grava na tela, sem zap. «Ligado» manda o resumo ao WhatsApp do JOÃO (e só dele), mas só se `REVISAO_DIARIA_WHATSAPP=ligado` E o Joaoof estiver ligado com `JOAOOF_WHATSAPP` — duas chaves a mais de propósito: ligar a revisão não liga o zap. Cada dia gasta até 60 chamadas do modelo.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/revisao-diaria-worker.ts',
    soNasUnidades: ['doutor-hernia-parauapebas'],
  },
  {
    id: 'extensao-whatsapp',
    chave: 'EXTENSAO_WHATSAPP_SLUGS',
    nome: 'Extensão «Doutor Digital no WhatsApp Web»',
    resumo: 'Nas unidades do CRM novo, a recepção vê o cartão do paciente ao lado do WhatsApp Web e pode pausar ou religar a Sofia.',
    oQueFaz:
      'Libera o painel lateral da extensão do Chrome para a recepção da unidade: ao lado da conversa aberta no WhatsApp Web mostra o cartão do paciente (lead novo ou paciente, etapa no CRM, avaliação e sessões na franquia, se a IA está ativa) e tem os botões «Pausar IA nesta conversa» e «Religar IA». Desligada, ninguém da unidade consegue entrar e as sessões abertas caem na hora.',
    pegadinha:
      'A extensão NUNCA envia mensagem, nunca clica nem digita no WhatsApp e nunca lê o texto das mensagens nem a lista de conversas (risco de banimento do número): só diz qual conversa está aberta. A única escrita é a pausa/religar da IA, a MESMA etiqueta «ia-pausada» do CRM, em conversa da própria unidade. O login é o do CRM da clínica (token próprio, 7 dias, revogável em /api/extensao/tokens). Só unidade do CRM novo (Chatwoot): unidade do Kommo ainda não tem o cartão. Precisa de EXTENSAO_IDS no servidor (o id fixo da extensão) para o navegador aceitar a origem.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/controllers/extensao.controller.ts',
  },
  {
    id: 'capi-whatsapp',
    chave: 'CAPI_WHATSAPP_SLUGS',
    nome: 'Sinal para o anúncio pelos botões da extensão (CAPI)',
    resumo: 'Os botões «qualificado» e «agendou» da extensão avisam a Meta sobre o paciente, se a conversa veio de anúncio.',
    oQueFaz:
      'Quando a recepção aperta «Lead qualificado» ou «Agendou» no painel da extensão do WhatsApp Web, manda UM evento para a Meta (Conversions API for Business Messaging: LeadSubmitted e Purchase) ligado ao anúncio de onde a conversa veio (ctwa_clid), no lugar da etiqueta Lead/Pago que a agência pede que a clínica ponha à mão no app. «Só no papel» não chama a Meta nem para descobrir o dataset: registra e loga «enviaria evento X para a conversa Y (anúncio Z)».',
    pegadinha:
      'Só conversa de anúncio «Clique para o WhatsApp» com ctwa_clid guardado (Parauapebas: o servidor guarda o do Kapso); lead orgânico não gera evento e o botão não grava nada. UM evento por conversa e botão (a Meta não deduplica este caminho; tempo esgotado sem resposta fica «incerto» e não repete). Unidade que já etiqueta à mão: marque etiquetaManual na CAPI_WHATSAPP_CONFIG (JSON por unidade: datasetId, eventoLead, eventoAgendou, valor, etiquetaManual, conviveComChatwootCapi) para não contar em dobro. ATENÇÃO, DOIS ESCRITORES: o chatwoot-capi já manda AddToCart/InitiateCheckout/Purchase quando a etapa muda; o botão «Agendou» (Purchase, como pede a agência) NÃO envia enquanto o chatwoot-capi estiver ativo na unidade, a menos que a configuração tenha conviveComChatwootCapi:true. Convivendo, os dois dividem a MESMA linha capi:<Evento> e sai UM evento por conversa, de quem gravar primeiro: se o botão manda o Purchase antes, o «Fechou tratamento» (valor fixo do chatwoot-capi) NÃO manda o seu depois; se o chatwoot-capi mandou antes, o botão responde «já enviado». Os dois botões não podem ter o mesmo evento (a configuração é recusada). Se a Meta RECUSA o evento (código do anúncio inválido), o botão fica «recusado» e não oferece nova tentativa; token/dataset recusado espera 5 min. Purchase exige valor na configuração. Usa o mesmo token de anúncios da unidade (META_ADS_TOKEN_<SUFIXO>). Não mexe em etapa nem escreve no CRM.',
    risco: 'manda-dado-externo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/capi-whatsapp.ts',
  },
  {
    id: 'sem-promessa-reembolso',
    chave: 'SEM_PROMESSA_REEMBOLSO_SLUGS',
    nome: 'Sofia não promete recibo/nota fiscal que a unidade não oferece, nem garante reembolso do plano',
    resumo: 'A Sofia não promete recibo ou nota que a clínica não emite, nem garante o reembolso do plano.',
    oQueFaz:
      'Trava na SAÍDA da resposta (depois do modelo, antes do paciente). 1) Se a ficha da unidade proíbe ou não diz que emite recibo, nota fiscal ou parecer, a oração que promete («a gente emite recibo pra você pedir reembolso») sai e o valor da consulta fica. 2) Em qualquer unidade, a frase que GARANTE o reembolso («o plano vai reembolsar você», «reembolso garantido») sai: quem decide é o plano.',
    pegadinha:
      'Não grava nada. Ligada, faz TRÊS coisas na unidade: corta texto da resposta (a trava), troca o parágrafo «ATENDE PELO PLANO?» do roteiro de objeções da rede (a regra da unidade vence o roteiro; recibo/nota/parecer só se as fontes dizem) e põe o aviso <convenio_neste_turno> quando o paciente fala de convênio e a unidade tem regra ensinada. Desligada, o prompt é o da main (menos a frase-modelo «A gente emite recibo pra você pedir reembolso», que saiu para todas). Só vale em clínica, e só quando o paciente fala de convênio/plano ou a própria frase fala de plano/reembolso (recibo do Pix, do sinal e de cancelamento não são tocados). A parte «unidade que não oferece» olha o prompt da unidade e as Fontes; quem emite só por regra ensinada, FAQ ou base de conhecimento (Caxias e Petrópolis) pode ter frase correta cortada, por isso as duas ficam de fora em código. Piloto: Araguaína, Boa Vista e Taubaté. TODO antes de abrir para a rede: a trava lê só Unit.systemPrompt e source*; tem que ler também unit_lessons, AgentConfig e a base de conhecimento. Medir antes de abrir para as outras.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/sem-promessa-de-reembolso.ts',
    foraDasUnidades: UNIDADES_SEM_TRAVA_DE_REEMBOLSO,
  },
  {
    id: 'resposta-atropelada-no-envio',
    chave: 'RESPOSTA_ATROPELADA_ENVIO_SLUGS',
    nome: 'Resposta velha não sai depois de o paciente escrever de novo (conferência no instante do envio)',
    resumo: 'Com o alerta de paciente sem resposta ligado, quem escreve de novo antes do envio recebe uma resposta só para as duas.',
    oQueFaz:
      'Hoje a Sofia confere se o paciente mandou outra mensagem ANTES da espera de digitação e do intervalo mínimo entre respostas; quem escreve depois disso recebe a resposta velha e, em seguida, a nova (794 respostas em 30 dias, medido em 08/12/2026). Com a chave ligada a conferência é refeita no instante do envio: a resposta velha é segurada (o mesmo «⏭ Resposta segurada» de sempre) e o turno seguinte responde as duas mensagens de uma vez.',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel». Lá o histórico da execução mostra «🧪 resposta-atropelada-no-envio (só no papel): seguraria» SÓ quando a chave ligada de fato seguraria (passou por todas as regras abaixo, inclusive o teto de 2 seguidas, que o seco conta de verdade sem segurar nada), com quantos segundos a mensagem nova chegou antes do envio; o que a chave ligada deixaria sair aparece como «🧷 Resposta NÃO segurada … (só no papel)» com o motivo. O paciente recebe sempre a resposta de sempre. NUNCA é segurado (registra «🧷 Resposta NÃO segurada» e envia como hoje): (1) turno que MARCOU, REMARCOU, CANCELOU, CONFIRMOU PRESENÇA ou CADASTROU paciente, ou gerou Pix do sinal (a confirmação, o cartão de chegada e o código do Pix saem na mesma etapa do envio e não são refeitos pelo turno seguinte); (2) turno que MUDA A ETAPA do cartão: handoff automático, mover etapa, mover funil, fechar lead ou marcar não-paciente (o cartão sai da etapa liberada na hora e o turno seguinte poderia ser pulado); (3) áudio aceito pelo Kommo sem confirmação; (4) depois de 2 respostas seguradas seguidas ao mesmo paciente; (5) a Sofia pausou neste turno. A resposta segurada vive só na memória do processo (como a «Resposta segurada» de sempre): se o turno seguinte for pulado (pausa, fora do horário) ou falhar, ela não é entregue — por isso, LIGADA, só segura onde o alerta «paciente sem resposta» (alerta-sem-resposta) está ligado E acordado: ele só roda no horário de atendimento (8h–20h, dias de agenda, sem feriado) e esta chave exige o horário também 6 min adiante (o alerta espera 5 min e varre a cada 1 min). Fora disso registra «sem_rede_de_seguranca» ou «fora_do_horario_do_alerta» e envia como hoje. Só vale no caminho do Kommo (webhook). O caminho ANTIGO da segurada (antes da espera de digitação) também deixa de segurar o turno que confirmou algo (marcou, remarcou, cancelou, confirmou presença, cadastrou ou gerou Pix) com a chave LIGADA; em «Só no papel» segue segurando e o histórico mostra «🧷 … não seguraria (caminho antigo)».',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/atropelada-no-envio.ts',
  },
  {
    id: 'resposta-segurada-nao-some',
    chave: 'RESPOSTA_SEGURADA_NAO_SOME_SLUGS',
    nome: 'A equipe fica sabendo da resposta que a Sofia segurou e não chegou ao paciente',
    resumo: 'Se a resposta da Sofia foi segurada e nada chegou ao paciente, o cartão ganha uma nota para a recepção responder.',
    oQueFaz:
      'Quando o paciente escreve de novo enquanto a Sofia responde, a resposta velha é segurada e o turno seguinte responde as duas mensagens. Em 3% dos casos (65 de 2.119 em 30 dias, medido em 08/12/2026) nenhuma resposta chegou em 60 min; na maioria (74%) uma pessoa ou uma regra tinha parado a Sofia de propósito. Com a chave ligada, quando o turno seguinte termina sem entregar nada ao paciente, o cartão ganha uma NOTA com o que a Sofia tinha pronto e por que não saiu; a recepção só ganha uma TAREFA quando ninguém decidiu parar (a Sofia calou, o envio falhou, erro no turno).',
    pegadinha:
      'NASCE DESLIGADA; comece em «Só no papel»: o histórico da execução mostra «🧪 resposta-segurada-nao-some (só no papel): avisaria (nota)» ou «(nota + tarefa)» e o motivo, e o Kommo não é tocado. NUNCA envia mensagem ao paciente: reenviar a resposta velha contrariaria quem pausou a Sofia, e 1 em cada 6 seguradas cita dia ou hora que pode já ter passado. O texto da nota passa pela verificação de saída; se ela acusar, a nota sai SEM o texto. A nota é interna (o paciente não vê) e nunca leva texto do paciente. A mesma segurada gera uma nota só (marca por segurada), e a tarefa respeita a da recuperação de turnos, a do alerta «paciente sem resposta» e a de entrega falha. Não cobre o reinício do serviço no meio do turno (a recuperação do start já retoma o turno e restaura a resposta).',
    risco: 'cria-tarefa',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/segurada-nao-some.ts',
  },
  {
    id: 'convenio-nota-parecer',
    chave: 'CONVENIO_NOTA_PARECER_SLUGS',
    nome: 'Convênio: citar nota fiscal e parecer já na primeira resposta',
    resumo: 'Se a clínica ensinou à Sofia que emite nota ou parecer, quem fala de convênio pode ouvir isso já junto do valor.',
    oQueFaz:
      'Quando o paciente fala de convênio e a ficha ou uma regra ensinada da unidade diz que ela emite nota fiscal e parecer, a Sofia cita SÓ os documentos que essa frase cita (os dois, ou só um) JUNTO do valor já na primeira resposta («R$ 200, com nota fiscal e parecer, para você pedir o reembolso ao seu plano, conforme as regras dele»), sem esperar o paciente perguntar de recibo. Medido numa unidade de piloto desde 04/12: 0 de 6 primeiras respostas sobre convênio citavam nota fiscal ou parecer.',
    pegadinha:
      'Só tem efeito onde a trava `sem-promessa-reembolso` também está ligada (é ela que monta o bloco do turno). Faz DUAS coisas em código: o bloco <convenio_neste_turno> manda citar os documentos, e a trava de saída não corta nota fiscal/parecer quando uma regra ENSINADA da unidade diz que ela emite ESSE documento. O que a regra não cita segue cortado, e recibo só passa na frase que fala do pagamento (Pix, sinal): «a gente te entrega o recibo também» numa conversa de convênio continua saindo. NUNCA libera a promessa de que o plano reembolsa: «o plano vai reembolsar você» continua saindo em toda unidade. Não muda a regra nem o roteiro da unidade: se eles mandam esperar a pergunta («se perguntarem de recibo»), a regra/roteiro da unidade precisa ser ajustado também (dado da unidade, não código), senão o modelo recebe duas ordens. Caxias e Petrópolis nunca. FORMA DA REGRA (importante): a regra da unidade só AUTORIZA por uma frase canônica e fechada, no presente: [a clínica|a unidade|nós] emite/emitimos, fornece/fornecemos ou entrega/entregamos + os documentos (recibo, nota fiscal, parecer [fisioterapêutico]) ligados por «,» ou «e» + no máximo uma destas caudas: «após/depois do pagamento», «para o paciente», «para você», «ao paciente», «do atendimento», «da consulta», «de cada consulta», «a cada consulta», «para (o paciente|você) pedir/solicitar/tentar [o] reembolso [ao plano]», terminando em ponto, «!» ou fim de linha. Exemplo: «Emitimos nota fiscal e parecer fisioterapêutico para o paciente pedir reembolso ao plano.» QUALQUER outra palavra na frase, ou frase com «?», «:», «;», não autoriza nada. E o mesmo documento citado em QUALQUER outra frase das regras ensinadas (e dos textos da ficha que têm frase canônica; antes ou depois, com negação, restrição, dois-pontos, o que for) tira a autorização desse documento; a frase LOGO DEPOIS da canônica também tira, mas só por uma lista curta e FECHADA de formas (não, nunca, jamais, nem, sem, exceto, salvo, menos, apenas, somente, só, indisponível, suspenso, cancelado, encerrado, «para empresas/PJ»): «Só para PJ.», «Exceto aos sábados.», «Suspenso.» tiram; «Descontinuado.», «Estão temporariamente fora do ar.», «Mas isso acabou.» e «Depende do plano.» NÃO tiram. RESTOS DECLARADOS (o código NÃO vê, e a conferência humana antes de ligar tem de ver): restrição ANTES da canônica separada por «:» («Só para pessoa jurídica: emitimos nota fiscal.»); restrição em OUTRA regra ensinada que não cita o documento («Suspenso até segunda ordem.»); restrição duas ou mais frases depois da canônica; e a ficha: a regra ensinada vale mais que a ficha, então se a regra autoriza o bloco manda citar MESMO que a ficha negue o documento (medido com «Nota fiscal: não emitimos.» na ficha). A frase da ficha só é copiada pelo bloco se for canônica; com restrição («Emitimos nota fiscal apenas para pessoa jurídica.») o bloco cita o documento sem copiá-la. Antes de ligar, uma pessoa lê A FICHA INTEIRA e TODAS as regras ensinadas (restrição antes, depois e em outra regra). Regra em texto livre (ex.: «a consulta sai por R$ 200 e emitimos nota fiscal e parecer», «nota fiscal e parecer: sim») deixa de autorizar: o resultado é a trava de hoje, o lado seguro. Quem BARRA (a fala da Sofia) erra para barrar: «parecer fisioterapêutico/médico/técnico/do especialista» é sempre documento; se a resposta fala de nota, recibo, laudo, documento, plano, convênio, operadora, seguro ou reembolso, TODO «parecer» é documento (inclusive o verbo); recibo só passa se o TEXTO INTEIRO não falar de plano, convênio, operadora, seguro ou reembolso; outro documento (laudo, declaração…) é barrado se o plano aparece em QUALQUER frase da resposta. TEM MODO SECO: em «seco» o prompt e a trava de saída são os de hoje (nada muda no que a Sofia diz) e ficam DOIS tipos de passo no rastro, sem texto de paciente: (1) em cada turno de convênio, UM passo «📄 seco: convenio-nota-parecer — o bloco mandaria citar <documentos> na 1ª resposta» ou «— não autorizaria nenhum documento (<motivo>)», inclusive com a lista vazia; (2) quando a trava de hoje corta algo, «📄 seco: autorizaria/barraria — convenio-nota-parecer», com os documentos e quantas orações ela corta.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/convenio-nota-parecer.ts',
    foraDasUnidades: UNIDADES_SEM_TRAVA_DE_REEMBOLSO,
  },
  {
    id: 'explicar-consulta-ao-marcar',
    chave: 'EXPLICAR_CONSULTA_AO_MARCAR_SLUGS',
    nome: 'Explicar a consulta quando o paciente aceita o horário',
    resumo: 'Se a unidade cadastrou o texto «como é a consulta», a Sofia o resume em 1 ou 2 frases quando o paciente aceita horário.',
    oQueFaz:
      'Quando o paciente ACEITA um horário que a Sofia acabou de oferecer e a conversa ainda não explicou como é a consulta, a Sofia explica em 1 ou 2 frases junto do passo seguinte (pedir o nome/telefone ou confirmar), usando o texto «COMO É A CONSULTA» cadastrado na ficha da unidade. Hoje esse texto só sai quando o paciente pergunta: 0 de 3 casos reais medidos numa unidade de piloto explicaram a consulta antes de marcar.',
    pegadinha:
      'EXIGE o texto «COMO É A CONSULTA» na ficha (produtos, negócio ou roteiro): unidade sem ele nada muda, e hoje NENHUMA unidade ativa tem esse rótulo (medido em 08/12; só uma unidade já desligada tinha) — antes de ligar, cadastrar o texto. A conferência «a conversa já explicou?» é em código (pelo menos 5 trechos de 3 palavras e 15% do texto da ficha numa mesma fala da Sofia), não um pedido ao modelo. Aceite é ESTRITO: logo depois de a Sofia oferecer horário e perguntar sobre ele, fala curta só com palavras de aceite («sim», «pode ser», «às 9», «o primeiro»); com DOIS OU MAIS horários na oferta, «ok», «sim», «beleza» e «ok obrigada» não escolhem nenhum: só vale a hora, «primeiro/segundo», o dia ou o turno da oferta. «ok, vou ver com meu marido» e «sim» a outra pergunta NÃO são aceite. O texto da ficha nunca é uma linha de outro rótulo («Formas de pagamento: …»): rótulo com a instrução na mesma linha só rende texto se a instrução traz o conteúdo («explique que …») OU se a linha termina em dois-pontos, «abaixo», «a seguir» ou «seguinte» (aí o texto vem das linhas de baixo). LIMITE CONHECIDO: esse fim de linha vence o «explique que …», então «…o resultado sai no dia seguinte» puxa a linha de baixo, que pode ser de outro assunto (a main é mais larga: puxa a linha de baixo sempre que há instrução na linha, sem olhar o fim); a leitura da ficha tem de olhar isso. O bloco não afirma que ele aceitou: manda ignorar o aviso se ele não aceitou. Vira um bloco <explicar_consulta> no fim do prompt do turno e deixa um passo no rastro («📖 Explicar a consulta: bloco entrou»), gravado em toda chamada do modelo que não vem logo depois de uma ferramenta: com `validar-antes-de-enviar` ligada e turno sem ferramenta, o mesmo passo sai 2 vezes no MESMO rastro. Por isso a medição conta RASTROS DISTINTOS, nunca passos. TEM MODO SECO: em «seco» o prompt NÃO leva o bloco e a resposta é a de sempre; só fica o passo «📖 seco: entraria — explicar a consulta» (motivo e contagem de palavras, sem texto de paciente nem da ficha) para medir quantas vezes entraria (mesma regra: pode sair 2 vezes no mesmo rastro; contar rastros distintos). O texto tirado da ficha perde a PRIMEIRA frase (e as seguintes) que tenha palavra de dinheiro (valor, preço, custa, pagamento, investimento, reais, à vista, desconto, taxa…) OU qualquer número que não seja duração (dígito ou por extenso, como «250», «10x», «duzentos»; só vale número seguido de hora(s)/h/min/minuto(s)); abaixo de 60 caracteres vira «sem texto». Isso é regra de código, NÃO garantia: antes de ligar, uma pessoa lê o texto que o código tira da ficha REAL da unidade e confere que não há nenhum número fora de duração nem palavra de dinheiro, GÍRIA incluída («fica uma nota», «cinquentinha», «de graça», «cortesia»: o código NÃO corta isso, só palavra de dinheiro da lista e número fora de duração) (o seco só conta passos, não lê dinheiro). «o último/primeiro» que contradiz dia, turno ou hora da mesma fala não é aceite; botão sem dia, turno ou hora («Confirmar», «Remarcar», «Cancelar») não é opção de horário. «Confirmar» não tem regra própria, nem na pergunta nem na resposta do paciente: vale o que a main já fazia (pergunta com horário, agendamento ou reserva; resposta «sim», «pode», «confirmo»…). «Posso confirmar a consulta?», «Posso confirmar pra você?», o botão «Confirmar» e a fala «pode confirmar» NÃO são aceite, igual à main. RESTO DECLARADO (já é assim na main, a leitura da amostra do seco tem de olhar): por causa de «horário/agend/reserv» na lista de PERGUNTA_DO_HORARIO, o «sim» ainda é aceite em «Antes de confirmar o horário, qual seu e-mail?», «Pra eu confirmar o agendamento, seu nome completo é esse mesmo?», «Posso confirmar a reserva no nome da sua mãe?» e «Você quer que eu confirme o horário ou prefere falar com a recepção?». Caxias e Petrópolis nunca.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/explicar-consulta.ts',
    foraDasUnidades: UNIDADES_SEM_TRAVA_DE_REEMBOLSO,
  },
  {
    id: 'regua-quente',
    chave: 'REGUA_QUENTE_SLUGS',
    nome: 'Lead só é «Quente» com prova de que quer marcar',
    resumo: 'A Sofia marca «Quente», o sistema confere a conversa e, sem prova de que o paciente quer marcar, grava «Morno».',
    oQueFaz:
      '«Quente» vira QualifiedLead na Meta. O código (sem modelo) exige que o paciente tenha marcado ou aceitado um horário oferecido, e não seja de outra região. Sem prova grava «Morno» (segue gerando LeadSubmitted) e sobe depois se a prova aparecer. Só no Kommo.',
    pegadinha:
      'Medido em 14–28/12: de 180 «Quente», ficam 25; o QualifiedLead cai junto. Nunca desce quem já está Quente. No «só no papel» não muda nada: anota os passos «SECO: a régua do Quente gravaria Morno» e «SECO: … aceitaria Quente».',
    risco: 'escreve-campo',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/regua-quente.ts',
  },
  {
    id: 'preco-depois-da-dor',
    chave: 'PRECO_DEPOIS_DA_DOR_SLUGS',
    nome: 'Valor da consulta depois da dor (regra da Suzanne)',
    resumo: 'Quem já contou a dor, ou pergunta o valor pela 2ª vez, recebe o valor da consulta na hora, com dois horários.',
    oQueFaz:
      'Regra da Suzanne (18/12): quem pergunta o valor da consulta SEM ter contado o que sente ouve uma pergunta sobre a dor (1ª vez); quem JÁ contou a dor, OU pergunta o valor pela 2ª vez, OU diz que só quer o valor/não quer contar, recebe o valor NA HORA, na mesma mensagem, com 2 horários reais. O texto sozinho não segura (Salto e Tatuí têm as lições e seguram 24 de 43; as 9 da Suzanne seguraram 61 de 131 depois da dor), então o código confere a resposta pronta ANTES de enviar: se o paciente pediu o valor da CONSULTA nesta mensagem, a condição acima vale e a resposta não tem «R$», a Sofia refaz UMA vez com a instrução de dizer o valor da unidade (das fontes) e de oferecer 2 horários da agenda (consultando-a se preciso). «Já contou a dor» = queixa gravada no cartão (dado estruturado) ou fala anterior do paciente com assunto clínico; a fala da própria rajada do pedido não conta (primeiro contato «de cara»). Valor do TRATAMENTO/sessões nunca dispara. Kommo (agent/graph.ts) e CRM (lib/chatwoot-trava-preco.ts). Cada vez que age deixa UM passo no rastro «💲 Valor da consulta depois da dor» (sem texto de paciente): contar por título.',
    pegadinha:
      'Se a refeita TAMBÉM vier sem o valor (medido na bateria de 18/12 com o texto novo: Balsas e Marabá ainda seguraram), o CÓDIGO põe a frase do valor da unidade (a das fontes, a mesma do bloco do 2º pedido) ANTES da resposta que já ia sair: o valor é o das fontes, nunca inventado, e o paciente não fica sem resposta. Efeito colateral: a frase da Sofia que vem depois pode soar como «mas antes me conta…» logo após o valor. Fontes sem os dois valores claros: sai a resposta original. O passo no rastro diz qual caminho foi. Em «só no papel» NÃO há 2ª chamada ao modelo nem frase posta: só o passo «SECO: … seria refeita» (e uma linha em «só no papel» no CRM). O texto da regra (lição «unidade» igual nas 9) precisa estar aplicado: sem ele o modelo recebe a ordem do código e a lição contrária (Rio Verde: «nunca segure o preço»). Só vale nas 9 unidades da Suzanne, nas gêmeas -resgate e em Boa Vista (regra de preço própria, taxa de reserva obrigatória: a frase do valor é «R$ 350 no total: R$ 100 antecipado no Pix + R$ 250 no dia», nunca a da Suzanne, e depois dos horários vai o pedido do antecipado); Salto, Tatuí e as outras clínicas nunca (o código recusa mesmo com linha gravada).',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/preco-depois-da-dor.ts',
    soNasUnidades: [...UNIDADES_DA_REGRA_DE_PRECO, ...UNIDADES_COM_REGRA_DE_PRECO_PROPRIA],
  },
  {
    id: 'frase-repetida',
    chave: 'FRASE_REPETIDA_SLUGS',
    nome: 'Frase que a Sofia já disse voltando igual — só mede',
    resumo: 'Só mede: anota quando a Sofia repete uma frase que já tinha dito; não corta nem muda a resposta.',
    oQueFaz:
      'Depois que o modelo escreve, compara cada frase com as últimas 6 falas da própria Sofia. Frase quase igual (80% das palavras em comum, com o mesmo dia e hora) = repetida: deixa UM passo no rastro («🔁 seco: repetiria — pergunta repetida; cortaria 12 de 31 palavras») para medir quantas vezes isso acontece. NÃO corta, NÃO refaz e NÃO chama o modelo: a resposta que sai é a de sempre. O caso real é o fecho «Posso seguir e marcar a consulta pra terça, 10h ou 16h?» voltando depois de outras trocas.',
    pegadinha:
      'Só registra, em «seco» E em «ligado» (nesta versão os dois são o mesmo; o corte de verdade só entra em outro PR, depois de ler os disparos). O passo não leva texto de paciente: só o motivo e as contagens. Nunca registra: turno que marcou/confirmou consulta, frase com valor em R$, endereço, link, telefone/chave Pix, a consulta ou SESSÃO que ele já tem (lembrete, confirmação de presença), aviso de urgência, PEDIDO DE DADO DA MARCAÇÃO (nome em qualquer redação, nascimento, CPF, e-mail, telefone), botões, frase curta (menos de 6 palavras), a MESMA oferta com outro dia ou hora SE o dia/hora estiver num formato que o código reconhece, e AFIRMAÇÕES quando o paciente fez uma pergunta neste turno (com ou sem «?»; só as perguntas da Sofia são conferidas). LIMITES, que fazem a medida contar a MAIS: (1) o formato de hora é uma LISTA de formas («9h», «10h30», «10h30min», «9 horas», «10hs», «10 hrs», «às 9:00»); outros formatos («às 9 da manhã» × «às 10 da manhã», «às nove», «9 e meia», «10.30», «2 da tarde») não são lidos como hora, e uma oferta nova nesses formatos é REGISTRADA como repetida; (2) o detector de pergunta do paciente também é uma LISTA de formas: pergunta sem «?» fora da lista conta como não-pergunta e a afirmação repetida É registrada («funciona sábado», «tem algum desconto», «serve pra hérnia», «preciso levar algo», «vocês ficam em qual bairro»; na amostra do sênior, 13 de 30 perguntas novas foram reconhecidas); (3) o passo é gravado na volta do agente em que a análise roda: em turno que o `validar` refaz fica gravada a PRIMEIRA volta (que pode não ser a que saiu) e a que saiu não é gravada. Por isso a leitura do seco é humana, por amostra. Roda depois das travas de nome e de pergunta respondida e nunca em resposta fixa do código. Caxias e Petrópolis nunca.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/frase-repetida.ts',
    foraDasUnidades: UNIDADES_SEM_TRAVA_DE_REEMBOLSO,
  },
  {
    id: 'modelos-inteligentes',
    chave: 'MODELOS_INTELIGENTES_SLUGS',
    nome: 'Modelos de mensagem consultados pela Sofia (e registrados)',
    resumo: 'Onde há modelos de mensagem cadastrados, a Sofia os consulta antes de responder; o uso de cada um fica registrado.',
    oQueFaz:
      'A Sofia passa a CONSULTAR os modelos de mensagem da unidade (finalidade, quando usar, quando não usar) em vez de ler uma lista de gatilhos no prompt, e cada turno deixa uma linha no registro: usou o modelo, escreveu livre havendo modelo, consultou e nenhum servia, ou não havia modelo. «Só no papel» monta o catálogo e REGISTRA; não oferece a ferramenta e o prompt fica igual. «Ligado» oferece a ferramenta `consultar_modelos` e troca a lista de respostas prontas do prompt por uma linha curta. Nunca escreve no cadastro da Meta nem refaz a resposta.',
    pegadinha:
      'NASCE DESLIGADA: desligada, 0 leitura e 0 chamada a mais e o prompt é byte a byte o de sempre. O detector do seco usa o GATILHO cadastrado na fala do paciente como sinal de «havia modelo para isto» (só para medir; quem escolhe, quando ligado, é a IA pelo contexto), então ele conta a MAIS quando o gatilho aparece sem ser o assunto («valor» numa frase sobre outra coisa). Modelo sem finalidade cadastrada cai no mapa de padrões em código; o que nem ele cobre aparece como «SEM FINALIDADE» para a IA. Nesta versão a Sofia só ESCREVE a partir de modelo da unidade: modelo aprovado na Meta fica no catálogo mas o envio dele é de outra entrega. A tabela `modelo_decisoes` guarda ids e, só com a chave LIGADA, uma frase de situação escrita pela IA (número, e-mail e link são tirados; nome ou diagnóstico PODEM passar — resolver antes de ligar); em «Só no papel» essa frase fica vazia. Nunca guarda o texto da conversa. Turno em que o código trocou a resposta (guardrail, confirmação padronizada) não vira linha.',
    risco: 'comportamento',
    temSeco: true,
    quandoVazio: 'desligado',
    arquivo: 'src/agent/modelos-inteligentes.ts',
  },
  {
    id: 'webhook-exige-segredo',
    chave: 'WEBHOOK_EXIGE_SEGREDO_SLUGS',
    nome: 'Entradas de fora exigem prova (webhook do Kommo, Salesbot e widget)',
    resumo: 'Entradas de fora do sistema passam a exigir prova de origem; as que não provam são recusadas.',
    oQueFaz:
      'Exige prova de origem nas entradas de fora: webhook do Kommo, Salesbot e widget. «Só no papel» anota no log «RECUSARIA» com o motivo (sem segredo na URL, conta do Kommo diferente, JWT do widget ausente ou inválido, entrada manual sem chave de serviço, acima do limite de taxa) e deixa passar. «Ligado» responde 401 (ou 429) e a IA nem roda.',
    pegadinha:
      'NASCE DESLIGADA: desligada tudo segue como sempre e o log só registra (uma linha por minuto) o que chegou sem prova. Para o webhook do Kommo/Salesbot a prova é um segredo na própria URL (`?k=`, o Kommo não aceita cabeçalho), então ANTES de ligar é preciso recadastrar a URL no Kommo daquela conta; ligar sem isso faz o Kommo receber 401 e DESLIGAR o webhook sozinho (mais de 100 falhas em 2 h) — por isso exige o «só no papel» conferido antes. Unidades sem `kommo_subdomain` não têm como provar a conta. Precisa de WEBHOOK_SEGREDO_MESTRE no .env (sem ele, «ligado» recusa tudo). A Meta tem chave própria. LIGUE POR CONTA KOMMO (todas as slugs do mesmo kommo_subdomain juntas): se QUALQUER unidade da conta está ligada, as irmãs também exigem prova, porque a etapa do cartão pode trocar a unidade depois do portão. Para entrar em «só no papel» use ESTA tela: pôr a slug na variável WEBHOOK_EXIGE_SEGREDO_SLUGS do .env LIGA de verdade (e `*` liga até quem não tem conta Kommo cadastrada). Roteiro interno de virada, fora do repositório.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/webhook-entrada.ts',
  },
  {
    id: 'webhook-meta-exige-assinatura',
    chave: 'WEBHOOK_META_EXIGE_ASSINATURA_SLUGS',
    nome: 'Webhook da Meta exige assinatura (app secret da unidade)',
    resumo: 'As mensagens vindas da Meta passam a exigir a assinatura da clínica; sem ela são recusadas e a Sofia nem roda.',
    oQueFaz:
      'Exige a assinatura da Meta (X-Hub-Signature-256) nas rotas /meta, /instagram e /facebook: precisa do app secret da unidade e do corpo cru. «Só no papel» anota «RECUSARIA» (meta_sem_app_secret / meta_sem_corpo_cru / meta_assinatura_invalida) e deixa passar. «Ligado» responde 401 e a IA nem roda. Também aplica o limite de taxa.',
    pegadinha:
      'NASCE DESLIGADA. Ligar numa unidade SEM app secret gravado faz a Meta receber 401 em tudo (e a Meta pode desinscrever o webhook): confira o app secret antes (unidade sem app secret gravado é recusada). Separada da chave do Kommo de propósito: a unidade pode usar um canal e não o outro. Roteiro interno de virada, fora do repositório.',
    risco: 'comportamento',
    temSeco: true,
    exigeSecoAntes: true,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/webhook-entrada.ts',
  },
  {
    id: 'registro-do-contexto',
    chave: 'REGISTRO_DO_CONTEXTO_SLUGS',
    nome: 'Registro do que entrou no contexto da Sofia (por turno)',
    resumo: 'Guarda, a cada resposta da Sofia, o que ela recebeu para responder, sem mudar nada na conversa.',
    oQueFaz:
      'Quando a Sofia monta uma resposta (no Kommo e no CRM Atende), grava UMA linha dizendo o que entrou no contexto enviado ao modelo e o que ficou de fora: histórico (total, enviado, cortado), memória do lead, consulta, etapa do cartão, paciente na franquia, conversa com outra Sofia, base de conhecimento, lições, modelos, o tamanho do prompt e as leituras que falharam. «Entrou» é o que saiu como texto no prompt: leitura que veio mas não rendeu texto fica «vazia». Ainda não há tela; a leitura é pela API.',
    pegadinha:
      'NASCE DESLIGADA. Só LÊ e anota: não muda o prompt, a resposta, o tempo nem a ordem do turno (a gravação não é esperada; falha de gravação vira aviso no log, no máximo um por minuto com a contagem). SEM texto de paciente, nome ou telefone: só contagens, situações, ids e tamanhos (o texto completo já mora em llm_calls.request_body, mascarado). Não tem «só no papel»: ligada, grava. No CRM Atende vale por unidade E pela lista de automações da caixa (caixa com lista precisa listar `registro-do-contexto`). ONDE GRAVA, caminho por caminho: Kommo: o turno que passa por processAgent (webhook de mensagem, widget, Ponte, atendimento adiado, recuperação de turnos), depois que o grafo TERMINA sem lançar erro, mesmo que a resposta seja segurada ou descartada logo adiante. Isso inclui a falha do modelo que cai no plano B (o grafo termina com a resposta de contingência) e o teto do mês estourado (grava uma linha SEM fontes de contexto: o prompt nem foi montado; só a conversa oficial pode constar). Turno em que o grafo lança erro ou estoura o tempo NÃO grava. NÃO grava: as rotas salesbot e Meta do Kommo (montam o grafo sem coletor). CRM Atende: toda rodada em que a Sofia devolveu um resultado, inclusive no modo seco (a resposta vira nota), quando a resposta é descartada depois e quando o modelo não escreveu texto (`semResposta`: a linha existe e o contexto que ele recebeu consta); a rodada em que a Sofia não devolveu resultado nenhum (falha do modelo ou das ferramentas), o teto diário e a passagem para a equipe antes de montar o contexto NÃO gravam. Leitura: GET /api/contexto-registros (só SUPER_ADMIN). A tabela não tem limpeza automática: defina retenção antes de ligar em unidade de volume.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/registro-do-contexto.ts',
  },
  {
    id: 'falha-nao-e-silencio',
    chave: 'FALHA_NAO_E_SILENCIO_SLUGS',
    nome: 'Leitura que falha é dita à Sofia (nova tentativa e aviso)',
    resumo: 'Se a Sofia não consegue conferir a consulta do paciente, tenta de novo e avisa, em vez de dizer que não existe.',
    oQueFaz:
      'No Kommo, quando a leitura da memória do lead, da consulta do cartão, da etapa do cartão ou do paciente na franquia FALHA ao montar o prompt, a fonte é tentada de novo UMA vez (pausa de 150 ms e teto de 2 s, e só se a 1ª falha foi rápida: menos de 3 s). EXCEÇÃO: a etapa do cartão não é tentada de novo quando outro caminho já leu e guardou a falha antes do prompt, o que é o caso de quem tem `etapa-no-estado` ligada (as três pilotos): o `situar` lê primeiro, guarda a falha, e o prompt só a repete como aviso. Se falhar de novo, entra no prompt um bloco curto dizendo o que não pôde ser conferido e como agir («não afirme nem negue consulta; diga que vai confirmar»), salvo quando algum dado de consulta já está no prompt (ver a pegadinha); sem a chave, o bloco simplesmente some e o modelo trata «não consegui conferir» como «não existe». A falha da etapa continua guardada pelos mesmos 90 s do serviço (para o grafo e os workers não voltarem a perguntar ao Kommo por causa da chave), mas é dita como FALHA no prompt, nunca como «sem etapa». Com `consulta-pelo-telefone` ligada, a busca pelo telefone que falha ou estoura o teto também gera o aviso do cadastro (sem nova tentativa: o teto dela já foi gasto). Cada nova tentativa e cada aviso ficam no `detalhe` da fonte do registro do contexto (nova_tentativa_deu_certo, falhou_apos_nova_tentativa, nova_tentativa_estourou_o_tempo, falhou_sem_nova_tentativa, falha_recente_nao_leu_de_novo, busca_pelo_telefone_falhou, busca_pelo_telefone_estourou_o_tempo).',
    pegadinha:
      'NASCE DESLIGADA: desligada, o que vai ao modelo é byte a byte o de sempre. Não tem «só no papel» (o aviso muda o prompt). Só vale quando o cartão existe (Kommo); o CRM Atende monta o prompt sem cartão e não é tocado. ATRASO que a chave acrescenta: só com falha RÁPIDA (menos de 3 s), no máximo 150 ms + 2 s por fonte (memória, consulta e etapa são lidas juntas; a ficha na franquia vem depois, então com as duas falhando rápido o pior caso soma, cerca de 4,3 s). Falha LENTA (3 s ou mais) não acrescenta tempo nem chamada: o aviso entra direto. Fonte que acabou de falhar fica 10 s sem ser lida de novo naquele cartão (nem nas voltas de ferramenta do mesmo turno), com o aviso mantido, salvo se já houver resposta em cache; a etapa segue o cache de 90 s do serviço (falha guardada, de quem for, não é relida: só a nova tentativa da própria leitura passa por cima). Por isso, depois de uma falha da etapa o aviso pode durar até 90 s, mesmo que o Kommo já tenha voltado, e com `etapa-no-estado` ligada isso vale até para um soluço de 50 ms (sem nova tentativa: 1 leitura e 90 s de «vou confirmar»); é o mesmo prazo em que, sem a chave, o prompt ficava calado. Quando algum dado de consulta já está no prompt (a consulta do cartão em qualquer estado, o bloco da ficha na franquia (próximo agendamento, nenhum agendamento futuro, já atendido ou em tratamento) ou o cadastro pelo telefone), saem do aviso TODAS as linhas que falam de consulta (agenda, etapa e ficha na franquia), porque seriam contradição; a linha da memória fica; o registro segue dizendo que a fonte falhou. O freio de 10 s daquela fonte naquele cartão é solto quando a ferramenta da Sofia marca ou muda a consulta (`esqueceConsulta`) e quando um robô move o cartão (parados, perdido-reabre e fecha-quente-morno chamam `invalidarEtapa`). O `mover_etapa` da Sofia NÃO chama `invalidarEtapa`: depois de ela mover o cartão, o aviso da etapa pode durar até 90 s. A nova tentativa da etapa também não acontece enquanto a fila do Kommo estiver atrasada, e essa fila é UMA só para o processo inteiro: um 429 de uma conta desliga a nova tentativa nas outras unidades também (lado seguro do erro). A consulta cuja checagem na franquia falha (franquia fora do ar) JÁ virava «horário não confirmado» no prompt e continua assim: o aviso novo cobre a leitura que antes sumia (banco da consulta, etapa, memória, ficha na franquia, busca pelo telefone). EXCEÇÃO: se a ficha na franquia falha e a consulta do cartão está vencida (desmarcada, faltou ou já passou), o prompt já traz o bloco da consulta, a linha da ficha sai; se só a ficha falhou, o prompt fica igual ao de hoje. A busca pelo telefone fica 3 min em falha guardada no serviço, e o aviso dura esses 3 min. Convive com `registro-do-contexto` (que mostra o desfecho) e é independente dele: sem o registro ligado, a nova tentativa e o aviso valem do mesmo jeito.',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/leitura-com-nova-tentativa.ts',
  },
  {
    id: 'chatwoot-enxerga-paciente',
    chave: 'CHATWOOT_ENXERGA_PACIENTE_SLUGS',
    nome: 'Sofia do CRM enxerga o paciente (histórico completo, quem falou e a agenda da franquia)',
    resumo: 'No CRM, a Sofia lê a conversa toda sabendo quem falou e confere a consulta do paciente na franquia.',
    oQueFaz:
      'Ligada, a Sofia do CRM Atende recebe, junto da conversa: (1) o histórico além das últimas mensagens, até 60 falas e 16 mil caracteres (nunca menos do que recebia antes); (2) nas falas da clínica, a marca de quem falou: «[Equipe da clínica]» para a recepção e o celular da unidade, «[Mensagem automática]» para modelos e avisos, e «[Sofia]» só quando uma mesma fala junta a equipe e ela; as marcas são tiradas do texto que ela escreve antes de ir ao paciente; (3) o que a franquia da PRÓPRIA unidade tem no telefone da conversa: agendamento de pé, última consulta atendida (últimos 90 dias) e tratamento em andamento, só quando o número completo (DDD e número) é o do cadastro, e com a instrução de confirmar em nome de quem está antes de citar data ou tratamento; número que não bate inteiro só rende o aviso de que existe cadastro, e cadastro sem agendamento, sem consulta nos últimos 90 dias e sem tratamento não manda bloco nenhum. Se a franquia não puder ser lida (erro, tempo de 3 s ou índice de telefones ainda não pronto), ela recebe um aviso para não afirmar nem negar consulta e dizer que vai confirmar. EXCEÇÃO: quando a franquia não acha o telefone ou não pode ser lida, mas os campos da conversa (data_consulta e hora_consulta) trazem consulta de hoje com hora ainda por vir, ou de dia futuro, com situação vazia, Agendado ou Confirmado, ela recebe no lugar o bloco «CONSULTA REGISTRADA NOS CAMPOS DESTA CONVERSA»: só dia, hora, situação e categoria, com o aviso de que nada foi conferido agora no sistema da clínica e pode estar desatualizado, e a ordem de confirmar em nome de quem está antes de citar (os campos podem vir do robô da agenda, da equipe, da Sofia ou da importação do Kommo; Remarcado fica de fora de propósito). Se o que veio da franquia divergir do que a equipe ou o paciente disseram na conversa, ela recebe a ordem de não afirmar data. Vale em toda caixa da unidade em que a Sofia atende paciente: a caixa sem lista de automações recebe, e a caixa com lista só recebe se a lista citar `chatwoot-enxerga-paciente` (o 0153 cita). Nada disto foi medido em produção.',
    pegadinha:
      'NASCE DESLIGADA. Não tem «só no papel»: ligada, muda o que a Sofia lê e diz. Só LÊ (Chatwoot e franquia), nunca escreve; vale por unidade e por caixa, como toda outra chave (decisão do dono, 15/12/2026, «Memória no CRM todo»): caixa SEM lista de automações recebe a ficha (em Parauapebas, o 5883 e a oficial, caixas 2 e 3; no Trauma, a 11), e caixa COM lista só recebe se a lista citar `chatwoot-enxerga-paciente` (o 0153, a caixa 10, cita). Antes, desde 11/12, valia SÓ na caixa que citava a chave; pôr lista nas caixas antigas continua proibido (tiraria elas da régua, rotinas, vigia, avisos, disparos e agenda). CUIDADO: ligar a chave numa unidade liga a ficha em TODAS as caixas dela em que a Sofia lê a conversa; caixa de histórico nunca. Custo: até 4 leituras a mais do Chatwoot por resposta (só em conversa com 20 mensagens ou mais; passou de 3 s, segue com o que leu) e uma leitura da franquia (3 s no máximo); o «enxerga» e o contexto do paciente rodam juntos. A franquia vale por até 10 minutos de cache. ANTES DE LIGAR NUMA UNIDADE CONFIRA: (a) o índice de telefones da franquia dela está fresco (até ficar pronto, ou se a carga foi cortada, todo telefone fora do índice recebe o aviso «não foi possível conferir» em toda resposta (salvo a EXCEÇÃO acima, da consulta nos campos da conversa); este pedido carrega o índice em segundo plano); (b) o nome da IA da unidade: a marca da fala dela dentro de fala mista é «[Sofia]» fixo, mesmo em unidade com outro nome de IA ou nome por faixa de horário; (c) como chega o eco do celular na caixa do Kapso: se vier pelo conector sem marca, o que a equipe disser pelo celular aparece como «[Mensagem automática]». LIMITES: as marcas só são tiradas da resposta quando escritas entre colchetes (formas como «(Equipe da clínica)» ou «Equipe da clínica:» passam; resposta que sobra sem texto vira falha com nota à equipe); a leitura de páginas antigas que passa de 3 s segue no limitador do Chatwoot em segundo plano (até 60 s) sem cancelar; a continuação do «um cérebro» não recebe o «enxerga»; a Central da IA mostra os nomes técnicos das 3 fontes novas e dos detalhes novos; as mensagens de modelo aprovado da régua (tipo 3 do Chatwoot) continuam invisíveis para o modelo, como antes. Esta chave NÃO substitui a `chatwoot-contexto-paciente` (que lê outras conversas do mesmo contato e o cadastro antigo do Kommo): as duas se somam. A regra de data é DIFERENTE da do Kommo (`consulta-pelo-telefone`, que só diz que existe cadastro): aqui a Sofia pode citar data e tratamento depois de confirmar o nome (decisão do João, 10/12/2026). Cada leitura entra no registro do contexto como histórico_paginas, autoria_das_falas e franquia_pelo_telefone; quando a consulta veio dos campos da conversa, franquia_pelo_telefone fica «usada» com o detalhe pela_agenda_da_conversa (franquia sem o telefone) ou pela_agenda_da_conversa_apos_falha (franquia não lida): quem contar falhas da franquia pelo registro precisa somar este segundo detalhe, e o motivo da falha fica só no log (franquiaPorque).',
    risco: 'comportamento',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-enxerga-paciente.ts',
  },
  {
    id: 'chatwoot-cadastrar-agendar',
    chave: 'CHATWOOT_CADASTRAR_AGENDAR_SLUGS',
    nome: 'CRM: cadastrar o lead e agendar a consulta pelo cartão (📅 da caixa de texto)',
    resumo: 'A atendente cadastra o paciente e marca a consulta na franquia pelo cartão do CRM, e o cartão se atualiza sozinho.',
    oQueFaz:
      'Ligada, aparece o ícone 📅 na caixa de texto das conversas da unidade. O cartão mostra só os horários LIVRES da agenda da franquia no dia escolhido (os mesmos que a Sofia oferece); a origem e o tipo de consulta vêm da franquia (a origem do anúncio já vem marcada quando dá). Em «Agendar»: cadastra o paciente na franquia se ainda não existe (só reaproveita cadastro com o mesmo telefone completo e nome parecido; na dúvida, recusa em vez de adivinhar), marca a consulta, e SÓ DEPOIS de a franquia aceitar grava no cartão do CRM: etapa Agendado, data, hora, tipo, situação, valor, quem agendou, pagamento antecipado (e a etiqueta «pagou-antecipado»), a origem da franquia no contato e, se a atendente escrever, a observação para o GAC. Se o paciente já tem consulta, escolher outro horário DESMARCA a antiga e marca a nova (marca a nova primeiro; se a antiga não desmarcar, avisa o João). A mensagem de confirmação aparece pronta na caixa de texto; ela NÃO é enviada sozinha. Se a franquia recusar, nada é gravado no CRM e o cartão diz o motivo em português simples.',
    pegadinha:
      'NASCE DESLIGADA e ESCREVE de verdade, na agenda da franquia e no cartão. Vale por UNIDADE, em todas as caixas dela que falam com paciente (a do 0153 também: a lista de automações da caixa não manda aqui); a caixa de histórico antigo nunca. Gravar a etapa Agendado com «pagamento antecipado» ativa a régua do template de pagamento antecipado (é o desenho). O 📅 lê as origens e os tipos da franquia da unidade (24 h de cache); o token da unidade precisa poder escrever na agenda e no cadastro. Os campos `valor_consulta` e `observacao_gac` precisam existir na conta do Chatwoot. Quem está em tratamento ou alta não muda de etapa (só os campos). A origem da franquia vai para o atributo novo do contato `origem_franquia`, que não mexe na origem dos robôs de rastreio. Não faz a sondagem da Sofia (marcar e desmarcar de teste): a franquia recusa na hora de marcar se o horário foi ocupado. Desligar: tirar a unidade da chave ou desligar na tela; o `menu.js` de quem já está com o CRM aberto some em até 5 minutos, e o servidor recusa na hora.',
    risco: 'escreve-campo',
    temSeco: false,
    quandoVazio: 'desligado',
    arquivo: 'src/lib/chatwoot-cadastrar-agendar.ts',
  },
] as const;

const PORCHAVE = new Map(AUTOMACOES.map((a) => [a.chave, a]));
const PORID = new Map(AUTOMACOES.map((a) => [a.id, a]));

export function automacaoPorId(id: string): Automacao | undefined {
  return PORID.get(id);
}
export function automacaoPorChave(chave: string): Automacao | undefined {
  return PORCHAVE.get(chave);
}

/**
 * Ids e chaves são identidade: duplicata faria a tela escrever no lugar errado, e um id trocado
 * depois de gravado no banco perderia o estado sem avisar. Roda no teste, não em produção.
 */
export function verificarCatalogo(lista: readonly Automacao[] = AUTOMACOES): string[] {
  const problemas: string[] = [];
  const ids = new Set<string>();
  const chaves = new Set<string>();
  for (const a of lista) {
    if (ids.has(a.id)) problemas.push(`id repetido: ${a.id}`);
    if (chaves.has(a.chave)) problemas.push(`chave repetida: ${a.chave}`);
    ids.add(a.id);
    chaves.add(a.chave);
    if (!/^[a-z0-9-]+$/.test(a.id)) problemas.push(`id fora do formato kebab: ${a.id}`);
    if (!/^[A-Z0-9_]+$/.test(a.chave)) problemas.push(`chave não parece variável de ambiente: ${a.chave}`);
    if (!a.oQueFaz.trim()) problemas.push(`${a.id} sem descrição`);
    if (a.quandoVazio === 'seco' && !a.temSeco) problemas.push(`${a.id} nasce em seco mas não tem modo seco`);
  }
  return problemas;
}
