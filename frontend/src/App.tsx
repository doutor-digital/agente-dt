import { lazy, Suspense, useEffect, useState } from 'react';
import { AppSidebar } from './components/AppSidebar';
import { TopBar } from './components/TopBar';
import { CommandPalette, useCommandPalette } from './components/CommandPalette';
import { OnboardingModal } from './components/OnboardingModal';
import { UnitHub } from './components/UnitHub';
import { UnitProvider, useUnit } from './context/UnitContext';
import { KommoMetaProvider } from './context/KommoMetaContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Login } from './components/Login';
import { Splash } from './components/Splash';
import { useRoute } from './hooks/useRoute';
import { ehHostDoSuporte } from './lib/hostSuporte';

const MinhaIaPanel = lazy(() =>
  import('./components/MinhaIaPanel').then((m) => ({ default: m.MinhaIaPanel })),
);
const DashboardPanel = lazy(() =>
  import('./components/DashboardPanel').then((m) => ({ default: m.DashboardPanel })),
);
const TracesView = lazy(() =>
  import('./components/TracesView').then((m) => ({ default: m.TracesView })),
);
const ErrorsPanel = lazy(() =>
  import('./components/ErrorsPanel').then((m) => ({ default: m.ErrorsPanel })),
);
const DeliveryMonitorPanel = lazy(() =>
  import('./components/DeliveryMonitorPanel').then((m) => ({ default: m.DeliveryMonitorPanel })),
);
const ConversationsPanel = lazy(() =>
  import('./components/ConversationsPanel').then((m) => ({ default: m.ConversationsPanel })),
);
const LlmCallsPanel = lazy(() =>
  import('./components/LlmCallsPanel').then((m) => ({ default: m.LlmCallsPanel })),
);
const PromptsPanel = lazy(() =>
  import('./components/PromptsPanel').then((m) => ({ default: m.PromptsPanel })),
);
const WizardPanel = lazy(() =>
  import('./components/WizardPanel').then((m) => ({ default: m.WizardPanel })),
);
const PlaygroundPanel = lazy(() =>
  import('./components/PlaygroundPanel').then((m) => ({ default: m.PlaygroundPanel })),
);
const TrainingPanel = lazy(() =>
  import('./components/TrainingPanel').then((m) => ({ default: m.TrainingPanel })),
);
const FontesPanel = lazy(() =>
  import('./components/FontesPanel').then((m) => ({ default: m.FontesPanel })),
);
const AcoesPanel = lazy(() =>
  import('./components/AcoesPanel').then((m) => ({ default: m.AcoesPanel })),
);
const AgendaPanel = lazy(() => import('./components/AgendaPanel'));
const FollowUpPanel = lazy(() => import('./components/FollowUpPanel'));
const CrmFranquiaPanel = lazy(() => import('./components/CrmFranquiaPanel'));
const ImplantacaoPanel = lazy(() => import('./components/ImplantacaoPanel'));
const ChecklistPanel = lazy(() => import('./components/ChecklistPanel'));
const AutomacoesPanel = lazy(() => import('./components/AutomacoesPanel'));
const SuportePanel = lazy(() => import('./components/SuportePanel'));
const ResultadosPanel = lazy(() =>
  import('./components/ResultadosPanel').then((m) => ({ default: m.ResultadosPanel })),
);
const ResultadoDisparoPanel = lazy(() =>
  import('./components/ResultadoDisparoPanel').then((m) => ({ default: m.ResultadoDisparoPanel })),
);
const ComoFuncionaPanel = lazy(() =>
  import('./components/ComoFuncionaPanel').then((m) => ({ default: m.ComoFuncionaPanel })),
);
const SaudeIaPanel = lazy(() =>
  import('./components/SaudeIaPanel').then((m) => ({ default: m.SaudeIaPanel })),
);
const CapturesPanel = lazy(() =>
  import('./components/CapturesPanel').then((m) => ({ default: m.CapturesPanel })),
);
const FerramentasPanel = lazy(() =>
  import('./components/FerramentasPanel').then((m) => ({ default: m.FerramentasPanel })),
);
const ReportsPanel = lazy(() =>
  import('./components/ReportsPanel').then((m) => ({ default: m.ReportsPanel })),
);
const WhatsappCostsPanel = lazy(() =>
  import('./components/WhatsappCostsPanel').then((m) => ({ default: m.WhatsappCostsPanel })),
);
const AgentConfigPanel = lazy(() =>
  import('./components/AgentConfigPanel').then((m) => ({ default: m.AgentConfigPanel })),
);
const UnitsPanel = lazy(() =>
  import('./components/UnitsPanel').then((m) => ({ default: m.UnitsPanel })),
);
const AgentWorkspace = lazy(() =>
  import('./components/AgentWorkspace').then((m) => ({ default: m.AgentWorkspace })),
);
const CentralDaIA = lazy(() =>
  import('./central-ia/CentralDaIA').then((m) => ({ default: m.CentralDaIA })),
);
const UsersPanel = lazy(() =>
  import('./components/UsersPanel').then((m) => ({ default: m.UsersPanel })),
);

export function App() {
  return (
    <AuthProvider>
      <AuthGate />
    </AuthProvider>
  );
}

function AuthGate() {
  const { user } = useAuth();
  if (user === undefined) return <Splash />;
  if (user === null) return <Login />;
  return (
    <UnitProvider>
      <KommoMetaProvider>
        <AppEntry />
      </KommoMetaProvider>
    </UnitProvider>
  );
}

