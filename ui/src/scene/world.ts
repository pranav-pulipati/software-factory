import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  EdgesGeometry,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { PART, stairs, towers } from './layout.ts'
import type { Pair, Plan } from './layout.ts'

export interface Built {
  /** The lines of each file, the longest first, for every part. */ files: number[][]
  layer: number[]
  ties: Pair[]
  most: number
  /** Whether the product's screen stands behind it all. */ screen: boolean
}
export interface Look {
  /** The way of the action, place after place. -1 is the screen. */ route: Pair[]
  /** How many of its steps are gone. 0: all of it is shown, again and again. -1: no order is known: lights run along all of it, each on its own. */ gone: number
  /** Parts it runs through. */ lit: Set<number> | null
  /** The part that was chosen. */ open: number | null
}
const LIGHT = new Color('#7fdcf5'),
  WHITE = new Color('#ffffff'),
  STEEL = new Color('#a9afba'),
  DARK = new Color('#4b4e56')
const VERTEX = `varying float along; void main(){ along = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`
/** A line of light: faint where it will go, steady where it has been, and a bright head with a tail where it is now. */
const FRAGMENT = `varying float along; uniform float head; uniform float base; uniform vec3 tint;
void main(){ float d = head - along; float c = d > 0. ? exp(-d * 5.5) : 1. - smoothstep(0., .025, -d); if (head < 0. || head > 1.9) c = 0.;
gl_FragColor = vec4(mix(tint, vec3(1.), c * .75), clamp(base + c, 0., 1.)); }`
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 4))

function glow(): Texture {
  const c = new OffscreenCanvas(128, 128)
  const g = c.getContext('2d')!,
    r = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  r.addColorStop(0, 'rgba(255,255,255,1)')
  r.addColorStop(0.18, 'rgba(190,240,255,.62)')
  r.addColorStop(0.5, 'rgba(100,200,235,.14)')
  r.addColorStop(1, 'rgba(80,180,220,0)')
  g.fillStyle = r
  g.fillRect(0, 0, 128, 128)
  return new CanvasTexture(c)
}
interface Piece {
  group: Group
  body: Mesh<BufferGeometry, MeshPhysicalMaterial>
  files: InstancedMesh<BufferGeometry, MeshPhysicalMaterial>
  edge: LineSegments<BufferGeometry, LineBasicMaterial>
  stand: ReturnType<typeof towers>
  /** When the light last came to it. */ hit: number
  on: number
}
interface Leg {
  pair: Pair
  curve: CatmullRomCurve3
  mesh: Mesh<TubeGeometry, ShaderMaterial>
}

