import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import {
  IDADE_MAXIMA_DO_REENVIO_MS,
  MAX_REENVIOS,
  esquecerReenviosDaFalha,
  reenviarAvisosDaFalhaPendentes,
  type DepsDoReenvioDaFalha,
} from './erro-passa-a-equipe-reenvio.js';
import {
  PREFIXO_DA_MARCA_DA_FALHA,
  avisarGrupoDaFalha,
  esquecerAlertasDaFalha,
  idDaMarcaDoAviso,
  prefixoDaMarcaDoAviso,
} from './erro-passa-a-equipe-aviso.js';
import type { Marcador, MarcaPendente } from './aviso-clinica-agendamento.js';
import type { ResultadoDoEnvio } from './alerta-whatsapp.js';
import type { MensagemOficial } from '../services/kommo-talks.service.js';
import { _semearParaTeste } from './automacoes-estado.js';

/**
 * O reenvio do alerta «paciente aguardando a equipe» que a Evolution recusou. Tudo com dublê: NENHUM envio real, nenhum banco, nenhum Kommo.
 * O marcador em memória imita o do banco (estados, tentativas, P2002 do id repetido, `houveRecente` que ignora pendente e desistido).
 */

const GRUPO = '120363000000000000@g.us';
const ENV: Partial<NodeJS.ProcessEnv> = {
  AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'clinica-modelo': GRUPO, 'clinica-b': '120363111111111111@g.us' }),
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL: 'https://evolucao.exemplo/message/sendText/instancia',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_HEADER: 'apikey',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_VALUE: 'segredo',
};
const unit = { id: 'u-teste', slug: 'clinica-modelo', kommoSubdomain: 'clinicamodelo', businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
const unitB = { id: 'u-b', slug: 'clinica-b', kommoSubdomain: 'clinicab', businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
const LEAD = 4242;
const AGORA = new Date('2026-12-09T23:05:00Z'); // 20:05 em São Paulo — a Evolution caiu à noite
const TEXTO = '🔔 *Paciente aguardando a equipe*\nMaria\nA Sofia passou esta conversa para vocês às 20:05. O paciente ainda não teve resposta.\nCartão: https://clinicamodelo.kommo.com/leads/detail/4242';

interface Marca {
  id: string;
  unitId: string;
  leadId: string;
  estado: string;
  payload: Record<string, unknown>;
  criadoEm: Date;
  origem: string;
}

/** O marcador do banco, em memória. `relogio` dá o «agora» da gravação (a idade da marca). */
function marcadorEmMemoria(relogio: () => Date) {
  const marcas = new Map<string, Marca>();
  const m: Marcador = {
    async reivindicar(id, a) {
      const ja = marcas.get(id);
      if (!ja) {
        marcas.set(id, { id, unitId: a.unitId, leadId: a.leadId, estado: a.estado, payload: { ...a.payload, estado: a.estado }, criadoEm: relogio(), origem: a.origem ?? 'aviso-clinica-agendamento' });
        return 'novo';
      }
      if (a.estado === 'pendente') return 'repetido';
      if (await m.pegar(id)) {
        ja.payload = { ...ja.payload, ...a.payload }; // o texto desta tentativa substitui o da anterior
        ja.criadoEm = relogio(); // queda nova = passagem nova
        return 'novo';
      }
      // `desistido`: fato novo (outra queda no mesmo cartão e janela) reabre a marca com o texto novo e as tentativas zeradas
      if (ja.estado === 'desistido') {
        const { motivo: _motivo, ...resto } = ja.payload;
        ja.estado = 'enviando';
        ja.payload = { ...resto, ...a.payload, estado: 'enviando', tentativas: 0 };
        ja.criadoEm = relogio();
        return 'novo';
      }
      return 'repetido';
    },
    async pegar(id) {
      const x = marcas.get(id);
      if (!x || x.estado !== 'pendente') return false;
      x.estado = 'enviando';
      x.payload = { ...x.payload, estado: 'enviando', tentativas: (Number(x.payload.tentativas) || 0) + 1 };
      return true;
    },
    async houveRecente(unitId, leadId, prefixo, janelaMs) {
      return [...marcas.values()].some(
        (x) => x.unitId === unitId && x.leadId === leadId && x.id.startsWith(prefixo) && x.estado !== 'pendente' && x.estado !== 'desistido' && relogio().getTime() - x.criadoEm.getTime() < janelaMs,
      );
    },
    async concluir(id, estado, motivo) {
      const x = marcas.get(id);
      if (!x) return;
      if (estado === 'desistido' && x.estado !== 'pendente') return false; // como no banco: desistir só vale sobre pendente
      if ((estado === 'enviado' || estado === 'incerto') && x.payload.tentativas !== undefined) x.criadoEm = relogio(); // marca reaberta que saiu: o relógio é o do envio
      x.estado = estado;
      x.payload = { ...x.payload, estado, ...(motivo ? { motivo } : {}) };
      return true;
    },
    async pendentes(prefixo, idadeMaxMs) {
      return [...marcas.values()]
        .filter((x) => x.id.startsWith(prefixo) && x.estado === 'pendente' && relogio().getTime() - x.criadoEm.getTime() < idadeMaxMs)
        .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime())
        .map((x): MarcaPendente => ({ id: x.id, unitId: x.unitId, leadId: x.leadId, payload: x.payload, criadoEm: x.criadoEm }));
    },
  };
  return { m, marcas };
}

const msg = (direcao: 'entrada' | 'saida', minAtras: number, texto: string, agora: Date): MensagemOficial =>
  ({ id: `${direcao}-${minAtras}`, em: new Date(agora.getTime() - minAtras * 60_000), direcao, autor: direcao === 'entrada' ? 'paciente' : 'equipe', autorNome: '', texto, anexo: null, status: null }) as MensagemOficial;

type Conversa = MensagemOficial[] | null | 'lanca';

function montar(o: { estado?: 'ligado' | 'seco' | 'desligado'; env?: Partial<NodeJS.ProcessEnv>; conversa?: (agora: Date) => Conversa; semResposta?: () => Date | null; unidades?: Array<Unit & { isActive?: boolean }> } = {}) {
  let agora = AGORA;
  const banco = marcadorEmMemoria(() => agora);
  const enviados: Array<{ numero: string; texto: string }> = [];
  const lidas: number[] = [];
  const resultados: ResultadoDoEnvio[] = [];
  const unidades = o.unidades ?? [unit];
  const deps: DepsDoReenvioDaFalha = {
    env: o.env ?? ENV,
    marcador: banco.m,
    estado: () => o.estado ?? 'ligado',
    agora: () => agora,
    unidade: async (id) => unidades.find((u) => u.id === id) ?? null,
    alertaSemRespostaEm: async () => (o.semResposta ? o.semResposta() : null),
    oficiais: async (_u, leadId) => {
      lidas.push(leadId);
      const c = o.conversa ? o.conversa(agora) : [msg('entrada', 20, 'Oi, queria marcar uma consulta', agora)];
      if (c === 'lanca') throw new Error('kommo fora');
      return c;
    },
    enviar: async (a) => {
      enviados.push({ numero: a.numero, texto: a.texto });
      return resultados.shift() ?? 'ok';
    },
  };
  /** Planta uma marca pendente (a Evolution recusou na hora da queda). */
  const plantar = (extra: Omit<Partial<Marca>, 'leadId'> & { leadId?: number; unit?: Unit } = {}) => {
    const { unit: uExtra, leadId: leadExtra, ...resto } = extra;
    const u = uExtra ?? unit;
    const leadId = leadExtra ?? LEAD;
    const id = resto.id ?? idDaMarcaDoAviso(u.id, leadId, agora);
    banco.marcas.set(id, {
      unitId: u.id,
      leadId: String(leadId),
      estado: 'pendente',
      payload: { leadId, texto: TEXTO, estado: 'pendente' },
      criadoEm: agora,
      origem: 'erro-passa-a-equipe-avisa-grupo',
      ...resto,
      id,
    });
    return id;
  };
  return { deps, banco, enviados, lidas, resultados, plantar, avancar: (ms: number) => void (agora = new Date(agora.getTime() + ms)), agora: () => agora };
}

beforeEach(() => {
  esquecerAlertasDaFalha();
  esquecerReenviosDaFalha();
  _semearParaTeste([]);
});

// ── o caso que o sênior achou ───────────────────────────────────────────────────────────────────────

test('Evolution desconectada às 20h: o alerta recusado NÃO se perde — a varredura reenvia quando volta, o texto é o mesmo e a marca termina «enviado»', async () => {
  const t = montar();
  t.resultados.push('recusado');
  // a queda do modelo: o alerta é recusado, a marca fica pendente com o texto guardado
  const d = { ...t.deps, estado: 'ligado' as const, nomeDoCartao: async () => 'MARIA APARECIDA' };
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, { ...d, marcador: t.banco.m, enviar: t.deps.enviar }), 'recusado');
  const id = idDaMarcaDoAviso(unit.id, LEAD, t.agora());
  assert.equal(t.banco.marcas.get(id)?.estado, 'pendente');
  assert.equal(typeof t.banco.marcas.get(id)?.payload.texto, 'string', 'o texto fica na marca: é ele que se reenvia');
  assert.equal(t.enviados.length, 1);

  // 15 min depois a Evolution voltou; o paciente segue sem resposta
  t.avancar(15 * 60_000);
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.enviados, 1);
  assert.equal(t.enviados.length, 2);
  assert.equal(t.enviados[1].numero, GRUPO);
  assert.equal(t.enviados[1].texto, t.enviados[0].texto, 'o MESMO texto aprovado, com a hora da passagem de verdade');
  assert.equal(t.banco.marcas.get(id)?.estado, 'enviado');
  assert.equal(t.banco.marcas.get(id)?.payload.tentativas, 1);
});

