import type { WebsiteSeo } from './types.ts'
import { inspectHtml } from './inspectHtml.ts'
import { readPublicSite } from './readPublicSite.ts'

export async function scrapeWebsite(url: string): Promise<WebsiteSeo> {
  const seoData: WebsiteSeo = { url, title: null, metaDescription: null, status: 'no_website' }
  if (!url) return seoData

  try {
    const res = await readPublicSite(url, AbortSignal.timeout(5_000))
    if (res.status < 200 || res.status >= 300) {
      seoData.status = 'error'
      return seoData
    }

    const { rawTitle, rawDescription } = inspectHtml(res.body)
    seoData.title = rawTitle || null
    seoData.metaDescription = rawDescription || null
    seoData.status = 'success'
  } catch {
    seoData.status = 'error'
  }

  return seoData
}
