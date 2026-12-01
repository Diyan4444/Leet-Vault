# Leet-Vault

**Leet-Vault** is an open-source Chrome extension (Manifest V3) that saves your accepted LeetCode solutions to a GitHub repository you own. You can keep **any number of named solutions for the same problem**, for example `heap-sort.cpp`, `merge-sort.cpp` and `quick-sort.cpp` side by side.

It is fully **self-hosted and serverless**. You build it with your own GitHub OAuth app, and your GitHub token goes straight from GitHub to your browser. No server, account or third-party service sits in between.

```text
your-leetcode-repo/
├── README.md                 ← overview table of every problem (auto-maintained)
└── 0912-sort-an-array/
    ├── README.md             ← table of all solutions with runtime & memory
    ├── heap-sort.cpp
    ├── merge-sort.cpp
    ├── quick-sort.cpp
    └── solution-4.py
```

---

## Contents

- [How it works](#how-it-works)
- [Features](#features)
- [Installation](#installation)
  - [1. Prerequisites](#1-prerequisites)
  - [2. Create your GitHub OAuth app](#2-create-your-github-oauth-app)
  - [3. Clone and configure](#3-clone-and-configure)
  - [4. Build](#4-build)
  - [5. Load it into Chrome](#5-load-it-into-chrome)
  - [6. Connect GitHub and pick a repository](#6-connect-github-and-pick-a-repository)
- [Using Leet-Vault](#using-leet-vault)
- [Settings](#settings)
- [Updating](#updating)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Project structure](#project-structure)
- [Contributing](#contributing)
- [License](#license)

---

## How it works

1. **You submit on LeetCode.** A small observer in the page reads LeetCode's own submit request, which gives the exact code and language that LeetCode judged.
2. **LeetCode judges it.** Leet-Vault waits for the judge's verdict for *that* submission ID. Only **Accepted** submissions continue, so "Run" results, old results and other tabs are ignored.
3. **You name it.** A popup asks for a solution name (`Heap Sort` → `heap-sort.cpp`). Leave it empty to get `solution-N`.
4. **It's committed.** The solution file, the problem README and the root README are written to your repository in **one atomic commit**.

Sign-in uses **GitHub's OAuth Device Flow**. The extension shows a short code, you enter it on github.com, and GitHub issues a token to your browser. This flow needs only the OAuth app's *public* client ID, so there is no client secret and no server to host.

---

## Features

- **Unlimited named solutions per problem.** Different approaches and different languages live side by side without overwriting each other.
- **Judge-verified detection.** Reads LeetCode's real verdict and submitted code instead of scraping the page, so UI redesigns can't cause false saves or upload the wrong code.
- **Automatic numbering.** Unnamed solutions become `solution-1`, `solution-2`, … based on what's already in the folder.
- **Duplicate code detection.** Warns you before committing code that already exists for that problem. Whitespace and line-ending differences are ignored.
- **Name collision handling.** If a file name already exists, choose **Replace Existing** or **Save as New File** (`heap-sort-2.cpp`).
- **Atomic commits.** The solution plus both READMEs go into a single commit, and concurrent pushes are detected and retried safely.
- **Auto-maintained READMEs.**
  - Each problem folder gets a table of solutions with language, runtime and memory. Your own notes outside the table are preserved.
  - The repository root gets an overview table of all problems, difficulties and solution counts.
- **Offline / retry queue.** Network errors, GitHub 5xx errors and rate limits are queued and retried automatically with exponential backoff, or manually from the popup.
- **Optional auto-sync.** Save unnamed solutions without the popup. You're still asked whenever there's a conflict.
- **25+ languages.** C++, Java, Python, C, C#, JavaScript, TypeScript, Go, Rust, Kotlin, Swift, PHP, Ruby, Scala, Dart, R, Racket, Erlang, Elixir, SQL dialects, Pandas, Bash…
- **Light / dark / system theme.**

---

## Installation

Setup takes about 5 minutes and happens once.

### 1. Prerequisites

- **Google Chrome** (or any Chromium browser that supports Manifest V3: Edge, Brave, Arc…)
- **Node.js 18 or newer** (20+ recommended) and **npm**: <https://nodejs.org>
- **Git**
- A **GitHub account**, plus a repository for your solutions. Create an empty one now (e.g. `LeetCode`); public or private both work.

### 2. Create your GitHub OAuth app

Each person who installs Leet-Vault uses their own OAuth app. This is what lets you sign in without a server.

1. Open **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**: <https://github.com/settings/applications/new>
2. Fill in:
   | Field | Value |
   |---|---|
   | Application name | `Leet-Vault` (anything you like) |
   | Homepage URL | `https://github.com/Diyan4444/Leet-Vault` (any URL works) |
   | Authorization callback URL | `https://github.com` (required by the form, but not used) |
3. Click **Register application**.
4. On the app page, tick **Enable Device Flow** and click **Update application**. ⚠️ Sign-in will not work without this.
5. Copy the **Client ID** (it looks like `Ov23li…`).
   You do **not** need to generate a client secret.

> The client ID is not a secret, so it's safe to keep it in your local `.env`. The app gets the `repo` scope when you authorize it, so it can write to public and private repositories.

### 3. Clone and configure

```bash
git clone https://github.com/Diyan4444/Leet-Vault.git
cd Leet-Vault
npm install
```

Create a `.env` file in the project root (copy `.env.example`) and paste your client ID:

```bash
# macOS / Linux
cp .env.example .env

# Windows (PowerShell)
Copy-Item .env.example .env
```

```dotenv
VITE_GITHUB_CLIENT_ID=Ov23liYourClientId
```

`.env` is git-ignored, so it won't be committed.

### 4. Build

```bash
npm run build
```

This type-checks the code, bundles the extension and writes it to `dist/`. If `VITE_GITHUB_CLIENT_ID` is missing, the build stops and tells you what to do.

### 5. Load it into Chrome

1. Go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select the **`dist`** folder inside the project.
4. Pin **Leet-Vault** from the puzzle-piece menu so the icon is always visible.

### 6. Connect GitHub and pick a repository

1. Click the Leet-Vault icon → **Connect GitHub**. The settings page opens.
2. A code such as `ABCD-1234` appears, already copied to your clipboard. Click **Open github.com/login/device**, paste the code and click **Authorize**.
3. The settings page detects the approval within a few seconds and shows **Connected as @you**.
4. Under **Repository**, paste your repository URL (e.g. `https://github.com/you/LeetCode`) and click **Verify Repository**. Leet-Vault checks that your account can push to it.
5. Pick a **branch**, optionally set a **root folder** (e.g. `solutions`), and click **Save Settings**.

You're done. Solve a problem on LeetCode and submit it.

---

## Using Leet-Vault

1. Open any problem on `leetcode.com` and click **Submit**.
2. When the judge returns **Accepted**, the Leet-Vault popup appears.
3. Type a name such as `Two Pointers` (→ `two-pointers.py`) and press **Enter**, or leave it empty for `solution-N`.
4. A toast confirms the save, and the commit appears in your repository.

If something needs your decision, the popup shows it:

| Situation | Your options |
|---|---|
| A file with that name already exists | **Replace Existing** or **Save as New File** (`name-2.ext`) |
| Identical code is already saved for this problem | **Save Anyway** or **Cancel** |
| GitHub is unreachable or rate-limited | The solution is queued; the popup's **Pending Sync Queue** shows it, retries run automatically every few minutes, and you can **Retry Now** |

The toolbar popup shows your connection, repository, branch, recent saves and any pending items.

---

## Settings

All of these are on the extension's settings page (right-click the icon → **Options**).

| Setting | Default | What it does |
|---|---|---|
| Duplicate code detection | On | Warn before committing code that already exists for the problem. |
| Auto-sync | Off | Save unnamed solutions without showing the popup (conflicts still ask). |
| Owner-only mode | Off | Refuse repositories you only collaborate on; only repos you own are allowed. |
| Generate problem README | On | Maintain the solutions table in each problem folder. |
| Update root README | On | Maintain the overview table in the repository root `README.md`. |
| Include runtime / memory | On | Show runtime and memory columns in problem READMEs. |
| Theme | System | Light, dark or follow the system. |

Leet-Vault only edits the section between its markers in your root `README.md` (`<!-- LEETCODE-SYNC:START -->` … `<!-- LEETCODE-SYNC:END -->`), so the rest of the file is yours.

---

## Updating

```bash
git pull
npm install
npm run build
```

Then click the **reload** icon on the Leet-Vault card in `chrome://extensions`. Your settings and sign-in are kept.

---

## Security and privacy

- **No server, no telemetry.** The extension only talks to `leetcode.com` (to read your own submission and problem info), `github.com` (sign-in) and `api.github.com` (your repository).
- **No client secret anywhere.** Device Flow needs only the public client ID.
- **Token isolation.** Your GitHub token is stored in the extension's local storage and is used only by the background service worker. It is stripped from everything sent to other parts of the extension, and the LeetCode page script can only send a small allow-list of messages.
- **Least surprise.**
  - Repository identity can only change through **Verify Repository**.
  - Write access is re-checked before saving when the last check is older than 10 minutes.
  - Owner-only mode is available if you want it.
- **Path safety.** Solution names, problem IDs, slugs and the root folder are sanitized so nothing can write outside the intended folder.
- **Revoking access.** Click **Disconnect** in Leet-Vault, and revoke the app at **GitHub → Settings → Applications → Authorized OAuth Apps**.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `npm run build` says `VITE_GITHUB_CLIENT_ID is missing or invalid` | Create `.env` in the project root with your client ID (step 3). |
| "Device Flow is not enabled for this OAuth app" | Tick **Enable Device Flow** on your OAuth app (step 2.4). |
| "GitHub does not recognise the client ID" | The client ID in `.env` is wrong; fix it and run `npm run build` again, then reload the extension. |
| The sign-in code expired | Codes last 15 minutes. Click **Connect GitHub Account** again. |
| No popup after Accepted | Make sure you clicked **Submit** (not Run) in the same tab, that the extension is enabled, and that you reloaded the LeetCode tab after installing or updating the extension. |
| "Connect GitHub" prompt on LeetCode | Finish step 6: connect, verify a repository and save. |
| "Branch … does not exist" | Choose an existing branch in settings, or create it on GitHub first. |
| Repository access denied | Your account needs push access. With owner-only mode on, the repository must be owned by you. |
| Saves stay in the pending queue | Check your connection and GitHub status; use **Retry Now** in the popup or settings page. |

---

## Development

```bash
npm install
npm test            # run the unit tests once (Vitest)
npm run test:watch  # tests in watch mode
npm run build       # type-check + production build into dist/
npm run dev         # rebuild the popup/options/background on change
```

`npm run dev` only watches the main bundle. After changing the content scripts, run `npm run build` again. Then reload the extension in `chrome://extensions` and refresh the LeetCode tab.

The tests cover LeetCode traffic parsing and submission tracking, message authorization, the Device Flow sign-in, write-access checks, atomic commits against a fake GitHub API, the retry queue, sanitization and README generation.

---

## Project structure

```text
src/
├── background/service-worker.ts   Message router, sender checks, retry alarm
├── content/
│   ├── page-bridge.ts             Runs in the page; observes LeetCode's submit/check traffic
│   ├── leetcode-content.ts        Content script; tracks submissions, opens the save popup
│   └── solution-modal.ts          Save popup and toasts (Shadow DOM)
├── leetcode/
│   ├── leetcode-api.ts            Parsers for LeetCode's submit and verdict responses
│   ├── leetcode-client.ts         Problem metadata and fallbacks (same-origin LeetCode API)
│   ├── submission-tracker.ts      Matches submissions to verdicts by submission ID
│   └── language-map.ts            Language → file extension
├── github/
│   ├── device-flow.ts             GitHub OAuth Device Flow requests
│   ├── auth.ts                    Sign-in state machine (background only)
│   ├── git-data.ts                Atomic multi-file commits (Git Data API)
│   ├── contents.ts, client.ts     GitHub REST helpers
│   └── repositories.ts            Repository/branch listing and write-access checks
├── sync/                          Sync pipeline, file naming, duplicate detection, READMEs
├── options/, popup/               Extension UI
└── shared/, utils/                Types, constants, storage, sanitization
tests/                             Vitest suite (+ a fake GitHub API in tests/helpers)
```

---

## Contributing

Issues and pull requests are welcome.

1. Fork the repository and create a branch.
2. Make your change, and add or adjust tests.
3. Run `npm test` and `npm run build`; both must pass.
4. Open a pull request describing what changed and why.

If LeetCode changes how submissions work and detection breaks, please open an issue with the problem URL and what you saw. The relevant code is in `src/leetcode/leetcode-api.ts`.

---

## License

[MIT](LICENSE) © 2026 Diyan Shah

Leet-Vault is an independent project and is not affiliated with LeetCode or GitHub.
