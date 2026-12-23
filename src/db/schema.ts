import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  doublePrecision,
  boolean,
  jsonb,
  date,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// 1. Organizations (Manufacturers, Regulators, Distributors, Retail Chains)
export const organizations = pgTable('organizations', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(), // 'manufacturer' | 'regulator' | 'distributor' | 'retail'
  countryCode: text('country_code').notNull().default('NG'),
  status: text('status').notNull().default('active'), // 'active' | 'suspended'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Users (Authenticated dashboard users linked via Firebase Auth UID)
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    uid: text('uid').notNull().unique(),
    role: text('role').notNull().default('consumer'), // 'manufacturer_admin' | 'manufacturer_analyst' | 'regulator_viewer' | 'consumer'
    email: text('email').notNull(),
    displayName: text('display_name'),
    passwordHash: text('password_hash'),
    phoneHash: text('phone_hash'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('users_org_idx').on(table.orgId)],
);

// 3. Products
export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    brand: text('brand').notNull(),
    category: text('category').notNull(), // 'Pharmaceutical' | 'Food & Beverage' | 'Personal Care' | 'Electronics' | 'Agro-Chemical'
    gtin: text('gtin').notNull(),
    nafdacNumber: text('nafdac_number').notNull(),
    imageUrl: text('image_url'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>().default({}).notNull(),
    status: text('status').notNull().default('active'), // 'active' | 'inactive' | 'discontinued'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('products_org_idx').on(table.orgId),
    index('products_nafdac_idx').on(table.nafdacNumber),
    index('products_gtin_idx').on(table.gtin),
  ],
);

// 4. Batches
export const batches = pgTable(
  'batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    batchNumber: text('batch_number').notNull(),
    manufacturedOn: date('manufactured_on').notNull(),
    expiresOn: date('expires_on').notNull(),
    quantity: integer('quantity').notNull().default(0),
    status: text('status').notNull().default('active'), // 'active' | 'recalled' | 'expired' | 'quarantined'
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('batches_product_idx').on(table.productId),
    index('batches_number_idx').on(table.batchNumber),
  ],
);

// 5. Product Units (individual QR/PIN/serial/NFC codes)
export const productUnits = pgTable(
  'product_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    batchId: uuid('batch_id')
      .references(() => batches.id, { onDelete: 'cascade' })
      .notNull(),
    serial: text('serial').notNull(),
    qrTokenHash: text('qr_token_hash').notNull(),
    pinHash: text('pin_hash'),
    codeHint: text('code_hint'), // Masked preview for manufacturer ops only (e.g. "CKM-••••-8912")
    nfcUid: text('nfc_uid'),
    status: text('status').notNull().default('active'), // 'active' | 'voided' | 'recalled'
    firstScanAt: timestamp('first_scan_at'),
    firstScanLat: doublePrecision('first_scan_lat'),
    firstScanLng: doublePrecision('first_scan_lng'),
    firstScanRegion: text('first_scan_region'),
    scanCount: integer('scan_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('product_units_qr_token_hash_uidx').on(table.qrTokenHash),
    index('product_units_pin_hash_idx').on(table.pinHash),
    index('product_units_batch_idx').on(table.batchId),
    index('product_units_serial_idx').on(table.serial),
  ],
);

// 6. Stores (pharmacies, supermarkets, market stalls, kiosks)
export const stores = pgTable(
  'stores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    storeType: text('store_type').notNull(), // 'pharmacy' | 'supermarket' | 'market stall' | 'kiosk' | 'online' | 'unknown'
    address: text('address').notNull(),
    lga: text('lga').notNull().default('Lagos Island'),
    state: text('state').notNull().default('Lagos'),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    geohash: text('geohash').notNull(),
    phoneHash: text('phone_hash'),
    verification: text('verification').notNull().default('community'), // 'verified' | 'community' | 'flagged'
    createdBy: text('created_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('stores_lat_lng_idx').on(table.lat, table.lng),
    index('stores_geohash_idx').on(table.geohash),
    index('stores_state_lga_idx').on(table.state, table.lga),
  ],
);

// 7. Scans
export const scans = pgTable(
  'scans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    unitId: uuid('unit_id').references(() => productUnits.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    channel: text('channel').notNull().default('qr'), // 'qr' | 'barcode' | 'pin' | 'image' | 'offline_sync'
    scannedAt: timestamp('scanned_at').defaultNow().notNull(),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    geohash: text('geohash'),
    region: text('region').default('Unknown'),
    lga: text('lga').default('Unknown'),
    deviceHash: text('device_hash').notNull(),
    ipHash: text('ip_hash').notNull(),
    result: text('result').notNull(), // 'genuine' | 'suspicious' | 'fake' | 'unknown' | 'recalled'
    riskScore: integer('risk_score').notNull().default(0),
    riskReasons: jsonb('risk_reasons').$type<string[]>().default([]).notNull(),
    latencyMs: integer('latency_ms').notNull().default(0),
  },
  (table) => [
    index('scans_unit_idx').on(table.unitId),
    index('scans_scanned_at_idx').on(table.scannedAt),
    index('scans_lat_lng_idx').on(table.lat, table.lng),
    index('scans_geohash_idx').on(table.geohash),
    index('scans_result_idx').on(table.result),
    index('scans_device_hash_idx').on(table.deviceHash),
  ],
);

