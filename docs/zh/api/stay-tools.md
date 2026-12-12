# StayTools API

[English](../../en/api/stay-tools.md) · [场景与工具指南](../scene-and-tools.md)

`StayTools` 组合了 `BasicTools`、`InstantTools`、`AnimatedTools` 与原生 `webgl` namespace。每个 Canvas 都同时拥有静态、动画、历史和原生场景工具；不存在需要选择的运行模式。

## Child 与查询

| 方法 | 签名摘要 | 说明 |
| --- | --- | --- |
| `appendChild` | `({ id?, className, shape, placement? }) => StayInstantChild` | 添加静态 Child；shape 可为单个、数组或 Map |
| `removeChild` | `(childId) => Promise<void> \| void` | 删除 Child；root 不可删除 |
| `hasChild` | `(id) => boolean` | 按 id 判断存在 |
| `getChildrenWithoutRoot` | `() => StayInstantChild[]` | 返回应用 Child |
| `getChildById` | `(id) => StayInstantChild \| void` | 按 id 取一项 |
| `getChildBySelector` | `(selector) => StayInstantChild \| void` | 返回 selector 的第一项 |
| `getChildrenBySelector` | `(selector, sortBy?) => StayInstantChild[]` | selector 查询并可排序 |
| `getContainPointChildren` | `({ selector, point, ... }) => StayInstantChild[]` | 查询命中指定点的 Child |
| `getChildrenByArea` | `(area, selector?) => StayInstantChild[]` | 查询 Shape 中心位于区域内的 Child |

`getContainPointChildren` 选项：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `selector` | 必填 | string、string[] 或函数 selector |
| `point` | 必填 | `ContentPoint` 场景坐标 |
| `returnFirst` | `false` | 是否最多返回排序后的第一项 |
| `sortBy` | — | 命中结果排序 |
| `withRoot` | `true` | 是否允许返回 root Child |

`tools.pickSpatial(point, view = 0)` 接受逻辑视图坐标，返回最后一次成功绘制的最上方空间表面的 `{ childId, shapeName, layer, view, world }`。没有命中时返回 `undefined`。`world` 使用该表面的世界坐标。跨表面按画布合成顺序判断，每个表面自行求最近交点。离屏输出不替换屏幕记录。

`getContainPointChildren` 接受可选的 `view`，用当前视口将内容点还原为视图点，再按绘制时的变换查询三维部件。省略时查询主视图的三维部件，二维维持原来的跨视图查询。二维形状仍用当前几何。普通指针事件自动使用来源视图。

## 关键帧场景事务

`tools.scene` 一次替换同一 Canvas 中的二维关键帧 Child，静态 Child 和原生 WebGL2 Child 仍留在唯一的 Child 存储中。准备阶段复制并校验全部 Shape，不修改当前画面。`commit` 在下一绘制帧接受准备结果，同时发布新的 Child 集合和 `tools.scene.revision`。同 ID、同 slice 的 Child 从接受时实际可见的 Shape 续接；新增 Shape 从透明零状态进入，移除的 Shape 则退出到零状态。过渡持续 `durationMs` 的绘制时间，新场景仍保持原来的回放时间线，可继续用 `tools.progress({ timeMs })` 采样。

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

较大的场景可使用 `SceneBatchSubmission`，以 `batches` 代替 `children`。异步迭代器每次返回一组具有完整时间线的 Child；准备流程复制并校验当前批次后才请求下一批，生产者因此不必一直保留临时 Shape。Child id 在整个提交中必须唯一。只有全部批次结束后才返回可提交句柄，中途的批次不会显示。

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

生产者决定批次大小以及何时将执行权交还浏览器；仅 `yield` 数组不会结束当前浏览器任务。生产者自身的网络或资源等待应使用同一个取消信号。等待批次期间，当前场景仍可播放和交互。取消、更新替换、生产者失败或 Canvas 销毁会释放候选场景资源，并使它无法提交。停止消费时会关闭迭代器；如果下一批正在等待外部工作，该工作须结束或响应取消后，消费过程才能结束。

