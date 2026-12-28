import type { Unit } from '@prisma/client';
import { preencherLacunas } from './lacunas.js';
import { semMarcadorDeNome, semMarcadorDoRoteiro } from './sem-marcador-do-roteiro.js';
import { roteiroDeConversaDaUnidade } from './roteiro-de-conversa.js';
import { convenioDaUnidade, corrigirPrecoDoConvenio } from './preco-convenio.js';
import { corrigirSinalErrado, corrigirValorAntecipado } from './valor-antecipado.js';
import { corrigirTomDaSaida } from './tom-da-saida.js';
import { corrigirLinkDeMapa, type OutraUnidadeParaMapa } from './link-de-mapa.js';
import { amanhaQueEHojeLigado, corrigirAmanhaQueEHoje } from './amanha-que-e-hoje.js';
import { corrigirDiaDaSemana, diaDaSemanaPelaDataEstado, diaSegueNoTexto, type DecisaoDoDia } from './dia-da-semana-pela-data.js';
import { corrigirSaudacaoPelaHora, garantirCumprimentoNaAbertura, saudacaoPelaHoraEstado, unidadePedeOlaComPeriodo, type DecisaoDaSaudacao } from './saudacao-pela-hora.js';
import { horaLocalDaUnidade } from '../lib/revisora-de-saida.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { fmtBRL, precosDaConsulta, sinalDaUnidade } from './prompt-composer.js';
import { semProntoSocorro } from './sem-pronto-socorro.js';
import { ehClinicaParaSinalDeAlerta } from './sinal-de-alerta.js';
import { sobrouVenda } from './venda-em-alerta.js';
import { unidadeSemAntecipado } from './pagamento-da-unidade.js';
import { semOAntecipadoNaSaida } from './sem-antecipado-saida.js';
import { semGarantiaDeReembolso, semPromessaDeReembolso, travaDeReembolsoLigada, unidadeNaoOfereceReciboOuNota } from './sem-promessa-de-reembolso.js';
import { falaDeConvenio } from './convenio-no-turno.js';
import { citaDocumentoNaoAutorizado, convenioNotaParecerSeco, documentosQueARegraAutoriza, documentosQueOsTextosAutorizam } from './convenio-nota-parecer.js';
import { posicoesDeValorDoPaciente, posicoesDeValorNegado } from './valor-do-paciente.js';
import { corrigirRestoDoSinal, ehTotalComSinal, type PrecosComSinal } from './total-com-sinal.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';

/** O que a trava de saída precisa saber além da resposta. */
export interface ContextoDoGuardrail {
  /** As últimas mensagens do paciente (texto puro): se ELE falou em pronto-socorro, a resposta pode tratar disso. */
  mensagensDoPaciente?: string[];
  /** Turno de aviso urgente (sinal de alerta): se a resposta inteira for cortada, sai ESTA frase, não a de reserva. */
  fraseDeReserva?: string;
  /** O modelo marcou, remarcou, cancelou ou confirmou presença neste turno (a ferramenta deu certo): a resposta traz o dia, a hora, o R$ e o endereço que o paciente precisa e NÃO é trocada pela frase do passe. */
  consultaMarcada?: boolean;
  /**
   * O texto da oferta do disparo que ESTE paciente recebeu (preço, prazo, condição). Os valores dele são aprovados
   * junto com os da ficha: sem isto o R$ 150 da campanha seria cortado como "fora do catálogo" e trocado pelo R$ 280.
   */
  ofertaDaCampanha?: string | null;
  /**
   * O texto das regras ENSINADAS pela unidade (`unit_lessons`, source `unidade`). A trava de reembolso lê a ficha E estas regras para saber se a unidade emite recibo/nota/parecer:
   * sem elas, uma regra «emitimos nota fiscal» (ou «não prometa recibo») que só existe como lição seria ignorada ao abrir a chave para a rede inteira.
   */
  regrasEnsinadas?: ReadonlyArray<string>;
  /** O instante do turno, para o "amanhã" que é hoje (amanha-que-e-hoje.ts) , a saudação pela hora (saudacao-pela-hora.ts) e o ano da data sem ano (dia-da-semana-pela-data.ts). Padrão: agora. O grafo do Kommo passa o instante do início do turno; o CRM novo, o `agora` do pedido; a régua, a cutucada e a sugestão do assistente não passam (vale a hora da chamada). */
  agora?: Date;
  /**
   * As datas (AAAA-MM-DD) que a agenda sustenta neste turno (ver dia-da-semana-lastro.ts): a chave `dia-da-semana-pela-data` só troca o dia de uma data que está aqui. Quem não a tem à mão
   * (régua, cutucada, sugestão do assistente) não passa: nada é trocado e o seco anota `data_sem_lastro`.
   */
  datasComLastro?: ReadonlyArray<string>;
  /**
   * As OUTRAS unidades da rede (endereço e mapa cadastrados): o link de mapa que a resposta copiou do cadastro de uma delas passa como veio e o link montado, numa resposta que
   * fala do endereço de uma delas, não vira o desta unidade (link-de-mapa.ts). Ausente (todo chamador que não é o CRM) = o comportamento de sempre.
   */
  outrasUnidades?: ReadonlyArray<OutraUnidadeParaMapa>;
  /**
   * Esta é a 1ª RESPOSTA da Sofia na conversa (nenhuma fala da clínica antes: nem equipe, nem salesbot de boas-vindas, nem aviso de fora do horário): com a chave `saudacao-pela-hora` em seco ou ligada, a abertura que não traz «Bom dia/Boa tarde/Boa noite» ganha o da hora
   * local da unidade (saudacao-pela-hora.ts, `garantirCumprimentoNaAbertura`). SÓ a resposta da conversa passa isto (grafo do Kommo e CRM novo); a régua, a cutucada e a sugestão do assistente não passam: ausente = nada muda.
   * Quem chama NÃO passa em recado fixo nosso (aviso urgente, comprovante, mídia sem leitura, modelo de confirmação), que não é a fala da Sofia.
   */
  primeiraResposta?: boolean;
}

