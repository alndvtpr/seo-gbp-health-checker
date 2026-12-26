import { generateAiRecommendations } from './plan.ts'
import { calculateGBPScore, pickListing, type SerperMapsResponse } from './scoring.ts'
import type { WebsiteSeo } from './types.ts'
import { scrapeWebsite } from './website.ts'

/** Ask Serper for the Google Maps results for this name in this place. */
export async function searchMaps(
  businessName: string,
  location: string,
  apiKey: string,
): Promise<SerperMapsResponse> {
  const response = await fetch('https://google.serper.dev/places', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
    body: JSON.stringify({ q: `${businessName} in ${location}`, gl: 'ph', hl: 'en' }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`The map search answered with status ${response.status}.`)
  return (await response.json()) as SerperMapsResponse
}

/** Pick the listing, score it, read its website and write the 30-day plan. */
export async function audit(
  results: SerperMapsResponse,
  businessName: string,
  location: string,
  readWebsite: (url: string) => Promise<WebsiteSeo> = scrapeWebsite,
) {
  const listing = pickListing(results.places ?? [], businessName)
  if (!listing) return null

  const score = calculateGBPScore(listing, results, listing.title, location)
  const websiteSeo = await readWebsite(listing.website ?? '')
  const plan = await generateAiRecommendations({
    ...score,
    businessName: listing.title,
    targetLocation: location,
    websiteSeo,
  })

  return { businessName: listing.title, location, websiteSeo, ...score, ...plan }
}
