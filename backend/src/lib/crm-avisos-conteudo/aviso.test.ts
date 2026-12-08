/**
 * Os quatro avisos pelo conteúdo, com banco, Chatwoot, franquia, visão e WhatsApp DE MENTIRA (em memória). O que se prova:
 *  - cada aviso dispara com o texto aprovado, e NÃO dispara quando não é o caso (fala comum, sem consulta, etapa errada, grupo, interno, histórico);
 *  - SECO nunca escreve (nem nota, nem WhatsApp): só anota «mandaria…» com ~seco; DESLIGADO nem lê a conversa;
 *  - uma vez só por episódio (a mesma consulta / o mesmo dia), inclusive com o webhook repetido e o WhatsApp recusado (1 nova tentativa);
 *  - horário (8h–20h da unidade): fora dele só a nota; sem grupo configurado o WhatsApp não sai.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../prisma.js';

Object.defineProperty(prisma, 'systemLog', { value: { create: async () => ({}) }, configurable: true });

const A = await import('./aviso.js');
const T = await import('../crm-tarefas/regras.js');
type Estado = import('../automacoes-estado.js').Estado;
type Aviso = import('./regras.js').Aviso;
type PortasDoAviso = import('./aviso.js').PortasDoAviso;

const FUSO = 'America/Sao_Paulo';
const CAIXAS = { 7: 'doutor-hernia-parauapebas' } as const;
const SLUG = 'doutor-hernia-parauapebas';
const GRUPO = '120363000000000000@g.us';
const LINK = 'https://crm.test/app/accounts/1/conversations/42';
/** quarta 18/11/2026, 15:00 em São Paulo */
const BASE = T.localParaUtc('2026-11-18T15:00', FUSO)!;

let agora = BASE;
let estados: Partial<Record<Aviso, Estado>> = {};
let lida: any;
let consulta: { dia: string; hora: string } | null;
let leitura: { tipo: 'exame' | 'comprovante' | 'outro'; valor: number | null } | null;
let grupo: string | null;
let zapResultados: Array<'ok' | 'recusado' | 'incerto'>;
let linhas: Array<{ caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string; criadoEm?: Date }>;
let notas: Array<{ conversa: number; texto: string }>;
let zaps: Array<{ grupo: string; texto: string }>;
let leituras = 0;
let conversasLidas = 0;
let consultasLidas = 0;
let mem: ReturnType<typeof A.novaMemoriaDoAviso>;
let idMsg = 100;

const igual = (a: any, b: any) => a.caixa === b.caixa && a.conversationId === b.conversationId && a.regra === b.regra && a.chave === b.chave;

function portas(): PortasDoAviso {
  return {
    estado: (_s, a) => estados[a] ?? 'desligado',
    unidade: async () => ({ slug: SLUG, nome: 'Doutor Hérnia Parauapebas', fuso: FUSO, unit: {} as never }),
    conversa: async () => {
      conversasLidas++;
      return lida;
    },
    consultaFutura: async () => {
      consultasLidas++;
      return consulta;
    },
    ler: async () => {
      leituras++;
      return leitura;
    },
    registrar: async (l) => {
      if (linhas.some((x) => igual(x, l))) return false;
      linhas.push({ ...l, criadoEm: agora });
      return true;
    },
    desfazer: async (l) => void (linhas = linhas.filter((x) => !igual(x, l))),
    existe: async (l) => linhas.some((x) => igual(x, l)),
    enviadoRecente: async (l, desde) => linhas.some((x) => x.caixa === l.caixa && x.conversationId === l.conversationId && x.regra === l.regra && x.modo === 'ligado' && (x.criadoEm?.getTime() ?? 0) >= desde.getTime()),
    nota: async (conversa, texto) => void notas.push({ conversa, texto }),
    zap: async (g, texto) => {
      zaps.push({ grupo: g, texto });
      return zapResultados.shift() ?? 'ok';
    },
    grupo: () => grupo,
    link: () => LINK,
    agora: () => agora,
  };
}

