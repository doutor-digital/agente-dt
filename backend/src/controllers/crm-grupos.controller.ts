/**
 * «Grupos» do WhatsApp não oficial no CRM (Chatwoot «Doutor Digital Atende»): as rotas. As regras moram em `lib/crm-grupos-*.ts`. Todas levam `?conta=<id>` e o login do Chatwoot de quem usa
 * (X-CW-Token/Client/Uid), exceto `/arquivo`, que vale por endereço assinado (as tags `<img>`/`<audio>` não levam cabeçalho):
 *   GET  /api/public/grupos                lista só dos grupos ESCOLHIDOS: nome, foto, última mensagem, não lidas
 *   GET  /api/public/grupos/mensagens      ?grupo=<jid>[&antes=<ISO>|&depois=<ISO>][&limite=]  as mensagens, com quem escreveu e a foto
 *   GET  /api/public/grupos/nao-lidas      só o total (a bolinha do ícone «Grupos»)
 *   POST /api/public/grupos/lida           { grupo }   marca como lido PARA ESTA PESSOA
 *   POST /api/public/grupos/enviar         { grupo, texto }   a resposta da equipe, pelo número não oficial (Evolution)
 *   GET  /api/public/grupos/disponiveis    SÓ A GESTÃO: os grupos do número, com o liga/desliga de cada um
 *   POST /api/public/grupos/escolher       SÓ A GESTÃO: { jid, ligado }
 *   GET  /api/public/grupos-arquivo        foto ou arquivo, por endereço assinado
 *
 * SEGURANÇA
 *  - Chave `chatwoot-grupos` por unidade, desligada por padrão: 404 «desligado» em tudo. A unidade sai da CONTA do login, no servidor (nunca do pedido); conta com duas unidades ligadas = 409.
 *  - Qualquer pessoa da conta lê e responde os grupos escolhidos; ESCOLHER é só da gestão (administradora da conta ou gestor da lista), conferido em cada pedido (403).
 *  - Grupo que não está escolhido nunca é lido, mostrado nem recebe mensagem (404), mesmo com o jid certo. O jid do pedido só vale se estiver na lista do próprio banco desta unidade.
 *  - ENVIAR sempre vai ao jid do grupo escolhido (nunca a número solto), uma pessoa logada por vez, com teto (20/min por pessoa, 60/min por conta) e o mesmo texto repetido em 8 s conta como um só.
 *    Nenhuma outra rota manda mensagem; nenhum robô chama estas rotas.
 *  - Texto de mensagem, nome de quem escreveu e nome de grupo vão ao navegador como DADO (a página os põe com textContent). Nada disso vai a log: só contagens e ids de conta/unidade.
 */
import type { Request, Response } from 'express';
import { logger } from '../lib/logger.js';
import { unidadesDaContaDoChatwoot } from '../mcp-remoto/chatwoot.js';
import { podeVerGestaoNaConta } from '../lib/chatwoot-sessao.js';
import { gruposLigadoNaUnidade, evolutionDaUnidade, type EvolutionDosGrupos } from '../lib/crm-grupos-chave.js';
import { bancoDosGrupos, type BancoDosGrupos, type MensagemGravada } from '../lib/crm-grupos-banco.js';
import { clienteDaEvolution, ErroDaEvolution, type ClienteDaEvolution, type GrupoDaEvolution } from '../lib/crm-grupos-evolution.js';
import { comMencoes, ehJidDeGrupo, previaDaMensagem } from '../lib/crm-grupos-mensagem.js';
import { caminhoDoArquivo, conferirArquivo } from '../lib/crm-grupos-url.js';
import { gruposLigados } from '../lib/crm-grupos-entrada.js';
import { importarGrupo, type ResultadoDaImportacao } from '../lib/crm-grupos-importar.js';
import { pedirFotoDoGrupo } from '../lib/crm-grupos-fotos.js';
import { sessaoDaAtendente } from './funil.controller.js';
import { leituraComLogin } from './assistente.controller.js';
import { caixasDaUnidadeNoCrm, conferirCaixas, _esquecerCaixasDasPessoas } from '../lib/chatwoot-caixas-da-pessoa.js';

