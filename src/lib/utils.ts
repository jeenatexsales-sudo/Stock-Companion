import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const moneyFormatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

export function formatMoney(n: number): string {
  return moneyFormatter.format(n);
}

const dateTimeFormatterIST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** Formats an ISO timestamp as IST, 12-hour clock, e.g. "25 Jul 2026, 2:45 PM". */
export function formatDateTimeIST(iso: string): string {
  return dateTimeFormatterIST.format(new Date(iso)).replace(" at ", ", ");
}

const timeFormatterIST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** Formats an ISO timestamp as just the IST time, e.g. "2:45 PM". */
export function formatTimeIST(iso: string): string {
  return timeFormatterIST.format(new Date(iso));
}

export function indiaDate(at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(at);
}
