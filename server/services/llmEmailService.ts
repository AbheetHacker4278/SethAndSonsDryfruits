import type { AppConfig } from '../config.ts';

export const NVIDIA_NIM_CHAT_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
export const DEFAULT_NVIDIA_MODEL = 'thinkingmachines/inkling-2-mini';
const FALLBACK_NVIDIA_MODELS = ['qwen/qwen4-35b-a3b', 'thinkingmachines/inkling-2-small'] as const;

export interface EmailDraftRequest {
  prompt: string;
  mode?: 'broadcast' | 'direct' | 'marketing';
  segment?: string;
  recipientName?: string;
  tone?: 'royal' | 'warm' | 'urgent' | 'concise';
}

export interface EmailDraftResult {
  subject: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  model: string;
}

export class LlmDraftError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'LlmDraftError';
    this.statusCode = statusCode;
  }
}

function sanitizeCtaUrl(rawUrl: unknown): string {
  const s = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!s) return '';
  if (s.startsWith('/')) return s.slice(0, 200);
  if (/^https?:\/\//i.test(s)) return s.slice(0, 300);
  return '';
}

function stripSalutationsAndPlaceholders(text: string): string {
  let cleaned = text.replace(/\r\n/g, '\n').trim();
  // Remove leading template-redundant greeting line if model still added one
  cleaned = cleaned.replace(
    /^(?:namaste|dear|hi|hello)\s+(?:\[[^\]]+\]|patron|customer|valued customer)[^,\n]*,?\s*\n+/i,
    ''
  );
  // Remove trailing redundant sign-off if model appended generic signature block
  cleaned = cleaned.replace(
    /\n+(?:warm regards|best regards|sincerely|regards),?\s*\n+(?:seth\s*(?:&|and)\s*sons(?:\s*dryfruits)?|\[[^\]]+\])\s*$/i,
    ''
  );
  return cleaned.trim();
}

export function parseLlmEmailDraftResponse(rawText: string, model: string): EmailDraftResult {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new LlmDraftError('The AI model returned an empty response. Please refine your prompt.', 502);
  }

  let candidate = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1);
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    const obj = JSON.parse(candidate);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  if (parsed && typeof parsed.subject === 'string' && typeof parsed.message === 'string') {
    const subject = parsed.subject.trim().slice(0, 180);
    const message = stripSalutationsAndPlaceholders(parsed.message);
    if (subject && message) {
      return {
        subject,
        message,
        ctaText: typeof parsed.ctaText === 'string' ? parsed.ctaText.trim().slice(0, 60) : '',
        ctaUrl: sanitizeCtaUrl(parsed.ctaUrl),
        model,
      };
    }
  }

  // Graceful fallback if model returned prose with "Subject: ..." header
  const subjectMatch = trimmed.match(/^\s*subject:\s*(.+)$/im);
  const subject = subjectMatch
    ? subjectMatch[1].trim().slice(0, 180)
    : 'Update From Seth And Sons DryFruits';
  const bodyWithoutSubject = subjectMatch
    ? trimmed.replace(subjectMatch[0], '').trim()
    : trimmed;
  const message = stripSalutationsAndPlaceholders(bodyWithoutSubject);

  if (!message) {
    throw new LlmDraftError('Could not extract a complete email body from the AI response.', 502);
  }

  return {
    subject,
    message,
    ctaText: 'Visit Storefront',
    ctaUrl: '/catalog',
    model,
  };
}

export function buildEmailDraftSystemPrompt(req: EmailDraftRequest): string {
  const modeLabel =
    req.mode === 'direct'
      ? 'individual 1-to-1 patron message'
      : req.mode === 'marketing'
      ? 'seasonal / promotional campaign email'
      : 'storefront broadcast announcement';

  const toneGuide: Record<NonNullable<EmailDraftRequest['tone']>, string> = {
    royal: 'warm, heritage-proud, trustworthy luxury concierge tone',
    warm: 'friendly, personal, caring hospitality tone',
    urgent: 'clear, polite, action-oriented reminder tone without sounding pushy',
    concise: 'crisp, direct, easy-to-scan 2 short paragraphs',
  };

  const chosenTone = toneGuide[req.tone || 'royal'];

  return [
    'You are the customer communications copywriter for Seth And Sons DryFruits (Jammu & Kashmir heritage dry fruits & saffron boutique).',
    `Write a ${modeLabel} with a ${chosenTone}.`,
    'Strict output & grounding rules:',
    '1. Return ONLY a single valid JSON object with exact keys: "subject", "message", "ctaText", "ctaUrl". No markdown fences or commentary outside the JSON.',
    '2. Do NOT include any opening greeting line (no "Namaste", "Dear", or "Hi [Name]") because our email wrapper already adds "Namaste <Customer Name>," automatically.',
    '3. Do NOT include any closing signature block because our footer already displays Seth And Sons DryFruits contact details.',
    '4. NEVER invent placeholder brackets like [First Name], [Order ID], [Phone Number], [Store Name], or [Link]. Only cite specific amounts, dates, or order numbers if the Admin prompt explicitly gave them.',
    '5. Keep "ctaText" concise (2-4 words, or "" if no button fits) and "ctaUrl" strictly to valid storefront paths such as "/catalog", "/account?tab=orders", "/orders", "/custom-order", or "".',
  ].join('\n');
}

