import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { random } from "@/twin/field";
import { type Name, ease, stage } from "@/twin/stage";

export interface Crowd { start(): void; pointer(x: number, y: number): void; dispose(): void }
export interface Rank { name: string; share: number }
const { damp } = THREE.MathUtils, EACH = 50;
/** How far away the four ranks stand, so that they are as tall in the picture as the people they stand for. The nearest comes last. */
const FAR = [104, 52, 27, 17], DEEP = [26, 15, 6, 3.4];

/** Four ranks of fifty people in daylight. A line of light goes over them: whom the model found gets a colour, the others stay as they are. */
export async function crowd(canvas: HTMLCanvasElement, ranks: Rank[], o: { still: boolean; onLost(): void; names(list: Name[]): void }): Promise<Crowd> {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, 1, 1, 400);
  let wide = 1, high = 1;
  const world = stage(canvas, { shadows: 1, onLost: o.onLost, frame: (dt) => frame(dt), size: (w, h) => { wide = w; high = h; camera.aspect = w / h; spread(); } });
  const sun = new THREE.DirectionalLight("#fff3dc", 2.6);
  scene.add(new THREE.HemisphereLight("#ffffff", "#c3cfc9", 2.3), sun, sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.001;
  sun.target.position.set(0, 0, -62);
  sun.position.set(-70, 46, -20);
  Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 70, bottom: -70, near: 1, far: 260 });
  sun.shadow.camera.updateProjectionMatrix();
  const plain = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: "#2c4650", opacity: 0.26 }));
  plain.receiveShadow = true;
  scene.add(plain);
  const at = (g: THREE.BufferGeometry, x: number, y: number, z = 0, r = 0) => g.rotateZ(r).translate(x, y, z);
  const parts = [at(new THREE.CapsuleGeometry(0.19, 0.42, 5, 12), 0, 1.12), at(new THREE.SphereGeometry(0.14, 16, 12), 0, 1.63), at(new THREE.CapsuleGeometry(0.085, 0.6, 4, 8), -0.1, 0.42), at(new THREE.CapsuleGeometry(0.085, 0.6, 4, 8), 0.1, 0.42), at(new THREE.CapsuleGeometry(0.06, 0.48, 4, 8), -0.27, 1.1, 0, -0.2), at(new THREE.CapsuleGeometry(0.06, 0.48, 4, 8), 0.27, 1.1, 0, 0.2)];
  const body = mergeGeometries(parts)!;
  for (const g of parts) g.dispose();
  const n = ranks.length * EACH, people = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.85 }), n), dice = random(12), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(), p = new THREE.Vector3();
  people.castShadow = people.receiveShadow = true;
  people.frustumCulled = false;
  const list = ranks.flatMap((r, k) => {
    // Which of the fifty were found is drawn by lot; how many is measured.
    const order = Array.from({ length: EACH }, (_, i) => [dice(), i] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]), hit = new Set(order.slice(0, Math.round(r.share * EACH)));
    return Array.from({ length: EACH }, (_, i) => ({ k, u: ((i + 0.15 + dice() * 0.7) / EACH) * 2 - 1, d: FAR[k]! + (dice() - 0.5) * DEEP[k]!, turn: dice() * 6.3, tall: 0.92 + dice() * 0.16, hit: hit.has(i), x: 0, lit: 0 }));
  });
  scene.add(people);
  const bar = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { a: { value: 0 } }, vertexShader: "varying vec2 t; void main(){ t=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }", fragmentShader: "varying vec2 t; uniform float a; void main(){ gl_FragColor=vec4(.04,.42,.6,a*(pow(1.-t.y,2.)*.55+smoothstep(.02,.0,t.y)*.6)); }" }));
  scene.add(bar);
  const eyeUp = 11, tan = () => Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
  /** The ranks fill the width of the picture, however wide it is. */
  function spread() {
    const t = tan();
    for (const s of list) s.x = s.u * s.d * t * 0.97;
    put();
  }
  const pale = new THREE.Color("#c4cdc8"), blue = new THREE.Color("#0b678e"), c = new THREE.Color();
  function put() {
    list.forEach((s, i) => {
      const hop = s.hit ? Math.sin(Math.min(1, s.lit) * Math.PI) * 0.45 : 0;
      people.setMatrixAt(i, m.compose(p.set(s.x, hop, -s.d), q.setFromAxisAngle(up, s.turn), one.setScalar(s.tall)));
      people.setColorAt(i, c.copy(pale).lerp(blue, s.hit ? Math.min(1, s.lit * 2) : 0));
    });
    people.instanceMatrix.needsUpdate = true;
    if (people.instanceColor) people.instanceColor.needsUpdate = true;
  }
  let going = o.still, line = o.still ? 200 : 8, px = 0, py = 0, sx = 0, sy = 0;
  if (o.still) for (const s of list) s.lit = 1;
  const v = new THREE.Vector3(), names: Name[] = [];
  const frame = (dt: number): boolean => {
    sx = damp(sx, px, 3, dt); sy = damp(sy, py, 3, dt);
    let moving = Math.abs(sx - px) + Math.abs(sy - py) > 0.003, changed = false;
    if (going && line < 135) { line += dt * (6 + line * 0.52); moving = true; }
    for (const s of list) if (line > s.d && s.lit < 1) { s.lit = Math.min(1, s.lit + dt * 2.6); changed = true; }
    if (changed) { put(); moving = true; }
    bar.position.set(0, 1.6, -line);
    bar.scale.set(line * tan() * 2.2, 3.2, 1);
    (bar.material.uniforms.a!.value as number) = going && line < 130 ? ease((130 - line) / 20) : 0;
    camera.position.set(sx * 2.2, eyeUp - sy * 1.2, 0);
    camera.lookAt(sx * 0.6, 0, -28);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    world.renderer.render(scene, camera);
    names.length = 0;
    ranks.forEach((r, k) => { const d = FAR[k]! - DEEP[k]! / 2 - (k === 3 ? 0.6 : 0.2 * DEEP[k]!); v.set(-d * tan() * 0.96, 0, -d).project(camera); names.push({ text: r.name, x: ((v.x + 1) / 2) * wide, y: Math.min(high - 12, ((1 - v.y) / 2) * high), tone: "rank", show: ease((line - FAR[k]!) / 4) }); });
    o.names(names);
    return !o.still && moving;
  };
  await world.open(scene, camera);
  return { start() { going = true; world.wake(); }, pointer(x, y) { if (o.still) return; px = x; py = y; world.wake(); }, dispose: () => world.dispose() };
}
