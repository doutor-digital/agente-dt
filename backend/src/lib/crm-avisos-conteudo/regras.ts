/**
 * Avisos do CRM disparados pelo CONTEÚDO da mensagem que o PACIENTE manda (regras puras, sem banco, rede nem relógio).
 * A orquestração (portas, registro «uma vez só», seco) está em `aviso.ts`.
 *
 * Quatro avisos, cada um com a sua chave em `lib/automacoes.ts`:
 *  - desmarcar:      paciente com consulta de pé na franquia escreve que quer desmarcar/cancelar/remarcar ou que não vai poder ir;
 *  - comprovante:    imagem/PDF de comprovante (lido pela visão) ou texto «comprovante / paguei / fiz o pix»;
 *  - exame:          foto/PDF que é exame de imagem ou laudo (lido pela visão, ou dito na legenda/nome do arquivo);
 *  - perdido-voltou: a conversa está em PERDIDO e o paciente escreveu de novo.
 */
import { primeiroNomeSeguro } from '../disparo/regras.js';
import type { ConsultaReal } from '../chatwoot-horario-combinado.js';

export const AVISOS = ['desmarcar', 'comprovante', 'exame', 'perdido-voltou'] as const;
export type Aviso = (typeof AVISOS)[number];

/** O id de cada aviso no catálogo de automações (`lib/automacoes.ts`). */
export const AUTOMACAO_DO_AVISO: Readonly<Record<Aviso, string>> = {
  desmarcar: 'chatwoot-aviso-desmarcar',
  comprovante: 'chatwoot-aviso-comprovante',
  exame: 'chatwoot-aviso-exame',
  'perdido-voltou': 'chatwoot-aviso-perdido-voltou',
};

/** A regra gravada em `chatwoot_regua_disparo` (UNIQUE caixa+conversa+regra+chave). */
export const REGRA_DO_AVISO: Readonly<Record<Aviso, string>> = {
  desmarcar: 'aviso-desmarcar',
  comprovante: 'aviso-comprovante',
  exame: 'aviso-exame',
  'perdido-voltou': 'aviso-perdido-voltou',
};

export const norm = (s: unknown): string =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

// ── o que o paciente disse ────────────────────────────────────────────────────────────────────────

const NAO_DESMARCAR =
  /\bnao (quero|vou|preciso|precisa|pretendo|desejo)( mais)? (desmarcar|cancelar|remarcar)|\bnao (desmarque|cancele|remarque)\b|\bnao (posso|consigo|pode|da|tem como|tenho como)( pra| para)? (mais )?(desmarcar|cancelar|remarcar)\b/;
// «não vou poder / conseguir» sozinho vale (é o que o paciente diz); «não vou poder PAGAR / enviar / falar…» é outra coisa
const OUTRA_COISA = String.raw`(?!\s+(?:pagar|fazer o pix|enviar|mandar|responder|falar|atender|ligar|ver|fazer|ajudar))`;
// o VERBO só vale no infinitivo, no imperativo, na 1ª pessoa e no substantivo — nunca no particípio («remarcado», «cancelada», «reagendou»)
const VERBO_DE_DESMARCAR = /\b(?:desmarc(?:ar|a|o|ue|amento|acao)|cancel(?:ar|a|o|e|amento)|remarc(?:ar|a|o|ue|acao)|reagend(?:ar|a|o|e|amento))\b/;
// INTENÇÃO: pedido («quero», «preciso», «posso», «por favor»…) ou fala curta e seca («desmarca!», «cancelar consulta»); frase longa sem pedido não conta
const INTENCAO = /\b(?:quero|queria|preciso|precisamos|gostaria|gostariamos|vou|vamos|posso|podemos|pode|podem|podia|favor|pfv|peco|pedir|necessito|tem como|da pra|da para|tenho que|terei que|tem que|teria como|seria possivel|e possivel|daria|precisava|precisaria|consegue|conseguiria)\b/;
// agradecimento pelo que a clínica JÁ fez («obrigada por remarcar») não é pedido
const AGRADECIMENTO = /\b(?:obrigad[oa]s?|agradeco|valeu)\s+(?:desde ja\s+)?(?:por|pelo)\s+(?:\w+\s+){0,2}(?:remarc|reagend|desmarc|cancel)\w*/;
const NAO_VOU_IR = new RegExp(
  [
    String.raw`\bnao (?:vou|vao) (?:conseguir|poder)\b${OUTRA_COISA}`,
    String.raw`\bnao (?:vou|vao) (?:dar|ir|comparecer)\b`,
    String.raw`\bnao (?:consigo|posso|da|tem como|tenho como|vai dar)(?: pra| para)? (?:mais )?(?:ir|vir|comparecer|aparecer)\b`,
    String.raw`\bnao (?:poderei|conseguirei)\b${OUTRA_COISA}`,
    String.raw`\bnao irei\b`,
  ].join('|'),
);

