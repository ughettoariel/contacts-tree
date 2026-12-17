import { createContext, useContext } from 'react';
import type { SwipeSide } from './swipePhysics';

export interface SwipeActionGroupContextValue {
  openCardId: string | null;
  openSide: SwipeSide | null;
  openCard: (cardId: string, side: SwipeSide) => void;
  closeCard: (cardId?: string) => void;
  notifySwipeStart: (cardId: string) => void;
}

export const SwipeActionGroupContext = createContext<SwipeActionGroupContextValue | null>(null);

export function useSwipeActionGroup(): SwipeActionGroupContextValue | null {
  return useContext(SwipeActionGroupContext);
}
