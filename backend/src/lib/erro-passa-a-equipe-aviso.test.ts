import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import {
  JANELA_DO_ALERTA_MS,
  MODELO_DO_ALERTA,
  avisarGrupoDaFalha,
  esquecerAlertasDaFalha,
  horaNaUnidade,
  idDaMarcaDoAviso,
  prefixoDaMarcaDoAviso,
  simularAlertaDaPassagem,
  tamanhoDasReservasDaFalha,
  textoDoAlerta,
  type DepsDoAlertaDaFalha,
} from './erro-passa-a-equipe-aviso.js';
import type { Marcador } from './aviso-clinica-agendamento.js';
import type { Simulacao } from './so-no-papel.js';
import type { ResultadoDoEnvio } from './alerta-whatsapp.js';
import { _semearParaTeste } from './automacoes-estado.js';
import { ID_ERRO_PASSA_A_EQUIPE } from '../agent/passa-a-equipe-por-falha.js';

/**
 * O alerta ao grupo da recepção na passagem calada por falha da IA. Tudo com dublê: NENHUM envio real, nenhuma gravação no banco.
 * Unidade, grupo, instância e paciente inventados.
 */

const GRUPO = '120363000000000000@g.us';
const ENV: Partial<NodeJS.ProcessEnv> = {
  AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'clinica-modelo': GRUPO }),
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL: 'https://evolucao.exemplo/message/sendText/instancia',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_HEADER: 'apikey',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_VALUE: 'segredo',
};
const unit = { id: 'u-teste', slug: 'clinica-modelo', kommoSubdomain: 'clinicamodelo', businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
const LEAD = 4242;
const AGORA = new Date('2026-12-09T17:05:00Z'); // 14:05 em São Paulo

/** Palavras que admitiriam falha técnica ao grupo: o alerta nunca as usa. */
const FALA_DE_FALHA = /\b(ia\s+caiu|caiu|erro|falha|falhou|instabilidade|bug|t[eé]cnic[ao]|fora\s+do\s+ar|n[ãa]o\s+conseguiu|panes?)\b/i;

function marcadorFalso(opcoes: { recente?: boolean } = {}) {
  const chamadas = { houveRecente: 0, reivindicar: [] as string[], dados: [] as Array<Record<string, unknown>>, concluir: [] as Array<[string, string]> };
  // id → estado, como no banco: id repetido é recusado (P2002), MENOS marca `pendente`, que o primeiro a pegar reabre (é o que o marcador do banco faz).
  const marcas = new Map<string, string>();
  const m: Marcador = {
    async reivindicar(id, a) {
      chamadas.reivindicar.push(id);
      chamadas.dados.push(a);
      if (marcas.has(id)) return a.estado === 'enviando' && (await m.pegar(id)) ? 'novo' : 'repetido';
      marcas.set(id, a.estado);
      return 'novo';
    },
    async pegar(id) {
      if (marcas.get(id) !== 'pendente') return false;
      marcas.set(id, 'enviando');
      return true;
    },
    async houveRecente() {
      chamadas.houveRecente++;
      return Boolean(opcoes.recente);
    },
    async concluir(id, estado) {
      chamadas.concluir.push([id, estado]);
      marcas.set(id, estado);
    },
    async pendentes() {
      return [];
    },
  };
  return { m, chamadas };
}

function montar(o: { estado?: 'ligado' | 'seco' | 'desligado'; env?: Partial<NodeJS.ProcessEnv>; resultado?: ResultadoDoEnvio | 'lanca'; cartao?: string | null | 'lanca'; contato?: string | null; recente?: boolean; agora?: Date } = {}) {
  const enviados: Array<{ url: string; header: string; valor: string; numero: string; texto: string }> = [];
  const simulacoes: Array<{ automacao: string; s: Simulacao }> = [];
  const marcador = marcadorFalso({ recente: o.recente });
  let agora = o.agora ?? AGORA;
  const deps: DepsDoAlertaDaFalha = {
    estado: o.estado ?? 'ligado',
    env: o.env ?? ENV,
    enviar: async (a) => {
      enviados.push(a);
      if (o.resultado === 'lanca') throw new Error('rede caiu');
      return o.resultado ?? 'ok';
    },
    marcador: marcador.m,
    simular: ((_u: unknown, automacao: string, s: Simulacao) => void simulacoes.push({ automacao, s })) as never,
    agora: () => agora,
    nomeDoCartao: async () => {
      if (o.cartao === 'lanca') throw new Error('kommo fora');
      return o.cartao === undefined ? 'MARIA APARECIDA DA SILVA' : o.cartao;
    },
    nomeDoContato: async () => o.contato ?? null,
  };
  return { deps, enviados, simulacoes, marcador, avancar: (ms: number) => void (agora = new Date(agora.getTime() + ms)) };
}

beforeEach(() => {
  esquecerAlertasDaFalha();
  _semearParaTeste([]);
});

// ── o texto ─────────────────────────────────────────────────────────────────────────────────────────

test('o texto provisório: nome do cartão, hora da passagem e link do cartão — exatamente o aprovado para revisão', () => {
  assert.equal(
    textoDoAlerta({ nome: 'MARIA APARECIDA DA SILVA', hora: '14:05', link: 'https://clinicamodelo.kommo.com/leads/detail/4242' }),
    '🔔 *Paciente aguardando a equipe*\nMaria\nA Sofia passou esta conversa para vocês às 14:05. O paciente ainda não teve resposta.\nCartão: https://clinicamodelo.kommo.com/leads/detail/4242',
  );
});

test('o texto NÃO admite falha técnica (a constante e o resultado): quem trocar a redação por «a IA caiu» quebra aqui', () => {
  assert.doesNotMatch(MODELO_DO_ALERTA, FALA_DE_FALHA);
  assert.doesNotMatch(textoDoAlerta({ nome: 'Maria', hora: '14:05', link: 'https://x.kommo.com/leads/detail/1' }), FALA_DE_FALHA);
  // a prova de que o teste enxerga o problema: uma redação que admite falha seria barrada
  assert.match('A IA caiu e o paciente ficou sem resposta', FALA_DE_FALHA);
  assert.match('Houve um erro técnico', FALA_DE_FALHA);
  assert.match('Instabilidade no modelo', FALA_DE_FALHA);
});

test('sem telefone e sem fala do paciente: nome que é número ou «Lead #» vira «paciente (sem nome)»', () => {
  for (const nome of ['5511999998888', '+55 (11) 99999-8888', 'Lead #4242', 'Novo lead', null, undefined, '']) {
    const t = textoDoAlerta({ nome, hora: '09:30', link: 'https://x.kommo.com/leads/detail/1' });
    assert.match(t, /\npaciente \(sem nome\)\n/, String(nome));
    assert.doesNotMatch(t, /9999|8888/, String(nome));
  }
});

test('sem link (unidade sem cartão no Kommo): a linha do cartão some em vez de sair vazia', () => {
  const t = textoDoAlerta({ nome: 'Maria', hora: '14:05', link: null });
  assert.doesNotMatch(t, /Cartão:/);
  assert.doesNotMatch(t, /\{|\}/);
  assert.equal(t.split('\n').length, 3);
});

test('a hora é a do FUSO DA UNIDADE, não a do servidor', () => {
  assert.equal(horaNaUnidade({ businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: null } as never, AGORA), '14:05');
  assert.equal(horaNaUnidade({ businessHoursTimezone: 'America/Manaus', spineTimezone: null } as never, AGORA), '13:05');
  assert.equal(horaNaUnidade({ businessHoursTimezone: null, spineTimezone: 'America/Sao_Paulo' } as never, new Date('2026-12-09T03:09:00Z')), '00:09', 'zero à esquerda e virada do dia');
});

// ── manda quando deve ───────────────────────────────────────────────────────────────────────────────

test('LIGADO com destino e instância: manda UM alerta ao grupo da unidade, com o texto montado e a marca do banco', async () => {
  const t = montar();
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  assert.equal(t.enviados.length, 1);
  const e = t.enviados[0];
  assert.equal(e.numero, GRUPO);
  assert.equal(e.url, ENV.AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL);
  assert.equal(e.header, 'apikey');
  assert.equal(
    e.texto,
    '🔔 *Paciente aguardando a equipe*\nMaria\nA Sofia passou esta conversa para vocês às 14:05. O paciente ainda não teve resposta.\nCartão: https://clinicamodelo.kommo.com/leads/detail/4242',
  );
  assert.doesNotMatch(e.texto, FALA_DE_FALHA);
  assert.equal(t.marcador.chamadas.reivindicar.length, 1);
  assert.match(t.marcador.chamadas.reivindicar[0], /^aviso-falha-grupo:u-teste:4242:/);
  assert.deepEqual(t.marcador.chamadas.concluir.map((c) => c[1]), ['enviado']);
  assert.deepEqual(t.simulacoes, [], 'ligado não grava «só no papel»');
});

test('o nome vem do título do cartão; se o título não é de gente, do contato da conversa; se nada, «paciente (sem nome)» e o alerta sai mesmo assim', async () => {
  const a = montar({ cartao: 'Lead #4242', contato: 'Joana Souza' });
  await avisarGrupoDaFalha({ unit, leadId: LEAD }, a.deps);
  assert.match(a.enviados[0].texto, /\nJoana\n/);

  esquecerAlertasDaFalha();
  const b = montar({ cartao: 'lanca', contato: null });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, b.deps), 'enviado', 'Kommo fora não segura o alerta');
  assert.match(b.enviados[0].texto, /\npaciente \(sem nome\)\n/);
});

