import { expect, type Page, test } from '@playwright/test'

const STAND_IN = 'http://127.0.0.1:47331'

type Seen = {
  saved: Array<Record<string, unknown> & { _id: string; _type: string }>
  emails: Array<{ to: string[]; subject: string; html: string; text: string }>
  keys: string[]
}
const seen = async (): Promise<Seen> => (await fetch(`${STAND_IN}/seen`)).json()

// Made-up details that would be easy to spot in the wrong place
const PATIENT = { first: 'Testina', last: 'Samplesworth', email: 'testina@example.com' }
const PROBLEM = 'Swelling in my left ankle'

test.beforeEach(async ({ page }) => {
  await fetch(`${STAND_IN}/reset`, { method: 'POST' })
  // The browser stays on this computer too (maps and other embeds don't load)
  await page.route(
    (url) => url.hostname !== 'localhost',
    (route) => route.abort(),
  )
})

test.afterEach(async () => {
  // The real keys were never used
  for (const key of (await seen()).keys) expect(key).toBe('Bearer stand-in')
})

const solveChallenge = async (page: Page) => {
  // Not check(): the box only stays ticked once the browser has solved the challenge
  await page.locator('altcha-widget input[type="checkbox"]').click()
  // How long solving takes is random, and slower on GitHub's machines
  await expect(page.locator('altcha-widget input[name="altcha"]')).not.toHaveValue('', {
    timeout: 30_000,
  })
}

/** Someone who gets the newsletter writes in. Their record may be updated, but not that. */
const expectStillSubscribed = async () => {
  const { saved } = await seen()
  expect(saved[0]).toMatchObject({ _id: 'private.subscriber', firstName: PATIENT.first })
  expect(saved[0]).not.toHaveProperty('isSubscribed')
}
const startAsSubscriber = () =>
  fetch(`${STAND_IN}/reset?subscriber=${PATIENT.email}`, { method: 'POST' })

const expectNothingSent = async () => {
  const { saved, emails } = await seen()
  expect(saved).toEqual([])
  expect(emails).toEqual([])
}

/** One thank-you to the visitor, and one alert to the clinic with nothing about them in it */
const expectEmails = (emails: Seen['emails']) => {
  expect(emails).toHaveLength(2)
  const thankYou = emails.find(({ to }) => to.includes(PATIENT.email))
  const alert = emails.find(({ to }) => !to.includes(PATIENT.email))
  expect(thankYou?.html).toContain(PATIENT.first)
  expect(alert?.html).toContain('/admin/#/structure/forms')
  for (const detail of [...Object.values(PATIENT), PROBLEM]) {
    expect(JSON.stringify(alert)).not.toContain(detail)
  }
}

test.describe('contact form', () => {
  const fillIn = async (page: Page) => {
    await page.goto('/contact/')
    await page.locator('#first-name').fill(PATIENT.first)
    await page.locator('#last-name').fill(PATIENT.last)
    await page.locator('#email-address').fill(PATIENT.email)
    await page.locator('#message').fill(PROBLEM)
    await solveChallenge(page)
  }
  const submit = (page: Page) => page.getByRole('button', { name: 'Submit' }).click()

  test('sends the message', async ({ page }) => {
    await fillIn(page)
    await submit(page)
    await expect(page.locator('#form-message-text')).toContainText('Thank you for your message')

    const { saved, emails } = await seen()
    expect(saved.map(({ _type }) => _type)).toEqual(['user', 'contactForm'])
    expect(saved[0]).toMatchObject({
      firstName: PATIENT.first,
      lastName: PATIENT.last,
      email: PATIENT.email,
    })
    expect(saved[1]).toMatchObject({ messageBody: PROBLEM })
    // Sanity hides "private." documents from the public
    for (const { _id } of saved) expect(_id).toMatch(/^private\./)
    expectEmails(emails)
  })

  test('points to what is missing', async ({ page }) => {
    await fillIn(page)
    await page.locator('#email-address').clear()
    await submit(page)
    await expect(page.locator('#email-address')).toBeFocused()
    await expectNothingSent()
  })

  test('keeps a newsletter subscriber subscribed', async ({ page }) => {
    await startAsSubscriber()
    await fillIn(page)
    await submit(page)
    await expect(page.locator('#form-message-text')).toContainText('Thank you for your message')
    await expectStillSubscribed()
  })

  test("says so when the message can't be saved", async ({ page }) => {
    await fetch(`${STAND_IN}/reset?sanity=down`, { method: 'POST' })
    await fillIn(page)
    await submit(page)
    await expect(page.locator('#form-message-text')).toContainText('An error occurred')
    await expect(page.locator('#message')).toHaveValue(PROBLEM)
    await expectNothingSent()
  })
})

test.describe('intake form', () => {
  const fillIn = async (page: Page) => {
    await page.goto('/intake-form/')
    const fields = {
      'first-name': PATIENT.first,
      'last-name': PATIENT.last,
      'phone-day': '608-555-0100',
      email: PATIENT.email,
      'date-of-birth': '1980-01-31',
      'street-address': '1 Sample Street',
      city: 'Madison',
      state: 'WI',
      'zip-code': '53704',
      'emergency-contact-name': 'Samuel Samplesworth',
      'emergency-contact-phone': '608-555-0101',
      'emergency-contact-physician': 'Dr. Sample',
      'reason-for-seeking-mld-medical-description': PROBLEM,
    }
    for (const [name, value] of Object.entries(fields)) {
      await page.locator(`[name="${name}"]`).fill(value)
    }
    await page.locator('#country').selectOption({ index: 1 })
    await page.locator('#reason-for-seeking-mld-medical').check()
    await page.locator('#treatment-consent').check()
    await page.locator('#cancellation-policy-consent').check()
    await solveChallenge(page)
  }
  const submit = (page: Page) => page.getByRole('button', { name: 'Submit Intake Form' }).click()

  test('sends the form', async ({ page }) => {
    await fillIn(page)
    await submit(page)
    await expect(page.locator('#form-message-text')).toContainText('Thank you for submitting')

    const { saved, emails } = await seen()
    expect(saved.map(({ _type }) => _type)).toEqual(['user', 'intakeForm'])
    expect(saved[1]).toMatchObject({
      personalInfo: { firstName: PATIENT.first, dateOfBirth: '1980-01-31' },
      emergencyContact: { name: 'Samuel Samplesworth' },
      reasonForSeeking: { purpose: 'medical', problemDescription: PROBLEM },
      consent: { treatmentConsent: true, cancellationPolicyConsent: true },
    })
    for (const { _id } of saved) expect(_id).toMatch(/^private\./)
    expectEmails(emails)
  })

  test('keeps a newsletter subscriber subscribed', async ({ page }) => {
    await startAsSubscriber()
    await fillIn(page)
    await submit(page)
    await expect(page.locator('#form-message-text')).toContainText('Thank you for submitting')
    await expectStillSubscribed()
  })

  test('needs the cancellation policy accepted', async ({ page }) => {
    await fillIn(page)
    await page.locator('#cancellation-policy-consent').uncheck()
    await submit(page)
    await expect(page.locator('#cancellation-policy-consent')).toBeFocused()
    await expectNothingSent()
  })
})
