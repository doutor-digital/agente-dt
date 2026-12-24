// O que cada etapa exige para entrar (decisão do João, 14/12/2026): a tabela, a regra das ligações de «Perdido» e a prova de que tela, filtro e servidor usam a MESMA fonte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { EXIGE_POR_ETAPA, MOTIVOS_SEM_LIGACOES, MINIMO_DE_LIGACOES, NOME_DOS_CAMPOS, LOGICA_EXIGE_JS, camposQueFaltam, etapaExige, nomeDoCampo, TIPOS_SEM_FILTRO, textoDeFalta, ramosDeFaltamDados, PAPEIS_QUE_EXIGEM } = await import('./chatwoot-etapa-exige.js');
const { PAPEIS_COMERCIAIS, PAPEIS_DO_TRATAMENTO } = await import('./chatwoot-etapas.js');
const { LOGICA_GUIA_JS } = await import('./chatwoot-aparencia-guia.js');
const { LOGICA_FILTROS_JS } = await import('./chatwoot-aparencia-filtros.js');

const tudo = () => true;
const pura = <T>(js: string): T => new Function(js)() as T;

test('a tabela é a que o João decidiu: o que cada etapa exige para ENTRAR', () => {
  assert.deepEqual(
    { ...EXIGE_POR_ETAPA },
    {
      Agendado: ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'],
      Confirmado: ['data_consulta', 'hora_consulta'],
      'Pós-consulta': ['motivo_nao_fechamento', 'retomar_em'],
      Fechou: ['valor_fechado', 'programa'],
      Frio: ['motivo_nao_agendamento'],
      Resgate: ['retomar_em'],
      'Esperando humano': ['qualificacao'],
      Perdido: ['motivo_nao_agendamento', 'ligacoes'],
    },
  );
  assert.equal(MINIMO_DE_LIGACOES, 3);
  assert.deepEqual([...MOTIVOS_SEM_LIGACOES].sort(), ['Não perturbar', 'Currículo', 'Fornecedor/propaganda', 'Clicou por engano', 'Informação para terceiro', 'Caso enviado para a franquia', 'Cancelamento de tratamento'].sort());
});

test('«Novo lead», «Sofia qualifica», «Compareceu», os papéis extras e o funil de tratamento não exigem nada', () => {
  for (const p of ['Novo lead', 'Sofia qualifica', 'Compareceu', 'Em espera', 'Conferir na franquia', 'Faltou', 'Retorno pós-tratamento', ...PAPEIS_DO_TRATAMENTO, 'etapa que ninguém conhece', 'constructor', '__proto__', 'toString']) {
    assert.equal(etapaExige(p), false, p);
    assert.deepEqual(camposQueFaltam(p, {}, tudo), [], p);
  }
  for (const p of PAPEIS_QUE_EXIGEM) assert.ok((PAPEIS_COMERCIAIS as readonly string[]).includes(p), `${p} é um papel do funil`);
  assert.deepEqual([...PAPEIS_QUE_EXIGEM].sort(), Object.keys(EXIGE_POR_ETAPA).sort());
  for (const ks of Object.values(EXIGE_POR_ETAPA)) for (const k of ks) assert.ok(NOME_DOS_CAMPOS[k], `o campo ${k} tem nome em português`);
});

