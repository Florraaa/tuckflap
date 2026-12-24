import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { bends, blockBox, lift, pose } from '../core/fold'
import type { Piece } from '../core/layers'
import type { Material } from '../core/materials'
import { pickedPatch, type Board, type State } from './store'

const BOARD: Record<Exclude<Board, 'own'>, { face: number; edge: number; line: number }> = {
  kraft: { face: 0xc29a6b, edge: 0xa57d50, line: 0x5f4527 }, white: { face: 0xf4f3ef, edge: 0xcfc8ba, line: 0x8b877e },
  grey: { face: 0xa9a9a4, edge: 0x8c8c87, line: 0x4c4c49 }, black: { face: 0x34353a, edge: 0x4d4e55, line: 0x85878f },
}
const HOT = 0xff7a1a

/** Side view of corrugated board: two liners with a wave between them. Also stands in for bare flutes seen from above. */
const flutes = (() => {
  const c = document.createElement('canvas'); c.width = 64; c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = '#6f6f6f'; g.fillRect(0, 0, 64, 32); g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 4); g.fillRect(0, 28, 64, 4)
  g.strokeStyle = '#f4f4f4'; g.lineWidth = 4; g.beginPath(); for (let x = -4; x <= 68; x++) g.lineTo(x, 16 - 11 * Math.cos((x / 64) * 2 * Math.PI)); g.stroke()
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
})()
interface Look { skin: THREE.MeshStandardMaterial; rim: THREE.MeshStandardMaterial; line: THREE.LineBasicMaterial }

const FLAT = { roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide }

class Stage {
  private gl!: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(32, 1, 1, 20000)
  private orbit!: OrbitControls
  private pack = new THREE.Group()
  private floor!: THREE.Mesh
  private sun = new THREE.DirectionalLight(0xffffff, 1.9)
  private pieces: { piece: Piece; group: THREE.Group; look: Look }[] = []
  private looks = new Map<string, Look>()
  private s!: State
  private queued = false
  private fitted = -1
  private bends = new THREE.Group()
  private block = new THREE.Mesh()
  private hot!: THREE.MeshStandardMaterial
  private warm!: THREE.MeshStandardMaterial
  private wrong!: THREE.MeshStandardMaterial
  private blockMat = new THREE.MeshStandardMaterial({ color: 0x4d6472, roughness: 0.6 })
  onPick: (on: { face?: number; patch: number } | undefined, hover: boolean) => void = () => {}

