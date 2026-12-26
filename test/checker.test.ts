import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { audit } from '../src/audit.ts'
import { detectAndNormalizeCategory } from '../src/categories.ts'
import { inspectHtml } from '../src/inspectHtml.ts'
import { generateLocalSeoActionPlan } from '../src/plan.ts'
import { readPublicSite, WebsiteAddressError } from '../src/readPublicSite.ts'
import { calculateGBPScore, pickListing } from '../src/scoring.ts'

const complete = {
  title: 'Sample Dental Care',
  address: '1 Example Avenue, Manila',
  phoneNumber: '+63 900 000 0000',
  website: 'https://sample-dental.example',
  rating: 4.8,
  ratingCount: 85,
  category: 'Dentist',
  cid: 'example-1',
  position: 1,
}

test('a complete listing gets full marks', () => {
  const rival = { title: 'Other Dental Studio', position: 2, cid: 'example-2' }
  const result = calculateGBPScore(complete, { places: [complete, rival] }, complete.title, 'Manila')
  assert.equal(result.totalScore, 100)
  assert.equal(result.publicChecks.length, 10)
  assert.equal(result.publicChecks.reduce((sum, check) => sum + check.maxScore, 0), 100)
  assert.deepEqual(result.competitors.map((place) => place.name), ['Other Dental Studio'])
})

test('an almost empty listing scores low and is told why', () => {
  const result = calculateGBPScore({ title: 'Empty Example' }, { places: [] }, 'Empty Example', 'Cebu')
  assert.equal(result.totalScore, 8)
  assert.equal(result.mapPackPosition, null)
  assert.ok(result.actionItems.some((item) => /phone number/i.test(item.message)))
})

test('the owner\u2019s four answers change the score', () => {
  const none = calculateGBPScore(complete, { places: [complete] }, complete.title, 'Manila', [false, false, false, false])
  const all = calculateGBPScore(complete, { places: [complete] }, complete.title, 'Manila', [true, true, true, true])
  assert.equal(none.totalScore, 83)
  assert.equal(all.totalScore, 100)
})

test('the listing with the typed name wins, even when it is not first', () => {
  const places = [{ title: 'Max Cafe Supplies' }, { title: 'Max\u2019s Caf\u00e9' }]
  assert.equal(pickListing(places, 'maxs cafe')?.title, 'Max\u2019s Caf\u00e9')
})

test('a category that does not fit the name is flagged', () => {
  const match = detectAndNormalizeCategory('Garden', 'Hillside Resort')
  assert.equal(match.isMismatchDetected, true)
  assert.equal(match.primaryCategory, 'Resort hotel')
})

test('the built-in plan covers four weeks and asks for reviews fairly', () => {
  const plan = generateLocalSeoActionPlan('Sample Cafe', 'Baguio', 60, 'B', [], [])
  for (const week of [1, 2, 3, 4]) assert.match(plan, new RegExp(`Week ${week}`))
  assert.match(plan, /Ask every customer the same way/)
})

test('the website reader refuses private addresses', async () => {
  for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://localhost/']) {
    await assert.rejects(readPublicSite(url, AbortSignal.timeout(2_000)), WebsiteAddressError, url)
  }
})

test('the page title and description are read from HTML', () => {
  const page = inspectHtml('<title>Sample Cafe</title><meta name="description" content="Coffee in Baguio">')
  assert.equal(page.title, 'Sample Cafe')
  assert.equal(page.metaDescription, 'Coffee in Baguio')
})

test('the made-up example runs from start to finish without keys', async () => {
  delete process.env.GEMINI_API_KEY
  const file = new URL('../example/sample-listing.json', import.meta.url)
  const report = await audit(JSON.parse(await readFile(file, 'utf8')), 'Sample Cafe', 'Baguio', async (url) => ({
    url,
    title: null,
    metaDescription: null,
    status: 'success',
  }))
  assert.equal(report?.businessName, 'Sample Cafe')
  assert.equal(report?.planSource, 'built-in')
})
