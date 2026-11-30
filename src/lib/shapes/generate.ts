// Shape Generator: a shape, a weighted block palette (or one material) and a
// Minecraft version become a `ParsedSchematicProjection`, which `serializeSchematic` (the Advanced
// Editor's export path) writes in any output format. Worker-safe.

import type { ParsedSchematicProjection } from "../convert";
import { isInvisibleBlockId } from "../invisible-blocks";
import { FORGE_1_12_FLATTEN } from "../schemlib/data/forge-1.12-flatten.generated";
import { translateBlockState } from "../schemlib/data/translate";
import { vanillaBlocksForVersion } from "../schemlib/data/vanilla-blocks";
import { BlockState } from "../schemlib/blocks";
import {
  getVersion,
  type MinecraftVersion,
} from "../schemlib/schematic-formats/version-mapping";
import {
  buildShapeGrid,
  voxelIndex,
  type ShapeOptions,
  type VoxelGrid,
} from "./shapes";

/** Most blocks one generated schematic may hold. */
export const MAX_SHAPE_BLOCKS = 2_000_000;

/** Most entries a shape's block palette may have. */
export const MAX_PALETTE_BLOCKS = 16;
/** Smallest weight of a palette entry. */
export const MIN_PALETTE_WEIGHT = 1;
/** Largest weight of a palette entry. */
export const MAX_PALETTE_WEIGHT = 100;
/**
 * Largest palette seed (seeds are whole numbers from 0). Every seed in range
 * is its own PRNG state, so different seeds give different arrangements.
 */
export const MAX_PALETTE_SEED = 0xffff_ffff;

// Materials are typed as flattened (1.13+) ids, which is also what
// `vanillaBlocksForVersion` lists for 1.12.2. 1.12.2 shapes are written with
// the Forge 1.12 block state of the material instead.
const FLATTENED_VERSION = "1.13.1";
const LEGACY_VERSION = "1.12.2";

let legacyStates: Map<string, string> | null = null;

// Legacy `id:meta` → the first Forge 1.12 block state with it.
function legacyStateFor(idMeta: string): string | undefined {
  if (legacyStates === null) {
    legacyStates = new Map();
    for (const [state, id] of Object.entries(FORGE_1_12_FLATTEN)) {
      if (!legacyStates.has(id)) legacyStates.set(id, state);
    }
  }
  return legacyStates.get(idMeta);
}

/** One block of a shape's palette. */
export interface ShapePaletteEntry {
  /** Block state, e.g. `minecraft:oak_log[axis=x]`; `minecraft:` may be left off. */
  material: string;
  /** Whole number from `MIN_PALETTE_WEIGHT` to `MAX_PALETTE_WEIGHT`. */
  weight: number;
}

export interface ShapeSpec extends ShapeOptions {
  /**
   * Shorthand for a one-block palette: a block state, e.g.
   * `minecraft:oak_log[axis=x]`; `minecraft:` may be left off. Ignored when
   * `palette` is given. Its errors carry no `Block N (…)` prefix.
   */
  material?: string;
  /**
   * 1 to `MAX_PALETTE_BLOCKS` blocks, each filled voxel picking one at random
   * in proportion to the weights. Wins over `material`.
   */
  palette?: ShapePaletteEntry[];
  /**
   * Seeds the placement of a palette's blocks: a whole number from 0 to
   * `MAX_PALETTE_SEED` (default 0). Other values are rejected.
   */
  seed?: number;
  /** `KNOWN_VERSIONS` key. */
  versionId: string;
  name?: string;
}

export interface ParsedMaterial {
  blockId: string;
  properties: Record<string, string>;
}

export type MaterialParseResult =
  | { ok: true; material: ParsedMaterial }
  | { ok: false; error: string };

const MATERIAL_RE = /^(?:([a-z0-9_.-]+):)?([a-z0-9_./-]+)(?:\[([^\]]*)\])?$/;
const PROPERTY_RE = /^([a-z0-9_]+)=([a-z0-9_.-]+)$/;

