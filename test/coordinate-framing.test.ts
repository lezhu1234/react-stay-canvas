import { describe, expect, it } from "vitest"
import { COORDINATE_PLANE_DOMAIN } from "../example/src/examples/simple/coordinateLabModel"
import {
  coordinateHeadingLayout,
  createCoordinateCamera,
  createCoordinateProjection,
  createCoordinateSceneLayout,
  createPlaneDefinitions,
  type PlaneDefinition,
} from "../example/src/examples/simple/coordinateSceneModel"

// Measure what reaches the shader, independently of the lab's 2D placement.
function projectedBounds(width: number, height: number) {
  const matrix = createCoordinateCamera().getViewProjection(width / height)
  return ({ worldQuad }: PlaneDefinition) => {
    const corners = worldQuad.map(([x, y, z]) => {
      const clip = (row: number) => matrix[row] * x + matrix[row + 4] * y
        + matrix[row + 8] * z + matrix[row + 12]
      const w = clip(3)
      expect(Math.abs(clip(2))).toBeLessThan(w)
      return { x: (1 + clip(0) / w) * width / 2, y: (1 - clip(1) / w) * height / 2 }
    })
    const xs = corners.map(point => point.x)
    const ys = corners.map(point => point.y)
    return {
      left: Math.min(...xs), right: Math.max(...xs),
      top: Math.min(...ys), bottom: Math.max(...ys),
    }
  }
}

describe("coordinate lab PC framing", () => {
  it.each([
    [1672, 941], [1440, 1000], [1440, 900], [1280, 720], [1024, 768], [800, 600],
    // Cross the compact console, title and wide output layout boundaries.
    [1040, 700], [1041, 701], [1280, 740], [1280, 741], [1389, 840], [1390, 841],
    [1920, 1080], [2560, 1440], [1200, 1920],
  ])("separates the title, three panes, live output and console at %i × %i", (width, height) => {
    const bounds = projectedBounds(width, height)
    const panes = createPlaneDefinitions(width, height, COORDINATE_PLANE_DOMAIN)
    const heading = coordinateHeadingLayout(width, height)
    const headingBottom = heading.y + heading.size * (heading.compact ? 1 : 2)
    const { output, console: controls } = createCoordinateSceneLayout(width, height)

    let previousRight = 0
    for (const pane of [panes.client, panes.view, panes.content]) {
      const { left, right, top, bottom } = bounds(pane)
      expect(left).toBeGreaterThan(previousRight)
      expect(pane.labelX).toBeGreaterThan(left)
      expect(pane.labelX).toBeLessThan(right)
      expect(top).toBeGreaterThan(headingBottom)
      expect(pane.labelY).toBeGreaterThan(top)
      expect(pane.labelY).toBeLessThan(bottom)
      expect(bottom).toBeLessThan(controls.y)
      previousRight = right
    }
    expect(previousRight).toBeLessThan(output.x)
    expect(output.y + output.height).toBeLessThan(controls.y)

    // A valid DOM rectangle alone cannot prove the WebGL panel is in view.
    const projection = createCoordinateProjection(width, height)
    for (const frame of [output, controls]) {
      expect(frame.x).toBeGreaterThanOrEqual(0)
      expect(frame.y).toBeGreaterThanOrEqual(0)
      expect(frame.x + frame.width).toBeLessThanOrEqual(width)
      expect(frame.y + frame.height).toBeLessThanOrEqual(height)
      const panel = bounds(projection.groundedPanel(frame, panes))
      expect(panel.left).toBeCloseTo(frame.x, 2)
      expect(panel.top).toBeCloseTo(frame.y, 2)
      expect(panel.right).toBeCloseTo(frame.x + frame.width, 2)
      expect(panel.bottom).toBeCloseTo(frame.y + frame.height, 2)
    }
  })
})
