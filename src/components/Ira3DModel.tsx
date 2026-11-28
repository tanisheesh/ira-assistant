"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";

export interface Ira3DModelProps {
  variant?: "hero" | "companion" | "compact";
  status?: "online" | "paused" | "thinking" | "qr_ready" | "offline";
  statusLabel?: string;
  hideCaption?: boolean;
  className?: string;
}

/**
 * Generates a warm stylized skin texture with subtle rosy cheek blush & soft nose warmth
 */
function createSkinTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  // Base warm Indian porcelain-caramel skin tone
  ctx.fillStyle = "#d99d7c";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle forehead highlight
  const forehead = ctx.createRadialGradient(256, 175, 10, 256, 175, 110);
  forehead.addColorStop(0, "rgba(255, 224, 198, 0.28)");
  forehead.addColorStop(1, "rgba(255, 224, 198, 0)");
  ctx.fillStyle = forehead;
  ctx.fillRect(0, 0, 512, 512);

  // Soft warm rosy cheek blushes (left & right around front UV center x=256)
  for (const cx of [198, 314]) {
    const blush = ctx.createRadialGradient(cx, 286, 4, cx, 286, 42);
    blush.addColorStop(0, "rgba(222, 108, 92, 0.36)");
    blush.addColorStop(1, "rgba(222, 108, 92, 0)");
    ctx.fillStyle = blush;
    ctx.fillRect(0, 0, 512, 512);
  }

  // Subtle nose bridge warmth
  const nose = ctx.createRadialGradient(256, 270, 2, 256, 270, 24);
  nose.addColorStop(0, "rgba(226, 125, 102, 0.25)");
  nose.addColorStop(1, "rgba(226, 125, 102, 0)");
  ctx.fillStyle = nose;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a warm radial dark-brown iris texture with subtle amber ring
 */
function createIrisTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 120);
  g.addColorStop(0, "#120a07");
  g.addColorStop(0.36, "#1b0e09");
  g.addColorStop(0.55, "#5c331c");
  g.addColorStop(0.82, "#3a1e11");
  g.addColorStop(1, "#160a06");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Delicate warm amber iris flecks
  ctx.strokeStyle = "rgba(224, 145, 86, 0.22)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * 44, 128 + Math.sin(a) * 44);
    ctx.lineTo(128 + Math.cos(a) * 96, 128 + Math.sin(a) * 96);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a subtle ribbed oatmeal knit bump texture for Ira's turtleneck sweater
 */
function createKnitBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 256, 256);

  for (let x = 0; x < 256; x += 8) {
    ctx.fillStyle = "#b5b5b5";
    ctx.fillRect(x, 0, 4, 256);
    ctx.fillStyle = "#525252";
    ctx.fillRect(x + 4, 0, 4, 256);
  }
  for (let y = 0; y < 256; y += 6) {
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, y, 256, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  return tex;
}

/**
 * Sculpted stylized female head geometry (organic jawline, softer chin, subtle brow contour)
 */
