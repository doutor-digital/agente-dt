/**
 * O que o paciente ESCREVEU numa fala que tem trecho de ÁUDIO transcrito. A transcrição vem do reconhecedor de voz: nela «Iara» pode sair «Yara». Quem confere a grafia de um nome
 * (`chatwoot-sofia-conduta.ts`) precisa saber o que foi ESCRITO de fato. Fica numa tabela à parte (e não num campo de `Fala`) para a forma da fala — que muitos testes e módulos
 * comparam inteira — não mudar. Fala copiada (`{...f}`) perde a marca: quem lê cai no `content`, o lado conservador (a grafia da resposta é tida como escrita pelo paciente e fica).
 */
const ESCRITO = new WeakMap<object, string>();

export function marcarEscrito(fala: object, escrito: string): void {
  ESCRITO.set(fala, escrito);
}

/** O que ele escreveu na fala (sem a transcrição do áudio nem a leitura de imagem); sem marca, o `digitado` da fala ou, na falta dele, a fala inteira. */
export function escritoDe(fala: { content: string; digitado?: string }): string {
  return ESCRITO.get(fala) ?? fala.digitado ?? fala.content;
}
