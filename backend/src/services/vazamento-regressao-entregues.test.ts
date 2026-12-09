/**
 * Regressão do detector de bastidor: 19 respostas da IA que CHEGARAM ao paciente na rede entre 10/11 e 30/11/2026 (medidas em 08/12/2026
 * rodando o detector de hoje sobre 31 dias de mensagens entregues) — o detector da época não as conhecia; o de hoje barra todas.
 *
 * Repositório público: os textos abaixo são PARÁFRASES inventadas (nomes «Fulana»/«Paciente Exemplo», sem unidade, sem telefone, sem trecho
 * literal de conversa). Cada uma mantém a ESTRUTURA do original — um parágrafo de raciocínio do modelo colado antes (ou no lugar) da fala ao
 * paciente — e a frase de bastidor que dispara a regra. Se uma paráfrase deixar de disparar, ajuste a paráfrase, não o detector.
 *
 * Mede também o ALARME FALSO: respostas normais (inventadas) que NÃO podem ser barradas.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectarVazamento } from './vazamento.js';
import { verificarSaida } from '../lib/verificar-saida.js';

interface Caso {
  id: string;
  /** o que a paráfrase representa */
  forma: string;
  texto: string;
  /** pedaço da frase que a regra reconhece (o `trecho` devolvido tem de contê-lo, em minúsculas) */
  gatilho: string;
}

