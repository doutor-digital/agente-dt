import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import type { Estado } from '../lib/automacoes-estado.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';
import { acharCumprimentoForaDeHora, cumprimentoQueServeAHora, saudacoesDoTexto, type Cumprimento, type HoraLocal } from '../lib/revisora-de-saida.js';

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
 *  - a abertura é «Oi», «Oiê», «Olá» (com ou sem nome depois): a interjeição VIRA o cumprimento («Oi, Carlos!» → «Boa tarde, Carlos!»), sem ficar «Oi, Carlos! Boa tarde»;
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

/** «Oi», «Oii», «Oiê», «Olá» no começo da linha, sozinhos (não «oitavo», «olaria»; «Oi😊» e «Oi…» valem): a interjeição que o cumprimento de hora substitui. */
const INTERJEICAO_DE_ABERTURA = /^(\s*)(?:oi+ê?|oie|ol[aá])(?![\p{L}\p{N}])/iu;

/**
 * 1ª RESPOSTA da conversa: garante que ela abre com «Bom dia», «Boa tarde» ou «Boa noite» pela hora local da unidade. NÃO olha a chave nem se é mesmo a 1ª resposta: quem chama decide
 * (o guardrail só chama com `primeiraResposta`; o seco só registra a decisão). Nunca duplica: com qualquer saudação de hora no texto (o mesmo detector da troca) devolve o texto como veio, sem decisão.
 *
 * «Oi, Carlos! …» → «Boa tarde, Carlos! …» (a interjeição vira o cumprimento); «Oi tudo bem?» → «Boa tarde, tudo bem?»; qualquer outra abertura ganha «Boa tarde! » na frente
 * («Prazer, Carlos! 😊 …» → «Boa tarde! Prazer, Carlos! 😊 …»). O resto da mensagem não muda. Texto vazio: nada.
 */
export function garantirCumprimentoNaAbertura(texto: string, hora: Pick<HoraLocal, 'hora' | 'min'>): SaudacaoCorrigida {
  if (!texto || !texto.trim()) return { texto, decisao: null };
  // «já cumprimentou» = alguma saudação de verdade no texto; a que é citação da fala do paciente ou agradecimento («obrigada pelo bom dia») não é a abertura da Sofia
  if (saudacoesDoTexto(texto).some((x) => !ANTES_DE_CITACAO.test(x.antes))) return { texto, decisao: null };
  const certo = cumprimentoQueServeAHora(hora, FOLGA_DO_SUBSTITUTO_MIN);
  const Certo = certo[0]!.toUpperCase() + certo.slice(1);
  const linhas = texto.split('\n');
  const primeira = linhas.findIndex((l) => l.trim() !== '');
  const linha = linhas[primeira]!;
  const interjeicao = INTERJEICAO_DE_ABERTURA.exec(linha);
  if (interjeicao) {
    const resto = linha.slice(interjeicao[0].length);
    // «Oi tudo bem?» não tem pontuação depois: «Boa tarde tudo bem?» pede a vírgula
    linhas[primeira] = `${interjeicao[1]}${Certo}${/^[ \t]+\p{L}/u.test(resto) ? ',' : ''}${resto}`;
  } else {
    const recuo = /^\s*/.exec(linha)![0];
    linhas[primeira] = `${recuo}${Certo}! ${linha.slice(recuo.length)}`;
  }
  return { texto: linhas.join('\n'), decisao: { dito: 'nenhum', certo, hora: `${dois(hora.hora)}:${dois(hora.min)}`, motivo: 'inserida', trocou: true } };
}

/**
 * A declaração do `responder` (ferramenta de resposta estruturada) leva a MESMA mensagem. O `validar` só confere as declarações (passaAEquipe, marcação, horário)
 * quando `mesmoTexto(declarada, texto que sai)` dá pelo menos 0,85: trocar «Bom dia» por «Boa tarde» muda 2 palavras e, numa mensagem de até 13 palavras,
 * derrubaria a conferência (a de `passa-sem-pausar` inclusive). Por isso a MESMA troca vai para a mensagem declarada.
 */
export function saudacaoNaDeclaracao<T extends { mensagem: string }>(resposta: T | null, d: Pick<DecisaoDaSaudacao, 'hora' | 'trocou'> & { motivo?: MotivoDaSaudacao }): T | null {
  if (!resposta || !d.trocou) return resposta;
  const [hora, min] = d.hora.split(':').map(Number);
  const h = { hora: hora ?? 0, min: min ?? 0 };
  const nela = d.motivo === 'inserida' ? garantirCumprimentoNaAbertura(resposta.mensagem, h) : corrigirSaudacaoPelaHora(resposta.mensagem, h);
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