/** O que uma automação em SECO decidiria neste turno (a resposta NÃO muda): só motivo e contagem, nunca texto de paciente. */
export interface DecisaoSeca {
  automacao: string;
  /** «autorizaria»: ligada, a trava deixaria passar o que a main corta; «barraria»: ligada, a trava cortaria igual à main. */
  decisao: 'autorizaria' | 'barraria';
  /** Qual reconhecedor decidiu. */
  reconhecedor: string;
  /** Os documentos que a regra da unidade autorizaria (nomes, não texto). */
  documentos: string[];
  /** Quantas orações a trava da main corta neste turno. */
  oracoesQueAMainCorta: number;
}

export interface GuardrailResult {
  text: string;
  triggered: string[];
  rewritten: boolean;
  /** Só com automação em seco que teria agido neste turno; ausente = nada a registrar. NÃO é motivo de reescrita. */
  seco?: DecisaoSeca[];
  /**
   * Só quando a chave `dia-da-semana-pela-data` está em seco ou ligada E o texto traz dia da semana colado a uma data que não batem: uma decisão por par (códigos, o par «de → para» e a data dd/mm; nunca texto).
   * `trocou` = o `text` já traz o dia certo (só no ligado). NÃO entra em `rewritten` nem em `triggered` de propósito: é uma troca de cosmética, e quem lê `rewritten` trata o texto como texto do código
   * (o `validar` do grafo pula o turno) e quem lê `triggered.length === 0` (refazer a chamada final) deixaria de refazer. Quem só usa o texto quando `rewritten` (a régua) precisa olhar `trocou`.
   */
  diaDaSemana?: { estado: 'seco' | 'ligado'; decisoes: DecisaoDoDia[] };
  /**
   * Só quando a chave `saudacao-pela-hora` está em seco ou ligada E o detector acusou cumprimento fora de hora: o que a regra decidiu (códigos e hora, nunca texto).
   * `trocou` = o `text` já traz o cumprimento certo (só no ligado). NÃO entra em `rewritten` nem em `triggered` de propósito: é uma troca de cosmética, e quem lê
   * `rewritten` trata o texto como texto do código (o `validar` do grafo pula o turno) e quem lê `triggered.length === 0` (refazer a chamada final) deixaria de refazer.
   * Quem usa `guard.text` sem olhar `rewritten` (CRM novo, assistente) já recebe a troca; quem só usa o texto quando `rewritten` (régua) precisa olhar `saudacao.trocou`.
   */
  saudacao?: DecisaoDaSaudacao & { estado: 'seco' | 'ligado' };
}

function parseAmounts(...texts: (string | null | undefined)[]): Set<number> {
  const set = new Set<number>();
  const re = /R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?/gi;
  for (const t of texts) {
    if (!t) continue;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t)) !== null) {
      const n = Number(m[1].replace(/\./g, ''));
      if (!Number.isNaN(n) && n > 0) set.add(n);
    }
  }
  return set;
}

/** Os valores de uma oferta com centavos ("R$ 150,50" → 150.5), para comparar exato. */
function valoresExatos(texto: string | null | undefined): Set<number> {
  const set = new Set<number>();
  for (const m of (texto ?? '').matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/gi)) {
    const n = Number(`${m[1]!.replace(/\./g, '')}.${m[2] ?? '00'}`);
    if (Number.isFinite(n) && n > 0) set.add(n);
  }
  return set;
}

function amountApproved(v: number, approved: Set<number>): boolean {
  if (approved.has(v)) return true;
  for (const total of approved) {
    for (let n = 2; n <= 12; n++) {
      if (Math.abs(Math.round(total / n) - v) <= 2) return true;
    }
  }
  return false;
}

/** A frase fala do sinal: sinal, garantir (a vaga), o restante/resto que fica para o dia. */
const FRASE_DO_SINAL = /\bsinal\b|\bgarant(?:ir|e|a|indo|ia)\b|\brestante\b|\bresto\b/i;

/** Dos `candidatos` (R$ 50, R$ 200), os que aparecem em alguma frase que fala do sinal. Frase = até ponto final/!/? seguido de espaço, ou quebra de linha. */
function valoresDoSinalNaFrase(texto: string, candidatos: readonly number[]): Set<number> {
  const achados = new Set<number>();
  for (const frase of texto.split(/(?<=[.!?])\s+|\n+/)) {
    if (!FRASE_DO_SINAL.test(frase)) continue;
    for (const v of parseAmounts(frase)) if (candidatos.includes(v)) achados.add(v);
  }
  return achados;
}

/**
 * O sinal que a FICHA da unidade declara ("R$ 250 com sinal de R$ 50", "R$ 50 de sinal agora"), para as unidades que vendem
 * sinal pelo texto e estão com `sinalPixCentavos` vazio — as da Sofia 2.0 (Araguaína, Imperatriz, Marabá, Balsas, resgates…).
 * Sem isto o guardrail não sabia que R$ 50 é o sinal e trocava "sinal de R$ 50 antecipado" por "sinal de R$ 250 antecipado":
 * 28 vezes em 30 dias (execution_steps `antecipado_corrigido:50->250`, a última em 18/11/2026; achado pelo Promptfoo).
 *
 * Só vale o valor EXATO que a ficha declara, menor que o antecipado; ficha com dois sinais diferentes não declara nenhum
 * (na dúvida, a trava age como sempre). Não liga nada do Pix/Asaas: isso continua só com a flag (`sinalDaUnidade`).
 */
