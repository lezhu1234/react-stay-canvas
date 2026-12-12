// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from "vitest"
import {
  type InstantShape, PerspectiveCamera, Polygon, Rectangle, SpatialBox, StayInstantChild,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"
import { createRecordingWebGL2Context } from "./helpers/webgl"

function observe(shape: InstantShape, geometry: () => object) {
  const { stage } = createStage({
    layers: [
      { backend: "canvas2d" },
      {
        backend: "webgl2",
        camera: new PerspectiveCamera({ position: [0, 0, 5], target: [0, 0, 0] }),
        context: canvas => createRecordingWebGL2Context(canvas).context,
      },
      { backend: "canvas2d" },
    ],
  })
  onTestFinished(() => stage.destroy())
  const read = () => ({
    layer: shape.layer, zIndex: shape.zIndex, area: shape.area, ...shape.getBound(), ...geometry(),
  })
  const notify = vi.fn(read)
  const child = new StayInstantChild({
    canvas: stage.root, className: "observed", shape, onShapeChange: notify,
  })
  child.layerDraw(0)
  return { child, notify, read }
}

const initial = { x: 2, y: 3, width: 4, height: 5 }
const moved = { x: 20, y: 30, width: 12, height: 6, zIndex: 7 }

function checkUpdate(
  shape: InstantShape,
  update: (layer: number) => InstantShape,
  geometry: () => object,
  expected: object,
) {
  const { child, notify, read } = observe(shape, geometry)
  const original = read()
  expect(() => update(1)).toThrow(/cannot target layer 1/)
  expect(read()).toEqual(original)
  expect(child.getUpdatedLayers().size).toBe(0)
  expect(notify).not.toHaveBeenCalled()

  expect(update(-1)).toBe(shape)
  expect(notify).toHaveBeenCalledOnce()
  expect(notify).toHaveReturnedWith({ ...moved, layer: 2, ...expected })
  expect(child.getUpdatedLayers()).toEqual(new Set([0, 2]))
}

describe("geometry visible to a Child's synchronous change listener", () => {
  it("updates Rectangle corners and an already accessed border before notifying", () => {
    const shape = new Rectangle(initial)
    const border = shape.rightBorder
    checkUpdate(shape, layer => shape.update({ ...moved, layer }),
      () => ({ corner: { ...shape.rightBottom }, edge: border.x1 }),
      { area: 72, corner: { x: 32, y: 36 }, edge: 32 })
  })

  it("updates Polygon vertices, centroid and fill rule before notifying", () => {
    const shape = new Polygon({ points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 6 }] })
    const points = [{ x: 20, y: 30 }, { x: 32, y: 30 }, { x: 20, y: 36 }]
    checkUpdate(shape, layer => shape.update({ layer, points, zIndex: 7, fillRule: "evenodd" }),
      () => ({ first: { ...shape.points[0] }, center: shape.getCenterPoint(), rule: shape.fillRule }),
      { area: 36, first: points[0], center: { x: 24, y: 32 }, rule: "evenodd" })
  })

  it("updates SpatialBox depth and pose together with its layout before notifying", () => {
    const shape = new SpatialBox(initial)
    const pose = { depth: 9, yaw: 0, pitch: -0.2 }
    checkUpdate(shape, layer => shape.update({ ...moved, ...pose, layer }),
      () => ({ depth: shape.depth, yaw: shape.yaw, pitch: shape.pitch }),
      { area: 72, ...pose })
  })

  it("runs custom geometry once after validation and still supports applyUpdate(props)", () => {
    class Marker extends Rectangle {
      shift = vi.fn(() => {
        this.x += 10
        this.updateRelatedValue()
      })
      shiftToLayer(layer: number) {
        return this.applyUpdate({ layer }, this.shift)
      }
    }
    const marker = new Marker(initial)
    const { child, notify } = observe(marker, () => ({ centerX: marker.center.x }))
    expect(() => marker.shiftToLayer(3)).toThrow(/out of range/)
    expect(marker.shift).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()

    expect(marker.shiftToLayer(0)).toBe(marker)
    expect(notify).toHaveBeenCalledOnce()
    expect(notify).toHaveReturnedWith(expect.objectContaining({ layer: 0, x: 12, centerX: 14 }))
    expect(child.getUpdatedLayers()).toEqual(new Set([0]))
    expect(marker.applyUpdate({ zIndex: 9 })).toBe(marker)
    expect(notify).toHaveLastReturnedWith(expect.objectContaining({ x: 12, zIndex: 9 }))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(marker.shift).toHaveBeenCalledOnce()
  })
})
