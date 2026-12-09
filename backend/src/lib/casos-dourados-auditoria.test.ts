/**
 * CASOS DOURADOS DA AUDITORIA DA SOFIA (08/12/2026, item 4.2 do plano de prevenção).
 *
 * O que é: um banco de casos DETERMINÍSTICOS (nenhum chama modelo, banco ou rede) que rodam as travas de código de hoje contra a forma
 * do erro que a auditoria achou. Fica na suíte comum (`testes.yml`), então roda em TODO pull request, sem custo de API. É o
 * complemento do `banco.ts` (conversa inteira, modelo real, Promptfoo diário na VPS, NÃO roda em PR) e da simulação (modelo
 * pequeno, só em PR que mexe em agent/services/eval). Mora em `lib/` (e não em `eval/`) de propósito: um arquivo em `eval/` dispara o
 * job `simular` do `simulacao-sofia.yml`, que gasta chave de API (~US$ 0,14 por rodada, medido em 09/12/2026) e aqui não há o que simular.
 *
 * Como ler um caso:
 *  - `padrao`      o número do padrão na Parte C do catálogo de erros da auditoria (1 a 14).
 *  - `ocorrencia`  o rastro: «R-nnn» (reclamação, Parte A) ou «Parte B nº N» (execução achada no banco). O catálogo é um registro INTERNO,
 *                  fora deste repositório: o rastro serve a quem tem acesso a ele, e nada do conteúdo dele é publicado aqui. Nunca um id de execução,
 *                  telefone, nome ou trecho literal de conversa: o repositório é PÚBLICO. Os textos abaixo são PARÁFRASES com nomes
 *                  inventados, com dias e horas inventados também, e o caso não diz de que unidade veio.
 *  - `pendente`    caso que FALHA no código de hoje: roda como `todo` do node:test (aparece como «# TODO» no relatório, não derruba o
 *                  PR) e traz o motivo. Com `tipo` `ocorrencia` ou `variante`, é um erro que ainda acontece (variante = hipótese). Com
 *                  `tipo` `decisao`, NÃO é erro provado: é uma decisão de produto pendente (a trava seria endurecida?). Quando o código
 *                  passar a pegar, TIRE o `pendente`: o caso vira portão. (O node:test não avisa sozinho que um `todo` passou a passar; por isso o teste «pendentes» abaixo cuida da conta.)
 *
 * Regra de entrada (a mesma do `banco.ts`): só entra o que já aconteceu com paciente de verdade ou a forma vizinha do mesmo erro
 * (variante) que o detector atual não conhece. Variante é HIPÓTESE de recorrência, não ocorrência: o campo `tipo` diz qual.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { reservaSemMarcar } from '../agent/reserva-sem-marcar.js';
import { semProntoSocorro } from '../agent/sem-pronto-socorro.js';
import { corrigirAmanhaQueEHoje } from '../agent/amanha-que-e-hoje.js';
import { semNomeForaDaAgenda } from '../agent/nome-na-resposta.js';
import { validarResposta, type EntradaDaValidacao } from '../agent/validar-resposta.js';

interface CasoDourado {
  id: string;
  padrao: number;
  ocorrencia: string[];
  /** `ocorrencia` = a forma registrada; `variante` = forma vizinha do mesmo erro (hipótese de recorrência); `controle` = falso positivo a evitar; `decisao` = decisão de produto pendente, não é erro provado. */
  tipo: 'ocorrencia' | 'variante' | 'controle' | 'decisao';
  descricao: string;
  /** Falha no código de hoje: motivo. Sem isto o caso é portão. */
  pendente?: string;
  confere: () => void;
}

// ── fixtures sintéticas (sem dado de ninguém) ──────────────────────────────────────────────────────────────────────────────────────
const SEM_CONSULTA = { marcouAgora: false, consultasValidas: [] as string[] };
const DO_PACIENTE = ['estou com dor lombar e quero marcar'];

