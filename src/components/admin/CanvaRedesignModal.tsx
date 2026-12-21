import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Layers,
  Link2,
  RefreshCw,
  Save,
  Sparkles,
  Unplug,
  Upload,
  Wand2,
} from 'lucide-react';
import { apiRequest, ApiError, apiUpload } from '../../services/api';
import {
  blobToDataUrl,
  compressCanvaImageDataUrl,
  dataUrlToBlob,
  formatBytesCompact,
  MAX_CANVA_COMPRESSED_BYTES,
  type CompressedCanvaImageResult,
} from '../../utils/compressCanvaImage';
import { AdminModal } from './AdminUI';

export interface CanvaStatusState {
  configured: boolean;
  connected: boolean;
  redirectUri: string;
  scope: string | null;
  connectedAt: string | null;
  expiresAt: string | null;
  requiredEnvVars: string[];
}

export interface CanvaGeneratedPreview {
  canvaImageUrl: string;
  previewDataUrl: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  canvaAssetId: string | null;
  sourceAssetId: string;
  prompt: string;
  aspectRatio: 'square' | 'landscape' | 'portrait';
  compression?: CompressedCanvaImageResult;
}

interface CanvaRedesignModalProps {
  open: boolean;
  onClose: () => void;
  productId?: string | null;
  productName?: string;
  existingImageUrl: string;
  onSaved: (payload: { imageUrl: string; product?: any }) => Promise<void> | void;
}

const LUXURY_PROMPT_PRESETS = [
  {
    label: 'Brass Bowl Studio',
    prompt:
      'Place this exact dry-fruit product inside a hand-hammered antique brass bowl resting on warm cream travertine stone, surrounded by subtle saffron threads and golden morning studio lighting, sharp luxury food photography.',
  },
  {
    label: 'Alabaster & Heritage Gold',
    prompt:
      'Keep the exact product texture and color natural, studio macro food photograph on matte alabaster marble surface with soft natural shadows, warm champagne rim lighting, clean minimalist royal presentation.',
  },
  {
    label: 'Kashmir Botanical',
    prompt:
      'Editorial product photography preserving the exact dry fruit kernels from the source photo in a dark walnut wooden tray accented with purple Kashmiri crocus petals and deodar pine sprigs on soft ivory background.',
  },
  {
    label: 'Clean E-Commerce White',
    prompt:
      'Studio product packshot keeping the exact product kernels and details sharp and authentic on pure soft off-white porcelain backdrop with balanced natural daylight shadows.',
  },
];