test('cada etapa que exige: vazio falta, preenchido passa; texto só com espaço e «Não» (false) NÃO contam, 0 conta (menos nas ligações)', () => {
  assert.deepEqual(camposQueFaltam('Agendado', {}, tudo), ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou']);
  assert.deepEqual(camposQueFaltam('Agendado', { data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' }, tudo), []);
  assert.deepEqual(camposQueFaltam('Agendado', { data_consulta: '2026-12-20', hora_consulta: '   ', categoria_consulta: null, quem_agendou: undefined }, tudo), ['hora_consulta', 'categoria_consulta', 'quem_agendou']);
  assert.deepEqual(camposQueFaltam('Confirmado', { data_consulta: '2026-12-20' }, tudo), ['hora_consulta']);
  assert.deepEqual(camposQueFaltam('Pós-consulta', { motivo_nao_fechamento: 'Plano de saúde' }, tudo), ['retomar_em']);
  assert.deepEqual(camposQueFaltam('Fechou', { valor_fechado: 0, programa: 'Coluna' }, tudo), [], 'zero é um valor');
  assert.deepEqual(camposQueFaltam('Fechou', { valor_fechado: 1500, programa: false }, tudo), ['programa'], 'false não é dado');
  assert.deepEqual(camposQueFaltam('Frio', {}, tudo), ['motivo_nao_agendamento']);
  assert.deepEqual(camposQueFaltam('Resgate', {}, tudo), ['retomar_em']);
  assert.deepEqual(camposQueFaltam('Resgate', { retomar_em: '2026-12-20', ligacoes: 0 }, tudo), [], 'as ligações NÃO são exigidas para entrar em Resgate');
  assert.deepEqual(camposQueFaltam('Esperando humano', {}, tudo), ['qualificacao']);
  assert.deepEqual(camposQueFaltam('Esperando humano', { qualificacao: 'Morno' }, tudo), []);
  assert.deepEqual(camposQueFaltam('Agendado', null, tudo), ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'], 'sem atributos');
});

test('campo que a conta não tem definido NÃO é exigido', () => {
  assert.deepEqual(camposQueFaltam('Agendado', {}, (k) => k !== 'quem_agendou' && k !== 'hora_consulta'), ['data_consulta', 'categoria_consulta']);
  assert.deepEqual(camposQueFaltam('Esperando humano', {}, () => false), []);
  assert.deepEqual(camposQueFaltam('Perdido', {}, (k) => k !== 'ligacoes'), ['motivo_nao_agendamento'], 'conta sem «ligacoes»: só o motivo');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu' }, (k) => k !== 'ligacoes'), []);
});

test('Perdido: o motivo E pelo menos 3 ligações', () => {
  assert.deepEqual(camposQueFaltam('Perdido', {}, tudo), ['motivo_nao_agendamento', 'ligacoes']);
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu' }, tudo), ['ligacoes'], 'motivo sem ligações');
  assert.deepEqual(camposQueFaltam('Perdido', { ligacoes: 3 }, tudo), ['motivo_nao_agendamento'], 'ligações sem motivo');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: 2 }, tudo), ['ligacoes'], '2 não basta');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: 0 }, tudo), ['ligacoes'], 'zero não basta');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: 3 }, tudo), [], '3 basta');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: 7 }, tudo), []);
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: '3' }, tudo), [], 'número escrito como texto');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: 'três' }, tudo), ['ligacoes'], 'texto que não é número');
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'Não interagiu', ligacoes: '' }, tudo), ['ligacoes']);
});

test('Perdido: os 7 motivos de exceção passam só com o motivo, sem as ligações; escrita com outra caixa ou sem acento também', () => {
  for (const m of MOTIVOS_SEM_LIGACOES) {
    assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: m }, tudo), [], m);
    assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: m, ligacoes: 1 }, tudo), [], `${m} com 1 ligação`);
  }
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: 'NAO PERTURBAR' }, tudo), []);
  assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: ' curriculo ' }, tudo), []);
  // quem NÃO é exceção continua pedindo
  for (const m of ['Sem interesse', 'Plano de saúde', 'Outra cidade', 'Lead morto', 'Viajando', 'Achou caro', 'Não deu continuidade']) assert.deepEqual(camposQueFaltam('Perdido', { motivo_nao_agendamento: m }, tudo), ['ligacoes'], m);
  // a exceção só vale em Perdido
  assert.deepEqual(camposQueFaltam('Frio', { motivo_nao_agendamento: 'Não perturbar' }, tudo), []);
});

test('o texto da falta é simples e usa o nome que a pessoa lê', () => {
  assert.equal(nomeDoCampo('data_consulta'), 'Data da consulta');
  assert.equal(nomeDoCampo('campo_novo'), 'campo_novo', 'sem nome cadastrado, a própria chave');
  assert.equal(textoDeFalta('Agendado', ['data_consulta', 'hora_consulta']), 'Para mudar para Agendado, preencha: Data da consulta, Hora da consulta.');
  assert.equal(textoDeFalta('Perdido', ['ligacoes']), 'Para mudar para Perdido, preencha: Ligações feitas.');
});

