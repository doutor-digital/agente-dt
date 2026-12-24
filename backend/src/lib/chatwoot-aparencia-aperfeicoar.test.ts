// Aperfeiçoar da aparência «WhatsApp Web»: funções puras (nome, respostas rápidas, não lidas, «Enviar por», etiquetas, telefone, onda do áudio), CSS escopado
// (hora à direita, risquinhos, painel, etiquetas, transcrição, Rascunho verde) e o JS gerado sem as construções proibidas.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_APERFEICOAR, LOGICA_APERFEICOAR_JS, GLUE_APERFEICOAR_JS } = await import('./chatwoot-aparencia-aperfeicoar.js');
const { CSS_LOTE3 } = await import('./chatwoot-aparencia-lote3.js');

type Linha = { ativa?: boolean; naoLida?: boolean };
type Resp = { short_code?: string; content?: string };
type LA = {
  limparNome(s: unknown): string; primeiroNome(s: unknown): string; preencherVariaveis(t: unknown, p?: { nome?: string; tel?: string }, a?: { name?: string }): string;
  rotuloResposta(r: Resp): string; filtrarRespostas(l: Resp[], q: unknown): Resp[]; listaDeRespostas(d: unknown): Resp[];
  contarNaoLidas(l: Linha[]): number; proximaNaoLida(l: Linha[]): number; rotuloVia(tipo: string, fim?: string, cx?: Array<{ name: string; channel_type: string }>): string;
  autoresDaSequencia(m: Array<{ saida?: boolean; tipo?: string; nome?: string; audio?: boolean }>): boolean[]; nomeDoAutor(n: unknown): string;
  rotuloEtiqueta(t: unknown): string; telBonito(t: unknown): string; ehIdWhats(t: unknown): boolean; barrasDaOnda(l: number): number; picosDoCanal(c: ArrayLike<number>): number[]; picosFalsos(s: string): number[]; desenhoDaOnda(p: number[], l: number): string;
};
const L = new Function(LOGICA_APERFEICOAR_JS)() as LA;

test('APERFEIÇOAR nome: tira a data do Kommo no fim e usa só o primeiro nome com inicial maiúscula', () => {
  assert.equal(L.limparNome('Fulana de Tal 10/12'), 'Fulana de Tal');
  assert.equal(L.limparNome('  Beltrano  '), 'Beltrano');
  assert.equal(L.limparNome(null), '');
  assert.equal(L.primeiroNome('MARIA da Silva 3/11/2026'), 'Maria');
  assert.equal(L.primeiroNome(''), '');
});

test('APERFEIÇOAR respostas rápidas: variáveis trocadas, desconhecida fica, lista aceita os dois formatos, busca no atalho e no texto', () => {
  const p = { nome: 'Fulana de Tal 10/12', tel: '+5500000000000' };
  assert.equal(L.preencherVariaveis('Oi {{contact.first_name}}, aqui é {{ agent.first_name }}!', p, { name: 'Atendente Teste' }), 'Oi Fulana, aqui é Atendente!');
  assert.equal(L.preencherVariaveis('{{contact.name}} | {{contact.last_name}} | {{contact.phone_number}}', p, {}), 'Fulana de Tal | de Tal | +5500000000000');
  assert.equal(L.preencherVariaveis('{{coisa.estranha}}', p, {}), '{{coisa.estranha}}', 'variável desconhecida fica como está');
  assert.equal(L.rotuloResposta({ short_code: 'saudacao-inicial' }), 'Saudacao inicial');
  assert.equal(L.rotuloResposta({ content: 'Texto sem atalho que é bem longo mesmo' }), 'Texto sem atalho que é b');
  assert.equal(L.listaDeRespostas([{ short_code: 'a' }]).length, 1);
  assert.equal(L.listaDeRespostas({ payload: [{ short_code: 'a' }, { short_code: 'b' }] }).length, 2);
  assert.deepEqual(L.listaDeRespostas('lixo'), []);
  const l = [{ short_code: 'preco', content: 'Valor da consulta' }, { short_code: 'endereco', content: 'Rua das Flores' }];
  assert.deepEqual(L.filtrarRespostas(l, 'FLORES').map((r) => r.short_code), ['endereco']);
  assert.equal(L.filtrarRespostas(l, '').length, 2);
  assert.equal(L.filtrarRespostas(Array.from({ length: 100 }, () => ({ short_code: 'x' })), '').length, 60, 'no máximo 60');
});

