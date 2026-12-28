import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  FileText,
  LayoutDashboard,
  LogOut,
  Settings,
  Sparkles,
  TrendingUp,
  UploadCloud,
  Users,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import LiveBackground from './components/LiveBackground';
import LandingPage from './components/LandingPage';
import SettingsModal from './components/SettingsModal';
import OverviewTab from './components/OverviewTab';
import UploadTab from './components/UploadTab';
import ForecastsTab from './components/ForecastsTab';
import AnomaliesTab from './components/AnomaliesTab';
import ReportsCopilotTab from './components/ReportsCopilotTab';
import SqlPowerBiTab from './components/SqlPowerBiTab';
import EmployeesTab from './components/EmployeesTab';
import { GlassShatterOverlay } from './components/TransitionEffects';

const NAV_ITEMS = [
  { id: 'overview', label: 'Business Overview', icon: LayoutDashboard },
  { id: 'upload', label: 'My Sales & Stock (CRUD)', icon: UploadCloud },
  { id: 'forecasts', label: 'Demand & Reorder Plan', icon: TrendingUp },
  { id: 'anomalies', label: 'Sales & Stock Alerts', icon: AlertTriangle },
  { id: 'employees', label: 'Staff & Salary', icon: Users },
  { id: 'reports', label: 'Owner Reports & Chat', icon: FileText },
  { id: 'sql-powerbi', label: 'Power BI & SQL Export', icon: Database },
];

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [liveBg, setLiveBg] = useState(() => localStorage.getItem('laxmi_live_bg') !== 'false');

  const toggleLiveBg = () => {
    setLiveBg((prev) => {
      const next = !prev;
      localStorage.setItem('laxmi_live_bg', String(next));
      return next;
    });
  };

  const [activeTab, setActiveTab] = useState('overview');
  const [shatterKey, setShatterKey] = useState(0);
  const [datasets, setDatasets] = useState([]);
  const [samplePresets, setSamplePresets] = useState([]);
  const [activeDatasetId, setActiveDatasetId] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [toast, setToast] = useState(null);

  const notify = (message, type = 'info') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  const refreshWorkspace = async (targetDatasetId = null) => {
    try {
      const dsRes = await api.listDatasets();
      const list = dsRes.datasets || [];
      setDatasets(list);
      setSamplePresets(dsRes.sample_presets || []);

      const chosenId =
        targetDatasetId !== null
          ? targetDatasetId
          : (list.some((d) => d.id === activeDatasetId) ? activeDatasetId : list[0]?.id) || '';
      setActiveDatasetId(chosenId);
      if (chosenId) {
        setDashboardLoading(true);
        const dash = await api.getDashboard(chosenId);
        setDashboard(dash);
      } else {
        setDashboard(null);
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDashboardLoading(false);
    }
  };

  useEffect(() => {
    const restoreSession = async () => {
      const token = getStoredToken();
      if (!token) {
        setAuthChecking(false);
        return;
      }
      try {
        const res = await api.me();
        setUser(res.user);
        await refreshWorkspace();
      } catch {
        setStoredToken('');
        setUser(null);
      } finally {
        setAuthChecking(false);
      }
    };
    restoreSession();
  }, []);

  const handleAuthSuccess = async (authenticatedUser) => {
    setUser(authenticatedUser);
    setActiveTab('overview');
    await refreshWorkspace();
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore logout error
    }
    setStoredToken('');
    setUser(null);
    setDatasets([]);
    setActiveDatasetId('');
    setDashboard(null);
  };

  const handleDatasetSwitch = async (nextId) => {
    setActiveDatasetId(nextId);
    setDashboardLoading(true);
    try {
      const dash = await api.getDashboard(nextId);
      setDashboard(dash);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDashboardLoading(false);
    }
  };

  const handleLoadSampleQuick = async (presetKey) => {
    try {
      const res = await api.loadSample(presetKey, user?.settings?.default_horizon_days || 30);
      notify(`Loaded "${res.etl.name}" (${res.etl.rows_cleaned} rows) and ran ML + Anomaly pipelines.`, 'success');
      await refreshWorkspace(res.etl.dataset_id);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const navigateToTab = (nextTab) => {
    if (nextTab === activeTab) return;
    setShatterKey((k) => k + 1);
    setActiveTab(nextTab);
  };

  const handleDatasetActivated = async (newId) => {
    await refreshWorkspace(newId);
    navigateToTab('overview');
  };

  if (authChecking) {
    return (
      <div className="min-h-screen relative text-slate-300 flex items-center justify-center text-sm">
        <LiveBackground enabled={liveBg} />
        <span className="relative z-10">Loading InsightFlow AI Workspace...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="relative min-h-screen">
        <LiveBackground enabled={liveBg} />
        <LandingPage onAuthSuccess={handleAuthSuccess} liveBg={liveBg} onToggleLiveBg={toggleLiveBg} />
      </div>
    );
  }

  const currency = user?.settings?.currency_symbol || '$';
  const defaultHorizon = user?.settings?.default_horizon_days || 30;
  const defaultLeadTime = user?.settings?.default_lead_time_days || 7;

  return (
    <div className="min-h-screen relative flex text-slate-100">
      <GlassShatterOverlay triggerKey={shatterKey} />
      <LiveBackground enabled={liveBg} />
      {/* Sidebar */}
      <aside className="relative z-10 w-64 shrink-0 border-r border-slate-800/60 bg-slate-950/45 backdrop-blur-md hidden md:flex flex-col justify-between p-4 no-print">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-amber-300 via-amber-400 to-yellow-600 flex items-center justify-center shadow-lg shadow-amber-500/20 text-slate-950 font-extrabold text-lg">
              ₹
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">Laxmi InsightFlow AI</div>
              <div className="text-[10px] font-medium text-amber-300 uppercase tracking-wider">
                Retail • Distributor • SME
              </div>
            </div>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => navigateToTab(item.id)}
                  className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium transition cursor-pointer ${
                    isActive
                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Profile & Settings Footer */}
        <div className="space-y-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-xs space-y-1">
            <div className="font-semibold text-white truncate">{user.company_name}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.full_name} • {user.business_type}
            </div>
            <div className="text-[10px] text-cyan-300 font-mono">
              Currency: {currency} | Lead Time: {defaultLeadTime}d
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setShowSettings(true)}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 py-2 text-[11px] text-slate-300 cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" /> Settings
            </button>
            <button
              onClick={handleLogout}
              className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-rose-950/50 hover:text-rose-300 py-2 text-[11px] text-slate-300 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="border-b border-slate-800/70 bg-slate-950/55 backdrop-blur-md px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold text-white">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </h1>
            {dashboard?.kpis?.date_start && (
              <span className="hidden sm:inline-block rounded-full bg-slate-900 border border-slate-800 px-2.5 py-0.5 text-[11px] font-mono text-slate-400">
                {dashboard.kpis.date_start} → {dashboard.kpis.date_end}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {/* Mobile quick nav */}
            <select
              value={activeTab}
              onChange={(e) => navigateToTab(e.target.value)}
              className="md:hidden rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
            >
              {NAV_ITEMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>

            {datasets.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400 hidden sm:inline">Dataset:</span>
                <select
                  value={activeDatasetId}
                  onChange={(e) => handleDatasetSwitch(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs text-cyan-300 font-medium max-w-60"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              onClick={toggleLiveBg}
              title="Toggle Floating Golden ₹ Background"
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                liveBg
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-slate-700 bg-slate-900/70 text-slate-400'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${liveBg ? 'bg-amber-400 animate-pulse' : 'bg-slate-600'}`} />
              Live ₹ BG
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="md:hidden rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300"
              title="Settings"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              onClick={handleLogout}
              className="md:hidden rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300"
              title="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {toast && (
          <div
            className={`mx-6 mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium no-print ${
              toast.type === 'error'
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
            }`}
          >
            {toast.message}
          </div>
        )}

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewTab
              dashboard={dashboard}
              loading={dashboardLoading}
              currency={currency}
              onNavigate={navigateToTab}
              onNotify={notify}
              onLoadSample={handleLoadSampleQuick}
            />
          )}
          {activeTab === 'upload' && (
            <UploadTab
              datasets={datasets}
              activeDatasetId={activeDatasetId}
              currency={currency}
              defaultHorizon={defaultHorizon}
              defaultLeadTime={defaultLeadTime}
              onDatasetActivated={handleDatasetActivated}
              onRefreshDashboard={refreshWorkspace}
              onNotify={notify}
            />
          )}
          {activeTab === 'forecasts' && (
            activeDatasetId ? (
              <ForecastsTab
                datasetId={activeDatasetId}
                categories={dashboard?.categories || []}
                currency={currency}
                defaultHorizon={defaultHorizon}
                defaultLeadTime={defaultLeadTime}
                onNotify={notify}
                onRefreshDashboard={() => refreshWorkspace(activeDatasetId)}
              />
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">No active dataset yet. Upload your sales CSV/Excel file to view ML forecasts.</p>
                <button onClick={() => navigateToTab('upload')} className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 cursor-pointer">
                  Go to Data Upload
                </button>
              </div>
            )
          )}
          {activeTab === 'anomalies' && (
            activeDatasetId ? (
              <AnomaliesTab
                datasetId={activeDatasetId}
                currency={currency}
                onNotify={notify}
                onRefreshDashboard={() => refreshWorkspace(activeDatasetId)}
              />
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">No active dataset yet. Upload your sales CSV/Excel file to scan for anomalies.</p>
                <button onClick={() => navigateToTab('upload')} className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 cursor-pointer">
                  Go to Data Upload
                </button>
              </div>
            )
          )}
          {activeTab === 'employees' && (
            <EmployeesTab currency={currency} onNotify={notify} />
          )}
          {activeTab === 'reports' && (
            activeDatasetId ? (
              <ReportsCopilotTab
                datasetId={activeDatasetId}
                defaultProvider={user?.settings?.preferred_llm_provider || 'auto'}
                onNotify={notify}
              />
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">No active dataset yet. Upload a dataset first to generate management reports or chat with AI Copilot.</p>
                <button onClick={() => navigateToTab('upload')} className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 cursor-pointer">
                  Go to Data Upload
                </button>
              </div>
            )
          )}
          {activeTab === 'sql-powerbi' && (
            activeDatasetId ? (
              <SqlPowerBiTab datasetId={activeDatasetId} onNotify={notify} />
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-center space-y-3">
                <p className="text-sm text-slate-300">No active dataset yet. Upload a dataset first to query SQL or export Power BI star-schema files.</p>
                <button onClick={() => navigateToTab('upload')} className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 cursor-pointer">
                  Go to Data Upload
                </button>
              </div>
            )
          )}
        </main>
      </div>

      {showSettings && (
        <SettingsModal
          user={user}
          onClose={() => setShowSettings(false)}
          onNotify={notify}
          onSaved={(nextSettings) => {
            setUser((prev) => ({ ...prev, settings: nextSettings }));
            if (activeDatasetId) refreshWorkspace(activeDatasetId);
          }}
        />
      )}
    </div>
  );
}
