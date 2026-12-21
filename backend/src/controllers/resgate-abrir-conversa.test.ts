/**
 * «Abrir conversa» no cartão do Resgate (21/12/2026): a página manda o telefone do lead ao menu do CRM, o menu procura o paciente nos contatos (os 8 últimos dígitos: com ou sem o 9) com o login da
 * própria pessoa e abre a conversa mais recente (aberta primeiro); sem conversa, a página mostra «Começar conversa» (ficha do contato) e, sem cadastro, só o aviso. Só leitura. Tudo inventado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { paginaDoResgate } = await import('../lib/resgate-crm-pagina.js');
const { montarMenuJs } = await import('./funil.controller.js');

const CW = 'https://crm.exemplo.test';
const pagina = paginaDoResgate(CW);
const script = [...pagina.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).pop()!;

test('página: «Abrir conversa» só no cartão com telefone, ao lado de «Registrar» e «Histórico»; o clique pede ao menu; a resposta troca o rótulo e mostra o aviso certo', () => {
  assert.doesNotThrow(() => new vm.Script(script));
  assert.ok(!script.includes('`') && !script.includes('${') && !/\?\.|\?\?/.test(script), 'o script da página segue sem crase, ${, ?. e ?? (iPhone antigo)');
  assert.match(script, /var ab = el\('button', 'b bs bc', cv && cv\.estado === 'procurando' \? 'Procurando…' : cv && cv\.estado === 'sem' \? 'Começar conversa' : 'Abrir conversa'\)/);
  assert.ok(script.indexOf("'Registrar ligação / resultado'") < script.indexOf("'Abrir conversa'") && script.indexOf("'Abrir conversa'") < script.indexOf("'Histórico ('"), 'a ordem do cartão: Registrar, Abrir conversa, Histórico');
  assert.ok(script.includes('if (w && !(cv && cv.estado === \'sem\' && !cv.contato))'), 'sem telefone não há o que procurar; sem cadastro no CRM o botão sai (fica o aviso)');
  assert.ok(script.includes("{ event: 'funil:acha-conversa', k: k, tel: lead.t }") && script.includes("{ event: 'funil:abrir-contato', id: cvk.contato }"));
  assert.ok(script.includes("d.event === 'funil-conversa'") && script.includes("{ estado: 'sem', contato: ct }") && script.includes("{ estado: 'erro' }"));
  assert.ok(script.includes('Não achei conversa que você possa abrir. «Começar conversa» abre a ficha dele.') && script.includes('Este paciente ainda não está no CRM. Use o WhatsApp do cartão.'));
  assert.ok(script.includes("setTimeout(function(){ if (V.cv[k] && V.cv[k].estado === 'procurando')"), 'o «Procurando…» não fica preso: 20 s e vira «tente de novo»');
  assert.ok(!/postMessage\([^)]*senha|innerHTML\s*=[^;]*d\.k/.test(script), 'nada vindo do menu entra por innerHTML');
  assert.ok(pagina.includes('.cvaviso{') && pagina.includes('.bc::before{content:"💬 "}'));
});

// o ajudante do menu: o trecho do menu.js entre «chaveDoFone» e «trocarTexto», rodado com um CRM de mentira
const menu = montarMenuJs('https://agente.exemplo.test');
const trecho = menu.slice(menu.indexOf('  function chaveDoFone(t){'), menu.indexOf('  function trocarTexto(no, texto){'));

type R = { id: number | null; contato: number | null };
function achar(tel: unknown, crm: { contatos?: Array<{ id: number; phone_number: string }>; conversas?: Record<number, Array<{ id: number; status?: string; last_activity_at?: number }>>; sessao?: boolean; falha?: boolean; falhaConversas?: number[]; caminho?: string }): Promise<R> {
  const pedidos: string[] = [];
  const ctx = vm.createContext({
    sessao: () => (crm.sessao === false ? null : { token: 't', client: 'c', uid: 'u@exemplo.test' }), location: { pathname: crm.caminho ?? '/app/accounts/7/dashboard' }, Promise, Number, String, Array,
    fetch: (url: string, o: { headers: Record<string, string> }) => {
      pedidos.push(url); assert.equal(o.headers['access-token'], 't'); assert.ok(!('method' in o), 'só GET');
      if (crm.falha) return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
      const m = /contacts\/search\?q=(\d+)&page=1$/.exec(url), c = /contacts\/(\d+)\/conversations$/.exec(url);
      if (m) return Promise.resolve({ ok: true, json: () => Promise.resolve({ payload: (crm.contatos ?? []).filter((x) => x.phone_number.replace(/\D/g, '').includes(m[1]!)) }) });
      if (c && (crm.falhaConversas ?? []).includes(Number(c[1]))) return Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) });
      if (c) return Promise.resolve({ ok: true, json: () => Promise.resolve({ payload: (crm.conversas ?? {})[Number(c[1])] ?? [] }) });
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
    },
  });
  vm.runInContext(trecho, ctx);
  return (vm.runInContext('acharConversaPorTelefone', ctx) as (t: unknown) => Promise<R>)(tel).then((r) => ({ ...r }));
}
const CONTATOS = [{ id: 11, phone_number: '+5594900001111' }, { id: 12, phone_number: '+5594911112222' }];

test('menu: acha o paciente pelos 8 últimos dígitos (com ou sem o 9) e abre a conversa ABERTA mais recente; sem aberta, a mais recente', async () => {
  const conversas = { 11: [{ id: 100, status: 'resolved', last_activity_at: 900 }, { id: 101, status: 'open', last_activity_at: 100 }, { id: 102, status: 'open', last_activity_at: 500 }] };
  assert.deepEqual(await achar('5594900001111', { contatos: CONTATOS, conversas }), { id: 102, contato: 11 }, 'aberta mais recente (a resolvida, mesmo mais nova, fica atrás)');
  assert.deepEqual(await achar('(94) 0000-1111', { contatos: CONTATOS, conversas }), { id: 102, contato: 11 }, 'sem o 9 e com máscara: os 8 últimos dígitos casam');
  assert.deepEqual(await achar('94900001111', { contatos: CONTATOS, conversas: { 11: [{ id: 5, status: 'resolved', last_activity_at: 10 }, { id: 6, status: 'resolved', last_activity_at: 50 }] } }), { id: 6, contato: 11 }, 'só arquivadas: a mais recente');
});

test('menu: sem conversa devolve só o contato («Começar conversa»); sem cadastro devolve nada; telefone curto, sem sessão, fora de uma conta ou CRM com erro não abrem nada e não inventam', async () => {
  assert.deepEqual(await achar('5594911112222', { contatos: CONTATOS, conversas: {} }), { id: null, contato: 12 });
  assert.deepEqual(await achar('5594988887777', { contatos: CONTATOS }), { id: null, contato: null });
  assert.deepEqual(await achar('1234567', { contatos: CONTATOS }), { id: null, contato: null }, 'menos de 8 dígitos: nem pergunta');
  assert.deepEqual(await achar(null, { contatos: CONTATOS }), { id: null, contato: null });
  assert.deepEqual(await achar('5594900001111', { contatos: CONTATOS, caminho: '/app/dashboard' }), { id: null, contato: null }, 'fora de /app/accounts/N');
  await assert.rejects(() => achar('5594900001111', { contatos: CONTATOS, sessao: false }), /sem sessão/);
  await assert.rejects(() => achar('5594900001111', { contatos: CONTATOS, falha: true }), /http 500/);
  // um contato de outro final de telefone, devolvido pela busca por engano, não vale
  assert.deepEqual(await achar('5594900001111', { contatos: [{ id: 99, phone_number: '+5594900009999' }].concat([]) }), { id: null, contato: null });
});

test('menu: o menu só obedece ao quadro do Resgate (a própria origem e o iframe dele), abre pelo mesmo caminho do «abrir-conversa» e responde à página só quando NÃO achou', () => {
  assert.ok(menu.includes("d.event === 'funil:acha-conversa' && fr && ev.source === fr.contentWindow") && menu.includes("d.event === 'funil:abrir-contato' && fr && ev.source === fr.contentWindow"));
  assert.ok(menu.includes("pagina.postMessage({ event: 'funil-conversa', k: chave, id: null, contato: r.contato }, AGENTE)") && menu.includes("location.assign('/app/accounts/' + contaB[1] + '/conversations/' + r.id)"));
  assert.ok(menu.includes("location.assign('/app/accounts/' + contaC[1] + '/contacts/' + idc)") && menu.includes('Number.isInteger(idc) && idc > 0'), 'o id do contato é só número');
  assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(trecho), 'o ajudante só lê');
});

test('menu: leitura das conversas que FALHOU não vira «sem conversa» (nada de «Começar conversa» por engano): sem conversa achada e com falha = erro; achou conversa em outro contato = abre', async () => {
  const dois = [{ id: 11, phone_number: '+5594900001111' }, { id: 13, phone_number: '+5594300001111' }];
  await assert.rejects(() => achar('5594900001111', { contatos: CONTATOS, conversas: {}, falhaConversas: [11] }), /falhou/);
  await assert.rejects(() => achar('5594900001111', { contatos: dois, conversas: {}, falhaConversas: [11, 13] }), /falhou/);
  assert.deepEqual(await achar('5594900001111', { contatos: dois, conversas: { 13: [{ id: 77, status: 'open', last_activity_at: 5 }] }, falhaConversas: [11] }), { id: 77, contato: 11 }, 'uma leitura falhou mas a outra achou: abre a que achou');
  assert.deepEqual(await achar('5594900001111', { contatos: CONTATOS, conversas: {} }), { id: null, contato: 11 }, 'leitura boa e vazia: sem conversa de verdade');
});

test('menu: MESMO telefone = DDI+DDD e 8 finais (a regra da casa): o mesmo final em OUTRO DDD é outra pessoa; o falso CRM busca como o Chatwoot (8 dígitos em qualquer posição), então o filtro do menu é que segura', async () => {
  const conversas = { 500: [{ id: 900, status: 'open', last_activity_at: 1 }], 501: [{ id: 901, status: 'open', last_activity_at: 1 }], 502: [{ id: 902, status: 'open', last_activity_at: 1 }] };
  // lead do DDD 63; contato do DDD 94 com os MESMOS 8 finais: outra pessoa, nada abre
  assert.deepEqual(await achar('5563991234567', { contatos: [{ id: 500, phone_number: '+5594991234567' }], conversas }), { id: null, contato: null });
  // a busca do Chatwoot acha os 8 dígitos no MEIO de outro número: não vale
  assert.deepEqual(await achar('5594912345678', { contatos: [{ id: 501, phone_number: '+5512345678901' }], conversas }), { id: null, contato: null });
  // juntos: o de DDD certo é achado, o de outro DDD é ignorado mesmo vindo antes na lista
  assert.deepEqual(await achar('5563991234567', { contatos: [{ id: 500, phone_number: '+5594991234567' }, { id: 502, phone_number: '+5563991234567' }], conversas }), { id: 902, contato: 502 });
  // com ou sem o 9 e sem o 55 no lead: continua o mesmo telefone
  assert.deepEqual(await achar('63991234567', { contatos: [{ id: 502, phone_number: '+556391234567' }], conversas }), { id: 902, contato: 502 }, 'lead sem o 55 e contato sem o 9');
  assert.deepEqual(await achar('(63) 99123-4567', { contatos: [{ id: 502, phone_number: '+5563991234567' }], conversas }), { id: 902, contato: 502 });
  // sem DDD nenhum (só 8 ou 9 dígitos): não há chave, não se adivinha
  assert.deepEqual(await achar('991234567', { contatos: [{ id: 502, phone_number: '+5563991234567' }], conversas }), { id: null, contato: null });
  assert.deepEqual(await achar('91234567', { contatos: [{ id: 502, phone_number: '+5563991234567' }], conversas }), { id: null, contato: null });
});

test('menu: resposta ATRASADA depois de fechar o Resgate não muda de página nem fala com a página antiga (confere o quadro atual antes de abrir)', () => {
  assert.ok(menu.includes('if (!fr || fr.contentWindow !== pagina) return;\n        if (contaB && r.id)'), 'conferência antes de location.assign');
  assert.ok(menu.includes("function(){ if (!fr || fr.contentWindow !== pagina) return; pagina.postMessage({ event: 'funil-conversa', k: chave, erro: true }, AGENTE); }"), 'e antes da resposta de erro');
  // rodando: o quadro some (fechar() zera fr) antes da resposta
  const loc: string[] = [];
  const ctx = vm.createContext({ location: { pathname: '/app/accounts/7/dashboard', assign: (u: string) => loc.push(u) }, Promise, Number, String, Array, AGENTE: 'x', fechar: () => {}, fr: { contentWindow: 'A' }, pagina: 'A', chave: 'k', contaB: ['/app/accounts/7', '7'], acharConversaPorTelefone: () => Promise.resolve({ id: 5, contato: 1 }) });
  const codigo = menu.slice(menu.indexOf('      acharConversaPorTelefone(d.tel).then('), menu.indexOf("    else if (d && d.event === 'funil:abrir-contato'")).replace('acharConversaPorTelefone(d.tel)', 'acharConversaPorTelefone(null)').replace(/\n    }\s*$/, '');
  const roda = (frAtual: unknown) => { vm.runInContext('fr = ' + JSON.stringify(frAtual), ctx); return vm.runInContext(codigo, ctx) as Promise<void>; };
  return roda({ contentWindow: 'A' }).then(async () => { assert.deepEqual(loc, ['/app/accounts/7/conversations/5'], 'quadro igual: abre');
    loc.length = 0; await roda(null); assert.deepEqual(loc, [], 'Resgate fechado (fr nulo): não abre'); await roda({ contentWindow: 'B' }); assert.deepEqual(loc, [], 'outro quadro: não abre'); });
});

test('menu: mais de 3 contatos com o MESMO telefone: a conversa do 5º também é achada (nenhum corte que deixe de fora o contato que tem a conversa)', async () => {
  const cs = [1, 2, 3, 4, 5].map((n) => ({ id: 600 + n, phone_number: '+5563991234567' }));
  assert.deepEqual(await achar('5563991234567', { contatos: cs, conversas: { 605: [{ id: 950, status: 'open', last_activity_at: 9 }] } }), { id: 950, contato: 601 });
});
