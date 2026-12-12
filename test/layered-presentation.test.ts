// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import { Rectangle, SceneTransitionShape, SpatialBox } from "react-stay-canvas"
import { createStage } from "./helpers/stage"

const area = { x: 8, y: 8, width: 72, height: 24 }
const red = { r: 220, g: 30, b: 10, a: 1 }
const blue = { r: 10, g: 30, b: 220, a: 1 }
const green = { r: 10, g: 180, b: 30, a: 1 }

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  return Array.from(canvas.getContext("2d")!.getImageData(x, y, 1, 1).data)
}

describe("layered region capture", () => {
  it.each([
    { background: "2D", plateType: "plain" },
    { background: "3D", plateType: "plain" },
    { background: "2D", plateType: "nested" },
  ])("keeps a $plateType 2D back plate above a $background background", async ({ background, plateType }) => {
    const { stage, layers, top } = createStage({ width: 88, height: 40, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const base = tools.appendChild({
      className: "base",
      shape: background === "3D"
        ? new SpatialBox({ ...area, yaw: 0, pitch: 0, shade: () => red })
        : new Rectangle({ ...area, fillConfig: { color: red } }),
    })
    const label = tools.appendChild({
      className: "label",
      shape: new Rectangle({ ...area, layer: 1, width: 24, fillConfig: { color: green } }),
    })
    const plate = new Rectangle({
      ...area, layer: 1, zIndex: 2, width: 48, fillConfig: { color: blue },
      globalConfig: { gco: "destination-over" },
    })
    const backing = tools.appendChild({
      className: "backing",
      shape: plateType === "nested" ? new SceneTransitionShape({
        mode: "crossfade", globalConfig: { gco: "source-over" },
        components: [{ shape: plate, opacity: 1 }],
      }) : plate,
    })
    stage.draw({})
    expect(pixel(top, 20, 20)).toEqual([10, 180, 30, 255])
    expect(pixel(top, 44, 20)).toEqual([10, 30, 220, 255])
    expect(pixel(top, 68, 20)[3]).toBe(0)
    expect(pixel(layers[0], 68, 20)).toEqual([220, 30, 10, 255])

    // The crop is scaled 2x, with 12px of padding above and below it.
    const saved = await tools.regionToTargetCanvas({
      area, targetSize: { width: 144, height: 72 }, children: [base, label, backing],
    })
    expect(pixel(saved, 24, 36)).toEqual(pixel(top, 20, 20))
    expect(pixel(saved, 72, 36)).toEqual(pixel(top, 44, 20))
    expect(pixel(saved, 120, 36)).toEqual(pixel(layers[0], 68, 20))
    expect(pixel(saved, 72, 6)[3]).toBe(0)
  })
})

describe("presentation of one layer above another", () => {
  it("replaces hits after a successful draw and releases them when the new frame is culled", () => {
    const { stage, top } = createStage({ width: 88, height: 40, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.appendChild({ id: "base", className: "bar", shape: new SpatialBox(area) })
    const bar = tools.appendChild({
      id: "moving", className: "bar",
      shape: new SpatialBox({ ...area, width: 24, layer: 1 }),
    })
    const picks = () => [20, 68].map(x => tools.pickSpatial({ x, y: 20 })?.childId)
    stage.draw({})
    expect(picks()).toEqual(["moving", "base"])

    bar.shape.update({ x: 56, globalConfig: { gco: "xor" } })
    expect(() => stage.draw({})).toThrow(RangeError)
    expect(picks()).toEqual(["moving", "base"])

    bar.shape.update({ globalConfig: { gco: "source-over" } })
    stage.draw({})
    expect(picks()).toEqual(["base", "moving"])
    bar.shape.update({ x: 100 })
    expect(stage.draw({}).updatedLayers).toEqual([1])
    expect(pixel(top, 68, 20)[3]).toBe(0)
    expect(picks()).toEqual(["base", "base"])
  })

  it("does not publish a part removed by its own draw callback", () => {
    const { stage, top } = createStage({ width: 88, height: 40, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    class ExitBox extends SpatialBox {
      override afterDraw() { tools.removeChild("exit") }
    }
    tools.appendChild({ id: "base", className: "bar", shape: new SpatialBox(area) })
    tools.appendChild({ id: "exit", className: "bar", shape: new ExitBox({ ...area, layer: 1 }) })
    stage.draw({})
    expect(pixel(top, 44, 20)[3]).toBeGreaterThan(0)
    expect(tools.hasChild("exit")).toBe(false)
    expect(tools.pickSpatial({ x: 44, y: 20 })?.childId).toBe("base")
  })

  it("retains the last hit during a direct draw and drops it only on success", () => {
    const { stage, top } = createStage({ width: 88, height: 40, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.appendChild({ id: "base", className: "bar", shape: new SpatialBox(area) })
    tools.appendChild({ id: "top", className: "bar", shape: new SpatialBox({ ...area, layer: 1 }) })
    const pick = () => tools.pickSpatial({ x: 44, y: 20 })?.childId
    const transform = { offsetX: 0, offsetY: 0, scale: 1 }
    stage.draw({})
    expect(pick()).toBe("top")
    expect(() => stage.root.withLayerFrame(1, transform, () => {
      throw new Error("injected direct draw failure")
    })).toThrow("injected direct draw failure")
    expect(pick()).toBe("top")
    stage.root.withLayerFrame(1, transform, context => {
      context.fillStyle = "blue"
      context.fillRect(8, 8, 72, 24)
      expect(pick()).toBe("top")
    })
    expect(pixel(top, 44, 20)).toEqual([0, 0, 255, 255])
    expect(pick()).toBe("base")
  })
})
