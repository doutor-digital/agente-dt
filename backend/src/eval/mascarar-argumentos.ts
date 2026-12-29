/**
 * Os argumentos das ferramentas vão para o `resultado.json`, que o workflow do Promptfoo publica como artefato num repositório PÚBLICO. Os casos são
 * sintéticos, mas o que o modelo escreve num argumento pode vir do prompt montado com o banco (telefone da unidade, chave Pix): antes de gravar,
 * e-mail vira «***@***» e sequência com 8 dígitos ou mais (telefone, CPF, CNPJ) ou chave Pix aleatória vira «***».
 * Data ISO fica: é valor de campo que o portão precisa comparar.
 */
const EMAIL = /[^\s@"']+@[^\s@"']+\.[^\s@"']+/g;
const CHAVE_ALEATORIA = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const DATA_OU_NUMERO = /(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?)|\+?\(?\d(?:[\s()./-]{0,2}\d){7,}/g;
const DATA_BR = /(\d{2}\/\d{2}\/\d{4})/;

function mascararTexto(s: string): string {
  return s
    .replace(EMAIL, '***@***')
    .replace(CHAVE_ALEATORIA, '***')
    .split(DATA_BR)
    .map((parte, i) => (i % 2 ? parte : parte.replace(DATA_OU_NUMERO, (_achado, data: string | undefined) => data ?? '***')))
    .join('');
}

export function mascararArgumentos(valor: unknown): unknown {
  if (typeof valor === 'string') return mascararTexto(valor);
  if (typeof valor === 'number') return Math.abs(valor) >= 1e7 ? '***' : valor;
  if (Array.isArray(valor)) return valor.map(mascararArgumentos);
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mascararArgumentos(v)]));
  return valor;
}