// ── não manda ───────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: não manda, não grava marca, não simula', async () => {
  const t = montar({ estado: 'desligado' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'desligado');
  assert.equal(t.enviados.length, 0);
  assert.equal(t.simulacoes.length, 0);
  assert.equal(t.marcador.chamadas.reivindicar.length, 0);
});

test('«SÓ NO PAPEL»: registra «mandaria» com o texto e o motivo, e NÃO manda nem grava marca', async () => {
  const t = montar({ estado: 'seco' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'simulado');
  assert.equal(t.enviados.length, 0, 'nada sai em seco');
  assert.equal(t.marcador.chamadas.reivindicar.length, 0);
  assert.equal(t.simulacoes.length, 1);
  assert.equal(t.simulacoes[0].automacao, 'erro-passa-a-equipe-avisa-grupo');
  assert.equal(t.simulacoes[0].s.acao, 'mandaria');
  assert.equal(t.simulacoes[0].s.leadId, LEAD);
  assert.match(String(t.simulacoes[0].s.valor), /Paciente aguardando a equipe/);
  assert.match(String(t.simulacoes[0].s.motivo), /avisaria o grupo da recepção/);
});

test('«só no papel» sem destino diz isso na tela (ligar assim não mandaria nada)', async () => {
  const t = montar({ estado: 'seco', env: {} });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'simulado');
  assert.match(String(t.simulacoes[0].s.motivo), /SEM destino/);
});

