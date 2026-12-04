import type { ScreenshotImage } from './gemini';

/** More screenshots than this are almost never one cart, and make the request slow. */
export const MAX_SCREENSHOTS = 5;

/**
 * Longest side kept. A phone screenshot is about 1080 × 2400, so this keeps it
 * whole; anything bigger (tablet, desktop) is scaled down to keep the upload small.
 */
const MAX_EDGE = 2400;

export class ScreenshotError extends Error {}

/** Re-encodes a picked image as a JPEG small enough to send quickly from a phone. */
export async function prepareScreenshot(file: File): Promise<ScreenshotImage> {
  if (!file.type.startsWith('image/')) throw new ScreenshotError(`“${file.name}” is not an image.`);

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ScreenshotError(`Could not open “${file.name}”. Try a PNG or JPEG screenshot.`);
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new ScreenshotError('This browser cannot prepare images.');
  // JPEG has no transparency; give see-through screenshots a white page.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { mediaType: 'image/jpeg', data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}
