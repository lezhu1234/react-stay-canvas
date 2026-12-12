# Children and Shapes API

[中文](../../zh/api/children-and-shapes.md) · [Shapes and animation](../shapes-and-animation.md) · [Custom Shapes](../advanced/custom-shapes.md)

## StayInstantChild

Create a static Child with `tools.appendChild(...)`.

### Properties

| Property | Type | Meaning |
| --- | --- | --- |
| `id` | `string` | Explicit id or generated uuid |
| `className` | `string` | One base class with an optional `:` suffix, such as `node:active` |
| `shape` | `T` | First Shape in `shapeMap` |
| `shapeMap` | `Map<string, T>` | All Shapes in the Child |
| `canvas` | `Canvas` | Owning Canvas runtime |
| `placement` | `ChildPlacementSnapshot` | Resolved affine or projective local-to-Content placement snapshot |
| `participatesInHistory` | `boolean` | `true` for static Children |

### Common methods

| Method | Returns | Meaning |
| --- | --- | --- |
| `getShape()` | `T` | Same value as `shape` |
| `getBound()` | `Rect` | Union of all Shape bounds |
| `getShapeBound(shape)` | `Rect` | Conservative Content-space bound of one placed Shape |
| `containsPointer(point)` | `boolean` | True when any Shape is hit |
| `inArea(area)` | `boolean` | True when any Shape center is inside the area |
| `update(props)` | `this` | Atomically update the class, complete Shape composition, and/or placement |
| `setPlacement(placement)` | `this` | Replace the complete affine or projective placement |
| `toLocalPoint(point)` | `PointType \| undefined` | Map Content into the finite Child-local domain |
| `toContentPoint(point)` | `PointType \| undefined` | Map the finite Child-local domain into Content |
| `moveInit()` | `void` | Snapshot the start of continuous movement |
| `move(offsetX, offsetY)` | `void` | Destructively move every Shape by a Content-space vector |
| `zoom(deltaY, center)` | `void` | Destructively zoom every Shape around a Content-space center |
| `getLayers()` | `Set<number>` | Layers used by the Child |
| `getShapes(layer)` | `T[]` | Shapes on one layer |

Use a Shape's own `update(...)` for geometry and drawing properties. Use `child.update(...)` for Child-level changes or when a workflow must replace a complete single- or multi-Shape composition. The batch is validated before it is applied, repaints both removed and added layers, and participates in undo/redo after the next `tools.log()`.

Shape geometry remains in Child-local coordinates. Rendering, bounds, hit testing, area queries, history, scene transfer, and region capture apply the same placement. Affine placement supports semantic fields or a raw Canvas-compatible matrix. Projective placement owns a 3×3 matrix plus a finite positive local domain that cannot touch or cross its horizon. Non-finite or non-invertible matrices throw because local hit testing requires an inverse.

The `placement` getter returns a discriminated snapshot, so mutating the returned object does not change the Child. Animated Children may use the same static placement, but placement keyframes and interpolation are not yet supported.

Children are Canvas-bound runtime entities and do not expose a copy operation. Use `exportChildren()` and `importChildren()` to capture and materialize a reusable scene fragment.

## StayAnimatedChild

`tools.createChild(...)` creates a `StayAnimatedChild`. It inherits the query and drawing interface of a static Child, while its current Shapes are interpolated from the timeline.

| Property or method | Meaning |
| --- | --- |
| `shapeFramesMap` | `Map<string, AnimatedShape[]>`; each key is one slice |
| `totalDurationMs` | Duration of the longest slice |
| `appendKeyFrame(name, shape, prependZeroShape?)` | Append one keyframe to a slice |
| `appendKeyFrames(frameMap, prependZeroShape?)` | Append frames to several slices |
| `replaceSlice(name, frames, prependZeroShape?)` | Atomically replace one non-empty slice; the current projection changes on the next seek |
| `replaceTimeline(frameMap, prependZeroShape?)` | Atomically replace every slice, including with an empty map; the current projection changes on the next seek |
| `update({ className?, placement? })` | Update Child-level state; timeline-owned Shape composition is excluded |
| `appendDefaultFrame(shape, prependZeroShape?)` | Append to the `default` slice |
| `getSlice(name)` | Return a slice or an empty array |
| `hasSlice(name)` | Test whether a slice exists |
| `getSliceTotalDurationMs(name)` | Sum delay and duration for one slice |
| `disappear(transition?, mode?)` | Append a transparent zero frame to each slice |
| `setCurrentTime({ time, bound? })` | Compute interpolated Shapes; normally called through `tools.progress()` |
| `participatesInHistory` | Always `false` |

