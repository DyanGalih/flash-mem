# Migration Guide — Flash-mem 1.0

## Schema Changes

Schema v2.0 adds, without modifying existing tables:
- `knowledge_objects` — typed knowledge entries (primary store)
- `knowledge_rels` — typed relationships
- `authority_chain` — provenance/supersession history
- `knowledge_fts` — FTS5 virtual table for search
- `entries_v2` VIEW — UNION of `knowledge_objects` + `memory_entries`

`source_documents` gains `document_type` and `sections_json` columns.

Migration is applied automatically on connection via `SchemaMigrationService`:
- version < `1.1.0` → run `0001_memory_store`
- version < `2.0.0` → run `0002_knowledge_objects`

## Finding the central workspace directory

Each workspace lives in its own directory under `${FLASH_MEM_HOME:-$HOME/.flash-mem}/workspaces`, named
`<basename>-<short-hash>` of the canonical workspace root, so do not guess it. Every one of them records
its root in `workspace.json`. Run this from the workspace root and keep the result for the commands
below; it parses the metadata rather than pattern-matching it, so roots with special characters still
resolve (`node` is already present because flash-mem is a Node CLI):

```bash
WORKSPACE_DIR="$(node -e '
const fs = require("fs"), os = require("os"), p = require("path");
const root = p.join(process.env.FLASH_MEM_HOME || p.join(os.homedir(), ".flash-mem"), "workspaces");
const cwd = fs.realpathSync(process.cwd());
for (const entry of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : []) {
  if (!entry.isDirectory()) continue;
  try {
    if (JSON.parse(fs.readFileSync(p.join(root, entry.name, "workspace.json"), "utf8")).rootPath === cwd) {
      console.log(p.join(root, entry.name));
      break;
    }
  } catch { /* workspace directory without readable metadata */ }
}')"
if [ -z "$WORKSPACE_DIR" ]; then
  echo "no central workspace matches $(pwd -P); run any flash-mem command in it first" >&2
fi
```

## Central Storage Migration

Flash-mem 1.0 centralizes per-workspace persistence under `~/.flash-mem/workspaces/<workspace-id>/flashmem.sqlite` (or `${FLASH_MEM_HOME}/workspaces/<workspace-id>/flashmem.sqlite` if `FLASH_MEM_HOME` is set) and removes repository-local `.sqlite` probing. To migrate an existing repository-local database from an earlier version:
1. Stop any running flash-mem processes or MCP servers to flush and checkpoint the WAL journal.
2. Initialize or run any flash-mem tool in your workspace once to create the central workspace directory, then resolve that directory with the commands above.
3. If you have an existing `.flash-mem/flashmem.sqlite` in your workspace, restore your memories via markdown export or copy the database. Markdown restore is supported on POSIX platforms only; on Windows use the database-copy path below:
    ```bash
   # Option A: Restore from markdown export (reads .flash-mem/exports by default)
   flash-mem restore-backup

   # Option B: Copy existing database to central storage
   TARGET="$WORKSPACE_DIR/flashmem.sqlite"
   if [ -f .flash-mem/flashmem.sqlite-wal ]; then
     echo "not copying: the source still has a -wal file; stop flash-mem and let it close the database cleanly first" >&2
   elif [ -z "$WORKSPACE_DIR" ]; then
     echo "not copying: the central workspace directory is unknown" >&2
   elif [ -f "$TARGET-wal" ]; then
     echo "not copying: the central database still has a -wal file; checkpoint it (see Crash recovery) and retry" >&2
   elif [ -f "$TARGET" ] && ! cp "$TARGET" "$TARGET.bak.$(date +%s)"; then
     echo "not copying: the existing central database could not be backed up" >&2
   else
     # The copy replaces the central database, it does not merge, so keep the previous one first.
     cp .flash-mem/flashmem.sqlite "$TARGET"
   fi
   ```

### Crash recovery

A `-wal` sidecar means the database was not closed cleanly, so it may still hold committed rows. Open it once with the version that owns it and let it exit: any pre-1.0 command that reads the workspace for `.flash-mem/flashmem.sqlite`, or any 1.0 command such as `flash-mem search recovery` for the central store. A clean close checkpoints the journal and deletes the sidecar, so re-run the block afterwards. Do not delete a `-wal` file by hand: the rows it still holds would be lost.

## Backfill

Convert legacy memory entries to knowledge objects:

```bash
flash-mem migrate backfill .
```

Maps `category` → `knowledge_type`, sets `authority_level = 'provisional'`, matches existing rows by their preserved id or content hash so re-running stays idempotent, and refreshes the FTS index.

## Rollback

All schema changes are additive and older code continues reading existing tables without modification. Note that knowledge objects created after upgrading to 1.0 will not be accessible to pre-1.0 versions, as older code queries `memory_entries` exclusively.

To roll back to a pre-1.0 version that reads the repository-local database:
1. Stop any active flash-mem processes or MCP servers.
2. Resolve the central workspace directory with the commands at the top of this guide, then copy the
   central database back so changes made while running 1.0 (such as new `memory_entries`) are preserved;
   the copy creates `.flash-mem` when the workspace was made under 1.0 and writes nothing if any check fails:
   ```bash
   LOCAL=.flash-mem/flashmem.sqlite
   if [ -z "$WORKSPACE_DIR" ]; then
     echo "not rolling back: the central workspace directory is unknown" >&2
   elif [ -f "$WORKSPACE_DIR/flashmem.sqlite-wal" ]; then
     echo "not rolling back: the central database still has a -wal file; stop flash-mem and let it close the database cleanly first" >&2
   elif [ -f "$LOCAL-wal" ]; then
     echo "not rolling back: the repository-local database still has a -wal file; checkpoint it (see Crash recovery) and retry" >&2
   elif [ -f "$LOCAL" ] && ! cp "$LOCAL" "$LOCAL.bak.$(date +%s)"; then
     echo "not rolling back: the repository-local database could not be backed up" >&2
   else
     # The copy replaces the local database; a timestamped backup keeps re-running safe.
     mkdir -p .flash-mem
     cp "$WORKSPACE_DIR/flashmem.sqlite" "$LOCAL"
   fi
   ```

## Compatibility Guarantees

- `search_memory` returns hybrid knowledge search results when query matches knowledge objects, and falls back to legacy search otherwise or when legacy filters (`category`, `tags`, `source`) are provided.
- `add_memory` still creates legacy memory entries.
- New `knowledge_*` MCP tools coexist with legacy tools.
