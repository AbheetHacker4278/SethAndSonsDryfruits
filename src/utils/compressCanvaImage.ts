import Compressor from 'compressorjs';

/** Hard ceiling matching user requirement ("keep image under 1.5mb" / < 1,500,000 bytes). */
export const MAX_CANVA_COMPRESSED_BYTES = 1_500_000;

/** Target slightly below 1.5 MB to guarantee decimal & base64 safety margins. */
const TARGET_CANVA_BYTES = 1_450_000;

export interface CompressedCanvaImageResult {
  dataUrl: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
  width: number | null;
  height: number | null;
  wasCompressed: boolean;
}

export type CompressorRunner = (
  input: File | Blob,
  options: Compressor.Options
) => Promise<File | Blob>;

function defaultCompressorRunner(input: File | Blob, options: Compressor.Options): Promise<File | Blob> {
  return new Promise((resolve, reject) => {
    new Compressor(input, {
      ...options,
      success(result) {
        resolve(result);
      },
      error(err) {
        reject(err);
      },
    });
  });
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string; bytes: number } {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Invalid Canva image data URL.');
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const binary = atob(match[2].replace(/\s+/g, ''));
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return {
    blob: new Blob([bytes], { type: mimeType }),
    mimeType,
    bytes: len,
  };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed converting compressed image to data URL.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed reading compressed image blob.'));
    reader.readAsDataURL(blob);
  });
}

async function readImageDimensions(blob: Blob): Promise<{ width: number | null; height: number | null }> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return { width: null, height: null };
  }
  return new Promise(resolve => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve({
        width: Number.isFinite(img.naturalWidth) && img.naturalWidth > 0 ? img.naturalWidth : null,
        height: Number.isFinite(img.naturalHeight) && img.naturalHeight > 0 ? img.naturalHeight : null,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve({ width: null, height: null });
    };
    img.src = objUrl;
  });
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

interface CompressionPass {
  mimeType: 'image/webp' | 'image/jpeg';
  quality: number;
  maxWidth: number;
  maxHeight: number;
}

const COMPRESSION_PASSES: CompressionPass[] = [
  { mimeType: 'image/webp', quality: 0.88, maxWidth: 1600, maxHeight: 1600 },
  { mimeType: 'image/webp', quality: 0.78, maxWidth: 1400, maxHeight: 1400 },
  { mimeType: 'image/jpeg', quality: 0.82, maxWidth: 1400, maxHeight: 1400 },
  { mimeType: 'image/jpeg', quality: 0.70, maxWidth: 1200, maxHeight: 1200 },
  { mimeType: 'image/jpeg', quality: 0.56, maxWidth: 1024, maxHeight: 1024 },
  { mimeType: 'image/jpeg', quality: 0.42, maxWidth: 840, maxHeight: 840 },
  { mimeType: 'image/jpeg', quality: 0.32, maxWidth: 680, maxHeight: 680 },
];

/**
 * Automatically compresses a Canva-generated image using fengyuanchen/compressorjs
 * with progressive WebP/JPEG quality and dimension passes until strictly under 1.5 MB.
 */
export async function compressCanvaImageDataUrl(
  inputDataUrl: string,
  opts?: {
    maxBytes?: number;
    runner?: CompressorRunner;
    blobReader?: (blob: Blob) => Promise<string>;
  }
): Promise<CompressedCanvaImageResult> {
  const maxBytes = Math.min(MAX_CANVA_COMPRESSED_BYTES, opts?.maxBytes ?? TARGET_CANVA_BYTES);
  const runCompressor = opts?.runner || defaultCompressorRunner;
  const toDataUrl = opts?.blobReader || blobToDataUrl;

  const { blob: sourceBlob, mimeType: sourceMime, bytes: originalBytes } = dataUrlToBlob(inputDataUrl);
  const sourceExt = sourceMime.includes('png') ? 'png' : sourceMime.includes('webp') ? 'webp' : 'jpg';
  const sourceFile =
    typeof File !== 'undefined'
      ? new File([sourceBlob], `canva-generated.${sourceExt}`, { type: sourceMime })
      : sourceBlob;

  let bestOutput: File | Blob | null = null;

  for (const pass of COMPRESSION_PASSES) {
    const candidate = await runCompressor(sourceFile, {
      strict: false,
      checkOrientation: false,
      retainExif: false,
      convertSize: 0,
      mimeType: pass.mimeType,
      quality: pass.quality,
      maxWidth: pass.maxWidth,
      maxHeight: pass.maxHeight,
    });

    if (!bestOutput || candidate.size < bestOutput.size) {
      bestOutput = candidate;
    }
    if (candidate.size <= maxBytes) {
      bestOutput = candidate;
      break;
    }
  }

  if (!bestOutput || bestOutput.size >= MAX_CANVA_COMPRESSED_BYTES) {
    throw new Error(
      `Compressed image is still ${formatBytesCompact(bestOutput?.size || originalBytes)} (must be under 1.5 MB). Try a lower-detail prompt or upload a smaller source photo.`
    );
  }

  const finalBlob = bestOutput.size < originalBytes || originalBytes >= MAX_CANVA_COMPRESSED_BYTES
    ? bestOutput
    : sourceBlob;

  const [compressedDataUrl, dims] = await Promise.all([
    toDataUrl(finalBlob),
    readImageDimensions(finalBlob),
  ]);

  const compressedBytes = finalBlob.size;
  const savedPercent =
    originalBytes > 0 && compressedBytes < originalBytes
      ? Math.max(1, Math.round(((originalBytes - compressedBytes) / originalBytes) * 100))
      : 0;

  return {
    dataUrl: compressedDataUrl,
    mimeType: finalBlob.type || 'image/webp',
    originalBytes,
    compressedBytes,
    savedPercent,
    width: dims.width,
    height: dims.height,
    wasCompressed: compressedBytes < originalBytes || finalBlob !== sourceBlob,
  };
}
