/**
 * O nó `validar` (PR 2 do arq-langgraph): confere a resposta que VAI ao paciente contra o ESTADO do turno e a configuração da unidade,
 * antes do envio. Puro: o teste confere cada regra; o nó em `graph.ts` só liga as pontas (chave `validar-antes-de-enviar`).
 *
 * Regra de ouro: tudo o que a resposta CITA (consulta marcada, horário, valor em R$, endereço, link de mapa) tem de ter ORIGEM — o
 * que a ferramenta devolveu neste turno ou antes, o que o paciente/equipe disse, ou a configuração da unidade que o modelo leu no prompt.
 * Citação sem origem é invenção. Convênio é diferente: a unidade não tem lista estruturada, então só se REGISTRA (nunca barra).
 *
 * Motivos que BARRAM (volta ao agente, no máximo uma vez): marcacao-sem-crm, horario-fora-da-consulta, preco-divergente, endereco-divergente.
 * Só REGISTRAM: convenio-sem-lista (a unidade não tem lista) e sem-proximo-passo (passa a barrar com a etapa da conversa, PR 4).
 */
import { reservaSemMarcar, blocoDaConsulta, marcasDoQuando } from './reserva-sem-marcar.js';
import { avaliarChamadaFinal } from './cta-final.js';
import { afirmaConfirmacao } from './confirmacao-so-com-crm.js';
import { normalizar } from '../lib/prometeu-sem-marcar.js';
import { horariosDoResultado, type FatosDoTurno } from './fatos-do-turno.js';

export type MotivoDaValidacao =
  | 'marcacao-sem-crm'
  | 'horario-fora-da-consulta'
  | 'sem-proximo-passo'
  | 'preco-divergente'
  | 'endereco-divergente'
  | 'convenio-sem-lista';

export interface Achado {
  motivo: MotivoDaValidacao;
  /** Frase curta para o rastro («🧪 validar teria barrado: …»), sem dado de paciente além do que a própria resposta disse. */
  detalhe: string;
  barra: boolean;
  /** O que o agente lê na volta (só o FIM do prompt muda). */
  instrucao: string;
}

export interface EntradaDaValidacao {
  /** A resposta que iria ao paciente (já depois das travas por regex). */
  texto: string;
  /** Os fatos DESTE turno (já filtrados por traceId); null = nenhuma ferramenta gravou fato. */
  fatos: FatosDoTurno | null;
  /** Resultados de ferramentas do thread inteiro (para horários oferecidos em turnos anteriores que o paciente escolheu agora). */
  resultadosDeFerramentas: readonly string[];
  /** Fala do paciente/equipe de todo o thread (o que ELES disseram é origem válida). */
  falasDeFora: readonly string[];
  /** O prompt completo deste turno (a configuração da unidade que o modelo leu). */
  prompt: string;
  unidade: {
    clinicAddress?: string | null;
    clinicMapUrl?: string | null;
    /** Do `sinalDaUnidade(unit)`; null = a unidade não usa sinal. */
    sinal?: { sinal: number; comSinal: number; noDia: number; restoNoDia: number } | null;
    /** Lista estruturada de convênios aceitos; hoje NENHUMA unidade tem (só texto livre). null = sem lista. */
    conveniosAceitos?: readonly string[] | null;
  };
  pacienteEncerrou?: boolean;
  /** O modelo pausou a IA neste turno (passou à equipe): a resposta é aviso de passagem, sem pergunta de venda nem horário de consulta. */
  pausouNoTurno?: boolean;
}

