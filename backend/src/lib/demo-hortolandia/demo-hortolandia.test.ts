/**
 * A clínica de demonstração «Doutor Hérnia Hortolândia»: persona (tabela única R$ 350 / R$ 250 com sinal de R$ 50, nada de «médico»), configuração que VALE, base de conhecimento,
 * e a semente (25 pacientes inventados, sem telefone, idempotente, só na conta 2, desfaz só o que criou).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const { PACIENTES, identificadorDe } = await import('./pacientes.js');
const P = await import('./persona.js');
const S = await import('./semente.js');
const U = await import('../chatwoot-unidades.js');
const { precosDaConsulta } = await import('../../agent/prompt-composer.js');
const { ehDeSemente } = await import('../modo-demonstracao.js');

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const q = P.lerQuestionarioDaDemo(join(RAIZ, 'ops/kit-unidade/unidades/demo-hortolandia.yaml'));
const molde = readFileSync(join(RAIZ, 'ops/kit-unidade/molde-sofia/bloco-conversa.md'), 'utf8');
const plano = P.planoDaPersona(q, molde);

// ── persona ────────────────────────────────────────────────────────────────────────────────────

test('persona: o roteiro da Sofia sai completo, com a tabela única da rede, e o preço lido de volta é R$ 350 / R$ 250', () => {
  const prompt = String(plano.unidade.systemPrompt);
  assert.equal(plano.avisos.length, 0, plano.avisos.join(';'));
  assert.doesNotMatch(prompt, /\{\{/, 'nenhum marcador sem preencher');
  assert.match(prompt, /R\$ 350/);
  assert.match(prompt, /R\$ 250/);
  assert.match(prompt, /R\$ 50/);
  assert.match(prompt, /Hortolândia/);
  assert.deepEqual(precosDaConsulta({ sourceProdutos: String(plano.unidade.sourceProdutos), systemPrompt: prompt, acceptsAdvancePayment: true, spineBookingRequiresPayment: false } as never), { antecipado: 250, noDia: 350 });
  assert.equal(plano.unidade.sinalPixCentavos, 5000);
  assert.equal(plano.unidade.personaAgentName, 'Sofia');
});

test('persona: a EQUIPE vê «(demonstração)»; o PACIENTE fala com uma clínica normal (nada de «demonstração» no que a Sofia diz)', () => {
  assert.equal(plano.unidade.name, 'Doutor Hérnia Hortolândia (demonstração)');
  assert.equal(plano.unidade.personaCompanyName, 'Doutor Hérnia Hortolândia');
  assert.equal(plano.dadosModelos.nome, 'Doutor Hérnia Hortolândia', 'o texto que vai ao paciente (régua) leva o nome limpo');
  for (const campo of ['systemPrompt', 'sourceNegocio', 'sourceProdutos', 'clinicAddress', 'personaCompanyName', 'professionalTitle']) {
    assert.doesNotMatch(String(plano.unidade[campo]), /demonstra/i, `«${campo}» não pode dizer demonstração ao paciente`);
  }
  for (const b of plano.base) assert.doesNotMatch(`${b.pergunta} ${b.resposta}`, /demonstra/i);
});

test('persona: endereço fictício sem número de imóvel, médico fictício sem a palavra «médico» (regra da rede), franquia de mentira', () => {
  assert.equal(plano.unidade.clinicAddress, 'Centro, Hortolândia/SP');
  assert.doesNotMatch(String(plano.unidade.clinicAddress), /\d/, 'sem número de imóvel nem CEP');
  assert.match(String(plano.unidade.sourceNegocio), /Dr\. Rafael Moura/);
  assert.doesNotMatch(String(plano.unidade.sourceNegocio), /médic/i);
  assert.doesNotMatch(String(plano.unidade.systemPrompt), /médic/i);
  assert.equal(plano.unidade.professionalTitle, 'o doutor especialista em coluna');
  assert.equal(plano.unidade.spineBaseUrl, 'https://agenda-demonstracao.invalid');
  assert.match(new URL(String(plano.unidade.spineBaseUrl)).hostname, /\.invalid$/, 'domínio reservado: nunca resolve');
  assert.equal(plano.unidade.isActive, false, 'fora das varreduras da rede');
  assert.equal(plano.unidade.spineAgendaStart, '08:00');
  assert.deepEqual(plano.unidade.spineAgendaDays, [1, 2, 3, 4, 5]);
});

/** Uma linha de `unit_chatwoot` como o Prisma a devolve: a demonstração criada pelo kit em 16/11 (caixa «cloud»), opcionalmente com sobras de clínica de VERDADE. */
function linhaDoBanco(suja: boolean) {
  return {
    unitId: 'u-demo',
    contaId: 2,
    subdominio: 'demo',
    prefixoModelos: 'demo_',
    usuarioCelularId: 12,
    gerenteId: 9,
    metaAgendamentosDia: 5,
    kapsoPhoneNumberId: suja ? '1143581958837087' : null,
    wabaId: suja ? '3564213513728686' : null,
    envSufixo: 'DEMO',
    dadosModelos: { nome: 'Clínica Demonstração', cidade: 'Demonstração', endereco: 'Rua Exemplo, 100', mapa: 'https://maps.example/demo' },
    unit: { slug: 'clinica-demonstracao' },
    caixas: [{ caixaId: 6, tipo: 'cloud', instanciaEvolution: null, kapsoPhoneNumberId: suja ? '1143581958837087' : null, wabaId: suja ? '3564213513728686' : null, prefixoModelos: suja ? 'parau_' : null, automacoes: suja ? ['chatwoot-capi'] : null, sofiaSoEquipe: suja }],
  };
}

