import migration0 from "../../../drizzle/20261112125120_init/migration.sql" with { type: "text" }
import migration1 from "../../../drizzle/20261112131201_jobs/migration.sql" with { type: "text" }
import migration2 from "../../../drizzle/20261112132148_mcp_tokens/migration.sql" with { type: "text" }
import migration3 from "../../../drizzle/20261112134029_ibkr/migration.sql" with { type: "text" }
import migration4 from "../../../drizzle/20261112135414_payee_default_category/migration.sql" with { type: "text" }
import migration5 from "../../../drizzle/20261112135604_change_batches/migration.sql" with { type: "text" }
import migration6 from "../../../drizzle/20261112141028_enable_banking/migration.sql" with { type: "text" }
import migration7 from "../../../drizzle/20261112144114_stable_keys_and_deleted_imports/migration.sql" with { type: "text" }
import migration8 from "../../../drizzle/20261112154552_rules/migration.sql" with { type: "text" }
import migration9 from "../../../drizzle/20261112163935_transfer_rules/migration.sql" with { type: "text" }
import migration10 from "../../../drizzle/20261112170632_monthly_goal/migration.sql" with { type: "text" }
import migration11 from "../../../drizzle/20261212105330_subscriptions/migration.sql" with { type: "text" }
import migration12 from "../../../drizzle/20261212215638_transaction_identity/migration.sql" with { type: "text" }

export const migrationFiles = {
  "20261112125120_init": migration0,
  "20261112131201_jobs": migration1,
  "20261112132148_mcp_tokens": migration2,
  "20261112134029_ibkr": migration3,
  "20261112135414_payee_default_category": migration4,
  "20261112135604_change_batches": migration5,
  "20261112141028_enable_banking": migration6,
  "20261112144114_stable_keys_and_deleted_imports": migration7,
  "20261112154552_rules": migration8,
  "20261112163935_transfer_rules": migration9,
  "20261112170632_monthly_goal": migration10,
  "20261212105330_subscriptions": migration11,
  "20261212215638_transaction_identity": migration12,
}
