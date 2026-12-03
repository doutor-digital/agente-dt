import test from 'node:test';
import assert from 'node:assert/strict';

// o worker importa o cliente do Kommo e o prisma, que validam o .env ao carregar: valores falsos de tamanho válido
for (const [k, v] of Object.entries({
  DATABASE_URL: 'postgresql://x:y@localhost:1/z',
  KOMMO_SUBDOMAIN: 'xxxxxxxxxx',
  KOMMO_ACCESS_TOKEN: 'xxxxxxxxxxxx',
  OPENAI_API_KEY: 'xxxxxxxxxxxx',
  SESSION_JWT_SECRET: 'x'.repeat(40),
})) process.env[k] ??= v;

const W = await import('./confirmacao-analise-worker.js');
const { CONFIG_POR_UNIDADE, MODELO } = await import('./confirmacao-analise.js');

type Deps = Parameters<typeof W.tratarAtividades>[2];
type Ctx = Parameters<typeof W.tratarAtividades>[0];
type Ativ = Parameters<typeof W.tratarAtividades>[1][number];

const CFG = CONFIG_POR_UNIDADE['magalhaes-advocacia']!;
const ALVO = CFG.etapaAnaliseId;
const NOVO = 108260499;
const QUALIFICADO = 108260507;
const COMPARECEU = 108260515;
const TEL_FORMATADO = '+55 63 99274-2179';

const STATUSES = [
  { id: 108260495, name: 'Etapa de leads de entrada', sort: 10 },
  { id: 108260499, name: '1 - Lead novo', sort: 20 },
  { id: 108260503, name: '2 - Em qualificação', sort: 30 },
  { id: 108260507, name: '3 - Qualificado', sort: 40 },
  { id: ALVO, name: '4 - Análise agendada', sort: 50 },
  { id: COMPARECEU, name: '5 - Compareceu', sort: 60 },
  { id: 108260519, name: '6 - Contrato assinado', sort: 70 },
  { id: 142, name: 'Fechado - ganho', sort: 10000 },
  { id: 143, name: 'Fechado - perdido', sort: 11000 },
];

// 30/11/2026, 11h em Araguaína (dentro da janela de 8h às 20h)
const AGORA = new Date('2026-11-30T11:00:00-03:00');

function ativ(over: Partial<Ativ> = {}): Ativ {
  return {
    id: 1642,
    type: 'Event',
    title: 'Atendimento - Luzilene Mendes Silva ( Dra Amanda)',
    description: 'cliente deseja ver a viabilidade de um benefício devido hérnia de disco\nremoto \ncontato 63 9274-2179',
    completed: false,
    all_day: false,
    start: '2026-12-02T14:00:00.000-03:00',
    created_at: '2026-11-30T09:00:00.000-03:00',
    updated_at: '2026-11-30T09:00:00.000-03:00',
    ...over,
  };
}

interface Opcoes {
  agora?: Date;
  leads?: Array<{ id: number; status_id: number; pipeline_id?: number; created_at?: number; name?: string }>;
  nomeDoContato?: string | null;
  contatos?: Array<{ id: number; telefones: string[]; leadIds: number[] }>;
  modelo?: { ok: true } | { ok: false; motivo: string; passageira?: boolean };
  envio?: Partial<Awaited<ReturnType<Deps['enviarModelo']>>>;
  semGrupo?: boolean;
  grupo?: 'ok' | 'recusado' | 'incerto';
  marcasFalham?: boolean;
  falhaMover?: boolean;
  outroProcessoReservou?: boolean;
  semEtapas?: boolean;
}

function falso(o: Opcoes = {}) {
  const chamadas: string[] = [];
  const nenhuma = { agora: 0 };
  const banco = new Map<string, Map<string, number>>();
  let relogio = 1000; // cada marca tem a sua hora: é ela que diz qual foi o último horário confirmado
  const hora = () => ++relogio;
  const grupo: string[] = [];
  const notas: Array<{ leadId: number; texto: string }> = [];
  const envios: Array<{ para: string; variaveis: string[] }> = [];
  const simulacoes: Array<{ leadId: number; acao: string; alvo: string; valor: string }> = [];
  const movidos: Array<{ leadId: number; pipeline: number; status?: number }> = [];
  const leads = (o.leads ?? [{ id: 555, status_id: QUALIFICADO }]).map((l) => ({ pipeline_id: CFG.pipelineId, created_at: 1000, name: 'Luzilene Mendes Silva', ...l }));
  const contatos = o.contatos ?? [{ id: 9, telefones: [TEL_FORMATADO], leadIds: leads.map((l) => l.id) }];
  const deps: Deps = {
    agora: () => o.agora ?? AGORA,
    kommo: {
      buscarContatosPorTelefone: async () => {
        chamadas.push('busca');
        return contatos;
      },
      listLeadsPorIds: async (ids: number[]) => leads.filter((l) => ids.includes(l.id)) as never,
      contatosBasicos: async (ids: number[]) => new Map(ids.map((id) => [id, { nome: o.nomeDoContato === undefined ? 'Luzilene' : o.nomeDoContato, telefone: null }])),
      listPipelines: async () => {
        if (o.semEtapas) throw new Error('timeout');
        return [{ id: CFG.pipelineId, name: 'Comercial', statuses: STATUSES }] as never;
      },
      setLeadPipeline: async (leadId: number, pipeline: number, status?: number) => {
        if (o.falhaMover) throw new Error('Kommo 500');
        movidos.push({ leadId, pipeline, status });
      },
      addLeadNote: async (leadId: number, texto: string) => {
        notas.push({ leadId, texto });
        return { id: 1 };
      },
    } as Deps['kommo'],
    conferirModelo: async () => (!o.modelo || o.modelo.ok ? { ok: true as const } : { ok: false as const, motivo: o.modelo.motivo, passageira: o.modelo.passageira ?? false }),
    enviarModelo: async (para, variaveis) => {
      envios.push({ para, variaveis });
      return { ok: true, wamid: 'wamid.X', detalhe: null, incerto: false, ...(o.envio ?? {}) };
    },
    marcas: {
      listar: async (dono) => {
        if (o.marcasFalham) throw new Error('banco fora');
        return new Map(banco.get(dono) ?? []);
      },
      marcar: async (dono, chave) => {
        if (o.marcasFalham) throw new Error('banco fora');
        banco.set(dono, new Map(banco.get(dono) ?? []).set(chave, hora()));
      },
      reservar: async (dono, chave) => {
        if (o.marcasFalham) throw new Error('banco fora');
        if (o.outroProcessoReservou || (banco.get(dono) ?? new Map()).has(chave)) return false;
        banco.set(dono, new Map(banco.get(dono) ?? []).set(chave, hora()));
        return true;
      },
      desmarcar: async (dono, chave) => {
        const m = new Map(banco.get(dono) ?? []);
        m.delete(chave);
        banco.set(dono, m);
      },
      limpar: async (dono, prefixo) => {
        banco.set(dono, new Map([...(banco.get(dono) ?? [])].filter(([k]) => !k.startsWith(prefixo))));
      },
    },
    avisarGrupo: o.semGrupo
      ? null
      : async (texto) => {
          grupo.push(texto);
          return o.grupo ?? 'ok';
        },
    simular: (leadId, acao, alvo, valor) => void simulacoes.push({ leadId, acao, alvo, valor }),
    alertar: async (_t, chave) => void chamadas.push(`alerta:${chave}`),
  };
  void nenhuma;
  return { deps, chamadas, banco, grupo, notas, envios, simulacoes, movidos };
}

const ctx = (over: Partial<Ctx> = {}): Ctx => ({ unit: { id: 'u1', slug: 'magalhaes-advocacia' }, cfg: CFG, seco: false, ...over });

test.beforeEach(() => W._esquecerOEstadoParaTeste());

test('ligado: manda o modelo, move o cartão de antes da etapa, deixa a nota e avisa o grupo', async () => {
  const f = falso();
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.enviadas, 1);
  assert.deepEqual(f.envios, [{ para: '5563992742179', variaveis: ['02/12 (quarta-feira)', '14h00', 'Online — a equipe envia o link por aqui'] }]);
  assert.deepEqual(f.movidos, [{ leadId: 555, pipeline: CFG.pipelineId, status: ALVO }]);
  assert.equal(f.notas.length, 1);
  assert.match(f.notas[0]!.texto, /^📅 Análise agendada \(Tramitação #1642\): 02\/12 \(quarta-feira\) 14h00, remoto, Dra Amanda\. Confirmação enviada pelo WhatsApp\. Cartão movido/);
  assert.deepEqual(f.grupo, ['📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Online · Dra Amanda\n✅ Confirmação enviada ao cliente pelo WhatsApp']);
});

test('presencial manda o endereço', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ description: 'presencial \ncontato 63 9274-2179' })], f.deps);
  assert.equal(f.envios[0]!.variaveis[2], 'Presencial — Rua Ademar Vicente Ferreira, 540, Setor Noroeste, Araguaína-TO');
});

