import * as THREE from "three";
import type { City } from "../lib/types";
import { HAZE, densify, random, type Field, type Shared } from "./field";
import type { Palette } from "./palette";

/**
 * How far a wave has come that lets the city grow from the middle: x and z of the middle, how far it has
 * come, and how long one building takes, in metres. The default lies past everything, so all is grown.
 */
const rise = () => ({ value: new THREE.Vector4(0, 0, 1e9, 1) });
const GROWN = "uniform vec4 uRise; float grown(vec2 p){ float k=clamp((uRise.z-distance(p,uRise.xy))/uRise.w,0.,1.)-1.; return 1.+2.4*k*k*k+1.4*k*k; }";

/** Every mapped footprint, extruded and merged into one mesh. */
export class Buildings {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  readonly u: Record<string, THREE.IUniform>;

  constructor(field: Field, shared: Shared, p: Palette, buildings: City["buildings"], lights = 0) {
    this.u = { ...shared, uRoof: { value: p.roof.clone() }, uWall: { value: p.wall.clone() }, uLights: { value: lights }, uGhost: { value: 0 }, uRise: rise() };
    const L = field.lift, H = field.size.height;
    const pos: number[] = [], nor: number[] = [], info: number[] = []; // info: metres along the wall, metres above ground, seed, is roof
    const rnd = random(11);
    for (const b of buildings) {
      let ring = b.p.map(([x, y]) => new THREE.Vector2(x, y));
      if (THREE.ShapeUtils.isClockWise(ring)) ring = ring.reverse();
      const lo = (b.z - 2) * L, hi = (b.z + b.h) * L, seed = rnd();
      for (const tri of THREE.ShapeUtils.triangulateShape(ring, []) as [number, number, number][]) for (const k of tri) {
        const q = ring[k]!;
        pos.push(q.x, hi, H - q.y); nor.push(0, 1, 0); info.push(q.x, b.h, seed, 1);
      }
      let run = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, c = ring[(i + 1) % ring.length]!, len = a.distanceTo(c) || 1, nx = (c.y - a.y) / len, nz = (c.x - a.x) / len;
        pos.push(a.x, lo, H - a.y, c.x, lo, H - c.y, c.x, hi, H - c.y, a.x, lo, H - a.y, c.x, hi, H - c.y, a.x, hi, H - a.y);
        for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
        const r2 = run + len;
        info.push(run, -2, seed, 0, r2, -2, seed, 0, r2, b.h, seed, 0, run, -2, seed, 0, r2, b.h, seed, 0, run, b.h, seed, 0);
        run = r2;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("info", new THREE.Float32BufferAttribute(info, 4));
    const m = new THREE.MeshLambertMaterial();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nattribute vec4 info; uniform float uLift; varying vec4 vI; varying float vDist,vNew; varying vec3 vP; ${GROWN}`)
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nfloat up=grown(position.xz); transformed.y-=(info.y+2.)*uLift*(1.-up); vNew=clamp(up,0.,1.); vNew*=4.*(1.-vNew);")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvI=info; vDist=-mvPosition.z; vP=position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
        ${HAZE} uniform vec3 uRoof,uWall; uniform float uLights,uGhost,uTime; varying vec4 vI; varying float vDist,vNew; varying vec3 vP;
        float h1(vec2 p){ return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5); }`)
        .replace("#include <color_fragment>", `
          float lit=0.; vec3 base;
          if(vI.w>.5){
            base=uRoof*(.72+.42*vI.z);
            float n=h1(floor(vP.xz/2.4)); base*=1.-.10*n*(1.-smoothstep(150.,700.,vDist));
          } else {
            base=uWall*(.80+.35*vI.z)*mix(.62,1.,smoothstep(-1.,5.,vI.y));
            vec2 q=vec2(vI.x/2.9+vI.z*9.,vI.y/3.1), f=fract(q), w=fwidth(q);
            float show=1.-smoothstep(.12,.5,max(w.x,w.y));
            float win=smoothstep(.2,.2+w.x,f.x)*(1.-smoothstep(.74,.74+w.x,f.x))*smoothstep(.28,.28+w.y,f.y)*(1.-smoothstep(.78,.78+w.y,f.y))*step(0.,vI.y);
            base*=1.-.42*win*show;
            lit=win*step(1.-uLights*.55,h1(floor(q)+vI.z*31.))*uLights;
            lit=mix(uLights*.05,lit,show);
          }
          diffuseColor.rgb=base;`)
        .replace("#include <opaque_fragment>", `outgoingLight+=vec3(1.,.66,.32)*lit*.9+vec3(.10,.44,.62)*vNew*(.35+.65*vI.w);
          #include <opaque_fragment>`)
        .replace("#include <fog_fragment>", "gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist);");
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  palette(p: Palette) { (this.u.uRoof!.value as THREE.Color).copy(p.roof); (this.u.uWall!.value as THREE.Color).copy(p.wall); }
}

/** A flat strip along a line that never gets thinner than a set number of pixels. */
export function ribbon(lines: { pts: { x: number; y: number; z: number; a?: number[] }[]; half: number; k: number }[], extra: number): THREE.BufferGeometry {
  let nv = 0, ni = 0;
  for (const l of lines) { nv += l.pts.length * 2; ni += (l.pts.length - 1) * 6; }
  const pos = new Float32Array(nv * 3), dir = new Float32Array(nv * 3), meta = new Float32Array(nv * 4), ex = extra ? new Float32Array(nv * extra) : null, idx = new Uint32Array(ni);
  let v = 0, k = 0;
  for (const { pts, half, k: kind } of lines) {
    let run = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!, a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!;
      if (i) run += Math.hypot(p.x - a.x, p.z - a.z);
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1, sx = -(b.z - a.z) / len, sz = (b.x - a.x) / len;
      for (const s of [-1, 1]) {
        pos.set([p.x, p.y, p.z], v * 3); dir.set([sx * s, 0, sz * s], v * 3); meta.set([half, run, kind, s], v * 4);
        if (ex) for (let e = 0; e < extra; e++) ex[v * extra + e] = p.a![e]!;
        v++;
      }
      if (i) { const c = v - 4; idx.set([c, c + 1, c + 2, c + 1, c + 3, c + 2], k); k += 6; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("dir", new THREE.BufferAttribute(dir, 3));
  g.setAttribute("meta", new THREE.BufferAttribute(meta, 4));
  if (ex) g.setAttribute("wet", new THREE.BufferAttribute(ex, extra));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/**
 * The road network. Colour follows the depth at every point: dry, wading
 * (up to 0.5 m), closed to trucks (more). Flooded stretches are drawn on the
 * water so a closure stays visible. Bridges keep their deck.
 */
export class Roads {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly u: Record<string, THREE.IUniform>;

  constructor(field: Field, shared: Shared, p: Palette, roads: City["roads"]) {
    const { grid } = field;
    this.u = {
      ...shared, uRoad: { value: p.road.clone() }, uMinor: { value: p.roadMinor.clone() }, uWade: { value: p.wade.clone() }, uClosed: { value: p.closed.clone() },
      uPx: { value: 1 / 900 }, uState: { value: 1 }, uFade: { value: 1 },
    };
    const lines = roads.map((r) => {
      const pts = densify(r.p, 30);
      const deck = r.b ? Math.max(field.ground(...pts[0]!), field.ground(...pts[pts.length - 1]!)) + 3 : 0;
      return {
        half: r.s >= 50 ? 5.5 : r.s >= 30 ? 4 : 2.4, k: r.s >= 30 ? 1 : 0,
        pts: pts.map(([x, y]) => {
          const i = field.cell(x, y), channel = grid.hand[i] === 0;
          return { x, y: (r.b ? deck : field.ground(x, y) + 0.45) * field.lift, z: field.size.height - y,
            a: r.b || channel ? [99, 99, 0] : [grid.hand[i]!, grid.fill[i]!, grid.riverZ[i]!] };
        }),
      };
    }).sort((a, b) => a.k - b.k);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: this.u, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: `attribute vec3 dir,wet; attribute vec4 meta; uniform float uStage,uLift,uPx; varying float vD,vK,vDist,vRun,vS,vThin;
        void main(){
          vD=wet.y<uStage?max(0.,uStage-wet.x):0.; vK=meta.z; vRun=meta.y; vS=meta.w;
          vec3 p=position; if(vD>0.) p.y=max(p.y,(wet.z+uStage+.25)*uLift);
          float dist=length((modelViewMatrix*vec4(p,1.)).xyz), w=max(meta.x,dist*uPx*(vK>.5?.95:.55)); vThin=meta.x/w;
          p+=dir*w; vec4 m=modelViewMatrix*vec4(p,1.); vDist=-m.z; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `uniform vec3 uRoad,uMinor,uWade,uClosed; uniform float uState,uFade; varying float vD,vK,vDist,vRun,vS,vThin; ${HAZE}
        void main(){
          vec3 c=mix(uMinor,uRoad,vK); float a=mix(.62,.9,vK);
          a*=mix(mix(1.,.45,smoothstep(1500.,5500.,vDist)),1.,vK);
          if(uState>.5){
            if(vD>.5){ c=uClosed; float dash=step(.42,fract(vRun/18.)); a*=vDist<1400.?mix(.38,1.,dash)*mix(.55,1.,smoothstep(250.,1100.,vDist)):.85; }
            else if(vD>.02){ c=uWade; a=max(a,.85); }
          } else if(vD>.02) a*=.25;
          float e=smoothstep(1.,1.-fwidth(vS)*1.5,abs(vS)); a*=mix(1.,e,step(.6,vThin));
          gl_FragColor=vec4(c,a*uFade);
          #include <colorspace_fragment>
          gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist);
        }`,
    });
    this.mesh = new THREE.Mesh(ribbon(lines, 3), m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  palette(p: Palette) {
    for (const [k, c] of [["uRoad", p.road], ["uMinor", p.roadMinor], ["uWade", p.wade], ["uClosed", p.closed]] as const) (this.u[k]!.value as THREE.Color).copy(c);
  }
}

/** White crosses over the mapped hospitals. */
export function hospitals(field: Field, pois: City["pois"], color = "#3ed49a"): THREE.Group {
  const list = pois.filter((p) => p.kind === "hospital"), g = new THREE.Group(), mat = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35 });
  for (const geo of [new THREE.BoxGeometry(22, 8, 7), new THREE.BoxGeometry(7, 8, 22)]) {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length), m = new THREE.Matrix4();
    list.forEach((p, i) => mesh.setMatrixAt(i, m.setPosition(field.at(p.x, p.y, field.ground(p.x, p.y) + 18))));
    g.add(mesh);
  }
  return g;
}

/**
 * Trees where the satellite image is green. Their number, place within a pixel
 * and size are illustrative; the image only says where vegetation is.
 */
export function trees(field: Field, shared: Shared, p: Palette, photo: ImageData, buildings: City["buildings"], count: number, wave: THREE.IUniform = rise()): THREE.InstancedMesh {
  const { width: W, height: H } = field.size, rnd = random(5), taken = new Set<number>();
  const key = (x: number, y: number) => Math.floor(x / 12) * 4096 + Math.floor(y / 12);
  for (const b of buildings) for (const [x, y] of densify([...b.p, b.p[0]!], 10)) taken.add(key(x, y));
  const spots: [number, number][] = [];
  for (let tries = 0; spots.length < count && tries < count * 14; tries++) {
    const x = rnd() * W, y = rnd() * H, i = (Math.min(photo.height - 1, Math.floor((1 - y / H) * photo.height)) * photo.width + Math.min(photo.width - 1, Math.floor((x / W) * photo.width))) * 4;
    const r = photo.data[i]!, g = photo.data[i + 1]!, b = photo.data[i + 2]!;
    if (g < r * 1.06 || g < b * 1.02 || r + g + b > 330 || taken.has(key(x, y)) || field.grid.hand[field.cell(x, y)] === 0) continue;
    spots.push([x, y]);
  }
  const geo = new THREE.IcosahedronGeometry(1, 0);
  geo.scale(1, 1.15, 1);
  const mat = new THREE.MeshLambertMaterial({ color: p.tree, flatShading: true });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uFog: shared.uFog, uFogRange: shared.uFogRange, uRise: wave });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying float vDist; ${GROWN}`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed*=max(0.,grown(instanceMatrix[3].xz));").replace("#include <project_vertex>", "#include <project_vertex>\nvDist=-mvPosition.z;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\n${HAZE} varying float vDist;`).replace("#include <fog_fragment>", "gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist);");
  };
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
  spots.forEach(([x, y], i) => {
    const s = 2.2 + rnd() * 3.4;
    mesh.setMatrixAt(i, m.compose(field.at(x, y, field.ground(x, y)).add(new THREE.Vector3(0, s * 0.7 * field.lift * 0.6, 0)), q.setFromAxisAngle(up, rnd() * 6.3), new THREE.Vector3(s, s * Math.max(1, field.lift * 0.62), s)));
    mesh.setColorAt(i, tint.setScalar(0.72 + rnd() * 0.5));
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