function msg(texto: string, o: { anexos?: any[]; id?: number; idade?: number; privada?: boolean; tipo?: string } = {}) {
  return {
    event: 'message_created',
    id: o.id ?? ++idMsg,
    message_type: o.tipo ?? 'incoming',
    private: o.privada ?? false,
    content: texto,
    created_at: new Date(agora.getTime() - (o.idade ?? 0)).toISOString(),
    attachments: o.anexos ?? [],
    sender: { id: 5, name: 'Ana Maria Souza', phone_number: '+5594999991234' },
    conversation: { id: 42, inbox_id: 7 },
  };
}
const foto = (nome = 'img.jpg') => ({ file_type: 'image', data_url: `https://crm.test/rails/active_storage/blobs/x/${nome}` });
const pdf = (nome = 'doc.pdf') => ({ file_type: 'file', extension: 'pdf', data_url: `https://crm.test/rails/active_storage/blobs/x/${nome}` });
const rodar = (corpo: any) => A.avisarPeloConteudo(corpo, portas(), mem, CAIXAS);
const tipos = (r: Awaited<ReturnType<typeof rodar>>) => r.map((d) => `${d.aviso}:${d.tipo}`);

beforeEach(() => {
  agora = BASE;
  estados = {};
  lida = { id: 42, nome: 'Ana Maria Souza', telefone: '+5594999991234', attrs: { etapa: 'Agendado' }, etiquetas: [], grupo: false, interno: false };
  consulta = { dia: '2026-11-19', hora: '14:30' };
  leitura = null;
  grupo = GRUPO;
  zapResultados = [];
  linhas = [];
  notas = [];
  zaps = [];
  leituras = 0;
  conversasLidas = 0;
  consultasLidas = 0;
  mem = A.novaMemoriaDoAviso();
});

// ── A · desmarcar ────────────────────────────────────────────────────────────────────────────────

test('A desmarcar (ligado): o texto aprovado vai ao grupo e a nota fica na conversa; a mesma consulta não avisa de novo', async () => {
  estados.desmarcar = 'ligado';
  assert.deepEqual(tipos(await rodar(msg('não vou conseguir ir amanhã'))), ['desmarcar:enviado']);
  assert.deepEqual(zaps, [{ grupo: GRUPO, texto: `Doutor Digital · Doutor Hérnia Parauapebas\n📅❌ Ana quer DESMARCAR — consulta amanhã 14h30\nLigue e ofereça outro horário\n${LINK}` }]);
  assert.equal(notas.length, 1);
  assert.equal(notas[0]!.texto, '🔔 📅❌ Ana quer DESMARCAR — consulta amanhã 14h30\n"não vou conseguir ir amanhã"\nLigue e ofereça outro horário');
  assert.ok(!zaps[0]!.texto.includes('Souza') && !zaps[0]!.texto.includes('99999'), 'no grupo: só o primeiro nome, nunca telefone nem sobrenome');
  assert.ok(!zaps[0]!.texto.includes('conseguir'), 'LGPD: a fala do paciente NÃO vai ao grupo (só à nota privada)');
  // outra fala, mesma consulta
  assert.deepEqual(tipos(await rodar(msg('desmarca por favor'))), ['desmarcar:ja-tinha']);
  assert.equal(zaps.length, 1);
  assert.equal(notas.length, 1);
  // consulta NOVA (outra data) = episódio novo
  consulta = { dia: '2026-11-26', hora: '10:00' };
  assert.deepEqual(tipos(await rodar(msg('quero cancelar'))), ['desmarcar:enviado']);
  assert.equal(zaps.length, 2);
  assert.match(zaps[1]!.texto, /consulta 26\/11 10h/);
});

test('A desmarcar não dispara: fala comum, «não quero desmarcar», sem consulta de pé (e sem ler a franquia quando a fala não pede)', async () => {
  estados.desmarcar = 'ligado';
  assert.deepEqual(await rodar(msg('bom dia, tudo bem?')), []);
  assert.deepEqual(await rodar(msg('não quero desmarcar')), []);
  assert.equal(consultasLidas, 0, 'a franquia só é consultada quando a fala pede para desmarcar');
  consulta = null;
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))), ['desmarcar:nao-se-aplica']);
  assert.deepEqual([zaps.length, notas.length, linhas.length], [0, 0, 0]);
});

