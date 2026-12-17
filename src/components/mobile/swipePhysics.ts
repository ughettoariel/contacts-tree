import { applyRubberband } from '../canvasGestures';

export type SwipeSide = 'trailing' | 'leading';
export type SwipeAxisLock = 'pending' | 'horizontal' | 'vertical';

export const SWIPE_LOCK_THRESHOLD_PX = 8;
export const SWIPE_HORIZONTAL_BIAS = 1.15;
export const SWIPE_SNAP_RATIO = 0.38;
export const SWIPE_FLICK_VELOCITY_PX_PER_SEC = 420;
export const SWIPE_ACTION_WIDTH_PX = 68;
export const SWIPE_SINGLE_ACTION_WIDTH_PX = 78;

export function getTrayWidth(actionCount: number): number {
  if (actionCount <= 0) {
    return 0;
  }
  return actionCount === 1 ? SWIPE_SINGLE_ACTION_WIDTH_PX : actionCount * SWIPE_ACTION_WIDTH_PX;
}

/**
 * Decides whether a pointer movement locks to horizontal card swiping or yields
 * to vertical list scrolling. Horizontal requires clearly stronger X motion so
 * scrolling inside a bottom sheet never accidentally reveals card actions.
 */
export function resolveSwipeAxisLock(deltaX: number, deltaY: number): SwipeAxisLock {
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  if (Math.max(absX, absY) < SWIPE_LOCK_THRESHOLD_PX) {
    return 'pending';
  }
  if (absX > absY * SWIPE_HORIZONTAL_BIAS) {
    return 'horizontal';
  }
  return 'vertical';
}

/**
 * Computes the visual translateX offset for a swipeable row, applying elastic
 * rubber-band resistance past the revealed tray widths or toward a disabled side.
 */
export function computeSwipeVisualOffset(
  rawOffsetX: number,
  trailingWidth: number,
  leadingWidth: number,
): number {
  if (rawOffsetX < 0) {
    if (trailingWidth <= 0) {
      return Math.round(applyRubberband(rawOffsetX, 42, 0.22));
    }
    if (rawOffsetX < -trailingWidth) {
      const overshoot = rawOffsetX + trailingWidth;
      return Math.round(-trailingWidth + applyRubberband(overshoot, 96, 0.35));
    }
    return Math.round(rawOffsetX);
  }

  if (rawOffsetX > 0) {
    if (leadingWidth <= 0) {
      return Math.round(applyRubberband(rawOffsetX, 42, 0.22));
    }
    if (rawOffsetX > leadingWidth) {
      const overshoot = rawOffsetX - leadingWidth;
      return Math.round(leadingWidth + applyRubberband(overshoot, 96, 0.35));
    }
    return Math.round(rawOffsetX);
  }

  return 0;
}

/**
 * Projects release velocity using Apple's exponential deceleration curve to decide
 * which resting state (`trailing`, `leading`, or closed `null`) the row snaps to.
 */
export function resolveSwipeSnapSide(
  offsetX: number,
  velocityXPxPerSec: number,
  trailingWidth: number,
  leadingWidth: number,
  previouslyOpenSide: SwipeSide | null,
): SwipeSide | null {
  const projectedOffset = offsetX + (velocityXPxPerSec / 1000) * (0.985 / (1 - 0.985));

  // If the card started open and the user flicked back toward closed, honor closure immediately.
  if (
    previouslyOpenSide === 'trailing' &&
    velocityXPxPerSec > SWIPE_FLICK_VELOCITY_PX_PER_SEC
  ) {
    return null;
  }
  if (
    previouslyOpenSide === 'leading' &&
    velocityXPxPerSec < -SWIPE_FLICK_VELOCITY_PX_PER_SEC
  ) {
    return null;
  }

  if (trailingWidth > 0) {
    const trailingThreshold = trailingWidth * SWIPE_SNAP_RATIO;
    if (
      offsetX <= -trailingThreshold ||
      (velocityXPxPerSec < -SWIPE_FLICK_VELOCITY_PX_PER_SEC && offsetX < -16) ||
      projectedOffset <= -trailingWidth * 0.65
    ) {
      return 'trailing';
    }
  }

  if (leadingWidth > 0) {
    const leadingThreshold = leadingWidth * SWIPE_SNAP_RATIO;
    if (
      offsetX >= leadingThreshold ||
      (velocityXPxPerSec > SWIPE_FLICK_VELOCITY_PX_PER_SEC && offsetX > 16) ||
      projectedOffset >= leadingWidth * 0.65
    ) {
      return 'leading';
    }
  }

  return null;
}
