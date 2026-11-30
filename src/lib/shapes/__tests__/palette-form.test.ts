import { describe, expect, it } from "vitest";
import { MAX_PALETTE_SEED, buildShapeProjection } from "../generate";
import {
  checkPaletteRows,
  paletteShares,
  parsePaletteWeight,
  rerollSeed,
  type PaletteFormRow,
} from "../palette-form";

const VERSION = "1.20.1";

function rows(...entries: [string, string][]): PaletteFormRow[] {
  return entries.map(([material, weight], id) => ({ id, material, weight }));
}

describe("parsePaletteWeight", () => {
  it("accepts whole numbers from 1 to 100", () => {
    expect(parsePaletteWeight("1")).toBe(1);
    expect(parsePaletteWeight("100")).toBe(100);
  });

  it.each(["", " ", "0", "101", "1.5", "-3", "abc"])("rejects %j", (text) => {
    expect(parsePaletteWeight(text)).toBeNull();
  });
});

describe("checkPaletteRows", () => {
  it("builds the palette when every row is valid", () => {
    const check = checkPaletteRows(
      rows(["minecraft:stone_bricks", "3"], ["mossy_stone_bricks", "1"]),
      VERSION,
    );
    expect(check.firstError).toBeNull();
    expect(check.rowErrors).toEqual([null, null]);
    expect(check.palette).toEqual([
      { material: "minecraft:stone_bricks", weight: 3 },
      { material: "mossy_stone_bricks", weight: 1 },
    ]);
  });

  it("flags each invalid row and names the first problem", () => {
    const check = checkPaletteRows(
      rows(
        ["minecraft:stone_bricks", "1"],
        ["not a block!", "1"],
        ["minecraft:dirt", "0"],
        ["stone_bricks", "2"],
        ["minecraft:cherry_planks", "1"],
      ),
      "1.18.2",
    );
    expect(check.palette).toBeNull();
    expect(check.rowErrors[0]).toBeNull();
    expect(check.rowErrors[1]).toMatch(/isn't a block id/);
    expect(check.rowErrors[2]).toBe(
      "The weight must be a whole number from 1 to 100.",
    );
    expect(check.rowErrors[3]).toBe(
      "minecraft:stone_bricks is already block 1.",
    );
    expect(check.rowErrors[4]).toBe(
      "minecraft:cherry_planks isn't a block in Minecraft 1.18.2.",
    );
    expect(check.firstError).toBe(
      `Block 2 (not a block!): ${check.rowErrors[1]}`,
    );
    expect(check.weights).toEqual([1, 1, null, 2, 1]);
  });

  it("flags a block with no 1.12.2 equivalent", () => {
    const check = checkPaletteRows(
      rows(["minecraft:stone_bricks", "1"], ["minecraft:mushroom_stem", "1"]),
      "1.12.2",
    );
    expect(check.rowErrors[0]).toBeNull();
    expect(check.rowErrors[1]).toMatch(/has no Minecraft 1\.12\.2 equivalent/);
    expect(check.firstError).toMatch(/^Block 2 \(minecraft:mushroom_stem\): /);
  });

  it("agrees with the generator on the first error", () => {
    const form = rows(["minecraft:stone_bricks", "1"], ["", "1"]);
    const check = checkPaletteRows(form, VERSION);
    const built = buildShapeProjection({
      shape: "cuboid",
      width: 2,
      height: 2,
      depth: 2,
      palette: form.map((r) => ({ material: r.material, weight: 1 })),
      versionId: VERSION,
    });
    expect(built.ok).toBe(false);
    expect(check.firstError).toBe(built.ok ? null : built.error);
  });
});

describe("paletteShares", () => {
  it("gives whole-number percentages of the total weight", () => {
    expect(paletteShares([3, 1, 1])).toEqual([60, 20, 20]);
    expect(paletteShares([1])).toEqual([100]);
  });

  it("skips invalid weights", () => {
    expect(paletteShares([1, null, 3])).toEqual([25, null, 75]);
    expect(paletteShares([null])).toEqual([null]);
  });
});

describe("rerollSeed", () => {
  it("returns a whole-number seed in range", () => {
    expect(rerollSeed(0, () => 0.5)).toBe(Math.floor(0.5 * 2 ** 32));
    expect(rerollSeed(5, () => 0.999999999999)).toBe(MAX_PALETTE_SEED);
  });

  it("never returns the current seed", () => {
    expect(rerollSeed(0, () => 0)).toBe(1);
    expect(rerollSeed(MAX_PALETTE_SEED, () => 0.9999999999999)).toBe(0);
  });
});