test('A desmarcar: a fala na NOTA é cortada em 80 caracteres e o número comprido some; no grupo ela nem aparece (LGPD)', async () => {
  estados.desmarcar = 'ligado';
  await rodar(msg(`preciso desmarcar, meu telefone é (94) 99999-1234 ${'e vou viajar '.repeat(10)}`));
  const linha = notas[0]!.texto.split('\n')[1]!;
  assert.ok(linha.length <= 82, linha); // aspas + 80
  assert.ok(!linha.includes('99999'));
  assert.equal(zaps[0]!.texto.split('\n').length, 4, 'grupo: cabeçalho, aviso, ação e link — sem linha de fala');
  assert.ok(!zaps[0]!.texto.includes('viajar') && !zaps[0]!.texto.includes('telefone'));
});

// ── B · comprovante ──────────────────────────────────────────────────────────────────────────────

test('B comprovante: imagem lida como comprovante com valor → «(R$ 50)»; sem valor seguro → sem o valor', async () => {
  estados.comprovante = 'ligado';
  leitura = { tipo: 'comprovante', valor: 50 };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['comprovante:enviado']);
  assert.equal(zaps[0]!.texto, `Doutor Digital · Doutor Hérnia Parauapebas\n💰 Ana mandou comprovante (R$ 50)\nConfira no extrato antes de confirmar\n${LINK}`);
  // outro dia, valor que a leitura não deu
  agora = new Date(BASE.getTime() + 24 * 3600_000);
  leitura = { tipo: 'comprovante', valor: null };
  await rodar(msg('', { anexos: [pdf()] }));
  assert.equal(zaps[1]!.texto.split('\n')[1], '💰 Ana mandou comprovante');
});

test('B comprovante: texto «paguei / fiz o pix» avisa sem chamar a visão; «qual é o pix?» e anexo que não é comprovante não avisam', async () => {
  estados.comprovante = 'ligado';
  assert.deepEqual(tipos(await rodar(msg('paguei agora o pix'))), ['comprovante:enviado']);
  assert.equal(leituras, 0);
  assert.deepEqual(await rodar(msg('qual é o pix da clínica?')), []);
  agora = new Date(BASE.getTime() + 24 * 3600_000);
  leitura = { tipo: 'outro', valor: null };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['comprovante:nao-se-aplica']);
  assert.equal(zaps.length, 1);
});

test('B comprovante: uma vez por dia — a segunda imagem do mesmo dia nem chama a visão', async () => {
  estados.comprovante = 'ligado';
  leitura = { tipo: 'comprovante', valor: 50 };
  await rodar(msg('', { anexos: [foto()] }));
  assert.equal(leituras, 1);
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['comprovante:ja-tinha']);
  assert.equal(leituras, 1, 'episódio já tratado: não gasta outra leitura');
  assert.equal(zaps.length, 1);
});

// ── C · exame ────────────────────────────────────────────────────────────────────────────────────

test('C exame: lido pela visão → «Confira na conversa» (nunca «já está no cadastro»); a legenda «ressonância» dispensa a visão', async () => {
  estados.exame = 'ligado';
  leitura = { tipo: 'exame', valor: null };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['exame:enviado']);
  assert.equal(zaps[0]!.texto, `Doutor Digital · Doutor Hérnia Parauapebas\n🩻 Ana mandou exame (1 foto)\nConfira na conversa\n${LINK}`);
  agora = new Date(BASE.getTime() + 24 * 3600_000);
  leituras = 0;
  assert.deepEqual(tipos(await rodar(msg('segue minha ressonância', { anexos: [foto(), foto('b.jpg')] }))), ['exame:enviado']);
  assert.equal(leituras, 0);
  assert.match(zaps[1]!.texto, /mandou exame \(2 fotos\)/);
  // nome do arquivo também vale
  agora = new Date(BASE.getTime() + 48 * 3600_000);
  await rodar(msg('', { anexos: [pdf('laudo-coluna.pdf')] }));
  assert.match(zaps[2]!.texto, /mandou exame \(1 PDF\)/);
});

