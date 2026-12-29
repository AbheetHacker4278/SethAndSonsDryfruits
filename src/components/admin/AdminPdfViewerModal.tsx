import { lazy, Suspense } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, FileText, X } from 'lucide-react';
import { AdminModal } from './AdminUI';
import { getApiBaseUrl, getPortalScope, toApiUrl } from '../../services/api';

const LazyPDFViewer = lazy(() =>
  import('@embedpdf/viewer-react').then((mod) => ({ default: mod.PDFViewer }))
);

export function adminPdfFetch(url: string, init?: RequestInit): Promise<Response> {
  const resolvedUrl = toApiUrl(url);
  const apiBase = getApiBaseUrl();
  const isApiEndpoint =
    url.startsWith('/api/') ||
    resolvedUrl.startsWith('/api/') ||
    (typeof window !== 'undefined' && resolvedUrl.startsWith(`${window.location.origin}/api/`)) ||
    Boolean(apiBase && resolvedUrl.startsWith(`${apiBase}/api/`));

  if (!isApiEndpoint) {
    return fetch(url, init);
  }

  const headers = new Headers(init?.headers || undefined);
  headers.set('X-Portal-Scope', getPortalScope());
  return fetch(resolvedUrl, {
    ...init,
    credentials: 'include',
    headers,
  });
}

export function toAdminMediaUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('https://res.cloudinary.com/')) {
    return `/api/admin/media/proxy?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

export function isLikelyPdfUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    if (url.startsWith('/api/admin/media/proxy')) {
      const u = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
      const inner = u.searchParams.get('url') || '';
      return isLikelyPdfUrl(inner);
    }
  } catch {
    // ignore URL parse error
  }
  const clean = url.split('?')[0].toLowerCase();
  return clean.endsWith('.pdf') || clean.includes('/raw/upload/') || clean.endsWith('/invoice.pdf');
}

const ADMIN_PDF_ENGINE_CONFIG = {
  worker: 'inline' as const,
  encoderWorker: 'inline' as const,
};

function appendDownloadParam(url: string): string {
  return url.includes('download=1') ? url : `${url}${url.includes('?') ? '&' : '?'}download=1`;
}

export function AdminPdfCanvas({
  src,
  className = 'h-[620px] w-full rounded-xl overflow-hidden border border-[#E9E4D9] bg-[#F8F6F0]',
}: {
  src: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <Suspense
        fallback={
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#F8F6F0] text-[#183D32] gap-3">
            <div className="w-8 h-8 rounded-full border-2 border-[#183D32] border-t-transparent animate-spin" />
            <span className="text-xs uppercase tracking-wider font-semibold">Loading Secure Document Engine...</span>
          </div>
        }
      >
        <LazyPDFViewer
          key={src}
          src={src}
          theme="light"
          engine={ADMIN_PDF_ENGINE_CONFIG}
          fetch={adminPdfFetch}
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </Suspense>
    </div>
  );
}

export interface ViewerDocumentEntry {
  url: string;
  label: string;
  subtitle?: string;
}

export function AdminPdfViewerModal({
  open,
  title,
  subtitle,
  src,
  documents,
  activeIndex = 0,
  onSelectIndex,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  src: string | null;
  documents?: ViewerDocumentEntry[];
  activeIndex?: number;
  onSelectIndex?: (index: number) => void;
  onClose: () => void;
}) {
  const hasMultiple = Array.isArray(documents) && documents.length > 1;
  const safeIndex = hasMultiple ? Math.min(Math.max(0, activeIndex), documents!.length - 1) : 0;
  const activeDoc = hasMultiple ? documents![safeIndex] : null;
  const currentRawSrc = activeDoc?.url || src;
  const resolvedSrc = currentRawSrc ? toApiUrl(currentRawSrc) : null;
  const currentSubtitle = activeDoc?.subtitle || activeDoc?.label || subtitle;

  return (
    <AdminModal
      open={open && Boolean(resolvedSrc)}
      title={hasMultiple ? `${title} (${safeIndex + 1} of ${documents!.length})` : title}
      subtitle={currentSubtitle || 'Interactive PDF Viewer (@embedpdf/viewer-react)'}
      onClose={onClose}
      maxWidth="max-w-5xl"
    >
      {resolvedSrc && (
        <div className="space-y-4">
          {hasMultiple && onSelectIndex && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9]">
              <div className="flex flex-wrap items-center gap-1.5">
                {documents!.map((doc, idx) => {
                  const isActive = idx === safeIndex;
                  return (
                    <button
                      key={`${doc.url}-${idx}`}
                      type="button"
                      onClick={() => onSelectIndex(idx)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#183D32] text-white'
                          : 'bg-white text-[#183D32] border border-[#D8D1C3] hover:bg-[#EFECE4]'
                      }`}
                    >
                      <FileText className="w-3 h-3 shrink-0" />
                      <span>
                        {idx + 1}. {doc.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={safeIndex === 0}
                  onClick={() => onSelectIndex(safeIndex - 1)}
                  aria-label="Previous invoice"
                  className="p-1.5 rounded-lg bg-white border border-[#D8D1C3] text-[#183D32] hover:bg-[#EFECE4] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={safeIndex >= documents!.length - 1}
                  onClick={() => onSelectIndex(safeIndex + 1)}
                  aria-label="Next invoice"
                  className="p-1.5 rounded-lg bg-white border border-[#D8D1C3] text-[#183D32] hover:bg-[#EFECE4] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {isLikelyPdfUrl(currentRawSrc) || resolvedSrc.includes('format=pdf') ? (
            <AdminPdfCanvas src={resolvedSrc} />
          ) : (
            <div className="rounded-xl overflow-hidden border border-[#E9E4D9] bg-[#F8F6F0] flex items-center justify-center max-h-[600px]">
              <img src={resolvedSrc} alt={activeDoc?.label || title} className="max-h-[580px] w-auto object-contain" />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="inline-flex items-center gap-1.5 text-xs text-[#888B83]">
              <FileText className="w-4 h-4 text-[#8F6C2B]" />
              <span>Rendered via EmbedPDF inside Admin Portal</span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={appendDownloadParam(resolvedSrc)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold hover:bg-[#245746]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open / Download</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#E9E4D9] text-xs text-[#5C6058] hover:bg-[#F8F6F0] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminModal>
  );
}
