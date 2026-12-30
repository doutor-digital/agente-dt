/**
 * O que gravar no cartão da conversa do CRM (automação `chatwoot-organiza-cartao`, 30/12/2026). PURO: sem rede, sem banco, sem relógio.
 *
 * A IA só extrai FATOS com a frase do paciente (o extrator é o do `organizacao-ia`, #917, com quatro perguntas a mais); quem decide é este arquivo.
 * Só preenche campo VAZIO da conversa: cidade, idade, queixa e qualificacao. Nada de etapa, etiqueta, mensagem ou pausa.
 *
 * QUALIFICAÇÃO (regra do João, 30/12): Quente = pediu horário, aceitou agendar, ou perguntou preço E dia; Morno = tem dor e interesse, indeciso;
 * Frio = só curiosidade, sem dor — NÃO é gravado
 * (`podeVirarQuenteComConsulta` não sobe Frio para Quente): vira o pulo «seria Frio» no diário e no «só no papel». «Sumiu» = Frio fica fora daqui.
 * A `qualificacaoDoTurno` (chatwoot-sofia-cartao.ts) tem outra regra (turnos e consulta de horários) e está sendo mexida no #921: CONVERGIR as duas depois.
 *
 * O TEXTO PRONTO DO ANÚNCIO («Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!») não prova dor, queixa nem intenção: vale a mesma regra
 * do `preco-depois-da-dor.ts` (só conta o que o paciente disse DEPOIS da 1ª resposta da clínica). É só posição: não há regex que reconheça a frase.
 *
 * QUEIXA e MORNO pedem RELATO de sintoma (`clausulaDeSintoma`, o detector da trava do preço): a trava lê `attrs.queixa`, e «vocês tratam hérnia de disco?»
 * gravado como queixa liberaria o valor na 1ª pergunta.
 */
import { z } from 'zod';
import { clausulaDeSintoma, relatouSintoma } from '../agent/preco-depois-da-dor.js';
import { valorNaoInformado } from './backfill-campos-regras.js';
import { conferirFatos, type FatosBrutos, type Situacao } from './organizacao-ia-regras.js';
import { instrucao, lerFatosBrutos } from './organizacao-ia-leitura.js';
import { normalizarTexto } from './organizacao-ia-config.js';
import { consultaDePe, ehDoFunilComercial, etapaQualifica, type Temperatura } from './chatwoot-sofia-cartao.js';
import { texto } from './chatwoot-porta.js';
import type { FalaDaConversa } from './sugestao-motivo.js';

export const CAMPOS_DO_ORGANIZA = ['cidade', 'idade', 'queixa', 'qualificacao'] as const;
export type CampoDoOrganiza = (typeof CAMPOS_DO_ORGANIZA)[number];

export interface Achado {
  campo: CampoDoOrganiza;
  valor: string | number;
  porque: string;
  /** a frase do paciente que prova (vazia só na cópia do contato) */
  trecho: string;
}

export interface Decisao {
  achados: Achado[];
  pulos: Array<{ oQue: string; porque: string; trecho?: string }>;
}

export const SERIA_FRIO = 'seria Frio (não gravado: Frio não sobe para Quente, nem com consulta marcada)';
export const SEM_RELATO = 'não há relato de sintoma: sem Morno';

export function instrucaoDoOrganiza(): string {
  return [
    instrucao(),
    'ALÉM desses campos, devolva no MESMO JSON:',
    '- "idade": a idade em anos do PACIENTE, só se foi escrita; e "trecho_idade". Tempo de dor, preço e horário NÃO são idade.',
    '- "pediu_horario": "sim" se o paciente pediu horário ou pediu para marcar; e "trecho_horario".',
    '- "aceitou_agendar": "sim" se ele aceitou um horário ou o convite para agendar; e "trecho_aceite".',
    '- "perguntou_preco": "sim" se perguntou o valor; e "trecho_preco".',
    '- "perguntou_dia": "sim" se perguntou que dia ou quando tem atendimento; e "trecho_dia".',
    '- "so_curiosidade": "sim" SÓ se ele fez perguntas e, fora a frase pronta de abertura do anúncio, nunca contou dor própria nem quis marcar; e "trecho_curiosidade".',
    'A frase pronta com que a conversa começa (ex.: «Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!») é do anúncio: não a use como prova.',
  ].join('\n');
}