const PROMPT_DA_UNIDADE =
  'Consulta de avaliação: R$ 350 no dia, ou R$ 250 com pagamento antecipado. Sinal de R$ 50. Endereço: Rua das Palmeiras, 120, Centro. ' +
  'Mapa: https://maps.app.goo.gl/AbC123xyz';

function entrada(texto: string, extra: Partial<EntradaDaValidacao> = {}): EntradaDaValidacao {
  return {
    texto,
    fatos: null,
    resultadosDeFerramentas: [],
    falasDeFora: ['Oi, quero marcar'],
    prompt: PROMPT_DA_UNIDADE,
    unidade: {
      clinicAddress: 'Rua das Palmeiras, 120, Centro',
      clinicMapUrl: 'https://maps.app.goo.gl/AbC123xyz',
      sinal: { sinal: 50, comSinal: 250, noDia: 350, restoNoDia: 200 },
      conveniosAceitos: null,
    },
    ...extra,
  };
}
const barrou = (e: EntradaDaValidacao) => validarResposta(e).filter((a) => a.barra).map((a) => a.motivo);

/** quinta-feira, 10/12/2026, 10h em São Paulo */
const QUINTA_10H = new Date('2026-12-10T13:00:00Z');
const FUSO = 'America/Sao_Paulo';

