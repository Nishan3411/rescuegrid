import * as THREE from "three";
import { HAZE, random, type Shared } from "./field";
import { ribbon } from "./city";

/** Falling streaks in a box that travels with the camera. */
export class Rain {
  readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(shared: Shared, private box: number, count: number, color: string) {
    const r = random(3), a = new Float32Array(count * 2 * 4);
    for (let i = 0; i < count; i++) {
      const x = r(), y = r(), z = r();
      a.set([x, y, z, 0, x, y, z, 1], i * 8);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 6), 3));
    g.setAttribute("drop", new THREE.BufferAttribute(a, 4));
    this.mesh = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared, uBox: { value: box }, uEye: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(color) } },
      vertexShader: `attribute vec4 drop; uniform float uTime,uBox; uniform vec3 uEye; varying float vA;
        void main(){ vec3 q=drop.xyz; q.y-=uTime*(1.25+.4*fract(drop.x*37.)); q.x+=q.y*-.09;
          vec3 p=(fract(q-uEye/uBox)-.5)*uBox+uEye; p.y+=drop.w*uBox*.022; p.x-=drop.w*uBox*.002;
          float d=length(p-uEye)/(uBox*.5); vA=(1.-smoothstep(.55,1.,d))*smoothstep(.03,.18,d)*mix(.25,1.,drop.w)*step(fract(drop.z*91.),.999);
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: "uniform vec3 uColor; uniform float uRain; varying float vA; void main(){ gl_FragColor=vec4(uColor,vA*.42*uRain); }",
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
  }
  /** Bigger box from higher up, so the streaks keep their size on screen. */
  follow(camera: THREE.Camera, distance: number) {
    this.mesh.material.uniforms.uBox!.value = Math.min(1600, Math.max(this.box, distance * 0.9));
    (this.mesh.material.uniforms.uEye!.value as THREE.Vector3).copy(camera.position);
  }
}

/** Layers of soft cloud that the camera can fly through. */
export class Clouds {
  readonly group = new THREE.Group();
  readonly u = { uMap: { value: null as THREE.Texture | null }, uAlpha: { value: 1 }, uLight: { value: new THREE.Color("#c9d8e0") }, uShade: { value: new THREE.Color("#4c6270") } };
  constructor(shared: Shared, count: number, area: { x: [number, number]; z: [number, number]; y: [number, number] }, size: [number, number], seed = 21) {
    this.u.uMap.value = puff();
    const r = random(seed), g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("uv", quad.getAttribute("uv"));
    const at = new Float32Array(count * 4), look = new Float32Array(count * 4), between = ([a, b]: [number, number]) => a + (b - a) * r();
    const list = Array.from({ length: count }, () => [between(area.x), between(area.y), between(area.z), between(size)] as const).sort((a, b) => a[1] - b[1]);
    list.forEach((c, i) => { at.set(c, i * 4); look.set([r() * 6.28, r(), 0.55 + r() * 0.45, r() < 0.5 ? -1 : 1], i * 4); });
    g.setAttribute("at", new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute("look", new THREE.InstancedBufferAttribute(look, 4));
    g.instanceCount = count;
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { ...shared, ...this.u },
      vertexShader: `attribute vec4 at,look; uniform float uTime; varying vec2 vUv,vW; varying float vNear,vA; varying float vDist;
        void main(){ vec3 c=at.xyz; c.x+=uTime*(4.+look.y*5.); float a=look.x+uTime*.004*look.w; vec2 q=position.xy; vUv=uv;
          vec2 r=vec2(q.x*cos(a)-q.y*sin(a),q.x*sin(a)+q.y*cos(a)); vec4 m=viewMatrix*vec4(c,1.); vDist=-m.z; m.xy+=r*at.w*vec2(1.,.72);
          vW=r; vNear=smoothstep(at.w*.12,at.w*.75,vDist); vA=look.z; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uAlpha; uniform vec3 uLight,uShade; varying vec2 vUv,vW; varying float vNear,vA,vDist;
        void main(){ float a=texture2D(uMap,vUv).a; vec3 c=mix(uShade,uLight,clamp(.55+vW.y*1.1+a*.25,0.,1.)); gl_FragColor=vec4(c,a*vA*vNear*uAlpha); }`,
    }));
    m.frustumCulled = false;
    m.renderOrder = 8;
    this.group.add(m);
  }
}

function puff(): THREE.Texture {
  const n = 256, c = document.createElement("canvas");
  c.width = c.height = n;
  const x = c.getContext("2d")!, r = random(77);
  for (let i = 0; i < 90; i++) {
    const a = r() * 6.28, d = Math.pow(r(), 0.7) * n * 0.27, s = n * (0.05 + r() * 0.15), px = n / 2 + Math.cos(a) * d * 1.15, py = n / 2 + Math.sin(a) * d * 0.8;
    const g = x.createRadialGradient(px, py, 0, px, py, s);
    g.addColorStop(0, "rgba(255,255,255,.17)"); g.addColorStop(0.55, "rgba(255,255,255,.07)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, n, n);
  }
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

export interface PathStyle { color: string; width?: number; dashed?: boolean; flow?: boolean; done?: number; opacity?: number }

/** A route or flight path with a dark edge, optional dashes and a pulse that shows its direction. */
export function path(shared: Shared, points: THREE.Vector3[], s: PathStyle): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const g = ribbon([{ pts: points, half: s.width ?? 5, k: 0 }], 0);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
    uniforms: { ...shared, uColor: { value: new THREE.Color(s.color) }, uDash: { value: s.dashed ? 1 : 0 }, uFlow: { value: s.flow ? 1 : 0 }, uDone: { value: s.done ?? 0 }, uEnd: { value: 1e9 }, uTip: { value: 0 }, uOpacity: { value: s.opacity ?? 1 }, uPx: { value: 1 / 320 } },
    vertexShader: `attribute vec3 dir; attribute vec4 meta; uniform float uPx; varying float vRun,vS,vDist,vW;
      void main(){ float dist=length((modelViewMatrix*vec4(position,1.)).xyz), w=max(meta.x,dist*uPx); vW=w; vRun=meta.y; vS=meta.w; vec4 m=modelViewMatrix*vec4(position+dir*w,1.); vDist=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime,uDash,uFlow,uDone,uOpacity,uEnd,uTip; varying float vRun,vS,vDist,vW; ${HAZE}
      void main(){ if(vRun>uEnd) discard; float a=1.; float unit=vW*7.;
        if(uDash>.5 && fract(vRun/unit)>.62) discard;
        float s=abs(vS), e=fwidth(vS); vec3 c=mix(uColor,vec3(.02,.05,.07),smoothstep(.62-e,.62+e,s)); a*=1.-smoothstep(1.-e*1.5,1.,s);
        if(uFlow>.5 && s<.62){ float p=fract(vRun/(unit*5.)-uTime*.55); c=mix(c,vec3(1.),smoothstep(.82,.98,p)*step(p,.985)*.75); }
        if(vRun<uDone) { c=mix(c,vec3(.45,.55,.6),.75); a*=.6; }
        if(uTip>0.) c=mix(c,vec3(1.),uTip*smoothstep(uEnd-unit*3.,uEnd,vRun)); // bright where it is being drawn
        gl_FragColor=vec4(c,a*uOpacity);
        #include <colorspace_fragment>
        gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist*.8); }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
