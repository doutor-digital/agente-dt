import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import type { Estado } from '../lib/automacoes-estado.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';
import { acharCumprimentoForaDeHora, cumprimentoQueServeAHora, saudacoesDoTexto, type Cumprimento, type HoraLocal } from '../lib/revisora-de-saida.js';
import { unidadeTemAberturaFixa, type UnidadeParaEmoji } from './emoji-da-unidade.js';

/**
 * SAUDAÇÃO PELA HORA: «Bom dia» dito à tarde, «Boa tarde» dito de manhã.
 *
 * O detector é UM só: `cumprimentoForaDeHora` (lib/revisora-de-saida.ts), o mesmo que a revisora de saída usa em seco. Esta regra só ACRESCENTA o conserto:
 * trocar o cumprimento da ABERTURA pelo que serve à hora local da unidade, tirado da MESMA tabela de janelas (sem faixa nova).
 *
 * O que ela considera ABERTURA, e onde fica de fora (o detector olha o texto inteiro; o conserto é bem mais estreito, de propósito):
 *  - só a PRIMEIRA linha com texto (a saudação de verdade abre a mensagem; um «boa noite» na 3ª linha pode ser fecho, e o fecho não se mexe);
 *  - o cumprimento não pode vir entre aspas nem depois de «disse/falou/escreveu/respondeu…» (citação da fala do paciente) nem depois de «pelo/pela» («obrigada pelo bom dia»);
 *  - só UMA saudação na linha (duas = «Bom dia! Boa tarde», não dá para saber qual vale);
 *  - despedida e desejo («tenha um bom dia», «uma boa noite») o detector já não conta: nunca são trocados.
 * Fora disso nada muda e o motivo fica registrado (em seco).
 *
 * LIMITE DECLARADO 1: «pelo/pela» só é reconhecido COLADO no cumprimento. «Obrigada pelo seu bom dia» NÃO é reconhecida e vira «pelo seu boa tarde» (teste «limite declarado»).
 *
 * LIMITE CONHECIDO 2: o detector considera saudação o cumprimento até 40 caracteres do começo da linha. Uma frase curta que NÃO é saudação e traz «bom dia» nesse
 * trecho, sem aspas nem verbo de fala («Valeu o bom dia, Maria»), seria trocada. Medido em produção antes de ligar (ver o PR).
 *
 * Atrás da chave `saudacao-pela-hora` (nasce desligada; SECO antes de ligar). Em seco a resposta NÃO muda.
 *
 * SEGUNDA METADE (17/12/2026, «Pode corrigir em todas»): a 1ª RESPOSTA da Sofia numa conversa SEMPRE abre com «Bom dia», «Boa tarde» ou «Boa noite» pela hora da unidade, inclusive
 * quando o paciente já chega com nome e dor («Prazer, Carlos! 😊 Três meses com essa dor…» saía sem cumprimento: a regra acima só trocava cumprimento ERRADO, nunca acrescentava o que faltava,
 * e o prompt manda «saudação calorosa», não «bom dia»). `garantirCumprimentoNaAbertura` acrescenta o que falta, e só quando o chamador diz que é a 1ª resposta (`primeiraResposta` do guardrail):
 *  - já há uma saudação de hora em qualquer lugar do texto (o mesmo detector): nada a fazer, nunca duplica; nos turnos seguintes ninguém chama;
 *  - «já há saudação» olha o texto INTEIRO, não só o começo da linha: «Olá, Carlos! Seja muito bem-vindo à clínica, boa tarde!» já cumprimentou (despedida e citação seguem de fora);
 *  - resposta em outro idioma («¡Hola, Carlos!», «Buenos días», «Hello»): não acrescenta nada;
 *  - a abertura é «Oi», «Oiê», «Oiee», «Olá» (com ou sem nome depois, com ou sem negrito/emoji na frente): a interjeição VIRA o cumprimento («Oi, Carlos!» → «Boa tarde, Carlos!»), sem ficar
 *    «Oi, Carlos! Boa tarde»; «Oi oi, Carlos!» também vira «Boa tarde, Carlos!» (o «oi» repetido sai);
 *  - UNIDADE QUE ESCREVEU NO PAPEL a abertura «Olá, bom dia {nome}!» (Salto, Tatuí: pedido da Dra. Luana; `unidadePedeOlaComPeriodo`, lido do papel, nunca do slug): o «Olá» FICA e o período entra
 *    depois dele («Olá, Maria!» → «Olá, boa tarde, Maria!»). «Oi» continua virando o cumprimento;
 *  - qualquer outra abertura: «Boa tarde! » vai na frente, o resto fica intacto.
 * A decisão sai na mesma forma da troca (`motivo: 'inserida'`, `dito: 'nenhum'`), então o seco, o registro, o rastro do grafo e a declaração do `responder` são os mesmos.
 */

