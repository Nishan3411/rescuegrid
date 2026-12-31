import * as THREE from "three";

interface Options {
  /** Draws one picture. Returns true while something still moves. */
  frame(dt: number, clock: number): boolean;
  size?(w: number, h: number): void;
  onLost?(): void;
  /** Size of the shadow map. */
  shadows?: number;
}
export interface Name { text: string; x: number; y: number; tone: string; show?: number }
export const ease = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * k * (k * (k * 6 - 15) + 10); };

/** What the smaller 3D pictures need: a renderer that lets the page show through, the right size, and no work out of sight or at rest. */
export function stage(canvas: HTMLCanvasElement, o: Options) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = !!o.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
  const junk: { dispose(): void }[] = [renderer];
  let ready = false, seen = false, dead = false, frame = 0, before = 0, clock = 0, ratio = Math.min(devicePixelRatio, 2), slow = 0, count = 0, awake = true;
  const draw = (dt: number) => { clock += dt; return o.frame(dt, clock); };
  const tick = (now: number) => {
    frame = 0;
    const real = (now - before) / 1000 || 0.016;
    before = now;
    if (real < 0.2 && real > 0.024) slow++;
    // Fewer pixels when a slow machine falls behind.
    if (++count >= 90) { if (slow > 40 && ratio > 1) { ratio = Math.max(1, ratio - 0.35); fit(); } slow = count = 0; }
    awake = draw(Math.min(0.05, real));
    if (awake) wake();
  };
  const wake = () => {
    if (frame || dead || !ready || !seen || document.hidden) return;
    if (!awake) before = performance.now() - 16;
    awake = true;
    frame = requestAnimationFrame(tick);
  };
  const fit = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
    renderer.setSize(w, h, false);
    o.size?.(w, h);
    if (ready) draw(0);
  };
  const size = new ResizeObserver(fit);
  const sight = new IntersectionObserver(([e]) => {
    seen = !!e?.isIntersecting;
    if (seen) { before = performance.now() - 16; wake(); } else { cancelAnimationFrame(frame); frame = 0; }
  }, { rootMargin: "60px" });
  const lost = (e: Event) => { e.preventDefault(); o.onLost?.(); };
  canvas.addEventListener("webglcontextlost", lost);
  document.addEventListener("visibilitychange", wake);
  return {
    renderer,
    keep: <T extends { dispose(): void }>(x: T): T => (junk.push(x), x),
    wake,
    /** Call once when the scene is built. Shaders are prepared without holding up the page. */
    async open(scene: THREE.Scene, camera: THREE.Camera) {
      junk.push({ dispose: () => scene.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); for (const q of [m.material].flat()) (q as THREE.Material | undefined)?.dispose(); }) });
      await renderer.compileAsync(scene, camera);
      if (dead) return;
      ready = true;
      fit();
      size.observe(canvas);
      sight.observe(canvas);
    },
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      sight.disconnect();
      document.removeEventListener("visibilitychange", wake);
      canvas.removeEventListener("webglcontextlost", lost);
      for (const x of junk.reverse()) x.dispose();
      renderer.forceContextLoss();
    },
  };
}

/** Puts a camera so far away that all points fit, with `pad` of the picture free on each side. */
export function fitTo(camera: THREE.PerspectiveCamera, target: THREE.Vector3, azimuth: number, above: number, points: THREE.Vector3[], pad = 0.06): number {
  const to = new THREE.Vector3(Math.sin(azimuth) * Math.cos(above), Math.sin(above), Math.cos(azimuth) * Math.cos(above)), right = new THREE.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth)), up = new THREE.Vector3().crossVectors(to, right), v = new THREE.Vector3();
  const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * (1 - pad * 2), th = tv * camera.aspect;
  let far = 0;
  for (const p of points) { v.subVectors(p, target); const toward = v.dot(to); far = Math.max(far, toward + Math.abs(v.dot(right)) / th, toward + Math.abs(v.dot(up)) / tv); }
  camera.position.copy(target).addScaledVector(to, far);
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
  camera.near = Math.max(0.5, far * 0.04);
  camera.far = far * 3;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return far;
}

/** Writes names into a fixed set of elements over the canvas. */
export function write(pool: HTMLCollection | undefined, list: Name[]) {
  if (!pool) return;
  for (let i = 0; i < pool.length; i++) {
    const e = pool[i] as HTMLElement, l = list[i];
    if (!l) { if (e.dataset.tone) e.dataset.tone = ""; continue; }
    if (e.dataset.tone !== l.tone) e.dataset.tone = l.tone;
    if (e.textContent !== l.text) e.textContent = l.text;
    e.style.opacity = String(l.show ?? 1);
    e.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`;
  }
}