/** O mundo de fora (banco, Evolution, relógio, importação), numa porta que o teste troca. */
export const portas: {
  banco: BancoDosGrupos;
  evolution: (cfg: EvolutionDosGrupos) => ClienteDaEvolution;
  agora: () => number;
  importar: (o: { conta: number; unidade: string; jid: string }, evolution: ClienteDaEvolution) => Promise<ResultadoDaImportacao>;
  pedirFoto: (conta: number, unidade: string, chave: string) => void;
  /** as caixas que a PESSOA atende (GET /inboxes com o login dela; administrador vê todas) */
  caixasDaPessoa: (a: NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>) => Promise<number[]>;
} = {
  banco: bancoDosGrupos,
  evolution: (cfg) => clienteDaEvolution(cfg),
  agora: () => Date.now(),
  importar: (o, evolution) => importarGrupo(o, { banco: portas.banco, evolution, agora: portas.agora, pedirFoto: portas.pedirFoto }),
  pedirFoto: pedirFotoDoGrupo,
  caixasDaPessoa: (a) => leituraComLogin(a.c, a.sessao).caixas(),
};

export const LIMITE_DE_ARQUIVO = 16 * 1024 * 1024;
export const MAX_TEXTO_ENVIADO = 4000;
const MAX_ESCOLHIDOS = 60;
const TETO_PESSOA = 20;
const TETO_CONTA = 60;
const REPETIDA_MS = 8_000;
const DISPONIVEIS_VALE_MS = 60_000;
const NAO_LIDAS_VALE_MS = 8_000;
const DOWNLOADS_POR_MINUTO = 40;
const DOWNLOADS_AO_MESMO_TEMPO = 2;

// ── memórias pequenas (todas limitadas) ──────────────────────────────────────────────────────────

const tetos = new Map<string, number[]>();
function passouDoTeto(chave: string, max: number, agora: number): boolean {
  const l = (tetos.get(chave) ?? []).filter((t) => agora - t < 60_000);
  if (l.length >= max) {
    tetos.set(chave, l);
    return true;
  }
  l.push(agora);
  tetos.set(chave, l);
  if (tetos.size > 800) for (const [k, v] of tetos) if (!v.some((t) => agora - t < 60_000)) tetos.delete(k);
  return false;
}
const enviosRecentes = new Map<string, number>();
const disponiveisGuardados = new Map<string, { ate: number; v: Promise<GrupoDaEvolution[]> }>();
const naoLidasGuardadas = new Map<string, { ate: number; v: number }>();
const numerosFinais = new Map<string, { ate: number; v: string | null }>();
let baixandoAgora = 0;
export function _esquecerOsGrupos(): void {
  tetos.clear();
  enviosRecentes.clear();
  disponiveisGuardados.clear();
  naoLidasGuardadas.clear();
  numerosFinais.clear();
  baixandoAgora = 0;
  gruposLigados._esquecer();
  _esquecerCaixasDasPessoas();
}

// ── abrir: tudo conferido antes de qualquer dado ─────────────────────────────────────────────────

type Sessao = NonNullable<Awaited<ReturnType<typeof sessaoDaAtendente>>>;
interface Ctx {
  a: Sessao;
  conta: number;
  slug: string;
  usuarioId: number;
  gestao: boolean;
}

/** A unidade da conta com a chave ligada: exatamente uma. Responde sozinho e devolve null quando não há. */
function unidadeDaConta(conta: number | undefined, res: Response): string | null {
  const ligadas = typeof conta === 'number' ? unidadesDaContaDoChatwoot(conta).filter((s) => gruposLigadoNaUnidade(s)) : [];
  if (!ligadas.length) {
    res.status(404).json({ error: 'desligado', ligado: false });
    return null;
  }
  if (ligadas.length > 1) {
    logger.warn({ conta, unidades: ligadas.length }, 'crm-grupos: a conta tem mais de uma unidade com os Grupos ligados — recusado (a unidade seria um palpite)');
    res.status(409).json({ error: 'esta conta tem mais de uma unidade com os Grupos ligados: peça à Doutor Digital para acertar' });
    return null;
  }
  return ligadas[0]!;
}