test('APERFEIÇOAR não lidas: conta fora a conversa aberta e aponta a primeira da tela', () => {
  const l: Linha[] = [{ naoLida: false }, { naoLida: true, ativa: true }, { naoLida: true }, { naoLida: true }];
  assert.equal(L.contarNaoLidas(l), 2);
  assert.equal(L.proximaNaoLida(l), 2);
  assert.equal(L.proximaNaoLida([{ naoLida: false }]), -1);
  assert.equal(L.contarNaoLidas([]), 0);
});

test('APERFEIÇOAR «Enviar por»: o rótulo vem do TIPO (oficial só para caixa de WhatsApp oficial); a caixa oficial NUNCA vira «não oficial»; o número API não repete', () => {
  // nomes iguais aos da conta, números inventados: a caixa oficial e a de API com o MESMO final de 4 dígitos
  const cx = [
    { name: 'WhatsApp da unidade · 94 0000-5555', channel_type: 'Channel::Api' },
    { name: 'WhatsApp oficial · 94 1111-5555', channel_type: 'Channel::Whatsapp' },
    { name: 'WhatsApp anúncios · 94 0000-5555', channel_type: 'Channel::Whatsapp' },
  ];
  const rot = (tipo: string, fim: string, c = cx) => L.rotuloVia(tipo, fim, c);
  assert.equal(rot('clinica', '5555'), 'oficial', 'o mesmo final 5555 numa caixa API NÃO faz a oficial virar «não oficial»');
  assert.equal(rot('anuncios', '5555'), 'oficial');
  assert.equal(rot('naooficial', '5555'), '', 'o rótulo já diz «Não oficial»: nada se repete');
  assert.equal(rot('clinica', '5555', []), 'oficial');
  assert.equal(rot('outro', '1234', []), '');
  assert.ok(!CSS_APERFEICOAR.includes('data-ap-via="não oficial"'), 'o CSS do rótulo «não oficial» (que nunca mais é gerado) saiu');
});

test('APERFEIÇOAR etiquetas: nome legível só na tela (sofia-atendendo, anuncio, acentos)', () => {
  assert.equal(L.rotuloEtiqueta('sofia-atendendo'), 'Sofia atendendo');
  assert.equal(L.rotuloEtiqueta('anuncio'), 'Anúncio');
  assert.equal(L.rotuloEtiqueta('nao-compareceu'), 'Não compareceu');
  assert.equal(L.rotuloEtiqueta('pos_sessao'), 'Pós sessão');
  assert.equal(L.rotuloEtiqueta('palavra-desconhecida'), 'Palavra desconhecida', 'palavra fora da lista fica como está');
  assert.equal(L.rotuloEtiqueta('  resgate '), 'Resgate');
  assert.equal(L.rotuloEtiqueta(''), '');
});

test('APERFEIÇOAR telefone legível (telBonito): padrão do Brasil com 9 dígitos, com 8, e o que não é do padrão não muda', () => {
  assert.equal(L.telBonito('+5500900005555'), '+55 00 90000-5555');
  assert.equal(L.telBonito('+55 00 9000-5555'), '+55 00 9000-5555');
  assert.equal(L.telBonito('+550090000555'), '+55 00 9000-0555');
  assert.equal(L.telBonito('+14155550100'), '', 'fora do Brasil: não mexe');
  assert.equal(L.telBonito(''), '');
  assert.equal(L.telBonito(null), '');
  assert.equal(L.telBonito('+55009'), '', 'curto demais');
});