test('SECO: decide e registra, mas NÃO envia, NÃO move, NÃO escreve nota, NÃO avisa o grupo e NÃO grava marca', async () => {
  const f = falso();
  const r = await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(r.simuladas, 1);
  assert.equal(f.envios.length, 0);
  assert.equal(f.movidos.length, 0);
  assert.equal(f.notas.length, 0);
  assert.equal(f.grupo.length, 0);
  assert.equal(f.banco.size, 0);
  assert.deepEqual(f.simulacoes.map((s) => `${s.acao}:${s.alvo}`).sort(), ['gravaria:nota', 'mandaria:grupo', 'mandaria:mensagem', 'moveria:etapa']);
});

test('SECO com dado faltando: nem a nota "complete a descrição" nem o grupo saem', async () => {
  const f = falso();
  await W.tratarAtividades(ctx({ seco: true }), [ativ({ description: 'cliente deseja benefício\ncontato 63 9274-2179' })], f.deps);
  assert.equal(f.notas.length, 0);
  assert.equal(f.grupo.length, 0);
  assert.equal(f.banco.size, 0);
  assert.deepEqual(f.simulacoes.map((s) => `${s.acao}:${s.alvo}`).sort(), ['gravaria:nota', 'mandaria:grupo']);
});

test('SECO com modelo ainda PENDING: "pularia" a mensagem e nada é escrito', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'o modelo confirmacao_analise_agendada está PENDING na Meta' } });
  await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.ok(f.simulacoes.some((s) => s.acao === 'pularia' && s.alvo === 'mensagem'));
  assert.ok(!f.simulacoes.some((s) => s.acao === 'mandaria' && s.alvo === 'mensagem'));
  assert.equal(f.envios.length + f.notas.length + f.grupo.length + f.movidos.length, 0);
});

test('modelo NÃO aprovado: não envia, não move, não escreve nota; o grupo é avisado uma vez', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'o modelo está PENDING na Meta (precisa estar APPROVED)' } });
  const r1 = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r1.enviadas, 0);
  assert.equal(f.envios.length, 0);
  assert.equal(f.movidos.length, 0);
  assert.equal(f.notas.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada: modelo não aprovado/);
  // a rodada seguinte (10 min depois) não repete o aviso
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.grupo.length, 1);
  assert.equal(f.envios.length, 0);
  // aprovou: a mesma análise sai agora
  f.deps.conferirModelo = async () => ({ ok: true });
  const r3 = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r3.enviadas, 1);
  assert.equal(f.grupo.length, 2);
  assert.match(f.grupo[1]!, /✅ Confirmação enviada/);
});

test('idempotência: a mesma marcação não é enviada duas vezes, nem com 10 rodadas', async () => {
  const f = falso();
  for (let i = 0; i < 10; i++) await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.notas.length, 1);
  assert.equal(f.movidos.length, 1);
  assert.equal(f.grupo.length, 1);
});

test('remarcou (o início mudou): envia de novo com a data nova e o aviso diz "remarcada"', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  // o cartão já está em "Análise agendada": não move de novo
  f.deps.kommo.listLeadsPorIds = async () => [{ id: 555, status_id: ALVO, pipeline_id: CFG.pipelineId, created_at: 1000 }] as never;
  const r = await W.tratarAtividades(ctx(), [ativ({ start: '2026-12-04T09:30:00.000-03:00', updated_at: '2026-11-30T10:30:00.000-03:00' })], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(f.envios.length, 2);
  assert.deepEqual(f.envios[1]!.variaveis.slice(0, 2), ['04/12 (sexta-feira)', '9h30']);
  assert.equal(f.movidos.length, 1, 'já estava na etapa');
  assert.match(f.notas[1]!.texto, /^🔁 Análise REMARCADA/);
  assert.match(f.grupo[1]!, /Análise remarcada/);
});

test('o mesmo cliente e horário lançados em duas atividades: só uma confirmação', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ id: 1 }), ativ({ id: 2, title: 'Atendimento Luzilene (Dra Amanda)' })], f.deps);
  assert.equal(f.envios.length, 1);
});

test('FORA da janela (antes das 8h e depois das 20h): nada sai, nada é escrito; dentro dela, sai', async () => {
  for (const hora of ['2026-11-30T07:59:00-03:00', '2026-11-30T20:00:00-03:00', '2026-11-30T23:00:00-03:00']) {
    const f = falso({ agora: new Date(hora) });
    const r = await W.tratarAtividades(ctx(), [ativ({ created_at: '2026-11-30T07:00:00-03:00', updated_at: '2026-11-30T07:00:00-03:00' })], f.deps);
    assert.equal(r.foraDaJanela, 1, hora);
    assert.equal(f.chamadas.length + f.envios.length + f.notas.length + f.grupo.length + f.movidos.length + f.banco.size, 0, hora);
  }
  const f = falso({ agora: new Date('2026-11-30T08:00:00-03:00') });
  assert.equal((await W.tratarAtividades(ctx(), [ativ()], f.deps)).enviadas, 1);
});

test('evento que já passou ou já concluído: ignorado', async () => {
  const f = falso();
  const r = await W.tratarAtividades(ctx(), [ativ({ start: '2026-11-30T10:00:00-03:00' }), ativ({ id: 2, completed: true }), ativ({ id: 3, title: 'MARIA (Dr. Victor )' })], f.deps);
  assert.equal(r.ignoradas, 3);
  assert.equal(f.envios.length + f.grupo.length, 0);
});

const AVISO_SEM_CARTAO = '📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Online · Dra Amanda\n✅ Confirmação enviada ao cliente pelo WhatsApp (cliente sem cartão no Kommo)';

test('sem cartão aberto + telefone e nome claros: ENVIA 1x, sem mover, sem nota; o grupo diz que o cliente está sem cartão', async () => {
  const f = falso({ contatos: [] });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(r.naoEnviadas, 0);
  assert.deepEqual(f.envios, [{ para: '5563992742179', variaveis: ['02/12 (quarta-feira)', '14h00', 'Online — a equipe envia o link por aqui'] }]);
  assert.equal(f.movidos.length + f.notas.length, 0);
  assert.deepEqual(f.grupo, [AVISO_SEM_CARTAO]);
});

test('sem cartão: idempotente (10 rodadas = 1 envio, 1 aviso, nada no Kommo)', async () => {
  const f = falso({ contatos: [] });
  for (let i = 0; i < 10; i++) await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.grupo.length, 1);
  assert.equal(f.movidos.length + f.notas.length, 0);
});

test('sem cartão: as outras travas valem — modelo não aprovado não envia; fora da janela não envia', async () => {
  const sem = falso({ contatos: [], modelo: { ok: false, motivo: 'o modelo está PENDING na Meta (precisa estar APPROVED)' } });
  const r = await W.tratarAtividades(ctx(), [ativ()], sem.deps);
  assert.equal(r.enviadas, 0);
  assert.equal(sem.envios.length + sem.notas.length + sem.movidos.length, 0);
  assert.match(sem.grupo[0]!, /⚠️ Confirmação NÃO enviada: modelo não aprovado/);
  const fora = falso({ contatos: [], agora: new Date('2026-11-30T20:30:00-03:00') });
  const rf = await W.tratarAtividades(ctx(), [ativ({ created_at: '2026-11-30T07:00:00-03:00', updated_at: '2026-11-30T07:00:00-03:00' })], fora.deps);
  assert.equal(rf.foraDaJanela, 1);
  assert.equal(fora.envios.length + fora.grupo.length + fora.banco.size, 0);
});

test('sem cartão: o teto de envios da rodada vale', async () => {
  const f = falso({ contatos: [] });
  const r = await W.tratarAtividades(ctx({ tetoDeEnvios: 1 }), [ativ({ id: 1 }), ativ({ id: 2, title: 'Atendimento - Rosa Lima ( Dra Amanda)', description: 'remoto\ncontato 63 98888-7777' })], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(f.envios.length, 1);
});

test('sem cartão: telefone duvidoso continua NÃO enviando (recusa de dado, não de cartão)', async () => {
  const f = falso({ contatos: [] });
  const r = await W.tratarAtividades(ctx(), [ativ({ description: 'remoto\ncontato da filha 63 9274-2179' })], f.deps);
  assert.equal(r.enviadas, 0);
  assert.equal(f.envios.length, 0);
  assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada/);
});

