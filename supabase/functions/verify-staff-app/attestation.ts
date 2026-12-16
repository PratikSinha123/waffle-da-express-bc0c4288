import "npm:reflect-metadata@0.2.2";
import {
  BasicConstraintsExtension,
  X509Certificate,
} from "npm:@peculiar/x509@1.14.0";
import * as der from "npm:asn1js@3.0.6";

const signer =
  "a8b307179a02461b5924d8462a7511097bd3d4f23d1a51a73becbfc5f990f4b2";
const app = "com.waffleexpress.admin.waffle_express_admin";
const oid = "1.3.6.1.4.1.11129.2.1.17";

function requireValid(condition: unknown, check = "invalid-attestation"):
  asserts condition {
  if (!condition) throw new Error(check);
}
function decode(data: ArrayBuffer) {
  const parsed = der.fromBER(data);
  requireValid(
    parsed.offset === data.byteLength && parsed.result instanceof der.Sequence,
    "invalid-der",
  );
  return parsed.result.valueBlock.value;
}
function field(list: der.AsnType, tag: number) {
  requireValid(list instanceof der.Sequence);
  const fields = list.valueBlock.value.filter((x) =>
    x.idBlock.tagClass === 3 && x.idBlock.tagNumber === tag
  );
  const item = fields[0];
  requireValid(
    fields.length === 1 && item instanceof der.Constructed &&
      item.valueBlock.value.length === 1,
  );
  return item.valueBlock.value[0];
}
function octets(value: der.AsnType) {
  requireValid(value instanceof der.OctetString);
  return value.valueBlock.valueHex;
}
function single(value: der.AsnType) {
  requireValid(value instanceof der.Set && value.valueBlock.value.length === 1);
  return value.valueBlock.value[0];
}
function number(value: der.AsnType) {
  requireValid(value instanceof der.Integer || value instanceof der.Enumerated);
  return value.valueBlock.valueDec;
}
export function checkDescription(bytes: ArrayBuffer, challenge: string) {
  const desc = decode(bytes);
  requireValid(
    [1, 2].includes(number(desc[1])) && [1, 2].includes(number(desc[3])),
  );
  const text = new TextDecoder();
  requireValid(text.decode(octets(desc[4])) === challenge, "challenge-mismatch");
  const boot = field(desc[7], 704);
  requireValid(boot instanceof der.Sequence, "missing-root-of-trust");
  const [, locked, state] = boot.valueBlock.value;
  requireValid(
    locked instanceof der.Boolean && locked.valueBlock.value &&
      number(state) === 0,
    "device-not-locked-or-verified-boot-failed",
  );
  const [packages, signatures] = decode(octets(field(desc[6], 709)));
  const pkg = single(packages);
  requireValid(pkg instanceof der.Sequence, "invalid-package-description");
  requireValid(
    text.decode(octets(pkg.valueBlock.value[0])) === app &&
      number(pkg.valueBlock.value[1]) >= 3,
    "package-name-or-version-mismatch",
  );
  const digest = new Uint8Array(octets(single(signatures)));
  requireValid(
    Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    ) === signer,
    "apk-signing-certificate-mismatch",
  );
}

async function google(path: string) {
  const response = await fetch(
    "https://android.googleapis.com/attestation/" + path,
    {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
  requireValid(response.ok, "google-attestation-api-unavailable");
  return await response.json();
}

export async function verifyChain(chain: string[], challenge: string) {
  requireValid(Array.isArray(chain) && chain.length >= 2 && chain.length <= 8, "invalid-certificate-chain-length");
  const certs = chain.map((value) => {
    requireValid(typeof value === "string" && value.length <= 16000, "invalid-certificate-entry");
    return new X509Certificate(value);
  });
  const [roots, status] = await Promise.all([google("root"), google("status")]);
  requireValid(Array.isArray(roots) && status?.entries, "google-attestation-response-invalid");
  const last = certs.length - 1;
  requireValid(
    roots.some((pem) => new X509Certificate(pem).equal(certs[last])),
    "untrusted-attestation-root",
  );
  // Walk from Google's root and reject any additional attestation below the first.
  for (let i = last; i >= 0; i--) {
    const cert = certs[i];
    const serial = cert.serialNumber.toLowerCase().replace(/^0+/, "");
    requireValid(!Object.hasOwn(status.entries, serial), "certificate-revoked");
    requireValid(
      cert.notBefore.getTime() <= Date.now() &&
        cert.notAfter.getTime() >= Date.now(),
      "certificate-expired-or-not-yet-valid",
    );
    if (i > 0) {
      requireValid(!cert.getExtension(oid), "unexpected-attestation-extension-in-issuer");
      const ca = cert.getExtension(BasicConstraintsExtension);
      requireValid(
        ca?.ca && (ca.pathLength === undefined || i - 1 <= ca.pathLength),
        "invalid-certificate-authority-chain",
      );
    }
    if (i < last) {
      const issuer = certs[i + 1];
      requireValid(
        cert.issuer === issuer.subject &&
          await cert.verify({ publicKey: issuer.publicKey }),
        "certificate-signature-chain-invalid",
      );
    }
  }
  const ext = certs[0].getExtension(oid);
  requireValid(ext, "missing-android-attestation-extension");
  checkDescription(ext.value, challenge);
}
