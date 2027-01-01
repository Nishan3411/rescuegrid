import * as THREE from "three";
import { HAZE, random, type Field, type Shared } from "./field";
import type { Palette } from "./palette";

const v3 = (c: THREE.Color) => ({ value: c.clone() });

/** Terrain with elevation tint, contours, a 1 km grid, an optional photo and an optional data overlay. */
export class Ground {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  readonly u: Record<string, THREE.IUniform>;

  constructor(field: Field, shared: Shared, p: Palette) {
    const blank = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    blank.needsUpdate = true;
    this.u = {
      ...shared, uLow: v3(p.low), uMid: v3(p.mid), uHigh: v3(p.high), uLine: v3(p.line), uGrid: v3(p.grid), uAheadC: v3(p.ahead),
      uPhoto: { value: blank }, uPhotoMix: { value: 0 }, uPhotoTrue: { value: 0 }, uOver: { value: blank }, uOverMix: { value: 0 },
      uContour: { value: 1 }, uGridMix: { value: 1 },
    };
    const g = field.sheet((i) => field.bed(i), { fill: (i) => field.grid.fill[i]! });
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
        attribute float fill; varying float vFill; varying vec3 vP; varying float vDist; varying vec2 vT;`)
        .replace("#include <project_vertex>", `#include <project_vertex>
        vFill=fill; vP=position; vDist=-mvPosition.z; vT=uv;`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
        ${HAZE}
        uniform vec3 uLow,uMid,uHigh,uLine,uGrid,uAheadC; uniform sampler2D uPhoto,uOver; uniform float uPhotoMix,uPhotoTrue,uOverMix,uContour,uGridMix,uStage,uAhead,uLift;
        varying float vFill; varying vec3 vP; varying float vDist; varying vec2 vT;
        float contour(float m, float gap, float w){ float v=m/gap; float d=abs(fract(v-.5)-.5)/max(fwidth(v),1e-5); return 1.-smoothstep(w,w+1.,d); }`)
        .replace("#include <color_fragment>", `
          float m=vP.y/uLift, t=clamp((m-23.)/20.,0.,1.);
          vec3 base=t<.5?mix(uLow,uMid,t*2.):mix(uMid,uHigh,t*2.-1.);
          vec3 photo=texture2D(uPhoto,vT).rgb;
          float lum=dot(photo,vec3(.35,.5,.15));
          base=mix(base, base*(.35+2.6*lum), uPhotoMix);
          base=mix(base, photo*1.35, uPhotoTrue);
          float near=1.-smoothstep(2500.,8000.,vDist);
          base=mix(base,uLine,contour(m,2.,.1)*.22*near*uContour);
          base=mix(base,uLine,contour(m,10.,.35)*.42*uContour);
          diffuseColor.rgb=base;`)
        .replace("#include <opaque_fragment>", `
          vec2 km=abs(fract(vP.xz/1000.-.5)-.5)*1000.; vec2 fw=fwidth(vP.xz);
          float g=max(1.-smoothstep(fw.x*.6,fw.x*1.6,km.x),1.-smoothstep(fw.y*.6,fw.y*1.6,km.y));
          outgoingLight=mix(outgoingLight,uGrid,g*.3*uGridMix);
          if(uAhead>uStage && vFill<uAhead && vFill>=uStage){
            float h=smoothstep(.35,.5,abs(fract((vP.x+vP.z)/26.)-.5));
            float near2=1.-smoothstep(3500.,6000.,vDist);
            outgoingLight=mix(outgoingLight,uAheadC,mix(.34,.14+.5*h,near2));
          }
          vec4 o=texture2D(uOver,vT);
          outgoingLight=mix(outgoingLight,o.rgb,o.a*uOverMix);
          #include <opaque_fragment>`)
        .replace("#include <fog_fragment>", "gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist);");
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.receiveShadow = true;
  }

  palette(p: Palette) {
    for (const [k, c] of [["uLow", p.low], ["uMid", p.mid], ["uHigh", p.high], ["uLine", p.line], ["uGrid", p.grid], ["uAheadC", p.ahead]] as const) (this.u[k]!.value as THREE.Color).copy(c);
    if (this.hasPhoto) this.u.uPhotoMix!.value = p.photo;
  }
  private hasPhoto = false;
  photo(tex: THREE.Texture, mix: number) { this.hasPhoto = true; this.u.uPhoto!.value = tex; this.u.uPhotoMix!.value = mix; }
}

/** A seamless normal map made of waves whose lengths divide the tile. */
export function waveNormals(size = 256, seed = 7): THREE.DataTexture {
  const r = random(seed), waves: [number, number, number, number][] = [];
  for (let i = 0; i < 42; i++) {
    const k = 1 + Math.floor(Math.pow(r(), 1.6) * 15), a = r() * Math.PI * 2;
    waves.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), r() * Math.PI * 2, 1 / Math.pow(k, 1.15)]);
  }
  const data = new Uint8Array(size * size * 4), w = (Math.PI * 2) / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0;
    for (const [kx, ky, p, a] of waves) {
      const s = Math.cos((kx * x + ky * y) * w + p) * a;
      dx += s * kx; dy += s * ky;
    }
    const nx = -dx * 0.055, ny = -dy * 0.055, l = Math.hypot(nx, ny, 1), i = (y * size + x) * 4;
    data[i] = (nx / l) * 127 + 128; data[i + 1] = (ny / l) * 127 + 128; data[i + 2] = (1 / l) * 127 + 128; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** The flood surface. Only the stage changes; which cells are wet is decided per pixel. */
