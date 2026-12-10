import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { detalheDoRegistro, limiteDaConsulta, listarRegistros, type BancoDeLeitura, type FiltroDosRegistros } from '../lib/registro-do-contexto-leitura.js';

const banco = prisma as unknown as BancoDeLeitura;

const texto = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
/** Ausente = `undefined`; presente e que não é inteiro ≥ 0 = `'invalido'` (a consulta devolve 400 em vez de ignorar o filtro e trazer a unidade inteira). */
const inteiro = (v: unknown): number | undefined | 'invalido' => {
  const t = texto(v);
  if (t === undefined) return undefined;
  const n = Number(t);
  return /^\d+$/.test(t) && Number.isSafeInteger(n) ? n : 'invalido';
};
/** O cursor da página seguinte: «<data ISO>|<id>» (o que `proximo` devolve) ou só a data. */
const cursor = (v: unknown): { em: Date; id?: string } | undefined | 'invalida' => {
  const t = texto(v);
  if (!t) return undefined;
  const [dataTxt, ...resto] = t.split('|');
  const id = resto.join('|').trim();
  const d = new Date(dataTxt ?? '');
  if (Number.isNaN(d.getTime()) || (resto.length > 0 && !id)) return 'invalida';
  return id ? { em: d, id } : { em: d };
};
const data = (v: unknown): Date | undefined | 'invalida' => {
  const t = texto(v);
  if (!t) return undefined;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? 'invalida' : d;
};

/** GET /api/contexto-registros?unitId=…&de=…&ate=…&canal=kommo|chatwoot&threadId=…&conta=<n>|ambiente&conversa=<n>&limite=…&antes=<o `proximo` da página anterior> (só SUPER_ADMIN; a rota põe `requireSuperAdmin`) */
export async function listarContextoRegistrosHandler(req: Request, res: Response): Promise<void> {
  // `?conta=1&conta=2` chega como lista: tratar como «ausente» ignoraria o filtro em silêncio e devolveria a unidade inteira (ou a 1ª página de novo)
  if (['unitId', 'de', 'ate', 'antes', 'canal', 'threadId', 'conta', 'conversa', 'limite'].some((k) => Array.isArray(req.query[k]))) {
    res.status(400).json({ error: 'parametro_repetido' });
    return;
  }
  const unitId = texto(req.query.unitId);
  if (!unitId) {
    res.status(400).json({ error: 'unitId_obrigatorio' });
    return;
  }
  const de = data(req.query.de);
  const ate = data(req.query.ate);
  const antes = cursor(req.query.antes);
  if (de === 'invalida' || ate === 'invalida' || antes === 'invalida') {
    res.status(400).json({ error: 'data_invalida' });
    return;
  }
  const canal = texto(req.query.canal);
  if (canal && canal !== 'kommo' && canal !== 'chatwoot') {
    res.status(400).json({ error: 'canal_invalido' });
    return;
  }
  // `conta=ambiente` = a conta do ambiente (linha com conta nula)
  const contaTxt = texto(req.query.conta);
  const conta = contaTxt === 'ambiente' ? null : inteiro(req.query.conta);
  const conversa = inteiro(req.query.conversa);
  if (conta === 'invalido') {
    res.status(400).json({ error: 'conta_invalida' });
    return;
  }
  if (conversa === 'invalido') {
    res.status(400).json({ error: 'conversa_invalida' });
    return;
  }
  const limite = limiteDaConsulta(req.query.limite);
  if (limite === 'invalido') {
    res.status(400).json({ error: 'limite_invalido' });
    return;
  }
  const filtro: FiltroDosRegistros = {
    unitId,
    de,
    ate,
    antes,
    canal: canal as FiltroDosRegistros['canal'],
    threadId: texto(req.query.threadId),
    conta,
    conversa,
    limite,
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
