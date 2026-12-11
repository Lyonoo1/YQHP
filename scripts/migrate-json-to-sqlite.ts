import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  migrateAllLegacyData,
  verifyLegacyMigrationParity,
} from '../server/db/legacyMigration';
import { getAnalyticsDbPath } from '../server/db/analyticsSchema';
import { getMainDbPath } from '../server/db/mainSchema';

function parseArgs(argv: string[]): {
  dataDir: string;
  verifyOnly: boolean;
  dryRun: boolean;
} {
  let dataDir = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : path.resolve(process.cwd(), 'data');
  let verifyOnly = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = path.resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--verify-only') {
      verifyOnly = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: npx tsx scripts/migrate-json-to-sqlite.ts [--data-dir <dir>] [--verify-only] [--dry-run]',
      );
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  return { dataDir, verifyOnly, dryRun };
}

function copyLegacyDirForDryRun(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true });
  const copyFileIfExists = (relPath: string) => {
    const from = path.join(srcDir, relPath);
    if (fs.existsSync(from) && fs.statSync(from).isFile()) {
      const to = path.join(dstDir, relPath);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  };
  const copyDirJsonFiles = (relDir: string, extFilter: (name: string) => boolean) => {
    const fromDir = path.join(srcDir, relDir);
    if (!fs.existsSync(fromDir) || !fs.statSync(fromDir).isDirectory()) return;
    const toDir = path.join(dstDir, relDir);
    fs.mkdirSync(toDir, { recursive: true });
    for (const entry of fs.readdirSync(fromDir)) {
      if (!extFilter(entry)) continue;
      const srcFile = path.join(fromDir, entry);
      if (fs.statSync(srcFile).isFile()) {
        fs.copyFileSync(srcFile, path.join(toDir, entry));
      }
    }
  };

  copyFileIfExists('park-hupu-db.json');
  copyFileIfExists('ai-store.json');
  copyFileIfExists('ai-comment-prompts.json');
  copyFileIfExists('.ai-master.key');
  copyDirJsonFiles('archives', (n) => n.endsWith('.json'));
  copyFileIfExists(path.join('analytics', 'config.json'));
  copyFileIfExists(path.join('analytics', 'device-first-seen.json'));
  copyDirJsonFiles(path.join('analytics', 'daily'), (n) => n.endsWith('.json'));
  copyDirJsonFiles('analytics', (n) => /^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n));
}

function removeSqliteSidecars(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

function main(): void {
  const { dataDir, verifyOnly, dryRun } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(dataDir)) {
    console.error(`❌ DATA_DIR does not exist: ${dataDir}`);
    process.exit(1);
  }

  let targetDir = dataDir;
  let tempDryRunDir: string | null = null;
  const mainDbExistedBefore = fs.existsSync(getMainDbPath(dataDir));
  const anaDbExistedBefore = fs.existsSync(getAnalyticsDbPath(path.join(dataDir, 'analytics')));

  try {
    if (dryRun) {
      tempDryRunDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-sqlite-dryrun-'));
      copyLegacyDirForDryRun(dataDir, tempDryRunDir);
      targetDir = tempDryRunDir;
      console.log(`🧪 Dry-run mode: isolated copy prepared at ${targetDir}`);
    }

    if (!verifyOnly) {
      const result = migrateAllLegacyData(targetDir);
      console.log('📦 Migration summary:', JSON.stringify(result, null, 2));
    }

    const report = verifyLegacyMigrationParity(targetDir);
    console.log('🔎 Parity verification checks:');
    for (const item of report.checks) {
      const icon = item.ok ? '✅' : '❌';
      const detailSuffix = item.detail ? ` (${item.detail})` : '';
      console.log(
        `  ${icon} ${item.name}: expected=${item.expected}, actual=${item.actual}${detailSuffix}`,
      );
    }

    if (!report.ok) {
      console.error(`❌ Parity verification FAILED (${report.errors.length} mismatches):`);
      for (const err of report.errors) {
        console.error(`  - ${err}`);
      }
      if (!verifyOnly && !dryRun) {
        if (!mainDbExistedBefore) {
          removeSqliteSidecars(getMainDbPath(targetDir));
        }
        if (!anaDbExistedBefore) {
          removeSqliteSidecars(getAnalyticsDbPath(path.join(targetDir, 'analytics')));
        }
      }
      process.exit(1);
    }

    console.log(`PARITY_OK (${report.checks.length} checks passed, dir=${targetDir})`);
  } catch (err) {
    console.error('❌ Migration error:', err instanceof Error ? err.message : String(err));
    if (!verifyOnly && !dryRun) {
      if (!mainDbExistedBefore) {
        removeSqliteSidecars(getMainDbPath(targetDir));
      }
      if (!anaDbExistedBefore) {
        removeSqliteSidecars(getAnalyticsDbPath(path.join(targetDir, 'analytics')));
      }
    }
    process.exit(1);
  } finally {
    if (tempDryRunDir && fs.existsSync(tempDryRunDir)) {
      fs.rmSync(tempDryRunDir, { recursive: true, force: true });
    }
  }
}

main();