/** «desmarcar», «cancelar», «remarcar», «não vou conseguir ir», «não vou poder»… (e não «não quero desmarcar»). */
export function querDesmarcar(texto: unknown): boolean {
  const t = norm(texto);
  if (!t || NAO_DESMARCAR.test(t) || AGRADECIMENTO.test(t)) return false;
  if (NAO_VOU_IR.test(t)) return true;
  return VERBO_DE_DESMARCAR.test(t) && (INTENCAO.test(t) || t.split(' ').length <= 5);
}

const COMPROVANTE_NO_TEXTO =
  /\bcomprovante\b|\bpaguei\b|\btransferi\b|\b(fiz|feito|enviei|mandei|realizei|efetuei)\b[^.!?\n]{0,20}\b(pix|transferencia|pagamento|deposito)\b|\b(pix|pagamento|transferencia) (feito|realizado|efetuado|enviado)\b/;
/** Com anexo junto, basta a palavra solta («segue o pix», «sinal»). */
const COMPROVANTE_COM_ANEXO = /\b(comprovante|pix|paguei|transferi|transferencia|pagamento|sinal|recibo|deposito)\b/;
const EXAME_NA_LEGENDA = /\b(exames?|raio ?x|rx|ressonancia|tomografia|laudo|ultrassom|ultrassonografia|densitometria|eletroneuromiografia)\b/;

// «ainda não paguei», «não mandei o comprovante», «comprovante de comparecimento», «quando eu pagar mando», «vou pagar»: não é comprovante chegando
const NAO_E_COMPROVANTE =
  /\b(?:nao|nunca|ainda nao|ainda n) (?:paguei|transferi|fiz|enviei|mandei|realizei|efetuei)\b|\bnao (?:tenho|tem|mandei|enviei|recebi|achei|consigo enviar|consigo mandar)(?: \w+){0,2} comprovante\b|\bcomprovante de (?:comparecimento|presenca|consulta|matricula|residencia|agendamento)\b|\b(?:quando|assim que|depois que|se|apos) (?:eu )?(?:pagar|fizer|transferir|enviar|mandar)\b|\b(?:vou|irei|vamos|posso|podemos) (?:te )?(?:pagar|fazer o pix|fazer a transferencia|transferir|mandar o comprovante|enviar o comprovante)\b|\bamanha (?:eu )?(?:pago|faco|transfiro|mando)\b/;
// pagamento dito como FEITO (nunca «não paguei», «ainda não fiz o pix»)
const PAGAMENTO_FEITO = /(?<!\bnao )(?<!\bnunca )(?<!\bainda nao )\b(?:paguei|transferi|fiz (?:o|a|um|uma) (?:pix|transferencia|pagamento|deposito)|pix feito|pagamento (?:feito|realizado|efetuado))\b/;
export const textoDeComprovante = (texto: unknown, comAnexo: boolean): boolean => {
  const t = norm(texto);
  if (!t || !(comAnexo ? COMPROVANTE_COM_ANEXO : COMPROVANTE_NO_TEXTO).test(t)) return false;
  // a negativa só vence quando NÃO há pagamento já feito na fala («paguei, mas não tenho o comprovante», «já paguei, amanhã eu mando o print» avisam)
  return !NAO_E_COMPROVANTE.test(t) || PAGAMENTO_FEITO.test(t);
};
/** Palavra de exame na legenda ou no nome do arquivo (só vale COM anexo: «tenho um exame» sem arquivo não é exame que chegou). */
export const textoDeExame = (texto: unknown): boolean => EXAME_NA_LEGENDA.test(norm(texto));

/** SAIR / «pare de mandar»: quem pede para sair não é «chance de agendar». */
export const pediuParar = (texto: unknown): boolean => /^(sair|parar|pare|stop)\b|\b(pare|parem) de (me )?(mandar|enviar)\b|\bnao quero (mais )?(receber|mensagem|mensagens)\b/.test(norm(texto));

// ── os anexos da mensagem ─────────────────────────────────────────────────────────────────────────

export interface Anexo {
  tipo: 'foto' | 'pdf';
  url: string;
  /** o nome do arquivo, quando o endereço o traz (serve para achar «comprovante.pdf», «laudo.pdf») */
  nome: string;
}

/** Os anexos que podem ser comprovante ou exame (foto e PDF); áudio, vídeo e outros arquivos ficam de fora. */
export function anexosDaMensagem(corpo: any): Anexo[] {
  const lista: any[] = Array.isArray(corpo?.attachments) ? corpo.attachments : [];
  const saida: Anexo[] = [];
  for (const a of lista) {
    const url = typeof a?.data_url === 'string' ? a.data_url : '';
    if (!url) continue;
    let nome = '';
    try {
      nome = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    } catch {
      nome = '';
    }
    const tipoArquivo = String(a?.file_type ?? '');
    const ehPdf = /\.pdf$/i.test(nome) || String(a?.extension ?? '').toLowerCase() === 'pdf';
    if (tipoArquivo === 'image') saida.push({ tipo: 'foto', url, nome });
    else if (tipoArquivo === 'file' && ehPdf) saida.push({ tipo: 'pdf', url, nome });
  }
  return saida;
}

