import { z } from "zod"
import { COUNTRIES } from "./countries.rules.js"

/** A country field in requests: the ISO 3166-1 alpha-3 code, any case ("lka" → "LKA"). */
export const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .refine((code) => Object.hasOwn(COUNTRIES, code), "Must be an ISO 3166-1 alpha-3 country code, e.g. LKA")