test('sem cartão: nome do título duvidoso (sem primeiro nome legível) NÃO envia', async () => {
  for (const title of ['Atendimento - 2ª análise ( Dra Amanda)', 'Atendimento - Maria ??? ( Dra Amanda)']) {
    const f = falso({ contatos: [] });
    const r = await W.tratarAtividades(ctx(), [ativ({ title })], f.deps);
    assert.equal(r.enviadas, 0, title);
    assert.equal(f.envios.length + f.movidos.length + f.notas.length, 0, title);
    assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada: sem cartão aberto no Kommo e o nome do título não está claro/, title);
  }
});

test('SECO sem cartão: só "mandaria" a mensagem; não envia, não move, não anota, não avisa o grupo, não grava marca', async () => {
  const f = falso({ contatos: [] });
  const r = await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(r.simuladas, 1);
  assert.deepEqual(f.simulacoes.map((s) => `${s.acao}:${s.alvo}`), ['mandaria:mensagem']);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length + f.grupo.length + f.banco.size, 0);
});

test('contato achado com OUTRO número (busca difusa): conta como sem cartão e confirma sem tocar no Kommo', async () => {
  const f = falso({ contatos: [{ id: 9, telefones: ['+55 63 99999-2179'], leadIds: [555] }] });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length + f.notas.length, 0);
  assert.deepEqual(f.grupo, [AVISO_SEM_CARTAO]);
});

const AVISO_SO_PERDIDO = '📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Online · Dra Amanda\n✅ Confirmação enviada ao cliente pelo WhatsApp (cliente sem cartão aberto: só tem cartão perdido no Kommo)';

test('só cartão PERDIDO (143): é cliente antigo que voltou — ENVIA, sem mover nem anotar, e o grupo diz que só tem cartão perdido', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 143 }] });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length + f.notas.length, 0);
  assert.deepEqual(f.grupo, [AVISO_SO_PERDIDO]);
});

test('só cartão PERDIDO de OUTRO funil também é cliente antigo: envia', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 143, pipeline_id: 1 }] });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.deepEqual(f.grupo, [AVISO_SO_PERDIDO]);
});

test('cartão perdido de OUTRA pessoa no telefone (família): envia; o aviso NÃO diz «sem cartão» (há cartão no telefone) nem «só tem cartão perdido» (não é do cliente)', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 143, name: 'Mariana Lima' }], nomeDoContato: 'Mariana' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.deepEqual(f.grupo, ['📅 *Análise agendada* — Luzilene Mendes Silva · 02/12 (quarta-feira) às 14h00 · Online · Dra Amanda\n✅ Confirmação enviada ao cliente pelo WhatsApp']);
});

test('cartão GANHO (142) do mesmo nome: NÃO envia («parabéns pelo primeiro passo» a quem já fechou), não move, não anota, o grupo sabe', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 142 }] });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.enviadas, 0);
  assert.equal(r.naoEnviadas, 1);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada: o cliente já tem cartão adiante da análise \(Compareceu, Contrato, ganho ou em outro funil\)/);
  assert.doesNotMatch(f.grupo[0]!, /sem cartão/);
});

test('cartão ABERTO em OUTRO funil, do mesmo nome: NÃO envia e o grupo sabe', async () => {
  const f = falso({ leads: [{ id: 555, status_id: NOVO, pipeline_id: 1 }] });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length, 0);
  assert.match(f.grupo[0]!, /NÃO enviada: o cliente já tem cartão adiante da análise/);
});

test('ganho + perdido no mesmo telefone: o ganho manda (não envia)', async () => {
  const f = falso({
    leads: [
      { id: 555, status_id: 142, created_at: 1000 },
      { id: 556, status_id: 143, created_at: 2000 },
    ],
  });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 0);
  assert.match(f.grupo[0]!, /cartão adiante/);
});

const AVISO_OUTRO_NOME = /⚠️ Confirmação NÃO enviada: o telefone tem cartão ganho ou de outro funil com outro nome: confira/;

test('cartão GANHO ou de outro funil com OUTRO nome (família, apelido, erro de digitação, nome do processo): NÃO envia; na dúvida, o grupo confere', async () => {
  const casos = [
    { leads: [{ id: 555, status_id: 142, name: 'Mariana Lima' }], contato: 'Mariana' },
    { leads: [{ id: 555, status_id: NOVO, pipeline_id: 1, name: 'Mariana Lima' }], contato: 'Mariana' },
    { leads: [{ id: 555, status_id: 142, name: 'Daniela Souza' }], contato: 'Daniela', titulo: 'Atendimento - Dani Souza ( Dra Amanda)' }, // apelido
    { leads: [{ id: 555, status_id: 142, name: 'Luzilne Mendes' }], contato: 'Luzilne' }, // erro de digitação
    { leads: [{ id: 555, status_id: 142, name: 'Processo 0001234-56.2025 INSS' }], contato: null }, // nome do processo no cartão
  ];
  for (const c of casos) {
    const f = falso({ leads: c.leads, nomeDoContato: c.contato });
    const r = await W.tratarAtividades(ctx(), [ativ(c.titulo ? { title: c.titulo } : {})], f.deps);
    assert.equal(r.enviadas, 0, JSON.stringify(c));
    assert.equal(f.envios.length + f.movidos.length + f.notas.length, 0);
    assert.match(f.grupo[0]!, AVISO_OUTRO_NOME);
    assert.doesNotMatch(f.grupo[0]!, /sem cartão/);
  }
});

test('«outro nome» também vale com título genérico («Paciente nova») e é idempotente (1 aviso em 10 rodadas)', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 142, name: 'Mariana Lima' }], nomeDoContato: 'Mariana' });
  for (let i = 0; i < 10; i++) await W.tratarAtividades(ctx(), [ativ({ title: 'Atendimento - Paciente nova ( Dra Amanda)' })], f.deps);
  assert.equal(f.envios.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, AVISO_OUTRO_NOME);
});

test('SECO com cartão ganho de outro nome: não escreve nada, não grava marca, e nada fica registrado no cartão de outra pessoa', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 142, name: 'Mariana Lima' }], nomeDoContato: 'Mariana' });
  const r = await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(r.naoEnviadas, 1);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length + f.grupo.length + f.banco.size, 0);
  assert.equal(f.simulacoes.length, 0, 'o cartão ganho é de outra pessoa: nada é registrado nele');
});

test('cartão ABERTO no Comercial + cartão ganho: com cartão aberto vale a regra da etapa (como na main) — o ganho não trava; antes da análise envia e move', async () => {
  const f = falso({
    leads: [
      { id: 555, status_id: QUALIFICADO, created_at: 2000 },
      { id: 556, status_id: 142, created_at: 1000 },
    ],
  });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos[0]!.leadId, 555);
});

test('cartão ABERTO no Comercial já adiante da análise (Compareceu) + cartão ganho: não envia pela trava da etapa (cartao-adiante)', async () => {
  const f = falso({
    leads: [
      { id: 555, status_id: COMPARECEU, created_at: 2000 },
      { id: 556, status_id: 142, created_at: 1000 },
    ],
  });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length + f.movidos.length, 0);
  assert.match(f.grupo[0]!, /NÃO enviada: o cliente já tem cartão adiante da análise/);
});

test('cartão ABERTO no Comercial + cartão em OUTRO funil: com cartão aberto antes da análise, envia e move (o outro funil não trava)', async () => {
  const f = falso({
    leads: [
      { id: 555, status_id: QUALIFICADO, created_at: 2000 },
      { id: 556, status_id: NOVO, pipeline_id: 1, created_at: 1000 },
    ],
  });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos[0]!.leadId, 555);
});

test('reparo pós-envio: o aviso só diz «sem cartão» quando o telefone não tem cartão nenhum (cartão aberto que deixou de casar o nome → sem parêntese)', async () => {
  const f = falso({ grupo: 'recusado' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  const renomeado = falso({ leads: [{ id: 555, status_id: ALVO, name: 'Outro Nome' }], nomeDoContato: 'Outro' });
  const f2deps = { ...f.deps, kommo: renomeado.deps.kommo, avisarGrupo: async (t: string) => (f.grupo.push(t), 'ok' as const) };
  await W.tratarAtividades(ctx(), [ativ()], f2deps);
  assert.doesNotMatch(f.grupo[f.grupo.length - 1]!, /sem cartão/);
  assert.match(f.grupo[f.grupo.length - 1]!, /✅ Confirmação enviada/);
});

test('SECO com cartão ganho: só "mandaria" o aviso ao grupo; não envia, não move, não anota, não grava marca', async () => {
  const f = falso({ leads: [{ id: 555, status_id: 142 }] });
  await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length + f.grupo.length + f.banco.size, 0);
  assert.deepEqual(f.simulacoes.map((s) => `${s.acao}:${s.alvo}`), ['mandaria:grupo']);
});

test('depois do envio, se o aviso ao grupo falhou, o reparo acha o cartão e NÃO diz «sem cartão» de quem tem', async () => {
  const f = falso({ grupo: 'recusado' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps); // envia, move, anota; o aviso é recusado
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length, 1);
  const pedidos = f.grupo.length;
  const f2deps = { ...f.deps, avisarGrupo: async (t: string) => (f.grupo.push(t), 'ok' as const) };
  await W.tratarAtividades(ctx(), [ativ()], f2deps);
  assert.equal(f.envios.length, 1, 'não reenvia');
  assert.equal(f.grupo.length, pedidos + 1);
  assert.doesNotMatch(f.grupo[f.grupo.length - 1]!, /sem cartão/);
});

test('busca por telefone que falha: tenta de novo na próxima rodada, sem avisar o grupo', async () => {
  const f = falso();
  f.deps.kommo.buscarContatosPorTelefone = async () => {
    throw new Error('Kommo 429');
  };
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.falhas, 1);
  assert.equal(f.envios.length + f.grupo.length + f.notas.length, 0);
});

