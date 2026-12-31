import * as THREE from "three";
import type { Pt } from "@/lib/types";
import { Slab, cut } from "@/twin/block";
import { Buildings, Roads } from "@/twin/city";
import { random, sharedUniforms } from "@/twin/field";
import { Ground, Water } from "@/twin/ground";
import { Drone, person, studio } from "@/twin/models";
import { Rain, path } from "@/twin/sky";
import { type Name, ease, fitTo, stage } from "@/twin/stage";
import type { Recorded, Twin } from "./load";
import { EARTH, MODEL, lamps, satellite, sheet, shine } from "./look";

export type Say = "person" | "again" | "nobody";
export interface Street {
  /** The candidate that is looked at, what was said about the ones before, and whether the answer is shown. */
  set(at: number, says: Say[], done: boolean): void;
  pointer(x: number, y: number): void;
  dispose(): void;
}
const { damp, degToRad } = THREE.MathUtils, STAGE = 5.48, HIGH = 30;
const TONE: Record<Say, string> = { person: "#3ed49a", again: "#38bbea", nobody: "#ff6a70" };

/** The street of the scan at night, cut out of the city. A drone holds its searchlight on the picture in question. */
export async function street(canvas: HTMLCanvasElement, twin: Twin, data: Recorded, base: string, o: { still: boolean; onLost(): void; names(list: Name[]): void }): Promise<Street> {
  const small = innerWidth < 760, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(26, 1, 1, 2000);
  let wide = 1, high = 1;
  const world = stage(canvas, { shadows: 1, onLost: o.onLost, frame: (dt) => frame(dt), size: (w, h) => { wide = w; high = h; camera.aspect = w / h; } }), keep = world.keep;
  world.renderer.shadowMap.autoUpdate = true;
  const box = { x: 5550, y: 4870, width: 200, height: 170 }, piece = cut(data.world, twin.grid, twin, box, 1), { field, to } = piece, { width: W, height: H } = field.size;
  const shared = sharedUniforms(1), { hemi, sun } = lamps(scene, MODEL), image = await satellite(base);
  shared.uStage.value = STAGE;
  shared.uFogRange.value.set(1e6, 2e6);
  shared.uSun.value.set(-0.5, 0.62, -0.6).normalize();
  shared.uRain.value = o.still ? 0 : 1;
  hemi.intensity = 0.95;
  sun.color.set("#a9c7da");
  sun.intensity = 0.75;
  scene.environment = studio(world.renderer);
  scene.environmentIntensity = 0.45;
  const night = { ...MODEL, shallow: new THREE.Color("#24607c"), deep: new THREE.Color("#082a40"), roof: new THREE.Color("#a5b0b4"), wall: new THREE.Color("#5f6e76"), waterAlpha: 0.95, glint: new THREE.Color("#5f8ba0"), sky: new THREE.Color("#1b3340") };
  const floor = Math.min(...field.grid.ground) - 9, ground = new Ground(field, shared, night), water = new Water(field, shared, night);
  const origin = to([0, 0]);
  ground.photo(keep(sheet(image, -origin[0] / data.world.width, -origin[1] / data.world.height, W / data.world.width, H / data.world.height)), 0.5);
  ground.u.uGridMix!.value = ground.u.uContour!.value = 0;
  water.u.uSwell!.value = 0.8;
  const houses = new Buildings(field, shared, night, piece.buildings, 0.75), roads = new Roads(field, shared, night, piece.roads);
  roads.u.uState!.value = 0;
  roads.u.uPx!.value = 0.0004;
  scene.add(ground.mesh, water.mesh, new Slab(field, shared, floor, { ...EARTH, shallow: night.shallow, deep: night.deep }).group, houses.mesh, roads.mesh);
  const rain = new Rain(shared, 150, small ? 500 : 1100, "#cfe4ee");
  scene.add(rain.mesh);
  // The light falls on the roof where there is one, and on the water elsewhere.
  const over = ([x, y]: Pt) => { let z = -1e9; for (const b of piece.buildings) { let hit = false; for (let i = 0, j = b.p.length - 1; i < b.p.length; j = i++) { const [ax, ay] = b.p[i]!, [bx, by] = b.p[j]!; if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit; } if (hit) z = Math.max(z, b.z + b.h); } return z; };
  const at3 = (p: Pt, up = 0) => { const q = to(p), v = field.on(...q, STAGE, up); v.y = Math.max(v.y, over(q) + up); return v; };
  const middle = at3([5654, 4958], 2), all = ([[5583, 4926], [5727, 4926], [5583, 4998], [5727, 4998]] as Pt[]).flatMap((p) => [at3(p), at3(p, 10)]);
  shine(sun, shared.uSun.value, middle, 150, 1024);

  // -- the drone and its light ------------------------------------------------------------------------------------------------
  const drone = new Drone(), lamp = new THREE.SpotLight("#fff0d2", 9, 0, 0.2, 0.35, 0), here = new THREE.Vector3(), eye = new THREE.Vector3();
  drone.group.scale.setScalar(small ? 13 : 11);
  lamp.castShadow = true;
  lamp.shadow.mapSize.setScalar(1024);
  lamp.shadow.bias = -0.002;
  lamp.shadow.camera.near = 4;
  lamp.shadow.camera.far = 90;
  water.u.uLampC!.value = new THREE.Color("#c9b68e");
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 1, 1, 48, 1, true).translate(0, -0.5, 0), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: "varying float t; varying vec3 n,e; void main(){ t=-position.y; n=normalize(normalMatrix*normal); vec4 m=modelViewMatrix*vec4(position,1.); e=normalize(-m.xyz); gl_Position=projectionMatrix*m; }",
    fragmentShader: "varying float t; varying vec3 n,e; void main(){ float f=pow(abs(dot(normalize(n),e)),1.6); gl_FragColor=vec4(vec3(1.,.9,.7)*f*mix(.42,.1,t),1.); }",
  }));
  beam.renderOrder = 8;
  scene.add(drone.group, lamp, lamp.target, beam);

  // -- circles, and the people for the end -------------------------------------------------------------------------------------
  const found = data.found, rings = found.map((f) => {
    const v: THREE.Vector3[] = [];
    const m0 = at3([f.x, f.y], 0.6);
    for (let i = 0; i <= 64; i++) { const a = (i / 64) * Math.PI * 2; v.push(new THREE.Vector3(m0.x + Math.cos(a) * f.r, m0.y, m0.z - Math.sin(a) * f.r)); }
    const m = path(shared, v, { color: "#ff6a2b", width: 0.34 });
    m.material.depthTest = false;
    m.visible = false;
    scene.add(m);
    return m;
  });
  const marks = found.map((f) => at3([f.x, f.y], 1).add(new THREE.Vector3(f.r * 0.7, 0, -f.r * 0.7)));
  const crowd = new THREE.Group(), dice = random(8), clothes = ["#e05a45", "#5f7f9c", "#f0c12e", "#e07a96", "#6d96c4", "#8a939b", "#8fb0d8", "#eef2f4", "#5f9a7c", "#c08f66"];
  data.people.forEach((p, i) => { const [x, y] = to([p.x, p.y]), q = field.at(x, y, p.z), g = person(crowd, q.x, q.y - (p.where === "water" ? 0.9 : 0), q.z, clothes[i]!, true); g.rotation.y = dice() * 6.3; });
  const twice = new THREE.Group();
  for (const f of found) if (f.kind === "again" && f.true !== null) { const p = data.people[f.true]!, a = at3([f.x, f.y], 1), b = at3([p.x, p.y], 1), m = path(shared, [a, a.clone().lerp(b, 0.5).setY(Math.max(a.y, b.y) + 1), b], { color: "#38bbea", width: 0.3, dashed: true }); m.material.depthTest = false; twice.add(m); }
  scene.add(crowd, twice);

  let now = 0, says: Say[] = [], done = false, age = 0, close = 0, px = 0, py = 0, sx = 0, sy = 0, end = 0, clock = 0, ringAge = 0;
  const aimAt = new THREE.Vector3(), want = new THREE.Vector3(), v = new THREE.Vector3(), names: Name[] = [], speed = new THREE.Vector3();
  const spots = found.map((f) => at3([f.x, f.y])), spotOf = (i: number) => spots[Math.min(i, found.length - 1)]!;
  here.copy(spotOf(0));
  eye.copy(here);
  const frame = (dt: number): boolean => {
    age += dt; clock += dt; ringAge += dt;
    shared.uTime.value = clock;
    sx = damp(sx, px, 3, dt); sy = damp(sy, py, 3, dt);
    const f = found[Math.min(now, found.length - 1)]!;
    want.copy(spotOf(now));
    if (done) want.set(W * 0.5, want.y, H * 0.5);
    const quick = o.still ? 1e3 : 1;
    // The drone flies there first, and the light follows it.
    v.copy(eye);
    eye.x = damp(eye.x, want.x, 2.6 * quick, dt || 1); eye.z = damp(eye.z, want.z, 2.6 * quick, dt || 1);
    here.x = damp(here.x, want.x, 4.2 * quick, dt || 1); here.z = damp(here.z, want.z, 4.2 * quick, dt || 1); here.y = want.y;
    if (dt) speed.lerp(v.sub(eye).multiplyScalar(-1 / dt), Math.min(1, dt * 6));
    end = o.still ? +done : damp(end, +done, 2.4, dt);
    const up = here.y + HIGH + Math.sin(clock * 0.9) * 0.5 + end * 8, reach = Math.max(4.6, f.r * 1.5) + end * 34;
    drone.group.position.set(eye.x + 6, up, eye.z + 9);
    drone.group.rotation.set(0, Math.atan2(-(here.x - drone.group.position.x), -(here.z - drone.group.position.z)), 0);
    drone.body.rotation.set(THREE.MathUtils.clamp(speed.length() * -0.012, -0.3, 0), 0, Math.sin(clock * 0.8) * 0.03);
    drone.look(72);
    drone.update(dt, 1, clock);
    lamp.position.copy(drone.group.position);
    lamp.target.position.copy(here);
    const h = lamp.position.distanceTo(here);
    lamp.angle = Math.atan(reach / h);
    lamp.intensity = 7 - end * 4.6;
    (water.u.uLamp!.value as THREE.Vector4).set(here.x, 0, here.z, reach);
    (water.u.uLampC!.value as THREE.Color).set("#c9b68e").multiplyScalar(1 - end * 0.72);
    beam.position.copy(lamp.position);
    beam.scale.set(reach, h, reach);
    beam.quaternion.setFromUnitVectors(v.set(0, -1, 0), want.copy(here).sub(lamp.position).normalize());
    beam.visible = end < 0.7;
    rings.forEach((r, i) => {
      const is = i === now && !done;
      r.visible = done || i <= now;
      const u = r.material.uniforms;
      (u.uColor!.value as THREE.Color).set(done ? TONE[found[i]!.kind] : is ? "#ff6a2b" : TONE[says[i]!] ?? "#a2b5c2");
      u.uEnd!.value = is && !o.still ? ease(ringAge / 0.8) * f.r * 6.4 + 0.01 : 1e9;
      u.uOpacity!.value = is ? 1 : 0.85;
    });
    crowd.visible = twice.visible = end > 0.02;
    crowd.children.forEach((g, i) => { const k = o.still ? end : ease(end * 1.8 - i * 0.07); g.scale.setScalar(2.3 * k + 0.001); });
    // The camera leans towards the place, and steps back for the answer.
    const come = o.still ? 1 : ease(age / 2.4);
    close = o.still ? +!done : damp(close, done ? 0 : 1, 2, dt);
    aimAt.copy(middle).lerp(v.set(here.x, middle.y, here.z), 0.3 * close);
    fitTo(camera, aimAt, degToRad(24 + sx * 12 + (1 - come) * 48), degToRad(37 - sy * 7 + (1 - come) * 16), all, 0.0);
    camera.position.lerp(aimAt, 0.1 * close);
    camera.updateMatrixWorld();
    rain.follow(camera, 150);
    world.renderer.render(scene, camera);
    names.length = 0;
    found.forEach((q, i) => {
      if (!done && i > now) return;
      v.copy(marks[i]!).project(camera);
      names.push({ text: String(q.n), x: ((v.x + 1) / 2) * wide, y: ((1 - v.y) / 2) * high, tone: done ? q.kind : i === now ? "now" : says[i]! });
    });
    o.names(names);
    return !o.still;
  };
  await world.open(scene, camera);
  return {
    set(at, list, all) { if (at !== now || all !== done) ringAge = 0; now = at; says = list; done = all; if (o.still) { frame(0); } world.wake(); },
    pointer(x, y) { px = x; py = y; },
    dispose: () => world.dispose(),
  };
}
