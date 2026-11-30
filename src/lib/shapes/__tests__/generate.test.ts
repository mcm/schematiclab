import { describe, expect, it } from "vitest";

import {
  parseSchematic,
  serializeSchematic,
  type ParsedSchematicProjection,
  type SchematicFormatId,
} from "../../convert";
import {
  buildShapePreview,
  buildShapeProjection,
  defaultShapeName,
  materialForVersion,
  MAX_PALETTE_BLOCKS,
  MAX_PALETTE_SEED,
  MAX_PALETTE_WEIGHT,
  MAX_SHAPE_BLOCKS,
  MIN_PALETTE_WEIGHT,
  parseMaterial,
  type ShapeSpec,
} from "../generate";

// Every block's position as "x,y,z", moved so the smallest corner is 0,0,0.
function blockPositions(
  projection: ParsedSchematicProjection,
  blockId: string,
): string[] {
  const positions: [number, number, number][] = [];
  for (const region of projection.regions) {
    for (const block of region.blocks) {
      if (projection.palette[block.paletteIndex].blockId !== blockId) continue;
      positions.push([
        region.origin[0] + block.pos[0],
        region.origin[1] + block.pos[1],
        region.origin[2] + block.pos[2],
      ]);
    }
  }
  const min = [0, 1, 2].map((i) => Math.min(...positions.map((p) => p[i])));
  return positions.map((p) => p.map((v, i) => v - min[i]).join(",")).sort();
}

const SPHERE: ShapeSpec = {
  shape: "ellipsoid",
  width: 5,
  height: 5,
  depth: 5,
  material: "minecraft:stone_bricks",
  versionId: "1.20.1",
};

describe("parseMaterial", () => {
  it("defaults the namespace and reads properties", () => {
    expect(parseMaterial(" Oak_Log[axis=x] ")).toEqual({
      ok: true,
      material: { blockId: "minecraft:oak_log", properties: { axis: "x" } },
    });
    expect(parseMaterial("create:andesite_casing")).toEqual({
      ok: true,
      material: { blockId: "create:andesite_casing", properties: {} },
    });
  });

  it("rejects malformed ids, properties and air", () => {
    expect(parseMaterial("").ok).toBe(false);
    expect(parseMaterial("not a block").ok).toBe(false);
    expect(parseMaterial("minecraft:oak_log[axis]").ok).toBe(false);
    expect(parseMaterial("air").ok).toBe(false);
  });
});