function AppEntry() {
  const { user } = useAuth();
  const { selectedUnitId, setSelectedUnitId } = useUnit();
  const [viewAll, setViewAll] = useState(false);

  // A unidade não entra no painel de operação: ela tem uma tela só, com o que precisa
  // pra confiar na IA — está no ar, o que fez, o que falou e o que travou.
  if (user?.role === 'UNIT_ADMIN') {
    return (
      <Suspense fallback={<PanelSkeleton />}>
        <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
          <MinhaIaPanel />
        </div>
      </Suspense>
    );
  }

  // suporte.* e chamados.doutordigitalconsultoria.com abrem direto no painel do suporte (só administrador geral; os outros veem o de sempre)
  if (user?.role === 'SUPER_ADMIN' && ehHostDoSuporte(window.location.hostname)) {
    return (
      <Suspense fallback={<PanelSkeleton />}>
        <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
          <SuportePanel />
        </div>
      </Suspense>
    );
  }

  const showHub = user?.role === 'SUPER_ADMIN' && !selectedUnitId && !viewAll;
  if (showHub) {
    return <UnitHub onViewAll={() => setViewAll(true)} />;
  }
  return (
    <Shell
      onBackToHub={
        user?.role === 'SUPER_ADMIN'
          ? () => {
              setViewAll(false);
              setSelectedUnitId(null);
            }
          : undefined
      }
    />
  );
}

function Shell({ onBackToHub }: { onBackToHub?: () => void }) {
  const { tab, navigate } = useRoute();
  const { user } = useAuth();
  const { selectedUnitId } = useUnit();
  const [paletteOpen, openPalette, closePalette] = useCommandPalette();

  useEffect(() => {
    const handler = () => navigate('conversations');
    window.addEventListener('app:openConversation', handler);
    return () => window.removeEventListener('app:openConversation', handler);
  }, [navigate]);

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      <AppSidebar tab={tab} onChange={navigate} onBackToHub={onBackToHub} recolherEmTelaEstreita={tab === 'central-ia'} />
      <main className="flex-1 flex flex-col overflow-hidden min-w-0">
        <TopBar tab={tab} onOpenPalette={openPalette} onBackToHub={onBackToHub} />
        <div key={tab} className="app-ambient flex-1 flex flex-col overflow-hidden animate-fade-in-up">
          <Suspense fallback={<PanelSkeleton />}>
            {tab === 'dashboard' && <DashboardPanel />}
            {tab === 'configure' && <AgentWorkspace />}
            {tab === 'traces' && <TracesView />}
            {tab === 'errors' && <ErrorsPanel />}
            {tab === 'delivery' && <DeliveryMonitorPanel />}
            {tab === 'conversations' && <ConversationsPanel />}
            {tab === 'llm' && <LlmCallsPanel />}
            {tab === 'prompts' && <PromptsPanel />}
            {tab === 'wizard' && <WizardPanel />}
            {tab === 'playground' && <PlaygroundPanel />}
            {tab === 'training' && <TrainingPanel onNavigate={navigate} />}
            {tab === 'sources' && <FontesPanel />}
            {tab === 'actions' && <AcoesPanel />}
            {tab === 'global-actions' && <AcoesPanel scope="global" />}
            {tab === 'tools' && <FerramentasPanel />}
            {tab === 'reports' && <ReportsPanel />}
            {tab === 'whatsapp' && <WhatsappCostsPanel />}
            {tab === 'captures' && <CapturesPanel />}
            {tab === 'agenda' && <AgendaPanel />}
            {tab === 'follow-up' && <FollowUpPanel />}
            {tab === 'crm-franquia' && <CrmFranquiaPanel />}
            {tab === 'implantacao' && <ImplantacaoPanel />}
            {tab === 'checklist' && <ChecklistPanel />}
            {tab === 'automacoes' && <AutomacoesPanel />}
            {tab === 'saude-ia' && <SaudeIaPanel />}
            {tab === 'resultados' && <ResultadosPanel />}
            {tab === 'disparo' && <ResultadoDisparoPanel />}
            {tab === 'como-funciona' && <ComoFuncionaPanel onNavigate={navigate} />}
            {tab === 'config' && <AgentConfigPanel />}
            {tab === 'units' && <UnitsPanel />}
            {tab === 'users' && <UsersPanel />}
            {tab === 'suporte' && <SuportePanel />}
            {tab === 'central-ia' &&
              (user?.role === 'SUPER_ADMIN' ? (
                <CentralDaIA clinicaDoConsole={selectedUnitId} abrirAbaDoConsole={navigate} />
              ) : (
                <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-zinc-400">
                  A Central da IA é só da equipe (administrador geral).
                </div>
              ))}
          </Suspense>
        </div>
      </main>

      <CommandPalette open={paletteOpen} onClose={closePalette} onNavigate={navigate} />
      <OnboardingModal />
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="flex-1 p-6 space-y-4">
      <div className="h-7 w-56 rounded-lg bg-zinc-900 animate-pulse" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-20 rounded-xl bg-zinc-900 animate-pulse"
            style={{ animationDelay: `${i * 80}ms` }}
          />
        ))}
      </div>
      <div className="h-64 rounded-xl bg-zinc-900 animate-pulse" style={{ animationDelay: '160ms' }} />
    </div>
  );
}
