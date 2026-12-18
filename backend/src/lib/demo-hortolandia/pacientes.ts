/**
 * Os 25 PACIENTES INVENTADOS da clínica de demonstração «Doutor Hérnia Hortolândia» (17/12/2026). Tudo aqui é FICÇÃO: nomes, idades, queixas, conversas. Nenhum dado de clínica real
 * (LGPD): os nomes são combinações comuns e inventadas, sem telefone, sem e-mail, sem documento. O identificador `demo-semente-NN` é o que o script usa para achar o que já criou.
 *
 * As datas são RELATIVAS a «hoje» (dias úteis à frente/atrás): rodar o script de novo na véspera da demonstração reancora a agenda (consultas marcadas para os próximos dias, atendidas nos
 * últimos dias) sem criar nada em dobro.
 */

export type Lado = 'p' | 'c';
export type Fala = readonly [Lado, string];

export interface PacienteDaSemente {
  /** 1..25 → `demo-semente-01` */
  n: number;
  nome: string;
  cidade: 'Hortolândia' | 'Sumaré' | 'Campinas' | 'Monte Mor';
  idade: number;
  queixa: string;
  /** origem do contato (lista do CRM); campanha/conjunto só em Meta Ads */
  origem: 'Meta Ads' | 'Indicação' | 'Google' | 'Instagram';
  campanha?: string;
  conjunto?: string;
  /** etapa do funil comercial (o nome da lista `etapa`); para quem está no funil de tratamento é a etapa comercial por onde passou */
  etapa: 'Novo lead' | 'Sofia qualifica' | 'Esperando humano' | 'Agendado' | 'Confirmado' | 'Compareceu' | 'Fechou' | 'Pós-consulta' | 'Resgate' | 'Perdido' | 'Frio';
  qualificacao?: 'Quente' | 'Morno' | 'Frio';
  /** dias ÚTEIS a partir de hoje (positivo = futuro, negativo = passado) da consulta; só quem tem consulta */
  consultaEmDiasUteis?: number;
  hora?: string;
  situacao?: 'Agendado' | 'Confirmado' | 'Atendido' | 'Não compareceu';
  categoria?: 'Avaliação' | 'Sessão' | 'Retorno';
  pagouSinal?: boolean;
  /** funil de tratamento */
  tratamento?: { etapa: 'Entrada' | 'Em tratamento' | 'Alta'; proximaSessaoEmDiasUteis?: number; horaSessao?: string; sessoes?: string };
  fechouTratamento?: boolean;
  /** frio / perdido */
  retomarEmDias?: number;
  motivoEspera?: 'Exames' | 'Vai decidir' | 'Viajando' | 'Financeiro agora não';
  motivoPerda?: 'Outra cidade' | 'Sem interesse' | 'Plano de saúde' | 'Não deu continuidade';
  etiquetas?: string[];
  conversa: readonly Fala[];
}

const ABERTURA: Fala = ['c', 'Oi! Aqui é a Sofia, da Doutor Hérnia Hortolândia 😊 Me conta: a dor é na coluna? Desce para as pernas ou braços?'];
const ANUNCIO = '[HORTOLÂNDIA] Hérnia de Disco · Fale no WhatsApp';

