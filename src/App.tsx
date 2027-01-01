import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Building2,
  CheckSquare,
  Kanban,
  LayoutDashboard,
  LogOut,
  Search,
  Settings2,
  Sparkles,
  UserPlus,
  Webhook,
  Workflow,
} from 'lucide-react';
import { auth, logOut } from './lib/firebase.ts';
import { apiRequest } from './lib/api.ts';
import type { WorkspaceBootstrap } from './types/crm.ts';
import { OnboardingScreen, SignInScreen } from './components/AuthOnboarding.tsx';
import { CommandCentreView } from './components/CommandCentreView.tsx';
import { AccountsView } from './components/AccountsView.tsx';
import { LeadsView } from './components/LeadsView.tsx';
import { OpportunitiesView } from './components/OpportunitiesView.tsx';
import { ExecutionView } from './components/ExecutionView.tsx';
import { WorkspaceAdminView } from './components/WorkspaceAdminView.tsx';
import { AcceptInvitationScreen } from './components/AcceptInvitationScreen.tsx';
import { captureInviteTokenFromUrl, clearPendingInviteToken } from './lib/inviteToken.ts';
import { CopilotDrawer } from './components/CopilotDrawer.tsx';
import { CommandSearchModal } from './components/CommandSearchModal.tsx';

type NavTab =
  | 'dashboard'
  | 'accounts'
  | 'leads'
  | 'opportunities'
  | 'execution'
  | 'workflows'
  | 'integrations'
  | 'governance';

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Command Centre',
  accounts: 'Accounts & Customer 360',
  leads: 'Leads',
  opportunities: 'Opportunities',
  execution: 'Commitments & Tasks',
  workflows: 'Workflows',
  integrations: 'Integration Registry',
  governance: 'Workspace & Governance',
};