/** «1 foto», «2 fotos», «1 PDF», «2 PDFs», «3 arquivos» (misto). */
export function descricaoDosAnexos(anexos: readonly Anexo[]): string {
  const f = anexos.filter((a) => a.tipo === 'foto').length;
  const p = anexos.length - f;
  if (f && !p) return `${f} ${f === 1 ? 'foto' : 'fotos'}`;
  if (p && !f) return `${p} ${p === 1 ? 'PDF' : 'PDFs'}`;
  return `${anexos.length} arquivos`;
}

// ── o texto dos avisos ────────────────────────────────────────────────────────────────────────────

/** A fala do paciente no aviso: uma linha, até `max` caracteres, sem número comprido (telefone, CPF, chave Pix). */
export function trechoDoPaciente(texto: unknown, max = 80): string {
  const limpo = String(texto ?? '')
    .replace(/\S+@\S+\.\S+/g, '…') // e-mail
    .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, '…') // CPF
    .replace(/(?<!\d)\(?\d{2}\)?[ .-]?9?\d{4}[ .-]?\d{4}(?!\d)/g, '…') // telefone
    .replace(/\d{9,}/g, '…') // qualquer número longo (chave Pix, documento); a data «10/12/2026» fica
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (limpo.length <= max) return limpo;
  return `${limpo.slice(0, max - 1).trimEnd()}…`;
}

/** No grupo, só o primeiro nome (nunca telefone nem sobrenome); sem nome seguro, «Um paciente». */
export const nomeNoGrupo = (nome: string | null | undefined): string => primeiroNomeSeguro(nome) ?? 'Um paciente';

/** «hoje 14h30», «amanhã 14h», «20/11 14h30». `hoje` = «AAAA-MM-DD» no relógio da clínica. */
export function rotuloDaConsulta(c: ConsultaReal, hoje: string): string {
  const [h, m] = c.hora.split(':');
  const hora = `${Number(h)}h${m && m !== '00' ? m : ''}`;
  const dias = Math.round((Date.parse(`${c.dia}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
  const quando = dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : `${c.dia.slice(8, 10)}/${c.dia.slice(5, 7)}`;
  return `${quando} ${hora}`;
}

/** «R$ 50» ou «R$ 50,50». */
export const valorEmReais = (v: number): string => `R$ ${Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',')}`;

export interface DadosDoTexto {
  aviso: Aviso;
  nome: string;
  trecho: string;
  /** desmarcar: a consulta (o «hoje/amanhã» é montado NO ENVIO, com o dia de então) */
  consulta?: ConsultaReal;
  /** comprovante: «R$ 50» (só quando a leitura é segura) */
  valor?: string | null;
  /** exame: «1 foto» */
  anexos?: string;
  /** exame: o exame foi anexado de fato no cadastro da franquia? (nenhum caminho do CRM faz isso hoje: sempre false) */
  naFranquia?: boolean;
}

/** As linhas do aviso SEM o cabeçalho e SEM o link (é o que vai na nota privada da conversa: só ela leva a fala do paciente). `hoje` = «AAAA-MM-DD» no relógio da clínica. */
export function corpoDoAviso(d: DadosDoTexto, hoje: string): string[] {
  const fala = d.trecho ? [`"${d.trecho}"`] : [];
  switch (d.aviso) {
    case 'desmarcar':
      return [`📅❌ ${d.nome} quer DESMARCAR — consulta ${d.consulta ? rotuloDaConsulta(d.consulta, hoje) : ''}`.trimEnd(), ...fala, 'Ligue e ofereça outro horário'];
    case 'comprovante':
      return [`💰 ${d.nome} mandou comprovante${d.valor ? ` (${d.valor})` : ''}`, 'Confira no extrato antes de confirmar'];
    case 'exame':
      return [`🩻 ${d.nome} mandou exame${d.anexos ? ` (${d.anexos})` : ''}`, d.naFranquia ? 'Já está no cadastro da franquia' : 'Confira na conversa'];
    case 'perdido-voltou':
      return [`🔁 ${d.nome} voltou a escrever (estava em PERDIDO)`, ...fala, 'Responda: é chance de agendar'];
  }
}

/**
 * O WhatsApp do grupo: cabeçalho da unidade + corpo + link da conversa. SEM a fala do paciente (LGPD: o grupo tem muita gente e a fala pode trazer queixa de saúde):
 * a fala fica só na nota privada da conversa.
 */
export function textoDoGrupo(unidade: string, d: DadosDoTexto, link: string, hoje: string): string {
  return [`Doutor Digital · ${unidade}`, ...corpoDoAviso({ ...d, trecho: '' }, hoje), ...(link ? [link] : [])].join('\n');
}

/**
 * A consulta que o CRM guardou na conversa (`data_consulta`/`hora_consulta`/`situacao_consulta`), só se AINDA é de pé: dia E hora depois de agora (no relógio da clínica).
 * Sem o «agora local» (fuso que não resolveu) não há como afirmar nada: null.
 */
export function consultaDePeDoAtributo(doAtributo: ConsultaReal | null, agoraLocal: ConsultaReal | null): ConsultaReal | null {
  if (!doAtributo || !agoraLocal) return null;
  return `${doAtributo.dia} ${doAtributo.hora}` > `${agoraLocal.dia} ${agoraLocal.hora}` ? doAtributo : null;
}