`beginUpdate()` 使前一个尚未接受的更新过期。`cancel(epoch)` 和 `discard(prepared)` 只释放本次更新，重复调用没有额外影响；已提交场景不会因此回滚。同一有效句柄的并发提交共享结果。句柄只属于签发它的 Canvas 实例，复制或伪造对象会被拒绝。外部资源可用同一 `resourceRevision` 的 `resourceLease` 提供版本检查和释放方法；取消或失败只释放本次租约，成功替换后才释放旧活场景的租约。`time-domain` 控制需另行安装时间能力，当前关键帧实现会明确拒绝。

在接受帧通过校验后、替换活 Child 前，`commit` 会取消当前 Pointer Session。对应的 `dragend` 或 `moveend` 携带 `cancelled: true`、`cancelReason: "scene-replacement"` 和会话最后一次指针采样，`originEvent` 为 `Event("scene-replacement")`。这次取消不会产生 click 或普通 mouseup。准备、丢弃或取消尚未接受的更新，本身不会结束指针交互。取消时的清理方式见 [Pointer Session](../interaction-and-events.md#pointer-session-和-canvas-外释放)。

如果 slice 首帧有非零延迟或持续时间，须设置 `prependZeroShape: true`，使它从不可见的起始关键帧进入。首帧立即显示时可省略。

### 控制从当前画面到一个目标的过渡

`tools.scene.prepareTransition(epoch, target, options)` 用一份完整的目标图形提交（`SceneStepSubmission`）准备过渡。库把当前实际显示的动画图形与对应目标图形各复制一次，构建尚未显示的原生时间线；应用无需导出当前场景或提交起点步骤。准备不改变当前图形或其归属。起点取自准备时的画面；若接受前起点必须保持不动，应先暂停播放。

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
tools.progress({ timeMs: 90 }) // 中点；现有 worker 定位、播放和暂停控制也适用
tools.progress({ timeMs: 180 })
tools.scene.settleTransition()
tools.progress({ timeMs: 0 }) // 发布并重绘保留的零时刻场景
```

接受后新过渡从零时刻开始，不受旧时间线采样值影响，并停止之前的 worker 播放区间。`target.durationMs` 必须有限且非负；它统一替换目标图形的延迟与持续时间，保留原生缓动、绘制状态、图层、叠放顺序、相等判断和 `shapeStore` 数据绑定。Child id 和图形名称用于匹配轨道；新增与移除轨道沿各自原生透明零状态进入或退出。提供的 placement 是整个新区间的静态放置；省略时保留同 id 当前 Child 的放置。静态和 WebGL Child 继续存在。自定义图形沿已有复制、零状态和插值实现工作，复制结果必须隔离自身拥有的可变绘制数据。

`settleTransition()` 把活跃过渡收敛为一个零时刻画面。到达或超过终点时，它直接保留已准备的准确目标图形，并移除退场轨道和 Child。中途调用时，直接保留当前原生投影，不导出、复制或重新生成。两条路径都会停止 worker 播放、将原生采样归零；调用方用现有推进或 worker 采样命令发布这个状态。不保留更早的帧或应用历史。没有活跃过渡时调用没有影响。

准备、取消、过期拒绝、提交帧校验和资源租约沿用 `prepare` 的事务规则。终点收敛会释放起点租约；中途保留的画面仍可能引用起点资源，因此持有这些租约直到该画面被替换或 Canvas 销毁，但不保留旧时间线或未使用的目标图形。后续 `appendStep` 的资源有效性只由当前目标租约决定。`cancel` 和 `discard` 只影响尚未接受的准备，不回滚已提交过渡；停止已提交过渡并保留眼前画面时，应暂停后收敛。独立的离线 `prepare`、`sample` 和 `discard` 不会替换或丢失当前受控过渡。原有完整时间线准备、按绘制时间续接以及保留历史的 `appendStep` 行为保持不变。

本接口适用于只保留当前画面和一个临时目标的场景。动效工作室拥有可编辑的完整关键帧历史，因此定位和导入继续使用完整时间线接口。单目标受控过渡由 Stay 应用承担真实组合验证；库内现有示例尚无适合这一完整用户流程的集成。

### 退场内容随所属容器收拢

`setSceneExitOwner(shape, { childId, shapeName })` 显式声明图形在有限容器层级中所属的上层表面；`sceneExitOwner(shape)` 读取该引用。主入口与 worker 入口均导出两者。引用保存在每步图形的 `shapeStore`，跟随原有复制与离线采样。

```ts
setSceneExitOwner(node, { childId: "call-card", shapeName: "surface" })
```

图形消失时，场景沿起点的归属链找到目标中仍存在的表面，将旧表面等比例居中放入新表面，并把这一映射应用于退出图形的原生零状态。退出几何采用目标容器的缓动。组合图形的每个可见组件都移动，保留组件透明度，由原生绘制颜色透明度淡出；仍存在的图形保留原过渡效果。引用必须位于相同 Child placement 坐标空间，指定具体表面图形，不使用 Child 的所有内容联合边界。

受控过渡、完整步骤、追加、离线采样和替换续接使用同一规则。未声明所属容器或整条归属链均退出时，沿用原生淡出。暂停保留当前几何和归属供下一次过渡继续使用，终点收敛仍移除退场内容。Stay 承担播放、反向拖动、中断、画面采样和选择的完整真实集成验证；该接口不新增应用关键帧历史。

### 读取尚未显示的动画画面

`tools.scene.sample(prepared, timeMs)` 返回准备目标自身时间线在指定时刻的独立 `SceneStepChild` 图形。它使用与播放相同的原生插值，随后恢复准备对象的投影；不会提交目标或改变当前画面、指针交互、视口、历史和播放时钟。

```ts
const sample = tools.scene.sample(prepared, 0)
// 用返回的图形生成离线画面，用完释放准备对象。
tools.scene.discard(prepared)
```

句柄必须仍是本 Canvas 当前且资源有效的准备对象，并且尚未提交。时间必须有限且位于目标自己的区间内。取消、替换、丢弃、提交和销毁都会结束采样能力。采样不延长对象寿命，用完沿原接口提交或丢弃。

采样沿已有 Shape 的 `copy()` 契约：几何、库拥有的可变绘制状态以及外层 `shapeStore` Map 独立；Map 内任意应用数据仍保留共享身份。自定义 Shape 须按自身数据模型复制它拥有的可变内容，见[copy 的独立性](../advanced/custom-shapes.md#copy-的独立性)。

## 原生 WebGL2 场景

`tools.webgl` 在同一实例、同一 identity store 中管理原生 Mesh Child。一个 `StayWebGLChild` 在一个 WebGL2 图层上拥有有序 Mesh 列表；Mesh 几何、模型矩阵与材质以 CPU 状态为准，修改后会标脏对应图层。

`Mesh` 默认使用不透明的 `UnlitMaterial`。`LambertMaterial`、`StandardMaterial` 与 `GlassMaterial` 要求显式非零的逐顶点 normals；法线会被复制、在 shader 中归一化，并通过 model matrix 的逆转置进行变换。Material 是不可变值，更新时使用 `mesh.setMaterial()` 替换，不共享可变材质状态：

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

`ImageTexture` 会深拷贝逐行排列的 sRGB RGBA8 像素。`alphaMode` 默认为 `"opaque"`，要求每个 alpha byte 都是 `255`，由 `ImageMaterial` 在 opaque pass 中消费。`alphaMode: "straight"` 保留未关联的 RGB 与线性覆盖 alpha，由 `TransparentImageMaterial` 消费。两种图片材质都要求每个顶点提供一组 top-origin UV，不要求 normals：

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

透明上传会从 straight sRGB CPU 快照派生线性空间预乘 texel，再编码回 sRGB，使硬件过滤与 mip 生成不会产生暗边；shader 直接采样该预乘结果。`TransparentImageMaterial` 是 unlit 材质，没有 tint 或 sampler 选项，不接受光照或阴影，并拒绝 `castShadow: true`；需要 scene-color 折射、反射或透射阴影时应使用 Glass。当前纹理采样固定为 clamp 双线性过滤与三线性 mip 选择。

`UnlitMaterial`、`LambertMaterial` 与 `StandardMaterial` 都不透明，color alpha 必须为 `1`。`StandardMaterial` 使用 metallic-roughness 光照；`metallic` 默认 `0`，`roughness` 默认 `1`，两者都必须位于 `0` 到 `1`。Lambert、Standard 与 Glass 都会消费方向光和点光；Standard 还会消费方向光阴影、相机视线和可选 `EnvironmentMap`，但仍在 opaque pass 中写入 depth。点光 radiance 使用 `intensity / distance²`；配置 `range` 时再乘以 `clamp(1 - (distance / range)^4, 0, 1)`。替换 Standard material 只更新 CPU 材质值和 shader uniform，不会推进 geometry revision。

Material 与 Light 的 RGB 值按 sRGB 显示颜色传入。renderer 会在着色前把所有材质和灯光颜色转换到线性空间，把 opaque 与预乘 alpha 的透明结果写入同一个线性 scene target，只在最终输出 pass 把完整画面编码为 sRGB。alpha 仍是线性覆盖率；`GlassMaterial.attenuationColor` 表示物理透射比例，因此也保持在线性空间。

`GlassMaterial` 的 alpha 必须严格位于 `0` 与 `1` 之间，`ior` 必须大于 `1`（默认 `1.5`），`roughness` 位于 `0` 到 `1`（默认 `0`），`thickness` 是非负的 world-space 距离（默认 `0.1`）。renderer 会用这些值计算 Fresnel 响应、方向光与点光镜面高光，以及对本图层 opaque WebGL2 scene color 的屏幕空间折射。折射位移取折射路径与未折射路径的投影差；若该路径越出 scene-color target，则退回未偏移采样。roughness 会选择逐级过滤后的 scene-color 和 environment mip：零表示清晰，一表示使用可用的最宽模糊。厚度为零时仍保留透射和 Fresnel，只是不偏移屏幕采样位置。

体积吸收遵循 Beer-Lambert 透射模型。`attenuationColor` 表示光线在介质内经过 `attenuationDistance` 个 world unit 后剩余的 RGB 颜色，因此每个通道的透射率为 `attenuationColor ** (thickness / attenuationDistance)`。attenuation color 默认白色；不传 `attenuationDistance` 表示无限距离，即不发生吸收。显式距离必须为正的有限数，颜色通道必须是 `0` 到 `1` 的有限数。`color` 仍描述玻璃边界的 tint，attenuation 则描述体积内部的损耗。当前材质直接把 `thickness` 当作完整传播距离，不会根据 Mesh 几何或厚度纹理推导路径长度。

Scene-color 折射刻意限制在当前图层内：它可以扭曲同一 WebGL2 图层中更早绘制的 opaque Mesh。非空场景会画入持久的线性 RGBA8 color target 与共享 depth buffer；当 RGBA8 和 depth 都支持时，该 target 会保留 context 可用的 MSAA sample count。透明队列非空时，renderer 会先 resolve 并生成 opaque color mip，使 Glass 无需产生 framebuffer feedback 就能采样；完整线性画面随后再次 resolve 并输出到浏览器。没有透明 Mesh 的帧只需要最终一次 resolve。输出 pass 会适配 context 的 alpha 与 premultiplied-alpha 属性。

WebGL2 layer config 提供 `EnvironmentMap` 时，其 RGBA8 byte 按 sRGB 解释。Standard 与 Glass 会按 world-space 经纬反射方向采样由硬件完成解码的 texture，并使用各自 roughness 选择 mip LOD。environment 属于图层显示状态，不进入 Material History 或场景传输。折射仍不能采样 Canvas 后面的 DOM/CSS 内容或其他透明 Mesh。当前线性 target 仍是 LDR RGBA8：它不会保留大于 `1` 的辐射值，也不提供 exposure、tone mapping、HDR 预过滤辐射或物理多表面透射。

renderer 会先画所有 opaque Mesh。Glass 与 TransparentImage Mesh 共用一条透明队列：保持 depth test、关闭 depth write、使用预乘 alpha 混合，再按局部包围盒中心变换到相机 view space 后的深度稳定地从远到近绘制。这是行业常用的对象级透明方案：彼此分离、不相交的表面能稳定合成；相交透明 Mesh 和自身重叠几何仍可能需要拆分 geometry，或等待后续 order-independent transparency。

阴影行为是显式的 CPU Mesh 状态。`castShadow` 与 `receiveShadow` 都默认 `false`，运行时分别通过 `setCastShadow()`、`setReceiveShadow()` 修改。带光照的 receiver 会采样图层方向光的 shadow map；Glass 既可以接收，也可以投射方向光阴影。PointLight 暂不投射阴影，因此这些标志不会遮挡其贡献。`DirectionalLight.shadow.filterRadius` 用 shadow-map texel 表示固定 3×3 PCF tap 半径：默认值为 `1`；设为 `0` 时所有 tap 会收拢到最小的双线性硬件比较 footprint。增大它可以在不分配额外渲染目标的情况下柔化边缘；`mapSize` 与 shadow frustum 仍共同决定每个 texel 覆盖多少 world space。不透明 caster 会截断直射光；Glass caster 则把已有的边界透射率（`1 - color alpha`）与自身 `attenuationColor`、`attenuationDistance`、`thickness` 算出的 Beer-Lambert RGB 相乘。`color` 的 RGB 仍只描述边界 tint，不会成为第二套阴影颜色来源。当前有界 shadow-map 模型在每个光空间 texel 只保存最近的一层 Glass caster，多个重叠透射体还不会累积；不透明遮挡使用独立 depth map，因此即使 opaque caster 位于 Glass 后方，也仍会正确截断光线。History 与场景传输会保留阴影标志，且修改标志不会推进 geometry revision。

未配置任何 Light 时 Lambert 会变暗。Standard 仍可显示已配置 EnvironmentMap 的反射；Glass 仍保留 scene-color 透射和 Fresnel 边缘，但两者直接受光的部分都会变暗。需要表面直射或漫射光时请显式添加环境光、方向光或点光，不依赖隐藏的默认灯组。

| 方法 | 说明 |
| --- | --- |
| `webgl.appendChild({ id?, className, layer, meshes? })` | 向已配置的 WebGL2 图层添加原生 Mesh Child |
| `webgl.removeChild(id)` | 删除原生 Child，并释放订阅和对应 GPU cache 项 |
| `webgl.hasChild(id)` / `getChildById(id)` | 查询原生 identity，不混入 Shape 专用工具 |
| `webgl.getChildBySelector(selector)` | 返回第一个原生 selector 匹配 |
| `webgl.getChildrenBySelector(selector, sortBy?)` | 使用共享 selector 语言查询原生 Child |
| `webgl.exportChildren(children)` | 捕获带 source id、深度隔离的 CPU Mesh 片段 |
| `webgl.importChildren(fragment)` | 生成新的 Child id 与独立 Mesh 状态 |

包入口导出 `Mesh`、`UnlitMaterial`、`LambertMaterial`、`StandardMaterial`、`GlassMaterial`、`ImageMaterial`、`TransparentImageMaterial`、`ImageTexture`、`EnvironmentMap`、`AmbientLight`、`DirectionalLight`、`PointLight`、`PerspectiveCamera`、`StayWebGLChild` 和最小 Matrix4 工具。GPU program、VAO、buffer、scene-color/environment/shadow target、shader 与 layer runtime 仍是内部实现。WebGL2 Child picking/raycast、点光阴影、材质 tint 或可编程 sampler、PBR/normal/roughness/thickness 纹理、多层透射阴影、order-independent transparency 和 Canvas 截图暂不属于这个接口。

## 状态与显示

| 方法 | 说明 |
| --- | --- |
| `switchState(state)` | 切换 Canvas/Listener state，并清空 stateStore |
| `getAvailiableStates(selector)` | 返回符合表达式的已知 state；名称保留当前历史拼写 |
| `changeCursor(cursor)` | 设置顶层 Canvas cursor |
| `refresh()` | 强制所有 layer 重绘 |

## 场景变换

### 坐标转换

`tools.coordinates` 是 Client、View 与 Content 三个全局空间之间的统一转换入口。它不保存第二份 viewport 状态；每次调用都使用当前 Canvas 显示尺寸和当前 viewport。

| 方法 | 说明 |
| --- | --- |
| `clientToView(point)` | 浏览器 Client 点 → Canvas View 点 |
| `viewToClient(point)` | Canvas View 点 → 浏览器 Client 点 |
| `viewToContent(point)` | View 点 → 当前场景 Content 点 |
| `contentToView(point)` | Content 点 → 当前 Canvas View 点 |
| `clientToContent(point)` | 浏览器 Client 点 → 当前场景 Content 点 |
| `contentToClient(point)` | Content 点 → 浏览器 Client 点，适合定位 DOM 浮层 |
| `viewVectorToContent(vector)` | View 位移 → Content 位移；只应用缩放，不应用平移 |
| `contentVectorToView(vector)` | Content 位移 → View 位移；只应用缩放，不应用平移 |

包入口同时导出 `ClientPoint`、`ViewPoint`、`ContentPoint`、`ViewVector`、`ContentVector`、`ViewRect` 和 `ContentRect`。它们是零运行时成本的弱品牌类型：普通坐标和矩形值仍兼容现有 API，而由库返回、已经带空间语义的值不能误传给另一空间。点和向量也保持不同类型，因为点转换包含平移，向量转换不包含平移。

`tools.coordinates` 使用调用时的最新 viewport。事件中的 `e.point` 则是该次输入采样时固定下来的 Content 点；即使较早的 Listener 在同轮事件中改变 viewport，后续 Listener 看到的 `e.point` 也不会改变。

### 世界点投影与拾取射线

`react-stay-canvas` 和 `react-stay-canvas/worker` 都导出 `projectWorldPoint` 与 `viewRay`。两者共用相机的视图投影矩阵和以 View 为单位的 `ViewRect`。矩形的 `x`、`y` 指定左上角，向右和向下为正。相机姿态、投影参数或渲染宽高比变化后，重新获取矩阵。

```ts
import { PerspectiveCamera, projectWorldPoint, viewRay } from "react-stay-canvas"

const camera = new PerspectiveCamera({ position: [0, 0, 3], target: [0, 0, 0] })
const viewport = { x: 40, y: 20, width: 800, height: 400 }
const matrix = camera.getViewProjection(viewport.width / viewport.height)
const pixel = projectWorldPoint(matrix, viewport, [0, 0, 0])
const ray = pixel && viewRay(matrix, viewport, pixel)
```

- `projectWorldPoint(matrix, viewport, worldPoint)` 接收世界坐标 `Vector3`，返回 `{ x, y, depth }`。示例中的世界原点投影到 View 点 `(440, 220)`。`depth` 是 WebGL 归一化设备坐标的 z 分量，近、远裁剪面分别对应 `-1` 和 `1`。超出视口或裁剪深度范围的有限坐标仍会返回。
- `viewRay(matrix, viewport, viewPoint)` 返回 `{ near, far }`。两个 `Vector3` 分别是射线与近、远裁剪面的世界空间交点。对于浏览器指针，可先用 `tools.coordinates.clientToView(point)` 得到 `ViewPoint`。函数只计算射线，不检测原生 `StayWebGLChild` 或 `Mesh` 的命中。

矩形的坐标和尺寸必须有限，宽高必须为正。矩阵需包含 16 个按列排列的值。输入不满足这些条件、齐次分量 `w` 非正或结果非有限时，两者均返回 `undefined`。矩阵不可逆时，`viewRay` 也返回 `undefined`。

### 非破坏性 Child placement

`appendChild()` 和 `createChild()` 接收一份可选的判别式 placement。`{ type: "affine", x, y, rotation, scaleX, scaleY, skewX, skewY, origin }` 是语义形式；`{ type: "affine", matrix: { a, b, c, d, e, f } }` 是原始矩阵形式；`{ type: "projective", matrix: { m00, ..., m22 }, domain }` 定义有限透视平面。

`child.setPlacement(placement)` 替换完整 placement。`child.placement` 返回快照；`child.toLocalPoint(contentPoint)` 与 `child.toContentPoint(localPoint)` 显式跨越局部边界，projective 域外返回 `undefined`。矩阵必须有限且可逆。静态 placement 会进入历史和场景传输；当前尚不支持动画 placement 插值。

`projectivePlacementFromQuad(domain, quad)` 根据有限局部矩形以及具名的 `topLeft`、`topRight`、`bottomRight`、`bottomLeft` Content 顶点构造这份 projective placement。非有限、退化或跨越地平线的映射会被拒绝；已经持有单应矩阵的调用方仍可使用原始矩阵形式。

### 非破坏性视口

`tools.viewport` 改变 Content 在 View 中的显示位置，不修改 Child/Shape 几何，也不产生历史记录：

| 方法 | 说明 |
| --- | --- |
| `get()` | 返回 `{ x, y, scale }` 快照 |
| `panBy(viewMovement)` | 按 `ViewVector` 累加显示偏移 |
| `zoomBy(factor, contentAnchor?)` | 按正倍率缩放；anchor 是保持显示位置不变的 `ContentPoint`，默认使用 View 中心 |
| `fit(contentBounds, { padding? })` | 把一个 `ContentRect` 等比缩放并居中放入当前 View；padding 使用 View 像素 |
| `reset()` | 恢复 `{ x: 0, y: 0, scale: 1 }`（受 min/max 限制） |
| `restore(state)` | 恢复先前快照，并把 scale 限制在配置范围内 |
| `toClientPoint(contentPoint)` | `coordinates.contentToClient()` 的兼容入口 |

投影关系是 `View = Content × scale + (x, y)`。`fit()` 是显式的一次性操作：它不选择 Child，也不会在 append、import 或 resize 后自动重跑。配置的缩放范围优先于完整适配，但目标边界仍保持居中。边界可以只有宽或高为零，不能两者同时为零。各方法同步返回新的只读快照；Renderer 会在下一帧用同一份坐标快照重绘全部脏图层。

包入口还导出两个无状态矩形工具。`unionRects(rects)` 返回轴对齐并集，空输入返回 `undefined`，并保留输入矩形类型；`fitRect(source, target)` 返回等比缩放值和居中矩形，并保留 target 的矩形类型。因此组合工具时，已知的 View/Content 品牌不会丢失。viewport 适配与区域截图共用这套计算；哪些 Child 边界代表业务场景，仍由应用决定。

### 破坏性场景变换

| 方法 | 说明 |
| --- | --- |
| `moveStart()` | 保存全场景移动起点 |
| `move(offsetX, offsetY, filter?)` | 平移场景；filter 可排除非 root Child |
| `zoom(deltaY, center, filter?)` | 以 Canvas 局部点为中心缩放 |
| `reset()` | 执行当前基于 root 的逆变换；场景移动后并不可靠 |

这些旧方法直接修改 Child/Shape 坐标，适合确实需要烘焙几何的批处理，不是视口控制。`move()`、`zoom()`、`reset()` 返回下一次 runtime tick 完成的 Promise，不代表浏览器已经完成一帧合成。场景移动后，`reset()` 不能可靠地恢复初始状态；详见[当前限制](../known-limitations.md#场景操作)。

## 历史

| 方法 | 说明 |
| --- | --- |
| `canUndo()` | 返回当前是否存在已提交、可撤销的历史项 |
| `canRedo()` | 返回当前是否存在已提交、可重做的历史项 |
| `log()` | 把待记录的静态 Child 差异和适配后的应用状态提交为一个历史项 |
| `undo()` | 撤销一个历史项；无可撤销项时只输出日志 |
| `redo()` | 重做一个历史项；无可重做项时只输出日志 |
| `resetHistory()` | 清空 undo/redo，并把当前静态场景作为新的历史基线 |

Canvas2D 与 WebGL2 静态 Child 进入同一 History 事务和 id 命名空间；`StayCanvas` 上可选的 `historyAdapter` 会把应用持有的快照加入这些相同历史项。Camera、EnvironmentMap 与 Light 修改属于图层显示状态，不进入历史。动画 Child 不参与历史。调用边界与示例见[场景与工具：历史记录](../scene-and-tools.md#历史记录)。

`canUndo()` 与 `canRedo()` 是只读的历史游标查询，适合决定工具栏按钮是否禁用。尚未 `log()` 的修改不会改变查询结果。调用 `undo()` 后，redo 会保持可用，直到执行 `redo()`、`resetHistory()`，或用一次分叉的 `log()` 丢弃原 redo 尾部。

## 动画

| 方法 | 签名摘要 | 说明 |
| --- | --- | --- |
| `createChild` | `({ id?, className, placement? }) => StayAnimatedChild` | 创建带可选静态 placement 的动画 Child |
| `progress` | `({ timeMs, bound?, beforeDrawCallback?, afterDrawCallback? }) => DrawReturn` | 推进所有动画 Child 并立即绘制 |

`DrawReturn`：

```ts
interface DrawReturn {
  updatedLayers: number[]
  updatedChilds: Array<{
    child: StayInstantChild
    shapes: InstantShape[]
  }>
}
```

## 场景传输与输出

| 方法 | 说明 |
| --- | --- |
| `exportChildren({ children, area? })` | 把当前 Shape 捕获为可复用的 `SceneFragment` |
| `importChildren(scene, targetArea?)` | 等比例实例化片段，并生成新的运行时 id |
| `regionToTargetCanvas({ area, targetSize?, children, progress? })` | 把区域等比居中绘制到新的 HTMLCanvasElement；可无副作用截取动画帧 |

`CaptureSceneProps` 是导出参数；`SceneFragment` 包含 `area`，以及带 `sourceId`、`className`、`shapes`、`placement` 的 Child 片段。`sourceId` 只作为关联元数据，不会复用为导入 Child 的 id。

场景传输会捕获公共 Shape 状态并隔离库拥有的样式容器。Animated Child 只捕获当前投影，不作为时间线序列化格式。

原生 Mesh 没有 2D area/placement 变换，因此使用独立的 `tools.webgl.exportChildren()` 与 `tools.webgl.importChildren()`；Camera、EnvironmentMap 与 Light 由目标图层配置拥有，不进入片段。

## 动作与 Listener

| 方法 | 说明 |
| --- | --- |
| `triggerAction(originEvent, triggerEvents, payload)` | 用显式原生 Event、普通 action 数据和业务 payload 手动路由动作 |
| `deleteListener(name)` | 删除命名 Listener |

```ts
tools.triggerAction(
  new Event("save"),
  { save: { info: { state: "editing" } } },
  { documentId: "doc-1" },
)
```

`triggerEvents.*.info` 不能是原生 Event；跨 iframe 的原生 Event 也会被拒绝。完整契约见[手动触发动作](../interaction-and-events.md#手动触发动作)。
