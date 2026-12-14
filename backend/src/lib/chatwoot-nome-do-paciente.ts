/**
 * «Nome no contato» — a Sofia do CRM passa a gravar no CONTATO do Chatwoot o nome que o paciente disse (reclamação da Suzanne, 14/12/2026:
 * o paciente escreveu «me chamo …», a Sofia respondeu «Prazer, …!» e o contato continuou «.», o nome do perfil do WhatsApp).
 *
 * No Kommo quem grava é `atualizar_titulo_lead` + a rede de segurança do graph; no canal do CRM essa ferramenta não existe (de propósito,
 * ver `prompt-canal-crm-ferramentas.test.ts`). Aqui NÃO há ferramenta nova para o modelo: é uma rede de segurança DEPOIS do turno, em código,
 * que reaproveita a mesma prova do `name-capture.ts` (modo rígido). O modelo não decide nada e o prompt não muda.
 *
 * Só grava quando TODAS valem:
 *  - o nome de agora é PROVISÓRIO (`nomeProvisorio`): vazio ou sem nenhuma LETRA («.», emoji, pontuação, o telefone, só números).
 *    Qualquer nome com letra é tratado como nome bom (de perfil ou digitado pela equipe, mesmo com telefone junto) e NUNCA é sobrescrito;
 *  - o paciente DISSE o nome nas falas dele (`nomeQueOPacienteDisse`): padrão «me chamo / meu nome é / pode me chamar de» ou resposta curta a
 *    «como posso te chamar?», com primeiro nome conhecido. Nome citado junto de outra pessoa («é para a minha mãe, Maria»), identidade negada
 *    («não sou eu») ou dois nomes diferentes na mesma conversa: não grava (o erro cai sempre para o lado de não gravar);
 *  - o contato, relido na hora de gravar, AINDA é provisório (a equipe pode ter digitado o nome no meio do turno).
 *
 * Deixa nota privada «👤 Nome salvo: X (o paciente disse)». Chave `chatwoot-nome-no-contato` (CHATWOOT_NOME_NO_CONTATO_SLUGS) por unidade, NASCE
 * DESLIGADA; «só no papel» anota o que gravaria. Como a rede roda a cada turno, se algo de fora (o Evolution, com o pushName) trocar o nome bom por
 * um provisório, o turno seguinte o grava de novo; nome com letra que alguém ponha por cima nunca é tocado.
 */
import { askedForName, detectNameDisclosure, nomeCorroborado, titleCaseName } from '../agent/name-capture.js';

export const ID_NOME_NO_CONTATO = 'chatwoot-nome-no-contato';

interface FalaDaConversa {
  role: 'user' | 'assistant';
  content: string;
  /** só o que o paciente DIGITOU (sem a leitura de foto/PDF colada); quando existe, é ele que vale */
  digitado?: string;
}

/**
 * O nome de agora do contato ainda é um «nome de enfeite» (de perfil) que a Sofia pode trocar? SÓ quando está vazio ou NÃO tem nenhuma LETRA
 * (`.`, `-`, emoji, pontuação, o telefone, só números). Qualquer nome com letra — «Maria», «🙂 Ana», «Dr. José», «Maria 9499…» — é nome bom
 * (pode ser a equipe que digitou) e NUNCA é sobrescrito. O segundo parâmetro fica só por compatibilidade: telefone com letra junto não é provisório.
 */
export function nomeProvisorio(nome: string | null | undefined, _telefone?: string | null): boolean {
  const n = (nome ?? '').trim();
  return !n || !/\p{L}/u.test(n);
}

// `\b` não separa letra acentuada em JS («irmã», «avó»): fronteira própria, com a flag u.
const ANTES = '(?<![\\p{L}\\p{N}_])';
const DEPOIS = '(?![\\p{L}\\p{N}_])';
const fr = (corpo: string): string => `${ANTES}(?:${corpo})${DEPOIS}`;
const PARENTES =
  'm[ãa]e|m[ãa]ezinha|pai|painho|m[ãa]inha|esposa|esposo|mulher|marido|companheir[oa]|filh[oa]|av[óo]|av[ôo]|v[óo]|v[ôo]|irm[ãa]o?|tia|tio|sogr[oa]|genro|nora|namorad[oa]|noiv[oa]|amig[oa]|cunhad[oa]|prim[oa]|neto|neta|sobrinh[oa]|padrinho|madrinha|padrasto|madrasta|entead[oa]|patr[ãa]o|patroa|chefe|vizinh[oa]|colega|cuidador[a]?|acompanhante|conhecid[oa]|parente';