const Texto = z.union([z.string(), z.null()]).optional().catch(null);
const ExtrasZ = z.object({
  idade: z.union([z.number(), z.string(), z.null()]).optional().catch(null),
  trecho_idade: Texto,
  pediu_horario: Texto,
  trecho_horario: Texto,
  aceitou_agendar: Texto,
  trecho_aceite: Texto,
  perguntou_preco: Texto,
  trecho_preco: Texto,
  perguntou_dia: Texto,
  trecho_dia: Texto,
  so_curiosidade: Texto,
  trecho_curiosidade: Texto,
});
type Extras = z.infer<typeof ExtrasZ>;
export type Leitura = { base: FatosBrutos; extras: Extras };

export function lerResposta(resposta: string): Leitura | null {
  const base = lerFatosBrutos(resposta);
  if (!base) return null;
  const e = ExtrasZ.safeParse(JSON.parse(resposta.slice(resposta.indexOf('{'), resposta.lastIndexOf('}') + 1)));
  return { base, extras: e.success ? e.data : {} };
}

/** O que foi dito depois da 1ª resposta da clínica (sem resposta dela ainda, nada: tudo o que há pode ser o texto do anúncio). */
export function semTextoDoAnuncio(falas: readonly FalaDaConversa[]): FalaDaConversa[] {
  const i = falas.findIndex((f) => f.autor !== 'PACIENTE');
  return i < 0 ? [] : falas.slice(i + 1);
}

/** As frases em que o paciente RELATA sintoma (pergunta não é relato), pelo detector da trava do preço. */
const relatos = (falas: readonly FalaDaConversa[]): string[] =>
  falas
    .filter((f) => f.autor === 'PACIENTE')
    .flatMap((f) => f.texto.split(/(?<=[.!?;\n])/))
    .flatMap((frase) => clausulaDeSintoma(frase) ?? []);

/** Prova de INTENÇÃO: um «sim» solto (respondendo «sente dor?») não diz o que o paciente aceitou. */
const MIN_PALAVRAS_DA_INTENCAO = 2;
const MIN_LETRAS_DA_INTENCAO = 8;

/** A frase citada foi mesmo escrita pelo paciente? Devolve a frase, ou null. */
function prova(trecho: string | null | undefined, falas: readonly FalaDaConversa[]): string | null {
  const alvo = normalizarTexto(trecho ?? '');
  if (alvo.length < 2) return null;
  return falas.some((f) => f.autor === 'PACIENTE' && ` ${normalizarTexto(f.texto)} `.includes(` ${alvo} `)) ? String(trecho).trim().slice(0, 160) : null;
}

/**
 * O número tem de ter FORMA de idade na frase inteira em que foi dito: «dói há 10 anos», «às 15», «dia 10» e «tenho 3 anos com essa dor» não são.
 * Na dúvida fica vazio (quem preenche depois é a equipe): idade errada gravada não é trocada.
 */
function formaDeIdade(idade: number, frase: string): boolean {
  const t = normalizarTexto(frase);
  const n = `${idade}`;
  if (new RegExp(`^${n}( anos)?$`).test(t)) return true;
  // duração, não idade: «tenho 15 anos sofrendo», «… anos assim», «… anos e meio»
  if (new RegExp(`(^| )${n} anos (sofrendo|assim|convivendo|e meio|e pouco|com dor|de dor)( |$)`).test(t)) return false;
  if (new RegExp(`(^| )(${n} anos de idade|(minha |a )?idade( e)? ${n})( |$)`).test(t)) return true;
  const quem = '(tenho|fiz|completei|(mae|pai|esposa|esposo|marido|filho|filha|ela|ele) (tem|fez))';
  return new RegExp(`(^| )${quem} ${n} anos(?! (de|com|que|dessa|desse|nessa|nesse))( |$)`).test(t);
}

