import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMoney } from "../native";
import { ActivityScreen } from "./Activity";
import { BudgetScreen } from "./Budget";
import { HomeScreen } from "./Home";
import { ReportScreen } from "./Reports";
import { SubscriptionsScreen } from "./Subscriptions";
import {
  setInsightsLocale,
  setInsightsTimeZone,
} from "./format";
import { parseInsightsRoute } from "./routes";

export function Insights() {
  const { path, settings } = useMoney();

  // Keep Intl locale & effective timezone synchronized with Money settings.
  setInsightsLocale(settings.locale || "en-GB");
  setInsightsTimeZone(
    settings.effectiveTimeZone || settings.timeZone || undefined,
  );

  // Session-scoped Activity expansion state: survives Back from pushed screens,
  // clears automatically when Money remounts on access change or logout.
  const [expandedEntries, setExpandedEntries] = useState<Set<number>>(
    () => new Set(),
  );
  const [expandedRuns, setExpandedRuns] = useState<Set<number>>(
    () => new Set(),
  );
  const [activityRefreshToken, setActivityRefreshToken] = useState(0);

  const route = useMemo(() => parseInsightsRoute(path), [path]);
  const mountedOnce = useRef(false);

  // Fires both when switching routes to Activity AND when React <Activity>
  // transitions from "hidden" back to "visible" on Back from pushed screens.
  useEffect(() => {
    if (mountedOnce.current && route.kind === "activity") {
      setActivityRefreshToken((n) => n + 1);
    }
    mountedOnce.current = true;
  }, [route.kind]);

  const toggleEntry = useCallback((id: number) => {
    setExpandedEntries((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleRun = useCallback((id: number) => {
    setExpandedRuns((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  switch (route.kind) {
    case "home":
      return (
        <HomeScreen
          concept={route.concept ?? "a"}
          through={route.through}
        />
      );
    case "budget":
      return <BudgetScreen month={route.month} search={route.search} />;
    case "reports":
      return <ReportScreen reportId={route.report} search={route.search} />;
    case "subscriptions":
      return <SubscriptionsScreen initialOpen={route.open} />;
    case "activity":
      return (
        <ActivityScreen
          search={route.search}
          expandedEntries={expandedEntries}
          onToggleEntry={toggleEntry}
          expandedRuns={expandedRuns}
          onToggleRun={toggleRun}
          refreshToken={activityRefreshToken}
        />
      );
  }
}
