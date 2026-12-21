/**
 * O PREPARO DO LOGIN DE TREINAMENTO NA CONTA 2 (21/12/2026): a conta de demonstração do CRM ganha o que falta para o usuário 20 («Atendente Treinamento») ver, só com dado de teste,
 * as telas que na conta 1 ficam fora da avaliação: a faixa «pausar a Sofia», o «!» e o ⚠ de mensagem que não saiu, o sino de avisos, as Tarefas e o 📅 Cadastrar e agendar.
 * (O Resgate fica de fora: precisa escrever no Caixa e é decisão à parte.)
 *
 * NADA aqui toca a conta 1, o Kommo, a Meta nem a franquia de verdade. O que o preparo faz, em ordem (cada passo se desfaz):
 *  1. a unidade de demonstração passa a ATIVA (`units.is_active`): Tarefas e 📅 respondem 404 com a unidade inativa;
 *  2. a chave `chatwoot-cadastrar-agendar` da unidade vira «ligado» (sem linha na tela de automações ela é «desligado» e o 📅 não aparece). A franquia da unidade de demonstração é a de MENTIRA
 *     (`agenda-demo.ts`): só vale com `demo: true` já carregado no servidor, por isso sem a persona aplicada o preparo RECUSA gravar;
 *  3. 3 conversas de teste na caixa 6, com telefone fictício (DDD 00, que não existe), marcadas como semente (`demo-semente`: o servidor ignora os eventos delas e as varreduras de fundo as pulam):
 *     uma para a faixa verde, uma com mensagem de saída marcada como FALHA (motivo 130472) e uma já pausada (faixa laranja). Mensagem só é escrita com o `webhook_url` da caixa VAZIO (senão a
 *     Evolution entregaria);
 *  4. 4 avisos de teste no sino, com chave `treino:…`, gerados pela MESMA regra do sino (`detectar`), para a tela ter o que mostrar sem esperar a varredura.
 * Quem coloca o usuário 20 na conta 2 e na caixa 6 é o `ops/preparar-treino-conta2-joao.sh` (Rails, mesmo padrão dos outros logins). A chave `CRM_AVISOS_CONTAS=2` fica no `.env`, não aqui.
 *
 * Tudo é por PORTAS (banco e Chatwoot), para o teste usar o falso. Simula por padrão; só `aplicar` grava. `desfazer` apaga SÓ o que este preparo criou.
 */
import { detectar, type ConversaVarrida, type NovoAviso } from './crm-avisos.js';
import { relogioNoFuso } from './crm-avisos.js';
import { ATRIBUTO_DA_SEMENTE, ETIQUETA_DA_SEMENTE, PREFIXO_DO_IDENTIFICADOR } from './modo-demonstracao.js';
import type { PortaDaSemente } from './demo-hortolandia/semente.js';

export const CONTA_DO_TREINO = 2;
export const CAIXA_DO_TREINO = 6;
export const USUARIO_DO_TREINO = 20;
export const SLUG_DA_DEMO = 'demo-hortolandia';
export const SLUG_ANTIGO_DA_DEMO = 'clinica-demonstracao';
export const AUTOMACAO_DO_AGENDAR = 'chatwoot-cadastrar-agendar';
/** Quem gravou o estado da automação: é por isto que o desfazer sabe que a linha é nossa. */
export const AUTOR_DO_PREPARO = 'preparar-treino-conta2';
export const PREFIXO_DA_CHAVE = 'treino:';
export const ERRO_DE_TESTE = "130472: User's number is part of an experiment";
export const FUSO_DO_TREINO = 'America/Sao_Paulo';

export interface ConversaDeTeste {
  n: number;
  nome: string;
  telefone: string;
  etiquetas: string[];
  /** `p` = o paciente escreveu (entrada); `c` = a clínica escreveu (saída) */
  mensagens: Array<['p' | 'c', string]>;
  /** a ÚLTIMA mensagem de saída é marcada como falha com este motivo */
  falha?: string;
}

