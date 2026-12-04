/**
 * Pausar a Sofia na clínica TODA, fácil para quem não é técnica (04/12/2026): o item do menu tem nome que a recepção entende, a faixa da
 * conversa leva a administradora/gerente até a tela da pausa geral, e essa tela diz o que acontece, até quando (no máximo 7 dias, volta
 * sozinha) e como religar — e pergunta antes de pausar. Sem jargão em nenhum desses textos.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { paginaDoAgente, paginaDoAgenteKommo } = await import('../lib/agente-pagina.js');
const { montarMenuJs } = await import('./funil.controller.js');
const { botaoPausarJs } = await import('../lib/chatwoot-botao-pausar.js');
const { gestoraDaConta } = await import('./assistente.controller.js');
const { criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');

const CW = 'https://atendimento.exemplo.test';

function scriptDe(html: string): string {
  const i = html.lastIndexOf('<script>');
  const f = html.lastIndexOf('</script>');
  assert.ok(i > 0 && f > i, 'tem script');
  return html.slice(i + '<script>'.length, f);
}

// palavras que a recepção não entende (ou que não são verdade para ela). \b não vale com acento («botão» casaria «bot»): por isso as letras são checadas com \p{L}
const JARGAO: Array<[RegExp, string]> = [
  [/(?<![\p{L}])IA(?![\p{L}])/u, 'IA'],
  [/(?<![\p{L}])bots?(?![\p{L}])/iu, 'bot'],
  [/etiqueta/i, 'etiqueta'],
  [/webhook/i, 'webhook'],
  [/servidor/i, 'servidor'],
  [/rob[ôo]/i, 'robô'],
  [/D-2/, 'D-2'],
  [/(?<![\p{L}])API(?![\p{L}])/u, 'API'],
  [/\b[45]\d\d\b/, 'código de erro'],
  [/\bslug\b/i, 'slug'],
  [/\bcache\b/i, 'cache'],
];
const semJargao = (textos: string[], onde: string) => {
  for (const t of textos) for (const [re, nome] of JARGAO) assert.ok(!re.test(t), `${onde}: jargão «${nome}» em «${t}»`);
};
// os textos que a pessoa lê: literais entre aspas simples que parecem frase (maiúscula, acento ou pontuação), não nomes de classe nem de rota
const literais = (js: string) => [...js.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]!).filter((x) => /[A-ZÀ-Ú«»?.,:!…]/.test(x) && / /.test(x) && !x.startsWith('/') && !x.includes('{') && !x.includes('<'));

test('menu: o item que abre a tela da Sofia se chama «Cuidar da Sofia», sem mudar a marca nem o endereço (o que o resto do código usa)', () => {
  const js = montarMenuJs('https://agente.exemplo.test');
  assert.ok(js.includes("{ id: 'ia', marca: 'data-ia-menu', nome: 'Cuidar da Sofia', hash: '#agente', param: '', url: '/funil/agente' }"));
  assert.ok(!js.includes("nome: 'Agente'"));
  assert.doesNotThrow(() => new Function(js));
});

test('a tela, no CRM, se chama «Cuidar da Sofia» (igual ao menu); no Kommo segue «Agente»', () => {
  const crm = scriptDe(paginaDoAgente(CW));
  assert.ok(crm.includes("if (!KM) { $('titulo').textContent = 'Cuidar da Sofia'; document.title = 'Cuidar da Sofia'; }"));
  assert.ok(paginaDoAgenteKommo('doutor-hernia-caxias').includes('<h1 id="titulo">Agente</h1>'), 'o título do Kommo não mudou');
});

test('janela da pausa geral: diz o que acontece, até quando (no máximo 7 dias, volta sozinha) e como religar', () => {
  const html = paginaDoAgente(CW);
  const js = scriptDe(html);
  assert.ok(html.includes('<h3 id="jpTitulo">Pausar a Sofia na clínica toda</h3>'));
  assert.ok(js.includes("'O que acontece: '") && js.includes("'nenhum paciente de ' + U.nome + ' recebe resposta da Sofia. A equipe atende tudo.'"));
  assert.ok(js.includes("'Até quando: '") && js.includes("'você escolhe, no máximo 7 dias. Na hora marcada a Sofia volta sozinha.'"));
  assert.ok(js.includes("'Como religar antes: '") && js.includes('no botão «Religar a Sofia» (só administradora ou gerente).'));
  // as opções chegam a 7 dias e nunca passam: 167 h cabe no limite do servidor (168 h) mesmo com o relógio do computador adiantado
  assert.ok(html.includes('<option value="72">Por 3 dias</option>') && html.includes('<option value="167">Por 7 dias (o máximo)</option>'));
  assert.ok(js.includes('7 * 86400000') && js.includes('A pausa pode durar no máximo 7 dias.'), 'o dia e a hora escolhidos também respeitam o limite');
});

test('pausar a clínica toda pede confirmação: o 1º botão só confere e mostra a consequência; só «Sim, pausar a clínica toda» grava', () => {
  const html = paginaDoAgente(CW);
  const js = scriptDe(html);
  for (const id of ['jpConfirma', 'jpConfirmar', 'jpResumo', 'jpVoltar', 'jpSim']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('id="jpConfirma" type="button">Continuar</button>') && html.includes('id="jpSim" type="button">Sim, pausar a clínica toda</button>') && html.includes('id="jpVoltar" type="button">Voltar</button>'));
  const iPrimeiro = js.indexOf("$('jpConfirma').addEventListener('click'");
  const iSim = js.indexOf("$('jpSim').addEventListener('click'");
  assert.ok(iPrimeiro > 0 && iSim > iPrimeiro);
  const primeiro = js.slice(iPrimeiro, js.indexOf("$('jpVoltar')", iPrimeiro));
  assert.ok(!primeiro.includes('api('), 'o primeiro clique não chama o servidor');
  assert.ok(primeiro.includes('Pausar a Sofia na clínica toda? Nenhum paciente de ') && primeiro.includes('vai receber resposta da Sofia até ') && primeiro.includes('e a equipe atende tudo.'), 'a pergunta diz a consequência');
  assert.equal((js.match(/api\('POST', '\/api\/public\/agente\/pausa',/g) ?? []).length, 1, 'um único POST de pausar');
  assert.ok(js.indexOf("api('POST', '/api/public/agente/pausa',") > iSim, 'o POST está no «Sim»');
  assert.ok(js.includes('U.slug !== p.slug'), 'se a pessoa trocou de unidade no meio, não grava');
  assert.ok(js.includes("some('jpErro'); voltarDaConfirmacao();"), 'abrir a janela de novo começa do zero (campos livres, sem pergunta)');
  assert.ok(js.includes("['jpQuanto', 'jpAte', 'jpMotivo'].forEach(function(id){ $(id).disabled = travar; })") && js.includes('travarCampos(true); $(\'jpConfirma\').hidden = true;'), 'com a pergunta na tela os campos ficam travados: o resumo é o que será gravado');
  assert.ok(js.includes("e.dados && e.dados.error ? e.message : 'Não consegui pausar agora. Tente de novo ou chame o suporte.'"), 'a mensagem em português do servidor (ex.: máximo de 7 dias, só administradora) aparece; sem ela, o texto padrão');
  assert.ok(js.includes('confirmar: true') && js.includes('motivo.length < 3'), 'o servidor ainda exige a confirmação e o motivo');
});

test('a faixa da tela: pausada = «nenhum paciente recebe resposta… a equipe atende tudo»; ativa = botão «Pausar a Sofia na clínica toda» só para quem pode', () => {
  const js = scriptDe(paginaDoAgente(CW));
  assert.ok(js.includes("'A Sofia está pausada na clínica toda: nenhum paciente recebe resposta dela até ' + horaDaPausa(PAUSA.ate) + '. A equipe atende tudo.'"));
  assert.ok(js.includes("'Pausar a Sofia na clínica toda'") && js.includes("'Religar a Sofia'"));
  assert.ok(js.includes('if (PAUSA.podeMudar) txt.appendChild(') && js.includes('em no máximo 7 dias.'));
  assert.ok(js.includes('Só a administradora ou a gerente religa.'));
});

test('nenhum jargão nos textos da pausa geral (faixa, janela, confirmação, lembretes)', () => {
  const html = paginaDoAgente(CW);
  const js = scriptDe(html);
  const bloco = js.slice(js.indexOf('var PAUSA = null'), js.indexOf('// ── PAUSADAS ──'));
  const textos = literais(bloco);
  assert.ok(textos.length > 15, `achou os textos (${textos.length})`);
  semJargao(textos, 'script da pausa');
  const dlg = html.slice(html.indexOf('<dialog class="janela estreita" id="dlgPausa"'), html.indexOf('</dialog>', html.indexOf('id="dlgPausa"')));
  const nos = dlg.replace(/<[^>]*>/g, '|').split('|').map((x) => x.trim()).filter((x) => x.length > 2);
  assert.ok(nos.length > 10, 'achou os textos da janela');
  semJargao(nos, 'janela da pausa');
  // o aviso dos lembretes (a frase que aparece na faixa e na janela) em todas as combinações
  const fonteFrase = /function fraseLembretes\(p\)\{[\s\S]*?\n  \}/.exec(js)?.[0];
  assert.ok(fonteFrase);
  const frase = new Function(`${fonteFrase}; return fraseLembretes;`)() as (p: unknown) => string;
  const frases: string[] = [];
  for (const v of [true, false]) for (const r of [true, false]) for (const d of [true, false]) frases.push(frase({ lembretes: { vesperaServidor: v, vesperaRoboKommo: r, d2Servidor: d } }));
  semJargao(frases, 'frase dos lembretes');
});

test('faixa da conversa: o atalho «Pausar a Sofia na clínica toda» só aparece para administradora/gerente (o servidor diz) e abre o item do menu', () => {
  const js = botaoPausarJs(JSON.stringify('https://agente.exemplo.test'), {});
  assert.doesNotThrow(() => new Function(js));
  assert.ok(js.includes("est.gestora = !!(j && j.gestora)") && js.includes('est.gestora = !!j.gestora'), 'lê `gestora` do GET e do POST');
  assert.ok(js.includes("var comAtalho = est.gestora && !est.confirmando && !(est.calada && est.calada.motivo === 'pausa-da-clinica') && !!document.querySelector('[data-ia-menu]');"), 'só gestora, só fora da pergunta, só se o item do menu existe e a clínica ainda não está pausada');
  assert.ok(js.includes("'Pausar a Sofia na clínica toda'") && js.includes('if (comAtalho) t.appendChild(botao('));
  assert.ok(js.includes("document.querySelector('[data-ia-menu] a') || document.querySelector('[data-ia-menu]'); if (it) it.click();"), 'abre pelo próprio item do menu (a tela e a sessão são as de sempre)');
  assert.equal((js.match(/method: 'POST'/g) ?? []).length, 1, 'o atalho não grava nada: continua um único POST (o da conversa)');
  semJargao(literais(js), 'faixa da conversa');
});

test('quem é «gestora»: administradora sempre; atendente só se o e-mail está em CHATWOOT_GESTORES e a conta é a do ambiente', () => {
  const salvo = { t: process.env.CHATWOOT_API_TOKEN, c: process.env.CHATWOOT_CONTA_ID };
  process.env.CHATWOOT_API_TOKEN = 'token-de-teste-123';
  process.env.CHATWOOT_CONTA_ID = '1';
  try {
    const doAmbiente = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 't' });
    const deOutra = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 9, token: 't' });
    assert.equal(gestoraDaConta({ papel: 'administrator', email: null, c: doAmbiente }, {}), true);
    assert.equal(gestoraDaConta({ papel: 'administrator', email: null, c: deOutra }, {}), true);
    assert.equal(gestoraDaConta({ papel: 'agent', email: 'a@exemplo.test', c: doAmbiente }, {}), false, 'recepcionista comum não vê');
    assert.equal(gestoraDaConta({ papel: 'agent', email: null, c: doAmbiente }, { CHATWOOT_GESTORES: 'a@exemplo.test' }), false, 'sem e-mail do login, não vale');
    assert.equal(gestoraDaConta({ papel: 'agent', email: 'A@Exemplo.test', c: doAmbiente }, { CHATWOOT_GESTORES: 'a@exemplo.test' }), true, 'gerente da lista');
    assert.equal(gestoraDaConta({ papel: 'agent', email: 'a@exemplo.test', c: deOutra }, { CHATWOOT_GESTORES: 'a@exemplo.test' }), false, 'a lista global só vale na conta do ambiente');
  } finally {
    if (salvo.t === undefined) delete process.env.CHATWOOT_API_TOKEN;
    else process.env.CHATWOOT_API_TOKEN = salvo.t;
    if (salvo.c === undefined) delete process.env.CHATWOOT_CONTA_ID;
    else process.env.CHATWOOT_CONTA_ID = salvo.c;
  }
});