// ── marcação sem consulta no CRM ────────────────────────────────────────────────────────────────────────────────────────
function checarMarcacao(e: EntradaDaValidacao): Achado | null {
  const marcouAgora = !!e.fatos?.marcouNoCrm;
  const consultasValidas: string[] = [];
  const bloco = blocoDaConsulta(e.prompt);
  if (bloco) consultasValidas.push(bloco);
  const p = reservaSemMarcar(e.texto, { marcouAgora, consultasValidas }) ?? (!marcouAgora && consultasValidas.length === 0 ? afirmaConfirmacaoComHorario(e.texto) : null);
  if (!p) return null;
  return {
    motivo: 'marcacao-sem-crm',
    detalhe: `afirma consulta marcada/reservada («${p.trecho.slice(0, 70)}») e nenhuma ferramenta marcou neste turno nem há consulta no cartão`,
    barra: true,
    instrucao:
      'A resposta anterior dizia que a consulta estava marcada/reservada, mas NENHUMA consulta foi marcada. Não afirme marcação, reserva nem ' +
      'confirmação. Se o paciente já escolheu dia e horário e confirmou, chame agendar_consulta e só então confirme; senão, pergunte o que falta (dia/horário).',
  };
}

/** Confirmação com dia/hora ("Tudo certo pra terça às 10h!") sem consulta nenhuma: o detector largo, só com horário citado. */
function afirmaConfirmacaoComHorario(texto: string) {
  const p = afirmaConfirmacao(texto, { estrito: true });
  return p && /\d{1,2}(?::\d{2}|h)/.test(texto) ? p : null;
}

// ── horário citado ──────────────────────────────────────────────────────────────────────────────────────────────────────
const HORA = /(?<![\d:/.,])(?:[01]?\d|2[0-3])(?:h(?:[0-5]\d)?|:[0-5]\d)(?![\d])/g;
/** Horário de FUNCIONAMENTO da clínica ("das 8h às 18h", "a partir das 8h", "até as 17h"), não horário de consulta. */
const FUNCIONAMENTO = /\b(?:das?\s+\d{1,2}(?:h|:)\S*\s+(?:as|a|ate)\s+\d|a partir d[ae]s?\s+\d|ate\s+(?:as\s+)?\d{1,2}\s*h|funcionamos|funcionamento|segunda a (?:sexta|sabado)|de segunda|\d{1,2}(?:h|:\d\d)?\s*(?:as|a|-|ate)\s*\d{1,2}\s*h|expediente|abrimos|fechamos|aberto|atendemos de)/;
/** Horário de RETORNO DA EQUIPE («a equipe volta a falar amanhã às 8h»): não é vaga de consulta. */
/** Negação do horário («não temos às 18h», «não há vaga às 8h»): citar o horário para dizer que NÃO existe não é oferecê-lo. */
const NEGA_HORARIO = /\b(?:nao (?:temos|tenho|ha|tem|atendemos|consigo|existe|abrimos|funcionamos)|sem horario|nenhum horario|nao ha)\b/;
const RETORNO_DA_EQUIPE = /\b(?:equipe|atendente|recepcao|retomam|retoma|volta a falar|voltam a falar|clinica abre|abrimos)\b/;
const CONTEXTO_DE_VAGA = /\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo|amanha|hoje)\b|\b\d{1,2}\/\d{1,2}\b|\b(?:horario|horarios|vaga|vagas|disponivel|disponiveis|marcar|marquei|confirm\w*|agend\w*|consulta|te espero)\b/;

function normHora(h: string): string {
  const m = /^(\d{1,2})(?:h([0-5]\d)?|:([0-5]\d))$/.exec(h);
  if (!m) return h;
  return `${Number(m[1])}:${m[2] ?? m[3] ?? '00'}`;
}

function horasEm(texto: string): Set<string> {
  const out = new Set<string>();
  for (const m of normalizar(texto).matchAll(HORA)) out.add(normHora(m[0]));
  return out;
}

