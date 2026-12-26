function decodeEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Only inspect attributes within the current tag. Keep the raw values for the Maps reader.
function attributes(tag: string) {
  const attrs = new Map<string, string>()
  const pattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gy
  // Skip tag name and boolean attributes without searching backwards.
  let i = tag.search(/\s/)
  while (i >= 0 && i < tag.length) {
    if (/\s/.test(tag[i])) {
      i++
      continue
    }
    pattern.lastIndex = i
    const match = pattern.exec(tag)
    if (!match) {
      while (i < tag.length && !/\s/.test(tag[i])) i++
      continue
    }
    const name = match[1].toLowerCase()
    if (!attrs.has(name)) attrs.set(name, match[2] ?? match[3] ?? match[4])
    i = pattern.lastIndex
  }
  return attrs
}

const skipContents = new Set(['title', 'script', 'style', 'noscript', 'svg', 'template'])

export function inspectHtml(html: string) {
  let title: string | null = null
  let description: string | null = null
  let canonical: string | null = null
  let metaRobots: string | null = null
  let ogImage: string | null = null
  let hasLlmsHtmlLink = false
  let firstH1: string | null = null
  let h1Count = 0
  let heading: string[] | null = null
  let bodyEnded = false
  const text: string[] = []
  const jsonLd: string[] = []
  let cursor = 0

  // Each opening delimiter consumes its token or the entire remaining input.
  while (cursor < html.length) {
    const start = html.indexOf('<', cursor)
    const words = html.slice(cursor, start < 0 ? html.length : start)
    if (words) {
      if (!bodyEnded) text.push(words)
      heading?.push(words)
    }
    if (start < 0) break
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4)
      if (end < 0) break
      cursor = end + 3
      continue
    }
    const end = html.indexOf('>', start + 1)
    if (end < 0) break
    cursor = end + 1
    const tag = html.slice(start + 1, end)
    const name = /^\/?[\w:-]+/.exec(tag)?.[0].toLowerCase()
    if (!name) continue
    if (name === 'svg' && tag.trimEnd().endsWith('/')) continue
    if (skipContents.has(name)) {
      const close = new RegExp('</' + name + '\\s*>', 'ig')
      close.lastIndex = cursor
      const match = close.exec(html)
      if (!match) break
      const data = html.slice(cursor, match.index)
      if (name === 'title' && title === null) title = data.trim()
      if (
        name === 'script' &&
        attributes(tag).get('type')?.toLowerCase() === 'application/ld+json'
      ) {
        jsonLd.push(data)
      }
      cursor = close.lastIndex
    } else if (name === 'body' && !bodyEnded) {
      text.length = 0
    } else if (name === '/body') {
      bodyEnded = true
    } else if (name === 'h1') {
      heading = []
    } else if (name === '/h1' && heading) {
      firstH1 ??= decodeEntities(heading.join(' '))
      h1Count++
      heading = null
    } else if (name === 'meta') {
      const attrs = attributes(tag)
      const content = attrs.get('content')
      if (content === undefined) continue
      if (attrs.get('name')?.toLowerCase() === 'description') description ??= content
      if (attrs.get('name')?.toLowerCase() === 'robots') metaRobots ??= decodeEntities(content)
      if (attrs.get('property')?.toLowerCase() === 'og:image') ogImage ??= decodeEntities(content)
    } else if (name === 'link' || name === 'a' || name === 'area') {
      const attrs = attributes(tag)
      const href = attrs.get('href')
      if (!href) continue
      if (name === 'link' && attrs.get('rel')?.toLowerCase().split(/\s+/).includes('canonical')) {
        canonical ??= decodeEntities(href)
      }
      if (href.split(/[?#]/, 1)[0].toLowerCase().endsWith('/llms.txt')) hasLlmsHtmlLink = true
    }
  }

  const nonJsWordCount = decodeEntities(text.join(' '))
    .split(' ')
    .filter((word) => /[a-zA-Z0-9]/.test(word)).length
  return {
    rawTitle: title,
    rawDescription: description?.trim() ?? null,
    title: title === null ? null : decodeEntities(title),
    metaDescription: description === null ? null : decodeEntities(description),
    canonical,
    metaRobots,
    ogImage,
    hasLlmsHtmlLink,
    h1Count,
    firstH1,
    nonJsWordCount,
    jsonLd,
  }
}
