# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

If you discover a security issue, privacy leak, Electron sandbox bypass, or unsafe update/plugin behavior in **PoEToolkit**:

1. **Do not** open a public GitHub issue with exploit details.
2. Report it privately using **[GitHub Security Advisories](https://github.com/edwardyliu/poetoolkit/security/advisories/new)** ("Report a vulnerability" under the repository's **Security** tab).
3. Include:
   - Affected version and OS
   - Clear reproduction steps or proof-of-concept
   - Expected vs. actual security impact

We aim to acknowledge reports within **72 hours** and issue a patched release promptly upon confirmation.

## Security & Privacy Guarantees

PoEToolkit enforces the following defensive boundaries by design:

- **Zero Telemetry & Local-First Persistence**: All settings, plugin configs, UI drafts, and API/stash caches stay strictly local in SQLite (`<userData>/poetoolkit.sqlite`). Nothing is uploaded to third-party analytics servers.
- **Credential & Secret Redaction**: Structured dev logs are automatically disabled in packaged/portable releases (`app.isPackaged === true`). When enabled in dev mode, `sanitizeLogMeta()` automatically strips cookie, authorization, token, secret, and `POESESSID` fields.
- **Electron Renderer Hardening**:
  - `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`
  - Strict packaged Content-Security-Policy (`default-src 'self'`, no remote script execution)
  - `setWindowOpenHandler` and `will-navigate` block untrusted popups and external window navigations
  - External URL opening validates strict `https:` / `http:` protocols (`isAllowedWebUrl()`)
- **Verified Auto-Updates**:
  - Update downloads strictly require `https:` URLs hosted on official `github.com` or `*.githubusercontent.com` domains
  - Download target filenames are sanitized with path-traversal containment checks
  - Downloaded binaries are verified against `SHA256SUMS.txt` before execution
- **Plugin Fault Isolation**:
  - Every plugin's configuration is validated through a Zod schema before persisting
  - Every plugin UI surface (panel, HUD widget, Settings tab) is wrapped in a React `<PluginErrorBoundary>` so a broken plugin cannot crash the host application
- **Grinding Gear Games (GGG) Terms of Service Compliance**:
  - Zero process memory reading (`ReadProcessMemory`), DLL injection, pixel/OCR scraping, or multi-action macros
  - Every chat command passes `validateSingleActionChatCommand()`
  - Zero Cloudflare or CAPTCHA bypasses; browser authentication is strictly manual inside a visible login window
