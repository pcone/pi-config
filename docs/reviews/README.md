# Owner asks

Each `*.md` file here holds one review's item table. `scripts/reviews_status.py` reads every file in this directory, so this README keeps an empty item table and no rows.

| id | priority | item | question-state | impl-state | ruled | revisit | asked-by | group |
|----|----------|------|----------------|------------|-------|---------|--------|-----|

A row is a question the owner must rule on. Whether a question earns a row follows `APPEND_SYSTEM.md` § Who rules. The row and block shape is `agent-chat:docs/design/registry.md` § The item table and § Item shape.

`asked-by` names the asking session by its chat name. It is required while a row is `open` or `deferred`, and `—` once it is `answered` or `withdrawn`.

## Commands

```
python3 scripts/reviews_status.py            # the ask-list, priority-first
python3 scripts/reviews_status.py --all      # every row of every review
python3 scripts/reviews_status.py --plain    # one record per line, no banding
python3 scripts/reviews_status.py --ref origin/main  # any view at a git ref
python3 scripts/registry_check.py            # the row invariants
```

The scripts import the registry core through `node_modules/agent-chat`. `bin/setup` makes that link.
