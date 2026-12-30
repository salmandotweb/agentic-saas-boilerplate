import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import type { BillingInterval } from "@acme/shared/constants/enums"
import type { z } from "zod"

import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundMethod,
  type OutboundResponse,
} from "../../common/http/outbound-http.js"
import { Problems } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import { billingConfig } from "./billing.config.js"
import {
  DodoPaymentsError,
  type DodoSubscription,
  dodoCheckoutSchema,
  dodoPortalSchema,
  dodoSubscriptionSchema,
  providerIdSchema,
} from "./dodo-payments.types.js"
import {
  type VerifiedWebhook,
  type WebhookHeaders,
  verifyDodoWebhook,
} from "./dodo-payments.webhook.js"

/** What a deployment with no `DODO_PAYMENTS_*` says to anything billing is asked. */
export function billingNotSetUp() {
  return Problems.providerUnavailable(
    "Billing isn't set up on this deployment."
  )
}

/**
 * Dodo Payments' REST API (architecture 11), through `OutboundHttp` — the
 * one way out of the process, which pins DNS to public addresses, times the
 * call out and caps its size (architecture 07 § Outbound requests); the
 * vendor's SDK makes its own requests and is not used. Every method reads
 * the five `DODO_PAYMENTS_*` variables when it is called, and answers
 * `billingNotSetUp()` without them.
 *
 * There are no retries here: a request retries the owner's click, and the
 * worker retries on the `billing` queue's ladder, reading
 * `DodoPaymentsError.retryable`.
 */
@Injectable()
export class DodoPaymentsClient {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly http: OutboundHttp
  ) {}

  /** All five are set; `env.ts` refuses to boot on some but not all. */
  configured(): boolean {
    return (
      [
        this.config.get("DODO_PAYMENTS_API_KEY", { infer: true }),
        this.config.get("DODO_PAYMENTS_WEBHOOK_SECRET", { infer: true }),
        this.config.get("DODO_PAYMENTS_API_URL", { infer: true }),
        this.config.get("DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID", {
          infer: true,
        }),
        this.config.get("DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID", { infer: true }),
      ] as (string | undefined)[]
    ).every(Boolean)
  }

  /** The Pro product sold at `interval` in this environment. */
  productFor(interval: BillingInterval): string {
    const product = this.config.get(
      interval === "month"
        ? "DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID"
        : "DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID",
      { infer: true }
    )
    if (!product || !this.configured()) throw billingNotSetUp()
    return product
  }

  /** How often a product renews, when it is one of Pro's two; else null. */
  intervalOf(productId: string): BillingInterval | null {
    if (!this.configured()) return null
    if (productId === this.productFor("month")) return "month"
    if (productId === this.productFor("year")) return "year"
    return null
  }

  /**
   * A fresh hosted checkout for one Pro subscription. `metadata` — the
   * Workspace's signed reference — goes into the session, which the provider
   * copies onto the subscription it makes, so its webhooks name the
   * Workspace; a Workspace the provider already knows keeps its customer.
   * The answer is the page to send the owner to — on the provider's own
   * domain, or refused.
   */
  async createCheckout(input: {
    interval: BillingInterval
    /** The signed Workspace reference (`WorkspaceReferences.sign`). */
    metadata: Readonly<Record<string, string>>
    customerId: string | null
    returnUrl: string
  }): Promise<{ sessionId: string; url: string }> {
    const session = await this.request(
      "POST",
      "/checkouts",
      dodoCheckoutSchema,
      {
        product_cart: [
          { product_id: this.productFor(input.interval), quantity: 1 },
        ],
        ...(input.customerId
          ? { customer: { customer_id: this.pathId(input.customerId) } }
          : {}),
        return_url: input.returnUrl,
        metadata: input.metadata,
      }
    )
    return {
      sessionId: session.session_id,
      url: this.hostedLink(session.checkout_url, "checkout"),
    }
  }

  /**
   * A customer portal session, where the owner changes the card, reads the
   * invoices, switches between monthly and yearly or cancels. Nothing is
   * emailed; the owner is sent to the link at once.
   */
  async createPortal(customerId: string, returnUrl: string): Promise<string> {
    const query = new URLSearchParams({
      return_url: returnUrl,
      send_email: "false",
    })
    const session = await this.request(
      "POST",
      `/customers/${this.pathId(customerId)}/customer-portal/session?${query}`,
      dodoPortalSchema
    )
    return this.hostedLink(session.link, "portal")
  }

  /**
   * One subscription as the provider holds it now — what the worker applies
   * for any event that names one, so an event delivered late or twice
   * applies the current state rather than the one it carried.
   */
  async retrieveSubscription(id: string): Promise<DodoSubscription> {
    return this.request(
      "GET",
      `/subscriptions/${this.pathId(id)}`,
      dodoSubscriptionSchema
    )
  }

  /** `verifyDodoWebhook` under this deployment's secret. */
  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders): VerifiedWebhook {
    const secret = this.config.get("DODO_PAYMENTS_WEBHOOK_SECRET", {
      infer: true,
    })
    if (!secret || !this.configured()) throw billingNotSetUp()
    return verifyDodoWebhook(secret, rawBody, headers)
  }

  private async request<T extends z.ZodType>(
    method: OutboundMethod,
    path: string,
    schema: T,
    body?: unknown
  ): Promise<z.output<T>> {
    const apiKey = this.config.get("DODO_PAYMENTS_API_KEY", { infer: true })
    const origin = this.config.get("DODO_PAYMENTS_API_URL", { infer: true })
    if (!apiKey || !origin || !this.configured()) throw billingNotSetUp()
    // Named without the query, which may carry a return link.
    const call = `${method} ${path.split("?")[0]}`
    let response: OutboundResponse
    try {
      response = await this.http.request(`${origin}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (error) {
      if (!(error instanceof OutboundHttpError)) throw error
      throw new DodoPaymentsError(
        error.retryable ? "unavailable" : "rejected",
        `The billing provider did not complete ${call}${error.status ? `: it answered ${error.status}` : ""}.`,
        {
          ...(error.status === undefined ? {} : { status: error.status }),
          ...(error.retryAfterMs === undefined
            ? {}
            : { retryAfterMs: error.retryAfterMs }),
          cause: error,
        }
      )
    }
    let json: unknown
    try {
      json = JSON.parse(response.body)
    } catch {
      json = undefined
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) {
      throw new DodoPaymentsError(
        "invalid_response",
        `The billing provider's answer to ${call} is not the shape billing reads.`,
        { status: response.status }
      )
    }
    return parsed.data
  }

  /** An id checked before it goes into a request path. */
  private pathId(id: string): string {
    if (!providerIdSchema.safeParse(id).success) {
      throw new DodoPaymentsError(
        "invalid_response",
        "A billing provider id is malformed."
      )
    }
    return id
  }

  /**
   * A hosted page's link, only if it is `https:` on the provider's own
   * domain with no credentials or port: the web assigns it to
   * `window.location`, and it carries a bearer capability, so it is never
   * logged or quoted either.
   */
  private hostedLink(value: string, page: "checkout" | "portal"): string {
    const domain = billingConfig.hostedPagesDomain
    try {
      const url = new URL(value)
      if (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        (url.hostname === domain || url.hostname.endsWith(`.${domain}`))
      ) {
        return url.href
      }
    } catch {
      // Refused below, without echoing it.
    }
    throw new DodoPaymentsError(
      "invalid_response",
      `The billing provider's ${page} link is not on its own domain.`
    )
  }
}
