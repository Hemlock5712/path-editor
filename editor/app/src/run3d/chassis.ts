// The robot when there is no model: a plain swerve chassis built to the robot settings' bumpers, module spacing and
// wheels. It is open on top and its bumpers are see-through, so its wheels can be seen steering and rolling.

import * as THREE from "three";
import { MODULES } from "./wheels.ts";

export interface ChassisSize {
  readonly bumperLengthMeters: number;
  readonly bumperWidthMeters: number;
  /** Front to back and side to side, from the centre to each wheel. */
  readonly moduleHalfMeters: number;
  readonly wheelRadiusMeters: number;
}

export interface ChassisWheel {
  /** Turns about z to steer. */
  readonly steer: THREE.Group;
  /** Turns about y to roll. */
  readonly roll: THREE.Group;
}

/** Bumper: foam and plywood, in from the outside. */
const BUMPER = 0.08;
const BUMPER_Z = [0.06, 0.185] as const;
const RAIL = 0.02;
const RAIL_Z = [0.105, 0.13] as const;

function roundedRect(length: number, width: number, radius: number): THREE.Vector2[] {
  const r = Math.min(radius, length / 2, width / 2);
  const shape = new THREE.Shape();
  shape.absarc(length / 2 - r, width / 2 - r, r, 0, Math.PI / 2);
  shape.absarc(r - length / 2, width / 2 - r, r, Math.PI / 2, Math.PI);
  shape.absarc(r - length / 2, r - width / 2, r, Math.PI, 1.5 * Math.PI);
  shape.absarc(length / 2 - r, r - width / 2, r, 1.5 * Math.PI, 2 * Math.PI);
  return shape.getPoints(8);
}

/** `mark` goes on every material (the scene's stencil settings). */
export function buildChassis(size: ChassisSize, mark: THREE.MeshStandardMaterialParameters): { group: THREE.Group; wheels: ChassisWheel[] } {
  const group = new THREE.Group();
  const { bumperLengthMeters: length, bumperWidthMeters: width, moduleHalfMeters: half, wheelRadiusMeters: radius } = size;
  const paint = (color: string, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...mark });
  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, at: readonly [number, number, number] = [0, 0, 0]) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(...at);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const box = (l: number, w: number, z0: number, z1: number, x: number, y: number, material: THREE.Material) => add(group, new THREE.BoxGeometry(l, w, z1 - z0), material, [x, y, (z0 + z1) / 2]);

  const metal = paint("#aeb6c1", 0.4, 0.5);
  const dark = paint("#23272f", 0.6);
  const black = paint("#15171b", 0.9);

  // the bumpers: a soft-edged ring, see-through
  const bumpers = paint("#3b7bf0", 0.6);
  Object.assign(bumpers, { transparent: true, opacity: 0.42, depthWrite: false });
  const ring = new THREE.Shape(roundedRect(length - 0.024, width - 0.024, 0.045));
  ring.holes.push(new THREE.Path(roundedRect(length - 2 * BUMPER + 0.024, width - 2 * BUMPER + 0.024, 0.012).reverse()));
  const soft = { bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 4, curveSegments: 8 };
  add(group, new THREE.ExtrudeGeometry(ring, { depth: BUMPER_Z[1] - BUMPER_Z[0] - 0.024, ...soft }), bumpers, [0, 0, BUMPER_Z[0] + 0.012]);

  // the frame inside them, and a floor that leaves the corners to the modules
  const [fl, fw] = [length - 2 * BUMPER, width - 2 * BUMPER];
  for (const side of [1, -1]) {
    box(fl, RAIL, ...RAIL_Z, 0, side * (fw - RAIL) / 2, metal);
    box(RAIL, fw - 2 * RAIL, ...RAIL_Z, side * (fl - RAIL) / 2, 0, metal);
  }
  const clear = Math.max(0.1, 2 * (half - 1.5 * radius));
  box(fl - 2 * RAIL, clear, 0.07, 0.078, 0, 0, dark);
  box(clear, fw - 2 * RAIL, 0.07, 0.0779, 0, 0, dark);

  // what every robot has: a battery at the back, a power panel and a controller
  const deck = 0.078;
  box(clear * 0.24, clear * 0.5, deck, deck + 0.13, -clear * 0.32, 0, black);
  box(clear * 0.24, clear * 0.5, deck + 0.13, deck + 0.142, -clear * 0.32, 0, paint("#c23b3b"));
  box(clear * 0.3, clear * 0.36, deck, deck + 0.035, clear * 0.05, -clear * 0.25, paint("#3b424e"));
  box(clear * 0.26, clear * 0.3, deck, deck + 0.03, clear * 0.05, clear * 0.25, paint("#d9dee6", 0.5));

  // which way is front
  const arrow = new THREE.Shape([[0.05, 0], [-0.03, 0.05], [-0.01, 0], [-0.03, -0.05]].map(([x, y]) => new THREE.Vector2(x!, y!)));
  add(group, new THREE.ExtrudeGeometry(arrow, { depth: 0.006, bevelEnabled: false }), paint("#fbbf24"), [clear * 0.4, 0, deck]);

  const wheelWidth = 0.038;
  const across = (r: number, w: number, segments = 32) => new THREE.CylinderGeometry(r, r, w, segments); // along y, as an axle is
  const tread = paint("#1b1d22", 0.95);
  const hub = paint("#e2e6ec", 0.45, 0.3);
  const wheels = MODULES.map(([a, b]): ChassisWheel => {
    const module = new THREE.Group();
    module.position.set(a * half, b * half, 0);
    group.add(module);
    // two motors standing on the module's inner sides
    for (const [dx, dy] of [[-a, 0.15 * b], [0.15 * a, -b]] as const) {
      const motor = add(module, new THREE.CylinderGeometry(0.026, 0.026, 0.07, 24), dark, [dx * (radius + 0.045), dy * (radius + 0.045), 0.155]);
      motor.rotation.x = Math.PI / 2;
      const cap = add(module, new THREE.CylinderGeometry(0.012, 0.012, 0.004, 16), metal, [dx * (radius + 0.045), dy * (radius + 0.045), 0.192]);
      cap.rotation.x = Math.PI / 2;
    }
    const steer = new THREE.Group();
    module.add(steer);
    // a fork each side of the wheel, joined by the gear it steers with
    for (const side of [1, -1]) add(steer, new THREE.BoxGeometry(0.036, 0.007, radius + 0.03), metal, [0, side * (wheelWidth / 2 + 0.008), radius + (radius + 0.03) / 2 - 0.012]);
    add(steer, new THREE.TorusGeometry(radius * 0.95, 0.006, 8, 40), metal, [0, 0, 2 * radius + 0.012]);
    const roll = new THREE.Group();
    roll.position.z = radius;
    steer.add(roll);
    add(roll, across(radius, wheelWidth), tread);
    // the hub and its spokes stand a little proud, so the rolling shows
    add(roll, across(radius * 0.72, wheelWidth + 0.003), hub);
    for (let i = 0; i < 3; i++) add(roll, new THREE.BoxGeometry(radius * 1.3, wheelWidth + 0.007, radius * 0.16), dark).rotation.y = (i * Math.PI) / 3;
    // and a coloured bar across the tread, seen from above
    add(roll, new THREE.BoxGeometry(radius * 0.22, wheelWidth, 0.003), paint("#fbbf24"), [0, 0, radius]);
    return { steer, roll };
  });
  return { group, wheels };
}
