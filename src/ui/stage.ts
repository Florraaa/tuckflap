import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { bend, blockBox, fillFaces, pose } from '../core/fold'
import type { Board, State } from './store'

const BOARD: Record<Board, { face: number; edge: number; line: number }> = {
  kraft: { face: 0xc29a6b, edge: 0xa57d50, line: 0x5f4527 }, white: { face: 0xf4f3ef, edge: 0xcfc8ba, line: 0x8b877e },
  grey: { face: 0xa9a9a4, edge: 0x8c8c87, line: 0x4c4c49 }, black: { face: 0x34353a, edge: 0x4d4e55, line: 0x85878f },
}
const HOT = 0xff7a1a

class Stage {
  private gl!: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(32, 1, 1, 20000)
  private orbit!: OrbitControls
  private pack = new THREE.Group()
  private floor!: THREE.Mesh
  private sun = new THREE.DirectionalLight(0xffffff, 1.9)
  private faces: (THREE.Group | null)[] = []
  private s!: State
  private queued = false
  private fitted = -1
  private bends: { joint: number; mesh: THREE.Mesh }[] = []
  private block = new THREE.Mesh()
  private mats!: { face: THREE.MeshStandardMaterial; hot: THREE.MeshStandardMaterial; edge: THREE.MeshStandardMaterial; line: THREE.LineBasicMaterial; block: THREE.MeshStandardMaterial }
  onPick: (face: number, hover: boolean) => void = () => {}

