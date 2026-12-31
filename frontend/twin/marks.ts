import * as THREE from "three";
import type { Field, Shared } from "./field";

export interface Beacon { id: string; x: number; y: number; tone: "decide" | "safe" }
interface Lit extends Beacon { grow: number; seed: number; on: boolean }
const MOST = 64;

/**
 * Columns of light over the places where a person has to decide. They keep their
 * size on the screen, pulse slowly, and send a ring over the ground.
 */
export class Beacons {
  readonly group = new THREE.Group();
  readonly u: Record<string, THREE.IUniform>;
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4);
  private look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 2), 2);
  private parts: THREE.InstancedBufferGeometry[] = [];
  private lit = new Map<string, Lit>();
  private stage = 0;

  constructor(shared: Shared, private field: Field) {
    this.u = { ...shared, uPx: { value: 1 / 900 }, uDecide: { value: new THREE.Color("#ff6a2b") }, uSafe: { value: new THREE.Color("#3ed49a") }, uGlow: { value: 0.3 } };
    const head = "attribute vec4 at; attribute vec2 look; uniform float uPx; varying float vSeed,vTone,vFar,vGrow; ";
    const tail = `uniform vec3 uDecide,uSafe; uniform float uTime,uGlow; uniform vec2 uFogRange; varying float vSeed,vTone,vFar,vGrow;
      void show(vec3 white,float a){ a*=1.-.8*smoothstep(uFogRange.x,uFogRange.y,vFar); gl_FragColor=vec4(mix(uDecide,uSafe,vTone)+white,1.);
        #include <colorspace_fragment>
        gl_FragColor=vec4(gl_FragColor.rgb*a,a*(1.-uGlow)); }`;
    this.add(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0), 8, true, `${head} varying float vH,vRim;
      void main(){ vSeed=look.x; vTone=look.y; vH=position.y; vGrow=at.w; float d=length((viewMatrix*vec4(at.xyz,1.)).xyz); vFar=d;
        float w=max(1.6,d*uPx*8.), h=max(30.,d*uPx*210.)*at.w; vec4 m=viewMatrix*vec4(at.xyz+position*vec3(w,h,w),1.);
        vRim=abs(dot(normalize(mat3(viewMatrix)*normal),normalize(m.xyz))); gl_Position=projectionMatrix*m; }`, `varying float vH,vRim; ${tail}
      void main(){ float beat=.72+.28*sin(uTime*1.7+vSeed*6.3), run=smoothstep(.16,0.,abs(vH-fract(uTime*.2+vSeed)))*(1.-vH);
        float core=smoothstep(.55,1.,vRim); show(vec3(core*.3*(1.-vH)*uGlow),min(1.,(pow(1.-vH,1.25)*beat*1.15+run*.5)*mix(.1,1.,vRim*vRim))); }`);
    this.add(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), 6, false, `${head} varying vec2 vQ;
      void main(){ vSeed=look.x; vTone=look.y; vQ=position.xz; vGrow=at.w; float d=length((viewMatrix*vec4(at.xyz,1.)).xyz); vFar=d;
        gl_Position=projectionMatrix*viewMatrix*vec4(at.xyz+position*max(8.,d*uPx*42.),1.); }`, `varying vec2 vQ; ${tail}
      void main(){ float d=length(vQ), t=fract(uTime*.27+vSeed), e=fwidth(d)*1.2; if(d>1.) discard;
        show(vec3(0.),(smoothstep(.05+e,0.,abs(d-t*.94))*(1.-t)*.85+exp(-d*d*16.)*.55)*vGrow); }`);
    this.group.visible = false;
  }
  private add(geo: THREE.BufferGeometry, order: number, depthTest: boolean, vertexShader: string, fragmentShader: string) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = geo.index;
    for (const k of ["position", "normal"]) g.setAttribute(k, geo.getAttribute(k)!);
    g.setAttribute("at", this.at);
    g.setAttribute("look", this.look);
    g.instanceCount = 0;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest, premultipliedAlpha: true, uniforms: this.u, vertexShader, fragmentShader }));
    m.frustumCulled = false;
    m.renderOrder = order;
    this.parts.push(g);
    this.group.add(m);
  }

  set(list: Beacon[]) {
    for (const b of this.lit.values()) b.on = false;
    for (const b of list.slice(0, MOST)) {
      const old = this.lit.get(b.id);
      this.lit.set(b.id, { ...b, on: true, grow: old?.grow ?? 0, seed: old?.seed ?? (this.lit.size * 0.382) % 1 });
    }
  }
  drape(stage: number) { this.stage = stage; }
  /** Moves the columns up or down. Returns true while one still moves. */
  step(dt: number): boolean {
    let n = 0, moves = false;
    for (const [id, b] of this.lit) {
      const to = b.on ? 1 : 0;
      b.grow = to ? Math.min(1, b.grow + dt * 1.6) : Math.max(0, b.grow - dt * 2.2);
      if (!b.grow && !b.on) { this.lit.delete(id); continue; }
      if (b.grow !== to) moves = true;
      if (n >= MOST) continue;
      const p = this.field.on(b.x, b.y, this.stage, 1.5), k = 1 - Math.pow(1 - b.grow, 3);
      this.at.setXYZW(n, p.x, p.y, p.z, k);
      this.look.setXY(n++, b.seed, b.tone === "safe" ? 1 : 0);
    }
    this.at.needsUpdate = this.look.needsUpdate = true;
    for (const g of this.parts) g.instanceCount = n;
    this.group.visible = n > 0;
    return moves;
  }
  palette(day: boolean) {
    (this.u.uDecide!.value as THREE.Color).set(day ? "#d1480c" : "#ff6a2b");
    (this.u.uSafe!.value as THREE.Color).set(day ? "#0b7a4b" : "#3ed49a");
    this.u.uGlow!.value = day ? 0 : 0.3;
  }
}

