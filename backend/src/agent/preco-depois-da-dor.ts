/**
 * Valor da consulta DEPOIS da dor — a regra da Suzanne com trava no código (18/12/2026).
 *
 * A regra (áudio dela, 18/12 12h08): quem entra perguntando «qual o valor da consulta?» na 1ª vez ouve «me conta um pouquinho o que o senhor sente, a dor
 * na cervical, na lombar» e NÃO recebe o valor. Já contou a dor, OU perguntou o valor pela 2ª vez, OU disse que não quer contar: o valor sai NA HORA, na
 * mesma mensagem, com 2 horários. Valor do TRATAMENTO nunca: continua só na consulta.
 *
 * Só escrever isso no texto não segura: Salto e Tatuí têm as duas lições e seguraram 24 de 43 pedidos depois da dor; nas 9 unidades da Suzanne a Sofia
 * segurou 61 de 131 (47%) depois da dor (01–18/12, «segurou» = sem «R$» até 3 min depois). O bloco `<preco_insistido>` (preco-insistido.ts) já manda o valor
 * na 2ª pergunta e o modelo ainda o desobedece. Por isso esta trava: depois que o modelo escreve e antes de enviar, o código confere e, se faltar o valor,
 * refaz UMA vez com a instrução na cara.
 *
 * ESTE ARQUIVO É A DECISÃO (pura, sem banco, sem modelo): quem chama (agent/graph.ts no Kommo; lib/chatwoot-trava-preco.ts no CRM) cuida de refazer, de
 * deixar o passo no rastro e do «só no papel».
 *
 * «JÁ CONTOU A DOR», por ordem de confiança:
 *  1. o CARTÃO: `queixa`/`tempo_dor` gravados (memória do lead no Kommo, atributo `queixa` do Chatwoot). Dado estruturado, sem ler a fala.
 *  2. a CONVERSA: uma fala do paciente DEPOIS da 1ª resposta da Sofia e antes da rajada atual, com assunto clínico (o texto pronto do anúncio, escrito antes de qualquer resposta, NÃO conta) (`temQueixaClinica`, o mesmo reconhecedor da rajada). Entra porque
 *     o cartão só ganha a queixa depois do resumo (medido: das conversas em que ele contou a dor antes de pedir o valor, só ~65% têm `queixa` hoje e ~48% já
 *     tinham memória gravada na hora do pedido). Se este reconhecedor for reprovado em 2 revisões, a regra da casa é APAGAR este caminho (fica só o cartão),
 *     não remendar.
 *  A fala da PRÓPRIA rajada do pedido não conta: «queria saber do tratamento de hérnia / quanto custa a consulta?» é o primeiro contato «de cara» (a bateria
 *  trata assim: preço sem perguntar da dor é falha). A Sofia acolhe e pergunta; se ele insistir, vale a 2ª pergunta.
 *
 * NUNCA mexe quando: o pedido é do tratamento/sessões (renderPrecoDasSessoes cuida), a conversa já foi passada à equipe/marcada neste turno, há sinal de alerta
 * (o passe troca a resposta), o paciente já faz tratamento ou o turno é de despedida.
 */
import { UNIDADES_COM_REGRA_DE_PRECO_PROPRIA, UNIDADES_DA_REGRA_DE_PRECO, unidadeTemATravaDoValor, unidadeTemRegraDePrecoPropria } from '../lib/automacoes.js';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { canonizarFatos } from '../services/fatos-canonicos.js';
import { horariosOferecidos, horariosQueJaPassaram, perguntaTurnoSemHorario } from './horario-oferecido.js';
import { falaDeConvenio } from './convenio-no-turno.js';
import { falaVagaDeSinal } from './falta-para-agendar.js';
import { pacienteEncerrou } from './paciente-encerrou.js';
import { cobraRespostaDoValor, contarPerguntasDePrecoDaConsulta, insistenciaNoPreco, perguntaPrecoDaConsulta, precoDasSessoesEmAberto, type Insistencia } from './preco-insistido.js';
import { fraseDePrecoSegurado } from './sem-promessa-de-retorno.js';
import { temQueixaClinica } from './rajada.js';
import type { Fala } from './repeticao.js';

export const ID_PRECO_DEPOIS_DA_DOR = 'preco-depois-da-dor';
export { UNIDADES_COM_REGRA_DE_PRECO_PROPRIA, UNIDADES_DA_REGRA_DE_PRECO, unidadeTemRegraDePrecoPropria };

