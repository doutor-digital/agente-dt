import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { detalheDoRegistro, limiteDaConsulta, listarRegistros, type BancoDeLeitura, type FiltroDosRegistros } from '../lib/registro-do-contexto-leitura.js';

const banco = prisma as unknown as BancoDeLeitura;

const texto = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const inteiro = (v: unknown): number | undefined => {
  const n = Number(texto(v));
  return Number.isInteger(n) && n >= 0 ? n : undefined;
};
const data = (v: unknown): Date | undefined | 'invalida' => {
  const t = texto(v);
  if (!t) return undefined;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? 'invalida' : d;
};

/** GET /api/contexto-registros?unitId=…&de=…&ate=…&canal=kommo|chatwoot&threadId=…&conta=…&conversa=…&limite=…&antes=… (só SUPER_ADMIN; a rota põe `requireSuperAdmin`) */
export async function listarContextoRegistrosHandler(req: Request, res: Response): Promise<void> {
  const unitId = texto(req.query.unitId);
  if (!unitId) {
    res.status(400).json({ error: 'unitId_obrigatorio' });
    return;
  }
  const de = data(req.query.de);
  const ate = data(req.query.ate);
  const antes = data(req.query.antes);
  if (de === 'invalida' || ate === 'invalida' || antes === 'invalida') {
    res.status(400).json({ error: 'data_invalida' });
    return;
  }
  const canal = texto(req.query.canal);
  if (canal && canal !== 'kommo' && canal !== 'chatwoot') {
    res.status(400).json({ error: 'canal_invalido' });
    return;
  }
  const filtro: FiltroDosRegistros = {
    unitId,
    de,
    ate,
    antes,
    canal: canal as FiltroDosRegistros['canal'],
    threadId: texto(req.query.threadId),
    conta: inteiro(req.query.conta),
    conversa: inteiro(req.query.conversa),
    limite: limiteDaConsulta(req.query.limite),
  };
  res.json(await listarRegistros(banco, filtro));
}

/** GET /api/contexto-registros/:id: o registro e as chamadas ao modelo ligadas a ele (sem o texto das mensagens) */
export async function detalheDoContextoRegistroHandler(req: Request, res: Response): Promise<void> {
  const r = await detalheDoRegistro(banco, String(req.params.id ?? ''));
  if (!r) {
    res.status(404).json({ error: 'registro_nao_encontrado' });
    return;
  }
  res.json(r);
}
