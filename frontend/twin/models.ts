import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const std = (color: string, roughness = 0.6, metalness = 0, emissive = "#000", power = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: power });

function add(to: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  to.add(m);
  return m;
}

function blade(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.012, -0.008); s.quadraticCurveTo(0.06, -0.022, 0.155, -0.006); s.lineTo(0.158, 0.004); s.quadraticCurveTo(0.07, 0.016, 0.012, 0.008);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.0025, bevelEnabled: false });
  g.rotateX(-Math.PI / 2 + 0.16);
  return g;
}

/**
 * A generic quadcopter, about 0.7 m across, nose towards -z. Not a specific
 * product. Lights follow the convention: red left, green right, white strobe.
 */
export class Drone {
  readonly group = new THREE.Group();
  readonly body = new THREE.Group();
  readonly gimbal = new THREE.Group();
  readonly lens = new THREE.Object3D();
  private props: THREE.Group[] = [];
  private discs: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private strobe: THREE.MeshStandardMaterial;
  private spin = 0;

  constructor() {
    const shell = std("#e9edef", 0.42), dark = std("#1c242a", 0.5, 0.2), orange = std("#ff6a2b", 0.45), metal = std("#8b959c", 0.3, 0.7), glass = std("#0b1116", 0.08, 0.4);
    const b = this.body;
    this.group.add(b);
    add(b, new RoundedBoxGeometry(0.15, 0.062, 0.27, 5, 0.028), shell, 0, 0.004, 0);
    add(b, new RoundedBoxGeometry(0.118, 0.034, 0.19, 4, 0.014), dark, 0, 0.04, 0.012);
    add(b, new RoundedBoxGeometry(0.122, 0.01, 0.028, 3, 0.004), orange, 0, 0.055, -0.052);
    for (let i = 0; i < 4; i++) add(b, new THREE.BoxGeometry(0.009, 0.004, 0.018), i < 3 ? std("#3ed49a", 0.4, 0, "#3ed49a", 1.6) : dark, -0.024 + i * 0.016, 0.058, 0.07);
    add(b, new RoundedBoxGeometry(0.095, 0.03, 0.05, 3, 0.012), dark, 0, -0.024, -0.118);
    for (const x of [-0.03, 0.03]) add(b, new THREE.CylinderGeometry(0.0085, 0.0085, 0.006, 20), glass, x, -0.012, -0.136, Math.PI / 2);
    for (let i = 0; i < 5; i++) add(b, new THREE.BoxGeometry(0.075, 0.003, 0.006), dark, 0, 0.012 - i * 0.008, 0.136);
    // Antennas
    for (const x of [-0.045, 0.045]) add(b, new THREE.CylinderGeometry(0.003, 0.003, 0.085, 8), dark, x, 0.066, 0.115, -0.5, 0, x * 5);
    const hub = new THREE.CylinderGeometry(0.026, 0.03, 0.036, 28), can = new THREE.CylinderGeometry(0.0235, 0.0235, 0.022, 28), cap = new THREE.SphereGeometry(0.0105, 16, 8, 0, 6.3, 0, 1.6), bg = blade();
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const ex = sx * 0.232, ez = sz * 0.2, len = Math.hypot(ex - sx * 0.055, ez - sz * 0.07), yaw = Math.atan2(ex - sx * 0.055, ez - sz * 0.07);
      const arm = add(b, new RoundedBoxGeometry(0.026, 0.022, len, 3, 0.009), shell, (ex + sx * 0.055) / 2, 0.012, (ez + sz * 0.07) / 2, 0, yaw);
      arm.castShadow = true;
      add(b, new RoundedBoxGeometry(0.0275, 0.006, len * 0.5, 2, 0.003), orange, ex * 0.62 + sx * 0.02, 0.0235, ez * 0.62 + sz * 0.02, 0, yaw);
      add(b, hub, shell, ex, 0.012, ez);
      add(b, can, metal, ex, 0.04, ez);
      const light = sz < 0 ? (sx < 0 ? "#fa4c53" : "#3ed49a") : "#ffffff";
      add(b, new THREE.SphereGeometry(0.0095, 14, 10), std("#222", 0.3, 0, light, 2.6), ex + sx * 0.022, -0.004, ez + sz * 0.014);
      // Landing leg
      add(b, new RoundedBoxGeometry(0.012, 0.088, 0.016, 2, 0.004), dark, ex, -0.046, ez, 0, 0, sx * 0.09);
      add(b, new RoundedBoxGeometry(0.02, 0.01, 0.034, 2, 0.004), dark, ex + sx * 0.005, -0.09, ez);
      const prop = new THREE.Group();
      prop.position.set(ex, 0.056, ez);
      for (const r of [0, Math.PI]) { const m = add(prop, bg, dark, 0, 0, 0, 0, r); m.castShadow = false; }
      add(prop, cap, orange);
      b.add(prop);
      this.props.push(prop);
      const disc = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.158, 48, 1), new THREE.MeshBasicMaterial({ color: "#aebcc4", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(ex, 0.0575, ez);
      b.add(disc);
      this.discs.push(disc);
    }
    this.strobe = std("#222", 0.3, 0, "#ffffff", 0);
    add(b, new THREE.SphereGeometry(0.008, 12, 8), this.strobe, 0, 0.062, 0.1);
    // Camera on a two-axis mount under the nose
    this.gimbal.position.set(0, -0.034, -0.082);
    add(this.gimbal, new THREE.CylinderGeometry(0.017, 0.017, 0.016, 20), dark, 0, 0, 0);
    add(this.gimbal, new RoundedBoxGeometry(0.07, 0.009, 0.014, 2, 0.003), metal, 0, -0.012, 0);
    for (const x of [-0.033, 0.033]) add(this.gimbal, new RoundedBoxGeometry(0.006, 0.042, 0.014, 2, 0.002), metal, x, -0.031, 0);
    const cam = new THREE.Group();
    cam.position.y = -0.043;
    add(cam, new RoundedBoxGeometry(0.052, 0.044, 0.05, 4, 0.01), dark);
    add(cam, new THREE.CylinderGeometry(0.0165, 0.0165, 0.016, 28), metal, 0, 0.002, -0.031, Math.PI / 2);
    add(cam, new THREE.CylinderGeometry(0.0125, 0.0125, 0.004, 28), glass, 0, 0.002, -0.039, Math.PI / 2);
    this.lens.position.z = -0.045;
    cam.add(this.lens);
    this.gimbal.add(cam);
    b.add(this.gimbal);
  }

