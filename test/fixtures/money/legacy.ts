import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { migrationFiles } from "../../../money/src/server/db/migrations";
import subscriptions from "./82d5f8b-subscriptions.sql" with { type: "text" };
import identity from "./c0869d3-transaction-identity.sql" with { type: "text" };

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function legacyLedger(path: string) {
  const ledger = new Database(path);
  ledger.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE __drizzle_migrations(id INTEGER PRIMARY KEY, hash text NOT NULL, created_at numeric, name text, applied_at TEXT);
  `);
  for (const [name, sql] of Object.entries({ ...migrationFiles,
    "20261212105330_subscriptions": subscriptions,
    "20261212215638_transaction_identity": identity,
  })) {
    if (sql === identity) ledger.exec(`
      INSERT INTO accounts(id,name,type,currency,on_budget,provider,external_id) VALUES
        (1,'Current','checking','EUR',1,'enablebanking','stable'),(2,'Savings','savings','EUR',1,NULL,NULL);
      INSERT INTO settings VALUES ('defaultCategoriesAdded','1'),('locale','en');
      INSERT INTO eb_links(id,session_id,bank,country,valid_until,last_error) VALUES (1,'session','Test','FI','2099-01-01','failed');
      INSERT INTO eb_accounts(link_id,uid,identification_hash,name,identifier,currency,kind,account_id,last_synced_at,last_booked_date,bank_balance)
        VALUES (1,'sample','stable','Current','masked','EUR','CACC',1,'2026-09-10','2026-09-10',4200);
      INSERT INTO subscriptions(name,amount,currency,cadence,anchor) VALUES ('Music',500,'EUR','monthly','2026-09-01');
      INSERT INTO mcp_tokens(name,token_hash) VALUES ('Assistant','synthetic');
      INSERT INTO transactions(id,account_id,date,amount,imported_id,status,notes,transfer_id) VALUES
        (1,1,'2026-09-01',4200,'er:saved','cleared','edited',NULL),
        (2,1,'2026-09-02',-500,'er:hold','pending','',NULL),
        (3,1,'2026-09-03',-600,'pend:manual','pending','mine',NULL),
        (4,1,'2026-09-04',-700,'er:ambiguous','pending','',NULL),
        (5,1,'2026-09-05',-800,'er:out','cleared','',6),
        (6,2,'2026-09-05',800,'er:in','cleared','',5);
      INSERT INTO changes(actor,action,entity,entity_id,summary) VALUES
        ('bank-sync:Test','create','transaction',1,'Added'),('person','update','transaction',1,'Edited'),
        ('bank-sync:Test','create','transaction',2,'Added'),('person','create','transaction',3,'Added'),
        ('bank-sync:Test','create','transaction',4,'Added'),('person','delete','transaction',4,'Deleted'),
        ('bank-sync:Test','create','transaction',5,'Added'),('bank-sync:Test','create','transaction',6,'Added');
    `);
    ledger.exec(sql);
    ledger.run("INSERT INTO __drizzle_migrations(hash,name) VALUES (?,?)", [sha256(sql), name]);
  }
  ledger.close();
}