test('reenvia UMA vez: a segunda varredura não manda de novo, e duas varreduras ao mesmo tempo mandam uma só (quem ganha o `pegar` envia)', async () => {
  const t = montar();
  t.plantar();
  const [a, b] = await Promise.all([reenviarAvisosDaFalhaPendentes(t.deps), reenviarAvisosDaFalhaPendentes(t.deps)]);
  assert.equal(a.enviados + b.enviados, 1);
  assert.equal(t.enviados.length, 1);
  t.avancar(15 * 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 0);
  assert.equal(t.enviados.length, 1);
});

// ── não avisar quem a equipe já atendeu ─────────────────────────────────────────────────────────────

test('a EQUIPE JÁ RESPONDEU: não reenvia, e a marca termina «desistido» com o motivo', async () => {
  const t = montar({ conversa: (agora) => [msg('entrada', 40, 'Oi, queria marcar', agora), msg('saida', 5, 'Oi! Aqui é a recepção, vamos agendar', agora)] });
  const id = t.plantar();
  t.avancar(30 * 60_000);
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(r.desistidos, 1);
  assert.equal(t.banco.marcas.get(id)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'equipe_respondeu');
  // e não volta na varredura seguinte
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).lidas, 0);
});

test('a Sofia (reativação) respondeu depois: qualquer saída encerra a espera — não reenvia', async () => {
  const t = montar({ conversa: (agora) => [msg('entrada', 40, 'Oi', agora), msg('saida', 10, 'Oi, sou a Sofia, como posso ajudar?', agora)] });
  t.plantar();
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
});

