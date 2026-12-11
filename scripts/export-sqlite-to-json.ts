import fs from 'node:fs';
import path from 'node:path';
import { exportSqliteToLegacyJson } from '../server/db/legacyExport';

function parseArgs(argv: string[]): { dataDir: string; outputDir: string } {
  let dataDir = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : path.resolve(process.cwd(), 'data');
  let outputDir: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = path.resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--output-dir' && argv[i + 1]) {
      outputDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--output-dir=')) {
      outputDir = path.resolve(arg.slice('--output-dir='.length));
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: npx tsx scripts/export-sqlite-to-json.ts [--data-dir <dir>] [--output-dir <dir>]',
      );
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  return { dataDir, outputDir: outputDir ?? dataDir };
}

function main(): void {
  const { dataDir, outputDir } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(dataDir)) {
    console.error(`❌ DATA_DIR does not exist: ${dataDir}`);
    process.exit(1);
  }

  try {
    const summary = exportSqliteToLegacyJson(dataDir, outputDir);
    console.log('📦 SQLite -> JSON reverse export summary:', JSON.stringify(summary, null, 2));
    console.log(`EXPORT_OK (source=${dataDir}, output=${outputDir})`);
  } catch (err) {
    console.error(
      '❌ SQLite -> JSON reverse export failed:',
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  }
}

main();
