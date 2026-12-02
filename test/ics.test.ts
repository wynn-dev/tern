import { expect, test } from "bun:test";
import { parseIcs } from "../src/server/ics";

const cal = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR", ""].join("\r\n");

test("a Google invite: UTC times, folded lines, escapes, guests and their answers", () => {
  const e = parseIcs(cal(
    "METHOD:REQUEST", "BEGIN:VEVENT",
    "DTSTART:20270111T090000Z", "DTEND:20270111T100000Z",
    'ORGANIZER;CN="Natarajan, Priya":mailto:Priya@Northwind.io', "UID:abc123@google.com",
    "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Priya;X-NUM-GUESTS=0:mailto:priya@northwind.io",
    "ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=TENTATIVE;CN=me@example.com:mailto:me@example.com",
    "DESCRIPTION:Agenda:\\n1. Index\\; shards\\n2. Costs, roughly",
    "SUMMARY:Search infra plan", " ning", "LOCATION:Room 4.2\\, Amsterdam", "SEQUENCE:2",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "TRIGGER:-P0DT0H10M0S", "END:VALARM",
    "END:VEVENT",
  ))!;
  expect(e).toMatchObject({
    method: "REQUEST", uid: "abc123@google.com", sequence: 2, summary: "Search infra planning", location: "Room 4.2, Amsterdam",
    description: "Agenda:\n1. Index; shards\n2. Costs, roughly",
    start: Date.UTC(2027, 0, 11, 9), end: Date.UTC(2027, 0, 11, 10), all_day: false,
    organizer: { name: "Natarajan, Priya", email: "priya@northwind.io" },
  });
  expect(e.attendees).toEqual([
    { name: "Priya", email: "priya@northwind.io", response: "accepted" },
    { name: "me@example.com", email: "me@example.com", response: "tentative", optional: true },
  ]);
});

test("Outlook's Windows time zone names and an IANA TZID land on the right instant", () => {
  const outlook = parseIcs(cal("BEGIN:VEVENT", "UID:x", 'DTSTART;TZID="W. Europe Standard Time":20270701T140000', 'DTEND;TZID="W. Europe Standard Time":20270701T150000', "END:VEVENT"))!;
  expect(outlook.start).toBe(Date.UTC(2027, 6, 1, 12)); // CEST is UTC+2
  const ny = parseIcs(cal("BEGIN:VEVENT", "UID:y", "DTSTART;TZID=America/New_York:20270115T090000", "DURATION:PT1H30M", "END:VEVENT"))!;
  expect([ny.start, ny.end]).toEqual([Date.UTC(2027, 0, 15, 14), Date.UTC(2027, 0, 15, 15, 30)]);
});

test("a zone nobody knows falls back to its VTIMEZONE's standard offset", () => {
  const e = parseIcs(cal(
    "BEGIN:VTIMEZONE", "TZID:Custom Zone", "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD", "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:z", "DTSTART;TZID=Custom Zone:20270115T090000", "DTEND;TZID=Custom Zone:20270115T100000", "END:VEVENT",
  ))!;
  expect(e.start).toBe(Date.UTC(2027, 0, 15, 8));
});

test("all-day events keep their dates, a day long without an end", () => {
  const e = parseIcs(cal("BEGIN:VEVENT", "UID:d", "DTSTART;VALUE=DATE:20271205", "SUMMARY:Sinterklaas", "END:VEVENT"))!;
  expect(e).toMatchObject({ all_day: true, start_date: "2027-12-05", end_date: "2027-12-06" });
});

test("a series with a changed instance reads as the series; a cancel says so; nothing to read is null", () => {
  const e = parseIcs(cal(
    "METHOD:CANCEL",
    "BEGIN:VEVENT", "UID:s", "RECURRENCE-ID:20270118T090000Z", "DTSTART:20270118T100000Z", "DTEND:20270118T110000Z", "SUMMARY:Moved one", "END:VEVENT",
    "BEGIN:VEVENT", "UID:s", "DTSTART:20270111T090000Z", "DTEND:20270111T100000Z", "RRULE:FREQ=WEEKLY;BYDAY=MO", "SUMMARY:Weekly", "END:VEVENT",
  ))!;
  expect(e).toMatchObject({ summary: "Weekly", rrule: "FREQ=WEEKLY;BYDAY=MO", method: "CANCEL", status: "CANCELLED" });
  expect(parseIcs("hello")).toBeNull();
  expect(parseIcs(cal("BEGIN:VEVENT", "UID:n", "SUMMARY:No time", "END:VEVENT"))).toBeNull();
});