export const PACIENTES: readonly PacienteDaSemente[] = [
  // ── Novo lead (3)
  { n: 1, nome: 'Marcelo Antunes Ribeiro', cidade: 'Hortolândia', idade: 47, queixa: 'dor lombar forte ao acordar', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Novo lead', etiquetas: ['anuncio'], conversa: [['p', 'Boa tarde, vi o anúncio de vocês. Queria saber sobre a consulta']] },
  { n: 2, nome: 'Sandra Regina Moreira', cidade: 'Sumaré', idade: 52, queixa: 'dor no pescoço', origem: 'Instagram', etapa: 'Novo lead', conversa: [['p', 'Olá! Vocês tratam dor no pescoço sem cirurgia?']] },
  { n: 3, nome: 'Carlos Eduardo Pinheiro', cidade: 'Campinas', idade: 39, queixa: 'formigamento na perna esquerda', origem: 'Google', etapa: 'Novo lead', conversa: [['p', 'Oi, tô com formigamento na perna há uns dias. Como faço pra marcar?']] },

  // ── Sofia qualifica (4)
  { n: 4, nome: 'Patrícia Lemos Duarte', cidade: 'Hortolândia', idade: 44, queixa: 'dor lombar que desce para a perna direita (ciática)', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Sofia qualifica', qualificacao: 'Morno', etiquetas: ['anuncio'], conversa: [['p', 'Oi, vi o anúncio'], ABERTURA, ['p', 'Dói na lombar e desce pra perna direita'], ['c', 'Entendi. E qual é o seu nome?'], ['p', 'Patrícia'], ['c', 'Prazer, Patrícia! Há quanto tempo você sente essa dor? Ela atrapalha o sono ou o trabalho?']] },
  { n: 5, nome: 'Roberto Carlos Figueiredo', cidade: 'Sumaré', idade: 58, queixa: 'hérnia de disco L4-L5 diagnosticada em ressonância', origem: 'Indicação', etapa: 'Sofia qualifica', qualificacao: 'Quente', etiquetas: ['quente'], conversa: [['p', 'Boa noite. Minha cunhada se tratou aí e indicou. Tenho hérnia L4-L5'], ABERTURA, ['p', 'Dói na lombar e dá choque na perna'], ['c', 'Entendi. E qual é o seu nome?'], ['p', 'Roberto'], ['c', 'Prazer, Roberto! A consulta com o especialista é R$ 350, ou R$ 250 garantindo com sinal de R$ 50. Tenho amanhã às 9h ou às 17h30. Qual fica melhor?']] },
  { n: 6, nome: 'Fernanda Cristina Batista', cidade: 'Monte Mor', idade: 36, queixa: 'dor entre as escápulas e cansaço no braço', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 25–45 · Campinas e região', etapa: 'Sofia qualifica', qualificacao: 'Morno', etiquetas: ['anuncio'], conversa: [['p', 'Olá, gostaria de informações'], ABERTURA, ['p', 'Dói nas costas, no meio, e o braço fica cansado'], ['c', 'Entendi. E qual é o seu nome?'], ['p', 'Fernanda'], ['c', 'Prazer, Fernanda! Há quanto tempo? Atrapalha o sono ou o trabalho?'], ['p', 'Uns 4 meses, atrapalha no trabalho']] },
  { n: 7, nome: 'José Aparecido Nogueira', cidade: 'Hortolândia', idade: 63, queixa: 'dor lombar crônica e dificuldade para ficar em pé', origem: 'Google', etapa: 'Sofia qualifica', qualificacao: 'Morno', conversa: [['p', 'Bom dia'], ABERTURA, ['p', 'Dor nas costas faz anos, agora pior pra ficar em pé muito tempo'], ['c', 'Entendi. E qual é o seu nome?']] },

  // ── Esperando humano (1)
  { n: 8, nome: 'Luciana Prado Teixeira', cidade: 'Campinas', idade: 41, queixa: 'dor lombar e dúvida sobre convênio', origem: 'Instagram', etapa: 'Esperando humano', qualificacao: 'Morno', etiquetas: ['esperando-humano'], conversa: [['p', 'Oi, eu tenho plano de saúde. Vocês atendem pelo plano?'], ABERTURA, ['p', 'Quero falar com uma pessoa, por favor'], ['c', 'Claro! Uma pessoa da nossa equipe vai te chamar aqui mesmo, em instantes.']] },

  // ── Agendado (4)
  { n: 9, nome: 'Rodrigo Henrique Alves', cidade: 'Hortolândia', idade: 45, queixa: 'dor lombar com irradiação para a perna esquerda', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Agendado', qualificacao: 'Quente', consultaEmDiasUteis: 1, hora: '09:00', situacao: 'Agendado', categoria: 'Avaliação', pagouSinal: true, etiquetas: ['anuncio', 'quente', 'pagou-antecipado'], conversa: [['p', 'Oi, vi o anúncio de vocês'], ABERTURA, ['p', 'Lombar, desce pra perna esquerda. Uns 3 meses'], ['c', 'Entendi, Rodrigo. A consulta é R$ 350, ou R$ 250 garantindo com sinal de R$ 50. Tenho amanhã às 9h ou às 17h30. Qual fica melhor?'], ['p', 'Amanhã 9h, com o sinal'], ['c', 'Perfeito! Reservei amanhã às 9h no seu nome. Chegue 15 min antes. Enviei o Pix do sinal na próxima mensagem 😊'], ['p', 'Paguei o sinal, obrigado!']] },
  { n: 10, nome: 'Aline Souza Cardoso', cidade: 'Sumaré', idade: 38, queixa: 'dor cervical e dor de cabeça', origem: 'Instagram', etapa: 'Agendado', qualificacao: 'Quente', consultaEmDiasUteis: 2, hora: '14:30', situacao: 'Agendado', categoria: 'Avaliação', etiquetas: ['quente'], conversa: [['p', 'Boa tarde, queria marcar consulta, tenho dor no pescoço que dá dor de cabeça'], ABERTURA, ['p', 'No pescoço, e sobe pra cabeça'], ['c', 'Entendi. A consulta é R$ 350 no dia, ou R$ 250 com sinal. Tenho depois de amanhã às 14h30 ou 17h. Qual prefere?'], ['p', '14h30 pode ser, pago no dia'], ['c', 'Combinado, Aline! Reservei às 14h30. Como é no dia, preciso que você confirme na véspera, ok?']] },
  { n: 11, nome: 'Wagner Luiz Cordeiro', cidade: 'Campinas', idade: 55, queixa: 'dor lombar ao sentar e dormência no pé', origem: 'Google', etapa: 'Agendado', qualificacao: 'Quente', consultaEmDiasUteis: 3, hora: '10:30', situacao: 'Agendado', categoria: 'Avaliação', pagouSinal: true, etiquetas: ['quente', 'pagou-antecipado'], conversa: [['p', 'Bom dia, vocês atendem em Hortolândia mesmo?'], ABERTURA, ['p', 'Dor ao sentar e o pé fica dormente'], ['c', 'Entendi. A consulta é R$ 350, ou R$ 250 com sinal de R$ 50. Tenho quinta às 10h30 ou às 16h. Qual fica melhor?'], ['p', 'Quinta 10h30 com sinal'], ['c', 'Perfeito, Wagner! Reservei quinta às 10h30. Pix do sinal na próxima mensagem 😊']] },
  { n: 12, nome: 'Tânia Maria Gouveia', cidade: 'Hortolândia', idade: 60, queixa: 'dor no ombro e braço, formigamento nos dedos', origem: 'Indicação', etapa: 'Agendado', qualificacao: 'Quente', consultaEmDiasUteis: 4, hora: '16:00', situacao: 'Agendado', categoria: 'Avaliação', etiquetas: ['quente'], conversa: [['p', 'Oi, minha vizinha falou muito bem de vocês'], ABERTURA, ['p', 'É no ombro e desce pro braço, os dedos formigam'], ['c', 'Entendi. A consulta é R$ 350, ou R$ 250 com sinal de R$ 50. Tenho sexta às 16h ou às 17h30. Qual fica melhor?'], ['p', 'Sexta 16h, no dia mesmo'], ['c', 'Fechado, Tânia! Reservei sexta às 16h no seu nome. Preciso que confirme na véspera, combinado?']] },

  // ── Confirmado (2)
  { n: 13, nome: 'Eduardo Fabiano Matos', cidade: 'Hortolândia', idade: 49, queixa: 'dor lombar após esforço no trabalho', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Confirmado', qualificacao: 'Quente', consultaEmDiasUteis: 1, hora: '11:00', situacao: 'Confirmado', categoria: 'Avaliação', pagouSinal: true, etiquetas: ['anuncio', 'quente', 'pagou-antecipado'], conversa: [['c', 'Oi, Eduardo! Passando para lembrar da sua consulta amanhã às 11h na Doutor Hérnia Hortolândia. Você confirma?'], ['p', 'Confirmo sim!'], ['c', 'Perfeito, confirmado! Chegue 15 min antes e leve um documento com foto 😊']] },
  { n: 14, nome: 'Cláudia Regina Pacheco', cidade: 'Sumaré', idade: 42, queixa: 'dor na coluna cervical há 6 meses', origem: 'Instagram', etapa: 'Confirmado', qualificacao: 'Quente', consultaEmDiasUteis: 2, hora: '15:00', situacao: 'Confirmado', categoria: 'Avaliação', etiquetas: ['quente'], conversa: [['c', 'Oi, Cláudia! Sua consulta é depois de amanhã às 15h. Pode confirmar sua presença?'], ['p', 'Posso sim, confirmado']] },

  // ── Compareceu (2)
  { n: 15, nome: 'Marcos Vinícius Salgado', cidade: 'Hortolândia', idade: 51, queixa: 'dor lombar com hérnia de disco', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Compareceu', qualificacao: 'Quente', consultaEmDiasUteis: -1, hora: '10:00', situacao: 'Atendido', categoria: 'Avaliação', pagouSinal: true, etiquetas: ['anuncio', 'quente', 'pagou-antecipado'], conversa: [['c', 'Oi, Marcos! Foi um prazer receber você ontem. Como está se sentindo depois da consulta?'], ['p', 'Muito melhor orientado, o Dr. Rafael explicou tudo direitinho'], ['c', 'Que bom! A equipe vai te passar o plano de tratamento. Qualquer dúvida é só chamar aqui 😊']] },
  { n: 16, nome: 'Silvana Aparecida Lopes', cidade: 'Monte Mor', idade: 57, queixa: 'dor lombar e nas pernas ao caminhar', origem: 'Indicação', etapa: 'Compareceu', qualificacao: 'Quente', consultaEmDiasUteis: -2, hora: '14:00', situacao: 'Atendido', categoria: 'Avaliação', etiquetas: ['quente'], conversa: [['c', 'Oi, Silvana! Obrigada por vir. Ficou com alguma dúvida sobre o que o doutor orientou?'], ['p', 'Fiquei sim, quantas sessões são mesmo?']] },

  // ── Fechou / em tratamento (2) + Alta (1)
  { n: 17, nome: 'Ricardo Augusto Valadão', cidade: 'Hortolândia', idade: 46, queixa: 'hérnia de disco lombar', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Fechou', qualificacao: 'Quente', consultaEmDiasUteis: -8, hora: '09:00', situacao: 'Atendido', categoria: 'Avaliação', pagouSinal: true, fechouTratamento: true, tratamento: { etapa: 'Em tratamento', proximaSessaoEmDiasUteis: 1, horaSessao: '08:30', sessoes: '4 de 10' }, etiquetas: ['anuncio', 'pagou-antecipado'], conversa: [['c', 'Oi, Ricardo! Sua próxima sessão é amanhã às 8h30. Tudo certo?'], ['p', 'Tudo certo, já estou sentindo diferença'], ['c', 'Que ótimo! Estamos na sessão 4 de 10. Até amanhã 😊']] },
  { n: 18, nome: 'Adriana Bernardes Costa', cidade: 'Campinas', idade: 40, queixa: 'dor cervical com formigamento', origem: 'Instagram', etapa: 'Fechou', qualificacao: 'Quente', consultaEmDiasUteis: -12, hora: '15:30', situacao: 'Atendido', categoria: 'Avaliação', fechouTratamento: true, tratamento: { etapa: 'Em tratamento', proximaSessaoEmDiasUteis: 2, horaSessao: '17:00', sessoes: '6 de 12' }, etiquetas: ['pagou-antecipado'], conversa: [['p', 'Oi, posso trocar o horário da sessão de quinta?'], ['c', 'Claro, Adriana! Fica quinta às 17h, tudo bem?'], ['p', 'Perfeito, obrigada!']] },
  { n: 19, nome: 'Paulo Sérgio Mendonça', cidade: 'Sumaré', idade: 66, queixa: 'dor lombar crônica', origem: 'Google', etapa: 'Fechou', qualificacao: 'Quente', consultaEmDiasUteis: -40, hora: '11:30', situacao: 'Atendido', categoria: 'Avaliação', fechouTratamento: true, tratamento: { etapa: 'Alta', sessoes: '12 de 12' }, etiquetas: ['alta'], conversa: [['c', 'Seu Paulo, parabéns por concluir as 12 sessões! 🎉 Como está a sua coluna hoje?'], ['p', 'Nem lembro mais da dor, muito obrigado a toda a equipe!'], ['c', 'Foi um prazer cuidar do senhor! Se precisar, estamos por aqui.']] },

  // ── Pós-consulta (1)
  { n: 20, nome: 'Vanessa Oliveira Tavares', cidade: 'Hortolândia', idade: 34, queixa: 'dor lombar de postura (trabalho sentada)', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 25–45 · Campinas e região', etapa: 'Pós-consulta', qualificacao: 'Morno', consultaEmDiasUteis: -4, hora: '16:30', situacao: 'Atendido', categoria: 'Avaliação', etiquetas: ['anuncio'], conversa: [['c', 'Oi, Vanessa! Passando para saber se ficou alguma dúvida sobre a proposta de tratamento.'], ['p', 'Vou conversar com meu marido e te retorno']] },

  // ── Resgate (1)
  { n: 21, nome: 'Thiago Rezende Barros', cidade: 'Campinas', idade: 43, queixa: 'dor lombar, parou de responder após ver o valor', origem: 'Instagram', etapa: 'Resgate', qualificacao: 'Morno', etiquetas: ['sem-resposta'], conversa: [['p', 'Quanto custa a consulta?'], ['c', 'A consulta é R$ 350, ou R$ 250 garantindo com sinal de R$ 50. Tenho amanhã às 9h ou às 17h30. Qual fica melhor?'], ['c', 'Oi, Thiago! Ainda tenho horários esta semana, quer que eu reserve um para você?']] },

  // ── Frio com retomar_em (2)
  { n: 22, nome: 'Beatriz Almeida Fontes', cidade: 'Sumaré', idade: 48, queixa: 'dor cervical; vai fazer exames antes', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Frio', qualificacao: 'Frio', retomarEmDias: 12, motivoEspera: 'Exames', etiquetas: ['anuncio', 'sem-resposta'], conversa: [['p', 'Vou fazer uns exames primeiro e depois marco, tá?'], ['c', 'Claro, Beatriz! Combinado: eu volto a falar com você daqui a uns dias. Boa sorte nos exames 😊']] },
  { n: 23, nome: 'Gilberto Ferreira Lacerda', cidade: 'Hortolândia', idade: 61, queixa: 'dor lombar; viaja até o fim do mês', origem: 'Indicação', etapa: 'Frio', qualificacao: 'Frio', retomarEmDias: 25, motivoEspera: 'Viajando', etiquetas: ['sem-resposta'], conversa: [['p', 'Estou viajando até o fim do mês, depois eu procuro vocês'], ['c', 'Tranquilo, seu Gilberto! Eu te chamo na volta da viagem para marcarmos. Boa viagem!']] },

  // ── Perdido com motivo (2)
  { n: 24, nome: 'Daniela Moraes Quintino', cidade: 'Monte Mor', idade: 35, queixa: 'dor lombar', origem: 'Google', etapa: 'Perdido', qualificacao: 'Frio', motivoPerda: 'Outra cidade', etiquetas: ['perdido-outra-cidade'], conversa: [['p', 'Vocês têm unidade em Piracicaba?'], ['c', 'A unidade mais perto de você é Hortolândia, mas não temos em Piracicaba. Posso te ajudar com Hortolândia?'], ['p', 'Fica longe pra mim, vou procurar por lá mesmo, obrigada']] },
  { n: 25, nome: 'Osvaldo Pereira Santana', cidade: 'Sumaré', idade: 68, queixa: 'dor lombar, só queria saber se o plano cobre', origem: 'Meta Ads', campanha: ANUNCIO, conjunto: 'Público 35–65 · Hortolândia e região', etapa: 'Perdido', qualificacao: 'Frio', motivoPerda: 'Plano de saúde', etiquetas: ['anuncio', 'perdido-plano-de-saude'], conversa: [['p', 'Aceita Unimed?'], ['c', 'Nosso atendimento é particular, individual e sem cirurgia. Muitos pacientes com plano tratam aqui por isso. Quer que eu veja um horário?'], ['p', 'Só se fosse pelo plano, obrigado']] },
];

export const identificadorDe = (n: number): string => `demo-semente-${String(n).padStart(2, '0')}`;
