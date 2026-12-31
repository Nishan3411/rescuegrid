import * as THREE from "three";
import type { Pt } from "@/lib/types";
import { Buildings, Roads, hospitals, trees } from "@/twin/city";
import { Field, densify, random, sharedUniforms } from "@/twin/field";
import { Ground, Water } from "@/twin/ground";
import { Drone, boat, person, studio } from "@/twin/models";
import { NIGHT, type Palette } from "@/twin/palette";
import { Clouds, Rain, path } from "@/twin/sky";
import { loadTwin, type Recorded } from "./load";

/** kind "guess" is drawn around a person; the others are names. */
export interface Label { text: string; x: number; y: number; show: number; kind: "guess" | "sure" | "place" | "unit" | "drone" | "none"; w: number; h: number }
export interface Readout { s: number; stage: number; east: number; north: number; up: number }
export interface Scene {
  set(s: number, now?: boolean): void;
  pointer(x: number, y: number): void;
  resize(): void;
  run(on: boolean): void;
  dispose(): void;
}
interface Options { still: boolean; small: boolean; base: string; onReady(): void; onFrame(labels: Label[], r: Readout): void }

/** Heights are drawn a little larger than they are, and the site says so. */
export const LIFT = 1.5;
const { clamp, lerp, smoothstep, degToRad, damp } = THREE.MathUtils;
const between = (s: number, a: number, b: number, c = 99, d = 100) => smoothstep(s, a, b) * (1 - smoothstep(s, c, d));
const breathe = () => new Promise<void>((ok) => setTimeout(ok));
const c = (hex: string) => new THREE.Color(hex);

/** A storm at dusk: the night colours of the app with more light in the sky. */
const DUSK: Palette = {
  ...NIGHT, sky: c("#1a2b34"), low: c("#22363a"), mid: c("#2f4344"), high: c("#3c4c49"), photo: 0.85, line: c("#54727c"),
  shallow: c("#3b7f95"), deep: c("#0d3447"), foam: c("#b9dce6"), glint: c("#ffd9b8"), waterAlpha: 0.94,
  roof: c("#94a3a8"), wall: c("#5d6c73"), tree: c("#35584a"), hemiSky: c("#a9cbdb"), hemiGround: c("#33434a"), hemi: 1.75, sun: c("#ffcfa0"), sunPower: 2.3,
};
const HERE: Pt = [5652, 4962];
/** The height of the water over the scroll: high now, low in the satellite picture, rising again. */
const RIVER: Pt[] = [[0, 5.48], [0.55, 5.48], [0.95, 1], [1.42, 1], [2.08, 5.48], [5.4, 5.48], [6, 5.75], [7, 5.75]];
const along = (track: Pt[], at: number) => { for (let i = 1; i < track.length; i++) if (at <= track[i]![0]) { const a = track[i - 1]!, b = track[i]!; return at <= a[0] ? a[1] : lerp(a[1], b[1], (at - a[0]) / (b[0] - a[0])); } return track[track.length - 1]![1]; };

type Pose = { at: Pt | "drone"; up: number; dist: number; around: number; above: number; fov: number };
const POSES: Pose[] = [
  { at: "drone", up: 0, dist: 1.42, around: 126, above: 8, fov: 42 },
  { at: [3000, 3300], up: 0, dist: 12700, around: 0, above: 89.5, fov: 34 },
  { at: [4750, 4250], up: 0, dist: 3700, around: -24, above: 30, fov: 36 },
  { at: "drone", up: -3.2, dist: 15, around: 38, above: 21, fov: 50 },
  { at: [5652, 4958], up: 2, dist: 118, around: 158, above: 44, fov: 38 },
  { at: [5619.3, 4947.8], up: 9, dist: 21, around: 196, above: 40, fov: 38 },
  { at: [4880, 4150], up: 0, dist: 5000, around: -12, above: 52, fov: 36 },
  { at: [3300, 3000], up: 0, dist: 8700, around: -22, above: 41, fov: 34 },
];

