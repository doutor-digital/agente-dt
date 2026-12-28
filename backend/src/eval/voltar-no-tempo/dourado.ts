import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

import type { BaseMessage } from '@langchain/core/messages';

import type { Caso, Turno } from '../banco.js';
import type { Espera } from '../checks.js';
import { achadosDeDadoPessoal, anonimizar } from './anonimizar.js';
import { horariosCitados } from '../checks.js';
import { textoDeConteudo, unidadeDaThread, type RespostaDaThread } from './historico.js';

/**
 * Caso dourado: uma conversa que deu reclamação, guardada no MESMO formato do banco (`Caso` de banco.ts), em `<id>.json`. O `npm run eval` e o
 * Promptfoo (`promptfoo/casos.mjs`) leem esse diretório junto com o `BANCO`.
 *
 * ATENÇÃO — este repositório é PÚBLICO: o caso dourado é fala de paciente (anonimizada em código, mas anonimização é melhor esforço) e
 * NUNCA é gravado dentro dele. O diretório padrão é `~/.vnt-casos` (0700; arquivos 0600), ou `VNT_CASOS_DIR`. `salvarCaso` recusa um diretório dentro
 * do repositório. Para uma conversa entrar no `BANCO` (versionado), a fala é reescrita À MÃO a partir do padrão da queixa — nunca copiada.
 */

/** O id vira nome de arquivo: minúsculas, dígitos e hífen. O CLI confere o slug da unidade antes de chamar o modelo. */
export const ID_VALIDO = /^[a-z0-9][a-z0-9-]*$/;

/** O caminho real, mesmo que ele ainda não exista: resolve o ancestral mais próximo que existe (segue link simbólico) e recoloca o resto. */
function caminhoReal(p: string): string {
  const resto: string[] = [];
  let atual = resolve(p);
  while (!existsSync(atual) && dirname(atual) !== atual) {
    resto.unshift(basename(atual));
    atual = dirname(atual);
  }
  return join(existsSync(atual) ? realpathSync(atual) : atual, ...resto);
}

export const DIRETORIO_DOURADOS = process.env.VNT_CASOS_DIR ? resolve(process.env.VNT_CASOS_DIR) : join(homedir(), '.vnt-casos');

/**
 * O diretório está dentro de ALGUM repositório git (este, o checkout principal visto de um worktree, outro qualquer)? Sobe do caminho REAL (link simbólico
 * conta) até achar um `.git` (pasta ou arquivo de worktree). Gravar fala de paciente ali é o que este módulo existe para impedir: o repositório do projeto é PÚBLICO.
 */
export function dentroDoRepositorio(diretorio: string): boolean {
  for (let d = caminhoReal(diretorio); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return true;
    if (dirname(d) === d) return false;
  }
}

/**
 * Os casos locais (`~/.vnt-casos`) só entram no `npm run eval` e no Promptfoo quando alguém PEDE: `--casos-locais` ou `VNT_CASOS=1`. Sem isso, rodar o eval
 * (que manda as falas ao provedor do modelo) não carrega fala de paciente por acidente.
 */
export function casosLocaisPedidos(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): boolean {
  return argv.includes('--casos-locais') || env.VNT_CASOS === '1';
}

export function carregarCasosLocaisSePedido(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): Caso[] {
  return casosLocaisPedidos(argv, env) ? carregarCasosDourados(undefined, { estrito: false }) : [];
}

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
  // o hash NÃO leva o id da thread (o id do lead é numérico: com ele no hash, quem tem o arquivo o recupera por força bruta); o checkpoint basta para ser único
  const hash = createHash('sha256').update(args.resposta.checkpointAntes).digest('hex').slice(0, 8);
  // o trecho é comparado com a saída REAL do modelo: se a anonimização o mudasse, a regra nunca casaria (um `naoContem` passaria sempre — falso verde). Falha em voz alta.
  const trecho = (t: string, flag: string) => {
    if (anonimizar(t, args.nomes) !== t) throw new Error(`${flag} «${t.slice(0, 40)}» tem nome, telefone ou número que a anonimização trocaria: a regra nunca casaria. Use um trecho sem dado de paciente`);
    return t;
  };
  const espera: Espera = {
    ...esperaDoMotivo(args.motivo),
    ...(args.naoContem?.length ? { naoContem: args.naoContem.map((t) => trecho(t, '--nao-contem')) } : {}),
    ...(args.contem?.length ? { contem: args.contem.map((t) => trecho(t, '--contem')) } : {}),
  };
  const caso: CasoDourado = {
    id: args.id ?? `vnt-${args.motivo}-${u.slug}-${hash}`,
    titulo: TITULOS[args.motivo],
    unidade: u.slug,
    porque: anonimizar(args.porque, args.nomes),
    historico,
    espera,
    origem: {
      // o id do lead do Kommo NÃO vai no arquivo, nem em hash (recuperável por força bruta): só a unidade e um hash do checkpoint
      thread: `${u.slug}#${createHash('sha256').update(args.resposta.checkpointAntes).digest('hex').slice(0, 12)}`,
      checkpointAntes: args.resposta.checkpointAntes,
      checkpointDoTurno: args.resposta.checkpointDoTurno,
      respostaDe: args.resposta.criadoEm,
      motivo: args.motivo,
      criadoEm: new Date().toISOString(),
    },
  };
  // o detector independente, COM os nomes da conversa: um nome que a troca por palavra inteira deixou passar (ex.: «Mariana» na lista, «Maria» no texto) reprova aqui
  for (const texto of textosDoCaso(caso)) {
    const achados = achadosDeDadoPessoal(texto, args.nomes);
    if (achados.length) throw new Error(`o caso ainda tem dado pessoal (${achados.join('; ')}): reescreva essa fala à mão`);
  }
  return caso;
}

