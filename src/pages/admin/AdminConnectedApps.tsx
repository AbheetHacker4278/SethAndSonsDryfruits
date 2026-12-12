import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Cloud,
  Database,
  ExternalLink,
  Link2,
  Mail,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Unplug,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  LoadingSkeleton,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { ApiError, apiRequest } from '../../services/api';

type AppFilter = 'all' | 'metered' | 'connected' | 'attention';

interface AppMetricItem {
  label: string;
  value: string;
  sublabel?: string;
}

interface ConnectedAppReport {
  id: 'canva' | 'cloudinary' | 'email' | 'google_oauth' | 'mongodb' | 'clarity' | 'queue';
  name: string;
  category: string;
  description: string;
  configured: boolean;
  connected: boolean;
  status: 'connected' | 'quota_alert' | 'configured_unlinked' | 'not_configured' | 'error';
  statusLabel: string;
  planName: string | null;
  billingModel: 'metered_credits' | 'usage_tier' | 'free_tier' | 'plan_included';
  credits: {
    supportsLiveApi: boolean;
    unit: string;
    used: number | null;
    limit: number | null;
    remaining: number | null;
    usedPercent: number | null;
    note: string;
  };
  metrics: AppMetricItem[];
  highlights: string[];
  portalUrl?: string;
  adminRoute?: string;
  lastCheckedAt: string;
  errorDetail?: string | null;
}

interface ConnectedAppsReportResponse {
  summary: {
    totalApps: number;
    configuredApps: number;
    connectedApps: number;
    meteredAppsCount: number;
    alertsCount: number;
    checkedAt: string;
  };
  canvaMeta: {
    configured: boolean;
    connected: boolean;
    redirectUri: string;
    scope: string | null;
    connectedAt: string | null;
    expiresAt: string | null;
    monthlyBudgetLimit: number | null;
    monthKey: string;
    monthlyGenerations: number;
    quotaStatus: 'ok' | 'quota_exceeded' | 'rate_limited';
    lastQuotaError: string | null;
    userId: string | null;
    teamId: string | null;
    capabilities: string[];
  };
  apps: ConnectedAppReport[];
}

function getAppIcon(id: ConnectedAppReport['id']) {
  switch (id) {
    case 'canva':
      return Sparkles;
    case 'cloudinary':
      return Cloud;
    case 'email':
      return Mail;
    case 'google_oauth':
      return ShieldCheck;
    case 'mongodb':
      return Database;
    case 'clarity':
      return Activity;
    case 'queue':
      return Server;
    default:
      return Plug;
  }
}

function getBadgeTone(status: ConnectedAppReport['status']): 'emerald' | 'gold' | 'red' | 'neutral' {
  if (status === 'connected') return 'emerald';
  if (status === 'configured_unlinked') return 'gold';
  if (status === 'quota_alert' || status === 'error') return 'red';
  return 'neutral';
}

function formatMeterText(credits: ConnectedAppReport['credits']): string {
  if (credits.remaining != null && credits.limit != null) {
    return `${credits.remaining.toLocaleString('en-IN')} remaining of ${credits.limit.toLocaleString('en-IN')} ${credits.unit}`;
  }
  if (credits.remaining != null) {
    return `${credits.remaining.toLocaleString('en-IN')} ${credits.unit} remaining`;
  }
  if (credits.used != null && credits.limit != null) {
    return `${credits.used.toLocaleString('en-IN')} / ${credits.limit.toLocaleString('en-IN')} ${credits.unit} used`;
  }
  if (credits.used != null) {
    return `${credits.used.toLocaleString('en-IN')} ${credits.unit} tracked`;
  }
  return 'Unlimited / Free Tier';
}

