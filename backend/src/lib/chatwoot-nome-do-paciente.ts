/**
 * «Nome no contato» — a Sofia do CRM passa a gravar no CONTATO do Chatwoot o nome que o paciente disse (reclamação da gestão, 14/12/2026:
 * o paciente escreveu «me chamo …», a Sofia respondeu «Prazer, …!» e o contato continuou «.», o nome do perfil do WhatsApp).
 *
 * No Kommo quem grava é `atualizar_titulo_lead` + a rede de segurança do graph; no canal do CRM essa ferramenta não existe (de propósito,
 * ver `prompt-canal-crm-ferramentas.test.ts`). Aqui NÃO há ferramenta nova para o modelo: é uma rede de segurança DEPOIS do turno, em código,
 * que reaproveita a mesma prova do `name-capture.ts` (modo rígido). O modelo não decide nada e o prompt não muda.
 *
 * Só grava quando TODAS valem:
 *  - o nome de agora é PROVISÓRIO (`nomeProvisorio`, em `chatwoot-nome-formato.ts`): vazio ou sem nenhuma LETRA («.», emoji, pontuação, o telefone, só números),
 *    «Lead 01», «Paciente WhatsApp (final 1234)», placeholder solto, ou nome com o sufixo de data de entrada do lead («Maria 16/12/26» — 17/12/2026: com a regra antiga, só
 *    «sem letra», zero nomes gravados em 30 dias). Os outros, com letra (de perfil ou digitados pela equipe, mesmo CAIXA ALTA ou com telefone junto), são nome bom e NUNCA são sobrescritos;
 *  - o nome gravado sai normalizado (Title Case pt-BR, «de/da/do/dos/das» em minúsculo, um espaço só, sem a data) e nunca encolhe um nome mais completo que o de agora (`nomeParaGravar`);
 *  - o paciente DISSE o nome nas falas dele (`nomeQueOPacienteDisse`): padrão «me chamo / meu nome é / pode me chamar de» ou resposta curta a
 *    «como posso te chamar?», com primeiro nome conhecido. Nome citado junto de outra pessoa («é para a minha mãe, Maria»), identidade negada
 *    («não sou eu») ou dois nomes diferentes na mesma conversa: não grava (o erro cai sempre para o lado de não gravar);
 *  - o contato, relido na hora de gravar, AINDA é provisório (a equipe pode ter digitado o nome no meio do turno).
 *
 * Deixa nota privada «👤 Nome salvo: X (o paciente disse)». Chave `chatwoot-nome-no-contato` (CHATWOOT_NOME_NO_CONTATO_SLUGS) por unidade, NASCE
 * DESLIGADA; «só no papel» anota o que gravaria. Como a rede roda a cada turno, se algo de fora (o Evolution, com o pushName) trocar o nome bom por
 * um provisório, o turno seguinte o grava de novo; nome com letra que alguém ponha por cima nunca é tocado.
 */
import { detectNameDisclosure, looksLikeName, LUGARES, nomeCorroborado, titleCaseName } from '../agent/name-capture.js';
import { ehNomeProvisorio, nomeParaGravar } from './chatwoot-nome-formato.js';

export const ID_NOME_NO_CONTATO = 'chatwoot-nome-no-contato';

interface FalaDaConversa {
  role: 'user' | 'assistant';
  content: string;
  /** só o que o paciente DIGITOU (sem a leitura de foto/PDF colada); quando existe, é ele que vale */
  digitado?: string;
}

/**
 * O nome de agora do contato ainda é um «nome de enfeite» que a Sofia pode trocar? Vazio, sem letra, «Lead NN», «Paciente WhatsApp (final …)», placeholder ou
 * com o sufixo de data de entrada (ver `ehNomeProvisorio`). Qualquer outro nome com letra — «Maria», «🙂 Ana», «Dr. José», «Maria 9499…», «JOSÉ  SOUZA» — é nome bom
 * (pode ser a equipe que digitou) e NUNCA é sobrescrito. O segundo parâmetro fica só por compatibilidade.
 */
export function nomeProvisorio(nome: string | null | undefined, _telefone?: string | null): boolean {
  return ehNomeProvisorio(nome);
}

