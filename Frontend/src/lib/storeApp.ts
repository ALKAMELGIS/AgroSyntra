/**
 * Inside an app installed from the App Store or Google Play (the Android shell adds "AgroSyntraAndroid" to its user
 * agent, an iOS shell "AgroSyntraiOS"). Their rules (Apple 3.1.1 / 3.1.3, Google Play payments policy) do not allow
 * selling plans or credits there with another payment system, nor buttons or links that send people to buy outside.
 * So the store apps show the plan, the balance and the invoices, and leave buying to the website.
 */
export function inStoreApp(): boolean {
  try {
    return /AgroSyntra(Android|iOS)\//.test(navigator.userAgent);
  } catch {
    return false;
  }
}
