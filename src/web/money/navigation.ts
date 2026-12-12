export const onMoneyRoute = () => /^\/money(?:\/|$)/.test(location.pathname);

export const moneyNavigation = {
  flush: () => {},
  enter() {
    if (onMoneyRoute()) return;
    this.flush();
    history.pushState({ ternMoney: true }, "", "/money");
  },
  canonicalize() {
    history.replaceState(history.state?.ternMoney === true ? { ternMoney: true } : null, "", "/money");
  },
  exit(returnTo: string, back = false) {
    if (!onMoneyRoute()) return;
    if (back && history.state?.ternMoney === true) history.back();
    else history.replaceState(null, "", returnTo);
  },
};
