/**
 * Official ChatGPT Data Export importer (ZIP archive or unpacked folder containing conversations*.json).
 * Zero ToS risk backfill & offline deduplication against live extension sync.
 */

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

async function resolvePythonBinary() {
  const candidates = [process.env.PYTHON, process.env.CONDA_PYTHON_EXE, 'python', 'python3'].filter(Boolean)
  for (const bin of candidates) {
    try {
      await fs.access(bin)
      return bin
    } catch {
      /* try PATH fallback */
    }
  }
  return process.env.PYTHON || 'python'
}

/**
 * Read conversations*.json directly from an official ChatGPT export .zip or unpacked folder.
 */
export async function readOfficialExportConversations(exportPath) {
  const target = path.resolve(exportPath)
  const stat = await fs.stat(target)

  if (stat.isDirectory()) {
    const entries = await fs.readdir(target)
    const jsonFiles = entries
      .filter((name) => /^conversations(?:-\d+)?\.json$/i.test(name))
      .sort()
    if (!jsonFiles.length) {
      throw new Error(`No conversations*.json found in directory: ${target}`)
    }
    const all = []
    for (const name of jsonFiles) {
      const parsed = JSON.parse((await fs.readFile(path.join(target, name), 'utf8')).replace(/^\uFEFF/, ''))
      if (Array.isArray(parsed)) all.push(...parsed)
    }
    return all
  }

  if (target.toLowerCase().endsWith('.zip')) {
    const pyBin = await resolvePythonBinary()
    const pyScript = [
      'import json, re, sys, zipfile',
      'zpath = sys.argv[1]',
      'out = []',
      'with zipfile.ZipFile(zpath) as z:',
      '    names = sorted(n for n in z.namelist() if re.fullmatch(r"(.*/)?conversations(-\\d+)?\\.json", n))',
      '    if not names:',
      '        raise SystemExit("No conversations*.json inside zip")',
      '    for n in names:',
      '        data = json.loads(z.read(n).decode("utf-8"))',
      '        if isinstance(data, list): out.extend(data)',
      'sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))',
    ].join('\n')
    const { stdout } = await execFileAsync(pyBin, ['-c', pyScript, target], {
      maxBuffer: 256 * 1024 * 1024,
      encoding: 'utf8',
    })
    return JSON.parse(stdout)
  }

  throw new Error(`Unsupported export input (expected .zip or directory): ${target}`)
}

export async function importOfficialExport(store, exportPath, { force = false } = {}) {
  const convs = await readOfficialExportConversations(exportPath)
  const items = convs.map((c) => ({ conversation: c, meta: {} }))
  const stats = await store.upsertConversations(items, {
    source: 'official_export',
    force,
    runId: `import-${Date.now()}`,
  })
  return { totalInExport: convs.length, ...stats }
}
