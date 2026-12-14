/**
 * «Nome no contato» — a Sofia do CRM passa a gravar no CONTATO do Chatwoot o nome que o paciente disse (reclamação da Suzanne, 14/12/2026:
 * o paciente escreveu «me chamo …», a Sofia respondeu «Prazer, …!» e o contato continuou «.», o nome do perfil do WhatsApp).
 *
 * No Kommo quem grava é `atualizar_titulo_lead` + a rede de segurança do graph; no canal do CRM essa ferramenta não existe (de propósito,
 * ver `prompt-canal-crm-ferramentas.test.ts`). Aqui NÃO há ferramenta nova para o modelo: é uma rede de segurança DEPOIS do turno, em código,
 * que reaproveita a mesma prova do `name-capture.ts` (modo rígido). O modelo não decide nada e o prompt não muda.
 *
 * Só grava quando TODAS valem:
 *  - o nome de agora é PROVISÓRIO (`nomeProvisorio`): vazio, sem nenhuma letra («.», emoji, pontuação), o próprio telefone ou só números.
 *    Qualquer nome com letra é tratado como nome bom (de perfil ou digitado pela equipe) e NUNCA é sobrescrito;
 *  - o paciente DISSE o nome nas falas dele (`nomeQueOPacienteDisse`): padrão «me chamo / meu nome é / pode me chamar de» ou resposta curta a
 *    «como posso te chamar?», com primeiro nome conhecido. Nome citado junto de outra pessoa («é para a minha mãe, Maria»), identidade negada
 *    («não sou eu») ou dois nomes diferentes na mesma conversa: não grava (o erro cai sempre para o lado de não gravar);
 *  - o contato, relido na hora de gravar, AINDA é provisório (a equipe pode ter digitado o nome no meio do turno).
 *
 * Deixa nota privada «👤 Nome salvo: X (o paciente disse)». Chave `chatwoot-nome-no-contato` (CHATWOOT_NOME_NO_CONTATO_SLUGS) por unidade, NASCE
 * DESLIGADA; «só no papel» anota o que gravaria. Como a rede roda a cada turno, se algo de fora (o Evolution, com o pushName) trocar o nome bom por
 * um provisório, o turno seguinte o grava de novo; nome com letra que alguém ponha por cima nunca é tocado.
 */
import { askedForName, detectNameDisclosure, titleCaseName } from '../agent/name-capture.js';

export const ID_NOME_NO_CONTATO = 'chatwoot-nome-no-contato';

interface FalaDaConversa {
  role: 'user' | 'assistant';
  content: string;
  /** só o que o paciente DIGITOU (sem a leitura de foto/PDF colada); quando existe, é ele que vale */
  digitado?: string;
}

/**
 * O nome de agora do contato ainda é um «nome de enfeite» (de perfil) que a Sofia pode trocar? Vazio, sem nenhuma LETRA (`.`, `-`, emoji,
 * pontuação, só números) ou o próprio telefone. «Maria», «🙂 Ana», «Dr. José» (nome com letra) NÃO são provisórios: pode ser a equipe que digitou.
 */
export function nomeProvisorio(nome: string | null | undefined, telefone?: string | null): boolean {
  const n = (nome ?? '').trim();
  if (!n) return true;
  if (!/\p{L}/u.test(n)) return true;
  const digitos = n.replace(/\D/g, '');
  if (telefone) {
    const t = telefone.replace(/\D/g, '');
    if (t.length >= 8 && digitos.length >= 8 && (digitos === t || t.endsWith(digitos) || digitos.endsWith(t))) return true;
  }
  return false;
}

/** A fala fala de OUTRA pessoa («é para a minha mãe», «meu marido, João») ou nega a identidade («não sou eu»): o nome dela não é o do paciente. */
const OUTRA_PESSOA =
  /\b(?:minha|meu)\s+(?:m[ãa]e|m[ãa]ezinha|pai|esposa|mulher|marido|filh[oa]|av[óo]|av[ôo]|irm[ãa]o?|tia|tio|sogr[oa]|namorad[oa]|noiv[oa]|amig[oa]|cunhad[oa]|prim[oa]|neto|neta|patr[ãa]o|chefe|vizinh[oa])\b|\bn[ãa]o\s+(?:sou|[ée])\s+(?:eu|ele|ela|o\s+paciente|a\s+paciente)\b|\bn[ãa]o\s+sou\b|\bn[ãa]o\s+[ée]\s+(?:meu|o\s+meu)\s+nome\b|\b(?:[ée]|seria|ser[áa])\s+(?:para|pra|pro)\s+(?:a|o|minha|meu|uma|um|ele|ela)\b|\bfilh[oa]\s+d[aeo]s?\b|\bpara\s+(?:a\s+)?minha\b|\bsou\s+(?:a\s+|o\s+)?(?:filh[oa]|espos[ao]|marido|neto|neta|sobrinh[oa]|irm[ãa]o?|cuidador|cuidadora|acompanhante)\b/i;

/** Quem negou a identidade depois («não era esse o nome», «errei», «nome errado»). */
const CORRECAO = /\b(?:nome\s+errado|errei\s+o\s+nome|n[ãa]o\s+era\s+(?:esse|este)\s+(?:o\s+)?nome|n[ãa]o\s+[ée]\s+esse\s+(?:o\s+)?nome)\b/i;

const sem = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const primeiro = (nome: string): string => sem(nome.split(/\s+/)[0] ?? '');

/**
 * O nome que o PACIENTE disse nas falas dele, ou null. Lê só as falas `user`; a pergunta «como posso te chamar?» é a fala `assistant` logo antes.
 * Fala de outra pessoa/negação/correção invalida (ela e tudo o que veio antes dela na leitura: o nome dito antes de «não sou eu» não vale).
 * Dois primeiros nomes diferentes = ambíguo = null. Várias vezes o mesmo primeiro nome: vale o mais completo.
 */
export function nomeQueOPacienteDisse(falas: readonly FalaDaConversa[]): string | null {
  const achados: string[] = [];
  for (let i = 0; i < falas.length; i++) {
    const f = falas[i]!;
    if (f.role !== 'user') continue;
    const texto = (f.digitado ?? f.content ?? '').trim();
    if (!texto) continue;
    if (OUTRA_PESSOA.test(texto) || CORRECAO.test(texto)) {
      achados.length = 0; // «não sou eu, é minha mãe»: nada do que veio antes é do paciente
      continue;
    }
    // a pergunta é a última fala da clínica ANTES desta
    let pergunta: string | null = null;
    for (let j = i - 1; j >= 0; j--) {
      if (falas[j]!.role === 'assistant') {
        pergunta = falas[j]!.content;
        break;
      }
    }
    const nome = detectNameDisclosure(texto, { nameWasAsked: askedForName(pergunta), rigido: true });
    if (nome) achados.push(titleCaseName(nome));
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
