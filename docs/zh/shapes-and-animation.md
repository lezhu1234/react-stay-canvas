# Shape 与动画

[English](../en/shapes-and-animation.md) · [文档首页](./README.md) · [核心概念](./core-concepts.md)

Shape 负责几何、绘制、命中和自身状态；Child 负责把一个或多个 Shape 组织成可查询、可整体移动的场景对象。静态绘制和关键帧动画共用同一套 Shape，但它们进入场景的方式不同：

- 静态内容通过 `tools.appendChild(...)` 加入场景；
- 时间线内容先通过 `tools.createChild(...)` 创建 `StayAnimatedChild`，再追加关键帧；
- 动画不会自己启动，调用方必须用 `tools.progress({ timeMs })` 指定当前时间。

## 内置 Shape 的当前能力

| Shape | 主要参数 | 默认命中 | 关键帧插值 | 说明 |
| --- | --- | --- | --- | --- |
| `Rectangle` | `x`、`y`、`width`、`height` | 是 | 是 | `x`、`y` 表示左上角 |
| `SpatialBox` | `x`、`y`、`width`、`height`、`depth` | 是，按已绘制的表面 | 是 | 正交投影适配布局矩形，深度默认为初始宽度 |
| `ViewportBackground` | `fillConfig` | 否 | 是 | 覆盖整个二维画布，内容边界为空 |
| `Circle` | `x`、`y`、`radius` | 是 | 否 | 使用普通坐标进行圆形半径命中 |
| `Line` | `x1`、`y1`、`x2`、`y2` | 否 | 是 | 可用 `nearPoint` 做自定义线段命中 |
| `StayText` | `x`、`y`、`text`、`font` | 否 | 是 | `(x, y)` 始终是由 `textAlign` 和 `textBaseline` 定义的 Canvas 文字锚点 |
| `StayImage` | `image`、`x`、`y`、`width`、`height`、`opacity` | 是 | 是 | 继承矩形边界；应在图片加载后创建 |
| `Point` | `x`、`y` | 否 | 否 | 仅可作为几何工具；追加后会因 `getBound()` 未实现而在渲染时抛错 |
| `Path` | `points`、`strokeConfig.lineWidth` | 是 | 否 | 使用原生 `Path2D` 描边，端帽和连接默认采用圆形 |
| `Polygon` | `points`、`fillRule` | 是 | 否 | 闭合可填充区域；至少需要三个点 |

这里的“默认命中”指 `Child.containsPointer()` 是否能直接依赖该 Shape 的 `contains()`。一个 Child 只要有任意一个 Shape 命中，就会命中整个 Child。因此常见做法是把不可命中的文字或线条，与一个透明度很低或可见的 `Rectangle` 放在同一个 Child 中，由矩形提供稳定命中区域。

`Path` 根据路径点建立一条原生 `Path2D` 中心线，并通过 `context.stroke()` 绘制。`strokeConfig.lineWidth` 是唯一宽度来源；不接受 `fillConfig`。边界会在所有点的坐标极值上向四周扩张半线宽；命中会先检查边界，再比较指针到最近线段的距离。空路径、单点、重复点和多段折线都具有明确的静态几何语义；缩放会同时缩放路径点与线宽。

`Polygon` 会把最后一个点闭合到第一个点，同时接受 `fillConfig` 与 `strokeConfig`。它至少需要三个点，并会持有传入坐标的副本，因此之后修改输入数组不会改变 Shape。`fillRule` 默认为 `"nonzero"`，也支持 `"evenodd"`。命中检测采用与 Canvas 填充相同的规则，并把边界上的点视为命中。边界、面积、质心、移动、缩放、更新和复制都基于这份闭合几何。

`StayText` 的坐标语义与 Canvas 一致：默认 `start + alphabetic` 把 `(x, y)` 作为左侧字母基线锚点；需要把文字放在某个视觉中心时，传入相同中心坐标并设置 `textAlign: "center"`、`textBaseline: "middle"`。文字绘制、包围盒、移动、缩放和关键帧插值使用同一个锚点。`offsetXRatio` 和 `offsetYRatio` 会在该锚点基础上按文字宽高继续偏移。

## 注册形状过渡模块

