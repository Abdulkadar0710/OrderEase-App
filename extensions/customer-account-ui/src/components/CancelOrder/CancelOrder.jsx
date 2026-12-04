import { useState, useEffect, useRef } from 'preact/hooks';
import { cancelOrder, getOrderDetails, getOrderFulfillmentStatusFlags } from '../../utils/api';
import { useOrderEdit } from '../../context/OrderEditContext.jsx';

/**
 * Component to display order cancellation action with confirmation modal.
 */
export function CancelOrder({
  isCancelled: propIsCancelled,
  isFulfilled: propIsFulfilled,
  isDelivered: propIsDelivered,
  order: propOrder,
  orderId: propOrderId,
}) {
  const shopifyOrder = typeof shopify !== 'undefined' ? shopify.order?.value : null;
  const targetId = propOrderId || shopifyOrder?.id || propOrder?.id;

  const {
    isCancelled: contextIsCancelled,
    setIsCancelled,
    isFulfilled: contextIsFulfilled,
    setIsFulfilled,
    isDelivered: contextIsDelivered,
    setIsDelivered,
    notifyUpdateSuccess,
    setIsUpdating,
  } = useOrderEdit();

  const propOrderFlags = getOrderFulfillmentStatusFlags(propOrder);
  const shopifyOrderFlags = getOrderFulfillmentStatusFlags(shopifyOrder);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [alreadyCancelled, setAlreadyCancelled] = useState(false);
  const [alreadyFulfilled, setAlreadyFulfilled] = useState(false);
  const [alreadyDelivered, setAlreadyDelivered] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(
    Boolean(
      targetId &&
        !propIsCancelled &&
        !contextIsCancelled &&
        !propIsFulfilled &&
        !contextIsFulfilled &&
        !propOrderFlags.isFulfilled &&
        !shopifyOrderFlags.isFulfilled &&
        !propIsDelivered &&
        !contextIsDelivered &&
        !propOrderFlags.isDelivered &&
        !shopifyOrderFlags.isDelivered,
    ),
  );

  const isOrderCancelled = Boolean(
    success ||
    alreadyCancelled ||
    contextIsCancelled ||
    propIsCancelled ||
    shopifyOrder?.cancelledAt ||
    propOrder?.cancelledAt
  );

  const isOrderDelivered = Boolean(
    alreadyDelivered ||
    contextIsDelivered ||
    propIsDelivered ||
    propOrderFlags.isDelivered ||
    shopifyOrderFlags.isDelivered
  );

  const isOrderFulfilled = Boolean(
    alreadyFulfilled ||
    contextIsFulfilled ||
    propIsFulfilled ||
    propOrderFlags.isFulfilled ||
    shopifyOrderFlags.isFulfilled ||
    isOrderDelivered
  );

  const isCancellationBlocked = Boolean(isOrderCancelled || isOrderFulfilled || isOrderDelivered);

  const setIsCancelledRef = useRef(setIsCancelled);
  setIsCancelledRef.current = setIsCancelled;
  const setIsFulfilledRef = useRef(setIsFulfilled);
  setIsFulfilledRef.current = setIsFulfilled;
  const setIsDeliveredRef = useRef(setIsDelivered);
  setIsDeliveredRef.current = setIsDelivered;

  useEffect(() => {
    if (isOrderCancelled) {
      setAlreadyCancelled(true);
      setCheckingStatus(false);
      return;
    }
    if (isOrderFulfilled) {
      setAlreadyFulfilled(true);
      if (isOrderDelivered) setAlreadyDelivered(true);
      setCheckingStatus(false);
      return;
    }
    if (!targetId) {
      setCheckingStatus(false);
      return;
    }

    let active = true;
    setCheckingStatus(true);
    getOrderDetails({ orderId: targetId })
      .then((res) => {
        if (!active) return;
        if (res?.order?.cancelledAt) {
          setAlreadyCancelled(true);
          if (typeof setIsCancelledRef.current === 'function') {
            setIsCancelledRef.current(true);
          }
        }
        const { isDelivered, isFulfilled } = getOrderFulfillmentStatusFlags(res?.order);
        if (isDelivered || isFulfilled) {
          if (isDelivered) {
            setAlreadyDelivered(true);
            if (typeof setIsDeliveredRef.current === 'function') setIsDeliveredRef.current(true);
          }
          setAlreadyFulfilled(true);
          if (typeof setIsFulfilledRef.current === 'function') setIsFulfilledRef.current(true);
          setShowConfirm(false);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [targetId, isOrderCancelled, isOrderFulfilled, isOrderDelivered]);

  const handleCancel = async () => {
    if (isCancellationBlocked || checkingStatus) return;
    try {
      setSubmitting(true);
      setIsUpdating?.(true);
      setError(null);
      await cancelOrder({ orderId: targetId });
      setSuccess(true);
      setAlreadyCancelled(true);
      if (typeof setIsCancelled === 'function') {
        setIsCancelled(true);
      }
      notifyUpdateSuccess?.(shopifyOrder?.statusPageUrl ?? propOrder?.statusPageUrl ?? null);
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error ? err.message : 'Could not cancel order';
      const lowerMsg = msg.toLowerCase();
      if (err?.reasonCode === 'DELIVERED' || lowerMsg.includes('delivered')) {
        setAlreadyDelivered(true);
        setAlreadyFulfilled(true);
        if (typeof setIsDelivered === 'function') setIsDelivered(true);
        if (typeof setIsFulfilled === 'function') setIsFulfilled(true);
        setError('This order has already been delivered and cannot be cancelled.');
      } else if (
        err?.reasonCode === 'FULFILLED' ||
        lowerMsg.includes('fulfilled') ||
        lowerMsg.includes('processed or shipped')
      ) {
        setAlreadyFulfilled(true);
        if (typeof setIsFulfilled === 'function') setIsFulfilled(true);
        setError('This order has already been fulfilled and cannot be cancelled.');
      } else if (
        err?.reasonCode === 'CANCELLED' ||
        lowerMsg.includes('already') ||
        lowerMsg.includes('cancelled') ||
        lowerMsg.includes('canceled')
      ) {
        setAlreadyCancelled(true);
        if (typeof setIsCancelled === 'function') {
          setIsCancelled(true);
        }
        setError('This order is already cancelled.');
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
      setIsUpdating?.(false);
      setShowConfirm(false);
    }
  };

  if (success) {
    return (
      <s-box padding="base">
        <s-banner tone="success">
          Order Cancellation Confirmed! Your order has been successfully cancelled and your full automated refund has been processed.
        </s-banner>
      </s-box>
    );
  }

  return (
    <s-stack direction="block" gap="base">
      {isOrderCancelled ? (
        <s-banner tone="critical" heading="Order Cancelled">
          This order has already been cancelled and your refund has been processed.
        </s-banner>
      ) : isOrderDelivered ? (
        <s-banner tone="critical" heading="Order Delivered">
          This order has already been delivered and cannot be cancelled.
        </s-banner>
      ) : isOrderFulfilled ? (
        <s-banner tone="critical" heading="Order Fulfilled">
          This order has already been fulfilled and cannot be cancelled.
        </s-banner>
      ) : null}

      {!showConfirm ? (
        <s-box background="base" padding="base" borderRadius="base" borderWidth="base">
          <s-stack direction="block" gap="small-200">
            <s-stack direction="inline" alignItems="center" justifyContent="space-between" gap="base">
              <s-stack direction="inline" alignItems="center" gap="small-300">
                <s-box padding="small-200" background="subdued" borderRadius="base">
                  <s-icon type="x" size="base" tone="critical" />
                </s-box>
                <s-text type="strong">Request Entire Order Cancellation</s-text>
              </s-stack>

              <s-button
                variant="secondary"
                tone="critical"
                loading={checkingStatus}
                onClick={() => !isCancellationBlocked && !checkingStatus && setShowConfirm(true)}
                disabled={submitting || checkingStatus || success || isCancellationBlocked}
              >
                {isOrderCancelled
                  ? 'Order Cancelled'
                  : isOrderDelivered
                    ? 'Order Delivered'
                    : isOrderFulfilled
                      ? 'Order Fulfilled'
                      : checkingStatus
                        ? 'Checking...'
                        : 'Cancel Order'}
              </s-button>
            </s-stack>

            <s-text
              tone={isCancellationBlocked ? 'critical' : 'auto'}
              color={isCancellationBlocked ? 'base' : 'subdued'}
            >
              {isOrderCancelled
                ? 'This order is already cancelled. No further cancellation action can be taken.'
                : isOrderDelivered
                  ? 'This order has already been delivered. Cancellation is not allowed.'
                  : isOrderFulfilled
                    ? 'This order has already been fulfilled or shipped. Cancellation is not allowed.'
                    : 'Canceling will halt all packaging and shipment processing immediately and initiate an automated full refund to your payment method.'}
            </s-text>
          </s-stack>
        </s-box>
      ) : (
        <s-box background="subdued" padding="base" borderRadius="base" borderWidth="base">
          <s-stack direction="block" gap="base">
            <s-stack direction="inline" alignItems="center" gap="small-200">
              <s-icon type="x" size="base" tone="critical" />
              <s-stack direction="block" gap="none">
                <s-text type="strong">Are you completely sure you want to cancel this order?</s-text>
                <s-text color="subdued">
                  This destructive action cannot be undone once confirmed. Your full refund will appear on your card statement within 3 to 5 business days.
                </s-text>
              </s-stack>
            </s-stack>

            <s-stack direction="inline" gap="small-200" justifyContent="end">
              <s-button
                variant="secondary"
                onClick={() => setShowConfirm(false)}
                disabled={submitting}
              >
                No, keep my shipment
              </s-button>
              <s-button
                variant="primary"
                tone="critical"
                loading={submitting}
                disabled={submitting || isCancellationBlocked}
                onClick={handleCancel}
              >
                Yes, confirm cancellation
              </s-button>
            </s-stack>
          </s-stack>
        </s-box>
      )}

      {error && <s-banner tone="critical">{error}</s-banner>}
    </s-stack>
  );
}