test('C exame não dispara: anexo que não é exame; «tenho um exame» sem arquivo; áudio', async () => {
  estados.exame = 'ligado';
  leitura = { tipo: 'outro', valor: null };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['exame:nao-se-aplica']);
  assert.deepEqual(await rodar(msg('tenho um exame de ressonância')), []);
  assert.deepEqual(await rodar(msg('', { anexos: [{ file_type: 'audio', data_url: 'https://crm.test/a.ogg' }] })), []);
  assert.equal(zaps.length, 0);
});

test('B e C juntos: uma leitura serve os dois; exame não vira comprovante', async () => {
  estados.exame = 'ligado';
  estados.comprovante = 'ligado';
  leitura = { tipo: 'exame', valor: null };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['exame:enviado', 'comprovante:nao-se-aplica']);
  assert.equal(leituras, 1);
  assert.equal(zaps.length, 1);
});

// ── D · Perdido voltou ───────────────────────────────────────────────────────────────────────────

test('D Perdido voltou: texto aprovado com a fala; uma vez por dia; outra etapa e SAIR não avisam', async () => {
  estados['perdido-voltou'] = 'ligado';
  lida.attrs.etapa = 'Perdido';
  assert.deepEqual(tipos(await rodar(msg('ainda tem horário essa semana?'))), ['perdido-voltou:enviado']);
  assert.equal(zaps[0]!.texto, `Doutor Digital · Doutor Hérnia Parauapebas\n🔁 Ana voltou a escrever (estava em PERDIDO)\nResponda: é chance de agendar\n${LINK}`);
  assert.match(notas[0]!.texto, /"ainda tem horário essa semana\?"/, 'a fala fica na nota privada');
  assert.deepEqual(tipos(await rodar(msg('e aí?'))), ['perdido-voltou:ja-tinha']);
  assert.equal(zaps.length, 1);
  agora = new Date(BASE.getTime() + 24 * 3600_000);
  assert.deepEqual(tipos(await rodar(msg('SAIR'))), ['perdido-voltou:nao-se-aplica']);
  lida.attrs.etapa = 'Sofia qualifica';
  assert.deepEqual(tipos(await rodar(msg('oi'))), ['perdido-voltou:nao-se-aplica']);
  assert.equal(zaps.length, 1);
});

// ── seco, desligado, horário, grupo ──────────────────────────────────────────────────────────────

test('SECO: decide e anota «mandaria…» com ~seco, sem nota na conversa e sem WhatsApp; ligar depois nasce limpo', async () => {
  estados.desmarcar = 'seco';
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))), ['desmarcar:seco']);
  assert.deepEqual([zaps.length, notas.length], [0, 0]);
  assert.deepEqual(linhas.map((l) => l.regra).sort(), ['aviso-desmarcar-nota~seco', 'aviso-desmarcar~seco']);
  assert.ok(linhas.every((l) => l.modo === 'seco' && l.texto.startsWith('mandaria')));
  assert.deepEqual(tipos(await rodar(msg('desmarca'))), ['desmarcar:ja-tinha']);
  estados.desmarcar = 'ligado';
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar de novo'))), ['desmarcar:enviado']);
  assert.equal(zaps.length, 1);
});

test('SECO com anexo: a visão (leitura) roda, mas nada é escrito', async () => {
  estados.exame = 'seco';
  leitura = { tipo: 'exame', valor: null };
  assert.deepEqual(tipos(await rodar(msg('', { anexos: [foto()] }))), ['exame:seco']);
  assert.equal(leituras, 1);
  assert.deepEqual([zaps.length, notas.length], [0, 0]);
});

test('DESLIGADO (tudo): não lê conversa, franquia nem imagem e não grava nada', async () => {
  assert.deepEqual(await rodar(msg('quero desmarcar', { anexos: [foto()] })), []);
  assert.deepEqual([conversasLidas, consultasLidas, leituras, linhas.length, zaps.length, notas.length], [0, 0, 0, 0, 0, 0]);
});