  mount(host: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.toneMapping = THREE.NoToneMapping
    host.append(this.gl.domElement)
    this.cam.up.set(0, 0, 1); this.cam.position.set(260, -420, 330)
    this.orbit = new OrbitControls(this.cam, this.gl.domElement); this.orbit.addEventListener('change', () => this.draw())
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd0cbc0, 2.3), this.sun, this.sun.target, this.pack)
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 1.2; this.sun.shadow.radius = 5
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 })); this.floor.receiveShadow = true; this.scene.add(this.floor)
    const flat = { roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide }
    this.mats = { face: new THREE.MeshStandardMaterial(flat), hot: new THREE.MeshStandardMaterial({ ...flat, color: HOT }), edge: new THREE.MeshStandardMaterial(flat), line: new THREE.LineBasicMaterial(), block: new THREE.MeshStandardMaterial({ color: 0x4d6472, roughness: 0.6 }) }
    this.block.material = this.mats.block; this.block.castShadow = this.block.receiveShadow = true; this.block.name = 'Block'; this.scene.add(this.block)
    const ro = new ResizeObserver(() => { const { clientWidth: w, clientHeight: h } = host; if (!w || !h) return; this.gl.setPixelRatio(devicePixelRatio); this.gl.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.draw() })
    ro.observe(host)
    let down: [number, number] = [0, 0]
    const el = this.gl.domElement, hit = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam)
      return ray.intersectObjects(this.pack.children, true).find(h => h.object.userData.face !== undefined)?.object.userData.face ?? -1
    }
    const pd = (e: PointerEvent) => { down = [e.clientX, e.clientY] }, up = (e: PointerEvent) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) this.onPick(hit(e), false) }
    const mv = (e: PointerEvent) => { if (!e.buttons) this.onPick(hit(e), true) }, out = () => this.onPick(-1, true)
    el.addEventListener('pointerdown', pd); el.addEventListener('pointerup', up); el.addEventListener('pointermove', mv); el.addEventListener('pointerleave', out)
    return () => { ro.disconnect(); this.orbit.dispose(); this.gl.dispose(); el.remove() }
  }

  update(s: State) {
    const old = this.s
    this.s = s
    if (!old || old.sheet !== s.sheet || old.doc.board !== s.doc.board) this.build()
    if (!old || old.colour !== s.colour || old.xray !== s.xray) {
      const c = BOARD[s.colour]
      this.mats.face.color.set(c.face); this.mats.edge.color.set(c.edge); this.mats.line.color.set(c.line)
      for (const m of [this.mats.face, this.mats.edge]) { m.transparent = s.xray; m.opacity = s.xray ? 0.35 : 1; m.depthWrite = !s.xray; m.needsUpdate = true }
    }
    for (const [i, g] of this.faces.entries()) for (const m of g?.children ?? []) if (m.userData.skin) (m as THREE.Mesh).material = i === s.face || i === s.hover ? this.mats.hot : this.mats.face
    const follow = old && old.t !== s.t && old.sheet === s.sheet && this.fitted === s.fit, dir = this.cam.position.clone().sub(this.orbit.target), was = follow && this.aim(this.bounds(old.t), dir)
    this.place(s.t)
    if (was) { // keep the pack framed as it opens and closes, at whatever zoom the user chose
      const now = this.aim(this.bounds(s.t), dir), arm = dir.multiplyScalar(now.d / was.d)
      this.orbit.target.add(now.c.sub(was.c)); this.cam.position.copy(this.orbit.target).add(arm); this.orbit.update()
    }
    if (this.fitted !== s.fit && s.sheet.parts.length) { this.fitted = s.fit; this.frame() }
    this.draw()
  }

  private clear() { this.pack.traverse(o => (o as THREE.Mesh).geometry?.dispose()); this.pack.clear() }

  private build() {
    const { sheet, plan, doc } = this.s, t = doc.board, fills = fillFaces(sheet)
    this.clear()
    this.faces = sheet.faces.map((f, i) => {
      if (f.part < 0) return null
      const g = new THREE.Group(), { pts, tris } = fills[i]; g.name = `Panel ${i + 1}`; g.matrixAutoUpdate = false
      const up: number[] = [], rim: number[] = [], lines: number[] = []
      for (const [z, order] of [[t / 2, [0, 1, 2]], [-t / 2, [0, 2, 1]]] as const) for (let k = 0; k < tris.length; k += 3) for (const o of order) up.push(...pts[tris[k + o]], z)
      const folded = new Set(sheet.hinges.filter(h => (h.a === i || h.b === i) && h.seg.kind !== 'perf').flatMap(h => [`${h.u},${h.v}`, `${h.v},${h.u}`]))
      for (const ring of [f.loop, ...f.holes]) ring.forEach((u, k) => {
        const v = ring[(k + 1) % ring.length], [a, b] = [sheet.pts[u], sheet.pts[v]]
        rim.push(...a, -t / 2, ...b, -t / 2, ...b, t / 2, ...a, -t / 2, ...b, t / 2, ...a, t / 2)
        if (!folded.has(`${u},${v}`)) for (const z of [-t / 2, t / 2]) lines.push(...a, z, ...b, z)
      })
      const mesh = (p: number[], m: THREE.Material, skin: boolean) => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); geo.computeVertexNormals(); const x = new THREE.Mesh(geo, m); x.castShadow = x.receiveShadow = true; x.userData = { face: i, skin }; return x }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3))
      g.add(mesh(up, this.mats.face, true), mesh(rim, this.mats.edge, false), new THREE.LineSegments(lg, this.mats.line))
      this.pack.add(g)
      return g
    })
    this.bends = plan.joints.map((_, joint) => { const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mats.face); mesh.castShadow = true; mesh.frustumCulled = false; mesh.name = `Fold ${joint + 1}`; this.pack.add(mesh); return { joint, mesh } })
  }

  private place(t: number) {
    const { sheet, plan, doc } = this.s, p = pose(sheet, plan, doc.board, t)
    this.faces.forEach((g, i) => { if (g && p.faces[i]) { g.matrix.copy(p.faces[i]!); g.matrixWorldNeedsUpdate = true } })
    for (const { joint, mesh } of this.bends) {
      const j = plan.joints[joint], h = sheet.hinges[j.hinge], key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`
      // Two panels may share a fold in several pieces, for example either side of a slot
      const soup = sheet.hinges.filter(o => key(o.a, o.b) === key(h.a, h.b)).flatMap(o => bend(j, [sheet.pts[o.u], sheet.pts[o.v]], p.angles[joint], doc.board, p.faces[j.parent]!))
      mesh.geometry.dispose(); mesh.geometry = new THREE.BufferGeometry(); mesh.visible = soup.length > 0
      if (soup.length) { mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(soup, 3)); mesh.geometry.computeVertexNormals() }
    }
    const b = blockBox(doc, sheet)
    this.block.visible = this.s.showBlock && sheet.parts.length > 0
    this.block.geometry.dispose(); this.block.geometry = new THREE.BoxGeometry(...b.size); this.block.position.copy(b.centre)
    this.scene.updateMatrixWorld(true)
  }

  private bounds(t: number) { this.place(t); return new THREE.Box3().setFromObject(this.pack) }

  /** Centre of a box, and the camera distance at which all its corners fit when seen along `dir`. */
  private aim(b: THREE.Box3, dir: THREE.Vector3, aspect = this.cam.aspect) {
    const c = b.getCenter(new THREE.Vector3()), z = dir.clone().normalize(), x = new THREE.Vector3(0, 0, 1).cross(z)
    if (x.lengthSq() < 1e-9) x.set(1, 0, 0)
    x.normalize()
    const y = z.clone().cross(x), v = Math.tan((this.cam.fov * Math.PI) / 360)
    const need = [0, 1, 2, 3, 4, 5, 6, 7].map(i => { const p = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(c); return p.dot(z) + Math.max(Math.abs(p.dot(x)) / (v * aspect), Math.abs(p.dot(y)) / v) })
    return { c, d: Math.max(1, ...need) }
  }

  /** Fit the pack in view, keeping the viewing direction. */
  frame(dir?: [number, number, number]) {
    if (!this.s?.sheet.parts.length) return
    const box = this.bounds(1), both = this.bounds(this.s.t), flat = this.bounds(0)
    this.place(this.s.t)
    if (this.block.visible) both.expandByObject(this.block)
    const view = dir ? new THREE.Vector3(...dir) : this.cam.position.clone().sub(this.orbit.target), { c, d } = this.aim(both, view), dist = d * 1.18
    this.orbit.target.copy(c); this.cam.position.copy(c).add(view.normalize().multiplyScalar(dist))
    this.cam.near = dist / 100; this.cam.far = dist * 20; this.cam.updateProjectionMatrix(); this.orbit.update()
    const wide = flat.union(both).union(box), size = wide.getSize(new THREE.Vector3()).length(), mid = wide.getCenter(new THREE.Vector3())
    this.floor.scale.set(size * 4, size * 4, 1); this.floor.position.set(mid.x, mid.y, box.min.z - 0.05)
    this.sun.target.position.copy(mid); this.sun.position.copy(mid).add(new THREE.Vector3(-0.45, -0.5, 1).multiplyScalar(size))
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -size * 0.6; sc.right = sc.top = size * 0.6; sc.near = 1; sc.far = size * 3; sc.updateProjectionMatrix()
    this.draw()
  }

  private draw() { if (this.queued || !this.gl) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.gl.render(this.scene, this.cam) }) }

  /** Four stills of the folding sequence for page 2 of the PDF. */
  snapshots(): { image: Uint8Array; caption: string }[] {
    const { sheet, plan, t } = this.s
    if (!sheet.parts.length || !plan.stages) return []
    const keep = { pos: this.cam.position.clone(), target: this.orbit.target.clone(), ratio: this.gl.getPixelRatio(), size: this.gl.getSize(new THREE.Vector2()), aspect: this.cam.aspect, face: this.s.face, hover: this.s.hover }
    const n = Math.min(4, plan.stages + 1), at = Array.from({ length: n }, (_, i) => Math.round((i * plan.stages) / (n - 1)))
    this.gl.setPixelRatio(1); this.gl.setSize(1280, 840, false); this.cam.aspect = 1280 / 840; this.cam.updateProjectionMatrix()
    const dir = new THREE.Vector3(0.5, -0.8, 0.65).normalize()
    const out = at.map((stage, i) => {
      const { c, d } = this.aim(this.bounds(stage / plan.stages), dir)
      this.cam.position.copy(c).add(dir.clone().multiplyScalar(d * 1.08)); this.cam.lookAt(c); this.cam.updateMatrixWorld()
      this.gl.render(this.scene, this.cam)
      const bin = atob(this.gl.domElement.toDataURL('image/png').split(',')[1])
      return { image: Uint8Array.from(bin, ch => ch.charCodeAt(0)), caption: i === 0 ? 'Flat sheet' : i === n - 1 ? 'Finished' : `After step ${Math.min(stage, plan.steps.length)} of ${plan.steps.length}` }
    })
    this.gl.setPixelRatio(keep.ratio); this.gl.setSize(keep.size.x, keep.size.y); this.cam.aspect = keep.aspect; this.cam.updateProjectionMatrix()
    this.cam.position.copy(keep.pos); this.orbit.target.copy(keep.target); this.orbit.update(); this.place(t); this.draw()
    return out
  }

  /** The pack as it stands on screen. GLB is metres, y up; OBJ and STL are millimetres, z up. */
  async export(kind: 'glb' | 'obj' | 'stl'): Promise<Uint8Array> {
    const { sheet } = this.s, root = new THREE.Group(); root.name = 'Box'
    const skin = new THREE.MeshStandardMaterial({ name: 'Board', color: BOARD[this.s.colour].face, roughness: 0.95, side: THREE.DoubleSide }), rim = new THREE.MeshStandardMaterial({ name: 'Board edge', color: BOARD[this.s.colour].edge, roughness: 0.95, side: THREE.DoubleSide })
    const parts = sheet.parts.map((_, i) => { const g = new THREE.Group(); g.name = `Part ${i + 1}`; root.add(g); return g })
    const bake = (m: THREE.Mesh, name: string, mat: THREE.Material, to: THREE.Object3D) => { const x = new THREE.Mesh(m.geometry.clone().applyMatrix4(m.matrixWorld), mat); x.name = name; to.add(x) }
    this.faces.forEach((g, i) => { if (g) for (const m of g.children) if (m instanceof THREE.Mesh) bake(m, `Panel ${i + 1}${m.userData.skin ? '' : ' edge'}`, m.userData.skin ? skin : rim, parts[sheet.faces[i].part]) })
    for (const { joint, mesh } of this.bends) if (mesh.visible) bake(mesh, mesh.name, skin, parts[sheet.faces[this.s.plan.joints[joint].parent].part])
    if (this.block.visible && kind !== 'stl') bake(this.block, 'Block', new THREE.MeshStandardMaterial({ name: 'Block', color: 0x4d6472 }), root)
    if (kind === 'glb') { root.rotation.x = -Math.PI / 2; root.scale.setScalar(0.001) }
    root.updateMatrixWorld(true)
    if (kind === 'glb') return new Uint8Array((await new GLTFExporter().parseAsync(root, { binary: true })) as ArrayBuffer)
    if (kind === 'obj') return new TextEncoder().encode(new OBJExporter().parse(root))
    const v = new STLExporter().parse(root, { binary: true }) as DataView; return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  }
}
export const stage = new Stage()