`wrapSceneShape(nativeShape, effect, registry?)` 返回供现有关键帧和场景事务使用的 `AnimatedShape`。默认只读注册表独立匹配 `crossfadeTransition`（交叉淡化）、`textGlyphTransition`（文字与字体转换）、`morphTransition`（原生插值）模块。文字内容、字体族、字重、样式或对齐变化时同时绘制旧、新字形，并使用原生采样连续改变位置、字号和颜色；其他文字和形状直接复用自身的 `intermediateState`，包括自定义形状。端点、复制的元数据与比较函数、图层和绘制顺序保持原有语义，中途打断保留全部绘制组成部分，没有固定数量上限。

```ts
const target = wrapSceneShape(new StayText({
  x: 160, y: 80, text: "就绪", fillConfig: { color: { r: 20, g: 80, b: 140, a: 1 } },
  transition: { durationMs: 300, type: "linear" },
}), "morph")
```

包装时直接接管几何，场景准备负责独立复制；包装形状的交互存储初始为空，需要时可赋值 `wrapper.shapeStore = new Map(nativeShape.shapeStore)`。`wrapSceneSubmission` 包装整组时间线帧。使用 `createShapeTransitionRegistry([customModule, ...defaultShapeTransitionRegistry.modules])` 添加模块；每个 `ShapeTransitionModule` 提供唯一 `id`、`contractVersion: 1`、`matches(pair)` 和 `sample(sample)`。注册时复制并冻结模块描述，优先选择首个匹配；重复标识、不支持的契约版本和无法匹配的状态对明确报错。效果标识接受字符串，添加第三种效果无需修改采样入口或已知形状构造函数列表。

`ViewportBackground` 在同一包装与注册流程中绘制实际二维画布表面，支持尺寸调整和裁剪区域截图。请放在内容下方的独立仿射背景 Child 中；它没有可命中的区域，内容边界宽高均为零，计算内容适配和是否可保存时应排除它。若与内容放在同一个 Child，普通边界合并仍会包含背景原点。`shouldCullByBounds()` 默认返回 `true`，背景关闭边界筛选，包装形状传递该能力，避免相机平移后背景消失。动效工作室集成通过编辑、拖动时间轴和帧截图验证包装文字。

## 样式与绘制顺序

所有 Shape 都接受一组通用属性：

```ts
const rectangle = new Rectangle({
  x: 24,
  y: 32,
  width: 160,
  height: 96,
  layer: 1,
  zIndex: 10,
  fillConfig: {
    color: { r: 54, g: 108, b: 220, a: 0.18 },
  },
  strokeConfig: {
    color: { r: 54, g: 108, b: 220, a: 1 },
    lineWidth: 2,
    dash: [8, 4],
    lineCap: "round",
  },
  globalConfig: {
    gco: "source-over",
  },
})
```

- `layer` 决定 Shape 绘制到哪一个原生 `<canvas>`；
- 同一层内按 `zIndex` 排序；
- 颜色使用 `{ r, g, b, a }`，其中 RGB 范围为 0–255，`a` 范围为 0–1；
- `strokeConfig` 控制描边；`fillConfig` 控制填充；
- `globalConfig.gco` 对应 Canvas 2D 的 `globalCompositeOperation`。

一个 Child 可以跨多个 layer。Child 的查询、移动和删除仍然是整体操作，但每个 Shape 会在自己的层上绘制。

## 一个 Child 包含多个 Shape

传入数组适合“主体 + 标签”这类顺序不需要稳定名称的组合：

```ts
const child = tools.appendChild({
  id: "node-a",
  className: "node:selected",
  shape: [
    new Rectangle({
      x: 40,
      y: 40,
      width: 140,
      height: 80,
      fillConfig: { color: { r: 230, g: 238, b: 255, a: 1 } },
    }),
    new StayText({
      x: 72,
      y: 82,
      text: "Node A",
      fillConfig: { color: { r: 25, g: 32, b: 45, a: 1 } },
    }),
  ],
})
```

`child.shape` 始终返回第一个 Shape。需要稳定访问多个 Shape 时，传入 `Map`：

```ts
const shapes = new Map([
  ["body", new Rectangle({ x: 40, y: 40, width: 140, height: 80 })],
  ["label", new StayText({ x: 72, y: 82, text: "Node A" })],
])

const child = tools.appendChild({
  id: "node-a",
  className: "node",
  shape: shapes,
})

const label = child.shapeMap.get("label") as StayText | undefined
label?.update({ text: "Renamed" })
```

