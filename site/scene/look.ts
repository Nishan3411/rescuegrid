import * as THREE from "three";
import { NIGHT, type Palette } from "@/twin/palette";

const c = (hex: string) => new THREE.Color(hex);
/** The colours of the pieces that are cut out of the city: the night of the app, a little lighter, for a model on a dark table. */
export const MODEL: Palette = {
  ...NIGHT, low: c("#3a4c4c"), mid: c("#5a6656"), high: c("#7d7c62"), photo: 0.6, line: c("#9fb4a4"),
  shallow: c("#3fa6cf"), deep: c("#0b4266"), foam: c("#d6f1fb"), glint: c("#ffe2c4"), waterAlpha: 0.93,
  roof: c("#d7dcd8"), wall: c("#87969b"), tree: c("#4a6b52"), hemiSky: c("#c8dfea"), hemiGround: c("#3b4744"), hemi: 1.7, sun: c("#ffe0bd"), sunPower: 2.5,
};
export const EARTH = { soil: "#7a5f45", rock: "#2b2a2c", edge: "#c9bd9a", shallow: MODEL.shallow, deep: MODEL.deep };

/** The satellite picture, loaded once for all pieces. */
let photo: Promise<HTMLImageElement> | undefined;
export const satellite = (base: string) => (photo ??= new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `${base}/satellite.webp`; }));

/** Part of the satellite picture as a texture. Fractions of its width and height, from the lower left. */
export function sheet(image: HTMLImageElement, x: number, y: number, w: number, h: number): THREE.CanvasTexture {
  const cv = document.createElement("canvas"), sw = image.width * w, sh = image.height * h;
  cv.width = Math.min(2048, Math.round(sw));
  cv.height = Math.round((cv.width * sh) / sw);
  cv.getContext("2d")!.drawImage(image, image.width * x, image.height * (1 - y - h), sw, sh, 0, 0, cv.width, cv.height);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
export const lamps = (scene: THREE.Scene, p: Palette) => {
  const hemi = new THREE.HemisphereLight(p.hemiSky, p.hemiGround, p.hemi), sun = new THREE.DirectionalLight(p.sun, p.sunPower);
  sun.castShadow = true;
  scene.add(hemi, sun, sun.target);
  return { hemi, sun };
};
/** Points the sun at a piece, with shadows over all of it. */
export function shine(sun: THREE.DirectionalLight, way: THREE.Vector3, middle: THREE.Vector3, reach: number, texels: number) {
  const q = sun.shadow.camera;
  q.left = q.bottom = -reach; q.right = q.top = reach; q.near = reach * 0.2; q.far = reach * 5;
  q.updateProjectionMatrix();
  sun.shadow.mapSize.setScalar(texels);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = (reach / texels) * 1.4;
  sun.target.position.copy(middle);
  sun.position.copy(middle).addScaledVector(way, reach * 2.6);
}
