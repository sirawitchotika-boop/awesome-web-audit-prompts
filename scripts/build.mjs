import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
assert(process.argv.slice(2).every(arg => arg === '--check'), 'Usage: node scripts/build.mjs [--check]')
const check = process.argv.includes('--check')
const expectedModules = 26
const expectedPrompts = expectedModules + 4
const recordsOnly = new Set(['security', 'post-deployment', 'cost'])

// A level-two heading starts a reusable section. Level three identifies a topic.
function sections(path) {
  const parts = read(path).split(/^## /m).slice(1)
  const result = new Map()
  for (const part of parts) {
    const i = part.indexOf('\n')
    const key = part.slice(0, i).trim()
    assert(i > 0 && !result.has(key), `Invalid or duplicate section ${key}`)
    result.set(key, part.slice(i).trim())
  }
  return result
}

const shared = sections('src/shared.md')
function expandShared(template) {
  return template.replace(/\{\{([^{}]+)\}\}/g, (_, key) => {
    assert(shared.get(key), `Missing shared section: ${key}`)
    return shared.get(key)
  })
}

const topics = new Map()
const referencesOnly = new Set()
const modules = []
const prefixes = new Set()
for (const [header, text] of sections('src/modules.md')) {
  const [identity, title, report] = header.split(' | ')
  const [prefix, slug] = identity.split(' ')
  assert(/^[A-Z]+$/.test(prefix) && /^[a-z][a-z0-9-]*$/.test(slug) && title && /^[A-Z0-9-]+\.md$/.test(report ?? ''), header)
  assert(!prefixes.has(prefix), `Duplicate prefix: ${prefix}`)
  prefixes.add(prefix)
  const [intro, ...items] = text.split(/^### /m)
  const standalone = [intro.trim()]
  const combined = [intro.trim()]
  const references = []
  assert(items.length > 0 && intro.trim(), header)
  for (const item of items) {
    const [, id, target, local] = item.trim().match(/^([A-Z]+\d{2})(?: = ([A-Z]+\d{2})|\. ([\s\S]+))$/) ?? []
    assert(id?.slice(0, -2) === prefix && !topics.has(id), `Invalid topic in ${header}: ${item}`)
    if (target) {
      assert(!referencesOnly.has(target), `Use a direct topic reference for ${id}`)
      referencesOnly.add(id)
    }
    const body = target ? topics.get(target) : local
    assert(body && body.includes('\n- '), `Missing instructions for ${id} → ${target}`)
    topics.set(id, body)
    const block = id + '. ' + body.replace(/\n\n- /, '\n- ')
    standalone.push(block)
    if (target) references.push(id + ' → ' + target)
    else combined.push(block)
  }
  if (references.length) combined.push('Apply these earlier instructions in this module.\n' + references.join(', '))
  modules.push({ prefix, slug, title, report, standalone: standalone.join('\n\n'), combined: combined.join('\n\n') })
}

// A phone review selects one question. Each example must resolve to a real
// topic, and records-only reviews must never fall into the execution path.
function validatePhone(body) {
  const boundaries = body.indexOf(shared.get('Boundaries'))
  const records = body.indexOf(shared.get('Records'))
  const other = body.indexOf('\nOther reviews\n')
  const runtime = body.indexOf(shared.get('Runtime'))
  const cases = body.indexOf(shared.get('Journey checks'))
  assert(0 <= boundaries && boundaries < records && records < other && other < runtime && runtime < cases,
    'Check phone boundaries, records-only scope and runtime checks')
  const seen = new Set()
  for (const match of body.matchAll(/^- ([A-Z]+)(\d{2}) /gm)) {
    const [, prefix, number] = match
    const module = modules.find(m => m.prefix === prefix)
    assert(module && topics.has(prefix + number), `Unknown phone topic: ${prefix}${number}`)
    assert(!seen.has(prefix), `Duplicate phone module: ${prefix}`)
    seen.add(prefix)
    const [start, end] = recordsOnly.has(module.slug) ? [records, other] : [other, runtime]
    assert(start < match.index && match.index < end, `Check records-only scope for ${module.slug}`)
  }
  assert.deepEqual(seen, prefixes, 'Provide one phone question per module')
  for (const term of ['plain English', 'in chat only', 'No report files', '360 CSS px', 'No action needed']) {
    assert(body.includes(term), `Phone audit lacks ${term}`)
  }
  assert(!/report in thai|persist only|\b(?:write|save|create) (?:a |the )?(?:markdown )?report\b/i.test(body),
    'Unexpected phone report instruction')
}

const prompts = new Map()
const reports = new Set()
function publish(slug, title, parts, hint = '') {
  assert(!prompts.has(slug + '.md') && parts.every(Boolean), `Missing or duplicate content for ${slug}`)
  const body = parts.join('\n\n')
  assert(!body.includes('```') && !body.includes('{{'), slug)
  const filenames = new Set(body.match(/\b[A-Z][A-Z0-9-]*\.md\b/g))
  if (slug === 'phone-audit') {
    assert.equal(filenames.size, 0, 'Phone audit must stay in chat')
    validatePhone(body)
  } else {
    assert.equal(filenames.size, 1, `Expected one report for ${slug}`)
    const [report] = filenames
    assert(!reports.has(report), `Duplicate report: ${report}`)
    reports.add(report)
    assert(body.includes('Thai') && body.includes('P3'), `Check report language and severity for ${slug}`)
  }
  for (const term of ['Pass', 'Fail', 'Blocked', 'Not tested', 'N/A', 'P0', 'P1', 'P2']) {
    assert(body.includes(term), `${slug} lacks ${term}`)
  }
  assert.equal(body.includes('RELEASE DECISION'), ['production-readiness', 'full-audit'].includes(slug))
  assert.equal(body.includes('SCORING RULES'), ['frontend', 'backend', 'full-audit'].includes(slug))
  const intro = hint || 'คัดลอกข้อความในกรอบทั้งหมดไปใช้ในโปรเจกต์ที่ต้องการตรวจ'
  prompts.set(slug + '.md', `# ${title}\n\n${intro}\n\n\`\`\`text\n${body}\n\`\`\`\n`)
}

function audit(slug, title, report, content) {
  const full = slug === 'full-audit'
  const release = full || slug === 'production-readiness'
  const weighted = full || slug === 'frontend' || slug === 'backend'
  const parts = [
    `${title.toUpperCase()}\nReview the current web app project now. Write ${report} in Thai.`,
    shared.get('Boundaries'),
    shared.get(recordsOnly.has(slug) ? 'Records' : 'Runtime'),
    shared.get('Files')
  ]
  if (full) {
    const discovery = shared.get('Discovery').replace('{{moduleCount}}', String(modules.length))
    const index = modules.map(m => m.prefix + ' = ' + m.title).join('\n')
    parts.push(discovery, 'MODULE INDEX\n' + index)
  }
  parts.push(shared.get('Plan'))
  if (weighted) parts.push(shared.get('Rubric'))
  parts.push(content, shared.get('Output'))
  if (release) parts.push(shared.get('Verdict'))
  else parts.push('Limit the conclusion to the reviewed scope. Do not issue a site-wide release verdict.')
  publish(slug, title, parts)
}

assert.equal(modules.length, expectedModules)
for (const slug of recordsOnly) assert(modules.some(m => m.slug === slug), slug)
assert.equal(modules.at(-1).slug, 'production-readiness')
for (const m of modules) audit(m.slug, m.title, m.report, m.standalone)
const full = modules.map((m, i) => `MODULE ${i + 1} — ${m.prefix} — ${m.title.toUpperCase()}\n${m.combined}`)
assert(shared.has('Full'))
audit('full-audit', 'Full web app audit', 'WEB-AUDIT.md', [shared.get('Full'), ...full].join('\n\n'))
audit('re-audit', 'Re-audit', 'RE-AUDIT.md', shared.get('Recheck'))
publish('quick-audit', 'Quick audit', [expandShared(shared.get('Quick'))],
  'คัดลอกทั้งกรอบไปใช้ในโปรเจกต์ที่ต้องการตรวจ ถ้ามี ให้ระบุสาขาหรือ commit ที่ต้องการเทียบ เส้นทางสำคัญ ผลที่ควรได้ และเวลาที่มี')
publish('phone-audit', 'Phone-first web audit', [expandShared(read('src/phone.md').trim())],
  'Copy this block into the chat for your web project. Optionally add a task or an earlier finding to recheck.')

assert.equal(prompts.size, expectedPrompts)
const folder = new URL('prompts/', root)
if (!check) mkdirSync(folder, { recursive: true })
for (const [name, content] of prompts) {
  const path = 'prompts/' + name
  if (check) assert(read(path) === content, `Out of date: ${path}. Run node scripts/build.mjs`)
  else writeFileSync(new URL(name, folder), content)
}
const files = [...prompts.keys()].sort()
assert.deepEqual(readdirSync(folder).filter(f => f.endsWith('.md')).sort(), files)
const readme = read('README.md')
const links = [...readme.matchAll(/\]\(prompts\/([^)]+)\)/g)].map(m => m[1])
assert.deepEqual([...new Set(links)].sort(), files, 'Check README prompt links')
assert(readme.includes(`${prompts.size} Prompts`) && readme.includes(`${reports.size} Prompts`) &&
  readme.includes(`${modules.length} หมวด`), 'Stale README counts')
for (const [name, content] of prompts) {
  if (name === 'phone-audit.md') continue // Chat only, no report filename.
  const row = readme.split('\n').find(line => line.includes(`](prompts/${name})`) && line.startsWith('|'))
  const [report] = content.match(/\b[A-Z][A-Z0-9-]*\.md\b/g)
  assert(row?.includes(`| ${report} |`), `Check README report for ${name}`)
}
console.log(`${check ? 'Verified' : 'Built'} ${prompts.size} prompts, ${modules.length} modules and ${topics.size} topic IDs.`)
