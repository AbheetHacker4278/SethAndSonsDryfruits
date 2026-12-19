import Compressor from 'compressorjs';
import { formatBytesCompact, type CompressorRunner } from './compressCanvaImage';

/** Hard ceiling for email image attachments ("under 1mb" / < 1,000,000 bytes). */
export const MAX_EMAIL_IMAGE_BYTES = 1_000_000;

/** Target slightly below 1 MB for decimal & encoding safety margins. */
const TARGET_EMAIL_IMAGE_BYTES = 950_000;

/** Max raw source image accepted on the client before automatic compression (25 MB). */
export const MAX_EMAIL_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;

export interface CompressedEmailImageResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
  wasCompressed: boolean;
}

function defaultEmailCompressorRunner(input: File | Blob, options: Compressor.Options): Promise<File | Blob> {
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

interface EmailCompressionPass {
  mimeType: 'image/jpeg';
  quality: number;
  maxWidth: number;
  maxHeight: number;
}

/**
 * Progressive JPEG passes for maximum email-client compatibility
 * (Gmail, Outlook, Apple Mail) while reducing images strictly under 1 MB.
 */
const EMAIL_COMPRESSION_PASSES: EmailCompressionPass[] = [
  { mimeType: 'image/jpeg', quality: 0.86, maxWidth: 1600, maxHeight: 1600 },
  { mimeType: 'image/jpeg', quality: 0.78, maxWidth: 1400, maxHeight: 1400 },
  { mimeType: 'image/jpeg', quality: 0.68, maxWidth: 1200, maxHeight: 1200 },
  { mimeType: 'image/jpeg', quality: 0.56, maxWidth: 1024, maxHeight: 1024 },
  { mimeType: 'image/jpeg', quality: 0.44, maxWidth: 840, maxHeight: 840 },
  { mimeType: 'image/jpeg', quality: 0.34, maxWidth: 680, maxHeight: 680 },
  { mimeType: 'image/jpeg', quality: 0.25, maxWidth: 520, maxHeight: 520 },
];

export function isRasterEmailImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').toLowerCase();
  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/webp' ||
    mime === 'image/gif'
  ) {
    return true;
  }
  return /\.(png|jpe?g|webp|gif)$/i.test(file.name || '');
}

function replaceExtensionWithJpg(filename: string): string {
  const clean = (filename || 'email-image').trim();
  const dotIdx = clean.lastIndexOf('.');
  const base = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  return `${base || 'email-image'}.jpg`;
}

/**
 * Automatically reduces email image attachments to strictly under 1 MB using compressorjs.
 * - Non-image documents (PDF, Word, Excel, CSV, TXT, PPT, ZIP) pass through untouched.
 * - Images already strictly under 1 MB pass through untouched to preserve original sharpness
 *   (including animated GIFs).
 * - Images >= 1 MB are progressively compressed to JPEG until strictly under 1 MB.
 */
export async function compressEmailImageFile(
  file: File,
  opts?: {
    maxBytes?: number;
    runner?: CompressorRunner;
  }
): Promise<CompressedEmailImageResult> {
  const originalBytes = file.size;

  if (!isRasterEmailImageFile(file) || originalBytes < MAX_EMAIL_IMAGE_BYTES) {
    return {
      file,
      originalBytes,
      compressedBytes: originalBytes,
      savedPercent: 0,
      wasCompressed: false,
    };
  }

  const targetBytes = Math.min(MAX_EMAIL_IMAGE_BYTES - 1, opts?.maxBytes ?? TARGET_EMAIL_IMAGE_BYTES);
  const runCompressor = opts?.runner || defaultEmailCompressorRunner;

  let bestOutput: File | Blob | null = null;

  for (const pass of EMAIL_COMPRESSION_PASSES) {
    const candidate = await runCompressor(file, {
      strict: false,
      checkOrientation: true,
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
    if (candidate.size <= targetBytes) {
      bestOutput = candidate;
      break;
    }
  }

  if (!bestOutput || bestOutput.size >= MAX_EMAIL_IMAGE_BYTES) {
    throw new Error(
      `Could not compress "${file.name}" under 1 MB (smallest size was ${formatBytesCompact(bestOutput?.size || originalBytes)}). Try cropping or choosing a smaller image.`
    );
  }

  const outputMime = bestOutput.type || 'image/jpeg';
  const outputName = outputMime === 'image/jpeg' ? replaceExtensionWithJpg(file.name) : file.name;
  const compressedFile =
    bestOutput instanceof File && bestOutput.name === outputName && bestOutput.type === outputMime
      ? bestOutput
      : new File([bestOutput], outputName, {
          type: outputMime,
          lastModified: Date.now(),
        });

  const compressedBytes = compressedFile.size;
  const savedPercent =
    originalBytes > 0 && compressedBytes < originalBytes
      ? Math.max(1, Math.round(((originalBytes - compressedBytes) / originalBytes) * 100))
      : 0;

  return {
    file: compressedFile,
    originalBytes,
    compressedBytes,
    savedPercent,
    wasCompressed: true,
  };
}