test('persona: a configuração que o servidor vai carregar DEPOIS da atualização VALE — calculada sobre a linha REAL do banco, inclusive uma com Kapso/WABA e valores próprios da caixa preenchidos', () => {
  for (const suja of [false, true]) {
    const linha = linhaDoBanco(suja);
    const p = P.planoDaPersona(q, molde, 'minha-instancia');
    const final = P.configDepoisDaAtualizacao(linha, p);
    assert.deepEqual(U.problemasDaConfig(final), [], `linha ${suja ? 'com Kapso/WABA' : 'limpa'}`);
    assert.deepEqual(final.caixas, [{ id: 6, tipo: 'evolution', instanciaEvolution: 'minha-instancia' }], 'a caixa 6 sem nenhum valor próprio nem lista');
    assert.equal(final.kapsoPhoneNumberId, null);
    assert.equal(final.wabaId, null);
    assert.equal(final.slug, 'demo-hortolandia');
    assert.equal(final.dadosModelos.demo, true);
    assert.equal(final.dadosModelos.demoProfissional, 'Dr. Rafael Moura');
    // carregada como o servidor carrega
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, final]);
    assert.equal(U.INSTANCIA_CAIXA['minha-instancia'], 6);
    assert.equal(U.ehUnidadeDemo('demo-hortolandia'), true);
    assert.deepEqual({ ...U.CAIXAS_CAPI }, { 3: { slug: 'doutor-hernia-parauapebas', waba: '2146287749563217' } });
    U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  }
});

test('persona: a atualização grava exatamente o que a conferência assumiu (Kapso/WABA/valores da caixa zerados na MESMA gravação) — sem isso a linha suja seria descartada pelo servidor', () => {
  const p = P.planoDaPersona(q, molde);
  const u = P.atualizacaoDoCrm(p);
  assert.equal(u.unitChatwoot.kapsoPhoneNumberId, null);
  assert.equal(u.unitChatwoot.wabaId, null);
  assert.deepEqual(u.caixa, { tipo: 'evolution', instanciaEvolution: 'demo-hortolandia', kapsoPhoneNumberId: null, wabaId: null, prefixoModelos: null, sofiaSoEquipe: false });
  assert.equal(u.limparAutomacoesDaCaixa, true);
  // a MESMA linha suja SEM a atualização seria inválida (prova de que a conferência olha o que importa)
  const semAtualizar = { ...linhaDoBanco(true), dadosModelos: { ...p.dadosModelos } };
  assert.notDeepEqual(U.problemasDaConfig(U.configDaLinha({ ...semAtualizar, unit: { slug: 'demo-hortolandia' } })), []);
  // outra caixa oficial na mesma unidade reprova a conferência (não é zerada às cegas)
  const outra = { ...linhaDoBanco(false), caixas: [...linhaDoBanco(false).caixas, { caixaId: 99, tipo: 'cloud', instanciaEvolution: null }] };
  assert.match(U.problemasDaConfig(P.configDepoisDaAtualizacao(outra, p)).join(), /caixa cloud/);
});