// `\b` não separa letra acentuada em JS («irmã», «avó»): fronteira própria, com a flag u.
const ANTES = '(?<![\\p{L}\\p{N}_])';
const DEPOIS = '(?![\\p{L}\\p{N}_])';
const fr = (corpo: string): string => `${ANTES}(?:${corpo})${DEPOIS}`;
const PARENTES =
  'm[ãa]e|m[ãa]ezinha|pai|painho|m[ãa]inha|esposa|esposo|mulher|marido|companheir[oa]|filh[oa]|av[óo]|av[ôo]|v[óo]|v[ôo]|irm[ãa]o?|tia|tio|sogr[oa]|genro|nora|namorad[oa]|noiv[oa]|amig[oa]|cunhad[oa]|prim[oa]|neto|neta|sobrinh[oa]|bisav[óo]|bisav[ôo]|bisneto|bisneta|papai|mam[ãa]e|mainha|vov[óo]|vov[ôo]|titia|titio|padrinho|madrinha|padrasto|madrasta|entead[oa]|patr[ãa]o|patroa|chefe|vizinh[oa]|colega|cuidador[a]?|acompanhante|conhecid[oa]|parente';

/** A fala fala de OUTRA pessoa («é para a minha mãe», «meu esposo, João», «o nome dela é…») ou nega a identidade («não sou eu»): o nome que vier junto não é o do paciente. */
const OUTRA_PESSOA = new RegExp(
  [
    fr(`(?:minha|meu|minhas|meus)\\s+(?:${PARENTES})`),
    fr('n[ãa]o\\s+(?:sou|[ée])\\s+(?:eu|ele|ela|o\\s+paciente|a\\s+paciente)'),
    fr('n[ãa]o\\s+sou'),
    fr('n[ãa]o\\s+[ée]\\s+(?:o\\s+)?meu\\s+nome'),
    fr('(?:[ée]|seria|ser[áa]|vai\\s+ser)\\s+(?:para|pra|pro|p\\/)\\s+(?:a|o|minha|meu|uma|um|ele|ela|eles|elas|outra|outro)'),
    fr('(?:para|pra|pro|p\\/)\\s+(?:ele|ela|eles|elas)'),
    // «pra uma amiga», «pro papai», «para o seu José», «pra dona Maria», «consulta pra mãe»: com ou sem artigo, sem exigir «é» nem «minha/meu»
    fr(`(?:para|pra|pro|p\\/)\\s+(?:(?:a|o|as|os|uma|um|minha|meu|sua|seu|dona)\\s+)?(?:${PARENTES})`),
    fr('(?:para|pra|pro|p\\/)\\s+(?:o\\s+|a\\s+)?(?:seu|sua|dona|dom)\\s+\\p{L}+'),
    fr('esse\\s+[ée]\\s+o\\s+nome\\s+d[aeo]'),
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
const PERGUNTA_DE_TERCEIRO = new RegExp(fr('de\\s+quem|dela|dele|d[oa]\\s+paciente|paciente|pessoa\\s+que|ser[áa]\\s+atendid|atendid[oa]|quem\\s+vai|quem\\s+ir[áa]|d[ao]\\s+pessoa|desta\\s+pessoa|do\\s+seu\\s+(?:familiar|filho|marido|pai)|da\\s+sua\\s+(?:familiar|filha|esposa|m[ãa]e)'), 'iu');

const sem = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const primeiro = (nome: string): string => sem(nome.split(/\s+/)[0] ?? '');

/** A pergunta da clínica é pelo nome do PRÓPRIO contato («como posso te chamar?», «seu nome»), e não «dela», «do paciente», «de quem vai se consultar»? */
const PERGUNTA_DO_CONTATO = new RegExp(
  [
    fr('como\\s+(?:posso|devo|eu\\s+posso|vou)\\s+te\\s+chamar'),
    fr('como\\s+(?:voc[êe]|vc|o\\s+senhor|a\\s+senhora)\\s+(?:se\\s+)?chama'),
    fr('com\\s+quem\\s+(?:eu\\s+)?(?:falo|estou\\s+falando|to\\s+falando)'),
    fr('(?:qual\\s+(?:[ée]\\s+)?)?(?:o\\s+)?seu\\s+(?:primeiro\\s+)?nome(?!\\s+completo)'),
  ].join('|'),
  'iu',
);
function perguntaDoNomeDoContato(fala: string): boolean {
  // «nome completo?» sozinho NÃO conta: costuma ser o do paciente da consulta
  return PERGUNTA_DO_CONTATO.test(fala) && !PERGUNTA_DE_TERCEIRO.test(fala);
}

/** Palavras que NÃO são nome de gente (no ramo «só o nome» do segundo caminho): lugar, convênio, rede social, doença, serviço, profissão, tempo e apelido. */
const NAO_E_NOME = new Set(
  (
    'unimed hapvida bradesco amil sulamerica cassi particular plano planos convenio convenios sus ' +
    'instagram facebook whatsapp zap tiktok youtube google anuncio anuncios ' +
    'escoliose artrose hernia ciatico ciatica fibromialgia tendinite osteoporose lombalgia cervicalgia protrusao reumatismo dor dores ' +
    'pilates fisioterapia rpg acupuntura massagem consulta tratamento exame exames ressonancia informacao informacoes valor valores preco precos horario horarios endereco agendamento agenda atendimento urgente urgencia orcamento duvida pagamento pix boleto cartao ' +
    'fisioterapeuta medico medica doutor doutora dr dra enfermeiro enfermeira professor professora advogado advogada motorista pedreiro ' +
    'amanha cedo cedinho hoje manha tarde noite segunda terca quarta quinta sexta sabado domingo ' +
    'gordinho gordinha nega neguinho neguinha baixinho baixinha magrinho magrinha careca mano mana amor querido querida bebe princesa lindo linda moreno morena loiro loira tio tia vo vovo chefe patrao ' +
    'obrigado obrigada ok sim nao'
  ).split(' '),
);
const SUFIXO_DE_COISA = /(?:cao|coes|mento|mentos|dade|dades|logia|algia|ismo)$/;
function palavraDeCoisa(nome: string): boolean {
  return sem(nome)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .some((w) => NAO_E_NOME.has(w) || LUGARES.has(w) || SUFIXO_DE_COISA.test(w));
}

/** A resposta da clínica trata a pessoa DIRETAMENTE pelo nome («Prazer, X», «Oi, X», «Olá, X», «Obrigada, X», «Bem-vindo, X»…)? «X,» solto no começo, «A Dra. X…» e «o X atende» não. */
function tratouPeloNome(resposta: string, primeiroNome: string): boolean {
  const r = sem(resposta).replace(/^[^a-z]+/, '').slice(0, 140);
  const saudacao = '(?:oii*|ola|prazer(?:\\s+em\\s+(?:te\\s+)?conhecer)?|muito\\s+prazer|obrigad[oa]|bem[- ]vind[oa])';
  return new RegExp(`^${saudacao}[\\s,!.:…-]{1,4}${primeiroNome}(?![a-z0-9])`).test(r);
}

/**
 * SEGUNDO CAMINHO DE PROVA (nome fora da lista de primeiros nomes — nome brasileiro incomum é regra, não exceção): só vale quando as TRÊS coisas
 * acontecem juntas — (1) a clínica perguntou o nome do próprio contato, (2) a fala seguinte do paciente é «me chamo X» / «meu nome é X» ou SÓ o nome
 * (1 a 4 palavras, só letras, passando na lista de bloqueio do name-capture), sem negação, parente nem terceira pessoa (quem chama já filtrou), e
 * (3) a PRÓPRIA clínica, na resposta seguinte, tratou a pessoa por esse nome («Prazer, X!»): ela não diria «Prazer, Complicado». Devolve o nome ou null.
 */
function nomePeloTrio(texto: string, respostaSeguinte: string | null): string | null {
  if (!respostaSeguinte) return null;
  let nome: string | null = FORTE.test(texto) ? detectNameDisclosure(texto, { nameWasAsked: true, rigido: true }) : null;
  if (!nome) {
    // «só o nome»: nada além de 1 a 4 palavras de letras (emoji e pontuação final saem)
    if (texto.includes('?') || /\d/.test(texto)) return null;
    if (/\p{L}\s+(?:e|ou)\s+\p{L}/iu.test(texto)) return null; // «Ana e Pedro»: duas pessoas
    const limpo = texto.replace(/[^\p{L}\p{M}'\-\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const palavras = limpo.split(' ');
    if (!limpo || palavras.length > 4 || !palavras.every((w) => /^\p{L}[\p{L}\p{M}'\-]*$/u.test(w))) return null;
    nome = limpo;
  }
  if (!nome || !looksLikeName(nome, true) || palavraDeCoisa(nome)) return null;
  // (3) a clínica tratou a pessoa DIRETAMENTE por esse nome (o primeiro nome, palavra inteira, logo depois de uma saudação)
  const primeiroNome = primeiro(nome).replace(/[^a-z0-9]/g, '');
  if (primeiroNome.length < 3 || !tratouPeloNome(respostaSeguinte, primeiroNome)) return null;
  return titleCaseName(nome);
}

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
    // «Ana e Pedro» como resposta: duas pessoas, não grava nenhuma
    if (!forte && /\p{L}\s+(?:e|ou|&)\s+\p{Lu}/u.test(texto)) continue;
    // a última fala da clínica ANTES desta e a primeira DEPOIS dela (para o segundo caminho de prova)
    let antes: string | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (falas[j]!.role === 'assistant') {
        antes = falas[j]!.content;
        break;
      }
    }
    const depois = falas.slice(i + 1).find((x) => x.role === 'assistant')?.content ?? null;
    let perguntou = false;
    if (!citouOutraPessoa && !forte) {
      // a pergunta é a última fala da clínica ANTES desta
      for (let j = i - 1; j >= 0; j--) {
        if (falas[j]!.role === 'assistant') {
          perguntou = perguntaDoNomeDoContato(falas[j]!.content);
          break;
        }
      }
    }
    const nome = !forte && !perguntou ? null : detectNameDisclosure(texto, { nameWasAsked: perguntou, rigido: true });
    if (nome && nomeCorroborado(nome)) {
      achados.push(titleCaseName(nome));
      continue;
    }
    // nome fora da lista: só pelo trio (pergunta do contato + «me chamo X»/o nome + a clínica o chamou por ele). Depois de citar outra pessoa só «me chamo»/«meu nome é».
    if (antes && perguntaDoNomeDoContato(antes) && (forte || !citouOutraPessoa)) {
      const pelo = nomePeloTrio(texto, depois);
      if (pelo) achados.push(pelo);
    }
  }
  if (achados.length === 0) return null;
  const primeiros = new Set(achados.map(primeiro));
  if (primeiros.size > 1) return null;
  return achados.reduce((a, b) => (b.split(/\s+/).length > a.split(/\s+/).length ? b : a));
}

export type DecisaoDoNome = { grava: true; nome: string } | { grava: false; motivo: 'nome-bom' | 'sem-contato' | 'sem-prova' };

/** A decisão toda, pura: o que a conversa pede para o contato de agora. */
export function decidirNomeDoContato(a: { nomeAtual: string | null | undefined; telefone?: string | null; contatoId?: number | null; falas: readonly FalaDaConversa[]; /** o que a clínica acabou de responder neste turno (ainda não está em `falas`): é a 3ª prova do segundo caminho */ respostaAtual?: string | null }): DecisaoDoNome {
  if (!nomeProvisorio(a.nomeAtual, a.telefone)) return { grava: false, motivo: 'nome-bom' };
  if (!a.contatoId || a.contatoId <= 0) return { grava: false, motivo: 'sem-contato' };
  const falas = a.respostaAtual?.trim() ? [...a.falas, { role: 'assistant' as const, content: a.respostaAtual }] : a.falas;
  const nome = nomeQueOPacienteDisse(falas);
  return nome ? { grava: true, nome: nomeParaGravar(a.nomeAtual, nome) } : { grava: false, motivo: 'sem-prova' };
}

export const NOTA_DO_NOME = (nome: string): string => `👤 Nome salvo: ${nome} (o paciente disse)`;
/** quem escreve é outra pessoa (mãe, filho, esposa…): o contato NÃO recebe o nome do paciente (a régua o chamaria pelo nome errado); só esta nota privada registra, para a equipe decidir. */
export const NOTA_DO_NOME_DE_OUTRA_PESSOA = (nome: string): string => `👤 O paciente se chama ${nome} (quem escreve é outra pessoa). Não salvei no contato; confira.`;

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