export const ID_AUTOMACAO_SAUDACAO = 'saudacao-pela-hora';

export function saudacaoPelaHoraEstado(slug: string | null | undefined, raw = process.env.SAUDACAO_PELA_HORA_SLUGS): Estado {
  if (!slug) return 'desligado';
  return estadoDaAutomacao(slug, ID_AUTOMACAO_SAUDACAO, raw);
}

export type MotivoDaSaudacao = 'trocada' | 'inserida' | 'fora_da_abertura' | 'citacao' | 'duas_saudacoes' | 'seguido_de_numero' | 'texto_com_tamanho_diferente';

/**
 * Folga, em minutos, que o substituto precisa ter dentro da janela dele: o turno que começa às 18:28 vira «Boa noite», não «Boa tarde» (que a revisora acusaria às 18:30,
 * quando a mensagem já saiu). Só desempata nas faixas que se sobrepõem; fora delas, ou se nenhum cumprimento cobre a folga inteira, vale o que serve na hora do turno.
 */
const FOLGA_DO_SUBSTITUTO_MIN = 5;

/** O que a regra decidiu: SÓ códigos e a hora local, nunca texto da mensagem. */
export interface DecisaoDaSaudacao {
  /** o cumprimento que o texto trazia; `nenhum` = a 1ª resposta não tinha cumprimento e a regra o acrescentaria (`motivo: 'inserida'`) */
  dito: Cumprimento | 'nenhum';
  /** o que serve à hora (o que entraria no lugar) */
  certo: Cumprimento;
  /** HH:MM local da unidade */
  hora: string;
  motivo: MotivoDaSaudacao;
  /** a resposta foi mesmo alterada (só no ligado, e só com motivo `trocada` ou `inserida`) */
  trocou: boolean;
  /** só em `inserida`: o «Olá» ficou e o período entrou depois dele (unidade que pede «Olá, bom dia…»); a declaração do `responder` repete a mesma forma */
  olaComPeriodo?: true;
}

/**
 * Depois destas marcas o cumprimento é citação ou agradecimento, não saudação: aspas em qualquer lugar antes dele, verbo de fala em qualquer lugar antes dele (seguido de espaço ou de pontuação: «disse bom dia», «disse: bom dia», «falou, boa noite»),
 * e «pelo/pela» só COLADO nele («obrigada pelo bom dia»; «Aqui é a Sofia pela clínica, bom dia!» continua sendo saudação).
 */