test('horário: às 21h só a nota (sem WhatsApp); a mesma conversa escrevendo às 9h manda o WhatsApp sem repetir a nota', async () => {
  estados.desmarcar = 'ligado';
  agora = T.localParaUtc('2026-11-18T21:00', FUSO)!;
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))).map((t) => t.split(':')[1]), ['so-nota']);
  assert.deepEqual([zaps.length, notas.length], [0, 1]);
  agora = T.localParaUtc('2026-11-19T09:00', FUSO)!;
  consulta = { dia: '2026-11-19', hora: '14:30' }; // mesma consulta
  assert.deepEqual(tipos(await rodar(msg('desmarca, por favor'))), ['desmarcar:enviado']);
  assert.deepEqual([zaps.length, notas.length], [1, 1]);
  assert.match(zaps[0]!.texto, /consulta hoje 14h30/);
});

test('sem grupo configurado: o WhatsApp não sai (nunca vai a número individual); fica a nota', async () => {
  estados.desmarcar = 'ligado';
  grupo = null;
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))).map((t) => t.split(':')[1]), ['so-nota']);
  assert.deepEqual([zaps.length, notas.length], [0, 1]);
});

test('não avisa: grupo de WhatsApp, contato interno, etiqueta historico, caixa fora do mapa, nota privada, mensagem da equipe, mensagem velha', async () => {
  estados.desmarcar = 'ligado';
  estados['perdido-voltou'] = 'ligado';
  const g = msg('quero desmarcar');
  (g.sender as any).identifier = '120363000@g.us';
  assert.deepEqual(await rodar(g), []);
  lida.interno = true;
  assert.deepEqual(await rodar(msg('quero desmarcar')), []);
  lida.interno = false;
  lida.etiquetas = ['historico'];
  assert.deepEqual(await rodar(msg('quero desmarcar')), []);
  lida.etiquetas = [];
  const outraCaixa = msg('quero desmarcar');
  outraCaixa.conversation.inbox_id = 99;
  assert.deepEqual(await rodar(outraCaixa), []);
  assert.deepEqual(await rodar(msg('quero desmarcar', { privada: true })), []);
  assert.deepEqual(await rodar(msg('quero desmarcar', { tipo: 'outgoing' })), []);
  assert.deepEqual(await rodar(msg('quero desmarcar', { idade: 16 * 60_000 })), []);
  assert.deepEqual([zaps.length, notas.length, linhas.length], [0, 0, 0]);
});

test('o mesmo webhook entregue duas vezes (mesmo id de mensagem) conta uma vez', async () => {
  estados.desmarcar = 'ligado';
  const m = msg('quero desmarcar', { id: 777 });
  assert.equal((await rodar(m)).length, 1);
  assert.deepEqual(await rodar(m), []);
  assert.equal(zaps.length, 1);
});

// ── WhatsApp que falha ───────────────────────────────────────────────────────────────────────────

test('WhatsApp recusado: UMA nova tentativa na próxima fala (sem repetir a nota); na 2ª recusa desiste', async () => {
  estados.desmarcar = 'ligado';
  zapResultados = ['recusado', 'recusado', 'ok'];
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))), ['desmarcar:falhou']);
  assert.equal(notas.length, 1);
  assert.deepEqual(tipos(await rodar(msg('desmarca por favor'))), ['desmarcar:falhou']); // retenta, recusa de novo
  assert.deepEqual(tipos(await rodar(msg('desmarca!!'))), ['desmarcar:ja-tinha']); // desistiu
  assert.equal(zaps.length, 2);
  assert.equal(notas.length, 1);
});

test('WhatsApp sem resposta (pode ter saído): nunca repete', async () => {
  estados.desmarcar = 'ligado';
  zapResultados = ['incerto'];
  assert.deepEqual(tipos(await rodar(msg('quero desmarcar'))), ['desmarcar:falhou']);
  assert.deepEqual(tipos(await rodar(msg('desmarca'))), ['desmarcar:ja-tinha']);
  assert.equal(zaps.length, 1);
});

