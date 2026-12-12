// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import {
  Rectangle,
  SpatialBox,
  createShapeTransitionRegistry,
  intersectSpatialBox,
  wrapSceneShape,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  return Array.from(canvas.getContext("2d")!.getImageData(x, y, 1, 1).data)
}

describe("SpatialBox playback, presentation and output", () => {
  it("clears both old layers at the next seek even if refresh drew the previous timeline", () => {
    const { stage, layers } = createStage({ width: 120, height: 60, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const bar = tools.createChild({ id: "slot", className: "bar" })
    const rect = { x: 10, y: 10, width: 40, height: 40, transition: { durationMs: 0 } }
    bar.replaceSlice("label", [new Rectangle({
      ...rect, fillConfig: { color: { r: 15, g: 30, b: 40, a: 1 } },
    })], false)
    bar.replaceSlice("body", [new SpatialBox({ ...rect, x: 70, layer: 1 })], false)
    const opacity = () => [pixel(layers[0], 30, 30)[3], pixel(layers[1], 90, 30)[3]]
    const body = { x: 90, y: 30 }
    tools.progress({ timeMs: 0 })
    expect(opacity()).toEqual([255, 255])
    expect(tools.pickSpatial(body)?.shapeName).toBe("body")

    bar.replaceTimeline(new Map())
    expect(tools.pickSpatial(body)?.shapeName).toBe("body")
    tools.refresh()
    expect(opacity()).toEqual([255, 255])
    expect(tools.pickSpatial(body)?.shapeName).toBe("body")

    tools.progress({ timeMs: 0 })
    expect(opacity()).toEqual([0, 0])
    expect(tools.pickSpatial(body)).toBeUndefined()
    expect(tools.getContainPointChildren({ selector: ".bar", point: { x: 30, y: 30 } })).toEqual([])
  })

  it.each([
    ["2D", Rectangle],
    ["3D", SpatialBox],
  ] as const)("moves a replaced %s slice only on seek, leaving its sibling layer untouched", (_, Shape) => {
    const { stage, layers } = createStage({ width: 180, height: 60, layers: 3 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const bar = tools.createChild({ id: "slot", className: "bar" })
    const rect = {
      y: 10, width: 40, height: 40, transition: { durationMs: 0 },
      fillConfig: { color: { r: 15, g: 30, b: 40, a: 1 } },
    }
    bar.appendKeyFrame("body", new Shape({ ...rect, x: 10, layer: 0 }), false)
    bar.appendKeyFrame("label", new Rectangle({ ...rect, x: 130, layer: 2 }), false)
    const opacity = () => layers.map((layer, i) => pixel(layer, 30 + i * 60, 30)[3])
    const hits = (x: number) => tools.getContainPointChildren({
      selector: ".bar", point: { x, y: 30 },
    }).map(child => child.id)
    tools.progress({ timeMs: 0 })
    expect(opacity()).toEqual([255, 0, 255])

    bar.replaceSlice("body", [new Shape({ ...rect, x: 70, layer: 1 })], false)
    tools.refresh()
    expect(opacity()).toEqual([255, 0, 255])
    expect(hits(30)).toEqual(["slot"])
    expect(hits(90)).toEqual([])

    expect(tools.progress({ timeMs: 0 }).updatedLayers).toEqual([0, 1])
    expect(opacity()).toEqual([0, 255, 255])
    expect(hits(30)).toEqual([])
    expect(hits(90)).toEqual(["slot"])
    expect(tools.progress({ timeMs: 0 }).updatedLayers).toEqual([])
  })

  it("keeps destination-over local to its own layer when saving the displayed frame", async () => {
    const { stage, top } = createStage({ width: 60, height: 60, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const rect = { x: 10, y: 10, width: 40, height: 40, yaw: 0, pitch: 0 }
    const bottom = tools.appendChild({
      id: "lower", className: "bar",
      shape: new SpatialBox({ ...rect, shade: () => ({ r: 220, g: 40, b: 50 }) }),
    })
    const upper = tools.appendChild({
      id: "upper", className: "bar",
      shape: new SpatialBox({
        ...rect, layer: 1, globalConfig: { gco: "destination-over" },
        shade: () => ({ r: 25, g: 99, b: 201 }),
      }),
    })
    stage.draw({})
    expect(pixel(top, 30, 30)).toEqual([25, 99, 201, 255])
    expect(tools.pickSpatial({ x: 30, y: 30 })?.childId).toBe("upper")
    const saved = await tools.regionToTargetCanvas({
      area: { x: 0, y: 0, width: 60, height: 60 }, children: [bottom, upper],
    })
    expect(pixel(saved, 30, 30)).toEqual(pixel(top, 30, 30))
  })

  it("keeps a 2D label interactive beside a 3D component in a custom transition", () => {
    const { stage, top } = createStage({ width: 240, height: 80, layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const registry = createShapeTransitionRegistry([{
      id: "with-label", contractVersion: 1,
      matches: ({ after }) => after.mode === "with-label",
      sample: ({ before }) => [
        ...before.components,
        { shape: new Rectangle({
          x: 120, y: 20, width: 40, height: 40,
          fillConfig: { color: { r: 0, g: 0, b: 0, a: 1 } },
        }), opacity: 1 },
      ],
    }])
    const frame = (x: number, durationMs: number) => wrapSceneShape(new SpatialBox({
      x, y: 20, width: 40, height: 40, transition: { durationMs },
    }), "with-label", registry)
    const bar = tools.createChild({ id: "slot", className: "bar" })
    bar.replaceSlice("body", [frame(20, 0), frame(180, 100)], false)
    tools.progress({ timeMs: 50 })
    const label = { x: 140, y: 40 }
    expect(tools.pickSpatial({ x: 40, y: 40 })?.shapeName).toBe("body")
    expect(pixel(top, label.x, label.y)[3]).toBe(255)
    expect(tools.pickSpatial(label)).toBeUndefined()
    expect(tools.getContainPointChildren({ point: label, selector: ".bar" })
      .map(child => child.id)).toEqual(["slot"])
  })

  it("samples two endpoints with user shading and intersection, without publishing a captured time", async () => {
    const { stage, top } = createStage({ width: 240, height: 80, layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const bar = tools.createChild({ id: "slot", className: "bar" })
    const frame = (x: number, depth: number, durationMs: number) => new SpatialBox({
      x, y: 20, width: 40, height: 40, depth, yaw: 0, pitch: 0,
      transition: { type: "easeInQuad", durationMs },
      shade: () => ({ r: 23, g: 112, b: 203 }),
      intersect: (ray, halfSize) => ray.near[0] < -5 ? undefined : intersectSpatialBox(ray, halfSize),
    })
    bar.replaceSlice("body", [frame(20, 20, 0), frame(180, 52, 100)], false)

    tools.progress({ timeMs: 0 })
    expect(tools.pickSpatial({ x: 40, y: 40 })?.world[2]).toBeCloseTo(10)
    tools.progress({ timeMs: 50 })
    // easeInQuad advances one quarter of the distance: x=60, depth=28.
    const current = { x: 80, y: 40 }
    const end = { x: 200, y: 40 }
    const ink = [23, 112, 203, 255]
    expect(pixel(top, 70, 40)).toEqual(ink)
    expect(tools.pickSpatial({ x: 70, y: 40 })).toBeUndefined()
    const hit = tools.pickSpatial(current)
    expect(hit).toMatchObject({ childId: "slot", shapeName: "body" })
    expect(hit?.world[2]).toBeCloseTo(14)
    expect(pixel(top, end.x, end.y)[3]).toBe(0)

    const saved = await tools.regionToTargetCanvas({
      children: [bar], area: { x: 0, y: 0, width: 240, height: 80 }, progress: 100,
    })
    expect(pixel(saved, end.x, end.y)).toEqual(ink)
    expect(pixel(saved, current.x, current.y)[3]).toBe(0)
    expect(pixel(top, current.x, current.y)).toEqual(ink)
    expect(tools.pickSpatial(current)).toEqual(hit)
    expect(tools.pickSpatial(end)).toBeUndefined()

    tools.progress({ timeMs: 100 })
    expect(tools.pickSpatial(end)?.world[2]).toBeCloseTo(26)
    expect(tools.pickSpatial(current)).toBeUndefined()
    bar.replaceTimeline(new Map())
    tools.progress({ timeMs: 0 })
    expect(pixel(top, end.x, end.y)[3]).toBe(0)
    expect(tools.pickSpatial(end)).toBeUndefined()
  })

  it("uses the painted silhouette and layer order, including a transparent corner and a clean lower layer", () => {
    const { stage, top } = createStage({ layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const rect = { x: 20, y: 20, width: 100, height: 100 }
    const center = { x: 70, y: 70 }
    const corner = { x: 25, y: 25 }
    tools.appendChild({
      id: "back", className: "block",
      shape: new SpatialBox({ ...rect, layer: 0, zIndex: 99, yaw: 0, pitch: 0 }),
    })
    const front = tools.appendChild({
      id: "front", className: "block",
      shape: new SpatialBox({ ...rect, layer: 1, zIndex: 1, yaw: Math.PI / 4, pitch: Math.PI / 4 }),
    })
    stage.draw({})
    expect(pixel(top, center.x, center.y)[3]).toBe(255)
    expect(pixel(top, corner.x, corner.y)[3]).toBe(0)
    expect(tools.pickSpatial(center)).toMatchObject({ childId: "front", layer: 1 })
    expect(tools.pickSpatial(corner)).toMatchObject({ childId: "back", layer: 0 })

    front.shape.update({ fillConfig: { color: { r: 0, g: 0, b: 0, a: 0 } } })
    expect(tools.pickSpatial(center)?.childId).toBe("front")
    stage.draw({})
    expect(pixel(top, center.x, center.y)[3]).toBe(0)
    expect(tools.pickSpatial(center)?.childId).toBe("back")
  })
})
