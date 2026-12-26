/**
 * MOTIVOS DE PERDA CANÔNICOS — a ÚNICA tabela «motivo → classe» (fase 0 do follow-up, decisão do João de 24/12/2026).
 *
 * Antes havia 4 listas que discordavam (`MOTIVOS_INTOCAVEIS` do Kommo, `MOTIVOS_MORTOS`, `MOTIVOS_DE_PERDA_ENCERRADA` da régua do CRM e
 * `MOTIVOS_SEM_LIGACOES` da trava de etapa): o mesmo motivo era «encerrado» num lugar e «trabalhado» no outro. Aqui cada motivo tem UMA
 * classe e cada consumidor pergunta à mesma tabela, pelo nome normalizado (sem acento, sem caixa, sem pontuação: «Não interagiu» = `NAOINTERAGIU`;
 * «Outra cidade» = «Mora em outra cidade»).
 *
 * As classes dizem QUEM PODE FALAR, não o que a equipe faz:
 *  - `encerra`          nenhum robô fala, nunca; só volta se o PACIENTE escrever.
 *  - `precisa-de-gente` (bandeira vermelha) só a equipe; para o robô é o mesmo que `encerra`.
 *  - `nao-e-paciente`   currículo, fornecedor/propaganda: não é lead; o robô comercial não fala.
 *  - `tratamento`       «Cancelamento de tratamento»: sai do comercial (para a régua comercial = `encerra`); a régua do TRATAMENTO é outra.
 *  - `sem-condicoes`    decisão do João: «depende da clínica». Até existir a ficha da clínica, o padrão é o robô NÃO falar (`PADRAO_SEM_CONDICOES`);
 *                       o encaixe por unidade é o parâmetro `politica.semCondicoes` das funções abaixo (sem tela ainda).
 *  - `frio`             «Lead morto»: sai da escada 48/96/120 h. (O toque único em 90 dias é PR futuro.)
 *  - `trabalha`         o robô pode falar (escada, reativação).
 * Motivo DESCONHECIDO (texto que a conta escreveu e a tabela não conhece) mantém o comportamento de sempre: `trabalha`. É explícito aqui, e
 * `motivoCanonico()` devolve `null` para quem quiser distinguir.
 *
 * ESCOPO: tudo aqui vale para mensagem PROATIVA de robô (régua do CRM). A Sofia, quando o PACIENTE escreve, não muda — inclusive «Sem condições»
 * continua trabalhável para ela (decisão de 02/10, `motivos-mortos.ts`). O lado Kommo (`MOTIVOS_INTOCAVEIS`, ids da Imperatriz, `follow-up-worker.ts`)
 * fica para depois; o que ele vai precisar já está exportado (`motivosDaClasse`, `classeDoMotivo`).
 */

/**
 * O mesmo nome normalizado de `normalizarNome` (kommo-schema.ts: sem acento, sem pontuação, minúsculas), copiado de propósito: importar o kommo-schema puxa o logger e o
 * ambiente (`env`) para dentro da régua do CRM, que é função pura. Um teste confere que as duas dão sempre o mesmo resultado.
 */
export const normalizarMotivo = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

export type ClasseDoMotivo = 'encerra' | 'precisa-de-gente' | 'nao-e-paciente' | 'tratamento' | 'sem-condicoes' | 'frio' | 'trabalha';

