/**
 * A PERSONA da clínica de demonstração «Doutor Hérnia Hortolândia» (17/12/2026), montada a partir do questionário do kit (`ops/kit-unidade/unidades/demo-hortolandia.yaml`)
 * com as MESMAS funções que o kit usa nas clínicas de verdade (`molde-sofia.ts`): endereço, horários, valores, profissionais, fontes («negócio» e «produtos»), roteiro da Sofia 2.0
 * (molde da rede) com a tabela única R$ 350 / R$ 250 com sinal de R$ 50. Puro: sem banco, sem rede. Quem grava é `scripts/demo-hortolandia.ts persona`.
 *
 * Duas coisas que a demonstração NÃO herda da clínica de verdade:
 *  - a franquia: `spine_base_url` aponta para um domínio `.invalid` (nunca resolve) e o token é um texto qualquer. Quem agenda é a franquia de MENTIRA (`agenda-demo.ts`, ligada pela chave
 *    `demo: true`); se a chave algum dia falhar, a chamada não tem para onde ir.
 *  - a palavra «médico»: a regra da rede proíbe a Sofia de dizer «médico»/«consulta médica» (risco de conselho). O profissional fictício é «o doutor especialista em coluna»
 *    (`professional_title`, o mesmo caminho da Dra. Luana de Salto), cadastrado como fisioterapeuta.
 */
import { readFileSync } from 'node:fs';
import { camposDaSofia, camposDaUnidade, brl } from '../kit-unidade/molde-sofia.js';
import { lerQuestionario, type Questionario } from '../kit-unidade/questionario.js';
import { configDaLinha, type ConfigChatwootUnidade, type DadosDosModelos, type LinhaDoBanco } from '../chatwoot-unidades.js';

export const SLUG_DA_DEMO = 'demo-hortolandia';
/** O slug que a unidade tinha até aqui (criada pelo kit em 16/11/2026). */
export const SLUG_ANTIGO_DA_DEMO = 'clinica-demonstracao';
/** A conta do Chatwoot da demonstração e a caixa «Demonstração · WhatsApp». O script recusa qualquer outra conta. */
export const CONTA_DA_DEMO = 2;
export const CAIXA_DA_DEMO = 6;
/** Nome padrão da instância do Evolution (a que o João cria e lê o QR); `--instancia=` troca. */
export const INSTANCIA_PADRAO = 'demo-hortolandia';
export const SUFIXO_DA_DEMO = 'DEMO';

/** A franquia de mentira: o domínio `.invalid` é reservado (RFC 2606) e nunca resolve. */
export const URL_DA_FRANQUIA_DE_MENTIRA = 'https://agenda-demonstracao.invalid';
export const TOKEN_DA_FRANQUIA_DE_MENTIRA = 'demo-sem-franquia';
/** Id da origem «IA SOFIA» na franquia de mentira (`agenda-demo.ts`). */
export const ORIGEM_IA_NA_FRANQUIA_DE_MENTIRA = 22;

export const TITULO_DO_PROFISSIONAL = 'o doutor especialista em coluna';

/** As automações da conta de demonstração e o estado em que a vitrine precisa delas. Tudo o que não está aqui fica como está. */
export const AUTOMACOES_DA_DEMO: Readonly<Record<string, 'ligado' | 'seco' | 'desligado'>> = {
  'chatwoot-ia': 'ligado', // a Sofia responde e agenda
  'chatwoot-regua': 'ligado', // lembretes de véspera e do dia (só para quem tem telefone: a semente é excluída)
  'chatwoot-agenda': 'ligado', // a agenda de mentira preenche data/hora/situação no cartão
  'chatwoot-capi': 'desligado', // a Meta nunca recebe nada da demonstração (a vitrine é `chatwoot-capi-demo`, sem chave)
  'chatwoot-origem': 'desligado', // não há Kapso nem anúncio de verdade
};

export interface PerguntaDaBase {
  pergunta: string;
  resposta: string;
}

/**
 * A BASE DE CONHECIMENTO (RAG, `knowledge_base_entries`) da clínica fictícia: as dúvidas comuns do paciente — preço, convênio, onde fica, como é a consulta, tempo de tratamento,
 * pagamento, horários, exames, remarcação, cirurgia, sinal de alerta. Só fato da clínica fictícia e promessa nenhuma (nada de cura, desconto ou diagnóstico).
 */
