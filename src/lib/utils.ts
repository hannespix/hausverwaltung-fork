import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/** Namen so sortieren, wie man sie liest: Haus 2 vor Haus 10. */
export const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "de", { numeric: true });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
