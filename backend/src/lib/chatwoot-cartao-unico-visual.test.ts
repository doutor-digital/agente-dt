/**
 * Cartão único, a TELA (visual aprovado em 15/12): o script parseia, só entra com as duas chaves, só age na aparência «WhatsApp Web», só escreve a leitura da OUTRA conversa (nunca mensagem),
 * escreve texto por `textContent`; a lógica pura (rótulos pelo tipo do canal, quem fica na lista, não lidas somadas, número padrão, ordem da mistura, janela da outra conversa, dias).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { cartaoUnicoVisualJs, contasDoCartaoUnicoVisual, paresDoCartaoUnicoVisual, LOGICA_CARTAO_UNICO_VISUAL_JS, _cartaoUnicoVisualJsSemChave } from './chatwoot-cartao-unico-visual.js';
import { paresDoCartaoUnicoNaLista } from './chatwoot-cartao-unico-caixas.js';
import { CSS_FILTROS } from './chatwoot-aparencia-filtros.js';

interface Rotulo { tipo: string; nome: string; quatro: string; texto: string; ponto: string }
interface Msg { id: number; entrada: boolean; nota: boolean; texto: string; anexos: Array<{ tipo: string; url: string; thumb: string; nome: string }>; quando: number; nome: string }
interface Logica {
  rotuloDaCaixa(i: unknown): Rotulo;
  parDaCaixa(p: number[][], c: number): number[] | null;
  grupoDaPessoa(c: any[], par: number[] | null): any[];
  grupoDaPessoaNaLista(c: any[], par: number[] | null): any[];
  gruposDaListaVista(c: any[], pares: number[][]): any[][];
  gruposDaBusca(i: Array<{ id: number; contato: number | null; caixa: number; quando: number; status?: string }>, pares: number[][]): Array<{ fica: number; esconde: number[]; caixas: number[] }>;
  rotuloDasCaixas(ids: number[], cx: Record<number, Rotulo>): string;
  gruposDaLista(c: any[], pares: number[][]): any[][];
  decidirLista(g: any[], presentes?: Record<number, boolean>): { mostrar: number; esconder: number[]; naoLidas: number } | null;
  classeDoBadge(): string;
  planoDaBolinha(soma: number, temNativa: boolean): string;
  passoDaSelecao(est: { sel: number | null; pessoa: number | null; trocaPara: number | null }, rota: number | null, sel: { id: number; pessoa: number } | null): { acao: string; entrouNovo?: boolean };
  tirarAtiva(idDaLinha: number, selId: number | null): boolean;
  rotaDaConversa(pathname: string, search: string, conta: string | null, id: number): string;
  acharAlvo(grupo: any[], convs: any[], pessoa: number | null, caixa: number, selId: number): any | null;
  intervaloDeLeitura(temGrupo: boolean, agora: number, mudouEm: number): number;
  rotuloDaLinha(g: any[], cx: Record<number, Rotulo>): string;
  numeroPadrao(i: Array<{ id: number; entrada: number; atividade: number }>): number | null;
  mensagensDaOutra(p: any[]): Msg[];
  visiveisDaOutra(l: Msg[], maisAntiga: number, toda: boolean): Msg[];
  precisaMais(o: any, maisAntiga: number, toda: boolean): boolean;
  ancoras(nativos: number[], outras: Array<{ quando: number }>): number[];
  planoDosDias(i: Array<{ ts: number; visivel: boolean }>): boolean[];
  rotuloDoDia(ts: number, agoraMs: number, idioma: string): string;
  iniciais(n: string): string;
  urlSegura(u: string): boolean;
  casarLinha(l: { nome: string; texto: string }, c: any[], cx: Record<number, any>, todas?: any[]): any | null;
  resolvidasAEsconder(l: Array<{ chave: number | string; nome: string; texto: string }>, c: any[], cx: Record<number, any>, todas?: any[]): Array<number | string>;
}
const L = new Function(LOGICA_CARTAO_UNICO_VISUAL_JS)() as Logica;

const NAO_OFICIAL = { id: 2, name: 'WhatsApp da unidade · 94 8432-5883', channel_type: 'Channel::Api' };
const OFICIAL = { id: 10, name: 'WhatsApp anúncios · 94 8442-0153', channel_type: 'Channel::Whatsapp', phone_number: '+559484420153' };
const CAIXAS = { 2: L.rotuloDaCaixa(NAO_OFICIAL), 10: L.rotuloDaCaixa(OFICIAL) };
const PARES = [[2, 10]];
const conv = (id: number, caixa: number, atividade: number, o: { status?: string; pessoa?: number; nome?: string; previa?: string; naoLidas?: number } = {}) => ({
  id, inbox_id: caixa, status: o.status ?? 'open', last_activity_at: atividade, unread_count: o.naoLidas ?? 0,
  meta: { sender: { id: o.pessoa ?? 500, name: o.nome ?? 'Maria Teste' } },
  ...(o.previa ? { last_non_activity_message: { content: o.previa } } : {}),
});

test('sem as duas chaves o bloco NÃO existe (o menu.js não muda um byte); com conta E par, existe; lixo é ignorado', () => {
  const e = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
  assert.equal(cartaoUnicoVisualJs(e({})), '');
  assert.equal(cartaoUnicoVisualJs(e({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1' })), '', 'conta sem par de caixas: nada');
  assert.equal(cartaoUnicoVisualJs(e({ CHATWOOT_CARTAO_UNICO_CAIXAS: 'doutor-hernia-parauapebas:2+10' })), '', 'par sem conta: nada');
  assert.equal(cartaoUnicoVisualJs(e({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: 'abc, 0, -2', CHATWOOT_CARTAO_UNICO_CAIXAS: 'x:2+10' })), '');
  assert.equal(cartaoUnicoVisualJs(e({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1', CHATWOOT_CARTAO_UNICO_CAIXAS: 'x:2' })), '', 'menos de 2 caixas válidas não unem nada');
  const js = cartaoUnicoVisualJs(e({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1, 7', CHATWOOT_CARTAO_UNICO_CAIXAS: 'doutor-hernia-parauapebas:2+10' }));
  assert.ok(js.length > 1000);
  assert.match(js, /CONTAS = \[1,7\], PARES = \[\[2,10\]\]/);
  assert.deepEqual(contasDoCartaoUnicoVisual(e({ CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS: '1, 7,x,7' })), [1, 7]);
  assert.deepEqual(paresDoCartaoUnicoVisual(e({ CHATWOOT_CARTAO_UNICO_CAIXAS: 'a:2+10, b:5+6+7 ,c:9, :3+4, d:2+2' })), [[2, 10], [5, 6, 7]]);
  assert.deepEqual(paresDoCartaoUnicoNaLista(undefined), []);
});

test('o JavaScript PARSEIA, sem sobra de marcador, só age na aparência «WhatsApp Web», nunca usa innerHTML e a única escrita é marcar a OUTRA conversa como lida', () => {
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(!js.includes('__CONTAS__') && !js.includes('__PARES__') && !js.includes('__LOGICA__'));
  assert.ok(js.includes("hasAttribute('data-dd-wap')") && js.includes('CONTAS.indexOf(Number(c)) >= 0') && js.includes('PARES.length > 0'));
  assert.ok(!js.includes('innerHTML') && !js.includes('insertAdjacentHTML'), 'texto da outra conversa só por textContent / createTextNode');
  const posts = js.match(/method:\s*'[A-Z]+'/g) ?? [];
  assert.deepEqual(posts, ["method: 'POST'"], 'só um método de escrita');
  assert.ok(js.includes("'/update_last_seen'"), 'e é o update_last_seen');
  assert.ok(!/\/messages'\s*,\s*\{[^}]*method/.test(js) && !js.includes('send_message'), 'nunca envia mensagem');
});

test('rótulos pelo TIPO do canal: Channel::Whatsapp = API oficial, Channel::Api = API não oficial, com os 4 últimos dígitos', () => {
  assert.equal(CAIXAS[2].tipo, 'no');
  assert.equal(CAIXAS[2].texto, 'API não oficial 5883');
  assert.equal(CAIXAS[2].ponto, 'API não oficial · 5883');
  assert.equal(CAIXAS[10].tipo, 'of');
  assert.equal(CAIXAS[10].texto, 'API oficial 0153');
  assert.equal(CAIXAS[10].ponto, 'API oficial · 0153');
  // o nome da caixa não decide: um canal API com «oficial» no nome continua sendo a API não oficial
  assert.equal(L.rotuloDaCaixa({ name: 'WhatsApp oficial · 5883', channel_type: 'Channel::Api' }).tipo, 'no');
  assert.equal(L.rotuloDaCaixa({ name: 'sem número', channel_type: 'Channel::Whatsapp' }).texto, 'API oficial');
  assert.equal(L.rotuloDaCaixa({ name: 'Instagram', channel_type: 'Channel::Instagram' }).tipo, '', 'Instagram não é número de WhatsApp');
});

test('pares: só caixas do mesmo par se unem; caixa fora do par (a 3, o 5883 antigo) fica de fora', () => {
  assert.deepEqual(L.parDaCaixa(PARES, 10), [2, 10]);
  assert.equal(L.parDaCaixa(PARES, 3), null);
  const antiga = conv(7, 3, 400, { pessoa: 500 });
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 200), antiga], [2, 10]).map((c) => c.id), [2, 1], 'a conversa da caixa 3 não entra');
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), antiga], [2, 10]), [], 'sem 2 caixas do par não há o que unir');
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 200)], null), []);
});

test('grupo da pessoa: só abertas, a mais recente de cada caixa, da mais recente para a mais antiga; menos de 2 caixas = nada', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 300), conv(3, 2, 200), conv(4, 10, 50, { status: 'resolved' })], [2, 10]);
  assert.deepEqual(g.map((c) => c.id), [2, 3]);
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), conv(2, 10, 300, { status: 'resolved' })], [2, 10]), []);
  const grupo = { ...conv(8, 10, 100), additional_attributes: { type: 'group' } };
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 100), grupo], [2, 10]), [], 'grupo de WhatsApp nunca une');
  // empate de atividade: a de id maior
  assert.deepEqual(L.grupoDaPessoa([conv(5, 2, 100), conv(6, 10, 100)], [2, 10]).map((c) => c.id), [6, 5]);
});

test('lista: só pessoa com 2 caixas do par abertas vira grupo; duas pessoas não se misturam', () => {
  const convs = [conv(1, 2, 100, { pessoa: 1 }), conv(2, 10, 200, { pessoa: 1 }), conv(3, 2, 150, { pessoa: 2 }), conv(4, 10, 160, { pessoa: 3 })];
  const gs = L.gruposDaLista(convs, PARES);
  assert.equal(gs.length, 1);
  assert.deepEqual(gs[0]!.map((c) => c.id), [2, 1]);
});

test('lista: UMA linha por pessoa — fica a da conversa MAIS RECENTE e soma as não lidas das duas (quem escreveu no outro número nunca some)', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 100, { naoLidas: 3 }), conv(2, 10, 300, { naoLidas: 1 })], [2, 10]);
  assert.deepEqual(L.decidirLista(g, { 1: true, 2: true }), { mostrar: 2, esconder: [1], naoLidas: 4 });
  const so = L.grupoDaPessoa([conv(1, 2, 400, { naoLidas: 2 }), conv(2, 10, 300, { naoLidas: 0 })], [2, 10]);
  assert.deepEqual(L.decidirLista(so, { 1: true, 2: true }), { mostrar: 1, esconder: [2], naoLidas: 2 });
  assert.equal(L.decidirLista([conv(1, 2, 1)], { 1: true }), null);
  assert.equal(L.decidirLista([], {}), null);
  // não lida ausente, negativa ou lixo vale zero
  const lixo = [{ ...conv(1, 2, 100), unread_count: undefined }, { ...conv(2, 10, 300), unread_count: -4 }];
  assert.equal(L.decidirLista(lixo, { 1: true, 2: true })!.naoLidas, 0);
});

test('lista: o texto sob o nome — «API oficial 0153 · API não oficial 5883», a oficial primeiro, uma vez por caixa', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 400), conv(2, 10, 300)], [2, 10]);
  assert.equal(L.rotuloDaLinha(g, CAIXAS), 'API oficial 0153 · API não oficial 5883');
  assert.equal(L.rotuloDaLinha([conv(1, 2, 1), conv(3, 2, 2)], CAIXAS), 'API não oficial 5883');
  assert.equal(L.rotuloDaLinha(g, {}), '');
});

test('número que já vem escolhido = o ÚLTIMO que o paciente usou; ninguém escreveu = a conversa mais recente', () => {
  assert.equal(L.numeroPadrao([{ id: 1, entrada: 100, atividade: 500 }, { id: 2, entrada: 300, atividade: 301 }]), 2, 'o paciente escreveu por último na 2, mesmo a 1 tendo mais atividade da equipe');
  assert.equal(L.numeroPadrao([{ id: 1, entrada: 300, atividade: 500 }, { id: 2, entrada: 300, atividade: 301 }]), 1, 'empate: a de mais atividade');
  assert.equal(L.numeroPadrao([{ id: 1, entrada: 0, atividade: 500 }, { id: 2, entrada: 0, atividade: 800 }]), 2, 'nunca escreveu: a mais recente');
  assert.equal(L.numeroPadrao([{ id: 1, entrada: 0, atividade: 500 }, { id: 2, entrada: 40, atividade: 10 }]), 2, 'quem já escreveu ganha de quem nunca escreveu');
  assert.equal(L.numeroPadrao([]), null);
});

const msg = (id: number, tipo: number, t: number, o: Record<string, unknown> = {}) => ({ id, message_type: tipo, created_at: t, content: 'oi', private: false, ...o });

test('mensagens da outra conversa: públicas e notas de gente; atividade, nota de robô, apagada, vazia e reação solta nunca; mídia vira anexo; em ordem', () => {
  const l = L.mensagensDaOutra([
    msg(5, 1, 50, { content: 'resposta' }),
    msg(2, 0, 10, { content: 'paciente' }),
    msg(3, 2, 20), // atividade
    msg(4, 1, 30, { private: true, sender: { type: 'user', name: '🤖 Robô automático' } }),
    msg(6, 1, 60, { private: true, content: 'nota da equipe', sender: { type: 'user', name: 'Cleia' } }),
    msg(13, 1, 65, { private: true, content: 'nota de conector' }), // sem autor
    msg(14, 1, 66, { private: true, content: 'nota de bot', sender: { type: 'agent_bot', name: 'Sofia' } }),
    msg(7, 0, 70, { content: 'apagada', content_attributes: { deleted: true } }),
    msg(8, 0, 80, { content: '   ' }),
    msg(9, 0, 90, { content: '👍', content_attributes: { in_reply_to: 5 } }),
    msg(10, 0, 100, { content: '', attachments: [{ file_type: 'image', data_url: 'https://x/a.png', thumb_url: 'https://x/t.png', extension: 'png' }] }),
    msg(11, 0, 110, { content: '', attachments: [{ file_type: 'audio', data_url: 'https://x/a.ogg' }, { file_type: 'file', data_url: 'https://x/a.pdf', extension: 'pdf' }] }),
    msg(12, 0, 120, { content: '', attachments: [{ file_type: 'image', data_url: 'javascript:alert(1)' }] }),
  ]);
  assert.deepEqual(l.map((m) => m.id), [2, 5, 6, 10, 11]);
  assert.equal(l[0]!.entrada, true);
  assert.equal(l[1]!.entrada, false);
  assert.equal(l[2]!.nota, true);
  assert.equal(l[3]!.anexos[0]!.tipo, 'image');
  assert.equal(l[3]!.anexos[0]!.thumb, 'https://x/t.png');
  assert.deepEqual(l[4]!.anexos.map((a) => a.tipo), ['audio', 'file']);
  assert.equal(l[4]!.anexos[1]!.nome, 'arquivo.pdf');
  assert.equal(L.urlSegura('javascript:alert(1)'), false);
  assert.equal(L.urlSegura('data:text/html,x'), false);
  assert.equal(L.urlSegura('//cdn/x'), true);
  assert.equal(L.urlSegura('/rails/blob'), true);
});

test('mistura: da outra conversa só entra o que está dentro do trecho que a nativa já carregou; nativa toda carregada = tudo', () => {
  const lista = [{ quando: 10 }, { quando: 50 }, { quando: 90 }] as Msg[];
  assert.deepEqual(L.visiveisDaOutra(lista, 40, false).map((m) => m.quando), [50, 90]);
  assert.deepEqual(L.visiveisDaOutra(lista, 40, true).map((m) => m.quando), [10, 50, 90]);
  assert.deepEqual(L.visiveisDaOutra(lista, 0, false), [], 'sem nenhuma nativa carregada, nada');
  assert.deepEqual(L.visiveisDaOutra(lista, 0, true).length, 3);
});

test('mistura: quanto ler da outra — a 1ª página sempre; depois até cobrir o início do trecho nativo (teto 10 páginas); acabou, para', () => {
  assert.equal(L.precisaMais({ paginas: 0 }, 100, false), true);
  assert.equal(L.precisaMais({ paginas: 0 }, 0, true), true);
  assert.equal(L.precisaMais({ paginas: 1, maisAntiga: 500 }, 100, false), true, 'a outra só chegou até 500 e a nativa começa em 100');
  assert.equal(L.precisaMais({ paginas: 1, maisAntiga: 50 }, 100, false), false, 'já cobre');
  assert.equal(L.precisaMais({ paginas: 1, maisAntiga: 500 }, 100, true), false, 'nativa toda carregada: o resto vem ao rolar para cima');
  assert.equal(L.precisaMais({ paginas: 10, maisAntiga: 500 }, 100, false), false, 'teto');
  assert.equal(L.precisaMais({ paginas: 2, maisAntiga: 500, fim: true }, 100, false), false, 'a conversa acabou');
  assert.equal(L.precisaMais(null, 100, false), false);
});

test('mistura: cada mensagem da outra entra ANTES da 1ª nativa mais nova; empate vai depois; nenhuma mais nova = no fim', () => {
  assert.deepEqual(L.ancoras([10, 20, 30], [{ quando: 5 }, { quando: 15 }, { quando: 20 }, { quando: 99 }]), [0, 1, 2, 3]);
  assert.deepEqual(L.ancoras([], [{ quando: 5 }]), [0]);
  assert.deepEqual(L.ancoras([10, 10, 10], [{ quando: 10 }]), [3]);
});

test('dias: o rótulo vai para a 1ª mensagem VISÍVEL de cada dia; escondida não leva', () => {
  const d = (dia: number, h: number) => new Date(2026, 11, dia, h, 0, 0).getTime() / 1000;
  assert.deepEqual(L.planoDosDias([{ ts: d(14, 9), visivel: true }, { ts: d(14, 10), visivel: true }, { ts: d(15, 8), visivel: false }, { ts: d(15, 9), visivel: true }, { ts: 0, visivel: true }]), [true, false, false, true, false]);
  const agora = new Date(2026, 11, 15, 12, 0, 0).getTime();
  assert.equal(L.rotuloDoDia(d(15, 8), agora, 'pt-BR'), 'Hoje');
  assert.equal(L.rotuloDoDia(d(14, 8), agora, 'pt-BR'), 'Ontem');
  assert.equal(L.rotuloDoDia(d(1, 8), agora, 'pt-BR'), '01/12/2026');
});

test('iniciais do avatar da mensagem da equipe', () => {
  assert.equal(L.iniciais('Cleia Rodrigues da Costa'), 'CC');
  assert.equal(L.iniciais('Sofia'), 'S');
  assert.equal(L.iniciais(''), '');
});

// ── tela do contato (mantida do #784): só as RESOLVIDAS saem, nunca as abertas ──
const L1 = (nome: string, texto: string) => ({ nome, texto });
test('casar linha ↔ conversa na tela do contato: nome EXATO + final do número + prévia obrigatória; ambígua = null', () => {
  const a = conv(1, 2, 100, { previa: 'Boa tarde, queria marcar' });
  const b = conv(2, 10, 300, { previa: 'Quero saber o preço' });
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 Boa tarde, queria marcar'), [a, b], CAIXAS)!.id, 1);
  assert.equal(L.casarLinha(L1('Outra Pessoa', 'Outra Pessoa API oficial 0153 Quero saber o preço'), [a, b], CAIXAS), null, 'nome diferente');
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 outra coisa qualquer'), [a, b], CAIXAS), null, 'sem a prévia na linha não casa');
  assert.equal(L.casarLinha(L1('Maria Teste', 'Maria Teste Não oficial · 5883 oi'), [conv(4, 2, 100, { previa: 'oi' })], CAIXAS), null, 'prévia curta nunca casa');
});

test('tela do contato: conversa aberta só com anexo NÃO some, nunca esconde aberta; resolvida com prévia boa e SEM não lida sai', () => {
  const aberta = conv(5, 2, 90, { pessoa: 9, nome: 'Loide' });
  const velha = conv(4, 2, 10, { pessoa: 9, nome: 'Loide', status: 'resolved', previa: 'Obrigada, até a próxima', naoLidas: 0 });
  const linhas = [{ chave: 'da-aberta', nome: 'Loide', texto: 'Loide Não oficial · 5883 Imagem' }, { chave: 'da-velha', nome: 'Loide', texto: 'Loide Não oficial · 5883 Obrigada, até a próxima' }];
  assert.deepEqual(L.resolvidasAEsconder(linhas, [aberta, velha], CAIXAS, [aberta, velha]), [], 'na dúvida nada some');
  const outraCaixa = conv(8, 10, 95, { pessoa: 9, nome: 'Loide' });
  assert.deepEqual(L.resolvidasAEsconder(linhas, [outraCaixa, velha], CAIXAS, [outraCaixa, velha]), ['da-velha']);
  const naoLida = { ...velha, unread_count: 2 };
  assert.deepEqual(L.resolvidasAEsconder(linhas, [naoLida], CAIXAS, [naoLida]), [], 'resolvida com não lida nunca some');
});

// ── o script inteiro, num navegador de mentira mínimo ──
function rodarScript(env: { conta?: string; wap?: boolean } = {}) {
  const janela: any = {};
  janela.top = janela;
  const agendados: Array<() => void> = [];
  const documento: any = {
    cookie: '', visibilityState: 'visible',
    documentElement: { hasAttribute: (n: string) => n === 'data-dd-wap' && env.wap !== false, lang: 'pt-BR' },
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, appendChild() {}, style: {} }),
    head: { appendChild() {} },
  };
  const pedidos: string[] = [];
  const contexto: any = {
    window: janela, document: documento, location: { pathname: `/app/accounts/${env.conta ?? '1'}/conversations/5` },
    fetch: async (u: string) => { pedidos.push(u); return { ok: true, json: async () => ({}) }; },
    setInterval: (fn: () => void) => { agendados.push(fn); return 1; }, setTimeout: (fn: () => void) => { agendados.push(fn); return 1; },
    console, Promise, Date, JSON, Math, Number, String, Array, Object, RegExp, isFinite, isNaN, encodeURIComponent, decodeURIComponent, Error, Intl,
  };
  vm.createContext(contexto);
  vm.runInContext(_cartaoUnicoVisualJsSemChave([1], PARES), contexto);
  return { janela, pedidos, passada: () => agendados[0]?.() };
}

test('o gancho do «Enviar por»: sem conversa aberta na tela, trocar() devolve false (cai no «Nova conversa» de hoje) e nada é pedido ao Chatwoot', () => {
  const r = rodarScript();
  assert.equal(typeof r.janela.__ddCartaoUnico.trocar, 'function');
  assert.equal(r.janela.__ddCartaoUnico.trocar(10), false);
  r.passada();
  assert.equal(r.pedidos.length, 0);
});

test('conta fora da chave: o gancho devolve false e nada é pedido', () => {
  const r = rodarScript({ conta: '7' });
  assert.equal(r.janela.__ddCartaoUnico.trocar(10), false);
  r.passada();
  assert.equal(r.pedidos.length, 0);
});

test('o gancho está na PRIMEIRA linha de abrirNovaConversa (modo WhatsApp): sem o gancho a função segue exatamente como hoje', async () => {
  const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as unknown as NodeJS.ProcessEnv, 'https://agente.exemplo.test');
  const i = js.indexOf('function abrirNovaConversa(cx){');
  assert.ok(i > 0);
  const corpo = js.slice(i, i + 700);
  assert.ok(corpo.indexOf('window.__ddCartaoUnico.trocar(cx.id)') > 0 && corpo.indexOf('window.__ddCartaoUnico.trocar(cx.id)') < corpo.indexOf('if (abrindoVia) return'), 'o gancho vem antes de tudo');
  assert.ok(/try \{ if \(window\.__ddCartaoUnico && window\.__ddCartaoUnico\.trocar\(cx\.id\)\) return; \} catch \(e\) \{\}/.test(corpo), 'protegido por try/catch e só age com o bloco presente');
});

test('o bloco é independente no menu.js: sem as chaves o menu não muda, com elas entra dentro de try/catch e o menu inteiro parseia', async () => {
  const antes = { c: process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS, p: process.env.CHATWOOT_CARTAO_UNICO_CAIXAS };
  try {
    delete process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS;
    delete process.env.CHATWOOT_CARTAO_UNICO_CAIXAS;
    process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
    process.env.KOMMO_SUBDOMAIN ??= 'teste';
    process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
    process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
    process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';
    const { montarMenuJs } = await import('../controllers/funil.controller.js');
    const sem = montarMenuJs('https://agente.exemplo.test');
    assert.ok(!sem.includes('__cartaoUnicoVisualDD'));
    process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS = '1';
    assert.ok(!montarMenuJs('https://agente.exemplo.test').includes('__cartaoUnicoVisualDD'), 'só a conta, sem par: nada');
    process.env.CHATWOOT_CARTAO_UNICO_CAIXAS = 'doutor-hernia-parauapebas:2+10';
    const com = montarMenuJs('https://agente.exemplo.test');
    assert.ok(com.includes('__cartaoUnicoVisualDD'));
    assert.doesNotThrow(() => new vm.Script(com), 'o menu.js inteiro parseia com o bloco novo');
    assert.ok(com.startsWith(sem.slice(0, 200)));
  } finally {
    if (antes.c === undefined) delete process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS; else process.env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS = antes.c;
    if (antes.p === undefined) delete process.env.CHATWOOT_CARTAO_UNICO_CAIXAS; else process.env.CHATWOOT_CARTAO_UNICO_CAIXAS = antes.p;
  }
});

// ════════════════ #816, revisão do sênior ════════════════

test('BLOQUEIO 1 (puro): a outra linha só some se a mais recente TAMBÉM está na tela; sem ela, as duas ficam', () => {
  const g = L.grupoDaPessoa([conv(1, 2, 100, { naoLidas: 2 }), conv(2, 10, 300)], [2, 10]);
  assert.equal(L.decidirLista(g, { 1: true }), null, 'lista filtrada: só a antiga está desenhada, a que ficaria não está: nada some');
  assert.equal(L.decidirLista(g, {}), null);
  assert.equal(L.decidirLista(g, undefined), null);
  assert.deepEqual(L.decidirLista(g, { 2: true }), { mostrar: 2, esconder: [], naoLidas: 2 }, 'a que fica está na tela e a antiga não: nada a esconder, mas a bolinha soma as duas');
  assert.deepEqual(L.decidirLista(g, { 1: true, 2: true }), { mostrar: 2, esconder: [1], naoLidas: 2 });
});

test('BLOQUEIO 2 (os dois blocos juntos): a bolinha que criamos leva a MESMA classe que o chip «Não lidas» procura, então a pessoa com recado no outro número não some nele', () => {
  // o que o chip escreve: toda linha sem span.bg-n-teal-9 é escondida
  const regra = CSS_FILTROS.split('\n').find((l) => l.includes('[data-fe-nl-on]') && l.includes(':not(:has('))!;
  assert.ok(regra, 'a regra do chip existe');
  const exigidas = [...regra.matchAll(/:has\(span\.([\w-]+)\)/g)].map((m) => m[1]);
  assert.ok(exigidas.includes('bg-n-teal-9'));
  const nossas = L.classeDoBadge().split(/\s+/);
  for (const c of exigidas) assert.ok(nossas.includes(c), `a bolinha nossa tem a classe ${c} do chip`);
  assert.equal(L.planoDaBolinha(3, false), 'nossa', 'sem bolinha nativa na linha que fica: criamos a nossa');
  assert.equal(L.planoDaBolinha(3, true), 'nativa');
  assert.equal(L.planoDaBolinha(0, false), 'nenhuma');
});

// ── navegador de mentira que DIRIGE o script (loja, rota, roteador, linhas da lista, fetch) ──
type Linha = ReturnType<typeof linhaDeMentira>;
function linhaDeMentira(id: number, comAbsolute = false, texto = '', nome = '') {
  const attrs: Record<string, string> = {};
  const log: string[] = []; // cada escrita nos atributos, na ordem
  const cls = new Set<string>(['conversation']);
  const filhos: any[] = [];
  const ab = comAbsolute ? { filhos, querySelector: () => null, appendChild(f: any) { filhos.push(f); return f; } } : null;
  const no: any = {
    id, nodeType: 1, attrs, cls, ab, log, innerText: texto, textContent: texto,
    classList: { contains: (c: string) => cls.has(c), add: (c: string) => { cls.add(c); }, remove: (c: string) => { cls.delete(c); } },
    closest: () => ({}),
    hasAttribute: (k: string) => k in attrs, getAttribute: (k: string) => (k in attrs ? attrs[k]! : null), setAttribute: (k: string, v: string) => { log.push('+' + k); attrs[k] = String(v); }, removeAttribute: (k: string) => { if (k in attrs) log.push('-' + k); delete attrs[k]; },
    querySelectorAll: () => [],
    querySelector: (sel: string) => {
      if (sel === 'div.absolute') return ab;
      if (sel === '[data-dd-cu-badge]') return ab?.filhos.find((f: any) => f.attrs?.['data-dd-cu-badge']) ?? null;
      if (sel === '.conversation--user') return nome ? { textContent: nome } : null;
      return null;
    },
    style: { setProperty() { throw new Error('style.display é proibido: use o atributo nosso'); }, removeProperty() { throw new Error('style.display é proibido'); }, getPropertyValue: () => '' },
  };
  return no;
}
function mundoDeMentira(o: { pares?: number[][]; conta?: string } = {}) {
  const mundo: any = {
    rota: '/app/accounts/1/conversations/1', busca: null as any, sel: null as any, convs: [] as any[], contato: [] as any[], msgs: {} as Record<number, any[]>, linhas: [] as Linha[],
    atrasoRespostas: {} as Record<string, number>, posts: [] as string[], falham: new Set<number>(), replaces: [] as string[], pushes: [] as string[], agora: 1_800_000_000_000,
  };
  const intervalos: Array<() => void> = [];
  const head: any = { appendChild() {} };
  const criar = () => { const e: any = { attrs: {}, filhos: [], className: '', textContent: '', style: {}, setAttribute(k: string, v: string) { e.attrs[k] = String(v); }, appendChild(f: any) { e.filhos.push(f); return f; } }; return e; };
  const roteador = { push: async (p: string) => { mundo.pushes.push(p); }, replace: async (p: string) => { mundo.replaces.push(p); } };
  const store: any = { getters: { get getSelectedChat() { return mundo.sel; }, get getAllConversations() { return mundo.convs; }, 'inboxes/getInboxes': [NAO_OFICIAL, OFICIAL, { id: 11, name: 'Outra · 7777', channel_type: 'Channel::Whatsapp' }] } };
  const doc: any = {
    cookie: 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 't', client: 'c', uid: 'u' })), visibilityState: 'visible', head,
    documentElement: { hasAttribute: (n: string) => n === 'data-dd-wap', lang: 'pt-BR' },
    getElementById: () => ({ __vue_app__: { config: { globalProperties: { $store: store, $router: roteador } } }, _vnode: mundo.busca ? { component: { props: { conversations: mundo.busca.resultados }, subTree: null }, children: [] } : { children: mundo.linhas.map((l: any) => ({ component: { props: { chat: { id: l.id } }, subTree: null }, el: l })) } }),
    querySelector: (sel: string) => (sel.startsWith('[data-dd-cu-m="') ? {} : sel.startsWith('[data-dd-cu-oculta]') ? (mundo.linhas.some((l: any) => Object.keys(l.attrs).some((k) => k.startsWith('data-dd-cu'))) ? {} : null) : null),
    querySelectorAll: (sel: string) => {
      if (sel === '.conversations-list .conversation') return mundo.linhas;
      const b = mundo.busca; if (!b) return [];
      const m = /^main a\[href\*="\/conversations\/(\d+)"\]$/.exec(sel); if (m) return b.linhas.filter((l: any) => String(l.href).includes('/conversations/' + m[1])).map((l: any) => l.ancora);
      if (sel === '[data-dd-cu-selo]') return b.linhas.filter((l: any) => l.selo).map((l: any) => l.selo);
      if (sel === 'main [data-dd-cu-oculta]') return b.linhas.filter((l: any) => 'data-dd-cu-oculta' in l.attrs).map((l: any) => l.alvoOculto);
      return [];
    }, createElement: criar, createTextNode: (t: string) => ({ textContent: t }),
  };
  class DataFalsa extends Date { static override now() { return mundo.agora; } }
  const janela: any = {}; janela.top = janela;
  const contexto: any = {
    window: janela, document: doc,
    location: { get pathname() { return mundo.rota; }, search: '' },
    fetch: async (url: string, init?: any) => {
      mundo.aoBuscar?.(url);
      if (init?.method === 'POST') { mundo.posts.push(url); const id = Number(/conversations\/(\d+)\/update_last_seen/.exec(url)![1]); return { ok: !mundo.falham.has(id), status: mundo.falham.has(id) ? 500 : 200, json: async () => ({}) }; }
      let m = /contacts\/(\d+)\/conversations/.exec(url);
      if (m) return { ok: true, json: async () => ({ payload: mundo.contato }) };
      m = /conversations\/(\d+)\/messages/.exec(url);
      if (m) return { ok: true, json: async () => ({ payload: mundo.msgs[Number(m[1])] ?? [] }) };
      return { ok: true, json: async () => ({}) };
    },
    setInterval: (fn: () => void) => { intervalos.push(fn); return 1; }, setTimeout: () => 0, clearTimeout: () => {}, AbortController,
    console, Promise, Date: DataFalsa, JSON, Math, Number, String, Array, Object, RegExp, isFinite, isNaN, encodeURIComponent, decodeURIComponent, Error, Intl,
  };
  vm.createContext(contexto);
  vm.runInContext(_cartaoUnicoVisualJsSemChave([1], o.pares ?? PARES), contexto);
  const solta = () => new Promise((r) => setImmediate(r));
  return { mundo, janela, passada: async () => { for (let i = 0; i < 12; i++) await solta(); intervalos[0]!(); for (let i = 0; i < 12; i++) await solta(); } };
}
const chat = (id: number, caixa: number, pessoa = 500, extra: Record<string, unknown> = {}) => ({ id, inbox_id: caixa, status: 'open', meta: { sender: { id: pessoa, name: 'Maria' } }, messages: [], allMessagesLoaded: true, last_activity_at: 100, unread_count: 0, ...extra });
const entrada = (id: number, t: number) => ({ id, message_type: 0, private: false, content: 'oi', created_at: t });

test('BLOQUEIO 1 (script): lista filtrada — a linha antiga NÃO some quando a que ficaria não está na tela; aparece a recente, aí some; a recente sai, a antiga volta', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.rota = '/app/accounts/1/conversations/99'; // nenhuma conversa do par aberta
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100 }, { ...chat(2, 10, 500), last_activity_at: 300 }];
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2);
  m.linhas = [l1];
  await w.passada();
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), false, 'a que ficaria (2) não está desenhada: a linha 1 fica visível');
  m.linhas = [l1, l2];
  await w.passada();
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), true, 'as duas desenhadas: a antiga some (por atributo nosso)');
  assert.equal(l2.hasAttribute('data-dd-cu-oculta'), false);
  m.linhas = [l1]; // a lista filtrou: a recente saiu da tela
  await w.passada();
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), false, 'a linha volta sozinha');
});

test('BLOQUEIO 2 (script): a bolinha com a não lida do outro número entra na linha que fica, com a classe do chip', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.rota = '/app/accounts/1/conversations/99';
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100, unread_count: 2 }, { ...chat(2, 10, 500), last_activity_at: 300, unread_count: 0 }];
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2, true);
  m.linhas = [l1, l2];
  await w.passada();
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), true, 'a linha com o recado é a escondida…');
  const bolinha = l2.ab.filhos.find((f: any) => f.attrs['data-dd-cu-badge']);
  assert.ok(bolinha, '…e a que fica ganha a bolinha');
  assert.equal(bolinha.textContent, '2');
  assert.ok(String(bolinha.className).split(/\s+/).includes('bg-n-teal-9'), 'com a classe que o chip «Não lidas» procura');
});

test('BLOQUEIO 5 (puro): o «active» só é tirado da linha que NÃO é a seleção de verdade', () => {
  assert.equal(L.tirarAtiva(2, 1), true, 'a seleção é a outra linha: o active era nosso');
  assert.equal(L.tirarAtiva(2, 2), false, 'a linha virou a seleção: o active agora é do Vue');
  assert.equal(L.tirarAtiva(2, null), true);
});

test('BLOQUEIO 5 (script): a conversa aberta era a da linha escondida; ao abrir a da linha que fica, o «active» do Vue permanece', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100 }, { ...chat(2, 10, 500), last_activity_at: 300 }];
  m.contato = m.convs;
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2);
  m.linhas = [l1, l2];
  m.rota = '/app/accounts/1/conversations/1'; m.sel = m.convs[0];
  await w.passada();
  assert.equal(l2.cls.has('active') && l2.hasAttribute('data-dd-cu-ativa'), true, 'a linha que fica aparece como a aberta');
  m.rota = '/app/accounts/1/conversations/2'; m.sel = m.convs[1]; // agora a seleção real é a 2; o Vue pôs o active nela
  await w.passada();
  assert.equal(l2.hasAttribute('data-dd-cu-ativa'), false, 'a marca nossa saiu');
  assert.equal(l2.cls.has('active'), true, 'o active do Vue ficou');
});

test('BLOQUEIO 3 (puro): rota mudou e a loja ainda não = ESPERAR (não zera pessoa nem trocaPara); sair de toda conversa zera', () => {
  const est = { sel: 1, pessoa: 500, trocaPara: 2 };
  assert.deepEqual(L.passoDaSelecao(est, 2, { id: 1, pessoa: 500 }), { acao: 'esperar' });
  assert.deepEqual(L.passoDaSelecao(est, 2, null), { acao: 'esperar' });
  assert.deepEqual(L.passoDaSelecao(est, 2, { id: 2, pessoa: 500 }), { acao: 'entrar', entrouNovo: false }, 'quem trocou de propósito (trocaPara) ou a mesma pessoa não é «nova»');
  assert.deepEqual(L.passoDaSelecao({ sel: 1, pessoa: 500, trocaPara: null }, 3, { id: 3, pessoa: 777 }), { acao: 'entrar', entrouNovo: true });
  assert.deepEqual(L.passoDaSelecao(est, null, null), { acao: 'sair' });
  assert.deepEqual(L.passoDaSelecao({ sel: null, pessoa: null, trocaPara: null }, null, null), { acao: 'nada' });
  assert.deepEqual(L.passoDaSelecao(est, 1, { id: 1, pessoa: 500 }), { acao: 'igual' });
});

test('BLOQUEIO 3 (script): trocou de número de propósito — no ciclo em que a rota já mudou e a loja não, a tela NÃO volta ao último número do paciente', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  const A = { ...chat(2, 10, 500), last_activity_at: 300 }, B = { ...chat(1, 2, 500), last_activity_at: 250 };
  m.convs = [A, B]; m.contato = [A, B];
  m.msgs = { 1: [entrada(11, 200)], 2: [entrada(21, 100)] }; // o paciente escreveu por último no 5883 (conversa 1)
  m.rota = '/app/accounts/1/conversations/2'; m.sel = A;
  await w.passada();
  assert.deepEqual(m.replaces, ['/app/accounts/1/conversations/1'], 'entrando no cartão pelo 0153, vai para o 5883 (último número do paciente)');
  m.rota = '/app/accounts/1/conversations/1'; m.sel = B; // chegou lá
  await w.passada();
  // a atendente escolhe o 0153 no «Enviar por»
  assert.equal(w.janela.__ddCartaoUnico.trocar(10), true);
  assert.deepEqual(m.pushes, ['/app/accounts/1/conversations/2']);
  m.rota = '/app/accounts/1/conversations/2'; // a rota mudou…
  await w.passada(); // …e a loja ainda está na conversa 1: ciclo do meio
  m.sel = A; // a loja alcançou
  await w.passada();
  await w.passada();
  assert.deepEqual(m.replaces, ['/app/accounts/1/conversations/1'], 'nenhum replace novo: ela não é puxada de volta ao 5883');
});

test('BLOQUEIO 4 (script): a leitura que FALHOU apaga a marca da conversa certa — a que deu certo não é relida', async () => {
  const w = mundoDeMentira({ pares: [[2, 10, 11]] });
  const m = w.mundo;
  const sel = { ...chat(1, 2, 500), last_activity_at: 100 }, x = { ...chat(2, 10, 500), last_activity_at: 200, unread_count: 3 }, y = { ...chat(3, 11, 500), last_activity_at: 210, unread_count: 1 };
  m.convs = [sel, x, y]; m.contato = [sel, x, y];
  m.msgs = { 1: [entrada(11, 50)], 2: [entrada(21, 190)], 3: [entrada(31, 200)] };
  m.falham = new Set([2]); // a leitura da conversa 2 (a PRIMEIRA do grupo) falha; a da 3 dá certo
  m.rota = '/app/accounts/1/conversations/1'; m.sel = sel;
  await w.passada();
  m.agora += 3000; // passou o tempo de espera de 2,5 s
  await w.passada();
  m.agora += 100;
  await w.passada();
  const por = (id: number) => m.posts.filter((u: string) => u.includes(`/conversations/${id}/update_last_seen`)).length;
  assert.equal(por(3), 1, 'a que deu certo é marcada UMA vez e não é relida');
  assert.equal(por(2), 2, 'a que falhou volta a ser tentada');
});

test('PROVÁVEL (script): a tela do contato e a lista escrevem em atributos DIFERENTES — a lista nunca desfaz o que a tela do contato escondeu', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.rota = '/app/accounts/1/conversations/99';
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100 }, { ...chat(2, 10, 500), last_activity_at: 300 }, chat(9, 2, 900)];
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2), l9 = linhaDeMentira(9);
  l9.setAttribute('data-dd-cu-oculta-c', '1'); // a tela do contato escondeu esta linha
  m.linhas = [l1, l2, l9];
  await w.passada(); await w.passada();
  assert.equal(l9.hasAttribute('data-dd-cu-oculta-c'), true, 'a passada da lista não a desfez (nada de piscar)');
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), true);
});

test('nits: só engole o clique para número do mesmo par; pessoa com 1 caixa só relê a cada 60 s; leitura tem prazo; rota da conta; data com try; rótulo do dia devolvido', () => {
  assert.equal(L.intervaloDeLeitura(false, 1000, 1000), 60000);
  assert.equal(L.intervaloDeLeitura(true, 1000, 1000), 7000);
  assert.equal(L.intervaloDeLeitura(true, 1_000_000, 1000), 20000);
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.ok(js.includes('par.indexOf(Number(caixa)) < 0') && js.includes('return false; // número fora do par'));
  assert.ok(js.includes('AbortController') && js.includes('}, 15000)'), 'fetch com prazo de 15 s');
  assert.ok(js.includes('L.rotaDaConversa(location.pathname, location.search, contaDaUrl(), id)'), 'irPara troca só o id do caminho de agora (a rota da conta só sob /inbox/N/)');
  assert.ok(/try \{ tx = d\.toLocaleString\(idioma\(\)/.test(js), 'toLocaleString protegido');
  assert.ok(js.includes("data-dd-cu-dia-orig', c.getAttribute('data-dd-dia') || ''"), 'o rótulo de dia que o balão nativo não tinha também é guardado para devolver');
  assert.ok(!js.includes('style.setProperty') && !js.includes('removeProperty') && !/style\.display/.test(js), 'nunca style.display: só atributo nosso + CSS');
});

// ════════════════ #816 r3: 3 bloqueios da 2ª revisão ════════════════

test('R3-1 (puro): tirarAtiva sem seleção (desmontou / outra conta / aparência clássica) devolve TRUE para qualquer marca nossa — Number(null) e Number(0) não se confundem', () => {
  for (const sel of [null, 0, undefined as unknown as null, '' as unknown as null]) assert.equal(L.tirarAtiva(0, sel), true, `sel=${String(sel)} e linha 0`);
  assert.equal(L.tirarAtiva(7, null), true);
  assert.equal(L.tirarAtiva(7, 3), true);
  assert.equal(L.tirarAtiva(7, 7), false, 'a seleção real continua sendo do Vue');
});

test('R3-1 (script): desmontar (outra conta / aparência clássica) não deixa «active» nosso nem linha escondida (a sonda do sênior)', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100 }, { ...chat(2, 10, 500), last_activity_at: 300 }];
  m.contato = m.convs;
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2);
  m.linhas = [l1, l2];
  m.rota = '/app/accounts/1/conversations/1'; m.sel = m.convs[0];
  await w.passada();
  assert.equal(l2.cls.has('active') && l2.hasAttribute('data-dd-cu-ativa'), true, 'pré: a linha que fica ganhou o active nosso');
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), true);
  m.rota = '/app/accounts/2/conversations/1'; // conta fora da lista: ligado() = false → desmontar
  await w.passada();
  assert.equal(l1.hasAttribute('data-dd-cu-oculta'), false, 'a escondida voltou');
  assert.equal(l2.hasAttribute('data-dd-cu-ativa'), false, 'a marca saiu');
  assert.equal(l2.cls.has('active'), false, 'o active NOSSO saiu (só a seleção real, a 1, é do Vue)');
});

test('R3-1 (script): a seleção real continua com o «active» do Vue quando a lista desfaz a marca (a que ficou virou a aberta)', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  m.convs = [{ ...chat(1, 2, 500), last_activity_at: 100 }, { ...chat(2, 10, 500), last_activity_at: 300 }];
  m.contato = m.convs;
  const l1 = linhaDeMentira(1), l2 = linhaDeMentira(2);
  m.linhas = [l1, l2];
  m.rota = '/app/accounts/1/conversations/1'; m.sel = m.convs[0];
  await w.passada();
  m.rota = '/app/accounts/1/conversations/2'; m.sel = m.convs[1];
  await w.passada();
  assert.equal(l2.cls.has('active'), true);
  assert.equal(l2.hasAttribute('data-dd-cu-ativa'), false);
});

test('R3-2 (puro): a rota da outra conversa MANTÉM etiqueta, equipe, pasta, menções e a busca; só sob /inbox/N/ vai para a rota da conta', () => {
  const r = (p: string, q = '') => L.rotaDaConversa(p, q, '1', 2);
  assert.equal(r('/app/accounts/1/label/retorno/conversations/1'), '/app/accounts/1/label/retorno/conversations/2', 'etiqueta');
  assert.equal(r('/app/accounts/1/team/5/conversations/1'), '/app/accounts/1/team/5/conversations/2', 'equipe');
  assert.equal(r('/app/accounts/1/custom_view/9/conversations/1'), '/app/accounts/1/custom_view/9/conversations/2', 'pasta');
  assert.equal(r('/app/accounts/1/mentions/conversations/1'), '/app/accounts/1/mentions/conversations/2', 'menções');
  assert.equal(r('/app/accounts/1/participating/conversations/1'), '/app/accounts/1/participating/conversations/2');
  assert.equal(r('/app/accounts/1/conversations/1'), '/app/accounts/1/conversations/2', 'sem filtro');
  assert.equal(r('/app/accounts/1/conversations/1', '?foo=1'), '/app/accounts/1/conversations/2?foo=1', 'a busca fica');
  assert.equal(r('/app/accounts/1/inbox/2/conversations/1', '?foo=1'), '/app/accounts/1/conversations/2', 'sob uma CAIXA: a conversa do outro número não pertence àquela lista');
  assert.equal(r('/app/accounts/1/inbox/10'), '/app/accounts/1/conversations/2', 'sem conversa no caminho: rota da conta');
});

test('R3-2 (script): entrar no cartão pela etiqueta faz o replace para o último número DENTRO da etiqueta (o filtro não se perde)', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  const A = { ...chat(2, 10, 500), last_activity_at: 300 }, B = { ...chat(1, 2, 500), last_activity_at: 250 };
  m.convs = [A, B]; m.contato = [A, B];
  m.msgs = { 1: [entrada(11, 200)], 2: [entrada(21, 100)] };
  m.rota = '/app/accounts/1/label/retorno/conversations/2'; m.sel = A;
  await w.passada();
  assert.deepEqual(m.replaces, ['/app/accounts/1/label/retorno/conversations/1']);
});

test('R3-3 (script): clicar em OUTRA pessoa no meio do pulo e depois abrir aquela pela lista faz o pulo para o último número (o pulo pendente não cala a entrada)', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  const A = { ...chat(2, 10, 500), last_activity_at: 300 }, B = { ...chat(1, 2, 500), last_activity_at: 250 };
  const X = { ...chat(50, 10, 900), meta: { sender: { id: 900, name: 'Outra' } } };
  m.convs = [A, B, X]; m.contato = [A, B];
  m.msgs = { 1: [entrada(11, 200)], 2: [entrada(21, 100)] };
  m.rota = '/app/accounts/1/conversations/1'; m.sel = B; // já no 5883, da pessoa 500
  await w.passada();
  assert.equal(w.janela.__ddCartaoUnico.trocar(10), true, 'a atendente escolhe o 0153 (trocaPara = 2)');
  // no meio do pulo ela clica em outra pessoa
  m.rota = '/app/accounts/1/conversations/50'; await w.passada(); // rota nova, loja velha
  m.sel = X; m.contato = [X]; await w.passada();
  // e depois abre a pessoa 500 pela lista, na conversa do 0153 (2)
  m.contato = [A, B];
  m.rota = '/app/accounts/1/conversations/2'; await w.passada();
  m.sel = A; await w.passada(); await w.passada();
  assert.deepEqual(m.replaces, ['/app/accounts/1/conversations/1'], 'vai para o 5883, o último número que o paciente usou');
});

test('R3-4 (script): a tela do contato passa DE VERDADE por /contacts/ e a linha da resolvida é escondida UMA vez, sem apagar e pôr de novo a cada ciclo (pisca)', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  const velha = { ...chat(4, 2, 900), status: 'resolved', last_activity_at: 10, unread_count: 0, meta: { sender: { id: 900, name: 'Loide' } }, last_non_activity_message: { content: 'Obrigada, até a próxima' } };
  const aberta = { ...chat(5, 2, 900), last_activity_at: 90, meta: { sender: { id: 900, name: 'Loide' } }, last_non_activity_message: { content: 'preciso remarcar a consulta' } };
  m.convs = [velha, aberta]; m.contato = [velha, aberta];
  m.rota = '/app/accounts/1/contacts/900';
  const lVelha = linhaDeMentira(4, false, 'Loide Não oficial · 5883 Obrigada, até a próxima', 'Loide');
  const lAberta = linhaDeMentira(5, false, 'Loide Não oficial · 5883 preciso remarcar a consulta', 'Loide');
  m.linhas = [lVelha, lAberta];
  for (let i = 0; i < 5; i++) { await w.passada(); m.agora += 6000; } // 6 s: o cache de 5 s do contato vence e o ciclo refaz a conta
  assert.equal(lVelha.hasAttribute('data-dd-cu-oculta-c'), true, 'a resolvida saiu da tela do contato');
  assert.equal(lAberta.hasAttribute('data-dd-cu-oculta-c'), false, 'a aberta nunca');
  assert.deepEqual(lVelha.log.filter((e: string) => e.includes('oculta')), ['+data-dd-cu-oculta-c'], 'escrita uma única vez em 5 ciclos: nada de tirar e pôr');
  assert.deepEqual(lAberta.log.filter((e: string) => e.includes('oculta')), []);
});

test('nit: o prazo de 15 s vale também para a leitura do corpo (comTempo recebe o «ler»)', () => {
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.ok(js.includes('function comTempo(faz, ler)') && js.includes('if (ler) p = p.then(ler);'));
  assert.ok(js.includes("}, function(r){ if (!r.ok) throw new Error('http ' + r.status); return r.json(); });"), 'api() lê o corpo DENTRO do prazo');
});

test('nit: «Enviar por» com a pessoa de 1 conversa lida — a loja que já tem a conversa nova do outro número vale; resolvida ou de outra pessoa não', () => {
  const lida = [conv(1, 2, 100, { pessoa: 500 })];
  const loja = [conv(1, 2, 100, { pessoa: 500 }), conv(2, 10, 300, { pessoa: 500 }), conv(3, 10, 400, { pessoa: 999 }), conv(4, 10, 500, { pessoa: 500, status: 'resolved' })];
  assert.equal(L.acharAlvo(lida, loja, 500, 10, 1)!.id, 2);
  assert.equal(L.acharAlvo(lida, [conv(3, 10, 400, { pessoa: 999 })], 500, 10, 1), null, 'outra pessoa não');
  assert.equal(L.acharAlvo(lida, [conv(4, 10, 500, { pessoa: 500, status: 'resolved' })], 500, 10, 1), null, 'resolvida não');
  assert.equal(L.acharAlvo([conv(1, 2, 1), conv(2, 10, 2)], loja, 500, 10, 1)!.id, 2, 'o grupo lido vem primeiro');
  assert.equal(L.acharAlvo(lida, loja, 500, 3, 1), null, 'caixa sem conversa');
});

test('nit: decidirPadrao confere a rota — se a atendente já foi para outro lugar enquanto a leitura andava, nada de replace', async () => {
  const w = mundoDeMentira();
  const m = w.mundo;
  const A = { ...chat(2, 10, 500), last_activity_at: 300 }, B = { ...chat(1, 2, 500), last_activity_at: 250 };
  m.convs = [A, B]; m.contato = [A, B];
  m.msgs = { 1: [entrada(11, 200)], 2: [entrada(21, 100)] };
  m.rota = '/app/accounts/1/conversations/2'; m.sel = A;
  m.aoBuscar = (u: string) => { if (/conversations\/1\/messages/.test(u)) m.rota = '/app/accounts/1/contacts'; }; // sai para a lista de contatos no meio da leitura
  await w.passada();
  assert.deepEqual(m.replaces, []);
});


// ── UMA LINHA POR PESSOA TAMBÉM NO FILTRO E NA BUSCA (21/12/2026) ──
test('lista/filtro: a conversa ARQUIVADA num número e a ABERTA no outro viram UM grupo; fica a ABERTA (a que a equipe atende), mesmo que a arquivada seja mais recente', () => {
  const g = L.grupoDaPessoaNaLista([conv(1, 2, 500, { status: 'resolved', naoLidas: 0 }), conv(2, 10, 100, { naoLidas: 2 })], [2, 10]);
  assert.deepEqual(g.map((c) => c.id), [2, 1], 'a aberta primeiro');
  assert.deepEqual(L.decidirLista(g, { 1: true, 2: true }), { mostrar: 2, esconder: [1], naoLidas: 2 });
  // as duas arquivadas (filtro «Arquivados»): vira um grupo também, a mais recente fica
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 500, { status: 'resolved' }), conv(2, 10, 700, { status: 'resolved' })], [2, 10]).map((c) => c.id), [2, 1]);
  // as duas abertas: igual ao de antes (a mais recente)
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100), conv(2, 10, 300)], [2, 10]).map((c) => c.id), [2, 1]);
  // por caixa, a melhor: a aberta ganha da arquivada mais nova; entre iguais, a mais recente; empate, o id maior
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 900, { status: 'resolved' }), conv(3, 2, 100), conv(2, 10, 50)], [2, 10]).map((c) => c.id), [3, 2]);
});

test('lista/filtro: a pessoa NUNCA some — só uma conversa na tela (as outras não casaram com o filtro), grupo de WhatsApp, caixa fora do par ou a que ficaria fora da tela: nada se esconde', () => {
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100, { status: 'resolved' })], [2, 10]), [], 'só uma casa com o filtro: aparece como está');
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100), conv(2, 2, 200)], [2, 10]), [], 'duas conversas da MESMA caixa não são um par');
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100), conv(9, 3, 900)], [2, 10]), [], 'caixa fora do par');
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100), { ...conv(8, 10, 100), additional_attributes: { type: 'group' } }], [2, 10]), [], 'grupo de WhatsApp nunca une');
  assert.deepEqual(L.grupoDaPessoaNaLista([conv(1, 2, 100), conv(2, 10, 200)], null), []);
  // a guarda do #784: a linha que ficaria não está desenhada (lista filtrada/virtual) = as duas ficam
  const g = L.grupoDaPessoaNaLista([conv(1, 2, 100), conv(2, 10, 300, { status: 'resolved' })], [2, 10]);
  assert.equal(L.decidirLista(g, { 2: true }), null, 'a aberta (1) não está na tela: nada some');
  // duas pessoas não se misturam; arquivada+aberta da mesma pessoa agrupa na lista inteira
  const convs = [conv(1, 2, 500, { pessoa: 1, status: 'resolved' }), conv(2, 10, 100, { pessoa: 1 }), conv(3, 2, 150, { pessoa: 2 }), conv(4, 10, 160, { pessoa: 3 })];
  const gs = L.gruposDaListaVista(convs, PARES); assert.equal(gs.length, 1); assert.deepEqual(gs[0]!.map((c) => c.id), [2, 1]);
});

test('o cartão ABERTO segue só com as ABERTAS (a mistura de mensagens não ganha a conversa arquivada); só a lista/filtro/busca juntam as arquivadas', () => {
  assert.deepEqual(L.grupoDaPessoa([conv(1, 2, 500, { status: 'resolved' }), conv(2, 10, 100)], [2, 10]), []);
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.ok(js.includes('L.gruposDaListaVista(convs, PARES)') && js.includes('L.grupoDaPessoa(convs, L.parDaCaixa(PARES, sel.inbox_id))'));
});

test('busca: a mesma pessoa em 2 caixas do par vira UM resultado (fica o mais recente entre iguais), com o rótulo dos números; resultado único, pessoa sem contato e caixas de pares diferentes ficam como estão', () => {
  const o = 'open';
  const r = L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 100, status: o }, { id: 11, contato: 7, caixa: 10, quando: 300, status: o }, { id: 12, contato: 8, caixa: 2, quando: 50, status: o }, { id: 13, contato: null, caixa: 2, quando: 9, status: o }], PARES);
  assert.equal(r.length, 1); assert.equal(r[0]!.fica, 11); assert.deepEqual(r[0]!.esconde, [10]); assert.deepEqual(r[0]!.caixas, [10, 2]);
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 100, status: o }], PARES), [], 'um resultado só: nada some');
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 100, status: o }, { id: 11, contato: 7, caixa: 3, quando: 300, status: o }], PARES), [], 'a caixa 3 não é do par');
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 100, status: o }, { id: 11, contato: 8, caixa: 10, quando: 300, status: o }], PARES), [], 'contatos diferentes (mesmo nome) não se juntam: seria chutar');
  // 3 conversas da pessoa (2 na mesma caixa): a mais recente de cada caixa conta, as outras também somem
  const t = L.gruposDaBusca([{ id: 1, contato: 7, caixa: 2, quando: 100, status: o }, { id: 2, contato: 7, caixa: 2, quando: 400, status: o }, { id: 3, contato: 7, caixa: 10, quando: 300, status: o }], PARES);
  assert.equal(t[0]!.fica, 2); assert.deepEqual(t[0]!.esconde.sort(), [1, 3]); assert.deepEqual(L.gruposDaBusca(null as never, PARES), []); assert.deepEqual(L.gruposDaBusca([], PARES), []);
  const cx = { 2: L.rotuloDaCaixa({ name: 'WhatsApp da unidade · 94 8432-5883', channel_type: 'Channel::Api' }), 10: L.rotuloDaCaixa({ name: 'WhatsApp anúncios · 94 8442-0153', channel_type: 'Channel::Whatsapp' }) };
  assert.equal(L.rotuloDasCaixas([2, 10], cx), 'API oficial 0153 · API não oficial 5883', 'a oficial primeiro'); assert.equal(L.rotuloDasCaixas([2, 99], cx), 'API não oficial 5883', 'caixa desconhecida fica de fora');
});

test('busca: resultado SEM contato nunca se junta a outro sem contato (sem a guarda todos virariam «uma pessoa só» e sumiriam); contato 0 e undefined também', () => {
  const sem = [{ id: 1, contato: null, caixa: 2, quando: 100, status: 'open' }, { id: 2, contato: null, caixa: 10, quando: 200, status: 'open' }, { id: 3, contato: 0, caixa: 2, quando: 50, status: 'open' }, { id: 4, contato: undefined as never, caixa: 10, quando: 60, status: 'open' }];
  assert.deepEqual(L.gruposDaBusca(sem, PARES), [], 'sem contato conhecido: nada se esconde');
  assert.deepEqual(L.gruposDaBusca([...sem, { id: 5, contato: 9, caixa: 2, quando: 1, status: 'open' }, { id: 6, contato: 9, caixa: 10, quando: 2, status: 'open' }], PARES).map((g) => g.fica), [6], 'e o contato conhecido segue agrupando só ele');
});

test('busca: a ABERTA ganha da arquivada mais nova (a regra da lista); entre as duas arquivadas, a mais recente; SEM o status de alguma conversa do par nada se esconde', () => {
  // a arquivada é a mais recente: a aberta é a que fica e a linha da arquivada some
  const a = L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 900, status: 'resolved' }, { id: 11, contato: 7, caixa: 10, quando: 100, status: 'open' }], PARES);
  assert.equal(a[0]!.fica, 11); assert.deepEqual(a[0]!.esconde, [10]); assert.deepEqual(a[0]!.caixas, [10, 2]);
  const b = L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 900, status: 'open' }, { id: 11, contato: 7, caixa: 10, quando: 100, status: 'resolved' }], PARES);
  assert.equal(b[0]!.fica, 10);
  const c = L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 100, status: 'resolved' }, { id: 11, contato: 7, caixa: 10, quando: 300, status: 'resolved' }], PARES);
  assert.equal(c[0]!.fica, 11, 'as duas arquivadas: a mais recente');
  // por caixa, a aberta também vence a arquivada mais nova da MESMA caixa
  const d = L.gruposDaBusca([{ id: 1, contato: 7, caixa: 2, quando: 900, status: 'resolved' }, { id: 2, contato: 7, caixa: 2, quando: 100, status: 'open' }, { id: 3, contato: 7, caixa: 10, quando: 50, status: 'open' }], PARES);
  assert.equal(d[0]!.fica, 2); assert.deepEqual(d[0]!.esconde.sort(), [1, 3]);
  // status desconhecido em qualquer conversa do par: não se esconde nada
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 900 }, { id: 11, contato: 7, caixa: 10, quando: 100, status: 'open' }], PARES), []);
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 900, status: '' }, { id: 11, contato: 7, caixa: 10, quando: 100, status: 'resolved' }], PARES), []);
  assert.deepEqual(L.gruposDaBusca([{ id: 10, contato: 7, caixa: 2, quando: 900, status: 'resolved' }, { id: 11, contato: 7, caixa: 10, quando: 100 }], PARES), []);
});

test('busca JS: só lê a tela (componente da seção «Conversas»), esconde por atributo nosso, o selo entra por textContent e sai ao deixar a página; nada novo é gravado', () => {
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(js.includes('function cuidarDaBusca(caixas, lojaConvs)') && js.includes('try { cuidarDaBusca(caixas, convsDaLoja(st)); } catch (e) {}') && js.includes('pr.conversations'));
  assert.ok(js.includes("selo.textContent = tx") && js.includes('limparBusca();'));
  assert.deepEqual(js.match(/method:\s*'[A-Z]+'/g) ?? [], ["method: 'POST'"], 'a única escrita segue sendo o update_last_seen');
  assert.ok(/\.dd-cu-selo\{/.test(js));
});

test('busca JS: a linha escondida que é a PRÓPRIA âncora (resultado sem <li>) não tem a marca tirada a cada passada — o laço de limpeza olha o elemento e depois os filhos', () => {
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.ok(js.includes("var a2 = oc[i].matches('a[href*=\"/conversations/\"]') ? oc[i] : oc[i].querySelector('a[href*=\"/conversations/\"]')"));
  assert.doesNotThrow(() => new vm.Script(js));
});

test('busca JS: a linha escondida só continua escondida se a linha que FICA está desenhada (senão a pessoa some da busca); o selo sem <li> também é lido pela âncora; o status vem do resultado ou da loja', () => {
  const js = _cartaoUnicoVisualJsSemChave([1], PARES);
  assert.ok(js.includes('gs[j].esconde.indexOf(Number(m3[1])) >= 0 && viva[gs[j].fica]'), 'a marca só fica com a que fica à vista');
  assert.ok(js.includes("ss[i].closest('li') || ss[i].closest('a[href*=\"/conversations/\"]')"), 'selo em resultado sem <li>');
  assert.ok(js.includes("typeof c.status === 'string' && c.status ? c.status : (daLoja[c.id]") && js.includes('cuidarDaBusca(caixas, convsDaLoja(st))'));
  assert.doesNotThrow(() => new vm.Script(js));
});

// ── a BUSCA no navegador de mentira: resultados (props da seção «Conversas») e as linhas da tela ──
type LinhaBusca = ReturnType<typeof linhaDaBuscaDeMentira>;
function linhaDaBuscaDeMentira(id: number, semLi = false, semH5 = false, sufixo = '') {
  const attrs: Record<string, string> = {};
  const l: any = { id, attrs, href: `/app/accounts/1/conversations/${id}${sufixo}`, selo: null as any };
  const h5: any = { querySelector: (sel: string) => (sel === '[data-dd-cu-selo]' ? l.selo : null), appendChild: (f: any) => { l.selo = f; f.remove = () => { l.selo = null; }; f.closest = () => (semLi ? l.ancora : l.li); return f; } };
  const comAttrs = (o: any) => Object.assign(o, { hasAttribute: (k: string) => k in attrs, getAttribute: (k: string) => (k in attrs ? attrs[k]! : null), setAttribute: (k: string, v: string) => { attrs[k] = String(v); }, removeAttribute: (k: string) => { delete attrs[k]; } });
  l.ancora = comAttrs({ closest: (sel: string) => (sel === 'li' ? (semLi ? null : l.li) : l.ancora), matches: () => true, querySelector: (sel: string) => (sel === 'h5' && !semH5 ? h5 : null) });
  const getAttrOriginal = l.ancora.getAttribute; l.ancora.getAttribute = (k: string) => (k === 'href' ? l.href : getAttrOriginal(k));
  l.li = comAttrs({ closest: () => l.li, matches: () => false, querySelector: (sel: string) => (sel === 'h5' ? (semH5 ? null : h5) : sel.startsWith('a[href') ? l.ancora : null) });
  // a linha que a tela esconde: o <li> (ou, sem <li>, a própria âncora); é nela que o atributo fica
  l.alvoOculto = semLi ? l.ancora : l.li;
  return l;
}

const resultado = (id: number, contato: number | null, caixa: number, extra: Record<string, unknown> = {}) => ({ id, contact: contato == null ? {} : { id: contato }, inbox: { id: caixa }, createdAt: 100 + id, ...extra });
const naBusca = (resultados: any[], linhas: LinhaBusca[]) => { const w = mundoDeMentira(); w.mundo.rota = '/app/accounts/1/search'; w.mundo.busca = { resultados, linhas }; return w; };

test('BUSCA (script): a ABERTA fica e a arquivada MAIS NOVA some, com o selo dos números; a linha escondida volta quando a que fica sai da tela (a pessoa nunca some da busca)', async () => {
  const l1 = linhaDaBuscaDeMentira(1), l2 = linhaDaBuscaDeMentira(2);
  const w = naBusca([resultado(1, 7, 2, { status: 'resolved', createdAt: 900 }), resultado(2, 7, 10, { status: 'open', createdAt: 100 })], [l1, l2]);
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true, 'a arquivada some, mesmo sendo a mais nova');
  assert.equal('data-dd-cu-oculta' in l2.attrs, false);
  assert.ok(l2.selo && /API/.test(l2.selo.textContent), 'o selo com os números vai na que fica');
  // a que FICA saiu da tela (a lista virtualizou/mudou): a linha escondida NÃO pode continuar escondida
  w.mundo.busca.linhas = [l1];
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, false, 'sem a linha que fica à vista, a outra volta (senão a pessoa some)');
});

test('BUSCA (script): sem o status de uma das conversas (a busca não o traz e a loja não tem) NADA é escondido; com o status vindo da loja, esconde', async () => {
  const l1 = linhaDaBuscaDeMentira(1), l2 = linhaDaBuscaDeMentira(2);
  const w = naBusca([resultado(1, 7, 2, { createdAt: 900 }), resultado(2, 7, 10, { createdAt: 100 })], [l1, l2]);
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs || 'data-dd-cu-oculta' in l2.attrs, false, 'sem status: as duas linhas ficam');
  assert.equal(l1.selo, null); assert.equal(l2.selo, null);
  // a loja conhece as duas conversas: o status vem dela
  w.mundo.convs = [{ ...chat(1, 2, 500), status: 'resolved' }, { ...chat(2, 10, 500), status: 'open' }];
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true); assert.equal('data-dd-cu-oculta' in l2.attrs, false);
});

test('BUSCA (script): resultado sem contato não se junta a outro (nada some) e linha que é a própria âncora (sem <li>) segue escondida e com o selo na passada seguinte', async () => {
  const a = linhaDaBuscaDeMentira(1), b = linhaDaBuscaDeMentira(2);
  const sem = naBusca([resultado(1, null, 2, { status: 'open' }), resultado(2, null, 10, { status: 'open' })], [a, b]);
  await sem.passada();
  assert.equal('data-dd-cu-oculta' in a.attrs || 'data-dd-cu-oculta' in b.attrs, false, 'sem contato: as duas ficam');
  const l1 = linhaDaBuscaDeMentira(11, true), l2 = linhaDaBuscaDeMentira(12, true);
  const w = naBusca([resultado(11, 7, 2, { status: 'open', createdAt: 100 }), resultado(12, 7, 10, { status: 'open', createdAt: 500 })], [l1, l2]);
  await w.passada(); await w.passada(); await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true, 'sem <li>: continua escondida depois de várias passadas'); assert.ok(l2.selo, 'e o selo da que fica não é apagado');
});

test('BUSCA (script): ao sair da busca a linha escondida volta mesmo quando nenhum selo foi posto (linha sem h5)', async () => {
  const l1 = linhaDaBuscaDeMentira(1, false, true), l2 = linhaDaBuscaDeMentira(2, false, true);
  const w = naBusca([resultado(1, 7, 2, { status: 'open', createdAt: 100 }), resultado(2, 7, 10, { status: 'open', createdAt: 500 })], [l1, l2]);
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true, 'a mais antiga some'); assert.equal(l1.selo, null); assert.equal(l2.selo, null, 'sem h5 não há selo');
  w.mundo.rota = '/app/accounts/1/conversations/1'; // as linhas continuam no DOM de mentira; só a rota muda
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, false, 'saiu da busca: a linha não fica escondida nas outras telas');
});

test('BUSCA (script): na própria busca, quando os resultados somem (nova busca carregando ou sem resultado), o que a busca anterior escondeu volta', async () => {
  const l1 = linhaDaBuscaDeMentira(1), l2 = linhaDaBuscaDeMentira(2);
  const w = naBusca([resultado(1, 7, 2, { status: 'open', createdAt: 100 }), resultado(2, 7, 10, { status: 'open', createdAt: 500 })], [l1, l2]);
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true);
  w.mundo.busca.resultados = []; // a seção «Conversas» ficou sem resultados: a linha não pode seguir escondida
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, false);
});

test('BUSCA (script): a seção «Mensagens» (antes de «Conversas», link com ?messageId=) não é a linha da conversa: esconde e põe o selo na linha de «Conversas»', async () => {
  const msg1 = linhaDaBuscaDeMentira(1, false, false, '?messageId=77'), msg2 = linhaDaBuscaDeMentira(2, false, false, '?messageId=88');
  const l1 = linhaDaBuscaDeMentira(1), l2 = linhaDaBuscaDeMentira(2);
  const w = naBusca([resultado(1, 7, 2, { status: 'open', createdAt: 100 }), resultado(2, 7, 10, { status: 'open', createdAt: 500 })], [msg2, msg1, l1, l2]); // as mensagens vêm primeiro, como na tela
  await w.passada();
  assert.equal('data-dd-cu-oculta' in l1.attrs, true, 'a linha da conversa antiga (seção Conversas) some');
  assert.equal('data-dd-cu-oculta' in msg1.attrs, false, 'a linha da seção Mensagens não é tocada'); assert.equal('data-dd-cu-oculta' in msg2.attrs, false);
  assert.ok(l2.selo, 'o selo vai na linha da conversa que fica'); assert.equal(msg2.selo, null);
});
