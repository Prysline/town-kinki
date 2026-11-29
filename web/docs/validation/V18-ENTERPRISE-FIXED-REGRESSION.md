# V18 exact A candidate regression (validation only)

Baseline c18f56e8df68f3c8998c1ba7733500026e34424b / d462bbd51f94066499ff3c1e084d6fa4532ed47e. Candidate e12e3314a32967b513b9b4494246f04b96c05693 / d8829181bbb59ede6f640a683d53b5d5fa0a7ea5. Original master f74e077780ed96f9b271f66e5afe63037c7c7403 / 6d2c623bdddaa347c2db0ad53063eb737717f0a5 is read-only.

Reuse the exact four V17 test blobs, no changed assertions. A f12e75a renames join to joinRequest; e12e3314 adds manufacture/resale source contracts (not new live entrance evidence). Historical V17 push/PR 1013/1014 TAP209 TDZ remains recorded: jobs 141363112822 and 141363133591. V16 C league TAP127 remains unresolved (job 141362585231). Controlled Chrome/HTTP, not human acceptance. New CI results pending; never merge this PR. No runtime change.
