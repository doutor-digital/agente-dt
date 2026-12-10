/**
 * O CATÁLOGO ÚNICO DOS MODELOS DE MENSAGEM (Modelos inteligentes, entrega A, 10/12/2026). PURO: sem banco, sem rede, sem relógio — quem lê os dados é `agent/modelos-inteligentes.ts`.
 *
 * Junta, por unidade, três fontes que antes não se conheciam:
 *   (a) `unidade`: os modelos da clínica (`message_templates`), texto livre que a IA pode ajustar ao contexto;
 *   (b) `regua`:   os textos da régua (`chatwoot-regua-textos.ts`) = modelos APROVADOS na Meta da unidade; só saem pelo WhatsApp oficial, e só as VARIÁVEIS mudam;
 *   (c) `meta`:    modelos que existem na conta da Meta e a régua não conhece (só nome, categoria, idioma e status: a Meta não devolve o corpo na listagem que usamos).
 * Cada item diz a finalidade, quando usar, quando NÃO usar, as variáveis, se o texto pode ser ajustado e — para AQUELA conversa — se está disponível agora (`disponibilidade`).
 *
 * A escolha é de quem lê o catálogo (o modelo de linguagem, pelo contexto). Os gatilhos antigos viram só uma DICA dentro do item; nada aqui decide por palavra-chave.
 * Nunca escreve de volta na Meta nem no cadastro.
 */
import { METADADOS_DOS_MODELOS, camposDoTexto } from './chatwoot-modelos.js';
import { nomeDoModeloNaMeta } from './chatwoot-unidades.js';
import { FINALIDADE_DA_REGUA, FINALIDADE_DOS_PADROES_DA_UNIDADE, ROTULO_DO_CAMPO, chaveDoNome } from './modelos-finalidades.js';

export type OrigemDoModelo = 'unidade' | 'regua' | 'meta';
/** `oficial` = WhatsApp Cloud (Meta): janela de 24 h, e fora dela só modelo aprovado. `nao-oficial` = o resto (Kommo, Evolution…): sem janela e SEM modelo da Meta. */
export type CanalDaConversa = 'oficial' | 'nao-oficial';

export const JANELA_DE_24H_MS = 24 * 3600_000;

export interface ItemDoCatalogo {
  /** estável: `unidade:<id da linha>`, `regua:<nome base>` ou `meta:<nome na Meta>` */
  id: string;
  origem: OrigemDoModelo;
  nome: string;
  /** o texto do modelo (vazio quando a Meta não devolveu o corpo) */
  texto: string;
  finalidade: string | null;
  quandoUsar: string | null;
  quandoNaoUsar: string | null;
  /** nem a coluna nem o mapa de padrões sabem para que serve: vai para a lista de pendências */
  semFinalidade: boolean;
  /** palavras que a clínica cadastrou como gatilho: SÓ uma dica, nunca o critério */
  gatilhos: string[];
  /** o que as variáveis {{…}} precisam ter (rótulo legível), na ordem de {{1}}, {{2}}… */
  variaveis: string[];
  /** `so-variaveis` = modelo da Meta (o texto aprovado não muda); `contexto` = a IA pode ajustar tom e dados do contexto, sem mudar a informação */
  ajuste: 'so-variaveis' | 'contexto';
  /** `ativo` (unidade) ou o status da Meta: APPROVED, PENDING, REJECTED, PAUSED…; `NAO_CRIADO` (texto proposto ainda sem modelo na Meta) e `DESCONHECIDO` (a Meta não foi consultada) */
  status: string;
  categoria: string | null;
  idioma: string | null;
  nomeNaMeta: string | null;
}

export interface ModeloDaUnidade {
  id: string;
  name: string;
  triggerKeywords: readonly string[];
  response: string;
  finalidade?: string | null;
  quandoUsar?: string | null;
  quandoNaoUsar?: string | null;
}

export interface StatusNaMeta {
  status: string;
  category?: string | null;
  language?: string | null;
}

