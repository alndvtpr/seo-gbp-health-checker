import { ApiError, FinishReason, GoogleGenAI } from '@google/genai'
import type {
  ActionItem,
  AuditPlan,
  AuditPillar,
  Competitor,
  ReviewTemplates,
  WebsiteSeo,
} from './types.ts'

export function generateOptimizedBusinessDescription(
  businessName: string,
  targetLocation: string,
  category?: string,
  _secondaryCategories?: string[],
): string {
  const niche = category || 'local business'
  // Leaves gaps for the owner to fill, because the listing doesn't say which services they really offer.
  return `${businessName} is a ${niche.toLowerCase()} in ${targetLocation}. We offer [your main services]. We’re open [your days and hours], and you can [book online, call us or walk in]. People come to us because [one true thing you’re known for].`
}

export function generateReviewResponseTemplates(
  businessName: string,
  targetLocation: string,
): ReviewTemplates {
  return {
    positive: `Hi [Customer Name], thank you for visiting ${businessName} and sharing your feedback. [Mention one thing they told you.] We appreciate your support in ${targetLocation} and hope to see you again.`,
    constructive: `Hi [Customer Name], thank you for sharing your honest feedback about your experience with ${businessName}. We’re sorry about [what they told you], and we want to look into it properly. Please contact us at [phone or email] so we can put it right.`,
  }
}

export function generateHighIntentKeywords(
  businessName: string,
  targetLocation: string,
  category?: string,
  additionalCategories?: string[],
): string[] {
  const cat = category?.toLowerCase() || 'local services'
  const sub1 = additionalCategories?.[0]?.toLowerCase() || `${cat} near me`
  const sub2 = additionalCategories?.[1]?.toLowerCase() || cat

  return [
    `${businessName} ${targetLocation}`,
    `${cat} in ${targetLocation}`,
    `${sub1} in ${targetLocation}`,
    `${businessName} hours and reviews`,
    `${cat} near me`,
    `${targetLocation} ${sub2} contact`,
  ]
}

export function generateLocalSeoActionPlan(
  businessName: string,
  targetLocation: string,
  totalScore: number,
  grade: string,
  pillars: AuditPillar[],
  actionItems: ActionItem[],
  competitors?: Competitor[],
  websiteSeo?: WebsiteSeo,
  deepCheckAnswers?: boolean[],
): string {
  const failedItems = actionItems.filter((a) => a.priority !== 'passed')
  const needs = (word: string) => failedItems.some((i) => i.message.toLowerCase().includes(word))

  let plan = `### A 30-day plan for ${businessName}\n\n`
  if (totalScore >= 75) {
    plan += `You scored ${totalScore} out of 100, so the basics are there. This month is about keeping your facts the same everywhere and getting a steady flow of honest reviews.\n\n`
  } else if (totalScore >= 50) {
    plan += `You scored ${totalScore} out of 100. People can find you, but some details are missing. Fill those in first.\n\n`
  } else {
    plan += `You scored ${totalScore} out of 100. The listing is missing things people need before they'll call or visit. Week 1 matters most.\n\n`
  }

  plan += `#### Week 1: Get the facts right\n`
  if (needs('website')) {
    plan += `- **Add your website.** Link to the page a new customer should see first.\n`
  }
  if (needs('phone')) {
    plan += `- **Add your phone number.** Use the same one that's on your website.\n`
  }
  if (needs('category') || needs('details')) {
    plan += `- **Check your category.** Pick the one that says what you mainly do. Add two or three others only if they're true.\n`
  }
  if (needs('photo')) {
    plan += `- **Add 10 to 15 real photos.** The front of the building, the inside, the team and the work. Skip stock photos.\n`
  }
  if (deepCheckAnswers && !deepCheckAnswers[3]) {
    plan += `- **Write your description.** You get 750 characters. Say what you do, where in ${targetLocation}, and for whom.\n`
  }
  plan += `- **Check your hours.** Weekly hours and holidays. A wrong closing time costs you a customer at the door.\n\n`

  plan += `#### Week 2: Ask for reviews, and answer them\n`
  if (deepCheckAnswers && !deepCheckAnswers[0]) {
    plan += `- **Reply to the reviews you already have.** Good and bad. Mention something from each one, so it doesn't read like a copy.\n`
  }
  plan += `- **Ask every customer the same way.** Send them all the same review link. Don't offer anything for a review, and don't ask only the happy ones. Google doesn't allow either.\n`
  if (competitors && competitors.length > 0) {
    const topComp = competitors[0]
    plan += `- **For comparison:** ${topComp.name} has ${topComp.reviews || 0} reviews${topComp.rating ? ` and ${topComp.rating} out of 5` : ''}. A few honest ones every month beats a sudden burst.\n`
  }
  plan += `\n`

  plan += `#### Week 3: Say what you sell\n`
  if (deepCheckAnswers && !deepCheckAnswers[1]) {
    plan += `- **List your services or products.** One line on each, with a starting price if you have one.\n`
  }
  plan += `- **Post an update.** An offer, a change of hours or a finished job. Make sure it matches your website.\n`
  plan += `- **Answer the questions people always ask, on your website.** Parking, prices, booking, opening hours. Google Maps and AI tools can only repeat what they can find.\n\n`

  plan += `#### Week 4: Make everything match\n`
  if (websiteSeo && websiteSeo.status === 'success') {
    if (
      !websiteSeo.title ||
      !websiteSeo.title.toLowerCase().includes(targetLocation.toLowerCase())
    ) {
      plan += `- **Fix your website's title.** It should say what you do and that you're in ${targetLocation}.\n`
    }
    if (!websiteSeo.metaDescription) {
      plan += `- **Write the short text under your title on Google.** One or two sentences: what you do, where, and what to do next.\n`
    }
  }
  plan += `- **Claim your place on Apple Maps and Bing too.** Use the same name, address and phone number, written the same way.\n`
  plan += `- **Ask your web person about LocalBusiness data.** It's a small label in the code that tells search engines your name, address and hours. It has to match what's on the page.\n\n`

  plan += `> After you change something, open your listing and your website and look. Then give it about four weeks before you judge it.\n`

  return plan
}

