import type { DrawCanvasContext } from "../../types/canvas"
import type { RegionToTargetCanvasProps } from "../../types/children"
import type { Area } from "../../types/geometry"
import { fitRect } from "../../utils/geometry"
import { executeCanvas2DRenderPlan } from "./canvas2DExecutor"
import { resolveCanvas2DProjectiveQuality } from "./canvas2DProjectiveQuality"
import { createRasterSurface } from "./projectiveRaster"
import { createLayerRenderPlan, type RenderItem } from "./renderPlan"

function prepareRegionContext(
  context: DrawCanvasContext,
  area: Area,
  targetSize: { width: number; height: number }
) {
  const { rect, scale } = fitRect(area, { x: 0, y: 0, ...targetSize })
  context.beginPath()
  context.rect(rect.x, rect.y, rect.width, rect.height)
  context.clip()
  context.translate(rect.x, rect.y)
  context.scale(scale, scale)
  context.translate(-area.x, -area.y)
}

/**
 * DOM and worker capture share native Canvas2D projection and drawing. The requested
 * Content area maps once into the fitted output rectangle, where clipping is applied;
 * output pixels are not View coordinates. Optional time sampling restores each live
 * projection afterward; callers choose content and time without supplying a second renderer.
 */
export function renderRegionToSurface<T extends HTMLCanvasElement | OffscreenCanvas>(
  surface: T,
  { area, targetSize = { width: area.width, height: area.height }, children, progress }: RegionToTargetCanvasProps,
  canvas: { width: number; height: number; layerCount: number },
  now = Date.now()
): T {
  surface.width = targetSize.width
  surface.height = targetSize.height
  const context = surface.getContext("2d") as DrawCanvasContext | null
  if (!context) throw new Error("Unable to get capture 2D context")

  const restoreProjections: Array<() => void> = []
  try {
    if (progress !== undefined) {
      children.forEach((child) => {
        restoreProjections.push(child.beginCurrentTimeProjection({ time: progress }))
      })
    }
    const drawLayer = (context: DrawCanvasContext, items: readonly RenderItem[]) => {
      context.save()
      try {
        prepareRegionContext(context, area, targetSize)
        executeCanvas2DRenderPlan({
          context, items, getNow: () => now,
          width: canvas.width, height: canvas.height, forceDraw: true,
          getProjectiveQuality: ({ projection }) => {
            if (!projection) throw new Error("projective quality requires a projective RenderItem")
            return resolveCanvas2DProjectiveQuality({
              mapping: projection.mapping,
              outputWidth: surface.width, outputHeight: surface.height,
              contentScaleX: targetSize.width / area.width,
              contentScaleY: targetSize.height / area.height,
            })
          },
        })
      } finally {
        context.restore()
      }
    }

    const layers = Array.from({ length: canvas.layerCount }, (_, index) =>
      createLayerRenderPlan(children, index).items)
    for (const [index, items] of layers.entries()) {
      if (!items.length) continue
      if (index === 0 || !items.some(({ shape }) => shape.requiresIsolatedCapture())) {
        drawLayer(context, items)
        continue
      }
      const layer = createRasterSurface(surface, surface.width, surface.height)
      drawLayer(layer.context, items)
      context.drawImage(layer.canvas, 0, 0)
    }
    return surface
  } finally {
    restoreProjections.reverse().forEach((restore) => restore())
  }
}
