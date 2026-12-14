ALTER TABLE `transactions` ADD `history_after` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`history_after` integer DEFAULT 0 NOT NULL,
	`legacy_hold_origin` text,
	`status_before_match` text,
	`pending_bank_date` text,
	`pending_bank_amount` integer,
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
WITH recorded AS MATERIALIZED (
  SELECT entity_id, min(id) FILTER (WHERE action = 'create') AS first_create,
    max(id) FILTER (WHERE action = 'create') AS last_create,
    min(actor = 'bank-sync' OR actor GLOB 'bank-sync:*') FILTER (WHERE action = 'create') AS bank_created,
    max(id) FILTER (WHERE action = 'delete') AS last_delete
  FROM changes
  WHERE entity = 'transaction' AND action IN ('create', 'delete') AND entity_id IS NOT NULL
  GROUP BY entity_id
), bank_updates AS (
  SELECT id FROM changes
  WHERE entity = 'transaction' AND action = 'update' AND entity_id IS NULL
    AND (actor = 'bank-sync' OR actor GLOB 'bank-sync:*')
), bank_matches AS (
  SELECT max(id) AS last_match FROM bank_updates
), operations AS (
  SELECT id, action, entity, entity_id, detail,
    entity = 'account' AND actor <> 'ibkr' AND summary GLOB 'Added * account *'
      AND instr(summary, ' with ') = 0 AS no_opening,
    CASE WHEN entity = 'transaction' AND action = 'create' THEN entity_id - 1
         WHEN entity = 'account' AND actor = 'ibkr' THEN 0 END AS prior_max,
    CASE WHEN entity = 'account' AND (action = 'create' OR (action = 'update' AND actor = 'ibkr')) THEN 0
         WHEN entity = 'transaction' AND action IN ('create', 'update') THEN entity_id END AS source
  FROM changes
  WHERE entity IN ('account', 'transaction') AND related_id IS NULL
), allocations AS (
  SELECT *, count(prior_max) OVER (ORDER BY id) AS epoch,
    (action = 'create' AND NOT no_opening) OR (action = 'update' AND source IS NOT NULL
      AND (entity = 'account' OR detail IS NULL OR lower(detail) LIKE '%made a transfer to %')) AS can_insert
  FROM operations
), events AS (
  SELECT id, action, entity, entity_id, last_match, can_insert, prior_max,
    (SELECT count(*) FROM accounts)
      - count(*) FILTER (WHERE entity = 'account' AND action = 'create') OVER later
      + count(*) FILTER (WHERE entity = 'account' AND action = 'delete') OVER later AS account_count,
    min(id) FILTER (WHERE prior_max IS NOT NULL) OVER later AS next_checkpoint,
    count(*) FILTER (WHERE can_insert) OVER (
      PARTITION BY epoch ORDER BY id ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS later_inserts,
    max(id) FILTER (WHERE action = 'delete' AND (entity = 'account' OR entity_id IS NULL))
      OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prior_drop,
    max(id) FILTER (WHERE action = 'delete' AND (entity = 'account' OR entity_id IS NULL))
      OVER later AS later_drop,
    min(source) OVER later AS later_source,
    min(source) FILTER (WHERE id < last_match) OVER later AS matched_source
  FROM allocations CROSS JOIN bank_matches
  WINDOW later AS (ORDER BY id ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING)
), leg_edits AS MATERIALIZED (
  SELECT entity_id AS leg,
    max(id) FILTER (WHERE action = 'delete' OR (action = 'update' AND (detail IS NULL OR lower(detail) LIKE '%no longer a transfer%'))) AS released,
    max(id) FILTER (WHERE action = 'update' AND (detail IS NULL OR lower(detail) LIKE '%moved to %')) AS direct_move,
    max(id) FILTER (WHERE action = 'create' OR related_id IS NOT NULL OR detail IS NULL
      OR lower(detail) LIKE '%made a transfer to %') AS paired
  FROM changes WHERE entity = 'transaction' AND entity_id IS NOT NULL AND action IN ('create', 'update', 'delete')
  GROUP BY entity_id
), silent_sources AS MATERIALIZED (
  SELECT id, entity, entity_id, prior_drop, later_drop, action, released, paired, direct_move, account_count,
    CASE WHEN entity = 'account' AND prior_max = 0 THEN 0 ELSE
      coalesce((SELECT prior_max FROM operations WHERE id = events.next_checkpoint),
        (SELECT max(id) FROM transactions)) - later_inserts END AS minimum_id
  FROM events
  LEFT JOIN leg_edits ON leg = entity_id AND entity = 'transaction'
  WHERE id < last_match AND can_insert
), account_starts AS (
  SELECT entity_id, max(id) AS created FROM changes
  WHERE entity = 'account' AND action = 'create' GROUP BY entity_id
), imported_at_release AS (
  SELECT original.id FROM transactions original JOIN leg_edits leg ON leg.leg = original.id
  LEFT JOIN account_starts destination ON destination.entity_id = original.account_id
  WHERE leg.released IS NOT NULL AND original.imported_id IS NOT NULL AND (
    (original.imported_id NOT GLOB 'er:*' AND original.imported_id NOT GLOB 'h:*'
      AND original.imported_id NOT GLOB 'pend:*' AND original.imported_id NOT GLOB 'eb:*')
    OR EXISTS (
      SELECT 1 FROM silent_sources prior
      WHERE prior.id < (SELECT max(id) FROM bank_updates WHERE id < leg.released)
        AND prior.minimum_id <= original.id
        AND (prior.entity = 'account' OR (prior.account_count >= 2 AND prior.entity_id < original.id
          AND (prior.action = 'update' OR prior.entity_id = original.id - 1)))
        AND ((prior.id >= coalesce(destination.created, 0)
            AND (prior.entity = 'transaction' OR prior.entity_id = original.account_id))
          OR leg.direct_move > max(prior.id, coalesce(destination.created, 0)) OR EXISTS (
            SELECT 1 FROM changes link JOIN events redirect ON redirect.id > link.id
              AND redirect.id > coalesce(destination.created, 0)
              AND redirect.entity = 'transaction' AND redirect.action = 'update' AND redirect.can_insert
            LEFT JOIN leg_edits other ON other.leg = redirect.entity_id
            WHERE link.entity = 'transaction' AND (
              (link.id = prior.id AND redirect.entity_id = prior.entity_id)
              OR (link.id > prior.id AND link.entity_id = original.id AND link.action = 'update'
                AND (link.related_id = redirect.entity_id OR (link.related_id IS NULL AND redirect.entity_id > original.id
                  AND (link.detail IS NULL OR lower(link.detail) LIKE '%made a transfer to %')))))
              AND NOT EXISTS (SELECT 1 FROM changes unlink WHERE unlink.entity = 'transaction'
                AND unlink.entity_id IN (original.id, redirect.entity_id) AND unlink.id > link.id AND unlink.id < redirect.id
                AND (unlink.action = 'delete' OR unlink.detail GLOB 'No longer a transfer*'
                  OR unlink.detail GLOB 'Category cleared, no longer a transfer*'))
              AND (original.transfer_id = redirect.entity_id OR redirect.later_drop IS NOT NULL
                OR leg.released > redirect.id OR other.released > redirect.id)))
    ))
), losses AS MATERIALIZED (
  SELECT id, later_source, matched_source, CASE WHEN action = 'delete' THEN 0 ELSE entity_id END AS survivor,
    CASE WHEN entity = 'transaction' THEN entity_id END AS source_id
  FROM events WHERE later_source IS NOT NULL AND
    (action = 'delete' OR (entity = 'transaction' AND action = 'update' AND entity_id IS NOT NULL))
), thresholds AS (
  SELECT max(survivor, later_source) + 1 AS first_id, id AS loss, 0 AS pending_loss FROM losses
  UNION ALL SELECT max(survivor, matched_source) + 1, 0, id FROM losses WHERE matched_source IS NOT NULL
  UNION ALL SELECT id, 0, 0 FROM transactions
), bounds AS (
  SELECT first_id, max(max(loss)) OVER (ORDER BY first_id) AS cutoff,
    max(max(pending_loss)) OVER (ORDER BY first_id) AS pending_cutoff
  FROM thresholds GROUP BY first_id
), logged_bound AS (
  SELECT coalesce(max(losses.id), 0) AS cutoff,
    coalesce(max(losses.id) FILTER (WHERE source_id IS NULL), 0) AS unattributed_delete
  FROM losses
  LEFT JOIN recorded ON recorded.entity_id = source_id AND first_create < losses.id
  WHERE first_create IS NULL
)
INSERT INTO `__new_transactions`(`id`, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`, `legacy_hold_origin`, `history_after`)
SELECT t.id, `account_id`, `date`, `amount`, `payee_id`, `category_id`, `notes`, `status`, `transfer_id`, `imported_id`, `imported_payee`, `booked_date`, `created_at`,
  CASE WHEN t.status = 'pending' AND (t.imported_id GLOB 'pend:*' OR t.imported_id GLOB 'er:*') THEN
    CASE WHEN last_create IS NULL OR last_delete > last_create OR EXISTS (
        SELECT 1 FROM changes WHERE entity = 'account' AND entity_id = t.account_id
          AND action = 'delete' AND id > last_create) THEN 'unknown'
      WHEN NOT EXISTS (SELECT 1 FROM changes WHERE id = last_create
        AND (actor = 'bank-sync' OR actor GLOB 'bank-sync:*')) THEN 'manual'
      WHEN EXISTS (
        SELECT 1 FROM silent_sources s
        LEFT JOIN transactions original ON original.id = s.entity_id
        LEFT JOIN leg_edits partner ON partner.leg = original.transfer_id
        WHERE s.id > last_create AND t.id >= s.minimum_id
          AND (NOT bank_created OR s.prior_drop > last_create)
          AND (t.id = 1 OR s.later_drop IS NOT NULL OR EXISTS (SELECT 1 FROM transactions WHERE id = t.id - 1)
            OR EXISTS (
              SELECT 1 FROM leg_edits loss
              LEFT JOIN recorded editor ON editor.entity_id = loss.leg
              LEFT JOIN recorded predecessor ON predecessor.entity_id = t.id - 1
              WHERE loss.released > s.id AND (predecessor.last_delete > s.id OR
                (loss.leg <> t.id - 1 AND (editor.first_create IS NULL OR editor.first_create > loss.released
                  OR predecessor.first_create IS NULL OR predecessor.first_create > loss.released)
                  AND (predecessor.bank_created IS NOT 1 OR EXISTS (
                    SELECT 1 FROM silent_sources prior
                    WHERE prior.id < s.id AND prior.id > predecessor.last_create AND prior.minimum_id <= t.id - 1
                      AND (prior.prior_drop > predecessor.last_create OR prior.id > predecessor.last_delete)
                      AND (prior.entity = 'account' OR prior.entity_id < t.id - 1)
                  ))))
            ))
          AND ((s.entity = 'account' AND (s.entity_id = t.account_id OR current.direct_move > s.id OR EXISTS (
            SELECT 1 FROM changes link JOIN events redirect ON redirect.id > link.id
              AND redirect.entity = 'transaction' AND redirect.action = 'update' AND redirect.can_insert
              AND (redirect.entity_id = link.related_id OR (link.related_id IS NULL AND redirect.entity_id > t.id))
            LEFT JOIN leg_edits other ON other.leg = redirect.entity_id
            WHERE link.entity = 'transaction' AND link.entity_id = t.id AND link.id > s.id AND link.action = 'update'
              AND (link.related_id IS NOT NULL OR lower(link.detail) LIKE '%made a transfer to %')
              AND (t.transfer_id = redirect.entity_id OR redirect.later_drop IS NOT NULL
                OR current.released > redirect.id OR other.released > redirect.id)
          )))
          OR (s.entity = 'transaction' AND s.entity_id < t.id AND (s.action = 'update' OR s.entity_id = t.id - 1)
            AND (original.account_id IS NOT t.account_id OR s.direct_move > s.id OR current.direct_move > s.id OR EXISTS (
              SELECT 1 FROM changes link JOIN events redirect ON redirect.id > link.id
                AND redirect.entity = 'transaction' AND redirect.action = 'update' AND redirect.can_insert
                AND redirect.entity_id NOT IN (t.id, s.entity_id)
                AND (redirect.entity_id = link.related_id OR (link.related_id IS NULL AND redirect.entity_id > link.entity_id))
              WHERE link.entity = 'transaction' AND link.entity_id IN (t.id, s.entity_id) AND link.id > s.id
                AND link.action = 'update' AND (link.related_id IS NOT NULL OR lower(link.detail) LIKE '%made a transfer to %')
            ))
            AND (original.transfer_id IS NULL OR original.transfer_id = t.id OR s.paired > s.id OR partner.paired > s.id)
            AND (t.transfer_id = s.entity_id OR s.later_drop IS NOT NULL OR current.released > s.id
              OR (s.released > s.id AND (original.id IS NULL
                OR EXISTS (SELECT 1 FROM imported_at_release WHERE id = s.entity_id)
                OR EXISTS (SELECT 1 FROM recorded WHERE entity_id = s.entity_id AND first_create < s.released)
                OR EXISTS (SELECT 1 FROM bank_updates WHERE id > s.id AND id < s.released))))))
      ) THEN 'unknown' ELSE 'bank' END
  END,
  CASE WHEN last_create IS NULL THEN bounds.cutoff
    WHEN t.status = 'pending' AND (t.imported_id GLOB 'pend:*' OR t.imported_id GLOB 'er:*')
      AND last_create > max(bounds.pending_cutoff, coalesce(last_delete, 0))
      AND NOT EXISTS (SELECT 1 FROM changes WHERE entity = 'account' AND entity_id = t.account_id
        AND action = 'delete' AND id > last_create) THEN last_create - 1
    WHEN bank_created AND t.imported_id IS NOT NULL
      AND last_create > max(unattributed_delete, coalesce(last_delete, 0)) THEN last_create - 1
    ELSE max(last_create - 1, min(bounds.cutoff, max(logged_bound.cutoff, coalesce(last_delete, 0)))) END
FROM transactions t JOIN bounds ON first_id = t.id
LEFT JOIN recorded ON entity_id = t.id LEFT JOIN leg_edits current ON current.leg = t.id CROSS JOIN logged_bound;--> statement-breakpoint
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
