// The kinds of email a subscriber can choose between. Each is a Resend topic: the app records
// which ones an account turned on, and the admin app sends each kind to its topic, so a broadcast
// reaches only the people who want that kind. Resend's unsubscribe page lists the same topics.
export const EMAIL_TOPICS = ["update", "survey", "guide"] as const

export type EmailTopic = (typeof EMAIL_TOPICS)[number]

export function isEmailTopic(value: unknown): value is EmailTopic {
  return typeof value === "string" && (EMAIL_TOPICS as readonly string[]).includes(value)
}

// The Resend topic id of each kind, from RESEND_TOPIC_UPDATES, RESEND_TOPIC_SURVEYS and
// RESEND_TOPIC_GUIDES.
export type TopicIds = Record<EmailTopic, string>

// The Resend topic choices for a set of kinds: the chosen kinds opted in and the rest opted out.
// Without configured topics there are none, and the segment alone decides who gets email.
export function topicSubscriptions(ids: TopicIds | undefined, topics: readonly string[]) {
  return ids
    ? EMAIL_TOPICS.map((topic) => ({ id: ids[topic], subscribed: topics.includes(topic) }))
    : []
}
