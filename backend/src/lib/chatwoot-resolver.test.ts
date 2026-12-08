/**
 * Campos obrigatórios ao resolver: a regra (igual à da janela do menu), a etiqueta falta-etapa (pôr ao resolver sem os campos,
 * tirar quando completar), histórico fora, interruptor, e a janela do menu (parseia, só o botão «Resolver», deixa resolver na falha).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { aplicarResolucao, camposFaltandoAoResolver, eventoDeResolucao, ETIQUETA_FALTA } = await import('./chatwoot-resolver.js');
const { assistenteJs } = await import('./chatwoot-assistente-ui.js');

const CAIXAS = { 3: 'doutor-hernia-parauapebas' } as const;
const conv = (o: { status?: string; attrs?: Record<string, unknown>; labels?: string[]; event?: string; inbox?: number } = {}) => ({
  event: o.event ?? 'conversation_status_changed',
  id: 500,
  inbox_id: o.inbox ?? 3,
  status: o.status ?? 'resolved',
  labels: o.labels ?? [],
  custom_attributes: o.attrs ?? {},
});

test('«nao-paciente»: resolver NÃO cobra campo (a pessoa nunca foi lead), e sem a etiqueta cobra como sempre', () => {
  const semCampos = { status: 'resolved', attrs: {} };
  assert.equal(eventoDeResolucao(conv(semCampos), CAIXAS)!.acao, 'por', 'controle: sem a etiqueta a falta é cobrada');
  for (const labels of [['nao-paciente'], ['nao-paciente', 'equipe']]) {
    assert.equal(eventoDeResolucao(conv({ ...semCampos, labels }), CAIXAS)!.acao, null, labels.join());
    // «Perdido» sem motivo (a equipe não tem o motivo na conta) também passa
    assert.equal(eventoDeResolucao(conv({ status: 'resolved', attrs: { etapa: 'Perdido' }, labels }), CAIXAS)!.acao, null);
  }
  // já tinha a falta-etapa e depois virou não-paciente: a etiqueta de falta sai sozinha
  assert.equal(eventoDeResolucao(conv({ ...semCampos, labels: ['falta-etapa', 'nao-paciente'] }), CAIXAS)!.acao, 'tirar');
});

test('regra: etapa sempre; Perdido pede motivo; Fechou pede valor > 0', () => {
  assert.deepEqual(camposFaltandoAoResolver({}), ['etapa']);
  assert.deepEqual(camposFaltandoAoResolver({ etapa: 'Agendado' }), []);
  assert.deepEqual(camposFaltandoAoResolver({ etapa: 'Perdido' }), ['motivo_nao_agendamento']);
  assert.deepEqual(camposFaltandoAoResolver({ etapa: 'Perdido', motivo_nao_agendamento: 'Não interagiu' }), []);
  assert.deepEqual(camposFaltandoAoResolver({ etapa: 'Fechou', valor_fechado: 0 }), ['valor_fechado']);
  assert.deepEqual(camposFaltandoAoResolver({ etapa: 'Fechou', valor_fechado: '4200' }), []);
  assert.deepEqual(camposFaltandoAoResolver(null), ['etapa']);
});

test('evento: resolvida sem etapa → pôr; completou depois → tirar; aberta sem etapa → nada; histórico e caixa de fora → null', () => {
  assert.equal(eventoDeResolucao(conv(), CAIXAS)?.acao, 'por');
  assert.equal(eventoDeResolucao(conv({ labels: [ETIQUETA_FALTA] }), CAIXAS)?.acao, null, 'já tem a etiqueta');
  assert.equal(eventoDeResolucao(conv({ event: 'conversation_updated', labels: [ETIQUETA_FALTA], attrs: { etapa: 'Agendado' } }), CAIXAS)?.acao, 'tirar');
  assert.equal(eventoDeResolucao(conv({ status: 'open' }), CAIXAS)?.acao, null, 'conversa aberta sem etapa não é problema');
  assert.equal(eventoDeResolucao(conv({ labels: ['historico'] }), CAIXAS), null);
  assert.equal(eventoDeResolucao(conv({ inbox: 9 }), CAIXAS), null);
  assert.equal(eventoDeResolucao(conv({ event: 'message_created' }), CAIXAS), null);
  const { labels: _sem, ...semEtiquetas } = conv();
  assert.equal(eventoDeResolucao(semEtiquetas, CAIXAS), null, 'sem a lista de etiquetas no aviso: não mexe (não apaga as outras)');
});

test('evento: conversa da KOMMO importada — em silêncio enquanto ninguém mexeu; o paciente que voltou e foi resolvido sem etapa recebe a etiqueta como qualquer um', () => {
  const importadoEm = 1_790_000_000;
  const kommo = { kommo_lead_id: 9001, kommo_importado_em: importadoEm };
  const base = { ...conv({ labels: ['historico'] }), additional_attributes: kommo };
  assert.equal(eventoDeResolucao({ ...base, last_activity_at: importadoEm - 86_400 }, CAIXAS), null, 'ninguém mexeu: histórico fora');
  assert.equal(eventoDeResolucao({ ...base, last_activity_at: importadoEm + 600 }, CAIXAS)?.acao, 'por', 'o paciente voltou e a equipe resolveu sem etapa: pede a etapa');
  assert.equal(eventoDeResolucao({ ...conv({ labels: ['historico'] }), additional_attributes: {}, last_activity_at: importadoEm + 600 }, CAIXAS), null, 'histórico que não é da Kommo: vale o rótulo');
});

test('aplicar: manda a lista COMPLETA de etiquetas; interruptor desliga; falha não lança', async () => {
  const chamadas: Array<[number, string[]]> = [];
  const p = { etiquetas: async (c: number, l: string[]) => { chamadas.push([c, l]); } };
  assert.equal(await aplicarResolucao(eventoDeResolucao(conv({ labels: ['quente'] }), CAIXAS)!, p, {}), 'pos');
  assert.deepEqual(chamadas[0], [500, ['quente', ETIQUETA_FALTA]]);
  assert.equal(await aplicarResolucao(eventoDeResolucao(conv({ event: 'conversation_updated', labels: ['quente', ETIQUETA_FALTA], attrs: { etapa: 'Perdido', motivo_nao_agendamento: 'X' } }), CAIXAS)!, p, {}), 'tirou');
  assert.deepEqual(chamadas[1], [500, ['quente']]);
  assert.equal(await aplicarResolucao(eventoDeResolucao(conv(), CAIXAS)!, p, { CHATWOOT_RESOLVER_OBRIGATORIO: '0' }), 'nada');
  assert.equal(chamadas.length, 2);
  assert.equal(await aplicarResolucao(eventoDeResolucao(conv(), CAIXAS)!, { etiquetas: async () => { throw new Error('fora'); } }, {}), 'nada');
});

test('janela do menu: parseia, mesma regra, só o botão «Resolver», deixa resolver se falhar, interruptor', () => {
  const js = assistenteJs({}).split('__AGENTE__').join(JSON.stringify('https://agente.exemplo.test'));
  assert.doesNotThrow(() => new Function(js));
  assert.ok(js.includes('var OBRIGATORIOS = true;'));
  assert.ok(assistenteJs({ CHATWOOT_RESOLVER_OBRIGATORIO: '0' }).includes('var OBRIGATORIOS = false;'));
  const ini = js.indexOf('var OBRIGATORIOS');
  const bloco = js.slice(ini, js.indexOf("window.addEventListener('message'", ini));
  assert.ok(bloco.includes("closest('.resolve-actions button')") && bloco.includes('ROTULO_RESOLVER.test'), 'só o botão Resolver do topo da conversa');
  assert.ok(bloco.includes(".catch(function(){ liberarResolver(); })"), 'falhou ler: deixa resolver');
  assert.ok(bloco.includes("etapa === 'Perdido' && !String(a.motivo_nao_agendamento") && bloco.includes("etapa === 'Fechou' && !(Number(a.valor_fechado) > 0)"), 'mesma regra do servidor');
  assert.ok(bloco.includes("Object.assign({}, base, novos)"), 'manda TODOS os atributos (o Chatwoot troca o conjunto inteiro)');
  assert.equal((bloco.match(/innerHTML/g) ?? []).length, 0);
});

// O JavaScript que a MAIN de ed0aa089 entrega (assistenteJs com o __AGENTE__ ainda no lugar), por variável: tamanho e SHA-256 medidos no código de main.
// Sem a variável nova, o menu.js tem de sair BYTE A BYTE igual: é o que diz que Parauapebas não mudou. Se alguém mexer DE PROPÓSITO no JS da assistente,
// estes números mudam junto (o teste diz qual).
// Renovado de propósito (feat/crm-pausar-clinica, 04/12): «Vai para Agente › Para revisar» virou «Vai para Cuidar da Sofia › Para revisar» e «Aparece em Agente › Para revisar» virou «Aparece em Cuidar da Sofia › Para revisar» (o item do menu mudou de nome); só esses dois textos mudaram (+9 bytes cada).
const DE_MAIN: Array<[Record<string, string>, number, string]> = [
  [{}, 37059, '8a25dc585046c24ec4c58f284949ef871b050e604c0f8ae0d9d6abf0e6344104'],
  [{ CHATWOOT_RESOLVER_OBRIGATORIO: '0' }, 37060, '0f2b7ea3661cb933725a7447eee3977d7bfe3f19f3074668f87cb3d10268541f'],
  [{ CHATWOOT_ATALHOS: '0' }, 37060, 'a5e6d5330f3fc03a03dc4822ff06267eac799b87abe51cdf6725e4ca8f60c6de'],
];

test('SEM «lembrete» o JS da janela sai BYTE A BYTE igual ao de main (tamanho e SHA-256); «1» e variável ausente idênticos', async () => {
  const { createHash } = await import('node:crypto');
  for (const [env, tamanho, sha] of DE_MAIN) {
    const js = assistenteJs(env);
    assert.equal(js.length, tamanho, `tamanho de ${JSON.stringify(env)} mudou: ${js.length} (main: ${tamanho})`);
    assert.equal(createHash('sha256').update(js).digest('hex'), sha, `o JS de ${JSON.stringify(env)} não é o de main`);
  }
  assert.equal(assistenteJs({ CHATWOOT_RESOLVER_OBRIGATORIO: '1' }), assistenteJs({}));
  for (const v of ['lembrete ', 'lembretes', 'soft']) assert.equal(assistenteJs({ CHATWOOT_RESOLVER_OBRIGATORIO: v }).includes('Resolver sem preencher'), v === 'lembrete ', v);
  const off = assistenteJs({});
  assert.ok(!off.includes('LEMBRETE') && !off.includes('__LEMBRETE') && !off.includes('Resolver sem preencher') && !off.includes('flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:4px'), 'nada do modo lembrete vaza para o JS padrão');
});

test('modo lembrete (=lembrete, maiúsculas e espaço tolerados): a janela ganha «Resolver sem preencher» que libera e some enquanto salva; o resto é o JS de sempre', () => {
  const lembrete = assistenteJs({ CHATWOOT_RESOLVER_OBRIGATORIO: 'lembrete' });
  for (const v of ['Lembrete', ' LEMBRETE ']) assert.equal(assistenteJs({ CHATWOOT_RESOLVER_OBRIGATORIO: v }), lembrete, `«${v}» também vale`);
  const base = assistenteJs({});
  assert.ok(lembrete.length > base.length);
  assert.ok(lembrete.includes('var OBRIGATORIOS = true;'), 'continua pedindo os campos');
  const js = lembrete.split('__AGENTE__').join(JSON.stringify('https://agente.exemplo.test'));
  assert.doesNotThrow(() => new Function(js));
  // tirando só o que o modo acrescenta, volta exatamente ao JS padrão
  const volta = lembrete
    .replace('display:flex;flex-wrap:wrap;justify-content', 'display:flex;justify-content')
    .replace(/\{\n      var pular = [\s\S]*?bs\.appendChild\(pular\);\n    \}\n    /, '')
    .replace(' pular.disabled = true;', '')
    .replace(' pular.disabled = false;', '');
  assert.equal(volta, base, 'o lembrete só ACRESCENTA: o botão, o flex-wrap e o travar-enquanto-salva');
  const ini = lembrete.indexOf("var pular = document.createElement('button')");
  const bloco = lembrete.slice(ini, lembrete.indexOf('cancelar.onclick', ini));
  assert.ok(bloco.includes("'Resolver sem preencher'"), 'o botão de pular existe');
  assert.ok(bloco.includes('pular.onclick = function(){ fecharJanelaResolver(); liberarResolver(); };'), 'pular fecha a janela e resolve de verdade');
  assert.equal((bloco.match(/innerHTML/g) ?? []).length, 0);
  // enquanto «Salvando…» o pular fica desabilitado, e volta se o salvar falhar
  assert.ok(lembrete.includes("ok.disabled = true; pular.disabled = true; ok.textContent = 'Salvando…'"));
  assert.ok(lembrete.includes("ok.disabled = false; pular.disabled = false; ok.textContent = 'Salvar e resolver'"));
});

test('modo lembrete: o servidor continua pondo a etiqueta falta-etapa (é o lembrete); só «0» desliga', async () => {
  const chamadas: Array<[number, string[]]> = [];
  const p = { etiquetas: async (c: number, l: string[]) => { chamadas.push([c, l]); } };
  assert.equal(await aplicarResolucao(eventoDeResolucao(conv(), CAIXAS)!, p, { CHATWOOT_RESOLVER_OBRIGATORIO: 'lembrete' }), 'pos');
  assert.deepEqual(chamadas[0], [500, [ETIQUETA_FALTA]]);
});
