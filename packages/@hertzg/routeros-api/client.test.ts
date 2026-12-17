import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { createClient } from "./client.ts";
import { decodeSentence, encodeSentence } from "./encoding/sentence.ts";
import { getTag, withTag } from "./utils/tag.ts";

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
