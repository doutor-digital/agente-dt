/**
 * QUEM É O APP DO CELULAR DA CLÍNICA, E O QUE ELE (ou o Kommo) FALA SOZINHO. Parte pura, sem import de ambiente.
 *
 * O celular da clínica entra no Kommo como autor `bot`: "WhatsApp Business" (coexistência, API oficial) ou "WhatsApp Lite" (QR
 * code). Quem escreve ali é gente. Mas o app também fala sozinho (saudação, ausência) e o Kommo despeja avisos de sistema como
 * se fossem saída — esses NÃO são fala da equipe.
 *
 * Medido em 18/11/2026 (leitura da rota /talks): em Caxias e Petrópolis nenhum envio do agente sai como "WhatsApp Lite" (94 de 94
 * e 134 de 134 saem como "Salesbot"); o que sai como Lite é gente, mais a ausência do app ("Agradecemos o seu contato!…", 35 em
 * Petrópolis em 72 h), o aviso «messageContextInfo» e o robô de Retomada ("Passando novamente porque vi…", Caxias).
 */

export type AppDoCelular = 'business' | 'lite';

const APPS = new Map<string, AppDoCelular>([
  ['whatsapp business', 'business'],
  ['whatsapp lite', 'lite'],
]);

/** Nomes (minúsculos) com que o Kommo assina a fala vinda do celular da clínica. */
export const NOMES_DOS_APPS_DO_CELULAR: readonly string[] = [...APPS.keys()];

/** Qual app do celular é este autor? null = não é app do celular. */
export function appDoCelular(autorNome: string | null | undefined): AppDoCelular | null {
  return APPS.get((autorNome ?? '').trim().toLowerCase()) ?? null;
}

/** Aviso do Kommo/WhatsApp que sai como mensagem de saída ("Unable to open this message…"). Igual ao que a `pausa-equipe` sempre usou. */
export const AVISO_DO_SISTEMA_BASE = /^(unable to (open|display) this message|n[aã]o foi poss[ií]vel (abrir|exibir) (esta|essa) mensagem)/i;

/** O mesmo aviso mais o «messageContextInfo» que o Lite mostra. É o que a cutucada usa (de qualquer autor). */
export const AVISO_DO_SISTEMA = new RegExp(`${AVISO_DO_SISTEMA_BASE.source}|^'?messagecontextinfo'? is not yet supported`, 'i');

/** Saudação/ausência que o app manda sozinho (Lite: "Agradecemos o seu contato! Nosso atendimento é de segunda a sexta…"). */
export const RESPOSTA_AUTOMATICA_TEXTO = /agradecemos o seu contato|nosso atendimento (é|e) de |fora do (nosso )?hor[aá]rio|hor[aá]rio de atendimento (é|e) /i;

/**
 * Saudação de modelo que o app cadastra (WhatsApp Business/Lite) e manda sozinho no primeiro contato. Medido em 09/12/2026:
 *  - Lite (Olímpia): «Olá, Seja Bem vindo (a) á Clínica … Somos especializados no tratamento das patologias da coluna…», ~0,7 s depois do
 *    paciente (69 falas em 14 dias, quase todas a PRIMEIRA «fala da equipe» do cartão). Só ESSE modelo tem a marca «(a)» no Lite (280 falas em 30 dias).
 *  - Business (Balsas): «Olá, tudo bem? 😄 Clínica … é especializada no tratamento de hérnia de disco…», que chegou 22–35 s depois do paciente
 *    (fora dos 20 s da regra de tempo).
 *
 * A marca «bem-vindo(a)» SOZINHA não basta em lugar nenhum: a secretária que assume a conversa também escreve «Seja muito bem-vindo(a)… vou dar
 * continuidade ao seu atendimento» (esse texto existe na rede, 39 vezes em 30 dias em Taubaté). Por isso ela só vale JUNTO do traço
 * «somos especializados no tratamento», que está no modelo de Olímpia.
 */
