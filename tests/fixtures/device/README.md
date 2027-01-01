# Device fixtures

Most fixtures under this folder are real captures from the engine; each folder's own README says where and when it was taken.

## `ios-crash-report.ips` — written by hand

A crash report in Apple's documented iOS crash report format (a `.ips` file): the first line is a one-line JSON header, with `app_name`, `bundleID`, `timestamp` and the other header fields, and the lines after it are the report's JSON body. It stands for a Flutter app whose program is `Runner` and whose bundle id is `com.example.app`, the report the engine's `mobile_get_crash` returns for a list entry whose process is `Runner`.

**It is written by hand, not captured.** No iOS crash report has been captured in this repo yet (on an iOS simulator on a macOS 27 host the pinned engine lists no crash at all, mobilecli#539). Replace it with a real report when #622 captures one on a device (scenario S46 of #618), and keep the header's `bundleID` the app's.

Used by `tests/unit/run/evidence.test.js` (#618): `glight` counts an iOS report as the app's crash only when this header's `bundleID` equals the app ID exactly.
