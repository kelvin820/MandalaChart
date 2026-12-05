import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { gold, makeHero, sharedResources } from "./models.js";
import { islandResources, makeTimberIslands } from "./timber-islands.js";
import { makePost } from "./post.js";

const islandView = { eye: [11.5, 12.5, 15.2], target: -0.38 };
const heroView = { eye: [7.9, 7, 11.6], target: 1.08 };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const times = {
  dawn: [0xffdcbb, 0xd9dff2, 2.75, 1.16, 0x98a9c2, 0.42, [-7, 6, 5]],
  day: [0xfff0cf, 0xbae4ed, 3.3, 1.48, 0x92bfc9, 0.1, [-5, 12, 5]],
  dusk: [0xffae72, 0xb4a8d5, 3.55, 0.93, 0x8f7088, 0.7, [8, 4, 3]],
  night: [0xb1caf9, 0x91a8cc, 2.45, 0.69, 0x181d36, 1, [-7, 8, 4]],
};

function haloTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(48, 48, 0, 48, 48, 48);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.35, "rgba(255,255,255,.5)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 96, 96);
  return new THREE.CanvasTexture(canvas);
}

function atmosphere(scene, map) {
  const geometry = new THREE.BufferGeometry();
  const points = [];
  for (let i = 0; i < 270; i++) {
    const angle = i * 2.39996;
    const radius = 5 + ((i * 17) % 111) / 7;
    points.push(
      Math.cos(angle) * radius,
      ((i * 43) % 101) / 10 - 4,
      Math.sin(angle) * radius,
    );
  }
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(points, 3),
  );
  const dust = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      color: 0xffdfac,
      size: 0.11,
      map,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  scene.add(dust);
  return dust;
}

function disposeObjects(group) {
  const resources = new Set();
  group.traverse((object) => {
    if (object.isInstancedMesh) object.dispose();
    if (object.geometry) resources.add(object.geometry);
    if (object.material) resources.add(object.material);
  });
  resources.forEach((resource) => {
    if (!sharedResources.has(resource) && !islandResources.has(resource))
      resource.dispose();
  });
}