export const MARCA_BEM_VINDO_A = /bem[- ]?vind[oa]\s*\(a\)/i;
export const SAUDACAO_DE_MODELO_TEXTO = /(?:é|somos) especializad[oa]s? no tratamento/i;

/** O texto é o modelo de saudação de Olímpia (marca «bem-vindo(a)» E «somos especializados no tratamento», juntas)? */
export function ehModeloDeSaudacaoDeOlimpia(texto: string): boolean {
  const t = texto.trim();
  return MARCA_BEM_VINDO_A.test(t) && SAUDACAO_DE_MODELO_TEXTO.test(t);
}

/**
 * O texto é de modelo do WhatsApp BUSINESS (saudação «…é especializada no tratamento…» ou ausência)? Só o texto; quem decide se vale a hora é
 * `pausa-equipe.ts`. A marca «bem-vindo(a)» NÃO entra aqui: no Business ela não serve a nenhum caso medido e pegaria a secretária que assume.
 */
export function ehTextoDeModeloDoApp(texto: string): boolean {
  const t = texto.trim();
  return SAUDACAO_DE_MODELO_TEXTO.test(t) || RESPOSTA_AUTOMATICA_TEXTO.test(t);
}

/**
 * Saudação de modelo do WhatsApp LITE (`ehModeloDeSaudacaoDeOlimpia`), sem olhar a hora (no Lite a hora escondia fala humana rápida). Usada
 * SÓ pela `pausa-equipe`: NÃO entra em `ehFalaAutomaticaDoLite`, que também filtra o bloco <conversa_oficial> do prompt (a Sofia precisa ver que
 * a saudação saiu, senão cumprimenta de novo).
 */
export function ehSaudacaoDeModeloDoLite(m: { texto: string; autorNome: string; anexo?: unknown }): boolean {
  return appDoCelular(m.autorNome) === 'lite' && !m.anexo && ehModeloDeSaudacaoDeOlimpia(m.texto);
}

/**
 * Textos de robô do Kommo (etapa ▶ Retomada) que saem sem marca de robô: pelo celular (Caxias, "WhatsApp Lite") ou como o USUÁRIO
 * `internal` (Petrópolis; este caso é da cutucada). Na dúvida é robô: o erro custa uma cutucada a menos, nunca uma a mais.
 */
export const TEXTOS_DE_ROBO: readonly RegExp[] = [
  /passando novamente porque vi que voc[eê] procurou ajuda/i,
  /vi que voc[eê] demonstrou interesse no nosso tratamento, tentei contato/i,
];

/**
 * Mensagem de ROBÔ do Kommo (▶ Retomada) que saiu assinada pelo WhatsApp LITE? É robô, não equipe: a conversa a trata como a Sofia/Salesbot
 * (`normalizar` a marca 'sofia'), como sempre fez para os robôs. Só saída do Lite, sem anexo.
 */
export function ehRoboConhecidoDoLite(m: { texto: string; autorNome: string; anexo?: unknown }): boolean {
  return appDoCelular(m.autorNome) === 'lite' && !m.anexo && TEXTOS_DE_ROBO.some((r) => r.test(m.texto.trim()));
}

/**
 * A saída é fala automática do WhatsApp LITE pelo texto (sem olhar a hora): aviso do sistema (inclui o «messageContextInfo») ou, sem
 * anexo, texto de ausência/saudação. Não conta como «a equipe falou» em lugar nenhum: nem na pausa, nem no bloco <conversa_oficial> do
 * prompt, nem na leitura da régua. Vale SÓ para o Lite: o WhatsApp Business segue com a regra de tempo de sempre (`pausa-equipe.ts`).
 */
export function ehFalaAutomaticaDoLite(m: { texto: string; autorNome: string; anexo?: unknown }): boolean {
  if (appDoCelular(m.autorNome) !== 'lite') return false;
  const t = m.texto.trim();
  return AVISO_DO_SISTEMA.test(t) || (!m.anexo && RESPOSTA_AUTOMATICA_TEXTO.test(t));
}