/** Parses a typed material. Ids are lower-cased and default to `minecraft:`. */
export function parseMaterial(input: string): MaterialParseResult {
  const text = input.trim().toLowerCase();
  if (text.length === 0) return { ok: false, error: "Choose a material." };
  const match = MATERIAL_RE.exec(text);
  if (match === null) {
    return {
      ok: false,
      error: `"${input.trim()}" isn't a block id. Use namespace:block or namespace:block[property=value].`,
    };
  }
  const blockId = `${match[1] ?? "minecraft"}:${match[2]}`;
  const properties: Record<string, string> = {};
  const props = match[3]?.trim() ?? "";
  if (props.length > 0) {
    for (const part of props.split(",")) {
      const prop = PROPERTY_RE.exec(part.trim());
      if (prop === null) {
        return {
          ok: false,
          error: `"${part.trim()}" isn't a block property. Use property=value.`,
        };
      }
      properties[prop[1]] = prop[2];
    }
  }
  if (isInvisibleBlockId(blockId)) {
    return {
      ok: false,
      error: `${blockId} would generate an empty schematic.`,
    };
  }
  return { ok: true, material: { blockId, properties } };
}

/**
 * Why `material` can't be used in `versionId`, or null. Only vanilla ids are
 * checked: a mod's blocks are written as typed.
 */
export function vanillaMaterialError(
  material: ParsedMaterial,
  versionId: string,
): string | null {
  if (!material.blockId.startsWith("minecraft:")) return null;
  if (vanillaBlocksForVersion(getVersion(versionId)).has(material.blockId)) {
    return null;
  }
  return `${material.blockId} isn't a block in Minecraft ${versionId}.`;
}

/**
 * The block state `material` is written as in `versionId`: as typed, except
 * for vanilla blocks in 1.12.2, which become their Forge 1.12 state
 * (`minecraft:granite` → `minecraft:stone[variant=granite]`).
 */
export function materialForVersion(
  material: ParsedMaterial,
  versionId: string,
): { ok: true; state: BlockState } | { ok: false; error: string } {
  const state = new BlockState({
    Name: material.blockId,
    Properties: material.properties,
  });
  if (
    versionId !== LEGACY_VERSION ||
    !material.blockId.startsWith("minecraft:")
  ) {
    return { ok: true, state };
  }
  const legacy = translateBlockState(
    state,
    getVersion(FLATTENED_VERSION),
    getVersion(LEGACY_VERSION),
  );
  const forge = legacy.Name.startsWith("minecraft:#")
    ? legacyStateFor(legacy.Name.slice("minecraft:#".length))
    : undefined;
  if (forge === undefined || forge === "minecraft:air") {
    return {
      ok: false,
      error: `${state.toString()} has no Minecraft 1.12.2 equivalent.`,
    };
  }
  return { ok: true, state: BlockState.fromString(forge) };
}

export type ShapeProjectionResult =
  | { ok: true; projection: ParsedSchematicProjection }
  | { ok: false; error: string };

/**
 * The preview of a shape: its size and block count, plus the schematic when
 * it has at most the preview's block limit.
 */
export type ShapePreviewResult =
  | {
      ok: true;
      totalBlocks: number;
      size: [number, number, number];
      projection: ParsedSchematicProjection | null;
    }
  | { ok: false; error: string };

interface PreparedShape {
  version: MinecraftVersion;
  /** Written block states, one per distinct state. */
  states: BlockState[];
  /** Per palette entry: its weight and the index of its written state. */
  entries: { weight: number; state: number }[];
  grid: VoxelGrid;
}

type Failure = { ok: false; error: string };