test('teto de WhatsApp por unidade por hora', async () => {
  estados['perdido-voltou'] = 'ligado';
  lida.attrs.etapa = 'Perdido';
  const ev = (n: number) => {
    const m = msg('oi');
    m.conversation.id = 1000 + n;
    return m;
  };
  for (let i = 0; i < A.TETO_DE_WHATSAPP_POR_HORA + 3; i++) await rodar(ev(i));
  assert.equal(zaps.length, A.TETO_DE_WHATSAPP_POR_HORA);
  assert.equal(notas.length, A.TETO_DE_WHATSAPP_POR_HORA + 3, 'acima do teto fica só a nota');
});

test('falha ao gravar a linha no banco: não avisa (melhor perder um aviso que repetir)', async () => {
  estados.desmarcar = 'ligado';
  const p = portas();
  p.registrar = async () => {
    throw new Error('banco fora');
  };
  const r = await A.avisarPeloConteudo(msg('quero desmarcar'), p, mem, CAIXAS);
  assert.deepEqual(tipos(r), ['desmarcar:falhou']);
  assert.deepEqual([zaps.length, notas.length], [0, 0]);
});

// ── os achados da revisão ────────────────────────────────────────────────────────────────────────

test('«comprovante do exame» (as duas palavras): sem leitura da visão vale o comprovante; a visão, quando lê, decide', async () => {
  estados.comprovante = 'ligado';
  estados.exame = 'ligado';
  leitura = null;
  assert.deepEqual(tipos(await rodar(msg('segue o comprovante do exame', { anexos: [foto()] }))), ['exame:nao-se-aplica', 'comprovante:enviado']);
  agora = new Date(BASE.getTime() + 24 * 3600_000);
  leitura = { tipo: 'exame', valor: null };
  assert.deepEqual(tipos(await rodar(msg('segue o comprovante do exame', { anexos: [foto()] }))), ['exame:enviado', 'comprovante:nao-se-aplica']);
});

test('só a chave de comprovante ligada: a legenda «pix do exame» não tira o comprovante', async () => {
  estados.comprovante = 'ligado';
  leitura = null;
  assert.deepEqual(tipos(await rodar(msg('pix do exame', { anexos: [foto()] }))), ['comprovante:enviado']);
});

test('teto de WhatsApp: acima dele NÃO grava a linha do WhatsApp (o banco não diz que saiu) — só a da nota', async () => {
  estados['perdido-voltou'] = 'ligado';
  lida.attrs.etapa = 'Perdido';
  for (let i = 0; i < A.TETO_DE_WHATSAPP_POR_HORA + 1; i++) {
    const m = msg('oi');
    m.conversation.id = 2000 + i;
    await rodar(m);
  }
  const ultima = 2000 + A.TETO_DE_WHATSAPP_POR_HORA;
  assert.deepEqual(linhas.filter((l) => l.conversationId === ultima).map((l) => l.regra), ['aviso-perdido-voltou-nota']);
});

test('teto de leituras de imagem por conversa por dia; e o valor do recibo só é pedido quando a chave de comprovante está ativa', async () => {
  estados.exame = 'ligado';
  leitura = { tipo: 'outro', valor: null };
  const pedidos: boolean[] = [];
  const p = portas();
  p.ler = async (_u, _a, o) => {
    pedidos.push(o.comValor);
    return leitura;
  };
  for (let i = 0; i < 5; i++) await A.avisarPeloConteudo(msg('', { anexos: [foto(), foto('b.jpg')] }), p, mem, CAIXAS);
  assert.equal(pedidos.length, A.MAX_LEITURAS_POR_CONVERSA_POR_DIA);
  assert.ok(pedidos.every((v) => v === false), 'só exame ligado: não pede a 2ª leitura do recibo');
});