/** Foam behind a boat that is 4.6 long and points towards -z. `uRun` is 0 at rest and 1 at speed. */
export function wake(shared: Shared): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const long = 17, m = new THREE.Mesh(new THREE.PlaneGeometry(11, long).rotateX(-Math.PI / 2).translate(0, 0.07, long / 2 - 1.6), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, uniforms: { ...shared, uRun: { value: 0 } },
    vertexShader: `varying vec2 vQ; varying float vDist; void main(){ vQ=vec2(position.x/5.5,(position.z+1.6)/${long.toFixed(1)}); vec4 m=modelViewMatrix*vec4(position,1.); vDist=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: `uniform float uRun,uTime; uniform vec2 uFogRange; varying vec2 vQ; varying float vDist;
      float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ float t=vQ.y/max(.05,uRun), x=abs(vQ.x), rough=n(vec2(vQ.x*9.,vQ.y*26.-uTime*3.2)); if(t>1.) discard;
        float w=.15+.72*vQ.y, arm=smoothstep(.15+.09*rough,0.,abs(x-w))*smoothstep(0.,.05,t), wash=smoothstep(w,w*.2,x)*rough*pow(1.-t,1.7)*1.5;
        float steps=smoothstep(.3,1.,sin(vQ.y*60.-uTime*5.))*smoothstep(w,w*.4,x)*.22;
        float a=(arm*(.7+.5*rough)*pow(1.-t,1.2)+wash+steps*(1.-t))*uRun*(1.-smoothstep(uFogRange.x,uFogRange.y,vDist));
        gl_FragColor=vec4(.93,.98,1.,min(.92,a)); }`,
  }));
  m.renderOrder = 6;
  m.visible = false;
  return m;
}

/** What the camera of a searching drone covers: a pyramid of light, and on the ground its frame with a line that runs through it. */
export function scan(shared: Shared, color = "#38bbea"): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const u = { ...shared, uColor: { value: new THREE.Color(color) } }, look = { transparent: true, side: THREE.DoubleSide, depthWrite: false, uniforms: u };
  const m = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1, true), new THREE.ShaderMaterial({ ...look,
    vertexShader: "varying float vY; void main(){ vY=position.y+.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying float vY; void main(){ float d=vY-(1.-fract(uTime*.42));
      gl_FragColor=vec4(uColor,.10+.05*vY+.42*smoothstep(.03+fwidth(vY),0.,abs(d))+.16*smoothstep(.3,0.,d)*step(0.,d)*(1.-vY));
      #include <colorspace_fragment>
    }` }));
  const side = Math.SQRT2, foot = new THREE.Mesh(new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2).rotateY(Math.PI / 4).translate(0, -0.5, 0), new THREE.ShaderMaterial({ ...look, depthTest: false,
    vertexShader: "varying vec2 vQ; void main(){ vQ=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vQ; void main(){ vec2 q=abs(vQ), e=fwidth(vQ)*1.5; float edge=max(smoothstep(.94-e.x,.94,q.x),smoothstep(.94-e.y,.94,q.y)), corner=step(.62,q.x)*step(.62,q.y);
      float at=fract(uTime*.42)*2.4-1.2, d=vQ.y-at, line=smoothstep(.03+e.y,0.,abs(d)), trail=smoothstep(-.9,0.,d)*step(d,0.);
      gl_FragColor=vec4(mix(uColor,vec3(1.),line*.5),min(.95,edge*(.25+.7*corner)+line*.85+trail*.28));
      #include <colorspace_fragment>
    }` }));
  m.renderOrder = 7;
  foot.renderOrder = 7;
  m.add(foot);
  return m;
}
