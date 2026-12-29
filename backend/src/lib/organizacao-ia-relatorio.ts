/**
 * O relatório de ajustes no grupo da secretária (ata de 22/12/2026, item 2: «relatório de cada ajuste, com o link do lead e o que mudou,
 * sempre que a automação alterar algo que a equipe já tinha preenchido»).
 *
 * NASCE DESLIGADO, com chave própria (`organizacao-ia-relatorio`): o texto é montado e guardado no diário
 * (`organizacao_ia_registros`: `aplicado.relatorio`; no seco, `plano.relatorio`), mas nada é enviado sem a chave. O grupo é por unidade
 * (`grupo_relatorio` nos parâmetros). Junta os cartões da rodada da unidade, em mensagens de até 1500 letras.
 *
 * «Já preenchido» = um campo que tinha valor que NÃO fui eu quem pôs, ou a etapa de um cartão que alguém já tinha tirado da entrada.
 */
import { automacaoLigada } from './automacoes-estado.js';
import { enviarPelaEvolution } from './alerta-whatsapp.js';
import { logger } from './logger.js';
import { NOME_DO_CAMPO, type CampoOrganizado, type EtapaDoCartao, type Mudanca } from './organizacao-ia-regras.js';

export const ID_RELATORIO = 'organizacao-ia-relatorio';

export const relatorioLigado = (slug: string, raw: string | undefined = process.env.ORGANIZACAO_IA_RELATORIO_SLUGS): boolean => automacaoLigada(slug, ID_RELATORIO, raw);

/** O que estas mudanças alteraram de algo que a equipe já tinha preenchido (vazio = nada a relatar). */
export function ajustesNoPreenchido(mudancas: readonly Mudanca[], meus: Partial<Record<CampoOrganizado, string>>, etapa: EtapaDoCartao): string[] {
  const linhas: string[] = [];
  for (const m of mudancas) {
    if (m.tipo === 'campo') {
      if (m.antes !== null && m.antes !== meus[m.campo]) linhas.push(`${NOME_DO_CAMPO[m.campo]}: ${m.antes} → ${m.depois}`);
    } else if (!m.soCampos && etapa !== 'ENTRADA') {
      const detalhe = m.motivoDePerda ?? (m.retomarEm ? `retomar em ${m.retomarEm.split('-').reverse().join('/')}` : m.dataRecusada ? 'data fora do prazo, sem «Retomar em»' : m.origemDaData === 'sem_data' ? 'sem data para retomar' : null);
      linhas.push(`Etapa: ${m.antes} → ${m.depois}${detalhe ? ` (${detalhe})` : ''}`);
    }
  }
  return linhas;
}

export function blocoDoCartao(link: string | null, leadId: number, nome: string, linhas: readonly string[]): string {
  return [`*${nome}* ${link ?? `cartão ${leadId}`}`, ...linhas].join('\n');
}

const TITULO = '*Ajustes da IA em cartões que a equipe já tinha preenchido*';
/** `enviarPelaEvolution` corta o texto aqui e devolve ok */
const MAX_POR_MENSAGEM = 1500;

/** As mensagens do relatório: cada uma cabe na Evolution e nenhum cartão é cortado no meio. */
export function partesDoRelatorio(blocos: readonly string[]): string[] {
  const partes: string[] = [];
  let atual = TITULO;
  for (const bloco of blocos) {
    // um bloco sozinho maior que a mensagem não existe na prática (link + 2 linhas); se existir, é fatiado em vez de sumir
    for (let i = 0; i < bloco.length; i += MAX_POR_MENSAGEM - TITULO.length - 2) {
      const pedaco = bloco.slice(i, i + MAX_POR_MENSAGEM - TITULO.length - 2);
      if (atual.length + 2 + pedaco.length > MAX_POR_MENSAGEM) {
        partes.push(atual);
        atual = TITULO;
      }
      atual += `\n\n${pedaco}`;
    }
  }
  if (atual !== TITULO) partes.push(atual);
  return partes;
}

/** Manda ao grupo pela Evolution. `false` = sem configuração ou falhou (já logado). Nunca lança. */
export async function enviarRelatorio(grupo: string, texto: string): Promise<boolean> {
  const url = process.env.ORGANIZACAO_IA_RELATORIO_EVOLUTION_URL;
  const header = process.env.ORGANIZACAO_IA_RELATORIO_EVOLUTION_HEADER || process.env.EVOLUTION_ALERT_HEADER;
  const valor = process.env.ORGANIZACAO_IA_RELATORIO_EVOLUTION_VALUE || process.env.EVOLUTION_ALERT_VALUE;
  if (!url || !header || !valor) {
    logger.warn('organizacao-ia: relatório ligado mas sem ORGANIZACAO_IA_RELATORIO_EVOLUTION_URL/HEADER/VALUE — não mandei (o texto está no diário)');
    return false;
  }
  return enviarPelaEvolution({ url, header, valor, numero: grupo, texto });
}