test('fora do horário (ligado): o WhatsApp fica GUARDADO na fila (linha aviso-x-fila, pendente, com o texto do grupo); no seco não enfileira; sem grupo não enfileira', async () => {
  estados.desmarcar = 'ligado';
  agora = T.localParaUtc('2026-11-18T21:00', FUSO)!;
  const r = await rodar(msg('quero desmarcar'));
  assert.deepEqual(r.map((d) => (d.tipo === 'so-nota' ? d.motivo : d.tipo)), ['fora do horário: guardado para as 8h']);
  const fila = linhas.filter((l) => l.regra === 'aviso-desmarcar-fila');
  assert.equal(fila.length, 1);
  assert.equal(fila[0]!.modo, 'pendente');
  // a linha guarda os DADOS (a consulta crua, sem a fala e sem «amanhã» pronto): o texto é remontado na hora do envio
  const guardado = JSON.parse(fila[0]!.texto);
  assert.deepEqual(guardado, { unidade: 'Doutor Hérnia Parauapebas', link: LINK, d: { aviso: 'desmarcar', nome: 'Ana', trecho: '', consulta: { dia: '2026-11-19', hora: '14:30' } } });
  // outra fala da mesma consulta na mesma noite: não enfileira de novo
  await rodar(msg('desmarca!'));
  assert.equal(linhas.filter((l) => l.regra === 'aviso-desmarcar-fila').length, 1);
  assert.equal(zaps.length, 0);
  // seco e sem grupo
  linhas = [];
  estados.desmarcar = 'seco';
  await rodar(msg('quero desmarcar'));
  assert.equal(linhas.some((l) => l.regra.endsWith('-fila')), false);
  estados.desmarcar = 'ligado';
  grupo = null;
  consulta = { dia: '2026-11-20', hora: '10:00' };
  await rodar(msg('quero desmarcar'));
  assert.equal(linhas.some((l) => l.regra.endsWith('-fila')), false);
});

// ── os bloqueios do sênior (#633) ────────────────────────────────────────────────────────────────

test('bloqueio 2: um aviso de «dia» já enviado há menos de 18 h bloqueia o da virada da meia-noite e o das 8h30 (sem aviso em dobro)', async () => {
  estados['perdido-voltou'] = 'ligado';
  lida.attrs.etapa = 'Perdido';
  agora = T.localParaUtc('2026-11-18T19:55', FUSO)!;
  assert.deepEqual(tipos(await rodar(msg('oi'))), ['perdido-voltou:enviado']);
  agora = T.localParaUtc('2026-11-19T00:30', FUSO)!; // outro dia civil, chave nova, fora do horário
  assert.deepEqual(tipos(await rodar(msg('e aí?'))), ['perdido-voltou:ja-tinha']);
  assert.equal(linhas.some((l) => l.regra.endsWith('-fila')), false, 'nem enfileira');
  assert.equal(zaps.length, 1);
  // a fila das 8h já mandou (linha ligada às 8h05): a fala das 8h30 não manda de novo
  linhas = [{ caixa: 7, conversationId: 42, regra: 'aviso-perdido-voltou', chave: 'dia-2026-11-18', modo: 'ligado', texto: 'x', criadoEm: T.localParaUtc('2026-11-19T08:05', FUSO)! }];
  agora = T.localParaUtc('2026-11-19T08:30', FUSO)!;
  assert.deepEqual(tipos(await rodar(msg('alô?'))), ['perdido-voltou:ja-tinha']);
  assert.equal(zaps.length, 1);
  // mais de 18 h depois, é um episódio novo
  agora = T.localParaUtc('2026-11-20T09:00', FUSO)!;
  assert.deepEqual(tipos(await rodar(msg('voltei'))), ['perdido-voltou:enviado']);
});

test('bloqueio 2: desmarcar não entra nessa janela (a chave é a consulta; consulta nova avisa)', async () => {
  estados.desmarcar = 'ligado';
  await rodar(msg('quero desmarcar'));
  consulta = { dia: '2026-11-26', hora: '10:00' };
  assert.deepEqual(tipos(await rodar(msg('e a outra, quero desmarcar também'))), ['desmarcar:enviado']);
});

