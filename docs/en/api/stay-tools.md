# StayTools API

[中文](../../zh/api/stay-tools.md) · [Scenes and tools guide](../scene-and-tools.md)

`StayTools` combines `BasicTools`, `InstantTools`, `AnimatedTools`, and the native `webgl` namespace. Every Canvas has static, animated, history, and native-scene tools at the same time; there is no runtime mode to select.

## Children and queries

| Method | Signature summary | Meaning |
| --- | --- | --- |
| `appendChild` | `({ id?, className, shape, placement? }) => StayInstantChild` | Add a static Child; shape may be one value, an array, or a Map |
| `removeChild` | `(childId) => Promise<void> \| void` | Remove a Child; root cannot be removed |
| `hasChild` | `(id) => boolean` | Test existence by id |
| `getChildrenWithoutRoot` | `() => StayInstantChild[]` | Return application Children |
| `getChildById` | `(id) => StayInstantChild \| void` | Read one Child by id |
| `getChildBySelector` | `(selector) => StayInstantChild \| void` | Return the first selector match |
| `getChildrenBySelector` | `(selector, sortBy?) => StayInstantChild[]` | Query and optionally sort matches |
| `getContainPointChildren` | `({ selector, point, ... }) => StayInstantChild[]` | Query Children that hit one point |
| `getChildrenByArea` | `(area, selector?) => StayInstantChild[]` | Query Children with a Shape center inside an area |

`getContainPointChildren` options:

| Field | Default | Meaning |
| --- | --- | --- |
| `selector` | required | String, string array, or function selector |
| `point` | required | Scene-space `ContentPoint` |
| `returnFirst` | `false` | Return at most the first sorted match |
| `sortBy` | — | Hit-result ordering |
| `withRoot` | `true` | Whether root may be returned |

`tools.pickSpatial(point, view = 0)` takes a logical view point and returns `{ childId, shapeName, layer, view, world }` for the topmost presented spatial surface, or `undefined`. The world point belongs to that surface. Composited surfaces use paint order. Each surface resolves its nearest intersection. Offscreen captures leave the displayed frame intact.

`getContainPointChildren` accepts an optional `view`. It resolves the content point into the current view and tests spatial parts with the transforms used when painting. Omitting the view queries spatial parts in the primary view and preserves cross-view 2D queries. Ordinary 2D shapes use their current geometry. Pointer events use the source view automatically.

## Timeline scene transactions

`tools.scene` replaces the Canvas2D timeline Children of one Canvas as one scene revision. Static Children and native WebGL2 Children remain in the shared Child store. Preparation copies and validates every supplied Shape without changing the visible scene. `commit` accepts the prepared scene at the next render frame, then changes the Child set and `tools.scene.revision` together. Matching Children and slices blend from the Shape actually visible at acceptance; new Shapes enter from a transparent zero state and removed Shapes exit to the same transparent zero state. The handoff lasts `durationMs` of render time while the new scene keeps its original playback timeline and can still be sampled with `tools.progress({ timeMs })`.

```ts
const epoch = tools.scene.beginUpdate()
const controller = new AbortController()
const prepared = await tools.scene.prepare(epoch, {
  revision: "display-2",
  resourceRevision: "fonts-2",
  children: [{
    id: "value-1",
    className: "value",
    slices: [{ name: "body", frames: [new Rectangle({
      x: 20, y: 20, width: 80, height: 40,
    })] }],
  }],
}, {
  transitionId: "shape",
  control: { kind: "timeline", durationMs: 180 },
  signal: controller.signal,
})
const receipt = await tools.scene.commit(prepared)
```

For a large scene, pass a `SceneBatchSubmission` with `batches` instead of `children`. Its asynchronous iterable yields arrays of complete timeline Children. Preparation copies and validates each batch before requesting the next one, so the producer can release its temporary Shapes. Child ids must be unique across the entire submission. The prepared handle is returned only after the iterable finishes; no intermediate batch becomes visible.

