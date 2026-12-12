// @vitest-environment jsdom
import { createCanvas } from "canvas"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createCanvasWorkerClient, Rectangle } from "react-stay-canvas"
import { installCanvasWorker } from "../src/worker"
import type { CanvasRuntimeTools, CanvasSurfaceMetrics } from "react-stay-canvas"
import { md, mu } from "./helpers/stage"

class Surface {
  readonly native = createCanvas(1, 1)
  get width() { return this.native.width }
  set width(value: number) { this.native.width = value }
  get height() { return this.native.height }
  set height(value: number) { this.native.height = value }
  getContext() { return this.native.getContext("2d") }
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function fixture(dual = true) {
  const frames: FrameRequestCallback[] = []
  const worker = new EventTarget() as EventTarget & { postMessage: (message: unknown) => void; terminate: ReturnType<typeof vi.fn> }
  let receive!: (event: MessageEvent) => void
  const addDomListener = window.addEventListener.bind(window)
  const removeDomListener = window.removeEventListener.bind(window)
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback))
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  vi.stubGlobal("addEventListener", (type: string, listener: typeof receive, options?: AddEventListenerOptions) => {
    if (type === "message") receive = listener
    else addDomListener(type, listener as EventListener, options)
  })
  vi.stubGlobal("removeEventListener", (type: string, listener: typeof receive, options?: EventListenerOptions) => {
    if (type !== "message") removeDomListener(type, listener as EventListener, options)
  })
  vi.stubGlobal("postMessage", (message: unknown) => worker.dispatchEvent(new MessageEvent("message", { data: message })))
  vi.stubGlobal("close", vi.fn())
  worker.postMessage = (message) => receive(new MessageEvent("message", { data: message }))
  worker.terminate = vi.fn()
  let canvas!: CanvasRuntimeTools
  const inputs: Array<{ view?: number; id?: string; x?: number; y?: number }> = []
  installCanvasWorker<void, never>({
    setup: (context) => {
      canvas = context.canvas
      canvas.addEventListener({ name: "observe-input", event: ["mousedown"], selector: ".content", callback: ({ e }) => {
        inputs.push({ view: e.view, id: e.target?.id, x: e.point?.x, y: e.point?.y })
      } })
    },
    run: async (_input, { signal }) => {
      for (const [index, x] of [10, 110].entries()) {
        canvas.scene.appendStep({
          revision: String(index), resourceRevision: "same", durationMs: index * 100,
          children: (dual ? [0, 1] : [0]).map((layer) => ({
            id: layer ? "visualization" : "code", className: "content",
            shapes: new Map([["box", new Rectangle({ x, y: 10, width: 20, height: 20, layer,
              fillConfig: { color: { r: layer ? 0 : 255, g: layer ? 255 : 0, b: 0, a: 1 } },
              transition: { type: "linear" },
            })]]),
          })),
        }, { signal })
      }
    },
  })
  const metrics: CanvasSurfaceMetrics[] = [
    { logicalWidth: 300, logicalHeight: 180, backingWidth: 300, backingHeight: 180,
      clientRect: { left: 0, top: 0, width: 300, height: 180 } },
    { logicalWidth: 400, logicalHeight: 240, backingWidth: 400, backingHeight: 240,
      clientRect: { left: 500, top: 200, width: 200, height: 120 } },
  ]
  const surfaces = [new Surface(), new Surface()]
  const layers = [document.createElement("canvas"), document.createElement("canvas")]
  const client = createCanvasWorkerClient<void, never>({
    worker: worker as unknown as Worker, layers: [layers[0]],
    offscreenLayers: [surfaces[0] as unknown as OffscreenCanvas], metrics: () => metrics[0], passive: false,
    ...(dual ? { additionalViews: [{ layers: [layers[1]],
      offscreenLayers: [surfaces[1] as unknown as OffscreenCanvas], metrics: () => metrics[1] }] } : {}),
  })
  cleanups.push(() => client.destroy())
  await client.ready
  await client.run(undefined)
  return {
    client, canvas, inputs, metrics, surfaces, layers, worker,
    frame(now: number) {
      vi.spyOn(performance, "now").mockReturnValue(now)
      const callback = frames.shift()
      if (!callback) throw new Error("No render frame scheduled")
      callback(now)
    },
    pixel(view: number, x: number, y: number) {
      return [...surfaces[view].getContext().getImageData(x, y, 1, 1).data]
    },
  }
}

