import type {
  ActionItem,
  AuditPillar,
  CategoryBenchmark,
  Competitor,
  PublicAuditCheck,
} from './types.ts'
import { detectAndNormalizeCategory, GBP_TAXONOMY_MAP } from './categories.ts'

export interface SerperPlace {
  position?: number
  title: string
  address?: string
  rating?: number
  ratingCount?: number
  category?: string
  phoneNumber?: string
  website?: string
  cid?: string
  latitude?: number
  longitude?: number
}

export interface SerperMapsResponse {
  places?: SerperPlace[]
}

export interface GBPScoreResult {
  totalScore: number
  grade: string
  pillars: AuditPillar[]
  publicChecks: PublicAuditCheck[]
  foundInMapPack: boolean
  mapPackPosition: number | null
  actionItems: ActionItem[]
  competitors: Competitor[]
  primaryCategory: string
  additionalCategories: string[]
  categoryConfidenceScore: number
  categoryBenchmark: CategoryBenchmark
}

/** "Max’s Café" and "maxs cafe" are the same name. */
const plainName = (name = '') =>
  name
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The listing with exactly the name typed, or the first one Google gave for it. */
export const pickListing = (places: SerperPlace[], typedName: string): SerperPlace | undefined =>
  places.find((place) => plainName(place.title) === plainName(typedName)) ?? places[0]

/** Another branch, such as "Sample Cafe" and "Sample Cafe Makati". */
const isSameBrand = (a: string, b: string) => {
  const [short, long] = [plainName(a), plainName(b)].sort((x, y) => x.length - y.length)
  return short !== '' && `${long} `.startsWith(`${short} `)
}