export default function AdminConnectedApps() {
  const location = useLocation();
  const navigate = useNavigate();

  const [report, setReport] = useState<ConnectedAppsReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<AppFilter>('all');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [canvaConnecting, setCanvaConnecting] = useState(false);
  const [canvaDisconnecting, setCanvaDisconnecting] = useState(false);
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  const loadReport = async (isManualRefresh = false) => {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const data = await apiRequest<ConnectedAppsReportResponse>('/api/admin/connected-apps');
      setReport(data);
      setBudgetInput(
        data.canvaMeta.monthlyBudgetLimit != null ? String(data.canvaMeta.monthlyBudgetLimit) : ''
      );
      if (isManualRefresh) {
        setToast({ type: 'ok', text: 'Live connected app balances & quotas refreshed.' });
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load connected app balances.',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const canvaEvent = params.get('canva');
    if (canvaEvent === 'connected') {
      setToast({ type: 'ok', text: 'Canva Connect account linked successfully!' });
      navigate(location.pathname, { replace: true });
    } else if (canvaEvent === 'error') {
      setToast({
        type: 'err',
        text: params.get('message') || 'Canva authorization failed.',
      });
      navigate(location.pathname, { replace: true });
    }
    void loadReport(false);
  }, []);

  const handleConnectCanva = async () => {
    setCanvaConnecting(true);
    try {
      const res = await apiRequest<{ authorizeUrl: string }>('/api/admin/canva/connect-url', {
        method: 'POST',
        body: {
          returnOrigin: typeof window !== 'undefined' ? window.location.origin : '',
          returnPath: '/admin/connected-apps',
        },
      });
      if (res.authorizeUrl) {
        window.location.href = res.authorizeUrl;
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not initiate Canva authorization.',
      });
      setCanvaConnecting(false);
    }
  };

  const handleDisconnectCanva = async () => {
    setCanvaDisconnecting(true);
    try {
      await apiRequest('/api/admin/canva/disconnect', { method: 'POST' });
      setToast({ type: 'ok', text: 'Canva OAuth connection removed.' });
      await loadReport(false);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to disconnect Canva account.',
      });
    } finally {
      setCanvaDisconnecting(false);
    }
  };

  const handleSaveBudget = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = budgetInput.trim();
    const numeric = trimmed === '' ? null : Math.round(Number(trimmed));
    if (numeric !== null && (!Number.isFinite(numeric) || numeric < 1)) {
      setToast({ type: 'err', text: 'Monthly Canva budget must be a positive whole number or blank.' });
      return;
    }

    setSavingBudget(true);
    try {
      const res = await apiRequest<{ message: string; report: ConnectedAppsReportResponse }>(
        '/api/admin/connected-apps/canva-budget',
        {
          method: 'POST',
          body: { monthlyBudgetLimit: numeric },
        }
      );
      setReport(res.report);
      setEditingBudget(false);
      setToast({ type: 'ok', text: res.message });
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed updating Canva monthly credit budget.',
      });
    } finally {
      setSavingBudget(false);
    }
  };

  const filteredApps = (report?.apps || []).filter(app => {
    if (filter === 'metered') return app.billingModel === 'metered_credits';
    if (filter === 'connected') return app.connected;
    if (filter === 'attention') {
      return (
        app.status === 'quota_alert' ||
        app.status === 'error' ||
        app.status === 'configured_unlinked' ||
        !app.configured
      );
    }
    return true;
  });

  const cloudinaryApp = report?.apps.find(a => a.id === 'cloudinary');
  const emailApp = report?.apps.find(a => a.id === 'email');

  return (
    <AdminLayout
      title="Connected Apps & Credits"
      subtitle="Monitor live API credits, remaining email/media quotas, OAuth connections, and service health across integrated platforms."
      actions={
        <button
          type="button"
          onClick={() => void loadReport(true)}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white hover:bg-[#245746] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#C8A96B] ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Checking Live Balances...' : 'Refresh Live Balances'}</span>
        </button>
      }
    >
      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {loading && !report ? (
          <LoadingSkeleton rows={6} />
        ) : !report ? (
          <AdminCard className="text-center py-10 space-y-3">
            <p className="text-sm text-[#5C6058]">Could not retrieve connected integrations report.</p>
            <button
              type="button"
              onClick={() => void loadReport(false)}
              className="px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </AdminCard>
        ) : (
          <>
            {/* Top Summary Metrics Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <AdminCard padding="p-5" className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-medium">
                  Active Integrations
                </div>
                <div className="font-admin-serif text-3xl font-semibold text-[#183D32]">
                  {report.summary.connectedApps}{' '}
                  <span className="text-base font-sans text-[#888B83]">
                    / {report.summary.totalApps}
                  </span>
                </div>
                <div className="text-xs text-[#5C6058]">
                  {report.summary.configuredApps} configured in environment
                </div>
              </AdminCard>

              <AdminCard padding="p-5" className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-medium">
                  Canva AI Usage ({report.canvaMeta.monthKey})
                </div>
                <div className="font-admin-serif text-3xl font-semibold text-[#183D32]">
                  {report.canvaMeta.monthlyGenerations}
                  {report.canvaMeta.monthlyBudgetLimit != null && (
                    <span className="text-base font-sans text-[#888B83]">
                      {' '}
                      / {report.canvaMeta.monthlyBudgetLimit}
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#5C6058]">
                  {report.canvaMeta.connected
                    ? '2K AI image generations tracked'
                    : report.canvaMeta.configured
                    ? 'Awaiting Canva OAuth link'
                    : 'Not configured'}
                </div>
              </AdminCard>

              <AdminCard padding="p-5" className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-medium">
                  Cloudinary Credits
                </div>
                <div className="font-admin-serif text-3xl font-semibold text-[#183D32]">
                  {cloudinaryApp?.credits.usedPercent != null
                    ? `${cloudinaryApp.credits.usedPercent}%`
                    : cloudinaryApp?.configured
                    ? 'Live'
                    : 'Off'}
                </div>
                <div className="text-xs text-[#5C6058]">
                  {cloudinaryApp?.credits.used != null && cloudinaryApp.credits.limit != null
                    ? `${cloudinaryApp.credits.used} / ${cloudinaryApp.credits.limit} credits used`
                    : cloudinaryApp?.planName || 'Media storage status'}
                </div>
              </AdminCard>

              <AdminCard padding="p-5" className="space-y-1">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-medium">
                  Email Credits &amp; Alerts
                </div>
                <div className="font-admin-serif text-3xl font-semibold text-[#183D32]">
                  {emailApp?.credits.remaining != null
                    ? emailApp.credits.remaining.toLocaleString('en-IN')
                    : emailApp?.metrics.find(m => m.label.includes('30d'))?.value || '0'}
                </div>
                <div className="text-xs flex items-center gap-1.5 text-[#5C6058]">
                  {report.summary.alertsCount > 0 ? (
                    <>
                      <AlertTriangle className="w-3.5 h-3.5 text-[#C65B50]" />
                      <span className="text-[#C65B50] font-medium">
                        {report.summary.alertsCount} quota/connection alert(s)
                      </span>
                    </>
                  ) : (
                    <span>All connected services healthy</span>
                  )}
                </div>
              </AdminCard>
            </div>

            {/* Filter Pills + Checked Timestamp */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { key: 'all', label: `All Apps (${report.apps.length})` },
                    {
                      key: 'metered',
                      label: `Metered Credits (${report.apps.filter(a => a.billingModel === 'metered_credits').length})`,
                    },
                    {
                      key: 'connected',
                      label: `Connected (${report.apps.filter(a => a.connected).length})`,
                    },
                    {
                      key: 'attention',
                      label: 'Needs Attention',
                    },
                  ] as Array<{ key: AppFilter; label: string }>
                ).map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilter(tab.key)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      filter === tab.key
                        ? 'bg-[#183D32] text-white border-[#183D32]'
                        : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="text-[11px] text-[#888B83]">
                Last synced: {new Date(report.summary.checkedAt).toLocaleString('en-IN')}
              </div>
            </div>

            {/* Integration Cards */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {filteredApps.map(app => {
                const Icon = getAppIcon(app.id);
                const pct = app.credits.usedPercent;
                const progressColor =
                  pct != null && pct >= 90
                    ? 'bg-[#C65B50]'
                    : pct != null && pct >= 70
                    ? 'bg-[#C8A96B]'
                    : 'bg-[#183D32]';

                return (
                  <AdminCard key={app.id} className="flex flex-col justify-between gap-5">
                    <div className="space-y-4">
                      {/* Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] flex items-center justify-center text-[#183D32] shrink-0">
                            <Icon className="w-5 h-5 text-[#245746]" />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                                {app.name}
                              </h2>
                              {app.planName && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7]">
                                  {app.planName}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] uppercase tracking-wider text-[#888B83] mt-0.5">
                              {app.category}
                            </p>
                          </div>
                        </div>

                        <StatusBadge
                          status={app.statusLabel}
                          tone={getBadgeTone(app.status)}
                        />
                      </div>

                      <p className="text-xs text-[#5C6058] leading-relaxed">{app.description}</p>

                      {/* Credit Meter Box */}
                      <div className="p-4 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] uppercase tracking-wider font-semibold text-[#183D32]">
                            Credits &amp; Quota Status
                          </span>
                          <span className="text-xs font-semibold text-[#252923]">
                            {formatMeterText(app.credits)}
                          </span>
                        </div>

                        {pct != null && (
                          <div className="space-y-1">
                            <div className="h-2 rounded-full bg-[#E9E4D9] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${progressColor}`}
                                style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
                              />
                            </div>
                            <div className="flex justify-between text-[10px] text-[#888B83]">
                              <span>{pct}% consumed</span>
                              {app.credits.remaining != null && (
                                <span>
                                  {app.credits.remaining.toLocaleString('en-IN')} {app.credits.unit} left
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        <p className="text-[11px] text-[#5C6058] leading-relaxed">
                          {app.credits.note}
                        </p>
                      </div>

                      {/* Canva Optional Monthly Credit Allowance Editor */}
                      {app.id === 'canva' && editingBudget && (
                        <form
                          onSubmit={handleSaveBudget}
                          className="p-3.5 rounded-xl bg-white border border-[#C8A96B] flex flex-wrap items-center gap-2 text-xs"
                        >
                          <label className="font-medium text-[#183D32]">
                            Monthly Canva AI Credit Budget:
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            value={budgetInput}
                            onChange={e => setBudgetInput(e.target.value)}
                            placeholder="e.g. 100 (blank to clear)"
                            className="w-44 px-3 py-1.5 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
                          />
                          <button
                            type="submit"
                            disabled={savingBudget}
                            className="px-3 py-1.5 rounded-lg bg-[#183D32] text-white font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {savingBudget ? 'Saving...' : 'Save Budget'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBudget(false)}
                            className="px-3 py-1.5 rounded-lg border border-[#E9E4D9] text-[#5C6058] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </form>
                      )}

                      {/* Live Metrics Grid */}
                      {app.metrics.length > 0 && (
                        <div className="grid grid-cols-2 gap-2.5">
                          {app.metrics.map(m => (
                            <div
                              key={m.label}
                              className="p-3 rounded-xl border border-[#E9E4D9] bg-white space-y-0.5"
                            >
                              <div className="text-[10px] uppercase tracking-wider text-[#888B83]">
                                {m.label}
                              </div>
                              <div className="text-sm font-semibold text-[#183D32] truncate">
                                {m.value}
                              </div>
                              {m.sublabel && (
                                <div className="text-[10px] text-[#888B83] truncate">
                                  {m.sublabel}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Highlights / Diagnostic Metadata */}
                      {app.highlights.length > 0 && (
                        <ul className="space-y-1 text-[11px] text-[#5C6058] border-t border-[#E9E4D9] pt-3">
                          {app.highlights.map((item, idx) => (
                            <li key={idx} className="truncate" title={item}>
                              • {item}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Footer Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E9E4D9]">
                      <div className="flex flex-wrap items-center gap-2">
                        {app.id === 'canva' && app.configured && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleConnectCanva()}
                              disabled={canvaConnecting}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#183D32] text-white hover:bg-[#245746] cursor-pointer disabled:opacity-60"
                            >
                              <Link2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                              <span>
                                {canvaConnecting
                                  ? 'Redirecting...'
                                  : app.connected
                                  ? 'Reconnect Canva'
                                  : 'Connect Canva Account'}
                              </span>
                            </button>
                            {app.connected && (
                              <button
                                type="button"
                                onClick={() => void handleDisconnectCanva()}
                                disabled={canvaDisconnecting}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FCECEB] text-[#9E3D33] border border-[#F2C3BE] hover:bg-[#f8dcd9] cursor-pointer disabled:opacity-60"
                              >
                                <Unplug className="w-3.5 h-3.5" />
                                <span>{canvaDisconnecting ? 'Disconnecting...' : 'Disconnect'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingBudget(v => !v)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#F8F6F0] text-[#183D32] border border-[#E9E4D9] hover:border-[#C8A96B] cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5 text-[#8F6C2B]" />
                              <span>Set Credit Budget</span>
                            </button>
                          </>
                        )}

                        {app.adminRoute && (
                          <Link
                            to={app.adminRoute}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] hover:bg-[#f4e8cd]"
                          >
                            <span>Open Workspace</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        )}
                      </div>

                      {app.portalUrl && (
                        <a
                          href={app.portalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#183D32] border border-[#E9E4D9] hover:border-[#C8A96B] hover:bg-[#F8F6F0]"
                        >
                          <span>Provider Console</span>
                          <ExternalLink className="w-3 h-3 text-[#888B83]" />
                        </a>
                      )}
                    </div>
                  </AdminCard>
                );
              })}
            </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
