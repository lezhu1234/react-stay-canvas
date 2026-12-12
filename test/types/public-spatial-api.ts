import {
  PerspectiveCamera,
  projectWorldPoint,
  viewRay,
  type ContentPoint,
  type ContentRect,
  type Vector3,
  type ViewPoint,
  type ViewRect,
} from "react-stay-canvas"
import * as worker from "../../src/worker"

declare const view: ViewRect
declare const content: ContentRect
declare const point: ContentPoint
const matrix = new PerspectiveCamera({ position: [0, 0, 3], target: [0, 0, 0] })
  .getViewProjection(view.width / view.height)
const projection: (ViewPoint & { depth: number }) | undefined =
  projectWorldPoint(matrix, view, [0, 0, 0])
if (projection) {
  const ray: { near: Vector3; far: Vector3 } | undefined = worker.viewRay(matrix, view, projection)
  if (ray) worker.projectWorldPoint(matrix, view, ray.near)
}

// @ts-expect-error The viewport is measured in View units.
projectWorldPoint(matrix, content, [0, 0, 0])
// @ts-expect-error Picking requires a View point after accounting for pan and zoom.
viewRay(matrix, view, point)
