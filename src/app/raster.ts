/** Reads image files into pixels. The tracing itself is in the engine. */
import { MAX_RASTER_PX, type RasterImage } from '../core/rasterContour'

export interface DecodedImage {
  readonly image: RasterImage
  /** Size of the file's own pixels, before any reduction. */
  readonly originalWidth: number
  readonly originalHeight: number
}

export async function decodeImage(file: Blob): Promise<DecodedImage> {
  const bitmap = await createImageBitmap(file)
  try {
    const { width: originalWidth, height: originalHeight } = bitmap
    const shrink = Math.min(1, MAX_RASTER_PX / Math.max(originalWidth, originalHeight))
    const width = Math.max(1, Math.round(originalWidth * shrink))
    const height = Math.max(1, Math.round(originalHeight * shrink))
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('This browser could not read the image.')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
    const { data } = context.getImageData(0, 0, width, height)
    return { image: { width, height, data }, originalWidth, originalHeight }
  } finally {
    bitmap.close()
  }
}
