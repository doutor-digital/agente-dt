/**
 * «Cadastrar e agendar» — as regras (`chatwoot-cadastrar-agendar.ts`) com a franquia e o cartão FALSOS (dublês em memória): nada de rede, nada de dado real.
 * Os telefones e nomes são inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agendarNoCartao,
  mesmaPessoaPeloNome,
  TETO_DA_BUSCA_POR_NOME,
  atributosDoCartao,
  consultasDePe,
  etapaDoAgendamento,
  lerValor,
  maisUsadas,
  mensagemDeConfirmacao,
  origemSugerida,
  recusaEmPortugues,
  type Categoria,
  type Dependencias,
  type Entrada,
  type Origem,
  type PortaDaFranquiaParaAgendar,
} from './chatwoot-cadastrar-agendar.js';
import { SPINE_STATUS, type SpineSchedule } from '../services/spine.service.js';

const ORIGENS: Origem[] = [
  { idSource: 1, name: 'FACEBOOK' },
  { idSource: 2, name: 'INSTAGRAM' },
  { idSource: 3, name: 'WHATSAPP' },
  { idSource: 4, name: 'GOOGLE' },
  { idSource: 5, name: 'INDICAÇÃO' },
  { idSource: 6, name: 'IA SOFIA' },
  { idSource: 7, name: 'PANFLETO' },
];
const CATEGORIAS: Categoria[] = [
  { idCategory: 10, name: 'Avaliação' },
  { idCategory: 11, name: 'Reavaliação' },
  { idCategory: 12, name: 'Retorno' },
  { idCategory: 13, name: 'Sessão' },
];
const TEL = '5500900000001';
const AGORA = '2026-12-14T09:00:00';

function consulta(p: Partial<SpineSchedule> & { dia: string; hora: string }): SpineSchedule {
  return {
    idSchedule: 900, idTreatment: null, idStatus: SPINE_STATUS.AGENDADO, statusName: 'Agendado', clientName: 'Paciente Teste', categoryName: 'Avaliação', physicalTherapist: null,
    dateAttendanceUtc: null, dateAttendanceLocal: `${p.dia}T${p.hora}:00`, dayLocal: p.dia, timeLocal: `${p.hora}:00`, isBusy: true, requiresManualValidation: false, ...p,
  } as SpineSchedule;
}

interface Estado {
  livres: string[];
  pacientes: Array<{ idClient: number; nome: string | null; whatsapp: string | null }>;
  consultas: SpineSchedule[];
  recusa: { erro: string; certa: boolean } | null;
  desmarcaFalha: boolean;
  chamadas: string[];
  marcadas: Array<{ idClient: number; dia: string; hora: string; idCategory: number }>;
  gravacoes: Array<Record<string, unknown>>;
  contatos: Array<{ nome: string | null; origemDaFranquia: string }>;
  etiquetas: string[];
  notas: string[];
  avisosVagaPresa: number;
  cartaoFalha: boolean;
  etiquetaFalha: boolean;
}

function montar(sobre: Partial<Estado> = {}): { d: Dependencias; s: Estado } {
  const s: Estado = {
    livres: ['08:00', '09:30', '10:00', '15:00'], pacientes: [], consultas: [], recusa: null, desmarcaFalha: false, chamadas: [], marcadas: [], gravacoes: [], contatos: [], etiquetas: [], notas: [],
    avisosVagaPresa: 0, cartaoFalha: false, etiquetaFalha: false, ...sobre,
  };
  const franquia: PortaDaFranquiaParaAgendar = {
    origens: async () => ORIGENS,
    categorias: async () => CATEGORIAS,
    horariosLivres: async () => ({ ok: true, horarios: s.livres }),
    pacientesPorNome: async () => s.pacientes,
    criarPaciente: async () => {
      s.chamadas.push('criarPaciente');
      return { ok: true, idClient: 77 };
    },
    consultasDe: async () => s.consultas,
    marcar: async (i) => {
      s.chamadas.push('marcar');
      if (s.recusa) return { ok: false, erro: s.recusa.erro, certa: s.recusa.certa };
      s.marcadas.push(i);
      s.livres = s.livres.filter((h) => h !== i.hora);
      return { ok: true, idSchedule: 901 };
    },
    desmarcar: async () => {
      s.chamadas.push('desmarcar');
      return s.desmarcaFalha ? { ok: false, erro: 'falhou' } : { ok: true };
    },
    quemAtende: async () => null,
    agoraLocal: () => AGORA,
    unidade: () => ({ endereco: 'Rua das Flores, 10 — Centro (teste)', mapa: 'https://maps.example/teste', atende: 'fisioterapeuta da clínica' }),
  };
  const d: Dependencias = {
    franquia,
    cartao: {
      gravarAtributos: async (m) => {
        s.chamadas.push('cartao');
        if (s.cartaoFalha) throw new Error('chatwoot fora');
        s.gravacoes.push(m);
      },
      gravarContato: async (c) => {
        s.contatos.push(c);
      },
      somarEtiqueta: async (e) => {
        s.chamadas.push('etiqueta');
        if (s.etiquetaFalha) throw new Error('chatwoot fora');
        s.etiquetas.push(e);
      },
      nota: async (t) => {
        s.notas.push(t);
      },
    },
    avisarVagaPresa: () => {
      s.avisosVagaPresa++;
    },
    etapaDaConta: (papel) => papel,
  };
  return { d, s };
}

const entrada = (sobre: Partial<Entrada> = {}): Entrada => ({
  nome: 'Maria Teste Souza', telefone: TEL, origem: 'FACEBOOK', tipo: 'Avaliação', dia: '2026-12-15', hora: '09:30', valor: 250, quemAgendou: 'Atendente Um', pagamento: 'aguardando', observacao: null, remarcarDe: null,
  atributos: { etapa: 'Novo lead' }, ...sobre,
});

// ── os horários: só os livres da franquia ────────────────────────────────────────────────────────

test('horário que NÃO está entre os livres da franquia é recusado e nada grava', async () => {
  const { d, s } = montar({ livres: ['08:00'] });
  const r = await agendarNoCartao(d, entrada({ hora: '09:30' }));
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.codigo, 'horario-ocupado');
  assert.deepEqual(s.chamadas, [], 'não cadastra, não marca e não grava o cartão');
});

test('horário que já passou é recusado antes de qualquer escrita', async () => {
  const { d, s } = montar();
  const r = await agendarNoCartao(d, entrada({ dia: '2026-12-14', hora: '08:00' }));
  assert.equal(!r.ok && r.codigo, 'horario-passou');
  assert.deepEqual(s.chamadas, []);
});

// ── agendar: a franquia aceita → o cartão é gravado ──────────────────────────────────────────────

test('agendar paciente novo: cadastra na franquia, marca e SÓ DEPOIS grava o cartão (nessa ordem)', async () => {
  const { d, s } = montar();
  const r = await agendarNoCartao(d, entrada({ pagamento: 'pagou' }));
  assert.equal(r.ok, true);
  assert.deepEqual(s.chamadas, ['criarPaciente', 'marcar', 'etiqueta', 'cartao'], 'o cartão é o último a gravar, e a etiqueta «pagou» vai ANTES dos campos (a régua não pode cobrar o Pix de quem já pagou)');
  assert.deepEqual(s.marcadas, [{ idClient: 77, dia: '2026-12-15', hora: '09:30', idCategory: 10 }]);
  const g = s.gravacoes[0]!;
  assert.equal(g.etapa, 'Agendado');
  assert.equal(g.data_consulta, '2026-12-15');
  assert.equal(g.hora_consulta, '09:30');
  assert.equal(g.categoria_consulta, 'Avaliação');
  assert.equal(g.situacao_consulta, 'Agendado');
  assert.equal(g.valor_consulta, 250);
  assert.equal(g.quem_agendou, 'Atendente Um');
  assert.equal(g.pagamento_antecipado, true);
  assert.equal('observacao_gac' in g, false, 'sem observação, o campo do GAC não é gravado');
  assert.deepEqual(s.contatos, [{ nome: 'Maria Teste Souza', origemDaFranquia: 'FACEBOOK' }]);
  assert.deepEqual(s.etiquetas, ['pagou-antecipado']);
  assert.equal(s.notas.length, 1);
  assert.ok(r.ok && r.cadastrouPaciente && !r.remarcou && !r.jaEstava);
});

test('«pagou» e a etiqueta não vai: os campos NÃO são gravados (a régua cobraria o Pix de quem já pagou); clicar de novo termina', async () => {
  const { d, s } = montar({ etiquetaFalha: true });
  const r = await agendarNoCartao(d, entrada({ pagamento: 'pagou' }));
  assert.equal(!r.ok && r.codigo, 'cartao-falhou');
  assert.equal(!r.ok && r.franquiaFez, true);
  assert.deepEqual(s.gravacoes, [], 'nenhum campo gravado sem a etiqueta');
});

test('a observação para o GAC só vai quando a atendente escreve; «paga no dia» grava pagamento_antecipado=false e sem etiqueta', async () => {
  const { d, s } = montar();
  const r = await agendarNoCartao(d, entrada({ pagamento: 'no-dia', observacao: 'Prefere ligar à tarde' }));
  assert.equal(r.ok, true);
  assert.equal(s.gravacoes[0]!.observacao_gac, 'Prefere ligar à tarde');
  assert.equal(s.gravacoes[0]!.pagamento_antecipado, false);
  assert.deepEqual(s.etiquetas, []);
});

test('paciente que a franquia já tem (telefone inteiro + nome parecido) NÃO é cadastrado de novo', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: '(00) 90000-0001' }] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, true);
  assert.deepEqual(s.chamadas, ['marcar', 'cartao']);
  assert.equal(s.marcadas[0]!.idClient, 55);
  assert.ok(r.ok && !r.cadastrouPaciente);
});

test('mesmo nome com OUTRO telefone não é o paciente (mãe e filha dividem nome parecido): cadastra um novo e nunca reaproveita o do vizinho', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: '5500988887777' }] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, true);
  assert.deepEqual(s.chamadas, ['criarPaciente', 'marcar', 'cartao']);
  assert.equal(s.marcadas[0]!.idClient, 77);
});

test('mãe e filha: o MESMO sobrenome e o mesmo WhatsApp NÃO fazem do cadastro da mãe o da filha (e a consulta da mãe nunca é oferecida para remarcar)', async () => {
  const { d, s } = montar({
    pacientes: [{ idClient: 55, nome: 'Maria Silva', whatsapp: TEL }],
    consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })],
  });
  const r = await agendarNoCartao(d, entrada({ nome: 'Ana Silva' }));
  assert.equal(r.ok, true);
  assert.deepEqual(s.chamadas, ['criarPaciente', 'marcar', 'cartao'], 'cadastra a Ana; não mexe na consulta da Maria');
  assert.equal(s.marcadas[0]!.idClient, 77);
});

test('mesma pessoa pelo nome: primeiro nome igual e duas palavras em comum; só o sobrenome não basta', () => {
  assert.equal(mesmaPessoaPeloNome('Maria Teste Souza', 'maria souza teste'), true);
  assert.equal(mesmaPessoaPeloNome('Maria Teste Souza', 'Maria Teste'), true);
  assert.equal(mesmaPessoaPeloNome('Maria Teste Souza', 'Maria'), true, 'cadastro de uma palavra só: o primeiro nome basta');
  assert.equal(mesmaPessoaPeloNome('Ana Silva', 'Maria Silva'), false);
  assert.equal(mesmaPessoaPeloNome('Maria Silva', 'Maria Clara Souza'), false, 'só o primeiro nome em comum, com cadastro de várias palavras');
  assert.equal(mesmaPessoaPeloNome('Maria Silva', ''), false);
});

test('a busca por nome veio CHEIA (o paciente pode estar além do teto): não diz «não existe» nem cadastra de novo', async () => {
  const cheia = Array.from({ length: TETO_DA_BUSCA_POR_NOME }, (_, i) => ({ idClient: 1000 + i, nome: `Fulana ${i} Silva`, whatsapp: `55009111${String(i).padStart(5, '0')}` }));
  const { d, s } = montar({ pacientes: cheia });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'varios-cadastros');
  assert.match(!r.ok ? r.erro : '', /demais/);
  assert.deepEqual(s.chamadas, []);
});

test('dois cadastros que casam telefone e nome: recusa sem escolher um (o primeiro da busca nunca vira identidade)', async () => {
  const { d, s } = montar({
    pacientes: [
      { idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL },
      { idClient: 56, nome: 'MARIA  TESTE SOUZA', whatsapp: TEL },
    ],
  });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'varios-cadastros');
  assert.deepEqual(s.chamadas, []);
});

// ── a franquia recusa → o cartão NÃO é gravado ───────────────────────────────────────────────────

test('a franquia recusa o horário (409): NADA vai para o cartão, o motivo vem em português simples', async () => {
  const { d, s } = montar({ recusa: { erro: 'HTTP 409 horário ocupado', certa: true } });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.codigo, 'franquia-recusou');
  assert.match(!r.ok ? r.erro : '', /ocupado/);
  assert.doesNotMatch(!r.ok ? r.erro : '', /409|HTTP/);
  assert.deepEqual(s.gravacoes, [], 'o cartão não foi tocado');
  assert.deepEqual(s.contatos, []);
  assert.deepEqual(s.etiquetas, []);
  assert.deepEqual(s.notas, []);
});

test('queda no meio da marcação (recusa incerta): não diz «não marcou», manda conferir a agenda, e não grava o cartão', async () => {
  const { d, s } = montar({ recusa: { erro: 'timeout', certa: false } });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'franquia-fora');
  assert.match(!r.ok ? r.erro : '', /Confira na agenda/);
  assert.deepEqual(s.gravacoes, []);
});

test('origem ou tipo que a franquia não tem: recusa sem escrever nada', async () => {
  const a = montar();
  const r1 = await agendarNoCartao(a.d, entrada({ origem: 'TV' }));
  assert.equal(!r1.ok && r1.codigo, 'origem-invalida');
  const b = montar();
  const r2 = await agendarNoCartao(b.d, entrada({ tipo: 'Massagem' }));
  assert.equal(!r2.ok && r2.codigo, 'tipo-invalido');
  assert.deepEqual([...a.s.chamadas, ...b.s.chamadas], []);
});

test('só o primeiro nome, ou dia/horário malformados: recusa na entrada', async () => {
  const { d, s } = montar();
  assert.equal((await agendarNoCartao(d, entrada({ nome: 'Maria' }))).ok, false);
  assert.equal((await agendarNoCartao(d, entrada({ hora: '9h' }))).ok, false);
  assert.equal((await agendarNoCartao(d, entrada({ dia: '2026-02-31' }))).ok, false);
  assert.deepEqual(s.chamadas, []);
});

test('o cartão falha DEPOIS da franquia aceitar: avisa que marcou, pede para clicar de novo; clicar de novo termina sem marcar duas vezes', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], cartaoFalha: true });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'cartao-falhou');
  assert.equal(!r.ok && r.franquiaFez, true);
  assert.equal(s.marcadas.length, 1);
  // o Chatwoot voltou; a franquia agora já tem a consulta neste horário
  s.cartaoFalha = false;
  s.consultas = [consulta({ dia: '2026-12-15', hora: '09:30', idSchedule: 901 })];
  const r2 = await agendarNoCartao(d, entrada());
  assert.equal(r2.ok, true);
  assert.ok(r2.ok && r2.jaEstava);
  assert.equal(s.marcadas.length, 1, 'não marcou a segunda vez');
  assert.equal(s.gravacoes.length, 1, 'o cartão foi gravado agora');
});

// ── clique duplo e remarcar ──────────────────────────────────────────────────────────────────────

test('clique duplo no mesmo horário: a segunda chamada não cria nada na franquia, só refaz o cartão', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-15', hora: '09:30', idSchedule: 901 })] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, true);
  assert.ok(r.ok && r.jaEstava && !r.remarcou);
  assert.deepEqual(s.chamadas, ['cartao']);
});

test('remarcar: marca a NOVA primeiro, desmarca a antiga depois, e o cartão segue a nova', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })] });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00', atributos: { etapa: 'Agendado' } }));
  assert.equal(r.ok, true);
  assert.ok(r.ok && r.remarcou);
  assert.deepEqual(s.chamadas, ['marcar', 'desmarcar', 'cartao']);
  assert.equal(s.gravacoes[0]!.data_consulta, '2026-12-15');
  assert.match(s.notas[0]!, /remarcou/);
});

test('remarcar com a antiga que NÃO desmarca: grava a nova, avisa a recepção e o João (vaga presa)', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })], desmarcaFalha: true });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(r.ok, true);
  assert.equal(s.gravacoes.length, 1);
  assert.equal(s.avisosVagaPresa, 1);
  assert.ok(r.ok && r.avisos.some((a) => /não consegui desmarcar a antiga/.test(a)));
});

test('remarcar quando a nova NÃO é aceita: a antiga fica intacta (nunca zero consultas) e o cartão não muda', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })], recusa: { erro: '409', certa: true } });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(r.ok, false);
  assert.deepEqual(s.chamadas, ['marcar'], 'não desmarcou a antiga');
  assert.deepEqual(s.gravacoes, []);
});

test('paciente que já tem consulta e a tela não pediu para remarcar: recusa (evita duas consultas) e devolve a de pé', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'ja-tem-consulta');
  assert.equal(!r.ok && r.existente?.quando, '2026-12-16T15:00');
  assert.deepEqual(s.chamadas, []);
});

test('a consulta que a atendente ia remarcar mudou na clínica: recusa e manda reabrir', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-17', hora: '10:00', idSchedule: 801 })] });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(!r.ok && r.codigo, 'consulta-mudou');
  assert.deepEqual(s.chamadas, []);
});

test('outra consulta de TIPO diferente no mesmo horário não é «clique repetido»: não finge que já estava marcada', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-15', hora: '09:30', idSchedule: 802, categoryName: 'Sessão' })] });
  const r = await agendarNoCartao(d, entrada({ tipo: 'Avaliação' }));
  assert.ok(r.ok && !r.jaEstava);
  assert.ok(s.chamadas.includes('marcar'), 'a franquia é quem diz se o horário serve');
});

test('«remarcar» nunca desmarca uma sessão de tratamento, mesmo com o pedido apontando para ela', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 802, categoryName: 'Sessão' })] });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(!r.ok && r.codigo, 'consulta-mudou');
  assert.deepEqual(s.chamadas, []);
});

test('vaga presa e a atendente clica de novo: a segunda chamada TENTA DESMARCAR a antiga outra vez (não marca de novo)', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })], desmarcaFalha: true });
  await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(s.avisosVagaPresa, 1);
  // a franquia agora tem as duas (a nova e a antiga que não saiu); a clínica voltou a desmarcar
  s.consultas = [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 }), consulta({ dia: '2026-12-15', hora: '09:30', idSchedule: 901 })];
  s.desmarcaFalha = false;
  s.chamadas.length = 0;
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(r.ok, true);
  assert.ok(r.ok && r.jaEstava && r.remarcou);
  assert.deepEqual(s.chamadas, ['desmarcar', 'cartao'], 'não marcou de novo, desmarcou a antiga');
});

test('clique repetido numa consulta que o paciente já CONFIRMOU: o cartão continua «Confirmado» e a etapa não volta para «Agendado»', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-15', hora: '09:30', idSchedule: 901, idStatus: SPINE_STATUS.CONFIRMADO })] });
  const r = await agendarNoCartao(d, entrada({ atributos: { etapa: 'Confirmado' } }));
  assert.ok(r.ok && r.jaEstava);
  assert.equal(s.gravacoes[0]!.situacao_consulta, 'Confirmado');
  assert.equal('etapa' in s.gravacoes[0]!, false);
  assert.ok(r.ok && !r.avisos.some((a) => /etapa/.test(a)), 'sem aviso de etapa: é o esperado');
});

test('sessão de tratamento não conta como «a consulta» e não mexe na etapa', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800, categoryName: 'Sessão' })] });
  const r = await agendarNoCartao(d, entrada({ tipo: 'Sessão', atributos: { etapa: 'Tratamento' } }));
  assert.equal(r.ok, true);
  assert.equal('etapa' in s.gravacoes[0]!, false);
  assert.equal(s.gravacoes[0]!.situacao_consulta, 'Agendado');
});

// ── etapa, tipo, valor, origem ───────────────────────────────────────────────────────────────────

test('etapa: de Novo lead/Perdido vira Agendado; Tratamento, Alta e etapas já avançadas NÃO mudam (só os campos)', () => {
  assert.equal(etapaDoAgendamento({ etapa: 'Novo lead' }, 'Avaliação').etapa, 'Agendado');
  assert.equal(etapaDoAgendamento({ etapa: 'Perdido' }, 'Retorno').etapa, 'Agendado');
  assert.equal(etapaDoAgendamento({ etapa: 'Alta' }, 'Avaliação').etapa, null);
  assert.equal(etapaDoAgendamento({ etapa: 'Compareceu' }, 'Avaliação').etapa, null);
  assert.equal(etapaDoAgendamento({ etapa: 'Novo lead', funil: 'Tratamento' }, 'Avaliação').etapa, null);
  assert.equal(etapaDoAgendamento({ etapa: 'Novo lead', etapa_tratamento: 'Em sessões' }, 'Avaliação').etapa, null);
  assert.equal(etapaDoAgendamento({ etapa: 'Novo lead' }, 'Sessão').etapa, null);
});

test('o tipo vai ao cartão como a agenda automática o escreveria (Reavaliação → Avaliação): dois escritores, o MESMO valor', () => {
  const a = atributosDoCartao({ dia: '2026-12-15', hora: '09:30', tipo: 'Reavaliação', valor: null, quemAgendou: null, pagamento: null, observacao: null, etapa: null });
  assert.equal(a.categoria_consulta, 'Avaliação');
  assert.deepEqual(Object.keys(a).sort(), ['categoria_consulta', 'data_consulta', 'hora_consulta', 'situacao_consulta'], 'campo vazio não é gravado (nunca apaga o que a equipe pôs)');
});

test('quem marca pelo cartão é «Quente» — só quando a qualificação está VAZIA (a da equipe fica) e só se quem chama diz qual é a de agora', () => {
  const base = { dia: '2026-12-15', hora: '09:30', tipo: 'Avaliação', valor: null, quemAgendou: null, pagamento: null, observacao: null, etapa: 'Agendado' as const };
  assert.equal(atributosDoCartao({ ...base, qualificacaoAtual: '' }).qualificacao, 'Quente');
  assert.equal(atributosDoCartao({ ...base, qualificacaoAtual: '  ' }).qualificacao, 'Quente');
  for (const q of ['Quente', 'Frio']) assert.equal('qualificacao' in atributosDoCartao({ ...base, qualificacaoAtual: q }), false, q);
  // o Morno do sistema NÃO impede o Quente de quem a atendente acabou de marcar
  assert.equal(atributosDoCartao({ ...base, qualificacaoAtual: 'Morno' }).qualificacao, 'Quente');
  // a etapa: a que esta gravação põe (Agendado) ou, sem ela, a de agora; Compareceu/Fechou/Pós-consulta/Perdido/Frio SEM virar Agendado não ganham Quente (igual à agenda)
  for (const etapaAtual of ['Compareceu', 'Fechou', 'Pós-consulta', 'Perdido', 'Frio']) assert.equal('qualificacao' in atributosDoCartao({ ...base, etapa: null, etapaAtual, qualificacaoAtual: '' }), false, etapaAtual);
  for (const etapaAtual of ['', 'Sofia qualifica', 'Agendado', 'Confirmado']) assert.equal(atributosDoCartao({ ...base, etapa: null, etapaAtual, qualificacaoAtual: '' }).qualificacao, 'Quente', etapaAtual);
  // Frio/Perdido que o clique PROMOVE a Agendado (a decisão da pessoa que marcou) ganham o Quente junto da etapa
  assert.equal(atributosDoCartao({ ...base, etapa: 'Agendado', etapaAtual: 'Frio', qualificacaoAtual: '' }).qualificacao, 'Quente');
  assert.equal('qualificacao' in atributosDoCartao(base), false, 'sem a informação de agora não decide (o comportamento de antes)');
  // paciente em tratamento (Sessão / Retorno após tratamento) não é lead a qualificar
  for (const tipo of ['Sessão', 'Retorno após tratamento']) assert.equal('qualificacao' in atributosDoCartao({ ...base, tipo, qualificacaoAtual: '' }), false, tipo);
});

test('valor: aceita 250, 250,00 e 1.250,50; recusa lixo; vazio = sem valor', () => {
  assert.equal(lerValor('250'), 250);
  assert.equal(lerValor('250,00'), 250);
  assert.equal(lerValor('1.250,50'), 1250.5);
  assert.equal(lerValor('1.250'), 1250, 'ponto de milhar sem vírgula');
  assert.equal(lerValor('2.500'), 2500);
  assert.equal(lerValor('10.250'), 10250);
  assert.equal(lerValor('1.250.000'), 'invalido', 'acima de 100 mil não é valor de consulta');
  assert.equal(lerValor('12.5'), 12.5, 'ponto decimal');
  assert.equal(lerValor('12.50'), 12.5);
  assert.equal(lerValor(''), null);
  assert.equal(lerValor(null), null);
  assert.equal(lerValor('abc'), 'invalido');
  assert.equal(lerValor('-5'), 'invalido');
  assert.equal(lerValor('1e9'), 'invalido');
});

test('as 6 pílulas de origem: as mais usadas da franquia primeiro, depois as padrão; sempre nomes EXATOS da lista', () => {
  const comBi = maisUsadas(ORIGENS, [
    { nome: 'panfleto', total: 90 },
    { nome: 'GOOGLE', total: 50 },
    { nome: 'NÃO EXISTE', total: 999 },
    { nome: 'WHATSAPP', total: 0 },
  ]);
  assert.deepEqual(comBi, ['PANFLETO', 'GOOGLE', 'FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'INDICAÇÃO']);
  assert.equal(comBi.length, 6);
  assert.deepEqual(maisUsadas(ORIGENS, null), ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP', 'GOOGLE', 'INDICAÇÃO', 'IA SOFIA']);
  assert.deepEqual(maisUsadas([{ idSource: 1, name: 'FACEBOOK' }], null), ['FACEBOOK']);
});

test('a origem que este cartão gravou da última vez (origem_franquia) vale mais que o palpite do rastreio', () => {
  assert.deepEqual(origemSugerida({ origemDoContato: 'Meta Ads', origemDaFranquia: 'indicação', notasDaConversa: [], lista: ORIGENS }), { nome: 'INDICAÇÃO', porQue: 'anterior' });
  assert.deepEqual(origemSugerida({ origemDoContato: 'Meta Ads', origemDaFranquia: 'NÃO EXISTE MAIS', notasDaConversa: [], lista: ORIGENS }), { nome: 'FACEBOOK', porQue: 'contato' }, 'origem que saiu da lista da franquia não vale');
});

test('origem já marcada: contato Meta → FACEBOOK; contato Instagram → INSTAGRAM; sem origem, a nota «Veio do anúncio» → FACEBOOK; sem prova, nada', () => {
  const lista = ORIGENS;
  assert.deepEqual(origemSugerida({ origemDoContato: 'Meta Ads', notasDaConversa: [], lista }), { nome: 'FACEBOOK', porQue: 'contato' });
  assert.deepEqual(origemSugerida({ origemDoContato: 'Instagram', notasDaConversa: [], lista }), { nome: 'INSTAGRAM', porQue: 'contato' });
  assert.deepEqual(origemSugerida({ origemDoContato: '', notasDaConversa: ['📣 Veio do anúncio: Hérnia'], lista }), { nome: 'FACEBOOK', porQue: 'anuncio' });
  assert.deepEqual(origemSugerida({ origemDoContato: 'Panfleto', notasDaConversa: [], lista }), { nome: 'PANFLETO', porQue: 'contato' });
  assert.equal(origemSugerida({ origemDoContato: '', notasDaConversa: ['outra nota'], lista }), null);
  assert.equal(origemSugerida({ origemDoContato: 'Meta Ads', notasDaConversa: [], lista: [{ idSource: 3, name: 'WHATSAPP' }] }), null, 'a origem tem de existir na lista da franquia');
});

// ── a mensagem de confirmação ────────────────────────────────────────────────────────────────────

test('mensagem de confirmação: o formato da equipe, endereço e link da unidade, e linha sem dado SAI (nunca inventa)', () => {
  const m = mensagemDeConfirmacao({ nome: 'maria teste souza', dia: '2026-12-15', hora: '09:30', endereco: 'Rua das Flores, 10', mapa: 'https://maps.example/teste', atende: 'fisioterapeuta da clínica', valor: 250, pagamento: 'aguardando' });
  const linhas = m.split('\n');
  assert.equal(linhas[0], '✅ Agendamento confirmado, Maria!');
  assert.ok(linhas.some((l) => l.startsWith('⭐ Data: ') && l.includes('15')));
  assert.ok(linhas.includes('⏰ Horário: 09:30'));
  assert.ok(linhas.includes('📍 Local: Rua das Flores, 10'));
  assert.ok(linhas.includes('https://maps.example/teste'));
  assert.ok(linhas.includes('👨‍⚕️ Atendimento com fisioterapeuta da clínica'));
  assert.ok(linhas.includes('⏳ Chegue 15 minutos antes.'));
  assert.ok(linhas.some((l) => l.startsWith('💰 Valor: R$ 250')));
  const nua = mensagemDeConfirmacao({ nome: 'Maria Souza', dia: '2026-12-15', hora: '09:30', endereco: null, mapa: 'http://sem-https', atende: null });
  assert.doesNotMatch(nua, /📍|👨‍⚕️|💰|http/);
});

test('a confirmação volta pronta no resultado e o servidor NÃO tem porta de envio (a atendente revisa e envia)', async () => {
  const { d } = montar();
  assert.equal(Object.keys(d.cartao).some((k) => /envi|mandar|send|mensagem/i.test(k)), false);
  const r = await agendarNoCartao(d, entrada());
  assert.ok(r.ok && r.confirmacao.startsWith('✅ Agendamento confirmado, Maria!'));
});

// ── consultas de pé e recusas ────────────────────────────────────────────────────────────────────

test('consultas de pé: só agendada/confirmada/remarcada e só do futuro; desmarcada e atendida ficam de fora', () => {
  const lista = [
    consulta({ dia: '2026-12-15', hora: '09:00', idSchedule: 1 }),
    consulta({ dia: '2026-12-15', hora: '10:00', idSchedule: 2, idStatus: SPINE_STATUS.DESMARCADO }),
    consulta({ dia: '2026-12-15', hora: '11:00', idSchedule: 3, idStatus: SPINE_STATUS.ATENDIDO }),
    consulta({ dia: '2026-12-10', hora: '09:00', idSchedule: 4 }),
    consulta({ dia: '2026-12-17', hora: '09:00', idSchedule: 5, idStatus: SPINE_STATUS.REMARCADO }),
  ];
  assert.deepEqual(consultasDePe(lista, AGORA).map((c) => c.idSchedule), [1, 5]);
});

test('a trava de escrita da franquia (conta do Kommo dividida) vira «unidade não liberada», sem jargão', () => {
  const t = recusaEmPortugues('Esta conta do Kommo atende duas unidades (cada uma com a sua franquia) e esta escrita não conferiu a ⌂ Unidade de atendimento do cartão.');
  assert.match(t, /não está liberada/);
  assert.doesNotMatch(t, /Kommo|widget/);
});

test('a recusa da franquia vira português simples, sem código nem URL', () => {
  for (const cru of ['HTTP 409 conflito', 'Request failed 403 forbidden https://api.exemplo/x', 'token inválido 401', 'algo estranho']) {
    const t = recusaEmPortugues(cru);
    assert.doesNotMatch(t, /\b(409|403|401|HTTP|https?:)/);
    assert.ok(t.length > 20);
  }
});

// ── identidade do paciente: telefone igual E nome IDÊNTICO (a regra da casa); parecido é possível duplicado ──────────

test('nome IDÊNTICO pela normalização da franquia (maiúsculas, acento, espaços): acha o paciente e usa o cadastro dele', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'MARÍA  TESTE   SOUZA', whatsapp: TEL }] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, true);
  assert.ok(r.ok && !r.cadastrouPaciente, 'não cadastrou de novo');
  assert.equal(s.marcadas[0]!.idClient, 55);
});

for (const [digitado, naFranquia] of [['Maria Clara Silva', 'Maria Silva'], ['João Pedro Souza', 'João Souza']] as const) {
  test(`«${digitado}» × «${naFranquia}» no mesmo telefone é POSSÍVEL DUPLICADO: Remarcar recusa, nada é desmarcado nem gravado, o aviso mostra o nome da franquia`, async () => {
    const { d, s } = montar({ pacientes: [{ idClient: 55, nome: naFranquia, whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800 })] });
    const r = await agendarNoCartao(d, entrada({ nome: digitado, remarcarDe: '2026-12-16T15:00' }));
    assert.equal(!r.ok && r.codigo, 'cadastro-parecido');
    assert.equal(!r.ok && r.nomeNaFranquia, naFranquia);
    assert.ok(!r.ok && r.erro.includes(`«${naFranquia}»`) && r.erro.includes(`«${digitado}»`), `o aviso mostra os dois nomes: ${!r.ok && r.erro}`);
    assert.match(!r.ok ? r.erro : '', /recepção/);
    assert.deepEqual(s.chamadas, [], 'nem cadastrou, nem marcou, nem desmarcou, nem tocou no cartão');
    assert.deepEqual(s.gravacoes, []);
    assert.deepEqual(s.etiquetas, []);
    assert.deepEqual(s.notas, []);
  });
}

test('cadastro PARECIDO e a atendente só quer cadastrar e agendar: também recusa (não grava no cadastro existente nem cria um duplicado)', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Silva', whatsapp: TEL }] });
  const r = await agendarNoCartao(d, entrada({ nome: 'Maria Clara Silva' }));
  assert.equal(!r.ok && r.codigo, 'cadastro-parecido');
  assert.deepEqual(s.chamadas, []);
  assert.deepEqual(s.marcadas, []);
});

test('um cadastro IDÊNTICO ao lado de um parecido: vale o idêntico (o parecido é outra pessoa)', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 56, nome: 'Maria Teste', whatsapp: TEL }, { idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(r.ok, true);
  assert.equal(s.marcadas[0]!.idClient, 55);
});

test('parecido em OUTRO telefone não é aviso: só vale o mesmo telefone inteiro', async () => {
  const { d } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Silva', whatsapp: '5500977776666' }] });
  const r = await agendarNoCartao(d, entrada({ nome: 'Maria Clara Silva' }));
  assert.equal(r.ok, true);
});

// ── só a AVALIAÇÃO se remarca daqui ──────────────────────────────────────────────────────────────

for (const categoryName of ['Retorno após tratamento', 'Retorno com exames', null]) {
  test(`remarcarDe apontando para consulta que não é avaliação (${categoryName ?? 'sem tipo'}): recusa e NADA é desmarcado, nem por pedido montado à mão`, async () => {
    const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800, categoryName })] });
    const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
    assert.equal(!r.ok && r.codigo, 'nao-remarcavel');
    assert.equal(!r.ok && r.existente, undefined, 'a tela não recebe a consulta para oferecer «Remarcar»');
    assert.deepEqual(s.chamadas, []);
  });
}

test('paciente com «Retorno» de pé e uma avaliação nova sem remarcar: recusa dizendo que ela não se remarca por aqui (sem oferecer «Remarcar»)', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800, categoryName: 'Retorno' })] });
  const r = await agendarNoCartao(d, entrada());
  assert.equal(!r.ok && r.codigo, 'nao-remarcavel');
  assert.deepEqual(s.chamadas, []);
});

test('«Reavaliação» é avaliação: remarca como a avaliação', async () => {
  const { d, s } = montar({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [consulta({ dia: '2026-12-16', hora: '15:00', idSchedule: 800, categoryName: 'Reavaliação' })] });
  const r = await agendarNoCartao(d, entrada({ remarcarDe: '2026-12-16T15:00' }));
  assert.equal(r.ok, true);
  assert.deepEqual(s.chamadas, ['marcar', 'desmarcar', 'cartao']);
});

// ── telefone ─────────────────────────────────────────────────────────────────────────────────────

test('telefone curto (menos de 10 dígitos): recusa antes de falar com a franquia', async () => {
  const { d, s } = montar();
  for (const telefone of ['', '12345', '+55 63 9999']) {
    const r = await agendarNoCartao(d, entrada({ telefone }));
    assert.equal(!r.ok && r.codigo, 'dados-invalidos', telefone);
  }
  assert.deepEqual(s.chamadas, []);
});