export function baseDeConhecimento(q: Questionario): PerguntaDaBase[] {
  const v = q.valores;
  const resto = (v.consulta_antecipada ?? 0) - (v.sinal_pix ?? 0);
  const faq = (q.assistente?.faq ?? []).map((f) => ({ pergunta: f.pergunta, resposta: f.resposta }));
  const extras: PerguntaDaBase[] = [
    { pergunta: 'Quanto custa a consulta? Qual o valor?', resposta: `A consulta com o especialista é ${brl(v.consulta_no_dia)} no dia, ou ${brl(v.consulta_antecipada!)} garantindo a vaga com sinal de ${brl(v.sinal_pix!)} por Pix (os outros ${brl(resto)} são pagos no dia). É a mesma tabela em toda a rede Doutor Hérnia.` },
    { pergunta: 'Como funciona o sinal? Preciso pagar antes?', resposta: `O sinal de ${brl(v.sinal_pix!)} é opcional: ele garante a sua vaga e baixa a consulta para ${brl(v.consulta_antecipada!)} (você paga mais ${brl(resto)} no dia). Quem prefere paga ${brl(v.consulta_no_dia)} no dia, e nesse caso precisa confirmar a presença na véspera.` },
    { pergunta: 'Aceita plano de saúde, Unimed, convênio?', resposta: 'Nosso atendimento é particular, individual e sem cirurgia. Não somos credenciados a convênio ou plano de saúde.' },
    { pergunta: 'Precisa de cirurgia? Vocês operam?', resposta: 'A clínica trata a dor na coluna sem cirurgia. Na consulta o doutor avalia o seu caso e explica o que dá para tratar sem operar.' },
    { pergunta: 'Onde fica a clínica? Qual o endereço?', resposta: `A ${q.unidade.nome} fica no Centro de Hortolândia/SP. Assim que a consulta é marcada, eu envio o endereço completo e o link de como chegar.` },
    { pergunta: 'Qual o horário de atendimento?', resposta: 'Atendemos de segunda a sexta, das 8h às 18h, com pausa para o almoço das 12h às 13h. Cada consulta tem 30 minutos de agenda.' },
    { pergunta: 'Quanto tempo dura o tratamento? Quantas sessões?', resposta: 'Cada caso é um caso: quem define o plano e o número de sessões é o doutor na consulta, depois de examinar e ver os seus exames. Muitos pacientes fazem entre 10 e 12 sessões.' },
    { pergunta: 'Como é a primeira consulta?', resposta: 'O doutor ouve a história da sua dor, examina a coluna, vê os exames que você tiver e explica a causa e o que dá para tratar sem cirurgia. Dura cerca de 30 a 40 minutos. Chegue 15 minutos antes e leve um documento com foto.' },
    { pergunta: 'O que preciso levar na consulta? Preciso de exame?', resposta: 'Leve um documento com foto e, se tiver, ressonância, raio-X e receitas. Se não tiver exame, não tem problema: o doutor avalia na consulta.' },
    { pergunta: 'Posso remarcar ou cancelar a consulta?', resposta: 'Pode remarcar sem custo avisando com pelo menos 24 horas de antecedência; se você pagou o sinal, a vaga fica reservada para a nova data.' },
    { pergunta: 'Quais as formas de pagamento? Parcela?', resposta: 'Pix, cartão de débito e crédito. O tratamento pode ser parcelado no cartão; o plano de sessões é apresentado pelo doutor depois da consulta.' },
    { pergunta: 'Estou com muita dor, perda de força ou não seguro o xixi. O que faço?', resposta: 'Dor com perda de força, perda de controle do xixi ou das fezes, ou febre junto com a dor são sinais de alerta: procure um pronto-socorro agora. Nossa clínica não atende urgência e emergência.' },
    { pergunta: 'A clínica atende quais problemas?', resposta: 'Dor na coluna: hérnia de disco, dor lombar, ciática, dor no pescoço (cervical) e dor que desce para pernas ou braços, sempre sem cirurgia.' },
  ];
  // sem repetir pergunta (a do FAQ vence)
  const vistas = new Set(faq.map((f) => f.pergunta.toLowerCase()));
  return [...faq, ...extras.filter((e) => !vistas.has(e.pergunta.toLowerCase()))];
}

/** Lê e valida o questionário da demonstração. Erro de leitura vira exceção com os motivos. */
export function lerQuestionarioDaDemo(caminho: string): Questionario {
  const r = lerQuestionario(readFileSync(caminho, 'utf8'));
  if (!r.ok) throw new Error(`questionário da demonstração inválido:\n- ${r.erros.join('\n- ')}`);
  return r.q;
}

export interface PlanoDaPersona {
  /** o que vai em `units` (nome para a equipe leva «(demonstração)»; a persona fala o nome limpo) */
  unidade: Record<string, unknown>;
  /** `unit_chatwoot.dados_modelos` */
  dadosModelos: DadosDosModelos;
  /** a caixa 6: do WhatsApp NÃO oficial (Evolution), com o nome da instância */
  caixa: { caixaId: number; tipo: 'evolution'; instanciaEvolution: string };
  automacoes: Readonly<Record<string, 'ligado' | 'seco' | 'desligado'>>;
  base: PerguntaDaBase[];
  avisos: string[];
}