function idadeProvada(e: Extras, falas: readonly FalaDaConversa[]): { idade: number; trecho: string } | null {
  const idade = Number(e.idade);
  const trecho = prova(e.trecho_idade, falas);
  if (!trecho || !Number.isInteger(idade) || idade < 12 || idade > 110) return null;
  const alvo = normalizarTexto(trecho);
  const frases = falas.filter((f) => f.autor === 'PACIENTE').flatMap((f) => f.texto.split(/[\n,.;!?]+/));
  return frases.some((x) => ` ${normalizarTexto(x)} `.includes(` ${alvo} `) && formaDeIdade(idade, x)) ? { idade, trecho } : null;
}

const NAO_E_CASO: ReadonlySet<Situacao> = new Set(['sem_interesse', 'sem_dinheiro', 'plano_de_saude', 'outra_cidade', 'engano_ou_spam', 'curriculo', 'ja_fechou_outro', 'ja_em_tratamento']);

export interface Entrada {
  falas: readonly FalaDaConversa[];
  leitura: Leitura | null;
  /** atributos da conversa, com a etapa em PAPEL */
  attrs: Record<string, unknown>;
  /** atributos do contato: cidade e idade que já estão lá mandam (a mesma regra do espelho da Sofia) */
  contato: Record<string, unknown>;
  fichaEmTratamento: boolean;
  hoje: string;
}

const vazio = (v: unknown): boolean => texto(v) === '';

const podeQualificar = (attrs: Record<string, unknown>, fichaEmTratamento: boolean): boolean =>
  !fichaEmTratamento && ehDoFunilComercial(attrs) && etapaQualifica(texto(attrs.etapa));

/** Há algum campo vazio que esta automação possa preencher? (antes de gastar IA; `attrs` com a etapa em papel) */
export const temCampoVazio = (attrs: Record<string, unknown>, fichaEmTratamento = false): boolean =>
  CAMPOS_DO_ORGANIZA.some((c) => vazio(attrs[c]) && (c !== 'qualificacao' || podeQualificar(attrs, fichaEmTratamento)));

function qualificar(e: Entrada, d: Decisao): void {
  if (!vazio(e.attrs.qualificacao) || !e.leitura) return;
  const etapa = texto(e.attrs.etapa);
  if (!podeQualificar(e.attrs, e.fichaEmTratamento)) return;
  const { base, extras: x } = e.leitura;
  const depois = semTextoDoAnuncio(e.falas);
  const fatos = conferirFatos(base, depois).fatos;
  const todos = conferirFatos(base, e.falas).fatos;
  const sim = (v: unknown, trecho: string | null | undefined): string | null => {
    const t = normalizarTexto(trecho ?? '');
    return v === 'sim' && t.length >= MIN_LETRAS_DA_INTENCAO && t.split(' ').length >= MIN_PALAVRAS_DA_INTENCAO ? prova(trecho, depois) : null;
  };
  const por = (valor: Temperatura, porque: string, trecho: string) => d.achados.push({ campo: 'qualificacao', valor, porque, trecho });

  if (fatos.querAvaliar === 'nao' || NAO_E_CASO.has(todos.situacao)) return void d.pulos.push({ oQue: 'qualificacao', porque: 'recusou ou não é caso: a regra não dá valor' });
  const horario = sim(x.pediu_horario, x.trecho_horario);
  const aceite = sim(x.aceitou_agendar, x.trecho_aceite);
  const preco = sim(x.perguntou_preco, x.trecho_preco);
  const dia = sim(x.perguntou_dia, x.trecho_dia);
  if (horario) return void por('Quente', 'pediu horário', horario);
  if (aceite) return void por('Quente', 'aceitou agendar', aceite);
  if (preco && dia) return void por('Quente', 'perguntou preço e dia', `${preco} / ${dia}`.slice(0, 160));
  // com consulta marcada, Morno ou Frio contradiriam o cartão: fica para quem marcou
  if (consultaDePe(e.attrs, e.hoje) || etapa === 'Agendado' || etapa === 'Confirmado') return;

  const relato = relatos(depois)[0];
  if (fatos.dorTratada !== 'nao' && relato) return void por('Morno', 'contou a dor e segue indeciso', relato.slice(0, 160));
  // a IA vê dor mas o detector não vê relato (ex.: «lombar»): fica vazio, e o pulo deixa medir quantas são
  if (fatos.dorTratada === 'sim') return void d.pulos.push({ oQue: 'qualificacao', porque: SEM_RELATO });
  const curiosidade = sim(x.so_curiosidade, x.trecho_curiosidade);
  // «nao» em dor_tratada é dor que a clínica não trata (há dor): não é o Frio da regra
  if (!curiosidade || fatos.dorTratada !== 'nao_sei' || depois.some((f) => f.autor === 'PACIENTE' && relatouSintoma(f.texto))) return;
  d.pulos.push({ oQue: 'qualificacao', porque: SERIA_FRIO, trecho: curiosidade });
}

