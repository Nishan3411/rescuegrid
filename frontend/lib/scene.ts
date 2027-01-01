import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import { Buildings, Roads, hospitals, trees } from "../twin/city";
import { Field, densify, sharedUniforms, type Shared } from "../twin/field";
import { Ground, Water } from "../twin/ground";
import { Beacons, scan, wake, type Beacon } from "../twin/marks";
import { Drone, boat, studio, truck } from "../twin/models";
import { DAY, NIGHT, type Palette } from "../twin/palette";
import { Rain, path, type PathStyle } from "../twin/sky";
import { gridRef } from "./format";
import type { City, Grid, Pt, World } from "./types";

/** Heights are exaggerated so 20 m of relief is visible across 6 km. */
export const LIFT = 2.5;
const FOV = 40, FLAT_FOV = 9;

export interface Marker { id: string; x: number; y: number; alt?: number; el: HTMLElement; solid?: boolean }
export interface RouteLine extends PathStyle { pts: (Pt | [number, number, number])[] }
export interface Unit { key: string; kind: "drone" | "boat" | "vehicle"; x: number; y: number; alt: number; state: string; swath?: number }
export interface Probe { x: number; y: number; ground: number; depth: number; ahead: number }
export interface Show { roads: boolean; buildings: boolean; trees: boolean; contours: boolean; grid: boolean; bands: boolean; ahead: boolean; weather: boolean; hospitals: boolean }
export const SHOW: Show = { roads: true, buildings: true, trees: true, contours: true, grid: true, bands: false, ahead: false, weather: true, hospitals: true };

interface Body { unit: Unit; group: THREE.Object3D; drone?: Drone; cone?: THREE.Mesh; wake?: ReturnType<typeof wake>; run: number; from: THREE.Vector3; to: THREE.Vector3; since: number; yaw: number; at: THREE.Vector3 }

/** The city grows once per visit, not again after signing in a second time. */
let arrived = false;
const ARRIVAL = 1500, LINGER = 1500;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Three.js view of the city for the application. x is east, y is up, z is
 * south, in metres. Draws a frame when something changed, and about 30 times a
 * second while water, rain or units move.
 */