export default function App() {
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [bootstrap, setBootstrap] = useState<WorkspaceBootstrap | null>(null);
  const [loadingBootstrap, setLoadingBootstrap] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotPrompt, setCopilotPrompt] = useState<string | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  // Invitation token from a /#invite=… link (moved to sessionStorage and removed from the address bar).
  const [pendingInvite, setPendingInvite] = useState<string | null>(() => captureInviteTokenFromUrl());

  const loadBootstrap = useCallback(async () => {
    setLoadingBootstrap(true);
    setBootstrapError(null);
    try {
      const data = await apiRequest<WorkspaceBootstrap>('/api/v1/bootstrap');
      setBootstrap(data);
    } catch (err: unknown) {
      setBootstrapError(err instanceof Error ? err.message : 'Unable to connect to MyMark CRM.');
    } finally {
      setLoadingBootstrap(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
      if (u) {
        loadBootstrap();
      } else {
        setBootstrap(null);
      }
    });
    return () => unsub();
  }, [loadBootstrap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenAccount = (accountId: number) => {
    setSelectedAccountId(accountId);
    setActiveTab('accounts');
  };

  const handleNavigate = (tab: string) => {
    setSelectedAccountId(null);
    setActiveTab(tab as NavTab);
  };

  const handleOpenCopilot = (preset?: string) => {
    setCopilotPrompt(preset);
    setCopilotOpen(true);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center text-sm text-slate-500">
        Initializing MyMark CRM...
      </div>
    );
  }

  if (!fbUser) {
    return <SignInScreen invitationPending={pendingInvite !== null} />;
  }

  if (loadingBootstrap && !bootstrap) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center text-sm text-slate-500">
        Loading your workspace...
      </div>
    );
  }

  if (bootstrapError && !bootstrap) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h1 className="font-display text-base font-semibold text-slate-900">
            Workspace connection error
          </h1>
          <p className="text-sm text-slate-600">{bootstrapError}</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={loadBootstrap}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => logOut()}
              className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (pendingInvite && bootstrap) {
    const dismissInvite = () => {
      clearPendingInviteToken();
      setPendingInvite(null);
    };
    return (
      <AcceptInvitationScreen
        token={pendingInvite}
        signedInEmail={bootstrap.user.email}
        currentWorkspaceName={bootstrap.tenant?.name ?? null}
        onDismiss={dismissInvite}
        onJoined={async () => {
          dismissInvite();
          await loadBootstrap();
        }}
      />
    );
  }

  if (!bootstrap || bootstrap.needsOnboarding || !bootstrap.tenant) {
    return (
      <OnboardingScreen
        userEmail={bootstrap?.user.email ?? fbUser.email ?? ''}
        userName={bootstrap?.user.fullName ?? fbUser.displayName ?? 'Workspace Owner'}
        onComplete={loadBootstrap}
      />
    );
  }

  const isEnterprise = bootstrap.tenant.uxMode === 'enterprise';
  const currency = bootstrap.tenant.currency || 'INR';

  const coreNav: Array<{ key: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'dashboard', label: 'Command Centre', icon: LayoutDashboard },
    { key: 'accounts', label: 'Accounts', icon: Building2 },
    { key: 'leads', label: 'Leads', icon: UserPlus },
    { key: 'opportunities', label: 'Opportunities', icon: Kanban },
    { key: 'execution', label: 'Commitments', icon: CheckSquare },
  ];

  const opsNav: Array<{ key: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'workflows', label: 'Workflows', icon: Workflow },
    { key: 'integrations', label: 'Integrations', icon: Webhook },
    {
      key: 'governance',
      label: isEnterprise ? 'Governance' : 'Settings',
      icon: Settings2,
    },
  ];

  return (
    <div className="min-h-screen bg-[#FAFAFA] flex text-slate-900">
      {/* Left Navigation Sidebar */}
      <aside className="w-60 shrink-0 bg-white border-r border-slate-200 hidden md:flex flex-col justify-between">
        <div>
          <div className="h-14 px-5 flex items-center border-b border-slate-200">
            <div className="min-w-0">
              <span className="font-display text-sm font-bold tracking-tight text-slate-900 block truncate">
                MyMark CRM
              </span>
              <span className="text-[11px] text-slate-500 block truncate">
                {bootstrap.tenant.name}
              </span>
            </div>
          </div>

          <div className="p-3">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="w-full flex items-center justify-between px-3 py-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="w-3.5 h-3.5" />
                <span>Quick Search</span>
              </span>
              <span className="font-mono text-[10px] text-slate-400">⌘K</span>
            </button>
          </div>

          <nav className="px-3 space-y-1">
            {coreNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleNavigate(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-6 px-3">
            <p className="px-3 mb-1.5 text-[11px] font-medium text-slate-400">
              {isEnterprise ? 'Automation & Governance' : 'Workspace'}
            </p>
            <nav className="space-y-1">
              {opsNav.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleNavigate(item.key)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* User Footer */}
        <div className="p-4 border-t border-slate-200 space-y-2.5">
          <div className="text-xs">
            <p className="font-medium text-slate-900 truncate">{bootstrap.user.fullName}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {bootstrap.user.roleName} · {bootstrap.tenant.uxMode.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            onClick={() => logOut()}
            className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb Left — Actions Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
            <span className="font-medium text-slate-900 truncate">{bootstrap.tenant.name}</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">{TAB_TITLES[activeTab]}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="md:hidden p-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Search"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleOpenCopilot()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Ask Copilot</span>
            </button>
          </div>
        </header>

        {/* Mobile Compact Nav */}
        <div className="md:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-1 overflow-x-auto">
          {[...coreNav, ...opsNav].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNavigate(item.key)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === item.key ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <CommandCentreView
              key={refreshTick}
              currency={currency}
              userName={bootstrap.user.fullName}
              onOpenAccount={handleOpenAccount}
              onNavigate={handleNavigate}
              onOpenCopilot={handleOpenCopilot}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsView
              key={`acc-${refreshTick}`}
              currency={currency}
              permissions={bootstrap.user.permissions}
              selectedAccountId={selectedAccountId}
              onSelectAccount={setSelectedAccountId}
            />
          )}

          {activeTab === 'leads' && <LeadsView onConvertedAccount={handleOpenAccount} />}

          {activeTab === 'opportunities' && (
            <OpportunitiesView currency={currency} onOpenAccount={handleOpenAccount} />
          )}

          {activeTab === 'execution' && (
            <ExecutionView key={`exec-${refreshTick}`} onOpenAccount={handleOpenAccount} />
          )}

          {(activeTab === 'workflows' ||
            activeTab === 'integrations' ||
            activeTab === 'governance') && (
            <WorkspaceAdminView
              mode={activeTab}
              bootstrap={bootstrap}
              onRefreshBootstrap={loadBootstrap}
            />
          )}
        </main>
      </div>

      <CopilotDrawer
        open={copilotOpen}
        initialPrompt={copilotPrompt}
        onClose={() => {
          setCopilotOpen(false);
          setCopilotPrompt(undefined);
        }}
        onOpenAccount={handleOpenAccount}
        onActionApproved={() => setRefreshTick((n) => n + 1)}
      />

      <CommandSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenAccount={handleOpenAccount}
        onNavigate={handleNavigate}
      />
    </div>
  );
}
