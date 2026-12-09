/**
 * A tela "Automações": o que existe, o que está ligado em cada unidade, e o botão que muda isso.
 *
 * O ponto da tela não é ligar/desligar — é PARAR DE ESQUECER. Antes disto a resposta para "o worker
 * de parados está ligado na Serra?" exigia abrir o Docker da VPS e ler um csv. Por isso o GET devolve
 * o catálogo inteiro (as 24, ligadas e desligadas) com o que cada uma faz e a pegadinha de cada uma,
 * e não só as que estão ativas: automação invisível é automação que ninguém opera.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { automacaoPorId } from '../lib/automacoes.js';
import { rodadaSecaLimpa } from '../lib/franquia-calendario-worker.js';
import { iniciarFaxinaSobDemanda } from '../lib/faxina-do-mes-worker.js';
import { ACOES_SIMULADAS, resumirSimulacoes } from '../lib/so-no-papel.js';
import {
  ehEstado,
  gravarEstadoDaAutomacao,
  invalidarAutomacoes,
  panoramaDaUnidade,
  recarregarAutomacoes,
  type Estado,
} from '../lib/automacoes-estado.js';
import { montarVisaoDaRede } from '../lib/automacoes-rede.js';

/** GET /units/:id/automacoes — o catálogo com o estado desta unidade. */
export async function listarAutomacoesHandler(req: Request, res: Response): Promise<void> {
  const unit = await prisma.unit.findUnique({
    where: { id: String(req.params.id) },
    select: { id: true, slug: true, name: true },
  });
  if (!unit) {
    res.status(404).json({ erro: 'unidade não encontrada' });
    return;
  }
  // Releitura forçada: quem abriu a tela quer ver o estado agora, não o de até 30 s atrás — e é a
  // única chamada rara o bastante para pagar uma ida ao banco.
  await recarregarAutomacoes();
  res.json({
    unidade: { id: unit.id, slug: unit.slug, nome: unit.name },
    automacoes: panoramaDaUnidade(unit.slug),
  });
}

/** PUT /units/:id/automacoes/:automacao — liga, põe em seco ou desliga. */
export async function definirAutomacaoHandler(req: Request, res: Response): Promise<void> {
  const unitId = String(req.params.id);
  const idAutomacao = String(req.params.automacao);
  const estado = (req.body as { estado?: unknown } | undefined)?.estado;

  const catalogo = automacaoPorId(idAutomacao);
  if (!catalogo) {
    res.status(404).json({ erro: `automação desconhecida: ${idAutomacao}` });
    return;
  }
  if (!ehEstado(estado)) {
    res.status(400).json({ erro: 'estado precisa ser "ligado", "seco" ou "desligado"' });
    return;
  }
  if (estado === 'seco' && !catalogo.temSeco) {
    res.status(400).json({ erro: `"${catalogo.nome}" não tem modo seco` });
    return;
  }

  const unit = await prisma.unit.findUnique({ where: { id: unitId }, select: { id: true, slug: true } });
  if (!unit) {
    res.status(404).json({ erro: 'unidade não encontrada' });
    return;
  }
  if (estado === 'ligado' && catalogo.exigeSecoAntes) {
    const hoje = panoramaDaUnidade(unit.slug).find((a) => a.id === idAutomacao)?.estado;
    if (hoje !== 'seco' && hoje !== 'ligado') {
      res.status(400).json({ erro: `"${catalogo.nome}" só liga depois de rodar em "Só no papel": ponha em "Só no papel", espere uma rodada e confira o log antes` });
      return;
    }
    // não basta ter clicado em "Só no papel": a última varredura da unidade tem de ter sido seca e SEM erro (tipo achado, agenda lida)
    if (hoje === 'seco' && idAutomacao === 'franquia-calendario' && !rodadaSecaLimpa(unit.slug)) {
      res.status(400).json({ erro: `"${catalogo.nome}": ainda não houve uma rodada em "Só no papel" sem erro nesta unidade. Espere a próxima rodada (o intervalo é FRANQUIA_CALENDARIO_INTERVALO_MIN, 15 min por padrão) e confira o log "franquia-calendario: varredura concluída"` });
      return;
    }
  }

  const quem = (req as { user?: { email?: string } }).user?.email ?? null;
  await gravarEstadoDaAutomacao(unit, idAutomacao, estado, quem);

  logger.warn(
    { unit: unit.slug, automacao: idAutomacao, estado, risco: catalogo.risco, por: quem },
    'automação alterada pela tela',
  );
  res.json({ ok: true, automacoes: panoramaDaUnidade(unit.slug) });
}

