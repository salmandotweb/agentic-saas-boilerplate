import { z } from "zod"
import { OAUTH_PROVIDER } from "../constants/enums.js"
import { ID_PREFIXES } from "../types/ids.js"
import { idSchema, nameSchema, timestampSchema } from "./common.js"

import {
  SERVICE_TOKEN_EXPIRY_DAYS,
  SERVICE_TOKEN_SCOPE,
} from "../constants/service-tokens.js"
export {
  SERVICE_TOKEN_SCOPE,
  SERVICE_TOKEN_EXPIRY_DAYS,
  type ServiceTokenScope,
} from "../constants/service-tokens.js"

export const createServiceTokenSchema = z.strictObject({
  name: nameSchema,
  scopes: z
    .array(z.enum(SERVICE_TOKEN_SCOPE))
    .min(1, "Choose at least one permission.")
    .max(SERVICE_TOKEN_SCOPE.length)
    .refine(
      (values) => new Set(values).size === values.length,
      "Choose each permission once."
    ),
  expires_in_days: z.literal(
    [...SERVICE_TOKEN_EXPIRY_DAYS],
    "Choose how long the token lasts."
  ),
})
export type CreateServiceToken = z.infer<typeof createServiceTokenSchema>

export const serviceTokenSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.serviceToken),
  name: nameSchema,
  scopes: z.array(z.enum(SERVICE_TOKEN_SCOPE)),
  created_at: timestampSchema,
  expires_at: timestampSchema,
  revoked_at: timestampSchema.nullable(),
  last_used_at: timestampSchema.nullable(),
})
export type ServiceToken = z.infer<typeof serviceTokenSchema>
export type CreatedServiceToken = ServiceToken & { token: string }

export const oauthStartSchema = z.strictObject({
  intent: z.enum(["sign_in", "link"]).default("sign_in"),
  next: z.string().max(2048).optional(),
})
export const oauthCallbackSchema = z.strictObject({
  state: z.string().min(32).max(256),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().max(256).optional(),
  error_description: z.string().max(1024).optional(),
  scope: z.string().max(2048).optional(),
  authuser: z.string().max(64).optional(),
  prompt: z.string().max(64).optional(),
})
export const linkedIdentitySchema = z.strictObject({
  id: idSchema(ID_PREFIXES.identity),
  provider: z.enum(OAUTH_PROVIDER),
  email: z.string().nullable(),
  created_at: timestampSchema,
  can_unlink: z.boolean(),
})
export type LinkedIdentity = z.infer<typeof linkedIdentitySchema>
export type OAuthProviderAvailability = {
  provider: (typeof OAUTH_PROVIDER)[number]
  available: boolean
  url: string
}