async function abrir(req: Request, res: Response, o: { gestao?: boolean } = {}): Promise<Ctx | null> {
  res.set('Cache-Control', 'private, no-store');
  const a = await sessaoDaAtendente(req, res);
  if (!a) return null;
  const conta = a.c.conta?.conta;
  const slug = unidadeDaConta(conta, res);
  if (!slug) return null;
  if (typeof a.id !== 'number' || !Number.isInteger(a.id) || a.id <= 0) {
    res.status(401).json({ error: 'não consegui saber quem é você: entre no CRM de novo' });
    return null;
  }
  // A CONTA não basta: a pessoa tem que atender a caixa do número não oficial desta unidade (de onde vêm os grupos). O login de treinamento (agente só da caixa de vídeos) lia 32 grupos reais.
  // Mesma regra de `atendenteDaUnidade`; falha FECHADA. Administrador da conta vê todas as caixas, então segue vendo.
  const cfgEvo = evolutionDaUnidade(slug);
  const caixas = await conferirCaixas(`${conta}:${a.id}`, () => portas.caixasDaPessoa(a), cfgEvo ? [cfgEvo.caixa] : caixasDaUnidadeNoCrm(slug));
  if (caixas === 'falha') {
    res.status(502).json({ error: 'não consegui conferir as suas caixas no CRM agora — tente de novo em instantes' });
    return null;
  }
  if (caixas === 'nao-atende') {
    res.status(403).json({ error: 'Seu usuário ainda não tem acesso aos Grupos desta clínica. Fale com o suporte da Doutor Digital.', semPermissao: true });
    return null;
  }
  const gestao = podeVerGestaoNaConta(a.c, a);
  if (o.gestao && !gestao) {
    res.status(403).json({ error: 'escolher os grupos é só da gestão da clínica. Peça à gerente.', semPermissao: true });
    return null;
  }
  return { a, conta: conta!, slug, usuarioId: a.id, gestao };
}

const evoDaUnidade = (c: Ctx, res: Response): ClienteDaEvolution | null => {
  const cfg = evolutionDaUnidade(c.slug);
  if (!cfg) {
    res.status(503).json({ error: 'o número não oficial desta unidade não está ligado ao CRM (falta a configuração): peça à Doutor Digital' });
    return null;
  }
  return portas.evolution(cfg);
};

const primeiroNome = (n: string | null | undefined): string => String(n ?? '').trim().split(/\s+/)[0] ?? '';
function telefoneBonito(chave: string | null): string {
  if (!chave || chave.startsWith('lid:')) return 'Participante';
  const d = chave;
  if (d.startsWith('55') && (d.length === 13 || d.length === 12)) return `+55 ${d.slice(2, 4)} ${d.slice(4, d.length - 4)}-${d.slice(-4)}`;
  return `+${d}`;
}
const nomeDeQuemEscreveu = (m: Pick<MensagemGravada, 'autorNome' | 'autorChave'>): string => m.autorNome || telefoneBonito(m.autorChave);

/** «Fulano» de quem mandou, para a linha da lista: eu = «Você», a equipe do CRM = 1º nome, o celular da unidade = «Celular», os outros = 1º nome (ou telefone). */
function quemDaLista(m: MensagemGravada, usuarioId: number): string {
  if (m.deMim) return m.porUsuarioId === usuarioId ? 'Você' : m.porNome ? primeiroNome(m.porNome) : 'Celular';
  return primeiroNome(nomeDeQuemEscreveu(m)) || telefoneBonito(m.autorChave);
}

async function finalDoNumero(c: Ctx, evo: ClienteDaEvolution): Promise<string | null> {
  const g = numerosFinais.get(c.slug);
  const agora = portas.agora();
  if (g && g.ate > agora) return g.v;
  // não segura a lista: se a Evolution demora, a lista sai sem o número e o próximo pedido já o tem
  numerosFinais.set(c.slug, { ate: agora + 10 * 60_000, v: g?.v ?? null });
  void evo.finalDoNumero().then((v) => numerosFinais.set(c.slug, { ate: portas.agora() + (v ? 24 * 3_600_000 : 10 * 60_000), v })).catch(() => {});
  return g?.v ?? null;
}

// ── lista ────────────────────────────────────────────────────────────────────────────────────────

