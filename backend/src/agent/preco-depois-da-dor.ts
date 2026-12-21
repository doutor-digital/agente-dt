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
 *  3. a 1ª FALA e a PRÓPRIA rajada do pedido (João, 21/12/2026: «a pessoa respondeu, ou já contou a dor, inclusive na 1ª fala → passa o valor»): conta só o RELATO
 *     FORTE (`relatoForte`): sintoma explícito («dói», «dor», «formiga»…) ou a 1ª pessoa com o lugar do corpo («tenho hérnia na lombar»). «Boa tarde, tenho hérnia
 *     na lombar e dói muito pra andar. Quanto custa a consulta?» já contou a dor (a bateria de 21/12 reprovou 7/11 unidades por segurar o valor aqui). Seguem de
 *     cara: o texto pronto do anúncio («Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!»: sem sintoma nem lugar), «queria saber do tratamento de
 *     hérnia / quanto custa a consulta?» (pergunta, não relato) e qualquer fala sobre tratamento/informação.
 *
 * NUNCA mexe quando: o pedido é do tratamento/sessões (renderPrecoDasSessoes cuida), a conversa já foi passada à equipe/marcada neste turno, há sinal de alerta
 * (o passe troca a resposta), o paciente já faz tratamento ou o turno é de despedida.
 */
import { UNIDADES_DA_REGRA_DE_PRECO } from '../lib/automacoes.js';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { canonizarFatos } from '../services/fatos-canonicos.js';
import { horariosOferecidos, horariosQueJaPassaram, perguntaTurnoSemHorario } from './horario-oferecido.js';
import { falaDeConvenio } from './convenio-no-turno.js';
import { cobraRespostaDoValor, contarPerguntasDePrecoDaConsulta, insistenciaNoPreco, perguntaPrecoDaConsulta, precoDasSessoesEmAberto, type Insistencia } from './preco-insistido.js';
import { FALLBACK_PRECO } from './guardrail.js';
import { temQueixaClinica } from './rajada.js';
import type { Fala } from './repeticao.js';

export const ID_PRECO_DEPOIS_DA_DOR = 'preco-depois-da-dor';
export { UNIDADES_DA_REGRA_DE_PRECO };

/** O estado da chave numa unidade. Fora da lista é SEMPRE `desligado` (a tela mostra «fora», o código também recusa); sem linha gravada e sem `.env`, desligado. */
export function precoDepoisDaDorEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug || !UNIDADES_DA_REGRA_DE_PRECO.includes(slug)) return 'desligado';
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
 * confirmar direito o valor»: antepor o valor a ela se contradiria) e o texto que ficou não é a `FALLBACK_PRECO`. Um lugar só para o Kommo (graph.ts) e o CRM (chatwoot-sofia.ts).
 */