/**
 * O estado da chave numa unidade. Fora das listas é SEMPRE `desligado` (a tela mostra «fora», o código também recusa); sem linha gravada e sem `.env`, desligado.
 * As listas são duas, de propósito: as 9 da Suzanne (e gêmeas) e as de regra de preço própria (Boa Vista) — `unidadeTemATravaDoValor` une as duas aqui, na hora.
 */
export function precoDepoisDaDorEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug || !unidadeTemATravaDoValor(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_PRECO_DEPOIS_DA_DOR, env.PRECO_DEPOIS_DA_DOR_SLUGS);
}

/**
 * Reescritas do guardrail que são de SEGURANÇA e vencem a regra do valor (pronto-socorro, sinal de alerta, regra clínica, lacuna/roteiro, promessa de reembolso, mapa): se uma delas
 * trocou o texto, a garantia do valor NÃO o desfaz. As demais (tom, preço corrigido…) mantêm a obrigação do valor da consulta.
 */
export const GUARDRAIL_QUE_VENCE_O_VALOR = /^(?:pronto_socorro|clinico:|alerta_com_venda|lacuna|marcador_do_roteiro|sem_promessa|sem_garantia|mapa:|preco:)/;
export const guardrailVenceOValor = (triggered: readonly string[]): boolean => triggered.some((t) => GUARDRAIL_QUE_VENCE_O_VALOR.test(t));

/**
 * Depois do guardrail: a garantia do valor deve rodar? Só quando ele REESCREVEU, a reescrita não é de segurança (`preco:` = a resposta tinha valor fora do catálogo e virou a frase «deixa eu
 * confirmar direito o valor»: antepor o valor a ela se contradiria) e o texto que ficou não é a frase de preço segurado (`FALLBACK_PRECO`, em qualquer das duas versões). Um lugar só para o Kommo (graph.ts) e o CRM (chatwoot-sofia.ts).
 */
export function deveGarantirDepoisDoGuardrail(g: { rewritten: boolean; triggered: readonly string[]; text: string }): boolean {
  return g.rewritten && !guardrailVenceOValor(g.triggered) && !fraseDePrecoSegurado().some((f) => g.text.trim() === f.trim());
}

export type MotivoDoValor = 'contou-a-dor' | Insistencia;
export type DorVia = 'cartao' | 'conversa';

export interface VereditoDoValor {
  dispara: boolean;
  /** Por que o valor tem de sair agora. Só quando `dispara`. */
  motivo?: MotivoDoValor;
  /** De onde veio o «já contou a dor» (quando foi ele a razão). */
  dorVia?: DorVia | null;
  /** Por que NÃO disparou (para o teste e para quem quiser medir): só informativo. */
  semTrava?: 'sem-resposta' | 'sem-pedido' | 'tratamento' | 'de-cara' | 'ja-tem-valor';
}

/** Valor em reais dito pela IA. «R$ 350», «R$350,00», «350 reais». */
const VALORES_DITOS = /R\$\s*(\d[\d.]*(?:,\d{1,2})?)|\b(\d[\d.]*(?:,\d{1,2})?)\s*reais\b/gi;

/** Os valores em reais que o texto cita, como número (R$ 1.200,50 → 1200.5). */
export function valoresCitados(texto: string): number[] {
  const achados: number[] = [];
  for (const m of (texto ?? '').matchAll(VALORES_DITOS)) {
    const bruto = m[1] ?? m[2];
    // «1.200» e «1.200,50» têm ponto de milhar; «350.00» (à americana) e «350,00» são centavos
    const n = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(bruto) ? Number(bruto.replace(/\./g, '').replace(',', '.')) : Number(bruto.replace(',', '.'));
    if (Number.isFinite(n)) achados.push(n);
  }
  return achados;
}

/**
 * A resposta traz o valor da consulta? Com `valores` (o valor da consulta da unidade, das fontes, e o da oferta da campanha vigente), basta UM deles aparecer:
 * «R$ 50 de sinal» ou «a partir de R$ 2.000» sozinhos NÃO são o valor da consulta. Sem `valores` (a unidade não tem os dois valores claros nas fontes), qualquer «R$ N» vale.
 */
export function respostaTemOValor(texto: string, valores?: readonly number[]): boolean {
  const citados = valoresCitados(texto);
  if (citados.length === 0) return false;
  if (!valores || valores.length === 0) return true;
  return citados.some((c) => valores.some((v) => Math.abs(c - v) < 0.005));
}