  /** Tilt of the camera: 0 looks ahead, 90 straight down. */
  look(degrees: number) { this.gimbal.children[this.gimbal.children.length - 1]!.rotation.x = -THREE.MathUtils.degToRad(degrees); }

  /** rpm 0..1. Blades blur into discs as they speed up. */
  update(dt: number, rpm: number, time: number) {
    this.spin += dt * rpm * 46;
    this.props.forEach((p, i) => {
      p.rotation.y = this.spin * (i === 0 || i === 3 ? 1 : -1) + i;
      p.children.forEach((c, k) => { if (k < 2) c.visible = rpm < 0.85; });
    });
    for (const d of this.discs) d.material.opacity = 0.34 * THREE.MathUtils.smoothstep(rpm, 0.15, 0.8);
    this.strobe.emissiveIntensity = rpm > 0.02 && time % 1.1 < 0.07 ? 9 : 0;
  }
}

/** Inflatable boat, 4.6 m long, bow towards -z. */
export function boat(): THREE.Group {
  const g = new THREE.Group(), tube = std("#ff6a2b", 0.55), floor = std("#39444b", 0.8), dark = std("#161d22", 0.5, 0.2), white = std("#e9edef", 0.5);
  const path = new THREE.CatmullRomCurve3([[-0.82, 0, 2.1], [-0.84, 0.02, 0.6], [-0.78, 0.08, -0.9], [-0.42, 0.22, -1.9], [0, 0.3, -2.25], [0.42, 0.22, -1.9], [0.78, 0.08, -0.9], [0.84, 0.02, 0.6], [0.82, 0, 2.1]].map(([x, y, z]) => new THREE.Vector3(x, y! + 0.28, z)));
  add(g, new THREE.TubeGeometry(path, 60, 0.27, 14), tube);
  for (const x of [-0.82, 0.82]) add(g, new THREE.ConeGeometry(0.27, 0.42, 14), tube, x, 0.28, 2.3, Math.PI / 2);
  add(g, new THREE.BoxGeometry(1.25, 0.08, 3.6), floor, 0, 0.18, 0.1);
  add(g, new THREE.BoxGeometry(1.3, 0.5, 0.09), floor, 0, 0.4, 1.95);
  for (const z of [-0.6, 0.7]) add(g, new THREE.BoxGeometry(1.35, 0.06, 0.32), white, 0, 0.52, z);
  add(g, new RoundedBoxGeometry(0.34, 0.5, 0.42, 3, 0.08), dark, 0, 0.92, 2.22);
  add(g, new THREE.BoxGeometry(0.14, 0.9, 0.2), dark, 0, 0.25, 2.3);
  for (const [x, z] of [[-0.35, 0.7], [0.3, 1.5], [0.32, -0.6]] as const) person(g, x, 0.5, z, "#ffcf5c");
  return g;
}