export interface MotivoCanonico {
  /** chave estável (não é exibida) */
  readonly id: string;
  /** o nome como a lista do CRM o escreve */
  readonly nome: string;
  readonly classe: ClasseDoMotivo;
  /** outras grafias que as contas usam (Kommo, Timbó, Rio Verde): comparadas pelo nome normalizado */
  readonly aliases?: readonly string[];
  /**
   * A trava de etapa do CRM dispensa as 3 ligações de «Perdido» com este motivo (não há paciente para ligar de novo) — NÃO é o mesmo que «o robô não fala».
   * O número é a POSIÇÃO na lista da trava: a lista entra, texto por texto, no JavaScript que o navegador recebe (`LOGICA_EXIGE_JS`), e a ordem não pode mudar
   * (os testes comparam o `menu.js` byte a byte com o de antes).
   */
  readonly semLigacoes?: number;
  /** um dos 7 motivos que a régua do CRM JÁ tratava como encerramento (`MOTIVOS_DE_PERDA_ENCERRADA`, antes de 24/12/2026): continua calando mesmo quando está no campo errado para a etapa (paridade) */
  readonly encerramentoDeAntes?: true;
}

/** A tabela. A ordem é a de leitura (por classe); quem precisa de outra ordem ordena. */
export const MOTIVOS_CANONICOS: readonly MotivoCanonico[] = [
  // encerra
  { id: 'sem-interesse', nome: 'Sem interesse', classe: 'encerra', encerramentoDeAntes: true },
  { id: 'outra-cidade', nome: 'Outra cidade', classe: 'encerra', aliases: ['Mora em outra cidade'], encerramentoDeAntes: true },
  { id: 'outra-patologia', nome: 'Outra patologia', classe: 'encerra', encerramentoDeAntes: true },
  { id: 'clicou-por-engano', nome: 'Clicou por engano', classe: 'encerra', semLigacoes: 4, encerramentoDeAntes: true },
  { id: 'informacao-para-terceiro', nome: 'Informação para terceiro', classe: 'encerra', semLigacoes: 5 },
  { id: 'caso-enviado-franquia', nome: 'Caso enviado para a franquia', classe: 'encerra', aliases: ['Caso enviado à franquia'], semLigacoes: 6 },
  { id: 'assinou-contrato', nome: 'Assinou contrato', classe: 'encerra', encerramentoDeAntes: true },
  { id: 'financeiramente-vulneravel', nome: 'Financeiramente vulnerável', classe: 'encerra' },
  { id: 'nao-perturbar', nome: 'Não perturbar', classe: 'encerra', semLigacoes: 1 },
  // Plano de saúde: encerra. Exceção futura «clínica com texto de convênio» (a Imperatriz tem `imp_espera_convenio`): NÃO implementada; o encaixe é
  // trocar a classe por unidade quando existir a ficha (como `politica.semCondicoes`).
  { id: 'plano-de-saude', nome: 'Plano de saúde', classe: 'encerra', encerramentoDeAntes: true },
  // precisa de gente
  { id: 'bandeira-vermelha', nome: 'Bandeira vermelha', classe: 'precisa-de-gente', encerramentoDeAntes: true },
  // não é paciente
  { id: 'curriculo', nome: 'Currículo', classe: 'nao-e-paciente', aliases: ['Currículo / Não é paciente', 'Não é paciente (currículo)', 'Não é paciente', 'Currículo / vaga'], semLigacoes: 2 },
  { id: 'fornecedor-propaganda', nome: 'Fornecedor/propaganda', classe: 'nao-e-paciente', semLigacoes: 3 },
  // tratamento
  { id: 'cancelamento-de-tratamento', nome: 'Cancelamento de tratamento', classe: 'tratamento', semLigacoes: 7 },
  // sem condições (depende da clínica)
  { id: 'sem-condicoes', nome: 'Sem condições', classe: 'sem-condicoes', aliases: ['Sem condições financeiras', 'Sem condições financeira'] },
  // frio
  { id: 'lead-morto', nome: 'Lead morto', classe: 'frio', aliases: ['Frio'] },
  // trabalha
  { id: 'nao-interagiu', nome: 'Não interagiu', classe: 'trabalha' },
  { id: 'nao-deu-continuidade', nome: 'Não deu continuidade', classe: 'trabalha', aliases: ['Não deu continuidade ao atendimento'] },
  { id: 'achou-caro', nome: 'Achou caro', classe: 'trabalha' },
  { id: 'vai-se-organizar', nome: 'Vai se organizar', classe: 'trabalha', aliases: ['Vai se organizar financeiramente'] },
  { id: 'decidir-com-a-familia', nome: 'Decidir com a família', classe: 'trabalha' },
  { id: 'solicitado-exames', nome: 'Solicitado exames', classe: 'trabalha' },
  { id: 'viajando', nome: 'Viajando', classe: 'trabalha', aliases: ['Vai viajar', 'Está viajando'] },
  { id: 'horario-nao-encaixa', nome: 'Horário não encaixa', classe: 'trabalha' },
  { id: 'desmarcou-ou-faltou', nome: 'Desmarcou ou faltou e não remarcou', classe: 'trabalha' },
  { id: 'nao-fechou-apos-avaliacao', nome: 'Não fechou após a avaliação', classe: 'trabalha' },
];

