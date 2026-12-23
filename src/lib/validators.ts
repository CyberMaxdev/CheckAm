import { z } from 'zod';

export const geoSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    accuracyM: z.number().finite().min(0).max(100000).optional(),
  })
  .optional()
  .nullable();

export const verifySchema = z.object({
  code: z.string().trim().min(3, 'Enter a valid code or 12-digit PIN').max(128),
  channel: z.enum(['qr', 'barcode', 'pin', 'image', 'offline_sync']).default('pin'),
  geo: geoSchema,
  device_id: z.string().trim().min(4).max(128),
  hasEvidenceImage: z.boolean().optional(),
  visionScore: z.number().min(0).max(1).optional(),
});

export const scanWithEvidenceSchema = z.object({
  code: z.string().trim().min(3).max(128),
  channel: z.enum(['qr', 'barcode', 'pin', 'image', 'offline_sync']).default('image'),
  geo: geoSchema,
  device_id: z.string().trim().min(4).max(128),
  evidence_urls: z
    .array(
      z.object({
        kind: z.enum(['front_label', 'batch_expiry', 'seal', 'qr_code']),
        image_url: z.string().min(1).max(500),
        vision_score: z.number().min(0).max(1).optional(),
      }),
    )
    .max(3)
    .default([]),
});

export const storeTypes = [
  'pharmacy',
  'supermarket',
  'market stall',
  'kiosk',
  'online',
  'unknown',
] as const;

export const createReportSchema = z.object({
  device_id: z.string().trim().min(4).max(128),
  scan_id: z.string().uuid().optional().nullable(),
  product_id: z.string().uuid().optional().nullable(),
  unit_id: z.string().uuid().optional().nullable(),
  product_name: z.string().trim().max(160).optional(),
  batch_number: z.string().trim().max(80).optional(),
  submitted_code: z.string().trim().max(128).optional(),
  store_type: z.enum(storeTypes).default('unknown'),
  store_id: z.string().uuid().optional().nullable(),
  description: z.string().trim().max(1200).default(''),
  photo_urls: z.array(z.string().min(1).max(500)).min(1, 'Please add at least one photo').max(3),
  geo: z
    .object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
      accuracyM: z.number().finite().min(0).max(100000).optional(),
    })
    .optional()
    .nullable(),
  location_source: z.enum(['gps', 'pin_drop', 'store_pick', 'manual']).default('gps'),
  follow_up_phone: z.string().trim().max(24).optional().nullable(),
  follow_up_opt_in: z.boolean().default(false),
  idempotency_key: z.string().trim().min(6).max(128).optional().nullable(),
});

export const updateReportStatusSchema = z
  .object({
    status: z.enum(['received', 'investigating', 'confirmed', 'action_taken', 'dismissed', 'disputed']),
    note: z.string().trim().max(500).optional(),
    dispute_reason: z.string().trim().min(5, 'Provide a clear reason when disputing a report.').max(600).optional(),
  })
  .refine((data) => data.status !== 'disputed' || Boolean(data.dispute_reason && data.dispute_reason.trim().length >= 5), {
    message: 'A dispute reason is required when marking a report as disputed.',
    path: ['dispute_reason'],
  });

export const deletionRequestSchema = z.object({
  device_id: z.string().trim().min(4).max(128).optional(),
  phone: z.string().trim().min(7).max(24).optional(),
  reason: z.string().trim().max(300).optional(),
}).refine((d) => Boolean(d.device_id || d.phone), {
  message: 'Provide either your device session or the phone number you used.',
});

export const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(140),
  store_type: z.enum(storeTypes),
  address: z.string().trim().min(3).max(240),
  lga: z.string().trim().min(2).max(80).default('Ikeja'),
  state: z.string().trim().min(2).max(80).default('Lagos'),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  phone: z.string().trim().max(24).optional(),
});

export const nafdacCheckSchema = z.object({
  nafdac_number: z.string().trim().min(3).max(40),
});

export const createProductSchema = z.object({
  name: z.string().trim().min(2).max(160),
  brand: z.string().trim().min(1).max(120),
  category: z.enum([
    'Pharmaceutical',
    'Food & Beverage',
    'Personal Care',
    'Electronics',
    'Agro-Chemical',
  ]),
  gtin: z.string().trim().min(6).max(24),
  nafdac_number: z.string().trim().min(4).max(40),
  image_url: z.string().trim().max(500).optional(),
});

export const createBatchSchema = z.object({
  batch_number: z.string().trim().min(2).max(60),
  manufactured_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  quantity: z.number().int().min(1).max(1000000),
  expected_regions: z.array(z.string().trim().min(2).max(60)).optional(),
});

export const generateUnitsSchema = z.object({
  count: z.number().int().min(1).max(500).default(25),
});

export const createRecallSchema = z.object({
  batch_id: z.string().uuid(),
  reason: z.string().trim().min(5).max(500),
  severity: z.enum(['low', 'medium', 'high', 'critical']).default('high'),
});
