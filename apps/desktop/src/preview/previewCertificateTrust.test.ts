// @effect-diagnostics nodeBuiltinImport:off -- Generates isolated TLS fixtures in a temporary directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import { verifyPreviewCertificate } from "./previewCertificateTrust.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
let directory: string;
let leaf: string;
let caFile: string;
let unrelatedCaFile: string;

beforeAll(async () => {
  directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-preview-cert-test-"));
  const caKey = NodePath.join(directory, "ca.key");
  caFile = NodePath.join(directory, "ca.pem");
  unrelatedCaFile = NodePath.join(directory, "unrelated-ca.pem");
  const leafKey = NodePath.join(directory, "leaf.key");
  const leafRequest = NodePath.join(directory, "leaf.csr");
  const extensions = NodePath.join(directory, "leaf.ext");
  leaf = NodePath.join(directory, "leaf.pem");
  const unrelatedKey = NodePath.join(directory, "unrelated-ca.key");

  await execFile("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    caKey,
    "-out",
    caFile,
    "-subj",
    "/CN=Preview Test CA",
    "-days",
    "2",
  ]);
  await execFile("openssl", [
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    leafKey,
    "-out",
    leafRequest,
    "-subj",
    "/CN=preview.example.test",
  ]);
  await NodeFSP.writeFile(
    extensions,
    "subjectAltName=DNS:preview.example.test\nextendedKeyUsage=serverAuth\n",
  );
  await execFile("openssl", [
    "x509",
    "-req",
    "-in",
    leafRequest,
    "-CA",
    caFile,
    "-CAkey",
    caKey,
    "-CAcreateserial",
    "-out",
    leaf,
    "-days",
    "2",
    "-extfile",
    extensions,
  ]);
  await execFile("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    unrelatedKey,
    "-out",
    unrelatedCaFile,
    "-subj",
    "/CN=Unrelated Preview Test CA",
    "-days",
    "2",
  ]);
});

afterAll(async () => {
  await NodeFSP.rm(directory, { recursive: true, force: true });
});

it("trusts a valid certificate chain for its hostname", async () => {
  const [leafPem, caPem] = await Promise.all([
    NodeFSP.readFile(leaf, "utf8"),
    NodeFSP.readFile(caFile, "utf8"),
  ]);

  await expect(
    verifyPreviewCertificate(
      "preview.example.test",
      [leafPem, caPem],
      caFile,
      HostProcess.Platform.defaultValue(),
    ),
  ).resolves.toBe(true);
});

it("rejects a valid chain when the hostname does not match", async () => {
  const [leafPem, caPem] = await Promise.all([
    NodeFSP.readFile(leaf, "utf8"),
    NodeFSP.readFile(caFile, "utf8"),
  ]);

  await expect(
    verifyPreviewCertificate(
      "other.example.test",
      [leafPem, caPem],
      caFile,
      HostProcess.Platform.defaultValue(),
    ),
  ).resolves.toBe(false);
});

it("rejects a certificate chain signed by an untrusted CA", async () => {
  const [leafPem, caPem] = await Promise.all([
    NodeFSP.readFile(leaf, "utf8"),
    NodeFSP.readFile(caFile, "utf8"),
  ]);

  await expect(
    verifyPreviewCertificate(
      "preview.example.test",
      [leafPem, caPem],
      unrelatedCaFile,
      HostProcess.Platform.defaultValue(),
    ),
  ).resolves.toBe(false);
});
