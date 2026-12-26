/**
 * Prepares and checks releases. CONTRIBUTING.md describes the whole process.
 *
 *   npm run release -- minor   (or major, patch, or an exact version)
 *   npm run check:release
 *   node scripts/release.mjs notes   prints the changelog entry of the current version
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerImport } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const { module: log } = await runnerImport(join(root, 'scripts/changelog.ts'), {
  configFile: false,
  root,
  logLevel: 'error',
})

const read = (name) => readFile(join(root, name), 'utf8')
const writeJson = (name, value) => writeFile(join(root, name), `${JSON.stringify(value, null, 2)}\n`)

const manifest = JSON.parse(await read('package.json'))
const lock = JSON.parse(await read('package-lock.json'))
const changelog = await read('CHANGELOG.md')
const repository = manifest.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')

function check() {
  const problems = log.changelogProblems(changelog, manifest.version, repository)
  if (lock.version !== manifest.version || lock.packages[''].version !== manifest.version) {
    problems.push('package-lock.json has a different version from package.json.')
  }
  if (problems.length > 0) throw new Error(problems.join('\n'))
}

/** Today where the release is made, as YYYY-MM-DD. */
function today() {
  const now = new Date()
  const two = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

async function prepare(request = '') {
  check()
  const version = log.nextVersion(manifest.version, request)
  const updated = log.releaseChangelog(changelog, version, today(), repository)
  manifest.version = version
  lock.version = version
  lock.packages[''].version = version
  await writeFile(join(root, 'CHANGELOG.md'), updated)
  await writeJson('package.json', manifest)
  await writeJson('package-lock.json', lock)
  console.log(`Prepared v${version}. Check the changes, then commit them as "Release v${version}".`)
}

const [command, argument] = process.argv.slice(2)
try {
  if (command === 'prepare') await prepare(argument)
  else if (command === 'check') {
    check()
    console.log(`v${manifest.version} is consistent.`)
  } else if (command === 'notes') {
    check()
    console.log(log.readEntries(changelog)[1].body)
  } else throw new Error('Use prepare, check or notes.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
