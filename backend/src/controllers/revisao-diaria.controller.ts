/**
 * A tela de LEITURA da revisão diária e dos sinais de erro (`lib/revisao-diaria.ts`, `lib/sinal-de-erro.ts`). Só administrador geral.
 *
 *   GET  /api/revisao-diaria?dia=AAAA-MM-DD&veredito=suspeita|ok&status=novo|confirmado|descartado
 *        → as revisões do dia (padrão: ontem em Belém) e os sinais do paciente do mesmo dia, cada um com o link da conversa no CRM.
 *   POST /api/revisao-diaria/:id/status      { status }   → marca a revisão como confirmada/descartada (quem leu decide)
 *   POST /api/sinais-de-erro/:id/status      { status }   → o mesmo para o sinal do paciente
 *   GET  /api/sinais-de-erro/casos-de-teste              → os sinais CONFIRMADOS, mascarados, no formato de caso de teste do portão
 *
 * NÃO escreve no Chatwoot, não manda mensagem a ninguém. O único efeito é o `status` da linha. O texto de conversa de paciente fica atrás do
 * administrador geral; o «caso de teste» passa por `mascararDados` (sem garantia de anonimato) e precisa de leitura humana antes de ir para o repositório.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { contextoDaCaixa, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { ontemEmBelem, rotuloDoMotivo, rotuloDoSinal } from '../lib/revisao-diaria.js';
import { casoDeTeste } from '../lib/sinal-de-erro.js';

export const STATUS_VALIDOS = ['novo', 'confirmado', 'descartado'] as const;
type Status = (typeof STATUS_VALIDOS)[number];
const statusValido = (v: unknown): v is Status => (STATUS_VALIDOS as readonly unknown[]).includes(v);
const diaValido = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** `AAAA-MM-DD` de Belém → o intervalo [00:00, 24:00) em UTC (Belém é UTC-3 o ano todo). */
function intervaloDoDia(dia: string): { de: Date; ate: Date } {
  const de = new Date(`${dia}T03:00:00.000Z`);
  return { de, ate: new Date(de.getTime() + 24 * 3_600_000) };
}

function linkDaConversa(caixa: number, conversa: number): string | null {
  const base = contextoDoAmbiente();
  const ctx = base ? contextoDaCaixa(base, caixa) : null;
  return ctx?.conta ? `${ctx.conta.url}/app/accounts/${ctx.conta.conta}/conversations/${conversa}` : null;
}

export async function lerRevisaoHandler(req: Request, res: Response): Promise<void> {
  const dia = diaValido(req.query.dia) ? req.query.dia : ontemEmBelem(new Date()).dia;
  if (req.query.dia !== undefined && !diaValido(req.query.dia)) {
    res.status(400).json({ error: 'dia_invalido', esperado: 'AAAA-MM-DD' });
    return;
  }
  const veredito = req.query.veredito === 'ok' || req.query.veredito === 'suspeita' ? req.query.veredito : undefined;
  const status = statusValido(req.query.status) ? req.query.status : undefined;
  const { de, ate } = intervaloDoDia(dia);
  try {
    const [revisoes, sinais] = await Promise.all([
      prisma.chatwootRevisaoDiaria.findMany({ where: { dia, ...(veredito ? { veredito } : {}), ...(status ? { status } : {}) }, orderBy: { mensagemEm: 'asc' }, take: 200 }),
      prisma.chatwootSinalDeErro.findMany({ where: { respostaEm: { gte: de, lt: ate }, ...(status ? { status } : {}) }, orderBy: { respostaEm: 'asc' }, take: 200 }),
    ]);
    res.json({
      dia,
      revisoes: revisoes.map((r) => ({
        id: r.id,
        veredito: r.veredito,
        motivos: r.motivos,
        motivo: rotuloDoMotivo(r.motivos),
        explicacao: r.explicacao,
        regra: r.regra,
        papel: r.papel,
        mensagemEm: r.mensagemEm,
        texto: r.textoAutomatico,
        status: r.status,
        link: linkDaConversa(r.caixa, r.conversationId),
      })),
      sinais: sinais.map((s) => ({
        id: s.id,
        categorias: s.categorias,
        motivo: rotuloDoSinal(s.categorias),
        regra: s.regra,
        papel: s.automaticaPapel,
        minutosDepois: s.minutosDepois,
        mensagemAutomatica: s.textoAutomatico,
        respostaDoPaciente: s.textoResposta,
        respostaEm: s.respostaEm,
        status: s.status,
        link: linkDaConversa(s.caixa, s.conversationId),
      })),
    });
  } catch (err) {
    logger.error({ err: String(err) }, 'revisao-diaria: falha ao ler');
    res.status(500).json({ error: 'falha_ao_ler' });
  }
}

function idDoParametro(req: Request): number | null {
  const n = Number(req.params.id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function mudarStatusDaRevisaoHandler(req: Request, res: Response): Promise<void> {
  const id = idDoParametro(req);
  const status = (req.body as { status?: unknown } | undefined)?.status;
  if (!id || !statusValido(status)) {
    res.status(400).json({ error: 'pedido_invalido', status: STATUS_VALIDOS });
    return;
  }
  try {
    const r = await prisma.chatwootRevisaoDiaria.updateMany({ where: { id }, data: { status } });
    if (r.count === 0) {
      res.status(404).json({ error: 'nao_encontrado' });
      return;
    }
    res.json({ ok: true, id, status });
  } catch (err) {
    logger.error({ err: String(err), id }, 'revisao-diaria: falha ao mudar o status de a revisão');
    res.status(500).json({ error: 'falha_ao_gravar' });
  }
}

export async function mudarStatusDoSinalHandler(req: Request, res: Response): Promise<void> {
  const id = idDoParametro(req);
  const status = (req.body as { status?: unknown } | undefined)?.status;
  if (!id || !statusValido(status)) {
    res.status(400).json({ error: 'pedido_invalido', status: STATUS_VALIDOS });
    return;
  }
  try {
    const r = await prisma.chatwootSinalDeErro.updateMany({ where: { id }, data: { status } });
    if (r.count === 0) {
      res.status(404).json({ error: 'nao_encontrado' });
      return;
    }
    res.json({ ok: true, id, status });
  } catch (err) {
    logger.error({ err: String(err), id }, 'revisao-diaria: falha ao mudar o status de o sinal');
    res.status(500).json({ error: 'falha_ao_gravar' });
  }
}

/** Os sinais confirmados, no formato de caso de teste do portão (mascarado, com revisão humana obrigatória). Cada um vira um teste: «esta mensagem nunca mais sai assim». */
export async function casosDeTesteHandler(_req: Request, res: Response): Promise<void> {
  try {
    const confirmados = await prisma.chatwootSinalDeErro.findMany({ where: { status: 'confirmado' }, orderBy: { respostaEm: 'asc' }, take: 500 });
    res.json({
      revisaoHumanaObrigatoria: true,
      aviso: 'Mascarado por regra (telefone, e-mail, link e nome depois de saudação, gatilho ou vírgula), SEM garantia de anonimato: nome no meio da frase escapa. Leia cada caso inteiro antes de levar ao repositório (ele é público).',
      casos: confirmados.map((s) => casoDeTeste(s)),
    });
  } catch (err) {
    logger.error({ err: String(err) }, 'sinais-de-erro: falha ao montar os casos de teste');
    res.status(500).json({ error: 'falha_ao_ler' });
  }
}
