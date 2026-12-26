---
title: The pi-config worktree suite entry runs its own bin/heavy against live heavy-slots
purpose:
  bug: 'pi-config#97'
features: [pi-config:heavy-slots]
needs: []
---
Bug pi-config#97. Closes by its own `Item: pi-config:heavy-live-slot` trailer. Blocks `pi-config:no-real-timers` stage `heavy-slots`.