export interface EntradaDoCatalogo {
  modelosDaUnidade: readonly ModeloDaUnidade[];
  /** os textos da régua da unidade (nome base → texto) e o prefixo dos nomes na Meta; ausente = unidade fora do CRM novo */
  regua?: { textos: Readonly<Record<string, string>>; prefixo: string | null; aindaNaoAprovados?: ReadonlySet<string> };
  /** o que a Meta respondeu, pelo NOME na Meta; ausente = não consultada (a régua fica «DESCONHECIDO» e indisponível) */
  statusNaMeta?: ReadonlyMap<string, StatusNaMeta>;
}

const preenchido = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null);

export function montarCatalogo(e: EntradaDoCatalogo): ItemDoCatalogo[] {
  const itens: ItemDoCatalogo[] = [];

  for (const m of e.modelosDaUnidade) {
    const padrao = FINALIDADE_DOS_PADROES_DA_UNIDADE[chaveDoNome(m.name)];
    const finalidade = preenchido(m.finalidade) ?? padrao?.finalidade ?? null;
    itens.push({
      id: `unidade:${m.id}`,
      origem: 'unidade',
      nome: m.name,
      texto: m.response,
      finalidade,
      quandoUsar: preenchido(m.quandoUsar) ?? padrao?.quandoUsar ?? null,
      quandoNaoUsar: preenchido(m.quandoNaoUsar) ?? padrao?.quandoNaoUsar ?? null,
      semFinalidade: finalidade === null,
      gatilhos: [...m.triggerKeywords],
      variaveis: [],
      ajuste: 'contexto',
      status: 'ativo',
      categoria: null,
      idioma: null,
      nomeNaMeta: null,
    });
  }

  const vistosNaMeta = new Set<string>();
  if (e.regua) {
    for (const [base, texto] of Object.entries(e.regua.textos)) {
      const nomeNaMeta = nomeDoModeloNaMeta(base, e.regua.prefixo);
      const naMeta = e.statusNaMeta?.get(nomeNaMeta);
      vistosNaMeta.add(nomeNaMeta);
      const f = FINALIDADE_DA_REGUA[base];
      itens.push({
        id: `regua:${base}`,
        origem: 'regua',
        nome: nomeNaMeta,
        texto,
        finalidade: f?.finalidade ?? null,
        quandoUsar: f?.quandoUsar ?? null,
        quandoNaoUsar: f?.quandoNaoUsar ?? null,
        semFinalidade: !f,
        gatilhos: [],
        variaveis: camposDoTexto(texto).map((c) => ROTULO_DO_CAMPO[c] ?? `campo ${c}`),
        ajuste: 'so-variaveis',
        status: naMeta?.status ?? (e.regua.aindaNaoAprovados?.has(base) ? 'NAO_CRIADO' : 'DESCONHECIDO'),
        categoria: naMeta?.category ?? METADADOS_DOS_MODELOS[base]?.categoria ?? null,
        idioma: naMeta?.language ?? null,
        nomeNaMeta,
      });
    }
  }
  for (const [nome, m] of e.statusNaMeta ?? []) {
    if (vistosNaMeta.has(nome)) continue;
    itens.push({
      id: `meta:${nome}`,
      origem: 'meta',
      nome,
      texto: '',
      finalidade: null,
      quandoUsar: null,
      quandoNaoUsar: null,
      semFinalidade: true,
      gatilhos: [],
      variaveis: [],
      ajuste: 'so-variaveis',
      status: m.status,
      categoria: m.category ?? null,
      idioma: m.language ?? null,
      nomeNaMeta: nome,
    });
  }
  return itens;
}

export interface ContextoDaConversa {
  canal: CanalDaConversa;
  /** até quando a janela de 24 h está aberta (último contato do paciente + 24 h); null = o paciente nunca falou ou não se sabe */
  janelaAteMs: number | null;
  agoraMs: number;
}

export const janelaDe24h = (ultimaMensagemDoPacienteMs: number | null): number | null => (ultimaMensagemDoPacienteMs == null ? null : ultimaMensagemDoPacienteMs + JANELA_DE_24H_MS);

