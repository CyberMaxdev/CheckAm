export type Language = 'en' | 'pcm';
// Ready to extend: 'yo' | 'ha' | 'ig'

export interface Translations {
  appName: string;
  tagline: string;
  subTagline: string;
  scanProduct: string;
  enterCode: string;
  checkNafdac: string;
  reportFake: string;
  recentlyChecked: string;
  howItWorks: string;
  noSignupNote: string;
  verdictGenuine: string;
  verdictSuspicious: string;
  verdictFake: string;
  verdictUnknown: string;
  verdictRecalled: string;
  scanAgain: string;
  reportThisProduct: string;
  checkReportStatus: string;
  offlineBanner: string;
  pendingSync: string;
  syncNow: string;
  howStep1Title: string;
  howStep1Body: string;
  howStep2Title: string;
  howStep2Body: string;
  howStep3Title: string;
  howStep3Body: string;
  reportThankYou: string;
  reportTitle: string;
  reportSubtitle: string;
  whereBought: string;
  photosLabel: string;
  photoHint: string;
  optionalPhone: string;
  submitReport: string;
  reportSubmitted: string;
  reportIdLabel: string;
  reviewTimeLabel: string;
  trySampleCodes: string;
  navHome: string;
  navScan: string;
  navReports: string;
  navDashboard: string;
  navRegulator: string;
  manualPlaceholder: string;
  verifyNow: string;
  nafdacPlaceholder: string;
  checkNow: string;
  confidenceLabel: string;
  batchLabel: string;
  expiryLabel: string;
  brandLabel: string;
  nextActionLabel: string;
  emptyRecent: string;
}

export const translations: Record<Language, Translations> = {
  en: {
    appName: 'CheckAm',
    tagline: 'Check Am Before You Buy Am.',
    subTagline: 'Scan. Verify. Buy With Confidence.',
    scanProduct: 'Scan product',
    enterCode: 'Enter code',
    checkNafdac: 'Check NAFDAC number',
    reportFake: 'Report a fake',
    recentlyChecked: 'Recently checked',
    howItWorks: 'How it works',
    noSignupNote: 'Free, anonymous, no account needed.',
    verdictGenuine: 'Genuine',
    verdictSuspicious: 'Suspicious',
    verdictFake: 'Fake',
    verdictUnknown: 'Unknown',
    verdictRecalled: 'Recalled',
    scanAgain: 'Scan again',
    reportThisProduct: 'Report this product',
    checkReportStatus: 'Track report',
    offlineBanner: 'You are offline. Saved results are available and new scans will sync automatically.',
    pendingSync: 'queued for sync',
    syncNow: 'Sync now',
    howStep1Title: '1. Find the scratch panel',
    howStep1Body: 'Gently scratch the silver foil sticker on the medicine box, drink pack, or seal to reveal the 12-digit PIN or QR code.',
    howStep2Title: '2. Scan or type the code',
    howStep2Body: 'Point your phone camera at the QR code or barcode, upload a clear photo, or type the 12-digit PIN manually.',
    howStep3Title: '3. Act on your result',
    howStep3Body: 'Genuine items show green. If a pack looks suspicious, fake, recalled, or unknown, send a quick anonymous report in 3 taps.',
    reportThankYou: 'Thank you for speaking up. Reporting suspected fakes helps keep your community safe.',
    reportTitle: 'Report a suspected fake',
    reportSubtitle: 'Anonymous by default. Takes under 30 seconds.',
    whereBought: 'Where did you buy this?',
    photosLabel: 'Add 1 to 3 clear photos',
    photoHint: 'Front label, batch/expiry area, or seal. Blurry or dark photos are automatically checked.',
    optionalPhone: 'Optional phone number for SMS follow-up (kept private)',
    submitReport: 'Submit report',
    reportSubmitted: 'Report received',
    reportIdLabel: 'Report ID',
    reviewTimeLabel: 'Expected review time',
    trySampleCodes: 'Try sample verification codes',
    navHome: 'Verify',
    navScan: 'Scan',
    navReports: 'Reports',
    navDashboard: 'Brand Ops',
    navRegulator: 'Regulator',
    manualPlaceholder: 'Enter 12-digit PIN or QR code',
    verifyNow: 'Verify code',
    nafdacPlaceholder: 'e.g. A4-102938',
    checkNow: 'Check number',
    confidenceLabel: 'Confidence',
    batchLabel: 'Batch',
    expiryLabel: 'Expires',
    brandLabel: 'Brand',
    nextActionLabel: 'What to do next',
    emptyRecent: 'Your last 20 checks appear here automatically, even when offline.',
  },
  pcm: {
    appName: 'CheckAm',
    tagline: 'Check Am Before You Buy Am.',
    subTagline: 'Scan am. Confirm am. Buy with peace of mind.',
    scanProduct: 'Scan product',
    enterCode: 'Type code',
    checkNafdac: 'Check NAFDAC number',
    reportFake: 'Report fake',
    recentlyChecked: 'Things wey you check recently',
    howItWorks: 'How e dey work',
    noSignupNote: 'Free, no name needed, no signup at all.',
    verdictGenuine: 'Original',
    verdictSuspicious: 'No too sure',
    verdictFake: 'Fake',
    verdictUnknown: 'We no know am',
    verdictRecalled: 'Don recall',
    scanAgain: 'Scan another one',
    reportThisProduct: 'Report this product',
    checkReportStatus: 'Check report update',
    offlineBanner: 'Network no dey. Old checks still open, and new scans go sync once network back.',
    pendingSync: 'dey wait for network',
    syncNow: 'Sync am now',
    howStep1Title: '1. Scratch the silver sticker',
    howStep1Body: 'Scratch the small foil sticker gently on top the pack to see the 12-digit PIN or QR code.',
    howStep2Title: '2. Scan or type the number',
    howStep2Body: 'Use your camera scan the QR or barcode, pick photo from phone, or type the 12 digits by hand.',
    howStep3Title: '3. Follow wetin result talk',
    howStep3Body: 'Green mean original. If e show red, yellow, purple, or grey, report am sharp-sharp in 3 taps so others go safe.',
    reportThankYou: 'No worry at all — thank you well-well for reporting! You dey help protect everybody.',
    reportTitle: 'Report suspected fake',
    reportSubtitle: 'Nobody go see your name. E no go pass 30 seconds.',
    whereBought: 'Where you buy this thing?',
    photosLabel: 'Put 1 to 3 clear photos',
    photoHint: 'Front of pack, batch/expiry date, or seal. We go check if photo blur or too dark.',
    optionalPhone: 'Phone number if you want SMS update (optional, private)',
    submitReport: 'Send report',
    reportSubmitted: 'We don get your report',
    reportIdLabel: 'Report ID',
    reviewTimeLabel: 'When we go check am',
    trySampleCodes: 'Test with sample codes',
    navHome: 'Check',
    navScan: 'Scan',
    navReports: 'Reports',
    navDashboard: 'Brand Ops',
    navRegulator: 'Regulator',
    manualPlaceholder: 'Type 12-digit PIN or QR code',
    verifyNow: 'Check am now',
    nafdacPlaceholder: 'like A4-102938',
    checkNow: 'Check number',
    confidenceLabel: 'Sureness',
    batchLabel: 'Batch',
    expiryLabel: 'Expiry',
    brandLabel: 'Brand',
    nextActionLabel: 'Wetin to do next',
    emptyRecent: 'Your last 20 checks go show here, even when network no dey.',
  },
};

export function getTranslations(lang: Language): Translations {
  return translations[lang] ?? translations.en;
}
