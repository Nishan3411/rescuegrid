import * as THREE from "three";
import { Slab, corners, cut } from "@/twin/block";
import { Buildings, Roads } from "@/twin/city";
import { densify, sharedUniforms } from "@/twin/field";
import { Ground, Water } from "@/twin/ground";
import { boat, studio } from "@/twin/models";
import { path } from "@/twin/sky";
import { type Name, ease, fitTo, stage } from "@/twin/stage";
import type { Recorded, Twin } from "./load";
import { EARTH, MODEL, lamps, satellite, sheet, shine } from "./look";

export interface Gate {
  /** How often somebody has tried, and whether a second person has signed. */
  set(tries: number, ok: boolean): void;
  pointer(x: number, y: number): void;
  dispose(): void;
}
const { damp, degToRad } = THREE.MathUtils, LIFT = 5, REST = 0.012, STOP = 0.034;

/** The route of the plan as a strip of the city. The boat waits at a barrier until a second person has signed. */
export async function gate(canvas: HTMLCanvasElement, twin: Twin, data: Recorded, base: string, o: { still: boolean; onLost(): void; names(list: Name[]): void }): Promise<Gate> {
  const small = innerWidth < 760, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 10, 30000);
  let wide = 1, high = 1;
  const world = stage(canvas, { shadows: 1, onLost: o.onLost, frame: (dt) => frame(dt), size: (w, h) => { wide = w; high = h; camera.aspect = w / h; } }), keep = world.keep, plan = data.plan;
  const piece = cut(data.world, twin.grid, twin, { x: 4050, y: 2560, width: 1830, height: 3560 }, LIFT), { field, to } = piece, { width: W, height: H } = field.size, STAGE = plan.stage;
  const shared = sharedUniforms(LIFT), { sun } = lamps(scene, MODEL), image = await satellite(base);
  shared.uStage.value = STAGE;
  shared.uFogRange.value.set(1e7, 2e7);
  shared.uSun.value.set(0.35, 0.55, 0.6).normalize();
  scene.environment = studio(world.renderer);
  scene.environmentIntensity = 0.6;
  const floor = Math.min(...field.grid.ground) - 34, ground = new Ground(field, shared, MODEL), water = new Water(field, shared, MODEL), origin = to([0, 0]);
  ground.photo(keep(sheet(image, -origin[0] / data.world.width, -origin[1] / data.world.height, W / data.world.width, H / data.world.height)), 0.55);
  ground.u.uGridMix!.value = 0;
  const roads = new Roads(field, shared, MODEL, piece.roads);
  roads.u.uPx!.value = 0.0007;
  roads.u.uFade!.value = 0.6;
  scene.add(ground.mesh, water.mesh, new Slab(field, shared, floor, EARTH).group, new Buildings(field, shared, MODEL, piece.buildings.map((b) => ({ ...b, h: b.h * 0.7 }))).mesh, roads.mesh);
  const middle = new THREE.Vector3(W / 2, (floor + 20) * LIFT, H / 2), all = corners(field, floor, 46);
  shine(sun, shared.uSun.value, middle, 2300, small ? 1024 : 2048);

  const pts = densify(plan.pts.map(to), 30).map(([x, y]) => field.on(x, y, STAGE, 1.2)), way = new THREE.CatmullRomCurve3(pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1), false, "centripetal");
  const asked = path(shared, pts, { color: "#ff6a2b", width: 15, dashed: true }), signed = path(shared, pts, { color: "#3ed49a", width: 15, flow: !o.still });
  for (const m of [asked, signed]) m.material.uniforms.uPx!.value = 1 / 210;
  scene.add(asked, signed);
  const crew = boat();
  crew.scale.setScalar(small ? 74 : 60);
  scene.add(crew);

  // The barrier: two posts and a striped boom. It is drawn as large as the boat, not to scale with the city.
  const bar = new THREE.Group(), boom = new THREE.Group(), paint = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.5 }), orange = paint("#ff5a1f"), white = paint("#f4f6f7"), dark = paint("#1a2329"), signal = new THREE.MeshStandardMaterial({ color: "#200", emissive: "#ff2d1a", emissiveIntensity: 1 });
  const add = (to: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z = 0) => { const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); mesh.castShadow = true; to.add(mesh); };
  for (const x of [-2.6, 2.6]) add(bar, new THREE.BoxGeometry(0.42, 2.1, 0.42), dark, x, 1.05);
  add(bar, new THREE.SphereGeometry(0.26, 18, 12), signal, -2.6, 2.4);
  for (let i = 0; i < 9; i++) add(boom, new THREE.BoxGeometry(0.62, 0.3, 0.16), i % 2 ? white : orange, 0.3 + i * 0.62, 0);
  boom.position.set(-2.6, 1.6, 0);
  bar.add(boom);
  bar.scale.setScalar(small ? 84 : 68);
  const gateAt = way.getPointAt(STOP + 0.036), ahead = way.getTangentAt(STOP + 0.036);
  bar.position.copy(gateAt);
  bar.rotation.y = Math.atan2(-ahead.x, -ahead.z);
  scene.add(bar);

  let tries = 0, ok = false, age = 0, pull = 0, speed = 0, lift = 0, go = 0, alarm = 0, px = 0, py = 0, sx = 0, sy = 0, near = 0;
  const v = new THREE.Vector3(), look = new THREE.Vector3(), names: Name[] = [];
  const frame = (dt: number): boolean => {
    age += dt;
    shared.uTime.value += dt;
    sx = damp(sx, px, 3, dt); sy = damp(sy, py, 3, dt);
    // A push against the barrier: forward, stopped hard, back to its place.
    speed += (-pull * 38 - speed * 5) * dt;
    pull += speed * dt;
    if (pull > 1) { pull = 1; speed *= -0.35; }
    alarm = Math.max(0, alarm - dt * 0.8);
    lift = o.still ? +ok : damp(lift, +ok, 3.2, dt);
    go = ok ? (o.still ? 1 : Math.min(1, go + (lift > 0.7 ? dt / 7 : 0))) : 0;
    near = o.still ? 0 : damp(near, ok && go < 1 ? 1 : 0, 1.6, dt);
    boom.rotation.z = degToRad(84) * lift;
    signal.color.set(ok ? "#0a3" : "#300");
    signal.emissive.set(ok ? "#3ed49a" : "#ff2d1a");
    signal.emissiveIntensity = ok ? 1.6 : 0.8 + alarm * 5 * (0.5 + 0.5 * Math.sin(age * 26));
    const k = ease(go), t = Math.min(0.996, REST + pull * (STOP - REST) + k * (0.996 - REST));
    way.getPointAt(t, crew.position);
    way.getTangentAt(t, look);
    crew.position.y += Math.sin(age * 2.1) * 4;
    crew.rotation.set(Math.sin(age * 1.7) * 0.03 + Math.max(0, pull) * 0.12, Math.atan2(-look.x, -look.z), Math.sin(age * 1.3) * 0.04, "YXZ");
    asked.visible = !ok;
    signed.visible = ok;
    signed.material.uniforms.uEnd!.value = o.still ? 1e9 : ease(lift) * way.getLength() * 1.05;
    const come = o.still ? 1 : ease(age / 2.2);
    v.copy(middle).lerp(crew.position, near * 0.35);
    fitTo(camera, v, degToRad(62 + sx * 14 - (1 - come) * 60), degToRad(33 - sy * 7), all, 0.02);
    camera.position.lerp(v, near * 0.2);
    camera.updateMatrixWorld();
    world.renderer.render(scene, camera);
    names.length = 0;
    const put = (at: THREE.Vector3, up: number, text: string, tone: string) => { v.copy(at); v.y += up; v.project(camera); names.push({ text, tone, x: ((v.x + 1) / 2) * wide, y: ((1 - v.y) / 2) * high, show: come }); };
    put(pts[pts.length - 1]!, 60, wide < 460 ? "Hospital" : plan.to, "base");
    put(crew.position, 190, "Boat 1", ok ? "ok" : "people");
    o.names(names);
    return !o.still;
  };
  await world.open(scene, camera);
  return {
    set(n, yes) { if (n > tries && !yes) { speed = 7.5; alarm = 1; } if (!yes) go = 0; tries = n; ok = yes; if (o.still) frame(0); world.wake(); },
    pointer(x, y) { px = x; py = y; },
    dispose: () => world.dispose(),
  };
}
