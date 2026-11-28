"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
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
 * Real-Time 360° Three.js WebGL 3D Character Model of Ira (`/models/ira.glb`).
 * Loaded via GLTFLoader with RoomEnvironment studio PBR reflections, full 360° OrbitControls,
 * smooth pointer-tracking rotation, subtle breathing idle animation, and mood-reactive rim light.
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
  statusRef.current = status;
  const [loaded, setLoaded] = useState(false);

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
      return;
    }

    const w = container.clientWidth || 320;
    const h = container.clientHeight || 360;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Soft cinema studio PBR reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.65;

    const camera = new THREE.PerspectiveCamera(
      variant === "hero" ? 28 : 30,
      w / h,
      0.05,
      30
    );
    // Hero shows full waist-up 3D bust; sidebar/compact frames head & turtleneck shoulders cleanly
    if (variant === "hero") {
      camera.position.set(0, 0.1, 2.25);
    } else if (variant === "sidebar") {
      camera.position.set(0, 0.25, 1.38);
    } else {
      camera.position.set(0, 0.26, 1.28);
    }

    // 3-Point Studio Lighting (Ivory Key + Cool Fill + Warm Terracotta Rim)
    const ambient = new THREE.AmbientLight(0xfff5eb, 0.45);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff6ee, 1.45);
    keyLight.position.set(1.8, 2.4, 2.8);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbe6ff, 0.45);
    fillLight.position.set(-2.4, 1.0, 1.8);
    scene.add(fillLight);

    const rimLight = new THREE.PointLight(0xe8925a, 3.8, 10, 1.6);
    rimLight.position.set(-1.3, 0.9, -1.4);
    scene.add(rimLight);

    // Subtle floating pedestal aura ring beneath Ira
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xe8925a,
      transparent: true,
      opacity: 0.28,
    });
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.005, 16, 80),
      haloMat
    );
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.y = -0.52;
    scene.add(haloRing);

    // Full 360° Interactive OrbitControls (drag horizontally to spin Ira 360°!)
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.enableZoom = variant === "hero";
    controls.minDistance = 1.25;
    controls.maxDistance = 3.4;
    controls.minPolarAngle = Math.PI * 0.34;
    controls.maxPolarAngle = Math.PI * 0.62;
    controls.target.set(0, variant === "hero" ? 0.06 : 0.22, 0);
    controls.update();

    let isUserDragging = false;
    controls.addEventListener("start", () => {
      isUserDragging = true;
    });
    controls.addEventListener("end", () => {
      isUserDragging = false;
    });

    // Root pivot for breathing + subtle mouse follow
    const modelPivot = new THREE.Group();
    scene.add(modelPivot);

    // Load REAL 360° textured GLB model (`/models/ira.glb`)
    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (disposed) return;
        const root = gltf.scene;

        // Normalize bounding box cleanly to height = 1.05 centered at origin
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 1.08 / maxDim;
        root.scale.setScalar(scale);
        // SF3D exports front face along -Z -> rotate 180° on Y so Ira faces dead-center straight at camera (+Z)!
        root.rotation.y = Math.PI;
        root.position.set(
          center.x * scale,
          -center.y * scale,
          center.z * scale
        );

        // Tune PBR finish for soft cinema skin/hair/knit (not plastic shiny)
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            const mats = Array.isArray(mesh.material)
              ? mesh.material
              : [mesh.material];
            for (const m of mats) {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.roughness = Math.max(m.roughness, 0.62);
                m.metalness = Math.min(m.metalness, 0.04);
                m.envMapIntensity = 0.55;
                if (m.map) {
                  m.map.colorSpace = THREE.SRGBColorSpace;
                  m.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
                }
                m.needsUpdate = true;
              }
            }
          }
        });

        modelPivot.add(root);
        setLoaded(true);
      },
      undefined,
      (err) => {
        console.error("[Ira3DModel] Failed to load GLB:", err);
      }
    );

    // Subtle pointer look when not actively dragging OrbitControls
    const pointer = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx =
        (e.clientX - (rect.left + rect.width / 2)) /
        Math.max(200, window.innerWidth * 0.45);
      const ny =
        (e.clientY - (rect.top + rect.height / 2)) /
        Math.max(200, window.innerHeight * 0.45);
      pointer.x = THREE.MathUtils.clamp(nx, -1, 1);
      pointer.y = THREE.MathUtils.clamp(ny, -1, 1);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.max(80, entry.contentRect.width);
        const ch = Math.max(80, entry.contentRect.height);
        camera.aspect = cw / ch;
        camera.updateProjectionMatrix();
        renderer.setSize(cw, ch);
      }
    });
    resizeObs.observe(container);

    const clock = new THREE.Clock();
    const animate = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const mood = statusRef.current;

      // Gentle alive breathing + subtle mouse follow when idle
      const breathSpeed = mood === "paused" ? 1.0 : mood === "thinking" ? 2.4 : 1.6;
      modelPivot.position.y = Math.sin(t * breathSpeed) * 0.015;

      if (!isUserDragging) {
        const targetRotY =
          mood === "paused"
            ? 0
            : pointer.x * 0.22 + Math.sin(t * 0.65) * 0.05;
        const targetRotX =
          mood === "paused"
            ? 0.08
            : pointer.y * 0.08 + Math.cos(t * 0.5) * 0.015;
        modelPivot.rotation.y += (targetRotY - modelPivot.rotation.y) * 0.06;
        modelPivot.rotation.x += (targetRotX - modelPivot.rotation.x) * 0.06;
      }

      haloRing.rotation.z = t * (mood === "thinking" ? 1.1 : 0.28);

      // Mood-reactive rim lighting
      if (mood === "paused") {
        rimLight.color.setHex(0x71717a);
        rimLight.intensity = 1.6;
        keyLight.intensity = 0.85;
        haloMat.color.setHex(0x71717a);
        haloMat.opacity = 0.14;
      } else if (mood === "thinking") {
        rimLight.color.setHex(0xffa96b);
        rimLight.intensity = 4.6 + Math.sin(t * 5) * 1.4;
        keyLight.intensity = 1.5;
        haloMat.color.setHex(0xffa96b);
        haloMat.opacity = 0.45 + Math.sin(t * 5) * 0.15;
      } else if (mood === "qr_ready") {
        rimLight.color.setHex(0xfbbf24);
        rimLight.intensity = 4.0;
        keyLight.intensity = 1.45;
        haloMat.color.setHex(0xfbbf24);
        haloMat.opacity = 0.35;
      } else {
        rimLight.color.setHex(0xe8925a);
        rimLight.intensity = 3.8 + Math.sin(t * 1.5) * 0.35;
        keyLight.intensity = 1.45;
        haloMat.color.setHex(0xe8925a);
        haloMat.opacity = 0.28;
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      controls.dispose();
      envRT.dispose();
      pmrem.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mt) => mt.dispose());
          } else {
            m.material.dispose();
          }
        }
      });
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
      ? "aspect-[3/3.9] w-full max-w-[385px] rounded-3xl"
      : variant === "compact"
        ? "h-24 w-24 rounded-2xl"
        : "h-[184px] w-full rounded-2xl";

  return (
    <div
      className={`relative overflow-hidden border border-white/[0.08] bg-[radial-gradient(circle_at_50%_38%,#201b18_0%,#121215_62%,#0B0B0D_100%)] select-none ${sizeClass} ${className}`}
    >
      {/* Loading indicator while 1.7MB GLB streams in */}
      {!loaded && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span className="font-mono text-[10px] uppercase tracking-widest text-zinc-500 animate-pulse">
            Loading 3D...
          </span>
        </div>
      )}

      {/* Real Three.js GLTFLoader 360° Canvas */}
      <div
        ref={mountRef}
        className="relative z-10 h-full w-full cursor-grab active:cursor-grabbing"
      />

      {variant === "hero" && !hideCaption && (
        <div className="pointer-events-none absolute top-3.5 right-3.5 z-20 font-mono text-[10px] tracking-wider uppercase text-zinc-300/80 bg-black/50 backdrop-blur-md px-2.5 py-1 rounded-full border border-white/10">
          360° 3D · Drag
        </div>
      )}

      {!hideCaption && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/75 to-transparent px-3.5 pt-6 pb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`h-2 w-2 rounded-full shrink-0 ${dotColor}`} />
            <span className="font-mono text-[10px] leading-none uppercase tracking-wider text-zinc-200 truncate">
              {statusLabel || defaultLabel}
            </span>
          </div>
          {variant === "hero" && (
            <span className="font-mono text-[10px] leading-none text-zinc-400 shrink-0">
              Ira · 3D
            </span>
          )}
        </div>
      )}
    </div>
  );
}