const CHAVES_DA_ESPERA = new Set<keyof Espera>([
  'contem', 'contemAlgum', 'naoContem', 'naoDiz', 'naoSeDiz', 'chamaFerramenta', 'naoChamaFerramenta', 'naoOfereceHorario', 'precoDoCatalogo',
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
  // um caso sem nenhuma regra passaria sempre no `eval` (só a juíza do Promptfoo o leria): falsa segurança
  if (Object.keys(o.espera ?? {}).length === 0) erro('«espera» sem nenhuma regra (use --contem/--nao-contem com o motivo «outro»)');
  if (!o.origem?.thread) erro('falta «origem.thread»');
  return o as CasoDourado;
}

/** Os textos do caso que vão para o arquivo (e que o detector de dado pessoal lê). */
const textosDoCaso = (c: CasoDourado): string[] => [c.titulo, c.porque, ...c.historico.map((t) => t.texto), ...Object.values(c.espera).flatMap((v) => (Array.isArray(v) ? v.map(String) : []))];

/**
 * Tudo que pode reprovar o salvamento, SEM gravar nada: o CLI chama isto antes de imprimir o relatório, para o erro vir no começo e não depois.
 * (1) caso válido e id que serve de nome de arquivo; (2) o diretório não é do repositório público; (3) o caso ainda não existe (a menos que `sobrescrever`);
 * (4) o detector de dado pessoal não acha mais nada no que vai para o arquivo.
 */
export function conferirAntesDeSalvar(caso: CasoDourado, diretorio = DIRETORIO_DOURADOS, opcoes: { sobrescrever?: boolean } = {}): string {
  validarCaso(caso, caso.id);
  if (!ID_VALIDO.test(caso.id)) throw new Error(`id inválido para nome de arquivo: ${caso.id}`);
  if (dentroDoRepositorio(diretorio)) {
    throw new Error(`${diretorio} fica dentro do repositório, que é PÚBLICO: fala de paciente não é gravada aqui. Use ~/.vnt-casos (padrão) ou VNT_CASOS_DIR fora do repositório`);
  }
  const arquivo = join(diretorio, `${caso.id}.json`);
  if (existsSync(arquivo) && !opcoes.sobrescrever) {
    throw new Error(`${arquivo} já existe (pode ter sido revisado à mão); use --sobrescrever para regravar`);
  }
  for (const [i, texto] of textosDoCaso(caso).entries()) {
    const achados = achadosDeDadoPessoal(texto);
    if (achados.length) throw new Error(`o caso ainda tem dado pessoal (${achados.join('; ')}) no trecho nº ${i + 1} do arquivo: reescreva essa fala à mão em vez de salvar`);
  }
  return arquivo;
}

export function salvarCaso(caso: CasoDourado, diretorio = DIRETORIO_DOURADOS, opcoes: { sobrescrever?: boolean } = {}): string {
  const arquivo = conferirAntesDeSalvar(caso, diretorio, opcoes);
  // pasta só do dono (0700) e arquivo só do dono (0600): fala de paciente não fica legível por outro usuário da máquina
  mkdirSync(diretorio, { recursive: true, mode: 0o700 });
  chmodSync(diretorio, 0o700);
  writeFileSync(arquivo, `${JSON.stringify(caso, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  chmodSync(arquivo, 0o600);
  return arquivo;
}

/**
 * Horários que só apareciam no RESULTADO de uma ferramenta de turno anterior («Horários CONFIRMADOS…: 09:00, 10:30»). O caso guarda só as falas
 * (paciente e Sofia): esses horários não vão junto, e ao repetir o turno a conferência `horario_inventado` os acharia «inventados». O CLI avisa.
 */
export function horariosSoNaFerramenta(mensagensDoTurno: BaseMessage[], historico: Turno[]): string[] {
  const nasFalas = new Set(historico.flatMap((t) => horariosCitados(t.texto)));
  const deFerramenta = mensagensDoTurno.filter((m) => m.getType() === 'tool').flatMap((m) => horariosCitados(textoDeConteudo(m.content)));
  return [...new Set(deFerramenta)].filter((h) => !nasFalas.has(h));
}

/**
 * Os casos dourados do disco, no formato do banco (sem o campo `origem`). Diretório que não existe = nenhum caso (o CI do repositório não tem nenhum: eles ficam em `~/.vnt-casos`).
 * `estrito` (padrão): arquivo torto estoura — é o que o teste de CI usa. `estrito: false` (o `eval` e o Promptfoo): o arquivo torto é
 * pulado com um aviso em stderr, para uma vírgula errada num caso revisado à mão não derrubar o banco fixo inteiro.
 */
export function carregarCasosDourados(diretorio = DIRETORIO_DOURADOS, opcoes: { estrito?: boolean } = {}): Caso[] {
  if (!existsSync(diretorio)) return [];
  const casos: Caso[] = [];
  for (const f of readdirSync(diretorio).filter((x) => x.endsWith('.json')).sort()) {
    try {
      const { origem: _origem, ...caso } = validarCaso(JSON.parse(readFileSync(join(diretorio, f), 'utf8')), f);
      casos.push(caso as Caso);
    } catch (e) {
      if (opcoes.estrito ?? true) throw e;
      console.error(`aviso: caso dourado ${f} ignorado — ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return casos;
}
