/**
 * O nó `validar` (PR 2 do arq-langgraph): confere a resposta que VAI ao paciente contra o ESTADO do turno e a configuração da unidade,
 * antes do envio. Puro: o teste confere cada regra; o nó em `graph.ts` só liga as pontas (chave `validar-antes-de-enviar`).
 *
 * Regra de ouro: tudo o que a resposta CITA (consulta marcada, horário, valor em R$, endereço, link de mapa) tem de ter ORIGEM — o
 * que a ferramenta devolveu neste turno ou antes, o que o paciente/equipe disse, ou a configuração da unidade que o modelo leu no prompt.
 * Citação sem origem é invenção. Convênio é diferente: a unidade não tem lista estruturada, então só se REGISTRA (nunca barra).
 *
 * Motivos que BARRAM (volta ao agente, no máximo uma vez): marcacao-sem-crm, horario-fora-da-consulta, horario-vencido (só com `etapa-no-estado`), preco-divergente, endereco-divergente.
 * Só REGISTRAM: convenio-sem-lista (a unidade não tem lista) e sem-proximo-passo (passa a barrar com a etapa da conversa, PR 4).
 */
import { reservaSemMarcar, blocoDaConsulta, marcasDoQuando } from './reserva-sem-marcar.js';
import { avaliarChamadaFinal } from './cta-final.js';
import { afirmaConfirmacao } from './confirmacao-so-com-crm.js';
import { normalizar } from '../lib/prometeu-sem-marcar.js';
import { horariosDoResultado, marcadaEmTurnoAnterior, type FatosDoTurno } from './fatos-do-turno.js';
import type { RespostaEstruturada } from './responder-tool.js';

export type MotivoDaValidacao =
  | 'marcacao-sem-crm'
  | 'horario-fora-da-consulta'
  | 'horario-vencido'
  | 'sem-proximo-passo'
  | 'preco-divergente'
  | 'endereco-divergente'
  | 'convenio-sem-lista'
  | 'passa-sem-pausar';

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
  /** O vínculo gravado por `agendar_consulta` («AAAA-MM-DDTHH:mm»): prova de que a consulta existe, como na trava de texto (graph.ts). Lido só quando a regra já disparou. */
  consultaDoVinculo?: string | null;
  unidade: {
    clinicAddress?: string | null;
    clinicMapUrl?: string | null;
    /** As FONTES cadastradas da unidade onde o endereço pode estar escrito (fontes de produtos e playbook), não o prompt do turno inteiro. */
    fontesDoEndereco?: readonly (string | null | undefined)[];
    /** Do `sinalDaUnidade(unit)`; null = a unidade não usa sinal. */
    sinal?: { sinal: number; comSinal: number; noDia: number; restoNoDia: number } | null;
    /** Lista estruturada de convênios aceitos; hoje NENHUMA unidade tem (só texto livre). null = sem lista. */
    conveniosAceitos?: readonly string[] | null;
  };
  pacienteEncerrou?: boolean;
  /** «HH:MM» que só existem numa consulta de agenda VENCIDA (chave `etapa-no-estado`, etapa-da-conversa.ts); ausente = regra desligada. */
  horariosVencidos?: readonly string[];
  /** O que o modelo declarou em `responder` (chave `resposta-estruturada`); só vale se `texto` for a própria `mensagem` (nenhuma trava a reescreveu). */
  resposta?: RespostaEstruturada | null;
  /** O modelo pausou a IA neste turno (passou à equipe): a resposta é aviso de passagem, sem pergunta de venda nem horário de consulta. */
  pausouNoTurno?: boolean;
}

