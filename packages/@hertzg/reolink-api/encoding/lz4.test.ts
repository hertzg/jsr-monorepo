import { test } from "node:test";
import { assertEquals, assertThrows } from "@std/assert";
import { decodeHex } from "@std/encoding/hex";
import { decodeLz4Frame } from "./lz4.ts";

test("decodeLz4Frame copies a match that overlaps the bytes it writes", () => {
  const frame = decodeHex(
    "04224d18604082" + "09000000" + "1461010040" + "61616161" + "00000000",
  );

  assertEquals(
    new TextDecoder().decode(decodeLz4Frame(frame)),
    "aaaaaaaaaaaaa",
  );
});

test("decodeLz4Frame reads a literal length that continues past the token", () => {
  const literals = "000102030405060708090a0b0c0d0e0f1011";
  const frame = decodeHex(
    "04224d18604082" + "14000000" + "f003" + literals + "00000000",
  );

  assertEquals(decodeLz4Frame(frame), decodeHex(literals));
});

test("decodeLz4Frame lets a match reach back into an earlier block", () => {
  const frame = decodeHex(
    "04224d18404082" +
      "04000080" + "61626364" +
      "09000000" + "0004005065666768" + "69" +
      "00000000",
  );

  assertEquals(
    new TextDecoder().decode(decodeLz4Frame(frame)),
    "abcdabcdefghi",
  );
});

test("decodeLz4Frame skips the content size, block checksums and content checksum", () => {
  const frame = decodeHex(
    "04224d187c40" + "0300000000000000" + "82" +
      "03000080" + "010203" + "aaaaaaaa" +
      "00000000" + "bbbbbbbb",
  );

  assertEquals(decodeLz4Frame(frame), Uint8Array.of(1, 2, 3));
});

test("decodeLz4Frame rejects bytes without the LZ4 magic", () => {
  assertThrows(
    () => decodeLz4Frame(decodeHex("1f8b0800000000000000")),
    Error,
    "magic",
  );
});
