import { winbackEmail } from "@/lib/email/content"
import { EmailLayout } from "@/lib/email/layout"

type Props = Parameters<typeof winbackEmail>[0]

export default function WinbackQuestion(props: Props) {
  return <EmailLayout content={winbackEmail(props)} />
}

WinbackQuestion.PreviewProps = {
  to: "dana@example.com",
  // The logo loads from a running app (bun dev).
  appUrl: "http://localhost:3000",
  docsUrl: "https://docs.sniptide.com",
  message: { step: "question" },
  replies: true,
  settingsUrl: "https://sniptide.com/settings?tab=notifications",
  unsubscribeUrl: "https://sniptide.com/api/notifications/unsubscribe?token=preview",
  operator: { name: "Example GmbH", address: "Ring 1\n1010 Wien\nAustria" },
} satisfies Props
