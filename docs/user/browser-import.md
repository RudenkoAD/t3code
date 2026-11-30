# Import browser sessions

The desktop app can import cookies from another browser so you can reuse its signed-in sessions
in the preview browser.

Open **Settings → Browser → Browser profiles → Add profile**, then choose a browser under
**Import from**. Close the source browser before importing, and allow an operating-system keyring
unlock prompt if one appears.

This is a one-time copy. Later login changes stay separate between the two browsers, and some
sites may still require you to sign in again.

On macOS, Safari imports need Full Disk Access. Choose **Allow**, drag T3 Code into the
System Settings permission list, and turn access on. **Continue** becomes available when access
is detected. macOS may require you to quit and reopen T3 Code before the grant applies; reopen
the import wizard afterward. You can revoke Full Disk Access once the import is done.

On Windows, import supports Firefox, Zen, and Helium profiles that use standard profile encryption.
Other Chromium-based browsers use app-bound encryption and cannot be imported. Partitioned cookies
are skipped on all platforms.

## Trust an additional certificate authority

To trust an additional CA in the desktop preview browser, save its PEM-encoded root
certificate as `~/.t3/browser-ca.pem` (or under `T3CODE_HOME` if configured), then
quit and reopen T3 Code. This applies across desktop browser profiles. Use a root
obtained directly from the authority. For Russian Trusted Root CA, use the
[official PEM download](https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt).
Remove the file and restart the app to withdraw trust.

Verification requires `/usr/bin/openssl` on macOS or Linux, or OpenSSL on Windows.
