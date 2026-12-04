import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import { trackOrderEdit } from "../utils/analyticsHelper.server";
import { validateOrderEditable } from "../utils/orderGuard.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const { cors } = await authenticate.public.customerAccount(request);
  return cors(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

export async function action({ request }: ActionFunctionArgs) {
  const { sessionToken, cors } = await authenticate.public.customerAccount(request);

  if (request.method === "OPTIONS") {
    return cors(
      new Response(null, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  }

  const storeDomain = sessionToken.dest.replace(/^https?:\/\//, "");
  const { admin } = await unauthenticated.admin(storeDomain);

  const body = await request.json();
  const { orderId, reason, source } = body || {};

  if (!orderId) {
    return cors(
      Response.json(
        { userErrors: [{ message: "Missing orderId." }] },
        { status: 400 },
      ),
    );
  }

  // Centralized security guard (Ownership, Cancellation, Fulfillment, Time Limit, Max Edits)
  const guard = await validateOrderEditable({
    admin,
    shop: storeDomain,
    orderId,
    customerAccountId: sessionToken.sub,
    requiredServiceId: "cancel-order",
  });

  if (!guard.allowed) {
    return cors(
      Response.json(
        { userErrors: [{ message: guard.message }], reasonCode: guard.reasonCode ?? null },
        { status: guard.status },
      ),
    );
  }

  try {
    const VALID_CANCEL_REASONS = new Set([
      "CUSTOMER",
      "DECLINED",
      "FRAUD",
      "INVENTORY",
      "OTHER",
      "STAFF",
    ]);

    const sanitizedReason =
      typeof reason === "string" && VALID_CANCEL_REASONS.has(reason.trim().toUpperCase())
        ? reason.trim().toUpperCase()
        : "CUSTOMER";

    // Only attempt an automated payment refund if the order has paid funds captured
    const financialStatus = guard.order.displayFinancialStatus;
    const isPaid = financialStatus === "PAID" || financialStatus === "PARTIALLY_PAID";

    const cancelResponse = await admin.graphql(
      `#graphql
      mutation OrderCancel($orderId: ID!, $reason: OrderCancelReason!, $restock: Boolean!, $refundMethod: OrderCancelRefundMethodInput) {
        orderCancel(orderId: $orderId, reason: $reason, notifyCustomer: true, restock: $restock, refundMethod: $refundMethod) {
          job { id }
          orderCancelUserErrors { field message }
        }
      }`,
      { 
        variables: { 
          orderId,
          reason: sanitizedReason,
          restock: true,
          refundMethod: isPaid ? { originalPaymentMethodsRefund: true } : null,
        } 
      },
    );

    const cancelJson = await cancelResponse.json();
    const errors = cancelJson.data?.orderCancel?.orderCancelUserErrors ?? [];
    if (errors.length) {
      return cors(Response.json({ userErrors: errors }, { status: 422 }));
    }

    // Track order edit and feature usage
    await trackOrderEdit({
      shop: storeDomain,
      orderId,
      featureId: "cancel-order",
      source,
    });

    return cors(Response.json({ success: true, userErrors: [] }));
  } catch (err: unknown) {
    console.error("[order-cancel] Unexpected error:", err);
    return cors(Response.json({ userErrors: [{ message: err instanceof Error ? err.message : "Internal error" }] }, { status: 500 }));
  }
}