export async function gruposListaHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  try {
    const agora = portas.agora();
    const ligados = (await portas.banco.grupos(c.conta, c.slug)).filter((g) => g.ligado);
    const [ultimas, naoLidas, comFoto] = await Promise.all([
      portas.banco.ultimaPorGrupo(c.conta, c.slug, ligados.map((g) => g.jid)),
      portas.banco.naoLidas(c.conta, c.slug, c.usuarioId),
      portas.banco.fotosComBytes(c.conta, ligados.map((g) => `g:${g.jid}`)),
    ]);
    const grupos = ligados.map((g) => {
      const u = ultimas.get(g.jid);
      return {
        jid: g.jid,
        nome: g.nome,
        participantes: g.participantes,
        foto: comFoto.has(`g:${g.jid}`) ? caminhoDoArquivo(c.conta, 'foto', `g:${g.jid}`, agora) : null,
        ultima: u ? { quem: quemDaLista(u, c.usuarioId), texto: previaDaMensagem(u).slice(0, 140), em: u.enviadaEm.toISOString(), deMim: u.deMim } : null,
        naoLidas: naoLidas.get(g.jid) ?? 0,
      };
    });
    grupos.sort((x, y) => (y.ultima ? Date.parse(y.ultima.em) : 0) - (x.ultima ? Date.parse(x.ultima.em) : 0) || x.nome.localeCompare(y.nome, 'pt-BR'));
    const evo = evolutionDaUnidade(c.slug);
    const final = evo ? await finalDoNumero(c, portas.evolution(evo)) : null;
    res.json({ ligado: true, grupos, totalNaoLidas: grupos.reduce((s, g) => s + g.naoLidas, 0), podeEscolher: c.gestao, numeroFinal: final, podeEnviar: !!evo });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', conta: c.conta }, 'crm-grupos: não consegui montar a lista');
    res.status(502).json({ error: 'não consegui ler os grupos agora — tente de novo em instantes' });
  }
}

// ── não lidas (a bolinha) ────────────────────────────────────────────────────────────────────────

export async function gruposNaoLidasHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  try {
    const k = `${c.conta}|${c.usuarioId}`;
    const agora = portas.agora();
    const g = naoLidasGuardadas.get(k);
    if (g && g.ate > agora) {
      res.json({ total: g.v });
      return;
    }
    const total = [...(await portas.banco.naoLidas(c.conta, c.slug, c.usuarioId)).values()].reduce((s, n) => s + n, 0);
    naoLidasGuardadas.set(k, { ate: agora + NAO_LIDAS_VALE_MS, v: total });
    if (naoLidasGuardadas.size > 500) for (const [kk, v] of naoLidasGuardadas) if (v.ate <= agora) naoLidasGuardadas.delete(kk);
    res.json({ total });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos: não consegui contar as não lidas');
    res.status(502).json({ error: 'não consegui ler agora' });
  }
}

// ── mensagens ────────────────────────────────────────────────────────────────────────────────────