test('persona: a Sofia, a régua e a agenda ligadas; CAPI e origem DESLIGADOS (a Meta nunca recebe nada da demonstração)', () => {
  assert.equal(plano.automacoes['chatwoot-ia'], 'ligado');
  assert.equal(plano.automacoes['chatwoot-regua'], 'ligado');
  assert.equal(plano.automacoes['chatwoot-agenda'], 'ligado');
  assert.equal(plano.automacoes['chatwoot-capi'], 'desligado');
  assert.equal(plano.automacoes['chatwoot-origem'], 'desligado');
});

test('base de conhecimento: responde preço, convênio, onde fica, como é a consulta e tempo de tratamento — sem prometer cura nem desconto', () => {
  const todas = plano.base.map((b) => `${b.pergunta} :: ${b.resposta}`).join('\n');
  for (const tema of [/Quanto custa/i, /plano de saúde|convênio/i, /Onde fica/i, /primeira consulta/i, /Quanto tempo dura o tratamento/i, /horário/i, /remarcar/i, /exame/i]) assert.match(todas, tema);
  assert.match(plano.base.find((b) => /Quanto custa/i.test(b.pergunta))!.resposta, /R\$ 350.*R\$ 250.*R\$ 50/s);
  assert.match(plano.base.find((b) => /plano de saúde/i.test(b.pergunta))!.resposta, /particular/i);
  assert.doesNotMatch(todas, /cura|garant(e|imos) (a )?melhora|desconto|gr[aá]tis|100%/i);
  const perguntas = plano.base.map((b) => b.pergunta.toLowerCase());
  assert.equal(new Set(perguntas).size, perguntas.length, 'sem pergunta repetida');
  assert.ok(plano.base.length >= 10);
});

// ── os pacientes inventados ────────────────────────────────────────────────────────────────────

test('semente: 25 pacientes inventados, sem telefone nem e-mail, em todas as etapas pedidas, das cidades da região', () => {
  assert.equal(PACIENTES.length, 25);
  assert.deepEqual(PACIENTES.map((p) => p.n), Array.from({ length: 25 }, (_, i) => i + 1));
  const nomes = PACIENTES.map((p) => p.nome);
  assert.equal(new Set(nomes).size, 25, 'nomes diferentes');
  const etapas = new Set(PACIENTES.map((p) => p.etapa));
  for (const e of ['Novo lead', 'Sofia qualifica', 'Agendado', 'Confirmado', 'Compareceu', 'Fechou', 'Frio', 'Perdido']) assert.ok(etapas.has(e as never), `falta a etapa ${e}`);
  assert.ok(PACIENTES.some((p) => p.tratamento), 'tem gente em tratamento');
  assert.ok(PACIENTES.filter((p) => p.etapa === 'Frio').every((p) => p.retomarEmDias && p.motivoEspera), 'Frio com retomar_em e motivo');
  assert.ok(PACIENTES.filter((p) => p.etapa === 'Perdido').every((p) => p.motivoPerda), 'Perdido com motivo');
  assert.ok(PACIENTES.every((p) => ['Hortolândia', 'Sumaré', 'Campinas', 'Monte Mor'].includes(p.cidade)));
  assert.ok(PACIENTES.every((p) => p.idade >= 18 && p.idade <= 90 && p.queixa.length > 5 && p.conversa.length >= 1));
  // nenhum número de telefone, e-mail ou documento em lugar nenhum do texto
  const tudo = JSON.stringify(PACIENTES);
  assert.doesNotMatch(tudo, /\d{8,}/, 'nada que pareça telefone/documento');
  assert.doesNotMatch(tudo, /@[a-z]+\./i, 'nada que pareça e-mail');
  assert.ok(PACIENTES.every((p) => !('telefone' in p) && !('email' in p)));
});