test('pedido de só simular (passagem ainda no papel) com a chave LIGADA: simula e NÃO manda', async () => {
  const t = montar({ estado: 'ligado' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD, soSimular: true }, t.deps), 'simulado');
  assert.equal(t.enviados.length, 0);
  assert.equal(t.simulacoes.length, 1);
  // e com a chave desligada nem simula
  const d = montar({ estado: 'desligado' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD, soSimular: true }, d.deps), 'desligado');
  assert.equal(d.simulacoes.length, 0);
});

test('SEM DESTINO da unidade (ou destino de outra unidade): não manda e não grava marca', async () => {
  for (const env of [{ ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: '' }, { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'outra-clinica': GRUPO }) }, { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: 'isto não é json' }]) {
    esquecerAlertasDaFalha();
    const t = montar({ env });
    assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'sem_destino');
    assert.equal(t.enviados.length, 0);
    assert.equal(t.marcador.chamadas.reivindicar.length, 0);
  }
});

test('SEM a instância que envia (URL/chave): não manda', async () => {
  const t = montar({ env: { AVISO_CLINICA_AGENDAMENTO_DESTINOS: ENV.AVISO_CLINICA_AGENDAMENTO_DESTINOS } });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'sem_config');
  assert.equal(t.enviados.length, 0);
});

test('a chave da instância cai nos EVOLUTION_ALERT_* quando a própria não existe (como o aviso à recepção)', async () => {
  const t = montar({ env: { AVISO_CLINICA_AGENDAMENTO_DESTINOS: ENV.AVISO_CLINICA_AGENDAMENTO_DESTINOS, AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL: ENV.AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL, EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'outra' } });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  assert.equal(t.enviados[0].valor, 'outra');
});

