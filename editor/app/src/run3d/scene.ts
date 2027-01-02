// The 3D view's 3D scene (three.js): the field, the robot and its moving parts, the path as a ribbon
// coloured by speed, and the cameras. World axes are the field frame's: metres, x towards the blue wall, z up.
// It draws only when something changed, so a paused run costs nothing.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { FieldFrame } from "../../../core/src/index.ts";
import { speedColour } from "../ui/draw.ts";
import type { FieldDoc } from "../model/project.ts";
import { stationAt, type Station } from "./stations.ts";
import { bumpsOf, groundHeight, type Bump } from "../sim/bump.ts";
import { buildChassis, type ChassisSize, type ChassisWheel } from "./chassis.ts";
import type { CondensedMesh } from "./condense.ts";
import { fieldPicture } from "./picture.ts";
import type { Model, Turn } from "./models.ts";
import type { PartOffset } from "./motion.ts";
import type { WheelPose } from "./wheels.ts";

export type CameraMode = "follow" | "field" | "top" | "driver";

export interface PathLine {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly v: ArrayLike<number>;
  /** The speed drawn as the fastest colour, m/s. */
  readonly top: number;
  readonly events: readonly { readonly x: number; readonly y: number }[];
}

/** A robot known only by where it was: a drum of its size in its colour, with its name over it. */
export interface Beside {
  readonly name: string;
  readonly colour: string;
  readonly radiusMeters: number;
  /** Where it goes. */
  readonly line: readonly { readonly x: number; readonly y: number }[];
}

export interface Pose3 {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  /** Up on a bump: how high, and the slope along the field's x and y. */
  readonly z?: number;
  readonly tiltX?: number;
  readonly tiltY?: number;
}

const RIBBON_METERS = 0.09;
const TOP_FOV = 12;
/** Pixels the Top camera leaves for the buttons above and the timeline below. */
const TOP_ROOM = 64;
const BOTTOM_ROOM = 120;
/** And round the field for its walls, metres. */
const WALL_ROOM = 0.6;
const EVENT_OFF = new THREE.Color("#34d399");
const EVENT_ON = new THREE.Color("#fbbf24");
const HIGHLIGHT = new THREE.Color("#fb923c");
const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** AdvantageScope's placement: each rotation in turn about the fixed axes, then the position. */
function placement(rotations: readonly Turn[] = [], position: readonly [number, number, number] = [0, 0, 0]): THREE.Matrix4 {
  const q = new THREE.Quaternion();
  for (const r of rotations) q.premultiply(new THREE.Quaternion().setFromAxisAngle(AXES[r.axis], THREE.MathUtils.degToRad(r.degrees)));
  return new THREE.Matrix4().compose(new THREE.Vector3(...position), q, new THREE.Vector3(1, 1, 1));
}

/** The robot marks the pixels it covers, so the path that shows faintly through the field doesn't show through it. */
const COVERS = { stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp } as const;
const NOT_COVERED = { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc } as const;

/** CAD colours are often pure red or blue, which glare on screen: a little less of both. */
function calm([r, g, b]: readonly [number, number, number]): THREE.Color {
  const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return new THREE.Color(r, g, b).lerp(new THREE.Color(grey, grey, grey), 0.18).multiplyScalar(0.85);
}

function meshOf(mesh: CondensedMesh, robot: boolean): THREE.Group {
  const group = new THREE.Group();
  for (const g of mesh.groups) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(g.normals, 4, true));
    const material = new THREE.MeshStandardMaterial({
      color: calm(g.colour),
      // CAD exports call everything fully metal or fully rough: held to what looks like a robot
      metalness: Math.min(0.6, g.metalness),
      roughness: Math.max(0.35, g.roughness),
      transparent: g.opacity < 1,
      opacity: g.opacity,
      depthWrite: g.opacity >= 1,
      side: THREE.DoubleSide,
      ...(robot ? COVERS : {}),
    });
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = robot && g.opacity >= 1;
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}

