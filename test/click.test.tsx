// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import {
  MOUSE_EVENTS, PredefinedEventList, Rectangle, StayCanvas,
  type PointerRelease, type StayCanvasProps,
} from "react-stay-canvas"
import { md, mm, mu } from "./helpers/stage"
import { installPointerEvents, pointer } from "./helpers/pointer"

function mountCanvas(props: StayCanvasProps) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("requestAnimationFrame", () => 1)
  vi.stubGlobal("cancelAnimationFrame", () => {})
  const container = document.createElement("div")
  const root = createRoot(container)
  onTestFinished(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  act(() => root.render(<StayCanvas {...props} layers={1} focusOnInit={false} />))
  return container.querySelector("canvas")!
}

describe("public click recognition", () => {
  it("applies the same pairing, duration, travel and drag rules under another name", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000)
    const observed: string[] = []
    const top = mountCanvas({
      eventList: [{ ...PredefinedEventList.ClickEvent, name: "tap" }],
      listenerList: [{
        name: "ordinary-and-copied-click",
        event: ["click", "tap"],
        callback: ({ e }) => { observed.push(e.name) },
      }],
    })

    top.dispatchEvent(mu(20, 20))
    top.dispatchEvent(md(20, 20))
    clock.mockReturnValue(1500)
    top.dispatchEvent(mu(20, 20))
    top.dispatchEvent(md(20, 20))
    top.dispatchEvent(mu(26, 28)) // Exactly 10 View pixels, without a move event.
    top.dispatchEvent(md(20, 20))
    top.dispatchEvent(mm(40, 20))
    top.dispatchEvent(mu(20, 20)) // Dragged back to the start.
    expect(observed).toEqual([])

    top.dispatchEvent(md(20, 20))
    clock.mockReturnValue(1999)
    top.dispatchEvent(mu(26, 27))
    expect(observed).toEqual(["click", "tap"])
  })

  it("lets a time-only click hit the release Child while dragging keeps the start Child", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000)
    const observed: Array<[string, string | undefined]> = []
    const releases: Array<PointerRelease | undefined> = []
    const top = mountCanvas({
      mounted: (tools) => {
        for (const [id, x] of [["start", 0], ["end", 100]] as const) {
          tools.appendChild({
            id, className: "card",
            shape: new Rectangle({ x, y: 0, width: 50, height: 50 }),
          })
        }
      },
      eventList: [{
        name: "click",
        trigger: MOUSE_EVENTS.MOUSE_UP,
        conditionCallback: ({ release }) => {
          releases.push(release)
          return release !== undefined && release.durationMs <= 500
        },
      }],
      listenerList: [{
        name: "card-events",
        selector: ".card",
        event: ["drag", "dragend", "click"],
        callback: ({ e }) => { observed.push([e.name, e.target?.id]) },
      }],
    })

    top.dispatchEvent(md(20, 20))
    top.dispatchEvent(mm(120, 20))
    clock.mockReturnValue(1500)
    top.dispatchEvent(mu(120, 20))
    top.dispatchEvent(md(120, 20))
    clock.mockReturnValue(2001)
    top.dispatchEvent(mu(120, 20))
    expect(releases).toEqual([
      { durationMs: 500, viewDistance: 100, dragActivated: true },
      { durationMs: 501, viewDistance: 0, dragActivated: false },
    ])
    expect(observed).toEqual([
      ["drag", "start"],
      ["dragend", "start"],
      ["click", "end"],
    ])
  })

  it("lets an unconditional replacement observe every mouseup like an ordinary event", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000)
    const observed: string[] = []
    const top = mountCanvas({
      eventList: [{ name: "click", trigger: MOUSE_EVENTS.MOUSE_UP }],
      listenerList: [{
        name: "raw-release",
        event: ["mouseup", "click"],
        callback: ({ e }) => { observed.push(e.name) },
      }],
    })

    top.dispatchEvent(md(20, 20))
    clock.mockReturnValue(2000)
    top.dispatchEvent(mu(60, 20))
    top.dispatchEvent(mu(20, 20))
    expect(observed).toEqual(["mouseup", "click", "mouseup", "click"])
  })

  it("exposes a duration only for the matching release, even after cancellation", () => {
    onTestFinished(installPointerEvents())
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000)
    const durations: Array<number | undefined> = []
    const top = mountCanvas({
      eventList: [{
        name: "click",
        trigger: MOUSE_EVENTS.MOUSE_UP,
        conditionCallback: ({ release }) => {
          durations.push(release?.durationMs)
          return false
        },
      }],
    })
    const down = () => top.dispatchEvent(pointer("pointerdown", 20, 20, { buttons: 1 }))
    const up = () => top.dispatchEvent(pointer("pointerup", 20, 20, { buttons: 0 }))

    down()
    clock.mockReturnValue(1031)
    up()
    up()
    down()
    top.dispatchEvent(pointer("pointercancel", 20, 20))
    up()
    down()
    top.dispatchEvent(pointer("lostpointercapture", 20, 20, { buttons: 0 }))
    down()
    up()
    expect(durations).toEqual([31, undefined, undefined, undefined, 0])
  })
})