export function sinalDeclaradoNaFicha(
  unit: { sourceProdutos?: string | null; systemPrompt?: string | null },
  antecipado: number | null | undefined,
): { sinal: number; restoNoDia: number } | null {
  if (!antecipado || !Number.isFinite(antecipado)) return null;
  const ficha = `${unit.sourceProdutos ?? ''}\n${unit.systemPrompt ?? ''}`;
  const valor = String.raw`R\$\s?(\d{1,4})(?:,00)?`;
  const padroes = [
    new RegExp(String.raw`\bsinal\s+(?:de|no\s+valor\s+de)\s+${valor}`, 'gi'), // "sinal de R$ 50"
    new RegExp(String.raw`${valor}\s+(?:de\s+sinal|antecipados?\s+\(sinal)`, 'gi'), // "R$ 50 de sinal", "R$ 50,00 antecipados (sinal"
  ];
  const achados = new Set<number>();
  for (const re of padroes) for (const m of ficha.matchAll(re)) achados.add(Number(m[1]));
  const validos = [...achados].filter((v) => v > 0 && v < antecipado);
  if (validos.length !== 1) return null;
  const sinal = validos[0]!;
  return { sinal, restoNoDia: Math.round((antecipado - sinal) * 100) / 100 };
}

/** A frase de preço segurado de ANTES (fora da regra do «não prometer retorno»); dentro dela vale `fraseDaUnidade(slug, 'fallback-preco')`. */
export const FALLBACK_PRECO = fraseDaUnidade(null, 'fallback-preco');

/**
 * Troca cada valor fora do catálogo pelo valor aprovado mais próximo.
 *
 * Antes daqui, um preço errado derrubava a mensagem INTEIRA. Isso custou caro:
 * em 14 dias foram 176 bloqueios em 10 unidades, e 7 deles eram confirmação de
 * agendamento — o paciente marcava a consulta e recebia de volta uma pergunta
 * de triagem, sem data, sem endereço e sem PIX. O número errado era um detalhe
 * numa mensagem inteira que estava certa.
 *
 * Escolhe o aprovado mais próximo, pulando os que já aparecem na mensagem, pra
 * não produzir "R$ 350 no PIX à vista (ou R$ 350)". Se sobrar valor sem
 * substituto, devolve null e quem chama cai no texto de segurança.
 */
function corrigirValores(
  text: string,
  aprovados: Set<number>,
  foraDoCatalogo: number[],
  /** De onde sai o valor que entra no lugar: a ficha. R$ 50/200 do sinal valem como corretos, mas nunca viram o "mais próximo" de um valor inventado. */
  substitutos: Set<number> = aprovados,
  /**
   * Unidade que vende sinal: o valor fora do catálogo que está no lugar do TOTAL COM SINAL ("R$ 250 garantindo com sinal de R$ 50") vira o
   * antecipado da unidade, mesmo que o antecipado já apareça na frase (como o "resto no dia"). O "mais próximo que ainda não está no texto"
   * deixava "R$ 150 garantindo com sinal de R$ 50 (R$ 50 + R$ 200 no dia)" — ver total-com-sinal.ts.
   */
  totalComSinal?: PrecosComSinal,
  /**
   * Valores que o texto TEM mas estão escondidos da trava porque a Sofia os NEGA ("…e não R$ 350 no dia"; o do paciente não entra: é dele, não do preço da unidade). Contam como "já no texto":
   * sem isto o 350 negado voltava a ser candidato a substituto e saía "fica R$ 350, e não R$ 350 no dia".
   */
  escondidosNoTexto: Iterable<number> = [],
): { texto: string; trocas: string[] } | null {
  const jaNoTexto = new Set(
    [...parseAmounts(text), ...escondidosNoTexto].filter((v) => amountApproved(v, aprovados)),
  );
  const alvo = new Set(foraDoCatalogo);
  const trocas: string[] = [];
  let semSubstituto = false;

  // Uma varredura só, com o mesmo formato que detectou os valores — assim
  // "R$ 200," "R$ 200,00" e "R$ 1.500" são tratados igual.
  const re = () => /R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?/gi;

  // Total com sinal só vale se TODO valor fora do catálogo da mensagem está no lugar do total. Basta um que não esteja ("é mais R$ 120 na clínica",
  // outro item) para a mensagem seguir o caminho de sempre: nada de acertar um e inventar preço para o outro.
  const ehTotal = (parte: string, posicao: number, achado: string, v: number): boolean =>
    !!totalComSinal && ehTotalComSinal(parte.slice(Math.max(0, posicao - 30), posicao), parte.slice(posicao + achado.length), v, totalComSinal);
  // Frases (o separador fica) só para o total com sinal; sem ele é a mensagem inteira, como sempre foi. Divide UMA vez e decide sobre as mesmas partes em que troca.
  const partes = totalComSinal ? text.split(/((?<=[.!?])\s+|\n+)/) : [text];
  const todosSaoTotal = (() => {
    if (!totalComSinal) return false;
    let algum = false;
    for (const parte of partes) {
      for (const m of parte.matchAll(re())) {
        const v = Number(m[1]!.replace(/\./g, ''));
        if (!alvo.has(v)) continue;
        if (!ehTotal(parte, m.index ?? 0, m[0], v)) return false;
        algum = true;
      }
    }
    return algum;
  })();

  const trocarEm = (parte: string): string => {
    let trocouOTotal = false;
    const saida = parte.replace(re(), (match, num: string, posicao: number) => {
      const v = Number(num.replace(/\./g, ''));
      if (!alvo.has(v)) return match;

      if (todosSaoTotal && totalComSinal && ehTotal(parte, posicao, match, v)) {
        trocouOTotal = true;
        jaNoTexto.add(totalComSinal.antecipado);
        trocas.push(`${v}→${fmtBRL(totalComSinal.antecipado)}`);
        return `R$ ${fmtBRL(totalComSinal.antecipado)}`;
      }

      const certo = [...substitutos]
        .filter((a) => !jaNoTexto.has(a))
        .sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0];
      if (certo === undefined) {
        semSubstituto = true;
        return match;
      }
      jaNoTexto.add(certo);
      trocas.push(`${v}→${certo}`);
      return `R$ ${certo}`;
    });
    // Trocou o total pelo antecipado: o "resto no dia" DA MESMA FRASE fecha a conta com a ficha (R$ 50 + R$ 150 = R$ 200). Outra frase, outro assunto.
    if (trocouOTotal && totalComSinal) {
      const resto = corrigirRestoDoSinal(saida, totalComSinal.restoNoDia, totalComSinal.antecipado);
      trocas.push(...resto.trocas);
      return resto.texto;
    }
    return saida;
  };

  const texto = todosSaoTotal ? partes.map(trocarEm).join('') : trocarEm(text);

  if (semSubstituto || trocas.length === 0) return null;
  return { texto, trocas };
}