test('vários cartões abertos no telefone: usa o mais recente e a nota avisa', async () => {
  const f = falso({
    leads: [
      { id: 100, status_id: QUALIFICADO, created_at: 1000 },
      { id: 300, status_id: NOVO, created_at: 3000 },
      { id: 200, status_id: QUALIFICADO, created_at: 2000 },
      { id: 400, status_id: 143, created_at: 4000 },
    ],
  });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.movidos[0]!.leadId, 300);
  assert.equal(f.notas[0]!.leadId, 300);
  assert.match(f.notas[0]!.texto, /este telefone tem 3 cartões abertos/);
});

test('etapa: move quem está ANTES; quem já está em "Análise agendada" fica; quem passou dela NÃO recebe e o grupo sabe', async () => {
  for (const antes of [108260495, NOVO, 108260503, QUALIFICADO]) {
    const f = falso({ leads: [{ id: 555, status_id: antes }] });
    await W.tratarAtividades(ctx(), [ativ()], f.deps);
    assert.equal(f.movidos.length, 1, `antes ${antes}`);
  }
  const jaEsta = falso({ leads: [{ id: 555, status_id: ALVO }] });
  await W.tratarAtividades(ctx(), [ativ()], jaEsta.deps);
  assert.equal(jaEsta.envios.length, 1, 'remarcação: confirma');
  assert.equal(jaEsta.movidos.length, 0);
  for (const depois of [COMPARECEU, 108260519]) {
    const f = falso({ leads: [{ id: 555, status_id: depois }] });
    await W.tratarAtividades(ctx(), [ativ()], f.deps);
    assert.equal(f.envios.length, 0, `depois ${depois}`);
    assert.equal(f.movidos.length, 0);
    assert.equal(f.notas.length, 0);
    assert.match(f.grupo[0]!, /NÃO enviada: o cliente já tem cartão adiante da análise/);
  }
});

test('config errada (a etapa de destino não é "Análise agendada"): não envia nem move ninguém', async () => {
  const f = falso();
  await W.tratarAtividades(ctx({ cfg: { ...CFG, etapaAnaliseId: 108260515 } }), [ativ()], f.deps);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length + f.grupo.length, 0);
});

test('sem modalidade (com telefone e cartão): não envia, deixa a nota pedindo para completar e avisa o grupo; só uma vez', async () => {
  const f = falso();
  const a = ativ({ description: 'cliente deseja benefício\ncontato 63 9274-2179' });
  await W.tratarAtividades(ctx(), [a], f.deps);
  await W.tratarAtividades(ctx(), [a], f.deps);
  assert.equal(f.envios.length, 0);
  assert.equal(f.movidos.length, 0);
  assert.equal(f.notas.length, 1);
  assert.match(f.notas[0]!.texto, /NÃO enviei a confirmação ao cliente: sem modalidade \(remoto ou presencial\)/);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /Modalidade não informada · Dra Amanda\n⚠️ Confirmação NÃO enviada: sem modalidade/);
  // a equipe completou a descrição: agora sai
  const r = await W.tratarAtividades(ctx(), [ativ({ updated_at: '2026-11-30T10:30:00.000-03:00' })], f.deps);
  assert.equal(r.enviadas, 1);
});

test('sem telefone: não tem como achar o cartão, então só o grupo é avisado', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ description: 'remoto\ncliente quer revisão' })], f.deps);
  assert.equal(f.chamadas.length, 0, 'nem procurou no Kommo');
  assert.equal(f.envios.length + f.notas.length + f.movidos.length, 0);
  assert.match(f.grupo[0]!, /NÃO enviada: sem telefone/);
});

test('telefone que não é celular válido: recusa e avisa', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ description: 'remoto\ncontato 63 3421-1234' })], f.deps);
  assert.equal(f.envios.length, 0);
  assert.match(f.grupo[0]!, /telefone inválido/);
});

test('limite de taxa da Meta: desfaz a marca, para a rodada e tenta de novo depois', async () => {
  const f = falso({ envio: { ok: false, wamid: null, detalhe: {}, incerto: false, limiteDeTaxa: true } });
  const r = await W.tratarAtividades(ctx(), [ativ({ id: 1 }), ativ({ id: 2, description: 'remoto\ncontato 63 9111-2222' })], f.deps);
  assert.equal(r.enviadas, 0);
  assert.equal(f.envios.length, 1, 'a segunda nem tenta');
  assert.equal(f.movidos.length + f.notas.length + f.grupo.length, 0);
  assert.ok(![...(f.banco.get('tram-1')?.keys() ?? [])].some((m) => m.endsWith(':enviando')), 'marca desfeita');
  f.deps.enviarModelo = async (para, v) => {
    f.envios.push({ para, variaveis: v });
    return { ok: true, wamid: 'w', detalhe: null, incerto: false };
  };
  assert.equal((await W.tratarAtividades(ctx(), [ativ({ id: 1 })], f.deps)).enviadas, 1);
});

test('número RESTRITO pela Meta: alerta o João e para', async () => {
  const f = falso({ envio: { ok: false, wamid: null, detalhe: {}, incerto: false, limiteDeTaxa: true, restrito: true } });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.deepEqual(f.chamadas.filter((c) => c.startsWith('alerta:')), ['alerta:restrito']);
});

test('envio INCERTO (Meta sem resposta): NUNCA reenvia; a equipe é avisada para conferir', async () => {
  const f = falso({ envio: { ok: false, wamid: null, detalhe: 'timeout', incerto: true } });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /não sei se saiu/);
  assert.equal(f.notas.length, 1);
  assert.match(f.notas[0]!.texto, /Não sei se a confirmação saiu.*NÃO reenviei/);
  assert.ok(!/complete a descri/.test(f.notas[0]!.texto));
});

test('recusa definitiva da Meta: não repete a cada rodada, avisa a equipe', async () => {
  const f = falso({ envio: { ok: false, wamid: null, detalhe: { error: { code: 131026 } }, incerto: false } });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /a Meta recusou o envio/);
});

test('banco fora: sem marca NÃO se envia', async () => {
  const f = falso({ marcasFalham: true });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.falhas, 1);
  assert.equal(f.envios.length, 0);
});

test('sem grupo configurado: o cliente é confirmado do mesmo jeito', async () => {
  const f = falso({ semGrupo: true });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(f.notas.length, 1);
  assert.equal(r.avisosNoGrupo, 0);
});

test('Evolution recusou o aviso: tenta de novo na rodada seguinte SEM reenviar ao cliente; "sem resposta" nunca repete', async () => {
  const f = falso({ grupo: 'recusado' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.notas.length, 1);
  assert.equal(f.grupo.length, 2, 'duas tentativas do aviso');
  const g = falso({ grupo: 'incerto' });
  await W.tratarAtividades(ctx(), [ativ()], g.deps);
  await W.tratarAtividades(ctx(), [ativ()], g.deps);
  assert.equal(g.grupo.length, 1);
});

test('falhou o move do cartão: a mensagem não é reenviada e o cartão é refeito na rodada seguinte', async () => {
  const f = falso({ falhaMover: true });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.notas.length, 0, 'sem mover, sem nota (a nota diz o que foi feito)');
  f.deps.kommo.setLeadPipeline = async (leadId: number, pipeline: number, status?: number) => void f.movidos.push({ leadId, pipeline, status });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 1);
  assert.equal(f.movidos.length, 1);
  assert.equal(f.notas.length, 1);
});

test('teto por rodada: nunca vira rajada, e o resto sai na rodada seguinte', async () => {
  const numeros = ['9274-2179', '9236-9493', '9205-5295', '9273-8744', '9111-2222'];
  const f = falso({
    leads: numeros.map((_, i) => ({ id: 600 + i, status_id: QUALIFICADO })),
    contatos: numeros.map((n, i) => ({ id: 70 + i, telefones: [`+55 63 9${n}`], leadIds: [600 + i] })),
  });
  const atividades = numeros.map((n, i) => ativ({ id: 10 + i, description: `remoto\ncontato 63 ${n}` }));
  const r1 = await W.tratarAtividades(ctx({ tetoDeEnvios: 2 }), atividades, f.deps);
  assert.equal(r1.enviadas, 2);
  assert.equal(f.envios.length, 2);
  const r2 = await W.tratarAtividades(ctx({ tetoDeEnvios: 2 }), atividades, f.deps);
  assert.equal(r2.enviadas, 2);
  assert.equal(new Set(f.envios.map((e) => e.para)).size, 4, 'ninguém recebeu duas vezes');
});

