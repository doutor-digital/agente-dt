/**
 * Lê o banco do agente (SÓ LEITURA) e devolve a `LeituraDaUnidade` que o motor (conferir.ts) entende.
 * Segredo nunca sai daqui: token vira «presente/ausente», telefone nem é lido.
 */
import type { PrismaClient } from '@prisma/client';
import { precoDepoisDaDorEstado } from '../../agent/preco-depois-da-dor.js';
import { estadoDaAutomacao, garantirLeituraDoBanco } from '../automacoes-estado.js';
import { automacaoPorId } from '../automacoes.js';
import { logger } from '../logger.js';
import { conferirChecklist, hojeBr, moedaEmReais, resumoDaGrade, type ChecklistConferido, type EstadoDaChave, type LeituraDaUnidade, type Marcacao } from './conferir.js';

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function estado(slug: string, id: string): EstadoDaChave {
  const a = automacaoPorId(id);
  return estadoDaAutomacao(slug, id, a ? process.env[a.chave] : undefined);
}

export async function lerUnidade(prisma: PrismaClient, slugOuId: string, hoje: string = hojeBr()): Promise<LeituraDaUnidade | null> {
  const u = await prisma.unit.findFirst({
    where: { OR: [{ slug: slugOuId }, { id: slugOuId }] },
    select: {
      id: true, slug: true, name: true, clinicAddress: true, clinicMapUrl: true, spineTimezone: true, spineEnabled: true, spineToken: true,
      spineAgendaStart: true, spineAgendaEnd: true, spineLunchStart: true, spineLunchEnd: true, spineAgendaDays: true, spineDayHours: true,
      spineBookingRequiresPayment: true, sinalPixCentavos: true,
    },
  });
  if (!u) return null;
  await garantirLeituraDoBanco();
  const desde7 = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const [cw, caixas, bTotal, bUltimo, bInteiros, base, ia7] = await Promise.all([
    prisma.unitChatwoot.findUnique({ where: { unitId: u.id }, select: { contaId: true, usuarioCelularId: true, kapsoPhoneNumberId: true, wabaId: true, dadosModelos: true } }),
    prisma.unitChatwootCaixa.findMany({ where: { unitId: u.id }, select: { tipo: true, kapsoPhoneNumberId: true, wabaId: true } }),
    prisma.agendaBlock.count({ where: { unitId: u.id } }),
    prisma.agendaBlock.findFirst({ where: { unitId: u.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    prisma.agendaBlock.findMany({ where: { unitId: u.id, dayLocal: { gte: hoje }, startTime: { lte: '08:00' }, endTime: { gte: '18:00' } }, select: { dayLocal: true }, orderBy: { dayLocal: 'asc' } }),
    prisma.knowledgeBaseEntry.count({ where: { unitId: u.id } }),
    prisma.sofiaMensagem.count({ where: { unitSlug: u.slug, criadoEm: { gte: desde7 } } }),
  ]);
  const dados = (cw?.dadosModelos && typeof cw.dadosModelos === 'object' ? cw.dadosModelos : {}) as Record<string, unknown>;
  const oficiais = caixas.filter((c) => c.tipo === 'cloud');
  const dias = [...new Set(bInteiros.map((b) => b.dayLocal))];
  return {
    unidade: { id: u.id, slug: u.slug, nome: u.name },
    enderecoPreenchido: texto(u.clinicAddress) !== '' || texto(dados.endereco) !== '',
    mapaPreenchido: texto(u.clinicMapUrl) !== '' || texto(dados.mapa) !== '',
    fuso: texto(u.spineTimezone) || null,
    agenda: { ligada: u.spineEnabled, tokenPresente: texto(u.spineToken) !== '' },
    grade: resumoDaGrade(u),
    preco: { valor: moedaEmReais(dados.valorConsulta), comSinal: moedaEmReais(dados.valorComSinal) },
    exigeSinal: u.spineBookingRequiresPayment || u.sinalPixCentavos !== null,
    chatwoot: cw
      ? {
          contaId: cw.contaId,
          celularDaUnidade: cw.usuarioCelularId !== null,
          caixasOficiais: oficiais.length,
          caixasNaoOficiais: caixas.filter((c) => c.tipo === 'evolution').length,
          numeroKapsoVinculado: oficiais.length > 0 && oficiais.every((c) => !!(c.kapsoPhoneNumberId || cw.kapsoPhoneNumberId)),
          wabaVinculada: oficiais.length > 0 && oficiais.every((c) => !!(c.wabaId || cw.wabaId)),
        }
      : null,
    bloqueios: { total: bTotal, ultimoCriadoEm: bUltimo?.createdAt ?? null, diasInteirosAFrente: dias.length, proximoDiaInteiro: dias[0] ?? null },
    baseIa: { entradas: base },
    chaves: { ia: estado(u.slug, 'chatwoot-ia'), agenda: estado(u.slug, 'chatwoot-agenda'), travaPreco: precoDepoisDaDorEstado(u.slug) /* mesma regra do código: fora de UNIDADES_DA_REGRA_DE_PRECO = desligado */ },
    iaMensagens7d: ia7,
  };
}

export async function checklistDaUnidade(prisma: PrismaClient, slugOuId: string, hoje: string = hojeBr()): Promise<ChecklistConferido | null> {
  const leitura = await lerUnidade(prisma, slugOuId, hoje);
  if (!leitura) return null;
  // as tabelas de marcação são novas: se ainda não existem (migration não rodou) ou a leitura falha, a conferência automática segue sem elas
  let dataEntrega: string | null = null;
  let marcacoes: Marcacao[] = [];
  const avisos: string[] = [];
  try {
    const [cfg, linhas] = await Promise.all([
      prisma.checklistClinica.findUnique({ where: { unitId: leitura.unidade.id }, select: { dataEntrega: true } }),
      prisma.checklistClinicaMarcacao.findMany({ where: { unitId: leitura.unidade.id } }),
    ]);
    dataEntrega = cfg?.dataEntrega ? cfg.dataEntrega.toISOString().slice(0, 10) : null;
    marcacoes = linhas.map((m) => ({ itemId: m.itemId, status: m.status as Marcacao['status'], obs: m.obs, marcadoPor: m.marcadoPor, marcadoEm: m.marcadoEm }));
  } catch (err) {
    logger.warn({ err: String(err), unit: leitura.unidade.slug }, 'checklist-clinica: não consegui ler data de entrega/marcações (tabelas novas?)');
    avisos.push('Não consegui ler a data de entrega e as marcações feitas à mão. A conferência automática segue valendo.');
  }
  return conferirChecklist(leitura, { dataEntrega, marcacoes, hoje, avisos });
}
