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

test("createClient - an unknown reply word rejects only the send it is tagged for", async () => {
  const toRouter = new TransformStream<Uint8Array, Uint8Array>();
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const client = createClient({
    readable: fromRouter.readable,
    writable: toRouter.writable,
  });

  const interfaces = client.send({ command: "/interface/print" });
  const addresses = client.send({ command: "/ip/address/print" });

  const commands = toRouter.readable.getReader();
  const { value: interfacesCommand } = await commands.read();
  const { value: addressesCommand } = await commands.read();
  const interfacesTag = getTag(decodeSentence(interfacesCommand!).words)!;
  const addressesTag = getTag(decodeSentence(addressesCommand!).words)!;
  const router = fromRouter.writable.getWriter();
  router.write(encodeSentence(withTag(["!future"], interfacesTag)));
  router.write(
    encodeSentence(withTag(["!re", "=address=10.0.0.1/24"], addressesTag)),
  );
  router.write(encodeSentence(withTag(["!done"], addressesTag)));
  router.write(encodeSentence(withTag(["!done"], interfacesTag)));

  await assertRejects(() => interfaces, Error, "Unsupported reply: !future");
  assertEquals(await addresses, [
    {
      type: "re",
      attributes: { address: "10.0.0.1/24", ".tag": addressesTag },
    },
  ]);
});

test("createClient - a send still resolves after an unknown reply word arrives twice for a rejected send", async () => {
  const toRouter = new TransformStream<Uint8Array, Uint8Array>();
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const client = createClient({
    readable: fromRouter.readable,
    writable: toRouter.writable,
  });
  const commands = toRouter.readable.getReader();
  const router = fromRouter.writable.getWriter();

  const interfaces = client.send({ command: "/interface/print" });
  const { value: interfacesCommand } = await commands.read();
  const interfacesTag = getTag(decodeSentence(interfacesCommand!).words)!;
  router.write(encodeSentence(withTag(["!future"], interfacesTag)));
  await assertRejects(() => interfaces, Error, "Unsupported reply: !future");
  router.write(encodeSentence(withTag(["!future"], interfacesTag)));

  const identity = client.send({ command: "/system/identity/print" });
  const { value: identityCommand } = await commands.read();
  const identityTag = getTag(decodeSentence(identityCommand!).words)!;
  router.write(encodeSentence(withTag(["!re", "=name=router"], identityTag)));
  router.write(encodeSentence(withTag(["!done"], identityTag)));

  assertEquals(await identity, [
    { type: "re", attributes: { name: "router", ".tag": identityTag } },
  ]);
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

// The tests below hang on a client that misses the end of the connection, so
// each gets a short timeout to fail instead.

test(
  "createClient - a pending send rejects when the router closes the connection",
  { timeout: 1000 },
  async () => {
    const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
    const client = createClient({
      readable: fromRouter.readable,
      writable: new WritableStream(),
    });

    const replies = client.send({ command: "/interface/print" });
    await fromRouter.writable.close();

    await assertRejects(() => replies, Error, "Connection closed");
    await setTimeout(0);
  },
);

test(
  "createClient - a send after the router closed the connection rejects",
  { timeout: 1000 },
  async () => {
    const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
    const client = createClient({
      readable: fromRouter.readable,
      writable: new WritableStream(),
    });
    const pending = client.send({ command: "/interface/print" });
    await fromRouter.writable.close();
    await assertRejects(() => pending);

    await assertRejects(
      () => client.send({ command: "/ip/address/print" }),
      Error,
      "Connection closed",
    );
    await setTimeout(0);
  },
);

test(
  "createClient - an untagged !fatal rejects every pending send with its message",
  { timeout: 1000 },
  async () => {
    const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
    const client = createClient({
      readable: fromRouter.readable,
      writable: new WritableStream(),
    });

    const interfaces = client.send({ command: "/interface/print" });
    const addresses = client.send({ command: "/ip/address/print" });
    await fromRouter.writable.getWriter().write(
      encodeSentence(["!fatal", "=message=session terminated on request"]),
    );

    await assertRejects(
      () => interfaces,
      Error,
      "session terminated on request",
    );
    await assertRejects(
      () => addresses,
      Error,
      "session terminated on request",
    );
    await setTimeout(0);
  },
);

test(
  "createClient - quit resolves when the router answers /quit with !fatal and closes",
  { timeout: 1000 },
  async () => {
    const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
    const client = createClient({
      readable: fromRouter.readable,
      writable: new WritableStream(),
    });

    const quit = client.quit();
    const router = fromRouter.writable.getWriter();
    await router.write(
      encodeSentence(["!fatal", "=message=session terminated on request"]),
    );
    await router.close();

    await quit;
    await setTimeout(0);
  },
);

test(
  "createClient - a send after the write pipe failed rejects",
  { timeout: 1000 },
  async () => {
    const client = createClient({
      readable: new ReadableStream(),
      writable: new WritableStream({
        write: () => Promise.reject(new Error("write EPIPE")),
      }),
    });
    await assertRejects(() => client.send({ command: "/interface/print" }));

    await assertRejects(
      () => client.send({ command: "/ip/address/print" }),
      Error,
      "write EPIPE",
    );
    await setTimeout(0);
  },
);