/**
 * Valor de quem tem PLANO (Canaã, 21/12/2026: «quando o lead informar que possui plano de saúde, a consulta fica por R$ 200»). Sem ele em `valores`, a trava achava
 * que o «Como você tem Unimed, a consulta fica R$ 200» não tinha o valor e colava «R$ 350 no dia, ou R$ 250 no Pix» na frente.
 * Lido das fontes da PRÓPRIA unidade: o único «R$ N» abaixo do antecipado dito numa frase de plano/convênio (`falaDeConvenio`, que já tira «plano de tratamento»)
 * que não fala de sinal/entrada/taxa/reserva (o mesmo corte de `valoresDaConsulta`). Nenhum ou mais de um → null, e a trava fica como sempre foi.
 */
export function valorDoPlanoDaUnidade(textos: ReadonlyArray<string | null | undefined>, antecipado: number | null | undefined): number | null {
  if (!antecipado) return null;
  const candidatos = new Set(
    textos
      .filter(Boolean)
      .join('\n')
      .split(/(?<=[.!?\n])\s/)
      .filter((f) => falaDeConvenio(f) && !/(?:sinal|entrada|taxa|reserva)/i.test(f))
      .flatMap(valoresCitados)
      .filter((v) => v > 0 && v < antecipado),
  );
  return candidatos.size === 1 ? [...candidatos][0] : null;
}

/**
 * Os valores que contam como «o valor da consulta» NESTA conversa: os da unidade e, se alguém na conversa falou de plano/convênio (`falaDeConvenio`), também o valor
 * de quem tem plano. Fora de conversa de plano, ou unidade sem valor de plano nas fontes, ou sem os valores da unidade (aí qualquer «R$ N» já vale): nada muda.
 */
export function valoresComOPlano(valores: readonly number[], valorDoPlano: number | null | undefined, falas: readonly Fala[]): number[] {
  if (valorDoPlano == null || valores.length === 0 || valores.includes(valorDoPlano)) return [...valores];
  if (!falas.some((f) => falaDeConvenio(f.texto))) return [...valores];
  return [...valores, valorDoPlano];
}

/**
 * A refeita pode oferecer horário? A trava da agenda (horario-oferecido.ts) roda ANTES desta e não vê o texto refeito, então a conta é refeita aqui: horário só com a
 * agenda consultada NESTE turno e sem horário que já passou; «manhã ou tarde?» no lugar de horários não vale. Sem horário na refeita, só a pergunta de turno é conferida.
 */
export function refeitaSemHorarioInventado(texto: string, agoraLocal: string, consultouAgendaNoTurno: boolean): boolean {
  const ofertas = horariosOferecidos(texto, agoraLocal);
  if (ofertas.length === 0) return !perguntaTurnoSemHorario(texto, agoraLocal);
  return consultouAgendaNoTurno && horariosQueJaPassaram(ofertas, agoraLocal).length === 0;
}

const SEM_MARCAS = /\[(?:áudio|imagem|arquivo)[^\]]*\]:?/gi;

/** Valor de fato que NÃO é queixa («não informado», «—»): o cartão tem a chave, mas vazia de verdade. */
const FATO_VAZIO = /^(?:n[aã]o\s+(?:informad|sabe|dito|relatad|mencionad)|sem\s+(?:informa|queixa|dado)|nenhum|nada\b|desconhecid|indefinid|pendente|a\s+definir)|^n\/?a\.?$|^\W*$/i;

/** Chaves canônicas (`canonizarFatos`) em que a queixa é guardada. `dor`/`localizacao_dor`/`queixa_principal` viram `queixa`. */
const CHAVES_DA_QUEIXA = ['queixa', 'tempo_dor'] as const;

/** O CARTÃO já traz a queixa (ou o tempo da dor)? Dado estruturado: não lê fala. */
export function dorNoCartao(fatos: Record<string, unknown> | null | undefined): boolean {
  const f = canonizarFatos(fatos);
  return CHAVES_DA_QUEIXA.some((k) => {
    const v = f[k];
    if (v === null || v === undefined) return false;
    const t = typeof v === 'string' ? v.trim() : JSON.stringify(v);
    return t.length > 1 && !FATO_VAZIO.test(t);
  });
}

/** Onde começa a rajada atual: as falas do paciente desde a última fala da IA, olhando até a última do paciente. */
function limitesDaRajada(falas: readonly Fala[]): { ini: number; fim: number } | null {
  let fim = falas.length - 1;
  while (fim >= 0 && falas[fim].papel !== 'paciente') fim--;
  if (fim < 0) return null;
  let ini = fim;
  while (ini - 1 >= 0 && falas[ini - 1].papel === 'paciente') ini--;
  return { ini, fim };
}

