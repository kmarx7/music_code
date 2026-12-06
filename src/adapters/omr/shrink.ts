/*
 * Photos are shrunk in the browser before they are sent (Phase 8 step 5): long side at most 2400px, JPEG 0.85.
 * That keeps each request under the server's 4.5 MB body limit and sends less of the user's photo.
 */

export const MAX_PHOTO_SIDE = 2400;
const JPEG_QUALITY = 0.85;
const UNREADABLE = "이 사진은 읽을 수 없습니다. JPG나 PNG로 저장해 다시 올려 주세요.";

export function fitWithin(width: number, height: number, maxSide = MAX_PHOTO_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width, height };
  const scale = maxSide / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function shrinkPhoto(file: Blob): Promise<{ ok: true; blob: Blob } | { ok: false; message: string }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, message: UNREADABLE };
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return { ok: false, message: UNREADABLE };
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    return blob ? { ok: true, blob } : { ok: false, message: UNREADABLE };
  } finally {
    bitmap.close();
  }
}
