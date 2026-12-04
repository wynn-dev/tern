import type { SFSymbol } from "expo-symbols";

/**
 * With Differentiate Without Color on, each account has a shape as well as its colour, so a mixed list says whose
 * each row is to someone who can't tell the colours apart: the first a circle (the dot it always has), then a square,
 * a triangle, a diamond, a ring. The account menu and the reader's account chip use the same shapes, so they're learnt.
 */
export const SHAPES = ["circle", "square", "triangle", "diamond", "ring"] as const;
export type Shape = (typeof SHAPES)[number];

/** The shape of the account at `index` in Tern's list of accounts; past five they come round again. */
export const shapeAt = (index: number): Shape => SHAPES[Math.max(0, index) % SHAPES.length];

/** The shape of an account by its id, from Tern's list of them (a circle for one not listed). */
export function shapeOf(accounts: readonly { id: string }[] | undefined, id: string): Shape {
  return shapeAt(accounts?.findIndex((a) => a.id === id) ?? 0);
}

/** Each shape as SF Symbols draws it, and the size that gives it the weight of a dot `size` points across. */
export const SYMBOL: Record<Shape, { name: SFSymbol; scale: number }> = {
  circle: { name: "circle.fill", scale: 1 },
  square: { name: "square.fill", scale: 0.95 },
  triangle: { name: "triangle.fill", scale: 1.1 },
  diamond: { name: "diamond.fill", scale: 1.15 },
  ring: { name: "circle", scale: 1.05 },
};