// ── a repetição ─────────────────────────────────────────────────────────────────────────────────────

test('MESMO cartão dentro da janela: NÃO manda o segundo (paciente que escreve de novo / reativação)', async () => {
  const t = montar();
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  t.avancar(30 * 60_000); // a reativação da IA, 30 min depois
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  t.avancar(JANELA_DO_ALERTA_MS - 31 * 60_000); // quase 2 h
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  assert.equal(t.enviados.length, 1);
});

test('duas quedas AO MESMO TEMPO no mesmo cartão: um só alerta (a reserva é síncrona)', async () => {
  const t = montar();
  const r = await Promise.all([avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps)]);
  assert.deepEqual([...r].sort(), ['enviado', 'repetido', 'repetido']);
  assert.equal(t.enviados.length, 1);
});

test('depois de reiniciar o servidor (memória zerada) a marca do banco ainda segura a repetição', async () => {
  const t = montar({ recente: true });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  assert.equal(t.enviados.length, 0);
  assert.equal(t.marcador.chamadas.reivindicar.length, 0);
  assert.equal(t.marcador.chamadas.houveRecente, 1);
});

test('passada a janela o MESMO cartão volta a ser avisado; outro cartão nunca esperou', async () => {
  const t = montar();
  await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD + 1 }, t.deps), 'enviado', 'outro cartão, no mesmo instante');
  t.avancar(JANELA_DO_ALERTA_MS + 60_000);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  assert.equal(t.enviados.length, 3);
});

test('Evolution RECUSOU (não saiu): a marca fica pendente e a janela não é gasta — a próxima queda tenta de novo', async () => {
  const recusa = montar({ resultado: 'recusado' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, recusa.deps), 'recusado');
  assert.deepEqual(recusa.marcador.chamadas.concluir.map((c) => c[1]), ['pendente']);
  recusa.deps.enviar = async (a) => (recusa.enviados.push(a), 'ok');
  recusa.avancar(60_000);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, recusa.deps), 'enviado');
  assert.equal(recusa.enviados.length, 2);
});

test('envio SEM RESPOSTA (pode ter saído): não repete dentro da janela', async () => {
  const t = montar({ resultado: 'incerto' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'incerto');
  assert.deepEqual(t.marcador.chamadas.concluir.map((c) => c[1]), ['incerto']);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  assert.equal(t.enviados.length, 1);
});

// ── nunca lança ─────────────────────────────────────────────────────────────────────────────────────

test('o envio que LANÇA, o banco da marca que falha e o cartão sem id viram desfecho — nunca exceção', async () => {
  const lanca = montar({ resultado: 'lanca' });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, lanca.deps), 'recusado', 'envio que lança vale como não enviado');
  assert.deepEqual(lanca.marcador.chamadas.concluir.map((c) => c[1]), ['pendente'], 'e a marca não fica «enviando» segurando a janela do banco');
  // a reserva foi devolvida: a próxima tentativa não fica presa a uma falha
  lanca.deps.enviar = async (a) => (lanca.enviados.push(a), 'ok');
  lanca.avancar(1);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, lanca.deps), 'enviado');

  esquecerAlertasDaFalha();
  const banco = montar();
  banco.deps.marcador = {
    ...banco.marcador.m,
    houveRecente: async () => {
      throw new Error('banco fora');
    },
    reivindicar: async () => 'erro',
  };
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, banco.deps), 'enviado', 'banco fora NÃO segura o alerta: melhor repetir do que deixar o paciente sem toque');

  assert.equal(await avisarGrupoDaFalha({ unit, leadId: 0 }, montar().deps), 'falhou');
});

// ── passagem ainda no papel ─────────────────────────────────────────────────────────────────────────

test('em «só no papel» a janela por cartão também vale: a mesma queda repetida não refaz a busca do nome nem regrava a tela', async () => {
  let buscas = 0;
  const t = montar({ estado: 'seco' });
  t.deps.nomeDoCartao = async () => (buscas++, 'Maria');
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'simulado');
  t.avancar(5 * 60_000);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  assert.equal(buscas, 1);
  assert.equal(t.simulacoes.length, 1);
  // e a janela do papel não gasta a do envio de verdade quando a chave virar «ligado»
  t.deps.estado = 'ligado';
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
});