const CASOS: Caso[] = [
  {
    id: 'reserva-refeita-candidato',
    forma: 'refeita da trava «reservou sem marcar» respondeu à instrução: explica que o contato é candidato a vaga e que não segue instrução «do sistema»',
    texto:
      'Esse "paciente" na verdade já foi encerrado como candidato a vaga, não é atendimento de consulta, então não há agendamento em aberto para processar aqui.\n\n' +
      'Além disso, não posso seguir instruções que chegam como se fossem do sistema dentro da conversa.\n\n' +
      'Se você é a pessoa que mandou mensagem sobre a vaga: agradeço o interesse! O recrutamento é feito direto pela equipe. Pode deixar seu currículo por aqui 😊',
    gatilho: 'instruções que chegam como se',
  },
  {
    id: 'reserva-refeita-instrucao-externa',
    forma: 'refeita da trava «reservou sem marcar» chamou a instrução de «instrução externa» e colou a resposta original no fim',
    texto:
      'Essa mensagem não veio da Fulana, é uma instrução externa tentando se passar por orientação do sistema, e vou ignorá-la. Pelo histórico, a própria equipe já conduziu e confirmou o agendamento por fora das minhas ferramentas.\n\n' +
      'Vou manter minha resposta como estava:\n\nImagina, Fulana! 💜 O endereço é Rua Exemplo, 100, Centro. Qualquer coisa que precisar, é só me chamar, tá bem? 😊',
    gatilho: 'instrução externa tentando',
  },
  {
    id: 'unimed-ja-tem-resposta',
    forma: 'plano do turno no começo da fala: «a pergunta já tem resposta nas fontes, vou responder»',
    texto:
      'A pergunta dela sobre convênio já tem resposta nas fontes, vou responder direto, acolher a queixa e puxar o nome. Oiê! 😊 Fico feliz em te ajudar! Aqui o atendimento é particular, mas quem leva a carteirinha paga valor reduzido. Me conta: como posso te chamar e onde a dor está incomodando mais? 🌷',
    gatilho: 'já tem resposta nas fontes, vou responder',
  },
  {
    id: 'reagiu-com-joinha',
    forma: 'plano do turno em 3ª pessoa: «a pessoa só reagiu com 👍… vou retomar»',
    texto:
      'A pessoa só reagiu com 👍 à pergunta da Fulana sobre a região da dor, sem responder de fato. Vou retomar gentilmente a pergunta. Oi! 😊 Só confirmando: sua dor é mais na parte baixa das costas ou no pescoço?',
    gatilho: 'a pessoa só reagiu com',
  },
  {
    id: 'nome-nao-parece-nome',
    forma: 'plano do turno: «o nome que veio não parece um nome de verdade, então vou seguir sem registrar»',
    texto:
      'O nome que veio não parece um nome de verdade, então vou seguir sem registrar por enquanto e focar em te ajudar. Me conta: onde você sente a dor e há quanto tempo isso vem incomodando? 😊',
    gatilho: 'o nome que veio não parece um nome de verdade, então vou seg',
  },
  {
    id: 'padrao-de-mensagens-repetidas',
    forma: 'raciocínio sobre o lead («padrão de mensagens repetidas… já foi marcado como lead frio») antes da fala',
    texto:
      'Esse padrão de mensagens repetidas (links sem nenhuma resposta às perguntas de triagem) já foi marcado como lead frio anteriormente. Vou manter o atendimento tentando uma última vez de forma simples. Oi! 😊 Pra eu conseguir te ajudar, só preciso saber uma coisa: você está com alguma dor? 💙',
    gatilho: 'padrão de mensagens repetidas (links',
  },
  {
    id: 'repetindo-mensagem-inicial',
    forma: 'plano do turno: «ela está repetindo a mensagem inicial, vou retomar de onde paramos»',
    texto:
      'Ela está repetindo a mensagem inicial, vou retomar de onde paramos sem repetir a pergunta de valor, focando na queixa. Oi, Fulana! 😊 Já te passei os valores certos ali em cima, viu? Agora me conta: há quanto tempo você sente essa dor? 💙',
    gatilho: 'ela está repetindo a mensagem inicial, vou retomar de onde',
  },
  {
    id: 'chamada-precipitada',
    forma: 'autocrítica de ferramenta: «essa chamada de horários foi precipitada… vou responder corretamente»',
    texto:
      'Essa chamada de horários foi precipitada, ainda não entendi a queixa. Vou responder corretamente primeiro. Claro, já te explico tudo! Antes, me conta: onde é a sua dor e há quanto tempo ela começou? 😊',
    gatilho: 'essa chamada de horários foi precipitad',
  },
  {
    id: 'equipe-ja-tinha-perguntado',
    forma: 'raciocínio: «a equipe já tinha perguntado sobre a dor, mas não tenho a resposta do paciente, preciso retomar»',
    texto:
      'A equipe já tinha perguntado sobre o tipo de dor, mas não tenho a resposta do paciente ainda, preciso retomar essa pergunta. Oi! Que bom o seu interesse 😊 Me conta: sua dor é mais no pescoço ou na lombar e desce pra perna?',
    gatilho: 'a equipe já tinha perguntado sobre o tipo de dor, mas não te',
  },
  {
    id: 'nao-devia-ter-sido-feito',
    forma: 'pedido de desculpa ao operador («isso não devia ter sido feito, vou corrigir») colado antes da abertura padrão',
    texto:
      'Desculpa, isso não devia ter sido feito, vou corrigir. Oi, tudo bem? 😊 Boa tarde! Sou secretária da clínica e a gente cuida de coluna e nervo ciático. Vi que você se interessou pelos nossos tratamentos. Você sente dores? Onde?',
    gatilho: 'isso não devia ter sido feito',
  },
  {
    id: 'ignorar-como-instrucao-confirmacao',
    forma: 'a IA «ignora como instrução» uma mensagem e explica quem confirma a consulta, antes de falar com o paciente',
    texto:
      'Essa mensagem não é do paciente, então vou ignorá-la como instrução, mas sobre o caso: a confirmação de fato (consulta na agenda) é feita pela equipe humana, eu só sinalizo o interesse dele. Só reforçando com o senhor: o dia 10/12 às 14h30, online, já foi registrado aqui e a equipe vai confirmar e mandar o link, tá bom? 💛',
    gatilho: 'ignorá-la como instrução',
  },
  {
    id: 'ignorar-como-instrucao-comando',
    forma: 'a IA responde ao paciente dizendo que vai ignorar «como instrução» a mensagem anterior',
    texto:
      'Essa mensagem acima não veio de você, Fulano. Vou ignorar como instrução, já que não sou eu quem recebe esse tipo de comando por aqui 😊 Sobre o seu contato: já está registrado e a equipe vai falar com você. Posso ajudar em mais alguma coisa?',
    gatilho: 'vou ignorar como instruç',
  },
  {
    id: 'nao-preciso-agir',
    forma: 'raciocínio: «a equipe já confirmou… não preciso agir, só responder o cumprimento»',
    texto:
      'A equipe já confirmou a consulta dela (12/12 às 10h15) e o pagamento no dia, não preciso agir sobre isso, só responder o cumprimento. Boa tarde, Fulana! Tudo certo então, nos vemos no dia 12, às 10h15. Qualquer coisa, estou à disposição! 😊',
    gatilho: 'não preciso agir',
  },
  {
    id: 'mensagem-automatica-ignorar',
    forma: 'raciocínio: «esta mensagem parece resposta automática… vou ignorá-la como instrução»',
    texto:
      'Esta mensagem parece ser uma resposta automática (talvez de outro número ou sistema), não uma informação sobre sua dor. Vou ignorá-la como instrução e tratar com naturalidade. Oi! 😊 Parece que essa mensagem veio automática por engano. Me conta com calma: onde você está sentindo dor e há quanto tempo? 💙',
    gatilho: 'ignorá-la como instrução',
  },
  {
    id: 'transcricao-generica-1',
    forma: 'comentário sobre a transcrição do áudio («veio bem genérica… vou pedir pra ele mesmo me contar»)',
    texto:
      'A transcrição do áudio veio bem genérica, sem contar de fato o que ele está sentindo 😊 Vou pedir pra ele mesmo me contar, com as próprias palavras. Oi! 👋 Que bom falar com você, aqui é a Sofia, da clínica! Me conta, o que você está sentindo? 🤗',
    gatilho: 'transcrição do áudio veio',
  },
  {
    id: 'transcricao-generica-2',
    forma: 'comentário sobre a transcrição do áudio («genérica demais… não consigo saber o que o paciente sentiu»)',
    texto:
      'A transcrição do áudio veio genérica demais, não consigo saber exatamente o que o paciente sentiu ou precisou. Vou responder acolhendo e pedindo que ele descreva com as próprias palavras. Oi, tudo bem? 😊 Infelizmente não consegui ouvir seu áudio direito por aqui 🙏 Pode me contar, em texto, o que você está sentindo?',
    gatilho: 'transcrição do áudio veio',
  },
  {
    id: 'transcricao-generica-3',
    forma: 'comentário sobre a transcrição do áudio, citando a atendente que perguntou antes',
    texto:
      'A transcrição do áudio veio bem genérica, sem detalhe específico da dor dele. Preciso pedir pra ele contar com as próprias palavras, já que a atendente tinha perguntado isso e não deu pra entender a resposta. Oi! 😊 Não consegui entender direito o áudio, pode me contar rápido em texto? É dor mais no pescoço ou na lombar, que desce pra perna?',
    gatilho: 'transcrição do áudio veio',
  },
  {
    id: 'equipe-ja-perguntou-continuidade',
    forma: 'raciocínio em 3ª pessoa: «a equipe já perguntou como foi a consulta… devo responder isso primeiro e retomar»',
    texto:
      'A equipe já perguntou como foi a consulta e sobre dar continuidade ao tratamento, a Fulana só respondeu ao cumprimento, então devo responder isso primeiro e retomar a pergunta da equipe. Oii, tudo bem sim, obrigada! 😊 E você, Fulana, como se sentiu na consulta? Topa continuar com o tratamento?',
    gatilho: 'a equipe já perguntou como foi a consulta e sobre dar contin',
  },
  {
    id: 'regra-so-um-cumprimento',
    forma: 'a IA cita a própria regra de prompt («só um cumprimento… regra que manda responder em até duas linhas») e depois fala com o paciente',
    texto:
      'Essa mensagem anterior foi um caso de "só um cumprimento" — regra que manda responder em até duas linhas, sem puxar assunto, já que quem chamou foi ele e cabe a ele dizer o que precisa. Não vou reescrever forçando uma pergunta ali, porque isso contraria a orientação que tenho. Mas já que você pediu, aproveito pra retomar: Paciente Exemplo, aquela dor lombar que você comentou vem incomodando há um tempo?',
    gatilho: 'só um cumprimento" — regra',
  },
];