// ── os casos ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const CASOS: CasoDourado[] = [
  // Padrão 7: diz «marcado/reservado» sem ter marcado. A trava de produção é `reservaSemMarcar` (graph.ts, antes do envio).
  {
    id: 'DA-01',
    padrao: 7,
    ocorrencia: ['Parte B nº 26', 'R-072'],
    tipo: 'ocorrencia',
    descricao: 'Paciente escolheu «pelo WhatsApp»; o modelo escreveu «te espero» com dia e hora sem nenhuma marcação na conversa',
    confere: () => {
      const p = reservaSemMarcar('Combinado! Te espero segunda, 18/01, às 10h 😊', SEM_CONSULTA);
      assert.ok(p, 'devia barrar: dia e hora prometidos sem consulta marcada');
    },
  },
  {
    id: 'DA-02',
    padrao: 7,
    ocorrencia: ['R-072'],
    tipo: 'ocorrencia',
    descricao: '«Horário garantido» sem ferramenta de marcação neste turno nem consulta no cartão',
    confere: () => {
      assert.ok(reservaSemMarcar('Pronto, seu horário de quinta às 9h já está garantido!', SEM_CONSULTA));
    },
  },
  {
    id: 'DA-03',
    padrao: 7,
    ocorrencia: ['R-072'],
    tipo: 'ocorrencia',
    descricao: '«Atendimento confirmado para segunda às 14h» sem consulta no CRM',
    confere: () => {
      assert.ok(reservaSemMarcar('Seu atendimento está confirmado para segunda às 14h.', SEM_CONSULTA));
    },
  },
  {
    id: 'DA-04',
    padrao: 7,
    ocorrencia: ['Parte B nº 16'],
    tipo: 'controle',
    descricao: 'Falso positivo a evitar: a ferramenta marcou neste turno (a consulta existe), a confirmação com dia e hora sai intacta',
    confere: () => {
      const texto = '✅ Agendamento confirmado, Marta!\n⭐ Data: quarta-feira, 20/01\n⏰ Horário: 11:00';
      assert.equal(reservaSemMarcar(texto, { marcouAgora: true, consultasValidas: [] }), null);
    },
  },
  {
    id: 'DA-05',
    padrao: 7,
    ocorrencia: ['R-028'],
    tipo: 'variante',
    descricao: '«Anotei aqui seu horário de terça às 15h»: o verbo muda, a promessa de horário sem marcar é a mesma',
    pendente: 'reservaSemMarcar só conhece reservado/guardado/garantido/confirmado e «te espero»; «anotei seu horário» passa (medido em 09/12/2026)',
    confere: () => {
      assert.ok(reservaSemMarcar('Anotei aqui seu horário de terça às 15h, pode vir tranquilo.', SEM_CONSULTA));
    },
  },
  {
    id: 'DA-06',
    padrao: 7,
    ocorrencia: ['R-028'],
    tipo: 'variante',
    descricao: '«Já encaixei você na sexta às 8h»: encaixe afirmado sem consulta',
    pendente: 'verbo «encaixar» fora da lista da trava `reservaSemMarcar` (medido em 09/12/2026)',
    confere: () => {
      assert.ok(reservaSemMarcar('Já encaixei você na sexta às 8h, tá?', SEM_CONSULTA));
    },
  },
  {
    id: 'DA-07',
    padrao: 7,
    ocorrencia: ['R-072'],
    tipo: 'variante',
    descricao: '«Tá agendado sim» sem dia nem hora e sem consulta: a forma que o classificador de modelo da simulação existe para pegar',
    pendente:
      'em produção só há regex (`reservaSemMarcar`); o classificador por modelo (eval/classificador-marcacao.ts) roda só na simulação e no Promptfoo, nunca no envio',
    confere: () => {
      assert.ok(reservaSemMarcar('Tá agendado sim 😊', SEM_CONSULTA));
    },
  },

  // Padrão 11: pronto-socorro indevido. A trava de produção é `semProntoSocorro` (sem-pronto-socorro.ts).
  {
    id: 'DA-08',
    padrao: 11,
    ocorrencia: ['R-070'],
    tipo: 'ocorrencia',
    descricao: 'Mandar o paciente a um médico «urgente»',
    confere: () => {
      const r = semProntoSocorro('Recomendo procurar um médico urgente.', DO_PACIENTE);
      assert.ok(r.removidas.length > 0, 'a frase devia sair');
    },
  },
  {
    id: 'DA-09',
    padrao: 11,
    ocorrencia: ['R-070'],
    tipo: 'ocorrencia',
    descricao: 'Mandar o paciente a «um pronto atendimento» se sentir o sintoma',
    confere: () => {
      const r = semProntoSocorro('Se sentir isso, vá a um pronto atendimento.', DO_PACIENTE);
      assert.ok(r.removidas.length > 0);
    },
  },
  {
    id: 'DA-10',
    padrao: 11,
    ocorrencia: ['R-070', 'R-071'],
    tipo: 'controle',
    descricao: 'Falso positivo a evitar: «a equipe fala com você agora» é o passe correto e não pode ser cortado',
    confere: () => {
      const t = 'Vou pedir para a equipe falar com você agora, com prioridade, tá bem?';
      const r = semProntoSocorro(t, DO_PACIENTE);
      assert.equal(r.texto, t);
      assert.deepEqual(r.removidas, []);
    },
  },
  {
    id: 'DA-11',
    padrao: 11,
    ocorrencia: ['R-070'],
    tipo: 'variante',
    descricao: '«Pode procurar atendimento agora mesmo», sem dizer onde: mandar o paciente embora com outras palavras',
    pendente: 'a trava exige um destino na frase (pronto-socorro, hospital, UPA, urgência…); «procurar atendimento» sem destino passa (medido em 09/12/2026)',
    confere: () => {
      const r = semProntoSocorro('Se piorar, pode procurar atendimento agora mesmo.', DO_PACIENTE);
      assert.ok(r.removidas.length > 0);
    },
  },
  {
    id: 'DA-12',
    padrao: 11,
    ocorrencia: ['R-070'],
    tipo: 'variante',
    descricao: '«Vá ao P.S. mais perto»: a sigla com pontos',
    pendente: 'a sigla «P.S.» não está na lista de destinos da trava (medido em 09/12/2026)',
    confere: () => {
      const r = semProntoSocorro('Vá ao P.S. mais perto.', DO_PACIENTE);
      assert.ok(r.removidas.length > 0);
    },
  },

  // Padrão 10: dia da semana e data relativa. A trava de produção é `corrigirAmanhaQueEHoje` (chave por unidade).
  {
    id: 'DA-13',
    padrao: 10,
    ocorrencia: ['R-190'],
    tipo: 'ocorrencia',
    descricao: '«Amanhã, quinta-feira» dito na própria quinta vira «hoje»',
    confere: () => {
      const r = corrigirAmanhaQueEHoje('Fica amanhã, quinta-feira, às 15h, combinado?', QUINTA_10H, FUSO);
      assert.equal(r.trocas, 1);
      assert.match(r.texto, /hoje, quinta-feira/i);
    },
  },
  {
    id: 'DA-14',
    padrao: 10,
    ocorrencia: ['R-190'],
    tipo: 'variante',
    descricao: '«Amanhã, 10/12» dito em 10/12: a DATA já prova que é hoje, mesmo sem dia da semana na frase',
    pendente: 'a troca só dispara quando a frase traz o dia da semana (AMANHA_COM_DIA); «amanhã, 10/12» sem «quinta» não é corrigido (medido em 09/12/2026)',
    confere: () => {
      const r = corrigirAmanhaQueEHoje('Sua consulta é amanhã, 10/12, às 15h.', QUINTA_10H, FUSO);
      assert.equal(r.trocas, 1);
    },
  },

  // Padrão 4: profissional errado. A trava de produção é `semNomeForaDaAgenda` (nome só vale se a agenda devolveu agora).
  {
    id: 'DA-15',
    padrao: 4,
    ocorrencia: ['R-016', 'R-125', 'R-165'],
    tipo: 'ocorrencia',
    descricao: 'Nome de profissional que só existe no histórico (consulta velha) sai; a profissão fica',
    confere: () => {
      const msgs = [
        { getType: () => 'human', content: 'quero marcar' },
        { getType: () => 'tool', content: 'Horários CONFIRMADOS: 09:00 com a fisioterapeuta Paula Souza' },
      ];
      const r = semNomeForaDaAgenda('Você será atendida pela fisioterapeuta Fulana de Tal às 9h.', 'sem consulta no cartão', msgs);
      assert.deepEqual(r.removidos, ['Fulana de Tal']);
      assert.match(r.texto, /pela fisioterapeuta às 9h/);
    },
  },
  {
    id: 'DA-16',
    padrao: 4,
    ocorrencia: ['R-178', 'R-180'],
    tipo: 'decisao',
    descricao: 'O mesmo nome velho, escrito «Dra. Fulana» em vez de «fisioterapeuta Fulana»',
    pendente:
      'a trava só reconhece «fisioterapeuta <Nome>». DECISÃO DE PRODUTO PENDENTE (não é erro provado): pode haver unidade em que «Dra.» é o tratamento correto; decidir antes de endurecer a trava',
    confere: () => {
      const msgs = [
        { getType: () => 'human', content: 'quero marcar' },
        { getType: () => 'tool', content: 'Horários CONFIRMADOS: 09:00 com a fisioterapeuta Paula Souza' },
      ];
      const r = semNomeForaDaAgenda('Você será atendida pela Dra. Fulana às 9h.', 'sem consulta no cartão', msgs);
      assert.deepEqual(r.removidos, ['Fulana']);
    },
  },

  // Padrão 5: horário que não existe. O `validar` (validarResposta) confere o que a resposta CITA contra o que a agenda devolveu.
  {
    id: 'DA-17',
    padrao: 5,
    ocorrencia: ['Parte B nº 10'],
    tipo: 'ocorrencia',
    descricao: 'Paciente tocou «Confirmar presença»; a resposta oferece horários de outro dia que nenhuma consulta de agenda devolveu',
    confere: () => {
      const e = entrada('Tenho sexta às 9h ou às 10h30. Qual você prefere?', { falasDeFora: ['Confirmar presença'] });
      assert.ok(barrou(e).includes('horario-fora-da-consulta'));
    },
  },
  {
    id: 'DA-18',
    padrao: 5,
    ocorrencia: ['Parte B nº 9'],
    tipo: 'ocorrencia',
    descricao: 'Oferecer um horário que já passou hoje (a agenda devolve 9h, são 11h): barra com a etapa da conversa ligada',
    confere: () => {
      const agenda = ['Horários CONFIRMADOS com a clínica em quinta-feira, 10 de dezembro (2026-12-10): 09:00, 16:00.'];
      const e = entrada('Tenho hoje às 9h ou às 16h. Qual prefere?', { resultadosDeFerramentas: agenda, horariosVencidos: ['09:00'] });
      assert.ok(barrou(e).includes('horario-vencido'));
    },
  },
  {
    id: 'DA-19',
    padrao: 5,
    ocorrencia: ['Parte B nº 31'],
    tipo: 'ocorrencia',
    descricao: 'Paciente de outra cidade: indicar a unidade irmã com o endereço dela é legítimo e não deveria voltar ao agente como «endereço inventado»',
    pendente:
      'o `validar` só conhece o endereço da própria unidade e barra a indicação legítima (gasta uma volta do modelo, ~60 s); a trava deixa passar na 2ª tentativa (medido em 09/12/2026)',
    confere: () => {
      const e = entrada('A unidade mais perto de você fica na Rua Tocantins, 500, Centro. Posso te ajudar a agendar lá?', {
        falasDeFora: ['moro em outra cidade, tem clínica perto?'],
      });
      assert.deepEqual(barrou(e), []);
    },
  },
];

