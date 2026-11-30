# Import browser sessions

Import cookies from another browser into the desktop app's [preview browser](./browser.md) so you can reuse existing signed-in sessions.

## Import a profile

1. Close the source browser.
2. Open **Settings → Browser → Browser profiles → Add profile** and choose a browser under **Import from**.
3. Allow any OS keyring unlock prompt.

This is a one-time copy—later login changes stay separate, and some sites may still require signing in again.

## Platform notes

- **macOS (Safari)**: Requires temporary **Full Disk Access** (grant in System Settings, quit/reopen T3 Code if macOS requires it, then reopen the import wizard). You can revoke Full Disk Access afterward.
- **Windows**: Supports Firefox, Zen, and Helium profiles using standard encryption. Other Chromium browsers use app-bound encryption and cannot be imported.
- Partitioned cookies are skipped on all platforms. Administrators can disable cookie import via [managed policy](./managed-policy.md#other-capabilities).

## Trust an additional certificate authority

To trust an additional CA in the desktop preview browser, save its PEM-encoded root
certificate as `~/.t3/browser-ca.pem` (or under `T3CODE_HOME` if configured), then
quit and reopen T3 Code. This applies across desktop browser profiles. Use a root
obtained directly from the authority. For Russian Trusted Root CA, use the
[official PEM download](https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt).
Remove the file and restart the app to withdraw trust.

Verification requires `/usr/bin/openssl` on macOS or Linux, or OpenSSL on Windows.
