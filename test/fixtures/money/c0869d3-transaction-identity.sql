ALTER TABLE `transactions` ADD `history_after` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`history_after` integer DEFAULT 0 NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`payee_id` integer,
	`category_id` integer,
	`notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'cleared' NOT NULL,
	`transfer_id` integer,
	`imported_id` text,
	`imported_payee` text,
	`booked_date` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	CONSTRAINT `fk_transactions_account_id_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_transactions_payee_id_payees_id_fk` FOREIGN KEY (`payee_id`) REFERENCES `payees`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_transactions_category_id_categories_id_fk` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL,
	CONSTRAINT "transaction_id_safe" CHECK("id" <= 9007199254740991)
);
--> statement-breakpoint
WITH possible_loss AS MATERIALIZED (
  SELECT max(id) AS boundary, CASE WHEN action = 'update' THEN entity_id END AS survivor
  FROM changes
  WHERE (action = 'delete' AND entity IN ('account', 'transaction'))
     OR (entity = 'transaction' AND action = 'update' AND related_id IS NULL)
  GROUP BY survivor ORDER BY boundary DESC LIMIT 2
), possible_insert AS MATERIALIZED (
  SELECT max(id) AS boundary, CASE WHEN entity = 'transaction' THEN entity_id END AS source
  FROM changes
  WHERE entity IN ('account', 'transaction') AND action IN ('create', 'update') AND related_id IS NULL
  GROUP BY source ORDER BY boundary DESC LIMIT 2
)
INSERT INTO `__new_transactions`(`id`, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`, `history_after`)
SELECT `id`, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`,
  max(
    coalesce((SELECT max(id) - 1 FROM changes WHERE entity = 'transaction' AND entity_id = t.id AND action = 'create'), 0),
    min(
      coalesce((SELECT max(boundary) FROM possible_loss WHERE survivor IS NOT t.id), 0),
      coalesce((SELECT max(boundary) FROM possible_insert WHERE source IS NOT t.id), 0)
    )
  )
FROM transactions t;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
UPDATE sqlite_sequence SET seq = min(9007199254740991, max(
  seq,
  coalesce((SELECT max(entity_id) FROM changes WHERE entity = 'transaction'), 0),
  coalesce((SELECT max(related_id) FROM changes WHERE entity = 'transaction'), 0),
  coalesce((SELECT max(transfer_id) FROM transactions), 0)
) + 281474976710656) WHERE name = 'transactions' AND (seq > 0 OR EXISTS (SELECT 1 FROM changes));--> statement-breakpoint
CREATE INDEX `transactions_account_date` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_category` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_account_imported` ON `transactions` (`account_id`,`imported_id`);
