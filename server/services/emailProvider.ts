import crypto from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { AppConfig } from '../config.ts';
import { createCloudinaryStorage, type MediaStorageService } from './cloudinaryService.ts';

export interface OutboundEmailAttachment {
  filename: string;
  url?: string;
  contentType?: string;
  content?: string;
  sizeBytes?: number;
  publicId?: string;
}

export interface OutboundEmailPayload {
  to: string;
  recipientName?: string;
  emailType?: string;
  allowSecurityUnblock?: boolean;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  attachments?: OutboundEmailAttachment[];
  idempotencyKey?: string;
}

export interface EmailSendResult {
  provider: string;
  messageId: string;
  previewUrl?: string;
  delivered?: boolean;
  deliveredAt?: string;
  permanentFailure?: boolean;
}

export class EmailDeliveryError extends Error {
  permanentFailure: boolean;
  event?: string;

  constructor(message: string, opts?: { permanentFailure?: boolean; event?: string }) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.permanentFailure = Boolean(opts?.permanentFailure);
    this.event = opts?.event;
  }
}

export interface EmailConnectionStatus {
  ok: boolean;
  provider: string;
  mode: string;
  latencyMs: number;
  detail: string;
}

export interface EmailTransport {
  send(payload: OutboundEmailPayload): Promise<EmailSendResult>;
  verifyConnection?(): Promise<EmailConnectionStatus>;
  getSummary(): {
    provider: string;
    mode: string;
    configured: boolean;
    fromEmail: string;
    hostHint?: string;
    trackingEnabled: boolean;
  };
}

