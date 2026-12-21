/**
 * O nome do paciente no contato do CRM: o que é «nome de enfeite» (que a Sofia pode trocar) e como o nome é escrito quando ela grava.
 * Pedido da auditoria de 17/12/2026 (Parauapebas, 30 dias): com a chave `chatwoot-nome-no-contato` ligada, ZERO nomes foram gravados, porque a regra só
 * considerava provisório o nome SEM LETRA, e os nomes que chegam ao CRM têm letra: «Lead 01 16/12/26», «RIBAMAR 16/12/26», «lead 09/11/26». E 28% dos nomes
 * ativos estavam fora do padrão (CAIXA ALTA, minúsculas, espaço duplo, sufixo de data).
 *
 * O sufixo «dd/mm/aa» é o título de cartão da Kommo («Nome DD/MM/AAAA», data de entrada do lead): veio na importação e quem cria o contato no CRM também o põe. Não é
 * parte do nome. Com o sufixo, o que decide é o que SOBRA sem a data: «Lead 01 16/12/26» → sobra «Lead 01» (provisório: a Sofia troca); «Raimundo Nonato Silva 16/12/26» → sobra um nome
 * de gente (medido em 17/12/2026: 251 dos 264 nomes com data eram assim): NÃO é provisório e nunca é trocado, nem pelo que o paciente disse (a data fica; tirá-la é de quem cuida do nome).
 *
 * Só funções puras (sem rede nem relógio): tudo provado em `chatwoot-nome-formato.test.ts`.
 */
import { ehNomeProvisorio as ehNomeProvisorioDoLead } from './nome-provisorio.js';

/** «Maria 16/12/26», «Maria 16/12/2026», «Maria 6/1/26»: a data de entrada do lead no fim do nome. */
const SUFIXO_DE_DATA = /\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*$/;
/** «Lead», «Lead 01», «Lead nº 7», «Lead sem nome», com ou sem a data: o nome que o sistema dá a quem chegou sem nome. */
const LEAD_NN = /^lead(?:\s*(?:n[º°o.]?\s*)?\d+|\s+sem\s+nome)?$/i;
/** Palavras soltas que o sistema ou o perfil do WhatsApp põem no lugar do nome. */
const PLACEHOLDER = /^(?:sem\s+nome|desconhecid[oa]|unknown|paciente|cliente|contato|novo\s+(?:lead|contato)|whats\s*app|wpp)$/i;

const PARTICULAS: ReadonlySet<string> = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);

const colapsa = (t: string): string => t.replace(/\s+/g, ' ').trim();
const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** O nome sem a data de entrada do lead no fim («Maria 16/12/26» → «Maria»). Não mexe em nada mais. */
export const semSufixoDeData = (nome: string): string => colapsa(nome).replace(SUFIXO_DE_DATA, '').trim();

/**
 * O nome de agora do contato é «de enfeite» (a Sofia pode trocar quando o paciente disser o nome)?
 *  - vazio ou sem nenhuma LETRA («.», emoji, o telefone, só números);
 *  - «Lead 01», «Lead sem nome» (com ou sem a data);
 *  - «Paciente WhatsApp (final 1234)» (o provisório do cadastro na franquia);
 *  - placeholder solto («Sem nome», «Desconhecido», «Paciente»…);
 *  - o mesmo, olhando o que sobra DEPOIS de tirar o sufixo de data de entrada («Lead 01 16/12/26», «Sem nome 16/12/26»). Nome de gente com data («Maria 16/12/26») é nome BOM.
 * Todo o resto (inclusive CAIXA ALTA, minúsculas ou espaço duplo, que são só de grafia) é nome bom: pode ser a equipe que digitou e NUNCA é sobrescrito.
 */
export function ehNomeProvisorio(nome: string | null | undefined): boolean {
  const n = colapsa(nome ?? '');
  if (!n || !/\p{L}/u.test(n)) return true;
  const base = semSufixoDeData(n);
  if (!base || !/\p{L}/u.test(base)) return true; // só a data
  if (ehNomeProvisorioDoLead(base)) return true;
  return LEAD_NN.test(base) || PLACEHOLDER.test(base);
}

