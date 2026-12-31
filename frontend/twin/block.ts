import * as THREE from "three";
import type { City, Grid, Pt } from "../lib/types";
import { Field, type Shared, type Size } from "./field";

/** A piece of the city, cut out along the cells of the grid. `to` turns a place in the city into a place on the piece. */
export interface Piece { field: Field; buildings: City["buildings"]; roads: City["roads"]; to(p: Pt): Pt; inside(p: Pt): boolean }

export function cut(size: Size, grid: Grid, city: Pick<City, "buildings" | "roads">, box: { x: number; y: number; width: number; height: number }, lift: number): Piece {
  const { cell } = size, c0 = Math.max(0, Math.floor(box.x / cell)), c1 = Math.min(size.cols, Math.ceil((box.x + box.width) / cell)), r0 = Math.max(0, Math.floor((size.height - box.y - box.height) / cell)), r1 = Math.min(size.rows, Math.ceil((size.height - box.y) / cell));
  const cols = c1 - c0, rows = r1 - r0, width = cols * cell, height = rows * cell, ox = c0 * cell, oy = size.height - r1 * cell;
  const part = (a: ArrayLike<number>) => { const out = new Float32Array(rows * cols); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[r * cols + c] = a[(r + r0) * size.cols + c + c0]!; return out; };
  const to = ([x, y]: Pt): Pt => [x - ox, y - oy], half = cell / 2, inside = ([x, y]: Pt) => x > half && y > half && x < width - half && y < height - half;
  const roads: City["roads"] = [];
  for (const r of city.roads) {
    // A road may leave the piece and come back: each stretch inside is a road of its own.
    let run: Pt[] = [];
    const end = () => { if (run.length > 1) roads.push({ ...r, p: run }); run = []; };
    for (const p of r.p) { const q = to(p); if (inside(q)) run.push(q); else end(); }
    end();
  }
  return {
    field: new Field({ width, height, rows, cols, cell }, { ground: part(grid.ground), hand: part(grid.hand), fill: part(grid.fill), riverZ: part(grid.riverZ) } as Grid, lift),
    buildings: city.buildings.map((b) => ({ ...b, p: b.p.map(to) })).filter((b) => b.p.every(inside)), roads, to, inside,
  };
}

