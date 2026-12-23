import 'dotenv/config';
import { eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  organizations,
  products,
  batches,
  productUnits,
  stores,
  scans,
  riskAssessments,
  counterfeitReports,
  reportLocations,
  batchDistribution,
  recalls,
  auditEvents,
} from './schema.ts';
import { encodeGeohash, generateUnitCodes, hashCode, sha256 } from '../lib/crypto.ts';

function pick<T>(arr: T[], idx: number): T {
  return arr[idx % arr.length];
}

function jitter(base: number, idx: number, spread = 0.045): number {
  const s = Math.sin(idx * 12.9898 + base * 78.233) * 43758.5453;
  const frac = s - Math.floor(s);
  return Number((base + (frac - 0.5) * 2 * spread).toFixed(5));
}

async function seedFull() {
  console.log('Checking CheckAm seed counts...');

  // 1. Organizations (2 manufacturers + regulator + distributor)
  let allOrgs = await db.select().from(organizations);
  if (allOrgs.length < 2) {
    await db.insert(organizations).values([
      { name: 'PharmaCare Solutions Nigeria Ltd', type: 'manufacturer', countryCode: 'NG', status: 'active' },
      { name: 'WestCoast Cosmetics & Foods Ltd', type: 'manufacturer', countryCode: 'NG', status: 'active' },
      { name: 'NAFDAC Market Surveillance Desk', type: 'regulator', countryCode: 'NG', status: 'active' },
      { name: 'Lagos Metro Logistics Ltd', type: 'distributor', countryCode: 'NG', status: 'active' },
    ]);
    allOrgs = await db.select().from(organizations);
  }
  const mfrOrgs = allOrgs.filter((o) => o.type === 'manufacturer');
  const mfr1 = mfrOrgs[0] ?? allOrgs[0];
  const mfr2 = mfrOrgs[1] ?? mfr1;
  const distOrg = allOrgs.find((o) => o.type === 'distributor') ?? mfr1;

  // 2. 5 Products across medicines, cosmetics, and food
  let prodRows = await db.select().from(products);
  const targetProducts = [
    {
      orgId: mfr1.id,
      name: 'Malarastat 20/120mg Tablets',
      brand: 'PharmaCare',
      category: 'Pharmaceutical',
      gtin: '06154000120418',
      nafdacNumber: 'A4-102938',
      imageUrl: '/src/assets/images/product_antimalarial_box_1798018197492.jpg',
      attributes: { packSize: '24 tablets', group: 'medicines' },
    },
    {
      orgId: mfr1.id,
      name: 'Panacare Paracetamol 500mg',
      brand: 'Panacare',
      category: 'Pharmaceutical',
      gtin: '06154000881203',
      nafdacNumber: 'B4-441209',
      imageUrl: '/src/assets/images/product_paracetamol_pack_1798018198801.jpg',
      attributes: { packSize: '16 caplets', group: 'medicines' },
    },
    {
      orgId: mfr2.id,
      name: 'Botanical Shea Body Lotion 500ml',
      brand: 'Botanical Shea',
      category: 'Personal Care',
      gtin: '06157003110224',
      nafdacNumber: '02-661904',
      imageUrl: '/src/assets/images/product_shea_lotion_1798019017520.jpg',
      attributes: { volume: '500ml pump bottle', group: 'cosmetics' },
    },
    {
      orgId: mfr2.id,
      name: 'Premium Milk Powder 400g',
      brand: 'WestCoast Dairy',
      category: 'Food & Beverage',
      gtin: '06159001400812',
      nafdacNumber: '01-772341',
      imageUrl: '/src/assets/images/product_milk_tin_1798018197943.jpg',
      attributes: { weight: '400g tin', group: 'food' },
    },
    {
      orgId: mfr2.id,
      name: 'Aqua Pure Table Water 500ml',
      brand: 'Aqua Pure',
      category: 'Food & Beverage',
      gtin: '06159005500199',
      nafdacNumber: '01-990412',
      imageUrl: '/src/assets/images/product_table_water_1798018200504.jpg',
      attributes: { volume: '500ml bottle', group: 'food' },
    },
  ];
  const existingNafdac = new Set(prodRows.map((p) => p.nafdacNumber.toUpperCase()));
  for (const tp of targetProducts) {
    if (!existingNafdac.has(tp.nafdacNumber.toUpperCase())) {
      await db.insert(products).values({ ...tp, status: 'active' });
    }
  }
  prodRows = await db.select().from(products);
  const byNafdac = (n: string) => prodRows.find((p) => p.nafdacNumber === n) ?? prodRows[0];

  // 3. 10 Batches with expiry dates
  let batchRows = await db.select().from(batches);
  const targetBatches = [
    { product: 'A4-102938', batchNumber: 'MLR-2026-08A', mfg: '2026-02-10', exp: '2028-02-10', qty: 25000, status: 'active', regions: ['Lagos', 'Abuja FCT', 'Rivers', 'Kano'] },
    { product: 'A4-102938', batchNumber: 'MLR-2025-11X', mfg: '2025-11-01', exp: '2027-11-01', qty: 12000, status: 'recalled', regions: ['Lagos', 'Anambra'] },
    { product: 'B4-441209', batchNumber: 'PNC-2026-04C', mfg: '2026-04-15', exp: '2028-04-15', qty: 40000, status: 'active', regions: ['Lagos', 'Kano', 'Rivers'] },
    { product: 'B4-441209', batchNumber: 'PNC-2025-07R', mfg: '2025-07-10', exp: '2027-07-10', qty: 14000, status: 'recalled', regions: ['Kano', 'Lagos'] },
    { product: '02-661904', batchNumber: 'BSH-2026-03L', mfg: '2026-03-01', exp: '2028-09-01', qty: 15000, status: 'active', regions: ['Lagos', 'Rivers'] },
    { product: '02-661904', batchNumber: 'BSH-2025-10R', mfg: '2025-10-01', exp: '2027-10-01', qty: 8000, status: 'recalled', regions: ['Rivers', 'Lagos'] },
    { product: '01-772341', batchNumber: 'WCD-2026-06M', mfg: '2026-06-05', exp: '2027-12-05', qty: 18000, status: 'active', regions: ['Lagos', 'Kano', 'Rivers'] },
    { product: '01-772341', batchNumber: 'WCD-2026-09N', mfg: '2026-09-12', exp: '2028-03-12', qty: 22000, status: 'active', regions: ['Kano', 'Abuja FCT'] },
    { product: '01-990412', batchNumber: 'AQP-2024-09Z', mfg: '2024-09-01', exp: '2025-09-01', qty: 30000, status: 'expired', regions: ['Lagos'] },
    { product: '01-990412', batchNumber: 'AQP-2026-10W', mfg: '2026-10-01', exp: '2027-10-01', qty: 50000, status: 'active', regions: ['Lagos', 'Rivers'] },
  ];
  const existingBatchNums = new Set(batchRows.map((b) => b.batchNumber));
  for (const tb of targetBatches) {
    if (!existingBatchNums.has(tb.batchNumber)) {
      await db.insert(batches).values({
        productId: byNafdac(tb.product).id,
        batchNumber: tb.batchNumber,
        manufacturedOn: tb.mfg,
        expiresOn: tb.exp,
        quantity: tb.qty,
        status: tb.status,
        metadata: { expectedRegions: tb.regions },
      });
    }
  }
  batchRows = await db.select().from(batches);
  const byBatch = (bn: string) => batchRows.find((b) => b.batchNumber === bn) ?? batchRows[0];

  // 4. 50 Stores across Lagos, Kano, and Port Harcourt
  let storeRows = await db.select().from(stores);
  const hubs = [
    { state: 'Lagos', lgas: ['Ikeja', 'Lagos Island', 'Surulere', 'Yaba', 'Lekki', 'Oshodi-Isolo', 'Mushin', 'Alimosho'], lat: 6.5244, lng: 3.3792 },
    { state: 'Kano', lgas: ['Fagge', 'Nassarawa', 'Tarauni', 'Kano Municipal', 'Gwale'], lat: 12.0022, lng: 8.5919 },
    { state: 'Rivers', lgas: ['Port Harcourt', 'Obio-Akpor', 'Eleme', 'Oyigbo'], lat: 4.8156, lng: 7.0498 },
  ];
  const storePrefixes = ['HealthPlus', 'MedCare', 'City Pharmacy', 'Unity Chemists', 'MegaMart', 'Everyday Supermart', 'Market Stall', 'Corner Kiosk', 'Alpha Drugstore', 'Sunrise Foods'];
  const storeTypes = ['pharmacy', 'supermarket', 'market stall', 'kiosk'] as const;

  if (storeRows.length < 50) {
    const needed = 50 - storeRows.length;
    const toInsert = Array.from({ length: needed }, (_, i) => {
      const idx = storeRows.length + i;
      const hub = pick(hubs, idx);
      const lga = pick(hub.lgas, idx * 3);
      const lat = jitter(hub.lat, idx + 7, 0.055);
      const lng = jitter(hub.lng, idx + 19, 0.055);
      const sType = pick([...storeTypes], idx);
      const verification = idx % 3 === 0 ? 'verified' : idx % 5 === 0 ? 'flagged' : 'community';
      return {
        name: `${pick(storePrefixes, idx)} ${lga} #${idx + 1}`,
        storeType: sType,
        address: `${10 + (idx % 90)} ${lga} Main Rd, ${hub.state}`,
        lga,
        state: hub.state,
        lat,
        lng,
        geohash: encodeGeohash(lat, lng, 6),
        verification,
        createdBy: 'system-seed',
      };
    });
    await db.insert(stores).values(toInsert);
    storeRows = await db.select().from(stores);
  }

  // 5. Ensure demo units exist + reach 1,000 serialized units
  const [{ unitCount }] = await db.select({ unitCount: sql<number>`count(*)::int` }).from(productUnits);
  const demoUnits = [
    { batchNumber: 'MLR-2026-08A', serial: 'MLR-2608-0001', qr: 'CKM-MLR-2026-0001', pin: '482910384756', status: 'active', scanCount: 0 },
    { batchNumber: 'PNC-2026-04C', serial: 'PNC-2604-0092', qr: 'CKM-PNC-CLONE-92', pin: '984351726190', status: 'active', scanCount: 7 },
    { batchNumber: 'PNC-2026-04C', serial: 'PNC-2604-0777', qr: 'CKM-PNC-FAKE-777', pin: '111122223333', status: 'voided', scanCount: 19 },
    { batchNumber: 'MLR-2025-11X', serial: 'MLR-2511-0412', qr: 'CKM-MLR-RECALL-01', pin: '770011229944', status: 'recalled', scanCount: 2 },
    { batchNumber: 'WCD-2026-06M', serial: 'WCD-2606-1020', qr: 'CKM-WCD-2026-1020', pin: '605128493017', status: 'active', scanCount: 0 },
    { batchNumber: 'BSH-2026-03L', serial: 'BSH-2603-2040', qr: 'CKM-BSH-2026-2040', pin: '314159265358', status: 'active', scanCount: 0 },
  ];

  for (const du of demoUnits) {
    const existing = await db
      .select({ id: productUnits.id })
      .from(productUnits)
      .where(eq(productUnits.serial, du.serial))
      .limit(1);
    if (!existing[0]) {
      await db.insert(productUnits).values({
        batchId: byBatch(du.batchNumber).id,
        serial: du.serial,
        qrTokenHash: hashCode(du.qr),
        pinHash: hashCode(du.pin),
        codeHint: `${du.pin.slice(0, 4)}-••••-${du.pin.slice(8)}`,
        status: du.status,
        scanCount: du.scanCount,
      });
    } else {
      await db
        .update(productUnits)
        .set({
          qrTokenHash: hashCode(du.qr),
          pinHash: hashCode(du.pin),
        })
        .where(eq(productUnits.id, existing[0].id));
    }
  }

  const [{ currentUnits }] = await db.select({ currentUnits: sql<number>`count(*)::int` }).from(productUnits);
  if (currentUnits < 1000) {
    const toCreate = 1000 - currentUnits;
    console.log(`Generating ${toCreate} serialized units across 10 batches...`);
    const chunkSize = 200;
    for (let offset = 0; offset < toCreate; offset += chunkSize) {
      const size = Math.min(chunkSize, toCreate - offset);
      const rows = Array.from({ length: size }, (_, i) => {
        const b = pick(batchRows, offset + i);
        const prefix = b.batchNumber.replace(/[^A-Z0-9]/gi, '').slice(0, 6);
        const codes = generateUnitCodes(prefix);
        return {
          batchId: b.id,
          serial: `${codes.serial}-${offset + i}`,
          qrTokenHash: hashCode(codes.qrToken),
          pinHash: hashCode(codes.pin),
          codeHint: codes.codeHint,
          status: b.status === 'recalled' ? 'recalled' : 'active',
          scanCount: (offset + i) % 15 === 0 ? 6 : (offset + i) % 3 === 0 ? 1 : 0,
        };
      });
      await db.insert(productUnits).values(rows).onConflictDoNothing();
    }
  }
  const allUnits = await db.select({ id: productUnits.id, batchId: productUnits.batchId }).from(productUnits).limit(250);

  // 6. 3 Recalls
  const recallRows = await db.select().from(recalls);
  const recallSpecs = [
    { batchNumber: 'MLR-2025-11X', orgId: mfr1.id, reason: 'Sub-potent active ingredient detected in routine stability test across lot MLR-2025-11X.', severity: 'critical' },
    { batchNumber: 'PNC-2025-07R', orgId: mfr1.id, reason: 'Foil seal delamination reported in humid transit corridors affecting lot PNC-2025-07R.', severity: 'high' },
    { batchNumber: 'BSH-2025-10R', orgId: mfr2.id, reason: 'Label misprint and batch-code tampering identified in unauthorized market channels.', severity: 'medium' },
  ];
  const recalledBatchIds = new Set(recallRows.map((r) => r.batchId));
  for (const rs of recallSpecs) {
    const b = byBatch(rs.batchNumber);
    if (!recalledBatchIds.has(b.id)) {
      await db.insert(recalls).values({
        orgId: rs.orgId,
        batchId: b.id,
        reason: rs.reason,
        severity: rs.severity,
        status: 'active',
      });
    }
  }

  // 7. Distribution rows
  const [{ distCount }] = await db.select({ distCount: sql<number>`count(*)::int` }).from(batchDistribution);
  if (distCount < 10) {
    await db.insert(batchDistribution).values(
      batchRows.slice(0, 10).map((b, i) => ({
        batchId: b.id,
        distributorId: distOrg.id,
        region: pick(hubs, i).state,
        storeId: pick(storeRows, i * 2).id,
        quantity: 2000 + i * 500,
        expected: true,
      })),
    );
  }

  // 8. 200 Scans with mixed verdicts + geohashes
  const [{ scanCount }] = await db.select({ scanCount: sql<number>`count(*)::int` }).from(scans);
  if (scanCount < 200) {
    const needed = 200 - scanCount;
    console.log(`Seeding ${needed} historical scans...`);
    const verdictCycle = ['genuine', 'genuine', 'genuine', 'genuine', 'genuine', 'suspicious', 'suspicious', 'fake', 'recalled', 'unknown'];
    const channels = ['qr', 'pin', 'barcode', 'image'];
    for (let i = 0; i < needed; i++) {
      const store = pick(storeRows, i);
      const verdict = pick(verdictCycle, i);
      const score =
        verdict === 'genuine' ? 88 + (i % 12) :
        verdict === 'suspicious' ? 54 + (i % 20) :
        verdict === 'fake' ? 12 + (i % 28) :
        verdict === 'recalled' ? 10 + (i % 15) : 0;
      const lat = jitter(store.lat, i + 101, 0.015);
      const lng = jitter(store.lng, i + 202, 0.015);
      const [insertedScan] = await db
        .insert(scans)
        .values({
          unitId: verdict === 'unknown' ? null : pick(allUnits, i).id,
          channel: pick(channels, i),
          scannedAt: new Date(Date.now() - 1000 * 60 * 60 * (1 + (i * 3) % 336)),
          lat,
          lng,
          geohash: encodeGeohash(lat, lng, 5),
          region: store.state,
          lga: store.lga,
          deviceHash: sha256(`seed-dev-${i % 45}`),
          ipHash: sha256(`102.89.${(i % 20) + 1}.${(i % 240) + 1}`),
          result: verdict,
          riskScore: score,
          riskReasons: [
            verdict === 'genuine' ? 'Valid signature on active batch' :
            verdict === 'suspicious' ? 'Repeated scan count above threshold' :
            verdict === 'fake' ? 'Cloned code pattern across distant regions' :
            verdict === 'recalled' ? 'Batch is under active recall' : 'Code not found in registry',
          ],
          latencyMs: 28 + (i % 65),
        })
        .returning({ id: scans.id });

      await db.insert(riskAssessments).values({
        scanId: insertedScan.id,
        score,
        verdict,
        modelVersion: 'rules-v1.0',
        signals: [{ key: 'seed_eval', label: `Seeded ${verdict} evaluation`, delta: score, passed: verdict === 'genuine' }],
      });
    }
  }

  // Backfill geohash on any older scans/reports missing it
  const missingScanGeo = await db.select({ id: scans.id, lat: scans.lat, lng: scans.lng }).from(scans).where(sql`${scans.geohash} IS NULL AND ${scans.lat} IS NOT NULL`).limit(100);
  for (const s of missingScanGeo) {
    if (s.lat != null && s.lng != null) {
      await db.update(scans).set({ geohash: encodeGeohash(s.lat, s.lng, 5) }).where(eq(scans.id, s.id));
    }
  }

  // 9. 30 Reports with photos, locations, and geohashes
  const [{ reportCount }] = await db.select({ reportCount: sql<number>`count(*)::int` }).from(counterfeitReports);
  if (reportCount < 30) {
    const needed = 30 - reportCount;
    console.log(`Seeding ${needed} counterfeit reports...`);
    const statusCycle = ['received', 'investigating', 'confirmed', 'action_taken', 'dismissed', 'disputed'];
    const descriptions = [
      'Hologram sticker felt loose and peeled cleanly off the carton.',
      'PIN already showed multiple prior scans at a different location.',
      'Box ink smudged slightly and batch number font looked uneven.',
      'Plastic tamper ring was partially cracked before opening.',
      'Batch matches active recall notice posted in the pharmacy.',
      'Outer carton colors look paler than previous authentic purchase.',
    ];
    for (let i = 0; i < needed; i++) {
      const idx = reportCount + i;
      const store = pick(storeRows, idx * 2 + 1);
      const prod = pick(prodRows, idx);
      const matchingBatch = batchRows.find((b) => b.productId === prod.id) ?? batchRows[0];
      const status = pick(statusCycle, idx);
      const lat = jitter(store.lat, idx + 300, 0.012);
      const lng = jitter(store.lng, idx + 400, 0.012);
      const createdAt = new Date(Date.now() - 1000 * 60 * 60 * (2 + idx * 14));
      const ref = `CKA-${700000 + idx * 17}`;

      const [rRow] = await db
        .insert(counterfeitReports)
        .values({
          referenceCode: ref,
          reporterDeviceHash: sha256(`seed-reporter-${idx}`),
          productId: prod.id,
          batchNumber: matchingBatch.batchNumber,
          submittedCode: `SEED-${1000 + idx}`,
          productNameInput: prod.name,
          storeType: store.storeType,
          description: pick(descriptions, idx),
          photoUrls: prod.imageUrl ? [prod.imageUrl] : ['/src/assets/images/product_paracetamol_pack_1798018198801.jpg'],
          lat,
          lng,
          geohash: encodeGeohash(lat, lng, 5),
          region: store.state,
          lga: store.lga,
          status,
          disputeReason: status === 'disputed' ? 'Manufacturer requested lab sample verification for disputed sticker print run.' : null,
          expectedReviewTime: 'Within 24 hours',
          statusHistory: [
            { status: 'received', note: 'Report submitted anonymously.', timestamp: createdAt.toISOString() },
            ...(status !== 'received'
              ? [{ status, note: `Updated to ${status.replace('_', ' ')} during quality review.`, timestamp: new Date(createdAt.getTime() + 7200_000).toISOString() }]
              : []),
          ],
          createdAt,
          updatedAt: createdAt,
        })
        .onConflictDoNothing()
        .returning({ id: counterfeitReports.id });

      if (rRow) {
        await db.insert(reportLocations).values({
          reportId: rRow.id,
          storeId: store.id,
          source: 'store_pick',
          lat,
          lng,
          accuracyM: 25,
        });
      }
    }
  }

  // Backfill geohash on older reports
  const missingRepGeo = await db.select({ id: counterfeitReports.id, lat: counterfeitReports.lat, lng: counterfeitReports.lng }).from(counterfeitReports).where(sql`${counterfeitReports.geohash} IS NULL AND ${counterfeitReports.lat} IS NOT NULL`).limit(100);
  for (const r of missingRepGeo) {
    if (r.lat != null && r.lng != null) {
      await db.update(counterfeitReports).set({ geohash: encodeGeohash(r.lat, r.lng, 5) }).where(eq(counterfeitReports.id, r.id));
    }
  }

  await db.insert(auditEvents).values({
    entityType: 'system',
    entityId: mfr1.id,
    action: 'full_seed_completed',
    metadata: { unitsTarget: 1000, storesTarget: 50, scansTarget: 200, reportsTarget: 30, recallsTarget: 3 },
  });

  const summary = await Promise.all([
    db.select({ c: sql<number>`count(*)::int` }).from(organizations),
    db.select({ c: sql<number>`count(*)::int` }).from(products),
    db.select({ c: sql<number>`count(*)::int` }).from(batches),
    db.select({ c: sql<number>`count(*)::int` }).from(productUnits),
    db.select({ c: sql<number>`count(*)::int` }).from(stores),
    db.select({ c: sql<number>`count(*)::int` }).from(scans),
    db.select({ c: sql<number>`count(*)::int` }).from(counterfeitReports),
    db.select({ c: sql<number>`count(*)::int` }).from(recalls),
  ]);
  console.log('Seed summary:', {
    organizations: summary[0][0].c,
    products: summary[1][0].c,
    batches: summary[2][0].c,
    productUnits: summary[3][0].c,
    stores: summary[4][0].c,
    scans: summary[5][0].c,
    reports: summary[6][0].c,
    recalls: summary[7][0].c,
  });
}

seedFull()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
