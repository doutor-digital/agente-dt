// Lista diária «faltam dados» no grupo da clínica (chave chatwoot-lista-faltam-dados, 14/12/2026): a regra de quem entra, o texto, a janela do dia e o ciclo com portas de mentira. Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const L = await import('./chatwoot-faltam-dados-lista.js');
const { ETAPAS_DO_MOLDE, mapaDaColuna } = await import('./chatwoot-etapas.js');
const { LOGICA_FILTROS_JS } = await import('./chatwoot-aparencia-filtros.js');
const { PAPEIS_QUE_EXIGEM } = await import('./chatwoot-etapa-exige.js');

const TODAS = new Set(['etapa', 'data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou', 'qualificacao', 'retomar_em', 'ligacoes', 'motivo_nao_agendamento', 'motivo_nao_fechamento', 'valor_fechado', 'programa']);
const tem = (k: string) => TODAS.has(k);
const conv = (id: number, nome: string, etapa: string, atributos: Record<string, unknown> = {}): import('./chatwoot-faltam-dados-lista.js').ConversaDaLista => ({ id, nome, etapa, atributos: { etapa, ...atributos } });
const rotulo = (p: string) => L.rotuloDaEtapaNaLista(ETAPAS_DO_MOLDE, p);

test('NOME: só o primeiro nome, com inicial maiúscula; o que não é nome de gente vira «Paciente»', () => {
  assert.equal(L.primeiroNomeDaLista('ana PAULA souza'), 'Ana');
  assert.equal(L.primeiroNomeDaLista('  José  '), 'José');
  assert.equal(L.primeiroNomeDaLista('Ágata'), 'Ágata');
  for (const x of ['', '   ', '+55 63 99999-0000', '5563999990000', '#47', 'A', null as unknown as string, undefined as unknown as string]) assert.equal(L.primeiroNomeDaLista(x), 'Paciente', String(x));
});

