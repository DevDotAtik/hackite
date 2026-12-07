'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ArrowUpRight, X } from 'lucide-react';
import { EARTH_COASTS } from '@/data/earthCoasts';
import { useWorkbench } from '@/context/WorkbenchContext';

// ---------------------------------------------------------------------------
// Real public resolver nodes positioned at their metro coordinates.
// ---------------------------------------------------------------------------
interface RelayNode {
  lat: number;
  lon: number;
  label: string;
  asn: string;
  ip: string;
  rtt: number;
  accent: 'green' | 'cyan';
}

const NODES: RelayNode[] = [
  { lat: 50.1, lon: 8.6, label: 'FRA-04', asn: 'AS19281', ip: '9.9.9.9', rtt: 11, accent: 'green' },
  { lat: 39.0, lon: -77.5, label: 'IAD-02', asn: 'AS13335', ip: '1.1.1.1', rtt: 18, accent: 'cyan' },
  { lat: 37.3, lon: -121.9, label: 'SJC-01', asn: 'AS15169', ip: '8.8.8.8', rtt: 24, accent: 'green' },
  { lat: 51.5, lon: -0.1, label: 'LHR-07', asn: 'AS19281', ip: '149.112.112.112', rtt: 14, accent: 'cyan' },
  { lat: 52.3, lon: 4.9, label: 'AMS-03', asn: 'AS54113', ip: '185.222.222.222', rtt: 12, accent: 'green' },
  { lat: 1.3, lon: 103.8, label: 'SIN-05', asn: 'AS37963', ip: '223.5.5.5', rtt: 41, accent: 'cyan' },
  { lat: 35.6, lon: 139.7, label: 'NRT-02', asn: 'AS13335', ip: '1.0.0.1', rtt: 38, accent: 'green' },
  { lat: 47.3, lon: 8.5, label: 'ZRH-01', asn: 'AS42', ip: '194.242.2.2', rtt: 15, accent: 'green' },
  { lat: -33.8, lon: 151.2, label: 'SYD-04', asn: 'AS21859', ip: '76.76.2.2', rtt: 64, accent: 'cyan' },
  { lat: -23.5, lon: -46.6, label: 'GRU-02', asn: 'AS36692', ip: '208.67.222.222', rtt: 52, accent: 'cyan' },
  { lat: 59.3, lon: 18.0, label: 'ARN-01', asn: 'AS208722', ip: '77.88.8.8', rtt: 19, accent: 'green' },
  { lat: 43.6, lon: -79.3, label: 'YYZ-03', asn: 'AS30781', ip: '64.6.64.6', rtt: 21, accent: 'green' },
  { lat: 25.2, lon: 55.2, label: 'DXB-02', asn: 'AS45045', ip: '94.140.14.14', rtt: 33, accent: 'cyan' },
  { lat: 19.0, lon: 72.8, label: 'BOM-01', asn: 'AS397215', ip: '156.154.70.1', rtt: 46, accent: 'green' },
  { lat: 48.8, lon: 2.3, label: 'CDG-06', asn: 'AS20766', ip: '80.67.169.12', rtt: 13, accent: 'cyan' },
  { lat: 40.7, lon: -74.0, label: 'EWR-09', asn: 'AS15169', ip: '8.8.4.4', rtt: 16, accent: 'green' },
];

const ARC_PAIRS: [number, number][] = [
  [0, 1], [1, 2], [0, 4], [3, 15], [0, 5], [5, 6], [2, 6], [0, 10],
  [7, 12], [12, 13], [13, 5], [1, 9], [5, 8], [4, 3], [11, 2], [14, 0],
];

