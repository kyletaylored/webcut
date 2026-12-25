/**
 * Compiles the sample projects for every profile in profiles/ and fails if any
 * cannot be cut. Pass file names to check those instead:
 *
 *   npm run check:profiles
 *   npm run check:profiles -- my-cutter.json
 *
 * `--write-schema` updates profiles/schema/ after a change to the profile format.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const { module: engine } = await runnerImport(join(root, 'src/headless.ts'), {
  configFile: false,
  root,
  logLevel: 'error',
})

const args = process.argv.slice(2)
if (args.includes('--write-schema')) {
  await mkdir(join(root, 'profiles/schema'), { recursive: true })
  await writeFile(join(root, 'profiles/schema/cutter-profile.schema.json'), engine.profileJsonSchema())
  console.log('Wrote profiles/schema/cutter-profile.schema.json')
  process.exit(0)
}

const paths =
  args.length > 0
    ? args.map((path) => resolve(path))
    : (await readdir(join(root, 'profiles')))
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(root, 'profiles', name))

const files = await Promise.all(
  paths.map(async (path) => {
    const text = await readFile(path, 'utf8')
    try {
      return { fileName: basename(path), value: JSON.parse(text) }
    } catch {
      return { fileName: basename(path), value: 'not valid JSON' }
    }
  }),
)

const fixtures = join(root, 'src/test/fixtures')
const samples = {
  shapes: engine.createProject({
    kind: 'svg',
    fileName: 'shapes.svg',
    svg: await readFile(join(fixtures, 'shapes.svg'), 'utf8'),
  }),
  'two-pass': engine.parseProject(await readFile(join(fixtures, 'two-pass.webcut.json'), 'utf8')),
}

const results = engine.checkProfiles(files, samples)
for (const { fileName, sample, problems, pathCount, byteLength } of results) {
  const status = problems.length === 0 ? 'ok  ' : 'FAIL'
  console.log(`${status} ${fileName}  ${sample}  ${pathCount} paths, ${byteLength} bytes`)
  for (const problem of problems) console.log(`       ${problem}`)
}
const failures = results.filter((result) => result.problems.length > 0).length
console.log(failures === 0 ? `All ${results.length} checks passed.` : `${failures} of ${results.length} checks failed.`)
if (failures > 0 || results.length === 0) process.exitCode = 1