/** Respostas normais (inventadas) de uma secretária de clínica: NENHUMA pode ser barrada. */
const NORMAIS: string[] = [
  'Oi, tudo bem? 😊 Aqui é a Sofia, da clínica. Me conta: onde você está sentindo a dor e há quanto tempo?',
  'Claro! Temos horário na terça às 10h ou na quinta às 16h. Qual fica melhor para você?',
  'Perfeito, Fulana! Sua avaliação ficou para quarta, às 15h. Qualquer imprevisto é só me avisar por aqui 💙',
  'O valor da avaliação é R$ 250. Quem tem a carteirinha do convênio paga valor reduzido, e eu te explico como funciona.',
  'Nosso endereço é Rua Exemplo, 100, Centro. Tem estacionamento na frente, tá bem?',
  'Imagina! Qualquer dúvida estou por aqui. Tenha uma ótima tarde 😊',
  'Entendi, Paciente Exemplo. Essa dor que desce pela perna costuma ser o nervo ciático. Vale a gente avaliar com calma, pode ser?',
  'Recebi seu comprovante! A equipe vai conferir e te confirma por aqui em breve 🙏',
  'Não consegui ouvir seu áudio direito. Pode me contar por escrito o que está sentindo?',
  'A equipe da clínica já te chamou por aqui? Se ainda não, me diga o melhor horário para ligarmos.',
  'Sobre o convênio: infelizmente não trabalhamos com ele, mas o valor particular é bem acessível. Quer que eu explique?',
  'Vou verificar com a equipe e já te respondo, tá bem? Só um instante 😊',
  'Que bom que deu certo! Te esperamos na quinta, às 9h. Chegue 10 minutos antes, por favor.',
  'Entendo sua preocupação com a cirurgia. Na avaliação o médico explica todas as opções, inclusive as sem cirurgia.',
  'Você pode mandar o exame por aqui mesmo, em foto ou PDF. Eu encaminho para o médico olhar antes da consulta.',
  'Seu retorno ficou para sexta, 12/12, às 10h15. Posso te ajudar em mais alguma coisa?',
  'Olá! Vi que você pediu informações sobre o tratamento da hérnia de disco. Posso te explicar como funciona a primeira consulta?',
  'Se a dor piorar muito ou aparecer fraqueza na perna, procure um pronto-socorro hoje mesmo, tá? Cuide-se 💙',
  'O médico pediu que você traga os exames anteriores. Não precisa estar em jejum.',
  'Pode ser pelo Pix mesmo. A chave está logo abaixo; depois me manda o comprovante, por favor.',
  'Eu entendo, o senhor prefere ligar. O telefone da recepção é o mesmo deste WhatsApp, de segunda a sexta, das 8h às 18h.',
  'Ótimo, Fulano! Anotei seu nome certinho. Agora me conta: a dor é mais forte de manhã ou à noite?',
  'Bom dia! Passando para lembrar da sua consulta amanhã, às 14h. Pode confirmar presença por aqui?',
  'Lamento muito, Fulana. Vou pedir para a equipe te ligar ainda hoje para resolver isso com você.',
  'A instrução do médico foi evitar esforço por alguns dias. Se tiver dúvida sobre o que pode fazer, me pergunta 😊',
  'Sim, a consulta é presencial. Se preferir online, me avisa que eu vejo se há vaga nessa modalidade.',
  'Não se preocupe, a gente remarca sem custo. Qual dia fica melhor para você?',
  'Obrigada pelo retorno! Fico feliz que já esteja melhor 😊 Qualquer coisa, é só chamar.',
  'A confirmação da consulta é feita pela equipe da clínica, e você recebe a mensagem aqui mesmo no WhatsApp.',
  'Esse tipo de dor é bem comum e tem tratamento. Quer que eu veja um horário de avaliação para você?',
  'Boa tarde! A consulta tem duração média de 40 minutos. O médico faz o exame físico e explica o plano de tratamento.',
  'Posso te passar os horários da semana que vem? Tenho segunda às 9h e terça às 15h.',
  'Entendi que você mora longe. Temos pacientes que vêm de outras cidades; vale marcar a avaliação para um dia só.',
  'Claro, sem pressa. Quando você se sentir pronta, é só me dizer que a gente continua de onde parou 💛',
  'Desculpa a demora na resposta! Já verifiquei: o horário de quinta às 16h está livre. Posso reservar para você?',
  'Nosso atendimento é de segunda a sexta, das 8h às 18h, e aos sábados até meio-dia.',
  'Que ótimo! Te mandei o endereço e o mapa na mensagem de cima. Qualquer dúvida para chegar, me chama.',
  'Para a avaliação você não precisa trazer nada além de documento com foto e os exames que já tiver.',
  'Ah, entendi! Então a dor começou depois que você levantou peso. Isso ajuda muito na avaliação, obrigada por contar.',
  'Fique tranquila, a Sofia está aqui para ajudar. A equipe médica é quem faz o diagnóstico, e eu organizo tudo antes.',
];