function createSculptedHeadGeometry(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(0.68, 64, 48);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    // Elongate vertically slightly for natural proportions
    v.y *= 1.07;
    v.z *= 0.96;

    // Taper lower jawline smoothly into a delicate feminine chin
    if (v.y < 0) {
      const t = Math.min(1, Math.abs(v.y) / 0.72);
      const jawNarrow = 1 - 0.24 * Math.pow(t, 1.35);
      v.x *= jawNarrow;
      if (v.z > 0) {
        // Gentle chin forward contour
        v.z *= 1 - 0.08 * t;
      } else {
        // Taper back of skull/nape smoothly
        v.z *= 1 - 0.14 * t;
      }
    }

    // Subtle soft cheek fullness around mid-lower front
    if (v.z > 0.15 && v.y < 0.02 && v.y > -0.35) {
      const cheekDist = Math.abs(Math.abs(v.x) - 0.34);
      if (cheekDist < 0.24) {
        const lift = (1 - cheekDist / 0.24) * 0.032;
        v.z += lift;
        v.x += Math.sign(v.x) * lift * 0.4;
      }
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Real-Time Interactive Three.js WebGL 3D Character Model of Ira.
 * Features:
 * - Sculpted 3D stylized female bust with wavy multi-strand hair, animated blinking eyes,
 *   metallic gold hoop earrings, ribbed oatmeal turtleneck, and ambient studio halo ring.
 * - Live 3D eye + head tracking toward pointer & drag-to-orbit 360° rotation!
 * - Mood-reactive lighting & animations (Online, Thinking, Paused, QR Ready).
 */
export function Ira3DModel({
  variant = "hero",
  status = "online",
  statusLabel,
  hideCaption = false,
  className = "",
}: Ira3DModelProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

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

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 360;
    renderer.setSize(width, height);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
      variant === "hero" ? 30 : 32,
      width / height,
      0.1,
      50
    );
    camera.position.set(0, 0.16, variant === "hero" ? 4.15 : 3.85);
    camera.lookAt(0, 0.08, 0);

    // ============================================================
    // 3-POINT EDITORIAL STUDIO LIGHTING (Warm Ivory Key + Terracotta Rim)
    // ============================================================
    const hemiLight = new THREE.HemisphereLight(0xfff1e4, 0x1c1714, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4ea, 1.9);
    keyLight.position.set(2.4, 3.2, 3.6);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8d4eb, 0.55);
    fillLight.position.set(-3.2, 1.2, 2.2);
    scene.add(fillLight);

    const rimLight = new THREE.PointLight(0xe8925a, 4.8, 12, 1.6);
    rimLight.position.set(-1.9, 1.4, -1.7);
    scene.add(rimLight);

    const warmBounce = new THREE.PointLight(0xe8925a, 1.6, 8, 2);
    warmBounce.position.set(1.6, -1.2, 1.5);
    scene.add(warmBounce);

    // ============================================================
    // MATERIALS & PROCEDURAL TEXTURES
    // ============================================================
    const skinTex = createSkinTexture();
    const irisTex = createIrisTexture();
    const knitBump = createKnitBumpTexture();

    const skinMat = new THREE.MeshPhysicalMaterial({
      map: skinTex,
      roughness: 0.54,
      metalness: 0.0,
      sheen: 0.35,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color(0xffc7a6),
      clearcoat: 0.04,
    });

    const hairMainMat = new THREE.MeshPhysicalMaterial({
      color: 0x241712,
      roughness: 0.38,
      metalness: 0.04,
      sheen: 0.65,
      sheenRoughness: 0.4,
      sheenColor: new THREE.Color(0x9a5b36),
      clearcoat: 0.22,
      clearcoatRoughness: 0.45,
    });

    const hairHighlightMat = new THREE.MeshPhysicalMaterial({
      color: 0x3b2318,
      roughness: 0.34,
      metalness: 0.05,
      sheen: 0.75,
      sheenColor: new THREE.Color(0xd98952),
      clearcoat: 0.25,
    });

    const sweaterMat = new THREE.MeshPhysicalMaterial({
      color: 0xcabaa5,
      roughness: 0.88,
      metalness: 0.0,
      bumpMap: knitBump,
      bumpScale: 0.018,
      sheen: 0.45,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color(0xefe4d5),
    });

    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xf0be72,
      metalness: 0.92,
      roughness: 0.2,
    });

    const lipMat = new THREE.MeshPhysicalMaterial({
      color: 0xb9685d,
      roughness: 0.32,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
    });

    const lashMat = new THREE.MeshStandardMaterial({
      color: 0x160f0c,
      roughness: 0.5,
    });

    const scleraMat = new THREE.MeshPhysicalMaterial({
      color: 0xfcfaf6,
      roughness: 0.14,
      clearcoat: 0.7,
    });

    const irisMat = new THREE.MeshPhysicalMaterial({
      map: irisTex,
      roughness: 0.12,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
    });

    const catchlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // ============================================================
    // CHARACTER RIG HIERARCHY
    // ============================================================
    const rootGroup = new THREE.Group();
    rootGroup.position.set(0, -0.18, 0);
    scene.add(rootGroup);

    // Subtle floating ambient base halo ring
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xe8925a,
      transparent: true,
      opacity: 0.32,
    });
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.012, 16, 80),
      haloMat
    );
    haloRing.rotation.x = Math.PI / 2 - 0.12;
    haloRing.position.y = -0.96;
    rootGroup.add(haloRing);

    // ============================================================
    // 1. TURTLENECK SWEATER BUST & SHOULDERS
    // ============================================================
    const torsoGroup = new THREE.Group();
    rootGroup.add(torsoGroup);

    // Sculpted torso/shoulders via LatheGeometry + subtle chest depth
    const torsoPoints = [
      new THREE.Vector2(0.01, -1.02),
      new THREE.Vector2(0.68, -1.02),
      new THREE.Vector2(0.76, -0.78),
      new THREE.Vector2(0.72, -0.45),
      new THREE.Vector2(0.42, -0.26),
      new THREE.Vector2(0.24, -0.18),
    ];
    const torsoGeo = new THREE.LatheGeometry(torsoPoints, 48);
    torsoGeo.scale(1.12, 1.0, 0.68);
    const torsoMesh = new THREE.Mesh(torsoGeo, sweaterMat);
    torsoGroup.add(torsoMesh);

    // Smooth shoulder sleeves cap
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 32, 24),
        sweaterMat
      );
      shoulder.scale.set(0.95, 1.28, 0.82);
      shoulder.position.set(side * 0.66, -0.58, -0.02);
      shoulder.rotation.z = side * 0.22;
      torsoGroup.add(shoulder);
    }

    // Folded Ribbed Turtleneck Collar
    const collarPoints = [
      new THREE.Vector2(0.26, -0.24),
      new THREE.Vector2(0.3, -0.14),
      new THREE.Vector2(0.28, 0.04),
      new THREE.Vector2(0.23, 0.07),
      new THREE.Vector2(0.2, -0.02),
    ];
    const collarGeo = new THREE.LatheGeometry(collarPoints, 40);
    const collarMesh = new THREE.Mesh(collarGeo, sweaterMat);
    torsoGroup.add(collarMesh);

    // Neck cylinder
    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.19, 0.34, 32),
      skinMat
    );
    neckMesh.position.set(0, 0.14, 0.01);
    torsoGroup.add(neckMesh);

    // ============================================================
    // 2. HEAD GROUP (Tracks Pointer in 3D!)
    // ============================================================
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.68, 0.04);
    torsoGroup.add(headGroup);

    const headMesh = new THREE.Mesh(createSculptedHeadGeometry(), skinMat);
    headGroup.add(headMesh);

    // Soft sculpted nose
    const noseGroup = new THREE.Group();
    noseGroup.position.set(0, -0.05, 0.64);
    const noseTip = new THREE.Mesh(
      new THREE.SphereGeometry(0.058, 24, 18),
      skinMat
    );
    noseTip.scale.set(0.92, 0.78, 0.95);
    noseGroup.add(noseTip);

    const noseBridge = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 0.11, 8, 16),
      skinMat
    );
    noseBridge.position.set(0, 0.075, -0.025);
    noseBridge.rotation.x = -0.24;
    noseGroup.add(noseBridge);
    headGroup.add(noseGroup);

    // Ears + Gold Hoop Earrings
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(
        new THREE.SphereGeometry(0.115, 24, 18),
        skinMat
      );
      ear.scale.set(0.45, 1.08, 0.75);
      ear.position.set(side * 0.635, -0.04, -0.02);
      ear.rotation.y = side * 0.25;
      headGroup.add(ear);

      const hoop = new THREE.Mesh(
        new THREE.TorusGeometry(0.072, 0.011, 14, 32),
        goldMat
      );
      hoop.position.set(side * 0.655, -0.17, 0.01);
      hoop.rotation.y = Math.PI / 2 - side * 0.18;
      headGroup.add(hoop);
    }

    // ============================================================
    // 3. EXPRESSIVE ANIMATED 3D EYES + EYELIDS + BROWS
    // ============================================================
    const eyePivots: THREE.Group[] = [];
    const upperEyelids: THREE.Mesh[] = [];

    for (const side of [-1, 1]) {
      const socket = new THREE.Group();
      socket.position.set(side * 0.225, 0.075, 0.545);
      headGroup.add(socket);

      const eyePivot = new THREE.Group();
      socket.add(eyePivot);
      eyePivots.push(eyePivot);

      // Sclera sphere
      const sclera = new THREE.Mesh(
        new THREE.SphereGeometry(0.132, 32, 24),
        scleraMat
      );
      sclera.scale.set(1.04, 0.96, 0.84);
      eyePivot.add(sclera);

      // Iris disc on front of eye
      const iris = new THREE.Mesh(
        new THREE.SphereGeometry(0.088, 28, 20),
        irisMat
      );
      iris.scale.set(1.0, 1.0, 0.36);
      iris.position.set(0, 0, 0.095);
      eyePivot.add(iris);

      // Primary + secondary glossy catchlights (brings character to life!)
      const catch1 = new THREE.Mesh(
        new THREE.SphereGeometry(0.023, 14, 12),
        catchlightMat
      );
      catch1.position.set(0.032, 0.036, 0.123);
      eyePivot.add(catch1);

      const catch2 = new THREE.Mesh(
        new THREE.SphereGeometry(0.011, 12, 10),
        catchlightMat
      );
      catch2.position.set(-0.024, -0.024, 0.123);
      eyePivot.add(catch2);

      // Animated Upper Eyelid (rotates closed for natural blinking & paused sleep!)
      const lidGeo = new THREE.SphereGeometry(
        0.139,
        28,
        18,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.52
      );
      const eyelid = new THREE.Mesh(lidGeo, skinMat);
      eyelid.scale.set(1.06, 0.98, 0.88);
      eyelid.rotation.x = -0.78; // open resting position
      socket.add(eyelid);
      upperEyelids.push(eyelid);

      // Curved Eyelash Arc
      const lashCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-side * 0.12, 0.03, 0.08),
        new THREE.Vector3(0, 0.105, 0.115),
        new THREE.Vector3(side * 0.135, 0.045, 0.07),
        new THREE.Vector3(side * 0.165, 0.068, 0.045),
      ]);
      const lashMesh = new THREE.Mesh(
        new THREE.TubeGeometry(lashCurve, 20, 0.013, 8, false),
        lashMat
      );
      socket.add(lashMesh);

      // Soft Arched Eyebrow
      const browCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-side * 0.12, 0.19, 0.075),
        new THREE.Vector3(side * 0.02, 0.232, 0.095),
        new THREE.Vector3(side * 0.145, 0.188, 0.055),
      ]);
      const browMesh = new THREE.Mesh(
        new THREE.TubeGeometry(browCurve, 18, 0.017, 8, false),
        lashMat
      );
      socket.add(browMesh);
    }

    // ============================================================
    // 4. SOFT SMILING LIPS
    // ============================================================
    const upperLipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.155, -0.24, 0.54),
      new THREE.Vector3(-0.05, -0.242, 0.605),
      new THREE.Vector3(0, -0.252, 0.612),
      new THREE.Vector3(0.05, -0.242, 0.605),
      new THREE.Vector3(0.155, -0.24, 0.54),
    ]);
    const upperLip = new THREE.Mesh(
      new THREE.TubeGeometry(upperLipCurve, 24, 0.022, 10, false),
      lipMat
    );
    headGroup.add(upperLip);

    const lowerLipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.135, -0.248, 0.548),
      new THREE.Vector3(0, -0.295, 0.608),
      new THREE.Vector3(0.135, -0.248, 0.548),
    ]);
    const lowerLip = new THREE.Mesh(
      new THREE.TubeGeometry(lowerLipCurve, 20, 0.025, 10, false),
      lipMat
    );
    headGroup.add(lowerLip);

    // ============================================================
    // 5. LAYERED SCULPTED 3D WAVY HAIR (CROWN + BANGS + 16 FLOWING LOCKS)
    // ============================================================
    const hairGroup = new THREE.Group();
    headGroup.add(hairGroup);

    // Sculpted hair dome covering top & back of skull
    const hairCrownGeo = new THREE.SphereGeometry(
      0.735,
      48,
      36,
      0,
      Math.PI * 2,
      0,
      Math.PI * 0.64
    );
    const hairCrown = new THREE.Mesh(hairCrownGeo, hairMainMat);
    hairCrown.position.set(0, 0.08, -0.055);
    hairCrown.rotation.x = -0.34;
    hairGroup.add(hairCrown);

    // Back hair volume flowing down to shoulders
    const backHair = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 40, 32),
      hairMainMat
    );
    backHair.scale.set(1.02, 1.38, 0.72);
    backHair.position.set(0, -0.34, -0.36);
    hairGroup.add(backHair);

    // Side-parted sweeping bangs (left & right framing forehead gracefully)
    const leftBangCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.16, 0.72, 0.24),
      new THREE.Vector3(-0.18, 0.64, 0.54),
      new THREE.Vector3(-0.56, 0.34, 0.44),
      new THREE.Vector3(-0.72, -0.18, 0.25),
      new THREE.Vector3(-0.62, -0.68, 0.14),
    ]);
    const leftBang = new THREE.Mesh(
      new THREE.TubeGeometry(leftBangCurve, 32, 0.135, 14, false),
      hairMainMat
    );
    hairGroup.add(leftBang);

    const rightBangCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.14, 0.72, 0.26),
      new THREE.Vector3(0.46, 0.56, 0.48),
      new THREE.Vector3(0.67, 0.18, 0.36),
      new THREE.Vector3(0.73, -0.28, 0.22),
      new THREE.Vector3(0.64, -0.72, 0.1),
    ]);
    const rightBang = new THREE.Mesh(
      new THREE.TubeGeometry(rightBangCurve, 32, 0.13, 14, false),
      hairHighlightMat
    );
    hairGroup.add(rightBang);

    // 14 sculpted wavy shoulder-length locks around left, right & back
    const lockAngles = [
      -1.22, -1.0, -0.78, -0.55, -0.3, 0, 0.3, 0.55, 0.78, 1.0, 1.22, -1.42,
      1.42,
    ];
    lockAngles.forEach((ang, idx) => {
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);
      const waveDir = idx % 2 === 0 ? 1 : -1;
      const startR = 0.66;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sinA * 0.42, 0.66, -cosA * 0.34),
        new THREE.Vector3(sinA * startR, 0.22, -cosA * 0.62),
        new THREE.Vector3(
          sinA * (startR + 0.11) + waveDir * 0.05,
          -0.25,
          -cosA * 0.64
        ),
        new THREE.Vector3(
          sinA * (startR + 0.04) - waveDir * 0.06,
          -0.66,
          -cosA * 0.52
        ),
        new THREE.Vector3(sinA * (startR + 0.1), -0.96, -cosA * 0.38),
      ]);
      const radius = idx % 3 === 0 ? 0.105 : 0.12;
      const mat = idx % 3 === 0 ? hairHighlightMat : hairMainMat;
      const lockMesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 26, radius, 10, false),
        mat
      );
      hairGroup.add(lockMesh);
    });

    // ============================================================
    // INTERACTION: POINTER LOOK-AT + DRAG-TO-ORBIT 3D!
    // ============================================================
    const pointer = { x: 0, y: 0 };
    const drag = { active: false, startX: 0, targetSpin: 0, currentSpin: 0 };

    const onWindowPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - (rect.left + rect.width / 2)) / (window.innerWidth * 0.5));
      const ny = ((e.clientY - (rect.top + rect.height / 2)) / (window.innerHeight * 0.5));
      pointer.x = THREE.MathUtils.clamp(nx, -1, 1);
      pointer.y = THREE.MathUtils.clamp(ny, -1, 1);

      if (drag.active) {
        drag.targetSpin = THREE.MathUtils.clamp(
          (e.clientX - drag.startX) * 0.011,
          -Math.PI * 0.85,
          Math.PI * 0.85
        );
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      drag.active = true;
      drag.startX = e.clientX;
      container.style.cursor = "grabbing";
    };

    const onPointerUp = () => {
      if (drag.active) {
        drag.active = false;
        drag.targetSpin = 0; // Gently springs back to face you!
        container.style.cursor = "grab";
      }
    };

    container.style.cursor = "grab";
    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
    container.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);

    // Responsive ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // ============================================================
    // 60FPS ANIMATION LOOP (Breathing, Blinking, Eye Track, Mood)
    // ============================================================
    let rafId = 0;
    const clock = new THREE.Clock();
    let nextBlinkAt = 2.4;
    let blinkProgress = 0;
    let isBlinking = false;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const mood = statusRef.current;

      // 1. Subtle natural breathing & hover
      const breathSpeed = mood === "paused" ? 1.1 : mood === "thinking" ? 2.4 : 1.7;
      torsoGroup.position.y = Math.sin(t * breathSpeed) * 0.022;
      haloRing.rotation.z = t * (mood === "thinking" ? 0.9 : 0.25);

      // 2. Drag orbit spring interpolation
      drag.currentSpin += (drag.targetSpin - drag.currentSpin) * 0.09;
      rootGroup.rotation.y = drag.currentSpin;

      // 3. Smooth 3D Head & Eye Tracking toward cursor
      const targetHeadY =
        mood === "paused" ? 0 : pointer.x * 0.34 + Math.sin(t * 0.6) * 0.04;
      const targetHeadX =
        mood === "paused" ? 0.14 : pointer.y * 0.18 + Math.cos(t * 0.5) * 0.025;
      const targetHeadZ =
        mood === "thinking"
          ? 0.08 + Math.sin(t * 1.4) * 0.03
          : -pointer.x * 0.05;

      headGroup.rotation.y += (targetHeadY - headGroup.rotation.y) * 0.07;
      headGroup.rotation.x += (targetHeadX - headGroup.rotation.x) * 0.07;
      headGroup.rotation.z += (targetHeadZ - headGroup.rotation.z) * 0.06;

      for (const ep of eyePivots) {
        const ex = mood === "paused" ? 0.15 : pointer.y * 0.22;
        const ey = mood === "paused" ? 0 : pointer.x * 0.3;
        ep.rotation.x += (ex - ep.rotation.x) * 0.14;
        ep.rotation.y += (ey - ep.rotation.y) * 0.14;
      }

      // 4. Natural eyelid blinking (or peacefully closed when Paused!)
      let lidTarget = -0.78; // open
      if (mood === "paused") {
        lidTarget = 0.04; // closed sleeping
      } else {
        if (!isBlinking && t >= nextBlinkAt) {
          isBlinking = true;
          blinkProgress = 0;
          nextBlinkAt = t + 3.2 + Math.random() * 2.8;
        }
        if (isBlinking) {
          blinkProgress += 0.16;
          const wave = Math.sin(Math.min(blinkProgress, Math.PI));
          lidTarget = -0.78 + wave * 0.82;
          if (blinkProgress >= Math.PI) {
            isBlinking = false;
          }
        }
      }
      for (const lid of upperEyelids) {
        lid.rotation.x += (lidTarget - lid.rotation.x) * 0.38;
      }

      // 5. Mood-driven rim lighting & halo aura
      if (mood === "paused") {
        rimLight.color.setHex(0x6c7a89);
        rimLight.intensity = 2.0;
        haloMat.color.setHex(0x6c7a89);
        haloMat.opacity = 0.16;
      } else if (mood === "thinking") {
        rimLight.color.setHex(0xffa768);
        rimLight.intensity = 5.4 + Math.sin(t * 5) * 1.4;
        haloMat.color.setHex(0xffa768);
        haloMat.opacity = 0.42 + Math.sin(t * 5) * 0.2;
      } else if (mood === "qr_ready") {
        rimLight.color.setHex(0xfbbf24);
        rimLight.intensity = 4.6;
        haloMat.color.setHex(0xfbbf24);
        haloMat.opacity = 0.38;
      } else {
        rimLight.color.setHex(0xe8925a);
        rimLight.intensity = 4.8 + Math.sin(t * 1.6) * 0.45;
        haloMat.color.setHex(0xe8925a);
        haloMat.opacity = 0.3;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      window.removeEventListener("pointermove", onWindowPointerMove);
      container.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      skinTex.dispose();
      irisTex.dispose();
      knitBump.dispose();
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
  }, [variant]);

  const dotColor =
    status === "online"
      ? "bg-[#4ADE80]"
      : status === "thinking"
        ? "bg-[#E8925A] animate-ping"
        : status === "paused"
          ? "bg-[#F87171]"
          : status === "qr_ready"
            ? "bg-[#FBBF24]"
            : "bg-[#9B948A]";

  const defaultLabel =
    status === "online"
      ? "Active on WhatsApp"
      : status === "thinking"
        ? "Thinking..."
        : status === "paused"
          ? "Paused"
          : status === "qr_ready"
            ? "Scan QR to Link"
            : "Standing By";

  const sizeClass =
    variant === "hero"
      ? "aspect-[4/4.6] w-full max-w-[400px] rounded-[28px]"
      : variant === "compact"
        ? "h-28 w-28 rounded-2xl"
        : "aspect-square w-full rounded-2xl";

  return (
    <div
      className={`relative overflow-hidden border border-[#F5F2EC]/10 bg-[radial-gradient(circle_at_50%_35%,#221c18_0%,#110f0d_62%,#0D0C0B_100%)] select-none ${sizeClass} ${className}`}
    >
      {/* Real-Time Three.js WebGL 3D Canvas */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Subtle interactive hint on hero */}
      {variant === "hero" && !hideCaption && (
        <div className="pointer-events-none absolute top-4 right-4 font-mono text-[10px] tracking-wider uppercase text-[#9B948A]/70 bg-[#0D0C0B]/60 backdrop-blur-md px-2.5 py-1 rounded-full border border-[#F5F2EC]/10">
          Interactive 3D · Drag
        </div>
      )}

      {/* Clean bottom status bar */}
      {!hideCaption && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0D0C0B] via-[#0D0C0B]/70 to-transparent px-4 pt-8 pb-3.5 flex items-end justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${dotColor}`} />
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#F5F2EC]/85">
                {statusLabel || defaultLabel}
              </span>
            </div>
            {variant === "hero" && (
              <p className="font-serif text-2xl text-[#F5F2EC] leading-none mt-1">
                Ira
              </p>
            )}
          </div>
          {variant === "hero" && (
            <span className="font-mono text-[10px] text-[#9B948A]">
              WebGL 3D
            </span>
          )}
        </div>
      )}
    </div>
  );
}