export class MapScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 5, 40000);
  private controls: MapControls;
  private field: Field;
  private shared: Shared = sharedUniforms(LIFT);
  private palette: Palette = NIGHT;
  private ground: Ground;
  private water: Water;
  private roads: Roads;
  private buildings: Buildings;
  private woods: THREE.InstancedMesh | null = null;
  private crosses: THREE.Group;
  private rain: Rain;
  private labels: THREE.Mesh;
  private skirt: THREE.Mesh;
  private sun = new THREE.DirectionalLight();
  private hemi = new THREE.HemisphereLight();
  private routes = new THREE.Group();
  private survey = new THREE.Group();
  private rings = new THREE.Group();
  private beacons: Beacons;
  private bodies = new Map<string, Body>();
  private markers: Marker[] = [];
  private lines: RouteLine[] = [];
  /** How far each route has been drawn, so that only a new one draws itself. */
  private drawn = new Map<string, { age: number; gone: number }>();
  private arrival: { set: number; t0: number } | null = null;
  private lively = false;
  private area: { area: { x: number; y: number; width: number; height: number }; strips: [Pt, Pt][]; alt: number } | null = null;
  private circles: { x: number; y: number; r: number; color: string }[] = [];
  private show: Show = SHOW;
  private rainMm = 0;
  private aheadStage = -1;
  private draped = -99;
  private shadowAt = new THREE.Vector4(0, 0, 0, 0);
  private dirty = true;
  private busyUntil = 0;
  private lastFrame = 0;
  private clock = 0;
  private raf = 0;
  private tween: { t0: number; ms: number; from: [THREE.Vector3, THREE.Vector3, number]; to: [THREE.Vector3, THREE.Vector3, number] } | null = null;
  private following: string | null = null;
  private down: { x: number; y: number } | null = null;
  private resize: ResizeObserver;
  private motion = true;
  private flat = false;
  onPick: ((x: number, y: number) => void) | null = null;
  onProbe: ((p: Probe | null) => void) | null = null;
  onView: ((v: { bearing: number; metresPerPixel: number; following: string | null }) => void) | null = null;

  constructor(private host: HTMLElement, private world: World, grid: Grid, city: City) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    const el = this.renderer.domElement;
    el.setAttribute("aria-hidden", "true");
    host.prepend(el);

    this.field = new Field(world, grid, LIFT);
    this.ground = new Ground(this.field, this.shared, this.palette);
    this.water = new Water(this.field, this.shared, this.palette);
    this.roads = new Roads(this.field, this.shared, this.palette, city.roads);
    this.buildings = new Buildings(this.field, this.shared, this.palette, city.buildings);
    this.crosses = hospitals(this.field, city.pois);
    this.rain = new Rain(this.shared, 420, 2600, "#bcd6e4");
    this.beacons = new Beacons(this.shared, this.field);
    this.labels = this.cellLabels();
    this.skirt = this.edge();
    this.scene.environment = studio(this.renderer);
    this.scene.environmentIntensity = 0.75;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 1.2;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.ground.mesh, this.water.mesh, this.roads.mesh, this.buildings.mesh, this.crosses, this.rain.mesh,
      this.labels, this.skirt, this.routes, this.survey, this.rings, this.beacons.group);

    this.controls = new MapControls(this.camera, el);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = 1.42;
    this.controls.minDistance = 45;
    this.controls.maxDistance = 10500;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", this.moved);
    this.controls.addEventListener("start", () => { this.tween = null; if (this.following) { this.following = null; this.moved(); } });
    this.camera.position.set(3000, 6000, 9000);
    this.controls.target.set(3000, 80, 3300);
    this.setPalette("night");
    this.fit();
    this.overview(false);

    el.addEventListener("pointerdown", (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener("pointerup", this.click);
    el.addEventListener("pointermove", this.hover);
    el.addEventListener("pointerleave", () => this.onProbe?.(null));
    el.addEventListener("webglcontextlost", (e) => e.preventDefault());
    el.addEventListener("webglcontextrestored", this.invalidate);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    void this.photo(city);
    this.loop(performance.now());
  }

  invalidate = () => { this.dirty = true; };
  private moved = () => { this.dirty = true; this.busyUntil = performance.now() + 300; this.report(); };

  private report() {
    this.onView?.({ bearing: this.controls.getAzimuthalAngle(), metresPerPixel: this.metresPerPixel(), following: this.following });
  }
  private distance() { return this.camera.position.distanceTo(this.controls.target); }
  private metresPerPixel(d = this.distance()) { return (2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / Math.max(1, this.host.clientHeight); }

  private async photo(city: City) {
    try {
      const tex = await new THREE.TextureLoader().loadAsync("/api/satellite/rgb.png"), img = tex.image as HTMLImageElement;
      tex.anisotropy = 4;
      this.ground.photo(tex, this.palette.photo);
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const x = c.getContext("2d", { willReadFrequently: true })!;
      x.drawImage(img, 0, 0);
      this.woods = trees(this.field, this.shared, this.palette, x.getImageData(0, 0, c.width, c.height), city.buildings, 9000, this.buildings.u.uRise);
      this.woods.visible = this.show.trees;
      this.scene.add(this.woods);
      this.shadowAt.w = 0;
      this.invalidate();
    } catch { /* the photo only adds texture; the map works without it */ }
  }

  // -- drawing --------------------------------------------------------------
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (document.hidden || !this.host.clientWidth) return;
    const moving = this.tween !== null || this.arrival !== null || this.lively || now < this.busyUntil || this.stepUnits(now);
    if (!this.dirty && !moving && !(this.motion && now - this.lastFrame > 32)) return;
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.dirty = false;
    if (this.motion) this.clock += dt;
    this.shared.uTime.value = this.clock;
    if (this.arrival) this.stepArrival(now);
    if (this.tween) this.stepTween(now);
    // Columns and routes wait until the city stands.
    const step = this.arrival ? 0 : this.motion ? dt : 9;
    this.lively = [this.beacons.step(step), this.drawRoutes(step)].some(Boolean) && !this.arrival;
    this.placeUnits(now, dt);
    if (this.following) this.track(dt);
    this.prepare();
    this.renderer.render(this.scene, this.camera);
    this.placeMarkers();
  };

  /** Lets the city grow from the ground while the camera comes down to where it was going anyway. */
  arrive() {
    if (arrived || !this.motion) return;
    arrived = true;
    this.arrival = { set: 0, t0: 0 };
    this.host.dataset.arriving = "yes";
    this.invalidate();
  }
  private stepArrival(now: number) {
    const a = this.arrival!, rise = this.buildings.u.uRise!.value as THREE.Vector4, wide = 1100;
    if (!a.set) {
      a.set = now;
      const to = this.tween?.to ?? [this.controls.target.clone(), this.camera.position.clone().sub(this.controls.target), this.camera.fov];
      rise.set(to[0].x, to[0].z, 0, wide);
      this.sun.shadow.intensity = 0;
      const way = new THREE.Spherical().setFromVector3(to[1]), high = new THREE.Vector3(this.world.width / 2, 80, this.world.height / 2).lerp(to[0], 0.4);
      const from = this.flat ? to[1].clone() : new THREE.Vector3().setFromSphericalCoords(12500, 0.22, way.theta - 0.75);
      this.tween = { t0: now, ms: ARRIVAL, from: [this.flat ? to[0].clone() : high, from, to[2]], to };
    }
    if (!a.t0) {
      // The satellite picture and the trees come first, but not for long.
      if (!this.woods && now - a.set < 300) { if (this.tween) this.tween.t0 = now; return; }
      a.t0 = now;
      if (this.tween) this.tween.t0 = now;
    }
    const t = Math.min(1, (now - a.t0) / ARRIVAL), { width: W, height: H } = this.world;
    rise.z = Math.pow(t, 1.15) * (Math.hypot(Math.max(rise.x, W - rise.x), Math.max(rise.y, H - rise.y)) + wide);
    this.sun.shadow.intensity = THREE.MathUtils.smoothstep(t, 0.6, 1);
    if (t >= 1) this.settle();
  }
  private settle() {
    this.arrival = null;
    (this.buildings.u.uRise!.value as THREE.Vector4).set(0, 0, 1e9, 1);
    this.sun.shadow.intensity = 1;
    this.shadowAt.w = 0;
    delete this.host.dataset.arriving;
    this.invalidate();
  }

  private prepare() {
    const d = this.distance(), t = this.controls.target;
    this.camera.near = Math.min(400, Math.max(1, d * 0.03));
    this.camera.far = d + (this.flat ? 4000 : 16000);
    this.camera.updateProjectionMatrix();
    if (this.flat) this.shared.uFogRange.value.set(1e6, 2e6);
    else this.shared.uFogRange.value.set(Math.max(2600, d * 1.45), Math.max(8200, d * 2.7));
    (this.labels.material as THREE.Material).opacity = THREE.MathUtils.smoothstep(this.metresPerPixel(), 0.7, 2) * (this.show.grid ? 0.55 : 0);
    this.roads.u.uPx!.value = (Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * 2) / this.host.clientHeight;
    this.beacons.u.uPx!.value = this.roads.u.uPx!.value;
    const rain = this.show.weather && this.motion && !this.flat ? Math.min(1, this.rainMm / 5) : 0;
    this.shared.uRain.value = rain;
    this.rain.mesh.visible = rain > 0.02;
    if (this.rain.mesh.visible) this.rain.follow(this.camera, d);
    // The shadow map covers what is in view and is redrawn only when that changes.
    const ext = Math.min(4200, Math.max(120, this.metresPerPixel() * this.host.clientHeight * 0.85)), s = this.shadowAt;
    if (!s.w || Math.hypot(t.x - s.x, t.z - s.z) > s.w * 0.22 || ext > s.w * 1.15 || ext < s.w * 0.6) {
      s.set(t.x, 0, t.z, ext);
      const cam = this.sun.shadow.camera;
      cam.left = cam.bottom = -ext * 1.25; cam.right = cam.top = ext * 1.25; cam.near = 100; cam.far = 12000;
      cam.updateProjectionMatrix();
      this.sun.shadow.normalBias = Math.max(0.12, ext / 1600);
      this.sun.target.position.set(t.x, 60, t.z);
      this.sun.position.copy(this.sun.target.position).addScaledVector(this.shared.uSun.value, 6000);
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private fit() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    this.report();
  }

  // -- fixed layers ---------------------------------------------------------
  /** Cell names ("C4") written on the ground in the north-west corner of every square kilometre. */
  private cellLabels(): THREE.Mesh {
    const { width: W, height: H } = this.world, cols = Math.ceil(W / 1000), rows = Math.ceil(H / 1000), tile = 128;
    const c = document.createElement("canvas");
    c.width = cols * tile; c.height = rows * tile;
    const x = c.getContext("2d")!;
    x.font = "600 62px 'Space Grotesk', sans-serif"; x.textBaseline = "top"; x.fillStyle = "#fff";
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      x.fillText(gridRef(k * 1000 + 1, H - r * 1000 - 1, H).split("-")[0]!, k * tile + 8, r * tile + 10);
      const n = pos.length / 3, x0 = k * 1000 + 24, z0 = r * 1000 + 24, s = 300;
      const y = (this.field.ground(x0 + s / 2, H - z0 - s / 2) + 5) * LIFT;
      pos.push(x0, y, z0, x0 + s, y, z0, x0 + s, y, z0 + s, x0, y, z0 + s);
      const u0 = k / cols, u1 = (k + 1) / cols, v0 = 1 - r / rows, v1 = 1 - (r + 1) / rows;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(n, n + 3, n + 1, n + 1, n + 3, n + 2);
    }
    const g = new THREE.BufferGeometry(), t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false }));
    m.renderOrder = 4;
    return m;
  }

  /** The cut edge of the terrain, so the map reads as a relief model. */
  private edge(): THREE.Mesh {
    const { rows, cols, cell } = this.world, pos: number[] = [], idx: number[] = [];
    const run = (list: [number, number][]) => {
      const n0 = pos.length / 3;
      for (const [r, c] of list) {
        const x = (c + 0.5) * cell, z = (r + 0.5) * cell, y = this.field.bed(r * cols + c) * LIFT;
        pos.push(x, y, z, x, 14 * LIFT, z);
      }
      for (let i = 0; i + 1 < list.length; i++) { const a = n0 + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    };
    run(Array.from({ length: cols }, (_, c) => [rows - 1, c]));
    run(Array.from({ length: cols }, (_, c) => [0, c]));
    run(Array.from({ length: rows }, (_, r) => [r, 0]));
    run(Array.from({ length: rows }, (_, r) => [r, cols - 1]));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  }

  // -- state from outside -----------------------------------------------------
  setPalette(name: "night" | "day") {
    const p = this.palette = name === "night" ? NIGHT : DAY;
    this.scene.background = p.sky;
    this.shared.uFog.value.copy(p.sky).convertLinearToSRGB();
    this.ground.palette(p); this.water.palette(p); this.roads.palette(p); this.buildings.palette(p); this.beacons.palette(name === "day");
    if (this.woods) (this.woods.material as THREE.MeshLambertMaterial).color.copy(p.tree);
    this.hemi.color.copy(p.hemiSky); this.hemi.groundColor.copy(p.hemiGround); this.hemi.intensity = p.hemi;
    this.sun.color.copy(p.sun); this.sun.intensity = p.sunPower;
    (this.labels.material as THREE.MeshBasicMaterial).color.copy(p.grid);
    (this.skirt.material as THREE.MeshBasicMaterial).color.copy(p.low).multiplyScalar(0.55);
    this.invalidate();
  }
  setMotion(on: boolean) { this.motion = on; if (!on && this.arrival) { this.settle(); if (this.tween) this.tween.ms = 1; } this.invalidate(); }
  setShow(s: Show) {
    this.show = s;
    this.roads.mesh.visible = s.roads;
    this.buildings.mesh.visible = s.buildings;
    if (this.woods) this.woods.visible = s.trees;
    this.crosses.visible = s.hospitals;
    this.ground.u.uContour!.value = s.contours ? 1 : 0;
    this.ground.u.uGridMix!.value = s.grid ? 1 : 0;
    this.water.u.uBands!.value = s.bands ? 1 : 0;
    this.shared.uAhead.value = s.ahead ? this.aheadStage : -1;
    this.shadowAt.w = 0;
    this.invalidate();
  }
  setRain(mm: number) { this.rainMm = mm; this.invalidate(); }
  setAhead(stage: number) { this.aheadStage = stage; this.shared.uAhead.value = this.show.ahead ? stage : -1; this.invalidate(); }

  setStage(stage: number) {
    if (Math.abs(stage - this.shared.uStage.value) < 0.002) return;
    this.shared.uStage.value = stage;
    this.beacons.drape(stage);
    if (Math.abs(stage - this.draped) > 0.08) {
      this.draped = stage;
      this.setRoutes(this.lines);
      this.setRings(this.circles);
      if (this.area) this.setSurvey(this.area.area, this.area.strips, this.area.alt);
    }
    this.invalidate();
  }

  async setOverlay(url: string | null) {
    const u = this.ground.u;
    if (!url) { u.uOverMix!.value = 0; this.invalidate(); return; }
    const tex = await new THREE.TextureLoader().loadAsync(url);
    (u.uOver!.value as THREE.Texture).dispose();
    u.uOver!.value = tex;
    u.uOverMix!.value = 1;
    this.invalidate();
  }

  private clear(group: THREE.Group) {
    for (const o of [...group.children]) {
      group.remove(o);
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    }
  }
  private get stage() { return this.shared.uStage.value; }

  setRoutes(lines: RouteLine[]) {
    this.lines = lines;
    this.clear(this.routes);
    const now = performance.now(), used = new Set<string>();
    for (const l of lines) {
      if (l.pts.length < 2) continue;
      const key = [l.pts.length, l.pts[0], l.pts[l.pts.length >> 1], l.pts[l.pts.length - 1]].join(), old = this.drawn.get(key);
      used.add(key);
      // Another page may show the same route a moment later: that is not a new route.
      if (!old || (old.gone && now - old.gone > LINGER)) this.drawn.set(key, { age: 0, gone: 0 }); else old.gone = 0;
      const v = l.pts[0]!.length === 3
        ? l.pts.map(([x, y, z]) => this.field.on(x, y, this.stage, z!))
        : densify(l.pts as Pt[], 22).map(([x, y]) => this.field.on(x, y, this.stage, 1.4));
      const keep = v.filter((p, i) => !i || p.distanceToSquared(v[i - 1]!) > 0.5);
      if (keep.length < 2) continue;
      const m = path(this.shared, keep, l), meta = m.geometry.getAttribute("meta");
      m.userData = { key, long: meta.getY(meta.count - 1) };
      m.material.uniforms.uTip!.value = 0.85;
      this.routes.add(m);
    }
    for (const [k, d] of this.drawn) if (!used.has(k)) { if (!d.gone) d.gone = now; else if (now - d.gone > LINGER) this.drawn.delete(k); }
    this.drawRoutes(0);
    this.invalidate();
  }
  /** Lets new routes run along their length. Returns true while one still runs. */
  private drawRoutes(dt: number): boolean {
    let runs = false;
    const grown = new Set<string>();
    for (const m of this.routes.children as ReturnType<typeof path>[]) {
      const { key, long } = m.userData as { key: string; long: number }, d = this.drawn.get(key);
      if (!d) continue;
      if (!grown.has(key)) { d.age = Math.min(1, d.age + dt / Math.min(1.6, Math.max(0.7, long / 2400))); grown.add(key); }
      m.material.uniforms.uEnd!.value = d.age >= 1 ? 1e9 : ease(d.age) * long + 0.01;
      if (d.age < 1) runs = true;
    }
    return runs;
  }
  setBeacons(list: Beacon[]) { this.beacons.set(list); this.lively = true; this.invalidate(); }

  setSurvey(area: { x: number; y: number; width: number; height: number } | null, strips: [Pt, Pt][] = [], alt = 60) {
    this.area = area && { area, strips, alt };
    this.clear(this.survey);
    if (area) {
      const { x, y, width: w, height: h } = area;
      const ring = densify([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], 25).map(([a, b]) => this.field.on(a, b, this.stage, 1.6));
      this.survey.add(path(this.shared, ring, { color: "#38bbea", width: 4 }));
      const high = this.field.on(x + w / 2, y + h / 2, this.stage, alt).y;
      for (const [a, b] of strips) {
        const p = this.field.on(a[0], a[1], this.stage), q = this.field.on(b[0], b[1], this.stage);
        p.y = q.y = high;
        this.survey.add(path(this.shared, [p, q], { color: "#38bbea", width: 1.6, dashed: true, opacity: 0.75 }));
      }
    }
    this.invalidate();
  }

  /** Circles on the ground: position uncertainty, message areas. */
  setRings(rings: { x: number; y: number; r: number; color: string }[]) {
    this.circles = rings;
    this.clear(this.rings);
    for (const { x, y, r, color } of rings) {
      const n = Math.max(40, Math.round(r / 4)), v: THREE.Vector3[] = [];
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        v.push(this.field.on(px, py, this.stage, 1.2));
      }
      this.rings.add(path(this.shared, v, { color, width: Math.min(3, Math.max(0.5, r * 0.06)) }));
    }
    this.invalidate();
  }

  setMarkers(markers: Marker[]) { this.markers = markers; this.invalidate(); }

  // -- drones and teams -------------------------------------------------------
  setUnits(units: Unit[], instant = false) {
    const now = performance.now(), keep = new Set(units.map((u) => u.key));
    for (const [k, b] of this.bodies) if (!keep.has(k)) { this.scene.remove(b.group); if (b.cone) this.scene.remove(b.cone); this.bodies.delete(k); }
    for (const u of units) {
      const to = this.field.on(u.x, u.y, this.stage, u.alt);
      let b = this.bodies.get(u.key);
      if (!b) {
        const drone = u.kind === "drone" ? new Drone() : undefined, group = drone?.group ?? (u.kind === "boat" ? boat() : truck());
        b = { unit: u, group, drone, run: 0, from: to.clone(), to: to.clone(), since: now, yaw: 0, at: to.clone() };
        if (drone) {
          b.cone = scan(this.shared);
          this.scene.add(b.cone);
        } else if (u.kind === "boat") group.add((b.wake = wake(this.shared)));
        this.bodies.set(u.key, b);
        this.scene.add(group);
      } else {
        b.from.copy(b.at);
        b.to.copy(to);
        b.since = now;
        if (instant) b.from.copy(to);
      }
      b.unit = u;
    }
    this.invalidate();
  }
  private stepUnits(now: number): boolean {
    for (const b of this.bodies.values()) if (now - b.since < 560 && b.from.distanceToSquared(b.to) > 0.04) return true;
    return false;
  }
  private placeUnits(now: number, dt: number) {
    for (const b of this.bodies.values()) {
      const t = Math.min(1, (now - b.since) / 540), dx = b.to.x - b.from.x, dz = b.to.z - b.from.z;
      b.at.lerpVectors(b.from, b.to, t);
      if (Math.hypot(dx, dz) > 0.5) {
        const want = Math.atan2(-dx, -dz), turn = Math.atan2(Math.sin(want - b.yaw), Math.cos(want - b.yaw));
        b.yaw += turn * Math.min(1, dt * 7);
      }
      const mpp = this.metresPerPixel(this.camera.position.distanceTo(b.at)), air = b.unit.kind === "drone";
      const scale = air ? Math.min(300, Math.max(5, (mpp * 38) / 0.7)) : Math.min(42, Math.max(1, (mpp * 30) / 5));
      b.group.position.copy(b.at);
      b.group.scale.setScalar(scale);
      b.group.rotation.y = b.yaw;
      if (b.drone) {
        const flying = b.unit.alt > 0.5 || b.unit.state === "climb";
        b.drone.body.rotation.x = flying && ["survey", "transit", "return"].includes(b.unit.state) ? -0.16 : 0;
        b.drone.look(b.unit.state === "survey" ? 80 : 25);
        b.drone.update(dt, flying ? 1 : 0, this.clock);
      }
      if (b.wake) {
        const goes = this.motion && now - b.since < 1400 && Math.hypot(dx, dz) > 0.5 && this.field.depth(b.at.x, this.world.height - b.at.z, this.stage) > 0.15;
        b.run += ((goes ? 1 : 0) - b.run) * Math.min(1, dt * (goes ? 2.2 : 1.1));
        b.wake.visible = b.run > 0.03;
        b.wake.material.uniforms.uRun!.value = b.run;
      }
      if (b.cone) {
        const on = b.unit.state === "survey" && !!b.unit.swath, h = b.unit.alt * LIFT;
        b.cone.visible = on;
        if (on) {
          const r = (b.unit.swath! / 2) * Math.SQRT2;
          b.cone.position.set(b.at.x, b.at.y - h / 2, b.at.z);
          b.cone.scale.set(r, h, r);
          b.cone.rotation.y = Math.PI / 4;
        }
      }
    }
  }

  // -- pins --------------------------------------------------------------------
  /** Pins are given most important first; one that would cover an earlier pin is folded into it. */
  private placeMarkers() {
    const { clientWidth: w, clientHeight: h } = this.host, placed: { x: number; y: number; half: number; el: HTMLElement; n: number }[] = [], v = new THREE.Vector3();
    for (const m of this.markers) {
      const body = this.bodies.get(m.id);
      if (body) v.copy(body.at); else v.copy(this.field.on(m.x, m.y, this.stage, (m.alt ?? 0) + 2));
      v.project(this.camera);
      const px = ((v.x + 1) / 2) * w, py = ((1 - v.y) / 2) * h;
      let visible = v.z < 1 && px > -20 && px < w + 20 && py > -20 && py < h + 20;
      if (visible && !m.solid) {
        const label = m.el.firstElementChild as HTMLElement, half = Math.max(13, (label.textContent!.length * 7.3 + 14) / 2), top = body?.unit.kind === "drone" ? py - 14 : py;
        const over = placed.find((p) => Math.abs(p.x - px) < p.half + half + 16 && Math.abs(p.y - top) < 27);
        if (over) { over.n++; visible = false; } else placed.push({ x: px, y: top, half, el: label, n: 1 });
      }
      m.el.style.visibility = visible ? "visible" : "hidden";
      m.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    }
    for (const p of placed) { const more = p.n > 1 ? `+${p.n - 1}` : ""; if ((p.el.dataset.more ?? "") !== more) p.el.dataset.more = more; }
  }

  // -- camera ------------------------------------------------------------------
  private stepTween(now: number) {
    const w = this.tween!, t = Math.min(1, (now - w.t0) / w.ms), k = ease(t);
    this.controls.target.lerpVectors(w.from[0], w.to[0], k);
    this.camera.fov = THREE.MathUtils.lerp(w.from[2], w.to[2], k);
    // Offsets are interpolated as direction and log distance, scaled so the lens change does not jump.
    const a = w.from[1], b = w.to[1], s = (f: number) => Math.tan(THREE.MathUtils.degToRad(f) / 2);
    const size = Math.exp(THREE.MathUtils.lerp(Math.log(a.length() * s(w.from[2])), Math.log(b.length() * s(w.to[2])), k));
    const dir = a.clone().normalize().lerp(b.clone().normalize(), k).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(dir, size / s(this.camera.fov));
    this.camera.lookAt(this.controls.target);
    if (t >= 1) { this.tween = null; this.controls.update(); }
    this.report();
  }
  private go(target: THREE.Vector3, offset: THREE.Vector3, animate = true, fov = this.flat ? FLAT_FOV : FOV) {
    const now = performance.now(), ms = !animate || !this.motion ? 0 : this.arrival ? Math.max(900, ARRIVAL - (this.arrival.t0 ? now - this.arrival.t0 : 0)) : 900;
    this.tween = { t0: performance.now(), ms: Math.max(1, ms), from: [this.controls.target.clone(), this.camera.position.clone().sub(this.controls.target), this.camera.fov], to: [target, offset, fov] };
    if (!ms) this.stepTween(performance.now() + 10);
    this.invalidate();
  }
  /** Offset from the target for a distance given for the normal lens. */
  private offset(distance: number, azimuth = this.controls.getAzimuthalAngle(), polar = 0.92): THREE.Vector3 {
    if (this.flat) return new THREE.Vector3(0, distance * (Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / Math.tan(THREE.MathUtils.degToRad(FLAT_FOV) / 2)), 0.01);
    return new THREE.Vector3().setFromSphericalCoords(distance, polar, azimuth);
  }

  overview(animate = true) {
    this.follow(null);
    const { width: W, height: H } = this.world, wide = this.host.clientWidth / Math.max(1, this.host.clientHeight);
    const d = this.flat ? 9600 : Math.min(9800, Math.max(6900, 8600 / Math.max(0.6, Math.min(1.35, wide))));
    this.go(new THREE.Vector3(W / 2, 80, H / 2 + (this.flat ? 0 : 260)), this.offset(d, this.flat ? 0 : -0.32, 0.88), animate);
  }
  setFlat(on: boolean, animate = true) {
    if (on === this.flat) return;
    const reach = this.distance() * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(FOV) / 2);
    this.flat = on;
    const k = Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / Math.tan(THREE.MathUtils.degToRad(FLAT_FOV) / 2);
    this.controls.minPolarAngle = 0;
    this.controls.maxPolarAngle = on ? 0.0001 : 1.42;
    this.controls.enableRotate = !on;
    this.controls.minDistance = on ? 45 * k : 45;
    this.controls.maxDistance = on ? 10500 * k : 10500;
    this.go(this.controls.target.clone(), this.offset(reach, on ? 0 : -0.32), animate);
  }
  north() { if (!this.flat) this.go(this.controls.target.clone(), this.offset(this.distance(), 0, this.controls.getPolarAngle())); }

  focus(x: number, y: number, distance = 700) {
    this.follow(null);
    this.go(this.field.on(x, y, this.stage), this.offset(distance));
  }
  /** Brings a set of places into view, and leaves the camera alone when they already are. */
  frame(points: Pt[]) {
    if (!points.length || !this.host.clientWidth) return;
    this.fit();
    this.follow(null);
    const v = new THREE.Vector3(), seen = new THREE.Box2(), xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    let inside = !this.tween;
    this.camera.updateMatrixWorld();
    for (const [x, y] of points) {
      v.copy(this.field.on(x, y, this.stage)).project(this.camera);
      seen.expandByPoint(new THREE.Vector2(v.x, v.y));
      if (v.z > 1 || Math.abs(v.x) > 0.78 || Math.abs(v.y) > 0.82) inside = false;
    }
    const size = seen.getSize(new THREE.Vector2()), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (inside && Math.max(size.x, size.y) > 0.55) return;
    const reach = Math.max((x1 - x0) / this.camera.aspect, (y1 - y0) * 0.85, 260), d = (reach * 1.5) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2));
    this.go(this.field.on((x0 + x1) / 2, (y0 + y1) / 2, this.stage), this.offset(Math.min(9600, Math.max(900, d)), this.flat ? 0 : -0.32));
  }
  follow(key: string | null) {
    if (this.following === key) return;
    this.following = key;
    const b = key ? this.bodies.get(key) : null;
    if (b) this.go(b.at.clone(), this.offset(b.unit.kind === "drone" ? 210 : 240, undefined, 1.08));
    this.report();
  }
  private track(dt: number) {
    const b = this.bodies.get(this.following!);
    if (!b) { this.following = null; this.report(); return; }
    if (this.tween) { this.tween.to[0].copy(b.at); return; }
    const move = b.at.clone().sub(this.controls.target).multiplyScalar(this.motion ? Math.min(1, dt * 9) : 1);
    this.controls.target.add(move);
    this.camera.position.add(move);
  }

  nudge(dx: number, dz: number, zoom = 1) {
    this.tween = null;
    const d = this.distance() * (this.flat ? 0.028 : 0.12);
    const f = this.flat ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize();
    const r = new THREE.Vector3(-f.z, 0, f.x), move = r.multiplyScalar(dx * d).add(f.multiplyScalar(dz * d));
    if (dx || dz) this.following = null;
    this.camera.position.add(move);
    this.controls.target.add(move);
    if (zoom !== 1) this.camera.position.sub(this.controls.target).multiplyScalar(zoom).add(this.controls.target);
    this.controls.update();
    this.moved();
  }

  /** What a simulated drone would see, rendered from the twin into a separate canvas. */
  feed(key: string, out: HTMLCanvasElement): boolean {
    const b = this.bodies.get(key);
    if (!b?.drone) return false;
    const w = Math.min(out.width, this.renderer.domElement.width), h = Math.min(out.height, this.renderer.domElement.height);
    const cam = new THREE.PerspectiveCamera(52, out.width / out.height, 2, 9000), down = b.unit.state === "survey" ? 1.05 : 0.5;
    const dir = new THREE.Vector3(-Math.sin(b.yaw) * Math.cos(down), -Math.sin(down), -Math.cos(b.yaw) * Math.cos(down));
    cam.position.copy(b.at);
    cam.lookAt(b.at.clone().add(dir));
    const hide = [b.group, b.cone, this.labels, this.routes, this.survey, this.rings, this.beacons.group, this.skirt].filter((o): o is THREE.Object3D => !!o && o.visible);
    const fog = this.shared.uFogRange.value.clone(), grid = this.ground.u.uGridMix!.value, contour = this.ground.u.uContour!.value, photo = this.ground.u.uPhotoTrue!.value, px = this.roads.u.uPx!.value;
    for (const o of hide) o.visible = false;
    this.shared.uFogRange.value.set(500, 3200);
    this.ground.u.uGridMix!.value = this.ground.u.uContour!.value = 0;
    this.ground.u.uPhotoTrue!.value = 0.55;
    this.roads.u.uState!.value = 0;
    this.roads.u.uPx!.value = 0.0005;
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setViewport(0, 0, w / ratio, h / ratio);
    this.renderer.setScissor(0, 0, w / ratio, h / ratio);
    this.renderer.setScissorTest(true);
    this.renderer.render(this.scene, cam);
    out.getContext("2d")!.drawImage(this.renderer.domElement, 0, this.renderer.domElement.height - h, w, h, 0, 0, out.width, out.height);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, this.host.clientWidth || w / ratio, this.host.clientHeight || h / ratio);
    for (const o of hide) o.visible = true;
    this.shared.uFogRange.value.copy(fog);
    this.ground.u.uGridMix!.value = grid; this.ground.u.uContour!.value = contour; this.ground.u.uPhotoTrue!.value = photo;
    this.roads.u.uState!.value = 1; this.roads.u.uPx!.value = px;
    this.invalidate();
    return true;
  }

  // -- picking -------------------------------------------------------------------
  /** Where a screen point meets the ground or the water, found by walking along the ray. */
  private locate(e: PointerEvent): [number, number] | null {
    const box = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const { origin: o, direction: d } = ray.ray, { width: W, height: H } = this.world, p = new THREE.Vector3();
    if (d.y >= -1e-4) return null;
    let t = Math.max(0, (60 * LIFT - o.y) / d.y);
    const end = (10 * LIFT - o.y) / d.y, step = Math.max(2, (end - t) / 260);
    const above = (s: number) => { p.copy(o).addScaledVector(d, s); return p.y - this.field.top(p.x, H - p.z, this.stage) * LIFT; };
    for (; t < end + step; t += step) {
      if (above(t) > 0) continue;
      let lo = t - step, hi = t;
      for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (above(m) > 0) lo = m; else hi = m; }
      above(hi);
      return p.x >= 0 && p.x < W && H - p.z >= 0 && H - p.z < H ? [p.x, H - p.z] : null;
    }
    return null;
  }
  private click = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || !this.onPick || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const hit = this.locate(e);
    if (hit) this.onPick(...hit);
  };
  private lastProbe = 0;
  private hover = (e: PointerEvent) => {
    if (!this.onProbe || e.buttons || performance.now() - this.lastProbe < 45) return;
    this.lastProbe = performance.now();
    const hit = this.locate(e);
    this.onProbe(hit && this.probe(...hit));
  };
  probe(x: number, y: number): Probe {
    const i = this.field.cell(x, y);
    return { x, y, ground: this.field.grid.ground[i]!, depth: this.field.depth(x, y, this.stage), ahead: this.field.depth(x, y, Math.max(this.stage, this.aheadStage)) };
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    delete this.host.dataset.arriving;
    this.resize.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) x.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
