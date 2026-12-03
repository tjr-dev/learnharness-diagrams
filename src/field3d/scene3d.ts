/** Lazy chunk: everything that touches Three.js. Loaded only when a field3d block mounts. */
import {
  BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group,
  InstancedMesh, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  Quaternion, Scene as ThreeScene, SphereGeometry, TorusGeometry, Vector3, WebGLRenderer, type Material, type Object3D,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Scene, Vec } from "./schema.ts";
import { eField, extent, sources, basis, vec, type FieldLine } from "./physics.ts";

export interface Theme { fg: string }
export interface Built { scene: ThreeScene; camera: PerspectiveCamera; center: Vector3; dispose(): void }

const v3 = (p: Vec) => new Vector3(p[0], p[1], p[2]);
const UP = new Vector3(0, 1, 0);
function orient(object: Object3D, from: Vector3, direction: Vector3): void {
  object.quaternion.copy(new Quaternion().setFromUnitVectors(from, direction.clone().normalize()));
}

export function buildScene(scene: Scene, lines: FieldLine[], theme: Theme): Built {
  const root = new ThreeScene();
  const group = new Group(); root.add(group);
  const { center, radius } = extent(scene);
  const fg = new Color(theme.fg);
  // Same idea as the TikZ figures: mid-tone colors nudged 30% toward the theme ink.
  const tint = (hex: string) => new Color(hex).lerp(fg, 0.3);
  const colors = { E: tint("#f76707"), B: tint("#1c7ed6"), pos: tint("#e03131"), neg: tint("#1971c2") };
  const sign = (value: number) => (value > 0 ? colors.pos : colors.neg);
  const basic = (color: Color, opacity = 1) => new MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: DoubleSide, depthWrite: opacity === 1 });
  const cone = new ConeGeometry(radius * 0.022, radius * 0.06, 12);
  const arrows: { at: Vector3; dir: Vector3; color: Color }[] = [];

  // Field lines (capped upstream) and arrowheads every ~quarter line.
  for (const line of lines) {
    if (line.points.length < 2) continue;
    const geometry = new BufferGeometry().setFromPoints(line.points.map(v3));
    group.add(new Line(geometry, new LineBasicMaterial({ color: colors[line.kind] })));
    const stride = Math.max(8, Math.floor(line.points.length / 4));
    for (let k = Math.floor(stride / 2); k + 1 < line.points.length; k += stride) {
      arrows.push({ at: v3(line.points[k]!), dir: v3(line.points[k + 1]!).sub(v3(line.points[k]!)), color: colors[line.kind] });
    }
  }

  for (const o of scene.objects) {
    if (o.type === "point") {
      const mesh = new Mesh(new SphereGeometry(radius * 0.035, 20, 14), basic(sign(o.q)));
      mesh.position.copy(v3(o.at)); group.add(mesh);
    } else if (o.type === "line" || o.type === "wire") {
      const a = v3(o.from), b = v3(o.to), d = b.clone().sub(a);
      const mesh = new Mesh(new CylinderGeometry(radius * 0.012, radius * 0.012, d.length(), 10), basic(o.type === "line" ? sign(o.q) : fg));
      mesh.position.copy(a.clone().add(b).multiplyScalar(0.5)); orient(mesh, UP, d); group.add(mesh);
      if (o.type === "wire") arrows.push({ at: a.clone().lerp(b, 0.75), dir: d.multiplyScalar(Math.sign(o.I)), color: fg });
    } else if (o.type === "sphere") {
      const mesh = new Mesh(new SphereGeometry(o.r, 32, 20), basic(sign(o.q), o.shell ? 0.25 : 0.45));
      mesh.position.copy(v3(o.at)); group.add(mesh);
    } else if (o.type === "plane") {
      const mesh = new Mesh(new PlaneGeometry(o.size, o.size), basic(sign(o.sigma), 0.22));
      mesh.position.copy(v3(o.at)); orient(mesh, new Vector3(0, 0, 1), v3(o.normal)); group.add(mesh);
    } else if (o.type === "loop") {
      const mesh = new Mesh(new TorusGeometry(o.r, radius * 0.008, 8, 64), basic(fg));
      mesh.position.copy(v3(o.at)); orient(mesh, new Vector3(0, 0, 1), v3(o.normal)); group.add(mesh);
      const [a, b] = basis(o.normal);
      arrows.push({ at: v3(vec.add(o.at, vec.scale(a, o.r))), dir: v3(b).multiplyScalar(Math.sign(o.I)), color: fg });
    } else if (o.type === "solenoid") {
      const turns = Math.min(40, Math.round(o.turns)), axis = vec.unit(o.axis), [a, b] = basis(axis);
      const points: Vector3[] = [];
      for (let k = 0; k <= turns * 24; k++) {
        const t = (2 * Math.PI * k) / 24, along = o.length * (k / (turns * 24) - 0.5);
        points.push(v3(vec.add(vec.add(o.at, vec.scale(axis, along)), vec.add(vec.scale(a, o.r * Math.cos(t)), vec.scale(b, o.r * Math.sin(t))))));
      }
      group.add(new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: fg })));
      arrows.push({ at: v3(vec.add(o.at, vec.scale(a, o.r))), dir: v3(b).multiplyScalar(Math.sign(o.I)), color: fg });
    }
  }

  // Gaussian surfaces: translucent; optional flux shading by outward E·n̂ (red out, blue in).
  const s = sources(scene.objects);
  for (const g of scene.gauss) {
    let geometry: BufferGeometry;
    const placement = new Matrix4();
    if (g.shape === "sphere") { geometry = new SphereGeometry(g.r, 48, 32); placement.makeTranslation(...g.at); }
    else if (g.shape === "cylinder") {
      geometry = new CylinderGeometry(g.r, g.r, g.length, 48, 8);
      placement.compose(v3(g.at), new Quaternion().setFromUnitVectors(UP, v3(g.axis).normalize()), new Vector3(1, 1, 1));
    } else {
      const size = vec.sub(g.max, g.min);
      geometry = new BoxGeometry(size[0], size[1], size[2], 12, 12, 12);
      placement.makeTranslation(...vec.scale(vec.add(g.min, g.max), 0.5));
    }
    geometry.applyMatrix4(placement);
    let material: Material;
    if (g.flux) {
      const position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
      const values: number[] = [];
      for (let i = 0; i < position.count; i++) {
        const p: Vec = [position.getX(i), position.getY(i), position.getZ(i)];
        values.push(vec.dot(eField(s, p), [normal.getX(i), normal.getY(i), normal.getZ(i)]));
      }
      const peak = Math.max(1e-30, ...values.map(Math.abs));
      const rgb: number[] = [];
      for (const value of values) {
        const strength = Math.sqrt(Math.abs(value) / peak);
        const c = (value >= 0 ? colors.pos : colors.neg).clone().lerp(fg, 0.15 + 0.6 * (1 - strength));
        rgb.push(c.r, c.g, c.b);
      }
      geometry.setAttribute("color", new Float32BufferAttribute(rgb, 3));
      material = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, side: DoubleSide, depthWrite: false });
    } else material = basic(fg, 0.1);
    group.add(new Mesh(geometry, material));
  }

  if (arrows.length) {
    const material = new MeshBasicMaterial({ color: 0xffffff });
    const instanced = new InstancedMesh(cone, material, arrows.length);
    const matrix = new Matrix4();
    arrows.forEach((arrow, i) => {
      matrix.compose(arrow.at, new Quaternion().setFromUnitVectors(UP, arrow.dir.clone().normalize()), new Vector3(1, 1, 1));
      instanced.setMatrixAt(i, matrix); instanced.setColorAt(i, arrow.color);
    });
    group.add(instanced);
  }

  const camera = new PerspectiveCamera(40, 16 / 10, radius * 0.01, radius * 20);
  camera.up.set(0, 0, 1);                               // physics convention: z up
  const target = v3(center);
  camera.position.copy(target.clone().add(new Vector3(1.4, -1.9, 1.1).normalize().multiplyScalar(radius / Math.sin((20 * Math.PI) / 180))));
  camera.lookAt(target);
  return {
    scene: root, camera, center: target,
    dispose() {
      root.traverse(object => {
        const mesh = object as Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as Material | Material[] | undefined;
        if (Array.isArray(material)) material.forEach(m => m.dispose()); else material?.dispose();
      });
      cone.dispose();
    },
  };
}