`disappear(..., "afterEach")` appends a transparent frame at each slice's own end. With the default zero-duration transition, disappearance is immediate; pass a non-zero transition to animate it. `"afterAll"` adds delay so every slice begins its disappearance after the longest timeline has completed.

Animated Shape composition belongs exclusively to `shapeFramesMap`. Replace one timeline slice with `replaceSlice(...)`, or replace the complete timeline with `replaceTimeline(...)`; `StayAnimatedChild.update(...)` only accepts `className` and `placement`, and rejects a runtime `shape` field.

## Common ShapeProps

| Property | Type | Default | Meaning |
| --- | --- | --- | --- |
| `layer` | `number` | `0` | Native Canvas layer index |
| `zIndex` | `number` | `1` | Ordering within a layer |
| `strokeConfig` | `CanvasStrokeProps` | transparent | Color, width, dash, and join style |
| `fillConfig` | `CanvasFillProps` | transparent | Fill color |
| `globalConfig` | `CanvasGlobalProps` | `source-over` | Composite mode |
| `state` | `string` | `default` | Shape-local drawing state |
| `stateDrawFuncMap` | `ShapeProps["stateDrawFuncMap"]` | built-in default | Drawing-stage overrides per Shape state |
| `shapeStore` | `Map<string, any>` | new Map | Shape-local storage |
| `shapeStoreValueEquals` | `(left: unknown, right: unknown) => boolean` | undefined | Optional equality for stored values during native endpoint comparison; matching comparator identity is required. Without it values use identity equality. |
| `zoomY` | `number` | `1` | Accumulated zoom |
| `zoomCenter` | `PointType` | `{ x: 0, y: 0 }` | Current zoom center |

Shape state and Listener state are separate concepts. `Shape.switchState()` changes one Shape's drawing functions; `tools.switchState()` changes which Listeners can fire.

## Style types

```ts
interface CanvasStrokeProps {
  color?: RGBA
  lineWidth?: number
  dash?: number[]
  dashOffset?: number
  lineCap?: CanvasLineCap
  lineJoin?: CanvasLineJoin
  miterLimit?: number
}

interface CanvasFillProps {
  color?: RGBA
}

interface CanvasGlobalProps {
  gco?: GlobalCompositeOperation
}
```

## Built-in constructor fields

| Type | Required geometry/content | Type-specific optional fields |
| --- | --- | --- |
| `Rectangle` | `x`, `y`, `width`, `height` | `filter` |
| `SpatialBox` | `x`, `y`, `width`, `height` | `depth`, `yaw`, `pitch`, `shade`, `intersect` |
| `ViewportBackground` | None | Uses the common fill style |
| `Circle` | `x`, `y`, `radius` | — |
| `Line` | `x1`, `y1`, `x2`, `y2` | — |
| `StayText` | `x`, `y`, `text` | `font`, `decoration`, `border`, `offsetXRatio`, `offsetYRatio`, `textBaseline`, `textAlign`, `autoTransitionDiffText` |
| `StayImage` | `image`, `x`, `y`, `width`, `height`, `opacity` | `sx`, `sy`, `swidth`, `sheight`, `imageLoaded` |
| `Point` | `x`, `y` | — |
| `Path` | `points` | — |
| `Polygon` | `points` | `fillRule`, `filter` |

Every constructor accepts common `ShapeProps`. Animated shapes such as `Rectangle` and `SpatialBox` also accept `transition`.

`Path` is a native stroked centerline rather than a fillable area. Its width comes only from `strokeConfig.lineWidth`; `fillConfig` is not part of `PathAttr`. It defaults to round caps and joins while preserving explicitly supplied Canvas stroke settings.

`Polygon` is a closed fillable area. `PolygonAttr.points` must contain at least three coordinates. `fillRule` accepts `"nonzero"` (the default) or `"evenodd"` and governs both Canvas filling and hit testing. The Shape copies its input points and exposes derived bounds, area, and centroid through the standard Shape geometry methods.

`StayImage` uses the image's natural size when `swidth` or `sheight` is omitted. Explicit source-crop dimensions are preserved during construction, update, and copy. Timeline interpolation does not currently preserve custom crop dimensions; see [Current limitations](../known-limitations.md#rendering-and-geometry).

`StayText` always treats `x` and `y` as the Canvas text anchor defined by `textAlign` and `textBaseline`. The default `start + alphabetic` uses the start-side alphabetic-baseline anchor; the common `center + middle` pair uses `(x, y)` as the visual center.

`CircleAttr` also retains `stroke` and `fill` fields, but the current constructor does not use them; use `strokeConfig` and `fillConfig` consistently. `StayText` likewise does not carry `decoration` into its current drawing state, so do not rely on it as a stable visual effect.

## Font and transition