/**
 * RELATO DE SINTOMA (não só assunto clínico): o paciente CONTA o que sente ou tem. Não conta: pergunta («vocês atendem hérnia de disco?», «é da clínica de coluna?», «trata ciático?»),
 * nem menção a anúncio/propaganda («vi o anúncio sobre hérnia»). Conta: relato na 1ª pessoa ou sintoma explícito («tenho hérnia», «minha lombar dói faz 2 meses», «sinto formigamento»).
 * A regra da casa vale aqui: esta é a 1ª reprovação do reconhecedor (sênior, 18/12); na 2ª o caminho da FALA é apagado (`dorNaConversa` devolve false) e ficam só o cartão, a 2ª
 * pergunta e a recusa.
 */
const ABERTURA_DE_PERGUNTA = /^\s*(?:e\s+)?(?:voc[eê]s?|vcs?|atende[mn]?|atendem|trata[m]?|tratam|[eé]\s+d[aeo]s?|[eé]\s+(?:uma?|essa|esse)|tem|t[eê]m|fazem|faz|fa[cç]o|h[aá]|existe|como|qual|quais|quanto|onde|quando|pode|podem|d[aá]\s+pra|resolve|cura)\b/i;
const MENCAO_A_ANUNCIO = /\b(?:an[uú]ncios?|propagandas?|vi\s+(?:o|a|no|na|aqui|voc[eê]s|que|isso|essa|esse)|vi\b.*\b(?:instagram|facebook|face|insta|tiktok|youtube|google)|(?:instagram|facebook|insta|tiktok)\b)/i;
const PRIMEIRA_PESSOA = /\b(?:tenho|tinha|sinto|senti|sentindo|estou|t[oô]|to\s+com|minha|meu|minhas|meus|me\s+d[oó]i|me\s+doe|sofro|sofrendo|fiz|tive|tem\s+me|comecei|ficou|fiquei|n[aã]o\s+consigo)\b/i;
const SINTOMA_EXPLICITO = /\bd[oó]i\b|\bdoeu\b|\bdoendo\b|\bdor(?:es)?\b|dolorid|formig|dorm[eê]ncia|dormente|adormec|travad|trav(?:ou|ei)\b|fraqueza|ci[aá]tic|inchad|queima|irradia|\bdesce\s+(?:pra|para|pela|pelo|at[eé])\b|sem\s+for[cç]a/i;

