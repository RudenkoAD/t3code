// @effect-diagnostics nodeBuiltinImport:off -- Verifies the exact peer chain supplied by Electron.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { Certificate, Session } from "electron";

const run = NodeUtil.promisify(NodeChildProcess.execFile);

export async function verifyPreviewCertificate(
  hostname: string,
  chain: readonly string[],
  caFile: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  let directory: string | undefined;
  try {
    const leaf = new NodeCrypto.X509Certificate(chain[0] ?? "");
    if (
      !(NodeNet.isIP(hostname)
        ? leaf.checkIP(hostname)
        : leaf.checkHost(hostname, { subject: "never", partialWildcards: false }))
    )
      return false;
    directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-preview-tls-"));
    const leafFile = NodePath.join(directory, "peer.pem");
    await NodeFSP.writeFile(leafFile, leaf.toString());
    const args = ["verify", "-purpose", "sslserver", "-trusted", caFile];
    if (chain.length > 1) {
      const issuers = NodePath.join(directory, "issuers.pem");
      await NodeFSP.writeFile(issuers, chain.slice(1).join("\n"));
      args.push("-untrusted", issuers);
    }
    const { stdout } = await run(
      platform === "win32" ? "openssl.exe" : "/usr/bin/openssl",
      [...args, leafFile],
      { timeout: 5000 },
    );
    return stdout.trim() === leafFile + ": OK";
  } catch {
    return false;
  } finally {
    if (directory) await NodeFSP.rm(directory, { recursive: true, force: true });
  }
}

export function configurePreviewCertificateTrust(session: Session, platform: NodeJS.Platform) {
  const caFile = NodePath.join(
    process.env.T3CODE_HOME || NodePath.join(NodeOS.homedir(), ".t3"),
    "browser-ca.pem",
  );
  if (!NodeFS.existsSync(caFile)) return;
  session.setCertificateVerifyProc((request, callback) => {
    if (request.errorCode !== -202) {
      callback(-3);
      return;
    }
    const chain: string[] = [];
    let certificate: Certificate | undefined = request.certificate;
    while (certificate && !chain.includes(certificate.data) && chain.length < 16) {
      chain.push(certificate.data);
      certificate = certificate.issuerCert;
    }
    void verifyPreviewCertificate(request.hostname, chain, caFile, platform).then(
      (valid) => callback(valid ? 0 : -3),
      () => callback(-3),
    );
  });
}
