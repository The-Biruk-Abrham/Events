import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tgcloudDir = path.join(rootDir, 'tgcloud');

function parseSchemaTables(schemaSource) {
  const tables = new Map();
  const tableRegex = /export\s+const\s+(\w+)\s*=\s*table\(\s*'([^']+)'\s*,\s*\{([\s\S]*?)\n\}\s*(?:,|\))/g;
  let match;
  while ((match = tableRegex.exec(schemaSource)) !== null) {
    const [, varName, sqlTableName, body] = match;
    const columns = [];
    const colRegex = /(\w+)\s*:\s*(?:integer|text|boolean|json|real|float|numeric|blob)\(\s*'([^']+)'/g;
    let colMatch;
    while ((colMatch = colRegex.exec(body)) !== null) {
      columns.push({ jsKey: colMatch[1], sqlName: colMatch[2] });
    }
    tables.set(varName, { sqlTableName, columns });
  }
  return tables;
}

function collectJsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

describe('Schema Consistency & Column Naming', () => {
  const schemaSource = fs.readFileSync(path.join(tgcloudDir, 'schema.js'), 'utf8');
  const tables = parseSchemaTables(schemaSource);

  it('uses strict snake_case for every SQL column name in schema.js', () => {
    assert.ok(tables.size >= 6, 'Expected at least 6 tables in schema.js');
    for (const [tableVar, info] of tables.entries()) {
      assert.ok(info.columns.length > 0, `Table ${tableVar} should have columns`);
      for (const col of info.columns) {
        assert.match(
          col.sqlName,
          /^[a-z][a-z0-9_]*$/,
          `Column ${tableVar}.${col.jsKey} has non-snake_case SQL name: "${col.sqlName}"`
        );
      }
    }

    const eventSqlNames = new Set(tables.get('events').columns.map((c) => c.sqlName));
    for (const expected of ['program_type', 'deadline_datetime', 'is_online', 'link_url', 'link_kind']) {
      assert.ok(eventSqlNames.has(expected), `events table missing expected SQL column ${expected}`);
    }
  });

  it('verifies all code references to events columns exist in schema.js', () => {
    const eventJsKeys = new Set(tables.get('events').columns.map((c) => c.jsKey));
    const files = collectJsFiles(tgcloudDir);

    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      const rel = path.relative(rootDir, file);
      // Only check files that import `events` from schema.js
      if (!/\bimport\b[\s\S]*?\bevents\b[\s\S]*?schema\.js/.test(src)) {
        continue;
      }
      // Strip comments and string literals to avoid matching comments like `events.js` or i18n keys
      const codeOnly = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'[^'\\]*(?:\\.[^'\\]*)*'|"[^"\\]*(?:\\.[^"\\]*)*"/g, '""');

      // 1. Check `events.<col>` member accesses (e.g. eq(events.id, ...), asc(events.startDatetime))
      const memberRegex = /\bevents\.([a-zA-Z_]\w*)/g;
      let m;
      while ((m = memberRegex.exec(codeOnly)) !== null) {
        const key = m[1];
        assert.ok(eventJsKeys.has(key), `${rel} references unknown events column: events.${key}`);
      }

      // 2. Check inline db.update(events).set({ ... }) and db.insert(events).values({ ... }) literals
      const mutationRegex = /db\.(?:insert|update)\(events\)\s*\.(?:values|set)\(\{((?:[^{}]|\{[^{}]*\})*)\}\)/g;
      let mut;
      while ((mut = mutationRegex.exec(src)) !== null) {
        // Strip nested object literals like rawContent: { ... } so only top-level column keys are checked
        const objBody = mut[1].replace(/\{[^{}]*\}/g, '{}');
        const keyRegex = /^\s*([a-zA-Z_]\w*)\s*:/gm;
        let k;
        while ((k = keyRegex.exec(objBody)) !== null) {
          assert.ok(eventJsKeys.has(k[1]), `${rel} writes unknown events column key: ${k[1]}`);
        }
      }
    }

    // 3. Check insertValues in lib/services/events.js specifically
    const eventsSvc = fs.readFileSync(path.join(tgcloudDir, 'lib', 'services', 'events.js'), 'utf8');
    const insertMatch = eventsSvc.match(/const\s+insertValues\s*=\s*\{([\s\S]*?)\};/);
    assert.ok(insertMatch, 'Expected insertValues in lib/services/events.js');
    const keyRegex = /^\s*([a-zA-Z_]\w*)\s*:/gm;
    let k;
    while ((k = keyRegex.exec(insertMatch[1])) !== null) {
      assert.ok(eventJsKeys.has(k[1]), `lib/services/events.js insertValues has unknown key: ${k[1]}`);
    }
  });
});
