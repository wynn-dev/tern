// Type-only imports from Money's shared contracts (zero runtime imports outside mobile/).
export type {
  Account,
  AccountType,
  Actor,
  BudgetCategory,
  BudgetGroup,
  BudgetMonth,
  Category,
  CategoryGroup,
  MonthGoal,
  Settings,
  Transaction,
  TransactionFilter,
  TransactionPage,
  TransactionScope,
} from "../../../../money/src/shared/types";

export type { Attention, AttentionAction, AttentionItem } from "../../../../money/src/shared/attention";
export type { BudgetCategoryDetail } from "../../../../money/src/shared/budget";
export type {
  AccountGroup,
  CashFlowMonth,
  CashFlowReport,
  Conversion,
  IncomeExpenseMonth,
  IncomeExpenseReport,
  MonthSpending,
  NetWorthAccount,
  NetWorthDay,
  NetWorthReport,
  ReportBase,
  ReportQuery,
  SpendingByDay,
  SpendingCategory,
  SpendingGroup,
  SpendingReport,
} from "../../../../money/src/shared/reports";
export type {
  Cadence,
  NewSubscription,
  Subscription,
  SubscriptionInput,
  SubscriptionPatch,
  SubscriptionSuggestion,
  SubscriptionTotal,
  Subscriptions,
} from "../../../../money/src/shared/subscriptions";
export type {
  ActivityEntry,
  ActivityFilter,
  ActivityKind,
  ActivityPage,
  HistoryLine,
} from "../../../../money/src/shared/activity";

export const CADENCES = ["weekly", "monthly", "quarterly", "yearly"] as const;
export const ACTIVITY_KINDS = ["transactions", "budget", "accounts", "categories", "settings"] as const;

export type HomeConcept = "a" | "b" | "c";
