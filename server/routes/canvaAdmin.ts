import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppConfig } from '../config.ts';
import type { MongoDatabase } from '../db/mongo.ts';
import { logAudit, requireAdmin, requirePermission } from '../middleware/security.ts';
import type { MediaStorageService } from '../services/cloudinaryService.ts';
import {
  CanvaAspectRatio,
  CanvaService,
  CanvaServiceError,
  createCanvaService,
} from '../services/canvaService.ts';
import { invalidatePublicCache, parseProductRow } from './public.ts';

const canvaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Please upload PNG, JPEG, or WEBP.'));
    }
  },
});

const connectUrlSchema = z.object({
  returnOrigin: z.string().trim().max(300).optional(),
  returnPath: z.string().trim().max(120).optional(),
});

const saveCanvaProductSchema = z.object({
  imageDataUrl: z.string().trim().max(22_000_000).optional(),
  canvaImageUrl: z.string().trim().max(2048).optional(),
  prompt: z.string().trim().max(2000).optional(),
  canvaAssetId: z.string().trim().max(120).optional().nullable(),
});

function handleCanvaRouteError(res: Response, err: unknown, fallback: string) {
  if (err instanceof CanvaServiceError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  const sc = Number((err as { statusCode?: number })?.statusCode || 500);
  res.status(sc >= 400 && sc < 600 ? sc : 500).json({
    error: err instanceof Error ? err.message : fallback,
  });
}

function getRequestOrigin(req: Request, fallback: string): string {
  const originHeader = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) return originHeader.replace(/\/+$/, '');
  const forwardedHost = (req.headers?.['x-forwarded-host'] || req.headers?.host || '').toString().trim();
  if (forwardedHost) {
    const proto = (req.headers?.['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).toString();
    return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
  }
  return fallback;
}

export function createAdminCanvaRouter(
  db: MongoDatabase,
  config: AppConfig,
  mediaStorage: MediaStorageService,
  injectedCanvaService?: CanvaService
) {
  const router = Router();
  const canvaService = injectedCanvaService || createCanvaService(db, config);

  // Public OAuth callback endpoint: uses cryptographically random PKCE state stored server-side
  // in MongoDB so loopback 127.0.0.1 callbacks succeed cleanly even when Admin runs on localhost.
  router.get('/canva/callback', async (req, res) => {
    const oauthError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    const oauthErrorDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description.trim() : '';
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';

    if (oauthError) {
      const msg = encodeURIComponent(oauthErrorDesc || oauthError || 'Canva authorization was denied.');
      res.redirect(`${config.adminUrl}/admin/products?canva=error&message=${msg}`);
      return;
    }

    try {
      const { returnOrigin, returnPath } = await canvaService.handleOAuthCallback(code, state);
      res.redirect(`${returnOrigin}${returnPath}?canva=connected`);
    } catch (err) {
      const msg = encodeURIComponent(err instanceof Error ? err.message : 'Canva connection failed.');
      res.redirect(`${config.adminUrl}/admin/products?canva=error&message=${msg}`);
    }
  });

  router.get('/canva/status', requireAdmin, requirePermission('products'), async (_req, res) => {
    try {
      const status = await canvaService.getStatus();
      res.json(status);
    } catch (err) {
      handleCanvaRouteError(res, err, 'Could not retrieve Canva connection status.');
    }
  });

  router.post('/canva/connect-url', requireAdmin, requirePermission('products'), async (req, res) => {
    const parsed = connectUrlSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid connect request.' });
      return;
    }
    try {
      const origin = parsed.data.returnOrigin || getRequestOrigin(req, config.adminUrl);
      const session = await canvaService.createAuthorizeSession(
        req.user!.id,
        origin,
        parsed.data.returnPath || '/products'
      );
      res.json(session);
    } catch (err) {
      handleCanvaRouteError(res, err, 'Could not initialize Canva authorization URL.');
    }
  });

  router.post('/canva/disconnect', requireAdmin, requirePermission('products'), async (req, res) => {
    try {
      await canvaService.disconnect();
      await logAudit(db, {
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'canva_disconnected',
        entityType: 'integration',
        entityId: 'canva',
        ipAddress: req.ip,
      });
      res.json({ message: 'Canva account disconnected.' });
    } catch (err) {
      handleCanvaRouteError(res, err, 'Could not disconnect Canva account.');
    }
  });

  router.post(
    '/canva/redesign',
    requireAdmin,
    requirePermission('products'),
    canvaUpload.fields([
      { name: 'image', maxCount: 1 },
      { name: 'referenceImage', maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const primaryFile = filesMap.image?.[0];
        const refFile = filesMap.referenceImage?.[0];

        const productId = typeof req.body?.productId === 'string' ? req.body.productId.trim() : '';
        const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
        const rawAspect = typeof req.body?.aspectRatio === 'string' ? req.body.aspectRatio.trim() : 'square';
        const aspectRatio: CanvaAspectRatio =
          rawAspect === 'landscape' || rawAspect === 'portrait' ? rawAspect : 'square';

        let sourceImageUrl = typeof req.body?.sourceImageUrl === 'string' ? req.body.sourceImageUrl.trim() : '';
        if (!primaryFile && !sourceImageUrl && productId) {
          const prod = await db.models.Product.findOne({ id: productId }).lean();
          if (!prod) {
            res.status(404).json({ error: 'Product not found.' });
            return;
          }
          sourceImageUrl = String(prod.image || '');
        }

        const result = await canvaService.redesignImage({
          prompt,
          aspectRatio,
          uploadedBuffer: primaryFile?.buffer,
          uploadedMimeType: primaryFile?.mimetype,
          uploadedName: primaryFile?.originalname,
          sourceImageUrl,
          referenceBuffer: refFile?.buffer,
          referenceMimeType: refFile?.mimetype,
          referenceName: refFile?.originalname,
        });

        await logAudit(db, {
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          action: 'canva_image_redesigned',
          entityType: 'product',
          entityId: productId || 'unsaved_draft',
          details: {
            aspectRatio: result.aspectRatio,
            sourceAssetId: result.sourceAssetId,
            canvaAssetId: result.canvaAssetId,
          },
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleCanvaRouteError(res, err, 'Canva image redesign failed.');
      }
    }
  );

  const MAX_CANVA_SAVE_BYTES = 1_500_000;

  async function persistCanvaImageToStorage(
    imageDataUrl: string | undefined,
    canvaImageUrl: string | undefined,
    baseName: string
  ): Promise<string> {
    const candidate = (imageDataUrl || '').trim() || (canvaImageUrl || '').trim();
    if (!candidate) {
      throw new CanvaServiceError(400, 'CANVA_PREVIEW_MISSING', 'No generated Canva image provided to save.');
    }
    const { buffer, mimeType } = await canvaService.downloadGeneratedImage(candidate);
    if (imageDataUrl && buffer.length > MAX_CANVA_SAVE_BYTES) {
      throw new CanvaServiceError(
        400,
        'CANVA_IMAGE_TOO_LARGE',
        'Generated Canva image must be compressed under 1.5 MB before applying to a product.'
      );
    }
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'canva_product'}.${ext}`;

    if (mediaStorage.isConfigured()) {
      const uploaded = await mediaStorage.uploadBuffer({
        buffer,
        filename: safeName,
        folder: 'products',
        mimeType,
        resourceType: 'image',
      });
      return uploaded.url;
    }

    // In production without Cloudinary, local container disk is ephemeral across deploys;
    // persist the compressed (<1.5 MB) data URI directly in MongoDB so images survive restarts.
    if (config.isProduction) {
      return `data:${mimeType};base64,${buffer.toString('base64')}`;
    }

    // Fallback when Cloudinary is unconfigured in local dev so Admin preview save still works seamlessly
    const uploadsDir = path.resolve(process.cwd(), 'public/uploads/products');
    fs.mkdirSync(uploadsDir, { recursive: true });
    const localFile = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'product'}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir, localFile), buffer);
    return `/uploads/products/${localFile}`;
  }

  router.post(
    '/canva/persist-preview',
    requireAdmin,
    requirePermission('products'),
    async (req, res) => {
      const parsed = saveCanvaProductSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid save payload.' });
        return;
      }
      try {
        const imageUrl = await persistCanvaImageToStorage(
          parsed.data.imageDataUrl,
          parsed.data.canvaImageUrl,
          'canva_draft'
        );
        await canvaService.recordSavedToStorefront();
        res.json({ imageUrl });
      } catch (err) {
        handleCanvaRouteError(res, err, 'Could not persist redesigned Canva image.');
      }
    }
  );

  router.post(
    '/erp/products/:id/canva-save',
    requireAdmin,
    requirePermission('products'),
    async (req, res) => {
      const parsed = saveCanvaProductSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid save payload.' });
        return;
      }

      const prod = await db.models.Product.findOne({ id: req.params.id }).lean();
      if (!prod) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }

      try {
        const newImageUrl = await persistCanvaImageToStorage(
          parsed.data.imageDataUrl,
          parsed.data.canvaImageUrl,
          prod.sku || prod.id
        );

        const existingGallery = Array.isArray(prod.gallery)
          ? prod.gallery.filter((url: unknown) => typeof url === 'string' && url !== prod.image)
          : [];
        const existingImages = Array.isArray(prod.images)
          ? prod.images.filter((url: unknown) => typeof url === 'string' && url !== prod.image)
          : [];

        const nextImages = [newImageUrl, ...existingImages];
        const nextGallery = [newImageUrl, ...existingGallery];
        const now = new Date().toISOString();

        const updated = await db.models.Product.findOneAndUpdate(
          { id: prod.id },
          {
            $set: {
              image: newImageUrl,
              images: nextImages,
              gallery: nextGallery,
              updatedAt: now,
            },
          },
          { new: true }
        ).lean();

        invalidatePublicCache();
        await canvaService.recordSavedToStorefront();

        await logAudit(db, {
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          action: 'canva_product_image_saved',
          entityType: 'product',
          entityId: prod.id,
          details: {
            previousImage: prod.image,
            newImageUrl,
            canvaAssetId: parsed.data.canvaAssetId || null,
            prompt: parsed.data.prompt ? parsed.data.prompt.slice(0, 200) : null,
          },
          ipAddress: req.ip,
        });

        res.json({
          message: 'New Canva product image saved and published to storefront.',
          imageUrl: newImageUrl,
          product: parseProductRow(updated as Record<string, any>),
        });
      } catch (err) {
        handleCanvaRouteError(res, err, 'Could not save redesigned Canva product image.');
      }
    }
  );

  return router;
}
