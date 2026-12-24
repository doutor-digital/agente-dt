/**
 * As definições de atributo que a Sofia do CRM precisa para gravar no cartão (cidade, idade, queixa) — auditoria de 17/12/2026 (Parauapebas: 0% de cidade, queixa e idade).
 *
 * Onde cada um mora, e por quê:
 *  - `cidade` e `idade` no CONTATO (são da pessoa, não do episódio; a conta do Trauma já tem `cidade` no contato — reaproveitada);
 *  - `cidade` e `idade` TAMBÉM na CONVERSA, como cópia (ver `ESPELHO_NO_CARTAO` em chatwoot-sofia-cartao.ts): com o «modo WhatsApp» a seção «Atributos do contato» fica escondida da atendente, e o cartão da conversa é o que ela lê;
 *  - `queixa` na CONVERSA (é do episódio; já está no molde do «cartão enxuto» das etapas de qualificação, chatwoot-cartao-enxuto.ts).
 * Quem escreve é `registrar_dados_do_paciente` (chatwoot-sofia-cartao.ts). Criar a definição é ESCRITA no Chatwoot de produção: o código do servidor NUNCA a cria sozinho; quem aplica é a pessoa,
 * com o script `definir-campos-do-cartao-sofia` (simula por padrão, `--aplicar` grava). Repetir é seguro: só cria o que falta e nunca troca o que já existe.
 *
 * Sem a definição, a Sofia grava mesmo assim (o Chatwoot guarda a chave), mas a tela NÃO mostra: o painel do Chatwoot 4.19.1 desenha só os atributos que têm definição
 * (CustomAttributes.vue itera `attributes/getAttributesByModel`). O valor aparece assim que a definição existe (medido 21/12: 4 queixas gravadas em Parauapebas, nenhuma definição).
 */
export interface DefinicaoDoCampo {
  chave: string;
  nome: string;
  tipo: 'text' | 'number';
  /** `attribute_model` da API: o contato ou a conversa */
  modelo: 'contact_attribute' | 'conversation_attribute';
  descricao: string;
}

export const CAMPOS_DO_CARTAO_DA_SOFIA: readonly DefinicaoDoCampo[] = [
  { chave: 'cidade', nome: 'Cidade', tipo: 'text', modelo: 'contact_attribute', descricao: 'Cidade onde o paciente mora (a Sofia registra quando ele conta).' },
  { chave: 'idade', nome: 'Idade', tipo: 'number', modelo: 'contact_attribute', descricao: 'Idade do paciente em anos (a Sofia registra quando ele conta).' },
  { chave: 'cidade', nome: 'Cidade', tipo: 'text', modelo: 'conversation_attribute', descricao: 'Cidade do paciente (cópia do contato, para aparecer no cartão da conversa).' },
  { chave: 'idade', nome: 'Idade', tipo: 'number', modelo: 'conversation_attribute', descricao: 'Idade do paciente em anos (cópia do contato, para aparecer no cartão da conversa).' },
  { chave: 'queixa', nome: 'Queixa', tipo: 'text', modelo: 'conversation_attribute', descricao: 'Queixa do paciente em poucas palavras (a Sofia registra quando ele conta).' },
];

export interface PedidoDeDefinicao {
  attribute_key: string;
  attribute_display_name: string;
  attribute_display_type: string;
  attribute_description: string;
  attribute_values: string[];
  attribute_model: DefinicaoDoCampo['modelo'];
}

/** O que falta criar, dado o que a conta já tem (`existentes`: `attribute_key` por modelo). Nunca devolve o que já existe. */
export function definicoesQueFaltam(existentes: { contato: ReadonlySet<string>; conversa: ReadonlySet<string> }, campos: readonly DefinicaoDoCampo[] = CAMPOS_DO_CARTAO_DA_SOFIA): PedidoDeDefinicao[] {
  return campos
    .filter((c) => !(c.modelo === 'contact_attribute' ? existentes.contato : existentes.conversa).has(c.chave))
    .map((c) => ({ attribute_key: c.chave, attribute_display_name: c.nome, attribute_display_type: c.tipo, attribute_description: c.descricao, attribute_values: [], attribute_model: c.modelo }));
}
