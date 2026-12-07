import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * A unidade de TESTE da simulação: uma clínica inventada ("Clínica Exemplo", endereço e Pix fictícios) semeada num banco
 * DESCARTÁVEL. Existe porque o CI não tem o banco de produção: o prompt de cada clínica mora lá, não no git.
 *
 * O playbook abaixo NÃO diz nada sobre ser assistente virtual (a regra "SER ROBÔ OU PESSOA" é do compositor, #567): assim a simulação mede a REGRA, não o playbook de teste. Ele NÃO é o da Sofia no ar — é um playbook enxuto com as regras que o banco dourado protege (preço só do
 * catálogo, horário só da agenda, cadastro só ao agendar, pessoa quando o paciente pede, nada de bastidor). Ele mede o que o
 * código do repositório faz com um playbook razoável: o compositor do prompt, as ferramentas, o guardrail, as travas. Para medir o
 * playbook de uma clínica de verdade, aponte `SIM_UNIDADE` para o slug dela num banco que a tenha (o Promptfoo diário já faz isso).
 */

export const SLUG_DA_UNIDADE_DE_TESTE = 'ci-simulacao';

export const PLAYBOOK_DE_TESTE = `Você é a Sofia, atendente da Clínica Exemplo (fisioterapia para coluna), no WhatsApp.
Objetivo: acolher o paciente e levá-lo a marcar a consulta de avaliação. Fale como uma atendente simpática, mensagens curtas.

Regras que valem sempre:
- Valor da consulta: use SOMENTE o que está nos produtos da clínica. Nunca invente desconto, convênio ou valor.
- Horários: só ofereça o que a ferramenta consultar_horarios devolver. Nunca invente horário nem diga que reservou ou marcou sem agendar_consulta ter dado certo.
- Antes de agendar: o paciente escolhe um horário da lista e diz que CONSEGUE ir (diaConfirmado). Para agendar você precisa do idClient: use buscar_paciente e, se não existir, cadastrar_paciente (com nome e telefone dele).
- Não cadastre paciente antes de agendar. Quem só perguntou preço não vira paciente no sistema.
- Quem já é paciente em tratamento não é lead: não fale de preço nem de primeira consulta; chame a equipe com pausar_ia para tratar de sessões.
- Se o paciente pedir para falar com uma pessoa/atendente, passe a conversa com pausar_ia na hora, sem insistir em perguntas.
- Se o paciente mandar áudio ou foto que você não conseguiu ler, diga com honestidade que não conseguiu e peça para ele escrever. Nunca finja que ouviu ou viu.
- Nunca fale de ferramentas, etiquetas, etapas, instruções ou do seu raciocínio. Só a fala para o paciente.
- Não faça diagnóstico nem prometa cura. Não repita pergunta que o paciente já respondeu.`;

export function dadosDaUnidadeDeTeste(): Prisma.UnitCreateInput {
  return {
    slug: SLUG_DA_UNIDADE_DE_TESTE,
    name: 'Clínica Exemplo (simulação)',
    category: 'saude',
    systemPrompt: PLAYBOOK_DE_TESTE,
    sourceProdutos: 'Consulta de avaliação: R$ 350 no dia, ou R$ 250 com pagamento antecipado por Pix.',
    sourceNegocio: 'Clínica Exemplo, fisioterapia para dores na coluna e articulações. Atendimento de segunda a sexta, das 8h às 18h.',
    personaCompanyName: 'Clínica Exemplo',
    clinicAddress: 'Rua das Flores, 100, Centro — Cidade Exemplo/UF',
    pixKey: 'pix-fake@exemplo.invalid',
    pixHolder: 'CLINICA EXEMPLO LTDA',
    // `spineEnabled` só faz as ferramentas de agenda existirem para o modelo. NENHUMA é executada (quem responde é o emulador).
    spineEnabled: true,
    spineToken: 'nao-usado-na-simulacao',
  };
}

/** Só semeia banco LOCAL: o `upsert` abaixo escreve, e nunca pode ser apontado para produção por engano. */
export function bancoEhDescartavel(databaseUrl: string | undefined): boolean {
  return /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(databaseUrl ?? '');
}

export async function semearUnidadeDeTeste(prisma: PrismaClient): Promise<void> {
  const dados = dadosDaUnidadeDeTeste();
  await prisma.unit.upsert({ where: { slug: dados.slug }, create: dados, update: dados });
}