/** nome normalizado (nome + aliases) → motivo */
const POR_NOME: ReadonlyMap<string, MotivoCanonico> = new Map(MOTIVOS_CANONICOS.flatMap((m) => [m.nome, ...(m.aliases ?? [])].map((n) => [normalizarMotivo(n), m] as const)));

/** O motivo canônico que este texto nomeia, ou `null` (vazio ou desconhecido). */
export function motivoCanonico(nome: string | null | undefined): MotivoCanonico | null {
  const chave = normalizarMotivo(String(nome ?? ''));
  return chave ? (POR_NOME.get(chave) ?? null) : null;
}

/** A classe do motivo. Vazio ou DESCONHECIDO = `trabalha` (o comportamento de antes desta tabela). */
export function classeDoMotivo(nome: string | null | undefined): ClasseDoMotivo {
  return motivoCanonico(nome)?.classe ?? 'trabalha';
}

/** Os motivos (nomes como a lista do CRM escreve) de uma ou mais classes. Para o lado Kommo, que ainda tem a sua lista. */
export function motivosDaClasse(...classes: readonly ClasseDoMotivo[]): string[] {
  return MOTIVOS_CANONICOS.filter((m) => classes.includes(m.classe)).map((m) => m.nome);
}

/** Os motivos de «Perdido» que a trava de etapa deixa passar sem as 3 ligações (a lista que era `MOTIVOS_SEM_LIGACOES`). */
export function motivosSemLigacoes(): string[] {
  return MOTIVOS_CANONICOS.filter((m) => m.semLigacoes !== undefined)
    .sort((a, b) => a.semLigacoes! - b.semLigacoes!)
    .map((m) => m.nome);
}

/** Este motivo já era encerramento na régua do CRM antes da tabela única (os 7 de `MOTIVOS_DE_PERDA_ENCERRADA`)? */
export const ehEncerramentoDeAntes = (nome: string | null | undefined): boolean => motivoCanonico(nome)?.encerramentoDeAntes === true;

/** O encaixe por unidade (ainda sem tela): o que o robô faz com «Sem condições». */
export interface PoliticaDeMotivos {
  /** SEM data pedida pelo paciente: `cala` (padrão, até a ficha da clínica) ou `trabalha` */
  readonly semCondicoes: 'cala' | 'trabalha';
  /** COM «Retomar em» preenchido (o paciente pediu «me chama em janeiro»): `manda` na data pedida (padrão, decisão do João de 24/12) ou `cala`. Ausente = o padrão. */
  readonly semCondicoesComData?: 'manda' | 'cala';
}
/** Até existir a ficha da clínica: o robô não manda nada a quem não tem condições. */
export const PADRAO_SEM_CONDICOES: PoliticaDeMotivos['semCondicoes'] = 'cala';
/**
 * «Sem condições» + `retomar_em` preenchido: a data é do PRÓPRIO paciente, então vale (decisão do João, 24/12/2026) — SÓ para as mensagens presas a essa data
 * (`espera-retomar` e `espera-retomada2`) e só se a data é a atual. «Sem condições» NUNCA libera a reativação 30/60/90 d: essa segue calada até existir a ficha da clínica.
 * Trocar para `'cala'` é UMA linha. Os motivos que encerram de verdade (encerra, precisa de gente, não é paciente, tratamento) seguem calados mesmo com data.
 */
