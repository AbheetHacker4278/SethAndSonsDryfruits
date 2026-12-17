import { useState } from 'react';
import { RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import { apiRequest, ApiError } from '../../services/api';

export interface AdminAiEmailDraftResult {
  subject: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  model?: string;
}

interface AdminEmailAiAssistantProps {
  mode: 'broadcast' | 'direct' | 'marketing';
  segment?: string;
  recipientName?: string;
  onDraftReady: (draft: AdminAiEmailDraftResult) => void;
}

const QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Payment Reminder',
    prompt:
      'Polite payment reminder for pending order settlement. Ask the customer to review their order and complete payment or contact concierge if paid.',
  },
  {
    label: 'Order & Dispatch Update',
    prompt:
      'Update customers that fresh Jammu & Kashmir orders are carefully hand-graded, vacuum-sealed, and ready for priority dispatch with tracking available in My Orders.',
  },
  {
    label: 'Fresh Harvest Arrival',
    prompt:
      'Announce the arrival of fresh seasonal Jammu & Kashmir saffron, Mamra Badam, and Kashmiri walnuts cured in traditional earthen cellars.',
  },
  {
    label: 'Festive Gifting',
    prompt:
      'Invite patrons to explore bespoke dry fruit luxury hampers crafted for family celebrations and corporate gifting.',
  },
];

const TONE_OPTIONS: Array<{ id: 'royal' | 'warm' | 'urgent' | 'concise'; label: string }> = [
  { id: 'royal', label: 'Royal Heritage' },
  { id: 'warm', label: 'Warm' },
  { id: 'urgent', label: 'Polite Reminder' },
  { id: 'concise', label: 'Concise' },
];

export default function AdminEmailAiAssistant({
  mode,
  segment,
  recipientName,
  onDraftReady,
}: AdminEmailAiAssistantProps) {
  const [prompt, setPrompt] = useState('');
  const [tone, setTone] = useState<'royal' | 'warm' | 'urgent' | 'concise'>('royal');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [lastModel, setLastModel] = useState('');

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (cleanPrompt.length < 3) {
      setError('Please describe the email you want the AI to draft.');
      return;
    }

    setGenerating(true);
    setError('');
    try {
      const res = await apiRequest<AdminAiEmailDraftResult>('/api/admin/emails/ai-draft', {
        method: 'POST',
        body: {
          prompt: cleanPrompt,
          mode,
          tone,
          ...(segment ? { segment } : {}),
          ...(recipientName ? { recipientName } : {}),
        },
      });
      setLastModel(res.model || 'thinkingmachines/inkling-2-mini');
      onDraftReady(res);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to draft email right now. Please try again.'
      );
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="p-3.5 rounded-2xl bg-[#FAF3E3]/75 border border-[#E8D5A7] space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[#183D32]">
          <Sparkles className="w-3.5 h-3.5 text-[#C8A96B]" />
          <span>AI Email Draft Assistant</span>
        </div>
        <span className="text-[10px] font-medium text-[#8F6C2B] bg-white/80 px-2 py-0.5 rounded-full border border-[#E8D5A7]">
          {lastModel ? `Drafted with ${lastModel}` : 'Write prompt -> Auto-fill email'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {QUICK_PROMPTS.map(qp => (
          <button
            key={qp.label}
            type="button"
            onClick={() => {
              setPrompt(qp.prompt);
              setError('');
            }}
            className="px-2.5 py-1 rounded-full bg-white hover:bg-[#183D32] hover:text-white text-[#5C6058] border border-[#E8D5A7] text-[10px] font-semibold cursor-pointer transition-colors"
          >
            + {qp.label}
          </button>
        ))}
      </div>

      <textarea
        rows={2}
        value={prompt}
        onChange={e => {
          setPrompt(e.target.value);
          if (error) setError('');
        }}
        placeholder="Describe your email (e.g. Payment reminder for pending orders, fresh Kashmiri Kesar arrival update, shipping delay apology...)"
        className="w-full px-3 py-2 rounded-xl bg-white border border-[#E8D5A7] text-xs text-[#252923] focus:outline-none focus:border-[#183D32]"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {TONE_OPTIONS.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTone(t.id)}
              className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border cursor-pointer transition ${
                tone === t.id
                  ? 'bg-[#183D32] text-white border-[#183D32]'
                  : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={generating || prompt.trim().length < 3}
          onClick={() => void handleGenerate()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50 transition"
        >
          {generating ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C8A96B]" />
              <span>Drafting Email...</span>
            </>
          ) : (
            <>
              <Wand2 className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Draft with AI</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
          {error}
        </div>
      )}
    </div>
  );
}
