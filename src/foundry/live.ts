import type { Op } from "../core/types";
import { SOCKET } from "./constants";

/** A stroke in progress on its way to the other clients. `op: null` means it was cancelled. */
export interface LiveMessage {
  scene: string;
  layer: string;
  id: string;
  op: Op | null;
}

const INTERVAL = 70;
let last = 0;
let timer = 0;

/** Send the latest state of a stroke, a dozen times a second at most. Saving it is a separate matter. */
export function sendLive(message: LiveMessage): void {
  clearTimeout(timer);
  const wait = message.op ? last + INTERVAL - performance.now() : 0;
  if (wait > 0) {
    timer = window.setTimeout(() => sendLive(message), wait);
    return;
  }
  last = performance.now();
  game.socket.emit(SOCKET, message);
}

/** Don't send what was still waiting: the finished stroke is about to be saved. */
export const cancelLive = (): void => clearTimeout(timer);

export function listenLive(receive: (message: LiveMessage) => void): void {
  game.socket.on(SOCKET, (message: LiveMessage, userId: string) => {
    if (game.users.get(userId)?.isGM) receive(message);
  });
}