test('QUEM ENTRA: o que a etapa exige e não está preenchido, na ordem do funil e da conversa mais nova para a mais antiga; quem está em regra ou em etapa sem exigência fica de fora', () => {
  const itens = L.itensDaLista([
    conv(10, 'Ana Lima', 'Agendado', { data_consulta: '2026-12-20' }),
    conv(11, 'Bruno', 'Agendado'),
    conv(12, 'Carla', 'Agendado', { data_consulta: '2026-12-20', hora_consulta: '10:00', categoria_consulta: 'Avaliação', quem_agendou: 'Rita' }),
    conv(13, 'Davi', 'Perdido', { motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 }),
    conv(14, 'Eva', 'Perdido', { motivo_nao_agendamento: 'Não perturbar' }),
    conv(15, 'Fábio', 'Sofia qualifica'),
    conv(16, 'Gil', 'Esperando humano'),
    conv(17, 'Hugo', 'Fechou', { valor_fechado: 3000 }),
  ], { mapa: ETAPAS_DO_MOLDE, tem });
  assert.deepEqual(itens.map((i) => [i.conversa, i.nome, i.papel, i.falta]), [
    [16, 'Gil', 'Esperando humano', ['qualificacao']],
    [11, 'Bruno', 'Agendado', ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou']],
    [10, 'Ana', 'Agendado', ['hora_consulta', 'categoria_consulta', 'quem_agendou']],
    [17, 'Hugo', 'Fechou', ['programa']],
    [13, 'Davi', 'Perdido', ['ligacoes']],
  ]);
  assert.deepEqual(L.itensDaLista([conv(1, 'Ana', 'Agendado')], { mapa: ETAPAS_DO_MOLDE, tem: () => false }), [], 'campo que a conta não tem não é exigido');
});

test('QUEM ENTRA: conta com nomes próprios de etapa vale pelo papel, e o texto usa o nome da conta', () => {
  const mapa = mapaDaColuna({ comercial: [{ papel: 'Novo lead', nome: 'Entrada' }, { papel: 'Sofia qualifica', nome: 'Qualificando' }, { papel: 'Agendado', nome: 'Marcou' }, { papel: 'Fechou', nome: 'Fechado' }, { papel: 'Perdido', nome: 'Descartado' }], tratamento: [{ papel: 'Em tratamento', nome: 'Em tratamento' }, { papel: 'Alta', nome: 'Alta' }] })!;
  const itens = L.itensDaLista([conv(1, 'Ana', 'Marcou')], { mapa, tem });
  assert.deepEqual(itens.map((i) => i.papel), ['Agendado']);
  assert.match(L.textoDaLista(itens, { rotuloDaEtapa: (p) => L.rotuloDaEtapaNaLista(mapa, p) })!, /\nMarcou \(1\)\n/);
  assert.deepEqual(L.etapasParaPedir(mapa).sort(), ['Descartado', 'Fechado', 'Marcou'].sort(), 'só as etapas que a conta tem e que exigem algo');
  assert.deepEqual([...L.etapasParaPedir(ETAPAS_DO_MOLDE)].sort(), [...PAPEIS_QUE_EXIGEM].sort(), 'no molde, as 8 etapas que exigem algo');
});

test('TEXTO: o exemplo que o João leva à clínica (nomes e endereço fictícios)', () => {
  const itens = L.itensDaLista([
    conv(101, 'Ana Souza', 'Agendado', { data_consulta: '2026-12-20', categoria_consulta: 'Avaliação', quem_agendou: 'Rita' }),
    conv(100, 'Bruno Lima', 'Agendado', { data_consulta: '2026-12-21' }),
    conv(98, 'Carla Dias', 'Fechou', { valor_fechado: 3500 }),
    conv(95, 'Davi Rocha', 'Esperando humano'),
    conv(90, 'Eva Costa', 'Perdido', { motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 }),
  ], { mapa: ETAPAS_DO_MOLDE, tem });
  const texto = L.textoDaLista(itens, { rotuloDaEtapa: rotulo, linkDe: (id) => `https://crm.exemplo.com.br/app/accounts/1/conversations/${id}` })!;
  assert.equal(texto, [
    'Bom dia! 📋 Estes pacientes estão numa etapa, mas ainda faltam dados para preencher:',
    '',
    'Esperando atendimento (1)',
    '• Davi: falta a qualificação',
    '  https://crm.exemplo.com.br/app/accounts/1/conversations/95',
    '',
    'Agendou (2)',
    '• Ana: falta a hora da consulta',
    '  https://crm.exemplo.com.br/app/accounts/1/conversations/101',
    '• Bruno: faltam a hora da consulta, o tipo da consulta e quem agendou',
    '  https://crm.exemplo.com.br/app/accounts/1/conversations/100',
    '',
    'Fechou o tratamento (1)',
    '• Carla: falta o programa',
    '  https://crm.exemplo.com.br/app/accounts/1/conversations/98',
    '',
    'Perdido (1)',
    '• Eva: faltam as ligações (pelo menos 3)',
    '  https://crm.exemplo.com.br/app/accounts/1/conversations/90',
    '',
    'Abra cada conversa e preencha para sair desta lista.',
  ].join('\n'));
});

test('TEXTO: um paciente só fala no singular; nenhum nome inteiro, telefone ou termo técnico; sem ninguém, não há mensagem', () => {
  const um = L.itensDaLista([conv(5, 'Maria Aparecida dos Santos', 'Frio')], { mapa: ETAPAS_DO_MOLDE, tem });
  const t = L.textoDaLista(um, { rotuloDaEtapa: rotulo })!;
  assert.match(t, /Frio \(1\)\n• Maria: falta o motivo\n\nAbra a conversa e preencha para sair desta lista\.$/);
  assert.ok(!/Aparecida|Santos/.test(t), 'só o primeiro nome');
  assert.ok(!/\d{8,}/.test(t), 'nenhum telefone');
  assert.ok(!/campo|atributo|custom|etapa_|_consulta|ligacoes|null|undefined/i.test(t), 'sem termo técnico');
  assert.equal(L.textoDaLista([], { rotuloDaEtapa: rotulo }), null);
});

test('TEXTO: passou de 12 pacientes (ou de ~1.400 caracteres) vira «e mais N»; nunca passa do que a Evolution aceita', () => {
  const muitos = Array.from({ length: 30 }, (_, i) => conv(200 + i, 'Paciente', 'Agendado'));
  const itens = L.itensDaLista(muitos, { mapa: ETAPAS_DO_MOLDE, tem });
  const t = L.textoDaLista(itens, { rotuloDaEtapa: rotulo })!;
  assert.equal(t.match(/^• /gm)!.length, L.MAXIMO_NA_LISTA);
  assert.match(t, /… e mais 18 pacientes\./);
  assert.match(t, /Agendou \(30\)/, 'o total da etapa é o real, não o mostrado');
  const comLink = L.textoDaLista(itens, { rotuloDaEtapa: rotulo, linkDe: (id) => `https://crm.exemplo.com.br/app/accounts/1/conversations/${id}` })!;
  assert.ok(comLink.length <= 1400, `com links ficou com ${comLink.length}`);
  assert.match(comLink, /… e mais \d+ pacientes\./);
  const um = L.textoDaLista(L.itensDaLista(muitos.slice(0, 13), { mapa: ETAPAS_DO_MOLDE, tem }), { rotuloDaEtapa: rotulo })!;
  assert.match(um, /… e mais 1 paciente\./, 'no singular');
});

test('JANELA: segunda a sábado, das 8h30 às 11h (hora da unidade); domingo e fora do horário não', () => {
  const p = (ano: number, mes: number, dia: number, hora: number, min: number) => ({ ano, mes, dia, hora, min });
  assert.equal(L.horaDaLista(p(2026, 12, 14, 8, 30)).vale, true, 'segunda 8h30');
  assert.equal(L.horaDaLista(p(2026, 12, 14, 8, 29)).vale, false);
  assert.equal(L.horaDaLista(p(2026, 12, 14, 10, 59)).vale, true);
  assert.equal(L.horaDaLista(p(2026, 12, 14, 11, 0)).vale, false);
  assert.equal(L.horaDaLista(p(2026, 12, 19, 9, 0)).vale, true, 'sábado');
  assert.equal(L.horaDaLista(p(2026, 12, 20, 9, 0)).vale, false, 'domingo');
  assert.equal(L.horaDaLista(p(2026, 12, 14, 9, 0)).dia, '2026-12-14');
  assert.equal(L.horaDaLista(p(2027, 1, 4, 9, 0)).dia, '2027-01-04', 'zeros à esquerda');
});

test('PEDIDO ao CRM: conversas ABERTAS, uma linha por etapa ligadas por OU (o «aberta» se repete), último filtro fecha a cadeia; é o MESMO formato do filtro da tela', () => {
  const c = L.consultaDasEtapas(['Agendado', 'Fechou', 'Perdido'])!.payload;
  assert.deepEqual(c.map((x) => x.attribute_key), ['status', 'etapa', 'status', 'etapa', 'status', 'etapa']);
  assert.deepEqual(c.map((x) => x.query_operator), ['AND', 'OR', 'AND', 'OR', 'AND', null]);
  assert.deepEqual(c.map((x) => x.values), [['open'], ['Agendado'], ['open'], ['Fechou'], ['open'], ['Perdido']]);
  const F = new Function(LOGICA_FILTROS_JS)() as { consultaDe(q: unknown, ou?: unknown): { payload: unknown[] } };
  const dela = F.consultaDe([['etapa', ['Agendado']]], { ramos: [[['etapa', ['Fechou']]], [['etapa', ['Perdido']]]] }).payload;
  assert.deepEqual(JSON.parse(JSON.stringify(dela)), JSON.parse(JSON.stringify(c)), 'o servidor e a tela pedem do mesmo jeito');
});

// ── o ciclo ─────────────────────────────────────────────────────────────────────────────────────────
const SEGUNDA_9H = { ano: 2026, mes: 12, dia: 14, hora: 9, min: 0 };
function portas(o: { leitura?: 'nada' | 'normal' | 'falha'; grupo?: string | null; envio?: 'ok' | 'nao_saiu' | 'incerto' | 'recusado'; canal?: boolean } = {}) {
  const marcas = new Set<string>(); const registro: string[] = []; const enviados: Array<{ grupo: string; texto: string }> = [];
  const p: import('./chatwoot-faltam-dados-lista.js').PortasDaLista = {
    async ler() {
      registro.push('ler');
      if (o.leitura === 'falha') return null;
      return { conversas: o.leitura === 'nada' ? [conv(1, 'Ana', 'Compareceu')] : [conv(1, 'Ana Souza', 'Agendado')], mapa: ETAPAS_DO_MOLDE, tem, linkDe: (id) => `https://crm.exemplo.com.br/c/${id}` };
    },
    canalPronto: () => o.canal !== false,
    async jaFeita(chave, modo) { registro.push('jaFeita'); return marcas.has(`${modo}|${chave}`); },
    grupo: () => (o.grupo === undefined ? '120363000000000000@g.us' : o.grupo),
    async reivindicar(chave, modo) { registro.push(`reivindicar:${modo}`); const k = `${modo}|${chave}`; if (marcas.has(k)) return false; marcas.add(k); return true; },
    async desfazer(chave, modo) { registro.push('desfazer'); marcas.delete(`${modo}|${chave}`); },
    async enviar(grupo, texto) { registro.push('enviar'); enviados.push({ grupo, texto }); return o.envio ?? 'ok'; },
  };
  return { p, registro, enviados, marcas };
}

test('CICLO: fora da janela não lê nada; sem leitura, sem ninguém para listar ou sem grupo não manda', async () => {
  const a = portas();
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, hora: 7 }, a.p), 'fora-da-janela'); assert.deepEqual(a.registro, [], 'nenhuma leitura de rede fora da janela');
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, portas({ leitura: 'falha' }).p), 'sem-leitura');
  const n = portas({ leitura: 'nada' });
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, n.p), 'nada-a-listar'); assert.deepEqual(n.registro, ['jaFeita', 'ler'], 'sem ninguém não marca nem manda');
  const g = portas({ grupo: null });
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, g.p), 'sem-grupo'); assert.deepEqual(g.registro, ['jaFeita', 'reivindicar:ligado'], 'sem grupo: anota o dia e pára, sem ler o CRM');
});

