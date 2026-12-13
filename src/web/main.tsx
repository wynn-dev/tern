import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { App } from "./app";
import { TooltipProvider } from "./components/ui/tooltip";
import { syncStoreWithUrl, useStore } from "./lib/store";
import "./styles.css";

const qc = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1 }, mutations: { retry: 0 } },
});

// An existing Undo or Saved toast can outlive the transition into another reply.
// Move it clear of both the message toolbar and the calendar's Insert action.
function Notifications() {
  const writing = useStore((s) => !!s.compose && !s.composeMinimized);
  return (
    <Toaster
      position={writing ? "top-right" : "bottom-center"}
      offset={writing ? { top: 64, right: 16 } : 24}
      toastOptions={{ className: "!font-sans !text-[13px] !rounded-lg !border-border !bg-popover !text-popover-foreground !shadow-lg" }}
    />
  );
}

syncStoreWithUrl();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        {/* prefers-reduced-motion turns motion's movement off too, as styles.css does for the CSS */}
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
        <Notifications />
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