test('APERFEIÇOAR onda do áudio: número de barras pela largura, desenho com essa quantidade, picos do canal e onda falsa ESTÁVEL', () => {
  assert.equal(L.barrasDaOnda(0), 12, 'mínimo de 12');
  assert.equal(L.barrasDaOnda(200), Math.floor((200 - 16) / 5.5));
  assert.equal(L.barrasDaOnda(300), 51);
  assert.ok(L.barrasDaOnda(400) > L.barrasDaOnda(300), 'mais largo, mais barras');
  const picos = Array.from({ length: 120 }, (_, i) => (i % 10) / 10);
  for (const larg of [100, 220, 320]) {
    const svg = L.desenhoDaOnda(picos, larg);
    assert.equal((svg.match(/<rect /g) ?? []).length, L.barrasDaOnda(larg), 'uma barra por posição: ' + larg);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '), 'SVG completo');
    assert.ok(svg.endsWith('</svg>'));
  }
  const alturas = [...L.desenhoDaOnda(picos, 320).matchAll(/height="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(alturas.every((a) => a >= 4 && a <= 24), 'altura entre 4 e 24');
  // picos de um canal de áudio de mentira: 120 valores, o maior vira 1
  const canal = Float32Array.from({ length: 12000 }, (_, i) => Math.sin(i / 7) * (i < 6000 ? 0.2 : 0.8));
  const pc = L.picosDoCanal(canal);
  assert.equal(pc.length, 120); assert.equal(Math.max(...pc), 1); assert.ok(pc[10]! < pc[100]!, 'a metade mais forte tem picos maiores');
  assert.equal(L.picosDoCanal([]).length, 120, 'canal vazio não quebra');
  // sem o arquivo: a mesma onda para o mesmo endereço, outra para outro
  assert.deepEqual(L.picosFalsos('/a/b.ogg'), L.picosFalsos('/a/b.ogg'));
  assert.notDeepEqual(L.picosFalsos('/a/b.ogg'), L.picosFalsos('/a/c.ogg'));
  assert.ok(L.picosFalsos('x').every((v) => v >= 0.25 && v <= 1.01));
});

test('APERFEIÇOAR «quem escreveu»: o nome só aparece no 1º balão de cada sequência do MESMO autor; entrada ou centro zera; áudio não leva nem conta como já dito; outro autor ou outro nome recomeça', () => {
  const S = (tipo: string, nome = '') => ({ saida: true, tipo, nome });
  const E = { saida: false, tipo: '', nome: '' };
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), S('sofia'), S('sofia')]), [true, false, false], 'a Sofia falando 3 vezes: só a 1ª');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), E, S('sofia')]), [true, false, true], 'mensagem de entrada zera a sequência');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), { saida: false, tipo: '' }, { saida: false, tipo: '' }, S('sofia')]), [true, false, false, true], 'centro/entrada seguidas');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), S('robo'), S('robo'), S('gente', 'Ana'), S('gente', 'Ana'), S('gente', 'Bia')]), [true, true, false, true, false, true], 'autor ou nome diferente recomeça');
  const A = (tipo: string, nome = '') => ({ ...S(tipo, nome), audio: true });
  assert.deepEqual(L.autoresDaSequencia([A('sofia'), S('sofia')]), [false, true], 'sequência que começa com ÁUDIO: o áudio não leva o nome e NÃO conta como já dito, então o texto seguinte do mesmo autor mostra o nome (uma vez)');
  assert.deepEqual(L.autoresDaSequencia([A('sofia'), S('sofia'), S('sofia')]), [false, true, false], 'áudio + texto + texto: o nome aparece uma vez só');
  assert.deepEqual(L.autoresDaSequencia([A('sofia'), A('sofia'), S('sofia')]), [false, false, true], 'áudio, áudio, texto');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), A('sofia'), S('sofia')]), [true, false, false], 'texto, áudio, texto do mesmo autor: o nome já apareceu');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), A('gente', 'Ana'), S('sofia')]), [true, false, true], 'o áudio de OUTRO autor interrompe a sequência: a Sofia volta com o nome');
  assert.deepEqual(L.autoresDaSequencia([A('gente', 'Ana'), S('gente', 'Ana'), S('gente', 'Bia')]), [false, true, true]);
  assert.deepEqual(L.autoresDaSequencia([E, A('sofia'), S('sofia')]), [false, false, true], 'áudio depois de entrada');
  assert.deepEqual(L.autoresDaSequencia([S(''), S('sofia'), S('sofia')]), [false, true, false], 'saída sem autor identificável não leva nada e não atrapalha');
  assert.deepEqual(L.autoresDaSequencia([S('sofia'), S(''), S('sofia')]), [true, false, true], 'uma saída sem autor no meio quebra a sequência (quem lê não sabe quem escreveu)');
  assert.deepEqual(L.autoresDaSequencia([]), []);
  assert.deepEqual(L.autoresDaSequencia(null as unknown as []), []);
  assert.equal(L.nomeDoAutor('👤 Ana Paula'), 'Ana Paula', 'o ícone de pessoa agora é desenhado pelo CSS');
  assert.equal(L.nomeDoAutor('👤 Fulano'), 'Fulano', 'um ícone só: o do balão é o nosso (contorno), não o emoji colado ao nome');
  assert.equal(L.nomeDoAutor('👤 Atendente Treinamento'), 'Atendente Treinamento');
  assert.equal(L.nomeDoAutor('📱 Celular da unidade'), 'Celular da unidade', 'qualquer símbolo no começo sai');
  assert.equal(L.nomeDoAutor('  👤  Ana'), 'Ana', 'espaços e mais de um símbolo');
  assert.equal(L.nomeDoAutor('Zé 3º'), 'Zé 3º', 'o resto do nome fica como está');
  assert.equal(L.nomeDoAutor('7 Mares'), '7 Mares', 'número no começo é nome');
  assert.equal(L.nomeDoAutor(null), '');
});