/** The cut edges of a piece: layers of earth, and above them the water as it stands in the cut. */
export class Slab {
  readonly group = new THREE.Group();
  constructor(field: Field, shared: Shared, readonly floor: number, look: { soil: string; rock: string; edge: string; shallow: THREE.Color; deep: THREE.Color }) {
    const { rows, cols, cell } = field.size, { grid } = field, L = field.lift;
    const pos: number[] = [], info: number[] = [], shade: number[] = [], idx: number[] = [], wpos: number[] = [], winfo: number[] = [], wet: number[] = [];
    const run = (list: [number, number][], light: number) => {
      const n0 = pos.length / 3;
      let along = 0;
      for (const [r, c] of list) {
        const i = r * cols + c, x = (c + 0.5) * cell, z = (r + 0.5) * cell, y = field.bed(i);
        pos.push(x, y * L, z, x, floor * L, z);
        info.push(along, 0, along, y - floor);
        shade.push(light, light);
        wpos.push(x, y * L, z, x, y * L, z);
        winfo.push(0, grid.riverZ[i]!, 1, grid.riverZ[i]!);
        wet.push(grid.hand[i]!, grid.fill[i]!, grid.hand[i]!, grid.fill[i]!);
        along += cell;
      }
      for (let i = 0; i + 1 < list.length; i++) { const a = n0 + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    };
    run(Array.from({ length: cols }, (_, c) => [rows - 1, c]), 1);
    run(Array.from({ length: rows }, (_, r) => [r, cols - 1]), 0.7);
    run(Array.from({ length: cols }, (_, c) => [0, c]), 0.5);
    run(Array.from({ length: rows }, (_, r) => [r, 0]), 0.82);
    const earth = new THREE.BufferGeometry(), water = new THREE.BufferGeometry();
    earth.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    earth.setAttribute("info", new THREE.Float32BufferAttribute(info, 2));
    earth.setAttribute("shade", new THREE.Float32BufferAttribute(shade, 1));
    earth.setIndex(idx);
    water.setAttribute("position", new THREE.Float32BufferAttribute(wpos, 3));
    water.setAttribute("info", new THREE.Float32BufferAttribute(winfo, 2));
    water.setAttribute("wet", new THREE.Float32BufferAttribute(wet, 2));
    water.setAttribute("shade", new THREE.Float32BufferAttribute(shade, 1));
    water.setIndex(idx);
    const c = (hex: string) => ({ value: new THREE.Color(hex) });
    this.group.add(new THREE.Mesh(earth, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { ...shared, uSoil: c(look.soil), uRock: c(look.rock), uEdge: c(look.edge), uCell: { value: cell } },
      vertexShader: "attribute vec2 info; attribute float shade; varying vec2 vI; varying float vS; void main(){ vI=info; vS=shade; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
      fragmentShader: `uniform vec3 uSoil,uRock,uEdge; uniform float uCell; varying vec2 vI; varying float vS;
        float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*45758.5); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y); }
        void main(){ float d=vI.y, x=vI.x/uCell, wob=n(vec2(x*.32,d*.18))*2.4+n(vec2(x*1.3,3.))*.5, k=(d+wob);
          float layer=floor(k/2.6); vec3 c=mix(uSoil,uRock,clamp(k/13.,0.,1.))*(.78+.44*h(vec2(layer,7.)));
          float line=abs(fract(k/2.6)-.5); c*=1.-.3*smoothstep(.5-fwidth(k/2.6)*1.6,.5,line);
          c*=.86+.28*n(vec2(x*9.,d*5.));
          c=mix(uEdge,c,smoothstep(0.,fwidth(d)*2.2,d));
          gl_FragColor=vec4(c*vS,1.);
          #include <colorspace_fragment>
        }`,
    })), new THREE.Mesh(water, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: { ...shared, uShallow: { value: look.shallow.clone() }, uDeep: { value: look.deep.clone() } },
      vertexShader: `attribute vec2 info,wet; attribute float shade; uniform float uStage,uLift; varying vec2 vW; varying float vS,vT,vD;
        void main(){ vW=wet; vS=shade; vT=info.x; vec3 p=position; float top=max(p.y,(info.y+uStage)*uLift); vD=(top-p.y)/uLift; p.y=mix(p.y,top,info.x); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
      fragmentShader: `uniform float uStage; uniform vec3 uShallow,uDeep; varying vec2 vW; varying float vS,vT,vD;
        void main(){ if(min(uStage-vW.x,uStage-vW.y)<=0.) discard; vec3 c=mix(uDeep,uShallow,vT*vT)*(.7+.5*vS); c=mix(c,vec3(.72,.92,1.),smoothstep(fwidth(vT)*2.2,0.,1.-vT)*.8);
          gl_FragColor=vec4(c,.9);
          #include <colorspace_fragment>
        }`,
    })));
    this.group.children[1]!.renderOrder = 1;
    // Under it all a plate, so that nobody looks into the piece from below.
    const { width, height } = field.size, plate = new THREE.Mesh(new THREE.PlaneGeometry(width - cell, height - cell).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: look.rock, side: THREE.DoubleSide }));
    plate.position.set(width / 2, floor * L, height / 2);
    this.group.add(plate);
  }
}

/** The corners of a piece, for a camera that has to show all of it. */
export const corners = (field: Field, floor: number, roof: number): THREE.Vector3[] => { const { width: w, height: h, cell } = field.size, a = cell / 2, L = field.lift; return [[a, a], [w - a, a], [a, h - a], [w - a, h - a]].flatMap(([x, z]) => [new THREE.Vector3(x, floor * L, z), new THREE.Vector3(x, roof * L, z)]); };