test('dois processos varrendo juntos: quem não consegue reservar a marca NÃO envia', async () => {
  const f = falso({ outroProcessoReservou: true });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 0);
  assert.equal(f.notas.length + f.movidos.length + f.grupo.length, 0);
});

test('confirmação já enviada e a equipe apaga o telefone depois: nada de "não enviei" para o que já saiu', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  const antes = { notas: f.notas.length, grupo: f.grupo.length };
  await W.tratarAtividades(ctx(), [ativ({ description: 'remoto', updated_at: '2026-11-30T10:30:00.000-03:00' })], f.deps);
  assert.deepEqual({ notas: f.notas.length, grupo: f.grupo.length }, antes);
  assert.equal(f.envios.length, 1);
});

test('depois do envio as etapas do funil não leem: NÃO encerra o passo do cartão; a rodada seguinte move e anota', async () => {
  const f = falso({ semEtapas: true });
  // sem as etapas nem chega a enviar (não dá para saber se o cliente já passou da análise)
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length, 0);
  // saiu com as etapas legíveis, mas a nota falhou; na rodada seguinte as etapas não leem: o passo continua aberto
  const g = falso();
  g.deps.kommo.addLeadNote = async () => {
    throw new Error('Kommo 500');
  };
  await W.tratarAtividades(ctx(), [ativ()], g.deps);
  assert.equal(g.envios.length, 1);
  assert.equal(g.movidos.length, 1);
  g.deps.kommo.listPipelines = async () => {
    throw new Error('timeout');
  };
  g.deps.kommo.listLeadsPorIds = async () => [{ id: 555, status_id: QUALIFICADO, pipeline_id: CFG.pipelineId, created_at: 1000 }] as never;
  await W.tratarAtividades(ctx(), [ativ()], g.deps);
  assert.ok(![...(g.banco.get('tram-1642')?.keys() ?? [])].some((m) => m.endsWith(':cartao')), 'passo do cartão segue aberto');
  g.deps.kommo.addLeadNote = async (leadId: number, texto: string) => {
    g.notas.push({ leadId, texto });
    return { id: 1 };
  };
  g.deps.kommo.listPipelines = async () => [{ id: CFG.pipelineId, name: 'Comercial', statuses: STATUSES }] as never;
  await W.tratarAtividades(ctx(), [ativ()], g.deps);
  assert.equal(g.envios.length, 1, 'nunca reenvia');
  assert.equal(g.notas.length, 1);
  assert.ok([...(g.banco.get('tram-1642')?.keys() ?? [])].some((m) => m.endsWith(':cartao')));
});

const fotoDoBanco = (banco: Map<string, Map<string, number>>): string => JSON.stringify([...banco].map(([d, m]) => [d, [...m.keys()].sort()]).sort());

test('SECO nunca escreve, nem no reparo de uma rodada LIGADA anterior (mover falhou → chave foi para seco)', async () => {
  const f = falso({ falhaMover: true });
  await W.tratarAtividades(ctx(), [ativ()], f.deps); // ligado: enviou, o move falhou, o passo do cartão ficou aberto
  assert.equal(f.envios.length, 1);
  assert.ok(![...(f.banco.get('tram-1642')?.keys() ?? [])].some((m) => m.endsWith(':cartao')));
  f.deps.kommo.setLeadPipeline = async (leadId: number, pipeline: number, status?: number) => void f.movidos.push({ leadId, pipeline, status });
  const antes = { grupo: f.grupo.length, notas: f.notas.length, foto: fotoDoBanco(f.banco) };
  const r = await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(f.movidos.length, 0, 'seco NÃO move');
  assert.equal(f.notas.length, antes.notas, 'seco NÃO escreve nota');
  assert.equal(f.grupo.length, antes.grupo, 'seco NÃO avisa o grupo');
  assert.equal(fotoDoBanco(f.banco), antes.foto, 'seco NÃO grava marca');
  assert.equal(f.envios.length, 1);
  assert.equal(r.enviadas, 0);
});

test('SECO com o cartão sumido depois de um envio: também não grava marca', async () => {
  const f = falso({ falhaMover: true });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  const foto = fotoDoBanco(f.banco);
  f.deps.kommo.buscarContatosPorTelefone = async () => [];
  await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(fotoDoBanco(f.banco), foto);
  assert.equal(f.movidos.length + f.simulacoes.length, 0);
});

test('Meta fora do ar NÃO é "modelo não aprovado": a rodada espera, sem aviso ao grupo e sem marca', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'a Meta não respondeu à consulta do modelo; tente de novo', passageira: true } });
  const r = await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(r.naoEnviadas, 0);
  assert.equal(f.envios.length + f.grupo.length + f.notas.length + f.movidos.length, 0);
  assert.equal(f.banco.size, 0);
  // o seco também só espera (nenhum "pularia" por causa de uma queda da Meta)
  const s = falso({ modelo: { ok: false, motivo: 'timeout', passageira: true } });
  await W.tratarAtividades(ctx({ seco: true }), [ativ()], s.deps);
  assert.equal(s.simulacoes.length, 0);
  // voltou: sai normalmente
  f.deps.conferirModelo = async () => ({ ok: true });
  assert.equal((await W.tratarAtividades(ctx(), [ativ()], f.deps)).enviadas, 1);
});

test('conferirModeloDaUnidade: separa "a Meta não respondeu" (passageira) de "o modelo não vale" (avisa)', async () => {
  const unit = { metaWabaId: '111', metaPhoneNumberId: '222', metaAccessToken: 'token-falso' };
  const corpo = (status: string, text: string) => ({ ok: true, corpo: { data: [{ name: MODELO.template, language: 'pt_BR', status, components: [{ type: 'BODY', text }] }] } });
  const passageira = async (b: Parameters<typeof W.conferirModeloDaUnidade>[1]) => {
    const r = await W.conferirModeloDaUnidade(unit, b);
    return r.ok ? null : r.passageira;
  };
  assert.equal(await passageira(async () => { throw new Error('ECONNRESET'); }), true, 'queda de rede');
  assert.equal(await passageira(async () => ({ ok: false, corpo: null })), true, '5xx / sem resposta');
  assert.equal(await passageira(async () => ({ ok: false, corpo: { error: { code: 190 } } })), true, 'token recusado: é configuração, não modelo');
  assert.equal(await passageira(async () => ({ ok: true, corpo: 'lixo' })), true, 'resposta que não é a lista');
  assert.equal(await W.conferirModeloDaUnidade({ ...unit, metaAccessToken: '' }, async () => ({ ok: true, corpo: { data: [] } })).then((r) => (r.ok ? null : r.passageira)), true, 'sem credencial: nem consultou');
  assert.equal(await passageira(async () => corpo('PENDING', MODELO.textoModelo)), false, 'PENDING: o modelo não vale');
  assert.equal(await passageira(async () => corpo('REJECTED', MODELO.textoModelo)), false);
  assert.equal(await passageira(async () => corpo('APPROVED', 'outro texto')), false, 'texto diferente na Meta');
  assert.equal(await passageira(async () => ({ ok: true, corpo: { data: [] } })), false, 'a Meta não tem o modelo');
  assert.deepEqual(await W.conferirModeloDaUnidade(unit, async () => corpo('APPROVED', MODELO.textoModelo)), { ok: true });
});

test('modelo realmente não aprovado (PENDING) continua avisando o grupo uma vez', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'o modelo está PENDING na Meta', passageira: false } });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /modelo não aprovado/);
});

test('remarcar de volta para um horário já usado (A → B → A) manda de novo: a última mensagem do cliente diz B', async () => {
  const f = falso();
  const A = { start: '2026-12-02T14:00:00.000-03:00' };
  const B = { start: '2026-12-04T09:30:00.000-03:00' };
  const mexida = (n: number) => ({ updated_at: `2026-11-30T${String(9 + n).padStart(2, '0')}:00:00.000-03:00` });
  await W.tratarAtividades(ctx(), [ativ({ ...A, ...mexida(0) })], f.deps);
  await W.tratarAtividades(ctx(), [ativ({ ...B, ...mexida(1) })], f.deps);
  assert.equal(f.envios.length, 2);
  const volta = await W.tratarAtividades(ctx(), [ativ({ ...A, ...mexida(1) })], f.deps);
  assert.equal(volta.enviadas, 1, 'A de novo');
  assert.equal(f.envios.length, 3);
  assert.deepEqual(f.envios[2]!.variaveis.slice(0, 2), ['02/12 (quarta-feira)', '14h00']);
  assert.match(f.grupo[2]!, /Análise remarcada/);
  // e daí em diante é idempotente de novo, em A
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [ativ({ ...A, ...mexida(1) })], f.deps);
  assert.equal(f.envios.length, 3);
  // B de novo depois de A: também manda
  await W.tratarAtividades(ctx(), [ativ({ ...B, ...mexida(2) })], f.deps);
  assert.equal(f.envios.length, 4);
  assert.deepEqual(f.envios[3]!.variaveis.slice(0, 2), ['04/12 (sexta-feira)', '9h30']);
});

