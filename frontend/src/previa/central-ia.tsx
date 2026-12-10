/**
 * Prévia da Central da IA com DADOS FICTÍCIOS, sem login e sem backend. Só existe no `vite dev`
 * (main.tsx faz import dinâmico dentro de `import.meta.env.DEV`), então nunca vai para o pacote de produção.
 *
 *   /__previa/central-ia/visao-geral            (ou linha-do-tempo, inspetor-de-contexto, nucleo, modelos-de-mensagem, erros, clinicas, avaliacao)
 *   ?execucao=<id>                              abre uma execução (ids ex_000sss: veja a lista na tela)
 *   ?estado=vazio | erro | lento                os estados de vazio, de erro e de carregamento
 */
import { CentralDaIA } from '../central-ia/CentralDaIA';

export function PreviaCentralDaIA() {
  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Reserva a largura da barra lateral do console (w-62): sem ela a prévia mostraria mais espaço do que a tela real tem. */}
      <div aria-hidden className="hidden w-62 shrink-0 items-end border-r border-zinc-800 bg-zinc-900/50 p-3 text-[11px] text-zinc-600 lg:flex">
        barra lateral do console (simulada)
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <CentralDaIA />
      </div>
    </div>
  );
}
