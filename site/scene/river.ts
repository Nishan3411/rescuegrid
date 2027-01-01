import * as THREE from "three";
import type { Pt } from "@/lib/types";
import { Slab, corners } from "@/twin/block";
import { Buildings, Roads, hospitals } from "@/twin/city";
import { Field, densify, sharedUniforms } from "@/twin/field";
import { Ground, Water } from "@/twin/ground";
import { path } from "@/twin/sky";
import { type Name, ease, fitTo, stage } from "@/twin/stage";
import type { Recorded, Twin } from "./load";
import { EARTH, MODEL, lamps, satellite, sheet, shine } from "./look";

/** Heights are drawn eight times larger here, and the page says so. The houses a little less, or they would be needles. */
export const TALL = 8;
const FLOOR = -22, { damp, degToRad } = THREE.MathUtils;

export interface RiverSpace {
  set(height: number, truck: Pt[] | null, boat: Pt[]): void;
  pointer(x: number, y: number): void;
  dispose(): void;
}

/** The whole city as a block on a table. The river stands in the cut, and rises with the slider. */
export async function river(canvas: HTMLCanvasElement, twin: Twin, data: Recorded, base: string, goal: Pt, o: { still: boolean; onLost(): void; names(list: Name[]): void }): Promise<RiverSpace> {
  const small = innerWidth < 760, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 10, 60000);
  const world = stage(canvas, { shadows: 1, onLost: o.onLost, frame: (dt) => frame(dt), size: (w, h) => { wide = w; high = h; camera.aspect = w / h; } }), keep = world.keep;
  world.renderer.shadowMap.autoUpdate = false;
  let wide = 1, high = 1;
  const image = await satellite(base), W = data.world.width, H = data.world.height;
  const field = new Field(data.world, twin.grid, TALL), shared = sharedUniforms(TALL), { sun } = lamps(scene, MODEL);
  shared.uFogRange.value.set(1e7, 2e7);
  shared.uSun.value.set(-0.62, 0.55, 0.42).normalize();
  const ground = new Ground(field, shared, MODEL), water = new Water(field, shared, MODEL), slab = new Slab(field, shared, FLOOR, EARTH);
  ground.photo(keep(sheet(image, 0, 0, 1, 1)), MODEL.photo);
  ground.u.uGridMix!.value = 0;
  water.u.uSwell!.value = 1.5;
  // On a phone only the larger houses: the small ones are less than a pixel there.
  const spread = (p: Pt[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const [x, y] = p[i]!, [u, v] = p[(i + 1) % p.length]!; a += x * v - u * y; } return Math.abs(a / 2); };
  const houses = twin.buildings.filter((b) => !small || spread(b.p) > 170).map((b) => ({ ...b, h: b.h * 0.55 }));
  const city = new Buildings(field, shared, MODEL, houses), roads = new Roads(field, shared, MODEL, twin.roads);
  const crosses = hospitals(field, data.health.map(([x, y], i) => ({ id: String(i), kind: "hospital", name: "", x, y })));
  crosses.scale.set(1, 1, 1);
  scene.add(ground.mesh, water.mesh, slab.group, city.mesh, roads.mesh, crosses);
  const middle = new THREE.Vector3(W / 2, 4 * TALL, H / 2), all = corners(field, FLOOR, 52);
  shine(sun, shared.uSun.value, middle, 5400, small ? 1024 : 2048);
  world.renderer.shadowMap.needsUpdate = true;

  const lines = new THREE.Group();
  scene.add(lines);
  let goalStage = 2.5, now = 0, px = 0, py = 0, sx = 0, sy = 0, age = 0, drawn = 0, wantTruck: Pt[] | null = null, wantBoat: Pt[] = [];
  const lay = () => {
    for (const m of [...lines.children] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]) { lines.remove(m); m.geometry.dispose(); m.material.dispose(); }
    const line = (p: Pt[], color: string, width: number) => { const m = path(shared, densify(p, 40).map(([x, y]) => field.on(x, y, goalStage, 1.4)), { color, width, flow: !o.still }); m.material.uniforms.uPx!.value = 1 / 230; lines.add(m); };
    if (wantBoat.length) line(wantBoat, "#6fd3ff", 26);
    if (wantTruck) line(wantTruck, "#ffd97a", 18);
    drawn = 0;
  };
  const v = new THREE.Vector3(), names: Name[] = [];
  const frame = (dt: number): boolean => {
    age += dt;
    shared.uTime.value += dt;
    now = o.still ? goalStage : damp(now, goalStage, 2.6, dt);
    shared.uStage.value = now;
    sx = damp(sx, px, 3, dt);
    sy = damp(sy, py, 3, dt);
    // The block turns in from the side once, then follows the pointer.
    const come = o.still ? 1 : ease(age / 2.2), az = degToRad(-31 + sx * 13 - (1 - come) * 55), el = degToRad(34 - sy * 7 + (1 - come) * 18);
    fitTo(camera, middle, az, el, all, wide > high ? 0.02 : 0);
    roads.u.uPx!.value = (Math.tan(degToRad(camera.fov) / 2) * 1.5) / high;
    drawn = Math.min(1, drawn + dt / 0.9);
    for (const m of lines.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]) m.material.uniforms.uEnd!.value = o.still || drawn >= 1 ? 1e9 : ease(drawn) * 9000;
    world.renderer.render(scene, camera);
    names.length = 0;
    for (const [p, text, tone] of [[data.base, "Fire station", "base"], [goal, "People", "people"]] as const) {
      v.copy(field.on(p[0], p[1], now, 9)).project(camera);
      names.push({ text, tone, x: ((v.x + 1) / 2) * wide, y: ((1 - v.y) / 2) * high, show: come });
    }
    o.names(names);
    return !o.still; // the water moves as long as somebody can see it
  };
  await world.open(scene, camera);
  return {
    set(height, truck, boat) { goalStage = height; if (truck !== wantTruck || boat !== wantBoat) { wantTruck = truck; wantBoat = boat; } lay(); if (o.still) frame(0); world.wake(); },
    pointer(x, y) { px = x; py = y; },
    dispose: () => world.dispose(),
  };
}
