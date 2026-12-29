/**
 * O pedido à IA da organização do cartão e a leitura da resposta (Salto e Tatuí, 22/12/2026). Regras de decisão em
 * `organizacao-ia-regras.ts`.
 *
 * A IA NÃO decide Quente, nem etapa, nem motivo: ela só diz o que o paciente DISSE, com a frase dele. Quem decide é o código.
 * Por isso o pedido pergunta fatos («onde mora?», «quer marcar?», «disse que vai pensar?»), e não «qual a temperatura?».
 */
import { z } from 'zod';
import type { FalaDaConversa } from './sugestao-motivo.js';
import { SITUACOES, type FatosBrutos } from './organizacao-ia-regras.js';

const MAX_FALAS = 60;
const MAX_CHARS_POR_FALA = 500;

const ROTULO = { PACIENTE: 'PACIENTE', SOFIA: 'CLÍNICA (assistente virtual ou robô)', EQUIPE: 'CLÍNICA (atendente)' } as const;

export function instrucao(doresExtras: readonly string[] = []): string {
  const extras = doresExtras.length ? ` Esta clínica TAMBÉM trata: ${doresExtras.join('; ')}.` : '';
  return [
    'Você lê a conversa de WhatsApp entre um paciente (ou interessado) e uma clínica de coluna (hérnia de disco, dor lombar, cervical, ciática) e extrai FATOS para organizar o cartão dele no CRM.',
    'Você NÃO conversa, NÃO responde ao paciente e NÃO decide nada além dos fatos pedidos. Responda SOMENTE com JSON.',
    'Regras:',
    '- Cada fato precisa da frase LITERAL da conversa que o prova (até 140 caracteres), em «trecho_…» — a do PACIENTE (ou de quem escreve por ele). Sem frase, devolva o fato como "nao_sei" ou null.',
    '- Se quem escreve é parente do paciente (filho, mãe, esposa), os fatos são do PACIENTE, a pessoa que vai consultar: a frase do parente vale.',
    '- Julgue a situação do FIM da conversa: o que ele disse por último vale mais que o que disse no começo.',
    'Campos:',
    '- "cidade": a cidade onde o paciente MORA, só se foi escrita na conversa (ex.: «moro em Itu»). Senão null. Cidade de onde trabalha ou viaja não vale.',
    `- "dor_tratada": "sim" se descreve dor, formigamento ou dormência de COLUNA (pescoço/cervical, costas/lombar/torácica, ciática, hérnia de disco, dor que desce pela perna ou pelo braço).${extras} "nao" se a dor é de outra região (joelho, ombro, quadril isolado, pé, mão, dente…) que a clínica não trata; "nao_sei" se não descreveu dor.`,
    '- "regiao_da_dor": "Lombar" (parte de baixo das costas, ciático, perna), "Cervical" (pescoço, nuca, braço formigando), "Torácica" (meio das costas), "Outra", ou "Não informada".',
    '- "queixa": o que ele sente, curto, com as palavras DELE (onde dói, há quanto tempo, o que limita). Pergunta de preço ou horário NÃO é queixa. Não acrescente sintoma, tempo ou causa que ele não citou.',
    '- "quer_avaliar": "sim" só se mostrou intenção de marcar a avaliação: perguntou dia ou horário, aceitou um horário, pediu o endereço, mandou os dados para o cadastro ou disse que quer marcar. "nao" se recusou marcar. "nao_sei" se só perguntou valor, convênio, como é o tratamento, ou só conversou. Perguntar só o preço NÃO é intenção de marcar.',
    '- "marcou": "sim" se a conversa mostra que a consulta JÁ FOI MARCADA (dia e hora combinados, «ficou agendado para quinta às 15h», o paciente confirmou). A frase pode ser da clínica. Intenção ou oferta de horário sem confirmação = "nao_sei". Se depois ela foi desmarcada, cancelada ou ficou para remarcar, "nao_sei".',
    `- "situacao": uma de ${SITUACOES.map((s) => `"${s}"`).join(', ')}. "vai_pensar" = disse que vai pensar, se organizar para decidir, ver com a família ou voltar depois. "decidindo_agora" = avaliou e diz que está decidindo para fechar logo. "volta_com_data" = deu uma data ou período para voltar a falar. "sem_dinheiro_volta" = sem dinheiro agora, mas vai se organizar e voltar. "sem_dinheiro" = sem condição e encerrou (não vai voltar). "plano_de_saude" = só aceita atendimento por plano/convênio e desistiu por não ser da clínica. "ja_em_tratamento" = já é paciente da clínica em tratamento. "outra_cidade" = mora em outra cidade e disse que não vai conseguir ir. "viajando" = está viajando. "nenhuma" se nada disso.`,
    '- "data_para_voltar": AAAA-MM-DD, SÓ se situacao for "vai_pensar", "volta_com_data" ou "sem_dinheiro_volta" e ele deu um dia ou período claro (use a data de hoje informada abaixo para resolver «semana que vem», «dia 10», «depois do feriado»). Senão null.',
    'Formato: {"cidade":null,"trecho_cidade":null,"dor_tratada":"nao_sei","regiao_da_dor":"Não informada","trecho_dor":null,"queixa":null,"trecho_queixa":null,"quer_avaliar":"nao_sei","trecho_intencao":null,"marcou":"nao_sei","trecho_marcou":null,"situacao":"nenhuma","data_para_voltar":null,"trecho_situacao":null}',
  ].join('\n');
}

export function conversaParaALeitura(falas: readonly FalaDaConversa[], max = MAX_FALAS): string {
  return (
    falas
      .slice(-max)
      .map((f) => `${ROTULO[f.autor]}: ${f.texto.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS_POR_FALA) || '[mensagem vazia]'}`)
      .join('\n') || '(sem mensagens)'
  );
}

export function montarPedido(falas: readonly FalaDaConversa[], o: { hoje: string; cidadeDoCartao: string | null; etapa: string; unidade: string }): string {
  return [
    `Hoje é ${o.hoje}. Clínica: ${o.unidade}. Etapa do cartão: ${o.etapa}.`,
    o.cidadeDoCartao ? `Cidade que já está no cartão (não precisa repetir): ${o.cidadeDoCartao}.` : 'O cartão ainda não tem cidade.',
    '',
    'Conversa (da mais antiga à mais nova):',
    conversaParaALeitura(falas),
  ].join('\n');
}

const Texto = z.union([z.string(), z.null()]).optional();
const BrutosZ = z.object({
  cidade: Texto,
  trecho_cidade: Texto,
  regiao_da_dor: Texto,
  dor_tratada: Texto,
  trecho_dor: Texto,
  queixa: Texto,
  trecho_queixa: Texto,
  quer_avaliar: Texto,
  trecho_intencao: Texto,
  marcou: Texto,
  trecho_marcou: Texto,
  situacao: Texto,
  data_para_voltar: Texto,
  trecho_situacao: Texto,
});

/** Lê o JSON da resposta (a IA às vezes embrulha em ```). `null` = não deu para ler: nada é decidido. */
export function lerFatosBrutos(texto: string): FatosBrutos | null {
  const ini = texto.indexOf('{');
  const fim = texto.lastIndexOf('}');
  if (ini < 0 || fim <= ini) return null;
  try {
    const r = BrutosZ.safeParse(JSON.parse(texto.slice(ini, fim + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
