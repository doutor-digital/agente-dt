import { FlaskConical } from 'lucide-react';

/**
 * Faixa fixa da prévia local. Só é desenhada quando a fonte é a fictícia (que só existe no `vite dev`),
 * então nunca aparece — nem é necessária — em produção.
 */
export function FaixaFicticia() {
  return (
    <div
      role="status"
      className="relative z-20 flex shrink-0 items-center justify-center gap-2 px-3 py-1.5 text-center text-[11.5px] font-semibold uppercase tracking-[0.14em]"
      style={{
        color: '#0a0b0c', // fixo (não muda com o tema): sempre escuro sobre o amarelo de aviso
        background: 'repeating-linear-gradient(135deg, #fbb315 0 14px, #e0a010 14px 28px)',
      }}
    >
      <FlaskConical className="size-3.5 shrink-0" aria-hidden />
      <span>Dados fictícios</span>
      <span className="hidden font-medium normal-case tracking-normal sm:inline">· prévia local, nada daqui veio do servidor</span>
    </div>
  );
}
