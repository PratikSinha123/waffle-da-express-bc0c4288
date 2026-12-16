import * as der from "npm:asn1js@3.0.6";
import { checkDescription, verifyChain } from "./attestation.ts";

const seq = (...value: der.AsnType[]) => new der.Sequence({ value });
const set = (...value: der.AsnType[]) => new der.Set({ value });
const int = (value: number) => new der.Integer({ value });
const en = (value: number) => new der.Enumerated({ value });
const octets = (valueHex: ArrayBuffer) => new der.OctetString({ valueHex });
const str = (s: string) => octets(new TextEncoder().encode(s).buffer);
const tag = (tagNumber: number, item: der.AsnType) =>
  new der.Constructed({ idBlock: { tagClass: 3, tagNumber }, value: [item] });
function sample(
  { locked = true, security = 1, correct = true, version = 3 } = {},
) {
  const signer =
    "a8b307179a02461b5924d8462a7511097bd3d4f23d1a51a73becbfc5f990f4b2";
  const hash = Uint8Array.from(
    signer.match(/../g)!,
    (hex) => parseInt(hex, 16),
  );
  if (!correct) hash[0] ^= 1;
  const appId = seq(
    set(seq(str("com.waffleexpress.admin.waffle_express_admin"), int(version))),
    set(octets(hash.buffer)),
  );
  const root = seq(
    str("key"),
    new der.Boolean({ value: locked }),
    en(0),
    str("hash"),
  );
  return seq(
    int(4),
    en(security),
    int(41),
    en(security),
    str("challenge"),
    str(""),
    seq(tag(709, octets(appId.toBER(false)))),
    seq(tag(704, root)),
  ).toBER(false);
}
Deno.test("parses a matching hardware attestation description", () =>
  checkDescription(sample(), "challenge"));
for (
  const [name, options, challenge] of [
    ["wrong key", { correct: false }, "challenge"],
    ["unlocked bootloader", { locked: false }, "challenge"],
    ["software key", { security: 0 }, "challenge"],
    ["outdated build", { version: 2 }, "challenge"],
    ["different challenge", {}, "changed"],
  ] as const
) {
  Deno.test("rejects " + name, () => {
    try {
      checkDescription(sample(options), challenge);
    } catch {
      return;
    }
    throw Error("accepted invalid description");
  });
}
Deno.test("rejects missing certificate chain", async () => {
  try {
    await verifyChain([], "challenge");
  } catch {
    return;
  }
  throw Error("expected rejection");
});
