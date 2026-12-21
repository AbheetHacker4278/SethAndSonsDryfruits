import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import Compressor from 'compressorjs';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import type { MediaStorageService } from '../server/services/cloudinaryService.ts';
import type { EmailTransport, OutboundEmailPayload } from '../server/services/emailProvider.ts';
import {
  compressCanvaImageDataUrl,
  formatBytesCompact,
  MAX_CANVA_COMPRESSED_BYTES,
  type CompressorRunner,
} from '../src/utils/compressCanvaImage.ts';

function createFakeSizedBlob(byteCount: number, mimeType: string): Blob {
  const bytes = new Uint8Array(byteCount);
  bytes.fill(65);
  return new Blob([bytes], { type: mimeType });
}

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => true,
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/asulesh-test/image/upload/v1/${params.folder}/comp_saved.webp`,
        publicId: `${params.folder}/comp_saved`,
        format: 'webp',
        bytes: params.buffer.length,
      };
    },
  };
}

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'smtp', messageId: `<comp-test-${sent.length}@asuleshseth.com>` };
    },
    getSummary() {
      return {
        provider: 'smtp',
        mode: 'test-spy',
        configured: true,
        fromEmail: 'aseth9588@gmail.com',
        hostHint: 'test:587',
        trackingEnabled: false,
      };
    },
  };
}

describe('Canva Image Automatic Compression (< 1.5 MB) with Compressor.js', () => {
  it('installs fengyuanchen/compressorjs and progressively compresses oversized Canva PNGs under 1.5 MB', async () => {
    expect(typeof Compressor).toBe('function');

    // Simulate a 4.2 MB Canva 2K PNG data URL
    const originalFakeBytes = new Uint8Array(4_200_000);
    originalFakeBytes.fill(72);
    const largeDataUrl = `data:image/png;base64,${Buffer.from(originalFakeBytes).toString('base64')}`;

    const recordedPasses: Array<{ mimeType?: string; quality?: number; maxWidth?: number }> = [];

    const mockRunner: CompressorRunner = async (_input, options) => {
      recordedPasses.push({
        mimeType: options.mimeType,
        quality: options.quality,
        maxWidth: options.maxWidth,
      });

      // Pass 1 & 2 stay > 1.5 MB; Pass 3 drops to 820 KB (< 1.5 MB)
      if (recordedPasses.length === 1) {
        return createFakeSizedBlob(2_100_000, 'image/webp');
      }
      if (recordedPasses.length === 2) {
        return createFakeSizedBlob(1_650_000, 'image/webp');
      }
      return createFakeSizedBlob(820_000, options.mimeType || 'image/jpeg');
    };

    const mockBlobReader = async (blob: Blob) => {
      const buf = Buffer.from(await blob.arrayBuffer());
      return `data:${blob.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
    };

    const result = await compressCanvaImageDataUrl(largeDataUrl, {
      runner: mockRunner,
      blobReader: mockBlobReader,
    });

    expect(recordedPasses).toHaveLength(3);
    expect(result.originalBytes).toBe(4_200_000);
    expect(result.compressedBytes).toBe(820_000);
    expect(result.compressedBytes).toBeLessThan(MAX_CANVA_COMPRESSED_BYTES);
    expect(result.savedPercent).toBeGreaterThan(75);
    expect(result.wasCompressed).toBe(true);
    expect(result.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(formatBytesCompact(820_000)).toBe('801 KB');
    expect(formatBytesCompact(4_200_000)).toBe('4.01 MB');
  });

  it('rejects if image remains >= 1.5 MB after all compression passes', async () => {
    const tinySrc = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const alwaysHugeRunner: CompressorRunner = async () => createFakeSizedBlob(1_700_000, 'image/jpeg');

    await expect(
      compressCanvaImageDataUrl(tinySrc, {
        runner: alwaysHugeRunner,
        blobReader: async () => tinySrc,
      })
    ).rejects.toThrow(/under 1\.5 MB/i);
  });

  it('wires automatic Compressor.js compression into CanvaRedesignModal.tsx', () => {
    const utilSrc = readFileSync(
      resolve(process.cwd(), 'src/utils/compressCanvaImage.ts'),
      'utf8'
    );
    const modalSrc = readFileSync(
      resolve(process.cwd(), 'src/components/admin/CanvaRedesignModal.tsx'),
      'utf8'
    );
    expect(utilSrc).toContain("from 'compressorjs'");
    expect(utilSrc).toContain('1_500_000');
    expect(modalSrc).toContain('compressCanvaImageDataUrl');
    expect(modalSrc).toContain('MAX_CANVA_COMPRESSED_BYTES');
    expect(modalSrc).toContain('Under 1.5 MB');
  });
});