test('o paciente só agradeceu («obrigada»): ninguém precisa responder — não reenvia', async () => {
  const t = montar({ conversa: (agora) => [msg('saida', 50, 'Pode vir às 14h', agora), msg('entrada', 20, 'obrigada!', agora)] });
  const id = t.plantar();
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(id)?.estado, 'desistido');
});

test('não consegui ler a conversa do Kommo (nulo ou erro): não manda AGORA e a marca segue pendente, sem gastar tentativa', async () => {
  for (const conversa of [null, 'lanca'] as const) {
    esquecerReenviosDaFalha();
    const t = montar({ conversa: () => conversa });
    const id = t.plantar();
    const r = await reenviarAvisosDaFalhaPendentes(t.deps);
    assert.equal(t.enviados.length, 0, String(conversa));
    assert.equal(r.desistidos, 0);
    assert.equal(t.banco.marcas.get(id)?.estado, 'pendente');
    assert.equal(t.banco.marcas.get(id)?.payload.tentativas, undefined, 'não pegou a marca');
  }
});

// ── idade máxima ────────────────────────────────────────────────────────────────────────────────────

test('VELHO DEMAIS: passada a idade máxima descarta (sem nem ler o Kommo) e registra o motivo', async () => {
  const t = montar();
  const id = t.plantar();
  t.avancar(IDADE_MAXIMA_DO_REENVIO_MS + 60_000);
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.lidas.length, 0, 'não gasta chamada ao Kommo com o que vai descartar');
  assert.equal(r.desistidos, 1);
  assert.equal(t.banco.marcas.get(id)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'velho');
});

