import { useEffect, useState } from 'react';
import { BookOpen, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../context/AuthContext';
import { tabToPath } from '../hooks/useRoute';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { aoAlternarBarra, estadoDaBarra } from '../lib/barra-lateral';
import {
  NAV_ITEMS,
  SECTION_LABEL,
  type AppTab,
  type NavItem,
  type NavSection,
} from '../lib/nav';

export type { AppTab };

const LOGO_URL = '/logo-dd.png';
const COLLAPSE_KEY = 'sidebar:collapsed';
const SECTION_ORDER: NavSection[] = ['operacao', 'agente', 'analise', 'plataforma'];

export function AppSidebar({
  tab,
  onChange,
  onBackToHub,
  recolherEmTelaEstreita,
}: {
  tab: AppTab;
  onChange: (t: AppTab) => void;
  onBackToHub?: () => void;
  /** A tela atual precisa da largura toda no celular (Central da IA): abaixo de 1024 px a barra vira só os ícones, sem mexer na preferência salva. */
  recolherEmTelaEstreita?: boolean;
}) {
  const { user } = useAuth();
  const telaEstreita = useMediaQuery('(max-width: 1023px)');
  const [collapsedPref, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsedPref ? '1' : '0');
    } catch {
    }
  }, [collapsedPref]);
  // «Expandir» abaixo de 1024 px na Central abre a barra POR CIMA do conteúdo (regra e teste em lib/barra-lateral.ts).
  const [sobreposta, setSobreposta] = useState(false);
  const entrada = { preferenciaRecolhida: collapsedPref, telaEstreitaNaCentral: !!recolherEmTelaEstreita && telaEstreita, sobreposta };
  const { recolhida: collapsed, comoSobreposicao } = estadoDaBarra(entrada);
  const alternar = (querRecolher: boolean) => {
    const p = aoAlternarBarra(entrada, querRecolher);
    setCollapsed(p.preferenciaRecolhida);
    setSobreposta(p.sobreposta);
  };
  // Trocou de tela ou a janela ficou larga: a sobreposição não faz mais sentido.
  useEffect(() => setSobreposta(false), [tab, telaEstreita]);

  const visible = NAV_ITEMS.filter((n) => !n.superOnly || user?.role === 'SUPER_ADMIN');

  return (
    <>
    {comoSobreposicao && (
      <>
        {/* Ocupa o lugar da barra recolhida para o conteúdo não pular, e escurece o resto: toque fora fecha. */}
        <div className="w-16 shrink-0" aria-hidden />
        <button type="button" aria-label="Fechar o menu" onClick={() => alternar(true)} className="fixed inset-0 z-40 bg-black/60" />
      </>
    )}
    <aside
      className={clsx(
        'shrink-0 h-full flex flex-col border-r border-zinc-800 bg-zinc-900/50 transition-[width] duration-200 ease-out',
        comoSobreposicao && 'bg-zinc-900',
        comoSobreposicao && 'fixed inset-y-0 left-0 z-50 shadow-2xl shadow-black/60',
        collapsed ? 'w-16' : 'w-62',
      )}
    >
      <div
        className={clsx(
          'h-14 shrink-0 flex items-center gap-2.5 border-b border-zinc-800',
          collapsed ? 'justify-center px-2' : 'px-3',
        )}
      > 
        <button
          type="button"
          onClick={onBackToHub}
          disabled={!onBackToHub}
          title={onBackToHub ? 'Trocar de agente' : 'Agente DT'}
          className={clsx(
            'flex items-center gap-2.5 min-w-0 rounded-lg p-1 -m-1 transition-colors',
            onBackToHub && 'hover:bg-zinc-800/70 cursor-pointer',
          )}
        >
          <img
            src={LOGO_URL}
            alt=""
            className="w-8 h-8 rounded-lg object-contain shrink-0 ring-1 ring-zinc-800 bg-zinc-950 p-1"
          />
          {!collapsed && (
            <span className="flex flex-col items-start min-w-0">
              <span className="text-[13px] font-semibold text-zinc-50 leading-none tracking-tight">
                Agente DT
              </span>
              <span className="text-[10px] text-zinc-500 leading-none mt-1">Console</span>
            </span>
          )}
        </button>

        {!collapsed && (
          <button
            type="button"
            onClick={() => alternar(true)}
            title="Recolher menu"
            className="ml-auto p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            <PanelLeftClose size={15} />
          </button>
        )}
      </div>

      <nav className={clsx('flex-1 overflow-y-auto overflow-x-hidden py-3', collapsed ? 'px-2' : 'px-2.5')}>
        {SECTION_ORDER.map((section) => {
          const items = visible.filter((n) => n.section === section);
          if (items.length === 0) return null;
          return (
            <div key={section} className="mb-4 last:mb-0">
              {collapsed ? (
                <div className="h-px bg-zinc-800 mx-2 mb-2 first:hidden" />
              ) : (
                <div className="eyebrow px-2.5 mb-1.5">{SECTION_LABEL[section]}</div>
              )}
              <ul className="space-y-0.5">
                {items.map((item) => (
                  <NavLink
                    key={item.id}
                    item={item}
                    active={tab === item.id}
                    collapsed={collapsed}
                    onClick={(t) => {
                      setSobreposta(false);
                      onChange(t);
                    }}
                  />
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      <div
        className={clsx(
          'shrink-0 border-t border-zinc-800 p-2 flex items-center gap-1',
          collapsed ? 'flex-col' : '',
        )}
      >
        {collapsed && (
          <button
            type="button"
            onClick={() => alternar(false)}
            title="Expandir menu"
            className="w-full flex items-center justify-center p-2 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        <a
          href="/docs"
          target="_blank"
          rel="noopener"
          title="Documentação"
          className={clsx(
            'flex items-center gap-2 rounded-lg text-xs text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors',
            collapsed ? 'w-full justify-center p-2' : 'flex-1 px-2.5 py-2',
          )}
        >
          <BookOpen size={14} />
          {!collapsed && <span>Documentação</span>}
        </a>
      </div>
    </aside>
    </>
  );
}

function NavLink({
  item,
  active,
  collapsed,
  onClick,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onClick: (t: AppTab) => void;
}) {
  const Icon = item.icon;
  return (
    <li>
      <a
        href={tabToPath(item.id)}
        title={collapsed ? item.label : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
          e.preventDefault();
          onClick(item.id);
        }}
        className={clsx(
          'group relative flex items-center gap-2.5 rounded-lg text-[13px] transition-colors duration-150',
          collapsed ? 'justify-center px-0 py-2.5' : 'px-2.5 py-2',
          active
            ? 'bg-zinc-800 text-zinc-50 font-medium'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60',
        )}
      >
        <span
          className={clsx(
            'absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-brand-400 transition-opacity',
            active ? 'opacity-100' : 'opacity-0',
          )}
        />
        <Icon
          size={16}
          strokeWidth={active ? 2.1 : 1.8}
          className={clsx('shrink-0', active ? 'text-brand-400' : 'text-zinc-500 group-hover:text-zinc-300')}
        />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </a>
    </li>
  );
}
