// Touch ID / Mac-adgangskode, før Finstate åbnes (bygges af make-app.sh med swiftc).
// Afslutter med 0 = godkendt, 1 = annulleret/afvist, 2 = ikke muligt her (så spørger appen om Mac-adgangskoden i stedet).
import Foundation
import LocalAuthentication

let ctx = LAContext()
ctx.localizedCancelTitle = "Annullér"
var err: NSError?
// deviceOwnerAuthentication: Touch ID (eller Apple Watch) – ellers Mac-adgangskoden.
guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { exit(2) }
let done = DispatchSemaphore(value: 0)
var result: Int32 = 1
ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "låse dine økonomidata op") { ok, error in
  if ok {
    result = 0
  } else if let e = error as? LAError, [.userCancel, .appCancel, .systemCancel, .authenticationFailed].contains(e.code) {
    result = 1
  } else {
    result = 2
  }
  done.signal()
}
done.wait()
exit(result)