/** A fala fala de OUTRA pessoa («é para a minha mãe», «meu esposo, João», «o nome dela é…») ou nega a identidade («não sou eu»): o nome que vier junto não é o do paciente. */
const OUTRA_PESSOA = new RegExp(
  [
    fr(`(?:minha|meu|minhas|meus)\\s+(?:${PARENTES})`),
    fr('n[ãa]o\\s+(?:sou|[ée])\\s+(?:eu|ele|ela|o\\s+paciente|a\\s+paciente)'),
    fr('n[ãa]o\\s+sou'),
    fr('n[ãa]o\\s+[ée]\\s+(?:o\\s+)?meu\\s+nome'),
    fr('(?:[ée]|seria|ser[áa]|vai\\s+ser)\\s+(?:para|pra|pro)\\s+(?:a|o|minha|meu|uma|um|ele|ela|eles|elas|outra|outro)'),
    fr('(?:para|pra|pro)\\s+(?:ele|ela|eles|elas)'),
    fr('nome\\s+d(?:ela|ele|a\\s+paciente|o\\s+paciente|a\\s+pessoa)'),
    fr('(?:ela|ele)\\s+(?:se\\s+chama|chama)'),
    fr('filh[oa]\\s+d[aeo]s?'),
    fr(`sou\\s+(?:a\\s+|o\\s+)?(?:${PARENTES})`),
  ].join('|'),
  'iu',
);

/** Quem negou ou corrigiu o nome («não me chamo Maria», «meu nome não é Carlos», «errei o nome», «o que me chamo atenção»). */
const NEGACAO = new RegExp(
  [
    fr('n[ãa]o\\s+me\\s+chamo'),
    fr('meu\\s+nome\\s+n[ãa]o'),
    fr('n[ãa]o\\s+[ée]\\s+(?:o\\s+)?(?:meu\\s+)?nome'),
    fr('nome\\s+errado'),
    fr('errei\\s+o\\s+nome'),
    fr('n[ãa]o\\s+era\\s+(?:esse|este)\\s+(?:o\\s+)?nome'),
    fr('chamo\\s+aten[çc]'),
  ].join('|'),
  'iu',
);

/** Só estes padrões FORTES valem sem a pergunta do nome: «me chamo X», «meu nome é X», «meu nome completo é X». («pode me chamar de», «sou X», «aqui é X»: apelido ou ambíguo — não.) */
const FORTE = new RegExp(`${fr('me\\s+chamo')}|${fr('meu\\s+nome(?:\\s+completo)?\\s+(?:é|eh|e)')}`, 'iu');

/** A pergunta da clínica é sobre o nome DE QUEM ESTÁ CONVERSANDO? «Nome dela», «do paciente», «de quem vai se consultar» não são. */
const PERGUNTA_DE_TERCEIRO = new RegExp(fr('dela|dele|d[oa]\\s+paciente|paciente|quem\\s+vai|quem\\s+ir[áa]|d[ao]\\s+pessoa|desta\\s+pessoa|do\\s+seu\\s+(?:familiar|filho|marido|pai)|da\\s+sua\\s+(?:familiar|filha|esposa|m[ãa]e)'), 'iu');

const sem = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const primeiro = (nome: string): string => sem(nome.split(/\s+/)[0] ?? '');

/**
 * O nome que o PACIENTE disse nas falas dele, ou null. Lê só as falas `user`.
 *  - Vale: «me chamo X» / «meu nome é X» (sempre), ou a resposta curta a uma pergunta da clínica pelo nome DELE (não «dela», «do paciente», «de quem vai»).
 *  - O nome precisa de PROVA (`nomeCorroborado`: primeiro nome conhecido), também nos padrões fortes: «meu nome é complicado», «me chamo filho de Deus» não passam.
 *  - Negação («não me chamo», «meu nome não é», «errei o nome») e fala de outra pessoa invalidam a fala e tudo o que veio antes dela.
 *  - Depois que o paciente citou OUTRA pessoa, só vale o que ele disser depois com «me chamo» / «meu nome é»: resposta curta não conta mais.
 *  - Dois primeiros nomes diferentes = ambíguo = null. Na dúvida, não grava.
 */