test('CICLO: SECO nunca envia (nem com grupo e canal): anota a marca «seco» e o log leva só a contagem', async () => {
  const c = portas(); const avisos: Array<[string, Record<string, unknown>]> = [];
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'seco', SEGUNDA_9H, c.p, (m, d) => avisos.push([m, d])), 'seco');
  assert.deepEqual(c.registro, ['jaFeita', 'ler', 'reivindicar:seco']); assert.deepEqual(c.enviados, []);
  assert.deepEqual(avisos.map((a) => a[1]), [{ unit: 'clinica-exemplo', pacientes: 1, temGrupo: true, caracteres: avisos[0]![1].caracteres }]);
  assert.ok(!JSON.stringify(avisos).includes('Ana'), 'nome de paciente não vai para o log');
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'seco', SEGUNDA_9H, c.p), 'ja-feita', 'uma vez por dia também no seco');
  // seco e ligado têm marcas separadas: medir no seco não gasta o dia do ligado
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, c.p), 'enviada');
});

test('CICLO: LIGADO manda UMA vez por dia, ao grupo; o 2º ciclo do dia não manda de novo; no dia seguinte manda', async () => {
  const c = portas();
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, c.p), 'enviada');
  assert.equal(c.enviados.length, 1); assert.equal(c.enviados[0]!.grupo, '120363000000000000@g.us'); assert.match(c.enviados[0]!.texto, /^Bom dia!/);
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min: 10 }, c.p), 'ja-feita'); assert.equal(c.enviados.length, 1);
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, dia: 15 }, c.p), 'enviada'); assert.equal(c.enviados.length, 2);
  assert.equal(await L.cicloDaLista('outra-clinica', 'ligado', SEGUNDA_9H, c.p), 'enviada', 'a marca é por unidade');
});