function checarHorarios(e: EntradaDaValidacao): Achado | null {
  // Só as orações que falam de vaga/dia/consulta e NÃO são horário de funcionamento.
  const citadas = new Set<string>();
  for (const oracao of e.texto.split(/(?<=[.!?\n])\s+|\n+/)) {
    const n = normalizar(oracao);
    if (FUNCIONAMENTO.test(n) || RETORNO_DA_EQUIPE.test(n) || NEGA_HORARIO.test(n) || !CONTEXTO_DE_VAGA.test(n)) continue;
    for (const h of horasEm(oracao)) citadas.add(h);
  }
  if (citadas.size === 0) return null;
  const origem = new Set<string>();
  const somar = (t: string) => horasEm(t).forEach((h) => origem.add(h));
  for (const h of e.fatos?.horariosOferecidos ?? []) somar(h.slice(11));
  for (const r of e.resultadosDeFerramentas) {
    for (const h of horariosDoResultado(r)) somar(h.slice(11));
    // a consulta marcada/remarcada também diz o horário ("Consulta marcada para quinta às 15:00")
    somar(r);
  }
  for (const f of e.falasDeFora) somar(f);
  const bloco = blocoDaConsulta(e.prompt);
  if (bloco) marcasDoQuando(bloco).horas.forEach((h) => origem.add(h));
  if (e.fatos?.marcouNoCrm?.hora) somar(e.fatos.marcouNoCrm.hora);
  const orfas = [...citadas].filter((h) => !origem.has(h));
  if (orfas.length === 0) return null;
  return {
    motivo: 'horario-fora-da-consulta',
    detalhe: `cita horário que nenhuma consulta de agenda devolveu nem o paciente disse: ${orfas.slice(0, 3).join(', ')}`,
    barra: true,
    instrucao:
      `A resposta anterior citou o(s) horário(s) ${orfas.slice(0, 3).join(', ')}, que NÃO vieram da consulta à agenda. Ofereça SÓ horários devolvidos por ` +
      'consultar_horarios; se ainda não consultou para essa data, consulte agora e use a lista real.',
  };
}

// ── pergunta/próximo passo ──────────────────────────────────────────────────────────────────────────────────────────────
function checarProximoPasso(e: EntradaDaValidacao): Achado | null {
  if (e.pausouNoTurno) return null;
  const v = avaliarChamadaFinal(e.texto, { pacienteEncerrou: !!e.pacienteEncerrou });
  if (!v.precisaRefazer) return null;
  return {
    motivo: 'sem-proximo-passo',
    detalhe: v.motivo ?? 'sem pergunta, sem botões e sem pedido ao paciente',
    // SÓ REGISTRA neste PR: sem a etapa da conversa (PR 4) o juiz é o mesmo da trava «sem pergunta final», que já refaz a resposta; barrar aqui só
    // custaria uma 2ª chamada ao modelo (no backtest de 14 dias: 1,7 % das respostas, a maioria despedida/encaminhamento à equipe).
    barra: false,
    instrucao:
      'A resposta anterior terminou sem pergunta de continuidade nem próximo passo. Mantenha o conteúdo e o tom e termine com UMA pergunta curta e ' +
      'relevante (ou a linha [[botoes: …]] quando a pergunta for fechada).',
  };
}

// ── preço ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const VALOR = /R\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g;

export function valoresEm(texto: string): number[] {
  const out: number[] = [];
  for (const m of texto.matchAll(VALOR)) out.push(Number(`${m[1].replace(/\./g, '')}${m[2] ? `.${m[2]}` : ''}`));
  return out;
}

/** Oração de conta («15 copos a R$ 29,90 cada = R$ 299», «total R$ 599»): o valor é derivado das fontes, não uma fonte. */
const CONTA = /\b(?:cada|total|totalizando|somando|soma|subtotal)\b|\d\s*x\s*\d|=/;