/** O plano completo da persona. `molde`: o texto de `ops/kit-unidade/molde-sofia/bloco-conversa.md`. */
export function planoDaPersona(q: Questionario, molde: string | null, instancia: string = INSTANCIA_PADRAO): PlanoDaPersona {
  const base = camposDaUnidade(q);
  const sofia = camposDaSofia(q, molde);
  const unidade: Record<string, unknown> = {
    ...base,
    ...sofia.campos,
    slug: q.unidade.slug,
    // para a EQUIPE a unidade se chama «… (demonstração)»; a persona (o que a Sofia diz ao paciente) segue com o nome limpo
    name: `${q.unidade.nome} (demonstração)`,
    category: 'saude',
    personaCompanyName: q.unidade.nome,
    professionalTitle: TITULO_DO_PROFISSIONAL,
    clinicAddress: q.unidade.endereco,
    clinicMapUrl: q.unidade.mapa_url,
    // a franquia de mentira (ver cabeçalho)
    spineEnabled: true,
    spineBaseUrl: URL_DA_FRANQUIA_DE_MENTIRA,
    spineToken: TOKEN_DA_FRANQUIA_DE_MENTIRA,
    spineIaSourceId: ORIGEM_IA_NA_FRANQUIA_DE_MENTIRA,
    // fora das varreduras da rede (relatórios, cérebro, sincronização): é fictícia
    isActive: false,
  };
  return {
    unidade,
    dadosModelos: {
      nome: q.unidade.nome,
      cidade: q.unidade.cidade,
      endereco: q.unidade.endereco,
      mapa: q.unidade.mapa_url,
      valorConsulta: brl(q.valores.consulta_no_dia),
      valorComSinal: brl(q.valores.consulta_antecipada!),
      demo: true,
      demoProfissional: q.profissionais[0]?.nome,
    },
    caixa: { caixaId: CAIXA_DA_DEMO, tipo: 'evolution', instanciaEvolution: instancia },
    automacoes: AUTOMACOES_DA_DEMO,
    base: baseDeConhecimento(q),
    avisos: sofia.avisos,
  };
}

/**
 * O que vai para `unit_chatwoot` e para a caixa 6 — a ÚNICA definição: o script grava exatamente isto e a conferência «a configuração final vale» usa exatamente isto.
 * A demonstração é fictícia, então o plano ZERA o que for de clínica de verdade na linha (número do Kapso, WABA, valores próprios da caixa, lista de automações da caixa, «Sofia só equipe»):
 * com qualquer um deles a unidade seria descartada pelo servidor (ou a Sofia ficaria calada), e sem ZERAR o que a linha já tem a conferência olharia uma linha que não é a do banco.
 */
export function atualizacaoDoCrm(plano: PlanoDaPersona): {
  unitChatwoot: { dadosModelos: DadosDosModelos; kapsoPhoneNumberId: null; wabaId: null };
  caixa: { tipo: 'evolution'; instanciaEvolution: string; kapsoPhoneNumberId: null; wabaId: null; prefixoModelos: null; sofiaSoEquipe: false };
  /** a lista de automações da caixa vira NULL (= roda tudo): gravada à parte porque o Prisma pede `Prisma.DbNull` para o JSON nulo */
  limparAutomacoesDaCaixa: true;
} {
  return {
    unitChatwoot: { dadosModelos: plano.dadosModelos, kapsoPhoneNumberId: null, wabaId: null },
    caixa: { tipo: plano.caixa.tipo, instanciaEvolution: plano.caixa.instanciaEvolution, kapsoPhoneNumberId: null, wabaId: null, prefixoModelos: null, sofiaSoEquipe: false },
    limparAutomacoesDaCaixa: true,
  };
}

/**
 * A configuração do CRM que o servidor vai carregar DEPOIS da atualização, calculada sobre a linha REAL do banco (lida antes) com `atualizacaoDoCrm` aplicada por cima.
 * Vale para provar, ANTES de gravar, que a unidade não será descartada em silêncio. Outras caixas que a linha tenha ficam como estão (e, se forem oficiais, reprovam a conferência).
 */
export function configDepoisDaAtualizacao(linha: LinhaDoBanco, plano: PlanoDaPersona): ConfigChatwootUnidade {
  const u = atualizacaoDoCrm(plano);
  return configDaLinha({
    ...linha,
    ...u.unitChatwoot,
    unit: { slug: String(plano.unidade.slug) },
    caixas: linha.caixas.map((c) => (c.caixaId === plano.caixa.caixaId ? { ...c, ...u.caixa, automacoes: null } : c)),
  });
}