数组会自动用 `"0"`、`"1"` 等索引作为 `shapeMap` 的键。复制、导出和历史快照都会保留这些键。

## 修改 Shape 属性或 Child 组合

公开更新路径是 Shape 自己的 `update(...)`：

```ts
const child = tools.getChildById<Rectangle>("node-a")
child?.shape.update({
  x: 80,
  width: 180,
  fillConfig: { color: { r: 255, g: 214, b: 153, a: 1 } },
})
```

Shape 的 `update()` 会通知所属 Child 重绘相关 layer：同层更新只标记当前层，修改 `layer` 时会同时标记旧层和新层，旧 Canvas 会自动清除。

修改 Child 级状态或原子替换完整 Shape 组合时，使用 `StayInstantChild.update(...)`。例如，多 Shape 编辑取消时可以整体恢复原组合：

```ts
child.update({
  className: "node:selected",
  shape: originalShapes,
  placement: { type: "affine", x: 24, y: 12 },
})
tools.log()
```

Child id 是稳定标识，不能通过 `update(...)` 修改。该方法会先校验全部替换 Shape 的 layer 与 placement，再修改 Child；同时标记旧、新 layer，并由下一次 `tools.log()` 作为一个历史步骤记录。

`move()` 表示相对位移；连续手势开始前先调用 `moveInit()`，之后可以反复以“相对手势起点”的偏移调用 `move()`：

```ts
child.moveInit()
child.move(24, 12)
```

## 加载图片

`StayImage` 需要一个已经加载的 `HTMLImageElement`，并要求显式传入 `opacity`：

```ts
const image = new Image()

image.onload = () => {
  tools.appendChild({
    className: "photo",
    shape: new StayImage({
      image,
      x: 20,
      y: 20,
      width: 240,
      height: 160,
      opacity: 1,
    }),
  })
}

image.src = "/photo.png"
```

跨域图片要遵守浏览器 Canvas 污染规则。如果后续需要调用 `toDataURL()` 或 `regionToTargetCanvas()`，图片响应必须允许对应的 CORS 使用方式。

传入 `sx`、`sy`、`swidth` 和 `sheight` 可以裁剪源图片。显式裁剪尺寸会在构造、更新和复制时保留；省略时使用图片 natural size。自定义裁剪尺寸目前不会保留到时间线插值帧中。

动画 `StayImage` slice 使用 `opacity` 表示可见状态。`zeroShape()` 生成的图片会在透明度为 `0` 时退出当前渲染帧，随后随透明度插值重新显示，不需要额外设置无意义的 `fillConfig`。

## 显式时间线模型

动画 Child 由多个命名 slice 组成。每个 slice 是同一种 AnimatedShape 的关键帧序列，不同 slice 可以并行推进：

```ts
const card = tools.createChild({
  id: "animated-card",
  className: "animated-card",
})

card.appendKeyFrame(
  "body",
  new Rectangle({
    x: 40,
    y: 80,
    width: 100,
    height: 72,
    fillConfig: { color: { r: 54, g: 108, b: 220, a: 1 } },
    transition: { durationMs: 400, type: "easeOutCubic" },
  }),
)

card.appendKeyFrame(
  "body",
  new Rectangle({
    x: 260,
    y: 48,
    width: 140,
    height: 120,
    fillConfig: { color: { r: 46, g: 137, b: 91, a: 1 } },
    transition: {
      delayMs: 120,
      durationMs: 680,
      type: "easeInOutBack",
    },
  }),
)

tools.progress({ timeMs: 0 })
```

