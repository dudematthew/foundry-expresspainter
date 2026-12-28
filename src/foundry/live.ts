import type { Trip } from "../core/ground";
import { isScatter } from "../core/mix";
import type { Op } from "../core/types";
import { SOCKET } from "./constants";

/** A stroke in progress on its way to the other clients. `op: null` means it was cancelled. */
export interface StrokeMessage {
  scene: string;
  layer: string;
  id: string;
  op: Op | null;
}

/** Ground on its way. `trip: null` means that it goes back. */
export interface Ground {
  layers: string[];
  trip: Trip | null;
  /** Tokens that go along. */
  tokens: string[];
  /** This is where it stays, so the message must not wait. */
  final?: boolean;
}

export type LiveMessage = StrokeMessage | { scene: string; ground: Ground };

/** The scatter stroke whose stamps the others have already. */
let told = "";

/** Stamps can be large, and they don't change while they are scattered, so they are sent only once. */
function brief(message: LiveMessage): LiveMessage {
  if ("ground" in message || !message.op || !isScatter(message.op)) return message;
  if (told === message.id) return { ...message, op: { ...message.op, mix: [] } };
  told = message.id;
  return message;
}

const INTERVAL = 70;
let last = 0;
let timer = 0;

/** Send the latest state of a stroke, a dozen times a second at most. Saving it is a separate matter. */
export function sendLive(message: LiveMessage): void {
  clearTimeout(timer);
  const isLast = "ground" in message ? !message.ground.trip || message.ground.final : !message.op;
  const wait = !isLast ? last + INTERVAL - performance.now() : 0;
  if (wait > 0) {
    timer = window.setTimeout(() => sendLive(message), wait);
    return;
  }
  last = performance.now();
  game.socket.emit(SOCKET, brief(message));
}

/** Don't send what was still waiting: the finished stroke is about to be saved. */
export const cancelLive = (): void => clearTimeout(timer);

export function listenLive(receive: (message: LiveMessage) => void): void {
  game.socket.on(SOCKET, (message: LiveMessage, userId: string) => {
    if (game.users.get(userId)?.isGM) receive(message);
  });
}