test('dentro da idade máxima ainda reenvia (a borda está certa)', async () => {
  const t = montar();
  t.plantar();
  t.avancar(IDADE_MAXIMA_DO_REENVIO_MS - 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 1);
});

// ── limite de tentativas ────────────────────────────────────────────────────────────────────────────

test('LIMITE DE TENTATIVAS: com a Evolution recusando sempre, tenta MAX_REENVIOS vezes e desiste — sem martelar para sempre', async () => {
  const t = montar();
  const id = t.plantar();
  for (let i = 0; i < MAX_REENVIOS + 4; i++) {
    t.resultados.push('recusado');
    t.avancar(60_000); // bem dentro da idade máxima
    await reenviarAvisosDaFalhaPendentes(t.deps);
  }
  assert.equal(t.enviados.length, MAX_REENVIOS, 'exatamente o limite de tentativas, nem uma a mais');
  assert.equal(t.banco.marcas.get(id)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'tentativas');
  assert.equal(t.banco.marcas.get(id)?.payload.tentativas, MAX_REENVIOS);
});

test('recusou de novo: a marca volta a pendente, e a Evolution que acabou de recusar não leva uma rajada (as outras marcas da unidade esperam a próxima varredura)', async () => {
  const t = montar();
  const a = t.plantar({ leadId: 1 });
  const b = t.plantar({ leadId: 2 });
  t.resultados.push('recusado');
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 1, 'só uma tentativa na unidade');
  assert.equal(r.recusados, 1);
  assert.equal(t.banco.marcas.get(a)?.estado, 'pendente');
  assert.equal(t.banco.marcas.get(b)?.estado, 'pendente');
  assert.equal(t.banco.marcas.get(b)?.payload.tentativas, undefined, 'a segunda nem foi pega');
  // a Evolution voltou: as duas saem
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 2);
});

test('a Evolution de UMA unidade recusando não trava as outras', async () => {
  const t = montar({ unidades: [unit, unitB] });
  t.plantar({ leadId: 1 });
  t.plantar({ leadId: 2, unit: unitB });
  t.resultados.push('recusado'); // a primeira (unidade A) recusa; a da B segue
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.recusados, 1);
  assert.equal(r.enviados, 1);
  assert.equal(t.enviados[1].numero, '120363111111111111@g.us');
});

test('envio SEM RESPOSTA no reenvio (pode ter saído): termina «incerto» e não repete', async () => {
  const t = montar();
  const id = t.plantar();
  t.resultados.push('incerto');
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.banco.marcas.get(id)?.estado, 'incerto');
  t.avancar(15 * 60_000);
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 1);
});

