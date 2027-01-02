// The player's 3D view: the editor's own 3D scene (run3d/), with the robot and field whoever shows it can get.

import { flipPoint, type FieldFrame } from "../../../core/src/index.ts";
import type { Model } from "../run3d/models.ts";
import { runOnField, runPoseAt } from "../run3d/run.ts";
import { RunScene, type CameraMode } from "../run3d/scene.ts";
import { wheelsAt, wheelTrack, type WheelTrack } from "../run3d/wheels.ts";
import type { SimPreview } from "../sim/preview.ts";
import { coloursOf, partnerAt, partnerName, type Partner } from "./partners.ts";
import type { DrivenAs, Scene, Stage } from "./player.ts";
import type { ViewLeg, ViewRun } from "./wire.ts";

/** What to load for it. A model that doesn't come leaves the plain one: a chassis of the right size, the field drawn. */
export interface StageModels {
  /** The field's model, or null for its picture (run3d/picture.ts), set by the time this is done. */
  readonly field: () => Promise<Model | null>;
  /** The robot's; null for the plain chassis. */
  readonly robot: (() => Promise<Model | null>) | null;
}

export class Stage3D implements Stage {
  private readonly scene: RunScene;
  private readonly frame: FieldFrame;
  private leg: ViewLeg | null = null;
  private hidden = false;
  private run: ViewRun | null = null;
  private wheels: WheelTrack = [];
  private gone = false;
  private on: DrivenAs | undefined;
  private robotModel: Model | null = null;
  private beside: readonly Partner[] = [];

  /** Throws where the browser can't draw 3D. */
  constructor(host: HTMLElement, private readonly data: Scene, load: StageModels) {
    this.scene = new RunScene(host);
    this.frame = data.alliance === "blue" ? data.project.settings.blueFrame : "RED";
    const none = () => {};
    load.field().then((model) => this.gone || this.scene.setField(model, data.project.field), none);
    this.scene.setRobot(null, this.size());
    load.robot?.().then((model) => {
      if (this.gone || !model) return;
      this.robotModel = model;
      this.dress();
    }, none);
    this.scene.setStation(2, this.frame);
  }

  /** The model only fits the robot it is of. */
  private dress(): void {
    const [is, was] = [this.on?.robot ?? this.data.project.robot, this.data.project.robot];
    const same = is.bumperLengthMeters === was.bumperLengthMeters && is.bumperWidthMeters === was.bumperWidthMeters;
    this.scene.setRobot(same ? this.robotModel : null, this.size());
  }

  private size() {
    const robot = this.on?.robot ?? this.data.project.robot;
    return {
      bumperLengthMeters: robot.bumperLengthMeters,
      bumperWidthMeters: robot.bumperWidthMeters,
      moduleHalfMeters: robot.config.moduleRadiusMeters / Math.SQRT2,
      wheelRadiusMeters: robot.config.wheelRadiusMeters,
    };
  }

  /** The robot `into` seconds into a leg. */
  show(leg: ViewLeg, into: number, on?: DrivenAs): void {
    if (on !== this.on) {
      this.on = on;
      this.dress();
      this.scene.setParked((on?.parked ?? []).map((o) => o.polygon.map(([x, y]) => flipPoint(this.frame, { x, y }))));
    }
    if (this.hidden) this.scene.showRobot(true);
    this.hidden = false;
    if (leg !== this.leg) {
      this.leg = leg;
      this.run = runOnField(leg.run as SimPreview, this.frame);
      const { moduleHalfMeters, wheelRadiusMeters } = this.size();
      this.wheels = wheelTrack(this.run, moduleHalfMeters, wheelRadiusMeters);
      const { x, y, v } = leg.analysis.stations;
      const line = Array.from(x, (px, i) => flipPoint(this.frame, { x: px, y: y[i]! }));
      this.scene.setPath({ x: line.map((p) => p.x), y: line.map((p) => p.y), v, top: (on?.robot ?? this.data.project.robot).config.maxWheelMetersPerSecond, events: [] });
    }
    this.scene.setRun(runPoseAt(this.run!, into), [], [], {}, wheelsAt(this.wheels, this.run!, into));
  }

  alone(): void {
    if (this.leg === null && this.hidden) return;
    [this.leg, this.hidden] = [null, true];
    this.scene.setPath({ x: [], y: [], v: new Float64Array(), top: 1, events: [] });
    this.scene.showRobot(false);
  }

  partners(partners: readonly Partner[], t: number): void {
    const at = (p: { readonly x: number; readonly y: number }) => flipPoint(this.frame, p);
    if (partners !== this.beside && partners.length + this.beside.length > 0) {
      const colours = coloursOf(partners);
      this.scene.setBeside(partners.map((p, i) => ({ name: partnerName(p), colour: colours[i]!, radiusMeters: (p.lengthMeters + p.widthMeters) / 4, line: p.path.map(at) })));
    }
    this.beside = partners;
    if (partners.length > 0) this.scene.moveBeside(partners.map((p) => at(partnerAt(p, t))));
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