/** Telefone fictício: DDD 00 não existe no Brasil, então nenhum WhatsApp real corresponde a estes números. */
export const CONVERSAS_DE_TESTE: readonly ConversaDeTeste[] = [
  { n: 1, nome: 'Paciente Treino Um', telefone: '+5500900000001', etiquetas: [], mensagens: [['p', 'Oi, quero saber o valor da consulta (conversa de teste do treinamento).']] },
  {
    n: 2,
    nome: 'Paciente Treino Dois',
    telefone: '+5500900000002',
    etiquetas: [],
    mensagens: [['p', 'Boa tarde, queria marcar uma avaliação (conversa de teste).'], ['c', 'Olá! Aqui é a clínica. Qual dia fica melhor para você? (conversa de teste)']],
    falha: ERRO_DE_TESTE,
  },
  { n: 3, nome: 'Paciente Treino Três', telefone: '+5500900000003', etiquetas: ['ia-pausada'], mensagens: [['p', 'Já estou sendo atendido pela equipe (conversa de teste).']] },
];

export const identificadorDoTeste = (n: number): string => `${PREFIXO_DO_IDENTIFICADOR}treino-${n}`;

export interface UnidadeDoTreino {
  id: string;
  slug: string;
  ativa: boolean;
}

export interface EstadoGravado {
  estado: string;
  atualizadoPor: string | null;
}

export interface AvisoParaGravar {
  tipo: string;
  grupo: string;
  urgente: boolean;
  alcance: string;
  titulo: string;
  texto: string;
  contatoNome: string | null;
  caixaId: number | null;
  conversaId: number | null;
  chave: string;
  ocorridoEm: Date;
}

/** O banco do agente, por portas. */
export interface BancoDoTreino {
  unidade(slugs: readonly string[]): Promise<UnidadeDoTreino | null>;
  definirAtiva(unitId: string, ativa: boolean): Promise<void>;
  estadoDaAutomacao(unitId: string, automacao: string): Promise<EstadoGravado | null>;
  gravarEstado(unitId: string, automacao: string, estado: string, por: string): Promise<void>;
  apagarEstado(unitId: string, automacao: string): Promise<void>;
  /** quantos avisos `treino:` já existem na conta */
  contarAvisos(conta: number): Promise<number>;
  criarAvisos(conta: number, avisos: readonly AvisoParaGravar[]): Promise<number>;
  apagarAvisos(conta: number): Promise<number>;
}

export interface OpcoesDoTreino {
  aplicar: boolean;
  desfazer: boolean;
  /** o servidor tem a unidade `demo-hortolandia` carregada com `demo: true` (franquia de mentira)? */
  demoCarregada: boolean;
  agora?: Date;
  dizer?: (linha: string) => void;
}

export interface RelatorioDoTreino {
  linhas: string[];
  /** o que o preparo não pôde fazer (aparece também nas linhas) */
  bloqueios: string[];
  conversas: Record<number, number | null>;
}

const lista = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.payload) ? r.payload : Array.isArray(r?.data?.payload) ? r.data.payload : Array.isArray(r?.payload?.contacts) ? r.payload.contacts : []);

function contatoCriado(r: any): { id: number; sourceId: string | null } {
  const c = r?.payload?.contact ?? r?.contact ?? r?.payload ?? r;
  const ci = r?.payload?.contact_inbox ?? r?.contact_inbox ?? c?.contact_inboxes?.[0] ?? null;
  return { id: Number(c?.id), sourceId: typeof ci?.source_id === 'string' ? ci.source_id : null };
}