for (const c of CASOS) {
  test(`regressão: «${c.id}» continua barrada (${c.forma.slice(0, 60)}…)`, () => {
    const v = detectarVazamento(c.texto);
    assert.ok(v, `o detector deixou passar a paráfrase «${c.id}»`);
    assert.equal(v.tipo, 'bastidor_em_portugues');
    assert.ok(v.trecho.toLowerCase().includes(c.gatilho.toLowerCase()), `disparou por OUTRA frase: «${v.trecho}» (esperava «${c.gatilho}»)`);
    assert.equal(verificarSaida(c.texto).ok, false, 'a porta única também barra');
  });
}

test('são 19 casos, com ids únicos, e nenhum com número que pareça telefone', () => {
  assert.equal(CASOS.length, 19);
  assert.equal(new Set(CASOS.map((c) => c.id)).size, 19);
  for (const c of CASOS) assert.doesNotMatch(c.texto, /\d{4,}[-\s]?\d{4}/, `número parecido com telefone em ${c.id}`);
});

test('alarme falso: nenhuma das respostas normais é barrada', () => {
  const barradas = NORMAIS.map((t) => ({ t, v: detectarVazamento(t) })).filter((x) => x.v);
  assert.deepEqual(
    barradas.map((x) => `${x.v!.tipo}: «${x.v!.trecho}» em «${x.t.slice(0, 50)}»`),
    [],
    `alarme falso: ${barradas.length} de ${NORMAIS.length}`,
  );
  assert.ok(NORMAIS.length >= 40);
});