describe("buildShapeProjection", () => {
  it("builds a one-material projection of the shape", () => {
    const result = buildShapeProjection(SPHERE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { projection } = result;
    expect(projection.minecraftVersion.versionNumber).toEqual([1, 20, 1]);
    expect(projection.palette).toEqual([
      {
        blockState: "minecraft:stone_bricks",
        blockId: "minecraft:stone_bricks",
        properties: {},
        count: projection.totalBlocks,
      },
    ]);
    expect(projection.regions[0].size).toEqual([5, 5, 5]);
    expect(projection.regions[0].blocks).toHaveLength(projection.totalBlocks);
    expect(projection.name).toBe("stone_bricks_ellipsoid_5x5x5");
  });

  it("writes properties into the block state in sorted order", () => {
    const result = buildShapeProjection({
      ...SPHERE,
      material: "oak_stairs[half=top,facing=east]",
    });
    expect(result.ok && result.projection.palette[0].blockState).toBe(
      "minecraft:oak_stairs[facing=east,half=top]",
    );
  });

  it("rejects vanilla blocks the version doesn't have", () => {
    const result = buildShapeProjection({
      ...SPHERE,
      material: "minecraft:copper_block",
      versionId: "1.16.5",
    });
    expect(result).toEqual({
      ok: false,
      error: "minecraft:copper_block isn't a block in Minecraft 1.16.5.",
    });
  });

  it("accepts mod blocks as typed", () => {
    const result = buildShapeProjection({
      ...SPHERE,
      material: "create:andesite_casing",
    });
    expect(result.ok).toBe(true);
  });

  it("rejects shapes over the block limit", () => {
    const result = buildShapeProjection({
      ...SPHERE,
      shape: "cuboid",
      width: 256,
      height: 256,
      depth: 256,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(MAX_SHAPE_BLOCKS.toLocaleString("en-US"));
  });

  it("writes 1.12.2 shapes with Forge 1.12 block states", () => {
    const result = buildShapeProjection({
      ...SPHERE,
      material: "minecraft:granite",
      versionId: "1.12.2",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.projection.palette[0].blockState).toBe(
      "minecraft:stone[variant=granite]",
    );
    const exported = serializeSchematic({
      schematic: result.projection,
      inputFilename: "granite.litematic",
      outputFormat: "Litematic",
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const parsed = parseSchematic(exported.bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.schematic.minecraftVersion.versionNumber).toEqual([1, 12, 2]);
    expect(parsed.schematic.palette.map((e) => e.blockState)).toContain(
      "minecraft:stone[variant=granite]",
    );
  });

  it("keeps 1.12.2 block properties the material sets", () => {
    const parsed = parseMaterial("oak_log[axis=x]");
    if (!parsed.ok) throw new Error(parsed.error);
    const written = materialForVersion(parsed.material, "1.12.2");
    expect(written.ok && written.state.toString()).toBe(
      "minecraft:log[axis=x,variant=oak]",
    );
    const mod = materialForVersion(
      { blockId: "chisel:marble", properties: { variation: "3" } },
      "1.12.2",
    );
    expect(mod.ok && mod.state.toString()).toBe("chisel:marble[variation=3]");
  });

  const formats: SchematicFormatId[] = [
    "Litematic",
    "Sponge[v1]",
    "Sponge[v2]",
    "Sponge[v3]",
    "Structure",
    "BuildingGadgets[1.14.4-1.19.3]",
    "BuildingGadgets2[1.20+]",
    "StructurizeBlueprint",
  ];
  it.each(formats)("round-trips through %s", (format) => {
    // Building Gadgets formats only hold their own range of versions.
    const versionId =
      format === "BuildingGadgets[1.14.4-1.19.3]"
        ? "1.18.2"
        : format === "BuildingGadgets2[1.20+]"
          ? "1.20.1"
          : "1.19.4";
    const spec: ShapeSpec = { ...SPHERE, hollow: true, versionId };
    const result = buildShapeProjection(spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const exported = serializeSchematic({
      schematic: result.projection,
      inputFilename: `${defaultShapeName(spec)}.out`,
      outputFormat: format,
      targetVersion: spec.versionId,
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.filename.startsWith("stone_bricks_hollow_ellipsoid")).toBe(
      true,
    );
    const parsed = parseSchematic(exported.bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const blocks = parsed.schematic.palette.filter(
      (e) => e.blockId === "minecraft:stone_bricks",
    );
    expect(blocks.reduce((n, e) => n + e.count, 0)).toBe(
      result.projection.totalBlocks,
    );
    expect(blockPositions(parsed.schematic, "minecraft:stone_bricks")).toEqual(
      blockPositions(result.projection, "minecraft:stone_bricks"),
    );
  });
  it("writes 1.12.2 shapes as Building Gadgets 1.12 templates", () => {
    const spec: ShapeSpec = {
      shape: "cuboid",
      width: 2,
      height: 1,
      depth: 2,
      material: "granite",
      versionId: "1.12.2",
    };
    const result = buildShapeProjection(spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const exported = serializeSchematic({
      schematic: result.projection,
      inputFilename: "granite.shape",
      outputFormat: "BuildingGadgets[1.12]",
      targetVersion: spec.versionId,
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.filename).toBe("granite.txt");
    const parsed = parseSchematic(exported.bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.schematic.palette.map((e) => [e.blockId, e.count])).toEqual([
      ["minecraft:stone", 4],
    ]);
  });

  it("refuses a Building Gadgets format outside the shape's version", () => {
    const result = buildShapeProjection({ ...SPHERE, versionId: "1.20.1" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const exported = serializeSchematic({
      schematic: result.projection,
      inputFilename: "sphere.shape",
      outputFormat: "BuildingGadgets[1.12]",
      targetVersion: "1.20.1",
    });
    expect(exported.ok).toBe(false);
    if (exported.ok) return;
    expect(exported.error).toMatch(/1\.12\.2, not 1\.20\.1/);
  });
});

describe("buildShapePreview", () => {
  it("leaves out the schematic of shapes over the preview limit", () => {
    const full = buildShapeProjection(SPHERE);
    if (!full.ok) throw new Error(full.error);
    const total = full.projection.totalBlocks;
    expect(buildShapePreview(SPHERE, total)).toEqual({
      ok: true,
      totalBlocks: total,
      size: [5, 5, 5],
      projection: full.projection,
    });
    expect(buildShapePreview(SPHERE, total - 1)).toEqual({
      ok: true,
      totalBlocks: total,
      size: [5, 5, 5],
      projection: null,
    });
  });

  it("reports why a shape can't be built", () => {
    expect(buildShapePreview({ ...SPHERE, material: "air" }, 10)).toEqual({
      ok: false,
      error: "minecraft:air would generate an empty schematic.",
    });
  });
});

describe("block palettes", () => {
  const CUBE: ShapeSpec = {
    shape: "cuboid",
    width: 20,
    height: 20,
    depth: 20,
    versionId: "1.20.1",
  };
  const MIX: ShapeSpec = {
    ...CUBE,
    palette: [
      { material: "stone_bricks", weight: 6 },
      { material: "mossy_stone_bricks", weight: 3 },
      { material: "cracked_stone_bricks", weight: 1 },
    ],
    seed: 42,
  };

  function build(spec: ShapeSpec): ParsedSchematicProjection {
    const result = buildShapeProjection(spec);
    if (!result.ok) throw new Error(result.error);
    return result.projection;
  }

  function errorOf(spec: ShapeSpec): string | null {
    const result = buildShapeProjection(spec);
    return result.ok ? null : result.error;
  }

  it("exports the palette limits", () => {
    expect(MAX_PALETTE_BLOCKS).toBe(16);
    expect(MIN_PALETTE_WEIGHT).toBe(1);
    expect(MAX_PALETTE_WEIGHT).toBe(100);
  });

  it("places the same blocks for the same seed and others for another", () => {
    const blocks = (p: ParsedSchematicProjection) =>
      p.regions[0].blocks.map((b) => p.palette[b.paletteIndex].blockState);
    expect(build(MIX)).toEqual(build(MIX));
    const small: ShapeSpec = { ...MIX, width: 8, height: 8, depth: 8 };
    expect(blocks(build({ ...small, seed: 1 }))).not.toEqual(
      blocks(build({ ...small, seed: 2 })),
    );
    // No seed means seed 0.
    expect(build({ ...MIX, seed: undefined })).toEqual(
      build({ ...MIX, seed: 0 }),
    );
  });

  it("places blocks in proportion to their weights", () => {
    const projection = build(MIX);
    const total = projection.totalBlocks;
    expect(total).toBe(8000);
    const share = (id: string) =>
      projection.palette.find((e) => e.blockId === id)!.count / total;
    expect(share("minecraft:stone_bricks")).toBeCloseTo(0.6, 1);
    expect(share("minecraft:mossy_stone_bricks")).toBeCloseTo(0.3, 1);
    expect(share("minecraft:cracked_stone_bricks")).toBeCloseTo(0.1, 1);
  });

  it("lists each placed state once with its real count", () => {
    const projection = build(MIX);
    expect(projection.palette.map((e) => e.blockState)).toEqual([
      "minecraft:stone_bricks",
      "minecraft:mossy_stone_bricks",
      "minecraft:cracked_stone_bricks",
    ]);
    const counts = projection.palette.map(() => 0);
    for (const block of projection.regions[0].blocks) {
      counts[block.paletteIndex]++;
    }
    expect(counts).toEqual(projection.palette.map((e) => e.count));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(projection.totalBlocks);
  });

  it("leaves out blocks that got no placements", () => {
    // One block, one rare entry: weight 1 against 100 rarely lands.
    const spec: ShapeSpec = {
      ...CUBE,
      width: 1,
      height: 1,
      depth: 1,
      palette: [
        { material: "dirt", weight: 100 },
        { material: "stone", weight: 1 },
      ],
    };
    let seed = 0;
    let projection = build({ ...spec, seed });
    while (projection.palette[0].blockId !== "minecraft:dirt") {
      projection = build({ ...spec, seed: ++seed });
    }
    expect(projection.palette).toEqual([
      {
        blockState: "minecraft:dirt",
        blockId: "minecraft:dirt",
        properties: {},
        count: 1,
      },
    ]);
    expect(projection.regions[0].blocks[0].paletteIndex).toBe(0);

    // Only the second entry placed: its paletteIndex is remapped to 0.
    seed = 0;
    const flipped: ShapeSpec = {
      ...spec,
      palette: [
        { material: "dirt", weight: 1 },
        { material: "stone", weight: 100 },
      ],
    };
    projection = build({ ...flipped, seed });
    while (projection.palette[0].blockId !== "minecraft:stone") {
      projection = build({ ...flipped, seed: ++seed });
    }
    expect(projection.palette.map((e) => e.blockId)).toEqual([
      "minecraft:stone",
    ]);
    expect(projection.regions[0].blocks[0].paletteIndex).toBe(0);
  });

  it("merges entries 1.12.2 writes as the same state", () => {
    const projection = build({
      ...CUBE,
      width: 4,
      height: 4,
      depth: 4,
      versionId: "1.12.2",
      palette: [
        { material: "oak_log[axis=y]", weight: 1 },
        // Bark-only logs are written as 1.12's axis=none oak log.
        { material: "oak_wood[axis=y]", weight: 1 },
        { material: "oak_wood[axis=x]", weight: 1 },
        { material: "granite", weight: 1 },
      ],
    });
    const states = projection.palette.map((e) => e.blockState);
    expect([...states].sort()).toEqual([
      "minecraft:log[axis=none,variant=oak]",
      "minecraft:log[axis=y,variant=oak]",
      "minecraft:stone[variant=granite]",
    ]);
    expect(projection.palette.reduce((n, e) => n + e.count, 0)).toBe(64);
    for (const block of projection.regions[0].blocks) {
      expect(projection.palette[block.paletteIndex]).toBeDefined();
    }
  });

  it("matches the material shorthand with a one-block palette", () => {
    const material = build({ ...SPHERE, material: "oak_log[axis=x]" });
    expect(
      build({
        ...SPHERE,
        material: undefined,
        palette: [{ material: "oak_log[axis=x]", weight: 7 }],
        seed: 99,
      }),
    ).toEqual(material);
    expect(material.palette).toHaveLength(1);
    expect(material.regions[0].blocks.every((b) => b.paletteIndex === 0)).toBe(
      true,
    );
    // The palette wins over material.
    expect(
      build({
        ...SPHERE,
        material: "dirt",
        palette: [{ material: "oak_log[axis=x]", weight: 1 }],
      }),
    ).toEqual(material);
  });

  it("works for previews", () => {
    const preview = buildShapePreview(MIX, MAX_SHAPE_BLOCKS);
    expect(preview.ok && preview.projection).toEqual(build(MIX));
  });

  it("rejects invalid palettes, naming the entry or rule", () => {
    const entries = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        material: `create:block_${i}`,
        weight: 1,
      }));
    expect(errorOf({ ...CUBE, palette: [] })).toBe(
      "Choose at least one block.",
    );
    expect(errorOf({ ...CUBE, palette: entries(16) })).toBeNull();
    expect(errorOf({ ...CUBE, palette: entries(17) })).toBe(
      "A shape can mix at most 16 blocks, not 17.",
    );
    for (const weight of [0, 101, 1.5, Number.NaN]) {
      expect(
        errorOf({
          ...CUBE,
          palette: [
            { material: "dirt", weight: 1 },
            { material: "minecraft:mossy_stone_bricks", weight },
          ],
        }),
      ).toBe(
        "Block 2 (minecraft:mossy_stone_bricks): The weight must be a whole number from 1 to 100.",
      );
    }
    expect(
      errorOf({
        ...CUBE,
        palette: [
          { material: "oak_log[axis=x]", weight: 1 },
          { material: "minecraft:oak_log[axis=x]", weight: 2 },
        ],
      }),
    ).toBe(
      "Block 2 (minecraft:oak_log[axis=x]): minecraft:oak_log[axis=x] is already block 1.",
    );
    expect(
      errorOf({
        ...CUBE,
        palette: [
          { material: "dirt", weight: 1 },
          { material: "not a block", weight: 1 },
        ],
      }),
    ).toBe(
      'Block 2 (not a block): "not a block" isn\'t a block id. Use namespace:block or namespace:block[property=value].',
    );
    expect(
      errorOf({
        ...CUBE,
        palette: [
          { material: "dirt", weight: 1 },
          { material: " ", weight: 1 },
        ],
      }),
    ).toBe("Block 2: Choose a material.");
    expect(
      errorOf({
        ...CUBE,
        versionId: "1.18.2",
        palette: [
          { material: "dirt", weight: 1 },
          { material: "cherry_planks", weight: 1 },
        ],
      }),
    ).toBe(
      "Block 2 (cherry_planks): minecraft:cherry_planks isn't a block in Minecraft 1.18.2.",
    );
    const noLegacy = errorOf({
      ...CUBE,
      versionId: "1.12.2",
      palette: [{ material: "minecraft:mushroom_stem", weight: 1 }],
    });
    expect(noLegacy).toMatch(/^Block 1 \(minecraft:mushroom_stem\): /);
    expect(noLegacy).toContain("has no Minecraft 1.12.2 equivalent.");
    for (const seed of [Number.NaN, 1.5, 0.25, -1, MAX_PALETTE_SEED + 1]) {
      expect(errorOf({ ...MIX, seed })).toBe(
        `The seed must be a whole number from 0 to ${MAX_PALETTE_SEED}.`,
      );
    }
    expect(errorOf({ ...MIX, seed: MAX_PALETTE_SEED })).toBeNull();
  });

  it("keeps the material shorthand's messages unprefixed", () => {
    expect(
      errorOf({ ...SPHERE, material: "cherry_planks", versionId: "1.18.2" }),
    ).toBe("minecraft:cherry_planks isn't a block in Minecraft 1.18.2.");
    expect(errorOf({ ...SPHERE, material: "air" })).toBe(
      "minecraft:air would generate an empty schematic.",
    );
    expect(errorOf({ ...SPHERE, material: undefined })).toBe(
      "Choose a material.",
    );
  });

  it("names the shape after the first block", () => {
    expect(defaultShapeName(SPHERE)).toBe("stone_bricks_ellipsoid_5x5x5");
    expect(defaultShapeName({ ...MIX, material: "dirt" })).toBe(
      "stone_bricks_cuboid_20x20x20",
    );
    expect(build(MIX).name).toBe("stone_bricks_cuboid_20x20x20");
  });
});