export class Water {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly u: Record<string, THREE.IUniform>;

  constructor(field: Field, shared: Shared, p: Palette) {
    const { grid } = field;
    const g = field.sheet((i) => grid.riverZ[i]!, { hand: (i) => grid.hand[i]!, fill: (i) => grid.fill[i]! });
    this.u = {
      ...shared, uShallow: v3(p.shallow), uDeep: v3(p.deep), uFoam: v3(p.foam), uGlint: v3(p.glint), uSky: v3(p.sky), uAlpha: { value: p.waterAlpha },
      uWaves: { value: waveNormals() }, uBands: { value: 0 }, uSwell: { value: 1 }, uLamp: { value: new THREE.Vector4() }, uLampC: { value: new THREE.Color(0, 0, 0) },
    };
    const m = new THREE.ShaderMaterial({
      transparent: true, polygonOffset: true, polygonOffsetFactor: -1, uniforms: this.u,
      vertexShader: `uniform float uStage,uLift; attribute float hand,fill; varying float vHand,vFill,vDist; varying vec3 vP;
        void main(){ vHand=hand; vFill=fill; vec3 p=position; p.y+=uStage*uLift; vP=p; vec4 m=modelViewMatrix*vec4(p,1.); vDist=-m.z; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `
        uniform float uStage,uTime,uAlpha,uBands,uRain,uSwell; uniform vec3 uShallow,uDeep,uFoam,uGlint,uSky,uSun,uLampC; uniform vec4 uLamp; uniform sampler2D uWaves;
        varying float vHand,vFill,vDist; varying vec3 vP; ${HAZE}
        vec2 wave(vec2 p,float s,vec2 v){ return texture2D(uWaves,p/s+v*uTime).xy*2.-1.; }
        float hash(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
        vec2 drops(vec2 p){ // one expanding ring per 3 m cell
          vec2 c=floor(p/3.), o=vec2(0.);
          for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){ vec2 q=c+vec2(i,j); float h=hash(q), t=fract(uTime*(.7+h*.5)+h*7.);
            vec2 d=p-(q+vec2(hash(q+3.),hash(q+9.)))*3.; float r=length(d); o+=normalize(d+1e-4)*sin((r-t*2.2)*9.)*smoothstep(.45,0.,abs(r-t*2.2))*(1.-t); }
          return o; }
        void main(){
          float d=uStage-vHand, e=uStage-vFill; if(min(d,e)<=0.) discard;
          float edge=min(d,e*1.5), far=smoothstep(300.,5000.,vDist);
          vec2 p=vP.xz;
          vec2 n=wave(p,620.,vec2(.004,.002))*mix(.35,.9,far)+wave(p.yx,170.,vec2(-.008,.011))*mix(.6,.35,far);
          n+=wave(p,41.,vec2(.03,-.022))*(1.-far)*.8;
          if(vDist<260.) n+=wave(p.yx,11.,vec2(-.07,.06))*.55*(1.-vDist/260.);
          if(uRain>.01 && vDist<160.) n+=drops(p)*uRain*(1.-vDist/160.)*.8;
          vec3 N=normalize(vec3(n.x*.22*uSwell,1.,n.y*.22*uSwell)), V=normalize(cameraPosition-vP);
          float t=clamp(d/4.,0.,1.);
          vec3 c=mix(uShallow,uDeep,sqrt(t));
          if(uBands>.5) c=d<.5?mix(uShallow,vec3(1.),.45):d<1.?uShallow:d<2.?mix(uShallow,uDeep,.55):uDeep;
          float f=pow(1.-max(dot(N,V),0.),4.);
          c=mix(c,mix(uSky,uGlint,.35),f*.62*(1.-uBands*.7));
          float up=N.x*.8+N.z*.6; c+=uGlint*up*mix(.10,.34,far)*.5*uSwell*(1.-uBands*.8);
          float s=pow(max(dot(reflect(-uSun,N),V),0.),mix(90.,28.,far)); c+=uGlint*s*.55*(1.-uBands);
          float shore=1.-smoothstep(0.,mix(.16,.32,far),edge+n.x*.05);
          float lace=smoothstep(.1,.75,wave(p,27.,vec2(.018,.013)).x+1.05-edge*3.6)*(1.-far);
          c=mix(c,uFoam,max(shore*.5,lace*.30*step(edge,.55)));
          if(uLamp.w>0.){ float l=1.-smoothstep(uLamp.w*.72,uLamp.w,distance(p,uLamp.xz)); c+=uLampC*l*(.42+.9*max(0.,N.x*2.4+N.z*1.6)); } // a searchlight on the water
          gl_FragColor=vec4(c,mix(uAlpha*.72,uAlpha,smoothstep(0.,1.6,d)));
          #include <colorspace_fragment>
          gl_FragColor.rgb=haze(gl_FragColor.rgb,vDist);
        }`,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.renderOrder = 2;
  }
  palette(p: Palette) {
    for (const [k, c] of [["uShallow", p.shallow], ["uDeep", p.deep], ["uFoam", p.foam], ["uGlint", p.glint], ["uSky", p.sky]] as const) (this.u[k]!.value as THREE.Color).copy(c);
    this.u.uAlpha!.value = p.waterAlpha;
  }
}
