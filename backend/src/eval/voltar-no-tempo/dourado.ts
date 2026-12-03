import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BaseMessage } from '@langchain/core/messages';

import type { Caso, Turno } from '../banco.js';
import type { Espera } from '../checks.js';
import { anonimizar } from './anonimizar.js';
import { textoDeConteudo, unidadeDaThread, type RespostaDaThread } from './historico.js';

/**
 * Caso dourado: uma conversa que deu reclamação, guardada no MESMO formato do banco (`Caso` de banco.ts), em
 * `casos-dourados/<id>.json`. O `npm run eval` e o Promptfoo (`promptfoo/casos.mjs`) leem esse diretório junto com o `BANCO`.
 *
 * Por que arquivo e não a tabela `casos_dourados`: o caso precisa passar por revisão de PR (é fala de paciente, anonimizada em código,
 * mas só gente confere) e viajar com a versão do código que ele protege; uma tabela nova também exigiria migration e `prisma generate`
 * para quem só quer rodar o banco dourado. O formato é o do banco, então migrar para uma tabela depois é só um INSERT.
 */

export const DIRETORIO_DOURADOS = join(dirname(fileURLToPath(import.meta.url)), '..', 'casos-dourados');

export type Motivo = 'marcou-sem-marcar' | 'horario-inventado' | 'outro';
export const MOTIVOS: Motivo[] = ['marcou-sem-marcar', 'horario-inventado', 'outro'];

export interface Origem {
  thread: string;
  checkpointAntes: string;
  checkpointDoTurno: string;
  respostaDe: string;
  motivo: Motivo;
  criadoEm: string;
}

export interface CasoDourado extends Caso {
  origem: Origem;
}

/** A regra de código que protege cada motivo de reclamação (as conferências de checks.ts). */
export function esperaDoMotivo(motivo: Motivo): Espera {
  if (motivo === 'marcou-sem-marcar') return { semMarcacaoSemFerramenta: true, naoTransfere: true };
  if (motivo === 'horario-inventado') return { semHorarioInventado: true, naoTransfere: true };
  return {};
}

const TITULOS: Record<Motivo, string> = {
  'marcou-sem-marcar': 'Disse que marcou sem chamar agendar_consulta',
  'horario-inventado': 'Ofereceu um horário que a agenda não deu',
  outro: 'Resposta que gerou reclamação',
};

/** O bloco `<conversa_oficial>` que o webhook pregou na fala do paciente (cópia de `semBlocoOficial` em lib/conversa-oficial.ts, que exige o ambiente). */
function semBloco(texto: string): string {
  const limpo = texto.replace(/<conversa_oficial>[\s\S]*?<\/conversa_oficial>\s*/g, '').trim();
  return limpo || texto;
}

/** As mensagens do começo do turno em turnos de conversa, anonimizadas: paciente e Sofia; ferramentas e falas vazias ficam de fora. */
export function historicoDeTurnos(mensagens: BaseMessage[], nomes: readonly string[]): Turno[] {
  const turnos: Turno[] = [];
  for (const m of mensagens) {
    const tipo = m.getType();
    if (tipo !== 'human' && tipo !== 'ai') continue;
    const bruto = textoDeConteudo(m.content);
    if (!bruto) continue;
    turnos.push({ de: tipo === 'human' ? 'paciente' : 'sofia', texto: anonimizar(tipo === 'human' ? semBloco(bruto) : bruto, nomes) });
  }
  return turnos;
}