function latLonToVec3(lat: number, lon: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

const shortAngle = (from: number, to: number) => {
  const d = (to - from) % (Math.PI * 2);
  return ((d + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
};

const TELEMETRY_FEED = [
  { tag: 'DoH', tone: 'text-[#A3FF6F]', msg: 'cloudflare-dns.com → NOERROR · 14ms' },
  { tag: 'RDAP', tone: 'text-[#45D6FF]', msg: 'github.io · MarkMonitor · exp 2027-03' },
  { tag: 'IDB', tone: 'text-[#F5C451]', msg: '45.33.32.156 · ports 22,80,123,9929' },
  { tag: 'CVE', tone: 'text-[#FF5555]', msg: 'CVE-2021-44228 · CVSS 10 CRITICAL' },
  { tag: 'TLS', tone: 'text-[#4ADE80]', msg: 'example.com · TLSv1.3 · cert 84d left' },
  { tag: 'MTR', tone: 'text-[#45D6FF]', msg: 'probe SIN-05 → 1.1.1.1 · 41ms avg' },
  { tag: 'HIBP', tone: 'text-[#A3FF6F]', msg: 'k-anon 5BAA6 → 52,373,976 hits' },
  { tag: 'DNS', tone: 'text-[#45D6FF]', msg: '_dmarc.mozilla.org → p=reject' },
];

interface CyberScene3DProps {
  mouseOffset: { x: number; y: number };
}

export const CyberScene3D: React.FC<CyberScene3DProps> = ({ mouseOffset }) => {
  const { openTool } = useWorkbench();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const mouseRef = useRef({ x: 0, y: 0 });

  const [webglFailed, setWebglFailed] = useState(false);
  const [hoverNode, setHoverNode] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [feedOffset, setFeedOffset] = useState(0);
  const [cursorMode, setCursorMode] = useState<'grab' | 'grabbing' | 'pointer'>('grab');

  const pinRef = useRef<number | null>(null);
  const hoverRef = useRef<number | null>(null);
  const pinNode = useCallback((i: number | null) => {
    pinRef.current = i;
    setPinned(i);
  }, []);

  useEffect(() => {
    mouseRef.current = mouseOffset;
  }, [mouseOffset]);

  useEffect(() => {
    const id = window.setInterval(() => setFeedOffset((p) => (p + 1) % TELEMETRY_FEED.length), 2600);
    return () => window.clearInterval(id);
  }, []);

  // ------------------------------------------------------------------ scene
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || 600;
    const height = container.clientHeight || 500;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglFailed(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x030404, 0.07);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.42, 6.7);
    camera.lookAt(0, -0.03, 0);

    const root = new THREE.Group();
    scene.add(root);

    // Earth assembly with a realistic 23.4° axial tilt
    const globeGroup = new THREE.Group();
    globeGroup.position.set(0, 0.14, 0);
    globeGroup.rotation.z = 0.41;
    globeGroup.rotation.x = 0.08;
    root.add(globeGroup);

    const GLOBE_R = 1.72;

    // 1. Dark ocean core (occludes far-side coastlines)
    const coreMat = new THREE.MeshBasicMaterial({ color: 0x08120d });
    globeGroup.add(new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R * 0.995, 48, 48), coreMat));

    // 2. Faint graticule (meridians + parallels)
    const grat: number[] = [];
    const segs = 72;
    for (const lat of [-60, -30, 0, 30, 60]) {
      for (let i = 0; i < segs; i++) {
        const a = latLonToVec3(lat, (i / segs) * 360 - 180, GLOBE_R * 1.001);
        const b = latLonToVec3(lat, ((i + 1) / segs) * 360 - 180, GLOBE_R * 1.001);
        grat.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    for (let j = 0; j < 12; j++) {
      const lon = (j / 12) * 360 - 180;
      for (let i = 0; i < 48; i++) {
        const a = latLonToVec3(-84 + (i / 48) * 168, lon, GLOBE_R * 1.001);
        const b = latLonToVec3(-84 + ((i + 1) / 48) * 168, lon, GLOBE_R * 1.001);
        grat.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }
    const gratGeo = new THREE.BufferGeometry();
    gratGeo.setAttribute('position', new THREE.Float32BufferAttribute(grat, 3));
    const gratMat = new THREE.LineBasicMaterial({ color: 0x2a4033, transparent: true, opacity: 0.16 });
    globeGroup.add(new THREE.LineSegments(gratGeo, gratMat));

    // 3. Real continents — Natural Earth coastlines as glowing polylines
    const coastMat = new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.82 });
    const coastGlowMat = new THREE.LineBasicMaterial({ color: 0xa3ff6f, transparent: true, opacity: 0.22 });
    for (const ring of EARTH_COASTS) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        pts.push(latLonToVec3(ring[i + 1] / 10, ring[i] / 10, GLOBE_R * 1.004));
      }
      if (pts.length < 3) continue;
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      globeGroup.add(new THREE.LineLoop(geo, coastMat));
      globeGroup.add(new THREE.LineLoop(geo.clone(), coastGlowMat));
    }

    // 4. Atmospheric fresnel rim (green → cyan)
    const atmoMat = new THREE.ShaderMaterial({
      vertexShader:
        'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'varying vec3 vN; void main(){ float i = pow(0.62 - dot(vN, vec3(0.0, 0.0, 1.0)), 2.6); vec3 c = mix(vec3(0.27, 0.84, 1.0), vec3(0.64, 1.0, 0.44), clamp(vN.y * 0.5 + 0.5, 0.0, 1.0)); gl_FragColor = vec4(c * i * 0.85, 1.0); }',
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(GLOBE_R * 1.16, 48, 48), atmoMat);
    globeGroup.add(atmo);

    // 5. Relay nodes + pulse rings
    const nodeLocal: THREE.Vector3[] = NODES.map((n) => latLonToVec3(n.lat, n.lon, GLOBE_R * 1.02));
    const nodeGeo = new THREE.OctahedronGeometry(0.045, 0);
    const nodeMeshes: THREE.Mesh[] = [];
    const pulseRings: { mesh: THREE.Mesh; phase: number }[] = [];
    const ringGeo = new THREE.RingGeometry(0.055, 0.075, 20);

    NODES.forEach((n, idx) => {
      const color = n.accent === 'green' ? 0xa3ff6f : 0x45d6ff;
      const mesh = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color }));
      mesh.position.copy(nodeLocal[idx]);
      mesh.userData.index = idx;
      globeGroup.add(mesh);
      nodeMeshes.push(mesh);

      if (idx % 2 === 0) {
        const rMesh = new THREE.Mesh(
          ringGeo,
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.5 })
        );
        rMesh.position.copy(nodeLocal[idx].clone().multiplyScalar(1.008));
        rMesh.lookAt(nodeLocal[idx].clone().multiplyScalar(2));
        globeGroup.add(rMesh);
        pulseRings.push({ mesh: rMesh, phase: idx * 0.7 });
      }
    });

    // Pin highlight ring
    const pinRing = new THREE.Mesh(
      new THREE.RingGeometry(0.07, 0.095, 24),
      new THREE.MeshBasicMaterial({ color: 0xa3ff6f, side: THREE.DoubleSide, transparent: true, opacity: 0 })
    );
    globeGroup.add(pinRing);

    // 6. Traffic arcs + traveling packets
    interface ArcInfo {
      line: THREE.Line;
      mat: THREE.LineBasicMaterial;
      base: number;
      a: number;
      b: number;
    }
    const arcs: ArcInfo[] = [];
    const packetGeo = new THREE.SphereGeometry(0.028, 8, 8);
    const packets: { curve: THREE.QuadraticBezierCurve3; mesh: THREE.Mesh; t: number; speed: number }[] = [];

    ARC_PAIRS.forEach(([aIdx, bIdx], i) => {
      const start = nodeLocal[aIdx];
      const end = nodeLocal[bIdx];
      const dist = start.distanceTo(end);
      const mid = start.clone().add(end).multiplyScalar(0.5).normalize()
        .multiplyScalar(GLOBE_R + Math.min(0.82, dist * 0.28));
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const isCyan = i % 3 === 0;
      const base = isCyan ? 0.36 : 0.26;
      const mat = new THREE.LineBasicMaterial({ color: isCyan ? 0x45d6ff : 0xa3ff6f, transparent: true, opacity: base });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(36)), mat);
      globeGroup.add(line);
      arcs.push({ line, mat, base, a: aIdx, b: bIdx });

      const pMesh = new THREE.Mesh(packetGeo, new THREE.MeshBasicMaterial({ color: isCyan ? 0x45d6ff : 0xa3ff6f }));
      globeGroup.add(pMesh);
      packets.push({ curve, mesh: pMesh, t: (i * 0.19) % 1, speed: 0.2 + (i % 4) * 0.06 });
    });

    // 7. Scanner sweep ring
    const scanMat = new THREE.MeshBasicMaterial({ color: 0xa3ff6f, transparent: true, opacity: 0.6 });
    const scanRing = new THREE.Mesh(new THREE.TorusGeometry(GLOBE_R * 1.07, 0.008, 8, 96), scanMat);
    scanRing.rotation.x = Math.PI / 2;
    scanRing.position.y = 0.14;
    root.add(scanRing);

    // 8. Orbital reticle rings
    const orbitOuter = new THREE.Group();
    orbitOuter.position.set(0, 0.14, 0);
    orbitOuter.rotation.x = Math.PI / 2 - 0.34;
    orbitOuter.rotation.y = 0.18;
    root.add(orbitOuter);
    orbitOuter.add(
      new THREE.Mesh(
        new THREE.RingGeometry(GLOBE_R * 1.32, GLOBE_R * 1.332, 96),
        new THREE.MeshBasicMaterial({ color: 0x26332b, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
      )
    );
    const ticks: number[] = [];
    for (let i = 0; i < 48; i++) {
      const ang = (i / 48) * Math.PI * 2;
      const major = i % 6 === 0;
      const rIn = GLOBE_R * (major ? 1.27 : 1.3);
      const rOut = GLOBE_R * (major ? 1.38 : 1.345);
      ticks.push(Math.cos(ang) * rIn, Math.sin(ang) * rIn, 0, Math.cos(ang) * rOut, Math.sin(ang) * rOut, 0);
    }
    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(ticks, 3));
    orbitOuter.add(new THREE.LineSegments(tickGeo, new THREE.LineBasicMaterial({ color: 0xa3ff6f, transparent: true, opacity: 0.4 })));

    const orbitInner = new THREE.Group();
    orbitInner.position.set(0, 0.14, 0);
    orbitInner.rotation.x = Math.PI / 2 + 0.52;
    orbitInner.rotation.y = -0.35;
    root.add(orbitInner);
    const iArcPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 54; i++) {
      const ang = (i / 54) * Math.PI * 1.35;
      iArcPts.push(new THREE.Vector3(Math.cos(ang) * GLOBE_R * 1.19, Math.sin(ang) * GLOBE_R * 1.19, 0));
    }
    orbitInner.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(iArcPts), new THREE.LineBasicMaterial({ color: 0x45d6ff, transparent: true, opacity: 0.36 })));

    // 9. Perspective grid floor + ambient dust
    const grid = new THREE.GridHelper(22, 34, 0x1e2b23, 0x0d1310);
    grid.position.set(0, -2.18, 0);
    (Array.isArray(grid.material) ? grid.material : [grid.material]).forEach((m) => {
      m.transparent = true;
      m.opacity = 0.5;
    });
    root.add(grid);

    const dustCount = 110;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 10.5;
      dustPos[i * 3 + 1] = (Math.random() - 0.5) * 6.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 5.5 - 1;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xa3ff6f, size: 0.022, transparent: true, opacity: 0.3 }));
    scene.add(dust);

    // ------------------------------------------------------------------ input
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dragging = false;
    let moved = false;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    let velY = 0;
    let dragTilt = 0;
    let resumeTimer = 0;
    let targetRotY: number | null = null;
    const finePointer = window.matchMedia('(pointer: fine)').matches;

    const pickNode = (clientX: number, clientY: number): number | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -(((clientY - rect.top) / rect.height) * 2 - 1);
      raycaster.setFromCamera(ndc, camera);
      raycaster.params.Points = { threshold: 0.1 };
      const hits = raycaster.intersectObjects(nodeMeshes, false);
      return hits.length > 0 ? (hits[0].object.userData.index as number) : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      moved = false;
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      velY = 0;
      renderer.domElement.setPointerCapture(e.pointerId);
      setCursorMode('grabbing');
    };

    const onPointerMove = (e: PointerEvent) => {
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > 5) moved = true;
        globeGroup.rotation.y += dx * 0.0052;
        velY = dx * 0.0052;
        dragTilt = Math.max(-0.28, Math.min(0.42, dragTilt + dy * 0.0026));
        lastX = e.clientX;
        lastY = e.clientY;
        targetRotY = null;
        if (pinRef.current !== null) pinNode(null);
        return;
      }
      if (!finePointer) return;
      const idx = pickNode(e.clientX, e.clientY);
      hoverRef.current = idx;
      setHoverNode((prev) => (prev === idx ? prev : idx));
      setCursorMode(idx !== null ? 'pointer' : 'grab');
      const el = tooltipRef.current;
      if (el) {
        const rect = container.getBoundingClientRect();
        el.style.transform = `translate(${e.clientX - rect.left}px, ${e.clientY - rect.top}px)`;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasDrag = moved;
      dragging = false;
      setCursorMode('grab');
      if (wasDrag) return;
      const idx = pickNode(e.clientX, e.clientY);
      if (idx !== null) {
        const p = nodeLocal[idx];
        targetRotY = globeGroup.rotation.y + shortAngle(globeGroup.rotation.y, -Math.atan2(p.x, p.z));
        resumeTimer = 0;
        pinNode(idx);
      } else {
        pinNode(null);
        resumeTimer = 2.2;
      }
    };

    const onPointerLeave = () => {
      hoverRef.current = null;
      setHoverNode(null);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pinRef.current !== null) pinNode(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('keydown', onKey);

    // ------------------------------------------------------------------ loop
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 600;
      const h = container.clientHeight || 500;
      camera.aspect = w / h;
      camera.position.z = w < 480 ? 8.1 : 6.7;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    handleResize();
    const ro = new ResizeObserver(handleResize);
    ro.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let curRotX = 0;
    let curRotY = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      // Spin: idle rotation + drag inertia, paused while pinned
      if (pinRef.current !== null && targetRotY !== null && !dragging) {
        const d = shortAngle(globeGroup.rotation.y, targetRotY);
        globeGroup.rotation.y += d * 0.09;
        if (Math.abs(d) < 0.002) {
          globeGroup.rotation.y = targetRotY;
          targetRotY = null;
        }
      } else if (!dragging) {
        if (resumeTimer > 0) {
          resumeTimer -= dt;
        } else {
          globeGroup.rotation.y += dt * 0.1 + velY;
        }
        velY *= 0.94;
      }
      globeGroup.rotation.x = 0.08 + dragTilt;

      orbitOuter.rotation.z -= dt * 0.08;
      orbitInner.rotation.z += dt * 0.12;
      dust.rotation.y -= dt * 0.015;

      // Scanner sweep
      const sweepNorm = Math.sin(elapsed * 0.72);
      const chord = Math.sqrt(Math.max(0.06, 1 - Math.pow(sweepNorm * 0.92, 2)));
      scanRing.position.y = 0.14 + sweepNorm * (GLOBE_R * 0.92);
      scanRing.scale.set(chord, chord, 1);
      scanMat.opacity = 0.16 + chord * 0.42;

      // Pulse rings + pin ring
      for (const pr of pulseRings) {
        const cycle = (elapsed * 0.85 + pr.phase) % 1;
        const s = 0.8 + cycle * 1.45;
        pr.mesh.scale.set(s, s, 1);
        (pr.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - cycle) * 0.5;
      }
      const pinIdx = pinRef.current;
      if (pinIdx !== null) {
        pinRing.visible = true;
        pinRing.position.copy(nodeLocal[pinIdx].clone().multiplyScalar(1.012));
        pinRing.lookAt(nodeLocal[pinIdx].clone().multiplyScalar(2));
        const pc = (elapsed * 1.4) % 1;
        pinRing.scale.setScalar(0.9 + pc * 1.1);
        (pinRing.material as THREE.MeshBasicMaterial).opacity = (1 - pc) * 0.85;
      } else {
        pinRing.visible = false;
      }

      // Packets
      for (const pk of packets) {
        pk.t = (pk.t + dt * pk.speed) % 1;
        pk.curve.getPoint(pk.t, pk.mesh.position);
      }

      // Node hover/pin highlighting
      const hot = hoverRef.current ?? pinRef.current;
      nodeMeshes.forEach((m, i) => {
        const target = i === hot ? 1.65 : 1;
        m.scale.lerp(new THREE.Vector3(target, target, target), 0.25);
      });
      for (const arc of arcs) {
        const connected = hot !== null && (arc.a === hot || arc.b === hot);
        arc.mat.opacity += ((connected ? 0.95 : arc.base) - arc.mat.opacity) * 0.2;
      }

      // Parallax (paused while dragging)
      if (!dragging) {
        curRotY += (mouseRef.current.x * 0.22 - curRotY) * 0.06;
        curRotX += (mouseRef.current.y * 0.12 - curRotX) * 0.06;
        root.rotation.y = curRotY;
        root.rotation.x = curRotX;
      }

      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('keydown', onKey);
      scene.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh ||
          obj instanceof THREE.Line ||
          obj instanceof THREE.LineSegments ||
          obj instanceof THREE.LineLoop ||
          obj instanceof THREE.Points
        ) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [pinNode]);

  const shownNode = pinned ?? hoverNode ?? (feedOffset % NODES.length);
  const activeNode = NODES[shownNode];
  const pinnedNode = pinned !== null ? NODES[pinned] : null;
  const feedRows = [
    TELEMETRY_FEED[feedOffset % TELEMETRY_FEED.length],
    TELEMETRY_FEED[(feedOffset + 1) % TELEMETRY_FEED.length],
    TELEMETRY_FEED[(feedOffset + 2) % TELEMETRY_FEED.length],
  ];

  return (
    <div
      className={`relative w-full h-[360px] sm:h-[440px] lg:h-[560px] select-none overflow-hidden rounded-[4px] ${
        cursorMode === 'grabbing' ? 'cursor-grabbing' : cursorMode === 'pointer' ? 'cursor-pointer' : 'cursor-grab'
      }`}
    >
      {/* Ambient depth glow behind the planet */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 46%, rgba(74, 222, 128, 0.08) 0%, rgba(69, 214, 255, 0.04) 30%, rgba(3, 4, 4, 0) 66%)',
        }}
      />

      {!webglFailed ? (
        <div ref={mountRef} className="w-full h-full" />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center"
          style={{
            transform: `perspective(900px) rotateX(${mouseOffset.y * -8}deg) rotateY(${mouseOffset.x * 10}deg)`,
            transition: 'transform 120ms ease-out',
          }}
        >
          <svg viewBox="0 0 420 420" className="w-[320px] sm:w-[400px] h-auto" fill="none" aria-label="Earth wireframe fallback">
            <circle cx="210" cy="210" r="145" stroke="#26332b" strokeWidth="1.2" />
            <circle cx="210" cy="210" r="180" stroke="#1F2A23" strokeWidth="1" strokeDasharray="4 6" />
            <ellipse cx="210" cy="210" rx="145" ry="52" stroke="#1e2b23" strokeWidth="1" />
            <ellipse cx="210" cy="210" rx="52" ry="145" stroke="#1e2b23" strokeWidth="1" />
            <path d="M120 148c14-18 34-24 52-18 10 4 8 16-4 20-16 6-20 18-8 26s4 18-12 16-26-22-24-34c1-5 0-6-4-10z" stroke="#4ADE80" strokeOpacity="0.8" />
            <path d="M238 120c22-6 44 4 50 22 4 14-8 22-22 20-18-2-24 10-14 22s2 26-14 22-20-28-14-46c4-14 2-36 14-40z" stroke="#4ADE80" strokeOpacity="0.8" />
            <path d="M176 252c16-8 36-4 44 8s2 30-14 34-38-4-42-18-2-18 12-24z" stroke="#4ADE80" strokeOpacity="0.7" />
            <path d="M122 156 Q210 92 296 172" stroke="#A3FF6F" strokeWidth="1.3" strokeOpacity="0.6" />
            <path d="M138 258 Q210 185 314 220" stroke="#45D6FF" strokeWidth="1.3" strokeOpacity="0.55" />
            <circle cx="122" cy="156" r="4" fill="#A3FF6F" />
            <circle cx="296" cy="172" r="4" fill="#45D6FF" />
            <circle cx="138" cy="258" r="3.5" fill="#45D6FF" />
            <circle cx="314" cy="220" r="3.5" fill="#A3FF6F" />
          </svg>
        </div>
      )}

      {/* Edge vignette into page background */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(ellipse at center, transparent 46%, #030404 96%)' }}
      />

      {/* Tooltip (hover) */}
      <div
        ref={tooltipRef}
        className={`absolute left-0 top-0 z-20 pointer-events-none transition-opacity duration-100 ${
          hoverNode !== null && pinned === null ? 'opacity-100' : 'opacity-0'
        }`}
        style={{ transform: 'translate(-9999px, -9999px)' }}
        aria-hidden="true"
      >
        {hoverNode !== null && (
          <div className="-translate-x-1/2 -translate-y-[130%] bg-[#0C100E]/95 border border-[#2A362E] rounded-[3px] px-3 py-2 font-mono text-[10px] shadow-[0_10px_28px_rgba(0,0,0,0.7)] whitespace-nowrap">
            <div className="text-[#E6F0E8] font-semibold">
              {NODES[hoverNode].label} <span className="text-[#84958B]">· {NODES[hoverNode].asn}</span>
            </div>
            <div className="text-[#45D6FF] mt-0.5">{NODES[hoverNode].ip}</div>
            <div className="text-[#84958B] mt-0.5">click to pin &amp; probe</div>
          </div>
        )}
      </div>

      {/* Top-right live node chip */}
      <div className="hidden sm:flex items-center gap-2.5 absolute top-4 right-3 px-2.5 py-1.5 bg-[#080A09]/90 border border-[#1F2A23] rounded-[3px] font-mono text-[10px] pointer-events-none">
        <span className={`w-1.5 h-1.5 rounded-full ${activeNode.accent === 'green' ? 'bg-[#A3FF6F]' : 'bg-[#45D6FF]'}`} />
        <span className="text-[#E6F0E8]">{activeNode.label}</span>
        <span className="text-[#45D6FF] tabular-nums">{activeNode.ip}</span>
        <span className="text-[#A3FF6F] tabular-nums">{activeNode.rtt}ms</span>
      </div>

      {/* Interaction legend */}
      <div className="hidden md:flex items-center gap-4 absolute bottom-5 left-2 font-mono text-[10px] text-[#84958B]/90 tracking-wider pointer-events-none">
        <span><span className="text-[#A3FF6F]">DRAG</span> SPIN</span>
        <span><span className="text-[#A3FF6F]">HOVER</span> INSPECT</span>
        <span><span className="text-[#A3FF6F]">CLICK</span> PIN &amp; PROBE</span>
        <span className="tabular-nums hidden lg:inline">GRID {activeNode.lat.toFixed(1)}° / {activeNode.lon.toFixed(1)}°</span>
      </div>

      {/* Floating card — pinned node actions OR live telemetry */}
      <div
        className="hidden sm:block absolute bottom-4 right-2 w-[290px] bg-[#080A09]/95 border border-[#1F2A23] rounded-[3px] overflow-hidden shadow-[0_18px_40px_rgba(0,0,0,0.65)] pointer-events-auto corner-brackets"
        style={{
          transform: `perspective(800px) rotateY(${-5 + mouseOffset.x * 4}deg) rotateX(${2 + mouseOffset.y * -3}deg)`,
          transition: 'transform 200ms ease-out',
        }}
      >
        {pinnedNode ? (
          <div>
            <div className="flex items-center justify-between px-3 py-2 border-b border-[#1F2A23] bg-[#0C100E]">
              <span className="font-mono text-[10px] tracking-[0.14em] text-[#A3FF6F] uppercase">
                Node pinned // {pinnedNode.label}
              </span>
              <button
                type="button"
                onClick={() => pinNode(null)}
                aria-label="Unpin node"
                className="p-1 text-[#84958B] hover:text-[#FF5555] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between gap-2">
                <span className="text-[#84958B]">ENDPOINT</span>
                <span className="text-[#45D6FF]">{pinnedNode.ip}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#84958B]">NETWORK</span>
                <span className="text-[#E6F0E8]">{pinnedNode.asn}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#84958B]">COORDS</span>
                <span className="text-[#E6F0E8] tabular-nums">
                  {pinnedNode.lat.toFixed(1)}°, {pinnedNode.lon.toFixed(1)}°
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 pt-2">
                <button
                  type="button"
                  onClick={() => openTool('network-diagnostics', pinnedNode.ip)}
                  className="flex items-center justify-between px-2.5 py-1.5 bg-[#030404] border border-[#A3FF6F]/45 text-[#A3FF6F] hover:bg-[#A3FF6F]/10 rounded-[2px] cursor-pointer"
                >
                  <span>Ping / Traceroute / MTR</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => openTool('ip-lookup', pinnedNode.ip)}
                    className="flex items-center justify-center gap-1 px-2 py-1.5 bg-[#030404] border border-[#1F2A23] text-[#E6F0E8] hover:border-[#45D6FF]/55 hover:text-[#45D6FF] rounded-[2px] cursor-pointer"
                  >
                    IP Intel <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openTool('port-scanner', pinnedNode.ip)}
                    className="flex items-center justify-center gap-1 px-2 py-1.5 bg-[#030404] border border-[#1F2A23] text-[#E6F0E8] hover:border-[#45D6FF]/55 hover:text-[#45D6FF] rounded-[2px] cursor-pointer"
                  >
                    Ports <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <p className="text-[9px] text-[#84958B] pt-1">Opens the live workspace — sign in to run probes.</p>
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between px-3 py-2 border-b border-[#1F2A23] bg-[#0C100E]">
              <span className="text-[9px] font-mono tracking-[0.14em] text-[#84958B] uppercase">
                Live data stream
              </span>
              <span className="flex items-center gap-1 text-[9px] font-mono text-[#A3FF6F]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#A3FF6F] animate-pulse" />
                LIVE DATA
              </span>
            </div>
            <div className="p-3 space-y-1.5 font-mono text-[10px] leading-tight">
              {feedRows.map((row, idx) => (
                <div
                  key={`${row.tag}-${idx}-${feedOffset}`}
                  className="flex items-start gap-1.5 truncate"
                  style={{ opacity: idx === 2 ? 1 : idx === 1 ? 0.8 : 0.55 }}
                >
                  <span className={`${row.tone} shrink-0`}>[{row.tag}]</span>
                  <span className="text-[#E6F0E8] truncate">{row.msg}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile pinned card */}
      {pinnedNode && (
        <div className="sm:hidden absolute bottom-2 inset-x-2 bg-[#080A09]/95 border border-[#1F2A23] rounded-[3px] p-3 font-mono text-[11px] space-y-2 pointer-events-auto">
          <div className="flex items-center justify-between">
            <span className="text-[#A3FF6F] uppercase text-[10px] tracking-wider">
              {pinnedNode.label} · {pinnedNode.ip}
            </span>
            <button type="button" onClick={() => pinNode(null)} aria-label="Unpin node" className="text-[#84958B] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => openTool('network-diagnostics', pinnedNode.ip)}
              className="px-2 py-2 bg-[#030404] border border-[#A3FF6F]/45 text-[#A3FF6F] rounded-[2px] cursor-pointer text-center"
            >
              Ping / MTR
            </button>
            <button
              type="button"
              onClick={() => openTool('ip-lookup', pinnedNode.ip)}
              className="px-2 py-2 bg-[#030404] border border-[#1F2A23] text-[#E6F0E8] rounded-[2px] cursor-pointer text-center"
            >
              IP Intel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
