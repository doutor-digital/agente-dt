import type { BaseMessage } from '@langchain/core/messages';

import { textoDeConteudo } from './historico.js';

/**
 * Anonimização do que sai do `voltar-no-tempo` (relatório e caso dourado). Melhor esforço, em CÓDIGO (nenhuma IA lê a fala do paciente aqui):
 * telefone, CPF, e-mail, números longos (id, protocolo) e os NOMES que a própria conversa revelou (argumentos de ferramenta de cadastro
 * e "meu nome é …"). Não pega tudo — quem salva um caso dourado revisa o arquivo antes do commit.
 */

const CAMPOS_DE_NOME = new Set(['nome', 'name', 'nomecompleto', 'nome_completo', 'nomepaciente', 'nome_paciente', 'paciente', 'responsavel']);
/** Palavras que não são nome nem depois de «meu nome é». */
const NAO_E_NOME = new Set(['de', 'da', 'do', 'dos', 'das', 'e', 'a', 'o', 'um', 'uma', 'com', 'para', 'por', 'em', 'na', 'no', 'que', 'quero', 'preciso', 'gostaria', 'queria', 'sou', 'estou', 'tenho', 'vou']);
/** Palavra com inicial maiúscula que NÃO é nome de pessoa («Perfeito, Quarta-feira às 14h», «aqui é de Salto»). Comparada sem acento e sem caixa. */
const MAIUSCULA_QUE_NAO_E_NOME = new Set([
  'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'amanha', 'hoje', 'ontem', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio',
  'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro', 'pix', 'doutor', 'doutora', 'dr', 'dra', 'hernia', 'clinica', 'sofia',
  'obrigada', 'obrigado', 'certo', 'perfeito', 'combinado', 'pronto', 'beleza', 'claro', 'otimo', 'show', 'tudo', 'bem', 'bom', 'boa', 'dia', 'tarde', 'noite',
  'whatsapp', 'kommo', 'brasil', 'ok',
]);
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Todas as palavras do candidato são nome possível? Uma só palavra comum (dia da semana, «Pix»…) descarta o candidato inteiro. */
const ehNomeDePessoa = (candidato: string) =>
  candidato
    .split(/[\s-]+/)
    .filter((p) => p && !NAO_E_NOME.has(p.toLowerCase()))
    .every((p) => !MAIUSCULA_QUE_NAO_E_NOME.has(semAcento(p)));

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function juntar(nomes: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const bruto of nomes) {
    for (const parte of bruto.split(/\s+/)) {
      const p = parte.replace(/[^\p{L}'-]/gu, '');
      if (p.length >= 3 && !NAO_E_NOME.has(p.toLowerCase())) set.add(p);
    }
  }
  return [...set];
}

/** Saudação/interjeição que costuma vir antes do nome na fala da Sofia («Oi, Maria!», «Que bom, Maria de Lurdes!»). */
const ANTES_DO_NOME = /(?:^|\s)(?:oi|olá|ola|prazer|que bom|claro|perfeito|certo|entendi|ótimo|otimo|show|até logo|ate logo|até mais|ate mais|imagina|tudo bem|por nada|combinado|pronto|beleza|obrigada|obrigado|bom dia|boa tarde|boa noite|ei)$/i;
const NOME_DEPOIS_DA_VIRGULA = /([\p{L}]+(?:\s+[\p{L}]+)?),\s+(\p{Lu}[\p{L}'-]+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}[\p{L}'-]+){0,3})/gu;

/** Os nomes que a conversa mostrou: argumentos `nome` das ferramentas, «meu nome é / me chamo / aqui é a|o …» do paciente e o nome que a Sofia usa depois de uma saudação («Oi, Maria!»). */
export function nomesDaConversa(mensagens: BaseMessage[]): string[] {
  const achados: string[] = [];
  const varrer = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === 'string' && CAMPOS_DE_NOME.has(k.toLowerCase())) achados.push(x);
      else if (x && typeof x === 'object') varrer(x);
    }
  };
  for (const m of mensagens) {
    if (m.getType() === 'ai') for (const c of (m as { tool_calls?: Array<{ args?: unknown }> }).tool_calls ?? []) varrer(c.args);
    if (m.getType() === 'ai') {
      for (const x of textoDeConteudo(m.content).matchAll(NOME_DEPOIS_DA_VIRGULA)) if (ANTES_DO_NOME.test(x[1]) && ehNomeDePessoa(x[2])) achados.push(x[2]);
    }
    if (m.getType() === 'human') {
      const t = textoDeConteudo(m.content);
      // «meu nome é joão e quero…»: a 1ª palavra vale em qualquer caixa; as seguintes só com inicial maiúscula (não engole «e quero agendar»)
      const re1 = /(?:meu nome (?:é|e)|me chamo)\s+(\p{L}[\p{L}'-]+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}[\p{L}'-]+){0,2})/giu;
      // «aqui é a Maria»: exige o artigo e a inicial maiúscula («aqui é de Salto» e «aqui é Rio Verde» não são nome)
      const re2 = /aqui (?:é|e) (?:a|o) (\p{Lu}[\p{L}'-]+(?:\s+(?:d[aeo]s?\s+)?\p{Lu}[\p{L}'-]+){0,2})/gu;
      for (const x of t.matchAll(re1)) if (ehNomeDePessoa(x[1])) achados.push(x[1]);
      for (const x of t.matchAll(re2)) if (ehNomeDePessoa(x[1])) achados.push(x[1]);
    }
  }
  return juntar(achados);
}

/** Troca telefone, CPF, e-mail, número longo e os nomes dados por marcadores. Pura. */
export function anonimizar(texto: string, nomes: readonly string[] = []): string {
  let t = texto;
  t = t.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[EMAIL]');
  t = t.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]');
  t = t.replace(/(?<![\d/:])(?:\+?55\s?)?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}(?!\d)/g, '[TELEFONE]');
  t = t.replace(/(?<![\d/:.,])\d{7,}(?![\d/:])/g, '[NUMERO]');
  for (const n of nomes) {
    if (n.length < 3) continue;
    t = t.replace(new RegExp(`(?<![\\p{L}])${escapar(n)}(?![\\p{L}])`, 'giu'), '[NOME]');
  }
  return t;
}

/** O que é dado de identificação num objeto (args de ferramenta): anonimiza cada string, recursivo. */
export function anonimizarObjeto<T>(v: T, nomes: readonly string[]): T {
  if (typeof v === 'string') return anonimizar(v, nomes) as T;
  if (Array.isArray(v)) return v.map((x) => anonimizarObjeto(x, nomes)) as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, anonimizarObjeto(x, nomes)])) as T;
  }
  return v;
}
