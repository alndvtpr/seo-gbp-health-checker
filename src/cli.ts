import { readFile } from 'node:fs/promises'
import { audit, searchMaps } from './audit.ts'
import type { SerperMapsResponse } from './scoring.ts'

const args = process.argv.slice(2)
const isExample = args[0] === '--example'
const [businessName, location] = isExample ? ['Sample Cafe', 'Baguio'] : args

if (!businessName || !location) {
  console.error('Usage: npm run check -- "Business name" "City"\n       npm run example')
  process.exit(1)
}

try {
  let results: SerperMapsResponse
  if (isExample) {
    // The example must work offline and cost nothing.
    delete process.env.GEMINI_API_KEY
    const file = new URL('../example/sample-listing.json', import.meta.url)
    results = JSON.parse(await readFile(file, 'utf8')) as SerperMapsResponse
    console.log('This business is made up. Nothing was looked up online.\n')
  } else {
    const apiKey = process.env.SERPER_API_KEY
    if (!apiKey) throw new Error('Set SERPER_API_KEY first. See .env.example.')
    results = await searchMaps(businessName, location, apiKey)
  }

  const report = await audit(
    results,
    businessName,
    location,
    isExample
      ? async (url) => ({ url, title: 'Sample Cafe', metaDescription: null, status: 'success' })
      : undefined,
  )
  if (!report) throw new Error(`No listing found for "${businessName}" in ${location}.`)

  console.log(`${report.businessName}, ${report.location}: ${report.totalScore} out of 100\n`)
  for (const check of report.publicChecks) {
    console.log(`${String(check.scoreEarned).padStart(2)}/${check.maxScore}  ${check.label}: ${check.value}`)
  }
  console.log(`\n${report.aiRecommendations}`)
  console.log(report.planSource === 'gemini' ? 'Plan written by Gemini.' : 'Plan written by the built-in rules.')
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Something went wrong.')
  process.exitCode = 1
}
