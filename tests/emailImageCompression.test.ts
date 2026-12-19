import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import type { MediaStorageService } from '../server/services/cloudinaryService.ts';
import type { EmailTransport, OutboundEmailPayload } from '../server/services/emailProvider.ts';
import type { CompressorRunner } from '../src/utils/compressCanvaImage.ts';
import {
  compressEmailImageFile,
  MAX_EMAIL_IMAGE_BYTES,
} from '../src/utils/compressEmailImage.ts';

function createFakeSizedFile(name: string, byteCount: number, mimeType: string): File {
  const bytes = new Uint8Array(byteCount);
  bytes.fill(66);
  return new File([bytes], name, { type: mimeType });
}

function createFakeSizedBlob(byteCount: number, mimeType: string): Blob {
  const bytes = new Uint8Array(byteCount);
  bytes.fill(67);
  return new Blob([bytes], { type: mimeType });
}

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => true,
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/asulesh-test/image/upload/v1/${params.folder}/${params.filename}`,
        publicId: `${params.folder}/${params.filename}`,
        format: params.filename.split('.').pop() || 'bin',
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
      return { provider: 'smtp', messageId: `<email-img-${sent.length}@asuleshseth.com>` };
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

describe('Broadcast & Direct Email Image Automatic Compression (< 1 MB)', () => {
  it('leaves images already under 1 MB and non-image PDFs untouched', async () => {
    const smallImg = createFakeSizedFile('logo.png', 240_000, 'image/png');
    const largePdf = createFakeSizedFile('catalog.pdf', 2_400_000, 'application/pdf');

    let called = 0;
    const spyRunner: CompressorRunner = async () => {
      called += 1;
      return createFakeSizedBlob(100_000, 'image/jpeg');
    };

    const smallRes = await compressEmailImageFile(smallImg, { runner: spyRunner });
    expect(smallRes.wasCompressed).toBe(false);
    expect(smallRes.file).toBe(smallImg);
    expect(smallRes.compressedBytes).toBe(240_000);

    const pdfRes = await compressEmailImageFile(largePdf, { runner: spyRunner });
    expect(pdfRes.wasCompressed).toBe(false);
    expect(pdfRes.file).toBe(largePdf);
    expect(pdfRes.compressedBytes).toBe(2_400_000);
    expect(called).toBe(0);
  });

  it('progressively compresses oversized raster images strictly under 1 MB and outputs JPEG', async () => {
    const hugePng = createFakeSizedFile('festive-banner.png', 3_800_000, 'image/png');
    const recordedPasses: Array<{ mimeType?: string; quality?: number; maxWidth?: number }> = [];

    const mockRunner: CompressorRunner = async (_input, options) => {
      recordedPasses.push({
        mimeType: options.mimeType,
        quality: options.quality,
        maxWidth: options.maxWidth,
      });
      if (recordedPasses.length === 1) {
        return createFakeSizedBlob(1_450_000, 'image/jpeg');
      }
      if (recordedPasses.length === 2) {
        return createFakeSizedBlob(1_050_000, 'image/jpeg');
      }
      return createFakeSizedBlob(540_000, 'image/jpeg');
    };

    const result = await compressEmailImageFile(hugePng, { runner: mockRunner });
    expect(recordedPasses).toHaveLength(3);
    expect(recordedPasses.every(p => p.mimeType === 'image/jpeg')).toBe(true);
    expect(result.wasCompressed).toBe(true);
    expect(result.originalBytes).toBe(3_800_000);
    expect(result.compressedBytes).toBe(540_000);
    expect(result.compressedBytes).toBeLessThan(MAX_EMAIL_IMAGE_BYTES);
    expect(result.file.name).toBe('festive-banner.jpg');
    expect(result.file.type).toBe('image/jpeg');
    expect(result.savedPercent).toBeGreaterThan(80);
  });

  it('rejects cleanly when compression cannot bring image below 1 MB', async () => {
    const hugeJpg = createFakeSizedFile('ultra-raw.jpg', 4_500_000, 'image/jpeg');
    const alwaysTooBig: CompressorRunner = async () => createFakeSizedBlob(1_150_000, 'image/jpeg');

    await expect(
      compressEmailImageFile(hugeJpg, { runner: alwaysTooBig })
    ).rejects.toThrow(/under 1 MB/i);
  });

  it('wires compressEmailImageFile into AdminCustomers broadcast and direct email attachment uploader', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/pages/admin/AdminCustomers.tsx'),
      'utf8'
    );
    expect(src).toContain('compressEmailImageFile');
    expect(src).toContain('MAX_EMAIL_IMAGE_BYTES');
    expect(src).toContain('Images auto-compressed < 1 MB');
  });
});

describe('Server Email Attachment Under-1MB Image Guard', () => {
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

  it('rejects raw >= 1 MB images on /upload-attachment while accepting < 1 MB images and >= 1 MB PDFs', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_email_img_guard`,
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

    // Oversized 1.2 MB image rejected
    const oversizedImg = Buffer.alloc(1_200_000, 90);
    const failRes = await agent
      .post('/api/admin/customers/upload-attachment')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('file', oversizedImg, { filename: 'banner.png', contentType: 'image/png' });
    expect(failRes.status).toBe(400);
    expect(failRes.body.code).toBe('EMAIL_IMAGE_TOO_LARGE');

    // Compressed 420 KB JPEG accepted
    const okImg = Buffer.alloc(420_000, 88);
    const okImgRes = await agent
      .post('/api/admin/customers/upload-attachment')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('file', okImg, { filename: 'banner.jpg', contentType: 'image/jpeg' });
    expect(okImgRes.status).toBe(200);
    expect(okImgRes.body.attachment.sizeBytes).toBe(420_000);

    // Non-image 1.5 MB PDF still allowed (up to 10 MB docs limit)
    const okPdf = Buffer.alloc(1_500_000, 37);
    const okPdfRes = await agent
      .post('/api/admin/customers/upload-attachment')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('file', okPdf, { filename: 'price-list.pdf', contentType: 'application/pdf' });
    expect(okPdfRes.status).toBe(200);
    expect(okPdfRes.body.attachment.sizeBytes).toBe(1_500_000);
  }, 30_000);

  it('supports image-only preview, direct email, and mass broadcast without requiring body text', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_email_img_only`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const now = new Date().toISOString();
    await instance.db.models.Customer.create({
      id: 'cust_img_only_1',
      name: 'Meera Kapoor',
      email: 'meera.kapoor@example.com',
      role: 'customer',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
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

    const imgAttachment = {
      filename: 'festive-poster.jpg',
      url: 'https://res.cloudinary.com/asulesh-test/image/upload/v1/broadcast/festive-poster.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 320_000,
    };

    // 1. Reject imageOnly without image
    const noImgPrev = await agent
      .post('/api/admin/customers/preview-email')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ subject: 'Diwali Flyer', message: '', imageOnly: true, attachments: [] });
    expect(noImgPrev.status).toBe(400);

    // 2. Preview imageOnly cleanly without greeting or filename caption
    const prevRes = await agent
      .post('/api/admin/customers/preview-email')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({
        recipientName: 'Meera Kapoor',
        recipientEmail: 'meera.kapoor@example.com',
        subject: 'Diwali Flyer',
        message: '',
        imageOnly: true,
        attachments: [imgAttachment],
      });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.html).toContain(imgAttachment.url);
    expect(prevRes.body.html).not.toContain('Namaste Meera Kapoor');
    expect(prevRes.body.html).not.toContain('>festive-poster.jpg<');

    // 3. Direct image-only email
    const directRes = await agent
      .post('/api/admin/customers/cust_img_only_1/send-email')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({
        subject: 'Diwali Direct Flyer',
        message: '',
        imageOnly: true,
        attachments: [imgAttachment],
      });
    expect(directRes.status).toBe(200);
    const directMail = spyTransport.sent.find(m => m.subject === 'Diwali Direct Flyer');
    expect(directMail).toBeDefined();
    expect(directMail?.html).toContain(imgAttachment.url);
    expect(directMail?.html).not.toContain('Namaste Meera Kapoor');

    // 4. Mass broadcast image-only email
    const massRes = await agent
      .post('/api/admin/customers/mass-email')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({
        segment: 'all',
        subject: 'Diwali Broadcast Flyer',
        message: '',
        imageOnly: true,
        ctaText: 'Shop Now',
        ctaUrl: '/catalog',
        attachments: [imgAttachment],
      });
    expect(massRes.status).toBe(200);
    const massMail = spyTransport.sent.find(m => m.subject === 'Diwali Broadcast Flyer');
    expect(massMail).toBeDefined();
    expect(massMail?.html).toContain(imgAttachment.url);
    expect(massMail?.html).toContain('Shop Now');
    expect(massMail?.html).not.toContain('Namaste Meera Kapoor');

    // 5. Static check that AdminCustomers exposes Image Only toggle
    const src = readFileSync(
      resolve(process.cwd(), 'src/pages/admin/AdminCustomers.tsx'),
      'utf8'
    );
    expect(src).toContain('directImageOnly');
    expect(src).toContain('massImageOnly');
    expect(src).toContain('Image Only');
  }, 30_000);
});
