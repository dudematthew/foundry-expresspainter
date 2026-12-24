import type { Wall } from "../core/wallcut";

/** Foundry's own kinds of walls, as its Walls controls make them. */
export const WALL_TYPES = ["normal", "terrain", "invisible", "ethereal", "window"] as const;
export type WallType = (typeof WALL_TYPES)[number];

/** What can be put into a wall. */
export const OPENINGS = ["door", "secret", "window", "wall"] as const;
export type Opening = (typeof OPENINGS)[number];

const NORMAL = 20;

/** The properties of a new wall: the same as in Foundry's WallsLayer. */
export function lookOfType(type: WallType | Opening): Record<string, unknown> {
  const { LIMITED, NONE, PROXIMITY } = CONST.WALL_SENSE_TYPES;
  const plain = {
    light: NORMAL, sight: NORMAL, sound: NORMAL, move: NORMAL, door: CONST.WALL_DOOR_TYPES.NONE, ds: CONST.WALL_DOOR_STATES.CLOSED,
    threshold: { light: null, sight: null, sound: null, attenuation: false },
  };
  switch (type) {
    case "terrain":
      return { ...plain, sight: LIMITED, light: LIMITED, sound: LIMITED };
    case "invisible":
      return { ...plain, sight: NONE, light: NONE, sound: NONE };
    case "ethereal":
      return { ...plain, move: NONE, sound: NONE };
    case "window": {
      const reach = 2 * canvas.dimensions!.distance;
      return { ...plain, sight: PROXIMITY, light: PROXIMITY, threshold: { light: reach, sight: reach, sound: null, attenuation: true } };
    }
    case "door":
      return { ...plain, door: CONST.WALL_DOOR_TYPES.DOOR };
    case "secret":
      return { ...plain, door: CONST.WALL_DOOR_TYPES.SECRET };
    default:
      return plain;
  }
}

/** Is this a door or a window rather than a plain piece of wall? */
export const isOpening = ({ door, sight }: Wall): boolean =>
  !!door || sight === CONST.WALL_SENSE_TYPES.PROXIMITY || sight === CONST.WALL_SENSE_TYPES.DISTANCE;

/** The same colors as in Foundry's Walls controls, so they need no explaining. */
export function colorOf({ sight, move, door, ds }: Wall): number {
  const { LIMITED, NONE, PROXIMITY, DISTANCE } = CONST.WALL_SENSE_TYPES;
  const { OPEN, LOCKED } = CONST.WALL_DOOR_STATES;
  if (sight === NONE) return 0x77e7e8;
  if (sight === LIMITED) return 0x81b90c;
  if (sight === PROXIMITY || sight === DISTANCE) return 0xc7d8ff;
  if (move === NONE) return 0xca81ff;
  if (door) {
    if (ds === LOCKED) return 0xee4444;
    const secret = door === CONST.WALL_DOOR_TYPES.SECRET;
    if (ds === OPEN) return secret ? 0x7c1a9b : 0x66cc66;
    return secret ? 0xa612d4 : 0x6666ee;
  }
  return 0xffffbb;
}