test('semente: os atributos do cartão (datas relativas, qualificação, queixa, origem) saem como o CRM lê', () => {
  const hoje = '2026-12-21'; // segunda
  const agendado = PACIENTES.find((p) => p.n === 9)!;
  const a = S.atributosDaConversa(agendado, hoje);
  assert.equal(a.etapa, 'Agendado');
  assert.equal(a.qualificacao, 'Quente');
  assert.equal(a.data_consulta, '2026-12-22');
  assert.equal(a.hora_consulta, '09:00');
  assert.equal(a.situacao_consulta, 'Agendado');
  assert.equal(a.pagamento_antecipado, true);
  assert.equal(a.demo_semente, true);
  assert.equal(a.funil, 'Comercial');
  const contato = S.atributosDoContato(agendado);
  assert.equal(contato.cidade, 'Hortolândia');
  assert.equal(contato.origem, 'Meta Ads');
  assert.match(String(contato.campanha_nome), /HORTOL/);
  assert.equal(contato.demo_semente, true);
  const tratamento = S.atributosDaConversa(PACIENTES.find((p) => p.n === 17)!, hoje);
  assert.equal(tratamento.funil, 'Tratamento');
  assert.equal(tratamento.etapa_tratamento, 'Em tratamento');
  assert.equal(tratamento.fechou_tratamento, true);
  assert.equal(tratamento.proxima_sessao, '2026-12-22');
  const frio = S.atributosDaConversa(PACIENTES.find((p) => p.n === 22)!, hoje);
  assert.equal(frio.retomar_em, '2027-01-02');
  assert.equal(frio.motivo_espera, 'Exames');
  // dias úteis: sexta → +1 = segunda; segunda → −1 = sexta
  assert.equal(S.somarDiasUteis('2026-12-18', 1), '2026-12-21');
  assert.equal(S.somarDiasUteis('2026-12-21', -1), '2026-12-18');
  assert.equal(S.somarDiasUteis('2026-12-19', 0), '2026-12-21', 'sábado vira o próximo útil');
});

// ── um Chatwoot de mentira para a semente ──────────────────────────────────────────────────────