test('A → B → A em SECO: decide como se fosse novo e continua sem gravar nada', async () => {
  const f = falso();
  const A = { start: '2026-12-02T14:00:00.000-03:00' };
  await W.tratarAtividades(ctx(), [ativ(A)], f.deps);
  await W.tratarAtividades(ctx(), [ativ({ start: '2026-12-04T09:30:00.000-03:00' })], f.deps);
  const foto = fotoDoBanco(f.banco);
  const r = await W.tratarAtividades(ctx({ seco: true }), [ativ(A)], f.deps);
  assert.equal(r.simuladas, 1, 'o seco vê A como a enviar');
  assert.equal(fotoDoBanco(f.banco), foto);
  assert.equal(f.envios.length, 2);
});

test('envio INCERTO conta no teto e PARA a rodada (nada de mandar a próxima por cima de uma Meta sem resposta)', async () => {
  const numeros = ['9274-2179', '9236-9493', '9205-5295'];
  const f = falso({
    envio: { ok: false, wamid: null, detalhe: 'timeout', incerto: true },
    leads: numeros.map((_, i) => ({ id: 600 + i, status_id: QUALIFICADO })),
    contatos: numeros.map((n, i) => ({ id: 70 + i, telefones: [`+55 63 9${n}`], leadIds: [600 + i] })),
  });
  const atividades = numeros.map((n, i) => ativ({ id: 10 + i, description: `remoto\ncontato 63 ${n}` }));
  await W.tratarAtividades(ctx(), atividades, f.deps);
  assert.equal(f.envios.length, 1, 'a 2ª e a 3ª nem tentam');
  // com teto 1, o incerto também fecha a conta mesmo sem o "parar"
  const g = falso({ envio: { ok: false, wamid: null, detalhe: 'timeout', incerto: true } });
  await W.tratarAtividades(ctx({ tetoDeEnvios: 1 }), [ativ()], g.deps);
  assert.equal(g.envios.length, 1);
});

test('título cancelado: não envia, não escreve e o grupo NÃO recebe nada', async () => {
  const f = falso();
  const r = await W.tratarAtividades(ctx(), [ativ({ id: 2, title: 'CANCELADO - Atendimento - Maria (Dra Amanda)' })], f.deps);
  assert.equal(r.ignoradas, 1);
  assert.equal(f.envios.length + f.grupo.length + f.notas.length + f.movidos.length + f.chamadas.length, 0);
  assert.equal(f.banco.size, 0);
});

test('descrição fala em cancelamento/falta: não envia e o grupo é avisado UMA vez ("BPC cancelado pelo INSS" não some em silêncio)', async () => {
  const f = falso();
  const a = ativ({ description: 'teve o BPC cancelado pelo INSS\nremoto\ncontato 63 9274-2179' });
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [a], f.deps);
  assert.equal(f.envios.length + f.notas.length + f.movidos.length, 0);
  assert.equal(f.grupo.length, 1);
  assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada: a descrição fala em cancelamento\/falta — confira/);
  // em seco: nada vai ao grupo
  const s = falso();
  await W.tratarAtividades(ctx({ seco: true }), [a], s.deps);
  assert.equal(s.grupo.length + s.banco.size, 0);
});

test('DUAS atividades do mesmo cliente e horário: uma confirma, a outra fica "duplicada" até o horário DELA mudar', async () => {
  const f = falso();
  const X = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  const Y = ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:30:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X, Y], f.deps);
  assert.equal(f.envios.length, 1);
  assert.ok(![...(f.banco.get('tram-2')?.keys() ?? [])].some((k) => k.endsWith(':duplicada')), 'no ciclo da vencedora a outra só espera: sem marca');
  // 17h: o X muda; no MESMO ciclo nunca saem dois horários, só o de updated_at mais recente (X, 17h); a Y vira aviso "confira"
  const X17 = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-02T17:00:00.000-03:00', updated_at: '2026-11-30T10:00:00.000-03:00' });
  const r = await W.tratarAtividades(ctx(), [Y, X17], f.deps);
  assert.equal(r.enviadas, 1);
  assert.equal(f.envios.length, 2);
  assert.deepEqual(f.envios[1]!.variaveis.slice(0, 2), ['02/12 (quarta-feira)', '17h00']);
  const avisosY = f.grupo.filter((g) => /duas análises para o mesmo cliente no Tramitação: confira/.test(g));
  assert.equal(avisosY.length, 1);
  assert.match(avisosY[0]!, /14h00/);
  // dali em diante nada se repete
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [Y, X17], f.deps);
  assert.equal(f.envios.length, 2);
  assert.equal(f.grupo.filter((g) => /duas análises/.test(g)).length, 1);
  // o conflito sai de ordem na lista também: a mais recente ganha de qualquer jeito
  const g = falso();
  await W.tratarAtividades(ctx(), [X17, ativ({ id: 7, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:00:00.000-03:00' })], g.deps);
  assert.deepEqual(g.envios.map((e) => e.variaveis[1]), ['17h00']);
});

test('a vencedora some (concluída/apagada): a duplicada completa confirma o horário? NÃO — o cliente já o recebeu; fica resolvida e marcada', async () => {
  const f = falso();
  const X = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  const Y = ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:30:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X, Y], f.deps);
  await W.tratarAtividades(ctx(), [Y], f.deps); // X saiu da lista
  assert.equal(f.envios.length, 1);
  assert.ok([...(f.banco.get('tram-2')?.keys() ?? [])].some((k) => k.endsWith(':duplicada')));
  // e a vencedora que NÃO consegue confirmar (modalidade ambígua) não esconde a outra para sempre
  const g = falso();
  const nova = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T10:00:00.000-03:00', description: 'presencial\nremoto\ncontato 63 9274-2179' });
  const velha = ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [nova, velha], g.deps);
  assert.equal(g.envios.length, 0);
  await W.tratarAtividades(ctx(), [velha], g.deps); // a nova foi apagada
  assert.equal(g.envios.length, 1, 'a velha, completa, confirma');
});

test('sênior 3ª rodada: marca de "duplicada" VELHA não cala a atividade — X 14h enviada, Y 14h duplicada, X vai p/ 17h, X é apagada → Y manda 14h', async () => {
  const f = falso();
  const X = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:30:00.000-03:00' });
  const Y = ativ({ id: 2, created_at: '2026-11-30T09:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X], f.deps); // X 14h enviada
  await W.tratarAtividades(ctx(), [X, Y], f.deps); // Y entra depois, 14h: o telefone já recebeu 14h → marca persistente de duplicada
  assert.equal(f.envios.length, 1);
  assert.ok([...(f.banco.get('tram-2')?.keys() ?? [])].some((k) => k.endsWith(':duplicada')), 'Y marcada como duplicada');
  const X17 = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-02T17:00:00.000-03:00', updated_at: '2026-11-30T10:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [Y, X17], f.deps);
  assert.deepEqual(f.envios.map((e) => e.variaveis[1]), ['14h00', '17h00']);
  // a equipe apaga X (14h é que valia): Y, sozinha, manda 14h — a última mensagem do cliente volta a ser a certa
  await W.tratarAtividades(ctx(), [Y], f.deps);
  assert.deepEqual(f.envios.map((e) => e.variaveis[1]), ['14h00', '17h00', '14h00']);
  // e não repete
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [Y], f.deps);
  assert.equal(f.envios.length, 3);
});

