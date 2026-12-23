export interface ImageQualityResult {
  ok: boolean;
  brightness: number;
  sharpness: number;
  reason?: string;
}

/**
 * Client-side brightness and Laplacian-variance blur check.
 * Rejects dark or blurry photos on low-end Android phones before uploading.
 */
export async function checkImageQuality(file: File): Promise<ImageQualityResult> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      try {
        const targetW = 160;
        const scale = Math.min(1, targetW / img.width);
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve({ ok: true, brightness: 128, sharpness: 100 });
          return;
        }

        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);

        const gray = new Float32Array(w * h);
        let sum = 0;
        for (let i = 0; i < w * h; i++) {
          const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
          gray[i] = lum;
          sum += lum;
        }
        const brightness = sum / (w * h);

        // Compute discrete Laplacian variance for blur estimation
        let lapSum = 0;
        let lapSqSum = 0;
        let count = 0;
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const c = gray[y * w + x];
            const lap =
              -4 * c +
              gray[(y - 1) * w + x] +
              gray[(y + 1) * w + x] +
              gray[y * w + (x - 1)] +
              gray[y * w + (x + 1)];
            lapSum += lap;
            lapSqSum += lap * lap;
            count++;
          }
        }
        const mean = lapSum / Math.max(1, count);
        const sharpness = Math.max(0, lapSqSum / Math.max(1, count) - mean * mean);

        URL.revokeObjectURL(url);

        if (brightness < 38) {
          resolve({
            ok: false,
            brightness: Math.round(brightness),
            sharpness: Math.round(sharpness),
            reason: 'This photo is too dark. Move to brighter light or turn on your flash and try again.',
          });
          return;
        }

        if (sharpness < 18) {
          resolve({
            ok: false,
            brightness: Math.round(brightness),
            sharpness: Math.round(sharpness),
            reason: 'This photo looks blurry. Hold your phone steady closer to the label and retake.',
          });
          return;
        }

        resolve({
          ok: true,
          brightness: Math.round(brightness),
          sharpness: Math.round(sharpness),
        });
      } catch {
        URL.revokeObjectURL(url);
        resolve({ ok: true, brightness: 120, sharpness: 80 });
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ ok: false, brightness: 0, sharpness: 0, reason: 'Could not read image file. Please choose another photo.' });
    };

    img.src = url;
  });
}

export async function compressImageForUpload(file: File, maxDim = 1080): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          if (blob) resolve(blob);
          else reject(new Error('Image compression failed'));
        },
        'image/jpeg',
        0.82,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}
