/**
 * Quem pode chamar `/api/extensao/*` por navegador: SÓ a extensão (origem `chrome-extension://<id>`), com o id da lista `EXTENSAO_IDS`
 * (ids separados por vírgula; o id é fixo porque o manifesto leva a chave pública — ver `extensao-whatsapp/README.md`). Lista vazia = ninguém:
 * fecha por padrão. Chamada SEM cabeçalho Origin (curl, servidor) não é de navegador e só passa com token.
 */
const ID_DE_EXTENSAO = /^[a-p]{32}$/;

export function idsDaExtensao(e: NodeJS.ProcessEnv = process.env): string[] {
  return String(e.EXTENSAO_IDS ?? '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => ID_DE_EXTENSAO.test(s));
}

export function origemDaExtensaoPermitida(origin: string | undefined | null, e: NodeJS.ProcessEnv = process.env): boolean {
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin ?? '');
  return !!m && idsDaExtensao(e).includes(m[1]!);
}
