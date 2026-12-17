import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { decodeHex } from "@std/encoding/hex";
import { createMediaDecodeStream } from "./media.ts";

test("createMediaDecodeStream reads a stream info record", async () => {
  const bytes = decodeHex(
    "31303032" + "20000000" + "000a0000" + "80070000" +
      "000102030405060708090a0b0c0d0e0f",
  );

  const records = await Array.fromAsync(
    ReadableStream.from([bytes]).pipeThrough(createMediaDecodeStream()),
  );

  assertEquals(records, [{
    type: "info",
    width: 2560,
    height: 1920,
    rest: decodeHex("000102030405060708090a0b0c0d0e0f"),
  }]);
});

test("createMediaDecodeStream reads a keyframe with its extra header and drops the padding", async () => {
  const bytes = decodeHex(
    "30306463" + "48323634" + "05000000" + "08000000" + "9251d5be" +
      "04000000" + "806f1c6b0a0b0c0d" + "0000000165" + "000000",
  );

  const records = await Array.fromAsync(
    ReadableStream.from([bytes]).pipeThrough(createMediaDecodeStream()),
  );

  assertEquals(records, [{
    type: "video",
    codec: "H264",
    keyframe: true,
    timestampMicros: 0xbed55192,
    unknown: 4,
    extraHeader: decodeHex("806f1c6b0a0b0c0d"),
    data: decodeHex("0000000165"),
  }]);
});

test("createMediaDecodeStream reads a delta frame without an extra header", async () => {
  const bytes = decodeHex(
    "30316463" + "48323635" + "08000000" + "00000000" + "4e8ed4be" +
      "04000000" + "0000000102030405",
  );

  const records = await Array.fromAsync(
    ReadableStream.from([bytes]).pipeThrough(createMediaDecodeStream()),
  );

  assertEquals(records, [{
    type: "video",
    codec: "H265",
    keyframe: false,
    timestampMicros: 0xbed48e4e,
    unknown: 4,
    extraHeader: new Uint8Array(0),
    data: decodeHex("0000000102030405"),
  }]);
});

test("createMediaDecodeStream reads AAC and ADPCM audio", async () => {
  const bytes = decodeHex(
    "3035776203000300" + "aabbcc" + "0000000000" +
      "3031776208000800" + "0102030405060708",
  );

  const records = await Array.fromAsync(
    ReadableStream.from([bytes]).pipeThrough(createMediaDecodeStream()),
  );

  assertEquals(records, [
    { type: "audio", codec: "aac", data: decodeHex("aabbcc") },
    { type: "audio", codec: "adpcm", data: decodeHex("0102030405060708") },
  ]);
});

test("createMediaDecodeStream reassembles records split byte by byte", async () => {
  const bytes = decodeHex(
    "30316463" + "48323634" + "05000000" + "08000000" + "9251d5be" +
      "04000000" + "1112131415161718" + "0000000141" + "000000" +
      "3035776203000300" + "aabbcc" + "0000000000",
  );

  const records = await Array.fromAsync(
    ReadableStream.from(Array.from(bytes, (byte) => Uint8Array.of(byte)))
      .pipeThrough(createMediaDecodeStream()),
  );

  assertEquals(records, [
    {
      type: "video",
      codec: "H264",
      keyframe: false,
      timestampMicros: 0xbed55192,
      unknown: 4,
      extraHeader: decodeHex("1112131415161718"),
      data: decodeHex("0000000141"),
    },
    { type: "audio", codec: "aac", data: decodeHex("aabbcc") },
  ]);
});

test("createMediaDecodeStream errors on an unknown magic", async () => {
  await assertRejects(
    () =>
      Array.fromAsync(
        ReadableStream.from([decodeHex("3939786300000000")])
          .pipeThrough(createMediaDecodeStream()),
      ),
    Error,
    '"99xc"',
  );
});

test("createMediaDecodeStream errors when the input ends inside a record", async () => {
  await assertRejects(
    () =>
      Array.fromAsync(
        ReadableStream.from([decodeHex("3035776203000300aabb")])
          .pipeThrough(createMediaDecodeStream()),
      ),
    Error,
    "10 bytes of an incomplete record",
  );
});
