---
title: No real timers in tests
---
Tests wait on events, streams, locks and injected clocks, never on wall-clock sleeps or polls (owner 2026-12-14, `APPEND_SYSTEM.md` § Testing). The feature spans pi-config and agent-chat; each repo holds its own item.