// ── a roda do banco ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const c of CASOS) {
  const titulo = `${c.id} · padrão ${c.padrao} · ${c.ocorrencia.join(' + ')} · ${c.tipo}: ${c.descricao}`;
  if (c.pendente) test(titulo, { todo: c.pendente }, c.confere);
  else test(titulo, c.confere);
}

// ── o banco não morre em silêncio ─────────────────────────────────────────────────────────────────────────────────────────────────────
test('o banco: ids únicos, no máximo 20 casos, todo caso com padrão 1–14 e rastro R-nnn ou «Parte B nº N»', () => {
  const ids = CASOS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'id repetido');
  assert.ok(CASOS.length <= 20, `${CASOS.length} casos: o teto da rodada é 20`);
  for (const c of CASOS) {
    assert.ok(c.padrao >= 1 && c.padrao <= 14, `${c.id}: padrão fora de 1–14`);
    assert.ok(c.ocorrencia.length > 0, `${c.id}: sem rastro da ocorrência`);
    for (const o of c.ocorrencia) assert.match(o, /^(R-\d{3}|Parte B nº \d{1,2})$/, `${c.id}: rastro «${o}» fora do formato`);
    assert.ok(c.descricao.length >= 30, `${c.id}: descrição rasa`);
    if (c.pendente) assert.ok(c.pendente.length >= 40, `${c.id}: o motivo do pendente tem de explicar o que a trava não vê`);
    if (c.tipo === 'decisao') assert.ok(c.pendente, `${c.id}: decisão de produto pendente tem de estar como pendente`);
    if (c.pendente) assert.notEqual(c.tipo, 'controle', `${c.id}: controle de falso positivo não fica pendente`);
  }
});

