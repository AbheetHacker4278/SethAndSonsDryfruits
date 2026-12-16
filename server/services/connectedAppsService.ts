import type { AppConfig } from '../config.ts';
import type { MongoDatabase } from '../db/mongo.ts';
import type { CanvaFetch, CanvaService } from './canvaService.ts';
import type { MediaStorageService } from './cloudinaryService.ts';
import type { EmailTransport } from './emailProvider.ts';
import type { EmailQueueService } from './emailQueue.ts';

export type AppConnectionStatus =
  | 'connected'
  | 'quota_alert'
  | 'configured_unlinked'
  | 'not_configured'
  | 'error';

export interface AppMetricItem {
  label: string;
  value: string;
  sublabel?: string;
}

export interface ConnectedAppReport {
  id: 'canva' | 'cloudinary' | 'email' | 'google_oauth' | 'mongodb' | 'clarity' | 'queue';
  name: string;
  category: string;
  description: string;
  configured: boolean;
  connected: boolean;
  status: AppConnectionStatus;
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

export interface ConnectedAppsDashboardResponse {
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

function formatBytesHuman(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function formatNumberCompact(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return '0';
  return val.toLocaleString('en-IN');
}

function maskIdentifier(val: string, visibleStart = 6, visibleEnd = 4): string {
  const clean = (val || '').trim();
  if (!clean) return '';
  if (clean.length <= visibleStart + visibleEnd + 2) return `${clean.slice(0, 3)}***`;
  return `${clean.slice(0, visibleStart)}...${clean.slice(-visibleEnd)}`;
}

export function createConnectedAppsService(deps: {
  db: MongoDatabase;
  config: AppConfig;
  canvaService: CanvaService;
  mediaStorage: MediaStorageService;
  transport: EmailTransport;
  queue: EmailQueueService;
  fetchImpl?: CanvaFetch;
}) {
  const { db, config, canvaService, mediaStorage, transport, queue } = deps;
  const httpFetch: CanvaFetch = deps.fetchImpl || fetch;

  async function buildCanvaReport(nowIso: string) {
    const [status, usage] = await Promise.all([
      canvaService.getStatus(),
      canvaService.getUsageMetrics(),
    ]);

    const probe = status.connected
      ? await canvaService.probeAccountInfo()
      : { reachable: false, userId: null, teamId: null, capabilities: [], probeError: null };

    const budget = usage.monthlyBudgetLimit;
    const remaining = budget != null ? Math.max(0, budget - usage.monthlyGenerations) : null;
    const usedPercent =
      budget != null && budget > 0
        ? Number(Math.min(100, (usage.monthlyGenerations / budget) * 100).toFixed(1))
        : null;

    let appStatus: AppConnectionStatus = 'not_configured';
    let statusLabel = 'Not Configured';
    if (status.configured && !status.connected) {
      appStatus = 'configured_unlinked';
      statusLabel = 'Awaiting OAuth Connect';
    } else if (status.connected) {
      if (usage.quotaStatus === 'quota_exceeded') {
        appStatus = 'quota_alert';
        statusLabel = 'Credit Quota Exceeded';
      } else if (usage.quotaStatus === 'rate_limited') {
        appStatus = 'quota_alert';
        statusLabel = 'Rate Limited';
      } else if (usedPercent != null && usedPercent >= 90) {
        appStatus = 'quota_alert';
        statusLabel = 'Near Monthly Allowance';
      } else {
        appStatus = 'connected';
        statusLabel = probe.reachable ? 'Connected & Verified' : 'Connected (OAuth Stored)';
      }
    }

    const highlights: string[] = [];
    if (status.scope) highlights.push(`Scopes: ${status.scope}`);
    if (probe.userId) highlights.push(`Canva User ID: ${probe.userId}`);
    if (probe.teamId) highlights.push(`Team ID: ${probe.teamId}`);
    if (probe.capabilities.length > 0) {
      highlights.push(`Capabilities: ${probe.capabilities.slice(0, 6).join(', ')}`);
    }
    if (status.expiresAt) {
      highlights.push(`Access token refreshes automatically (exp ${new Date(status.expiresAt).toLocaleString('en-IN')})`);
    }
    if (usage.lastQuotaError) {
      highlights.push(`Last quota alert: ${usage.lastQuotaError}`);
    }

    const report: ConnectedAppReport = {
      id: 'canva',
      name: 'Canva Connect AI Studio',
      category: 'AI Product Redesign',
      description:
        'Generates 2K studio product photography (craft_v1_2k) from existing catalog shots and uploads approved visuals to Cloudinary.',
      configured: status.configured,
      connected: status.connected,
      status: appStatus,
      statusLabel,
      planName: 'Canva Connect API',
      billingModel: 'metered_credits',
      credits: {
        supportsLiveApi: false,
        unit: 'AI credits',
        used: usage.monthlyGenerations,
        limit: budget,
        remaining,
        usedPercent,
        note:
          usage.quotaStatus === 'quota_exceeded'
            ? 'Canva returned 402 credit_quota_exceeded. Top up API credits in Canva Developer Portal to resume generations.'
            : 'Canva REST API does not expose a live numeric credit balance endpoint; generations are tracked monthly in MongoDB and 402 quota alerts are detected automatically.',
      },
      metrics: [
        {
          label: `This Month (${usage.monthKey})`,
          value: `${formatNumberCompact(usage.monthlyGenerations)} runs`,
          sublabel: budget != null ? `of ${formatNumberCompact(budget)} allowance` : 'No local budget cap',
        },
        {
          label: 'Total AI Generations',
          value: formatNumberCompact(usage.totalGenerations),
          sublabel: usage.lastGeneratedAt
            ? `Last: ${new Date(usage.lastGeneratedAt).toLocaleDateString('en-IN')}`
            : 'No runs yet',
        },
        {
          label: 'Source Assets Uploaded',
          value: formatNumberCompact(usage.totalAssetUploads),
          sublabel: 'Uploaded to Canva Assets',
        },
        {
          label: 'Published to Storefront',
          value: formatNumberCompact(usage.totalSavedToStorefront),
          sublabel: usage.lastSavedAt
            ? `Last saved: ${new Date(usage.lastSavedAt).toLocaleDateString('en-IN')}`
            : 'Saved via Admin Products',
        },
      ],
      highlights,
      portalUrl: 'https://www.canva.com/developers/',
      adminRoute: '/admin/products',
      lastCheckedAt: nowIso,
      errorDetail: probe.probeError || usage.lastQuotaError || null,
    };

    const canvaMeta = {
      configured: status.configured,
      connected: status.connected,
      redirectUri: status.redirectUri,
      scope: status.scope,
      connectedAt: status.connectedAt,
      expiresAt: status.expiresAt,
      monthlyBudgetLimit: budget,
      monthKey: usage.monthKey,
      monthlyGenerations: usage.monthlyGenerations,
      quotaStatus: usage.quotaStatus,
      lastQuotaError: usage.lastQuotaError,
      userId: probe.userId,
      teamId: probe.teamId,
      capabilities: probe.capabilities,
    };

    return { report, canvaMeta };
  }

  async function buildCloudinaryReport(nowIso: string): Promise<ConnectedAppReport> {
    const configured = mediaStorage.isConfigured();
    const usage =
      configured && mediaStorage.getUsageMetrics
        ? await mediaStorage.getUsageMetrics()
        : null;

    if (!configured) {
      return {
        id: 'cloudinary',
        name: 'Cloudinary Media & PDFs',
        category: 'CDN & Media Storage',
        description:
          'Stores product images, brand banners, user avatars, and signed order receipt PDFs.',
        configured: false,
        connected: false,
        status: 'not_configured',
        statusLabel: 'Not Configured',
        planName: null,
        billingModel: 'metered_credits',
        credits: {
          supportsLiveApi: true,
          unit: 'credits',
          used: null,
          limit: null,
          remaining: null,
          usedPercent: null,
          note: 'Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to view live credits.',
        },
        metrics: [],
        highlights: [],
        portalUrl: 'https://console.cloudinary.com/',
        lastCheckedAt: nowIso,
      };
    }

    const ok = Boolean(usage?.ok);
    const creditsUsed = usage?.creditsUsed ?? null;
    const creditsLimit = usage?.creditsLimit ?? null;
    const remaining =
      creditsLimit != null && creditsUsed != null
        ? Number(Math.max(0, creditsLimit - creditsUsed).toFixed(2))
        : null;
    const usedPercent = usage?.creditsUsedPercent ?? null;

    let status: AppConnectionStatus = ok ? 'connected' : 'error';
    let statusLabel = ok ? 'Connected (Live Usage)' : 'Usage Check Failed';
    if (ok && usedPercent != null && usedPercent >= 90) {
      status = 'quota_alert';
      statusLabel = 'Credit Limit Near Capacity';
    }

    const highlights: string[] = [];
    if (usage?.cloudName) highlights.push(`Cloud Name: ${usage.cloudName}`);
    if (usage?.lastUpdated) highlights.push(`Usage Snapshot: ${usage.lastUpdated}`);
    if (usage?.storageCreditsUsage != null || usage?.bandwidthCreditsUsage != null) {
      highlights.push(
        `Credit Split — Storage: ${usage?.storageCreditsUsage ?? 0}, Bandwidth: ${usage?.bandwidthCreditsUsage ?? 0}, Transforms: ${usage?.transformationsCreditsUsage ?? 0}`
      );
    }

    return {
      id: 'cloudinary',
      name: 'Cloudinary Media & PDFs',
      category: 'CDN & Media Storage',
      description:
        'Hosts product photography, redesigned Canva assets, brand logos, avatars, and encrypted invoice PDFs.',
      configured: true,
      connected: ok,
      status,
      statusLabel,
      planName: usage?.plan || 'Cloudinary Plan',
      billingModel: 'metered_credits',
      credits: {
        supportsLiveApi: true,
        unit: 'credits',
        used: creditsUsed,
        limit: creditsLimit,
        remaining,
        usedPercent,
        note: ok
          ? 'Live credit usage retrieved directly from Cloudinary Admin Usage API.'
          : usage?.error || 'Could not reach Cloudinary Usage API.',
      },
      metrics: [
        {
          label: 'Storage Used',
          value: formatBytesHuman(usage?.storageBytes),
          sublabel:
            usage?.storageCreditsUsage != null ? `${usage.storageCreditsUsage} credits` : undefined,
        },
        {
          label: 'Bandwidth (30d)',
          value: formatBytesHuman(usage?.bandwidthBytes),
          sublabel:
            usage?.bandwidthCreditsUsage != null ? `${usage.bandwidthCreditsUsage} credits` : undefined,
        },
        {
          label: 'Transformations',
          value: formatNumberCompact(usage?.transformationsCount ?? 0),
          sublabel:
            usage?.transformationsCreditsUsage != null
              ? `${usage.transformationsCreditsUsage} credits`
              : undefined,
        },
        {
          label: 'Stored Resources',
          value: formatNumberCompact(usage?.resources ?? 0),
          sublabel: `${formatNumberCompact(usage?.requests ?? 0)} API requests`,
        },
      ],
      highlights,
      portalUrl: 'https://console.cloudinary.com/',
      lastCheckedAt: nowIso,
      errorDetail: usage?.error || null,
    };
  }

  async function buildEmailReport(nowIso: string): Promise<ConnectedAppReport> {
    const summary = transport.getSummary();
    const now = Date.now();
    const dayAgoIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const monthAgoIso = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

    const [sentLast24h, sentLast30d, failedLast30d] = await Promise.all([
      db.models.EmailLog.countDocuments({
        status: { $in: ['sent', 'delivered'] },
        createdAt: { $gte: dayAgoIso },
      }),
      db.models.EmailLog.countDocuments({
        status: { $in: ['sent', 'delivered'] },
        createdAt: { $gte: monthAgoIso },
      }),
      db.models.EmailLog.countDocuments({
        status: { $in: ['failed', 'bounced'] },
        createdAt: { $gte: monthAgoIso },
      }),
    ]);

    const brevoKey =
      config.brevoApiKey || (config.smtpPass.startsWith('xkeysib-') ? config.smtpPass : '');

    let livePlanName: string | null = `${summary.provider.toUpperCase()} (${summary.mode})`;
    let liveCreditsRemaining: number | null = null;
    let liveCreditsType: string | null = null;
    let liveApiSupported = false;
    let brevoAccountEmail: string | null = null;
    let liveError: string | null = null;
    const highlights: string[] = [`Sender Address: ${summary.fromEmail}`];

    if (summary.provider === 'brevo' && brevoKey) {
      liveApiSupported = true;
      try {
        const res = await httpFetch('https://api.brevo.com/v3/account', {
          headers: { 'api-key': brevoKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        });
        const json = (await res.json().catch(() => ({}))) as {
          email?: string;
          companyName?: string;
          plan?: Array<{
            type?: string;
            creditsType?: string;
            credits?: number;
            startDate?: string;
            endDate?: string;
          }>;
          message?: string;
        };

        if (res.ok) {
          brevoAccountEmail = json.email || null;
          const plans = Array.isArray(json.plan) ? json.plan : [];
          const emailPlan =
            plans.find(p => p.creditsType === 'sendLimit' || p.type !== 'sms') || plans[0];
          if (emailPlan) {
            livePlanName = `Brevo ${String(emailPlan.type || 'plan').toUpperCase()}`;
            if (typeof emailPlan.credits === 'number') {
              liveCreditsRemaining = emailPlan.credits;
            }
            liveCreditsType = emailPlan.creditsType || 'credits';
            if (emailPlan.endDate) {
              highlights.push(`Cycle Ends: ${new Date(emailPlan.endDate).toLocaleDateString('en-IN')}`);
            }
          }
          const smsPlan = plans.find(p => p.type === 'sms');
          if (smsPlan && typeof smsPlan.credits === 'number') {
            highlights.push(`SMS Credits: ${formatNumberCompact(smsPlan.credits)}`);
          }
          if (brevoAccountEmail) {
            highlights.push(`Brevo Account: ${brevoAccountEmail}`);
          }
        } else {
          liveError = json.message || `Brevo Account API returned HTTP ${res.status}`;
        }
      } catch (err) {
        liveError = err instanceof Error ? err.message : 'Unable to reach Brevo Account API.';
      }
    }

    if (config.resendApiKey) {
      highlights.push('Resend API key configured as available alternative provider');
    }

    let status: AppConnectionStatus = summary.configured ? 'connected' : 'not_configured';
    let statusLabel = summary.configured ? 'Connected & Ready' : 'Not Configured';

    if (liveError) {
      status = 'error';
      statusLabel = 'Live Balance Unavailable';
    } else if (liveCreditsRemaining !== null && liveCreditsRemaining <= 25) {
      status = 'quota_alert';
      statusLabel = liveCreditsRemaining === 0 ? 'Email Credits Exhausted' : 'Low Email Credits';
    }

    return {
      id: 'email',
      name: `Transactional Email (${summary.provider.toUpperCase()})`,
      category: 'Email & Notifications',
      description:
        'Sends Admin OTP verification, customer welcome/order receipts, modified invoice alerts, and dispatch notifications.',
      configured: summary.configured,
      connected: summary.configured && !liveError,
      status,
      statusLabel,
      planName: livePlanName,
      billingModel: liveApiSupported ? 'metered_credits' : 'usage_tier',
      credits: {
        supportsLiveApi: liveApiSupported,
        unit: liveCreditsType === 'sendLimit' ? 'emails (daily/cycle quota)' : 'email credits',
        used: sentLast24h,
        limit:
          liveCreditsRemaining != null ? liveCreditsRemaining + sentLast24h : null,
        remaining: liveCreditsRemaining,
        usedPercent:
          liveCreditsRemaining != null && liveCreditsRemaining + sentLast24h > 0
            ? Number(
                ((sentLast24h / (liveCreditsRemaining + sentLast24h)) * 100).toFixed(1)
              )
            : null,
        note: liveApiSupported
          ? liveError ||
            `Live remaining balance fetched from Brevo Account API${brevoAccountEmail ? ` (${brevoAccountEmail})` : ''}.`
          : `Active transport (${summary.provider.toUpperCase()}) reports delivery telemetry via internal EmailLog; provider balance API is only available for Brevo API keys.`,
      },
      metrics: [
        {
          label: 'Remaining Credits',
          value: liveCreditsRemaining != null ? formatNumberCompact(liveCreditsRemaining) : 'DB Tracked',
          sublabel: liveCreditsType || `${summary.provider.toUpperCase()} active`,
        },
        {
          label: 'Sent (Last 24h)',
          value: formatNumberCompact(sentLast24h),
          sublabel: 'Delivered/dispatched',
        },
        {
          label: 'Sent (Last 30d)',
          value: formatNumberCompact(sentLast30d),
          sublabel: 'Monthly volume',
        },
        {
          label: 'Failed / Bounced (30d)',
          value: formatNumberCompact(failedLast30d),
          sublabel: failedLast30d > 0 ? 'Check communications log' : 'Clean delivery',
        },
      ],
      highlights,
      portalUrl:
        summary.provider === 'brevo'
          ? 'https://app.brevo.com/'
          : summary.provider === 'resend'
          ? 'https://resend.com/overview'
          : undefined,
      adminRoute: '/admin/communications',
      lastCheckedAt: nowIso,
      errorDetail: liveError,
    };
  }

  async function buildGoogleOAuthReport(nowIso: string): Promise<ConnectedAppReport> {
    const oneTapConfigured = Boolean(config.googleClientId);
    const fullOAuthConfigured = Boolean(config.googleClientId && config.googleClientSecret);
    const configured = oneTapConfigured;
    const linkedUsers = await db.models.Customer.countDocuments({
      googleId: { $nin: [null, ''] },
    });

    return {
      id: 'google_oauth',
      name: 'Google One-Tap & OAuth Sign-In',
      category: 'Customer Authentication',
      description:
        'Enables floating Google One-Tap Sign-In & instant Google account creation on the customer Storefront.',
      configured,
      connected: configured,
      status: configured ? 'connected' : 'not_configured',
      statusLabel: fullOAuthConfigured
        ? 'One-Tap & OAuth Active'
        : oneTapConfigured
          ? 'Google One-Tap Active'
          : 'Not Configured',
      planName: 'Google Identity Services',
      billingModel: 'free_tier',
      credits: {
        supportsLiveApi: false,
        unit: 'sign-ins',
        used: linkedUsers,
        limit: null,
        remaining: null,
        usedPercent: null,
        note: 'Google One-Tap & OAuth 2.0 authentication is free with no per-login credit consumption.',
      },
      metrics: [
        {
          label: 'Google-Linked Patrons',
          value: formatNumberCompact(linkedUsers),
          sublabel: 'Accounts authenticated via Google',
        },
        {
          label: 'Billing Model',
          value: 'Unlimited Free',
          sublabel: 'Google Identity Services',
        },
      ],
      highlights: configured
        ? [
            `Client ID: ${maskIdentifier(config.googleClientId, 10, 12)}`,
            fullOAuthConfigured
              ? `Callback URI: ${config.googleRedirectUri}`
              : 'One-Tap active (add GOOGLE_CLIENT_SECRET for redirect fallback)',
          ]
        : ['Set GOOGLE_CLIENT_ID (and optional GOOGLE_CLIENT_SECRET) to enable Google One-Tap Sign-In'],
      portalUrl: 'https://console.cloud.google.com/apis/credentials',
      lastCheckedAt: nowIso,
    };
  }

  async function buildMongoReport(nowIso: string): Promise<ConnectedAppReport> {
    const ready = db.conn.readyState === 1 && Boolean(db.conn.db);
    let dataSizeBytes = 0;
    let storageSizeBytes = 0;
    let collections = 0;
    let objects = 0;
    let pingMs = 0;
    let dbError: string | null = null;

    if (ready && db.conn.db) {
      const t0 = Date.now();
      try {
        await db.conn.db.admin().ping();
        pingMs = Date.now() - t0;
        const stats = await db.conn.db.stats();
        dataSizeBytes = Number(stats.dataSize || 0);
        storageSizeBytes = Number(stats.storageSize || 0);
        collections = Number(stats.collections || 0);
        objects = Number(stats.objects || 0);
      } catch (err) {
        dbError = err instanceof Error ? err.message : 'Unable to query MongoDB stats.';
      }
    } else {
      dbError = 'MongoDB connection is not in ready state.';
    }

    const storageMb = Number((storageSizeBytes / (1024 * 1024)).toFixed(2));
    const atlasFreeLimitMb = 512;
    const isLocalHost = config.mongodbUri.includes('127.0.0.1') || config.mongodbUri.includes('localhost');
    const usedPercent = isLocalHost
      ? null
      : Number(Math.min(100, (storageMb / atlasFreeLimitMb) * 100).toFixed(1));

    return {
      id: 'mongodb',
      name: isLocalHost ? 'MongoDB Local Instance' : 'MongoDB Atlas Cluster',
      category: 'Primary Database',
      description:
        'Persists catalog products, orders, dual-pool inventory, encrypted OAuth tokens, and audit trails.',
      configured: Boolean(config.mongodbUri),
      connected: ready && !dbError,
      status: dbError ? 'error' : usedPercent != null && usedPercent >= 85 ? 'quota_alert' : 'connected',
      statusLabel: dbError ? 'Connection Error' : `Connected (${pingMs} ms ping)`,
      planName: isLocalHost ? 'Local mongod' : 'Atlas Cloud Storage',
      billingModel: 'usage_tier',
      credits: {
        supportsLiveApi: true,
        unit: 'MB storage',
        used: storageMb,
        limit: isLocalHost ? null : atlasFreeLimitMb,
        remaining: isLocalHost ? null : Number(Math.max(0, atlasFreeLimitMb - storageMb).toFixed(2)),
        usedPercent,
        note: isLocalHost
          ? 'Running against local MongoDB daemon (no cloud quota limit).'
          : 'Storage measured against standard 512 MB Atlas M0 Free Tier reference; upgrade in MongoDB Atlas if on a paid tier.',
      },
      metrics: [
        {
          label: 'Storage Size',
          value: formatBytesHuman(storageSizeBytes),
          sublabel: isLocalHost ? 'Local disk' : 'vs 512 MB M0 ref',
        },
        {
          label: 'Logical Data Size',
          value: formatBytesHuman(dataSizeBytes),
          sublabel: `${formatNumberCompact(objects)} documents`,
        },
        {
          label: 'Collections',
          value: formatNumberCompact(collections),
          sublabel: `Ping latency ${pingMs} ms`,
        },
      ],
      highlights: [
        `Active Models: ${Object.keys(db.models).length}`,
        `Database Engine: MongoDB ${isLocalHost ? '(Localhost)' : '(Cloud Atlas)'}`,
      ],
      portalUrl: isLocalHost ? undefined : 'https://cloud.mongodb.com/',
      lastCheckedAt: nowIso,
      errorDetail: dbError,
    };
  }

  async function buildQueueReport(nowIso: string): Promise<ConnectedAppReport> {
    const stats = await queue.getQueueStats();
    const isRedis = stats.backend === 'bullmq-redis';

    return {
      id: 'queue',
      name: isRedis ? 'Redis + BullMQ Worker' : 'MongoDB Email Job Queue',
      category: 'Background Processing',
      description:
        'Asynchronous email dispatch queue with exponential retry and idempotency protection.',
      configured: true,
      connected: true,
      status: stats.failed > 10 ? 'quota_alert' : 'connected',
      statusLabel: isRedis ? 'BullMQ Redis Active' : 'MongoDB Queue Active',
      planName: isRedis ? 'Upstash / Redis BullMQ' : 'Built-in MongoDB Queue',
      billingModel: 'usage_tier',
      credits: {
        supportsLiveApi: true,
        unit: 'jobs',
        used: stats.completed + stats.pending + stats.failed,
        limit: null,
        remaining: null,
        usedPercent: null,
        note: isRedis
          ? 'Redis command limits are governed by your Redis hosting provider.'
          : 'Backed directly by your primary MongoDB cluster with zero extra service cost.',
      },
      metrics: [
        {
          label: 'Pending Jobs',
          value: formatNumberCompact(stats.pending),
          sublabel: 'Awaiting dispatch',
        },
        {
          label: 'Completed Jobs',
          value: formatNumberCompact(stats.completed),
          sublabel: 'Processed cleanly',
        },
        {
          label: 'Failed Jobs',
          value: formatNumberCompact(stats.failed),
          sublabel: stats.failed > 0 ? 'Review retries' : 'Healthy',
        },
      ],
      highlights: [
        `Backend Mode: ${stats.backend.toUpperCase()}`,
        `Worker Interval: Active`,
      ],
      lastCheckedAt: nowIso,
    };
  }

  async function buildClarityReport(nowIso: string): Promise<ConnectedAppReport> {
    const projectId = (process.env.VITE_CLARITY_PROJECT_ID || 'zmbii8j7mb').trim();
    const consentedCustomers = await db.models.Customer.countDocuments({
      role: 'customer',
    });

    return {
      id: 'clarity',
      name: 'Microsoft Clarity Analytics',
      category: 'UX Heatmaps & Replays',
      description:
        'Privacy-compliant session heatmaps and funnel diagnostics for Storefront shoppers (Consent Mode).',
      configured: Boolean(projectId),
      connected: Boolean(projectId),
      status: projectId ? 'connected' : 'not_configured',
      statusLabel: projectId ? 'Active on Storefront' : 'Not Configured',
      planName: 'Microsoft Clarity Free Forever',
      billingModel: 'free_tier',
      credits: {
        supportsLiveApi: false,
        unit: 'sessions',
        used: null,
        limit: null,
        remaining: null,
        usedPercent: null,
        note: 'Microsoft Clarity includes unlimited heatmaps and session recordings at zero cost.',
      },
      metrics: [
        {
          label: 'Project ID',
          value: projectId || 'Unset',
          sublabel: 'Consent-gated tracking',
        },
        {
          label: 'Storefront Accounts',
          value: formatNumberCompact(consentedCustomers),
          sublabel: 'Eligible customer sessions',
        },
      ],
      highlights: [
        'Admin Portal routes are strictly excluded from Clarity tracking',
        'No per-session credit fee or traffic cap',
      ],
      portalUrl: `https://clarity.microsoft.com/projects/view/${projectId || 'zmbii8j7mb'}/dashboard`,
      lastCheckedAt: nowIso,
    };
  }

  async function getReport(): Promise<ConnectedAppsDashboardResponse> {
    const nowIso = new Date().toISOString();
    const [canvaResult, cloudinary, email, googleOAuth, mongodb, queueReport, clarity] =
      await Promise.all([
        buildCanvaReport(nowIso),
        buildCloudinaryReport(nowIso),
        buildEmailReport(nowIso),
        buildGoogleOAuthReport(nowIso),
        buildMongoReport(nowIso),
        buildQueueReport(nowIso),
        buildClarityReport(nowIso),
      ]);

    const apps: ConnectedAppReport[] = [
      canvaResult.report,
      cloudinary,
      email,
      googleOAuth,
      mongodb,
      queueReport,
      clarity,
    ];

    return {
      summary: {
        totalApps: apps.length,
        configuredApps: apps.filter(a => a.configured).length,
        connectedApps: apps.filter(a => a.connected).length,
        meteredAppsCount: apps.filter(a => a.billingModel === 'metered_credits').length,
        alertsCount: apps.filter(a => a.status === 'quota_alert' || a.status === 'error').length,
        checkedAt: nowIso,
      },
      canvaMeta: canvaResult.canvaMeta,
      apps,
    };
  }

  return {
    getReport,
  };
}

export type ConnectedAppsService = ReturnType<typeof createConnectedAppsService>;
