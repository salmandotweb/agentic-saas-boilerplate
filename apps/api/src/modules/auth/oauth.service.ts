import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { API_BASE_PATH } from "@acme/shared/constants/app"
import {
  OAUTH_PROVIDER,
  type OAuthProvider,
} from "@acme/shared/constants/enums"
import { z } from "zod"
import { OutboundHttp } from "../../common/http/outbound-http.js"
import { Problems } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import { authConfig } from "./auth.config.js"
import { AuthRepository } from "./auth.repository.js"
import { AuthService, type ClientMeta } from "./auth.service.js"
import { newOAuthChallenge, safeOAuthNext } from "./core/oauth.js"
import { hashSecret } from "./core/session-token.js"

const ENDPOINTS = {
  github: {
    authorize: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    profile: "https://api.github.com/user",
    scopes: "read:user user:email",
  },
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    profile: "https://openidconnect.googleapis.com/v1/userinfo",
    scopes: "openid email profile",
  },
} as const
const accessTokenSchema = z.object({ access_token: z.string().min(1) })
const googleProfileSchema = z.object({
  sub: z.string().min(1),
  email: z.email(),
  email_verified: z.literal(true),
  name: z.string().min(1).optional(),
  picture: z.url().optional(),
})
const githubProfileSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullable(),
  avatar_url: z.url().optional(),
})
const githubEmailsSchema = z.array(
  z.object({ email: z.email(), verified: z.boolean(), primary: z.boolean() })
)

@Injectable()
export class OAuthService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly repository: AuthRepository,
    private readonly auth: AuthService,
    private readonly http: OutboundHttp
  ) {}

  providers() {
    return OAUTH_PROVIDER.map((provider) => ({
      provider,
      available: Boolean(
        this.credentials(provider).clientId &&
        this.credentials(provider).clientSecret
      ),
      url: `${this.config.get("API_URL", { infer: true }).replace(/\/$/, "")}${API_BASE_PATH}/auth/oauth/${provider}`,
    }))
  }
  cookieName(provider: OAuthProvider) {
    return `acme_oauth_${provider}`
  }
  private credentials(provider: OAuthProvider) {
    return provider === "github"
      ? {
          clientId: this.config.get("GITHUB_CLIENT_ID", { infer: true }),
          clientSecret: this.config.get("GITHUB_CLIENT_SECRET", {
            infer: true,
          }),
        }
      : {
          clientId: this.config.get("GOOGLE_CLIENT_ID", { infer: true }),
          clientSecret: this.config.get("GOOGLE_CLIENT_SECRET", {
            infer: true,
          }),
        }
  }
  private callbackUrl(provider: OAuthProvider) {
    return `${this.config.get("API_URL", { infer: true }).replace(/\/$/, "")}${API_BASE_PATH}/auth/oauth/${provider}/callback`
  }
  async start(
    provider: OAuthProvider,
    linkUserId: string | null,
    next?: string
  ) {
    const credentials = this.credentials(provider)
    if (!credentials.clientId || !credentials.clientSecret)
      throw Problems.conflict(
        "This sign-in provider is not configured. Use email and password."
      )
    const challenge = newOAuthChallenge()
    const expiresAt = new Date(
      Date.now() + authConfig.oauthStateTtlMinutes * 60000
    )
    await this.repository.storeOAuthState({
      provider,
      stateHash: hashSecret(challenge.state),
      cookieHash: hashSecret(challenge.verifier),
      expiresAt,
      linkUserId,
      nextPath: safeOAuthNext(next),
    })
    const url = new URL(ENDPOINTS[provider].authorize)
    url.search = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: this.callbackUrl(provider),
      scope: ENDPOINTS[provider].scopes,
      response_type: "code",
      state: challenge.state,
      code_challenge: challenge.challenge,
      code_challenge_method: "S256",
    }).toString()
    return { url: url.toString(), verifier: challenge.verifier, expiresAt }
  }
  async complete(
    provider: OAuthProvider,
    input: { state: string; code?: string; error?: string },
    verifier: unknown,
    sessionSecret: unknown,
    meta: ClientMeta
  ) {
    if (typeof verifier !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(verifier))
      throw Problems.unauthenticated("This sign-in has expired. Start again.")
    const state = await this.repository.consumeOAuthState(
      hashSecret(input.state),
      hashSecret(verifier),
      provider
    )
    if (!state || input.error || !input.code)
      throw Problems.unauthenticated(
        "Sign-in was cancelled or expired. Start again."
      )
    if (state.linkUserId) {
      const session =
        typeof sessionSecret === "string"
          ? await this.auth.authenticate(sessionSecret)
          : null
      if (!session || session.user.id !== state.linkUserId)
        throw Problems.unauthenticated(
          "Sign in again before linking this account."
        )
    }
    const identity = await this.profile(provider, input.code, verifier)
    const issued = await this.auth.completeOAuth(
      identity,
      state.linkUserId,
      meta
    )
    return {
      issued,
      next: state.linkUserId
        ? "/account/security"
        : (state.nextPath ?? "/dashboard"),
    }
  }
  private async profile(
    provider: OAuthProvider,
    code: string,
    verifier: string
  ) {
    const { clientId, clientSecret } = this.credentials(provider)
    if (!clientId || !clientSecret)
      throw Problems.conflict("This sign-in provider is unavailable.")
    const response = await this.http.request(ENDPOINTS[provider].token, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: this.callbackUrl(provider),
        grant_type: "authorization_code",
      }).toString(),
    })
    const access = accessTokenSchema.parse(JSON.parse(response.body))
    const headers = {
      authorization: `Bearer ${access.access_token}`,
      accept: "application/json",
      "user-agent": "Acme",
    }
    const profile = await this.http.request(ENDPOINTS[provider].profile, {
      headers,
    })
    if (provider === "google") {
      const user = googleProfileSchema.safeParse(JSON.parse(profile.body))
      if (!user.success)
        throw Problems.forbidden(
          "Verify your provider email before signing in."
        )
      return {
        provider,
        providerUserId: user.data.sub,
        email: user.data.email.toLowerCase(),
        name: (user.data.name ?? user.data.email).slice(0, 120),
        avatarUrl: user.data.picture?.startsWith("https:")
          ? user.data.picture
          : null,
      }
    }
    const user = githubProfileSchema.parse(JSON.parse(profile.body))
    const emails = await this.http.request(
      "https://api.github.com/user/emails",
      { headers }
    )
    const verified = githubEmailsSchema
      .parse(JSON.parse(emails.body))
      .filter((email) => email.verified)
    const email = verified.find((email) => email.primary) ?? verified[0]
    if (!email)
      throw Problems.forbidden("Verify your GitHub email before signing in.")
    return {
      provider,
      providerUserId: String(user.id),
      email: email.email.toLowerCase(),
      name: (user.name || user.login).slice(0, 120),
      avatarUrl: user.avatar_url?.startsWith("https:") ? user.avatar_url : null,
    }
  }
}