export default function CanvaRedesignModal({
  open,
  onClose,
  productId,
  productName,
  existingImageUrl,
  onSaved,
}: CanvaRedesignModalProps) {
  const [status, setStatus] = useState<CanvaStatusState | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [activeMode, setActiveMode] = useState<'canva' | 'direct'>('canva');

  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'square' | 'landscape' | 'portrait'>('square');
  const [uploadedSourceFile, setUploadedSourceFile] = useState<File | null>(null);
  const [uploadedSourcePreview, setUploadedSourcePreview] = useState<string | null>(null);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);

  const [directFileName, setDirectFileName] = useState<string | null>(null);
  const [directPreview, setDirectPreview] = useState<{
    previewDataUrl: string;
    mimeType: string;
    width: number | null;
    height: number | null;
    compression: CompressedCanvaImageResult;
  } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generated, setGenerated] = useState<CanvaGeneratedPreview | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCanvaStatus = async () => {
    setStatusLoading(true);
    try {
      const res = await apiRequest<CanvaStatusState>('/api/admin/canva/status');
      setStatus(res);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to check Canva connection status.');
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setActiveMode('canva');
    setErrorMsg(null);
    setGenerated(null);
    setDirectPreview(null);
    setDirectFileName(null);
    setCompressing(false);
    setUploadedSourceFile(null);
    setReferenceFile(null);
    setPrompt(
      productName
        ? `Luxury editorial food photography of ${productName}, keeping the exact kernels natural inside a warm artisanal brass or ceramic bowl on soft cream stone with natural studio lighting.`
        : ''
    );
    void loadCanvaStatus();
  }, [open, productId, productName, existingImageUrl]);

  useEffect(() => {
    if (!uploadedSourceFile) {
      setUploadedSourcePreview(null);
      return;
    }
    const objUrl = URL.createObjectURL(uploadedSourceFile);
    setUploadedSourcePreview(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [uploadedSourceFile]);

  useEffect(() => {
    if (!referenceFile) {
      setReferencePreview(null);
      return;
    }
    const objUrl = URL.createObjectURL(referenceFile);
    setReferencePreview(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [referenceFile]);

  const handleConnectCanva = async () => {
    setConnecting(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ authorizeUrl: string }>('/api/admin/canva/connect-url', {
        method: 'POST',
        body: {
          returnOrigin: typeof window !== 'undefined' ? window.location.origin : '',
          returnPath: '/admin/products',
        },
      });
      if (res.authorizeUrl) {
        window.location.href = res.authorizeUrl;
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to initiate Canva OAuth login.');
      setConnecting(false);
    }
  };

  const handleDisconnectCanva = async () => {
    setDisconnecting(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/admin/canva/disconnect', { method: 'POST' });
      await loadCanvaStatus();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not disconnect Canva account.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSourceFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedSourceFile(file);
    e.target.value = '';
  };

  const handleReferenceFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReferenceFile(file);
    e.target.value = '';
  };

  const handleDirectImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Please choose a PNG, JPEG, or WebP product image.');
      return;
    }

    setErrorMsg(null);
    setDirectPreview(null);
    setDirectFileName(file.name);
    setCompressing(true);
    try {
      const rawDataUrl = await blobToDataUrl(file);
      const compressed = await compressCanvaImageDataUrl(rawDataUrl);
      setDirectPreview({
        previewDataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        width: compressed.width,
        height: compressed.height,
        compression: compressed,
      });
    } catch (err) {
      setDirectFileName(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not process the selected image. Please try another photo.'
      );
    } finally {
      setCompressing(false);
    }
  };

  const handleGenerateRedesign = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      setErrorMsg('Please enter a redesign prompt before generating.');
      return;
    }
    setGenerating(true);
    setCompressing(false);
    setGenerated(null);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      fd.append('prompt', prompt.trim());
      fd.append('aspectRatio', aspectRatio);
      if (productId) fd.append('productId', productId);
      if (!uploadedSourceFile && existingImageUrl) {
        fd.append('sourceImageUrl', existingImageUrl);
      }
      if (uploadedSourceFile) {
        fd.append('image', uploadedSourceFile);
      }
      if (referenceFile) {
        fd.append('referenceImage', referenceFile);
      }

      const res = await apiUpload<CanvaGeneratedPreview>('/api/admin/canva/redesign', fd);
      setGenerating(false);
      setCompressing(true);

      const compressed = await compressCanvaImageDataUrl(res.previewDataUrl);
      setGenerated({
        ...res,
        previewDataUrl: compressed.dataUrl,
        mimeType: compressed.mimeType,
        width: compressed.width ?? res.width,
        height: compressed.height ?? res.height,
        compression: compressed,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : 'Canva image redesign failed. Please verify your Canva connection and retry.'
      );
    } finally {
      setGenerating(false);
      setCompressing(false);
    }
  };

  const handleSaveNewImage = async () => {
    if (compressing) return;

    if (activeMode === 'direct') {
      if (!directPreview) return;
      if (directPreview.compression.compressedBytes >= MAX_CANVA_COMPRESSED_BYTES) {
        setErrorMsg('Compressed image must remain strictly under 1.5 MB before saving.');
        return;
      }
      setSaving(true);
      setErrorMsg(null);
      try {
        const { blob, mimeType } = dataUrlToBlob(directPreview.previewDataUrl);
        const ext = mimeType.includes('png') ? 'png' : mimeType.includes('jpeg') ? 'jpg' : 'webp';
        const baseName = (directFileName || productName || 'product-image')
          .replace(/\.[^.]+$/, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '-')
          .slice(0, 60) || 'product-image';
        const uploadFile = new File([blob], `${baseName}.${ext}`, { type: mimeType });
        const fd = new FormData();
        fd.append('image', uploadFile);

        if (productId) {
          const res = await apiUpload<{ imageUrl: string; product: any }>(
            `/api/admin/erp/products/${encodeURIComponent(productId)}/upload-image`,
            fd
          );
          await onSaved({ imageUrl: res.imageUrl, product: res.product });
        } else {
          const res = await apiUpload<{ imageUrl: string }>('/api/admin/products/upload-image', fd);
          await onSaved({ imageUrl: res.imageUrl });
        }
        onClose();
      } catch (err) {
        setErrorMsg(
          err instanceof ApiError
            ? err.message
            : 'Could not upload product image. Please try again.'
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!generated) return;
    const compressedDataUrl = generated.compression?.dataUrl || generated.previewDataUrl;
    if (
      generated.compression &&
      generated.compression.compressedBytes >= MAX_CANVA_COMPRESSED_BYTES
    ) {
      setErrorMsg('Compressed image must remain strictly under 1.5 MB before saving.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      if (productId) {
        const res = await apiRequest<{ imageUrl: string; product: any }>(
          `/api/admin/erp/products/${encodeURIComponent(productId)}/canva-save`,
          {
            method: 'POST',
            body: {
              imageDataUrl: compressedDataUrl,
              prompt: generated.prompt,
              canvaAssetId: generated.canvaAssetId,
            },
          }
        );
        await onSaved({ imageUrl: res.imageUrl, product: res.product });
      } else {
        const res = await apiRequest<{ imageUrl: string }>('/api/admin/canva/persist-preview', {
          method: 'POST',
          body: {
            imageDataUrl: compressedDataUrl,
            prompt: generated.prompt,
            canvaAssetId: generated.canvaAssetId,
          },
        });
        await onSaved({ imageUrl: res.imageUrl });
      }
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError
          ? err.message
          : 'Could not save redesigned Canva image. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const activeSourcePreview = activeMode === 'direct' ? existingImageUrl : uploadedSourcePreview || existingImageUrl;
  const activePreview = activeMode === 'direct' ? directPreview : generated;
  const canSaveActive = activeMode === 'direct' ? Boolean(directPreview) : Boolean(generated);

  return (
    <AdminModal
      open={open}
      onClose={onClose}
      title={activeMode === 'direct' ? 'Upload Product Image' : 'Redesign Product Image with Canva'}
      subtitle={
        productName
          ? `${activeMode === 'direct' ? 'Direct Upload Studio' : 'Canva AI Craft Studio'} • ${productName}`
          : 'Directly upload a product photo or redesign it with Canva.'
      }
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4 text-xs">
        {/* Mode Switcher: Direct Upload vs Canva Redesign */}
        <div className="flex items-center gap-2 p-1 rounded-2xl bg-[#F4F1EA] border border-[#E9E4D9]">
          <button
            type="button"
            onClick={() => {
              setActiveMode('direct');
              setErrorMsg(null);
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl font-semibold text-xs cursor-pointer transition-colors ${
              activeMode === 'direct'
                ? 'bg-[#183D32] text-white shadow-xs'
                : 'text-[#5C6058] hover:text-[#183D32]'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Direct Upload (No Canva)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveMode('canva');
              setErrorMsg(null);
            }}
            className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl font-semibold text-xs cursor-pointer transition-colors ${
              activeMode === 'canva'
                ? 'bg-[#183D32] text-white shadow-xs'
                : 'text-[#5C6058] hover:text-[#183D32]'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Redesign with Canva</span>
          </button>
        </div>

        {/* Canva Connection Status Bar (only shown in Canva tab) */}
        {activeMode === 'canva' && (
        <div className="p-3.5 rounded-2xl bg-[#F8F6F0] border border-[#E9E4D9] flex flex-wrap items-center justify-between gap-3">
          {statusLoading ? (
            <span className="text-[#5C6058] flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#183D32]" />
              Checking Canva Connect status...
            </span>
          ) : !status?.configured ? (
            <div className="space-y-1.5 w-full">
              <div className="flex items-center gap-2 font-semibold text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Canva Connect API Credentials Required</span>
              </div>
              <p className="text-[11px] text-[#5C6058] leading-relaxed">
                Add <code className="px-1.5 py-0.5 rounded bg-white border border-[#E9E4D9]">CANVA_CLIENT_ID</code>,{' '}
                <code className="px-1.5 py-0.5 rounded bg-white border border-[#E9E4D9]">CANVA_CLIENT_SECRET</code>, and
                register this Redirect URI in your{' '}
                <a
                  href="https://www.canva.dev/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#183D32] font-semibold underline inline-flex items-center gap-0.5"
                >
                  Canva Developer Portal <ExternalLink className="w-3 h-3" />
                </a>
                :
              </p>
              <div className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] font-mono text-[11px] text-[#183D32] select-all">
                {status?.redirectUri || 'http://127.0.0.1:8000/api/admin/canva/callback'}
              </div>
            </div>
          ) : status.connected ? (
            <>
              <div className="flex items-center gap-2 text-emerald-900 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Canva Account Connected</span>
                {status.scope && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800">
                    {status.scope}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleDisconnectCanva}
                disabled={disconnecting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#FCECEB] text-[#8F352B] border border-[#E9E4D9] font-semibold cursor-pointer disabled:opacity-50"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>{disconnecting ? 'Disconnecting...' : 'Disconnect Canva'}</span>
              </button>
            </>
          ) : (
            <>
              <div className="space-y-0.5">
                <div className="font-semibold text-[#183D32] flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-[#C8A96B]" />
                  <span>Connect Your Canva Account</span>
                </div>
                <p className="text-[11px] text-[#5C6058]">
                  Authorize Canva once with PKCE (`asset:read asset:write`) to upload and redesign product photos.
                </p>
              </div>
              <button
                type="button"
                onClick={handleConnectCanva}
                disabled={connecting}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer shadow-xs disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>{connecting ? 'Redirecting to Canva...' : 'Connect Canva Account'}</span>
              </button>
            </>
          )}
        </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-[#FCECEB] border border-[#F2C3BE] text-[#9B372D] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleGenerateRedesign} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Direct Upload OR Canva Prompt Controls */}
          {activeMode === 'direct' ? (
            <div className="lg:col-span-7 space-y-4">
              <div className="p-5 rounded-2xl bg-[#FDFBF7] border border-[#E9E4D9] space-y-4">
                <div className="space-y-1">
                  <h3 className="font-semibold text-sm text-[#183D32]">
                    Upload Your Own Product Photo
                  </h3>
                  <p className="text-[11px] text-[#5C6058] leading-relaxed">
                    Skip Canva and directly upload a finished PNG, JPEG, or WebP photo. It is automatically compressed under <strong>1.5 MB</strong>, saved permanently to cloud storage, and persists across future deployments.
                  </p>
                </div>

                <label className="flex flex-col items-center justify-center gap-2.5 px-5 py-9 rounded-2xl border-2 border-dashed border-[#C8A96B]/80 bg-[#F8F6F0] hover:bg-[#F3EFE6] text-center cursor-pointer transition-colors">
                  <span className="w-11 h-11 rounded-2xl bg-white border border-[#E9E4D9] flex items-center justify-center shadow-2xs">
                    {compressing ? (
                      <RefreshCw className="w-5 h-5 animate-spin text-[#183D32]" />
                    ) : (
                      <Upload className="w-5 h-5 text-[#183D32]" />
                    )}
                  </span>
                  <div className="space-y-0.5">
                    <div className="font-semibold text-[#183D32] text-xs">
                      {compressing
                        ? 'Auto-compressing image under 1.5 MB...'
                        : directFileName
                        ? `Selected: ${directFileName} (click to replace)`
                        : 'Click to Choose Product Image'}
                    </div>
                    <div className="text-[11px] text-[#70746B]">
                      PNG, JPEG, or WebP • Automatically optimized for storefront speed
                    </div>
                  </div>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={compressing || saving}
                    className="hidden"
                    onChange={e => void handleDirectImageSelect(e)}
                  />
                </label>

                {directPreview && !compressing && (
                  <div className="p-3 rounded-xl bg-[#E7F3EE]/70 border border-[#B7DEC9] flex items-center justify-between gap-2 text-[11px] text-[#183D32]">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <CheckCircle2 className="w-4 h-4 text-[#245746] shrink-0" />
                      Ready to publish to storefront
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectPreview(null);
                        setDirectFileName(null);
                      }}
                      className="text-[#8F352B] font-semibold hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
          <div className="lg:col-span-7 space-y-4">
            {/* Source Image Selector / Upload */}
            <div className="p-3.5 rounded-2xl bg-[#FDFBF7] border border-[#E9E4D9] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#183D32]">
                  1. Base Image (Existing Product Photo or Custom Upload)
                </span>
                {uploadedSourceFile && (
                  <button
                    type="button"
                    onClick={() => setUploadedSourceFile(null)}
                    className="text-[11px] text-[#8F352B] hover:underline cursor-pointer"
                  >
                    Use existing product image
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32] font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#245746]" />
                  <span>{uploadedSourceFile ? `Uploaded: ${uploadedSourceFile.name}` : 'Upload Different Base Photo'}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleSourceFileSelect} />
                </label>

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-[#F8F6F0] border border-[#E9E4D9] text-[#5C6058] font-medium cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>{referenceFile ? `Style Ref: ${referenceFile.name}` : '+ Optional Style Reference'}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleReferenceFileSelect} />
                </label>
                {referencePreview && (
                  <img
                    src={referencePreview}
                    alt="Style reference"
                    className="w-9 h-9 rounded-lg object-cover border border-[#E9E4D9]"
                  />
                )}
              </div>
            </div>

            {/* Prompt Input + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-[#183D32]">2. Redesign Prompt *</label>
                <span className="text-[10px] text-[#70746B]">Model: Canva Craft (`craft_v1_2k`)</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {LUXURY_PROMPT_PRESETS.map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setPrompt(preset.prompt)}
                    className="px-2.5 py-1 rounded-full bg-[#F4F1EA] hover:bg-[#E7E1D3] border border-[#E4DFD5] text-[#183D32] font-medium text-[11px] cursor-pointer transition-colors"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                required
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                placeholder="Describe how Canva should redesign the background, bowl, lighting, or presentation while preserving your product..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs leading-relaxed focus:outline-none focus:border-[#183D32]"
              />
            </div>

            {/* Aspect Ratio Selector & Generate Button */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#5C6058] mr-1 flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5" /> Aspect:
                </span>
                {(['square', 'landscape', 'portrait'] as const).map(ratio => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold capitalize border cursor-pointer transition-colors ${
                      aspectRatio === ratio
                        ? 'bg-[#183D32] text-white border-[#183D32]'
                        : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={generating || compressing || !status?.connected}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer shadow-sm disabled:opacity-50"
              >
                {generating ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C8A96B]" />
                    <span>Redesigning with Canva...</span>
                  </>
                ) : compressing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C8A96B]" />
                    <span>Compressing (&lt; 1.5 MB)...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                    <span>{generated ? 'Regenerate with Canva' : 'Generate Redesign with Canva'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
          )}

          {/* Right: Before vs New Preview & Save Action */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-3 p-4 rounded-2xl bg-[#F8F6F0] border border-[#E9E4D9]">
            <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#70746B] mb-1">
                  Source Image
                </div>
                <div className="aspect-video lg:aspect-[16/10] w-full rounded-xl overflow-hidden bg-white border border-[#E9E4D9] flex items-center justify-center">
                  {activeSourcePreview ? (
                    <img
                      src={activeSourcePreview}
                      alt="Source product"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[11px] text-[#888B83]">No source image</span>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#183D32]">
                    {activeMode === 'direct' ? 'New Uploaded Image Preview' : 'New Canva Redesign Preview'}
                  </span>
                  {activePreview?.width && activePreview?.height && (
                    <span className="text-[10px] font-mono text-[#70746B]">
                      {activePreview.width}×{activePreview.height}
                    </span>
                  )}
                </div>
                <div className="aspect-square w-full rounded-xl overflow-hidden bg-white border-2 border-dashed border-[#C8A96B]/60 flex items-center justify-center">
                  {generating ? (
                    <div className="text-center px-4 space-y-2">
                      <RefreshCw className="w-6 h-6 animate-spin text-[#183D32] mx-auto" />
                      <p className="text-[11px] text-[#5C6058]">
                        Uploading source photo &amp; running Canva Craft AI...
                      </p>
                    </div>
                  ) : compressing ? (
                    <div className="text-center px-4 space-y-2">
                      <RefreshCw className="w-6 h-6 animate-spin text-[#183D32] mx-auto" />
                      <p className="text-[11px] text-[#5C6058]">
                        Auto-compressing under 1.5 MB with Compressor.js...
                      </p>
                    </div>
                  ) : activePreview ? (
                    <img
                      src={activePreview.previewDataUrl}
                      alt={activeMode === 'direct' ? 'Uploaded product preview' : 'Redesigned product preview'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center px-4 space-y-1">
                      {activeMode === 'direct' ? (
                        <Upload className="w-5 h-5 text-[#C8A96B] mx-auto" />
                      ) : (
                        <Sparkles className="w-5 h-5 text-[#C8A96B] mx-auto" />
                      )}
                      <p className="text-[11px] text-[#70746B]">
                        {activeMode === 'direct'
                          ? 'Choose a product photo on the left to preview the compressed image here.'
                          : 'Click "Generate Redesign with Canva" to preview the compressed image here.'}
                      </p>
                    </div>
                  )}
                </div>

                {activePreview?.compression && !compressing && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-white border border-[#B7DEC9] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-[#183D32] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#245746] shrink-0" />
                      <span>
                        Compressed:{' '}
                        {formatBytesCompact(activePreview.compression.compressedBytes)}
                      </span>
                      <span className="text-[10px] font-normal text-[#5C6058]">
                        (from {formatBytesCompact(activePreview.compression.originalBytes)}
                        {activePreview.compression.savedPercent > 0
                          ? `, -${activePreview.compression.savedPercent}%`
                          : ''}
                        )
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E7F3EE] text-[#183D32]">
                      Under 1.5 MB ✓
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E9E4D9]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white hover:bg-[#FAF8F4] text-[#5C6058] font-medium cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={!canSaveActive || compressing || saving}
                onClick={handleSaveNewImage}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer shadow-sm disabled:opacity-40"
              >
                <Save className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>
                  {compressing
                    ? 'Compressing...'
                    : saving
                    ? 'Saving Image...'
                    : productId
                    ? 'Save & Display to Users'
                    : 'Use This New Image'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </AdminModal>
  );
}
