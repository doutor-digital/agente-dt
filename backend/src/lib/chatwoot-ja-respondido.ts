/**
 * Chave `chatwoot-ja-respondido`: a Sofia do CRM Atende não pergunta de novo o que o paciente já respondeu (há quanto tempo dói, a cidade, como a dor atrapalha a rotina).
 *
 * É a CAMADA 1 da regra `pergunta-ja-respondida` (o bloco `<ja_respondido>` no prompt), levada ao Atende: lá o prompt sai sem histórico (`rodarTesteDaSofia`), então a chave do Kommo, ligada
 * em Parauapebas, não agia no 0153. A camada 2 (refazer a resposta que repete a pergunta) NÃO vem para cá: medida em 10/12, ela agiu 2 vezes no Kommo, e a 1 faz o trabalho.
 *
 * Chave própria (não reaproveita `pergunta-ja-respondida`): essa já está ligada em Parauapebas, e o deploy mudaria o 0153 sem o sim do dono. Nasce DESLIGADA: sem linha em
 * `unit_automacoes`, nada muda (o preâmbulo sai igual, byte a byte). Vale por unidade E só na caixa que lista `chatwoot-ja-respondido` na lista de automações dela.
 * Em «só no papel» calcula e só anota no registro do contexto; ligada, o bloco entra no preâmbulo.
 * LIMITE: conta só as falas da rodada (a janela das últimas mensagens que a Sofia lê); o histórico fundo do `chatwoot-enxerga-paciente` (falas com marca de equipe) não entra no cálculo.
 */
import { jaRespondidas, renderJaRespondido } from '../agent/pergunta-respondida.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { caixaListaAutomacao } from './chatwoot-unidades.js';

export const ID_JA_RESPONDIDO = 'chatwoot-ja-respondido';
/** Os temas que `jaRespondidas` conhece (`Tema` em pergunta-respondida.ts): o «total» do registro; o teste confere que é este o número. */
export const TOTAL_DE_TEMAS = 3;

/** O estado da chave PARA ESTA CAIXA: unidade E lista da caixa. Caixa sem lista, ou com lista que não a cita, é `desligado`. */
export function estadoDoJaRespondido(slug: string, caixa: number): Estado {
  if (!caixaListaAutomacao(caixa, ID_JA_RESPONDIDO)) return 'desligado';
  return estadoDaAutomacao(slug, ID_JA_RESPONDIDO, process.env.CHATWOOT_JA_RESPONDIDO_SLUGS);
}

export interface JaRespondidoDaConversa {
  /** o bloco `<ja_respondido>` para o preâmbulo; null = nada a dizer */
  bloco: string | null;
  /** quantos temas (0 a 3); é o que o registro do contexto anota — nunca o texto do paciente */
  temas: number;
}

/**
 * O que o paciente já respondeu nas falas desta conversa (só a conversa: o cartão do Kommo não existe no Atende). Pura: sem banco, sem rede.
 * `falas` são as da rodada do Atende (`role` user/assistant, SEM as marcas «[Equipe da clínica]» do `chatwoot-enxerga-paciente`); aqui viram o formato que `jaRespondidas` lê (paciente/ia).
 */
export function jaRespondidoDaConversa(falas: ReadonlyArray<{ role: 'user' | 'assistant'; content: string; digitado?: string }>): JaRespondidoDaConversa {
  // `digitado` = o que o paciente ESCREVEU (sem o texto lido de foto/PDF: um laudo com «há 2 anos» não é a resposta dele), como os outros reconhecedores leem
  const ja = jaRespondidas(falas.map((f) => ({ papel: f.role === 'user' ? ('paciente' as const) : ('ia' as const), texto: f.digitado ?? f.content })), null);
  const bloco = renderJaRespondido(ja);
  return { bloco: bloco || null, temas: ja.length };
}