// ── CSS ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const regras = CSS_APERFEICOAR.split('\n').map((l) => l.trim()).filter(Boolean);
const regra = (trecho: string) => regras.filter((l) => l.includes(trecho));

test('APERFEIÇOAR CSS: sem barra invertida, imagens só data:, toda regra no escopo da aparência (menos as @keyframes), movimento reduzido respeitado', () => {
  assert.ok(!CSS_APERFEICOAR.includes('\\'), 'sem barra invertida');
  assert.ok(!/url\((?!["']?data:)/.test(CSS_APERFEICOAR), 'imagem só data:');
  const fora = regras.filter((l) => l.includes('{') && !l.startsWith('html[data-dd-wap][data-dd-wa]') && !l.startsWith('@keyframes') && !l.startsWith('@media') && !l.startsWith('}'));
  assert.deepEqual(fora, [], 'nada fora do escopo');
  assert.ok(CSS_APERFEICOAR.includes('prefers-reduced-motion'));
  assert.ok(/@media\s*\(max-width:\s*720px\)/.test(CSS_APERFEICOAR), 'no celular os ícones novos (⚡) ficam fora');
});

test('APERFEIÇOAR CSS hora no balão: a avaliação da Sofia vai para a esquerda e a hora encosta à direita (só balão que não é áudio); o áudio tem ordem própria', () => {
  const aval = regra('[data-dd-aval]{order:5')[0]!; assert.ok(aval.includes('margin-left:0!important') && aval.includes('margin-right:auto!important'));
  assert.ok(aval.includes('[data-bubble-name]:not([data-bubble-name=audio])'), 'fora do áudio');
  const hora = regra('> div.text-xs{order:6')[0]!; assert.ok(hora.includes('margin-left:auto!important') && hora.includes(':not([data-bubble-name=audio])'));
  // áudio: transcrição 9, hora 11, avaliação 12 (o «Ver tudo» fica na linha da hora, sem ordem)
  assert.ok(CSS_LOTE3.includes('[data-wap-tr]{order:9'));
  assert.ok(CSS_LOTE3.includes('[data-bubble-name=audio] > div.text-xs{order:11'));
  assert.ok(CSS_LOTE3.includes('[data-bubble-name=audio] > [data-dd-aval]{order:12}'));
});

test('APERFEIÇOAR CSS risquinhos: entregue (18x12) e lido/enviado (14x12) mais grossos, máscara SVG data: com traço 1.9 e pontas redondas, só dentro do balão', () => {
  const duplo = regra('.i-lucide-check-check{')[0]!, simples = regra('.i-lucide-check{')[0]!;
  assert.ok(duplo.includes('.message-bubble-container .i-lucide-check-check') && duplo.includes('width:18px!important;height:12px!important'));
  assert.ok(simples.includes('.message-bubble-container .i-lucide-check{') && simples.includes('width:14px!important;height:12px!important'));
  for (const r of [duplo, simples]) {
    assert.ok(r.includes('mask:url("data:image/svg+xml,') && r.includes('stroke-width%3D%221.9%22') && r.includes('stroke-linecap%3D%22round%22'));
    assert.ok(!/color|background/.test(r.replace(/-webkit-mask|mask:[^;]*/g, '')), 'as cores ficam as da produção (a regra só troca a forma)');
  }
});

test('APERFEIÇOAR CSS quem escreveu: o selo de cima do balão some e a 1ª linha do balão leva ícone data: + texto (Sofia roxo, Robô cinza, equipe verde com o nome do atributo)', () => {
  assert.ok(regra('[data-dd-rotulo]::before{content:none!important')[0], 'o contêiner não desenha mais a pílula');
  const base = regra('[data-ap-autor]::before{')[0]!; assert.ok(base.includes('order:-1!important') && base.includes('flex:0 0 auto!important') && base.includes('width:100%!important') && base.includes('max-width:100%!important') && base.includes('box-sizing:border-box!important') && !base.includes('flex:0 0 100%') && base.includes('font-size:12.5px!important') && base.includes('font-weight:600!important'));
  const sofia = regra('[data-ap-autor="sofia"]::before')[0]!; assert.ok(sofia.includes('content:url("data:image/svg+xml,') && sofia.includes('") " Sofia"') && sofia.includes('color:#7c3aed'));
  assert.ok(regra('[data-ap-autor="robo"]::before')[0]!.includes('" Robô · modelo automático"') && regra('[data-ap-autor="auto"]::before')[0]!.includes('" Robô · mensagem automática"'));
  const gente = regra('[data-ap-autor="gente"]::before')[0]!; assert.ok(gente.includes('attr(data-ap-nome)') && gente.includes('color:#1f7a55'));
  assert.ok(!/::after/.test(base), 'o ::after do balão é o rabinho: não se mexe');
});

test('APERFEIÇOAR CSS cartão do anúncio («Etiqueta»): uma linha em pílula branca, miniatura redonda de 30 px sem play, selo «Anúncio» azul com megafone, título em 1 linha, texto longo some; o link segue o mesmo', () => {
  const base = regra('[data-testid="whatsapp-referral"]{')[0]!;
  for (const v of ['max-width:360px!important', 'border-radius:999px!important', 'box-shadow:0 1px .5px rgba(11,20,26,.13)!important']) assert.ok(base.includes(v), v);
  assert.ok(regra('[data-testid="whatsapp-referral"] > a > div.aspect-video{')[0]!.includes('width:30px!important') && regra('[data-testid="whatsapp-referral"] > a > div.aspect-video{')[0]!.includes('border-radius:999px!important'), 'miniatura redonda de 30 px');
  assert.ok(regra('div.aspect-video > div{display:none!important}')[0], 'sem o botão de play');
  const selo = regra('div.p-3 > div{flex:0 0 auto')[0]!; assert.ok(selo.includes('background:#e7f0ff!important') && selo.includes('color:#1557c0!important'));
  const mega = regra('div.p-3 > div::before')[0]!; assert.ok(mega.includes('url("data:image/svg+xml,'), 'megafone embutido, sem rede');
  assert.ok(regra('.i-lucide-external-link{display:none!important}')[0], 'sem o ícone de link externo');
  const titulo = regra('p.font-medium{margin:0')[0]!; assert.ok(titulo.includes('font-size:13.5px!important') && titulo.includes('font-weight:600!important') && titulo.includes('text-overflow:ellipsis!important') && titulo.includes('white-space:nowrap!important'));
  assert.ok(regra('a:hover p.font-medium{text-decoration:underline!important}')[0], 'sublinha no hover');
  assert.ok(regra('p.line-clamp-3{display:none!important}')[0], 'o texto longo some');
  assert.ok(!regras.some((l) => l.includes('whatsapp-referral') && /pointer-events:none|<a|href/.test(l)), 'o link do cartão segue clicável e o mesmo (nada o desliga nem o troca)');
  assert.ok(!CSS_APERFEICOAR.includes('bg-n-solid-amber'), 'o cartão compacto da NOTA «Veio do anúncio» ainda não entrou (aguarda o João)');
});

test('APERFEIÇOAR CSS lista de conversas («Barra verde»): traço sob o texto transparente, linha clarinha de ponta a ponta, hover cinza, aberta com fundo verde-claro e barra de 3 px', () => {
  const L = '#app .conversations-list .conversation';
  assert.ok(regra(`${L} > .border-line{border-bottom-color:transparent!important}`)[0], 'traço sob o texto transparente');
  assert.ok(regra(`${L}{isolation:isolate!important;box-shadow:inset 0 -1px 0 #f0f2f5!important}`)[0], 'linha clarinha de ponta a ponta');
  assert.ok(regra(`${L}:hover{background:#f7f8f9!important}`)[0], 'hover');
  assert.ok(regra(`${L}.active{background:#f0faf7!important}`)[0], 'aberta: fundo verde-claro');
  const barra = regra(`${L}.active::before{`)[0]!;
  for (const v of ['display:block!important', 'inset:12px auto 12px 0!important', 'width:3px!important', 'border-radius:0 3px 3px 0!important', 'background:#00a884!important', 'position:absolute!important']) assert.ok(barra.includes(v), v);
  assert.ok(regra(`[data-wap-escuro] ${L}.active{background:#1f2c34!important}`)[0] || CSS_APERFEICOAR.includes('[data-wap-escuro] #app .conversations-list .conversation.active{'), 'escuro tem o seu par');
});

test('APERFEIÇOAR CSS Rascunho: o «Rascunho:» da lista é verde e em negrito (no lote 3)', () => {
  const r = CSS_LOTE3.split('\n').find((l) => l.includes('[data-wap-rasc]::before'))!;
  assert.ok(r && r.includes('color:#1daa61!important') && r.includes('font-weight:600!important'));
});

test('APERFEIÇOAR CSS onda e telefone: a onda desenha por máscara data: do próprio áudio e o telefone legível sai por atributo (o texto do Vue não é tocado)', () => {
  const onda = regra('[data-ap-onda]::before')[0]!;
  assert.ok(onda.includes('var(--dd-ap-onda)') && onda.includes('var(--dd-ap-p,0%)'));
  assert.ok(regra('span[data-ap-tel]::after')[0]!.includes('content:attr(data-ap-tel)'));
  assert.ok(regra('[data-ap-perfil] [class*="group/row"] button:has(> .i-lucide-pencil){display:none')[0], 'sem o lápis na linha do telefone');
});

test('APERFEIÇOAR CSS etiquetas e painel: pílula de 26px na cor da bolinha, × só no hover, «+ Etiqueta» tracejado; painel só no computador (≥768px)', () => {
  assert.ok(regra('.sidebar-labels-wrap .label{')[0]!.includes('height:26px') && regra('.sidebar-labels-wrap .label{')[0]!.includes('var(--dd-ap-cor'));
  assert.ok(CSS_APERFEICOAR.includes('@media (hover:hover)'));
  assert.ok(regra('.label-wrap > button::after')[0]!.includes('content:"Etiqueta"'));
  assert.ok(regra('.label-wrap > button{')[0]!.includes('dashed'));
  assert.ok(CSS_APERFEICOAR.includes('@media (min-width:768px)'));
  const painel = regras.filter((l) => l.includes('[data-ap-painel]') || l.includes('[data-ap-perfil]') || l.includes('[data-ap-acoes]'));
  assert.ok(painel.length > 5);
  assert.ok(regra('[data-ap-acoes] > :has(> button > .i-ph-trash){display:none')[0], 'Excluir fora da fileira dos 4 atalhos');
});

test('APERFEIÇOAR painel (identificador): só «dígitos@s.whatsapp.net», «@c.us» e «@lid» são o identificador cru; telefone, e-mail e outros identificadores ficam', () => {
  for (const ok of ['550090000555@s.whatsapp.net', ' 550090000444@c.us ', '123456789012345@lid', '550090000444:12@s.whatsapp.net', '550090000444@S.WHATSAPP.NET']) assert.equal(L.ehIdWhats(ok), true, ok);
  for (const no of ['', null, undefined, '+55 00 9000-0555', 'fulano@empresa.com', 'abc@s.whatsapp.net', '1234@lid', '550090000555', 'id-externo-998877', '550090000555@s.whatsapp.net.br', 'Indisponível']) assert.equal(L.ehIdWhats(no), false, String(no));
});

test('APERFEIÇOAR painel (identificador): a LINHA do identificador é marcada pelo texto e some só ela (o telefone e o «Indisponível» ficam); volta se o texto mudar; nada de texto novo no DOM', () => {
  type Fe = { children: unknown[]; textContent: string; attrs: Record<string, string>; hasAttribute(a: string): boolean; setAttribute(a: string, v: string): void; removeAttribute(a: string): void; closest(sel: string): Fe | null; linha?: Fe };
  const no = (t: string, tel = false): Fe => { const linha: Fe = { children: [], textContent: '', attrs: {}, hasAttribute(a) { return a in this.attrs; }, setAttribute(a, v) { this.attrs[a] = v; }, removeAttribute(a) { delete this.attrs[a]; }, closest() { return null; } };
    const sp: Fe = { children: [], textContent: t, attrs: tel ? { 'data-ap-tel': '+55 00 9000-0555' } : {}, hasAttribute(a) { return a in this.attrs; }, setAttribute(a, v) { this.attrs[a] = v; }, removeAttribute(a) { delete this.attrs[a]; }, closest() { return linha; }, linha }; return sp; };
  const tel = no('+550090000555', true), id = no('550090000555@s.whatsapp.net'), indis = no('Indisponível'), outro = no('id-externo-998877'), email = no('fulano@empresa.com');
  const doc = { querySelectorAll: (sel: string) => (sel === '[data-ap-perfil] [class*="group/row"] span' ? [tel, id, indis, outro, email] : []) };
  const fn = (nome: string) => { const m = new RegExp(`function ${nome}\\([^)]*\\)\\{[^\\n]*\\}|function ${nome}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`).exec(GLUE_APERFEICOAR_JS); assert.ok(m, nome); return m![0]; };
  const roda = new Function('document', 'LAP', `${fn('apTodos')}\n${fn('apMarca')}\n${fn('apIdentificador')}\nreturn apIdentificador;`)(doc, L) as () => void;
  roda();
  const marcada = (e: Fe) => e.linha!.hasAttribute('data-ap-id');
  assert.equal(marcada(id), true, 'a linha do identificador cru é marcada'); assert.equal(marcada(tel), false, 'o telefone fica'); assert.equal(marcada(indis), false); assert.equal(marcada(outro), false, 'outro identificador fica'); assert.equal(marcada(email), false);
  assert.equal(id.textContent, '550090000555@s.whatsapp.net', 'o texto não é tocado (a linha só some por CSS)');
  id.textContent = 'id-externo-1'; roda(); assert.equal(marcada(id), false, 'texto que deixou de ser o identificador: a linha volta');
  assert.ok(GLUE_APERFEICOAR_JS.includes("'data-ap-id'") && /marcas = \[[^\]]*'data-ap-id'/.test(GLUE_APERFEICOAR_JS), 'e o «Atual» tira a marca');
});

test('APERFEIÇOAR painel (fileira de ações): cabe SEMPRE na largura do painel — grade de colunas iguais que encolhem juntas (até 72 px), rótulo com reticências, sem largura fixa de 64 px, sem rolar de lado; os botões do celular (Tarefas, Pesquisar) não voltam como quadrados em branco; a linha crua do identificador some', () => {
  const fileira = regra('[data-ap-acoes]{')[0]!;
  assert.ok(fileira.includes('display:grid') && fileira.includes('grid-auto-flow:column') && fileira.includes('grid-auto-columns:minmax(0,72px)') && fileira.includes('justify-content:center'), 'colunas iguais que encolhem');
  assert.ok(fileira.includes('max-width:100%') && fileira.includes('min-width:0') && fileira.includes('box-sizing:border-box') && !fileira.includes('nowrap'), 'nunca maior que o painel');
  const botao = regra('[data-ap-acoes] button{')[0]!;
  assert.ok(botao.includes('width:100%') && botao.includes('min-width:0') && botao.includes('max-width:100%') && botao.includes('overflow:hidden'), 'o botão acompanha a coluna');
  assert.ok(!botao.includes('width:64px') && !botao.includes('flex:0 0 64px'), 'nada de 64 px fixos (cinco deles já passavam do painel)');
  assert.ok(botao.includes('height:60px') && botao.includes('border-radius:14px') && botao.includes('var(--ap-borda)'), 'o visual dos quadradinhos aprovado segue');
  const rot = regra('[data-ap-acoes] button::after{')[0]!; assert.ok(rot.includes('text-overflow:ellipsis') && rot.includes('overflow:hidden') && rot.includes('white-space:nowrap') && rot.includes('max-width:100%'), 'rótulo com reticências');
  assert.ok(regra('[data-ap-acoes] button[data-wap-bt]{display:none')[0], 'Tarefas e Pesquisar (do celular) escondidos no computador');
  const id = regra('[data-ap-id]{')[0]!; assert.ok(id.includes('[data-ap-perfil]') && id.includes('display:none'), 'a linha do identificador some');
  // tudo escopado e sem barra invertida
  for (const l of [fileira, botao, rot, id]) { assert.ok(l.startsWith('html[data-dd-wap][data-dd-wa]'), l.slice(0, 60)); assert.ok(!l.includes('\\')); }
});

// ── o JS gerado ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('APERFEIÇOAR JS: sem as construções proibidas; só LÊ (GET) e só escreve NO CAMPO; nunca envia; escuta do documento só em par; a onda lê o áudio só com GET', () => {
  const j = LOGICA_APERFEICOAR_JS + GLUE_APERFEICOAR_JS;
  for (const proibido of ['MutationObserver', 'setInterval', 'innerHTML', 'insertAdjacentHTML', 'eval(', 'localStorage', 'XMLHttpRequest', 'sendBeacon', '`', '${']) assert.ok(!j.includes(proibido), `proibido: ${proibido}`);
  assert.ok(!/\.(post|put|patch|delete)\(/.test(j) && !/method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(j), 'nunca grava no Chatwoot');
  assert.equal((j.match(/\.get\(/g) ?? []).length, 1, 'um GET: as respostas rápidas');
  assert.ok(j.includes("'/canned_responses'") || j.includes('canned_responses'));
  assert.equal((j.match(/fetch\(/g) ?? []).length, 1, 'e um fetch: o arquivo do áudio');
  assert.ok(j.includes("fetch(src, { credentials: 'same-origin' })"));
  assert.equal((j.match(/execCommand\(/g) ?? []).length, 1);
  assert.ok(j.includes("execCommand('insertText'"), 'escreve no campo');
  assert.ok(!/submit|toggle_status|\.send\(|enviar\.click|data-testid="send"/i.test(j), 'nunca envia');
  assert.equal((j.match(/document\.addEventListener\(/g) ?? []).length, 2);
  assert.equal((j.match(/document\.removeEventListener\(/g) ?? []).length, 2);
  // a onda: no máximo 2 leituras ao mesmo tempo e o cache é limitado
  assert.ok(j.includes('apOndaFila >= 2') && j.includes('apOndaOrdem.length > 60'));
  // «Macros» SAI (decisão de 11/12/2026, no modo: SECOES_EXTRA); este módulo de aparência não esconde nem mexe nelas
  assert.ok(!j.includes("'Macros'") && !CSS_APERFEICOAR.includes('Macros'));
});

test('APERFEIÇOAR CSS menus e janelas: a animação genérica NÃO pega as peças nossas (menu «Etapa», menu dos filtros, modal da nota), que têm entrada e saída próprias', () => {
  const menu = regra('.v-popper__popper--shown .v-popper__wrapper')[0]!, janela = regra('.modal-container')[0]!;
  assert.ok(menu.includes('[role="menu"]:not([data-fe-menu]):not([data-dd-wa-etapa] > .menu)'), 'o menu Etapa (.menu dentro de [data-dd-wa-etapa]) e o dos filtros ficam de fora');
  assert.ok(janela.includes('[role="dialog"]:not(#dd-anc-modal) > div'), 'o modal da nota fica de fora (o fundo não entra com zoom e a saída tem a dela)');
  assert.ok(!/\[role="menu"\],|\[role="dialog"\] > div/.test(CSS_APERFEICOAR), 'nenhuma regra genérica sobrou sem as exceções');
  assert.ok(menu.includes('.dropdown-pane') && menu.includes('.v-popper__popper--shown'), 'os menus do Chatwoot seguem animados');
  assert.ok(janela.includes('.modal-container'), 'as janelas do Chatwoot seguem animadas');
});

test('APERFEIÇOAR lista vazia: UMA frase conforme o filtro («Ninguém esperando atendimento agora.»), sem «aba», «grupo» nem «caixa de entrada»', () => {
  const LL = L as unknown as { fraseVazia(id: string, soMinhas?: boolean): string };
  assert.equal(LL.fraseVazia('esp'), 'Ninguém esperando atendimento agora.');
  assert.equal(LL.fraseVazia('ag'), 'Nenhuma consulta marcada.'); assert.equal(LL.fraseVazia('resg'), 'Nenhum paciente no resgate agora.'); assert.equal(LL.fraseVazia('ret'), 'Ninguém para retomar hoje.');
  assert.equal(LL.fraseVazia('arq'), 'Nenhuma conversa arquivada. Aqui ficam as conversas já fechadas.'); assert.equal(LL.fraseVazia('falta'), 'Nenhuma conversa com dado faltando.'); assert.equal(LL.fraseVazia('nl'), 'Nenhuma mensagem por ler.'); assert.equal(LL.fraseVazia('etapa'), 'Nenhuma conversa nesta etapa.');
  assert.equal(LL.fraseVazia('tudo'), 'Nenhuma conversa por aqui ainda.'); assert.equal(LL.fraseVazia('qualquer-coisa'), 'Nenhuma conversa por aqui ainda.', 'filtro desconhecido cai na frase de «Tudo»');
  assert.match(LL.fraseVazia('tudo', true), /Em «Minhas» você pode trocar para «Todos»/); assert.equal(LL.fraseVazia('esp', true), 'Ninguém esperando atendimento agora.', 'só «Tudo» em «Minhas» fala de «Todas»');
  for (const id of ['esp', 'nl', 'ag', 'resg', 'ret', 'falta', 'arq', 'etapa', 'tudo']) assert.ok(!/aba|grupo|caixa|cliente/i.test(LL.fraseVazia(id)), id);
  assert.ok(!CSS_APERFEICOAR.includes('Troque a aba'), 'a 2ª frase («Troque a aba ou o filtro acima») saiu do CSS');
  assert.match(CSS_APERFEICOAR, /\[data-ap-lista-vazia\] \[data-ap-tela-vazia\] > span:first-of-type\{visibility:hidden(!important)?\}/, 'a frase da direita («Oh oh!») some enquanto a da esquerda existe');
});