/**
 * DESFAZER: do que o diário diz que a automação gravou numa conversa (linhas da mais velha à mais nova), o que ainda está IGUAL no cartão pode ser limpo.
 * O que alguém trocou depois fica (`trocados`).
 */
export function oQueDesfazer(registros: ReadonlyArray<{ resultado: string; plano: unknown; aplicado: unknown }>, attrs: Record<string, unknown>): { limpar: CampoDoOrganiza[]; trocados: CampoDoOrganiza[] } {
  const escrito = new Map<CampoDoOrganiza, string>();
  for (const r of registros) {
    if (r.resultado !== 'aplicou') continue;
    const feito = (r.aplicado as { feito?: unknown[] } | null)?.feito ?? [];
    for (const m of (r.plano as { mudancas?: Array<{ campo?: unknown; depois?: unknown }> } | null)?.mudancas ?? []) {
      const campo = CAMPOS_DO_ORGANIZA.find((c) => c === m.campo);
      if (campo && feito.includes(campo)) escrito.set(campo, texto(m.depois));
    }
  }
  const limpar: CampoDoOrganiza[] = [];
  const trocados: CampoDoOrganiza[] = [];
  for (const [campo, valor] of escrito) {
    if (vazio(attrs[campo])) continue;
    (texto(attrs[campo]) === valor ? limpar : trocados).push(campo);
  }
  return { limpar, trocados };
}

export function decidirCartao(e: Entrada): Decisao {
  const d: Decisao = { achados: [], pulos: [] };
  for (const campo of ['cidade', 'idade'] as const) {
    if (vazio(e.attrs[campo]) && !vazio(e.contato[campo])) d.achados.push({ campo, valor: e.contato[campo] as string | number, porque: 'já estava no contato', trecho: '' });
  }
  if (!e.leitura) return d;
  const falta = (c: 'cidade' | 'idade') => vazio(e.attrs[c]) && vazio(e.contato[c]);
  const { base, extras } = e.leitura;

  if (falta('cidade')) {
    const c = conferirFatos(base, e.falas).fatos;
    if (c.cidade && !valorNaoInformado(c.cidade)) d.achados.push({ campo: 'cidade', valor: c.cidade, porque: 'o paciente disse onde mora', trecho: c.trechos.cidade ?? '' });
  }
  if (falta('idade')) {
    const i = idadeProvada(extras, e.falas);
    if (i) d.achados.push({ campo: 'idade', valor: i.idade, porque: 'o paciente disse a idade', trecho: i.trecho });
  }
  if (vazio(e.attrs.queixa)) {
    const depois = semTextoDoAnuncio(e.falas);
    const f = conferirFatos(base, depois).fatos;
    const alvo = normalizarTexto(base.trecho_queixa ?? '');
    const relato = alvo
      ? relatos(depois).find((c) => {
          const n = normalizarTexto(c);
          return n.includes(alvo) || alvo.includes(n);
        })
      : undefined;
    if (f.queixa && !valorNaoInformado(f.queixa) && relato) d.achados.push({ campo: 'queixa', valor: f.queixa.slice(0, 140), porque: 'o paciente contou a queixa', trecho: relato.slice(0, 160) });
    else if (base.queixa && conferirFatos(base, e.falas).fatos.queixa) d.pulos.push({ oQue: 'queixa', porque: 'não há relato de sintoma do paciente depois da 1ª resposta (texto do anúncio ou pergunta)' });
  }
  qualificar(e, d);
  return d;
}
