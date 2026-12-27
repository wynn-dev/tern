import { expect, test } from "bun:test";
import { publicPlace } from "../src/shared/money-place";

test("an address keeps the page and its filters, and drops anything typed or unknown", () => {
  const same = ["/", "/transactions?open=12", "/transactions?categoryId=4&from=2026-01-01&to=2026-02-01", "/accounts/12?open=9", "/budget/2026-03?over=true",
    "/reports/spending?range=6m&accounts=[1,2]", "/settings?section=rules", "/subscriptions?s=new"];
  for (const place of same) expect(publicPlace(place)).toBe(place);
  expect(publicPlace("/transactions?search=dr+visser&open=12")).toBe("/transactions?open=12");
  expect(publicPlace("/transactions?memo=private&open=12&open=13")).toBe("/transactions?open=12");
  expect(publicPlace("/transactions?open=<b>")).toBe("/transactions");
  expect(publicPlace("/transactions/")).toBe("/transactions");
  const register = encodeURIComponent(JSON.stringify({ search: "dr visser", categoryId: 4 }));
  expect(new URLSearchParams(publicPlace(`/accounts/2?register=${register}`)!.split("?")[1]).get("register")).toBe('{"categoryId":4}');
  expect(publicPlace("/accounts/2?register=visser")).toBe("/accounts/2");
});

test("only Money's own pages are places", () => {
  for (const place of ["", "transactions", "//example.org", "/accounts/0", "/accounts/1/2", "/api/money/status", "/mail", "/budget/next", "/transactions?a=1?b=2", "/transactions#x", 4, null, undefined]) {
    expect(publicPlace(place)).toBeNull();
  }
});