// ── dedupe ──────────────────────────────────────────────────────────────────────────────────────────

test('DEDUPE: se outro alerta deste cartão já saiu na janela (queda nova depois da recusa), o pendente fica coberto e não manda o segundo', async () => {
  const t = montar();
  const velho = t.plantar({ id: `${prefixoDaMarcaDoAviso(unit.id, LEAD)}1` });
  t.avancar(20 * 60_000);
  t.plantar({ id: `${prefixoDaMarcaDoAviso(unit.id, LEAD)}2`, estado: 'enviado' }); // saiu pela queda nova
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(velho)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(velho)?.payload.motivo, 'outro_aviso');
});

test('o dedupe é lido ANTES de pegar a marca: a própria marca (que vira «enviando») não conta como «já avisou»', async () => {
  const t = montar();
  t.plantar();
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 1);
});

test('uma queda NOVA do mesmo cartão na mesma janela reabre a marca pendente (é a mesma marca) e manda — sem duplicar a linha', async () => {
  const t = montar();
  t.resultados.push('recusado');
  const d = { ...t.deps, estado: 'ligado' as const, nomeDoCartao: async () => 'MARIA' };
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'recusado');
  t.avancar(60_000);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'enviado');
  assert.equal(t.banco.marcas.size, 1, 'uma marca só: o id é determinístico por cartão e janela');
  assert.equal([...t.banco.marcas.values()][0].estado, 'enviado');
  // e a varredura não manda um terceiro
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).lidas, 0);
});

// ── chave, unidade, configuração ────────────────────────────────────────────────────────────────────

test('chave em «só no papel» ou desligada: o reenvio NÃO manda e NÃO mexe na marca', async () => {
  for (const estado of ['seco', 'desligado'] as const) {
    const t = montar({ estado });
    const id = t.plantar();
    const r = await reenviarAvisosDaFalhaPendentes(t.deps);
    assert.equal(t.enviados.length, 0, estado);
    assert.equal(t.lidas.length, 0, `${estado}: nem lê o Kommo`);
    assert.equal(r.desistidos, 0);
    assert.equal(t.banco.marcas.get(id)?.estado, 'pendente');
  }
});

test('unidade inativa, ou sem destino/instância: não manda e não desiste (configuração volta, o alerta ainda sai)', async () => {
  const inativa = montar({ unidades: [{ ...unit, isActive: false } as Unit & { isActive?: boolean }] });
  const idI = inativa.plantar();
  await reenviarAvisosDaFalhaPendentes(inativa.deps);
  assert.equal(inativa.enviados.length, 0);
  assert.equal(inativa.banco.marcas.get(idI)?.estado, 'pendente');

  const semDestino = montar({ env: { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: '{}' } });
  const idD = semDestino.plantar();
  await reenviarAvisosDaFalhaPendentes(semDestino.deps);
  assert.equal(semDestino.enviados.length, 0);
  assert.equal(semDestino.banco.marcas.get(idD)?.estado, 'pendente');

  const semInstancia = montar({ env: { AVISO_CLINICA_AGENDAMENTO_DESTINOS: ENV.AVISO_CLINICA_AGENDAMENTO_DESTINOS } });
  semInstancia.plantar();
  await reenviarAvisosDaFalhaPendentes(semInstancia.deps);
  assert.equal(semInstancia.enviados.length, 0);
});

test('marca de antes do reenvio (sem o texto guardado): não dá para reenviar — termina «desistido», não fica pendente para sempre', async () => {
  const t = montar();
  const id = t.plantar({ payload: { leadId: LEAD, estado: 'pendente' } });
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'sem_texto');
});