/** A name that always faces the camera. */
function label(name: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = "700 56px 'Figtree Variable', system-ui, sans-serif";
  ctx.font = font;
  [canvas.width, canvas.height] = [Math.ceil(ctx.measureText(name).width) + 32, 80];
  ctx.font = font; // a new size starts it afresh
  ctx.fillStyle = "rgba(15, 16, 18, 0.8)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(name, canvas.width / 2, canvas.height / 2 + 4);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, toneMapped: false }));
  sprite.scale.set((0.28 * canvas.width) / canvas.height, 0.28, 1);
  sprite.renderOrder = 2;
  return sprite;
}

function dispose(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Sprite) {
      o.material.map?.dispose();
      o.material.dispose();
    }
    if (!(o instanceof THREE.Mesh)) return;
    (o.geometry as THREE.BufferGeometry).dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      (m as THREE.MeshBasicMaterial).map?.dispose();
      (m as THREE.Material).dispose();
    }
  });
  root.removeFromParent();
}

interface Part {
  readonly group: THREE.Group;
  /** Where the part turns, in the robot's frame. */
  readonly pivot: THREE.Vector3;
}

export class RunScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.05, 120);
  private readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight("#fff4e2", 1.7);
  private readonly robot = new THREE.Group();
  private readonly robotAt = new THREE.Vector3();
  private field = new THREE.Group();
  private path = new THREE.Group();
  private parked = new THREE.Group();
  private beside = new THREE.Group();
  private besideRobots: THREE.Group[] = [];
  private markers: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private parts: Part[] = [];
  /** The plain chassis's wheels (none on a model: its wheels are part of its body). */
  private wheels: ChassisWheel[] = [];
  private mode: CameraMode = "follow";
  /** Whose side it is: the Driver camera stands behind this alliance's wall. */
  private frame: FieldFrame = "RED";
  private station: Station = 2;
  private fieldLength = 16.54;
  private fieldWidth = 8.07;
  private readonly fog = new THREE.Fog("#1b1c1e", 22, 60);
  private bumps: readonly Bump[] = [];
  private readonly resizer: ResizeObserver;
  private changed = true;

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.setAttribute("aria-label", "The robot driving the path, in 3D");
    this.renderer.domElement.setAttribute("role", "img");
    host.append(this.renderer.domElement);

    this.scene.background = new THREE.Color("#1b1c1e");
    const room = new RoomEnvironment();
    const maker = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = maker.fromScene(room, 0.04).texture;
    this.scene.environmentRotation.x = Math.PI / 2;
    this.scene.environmentIntensity = 0.32;
    maker.dispose();
    room.dispose();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.01;
    Object.assign(this.sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 1, far: 14 });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshBasicMaterial({ color: "#1b1c1e" }));
    floor.position.z = -0.03;
    this.scene.add(this.sun, this.sun.target, floor, this.robot, this.field, this.path);

    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 30;
    this.controls.addEventListener("change", () => (this.changed = true));
    this.setCamera("follow");

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.mode === "top") this.lookDown();
    this.changed = true;
  }

  /** The field's model, or without one the editor's field picture with the obstacles standing on it. */
  setField(model: Model | null, doc: FieldDoc): void {
    dispose(this.field);
    this.fieldLength = doc.lengthMeters;
    this.fieldWidth = doc.widthMeters;
    this.bumps = bumpsOf(doc);
    const field = new THREE.Group();
    if (model) {
      const body = meshOf(model.base, false);
      body.applyMatrix4(placement(model.config.rotations, model.config.position));
      field.add(body);
    } else {
      const carpet = new THREE.Mesh(new THREE.PlaneGeometry(doc.lengthMeters, doc.widthMeters), new THREE.MeshStandardMaterial({ color: "#5b6169", roughness: 1 }));
      carpet.receiveShadow = true;
      field.add(carpet);
      const { url, part } = fieldPicture();
      new THREE.TextureLoader().load(url, (t) => {
        const { width, height } = t.image as { width: number; height: number };
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        t.repeat.set(part.w / width, part.h / height);
        t.offset.set(part.x / width, 1 - (part.y + part.h) / height);
        carpet.material.map = t;
        carpet.material.color.set("#ffffff");
        carpet.material.needsUpdate = true;
        this.changed = true;
      });
      for (const b of this.bumps) {
        const side = new THREE.Shape([new THREE.Vector2(-b.halfLengthMeters, 0), new THREE.Vector2(b.halfLengthMeters, 0), new THREE.Vector2(0, b.heightMeters)]);
        const ramps = new THREE.Mesh(new THREE.ExtrudeGeometry(side, { depth: 2 * b.halfWidthMeters, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: b.x > 0 ? "#2c4f9e" : "#9e2f35", roughness: 0.9 }));
        ramps.rotation.x = Math.PI / 2;
        ramps.position.set(b.x, b.y + b.halfWidthMeters, 0);
        ramps.receiveShadow = true;
        field.add(ramps);
      }
      const wall = new THREE.MeshStandardMaterial({ color: "#aab4c2", roughness: 0.6, transparent: true, opacity: 0.55 });
      for (const o of doc.obstacles) {
        const shape = new THREE.Shape(o.polygon.map(([x, y]) => new THREE.Vector2(x, y)));
        field.add(new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.55, bevelEnabled: false }), wall.clone()));
      }
    }
    this.field = field;
    this.scene.add(field);
    this.changed = true;
  }

  /** The robot's model, or without one a plain swerve chassis of its size. */
  setRobot(model: Model | null, size: ChassisSize): void {
    for (const c of [...this.robot.children]) dispose(c);
    this.parts = [];
    this.wheels = [];
    if (model) {
      const place = placement(model.config.rotations, model.config.position);
      const base = meshOf(model.base, true);
      base.applyMatrix4(place);
      this.robot.add(base);
      model.parts.forEach((mesh, i) => {
        const body = meshOf(mesh, true);
        body.applyMatrix4(place);
        const group = new THREE.Group();
        group.matrixAutoUpdate = false;
        group.add(body);
        this.robot.add(group);
        // the config says what brings the part's joint to the origin, so the joint is that undone
        const c = model.config.components?.[i];
        const joint = place.clone().multiply(placement(c?.zeroedRotations, c?.zeroedPosition).invert());
        this.parts.push({ group, pivot: new THREE.Vector3().setFromMatrixPosition(joint) });
      });
    } else {
      const { group, wheels } = buildChassis(size, COVERS);
      this.robot.add(group);
      this.wheels = wheels;
    }
    this.changed = true;
  }

  /** Robots standing on the field, by their outlines. */
  setParked(outlines: readonly (readonly { readonly x: number; readonly y: number }[])[]): void {
    dispose(this.parked);
    this.parked = new THREE.Group();
    for (const outline of outlines) {
      const [x, y] = [outline.reduce((sum, p) => sum + p.x, 0) / outline.length, outline.reduce((sum, p) => sum + p.y, 0) / outline.length];
      const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)));
      const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: "#c8343c", roughness: 0.7 }));
      body.position.z = groundHeight(this.bumps, x, y);
      body.castShadow = true;
      this.parked.add(body);
    }
    this.scene.add(this.parked);
    this.changed = true;
  }

  /** Robots that move beside ours, and the lines they follow. */
  setBeside(robots: readonly Beside[]): void {
    dispose(this.beside);
    this.beside = new THREE.Group();
    this.besideRobots = robots.map(({ name, colour, radiusMeters, line }, i) => {
      const points = line.map((p) => new THREE.Vector3(p.x, p.y, 0.04 + groundHeight(this.bumps, p.x, p.y)));
      const dashes = new THREE.Group();
      for (let k = 1; k < points.length; k++) {
        const [a, b] = [points[k - 1]!, points[k]!];
        const length = a.distanceTo(b);
        if (length < 0.05) continue;
        const dash = new THREE.Mesh(new THREE.BoxGeometry(length * 0.7, 0.05, 0.015), new THREE.MeshBasicMaterial({ color: colour, toneMapped: false }));
        dash.position.copy(a).add(b).multiplyScalar(0.5);
        dash.quaternion.setFromUnitVectors(AXES.x, b.clone().sub(a).normalize());
        dashes.add(dash);
      }
      const robot = new THREE.Group();
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(radiusMeters, radiusMeters, 0.4, 40), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7, transparent: true, opacity: 0.85 }));
      drum.rotation.x = Math.PI / 2;
      drum.position.z = 0.25;
      const tag = label(name);
      tag.position.z = 0.75 + 0.35 * i; // both read when the robots meet
      robot.add(drum, tag);
      this.beside.add(dashes, robot);
      return robot;
    });
    this.scene.add(this.beside);
    this.changed = true;
  }

  /** Where each of them is now. */
  moveBeside(at: readonly { readonly x: number; readonly y: number }[]): void {
    this.besideRobots.forEach((r, i) => at[i] && r.position.set(at[i].x, at[i].y, groundHeight(this.bumps, at[i].x, at[i].y)));
    this.changed = true;
  }

  setPath(line: PathLine | null): void {
    dispose(this.path);
    this.path = new THREE.Group();
    this.markers = [];
    if (line && line.x.length > 1) {
      const n = line.x.length;
      const positions = new Float32Array(n * 6);
      const colours = new Float32Array(n * 6);
      const indices: number[] = [];
      const colour = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
        const [dx, dy] = [line.x[b]! - line.x[a]!, line.y[b]! - line.y[a]!];
        const k = RIBBON_METERS / 2 / (Math.hypot(dx, dy) || 1);
        const [lx, ly, rx, ry] = [line.x[i]! - dy * k, line.y[i]! + dx * k, line.x[i]! + dy * k, line.y[i]! - dx * k];
        positions.set([lx, ly, 0.02 + groundHeight(this.bumps, lx, ly), rx, ry, 0.02 + groundHeight(this.bumps, rx, ry)], i * 6);
        colour.setStyle(speedColour(line.v[i]! / line.top));
        colours.set([colour.r, colour.g, colour.b, colour.r, colour.g, colour.b], i * 6);
        if (i > 0) indices.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
      geometry.setIndex(indices);
      const look = { vertexColors: true, toneMapped: false, side: THREE.DoubleSide, transparent: true } as const;
      const seen = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ ...look, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      // faint where the field is in front of it (behind a hub)
      const hidden = new THREE.Mesh(geometry.clone(), new THREE.MeshBasicMaterial({ ...look, opacity: 0.22, depthTest: false, depthWrite: false, ...NOT_COVERED }));
      hidden.renderOrder = 1;
      this.path.add(seen, hidden);
      for (const e of line.events) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 40), new THREE.MeshBasicMaterial({ color: EVENT_OFF, toneMapped: false }));
        ring.position.set(e.x, e.y, 0.04 + groundHeight(this.bumps, e.x, e.y));
        this.markers.push(ring);
        this.path.add(ring);
      }
    }
    this.scene.add(this.path);
    this.changed = true;
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode;
    const p = this.robotAt;
    this.controls.enabled = mode !== "driver";
    // from above it is a plan: a long lens far up, nothing leaning over, and dragging moves it
    const top = mode === "top";
    Object.assign(this.camera, top ? { fov: TOP_FOV, near: 5, far: 200 } : { fov: 42, near: 0.05, far: 120 });
    this.camera.updateProjectionMatrix();
    this.scene.fog = top ? null : this.fog;
    this.controls.enableRotate = !top;
    this.controls.maxDistance = top ? 180 : 30;
    this.controls.minDistance = top ? 8 : 0.6;
    this.controls.mouseButtons.LEFT = top ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = top ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    if (mode === "follow") {
      this.controls.target.set(p.x, p.y, 0.25);
      this.camera.position.set(p.x + 1.7, p.y - 2.3, 1.7);
    } else if (mode === "field") {
      // far enough back for the field's length to fit across the window
      const back = (this.fieldLength * 0.6) / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.max(0.6, this.camera.aspect));
      this.controls.target.set(0, -0.6, 0);
      this.camera.position.set(0, -back * 0.72, back * 0.72);
    } else if (top) {
      this.lookDown();
    } else {
      const at = stationAt(this.station, this.frame, this.fieldLength);
      this.camera.position.set(at.x, at.y, 1.75);
    }
    this.changed = true;
  }

  /** Whose side the run is on, and which of its driver stations to watch from. Only the Driver camera moves for it. */
  setStation(station: Station, frame: FieldFrame): void {
    if (station === this.station && frame === this.frame) return;
    this.station = station;
    this.frame = frame;
    if (this.mode === "driver") this.setCamera("driver");
  }

  /** The field from straight above, the way up the editor has it, in the room the buttons and the timeline leave. */
  private lookDown(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w === 0 || h === 0) return;
    const perMeter = Math.max(1, Math.min(w / (this.fieldLength + 2 * WALL_ROOM), (h - TOP_ROOM - BOTTOM_ROOM) / (this.fieldWidth + 2 * WALL_ROOM)));
    const up = h / perMeter / 2 / Math.tan(THREE.MathUtils.degToRad(TOP_FOV / 2));
    const y = (TOP_ROOM - BOTTOM_ROOM) / 2 / perMeter;
    this.controls.target.set(0, y, 0);
    this.camera.position.set(0, y - up * 1e-4, up); // a hair south, so north is up
  }

  /** Lights a part up (null: none), so the user can see which one a number means. */
  highlight(part: number | null): void {
    this.parts.forEach((p, i) =>
      p.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const material = o.material as THREE.MeshStandardMaterial;
          material.emissive.copy(HIGHLIGHT);
          material.emissiveIntensity = i === part ? 0.7 : 0;
        }
      }),
    );
    this.changed = true;
  }

  /** The robot at a pose, its parts moved, and which of the path's events have fired. */
  showRobot(shown: boolean): void {
    this.robot.visible = shown;
  }

  setRun(pose: Pose3, offsets: readonly PartOffset[], fired: readonly boolean[], carriedBy: Readonly<Record<number, number>> = {}, wheels: readonly WheelPose[] = []): void {
    const by = new THREE.Vector3(pose.x - this.robotAt.x, pose.y - this.robotAt.y, 0);
    this.robotAt.set(pose.x, pose.y, 0);
    this.robot.position.copy(this.robotAt);
    this.robot.position.z = pose.z ?? 0;
    const up = new THREE.Vector3(-(pose.tiltX ?? 0), -(pose.tiltY ?? 0), 1).normalize();
    this.robot.quaternion.setFromUnitVectors(AXES.z, up).multiply(new THREE.Quaternion().setFromAxisAngle(AXES.z, pose.heading));
    if (this.mode === "follow") {
      this.camera.position.add(by);
      this.controls.target.add(by);
    }
    this.sun.position.set(pose.x + 2.2, pose.y - 2.6, 7);
    this.sun.target.position.copy(this.robotAt);
    this.parts.forEach(({ group, pivot }, i) => {
      const o = offsets[i];
      if (!o) return;
      const rad = THREE.MathUtils.degToRad;
      const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rad(o.turn.x), rad(o.turn.y), rad(o.turn.z)));
      group.matrix
        .makeTranslation(pivot.x + o.slide.x, pivot.y + o.slide.y, pivot.z + o.slide.z)
        .multiply(turn)
        .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
      group.matrixWorldNeedsUpdate = true;
    });
    // then each carried part goes where its carrier went (own first, so the order of the parts doesn't matter)
    const own = this.parts.map((p) => p.group.matrix.clone());
    this.parts.forEach(({ group }, i) => {
      for (let c = carriedBy[i], n = 0; c !== undefined && own[c] && n < own.length; c = carriedBy[c], n++) group.matrix.premultiply(own[c]);
    });
    this.wheels.forEach(({ steer, roll }, i) => {
      steer.rotation.z = wheels[i]?.steer ?? 0;
      roll.rotation.y = wheels[i]?.roll ?? 0;
    });
    this.markers.forEach((m, i) => m.material.color.copy(fired[i] ? EVENT_ON : EVENT_OFF));
    this.changed = true;
  }

  /** Once per animation frame. */
  draw(): void {
    if (this.mode === "driver") this.camera.lookAt(this.robotAt.x, this.robotAt.y, 0.3);
    else this.controls.update();
    if (!this.changed) return;
    this.changed = false;
    this.renderer.render(this.scene, this.camera);
  }

  /** What one frame draws (for the tests and for tuning). */
  get triangles(): number {
    return this.renderer.info.render.triangles;
  }

  dispose(): void {
    this.resizer.disconnect();
    this.controls.dispose();
    dispose(this.field);
    dispose(this.path);
    dispose(this.beside);
    dispose(this.robot);
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