  mount(host: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.toneMapping = THREE.NoToneMapping
    host.append(this.gl.domElement)
    this.cam.up.set(0, 0, 1); this.cam.position.set(260, -420, 330)
    this.orbit = new OrbitControls(this.cam, this.gl.domElement); this.orbit.addEventListener('change', () => this.draw())
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd0cbc0, 2.3), this.sun, this.sun.target, this.pack, this.bends)
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 1.2; this.sun.shadow.radius = 5
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 })); this.floor.receiveShadow = true; this.scene.add(this.floor)
    this.hot = new THREE.MeshStandardMaterial({ ...FLAT, color: HOT })
    this.wrong = new THREE.MeshStandardMaterial({ ...FLAT, color: 0xd8695c })
    this.warm = new THREE.MeshStandardMaterial({ ...FLAT, color: 0xe8b98f })
    this.block.material = this.blockMat; this.block.castShadow = this.block.receiveShadow = true; this.block.name = 'Block'; this.scene.add(this.block)
    const ro = new ResizeObserver(() => { const { clientWidth: w, clientHeight: h } = host; if (!w || !h) return; this.gl.setPixelRatio(devicePixelRatio); this.gl.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.draw() })
    ro.observe(host)
    let down: [number, number] = [0, 0]
    const el = this.gl.domElement, hit = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam)
      return ray.intersectObjects(this.pieces.filter(p => p.group.visible).map(p => p.group), true).find(h => h.object instanceof THREE.Mesh)?.object.userData as { face?: number; patch: number } | undefined
    }
    const pd = (e: PointerEvent) => { down = [e.clientX, e.clientY] }, up = (e: PointerEvent) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) this.onPick(hit(e), false) }
    const mv = (e: PointerEvent) => { if (!e.buttons) this.onPick(hit(e), true) }, out = () => this.onPick(undefined, true)
    el.addEventListener('pointerdown', pd); el.addEventListener('pointerup', up); el.addEventListener('pointermove', mv); el.addEventListener('pointerleave', out)
    return () => { ro.disconnect(); this.orbit.dispose(); this.gl.dispose(); el.remove() }
  }

  update(s: State) {
    const old = this.s
    this.s = s
    if (!old || old.sheet !== s.sheet || old.plan !== s.plan || old.colour !== s.colour || old.xray !== s.xray) this.build()
    const patch = pickedPatch(s), picked = patch ? s.plan.layers.patches.indexOf(patch) : -1
    const bad = new Set(s.flagged ? s.report.clashes.flatMap(c => (c.depth > c.t * 1.1 ? [c.a, c.b] : [])).concat(s.sized ? s.report.blockHits : []).map(i => (i.patch >= 0 ? `p${i.patch}` : `f${i.face}`)) : [])
    for (const { piece, group, look } of this.pieces) {
      const wrong = bad.has(piece.patch >= 0 ? `p${piece.patch}` : `f${piece.face}`)
      const hot = piece.patch >= 0 ? piece.patch === picked : piece.face === s.face, warm = piece.patch < 0 && piece.face === s.hover
      for (const m of group.children) if (m.userData.skin) (m as THREE.Mesh).material = hot ? this.hot : warm ? this.warm : wrong ? this.wrong : m.userData.raw ? look.rim : look.skin
    }
    const follow = old && old.t !== s.t && old.sheet === s.sheet && this.fitted === s.fit, dir = this.cam.position.clone().sub(this.orbit.target), was = follow && this.aim(this.bounds(old.t), dir)
    this.place(s.t)
    if (was) { // keep the pack framed as it opens and closes, at whatever zoom the user chose
      const now = this.aim(this.bounds(s.t), dir), arm = dir.multiplyScalar(now.d / was.d)
      this.orbit.target.add(now.c.sub(was.c)); this.cam.position.copy(this.orbit.target).add(arm); this.orbit.update()
    }
    if (this.fitted !== s.fit && s.sheet.parts.length) { this.fitted = s.fit; this.frame() }
    this.draw()
  }

  private clear() {
    for (const g of [this.pack, this.bends]) { g.traverse(o => (o as THREE.Mesh).geometry?.dispose()); g.clear() }
  }

  /** Surface, edge and outline of a material. The board everything is made of by default takes the colour picked in the toolbar. */
  private look(m: Material, own: boolean): Look {
    const { colour, xray } = this.s, key = `${m.name}|${m.color}|${m.flute}|${m.opacity}|${own}|${colour}|${xray}`, had = this.looks.get(key)
    if (had) return had
    const c = own || colour === 'own' ? { face: new THREE.Color(m.color), edge: new THREE.Color(m.color).multiplyScalar(0.8), line: new THREE.Color(m.color).multiplyScalar(0.45) } : { face: new THREE.Color(BOARD[colour].face), edge: new THREE.Color(BOARD[colour].edge), line: new THREE.Color(BOARD[colour].line) }
    const opacity = Math.min(m.opacity ?? 1, xray ? 0.35 : 1), glass = { transparent: opacity < 1, opacity, depthWrite: opacity === 1 }
    if (m.flute) c.edge = c.face.clone()
    const look: Look = { skin: new THREE.MeshStandardMaterial({ ...FLAT, ...glass, color: c.face }), rim: new THREE.MeshStandardMaterial({ ...FLAT, ...glass, color: c.edge, map: m.flute ? flutes : null }), line: new THREE.LineBasicMaterial({ color: c.line, transparent: opacity < 1, opacity: Math.max(opacity, 0.5) }) }
    look.skin.userData.opacity = look.rim.userData.opacity = m.opacity ?? 1
    this.looks.set(key, look)
    return look
  }

  private materialOf(piece: Piece): { m: Material; own: boolean; grain: number } {
    const { sheet, plan, doc } = this.s, part = sheet.parts[piece.part], board = { m: part.material, own: part.material.name !== doc.material, grain: part.grain ?? 0 }
    if (piece.kind !== 'add') return board
    const m = plan.layers.patches[piece.patch].material
    return m.name === part.material.name ? board : { m, own: true, grain: 0 }
  }

  private build() {
    const { sheet, plan } = this.s
    this.clear()
    this.pieces = plan.layers.pieces.map(piece => {
      const g = new THREE.Group(), { pts, tris, z0, z1 } = piece, { m, own, grain } = this.materialOf(piece), look = this.look(m, own), half = sheet.parts[piece.part].t / 2
      g.matrixAutoUpdate = false; g.name = piece.patch >= 0 ? `${m.name} ${piece.patch + 1}` : sheet.faces[piece.face].name ?? `Panel ${piece.face + 1}`
      const a = (grain * Math.PI) / 180, pitch = m.flute ?? 1, mesh = (p: number[], uv: number[], mat: THREE.Material, data: object) => {
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.computeVertexNormals()
        const x = new THREE.Mesh(geo, mat); x.castShadow = (m.opacity ?? 1) === 1; x.receiveShadow = true; x.userData = { face: piece.patch < 0 ? piece.face : undefined, patch: piece.patch, ...data }; g.add(x)
      }
      for (const [z, order, raw] of [[z1, [0, 1, 2], piece.kind === 'board' && z1 < half - 0.01], [z0, [0, 2, 1], piece.kind === 'board' && z0 > 0.01 - half]] as const) {
        const p: number[] = [], uv: number[] = []
        for (let k = 0; k < tris.length; k += 3) for (const o of order) { const q = pts[tris[k + o]]; p.push(...q, z); uv.push((-q[0] * Math.sin(a) + q[1] * Math.cos(a)) / pitch, 0.5) } // peeled skin shows the flutes
        mesh(p, uv, look.skin, { skin: true, raw })
      }
      const rim: number[] = [], uv: number[] = [], lines: number[] = []
      for (const ring of piece.rings) ring.forEach(({ p, look }, k) => {
        if (!look) return
        const q = ring[(k + 1) % ring.length].p, dx = q[0] - p[0], dy = q[1] - p[1], u = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) / pitch // edges along the flutes show no wave
        rim.push(...p, z0, ...q, z0, ...q, z1, ...p, z0, ...q, z1, ...p, z1); uv.push(0, 0, u, 0, u, 1, 0, 0, u, 1, 0, 1)
        if (look === 2) for (const z of [z0, z1]) lines.push(...p, z, ...q, z)
      })
      mesh(rim, uv, look.rim, { skin: false })
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)); g.add(new THREE.LineSegments(lg, look.line))
      this.pack.add(g)
      return { piece, group: g, look }
    })
  }

  private place(t: number) {
    const { sheet, plan, doc } = this.s, now = pose(sheet, plan, t)
    for (const { piece, group } of this.pieces) {
      const m = now.frames[piece.frame], z = m && lift(piece, now, plan)
      group.visible = !!m && z !== null
      if (m && z !== null) { group.matrix.copy(m); if (z) group.matrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, z)); group.matrixWorldNeedsUpdate = true }
    }
    this.bends.traverse(o => (o as THREE.Mesh).geometry?.dispose()); this.bends.clear()
    for (const b of bends(plan, now)) {
      const from = this.pieces.find(p => (b.patch < 0 ? p.piece.patch < 0 && p.piece.face === b.frame : p.piece.patch === b.patch))
      if (!from) continue
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(b.soup, 3)); geo.computeVertexNormals()
      const mesh = new THREE.Mesh(geo, from.look.skin); mesh.castShadow = true; mesh.name = `${from.group.name} fold`; mesh.userData = { part: from.piece.part }; this.bends.add(mesh)
    }
    const b = blockBox(doc, sheet)
    this.block.visible = this.s.showBlock && sheet.parts.length > 0
    this.block.geometry.dispose(); this.block.geometry = new THREE.BoxGeometry(...b.size); this.block.position.copy(b.centre)
    this.scene.updateMatrixWorld(true)
  }

  private bounds(t: number) { this.place(t); const box = new THREE.Box3(); for (const p of this.pieces) if (p.group.visible) box.expandByObject(p.group); return box }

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
    const box = this.bounds(this.s.plan.packed), both = this.bounds(this.s.t), flat = this.bounds(0)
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

  /** One still per stage, for the assembly pages of the PDF. */
  snapshots(): { image: Uint8Array; caption: string }[] {
    const s = this.s, { sheet, plan, t } = s
    if (!sheet.parts.length) return []
    this.update({ ...s, face: -1, hover: -1, sel: new Set(), xray: false, flagged: false }) // no highlights on paper
    const keep = { pos: this.cam.position.clone(), target: this.orbit.target.clone(), ratio: this.gl.getPixelRatio(), size: this.gl.getSize(new THREE.Vector2()), aspect: this.cam.aspect }
    this.gl.setPixelRatio(1); this.gl.setSize(1280, 840, false); this.cam.aspect = 1280 / 840; this.cam.updateProjectionMatrix()
    const dir = new THREE.Vector3(0.5, -0.8, 0.65).normalize()
    const out = ['Flat sheet', ...plan.stages.map((s, i) => `${i + 1}. ${s.text}`)].map((caption, stage) => {
      const { c, d } = this.aim(this.bounds(stage), dir)
      this.block.visible = s.showBlock && stage >= plan.packed // the product goes in at the end
      this.cam.position.copy(c).add(dir.clone().multiplyScalar(d * 1.08)); this.cam.lookAt(c); this.cam.updateMatrixWorld()
      this.gl.render(this.scene, this.cam)
      const bin = atob(this.gl.domElement.toDataURL('image/png').split(',')[1])
      return { image: Uint8Array.from(bin, ch => ch.charCodeAt(0)), caption }
    })
    this.gl.setPixelRatio(keep.ratio); this.gl.setSize(keep.size.x, keep.size.y); this.cam.aspect = keep.aspect; this.cam.updateProjectionMatrix()
    this.cam.position.copy(keep.pos); this.orbit.target.copy(keep.target); this.orbit.update(); this.update(s)
    return out
  }

  /** The view as it stands, without highlights. */
  picture(): Uint8Array {
    const s = this.s; this.update({ ...s, face: -1, hover: -1, sel: new Set(), flagged: false }); this.gl.setClearColor(0xffffff, 1); this.gl.render(this.scene, this.cam)
    const bin = atob(this.gl.domElement.toDataURL('image/png').split(',')[1]); this.gl.setClearColor(0, 0); this.update(s)
    return Uint8Array.from(bin, ch => ch.charCodeAt(0))
  }

  /** The pack as it stands on screen. GLB is metres, y up; OBJ and STL are millimetres, z up. */
  async export(kind: 'glb' | 'obj' | 'stl'): Promise<Uint8Array> {
    const { sheet } = this.s, root = new THREE.Group(); root.name = 'Box'
    const parts = sheet.parts.map((p, i) => { const g = new THREE.Group(); g.name = sheet.faces[p.base].name ?? `Part ${i + 1}`; root.add(g); return g }), paints = new Map<THREE.Material, THREE.Material>()
    const paint = (m: THREE.MeshStandardMaterial, name: string) => { if (!paints.has(m)) paints.set(m, new THREE.MeshStandardMaterial({ name, color: m.color, roughness: 0.95, side: THREE.DoubleSide, transparent: m.userData.opacity < 1, opacity: m.userData.opacity /* X-ray is only for looking */ })); return paints.get(m)! }
    const bake = (m: THREE.Mesh, name: string, mat: THREE.Material, to: THREE.Object3D) => { const geo = m.geometry.clone().applyMatrix4(m.matrixWorld); geo.deleteAttribute('uv'); const x = new THREE.Mesh(geo, mat); x.name = name; to.add(x) }
    for (const { piece, group, look } of this.pieces) if (group.visible) for (const m of group.children) if (m instanceof THREE.Mesh) { const name = this.materialOf(piece).m.name; bake(m, m.userData.skin ? group.name : `${group.name} edge`, m.userData.skin ? paint(look.skin, name) : paint(look.rim, `${name} edge`), parts[piece.part]) }
    for (const m of this.bends.children as THREE.Mesh[]) bake(m, m.name, paint(m.material as THREE.MeshStandardMaterial, 'Fold'), parts[m.userData.part])
    if (this.block.visible && kind !== 'stl') bake(this.block, 'Block', new THREE.MeshStandardMaterial({ name: 'Block', color: 0x4d6472 }), root)
    if (kind === 'glb') { root.rotation.x = -Math.PI / 2; root.scale.setScalar(0.001) }
    root.updateMatrixWorld(true)
    if (kind === 'glb') return new Uint8Array((await new GLTFExporter().parseAsync(root, { binary: true })) as ArrayBuffer)
    if (kind === 'obj') return new TextEncoder().encode(new OBJExporter().parse(root))
    const v = new STLExporter().parse(root, { binary: true }) as DataView; return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
  }
}
export const stage = new Stage()
