/**
 * O pulso do alarme de número caído: «o alarme leu o Kapso desta unidade há pouco». O vigia de caixa (`caixa-vigia.ts`) só cala a frase da saúde do Kapso dele quando o alarme
 * está de fato vivo e lendo — com a chave ligada mas o worker parado (ALARME_NUMERO=0, falta de KAPSO_API_KEY, varredura quebrando) a unidade ficaria sem nenhum aviso de saúde.
 * Módulo à parte para o vigia não importar o alarme (o alarme já importa o vigia).
 */
const pulsos = new Map<string, number>();
/** O alarme varre de 5 em 5 min: um pulso com mais de 15 min é alarme parado. */
export const VALIDADE_DO_PULSO_MS = 15 * 60_000;

export function marcarPulso(slug: string, agora: number): void {
  pulsos.set(slug, agora);
}

export function alarmeVivo(slug: string, agora: number = Date.now()): boolean {
  const t = pulsos.get(slug);
  return t !== undefined && agora - t <= VALIDADE_DO_PULSO_MS;
}

/** Só para teste. */
export function esquecerOsPulsos(): void {
  pulsos.clear();
}
