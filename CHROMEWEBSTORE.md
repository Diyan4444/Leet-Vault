# Chrome Web Store Listing & Metadata

Reference for anyone who publishes a build of Leet-Vault to the Chrome Web Store: listing text, permission justifications and privacy disclosures. A published build uses the publisher's own GitHub OAuth app (`VITE_GITHUB_CLIENT_ID`), so the authorization screen shows the publisher's app name.

## 1. Store Listing Metadata

- **Extension Name:** Leet-Vault
- **Summary (Short Description, max 132 chars):** Sync accepted LeetCode solutions to GitHub automatically with unlimited named solutions per problem.
- **Category:** Productivity / Developer Tools
- **Default Language:** English

### Detailed Description

```text
Streamline your DSA practice with Leet-Vault.

Unlike traditional sync extensions that overwrite your previous solution or force generic names, this extension empowers you to save unlimited distinct solutions for the exact same problem under clear, custom names.

KEY FEATURES:
• Unlimited Named Solutions: Save "Heap Sort", "Merge Sort", "Quick Sort", and "Bubble Sort" for the same problem without overwriting.
• Smart Automatic Numbering: If left unnamed, solutions automatically become "Solution N" based on existing GitHub files.
• Duplicate Code Detection: Automatically alerts you if identical code was previously committed, preventing redundant files.
• Duplicate Filename Protection: Offers explicit Replace Existing or Alternative Name choices.
• Multi-Language Support: Full support for C++, Python, Java, JavaScript, TypeScript, Go, Rust, C#, and more with distinct file extensions.
• Automated README Generation: Generates structured solution tables in problem directories and maintains repository overview indexes.
• Private by design: sign-in uses GitHub's device flow directly between your browser and GitHub. No servers, no analytics, no tracking. Open source (MIT).

WORKFLOW:
1. Solve any problem on LeetCode and submit.
2. When LeetCode's judge returns Accepted, a popup prompts you for a solution name.
3. Enter a custom name (e.g., "Heap Sort") or press Enter for default numbering.
4. Your clean, organized solution is committed directly to your GitHub repository!
```

---

## 2. Permissions Justifications

| Permission / Host | Plain-English Reason for Chrome Reviewers |
|---|---|
| `storage` | Required to save the user's selected repository, branch, preferences, and GitHub authentication state locally on their machine. |
| `alarms` | Required for the background service worker to periodically retry syncing pending solutions that experienced temporary network failures. |
| `https://leetcode.com/*` | Required to detect accepted submissions on LeetCode problem pages and display the solution-saving modal. |
| `https://github.com/*` | Required for GitHub sign-in using the OAuth Device Flow (`/login/device/code` and `/login/oauth/access_token`). |
| `https://api.github.com/*` | Required to communicate with the GitHub REST API to list user repositories, check existing files, and commit solution files. |

---

## 3. Privacy & Data Use Disclosure

- **Account Authentication:** Sign-in uses GitHub's OAuth Device Flow: the user enters a short code on github.com and GitHub issues an access token directly to the extension. The token is stored only in local extension storage (`chrome.storage.local`) and is sent only to `api.github.com`. No developer-operated server is involved and no client secret exists.
- **Personally Identifiable Information:** Only the user's GitHub username and repository names are queried directly from `api.github.com`. No analytics, telemetry, or third-party tracking scripts are included.
- **Website Content:** On `leetcode.com`, the extension reads only the user's own submission request (code and language) and the judge's verdict for it, and queries LeetCode's public problem metadata (number, title, difficulty). Code is uploaded only to the GitHub repository the user chose.

---

## 4. Pre-Publish Review Checklist

- [x] Manifest V3 compliant.
- [x] No `eval()` or un-sandboxed code execution.
- [x] Ephemeral service worker with all states persisted in `chrome.storage`.
- [x] No broad `<all_urls>` permission requested; strictly scoped to `leetcode.com` and `api.github.com`.
- [x] All assets and bundle files exist and are verified.
- [x] Sensitive files (`.env`, `.git/`, `node_modules/`) excluded from ZIP distribution.
