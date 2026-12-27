// The viewer's 3D view: the editor's own 3D scene (app/src/run3d), with the robot and the field this page can get.

import { flipPoint, type FieldFrame } from "../../../core/src/index.ts";
import type { CondensedMesh } from "../../../app/src/run3d/condense.ts";
import type { Model } from "../../../app/src/run3d/models.ts";
import { unpack } from "../../../app/src/run3d/pack.ts";
import { setFieldPicture } from "../../../app/src/run3d/picture.ts";
import { runOnField, runPoseAt } from "../../../app/src/run3d/run.ts";
import { RunScene, type CameraMode } from "../../../app/src/run3d/scene.ts";
import { wheelsAt, wheelTrack, type WheelTrack } from "../../../app/src/run3d/wheels.ts";
import type { SimPreview } from "../../../app/src/sim/preview.ts";
import type { ViewData, ViewLeg, ViewRun } from "../wire.ts";

/** The field's part of the editor's picture, as a data: URL (build.mjs). */
declare const FIELD_PICTURE: string;

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Our robot, once in a page. `read` gets its file, base64. */
let ours: Promise<Model> | null = null;
function ourRobot(read: () => Promise<string>): Promise<Model> {
  ours ??= read()
    .then((file) => unpack(bytes(file).buffer))
    .then(({ config, meshes }: { config: unknown; meshes: CondensedMesh[] }): Model => ({
      kind: "robot",
      name: "5712's 2026 robot",
      signature: "",
      config: config as Model["config"],
      base: meshes[0]!,
      parts: meshes.slice(1),
    }))
    .catch((e: unknown) => {
      ours = null;
      throw e;
    });
  return ours;
}

export class Stage3D {
  private readonly scene: RunScene;
  private readonly frame: FieldFrame;
  private leg: ViewLeg | null = null;
  private run: ViewRun | null = null;
  private wheels: WheelTrack = [];
  private gone = false;

  /** Throws where the browser can't draw 3D. */
  constructor(host: HTMLElement, private readonly data: ViewData, readRobot: () => Promise<string>) {
    this.scene = new RunScene(host);
    this.frame = data.view.alliance === "red" ? data.project.settings.redFrame : "BLUE";
    const picture = new Image();
    picture.onload = () => {
      if (this.gone) return;
      setFieldPicture(FIELD_PICTURE, { x: 0, y: 0, w: picture.naturalWidth, h: picture.naturalHeight });
      this.scene.setField(null, data.project.field);
    };
    picture.src = FIELD_PICTURE;
    this.scene.setRobot(null, this.size());
    // a plain chassis until our robot is here, and if it never comes
    if (data.ourRobot) ourRobot(readRobot).then((model) => this.gone || this.scene.setRobot(model, this.size()), () => {});
    this.scene.setStation(2, this.frame);
  }

  private size() {
    const { robot } = this.data.project;
    return {
      bumperLengthMeters: robot.bumperLengthMeters,
      bumperWidthMeters: robot.bumperWidthMeters,
      moduleHalfMeters: robot.config.moduleRadiusMeters / Math.SQRT2,
      wheelRadiusMeters: robot.config.wheelRadiusMeters,
    };
  }

  /** The robot `into` seconds into a leg. */
  show(leg: ViewLeg, into: number): void {
    if (leg !== this.leg) {
      this.leg = leg;
      this.run = runOnField(leg.run as SimPreview, this.frame);
      const { moduleHalfMeters, wheelRadiusMeters } = this.size();
      this.wheels = wheelTrack(this.run, moduleHalfMeters, wheelRadiusMeters);
      const { x, y, v } = leg.analysis.stations;
      const line = Array.from(x, (px, i) => flipPoint(this.frame, { x: px, y: y[i]! }));
      this.scene.setPath({ x: line.map((p) => p.x), y: line.map((p) => p.y), v, top: this.data.project.robot.config.maxWheelMetersPerSecond, events: [] });
    }
    this.scene.setRun(runPoseAt(this.run!, into), [], [], {}, wheelsAt(this.wheels, this.run!, into));
  }

  camera(mode: CameraMode): void {
    this.scene.setCamera(mode);
  }

  /** Once per animation frame. */
  draw(): void {
    this.scene.draw();
  }

  dispose(): void {
    this.gone = true;
    this.scene.dispose();
  }
}
