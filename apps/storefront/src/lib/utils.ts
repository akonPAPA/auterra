// Merge layout classes while preserving shadcn's variant-based semantic styling.
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
/** Resolve conditional and overlapping Tailwind classes into one deterministic class string. */
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
