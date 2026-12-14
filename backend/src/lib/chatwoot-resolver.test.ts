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
// Renovado de propósito (feat/crm-ux-2, 08/12): o comentário «⚡ Mensagens prontas» virou «Respostas prontas» (−2 caracteres); o resto do arquivo é o mesmo.
// Renovado de propósito (feat/trava-etapa-guarda, 14/12, 2ª e 3ª rodadas: a janela mostra/esconde «Ligações feitas» na hora, ao trocar o motivo): a janela «Antes de resolver» passou a aplicar a exigência da etapa escolhida (chatwoot-etapa-exige.ts, a fonte única: a regra entra no JS e a janela ganha os campos que a etapa nova pede). Só isso mudou.
const DE_MAIN: Array<[Record<string, string>, number, string]> = [
  [{}, 45340, '40ed68ae27d5f61990327b628b4ab4f610a8fe58e0f87bd0f1c9772630b6c6b1'],
  [{ CHATWOOT_RESOLVER_OBRIGATORIO: '0' }, 45341, '41ee446e57589a16ef32e3bac6201e750e9d9df68cc76c39275e185a15ca46ef'],
  [{ CHATWOOT_ATALHOS: '0' }, 45341, '6375f6ffea83afd40d34572f99fd1d1a3e423facf1e2f97bfff3d863b4bdbc27'],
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

test('JANELA «Antes de resolver»: aplica a exigência da etapa ESCOLHIDA pela fonte única (só quando a janela muda a etapa) e mostra os campos que a etapa nova pede', async () => {
  const { LOGICA_EXIGE_JS, camposQueFaltam } = await import('./chatwoot-etapa-exige.js');
  const js = assistenteJs({}).split('__AGENTE__').join(JSON.stringify('https://agente.exemplo.test'));
  assert.ok(js.includes(LOGICA_EXIGE_JS), 'a regra é a da fonte, inteira, sem cópia');
  assert.doesNotThrow(() => new Function(js));
  // a função da janela, executada de verdade com a regra injetada
  const f = /function faltandoDaEtapa\(atual, novos, defs\)\{[\s\S]*?\n  \}/.exec(js)![0];
  const fn = new Function(`var LEX = (function(){ ${LOGICA_EXIGE_JS} return { faltam: faltam }; })(); ${f}; return faltandoDaEtapa;`)() as (a: unknown, n: unknown, d: unknown) => string[];
  const defs = Object.fromEntries(['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou', 'motivo_nao_agendamento', 'ligacoes', 'valor_fechado', 'programa'].map((k) => [k, {}]));
  assert.deepEqual(fn({ etapa: 'Resgate' }, { etapa: 'Agendado' }, defs), ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'], 'Agendado pede os 4 campos, não só motivo/valor');
  assert.deepEqual(fn({ etapa: 'Resgate' }, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' }, defs), ['ligacoes']);
  assert.deepEqual(fn({ etapa: 'Resgate' }, { etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' }, defs), [], 'motivo de exceção dispensa as ligações');
  assert.deepEqual(fn({ etapa: 'Resgate' }, { etapa: 'Fechou', valor_fechado: 900 }, defs), ['programa']);
  assert.deepEqual(fn({ etapa: 'Agendado' }, { etapa: 'Agendado' }, defs), [], 'resolver sem mudar a etapa não é entrar em etapa nenhuma');
  assert.deepEqual(fn({ etapa: 'Resgate' }, { etapa: 'Agendado' }, {}), [], 'campo que a conta não tem não é exigido');
  for (const [at, no] of [[{ etapa: 'Resgate' }, { etapa: 'Agendado' }], [{ etapa: 'Resgate' }, { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 2 }]] as const) assert.deepEqual(fn(at, no, defs), camposQueFaltam(no.etapa, { ...at, ...no }, () => true), 'janela = servidor');
  assert.ok(js.includes('extrasDaEtapa(atual, etapa.value'), 'os campos que a etapa nova pede aparecem na janela');
  assert.ok(js.includes('var daEtapa = falta.length ? [] : faltandoDaEtapa(atual, novos, defs);') && js.includes("if (daEtapa.length) { erro.textContent = 'Para mudar para ' + novos.etapa + ' preencha: '"), 'o botão «Salvar e resolver» barra quando a etapa nova exige o que falta');
  assert.ok(js.includes("Object.keys(extras).forEach(function(k){ var v = extras[k].value;"), 'os campos extras entram no que é gravado (no mesmo POST)');
  const novo = js.slice(js.indexOf('var LEX'), js.indexOf('function botaoResolver')) + js.slice(js.indexOf('var extras'), js.indexOf('var bs = document.createElement'));
  assert.equal((novo.match(/innerHTML/g) ?? []).length, 0, 'o código novo da janela não usa innerHTML');
});

test('JANELA «Antes de resolver»: «Ligações feitas» aparece e some NA HORA ao trocar o motivo (motivo de «sem quem ligar» tira o campo), sem perder o que a pessoa já digitou nos outros campos', async () => {
  const { LOGICA_EXIGE_JS } = await import('./chatwoot-etapa-exige.js');
  const js = assistenteJs({}).split('__AGENTE__').join(JSON.stringify('https://agente.exemplo.test'));
  const f = /function extrasDaEtapa\(atual, etapaEscolhida, motivoEscolhido, defs\)\{[\s\S]*?\n  \}/.exec(js)![0];
  const fn = new Function(`var LEX = (function(){ ${LOGICA_EXIGE_JS} return { exigidos: exigidos }; })(); ${f}; return extrasDaEtapa;`)() as (a: unknown, e: string, m: string, d: unknown) => string[];
  const defs = Object.fromEntries(['motivo_nao_agendamento', 'ligacoes', 'valor_fechado', 'programa', 'data_consulta'].map((k) => [k, {}]));
  const atual = { etapa: 'Resgate' };
  assert.deepEqual(fn(atual, 'Perdido', '', defs), ['ligacoes'], 'sem motivo escolhido ainda: as ligações são pedidas');
  assert.deepEqual(fn(atual, 'Perdido', 'Sem interesse', defs), ['ligacoes'], 'motivo comum: continuam pedidas');
  for (const m of ['Não perturbar', 'Currículo', 'Informação para terceiro', 'Cancelamento de tratamento']) assert.deepEqual(fn(atual, 'Perdido', m, defs), [], `${m}: sem ligações`);
  assert.deepEqual(fn(atual, 'Fechou', '', defs), ['programa'], 'o valor é um campo que a janela já tem: não entra nos extras');
  assert.deepEqual(fn({ etapa: 'Perdido' }, 'Perdido', 'Sem interesse', defs), [], 'etapa que não muda: nenhum extra');
  assert.deepEqual(fn(atual, 'Perdido', 'Sem interesse', {}), [], 'conta sem o campo: não é pedido');
  // a janela refaz a lista quando o MOTIVO muda (antes só ao abrir e ao trocar a etapa), reaproveitando o campo que já existe
  assert.ok(js.includes('etapa.onchange = mostrar; motivo.onchange = mostrar; mostrar();'), 'trocar o motivo chama mostrar()');
  assert.ok(js.includes("if (ks.indexOf(k) < 0) { caixaExtras.removeChild(rotulosExtras[k]);") && js.includes('if (!extras[k]) { var el = campoExtra(k);'), 'sai o que deixou de ser pedido e só nasce o que ainda não existe');
});
