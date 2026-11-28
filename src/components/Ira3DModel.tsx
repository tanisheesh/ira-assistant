"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export interface Ira3DModelProps {
  variant?: "hero" | "sidebar" | "compact";
  status?: "online" | "paused" | "thinking" | "qr_ready" | "offline";
  statusLabel?: string;
  imageSrc?: string;
  hideCaption?: boolean;
  className?: string;
}

/**
 * Generates a smooth, sculpted 3D depth map directly from the generated Ira character image.
 * Foreground subject (face, hair, shoulders, knit sweater) extrudes outward in true 3D Z-space,
 * while the dark studio background stays cleanly recessed.
 */
function buildSculptedDepthTexture(img: HTMLImageElement): THREE.CanvasTexture {
  const size = 256;
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sctx = srcCanvas.getContext("2d")!;
  sctx.drawImage(img, 0, 0, size, size);
  const srcData = sctx.getImageData(0, 0, size, size).data;

  // Compute raw foreground mask + radial facial prominence map
  const rawCanvas = document.createElement("canvas");
  rawCanvas.width = size;
  rawCanvas.height = size;
  const rctx = rawCanvas.getContext("2d")!;
  const out = rctx.createImageData(size, size);

  // Sample background studio color from top-left corner
  const bgR = srcData[0];
  const bgG = srcData[1];
  const bgB = srcData[2];

  for (let y = 0; y < size; y++) {
    const ny = y / size; // 0 top .. 1 bottom
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = (y * size + x) * 4;
      const r = srcData[idx];
      const g = srcData[idx + 1];
      const b = srcData[idx + 2];

      // Distance from dark studio background
      const dr = r - bgR;
      const dg = g - bgG;
      const db = b - bgB;
      const bgDist = Math.sqrt(dr * dr + dg * dg + db * db) / 255;
      const fgMask = THREE.MathUtils.smoothstep(bgDist, 0.045, 0.22);

      // Luminance contribution (brighter skin/sweater highlights protrude slightly more)
      const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Facial center spherical dome (face around x=0.49, y=0.33)
      const fdx = (nx - 0.49) / 0.26;
      const fdy = (ny - 0.34) / 0.28;
      const faceDome = Math.max(0, 1 - (fdx * fdx + fdy * fdy));

      // Torso/shoulders gentle cylindrical relief (y > 0.55)
      const tdx = (nx - 0.5) / 0.42;
      const tdy = (ny - 0.82) / 0.36;
      const torsoDome = Math.max(0, 1 - (tdx * tdx + tdy * tdy));

      const depthVal =
        fgMask * (0.28 + 0.28 * luma + 0.34 * faceDome + 0.18 * torsoDome);
      const byte = Math.min(255, Math.max(0, Math.round(depthVal * 255)));

      out.data[idx] = byte;
      out.data[idx + 1] = byte;
      out.data[idx + 2] = byte;
      out.data[idx + 3] = 255;
    }
  }
  rctx.putImageData(out, 0, 0);

  // Smooth multi-pass blur so 3D geometry displacement is silky organic with zero jagged edges
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = size;
  blurCanvas.height = size;
  const bctx = blurCanvas.getContext("2d")!;
  bctx.filter = "blur(6px)";
  bctx.drawImage(rawCanvas, 0, 0);

  const tex = new THREE.CanvasTexture(blurCanvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const VERTEX_SHADER = `
  uniform sampler2D uDepthMap;
  uniform float uDepthScale;
  uniform float uBreath;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    vUv = uv;
    float d = texture2D(uDepthMap, uv).r;
    vDepth = d;
    vec3 displaced = position;
    displaced.z += d * uDepthScale + d * uBreath * 0.035;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  uniform sampler2D uColorMap;
  uniform sampler2D uDepthMap;
  uniform vec2 uLightPos;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform float uPaused;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    vec4 texel = texture2D(uColorMap, vUv);
    vec3 col = texel.rgb;

    // Compute real-time 3D surface normal from depth map gradients
    float eps = 0.006;
    float dL = texture2D(uDepthMap, vUv - vec2(eps, 0.0)).r;
    float dR = texture2D(uDepthMap, vUv + vec2(eps, 0.0)).r;
    float dD = texture2D(uDepthMap, vUv - vec2(0.0, eps)).r;
    float dU = texture2D(uDepthMap, vUv + vec2(0.0, eps)).r;
    vec3 normal = normalize(vec3((dL - dR) * 3.8, (dD - dU) * 3.8, 1.0));

    // Interactive studio key/rim specular light following cursor
    vec3 lightDir = normalize(vec3(uLightPos.x * 1.4, uLightPos.y * 1.2, 0.85));
    float diff = max(dot(normal, lightDir), 0.0);
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    vec3 halfDir = normalize(lightDir + viewDir);
    float spec = pow(max(dot(normal, halfDir), 0.0), 28.0);

    // Edge rim light along sculpted character silhouette
    float rim = pow(1.0 - max(normal.z, 0.0), 2.2) * smoothstep(0.08, 0.35, vDepth);

    col *= (0.93 + 0.14 * diff);
    col += uRimColor * (rim * uRimStrength + spec * 0.09 * smoothstep(0.15, 0.5, vDepth));

    // Calm desaturated tone when paused
    if (uPaused > 0.01) {
      float gray = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(gray) * 0.72, uPaused * 0.65);
    }

    // Subtle dark edge vignette so studio backdrop melts into UI
    vec2 centered = vUv - 0.5;
    float vig = smoothstep(0.76, 0.32, length(centered));
    col *= mix(0.84, 1.0, vig);

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Interactive Three.js WebGL 3D Sculpted Model of the Generated Ira Character.
 * Converts `/ira-hero.png` and `/ira-companion.png` into a real 128x144 vertex 3D depth-displaced
 * WebGL mesh with dynamic GLSL rim lighting, floating ambient particles, mouse tracking & drag orbit.
 */
export function Ira3DModel({
  variant = "hero",
  status = "online",
  statusLabel,
  imageSrc,
  hideCaption = false,
  className = "",
}: Ira3DModelProps) {
  const resolvedImg =
    imageSrc || (variant === "hero" ? "/ira-hero.png" : "/ira-companion.png");
  const mountRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const [webglReady, setWebglReady] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let colorTex: THREE.Texture | null = null;
    let depthTex: THREE.CanvasTexture | null = null;
    let meshGeo: THREE.PlaneGeometry | null = null;
    let shaderMat: THREE.ShaderMaterial | null = null;
    let particleGeo: THREE.BufferGeometry | null = null;
    let particleMat: THREE.PointsMaterial | null = null;

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = resolvedImg;

    const cleanupListeners: Array<() => void> = [];

    img.onload = () => {
      if (disposed || !container) return;

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: "high-performance",
        });
      } catch {
        return;
      }

      const w = container.clientWidth || 320;
      const h = container.clientHeight || 360;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.style.display = "block";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";

      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 20);
      camera.position.set(0, 0, 3.6);

      colorTex = new THREE.Texture(img);
      colorTex.colorSpace = THREE.SRGBColorSpace;
      colorTex.minFilter = THREE.LinearFilter;
      colorTex.magFilter = THREE.LinearFilter;
      colorTex.needsUpdate = true;

      depthTex = buildSculptedDepthTexture(img);

      // Compute cover-fit plane geometry preserving exact image aspect ratio
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const planeHeight = 2.02;
      const planeWidth = planeHeight * imgAspect;

      meshGeo = new THREE.PlaneGeometry(planeWidth, planeHeight, 128, 144);
      shaderMat = new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        uniforms: {
          uColorMap: { value: colorTex },
          uDepthMap: { value: depthTex },
          uDepthScale: { value: variant === "hero" ? 0.44 : 0.36 },
          uBreath: { value: 0 },
          uLightPos: { value: new THREE.Vector2(0.3, 0.35) },
          uRimColor: { value: new THREE.Color(0xe8925a) },
          uRimStrength: { value: 0.42 },
          uPaused: { value: 0 },
        },
      });

      const root = new THREE.Group();
      scene.add(root);

      const mesh = new THREE.Mesh(meshGeo, shaderMat);
      mesh.position.z = -0.14;
      root.add(mesh);

      // Subtle floating 3D warm studio dust motes around the 3D bust
      const pCount = variant === "hero" ? 32 : 16;
      const pPositions = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        pPositions[i * 3] = (Math.random() - 0.5) * 2.4;
        pPositions[i * 3 + 1] = (Math.random() - 0.5) * 2.4;
        pPositions[i * 3 + 2] = 0.15 + Math.random() * 0.7;
      }
      particleGeo = new THREE.BufferGeometry();
      particleGeo.setAttribute(
        "position",
        new THREE.BufferAttribute(pPositions, 3)
      );
      particleMat = new THREE.PointsMaterial({
        color: 0xe8925a,
        size: variant === "hero" ? 0.022 : 0.028,
        transparent: true,
        opacity: 0.35,
      });
      const particles = new THREE.Points(particleGeo, particleMat);
      scene.add(particles);

      const fitCameraToContainer = (cw: number, ch: number) => {
        if (!renderer) return;
        const containerAspect = cw / Math.max(1, ch);
        camera.aspect = containerAspect;
        // Scale plane cleanly to cover container without letterboxing
        const scale =
          containerAspect > imgAspect
            ? (containerAspect / imgAspect) * 1.04
            : 1.04;
        root.scale.set(scale, scale, 1);
        camera.updateProjectionMatrix();
        renderer.setSize(cw, ch);
      };

      fitCameraToContainer(w, h);

      // Interactive pointer look + drag 3D orbit
      const pointer = { x: 0, y: 0 };
      const drag = { active: false, startX: 0, startY: 0, rx: 0, ry: 0 };

      const onPointerMove = (e: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        const nx =
          (e.clientX - (rect.left + rect.width / 2)) /
          Math.max(180, window.innerWidth * 0.45);
        const ny =
          (e.clientY - (rect.top + rect.height / 2)) /
          Math.max(180, window.innerHeight * 0.45);
        pointer.x = THREE.MathUtils.clamp(nx, -1, 1);
        pointer.y = THREE.MathUtils.clamp(ny, -1, 1);

        if (drag.active) {
          drag.ry = THREE.MathUtils.clamp(
            (e.clientX - drag.startX) * 0.0045,
            -0.46,
            0.46
          );
          drag.rx = THREE.MathUtils.clamp(
            (e.clientY - drag.startY) * 0.0032,
            -0.28,
            0.28
          );
        }
      };

      const onPointerDown = (e: PointerEvent) => {
        drag.active = true;
        drag.startX = e.clientX;
        drag.startY = e.clientY;
        container.style.cursor = "grabbing";
      };

      const onPointerUp = () => {
        if (drag.active) {
          drag.active = false;
          drag.rx = 0;
          drag.ry = 0;
          container.style.cursor = "grab";
        }
      };

      container.style.cursor = "grab";
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      container.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("pointerup", onPointerUp);

      const resizeObs = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const cw = Math.max(80, entry.contentRect.width);
          const ch = Math.max(80, entry.contentRect.height);
          fitCameraToContainer(cw, ch);
        }
      });
      resizeObs.observe(container);

      cleanupListeners.push(() => {
        resizeObs.disconnect();
        window.removeEventListener("pointermove", onPointerMove);
        container.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("pointerup", onPointerUp);
      });

      setWebglReady(true);

      const clock = new THREE.Clock();
      const animate = () => {
        if (disposed || !renderer || !shaderMat) return;
        rafId = requestAnimationFrame(animate);
        const t = clock.getElapsedTime();
        const mood = statusRef.current;

        // Smooth 3D rotation driven by drag + cursor + gentle idle motion
        const maxRotY = variant === "hero" ? 0.22 : 0.16;
        const maxRotX = variant === "hero" ? 0.12 : 0.09;
        const targetY =
          (drag.active ? drag.ry : pointer.x * maxRotY) +
          Math.sin(t * 0.75) * 0.032;
        const targetX =
          (drag.active ? drag.rx : pointer.y * maxRotX) +
          Math.cos(t * 0.6) * 0.018;

        root.rotation.y += (targetY - root.rotation.y) * 0.08;
        root.rotation.x += (targetX - root.rotation.x) * 0.08;

        // Subtle organic 3D breathing & floating particles
        shaderMat.uniforms.uBreath.value = Math.sin(t * 1.65);
        shaderMat.uniforms.uLightPos.value.lerp(
          new THREE.Vector2(pointer.x * 0.8 + 0.25, -pointer.y * 0.6 + 0.35),
          0.08
        );

        const targetPaused = mood === "paused" ? 1.0 : 0.0;
        shaderMat.uniforms.uPaused.value +=
          (targetPaused - shaderMat.uniforms.uPaused.value) * 0.08;

        if (mood === "thinking") {
          shaderMat.uniforms.uRimColor.value.setHex(0xffa96b);
          shaderMat.uniforms.uRimStrength.value = 0.58 + Math.sin(t * 5) * 0.22;
        } else if (mood === "qr_ready") {
          shaderMat.uniforms.uRimColor.value.setHex(0xfbbf24);
          shaderMat.uniforms.uRimStrength.value = 0.5;
        } else if (mood === "paused") {
          shaderMat.uniforms.uRimColor.value.setHex(0x71717a);
          shaderMat.uniforms.uRimStrength.value = 0.22;
        } else {
          shaderMat.uniforms.uRimColor.value.setHex(0xe8925a);
          shaderMat.uniforms.uRimStrength.value = 0.42 + Math.sin(t * 1.5) * 0.06;
        }

        particles.rotation.y = t * 0.06;
        particles.position.y = Math.sin(t * 0.9) * 0.04;

        renderer.render(scene, camera);
      };

      animate();
    };

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cleanupListeners.forEach((fn) => fn());
      meshGeo?.dispose();
      shaderMat?.dispose();
      particleGeo?.dispose();
      particleMat?.dispose();
      colorTex?.dispose();
      depthTex?.dispose();
      renderer?.dispose();
    };
  }, [resolvedImg, variant]);

  const dotColor =
    status === "online"
      ? "bg-emerald-400"
      : status === "thinking"
        ? "bg-[#E8925A] animate-ping"
        : status === "paused"
          ? "bg-rose-400"
          : status === "qr_ready"
            ? "bg-amber-400"
            : "bg-zinc-500";

  const defaultLabel =
    status === "online"
      ? "Online 24/7"
      : status === "thinking"
        ? "Thinking..."
        : status === "paused"
          ? "Paused"
          : status === "qr_ready"
            ? "Scan QR"
            : "Connecting";

  const sizeClass =
    variant === "hero"
      ? "aspect-[3/3.9] w-full max-w-[380px] rounded-3xl"
      : variant === "compact"
        ? "h-24 w-24 rounded-2xl"
        : "h-[176px] w-full rounded-2xl";

  return (
    <div
      className={`relative overflow-hidden border border-white/[0.08] bg-[#131517] select-none ${sizeClass} ${className}`}
    >
      {/* Instant high-res image beneath so there is zero blank flash before WebGL mounts */}
      {!webglReady && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolvedImg}
          alt="Ira 3D"
          className="absolute inset-0 h-full w-full object-cover object-top"
        />
      )}

      {/* Real Three.js WebGL 3D Depth-Sculpted Canvas */}
      <div ref={mountRef} className="relative z-10 h-full w-full" />

      {variant === "hero" && !hideCaption && (
        <div className="pointer-events-none absolute top-3.5 right-3.5 z-20 font-mono text-[10px] tracking-wider uppercase text-zinc-300/80 bg-black/50 backdrop-blur-md px-2.5 py-1 rounded-full border border-white/10">
          3D · Drag
        </div>
      )}

      {!hideCaption && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/65 to-transparent px-3.5 pt-8 pb-3 flex items-end justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
            <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-200">
              {statusLabel || defaultLabel}
            </span>
          </div>
          {variant === "hero" && (
            <span className="font-mono text-[10px] text-zinc-400">Ira v2</span>
          )}
        </div>
      )}
    </div>
  );
}
