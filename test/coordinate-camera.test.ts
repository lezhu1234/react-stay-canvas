import { describe, expect, it } from "vitest"
import {
  createCoordinateCamera,
  projectCoordinateWorldPoint,
  screenFacingWorldQuad,
} from "../example/src/examples/simple/coordinateSceneModel"

describe("coordinate lab camera", () => {
  it("keeps an off-centre screen rectangle aligned with the WebGL camera", () => {
    const width = 1320
    const height = 495
    const matrix = createCoordinateCamera().getViewProjection(width / height)
    const corners = screenFacingWorldQuad(
      width, height, { x: 54, y: 79, width: 376, height: 282 }, 7.5,
    )
    const pixels = [[54, 79], [430, 79], [430, 361], [54, 361]]

    corners.forEach((position, index) => {
      const [x, y, z] = position
      // Use the shader's clip coordinates as the independent reference.
      const clip = (row: number) => matrix[row] * x + matrix[row + 4] * y
        + matrix[row + 8] * z + matrix[row + 12]
      const [left, top] = pixels[index]
      expect(z).toBeCloseTo(-7.5)
      expect((1 + clip(0) / clip(3)) * width / 2).toBeCloseTo(left, 3)
      expect((1 - clip(1) / clip(3)) * height / 2).toBeCloseTo(top, 3)
      const view = projectCoordinateWorldPoint(width, height, position)
      expect(view.x).toBeCloseTo(left, 3)
      expect(view.y).toBeCloseTo(top, 3)
    })
  })
})