export async function createScene(canvas: HTMLCanvasElement, data: Recorded, o: Options): Promise<Scene> {
  const twin = await loadTwin(o.base, data.world.rows * data.world.cols);
  await breathe();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(DUSK.sky);
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
  const scene = new THREE.Scene(), close = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, 1, 30000), lens = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
  const field = new Field(data.world, twin.grid, LIFT), shared = sharedUniforms(LIFT), H = data.world.height;
  shared.uStage.value = 5.48;
  shared.uFog.value.copy(DUSK.sky).convertLinearToSRGB();
  shared.uSun.value.set(-0.72, 0.42, 0.5).normalize(); // low in the south-west

  const env = studio(renderer, "#9dbccb", "#26373f", "#ffd2a6");
  scene.environment = close.environment = env;
  scene.environmentIntensity = 0.7;
  close.environmentIntensity = 1.15;
  const hemi = new THREE.HemisphereLight(DUSK.hemiSky, DUSK.hemiGround, DUSK.hemi), sun = new THREE.DirectionalLight(DUSK.sun, DUSK.sunPower);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(o.small ? 1024 : 2048);
  sun.shadow.bias = -0.0006;
  scene.add(hemi, sun, sun.target);
  const rim = new THREE.DirectionalLight("#ff9c58", 3.4), key = new THREE.DirectionalLight("#dcecf4", 1.5);
  rim.position.set(-6, 2.6, 5);
  key.position.set(5, 6, -3);
  close.add(rim, key, new THREE.HemisphereLight("#a9cbdb", "#1d2b32", 1.1));
  await breathe();

  // -- the sky and the land outside the map ---------------------------------------------------------------------------------
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { ...shared, uWarm: { value: 1 } },
    vertexShader: "varying vec3 p; void main(){ p=position; vec4 q=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=q.xyww; }",
    fragmentShader: `varying vec3 p; uniform vec3 uFog; uniform float uTime,uWarm;
      float h(vec2 q){ return fract(sin(dot(q,vec2(41.3,289.1)))*45758.5); }
      float n(vec2 q){ vec2 i=floor(q),f=fract(q); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y); }
      float fbm(vec2 q){ float a=0.,w=.5; for(int i=0;i<5;i++){ a+=w*n(q); q=q*2.03+vec2(7.1,3.3); w*=.5; } return a; }
      void main(){ vec3 d=normalize(p); float y=max(d.y,0.);
        vec2 q=d.xz/(d.y+.13)*1.35+vec2(uTime*.006,uTime*.002); float k=fbm(q+fbm(q*.6)*1.3);
        vec3 c=mix(uFog,vec3(.045,.085,.108),smoothstep(0.,.5,y));
        c=mix(c,c*.52+vec3(.006,.012,.016),smoothstep(.42,.72,k)*smoothstep(.015,.2,y));
        float west=pow(max(dot(normalize(vec2(d.x,d.z)),normalize(vec2(-.78,.62))),0.),5.);
        float slit=smoothstep(.008,.05,y)*(1.-smoothstep(.035,.17,y+k*.075));
        c+=vec3(1.,.46,.18)*west*slit*.62*uWarm; c+=vec3(.42,.24,.14)*west*(1.-smoothstep(.0,.5,y))*.32*smoothstep(.0,.05,y)*uWarm;
        gl_FragColor=vec4(c,1.); }`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // -- the city --------------------------------------------------------------------------------------------------------------
  const ground = new Ground(field, shared, DUSK);
  await breathe();
  const water = new Water(field, shared, DUSK);
  ground.u.uContour!.value = 0;
  ground.u.uGridMix!.value = 0;
  scene.add(ground.mesh, water.mesh);
  await breathe();
  const city = new THREE.Group(), blocks: Buildings[] = [];
  for (let i = 0; i < twin.buildings.length; i += 1100) { const b = new Buildings(field, shared, DUSK, twin.buildings.slice(i, i + 1100), 0.62); blocks.push(b); city.add(b.mesh); await breathe(); }
  const roads = new Roads(field, shared, DUSK, twin.roads);
  await breathe();
  const crosses = hospitals(field, data.health.map(([x, y], i) => ({ id: String(i), kind: "hospital", name: "", x, y })));
  city.add(roads.mesh, crosses);
  scene.add(city);
  const image = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `${o.base}/satellite.webp`; });
  const photo = new THREE.Texture(image);
  photo.colorSpace = THREE.SRGBColorSpace;
  photo.anisotropy = 8;
  photo.needsUpdate = true;
  ground.photo(photo, DUSK.photo);
  await breathe();
  {
    const cv = document.createElement("canvas"), x = cv.getContext("2d", { willReadFrequently: true })!;
    cv.width = image.width; cv.height = image.height;
    x.drawImage(image, 0, 0);
    city.add(trees(field, shared, DUSK, x.getImageData(0, 0, cv.width, cv.height), twin.buildings, o.small ? 2500 : 8000));
  }
  await breathe();

  // -- the people of the synthetic clip, where they stand in it ----------------------------------------------------------------
  const crowd = new THREE.Group(), clothes = ["#a34a3c", "#3a4650", "#f0c12e", "#d06a86", "#5d7fa3", "#444b52", "#7c97b8", "#dfe5e8", "#3d5a4a", "#8c6f55"], dice = random(8);
  const spots = data.people.map((p, i) => {
    const at = field.at(p.x, p.y, p.z), g = person(crowd, at.x, at.y - (p.where === "water" ? 0.75 : 0), at.z, clothes[i]!, i % 3 !== 1);
    g.rotation.y = dice() * 6.3;
    g.scale.setScalar(1.12);
    return at;
  });
  scene.add(crowd);

  // -- weather -------------------------------------------------------------------------------------------------------------------
  const rain = new Rain(shared, 34, o.small ? 260 : 620, "#cfe4ee");
  const clouds = new Clouds(shared, o.small ? 90 : 170, { x: [-2600, 8600], z: [-2600, 9200], y: [2500, 4600] }, [900, 2300]);
  clouds.u.uLight.value.set("#8fa5b0");
  clouds.u.uShade.value.set("#22343e");
  scene.add(rain.mesh, clouds.group);

  // -- the search, the routes, the teams -----------------------------------------------------------------------------------------
  const drone = new Drone();
  drone.look(28);
  close.add(drone.group);
  const beam = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1, true), new THREE.MeshBasicMaterial({ color: "#38bbea", transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
  beam.renderOrder = 7;
  beam.rotation.y = Math.PI / 4;
  scene.add(beam);
  const flight = new THREE.CatmullRomCurve3(data.search.drones[1]!.track.map(([x, y, z]) => field.on(x, y, 5.48, z)), false, "catmullrom", 0.35), steps = data.search.drones[1]!.track.length - 1;
  const lanes = new THREE.Group(), high = field.on(5600, 4960, 5.48, 60).y, line = (p: Pt[], up = 1.6, step = 22) => densify(p, step).map(([x, y]) => field.on(x, y, 5.6, up));
  for (const [a, b] of data.search.strips) { const p = field.at(a[0], a[1], 0), q = field.at(b[0], b[1], 0); p.y = q.y = high; lanes.add(path(shared, [p, q], { color: "#38bbea", width: 0.22, dashed: true, opacity: 0.7 })); }
  lanes.add(path(shared, line([[5250, 4680], [5950, 4680], [5950, 5240], [5250, 5240], [5250, 4680]]), { color: "#38bbea", width: 0.5 }));
  for (const l of lanes.children) (l as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms.uPx!.value = 1 / 620;
  const rings = new THREE.Group();
  for (const f of data.found.filter((f) => f.kind === "person")) { const v: THREE.Vector3[] = []; for (let i = 0; i <= 48; i++) { const a = (i / 48) * Math.PI * 2; v.push(field.on(f.x + Math.cos(a) * f.r, f.y + Math.sin(a) * f.r, 5.48, 0.5)); } rings.add(path(shared, v, { color: "#ff6a2b", width: 0.16 })); }
  const way = data.plan.pts, asked = path(shared, line(way), { color: "#ff6a2b", width: 6, dashed: true }), signed = path(shared, line(way), { color: "#3ed49a", width: 6, flow: true });
  const cut = path(shared, line(data.ways[data.routes.vehicle[0]!.way]!), { color: "#ffd97a", width: 5, dashed: true, opacity: 0.8 });
  scene.add(lanes, rings, asked, signed, cut);
  const way3 = new THREE.CatmullRomCurve3(line(way, 0.4, 40), false, "centripetal"), crew = boat(), crewAt = new THREE.Vector3();
  scene.add(crew);
  const helper = boat(), helperAt = field.on(5622, 4973, 5.48, 0);
  helper.rotation.y = -1.2;
  scene.add(helper);
  await breathe();

  // -- state ---------------------------------------------------------------------------------------------------------------------
  let s = 0, goal = 0, W = 1, Hh = 1, ratio = 1, going = false, frame = 0, before = 0, clock = 100, ready = false, dead = false, sx = 0, sy = 0, px = 0, py = 0, slow = 0, count = 0, yaw = 0;
  const target = new THREE.Vector3(), a3 = new THREE.Vector3(), b3 = new THREE.Vector3(), v = new THREE.Vector3(), away = new THREE.Vector3(), bird = new THREE.Vector3(), shade = new THREE.Vector4();
  const hover = field.on(5664, 4990, 5.48, 15), watch = field.on(5650, 4992, 5.48, 27), fly = new THREE.Vector3(), ahead = new THREE.Vector3();
  const portrait = () => W / Hh < 0.95;

  const aim = (dt: number) => {
    shared.uTime.value = clock;
    const stage = (shared.uStage.value = along(RIVER, s));
    // The drone: hovering, then on its recorded search, then above the street.
    const turn = steps * data.search.dt, u = ((clock * 1.4) % (turn * 2)) / turn, t01 = clamp(u > 1 ? 2 - u : u, 0.12, 0.88);
    flight.getPoint(t01, fly);
    flight.getPoint(clamp(t01 + (u > 1 ? -0.004 : 0.004), 0, 1), ahead).sub(fly);
    const search = between(s, 0.9, 1.1, 3.25, 3.85), over = smoothstep(s, 3.25, 3.85);
    bird.copy(hover).lerp(fly, search).lerp(watch, over);
    if (search < 0.02 && over < 0.5) bird.copy(hover);
    const calm = o.still ? 0 : 1 - search;
    bird.y += Math.sin(clock * 0.9) * 0.05 * calm;
    const want = search > 0.5 ? Math.atan2(-ahead.x, -ahead.z) : over > 0.5 ? Math.PI : -0.62, d = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
    yaw += d * (dt ? Math.min(1, dt * 4) : 1);
    drone.group.position.copy(bird);
    drone.group.rotation.set(0, yaw, 0);
    drone.body.rotation.set(-0.17 * search + Math.sin(clock * 0.7) * 0.02 * calm, 0, Math.sin(clock * 0.83 + 1) * 0.028 * calm - sx * 0.05 * calm);
    drone.look(lerp(22, 78, Math.max(search, over)));
    drone.update(dt, 1, clock);

    const i = clamp(Math.floor(s), 0, POSES.length - 1), j = Math.min(i + 1, POSES.length - 1), t = smoothstep(s - i, 0.06, 0.94), a = POSES[i]!, b = POSES[j]!, tall = portrait();
    const place = (p: Pose, out: THREE.Vector3) => { if (p.at === "drone") out.copy(p === POSES[0] ? hover : fly); else out.copy(field.on(p.at[0] + (tall && p === POSES[7] ? 500 : 0), p.at[1], stage)); out.y += p.up; return out; };
    const far = (p: Pose) => p.dist * (p === POSES[0] ? (tall ? 1.75 : 1) : tall ? (p === POSES[1] ? 1.5 : p.dist > 4000 ? 1.72 : 1.35) : W / Hh < 1.45 && p.dist > 3000 ? 1.14 : 1);
    target.copy(place(a, a3)).lerp(place(b, b3), i === 0 ? t * t * t : t);
    const dist = Math.exp(lerp(Math.log(far(a)), Math.log(far(b)), t)), low = 1 - smoothstep(dist, 40, 2500);
    const az = degToRad(lerp(a.around, b.around, t) + sx * (3 + 4 * low)), el = degToRad(clamp(lerp(a.above, b.above, t) + sy * 2.5 * (s > 0.8 && s < 1.2 ? 0 : 1), 1, 89.5));
    away.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist);
    camera.position.copy(target).add(away);
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
    camera.fov = lerp(a.fov, b.fov, t);
    // Room for the words: the picture moves aside.
    const last = smoothstep(s, 6.2, 6.95), first = 1 - smoothstep(s, 0, 0.8), card = between(s, 4.5, 5, 5.2, 5.7);
    const toX = tall ? 0 : lerp(lerp(-0.17, -0.2, first), -0.04, card) * (1 - last * 0.7), toY = tall ? lerp(0.17, 0.2, first) : lerp(0, 0.05, first);
    camera.setViewOffset(W, Hh, toX * W, toY * Hh, W, Hh);
    camera.near = clamp(dist * 0.03, 1.2, 300);
    camera.far = dist + 16000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    lens.copy(camera, false);
    lens.near = Math.max(0.03, dist * 0.02);
    lens.far = dist * 4 + 60;
    lens.updateProjectionMatrix();

    const mpp = (2 * camera.position.distanceTo(bird) * Math.tan(degToRad(camera.fov) / 2)) / Hh;
    drone.group.scale.setScalar(clamp((mpp * lerp(tall ? 34 : 46, tall ? 105 : 150, search)) / 0.7, 1, 300));
    drone.group.visible = s < 0.72 || s > 2.05;
    const air = between(s, 2.6, 2.95, 3.95, 4.3), h = bird.y - field.on(bird.x, H - bird.z, stage).y;
    beam.visible = air > 0.02;
    beam.position.set(bird.x, bird.y - h / 2, bird.z);
    beam.scale.set((data.search.swath / 2) * 1.41, h, (data.search.swath / 2) * 1.41);
    beam.material.opacity = 0.13 * air;

    const above = between(s, 0.62, 0.92, 1.12, 1.5); // the plain satellite picture
    ground.u.uPhotoTrue!.value = above;
    ground.u.uGridMix!.value = Math.max(above * 0.5, smoothstep(s, 6.4, 6.9));
    ground.u.uContour!.value = between(s, 1.6, 2, 2.4, 2.9) + smoothstep(s, 5.6, 6.2);
    city.visible = water.mesh.visible = above < 0.97;
    roads.u.uFade!.value = (1 - above) * (0.06 + 0.94 * smoothstep(dist, 180, 800));
    crosses.visible = dist > 700;
    roads.u.uPx!.value = (Math.tan(degToRad(camera.fov) / 2) * 2) / Hh;
    roads.u.uState!.value = s < 0.6 || (s > 3.3 && s < 5.5) ? 0 : 1; // near the ground the street is just a street
    for (const b of blocks) b.u.uLights!.value = 0.62 * (1 - smoothstep(s, 5.6, 6.4) * 0.5);
    clouds.u.uAlpha.value = Math.max(between(s, 0.3, 0.6, 0.86, 1), between(s, 1.1, 1.38, 1.75, 1.98));
    clouds.group.visible = clouds.u.uAlpha.value > 0.01;
    shared.uRain.value = Math.max(1 - smoothstep(s, 0.4, 0.7), between(s, 1.8, 2.2, 5.6, 6.1)) * (o.still ? 0 : 1);
    rain.mesh.visible = shared.uRain.value > 0.02;
    rain.follow(camera, dist);
    const wide = smoothstep(dist, 300, 3000);
    shared.uFogRange.value.set(lerp(260, Math.max(3000, dist * 1.35), wide), lerp(3400, Math.max(9000, dist * 2.7), wide));
    if (above > 0) shared.uFogRange.value.set(lerp(shared.uFogRange.value.x, 1e5, above), lerp(shared.uFogRange.value.y, 2e5, above));

    helper.visible = s < 0.7;
    helper.position.copy(helperAt).setY(helperAt.y - 0.1 + Math.sin(clock * 1.1) * 0.06);
    crowd.visible = s < 0.8 || s > 2.8;
    lanes.visible = between(s, 2.3, 2.5, 3.6, 3.9) > 0.5 || s > 6.5;
    rings.visible = s > 3.7 && s < 5.8;
    const ok = s > 6.42;
    cut.visible = s > 5.6 && s < 6.6;
    asked.visible = s > 5.6 && !ok;
    signed.visible = ok;
    crew.visible = s > 5.5;
    way3.getPointAt(smoothstep(s, 6.45, 7) * 0.26, crewAt);
    crew.position.copy(crewAt);
    crew.scale.setScalar(clamp((2 * camera.position.distanceTo(crewAt) * Math.tan(degToRad(camera.fov) / 2) * 34) / Hh / 5, 1, 44));
    crew.rotation.y = 0.8;
    // Shadows cover what is in view, and are drawn again only when that changes.
    const ext = clamp(dist * 1.1, 130, 4200);
    if (!shade.w || Math.hypot(target.x - shade.x, target.z - shade.z) > shade.w * 0.2 || ext > shade.w * 1.25 || ext < shade.w * 0.55) {
      shade.set(target.x, 0, target.z, ext);
      const q = sun.shadow.camera;
      q.left = q.bottom = -ext * 1.3; q.right = q.top = ext * 1.3; q.near = 100; q.far = 14000;
      q.updateProjectionMatrix();
      sun.shadow.normalBias = Math.max(0.1, ext / 1600);
      sun.target.position.set(target.x, 60, target.z);
      sun.position.copy(sun.target.position).addScaledVector(shared.uSun.value, 7000);
      renderer.shadowMap.needsUpdate = true;
    }
  };

  const labels: Label[] = [];
  const put = (at: THREE.Vector3, up: number, text: string, kind: Label["kind"], show: number, size = 0) => {
    if (show < 0.03) return;
    v.copy(at);
    v.y += up;
    const deep = v.distanceTo(camera.position);
    v.project(camera);
    if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) return;
    const k = size ? Math.max(kind === "guess" ? 15 : 0, (size * Hh) / (2 * deep * Math.tan(degToRad(camera.fov) / 2))) : 0;
    labels.push({ text, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * Hh, show, kind, w: k * 0.62, h: k * 1.12 });
  };
  const tell = () => {
    labels.length = 0;
    const seen = between(s, 3.72, 3.95, 5.45, 5.7);
    if (seen > 0) data.found.forEach((f, i) => {
      if (f.kind !== "person" || f.true === null) return;
      const mine = f.true === 2, only = between(s, 4.55, 4.85), start = 3.72 + i * 0.022;
      put(spots[f.true]!, data.people[f.true]!.where === "water" ? 0.75 : 1, f.score.toFixed(2), mine && s > 5.06 ? "sure" : "guess", seen * smoothstep(s, start, start + 0.05) * (mine ? 1 : 1 - only * 0.75), 2.35);
    });
    const end = smoothstep(s, 5.75, 5.98);
    put(crewAt, 0, "Boat 1", "unit", end);
    if (end > 0) {
      put(field.on(HERE[0], HERE[1], 5.75), 0, "10 people", "place", end);
      const stop = way[way.length - 1]!, edge = data.ways[data.routes.vehicle[0]!.way]!.at(-7)!;
      put(field.on(stop[0], stop[1], 5.75), 0, data.plan.to, "place", end);
      put(field.on(edge[0], edge[1], 5.75), 0, "No way for a truck", "none", end * (1 - smoothstep(s, 6.3, 6.5)));
    }
    put(bird, 0, "D2", "drone", between(s, 2.1, 2.3, 2.62, 2.75));
    o.onFrame(labels, { s, stage: shared.uStage.value, east: clamp(target.x, 0, 5999), north: clamp(H - target.z, 1, H - 1), up: Math.max(0, camera.position.y - field.on(clamp(camera.position.x, 0, 5999), clamp(H - camera.position.z, 1, H - 1), shared.uStage.value).y) / LIFT });
  };

  const render = (dt = 0) => {
    aim(dt);
    renderer.clear();
    renderer.render(scene, camera);
    if (drone.group.visible) { renderer.clearDepth(); renderer.render(close, lens); }
    tell();
  };
  const tick = (now: number) => {
    if (!going) return;
    frame = requestAnimationFrame(tick);
    const step = Math.min(0.05, (now - before) / 1000 || 0.016);
    before = now;
    clock += step;
    s = damp(s, goal, 4.6, step);
    if (Math.abs(s - goal) < 0.0004) s = goal;
    sx = damp(sx, px, 2.6, step);
    sy = damp(sy, py, 2.6, step);
    if (step > 0.024) slow++;
    if (++count >= 90) { if (slow > 40 && ratio > 1) { ratio = Math.max(1, ratio - 0.35); resize(); } slow = count = 0; }
    render(step);
  };
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, r.width);
    Hh = Math.max(1, r.height);
    renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
    renderer.setSize(W, Hh, false);
    camera.aspect = lens.aspect = W / Hh;
    if (ready && !going && !dead) render();
  };
  ratio = Math.min(devicePixelRatio, o.small ? 1.6 : 2);
  resize();
  aim(0);
  scene.traverse((x) => { x.visible = true; });
  await renderer.compileAsync(scene, camera);
  await renderer.compileAsync(close, lens);
  renderer.initTexture(photo);
  await breathe();
  ready = true;
  render();
  o.onReady();
  return {
    set(to, now) { goal = to; if (now || o.still || !going) { s = to; if (ready) render(); } },
    pointer(x, y) { if (!o.still) [px, py] = [x, y]; },
    resize,
    run(on) {
      if (on === going) return;
      if (on && o.still) return render();
      going = on;
      if (on) { before = performance.now(); frame = requestAnimationFrame(tick); } else cancelAnimationFrame(frame);
    },
    dispose() {
      dead = true; going = false; cancelAnimationFrame(frame);
      for (const g of [scene, close]) g.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); for (const q of [m.material].flat()) (q as THREE.Material | undefined)?.dispose(); });
      photo.dispose(); env.dispose(); renderer.dispose();
    },
  };
}
