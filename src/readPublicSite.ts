import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  createZstdDecompress,
} from 'node:zlib'

const MAX_BODY_BYTES = 1_500_000
const ROBOTS_BYTES = 500 * 1024
const MAX_URL_LENGTH = 2_048
const MAX_REDIRECTS = 5
const PUBLIC_ONLY = 'I can only check websites that anyone can open.'
const INVALID_URL = 'That doesn’t look like a website address. Try something like yourbusiness.com.'

export class WebsiteAddressError extends Error {}

const blocked = new net.BlockList()
blocked.addSubnet('0.0.0.0', 8)
blocked.addSubnet('10.0.0.0', 8)
blocked.addSubnet('100.64.0.0', 10)
blocked.addSubnet('127.0.0.0', 8)
blocked.addSubnet('169.254.0.0', 16)
blocked.addSubnet('172.16.0.0', 12)
blocked.addSubnet('192.0.0.0', 24)
blocked.addSubnet('192.0.2.0', 24)
blocked.addSubnet('192.168.0.0', 16)
blocked.addSubnet('198.18.0.0', 15)
blocked.addSubnet('224.0.0.0', 3)
blocked.addSubnet('::', 96, 'ipv6')
blocked.addSubnet('64:ff9b::', 96, 'ipv6')
blocked.addSubnet('2002::', 16, 'ipv6')
blocked.addSubnet('fc00::', 7, 'ipv6')
blocked.addSubnet('fe80::', 10, 'ipv6')
blocked.addSubnet('fec0::', 10, 'ipv6')
blocked.addSubnet('ff00::', 8, 'ipv6')

function isBlocked(address: string) {
  const family = net.isIP(address)
  return !family || blocked.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

// Resolve inside the socket's lookup, so the connector only sees addresses we checked.
const publicLookup: net.LookupFunction = (host, options, callback) => {
  dns.lookup(host, { all: true }).then(
    (addresses) => {
      if (!addresses.length || addresses.some(({ address }) => isBlocked(address))) {
        callback(new WebsiteAddressError(PUBLIC_ONLY), '')
      } else if (options.all) {
        callback(null, addresses)
      } else {
        callback(null, addresses[0].address, addresses[0].family)
      }
    },
    () =>
      callback(
        new WebsiteAddressError(`I couldn’t find ${host}. Check the spelling and try again.`),
        '',
      ),
  )
}

function publicUrl(raw: string, base?: URL) {
  if (raw.length > MAX_URL_LENGTH) throw new WebsiteAddressError(INVALID_URL)
  const url = URL.parse(raw, base)
  if (
    !url ||
    url.href.length > MAX_URL_LENGTH ||
    (url.protocol !== 'http:' && url.protocol !== 'https:')
  ) {
    throw new WebsiteAddressError(INVALID_URL)
  }
  if (url.username || url.password) {
    throw new WebsiteAddressError('Take the username and password out of the address first.')
  }
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new WebsiteAddressError(
      'Leave out the number after the colon. I can only check normal websites.',
    )
  }

  // Node bypasses lookup for IP literals. URL has already canonicalized alternate IPv4 spellings.
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '')
  if (net.isIP(host)) {
    if (isBlocked(host)) throw new WebsiteAddressError(PUBLIC_ONLY)
  } else if (!host.includes('.') || /\.(localhost|local|internal|lan)$/.test(host)) {
    throw new WebsiteAddressError(PUBLIC_ONLY)
  }
  return url
}

function request(url: URL, signal: AbortSignal) {
  const transport = url.protocol === 'https:' ? https : http
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    transport
      .get(
        url,
        {
          signal,
          agent: false,
          lookup: publicLookup,
          headers: {
            'User-Agent': 'GbpHealthChecker/1.0 (+https://github.com/alndvtpr/seo-gbp-health-checker)',
            Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept-Encoding': 'identity',
          },
        },
        resolve,
      )
      .on('error', reject)
  })
}

function decoder(encoding: string | undefined) {
  switch (encoding?.trim().toLowerCase()) {
    case undefined:
    case 'identity':
      return null
    case 'gzip':
    case 'x-gzip':
      return createGunzip()
    case 'deflate':
      return createInflate()
    case 'br':
      return createBrotliDecompress()
    case 'zstd':
      return createZstdDecompress()
    default:
      throw new Error('Unsupported content encoding')
  }
}

type ReadMode = 'document' | 'robots'

async function readBody(response: http.IncomingMessage, signal: AbortSignal, mode: ReadMode) {
  const maxBytes = mode === 'robots' ? ROBOTS_BYTES : MAX_BODY_BYTES
  const chunks: Buffer[] = []
  let size = 0
  const limit = new Error('Body limit reached')
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      const remaining = maxBytes - size
      chunks.push(chunk.subarray(0, remaining))
      size += Math.min(chunk.length, remaining)
      done(chunk.length > remaining ? limit : null)
    },
  })
  let truncated = false
  try {
    const unpack = decoder(response.headers['content-encoding'])
    await pipeline(unpack ? [response, unpack, sink] : [response, sink], { signal })
  } catch (error) {
    response.destroy()
    signal.throwIfAborted()
    if (error !== limit) throw error
    truncated = true
  }
  let bytes = Buffer.concat(chunks, size)
  if (truncated && mode === 'robots') {
    // A partial final directive could turn a narrow rule into a broad one.
    const lastBreak = Math.max(bytes.lastIndexOf(10), bytes.lastIndexOf(13))
    bytes = bytes.subarray(0, lastBreak + 1)
  }
  return { body: new TextDecoder().decode(bytes), truncated }
}

export async function readPublicSite(
  raw: string,
  deadline: AbortSignal,
  mode: ReadMode = 'document',
) {
  // Keep one budget through DNS, all redirects, headers and the decoded body.
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(8_000)])
  let url = publicUrl(raw)
  for (let redirectCount = 0; ; redirectCount++) {
    signal.throwIfAborted()
    const response = await request(url, signal)
    const status = response.statusCode ?? 0
    const headers = response.headers
    if (status >= 300 && status < 400) {
      response.destroy()
      if (!headers.location || redirectCount >= MAX_REDIRECTS) {
        throw new WebsiteAddressError('That address keeps sending me somewhere else, so I stopped.')
      }
      url = publicUrl(headers.location, url)
      continue
    }
    return {
      finalUrl: url.href,
      status,
      headers,
      redirectCount,
      ...(await readBody(response, signal, mode)),
    }
  }
}
