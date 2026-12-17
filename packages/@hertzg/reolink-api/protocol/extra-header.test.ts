import { test } from "node:test";
import { assertEquals, assertThrows } from "@std/assert";
import { decodeHex } from "@std/encoding/hex";
import { parseExtraHeader } from "./extra-header.ts";

/** A main stream delta frame with one vehicle box, captured from a Video Doorbell PoE. */
function vehicleFrame(): Uint8Array {
  return decodeHex(
    "ffbd00010b000108009251d5be0400000002ac000104006c7a342002a2000422" +
      "4d186440a78f000000f00901cd00011d000108004e8ed4be04000000050800b0" +
      "1b030001008f0304002002a0010420000c2f022a40000cdf0a005800bd003201" +
      "6a016100034d000c0f20000d1f0540000c2f02d1d0002f1f2ed0000c170ed000" +
      "3f010000d4004e2f03d4d4002f1f2dd4000c1a0dd4000f87010d0f20000d2f05" +
      "2170000bf00307010000040b00fc08000105e8030700b108000000009f69b0bf",
  );
}

/** The delta frame between two inferences, from the same capture: 99 bytes of TLV, 5 of padding. */
function inBetweenFrame(): Uint8Array {
  return decodeHex(
    "ff6000010b000108004e8ed4be04000000024f000104006c7a34200245000422" +
      "4d186440a732000000a101240001030002000004060011020600170306001105" +
      "0c001f022700131f03270013e0040b00fc08000105e8030700b1080000000035" +
      "3300e70000000000",
  );
}

test("parseExtraHeader reads the frame time", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(header?.frameTimeMicros, 0x04bed55192);
});

test("parseExtraHeader reads the vehicle box with its grid, inference time and counter", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(header?.groups[0].tag, 1);
  assertEquals(header?.groups[0].classes[2], {
    tag: 2,
    result: {
      inferenceTimeMicros: 0x04bed48e4e,
      counter: 0x031bb0,
      gridWidth: 544,
      gridHeight: 416,
      boxes: [{
        x1: 88,
        y1: 189,
        x2: 306,
        y2: 362,
        unknown: 97,
        rest: new Uint8Array(0),
      }],
    },
  });
});

test("parseExtraHeader reads a class that sees nothing as a result without boxes", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(header?.groups[0].classes[0], {
    tag: 1,
    result: {
      inferenceTimeMicros: 0x04bed48e4e,
      counter: 0x031bb0,
      gridWidth: 544,
      gridHeight: 416,
      boxes: [],
    },
  });
});

test("parseExtraHeader keeps the class tags of every group in the order sent", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(
    header?.groups.map((group) => [
      group.tag,
      group.classes.map((entry) => entry.tag),
    ]),
    [
      [1, [1, 4, 2, 3, 3, 5]],
      [2, [1, 4, 2, 3, 3, 5]],
      [3, [1, 4, 2, 3, 3, 5]],
    ],
  );
});

test("parseExtraHeader keeps the unknown bytes after a box in groups 2 and 3", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(
    header?.groups.map((group) => group.classes[2].result?.boxes[0].rest),
    [new Uint8Array(0), Uint8Array.of(1, 0, 0, 0), Uint8Array.of(1, 0, 0)],
  );
});

test("parseExtraHeader keeps the unknown tag 7 of group 3", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(header?.groups[2].classes[5].result?.tag7, Uint8Array.of(0));
  assertEquals(header?.groups[0].classes[5].result?.tag7, undefined);
});

test("parseExtraHeader keeps the unknown tag 4 of the inflated data as sent", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: vehicleFrame(),
  });

  assertEquals(header?.others, [
    { tag: 4, value: decodeHex("fc08000105e8030700b108") },
  ]);
});

test("parseExtraHeader reads a frame between two inferences as no new result", () => {
  const header = parseExtraHeader({
    keyframe: false,
    extraHeader: inBetweenFrame(),
  });

  assertEquals(header?.frameTimeMicros, 0x04bed48e4e);
  assertEquals(
    header?.groups.map((group) => group.classes),
    [
      [{ tag: 1 }, { tag: 4 }, { tag: 2 }, { tag: 3 }, { tag: 3 }, { tag: 5 }],
      [{ tag: 1 }, { tag: 4 }, { tag: 2 }, { tag: 3 }, { tag: 3 }, { tag: 5 }],
      [{ tag: 1 }, { tag: 4 }, { tag: 2 }, { tag: 3 }, { tag: 3 }, { tag: 5 }],
    ],
  );
});

test("parseExtraHeader reads the 8 leading bytes of a keyframe", () => {
  const header = parseExtraHeader({
    keyframe: true,
    extraHeader: new Uint8Array([
      ...decodeHex("806f1c6b" + "0a0b0c0d"),
      ...vehicleFrame(),
    ]),
  });

  assertEquals(header?.keyframeUnixSeconds, 0x6b1c6f80);
  assertEquals(header?.keyframeUnknown, Uint8Array.of(0x0a, 0x0b, 0x0c, 0x0d));
  assertEquals(header?.frameTimeMicros, 0x04bed55192);
});

test("parseExtraHeader returns nothing for the sub stream's 8-byte keyframe header", () => {
  assertEquals(
    parseExtraHeader({
      keyframe: true,
      extraHeader: decodeHex("806f1c6b0a0b0c0d"),
    }),
    undefined,
  );
});

test("parseExtraHeader returns nothing for an empty extra header", () => {
  assertEquals(
    parseExtraHeader({ keyframe: false, extraHeader: new Uint8Array(0) }),
    undefined,
  );
});

test("parseExtraHeader rejects a compression other than lz4", () => {
  const extraHeader = vehicleFrame();
  extraHeader.set(new TextEncoder().encode("zstd"), 23);

  assertThrows(
    () => parseExtraHeader({ keyframe: false, extraHeader }),
    Error,
    '"zstd"',
  );
});
