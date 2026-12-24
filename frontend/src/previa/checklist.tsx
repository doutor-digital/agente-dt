/**
 * Prévia da tela «Checklist da clínica» — só no servidor de desenvolvimento (main.tsx importa dentro de
 * `import.meta.env.DEV`). Lê /__previa-checklist/<slug>.json (pasta public/__previa-checklist, fora do git),
 * gerado por `tsx src/scripts/conferir-checklist.ts --slug <slug> --json` numa conexão SÓ LEITURA.
 * Marcar aqui muda só a tela (nada é gravado).
 */
import { useEffect, useState } from 'react';
import { ChecklistView } from '../components/ChecklistPanel';
import type { ChecklistClinica } from '../lib/api';

export function PreviaChecklist() {
  const slug = new URLSearchParams(window.location.search).get('u') ?? 'imperatriz';
  const [dados, setDados] = useState<ChecklistClinica | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [entrega, setEntrega] = useState('');
  useEffect(() => {
    fetch(`/__previa-checklist/${encodeURIComponent(slug)}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`sem JSON da prévia para «${slug}»`))))
      .then((d: ChecklistClinica) => {
        setDados(d);
        setEntrega(d.dataEntrega ?? '');
      })
      .catch((e: Error) => setErro(e.message));
  }, [slug]);
  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <ChecklistView
        dados={dados}
        nome={slug}
        carregando={false}
        ocupado={false}
        erro={erro}
        entrega={entrega}
        setEntrega={setEntrega}
        onRecarregar={() => undefined}
        onSalvarEntrega={() => undefined}
        marcar={() => undefined}
      />
    </div>
  );
}