/**
 * DELETE /units/:id/automacoes/:automacao — devolve a decisão pro `.env`.
 *
 * Existe porque "desligado" e "não opinei" são coisas diferentes: apagar a linha faz a unidade voltar
 * a seguir a variável de ambiente, que é como ela estava antes de alguém mexer.
 */
export async function limparAutomacaoHandler(req: Request, res: Response): Promise<void> {
  const unitId = String(req.params.id);
  const idAutomacao = String(req.params.automacao);
  const unit = await prisma.unit.findUnique({ where: { id: unitId }, select: { id: true, slug: true } });
  if (!unit) {
    res.status(404).json({ erro: 'unidade não encontrada' });
    return;
  }
  await prisma.unitAutomacao
    .delete({ where: { unitId_automacao: { unitId: unit.id, automacao: idAutomacao } } })
    .catch(() => null); // já não havia linha: o resultado desejado já é o atual
  invalidarAutomacoes();
  await recarregarAutomacoes();
  logger.warn({ unit: unit.slug, automacao: idAutomacao }, 'automação devolvida ao .env');
  res.json({ ok: true, automacoes: panoramaDaUnidade(unit.slug) });
}

/**
 * GET /automacoes/rede — a mesma pergunta para todas as unidades de uma vez.
 *
 * É a tela que responde "onde isto está ligado?", que é como o João pensa quando lembra de uma
 * automação e não de quem a tem.
 */
export async function redeAutomacoesHandler(_req: Request, res: Response): Promise<void> {
  const units = await prisma.unit.findMany({
    where: { isActive: true },
    select: { id: true, slug: true, name: true },
    orderBy: { name: 'asc' },
  });
  await recarregarAutomacoes();
  const unidades = units.map((u) => ({
    id: u.id,
    slug: u.slug,
    nome: u.name,
    estados: Object.fromEntries(panoramaDaUnidade(u.slug).map((a) => [a.id, a.estado])) as Record<string, Estado>,
  }));
  res.json({ unidades, automacoes: panoramaDaUnidade(units[0]?.slug ?? '') });
}

/**
 * GET /automacoes/visao-da-rede — o catálogo inteiro com o estado EFETIVO de cada unidade ativa (e quem mexeu, quando). Só administrador geral
 * (rota com `requireSuperAdmin`). Somente leitura: não grava nada, não devolve dado de paciente nem segredo. A regra de estado é a de
 * `panoramaDaUnidade`, a mesma da tela por unidade — ver `lib/automacoes-rede.ts`.
 */
export async function visaoDaRedeHandler(_req: Request, res: Response): Promise<void> {
  const units = await prisma.unit.findMany({
    where: { isActive: true }, // o mesmo critério de `redeAutomacoesHandler`: só unidade ativa
    select: { id: true, slug: true, name: true, category: true },
    orderBy: { name: 'asc' },
  });
  // ORDEM: primeiro o cache de estados (`recarregarAutomacoes` lê `unit_automacoes`), DEPOIS as linhas de data e autor. Ao contrário, uma gravação
  // da tela entre as duas leituras mostrava o estado novo com a data velha (ou «banco» sem data).
  await recarregarAutomacoes(); // o estado de agora, não o de até 30 s atrás
  const linhas = await prisma.unitAutomacao.findMany({
    where: { unit: { isActive: true } },
    select: { automacao: true, atualizadoPor: true, atualizadoEm: true, unit: { select: { slug: true } } },
  });
  res.json(
    montarVisaoDaRede(
      units.map((u) => ({ id: u.id, slug: u.slug, nome: u.name, category: u.category })),
      linhas.map((l) => ({ slug: l.unit.slug, automacao: l.automacao, atualizadoPor: l.atualizadoPor, atualizadoEm: l.atualizadoEm })),
    ),
  );
}