export const PADRAO_SEM_CONDICOES_COM_DATA: NonNullable<PoliticaDeMotivos['semCondicoesComData']> = 'manda';
export const POLITICA_PADRAO: PoliticaDeMotivos = { semCondicoes: PADRAO_SEM_CONDICOES, semCondicoesComData: PADRAO_SEM_CONDICOES_COM_DATA };

/** Este texto nomeia «Não perturbar»? Um pedido explícito: vale em QUALQUER campo e etapa (como a etiqueta), nunca vira «motivo velho». */
export const ehNaoPerturbar = (nome: string | null | undefined): boolean => motivoCanonico(nome)?.id === 'nao-perturbar';

/**
 * O robô COMERCIAL (retomada de Perdido, decisão pós-consulta, esquecidos, reativação 30/60/90 d) deve calar-se por causa deste motivo?
 * `encerra`, `precisa-de-gente`, `nao-e-paciente` e `tratamento` sempre; `sem-condicoes` pela política da unidade; `frio` e `trabalha` não.
 */
export function roboComercialCala(nome: string | null | undefined, politica: PoliticaDeMotivos = POLITICA_PADRAO): boolean {
  switch (classeDoMotivo(nome)) {
    case 'encerra':
    case 'precisa-de-gente':
    case 'nao-e-paciente':
    case 'tratamento':
      return true;
    case 'sem-condicoes':
      return politica.semCondicoes === 'cala';
    default:
      return false;
  }
}

/**
 * O robô de ESPERA (`espera-retomar`, `espera-retomada2`: as mensagens presas à data que o PACIENTE pediu em «Retomar em») cala por causa deste motivo? As classes que encerram calam
 * SEMPRE, mesmo com data. «Sem condições» manda na data pedida (`semCondicoesComData`), mas só se a data é a ATUAL (`dataAtual`); data velha cala. Isto vale SÓ para a espera:
 * «Sem condições» nunca libera a reativação 30/60/90 d (essa usa `roboComercialCala`).
 */
export function roboDeEsperaCala(nome: string | null | undefined, politica: PoliticaDeMotivos = POLITICA_PADRAO, dataAtual = true): boolean {
  if (classeDoMotivo(nome) !== 'sem-condicoes') return roboComercialCala(nome, politica);
  if (politica.semCondicoes === 'trabalha') return false;
  return !(dataAtual && (politica.semCondicoesComData ?? PADRAO_SEM_CONDICOES_COM_DATA) === 'manda');
}

/** A escada 48/96/120 h de «Perdido»: cala como o robô comercial E também para «Lead morto» (sem escada; o toque único em 90 dias é PR futuro). */
export function escadaDePerdidoCala(nome: string | null | undefined, politica: PoliticaDeMotivos = POLITICA_PADRAO): boolean {
  return roboComercialCala(nome, politica) || classeDoMotivo(nome) === 'frio';
}

/**
 * O parabéns de aniversário (não é comercial) cala por causa deste motivo? Cala quem o robô comercial não fala, EXCETO `tratamento`: sair do tratamento não tira o parabéns
 * (comportamento de antes). Quem JÁ É paciente (em tratamento ou Fechou) só é calado por «Não perturbar»: quem decide isso é a régua (`chatwoot-regua.ts`).
 */
export function aniversarioCala(nome: string | null | undefined, politica: PoliticaDeMotivos = POLITICA_PADRAO): boolean {
  return classeDoMotivo(nome) !== 'tratamento' && roboComercialCala(nome, politica);
}
