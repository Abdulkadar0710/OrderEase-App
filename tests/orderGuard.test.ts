import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../app/db.server", () => ({
  default: {
    serviceSettings: { findFirst: vi.fn() },
    orderEditTimeLimit: { findUnique: vi.fn() },
  },
}));

vi.mock("../app/utils/editLimitHelper.server", () => ({
  checkOrderEditLimit: vi.fn(),
}));

vi.mock("../app/utils/planHelper.server", () => ({
  getMerchantPlan: vi.fn(),
  getMonthlyQuotaStatus: vi.fn(),
  normalizeShop: (s: string) => s.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase(),
}));

import db from "../app/db.server";
import { checkOrderEditLimit } from "../app/utils/editLimitHelper.server";
import { getMerchantPlan, getMonthlyQuotaStatus } from "../app/utils/planHelper.server";
import {
  getOrderFulfillmentState,
  validateOrderEditable,
} from "../app/utils/orderGuard.server";

describe("getOrderFulfillmentState", () => {
  it("allows unfulfilled and on-hold orders with no active fulfillments", () => {
    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "UNFULFILLED",
        fulfillments: [],
      }),
    ).toEqual({ isDelivered: false, isFulfilled: false });

    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "ON_HOLD",
        fulfillments: [
          { id: "f1", status: "CANCELLED", displayStatus: "CANCELED", deliveredAt: null },
        ],
      }),
    ).toEqual({ isDelivered: false, isFulfilled: false });
  });

  it("detects fulfilled orders via displayFulfillmentStatus or active fulfillment", () => {
    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "FULFILLED",
        fulfillments: [
          { id: "f1", status: "SUCCESS", displayStatus: "FULFILLED", deliveredAt: null },
        ],
      }),
    ).toEqual({ isDelivered: false, isFulfilled: true });

    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "PARTIALLY_FULFILLED",
        fulfillments: [],
      }),
    ).toEqual({ isDelivered: false, isFulfilled: true });

    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "UNFULFILLED",
        fulfillments: [
          { id: "f1", status: "SUCCESS", displayStatus: "IN_TRANSIT", deliveredAt: null },
        ],
      }),
    ).toEqual({ isDelivered: false, isFulfilled: true });
  });

  it("detects delivered orders via displayStatus DELIVERED or deliveredAt timestamp", () => {
    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "FULFILLED",
        fulfillments: [
          { id: "f1", status: "SUCCESS", displayStatus: "DELIVERED", deliveredAt: null },
        ],
      }),
    ).toEqual({ isDelivered: true, isFulfilled: true });

    expect(
      getOrderFulfillmentState({
        displayFulfillmentStatus: "UNFULFILLED",
        fulfillments: [
          {
            id: "f1",
            status: "SUCCESS",
            displayStatus: "FULFILLED",
            deliveredAt: "2026-12-04T10:00:00Z",
          },
        ],
      }),
    ).toEqual({ isDelivered: true, isFulfilled: true });
  });
});

describe("validateOrderEditable for cancel-order", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getMerchantPlan).mockResolvedValue({
      id: "pro",
      allowedServices: ["cancel-order"],
    } as any);
    vi.mocked(getMonthlyQuotaStatus).mockResolvedValue({ isExceeded: false } as any);
    vi.mocked(db.serviceSettings.findFirst).mockResolvedValue({ id: "cancel-order" } as any);
    vi.mocked(db.orderEditTimeLimit.findUnique).mockResolvedValue(null);
    vi.mocked(checkOrderEditLimit).mockResolvedValue({ isLimitReached: false } as any);
  });

  function createMockAdmin(orderPayload: Record<string, unknown>) {
    return {
      graphql: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: { order: orderPayload } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    };
  }

  it("blocks cancellation when order is fulfilled", async () => {
    const admin = createMockAdmin({
      id: "gid://shopify/Order/101",
      createdAt: new Date().toISOString(),
      cancelledAt: null,
      displayFulfillmentStatus: "FULFILLED",
      displayFinancialStatus: "PAID",
      fulfillments: [{ id: "f1", status: "SUCCESS", displayStatus: "FULFILLED", deliveredAt: null }],
      customer: { id: "gid://shopify/Customer/55" },
    });

    const res = await validateOrderEditable({
      admin,
      shop: "test-shop.myshopify.com",
      orderId: "gid://shopify/Order/101",
      customerAccountId: "gid://shopify/Customer/55",
      requiredServiceId: "cancel-order",
    });

    expect(res).toEqual({
      allowed: false,
      status: 422,
      reasonCode: "FULFILLED",
      message: "This order has already been fulfilled and cannot be cancelled.",
    });
  });

  it("blocks cancellation when order is delivered", async () => {
    const admin = createMockAdmin({
      id: "gid://shopify/Order/102",
      createdAt: new Date().toISOString(),
      cancelledAt: null,
      displayFulfillmentStatus: "FULFILLED",
      displayFinancialStatus: "PAID",
      fulfillments: [
        {
          id: "f2",
          status: "SUCCESS",
          displayStatus: "DELIVERED",
          deliveredAt: "2026-12-04T12:00:00Z",
        },
      ],
      customer: { id: "gid://shopify/Customer/55" },
    });

    const res = await validateOrderEditable({
      admin,
      shop: "test-shop.myshopify.com",
      orderId: "gid://shopify/Order/102",
      customerAccountId: "gid://shopify/Customer/55",
      requiredServiceId: "cancel-order",
    });

    expect(res).toEqual({
      allowed: false,
      status: 422,
      reasonCode: "DELIVERED",
      message: "This order has already been delivered and cannot be cancelled.",
    });
  });

  it("allows cancellation when order is unfulfilled", async () => {
    const admin = createMockAdmin({
      id: "gid://shopify/Order/103",
      createdAt: new Date().toISOString(),
      cancelledAt: null,
      displayFulfillmentStatus: "UNFULFILLED",
      displayFinancialStatus: "PAID",
      fulfillments: [],
      customer: { id: "gid://shopify/Customer/55" },
    });

    const res = await validateOrderEditable({
      admin,
      shop: "test-shop.myshopify.com",
      orderId: "gid://shopify/Order/103",
      customerAccountId: "gid://shopify/Customer/55",
      requiredServiceId: "cancel-order",
    });

    expect(res.allowed).toBe(true);
  });
});