test('CICLO: envio que NÃO saiu desfaz a marca e tenta de novo; envio INCERTO mantém a marca (nunca em dobro)', async () => {
  for (const envio of ['nao_saiu', 'recusado'] as const) {
    const c = portas({ envio });
    assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, c.p), 'nao-saiu'); assert.ok(c.registro.includes('desfazer'));
    assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min: 10 }, c.p), 'nao-saiu', 'o ciclo seguinte tenta de novo'); assert.equal(c.enviados.length, 2);
  }
  const i = portas({ envio: 'incerto' });
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, i.p), 'incerto'); assert.ok(!i.registro.includes('desfazer'));
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min: 10 }, i.p), 'ja-feita'); assert.equal(i.enviados.length, 1);
});

test('CICLO: erro inesperado não lança', async () => {
  const ruim = { ...portas().p, async ler() { throw new Error('rede'); } };
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, ruim), 'sem-leitura');
});

test('WORKER: sem caixa com a chave a volta não faz nada (nem banco, nem rede); a unidade sem conta não tem portas', async () => {
  const W = await import('./chatwoot-faltam-dados-worker.js');
  await W.varrerAsListas(new Date('2026-12-14T12:00:00Z'));
  assert.equal(W.portasReaisDaLista('unidade-que-nao-existe'), null);
  W.stopListaFaltamDadosWorker();
});

test('CICLO: a marca do dia é conferida ANTES de ler o CRM: depois de enviar (ou anotar em seco) nada mais é lido naquele dia', async () => {
  const c = portas();
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, c.p), 'enviada');
  const lidas = () => c.registro.filter((x) => x === 'ler').length;
  assert.equal(lidas(), 1);
  for (const min of [10, 20, 30]) assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min }, c.p), 'ja-feita');
  assert.equal(lidas(), 1, 'os ciclos seguintes do mesmo dia não leem o CRM');
  const s = portas();
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'seco', SEGUNDA_9H, s.p), 'seco');
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'seco', { ...SEGUNDA_9H, min: 10 }, s.p), 'ja-feita'); assert.equal(s.registro.filter((x) => x === 'ler').length, 1, 'também no seco');
  // envio que não saiu desfaz a marca: no ciclo seguinte lê e tenta de novo
  const n = portas({ envio: 'nao_saiu' });
  await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, n.p); await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min: 10 }, n.p);
  assert.equal(n.registro.filter((x) => x === 'ler').length, 2);
});