```ts
const prepared = await tools.scene.prepare(epoch, {
  revision: "display-3",
  resourceRevision: "fonts-2",
  batches: (async function* () {
    for (const section of sections) {
      controller.signal.throwIfAborted()
      yield buildTimelineChildren(section)
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  })(),
}, {
  transitionId: "shape",
  control: { kind: "timeline", durationMs: 180 },
  signal: controller.signal,
})
await tools.scene.commit(prepared)
```

The producer controls batch size and when to yield execution to the browser; merely yielding an array does not yield a browser task. Any producer I/O should use the same abort signal. While batches are pending, the live scene remains available for playback and interaction. Cancellation, a newer update, producer failure, or Canvas destruction releases the pending scene's resources and prevents its commit. The iterable is closed when consumption stops; if its next batch is awaiting external work, that work must settle or observe cancellation before consumption can finish.

`beginUpdate()` invalidates a previous unaccepted update. `cancel(epoch)` and `discard(prepared)` release only that update; repeated calls are harmless. A committed scene stays visible after either call. Concurrent commits of one valid handle return the same result. Handles belong to the Canvas instance that issued them, and copied or forged objects are rejected. If preparation needs external resources, pass a `resourceLease` with the same `resourceRevision`, a current-version check, and a release function; the transaction releases it on cancellation or failure and releases the previous active lease after a successful replacement. `time-domain` control is reserved for a separately installed time capability and is rejected by this timeline implementation.

At the accepting frame, after validation and before replacing the live Children, `commit` cancels any active Pointer Session. The corresponding `dragend` or `moveend` carries `cancelled: true`, `cancelReason: "scene-replacement"`, and the session's last pointer sample; `originEvent` is `Event("scene-replacement")`. This cancellation does not emit a click or an ordinary mouseup. Preparing, discarding, or cancelling an unaccepted update does not itself end the pointer interaction. See [Pointer Sessions](../interaction-and-events.md#pointer-sessions-and-release-outside-the-canvas) for cancellation cleanup.

A slice whose first frame has a nonzero delay or duration must set `prependZeroShape: true`; this creates the invisible starting keyframe before that frame. A first frame that starts immediately can omit it.

### Control one current-to-target interval

`tools.scene.prepareTransition(epoch, target, options)` prepares one complete `SceneStepSubmission` from the currently displayed animated Shapes. It copies each matching current Shape and each supplied target Shape into an offline native timeline; the application does not export the current scene or submit a source step. Preparation does not change the displayed Shapes or their ownership. The source pose is captured during preparation, so pause playback first when the source must stay fixed until acceptance.

```ts
const prepared = await tools.scene.prepareTransition(tools.scene.beginUpdate(), {
  revision: "display-4",
  resourceRevision: "fonts-2",
  durationMs: 180,
  children: [{
    id: "value-1",
    className: "value",
    shapes: new Map([["body", new Rectangle({
      x: 120, y: 20, width: 80, height: 40,
    })]]),
  }],
}, { signal: controller.signal })
await tools.scene.commit(prepared)
tools.progress({ timeMs: 90 }) // midpoint; the existing worker seek/play/pause controls also apply
tools.progress({ timeMs: 180 })
tools.scene.settleTransition()
tools.progress({ timeMs: 0 }) // publish/redraw the retained zero-time scene
```

Acceptance starts this interval at time zero, independently of the previous timeline's sample, and stops any previous worker playback interval. The finite, non-negative `target.durationMs` replaces target Shape delays and durations while preserving native easing, drawing state, layer, stacking order, equality behavior, and `shapeStore` bindings. Child ids and Shape names match tracks; missing tracks enter or exit through their native transparent zero state. A supplied placement is static for the whole new interval; omitted placement preserves the matching current Child placement. Static and WebGL Children remain present. Custom Shapes use their existing `copy()`, zero-state, and interpolation implementations; copies must isolate their mutable drawing state.