| Font field | Type | Meaning |
| --- | --- | --- |
| `size` | `number` | Font size |
| `fontFamily` | `string` | Font family |
| `fontWeight` | `number` | Font weight |
| `italic` | `boolean` | Italic style |
| `underline` | `boolean` | Underline |
| `strikethrough` | `boolean` | Strikethrough |

| Transition field | Type | Meaning |
| --- | --- | --- |
| `type` | `EasingFunction` | Easing name |
| `durationMs` | `number` | Interpolation time arriving at the current frame |
| `delayMs` | `number` | Time to hold the previous frame before interpolation |

### SpatialBox and custom spatial drawing

`new SpatialBox({ x, y, width, height })` fits an orthographic projection of a solid box into a layout rectangle. The box is centered at the world origin. Depth defaults to the initial width. The camera angles `yaw` and `pitch` default to 0.42 and 0.32 radians. Set color and opacity through `fillConfig`. Empty or fully transparent boxes do not paint. Boxes draw filled faces only. Separately composited boxes have independent projections and no shared depth buffer.

Provide two `SpatialBox` endpoints under the same Child ID and part name for automatic interpolation. Override `shade` for face colors and `intersect` for ray hits. Both callbacks can reuse the defaults `shadeSpatialBoxFace` and `intersectSpatialBox`. Register a sampling module with `ShapeTransitionRegistry` to control the entire transition.

Custom Shapes use the same public hooks as the built-in box. Return `true` from `isSpatial()` and call `props.presentSpatial?.({ viewProjection, viewport, intersect })` while painting. The viewport is a Shape-local rectangle. Capture only the drawn geometry in the intersection callback. Return the nearest world point on the `{ near, far }` segment or `undefined`. Only a successful layer pass replaces the previous records. Offscreen output only draws.

Composite shapes can implement `containsImmediate(point)` to query only their 2D components.

Spatial parts support `globalConfig.gco` values `source-over` (default) and `destination-over`. Other spatial compositing modes throw a `RangeError` when drawn. For both 2D and spatial shapes, a back draw goes behind prior draws on the same layer. Upper layers stay above lower layers in captures.

Composites that place parts behind other content on their layer can override `requiresIsolatedCapture()`. Return `super.requiresIsolatedCapture() || parts.some(part => part.requiresIsolatedCapture())` so region captures isolate that layer when needed.

## ShapeDrawProps

| Field | Type | Meaning |
| --- | --- | --- |
| `context` | `CanvasRenderingContext2D \| OffscreenCanvasRenderingContext2D` | Drawing context for the current layer |
| `now` | `number` | Current draw timestamp |
| `width`, `height` | `number` | Logical Canvas dimensions |
| `forchDraw` | `boolean?` | Internal force-draw flag; the public spelling is retained as-is |

## InstantShape protocol

A custom static Shape implements:

```ts
abstract copy(): InstantShape
abstract commonDraw(props: ShapeDrawProps): void
abstract stroke(props: ShapeDrawProps): void
abstract fill(props: ShapeDrawProps): void
abstract move(offsetX: number, offsetY: number): void
abstract update(props: ShapeProps): InstantShape
abstract zoom(zoomScale: number): void
abstract getBound(): Rect
```

The base class provides rectangular `contains()`, `getCenterPoint()`, `applyUpdate()`, coordinate helpers for zoom, and style application. Non-rectangular geometry should override `contains()`.

`applyUpdate(props, updateGeometry?)` runs the optional geometry callback synchronously after layer validation and before notifying the owning Child. `Rectangle`, `Polygon` and `SpatialBox` use this same public method.

## Additional AnimatedShape protocol

| Method | Responsibility |
| --- | --- |
| `getTransProps()` | List recursively interpolated fields |
| `intermediateState(before, after, ratio, type)` | Create an intermediate Shape |
| `zeroShape(shapeFramesMap)` | Create a transparent zero frame |
| `childSameAs(shape)` | Compare subclass geometry and content |

`AnimatedShape.transition.type` and the easing argument to `intermediateState`
can be `undefined`. Custom shapes and TypeScript callers that read the easing
name should handle that case. Bounded progress continues to use the current
timeline segment's easing when the ending segment supplies none.

See [Custom Shapes](../advanced/custom-shapes.md) for implementation guidance.

## Current limitations

- `Line.contains()` and `StayText.contains()` currently always return false;
- `Point.getBound()` is not implemented, so an appended Point throws during normal rendering;
- `Circle` does not extend `AnimatedShape` and cannot be used directly as a timeline keyframe;
- `Root` is exported from the package entry point but is an internal runtime boundary Shape and should not normally be constructed by application code.

These limitations affect basic rendering as well as hit testing, Child bounds, history, and scene transfer. Do not hide them with type assertions.