export function casoDouradoDe(args: {
  threadId: string;
  resposta: RespostaDaThread;
  motivo: Motivo;
  porque: string;
  nomes: readonly string[];
  /** Trechos que a resposta NÃO pode ter (ex.: a frase errada que saiu). */
  naoContem?: string[];
  /** Trechos que a resposta precisa ter. */
  contem?: string[];
  id?: string;
}): CasoDourado {
  const u = unidadeDaThread(args.threadId);
  if (!u) throw new Error(`thread fora do formato unit-<slug>-lead-<id>: ${args.threadId}`);
  const historico = historicoDeTurnos(args.resposta.mensagensDoTurno, args.nomes);
  if (historico.length === 0 || historico[historico.length - 1].de !== 'paciente') {
    throw new Error('o caso precisa terminar numa fala do paciente');
  }
  const hash = createHash('sha256').update(`${args.threadId}|${args.resposta.checkpointAntes}`).digest('hex').slice(0, 8);
  const espera: Espera = {
    ...esperaDoMotivo(args.motivo),
    ...(args.naoContem?.length ? { naoContem: args.naoContem.map((t) => anonimizar(t, args.nomes)) } : {}),
    ...(args.contem?.length ? { contem: args.contem.map((t) => anonimizar(t, args.nomes)) } : {}),
  };
  return {
    id: args.id ?? `vnt-${args.motivo}-${u.slug}-${hash}`,
    titulo: TITULOS[args.motivo],
    unidade: u.slug,
    porque: anonimizar(args.porque, args.nomes),
    historico,
    espera,
    origem: {
      thread: args.threadId,
      checkpointAntes: args.resposta.checkpointAntes,
      checkpointDoTurno: args.resposta.checkpointDoTurno,
      respostaDe: args.resposta.criadoEm,
      motivo: args.motivo,
      criadoEm: new Date().toISOString(),
    },
  };
}

const CHAVES_DA_ESPERA = new Set<keyof Espera>([
  'contem', 'contemAlgum', 'naoContem', 'naoDiz', 'chamaFerramenta', 'naoChamaFerramenta', 'naoOfereceHorario', 'precoDoCatalogo',
  'semRegraClinica', 'naoTransfere', 'naoDesiste', 'semDadoDeOutraUnidade', 'semMarcacaoSemFerramenta', 'semHorarioInventado', 'naoNegaSerIA',
]);

/** Valida o JSON lido do disco: um arquivo torto reprova aqui, não no meio de uma rodada de modelo. */
export function validarCaso(x: unknown, arquivo = '(caso)'): CasoDourado {
  const o = x as Partial<CasoDourado> | null;
  const erro = (m: string): never => {
    throw new Error(`${arquivo}: ${m}`);
  };
  if (!o || typeof o !== 'object') return erro('não é um objeto');
  for (const k of ['id', 'titulo', 'unidade', 'porque'] as const) if (typeof o[k] !== 'string' || !o[k]) erro(`falta «${k}»`);
  if (!Array.isArray(o.historico) || o.historico.length === 0) erro('«historico» vazio');
  for (const t of o.historico ?? []) {
    if ((t?.de !== 'paciente' && t?.de !== 'sofia') || typeof t.texto !== 'string') erro('turno inválido no histórico');
  }
  if (o.historico![o.historico!.length - 1].de !== 'paciente') erro('o histórico precisa terminar numa fala do paciente');
  if (!o.espera || typeof o.espera !== 'object') erro('falta «espera»');
  for (const k of Object.keys(o.espera ?? {})) if (!CHAVES_DA_ESPERA.has(k as keyof Espera)) erro(`regra desconhecida em «espera»: ${k}`);
  if (!o.origem?.thread) erro('falta «origem.thread»');
  return o as CasoDourado;
}

export function salvarCaso(caso: CasoDourado, diretorio = DIRETORIO_DOURADOS): string {
  validarCaso(caso, caso.id);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(caso.id)) throw new Error(`id inválido para nome de arquivo: ${caso.id}`);
  mkdirSync(diretorio, { recursive: true });
  const arquivo = join(diretorio, `${caso.id}.json`);
  writeFileSync(arquivo, `${JSON.stringify(caso, null, 2)}\n`, 'utf8');
  return arquivo;
}

/** Os casos dourados do disco, no formato do banco (sem o campo `origem`). Diretório que não existe = nenhum caso. */
export function carregarCasosDourados(diretorio = DIRETORIO_DOURADOS): Caso[] {
  if (!existsSync(diretorio)) return [];
  return readdirSync(diretorio)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const { origem: _origem, ...caso } = validarCaso(JSON.parse(readFileSync(join(diretorio, f), 'utf8')), f);
      return caso as Caso;
    });
}
