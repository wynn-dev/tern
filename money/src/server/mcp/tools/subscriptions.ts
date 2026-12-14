import { z } from "zod"
import {
  createSubscription,
  dismissSubscription,
  getSubscriptions,
  updateSubscription,
} from "../../data"
import { defineTool } from "../tool"
import { zDate, zId } from "./common"
import { cadences } from "@/shared/subscriptions"

const plan = z.object({
  name: z.string(),
  amount: z
    .number()
    .int()
    .positive()
    .describe("One charge in positive minor units"),
  currency: z.string().describe("ISO 4217"),
  cadence: z.enum(cadences),
  anchor: zDate.describe(
    "Original renewal date (YYYY-MM-DD), not the rolling projection"
  ),
})

export const getSubscriptionsTool = defineTool({
  name: "get_subscriptions",
  title: "Read subscriptions and possible recurring bills",
  description:
    "Tracked and stopped plans, next renewals, matching charges and unconfirmed suggestions. Only active plans count in totals. Keep currencies separate when converted is null (no usable rate). Ask before tracking a suggestion: repeating charges can also be rent or other bills.",
  input: {},
  kind: "read",
  run: () => getSubscriptions(),
})

export const createSubscriptionTool = defineTool({
  name: "create_subscription",
  title: "Track a subscription in florin",
  description:
    "Only after the person confirms the plan. For a suggestion, include its key from get_subscriptions and the reviewed details; omit the key for a manual entry. Local forecast only: never signs up, pays or creates transactions.",
  input: {
    ...plan.shape,
    suggestionKey: z.string().optional(),
    confirmed: z.literal(true).describe("The person wants this plan tracked"),
  },
  kind: "write",
  run: ({ confirmed, ...input }, { actor }) =>
    createSubscription(actor(), input),
})

export const updateSubscriptionTool = defineTool({
  name: "update_subscription",
  title: "Edit, stop or restore local tracking",
  description:
    "Change only the fields supplied. active: false stops tracking, true restores it. This never changes or cancels a subscription with the provider or alters transactions.",
  input: { id: zId, ...plan.partial().shape, active: z.boolean().optional() },
  kind: "write",
  idempotent: true,
  run: ({ id, ...patch }, { actor }) => updateSubscription(actor(), id, patch),
})

export const dismissSubscriptionSuggestion = defineTool({
  name: "dismiss_subscription_suggestion",
  title: "Dismiss or restore a subscription suggestion",
  description:
    "Use the exact key from get_subscriptions. dismissed: true hides this suggestion; false undoes that dismissal with the same key. Does not stop any tracked plan.",
  input: { key: z.string(), dismissed: z.boolean() },
  kind: "write",
  run: ({ key, dismissed }, { actor }) => {
    dismissSubscription(actor(), key, dismissed)
    return { key, dismissed }
  },
})