export type Disponibilidade = { ok: true } | { ok: false; motivo: string };

/** O modelo pode ser usado AGORA, nesta conversa? Puro: o canal, o status e a janela decidem; palavra-chave nunca. */
export function disponibilidade(item: ItemDoCatalogo, c: ContextoDaConversa): Disponibilidade {
  if (item.origem === 'unidade') {
    if (!item.texto.trim()) return { ok: false, motivo: 'modelo sem texto' };
    if (c.canal === 'oficial' && !(c.janelaAteMs != null && c.agoraMs < c.janelaAteMs)) return { ok: false, motivo: 'janela de 24 h fechada: no WhatsApp oficial só vale modelo aprovado na Meta' };
    return { ok: true };
  }
  if (c.canal !== 'oficial') return { ok: false, motivo: 'modelo da Meta só sai pelo WhatsApp oficial' };
  if (item.status !== 'APPROVED') return { ok: false, motivo: `modelo ${item.status === 'DESCONHECIDO' ? 'sem status confirmado na Meta' : item.status === 'NAO_CRIADO' ? 'ainda não existe na Meta' : `não aprovado (${item.status})`}` };
  if (!item.texto.trim()) return { ok: false, motivo: 'corpo do modelo desconhecido' };
  return { ok: true };
}

export const disponiveisAgora = (catalogo: readonly ItemDoCatalogo[], c: ContextoDaConversa): ItemDoCatalogo[] => catalogo.filter((i) => disponibilidade(i, c).ok);

/** Nesta entrega a Sofia só ESCREVE a partir de modelo da unidade; o envio de modelo da Meta (variáveis validadas, janela, status) é a entrega B. */
export const aSofiaPodeUsar = (i: ItemDoCatalogo): boolean => i.origem === 'unidade';

/** A lista de pendências: o que ninguém sabe dizer para que serve. */
export const semFinalidade = (catalogo: readonly ItemDoCatalogo[]): ItemDoCatalogo[] => catalogo.filter((i) => i.semFinalidade);

const TEXTO_MAX = 1200;

/** O que a ferramenta devolve à IA: curto, com finalidade, quando usar e não usar, variáveis e o texto. Os gatilhos entram só como dica. */
export function paraConsulta(itens: readonly ItemDoCatalogo[]): string {
  if (itens.length === 0) return 'Nenhum modelo está disponível nesta conversa. Escreva a mensagem normalmente.';
  const linhas = itens.map((i) => {
    const cabeca = `[${i.id}] ${i.nome} — ${i.finalidade ?? 'SEM FINALIDADE CADASTRADA (decida só pelo texto)'}`;
    const quando = [i.quandoUsar ? `Use: ${i.quandoUsar}` : '', i.quandoNaoUsar ? `Não use: ${i.quandoNaoUsar}` : ''].filter(Boolean).join(' | ');
    const dica = i.gatilhos.length ? `Dica (palavras que a clínica ligou a ele; NÃO decidem sozinhas): ${i.gatilhos.join(', ')}` : '';
    const vars = i.variaveis.length ? `Variáveis: ${i.variaveis.join('; ')}` : '';
    const plano = i.texto.replace(/\s+/g, ' ').trim();
    const texto = `Texto: "${plano.slice(0, TEXTO_MAX)}${plano.length > TEXTO_MAX ? ' […texto cortado]' : ''}"`;
    return [cabeca, quando, dica, vars, texto].filter(Boolean).join('\n  ');
  });
  return (
    `Modelos disponíveis agora nesta conversa (${itens.length}). Escolha pelo CONTEXTO e pelo histórico, não por palavra.\n` +
    'Se um servir: use o texto dele, ajustando só o tom e os dados do contexto (nome do paciente, dia, hora), SEM mudar a informação nem a finalidade. ' +
    'Se nenhum servir, escreva a sua mensagem normalmente. Não diga ao paciente que está usando um modelo.\n\n' +
    linhas.join('\n\n')
  );
}