export function nomeQueOPacienteDisse(falas: readonly FalaDaConversa[]): string | null {
  const achados: string[] = [];
  let citouOutraPessoa = false;
  for (let i = 0; i < falas.length; i++) {
    const f = falas[i]!;
    if (f.role !== 'user') continue;
    const texto = (f.digitado ?? f.content ?? '').trim();
    if (!texto) continue;
    if (OUTRA_PESSOA.test(texto) || NEGACAO.test(texto)) {
      achados.length = 0; // «não sou eu, é minha mãe»: nada do que veio antes é do paciente
      citouOutraPessoa = true;
      continue;
    }
    const forte = FORTE.test(texto);
    let perguntou = false;
    if (!citouOutraPessoa && !forte) {
      // a pergunta é a última fala da clínica ANTES desta
      for (let j = i - 1; j >= 0; j--) {
        if (falas[j]!.role === 'assistant') {
          perguntou = askedForName(falas[j]!.content) && !PERGUNTA_DE_TERCEIRO.test(falas[j]!.content);
          break;
        }
      }
    }
    if (!forte && !perguntou) continue;
    const nome = detectNameDisclosure(texto, { nameWasAsked: perguntou, rigido: true });
    if (nome && nomeCorroborado(nome)) achados.push(titleCaseName(nome));
  }
  if (achados.length === 0) return null;
  const primeiros = new Set(achados.map(primeiro));
  if (primeiros.size > 1) return null;
  return achados.reduce((a, b) => (b.split(/\s+/).length > a.split(/\s+/).length ? b : a));
}

export type DecisaoDoNome = { grava: true; nome: string } | { grava: false; motivo: 'nome-bom' | 'sem-contato' | 'sem-prova' };

/** A decisão toda, pura: o que a conversa pede para o contato de agora. */
export function decidirNomeDoContato(a: { nomeAtual: string | null | undefined; telefone?: string | null; contatoId?: number | null; falas: readonly FalaDaConversa[] }): DecisaoDoNome {
  if (!nomeProvisorio(a.nomeAtual, a.telefone)) return { grava: false, motivo: 'nome-bom' };
  if (!a.contatoId || a.contatoId <= 0) return { grava: false, motivo: 'sem-contato' };
  const nome = nomeQueOPacienteDisse(a.falas);
  return nome ? { grava: true, nome } : { grava: false, motivo: 'sem-prova' };
}

export const NOTA_DO_NOME = (nome: string): string => `👤 Nome salvo: ${nome} (o paciente disse)`;

/**
 * Controle de regravação (a conversa e o nome): a nota sai UMA vez por conversa e nome, e depois de 2 gravações do mesmo nome na mesma conversa a rede PARA
 * (algo de fora está trocando o nome: o Evolution com o pushName, ou a equipe). Em memória, por processo: o pior caso de um reinício é gravar mais uma vez.
 */
export const LIMITE_DE_GRAVACOES = 2;
export interface ControleDoNome {
  gravacoes: Map<string, number>;
}
export const novoControleDoNome = (): ControleDoNome => ({ gravacoes: new Map() });
const chaveDoControle = (conversa: number, nome: string): string => `${conversa}:${sem(nome)}`;
export function podeGravarONome(c: ControleDoNome, conversa: number, nome: string): boolean {
  return (c.gravacoes.get(chaveDoControle(conversa, nome)) ?? 0) < LIMITE_DE_GRAVACOES;
}
/** Anota uma gravação; devolve se é a PRIMEIRA (só ela deixa nota privada). */
export function anotarGravacaoDoNome(c: ControleDoNome, conversa: number, nome: string): boolean {
  const k = chaveDoControle(conversa, nome);
  const n = (c.gravacoes.get(k) ?? 0) + 1;
  c.gravacoes.set(k, n);
  if (c.gravacoes.size > 20_000) c.gravacoes.delete(c.gravacoes.keys().next().value as string);
  return n === 1;
}