describe('Server Canva Save 1.5 MB Limit Guard', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance | null = null;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 60_000);

  afterAll(async () => {
    await mongod?.stop();
  });

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  beforeEach(() => {
    clearRateLimitStore();
  });

  it('rejects uncompressed >1.5 MB dataUrl payloads on /canva-save while accepting <1.5 MB images', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_canva_comp_guard`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const agent = request.agent(instance.app);
    const meRes = await agent.get('/api/auth/me').set('x-portal-scope', 'admin');
    const cookieHeader = Array.isArray(meRes.headers['set-cookie'])
      ? meRes.headers['set-cookie'].find(c => c.includes('as_csrf=')) || ''
      : '';
    const csrfMatch = cookieHeader.match(/as_csrf=([^;]+)/);
    const csrf = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';

    await agent
      .post('/api/auth/admin-otp/request')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ email: 'aseth9588@gmail.com' });
    const otpMail = spyTransport.sent.find(m => m.subject.includes('Admin Portal Login OTP'));
    const otp = otpMail!.text.match(/\b(\d{6})\b/)![1];
    await agent
      .post('/api/auth/admin-otp/verify')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ email: 'aseth9588@gmail.com', otp, rememberMe: true });

    const prodRes = await agent.get('/api/admin/erp/products').set('x-portal-scope', 'admin');
    const targetProd = prodRes.body.products[0];

    // 1.6 MB raw image should be rejected cleanly
    const oversizedBuf = Buffer.alloc(1_600_000, 120);
    const oversizedUrl = `data:image/png;base64,${oversizedBuf.toString('base64')}`;
    const failRes = await agent
      .post(`/api/admin/erp/products/${encodeURIComponent(targetProd.id)}/canva-save`)
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ imageDataUrl: oversizedUrl });
    expect(failRes.status).toBe(400);
    expect(failRes.body.code).toBe('CANVA_IMAGE_TOO_LARGE');

    // 400 KB compressed image succeeds
    const compressedBuf = Buffer.alloc(400_000, 99);
    const compressedUrl = `data:image/webp;base64,${compressedBuf.toString('base64')}`;
    const okRes = await agent
      .post(`/api/admin/erp/products/${encodeURIComponent(targetProd.id)}/canva-save`)
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ imageDataUrl: compressedUrl });
    expect(okRes.status).toBe(200);
    expect(okRes.body.imageUrl).toContain('comp_saved.webp');

    // Direct upload without Canva works & persists directly onto the product
    const directRes = await agent
      .post(`/api/admin/erp/products/${encodeURIComponent(targetProd.id)}/upload-image`)
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('image', compressedBuf, { filename: 'direct-pista.webp', contentType: 'image/webp' });
    expect(directRes.status).toBe(200);
    expect(directRes.body.imageUrl).toContain('comp_saved.webp');
    expect(directRes.body.product.image).toBe(directRes.body.imageUrl);

    const modalSrc = readFileSync(
      resolve(process.cwd(), 'src/components/admin/CanvaRedesignModal.tsx'),
      'utf8'
    );
    expect(modalSrc).toContain('Direct Upload (No Canva)');
    expect(modalSrc).toContain('/upload-image');
  }, 25_000);
});