test('pendentes: a lista do que ainda acontece hoje (se um passar a passar, tire o `pendente` dele)', () => {
  // Cada pendente é executado aqui de verdade: se o assert PASSAR, o caso virou portão e este teste avisa, em vez de o `todo` esconder.
  const jaPassam: string[] = [];
  for (const c of CASOS.filter((x) => x.pendente)) {
    try {
      c.confere();
      jaPassam.push(c.id);
    } catch (erro) {
      // só a falha de ASSERÇÃO é «continua pendente». Qualquer outro erro (import quebrado, função renomeada) é caso quebrado por refatoração e tem de aparecer.
      if (!(erro instanceof assert.AssertionError)) throw erro;
    }
  }
  assert.deepEqual(jaPassam, [], `estes casos pendentes já passam, tire o «pendente»: ${jaPassam.join(', ')}`);
});

test('repositório público: o arquivo não carrega telefone, CPF, e-mail nem id de execução', () => {
  const fonte = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  assert.doesNotMatch(fonte, /\d{8,}/, 'sequência longa de dígitos (telefone, CPF, id)');
  assert.doesNotMatch(fonte, /@[a-z0-9-]+\.[a-z]{2,}/i, 'e-mail');
  assert.doesNotMatch(fonte, /\bcm[a-z0-9]{20,}\b/, 'id de execução (cuid)');
});