const dataDoPedido = (v: unknown): Date | undefined => {
  if (typeof v !== 'string' || !v) return undefined;
  const d = new Date(/^\d{10,13}$/.test(v) ? Number(v) : v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** O grupo do pedido, se está ESCOLHIDO nesta unidade; senão responde 404 e devolve null. */
async function grupoEscolhido(c: Ctx, jid: unknown, res: Response) {
  if (!ehJidDeGrupo(jid)) {
    res.status(400).json({ error: 'grupo inválido' });
    return null;
  }
  const g = (await portas.banco.grupos(c.conta, c.slug)).find((x) => x.jid === jid && x.ligado);
  if (!g) {
    res.status(404).json({ error: 'este grupo não está escolhido para o CRM' });
    return null;
  }
  return g;
}

export async function gruposMensagensHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  try {
    const g = await grupoEscolhido(c, req.query.grupo, res);
    if (!g) return;
    const limite = Math.min(100, Math.max(1, Math.floor(Number(req.query.limite) || 60)));
    const antes = dataDoPedido(req.query.antes);
    const depois = dataDoPedido(req.query.depois);
    const lote = await portas.banco.mensagens(c.conta, c.slug, g.jid, { antes, depois, limite: limite + 1 });
    // sem `depois` o banco devolve as MAIS NOVAS (e o excedente é o mais antigo: `temMais` = há mais para trás); com `depois` (a conversa aberta pedindo só o novo) devolve as mais ANTIGAS
    // depois do ponto e o excedente é o mais novo: `temMais` = há mais para a frente (a tela pede de novo na hora)
    const temMais = lote.length > limite;
    const msgs = !temMais ? lote : depois && !antes ? lote.slice(0, limite) : lote.slice(lote.length - limite);
    const agora = portas.agora();
    const nomes = new Map<string, string>();
    for (const m of msgs) if (m.autorChave && m.autorNome) nomes.set(m.autorChave, m.autorNome);
    const chavesDeFoto = [...new Set(msgs.filter((m) => !m.deMim && m.autorChave && !m.autorChave.startsWith('lid:')).map((m) => `p:${m.autorChave}`))];
    const comFoto = await portas.banco.fotosComBytes(c.conta, chavesDeFoto);
    const saida = msgs.map((m) => {
      const arquivavel = m.tipo === 'imagem' || m.tipo === 'audio' || m.tipo === 'video' || m.tipo === 'documento';
      // arquivo sem tamanho conhecido só é oferecido se for imagem ou áudio (pequenos); o resto de tamanho ignorado pode ser gigante (já vimos um «documento» de 480 MB)
      const grande = arquivavel && ((m.tamanho ?? 0) > LIMITE_DE_ARQUIVO || (m.tamanho === null && (m.tipo === 'video' || m.tipo === 'documento')));
      const chaveFoto = m.autorChave && !m.autorChave.startsWith('lid:') ? `p:${m.autorChave}` : null;
      return {
        id: m.waId,
        deMim: m.deMim,
        quem: m.deMim ? (m.porNome ? m.porNome : 'Celular') : nomeDeQuemEscreveu(m),
        foto: !m.deMim && chaveFoto && comFoto.has(chaveFoto) ? caminhoDoArquivo(c.conta, 'foto', chaveFoto, agora) : null,
        cor: m.deMim ? null : (m.autorChave ?? 'x'),
        tipo: m.tipo,
        texto: m.texto === null ? null : comMencoes(m.texto, nomes),
        arquivo: arquivavel ? { nome: m.arquivoNome, mime: m.mime, tamanho: m.tamanho, url: grande ? null : caminhoDoArquivo(c.conta, 'midia', `${g.jid}|${m.waId}`, agora), grande } : null,
        citada: m.citada ? { quem: m.citada.autor ? (nomes.get(m.citada.autor) ?? telefoneBonito(m.citada.autor)) : null, texto: m.citada.texto } : null,
        em: m.enviadaEm.toISOString(),
      };
    });
    res.json({ grupo: { jid: g.jid, nome: g.nome, participantes: g.participantes }, mensagens: saida, temMais });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', conta: c.conta }, 'crm-grupos: não consegui ler as mensagens');
    res.status(502).json({ error: 'não consegui ler as mensagens agora — tente de novo em instantes' });
  }
}

// ── lida ─────────────────────────────────────────────────────────────────────────────────────────

export async function gruposLidaHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  try {
    const g = await grupoEscolhido(c, (req.body as { grupo?: unknown } | undefined)?.grupo, res);
    if (!g) return;
    await portas.banco.marcarLida(c.conta, c.slug, c.usuarioId, g.jid, new Date(portas.agora()));
    naoLidasGuardadas.delete(`${c.conta}|${c.usuarioId}`);
    res.json({ ok: true });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error' }, 'crm-grupos: não consegui marcar como lido');
    res.status(502).json({ error: 'não consegui marcar como lido agora' });
  }
}

// ── enviar ───────────────────────────────────────────────────────────────────────────────────────