test('sênior 4ª rodada: o conflito NÃO expira com a janela de 72 h — X mandou 14h e 17h, X sai da janela, a equipe edita Y às 14h → Y não manda', async () => {
  const f = falso();
  const X = ativ({ id: 1, created_at: '2026-11-30T08:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X], f.deps); // 14h
  const X17 = ativ({ id: 1, created_at: '2026-11-30T08:00:00.000-03:00', start: '2026-12-02T17:00:00.000-03:00', updated_at: '2026-11-30T10:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X17], f.deps); // remarcada: 17h
  assert.deepEqual(f.envios.map((e) => e.variaveis[1]), ['14h00', '17h00']);
  // X passa a ser "velha" (alterada antes da janela), mas continua aberta e futura no Tramitação; Y (14h) é editada agora
  const X17velha = { ...X17, created_at: '2026-11-20T08:00:00.000-03:00', updated_at: '2026-11-25T10:00:00.000-03:00' };
  const Y = ativ({ id: 2, created_at: '2026-11-30T10:30:00.000-03:00', updated_at: '2026-11-30T10:30:00.000-03:00' });
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [X17velha, Y], f.deps);
  assert.deepEqual(f.envios.map((e) => e.variaveis[1]), ['14h00', '17h00'], 'o cliente que recebeu 17h não recebe 14h');
  assert.equal(f.grupo.filter((g) => /duas análises para o mesmo cliente no Tramitação: confira/.test(g)).length, 1);
  // e com o mesmo horário (Y também às 17h) não há conflito: Y fica como duplicada, sem envio e sem aviso
  const g = falso();
  await W.tratarAtividades(ctx(), [X], g.deps);
  await W.tratarAtividades(ctx(), [X17], g.deps);
  const Y17 = ativ({ id: 2, created_at: '2026-11-30T10:30:00.000-03:00', updated_at: '2026-11-30T10:30:00.000-03:00', start: '2026-12-02T17:00:00.000-03:00' });
  const avisosAntes = g.grupo.length;
  for (let i = 0; i < 3; i++) await W.tratarAtividades(ctx(), [X17velha, Y17], g.deps);
  assert.equal(g.envios.length, 2);
  assert.equal(g.grupo.length, avisosAntes);
});

test('duplicada que perdeu o telefone (a equipe apagou) sai calada: nada de "NÃO enviada: sem telefone" no grupo', async () => {
  const f = falso();
  const X = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T08:30:00.000-03:00' });
  const Y = ativ({ id: 2, created_at: '2026-11-30T09:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [X], f.deps);
  await W.tratarAtividades(ctx(), [X, Y], f.deps); // Y duplicada (marca persistente)
  const avisos = f.grupo.length;
  const Ysem = { ...Y, description: 'cliente deseja ver a viabilidade de um benefício devido hérnia de disco\nremoto', updated_at: '2026-11-30T10:00:00.000-03:00' };
  for (let i = 0; i < 2; i++) await W.tratarAtividades(ctx(), [X, Ysem], f.deps);
  assert.equal(f.grupo.length, avisos);
  assert.equal(f.envios.length, 1);
});

test('atividade que JÁ enviou e ainda tem o passo do cartão aberto não é travada por um conflito novo', async () => {
  const f = falso({ falhaMover: true });
  const A = ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', updated_at: '2026-11-30T09:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [A], f.deps); // enviou; o move falhou
  f.deps.kommo.setLeadPipeline = async (leadId: number, pipeline: number, status?: number) => void f.movidos.push({ leadId, pipeline, status });
  const B = ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-03T10:00:00.000-03:00', updated_at: '2026-11-30T10:30:00.000-03:00' });
  await W.tratarAtividades(ctx(), [A, B], f.deps);
  assert.equal(f.movidos.length, 1, 'o reparo da A rodou');
  assert.equal(f.notas.length, 1);
});

test('edição boba na atividade MAIS VELHA não faz o cliente receber 15h e depois 10h: quem entregou é a dona do horário', async () => {
  const f = falso();
  const velha = (up: string) => ativ({ id: 1, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-02T10:00:00.000-03:00', updated_at: up });
  const nova = (up: string) => ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-02T15:00:00.000-03:00', updated_at: up });
  await W.tratarAtividades(ctx(), [nova('2026-11-30T09:00:00.000-03:00')], f.deps); // só a nova existe: envia 15h
  assert.equal(f.envios.length, 1);
  // agora a velha (10h) é criada/mexida DEPOIS: ela passa na frente por updated_at, mas não é a dona da entrega → ninguém envia, a equipe confere
  await W.tratarAtividades(ctx(), [velha('2026-11-30T10:00:00.000-03:00'), nova('2026-11-30T09:00:00.000-03:00')], f.deps);
  assert.equal(f.envios.length, 1);
  const avisos = f.grupo.filter((g) => /duas análises/.test(g));
  assert.equal(avisos.length, 1, 'a que não pode enviar avisa "confira" (a outra já confirmou)');
  assert.match(avisos[0]!, /10h00/);
});

test('conflito de telefone em SECO: nada vai ao grupo nem é gravado', async () => {
  const f = falso();
  await W.tratarAtividades(ctx({ seco: true }), [ativ({ id: 1 }), ativ({ id: 2, created_at: '2026-11-29T08:00:00.000-03:00', start: '2026-12-03T10:00:00.000-03:00', updated_at: '2026-11-30T08:00:00.000-03:00' })], f.deps);
  assert.equal(f.grupo.length + f.banco.size + f.envios.length, 0);
});

test('A → B (recusado pela Meta) → A: o cliente já tem A; não reenvia e não relê o Kommo a cada rodada', async () => {
  const f = falso();
  const A = { start: '2026-12-02T14:00:00.000-03:00' };
  const B = { start: '2026-12-04T09:30:00.000-03:00' };
  await W.tratarAtividades(ctx(), [ativ(A)], f.deps);
  let tentativas = 1;
  f.deps.enviarModelo = async () => {
    tentativas++;
    return { ok: false, wamid: null, detalhe: { error: { code: 131026 } }, incerto: false };
  };
  await W.tratarAtividades(ctx(), [ativ(B)], f.deps);
  const kommoAntes = f.chamadas.filter((c) => c === 'busca').length;
  for (let i = 0; i < 4; i++) await W.tratarAtividades(ctx(), [ativ(A)], f.deps);
  assert.equal(tentativas, 2, 'A (1) e B (recusado): A não é reenviado');
  assert.equal(f.chamadas.filter((c) => c === 'busca').length, kommoAntes, 'nem relê o Kommo');
  // e B segue resolvido (recusado), sem laço de tentativas
  for (let i = 0; i < 4; i++) await W.tratarAtividades(ctx(), [ativ(B)], f.deps);
  assert.equal(tentativas, 2);
});

test('ultimaEntrega: recusa definitiva não conta; envio incerto conta', () => {
  const m = (o: Record<string, number>) => new Map(Object.entries(o).map(([k, v]) => [`confirmacao_analise:${k}`, v] as const));
  assert.deepEqual(W.ultimaEntrega(m({ '100:enviando': 1, '100:enviado': 2, '200:enviando': 3, '200:falhou': 4 })), { epoch: 100, em: 2 });
  assert.deepEqual(W.ultimaEntrega(m({ '100:enviando': 1, '100:enviado': 2, '200:enviando': 3 })), { epoch: 200, em: 3 });
  assert.equal(W.ultimaEntrega(m({ '200:enviando': 3, '200:falhou': 4 })), null);
  assert.equal(W.ultimaEntrega(m({})), null);
});

test('alertador: aviso que NÃO saiu (Telegram fora/sem token) não ativa a trava', async () => {
  let agora = 1_000_000;
  let sai = false;
  const tentativas: string[] = [];
  const alertar = W.criarAlertador(async (t) => {
    tentativas.push(t);
    return sai;
  }, () => agora);
  await alertar('restrito', 'restrito', 3600_000);
  agora += 60_000;
  await alertar('restrito de novo', 'restrito', 3600_000);
  assert.equal(tentativas.length, 2, 'tentou de novo, a trava não foi ativada');
  sai = true;
  agora += 60_000;
  await alertar('restrito 3', 'restrito', 3600_000);
  agora += 60_000;
  await alertar('restrito 4', 'restrito', 3600_000);
  assert.equal(tentativas.length, 3, 'agora saiu e a trava vale');
});

test('alertador: cada assunto tem a sua trava (Meta fora não cala número restrito)', async () => {
  let agora = 1_000_000;
  const saiu: string[] = [];
  const alertar = W.criarAlertador(async (t) => void saiu.push(t), () => agora);
  await alertar('meta fora', 'meta-fora', 3 * 3600_000);
  await alertar('restrito', 'restrito', 3600_000);
  await alertar('meta fora de novo', 'meta-fora', 3 * 3600_000);
  assert.deepEqual(saiu, ['meta fora', 'restrito']);
  agora += 3600_001;
  await alertar('restrito 2', 'restrito', 3600_000);
  await alertar('meta ainda', 'meta-fora', 3 * 3600_000);
  assert.deepEqual(saiu, ['meta fora', 'restrito', 'restrito 2']);
  agora += 3 * 3600_000;
  await alertar('meta de novo', 'meta-fora', 3 * 3600_000);
  assert.equal(saiu.length, 4);
});

test('motivos diferentes viram marcas diferentes (o código do motivo, não o texto cortado): cada um avisa o grupo', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ description: 'cliente quer revisão' })], f.deps); // sem telefone + sem modalidade
  await W.tratarAtividades(ctx(), [ativ({ description: 'remoto?' })], f.deps); // sem telefone + modalidade incerta
  await W.tratarAtividades(ctx(), [ativ({ description: 'remoto?' })], f.deps); // repetiu: nada novo
  assert.equal(f.grupo.length, 2);
  assert.notEqual(f.grupo[0], f.grupo[1]);
  const chaves = [...(f.banco.get('tram-1642')?.keys() ?? [])];
  assert.ok(chaves.some((k) => k.endsWith('grupo:nao:sem-telefone+sem-modalidade')), chaves.join(','));
  assert.ok(chaves.some((k) => k.endsWith('grupo:nao:sem-telefone+modalidade-incerta')), chaves.join(','));
});

test('nome do título que NÃO bate com o do cartão: não envia e o grupo é avisado', async () => {
  const f = falso({ leads: [{ id: 555, status_id: QUALIFICADO, name: 'Maria Carmen Vieira' }], nomeDoContato: 'Maria Carmen' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.envios.length + f.movidos.length + f.notas.length, 0);
  assert.match(f.grupo[0]!, /⚠️ Confirmação NÃO enviada: nome do Tramitação não bate com o do cartão/);
});

test('nome: bate pelo CONTATO quando o cartão tem nome genérico; entre vários cartões usa o que bate, não o mais recente', async () => {
  const pelaContato = falso({ leads: [{ id: 555, status_id: QUALIFICADO, name: 'Lead #4455' }], nomeDoContato: 'Luzilene' });
  await W.tratarAtividades(ctx(), [ativ()], pelaContato.deps);
  assert.equal(pelaContato.envios.length, 1);
  const varios = falso({
    leads: [
      { id: 100, status_id: QUALIFICADO, created_at: 1000, name: 'Luzilene Mendes' },
      { id: 300, status_id: NOVO, created_at: 3000, name: 'Yasmim Mendes' },
    ],
    nomeDoContato: null,
  });
  await W.tratarAtividades(ctx(), [ativ()], varios.deps);
  assert.equal(varios.movidos[0]!.leadId, 100);
  assert.equal(varios.notas[0]!.leadId, 100);
});

test('remarcação ainda NÃO enviada (descrição incompleta) não repete nota nem aviso a cada rodada', async () => {
  const f = falso();
  await W.tratarAtividades(ctx(), [ativ({ start: '2026-12-02T14:00:00.000-03:00' })], f.deps); // confirmou A
  const B = ativ({ start: '2026-12-04T09:30:00.000-03:00', description: 'cliente deseja benefício\ncontato 63 9274-2179', updated_at: '2026-11-30T10:00:00.000-03:00' });
  for (let i = 0; i < 5; i++) await W.tratarAtividades(ctx(), [B], f.deps);
  assert.equal(f.notas.filter((n) => /NÃO enviei/.test(n.texto)).length, 1, 'uma nota só');
  assert.equal(f.grupo.filter((g) => /NÃO enviada/.test(g)).length, 1, 'um aviso só');
  // o mesmo na volta A → B → A com o modelo fora de aprovação
  const g = falso();
  const A = ativ({ start: '2026-12-02T14:00:00.000-03:00' });
  await W.tratarAtividades(ctx(), [A], g.deps);
  await W.tratarAtividades(ctx(), [ativ({ start: '2026-12-04T09:30:00.000-03:00' })], g.deps);
  g.deps.conferirModelo = async () => ({ ok: false, motivo: 'PENDING', passageira: false });
  for (let i = 0; i < 4; i++) await W.tratarAtividades(ctx(), [A], g.deps);
  assert.equal(g.grupo.filter((x) => /modelo não aprovado/.test(x)).length, 1);
  assert.equal(g.envios.length, 2);
});

test('Meta que não dá para consultar por 3 rodadas seguidas: o João é avisado (e o grupo continua sem alarme)', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'token recusado (190)', passageira: true } });
  for (let i = 0; i < 2; i++) await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.chamadas.filter((c) => c.startsWith('alerta:')).length, 0);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.deepEqual(f.chamadas.filter((c) => c.startsWith('alerta:')), ['alerta:meta-fora']);
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.chamadas.filter((c) => c.startsWith('alerta:')).length, 1, 'não repete a cada rodada');
  assert.equal(f.grupo.length, 0);
  // voltou: o contador zera
  f.deps.conferirModelo = async () => ({ ok: true });
  await W.tratarAtividades(ctx(), [ativ({ id: 99, description: 'remoto\ncontato 63 9274-2179' })], f.deps);
  f.deps.conferirModelo = async () => ({ ok: false, motivo: 'x', passageira: true });
  await W.tratarAtividades(ctx(), [ativ({ id: 98 })], f.deps);
  assert.equal(f.chamadas.filter((c) => c.startsWith('alerta:')).length, 1);
});

