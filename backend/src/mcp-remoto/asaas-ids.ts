// Validação única dos ids do Asaas que entram em URL da API (/payments/{id} etc.).
// O Asaas passou a emitir ids com "_" depois do prefixo (ex.: pay_0_bcbwo3eusl02za),
// por isso o miolo aceita letras, números e "_". Nunca "/", ".", espaço ou "?":
// o id vai direto no caminho da URL.
const MIOLO = '[A-Za-z0-9_]{6,40}';
const RE_COBRANCA = new RegExp(`^pay_${MIOLO}$`);
const RE_ASSINATURA = new RegExp(`^sub_${MIOLO}$`);
const RE_CLIENTE = new RegExp(`^cus_${MIOLO}$`);

export const idCobrancaValido = (id: string): boolean => RE_COBRANCA.test(id);
export const idAssinaturaValido = (id: string): boolean => RE_ASSINATURA.test(id);
export const idClienteValido = (id: string): boolean => RE_CLIENTE.test(id);