function checarPreco(e: EntradaDaValidacao): Achado | null {
  const citados = valoresEm(e.texto.split(/(?<=[.!?\n])\s+|\n+/).filter((o) => !CONTA.test(normalizar(o))).join(' '));
  if (citados.length === 0) return null;
  const origem = new Set<number>();
  for (const t of [e.prompt, ...e.resultadosDeFerramentas, ...e.falasDeFora]) valoresEm(t).forEach((v) => origem.add(v));
  const s = e.unidade.sinal;
  if (s) [s.sinal, s.comSinal, s.noDia, s.restoNoDia].forEach((v) => origem.add(v));
  if (e.fatos?.sinalGerado?.valorReais != null) origem.add(e.fatos.sinalGerado.valorReais);
  const orfaos = [...new Set(citados.filter((v) => !origem.has(v)))];
  if (orfaos.length > 0) {
    return {
      motivo: 'preco-divergente',
      detalhe: `cita valor que não está na configuração da unidade nem veio do paciente/ferramenta: R$ ${orfaos.slice(0, 3).join(', R$ ')}`,
      barra: true,
      instrucao:
        `A resposta anterior citou o valor R$ ${orfaos.slice(0, 3).join(', R$ ')}, que NÃO consta nas fontes desta unidade. Use SÓ os valores das fontes oficiais ` +
        '(preço da consulta, valor com/sem sinal); se não souber o valor, diga que a equipe confirma.',
    };
  }
  // Sinal com o valor da consulta ("o sinal é de R$ 250"): o sinal é UM valor só; a oração que fala do sinal sem falar do total não pode trazer outro.
  if (s) {
    for (const oracao of e.texto.split(/(?<=[.!?\n])\s+|\n+/)) {
      const n = normalizar(oracao);
      if (!/\bsinal\b/.test(n) || /\b(?:fica|ficam|total|consulta|resto|restante|no dia|completo|valor cheio|desconto|com o sinal|garantindo)\b|\+/.test(n)) continue;
      const errados = valoresEm(oracao).filter((v) => v !== s.sinal);
      if (errados.length > 0) {
        return {
          motivo: 'preco-divergente',
          detalhe: `fala do sinal com valor diferente de R$ ${s.sinal}: R$ ${errados.slice(0, 2).join(', R$ ')}`,
          barra: true,
          instrucao: `O sinal desta unidade é R$ ${s.sinal} (a consulta com sinal fica R$ ${s.comSinal}: R$ ${s.sinal} agora + R$ ${s.restoNoDia} no dia). Corrija o valor do sinal.`,
        };
      }
    }
  }
  return null;
}

// ── endereço / mapa ─────────────────────────────────────────────────────────────────────────────────────────────────────
const URL_DE_MAPA = /https?:\/\/(?:www\.)?(?:maps\.app\.goo\.gl|goo\.gl\/maps|google\.com\/maps|maps\.google\.com)\S*/gi;
/** Logradouro com NOME PRÓPRIO (maiúscula): «rua você mora?» não é endereço. */
const LOGRADOURO = /\b(?:[Rr]ua|[Aa]venida|[Aa]v\.|[Aa]lameda|[Tt]ravessa|[Rr]odovia|[Ee]strada|[Pp]ra[çc]a)\s+((?:d[aeo]s?\s+)?[A-ZÁÉÍÓÚÂÊÔÃÕÇ][^,\n.;!?()]{2,39})/g;

function semPontaFinal(u: string): string {
  return u.replace(/[).,;!?]+$/, '').toLowerCase();
}

function checarEndereco(e: EntradaDaValidacao): Achado | null {
  const fonte = normalizar([e.unidade.clinicAddress ?? '', e.prompt, ...e.falasDeFora, ...e.resultadosDeFerramentas].join('\n'));
  const fontesDeUrl = [e.unidade.clinicMapUrl ?? '', e.prompt, ...e.falasDeFora, ...e.resultadosDeFerramentas].join('\n').toLowerCase();
  const orfas: string[] = [];
  for (const m of e.texto.matchAll(URL_DE_MAPA)) {
    if (!fontesDeUrl.includes(semPontaFinal(m[0]))) orfas.push(`link de mapa ${semPontaFinal(m[0]).slice(0, 40)}`);
  }
  for (const m of e.texto.matchAll(LOGRADOURO)) {
    const nome = normalizar(m[1]).replace(/\s+/g, ' ').trim();
    if (nome.length < 3) continue;
    // a primeira palavra do nome (ou as duas, depois de «da/de/do/das/dos»), SEM número nem pontuação: «Rua Augusta 120» e «Rua Augusta, 120» batem
    const palavras = nome.replace(/[0-9]+/g, ' ').split(/\s+/).filter(Boolean);
    const chave = (/^d[aeo]s?$/.test(palavras[0] ?? '') ? palavras.slice(0, 2) : palavras.slice(0, 1)).join(' ');
    if (chave.length < 3) continue;
    if (!fonte.includes(chave)) orfas.push(`logradouro «${m[0].slice(0, 40)}»`);
  }
  if (orfas.length === 0) return null;
  return {
    motivo: 'endereco-divergente',
    detalhe: `cita endereço/mapa que não está no cadastro da unidade: ${orfas.slice(0, 2).join('; ')}`,
    barra: true,
    instrucao:
      'A resposta anterior citou um endereço ou link de mapa que NÃO é o cadastrado desta unidade. Use SÓ o endereço e o link das fontes oficiais; ' +
      (e.unidade.clinicAddress ? 'o endereço cadastrado é: ' + e.unidade.clinicAddress + '. ' : 'se não houver endereço nas fontes, diga que a equipe confirma o local. ') +
      'Nunca invente rua, número nem link.',
  };
}

