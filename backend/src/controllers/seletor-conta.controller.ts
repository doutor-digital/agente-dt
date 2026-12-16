/**
 * Seletor de clínica do CRM Atende — a API: `GET /api/public/funil/contas-status` (login do Chatwoot em X-CW-Token/Client/Uid).
 *
 * Devolve `{ quem: { nome, email }, contas: [...] }` com TODAS as contas do perfil da pessoa e o estado dos três selos (IA, Traqueamento, Rastreio) de cada uma: ver
 * `lib/chatwoot-seletor-conta-dados.ts`. SÓ LEITURA, nada se grava, nada se envia.
 *
 * Portão: o seletor nasce DESLIGADO. Só abre para e-mail listado em `CHATWOOT_SELETOR_CONTA_EMAILS`; lista vazia, ou pessoa fora dela, recebe 404 `{ desligado: true }` (a mesma
 * resposta nos dois casos, para ninguém descobrir quem está na lista). A sessão é conferida ANTES (sem login válido = 401), o e-mail vem do perfil que o Chatwoot devolveu, nunca do pedido.
 * Sem cache de navegador/proxy (`no-store`): o estado das automações muda na hora em que o console grava.
 */
import type { Request, Response } from 'express';
import { conferirPerfil } from '../lib/chatwoot-sessao.js';
import { emailDoPerfil } from '../lib/chatwoot-gestor.js';
import { sessaoDosCabecalhos } from '../lib/funil-chatwoot.js';
import { contasDoSeletor, emailsDoSeletor, seletorLiberadoParaEmail, type PortasDoSeletor } from '../lib/chatwoot-seletor-conta-dados.js';
import { unidadesDaContaDoChatwoot } from '../mcp-remoto/chatwoot.js';
import { configDaUnidade } from '../lib/chatwoot-unidades.js';
import { panoramaDaUnidade } from '../lib/automacoes-estado.js';

/** As portas de verdade: o mapa de contas do servidor, a configuração das unidades e o estado das automações. */
export function portasReaisDoSeletor(): PortasDoSeletor {
  // o panorama de uma unidade monta o catálogo inteiro: uma vez por unidade a cada pedido, não uma por selo
  const panoramas = new Map<string, ReturnType<typeof panoramaDaUnidade>>();
  const panorama = (slug: string) => { let p = panoramas.get(slug); if (!p) { p = panoramaDaUnidade(slug); panoramas.set(slug, p); } return p; };
  return {
    unidadesDaConta: (conta) => unidadesDaContaDoChatwoot(conta),
    unidade: (slug) => {
      const c = configDaUnidade(slug);
      if (!c) return undefined;
      return {
        nomeDaClinica: c.dadosModelos?.nome ?? '',
        cidade: c.dadosModelos?.cidade ?? '',
        endereco: c.dadosModelos?.endereco ?? '',
        numeros: c.caixas.filter((x) => x.tipo === 'cloud' || x.tipo === 'evolution').length,
      };
    },
    estado: (slug, automacao) => panorama(slug).find((l) => l.id === automacao)?.estado ?? 'desligado',
  };
}

let portasForcadas: PortasDoSeletor | undefined;
/** Só para teste: troca as portas (o mundo de fora). */
export function _usarNoSeletor(portas: PortasDoSeletor | undefined): void {
  portasForcadas = portas;
}

export async function seletorContaHandler(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  // chave vazia = desligado para todos: nem confere a sessão (nenhuma consulta ao Chatwoot de graça)
  if (!emailsDoSeletor().length) {
    res.status(404).json({ desligado: true });
    return;
  }
  const sessao = sessaoDosCabecalhos((n) => req.get(n));
  if (!sessao) {
    res.status(401).json({ error: 'entre no CRM de novo', sessao: 'invalida' });
    return;
  }
  const perfil = await conferirPerfil(res, sessao, 401);
  if (!perfil) return;
  const email = emailDoPerfil(perfil);
  if (!seletorLiberadoParaEmail(email)) {
    res.status(404).json({ desligado: true });
    return;
  }
  const nome = typeof perfil.name === 'string' ? perfil.name.trim().slice(0, 80) : '';
  res.json({ quem: { nome, email }, contas: contasDoSeletor(perfil, portasForcadas ?? portasReaisDoSeletor()) });
}
