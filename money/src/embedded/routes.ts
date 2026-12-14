// Florin's standalone build generates src/routeTree.gen.ts from every file
// route, its own sign-in and server routes included. Money inside Tern has
// only the pages below, under the root and layout in ./main, so this declares
// just those for the embedded typecheck (tsconfig.embedded.json). Keep it in
// step with `pages` in ./main.
import type { app, embeddedRouter } from "./main"
import type { Route as Page0 } from "@/routes/_app/index"
import type { Route as Page1 } from "@/routes/_app/activity"
import type { Route as Page2 } from "@/routes/_app/settings"
import type { Route as Page3 } from "@/routes/_app/subscriptions"
import type { Route as Page4 } from "@/routes/_app/transactions"
import type { Route as Page5 } from "@/routes/_app/accounts/index"
import type { Route as Page6 } from "@/routes/_app/accounts/$id"
import type { Route as Page7 } from "@/routes/_app/budget/index"
import type { Route as Page8 } from "@/routes/_app/budget/$month"
import type { Route as Page9 } from "@/routes/_app/reports/index"
import type { Route as Page10 } from "@/routes/_app/reports/$report"

declare module "@tanstack/react-router" {
  interface FileRoutesByPath {
    "/_app/": {
      id: "/_app/"
      path: "/"
      fullPath: "/"
      preLoaderRoute: typeof Page0
      parentRoute: typeof app
    }
    "/_app/activity": {
      id: "/_app/activity"
      path: "/activity"
      fullPath: "/activity"
      preLoaderRoute: typeof Page1
      parentRoute: typeof app
    }
    "/_app/settings": {
      id: "/_app/settings"
      path: "/settings"
      fullPath: "/settings"
      preLoaderRoute: typeof Page2
      parentRoute: typeof app
    }
    "/_app/subscriptions": {
      id: "/_app/subscriptions"
      path: "/subscriptions"
      fullPath: "/subscriptions"
      preLoaderRoute: typeof Page3
      parentRoute: typeof app
    }
    "/_app/transactions": {
      id: "/_app/transactions"
      path: "/transactions"
      fullPath: "/transactions"
      preLoaderRoute: typeof Page4
      parentRoute: typeof app
    }
    "/_app/accounts/": {
      id: "/_app/accounts/"
      path: "/accounts"
      fullPath: "/accounts"
      preLoaderRoute: typeof Page5
      parentRoute: typeof app
    }
    "/_app/accounts/$id": {
      id: "/_app/accounts/$id"
      path: "/accounts/$id"
      fullPath: "/accounts/$id"
      preLoaderRoute: typeof Page6
      parentRoute: typeof app
    }
    "/_app/budget/": {
      id: "/_app/budget/"
      path: "/budget"
      fullPath: "/budget"
      preLoaderRoute: typeof Page7
      parentRoute: typeof app
    }
    "/_app/budget/$month": {
      id: "/_app/budget/$month"
      path: "/budget/$month"
      fullPath: "/budget/$month"
      preLoaderRoute: typeof Page8
      parentRoute: typeof app
    }
    "/_app/reports/": {
      id: "/_app/reports/"
      path: "/reports"
      fullPath: "/reports"
      preLoaderRoute: typeof Page9
      parentRoute: typeof app
    }
    "/_app/reports/$report": {
      id: "/_app/reports/$report"
      path: "/reports/$report"
      fullPath: "/reports/$report"
      preLoaderRoute: typeof Page10
      parentRoute: typeof app
    }
  }
  interface Register {
    router: ReturnType<typeof embeddedRouter>
  }
}