test('bloqueio 5: a visão diz «outro» → a palavra solta da legenda («pix», «comprovante») não vira comprovante; se diz comprovante, vale', async () => {
  estados.comprovante = 'ligado';
  leitura = { tipo: 'outro', valor: null };
  assert.deepEqual(tipos(await rodar(msg('pix', { anexos: [foto()] }))), ['comprovante:nao-se-aplica']);
  assert.deepEqual(tipos(await rodar(msg('segue o comprovante', { anexos: [foto()] }))), ['comprovante:nao-se-aplica']);
  assert.equal(zaps.length, 0);
  leitura = { tipo: 'comprovante', valor: 50 };
  assert.deepEqual(tipos(await rodar(msg('pix', { anexos: [foto()] }))), ['comprovante:enviado']);
});

test('bloqueio 5: «ainda não paguei», «comprovante de comparecimento», «quando eu pagar mando» não avisam (nem com anexo)', async () => {
  estados.comprovante = 'ligado';
  for (const t of ['ainda não paguei', 'preciso de um comprovante de comparecimento', 'quando eu pagar eu mando o comprovante']) {
    assert.deepEqual(await rodar(msg(t)), [], t);
  }
  assert.deepEqual([zaps.length, notas.length], [0, 0]);
});

test('bloqueio 6: «remarcado», «reagendado», «cancelado» (particípio) não pedem para desmarcar; o pedido com intenção pede', async () => {
  estados.desmarcar = 'ligado';
  for (const t of ['a consulta foi remarcada, obrigada', 'já reagendei com a recepção', 'vi que foi cancelado, tudo bem']) assert.deepEqual(await rodar(msg(t)), [], t);
  assert.equal(consultasLidas, 0);
  assert.deepEqual(tipos(await rodar(msg('preciso remarcar'))), ['desmarcar:enviado']);
});

test('nit: a mensagem só conta como tratada depois de ler a conversa (leitura que falhou não queima o reenvio do webhook)', async () => {
  estados.desmarcar = 'ligado';
  const m = msg('quero desmarcar', { id: 888 });
  const ruim = portas();
  ruim.conversa = async () => null;
  assert.deepEqual(await A.avisarPeloConteudo(m, ruim, mem, CAIXAS), []);
  assert.deepEqual(tipos(await rodar(m)), ['desmarcar:enviado'], 'o reenvio ainda avisa');
});

// ── os bloqueios do sênior (#639) ────────────────────────────────────────────────────────────────

test('nit: SECO grava o texto do grupo SEM a fala do paciente (a linha do seco não vira cópia da conversa)', async () => {
  estados.desmarcar = 'seco';
  await rodar(msg('infelizmente terei que cancelar minha consulta de amanhã'));
  const zapSeco = linhas.find((l) => l.regra === 'aviso-desmarcar~seco')!;
  assert.ok(zapSeco.texto.startsWith('mandaria ao grupo: Doutor Digital ·'));
  assert.ok(!zapSeco.texto.includes('terei que'), 'sem a fala');
});

test('nit: se a trava de 18 h não pôde ser conferida (banco), o WhatsApp NÃO sai — falhou; a nota já ficou', async () => {
  estados['perdido-voltou'] = 'ligado';
  lida.attrs.etapa = 'Perdido';
  const p = portas();
  p.enviadoRecente = async () => {
    throw new Error('banco fora');
  };
  const r = await A.avisarPeloConteudo(msg('oi'), p, mem, CAIXAS);
  assert.deepEqual(tipos(r), ['perdido-voltou:falhou']);
  assert.deepEqual([zaps.length, notas.length], [0, 1]);
});

test('nit: dois webhooks IGUAIS ao mesmo tempo (antes de a leitura da conversa voltar) tratam a mensagem uma vez só', async () => {
  estados.desmarcar = 'ligado';
  const m = msg('quero desmarcar', { id: 999 });
  const [a, b] = await Promise.all([rodar(m), rodar(m)]);
  assert.equal(a.length + b.length, 1);
  assert.equal(zaps.length, 1);
});
