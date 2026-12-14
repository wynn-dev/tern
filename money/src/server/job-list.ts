// Every background job florin runs, one line each (see src/server/jobs.ts).
import { registerJob } from "./jobs"
import { ECB_EVERY_MS, ECB_JOB, refreshRates } from "./ecb"
import { IBKR_EVERY_MS, IBKR_JOB, scheduledIbkrPull } from "./ibkr/sync"
import { SYNC_CHECK_MS, SYNC_JOB, syncDueLinks } from "./enablebanking/sync"
import { UPDATE_EVERY_MS, UPDATE_JOB, scheduledUpdate } from "./update"
import {
  SNAPTRADE_EVERY_MS,
  SNAPTRADE_JOB,
  syncSnapTrade,
} from "./snaptrade/sync"

registerJob({ name: ECB_JOB, everyMs: ECB_EVERY_MS, run: () => refreshRates() })
registerJob({
  name: IBKR_JOB,
  everyMs: IBKR_EVERY_MS,
  run: () => scheduledIbkrPull(),
})
registerJob({
  name: SYNC_JOB,
  everyMs: SYNC_CHECK_MS,
  run: () => syncDueLinks(),
})
registerJob({
  name: SNAPTRADE_JOB,
  everyMs: SNAPTRADE_EVERY_MS,
  run: () => syncSnapTrade(),
})
registerJob({
  name: UPDATE_JOB,
  everyMs: UPDATE_EVERY_MS,
  run: () => scheduledUpdate(),
})