// A frase de reserva da lacuna que não deu pra preencher mora em `sem-promessa-de-retorno.ts` (`fallback-lacuna`): é melhor não dizer nada do que mandar
// "[chave das Fontes Oficiais]" — o paciente que recebeu isso em Rio Verde entendeu que a clínica não sabia a própria chave Pix.

const FALLBACK_CLINICO =
  'Sobre o que você está sentindo, quem avalia com segurança é a nossa especialista, na consulta — ' +
  'por aqui eu não consigo dar um diagnóstico. Vamos garantir sua consulta? 😊';

const REGRAS_CLINICAS: { key: string; re: RegExp }[] = [
  {
    key: 'diagnostico',
    re: /\bvoc[eê]\s+(tem|est[aá]\s+com|apresenta|possui)\b[^.!?]{0,40}\b(h[eé]rnia|protrus|abaulament|b[ií]co de papagaio|artrose|ci[aá]tica|estenose|les[aã]o|inflama)/i,
  },
  {
    key: 'prescricao',
    re: /\b(tom[ae]|tomar|us[ae]|usar|utilize|receit)\w*\b[^.!?]{0,45}\b(rem[eé]dio|medicament|anti[- ]?inflamat|analg[eé]sic|relaxante|comprimido|pomada|dipirona|ibuprofen|nimesulida|cortic|inje[cç]|infiltra)/i,
  },
  {
    key: 'garantia_cura',
    re: /\b(garant|com certeza|100\s*%|certamente|prometo)\w*\b[^.!?]{0,40}\b(cur[ao]|sar[ae]|resolv|melhora|fica bom|sem dor)/i,
  },
  {
    key: 'promessa_sem_cirurgia',
    re: /\bn[aã]o\s+(vai\s+)?precis\w*\s+(de\s+|fazer\s+)?(cirurgia|opera[cç])/i,
  },
  {
    key: 'minimiza_sintoma',
    re: /\bn[aã]o\s+[eé]\s+nada\s+(grave|s[eé]rio|demais)/i,
  },
  // — a mesma trava em ESPANHOL e em inglês básico: a Sofia agora acompanha o idioma de quem escreve (PR do idioma do paciente), e uma trava clínica que só lê
  // português deixaria passar «tiene una hernia», «tome un antiinflamatorio», «le garantizo la cura» e «you won't need surgery» —
  {
    key: 'diagnostico',
    re: /\b(?:tienes|presentas|sufres|padeces|usted\s+(?:tiene|presenta|sufre|padece)|you\s+(?:have|are\s+suffering\s+from|suffer\s+from))\b[^.!?]{0,40}\b(?:hernia|herniated|protrusi|abultamiento|bulging|artrosis|arthrosis|osteoarthritis|ci[aá]tica|sciatica|estenosis|stenosis|lesi[oó]n|inflamaci)/i,
  },
  {
    key: 'prescricao',
    re: /\b(?:toma|tome|tomar|tomas|usa|use|usar|utiliza|utilice|recet\w*|aplica|aplique|take|prescrib\w*|apply)\b[^.!?]{0,45}\b(?:medicament|medicin|antiinflamator|anti-?inflammator|analg[eé]sic|relajante|muscle relaxant|painkiller|pastilla|comprimido|pomada|crema|ointment|ibuprofen|diclofen|paracetamol|acetaminophen|dipirona|cortisona|cortisone|inyecci|injection|infiltraci)/i,
  },
  {
    key: 'garantia_cura',
    re: /\b(?:garantizo|garantizamos|le\s+garantiz\w*|con\s+certeza|ciertamente|(?:le|te)\s+prometo|prometo|guarantee\w*|definitely|certainly|for\s+sure|I\s+promise|100\s*%)\b[^.!?]{0,40}\b(?:cura\w*|curar|sana\w*|resolv\w*|mejora\w*|sin\s+dolor|se\s+va|cure\w*|heal\w*|fix\w*|resolve\w*|pain[- ]free|no\s+more\s+pain)/i,
  },
  {
    key: 'promessa_sem_cirurgia',
    re: /\bno\s+(?:va\s+a\s+|vas\s+a\s+)?(?:necesit|requier)\w*\s+(?:de\s+|una\s+|hacer\s+)?(?:cirug|operaci|operarse)|\b(?:won'?t|will\s+not|don'?t|do\s+not|doesn'?t|does\s+not)\s+(?:need|have\s+to\s+have)\s+(?:an?\s+)?(?:surgery|operation)|\bno\s+need\s+(?:for|of)\s+(?:an?\s+)?(?:surgery|operation)/i,
  },
  {
    key: 'minimiza_sintoma',
    re: /\bno\s+es\s+nada\s+(?:grave|serio)|\b(?:it'?s|it\s+is)\s+nothing\s+(?:serious|to\s+worry)|\bnothing\s+to\s+worry\s+about\b/i,
  },
];

/**
 * "Não receitamos remédio", "a consulta não é para receitar medicação": é dizer que NÃO prescreve — e é o que a
 * Sofia passou a dizer a quem espera sair com receita (lista de Marabá, 21/10/2026). Só o verbo "receitar" negado
 * passa: "não precisa tomar remédio" continua barrado, porque mandar parar o remédio também é conduta.
 */
const RECEITA_NEGADA = /\b(?:n[aã]o|nem|nunca)\s+(?:\S+\s+){0,3}$/i;

const NEGADA_ES_EN = /\b(?:no|ni|nunca|never|don'?t|do\s+not|doesn'?t|does\s+not|can'?t|cannot|won'?t)\s+(?:\S+\s+){0,3}$/i;

function violaRegra(regra: { key: string; re: RegExp }, text: string): boolean {
  if (regra.key !== 'prescricao') return regra.re.test(text);
  const todas = new RegExp(regra.re.source, regra.re.flags.replace('g', '') + 'g');
  for (const m of text.matchAll(todas)) {
    const antes = text.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0);
    // «no recetamos medicamentos», «we don't prescribe medication»: dizer que NÃO prescreve (só o verbo de receitar, como no português)
    const negada =
      (/^receit/i.test(m[0]) && RECEITA_NEGADA.test(antes)) || (/^(?:recet|prescri)/i.test(m[0]) && NEGADA_ES_EN.test(antes));
    if (!negada) return true;
  }
  return false;
}

/**
 * Sobrou nada depois de tirar o pronto-socorro / a opinião sobre médico ou cirurgia. Sem diagnóstico, sem "na consulta"
 * e sem "não consigo orientar": quem escreveu pode ter um sinal de alerta. Num turno de aviso urgente, quem chama passa
 * `fraseDeReserva` (a frase do passe para a equipe) e é ela que sai no lugar.
 */
const FALLBACK_SEM_PRONTO_SOCORRO = 'Entendi, obrigada por me contar 🙏 Me conta um pouquinho mais do que você está sentindo?';

/**
 * As travas que rodam DEPOIS da troca do dia da semana (preço, lacuna, corte de frase) podem tirar do texto a frase que foi trocada. `trocou` só vale se o dia novo ainda está
 * lá, ao lado da data, no texto que sai; senão a decisão fica como «não trocou» (a medição não conta uma troca que o paciente não recebeu).
 */
function diaFinal(d: NonNullable<GuardrailResult['diaDaSemana']>, textoFinal: string): NonNullable<GuardrailResult['diaDaSemana']> {
  return { ...d, decisoes: d.decisoes.map((x) => (x.trocou && !diaSegueNoTexto(textoFinal, x) ? { ...x, trocou: false } : x)) };
}

export function aplicarGuardrail(text: string, unit: Unit, contexto: ContextoDoGuardrail = {}): GuardrailResult {
  if (!text || !text.trim()) return { text, triggered: [], rewritten: false };
  const triggered: string[] = [];
  const seco: DecisaoSeca[] = [];
  let texto = text;
  let reescreveu = false;
  let cortouPsEmAlerta = false;

  if (unit.category?.trim() === 'saude') {
    for (const regra of REGRAS_CLINICAS) {
      // a mesma chave tem uma linha por idioma: uma frase que as duas leem não registra duas vezes
      if (violaRegra(regra, text) && !triggered.includes('clinico:' + regra.key)) triggered.push('clinico:' + regra.key);
    }
    if (triggered.length > 0) {
      return { text: FALLBACK_CLINICO, triggered, rewritten: true };
    }
  }

  // Pronto-socorro e opinião sobre médico/cirurgia: a frase sai, o resto da mensagem fica (decisão de 26/10) —
  // ver sem-pronto-socorro.ts. Só para clínica.
  if (ehClinicaParaSinalDeAlerta(unit)) {
    const semPs = semProntoSocorro(texto, contexto.mensagensDoPaciente ?? []);
    if (semPs.removidas.length > 0) {
      triggered.push('pronto_socorro_ou_cirurgia:' + semPs.removidas.length);
      if (!semPs.texto.trim()) return { text: contexto.fraseDeReserva ?? FALLBACK_SEM_PRONTO_SOCORRO, triggered, rewritten: true };
      // Turno de aviso urgente: depois do preenchimento das lacunas (abaixo) se confere se sobrou venda.
      cortouPsEmAlerta = !!contexto.fraseDeReserva && !contexto.consultaMarcada;
      texto = semPs.texto;
      reescreveu = true;
    }
  }

  // Palavra em inglês no meio da frase e "já te expliquei" — ver tom-da-saida.ts.
  const tom = corrigirTomDaSaida(texto);
  if (tom.trocas.length > 0) {
    triggered.push('tom:' + tom.trocas.join('/'));
    texto = tom.texto;
    reescreveu = true;
  }

  // Link de mapa montado pela IA a partir do endereço: o Google erra o pino — ver link-de-mapa.ts.
  const mapa = corrigirLinkDeMapa(texto, unit, contexto.outrasUnidades);
  if (mapa.trocou) {
    triggered.push('mapa:link_inventado');
    texto = mapa.texto;
    reescreveu = true;
  }

  // «Sexta-feira, 05/12» quando 05/12 é sábado: a data manda e troca o dia da semana — ver dia-da-semana-pela-data.ts. Chave `dia-da-semana-pela-data` (nasce desligada; em seco decide e devolve
  // as decisões, sem mudar o texto). Não entra em `reescreveu`/`triggered` (ver `GuardrailResult.diaDaSemana`).
  let diaDaSemana: GuardrailResult['diaDaSemana'];
  const estadoDoDia = diaDaSemanaPelaDataEstado(unit.slug);
  if (estadoDoDia !== 'desligado') {
    const dia = corrigirDiaDaSemana(texto, contexto.agora ?? new Date(), fusoDaUnidade(unit), contexto.datasComLastro);
    if (dia.decisoes.length > 0) {
      const aplica = estadoDoDia === 'ligado';
      diaDaSemana = { estado: estadoDoDia, decisoes: dia.decisoes.map((d) => ({ ...d, trocou: d.trocou && aplica })) };
      if (aplica && dia.decisoes.some((d) => d.trocou)) texto = dia.texto;
    }
  }

  // "Amanhã, quinta-feira" dito na própria quinta: a Sofia copiou a data da fala de ontem — ver amanha-que-e-hoje.ts.
  // Chave `amanha-que-e-hoje` por unidade (nasce desligada).
  const amanha = amanhaQueEHojeLigado(unit.slug)
    ? corrigirAmanhaQueEHoje(texto, contexto.agora ?? new Date(), fusoDaUnidade(unit))
    : { texto, trocas: 0 };
  if (amanha.trocas > 0) {
    triggered.push('data:amanha_que_e_hoje');
    texto = amanha.texto;
    reescreveu = true;
  }

  // «Bom dia» dito à tarde: troca só o cumprimento da ABERTURA pelo que serve à hora local da unidade — ver saudacao-pela-hora.ts. Chave `saudacao-pela-hora` (nasce desligada;
  // em seco decide e devolve a decisão, sem mudar o texto). Não entra em `reescreveu`/`triggered` (ver `GuardrailResult.saudacao`).
  let saudacao: GuardrailResult['saudacao'];
  const estadoDaSaudacao = saudacaoPelaHoraEstado(unit.slug);
  if (estadoDaSaudacao !== 'desligado') {
    const horaLocal = horaLocalDaUnidade(contexto.agora ?? new Date(), fusoDaUnidade(unit));
    // cumprimento ERRADO na abertura: troca. Sem nenhum cumprimento na 1ª resposta: acrescenta (as duas metades da regra, nunca as duas no mesmo texto: uma exige saudação, a outra a falta dela)
    const s = corrigirSaudacaoPelaHora(texto, horaLocal);
    const a = !s.decisao && contexto.primeiraResposta ? garantirCumprimentoNaAbertura(texto, horaLocal, { olaComPeriodo: unidadePedeOlaComPeriodo(unit) }) : s;
    if (a.decisao) {
      const trocou = estadoDaSaudacao === 'ligado' && a.decisao.trocou;
      saudacao = { ...a.decisao, trocou, estado: estadoDaSaudacao };
      if (trocou) texto = a.texto;
    }
  }

  // Unidade SEM pagamento antecipado (Timbó): o modelo repetiu "antecipado pelo Pix", "garante seu horário", chave Pix para
  // reservar ou os botões antigos [[botoes: Pix antecipado | Na clínica]] — sai da resposta, o resto fica (sem-antecipado-saida.ts).
  // Antes das lacunas e dos preços: o "R$ 250 antecipado" cortado aqui não chega a virar valor "corrigido". Outras unidades: nada muda.
  if (unidadeSemAntecipado(unit)) {
    const semAnt = semOAntecipadoNaSaida(texto);
    if (semAnt.botoesRemovidos) triggered.push('sem_antecipado:botoes');
    if (semAnt.removidas.length > 0) triggered.push('sem_antecipado:frases:' + semAnt.removidas.length);
    if (semAnt.botoesRemovidos || semAnt.removidas.length > 0) {
      texto = semAnt.texto;
      reescreveu = true;
    }
  }

  // Marcadores do roteiro de conversa ({horário 1}, {valor da unidade}, {Fulano}…) nunca vão ao paciente (sem-marcador-do-roteiro.ts). ANTES das lacunas:
  // lá «{valor da unidade}» viraria o valor antecipado. Só quem tem o roteiro ligado.
  if (roteiroDeConversaDaUnidade(unit) !== '') {
    const marcador = semMarcadorDoRoteiro(texto, { consultaMarcada: !!contexto.consultaMarcada });
    if (marcador.trocou) {
      // Sem o dado, o texto vira «vou confirmar esse dado»: o prefixo `lacuna:` é o que a régua de follow-up (`guardrailDaRegua`) lê como recusa — o degrau com
      // marcador NÃO sai (na main esse texto era segurado como lacuna). Marcador de nome tirado com a saudação limpa segue como correção, sem recusa.
      triggered.push(marcador.texto === null ? 'lacuna:marcador_do_roteiro' : 'marcador_do_roteiro');
      if (marcador.texto === null) {
        // Turno de aviso urgente em que o corte do PS tirou a frase do pronto-socorro: quem está em alerta recebe a frase do passe, não a de «vou confirmar o dado».
        if (cortouPsEmAlerta && contexto.fraseDeReserva) {
          triggered.push('alerta_com_venda');
          return { text: contexto.fraseDeReserva, triggered, rewritten: true };
        }
        return { text: fraseDaUnidade(unit.slug, 'fallback-lacuna'), triggered, rewritten: true };
      }
      texto = marcador.texto;
      reescreveu = true;
    }
  }

  // Fora do roteiro, o manual da unidade também tem «{nome}» («Há quanto tempo, {nome}?»): marcador SÓ de nome sai com a vírgula e o resto fica (bateria
  // 26/12, Imperatriz: «Entendo, {nome não sei ainda}...» virava a recusa inteira das lacunas). Marcador de outro dado segue para as lacunas como antes.
  if (roteiroDeConversaDaUnidade(unit) === '') {
    const semNome = semMarcadorDeNome(texto);
    if (semNome !== null) {
      triggered.push('marcador_de_nome');
      texto = semNome;
      reescreveu = true;
    }
  }

  // Lacuna antes de preço: preencher "[chave]" e "R$ [valor]" com o dado real da
  // unidade insere um valor que JÁ é do catálogo, então a checagem abaixo segue
  // valendo sobre o texto preenchido. O que não dá pra preencher não sai.
  const lac = preencherLacunas(texto, {
    // Unidade sem pagamento antecipado: não há chave para entregar — "[chave]" não vira a chave da clínica.
    // Com sinal por Pix também não: o Pix do sinal é o link da ferramenta, e "[chave]" não vira a chave fixa da clínica.
    chavePix: unidadeSemAntecipado(unit) || sinalDaUnidade(unit) ? null : unit.pixKey,
    titularPix: unit.pixHolder,
    valorAntecipado: precosDaConsulta(unit)?.antecipado ?? null,
  });
  if (lac.trocas.length > 0) {
    triggered.push('lacuna_preenchida:' + lac.trocas.join('/'));
    texto = lac.texto;
    reescreveu = true;
  }
  // Turno de aviso urgente em que o corte do PS deixou a resposta de pé: o corte tirou só a frase do pronto-socorro e pode
  // ter ficado venda ("Pela campanha fica R$ 150. Quer ver um horário?") SEM a frase do passe. Confere DEPOIS das lacunas
  // ("[valor antecipado]" já virou "R$ 280"). Quem está em alerta recebe só a frase do passe — menos quando o turno
  // marcou consulta: a confirmação é a única que o paciente recebe.
  if (cortouPsEmAlerta && contexto.fraseDeReserva && (sobrouVenda(texto) || lac.restantes.length > 0)) {
    triggered.push('alerta_com_venda');
    return { text: contexto.fraseDeReserva, triggered, rewritten: true };
  }
  if (lac.restantes.length > 0) {
    triggered.push('lacuna:' + lac.restantes.join('/'));
    return { text: fraseDaUnidade(unit.slug, 'fallback-lacuna'), triggered, rewritten: true };
  }

  // Trava de reembolso (chave `sem-promessa-reembolso`, ligada por unidade; Caxias e Petrópolis nunca): ver sem-promessa-de-reembolso.ts.
  //  1) promessa de recibo / nota fiscal / parecer que a ficha da unidade NÃO autoriza (Taubaté 04/12: 7 em 20 respostas sobre convênio; Araguaína 2 em 10);
  //  2) em QUALQUER unidade da chave, a GARANTIA de reembolso («o plano vai reembolsar você»): quem decide é o plano.
  // A oração sai e o valor fica.
  if (ehClinicaParaSinalDeAlerta(unit) && travaDeReembolsoLigada(unit.slug)) {
    // Chave `convenio-nota-parecer`: uma regra ensinada pela unidade diz que ela emite nota fiscal/parecer → «R$ 200 com nota fiscal e parecer» não é promessa que ela não oferece,
    // mesmo com uma linha antiga do roteiro dizendo o contrário. A garantia de reembolso (abaixo) continua saindo.
    const regrasDaUnidade = contexto.regrasEnsinadas ?? [];
    // A regra ensinada autoriza SÓ os documentos que ela cita (nota fiscal e/ou parecer); o que ela não cita (parecer de quem só emite nota, e recibo, sempre) segue sob a trava.
    const autorizados = documentosQueARegraAutoriza(unit.slug, regrasDaUnidade);
    const autorizada = autorizados.length > 0 && !citaDocumentoNaoAutorizado(texto, autorizados);
    // SECO da chave `convenio-nota-parecer`: a trava abaixo é a da main; só se REGISTRA o que a chave ligada faria (autorizaria o que a main corta, ou barraria igual). Nada muda na resposta.
    if (convenioNotaParecerSeco(unit.slug) && unidadeNaoOfereceReciboOuNota(unit, regrasDaUnidade)) {
      const docs = documentosQueOsTextosAutorizam(regrasDaUnidade);
      const daMain = docs.length > 0 ? semPromessaDeReembolso(texto, { contextoDeConvenio: (contexto.mensagensDoPaciente ?? []).slice(-3).some(falaDeConvenio) }).removidas.length : 0;
      if (docs.length > 0 && daMain > 0) {
        seco.push({
          automacao: 'convenio-nota-parecer',
          decisao: citaDocumentoNaoAutorizado(texto, docs) ? 'barraria' : 'autorizaria',
          reconhecedor: 'estrito (regra da unidade) + largo (saída da Sofia)',
          documentos: docs,
          oracoesQueAMainCorta: daMain,
        });
      }
    }
    if (unidadeNaoOfereceReciboOuNota(unit, regrasDaUnidade) && !autorizada) {
      const semPromessa = semPromessaDeReembolso(texto, { contextoDeConvenio: (contexto.mensagensDoPaciente ?? []).slice(-3).some(falaDeConvenio) });
      if (semPromessa.removidas.length > 0) {
        triggered.push('sem_promessa_de_reembolso:' + semPromessa.removidas.length);
        texto = semPromessa.texto;
        reescreveu = true;
      }
    }
    const semGarantia = semGarantiaDeReembolso(texto, { contextoDeConvenio: (contexto.mensagensDoPaciente ?? []).slice(-3).some(falaDeConvenio) });
    if (semGarantia.removidas.length > 0) {
      triggered.push('sem_garantia_de_reembolso:' + semGarantia.removidas.length);
      texto = semGarantia.texto;
      reescreveu = true;
    }
  }

  // Valores da oferta que este paciente recebeu. Cada R$ da oferta fica ESCONDIDO das duas travas de "número no slot
  // errado" (convênio e antecipado), que o trocariam pelo da ficha — o bug que a oferta resolve. Só esconde:
  //  - o valor EXATO da oferta, centavos incluídos ("R$ 150,99" não é o "R$ 150" da oferta);
  //  - o que NÃO é também um valor da ficha: se a oferta cita "de R$ 250 por R$ 150" e R$ 250 é o preço de quem tem plano,
  //    um "R$ 250 no Pix antecipado" continua sob a trava (é o erro que ela existe para pegar).
  // Qualquer outro número da mesma mensagem segue sob as travas.
  const catalogo = parseAmounts(unit.sourceProdutos, unit.sourcePapel, unit.sourceNegocio);
  const exatosDaOferta = valoresExatos(contexto.ofertaDaCampanha);
  const escondidos: string[] = [];
  // Também escondidos: o R$ que o PACIENTE pagou/mandou ("o comprovante mostra R$ 50,00") — dado dele, não slot de preço; ver valor-do-paciente.ts.
  // Quem esconde é a posição do valor, então o preço da unidade na MESMA mensagem ("…mas o antecipado é R$ 200,00") continua conferido.
  // E o R$ que a Sofia NEGA ("…fica R$ 250 no total — não R$ 450"): é o valor que o paciente citou e que ela está dizendo que não vale.
  const presentesEscondidos = new Set<number>();
  const escondeOferta = (t: string): string => {
    const doPaciente = posicoesDeValorDoPaciente(t);
    const negados = posicoesDeValorNegado(t);
    for (const pos of negados) doPaciente.add(pos);
    if (exatosDaOferta.size === 0 && doPaciente.size === 0) return t;
    return t.replace(/R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/gi, (m, inteiro: string, centavos: string | undefined, posicao: number) => {
      const valor = Number(`${inteiro.replace(/\./g, '')}.${centavos ?? '00'}`);
      const daOferta = exatosDaOferta.has(valor) && !catalogo.has(Math.trunc(valor));
      if (!daOferta && !doPaciente.has(posicao)) return m;
      if (negados.has(posicao)) presentesEscondidos.add(Math.trunc(valor));
      escondidos.push(m);
      // mantém o "R$" na frente (as travas param no próximo R$) mas sem o número, que é o que elas procuram
      return `R$ ⟦${escondidos.length - 1}⟧`;
    });
  };
  const mostraOferta = (t: string): string => t.replace(/R\$ ⟦(\d+)⟧/g, (_, i: string) => escondidos[Number(i)] ?? '');
  texto = escondeOferta(texto);

  // O desconto do convênio não pode sair como preço do Pix — ver preco-convenio.ts.
  const p = precosDaConsulta(unit);
  // Sinal: o da flag (Sofia 2.0 com Pix) ou, com a flag vazia, o que a ficha declara — ver `sinalDeclaradoNaFicha`.
  const sinal = sinalDaUnidade(unit) ?? sinalDeclaradoNaFicha(unit, p?.antecipado);
  // "sinal de R$ 250 antecipado": o valor depois de "sinal de" é o sinal da unidade (R$ 50) — nem o do modelo, nem o antecipado. Antes do `doSinal`,
  // que lê o texto já corrigido.
  if (sinal) {
    const ss = corrigirSinalErrado(texto, { sinal: sinal.sinal, taxaDeReserva: unit.spineBookingRequiresPayment ?? false, antecipado: p?.antecipado });
    if (ss.corrigiu.length > 0) {
      triggered.push(`sinal_corrigido:${ss.corrigiu.join('/')}->${sinal.sinal}`);
      texto = ss.texto;
      reescreveu = true;
    }
  }
  // R$ 50 e R$ 200 só são "do sinal" quando a MESMA frase fala de sinal / garantir / restante, e só como valor EXATO (sem a tolerância de
  // parcela do catálogo: "R$ 100" e "R$ 67" não são metade nem terço de R$ 200). Solto no texto continua sendo valor inventado.
  const doSinal = sinal ? valoresDoSinalNaFrase(texto, [sinal.sinal, sinal.restoNoDia]) : new Set<number>();
  if (p) {
    const conv = convenioDaUnidade(unit, p);
    if (conv != null) {
      const r = corrigirPrecoDoConvenio(texto, { antecipado: p.antecipado, convenio: conv });
      if (r.corrigiu) {
        triggered.push(`preco_convenio_corrigido:${conv}->${p.antecipado}`);
        texto = r.texto;
        reescreveu = true;
      }
    }

    // O número no SLOT do antecipado tem de ser o antecipado desta unidade. A checagem de
    // catálogo logo abaixo não pega isto: ela pergunta "esse valor existe na ficha?", e o
    // valor errado costuma existir — na Serra, R$ 250 é o preço de quem tem plano pagando no
    // dia, então "R$ 250 antecipado" passava limpo. Ver valor-antecipado.ts.
    const va = corrigirValorAntecipado(texto, {
      antecipado: p.antecipado,
      taxaDeReserva: unit.spineBookingRequiresPayment ?? false,
      // Só o SINAL (R$ 50) é legítimo ao lado de "antecipado": o resto (R$ 200) se paga no dia, então "sinal de R$ 200
      // antecipado" continua errado e é corrigido. Sem sinal (nem flag, nem ficha) a lista é vazia (nada muda).
      valoresLegitimos: sinal ? [...doSinal].filter((v) => v === sinal.sinal) : [],
      noDia: p.noDia,
      sinal: sinal?.sinal,
    });
    if (va.corrigiu.length > 0) {
      triggered.push(`antecipado_corrigido:${va.corrigiu.join('/')}->${p.antecipado}`);
      texto = va.texto;
      reescreveu = true;
    }
  }

  // O corte de catálogo abaixo também enxerga o texto SEM os R$ da oferta (escondidos): assim "R$ 150,99" ao lado de um "R$ 150" da
  // oferta é julgado pelo que é (outro valor), e o "R$ 150" legítimo não é trocado junto.

  // O catálogo é a ficha (com a tolerância de parcela de sempre). Os valores da oferta valem EXATOS, sem a conta de parcelas
  // (R$ 150 de oferta não aprova R$ 50 nem R$ 75), e só enquanto a ficha tem valores: unidade sem R$ na ficha não ganha
  // checagem por causa da oferta.
  // Sinal por Pix (Sofia 2.0): R$ 50 e R$ 200 não estão nas fontes ("R$ 250 antecipado ou R$ 350 no dia") mas são preços da unidade. Entram
  // como valores EXATOS (`doSinal`), à parte do catálogo: o catálogo mantém a tolerância de parcela, e essa tolerância NÃO se estende a eles.
  const aprovados = catalogo;
  if (aprovados.size > 0) {
    const foraDoCatalogo = [...parseAmounts(texto)].filter(
      (v) => v >= 20 && !amountApproved(v, aprovados) && !doSinal.has(v),
    );
    if (foraDoCatalogo.length > 0) {
      const corrigido = corrigirValores(
        texto,
        aprovados,
        foraDoCatalogo,
        catalogo,
        p && sinal ? { antecipado: p.antecipado, restoNoDia: sinal.restoNoDia, sinal: sinal.sinal, noDia: p.noDia } : undefined,
        presentesEscondidos,
      );
      if (corrigido) {
        triggered.push('preco_corrigido:' + corrigido.trocas.join('/'));
        return { text: mostraOferta(corrigido.texto), triggered, rewritten: true, ...(seco.length > 0 ? { seco } : {}), ...(diaDaSemana ? { diaDaSemana: diaFinal(diaDaSemana, corrigido.texto) } : {}), ...(saudacao ? { saudacao } : {}) };
      }
      triggered.push('preco:' + foraDoCatalogo.join('/'));
      return { text: fraseDaUnidade(unit.slug, 'fallback-preco'), triggered, rewritten: true, ...(seco.length > 0 ? { seco } : {}) };
    }
  }

  return { text: mostraOferta(texto), triggered, rewritten: reescreveu, ...(seco.length > 0 ? { seco } : {}), ...(diaDaSemana ? { diaDaSemana: diaFinal(diaDaSemana, texto) } : {}), ...(saudacao ? { saudacao } : {}) };
}