function chatwootDeMentira(o: { conta?: number; webhookDaCaixa?: string | null; canal?: string } = {}) {
  const contatos: any[] = [];
  const conversas: any[] = [];
  const mensagens: any[] = [];
  const rotulos = new Set<string>(['anuncio', 'quente', 'pagou-antecipado', 'alta', 'sem-resposta', 'esperando-humano', 'perdido-outra-cidade', 'perdido-plano-de-saude']);
  const definicoes: Array<{ chave: string; modelo: string }> = [];
  const chamadas: string[] = [];
  let id = 100;
  const porta = {
    conta: o.conta ?? 2,
    async get(caminho: string, query?: Record<string, string>) {
      chamadas.push(`GET ${caminho}`);
      if (caminho === 'inboxes/6') return { id: 6, channel_type: o.canal ?? 'Channel::Api', webhook_url: o.webhookDaCaixa ?? null };
      if (caminho === 'custom_attribute_definitions') return definicoes.filter((d) => d.modelo === query?.attribute_model).map((d) => ({ attribute_key: d.chave }));
      if (caminho === 'labels') return { payload: [...rotulos].map((title) => ({ title })) };
      if (caminho === 'contacts/search') return { payload: contatos.filter((c) => c.identifier === query?.q) };
      const mc = /^contacts\/(\d+)\/conversations$/.exec(caminho);
      if (mc) return { payload: conversas.filter((c) => c.contact_id === Number(mc[1])).map((c) => ({ id: c.id, inbox_id: c.inbox_id })) };
      const m2 = /^contacts\/(\d+)$/.exec(caminho);
      if (m2) return { payload: { id: Number(m2[1]), contact_inboxes: [{ source_id: `src-${m2[1]}`, inbox: { id: 6 } }] } };
      throw new Error(`GET inesperado ${caminho}`);
    },
    async post(caminho: string, corpo: any) {
      chamadas.push(`POST ${caminho}`);
      if (caminho === 'custom_attribute_definitions') {
        definicoes.push({ chave: corpo.attribute_key, modelo: corpo.attribute_model });
        return {};
      }
      if (caminho === 'labels') {
        rotulos.add(corpo.title);
        return {};
      }
      if (caminho === 'contacts') {
        assert.equal(corpo.phone_number, undefined, 'contato sem telefone');
        assert.equal(corpo.email, undefined, 'contato sem e-mail');
        const c = { id: ++id, identifier: corpo.identifier, name: corpo.name, custom_attributes: corpo.custom_attributes };
        contatos.push(c);
        return { payload: { contact: c, contact_inbox: { source_id: `src-${c.id}` } } };
      }
      if (caminho === 'conversations') {
        const c = { id: ++id, contact_id: corpo.contact_id, inbox_id: corpo.inbox_id, custom_attributes: corpo.custom_attributes, labels: [] as string[] };
        conversas.push(c);
        return { id: c.id };
      }
      let m = /^conversations\/(\d+)\/labels$/.exec(caminho);
      if (m) {
        conversas.find((c) => c.id === Number(m![1]))!.labels = corpo.labels;
        return {};
      }
      m = /^conversations\/(\d+)\/messages$/.exec(caminho);
      if (m) {
        mensagens.push({ conversa: Number(m[1]), ...corpo });
        return {};
      }
      m = /^conversations\/(\d+)\/custom_attributes$/.exec(caminho);
      if (m) {
        const c = conversas.find((x) => x.id === Number(m![1]))!;
        c.custom_attributes = { ...c.custom_attributes, ...corpo.custom_attributes };
        return {};
      }
      throw new Error(`POST inesperado ${caminho}`);
    },
    async put(caminho: string, corpo: any) {
      chamadas.push(`PUT ${caminho}`);
      const c = contatos.find((x) => `contacts/${x.id}` === caminho)!;
      c.custom_attributes = { ...c.custom_attributes, ...corpo.custom_attributes };
      return {};
    },
    async patch(caminho: string) {
      throw new Error(`PATCH inesperado ${caminho}`);
    },
    async del(caminho: string) {
      chamadas.push(`DELETE ${caminho}`);
      const i = contatos.findIndex((x) => `contacts/${x.id}` === caminho);
      const [c] = contatos.splice(i, 1);
      for (let k = conversas.length - 1; k >= 0; k--) if (conversas[k].contact_id === c.id) conversas.splice(k, 1);
      return {};
    },
  };
  return { porta, contatos, conversas, mensagens, rotulos, definicoes, chamadas };
}

test('semente: SIMULADO não grava nada (só lê) e conta o que faria', async () => {
  const m = chatwootDeMentira();
  const r = await S.semear(m.porta, { aplicar: false, hoje: '2026-12-21' });
  assert.equal(r.criados, 25);
  assert.ok(r.mensagens > 50);
  assert.equal(m.contatos.length, 0);
  assert.equal(m.conversas.length, 0);
  assert.equal(m.chamadas.filter((c) => !c.startsWith('GET')).length, 0, `só leitura: ${m.chamadas.filter((c) => !c.startsWith('GET')).join(',')}`);
});

test('semente: aplicada cria 25 contatos SEM telefone, cada conversa já NASCE marcada, com etiqueta, etapa e mensagens; e cria só o que falta (atributos e etiqueta da semente)', async () => {
  const m = chatwootDeMentira();
  const r = await S.semear(m.porta, { aplicar: true, hoje: '2026-12-21' });
  assert.equal(r.criados, 25);
  assert.equal(m.contatos.length, 25);
  assert.equal(m.conversas.length, 25);
  assert.ok(m.contatos.every((c) => /^demo-semente-\d\d$/.test(c.identifier) && c.custom_attributes.demo_semente === true));
  assert.ok(m.conversas.every((c) => c.inbox_id === 6 && c.custom_attributes.demo_semente === true && c.labels.includes('demo-semente')), 'a marca vai na criação e a etiqueta junto');
  assert.ok(m.conversas.every((c) => ehDeSemente({ ...c, custom_attributes: c.custom_attributes })), 'o servidor reconhece cada conversa como semente');
  assert.ok(m.rotulos.has('demo-semente'));
  assert.ok(m.definicoes.some((d) => d.chave === 'queixa') && m.definicoes.some((d) => d.chave === 'origem' && d.modelo === 'contact_attribute'));
  const porEtapa = new Map<string, number>();
  for (const c of m.conversas) porEtapa.set(c.custom_attributes.etapa, (porEtapa.get(c.custom_attributes.etapa) ?? 0) + 1);
  assert.ok(porEtapa.size >= 9, `espalhados pelo funil (${[...porEtapa.keys()].join(', ')})`);
  assert.ok(m.mensagens.some((x) => x.message_type === 'incoming') && m.mensagens.some((x) => x.message_type === 'outgoing'));
  assert.ok(m.mensagens.every((x) => x.private === false));
});