// The written states of `spec`'s blocks, with the entries that pick them.
function prepareBlocks(
  spec: ShapeSpec,
):
  | ({ ok: true } & Pick<PreparedShape, "version" | "states" | "entries">)
  | Failure {
  if (spec.palette === undefined) {
    // The `material` shorthand: today's checks and messages, unprefixed.
    const parsed = parseMaterial(spec.material ?? "");
    if (!parsed.ok) return parsed;
    const version = versionOf(spec.versionId);
    if (!version.ok) return version;
    const materialError = vanillaMaterialError(parsed.material, spec.versionId);
    if (materialError !== null) return { ok: false, error: materialError };
    const written = materialForVersion(parsed.material, spec.versionId);
    if (!written.ok) return written;
    return {
      ok: true,
      version: version.version,
      states: [written.state],
      entries: [{ weight: 1, state: 0 }],
    };
  }

  const palette = spec.palette;
  if (palette.length === 0) {
    return { ok: false, error: "Choose at least one block." };
  }
  if (palette.length > MAX_PALETTE_BLOCKS) {
    return {
      ok: false,
      error: `A shape can mix at most ${MAX_PALETTE_BLOCKS} blocks, not ${palette.length}.`,
    };
  }
  if (
    spec.seed !== undefined &&
    !(
      Number.isInteger(spec.seed) &&
      spec.seed >= 0 &&
      spec.seed <= MAX_PALETTE_SEED
    )
  ) {
    return {
      ok: false,
      error: `The seed must be a whole number from 0 to ${MAX_PALETTE_SEED}.`,
    };
  }
  const version = versionOf(spec.versionId);
  if (!version.ok) return version;

  const states: BlockState[] = [];
  const stateIndex = new Map<string, number>();
  const entries: PreparedShape["entries"] = [];
  const typed = new Map<string, number>();
  for (let i = 0; i < palette.length; i++) {
    const entry = palette[i];
    const fail = (error: string): Failure => ({
      ok: false,
      error: `${paletteEntryLabel(i, entry.material)}: ${error}`,
    });
    const parsed = parseMaterial(entry.material);
    if (!parsed.ok) return fail(parsed.error);
    if (
      !Number.isInteger(entry.weight) ||
      entry.weight < MIN_PALETTE_WEIGHT ||
      entry.weight > MAX_PALETTE_WEIGHT
    ) {
      return fail(
        `The weight must be a whole number from ${MIN_PALETTE_WEIGHT} to ${MAX_PALETTE_WEIGHT}.`,
      );
    }
    const key = new BlockState({
      Name: parsed.material.blockId,
      Properties: parsed.material.properties,
    }).toString();
    const first = typed.get(key);
    if (first !== undefined) {
      return fail(`${key} is already block ${first + 1}.`);
    }
    typed.set(key, i);
    const materialError = vanillaMaterialError(parsed.material, spec.versionId);
    if (materialError !== null) return fail(materialError);
    const written = materialForVersion(parsed.material, spec.versionId);
    if (!written.ok) return fail(written.error);
    // 1.12.2 can write two typed blocks as the same state: they share it.
    const writtenKey = written.state.toString();
    let state = stateIndex.get(writtenKey);
    if (state === undefined) {
      state = states.length;
      states.push(written.state);
      stateIndex.set(writtenKey, state);
    }
    entries.push({ weight: entry.weight, state });
  }
  return { ok: true, version: version.version, states, entries };
}

/** How errors name palette entry `index`, e.g. `Block 2 (minecraft:dirt)`. */
export function paletteEntryLabel(index: number, material: string): string {
  const text = material.trim();
  return text.length > 0
    ? `Block ${index + 1} (${text})`
    : `Block ${index + 1}`;
}

