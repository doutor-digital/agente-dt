/**
 * Regras do «CRM enxuto» (07/12/2026): quais registros somem, a conta da espera por resposta, a data da consulta e o próximo passo.
 * Os testes executam o MESMO texto de JavaScript que o navegador recebe (`logicaCrmEnxutoJs`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { logicaCrmEnxutoJs, PREFIXOS_REGISTRO_AUTOMATICO } = await import('./chatwoot-crm-enxuto-logica.js');

type Msg = { message_type: number; private?: boolean; content?: string; created_at?: number; sender?: { type: string } };
type Chat = { status?: string; labels?: string[]; waiting_since?: number; messages?: Msg[]; custom_attributes?: Record<string, unknown>; meta?: { sender?: { name?: string } } };
interface Logica {
  notaAutomatica(t: string): boolean;
  registroAutomatico(m: Msg | null): boolean;
  segundosEsperando(c: Chat, agoraMs: number): number;
  esperaDesde(c: Chat): number | null;
  textoEspera(s: number): string;
  corEspera(s: number): string;
  consultaDe(a: Record<string, unknown>): string | null;
  situacaoPerdidaDe(a: Record<string, unknown> | null | undefined): { texto: string; tom: string } | null;
  horaCurta(h: string): string;
  proximoPasso(c: Chat, agoraMs: number): Record<string, unknown>;
  textoDeConfirmacao(p: Record<string, unknown>): string;
  gravarNaoVeio(defs: Record<string, { attribute_values: string[] }>): Record<string, string>;
}
const L = new Function('return ' + logicaCrmEnxutoJs())() as Logica;

// 07/12/2026 12:00 no horário local
const AGORA = new Date(2026, 11, 7, 12, 0, 0).getTime();
const seg = (min: number) => Math.round(AGORA / 1000) - min * 60;
const entra = (min: number, content = 'oi'): Msg => ({ message_type: 0, content, created_at: seg(min) });
const sai = (min: number, content = 'olá', sender = 'user'): Msg => ({ message_type: 1, content, created_at: seg(min), sender: { type: sender } });

test('a lista de prefixos é a do João, num lugar só, e o código a usa inteira', () => {
  assert.deepEqual([...PREFIXOS_REGISTRO_AUTOMATICO], ['📅 Agenda da franquia', '🛑 Régua', '🤖 Régua', '⏸ IA pausada', '▶ IA', '🤖 Sofia respondeu por aqui']);
  const js = logicaCrmEnxutoJs();
  assert.ok(!js.includes('__PREFIXOS__'), 'nenhum marcador sobrou');
  for (const p of PREFIXOS_REGISTRO_AUTOMATICO) assert.ok(js.includes(JSON.stringify(p).slice(1, -1)), p);
  assert.ok(!/[`]|\$\{/.test(js), 'sem crase nem interpolação (vai dentro de um String.raw)');
  assert.ok(!/\?\.|\?\?/.test(js), 'sem sintaxe nova demais');
});

test('REGISTROS: notas do sistema somem, nota escrita por gente e a transcrição do áudio ficam', () => {
  const sistema = [
    '📅 Agenda da franquia: consulta marcada para 08/12',
    '🛑 Régua: parada porque o paciente respondeu',
    '🤖 Régua: mensagem enviada (lembrete 24h)',
    '⏸ IA pausada nesta conversa — respondeu pelo celular.',
    '⏸️ IA pausada nesta conversa', // com o seletor de emoji
    '▶ IA reativada nesta conversa: a conversa foi resolvida.',
    '▶️ IA reativada',
    '🤖 Sofia respondeu por aqui',
    '  📅 Agenda da franquia (com espaço antes)',
    '🔔 @Cleia ⏰ diego paciente está esperando resposta há 10 min. Responda agora.',
    '🔔 @Fulana ⏰ Maria está esperando resposta há 2 h',
  ];
  for (const t of sistema) assert.equal(L.registroAutomatico({ message_type: 1, private: true, content: t }), true, t);
  const gente = [
    '🎙️ Transcrição do áudio: «Bom dia, tudo bem?»',
    'Paciente pediu para ligar só depois das 18h',
    '📅 Quer marcar para a semana que vem', // começa com 📅, mas NÃO é «Agenda da franquia»
    '🔔 Lembrar de cobrar o exame', // sem @ e sem «esperando resposta»
    '▶ Vídeo enviado pelo paciente', // «▶» sem «IA»
    '',
  ];
  for (const t of gente) assert.equal(L.registroAutomatico({ message_type: 1, private: true, content: t }), false, t);
  assert.equal(L.registroAutomatico({ message_type: 1, private: true, content: undefined }), false);
});

test('REGISTROS: linhas de atividade somem, menos «Atribuído a…»; mensagem de verdade nunca some, mesmo com o texto da lista', () => {
  assert.equal(L.registroAutomatico({ message_type: 2, content: 'Conversa foi reaberta por Sofia' }), true);
  assert.equal(L.registroAutomatico({ message_type: 2, content: 'Robô automático adicionou ia-pausada' }), true);
  assert.equal(L.registroAutomatico({ message_type: 2, content: 'Cleia Rodrigues da Costa mudou o status para resolvida' }), true);
  assert.equal(L.registroAutomatico({ message_type: 2, content: 'Atribuído a Cleia Rodrigues da Costa por Política Padrão' }), false);
  assert.equal(L.registroAutomatico({ message_type: 2, content: '  Atribuído a Cleia' }), false);
  // o paciente escrever «📅 Agenda da franquia» NÃO esconde a mensagem dele (só nota privada e atividade entram na regra)
  assert.equal(L.registroAutomatico({ message_type: 0, content: '📅 Agenda da franquia' }), false);
  assert.equal(L.registroAutomatico({ message_type: 1, private: false, content: '🛑 Régua' }), false);
  assert.equal(L.registroAutomatico(null), false);
});

test('ESPERA: conta da 1ª mensagem do paciente sem resposta HUMANA; o robô «Recebemos sua mensagem» não tira da espera', () => {
  // paciente escreveu há 4h50 (290 min), ninguém respondeu
  assert.equal(L.segundosEsperando({ messages: [entra(290)] }, AGORA), 290 * 60);
  // 3 mensagens seguidas: vale a PRIMEIRA delas
  assert.equal(L.segundosEsperando({ messages: [entra(120), entra(60), entra(10)] }, AGORA), 120 * 60);
  // o robô respondeu sozinho (agent_bot): continua esperando desde a mensagem do paciente
  assert.equal(L.segundosEsperando({ messages: [entra(30), sai(29, 'Oi! Recebemos sua mensagem.', 'agent_bot')] }, AGORA), 30 * 60);
  // resposta de VERDADE da Sofia (também sai pelo agent_bot) é resposta: a espera acaba
  assert.equal(L.segundosEsperando({ messages: [entra(30), sai(29, 'Oi! Posso te ajudar com o agendamento da avaliação?', 'agent_bot')] }, AGORA), 0);
  assert.equal(L.segundosEsperando({ waiting_since: seg(40), messages: [entra(30), sai(29, 'Claro, tenho horário amanhã às 9h.', 'agent_bot')] }, AGORA), 0, 'o waiting_since não ressuscita a espera');
  // o aviso automático antes da resposta da Sofia: vale a resposta
  assert.equal(L.segundosEsperando({ messages: [entra(30), sai(29, 'Recebemos sua mensagem 😊', 'agent_bot'), sai(25, 'Bom dia! Como posso ajudar?', 'agent_bot')] }, AGORA), 0);
  // pelo texto, mesmo sem o tipo do remetente
  assert.equal(L.segundosEsperando({ messages: [entra(30), sai(29, 'Recebemos sua mensagem 😊 Já já alguém da equipe te responde.')] }, AGORA), 30 * 60);
  // uma pessoa respondeu: acabou a espera; se ele escreveu de novo depois, conta só da nova
  assert.equal(L.segundosEsperando({ messages: [entra(60), sai(50, 'Bom dia!')] }, AGORA), 0);
  assert.equal(L.segundosEsperando({ messages: [entra(60), sai(50, 'Bom dia!'), entra(5, 'e o valor?')] }, AGORA), 5 * 60);
  // nota privada e linha de atividade não são resposta
  assert.equal(L.segundosEsperando({ messages: [entra(40), { message_type: 1, private: true, content: 'nota', created_at: seg(30) }, { message_type: 2, content: 'x', created_at: seg(20) }] }, AGORA), 40 * 60);
  // sem mensagem do paciente (campanha da clínica), conversa resolvida e conversa vazia: não há espera
  assert.equal(L.segundosEsperando({ messages: [sai(30)] }, AGORA), 0);
  assert.equal(L.segundosEsperando({ status: 'resolved', messages: [entra(30)] }, AGORA), 0);
  assert.equal(L.segundosEsperando({}, AGORA), 0);
  assert.equal(L.segundosEsperando({ messages: [] }, AGORA), 0);
  // mensagens fora de ordem no estado: ordena pelo horário
  assert.equal(L.segundosEsperando({ messages: [entra(5), sai(50, 'Bom dia!'), entra(60)] }, AGORA), 5 * 60);
});

test('ESPERA: waiting_since completa quando o histórico carregado não mostra a resposta humana (lista de conversas traz só a última mensagem)', () => {
  // lista: só a resposta automática carregada, mas o Chatwoot sabe que ele espera desde 25 min atrás
  assert.equal(L.segundosEsperando({ waiting_since: seg(25), messages: [sai(24, 'Recebemos sua mensagem', 'agent_bot')] }, AGORA), 25 * 60);
  // só a última mensagem do paciente carregada, e ele espera desde antes
  assert.equal(L.segundosEsperando({ waiting_since: seg(100), messages: [entra(10)] }, AGORA), 100 * 60);
  // waiting_since MAIS NOVO que a mensagem não encurta a espera
  assert.equal(L.segundosEsperando({ waiting_since: seg(2), messages: [entra(10)] }, AGORA), 10 * 60);
  // uma resposta humana carregada manda mais que o waiting_since (que pode estar velho)
  assert.equal(L.segundosEsperando({ waiting_since: seg(500), messages: [entra(60), sai(50)] }, AGORA), 0);
  // sem waiting_since e sem mensagem do paciente: nada
  assert.equal(L.segundosEsperando({ messages: [sai(24, 'Recebemos sua mensagem', 'agent_bot')] }, AGORA), 0);
  assert.equal(L.segundosEsperando({ waiting_since: 0, messages: [] }, AGORA), 0);
});

test('ESPERA: texto («6 min», «4h50», «2d») e cor (verde ≤ 15 min, amarelo ≤ 1 h, vermelho acima)', () => {
  assert.deepEqual([30, 59, 60, 360, 3599].map(L.textoEspera), ['1 min', '1 min', '1 min', '6 min', '1h00']);
  assert.equal(L.textoEspera(290 * 60), '4h50');
  assert.equal(L.textoEspera(61 * 60), '1h01');
  assert.equal(L.textoEspera(26 * 3600), '1d');
  assert.equal(L.textoEspera(3 * 86400 + 5), '3d');
  assert.deepEqual([60, 900, 901, 3600, 3601, 86400].map(L.corEspera), ['verde', 'verde', 'amarelo', 'amarelo', 'vermelho', 'vermelho']);
});

test('CONSULTA PERDIDA: só «Não compareceu», «Desmarcado» e «Remarcado» viram aviso («Faltou», «Desmarcou», «Remarcou»); o resto é null', () => {
  assert.deepEqual({ ...L.situacaoPerdidaDe({ situacao_consulta: 'Não compareceu' })! }, { texto: 'Faltou', tom: 'vermelho' });
  assert.deepEqual({ ...L.situacaoPerdidaDe({ situacao_consulta: 'Desmarcado' })! }, { texto: 'Desmarcou', tom: 'vermelho' });
  assert.deepEqual({ ...L.situacaoPerdidaDe({ situacao_consulta: ' Remarcado ' })! }, { texto: 'Remarcou', tom: 'ambar' }, 'espaço nas pontas não atrapalha');
  for (const s of ['Agendado', 'Confirmado', 'Atendido', '', 'desmarcado', 'toString', '__proto__', 'constructor']) assert.equal(L.situacaoPerdidaDe({ situacao_consulta: s }), null, `«${s}»`);
  assert.equal(L.situacaoPerdidaDe({}), null); assert.equal(L.situacaoPerdidaDe(null), null); assert.equal(L.situacaoPerdidaDe(undefined), null);
});

test('CONSULTA: «seg 07/12 às 19h» da data_consulta; sem ela, da proxima_sessao; sem data, nada', () => {
  assert.equal(L.consultaDe({ data_consulta: '2026-12-07', hora_consulta: '19:00' }), 'seg 07/12 às 19h');
  assert.equal(L.consultaDe({ data_consulta: '2026-12-08', hora_consulta: '11:30' }), 'ter 08/12 às 11h30');
  assert.equal(L.consultaDe({ data_consulta: '2026-12-06T10:00:00', hora_consulta: '9h' }), 'dom 06/12 às 9h');
  assert.equal(L.consultaDe({ data_consulta: '2026-12-09' }), 'qua 09/12', 'sem hora, só o dia');
  assert.equal(L.consultaDe({ data_consulta: '2026-12-10', hora_consulta: 'tarde' }), 'qui 10/12', 'hora que não é hora é ignorada');
  // sem data_consulta, usa a próxima sessão (tratamento)
  assert.equal(L.consultaDe({ proxima_sessao: '2026-12-11', hora_sessao: '14:00' }), 'sex 11/12 às 14h');
  // a consulta tem prioridade, e a hora da sessão não vaza para ela
  assert.equal(L.consultaDe({ data_consulta: '2026-12-12', proxima_sessao: '2026-12-11', hora_sessao: '14:00' }), 'sáb 12/12');
  for (const vazio of [{}, { data_consulta: '' }, { data_consulta: 'amanhã' }, { hora_consulta: '19:00' }]) assert.equal(L.consultaDe(vazio), null, JSON.stringify(vazio));
  assert.equal(L.consultaDe(null as unknown as Record<string, unknown>), null);
  assert.equal(L.horaCurta('19:00'), '19h');
  assert.equal(L.horaCurta('8:05'), '8h05');
  assert.equal(L.horaCurta(''), '');
});

const chatComConsulta = (etapa: string, data: string, extra: Partial<Chat> = {}): Chat => ({ meta: { sender: { name: 'MARIA da Silva' } }, custom_attributes: { etapa, data_consulta: data, hora_consulta: '11:00' }, messages: [], ...extra });

test('PRÓXIMO PASSO a): paciente esperando vem primeiro, com o nome, o tempo e a cor', () => {
  const p = L.proximoPasso(chatComConsulta('Agendado', '2026-12-05', { messages: [entra(290)] }), AGORA);
  assert.equal(p.tipo, 'responder');
  assert.equal(p.nome, 'Maria');
  assert.equal(p.espera, '4h50');
  assert.equal(p.cor, 'vermelho');
  assert.equal(L.proximoPasso({ messages: [entra(6)] }, AGORA).cor, 'verde');
  assert.equal(L.proximoPasso({ messages: [entra(30)] }, AGORA).cor, 'amarelo');
  assert.equal(L.proximoPasso({ messages: [entra(6)] }, AGORA).nome, 'o paciente', 'sem nome do contato');
});

test('PRÓXIMO PASSO b): Agendado/Confirmado com a consulta já passada pergunta «veio?»; outras etapas e datas futuras não', () => {
  for (const etapa of ['Agendado', 'Confirmado']) {
    const p = L.proximoPasso(chatComConsulta(etapa, '2026-12-05'), AGORA);
    assert.deepEqual([p.tipo, p.nome, p.dia], ['veio', 'Maria', '05/12'], etapa);
  }
  assert.equal(L.proximoPasso(chatComConsulta('Agendado', '2026-12-06T08:00:00'), AGORA).tipo, 'veio', 'data com horário também vale');
  // hoje ainda não passou; Compareceu/Perdido/sem etapa nunca perguntam
  assert.equal(L.proximoPasso(chatComConsulta('Agendado', '2026-12-07'), AGORA).tipo, 'nada');
  for (const etapa of ['Compareceu', 'Perdido', 'Fechou', '', 'Novo lead']) assert.equal(L.proximoPasso(chatComConsulta(etapa, '2026-12-05'), AGORA).tipo, 'nada', etapa);
  assert.equal(L.proximoPasso({ custom_attributes: { etapa: 'Agendado' } }, AGORA).tipo, 'nada', 'sem data_consulta não há o que perguntar');
});

test('PRÓXIMO PASSO b): só pergunta «veio?» com a situação da consulta ABERTA (vazia, Agendado ou Confirmado); Atendido, Desmarcado e Não compareceu já foram resolvidos', () => {
  const com = (situ: string | undefined) => {
    const c = chatComConsulta('Agendado', '2026-12-05');
    if (situ !== undefined) c.custom_attributes!.situacao_consulta = situ;
    return L.proximoPasso(c, AGORA).tipo;
  };
  for (const abre of [undefined, '', 'Agendado', 'Confirmado']) assert.equal(com(abre), 'veio', String(abre));
  for (const fecha of ['Atendido', 'Desmarcado', 'Não compareceu', 'Remarcado', 'Compareceu']) assert.equal(com(fecha), 'nada', fecha);
  // também com a etapa Confirmado
  const c = chatComConsulta('Confirmado', '2026-12-05'); c.custom_attributes!.situacao_consulta = 'Desmarcado';
  assert.equal(L.proximoPasso(c, AGORA).tipo, 'nada');
});

test('PRÓXIMO PASSO c): consulta amanhã oferece o texto de confirmação (que só vai para a caixa de escrever); passa por cima do fim do mês e do ano', () => {
  const p = L.proximoPasso(chatComConsulta('Agendado', '2026-12-08'), AGORA);
  assert.deepEqual([p.tipo, p.nome, p.hora, p.dia], ['confirmar', 'Maria', '11h', 'ter 08/12']);
  const t = L.textoDeConfirmacao(p);
  assert.ok(t.startsWith('Olá, Maria!') && t.includes('amanhã (ter 08/12) às 11h') && t.includes('confirmar sua presença'), t);
  assert.ok(!/(R\$|http|\d{4,})/.test(t), 'sem valor, link ou telefone no texto');
  // sem nome (ou com o telefone no lugar do nome), só «Olá!»: nunca «Olá, o paciente!» nem «Olá, +55!»
  for (const nome of ['', '+55 94 91234-5678', '5594912345678', '  ']) {
    const q = L.proximoPasso({ meta: { sender: { name: nome } }, custom_attributes: { data_consulta: '2026-12-08' } }, AGORA);
    const tq = L.textoDeConfirmacao(q);
    assert.ok(tq.startsWith('Olá! Passando para confirmar'), `«${nome}» → ${tq}`);
  }
  assert.ok(L.textoDeConfirmacao(L.proximoPasso({ meta: { sender: { name: 'ágata luz' } }, custom_attributes: { data_consulta: '2026-12-08' } }, AGORA)).startsWith('Olá, Ágata!'));
  // sem hora na agenda, o texto não inventa uma
  const semHora = L.proximoPasso({ meta: { sender: { name: 'Ana' } }, custom_attributes: { data_consulta: '2026-12-08' } }, AGORA);
  assert.ok(!L.textoDeConfirmacao(semHora).includes(' às '));
  // virada de mês e de ano
  const fimDoAno = new Date(2026, 11, 31, 20, 0, 0).getTime();
  assert.equal(L.proximoPasso({ custom_attributes: { data_consulta: '2027-01-01' } }, fimDoAno).tipo, 'confirmar');
  // consulta daqui a 2 dias: nada ainda
  assert.equal(L.proximoPasso(chatComConsulta('Agendado', '2026-12-09'), AGORA).tipo, 'nada');
  // quem espera resposta passa na frente da confirmação
  assert.equal(L.proximoPasso(chatComConsulta('Agendado', '2026-12-08', { messages: [entra(5)] }), AGORA).tipo, 'responder');
});

test('PRÓXIMO PASSO d): nada pendente', () => {
  assert.deepEqual(L.proximoPasso({ custom_attributes: {}, messages: [entra(60), sai(50)] }, AGORA), { tipo: 'nada', nome: 'o paciente' });
  assert.equal(L.proximoPasso({}, AGORA).tipo, 'nada');
});

test('«Não veio» grava situacao_consulta = «Não compareceu» (a etapa NUNCA muda); sem essa opção no CRM, não grava nada (a tela abre o menu de etapa)', () => {
  const defs = { situacao_consulta: { attribute_values: ['Agendado', 'Atendido', 'Não compareceu', 'Desmarcado'] }, etapa: { attribute_values: ['Agendado', 'Resgate', 'Perdido'] } };
  assert.deepEqual(L.gravarNaoVeio(defs), { situacao_consulta: 'Não compareceu' });
  assert.ok(!('etapa' in L.gravarNaoVeio(defs)), 'não tira a conversa da etapa nem da régua de falta (nada de Resgate)');
  assert.deepEqual(L.gravarNaoVeio({ etapa: { attribute_values: ['Resgate'] } }), {}, 'só com Resgate: não grava Resgate');
  // o valor antigo «Faltou» não é o da conta: não vale
  assert.deepEqual(L.gravarNaoVeio({ situacao_consulta: { attribute_values: ['Compareceu', 'Faltou'] } }), {});
  assert.deepEqual(L.gravarNaoVeio({ etapa: { attribute_values: ['Agendado', 'Perdido'] }, situacao_consulta: { attribute_values: ['Compareceu'] } }), {});
  assert.deepEqual(L.gravarNaoVeio({}), {});
  assert.deepEqual(L.gravarNaoVeio(undefined as never), {});
});

test('ESPERA: conversa aberta pelo lembrete (etiqueta lembrete-consulta) ignora o waiting_since da CRIAÇÃO; com fala do paciente volta a contar', () => {
  assert.equal(L.segundosEsperando({ waiting_since: seg(40), messages: [] }, AGORA), 40 * 60);
  assert.equal(L.segundosEsperando({ labels: ['lembrete-consulta'], waiting_since: seg(40), messages: [] }, AGORA), 0);
  assert.equal(L.esperaDesde({ labels: [' Lembrete-Consulta '], waiting_since: seg(40), messages: [] }), null);
  assert.equal(L.segundosEsperando({ labels: ['outra'], waiting_since: seg(40), messages: [] }, AGORA), 40 * 60);
  // o paciente escreveu e a etiqueta ainda não saiu (o webhook demora um instante): a espera dele conta
  assert.equal(L.segundosEsperando({ labels: ['lembrete-consulta'], waiting_since: seg(40), messages: [entra(10)] }, AGORA), 10 * 60);
});