test('TETO: as 200 conversas contadas são só as da unidade (as de outra caixa da mesma conta não gastam o teto); página com menos de 25 é a última; há um limite de páginas', async () => {
  const bruta = (id: number, inbox: number) => ({ id, inbox_id: inbox });
  const aceita = (b: any) => (b.inbox_id === 7 ? conv(b.id, 'Ana', 'Agendado') : null);
  // 3 páginas cheias: 20 da unidade + 5 de outra caixa em cada; termina na página curta
  const paginas = [0, 1, 2].map((p) => Array.from({ length: 25 }, (_, i) => bruta(p * 100 + i, i < 20 ? 7 : 9))).concat([[bruta(900, 7)]]);
  let pedidas = 0;
  const r = await L.lerPaginasDaUnidade(async (n) => { pedidas++; return paginas[n - 1] ?? []; }, aceita);
  assert.equal(r.conversas.length, 61); assert.equal(r.noTeto, false); assert.equal(pedidas, 4);
  // a unidade tem mais que o teto: para em 200 e avisa; as de outra caixa NÃO entram na conta
  const muitas = (n: number) => Array.from({ length: 25 }, (_, i) => bruta(n * 100 + i, i < 24 ? 7 : 9));
  const t = await L.lerPaginasDaUnidade(async (n) => muitas(n), aceita);
  assert.equal(t.conversas.length, L.TETO_DE_CONVERSAS); assert.equal(t.noTeto, true);
  assert.ok(t.conversas.every((c) => c.id % 100 !== 24), 'nenhuma de outra caixa');
  // conta cheia de OUTRAS caixas: o laço pára no limite de páginas
  let n3 = 0; const so = await L.lerPaginasDaUnidade(async () => { n3++; return Array.from({ length: 25 }, (_, i) => bruta(i, 9)); }, aceita);
  assert.equal(so.conversas.length, 0); assert.equal(n3, L.PAGINAS_NO_MAXIMO);
  // antes (teto de 8 páginas = 200 conversas BRUTAS) a unidade acima ficaria com ~190; agora são 200 da unidade
});

test('SEM DESTINO: ligada, sem o canal dos avisos (Evolution) ou sem grupo, registra UMA vez no dia e pára: os ciclos seguintes não leem o CRM; no dia seguinte tenta de novo; em seco não importa', async () => {
  for (const [opcao, esperado] of [[{ canal: false }, 'sem-canal'], [{ grupo: null }, 'sem-grupo']] as const) {
    const c = portas(opcao); const avisos: string[] = [];
    assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', SEGUNDA_9H, c.p, (m) => avisos.push(m)), esperado);
    for (const min of [10, 20, 30, 40]) assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, min }, c.p, (m) => avisos.push(m)), 'ja-feita', 'os ciclos seguintes do dia caem na marca');
    assert.equal(c.registro.filter((x) => x === 'ler').length, 0, 'o CRM não é lido nenhuma vez');
    assert.equal(avisos.length, 1, 'avisa no log UMA vez no dia'); assert.equal(c.enviados.length, 0);
    assert.equal(await L.cicloDaLista('clinica-exemplo', 'ligado', { ...SEGUNDA_9H, dia: 15 }, c.p), esperado, 'no dia seguinte tenta de novo');
  }
  const s = portas({ canal: false });
  assert.equal(await L.cicloDaLista('clinica-exemplo', 'seco', SEGUNDA_9H, s.p), 'seco', 'em seco o canal não é conferido (nada é enviado de qualquer jeito)');
});

test('SEM ETAPA QUE EXIJA: conta sem nenhuma etapa exigente não monta filtro vazio (o CRM o recusaria): não há o que consultar', async () => {
  const { etapasParaPedir } = L;
  const semExigencia = { comercial: [{ papel: 'Novo lead', nome: 'Entrada' }, { papel: 'Sofia qualifica', nome: 'Qualificando' }], tratamento: [] } as unknown as import('./chatwoot-etapas.js').MapaDeEtapas;
  assert.deepEqual(etapasParaPedir(semExigencia), []);
  assert.equal(L.consultaDasEtapas(etapasParaPedir(semExigencia)), null, 'nenhum pedido ao CRM');
  assert.equal(L.consultaDasEtapas([]), null);
  assert.ok(L.consultaDasEtapas(['Agendado']), 'com etapa, o pedido sai');
});
