import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { assertEquals, assertRejects } from "@std/assert";
import { createClient } from "./client.ts";
import { decodeSentence, encodeSentence } from "./encoding/sentence.ts";
import { getTag, withTag } from "./utils/tag.ts";

// `bun test` fails the running test on any unhandled rejection. The tests
// about broken connections wait one macrotask at the end so a stray rejection
// surfaces inside the test that caused it.

test("createClient - send resolves with no replies when the router answers !empty", async () => {
  const toRouter = new TransformStream<Uint8Array, Uint8Array>();
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const client = createClient({
    readable: fromRouter.readable,
    writable: toRouter.writable,
  });

  const replies = client.send({ command: "/tool/sms/inbox/print" });

  const { value: command } = await toRouter.readable.getReader().read();
  const tag = getTag(decodeSentence(command!).words)!;
  const router = fromRouter.writable.getWriter();
  await router.write(encodeSentence(withTag(["!empty"], tag)));
  await router.write(encodeSentence(withTag(["!done"], tag)));

  assertEquals(await replies, []);
});

test("createClient - a reset connection rejects the pending send and nothing else", async () => {
  const reset = Promise.withResolvers<never>();
  const client = createClient({
    readable: new ReadableStream({ pull: () => reset.promise }),
    writable: new WritableStream({ write: () => reset.promise }),
  });

  const replies = client.send({ command: "/interface/print" });
  reset.reject(new Error("read ECONNRESET"));

  await assertRejects(() => replies, Error, "read ECONNRESET");
  await setTimeout(0);
});

test("createClient - a send stuck behind a full socket rejects when the connection resets", async () => {
  const reset = Promise.withResolvers<never>();
  const client = createClient({
    readable: new ReadableStream({ pull: () => reset.promise }),
    writable: new WritableStream({}, { highWaterMark: 0 }),
  });

  const replies = client.send({ command: "/interface/print" });
  reset.reject(new Error("read ECONNRESET"));

  await assertRejects(() => replies, Error, "read ECONNRESET");
  await setTimeout(0);
});

test("createClient - quit leaves nothing unhandled when the socket resets on close", async () => {
  const client = createClient({
    readable: new ReadableStream({ start: (router) => router.close() }),
    writable: new WritableStream({
      close: () => Promise.reject(new Error("read ECONNRESET")),
    }),
  });

  await client.quit();
  await setTimeout(0);
});