export function calculateGBPScore(
  placeData: SerperPlace,
  serperData: SerperMapsResponse,
  businessName: string,
  targetLocation: string,
  deepCheckAnswers?: boolean[],
): GBPScoreResult {
  const actionItems: ActionItem[] = []
  const publicChecks: PublicAuditCheck[] = []

  // Which result is the listing being scored? Its address may leave out the city, so never match on that.
  const localResults = serperData.places ?? []
  const selfIndex = localResults.findIndex((place) =>
    place.cid && placeData.cid
      ? place.cid === placeData.cid
      : plainName(place.title) === plainName(placeData.title),
  )
  const foundInMapPack = selfIndex !== -1
  const mapPackPosition = foundInMapPack
    ? (localResults[selfIndex]?.position ?? selfIndex + 1)
    : null

  const competitors: Competitor[] = localResults
    .map((place, index) => ({ place, index }))
    .filter(({ place, index }) => index !== selfIndex && !isSameBrand(place.title, placeData.title))
    .slice(0, 3)
    .map(({ place, index }) => ({
      name: place.title,
      rating: place.rating,
      reviews: place.ratingCount,
      position: place.position ?? index + 1,
      category: place.category || 'Local Business',
    }))

  // 1. Profile Operational Status (8 pts)
  const isOperational = Boolean(placeData.title || placeData.cid)
  publicChecks.push({
    id: 'operational_status',
    label: 'Your listing is live',
    status: isOperational ? 'passed' : 'failed',
    value: isOperational ? 'Found on Google Maps' : 'Not found',
    scoreEarned: isOperational ? 8 : 0,
    maxScore: 8,
    impactMessage: isOperational
      ? 'Google Maps shows a listing for this business.'
      : 'I couldn’t find a live listing for this business on Google Maps.',
  })

  // 2. Physical Address / Locality Verified (8 pts)
  const rawAddress = (placeData.address || '').trim()
  const hasValidAddress = Boolean(rawAddress.length > 2)
  publicChecks.push({
    id: 'physical_address',
    label: 'Address',
    status: hasValidAddress ? 'passed' : 'failed',
    value: hasValidAddress ? rawAddress : 'No address',
    scoreEarned: hasValidAddress ? 8 : 0,
    maxScore: 8,
    impactMessage: hasValidAddress
      ? 'Check that it matches your website, letter for letter.'
      : 'No address or area shows, so people can’t tell where you are.',
  })
  if (!hasValidAddress) {
    actionItems.push({
      priority: 'high',
      message: 'Add a verified physical address or locality to your Google Business Profile.',
    })
  }

  // 3. Direct Phone Number Listed (8 pts)
  const hasPhone = Boolean(placeData.phoneNumber && placeData.phoneNumber.trim().length > 4)
  publicChecks.push({
    id: 'phone_number',
    label: 'Phone number',
    status: hasPhone ? 'passed' : 'failed',
    value: hasPhone ? placeData.phoneNumber : 'No phone number',
    scoreEarned: hasPhone ? 8 : 0,
    maxScore: 8,
    impactMessage: hasPhone
      ? 'People can press it to call you.'
      : 'People on their phones can’t press to call you.',
  })
  if (!hasPhone) {
    actionItems.push({
      priority: 'high',
      message: 'Add your phone number, so people can press it to call.',
    })
  }

  // 4. Official Website Linked (10 pts)
  const hasWebsite = Boolean(placeData.website && placeData.website.trim().length > 3)
  publicChecks.push({
    id: 'website_linked',
    label: 'Website link',
    status: hasWebsite ? 'passed' : 'failed',
    value: hasWebsite ? placeData.website : 'No website',
    scoreEarned: hasWebsite ? 10 : 0,
    maxScore: 10,
    impactMessage: hasWebsite
      ? 'People can go from the map to your site.'
      : 'There’s no way to get from the map to your site.',
  })
  if (!hasWebsite) {
    actionItems.push({
      priority: 'high',
      message: 'Add your official website URL or booking landing page to your Google Business Profile.',
    })
  }

  // 5. Business Hours Configured (6 pts)
  const hasBusinessHours = Boolean(hasPhone && (hasWebsite || hasValidAddress))
  publicChecks.push({
    id: 'business_hours',
    label: 'Opening hours (estimate)',
    status: 'warning',
    value: 'I can’t see these from here',
    scoreEarned: hasBusinessHours ? 6 : 0,
    maxScore: 6,
    impactMessage: 'The public data I use has no opening hours, so these points are an estimate. Check yours, holidays included.',
  })
  if (!hasBusinessHours) {
    actionItems.push({
      priority: 'medium',
      message: 'Check that your weekly hours and holiday hours are right on your listing.',
    })
  }

  // 6. Primary Category Calibration & Semantic Match (12 pts)
  const {
    primaryCategory,
    additionalCategories,
    confidenceScore: categoryConfidenceScore,
    rawGoogleCategory,
    isMismatchDetected,
    optimizationMessage,
  } = detectAndNormalizeCategory(placeData.category, businessName, placeData.title)

  let categoryScore = 12
  let categoryStatus: 'passed' | 'warning' | 'failed' = 'passed'
  let categoryValue = primaryCategory
  let categoryImpact = 'This tells Google which searches you belong in.'

  if (!placeData.category) {
    categoryScore = 0
    categoryStatus = 'failed'
    categoryValue = 'No category'
    categoryImpact = 'Google can’t tell what kind of business you are.'
    actionItems.push({
      priority: 'high',
      message: `Set your primary category to "${primaryCategory}" in Google Business Profile.`,
    })
  } else if (isMismatchDetected) {
    categoryScore = 6
    categoryStatus = 'warning'
    categoryValue = `${rawGoogleCategory}. It looks more like ${primaryCategory}`
    categoryImpact = `Your name suggests “${primaryCategory}”, but the listing says “${rawGoogleCategory}”. Check which one is right.`
  }
  publicChecks.push({
    id: 'category_calibration',
    label: 'Main category',
    status: categoryStatus,
    value: categoryValue,
    scoreEarned: categoryScore,
    maxScore: 12,
    impactMessage: categoryImpact,
  })

  // 7. Average Rating Quality >= 4.0 ⭐ (15 pts)
  const rating = placeData.rating
  const reviewCount = placeData.ratingCount
  const safeRating = rating ?? 0
  const safeReviewCount = reviewCount ?? 0

  let ratingScore = 0
  let ratingStatus: 'passed' | 'warning' | 'failed' = 'failed'
  let ratingImpact = 'Nobody has rated you yet.'

  if (safeRating >= 4.5) {
    ratingScore = 15
    ratingStatus = 'passed'
    ratingImpact = 'People are happy, and it shows.'
  } else if (safeRating >= 4.0) {
    ratingScore = 10
    ratingStatus = 'passed'
    ratingImpact = 'That’s a good rating.'
  } else if (safeRating > 0) {
    ratingScore = 0
    ratingStatus = 'warning'
    ratingImpact = 'Read the low reviews and reply to them first. They usually say what to fix.'
    actionItems.push({
      priority: 'high',
      message: 'Your rating is below 4. Read the low reviews, reply to each one, and fix what they mention.',
    })
  }
  publicChecks.push({
    id: 'rating_quality',
    label: 'Star rating',
    status: ratingStatus,
    value: safeRating > 0 ? `${safeRating.toFixed(1)} out of 5` : 'No rating yet',
    scoreEarned: ratingScore,
    maxScore: 15,
    impactMessage: ratingImpact,
  })

  // 8. Review Volume Benchmark >= 10 (15 pts)
  let reviewVolumeScore = 0
  let reviewVolumeStatus: 'passed' | 'warning' | 'failed' = 'failed'
  let reviewVolumeImpact = 'No reviews yet.'

  if (safeReviewCount >= 20) {
    reviewVolumeScore = 15
    reviewVolumeStatus = 'passed'
    reviewVolumeImpact = 'Enough for people to get a fair picture.'
  } else if (safeReviewCount >= 10) {
    reviewVolumeScore = 10
    reviewVolumeStatus = 'passed'
    reviewVolumeImpact = 'A good start. Keep asking every customer the same way.'
  } else if (safeReviewCount >= 1) {
    reviewVolumeScore = 5
    reviewVolumeStatus = 'warning'
    reviewVolumeImpact = 'With so few, one bad review counts for a lot.'
    actionItems.push({
      priority: 'medium',
      message: `You have ${safeReviewCount} ${safeReviewCount === 1 ? 'review' : 'reviews'}. Ask every customer for an honest one, happy or not.`,
    })
  } else {
    reviewVolumeScore = 0
    reviewVolumeStatus = 'failed'
    reviewVolumeImpact = 'People have nothing to go on yet.'
    actionItems.push({
      priority: 'high',
      message: 'You have no reviews yet. Ask every customer for an honest one, happy or not.',
    })
  }
  publicChecks.push({
    id: 'review_volume',
    label: 'Number of reviews',
    status: reviewVolumeStatus,
    value: `${safeReviewCount} reviews`,
    scoreEarned: reviewVolumeScore,
    maxScore: 15,
    impactMessage: reviewVolumeImpact,
  })

  // 9. Photos (8 pts). Serper returns no photo count, so this is an estimate and says so.
  const hasPhotos = Boolean(placeData.cid)
  let photoScore = 0

  if (hasPhotos && safeReviewCount >= 10) {
    photoScore = 8
  } else if (hasPhotos) {
    photoScore = 4
    actionItems.push({
      priority: 'medium',
      message: 'Look at your photos. Real ones of the front, the inside, the team and the work help people recognise you.',
    })
  } else {
    photoScore = 0
    actionItems.push({
      priority: 'high',
      message: 'Add real photos of the front, the inside, the team and the work.',
    })
  }
  publicChecks.push({
    id: 'photo_saturation',
    label: 'Photos (estimate)',
    status: 'warning',
    value: 'I can’t count these from here',
    scoreEarned: photoScore,
    maxScore: 8,
    impactMessage: 'The public data I use has no photo count, so these points are an estimate. Look at yours the way a customer would.',
  })

  // 10. Local Map Pack Visibility (10 pts)
  let visibilityCheckScore = 0
  let visibilityCheckStatus: 'passed' | 'warning' | 'failed' = 'failed'
  let visibilityCheckValue = 'Not in the first 10'
  let visibilityCheckImpact = `Searching for your name in ${targetLocation} didn’t bring you up.`

  if (foundInMapPack && mapPackPosition !== null) {
    if (mapPackPosition <= 3) {
      visibilityCheckScore = 10
      visibilityCheckStatus = 'passed'
      visibilityCheckValue = `Number ${mapPackPosition}`
      visibilityCheckImpact = `That’s when I searched for your name in ${targetLocation}. It doesn’t show where you come up when people search for what you sell.`
      actionItems.push({
        priority: 'passed',
        message: 'People who already know your name can find you. Keep your facts and photos up to date.',
      })
    } else {
      visibilityCheckScore = 5
      visibilityCheckStatus = 'warning'
      visibilityCheckValue = `Number ${mapPackPosition}`
      visibilityCheckImpact = `That’s when I searched for your name in ${targetLocation}. Other businesses came up first.`
      actionItems.push({
        priority: 'medium',
        message: `Searching for your name shows ${mapPackPosition - 1} other ${mapPackPosition === 2 ? 'business' : 'businesses'} first. Check that the name on your listing matches the one people use.`,
      })
    }
  } else {
    actionItems.push({
      priority: 'high',
      message: 'Searching for your name didn’t bring you up. Check that your listing exists and that the name and address are right.',
    })
  }
  publicChecks.push({
    id: 'map_pack_visibility',
    label: 'Found by name',
    status: visibilityCheckStatus,
    value: visibilityCheckValue,
    scoreEarned: visibilityCheckScore,
    maxScore: 10,
    impactMessage: visibilityCheckImpact,
  })

  // ── Competitor Category Benchmarking ──
  const topCompetitorCategories = competitors
    .map((c) => c.category)
    .filter((cat): cat is string => Boolean(cat && cat.length > 0))

  const isCategoryAligned =
    topCompetitorCategories.length === 0 ||
    topCompetitorCategories.some(
      (compCat) =>
        compCat.toLowerCase().includes(primaryCategory.toLowerCase()) ||
        primaryCategory.toLowerCase().includes(compCat.toLowerCase()) ||
        GBP_TAXONOMY_MAP.some(
          (c) => c.namePattern.test(compCat) && c.namePattern.test(primaryCategory),
        ),
    )

  let categoryOptimizationTip = `Your primary category is "${primaryCategory}". Ensure your secondary categories include high-intent terms: ${additionalCategories.slice(0, 3).join(', ')}.`

  if (isMismatchDetected && optimizationMessage) {
    categoryOptimizationTip = optimizationMessage
    actionItems.unshift({
      priority: 'high',
      message: optimizationMessage,
    })
  } else if (!isCategoryAligned && topCompetitorCategories.length > 0) {
    const dominantCompetitorCategory = topCompetitorCategories[0]
    categoryOptimizationTip = `The other businesses that came up in ${targetLocation} are listed as “${dominantCompetitorCategory}”. Check whether that describes you better.`
    actionItems.push({
      priority: 'high',
      message: `The other businesses that came up are listed as “${dominantCompetitorCategory}”. If that’s also true for you, add it.`,
    })
  } else {
    actionItems.push({
      priority: 'passed',
      message: `Your category, “${primaryCategory}”, is close to what others nearby use.`,
    })
  }

  const categoryBenchmark: CategoryBenchmark = {
    isCategoryAlignedWithTopCompetitors: isCategoryAligned,
    topCompetitorCategories,
    categoryOptimizationTip,
    rawGoogleCategory,
    isCategoryMismatchDetected: isMismatchDetected,
    recommendedPrimaryCategory: primaryCategory,
    recommendedSecondaryCategories: additionalCategories,
  }

  // ── Assemble 3 Pillars from the 10 Checks ──
  // Pillar 1: NAP, Operational & Media Foundation (max 40 pts)
  const foundationScore =
    (isOperational ? 8 : 0) +
    (hasValidAddress ? 8 : 0) +
    (hasPhone ? 8 : 0) +
    (hasWebsite ? 10 : 0) +
    (hasBusinessHours ? 6 : 0)

  const foundationDetails: string[] = [
    hasWebsite ? `✓ Website: ${placeData.website}` : '✗ No website on the listing',
    hasPhone ? `✓ Phone number: ${placeData.phoneNumber}` : '✗ No phone number on the listing',
    hasValidAddress ? `✓ Address: ${rawAddress}` : '✗ No address on the listing',
    '~ Opening hours: an estimate, I can’t see them from here',
    isOperational ? '✓ Your listing is live' : '✗ No live listing found',
  ]

  // Pillar 2: Reputation & Review Velocity (max 30 pts)
  const reputationScore = ratingScore + reviewVolumeScore
  const reputationDetails: string[] = [
    safeRating >= 4.0
      ? `✓ Rating: ${safeRating.toFixed(1)} out of 5 (+${ratingScore} pts)`
      : safeRating > 0
        ? `✗ Rating: ${safeRating.toFixed(1)} out of 5 (0 pts)`
        : '✗ No rating yet (0 pts)',
    safeReviewCount >= 10
      ? `✓ ${safeReviewCount} reviews (+${reviewVolumeScore} pts)`
      : safeReviewCount > 0
        ? `~ Only ${safeReviewCount} ${safeReviewCount === 1 ? 'review' : 'reviews'} (+${reviewVolumeScore} pts)`
        : '✗ No reviews yet (0 pts)',
  ]

  // Pillar 3: Category Optimization & Map Pack Prominence (max 30 pts)
  const prominenceScore = categoryScore + photoScore + visibilityCheckScore
  const prominenceDetails: string[] = [
    isMismatchDetected
      ? `~ Listed as ${rawGoogleCategory}, check that it’s right (+${categoryScore} pts)`
      : `✓ Category: ${primaryCategory} (+${categoryScore} pts)`,
    `~ Photos: an estimate, I can’t count them from here (+${photoScore} pts)`,
    foundInMapPack
      ? `✓ Searching for your name shows you at number ${mapPackPosition} (+${visibilityCheckScore} pts)`
      : '✗ Searching for your name didn’t bring you up (0 pts)',
  ]

  const pillars: AuditPillar[] = [
    { name: 'NAP & Completeness', score: foundationScore, maxScore: 40, details: foundationDetails },
    { name: 'Reputation', score: reputationScore, maxScore: 30, details: reputationDetails },
    { name: 'Map Pack Visibility', score: prominenceScore, maxScore: 30, details: prominenceDetails },
  ]

  let earnedScore = foundationScore + reputationScore + prominenceScore
  let maxPossible = 100

  // Pillar 4: Deep Check (if provided)
  if (deepCheckAnswers && deepCheckAnswers.length === 4) {
    let deepScore = 0
    const deepDetails: string[] = []

    if (deepCheckAnswers[0]) {
      deepScore += 5
      deepDetails.push('✓ You reply to every review (+5 pts)')
    } else {
      deepDetails.push('✗ Some reviews have no reply (0 pts)')
      actionItems.push({
        priority: 'high',
        message: 'Reply to every review, good and bad. People read the replies too.',
      })
    }

    if (deepCheckAnswers[1]) {
      deepScore += 5
      deepDetails.push('✓ Your services are listed (+5 pts)')
    } else {
      deepDetails.push('✗ Some services aren’t listed (0 pts)')
      actionItems.push({
        priority: 'high',
        message: 'List every service you offer, with one line about each.',
      })
    }

    if (deepCheckAnswers[2]) {
      deepScore += 5
      deepDetails.push('✓ You posted an update recently (+5 pts)')
    } else {
      deepDetails.push('✗ No update in the last 14 days (0 pts)')
      actionItems.push({
        priority: 'medium',
        message: 'Post an update on your listing: an offer, new hours or a finished job.',
      })
    }

    if (deepCheckAnswers[3]) {
      deepScore += 5
      deepDetails.push('✓ Your description is filled in (+5 pts)')
    } else {
      deepDetails.push('✗ Your description is empty (0 pts)')
      actionItems.push({
        priority: 'medium',
        message: 'Write your business description. You get 750 characters.',
      })
    }

    pillars.push({
      name: 'Deep Check Authenticity',
      score: deepScore,
      maxScore: 20,
      details: deepDetails,
    })
    earnedScore += deepScore
    maxPossible += 20
  }

  // Calculate final normalized percentage score
  const totalScore = Math.round((earnedScore / maxPossible) * 100)

  let grade: string
  if (totalScore >= 85) grade = 'A+'
  else if (totalScore >= 75) grade = 'A'
  else if (totalScore >= 65) grade = 'B+'
  else if (totalScore >= 55) grade = 'B'
  else if (totalScore >= 45) grade = 'C'
  else if (totalScore >= 30) grade = 'D'
  else grade = 'F'

  return {
    totalScore,
    grade,
    pillars,
    publicChecks,
    foundInMapPack,
    mapPackPosition,
    actionItems,
    competitors,
    primaryCategory,
    additionalCategories,
    categoryConfidenceScore,
    categoryBenchmark,
  }
}