test('semente: IDEMPOTENTE — rodar de novo não duplica contato, conversa nem mensagem e reancora as datas da agenda', async () => {
  const m = chatwootDeMentira();
  await S.semear(m.porta, { aplicar: true, hoje: '2026-12-21' });
  const mensagensAntes = m.mensagens.length;
  const r = await S.semear(m.porta, { aplicar: true, hoje: '2026-12-28' });
  assert.equal(r.criados, 0);
  assert.equal(r.atualizados, 25);
  assert.equal(m.contatos.length, 25);
  assert.equal(m.conversas.length, 25);
  assert.equal(m.mensagens.length, mensagensAntes, 'nenhuma mensagem nova');
  const rodrigo = m.conversas.find((c) => c.custom_attributes.queixa?.includes('irradiação para a perna esquerda'))!;
  assert.equal(rodrigo.custom_attributes.data_consulta, '2026-12-29', 'datas reancoradas na nova data');
});

test('semente: com a ponte da Evolution JÁ ligada na caixa NÃO cria conversa nem escreve mensagem (só atualizaria atributos)', async () => {
  const m = chatwootDeMentira({ webhookDaCaixa: 'https://evolution.exemplo.test/chatwoot/webhook/demo' });
  const r = await S.semear(m.porta, { aplicar: true, hoje: '2026-12-21' });
  assert.equal(r.criados, 0);
  assert.equal(m.contatos.length, 0);
  assert.equal(m.mensagens.length, 0);
  assert.ok(m.chamadas.every((c) => !c.includes('/messages')));
});

test('ISOLAMENTO: a semente RECUSA qualquer conta que não seja a 2 (e qualquer caixa que não seja canal API) — antes de qualquer escrita', async () => {
  for (const conta of [1, 3, 4, 5, 99]) {
    const m = chatwootDeMentira({ conta });
    await assert.rejects(() => S.semear(m.porta, { aplicar: true }), /só roda na conta 2/);
    await assert.rejects(() => S.desfazer(m.porta, { aplicar: true }), /só roda na conta 2/);
    assert.equal(m.chamadas.length, 0, `conta ${conta}: nem uma chamada ao Chatwoot`);
  }
  const m = chatwootDeMentira({ canal: 'Channel::Whatsapp' });
  await assert.rejects(() => S.semear(m.porta, { aplicar: true }), /não é um canal API/);
  assert.equal(m.contatos.length, 0);
});

test('desfazer: apaga SÓ os contatos da semente (identificador + atributo) e as conversas deles; o paciente real (mesmo na caixa 6) fica', async () => {
  const m = chatwootDeMentira();
  await S.semear(m.porta, { aplicar: true, hoje: '2026-12-21' });
  // um paciente REAL na mesma caixa, e um contato com identificador parecido mas SEM a marca
  m.contatos.push({ id: 9001, identifier: '5519999990000@s.whatsapp.net', name: 'Suze', custom_attributes: {} });
  m.conversas.push({ id: 9002, contact_id: 9001, inbox_id: 6, custom_attributes: { etapa: 'Novo lead' }, labels: [] });
  m.contatos.push({ id: 9003, identifier: 'demo-semente-03', name: 'Sem marca', custom_attributes: {} });
  // simulado: não apaga
  const seco = await S.desfazer(m.porta, { aplicar: false });
  assert.equal(seco.apagados, 25, 'os 25 da semente (no 03 há dois contatos com o mesmo identificador: vale o que tem a marca)');
  assert.equal(m.contatos.length, 27);
  const r = await S.desfazer(m.porta, { aplicar: true });
  assert.equal(r.apagados, 25);
  assert.ok(m.contatos.some((c) => c.id === 9001), 'Suze fica');
  assert.ok(m.conversas.some((c) => c.id === 9002), 'a conversa dela fica');
  assert.ok(m.contatos.some((c) => c.id === 9003), 'sem a marca, fica');
  assert.ok(m.contatos.every((c) => !(c.custom_attributes?.demo_semente === true)));
});

