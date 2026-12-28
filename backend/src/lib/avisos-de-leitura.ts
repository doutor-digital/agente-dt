/**
 * OS AVISOS DE «NÃO CONSEGUI CONFERIR» (chave `falha-nao-e-silencio`, 10/12/2026).
 *
 * Quando a leitura de uma fonte do contexto da Sofia falha, o bloco some do prompt, e para o modelo «não consegui conferir» fica igual a «não existe»:
 * ele afirma que o paciente não tem consulta, ou pergunta de novo o que já sabia. Estes são os textos que dizem a ele, em linguagem de instrução, O QUE
 * não pôde ser conferido e COMO agir.
 *
 * MÓDULO PEQUENO E SEM DEPENDÊNCIA DE PROPÓSITO: o caminho do Kommo (`prompt-composer.ts`) e o do CRM Atende usam a MESMA frase por fonte; quem junta as duas
 * entregas importa só daqui. Aqui só há texto puro (nada de banco, relógio ou rede), então o teste compara frase por frase.
 *
 * REGRAS DOS TEXTOS (o teste confere): curtos, sem dado de paciente, sem prometer prazo («em instantes», «já te retorno») e sem inventar regra nova: a ordem é só
 * «não afirme nem negue; diga que vai confirmar», que é o que a recepção faria.
 */

import { fraseDaUnidade } from '../agent/sem-promessa-de-retorno.js';

/** As fontes que têm aviso. `agenda` = a consulta marcada do cartão; `paciente_na_franquia` = o cadastro do paciente na clínica (franquia). */
export const FONTES_COM_AVISO = ['agenda', 'memoria', 'etapa', 'paciente_na_franquia'] as const;
export type FonteComAviso = (typeof FONTES_COM_AVISO)[number];

/** A frase de cada fonte. Mude aqui, e só aqui: o prompt do Kommo e o do Atende leem deste objeto. */
export const AVISO_POR_FONTE: Readonly<Record<FonteComAviso, string>> = {
  agenda:
    'Não foi possível conferir a agenda: não afirme nem negue que existe consulta marcada; diga que vai confirmar.',
  memoria:
    'Não foi possível ler o que já se sabe deste paciente (as anotações guardadas): não trate como se não houvesse nada nem como se fosse a primeira conversa; ' +
    'releia a conversa antes de perguntar de novo algo que ele já pode ter dito e, se precisar confirmar um dado, peça de forma leve («só para confirmar…»).',
  etapa:
    'Não foi possível conferir a etapa do cartão (e, por isso, se a pessoa já agendou ou já é paciente): não presuma que é um contato novo nem que já tem consulta; ' +
    'não afirme nem negue; diga que vai confirmar.',
  paciente_na_franquia:
    'Não foi possível consultar o cadastro do paciente na clínica: não afirme nem negue que ele é paciente, que tem consulta ou que está em tratamento; diga que vai confirmar.',
};

/**
 * As fontes cuja linha FALA DE CONSULTA («não afirme nem negue que há consulta», «que já agendou», «que está em tratamento»). Quando algum dado de consulta já está no prompt
 * por outro caminho (consulta do cartão, ficha da franquia com consulta, cadastro pelo telefone), essas linhas contradiriam o bloco confirmado e saem; as outras (a memória)
 * continuam. Fonte nova com frase sobre consulta TEM de entrar aqui: o teste confere o texto de cada aviso contra esta lista.
 */
export const FONTES_QUE_FALAM_DE_CONSULTA: ReadonlySet<FonteComAviso> = new Set<FonteComAviso>(['agenda', 'etapa', 'paciente_na_franquia']);

/** A linha que abre o bloco: deixa claro que é falha de leitura, e não ausência do dado. */
export const ABERTURA_DO_AVISO =
  'Alguma consulta de dados falhou neste momento. «Não consegui conferir» NÃO é «não existe»: trate cada item abaixo como DESCONHECIDO.';

/**
 * O texto do bloco para as fontes que falharam (sem a etiqueta XML: cada canal envolve do seu jeito). Vazio quando nada falhou. A ordem é a de `FONTES_COM_AVISO`
 * (não a de chegada), e fonte repetida ou desconhecida é ignorada: o mesmo conjunto de falhas sempre gera o mesmo texto (o prompt não varia à toa).
 */
export function textoDoAvisoDeLeitura(falhas: readonly string[] | null | undefined, slug?: string | null): string {
  if (!falhas || falhas.length === 0) return '';
  // «diga que vai confirmar.» (fim das linhas que falam de consulta) vira o pedido à equipe nas unidades da regra do «não prometer retorno»; fora delas o texto é o de sempre
  const antes = fraseDaUnidade(null, 'leitura-falhou');
  const depois = fraseDaUnidade(slug, 'leitura-falhou');
  const linhas = FONTES_COM_AVISO.filter((f) => falhas.includes(f)).map((f) => `- ${antes === depois ? AVISO_POR_FONTE[f] : AVISO_POR_FONTE[f].split(antes).join(depois)}`);
  if (linhas.length === 0) return '';
  return [ABERTURA_DO_AVISO, ...linhas].join('\n');
}