// 8. Scan Evidence
export const scanEvidence = pgTable(
  'scan_evidence',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scanId: uuid('scan_id')
      .references(() => scans.id, { onDelete: 'cascade' })
      .notNull(),
    kind: text('kind').notNull(), // 'front_label' | 'batch_expiry' | 'seal' | 'qr_code'
    imageUrl: text('image_url').notNull(),
    visionScore: doublePrecision('vision_score'),
    visionLabels: jsonb('vision_labels').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('scan_evidence_scan_idx').on(table.scanId)],
);

// 9. Risk Assessments
export const riskAssessments = pgTable(
  'risk_assessments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scanId: uuid('scan_id')
      .references(() => scans.id, { onDelete: 'cascade' })
      .notNull(),
    score: integer('score').notNull(),
    verdict: text('verdict').notNull(), // 'genuine' | 'suspicious' | 'fake' | 'unknown' | 'recalled'
    modelVersion: text('model_version').notNull().default('rules-v1.0'),
    signals: jsonb('signals')
      .$type<Array<{ key: string; label: string; delta: number; passed: boolean }>>()
      .default([])
      .notNull(),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('risk_assessments_scan_idx').on(table.scanId)],
);

// 10. Counterfeit Reports
export const counterfeitReports = pgTable(
  'counterfeit_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    referenceCode: text('reference_code').notNull().unique(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reporterDeviceHash: text('reporter_device_hash').notNull(),
    unitId: uuid('unit_id').references(() => productUnits.id, { onDelete: 'set null' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    batchNumber: text('batch_number'),
    submittedCode: text('submitted_code'),
    productNameInput: text('product_name_input'),
    storeType: text('store_type').notNull().default('unknown'),
    description: text('description').notNull().default(''),
    photoUrls: jsonb('photo_urls').$type<string[]>().default([]).notNull(),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    geohash: text('geohash'),
    region: text('region').notNull().default('Lagos'),
    lga: text('lga').notNull().default('Unknown'),
    idempotencyKey: text('idempotency_key'),
    disputeReason: text('dispute_reason'),
    followUpPhoneHash: text('follow_up_phone_hash'),
    followUpOptIn: boolean('follow_up_opt_in').notNull().default(false),
    status: text('status').notNull().default('received'), // 'received' | 'investigating' | 'confirmed' | 'action_taken' | 'dismissed' | 'disputed'
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    expectedReviewTime: text('expected_review_time').notNull().default('Within 24 hours'),
    statusHistory: jsonb('status_history')
      .$type<Array<{ status: string; note: string; timestamp: string }>>()
      .default([])
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('reports_status_idx').on(table.status),
    index('reports_product_idx').on(table.productId),
    index('reports_lat_lng_idx').on(table.lat, table.lng),
    index('reports_geohash_idx').on(table.geohash),
    uniqueIndex('reports_idempotency_key_uidx').on(table.idempotencyKey),
    index('reports_device_idx').on(table.reporterDeviceHash),
    index('reports_created_at_idx').on(table.createdAt),
  ],
);

// 11. Report Locations
export const reportLocations = pgTable(
  'report_locations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reportId: uuid('report_id')
      .references(() => counterfeitReports.id, { onDelete: 'cascade' })
      .notNull(),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'set null' }),
    source: text('source').notNull().default('gps'), // 'gps' | 'pin_drop' | 'store_pick' | 'manual'
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    accuracyM: doublePrecision('accuracy_m'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('report_locations_report_idx').on(table.reportId),
    index('report_locations_store_idx').on(table.storeId),
    index('report_locations_lat_lng_idx').on(table.lat, table.lng),
  ],
);

// 12. Batch Distribution
export const batchDistribution = pgTable(
  'batch_distribution',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    batchId: uuid('batch_id')
      .references(() => batches.id, { onDelete: 'cascade' })
      .notNull(),
    distributorId: uuid('distributor_id').references(() => organizations.id, { onDelete: 'set null' }),
    region: text('region').notNull(),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'set null' }),
    quantity: integer('quantity').notNull().default(0),
    shippedAt: timestamp('shipped_at').defaultNow().notNull(),
    expected: boolean('expected').notNull().default(true),
  },
  (table) => [index('batch_dist_batch_idx').on(table.batchId)],
);

// 13. Recalls
export const recalls = pgTable(
  'recalls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    batchId: uuid('batch_id')
      .references(() => batches.id, { onDelete: 'cascade' })
      .notNull(),
    reason: text('reason').notNull(),
    severity: text('severity').notNull().default('high'), // 'low' | 'medium' | 'high' | 'critical'
    status: text('status').notNull().default('active'), // 'active' | 'closed'
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    closedAt: timestamp('closed_at'),
  },
  (table) => [
    index('recalls_org_idx').on(table.orgId),
    index('recalls_batch_idx').on(table.batchId),
    index('recalls_status_idx').on(table.status),
  ],
);

// 14. Audit Events
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_entity_idx').on(table.entityType, table.entityId),
    index('audit_created_idx').on(table.createdAt),
  ],
);

// 15. NDPA Data Deletion Requests
export const dataDeletionRequests = pgTable(
  'data_deletion_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    referenceCode: text('reference_code').notNull().unique(),
    deviceHash: text('device_hash'),
    phoneHash: text('phone_hash'),
    reason: text('reason').notNull().default('User requested erasure under NDPA'),
    recordsAffected: integer('records_affected').notNull().default(0),
    status: text('status').notNull().default('completed'), // 'pending' | 'completed'
    createdAt: timestamp('created_at').defaultNow().notNull(),
    processedAt: timestamp('processed_at'),
  },
  (table) => [index('deletion_requests_created_idx').on(table.createdAt)],
);