function isTransientUpstreamFailure(status: number, message: string): boolean {
  if ([408, 429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  return /content safety screening|temporarily unavailable|rate limit|overloaded|try again|timeout|gateway/i.test(
    message
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function invokeSingleNimAttempt(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ ok: true; draft: EmailDraftResult } | { ok: false; transient: boolean; error: LlmDraftError }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  const isThinkingModel = params.model.startsWith('thinkingmachines/');

  let response: Response;
  try {
    response = await params.fetchImpl(NVIDIA_NIM_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: params.model,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
        temperature: 1,
        top_p: 1,
        max_tokens: isThinkingModel ? 4096 : 1024,
        stream: false,
        ...(isThinkingModel ? { reasoning_effort: params.reasoningEffort || 'medium' } : {}),
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        transient: true,
        error: new LlmDraftError('AI draft request timed out. Please try a shorter prompt.', 504),
      };
    }
    return {
      ok: false,
      transient: true,
      error: new LlmDraftError('Unable to reach the AI drafting service right now.', 502),
    };
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as
      | { error?: { message?: string }; detail?: string; title?: string }
      | null;
    const rawMsg =
      errPayload?.error?.message ||
      errPayload?.detail ||
      errPayload?.title ||
      `AI drafting service returned HTTP ${response.status}.`;
    const transient = isTransientUpstreamFailure(response.status, rawMsg);
    const friendlyMsg = /content safety screening|temporarily unavailable/i.test(rawMsg)
      ? 'AI safety screening had a temporary upstream hiccup. Please click "Draft with AI" again in a moment.'
      : rawMsg;
    return {
      ok: false,
      transient,
      error: new LlmDraftError(friendlyMsg, response.status === 504 ? 504 : 502),
    };
  }

  const data = (await response.json().catch(() => null)) as {
    model?: string;
    choices?: Array<{ message?: { content?: string | null } }>;
  } | null;

  const content = data?.choices?.[0]?.message?.content || '';
  if (!String(content).trim()) {
    return {
      ok: false,
      transient: true,
      error: new LlmDraftError('AI model returned empty draft text. Please try again.', 502),
    };
  }

  try {
    const draft = parseLlmEmailDraftResponse(content, data?.model || params.model);
    return { ok: true, draft };
  } catch (err) {
    return {
      ok: false,
      transient: true,
      error:
        err instanceof LlmDraftError
          ? err
          : new LlmDraftError('Could not parse AI email draft.', 502),
    };
  }
}

export async function generateAdminEmailDraft(
  input: EmailDraftRequest,
  config: Pick<AppConfig, 'nvidiaApiKey' | 'nvidiaNimModel'>,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<EmailDraftResult> {
  const apiKey = String(config.nvidiaApiKey || '').trim();
  if (!apiKey) {
    throw new LlmDraftError(
      'AI email drafting is not configured on the server (missing NVIDIA_API_KEY).',
      503
    );
  }

  const promptText = String(input.prompt || '').trim();
  if (promptText.length < 3) {
    throw new LlmDraftError('Please enter a short prompt describing what you want to write.', 400);
  }

  const primaryModel = String(config.nvidiaNimModel || DEFAULT_NVIDIA_MODEL).trim() || DEFAULT_NVIDIA_MODEL;
  const fetchImpl = options?.fetchImpl || globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 40000;
  const systemPrompt = buildEmailDraftSystemPrompt(input);

  const contextLines: string[] = [];
  if (input.segment && input.segment !== 'all') {
    contextLines.push(`Target audience segment: ${input.segment}`);
  }
  if (input.recipientName) {
    contextLines.push(`Recipient customer name (for context only): ${input.recipientName}`);
  }
  contextLines.push(`Admin prompt: ${promptText}`);
  const userPrompt = contextLines.join('\n');

  const attemptPlan: Array<{ model: string; reasoningEffort?: 'low' | 'medium'; delayMs: number }> = [
    { model: primaryModel, reasoningEffort: 'medium', delayMs: 0 },
    { model: primaryModel, reasoningEffort: 'low', delayMs: 450 },
    ...FALLBACK_NVIDIA_MODELS.filter(m => m !== primaryModel).map(m => ({
      model: m,
      reasoningEffort: 'low' as const,
      delayMs: 300,
    })),
  ];

  let lastError: LlmDraftError | null = null;
  for (const step of attemptPlan) {
    if (step.delayMs > 0) {
      await sleepMs(step.delayMs);
    }
    const result = await invokeSingleNimAttempt({
      apiKey,
      model: step.model,
      systemPrompt,
      userPrompt,
      reasoningEffort: step.reasoningEffort,
      fetchImpl,
      timeoutMs,
    });
    if (result.ok) {
      return result.draft;
    }
    const failed = result as { ok: false; transient: boolean; error: LlmDraftError };
    lastError = failed.error;
    if (!failed.transient) {
      throw failed.error;
    }
  }

  throw lastError || new LlmDraftError('Unable to draft email using AI assistant.', 502);
}
