import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { waterIndex } from "./flood";
import type { City, Grid, Pt, World } from "./types";

/** Heights are exaggerated so 20 m of relief is visible across 6 km. */
export const LIFT = 2.5;

export interface Marker { id: string; x: number; y: number; alt?: number; el: HTMLElement }
export interface RouteLine { pts: Pt[]; color: string; width?: number; dashed?: boolean }

const PAPER = new THREE.Color("#e4ebe6");

/**
 * Three.js view of the city. x is east, y is up, z is south, in metres.
 * Frames are drawn only when something changed.
 */
export class MapScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private terrain!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private water!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private routes = new THREE.Group();
  private survey = new THREE.Group();
  private stems = new THREE.Group();
  private rings = new THREE.Group();
  private markers: Marker[] = [];
  private stage = -1;
  private dirty = true;
  private raf = 0;
  private resize: ResizeObserver;
  private down: { x: number; y: number } | null = null;
  onPick: ((x: number, y: number) => void) | null = null;

  constructor(private host: HTMLElement, private world: World, private grid: Grid, city: City) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.domElement.setAttribute("aria-hidden", "true");
    host.prepend(this.renderer.domElement);
    this.scene.background = PAPER;
    this.scene.fog = new THREE.Fog(PAPER, 9000, 17000);
    this.camera = new THREE.PerspectiveCamera(42, 1, 20, 30000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.maxPolarAngle = 1.45;
    this.controls.minDistance = 150;
    this.controls.maxDistance = 11000;
    this.controls.addEventListener("change", this.invalidate);
    this.view("overview");

    this.scene.add(new THREE.HemisphereLight("#ffffff", "#9fb0a8", 1.9));
    const sun = new THREE.DirectionalLight("#fff6e6", 1.7);
    sun.position.set(-4000, 6000, -3000);
    this.scene.add(sun);
    this.buildTerrain();
    this.buildWater();
    this.buildCity(city);
    this.scene.add(this.routes, this.survey, this.stems, this.rings);

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener("pointerup", this.click);
    el.addEventListener("webglcontextlost", (e) => e.preventDefault());
    el.addEventListener("webglcontextrestored", this.invalidate);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    this.loop();
  }

  invalidate = () => { this.dirty = true; };

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
    this.placeMarkers();
  };

  private fit() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const g of [this.routes, this.survey]) {
      g.traverse((o) => { if (o instanceof Line2) (o.material as LineMaterial).resolution.set(w, h); });
    }
    this.invalidate();
  }

  // -- coordinates ------------------------------------------------------
  private cell(x: number, y: number): number {
    const { rows, cols, cell, height } = this.world;
    const c = Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor((height - y) / cell)));
    return r * cols + c;
  }
  /** Height of the visible surface: ground, or water where flooded. */
  private top(x: number, y: number): number {
    const i = this.cell(x, y);
    const ground = this.grid.hand[i] === 0 ? this.grid.riverZ[i]! : this.grid.ground[i]!;
    return this.grid.fill[i]! < this.stage ? Math.max(ground, this.grid.riverZ[i]! + this.stage) : ground;
  }
  private at(x: number, y: number, up = 0): THREE.Vector3 {
    return new THREE.Vector3(x, (this.top(x, y) + up) * LIFT, this.world.height - y);
  }

  // -- static layers ------------------------------------------------------
  private sheet(heightOf: (i: number) => number, extra?: [string, (i: number) => number]): THREE.BufferGeometry {
    const { rows, cols, cell, height, width } = this.world;
    const pos = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2);
    const add = extra ? new Float32Array(rows * cols) : null;
    for (let r = 0, i = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++, i++) {
        const x = (c + 0.5) * cell, z = (r + 0.5) * cell;
        pos.set([x, heightOf(i) * LIFT, z], i * 3);
        uv.set([x / width, 1 - z / height], i * 2);
        if (add) add[i] = extra![1](i);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    if (add) g.setAttribute(extra![0], new THREE.BufferAttribute(add, 1));
    return g;
  }

  private buildTerrain() {
    const { rows, cols } = this.world;
    const g = this.sheet((i) => (this.grid.hand[i] === 0 ? this.grid.riverZ[i]! : this.grid.ground[i]!));
    const idx = new Uint32Array((rows - 1) * (cols - 1) * 6);
    let n = 0;
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      idx.set([a, a + cols, a + 1, a + 1, a + cols, a + cols + 1], n);
      n += 6;
    }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    this.terrain = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { overlay: { value: null }, mixOverlay: { value: 0 }, lift: { value: LIFT }, paper: { value: PAPER } },
      vertexShader: `varying float h; varying vec3 n; varying vec2 vUv; varying float dist;
        void main(){ h=position.y; n=normal; vUv=uv; vec4 m=modelViewMatrix*vec4(position,1.); dist=-m.z; gl_Position=projectionMatrix*m; }`,
      // Survey-sheet look: pale tint by height, hill shade, 2 m contours, 10 m index contours.
      fragmentShader: `uniform sampler2D overlay; uniform float mixOverlay, lift; uniform vec3 paper;
        varying float h; varying vec3 n; varying vec2 vUv; varying float dist;
        float contour(float m, float gap, float w){ float v=m/gap; float d=abs(fract(v-.5)-.5)/max(fwidth(v),1e-5); return 1.-smoothstep(w,w+1.,d); }
        void main(){
          float m=h/lift; float t=clamp((m-23.)/20.,0.,1.);
          vec3 low=vec3(.70,.80,.72), mid=vec3(.87,.89,.80), high=vec3(.94,.90,.80);
          vec3 c=t<.5?mix(low,mid,t*2.):mix(mid,high,t*2.-1.);
          float s=clamp(dot(normalize(n),normalize(vec3(-.5,.75,-.4))),0.,1.);
          c*=.70+.42*s;
          float fade=1.-smoothstep(3000.,8000.,dist);
          c=mix(c,vec3(.62,.47,.33),contour(m,2.,.1)*.28*fade);
          c=mix(c,vec3(.55,.38,.24),contour(m,10.,.4)*.5);
          vec4 o=texture2D(overlay,vUv);
          c=mix(c,o.rgb,o.a*mixOverlay);
          c=mix(c,paper,smoothstep(9000.,17000.,dist));
          gl_FragColor=vec4(c,1.);
        }`,
    }));
    this.scene.add(this.terrain);
  }

  private buildWater() {
    const g = this.sheet((i) => this.grid.riverZ[i]!, ["base", (i) => (this.grid.hand[i] === 0 ? 0 : this.grid.ground[i]! - this.grid.riverZ[i]!)]);
    this.water = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1,
      uniforms: { stage: { value: 0 }, lift: { value: LIFT }, paper: { value: PAPER } },
      vertexShader: `uniform float stage,lift; attribute float base; varying float d; varying float dist;
        void main(){ d=stage-base; vec3 p=position; p.y+=stage*lift; vec4 m=modelViewMatrix*vec4(p,1.); dist=-m.z; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `uniform vec3 paper; varying float d; varying float dist;
        void main(){
          if(d<=0.) discard;
          float t=clamp(d/4.,0.,1.);
          vec3 c=mix(vec3(.52,.73,.86),vec3(.09,.30,.50),sqrt(t));
          float edge=1.-smoothstep(0.,.18,d);
          c=mix(c,vec3(.95,.98,1.),edge*.55);
          c=mix(c,paper,smoothstep(9000.,17000.,dist));
          gl_FragColor=vec4(c,mix(.62,.9,t));
        }`,
    }));
    this.water.renderOrder = 2;
    this.scene.add(this.water);
  }

  private buildCity(city: City) {
    // Buildings: one merged mesh of extruded footprints.
    const pos: number[] = [], nor: number[] = [], col: number[] = [];
    const H = this.world.height;
    const roof = new THREE.Color("#f7f6f1"), wall = new THREE.Color("#c9cfc8");
    for (const b of city.buildings) {
      let ring = b.p.map(([x, y]) => new THREE.Vector2(x, y));
      if (THREE.ShapeUtils.isClockWise(ring)) ring = ring.reverse();
      const lo = (b.z - 1) * LIFT, hi = (b.z + b.h) * LIFT;
      for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(ring, []) as [number, number, number][]) {
        for (const k of [a, c, d]) {
          pos.push(ring[k]!.x, hi, H - ring[k]!.y);
          nor.push(0, 1, 0);
          col.push(roof.r, roof.g, roof.b);
        }
      }
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
        const len = p.distanceTo(q) || 1, nx = (q.y - p.y) / len, nz = (q.x - p.x) / len;
        pos.push(p.x, lo, H - p.y, q.x, lo, H - q.y, q.x, hi, H - q.y, p.x, lo, H - p.y, q.x, hi, H - q.y, p.x, hi, H - p.y);
        for (let k = 0; k < 6; k++) { nor.push(nx, 0, nz); col.push(wall.r, wall.g, wall.b); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    this.scene.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true })));

    // Roads: thin lines, darker for the main network. Bridges keep a level deck.
    for (const [major, color] of [[false, "#98a49e"], [true, "#5e5647"]] as const) {
      const seg: number[] = [];
      for (const r of city.roads) {
        if (r.s >= 30 !== major) continue;
        const z = r.p.map(([x, y]) => this.grid.ground[this.cell(x, y)]!);
        const deck = r.b ? Math.max(z[0]!, z[z.length - 1]!) + 3 : 0;
        for (let i = 0; i + 1 < r.p.length; i++) {
          for (const k of [i, i + 1]) seg.push(r.p[k]![0], (r.b ? deck : z[k]! + 0.7) * LIFT, H - r.p[k]![1]);
        }
      }
      const rg = new THREE.BufferGeometry();
      rg.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
      this.scene.add(new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color, transparent: true, opacity: major ? 0.95 : 0.6 })));
    }

    const crosses = city.pois.filter((p) => p.kind === "hospital");
    const arm = new THREE.BoxGeometry(26, 14, 9), other = new THREE.BoxGeometry(9, 14, 26);
    for (const geo of [arm, other]) {
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: "#0b7a5b" }), crosses.length);
      crosses.forEach((p, i) => mesh.setMatrixAt(i, new THREE.Matrix4().setPosition(p.x, (this.grid.ground[this.cell(p.x, p.y)]! + 17) * LIFT, H - p.y)));
      this.scene.add(mesh);
    }
  }

  // -- dynamic layers -----------------------------------------------------
  setStage(stage: number) {
    if (Math.abs(stage - this.stage) < 0.004) return;
    this.stage = stage;
    this.water.material.uniforms.stage!.value = stage;
    this.water.geometry.setIndex(new THREE.BufferAttribute(waterIndex(this.grid, this.world.rows, this.world.cols, stage), 1));
    this.invalidate();
  }

  async setOverlay(url: string | null) {
    const u = this.terrain.material.uniforms;
    const old = u.overlay!.value as THREE.Texture | null;
    if (!url) { u.mixOverlay!.value = 0; this.invalidate(); return; }
    const tex = await new THREE.TextureLoader().loadAsync(url);
    tex.magFilter = THREE.LinearFilter;
    u.overlay!.value = tex;
    u.mixOverlay!.value = 1;
    old?.dispose();
    this.invalidate();
  }

  private line(pts: THREE.Vector3[], color: string, width: number, dashed = false): Line2 {
    const geo = new LineGeometry();
    geo.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
    const mat = new LineMaterial({ color, linewidth: width, dashed, dashSize: 40, gapSize: 28, transparent: true, depthWrite: false });
    mat.resolution.set(this.host.clientWidth, this.host.clientHeight);
    const l = new Line2(geo, mat);
    if (dashed) l.computeLineDistances();
    l.renderOrder = 4;
    return l;
  }

  private clear(group: THREE.Group) {
    for (const o of [...group.children]) {
      group.remove(o);
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    }
  }

  setRoutes(lines: RouteLine[]) {
    this.clear(this.routes);
    for (const l of lines) {
      if (l.pts.length < 2) continue;
      const v = l.pts.map(([x, y]) => this.at(x, y, 6));
      const line = this.line(v, l.color, l.width ?? 4, l.dashed);
      line.renderOrder = 5; // always above its white casing, which lies at the same depth
      this.routes.add(this.line(v, "#ffffff", (l.width ?? 4) + 3), line);
    }
    this.invalidate();
  }

  setSurvey(area: { x: number; y: number; width: number; height: number } | null, strips: [Pt, Pt][] = [], alt = 60) {
    this.clear(this.survey);
    if (area) {
      const { x, y, width: w, height: h } = area;
      const n = 16, ring: Pt[] = [];
      const side = (a: Pt, b: Pt) => { for (let i = 0; i < n; i++) ring.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); };
      side([x, y], [x + w, y]); side([x + w, y], [x + w, y + h]); side([x + w, y + h], [x, y + h]); side([x, y + h], [x, y]);
      ring.push([x, y]);
      this.survey.add(this.line(ring.map(([a, b]) => this.at(a, b, 5)), "#7a3fb0", 3));
      for (const [a, b] of strips) {
        const p = this.at(a[0], a[1]), q = this.at(b[0], b[1]);
        p.y = q.y = this.at(x + w / 2, y + h / 2, alt).y;
        this.survey.add(this.line([p, q], "#7a3fb0", 1.5, true));
      }
    }
    this.invalidate();
  }

  /** Uncertainty circles on the ground. */
  setRings(rings: { x: number; y: number; r: number; color: string }[]) {
    this.clear(this.rings);
    for (const { x, y, r, color } of rings) {
      const v: THREE.Vector3[] = [];
      const h = this.at(x, y, 3).y;
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        v.push(new THREE.Vector3(x + Math.cos(a) * r, h, this.world.height - y + Math.sin(a) * r));
      }
      this.rings.add(this.line(v, color, 2));
    }
    this.invalidate();
  }

  setMarkers(markers: Marker[]) {
    this.markers = markers;
    this.clear(this.stems);
    const seg: number[] = [];
    for (const m of markers) {
      if (!m.alt || m.alt < 3) continue;
      const a = this.at(m.x, m.y), b = this.at(m.x, m.y, m.alt);
      seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    if (seg.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
      this.stems.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: "#7a3fb0" })));
    }
    this.invalidate();
  }

  private placeMarkers() {
    const { clientWidth: w, clientHeight: h } = this.host;
    for (const m of this.markers) {
      const p = this.at(m.x, m.y, (m.alt ?? 0) + 4).project(this.camera);
      const visible = p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05;
      m.el.style.visibility = visible ? "visible" : "hidden";
      m.el.style.transform = `translate(${(((p.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - p.y) / 2) * h).toFixed(1)}px)`;
    }
  }

  // -- camera and picking ---------------------------------------------------
  view(name: "overview" | "top") {
    const cx = this.world.width / 2, cz = this.world.height / 2;
    if (name === "top") {
      this.camera.position.set(cx, 8800, cz + 1);
      this.controls.target.set(cx, 80, cz);
    } else {
      this.camera.position.set(cx - 900, 4300, cz + 5600);
      this.controls.target.set(cx, 80, cz + 250);
    }
    this.controls.update();
    this.invalidate();
  }

  focus(x: number, y: number, distance = 700) {
    const t = this.at(x, y);
    this.controls.target.copy(t);
    this.camera.position.set(t.x - distance * 0.35, t.y + distance * 0.62, t.z + distance * 0.75);
    this.controls.update();
    this.invalidate();
  }

  nudge(dx: number, dz: number, zoom = 1) {
    const d = this.camera.position.distanceTo(this.controls.target) * 0.12;
    const f = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize();
    const r = new THREE.Vector3(-f.z, 0, f.x);
    const move = r.multiplyScalar(dx * d).add(f.multiplyScalar(dz * d));
    this.camera.position.add(move);
    this.controls.target.add(move);
    if (zoom !== 1) this.camera.position.sub(this.controls.target).multiplyScalar(zoom).add(this.controls.target);
    this.controls.update();
    this.invalidate();
  }

  private click = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || !this.onPick || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const box = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObject(this.terrain, false)[0];
    if (hit) this.onPick(hit.point.x, this.world.height - hit.point.z);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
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