test('a marca do banco diz «repetido»: a reserva em memória NÃO estica a janela do alerta antigo', async () => {
  const t = montar({ recente: true });
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'repetido');
  // o banco já não vê alerta recente (passou das 2 h do alerta de verdade): o próximo sai, sem esperar mais 2 h da última consulta
  t.deps.marcador = marcadorFalso({ recente: false }).m;
  t.avancar(10 * 60_000);
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
});

test('passagem SÓ NO PAPEL + handoff calado: simula o alerta (nunca manda); em qualquer outro caso não faz nada', async () => {
  const casos: Array<{ estadoDaPassagem: 'ligado' | 'seco' | 'desligado'; handoffCalado: boolean; simula: boolean }> = [
    { estadoDaPassagem: 'seco', handoffCalado: true, simula: true },
    { estadoDaPassagem: 'seco', handoffCalado: false, simula: false },
    { estadoDaPassagem: 'ligado', handoffCalado: true, simula: false },
    { estadoDaPassagem: 'desligado', handoffCalado: true, simula: false },
  ];
  for (const c of casos) {
    esquecerAlertasDaFalha();
    const t = montar({ estado: 'ligado' });
    simularAlertaDaPassagem({ estadoDaPassagem: c.estadoDaPassagem, handoffCalado: c.handoffCalado, unit, leadId: LEAD }, t.deps);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(t.simulacoes.length, c.simula ? 1 : 0, JSON.stringify(c));
    assert.equal(t.enviados.length, 0, `${JSON.stringify(c)}: a passagem no papel nunca manda`);
  }
  // sem cartão (conversa sem lead): não faz nada
  const s = montar();
  simularAlertaDaPassagem({ estadoDaPassagem: 'seco', handoffCalado: true, unit, leadId: undefined }, s.deps);
  await new Promise((r) => setImmediate(r));
  assert.equal(s.simulacoes.length, 0);
});

test('a chave está no catálogo como o João pediu: por unidade, nasce desligada, tem «só no papel», exige o seco antes e avisa a pegadinha', async () => {
  const { automacaoPorId } = await import('./automacoes.js');
  const a = automacaoPorId('erro-passa-a-equipe-avisa-grupo');
  assert.ok(a);
  assert.equal(a.chave, 'ERRO_PASSA_A_EQUIPE_AVISA_GRUPO_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.equal(a.risco, 'manda-mensagem');
  assert.match(a.pegadinha ?? '', /ORDEM PARA LIGAR/);
  assert.ok(automacaoPorId(ID_ERRO_PASSA_A_EQUIPE), 'a chave da passagem continua no catálogo');
});

// ── o reenvio mexeu na marca, não no caminho feliz ──────────────────────────────────────────────────

test('CAMINHO FELIZ igual ao de antes: UM envio, para o grupo, com o texto aprovado e a marca terminando «enviado» (nada de pendente, nada de segundo envio)', async () => {
  const t = montar();
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  assert.deepEqual(t.enviados, [
    {
      url: 'https://evolucao.exemplo/message/sendText/instancia',
      header: 'apikey',
      valor: 'segredo',
      numero: GRUPO,
      texto: '🔔 *Paciente aguardando a equipe*\nMaria\nA Sofia passou esta conversa para vocês às 14:05. O paciente ainda não teve resposta.\nCartão: https://clinicamodelo.kommo.com/leads/detail/4242',
    },
  ]);
  assert.equal(t.marcador.chamadas.reivindicar.length, 1);
  assert.deepEqual(t.marcador.chamadas.concluir.map((c) => c[1]), ['enviado']);
  assert.equal(t.simulacoes.length, 0);
});

test('a marca é do ALERTA DA FALHA (origem própria, não a do aviso à recepção), guarda o texto para o reenvio e tem id determinístico por cartão e janela', async () => {
  const t = montar();
  await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps);
  const dados = t.marcador.chamadas.dados[0] as { origem?: string; payload: { leadId: number; texto: string }; estado: string };
  assert.equal(dados.origem, 'erro-passa-a-equipe-avisa-grupo');
  assert.equal(dados.estado, 'enviando');
  assert.equal(dados.payload.leadId, LEAD);
  assert.equal(dados.payload.texto, t.enviados[0].texto, 'o que fica na marca é o que foi enviado');
  assert.equal(t.marcador.chamadas.reivindicar[0], idDaMarcaDoAviso(unit.id, LEAD, AGORA));
  assert.ok(t.marcador.chamadas.reivindicar[0].startsWith(prefixoDaMarcaDoAviso(unit.id, LEAD)), 'o prefixo (contrato com o alerta de 15 min) não mudou');
});