export function clausulaDeSintoma(texto: string): string | null {
  const clausulas = texto
    .replace(SEM_MARCAS, ' ')
    .split(/[\n.!;]+|\s*,\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
  // a pergunta fecha com «?» na ÚLTIMA cláusula da frase; «tenho dor na lombar, vocês atendem?» tem uma cláusula de relato e outra de pergunta
  return (
    clausulas.find((c) => {
      if (c.endsWith('?') || ABERTURA_DE_PERGUNTA.test(c) || MENCAO_A_ANUNCIO.test(c)) return false;
      return temQueixaClinica(c) && (PRIMEIRA_PESSOA.test(c) || SINTOMA_EXPLICITO.test(c));
    }) ?? null
  );
}

export const relatouSintoma = (texto: string): boolean => clausulaDeSintoma(texto) !== null;

/**
 * Uma fala do paciente DEPOIS da 1ª resposta da Sofia e ANTES da rajada atual RELATA sintoma? (o caminho 2 da «dor contada»; ver o topo do arquivo)
 * O que ele escreveu antes de qualquer resposta dela NÃO conta pela fala: é o texto pronto do anúncio («Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!»,
 * 31 conversas nas 9 unidades desde 01/12), não alguém contando o que sente. Sem fala da IA ainda, nada conta (o cartão e a 2ª pergunta seguem valendo).
 */
function dorNaConversa(falas: readonly Fala[], ini: number): boolean {
  const primeiraDaIa = falas.findIndex((f) => f.papel === 'ia');
  if (primeiraDaIa < 0 || primeiraDaIa >= ini) return false;
  for (let i = primeiraDaIa + 1; i < ini; i++) {
    if (falas[i].papel !== 'paciente') continue;
    if (relatouSintoma(falas[i].texto)) return true;
  }
  return false;
}

export interface EntradaDoValor {
  /** A conversa em falas, com a fala do paciente deste turno por último (a mesma lista de `analisarRepeticao`). */
  falas: readonly Fala[];
  /** Os fatos do cartão (memória do lead / atributos do Chatwoot). */
  fatos?: Record<string, unknown> | null;
  /** A resposta que o modelo escreveu e que ainda não saiu. */
  resposta: string;
  /** O valor da consulta da unidade (e o da oferta vigente): ver `respostaTemOValor`. Ausente = qualquer «R$ N» vale. */
  valores?: readonly number[];
  /**
   * SÓ as unidades de regra de preço própria (Boa Vista; `unidadeTemRegraDePrecoPropria`): o paciente que RESPONDE à pergunta da dor, sem pedir o valor de novo, recebe o valor nessa resposta quando o
   * pedido do valor da CONSULTA ficou em aberto (decisão do João, 24/12/2026: «já passa logo pro paciente não desistir e oferecer vaga mediante ao sinal obrigatório»). Ausente/falso (as 9 da Suzanne e
   * gêmeas): a decisão é a de sempre, byte a byte (um pedido do valor nesta rajada, ou a insistência).
   */
  valorAoContarADor?: boolean;
  /**
   * Só vale com `valorAoContarADor`: a unidade FAZ a pergunta de sinal de alerta (não tem a chave `sem-pergunta-de-alerta`). Então a fala VAGA («formigamento», «dormência», «perna fraca»; `falaVagaDeSinal`) não dispara
   * o caminho novo: o <valor_e_horario> manda a pergunta de UM sinal ANTES do valor, e a refeita (valor + horários) passaria por cima dela. Ausente = não segura.
   */
  segurarFalaVagaDeSinal?: boolean;
}

/**
 * O pedido do valor da CONSULTA ficou EM ABERTO? O paciente perguntou em fala anterior à rajada atual e nenhuma resposta da Sofia desde então trouxe o valor (quem já o recebeu cai em `ja-tem-valor`, antes).
 * Pedido de sessões/tratamento não entra (`perguntaPrecoDaConsulta` é só da consulta; o do tratamento já saiu como `tratamento`).
 */
function pedidoDoValorEmAberto(falas: readonly Fala[], ini: number, valores?: readonly number[]): boolean {
  let pedido = -1;
  for (let i = 0; i < ini; i++) {
    if (falas[i].papel === 'paciente' && perguntaPrecoDaConsulta(falas[i].texto.replace(SEM_MARCAS, ' '))) pedido = i;
  }
  if (pedido < 0) return false;
  return !falas.slice(pedido + 1, ini).some((f) => f.papel === 'ia' && respostaTemOValor(f.texto, valores));
}

/** A fala da Sofia que veio logo antes da rajada perguntou da dor («onde dói e há quanto tempo?», «o que você está sentindo?»). */
const SUJEITO = String.raw`(?:(?:voc[eê]|vc|o\s+senhor|a\s+senhora)\s+)?`;
const PERGUNTA_DA_DOR = new RegExp(
  [
    String.raw`onde\s+(?:[eé]\s+que\s+)?(?:est[aá]\s+|t[aá]\s+)?(?:d[oó]i|doendo)`,
    String.raw`h[aá]\s+quanto\s+tempo`,
    String.raw`o\s+que\s+${SUJEITO}(?:est[aá]\s+|t[aá]\s+)?sentindo`,
    String.raw`o\s+que\s+(?:est[aá]\s+)?(?:te\s+|lhe\s+)?(?:incomod|aflig|traz)`,
    String.raw`qual\s+(?:[eé]\s+)?a\s+sua\s+(?:queixa|dor)`,
    String.raw`como\s+[eé]\s+(?:essa|a|sua)\s+dor`,
    String.raw`me\s+(?:conta|fala|diz|explica)[^.?!]*(?:sente|sentindo|d[oó]i|dor|incomod)`,
    String.raw`[eé]\s+mais\s+(?:n[ao]s?|em)\s+[\p{L}\s]{1,30}?\s+ou\s+(?:mais\s+)?(?:n[ao]s?|em)\s+`,
  ].join('|'),
  'iu',
);
/** Resposta que só traz o TEMPO da dor («faz uns 2 meses», «faz um mês», «há uns dois meses», «há mais ou menos um ano»): é parte da resposta a «onde dói e há quanto tempo?». Unicode: «há» e «mês» levam acento. */
const SO_O_TEMPO_DA_DOR = new RegExp(
  String.raw`(?<![\p{L}\d])(?:faz|h[aá]|desde)(?![\p{L}\d])[^?]*?(?<![\p{L}\d])(?:\d+|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|doze|v[aá]rios?|alguns|algumas|muit[oa]s?)\s*(?:dias?|semanas?|m[eê]s(?:es)?|anos?)(?![\p{L}\d])|(?<![\p{L}\d])\d+\s*(?:dias?|semanas?|m[eê]s(?:es)?|anos?)(?![\p{L}\d])`,
  'iu',
);

/**
 * A rajada atual RESPONDE à pergunta da dor? A fala da Sofia logo antes perguntou da dor E a rajada a conta: relato de sintoma (`relatouSintoma`, o de sempre) ou a RESPOSTA CURTA («é na lombar, faz uns 2 meses», «faz uns 2 meses»:
 * sem verbo de 1ª pessoa o relato não a reconhece), com assunto clínico (`temQueixaClinica`) ou só o tempo da dor, e sem pergunta. A regra da casa vale aqui: se este
 * segundo caminho for reprovado em 2 revisões, apaga-se (fica o relato de sintoma), não se remenda.
 */
function rajadaContaADor(falas: readonly Fala[], ini: number, rajada: string): boolean {
  // vale como RESPOSTA: a fala da Sofia logo antes perguntou da dor (um «minha lombar dói» solto numa conversa de convênio não força valor e horários)
  const anterior = falas[ini - 1];
  if (!anterior || anterior.papel !== 'ia' || !PERGUNTA_DA_DOR.test(anterior.texto)) return false;
  if (relatouSintoma(rajada)) return true;
  const linhas = rajada.split('\n').map((l) => l.trim()).filter(Boolean);
  return linhas.some((l) => temQueixaClinica(l) || SO_O_TEMPO_DA_DOR.test(l)) && !linhas.some((l) => l.endsWith('?'));
}

/**
 * A resposta pronta deveria ter trazido o valor da consulta e não trouxe? Pura.
 * Dispara quando: (a) ele pediu o valor da CONSULTA nesta rajada, (b) já contou a dor, OU é o 2º pedido, OU recusou contar, e (c) a resposta não tem «R$».
 */
export function avaliarValorDaConsulta(e: EntradaDoValor): VereditoDoValor {
  if (!e.resposta || !e.resposta.trim()) return { dispara: false, semTrava: 'sem-resposta' };
  const lim = limitesDaRajada(e.falas);
  if (!lim) return { dispara: false, semTrava: 'sem-pedido' };
  // A pergunta de valor das SESSÕES/do tratamento em aberto é do bloco das sessões («é definido na consulta»): fora daqui.
  if (precoDasSessoesEmAberto([...e.falas])) return { dispara: false, semTrava: 'tratamento' };

  const rajada = e.falas.slice(lim.ini, lim.fim + 1).map((f) => f.texto.replace(SEM_MARCAS, ' ')).join('\n');
  const pediuAgora = perguntaPrecoDaConsulta(rajada);
  let insistiu = insistenciaNoPreco([...e.falas]);
  // «perguntou de novo» pede UMA pergunta anterior DA CONSULTA (ou duas na rajada): quem perguntou antes o valor do tratamento/da cirurgia e agora pergunta «e a consulta?» está na 1ª vez
  if (insistiu === 'perguntou_de_novo' && pediuAgora) {
    const antes = e.falas.slice(0, lim.ini).some((f) => f.papel === 'paciente' && perguntaPrecoDaConsulta(f.texto.replace(SEM_MARCAS, ' ')));
    if (!antes && contarPerguntasDePrecoDaConsulta(rajada) < 2) insistiu = null;
  }
  // Sem pedido do valor da consulta NESTA rajada, só vale o «eu já perguntei o valor» (cobra a resposta): «e a cirurgia, quanto custa?» ou «e o sinal?» não são insistência no valor da consulta.
  // Exceto nas unidades de regra própria (`valorAoContarADor`): pedido do valor da consulta em aberto + a rajada conta a dor (e não é despedida) = o valor sai nesta resposta.
  let viaPedidoEmAberto = false;
  if (!pediuAgora && !(insistiu && cobraRespostaDoValor(rajada))) {
    viaPedidoEmAberto =
      !!e.valorAoContarADor &&
      !pacienteEncerrou([...e.falas]) &&
      !(e.segurarFalaVagaDeSinal && falaVagaDeSinal(rajada)) &&
      rajadaContaADor(e.falas, lim.ini, rajada) &&
      pedidoDoValorEmAberto(e.falas, lim.ini, e.valores);
    if (!viaPedidoEmAberto) return { dispara: false, semTrava: 'sem-pedido' };
  }
  // A Sofia JÁ disse o valor da consulta antes: a pergunta de agora é outra («e no Pix?», «e o sinal?») e a resposta é do modelo; a trava só cobra o valor de quem ainda não o recebeu.
  if (e.falas.slice(0, lim.ini).some((f) => f.papel === 'ia' && respostaTemOValor(f.texto, e.valores))) return { dispara: false, semTrava: 'ja-tem-valor' };

  // Quem insistiu (2ª vez, «só quero o valor», «não quero contar») tem o valor agora, com ou sem dor. Quem pediu pela 1ª vez só depois de contar a dor.
  let motivo: MotivoDoValor | null = viaPedidoEmAberto ? 'contou-a-dor' : insistiu;
  let dorVia: DorVia | null = null;
  if (viaPedidoEmAberto) dorVia = 'conversa';
  else if (dorNoCartao(e.fatos)) dorVia = 'cartao';
  else if (dorNaConversa(e.falas, lim.ini)) dorVia = 'conversa';
  if (!motivo && dorVia) motivo = 'contou-a-dor';
  if (!motivo) return { dispara: false, semTrava: 'de-cara' };
  if (respostaTemOValor(e.resposta, e.valores)) return { dispara: false, semTrava: 'ja-tem-valor' };
  return { dispara: true, motivo, dorVia };
}

/**
 * Em que termos o motivo vai para a INSTRUÇÃO ao modelo. Neutro de propósito (Recife, 22/12): quem lê isto repete ao paciente o que lê, então nenhum motivo diz «2ª vez»
 * nem «ele já perguntou». O rastro (que só a equipe lê) tem o seu texto em `PORQUE_NO_RASTRO`.
 */
export const PORQUE_DO_VALOR: Record<MotivoDoValor, string> = {
  'contou-a-dor': 'ele já contou o que sente',
  perguntou_de_novo: 'ele quer saber o valor agora',
  pediu_so_o_valor: 'ele disse que só quer o valor ou que não quer contar',
};

/** Os mesmos motivos para o TÍTULO do passo no rastro (lido só pela equipe, nunca pelo modelo): aqui pode dizer que ele perguntou de novo. */
export const PORQUE_NO_RASTRO: Record<MotivoDoValor, string> = {
  ...PORQUE_DO_VALOR,
  perguntou_de_novo: 'ele perguntou o valor de novo',
};

/** O texto do valor para a instrução: a frase das fontes da unidade, ou a ordem de usar o que está nas fontes (sem número escrito aqui). */
function comoDizerOValor(frase: string | null): string {
  return frase ? `«A consulta com o nosso especialista é ${frase}.»` : 'o valor da consulta com o nosso especialista que está nas suas fontes, inteiro (os dois valores, se houver)';
}

/**
 * Unidade com TAXA DE RESERVA OBRIGATÓRIA (`spineBookingRequiresPayment`, Boa Vista): o horário só é garantido com o antecipado por Pix, que abate do total. O pedido do antecipado vai
 * junto dos horários, no passo 4 da instrução (sem número aqui: o valor é o da frase das fontes) e a conversa não oferece pagar tudo na clínica nem escolher entre Pix e no dia.
 */
export const AVISO_DA_TAXA_DOS_HORARIOS =
  '4. logo depois dos horários, em UMA frase, diga que para garantir o horário é preciso o valor antecipado no Pix (a «taxa de agendamento»), que já faz parte do total (não é um acréscimo). ' +
  'Aqui a vaga só existe depois desse pagamento: NÃO ofereça pagar a consulta inteira na clínica ou no dia, NÃO pergunte «Pix ou na clínica», NÃO diga que dá para marcar e pagar depois. Sem a chave Pix agora: ela vai na mensagem seguinte, depois que ele escolher o horário;';

/**
 * O pedido ao modelo para refazer. `resposta` (opcional) vai DENTRO do texto quando o modelo não vê a anterior (o CRM tira a resposta reprovada do histórico);
 * no Kommo a resposta reprovada continua no histórico e fica de fora.
 */
export function instrucaoRefazerComOValor(a: { motivo: MotivoDoValor; frase: string | null; resposta?: string; taxaObrigatoria?: boolean }): string {
  const cabeca = a.resposta
    ? `O sistema leu a resposta abaixo, que AINDA NÃO foi enviada:\n\nSUA RESPOSTA:\n«${a.resposta.trim().slice(0, 1500)}»\n\n`
    : '';
  return (
    '[instrução interna, não é fala do paciente] ' +
    cabeca +
    `O paciente pediu o valor da consulta e a regra da casa manda responder AGORA (${PORQUE_DO_VALOR[a.motivo] ?? PORQUE_DO_VALOR['contou-a-dor']}), mas a resposta não trouxe o valor. ` +
    'Escreva a mensagem de novo, para ser enviada ao paciente:\n' +
    '1. uma frase curta de acolhimento (se ele contou a dor, com as palavras dele), SEM perguntar da dor de novo;\n' +
    `2. o valor da consulta, na mesma mensagem: ${comoDizerOValor(a.frase)}. Só o valor da CONSULTA — nunca o do tratamento ou das sessões;\n` +
    '3. dois horários REAIS: se você ainda não consultou a agenda neste turno, chame consultar_horarios antes de escrever; nunca invente horário nem escreva «manhã ou tarde?»;\n' +
    (a.taxaObrigatoria
      ? // Boa Vista: a vaga só existe depois da taxa. O pedido do antecipado vai NESTA mensagem, junto dos horários, e nunca como escolha entre pagar antes ou no dia.
        `${AVISO_DA_TAXA_DOS_HORARIOS}\n` + '5. termine com UMA pergunta curta (qual dos horários fica melhor).\n'
      : '4. termine com UMA pergunta curta (qual dos horários fica melhor).\n') +
    'NÃO escreva «já te explico», «só me conta antes», «antes de te passar o valor» nem «mas antes me conta»: o adiamento acabou, o valor vai NESTA mensagem. ' +
    'NÃO comente que o paciente já perguntou, nem a repetição ou a insistência («como eu disse», «vou direto ao ponto», «é a segunda vez»): este aviso é só para você; responda com simpatia, como se fosse a 1ª vez. ' +
    'Responda só com a mensagem final ao paciente.'
  );
}

/**
 * O CAMINHO SEGURO quando a refeita também não traz o valor (medido na bateria de 18/12: Balsas e Marabá, com o texto novo e a instrução, ainda seguraram): o CÓDIGO põe a frase do
 * valor da unidade (a mesma das fontes, de `fraseDoValorDaConsulta`) ANTES da resposta que já ia sair. O valor é o das fontes (nunca inventado), a regra da Suzanne se cumpre e o
 * paciente não fica sem resposta. Sem a frase (fontes sem os dois valores claros) não há o que pôr: sai a resposta como veio. Um único lugar para trocar essa escolha.
 */
export function anteporOValor(texto: string, frase: string | null): string {
  const t = (texto ?? '').trim();
  if (!frase || !t) return texto;
  return `A consulta com o nosso especialista é ${frase}.\n\n${t}`;
}

/** A frase (sem texto de paciente) que vai ao rastro quando a trava age. */
export function tituloDoPasso(a: { motivo: MotivoDoValor; resultado: 'refeita' | 'seco' | 'refeita-sem-valor' | 'refeita-com-ferramenta' | 'falhou' | 'sem-voltas' | 'plano-b' | 'mudou-o-turno' | 'valor-pelo-codigo' }): string {
  const base = `💲 Valor da consulta depois da dor (${PORQUE_NO_RASTRO[a.motivo] ?? PORQUE_NO_RASTRO['contou-a-dor']})`;
  switch (a.resultado) {
    case 'seco':
      return `${base} — SECO: a resposta saiu sem o valor e seria refeita`;
    case 'refeita':
      return `${base} — a resposta saiu sem o valor; refeita com o valor`;
    case 'refeita-com-ferramenta':
      return `${base} — a resposta saiu sem o valor; pedi uma nova versão (pode passar pela agenda antes de escrever)`;
    case 'refeita-sem-valor':
      return `${base} — a refeita também veio sem o valor e as fontes não dão os dois valores; saiu a original (nada mudou para o paciente)`;
    case 'valor-pelo-codigo':
      return `${base} — a refeita também veio sem o valor; o código pôs a frase do valor (das fontes) antes da resposta`;
    case 'falhou':
      return `${base} — a refeita falhou; saiu a original`;
    case 'sem-voltas':
      return `${base} — sem voltas sobrando para refazer; saiu a original`;
    case 'plano-b':
      return `${base} — o plano B respondeu; não refeito`;
    case 'mudou-o-turno':
      return `${base} — a refeita usou uma ferramenta que grava (marcou, passou à equipe…); ficou a resposta dela`;
  }
}