export function createEmailTransport(
  config: AppConfig,
  mediaStorage?: MediaStorageService
): EmailTransport {
  const storage = mediaStorage || createCloudinaryStorage(config);
  let cachedTransporter: Transporter<SMTPTransport.SentMessageInfo> | null = null;
  let etherealAccount: { user: string; pass: string; host: string; port: number } | null = null;

  async function getSmtpTransporter(): Promise<{
    transporter: Transporter<SMTPTransport.SentMessageInfo>;
    mode: string;
  }> {
    if (config.smtpHost) {
      if (!cachedTransporter) {
        cachedTransporter = nodemailer.createTransport({
          host: config.smtpHost,
          port: config.smtpPort,
          secure: config.smtpSecure,
          auth:
            config.smtpUser && config.smtpPass
              ? { user: config.smtpUser, pass: config.smtpPass }
              : undefined,
        });
      }
      return { transporter: cachedTransporter, mode: 'configured-smtp' };
    }

    if (config.isProduction) {
      throw new Error(
        'SMTP_HOST is not configured in production. Configure SMTP_HOST/SMTP_USER/SMTP_PASS (or switch EMAIL_PROVIDER).'
      );
    }

    if (!etherealAccount) {
      const account = await nodemailer.createTestAccount();
      etherealAccount = {
        user: account.user,
        pass: account.pass,
        host: account.smtp.host,
        port: account.smtp.port,
      };
      cachedTransporter = nodemailer.createTransport({
        host: etherealAccount.host,
        port: etherealAccount.port,
        secure: etherealAccount.port === 465,
        auth: {
          user: etherealAccount.user,
          pass: etherealAccount.pass,
        },
      });
    }

    return { transporter: cachedTransporter!, mode: 'ethereal-smtp-sandbox' };
  }

  const SECURITY_EMAIL_TYPES = new Set(['admin_login_otp', 'admin_welcome']);

  function isSecurityEmail(payload: OutboundEmailPayload): boolean {
    return Boolean(payload.allowSecurityUnblock || (payload.emailType && SECURITY_EMAIL_TYPES.has(payload.emailType)));
  }

  async function unblockBrevoRecipient(
    apiKey: string,
    recipientEmail: string,
    forceDirectDelete = false
  ): Promise<boolean> {
    const cleanTarget = recipientEmail.trim().toLowerCase();
    if (!cleanTarget) return false;

    let shouldDelete = forceDirectDelete;
    if (!shouldDelete) {
      try {
        for (let offset = 0; offset < 200; offset += 50) {
          const res = await fetch(
            `https://api.brevo.com/v3/smtp/blockedContacts?limit=50&offset=${offset}`,
            {
              headers: { 'api-key': apiKey, Accept: 'application/json' },
              signal: AbortSignal.timeout(3000),
            }
          );
          if (!res.ok) break;
          const json = (await res.json().catch(() => ({}))) as {
            contacts?: Array<{ email?: string; reason?: { code?: string; message?: string } }>;
          };
          const contacts = Array.isArray(json.contacts) ? json.contacts : [];
          if (contacts.some(c => String(c.email || '').trim().toLowerCase() === cleanTarget)) {
            shouldDelete = true;
            break;
          }
          if (contacts.length < 50) break;
        }
      } catch {
        return false;
      }
    }

    if (!shouldDelete) return false;

    try {
      const delRes = await fetch(
        `https://api.brevo.com/v3/smtp/blockedContacts/${encodeURIComponent(cleanTarget)}`,
        {
          method: 'DELETE',
          headers: { 'api-key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3000),
        }
      );
      return delRes.ok || delRes.status === 204;
    } catch {
      return false;
    }
  }

  async function checkBrevoMessageEvents(
    apiKey: string,
    messageId: string
  ): Promise<
    | { ok: true; delivered: boolean; date?: string }
    | { ok: false; event: string; reason: string; isBlock: boolean; isPermanent: boolean }
  > {
    try {
      const res = await fetch(
        `https://api.brevo.com/v3/smtp/statistics/events?messageId=${encodeURIComponent(messageId)}&limit=10`,
        {
          headers: { 'api-key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (!res.ok) return { ok: true, delivered: false };
      const json = (await res.json().catch(() => ({}))) as {
        events?: Array<{ event?: string; reason?: string; date?: string }>;
      };
      const events = Array.isArray(json.events) ? json.events : [];
      const failureSet = new Set([
        'blocked',
        'unsubscribed',
        'hardbounces',
        'softbounces',
        'invalid',
        'error',
        'spam',
      ]);
      const bad = events.find(e => failureSet.has(String(e.event || '').toLowerCase()));
      if (bad) {
        const evtLower = String(bad.event || '').toLowerCase();
        return {
          ok: false,
          event: String(bad.event || 'error'),
          reason: String(bad.reason || bad.event || 'Brevo blocked or bounced message'),
          isBlock: evtLower === 'blocked' || evtLower === 'unsubscribed',
          isPermanent: evtLower === 'hardbounces' || evtLower === 'invalid' || evtLower === 'spam',
        };
      }
      const deliveredEvt = events.find(e => String(e.event || '').toLowerCase() === 'delivered');
      return { ok: true, delivered: Boolean(deliveredEvt), date: deliveredEvt?.date };
    } catch {
      return { ok: true, delivered: false };
    }
  }

  async function postBrevoEmail(apiKey: string, body: Record<string, unknown>): Promise<string> {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (!res.ok || !data.messageId) {
      throw new Error(data.message || `Brevo API error (${res.status})`);
    }
    return data.messageId;
  }

  async function sendViaBrevo(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    const apiKey =
      config.brevoApiKey ||
      (config.smtpPass.startsWith('xkeysib-') ? config.smtpPass : '');
    if (!apiKey) {
      throw new Error('BREVO_API_KEY (or xkeysib-... API key) is not configured.');
    }

    const securityEmail = isSecurityEmail(payload);
    if (securityEmail) {
      await unblockBrevoRecipient(apiKey, payload.to);
    }

    const buildHeaders = (retrySuffix?: string) => {
      const merged: Record<string, string> = { ...(payload.headers || {}) };
      if (securityEmail && !merged['X-Entity-Ref-ID']) {
        merged['X-Entity-Ref-ID'] = retrySuffix || payload.idempotencyKey || crypto.randomUUID();
      }
      return merged;
    };

    const buildBody = (retrySuffix?: string): Record<string, unknown> => {
      const mergedHeaders = buildHeaders(retrySuffix);
      const body: Record<string, unknown> = {
        sender: {
          name: config.emailFromName,
          email: config.emailFrom,
        },
        to: [
          payload.recipientName
            ? { email: payload.to, name: payload.recipientName }
            : { email: payload.to },
        ],
        replyTo: {
          email: config.emailReplyTo || config.emailFrom,
          name: config.emailFromName,
        },
        subject: payload.subject,
        htmlContent: payload.html || undefined,
        textContent: payload.text || undefined,
      };
      if (payload.emailType) {
        body.tags = [payload.emailType];
      }
      if (Object.keys(mergedHeaders).length > 0) {
        body.headers = mergedHeaders;
      }
      return body;
    };

    const body = buildBody();
    if (payload.attachments && payload.attachments.length > 0) {
      const brevoAtts: Array<{ content?: string; url?: string; name: string }> = [];
      for (const a of payload.attachments) {
        if (a.content) {
          brevoAtts.push({
            content: a.content,
            name: a.filename,
          });
        } else if (a.url) {
          let b64: string | null = null;
          try {
            if (storage?.downloadAsset) {
              const dl = await storage.downloadAsset({ url: a.url, publicId: a.publicId });
              if (dl?.buffer) b64 = dl.buffer.toString('base64');
            }
          } catch (e) {
            console.warn('[Brevo] Failed to download asset buffer for base64 embed:', e);
          }
          if (b64) {
            brevoAtts.push({
              content: b64,
              name: a.filename,
            });
          } else {
            brevoAtts.push({
              url: a.url,
              name: a.filename,
            });
          }
        }
      }
      if (brevoAtts.length > 0) {
        body.attachment = brevoAtts;
      }
    }

    let messageId = await postBrevoEmail(apiKey, body);

    if (payload.emailType === 'admin_login_otp') {
      const pollDelayMs = process.env.NODE_ENV === 'test' ? 10 : 1200;
      await new Promise(resolve => setTimeout(resolve, pollDelayMs));
      let evtCheck = await checkBrevoMessageEvents(apiKey, messageId);

      if (!evtCheck.ok && evtCheck.isBlock) {
        await unblockBrevoRecipient(apiKey, payload.to, true);
        messageId = await postBrevoEmail(apiKey, buildBody(crypto.randomUUID()));
        await new Promise(resolve => setTimeout(resolve, pollDelayMs));
        evtCheck = await checkBrevoMessageEvents(apiKey, messageId);
      }

      if (!evtCheck.ok) {
        throw new EmailDeliveryError(
          `Brevo ${evtCheck.event}: ${evtCheck.reason}`,
          { permanentFailure: evtCheck.isPermanent, event: evtCheck.event }
        );
      }

      if (evtCheck.delivered) {
        return {
          provider: 'brevo',
          messageId,
          delivered: true,
          deliveredAt: evtCheck.date || new Date().toISOString(),
        };
      }
    }

    return { provider: 'brevo', messageId };
  }

  async function sendViaResend(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    if (!config.resendApiKey) {
      throw new Error('RESEND_API_KEY is not configured.');
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${config.resendApiKey}`,
      'Content-Type': 'application/json',
    };
    if (payload.idempotencyKey) {
      headers['Idempotency-Key'] = payload.idempotencyKey;
    }
    let resendAttachments: Array<{ filename: string; content?: Buffer; path?: string }> | undefined;
    if (payload.attachments && payload.attachments.length > 0) {
      resendAttachments = [];
      for (const a of payload.attachments) {
        if (a.content) {
          resendAttachments.push({
            filename: a.filename,
            content: Buffer.from(a.content, 'base64'),
          });
        } else if (a.url) {
          let buf: Buffer | null = null;
          try {
            if (storage?.downloadAsset) {
              const dl = await storage.downloadAsset({ url: a.url, publicId: a.publicId });
              if (dl?.buffer) buf = dl.buffer;
            }
          } catch {}
          if (buf) {
            resendAttachments.push({
              filename: a.filename,
              content: buf,
            });
          } else {
            resendAttachments.push({
              filename: a.filename,
              path: a.url,
            });
          }
        }
      }
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        from: `${config.emailFromName} <${config.emailFrom}>`,
        to: [payload.to],
        reply_to: config.emailReplyTo,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
        headers: payload.headers,
        attachments: resendAttachments,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !data.id) {
      throw new Error(data.message || `Resend API error (${res.status})`);
    }
    return { provider: 'resend', messageId: data.id };
  }

  function signAwsSesRequest(
    method: 'GET' | 'POST',
    requestPath: string,
    body: string
  ): { endpoint: string; amzDate: string; authorization: string } {
    const region = config.awsSesRegion;
    const host = `email.${region}.amazonaws.com`;
    const endpoint = `https://${host}${requestPath}`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = crypto.createHash('sha256').update(body).digest('hex');
    const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = 'content-type;host;x-amz-date';
    const canonicalRequest = [
      method,
      requestPath,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const credentialScope = `${dateStamp}/${region}/ses/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');

    const hmac = (key: Buffer | string, data: string) =>
      crypto.createHmac('sha256', key).update(data).digest();
    const kDate = hmac(`AWS4${config.awsSecretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, 'ses');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    return {
      endpoint,
      amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${config.awsAccessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  async function sendViaSes(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    if (!config.awsAccessKeyId || !config.awsSecretAccessKey) {
      throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required for SES.');
    }

    const body = JSON.stringify({
      FromEmailAddress: `${config.emailFromName} <${config.emailFrom}>`,
      Destination: { ToAddresses: [payload.to] },
      ReplyToAddresses: [config.emailReplyTo],
      Content: {
        Simple: {
          Subject: { Data: payload.subject, Charset: 'UTF-8' },
          Body: {
            Html: { Data: payload.html, Charset: 'UTF-8' },
            Text: { Data: payload.text, Charset: 'UTF-8' },
          },
        },
      },
    });

    const signed = signAwsSesRequest('POST', '/v2/email/outbound-emails', body);
    const res = await fetch(signed.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Amz-Date': signed.amzDate,
        Authorization: signed.authorization,
      },
      body,
    });

    const data = (await res.json().catch(() => ({}))) as { MessageId?: string; message?: string };
    if (!res.ok || !data.MessageId) {
      throw new Error(data.message || `AWS SES error (${res.status})`);
    }
    return { provider: 'ses', messageId: data.MessageId };
  }

  async function sendViaSmtp(payload: OutboundEmailPayload): Promise<EmailSendResult> {
    const { transporter, mode } = await getSmtpTransporter();
    const mailOptions: Parameters<typeof transporter.sendMail>[0] = {
      from: `"${config.emailFromName}" <${config.emailFrom}>`,
      to: payload.recipientName ? `"${payload.recipientName}" <${payload.to}>` : payload.to,
      replyTo: config.emailReplyTo,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
      headers: payload.headers,
    };
    if (payload.attachments && payload.attachments.length > 0) {
      const nodemailerAttachments: Array<{
        filename: string;
        content?: Buffer;
        path?: string;
        contentType?: string;
      }> = [];
      for (const a of payload.attachments) {
        if (a.content) {
          nodemailerAttachments.push({
            filename: a.filename,
            content: Buffer.from(a.content, 'base64'),
            contentType: a.contentType,
          });
        } else if (a.url) {
          let buf: Buffer | null = null;
          try {
            if (storage?.downloadAsset) {
              const dl = await storage.downloadAsset({ url: a.url, publicId: a.publicId });
              if (dl?.buffer) buf = dl.buffer;
            }
          } catch (e) {
            console.warn('[Nodemailer] Failed to resolve attachment buffer:', e);
          }
          if (buf) {
            nodemailerAttachments.push({
              filename: a.filename,
              content: buf,
              contentType: a.contentType,
            });
          } else {
            nodemailerAttachments.push({
              filename: a.filename,
              path: a.url,
              contentType: a.contentType,
            });
          }
        }
      }
      mailOptions.attachments = nodemailerAttachments;
    }
    const info = await transporter.sendMail(mailOptions);

    const preview = nodemailer.getTestMessageUrl(info);
    return {
      provider: mode,
      messageId: info.messageId,
      previewUrl: typeof preview === 'string' ? preview : undefined,
    };
  }

  return {
    async send(payload: OutboundEmailPayload): Promise<EmailSendResult> {
      const hasDistinctSmtpFallback = Boolean(
        config.smtpHost &&
          !config.smtpHost.includes('brevo.com') &&
          config.smtpUser &&
          config.smtpPass
      );

      if (config.emailProvider === 'brevo') {
        try {
          return await sendViaBrevo(payload);
        } catch (err) {
          if (hasDistinctSmtpFallback && isSecurityEmail(payload)) {
            return sendViaSmtp(payload);
          }
          throw err;
        }
      }
      if (config.emailProvider === 'resend') {
        return sendViaResend(payload);
      }
      if (config.emailProvider === 'ses') {
        return sendViaSes(payload);
      }
      if (config.smtpHost.includes('brevo.com') && config.smtpPass.startsWith('xkeysib-')) {
        return sendViaBrevo(payload);
      }

      return sendViaSmtp(payload);
    },

    async verifyConnection(): Promise<EmailConnectionStatus> {
      const started = Date.now();
      const summary = this.getSummary();
      try {
        if (summary.provider === 'brevo') {
          const apiKey =
            config.brevoApiKey ||
            (config.smtpPass.startsWith('xkeysib-') ? config.smtpPass : '');
          if (!apiKey) {
            return {
              ok: false,
              provider: 'brevo',
              mode: summary.mode,
              latencyMs: Date.now() - started,
              detail: 'Brevo API key is not configured.',
            };
          }
          const res = await fetch('https://api.brevo.com/v3/account', {
            headers: { 'api-key': apiKey, Accept: 'application/json' },
            signal: AbortSignal.timeout(4500),
          });
          return {
            ok: res.ok,
            provider: 'brevo',
            mode: summary.mode,
            latencyMs: Date.now() - started,
            detail: res.ok
              ? 'Brevo API authenticated & ready for OTP dispatch'
              : `Brevo API rejected authentication (HTTP ${res.status})`,
          };
        }

        if (summary.provider === 'resend') {
          if (!config.resendApiKey) {
            return {
              ok: false,
              provider: 'resend',
              mode: summary.mode,
              latencyMs: Date.now() - started,
              detail: 'Resend API key is missing.',
            };
          }
          const res = await fetch('https://api.resend.com/domains', {
            headers: { Authorization: `Bearer ${config.resendApiKey}` },
            signal: AbortSignal.timeout(4500),
          });
          return {
            ok: res.ok,
            provider: 'resend',
            mode: summary.mode,
            latencyMs: Date.now() - started,
            detail: res.ok
              ? 'Resend API authenticated & reachable'
              : `Resend API check failed (HTTP ${res.status})`,
          };
        }

        if (summary.provider === 'ses') {
          if (!config.awsAccessKeyId || !config.awsSecretAccessKey) {
            return {
              ok: false,
              provider: 'ses',
              mode: summary.mode,
              latencyMs: Date.now() - started,
              detail: 'AWS SES credentials are not configured.',
            };
          }
          const signed = signAwsSesRequest('GET', '/v2/email/account', '');
          const res = await fetch(signed.endpoint, {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
              'X-Amz-Date': signed.amzDate,
              Authorization: signed.authorization,
            },
            signal: AbortSignal.timeout(4500),
          });
          return {
            ok: res.ok,
            provider: 'ses',
            mode: summary.mode,
            latencyMs: Date.now() - started,
            detail: res.ok
              ? 'AWS SES authenticated & reachable'
              : `AWS SES check failed (HTTP ${res.status})`,
          };
        }

        const { transporter, mode } = await getSmtpTransporter();
        await Promise.race([
          transporter.verify(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('SMTP verification timed out')), 4500)
          ),
        ]);
        return {
          ok: true,
          provider: 'smtp',
          mode,
          latencyMs: Date.now() - started,
          detail: `SMTP handshake verified (${mode})`,
        };
      } catch (err) {
        return {
          ok: false,
          provider: summary.provider,
          mode: summary.mode,
          latencyMs: Date.now() - started,
          detail: err instanceof Error ? err.message : 'Email provider check failed.',
        };
      }
    },

    getSummary() {
      const brevoKeyPresent = Boolean(
        config.brevoApiKey ||
          (config.smtpHost.includes('brevo.com') && config.smtpPass.startsWith('xkeysib-'))
      );
      if (
        config.emailProvider === 'brevo' ||
        (config.smtpHost.includes('brevo.com') && config.smtpPass.startsWith('xkeysib-'))
      ) {
        return {
          provider: 'brevo',
          mode: brevoKeyPresent ? 'configured-brevo-api' : 'unconfigured',
          configured: brevoKeyPresent,
          fromEmail: config.emailFrom,
          hostHint: 'api.brevo.com/v3/smtp/email',
          trackingEnabled: config.emailTrackingEnabled,
        };
      }
      if (config.emailProvider === 'resend') {
        return {
          provider: 'resend',
          mode: config.resendApiKey ? 'configured-resend-api' : 'unconfigured',
          configured: Boolean(config.resendApiKey),
          fromEmail: config.emailFrom,
          trackingEnabled: config.emailTrackingEnabled,
        };
      }
      if (config.emailProvider === 'ses') {
        return {
          provider: 'ses',
          mode: config.awsAccessKeyId && config.awsSecretAccessKey ? 'configured-aws-ses' : 'unconfigured',
          configured: Boolean(config.awsAccessKeyId && config.awsSecretAccessKey),
          fromEmail: config.emailFrom,
          hostHint: `email.${config.awsSesRegion}.amazonaws.com`,
          trackingEnabled: config.emailTrackingEnabled,
        };
      }
      const smtpConfigured = Boolean(config.smtpHost);
      return {
        provider: 'smtp',
        mode: smtpConfigured
          ? 'configured-smtp'
          : config.isProduction
          ? 'unconfigured'
          : 'ethereal-smtp-sandbox',
        configured: smtpConfigured || !config.isProduction,
        fromEmail: config.emailFrom,
        hostHint: smtpConfigured
          ? `${config.smtpHost}:${config.smtpPort}`
          : config.isProduction
          ? undefined
          : 'smtp.ethereal.email (auto-sandbox)',
        trackingEnabled: config.emailTrackingEnabled,
      };
    },
  };
}