const ANTES_DE_CITACAO = /["'“”‘’«»`]|(?:^|\s)(?:disse|disseram|falou|falaram|escreveu|mandou|respondeu)(?:[\s,:;-]|$)|(?:^|\s)(?:pelo|pela)\s*[,:;-]?$/;

const dois = (n: number) => String(n).padStart(2, '0');

/** «Bom dia» → «Boa tarde», «bom dia» → «boa tarde», «BOM DIA» → «BOA TARDE»: a caixa do que o modelo escreveu. */
function naCaixaDe(original: string, novo: Cumprimento): string {
  if (original === original.toUpperCase()) return novo.toUpperCase();
  return original[0] === original[0]!.toUpperCase() ? novo[0]!.toUpperCase() + novo.slice(1) : novo;
}

export interface SaudacaoCorrigida {
  texto: string;
  /** `null` = o detector não acusou nada (nada a fazer nem a registrar) */
  decisao: DecisaoDaSaudacao | null;
}

/** Decide e (se der) troca. NÃO olha a chave: quem chama decide se usa `texto` (ligado) ou só registra a decisão (seco). `decisao.trocou` já vem verdadeiro quando houve troca. */
export function corrigirSaudacaoPelaHora(texto: string, hora: Pick<HoraLocal, 'hora' | 'min'>): SaudacaoCorrigida {
  if (!texto || !/b(?:om|oa)\s/i.test(texto)) return { texto, decisao: null };
  const achado = acharCumprimentoForaDeHora(texto, hora);
  if (!achado) return { texto, decisao: null };
  const base = { dito: achado.dito, certo: cumprimentoQueServeAHora(hora, FOLGA_DO_SUBSTITUTO_MIN), hora: `${dois(hora.hora)}:${dois(hora.min)}` };
  const sem = (motivo: MotivoDaSaudacao): SaudacaoCorrigida => ({ texto, decisao: { ...base, motivo, trocou: false } });

  const linhas = texto.split('\n');
  const primeira = linhas.findIndex((l) => l.trim() !== '');
  if (achado.linha !== primeira) return sem('fora_da_abertura');
  if (ANTES_DE_CITACAO.test(achado.antes)) return sem('citacao');
  if (saudacoesDoTexto(texto).filter((s) => s.linha === achado.linha).length > 1) return sem('duas_saudacoes');

  // o índice vem do texto sem acento/minúsculo: só vale se o tratamento não mudou o tamanho da linha
  const linha = linhas[achado.linha]!;
  const trecho = linha.slice(achado.indiceNaLinha, achado.indiceNaLinha + achado.dito.length);
  if (trecho.toLowerCase() !== achado.dito) return sem('texto_com_tamanho_diferente');

  // «Fica bom dia 15 às 14h?»: «bom dia» seguido de número é o DIA DO MÊS, não saudação; trocar estragaria a data
  if (/^\s+\d/.test(linha.slice(achado.indiceNaLinha + achado.dito.length))) return sem('seguido_de_numero');

  linhas[achado.linha] = linha.slice(0, achado.indiceNaLinha) + naCaixaDe(trecho, base.certo) + linha.slice(achado.indiceNaLinha + achado.dito.length);
  return { texto: linhas.join('\n'), decisao: { ...base, motivo: 'trocada', trocou: true } };
}

/**
 * A interjeição de abertura que o cumprimento de hora substitui, no começo da linha: «Oi», «Oii», «Oiê», «Oiee», «Olá», «Olááá» (não «oitavo», «olaria»; «Oi😊» e «Oi…» valem).
 * Antes dela podem vir espaço, negrito/itálico do WhatsApp («*Olá*, Maria!») e emoji («😊 Oi, Carlos!»): ficam onde estão. Grupos: 1 = o que vem antes; 2 = a palavra.
 */
const INTERJEICAO_DE_ABERTURA = /^((?:[\s*_~]|\p{Extended_Pictographic}|[\uFE0E\uFE0F\u200D])*)(oi+[eê]*|ol[aá]+)(?![\p{L}\p{N}])/iu;
/** «Oi oi, Carlos!», «Olá, oi!»: a mesma interjeição repetida logo depois (só separada por espaço ou vírgula) sai junto com a primeira. */
const INTERJEICAO_REPETIDA = /^[ \t,]*(?:oi+[eê]*|ol[aá]+)(?![\p{L}\p{N}])/iu;
/** Palavra que abre a resposta em OUTRO idioma (espanhol, inglês): a Sofia respondeu na língua do paciente, e «Boa tarde!» na frente seria um corpo estranho. */
const ABERTURA_EM_OUTRO_IDIOMA = /^(?:[\s*_~¡¿]|\p{Extended_Pictographic}|[\uFE0E\uFE0F\u200D])*(?:hola|buen[oa]s?|saludos|hello|hi|hey|good\s+(?:morning|afternoon|evening|day))(?![\p{L}\p{N}])/iu;
/** Pontuação que só o espanhol usa: «¿Cómo estás?» em qualquer lugar do texto = a resposta não é em português. */
const PONTUACAO_ESPANHOLA = /[¡¿]/;

/** O que a unidade escreveu no papel e no prompt: onde mora a abertura fixa dela. O `Unit` do Prisma satisfaz. */
export type UnidadeParaSaudacao = Pick<UnidadeParaEmoji, 'sourcePapel' | 'systemPrompt'>;

/** «Olá, bom dia», «Olá, [bom dia/boa tarde/boa noite]» no texto da abertura (sem acento, minúsculo): o Olá FICA e o período vem depois. */
// o papel real de Tatuí vem com o colchete ESCAPADO pelo markdown: «Olá, \[bom dia/boa tarde/boa noite\] {nome}!» (a barra antes do `[`, como em `emoji-da-unidade.ts`)
const OLA_COM_PERIODO_NO_PAPEL = /\bola,?\s*(?:\\?\[)?\s*(?:bom dia|boa tarde|boa noite)\b/;
const doPapel = new WeakMap<object, boolean>();

/**
 * Esta unidade escreveu no PAPEL (ou no prompt) uma abertura fixa que é «Olá, bom dia {nome}!» (Salto: «- Mulher: "Olá, bom dia {nome}! …"»; Tatuí: «"Olá, [bom dia/boa tarde/boa noite] {nome}! …"»)?
 * Quem decide é o que a clínica escreveu, não o slug: outra unidade que escrever a mesma abertura passa a ter o mesmo comportamento, e quem tirar a abertura do papel volta ao padrão.
 * Exige as DUAS coisas: a abertura marcada como fixa (`unidadeTemAberturaFixa`: título «PRIMEIRA MENSAGEM» / «1. SAUDAÇÃO» com o texto) e o «Olá» seguido do período nela.
 */
export function unidadePedeOlaComPeriodo(u: UnidadeParaSaudacao): boolean {
  const lido = doPapel.get(u);
  if (lido !== undefined) return lido;
  const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const textos = [u.sourcePapel, u.systemPrompt].filter((t): t is string => typeof t === 'string' && t.trim() !== '');
  const pede = textos.length > 0 && unidadeTemAberturaFixa(u) && textos.some((t) => OLA_COM_PERIODO_NO_PAPEL.test(semAcento(t)));
  doPapel.set(u, pede);
  return pede;
}

export interface OpcoesDoCumprimento {
  /** a unidade pede «Olá, boa tarde, Maria!» (`unidadePedeOlaComPeriodo`): o «Olá» não é trocado, o período entra depois dele */
  olaComPeriodo?: boolean;
}

/**
 * O texto JÁ cumprimentou? Alguma saudação de hora em QUALQUER ponto do texto (não só nos primeiros 40 caracteres da linha, que é o alcance do detector da revisora): a que é despedida
 * («tenha uma boa noite»), citação da fala do paciente ou agradecimento («obrigada pelo bom dia») não é a abertura da Sofia. A marca de citação só vale perto do cumprimento (os 40
 * caracteres antes dele): aspas lá no começo da frase não desfazem um «boa tarde!» no fim dela.
 */
function jaCumprimentou(texto: string): boolean {
  const linhas = texto.split('\n');
  return saudacoesDoTexto(texto, Infinity).some(
    (x) =>
      !ANTES_DE_CITACAO.test(x.antes.slice(-40)) &&
      // «Fica bom dia 15 às 14h?»: seguido de número é o DIA DO MÊS, não saudação (a mesma regra da troca)
      !/^\s+\d/.test((linhas[x.linha] ?? '').slice(x.indiceNaLinha + x.dito.length)),
  );
}

/**
 * 1ª RESPOSTA da conversa: garante que ela abre com «Bom dia», «Boa tarde» ou «Boa noite» pela hora local da unidade. NÃO olha a chave nem se é mesmo a 1ª resposta: quem chama decide
 * (o guardrail só chama com `primeiraResposta`; o seco só registra a decisão). Nunca duplica: com qualquer saudação de hora no texto (o mesmo detector da troca, no texto inteiro) devolve o texto como veio,
 * sem decisão; resposta em espanhol ou inglês também fica como veio.
 *
 * «Oi, Carlos! …» → «Boa tarde, Carlos! …» (a interjeição vira o cumprimento); «Oi tudo bem?» → «Boa tarde, tudo bem?»; «Oi oi, Carlos!» → «Boa tarde, Carlos!»; «*Olá*, Maria!» → «*Boa tarde*, Maria!»;
 * qualquer outra abertura ganha «Boa tarde! » na frente («Prazer, Carlos! 😊 …» → «Boa tarde! Prazer, Carlos! 😊 …»). Com `olaComPeriodo`, «Olá» fica e o período entra depois: «Olá, Maria!» → «Olá, boa tarde, Maria!».
 * O resto da mensagem não muda. Texto vazio: nada.
 */
export function garantirCumprimentoNaAbertura(texto: string, hora: Pick<HoraLocal, 'hora' | 'min'>, opcoes: OpcoesDoCumprimento = {}): SaudacaoCorrigida {
  if (!texto || !texto.trim()) return { texto, decisao: null };
  if (jaCumprimentou(texto)) return { texto, decisao: null };
  const linhas = texto.split('\n');
  const primeira = linhas.findIndex((l) => l.trim() !== '');
  const linha = linhas[primeira]!;
  if (PONTUACAO_ESPANHOLA.test(texto) || ABERTURA_EM_OUTRO_IDIOMA.test(linha)) return { texto, decisao: null };
  const certo = cumprimentoQueServeAHora(hora, FOLGA_DO_SUBSTITUTO_MIN);
  const Certo = certo[0]!.toUpperCase() + certo.slice(1);
  const interjeicao = INTERJEICAO_DE_ABERTURA.exec(linha);
  const ola = olaComPeriodoNaAbertura(interjeicao, opcoes);
  if (interjeicao) {
    let resto = linha.slice(interjeicao[0].length);
    while (INTERJEICAO_REPETIDA.test(resto)) resto = resto.replace(INTERJEICAO_REPETIDA, '');
    // «Oi tudo bem?» não tem pontuação depois: «Boa tarde tudo bem?» pede a vírgula
    const virgula = /^[ \t]+\p{L}/u.test(resto) ? ',' : '';
    linhas[primeira] = ola ? `${interjeicao[1]}${interjeicao[2]}, ${certo}${virgula}${resto}` : `${interjeicao[1]}${Certo}${virgula}${resto}`;
  } else {
    const recuo = /^\s*/.exec(linha)![0];
    linhas[primeira] = `${recuo}${Certo}! ${linha.slice(recuo.length)}`;
  }
  return {
    texto: linhas.join('\n'),
    decisao: { dito: 'nenhum', certo, hora: `${dois(hora.hora)}:${dois(hora.min)}`, motivo: 'inserida', trocou: true, ...(ola ? { olaComPeriodo: true as const } : {}) },
  };
}

/** A abertura é «Olá» (não «Oi») e a unidade pede o «Olá» com o período depois dele? */
function olaComPeriodoNaAbertura(interjeicao: RegExpExecArray | null, opcoes: OpcoesDoCumprimento): boolean {
  return !!opcoes.olaComPeriodo && !!interjeicao && /^ol/i.test(interjeicao[2]!);
}

/**
 * A declaração do `responder` (ferramenta de resposta estruturada) leva a MESMA mensagem. O `validar` só confere as declarações (passaAEquipe, marcação, horário)
 * quando `mesmoTexto(declarada, texto que sai)` dá pelo menos 0,85: trocar «Bom dia» por «Boa tarde» muda 2 palavras e, numa mensagem de até 13 palavras,
 * derrubaria a conferência (a de `passa-sem-pausar` inclusive). Por isso a MESMA troca vai para a mensagem declarada.
 */
export function saudacaoNaDeclaracao<T extends { mensagem: string }>(resposta: T | null, d: Pick<DecisaoDaSaudacao, 'hora' | 'trocou'> & { motivo?: MotivoDaSaudacao; olaComPeriodo?: boolean }): T | null {
  if (!resposta || !d.trocou) return resposta;
  const [hora, min] = d.hora.split(':').map(Number);
  const h = { hora: hora ?? 0, min: min ?? 0 };
  const nela = d.motivo === 'inserida' ? garantirCumprimentoNaAbertura(resposta.mensagem, h, { olaComPeriodo: d.olaComPeriodo }) : corrigirSaudacaoPelaHora(resposta.mensagem, h);
  return nela.decisao?.trocou ? { ...resposta, mensagem: nela.texto } : resposta;
}

/**
 * A abertura que o guardrail deixou ainda está no texto que sai? Depois da troca (ligado) é o cumprimento certo; em seco a resposta não mudou, é o que o modelo disse.
 * Usada no turno de aviso urgente, em que a confirmação padronizada é ANEXADA depois do aviso do modelo (a abertura chega ao paciente) em vez de tomar o lugar da resposta.
 */
export function saudacaoSegueNoTexto(textoFinal: string, d: Pick<DecisaoDaSaudacao, 'dito' | 'certo' | 'trocou'> | undefined): boolean {
  if (!d) return false;
  // cumprimento que a regra só ACRESCENTARIA (seco): o texto não tem o que procurar, e a abertura do modelo segue sendo a que sai
  if (d.dito === 'nenhum' && !d.trocou) return true;
  return textoFinal.toLowerCase().includes(d.trocou ? d.certo : d.dito);
}

/**
 * Grava em `automacao_simulacoes` o par «de → para», a hora local e o código do motivo (NUNCA o texto da mensagem nem dado do paciente): no SECO é o que a regra
 * trocaria; no LIGADO é o que ela trocou (a régua e o CRM novo não deixam rastro por turno, e sem isto não haveria número para provar depois de ligar).
 * Um registro por cartão (a tabela é por unidade+automação+cartão+alvo): o que vale é a última decisão daquele cartão. Nunca lança.
 *
 * `acao` é `gravaria` nos dois casos (não há uma ação «gravou» no catálogo da tela); o que separa «trocaria» (seco) de «trocou» (ligado) é o `valor`
 * (`bom dia → boa tarde` × `bom dia → boa tarde (trocou)`), e isso também importa para a trava de 1 hora do `registrarSimulacao`, que NÃO olha o motivo:
 * sem a diferença no `valor`, um «trocou» logo depois de um «trocaria» do mesmo cartão (a chave foi ligada no meio da hora) sumiria sem ir ao banco.
 */
export function registrarDaSaudacao(unit: { id: string; slug: string }, leadId: number, d: DecisaoDaSaudacao, simular: typeof registrarSimulacao = registrarSimulacao): void {
  try {
    const troca = d.motivo === 'trocada' || d.motivo === 'inserida';
    simular(unit, ID_AUTOMACAO_SAUDACAO, {
      leadId,
      acao: troca ? 'gravaria' : 'pularia',
      alvo: 'saudação da abertura',
      valor: troca ? `${d.dito} → ${d.certo}${d.trocou ? ' (trocou)' : ''}` : `${d.dito} (fica: ${d.motivo})`,
      motivo: `${d.motivo === 'inserida' ? 'primeira_resposta_sem_cumprimento' : 'cumprimento_fora_de_hora'} às ${d.hora} (hora local); ${troca ? (d.trocou ? 'trocou' : 'trocaria') : 'deixou como está'}: ${d.motivo}`,
    });
  } catch {
    // o registro nunca derruba a resposta
  }
}