`settleTransition()` collapses the active interval to one zero-time frame. At or beyond its endpoint it retains the exact prepared target Shapes and removes exiting tracks and Children. Before the endpoint it retains the displayed native projection without exporting, copying, or rebuilding it. Both paths stop worker playback and reset the native sample to zero; the caller uses the usual progress or worker sampling command to publish that state. No earlier frames or application history are retained. Calling it without an active interval has no effect.

Preparation, cancellation, stale-update rejection, commit-frame validation, and resource leases follow the same transaction rules as `prepare`. Source leases are released at endpoint settlement. A pose retained mid-interval may still refer to source resources, so its leases remain owned until that pose is replaced or the Canvas is destroyed, without retaining the old timeline or unused targets. Only the current target lease determines resource validity for subsequent `appendStep` calls. `cancel` and `discard` affect an unaccepted preparation; they do not undo a committed interval. To stop a committed interval at its displayed pose, pause and settle it. An independent offline `prepare`/`sample`/`discard` does not replace or forget the active controlled interval. Existing full-timeline `prepare`, render-time handoff, and history-preserving `appendStep` keep their behavior.

This interface serves a scene that keeps one current pose and one temporary target. Motion Studio owns an editable history of keyframes, so its seek and import flows continue to use the full-timeline interfaces. Controlled single-target integration coverage belongs to the Stay application; the existing library examples do not yet contain a matching complete user flow.

### Fit exiting content into its owner

`setSceneExitOwner(shape, { childId, shapeName })` explicitly associates a Shape with its enclosing surface in a finite container hierarchy; `sceneExitOwner(shape)` reads that reference. Both are exported by the main and worker entrypoints. The reference travels with each Shape's `shapeStore`, including copies and offline samples.

```ts
setSceneExitOwner(node, { childId: "call-card", shapeName: "surface" })
```

When that Shape disappears, scene preparation follows its source ownership chain to a surface still present in the target. It uniformly fits the source surface into the target surface, centers it, and applies that mapping to the disappearing Shape's native zero state. Exit geometry uses the target owner's easing. Wrapped compositions move every visible component, retaining component opacity while native paint alpha fades; retained Shapes keep their chosen transition. References must use the same Child placement coordinate space. A reference names a surface Shape, rather than the Child's combined bounds.

This applies to controlled transitions, complete steps, append, offline sampling and replacement handoff. If no owner is declared or the whole owner chain exits, the existing native fade applies. A pause retains the displayed geometry and ownership for the next transition; endpoint settlement still removes exits. Stay owns the complete integration flow covering playback, reverse dragging, interruption, capture and selection; this API does not add application keyframe history.

### Read an offline animation sample

`tools.scene.sample(prepared, timeMs)` returns independent `SceneStepChild` geometry at a time in the prepared target's own timeline. It uses the same native interpolation as playback, restores the offline projection afterward, and does not publish the target or change the visible scene, pointer interaction, viewport, history, or playback clock.

```ts
const sample = tools.scene.sample(prepared, 0)
// Use sample geometry for an offline picture, then release the preparation.
tools.scene.discard(prepared)
```

The handle must still be the current, resource-valid preparation of this Canvas, before `commit`. Time must be finite and inside the target's interval. Cancellation, replacement, discard, commit, and destruction end this sampling capability. Sampling does not extend the preparation's lifetime: call the existing `commit` or `discard` when finished.

