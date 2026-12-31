import * as THREE from "three";
import { Field, random, sharedUniforms } from "../twin/field";
import { Water } from "../twin/ground";
import { Drone, boat, person, studio } from "../twin/models";
import { NIGHT } from "../twin/palette";
import { Rain } from "../twin/sky";
import { ease, stage } from "../twin/stage";

export interface Night {
  /** The light follows the pointer. -1 to 1 from left to right and from far to near, or null when it left. */
  pointer(at: [number, number] | null): void;
  /** 0 to 1: how far the light has come to the person on the roof. */
  near(k: number): void;
  dispose(): void;
}
const { damp, lerp } = THREE.MathUtils, HAZY = new THREE.Color("#10222c"), CX = 180, CZ = 190;

/**
 * The picture beside the sign-in form: a drone searches a flooded street at night. It is made from the models
 * of the app and shows no real place and no recorded event.
 */
export async function night(canvas: HTMLCanvasElement, o: { still: boolean; onLost(): void }): Promise<Night> {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, 0.3, 400), shared = sharedUniforms(1), rnd = random(19);
  const world = stage(canvas, { onLost: o.onLost, frame: (dt, clock) => frame(dt, clock), size: (w, h) => { camera.aspect = w / h; camera.fov = w / h > 1.35 ? 30 : 38; camera.updateProjectionMatrix(); } });
  scene.background = HAZY;
  scene.fog = new THREE.Fog(HAZY, 26, 130);
  scene.environment = world.keep(studio(world.renderer));
  scene.environmentIntensity = 0.22;
  shared.uFog.value.copy(HAZY).convertLinearToSRGB();
  shared.uFogRange.value.set(26, 130);
  shared.uStage.value = 6;
  shared.uRain.value = 0.7;
  shared.uSun.value.set(-0.35, 0.3, -0.9).normalize();

  // Deep water everywhere, from the same surface that the map uses.
  const n = 32, flat = (v: number) => new Float32Array(n * n).fill(v), field = new Field({ width: 384, height: 384, rows: n, cols: n, cell: 12 }, { ground: flat(-6), hand: flat(0), fill: flat(0), riverZ: flat(-6) }, 1);
  const water = new Water(field, shared, { ...NIGHT, shallow: new THREE.Color("#0e2f3e"), deep: new THREE.Color("#04121a"), sky: new THREE.Color("#122a36"), glint: new THREE.Color("#3d6577"), waterAlpha: 1 });
  water.u.uSwell!.value = 1.5;
  world.keep(water.u.uWaves!.value as THREE.Texture);
  const lamp = water.u.uLamp!.value as THREE.Vector4, lampC = water.u.uLampC!.value as THREE.Color;
  scene.add(water.mesh, new THREE.HemisphereLight("#7fa6b8", "#0a141a", 0.55));
  const moon = new THREE.DirectionalLight("#a9cfe2", 0.7);
  moon.position.set(-40, 30, -60);
  scene.add(moon);

  // Houses that stand in the water up to the first floor.
  const wall = new THREE.MeshLambertMaterial({ color: "#5b6c74" }), roof = new THREE.MeshLambertMaterial({ color: "#7c8d94" }), lit = new THREE.MeshBasicMaterial({ color: "#ffb765" }), dark = new THREE.MeshLambertMaterial({ color: "#0c161c" }), unit = new THREE.BoxGeometry(1, 1, 1);
  const block = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number) => { const b = new THREE.Mesh(unit, m); b.position.set(CX + x, y, CZ + z); b.scale.set(w, h, d); scene.add(b); return b; };
  const house = (x: number, z: number, w: number, d: number, h: number) => {
    block(wall, x, h / 2 - 1, z, w, h + 2, d);
    for (const [px, pz, pw, pd] of [[0, d / 2, w + 0.2, 0.2], [0, -d / 2, w + 0.2, 0.2], [w / 2, 0, 0.2, d], [-w / 2, 0, 0.2, d]] as const) block(roof, x + px, h + 0.3, z + pz, pw, 0.6, pd);
    for (let k = 0; k < Math.floor(w / 2.1); k++) for (let r = 0; r < Math.floor((h - 0.6) / 2.6); r++) block(rnd() < 0.09 ? lit : dark, x - w / 2 + 1.2 + k * 2.1, h - 1.5 - r * 2.6, z + d / 2 + 0.02, 1, 1.25, 0.08);
  };
  const goal = new THREE.Vector3(CX + 5.4, 2.6, CZ - 17);
  house(5.6, -18.6, 7.4, 6, 2.6);
  for (const [x, z, w, d, h] of [[-13, -30, 9, 8, 5.6], [-1.5, -39, 8, 8, 4], [16.5, -29, 8, 9, 6.4], [9, -48, 11, 8, 8], [-26, -44, 12, 9, 8.4], [-11, -58, 13, 9, 6], [28, -47, 12, 10, 5.4], [1, -74, 16, 10, 9.4], [-34, -76, 16, 12, 7], [24, -80, 18, 12, 11], [44, -66, 14, 12, 8], [-52, -62, 14, 12, 6]] as const) house(x, z, w, d, h);
  // Power poles, one of them leaning.
  for (const [x, z, r] of [[-5.6, -21, 0.09], [-7.4, -38, -0.02], [-9.4, -56, 0.03]] as const) { block(dark, x, 3, z, 0.22, 9, 0.22).rotation.z = r; block(dark, x - r * 7, 6.7, z, 2.2, 0.14, 0.14).rotation.z = r; }
  person(scene, goal.x - 0.6, goal.y, goal.z, "#ffcf5c", true);
  person(scene, goal.x + 0.5, goal.y, goal.z - 0.6, "#9fc6d8");
  const crew = boat();
  crew.scale.setScalar(0.95);
  scene.add(crew);

  const drone = new Drone(), eye = new THREE.Vector3(), aim = new THREE.Vector3(CX - 3, 0, CZ - 10), want = aim.clone(), spot = new THREE.SpotLight("#fff3dc", 0, 70, 0.23, 0.5, 1.6);
  drone.group.scale.setScalar(3.1);
  drone.look(62);
  scene.add(drone.group, spot, spot.target);
  const beam = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 48, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uOn: { value: 0 } },
    vertexShader: "varying float vZ,vR; void main(){ vZ=position.z; vec4 m=modelViewMatrix*vec4(position,1.); vR=abs(dot(normalize(normalMatrix*normal),normalize(m.xyz))); gl_Position=projectionMatrix*m; }",
    fragmentShader: "uniform float uOn; varying float vZ,vR; void main(){ gl_FragColor=vec4(1.,.93,.78,uOn*pow(vR,1.7)*(.05+.30*pow(1.-vZ,1.6))); }",
  }));
  beam.renderOrder = 8;
  beam.frustumCulled = false;
  const rain = new Rain(shared, 34, innerWidth < 760 ? 900 : 2200, "#c4dbe6");
  scene.add(beam, rain.mesh);

  let hand: [number, number] | null = null, close = 0, found = 0, age = o.still ? 9 : 0, sx = 0, sy = 0;
  const frame = (dt: number, clock: number): boolean => {
    age += dt;
    const t = o.still ? 2.4 : clock, come = ease(age / 1.7), on = ease((age - 1.1) / 0.7) * (age > 1.3 && age < 1.42 ? 0.35 : 1);
    shared.uTime.value = t;
    found = damp(found, close, 3.2, dt);
    sx = damp(sx, hand?.[0] ?? 0, 2.4, dt); sy = damp(sy, hand?.[1] ?? 0, 2.4, dt);
    if (hand) want.set(CX + hand[0] * 9, 0, CZ - 15 + hand[1] * 8); else want.set(CX - 2.6 + Math.sin(t * 0.33) * 5.2, 0, CZ - 12.5 + Math.sin(t * 0.47 + 1) * 4);
    want.lerp(goal, found);
    if (o.still) aim.copy(want); else aim.lerp(want, 1 - Math.exp(-dt * 2.6));
    drone.group.position.set(CX - 2.5 + (aim.x - CX) * 0.2 - (1 - come) * 9, 5.5 + Math.sin(t * 1.1) * 0.12 + (1 - come) * 4, CZ - 5.6 + (1 - come) * 3);
    drone.group.rotation.set(Math.sin(t * 0.9) * 0.03 - 0.05, Math.atan2(drone.group.position.x - aim.x, drone.group.position.z - aim.z) * 0.8, Math.sin(t * 1.3) * 0.03 - (1 - come) * 0.3);
    drone.update(dt, 1, t);
    drone.group.updateMatrixWorld();
    drone.lens.getWorldPosition(eye);
    spot.position.copy(eye);
    spot.target.position.copy(aim);
    spot.intensity = on * 760 * (1 - 0.6 * found);
    const far = eye.distanceTo(aim), r = Math.tan(spot.angle) * far;
    lamp.set(aim.x, 0, aim.z, Math.max(0.01, r * 1.1));
    lampC.setRGB(0.62, 0.58, 0.47).multiplyScalar(on * (1 - 0.8 * found));
    beam.position.copy(eye);
    beam.lookAt(aim);
    beam.scale.set(r, r, far);
    beam.material.uniforms.uOn!.value = on;
    crew.position.set(CX - 7.4 + Math.sin(t * 0.12) * 0.8 + found * 3.4, -0.12 + Math.sin(t * 1.4) * 0.05, CZ - 15.5 - found * 0.6);
    crew.rotation.set(Math.sin(t * 1.1) * 0.02, -1.15 - found * 0.2, Math.sin(t * 1.6) * 0.03);
    camera.position.set(CX + sx * 0.7 + Math.sin(t * 0.21) * 0.25, 3.5 - sy * 0.35, CZ + 7.5);
    camera.lookAt(CX + sx * 0.3 + 0.3, 3, CZ - 14);
    rain.follow(camera, 1);
    world.renderer.render(scene, camera);
    return !o.still;
  };
  await world.open(scene, camera);
  return {
    pointer(at) { if (!o.still) hand = at; },
    near(k) { close = Math.min(1, Math.max(0, k)); if (o.still) { found = close; frame(0, 0); } },
    dispose: () => world.dispose(),
  };
}