// ── o webhook da caixa 6 ───────────────────────────────────────────────────────────────────────

function caixaComWebhook(webhook: string | null, o: { conta?: number; canal?: string } = {}) {
  const escritas: Array<{ caminho: string; corpo: any }> = [];
  return {
    escritas,
    porta: {
      conta: o.conta ?? 2,
      async get(caminho: string) {
        assert.equal(caminho, 'inboxes/6');
        return { id: 6, channel_type: o.canal ?? 'Channel::Api', webhook_url: webhook };
      },
      async patch(caminho: string, corpo: unknown) {
        escritas.push({ caminho, corpo });
        return {};
      },
    },
  };
}

test('webhook da caixa 6: vazio → simula e grava o endereço da instância; já certo → nada; OUTRO endereço → recusa trocar; --limpar apaga', async () => {
  const W = await import('./webhook.js');
  const esperado = 'https://evolution.doutordigitalconsultoria.com/chatwoot/webhook/demo-hortolandia';
  const a = caixaComWebhook(null);
  assert.equal((await W.conferirWebhookDaCaixa(a.porta, { instancia: 'demo-hortolandia', aplicar: false })).acao, 'a-gravar');
  assert.equal(a.escritas.length, 0, 'simulação não escreve');
  assert.equal((await W.conferirWebhookDaCaixa(a.porta, { instancia: 'demo-hortolandia', aplicar: true })).acao, 'gravado');
  assert.deepEqual(a.escritas, [{ caminho: 'inboxes/6', corpo: { channel: { webhook_url: esperado } } }]);
  const certo = caixaComWebhook(esperado);
  assert.equal((await W.conferirWebhookDaCaixa(certo.porta, { instancia: 'demo-hortolandia', aplicar: true })).acao, 'ja-certo');
  assert.equal(certo.escritas.length, 0);
  const outro = caixaComWebhook('https://evolution.doutordigitalconsultoria.com/chatwoot/webhook/parauapebas-unidade');
  assert.equal((await W.conferirWebhookDaCaixa(outro.porta, { instancia: 'demo-hortolandia', aplicar: true })).acao, 'diferente');
  assert.equal(outro.escritas.length, 0, 'nunca troca um webhook preenchido com outro endereço');
  assert.equal((await W.conferirWebhookDaCaixa(certo.porta, { instancia: 'demo-hortolandia', aplicar: true, limpar: true })).acao, 'limpo');
  assert.deepEqual(certo.escritas, [{ caminho: 'inboxes/6', corpo: { channel: { webhook_url: '' } } }]);
  assert.equal((await W.conferirWebhookDaCaixa(caixaComWebhook(null).porta, { instancia: 'demo-hortolandia', aplicar: true, limpar: true })).acao, 'ja-vazio');
});

test('ISOLAMENTO do webhook: recusa conta que não seja a 2 e caixa que não seja canal API, antes de escrever', async () => {
  const W = await import('./webhook.js');
  for (const conta of [1, 3, 4]) {
    const x = caixaComWebhook(null, { conta });
    await assert.rejects(() => W.conferirWebhookDaCaixa(x.porta, { instancia: 'demo-hortolandia', aplicar: true }), /só se mexe na conta 2/);
    assert.equal(x.escritas.length, 0);
  }
  const y = caixaComWebhook(null, { canal: 'Channel::Whatsapp' });
  await assert.rejects(() => W.conferirWebhookDaCaixa(y.porta, { instancia: 'demo-hortolandia', aplicar: true }), /não é um canal API/);
  assert.equal(y.escritas.length, 0);
});
