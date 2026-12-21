/**
 * O preparo do login de treinamento na conta 2: simula por padrão, recusa gravar sem a demonstração (franquia de mentira) carregada, só mexe na conta 2 / caixa 6, não escreve
 * mensagem com a ponte da Evolution ligada, é idempotente e o desfazer apaga SÓ o que o preparo criou.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const T = await import('./treino-conta2.js');
const { ehDeSemente } = await import('./modo-demonstracao.js');

type Aviso = import('./treino-conta2.js').AvisoParaGravar;

function bancoFalso(opcoes: { ativa?: boolean; slug?: string; estado?: { estado: string; atualizadoPor: string | null } | null } = {}) {
  const s = {
    ativa: opcoes.ativa ?? false,
    slug: opcoes.slug ?? T.SLUG_DA_DEMO,
    estado: opcoes.estado === undefined ? null : opcoes.estado,
    avisos: [] as Aviso[],
    escritas: [] as string[],
  };
  const banco: import('./treino-conta2.js').BancoDoTreino = {
    async unidade() {
      return { id: 'u1', slug: s.slug, ativa: s.ativa };
    },
    async definirAtiva(_id, a) {
      s.escritas.push(`ativa:${a}`);
      s.ativa = a;
    },
    async estadoDaAutomacao() {
      return s.estado;
    },
    async gravarEstado(_id, automacao, estado, por) {
      s.escritas.push(`estado:${automacao}:${estado}`);
      s.estado = { estado, atualizadoPor: por };
    },
    async apagarEstado() {
      s.escritas.push('apagar-estado');
      s.estado = null;
    },
    async contarAvisos() {
      return s.avisos.length;
    },
    async criarAvisos(_c, avisos) {
      let n = 0;
      for (const a of avisos) if (!s.avisos.some((x) => x.chave === a.chave)) (s.avisos.push(a), n++);
      s.escritas.push(`avisos:${n}`);
      return n;
    },
    async reavisarAvisos(_c, _u, agora) {
      s.escritas.push(`reavisar:${agora.toISOString()}`);
      return { lidos: 1, avisos: s.avisos.length };
    },
    async apagarAvisos() {
      const n = s.avisos.length;
      s.avisos = [];
      s.escritas.push('apagar-avisos');
      return n;
    },
  };
  return { s, banco };
}

function chatFalso(opcoes: { conta?: number; webhook?: string; canal?: string; patchFalha?: boolean; idioma?: string; semDono?: boolean; telefoneAntigo?: boolean } = {}) {
  const e = {
    contatos: [] as any[],
    conversas: [] as any[],
    mensagens: [] as any[],
    etiquetas: ['ia-pausada'] as string[],
    escritas: [] as string[],
    proximo: 100,
    idioma: opcoes.idioma ?? 'pt_BR',
  };
  const chat = {
    conta: opcoes.conta ?? 2,
    async get(caminho: string, query?: Record<string, string>): Promise<any> {
      if (caminho === '') return { id: 2, locale: e.idioma };
      let c0 = /^conversations\/(\d+)$/.exec(caminho);
      if (c0) return { meta: { assignee: e.conversas.find((c) => c.id === Number(c0![1]))?.dono ? { id: 20 } : null } };
      if (caminho === `inboxes/6`) return { id: 6, channel_type: opcoes.canal ?? 'Channel::Api', webhook_url: opcoes.webhook ?? '' };
      if (caminho === 'labels') return { payload: e.etiquetas.map((title) => ({ title })) };
      if (caminho === 'contacts/search') return { payload: e.contatos.filter((c) => c.identifier === query?.q) };
      let m = /^contacts\/(\d+)\/conversations$/.exec(caminho);
      if (m) return { payload: e.conversas.filter((c) => c.contato === Number(m![1])) };
      m = /^contacts\/(\d+)$/.exec(caminho);
      if (m) return { payload: { phone_number: opcoes.telefoneAntigo ? '+5500900000001' : e.contatos.find((c) => c.id === Number(m![1]))?.phone_number, contact_inboxes: [{ inbox: { id: 6 }, source_id: `src-${m[1]}` }] } };
      m = /^conversations\/(\d+)\/messages$/.exec(caminho);
      if (m) return { payload: e.mensagens.filter((x) => x.conversa === Number(m![1])) };
      throw new Error(`get inesperado: ${caminho}`);
    },
    async post(caminho: string, corpo: any): Promise<any> {
      e.escritas.push(`POST ${caminho}`);
      if (caminho === 'labels') {
        e.etiquetas.push(corpo.title);
        return {};
      }
      if (caminho === 'contacts') {
        const id = e.proximo++;
        e.contatos.push({ id, identifier: corpo.identifier, custom_attributes: corpo.custom_attributes, phone_number: corpo.phone_number, name: corpo.name });
        return { payload: { contact: { id }, contact_inbox: { source_id: `src-${id}` } } };
      }
      if (caminho === 'conversations') {
        const id = e.proximo++;
        e.conversas.push({ id, contato: corpo.contact_id, inbox_id: corpo.inbox_id, custom_attributes: corpo.custom_attributes, etiquetas: [] });
        return { id };
      }
      let m = /^conversations\/(\d+)\/labels$/.exec(caminho);
      if (m) {
        e.conversas.find((c) => c.id === Number(m![1])).etiquetas = corpo.labels;
        return {};
      }
      m = /^conversations\/(\d+)\/assignments$/.exec(caminho);
      if (m) {
        e.conversas.find((c) => c.id === Number(m![1])).dono = corpo.assignee_id === 20;
        return {};
      }
      m = /^conversations\/(\d+)\/messages$/.exec(caminho);
      if (m) {
        const id = e.proximo++;
        e.mensagens.push({ id, conversa: Number(m[1]), tipo: corpo.message_type, privada: corpo.private, status: 'sent' });
        return { id };
      }
      throw new Error(`post inesperado: ${caminho}`);
    },
    async put(caminho: string, corpo: any): Promise<any> {
      e.escritas.push(`PUT ${caminho}`);
      const m = /^contacts\/(\d+)$/.exec(caminho)!;
      const c = e.contatos.find((x) => x.id === Number(m[1]));
      if (c) c.phone_number = corpo.phone_number;
      return {};
    },
    async patch(caminho: string, corpo: any): Promise<any> {
      e.escritas.push(`PATCH ${caminho}`);
      if (caminho === '') {
        e.idioma = corpo.locale;
        return {};
      }
      if (opcoes.patchFalha) throw new Error('404 não encontrado');
      const m = /^conversations\/(\d+)\/messages\/(\d+)$/.exec(caminho)!;
      const msg = e.mensagens.find((x) => x.id === Number(m[2]));
      msg.status = corpo.status;
      msg.externo = corpo.external_error;
      return {};
    },
    async del(caminho: string): Promise<any> {
      e.escritas.push(`DELETE ${caminho}`);
      const id = Number(caminho.split('/')[1]);
      e.contatos = e.contatos.filter((c) => c.id !== id);
      e.conversas = e.conversas.filter((c) => c.contato !== id);
      return {};
    },
  };
  return { e, chat };
}

const AGORA = new Date('2026-12-21T15:00:00Z'); // 12h em Brasília: dentro do expediente do sino

test('simulação (padrão): lê e conta, não grava nada em lugar nenhum', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso();
  const r = await T.prepararTreino(banco, chat, { aplicar: false, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.deepEqual(s.escritas, []);
  assert.deepEqual(e.escritas, []);
  assert.ok(r.linhas.some((l) => /FARIA: unidade demo-hortolandia passa a ATIVA/.test(l)));
  assert.ok(r.linhas.some((l) => /FARIA: criar demo-semente-treino-2/.test(l) && /FALHA/.test(l)));
  assert.equal(r.bloqueios.length, 0);
});

test('sem a demonstração carregada: simulação avisa o bloqueio e --aplicar RECUSA gravar', async () => {
  const sim = bancoFalso({ slug: T.SLUG_ANTIGO_DA_DEMO });
  const c1 = chatFalso();
  const r = await T.prepararTreino(sim.banco, c1.chat, { aplicar: false, desfazer: false, demoCarregada: false, agora: AGORA });
  assert.equal(r.bloqueios.length, 1);
  assert.match(r.bloqueios[0]!, /franquia de MENTIRA/);
  const ap = bancoFalso({ slug: T.SLUG_ANTIGO_DA_DEMO });
  const c2 = chatFalso();
  await assert.rejects(() => T.prepararTreino(ap.banco, c2.chat, { aplicar: true, desfazer: false, demoCarregada: false, agora: AGORA }), /recuso gravar/);
  assert.deepEqual(ap.s.escritas, []);
  assert.deepEqual(c2.e.escritas, []);
  // slug novo mas o servidor ainda não carregou `demo: true` também recusa
  const ap2 = bancoFalso();
  await assert.rejects(() => T.prepararTreino(ap2.banco, chatFalso().chat, { aplicar: true, desfazer: false, demoCarregada: false, agora: AGORA }), /recuso gravar/);
});

test('recusa conta que não é a 2 e caixa que não é API', async () => {
  await assert.rejects(() => T.prepararTreino(bancoFalso().banco, chatFalso({ conta: 1 }).chat, { aplicar: false, desfazer: false, demoCarregada: true }), /só roda na conta 2/);
  await assert.rejects(() => T.prepararTreino(bancoFalso().banco, chatFalso({ canal: 'Channel::Whatsapp' }).chat, { aplicar: false, desfazer: false, demoCarregada: true }), /não é um canal API/);
});

test('aplicar: ativa a unidade, liga a chave do 📅, cria 4 conversas de teste marcadas como semente, com telefone fictício e a falha marcada', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso();
  const r = await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(s.ativa, true);
  assert.deepEqual(s.estado, { estado: 'ligado', atualizadoPor: T.AUTOR_QUE_ATIVOU });
  assert.equal(e.contatos.length, 4);
  assert.equal(e.conversas.length, 4);
  for (const c of e.contatos) {
    assert.match(c.phone_number, /^\+1202555010\d$/, 'faixa 555-01XX: reservada para ficção, de ninguém');
    assert.equal(c.custom_attributes.demo_semente, true);
    assert.ok(c.identifier.startsWith('demo-semente-treino-'));
    // o servidor ignora o evento de uma conversa assim (a mesma função que o handler e as varreduras usam)
    assert.equal(ehDeSemente({ conversation: { meta: { sender: { identifier: c.identifier } } } }), true);
  }
  for (const cv of e.conversas) {
    assert.equal(cv.custom_attributes.demo_semente, true, 'a marca vai na CRIAÇÃO');
    assert.ok(cv.etiquetas.includes('demo-semente'));
    assert.equal(cv.inbox_id, 6);
  }
  assert.ok(e.conversas.some((c) => c.etiquetas.includes('ia-pausada')), 'uma já pausada (faixa laranja)');
  const falhas = e.mensagens.filter((m) => m.status === 'failed');
  assert.equal(falhas.length, 1);
  assert.equal(falhas[0].tipo, 'outgoing');
  assert.match(falhas[0].externo, /^130472:/);
  assert.ok(e.etiquetas.includes('demo-semente'), 'a etiqueta de semente é criada se faltava');
  // nenhuma escrita fora de contatos, conversas, etiquetas, mensagens e a falha
  assert.ok(e.escritas.every((x) => /^(POST (labels|contacts|conversations(\/\d+\/(labels|messages|assignments))?)|PATCH conversations\/\d+\/messages\/\d+)$/.test(x)), e.escritas.join(' | '));
  assert.equal(s.avisos.length, 4);
  assert.ok(s.avisos.every((a) => a.chave.startsWith('treino:') && a.alcance === 'equipe' && a.caixaId === 6 && a.conversaId !== null));
  assert.deepEqual(new Set(s.avisos.map((a) => a.tipo)), new Set(['esperando', 'nao_enviada', 'sofia_passou', 'lead_anuncio']));
  // cada aviso aponta para a conversa que de fato o justifica
  const conv = (n: number): number => e.conversas.find((c) => c.contato === e.contatos.find((x) => x.identifier === T.identificadorDoTeste(n))!.id)!.id;
  const de = (tipo: string) => s.avisos.find((a) => a.tipo === tipo)!.conversaId;
  assert.equal(de('esperando'), conv(1));
  assert.equal(de('nao_enviada'), conv(2), 'a que tem a mensagem que falhou');
  assert.equal(de('sofia_passou'), conv(4), 'a que tem «esperando-humano»');
  assert.equal(de('lead_anuncio'), conv(4), 'a que tem «anuncio»');
  assert.ok(e.conversas.find((c) => c.id === conv(4))!.etiquetas.includes('esperando-humano'));
  assert.ok(e.conversas.find((c) => c.id === conv(4))!.etiquetas.includes('anuncio'));
  assert.deepEqual(s.avisos.map((a) => a.chave).sort(), [`treino:esperando:${conv(1)}`, `treino:lead_anuncio:${conv(4)}`, `treino:nao_enviada:${conv(2)}`, `treino:sofia_passou:${conv(4)}`].sort());
  assert.match(s.avisos.find((a) => a.tipo === 'nao_enviada')!.texto, /Meta|marketing|experimento/i);
  assert.equal(r.bloqueios.length, 0);
  assert.ok(r.linhas.some((l) => /CRM_AVISOS_CONTAS=2/.test(l)));
});

test('idempotente: rodar de novo não cria contato, conversa, mensagem nem aviso e não regrava nada', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso();
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  const antes = { c: e.contatos.length, v: e.conversas.length, m: e.mensagens.length, a: s.avisos.length };
  const escritasChat = e.escritas.length;
  s.escritas.length = 0;
  const r = await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.deepEqual({ c: e.contatos.length, v: e.conversas.length, m: e.mensagens.length, a: s.avisos.length }, antes);
  assert.equal(e.escritas.length, escritasChat, 'nenhuma escrita nova no Chatwoot');
  assert.deepEqual(s.escritas, ['avisos:0'], 'só a tentativa de avisos, que a chave única barra');
  assert.ok(r.linhas.filter((l) => /já existe/.test(l)).length === 4);
});

test('caixa com webhook preenchido (Evolution ligada): NÃO cria conversa nem mensagem', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso({ webhook: 'https://evolution.exemplo/chatwoot/webhook/x' });
  const r = await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(e.contatos.length + e.conversas.length + e.mensagens.length, 0);
  assert.ok(r.bloqueios.some((b) => /webhook da caixa 6 está preenchido/.test(b)));
  assert.equal(s.avisos.length, 0, 'sem conversa de teste não grava aviso apontando para conversa que não existe');
});

test('o Chatwoot recusa marcar a falha: segue, avisa o bloqueio e não derruba o preparo', async () => {
  const { banco } = bancoFalso();
  const { e, chat } = chatFalso({ patchFalha: true });
  const r = await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(e.conversas.length, 4);
  assert.ok(r.bloqueios.some((b) => /recusou marcar a mensagem como falha/.test(b)));
});

test('chave do 📅 que já existe «de outra mão» não é sobrescrita; a nossa já ligada fica como está', async () => {
  const outro = bancoFalso({ estado: { estado: 'seco', atualizadoPor: 'alguem' } });
  const r = await T.prepararTreino(outro.banco, chatFalso().chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.deepEqual(outro.s.estado, { estado: 'seco', atualizadoPor: 'alguem' });
  assert.ok(r.bloqueios.some((b) => /não sobrescrevo/.test(b)));
});

test('«paciente esperando» fora do expediente não é inventado: a regra do sino manda', () => {
  const noite = new Date('2026-12-22T02:00:00Z'); // 23h em Brasília
  const { avisos, fora } = T.avisosDeTeste(noite, { 1: 10, 2: 11, 3: 12 });
  assert.equal(avisos.some((a) => a.tipo === 'esperando'), false);
  assert.equal(fora.length, 1);
  assert.equal(avisos.length, 3);
  assert.ok(avisos.every((a) => /^treino:[a-z_]+:\d+$/.test(a.chave)));
});

test('desfazer: apaga só o que o preparo criou (contatos treino, avisos treino:, chave gravada por ele) e volta a unidade a inativa', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso();
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  // um contato da semente de verdade (não é do treino) tem de sobreviver
  e.contatos.push({ id: 900, identifier: 'demo-semente-07', custom_attributes: { demo_semente: true } });
  s.avisos.push({ ...s.avisos[0]!, chave: 'treino:x' });
  const seco = await T.prepararTreino(banco, chat, { aplicar: false, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.equal(e.contatos.length, 5, 'simular o desfazer não apaga');
  assert.ok(seco.linhas.some((l) => /APAGARIA/.test(l)));
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.deepEqual(e.contatos.map((c) => c.id), [900]);
  assert.equal(e.conversas.length, 0);
  assert.equal(s.avisos.length, 0);
  assert.equal(s.estado, null);
  assert.equal(s.ativa, false);
});

test('desfazer não apaga a chave que outra pessoa gravou', async () => {
  const { s, banco } = bancoFalso({ ativa: true, estado: { estado: 'ligado', atualizadoPor: 'joao' } });
  await T.prepararTreino(banco, chatFalso().chat, { aplicar: true, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.deepEqual(s.estado, { estado: 'ligado', atualizadoPor: 'joao' });
  assert.equal(s.ativa, true, 'a unidade ativa não é do preparo: o desfazer não a desativa');
});

test('as conversas de teste têm telefone de formato VÁLIDO que não é de ninguém: +1 202 555 01XX (faixa reservada para ficção)', async () => {
  assert.equal(T.CONVERSAS_DE_TESTE.length, 4);
  const { telefoneParaLigar } = await import('./ligar.js');
  for (const c of T.CONVERSAS_DE_TESTE) {
    assert.match(c.telefone, /^\+1202555010[1-4]$/);
    assert.ok(telefoneParaLigar(c.telefone), 'o «Ligar» aceita: o aviso «não dá para ligar daqui» não aparece');
  }
});

test('preparo: idioma da conta vira pt_BR (idempotente), conversas ficam do usuário 20 e o telefone antigo (DDD 00) é trocado', async () => {
  const { banco } = bancoFalso();
  const { e, chat } = chatFalso({ idioma: 'en' });
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(e.idioma, 'pt_BR');
  assert.ok(e.conversas.every((c) => c.dono === true), 'as 4 conversas atribuídas ao usuário 20');
  const antes = e.escritas.length;
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.deepEqual(e.escritas.slice(antes), [], 'repetir não escreve nada: idioma, dono e telefone já certos');
  const outra = chatFalso({ telefoneAntigo: true });
  await T.prepararTreino(banco, outra.chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  const antesDoPut = outra.e.escritas.length;
  await T.prepararTreino(banco, outra.chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.ok(outra.e.escritas.slice(antesDoPut).some((x) => x.startsWith('PUT contacts/')), 'contato que já existia com telefone antigo ganha o novo');
});

test('--reavisar: só volta os avisos a «não lidos» (uma chamada, sem criar, sem tocar em conversa nem em unidade); simulando, nada grava', async () => {
  const { s, banco } = bancoFalso();
  const { e, chat } = chatFalso();
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  const feitos = s.avisos.length;
  const escritas = [...s.escritas], contas = e.escritas.length;
  const seco = await T.prepararTreino(banco, chat, { aplicar: false, desfazer: false, reavisar: true, demoCarregada: true, agora: AGORA });
  assert.deepEqual(s.escritas, escritas, 'simulando: nada gravado');
  assert.ok(seco.linhas.some((l) => l.includes('FARIA') && l.includes('NÃO LIDOS')));
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, reavisar: true, demoCarregada: true, agora: AGORA });
  assert.deepEqual(s.escritas.slice(escritas.length), [`reavisar:${AGORA.toISOString()}`]);
  assert.equal(s.avisos.length, feitos, 'nenhum aviso duplicado');
  assert.equal(e.escritas.length, contas, 'nada escrito no Chatwoot');
});

test('repetir o --aplicar em horários diferentes não grava NENHUM aviso novo (chave fixa por tipo e conversa)', async () => {
  const { s, banco } = bancoFalso();
  const { chat } = chatFalso();
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: new Date('2026-12-21T15:00:00Z') });
  const chaves = s.avisos.map((a) => a.chave).sort();
  assert.equal(chaves.length, 4);
  for (const h of ['2026-12-21T17:41:00Z', '2026-12-22T14:05:00Z', '2026-12-28T11:00:00Z']) {
    await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: new Date(h) });
    assert.deepEqual(s.avisos.map((a) => a.chave).sort(), chaves, `rodada de ${h}`);
  }
  assert.equal(s.avisos.length, 4);
});

test('primeira rodada à noite (sem o «paciente esperando») e segunda de dia: entra só o que faltava, uma vez, e uma terceira não grava nada', async () => {
  const { s, banco } = bancoFalso();
  const { chat } = chatFalso();
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: new Date('2026-12-22T02:00:00Z') });
  assert.equal(s.avisos.length, 3);
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: new Date('2026-12-22T15:00:00Z') });
  assert.equal(s.avisos.length, 4);
  await T.prepararTreino(banco, chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: new Date('2026-12-22T16:30:00Z') });
  assert.equal(s.avisos.length, 4);
});

test('desfazer só desativa a unidade se FOI o preparo que a ativou (a marca do «antes» fica no autor da linha da chave)', async () => {
  // 1) unidade inativa: o preparo ativa e marca; o desfazer desativa e apaga a linha
  const a = bancoFalso({ ativa: false });
  const ca = chatFalso();
  await T.prepararTreino(a.banco, ca.chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(a.s.ativa, true);
  assert.equal(a.s.estado?.atualizadoPor, T.AUTOR_QUE_ATIVOU);
  await T.prepararTreino(a.banco, ca.chat, { aplicar: true, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.equal(a.s.ativa, false);
  assert.equal(a.s.estado, null);
  // 2) unidade que JÁ estava ativa: o preparo não a marca como sua; o desfazer apaga a chave mas deixa a unidade ativa
  const b = bancoFalso({ ativa: true });
  const cb = chatFalso();
  await T.prepararTreino(b.banco, cb.chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(b.s.estado?.atualizadoPor, T.AUTOR_DO_PREPARO);
  assert.ok(!b.s.escritas.includes('ativa:true'), 'não reativa o que já estava ativo');
  await T.prepararTreino(b.banco, cb.chat, { aplicar: true, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.equal(b.s.ativa, true, 'ficou como estava antes');
  assert.equal(b.s.estado, null);
  assert.ok(!b.s.escritas.includes('ativa:false'));
  // 3) a marca é gravada ANTES de ativar (se parar no meio, nunca sobra ativação sem marca)
  const c = bancoFalso({ ativa: false });
  await T.prepararTreino(c.banco, chatFalso().chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.ok(c.s.escritas.indexOf(`estado:${T.AUTOMACAO_DO_AGENDAR}:ligado`) < c.s.escritas.indexOf('ativa:true'));
  // 4) a simulação do desfazer diz o que faria e não grava
  const d = bancoFalso({ ativa: true, estado: { estado: 'ligado', atualizadoPor: T.AUTOR_QUE_ATIVOU } });
  d.s.escritas.length = 0;
  const r = await T.prepararTreino(d.banco, chatFalso().chat, { aplicar: false, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.deepEqual(d.s.escritas, []);
  assert.ok(r.linhas.some((l) => /DESFARIA: unidade .* volta a INATIVA/.test(l)));
});

test('unidade ativada por outra mão e chave que não é nossa: o preparo avisa que o desfazer não vai desativá-la', async () => {
  const { s, banco } = bancoFalso({ ativa: false, estado: { estado: 'ligado', atualizadoPor: 'joao' } });
  const r = await T.prepararTreino(banco, chatFalso().chat, { aplicar: true, desfazer: false, demoCarregada: true, agora: AGORA });
  assert.equal(s.ativa, true);
  assert.ok(r.linhas.some((l) => /NÃO vai desativar a unidade/.test(l)));
  await T.prepararTreino(banco, chatFalso().chat, { aplicar: true, desfazer: true, demoCarregada: true, agora: AGORA });
  assert.equal(s.ativa, true);
});
