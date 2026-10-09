---
name: Browser runtime compatibility
description: Local browser verification requires a coherent Nix-compatible runtime
---

Downloaded Chromium is not automatically runnable in this Nix workspace. Avoid combining arbitrary versions of system libraries from the Nix store or borrowing an Electron application's entire library directory.

**Why:** Browser verification encountered missing shared libraries, incompatible libc/ATK symbols, and crashes when unrelated library versions were combined. A directory containing the required filenames does not guarantee ABI compatibility.

**How to apply:** Prefer an officially configured, coherent browser runtime. If unavailable, use the preview screenshot service for visual checks and component rendering/regression tests for other checks, explicitly stating that interactive browser tests were not completed.