test('só varre as marcas do alerta da falha (prefixo `aviso-falha-grupo:`): o «marcou» pendente não é tocado por aqui', async () => {
  const t = montar();
  const outra = t.plantar({ id: `aviso-clinica-marcou:${unit.id}:${LEAD}:2026-12-10T09:00` });
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(outra)?.estado, 'pendente');
  assert.ok(prefixoDaMarcaDoAviso(unit.id, LEAD).startsWith(PREFIXO_DA_MARCA_DA_FALHA));
});

test('nunca lança: o banco que falha na consulta vira zeros', async () => {
  const t = montar();
  t.deps.marcador = { ...t.banco.m, pendentes: async () => { throw new Error('banco fora'); } };
  assert.deepEqual(await reenviarAvisosDaFalhaPendentes(t.deps), { lidas: 0, enviados: 0, recusados: 0, desistidos: 0 });
});

test('um pendente com problema (o envio lança) não trava os outros e a marca pega volta a pendente', async () => {
  const t = montar({ unidades: [unit, unitB] });
  const a = t.plantar({ leadId: 1 });
  t.plantar({ leadId: 2, unit: unitB });
  let n = 0;
  t.deps.enviar = async (x) => {
    n++;
    if (n === 1) throw new Error('rede');
    t.enviados.push({ numero: x.numero, texto: x.texto });
    return 'ok';
  };
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.enviados, 1);
  assert.equal(t.banco.marcas.get(a)?.estado, 'pendente');
});

test('a marca DESISTIDA não cala uma queda NOVA do mesmo cartão e janela: reabre com o texto novo e as tentativas zeradas, e manda', async () => {
  const t = montar();
  const d = { ...t.deps, estado: 'ligado' as const, nomeDoCartao: async () => 'MARIA' };
  t.resultados.push('recusado');
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'recusado');
  const id = idDaMarcaDoAviso(unit.id, LEAD, t.agora());
  // a varredura gastou as tentativas todas (ou a equipe respondeu, depois o paciente escreveu de novo)
  await t.banco.m.concluir(id, 'desistido', 'equipe_respondeu');
  t.avancar(40 * 60_000); // dentro da MESMA janela fixa de 2 h
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'enviado', 'houveRecente ignora desistido: a queda nova tem direito a aviso');
  const marca = t.banco.marcas.get(id)!;
  assert.equal(marca.estado, 'enviado');
  assert.equal(t.banco.marcas.size, 1);
  assert.equal(marca.payload.motivo, undefined, 'o motivo da desistência anterior some');
  assert.match(String(marca.payload.texto), /às 20:45\./, 'o texto da marca é o da tentativa nova (a hora da passagem de agora)');
  assert.equal(t.enviados.length, 2);
});

test('VELHO e chave desligada: sai da fila (não ocupa as vagas da consulta das outras unidades) e não manda nada', async () => {
  const t = montar({ estado: 'desligado' });
  const id = t.plantar();
  t.avancar(IDADE_MAXIMA_DO_REENVIO_MS + 60_000);
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.desistidos, 1);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'velho');
});

test('unidade que sumiu: o pendente velho sai da fila; o recente espera', async () => {
  const t = montar({ unidades: [] });
  t.avancar(5 * 60 * 60_000);
  const velho = t.plantar({ leadId: 2, criadoEm: new Date(t.agora().getTime() - IDADE_MAXIMA_DO_REENVIO_MS - 1000) });
  const novo = t.plantar({ leadId: 1 });
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.banco.marcas.get(velho)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(novo)?.estado, 'pendente');
  assert.equal(t.enviados.length, 0);
});