export function deveGarantirDepoisDoGuardrail(g: { rewritten: boolean; triggered: readonly string[]; text: string }): boolean {
  return g.rewritten && !guardrailVenceOValor(g.triggered) && g.text.trim() !== FALLBACK_PRECO.trim();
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
/** O lugar do corpo dito pelo paciente («na lombar», «no pescoço», «na perna»). Só serve junto da 1ª pessoa, em `relatoForte`. */
const LUGAR_DO_CORPO = /\b(?:lombar|cervical|tor[aá]cica|pesco[cç]o|nuca|coluna|costas|perna|pernas|bra[cç]o|bra[cç]os|ombro|ombros|joelho|quadril|bacia|gl[uú]teo|n[aá]dega|ci[aá]tico|virilha|m[aã]o|m[aã]os|p[eé]|p[eé]s)\b/i;
/** Fala que pergunta pelo tratamento ou pede informação («queria saber sobre o tratamento para dor na coluna»): é pergunta de quem pesquisa, não relato. */
const PEDE_INFORMACAO = /\b(?:tratamentos?|tratar|informa[cç](?:[aã]o|[oõ]es)|saber)\b/i;

/**
 * O RELATO FORTE da 1ª fala e da rajada do pedido (caminho 3 do topo do arquivo): a mesma cláusula de `clausulaDeSintoma` (não é pergunta nem menção a anúncio,
 * tem assunto clínico), sem pedido de informação, E com sintoma explícito ou com a 1ª pessoa mais o lugar do corpo. O texto pronto do anúncio não passa.
 */
export function relatoForte(texto: string): boolean {
  return texto
    .replace(SEM_MARCAS, ' ')
    .split(/[\n.!;]+|\s*,\s*/)
    .map((c) => c.trim())
    .filter(Boolean)
    .some((c) => {
      if (c.endsWith('?') || ABERTURA_DE_PERGUNTA.test(c) || MENCAO_A_ANUNCIO.test(c) || PEDE_INFORMACAO.test(c)) return false;
      if (!temQueixaClinica(c)) return false;
      return SINTOMA_EXPLICITO.test(c) || (PRIMEIRA_PESSOA.test(c) && LUGAR_DO_CORPO.test(c));
    });
}

function dorNaConversa(falas: readonly Fala[], ini: number, fim: number): boolean {
  const primeiraDaIa = falas.findIndex((f) => f.papel === 'ia');
  // 3. a 1ª fala (antes de qualquer resposta da Sofia) e a rajada do pedido: só o relato forte
  const antesDaIa = primeiraDaIa < 0 ? ini : Math.min(primeiraDaIa, ini);
  for (let i = 0; i < antesDaIa; i++) {
    if (falas[i].papel === 'paciente' && relatoForte(falas[i].texto)) return true;
  }
  for (let i = ini; i <= fim; i++) {
    if (falas[i].papel === 'paciente' && relatoForte(falas[i].texto)) return true;
  }
  // 2. depois da 1ª resposta da Sofia e antes da rajada: o relato de sintoma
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
  if (!pediuAgora && !(insistiu && cobraRespostaDoValor(rajada))) return { dispara: false, semTrava: 'sem-pedido' };
  // A Sofia JÁ disse o valor da consulta antes: a pergunta de agora é outra («e no Pix?», «e o sinal?») e a resposta é do modelo; a trava só cobra o valor de quem ainda não o recebeu.
  if (e.falas.slice(0, lim.ini).some((f) => f.papel === 'ia' && respostaTemOValor(f.texto, e.valores))) return { dispara: false, semTrava: 'ja-tem-valor' };

  // Quem insistiu (2ª vez, «só quero o valor», «não quero contar») tem o valor agora, com ou sem dor. Quem pediu pela 1ª vez só depois de contar a dor.
  let motivo: MotivoDoValor | null = insistiu;
  let dorVia: DorVia | null = null;
  if (dorNoCartao(e.fatos)) dorVia = 'cartao';
  else if (dorNaConversa(e.falas, lim.ini, lim.fim)) dorVia = 'conversa';
  if (!motivo && dorVia) motivo = 'contou-a-dor';
  if (!motivo) return { dispara: false, semTrava: 'de-cara' };
  if (respostaTemOValor(e.resposta, e.valores)) return { dispara: false, semTrava: 'ja-tem-valor' };
  return { dispara: true, motivo, dorVia };
}

/** Em que termos o motivo vai para a instrução e para o rastro. */
export const PORQUE_DO_VALOR: Record<MotivoDoValor, string> = {
  'contou-a-dor': 'ele já contou o que sente',
  perguntou_de_novo: 'é a 2ª vez que ele pergunta o valor',
  pediu_so_o_valor: 'ele disse que só quer o valor ou que não quer contar',
};

/** O texto do valor para a instrução: a frase das fontes da unidade, ou a ordem de usar o que está nas fontes (sem número escrito aqui). */
function comoDizerOValor(frase: string | null): string {
  return frase ? `«A consulta com o nosso especialista é ${frase}.»` : 'o valor da consulta com o nosso especialista que está nas suas fontes, inteiro (os dois valores, se houver)';
}

/**
 * O pedido ao modelo para refazer. `resposta` (opcional) vai DENTRO do texto quando o modelo não vê a anterior (o CRM tira a resposta reprovada do histórico);
 * no Kommo a resposta reprovada continua no histórico e fica de fora.
 */
export function instrucaoRefazerComOValor(a: { motivo: MotivoDoValor; frase: string | null; resposta?: string }): string {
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
    '4. termine com UMA pergunta curta (qual dos horários fica melhor).\n' +
    'NÃO escreva «já te explico», «só me conta antes», «antes de te passar o valor» nem «mas antes me conta»: o adiamento acabou, o valor vai NESTA mensagem. ' +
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
  const base = `💲 Valor da consulta depois da dor (${PORQUE_DO_VALOR[a.motivo] ?? PORQUE_DO_VALOR['contou-a-dor']})`;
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