test('FONTE ÚNICA: o guia, o filtro e o servidor recebem o MESMO texto da regra; nenhum deles tem uma tabela própria', () => {
  assert.ok(LOGICA_GUIA_JS.includes(LOGICA_EXIGE_JS), 'o guia leva a regra inteira');
  assert.ok(LOGICA_FILTROS_JS.includes(LOGICA_EXIGE_JS), 'o filtro leva a regra inteira');
  const guia = readFileSync(new URL('./chatwoot-aparencia-guia.ts', import.meta.url), 'utf8');
  const filtros = readFileSync(new URL('./chatwoot-aparencia-filtros.ts', import.meta.url), 'utf8');
  for (const [nome, texto] of [['guia', guia], ['filtros', filtros]] as const) {
    assert.ok(!/var REQ = \{/.test(texto), `${nome}: sem tabela de exigências escrita à mão`);
    assert.ok(!texto.includes('Não perturbar'), `${nome}: os motivos de exceção moram só na fonte`);
  }
  // a tela devolve a tabela da fonte
  const G = pura<{ REQ: Record<string, string[]>; GUIA: Record<string, { campos: Array<[string, boolean]> }>; faltaPara(e: string, real: (k: string) => unknown, tem: (k: string) => boolean): string[] }>(LOGICA_GUIA_JS);
  assert.deepEqual(JSON.parse(JSON.stringify(G.REQ)), JSON.parse(JSON.stringify(EXIGE_POR_ETAPA)));
  // o cartão da etapa atual pede (obrigatório) exatamente o que a etapa exige, na mesma ordem
  for (const [etapa, g] of Object.entries(G.GUIA)) {
    const obrigatorios = g.campos.filter((c) => !c[1]).map((c) => c[0]);
    assert.deepEqual(obrigatorios, [...(EXIGE_POR_ETAPA[etapa] ?? [])], `o cartão de ${etapa} pede o que a etapa exige`);
  }
  // servidor e tela dão a MESMA resposta para a mesma conversa
  const casos: Array<[string, Record<string, unknown>]> = [['Agendado', { data_consulta: 'x' }], ['Perdido', { motivo_nao_agendamento: 'Sem interesse', ligacoes: 2 }], ['Perdido', { motivo_nao_agendamento: 'Não perturbar' }], ['Resgate', {}], ['Esperando humano', { qualificacao: 'Frio' }]];
  for (const [e, v] of casos) assert.deepEqual(G.faltaPara(e, (k) => v[k], tudo), camposQueFaltam(e, v, tudo), `${e}: tela = servidor`);
});

test('o filtro «Faltam dados» usa a tabela da fonte: um ramo por etapa e campo, e a regra das ligações só por motivo que sobra', () => {
  const ramos = ramosDeFaltamDados(tudo, ['Não interagiu', 'Não perturbar', 'Currículo', 'Sem interesse']);
  const porEtapa = new Set(ramos.map((r) => (r[0]![1] as string[])[0]));
  assert.deepEqual([...porEtapa].sort(), Object.keys(EXIGE_POR_ETAPA).sort());
  const lig = ramos.filter((r) => r.some((c) => c[0] === 'ligacoes'));
  assert.equal(lig.length, 4, '2 motivos que sobram × (sem número, menor que 3)');
  assert.ok(lig.every((r) => !['Não perturbar', 'Currículo'].includes((r.find((c) => c[0] === 'motivo_nao_agendamento')![1] as string[])[0]!)));
  assert.deepEqual(lig.map((r) => r.at(-1)![2]), ['is_not_present', 'is_less_than', 'is_not_present', 'is_less_than']);
  assert.deepEqual(lig[1]!.at(-1), ['ligacoes', ['3'], 'is_less_than']);
});

test('MOEDA fora do filtro: o Chatwoot responde 500 a «está vazio» em campo de moeda, então o filtro não monta ramo para ele; a trava e o cartão continuam exigindo o campo', () => {
  const tipoDe = (k: string) => (k === 'valor_fechado' ? 'currency' : k === 'ligacoes' ? 'number' : k === 'data_consulta' ? 'date' : 'text');
  const ramos = ramosDeFaltamDados(tudo, ['Não interagiu'], tipoDe);
  assert.ok(!ramos.some((r) => r.some((c) => c[0] === 'valor_fechado')), 'nenhum ramo para o campo de moeda');
  assert.ok(ramos.some((r) => r[0]![1][0] === 'Fechou' && r[1]![0] === 'programa'), 'o outro campo de Fechou segue no filtro');
  assert.ok(ramos.some((r) => r.some((c) => c[0] === 'ligacoes')) && ramos.some((r) => r.some((c) => c[0] === 'data_consulta')), 'número e data seguem no filtro');
  assert.ok(ramosDeFaltamDados(tudo, ['Não interagiu']).some((r) => r.some((c) => c[0] === 'valor_fechado')), 'sem informar o tipo nada some (compatível)');
  assert.deepEqual([...TIPOS_SEM_FILTRO], ['currency']);
  // a regra de entrada NÃO muda: Fechou sem o valor continua faltando
  assert.deepEqual(camposQueFaltam('Fechou', {}, tudo), ['valor_fechado', 'programa']);
  assert.deepEqual(camposQueFaltam('Fechou', { programa: 'x' }, tudo), ['valor_fechado']);
});