test('queda NOVA reabre a marca com o RELÓGIO novo: perto do fim da janela o reenvio não a larga como «velho» na varredura seguinte, e o dedupe de 2 h conta do envio', async () => {
  const t = montar();
  const d = { ...t.deps, estado: 'ligado' as const, nomeDoCartao: async () => 'MARIA' };
  t.avancar(-64 * 60_000); // 22:01 UTC: o começo da janela fixa 22:00–24:00 UTC
  t.resultados.push('recusado');
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'recusado');
  const id = idDaMarcaDoAviso(unit.id, LEAD, t.agora());
  await t.banco.m.concluir(id, 'desistido', 'tentativas');
  t.avancar(110 * 60_000); // 1h50 depois, ainda na MESMA janela fixa
  t.resultados.push('recusado');
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'recusado', 'a queda nova tenta e a Evolution recusa de novo');
  t.avancar(20 * 60_000); // 2h10 depois da primeira queda, 20 min depois da segunda
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.enviados, 1, 'a marca tem 20 min de vida (da queda nova), não 2h10: reenvia em vez de largar como velho');
  assert.equal(t.banco.marcas.get(id)?.estado, 'enviado');
  assert.equal(t.banco.marcas.get(id)?.criadoEm.getTime(), t.agora().getTime(), 'e o relógio da marca é o do envio: o dedupe de 2 h conta a partir dele');
});

test('a desistência NÃO passa por cima de uma marca que uma queda nova reabriu e mandou no meio da leitura do Kommo', async () => {
  const t = montar();
  const d = { ...t.deps, estado: 'ligado' as const, nomeDoCartao: async () => 'MARIA' };
  t.resultados.push('recusado');
  await avisarGrupoDaFalha({ unit, leadId: LEAD }, d);
  const id = idDaMarcaDoAviso(unit.id, LEAD, t.agora());
  // a varredura começa a ler a conversa (devagar); no meio dela a queda nova reabre a marca e o alerta sai
  t.deps.oficiais = async () => {
    t.avancar(1000);
    assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, d), 'enviado');
    return [msg('entrada', 30, 'oi', t.agora()), msg('saida', 5, 'oi, aqui é a recepção', t.agora())]; // a conversa lida diz «equipe respondeu»
  };
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.banco.marcas.get(id)?.estado, 'enviado', 'o estado verdadeiro (saiu) não é sobrescrito por desistido');
  assert.equal(r.desistidos, 0, 'e a desistência que não mudou nada não é contada');
});

test('o teto de LEITURAS do Kommo por varredura: com o Kommo lento a varredura não lê as 50 marcas', async () => {
  const t = montar();
  for (let i = 1; i <= 30; i++) t.plantar({ leadId: i });
  t.deps.oficiais = async () => {
    t.lidas.push(1);
    return null; // Kommo fora: nada chega a enviar
  };
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.lidas.length, 15);
});

const ate = (iso: string) => new Date(iso);
const conv = (direcao: 'entrada' | 'saida', iso: string, texto: string) => ({ ...msg(direcao, 0, texto, ate(iso)), id: iso, em: ate(iso) }) as MensagemOficial;

test('FURO DO SÊNIOR: a equipe respondeu às 20:10 e o paciente perguntou de novo às 20:20 — às 20:30 o alerta «ainda não teve resposta» NÃO sai', async () => {
  const t = montar({
    conversa: () => [
      conv('entrada', '2026-12-09T22:59:00Z', 'Oi, quero marcar avaliação'), // 19:59 — a IA cai aqui
      conv('saida', '2026-12-09T23:10:00Z', 'Oi! Aqui é a recepção, temos amanhã 9h'), // 20:10 a EQUIPE respondeu
      conv('entrada', '2026-12-09T23:20:00Z', 'Pode ser às 10h?'), // 20:20 o paciente responde à equipe: há espera NOVA, mas ele foi atendido
    ],
  });
  t.avancar(-5 * 60_000); // 20:00 BRT = 23:00Z: a passagem, a Evolution recusou
  const id = t.plantar();
  t.avancar(30 * 60_000); // 20:30: a Evolution voltou, o vigia roda
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(r.desistidos, 1);
  assert.equal(t.banco.marcas.get(id)?.estado, 'desistido');
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'equipe_respondeu');
});