export async function gruposEnviarHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res);
  if (!c) return;
  const corpo = (req.body ?? {}) as { grupo?: unknown; texto?: unknown };
  let g: Awaited<ReturnType<typeof grupoEscolhido>>;
  try {
    g = await grupoEscolhido(c, corpo.grupo, res);
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', conta: c.conta }, 'crm-grupos: não consegui conferir o grupo antes de enviar');
    res.status(502).json({ error: 'não consegui conferir o grupo agora — a mensagem NÃO saiu. Tente de novo.' });
    return;
  }
  if (!g) return;
  let texto = typeof corpo.texto === 'string' ? corpo.texto.replace(/\u0000/g, '').trim() : '';
  if (!texto) {
    res.status(400).json({ error: 'escreva a mensagem' });
    return;
  }
  if (texto.length > MAX_TEXTO_ENVIADO) {
    res.status(400).json({ error: `a mensagem passa de ${MAX_TEXTO_ENVIADO} letras` });
    return;
  }
  const agora = portas.agora();
  // o mesmo texto, da mesma pessoa, no mesmo grupo, em 8 s = duplo clique: conta como um só (nada novo sai)
  const marca = `${c.conta}|${c.usuarioId}|${g.jid}|${texto}`;
  const antes = enviosRecentes.get(marca);
  if (antes && agora - antes < REPETIDA_MS) {
    res.json({ ok: true, repetida: true });
    return;
  }
  if (passouDoTeto(`p|${c.conta}|${c.usuarioId}`, TETO_PESSOA, agora) || passouDoTeto(`c|${c.conta}`, TETO_CONTA, agora)) {
    res.status(429).json({ error: 'muitas mensagens em pouco tempo: espere um instante' });
    return;
  }
  const evo = evoDaUnidade(c, res);
  if (!evo) return;
  const quem = { id: c.usuarioId, nome: c.a.nome || 'Equipe' };
  const assinada = process.env.CHATWOOT_GRUPOS_ASSINAR === '1' ? `*${primeiroNome(quem.nome) || 'Equipe'}:*\n${texto}` : texto;
  // a marca vai ANTES do envio: dois cliques quase juntos (ou duas abas) não mandam duas vezes
  enviosRecentes.set(marca, agora);
  if (enviosRecentes.size > 300) for (const [k, t] of enviosRecentes) if (agora - t > REPETIDA_MS) enviosRecentes.delete(k);
  try {
    // o destino é SEMPRE o jid do grupo escolhido, vindo do banco (g.jid), nunca um número do pedido
    const r = await evo.enviarTexto(g.jid, assinada);
    if (r.waId) {
      texto = assinada;
      // a mensagem JÁ SAIU: se o banco falhar aqui a resposta continua «enviada» (o eco da Evolution a grava depois, só sem o nome de quem mandou)
      await portas.banco
        .gravarEnviada(c.conta, c.slug, { waId: r.waId, grupoJid: g.jid, deMim: true, autorChave: null, autorNome: null, tipo: 'texto', texto, arquivoNome: null, mime: null, tamanho: null, citada: null, enviadaEm: new Date(agora) }, quem)
        .catch((e) => logger.warn({ erro: (e as Error)?.name ?? 'Error', conta: c.conta }, 'crm-grupos: a mensagem saiu mas não consegui gravá-la'));
    }
    logger.info({ conta: c.conta, unidade: c.slug, comId: !!r.waId }, 'crm-grupos: mensagem enviada ao grupo');
    res.json({ ok: true });
  } catch (e) {
    const status = e instanceof ErroDaEvolution ? e.status : null;
    // 4xx = o WhatsApp/Evolution RECUSOU (nada saiu): a pessoa pode tentar de novo na hora. Sem resposta ou 5xx = NÃO SE SABE se saiu (a Evolution pode ter entregue e demorado): manda conferir no grupo
    const recusou = status !== null && status >= 400 && status < 500;
    if (recusou) enviosRecentes.delete(marca);
    logger.warn({ conta: c.conta, unidade: c.slug, status }, 'crm-grupos: o envio ao grupo falhou');
    res.status(502).json({ error: recusou ? (status === 400 || status === 403 ? 'o WhatsApp recusou a mensagem (o número pode não ter permissão para escrever neste grupo)' : 'a Evolution recusou o envio — a mensagem NÃO saiu. Tente de novo.') : 'não recebi a confirmação do WhatsApp: a mensagem PODE ter saído. Confira no grupo antes de enviar de novo.', incerto: !recusou });
  }
}

// ── escolher (só a gestão) ───────────────────────────────────────────────────────────────────────

function disponiveisDaEvolution(c: Ctx, evo: ClienteDaEvolution): Promise<GrupoDaEvolution[]> {
  const agora = portas.agora();
  const g = disponiveisGuardados.get(c.slug);
  if (g && g.ate > agora) return g.v;
  const v = evo.listarGrupos();
  disponiveisGuardados.set(c.slug, { ate: agora + DISPONIVEIS_VALE_MS, v });
  v.catch(() => {
    if (disponiveisGuardados.get(c.slug)?.v === v) disponiveisGuardados.delete(c.slug);
  });
  return v;
}

export async function gruposDisponiveisHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res, { gestao: true });
  if (!c) return;
  const evo = evoDaUnidade(c, res);
  if (!evo) return;
  try {
    const [daEvolution, gravados] = await Promise.all([disponiveisDaEvolution(c, evo), portas.banco.grupos(c.conta, c.slug)]);
    const porJid = new Map(gravados.map((g) => [g.jid, g]));
    const lista = daEvolution
      .map((g) => ({ jid: g.jid, nome: g.nome, participantes: g.participantes, foto: g.fotoUrl, ligado: porJid.get(g.jid)?.ligado === true, soAdmins: g.soAdmins }))
      .sort((a, b) => Number(b.ligado) - Number(a.ligado) || a.nome.localeCompare(b.nome, 'pt-BR'));
    res.json({ grupos: lista, ligados: lista.filter((g) => g.ligado).length, total: lista.length });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', status: (e as { status?: number })?.status ?? null }, 'crm-grupos: não consegui listar os grupos do número');
    res.status(502).json({ error: 'não consegui ler os grupos do WhatsApp agora (o número pode estar desconectado) — tente de novo em instantes' });
  }
}