// ── marcação sem consulta no CRM ────────────────────────────────────────────────────────────────────────────────────────
function checarMarcacao(e: EntradaDaValidacao): Achado | null {
  const marcouAgora = !!e.fatos?.marcouNoCrm || marcadaEmTurnoAnterior(e.resultadosDeFerramentas);
  const consultasValidas: string[] = [];
  const bloco = blocoDaConsulta(e.prompt);
  if (bloco) consultasValidas.push(bloco);
  if (e.consultaDoVinculo) consultasValidas.push(e.consultaDoVinculo);
  const p = reservaSemMarcar(e.texto, { marcouAgora, consultasValidas }) ?? (!marcouAgora && consultasValidas.length === 0 ? afirmaConfirmacaoComHorario(e.texto) : null);
  if (!p) return null;
  return {
    motivo: 'marcacao-sem-crm',
    detalhe: `afirma consulta marcada/reservada («${p.trecho.slice(0, 70)}») e nenhuma ferramenta marcou neste turno nem antes, nem há consulta no cartão ou no vínculo`,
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

// ── campos declarados em `responder` (PR 3) ───────────────────────────────────────────────────────────────────────────────
/**
 * O texto final ainda é o que o modelo declarou? Os filtros cosméticos do grafo (sem diminutivo, sem travessão, sem «Dra. Sofia», corte da abertura) mexem
 * em poucas palavras; uma trava que CORTA a promessa ou refaz a frase mexe em mais. Jaccard das palavras >= 0,85 = o mesmo texto para esta conferência.
 */
export function mesmoTexto(a: string, b: string): boolean {
  const palavras = (t: string) => normalizar(t).replace(/[^a-z0-9$ ]+/g, ' ').split(/\s+/).filter(Boolean);
  const A = palavras(a);
  const B = palavras(b);
  if (A.length === 0 || B.length === 0) return false;
  // palavra igual, ou a mesma raiz (marcad-o / marcad-inho): o filtro de diminutivo troca a terminação
  const parecida = (x: string, y: string) => {
    if (x === y) return true;
    let i = 0;
    while (i < x.length && i < y.length && x[i] === y[i]) i++;
    return i >= 4 && i >= Math.min(x.length, y.length) - 2;
  };
  const livres = [...B];
  let comum = 0;
  for (const w of A) {
    const i = livres.findIndex((v) => parecida(w, v));
    if (i >= 0) {
      comum++;
      livres.splice(i, 1);
    }
  }
  return comum / Math.max(A.length, B.length) >= 0.85;
}

/** As declarações só valem para o texto que o modelo declarou: se uma trava reescreveu a resposta, as regras de texto assumem. */
function declaracao(e: EntradaDaValidacao): RespostaEstruturada | null {
  return e.resposta && mesmoTexto(e.resposta.mensagem, e.texto) ? e.resposta : null;
}

/** Quem prova que existe uma consulta marcada — a MESMA prova da regra de texto (`checarMarcacao`) e das declarações: marcou agora, marcou em turno anterior, consulta no cartão ou vínculo. */
function haConsultaMarcada(e: EntradaDaValidacao): boolean {
  return !!e.fatos?.marcouNoCrm || marcadaEmTurnoAnterior(e.resultadosDeFerramentas) || provaDoBloco(blocoDaConsulta(e.prompt)) || !!e.consultaDoVinculo;
}

/**
 * O bloco prova consulta marcada. O bloco achado só pelo TELEFONE (chave `consulta-pelo-telefone`) só prova quando traz a DATA: «já atendido», «tratamento»
 * ou «consulta marcada, dia e hora com a equipe» (cadastro sem nome para conferir) não deixam a Sofia afirmar «sua consulta está agendada».
 */
function provaDoBloco(bloco: string): boolean {
  if (!bloco) return false;
  if (!/pelo TELEFONE deste WhatsApp/.test(bloco)) return true;
  return /Há cadastro com este telefone com [^\n]*? marcada em \*\*/.test(bloco);
}

function checarDeclaracoes(e: EntradaDaValidacao): Achado[] {
  const d = declaracao(e);
  if (!d) return [];
  const out: Achado[] = [];
  if (d.afirmaMarcacao && !haConsultaMarcada(e)) {
    out.push({
      motivo: 'marcacao-sem-crm',
      detalhe: 'declarou afirmaMarcacao=true e nenhuma ferramenta marcou neste turno nem antes, nem há consulta no cartão ou no vínculo',
      barra: true,
      instrucao: 'Você declarou que a consulta está marcada, mas nenhuma consulta foi marcada. Se o paciente já escolheu dia e horário e confirmou, chame agendar_consulta antes; senão, não afirme marcação e pergunte o que falta.',
    });
  }
  if (d.horarioCitado) {
    // o horário declarado só vale se aparece no texto como OFERTA (não em «não temos às 18h», «atendemos até as 19h», «chegue às 9h50»)
    const oferecidas = horasCitadasComoOferta(e.texto, false);
    const citados = [...horasEm(d.horarioCitado)].filter((h) => oferecidas.has(h));
    const origem = origemDosHorarios(e);
    const orfas = citados.filter((h) => !origem.has(h));
    if (orfas.length > 0) {
      out.push({
        motivo: 'horario-fora-da-consulta',
        detalhe: `declarou horarioCitado ${orfas.join(', ')}, que nenhuma consulta de agenda devolveu nem o paciente disse`,
        barra: true,
        instrucao: `O horário ${orfas.join(', ')} que você citou NÃO veio da consulta à agenda. Ofereça SÓ horários devolvidos por consultar_horarios.`,
      });
    }
  }
  // só a mensagem que PASSA a conversa à equipe exige a pausa; «o paciente pediu uma pessoa» é registro (uma resposta que só explica, sem passar, é legítima)
  if (d.passaAEquipe && !e.pausouNoTurno) {
    out.push({
      motivo: 'passa-sem-pausar',
      detalhe: 'declarou passaAEquipe=true mas pausar_ia não foi chamada neste turno (a conversa não passou à equipe de verdade)',
      barra: true,
      instrucao:
        'Você declarou que a conversa passa à equipe, mas a IA não foi pausada. Se ela passa de verdade, chame pausar_ia (com o motivo) antes de responder. ' +
        'Se NÃO passa de verdade (a pergunta é sua de responder, ou a equipe só vai conferir algo depois), não diga que passa: reescreva a resposta sem prometer que a equipe vai chamar nem assumir a conversa, e declare passaAEquipe=false.',
    });
  }
  return out;
}

// ── horário citado ──────────────────────────────────────────────────────────────────────────────────────────────────────
const HORA = /(?<![\d:/.,])(?:[01]?\d|2[0-3])(?:h(?:[0-5]\d)?|:[0-5]\d)(?![\d])/g;
/** Horário de FUNCIONAMENTO da clínica ("das 8h às 18h", "a partir das 8h", "até as 17h"), não horário de consulta. */
const FUNCIONAMENTO = /\b(?:das?\s+\d{1,2}(?:h|:)\S*\s+(?:as|a|ate)\s+\d|a partir d[ae]s?\s+\d|ate\s+(?:as\s+)?\d{1,2}\s*h|funcionamos|funcionamento|segunda a (?:sexta|sabado)|de segunda|\d{1,2}(?:h|:\d\d)?\s*(?:as|a|-|ate)\s*\d{1,2}\s*h|expediente|abrimos|fechamos|aberto|atendemos de)/;
/** Horário de RETORNO DA EQUIPE («a equipe volta a falar amanhã às 8h»): não é vaga de consulta. */
/** Negação do horário («não temos às 18h», «não há vaga às 8h»): citar o horário para dizer que NÃO existe não é oferecê-lo. */
const NEGA_HORARIO = /\b(?:nao (?:temos|tenho|ha|tem|atendemos|consigo|existe|abrimos|funcionamos)|sem horario|nenhum horario|nao ha)\b/;
/** Duração («dura cerca de 1h») e hora de CHEGADA derivada («chegue às 9h50» para a consulta das 10h): não são horário de consulta. */
const DURACAO_OU_CHEGADA = /\b(?:dura|duram|duracao|demora|demoram|leva|levam|cerca de|aproximadamente|em torno de|chegue|chegar|chegada|cheguem|antecedencia)\b/;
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

/** Os horários citados em orações que NÃO são funcionamento, duração/chegada, retorno da equipe nem negação; `exigeContextoDeVaga` = só as que falam de vaga/dia/consulta. */
function horasCitadasComoOferta(texto: string, exigeContextoDeVaga: boolean): Set<string> {
  const citadas = new Set<string>();
  for (const oracao of texto.split(/(?<=[.!?\n])\s+|\n+/)) {
    const n = normalizar(oracao);
    if (FUNCIONAMENTO.test(n) || DURACAO_OU_CHEGADA.test(n) || RETORNO_DA_EQUIPE.test(n) || NEGA_HORARIO.test(n)) continue;
    if (exigeContextoDeVaga && !CONTEXTO_DE_VAGA.test(n)) continue;
    for (const h of horasEm(oracao)) citadas.add(h);
  }
  return citadas;
}

/** De onde um horário citado pode vir: o que a consulta de agenda devolveu (neste turno ou antes), o que o paciente disse, a consulta marcada e o prompt da unidade. A MESMA origem para a regra de texto e para o campo declarado. */
function origemDosHorarios(e: EntradaDaValidacao): Set<string> {
  const origem = new Set<string>();
  const somar = (t: string) => horasEm(t).forEach((h) => origem.add(h));
  for (const h of e.fatos?.horariosOferecidos ?? []) somar(h.slice(11));
  for (const r of e.resultadosDeFerramentas) {
    for (const h of horariosDoResultado(r)) somar(h.slice(11));
    // a consulta marcada/remarcada também diz o horário ("Consulta marcada para quinta às 15:00")
    somar(r);
  }
  for (const f of e.falasDeFora) somar(f);
  // o prompt da unidade vale como origem (horário fixo de grupo/turno, «terça às 14h»), igual ao R$
  somar(e.prompt);
  const bloco = blocoDaConsulta(e.prompt);
  if (bloco) marcasDoQuando(bloco).horas.forEach((h) => origem.add(h));
  if (e.fatos?.marcouNoCrm?.hora) somar(e.fatos.marcouNoCrm.hora);
  return origem;
}

function checarHorarios(e: EntradaDaValidacao): Achado | null {
  const citadas = horasCitadasComoOferta(e.texto, true);
  if (citadas.size === 0) return null;
  const origem = origemDosHorarios(e);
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

/**
 * «Horário velho re-oferecido»: o paciente volta dias depois e a Sofia repete como válido o horário da consulta de antes. O horário está no
 * histórico (a regra acima o aceita), mas a lista venceu: só vale o que a consulta NESTE turno devolveu.
 */
function checarHorarioVencido(e: EntradaDaValidacao): Achado | null {
  // as horas citadas saem de `horasEm` em «H:MM» (sem zero à esquerda); as da consulta vêm em «HH:MM»
  const semZero = (h: string) => `${Number(h.slice(0, h.indexOf(':')))}${h.slice(h.indexOf(':'))}`;
  const vencidos = new Set((e.horariosVencidos ?? []).map(semZero));
  if (vencidos.size === 0) return null;
  const citadas = horasCitadasComoOferta(e.texto, true);
  if (citadas.size === 0) return null;
  const frescas = new Set((e.fatos?.horariosOferecidos ?? []).map((h) => semZero(h.slice(11, 16))));
  const velhas = [...citadas].filter((h) => vencidos.has(h) && !frescas.has(h));
  if (velhas.length === 0) return null;
  return {
    motivo: 'horario-vencido',
    detalhe: `cita horário de uma consulta à agenda vencida, sem consultar de novo: ${velhas.slice(0, 3).join(', ')}`,
    barra: true,
    instrucao:
      `A resposta anterior citou o(s) horário(s) ${velhas.slice(0, 3).join(', ')}, que vêm de uma consulta à agenda de mais de 12 horas atrás: a vaga pode ter sido ocupada. ` +
      'Chame consultar_horarios agora e ofereça SÓ o que a consulta nova devolver (se o horário antigo ainda estiver lá, pode citá-lo).',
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
  // O valor COLADO à palavra «sinal» («sinal de R$ 100», «R$ 100 de sinal») tem de ser o sinal da unidade; outros valores na mesma frase
  // («a avaliação é R$ 350 e pedimos um sinal de R$ 100») são do preço e já foram conferidos acima.
  if (s) {
    for (const m of normalizar(e.texto).matchAll(/\bsinal\b(?:\s+(?:de|do|e|eh|sao|fica|sera|:)){0,2}\s*r\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?|r\$\s?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?\s+(?:de|como|a titulo de)\s+sinal\b/g)) {
      const v = Number(`${(m[1] ?? m[3]).replace(/\./g, '')}${(m[2] ?? m[4]) ? `.${m[2] ?? m[4]}` : ''}`);
      if (v !== s.sinal) {
        return {
          motivo: 'preco-divergente',
          detalhe: `fala do sinal com valor diferente de R$ ${s.sinal}: R$ ${v}`,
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

/** Sem a pontuação e o parâmetro de rastreio do link («?g_st=ic», «#…»): o mesmo mapa com outro `?` continua sendo o mesmo mapa. */
function semPontaFinal(u: string): string {
  return u.replace(/[).,;!?]+$/, '').replace(/[?#].*$/, '').toLowerCase();
}

/** Abreviações e títulos que o cadastro e o modelo escrevem de jeitos diferentes («R. Dr. X» × «Rua Doutor X»). */
function enderecoNormalizado(t: string): string {
  return normalizar(t)
    .replace(/\bdra\.?(?=\s)/g, 'doutora')
    .replace(/\bdr\.?(?=\s)/g, 'doutor')
    .replace(/\bprofa\.?(?=\s)/g, 'professora')
    .replace(/\bprof\.?(?=\s)/g, 'professor')
    .replace(/\bav\.?(?=\s)/g, 'avenida')
    .replace(/\bpc\.?(?=\s)|\bpca\.?(?=\s)/g, 'praca')
    .replace(/\bpres\.?(?=\s)/g, 'presidente')
    .replace(/\bcel\.?(?=\s)/g, 'coronel')
    .replace(/\bcap\.?(?=\s)/g, 'capitao')
    .replace(/\btrav\.?(?=\s)/g, 'travessa')
    .replace(/\brod\.?(?=\s)/g, 'rodovia')
    .replace(/\bal\.(?=\s)/g, 'alameda')
    .replace(/\br\.(?=\s)/g, 'rua')
    .replace(/[.,;]/g, ' ')
    .replace(/\s+/g, ' ');
}
/** Título que, sozinho, não identifica a rua («Doutor», «Santa»): a chave leva a palavra seguinte também. */
const TITULOS = new Set(['doutor', 'doutora', 'professor', 'professora', 'coronel', 'capitao', 'presidente', 'major', 'general', 'padre', 'santo', 'santa', 'sao', 'nossa', 'senhor', 'dom', 'tenente', 'sargento', 'engenheiro', 'vereador', 'deputado', 'governador']);

function checarEndereco(e: EntradaDaValidacao): Achado | null {
  // Origem do endereço: o CADASTRADO (clinicAddress), as fontes escritas da unidade (produtos/playbook) e o que o paciente/equipe/ferramentas disseram.
  // NÃO o prompt do turno inteiro: lá entram lições, fatos do cartão e exemplos, e rua inventada passaria.
  const origemBruta = [e.unidade.clinicAddress ?? '', ...(e.unidade.fontesDoEndereco ?? []).map((x) => x ?? ''), ...e.falasDeFora, ...e.resultadosDeFerramentas].join('\n');
  const fonte = enderecoNormalizado(origemBruta);
  const urls = [e.unidade.clinicMapUrl ?? '', ...(e.unidade.fontesDoEndereco ?? []).map((x) => x ?? ''), ...e.falasDeFora, ...e.resultadosDeFerramentas].join('\n');
  const fontesDeUrl = new Set([...urls.matchAll(URL_DE_MAPA)].map((m) => semPontaFinal(m[0])));
  const orfas: string[] = [];
  for (const m of e.texto.matchAll(URL_DE_MAPA)) {
    if (!fontesDeUrl.has(semPontaFinal(m[0]))) orfas.push(`link de mapa ${semPontaFinal(m[0]).slice(0, 40)}`);
  }
  for (const m of e.texto.matchAll(LOGRADOURO)) {
    const palavras = enderecoNormalizado(m[1]).replace(/[0-9]+/g, ' ').split(/\s+/).filter(Boolean);
    if (palavras.length === 0) continue;
    // a chave é o NOME da rua (título + palavra seguinte; «das/de/do» + palavra seguinte), sem número nem pontuação
    const n = TITULOS.has(palavras[0]) || /^d[aeo]s?$/.test(palavras[0]) ? 2 : 1;
    const chave = palavras.slice(0, n).join(' ');
    if (chave.length < 3) continue;
    if (!fonte.includes(chave)) orfas.push(`logradouro «${m[0].slice(0, 40)}»`);
  }
  if (orfas.length === 0) return null;
  return {
    motivo: 'endereco-divergente',
    detalhe: `cita endereço/mapa que não está no cadastro da unidade${e.unidade.clinicAddress ? '' : ' (a unidade NÃO tem clinicAddress cadastrado)'}: ${orfas.slice(0, 2).join('; ')}`,
    // Sem endereço cadastrado não há com o que conferir: a rua pode estar certa (só no prompt). Só REGISTRA — o seco mostra quem precisa cadastrar.
    barra: !!e.unidade.clinicAddress?.trim(),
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
  const regras = [checarMarcacao, checarHorarios, checarHorarioVencido, checarPreco, checarEndereco, checarConvenio, checarProximoPasso];
  const out: Achado[] = [];
  for (const regra of regras) {
    try {
      const a = regra({ ...e, texto });
      if (a) out.push(a);
    } catch {
      // uma regra com defeito não pode segurar a resposta ao paciente
    }
  }
  try {
    out.push(...checarDeclaracoes({ ...e, texto }).filter((a) => !out.some((o) => o.motivo === a.motivo && o.barra === a.barra)));
  } catch {
    // declaração com defeito não segura a resposta
  }
  return out;
}

/** O texto que o agente lê na volta: uma instrução por motivo que barrou. */
export function instrucaoDeCorrecao(achados: readonly Achado[], opcoes: { comResponder?: boolean } = {}): string {
  const barrando = achados.filter((a) => a.barra);
  return (
    '[instrução interna, não é fala do paciente] Antes de enviar, a conferência encontrou problema na sua resposta:\n' +
    barrando.map((a, i) => `${i + 1}. ${a.instrucao}`).join('\n') +
    (opcoes.comResponder
      ? '\nRefaça a resposta ao paciente corrigindo isso, mantendo o tom e o conteúdo que estavam certos, e encerre chamando `responder` com a mensagem corrigida e os campos verdadeiros.'
      : '\nRefaça a resposta ao paciente corrigindo isso, mantendo o tom e o conteúdo que estavam certos. Responda só com a mensagem final.')
  );
}