test('o paciente escreveu DEPOIS da passagem e ninguém respondeu: reenvia (a espera é a mesma, a saída anterior à passagem não conta)', async () => {
  const t = montar({
    conversa: () => [
      conv('saida', '2026-12-09T22:30:00Z', 'Bom dia, tudo bem?'), // saída ANTES da passagem (19:30)
      conv('entrada', '2026-12-09T22:59:00Z', 'Oi, quero marcar avaliação'),
      conv('entrada', '2026-12-09T23:20:00Z', 'Alguém aí?'),
    ],
  });
  t.avancar(-5 * 60_000);
  t.plantar();
  t.avancar(30 * 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 1);
});

test('DOBRO COM O ALERTA DE 15 MIN (#710): se `alerta-sem-resposta-grupo` já tocou o grupo por este cartão depois da passagem, o reenvio desiste (outro_aviso)', async () => {
  const t = montar({ semResposta: () => new Date(AGORA.getTime() + 10 * 60_000) });
  const id = t.plantar();
  t.avancar(30 * 60_000);
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(r.desistidos, 1);
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'outro_aviso');
});

test('o alerta de 15 min de uma espera ANTERIOR à passagem não cobre esta passagem; sem marca dele, reenvia', async () => {
  const antigo = montar({ semResposta: () => new Date(AGORA.getTime() - 60 * 60_000) });
  antigo.plantar();
  antigo.avancar(20 * 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(antigo.deps)).enviados, 1);
  const nenhum = montar({ semResposta: () => null });
  nenhum.plantar();
  assert.equal((await reenviarAvisosDaFalhaPendentes(nenhum.deps)).enviados, 1);
});

test('o alerta de 15 min que sai ENQUANTO a varredura lê o Kommo (leitura lenta) também cobre: o dedupe é refeito antes do `pegar`', async () => {
  let alertou: Date | null = null;
  const t = montar({ semResposta: () => alertou });
  const id = t.plantar();
  t.deps.oficiais = async () => {
    alertou = new Date(t.agora().getTime() + 1000); // o alerta de 15 min tocou o grupo durante a leitura
    return [msg('entrada', 20, 'Oi', t.agora())];
  };
  t.avancar(20 * 60_000);
  await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.banco.marcas.get(id)?.payload.motivo, 'outro_aviso');
});

test('a leitura do alerta de 15 min que falha vale «não tocou» (melhor um aviso a mais): reenvia', async () => {
  const t = montar();
  t.deps.alertaSemRespostaEm = async () => {
    throw new Error('banco fora');
  };
  t.plantar();
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 1);
});

test('uma saída colada na passagem (2 s depois: relógio do Kommo × relógio do banco) não conta como resposta; 1 min depois conta', async () => {
  const t = montar({ conversa: () => [conv('saida', '2026-12-09T23:00:02Z', 'automática'), conv('entrada', '2026-12-09T23:00:30Z', 'Alguém aí?')] });
  t.avancar(-5 * 60_000);
  t.plantar();
  t.avancar(30 * 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(t.deps)).enviados, 1, 'saída a 2 s da passagem + paciente depois: segue sem resposta');
  const real = montar({ conversa: () => [conv('saida', '2026-12-09T23:01:00Z', 'Aqui é a recepção'), conv('entrada', '2026-12-09T23:05:00Z', 'ok, e o horário?')] });
  real.avancar(-5 * 60_000);
  real.plantar();
  real.avancar(30 * 60_000);
  assert.equal((await reenviarAvisosDaFalhaPendentes(real.deps)).enviados, 0, 'saída 1 min depois: atendido');
});

test('o banco que falha ao desistir (`concluir` devolve null) NÃO é confundido com «já não estava pendente»: a desistência é contada e registrada', async () => {
  const t = montar();
  t.plantar();
  t.avancar(IDADE_MAXIMA_DO_REENVIO_MS + 60_000);
  t.deps.marcador = { ...t.banco.m, concluir: async () => null };
  const r = await reenviarAvisosDaFalhaPendentes(t.deps);
  assert.equal(r.desistidos, 1);
});
