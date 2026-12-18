/**
 * Stateful spatial action planner: edge-triggers tilt classification and dedupes
 * identical commands across consecutive updates.
 */
import type {
  PaneRect,
  SpatialActionPlan,
  SpatialActionTarget,
  SpatialSnapshot,
  TmuxAction,
} from "../contracts.ts";
import { actionSignature, actionsForSnapshot, classifyTilt } from "./actions.ts";

export { actionSignature } from "./actions.ts";

export interface SpatialActionPlannerContext {
  /** Explicit target override; falls back to the constructor target provider. */
  target?: SpatialActionTarget;
  inCopyMode?: boolean;
  paneRects?: PaneRect[];
  windowSize?: { width: number; height: number };
}

export interface SpatialActionPlannerOptions {
  /** Default target resolver used when `update` omits `ctx.target`. */
  target?: (snapshot: SpatialSnapshot) => SpatialActionTarget;
  /** Initial previous tilt class (same vocabulary as mapTiltAction). */
  previousTiltClass?: string | null;
}

/**
 * Maintains previous tilt class and previous action signatures.
 *
 * Dedupe semantics: an action is emitted only if its signature was not present in
 * the immediately preceding update's computed actions. Suppressed actions still
 * count as present, so repeated identical snapshots keep returning an empty plan;
 * when a command disappears (button re-press, nav/touch change that removes it,
 * stick direction/step change) its signature leaves the set and can fire again.
 * Dedupe is strictly by resolved action signature: a nav or touch change that
 * resolves to the exact same argv is intentionally suppressed until it clears.
 * Tilt is additionally edge-triggered by the tilt class stored on the planner.
 */
export class SpatialActionPlanner {
  private readonly targetProvider: ((snapshot: SpatialSnapshot) => SpatialActionTarget) | undefined;
  private previousTiltClass: string | null;
  private previousSignatures = new Set<string>();

  constructor(opts: SpatialActionPlannerOptions = {}) {
    this.targetProvider = opts.target;
    this.previousTiltClass = opts.previousTiltClass ?? null;
  }

  /** Tilt class recorded on the most recent update (null before first update). */
  get tiltClass(): string | null {
    return this.previousTiltClass;
  }

  /** Clear dedupe and tilt edge-trigger state. */
  reset(): void {
    this.previousTiltClass = null;
    this.previousSignatures = new Set();
  }

  /**
   * Map one snapshot and return only newly triggered actions. Held entries track
   * emitted stick actions; suppressed duplicates report no held entry.
   */
  update(snapshot: SpatialSnapshot, ctx: SpatialActionPlannerContext = {}): SpatialActionPlan {
    const target = ctx.target ?? this.targetProvider?.(snapshot);
    if (target === undefined) {
      throw new Error("SpatialActionPlanner.update requires ctx.target or a target option");
    }

    const raw = actionsForSnapshot(snapshot, target, {
      previousTiltClass: this.previousTiltClass,
      inCopyMode: ctx.inCopyMode,
      paneRects: ctx.paneRects,
      windowSize: ctx.windowSize,
    });

    // `actionsForSnapshot` appends stick actions last and emits one `held` entry per
    // kept stick action, so held entries align with the trailing held.length actions.
    const nonStickCount = raw.actions.length - raw.held.length;
    const emitted: TmuxAction[] = [];
    const nextSignatures = new Set<string>();
    const emittedSignatures = new Set<string>();
    const emittedFlags: boolean[] = [];

    raw.actions.forEach((action, index) => {
      const sig = actionSignature(action);
      nextSignatures.add(sig);
      if (this.previousSignatures.has(sig) || emittedSignatures.has(sig)) {
        emittedFlags.push(false);
        return;
      }
      emittedSignatures.add(sig);
      emittedFlags.push(true);
      emitted.push(action);
    });

    const held = raw.held.filter((_, index) => emittedFlags[nonStickCount + index] === true);

    this.previousSignatures = nextSignatures;
    this.previousTiltClass = classifyTilt(snapshot);
    return { actions: emitted, held };
  }
}