// ---------------------------------------------------------------- one shared offscreen renderer for snapshots
let shared: WebGLRenderer | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
function release(): void {
  shared?.dispose(); shared?.forceContextLoss(); shared = undefined;
}

/** Render one frame to a PNG data URL, reusing a single WebGL context that is dropped after 5 s idle. */
export function snapshot(built: Built, width: number, height: number): string {
  clearTimeout(idle);
  shared ??= new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  shared.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  shared.setSize(width, height, false);
  shared.setClearColor(0x000000, 0);
  built.camera.aspect = width / height; built.camera.updateProjectionMatrix();
  shared.render(built.scene, built.camera);
  const url = shared.domElement.toDataURL("image/png");
  idle = setTimeout(release, 5000);
  return url;
}

export interface Live { dispose(): void }

/** A live orbit view. No animation loop: it renders only when the camera changes. */
export function live(host: HTMLElement, built: Built): Live {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.className = "physics-viz__canvas";
  host.append(canvas);
  const controls = new OrbitControls(built.camera, canvas);
  controls.target.copy(built.center);
  controls.enableDamping = false;            // no inertia → no rAF loop, reduced-motion friendly
  const draw = () => renderer.render(built.scene, built.camera);
  const resize = () => {
    const width = Math.max(1, host.clientWidth), height = Math.max(1, Math.round(width * 10 / 16));
    renderer.setSize(width, height, false);
    built.camera.aspect = width / height; built.camera.updateProjectionMatrix(); draw();
  };
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(resize); observer.observe(host);
  resize();
  return {
    dispose() {
      observer.disconnect(); controls.removeEventListener("change", draw); controls.dispose();
      renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
    },
  };
}
