import type { InstantShape, ShapeProps } from "react-stay-canvas"

declare const shape: InstantShape
declare const props: ShapeProps
declare const updateGeometry: () => void

shape.applyUpdate(props)
shape.applyUpdate(props, updateGeometry)
// @ts-expect-error Geometry changes must be deferred until the layer is accepted.
shape.applyUpdate(props, updateGeometry())
