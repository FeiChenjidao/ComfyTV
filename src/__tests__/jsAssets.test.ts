import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const JS_DIR = path.resolve(__dirname, '../../js')

describe('built js/ directory', () => {
  it('emits only the documented extension entries and runtime modules as .js', () => {
    const jsFiles = fs.readdirSync(JS_DIR, { recursive: true, encoding: 'utf8' })
      .filter(f => f.endsWith('.js'))
      .map(f => f.split(path.sep).join('/'))
    expect(jsFiles.sort()).toEqual(['fast_black_matte.js', 'fast_black_preview.js', 'main.js', 'photoshop-runtime-bridge.js'])
  })
})