function versionOf(
  versionId: string,
): { ok: true; version: MinecraftVersion } | Failure {
  try {
    return { ok: true, version: getVersion(versionId) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

// Validates `spec` and builds its occupancy grid.
function prepareShape(
  spec: ShapeSpec,
): ({ ok: true } & PreparedShape) | Failure {
  const blocks = prepareBlocks(spec);
  if (!blocks.ok) return blocks;

  let grid;
  try {
    grid = buildShapeGrid(spec);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  if (grid.count === 0) {
    return { ok: false, error: "This shape has no blocks." };
  }
  if (grid.count > MAX_SHAPE_BLOCKS) {
    return {
      ok: false,
      error: `This shape has ${grid.count.toLocaleString("en-US")} blocks, more than the ${MAX_SHAPE_BLOCKS.toLocaleString("en-US")} allowed. Make it smaller or hollow.`,
    };
  }
  return { ...blocks, grid };
}

/** mulberry32: a small, fast 32-bit PRNG. Returns floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Picks a written state per filled voxel: always state 0 when there is only
// one, else by cumulative weight from a PRNG seeded with `seed`.
function statePicker(
  entries: PreparedShape["entries"],
  stateCount: number,
  seed: number,
): () => number {
  if (stateCount === 1) return () => 0;
  const cumulative: number[] = [];
  let total = 0;
  for (const entry of entries) {
    total += entry.weight;
    cumulative.push(total);
  }
  const random = mulberry32(seed);
  return () => {
    const r = random() * total;
    let i = 0;
    while (r >= cumulative[i]) i++;
    return entries[i].state;
  };
}

function projectionOf(
  spec: ShapeSpec,
  { version, states, entries, grid }: PreparedShape,
): ParsedSchematicProjection {
  const pick = statePicker(entries, states.length, spec.seed ?? 0);
  const counts = new Array<number>(states.length).fill(0);

  const [w, h, d] = grid.size;
  const blocks: ParsedSchematicProjection["regions"][number]["blocks"] =
    new Array(grid.count);
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < d; z++) {
      for (let x = 0; x < w; x++) {
        if (grid.filled[voxelIndex(grid.size, x, y, z)]) {
          const state = pick();
          counts[state]++;
          blocks[n++] = { pos: [x, y, z], paletteIndex: state };
        }
      }
    }
  }

  // The palette lists only the states that got blocks.
  const palette: ParsedSchematicProjection["palette"] = [];
  const remap = new Array<number>(states.length).fill(-1);
  states.forEach((state, i) => {
    if (counts[i] === 0) return;
    const properties: Record<string, string> = {};
    for (const [k, v] of state.Properties) properties[k] = v;
    remap[i] = palette.length;
    palette.push({
      blockState: state.toString(),
      blockId: state.Name,
      properties,
      count: counts[i],
    });
  });
  if (palette.length !== states.length) {
    for (const block of blocks) block.paletteIndex = remap[block.paletteIndex];
  }

  return {
    name: spec.name?.trim() || defaultShapeName(spec),
    // A generated shape was never read from a file. The projection still
    // needs a format; export ignores it.
    inputFormat: "Litematic",
    minecraftVersion: version,
    totalBlocks: grid.count,
    palette,
    regions: [
      {
        origin: [0, 0, 0],
        size: [w, h, d],
        blocks,
        blockEntities: [],
      },
    ],
  };
}

/** The schematic for `spec`, or why it can't be built. */
export function buildShapeProjection(spec: ShapeSpec): ShapeProjectionResult {
  const prepared = prepareShape(spec);
  if (!prepared.ok) return prepared;
  return { ok: true, projection: projectionOf(spec, prepared) };
}

/**
 * The preview of `spec`. Shapes over `maxBlocks` blocks get no schematic, so
 * the worker doesn't send their placements to the main thread.
 */
export function buildShapePreview(
  spec: ShapeSpec,
  maxBlocks: number,
): ShapePreviewResult {
  const prepared = prepareShape(spec);
  if (!prepared.ok) return prepared;
  const { grid } = prepared;
  return {
    ok: true,
    totalBlocks: grid.count,
    size: grid.size,
    projection: grid.count <= maxBlocks ? projectionOf(spec, prepared) : null,
  };
}

/**
 * e.g. `stone_bricks_hollow_ellipsoid_15x10x15`, after the palette's first
 * block (or `material`).
 */
export function defaultShapeName(spec: ShapeSpec): string {
  const parsed = parseMaterial(
    (spec.palette !== undefined ? spec.palette[0]?.material : spec.material) ??
      "",
  );
  const material = parsed.ok
    ? parsed.material.blockId.slice(parsed.material.blockId.indexOf(":") + 1)
    : "shape";
  const shape = spec.hollow ? `hollow_${spec.shape}` : spec.shape;
  return `${material.replace(/[^a-z0-9_-]/g, "_")}_${shape}_${spec.width}x${spec.height}x${spec.depth}`;
}