/** Os 4 avisos de teste, pela MESMA regra do sino (`detectar`), sobre conversas inventadas. `conv` = o id da conversa de teste de cada um (null enquanto ainda não existe). */
export function avisosDeTeste(agora: Date, conv: Readonly<Record<number, number | null>>): { avisos: AvisoParaGravar[]; fora: string[] } {
  const agoraMs = agora.getTime();
  const seg = Math.floor(agoraMs / 1000);
  const dia = relogioNoFuso(agoraMs, FUSO_DO_TREINO).dia;
  const base = (n: number, extra: Partial<ConversaVarrida>): ConversaVarrida => ({
    id: conv[n] ?? 0, caixaId: CAIXA_DO_TREINO, status: 'open', canal: 'Channel::Api', criadaEmSeg: seg - 3600, atividadeEmSeg: seg - 30, esperandoDesdeSeg: null, etiquetas: [],
    etapa: '', retomarEm: '', atribuidoId: null, contatoNome: CONVERSAS_DE_TESTE.find((c) => c.n === n)?.nome ?? null, ehGrupo: false, ultima: null, ...extra,
  });
  const fonte: ConversaVarrida[] = [
    base(1, { esperandoDesdeSeg: seg - 12 * 60 }),
    base(2, { ultima: { id: 1, tipo: 1, privada: false, falhou: true, semConfirmacao: false, criadaEmSeg: seg - 90, erro: ERRO_DE_TESTE } }),
    base(3, { etiquetas: ['esperando-humano'] }),
    base(1, { etiquetas: ['anuncio'], criadaEmSeg: seg - 120 }),
  ];
  const avisos: AvisoParaGravar[] = [];
  const fora: string[] = [];
  const nomes = ['paciente esperando', 'mensagem não enviada', 'Sofia passou', 'lead de anúncio'];
  const esperados = ['esperando', 'nao_enviada', 'sofia_passou', 'lead_anuncio'];
  fonte.forEach((c, i) => {
    const achado: NovoAviso | undefined = detectar(c, CONTA_DO_TREINO, agoraMs, FUSO_DO_TREINO).find((a) => a.tipo === esperados[i]);
    if (!achado) {
      fora.push(`${nomes[i]}: a regra do sino não gera agora (o «paciente esperando» só vale das 07h às 20h; hoje ${dia})`);
      return;
    }
    avisos.push({
      tipo: achado.tipo, grupo: achado.grupo, urgente: achado.urgente, alcance: achado.alcance, titulo: achado.titulo, texto: achado.texto, contatoNome: achado.contatoNome,
      caixaId: achado.caixaId, conversaId: c.id > 0 ? c.id : null, chave: `${PREFIXO_DA_CHAVE}${achado.chave}`, ocorridoEm: achado.ocorridoEm,
    });
  });
  return { avisos, fora };
}

/**
 * Prepara (ou desfaz) a conta de demonstração para o login de treinamento. `aplicar: false` só LÊ e diz o que faria. Lança quando a barreira de segurança não passa
 * (conta que não é a 2, caixa que não é API, unidade sem `demo: true` na hora de gravar).
 */
