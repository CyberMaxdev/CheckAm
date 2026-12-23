export type Verdict = 'genuine' | 'suspicious' | 'fake' | 'unknown' | 'recalled';

export interface RiskSignal {
  key: string;
  label: string;
  delta: number;
  passed: boolean;
}

export interface RiskEvaluationInput {
  unitFound: boolean;
  signatureValid: boolean;
  productActive: boolean;
  batchActive: boolean;
  batchRecalled: boolean;
  batchExpired: boolean;
  unitVoided: boolean;
  insideExpectedRegion: boolean;
  isFirstScan: boolean;
  deviceAndIpNormal: boolean;
  visionMatchAboveThreshold: boolean;
  scanCount: number;
  scannedDistantRegionsWithin24h: boolean;
  knownFakeClusterNearby: boolean;
}

export interface RiskEvaluationResult {
  score: number;
  verdict: Verdict;
  confidence: number;
  consumerReason: string;
  consumerReasonPidgin: string;
  nextAction: string;
  nextActionPidgin: string;
  signals: RiskSignal[];
  modelVersion: string;
}

export function evaluateProductRisk(input: RiskEvaluationInput): RiskEvaluationResult {
  const signals: RiskSignal[] = [];

  if (!input.unitFound) {
    return {
      score: 0,
      verdict: 'unknown',
      confidence: 88,
      consumerReason: 'We could not find this code in any registered manufacturer batch.',
      consumerReasonPidgin: 'We no find this code inside any manufacturer record we dey track.',
      nextAction: 'Do not consume or use yet. Report it with a photo so our team can verify it.',
      nextActionPidgin: 'Abeg no use am yet. Send report with photo so we fit check am well.',
      signals: [{ key: 'unit_not_found', label: 'No matching record found', delta: 0, passed: false }],
      modelVersion: 'rules-v1.0',
    };
  }

  let score = 0;

  // Positive signals
  if (input.signatureValid) {
    score += 40;
    signals.push({ key: 'valid_signature', label: 'Code exists and signature is valid', delta: 40, passed: true });
  } else {
    signals.push({ key: 'valid_signature', label: 'Code signature invalid or tampered', delta: 0, passed: false });
  }

  if (input.productActive && input.batchActive && !input.batchExpired && !input.unitVoided) {
    score += 15;
    signals.push({ key: 'active_batch', label: 'Product and batch are active', delta: 15, passed: true });
  } else {
    signals.push({ key: 'active_batch', label: 'Product, batch, or unit is not active', delta: 0, passed: false });
  }

  if (input.insideExpectedRegion) {
    score += 10;
    signals.push({ key: 'expected_region', label: 'Scan is inside expected distribution region', delta: 10, passed: true });
  } else {
    signals.push({ key: 'expected_region', label: 'Scan outside expected distribution region', delta: 0, passed: false });
  }

  if (input.isFirstScan) {
    score += 10;
    signals.push({ key: 'first_scan', label: 'First scan of this unit', delta: 10, passed: true });
  } else {
    signals.push({ key: 'first_scan', label: 'Unit has been scanned previously', delta: 0, passed: false });
  }

  if (input.deviceAndIpNormal) {
    score += 10;
    signals.push({ key: 'normal_device_ip', label: 'Device and network pattern look normal', delta: 10, passed: true });
  } else {
    signals.push({ key: 'normal_device_ip', label: 'Unusual device or request pattern detected', delta: 0, passed: false });
  }

  if (input.visionMatchAboveThreshold) {
    score += 15;
    signals.push({ key: 'vision_match', label: 'Packaging evidence match above threshold', delta: 15, passed: true });
  } else {
    signals.push({ key: 'vision_match', label: 'No visual packaging evidence confirmed yet', delta: 0, passed: false });
  }

  // Negative signals
  if (input.scanCount > 5) {
    score -= 20;
    signals.push({ key: 'high_scan_count', label: 'Code scanned more than 5 times', delta: -20, passed: false });
  }

  if (input.scannedDistantRegionsWithin24h) {
    score -= 25;
    signals.push({
      key: 'distant_region_velocity',
      label: 'Scanned across distant regions within 24 hours',
      delta: -25,
      passed: false,
    });
  }

  if (input.batchRecalled) {
    score -= 60;
    signals.push({ key: 'batch_recalled', label: 'Batch is under active recall', delta: -60, passed: false });
  }

  if (input.knownFakeClusterNearby) {
    score -= 15;
    signals.push({ key: 'fake_cluster_nearby', label: 'Known counterfeit cluster nearby', delta: -15, passed: false });
  }

  if (input.unitVoided) {
    score -= 40;
    signals.push({ key: 'unit_voided', label: 'Unit code has been voided by manufacturer', delta: -40, passed: false });
  }

  const clampedScore = Math.max(0, Math.min(100, score));

  // Recalled always takes precedence
  if (input.batchRecalled) {
    return {
      score: clampedScore,
      verdict: 'recalled',
      confidence: 99,
      consumerReason: 'This product batch has been officially recalled by the manufacturer for safety.',
      consumerReasonPidgin: 'Manufacturer don recall this exact batch because e no safe again.',
      nextAction: 'Stop using immediately and return it to the pharmacy or store where you bought it.',
      nextActionPidgin: 'Abeg stop to use am sharp-sharp and carry am back go the shop where you buy am.',
      signals,
      modelVersion: 'rules-v1.0',
    };
  }

  if (input.batchExpired) {
    return {
      score: Math.min(clampedScore, 65),
      verdict: 'suspicious',
      confidence: 91,
      consumerReason: 'This code matches a real batch, but the product expiry date has passed.',
      consumerReasonPidgin: 'This code real, but the expiry date don pass already.',
      nextAction: 'Do not use this expired item. Ask the seller for a fresh pack or report it.',
      nextActionPidgin: 'No use am because e don expire. Ask the seller for new one or report am.',
      signals: [...signals, { key: 'batch_expired', label: 'Batch is past expiry date', delta: 0, passed: false }],
      modelVersion: 'rules-v1.0',
    };
  }

  if (clampedScore >= 80) {
    return {
      score: clampedScore,
      verdict: 'genuine',
      confidence: Math.min(99, 80 + Math.round((clampedScore - 80) * 0.9)),
      consumerReason: 'Verified authentic product from an active manufacturer batch.',
      consumerReasonPidgin: 'This product original! E come from active manufacturer batch.',
      nextAction: 'Safe to buy. Always double-check that the seal is intact and expiry date matches.',
      nextActionPidgin: 'E safe to buy. Still look the seal and expiry date well before you use am.',
      signals,
      modelVersion: 'rules-v1.0',
    };
  }

  if (clampedScore >= 50) {
    return {
      score: clampedScore,
      verdict: 'suspicious',
      confidence: 74,
      consumerReason: 'We noticed unusual activity on this code that needs a closer look.',
      consumerReasonPidgin: 'Something no pure with this code scan history. Make we check am well.',
      nextAction: 'Compare the batch printing and seal carefully, and submit a quick photo report.',
      nextActionPidgin: 'Check the seal and writing well, then send quick photo report make we confirm.',
      signals,
      modelVersion: 'rules-v1.0',
    };
  }

  return {
    score: clampedScore,
    verdict: 'fake',
    confidence: Math.min(97, 78 + Math.round((50 - clampedScore) * 0.4)),
    consumerReason: 'Multiple warning checks flagged this code as likely cloned or counterfeit.',
    consumerReasonPidgin: 'Plenti red flags show say this product fit be fake or copied code.',
    nextAction: 'Do not buy or use this item. Thank you for reporting it to protect others.',
    nextActionPidgin: 'Abeg no buy or use am. Thank you as you dey report am to protect other people.',
    signals,
    modelVersion: 'rules-v1.0',
  };
}