Sampling uses the existing Shape `copy()` contract: geometry, library-owned mutable drawing state, and the outer `shapeStore` Map are independent. Arbitrary application-owned values inside that Map retain shared identity. Custom Shapes must copy their own mutable data according to their data model; see [Independent copies](../advanced/custom-shapes.md#independent-copies).

## Native WebGL2 scene

`tools.webgl` manages native Mesh children in the same instance and identity store as Canvas2D Children. A `StayWebGLChild` owns an ordered Mesh list on one WebGL2 layer; its Mesh geometry, model matrix, and material are CPU-authoritative and mutations invalidate that layer.

`Mesh` defaults to an opaque `UnlitMaterial`. Use explicit non-zero per-vertex normals with `LambertMaterial`, `StandardMaterial`, or `GlassMaterial`; normals are copied, normalized in the shader, and transformed with the model matrix's inverse transpose. Material values are immutable, so replace one with `mesh.setMaterial()` rather than sharing mutable material state:

```ts
const mesh = new Mesh({
  geometry: {
    positions: [-1, -1, 0, 1, -1, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
  },
  material: new LambertMaterial({ color: [0.2, 0.55, 0.9, 1] }),
  castShadow: true,
  receiveShadow: true,
})

const polished = new StandardMaterial({
  color: [0.72, 0.76, 0.8, 1],
  metallic: 0.08,
  roughness: 0.28,
})

const glass = new GlassMaterial({
  color: [0.6, 0.85, 1, 0.2],
  ior: 1.46,
  roughness: 0.24,
  thickness: 0.18,
  attenuationColor: [0.72, 0.9, 1],
  attenuationDistance: 0.8,
})
mesh.setMaterial(glass)
```

`ImageTexture` deep-copies row-major sRGB RGBA8 pixels. Its `alphaMode` defaults to `"opaque"`, which requires every alpha byte to be `255` and is consumed by `ImageMaterial` in the opaque pass. `alphaMode: "straight"` preserves unassociated RGB plus linear coverage alpha and is consumed by `TransparentImageMaterial`. Both image materials require one top-origin UV pair per vertex and do not require normals:

```ts
const texture = new ImageTexture({
  width: 2,
  height: 1,
  alphaMode: "straight",
  data: new Uint8Array([
    255, 255, 255, 255,
    255, 255, 255, 0,
  ]),
})
const decal = new Mesh({
  geometry: { positions, uvs, indices },
  material: new TransparentImageMaterial({ texture }),
  castShadow: false,
})
```

The transparent upload derives premultiplied-linear texels from the straight sRGB CPU snapshot before sRGB encoding, so hardware filtering and mip generation preserve coverage without dark fringes. The shader samples that premultiplied result directly. `TransparentImageMaterial` is unlit, has no tint or sampler options, does not receive lighting or shadows, and rejects `castShadow: true`; use Glass when scene-color refraction, reflection, or transmissive shadows are required. Texture sampling is currently fixed to clamped bilinear filtering with trilinear mip selection.

`UnlitMaterial`, `LambertMaterial`, and `StandardMaterial` are opaque and require color alpha `1`. `StandardMaterial` uses metallic-roughness lighting. `metallic` defaults to `0`, `roughness` defaults to `1`, and both must be from `0` to `1`. Lambert, Standard, and Glass consume directional and point lights; Standard also consumes directional shadows, the camera view, and an optional `EnvironmentMap`, while continuing to write depth in the opaque pass. Point-light radiance uses `intensity / distance²`; a configured `range` multiplies it by `clamp(1 - (distance / range)^4, 0, 1)`. Replacing a Standard material changes only CPU material values and shader uniforms; it does not advance the geometry revision.

Material and Light RGB values are authored as sRGB display colors. The renderer converts every material and light color to linear values before shading, stores opaque and premultiplied transparent results in one linear scene target, and encodes the completed frame to sRGB only in the final output pass. Alpha remains linear coverage. `GlassMaterial.attenuationColor` is also linear because it represents a physical transmission ratio rather than a display color.

`GlassMaterial` requires alpha strictly between `0` and `1`, `ior` greater than `1` (default `1.5`), `roughness` from `0` to `1` (default `0`), and non-negative `thickness` in world units (default `0.1`). The renderer uses those values for Fresnel response, directional- and point-light specular highlights, and screen-space refraction through the layer's opaque WebGL2 scene color. Refraction displaces the current fragment by the projected difference between refracted and unrefracted travel, and falls back to the undisplaced sample when that path leaves the scene-color target. Roughness selects progressively filtered scene-color and environment mip levels; zero is sharp and one selects the broadest available blur. A zero thickness keeps transmission and Fresnel shading but samples the undisplaced screen position.

Volume absorption follows Beer-Lambert transmission. `attenuationColor` is the RGB color that remains after traveling `attenuationDistance` world units, so transmission for a channel is `attenuationColor ** (thickness / attenuationDistance)`. The attenuation color defaults to white. Omitting `attenuationDistance` means infinite distance and therefore no absorption. A supplied distance must be positive and finite; attenuation channels must be finite values from `0` to `1`. `color` remains the boundary tint, while attenuation describes loss inside the volume. The current material treats `thickness` as the complete travel distance rather than deriving it from mesh geometry or a thickness texture.

Scene-color refraction is intentionally layer-local: it can bend opaque WebGL2 Meshes rendered earlier in the same layer. Non-empty scenes render into a persistent linear RGBA8 color target with a shared depth buffer. The target retains the context's available MSAA sample count when RGBA8 and depth support it. Before a non-empty transparent queue, opaque color is resolved and mipmapped so Glass can sample it without framebuffer feedback; the complete linear frame is resolved once more and presented to the browser. A frame without transparent Meshes needs only the final resolve. The output pass adapts to the context's alpha and premultiplied-alpha attributes.

When the WebGL2 layer config supplies an `EnvironmentMap`, its RGBA8 bytes are interpreted as sRGB. Standard and Glass sample the hardware-decoded texture along the world-space equirectangular reflection direction and select a mip LOD with their roughness. The environment belongs to layer display state, not Material History or scene transfer. Refraction still cannot sample DOM/CSS content behind the Canvas or other transparent Meshes. The current linear target remains LDR RGBA8: it does not preserve radiance above `1`, provide exposure or tone mapping, use HDR prefiltered radiance, or implement physical multi-surface transmission.

The renderer draws opaque Meshes first. Glass and TransparentImage Meshes share one transparent queue: they keep depth testing, disable depth writes, use premultiplied-alpha blending, and are stable-sorted back to front by their transformed local bounding-box center in camera view space. This is standard object-level transparency: separate non-intersecting surfaces compose predictably, while intersecting transparent Meshes and self-overlapping geometry may require geometry splitting or a future order-independent transparency path.

Shadow behavior is explicit CPU Mesh state. `castShadow` and `receiveShadow` both default to `false`; update them with `setCastShadow()` and `setReceiveShadow()`. A lit receiver samples the layer's directional shadow maps, and Glass can both receive and cast directional shadows. PointLight does not cast shadows yet, so these flags do not occlude its contribution. `DirectionalLight.shadow.filterRadius` controls the fixed 3×3 PCF tap radius in shadow-map texels: it defaults to `1`, while `0` collapses all taps to the minimum bilinear hardware-comparison footprint. Increasing it softens the edge without allocating another render target; `mapSize` and the configured shadow frustum still determine how much world space one texel covers. Opaque casters block direct light; a Glass caster multiplies its existing boundary transmission (`1 - color alpha`) by the same Beer-Lambert RGB computed from `attenuationColor`, `attenuationDistance`, and `thickness`. The RGB part of `color` remains a boundary tint and is not a second shadow-color source. The current bounded shadow-map model stores only the nearest Glass caster at each light-space texel; overlapping transmissive volumes do not accumulate yet. Opaque occlusion is kept in a separate depth map, so an opaque caster still blocks light when it lies behind a Glass caster. Shadow flags are preserved by History and scene transfer without changing geometry revisions.

Without any configured lights, Lambert renders dark. Standard can still show reflection from a configured EnvironmentMap. Glass keeps scene-color transmission and its Fresnel edge, but the directly lit portions of both materials are dark. Add ambient, directional, or point light when direct or diffuse surface lighting is wanted instead of relying on a hidden default rig.

| Method | Meaning |
| --- | --- |
| `webgl.appendChild({ id?, className, layer, meshes? })` | Add one native Mesh Child to a configured WebGL2 layer |
| `webgl.removeChild(id)` | Remove the native Child and release its subscriptions/GPU cache entries |
| `webgl.hasChild(id)` / `getChildById(id)` | Query native identity without mixing it into Shape-only helpers |
| `webgl.getChildBySelector(selector)` | Return the first native selector match |
| `webgl.getChildrenBySelector(selector, sortBy?)` | Query native Children using the shared selector language |
| `webgl.exportChildren(children)` | Capture deep-owned CPU Mesh fragments with source ids |
| `webgl.importChildren(fragment)` | Materialize new Child ids and independent Mesh state |

`Mesh`, `UnlitMaterial`, `LambertMaterial`, `StandardMaterial`, `GlassMaterial`, `ImageMaterial`, `TransparentImageMaterial`, `ImageTexture`, `EnvironmentMap`, `AmbientLight`, `DirectionalLight`, `PointLight`, `PerspectiveCamera`, `StayWebGLChild`, and the minimal Matrix4 helpers are exported from the package root. GPU programs, VAOs, buffers, scene-color/environment/shadow targets, shaders, and layer runtimes remain internal. WebGL2 Child picking/raycast, point-light shadows, material tint or programmable samplers, PBR/normal/roughness/thickness textures, multi-layer transmissive shadows, order-independent transparency, and Canvas capture are not part of this surface yet.

## State and display

| Method | Meaning |
| --- | --- |
| `switchState(state)` | Change Canvas/Listener state and clear stateStore |
| `getAvailiableStates(selector)` | Return known states matching an expression; the public name retains its current historical spelling |
| `changeCursor(cursor)` | Set the top Canvas cursor |
| `refresh()` | Force every layer to redraw |

## Scene transforms

### Coordinate conversion

`tools.coordinates` is the unified conversion surface for the three global Client, View, and Content spaces. It does not own a second viewport state; every call uses the current Canvas display metrics and current viewport.

| Method | Meaning |
| --- | --- |
| `clientToView(point)` | Browser Client point → Canvas View point |
| `viewToClient(point)` | Canvas View point → browser Client point |
| `viewToContent(point)` | View point → current scene Content point |
| `contentToView(point)` | Content point → current Canvas View point |
| `clientToContent(point)` | Browser Client point → current scene Content point |
| `contentToClient(point)` | Content point → browser Client point, suitable for DOM overlays |
| `viewVectorToContent(vector)` | View displacement → Content displacement; applies scale but not translation |
| `contentVectorToView(vector)` | Content displacement → View displacement; applies scale but not translation |

The package root also exports `ClientPoint`, `ViewPoint`, `ContentPoint`, `ViewVector`, `ContentVector`, `ViewRect`, and `ContentRect`. These are zero-runtime-cost weak branded types: plain coordinate and rectangle values remain compatible with existing APIs, while values returned with a known space cannot be passed to a different space by mistake. Points and vectors are also distinct because point conversion includes translation and vector conversion does not.

`tools.coordinates` reads the latest viewport when it is called. By contrast, event `e.point` is the Content point captured for that input sample; it stays stable even when an earlier Listener changes the viewport during the same dispatch.

### Project world points and construct picking rays

Both `react-stay-canvas` and `react-stay-canvas/worker` export `projectWorldPoint` and `viewRay`. Pass the same camera view-projection matrix and `ViewRect` in logical View units to both functions. The rectangle starts at its top-left corner `(x, y)`, with positive axes pointing right and down. Get a fresh matrix when the camera pose, projection settings, or rendering aspect ratio changes.

```ts
import { PerspectiveCamera, projectWorldPoint, viewRay } from "react-stay-canvas"

const camera = new PerspectiveCamera({ position: [0, 0, 3], target: [0, 0, 0] })
const viewport = { x: 40, y: 20, width: 800, height: 400 }
const matrix = camera.getViewProjection(viewport.width / viewport.height)
const pixel = projectWorldPoint(matrix, viewport, [0, 0, 0])
const ray = pixel && viewRay(matrix, viewport, pixel)
```

- `projectWorldPoint(matrix, viewport, worldPoint)` takes a world-space `Vector3` and returns `{ x, y, depth }`. The world origin in this example projects to `(440, 220)` in View units. `depth` is WebGL normalized device z, with `-1` at the near plane and `1` at the far plane. Finite results can fall outside the viewport or the clipping depth range.
- `viewRay(matrix, viewport, viewPoint)` returns `{ near, far }`. Each `Vector3` is a world-space intersection with the corresponding clipping plane. For browser pointer input, use `tools.coordinates.clientToView(point)` to obtain a `ViewPoint`. The function constructs the ray without testing it against native `StayWebGLChild` objects or `Mesh` geometry.

The rectangle must have finite coordinates and positive finite dimensions. The matrix must contain 16 column-major entries. Both functions return `undefined` if these requirements fail, the homogeneous component `w` is nonpositive, or the result is non-finite. `viewRay` also returns `undefined` for a singular matrix.

### Non-destructive Child placement

`appendChild()` and `createChild()` accept one optional discriminated placement. `{ type: "affine", x, y, rotation, scaleX, scaleY, skewX, skewY, origin }` is the semantic form; `{ type: "affine", matrix: { a, b, c, d, e, f } }` is its raw equivalent. `{ type: "projective", matrix: { m00, ..., m22 }, domain }` defines a finite perspective plane.

`child.setPlacement(placement)` replaces the complete placement. `child.placement` returns a snapshot; `child.toLocalPoint(contentPoint)` and `child.toContentPoint(localPoint)` cross the local boundary explicitly and return `undefined` outside a projective domain. Matrices must be finite and invertible. Static placement participates in history and scene transfer; animated placement interpolation is not yet supported.

`projectivePlacementFromQuad(domain, quad)` constructs that projective placement from a finite local rectangle and named `topLeft`, `topRight`, `bottomRight`, and `bottomLeft` Content corners. It rejects non-finite, degenerate, or horizon-crossing mappings; raw matrices remain available for callers that already own the homography.

### Non-destructive viewport

`tools.viewport` changes how Content is displayed in the View without mutating Child/Shape geometry or writing history:

| Method | Meaning |
| --- | --- |
| `get()` | Return a `{ x, y, scale }` snapshot |
| `panBy(viewMovement)` | Accumulate a `ViewVector` display offset |
| `zoomBy(factor, contentAnchor?)` | Zoom by a positive factor; the anchor is the `ContentPoint` whose display position stays fixed, defaulting to the View center |
| `fit(contentBounds, { padding? })` | Uniformly scale and center one `ContentRect` inside the current View; padding is measured in View pixels |
| `reset()` | Restore `{ x: 0, y: 0, scale: 1 }`, subject to min/max limits |
| `restore(state)` | Restore a previous snapshot and clamp its scale to configured limits |
| `toClientPoint(contentPoint)` | Compatibility entry point for `coordinates.contentToClient()` |

The projection is `View = Content × scale + (x, y)`. `fit()` is an explicit one-shot operation: it does not select Children and is not rerun after append, import, or resize. Configured scale limits take precedence over fitting, while the requested bounds remain centered. Bounds may have zero width or zero height, but not both. Every method synchronously returns the new read-only snapshot; the Renderer uses one coordinate snapshot to repaint all dirty layers on the next frame.

The package root also exports two stateless rectangle helpers. `unionRects(rects)` returns the axis-aligned union or `undefined` for an empty iterable and preserves the input rectangle type. `fitRect(source, target)` returns the uniform scale and centered rectangle while preserving the target rectangle type. This keeps known View/Content brands intact through helper composition. Viewport fitting and region capture share this calculation; applications remain responsible for choosing which Child bounds represent their business scene.

### Destructive scene transforms

| Method | Meaning |
| --- | --- |
| `moveStart()` | Snapshot the whole-scene movement origin |
| `move(offsetX, offsetY, filter?)` | Pan the scene; filter may exclude non-root Children |
| `zoom(deltaY, center, filter?)` | Zoom around a Canvas-local point |
| `reset()` | Apply the current root-based inverse transform; not reliable after a scene move |

These legacy methods directly mutate Child/Shape coordinates. They are batch geometry operations, not viewport controls. `move()`, `zoom()`, and `reset()` return a Promise resolved on the next runtime tick; it does not mean the browser compositor has completed a frame. `reset()` is not a reliable restore-to-initial-state operation after scene movement; see [Current limitations](../known-limitations.md#scene-operations).

## History

| Method | Meaning |
| --- | --- |
| `canUndo()` | Return whether a committed item can currently be undone |
| `canRedo()` | Return whether a committed item can currently be redone |
| `log()` | Commit pending static-Child diffs and adapted application state as one history item |
| `undo()` | Undo one item; logs when none remain |
| `redo()` | Redo one item; logs when none remain |
| `resetHistory()` | Clear undo/redo and use the current static scene as the new baseline |

Canvas2D and WebGL2 static Children participate in the same History transaction and id namespace. An optional `historyAdapter` on `StayCanvas` adds application-owned snapshots to those same items. Camera, EnvironmentMap, and Light changes are layer display state and are not recorded. Animated Children do not participate in history. See [Scenes and tools: History transactions](../scene-and-tools.md#history-transactions) for boundaries and examples.

`canUndo()` and `canRedo()` are read-only cursor queries for controls such as disabled toolbar buttons. Pending mutations do not change their result until `log()` commits an item. After `undo()`, redo remains available until `redo()`, `resetHistory()`, or a divergent `log()` discards that tail.

## Animation

| Method | Signature summary | Meaning |
| --- | --- | --- |
| `createChild` | `({ id?, className, placement? }) => StayAnimatedChild` | Create and append an animated Child with an optional static placement |
| `progress` | `({ timeMs, bound?, beforeDrawCallback?, afterDrawCallback? }) => DrawReturn` | Advance animated Children and draw immediately |

`DrawReturn`:

```ts
interface DrawReturn {
  updatedLayers: number[]
  updatedChilds: Array<{
    child: StayInstantChild
    shapes: InstantShape[]
  }>
}
```

## Scene transfer and output

| Method | Meaning |
| --- | --- |
| `exportChildren({ children, area? })` | Capture current Shapes as a reusable `SceneFragment` |
| `importChildren(scene, targetArea?)` | Materialize a fragment at equal aspect ratio with new runtime ids |
| `regionToTargetCanvas({ area, targetSize?, children, progress? })` | Aspect-fit a region onto a new HTMLCanvasElement; optionally capture an animation frame without changing playback |

`CaptureSceneProps` is the export input. `SceneFragment` contains an `area` and Child fragments with `sourceId`, `className`, `shapes`, and `placement`. `sourceId` is correlation metadata; it is not reused as the imported Child id.

Scene transfer captures common Shape state and independently owned style containers. It intentionally captures only the current projection of an Animated Child and is not a timeline serialization format.

Native Mesh transfer is separate because it has no 2D area/placement transform: use `tools.webgl.exportChildren()` and `tools.webgl.importChildren()`. Camera, EnvironmentMap, and Light state is owned by the target layer config and is not included.

## Actions and Listeners

| Method | Meaning |
| --- | --- |
| `triggerAction(originEvent, triggerEvents, payload)` | Route manual actions from an explicit native Event, plain action data, and business payload |
| `deleteListener(name)` | Delete a named Listener |

```ts
tools.triggerAction(
  new Event("save"),
  { save: { info: { state: "editing" } } },
  { documentId: "doc-1" },
)
```

`triggerEvents.*.info` cannot be a native Event; native Events from another iframe realm are rejected as well. See [Trigger actions manually](../interaction-and-events.md#trigger-actions-manually) for the full contract.
