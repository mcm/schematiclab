// The Shape Generator page's Blocks list: per-row checks, shares and reroll
// seeds. Pure and worker-safe; the page only renders what this returns.

import { BlockState } from "../schemlib/blocks";
import {
  MAX_PALETTE_BLOCKS,
  MAX_PALETTE_SEED,
  MAX_PALETTE_WEIGHT,
  MIN_PALETTE_WEIGHT,
  materialForVersion,
  paletteEntryLabel,
  parseMaterial,
  vanillaMaterialError,
  type ShapePaletteEntry,
} from "./generate";

/** One row of the Blocks list. `weight` is the text typed. */
export interface PaletteFormRow {
  id: number;
  material: string;
  weight: string;
}

export interface PaletteFormCheck {
  /** Per row: what's wrong with it (unprefixed), or null. */
  rowErrors: (string | null)[];
  /** Per row: its weight, or null when the weight isn't valid. */
  weights: (number | null)[];
  /** The palette, when every row is valid. */
  palette: ShapePaletteEntry[] | null;
  /** The first problem, prefixed with its row (`Block 2 (…): …`), or null. */
  firstError: string | null;
}

/** A row's weight, or null unless it's a whole number from 1 to 100. */
export function parsePaletteWeight(text: string): number | null {
  const value = Number(text);
  if (
    text.trim() === "" ||
    !Number.isInteger(value) ||
    value < MIN_PALETTE_WEIGHT ||
    value > MAX_PALETTE_WEIGHT
  ) {
    return null;
  }
  return value;
}

/**
 * Checks every row the way `buildShapeProjection` checks palette entries
 * (block id, weight, duplicate, version, 1.12.2 translation), so the page can
 * flag each row before generating.
 */
export function checkPaletteRows(
  rows: readonly PaletteFormRow[],
  versionId: string,
): PaletteFormCheck {
  const rowErrors: (string | null)[] = [];
  const weights: (number | null)[] = [];
  const typed = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const weight = parsePaletteWeight(row.weight);
    weights.push(weight);
    rowErrors.push(rowError(row, i, weight, versionId, typed));
  }
  let firstError: string | null = null;
  if (rows.length === 0) {
    firstError = "Choose at least one block.";
  } else if (rows.length > MAX_PALETTE_BLOCKS) {
    firstError = `A shape can mix at most ${MAX_PALETTE_BLOCKS} blocks, not ${rows.length}.`;
  } else {
    const index = rowErrors.findIndex((error) => error !== null);
    if (index >= 0) {
      firstError = `${paletteEntryLabel(index, rows[index].material)}: ${rowErrors[index]}`;
    }
  }
  const palette =
    firstError === null
      ? rows.map((row, i) => ({
          material: row.material,
          weight: weights[i] as number,
        }))
      : null;
  return { rowErrors, weights, palette, firstError };
}

function rowError(
  row: PaletteFormRow,
  index: number,
  weight: number | null,
  versionId: string,
  typed: Map<string, number>,
): string | null {
  const parsed = parseMaterial(row.material);
  if (!parsed.ok) return parsed.error;
  if (weight === null) {
    return `The weight must be a whole number from ${MIN_PALETTE_WEIGHT} to ${MAX_PALETTE_WEIGHT}.`;
  }
  const key = new BlockState({
    Name: parsed.material.blockId,
    Properties: parsed.material.properties,
  }).toString();
  const first = typed.get(key);
  if (first !== undefined) return `${key} is already block ${first + 1}.`;
  typed.set(key, index);
  const vanillaError = vanillaMaterialError(parsed.material, versionId);
  if (vanillaError !== null) return vanillaError;
  const written = materialForVersion(parsed.material, versionId);
  return written.ok ? null : written.error;
}

/**
 * Each row's share of the total weight as a whole-number percentage, counting
 * only valid weights; null for a row whose weight isn't valid.
 */
export function paletteShares(
  weights: readonly (number | null)[],
): (number | null)[] {
  const total = weights.reduce<number>((sum, w) => sum + (w ?? 0), 0);
  return weights.map((w) =>
    w === null || total === 0 ? null : Math.round((w / total) * 100),
  );
}

/**
 * A new palette seed, different from `current`. `random` returns [0, 1) like
 * `Math.random`; placement itself never uses it.
 */
export function rerollSeed(
  current: number,
  random: () => number = Math.random,
): number {
  const next = Math.floor(random() * (MAX_PALETTE_SEED + 1));
  if (next !== current) return next;
  return next === MAX_PALETTE_SEED ? 0 : next + 1;
}