test('o contador de "Meta fora" não conta em seco (seco nunca alerta nem prepara alerta)', async () => {
  const f = falso({ modelo: { ok: false, motivo: 'timeout', passageira: true } });
  for (let i = 0; i < 5; i++) await W.tratarAtividades(ctx({ seco: true }), [ativ()], f.deps);
  assert.equal(f.chamadas.filter((c) => c.startsWith('alerta:')).length, 0);
  // ligado: começa do zero (as 5 rodadas de seco não contam)
  for (let i = 0; i < 2; i++) await W.tratarAtividades(ctx(), [ativ()], f.deps);
  assert.equal(f.chamadas.filter((c) => c.startsWith('alerta:')).length, 0);
});

test('envio incerto também marca o telefone: a atividade duplicada do mesmo horário não manda por cima', async () => {
  const f = falso({ envio: { ok: false, wamid: null, detalhe: 'timeout', incerto: true } });
  await W.tratarAtividades(ctx(), [ativ({ id: 1 })], f.deps);
  assert.equal(f.envios.length, 1);
  await W.tratarAtividades(ctx(), [ativ({ id: 2, title: 'Atendimento Luzilene (Dra Amanda)' })], f.deps);
  assert.equal(f.envios.length, 1);
});


test('log da varredura só quando muda: análise travada não loga de 10 em 10 min', () => {
  const r = (over: Partial<Parameters<typeof W.devoLogarAVarredura>[2]> = {}) => ({ lidas: 5, ignoradas: 3, foraDaJanela: 0, enviadas: 0, simuladas: 0, naoEnviadas: 0, avisosNoGrupo: 0, falhas: 0, ...over });
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r()), false);
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 2 })), true, 'apareceu');
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 2 })), false, 'mesma coisa 10 min depois');
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 2 })), false);
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 3 })), true, 'mudou');
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 3, enviadas: 1 })), true, 'envio sempre loga');
  assert.equal(W.devoLogarAVarredura('u', 'ligado', r({ naoEnviadas: 3, enviadas: 1 })), true);
  assert.equal(W.devoLogarAVarredura('u', 'seco', r({ simuladas: 1 })), true);
  assert.equal(W.devoLogarAVarredura('u', 'seco', r({ simuladas: 1 })), false);
});


test('a unidade fora da lista nunca é varrida (só a Magalhães tem config)', () => {
  assert.deepEqual(Object.keys(CONFIG_POR_UNIDADE), ['magalhaes-advocacia']);
});

test('reparo pós-envio: com o cartão já movido e o aviso ao grupo pendente, uma busca que FALHA não cala o aviso (sai sem «sem cartão»)', async () => {
  const f = falso({ grupo: 'recusado' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps); // envia, move, anota; o aviso é recusado
  f.deps.kommo.buscarContatosPorTelefone = async () => {
    throw new Error('Kommo 500');
  };
  const antes = f.grupo.length;
  const f2deps = { ...f.deps, avisarGrupo: async (t: string) => (f.grupo.push(t), 'ok' as const) };
  const r = await W.tratarAtividades(ctx(), [ativ()], f2deps);
  assert.equal(r.falhas, 0);
  assert.equal(f.grupo.length, antes + 1);
  assert.doesNotMatch(f.grupo[f.grupo.length - 1]!, /sem cartão/);
  assert.match(f.grupo[f.grupo.length - 1]!, /✅ Confirmação enviada/);
});

test('reparo pós-envio: o cartão virou GANHO antes do aviso — o aviso não diz «sem cartão»', async () => {
  const f = falso({ grupo: 'recusado' });
  await W.tratarAtividades(ctx(), [ativ()], f.deps);
  const ganho = falso({ leads: [{ id: 555, status_id: 142 }] });
  const f2deps = { ...f.deps, kommo: ganho.deps.kommo, avisarGrupo: async (t: string) => (f.grupo.push(t), 'ok' as const) };
  await W.tratarAtividades(ctx(), [ativ()], f2deps);
  assert.doesNotMatch(f.grupo[f.grupo.length - 1]!, /sem cartão/);
});