export async function prepararTreino(banco: BancoDoTreino, chat: PortaDaSemente, o: OpcoesDoTreino): Promise<RelatorioDoTreino> {
  if (chat.conta !== CONTA_DO_TREINO) throw new Error(`recuso: o preparo só roda na conta ${CONTA_DO_TREINO} (a da demonstração), e esta porta é da conta ${chat.conta}`);
  const rel: RelatorioDoTreino = { linhas: [], bloqueios: [], conversas: {} };
  const dizer = (l: string): void => {
    rel.linhas.push(l);
    o.dizer?.(l);
  };
  const quem = o.aplicar ? 'FEZ' : 'FARIA';
  const agora = o.agora ?? new Date();

  const unit = await banco.unidade([SLUG_DA_DEMO, SLUG_ANTIGO_DA_DEMO]);
  if (!unit) throw new Error(`não achei a unidade «${SLUG_DA_DEMO}» nem «${SLUG_ANTIGO_DA_DEMO}»`);
  dizer(`unidade: ${unit.slug} · ativa ${unit.ativa ? 'sim' : 'não'}`);

  const demoOk = unit.slug === SLUG_DA_DEMO && o.demoCarregada;
  if (!demoOk && !o.desfazer) {
    const b = `a unidade ainda não é a demonstração com franquia de MENTIRA (slug ${unit.slug}, demo carregado: ${o.demoCarregada ? 'sim' : 'não'}): aplique antes «ops/demo-hortolandia-joao.sh persona --aplicar» e espere ~1 min`;
    rel.bloqueios.push(b);
    dizer(`BLOQUEIO: ${b}`);
    if (o.aplicar) throw new Error(`recuso gravar: ${b}`);
  }

  const caixa = await chat.get(`inboxes/${CAIXA_DO_TREINO}`);
  if (!caixa || Number(caixa.id) !== CAIXA_DO_TREINO) throw new Error(`a caixa ${CAIXA_DO_TREINO} não existe na conta ${CONTA_DO_TREINO}`);
  if (String(caixa.channel_type) !== 'Channel::Api') throw new Error(`a caixa ${CAIXA_DO_TREINO} não é um canal API (${String(caixa.channel_type)}): recuso`);
  const pontePronta = typeof caixa.webhook_url === 'string' && caixa.webhook_url.trim() !== '';
  dizer(`caixa ${CAIXA_DO_TREINO}: canal API · webhook ${pontePronta ? 'PREENCHIDO (não escrevo mensagem nem crio conversa)' : 'vazio (nada sai para paciente)'}`);

  // ── 1 e 2: a unidade (ativa) e a chave do 📅 ──────────────────────────────────────────────────────
  const gravado = await banco.estadoDaAutomacao(unit.id, AUTOMACAO_DO_AGENDAR);
  if (o.desfazer) {
    if (unit.ativa) {
      dizer(`${o.aplicar ? 'DESFEZ' : 'DESFARIA'}: unidade ${unit.slug} volta a INATIVA (como a persona a grava)`);
      if (o.aplicar) await banco.definirAtiva(unit.id, false);
    } else dizer('unidade: já está inativa');
    if (gravado && gravado.atualizadoPor === AUTOR_DO_PREPARO) {
      dizer(`${o.aplicar ? 'DESFEZ' : 'DESFARIA'}: a chave ${AUTOMACAO_DO_AGENDAR} (estava «${gravado.estado}», gravada por este preparo) é apagada`);
      if (o.aplicar) await banco.apagarEstado(unit.id, AUTOMACAO_DO_AGENDAR);
    } else dizer(`chave ${AUTOMACAO_DO_AGENDAR}: ${gravado ? `existe («${gravado.estado}») e NÃO é deste preparo: não mexo` : 'não existe: nada a desfazer'}`);
  } else {
    if (unit.ativa) dizer('unidade: já está ativa');
    else {
      dizer(`${quem}: unidade ${unit.slug} passa a ATIVA (Tarefas e 📅 respondem 404 com ela inativa)`);
      if (o.aplicar) await banco.definirAtiva(unit.id, true);
    }
    if (!gravado) {
      dizer(`${quem}: chave ${AUTOMACAO_DO_AGENDAR} = ligado (hoje sem linha: «desligado»)`);
      if (o.aplicar) await banco.gravarEstado(unit.id, AUTOMACAO_DO_AGENDAR, 'ligado', AUTOR_DO_PREPARO);
    } else if (gravado.estado === 'ligado') dizer(`chave ${AUTOMACAO_DO_AGENDAR}: já está ligado`);
    else {
      const b = `a chave ${AUTOMACAO_DO_AGENDAR} já existe como «${gravado.estado}» (de outra mão): não sobrescrevo, o 📅 não vai aparecer até alguém decidir`;
      rel.bloqueios.push(b);
      dizer(`BLOQUEIO: ${b}`);
    }
  }

  // ── 3: as conversas de teste ─────────────────────────────────────────────────────────────────────
  const achar = async (n: number): Promise<{ contato: number; conversa: number | null } | null> => {
    const ident = identificadorDoTeste(n);
    const c = lista(await chat.get('contacts/search', { q: ident })).find((x: any) => String(x?.identifier ?? '') === ident && x?.custom_attributes?.[ATRIBUTO_DA_SEMENTE] === true);
    if (!c) return null;
    const convs = lista(await chat.get(`contacts/${c.id}/conversations`)).filter((x: any) => Number(x?.inbox_id) === CAIXA_DO_TREINO);
    return { contato: Number(c.id), conversa: convs[0] ? Number(convs[0].id) : null };
  };

  if (o.desfazer) {
    let apagados = 0;
    for (const t of CONVERSAS_DE_TESTE) {
      const a = await achar(t.n);
      if (!a) continue;
      dizer(`${o.aplicar ? 'APAGOU' : 'APAGARIA'}: ${identificadorDoTeste(t.n)} (contato ${a.contato}${a.conversa ? `, conversa ${a.conversa}` : ''}) e a conversa dele`);
      if (o.aplicar) await chat.del(`contacts/${a.contato}`);
      apagados++;
    }
    dizer(`conversas de teste ${o.aplicar ? 'apagadas' : 'a apagar'}: ${apagados}. Etiqueta «${ETIQUETA_DA_SEMENTE}» fica (é do CRM).`);
  } else {
    const etiquetasDaConta = new Set(lista(await chat.get('labels')).map((l: any) => String(l?.title ?? '')));
    const precisam = [...new Set([ETIQUETA_DA_SEMENTE, ...CONVERSAS_DE_TESTE.flatMap((c) => c.etiquetas)])];
    for (const e of precisam) {
      if (etiquetasDaConta.has(e)) continue;
      dizer(`${quem}: criar etiqueta «${e}»`);
      if (o.aplicar) await chat.post('labels', { title: e, description: e === ETIQUETA_DA_SEMENTE ? 'Conversa inventada: nunca recebe mensagem' : e, color: '#8B8D98', show_on_sidebar: false });
    }
    for (const t of CONVERSAS_DE_TESTE) {
      const ident = identificadorDoTeste(t.n);
      const ja = await achar(t.n);
      if (ja?.conversa) {
        dizer(`${ident}: já existe (contato ${ja.contato}, conversa ${ja.conversa}): nada a fazer`);
        rel.conversas[t.n] = ja.conversa;
        continue;
      }
      if (pontePronta) {
        const b = `${ident}: o webhook da caixa ${CAIXA_DO_TREINO} está preenchido: NÃO crio conversa com mensagem (seria entregue pela Evolution)`;
        rel.bloqueios.push(b);
        dizer(`BLOQUEIO: ${b}`);
        rel.conversas[t.n] = null;
        continue;
      }
      dizer(`${quem}: criar ${ident} · ${t.nome} · telefone fictício · ${t.mensagens.length} mensagem(ns)${t.falha ? ' · a última de saída marcada como FALHA' : ''}${t.etiquetas.length ? ` · etiqueta ${t.etiquetas.join(',')}` : ''}`);
      if (!o.aplicar) {
        rel.conversas[t.n] = null;
        continue;
      }
      let contato = ja?.contato ?? null;
      let sourceId: string | null = null;
      if (contato === null) {
        const novo = contatoCriado(
          await chat.post('contacts', { inbox_id: CAIXA_DO_TREINO, name: t.nome, identifier: ident, phone_number: t.telefone, custom_attributes: { [ATRIBUTO_DA_SEMENTE]: true } }),
        );
        if (!Number.isInteger(novo.id) || novo.id <= 0) throw new Error(`o Chatwoot não devolveu o id do contato ${ident}`);
        contato = novo.id;
        sourceId = novo.sourceId;
      }
      if (!sourceId) {
        const c = await chat.get(`contacts/${contato}`);
        sourceId = String((c?.payload ?? c)?.contact_inboxes?.find((x: any) => Number(x?.inbox?.id) === CAIXA_DO_TREINO)?.source_id ?? '') || null;
      }
      if (!sourceId) throw new Error(`o Chatwoot não devolveu o source_id do contato ${ident}`);
      // a conversa nasce JÁ marcada como semente (atributo na criação: nenhum evento chega antes da marca)
      const conv = await chat.post('conversations', { source_id: sourceId, inbox_id: CAIXA_DO_TREINO, contact_id: contato, status: 'open', custom_attributes: { [ATRIBUTO_DA_SEMENTE]: true } });
      const convId = Number(conv?.id);
      if (!Number.isInteger(convId) || convId <= 0) throw new Error(`o Chatwoot não devolveu o id da conversa de ${ident}`);
      rel.conversas[t.n] = convId;
      await chat.post(`conversations/${convId}/labels`, { labels: [...new Set([ETIQUETA_DA_SEMENTE, ...t.etiquetas])] });
      let ultimaDeSaida: number | null = null;
      for (const [lado, texto] of t.mensagens) {
        const m = await chat.post(`conversations/${convId}/messages`, { content: texto, message_type: lado === 'p' ? 'incoming' : 'outgoing', private: false });
        if (lado === 'c') ultimaDeSaida = Number(m?.id) || null;
      }
      if (t.falha) {
        if (!ultimaDeSaida) dizer(`${ident}: não achei o id da mensagem de saída para marcar a falha`);
        else {
          try {
            await chat.patch(`conversations/${convId}/messages/${ultimaDeSaida}`, { status: 'failed', external_error: t.falha });
            const lidas = lista(await chat.get(`conversations/${convId}/messages`));
            const m = lidas.find((x: any) => Number(x?.id) === ultimaDeSaida);
            const marcou = m?.status === 'failed' || m?.status === 3;
            dizer(marcou ? `${ident}: mensagem ${ultimaDeSaida} marcada como falha (conferido na releitura)` : `${ident}: pedi a falha da mensagem ${ultimaDeSaida}, mas a releitura NÃO a mostra como falha: confira a mão`);
            if (!marcou) rel.bloqueios.push(`${ident}: a falha da mensagem não ficou marcada`);
          } catch (e) {
            const b = `${ident}: o Chatwoot recusou marcar a mensagem como falha (${String((e as Error)?.message ?? e).slice(0, 120)}): o «!» desta conversa não vai aparecer`;
            rel.bloqueios.push(b);
            dizer(`BLOQUEIO: ${b}`);
          }
        }
      }
    }
  }

  // ── 4: os avisos do sino ─────────────────────────────────────────────────────────────────────────
  if (o.desfazer) {
    const n = await banco.contarAvisos(CONTA_DO_TREINO);
    dizer(`${o.aplicar ? 'APAGOU' : 'APAGARIA'}: ${n} aviso(s) do sino com chave «${PREFIXO_DA_CHAVE}…» na conta ${CONTA_DO_TREINO}`);
    if (o.aplicar && n) await banco.apagarAvisos(CONTA_DO_TREINO);
  } else {
    const antes = await banco.contarAvisos(CONTA_DO_TREINO);
    // sem conversa de teste ainda (simulação) o aviso levaria o id 0: só vale gravar com o id real
    const { avisos, fora } = avisosDeTeste(agora, rel.conversas);
    for (const f of fora) dizer(`aviso não gerado: ${f}`);
    const prontos = avisos.filter((a) => !o.aplicar || a.conversaId !== null);
    dizer(`avisos do sino «${PREFIXO_DA_CHAVE}…» na conta ${CONTA_DO_TREINO}: antes ${antes}; ${quem} gravar ${prontos.length} (tipos: ${prontos.map((a) => a.tipo).join(', ') || 'nenhum'})`);
    if (o.aplicar && prontos.length) {
      const feitos = await banco.criarAvisos(CONTA_DO_TREINO, prontos);
      dizer(`gravados ${feitos} (repetir não duplica: a chave é única por conta)`);
    }
    if (o.aplicar && avisos.length !== prontos.length) dizer('alguns avisos ficaram sem conversa de teste (a caixa tem webhook?): não gravei os que apontariam para uma conversa que não existe');
  }

  dizer(
    o.desfazer
      ? 'O usuário 20 sai da conta 2 e da caixa 6 pelo script ops/preparar-treino-conta2-joao.sh (--desfazer). Tire CRM_AVISOS_CONTAS=2 do .env.'
      : 'Falta no .env (João, antes do próximo deploy): CRM_AVISOS_CONTAS=2   (se já houver outra conta na lista, some a 2 a ela). O usuário 20 entra na conta 2 e na caixa 6 pelo ops/preparar-treino-conta2-joao.sh.',
  );
  return rel;
}