export async function gruposEscolherHandler(req: Request, res: Response): Promise<void> {
  const c = await abrir(req, res, { gestao: true });
  if (!c) return;
  const corpo = (req.body ?? {}) as { jid?: unknown; ligado?: unknown };
  if (!ehJidDeGrupo(corpo.jid) || typeof corpo.ligado !== 'boolean') {
    res.status(400).json({ error: 'pedido inválido' });
    return;
  }
  const evo = evoDaUnidade(c, res);
  if (!evo) return;
  try {
    const grupo = (await disponiveisDaEvolution(c, evo)).find((g) => g.jid === corpo.jid);
    // só vale grupo que o número realmente tem: jid de fora nunca entra
    if (!grupo) {
      res.status(404).json({ error: 'este grupo não está na lista do número' });
      return;
    }
    const gravados = await portas.banco.grupos(c.conta, c.slug);
    if (corpo.ligado && gravados.filter((g) => g.ligado && g.jid !== grupo.jid).length >= MAX_ESCOLHIDOS) {
      res.status(400).json({ error: `no máximo ${MAX_ESCOLHIDOS} grupos ao mesmo tempo` });
      return;
    }
    const antes = gravados.find((g) => g.jid === grupo.jid);
    const agora = new Date(portas.agora());
    const mudou = (antes?.ligado ?? false) !== corpo.ligado;
    const salvo = await portas.banco.salvarGrupo(
      { contaId: c.conta, unidade: c.slug, jid: grupo.jid, nome: grupo.nome, participantes: grupo.participantes },
      mudou ? { ligado: corpo.ligado, por: `${(c.a.nome || 'gestão').slice(0, 60)} (${c.usuarioId})`, agora } : null,
    );
    gruposLigados.invalidar();
    if (mudou) logger.info({ conta: c.conta, unidade: c.slug, ligado: corpo.ligado, por: c.usuarioId, participantes: grupo.participantes }, 'crm-grupos: a gestão mudou um grupo');
    let importacao: 'iniciada' | 'nao-precisa' = 'nao-precisa';
    // importa quando o grupo foi LIGADO agora, e também quando já estava ligado mas a importação nunca terminou (a anterior falhou): salvar de novo a refaz
    if (corpo.ligado && (mudou || !salvo.importadoEm)) {
      // a importação dos 7 dias roda por trás: a resposta não espera (a tela já mostra o grupo e recarrega)
      importacao = 'iniciada';
      void portas.importar({ conta: c.conta, unidade: c.slug, jid: grupo.jid }, evo).catch(() => {});
      portas.pedirFoto(c.conta, c.slug, `g:${grupo.jid}`);
    }
    naoLidasGuardadas.clear();
    res.json({ ok: true, ligado: salvo.ligado, importacao });
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', status: (e as { status?: number })?.status ?? null }, 'crm-grupos: não consegui mudar o grupo');
    res.status(502).json({ error: 'não consegui falar com o WhatsApp agora — nada foi mudado. Tente de novo.' });
  }
}

// ── arquivo (foto e mídia) por endereço assinado ─────────────────────────────────────────────────

const MIME_INLINE = /^(image\/(jpeg|png|webp|gif)|audio\/(ogg|mpeg|mp4|aac|webm|x-m4a|amr|wav)|video\/(mp4|webm|3gpp)|application\/pdf)$/;