/** Rescue truck, 6.4 m long, front towards -z. */
export function truck(): THREE.Group {
  const g = new THREE.Group(), red = std("#d8492a", 0.45), dark = std("#161d22", 0.6), glass = std("#0d1a22", 0.1, 0.3), white = std("#e9edef", 0.5), rim = std("#9aa5ac", 0.3, 0.6);
  add(g, new RoundedBoxGeometry(2.2, 1.45, 1.7, 3, 0.16), red, 0, 1.45, -2.25);
  add(g, new THREE.BoxGeometry(2.02, 0.62, 0.05), glass, 0, 1.72, -3.09, -0.1);
  for (const x of [-1.11, 1.11]) add(g, new THREE.BoxGeometry(0.03, 0.5, 0.9), glass, x, 1.75, -2.3);
  add(g, new RoundedBoxGeometry(2.25, 1.7, 3.9, 3, 0.1), red, 0, 1.6, 0.85);
  add(g, new THREE.BoxGeometry(2.28, 0.26, 3.92), white, 0, 1.5, 0.85);
  add(g, new THREE.BoxGeometry(2.1, 0.3, 6.2), dark, 0, 0.62, -0.05);
  add(g, new RoundedBoxGeometry(1.3, 0.16, 0.3, 2, 0.05), std("#0b2c40", 0.2, 0, "#38bbea", 1.6), 0, 2.26, -2.4);
  for (const x of [-0.5, 0.5]) add(g, new THREE.BoxGeometry(0.06, 0.08, 3.6), rim, x, 2.52, 0.85);
  for (let i = 0; i < 9; i++) add(g, new THREE.BoxGeometry(1, 0.05, 0.05), rim, 0, 2.52, -0.8 + i * 0.41);
  for (const z of [-2.1, 0.7, 1.9]) for (const x of [-0.98, 0.98]) {
    add(g, new THREE.CylinderGeometry(0.5, 0.5, 0.32, 24), dark, x, 0.5, z, 0, 0, Math.PI / 2);
    add(g, new THREE.CylinderGeometry(0.24, 0.24, 0.34, 16), rim, x, 0.5, z, 0, 0, Math.PI / 2);
  }
  return g;
}

/** Standing figure with an optional raised arm. */
export function person(to: THREE.Object3D, x: number, y: number, z: number, color: string, wave = false): THREE.Group {
  const g = new THREE.Group(), cloth = std(color, 0.8), skin = std("#8a5a3c", 0.8), dark = std("#26323a", 0.9);
  add(g, new THREE.CapsuleGeometry(0.17, 0.42, 4, 10), cloth, 0, 1.12, 0);
  add(g, new THREE.SphereGeometry(0.13, 14, 10), skin, 0, 1.6, 0);
  for (const s of [-1, 1]) add(g, new THREE.CapsuleGeometry(0.075, 0.62, 3, 8), dark, s * 0.09, 0.42, 0);
  add(g, new THREE.CapsuleGeometry(0.055, 0.5, 3, 8), cloth, -0.24, 1.1, 0, 0, 0, -0.2);
  add(g, new THREE.CapsuleGeometry(0.055, 0.5, 3, 8), cloth, 0.27, wave ? 1.62 : 1.1, 0, 0, 0, wave ? -0.45 : 0.2);
  g.position.set(x, y, z);
  to.add(g);
  return g;
}

/** Soft light for the models, made in code. */
export function studio(renderer: THREE.WebGLRenderer, sky = "#8fb0c2", floor = "#2a3b44", sun = "#fff1dc"): THREE.Texture {
  const room = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
  room.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: { a: { value: new THREE.Color(sky) }, b: { value: new THREE.Color(floor) } },
    vertexShader: "varying vec3 p; void main(){ p=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: "varying vec3 p; uniform vec3 a,b; void main(){ gl_FragColor=vec4(mix(b,a,smoothstep(-.35,.5,p.y)),1.); }",
  })));
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(sun).multiplyScalar(14) }));
  lamp.position.set(-5, 6, -4);
  room.add(lamp);
  const t = pmrem.fromScene(room, 0.03).texture;
  pmrem.dispose();
  room.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
  return t;
}