/**
 * GET /units/:id/automacoes/:automacao/simulacoes?dias=7&acao=diverge — o que a automação fez "só no papel": uma linha
 * por cartão e decisão (moveria/gravaria; nos robôs de campo, confere/diverge do que a SDR pôs). É o que
 * a tela mostra para conferir antes de ligar. Ver `lib/so-no-papel.ts`.
 */
export async function simulacoesHandler(req: Request, res: Response): Promise<void> {
  const idAutomacao = String(req.params.automacao);
  if (!automacaoPorId(idAutomacao)) {
    res.status(404).json({ erro: `automação desconhecida: ${idAutomacao}` });
    return;
  }
  const unit = await prisma.unit.findUnique({ where: { id: String(req.params.id) }, select: { id: true, kommoSubdomain: true } });
  if (!unit) {
    res.status(404).json({ erro: 'unidade não encontrada' });
    return;
  }
  const dias = Math.min(30, Math.max(1, Number(req.query.dias) || 7));
  const desde = new Date(Date.now() - dias * 86_400_000);
  const where = { unitId: unit.id, automacao: idAutomacao, ultimaEm: { gte: desde } };
  // o filtro vale para a lista E para o "mostrando X de Y" — o placar continua mostrando todas as ações
  const acao = typeof req.query.acao === 'string' && (ACOES_SIMULADAS as readonly string[]).includes(req.query.acao) ? req.query.acao : null;
  const daLista = acao ? { ...where, acao } : where;
  const [todos, itens] = await Promise.all([
    prisma.automacaoSimulacao.findMany({ where, select: { acao: true, kommoLeadId: true } }),
    prisma.automacaoSimulacao.findMany({ where: daLista, orderBy: { ultimaEm: 'desc' }, take: 300 }),
  ]);
  res.json({
    automacao: idAutomacao,
    dias,
    kommoSubdomain: unit.kommoSubdomain,
    resumo: resumirSimulacoes(todos),
    total: acao ? todos.filter((t) => t.acao === acao).length : todos.length,
    itens: itens.map((i) => ({
      leadId: i.kommoLeadId,
      acao: i.acao,
      alvo: i.alvo,
      valor: i.valor,
      noCartao: i.noCartao,
      deEtapa: i.deEtapa,
      motivo: i.motivo,
      primeiraEm: i.primeiraEm,
      ultimaEm: i.ultimaEm,
    })),
  });
}


/**
 * POST /units/:id/automacoes/faxina-do-mes/rodar — roda a Faxina do mês desta unidade AGORA (fora do dia 1), no estado que a
 * tela deu a ela (só no papel não grava nada). Responde na hora; o relatório chega no Telegram do João.
 * Corpo opcional: `{ "telegram": false }` roda sem mandar a mensagem (o relatório fica no log).
 */
export async function rodarFaxinaHandler(req: Request, res: Response): Promise<void> {
  const unit = await prisma.unit.findUnique({ where: { id: String(req.params.id) }, select: { id: true, slug: true, name: true } });
  if (!unit) {
    res.status(404).json({ erro: 'unidade não encontrada' });
    return;
  }
  await recarregarAutomacoes(); // o estado que a tela acabou de gravar, não o de até 30 s atrás
  const telegram = (req.body as { telegram?: unknown } | undefined)?.telegram !== false;
  const r = await iniciarFaxinaSobDemanda(unit.slug, { telegram });
  logger.warn({ unit: unit.slug, ...r, por: (req as { user?: { email?: string } }).user?.email ?? null }, 'faxina do mês sob demanda');
  if (!r.iniciado) {
    res.status(r.status ?? 409).json({ erro: r.motivo });
    return;
  }
  res.status(202).json({
    ok: true,
    unidade: unit.slug,
    modo: r.modo,
    mensagem: r.modo === 'seco' ? 'Rodando em só no papel: nada é gravado no Kommo. O relatório chega no Telegram.' : 'Rodando de verdade. O relatório chega no Telegram.',
  });
}
