import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// Task.status may only change through code that applies the disregard/reconsider rules (reason, admin,
// history, audit trail). A new file that writes tasks and mentions `status` has to be reviewed by hand
// and added here with the reason it is safe. It is per file, not per `data`, because `data` may come
// from a variable or a spread.
const ALLOWED: Record<string, string> = {
  'src/modules/tasks/tasks.service.ts': 'moveTask/updateTask/reconsiderTask: all go through the reason and admin rules',
  'src/modules/task-documents/task-documents.service.ts': 'recalculateTaskStatus returns early on DISREGARDED (never takes a task out of it)',
  'src/modules/requests/requests.service.ts': 'only puts a task into DISREGARDED, with a reason, history and audit',
  'src/modules/os/os.service.ts': 'creates the OS with its initial status',
  'src/modules/recurring-templates/generate-occurrence.ts': 'creates the recurring task with its initial status',
  'src/modules/recurring-templates/task-updates.apply.ts': 'only between OPEN/STARTED… and BLOCKED, by the documents the template added or dropped; closed tasks are refused',
  'src/modules/os/os-deadline.service.ts': 'does not write Task.status (targetDate, releasedAt, delayReasonPending)',
  'src/modules/users/responsibility-transfer.service.ts': 'does not write Task.status (assigneeId)',
  'src/modules/tasks/task-assume.service.ts': 'does not write Task.status (assigneeId; status only filters)',
  'src/modules/delay-reasons/delay-reasons.service.ts': 'does not write Task.status (delay reason fields)',
}

const SRC = join(__dirname, '..', '..')
const ROOT = join(SRC, '..')
const TASK_WRITE = /\.task\.(update|updateMany|updateManyAndReturn|upsert|create|createMany)\b/
const RAW_UPDATE = /UPDATE\s+"?tasks"?\b/i

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'test' && dir === SRC ? [] : sourceFiles(path)
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : []
  })
}

describe('status writers', () => {
  it('only allowed files write task status', () => {
    const found = sourceFiles(SRC).flatMap((path) => {
      const text = readFileSync(path, 'utf8')
      const writes = TASK_WRITE.test(text) && /\bstatus\b/.test(text)
      if (!writes && !RAW_UPDATE.test(text)) return []
      const lines = text.split('\n')
      const line = lines.findIndex((l) => TASK_WRITE.test(l) || RAW_UPDATE.test(l)) + 1
      return [{ file: relative(ROOT, path), line }]
    })

    const unknown = found.filter((f) => !(f.file in ALLOWED)).map((f) => `${f.file}:${f.line}`)
    expect(unknown).toEqual([])
    // The scan still sees the files it was written for (a moved file would silently drop out)
    expect(found.map((f) => f.file)).toEqual(expect.arrayContaining([
      'src/modules/tasks/tasks.service.ts',
      'src/modules/requests/requests.service.ts',
    ]))
  })
})