export interface AiRecommendationsParams {
  businessName: string
  targetLocation: string
  totalScore: number
  grade: string
  primaryCategory?: string
  actionItems: ActionItem[]
  competitors?: Competitor[]
  deepCheckAnswers?: boolean[]
  websiteSeo?: WebsiteSeo
  pillars: AuditPillar[]
}

const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] as const
const PLAN_TIMEOUT_MS = 15_000

async function draftPlan(apiKey: string, prompt: string): Promise<string | undefined> {
  const deadline = performance.now() + PLAN_TIMEOUT_MS
  let ai: GoogleGenAI | undefined

  for (const [index, model] of GEMINI_MODELS.entries()) {
    const remaining = deadline - performance.now()
    if (remaining <= 0) break
    // Reserve half the budget for a second attempt if the first one stalls.
    const timeout = index === 0 ? Math.min(remaining, PLAN_TIMEOUT_MS / 2) : remaining
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      ai ??= new GoogleGenAI({ apiKey })
      const result = await Promise.race([
        ai.models.generateContent({
          model,
          contents: prompt,
          config: { abortSignal: controller.signal, maxOutputTokens: 8192 },
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort()
            reject(new DOMException('Timeout', 'TimeoutError'))
          }, timeout)
        }),
      ])

      const finish = result.candidates?.[0]?.finishReason
      if (finish === FinishReason.STOP && result.text?.trim()) return result.text
      const reason = finish === FinishReason.MAX_TOKENS ? 'output limit' : 'incomplete response'
      console.warn({ model, status: 200, reason })
      break
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0
      const timedOut =
        status === 408 ||
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'TimeoutError')
      console.warn({ model, status, reason: timedOut ? 'timeout' : 'request failed' })
      if (!timedOut && status !== 404 && status !== 429 && !(status >= 500 && status < 600)) break
    } finally {
      clearTimeout(timer)
    }
  }
}

export async function generateAiRecommendations(
  params: AiRecommendationsParams,
): Promise<AuditPlan> {
  const {
    businessName,
    targetLocation,
    totalScore,
    grade,
    primaryCategory,
    actionItems,
    competitors,
    deepCheckAnswers,
    websiteSeo,
    pillars,
  } = params

  if (process.env.GEMINI_API_KEY) {
    const prompt = `You are a grounded, policy-compliant Local SEO consultant.
The user just audited their Google Business Profile for "${businessName}" in "${targetLocation}".
Their automated audit score is ${totalScore}/100 (Grade: ${grade}).
Their detected primary category is "${primaryCategory}".

Here are the specific action items from our audit:
${actionItems.map((a) => `- [${a.priority.toUpperCase()}] ${a.message}`).join('\n')}

${competitors && competitors.length > 0 ? `Top Competitors:\n${competitors.map((c) => `- #${c.position} ${c.name} (${c.rating || 0}/5, ${c.reviews || 0} reviews, Category: ${c.category || 'Local Business'})`).join('\n')}` : ''}

${deepCheckAnswers ? `Deep Check Answers:\n- Responds to reviews: ${deepCheckAnswers[0] ? 'Yes' : 'No'}\n- Services descriptions: ${deepCheckAnswers[1] ? 'Yes' : 'No'}\n- Recent Google Post: ${deepCheckAnswers[2] ? 'Yes' : 'No'}\n- Description filled: ${deepCheckAnswers[3] ? 'Yes' : 'No'}` : ''}

Strict compliance rules you MUST follow:
- NEVER recommend review gating (only asking happy customers), review incentives, staff review quotas, or asking specifically for 5-star reviews (Google April 2026 review policy).
- NEVER recommend seeding Google Business Profile Q&A (retired for Gemini Ask Maps); instead recommend answer-first FAQs on the website.
- NEVER recommend EXIF photo geotagging or keyword-stuffed copy-paste review reply templates.
- Mention Apple Business (the manager for Apple Maps, called Apple Business Connect until April 2026) and Bing Places alongside Google Business Profile.
- Write for a business owner who has never heard of SEO. Short sentences, everyday words. Never write NAP, citations, entity, schema, trust signals or optimization; say what to do instead.
- Zero hype clichés ("unlock", "dominate", "skyrocket"), no emojis and no em-dashes.

Write a practical 30-day action plan in Markdown with these headings: "#### Week 1: Get the facts right", "#### Week 2: Ask for reviews, and answer them", "#### Week 3: Say what you sell", "#### Week 4: Make everything match". Start with "### A 30-day plan for ${businessName}" and nothing before it. Use bullet points that open with a short bold instruction.`

    const aiRecommendations = await draftPlan(process.env.GEMINI_API_KEY, prompt)
    if (aiRecommendations) return { aiRecommendations, planSource: 'gemini' }
  }

  return {
    planSource: 'built-in',
    aiRecommendations: generateLocalSeoActionPlan(
      businessName,
      targetLocation,
      totalScore,
      grade,
      pillars,
      actionItems,
      competitors,
      websiteSeo,
      deepCheckAnswers,
    ),
  }
}
