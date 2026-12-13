# test-deps.json

Shared manifest between `pw-dependency-detector` and `pw-shuffle-verifier`.

```json
{
  "generatedAt": "ISO date",
  "project": "/abs/path",
  "tests": 42,
  "dependencies": [
    {
      "test": "booking.spec.ts:30",
      "title": "booking > cancel booking",
      "dependsOn": ["booking.spec.ts:12"],
      "dependsOnTitles": ["booking > create booking"],
      "evidence": "passes in full run, fails alone, passes with predecessor",
      "source": "detector | shuffle-verifier",
      "resource": "optional, e.g. user:alice, room:12",
      "intent": "business-chain | shared-resource | accidental | unknown",
      "action": "merge | api-fixture | serial | lock | unique-data | fix-test",
      "status": "open | fixed"
    }
  ],
  "unresolved": [
    { "test": "file:line", "reason": "fails alone, no predecessor found (check error: env/selector?)" }
  ]
}
```

`detector` leaves `intent` / `action` as `unknown` / `null`: Claude fills them from the BRD and the user approves.