// ── convênio ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const AFIRMA_CONVENIO =
  /\b(?:aceitamos|aceita|atendemos|atende|trabalhamos|temos|tem parceria|ha parceria|cobre|cobrimos)\b[^.!?\n]{0,40}\b(?:convenio|convenios|plano de saude|planos de saude|unimed|amil|bradesco saude|sulamerica|hapvida|notre dame|cassi)\b/;
const NEGA_CONVENIO = /\b(?:nao|sem|nunca|infelizmente|particular|apenas particular|somente particular|so atendimento particular)\b/;

function checarConvenio(e: EntradaDaValidacao): Achado | null {
  for (const oracao of e.texto.split(/(?<=[.!?\n])\s+|\n+/)) {
    const n = normalizar(oracao);
    if (!AFIRMA_CONVENIO.test(n) || NEGA_CONVENIO.test(n) || /\?\s*$/.test(n)) continue;
    const lista = e.unidade.conveniosAceitos;
    if (!lista) {
      return { motivo: 'convenio-sem-lista', detalhe: `cita convênio («${oracao.trim().slice(0, 70)}») e a unidade não tem lista de convênios`, barra: false, instrucao: '' };
    }
    const aceito = lista.some((c) => n.includes(normalizar(c)));
    if (!aceito) {
      return {
        motivo: 'convenio-sem-lista',
        detalhe: `afirma aceitar convênio que não está na lista da unidade («${oracao.trim().slice(0, 70)}»)`,
        barra: true,
        instrucao: `A resposta anterior afirmou aceitar um convênio que NÃO está na lista desta unidade (${lista.join(', ') || 'nenhum'}). Não afirme; diga o que a unidade realmente aceita.`,
      };
    }
  }
  return null;
}

/** Todas as conferências, na ordem em que o agente vai corrigir. Nunca lança: regra que quebra vira «sem achado». */
export function validarResposta(e: EntradaDaValidacao): Achado[] {
  const texto = String(e.texto ?? '').trim();
  if (!texto) return [];
  const regras = [checarMarcacao, checarHorarios, checarPreco, checarEndereco, checarConvenio, checarProximoPasso];
  const out: Achado[] = [];
  for (const regra of regras) {
    try {
      const a = regra({ ...e, texto });
      if (a) out.push(a);
    } catch {
      // uma regra com defeito não pode segurar a resposta ao paciente
    }
  }
  return out;
}

/** O texto que o agente lê na volta: uma instrução por motivo que barrou. */
export function instrucaoDeCorrecao(achados: readonly Achado[]): string {
  const barrando = achados.filter((a) => a.barra);
  return (
    '[instrução interna, não é fala do paciente] Antes de enviar, a conferência encontrou problema na sua resposta:\n' +
    barrando.map((a, i) => `${i + 1}. ${a.instrucao}`).join('\n') +
    '\nRefaça a resposta ao paciente corrigindo isso, mantendo o tom e o conteúdo que estavam certos. Responda só com a mensagem final.'
  );
}
