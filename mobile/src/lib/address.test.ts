import { expect, test } from "bun:test";
import { addressSheet, chipSheet } from "./address";

test("a name in a message's details offers New Message, then Copy Address, titled with the name over the address", () => {
  const s = addressSheet({ name: "Dana Kim", email: "dana@northwind.io" });
  expect(s.title).toBe("Dana Kim");
  expect(s.message).toBe("dana@northwind.io");
  expect(s.options.map((o) => o.label)).toEqual(["New Message", "Copy Address", "Cancel"]);
});

test("an address with no other name is the title alone, not said twice", () => {
  const bare = addressSheet({ name: "", email: "dana@northwind.io" });
  expect(bare.title).toBe("dana@northwind.io");
  expect(bare.message).toBeUndefined();
  expect(addressSheet({ name: "Dana@Northwind.io", email: "dana@northwind.io" }).message).toBeUndefined();
  expect(addressSheet({ email: "dana@northwind.io" }).title).toBe("dana@northwind.io");
});

test("a chip's menu copies first, then moves, then Remove in red and Cancel", () => {
  const s = chipSheet({ name: "Dana Kim", email: "dana@northwind.io", moves: ["cc", "bcc"] });
  expect(s.options.map((o) => o.label)).toEqual(["Copy Address", "Move to Cc", "Move to Bcc", "Remove", "Cancel"]);
  expect(s.options[s.destructive].id).toBe("remove");
  expect(s.options[s.cancel].id).toBe("cancel");
  expect(s).toMatchObject({ title: "Dana Kim", message: "dana@northwind.io" });
});

test("text that isn't an address has nothing to copy", () => {
  const s = chipSheet({ name: "dana at northwind", email: null, moves: ["to"] });
  expect(s.options.map((o) => o.id)).toEqual(["to", "remove", "cancel"]);
  expect(s.options[s.destructive].id).toBe("remove");
  expect(s.message).toBeUndefined();
});
