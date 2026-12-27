import { isStepKey, publicPlace, type Step, stepKey } from "../../shared/money-place";

export type { Step } from "../../shared/money-place";
/** A move Money made by itself (a filter, an entry opened). `was`: the step it moved on from. */
export type Move = Step & { step: "push" | "replace"; was?: string };

type State = { ternMoney: true; key: string; from?: Step };

export const onMoneyRoute = () => /^\/money(?:\/|$)/.test(location.pathname);

/** A place in Money as Tern's address bar shows it: /money, /money/transactions?open=12. */
export const moneyAddress = (path: string) => `/money${path === "/" ? "" : path.replace(/^\/\?/, "?")}`;

const isStep = (value: unknown): value is Step => {
  const step = value as Step | null | undefined;
  return !!step && typeof step === "object" && isStepKey(step.key) && publicPlace(step.path) === step.path;
};

export const isMove = (value: unknown): value is Move => {
  const move = value as Move;
  return isStep(value) && (move.step === "push" || move.step === "replace") && (move.was === undefined || isStepKey(move.was));
};

const state = () => history.state as Partial<State> | null;
const put = (how: "push" | "replace", { path, key }: Step, from?: Step) =>
  history[`${how}State`]({ ternMoney: true, key, ...(from && { from }) } satisfies State, "", moneyAddress(path));

/**
 * Money's places as steps in the browser's own history, like Mail's threads:
 * Back, Forward and refresh work in it. Money (its frame) keeps what an address
 * must not hold, such as a search, in memory under each step's key; `visit`
 * tells it which step is open.
 */
export const moneyNavigation = {
  /** Mail's address, when it still waits to be written: before Money's step goes on top of it. */
  flush: () => {},
  visit: (_step: Step, _was?: string) => {},
  /** Where Money is, or was when Mail or Calendar took its place; null once it has been closed. */
  at: null as Step | null,
  /** Going back to `to` because a page closed onto the one it was opened from; Money's moves wait for it. */
  closing: null as { was: string; to: Step; held: Move[] } | null,
  renamed: null as { was: string; key: string } | null,

  /** Reads the address bar's step, tidying an address someone typed. */
  read(): Step {
    const path = publicPlace((location.pathname.slice("/money".length) || "/") + location.search) ?? "/";
    const { key, from } = state() ?? {};
    this.at = { path, key: isStepKey(key) ? key : stepKey() };
    put("replace", this.at, isStep(from) ? from : undefined);
    return this.at;
  },

  /** To Money: `path`, or where it was. From elsewhere in Money, Back comes back here. */
  enter(path?: string) {
    const prior = this.at;
    const inside = onMoneyRoute();
    if (inside && prior && (path === undefined || path === prior.path)) return;
    const next = { path: path ?? prior?.path ?? "/", key: stepKey() };
    this.flush();
    put("push", next, inside && prior ? prior : undefined);
    this.at = next;
    this.visit(next, prior?.path === next.path ? prior.key : undefined);
  },

  /** To Mail or Calendar, as a step of its own. Money stays where it is, for coming back. */
  leave(to: string) {
    if (onMoneyRoute()) history.pushState(null, "", to);
  },

  /** Money moved by itself. While Mail or Calendar shows, only its place is noted. */
  moved(move: Move) {
    if (this.closing) return void this.closing.held.push(move);
    const name = (key: string) => (key === this.renamed?.was ? this.renamed.key : key);
    const key = name(move.key);
    // Back or Forward was pressed meanwhile: Money is already being told where it is
    if (!this.at || name(move.was ?? move.key) !== this.at.key) return;
    const next = { path: move.path, key };
    if (!onMoneyRoute()) return void (this.at = next);
    if (move.step === "push") put("push", next, this.at);
    else if (move.path === this.at.path) return;
    else {
      const from = state()?.from;
      if (isStep(from) && from.path === move.path) {
        this.closing = { was: this.at.key, to: from, held: [] };
        return history.back();
      }
      put("replace", next, isStep(from) ? from : undefined);
    }
    this.at = next;
  },

  /** After Back or Forward, within Money or into it. */
  popped() {
    const closing = this.closing;
    this.closing = null;
    if (!onMoneyRoute()) return;
    const at = this.read();
    if (closing?.to.key !== at.key) return this.visit(at);
    // the page closed itself: Money is there already, under the older step's name
    this.renamed = { was: closing.was, key: at.key };
    this.visit(at, closing.was);
    closing.held.forEach((move) => this.moved(move));
  },

  /** Money is closed for good (signed out, unlinked): nothing of where it was stays. `to`: Mail's address instead. */
  forget(to?: string) {
    this.at = this.closing = this.renamed = null;
    if (!onMoneyRoute()) return;
    if (to !== undefined) return history.replaceState(null, "", to);
    this.at = { path: "/", key: stepKey() };
    put("replace", this.at);
  },
};