/** The product as a machine that can be looked at from all sides. Draws only while it is in sight. */
export class World {
  readonly plan: Plan
  #r: WebGLRenderer
  #scene = new Scene()
  #camera = new PerspectiveCamera(26, 1, 1, 200)
  #all = new Group()
  #pieces: Piece[] = []
  #legs: Leg[] = []
  #screen: Mesh<PlaneGeometry, MeshBasicMaterial> | null = null
  #shots: (Texture | null)[] = [null, null]
  #spark: Sprite
  #lamp = new PointLight(LIGHT, 0, 7, 1.6)
  #look: Look = { route: [], gone: 0, lit: null, open: null }
  #born = 0
  #since = 0
  #last = 0
  #frame = 0
  #seen = true
  /** Its materials are made ready alongside, so that the page does not stand still for them. */ #ready: 'no' | 'soon' | 'yes' = 'no'
  #over = false
  /** When somebody last did something with it. */ #touched = 0
  #size = new Vector2(1, 1)
  #turn = { x: 0, y: 0, tx: 0, ty: 0 }
  #aim = new Vector3()
  #still: boolean
  #far = 40
  #off = new Vector2()
  /** How much of its right side something else covers, in pixels, and how far it has moved aside for it. */ #room = 0
  #aside = 0
  #place: (at: { x: number; y: number }[]) => void
  constructor(canvas: OffscreenCanvas, built: Built, still: boolean, place: (at: { x: number; y: number }[]) => void) {
    this.#still = still
    this.#place = place
    this.plan = stairs(built.layer, built.ties, built.most)
    const r = (this.#r = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' }))
    r.toneMapping = ACESFilmicToneMapping
    r.toneMappingExposure = 1.2
    r.shadowMap.enabled = true
    r.shadowMap.type = PCFShadowMap
    const made = new PMREMGenerator(r)
    this.#scene.environment = made.fromScene(new RoomEnvironment(), 0.03).texture
    this.#scene.environmentIntensity = 0.95
    made.dispose()
    const key = new DirectionalLight('#fff4e6', 2.9),
      rim = new DirectionalLight('#c9d6ea', 1.5)
    key.position.set(-9, 17, 9)
    rim.position.set(12, 7, -14)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.radius = 5
    key.shadow.bias = -0.0006
    key.shadow.normalBias = 0.03
    const half = Math.max(this.plan.wide, this.plan.rows.length * 3.8) * 0.62 + 4
    Object.assign(key.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 60 })
    this.#scene.add(key, rim, this.#lamp, this.#all)
    this.#steps()
    this.#parts(built)
    if (built.screen) this.#stand()
    this.#spark = new Sprite(new SpriteMaterial({ map: glow(), blending: AdditiveBlending, depthWrite: false, transparent: true }))
    this.#spark.scale.setScalar(1.25)
    this.#spark.visible = false
    this.#scene.add(this.#spark)
  }
  #prepare() {
    this.#ready = 'soon'
    void this.#r.compileAsync(this.#scene, this.#camera).then(() => {
      this.#ready = 'yes'
      if (this.#over) return this.dispose()
      this.#born = this.#since = performance.now()
      this.#go()
    })
  }
  /** The stairs it stands on. */
  #steps() {
    const m = new MeshPhysicalMaterial({
      color: '#111214',
      metalness: 0.35,
      roughness: 0.4,
      clearcoat: 0.6,
      clearcoatRoughness: 0.35,
      envMapIntensity: 0.4,
    })
    this.plan.rows.forEach((s, k) => {
      const b = new Mesh(new RoundedBoxGeometry(s.w + 0.6, 0.5, 3.68, 4, 0.12), m)
      b.position.set(0, s.y - 0.25, s.z)
      b.receiveShadow = true
      this.#all.add(b)
      // A fine ruled ground, as on a cutting mat.
      const p: number[] = [],
        w = s.w / 2 + 0.05,
        d = 1.6
      for (let x = -w; x <= w + 0.01; x += (w * 2) / Math.round(w * 4)) p.push(x, 0, -d, x, 0, d)
      for (let z = -d; z <= d + 0.01; z += 0.4) p.push(-w, 0, z, w, 0, z)
      const g = new BufferGeometry()
      g.setAttribute('position', new Float32BufferAttribute(p, 3))
      const l = new LineSegments(g, new LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.045 }))
      l.position.set(0, s.y + 0.004, s.z)
      l.renderOrder = k
      this.#all.add(l)
    })
  }
  #parts(built: Built) {
    const longest = Math.max(1, ...built.files.flat()),
      slab = new RoundedBoxGeometry(PART.w, PART.h, PART.d, 5, 0.11),
      edge = new EdgesGeometry(new BoxGeometry(PART.w - 0.1, 0.001, PART.d - 0.1)),
      block = new RoundedBoxGeometry(1, 1, 1, 2, 0.07)
    built.files.forEach((files, i) => {
      const at = this.plan.at[i]!,
        group = new Group(),
        stand = towers(files, longest)
      group.position.set(at.x, at.y, at.z - 0.2)
      const body = new Mesh(
        slab,
        new MeshPhysicalMaterial({
          color: '#42454d',
          metalness: 0.55,
          roughness: 0.3,
          clearcoat: 1,
          clearcoatRoughness: 0.16,
          envMapIntensity: 0.65,
        }),
      )
      body.position.y = PART.h / 2
      body.castShadow = body.receiveShadow = true
      body.userData['part'] = i
      const own = new InstancedMesh(
        block,
        new MeshPhysicalMaterial({ color: STEEL, metalness: 0.5, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2 }),
        Math.max(1, stand.length),
      )
      own.castShadow = own.receiveShadow = true
      own.userData['part'] = i
      own.frustumCulled = false
      const line = new LineSegments(edge, new LineBasicMaterial({ color: WHITE, transparent: true, opacity: 0.1 }))
      line.position.y = PART.h + 0.006
      group.add(body, own, line)
      this.#all.add(group)
      this.#pieces.push({ group, body, files: own, edge: line, stand, hit: -1e9, on: 0 })
    })
  }
  /** The product's own screen, standing at the head of the stairs. */
  #stand() {
    const s = this.plan.screen,
      g = new Group(),
      w = 5.6,
      h = 3.5
    const frame = new Mesh(
      new RoundedBoxGeometry(w + 0.22, h + 0.22, 0.16, 5, 0.08),
      new MeshPhysicalMaterial({ color: '#2b2d32', metalness: 0.8, roughness: 0.24, clearcoat: 1 }),
    )
    frame.castShadow = true
    const face = (this.#screen = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: '#0d0e10', toneMapped: false })))
    face.position.z = 0.085
    const foot = new Mesh(new RoundedBoxGeometry(2.1, 0.12, 0.9, 4, 0.05), frame.material)
    foot.position.set(0, -h / 2 - 0.32, 0)
    const neck = new Mesh(new RoundedBoxGeometry(0.5, 0.5, 0.12, 3, 0.04), frame.material)
    neck.position.set(0, -h / 2 - 0.16, 0)
    g.add(frame, face, foot, neck)
    g.position.set(s.x, s.y + h / 2 + 0.4, s.z)
    g.rotation.x = -0.1
    this.#all.add(g)
  }
  /** What the screen shows when the action begins and when it is over. */
  shots(begin: ImageBitmap | null, end: ImageBitmap | null) {
    this.#shots.forEach((t) => t?.dispose())
    this.#shots = [begin, end].map((src) => {
      if (!src) return null
      const t = new Texture(src)
      // It comes upside down already.
      t.flipY = false
      t.colorSpace = SRGBColorSpace
      t.anisotropy = 8
      // The top of a page says most, so what does not fit is left out below.
      const { width: w, height: h } = src,
        seen = Math.min(1, w / 1.6 / h),
        across = Math.min(1, (h * 1.6) / w)
      t.repeat.set(across, seen)
      t.offset.set((1 - across) / 2, 1 - seen)
      t.needsUpdate = true
      return t
    })
    this.#show()
  }
  #show() {
    if (!this.#screen) return
    const over = this.#look.gone > 0 && this.#look.gone >= this.#look.route.length,
      t = this.#shots[over ? 1 : 0] ?? this.#shots[0] ?? null,
      m = this.#screen.material
    if (m.map === t && t) return
    m.map = t
    m.color.set(t ? '#d8d8d8' : '#0d0e10')
    m.needsUpdate = true
  }
  /** Where a line of light ends: at the foot of the screen, or in the middle of the edge that faces the other. */
  #port(v: number, to: number, aside: number): Vector3 {
    if (v < 0) return new Vector3(this.plan.screen.x + aside, this.plan.screen.y + 0.35, this.plan.screen.z + 0.35)
    const p = this.plan.at[v]!,
      o = to < 0 ? this.plan.screen : this.plan.at[to]!,
      same = o.row === p.row,
      top = p.y + PART.h + 0.03
    return same
      ? new Vector3(p.x + Math.sign(o.x - p.x) * (PART.w / 2 - 0.12), top, p.z - 0.2 + aside)
      : new Vector3(
          p.x + aside + Math.max(-0.9, Math.min(0.9, (o.x - p.x) * 0.16)),
          top,
          p.z - 0.2 + Math.sign(o.z - p.z) * (PART.d / 2 - 0.12),
        )
  }
  #lay(pairs: Pair[]) {
    for (const l of this.#legs) {
      this.#scene.remove(l.mesh)
      l.mesh.geometry.dispose()
      l.mesh.material.dispose()
    }
    const met = new Map<string, number>()
    this.#legs = pairs.map((pair) => {
      const [a, b] = pair,
        name = `${Math.min(a, b)} ${Math.max(a, b)}`,
        n = met.get(name) ?? 0
      met.set(name, n + 1)
      // There and back again lie beside each other.
      const aside = (n % 2 ? 1 : -1) * (0.22 + Math.floor(n / 2) * 0.24),
        s = this.#port(a, b, aside),
        e = this.#port(b, a, aside),
        far = s.distanceTo(e),
        up = Math.max(s.y, e.y) + 0.35 + far * 0.13,
        curve = new CatmullRomCurve3(
          [s, new Vector3().lerpVectors(s, e, 0.22).setY(up), new Vector3().lerpVectors(s, e, 0.72).setY(up - far * 0.03), e],
          false,
          'centripetal',
        ),
        mesh = new Mesh(
          new TubeGeometry(curve, 56, 0.036, 8),
          new ShaderMaterial({
            vertexShader: VERTEX,
            fragmentShader: FRAGMENT,
            uniforms: { head: { value: -1 }, base: { value: 0 }, tint: { value: LIGHT } },
            transparent: true,
            depthWrite: false,
          }),
        )
      this.#scene.add(mesh)
      return { pair, curve, mesh }
    })
  }
  look(next: Look, ties: Pair[]) {
    const was = this.#look,
      open = next.open
    this.#look = next
    if (was.route !== next.route || was.open !== open)
      this.#lay(open === null ? next.route : ties.filter(([a, b]) => a === open || b === open))
    if (was.route !== next.route || was.gone !== next.gone || was.open !== open) this.#since = performance.now()
    this.#show()
    if (this.#ready === 'no') this.#prepare()
    this.#go()
  }
  size(w: number, h: number, dots: number) {
    this.#r.setPixelRatio(Math.min(2, dots))
    this.#r.setSize(w, h, false)
    this.#size.set(w, h)
    this.#camera.aspect = w / h
    this.#camera.updateProjectionMatrix()
    this.#fit()
    this.#go()
  }
  /** Goes back until everything is in the picture, whatever its shape. */
  /** Something stands over its right side: it moves over, so that nothing is hidden. */
  room(px: number) {
    this.#room = Math.max(0, Math.min(px, this.#size.x * 0.6))
    if (this.#still) this.#aside = this.#room
    this.#fit()
    this.wake()
  }
  #fit() {
    const p = this.plan,
      w = p.wide / 2 + 0.4,
      back = p.rows[0]!,
      front = p.rows.at(-1)!,
      top = this.#screen ? back.y + 4 : back.y + 1.9,
      deep = this.#screen ? p.screen.z : back.z - 1.8,
      wide = this.#screen ? 2.9 : w
    const must = [
      new Vector3(-w, back.y, back.z),
      new Vector3(w, back.y, back.z),
      new Vector3(-w, front.y - 0.5, front.z + 1.9),
      new Vector3(w, front.y - 0.5, front.z + 1.9),
      new Vector3(-wide, top, deep),
      new Vector3(wide, top, deep),
    ]
    this.#aim.set(0, (top + front.y) / 2 - 0.7, (deep + front.z) / 2 + 0.3)
    this.#camera.clearViewOffset()
    let low = 8,
      high = 160
    for (let i = 0; i < 24; i++) {
      this.#far = (low + high) / 2
      this.#stay(this.#turn.x, this.#turn.y)
      const seen = must.map((v) => v.clone().project(this.#camera)),
        side = (k: 'x' | 'y') => [Math.min(...seen.map((q) => q[k])), Math.max(...seen.map((q) => q[k]))] as const,
        [l, r] = side('x'),
        [b, t] = side('y')
      this.#off.set((l + r) / 2, (b + t) / 2)
      if (r - l < 1.8 * (1 - this.#aside / this.#size.x) && t - b < 1.84) high = this.#far
      else low = this.#far
    }
    // What stands there is seldom even, so the picture is moved until it is in the middle.
    const { x: sw, y: sh } = this.#size
    this.#camera.setViewOffset(sw, sh, (this.#off.x * sw + this.#aside) / 2, (-this.#off.y * sh) / 2, sw, sh)
  }
  #stay(turn: number, tilt: number, aim = this.#aim) {
    const a = 0.27 + turn,
      b = 0.6 + tilt
    this.#camera.position.set(
      aim.x + Math.sin(a) * Math.cos(b) * this.#far,
      aim.y + Math.sin(b) * this.#far,
      aim.z + Math.cos(a) * Math.cos(b) * this.#far,
    )
    this.#camera.lookAt(aim)
    this.#camera.updateMatrixWorld()
  }
  turn(dx: number, dy: number) {
    const t = this.#turn
    t.tx = Math.max(-1.1, Math.min(0.5, t.tx - dx * 0.006))
    t.ty = Math.max(-0.32, Math.min(0.55, t.ty + dy * 0.005))
    this.#go()
  }
  /** The part under a point of the picture. */
  under(x: number, y: number): number | null {
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2((x / this.#size.x) * 2 - 1, 1 - (y / this.#size.y) * 2), this.#camera)
    const hit = ray.intersectObjects(
      this.#pieces.flatMap((p) => [p.body, p.files]),
      false,
    )[0]
    return hit ? Number(hit.object.userData['part']) : null
  }
  sight(seen: boolean) {
    this.#seen = seen
    this.wake()
  }
  wake() {
    this.#touched = performance.now()
    this.#go()
  }
  #go() {
    if (!this.#frame && this.#seen && this.#ready === 'yes') this.#frame = requestAnimationFrame((t) => this.#draw(t))
  }
  #draw(now: number) {
    this.#frame = 0
    if (!this.#seen) return
    // Nobody needs more than thirty pictures a second of something that rests.
    const born = this.#still ? 9e3 : now - this.#born,
      busy = born < 2200 || now - this.#since < 1600 || Math.abs(this.#turn.tx - this.#turn.x) > 0.002
    if (!busy && now - this.#last < 30) return this.#go()
    const step = Math.min(0.1, (now - this.#last) / 1000)
    this.#last = now
    const { route, gone, lit, open } = this.#look,
      run = this.#still ? 9e3 : now - this.#since
    // The light: once along the step being gone, or along the whole way again and again.
    let leg = -1,
      head = -1
    if (open === null && route.length) {
      if (gone > 0) {
        leg = gone - 1
        head = run / 850
        if (head > 1) head = -1
      } else if (!gone && !this.#still) {
        const each = 720,
          t = (Math.max(0, run - 1500) % (route.length * each + 1700)) / each
        leg = Math.floor(t)
        head = run < 1500 || leg >= route.length ? -1 : t - leg
      }
    }
    // Where only is known what uses what, a few lights are on their way at any time, one after another.
    const loose = open === null && gone < 0 && !this.#still,
      round = Math.max(5, this.#legs.length * 0.3)
    this.#legs.forEach((l, i) => {
      const u = l.mesh.material.uniforms
      if (loose) {
        const t = (Math.max(0, run / 1000 - 1.4) + round - ((i * 0.618) % 1) * round) % round,
          at = run < 1400 ? -1 : t / 1.15
        u['head']!.value = at < 1.9 ? at : -1
        u['base']!.value = Math.min(0.42, 5 / this.#legs.length)
        const p = l.pair[1] >= 0 ? this.#pieces[l.pair[1]]! : null
        if (p && at > 0.95 && at < 1.1 && now - p.hit > 1500) p.hit = now
        return
      }
      const want = open !== null ? 0.6 : gone > 0 ? (i < gone - 1 ? 0.55 : i === gone - 1 ? (head < 0 ? 0.85 : 0.18) : 0.14) : 0.42
      u['head']!.value = i === leg ? head : !gone && i === leg - 1 ? 1 + head : -1
      u['base']!.value += (want - u['base']!.value) * (this.#still ? 1 : Math.min(1, step * 7))
    })
    const l = this.#legs[leg]
    if (l && head >= 0 && head <= 1) {
      l.curve.getPointAt(Math.min(1, head), this.#spark.position)
      this.#lamp.position.copy(this.#spark.position).y += 0.5
      this.#lamp.intensity = 16
      this.#spark.visible = true
      if (head > 0.93 && l.pair[1] >= 0 && now - this.#pieces[l.pair[1]]!.hit > 700) this.#pieces[l.pair[1]]!.hit = now
    } else {
      this.#spark.visible = false
      this.#lamp.intensity *= 0.86
    }
    const here = open ?? (gone > 0 ? (route[gone - 1]?.[1] ?? null) : null),
      with_ = new Set(open === null ? [] : this.#legs.flatMap((x) => x.pair)),
      led = open !== null || !!lit
    let moving = false
    this.#pieces.forEach((p, i) => {
      const on =
        open !== null ? (i === open ? 1 : with_.has(i) ? 0.45 : 0) : i === here ? 1 : lit?.has(i) ? (route.length ? 0.45 : 0.78) : 0
      p.on += (on - p.on) * (this.#still ? 1 : Math.min(1, step * 6))
      const m = p.files.material
      // What the way goes through is bright metal; only where the light is now takes its colour.
      m.color.lerpColors(led ? DARK : STEEL, STEEL, Math.min(1, p.on / 0.45)).lerp(LIGHT, Math.max(0, (p.on - 0.45) / 0.55))
      const came = this.#still ? 0 : Math.max(0, 1 - (now - p.hit) / 1100)
      m.emissive.copy(LIGHT)
      m.emissiveIntensity = Math.max((p.on - 0.45) / 0.55, came * 0.7, 0) * 0.5
      p.edge.material.color.lerpColors(WHITE, LIGHT, Math.max(p.on, came))
      p.edge.material.opacity = 0.16 + Math.max(p.on, came) * 0.7
      // The towers grow once when the page opens, and a wave goes through them when the light arrives.
      const wave = (now - p.hit) / 1000
      if (born < 2300 || wave < 1.3) {
        moving = true
        p.stand.forEach((s, k) => {
          const grown = smooth((born - 250 - this.plan.at[i]!.row * 130 - k * 14) / 900),
            lift = wave < 1.3 && !this.#still ? Math.sin(Math.max(0, Math.min(1, wave * 1.6 - k * 0.02)) * Math.PI) * 0.17 : 0,
            h = Math.max(0.002, s.h * grown + lift * (0.4 + s.h))
          p.files.setMatrixAt(k, MATRIX.compose(V1.set(s.x, PART.h + h / 2 - 0.01, s.z), TURNED, V2.set(s.side, h, s.side)))
        })
        p.files.instanceMatrix.needsUpdate = true
      }
    })
    this.#r.shadowMap.autoUpdate = moving
    // The eye follows what is chosen a little, so that the whole stays in sight.
    const t = this.#turn,
      ease = this.#still ? 1 : Math.min(1, step * 5),
      at = here !== null && here >= 0 ? this.plan.at[here]! : null
    t.x += (t.tx - t.x) * ease
    t.y += (t.ty - t.y) * ease
    // Seen from another side it takes up another space, and it still has to be all in the picture.
    if (Math.abs(t.tx - t.x) + Math.abs(t.ty - t.y) > 1e-4) this.#fit()
    V1.copy(this.#aim)
    if (at) V1.lerp(V2.set(at.x, at.y, at.z), 0.12)
    EYE.lerp(V1, EYE.lengthSq() ? ease * 0.5 : 1)
    if (this.#aside !== this.#room) {
      this.#aside += (this.#room - this.#aside) * ease
      if (Math.abs(this.#room - this.#aside) < 0.5) this.#aside = this.#room
      this.#fit()
    }
    this.#stay(t.x, t.y, EYE)
    this.#r.render(this.#scene, this.#camera)
    this.#place(
      this.plan.at.map((p) => {
        V1.set(p.x, p.y + 0.02, p.z - 0.2 + PART.d / 2 + 0.3).project(this.#camera)
        return { x: ((V1.x + 1) / 2) * this.#size.x, y: ((1 - V1.y) / 2) * this.#size.y }
      }),
    )
    // After half a minute in which nobody did anything it comes to rest, at a moment in which no light is on its way.
    if (busy || (!this.#still && (now - Math.max(this.#touched, this.#since) < 30_000 || head >= 0))) this.#go()
  }
  dispose() {
    this.#seen = false
    this.#over = true
    cancelAnimationFrame(this.#frame)
    // Taking its materials away while they are being made would leave the wait without an end.
    if (this.#ready === 'soon') return
    this.#shots.forEach((t) => t?.dispose())
    this.#scene.traverse((o) => {
      const m = o as Mesh
      m.geometry?.dispose()
      for (const x of [m.material].flat()) x?.dispose()
    })
    this.#scene.environment?.dispose()
    this.#r.dispose()
  }
}
const MATRIX = new Matrix4(),
  V1 = new Vector3(),
  V2 = new Vector3(),
  EYE = new Vector3(),
  TURNED = new Quaternion()