describe("optional dual viewport through the public Worker client", () => {
  it("draws separate layer content at one shared seek, play and pause position", async () => {
    const f = await fixture()
    expect(await f.client.seek({ timeMs: 25 })).toMatchObject({ timeMs: 25, playing: false })
    expect(f.pixel(0, 36, 11)).toEqual([255, 0, 0, 255])
    expect(f.pixel(1, 36, 11)).toEqual([0, 255, 0, 255])
    vi.spyOn(performance, "now").mockReturnValue(1000)
    await f.client.play({ toTimeMs: 100 })
    f.frame(1025)
    expect(f.canvas.getChildById("code")!.shapeMap.get("box")!.x).toBeCloseTo(60)
    expect(f.canvas.getChildById("visualization")!.shapeMap.get("box")!.x).toBeCloseTo(60)
    expect(f.pixel(0, 61, 11)).toEqual([255, 0, 0, 255])
    expect(f.pixel(1, 61, 11)).toEqual([0, 255, 0, 255])
    expect(await f.client.pause()).toMatchObject({ timeMs: 50, playing: false })
    f.frame(1100)
    expect(f.canvas.getChildById("code")!.shapeMap.get("box")!.x).toBeCloseTo(60)
    expect(f.canvas.getChildById("visualization")!.shapeMap.get("box")!.x).toBeCloseTo(60)
  })

  it("keeps pan, zoom and resize local to each surface without losing the scene or playback position", async () => {
    const f = await fixture()
    await f.client.seek({ timeMs: 25 })
    const child = f.canvas.getChildById("visualization")
    await f.client.viewport({ kind: "zoomBy", factor: 2, anchor: { x: 0, y: 0 } as any }, 1)
    await f.client.viewport({ kind: "panBy", movement: { x: 20, y: 10 } as any }, 1)
    expect(await f.client.viewport({ kind: "get" })).toEqual({ x: 0, y: 0, scale: 1 })
    expect(await f.client.viewport({ kind: "get" }, 1)).toEqual({ x: 20, y: 10, scale: 2 })
    f.frame(1000)
    expect(f.pixel(0, 36, 11)).toEqual([255, 0, 0, 255])
    expect(f.pixel(1, 91, 31)).toEqual([0, 255, 0, 255])
    f.metrics[1] = { ...f.metrics[1], logicalWidth: 600, backingWidth: 600 }
    f.client.notifySurface(f.metrics[1], 1)
    f.frame(1001)
    expect(f.surfaces[1].width).toBe(600)
    expect(f.surfaces[0].width).toBe(300)
    expect(f.canvas.getChildById("visualization")).toBe(child)
    expect(await f.client.pause()).toMatchObject({ timeMs: 25 })
    expect(await f.client.viewport({ kind: "get" }, 1)).toEqual({ x: 20, y: 10, scale: 2 })
    expect(f.pixel(1, 91, 31)).toEqual([0, 255, 0, 255])
  })

  it("maps input and hit targets through the surface where the user clicked", async () => {
    const f = await fixture()
    await f.client.seek({ timeMs: 50 })
    await f.client.viewport({ kind: "restore", state: { x: 20, y: 10, scale: 2 } }, 1)
    f.layers[0].dispatchEvent(new MouseEvent("mousedown", { clientX: 65, clientY: 15, button: 0, bubbles: true }))
    window.dispatchEvent(new MouseEvent("mouseup", { clientX: 65, clientY: 15, button: 0, bubbles: true }))
    f.layers[1].dispatchEvent(new MouseEvent("mousedown", { clientX: 575, clientY: 220, button: 0, bubbles: true }))
    expect(f.inputs).toEqual([
      { view: 0, id: "code", x: 65, y: 15 },
      { view: 1, id: "visualization", x: 65, y: 15 },
    ])
  })

  it("measures the press before Worker delivery when a release waits in the queue", async () => {
    const { canvas, layers, worker } = await fixture()
    const observed: string[] = []
    canvas.registerEvent({
      name: "quick-release",
      trigger: "mouseup",
      conditionCallback: ({ release }) => release?.durationMs === 499,
    })
    canvas.addEventListener({
      name: "observe-clicks",
      event: ["click", "quick-release"],
      callback: ({ e }) => { observed.push(e.name) },
    })
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000)
    const deliver = worker.postMessage
    layers[1].dispatchEvent(md(510, 210))
    clock.mockReturnValue(1499)
    vi.spyOn(worker, "postMessage").mockImplementationOnce((message) => {
      clock.mockReturnValue(2300)
      deliver(message)
    })
    layers[1].dispatchEvent(mu(510, 210))
    expect(observed).toEqual(["click", "quick-release"])
  })

  it("preserves the existing single-surface call without additional views", async () => {
    const f = await fixture(false)
    expect(await f.client.seek({ timeMs: 50 })).toMatchObject({ timeMs: 50, playing: false })
    expect(f.pixel(0, 61, 11)).toEqual([255, 0, 0, 255])
    await f.client.viewport({ kind: "panBy", movement: { x: 5, y: 7 } as any })
    f.frame(1000)
    expect(await f.client.viewport({ kind: "get" })).toEqual({ x: 5, y: 7, scale: 1 })
    expect(f.pixel(0, 66, 18)).toEqual([255, 0, 0, 255])
  })
})
