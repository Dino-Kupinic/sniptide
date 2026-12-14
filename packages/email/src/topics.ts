export const EMAIL_TOPICS = ["update", "survey", "guide"] as const

export type EmailTopic = (typeof EMAIL_TOPICS)[number]

export function isEmailTopic(value: unknown): value is EmailTopic {
  return typeof value === "string" && (EMAIL_TOPICS as readonly string[]).includes(value)
}

export type TopicIds = Record<EmailTopic, string>

export function topicSubscriptions(ids: TopicIds | undefined, topics: readonly string[]) {
  return ids
    ? EMAIL_TOPICS.map((topic) => ({ id: ids[topic], subscribed: topics.includes(topic) }))
    : []
}
