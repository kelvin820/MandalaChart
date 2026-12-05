import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/**
 * Tilt-shift: a gaussian blur that is zero across a horizontal focus band and
 * grows toward the top and bottom, so the islands read as a miniature diorama.
 * Run twice, once horizontally and once vertically.
 */
const tiltShift = {
  uniforms: {
    tDiffuse: { value: null },
    direction: { value: new THREE.Vector2(1, 0) },
    texel: { value: new THREE.Vector2() },
    focus: { value: 0.56 },
    band: { value: 0.2 },
    amount: { value: 2.6 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 direction;
    uniform vec2 texel;
    uniform float focus;
    uniform float band;
    uniform float amount;
    varying vec2 vUv;
    void main() {
      float away = max(0.0, abs(vUv.y - focus) - band);
      float spread = smoothstep(0.0, 0.32, away) * amount;
      vec4 sum = texture2D(tDiffuse, vUv) * 0.227;
      vec2 step = direction * texel * spread;
      sum += texture2D(tDiffuse, vUv + step * 1.38) * 0.316;
      sum += texture2D(tDiffuse, vUv - step * 1.38) * 0.316;
      sum += texture2D(tDiffuse, vUv + step * 3.23) * 0.07;
      sum += texture2D(tDiffuse, vUv - step * 3.23) * 0.07;
      gl_FragColor = sum;
    }`,
};

/** Gentle colour grade: lift saturation and contrast a touch, warm the light, and darken the corners. */
const grade = {
  uniforms: {
    tDiffuse: { value: null },
    saturation: { value: 1.12 },
    contrast: { value: 1.05 },
    tint: { value: new THREE.Color(1, 1, 1) },
    vignette: { value: 0.32 },
    aspect: { value: 1 },
  },
  vertexShader: tiltShift.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float saturation;
    uniform float contrast;
    uniform vec3 tint;
    uniform float vignette;
    uniform float aspect;
    varying vec2 vUv;
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb = mix(vec3(luma), color.rgb, saturation);
      color.rgb = (color.rgb - 0.18) * contrast + 0.18;
      color.rgb = max(color.rgb, 0.0) * tint;
      vec2 centered = (vUv - 0.5) * vec2(aspect, 1.0);
      float edge = smoothstep(0.35, 1.05, length(centered));
      color.rgb *= 1.0 - vignette * edge;
      gl_FragColor = color;
    }`,
};

const grades = {
  dawn: [1.1, [1.03, 0.99, 0.98], 0.26],
  day: [1.14, [1.0, 1.0, 0.99], 0.22],
  dusk: [1.16, [1.05, 0.97, 0.96], 0.32],
  night: [1.08, [0.96, 0.99, 1.06], 0.42],
};

/**
 * Colour conversion only. Tone mapping already happened per material while the
 * scene was drawn (see below), so water and glows that opt out of it keep their colours.
 */
class ColorOutputPass extends OutputPass {
  render(renderer, ...rest) {
    const toneMapping = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    super.render(renderer, ...rest);
    renderer.toneMapping = toneMapping;
  }
}

export function makePost(renderer, scene, camera) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, target);
  // three.js tone-maps materials only when drawing to the screen or an XR target.
  // Flagging the composer's buffers keeps each material's own toneMapped setting.
  for (const buffer of [composer.renderTarget1, composer.renderTarget2]) {
    buffer.isXRRenderTarget = true;
    buffer.texture.colorSpace = THREE.LinearSRGBColorSpace;
  }
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.55, 0.82);
  composer.addPass(bloom);
  const blurX = new ShaderPass(tiltShift);
  const blurY = new ShaderPass(tiltShift);
  blurY.uniforms.direction.value.set(0, 1);
  composer.addPass(blurX);
  composer.addPass(blurY);
  const look = new ShaderPass(grade);
  composer.addPass(look);
  composer.addPass(new ColorOutputPass());

  return {
    render() {
      composer.render();
    },
    setSize(width, height, ratio) {
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
      const texel = [1 / (width * ratio), 1 / (height * ratio)];
      blurX.uniforms.texel.value.set(...texel);
      blurY.uniforms.texel.value.set(...texel);
      look.uniforms.aspect.value = width / height;
    },
    setTime(time) {
      const [saturation, tint, vignette] = grades[time] ?? grades.night;
      look.uniforms.saturation.value = saturation;
      look.uniforms.tint.value.setRGB(...tint);
      look.uniforms.vignette.value = vignette;
      bloom.strength = time === "night" ? 0.78 : time === "dusk" ? 0.55 : 0.32;
      bloom.threshold = time === "night" ? 0.62 : 0.86;
    },
    /** Less blur when the camera is close in, so a focused island stays sharp. */
    setFocusDepth(distance) {
      const amount = THREE.MathUtils.clamp((distance - 9) / 14, 0.35, 1) * 2.6;
      blurX.uniforms.amount.value = blurY.uniforms.amount.value = amount;
    },
    dispose() {
      composer.dispose();
      bloom.dispose();
      target.dispose();
    },
  };
}