export function mountStage(
  canvas,
  { pillars, onPillar, onUnavailable, onDelivery, onLabels, onHover, onCheer, onSound, lowPower = false } = {},
) {
  const hero = !pillars;
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  if (!gl) return null;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    alpha: true,
    antialias: true,
  });
  // Battery saving: 1x resolution, no shadows, at most 30 frames a second.
  let saving = lowPower;
  const pixelRatio = () => (saving ? 1 : Math.min(devicePixelRatio, 1.5));
  renderer.setPixelRatio(pixelRatio());
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.42;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x171f3a, 0.034);
  const ambient = new THREE.HemisphereLight(0xc8d8ff, 0x2c2542, 1.85);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xffd5a0, 3.25);
  key.position.set(-6, 9, 4);
  key.castShadow = !saving;
  key.shadow.mapSize.set(saving ? 1024 : 2048, saving ? 1024 : 2048);
  key.shadow.radius = 3;
  Object.assign(key.shadow.camera, {
    left: -7,
    right: 7,
    top: 7,
    bottom: -7,
    far: 30,
  });
  key.shadow.normalBias = 0.025;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x789cff, 2.8);
  rim.position.set(3, 5, -7);
  scene.add(rim);
  const halo = haloTexture();
  const dust = atmosphere(scene, halo);

  function mist(color, opacity, width, height) {
    const material = new THREE.SpriteMaterial({
      color,
      map: halo,
      opacity,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(width, height, 1);
    return sprite;
  }
  if (hero) {
    const horizon = mist(gold, 0.22, 10.5, 5.1);
    horizon.position.set(-6, 2.9, -4);
    scene.add(horizon);
  }

  const camera = new THREE.PerspectiveCamera(hero ? 42 : 40, 1, 0.1, 75);
  const controls = hero ? null : new OrbitControls(camera, canvas);
  if (controls) {
    controls.enablePan = false;
    controls.minDistance = 8;
    controls.maxDistance = 29;
    controls.minPolarAngle = 0.04;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotateSpeed = 0.62;
  }

  // Bloom, ambient occlusion, tilt-shift and grading for the island; skipped in battery saving.
  const post = hero ? null : makePost(renderer, scene, camera);
  let shake = 0;
  const cheerPoint = new THREE.Vector3();
  const events = {
    cheer(point, text) {
      shake = Math.max(shake, 0.35);
      const p = cheerPoint.copy(point).project(camera);
      onCheer?.((p.x + 1) * 50, (1 - p.y) * 50, text);
    },
    sound(name, value) {
      onSound?.(name, value);
    },
    complete(point) {
      shake = Math.max(shake, 0.7);
      const p = cheerPoint.copy(point).project(camera);
      onCheer?.((p.x + 1) * 50, (1 - p.y) * 50, "🏠 完工！", "big");
      onSound?.("complete");
    },
  };
  const model = hero
    ? makeHero(mist)
    : makeTimberIslands(pillars, mist, onDelivery, events);
  scene.add(model.root);
  model.highlight?.(0);
  let auto = !reducedMotion.matches;
  let frame = 0;
  let shown = false;
  let disposed = false;
  const start = performance.now();
  let last = start;
  let drawn = 0;
  let timeOfDay = "night";
  let night = 1;
  let focus;

  function applyLighting() {
    if (!hero) {
      const [sun, sky, direct, diffuse, fog, lamps, direction] = times[timeOfDay];
      key.color.setHex(sun);
      ambient.color.setHex(sky);
      key.intensity = direct;
      ambient.intensity = diffuse;
      rim.intensity = 0.52;
      scene.fog.color.setHex(fog);
      scene.fog.density = 0.025;
      dust.material.opacity = timeOfDay === "night" ? 0.62 : timeOfDay === "dusk" ? 0.32 : 0.12;
      night = lamps;
      model.setTime?.(timeOfDay);
      post?.setTime(timeOfDay);
      key.position.set(...direction);
    }
  }

  function setView() {
    const view = hero ? heroView : islandView;
    camera.position.set(...view.eye);
    if (controls) {
      controls.target.set(0, view.target, 0);
      controls.update();
    } else camera.lookAt(0, view.target, 0);
  }

  function requestRender() {
    if (shown && !document.hidden && !disposed && !frame) frame = requestAnimationFrame(render);
  }
  const visibility = () => requestRender();
  document.addEventListener("visibilitychange", visibility);

  function render(now) {
    frame = 0;
    if (!shown || disposed || document.hidden) return;
    if (saving && now - drawn < 32) {
      requestRender();
      return;
    }
    drawn = now;
    const elapsed = (now - start) / 1000;
    const motion = !reducedMotion.matches;
    const delta = Math.min(0.06, (now - last) / 1000);
    last = now;
    for (const object of model.pieces) {
      const { delay, height } = object.userData;
      const t = motion
        ? THREE.MathUtils.clamp((elapsed - delay) / 1.6, 0, 1)
        : 1;
      const rise = 1 - Math.pow(1 - t, 3);
      object.visible = rise > 0.01;
      object.scale.y = Math.max(0.005, rise);
      object.position.y = height - (1 - rise) * 0.58;
    }
    if (hero && motion) model.root.rotation.y += delta * 0.14;
    if (motion) {
      // Fireflies: a slow swirl with a gentle rise and fall.
      dust.rotation.y += delta * 0.025;
      dust.position.y = Math.sin(elapsed * 0.35) * 0.18;
    }
    model.tick?.(now / 1000, delta, night, motion);
    if (controls) {
      if (focus) {
        const blend = motion ? 1 - Math.exp(-delta * (focus.speed ?? 8)) : 1;
        camera.position.lerp(focus.eye, blend);
        controls.target.lerp(focus.target, blend);
        if (
          camera.position.distanceToSquared(focus.eye) < 0.0004 &&
          controls.target.distanceToSquared(focus.target) < 0.0001
        )
          focus = undefined;
      }
      controls.autoRotate = auto && motion && !focus;
      controls.update(delta);
      post?.setFocusDepth(camera.position.distanceTo(controls.target));
    }
    if (shake > 0 && motion) {
      const offset = shakeOffset.set(Math.sin(now * 0.09), Math.cos(now * 0.11), Math.sin(now * 0.07)).multiplyScalar(shake * 0.07);
      camera.position.add(offset);
      draw();
      camera.position.sub(offset);
      shake = Math.max(0, shake - delta * 1.6);
    } else draw();
    if (model.labelPoints && onLabels) {
      onLabels(
        model.labelPoints.map((points) =>
          points.map((point) => {
            const p = projectedLabel.copy(point).project(camera);
            return [(p.x + 1) * 50, (1 - p.y) * 50, p.z >= -1 && p.z <= 1];
          }),
        ),
      );
    }
    if (motion) requestRender();
  }

  const projectedLabel = new THREE.Vector3();
  const shakeOffset = new THREE.Vector3();
  function draw() {
    if (post && !saving) post.render();
    else renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.zoom = Math.min(1, camera.aspect / (hero ? 0.96 : 1.1));
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    post?.setSize(width, height, pixelRatio());
    requestRender();
  }

  const resizeObserver = new ResizeObserver(resize);
  const intersection = new IntersectionObserver(([entry]) => {
    shown = entry.isIntersecting;
    requestRender();
  });
  resizeObserver.observe(canvas);
  intersection.observe(canvas);
  controls?.addEventListener("change", requestRender);
  controls?.addEventListener("start", () => {
    focus = undefined;
  });
  reducedMotion.addEventListener("change", requestRender);

  let pointer;
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line.threshold = 0.1;
  function down(event) {
    pointer =
      event.isPrimary && event.button === 0
        ? [event.clientX, event.clientY]
        : null;
  }
  function hitPillar(event) {
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(
      new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
      ),
      camera,
    );
    const hits = model.pickables
      ? raycaster.intersectObjects(model.pickables)
      : raycaster.intersectObject(model.root);
    for (const hit of hits) {
      for (let object = hit.object; object; object = object.parent) {
        if (object.visible && Number.isInteger(object.userData.pillar)) {
          return object.userData.pillar;
        }
      }
    }
    return -1;
  }
  function up(event) {
    if (
      !pointer ||
      Math.hypot(event.clientX - pointer[0], event.clientY - pointer[1]) > 6
    )
      return;
    const index = hitPillar(event);
    if (index >= 0) onPillar(index);
  }
  function hover(event) {
    if (!event.buttons && event.pointerType !== "touch") {
      onHover?.(hitPillar(event));
    }
  }
  function leave() {
    onHover?.(-1);
  }
  function lost(event) {
    event.preventDefault();
    dispose();
    onUnavailable?.();
  }
  if (onPillar) {
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointermove", hover);
    canvas.addEventListener("pointerleave", leave);
  }
  canvas.addEventListener("webglcontextlost", lost);

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    intersection.disconnect();
    reducedMotion.removeEventListener("change", requestRender);
    document.removeEventListener("visibilitychange", visibility);
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointerup", up);
    canvas.removeEventListener("pointermove", hover);
    canvas.removeEventListener("pointerleave", leave);
    canvas.removeEventListener("webglcontextlost", lost);
    controls?.dispose();
    model?.dispose?.();
    post?.dispose();
    disposeObjects(scene);
    halo.dispose();
    key.shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  applyLighting();
  setView();
  // Opening shot: swoop down from above the clouds to the overview.
  if (controls && !reducedMotion.matches) {
    focus = {
      eye: camera.position.clone(),
      target: controls.target.clone(),
      speed: 1.35,
    };
    camera.position.set(-5, 26.5, 11);
    controls.update();
  }
  resize();
  return {
    dispose,
    capture(paint) {
      draw();
      paint();
    },
    refreshProgress(change) {
      model.refresh?.(change);
      requestRender();
    },
    setTime(value) {
      if (!Object.hasOwn(times, value)) return;
      timeOfDay = value;
      applyLighting();
      requestRender();
    },
    focusIsland(index) {
      if (!controls) return;
      const view = islandView;
      const point = model.centers[index];
      const target = point
        ? point.clone().multiplyScalar(0.53).setY(0.18)
        : new THREE.Vector3(0, view.target, 0);
      const eye = point
        ? target.clone().add(new THREE.Vector3(6.8, 7.8, 8.5))
        : new THREE.Vector3(...view.eye);
      focus = { eye, target };
      requestRender();
    },
    setLowPower(value) {
      saving = !!value;
      key.castShadow = !saving;
      const size = saving ? 1024 : 2048;
      if (key.shadow.mapSize.x !== size) {
        key.shadow.mapSize.set(size, size);
        key.shadow.map?.dispose();
        key.shadow.map = null;
      }
      renderer.setPixelRatio(pixelRatio());
      resize();
      requestRender();
    },
    setAuto(value) {
      auto = value;
      requestRender();
    },
    /** Plays the weekly night raid; `onStep` hears 0–4 for each act and 5 when it ends. */
    playRaid(raid, onStep) {
      focus = { eye: new THREE.Vector3(...islandView.eye).multiplyScalar(1.12), target: new THREE.Vector3(0, islandView.target, 0) };
      model.playRaid?.(raid, onStep, reducedMotion.matches);
      if (reducedMotion.matches) model.tick?.(performance.now() / 1000, 0.02, night, false);
      requestRender();
    },
    select(index) {
      model.highlight?.(index);
      requestRender();
    },
  };
}