第一次 `appendKeyFrame()` 默认会在 slice 开头插入一个透明的零帧，因此上例会先从透明状态进入第一个可见矩形。请保留这个默认行为：第一帧持续时间非零且关闭零帧时，当前运行时不能安全定位到 `timeMs: 0`。详见[当前限制](./known-limitations.md#动画与历史)。

时间线编辑器可以在不替换 Child 的情况下重新编译一个具名 slice：

```ts
card.replaceSlice("body", nextBodyFrames, false)
tools.progress({ timeMs: playheadMs })
```

`replaceSlice()` 会先校验并编译完整的非空 slice，再一次性替换。编译失败时，旧 slice、`totalDurationMs` 和当前投影 Shape 都保持不变。它沿用第一次 append 的 `prependZeroShape` 约定，并且不会自动 seek；需要显示新时间线时再调用 `progress()`。

需要在保留同一个 Child 的同时整体替换全部具名 slice 时，使用 `replaceTimeline(frameMap, prependZeroShape?)`。它会先编译所有 slice，再一次性提交；新 Map 中没有的名称会被删除，`totalDurationMs` 会重新计算，也可以传入空 Map 清空时间线。任一 slice 编译失败时，整条旧时间线和当前投影都保持不变。它与 `replaceSlice()` 一样不会自动 seek，并会默认添加透明零帧；传入 `false` 可关闭这一行为。

`durationMs` 和 `delayMs` 属于“到达当前关键帧”的 transition：先保持前一帧 `delayMs`，再用 `durationMs` 插值到当前帧。`totalDurationMs` 是所有 slice 中最长的总时长。

### 比较端点中的应用元数据

`shapeStore` 可以保存跟随 Shape 的应用元数据。默认情况下，端点复用会用严格引用相等（`===`）比较每个值，因此两个分别创建的对象即使字段相同，也会被视为不同端点。

如果存储的是不可变值对象，请为所有需要互相比较的 Shape 传入同一个稳定的 `shapeStoreValueEquals` 函数：

```ts
type Binding = { visualId: string; selected: boolean }

const bindingEquals = (before: unknown, after: unknown) => {
  const first = before as Binding | undefined
  const second = after as Binding | undefined
  return first?.visualId === second?.visualId && first?.selected === second?.selected
}

const body = new Rectangle({
  x: 40,
  y: 80,
  width: 100,
  height: 72,
  shapeStore: new Map([["binding", { visualId: "card", selected: true }]]),
  shapeStoreValueEquals: bindingEquals,
})
```

两个端点必须使用同一个函数引用。复制 Shape、插值 Shape 和零 Shape 都会保留这个函数。值相等时，时间线可以复用端点；元数据真正变化时仍会生成新端点，采样得到的 Shape 会使用目标元数据。除非应用显式选择，库不会深度比较任意的 store 值。

## 推进、拖动和播放

库不持有一个自动播放时钟。时间来自你的 UI、媒体时钟或 `requestAnimationFrame`：

```ts
function seek(timeMs: number) {
  tools.progress({ timeMs })
}

let start = performance.now()
let frame = 0

function play(now: number) {
  tools.progress({ timeMs: Math.min(now - start, card.totalDurationMs) })
  if (now - start < card.totalDurationMs) {
    frame = requestAnimationFrame(play)
  }
}

frame = requestAnimationFrame(play)
```

组件卸载或停止播放时，调用方仍应取消自己创建的 animation frame。`progress()` 返回本次绘制更新的 layer 和 Child 信息，可用于调试或外部统计。

`bound: { beforeMs, afterMs }` 可以把当前时间映射到一个子区间，适合时间线裁剪或组合预览：

```ts
tools.progress({
  timeMs: 600,
  bound: { beforeMs: 300, afterMs: 900 },
})
```

## 动画约束

- 只有继承 `AnimatedShape` 并实现插值协议的 Shape 才能进入时间线。上表列出了各内置图形的插值支持。即使两个端点相同，自定义过渡也能在中间改变画面。引擎通过采样图形的 `sameAs()` 判断是否需要重画。
- 关键帧加入后，不要直接修改关键帧 Shape。运行时会警告，缓存和插值结果也可能不符合预期；需要变化时应创建新的关键帧。
- `StayAnimatedChild` 不参与 `log()`、`undo()`、`redo()`。历史快照只能保存某一时刻的静态形状，无法无损恢复整条时间线。
- 静态 Child 可以与动画 Child 共存。`tools.progress()` 会跳过静态 Child，`tools.log()` 会跳过动画 Child。

## 下一步

- [场景与 StayTools](./scene-and-tools.md)
- [自定义 Shape](./advanced/custom-shapes.md)
- [Child 与 Shape API](./api/children-and-shapes.md)
- [Timeline 示例](https://lezhu1234.github.io/react-stay-canvas/#/simple/timeline)
