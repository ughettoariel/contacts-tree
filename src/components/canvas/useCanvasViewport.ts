import { useCallback, useEffect, useRef, useState, type RefObject, type WheelEvent } from 'react';
import type { Contact, NodePosition, NodePositionMap } from '../../core';
import { clampNumber } from '../canvasGestures';
import {
  CARD_HALF_HEIGHT,
  CARD_HALF_WIDTH,
  DEFAULT_VIEWPORT_HEIGHT,
  DEFAULT_VIEWPORT_WIDTH,
  MAX_SCALE,
  MIN_SCALE,
  type CanvasTransform,
  type LayoutMode,
} from './types';

interface UseCanvasViewportOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  visibleContacts: readonly Contact[];
  positions: NodePositionMap;
  layoutMode: LayoutMode;
  focusRequest: { contactId: string; nonce: number } | null;
  datasetNonce: number;
  isMobileLayout: boolean;
}

export function useCanvasViewport({
  stageRef,
  viewportRef,
  visibleContacts,
  positions,
  layoutMode,
  focusRequest,
  datasetNonce,
  isMobileLayout,
}: UseCanvasViewportOptions) {
  const [transform, setTransform] = useState<CanvasTransform>({ x: 40, y: 30, scale: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const getViewportDimensions = useCallback(() => {
    const viewport = viewportRef.current;
    const width = viewport?.clientWidth || DEFAULT_VIEWPORT_WIDTH;
    const height = viewport?.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    return { width, height };
  }, [viewportRef]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): NodePosition => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) {
        return { x: 480, y: 320 };
      }
      const currentTransform = transformRef.current;
      return {
        x: Math.round((clientX - rect.left - currentTransform.x) / currentTransform.scale),
        y: Math.round((clientY - rect.top - currentTransform.y) / currentTransform.scale),
      };
    },
    [viewportRef],
  );

  const worldToStageClamped = useCallback(
    (worldPoint: NodePosition, popoverWidth = 288, popoverHeight = 320): NodePosition => {
      const stageRect = stageRef.current?.getBoundingClientRect();
      const viewportRect = viewportRef.current?.getBoundingClientRect();
      const stageWidth = stageRect?.width || DEFAULT_VIEWPORT_WIDTH;
      const stageHeight = stageRect?.height || DEFAULT_VIEWPORT_HEIGHT;
      const offsetX = viewportRect && stageRect ? viewportRect.left - stageRect.left : 0;
      const offsetY = viewportRect && stageRect ? viewportRect.top - stageRect.top : 0;

      const screenX = offsetX + worldPoint.x * transform.scale + transform.x;
      const screenY = offsetY + worldPoint.y * transform.scale + transform.y;

      return {
        x: Math.round(
          clampNumber(screenX - popoverWidth / 2, 12, Math.max(12, stageWidth - popoverWidth - 12)),
        ),
        y: Math.round(
          clampNumber(screenY + 18, 12, Math.max(12, stageHeight - popoverHeight - 12)),
        ),
      };
    },
    [stageRef, transform.scale, transform.x, transform.y, viewportRef],
  );

  const fitToScreen = useCallback(() => {
    const coords = visibleContacts
      .map((contact) => positions[contact.id])
      .filter((point): point is NodePosition => Boolean(point));

    if (coords.length === 0) {
      setTransform({ x: 40, y: 30, scale: 1 });
      return;
    }

    const { width, height } = getViewportDimensions();
    const minX = Math.min(...coords.map((point) => point.x)) - CARD_HALF_WIDTH - 40;
    const maxX = Math.max(...coords.map((point) => point.x)) + CARD_HALF_WIDTH + 40;
    const minY = Math.min(...coords.map((point) => point.y)) - CARD_HALF_HEIGHT - 44;
    const maxY = Math.max(...coords.map((point) => point.y)) + CARD_HALF_HEIGHT + 44;

    const boundsWidth = Math.max(260, maxX - minX);
    const boundsHeight = Math.max(200, maxY - minY);
    const horizontalPadding = width < 520 ? 20 : 34;
    const topPadding = isMobileLayout ? 64 : 32;
    const bottomPadding = isMobileLayout ? 86 : 68;
    const availableWidth = Math.max(180, width - horizontalPadding * 2);
    const availableHeight = Math.max(160, height - topPadding - bottomPadding);
    const fitScale = clampNumber(
      Math.min(availableWidth / boundsWidth, availableHeight / boundsHeight),
      width < 520 ? 0.34 : 0.45,
      1.15,
    );

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const targetCenterY = topPadding + availableHeight / 2;

    setTransform({
      x: Math.round(width / 2 - centerX * fitScale),
      y: Math.round(targetCenterY - centerY * fitScale),
      scale: Number(fitScale.toFixed(2)),
    });
  }, [getViewportDimensions, isMobileLayout, positions, visibleContacts]);

  useEffect(() => {
    fitToScreen();
    // Intentionally scoped to dataset load and layout mode switch so node drags don't jump the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetNonce, layoutMode]);

  const fitToScreenRef = useRef(fitToScreen);
  fitToScreenRef.current = fitToScreen;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') {
      return;
    }
    let lastWidth = viewport.clientWidth;
    let lastHeight = viewport.clientHeight;
    let frameId = 0;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const nextWidth = Math.round(entry.contentRect.width);
      const nextHeight = Math.round(entry.contentRect.height);
      if (Math.abs(nextWidth - lastWidth) < 24 && Math.abs(nextHeight - lastHeight) < 24) {
        return;
      }
      lastWidth = nextWidth;
      lastHeight = nextHeight;
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        fitToScreenRef.current();
      });
    });

    observer.observe(viewport);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [viewportRef]);

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    const targetPoint = positions[focusRequest.contactId];
    if (!targetPoint) {
      return;
    }
    const { width, height } = getViewportDimensions();
    setTransform((current) => ({
      ...current,
      x: Math.round(width / 2 - targetPoint.x * current.scale),
      y: Math.round(height / 2 - targetPoint.y * current.scale),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const zoomBy = useCallback(
    (factor: number, focalClient?: { x: number; y: number }) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const { width, height } = getViewportDimensions();
      const pivotX = focalClient && rect ? focalClient.x - rect.left : width / 2;
      const pivotY = focalClient && rect ? focalClient.y - rect.top : height / 2;

      setTransform((current) => {
        const nextScale = Number(
          clampNumber(current.scale * factor, MIN_SCALE, MAX_SCALE).toFixed(2),
        );
        if (nextScale === current.scale) {
          return current;
        }
        const worldX = (pivotX - current.x) / current.scale;
        const worldY = (pivotY - current.y) / current.scale;
        return {
          scale: nextScale,
          x: Math.round(pivotX - worldX * nextScale),
          y: Math.round(pivotY - worldY * nextScale),
        };
      });
    },
    [getViewportDimensions, viewportRef],
  );

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (visibleContacts.length === 0) {
      return;
    }
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    zoomBy(factor, { x: event.clientX, y: event.clientY });
  }

  return {
    transform,
    transformRef,
    setTransform,
    clientToWorld,
    worldToStageClamped,
    fitToScreen,
    zoomBy,
    handleWheel,
  };
}