/** Primeira letra maiúscula, o resto minúsculo, também depois de hífen e apóstrofo («Maria-Clara», «D'Ávila»). */
function capitaliza(palavra: string): string {
  const baixa = palavra.toLocaleLowerCase('pt-BR');
  return baixa.replace(/(^|[-'’])(\p{L})/gu, (_m, sep: string, letra: string) => sep + letra.toLocaleUpperCase('pt-BR'));
}

/**
 * Title Case pt-BR para gravar: tira o que não é letra, espaço, hífen ou apóstrofo; um espaço só entre as palavras; «de/da/do/dos/das/e» em minúsculo (menos a 1ª palavra);
 * o resto com a inicial maiúscula. «JOÃO  DA SILVA» → «João da Silva». Devolve '' se não sobrar nenhuma letra.
 */
export function normalizarNome(bruto: string): string {
  const limpo = colapsa(bruto.replace(/[^\p{L}\p{M}\s'’-]/gu, ' '));
  if (!/\p{L}/u.test(limpo)) return '';
  return limpo
    .split(' ')
    .map((w, i) => (i > 0 && PARTICULAS.has(semAcento(w)) ? w.toLocaleLowerCase('pt-BR') : capitaliza(w)))
    .join(' ');
}

/**
 * O nome que vai para o contato: o nome dito, normalizado. Só é chamado com o nome de agora PROVISÓRIO («Lead 01», «.», telefone…): não há nome de gente para encolher.
 * (`atual` fica no contrato para quem queira conferir; a regra de «nunca trocar nome bom» mora em `ehNomeProvisorio`.)
 */
export function nomeParaGravar(_atual: string | null | undefined, dito: string): string {
  return normalizarNome(dito);
}

/** O nome (já normalizado) que a decisão gravaria é igual ao de agora? (nada a gravar) */
export const mesmoNome = (a: string, b: string): boolean => semAcento(colapsa(a)) === semAcento(colapsa(b));

interface FalaLida {
  role: 'user' | 'assistant';
  content: string;
  /** só o que o paciente DIGITOU (sem a leitura de foto/PDF colada); quando existe, é ele que vale */
  digitado?: string;
}

/** Palavras do texto (sem acento, minúsculas), para conferir nomes e números contra o que o paciente escreveu. */
export const palavrasDe = (texto: string): string[] => semAcento(texto).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * LASTRO do nome: toda palavra do nome (menos «de/da/do/dos/das/e» e iniciais soltas) aparece, inteira e sem diferenciar acento nem maiúscula, numa fala do PACIENTE.
 * Não reconhece fala: só confere que o modelo não INVENTOU o nome (nem o completou com o que não foi dito). Nome que o paciente não escreveu não vai para o cartão.
 */
export function nomeTemLastroNasFalas(nome: string, falas: readonly FalaLida[]): boolean {
  const alvo = palavrasDe(nome).filter((p) => !PARTICULAS.has(p) && p.length >= 2);
  if (!alvo.length) return false;
  const doPaciente = new Set(falas.filter((f) => f.role === 'user').flatMap((f) => palavrasDe(f.digitado ?? f.content ?? '')));
  return alvo.every((p) => doPaciente.has(p));
}

/** Palavras de quem CONFIRMA «sou daqui» sem dizer a cidade; precisa de uma das duas primeiras e de mais nada fora desta lista. */
const CONFIRMA_QUE_E_DAQUI: ReadonlySet<string> = new Set(['daqui', 'aqui', 'sim', 'sou', 'moro', 'mesmo', 'mesma', 'eu', 'e', 'isso', 'claro', 'pois', 'ta', 'ok', 'ne', 'ss', 'uhum']);

/**
 * O molde da pergunta da cidade que a Sofia faz (a linha CIDADE do preâmbulo): «você é daqui de CIDADE mesmo ou de outra cidade?». Sem acento e minúsculo; a CIDADE é só letras e espaços,
 * então vírgula, «e», outra frase ou outro verbo antes do «mesmo ou de outra cidade» fazem a pergunta NÃO ser o molde.
 */
const MOLDE_DA_PERGUNTA_DA_CIDADE = /(?:daqui|aqui)\s+de\s+([a-z]+(?:\s+[a-z]+){0,4}?)\s+mesmo\s+ou\s+de\s+outra\s+cidade\s*\?/;

/**
 * LASTRO da CIDADE: a do lastro do nome (o paciente a escreveu) OU, quando a ÚLTIMA fala da Sofia é a pergunta da cidade no molde «…daqui de CIDADE mesmo ou de outra cidade?» e ele respondeu só
 * «daqui mesmo», a CIDADE que vem logo depois de «daqui de» nessa pergunta (e só ela: a pergunta que cita duas cidades, ou qualquer outra pergunta/lembrete que cite uma, NÃO vale).
 * A confirmação é fechada (lista de palavras de quem confirma, até 6, sem outra palavra: «sim, mas venho de longe» NÃO passa) e exige «daqui»/«aqui»: um «sim» solto a uma pergunta de «ou» não
 * diz qual das duas. É a ÚNICA lista de palavras de confirmação desta peça, e fecha para o lado seguro (a dúvida recusa; a Sofia segue sem gravar). Regra da casa: reprovada 2 vezes em revisão,
 * APAGAR em vez de remendar e a Sofia só pergunta «De qual cidade você é?» (o paciente escreve a cidade).
 */
export function cidadeTemLastroNasFalas(cidade: string, falas: readonly FalaLida[]): boolean {
  if (nomeTemLastroNasFalas(cidade, falas)) return true;
  const alvo = palavrasDe(cidade).filter((p) => !PARTICULAS.has(p) && p.length >= 2);
  if (!alvo.length) return false;
  let fim = falas.length;
  while (fim > 0 && falas[fim - 1].role === 'user') fim--;
  const resposta = falas.slice(fim);
  const pergunta = falas[fim - 1];
  if (!resposta.length || !pergunta || pergunta.role !== 'assistant') return false;
  const citada = MOLDE_DA_PERGUNTA_DA_CIDADE.exec(semAcento(pergunta.content))?.[1];
  if (!citada) return false;
  const daPergunta = palavrasDe(citada).filter((p) => !PARTICULAS.has(p) && p.length >= 2);
  if (daPergunta.length !== alvo.length || !alvo.every((p, k) => p === daPergunta[k])) return false;
  const palavras = resposta.flatMap((f) => palavrasDe(f.digitado ?? f.content ?? ''));
  return palavras.length > 0 && palavras.length <= 6 && palavras.every((w) => CONFIRMA_QUE_E_DAQUI.has(w)) && (palavras.includes('daqui') || palavras.includes('aqui'));
}

/** O número (idade) aparece como número inteiro numa fala do paciente («tenho 45», «45 anos»)? */
export function numeroTemLastroNasFalas(n: number, falas: readonly FalaLida[]): boolean {
  const alvo = String(n);
  return falas.filter((f) => f.role === 'user').some((f) => palavrasDe(f.digitado ?? f.content ?? '').includes(alvo));
}

/** Palavras que NÃO provam queixa nenhuma (comuns a qualquer relato de dor, de tempo, de intensidade, de saudação ou de pedido de consulta). */
const PALAVRAS_VAZIAS_DA_QUEIXA: ReadonlySet<string> = new Set([
  'dor', 'dores', 'doer', 'doendo', 'muito', 'muita', 'muitos', 'muitas', 'pouco', 'pouca', 'forte', 'fortes', 'tempo', 'para', 'pelo', 'pela', 'com', 'sem', 'desde', 'faz', 'ainda',
  'anos', 'meses', 'semanas', 'dias', 'hoje', 'ontem', 'sinto', 'tenho', 'estou', 'esta', 'esse', 'essa', 'isso', 'mais', 'menos', 'quando', 'sempre', 'depois', 'antes', 'paciente', 'problema', 'queixa',
  'como', 'nada', 'tudo', 'minha', 'meu', 'quase', 'fica', 'ficou', 'aqui', 'melhora', 'piora', 'direito', 'direita', 'esquerdo', 'esquerda',
  // saudação, hora do dia e pedido de consulta: o paciente que só cumprimenta e quer agendar não disse queixa nenhuma
  'noite', 'noites', 'tarde', 'tardes', 'manha', 'manhas', 'madrugada', 'dia', 'semana', 'mes', 'hora', 'horas', 'horario', 'horarios', 'agora', 'amanha',
  'consulta', 'consultas', 'agendar', 'agendamento', 'marcar', 'quero', 'queria', 'gostaria', 'atendimento', 'clinica', 'doutor', 'doutora', 'obrigado', 'obrigada',
]);
/** Partes do corpo de 2 ou 3 letras («dor no pé», «dor na mão»): não passam do corte de 4 letras, então valem pela palavra INTEIRA — singular e plural são a mesma («pé» = «pés»). */
const PARTES_CURTAS_DO_CORPO: ReadonlyMap<string, string> = new Map([['pe', 'pe'], ['pes', 'pe'], ['mao', 'mao'], ['maos', 'mao'], ['rim', 'rim'], ['rins', 'rim']]);

/**
 * LASTRO da queixa: a queixa é um RESUMO («dor lombar com ciática há 30 dias» de «Dor na lombar e no nervo ciático»), então não se exige o texto, só que ao menos UMA palavra
 * significativa dela (sem acento, só letras, 4 ou mais, fora de `PALAVRAS_VAZIAS_DA_QUEIXA`) apareça numa fala do PACIENTE. Compara pelo radical (os 5 primeiros caracteres, ou a palavra
 * inteira se uma das duas for menor) e SEM o «h» inicial («hérnia» casa com «ernia»: 18 de 168 menções de hérnia em 60 dias vieram assim): «ciática» casa com «ciático», «costas» com «costa».
 * Não reconhece fala: só impede o modelo de gravar uma queixa que o paciente não escreveu (a cidade e a idade têm a mesma conferência acima).
 */
export function queixaTemLastroNasFalas(queixa: string, falas: readonly FalaLida[]): boolean {
  const significativa = (p: string): boolean => (/^\p{L}{4,}$/u.test(p) && !PALAVRAS_VAZIAS_DA_QUEIXA.has(p)) || PARTES_CURTAS_DO_CORPO.has(p);
  const forma = (p: string): string => PARTES_CURTAS_DO_CORPO.get(p) ?? p.replace(/^h/, '');
  const mesmoRadical = (a: string, b: string): boolean => {
    if (a.length < 4 || b.length < 4) return a === b;
    const k = Math.min(5, a.length, b.length);
    return a.slice(0, k) === b.slice(0, k);
  };
  const alvo = palavrasDe(queixa).filter(significativa).map(forma);
  if (!alvo.length) return false;
  const doPaciente = falas.filter((f) => f.role === 'user').flatMap((f) => palavrasDe(f.digitado ?? f.content ?? '')).filter(significativa).map(forma);
  return alvo.some((a) => doPaciente.some((p) => mesmoRadical(a, p)));
}
