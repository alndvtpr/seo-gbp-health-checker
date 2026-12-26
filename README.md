# Google Maps health checker

Type in a business and its city. It checks 10 things on the Google Maps listing, gives a score out of 100, and drafts a plan for the next 30 days.

I built it because "it's the algorithm" doesn't help a shop owner. Often the problem is simpler: a missing category, no phone number, or very few reviews.

**[Try it free on my website](https://www.alaintapiru.com/tools/#gbp-checker)**. You don't have to give me your email.

## What it checks

| Check | Points |
| --- | ---: |
| The listing is live | 8 |
| Address | 8 |
| Phone number | 8 |
| Website link | 10 |
| Opening hours (estimate) | 6 |
| Main category | 12 |
| Star rating | 15 |
| Number of reviews | 15 |
| Photos (estimate) | 8 |
| Found by name | 10 |

On the website, the owner can also answer four questions about things nobody can see from outside, such as whether they reply to reviews. Those answers change the score.

## What it can't tell you

- The score is my own checklist. It isn't Google's.
- Opening hours and photos are estimates, because the search data I use doesn't include them. The report says so.
- "Found by name" means a search for the business name. It doesn't show where the business comes up when people search for what it sells.
- I don't know whether a higher score brings more customers.

## Run it

You need Node.js 24 or newer.

```bash
npm install
npm run example
```

The example uses a made-up cafe. It needs no keys and looks nothing up online.

To check a real business, copy `.env.example` to `.env`, add a [Serper](https://serper.dev) key, then run:

```bash
npm run check -- "Business name" "City"
```

Searches are set to the Philippines. A Gemini key is optional. Without one, or if Gemini doesn't answer, the plan comes from the built-in rules.

```bash
npm test
```

## How it works

1. `src/audit.ts` looks the business up on Google Maps through Serper.
2. `src/scoring.ts` picks the listing that matches the name and scores the 10 checks.
3. `src/categories.ts` compares the category with what the name suggests.
4. `src/website.ts` reads the title and description of the linked website. `src/readPublicSite.ts` refuses private and internal addresses, including after a redirect.
5. `src/plan.ts` asks Gemini for the plan, with rules against review tricks. If that fails, it writes the plan itself.

This is the part that does the checking. The form, the page design, the email option and the limit on how often one visitor can run it are part of my website, and aren't in this repository.

## About me

I'm Alain Dave Tapiru, an SEO specialist and web developer in the Philippines. [See my other work](https://www.alaintapiru.com/projects/) or [write to me](https://www.alaintapiru.com/contact/).

You're welcome to read the code. Please check the [license](LICENSE) before you use it.
