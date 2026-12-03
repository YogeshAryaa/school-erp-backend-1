/**
 * Online fee payment hand-off.
 *
 * The server's checkout call returns a Razorpay order ({ orderId, keyId, amountPaise }). The payment is only complete when
 * Razorpay's own checkout collects it and the server's webhook confirms it. Razorpay's checkout needs its native SDK
 * (`react-native-razorpay`), which cannot run in Expo Go and is not bundled here.
 *
 * To enable it in a development build: `npx expo install react-native-razorpay`, then call `registerPaymentLauncher(...)` once
 * at start-up (e.g. in src/App.tsx) with an implementation that opens Razorpay checkout and resolves when it closes.
 * Until then `paymentsAvailable()` is false and the app never creates an order it cannot complete.
 * Whatever the launcher returns, the app shows "paid" ONLY after the server reports the payment as captured.
 */
export type CheckoutOrder = { paymentId: string; orderId: string; keyId: string; amountPaise: number; currency: string };
export type PaymentLauncher = (order: CheckoutOrder, studentName: string) => Promise<void>;

let launcher: PaymentLauncher | null = null;
export const registerPaymentLauncher = (fn: PaymentLauncher | null): void => { launcher = fn; };
export const paymentsAvailable = (): boolean => launcher !== null;
export async function launchPayment(order: CheckoutOrder, studentName: string): Promise<void> {
  if (!launcher) throw new Error('Online payment is not enabled in this version of the app. Please pay at the school office.');
  await launcher(order, studentName);
}