function mandarBytes(res: Response, bytes: Buffer, mime: string, nome: string | null, cacheS: number): void {
  const limpo = String(mime).split(';')[0]!.trim().toLowerCase();
  const inline = MIME_INLINE.test(limpo);
  res.status(200)
    .set('Content-Type', inline ? limpo : 'application/octet-stream')
    .set('X-Content-Type-Options', 'nosniff')
    .set('Content-Security-Policy', "default-src 'none'; sandbox")
    .set('Cache-Control', `private, max-age=${cacheS}`)
    .set('Content-Disposition', inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent((nome || 'arquivo').slice(0, 120))}`)
    .send(bytes);
}

export async function gruposArquivoHandler(req: Request, res: Response): Promise<void> {
  const conta = Number(req.query.conta);
  const tipo = req.query.t === 'foto' || req.query.t === 'midia' ? req.query.t : null;
  const id = typeof req.query.id === 'string' ? req.query.id.slice(0, 400) : '';
  const agora = portas.agora();
  if (!Number.isInteger(conta) || conta <= 0 || !tipo || !id || !conferirArquivo(conta, tipo, id, req.query.e, req.query.s, agora)) {
    res.status(404).end();
    return;
  }
  const unidades = unidadesDaContaDoChatwoot(conta).filter((s) => gruposLigadoNaUnidade(s));
  if (unidades.length !== 1) {
    res.status(404).end();
    return;
  }
  const slug = unidades[0]!;
  try {
    if (tipo === 'foto') {
      if (!/^(g:[0-9-]+@g\.us|p:\d{8,20})$/.test(id)) {
        res.status(404).end();
        return;
      }
      const f = await portas.banco.foto(conta, id);
      if (!f || f.estado !== 'ok' || !f.bytes) {
        res.status(404).end();
        return;
      }
      mandarBytes(res, f.bytes, f.mime ?? 'image/jpeg', null, 6 * 3600);
      return;
    }
    const [jid, waId] = id.split('|');
    if (!ehJidDeGrupo(jid) || !waId) {
      res.status(404).end();
      return;
    }
    // o grupo tem de estar escolhido e a mensagem tem de ser dele
    const g = (await portas.banco.grupos(conta, slug)).find((x) => x.jid === jid && x.ligado);
    const m = g ? await portas.banco.mensagem(conta, slug, jid, waId) : null;
    if (!m || !(m.tipo === 'imagem' || m.tipo === 'audio' || m.tipo === 'video' || m.tipo === 'documento')) {
      res.status(404).end();
      return;
    }
    const guardada = await portas.banco.midia(conta, slug, jid, waId);
    if (guardada) {
      mandarBytes(res, guardada.bytes, guardada.mime, guardada.nome ?? m.arquivoNome, 24 * 3600);
      return;
    }
    // a 1ª vez: baixa da Evolution (com o tamanho conferido ANTES: um «documento» pode ter centenas de MB), guarda e serve
    if ((m.tamanho ?? 0) > LIMITE_DE_ARQUIVO || (m.tamanho === null && (m.tipo === 'video' || m.tipo === 'documento'))) {
      res.status(413).json({ error: 'arquivo grande demais para o CRM: abra no celular' });
      return;
    }
    const cfg = evolutionDaUnidade(slug);
    if (!cfg) {
      res.status(503).json({ error: 'sem ligação com o número' });
      return;
    }
    if (passouDoTeto(`m|${conta}`, DOWNLOADS_POR_MINUTO, agora) || baixandoAgora >= DOWNLOADS_AO_MESMO_TEMPO) {
      res.status(429).set('Retry-After', '5').json({ error: 'muitos arquivos de uma vez: tente de novo em instantes' });
      return;
    }
    baixandoAgora++;
    try {
      const arq = await portas.evolution(cfg).arquivoDaMensagem(waId);
      if (!arq) {
        res.status(404).json({ error: 'o WhatsApp não tem mais este arquivo' });
        return;
      }
      const bytes = Buffer.from(arq.base64, 'base64');
      if (bytes.length === 0 || bytes.length > LIMITE_DE_ARQUIVO) {
        res.status(413).json({ error: 'arquivo grande demais para o CRM: abra no celular' });
        return;
      }
      const mime = arq.mime || m.mime || 'application/octet-stream';
      await portas.banco.gravarMidia(conta, slug, jid, waId, { mime, nome: arq.nome ?? m.arquivoNome, bytes });
      mandarBytes(res, bytes, mime, arq.nome ?? m.arquivoNome, 24 * 3600);
    } finally {
      baixandoAgora--;
    }
  } catch (e) {
    logger.warn({ erro: (e as Error)?.name ?? 'Error', tipo }, 'crm-grupos: não consegui entregar o arquivo');
    if (!res.headersSent) res.status(502).json({ error: 'não consegui abrir o arquivo agora' });
  }
}