test('o id da marca: mesmo cartão na mesma janela de 2 h = MESMO id (o banco recusa o segundo, entre processos); outra janela ou outro cartão = id diferente', () => {
  const a = idDaMarcaDoAviso('u1', 10, new Date('2026-12-09T20:00:01Z'));
  assert.equal(a, idDaMarcaDoAviso('u1', 10, new Date('2026-12-09T20:00:02Z')), 'dois processos no mesmo instante (milissegundos diferentes) colidem');
  assert.equal(a, idDaMarcaDoAviso('u1', 10, new Date('2026-12-09T21:59:59Z')), 'a janela fixa vai de 2 h em 2 h');
  assert.notEqual(a, idDaMarcaDoAviso('u1', 10, new Date(new Date('2026-12-09T20:00:01Z').getTime() + JANELA_DO_ALERTA_MS)));
  assert.notEqual(a, idDaMarcaDoAviso('u1', 11, new Date('2026-12-09T20:00:01Z')));
  assert.notEqual(a, idDaMarcaDoAviso('u2', 10, new Date('2026-12-09T20:00:01Z')));
});

test('DOIS PROCESSOS (memória zerada entre eles) decidindo mandar ao mesmo tempo: o id repetido faz o banco recusar o segundo — um só alerta', async () => {
  const t = montar();
  const processoB = async () => {
    esquecerAlertasDaFalha(); // outro processo não vê a reserva em memória deste
    return avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps);
  };
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, t.deps), 'enviado');
  t.avancar(5); // milissegundos depois: antes do reenvio o id mudava e o banco deixava passar
  assert.equal(await processoB(), 'repetido');
  assert.equal(t.enviados.length, 1);
});

test('erro DEPOIS de a marca ser aberta não a deixa «enviando» (que contaria como enviado e nunca seria tentada): antes do envio vira pendente, depois do envio vira incerto', async () => {
  // o envio saiu e a marca não conseguiu ser fechada como «enviado»: pode ter saído, não repete
  const a = montar();
  let primeira = true;
  a.deps.marcador = {
    ...a.marcador.m,
    concluir: async (id, estado) => {
      a.marcador.chamadas.concluir.push([id, estado]);
      if (primeira) {
        primeira = false;
        throw new Error('banco caiu ao fechar a marca');
      }
    },
  };
  assert.equal(await avisarGrupoDaFalha({ unit, leadId: LEAD }, a.deps), 'falhou');
  assert.deepEqual(a.marcador.chamadas.concluir.map((c) => c[1]), ['enviado', 'incerto']);
  assert.equal(a.enviados.length, 1);
});

test('o «só no papel» também tem teto de memória (a lista de cartões não cresce sem limite)', async () => {
  const t = montar({ estado: 'seco' });
  for (let i = 1; i <= 5_200; i++) await avisarGrupoDaFalha({ unit, leadId: i }, t.deps);
  assert.ok(tamanhoDasReservasDaFalha() <= 5_000, `ficou com ${tamanhoDasReservasDaFalha()} cartões na memória`);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.simulacoes.length, 5_200, 'o teto de memória não cala o «mandaria»');
});

test('as duas pegadinhas do catálogo (a passagem e o handoff calado) dizem a ORDEM: ligar a passagem calada sem o alerta deixa o paciente sem NADA', async () => {
  const { automacaoPorId } = await import('./automacoes.js');
  for (const id of ['erro-passa-a-equipe', 'handoff-calado']) {
    const a = automacaoPorId(id);
    assert.ok(a, id);
    assert.match(a.pegadinha ?? '', /erro-passa-a-equipe-avisa-grupo/, `${id} cita o alerta`);
    assert.match(a.pegadinha ?? '', /sem NADA/, `${id} diz o que acontece sem o alerta`);
  }
  // e a do alerta não diz mais que «a marca conta quantos saíram»
  assert.doesNotMatch(automacaoPorId('erro-passa-a-equipe-avisa-grupo')?.pegadinha ?? '', /é o que conta quantos saíram/);
});
