"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface Ira3DModelProps {
  variant?: "hero" | "sidebar" | "compact";
  status?: "online" | "paused" | "thinking" | "qr_ready" | "offline";
  statusLabel?: string;
  modelUrl?: string;
  hideCaption?: boolean;
  className?: string;
}

/**
 * Real-Time Interactive Three.js WebGL 3D Character Viewer for Ira (`/models/ira.glb`).
 * - Loads the full rigged glTF 2.0 3D model ("Modern Indian Woman") with PBR studio reflections (`RoomEnvironment`).
 * - Auto-frames 3/4 portrait on Login Hero and crisp head-and-shoulders bust in Sidebar & Mobile cards.
 * - Plays built-in Mixamo skeletal idle animation + smooth 3D head cursor tracking + full 360° drag orbit!
 */
export function Ira3DModel({
  variant = "hero",
  status = "online",
  statusLabel,
  modelUrl = "/models/ira.glb",
  hideCaption = false,
  className = "",
}: Ira3DModelProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef(status);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const [loadingPct, setLoadingPct] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      queueMicrotask(() => setLoadError("WebGL unavailable"));
      return;
    }

    const w = container.clientWidth || 320;
    const h = container.clientHeight || 380;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Softbox studio PBR reflections so eyes, glasses, hair, and skin look lifelike
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.72;

    const camera = new THREE.PerspectiveCamera(
      variant === "hero" ? 30 : 28,
      w / Math.max(1, h),
      0.05,
      100
    );

    // 3-Point Studio Lights
    const hemi = new THREE.HemisphereLight(0xfff5ec, 0x1a1816, 0.75);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7f0, 1.55);
    keyLight.position.set(2.2, 3.0, 3.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xd4e2ff, 0.55);
    fillLight.position.set(-2.8, 1.4, 2.0);
    scene.add(fillLight);

    const rimLight = new THREE.PointLight(0xe8925a, 3.6, 12, 1.5);
    rimLight.position.set(-1.6, 2.0, -1.8);
    scene.add(rimLight);

    // Orbit container
    const pivot = new THREE.Group();
    scene.add(pivot);

    let mixer: THREE.AnimationMixer | null = null;
    let headBone: THREE.Object3D | null = null;
    let neckBone: THREE.Object3D | null = null;
    let loadedModel: THREE.Object3D | null = null;

    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (disposed) return;

        const model = gltf.scene;
        loadedModel = model;

        // Normalize bounding box cleanly
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        // Center horizontally on X/Z, place feet at Y = 0
        model.position.set(-center.x, -box.min.y, -center.z);

        // Enhance materials (ensure crisp double-sided hair/eyelashes & clean transparency)
        model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.frustumCulled = false;
            const mats = Array.isArray(mesh.material)
              ? mesh.material
              : [mesh.material];
            for (const m of mats) {
              const std = m as THREE.MeshStandardMaterial;
              if (std.name && /hair|lash|glass|cornea/i.test(std.name)) {
                std.side = THREE.DoubleSide;
              }
              if (std.map) {
                std.map.colorSpace = THREE.SRGBColorSpace;
              }
              std.needsUpdate = true;
            }
          }
          if (!headBone && /head_08|^head$/i.test(obj.name)) {
            headBone = obj;
          }
          if (!neckBone && /neck_05|^neck$/i.test(obj.name)) {
            neckBone = obj;
          }
        });

        pivot.add(model);

        // Frame camera cleanly by variant
        const totalH = Math.max(size.y, 0.5);
        if (variant === "hero") {
          // 3/4 portrait (hips-to-top-of-head)
          const focusY = totalH * 0.72;
          camera.position.set(0, focusY + totalH * 0.03, totalH * 1.18);
          camera.lookAt(0, focusY, 0);
        } else {
          // Crisp head & shoulders portrait for sidebar / compact card
          const focusY = totalH * 0.855;
          camera.position.set(0, focusY + totalH * 0.015, totalH * 0.56);
          camera.lookAt(0, focusY, 0);
        }

        // Play built-in Mixamo skeletal idle animation smoothly
        if (gltf.animations && gltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(model);
          const action = mixer.clipAction(gltf.animations[0]);
          action.play();
        }

        setLoaded(true);
      },
      (progress) => {
        if (progress.total > 0) {
          setLoadingPct(Math.round((progress.loaded / progress.total) * 100));
        }
      },
      (err) => {
        console.error("[Ira3DModel] Failed to load GLB:", err);
        if (!disposed) setLoadError("Could not load 3D model");
      }
    );

    // Interactive pointer look + full 360° drag orbit
    const pointer = { x: 0, y: 0 };
    const drag = { active: false, startX: 0, baseRotY: 0, targetRotY: 0 };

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
        drag.targetRotY = drag.baseRotY + (e.clientX - drag.startX) * 0.01;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      drag.active = true;
      drag.startX = e.clientX;
      drag.baseRotY = pivot.rotation.y;
      drag.targetRotY = pivot.rotation.y;
      container.style.cursor = "grabbing";
    };

    const onPointerUp = () => {
      if (drag.active) {
        drag.active = false;
        drag.targetRotY = 0; // Gently springs back to face you
        container.style.cursor = "grab";
      }
    };

    container.style.cursor = "grab";
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);

    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.max(60, entry.contentRect.width);
        const ch = Math.max(60, entry.contentRect.height);
        camera.aspect = cw / ch;
        camera.updateProjectionMatrix();
        renderer.setSize(cw, ch);
      }
    });
    resizeObs.observe(container);

    const clock = new THREE.Clock();
    let isTabHidden = typeof document !== "undefined" ? document.hidden : false;

    const onVisibilityChange = () => {
      isTabHidden = document.hidden;
      if (!isTabHidden) {
        clock.getDelta(); // Reset delta jump after returning to tab
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      if (isTabHidden) return; // 0% GPU/battery usage in background tabs!
      const delta = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();
      const mood = statusRef.current;

      if (mixer) {
        mixer.timeScale =
          mood === "paused" ? 0 : mood === "thinking" ? 0.9 : 0.55;
        mixer.update(delta);
      }

      // Smooth drag 360° orbit + subtle cursor rotation
      const desiredY = drag.active
        ? drag.targetRotY
        : pointer.x * (variant === "hero" ? 0.24 : 0.16) +
          Math.sin(t * 0.6) * 0.04;
      pivot.rotation.y += (desiredY - pivot.rotation.y) * 0.08;

      // Layer subtle head/neck cursor look on top of skeletal animation
      if (headBone && mood !== "paused") {
        headBone.rotation.y += pointer.x * 0.14;
        headBone.rotation.x += pointer.y * 0.08;
      }
      if (neckBone && mood !== "paused") {
        neckBone.rotation.y += pointer.x * 0.06;
      }

      // Mood rim lighting
      if (mood === "paused") {
        rimLight.color.setHex(0x64748b);
        rimLight.intensity = 1.6;
        keyLight.intensity = 0.85;
      } else if (mood === "thinking") {
        rimLight.color.setHex(0xffa764);
        rimLight.intensity = 4.6 + Math.sin(t * 5) * 1.4;
        keyLight.intensity = 1.65;
      } else if (mood === "qr_ready") {
        rimLight.color.setHex(0xfbbf24);
        rimLight.intensity = 4.0;
        keyLight.intensity = 1.55;
      } else {
        rimLight.color.setHex(0xe8925a);
        rimLight.intensity = 3.6 + Math.sin(t * 1.4) * 0.4;
        keyLight.intensity = 1.55;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resizeObs.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      if (mixer && loadedModel) {
        mixer.stopAllAction();
        mixer.uncacheRoot(loadedModel);
      }
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mt) => mt?.dispose());
        }
      });
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [modelUrl, variant]);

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
      ? "aspect-[3/3.9] w-full max-w-[390px] rounded-3xl"
      : variant === "compact"
        ? "h-24 w-24 rounded-2xl"
        : "h-[184px] w-full rounded-2xl";

  return (
    <div
      className={`relative overflow-hidden border border-white/[0.08] bg-[radial-gradient(circle_at_50%_28%,#241f1c_0%,#131316_62%,#0B0B0D_100%)] select-none ${sizeClass} ${className}`}
    >
      {/* Loading indicator while GLB streams once */}
      {!loaded && !loadError && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#0E0E11]">
          <div className="h-7 w-7 rounded-full border-2 border-white/10 border-t-[#E8925A] animate-spin" />
          <span className="font-mono text-[10px] text-zinc-400">
            {loadingPct > 0 ? `Loading 3D · ${loadingPct}%` : "Loading 3D..."}
          </span>
        </div>
      )}

      {loadError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center text-xs font-mono text-zinc-500">
          {loadError}
        </div>
      )}

      {/* Real-Time Three.js WebGL GLB Canvas */}
      <div
        ref={mountRef}
        className={`relative z-10 h-full w-full transition-opacity duration-500 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
      />

      {variant === "hero" && !hideCaption && loaded && (
        <div className="pointer-events-none absolute top-3.5 right-3.5 z-20 font-mono text-[10px] tracking-wider uppercase text-zinc-300/80 bg-black/50 backdrop-blur-md px-2.5 py-1 rounded-full border border-white/10">
          360° · Drag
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
            <span className="font-mono text-[10px] text-zinc-400">Ira 3D</span>
          )}
        </div>
      )}
    </div>
  );
}
