import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Timer,
  WebGLRenderer,
} from 'three';

export interface CubeScene {
  dispose(): void;
}

/** P0 placeholder scene: a rotating cube (TECH_PLAN P0-5). */
export function createCubeScene(host: HTMLElement): CubeScene {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.domElement.className = 'scene-canvas';
  host.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(0x0b0d10);

  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 1.2, 5);
  camera.lookAt(0, 0, 0);

  scene.add(new AmbientLight(0xffffff, 0.4));
  const sun = new DirectionalLight(0xffe2b0, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);

  const geometry = new BoxGeometry(1.4, 1.4, 1.4);
  const material = new MeshStandardMaterial({ color: 0x3d7bff, roughness: 0.5, metalness: 0.1 });
  const cube = new Mesh(geometry, material);
  cube.position.y = -0.6;
  scene.add(cube);

  const resize = (): void => {
    const w = host.clientWidth || window.innerWidth;
    const h = host.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const timer = new Timer();
  renderer.setAnimationLoop((t) => {
    timer.update(t);
    const dt = timer.getDelta();
    cube.rotation.x += dt * 0.5;
    cube.rotation.y += dt * 0.8;
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', resize);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
